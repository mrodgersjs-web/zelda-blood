// Layer 2 Opaque-Box Oracles: 2C02 PPU framebuffer, sprite-local diffs, HUD split,
// 2A03 APU audio DSP, 2048-byte IEEE 802.3 CRC32 SRAM, 16-word Telemetry invariants,
// and 3-Phase Same-Instance + Sequential + Cross-Instance Determinism.

import crypto from 'node:crypto';
import {
  AUDIO_SAMPLE_RATE,
  AUDIO_SAMPLES_PER_FRAME,
  FB_HEIGHT,
  FB_LEN,
  FB_WIDTH,
  HUD_HEIGHT,
  HUD_OVERSCAN_HEIGHT,
  MODE,
  MODE_NAMES,
  NES_2C02_MAX_COLORS,
  PASSIVE,
  SRAM_CRC_OFFSET,
  SRAM_FLAGS,
  SRAM_LEN,
  SRAM_MAGIC_STR,
  SRAM_SLOT_LEN,
  SRAM_SLOT_OFFSET,
  SRAM_VERSION,
} from './constants.mjs';

// --- Core Assertion Primitives ---

export function assert(cond, msg) {
  if (!cond) {
    throw new Error(msg || 'Assertion failed');
  }
}

export function assertEqual(actual, expected, label = 'value') {
  if (actual !== expected) {
    throw new Error(`Expected ${label} === ${String(expected)}, got ${String(actual)}`);
  }
}

export function assertNotEqual(actual, unexpected, label = 'value') {
  if (actual === unexpected) {
    throw new Error(`Expected ${label} !== ${String(unexpected)}, got ${String(actual)}`);
  }
}

export function assertRange(val, min, max, label = 'value') {
  if (typeof val !== 'number' || Number.isNaN(val) || val < min || val > max) {
    throw new Error(`Expected ${label} in [${min}, ${max}], got ${String(val)}`);
  }
}

export function sha256Hex(bytes) {
  const u8 =
    bytes instanceof Uint8Array
      ? bytes
      : new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return crypto.createHash('sha256').update(u8).digest('hex');
}

function popcount8(v) {
  let n = v & 0xff;
  let c = 0;
  while (n) {
    n &= n - 1;
    c += 1;
  }
  return c;
}

// --- Framebuffer / 2C02 PPU Oracles ---

export function assertValidFramebufferFormat(pixels, label = 'framebuffer') {
  assert(
    pixels instanceof Uint8Array && pixels.byteLength === FB_LEN,
    `${label}: expected ${FB_LEN} RGBA bytes, got ${pixels?.byteLength}`
  );
  let badAlphaCount = 0;
  let firstBadIndex = -1;
  for (let i = 3; i < FB_LEN; i += 4) {
    if (pixels[i] !== 0xff) {
      badAlphaCount += 1;
      if (firstBadIndex === -1) firstBadIndex = (i - 3) >> 2;
    }
  }
  assert(
    badAlphaCount === 0,
    `${label}: expected 100% opaque pixels (alpha === 0xFF), found ${badAlphaCount} bad pixels (first pixel index ${firstBadIndex}, alpha=0x${(
      pixels[firstBadIndex * 4 + 3] ?? 0
    ).toString(16)})`
  );
}

export function countDistinctColors(pixels, rect = null) {
  const x0 = rect ? Math.max(0, Math.floor(rect.x)) : 0;
  const y0 = rect ? Math.max(0, Math.floor(rect.y)) : 0;
  const x1 = rect ? Math.min(FB_WIDTH, Math.floor(rect.x + rect.w)) : FB_WIDTH;
  const y1 = rect ? Math.min(FB_HEIGHT, Math.floor(rect.y + rect.h)) : FB_HEIGHT;

  const colors = new Set();
  let nonBlack = 0;
  let total = 0;

  for (let y = y0; y < y1; y++) {
    let idx = (y * FB_WIDTH + x0) * 4;
    for (let x = x0; x < x1; x++) {
      const r = pixels[idx];
      const g = pixels[idx + 1];
      const b = pixels[idx + 2];
      const rgb = (r << 16) | (g << 8) | b;
      colors.add(rgb);
      if (rgb !== 0) nonBlack += 1;
      total += 1;
      idx += 4;
    }
  }
  return {
    distinctColors: colors.size,
    colors,
    nonBlackPixels: nonBlack,
    totalPixels: total,
    nonBlackRatio: total > 0 ? nonBlack / total : 0,
  };
}

export function assert2C02PaletteBudget(
  pixels,
  { minColors = 2, maxColors = NES_2C02_MAX_COLORS, maxFrameColors = null, rect = null, label = 'frame' } = {}
) {
  assertValidFramebufferFormat(pixels, label);
  const stats = countDistinctColors(pixels, rect);
  assert(
    stats.distinctColors >= minColors,
    `${label}: frame appears blank/monochrome (${stats.distinctColors} distinct colors < ${minColors})`
  );
  assert(
    stats.distinctColors <= maxColors,
    `${label}: 2C02 global 54-color constraint violated (${stats.distinctColors} > ${maxColors})`
  );
  if (maxFrameColors !== null && rect === null) {
    assert(
      stats.distinctColors <= maxFrameColors,
      `${label}: 2C02 per-frame sub-palette budget exceeded (${stats.distinctColors} > ${maxFrameColors})`
    );
  }
  return stats;
}

export function extractRectRgba(pixels, rect) {
  const x0 = Math.max(0, Math.min(FB_WIDTH, Math.floor(rect.x)));
  const y0 = Math.max(0, Math.min(FB_HEIGHT, Math.floor(rect.y)));
  const x1 = Math.max(x0, Math.min(FB_WIDTH, Math.floor(rect.x + rect.w)));
  const y1 = Math.max(y0, Math.min(FB_HEIGHT, Math.floor(rect.y + rect.h)));
  const w = x1 - x0;
  const h = y1 - y0;
  const out = new Uint8Array(w * h * 4);
  for (let row = 0; row < h; row++) {
    const srcStart = ((y0 + row) * FB_WIDTH + x0) * 4;
    const dstStart = row * w * 4;
    out.set(pixels.subarray(srcStart, srcStart + w * 4), dstStart);
  }
  return out;
}

export function countForegroundPixels(cropRgba, bgRgb) {
  let count = 0;
  for (let i = 0; i < cropRgba.length; i += 4) {
    const rgb = (cropRgba[i] << 16) | (cropRgba[i + 1] << 8) | cropRgba[i + 2];
    if (rgb !== bgRgb) count += 1;
  }
  return count;
}

export function diffLocalSprites(cropA, cropB, { ignoreRgb = null } = {}) {
  const len = Math.min(cropA.length, cropB.length);
  const totalPixels = len >>> 2;
  let changedPixels = 0;
  let fgPixelsA = 0;
  let fgPixelsB = 0;

  for (let i = 0; i < len; i += 4) {
    const rgbA = (cropA[i] << 16) | (cropA[i + 1] << 8) | cropA[i + 2];
    const rgbB = (cropB[i] << 16) | (cropB[i + 1] << 8) | cropB[i + 2];
    if (ignoreRgb !== null) {
      const fgA = rgbA !== ignoreRgb;
      const fgB = rgbB !== ignoreRgb;
      if (fgA) fgPixelsA += 1;
      if (fgB) fgPixelsB += 1;
      if (fgA !== fgB || (fgA && fgB && rgbA !== rgbB)) {
        changedPixels += 1;
      }
    } else {
      if (rgbA !== 0) fgPixelsA += 1;
      if (rgbB !== 0) fgPixelsB += 1;
      if (rgbA !== rgbB || cropA[i + 3] !== cropB[i + 3]) {
        changedPixels += 1;
      }
    }
  }
  return { changedPixels, totalPixels, fgPixelsA, fgPixelsB };
}

export function computeBandLuma(pixels, rect) {
  const x0 = Math.max(0, Math.floor(rect.x));
  const y0 = Math.max(0, Math.floor(rect.y));
  const x1 = Math.min(FB_WIDTH, Math.floor(rect.x + rect.w));
  const y1 = Math.min(FB_HEIGHT, Math.floor(rect.y + rect.h));

  let lumaSum = 0;
  let darkCount = 0;
  let total = 0;
  for (let y = y0; y < y1; y++) {
    let idx = (y * FB_WIDTH + x0) * 4;
    for (let x = x0; x < x1; x++) {
      const luma = 0.299 * pixels[idx] + 0.587 * pixels[idx + 1] + 0.114 * pixels[idx + 2];
      lumaSum += luma;
      if (luma < 32) darkCount += 1;
      total += 1;
      idx += 4;
    }
  }
  return {
    meanLuma: total > 0 ? lumaSum / total : 0,
    darkRatio: total > 0 ? darkCount / total : 0,
    totalPixels: total,
  };
}

export function diffScanlines(pixels, yA, yB) {
  let diffCols = 0;
  const offA = yA * FB_WIDTH * 4;
  const offB = yB * FB_WIDTH * 4;
  for (let x = 0; x < FB_WIDTH; x++) {
    const iA = offA + x * 4;
    const iB = offB + x * 4;
    if (
      pixels[iA] !== pixels[iB] ||
      pixels[iA + 1] !== pixels[iB + 1] ||
      pixels[iA + 2] !== pixels[iB + 2]
    ) {
      diffCols += 1;
    }
  }
  return diffCols;
}

export function assertHudPlayfieldSplit(pixels, label = 'hud-split') {
  assertValidFramebufferFormat(pixels, label);
  const hud = countDistinctColors(pixels, {
    x: 0,
    y: HUD_OVERSCAN_HEIGHT,
    w: FB_WIDTH,
    h: HUD_HEIGHT - HUD_OVERSCAN_HEIGHT,
  });
  assert(
    hud.distinctColors >= 2,
    `${label}: HUD band y=8..63 has fewer than 2 colors (${hud.distinctColors})`
  );
  const hudLuma = computeBandLuma(pixels, {
    x: 0,
    y: HUD_OVERSCAN_HEIGHT,
    w: FB_WIDTH,
    h: HUD_HEIGHT - HUD_OVERSCAN_HEIGHT,
  });
  assert(
    hudLuma.darkRatio >= 0.5,
    `${label}: HUD band y=8..63 lacks dark background dominance (darkRatio=${hudLuma.darkRatio.toFixed(3)} < 0.50)`
  );
  const pfTop = computeBandLuma(pixels, { x: 0, y: HUD_HEIGHT, w: FB_WIDTH, h: 16 });
  assert(
    pfTop.meanLuma > hudLuma.meanLuma + 15,
    `${label}: playfield top y=64..79 not visually brighter than HUD (pf=${pfTop.meanLuma.toFixed(1)}, hud=${hudLuma.meanLuma.toFixed(1)})`
  );
  assert(
    pfTop.darkRatio < 0.7,
    `${label}: playfield top y=64..79 appears blank/dark (darkRatio=${pfTop.darkRatio.toFixed(3)} >= 0.70)`
  );
  const splitCols = diffScanlines(pixels, HUD_HEIGHT - 1, HUD_HEIGHT);
  assert(
    splitCols >= 128,
    `${label}: scanline y=63 -> y=64 split too weak (${splitCols}/256 differing columns < 128)`
  );
  return { hud, hudLuma, pfTop, splitCols };
}

export function hashFrame(pixels) {
  return sha256Hex(pixels);
}

export function hashHud(pixels) {
  return sha256Hex(pixels.subarray(0, HUD_HEIGHT * FB_WIDTH * 4));
}

export function hashHudVisible(pixels) {
  return sha256Hex(pixels.subarray(HUD_OVERSCAN_HEIGHT * FB_WIDTH * 4, HUD_HEIGHT * FB_WIDTH * 4));
}

export function hashPlayfield(pixels) {
  return sha256Hex(pixels.subarray(HUD_HEIGHT * FB_WIDTH * 4, FB_LEN));
}

export function hashRect(pixels, rect) {
  const x0 = Math.max(0, Math.floor(rect.x));
  const y0 = Math.max(0, Math.floor(rect.y));
  const x1 = Math.min(FB_WIDTH, Math.floor(rect.x + rect.w));
  const y1 = Math.min(FB_HEIGHT, Math.floor(rect.y + rect.h));
  const h = crypto.createHash('sha256');
  for (let y = y0; y < y1; y++) {
    const start = (y * FB_WIDTH + x0) * 4;
    const end = (y * FB_WIDTH + x1) * 4;
    h.update(pixels.subarray(start, end));
  }
  return h.digest('hex');
}

export function diffRegions(frameA, frameB, rect = null) {
  const x0 = rect ? Math.max(0, Math.floor(rect.x)) : 0;
  const y0 = rect ? Math.max(0, Math.floor(rect.y)) : 0;
  const x1 = rect ? Math.min(FB_WIDTH, Math.floor(rect.x + rect.w)) : FB_WIDTH;
  const y1 = rect ? Math.min(FB_HEIGHT, Math.floor(rect.y + rect.h)) : FB_HEIGHT;

  let changedPixels = 0;
  let totalPixels = 0;
  let rgbDeltaSum = 0;
  let minX = FB_WIDTH;
  let minY = FB_HEIGHT;
  let maxX = -1;
  let maxY = -1;

  for (let y = y0; y < y1; y++) {
    let idx = (y * FB_WIDTH + x0) * 4;
    for (let x = x0; x < x1; x++) {
      const dr = Math.abs(frameA[idx] - frameB[idx]);
      const dg = Math.abs(frameA[idx + 1] - frameB[idx + 1]);
      const db = Math.abs(frameA[idx + 2] - frameB[idx + 2]);
      const da = Math.abs(frameA[idx + 3] - frameB[idx + 3]);
      totalPixels += 1;
      if (dr || dg || db || da) {
        changedPixels += 1;
        rgbDeltaSum += dr + dg + db;
        if (x < minX) minX = x;
        if (y < minY) minY = y;
        if (x > maxX) maxX = x;
        if (y > maxY) maxY = y;
      }
      idx += 4;
    }
  }

  return {
    changedPixels,
    totalPixels,
    changeRatio: totalPixels > 0 ? changedPixels / totalPixels : 0,
    meanRgbDelta: changedPixels > 0 ? rgbDeltaSum / (changedPixels * 3) : 0,
    bbox: changedPixels > 0 ? { minX, minY, maxX, maxY } : null,
  };
}

export function computePaletteHistogram(pixels, rect = null) {
  const x0 = rect ? Math.max(0, Math.floor(rect.x)) : 0;
  const y0 = rect ? Math.max(0, Math.floor(rect.y)) : 0;
  const x1 = rect ? Math.min(FB_WIDTH, Math.floor(rect.x + rect.w)) : FB_WIDTH;
  const y1 = rect ? Math.min(FB_HEIGHT, Math.floor(rect.y + rect.h)) : FB_HEIGHT;

  const counts = new Map();
  let total = 0;
  for (let y = y0; y < y1; y++) {
    let idx = (y * FB_WIDTH + x0) * 4;
    for (let x = x0; x < x1; x++) {
      const rgb = (pixels[idx] << 16) | (pixels[idx + 1] << 8) | pixels[idx + 2];
      counts.set(rgb, (counts.get(rgb) ?? 0) + 1);
      total += 1;
      idx += 4;
    }
  }
  return Array.from(counts.entries())
    .sort((a, b) => b[1] - a[1])
    .map(([rgb, count]) => ({
      rgb,
      rgbHex: `#${rgb.toString(16).padStart(6, '0')}`,
      count,
      ratio: total > 0 ? count / total : 0,
    }));
}

export function samplePixel(pixels, x, y) {
  const idx = (y * FB_WIDTH + x) * 4;
  return {
    r: pixels[idx],
    g: pixels[idx + 1],
    b: pixels[idx + 2],
    a: pixels[idx + 3],
    rgb: (pixels[idx] << 16) | (pixels[idx + 1] << 8) | pixels[idx + 2],
  };
}

// --- Audio / 2A03 APU Oracles ---

export function analyzePcm(samples) {
  assert(samples instanceof Float32Array, 'analyzePcm requires a Float32Array');
  const count = samples.length;
  let nanCount = 0;
  let infCount = 0;
  let outOfRangeCount = 0;
  let sum = 0;
  let sumSq = 0;
  let peak = 0;
  let zeroCrossings = 0;

  let prevSign = 0;
  for (let i = 0; i < count; i++) {
    const s = samples[i];
    if (Number.isNaN(s)) {
      nanCount += 1;
      continue;
    }
    if (!Number.isFinite(s)) {
      infCount += 1;
      continue;
    }
    if (s < -1.0 || s > 1.0) {
      outOfRangeCount += 1;
    }
    const absS = Math.abs(s);
    if (absS > peak) peak = absS;
    sum += s;
    sumSq += s * s;
    const sign = s > 1e-6 ? 1 : s < -1e-6 ? -1 : 0;
    if (sign !== 0 && prevSign !== 0 && sign !== prevSign) {
      zeroCrossings += 1;
    }
    if (sign !== 0) prevSign = sign;
  }

  const validCount = count - nanCount - infCount;
  const dcOffset = validCount > 0 ? sum / validCount : 0;
  const rms = validCount > 0 ? Math.sqrt(sumSq / validCount) : 0;

  let acSumSq = 0;
  for (let i = 0; i < count; i++) {
    const s = samples[i];
    if (Number.isFinite(s)) {
      const d = s - dcOffset;
      acSumSq += d * d;
    }
  }
  const acRms = validCount > 0 ? Math.sqrt(acSumSq / validCount) : 0;
  const zeroCrossingRateHz = count > 0 ? (zeroCrossings * AUDIO_SAMPLE_RATE) / (2 * count) : 0;
  const sha256 = sha256Hex(samples);

  return {
    count,
    nanCount,
    infCount,
    outOfRangeCount,
    peak,
    rms,
    dcOffset,
    acRms,
    zeroCrossings,
    zeroCrossingRateHz,
    sha256,
  };
}

export function assertAudioBounded(samples, label = 'pcm') {
  const stats = analyzePcm(samples);
  assert(
    stats.nanCount === 0 && stats.infCount === 0 && stats.outOfRangeCount === 0,
    `${label}: audio out of bounds (nan=${stats.nanCount}, inf=${stats.infCount}, outOfRange=${stats.outOfRangeCount}, peak=${stats.peak})`
  );
  return stats;
}

export function assertNonSilentAudio(
  samples,
  { minAcRms = 1e-4, minPeak = 1e-3, minZeroCrossings = 2, label = 'pcm' } = {}
) {
  const stats = assertAudioBounded(samples, label);
  assert(stats.count > 0, `${label}: audio buffer is empty`);
  assert(
    stats.acRms >= minAcRms,
    `${label}: audio appears silent or DC-locked (acRms=${stats.acRms.toFixed(6)} < ${minAcRms}, rms=${stats.rms.toFixed(6)}, dc=${stats.dcOffset.toFixed(6)})`
  );
  assert(
    stats.peak >= minPeak,
    `${label}: audio peak too low (${stats.peak.toFixed(6)} < ${minPeak})`
  );
  assert(
    stats.zeroCrossings >= minZeroCrossings,
    `${label}: insufficient AC oscillation (zeroCrossings=${stats.zeroCrossings} < ${minZeroCrossings})`
  );
  return stats;
}

export function compareAudioChunks(pcmA, pcmB) {
  const len = Math.min(pcmA.length, pcmB.length);
  let maxSampleDiff = 0;
  let diffSamples = 0;
  for (let i = 0; i < len; i++) {
    const d = Math.abs(pcmA[i] - pcmB[i]);
    if (d > maxSampleDiff) maxSampleDiff = d;
    if (d > 1e-5) diffSamples += 1;
  }
  const a = analyzePcm(pcmA);
  const b = analyzePcm(pcmB);
  return {
    rmsDelta: Math.abs(a.rms - b.rms),
    acRmsDelta: Math.abs(a.acRms - b.acRms),
    zcrDelta: Math.abs(a.zeroCrossingRateHz - b.zeroCrossingRateHz),
    maxSampleDiff,
    diffRatio: len > 0 ? diffSamples / len : 0,
    identical: a.sha256 === b.sha256,
  };
}

export function stepAndCollectAudio(host, handle, frames, buttons = 0, { flushBefore = true } = {}) {
  if (flushBefore) {
    let guard = 0;
    while (host.drainAudio(handle, AUDIO_SAMPLES_PER_FRAME * 4).written > 0 && guard < 16) {
      guard += 1;
    }
  }
  const out = new Float32Array(frames * AUDIO_SAMPLES_PER_FRAME);
  let offset = 0;
  for (let f = 0; f < frames; f++) {
    const btn = typeof buttons === 'function' ? buttons(f) : buttons;
    const st = host.stepFrame(handle, btn);
    assert(st.ok, `stepFrame failed at frame ${f} (raw=0x${st.raw.toString(16)})`);
    const { written, samples } = host.drainAudio(handle, AUDIO_SAMPLES_PER_FRAME * 4);
    assert(
      offset + written <= out.length,
      `Audio over-produced: expected <= ${out.length} samples over ${frames} frames, got ${offset + written}`
    );
    out.set(samples.subarray(0, written), offset);
    offset += written;
  }
  return { totalSamples: offset, samples: out.subarray(0, offset) };
}

// --- IEEE 802.3 CRC32 & Deterministic SRAM Oracles ---

const CRC32_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? (0xedb88320 ^ (c >>> 1)) >>> 0 : c >>> 1;
    }
    t[i] = c >>> 0;
  }
  return t;
})();

export function ieeeCrc32(bytes) {
  const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let crc = 0xffffffff;
  for (let i = 0; i < u8.length; i++) {
    crc = CRC32_TABLE[(crc ^ u8[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

export function parseSram(bytes) {
  assert(
    bytes instanceof Uint8Array && bytes.byteLength === SRAM_LEN,
    `SRAM length must be ${SRAM_LEN}, got ${bytes?.byteLength}`
  );
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const magic = String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3]);
  const version = dv.getUint16(4, true);
  const flags = dv.getUint16(6, true);
  const storedCrc = dv.getUint32(SRAM_CRC_OFFSET, true);
  const computedCrc = ieeeCrc32(bytes.subarray(0, SRAM_CRC_OFFSET));
  return {
    magic,
    version,
    flags,
    storedCrc,
    computedCrc,
    crcValid: storedCrc === computedCrc,
    headerValid: magic === SRAM_MAGIC_STR && version === SRAM_VERSION && flags === SRAM_FLAGS,
  };
}

export function assertValidSram(bytes, label = 'sram') {
  const parsed = parseSram(bytes);
  assertEqual(parsed.magic, SRAM_MAGIC_STR, `${label}.magic`);
  assertEqual(parsed.version, SRAM_VERSION, `${label}.version`);
  assertEqual(parsed.flags, SRAM_FLAGS, `${label}.flags`);
  assert(
    parsed.crcValid,
    `${label}: CRC32 mismatch stored=0x${parsed.storedCrc.toString(16)} computed=0x${parsed.computedCrc.toString(16)}`
  );
  return parsed;
}

export function sramWithRecomputedCrc(bytes) {
  const copy = Uint8Array.from(bytes);
  const dv = new DataView(copy.buffer, copy.byteOffset, copy.byteLength);
  const crc = ieeeCrc32(copy.subarray(0, SRAM_CRC_OFFSET));
  dv.setUint32(SRAM_CRC_OFFSET, crc, true);
  return copy;
}

export function corruptSramFlipPayloadBit(sram, offset = 16, bit = 0) {
  const copy = Uint8Array.from(sram);
  copy[offset] ^= 1 << (bit & 7);
  return copy;
}

export function corruptSramFlipCrcBit(sram, byteDelta = 0, bit = 0) {
  const copy = Uint8Array.from(sram);
  copy[SRAM_CRC_OFFSET + (byteDelta & 3)] ^= 1 << (bit & 7);
  return copy;
}

export function corruptSramBadMagic(sram, magic = 'NOPE') {
  const copy = Uint8Array.from(sram);
  for (let i = 0; i < 4; i++) copy[i] = magic.charCodeAt(i);
  return sramWithRecomputedCrc(copy);
}

export function corruptSramBadVersion(sram, version = 2) {
  const copy = Uint8Array.from(sram);
  const dv = new DataView(copy.buffer, copy.byteOffset, copy.byteLength);
  dv.setUint16(4, version & 0xffff, true);
  return sramWithRecomputedCrc(copy);
}

export function corruptSramBadFlags(sram, flags = 1) {
  const copy = Uint8Array.from(sram);
  const dv = new DataView(copy.buffer, copy.byteOffset, copy.byteLength);
  dv.setUint16(6, flags & 0xffff, true);
  return sramWithRecomputedCrc(copy);
}

export function corruptSramTruncated(sram, len = 2047) {
  return Uint8Array.from(sram.subarray(0, len));
}

export function corruptSramOversized(sram, len = 2049) {
  const out = new Uint8Array(len);
  out.set(sram.subarray(0, Math.min(len, sram.length)));
  return out;
}

export function slotRegionRange(slotIndex) {
  const start = SRAM_SLOT_OFFSET + slotIndex * SRAM_SLOT_LEN;
  return { start, end: start + SRAM_SLOT_LEN };
}

export function diffSramBytes(sramA, sramB, start = 0, end = SRAM_LEN) {
  const offsets = [];
  const limit = Math.min(end, sramA.length, sramB.length);
  for (let i = start; i < limit; i++) {
    if (sramA[i] !== sramB[i]) offsets.push(i);
  }
  return {
    changedCount: offsets.length,
    firstOffset: offsets.length > 0 ? offsets[0] : -1,
    lastOffset: offsets.length > 0 ? offsets[offsets.length - 1] : -1,
    offsets,
  };
}

// --- 16-Word Telemetry Decoder & Universal Invariants (Contract #3) ---

export function decodeTelemetry(raw) {
  const w0 = raw[0] >>> 0;
  const w1 = raw[1] >>> 0;
  const w2 = raw[2] >>> 0;
  const w3 = raw[3] >>> 0;
  const w4 = raw[4] >>> 0;
  const w5 = raw[5] >>> 0;
  const w6 = raw[6] >>> 0;
  const w7 = raw[7] >>> 0;
  const w8 = raw[8] >>> 0;
  const w9 = raw[9] >>> 0;
  const w10 = raw[10] >>> 0;
  const w11 = raw[11] >>> 0;
  const w12 = raw[12] >>> 0;
  const w13 = raw[13] >>> 0;
  const w14 = raw[14] >>> 0;
  const w15 = raw[15] >>> 0;

  const passivesMask = (w12 >>> 8) & 0xff;
  const frameHi = w15 & 0xffff;
  return {
    mode: w0,
    modeName: MODE_NAMES[w0] ?? `UNKNOWN(${w0})`,
    screenId: w1,
    dungeonId: w2 & 0xff,
    quest2: (w2 & 0x100) !== 0,
    linkX: w3,
    linkY: w4,
    linkDir: w5,
    hpHalf: w6,
    maxHpHalf: w7,
    rupees: w8,
    keys: w9 & 0xff,
    hasMagicalKey: (w9 & 0x100) !== 0,
    bombs: w10 & 0xff,
    maxBombs: (w10 >>> 8) & 0xff,
    triforceMaskRaw: w11,
    triforcePiecesMask: w11 & 0xff,
    triforceCount: popcount8(w11 & 0xff),
    hasTriforceOfPower: (w11 & 0x100) !== 0,
    zeldaRescued: (w11 & 0x200) !== 0,
    equipPacked: w12,
    sword: w12 & 0x07,
    shield: (w12 >>> 3) & 0x03,
    ring: (w12 >>> 5) & 0x03,
    passivesMask,
    hasRaft: (passivesMask & PASSIVE.RAFT) !== 0,
    hasLadder: (passivesMask & PASSIVE.LADDER) !== 0,
    hasBracelet: (passivesMask & PASSIVE.BRACELET) !== 0,
    hasBook: (passivesMask & PASSIVE.BOOK) !== 0,
    hasMagKeyEquip: (passivesMask & PASSIVE.MAG_KEY) !== 0,
    hasLetter: (passivesMask & PASSIVE.LETTER) !== 0,
    hasBow: (passivesMask & PASSIVE.BOW) !== 0,
    hasSilverArrow: (passivesMask & PASSIVE.SILVER_ARROW) !== 0,
    equippedBItemId: w13 & 0xff,
    activeEnemies: (w13 >>> 8) & 0xff,
    activeProjectiles: (w13 >>> 16) & 0xff,
    frameLo: w14,
    frameHi,
    frameCount: BigInt(w14) | (BigInt(frameHi) << 32n),
    deathsLow8: (w15 >>> 16) & 0xff,
    clockActive: (w15 & (1 << 24)) !== 0,
    swordCursed: (w15 & (1 << 25)) !== 0,
    darkUnlit: (w15 & (1 << 26)) !== 0,
    saveDirty: (w15 & (1 << 27)) !== 0,
  };
}

export function formatTelemetry(t) {
  if (!t) return '<null telemetry>';
  return (
    `mode=${t.mode}(${t.modeName}) screen=${t.screenId} dungeon=${t.dungeonId}` +
    `${t.quest2 ? '(Q2)' : '(Q1)'} pos=(${t.linkX},${t.linkY}) dir=${t.linkDir}` +
    ` hp=${t.hpHalf}/${t.maxHpHalf} rupees=${t.rupees} keys=${t.keys}${t.hasMagicalKey ? '+A' : ''}` +
    ` bombs=${t.bombs}/${t.maxBombs} tri=0x${t.triforceMaskRaw.toString(16)}` +
    ` sw=${t.sword} sh=${t.shield} rg=${t.ring} b=${t.equippedBItemId}` +
    ` en=${t.activeEnemies} pr=${t.activeProjectiles} f=${t.frameCount}` +
    ` deaths=${t.deathsLow8} clk=${t.clockActive ? 1 : 0} cur=${t.swordCursed ? 1 : 0} drk=${t.darkUnlit ? 1 : 0}`
  );
}

export function assertTelemetryInvariants(t, label = 'telemetry') {
  assert(t !== null && typeof t === 'object', `${label}: null telemetry`);
  assertRange(t.mode, 0, 16, `${label}.mode`);
  assert(t.hpHalf <= t.maxHpHalf, `${label}: hpHalf (${t.hpHalf}) > maxHpHalf (${t.maxHpHalf})`);
  assertRange(t.rupees, 0, 255, `${label}.rupees`);
  assertRange(t.keys, 0, 9, `${label}.keys`);
  assertRange(t.sword, 0, 3, `${label}.sword`);
  assertRange(t.shield, 0, 1, `${label}.shield`);
  assertRange(t.ring, 0, 2, `${label}.ring`);
  assertRange(t.linkDir, 0, 3, `${label}.linkDir`);
  assertRange(t.linkX, 0, 255, `${label}.linkX`);
  assertRange(t.linkY, 0, 239, `${label}.linkY`);
  if (t.maxBombs > 0) {
    assert(t.bombs <= t.maxBombs, `${label}: bombs (${t.bombs}) > maxBombs (${t.maxBombs})`);
    assertRange(t.maxBombs, 8, 16, `${label}.maxBombs`);
  }
  const activePlay =
    t.mode === MODE.OVERWORLD ||
    t.mode === MODE.DUNGEON ||
    t.mode === MODE.CAVE ||
    t.mode === MODE.BASEMENT;
  if (activePlay) {
    assertRange(t.maxHpHalf, 6, 32, `${label}.maxHpHalf`);
    assertRange(t.linkY, 64, 239, `${label}.linkY (playfield)`);
    assert(
      t.hasMagicalKey === t.hasMagKeyEquip,
      `${label}: Magical Key flag mismatch keys.b8=${t.hasMagicalKey} vs equip.b12=${t.hasMagKeyEquip}`
    );
    if (t.mode === MODE.OVERWORLD) {
      assertRange(t.screenId, 0, 127, `${label}.overworld.screenId`);
    } else if (t.mode === MODE.DUNGEON) {
      assertRange(t.screenId, 0, 63, `${label}.dungeon.screenId`);
      assertRange(t.dungeonId, 1, 9, `${label}.dungeonId`);
    }
  }
}

// --- 3-Phase Same-Instance + Sequential + Cross-Instance Lockstep Determinism Oracle ---

function replaySingleHandle(host, handle, scriptSteps) {
  let finalPcmSha = '';
  for (let i = 0; i < scriptSteps.length; i++) {
    const btn = scriptSteps[i];
    const st = host.stepFrame(handle, btn);
    assert(st.ok, `replaySingleHandle stepFrame[${i}] failed (raw=0x${st.raw.toString(16)})`);
    const isCheckpoint = i === 0 || i % 60 === 59 || i === scriptSteps.length - 1;
    const pcm = host.drainAudio(handle);
    if (isCheckpoint) {
      finalPcmSha = analyzePcm(pcm.samples).sha256;
    }
  }
  const telRaw = Uint32Array.from(host.readTelemetry(handle).raw);
  const fbHash = hashFrame(host.renderRgba(handle).pixels);
  const sramSha = sha256Hex(host.saveExport(handle).bytes);
  return { telRaw, fbHash, pcmSha: finalPcmSha, sramSha };
}

export function assertDeterministicReplay(
  wasmMod,
  seed,
  scriptSteps,
  { checkSequentialReuse = true, checkCrossInstance = true } = {}
) {
  assert(Array.isArray(scriptSteps) && scriptSteps.length > 0, 'scriptSteps must be non-empty');

  let refTelRaw = null;
  let refFbHash = '';
  let refPcmSha = '';
  let refSramSha = '';

  // Phase A: Same-instance dual-handle lockstep (catches module-global leaks & 2nd-handle drift!)
  const host = wasmMod.instantiate();
  try {
    const hA = host.init(seed);
    const hB = host.init(seed);
    assert(hA !== 0n && hB !== 0n, 'Phase A init returned zero handle');
    assert(hA !== hB, `Phase A expected distinct handles in same instance, got hA=${hA} hB=${hB}`);

    for (let i = 0; i < scriptSteps.length; i++) {
      const btn = scriptSteps[i];
      const stA = host.stepFrame(hA, btn);
      const stB = host.stepFrame(hB, btn);
      assertEqual(stA.raw, stB.raw, `sameInstance.stepFrame[${i}].raw`);

      const isCheckpoint = i === 0 || i % 60 === 59 || i === scriptSteps.length - 1;
      if (isCheckpoint) {
        const tA = host.readTelemetry(hA);
        const tB = host.readTelemetry(hB);
        for (let w = 0; w < 16; w++) {
          assertEqual(tA.raw[w], tB.raw[w], `sameInstance.telemetry[${w}]@frame${i}`);
        }
        const fbHashA = hashFrame(host.renderRgba(hA).pixels);
        const fbHashB = hashFrame(host.renderRgba(hB).pixels);
        assertEqual(fbHashA, fbHashB, `sameInstance.fbHash@frame${i}`);

        const pcmA = host.drainAudio(hA);
        const pcmB = host.drainAudio(hB);
        assertEqual(pcmA.written, pcmB.written, `sameInstance.pcmLen@frame${i}`);
        const pcmShaA = analyzePcm(pcmA.samples).sha256;
        const pcmShaB = analyzePcm(pcmB.samples).sha256;
        assertEqual(pcmShaA, pcmShaB, `sameInstance.pcmHash@frame${i}`);

        if (i === scriptSteps.length - 1) {
          refTelRaw = Uint32Array.from(tA.raw);
          refFbHash = fbHashA;
          refPcmSha = pcmShaA;
        }
      } else {
        host.drainAudio(hA);
        host.drainAudio(hB);
      }
    }

    const sA = host.saveExport(hA);
    const sB = host.saveExport(hB);
    refSramSha = sha256Hex(sA.bytes);
    assertEqual(refSramSha, sha256Hex(sB.bytes), 'sameInstance.finalSramHash');

    // Phase B: Same-instance sequential destroy -> init reuse (catches stale slot/arena reuse)
    if (checkSequentialReuse) {
      assertEqual(host.destroy(hA), 1, 'Phase B destroy(hA)');
      assertEqual(host.destroy(hB), 1, 'Phase B destroy(hB)');
      const hC = host.init(seed);
      assert(hC !== 0n && hC !== hA && hC !== hB, `Phase B expected fresh ABA handle hC !== hA/hB (got ${hC})`);
      const seq = replaySingleHandle(host, hC, scriptSteps);
      for (let w = 0; w < 16; w++) {
        assertEqual(seq.telRaw[w], refTelRaw[w], `sequentialReuse.telemetry[${w}]`);
      }
      assertEqual(seq.fbHash, refFbHash, 'sequentialReuse.fbHash');
      assertEqual(seq.pcmSha, refPcmSha, 'sequentialReuse.pcmSha');
      assertEqual(seq.sramSha, refSramSha, 'sequentialReuse.sramSha');
    }
  } finally {
    host.close();
  }

  // Phase C: Cross-instance determinism
  if (checkCrossInstance) {
    const host2 = wasmMod.instantiate();
    try {
      const h2 = host2.init(seed);
      assert(h2 !== 0n, 'Phase C init returned zero handle');
      const cross = replaySingleHandle(host2, h2, scriptSteps);
      for (let w = 0; w < 16; w++) {
        assertEqual(cross.telRaw[w], refTelRaw[w], `crossInstance.telemetry[${w}]`);
      }
      assertEqual(cross.fbHash, refFbHash, 'crossInstance.fbHash');
      assertEqual(cross.pcmSha, refPcmSha, 'crossInstance.pcmSha');
      assertEqual(cross.sramSha, refSramSha, 'crossInstance.sramSha');
    } finally {
      host2.close();
    }
  }

  return { refTelRaw, refFbHash, refPcmSha, refSramSha };
}
