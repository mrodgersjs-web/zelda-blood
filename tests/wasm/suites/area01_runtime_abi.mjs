// Area 1 — Runtime, ABI & Determinism (Features #1, #2, #10).
// 15 Tier 1 + 15 Tier 2 = 30 opaque-box WASM tests.

import {
  ABI_VERSION,
  AUDIO_SAMPLE_RATE,
  AUDIO_SAMPLES_PER_FRAME,
  BTN,
  DIR,
  FB_HEIGHT,
  FB_LEN,
  FB_WIDTH,
  HUD_HEIGHT,
  HUD_OVERSCAN_HEIGHT,
  LANDMARKS,
  MANDATORY_RUNTIME_EXPORTS,
  MANDATORY_ZELDA_EXPORTS,
  MODE,
  OVERWORLD_START_SCREEN,
  ROOT_KEEP_ALIVE_FLAG,
  SRAM_CRC_OFFSET,
  SRAM_LEN,
  STEP_FLAG,
  TELEMETRY_WORDS,
} from '../lib/constants.mjs';
import {
  assert,
  assert2C02PaletteBudget,
  assertDeterministicReplay,
  assertEqual,
  assertHudPlayfieldSplit,
  assertRange,
  assertTelemetryInvariants,
  assertValidFramebufferFormat,
  assertValidSram,
  corruptSramBadFlags,
  corruptSramBadMagic,
  corruptSramBadVersion,
  corruptSramFlipCrcBit,
  corruptSramFlipPayloadBit,
  corruptSramOversized,
  corruptSramTruncated,
  countDistinctColors,
  diffRegions,
  diffSramBytes,
  hashFrame,
  hashHud,
  hashHudVisible,
  hashPlayfield,
  ieeeCrc32,
  parseSram,
  samplePixel,
  sha256Hex,
  slotRegionRange,
} from '../lib/oracles.mjs';
import {
  acquireWoodenSword,
  bootToOverworld,
  enterFileSelect,
  launchSlot,
  prepareValidSramSnapshot,
  readTel,
  registerFile,
  requireEnterLocalCaveOrDungeon,
  scrollToNeighbor,
  stepFrames,
  triggerQuickSave,
  walkDir,
} from '../lib/navigator.mjs';
import { ZeldaWasmModule } from '../lib/wasm_host.mjs';

export function registerArea01(registry) {
  // =========================================================================
  // Feature #1 — Blood v0.0.25 Workspace & Freestanding wasm32 ABI
  // =========================================================================

  registry.define({
    id: 'T1-F01-01',
    tier: 1,
    features: [1],
    area: 'A1',
    properties: ['invariant'],
    profile: 'DIRECT-FAST',
    title: 'Zero host imports and complete 17 zelda_* + Blood runtime exports',
    run({ wasmModule }) {
      assert(WebAssembly.validate(wasmModule.bytes), 'WebAssembly.validate rejected zelda.wasm');
      assertEqual(wasmModule.imports.length, 0, 'WebAssembly.Module.imports.length');
      for (const req of MANDATORY_RUNTIME_EXPORTS) {
        assertEqual(wasmModule.exportMap.get(req.name), req.kind, `export:${req.name}`);
      }
      for (const name of MANDATORY_ZELDA_EXPORTS) {
        assertEqual(wasmModule.exportMap.get(name), 'function', `export:${name}`);
      }
    },
  });

  registry.define({
    id: 'T1-F01-02',
    tier: 1,
    features: [1],
    area: 'A1',
    properties: ['state'],
    profile: 'DIRECT-FAST',
    title: 'Metadata exports match Contract #1 constants and zelda_root keep-alive succeeds',
    run({ host }) {
      assertEqual(host.abiVersion(), ABI_VERSION, 'zelda_abi_version');
      assertEqual(host.framebufferLen(), FB_LEN, 'zelda_framebuffer_len');
      assertEqual(host.audioSampleRate(), AUDIO_SAMPLE_RATE, 'zelda_audio_sample_rate');
      assertEqual(host.audioSamplesPerFrame(), AUDIO_SAMPLES_PER_FRAME, 'zelda_audio_samples_per_frame');
      assertEqual(host.saveMaxLen(), SRAM_LEN, 'zelda_save_max_len');
      const rootVal = host.rootAnchor(ROOT_KEEP_ALIVE_FLAG);
      assert(Number.isInteger(rootVal) && rootVal >= 0, `zelda_root returned invalid u32: ${rootVal}`);
    },
  });

  registry.define({
    id: 'T1-F01-03',
    tier: 1,
    features: [1],
    area: 'A1',
    properties: ['transition'],
    profile: 'DIRECT-FAST',
    title: 'Full opaque handle lifecycle: init, step, soft reset, hard reset, destroy',
    run({ host }) {
      const h = host.init(1337);
      assert(typeof h === 'bigint' && h !== 0n, `Expected non-zero u64 handle, got ${h}`);
      const st = host.stepFrame(h, BTN.NONE);
      assertEqual(st.raw & STEP_FLAG.OK, STEP_FLAG.OK, 'stepFrame OK bit');
      assertEqual(host.reset(h, 1337, 0), 1, 'soft reset');
      assertEqual(host.reset(h, 1337, 1), 1, 'hard reset');
      assertEqual(host.destroy(h), 1, 'destroy handle');
    },
  });

  registry.define({
    id: 'T1-F01-04',
    tier: 1,
    features: [1],
    area: 'A1',
    properties: ['invariant'],
    profile: 'DIRECT-FAST',
    title: 'Dual-handle lockstep determinism across 300 scripted frames (telemetry, RGBA, PCM, SRAM)',
    run({ wasmModule }) {
      const script = [];
      for (let i = 0; i < 300; i++) {
        if (i === 10 || i === 11) script.push(BTN.START);
        else if (i >= 40 && i < 100) script.push(BTN.RIGHT);
        else if (i >= 120 && i < 160) script.push(BTN.UP);
        else if (i === 180) script.push(BTN.A);
        else script.push(BTN.NONE);
      }
      assertDeterministicReplay(wasmModule, 42, script);
    },
  });

  registry.define({
    id: 'T1-F01-05',
    tier: 1,
    features: [1],
    area: 'A1',
    properties: ['postcondition'],
    profile: 'DIRECT-FAST',
    title: 'blood_alloc 16-byte aligned disjoint buffers marshal RGBA, PCM, SRAM, and telemetry slices',
    run({ host }) {
      const h = host.init(77);
      const pFb = host.alloc(FB_LEN, 16);
      const pPcm = host.alloc(AUDIO_SAMPLES_PER_FRAME * 4 * 4, 16);
      const pSram = host.alloc(SRAM_LEN, 16);
      const pTel = host.alloc(TELEMETRY_WORDS * 4, 16);
      try {
        const ranges = [
          [pFb, pFb + FB_LEN],
          [pPcm, pPcm + AUDIO_SAMPLES_PER_FRAME * 16],
          [pSram, pSram + SRAM_LEN],
          [pTel, pTel + TELEMETRY_WORDS * 4],
        ];
        for (let i = 0; i < ranges.length; i++) {
          assertEqual(ranges[i][0] % 16, 0, `align[${i}]`);
          for (let j = i + 1; j < ranges.length; j++) {
            const disjoint = ranges[i][1] <= ranges[j][0] || ranges[j][1] <= ranges[i][0];
            assert(disjoint, `Allocations ${i} and ${j} overlap`);
          }
        }
        host.stepFrame(h, BTN.NONE);
        assertEqual(host.raw.renderRgba(h, pFb, FB_LEN), FB_LEN, 'raw.renderRgba');
        assertEqual(host.raw.drainAudio(h, pPcm, AUDIO_SAMPLES_PER_FRAME * 4), AUDIO_SAMPLES_PER_FRAME, 'raw.drainAudio');
        assertEqual(host.raw.saveExport(h, pSram, SRAM_LEN), SRAM_LEN, 'raw.saveExport');
        assertEqual(host.raw.readTelemetry(h, pTel, TELEMETRY_WORDS), TELEMETRY_WORDS, 'raw.readTelemetry');
      } finally {
        host.free(pTel, TELEMETRY_WORDS * 4);
        host.free(pSram, SRAM_LEN);
        host.free(pPcm, AUDIO_SAMPLES_PER_FRAME * 16);
        host.free(pFb, FB_LEN);
      }
    },
  });

  registry.define({
    id: 'T2-F01-01',
    tier: 2,
    features: [1],
    area: 'A1',
    properties: ['precondition'],
    profile: 'DIRECT-FAST',
    title: 'Invalid handles (0n and 0xDEADBEEF_CAFEBABEn) return 0 cleanly across all handle exports',
    run({ host }) {
      const badHandles = [0n, 0xdeadbeefcafebaben];
      for (const bad of badHandles) {
        assertEqual(host.raw.stepFrame(bad, 0), 0, `stepFrame(${bad})`);
        assertEqual(host.raw.renderRgba(bad, host.fbPtr, FB_LEN), 0, `renderRgba(${bad})`);
        assertEqual(host.raw.drainAudio(bad, host.pcmPtr, 800), 0, `drainAudio(${bad})`);
        assertEqual(host.raw.saveExport(bad, host.sramPtr, SRAM_LEN), 0, `saveExport(${bad})`);
        assertEqual(host.raw.saveLoad(bad, host.sramPtr, SRAM_LEN), 0, `saveLoad(${bad})`);
        assertEqual(host.raw.readTelemetry(bad, host.telemetryPtr, TELEMETRY_WORDS), 0, `readTelemetry(${bad})`);
        assertEqual(host.raw.isSaveDirty(bad), 0, `isSaveDirty(${bad})`);
        assertEqual(host.raw.clearSaveDirty(bad), 0, `clearSaveDirty(${bad})`);
        assertEqual(host.raw.reset(bad, 1, 0), 0, `reset(${bad})`);
        assertEqual(host.raw.destroy(bad), 0, `destroy(${bad})`);
      }
    },
  });

  registry.define({
    id: 'T2-F01-02',
    tier: 2,
    features: [1],
    area: 'A1',
    properties: ['precondition'],
    profile: 'DIRECT-FAST',
    title: 'Use-after-destroy and double-destroy rejected while fresh handle remains valid (ABA safe)',
    run({ host }) {
      const h1 = host.init(11);
      assert(h1 !== 0n, 'h1 valid');
      assertEqual(host.destroy(h1), 1, 'first destroy');
      assertEqual(host.destroy(h1), 0, 'double destroy must return 0');
      assertEqual(host.raw.stepFrame(h1, 0), 0, 'use-after-destroy stepFrame must return 0');
      const h2 = host.init(99);
      assert(h2 !== 0n && h2 !== h1, `Expected fresh distinct handle h2 !== h1 (${h2} vs ${h1})`);
      assert(host.stepFrame(h2, 0).ok, 'fresh handle h2 steps cleanly');
      assertEqual(host.raw.stepFrame(h1, 0), 0, 'stale h1 still rejected after h2 init');
    },
  });

  registry.define({
    id: 'T2-F01-03',
    tier: 2,
    features: [1],
    area: 'A1',
    properties: ['precondition'],
    profile: 'DIRECT-FAST',
    title: 'Undersized output slices with 0xA5 guard canaries return 0 with zero OOB corruption',
    run({ host }) {
      const h = host.init(123);
      host.stepFrame(h, BTN.NONE);

      const fbCan = host.allocCanaryBuffer(FB_LEN);
      const sramCan = host.allocCanaryBuffer(SRAM_LEN);
      const telCan = host.allocCanaryBuffer(TELEMETRY_WORDS * 4);
      const pcmCan = host.allocCanaryBuffer(64);
      try {
        assertEqual(host.raw.renderRgba(h, fbCan.payloadPtr, FB_LEN - 1), 0, 'undersized rgba');
        assertEqual(host.raw.saveExport(h, sramCan.payloadPtr, SRAM_LEN - 1), 0, 'undersized sram');
        assertEqual(host.raw.readTelemetry(h, telCan.payloadPtr, TELEMETRY_WORDS - 1), 0, 'undersized telemetry');
        assertEqual(host.raw.drainAudio(h, pcmCan.payloadPtr, 0), 0, 'zero-len pcm');

        assert(fbCan.verifyCanaries().ok, 'fb canary corrupted');
        assert(sramCan.verifyCanaries().ok, 'sram canary corrupted');
        assert(telCan.verifyCanaries().ok, 'telemetry canary corrupted');
        assert(pcmCan.verifyCanaries().ok, 'pcm canary corrupted');
      } finally {
        pcmCan.free();
        telCan.free();
        sramCan.free();
        fbCan.free();
      }
    },
  });

  registry.define({
    id: 'T2-F01-04',
    tier: 2,
    features: [1],
    area: 'A1',
    properties: ['invariant'],
    profile: 'DIRECT-FAST',
    title: 'Concurrent handle isolation: advancing h1 to Overworld leaves idle h2 on Title at frame 0',
    run({ host, wasmModule }) {
      const h1 = host.init(1);
      const h2 = host.init(2);
      const sram2Before = sha256Hex(host.saveExport(h2).bytes);
      bootToOverworld(host, h1, { name: 'LINK', wasmModule, allowDirectStart: true });
      walkDir(host, h1, DIR.RIGHT, 12);

      const t1 = readTel(host, h1).t;
      const t2 = readTel(host, h2).t;
      assertEqual(t1.mode, MODE.OVERWORLD, 'h1 in OVERWORLD');
      assertEqual(t2.mode, MODE.TITLE, 'h2 untouched on TITLE');
      assertEqual(t2.frameLo, 0, 'h2 frameLo untouched');
      assertEqual(sha256Hex(host.saveExport(h2).bytes), sram2Before, 'h2 SRAM untouched');
    },
  });

  registry.define({
    id: 'T2-F01-05',
    tier: 2,
    features: [1],
    area: 'A1',
    properties: ['invariant'],
    profile: 'DIRECT-FAST',
    title: '10 init->500f->destroy cycles keep memory bounded and handle (0,0) empty slices safely',
    run({ host }) {
      // Warm up 1 cycle to establish steady-state arena high-water mark.
      let h = host.init(1);
      stepFrames(host, h, 200, BTN.NONE);
      host.destroy(h);
      const baselineBytes = host.memoryBytes();

      for (let c = 0; c < 10; c++) {
        h = host.init(100 + c);
        assert(h !== 0n, `cycle ${c} init failed`);
        stepFrames(host, h, 500, BTN.NONE);
        // Empty (0, 0) slice probes must be legal non-trapping 0 returns.
        assertEqual(host.raw.renderRgba(h, 0, 0), 0, 'empty (0,0) renderRgba');
        assertEqual(host.raw.drainAudio(h, 0, 0), 0, 'empty (0,0) drainAudio');
        assertEqual(host.raw.saveExport(h, 0, 0), 0, 'empty (0,0) saveExport');
        assertEqual(host.raw.readTelemetry(h, 0, 0), 0, 'empty (0,0) readTelemetry');
        assertEqual(host.destroy(h), 1, `cycle ${c} destroy`);
      }

      const trapPtr = host.raw.lastTrapPtr();
      assert(trapPtr >= 0 && trapPtr < host.memoryBytes(), `Invalid __blood_last_trap_ptr: ${trapPtr}`);
      const deltaBytes = host.memoryBytes() - baselineBytes;
      assert(
        deltaBytes <= 2 * 1024 * 1024,
        `Unbounded WASM memory growth across 10 lifecycle cycles: +${deltaBytes} bytes`
      );
    },
  });

  // =========================================================================
  // Feature #2 — Native 256x240 Framebuffer & 64 px HUD Split
  // =========================================================================

  registry.define({
    id: 'T1-F02-01',
    tier: 1,
    features: [2],
    area: 'A1',
    properties: ['postcondition'],
    profile: 'DIRECT-FAST',
    title: 'zelda_render_rgba writes 245,760 opaque RGBA bytes on Title, FileSelect, and Overworld',
    run({ host, wasmModule }) {
      const h = host.init(10);
      stepFrames(host, h, 4, BTN.NONE);
      const fbTitle = host.renderRgba(h);
      assertEqual(fbTitle.written, FB_LEN, 'title written');
      assertValidFramebufferFormat(fbTitle.pixels, 'Title');

      enterFileSelect(host, h);
      const fbFs = host.renderRgba(h);
      assertEqual(fbFs.written, FB_LEN, 'fileSelect written');
      assertValidFramebufferFormat(fbFs.pixels, 'FileSelect');

      bootToOverworld(host, h, { name: 'LINK', wasmModule });
      const fbOw = host.renderRgba(h);
      assertEqual(fbOw.written, FB_LEN, 'overworld written');
      assertValidFramebufferFormat(fbOw.pixels, 'Overworld');
    },
  });

  registry.define({
    id: 'T1-F02-02',
    tier: 1,
    features: [2],
    area: 'A1',
    properties: ['state'],
    profile: 'DIRECT-FAST',
    title: 'Overworld H-8 renders non-blank pixel variance in both HUD (y=8..63) and Playfield (y=64..239)',
    run({ host, wasmModule }) {
      const h = host.init(20);
      bootToOverworld(host, h, { name: 'LINK', wasmModule });
      const { pixels } = host.renderRgba(h);
      const hudStats = countDistinctColors(pixels, { x: 0, y: HUD_OVERSCAN_HEIGHT, w: FB_WIDTH, h: HUD_HEIGHT - HUD_OVERSCAN_HEIGHT });
      const pfStats = countDistinctColors(pixels, { x: 0, y: HUD_HEIGHT, w: FB_WIDTH, h: FB_HEIGHT - HUD_HEIGHT });
      assert(hudStats.distinctColors >= 2, `HUD band appears blank (${hudStats.distinctColors} colors)`);
      assert(pfStats.distinctColors >= 3, `Playfield band appears blank (${pfStats.distinctColors} colors)`);
    },
  });

  registry.define({
    id: 'T1-F02-03',
    tier: 1,
    features: [2],
    area: 'A1',
    properties: ['invariant'],
    profile: 'DIRECT-FAST',
    title: 'Link link_y stays strictly inside playfield [64..239] across Overworld and Cave gameplay',
    run({ host, wasmModule }) {
      const h = host.init(21);
      bootToOverworld(host, h, { name: 'LINK', wasmModule });
      for (const dir of [DIR.UP, DIR.RIGHT, DIR.DOWN, DIR.LEFT]) {
        const { trace } = walkDir(host, h, dir, 15);
        for (const t of trace) {
          assertRange(t.linkY, HUD_HEIGHT, FB_HEIGHT - 1, `overworld linkY dir=${dir}`);
        }
      }
      const caveT = requireEnterLocalCaveOrDungeon(host, h, {
        expectedMode: MODE.CAVE,
        label: 'H-8 cave',
      });
      assertRange(caveT.linkY, HUD_HEIGHT, FB_HEIGHT - 1, 'cave linkY');
    },
  });

  registry.define({
    id: 'T1-F02-04',
    tier: 1,
    features: [2],
    area: 'A1',
    properties: ['transition'],
    profile: 'DIRECT-FAST',
    title: 'Walking across H-8 mutates playfield pixels while visible HUD (y=8..63) stays identical',
    run({ host, wasmModule }) {
      const h = host.init(22);
      bootToOverworld(host, h, { name: 'LINK', wasmModule });
      const fbBefore = host.renderRgba(h).pixels;
      const hudBefore = hashHudVisible(fbBefore);
      walkDir(host, h, DIR.RIGHT, 16);
      const fbAfter = host.renderRgba(h).pixels;
      assertEqual(hashHudVisible(fbAfter), hudBefore, 'HUD visible band unchanged during walk');
      const pfDiff = diffRegions(fbBefore, fbAfter, { x: 0, y: HUD_HEIGHT, w: FB_WIDTH, h: FB_HEIGHT - HUD_HEIGHT });
      assert(pfDiff.changedPixels > 30, `Expected playfield delta > 30 px, got ${pfDiff.changedPixels}`);
    },
  });

  registry.define({
    id: 'T1-F02-05',
    tier: 1,
    features: [2],
    area: 'A1',
    properties: ['postcondition'],
    profile: 'DIRECT-FAST',
    title: 'Exact 64 px HUD split terminates cleanly at scanline y=64 separating dark HUD from playfield',
    run({ host, wasmModule }) {
      const h = host.init(23);
      bootToOverworld(host, h, { name: 'LINK', wasmModule, allowDirectStart: true });
      const { pixels } = host.renderRgba(h);
      const split = assertHudPlayfieldSplit(pixels, 'T1-F02-05');
      assertRange(split.splitCols, 128, FB_WIDTH, 'HUD/playfield split scanline transition columns');
    },
  });

  registry.define({
    id: 'T2-F02-01',
    tier: 2,
    features: [2],
    area: 'A1',
    properties: ['invariant'],
    profile: 'DIRECT-FAST',
    title: 'Render purity: consecutive zelda_render_rgba calls are bit-identical and do not advance frame_lo',
    run({ host, wasmModule }) {
      const h = host.init(24);
      bootToOverworld(host, h, { name: 'LINK', wasmModule });
      const tBefore = readTel(host, h).t;
      const fb1 = host.renderRgba(h).pixels;
      const fb2 = host.renderRgba(h).pixels;
      const tAfter = readTel(host, h).t;
      assertEqual(hashFrame(fb1), hashFrame(fb2), 'consecutive render hashes');
      assertEqual(tAfter.frameLo, tBefore.frameLo, 'frame_lo unchanged by render');
    },
  });

  registry.define({
    id: 'T2-F02-02',
    tier: 2,
    features: [2],
    area: 'A1',
    properties: ['invariant'],
    profile: 'DIRECT-FAST',
    title: 'Render-decoupling equivalence: rendering every frame matches headless stepping then rendering at f=120',
    run({ wasmModule }) {
      const hostA = wasmModule.instantiate();
      const hostB = wasmModule.instantiate();
      try {
        const hA = hostA.init(25);
        const hB = hostB.init(25);
        for (let f = 0; f < 120; f++) {
          const btn = f === 10 ? BTN.START : BTN.NONE;
          hostA.stepFrame(hA, btn);
          hostA.renderRgbaView(hA);
          hostB.stepFrame(hB, btn);
          if ((f & 3) === 3) {
            hostA.drainAudio(hA);
            hostB.drainAudio(hB);
          }
        }
        const hashA = hashFrame(hostA.renderRgba(hA).pixels);
        const hashB = hashFrame(hostB.renderRgba(hB).pixels);
        assertEqual(hashA, hashB, 'render-every-frame vs headless frame-120 hash');
      } finally {
        hostA.close();
        hostB.close();
      }
    },
  });

  registry.define({
    id: 'T2-F02-03',
    tier: 2,
    features: [2],
    area: 'A1',
    properties: ['precondition'],
    profile: 'DIRECT-FAST',
    title: 'Render slice boundaries: len=0/1024/245759 return 0; oversized len=245824 writes exact 245760 preserving canary',
    run({ host }) {
      const h = host.init(26);
      host.stepFrame(h, BTN.NONE);
      const overCan = host.allocCanaryBuffer(FB_LEN + 64);
      try {
        assertEqual(host.raw.renderRgba(h, overCan.payloadPtr, 0), 0, 'len=0');
        assertEqual(host.raw.renderRgba(h, overCan.payloadPtr, 1024), 0, 'len=1024');
        assertEqual(host.raw.renderRgba(h, overCan.payloadPtr, FB_LEN - 1), 0, 'len=245759');
        assert(overCan.verifyCanaries().ok, 'canaries intact after rejected renders');

        // Fill tail bytes [FB_LEN..FB_LEN+64) with 0x5A and pass oversized len.
        host.memU8(overCan.payloadPtr + FB_LEN, 64).fill(0x5a);
        assertEqual(host.raw.renderRgba(h, overCan.payloadPtr, FB_LEN + 64), FB_LEN, 'oversized len returns 245760');
        const tail = host.memU8(overCan.payloadPtr + FB_LEN, 64);
        for (let i = 0; i < 64; i++) {
          assertEqual(tail[i], 0x5a, `oversized tail byte[${i}] untouched`);
        }
        assert(overCan.verifyCanaries().ok, 'canaries intact after oversized render');
      } finally {
        overCan.free();
      }
    },
  });

  registry.define({
    id: 'T2-F02-04',
    tier: 2,
    features: [2],
    area: 'A1',
    properties: ['invariant'],
    profile: 'DIRECT-FAST',
    title: 'Mid-scroll HUD invariance across both horizontal and vertical screen transitions',
    run({ host, wasmModule }) {
      const h = host.init(27);
      bootToOverworld(host, h, { name: 'LINK', wasmModule });
      const fbPreH = host.renderRgba(h).pixels;
      assertValidFramebufferFormat(fbPreH, 'T2-F02-04-preH');
      assertHudPlayfieldSplit(fbPreH, 'T2-F02-04-preH');

      const hRes = scrollToNeighbor(host, h, DIR.RIGHT, { verifyHud: true });
      assert(hRes.crossed, 'Failed H-scroll from H-8 to I-8');
      assertRange(hRes.scrollFrames, 62, 66, 'T2-F02-04 H-scroll duration');
      assert(hRes.hudUnchanged, 'HUD mutated during horizontal scroll');
      assert(hRes.pfChanged, 'Playfield static during horizontal scroll');
      assert2C02PaletteBudget(host.renderRgba(h).pixels, { label: 'T2-F02-04-postH' });

      const vRes = scrollToNeighbor(host, h, DIR.UP, { verifyHud: true });
      assert(vRes.crossed, 'Failed V-scroll north from I-8');
      assertRange(vRes.scrollFrames, 42, 46, 'T2-F02-04 V-scroll duration');
      assert(vRes.hudUnchanged, 'HUD mutated during vertical scroll');
      assert(vRes.pfChanged, 'Playfield static during vertical scroll');
      const fbPostV = host.renderRgba(h).pixels;
      assertValidFramebufferFormat(fbPostV, 'T2-F02-04-postV');
      assert2C02PaletteBudget(fbPostV, { label: 'T2-F02-04-postV' });
      assertHudPlayfieldSplit(fbPostV, 'T2-F02-04-postV');
    },
  });

  registry.define({
    id: 'T2-F02-05',
    tier: 2,
    features: [2],
    area: 'A1',
    properties: ['invariant'],
    profile: 'DIRECT-FAST',
    title: 'Extreme framebuffer corners and HUD split boundary remain opaque 2C02 pixels across modes',
    run({ host, wasmModule }) {
      const h = host.init(28);
      const checkCorners = (label) => {
        const { pixels } = host.renderRgba(h);
        assert2C02PaletteBudget(pixels, { label, minColors: 2 });
        for (const [x, y] of [[0, 0], [255, 0], [0, 239], [255, 239], [0, 63], [255, 64]]) {
          assertEqual(samplePixel(pixels, x, y).a, 0xff, `${label} corner(${x},${y}).alpha`);
        }
      };
      stepFrames(host, h, 4, BTN.NONE);
      checkCorners('Title');
      enterFileSelect(host, h);
      checkCorners('FileSelect');
      bootToOverworld(host, h, { name: 'LINK', wasmModule });
      checkCorners('Overworld');
      requireEnterLocalCaveOrDungeon(host, h, { expectedMode: MODE.CAVE, label: 'H-8 cave' });
      checkCorners('Cave');
    },
  });

  // =========================================================================
  // Feature #10 — Deterministic Binary Save RAM (CRC32)
  // =========================================================================

  registry.define({
    id: 'T1-F10-01',
    tier: 1,
    features: [10],
    area: 'A1',
    properties: ['state'],
    profile: 'DIRECT-FAST',
    title: 'zelda_save_export returns 2048 bytes with "ZBLD" magic, version 1, flags 0, and IEEE CRC32',
    run({ host }) {
      const h = host.init(101);
      const { written, bytes } = host.saveExport(h);
      assertEqual(written, SRAM_LEN, 'saveExport length');
      assertValidSram(bytes, 'fresh-sram');
    },
  });

  registry.define({
    id: 'T1-F10-02',
    tier: 1,
    features: [10],
    area: 'A1',
    properties: ['postcondition'],
    profile: 'DIRECT-FAST',
    title: 'Full SRAM round-trip persists Wooden Sword across hard reset and restores 3 full hearts at H-8',
    run({ host, wasmModule }) {
      const h = host.init(102);
      acquireWoodenSword(host, h, { wasmModule });
      triggerQuickSave(host, h);
      const exported = host.saveExport(h);
      assertEqual(exported.written, SRAM_LEN, 'exported len');
      assertValidSram(exported.bytes, 'sword-sram');

      assertEqual(host.reset(h, 102, 1), 1, 'hard reset');
      assertEqual(host.saveLoad(h, exported.bytes), 1, 'saveLoad valid SRAM');
      const t = launchSlot(host, h, 0);
      assertEqual(t.mode, MODE.OVERWORLD, 'restored OVERWORLD');
      assertEqual(t.screenId, OVERWORLD_START_SCREEN, 'restored H-8');
      assertEqual(t.sword, 1, 'restored Wooden Sword');
      assertEqual(t.maxHpHalf, 6, 'restored maxHpHalf');
      assertEqual(t.hpHalf, 6, 'restored 3 full hearts');
    },
  });

  registry.define({
    id: 'T1-F10-03',
    tier: 1,
    features: [10],
    area: 'A1',
    properties: ['transition'],
    profile: 'DIRECT-FAST',
    title: 'Save dirty flag lifecycle synchronizes zelda_is_save_dirty, step flag 0x02, telemetry b27, and clear',
    run({ host, wasmModule }) {
      const h = host.init(103);
      assertEqual(host.isSaveDirty(h), 0, 'fresh init not dirty');
      registerFile(host, h, 'LINK', { wasmModule });
      assertEqual(host.isSaveDirty(h), 1, 'dirty after registration');
      const st = host.stepFrame(h, BTN.NONE);
      assert(st.saveDirty, 'step flag 0x02 set when dirty');
      assert(readTel(host, h).t.saveDirty, 'telemetry bit 27 set when dirty');

      assertEqual(host.clearSaveDirty(h), 1, 'clearSaveDirty returns 1');
      assertEqual(host.isSaveDirty(h), 0, 'dirty cleared');
      assert(!host.stepFrame(h, BTN.NONE).saveDirty, 'step flag 0x02 cleared');
      assert(!readTel(host, h).t.saveDirty, 'telemetry bit 27 cleared');
    },
  });

  registry.define({
    id: 'T1-F10-04',
    tier: 1,
    features: [10],
    area: 'A1',
    properties: ['postcondition'],
    profile: 'DIRECT-FAST',
    title: 'Soft reset (hard=0) preserves exported SRAM identically while hard reset (hard=1) wipes slots',
    run({ host, wasmModule }) {
      const h = host.init(104);
      registerFile(host, h, 'LINK', { wasmModule });
      const before = host.saveExport(h).bytes;
      const hashBefore = sha256Hex(before);

      assertEqual(host.reset(h, 104, 0), 1, 'soft reset');
      const afterSoft = host.saveExport(h).bytes;
      assertEqual(sha256Hex(afterSoft), hashBefore, 'soft reset preserves SRAM');

      assertEqual(host.reset(h, 104, 1), 1, 'hard reset');
      const afterHard = host.saveExport(h).bytes;
      assertValidSram(afterHard, 'post-hard-reset');
      assert(sha256Hex(afterHard) !== hashBefore, 'hard reset clears registered slots and updates CRC');
    },
  });

  registry.define({
    id: 'T1-F10-05',
    tier: 1,
    features: [10],
    area: 'A1',
    properties: ['invariant'],
    profile: 'DIRECT-FAST',
    title: 'Registering Slots 0, 1, 2 sequentially mutates disjoint 678-byte slot regions and updates CRC32',
    run({ host, wasmModule }) {
      const h = host.init(105);
      const s0 = host.saveExport(h).bytes;
      assertEqual(sha256Hex(s0), sha256Hex(host.saveExport(h).bytes), 'idempotent export');

      registerFile(host, h, 'HERO1', { wasmModule });
      const s1 = host.saveExport(h).bytes;
      assertValidSram(s1, 'after-slot0');
      const r0 = slotRegionRange(0);
      assert(diffSramBytes(s0, s1, r0.start, r0.end).changedCount > 0, 'slot 0 region mutated');

      registerFile(host, h, 'HERO2', { wasmModule });
      const s2 = host.saveExport(h).bytes;
      assertValidSram(s2, 'after-slot1');
      const r1 = slotRegionRange(1);
      assert(diffSramBytes(s1, s2, r1.start, r1.end).changedCount > 0, 'slot 1 region mutated');

      registerFile(host, h, 'HERO3', { wasmModule });
      const s3 = host.saveExport(h).bytes;
      assertValidSram(s3, 'after-slot2');
      const r2 = slotRegionRange(2);
      assert(diffSramBytes(s2, s3, r2.start, r2.end).changedCount > 0, 'slot 2 region mutated');
    },
  });

  registry.define({
    id: 'T2-F10-01',
    tier: 2,
    features: [10],
    area: 'A1',
    properties: ['precondition'],
    profile: 'DIRECT-FAST',
    title: 'Bad magic ("NOPE") with valid recomputed CRC32 is rejected atomically leaving live SRAM untouched',
    run({ host, wasmModule }) {
      const h = host.init(106);
      const valid = prepareValidSramSnapshot(host, h, { wasmModule });
      const hashBefore = sha256Hex(valid);
      const badMagic = corruptSramBadMagic(valid, 'NOPE');
      assertEqual(host.saveLoad(h, badMagic), 0, 'bad magic must return 0');
      assertEqual(sha256Hex(host.saveExport(h).bytes), hashBefore, 'live SRAM untouched');
    },
  });

  registry.define({
    id: 'T2-F10-02',
    tier: 2,
    features: [10],
    area: 'A1',
    properties: ['precondition'],
    profile: 'DIRECT-FAST',
    title: 'Unsupported schema versions (0, 2, 65535) and non-zero flags (1, 2, 255) with valid CRC32 are rejected',
    run({ host, wasmModule }) {
      const h = host.init(107);
      const valid = prepareValidSramSnapshot(host, h, { wasmModule });
      const hdr = parseSram(valid);
      assertEqual(hdr.magic, 'ZBLD', 'baseline SRAM magic');
      assertEqual(hdr.version, 1, 'baseline SRAM schema version === 1');
      assertEqual(hdr.flags, 0, 'baseline SRAM flags === 0');
      assert(hdr.crcValid && hdr.headerValid, 'baseline SRAM header & CRC valid');
      const dirtyBefore = host.isSaveDirty(h);
      const hashBefore = sha256Hex(valid);
      for (const badVer of [0, 2, 65535]) {
        assertEqual(host.saveLoad(h, corruptSramBadVersion(valid, badVer)), 0, `reject version=${badVer}`);
      }
      for (const badFlag of [1, 2, 255]) {
        assertEqual(host.saveLoad(h, corruptSramBadFlags(valid, badFlag)), 0, `reject flags=${badFlag}`);
      }
      assertEqual(host.isSaveDirty(h), dirtyBefore, 'rejected header loads preserve save_dirty');
      assertEqual(sha256Hex(host.saveExport(h).bytes), hashBefore, 'live SRAM preserved');
    },
  });

  registry.define({
    id: 'T2-F10-03',
    tier: 2,
    features: [10],
    area: 'A1',
    properties: ['precondition'],
    profile: 'DIRECT-FAST',
    title: 'Single-bit flips across all 3 save slots or any IEEE CRC32 byte are rejected atomically',
    run({ host, wasmModule }) {
      const h = host.init(108);
      const valid = prepareValidSramSnapshot(host, h, { wasmModule });
      const dv = new DataView(valid.buffer, valid.byteOffset, valid.byteLength);
      assertEqual(
        dv.getUint32(SRAM_CRC_OFFSET, true),
        ieeeCrc32(valid.subarray(0, SRAM_CRC_OFFSET)),
        'exported SRAM carries exact IEEE 802.3 CRC32'
      );
      const hashBefore = sha256Hex(valid);
      const slotOffsets = [
        slotRegionRange(0).start + 1,
        slotRegionRange(1).start + 17,
        slotRegionRange(2).end - 1,
      ];
      for (const off of slotOffsets) {
        assertEqual(host.saveLoad(h, corruptSramFlipPayloadBit(valid, off, 0)), 0, `reject payload flip @${off}`);
      }
      for (const d of [0, 1, 2, 3]) {
        assertEqual(host.saveLoad(h, corruptSramFlipCrcBit(valid, d, 7)), 0, `reject crc flip +${d}`);
      }
      assertEqual(sha256Hex(host.saveExport(h).bytes), hashBefore, 'live SRAM untouched');
    },
  });

  registry.define({
    id: 'T2-F10-04',
    tier: 2,
    features: [10],
    area: 'A1',
    properties: ['precondition'],
    profile: 'DIRECT-FAST',
    title: 'Invalid SRAM lengths (0, 128, 2047, 2049) rejected by saveLoad and 2047 rejected by saveExport',
    run({ host }) {
      const h = host.init(109);
      const valid = host.saveExport(h).bytes;
      for (const len of [0, 128, 2047]) {
        assertEqual(host.saveLoad(h, corruptSramTruncated(valid, len)), 0, `reject saveLoad len=${len}`);
      }
      assertEqual(host.saveLoad(h, corruptSramOversized(valid, 2049)), 0, 'reject saveLoad len=2049');
      assertEqual(host.raw.saveExport(h, host.sramPtr, 2047), 0, 'reject saveExport len=2047');
    },
  });

  registry.define({
    id: 'T2-F10-05',
    tier: 2,
    features: [10],
    area: 'A1',
    properties: ['invariant'],
    profile: 'DIRECT-FAST',
    title: 'Cross-handle SRAM export from h1 loads into fresh h2 and re-exports bit-identically',
    run({ wasmModule }) {
      const host1 = wasmModule.instantiate();
      const host2 = wasmModule.instantiate();
      try {
        const h1 = host1.init(110);
        const s1 = prepareValidSramSnapshot(host1, h1, { wasmModule });
        assertValidSram(s1, 'h1-sram');

        const h2 = host2.init(220);
        assertEqual(host2.saveLoad(h2, s1), 1, 'h2 saveLoad');
        const s2 = host2.saveExport(h2).bytes;
        assertValidSram(s2, 'h2-sram');
        assertEqual(sha256Hex(s2), sha256Hex(s1), 'bit-identical cross-handle SRAM');
      } finally {
        host1.close();
        host2.close();
      }
    },
  });
}
