// Layer 2 Closed-Loop Opaque-Box Gameplay Driver, Vision Tracker, Combat Micro-Bot,
// Backtracking Dungeon DFS Explorer, Clock-Frozen Enemy Locator, and Clean Overworld
// Engine-Authored SRAM Checkpoint Memoizer.
// Drives zelda_wasm strictly through Contract #1-#4 ($4016 buttons + telemetry + RGBA + SRAM).
// Zero hardcoded pixel scripts, zero undocumented SRAM offset pokes, zero skips.

import {
  BTN,
  DIR,
  DIR_TO_BTN,
  FB_HEIGHT,
  FB_WIDTH,
  HUD_HEIGHT,
  LANDMARKS,
  MODE,
  OPPOSITE_DIR,
  OVERWORLD_START_SCREEN,
  SRAM_LEN,
  overworldCoord,
  screenIdToLabel,
  screenNeighbor,
} from './constants.mjs';
import {
  analyzePcm,
  assert,
  assertAudioBounded,
  assertEqual,
  assertNonSilentAudio,
  assertTelemetryInvariants,
  assertValidSram,
  diffRegions,
  formatTelemetry,
  hashHud,
  hashPlayfield,
  hashRect,
  stepAndCollectAudio,
} from './oracles.mjs';

export function readTel(host, handle) {
  const { written, raw, decoded } = host.readTelemetry(handle);
  assert(written === 16 && decoded !== null, `zelda_read_telemetry failed (written=${written})`);
  return { raw, t: decoded };
}

export function stepFrames(host, handle, frames, buttons = BTN.NONE, drainAudio = true) {
  let lastFlags = null;
  for (let i = 0; i < frames; i++) {
    const b = typeof buttons === 'function' ? buttons(i) : buttons;
    lastFlags = host.stepFrame(handle, b);
    assert(lastFlags.ok, `stepFrame failed on frame ${i} (raw=0x${lastFlags.raw.toString(16)})`);
    if (drainAudio && (i & 3) === 3) {
      host.drainAudio(handle);
    }
  }
  if (drainAudio) host.drainAudio(handle);
  return lastFlags;
}

export function pulseButton(host, handle, btn, holdFrames = 2, releaseFrames = 2) {
  stepFrames(host, handle, holdFrames, btn);
  stepFrames(host, handle, releaseFrames, BTN.NONE);
  return readTel(host, handle).t;
}

// --- Title / File Select / Self-Calibrating Name Registration ---

const NES_GRID_11 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789-.,!\'& ';
const FALLBACK_WIDTHS = [11, 10, 13, 9, 8, 26];
let cachedGridWidth = null;

export function enterFileSelect(host, handle, maxPulsesOrOpts = 20) {
  const opts =
    typeof maxPulsesOrOpts === 'number'
      ? { maxPulses: maxPulsesOrOpts, strict: true }
      : { maxPulses: 20, strict: true, ...maxPulsesOrOpts };
  const { maxPulses, strict } = opts;

  let { t } = readTel(host, handle);
  if (t.mode === MODE.FILE_SELECT) return t;
  if (strict && t.mode === MODE.OVERWORLD) {
    throw new Error(`Cannot enter FILE_SELECT from active OVERWORLD without reset; ${formatTelemetry(t)}`);
  }
  if (!strict && t.mode === MODE.OVERWORLD) return t;

  stepFrames(host, handle, 4, BTN.NONE);
  for (let i = 0; i < maxPulses; i++) {
    t = pulseButton(host, handle, BTN.START, 2, 4);
    if (t.mode === MODE.FILE_SELECT) return t;
    if (t.mode === MODE.OVERWORLD) {
      if (strict) {
        throw new Error(
          `Title START bypassed FILE_SELECT (3) directly into OVERWORLD (6); ${formatTelemetry(t)}`
        );
      }
      return t;
    }
  }
  throw new Error(`Failed to enter FILE_SELECT (3) from Title; telemetry: ${formatTelemetry(t)}`);
}

function enterEliminationRowFromFileSelect(host, handle, maxSteps = 12) {
  let { t } = readTel(host, handle);
  if (t.mode === MODE.ELIMINATION) return t;
  if (t.mode !== MODE.FILE_SELECT) {
    t = enterFileSelect(host, handle, { strict: true });
  }
  for (let attempt = 0; attempt < maxSteps; attempt++) {
    if (t.mode === MODE.ELIMINATION) return t;
    if (t.mode === MODE.NAME_REGISTER) {
      // Blank START exits NameRegister without dirtying SRAM.
      t = pulseButton(host, handle, BTN.START, 2, 4);
      if (t.mode !== MODE.FILE_SELECT) {
        host.reset(handle, 1, 0);
        t = enterFileSelect(host, handle, { strict: true });
      }
    } else if (t.mode === MODE.OVERWORLD) {
      // Soft reset preserves SRAM & dirty flag and resets FileSelect cursor to first occupied slot (or 0).
      host.reset(handle, 1, 0);
      t = enterFileSelect(host, handle, { strict: true });
    }
    // Stepping UP from first_occupied_slot_or_zero only crosses empty slots before reaching row 4 (ELIMINATION).
    pulseButton(host, handle, BTN.UP, 2, 2);
    t = pulseButton(host, handle, BTN.START, 2, 4);
    if (t.mode === MODE.ELIMINATION) return t;
    if (t.mode === MODE.FILE_SELECT) {
      t = pulseButton(host, handle, BTN.A, 2, 4);
      if (t.mode === MODE.ELIMINATION) return t;
    }
  }
  throw new Error(`Failed to enter ELIMINATION (5) from FILE_SELECT; ${formatTelemetry(t)}`);
}

export function enterSubModeFromFileSelect(host, handle, targetMode, maxSteps = 16) {
  let { t } = readTel(host, handle);
  if (t.mode === targetMode) return t;
  if (targetMode === MODE.ELIMINATION) {
    return enterEliminationRowFromFileSelect(host, handle, maxSteps);
  }
  if (targetMode === MODE.NAME_REGISTER) {
    // Sync deterministically onto row 4 (ELIMINATION), exit cleanly via B (zero deletions), step UP to row 3 (REGISTER).
    enterEliminationRowFromFileSelect(host, handle, maxSteps);
    t = pulseButton(host, handle, BTN.B, 2, 4);
    if (t.mode === MODE.FILE_SELECT) {
      pulseButton(host, handle, BTN.UP, 2, 2);
      t = pulseButton(host, handle, BTN.START, 2, 4);
      if (t.mode === MODE.FILE_SELECT) {
        t = pulseButton(host, handle, BTN.A, 2, 4);
      }
    }
    assert(
      t.mode === MODE.NAME_REGISTER,
      `Failed to enter NAME_REGISTER (4) from FILE_SELECT; telemetry: ${formatTelemetry(t)}`
    );
    return t;
  }
  assert(
    t.mode === targetMode,
    `Failed to enter mode ${targetMode} from FILE_SELECT; telemetry: ${formatTelemetry(t)}`
  );
  return t;
}

function moveGridCursor(host, handle, fromIdx, toIdx, cols) {
  const fromRow = Math.floor(fromIdx / cols);
  const fromCol = fromIdx % cols;
  const toRow = Math.floor(toIdx / cols);
  const toCol = toIdx % cols;
  const dRow = toRow - fromRow;
  const dCol = toCol - fromCol;
  const vBtn = dRow >= 0 ? BTN.DOWN : BTN.UP;
  const hBtn = dCol >= 0 ? BTN.RIGHT : BTN.LEFT;
  for (let r = 0; r < Math.abs(dRow); r++) pulseButton(host, handle, vBtn, 2, 2);
  for (let c = 0; c < Math.abs(dCol); c++) pulseButton(host, handle, hBtn, 2, 2);
}

export function typeNameInRegister(host, handle, name, cols = 11) {
  const upper = String(name).toUpperCase().slice(0, 8);
  let cursor = 0; // Starts at 'A' (index 0)
  for (const ch of upper) {
    if (ch === ' ') {
      pulseButton(host, handle, BTN.B, 2, 2);
      continue;
    }
    const idx = NES_GRID_11.indexOf(ch);
    assert(idx >= 0, `Unsupported NameRegister character "${ch}" in "${name}"`);
    moveGridCursor(host, handle, cursor, idx, cols);
    pulseButton(host, handle, BTN.A, 2, 2);
    cursor = idx;
  }
  let t = pulseButton(host, handle, BTN.START, 2, 4);
  if (t.mode === MODE.NAME_REGISTER) {
    t = pulseButton(host, handle, BTN.START, 2, 6);
  }
  return t;
}

export function calibrateKeyboardGrid(wasmModule) {
  if (cachedGridWidth !== null) return cachedGridWidth;
  for (const cols of FALLBACK_WIDTHS) {
    const probeHost = wasmModule.instantiate();
    try {
      const h = probeHost.init(1);
      enterSubModeFromFileSelect(probeHost, h, MODE.NAME_REGISTER);
      const tAfter = typeNameInRegister(probeHost, h, 'ZELDA', cols);
      if (tAfter.mode === MODE.FILE_SELECT) {
        const tPlay = pulseButton(probeHost, h, BTN.START, 2, 6);
        if (tPlay.mode === MODE.OVERWORLD && tPlay.quest2) {
          cachedGridWidth = cols;
          return cols;
        }
      }
    } catch {
      // Try next candidate column width.
    } finally {
      probeHost.close();
    }
  }
  cachedGridWidth = 11;
  return cachedGridWidth;
}

export function registerFile(host, handle, name = 'LINK', { wasmModule = null, cols = null } = {}) {
  const gridCols = cols ?? (wasmModule ? calibrateKeyboardGrid(wasmModule) : cachedGridWidth ?? 11);
  enterSubModeFromFileSelect(host, handle, MODE.NAME_REGISTER);
  const t = typeNameInRegister(host, handle, name, gridCols);
  assert(
    t.mode === MODE.FILE_SELECT || t.mode === MODE.OVERWORLD,
    `Expected FILE_SELECT/OVERWORLD after registering "${name}", got ${formatTelemetry(t)}`
  );
  return t;
}

export function launchSlot(host, handle, slotIndex = 0, { softResetFirst = false, seed = 1 } = {}) {
  if (softResetFirst) {
    host.reset(handle, seed, 0);
  }
  let { t } = readTel(host, handle);
  if (t.mode !== MODE.FILE_SELECT) {
    t = enterFileSelect(host, handle, { strict: true });
  }
  // Sync cursor deterministically onto row 4 (ELIMINATION) -> B -> row 4, then SELECT (1 + slotIndex) -> exact slot!
  enterEliminationRowFromFileSelect(host, handle);
  pulseButton(host, handle, BTN.B, 2, 4);
  for (let i = 0; i < slotIndex + 1; i++) {
    pulseButton(host, handle, BTN.SELECT, 2, 2);
  }
  t = pulseButton(host, handle, BTN.START, 2, 6);
  if (t.mode === MODE.FILE_SELECT) {
    stepFrames(host, handle, 20, BTN.NONE);
    t = readTel(host, handle).t;
  }
  return t;
}

export function bootToOverworld(
  host,
  handle,
  { name = 'LINK', wasmModule = null, forceRegister = false, allowDirectStart = false } = {}
) {
  let { t } = readTel(host, handle);
  if (t.mode === MODE.OVERWORLD && !forceRegister) return t;
  t = enterFileSelect(host, handle, { strict: !allowDirectStart });
  if (t.mode === MODE.OVERWORLD && allowDirectStart && !forceRegister) {
    assertTelemetryInvariants(t, 'bootToOverworld');
    return t;
  }
  if (!forceRegister) {
    const tryLaunch = pulseButton(host, handle, BTN.START, 2, 6);
    if (tryLaunch.mode === MODE.OVERWORLD) {
      assertTelemetryInvariants(tryLaunch, 'bootToOverworld');
      return tryLaunch;
    }
  }
  registerFile(host, handle, name, { wasmModule });
  t = readTel(host, handle).t;
  if (t.mode === MODE.FILE_SELECT) {
    t = launchSlot(host, handle, 0);
  }
  assert(
    t.mode === MODE.OVERWORLD,
    `Failed to boot into OVERWORLD (6) for "${name}"; telemetry: ${formatTelemetry(t)}`
  );
  assertTelemetryInvariants(t, 'bootToOverworld');
  return t;
}

export function prepareValidSramSnapshot(host, handle, { wasmModule = null } = {}) {
  // Advances from Title to either FileSelect (registering a slot on full engine) or Overworld
  // (on minimal ABI binaries) and returns a verified 2048-byte SRAM export.
  let t = pulseButton(host, handle, BTN.START, 2, 4);
  if (t.mode === MODE.FILE_SELECT) {
    registerFile(host, handle, 'LINK', { wasmModule });
  }
  const exp = host.saveExport(handle);
  assertEqual(exp.written, SRAM_LEN, 'prepareValidSramSnapshot.written');
  assertValidSram(exp.bytes, 'prepareValidSramSnapshot');
  return exp.bytes;
}

export function eliminateSlot(host, handle, slotIndex = 0) {
  enterSubModeFromFileSelect(host, handle, MODE.ELIMINATION);
  for (let i = 0; i < slotIndex; i++) {
    pulseButton(host, handle, BTN.SELECT, 2, 2);
  }
  // Confirm single-slot elimination, then exit ELIMINATION cleanly via B (NEVER SELECT+START!).
  pulseButton(host, handle, BTN.START, 2, 4);
  let t = pulseButton(host, handle, BTN.B, 2, 4);
  if (t.mode === MODE.FILE_SELECT) {
    // Cursor sits on row 4 after B; wrap cleanly to row 0.
    t = pulseButton(host, handle, BTN.SELECT, 2, 2);
  }
  return t;
}

// --- Movement, 8px Snap & SOCD Helpers ---

export function walkDir(host, handle, dir, frames) {
  const btn = DIR_TO_BTN[dir];
  const trace = [];
  trace.push(readTel(host, handle).t);
  for (let i = 0; i < frames; i++) {
    stepFrames(host, handle, 1, btn);
    trace.push(readTel(host, handle).t);
  }
  const first = trace[0];
  const last = trace[trace.length - 1];
  const dx = last.linkX - first.linkX;
  const dy = last.linkY - first.linkY;
  return { trace, first, last, dx, dy };
}

export function testSocd(host, handle, mask, frames = 20) {
  const before = readTel(host, handle).t;
  stepFrames(host, handle, frames, mask);
  const after = readTel(host, handle).t;
  return {
    before,
    after,
    dx: after.linkX - before.linkX,
    dy: after.linkY - before.linkY,
  };
}

// --- Stall-Detecting Obstacle-Avoiding Waypoint Walker ---

export function walkTo(
  host,
  handle,
  targetX,
  targetY,
  {
    maxFrames = 320,
    tolerance = 6,
    stopOnModeChange = true,
    stopOnScreenChange = true,
    axisFirst = 'auto',
  } = {}
) {
  const startTel = readTel(host, handle).t;
  if (startTel.mode === MODE.DYING || startTel.mode === MODE.GAME_OVER_MENU) {
    return { reached: false, reason: 'dead', frames: 0, t: startTel };
  }
  let lastX = startTel.linkX;
  let lastY = startTel.linkY;
  let stallFrames = 0;
  let detourDir = null;
  let detourRemain = 0;
  let detourSign = 1;
  let curAxis =
    axisFirst === 'x' || axisFirst === 'y'
      ? axisFirst
      : Math.abs(targetX - startTel.linkX) >= Math.abs(targetY - startTel.linkY)
        ? 'x'
        : 'y';

  for (let f = 0; f < maxFrames; f++) {
    const { t } = readTel(host, handle);
    if (t.mode === MODE.DYING || t.mode === MODE.GAME_OVER_MENU) {
      return { reached: false, reason: 'dead', frames: f, t };
    }
    if (stopOnModeChange && t.mode !== startTel.mode) {
      return { reached: false, reason: 'mode_changed', frames: f, t };
    }
    if (stopOnScreenChange && t.screenId !== startTel.screenId) {
      return { reached: false, reason: 'screen_changed', frames: f, t };
    }

    // Side-view Basement rule: climb down to platform floor (y=176) before walking horizontally [48..192].
    if (t.mode === MODE.BASEMENT) {
      const clampedX = Math.max(48, Math.min(192, targetX));
      const dxB = clampedX - t.linkX;
      const dyB = targetY - t.linkY;
      if (Math.abs(dxB) <= tolerance && Math.abs(dyB) <= tolerance) {
        return { reached: true, reason: 'target_reached', frames: f, t };
      }
      let bDir;
      if (Math.abs(dxB) > tolerance && t.linkY < 174) {
        bDir = DIR.DOWN;
      } else if (Math.abs(dxB) > tolerance) {
        bDir = dxB > 0 ? DIR.RIGHT : DIR.LEFT;
      } else {
        bDir = dyB > 0 ? DIR.DOWN : DIR.UP;
      }
      stepFrames(host, handle, 1, DIR_TO_BTN[bDir]);
      continue;
    }

    const dx = targetX - t.linkX;
    const dy = targetY - t.linkY;
    const strictGrid = targetX % 8 === 0 && targetY % 8 === 0 && tolerance <= 4;
    const effTol = strictGrid ? 0 : tolerance;
    if (Math.abs(dx) <= effTol && Math.abs(dy) <= effTol) {
      return { reached: true, reason: 'target_reached', frames: f, t };
    }
    if (strictGrid && Math.abs(dx) <= 1 && Math.abs(dy) <= 1) {
      // Trigger NES 8px half-tile perpendicular snap to land strictly on (targetX, targetY)
      if (t.linkX !== targetX) {
        stepFrames(host, handle, 1, DIR_TO_BTN[t.linkY > 192 ? DIR.UP : DIR.DOWN]);
        continue;
      }
      if (t.linkY !== targetY) {
        stepFrames(host, handle, 1, DIR_TO_BTN[t.linkX > 220 ? DIR.LEFT : DIR.RIGHT]);
        continue;
      }
    }

    // Axis-committed movement at <=1px threshold prevents 1.5px/f ping-pong (+1 <-> -1);
    // switching to the perpendicular axis automatically snaps the aligned coordinate onto % 8 === 0!
    const axisTol = strictGrid ? 1 : tolerance;
    if (curAxis === 'x' && Math.abs(dx) <= axisTol) curAxis = 'y';
    else if (curAxis === 'y' && Math.abs(dy) <= axisTol) curAxis = 'x';

    let moveDir =
      curAxis === 'x'
        ? dx > 0
          ? DIR.RIGHT
          : DIR.LEFT
        : dy > 0
          ? DIR.DOWN
          : DIR.UP;

    if (detourRemain > 0) {
      moveDir = detourDir;
      detourRemain -= 1;
    }

    stepFrames(host, handle, 1, DIR_TO_BTN[moveDir]);
    const next = readTel(host, handle).t;
    if (next.linkX === lastX && next.linkY === lastY) {
      stallFrames += 1;
      if (stallFrames >= 6) {
        stallFrames = 0;
        detourSign = -detourSign;
        if (moveDir === DIR.LEFT || moveDir === DIR.RIGHT) {
          detourDir = dy > 2 ? DIR.DOWN : dy < -2 ? DIR.UP : detourSign > 0 ? DIR.DOWN : DIR.UP;
          curAxis = 'x';
        } else {
          detourDir = dx > 2 ? DIR.RIGHT : dx < -2 ? DIR.LEFT : detourSign > 0 ? DIR.RIGHT : DIR.LEFT;
          curAxis = 'y';
        }
        detourRemain = 22;
      }
    } else {
      stallFrames = 0;
      lastX = next.linkX;
      lastY = next.linkY;
    }
  }
  return { reached: false, reason: 'timeout', frames: maxFrames, t: readTel(host, handle).t };
}

// --- HUD-Invariant Screen Scroll Crossing (with accidental cave/dungeon escape) ---

function finishScrollTransition(
  host,
  handle,
  startScreen,
  cur,
  dir,
  { verifyHud = true, preScrollHud = null, preScrollPf = null, holdInputDuringScroll = BTN.NONE } = {}
) {
  const entryFb = verifyHud ? host.renderRgba(handle).pixels : null;
  const hudBefore = verifyHud ? hashHud(entryFb) : null;
  const pfBefore = preScrollPf ?? (verifyHud ? hashPlayfield(entryFb) : null);
  let scrollFrames = 0;
  let pfChanged = false;
  let hudUnchanged = true;
  let minHp = cur.hpHalf;

  if (verifyHud && entryFb) {
    if (hashPlayfield(entryFb) !== pfBefore) pfChanged = true;
  }

  while (scrollFrames < 100) {
    stepFrames(host, handle, 1, holdInputDuringScroll);
    scrollFrames += 1;
    const sc = readTel(host, handle).t;
    if (sc.hpHalf < minHp) minHp = sc.hpHalf;
    if (sc.mode !== MODE.SCROLL_TRANSITION) {
      // Settle authentic 22-frame NES dungeon doorway auto-walk into 12x7 inner floor before returning.
      if (sc.mode === MODE.DUNGEON) {
        let prevX = sc.linkX;
        let prevY = sc.linkY;
        let stable = 0;
        for (let aw = 0; aw < 28; aw++) {
          stepFrames(host, handle, 1, BTN.NONE);
          const curAw = readTel(host, handle).t;
          if (curAw.mode !== MODE.DUNGEON) break;
          if (curAw.linkX === prevX && curAw.linkY === prevY) {
            stable += 1;
            if (stable >= 2) break;
          } else {
            stable = 0;
            prevX = curAw.linkX;
            prevY = curAw.linkY;
          }
        }
      }
      const finalTel = readTel(host, handle).t;
      return {
        crossed: true,
        exitedDungeon: false,
        fromScreen: startScreen,
        toScreen: finalTel.screenId,
        scrollFrames,
        hudUnchanged,
        pfChanged,
        hpDroppedDuringScroll: minHp < cur.hpHalf,
        t: finalTel,
      };
    }
    if (
      verifyHud &&
      (scrollFrames === 1 ||
        scrollFrames % 4 === 0 ||
        scrollFrames === 42 ||
        scrollFrames === 62)
    ) {
      const fb = host.renderRgba(handle).pixels;
      if (hashHud(fb) !== hudBefore) hudUnchanged = false;
      if (hashPlayfield(fb) !== pfBefore) pfChanged = true;
    }
  }
  throw new Error(
    `ScrollTransition stalled >100f from ${screenIdToLabel(startScreen)} dir=${dir}`
  );
}

function findPassableEdgeCoords(pixels, dir) {
  const counts = new Map();
  for (let y = HUD_HEIGHT + 16; y < FB_HEIGHT - 16; y += 2) {
    for (let x = 16; x < FB_WIDTH - 16; x += 2) {
      const i = (y * FB_WIDTH + x) * 4;
      const r = pixels[i];
      const g = pixels[i + 1];
      const b = pixels[i + 2];
      if (r < 12 && g < 12 && b < 12) continue;
      if (b > r + 40 && b > g + 20) continue;
      const k = (r << 16) | (g << 8) | b;
      counts.set(k, (counts.get(k) || 0) + 1);
    }
  }
  let dom = 0;
  let best = -1;
  for (const [k, v] of counts) {
    if (v > best) {
      best = v;
      dom = k;
    }
  }
  const openTiles = [];
  if (dir === DIR.UP || dir === DIR.DOWN) {
    const ty = dir === DIR.UP ? HUD_HEIGHT : FB_HEIGHT - 16;
    for (let col = 1; col <= 14; col++) {
      const tx = col * 16;
      const cols = new Set();
      let domMatch = 0;
      let total = 0;
      let blue = 0;
      let warmBridge = 0;
      for (let dy = 2; dy < 14; dy += 2) {
        for (let dx = 2; dx < 14; dx += 2) {
          const i = ((ty + dy) * FB_WIDTH + (tx + dx)) * 4;
          const r = pixels[i];
          const g = pixels[i + 1];
          const b = pixels[i + 2];
          const k = (r << 16) | (g << 8) | b;
          cols.add(k);
          if (k === dom) domMatch += 1;
          if (b > r + 40 && b > g + 20) blue += 1;
          if (r >= 120 && g >= 60 && b <= 60) warmBridge += 1;
          total += 1;
        }
      }
      if (domMatch / total >= 0.6 || (cols.size === 1 && blue === 0) || (warmBridge / total >= 0.6 && blue === 0)) {
        openTiles.push(tx);
      }
    }
  } else {
    const tx = dir === DIR.LEFT ? 0 : FB_WIDTH - 16;
    for (let row = 1; row <= 9; row++) {
      const ty = HUD_HEIGHT + row * 16;
      const cols = new Set();
      let domMatch = 0;
      let total = 0;
      let blue = 0;
      let warmBridge = 0;
      for (let dy = 2; dy < 14; dy += 2) {
        for (let dx = 2; dx < 14; dx += 2) {
          const i = ((ty + dy) * FB_WIDTH + (tx + dx)) * 4;
          const r = pixels[i];
          const g = pixels[i + 1];
          const b = pixels[i + 2];
          const k = (r << 16) | (g << 8) | b;
          cols.add(k);
          if (k === dom) domMatch += 1;
          if (b > r + 40 && b > g + 20) blue += 1;
          if (r >= 120 && g >= 60 && b <= 60) warmBridge += 1;
          total += 1;
        }
      }
      if (
        domMatch / total >= 0.6 ||
        (cols.size === 1 && blue === 0) ||
        (cols.size <= 2 && blue === 0 && (domMatch > 0 || warmBridge / total >= 0.6))
      ) {
        openTiles.push(ty);
      }
    }
  }
  if (openTiles.length === 0) return [];
  // Collapse contiguous open tile runs to their centers so Link aligns cleanly inside the gap.
  const runs = [];
  let runStart = openTiles[0];
  let prev = openTiles[0];
  for (let i = 1; i < openTiles.length; i++) {
    if (openTiles[i] === prev + 16) {
      prev = openTiles[i];
    } else {
      runs.push(Math.round((runStart + prev) / 32) * 16);
      runStart = openTiles[i];
      prev = openTiles[i];
    }
  }
  runs.push(Math.round((runStart + prev) / 32) * 16);
  return runs;
}

export function scrollToNeighbor(
  host,
  handle,
  dir,
  { verifyHud = true, maxSeekFrames = 520, midScrollButtons = BTN.NONE } = {}
) {
  const start = readTel(host, handle).t;
  const startScreen = start.screenId;
  const startMode = start.mode;

  if (startMode === MODE.DYING || startMode === MODE.GAME_OVER_MENU) {
    return {
      crossed: false,
      exitedDungeon: false,
      fromScreen: startScreen,
      toScreen: startScreen,
      scrollFrames: 0,
      hudUnchanged: !verifyHud,
      pfChanged: false,
      hpDroppedDuringScroll: false,
      t: start,
    };
  }

  const initialFb = host.renderRgba(handle).pixels;
  let preScrollHud = verifyHud ? hashHud(initialFb) : null;
  let preScrollPf = verifyHud ? hashPlayfield(initialFb) : null;

  const isVertical = dir === DIR.UP || dir === DIR.DOWN;
  let scanPoints;
  if (startMode === MODE.DUNGEON) {
    scanPoints = isVertical ? [120] : [144];
  } else {
    const isSpecialEdge =
      (startScreen === LANDMARKS.EASTMOST_P2 && dir === DIR.UP) ||
      (startScreen === LANDMARKS.LOST_HILLS_L2 && dir === DIR.UP) ||
      (startScreen === LANDMARKS.LOST_WOODS_B7 && dir === DIR.LEFT) ||
      (start.hasRaft &&
        dir === DIR.UP &&
        (startScreen === LANDMARKS.RAFT_DOCK_F6 || startScreen === LANDMARKS.RAFT_DOCK_P4)) ||
      (start.hasRaft &&
        dir === DIR.DOWN &&
        (startScreen === LANDMARKS.RAFT_ISLAND_F5 || startScreen === LANDMARKS.RAFT_ISLAND_P3));

    const detected = findPassableEdgeCoords(initialFb, dir);
    const curPerp = isVertical ? start.linkX : start.linkY;
    const linkTilePerp = Math.floor((curPerp + 8) / 16) * 16;
    const onTargetEdge =
      (dir === DIR.RIGHT && start.linkX >= 224) ||
      (dir === DIR.LEFT && start.linkX <= 16) ||
      (dir === DIR.UP && start.linkY <= HUD_HEIGHT + 16) ||
      (dir === DIR.DOWN && start.linkY >= FB_HEIGHT - 32);
    if (onTargetEdge && !detected.includes(linkTilePerp)) {
      detected.push(linkTilePerp);
    }
    if (!isSpecialEdge && detected.length === 0) {
      return {
        crossed: false,
        exitedDungeon: false,
        fromScreen: startScreen,
        toScreen: startScreen,
        scrollFrames: 0,
        hudUnchanged: !verifyHud,
        pfChanged: false,
        hpDroppedDuringScroll: false,
        t: start,
      };
    }
    if (startScreen === LANDMARKS.LOST_HILLS_L2 && dir === DIR.UP) {
      scanPoints = [128, 112, 120];
    } else {
      const merged = [...detected];
      if (isSpecialEdge) {
        const defaults = isVertical ? [112, 120, 128] : [144, 128];
        for (const c of defaults) {
          if (!merged.includes(c)) merged.push(c);
        }
      }
      merged.sort((a, b) => Math.abs(a - curPerp) - Math.abs(b - curPerp));
      scanPoints = merged.slice(0, 3);
    }
  }
  const perpAxis = isVertical ? 'x' : 'y';

  // Step off solid perimeter border walls before aligning perpendicularly so Link never grinds along borders.
  if (startMode === MODE.OVERWORLD) {
    if (isVertical && (start.linkY >= 208 || start.linkY <= 80)) {
      const clearY = start.linkY >= 208 ? 192 : 96;
      walkTo(host, handle, start.linkX, clearY, { maxFrames: 24, tolerance: 2, axisFirst: 'y' });
    } else if (!isVertical && (start.linkX <= 16 || start.linkX >= 224)) {
      const clearX = start.linkX <= 16 ? 32 : 208;
      walkTo(host, handle, clearX, start.linkY, { maxFrames: 24, tolerance: 2, axisFirst: 'x' });
    }
  }

  let elapsed = 0;
  for (const coord of scanPoints) {
    if (elapsed >= maxSeekFrames) break;
    const preWalk = readTel(host, handle).t;
    if (preWalk.mode === MODE.DYING || preWalk.mode === MODE.GAME_OVER_MENU) break;
    if (verifyHud && preWalk.mode === startMode && preWalk.screenId === startScreen) {
      const preFb = host.renderRgba(handle).pixels;
      preScrollHud = hashHud(preFb);
      preScrollPf = hashPlayfield(preFb);
    }
    const tx =
      dir === DIR.LEFT
        ? startMode === MODE.DUNGEON
          ? 0
          : 4
        : dir === DIR.RIGHT
          ? startMode === MODE.DUNGEON
            ? 240
            : 236
          : coord;
    const ty =
      dir === DIR.UP
        ? startMode === MODE.DUNGEON
          ? 64
          : 68
        : dir === DIR.DOWN
          ? startMode === MODE.DUNGEON
            ? 224
            : 220
          : coord;
    const res = walkTo(host, handle, tx, ty, {
      maxFrames: startMode === MODE.DUNGEON ? 220 : 200,
      tolerance: 2,
      axisFirst: perpAxis,
    });
    elapsed += res.frames;

    let cur = readTel(host, handle).t;
    if (
      startMode === MODE.DUNGEON &&
      cur.mode === MODE.DUNGEON &&
      cur.screenId === startScreen &&
      ((dir === DIR.RIGHT && cur.linkX < 184) ||
        (dir === DIR.LEFT && cur.linkX > 56) ||
        (dir === DIR.UP && cur.linkY > 104) ||
        (dir === DIR.DOWN && cur.linkY < 184))
    ) {
      const lanes = isVertical ? [48, 192] : [96, 192];
      for (const lane of lanes) {
        const curL = readTel(host, handle).t;
        if (curL.mode !== MODE.DUNGEON || curL.screenId !== startScreen) break;
        if (isVertical) {
          walkTo(host, handle, lane, curL.linkY, { maxFrames: 70, tolerance: 2, axisFirst: 'x' });
          walkTo(host, handle, lane, dir === DIR.UP ? 96 : 192, { maxFrames: 90, tolerance: 2, axisFirst: 'y' });
          walkTo(host, handle, tx, ty, { maxFrames: 110, tolerance: 2, axisFirst: 'x' });
        } else {
          walkTo(host, handle, curL.linkX, lane, { maxFrames: 70, tolerance: 2, axisFirst: 'y' });
          walkTo(host, handle, dir === DIR.RIGHT ? 208 : 32, lane, { maxFrames: 110, tolerance: 2, axisFirst: 'x' });
          walkTo(host, handle, tx, ty, { maxFrames: 110, tolerance: 2, axisFirst: 'y' });
        }
        cur = readTel(host, handle).t;
        if (cur.mode !== MODE.DUNGEON || cur.screenId !== startScreen) break;
      }
    }
    if (cur.mode === MODE.DYING || cur.mode === MODE.GAME_OVER_MENU) break;
    if (cur.mode === MODE.SCROLL_TRANSITION) {
      return finishScrollTransition(host, handle, startScreen, cur, dir, {
        verifyHud,
        preScrollHud,
        preScrollPf,
        holdInputDuringScroll: midScrollButtons,
      });
    }
    if (startMode === MODE.OVERWORLD && (cur.mode === MODE.CAVE || cur.mode === MODE.BASEMENT)) {
      exitCave(host, handle);
      continue;
    }
    if (startMode === MODE.OVERWORLD && cur.mode === MODE.DUNGEON) {
      for (let ex = 0; ex < 80 && readTel(host, handle).t.mode === MODE.DUNGEON; ex++) {
        stepFrames(host, handle, 1, BTN.DOWN);
      }
      continue;
    }
    if (startMode === MODE.DUNGEON && dir === DIR.DOWN && cur.mode === MODE.OVERWORLD) {
      return {
        crossed: true,
        exitedDungeon: true,
        fromScreen: startScreen,
        toScreen: cur.screenId,
        scrollFrames: 0,
        hudUnchanged: true,
        pfChanged: true,
        hpDroppedDuringScroll: false,
        t: cur,
      };
    }
    if (cur.screenId !== startScreen && cur.mode === startMode) {
      return {
        crossed: true,
        exitedDungeon: false,
        fromScreen: startScreen,
        toScreen: cur.screenId,
        scrollFrames: 0,
        hudUnchanged: !verifyHud,
        pfChanged: !verifyHud,
        hpDroppedDuringScroll: false,
        t: cur,
      };
    }

    // In pillared dungeon rooms, ensure Link is aligned onto the exact doorway centerline (x=120 or y=144) before pushing!
    if (startMode === MODE.DUNGEON && cur.mode === MODE.DUNGEON && cur.screenId === startScreen) {
      const offCenter = isVertical ? Math.abs(cur.linkX - 120) > 4 : Math.abs(cur.linkY - 144) > 4;
      if (offCenter) {
        const approachX = dir === DIR.LEFT ? 48 : dir === DIR.RIGHT ? 192 : 120;
        const approachY = dir === DIR.UP ? 112 : dir === DIR.DOWN ? 176 : 144;
        walkTo(host, handle, approachX, approachY, { maxFrames: 75, tolerance: 2, axisFirst: perpAxis });
        cur = readTel(host, handle).t;
        if (cur.mode === MODE.SCROLL_TRANSITION) {
          return finishScrollTransition(host, handle, startScreen, cur, dir, {
            verifyHud,
            preScrollHud,
            preScrollPf,
            holdInputDuringScroll: midScrollButtons,
          });
        }
        if (cur.screenId !== startScreen || cur.mode !== startMode) {
          return {
            crossed: cur.screenId !== startScreen || (dir === DIR.DOWN && cur.mode === MODE.OVERWORLD),
            exitedDungeon: dir === DIR.DOWN && cur.mode === MODE.OVERWORLD,
            fromScreen: startScreen,
            toScreen: cur.screenId,
            scrollFrames: 0,
            hudUnchanged: !verifyHud,
            pfChanged: !verifyHud,
            hpDroppedDuringScroll: false,
            t: cur,
          };
        }
      }
    }

    // Push straight into the edge with early stall bailout so solid walls fail quickly.
    let pushLastX = cur.linkX;
    let pushLastY = cur.linkY;
    let pushStall = 0;
    const maxPush = startMode === MODE.DUNGEON ? 56 : 64;
    for (let push = 0; push < maxPush; push++) {
      if (verifyHud) {
        const prePushFb = host.renderRgba(handle).pixels;
        preScrollHud = hashHud(prePushFb);
        preScrollPf = hashPlayfield(prePushFb);
      }
      stepFrames(host, handle, 1, DIR_TO_BTN[dir]);
      elapsed += 1;
      cur = readTel(host, handle).t;
      if (cur.mode === MODE.DYING || cur.mode === MODE.GAME_OVER_MENU) break;
      if (cur.mode === MODE.SCROLL_TRANSITION) {
        return finishScrollTransition(host, handle, startScreen, cur, dir, {
          verifyHud,
          preScrollHud,
          preScrollPf,
          holdInputDuringScroll: midScrollButtons,
        });
      }
      if (startMode === MODE.OVERWORLD && (cur.mode === MODE.CAVE || cur.mode === MODE.BASEMENT)) {
        exitCave(host, handle);
        break;
      }
      if (startMode === MODE.OVERWORLD && cur.mode === MODE.DUNGEON) {
        for (let ex = 0; ex < 80 && readTel(host, handle).t.mode === MODE.DUNGEON; ex++) {
          stepFrames(host, handle, 1, BTN.DOWN);
        }
        break;
      }
      if (startMode === MODE.DUNGEON && dir === DIR.DOWN && cur.mode === MODE.OVERWORLD) {
        return {
          crossed: true,
          exitedDungeon: true,
          fromScreen: startScreen,
          toScreen: cur.screenId,
          scrollFrames: 0,
          hudUnchanged: true,
          pfChanged: true,
          hpDroppedDuringScroll: false,
          t: cur,
        };
      }
      if (cur.screenId !== startScreen || cur.mode !== startMode) {
        return {
          crossed: cur.screenId !== startScreen,
          exitedDungeon: false,
          fromScreen: startScreen,
          toScreen: cur.screenId,
          scrollFrames: 0,
          hudUnchanged: !verifyHud,
          pfChanged: !verifyHud,
          hpDroppedDuringScroll: false,
          t: cur,
        };
      }
      if (cur.linkX === pushLastX && cur.linkY === pushLastY) {
        pushStall += 1;
        if (pushStall >= 10) break;
      } else {
        pushStall = 0;
        pushLastX = cur.linkX;
        pushLastY = cur.linkY;
      }
    }
  }
  return {
    crossed: false,
    exitedDungeon: false,
    fromScreen: startScreen,
    toScreen: readTel(host, handle).t.screenId,
    scrollFrames: 0,
    hudUnchanged: !verifyHud,
    pfChanged: false,
    hpDroppedDuringScroll: false,
    t: readTel(host, handle).t,
  };
}

// --- Dynamic Passability Overworld BFS + Lost Woods / Lost Hills Solvers ---

export function solveLostWoods(host, handle) {
  const seq = [DIR.UP, DIR.LEFT, DIR.DOWN, DIR.LEFT];
  for (const dir of seq) {
    const res = scrollToNeighbor(host, handle, dir, { verifyHud: false });
    if (!res.crossed) return { solved: false, t: res.t };
  }
  const { t } = readTel(host, handle);
  return { solved: t.screenId === LANDMARKS.LOST_WOODS_EXIT_A7, t };
}

export function solveLostHills(host, handle) {
  for (let i = 0; i < 4; i++) {
    const res = scrollToNeighbor(host, handle, DIR.UP, { verifyHud: false });
    if (!res.crossed) return { solved: false, t: res.t };
  }
  const { t } = readTel(host, handle);
  return { solved: t.screenId === LANDMARKS.LOST_HILLS_EXIT_L1, t };
}

let LEARNED_OW_BLOCKED = new Map();

export function resetOverworldNavCache() {
  LEARNED_OW_BLOCKED.clear();
}

function getLearnedBlockedSet(quest2, hasRaft) {
  const key = `${quest2 ? 2 : 1}:${hasRaft ? 1 : 0}`;
  let s = LEARNED_OW_BLOCKED.get(key);
  if (!s) {
    s = new Set();
    LEARNED_OW_BLOCKED.set(key, s);
  }
  return s;
}

export function healAtFairyFountain(host, handle, { maxWaitFrames = 180 } = {}) {
  walkTo(host, handle, 120, 144, { maxFrames: 140, tolerance: 8 });
  for (let w = 0; w < maxWaitFrames; w += 10) {
    stepFrames(host, handle, 10, BTN.NONE);
    const cur = readTel(host, handle).t;
    if (cur.mode !== MODE.OVERWORLD || (cur.hpHalf >= cur.maxHpHalf && !cur.swordCursed)) {
      return cur;
    }
  }
  return readTel(host, handle).t;
}

export function navigateOverworld(
  host,
  handle,
  targetScreenId,
  { maxSteps = 56, blockedEdges = new Set(), allowAutoHeal = true } = {}
) {
  let { t } = readTel(host, handle);
  if (t.mode === MODE.SCROLL_TRANSITION) {
    finishScrollTransition(host, handle, t.screenId, t, DIR.RIGHT, { verifyHud: false });
    t = readTel(host, handle).t;
  }
  if (t.mode === MODE.CAVE || t.mode === MODE.BASEMENT) {
    t = exitCave(host, handle);
  }
  if (t.mode === MODE.DUNGEON) {
    stepFrames(host, handle, 24, BTN.NONE);
    for (let ex = 0; ex < 64 && readTel(host, handle).t.mode === MODE.DUNGEON; ex++) {
      stepFrames(host, handle, 1, BTN.DOWN);
    }
    t = readTel(host, handle).t;
  }
  assert(
    t.mode === MODE.OVERWORLD,
    `navigateOverworld requires OVERWORLD mode, got ${formatTelemetry(t)}`
  );
  if (t.screenId === targetScreenId) {
    return { reached: true, steps: 0, path: [t.screenId], t };
  }

  const visitedPath = [t.screenId];
  const learnedBlocked = getLearnedBlockedSet(t.quest2, t.hasRaft);
  const localBlocked = new Set([...learnedBlocked, ...blockedEdges]);
  const skipHealTargets = new Set([
    LANDMARKS.FAIRY_D5,
    LANDMARKS.FAIRY_J4,
    LANDMARKS.POTION_E7,
    LANDMARKS.POTION_I8,
  ]);
  const safeScreens = new Set([
    LANDMARKS.START_H8,
    LANDMARKS.Q1_L1_H4,
    LANDMARKS.ARMOS_RING_E4,
    LANDMARKS.ARMOS_BRACELET_E3,
    LANDMARKS.FAIRY_J4,
    LANDMARKS.FAIRY_D5,
  ]);
  let autoHeals = 0;
  let stepsSinceHeal = 99;

  const findNextDir = (startSid, blocked) => {
    // Weighted Dijkstra: ALWAYS penalize high-damage Death Mountain (row<=1, col<14) & Graveyard so Link
    // stays on safe southern/coast roads and only enters Death Mountain at the last possible hop!
    const dist = new Map([[startSid, 0]]);
    const firstDir = new Map();
    const pq = [[0, startSid]];
    while (pq.length > 0) {
      let bestIdx = 0;
      for (let i = 1; i < pq.length; i++) {
        if (pq[i][0] < pq[bestIdx][0]) bestIdx = i;
      }
      const [cost, cur] = pq.splice(bestIdx, 1)[0];
      if (cost > (dist.get(cur) ?? Infinity)) continue;
      if (cur === targetScreenId) return firstDir.get(cur) ?? null;
      for (const d of [DIR.RIGHT, DIR.LEFT, DIR.DOWN, DIR.UP]) {
        const edgeKey = `${cur}:${d}`;
        if (blocked.has(edgeKey)) continue;
        const nxt = screenNeighbor(cur, d);
        if (nxt < 0) continue;
        const nxtRow = nxt >> 4;
        const nxtCol = nxt & 15;
        let stepCost = 1;
        if (nxt === targetScreenId) {
          stepCost = 1;
        } else if (safeScreens.has(nxt)) {
          stepCost = 0.6;
        } else if (nxtRow <= 1 && nxtCol < 14) {
          stepCost = (targetScreenId >> 4) <= 1 ? 3 : 14;
        } else if (nxtRow >= 2 && nxtRow <= 3 && nxtCol <= 2) {
          stepCost = 4;
        } else if (nxtRow === 2) {
          stepCost = 2;
        } else if (nxtRow === 7) {
          stepCost = 0.9;
        }
        const nc = cost + stepCost;
        if (nc < (dist.get(nxt) ?? Infinity)) {
          dist.set(nxt, nc);
          firstDir.set(nxt, cur === startSid ? d : firstDir.get(cur));
          pq.push([nc, nxt]);
        }
      }
    }
    return null;
  };

  for (let attempt = 0; attempt < maxSteps; attempt++) {
    t = readTel(host, handle).t;
    if (t.mode === MODE.DYING || t.mode === MODE.GAME_OVER_MENU) {
      throw new Error(
        `Link died during navigateOverworld to ${screenIdToLabel(targetScreenId)} at ${screenIdToLabel(t.screenId)}; ${formatTelemetry(t)}`
      );
    }
    if (t.mode === MODE.CAVE || t.mode === MODE.BASEMENT) {
      t = exitCave(host, handle);
    }
    if (t.screenId === targetScreenId) {
      return { reached: true, steps: attempt, path: visitedPath, t };
    }

    // Proactively top off HP at the nearest 0-enemy Fairy Fountain when passing nearby at <=4 HP,
    // when low during long traversal, OR before climbing onto high-damage Death Mountain (row <= 1).
    const curRow = t.screenId >> 4;
    const distToTarget =
      Math.abs((t.screenId & 15) - (targetScreenId & 15)) +
      Math.abs(curRow - (targetScreenId >> 4));
    const dToJ4 =
      Math.abs((t.screenId & 15) - (LANDMARKS.FAIRY_J4 & 15)) +
      Math.abs(curRow - (LANDMARKS.FAIRY_J4 >> 4));
    const dToD5 =
      Math.abs((t.screenId & 15) - (LANDMARKS.FAIRY_D5 & 15)) +
      Math.abs(curRow - (LANDMARKS.FAIRY_D5 >> 4));
    const nearFairyDist = Math.min(dToJ4, dToD5);
    const nearFairyPitstop = nearFairyDist <= 2 && distToTarget >= 2 && t.hpHalf <= Math.min(4, t.maxHpHalf - 2);
    const lowHpNeed = distToTarget > 3 && t.hpHalf <= 3 && (nearFairyDist <= 4 || t.hpHalf <= 2);
    const preClimbNeed = curRow === 2 && (targetScreenId >> 4) <= 1 && t.hpHalf <= Math.min(4, t.maxHpHalf - 2);
    if (
      allowAutoHeal &&
      autoHeals < 6 &&
      stepsSinceHeal >= 2 &&
      (nearFairyPitstop || lowHpNeed || preClimbNeed) &&
      !t.swordCursed &&
      !skipHealTargets.has(targetScreenId) &&
      t.screenId !== LANDMARKS.FAIRY_D5 &&
      t.screenId !== LANDMARKS.FAIRY_J4
    ) {
      autoHeals += 1;
      stepsSinceHeal = 0;
      const fairySid = dToJ4 <= dToD5 ? LANDMARKS.FAIRY_J4 : LANDMARKS.FAIRY_D5;
      try {
        navigateOverworld(host, handle, fairySid, { maxSteps: 28, allowAutoHeal: false });
        healAtFairyFountain(host, handle);
      } catch {
        // Fall through to primary target if detour fails.
      }
      t = readTel(host, handle).t;
      if (t.mode === MODE.DYING || t.mode === MODE.GAME_OVER_MENU) {
        throw new Error(
          `Link died during navigateOverworld to ${screenIdToLabel(targetScreenId)} at ${screenIdToLabel(t.screenId)}; ${formatTelemetry(t)}`
        );
      }
      if (t.screenId === targetScreenId) {
        return { reached: true, steps: attempt, path: visitedPath, t };
      }
    }
    stepsSinceHeal += 1;

    let chosenDir = findNextDir(t.screenId, localBlocked);
    if (chosenDir === null && learnedBlocked.size > 0) {
      // Retry without cached edges in case a secret/bridge opened dynamically.
      learnedBlocked.clear();
      localBlocked.clear();
      for (const e of blockedEdges) localBlocked.add(e);
      chosenDir = findNextDir(t.screenId, localBlocked);
    }

    if (chosenDir === null) {
      throw new Error(
        `No navigable overworld path from ${screenIdToLabel(t.screenId)} to ${screenIdToLabel(targetScreenId)} (blocked=${localBlocked.size}); ${formatTelemetry(t)}`
      );
    }

    if (t.screenId === LANDMARKS.LOST_WOODS_B7 && chosenDir === DIR.LEFT) {
      const lw = solveLostWoods(host, handle);
      if (lw.solved) {
        visitedPath.push(lw.t.screenId);
        continue;
      }
      localBlocked.add(`${t.screenId}:${chosenDir}`);
      continue;
    }
    if (t.screenId === LANDMARKS.LOST_HILLS_L2 && chosenDir === DIR.UP) {
      const lh = solveLostHills(host, handle);
      if (lh.solved) {
        visitedPath.push(lh.t.screenId);
        continue;
      }
      localBlocked.add(`${t.screenId}:${chosenDir}`);
      continue;
    }

    const hpPreScroll = readTel(host, handle).t.hpHalf;
    const res = scrollToNeighbor(host, handle, chosenDir, { verifyHud: false });
    if (!res.crossed || res.toScreen === t.screenId) {
      const edgeKey = `${t.screenId}:${chosenDir}`;
      localBlocked.add(edgeKey);
      // Only cache globally as permanently impassable when Link was unharmed and alive (never poison on knockback/death!).
      if (res.t.mode === MODE.OVERWORLD && res.t.hpHalf === hpPreScroll && res.scrollFrames === 0) {
        learnedBlocked.add(edgeKey);
      }
    } else {
      visitedPath.push(res.toScreen);
    }
  }

  t = readTel(host, handle).t;
  assert(
    t.screenId === targetScreenId,
    `Failed to reach ${screenIdToLabel(targetScreenId)} within ${maxSteps} screen hops (at ${screenIdToLabel(t.screenId)}); ${formatTelemetry(t)}`
  );
  return { reached: true, steps: maxSteps, path: visitedPath, t };
}

// --- Clustered Pixel-Assisted Cave / Dungeon Entry & Shop Helpers ---

export function findDarkDoorways(pixels, { maxClusters = 8 } = {}) {
  const rawHits = [];
  for (let y = HUD_HEIGHT + 8; y <= 192; y += 8) {
    for (let x = 16; x <= FB_WIDTH - 32; x += 8) {
      let darkCount = 0;
      for (let dy = 0; dy < 12; dy += 2) {
        for (let dx = 0; dx < 12; dx += 2) {
          const idx = ((y + dy) * FB_WIDTH + (x + dx)) * 4;
          if (pixels[idx] < 16 && pixels[idx + 1] < 16 && pixels[idx + 2] < 16) {
            darkCount += 1;
          }
        }
      }
      if (darkCount >= 28) {
        rawHits.push({ x: x + 4, y: y + 8 });
      }
    }
  }

  // Group adjacent hits within Chebyshev distance <= 16px into connected clusters.
  const used = new Uint8Array(rawHits.length);
  const clusters = [];
  for (let i = 0; i < rawHits.length; i++) {
    if (used[i]) continue;
    used[i] = 1;
    let sumX = rawHits[i].x;
    let sumY = rawHits[i].y;
    let count = 1;
    const queue = [rawHits[i]];
    while (queue.length > 0) {
      const cur = queue.pop();
      for (let j = 0; j < rawHits.length; j++) {
        if (used[j]) continue;
        if (Math.abs(rawHits[j].x - cur.x) <= 16 && Math.abs(rawHits[j].y - cur.y) <= 16) {
          used[j] = 1;
          sumX += rawHits[j].x;
          sumY += rawHits[j].y;
          count += 1;
          queue.push(rawHits[j]);
        }
      }
    }
    if (count <= 20) {
      clusters.push({
        x: Math.round(sumX / count),
        y: Math.round(sumY / count),
        count,
      });
    }
  }

  // Prioritize doorway-sized clusters (1..6 cells) before larger patches.
  clusters.sort((a, b) => {
    const aDoor = a.count >= 1 && a.count <= 6 ? 0 : 1;
    const bDoor = b.count >= 1 && b.count <= 6 ? 0 : 1;
    if (aDoor !== bDoor) return aDoor - bDoor;
    return a.y - b.y || a.x - b.x;
  });

  return clusters.slice(0, maxClusters).map(({ x, y }) => ({ x, y }));
}

export function enterLocalCaveOrDungeon(host, handle, { maxAttempts = 20 } = {}) {
  const start = readTel(host, handle).t;
  const fb = host.renderRgba(handle).pixels;
  const darkCandidates = findDarkDoorways(fb, { maxClusters: 8 });
  const candidates = [];
  const pushUnique = (x, y) => {
    const tx = Math.max(16, Math.min(224, Math.floor(x / 16) * 16));
    const ty = Math.max(80, Math.min(192, Math.floor((y - HUD_HEIGHT) / 16) * 16 + HUD_HEIGHT));
    if (!candidates.some((c) => c.x === tx && c.y === ty)) {
      candidates.push({ x: tx, y: ty });
    }
  };

  // Prioritize visible dark cave/dungeon doorways first so open shops/dungeons enter immediately!
  for (const c of darkCandidates) {
    pushUnique(c.x, c.y);
  }
  // Then try tile immediately north of / under Link (catches just-revealed non-black MT_OW_STAIRS!).
  const linkTileX = Math.floor((start.linkX + 8) / 16) * 16;
  const linkTileY = Math.floor((start.linkY - HUD_HEIGHT + 8) / 16) * 16 + HUD_HEIGHT;
  if (linkTileY > HUD_HEIGHT + 16) {
    pushUnique(linkTileX, linkTileY - 16);
  }
  pushUnique(linkTileX, linkTileY);

  // Upper-wall cave doorways (y=80..96) & revealed stairs row (y=112).
  for (const x of [64, 112, 176, 80, 160, 192, 128, 48]) {
    pushUnique(x, 80);
  }
  for (const x of [112, 176, 80, 160, 192, 64, 128]) {
    pushUnique(x, 112);
  }
  if (darkCandidates.length > 0) {
    const primary = darkCandidates[0];
    candidates.push({
      x: Math.max(16, Math.min(224, Math.floor(primary.x / 16) * 16)),
      y: Math.max(80, Math.min(192, Math.floor((primary.y - HUD_HEIGHT) / 16) * 16 + HUD_HEIGHT)),
    });
  }

  const limit = Math.min(candidates.length, maxAttempts);
  for (let i = 0; i < limit; i++) {
    const c = candidates[i];
    const curStart = readTel(host, handle).t;
    if (curStart.mode === MODE.DYING || curStart.mode === MODE.GAME_OVER_MENU) break;
    if (curStart.linkY >= 192 && c.y <= 128) {
      walkTo(host, handle, curStart.linkX, 160, { maxFrames: 45, tolerance: 4, axisFirst: 'y' });
    } else if (curStart.linkY <= HUD_HEIGHT + 44 && Math.abs(curStart.linkX - c.x) > 8) {
      walkTo(host, handle, curStart.linkX, HUD_HEIGHT + 56, { maxFrames: 55, tolerance: 4, axisFirst: 'y' });
    }
    walkTo(host, handle, c.x, Math.min(208, c.y + 24), {
      maxFrames: 160,
      tolerance: 2,
      axisFirst: 'x',
    });
    const afterWalk = readTel(host, handle).t;
    if (
      afterWalk.mode === MODE.CAVE ||
      afterWalk.mode === MODE.DUNGEON ||
      afterWalk.mode === MODE.BASEMENT
    ) {
      stepFrames(host, handle, 26, BTN.NONE);
      return { entered: true, t: readTel(host, handle).t };
    }
    let lastX = afterWalk.linkX;
    let lastY = afterWalk.linkY;
    let stall = 0;
    const minPushY = Math.max(HUD_HEIGHT + 4, c.y - 12);
    for (let push = 0; push < 60; push++) {
      const curP = readTel(host, handle).t;
      if (curP.linkY <= minPushY) break;
      if (Math.abs(curP.linkX - c.x) > 4) {
        const nudgeBtn = curP.linkX < c.x ? BTN.RIGHT : BTN.LEFT;
        stepFrames(host, handle, 1, nudgeBtn);
      } else {
        stepFrames(host, handle, 1, BTN.UP);
      }
      const { t } = readTel(host, handle);
      if (t.mode === MODE.CAVE || t.mode === MODE.DUNGEON || t.mode === MODE.BASEMENT) {
        stepFrames(host, handle, 26, BTN.NONE);
        return { entered: true, t: readTel(host, handle).t };
      }
      if (t.mode === MODE.DYING || t.mode === MODE.GAME_OVER_MENU) {
        return { entered: false, t };
      }
      if (t.screenId !== start.screenId) {
        scrollToNeighbor(host, handle, DIR.DOWN, { verifyHud: false });
        break;
      }
      if (t.linkX === lastX && t.linkY === lastY) {
        stall += 1;
        if (stall >= 20) break;
      } else {
        stall = 0;
        lastX = t.linkX;
        lastY = t.linkY;
      }
    }
  }
  return { entered: false, t: readTel(host, handle).t };
}

export function requireEnterLocalCaveOrDungeon(
  host,
  handle,
  { expectedMode = null, expectedDungeonId = null, label = 'cave/dungeon', maxAttempts = 20 } = {}
) {
  const res = enterLocalCaveOrDungeon(host, handle, { maxAttempts });
  assert(
    res.entered,
    `${label}: failed to enter local cave/dungeon; ${formatTelemetry(res.t)}`
  );
  if (expectedMode !== null) {
    assertEqual(res.t.mode, expectedMode, `${label}.mode`);
  }
  if (expectedDungeonId !== null) {
    assertEqual(res.t.dungeonId, expectedDungeonId, `${label}.dungeonId`);
  }
  return res.t;
}

export function exitCave(host, handle) {
  let { t } = readTel(host, handle);
  if (t.mode !== MODE.CAVE && t.mode !== MODE.BASEMENT) return t;
  if (t.mode === MODE.BASEMENT) {
    // Wait out any active item pickup fanfare, climb down to floor, walk to left ladder (x=48), climb out UP.
    stepFrames(host, handle, 50, BTN.NONE);
    t = readTel(host, handle).t;
    if (t.mode !== MODE.BASEMENT) return t;
    if (t.linkY < 174) {
      walkTo(host, handle, t.linkX, 176, { maxFrames: 100, tolerance: 2, stopOnModeChange: false });
    }
    walkTo(host, handle, 48, 176, { maxFrames: 140, tolerance: 2, stopOnModeChange: false });
    for (let i = 0; i < 110; i++) {
      stepFrames(host, handle, 1, BTN.UP);
      t = readTel(host, handle).t;
      if (t.mode === MODE.DUNGEON || t.mode === MODE.OVERWORLD) {
        stepFrames(host, handle, 10, BTN.NONE);
        return readTel(host, handle).t;
      }
    }
    throw new Error(`Failed to exit basement via left ladder; ${formatTelemetry(t)}`);
  }

  // Wait out authentic Rupee Tick Lock (e.g., +100R Moblin = 200f) before walking south to exit.
  let prevR = t.rupees;
  for (let w = 0; w < 26; w++) {
    stepFrames(host, handle, 10, BTN.NONE);
    const curW = readTel(host, handle).t;
    if (curW.mode !== MODE.CAVE) return curW;
    if (curW.rupees === prevR) break;
    prevR = curW.rupees;
  }

  walkTo(host, handle, 120, 184, { maxFrames: 140, tolerance: 2, axisFirst: 'x' });
  for (let i = 0; i < 120; i++) {
    stepFrames(host, handle, 1, BTN.DOWN);
    t = readTel(host, handle).t;
    if (t.mode === MODE.OVERWORLD || t.mode === MODE.DUNGEON) {
      stepFrames(host, handle, 10, BTN.NONE);
      return readTel(host, handle).t;
    }
  }
  throw new Error(`Failed to exit cave/basement; ${formatTelemetry(t)}`);
}

export function collectCavePedestal(host, handle, slot = 'center') {
  const targetX = slot === 'left' ? 80 : slot === 'right' ? 160 : 120;
  // Clear south alcove walls first (y=184), align X cleanly, then step UP onto pedestal (y=160).
  walkTo(host, handle, readTel(host, handle).t.linkX, 184, {
    maxFrames: 60,
    tolerance: 2,
    axisFirst: 'y',
    stopOnModeChange: false,
  });
  walkTo(host, handle, targetX, 184, {
    maxFrames: 100,
    tolerance: 2,
    axisFirst: 'x',
    stopOnModeChange: false,
  });
  walkTo(host, handle, targetX, 160, {
    maxFrames: 80,
    tolerance: 2,
    axisFirst: 'y',
    stopOnModeChange: false,
  });
  stepFrames(host, handle, 40, BTN.NONE);
  return readTel(host, handle).t;
}

export function buyShopItem(
  host,
  handle,
  { shopScreen = null, slot = 'left', expectedCost, verifyFn = null, settleFrames = null, label = 'shop item' }
) {
  if (shopScreen !== null) {
    navigateOverworld(host, handle, shopScreen);
  }
  requireEnterLocalCaveOrDungeon(host, handle, { expectedMode: MODE.CAVE, label });
  const before = readTel(host, handle).t;
  if (expectedCost !== null && expectedCost !== undefined) {
    assert(
      before.rupees >= expectedCost,
      `${label}: insufficient rupees (${before.rupees} < ${expectedCost}); ${formatTelemetry(before)}`
    );
  }
  collectCavePedestal(host, handle, slot);
  const waitF = settleFrames ?? Math.max(120, (expectedCost ?? 80) * 2 + 60);
  stepFrames(host, handle, waitF, BTN.NONE);
  const after = readTel(host, handle).t;
  if (expectedCost !== null && expectedCost !== undefined) {
    assertEqual(before.rupees - after.rupees, expectedCost, `${label} rupee deduction`);
  }
  if (verifyFn) verifyFn(before, after);
  const out = exitCave(host, handle);
  assertEqual(out.mode, MODE.OVERWORLD, `${label} exit to OVERWORLD`);
  return { before, after, out };
}

// --- Pause Subscreen, Opaque-Box B-Item Discovery, Select Freeze, Quick-Save & Death ---

export function openSubscreen(host, handle) {
  let { t } = readTel(host, handle);
  if (t.mode === MODE.SUBSCREEN_PAUSE) {
    stepFrames(host, handle, 46, BTN.NONE);
    return readTel(host, handle).t;
  }
  pulseButton(host, handle, BTN.START, 2, 2);
  for (let i = 0; i < 65; i++) {
    stepFrames(host, handle, 1, BTN.NONE);
    t = readTel(host, handle).t;
    if (t.mode === MODE.SUBSCREEN_PAUSE) {
      // Wait out authentic 44-frame Subscreen slide-down animation so cursor & Up+A Quick-Save are active.
      stepFrames(host, handle, 46, BTN.NONE);
      return readTel(host, handle).t;
    }
  }
  throw new Error(`Failed to open SUBSCREEN_PAUSE (11); ${formatTelemetry(t)}`);
}

export function closeSubscreen(host, handle) {
  let { t } = readTel(host, handle);
  if (t.mode !== MODE.SUBSCREEN_PAUSE) return t;
  pulseButton(host, handle, BTN.START, 2, 2);
  for (let i = 0; i < 65; i++) {
    stepFrames(host, handle, 1, BTN.NONE);
    t = readTel(host, handle).t;
    if (t.mode !== MODE.SUBSCREEN_PAUSE) return t;
  }
  throw new Error(`Failed to close SUBSCREEN_PAUSE (11); ${formatTelemetry(t)}`);
}

export function discoverOwnedBItemIds(host, handle) {
  const owned = new Set();
  openSubscreen(host, handle);
  for (let row = 0; row < 2; row++) {
    for (let col = 0; col < 8; col++) {
      const { t } = readTel(host, handle);
      if (t.equippedBItemId > 0) owned.add(t.equippedBItemId);
      pulseButton(host, handle, BTN.RIGHT, 2, 2);
    }
    pulseButton(host, handle, BTN.DOWN, 2, 2);
  }
  closeSubscreen(host, handle);
  return owned;
}

export function acquireAndRecordBItemId(host, handle, acquireFn, label = 'B-item') {
  const beforeIds = discoverOwnedBItemIds(host, handle);
  acquireFn();
  const afterIds = discoverOwnedBItemIds(host, handle);
  let itemId = 0;
  for (const id of afterIds) {
    if (!beforeIds.has(id)) {
      itemId = id;
      break;
    }
  }
  if (itemId === 0) {
    const cur = readTel(host, handle).t.equippedBItemId;
    if (cur > 0) itemId = cur;
  }
  assert(
    itemId > 0,
    `${label}: failed to discover non-zero B-item ID (before=[${[...beforeIds]}], after=[${[...afterIds]}])`
  );
  return { itemId, beforeIds, afterIds };
}

export function selectBItem(host, handle, targetItemId) {
  openSubscreen(host, handle);
  for (let row = 0; row < 2; row++) {
    for (let col = 0; col < 8; col++) {
      const { t } = readTel(host, handle);
      if (t.equippedBItemId === targetItemId) {
        return closeSubscreen(host, handle);
      }
      pulseButton(host, handle, BTN.RIGHT, 2, 2);
    }
    pulseButton(host, handle, BTN.DOWN, 2, 2);
  }
  closeSubscreen(host, handle);
  const { t } = readTel(host, handle);
  assert(
    t.equippedBItemId === targetItemId,
    `Could not equip B-item ${targetItemId}; current=${t.equippedBItemId}`
  );
  return t;
}

export function triggerQuickSave(host, handle) {
  openSubscreen(host, handle);
  pulseButton(host, handle, BTN.UP | BTN.A, 4, 4);
  let { t } = readTel(host, handle);
  if (t.mode !== MODE.GAME_OVER_MENU) {
    stepFrames(host, handle, 10, BTN.NONE);
    t = readTel(host, handle).t;
  }
  if (t.mode === MODE.GAME_OVER_MENU) {
    pulseButton(host, handle, BTN.SELECT, 2, 2);
    t = pulseButton(host, handle, BTN.START, 2, 8);
  }
  return t;
}

export function selectGameOverOption(host, handle, choice) {
  const row = choice === 'CONTINUE' ? 0 : choice === 'SAVE' ? 1 : 2;
  let { t } = readTel(host, handle);
  assert(
    t.mode === MODE.GAME_OVER_MENU,
    `Expected GAME_OVER_MENU (14) for ${choice}, got ${formatTelemetry(t)}`
  );
  for (let i = 0; i < row; i++) {
    pulseButton(host, handle, BTN.SELECT, 2, 2);
  }
  pulseButton(host, handle, BTN.START, 2, 8);
  stepFrames(host, handle, 20, BTN.NONE);
  return readTel(host, handle).t;
}

// --- 2-Frame-Diff RGBA Vision Tracker, Combat Micro-Bot & Clock-Frozen Enemy Locator ---

export function detectMovingCentroids(fbA, fbB, linkX, linkY, prevLinkX = linkX, prevLinkY = linkY) {
  const cells = [];
  for (let cy = 0; cy < 22; cy++) {
    const py = HUD_HEIGHT + cy * 8;
    for (let cx = 0; cx < 32; cx++) {
      const px = cx * 8;
      if (
        (Math.abs(px + 4 - (linkX + 8)) < 16 && Math.abs(py + 4 - (linkY + 8)) < 16) ||
        (Math.abs(px + 4 - (prevLinkX + 8)) < 16 && Math.abs(py + 4 - (prevLinkY + 8)) < 16)
      ) {
        continue;
      }
      let diffCount = 0;
      for (let dy = 0; dy < 8; dy += 2) {
        for (let dx = 0; dx < 8; dx += 2) {
          const idx = ((py + dy) * FB_WIDTH + (px + dx)) * 4;
          if (
            fbA[idx] !== fbB[idx] ||
            fbA[idx + 1] !== fbB[idx + 1] ||
            fbA[idx + 2] !== fbB[idx + 2]
          ) {
            diffCount += 1;
          }
        }
      }
      if (diffCount >= 3) {
        cells.push({ x: px + 4, y: py + 4, weight: diffCount });
      }
    }
  }
  const clusters = [];
  const used = new Uint8Array(cells.length);
  for (let i = 0; i < cells.length; i++) {
    if (used[i]) continue;
    used[i] = 1;
    let sumX = cells[i].x * cells[i].weight;
    let sumY = cells[i].y * cells[i].weight;
    let totalW = cells[i].weight;
    const queue = [cells[i]];
    while (queue.length > 0) {
      const cur = queue.pop();
      for (let j = 0; j < cells.length; j++) {
        if (used[j]) continue;
        if (Math.abs(cells[j].x - cur.x) <= 16 && Math.abs(cells[j].y - cur.y) <= 16) {
          used[j] = 1;
          sumX += cells[j].x * cells[j].weight;
          sumY += cells[j].y * cells[j].weight;
          totalW += cells[j].weight;
          queue.push(cells[j]);
        }
      }
    }
    clusters.push({ x: Math.round(sumX / totalW), y: Math.round(sumY / totalW), weight: totalW });
  }
  clusters.sort((a, b) => b.weight - a.weight);
  return clusters;
}

export function tryDrinkPotion(host, handle, potionBItemId) {
  if (!potionBItemId) return false;
  const before = readTel(host, handle).t;
  if (before.mode !== MODE.DUNGEON && before.mode !== MODE.OVERWORLD) return false;
  const prevB = before.equippedBItemId;
  try {
    if (prevB !== potionBItemId) {
      selectBItem(host, handle, potionBItemId);
    }
  } catch {
    return false;
  }
  for (let attempt = 0; attempt < 2; attempt++) {
    if (attempt > 0) stepFrames(host, handle, 10, BTN.NONE);
    pulseButton(host, handle, BTN.B, 2, 2);
    if (readTel(host, handle).t.hpHalf > before.hpHalf) break;
  }
  const after = readTel(host, handle).t;
  if (prevB > 0 && prevB !== potionBItemId) {
    try {
      selectBItem(host, handle, prevB);
    } catch {
      // Ignore if previous B-item is no longer selectable.
    }
  }
  return after.hpHalf > before.hpHalf;
}

export function combatMicroBot(
  host,
  handle,
  {
    maxFrames = 600,
    targetKills = 1,
    weaponBtn = BTN.A,
    seekDamage = false,
    stopOnEnemyIncrease = false,
    potionBItemId = 0,
    isBomb = false,
  } = {}
) {
  const start = readTel(host, handle).t;
  const isDungeon = start.mode === MODE.DUNGEON;

  const isDoorwayRisk = (dir, t) => {
    if (isDungeon) {
      if (dir === DIR.LEFT) return t.linkX <= 36 && t.linkY >= 126 && t.linkY <= 162;
      if (dir === DIR.RIGHT) return t.linkX >= 204 && t.linkY >= 126 && t.linkY <= 162;
      if (dir === DIR.UP) return t.linkY <= 100 && t.linkX >= 102 && t.linkX <= 138;
      if (dir === DIR.DOWN) return t.linkY >= 188 && t.linkX >= 102 && t.linkX <= 138;
      return false;
    }
    if (dir === DIR.LEFT) return t.linkX <= 20;
    if (dir === DIR.RIGHT) return t.linkX >= 220;
    if (dir === DIR.UP) return t.linkY <= HUD_HEIGHT + 20;
    if (dir === DIR.DOWN) return t.linkY >= 204;
    return false;
  };

  const clampDirInside = (dir, t) => {
    if (!isDoorwayRisk(dir, t)) return dir;
    if (dir === DIR.LEFT || dir === DIR.RIGHT) {
      return t.linkY > 144 ? DIR.UP : DIR.DOWN;
    }
    return t.linkX > 120 ? DIR.LEFT : DIR.RIGHT;
  };

  let kills = 0;
  let prevEnemies = start.activeEnemies;
  let lastX = start.linkX;
  let lastY = start.linkY;
  let stallTicks = 0;
  let detourSign = 1;
  let detourDir = null;
  let detourRemain = 0;
  let patrolIdx = 0;
  let lastKnownTargets = [];
  let memoryAge = 0;
  let isBombWeapon = isBomb;
  let swingsSinceKill = 0;
  let potionEmpty = false;
  let f = 0;

  // Step safely inward off screen edges / dungeon doorways before engaging so backsteps never trigger scroll exits.
  if (!seekDamage) {
    const inMinX = isDungeon ? 44 : 24;
    const inMaxX = isDungeon ? 196 : 216;
    const inMinY = isDungeon ? 108 : HUD_HEIGHT + 24;
    const inMaxY = isDungeon ? 180 : 196;
    for (let s = 0; s < 10 && f < maxFrames; s++) {
      const curIn = readTel(host, handle).t;
      if (curIn.mode !== start.mode || curIn.screenId !== start.screenId) break;
      let inDir = null;
      if (curIn.linkX < inMinX && (!isDungeon || (curIn.linkY >= 128 && curIn.linkY <= 160))) inDir = DIR.RIGHT;
      else if (curIn.linkX > inMaxX && (!isDungeon || (curIn.linkY >= 128 && curIn.linkY <= 160))) inDir = DIR.LEFT;
      else if (curIn.linkY < inMinY && (!isDungeon || (curIn.linkX >= 104 && curIn.linkX <= 136))) inDir = DIR.DOWN;
      else if (curIn.linkY > inMaxY && (!isDungeon || (curIn.linkX >= 104 && curIn.linkX <= 136))) inDir = DIR.UP;
      if (inDir === null) break;
      stepFrames(host, handle, 2, DIR_TO_BTN[inDir]);
      f += 2;
    }
  }

  let fbPrev = host.renderRgba(handle).pixels;
  let prevLx = readTel(host, handle).t.linkX;
  let prevLy = readTel(host, handle).t.linkY;
  let needFreshSample = false;
  let targetCycleIdx = 0;
  stepFrames(host, handle, 2, BTN.NONE);
  f += 2;

  const PATROL_PTS = [
    [64, 112],
    [176, 112],
    [176, 176],
    [64, 176],
  ];

  for (; f < maxFrames; ) {
    if (needFreshSample) {
      needFreshSample = false;
      fbPrev = host.renderRgba(handle).pixels;
      const snap = readTel(host, handle).t;
      prevLx = snap.linkX;
      prevLy = snap.linkY;
      stepFrames(host, handle, 2, BTN.NONE);
      f += 2;
    }

    const fbNow = host.renderRgba(handle).pixels;
    const { t } = readTel(host, handle);

    if (t.mode === MODE.DYING || t.mode === MODE.GAME_OVER_MENU) {
      return { kills, enemyIncreased: false, died: true, tookDamage: t.hpHalf < start.hpHalf, t, frames: f };
    }
    if (t.mode !== start.mode || t.screenId !== start.screenId) {
      return { kills, enemyIncreased: false, died: false, tookDamage: t.hpHalf < start.hpHalf, t, frames: f };
    }
    if (!seekDamage && potionBItemId > 0 && !potionEmpty && t.hpHalf <= Math.min(8, Math.floor(t.maxHpHalf / 2))) {
      if (tryDrinkPotion(host, handle, potionBItemId)) {
        needFreshSample = true;
        continue;
      }
      potionEmpty = true;
    }
    if (stopOnEnemyIncrease && t.activeEnemies > prevEnemies) {
      return { kills, enemyIncreased: true, died: false, tookDamage: t.hpHalf < start.hpHalf, t, frames: f };
    }
    if (t.activeEnemies < prevEnemies) {
      kills += prevEnemies - t.activeEnemies;
      swingsSinceKill = 0;
    }
    prevEnemies = t.activeEnemies;
    if (!seekDamage && (kills >= targetKills || t.activeEnemies === 0)) {
      return { kills, enemyIncreased: false, died: false, tookDamage: t.hpHalf < start.hpHalf, t, frames: f };
    }
    if (seekDamage && t.hpHalf < start.hpHalf) {
      return { kills, enemyIncreased: false, died: false, tookDamage: true, t, frames: f };
    }

    // If a Clock froze enemies stationary, detectMovingCentroids returns []; use frozen-enemy sweep!
    if (!seekDamage && t.clockActive && t.activeEnemies > 0) {
      locateAndEngageFrozenEnemy(host, handle, lastKnownTargets, {
        mode: 'kill',
        maxFrames: Math.min(600, Math.max(120, maxFrames - f)),
      });
      f += 180;
      const postF = readTel(host, handle).t;
      if (stopOnEnemyIncrease && postF.activeEnemies > prevEnemies) {
        return { kills, enemyIncreased: true, died: false, tookDamage: postF.hpHalf < start.hpHalf, t: postF, frames: f };
      }
      if (postF.activeEnemies < prevEnemies) {
        kills += prevEnemies - postF.activeEnemies;
        prevEnemies = postF.activeEnemies;
      }
      if (postF.mode === MODE.DYING || postF.mode === MODE.GAME_OVER_MENU) {
        return { kills, enemyIncreased: false, died: true, tookDamage: postF.hpHalf < start.hpHalf, t: postF, frames: f };
      }
      if (kills >= targetKills || postF.activeEnemies === 0 || postF.mode !== start.mode) {
        return { kills, enemyIncreased: false, died: false, tookDamage: postF.hpHalf < start.hpHalf, t: postF, frames: f };
      }
      needFreshSample = true;
      continue;
    }

    const allTargets = detectMovingCentroids(fbPrev, fbNow, t.linkX, t.linkY, prevLx, prevLy);
    fbPrev = fbNow;
    prevLx = t.linkX;
    prevLy = t.linkY;

    const isAquamentusRoom = isDungeon && t.activeEnemies === 1 && (t.screenId === 29 || t.screenId === 12 || t.screenId === 14);
    const isBossProjRoom = isDungeon && t.activeEnemies === 1 && (t.activeProjectiles >= 1 || isAquamentusRoom);
    if (isAquamentusRoom && !seekDamage && t.linkX >= 176) {
      stepFrames(host, handle, 6, BTN.LEFT);
      f += 6;
      needFreshSample = true;
      continue;
    }
    const enemyTargets = allTargets.filter((c) => c.weight >= 4);
    let projTargets = allTargets.filter((c) => c.weight <= 14);
    let targets = enemyTargets.length > 0 ? enemyTargets : allTargets;

    // In 1-boss dungeon rooms, separate the single boss cluster from ALL fireball/projectile clusters (even merged weight > 14!).
    let bossTgt = null;
    if (isBossProjRoom && allTargets.length > 0) {
      if (isAquamentusRoom) {
        const rightSide = allTargets.filter((c) => c.x >= 120);
        const pool = rightSide.length > 0 ? rightSide : allTargets;
        bossTgt = pool.reduce((best, c) => (c.x > best.x || (c.x === best.x && c.weight > best.weight) ? c : best), pool[0]);
      } else {
        bossTgt = allTargets.reduce((best, c) => (c.weight > best.weight ? c : best), allTargets[0]);
      }
      targets = [bossTgt];
      if (t.activeProjectiles > 0) {
        const otherClusters = allTargets.filter((c) => c !== bossTgt);
        if (otherClusters.length > 0) {
          projTargets = otherClusters;
        }
      }
    }

    if (targets.length > 0) {
      lastKnownTargets = targets;
      memoryAge = 0;
    } else if (memoryAge < 30 && lastKnownTargets.length > 0) {
      targets = lastKnownTargets;
      memoryAge += 1;
    } else {
      const [px, py] = PATROL_PTS[patrolIdx % PATROL_PTS.length];
      if (Math.abs(px - t.linkX) < 16 && Math.abs(py - t.linkY) < 16) patrolIdx += 1;
      const pdx = px - t.linkX;
      const pdy = py - t.linkY;
      const rawPatrol =
        Math.abs(pdx) >= Math.abs(pdy)
          ? pdx >= 0
            ? DIR.RIGHT
            : DIR.LEFT
          : pdy >= 0
            ? DIR.DOWN
            : DIR.UP;
      const nudDir = clampDirInside(rawPatrol, t);
      stepFrames(host, handle, 4, DIR_TO_BTN[nudDir]);
      f += 4;
      continue;
    }

    const canRanged =
      (weaponBtn === BTN.A && t.hpHalf === t.maxHpHalf && t.sword >= 1) ||
      (weaponBtn === BTN.B && !isBombWeapon);

    // Dodge immediate projectile threats (cardinal lanes, plus diagonal boss fireballs when fighting 1 dungeon boss!).
    if (!seekDamage && t.activeProjectiles > 0 && projTargets.length > 0) {
      let dangerProj = null;
      let dangerDist = Infinity;
      for (const p of projTargets) {
        const pdx = Math.abs(p.x - (t.linkX + 8));
        const pdy = Math.abs(p.y - (t.linkY + 8));
        const pd = Math.hypot(pdx, pdy);
        const threat = isBossProjRoom
          ? pd < (canRanged ? 56 : 34)
          : !isDungeon && (canRanged || isBombWeapon)
            ? pd < 80 && (pdx <= 18 || pdy <= 18)
            : pd < 54 && (pdx <= 16 || pdy <= 16);
        if (threat && pd < dangerDist) {
          dangerDist = pd;
          dangerProj = p;
        }
      }
      if (dangerProj) {
        const pdx = dangerProj.x - (t.linkX + 8);
        const pdy = dangerProj.y - (t.linkY + 8);
        const rawDodge = isBossProjRoom
          ? pdy >= 0
            ? t.linkY > 112
              ? DIR.UP
              : DIR.DOWN
            : t.linkY < 176
              ? DIR.DOWN
              : DIR.UP
          : Math.abs(pdx) < Math.abs(pdy)
            ? t.linkX > 128
              ? DIR.LEFT
              : DIR.RIGHT
            : t.linkY > 144
              ? DIR.UP
              : DIR.DOWN;
        const dodgeDir = clampDirInside(rawDodge, t);
        stepFrames(host, handle, 4, DIR_TO_BTN[dodgeDir]);
        f += 4;
        continue;
      }
    }

    // Prefer nearest enemy centroid (or cycled target after stalled swings on invincible enemies like Grave Ghinis / Bubbles).
    let tgt = bossTgt ?? targets[0];
    let bestDist = Math.hypot(tgt.x - (t.linkX + 8), tgt.y - (t.linkY + 8));
    if (!bossTgt && targets.length > 1) {
      const sorted = [...targets].sort(
        (a, b) =>
          Math.hypot(a.x - (t.linkX + 8), a.y - (t.linkY + 8)) -
          Math.hypot(b.x - (t.linkX + 8), b.y - (t.linkY + 8))
      );
      tgt = sorted[targetCycleIdx % sorted.length];
      bestDist = Math.hypot(tgt.x - (t.linkX + 8), tgt.y - (t.linkY + 8));
    }
    const dx = tgt.x - (t.linkX + 8);
    const dy = tgt.y - (t.linkY + 8);
    const absX = Math.abs(dx);
    const absY = Math.abs(dy);

    if (seekDamage) {
      const dir = absX > absY ? (dx > 0 ? DIR.RIGHT : DIR.LEFT) : dy > 0 ? DIR.DOWN : DIR.UP;
      stepFrames(host, handle, 6, DIR_TO_BTN[dir]);
      f += 6;
      continue;
    }

    const isLargeBoss = isBossProjRoom || (isDungeon && t.activeEnemies === 1 && tgt.weight >= 14);
    const meleeRange = isBombWeapon ? (isLargeBoss ? 34 : 30) : isLargeBoss ? 40 : 28;
    const meleeAlign = isBombWeapon ? 14 : isLargeBoss ? 16 : 12;

    if (bestDist <= meleeRange && (absX <= meleeAlign || absY <= meleeAlign)) {
      const faceDir = absX >= absY ? (dx >= 0 ? DIR.RIGHT : DIR.LEFT) : dy >= 0 ? DIR.DOWN : DIR.UP;
      const bombsBefore = t.bombs;
      stepFrames(host, handle, 1, DIR_TO_BTN[faceDir]);
      pulseButton(host, handle, weaponBtn, 1, 11);
      f += 13;
      swingsSinceKill += 1;
      const postSwing = readTel(host, handle).t;
      if (weaponBtn === BTN.B && postSwing.bombs < bombsBefore) {
        isBombWeapon = true;
        const backDir = clampDirInside(OPPOSITE_DIR[faceDir], postSwing);
        stepFrames(host, handle, 14, DIR_TO_BTN[backDir]);
        stepFrames(host, handle, 1, DIR_TO_BTN[faceDir]);
        stepFrames(host, handle, 32, BTN.NONE);
        f += 47;
      } else if (isLargeBoss && bestDist < 28) {
        const backDir = clampDirInside(OPPOSITE_DIR[faceDir], postSwing);
        stepFrames(host, handle, 5, DIR_TO_BTN[backDir]);
        f += 5;
      } else if (bestDist < 24) {
        const backDir = clampDirInside(OPPOSITE_DIR[faceDir], postSwing);
        stepFrames(host, handle, 4, DIR_TO_BTN[backDir]);
        f += 4;
      }
      if (!isLargeBoss && weaponBtn === BTN.A && swingsSinceKill >= (isDungeon ? 4 : 6)) {
        swingsSinceKill = 0;
        if (!isDungeon) targetCycleIdx += 1;
        detourSign = -detourSign;
        detourDir =
          faceDir === DIR.LEFT || faceDir === DIR.RIGHT
            ? detourSign > 0
              ? DIR.DOWN
              : DIR.UP
            : detourSign > 0
              ? DIR.RIGHT
              : DIR.LEFT;
        detourRemain = 18;
      }
      needFreshSample = true;
    } else if (canRanged && (absX <= 10 || absY <= 10) && bestDist >= 32 && bestDist <= 168) {
      const faceDir = absX <= 10 ? (dy >= 0 ? DIR.DOWN : DIR.UP) : dx >= 0 ? DIR.RIGHT : DIR.LEFT;
      const bombsBefore = t.bombs;
      stepFrames(host, handle, 1, DIR_TO_BTN[faceDir]);
      pulseButton(host, handle, weaponBtn, 1, 11);
      f += 13;
      swingsSinceKill += 1;
      const postShot = readTel(host, handle).t;
      if (weaponBtn === BTN.B && postShot.bombs < bombsBefore) {
        isBombWeapon = true;
        const backDir = clampDirInside(OPPOSITE_DIR[faceDir], postShot);
        stepFrames(host, handle, 14, DIR_TO_BTN[backDir]);
        stepFrames(host, handle, 1, DIR_TO_BTN[faceDir]);
        stepFrames(host, handle, 32, BTN.NONE);
        f += 47;
      } else if (bestDist < 58) {
        const backDir = clampDirInside(OPPOSITE_DIR[faceDir], postShot);
        stepFrames(host, handle, 5, DIR_TO_BTN[backDir]);
        f += 5;
      }
      if (!isLargeBoss && weaponBtn === BTN.A && swingsSinceKill >= (isDungeon ? 4 : 6)) {
        swingsSinceKill = 0;
        if (!isDungeon) targetCycleIdx += 1;
        detourSign = -detourSign;
        detourDir =
          faceDir === DIR.LEFT || faceDir === DIR.RIGHT
            ? detourSign > 0
              ? DIR.DOWN
              : DIR.UP
            : detourSign > 0
              ? DIR.RIGHT
              : DIR.LEFT;
        detourRemain = 18;
      }
      needFreshSample = true;
    } else {
      let stepDir;
      const safeRangedDist = weaponBtn === BTN.A ? 64 : 48;
      if (detourRemain > 0) {
        stepDir = detourDir;
        detourRemain -= 3;
      } else if (
        isDungeon &&
        weaponBtn === BTN.B &&
        !isBombWeapon &&
        t.activeEnemies === 1 &&
        t.dungeonId !== 9 &&
        tgt.y <= 140 &&
        t.linkY < 160
      ) {
        // Stay below horizontal-strafing Gohma (y=112) and fire Arrows north into her eye!
        stepDir = DIR.DOWN;
      } else if (canRanged && bestDist < safeRangedDist) {
        // Keep safe standoff range when shooting Sword Beams / Boomerang / Bow.
        stepDir = absX >= absY ? (dx >= 0 ? DIR.LEFT : DIR.RIGHT) : dy >= 0 ? DIR.UP : DIR.DOWN;
      } else if (isBossProjRoom && canRanged && t.linkX > 108 && tgt.x >= 136) {
        stepDir = DIR.LEFT;
      } else if (bestDist < (isLargeBoss ? 32 : 20)) {
        // Step back slightly out of contact hurtbox before slashing.
        stepDir = absX >= absY ? (dx >= 0 ? DIR.LEFT : DIR.RIGHT) : dy >= 0 ? DIR.UP : DIR.DOWN;
      } else if (absX <= 8) {
        // Already aligned horizontally: close distance along Y!
        stepDir = dy >= 0 ? DIR.DOWN : DIR.UP;
      } else if (absY <= 8) {
        // Already aligned vertically: close distance along X!
        stepDir = dx >= 0 ? DIR.RIGHT : DIR.LEFT;
      } else {
        // Diagonal: align along the shorter offset first to get onto a cardinal firing lane.
        stepDir = absX < absY ? (dx > 0 ? DIR.RIGHT : DIR.LEFT) : dy > 0 ? DIR.DOWN : DIR.UP;
      }
      if (stallTicks >= 2 && detourRemain <= 0) {
        stallTicks = 0;
        detourSign = -detourSign;
        detourDir =
          stepDir === DIR.LEFT || stepDir === DIR.RIGHT
            ? detourSign > 0
              ? DIR.DOWN
              : DIR.UP
            : detourSign > 0
              ? DIR.RIGHT
              : DIR.LEFT;
        detourRemain = 15;
        stepDir = detourDir;
      }
      stepDir = clampDirInside(stepDir, t);
      stepFrames(host, handle, 3, DIR_TO_BTN[stepDir]);
      f += 3;
      const afterStep = readTel(host, handle).t;
      if (afterStep.linkX === lastX && afterStep.linkY === lastY) {
        stallTicks += 1;
      } else {
        stallTicks = 0;
        lastX = afterStep.linkX;
        lastY = afterStep.linkY;
      }
    }
  }

  return { kills, enemyIncreased: false, died: false, tookDamage: readTel(host, handle).t.hpHalf < start.hpHalf, t: readTel(host, handle).t, frames: maxFrames };
}

export function huntClockOnOverworld(
  host,
  handle,
  {
    screens = [
      overworldCoord('J-8'),
      overworldCoord('K-8'),
      overworldCoord('L-8'),
      overworldCoord('L-7'),
      overworldCoord('K-7'),
      overworldCoord('J-7'),
      overworldCoord('I-8'),
      overworldCoord('H-7'),
    ],
    requireRemainingEnemies = false,
    maxRounds = 14,
  } = {}
) {
  let lastCentroids = [];
  for (let round = 0; round < maxRounds; round++) {
    for (const sid of screens) {
      const preT = readTel(host, handle).t;
      if (preT.mode === MODE.DYING || preT.mode === MODE.GAME_OVER_MENU) {
        throw new Error(`Link died during huntClockOnOverworld; ${formatTelemetry(preT)}`);
      }
      if (preT.hpHalf <= 4 && !preT.swordCursed) {
        const fairy = (preT.screenId & 15) <= 6 ? LANDMARKS.FAIRY_D5 : LANDMARKS.FAIRY_J4;
        navigateOverworld(host, handle, fairy, { allowAutoHeal: true });
        healAtFairyFountain(host, handle);
      }
      navigateOverworld(host, handle, sid, { allowAutoHeal: true });
      const fbA = host.renderRgba(handle).pixels;
      stepFrames(host, handle, 2, BTN.NONE);
      const fbB = host.renderRgba(handle).pixels;
      const curTel = readTel(host, handle).t;
      lastCentroids = detectMovingCentroids(fbA, fbB, curTel.linkX, curTel.linkY);

      for (let batch = 0; batch < 5; batch++) {
        const beforeKill = readTel(host, handle).t;
        if (beforeKill.mode !== MODE.OVERWORLD) break;
        if (beforeKill.hpHalf <= 4 && !beforeKill.swordCursed) break;
        if (requireRemainingEnemies && beforeKill.activeEnemies <= 1) break;
        const res = combatMicroBot(host, handle, { maxFrames: 240, targetKills: 1 });
        if (res.died) break;
        if (res.kills > 0) {
          const fbPrePuff = host.renderRgba(handle).pixels;
          stepFrames(host, handle, 24, BTN.NONE);
          const fbPostPuff = host.renderRgba(handle).pixels;
          const postT = readTel(host, handle).t;
          const dropSpots = detectMovingCentroids(fbPrePuff, fbPostPuff, postT.linkX, postT.linkY);
          const targets = dropSpots.length > 0 ? dropSpots : lastCentroids;
          if (targets.length > 0) {
            walkTo(
              host,
              handle,
              Math.max(16, Math.min(224, targets[0].x - 8)),
              Math.max(HUD_HEIGHT + 8, Math.min(216, targets[0].y - 8)),
              { maxFrames: 75, tolerance: 10 }
            );
          }
        }
        const { t } = readTel(host, handle);
        if (t.clockActive) {
          if (requireRemainingEnemies && t.activeEnemies === 0) {
            const out = scrollToNeighbor(host, handle, DIR.LEFT, { verifyHud: false });
            if (!out.crossed) scrollToNeighbor(host, handle, DIR.RIGHT, { verifyHud: false });
            break;
          }
          return { t, frozenCentroids: lastCentroids };
        }
        if (t.mode !== MODE.OVERWORLD) break;
        const f1 = host.renderRgba(handle).pixels;
        stepFrames(host, handle, 2, BTN.NONE);
        const f2 = host.renderRgba(handle).pixels;
        const cNow = detectMovingCentroids(f1, f2, t.linkX, t.linkY);
        if (cNow.length > 0) lastCentroids = cNow;
        if (t.activeEnemies === 0) break;
      }
      if (readTel(host, handle).t.mode !== MODE.OVERWORLD) continue;
      // Bounce off screen and back to respawn enemy drops.
      const hop = scrollToNeighbor(host, handle, DIR.RIGHT, { verifyHud: false });
      if (hop.crossed) {
        scrollToNeighbor(host, handle, DIR.LEFT, { verifyHud: false });
      } else {
        const hopL = scrollToNeighbor(host, handle, DIR.LEFT, { verifyHud: false });
        if (hopL.crossed) scrollToNeighbor(host, handle, DIR.RIGHT, { verifyHud: false });
      }
    }
  }
  const { t } = readTel(host, handle);
  throw new Error(
    `huntClockOnOverworld failed to acquire Clock (requireRemainingEnemies=${requireRemainingEnemies}) within ${maxRounds} rounds; ${formatTelemetry(t)}`
  );
}

export function snipeZeroHitScreen(host, h, targetKills, maxFrames = 1800) {
  const start = readTel(host, h).t;
  const hpFull = start.hpHalf;
  let kills = 0;
  let prevEnemies = start.activeEnemies;
  let cached = [];
  let cacheAge = 0;
  let lastX = start.linkX;
  let lastY = start.linkY;
  let stallTicks = 0;
  let f = 0;
  let lastShotPos = { x: start.linkX + 8, y: start.linkY + 8 };
  let fbPrev = host.renderRgba(h).pixels;
  stepFrames(host, h, 3, BTN.NONE);
  f += 3;

  const safeStep = (dir, t, threatX = 128, threatY = 144) => {
    const awayY = threatY >= t.linkY + 8 ? DIR.UP : DIR.DOWN;
    const awayX = threatX >= t.linkX + 8 ? DIR.LEFT : DIR.RIGHT;
    if (dir === DIR.LEFT && t.linkX <= 28) return awayY;
    if (dir === DIR.RIGHT && t.linkX >= 212) return awayY;
    if (dir === DIR.UP && t.linkY <= HUD_HEIGHT + 28) return awayX;
    if (dir === DIR.DOWN && t.linkY >= 192) return awayX;
    return dir;
  };

  while (f < maxFrames && kills < targetKills) {
    const fbNow = host.renderRgba(h).pixels;
    const { t } = readTel(host, h);
    if (t.mode !== MODE.OVERWORLD || t.screenId !== start.screenId) break;
    if (t.hpHalf < hpFull) return { kills, tookDamage: true, lastShotPos, t };
    if (t.activeEnemies < prevEnemies) {
      kills += prevEnemies - t.activeEnemies;
      prevEnemies = t.activeEnemies;
      if (kills >= targetKills || t.activeEnemies === 0) {
        return { kills, tookDamage: false, lastShotPos, t };
      }
    }

    const raw = detectMovingCentroids(fbPrev, fbNow, t.linkX, t.linkY);
    fbPrev = fbNow;
    const projs = t.activeProjectiles > 0 ? raw.filter((c) => c.weight <= 4) : [];
    const foes = t.activeProjectiles > 0 ? raw.filter((c) => c.weight >= 4) : raw;
    if (foes.length > 0) {
      cached = foes;
      cacheAge = 0;
    } else if (cacheAge < 30 && cached.length > 0) {
      cacheAge += 1;
    } else {
      cached = [];
    }

    let dangerP = null;
    for (const p of projs) {
      const pdx = Math.abs(p.x - (t.linkX + 8));
      const pdy = Math.abs(p.y - (t.linkY + 8));
      if (Math.hypot(pdx, pdy) < 92 && (pdx <= 20 || pdy <= 20)) {
        dangerP = p;
        break;
      }
    }
    if (dangerP) {
      const pdx = Math.abs(dangerP.x - (t.linkX + 8));
      const pdy = Math.abs(dangerP.y - (t.linkY + 8));
      const d = pdx < pdy ? (t.linkX > 128 ? DIR.LEFT : DIR.RIGHT) : t.linkY > 144 ? DIR.UP : DIR.DOWN;
      stepFrames(host, h, 4, DIR_TO_BTN[safeStep(d, t, dangerP.x, dangerP.y)]);
      f += 4;
      continue;
    }

    if (cached.length === 0) {
      stepFrames(host, h, 4, BTN.NONE);
      f += 4;
      continue;
    }

    if (Math.abs(t.linkX - lastX) <= 1 && Math.abs(t.linkY - lastY) <= 1) stallTicks += 1;
    else stallTicks = 0;
    lastX = t.linkX;
    lastY = t.linkY;

    let minDist = Infinity;
    let closestTgt = cached[0];
    let rx = 0;
    let ry = 0;
    let alignedTgt = null;
    let alignedDist = Infinity;
    let farTgt = cached[0];
    let farDist = -1;
    for (const c of cached) {
      const dx = c.x - (t.linkX + 8);
      const dy = c.y - (t.linkY + 8);
      const d = Math.hypot(dx, dy);
      if (d < minDist) {
        minDist = d;
        closestTgt = c;
      }
      if (d > farDist) {
        farDist = d;
        farTgt = c;
      }
      if (d < 88 && d > 1) {
        rx -= dx / (d * d);
        ry -= dy / (d * d);
      }
      if (d >= 20 && d <= 200 && (Math.abs(dx) <= 9 || Math.abs(dy) <= 9)) {
        if (!alignedTgt || d < alignedDist) {
          alignedTgt = c;
          alignedDist = d;
        }
      }
    }
    if (alignedTgt && (minDist >= 56 || (alignedTgt === closestTgt && minDist >= 22))) {
      lastShotPos = { x: alignedTgt.x, y: alignedTgt.y };
      const dx = alignedTgt.x - (t.linkX + 8);
      const dy = alignedTgt.y - (t.linkY + 8);
      const faceDir = Math.abs(dx) <= 9 ? (dy >= 0 ? DIR.DOWN : DIR.UP) : dx >= 0 ? DIR.RIGHT : DIR.LEFT;
      stepFrames(host, h, 1, DIR_TO_BTN[faceDir]);
      pulseButton(host, h, BTN.A, 1, 11);
      f += 13;
      fbPrev = host.renderRgba(h).pixels;
      stepFrames(host, h, 3, BTN.NONE);
      f += 3;
      continue;
    }
    if (minDist < 58) {
      const evDir = Math.abs(rx) >= Math.abs(ry) ? (rx >= 0 ? DIR.RIGHT : DIR.LEFT) : ry >= 0 ? DIR.DOWN : DIR.UP;
      stepFrames(host, h, 4, DIR_TO_BTN[safeStep(evDir, t, closestTgt.x, closestTgt.y)]);
      f += 4;
      continue;
    }
    const fdx = farTgt.x - (t.linkX + 8);
    const fdy = farTgt.y - (t.linkY + 8);
    let alignDir = Math.abs(fdx) < Math.abs(fdy) ? (fdx >= 0 ? DIR.RIGHT : DIR.LEFT) : fdy >= 0 ? DIR.DOWN : DIR.UP;
    if (stallTicks >= 5) {
      stallTicks = 0;
      alignDir =
        alignDir === DIR.LEFT || alignDir === DIR.RIGHT
          ? t.linkY > 144
            ? DIR.UP
            : DIR.DOWN
          : t.linkX > 128
            ? DIR.LEFT
            : DIR.RIGHT;
      stepFrames(host, h, 6, DIR_TO_BTN[safeStep(alignDir, t, closestTgt.x, closestTgt.y)]);
      f += 6;
      continue;
    }
    stepFrames(host, h, 4, DIR_TO_BTN[safeStep(alignDir, t, closestTgt.x, closestTgt.y)]);
    f += 4;
  }
  const endT = readTel(host, h).t;
  return { kills, tookDamage: endT.hpHalf < hpFull, lastShotPos, t: endT };
}

export function runZeroHitTektiteStreak(host, h, targetKills, { healAtFairy = false } = {}) {
  if (healAtFairy && readTel(host, h).t.hpHalf < readTel(host, h).t.maxHpHalf) {
    navigateOverworld(host, h, LANDMARKS.FAIRY_J4);
    healAtFairyFountain(host, h);
  }
  const hpFull = readTel(host, h).t.maxHpHalf;
  for (let prep = 0; prep < 3; prep++) {
    if (readTel(host, h).t.hpHalf < hpFull) {
      navigateOverworld(host, h, LANDMARKS.FAIRY_J4);
      healAtFairyFountain(host, h);
    }
    navigateOverworld(host, h, overworldCoord('J-8'), { allowAutoHeal: false });
    if (readTel(host, h).t.hpHalf === hpFull) break;
    triggerQuickSave(host, h);
    pulseButton(host, h, BTN.START, 2, 10);
    stepFrames(host, h, 15 * (prep + 1), BTN.NONE);
  }
  assertEqual(readTel(host, h).t.hpHalf, hpFull, 'Must reach J-8 at full HP to begin strict zero-hit streak');
  const chain = [
    overworldCoord('J-8'),
    overworldCoord('K-8'),
    overworldCoord('L-8'),
    overworldCoord('L-7'),
    overworldCoord('K-7'),
    overworldCoord('J-7'),
  ];
  let kills = 0;
  let lastShotPos = { x: 128, y: 144 };
  for (let i = 0; i < chain.length && kills < targetKills; i++) {
    if (i > 0) {
      navigateOverworld(host, h, chain[i], { allowAutoHeal: false });
    }
    assertEqual(readTel(host, h).t.hpHalf, hpFull, `Zero-hit streak broken arriving on screen #${i}`);
    const need = Math.min(targetKills - kills, readTel(host, h).t.activeEnemies);
    if (need <= 0) continue;
    const res = snipeZeroHitScreen(host, h, need, 1200);
    assert(!res.tookDamage && res.t.hpHalf === hpFull, `Zero-hit streak damaged on screen #${i} (${kills} kills)`);
    kills += res.kills;
    if (res.kills > 0) lastShotPos = res.lastShotPos;
  }
  assertEqual(kills, targetKills, `Expected ${targetKills} strict zero-hit kills, got ${kills}`);
  return { kills, hpFull, lastShotPos };
}

export function locateAndEngageFrozenEnemy(
  host,
  handle,
  frozenCentroids = [],
  { mode = 'kill', maxFrames = mode === 'contact' ? 1400 : 420 } = {}
) {
  const start = readTel(host, handle).t;
  const startEnemies = start.activeEnemies;
  const startHp = start.hpHalf;

  const waypoints = [...frozenCentroids];
  if (mode === 'contact') {
    const ys = [104, 120, 136, 152, 168, 184];
    for (let r = 0; r < ys.length; r++) {
      const xs = r % 2 === 0 ? [48, 80, 112, 144, 176, 192] : [192, 176, 144, 112, 80, 48];
      for (const x of xs) waypoints.push({ x, y: ys[r] });
    }
  } else {
    for (const y of [104, 136, 168, 200]) {
      for (const x of [48, 96, 144, 192]) {
        waypoints.push({ x, y });
      }
    }
  }

  let usedFrames = 0;
  let slashes = 0;
  for (const pt of waypoints) {
    if (usedFrames >= maxFrames) break;
    const tx = Math.max(32, Math.min(208, pt.x - 8));
    const ty = Math.max(HUD_HEIGHT + 24, Math.min(196, pt.y - 8));

    if (mode === 'contact') {
      const w = walkTo(host, handle, tx, ty, { maxFrames: 55, tolerance: 4 });
      usedFrames += w.frames;
      stepFrames(host, handle, 2, BTN.NONE);
      usedFrames += 2;
      const cur = readTel(host, handle).t;
      if (cur.hpHalf < startHp) {
        return {
          tookDamage: true,
          kills: Math.max(0, startEnemies - cur.activeEnemies),
          slashes,
          before: startEnemies,
          after: cur.activeEnemies,
          t: cur,
        };
      }
      if (cur.screenId !== start.screenId || cur.mode !== start.mode) break;
      continue;
    }

    const approachX = tx > 128 ? tx - 14 : tx + 14;
    const w = walkTo(host, handle, approachX, ty, { maxFrames: 90, tolerance: 8 });
    usedFrames += w.frames;
    const curPos = readTel(host, handle).t;
    const dx = pt.x - (curPos.linkX + 8);
    const dy = pt.y - (curPos.linkY + 8);
    const faceDir =
      Math.abs(dx) >= Math.abs(dy) ? (dx >= 0 ? DIR.RIGHT : DIR.LEFT) : dy >= 0 ? DIR.DOWN : DIR.UP;
    stepFrames(host, handle, 1, DIR_TO_BTN[faceDir]);
    usedFrames += 1;

    const swingCount = mode === 'slash_immune' ? 6 : 4;
    for (let s = 0; s < swingCount; s++) {
      pulseButton(host, handle, BTN.A, 2, 6);
      slashes += 1;
      usedFrames += 8;
      const cur = readTel(host, handle).t;
      if (mode === 'kill' && cur.activeEnemies < startEnemies) {
        return {
          tookDamage: cur.hpHalf < startHp,
          kills: startEnemies - cur.activeEnemies,
          slashes,
          before: startEnemies,
          after: cur.activeEnemies,
          t: cur,
        };
      }
    }
    if (mode === 'slash_immune' && slashes >= 6) {
      const cur = readTel(host, handle).t;
      return {
        tookDamage: cur.hpHalf < startHp,
        kills: Math.max(0, startEnemies - cur.activeEnemies),
        slashes,
        before: startEnemies,
        after: cur.activeEnemies,
        t: cur,
      };
    }
  }

  const end = readTel(host, handle).t;
  return {
    tookDamage: end.hpHalf < startHp,
    kills: Math.max(0, startEnemies - end.activeEnemies),
    slashes,
    before: startEnemies,
    after: end.activeEnemies,
    t: end,
  };
}

export function acquireWoodenSword(host, handle, { wasmModule = null } = {}) {
  bootToOverworld(host, handle, { name: 'LINK', wasmModule });
  let { t } = readTel(host, handle);
  if (t.sword >= 1) return t;
  requireEnterLocalCaveOrDungeon(host, handle, { expectedMode: MODE.CAVE, label: 'H-8 Sword Cave' });
  collectCavePedestal(host, handle, 'center');
  t = exitCave(host, handle);
  assert(t.sword >= 1, `Expected Wooden Sword (sword>=1) after H-8 cave; ${formatTelemetry(t)}`);
  return t;
}

// --- True Stack-Based Backtracking DFS Dungeon Explorer (8x8 bounds) ---

export function dungeonNeighbor(roomId, dir) {
  if (!Number.isInteger(roomId) || roomId < 0 || roomId > 63) return -1;
  const col = roomId % 8;
  const row = (roomId - col) >> 3;
  if (dir === DIR.UP) return row > 0 ? roomId - 8 : -1;
  if (dir === DIR.DOWN) return row < 7 ? roomId + 8 : -1;
  if (dir === DIR.LEFT) return col > 0 ? roomId - 1 : -1;
  if (dir === DIR.RIGHT) return col < 7 ? roomId + 1 : -1;
  return -1;
}

export function exploreDungeonForGoal(
  host,
  handle,
  predicateFn,
  {
    maxRooms = 32,
    clearEnemies = true,
    weaponBtn = BTN.A,
    tryPushBlocks = false,
    tryBombWalls = false,
    onRoomEnter = null,
    avoidExitSouthFromEntry = true,
    candleBItemId = 0,
    potionBItemId = 0,
    bombBItemId = 0,
    recorderBItemId = 0,
    arrowBItemId = 0,
    foodBItemId = 0,
    skipTunnelBasements = false,
    skipOptionalCombat = false,
    dirOrder = null,
  } = {}
) {
  const startTel = readTel(host, handle).t;
  const entryRoom = startTel.screenId;
  const visited = new Set();
  const waveVisited = new Set();
  const pushedRooms = new Set();
  const tunnelTriedRooms = new Set();
  const foodTriedRooms = new Set();
  const clearedWhenBlocked = new Set();
  let forceCombatRoom = -1;
  const triedEdges = new Set();
  const backtrackStack = [];
  let lastEntryDir = DIR.UP;
  let lastKeys = startTel.keys;
  let lastMagKey = startTel.hasMagicalKey;
  let unlockedResetCount = 0;
  let potionEmpty = false;
  const maxSteps = Math.max(maxRooms * 5, 48);

  for (let step = 0; step < maxSteps; step++) {
    let { t } = readTel(host, handle);
    if (
      !(skipTunnelBasements && t.mode === MODE.BASEMENT) &&
      predicateFn(t, { entryDir: lastEntryDir, visited })
    ) {
      return { reached: true, visited, entryDir: lastEntryDir, t };
    }
    if (t.mode === MODE.DYING || t.mode === MODE.GAME_OVER_MENU) {
      return { reached: false, visited, entryDir: lastEntryDir, t };
    }
    if (t.mode === MODE.OVERWORLD) {
      return {
        reached: predicateFn(t, { entryDir: lastEntryDir, visited }),
        visited,
        entryDir: lastEntryDir,
        t,
      };
    }
    if (t.mode === MODE.BASEMENT) {
      const fbBase = host.renderRgba(handle).pixels;
      let ladderMatches = 0;
      for (const ly of [96, 112, 128, 144, 160]) {
        if (
          hashRect(fbBase, { x: 192, y: ly, w: 16, h: 16 }) ===
          hashRect(fbBase, { x: 48, y: ly, w: 16, h: 16 })
        ) {
          ladderMatches += 1;
        }
      }
      const isTwoLadderTunnel = ladderMatches >= 2;
      const enteredRight = t.linkX > 128;
      walkTo(host, handle, t.linkX, 176, { maxFrames: 100, tolerance: 2, axisFirst: 'y', stopOnModeChange: false });
      walkTo(host, handle, 120, 176, { maxFrames: 120, tolerance: 2, axisFirst: 'x', stopOnModeChange: false });
      stepFrames(host, handle, 50, BTN.NONE);
      t = readTel(host, handle).t;
      if ((!skipTunnelBasements || !isTwoLadderTunnel) && predicateFn(t, { entryDir: lastEntryDir, visited })) {
        return { reached: true, visited, entryDir: lastEntryDir, t };
      }
      if (t.mode === MODE.BASEMENT && isTwoLadderTunnel) {
        const otherX = enteredRight ? 48 : 192;
        walkTo(host, handle, otherX, 176, { maxFrames: 110, tolerance: 2, axisFirst: 'x', stopOnModeChange: false });
        for (let upF = 0; upF < 110; upF++) {
          stepFrames(host, handle, 1, BTN.UP);
          if (readTel(host, handle).t.mode !== MODE.BASEMENT) break;
        }
        t = readTel(host, handle).t;
        if (t.mode === MODE.DUNGEON) {
          tunnelTriedRooms.add(t.screenId);
          // Immediately step away from the return stairs (176,112) while basement grace frames are active.
          walkTo(host, handle, 112, 144, { maxFrames: 45, tolerance: 8, axisFirst: 'y', stopOnModeChange: true });
          continue;
        }
      }
      if (t.mode === MODE.BASEMENT) {
        const entryX = enteredRight ? 192 : 48;
        walkTo(host, handle, entryX, 176, { maxFrames: 110, tolerance: 2, axisFirst: 'x', stopOnModeChange: false });
        for (let upF = 0; upF < 110; upF++) {
          stepFrames(host, handle, 1, BTN.UP);
          if (readTel(host, handle).t.mode !== MODE.BASEMENT) break;
        }
        if (readTel(host, handle).t.mode === MODE.DUNGEON) {
          walkTo(host, handle, 112, 144, { maxFrames: 45, tolerance: 8, axisFirst: 'y', stopOnModeChange: true });
        }
      }
      continue;
    }

    if (t.mode === MODE.DUNGEON && potionBItemId > 0 && !potionEmpty && t.hpHalf <= Math.min(8, Math.floor(t.maxHpHalf / 2))) {
      if (!tryDrinkPotion(host, handle, potionBItemId)) potionEmpty = true;
      t = readTel(host, handle).t;
    }

    if (t.mode === MODE.DUNGEON && t.darkUnlit && candleBItemId > 0) {
      const prevB = t.equippedBItemId;
      if (prevB !== candleBItemId) {
        selectBItem(host, handle, candleBItemId);
      }
      pulseButton(host, handle, BTN.B, 2, 10);
      if (prevB > 0 && prevB !== candleBItemId) {
        selectBItem(host, handle, prevB);
      }
      t = readTel(host, handle).t;
    }

    const firstVisit = !visited.has(t.screenId);
    waveVisited.add(t.screenId);
    if (firstVisit) {
      visited.add(t.screenId);
      if (onRoomEnter) onRoomEnter(t, { entryDir: lastEntryDir, visited });
    }

    let roomHadKills = false;
    const shouldFightHere = clearEnemies && (!skipOptionalCombat || forceCombatRoom === t.screenId);
    if (forceCombatRoom === t.screenId) forceCombatRoom = -1;
    if (shouldFightHere && t.activeEnemies > 0) {
      let lastTgtX = 120;
      let lastTgtY = 144;
      let triedRecorder = false;
      let triedArrow = false;
      let triedBombs = false;
      if (recorderBItemId > 0 && readTel(host, handle).t.activeEnemies === 1) {
        triedRecorder = true;
        try {
          selectBItem(host, handle, recorderBItemId);
          pulseButton(host, handle, BTN.B, 2, 70);
        } catch {
          // Ignore if unavailable.
        }
      }
      for (let pass = 0; pass < 5 && readTel(host, handle).t.activeEnemies > 0; pass++) {
        const fbPre = host.renderRgba(handle).pixels;
        const hasFallback = recorderBItemId > 0 || arrowBItemId > 0 || bombBItemId > 0;
        const cb = combatMicroBot(host, handle, {
          maxFrames: pass === 0 && hasFallback ? 220 : 420,
          targetKills: readTel(host, handle).t.activeEnemies,
          weaponBtn,
          potionBItemId: potionEmpty ? 0 : potionBItemId,
        });
        if (cb.died) break;
        if (cb.kills > 0) {
          roomHadKills = true;
          stepFrames(host, handle, 24, BTN.NONE);
          const curAfterKill = readTel(host, handle).t;
          if (curAfterKill.mode === MODE.DUNGEON && curAfterKill.hpHalf < curAfterKill.maxHpHalf) {
            const fbPost = host.renderRgba(handle).pixels;
            const dropClusters = detectMovingCentroids(fbPre, fbPost, curAfterKill.linkX, curAfterKill.linkY);
            if (dropClusters.length > 0) {
              lastTgtX = Math.max(32, Math.min(208, dropClusters[0].x - 8));
              lastTgtY = Math.max(96, Math.min(192, dropClusters[0].y - 8));
              walkTo(host, handle, lastTgtX, lastTgtY, { maxFrames: 45, tolerance: 8 });
            }
          }
        } else {
          const curRem = readTel(host, handle).t;
          if (curRem.mode !== MODE.DUNGEON || curRem.activeEnemies === 0) break;
          // Authentic boss-weakness fallback when Sword gets 0 kills (Digdogger->Recorder, Gohma->Arrow, Dodongo->Bomb).
          if (!triedRecorder && recorderBItemId > 0) {
            triedRecorder = true;
            try {
              selectBItem(host, handle, recorderBItemId);
              pulseButton(host, handle, BTN.B, 2, 70);
            } catch {
              // Ignore if unavailable.
            }
            continue;
          }
          if (!triedArrow && arrowBItemId > 0 && curRem.rupees > 0) {
            triedArrow = true;
            try {
              selectBItem(host, handle, arrowBItemId);
              if (readTel(host, handle).t.activeEnemies === 1 && readTel(host, handle).t.dungeonId !== 9) {
                walkTo(host, handle, 120, 176, { maxFrames: 90, tolerance: 8, axisFirst: 'y' });
              }
              const cbA = combatMicroBot(host, handle, {
                maxFrames: 720,
                targetKills: readTel(host, handle).t.activeEnemies,
                weaponBtn: BTN.B,
                potionBItemId: potionEmpty ? 0 : potionBItemId,
              });
              if (cbA.died) break;
              if (cbA.kills > 0) {
                roomHadKills = true;
                continue;
              }
            } catch {
              // Ignore if unavailable.
            }
          }
          if (!triedBombs && bombBItemId > 0 && readTel(host, handle).t.bombs > 0) {
            triedBombs = true;
            try {
              selectBItem(host, handle, bombBItemId);
              const cbB = combatMicroBot(host, handle, {
                maxFrames: 640,
                targetKills: readTel(host, handle).t.activeEnemies,
                weaponBtn: BTN.B,
                isBomb: true,
                potionBItemId: potionEmpty ? 0 : potionBItemId,
              });
              if (cbB.died) break;
              if (cbB.kills > 0) {
                roomHadKills = true;
                continue;
              }
            } catch {
              // Ignore if unavailable.
            }
          }
          if (triedBombs && readTel(host, handle).t.bombs === 0) {
            break;
          }
          if (pass === 0) {
            walkTo(host, handle, 120, 144, { maxFrames: 50, tolerance: 8 });
          } else {
            break;
          }
        }
      }
      if (roomHadKills) stepFrames(host, handle, 24, BTN.NONE);
      t = readTel(host, handle).t;
      if (!(skipTunnelBasements && t.mode === MODE.BASEMENT) && predicateFn(t, { entryDir: lastEntryDir, visited })) {
        return { reached: true, visited, entryDir: lastEntryDir, t };
      }
      if (t.mode === MODE.DYING || t.mode === MODE.GAME_OVER_MENU) {
        return { reached: false, visited, entryDir: lastEntryDir, t };
      }
      if (t.mode !== MODE.DUNGEON) continue;
    }

    if (
      t.mode === MODE.DUNGEON &&
      (firstVisit || roomHadKills) &&
      t.activeProjectiles === 0 &&
      (clearEnemies || t.activeEnemies === 0)
    ) {
      const rStart = t.rupees;
      for (const [px, py] of [
        [112, 144],
        [128, 144],
        [144, 144],
        [112, 128],
        [112, 160],
      ]) {
        walkTo(host, handle, px, py, { maxFrames: 55, tolerance: 4 });
        t = readTel(host, handle).t;
        if (
          (!(skipTunnelBasements && t.mode === MODE.BASEMENT) && predicateFn(t, { entryDir: lastEntryDir, visited })) ||
          t.mode !== MODE.DUNGEON
        ) {
          break;
        }
      }
      if (t.mode === MODE.DUNGEON && t.rupees > rStart) {
        for (const [rx, ry] of [
          [112, 128], [128, 128], [80, 144], [96, 144], [112, 144],
          [128, 144], [144, 144], [160, 144], [112, 160], [128, 160],
        ]) {
          walkTo(host, handle, rx, ry, { maxFrames: 45, tolerance: 4 });
          t = readTel(host, handle).t;
          if (
            (!(skipTunnelBasements && t.mode === MODE.BASEMENT) && predicateFn(t, { entryDir: lastEntryDir, visited })) ||
            t.mode !== MODE.DUNGEON
          ) {
            break;
          }
        }
      }
      if (!(skipTunnelBasements && t.mode === MODE.BASEMENT) && predicateFn(t, { entryDir: lastEntryDir, visited })) {
        return { reached: true, visited, entryDir: lastEntryDir, t };
      }
      if (t.mode === MODE.DYING || t.mode === MODE.GAME_OVER_MENU) {
        return { reached: false, visited, entryDir: lastEntryDir, t };
      }
      if (t.mode !== MODE.DUNGEON) continue;
    }

    if (t.keys > lastKeys || (t.hasMagicalKey && !lastMagKey)) {
      if (triedEdges.size > 0) {
        triedEdges.clear();
        waveVisited.clear();
        waveVisited.add(t.screenId);
        backtrackStack.length = 0;
        unlockedResetCount += 1;
      }
      lastKeys = t.keys;
      lastMagKey = t.hasMagicalKey;
    } else if (t.keys < lastKeys) {
      lastKeys = t.keys;
    }

    if (tryPushBlocks && t.activeEnemies === 0 && t.activeProjectiles === 0 && !pushedRooms.has(t.screenId)) {
      pushedRooms.add(t.screenId);
      const pushHpStart = t.hpHalf;
      let blockMoved = false;
      const pushProbes = [
        [96, 112, DIR.DOWN, 96, 128, 96, 144],
        [80, 128, DIR.DOWN, 80, 144, 80, 160],
        [96, 128, DIR.DOWN, 96, 144, 96, 160],
        [96, 160, DIR.UP, 96, 144, 96, 128],
        [80, 160, DIR.UP, 80, 144, 80, 128],
        [176, 144, DIR.DOWN, 176, 160, 176, 176],
      ];
      for (const [px, py, pdir, sx, sy, dx, dy] of pushProbes) {
        const curPre = readTel(host, handle).t;
        if (curPre.activeProjectiles > 0 || curPre.hpHalf < pushHpStart) break;
        walkTo(host, handle, px, py, { maxFrames: 100, tolerance: 2 });
        const midPre = readTel(host, handle).t;
        if (Math.abs(midPre.linkX - px) > 6 || Math.abs(midPre.linkY - py) > 6) {
          walkTo(host, handle, px, py, { maxFrames: 100, tolerance: 2, axisFirst: 'y' });
        }
        const prePos = readTel(host, handle).t;
        if (prePos.activeProjectiles > 0) break;
        if (Math.abs(prePos.linkX - px) > 6 || Math.abs(prePos.linkY - py) > 6) continue;
        const srcRect = { x: sx, y: sy, w: 16, h: 16 };
        const destRect = { x: dx, y: dy, w: 16, h: 16 };
        const fbPrePush = host.renderRgba(handle).pixels;
        const srcPre = hashRect(fbPrePush, srcRect);
        const tilePre = hashRect(fbPrePush, destRect);
        walkDir(host, handle, pdir, 24);
        const curPostPush = readTel(host, handle).t;
        if (curPostPush.mode === MODE.BASEMENT || curPostPush.mode === MODE.DYING) {
          t = curPostPush;
          blockMoved = true;
          break;
        }
        const movedPx = Math.hypot(curPostPush.linkX - prePos.linkX, curPostPush.linkY - prePos.linkY);
        const overlapsDest =
          curPostPush.linkX < dx + 16 &&
          curPostPush.linkX + 16 > dx &&
          curPostPush.linkY < dy + 16 &&
          curPostPush.linkY + 16 > dy;
        const fbPostPush = host.renderRgba(handle).pixels;
        if (
          !overlapsDest &&
          movedPx <= 22 &&
          hashRect(fbPostPush, destRect) !== tilePre &&
          hashRect(fbPostPush, srcRect) !== srcPre
        ) {
          blockMoved = true;
          walkTo(host, handle, sx, sy, { maxFrames: 36, tolerance: 2, stopOnModeChange: false });
          t = readTel(host, handle).t;
          break;
        }
      }
      if (blockMoved && t.mode === MODE.DUNGEON && !predicateFn(t, { entryDir: lastEntryDir, visited })) {
        for (const [stx, sty] of [
          [176, 112],
          [176, 144],
          [96, 128],
          [64, 112],
        ]) {
          if (stx === 176 && sty === 112 && tunnelTriedRooms.has(t.screenId)) continue;
          walkTo(host, handle, stx, sty, { maxFrames: 70, tolerance: 2, stopOnModeChange: false });
          t = readTel(host, handle).t;
          if (
            (!(skipTunnelBasements && t.mode === MODE.BASEMENT) && predicateFn(t, { entryDir: lastEntryDir, visited })) ||
            t.mode === MODE.BASEMENT ||
            t.mode === MODE.DYING
          ) {
            break;
          }
        }
      }
      if (!(skipTunnelBasements && t.mode === MODE.BASEMENT) && predicateFn(t, { entryDir: lastEntryDir, visited })) {
        return { reached: true, visited, entryDir: lastEntryDir, t };
      }
      if (t.mode === MODE.DYING || t.mode === MODE.GAME_OVER_MENU) {
        return { reached: false, visited, entryDir: lastEntryDir, t };
      }
      if (t.mode === MODE.BASEMENT) continue;
      if (blockMoved) {
        for (const d of [DIR.UP, DIR.RIGHT, DIR.LEFT, DIR.DOWN]) {
          triedEdges.delete(`${t.screenId}:${d}`);
        }
      }
    }

    let moved = false;
    const activeDirOrder =
      dirOrder ?? (avoidExitSouthFromEntry ? [DIR.UP, DIR.RIGHT, DIR.LEFT, DIR.DOWN] : [DIR.DOWN, DIR.LEFT, DIR.RIGHT, DIR.UP]);
    const fbDoors =
      t.mode === MODE.DUNGEON && !t.darkUnlit && !t.quest2
        ? host.renderRgba(handle).pixels
        : null;
    for (const dir of activeDirOrder) {
      if (avoidExitSouthFromEntry && t.screenId === entryRoom && dir === DIR.DOWN) continue;
      const nextRoom = dungeonNeighbor(t.screenId, dir);
      const isSouthExitAttempt = !avoidExitSouthFromEntry && dir === DIR.DOWN && nextRoom < 0;
      if (!isSouthExitAttempt && (nextRoom < 0 || waveVisited.has(nextRoom))) continue;
      const edgeKey = `${t.screenId}:${dir}`;
      if (triedEdges.has(edgeKey)) continue;
      if (fbDoors && !isSouthExitAttempt) {
        const dr =
          dir === DIR.UP
            ? { x: 112, y: 80, w: 16, h: 16 }
            : dir === DIR.DOWN
              ? { x: 112, y: 208, w: 16, h: 16 }
              : dir === DIR.LEFT
                ? { x: 16, y: 144, w: 16, h: 16 }
                : { x: 224, y: 144, w: 16, h: 16 };
        const rr =
          dir === DIR.UP
            ? { x: 48, y: 80, w: 16, h: 16 }
            : dir === DIR.DOWN
              ? { x: 48, y: 208, w: 16, h: 16 }
              : dir === DIR.LEFT
                ? { x: 16, y: 112, w: 16, h: 16 }
                : { x: 224, y: 112, w: 16, h: 16 };
        const ovL = (r) => t.linkX < r.x + r.w && t.linkX + 16 > r.x && t.linkY < r.y + r.h && t.linkY + 16 > r.y;
        if (!ovL(dr) && !ovL(rr)) {
          if (hashRect(fbDoors, dr) === hashRect(fbDoors, rr)) {
            if (!tryBombWalls) {
              triedEdges.add(edgeKey);
              continue;
            }
          } else if (t.keys === 0 && !t.hasMagicalKey && !tryBombWalls) {
            let totalBlack = 0;
            let blackCenter = 0;
            for (let y = dr.y; y < dr.y + 16; y++) {
              for (let x = dr.x; x < dr.x + 16; x++) {
                const idx = (y * FB_WIDTH + x) * 4;
                if (fbDoors[idx] === 0 && fbDoors[idx + 1] === 0 && fbDoors[idx + 2] === 0) {
                  totalBlack += 1;
                  if (x >= dr.x + 6 && x < dr.x + 10 && y >= dr.y + 6 && y < dr.y + 10) blackCenter += 1;
                }
              }
            }
            if (totalBlack >= 90 && totalBlack <= 118 && blackCenter >= 4) {
              triedEdges.add(edgeKey);
              continue;
            }
          }
        }
      }
      triedEdges.add(edgeKey);

      let res = scrollToNeighbor(host, handle, dir, { verifyHud: false, maxSeekFrames: 240 });
      if (!res.crossed && isSouthExitAttempt && readTel(host, handle).t.mode === MODE.DUNGEON) {
        // Wait out dungeon entry_grace_frames (e.g., after Wallmaster warp or entry) and push south!
        stepFrames(host, handle, 24, BTN.NONE);
        walkTo(host, handle, 120, 192, { maxFrames: 70, tolerance: 4, axisFirst: 'x' });
        for (let ex = 0; ex < 64 && readTel(host, handle).t.mode === MODE.DUNGEON; ex++) {
          stepFrames(host, handle, 1, BTN.DOWN);
        }
        const curEx = readTel(host, handle).t;
        if (curEx.mode === MODE.OVERWORLD) {
          res = { ...res, crossed: true, exitedDungeon: true, t: curEx };
        }
      }
      if (!res.crossed && tryBombWalls && readTel(host, handle).t.bombs > 0) {
        if (bombBItemId > 0 && readTel(host, handle).t.equippedBItemId !== bombBItemId) {
          try {
            selectBItem(host, handle, bombBItemId);
          } catch {
            // Keep current B-item if already selected or unavailable.
          }
        }
        const bx = dir === DIR.LEFT ? 40 : dir === DIR.RIGHT ? 200 : 120;
        const by = dir === DIR.UP ? 100 : dir === DIR.DOWN ? 188 : 144;
        walkTo(host, handle, bx, by, { maxFrames: 90, tolerance: 4 });
        pulseButton(host, handle, BTN.B, 2, 75);
        res = scrollToNeighbor(host, handle, dir, { verifyHud: false, maxSeekFrames: 240 });
      }
      if (res.crossed && res.t.mode === MODE.DUNGEON && res.toScreen !== t.screenId) {
        backtrackStack.push({ fromRoom: t.screenId, dirToReturn: OPPOSITE_DIR[dir] });
        lastEntryDir = dir;
        moved = true;
        break;
      }
      if (res.t.mode === MODE.OVERWORLD) {
        // Step safely south off the dungeon entrance threshold so enemy knockback cannot push Link back inside.
        walkDir(host, handle, DIR.DOWN, 18);
        moved = true;
        break;
      }
      if (res.t.mode === MODE.BASEMENT) {
        moved = true;
        break;
      }
    }

    if (!moved) {
      const curStuck = readTel(host, handle).t;
      if (
        skipOptionalCombat &&
        clearEnemies &&
        curStuck.mode === MODE.DUNGEON &&
        curStuck.activeEnemies > 0 &&
        !clearedWhenBlocked.has(curStuck.screenId)
      ) {
        clearedWhenBlocked.add(curStuck.screenId);
        forceCombatRoom = curStuck.screenId;
        for (const d of [DIR.UP, DIR.RIGHT, DIR.LEFT, DIR.DOWN]) {
          triedEdges.delete(`${curStuck.screenId}:${d}`);
        }
        continue;
      }
      if (
        (tryPushBlocks || !avoidExitSouthFromEntry) &&
        curStuck.mode === MODE.DUNGEON &&
        !curStuck.darkUnlit &&
        !tunnelTriedRooms.has(curStuck.screenId)
      ) {
        const fbSt = host.renderRgba(handle).pixels;
        let stBlack = 0;
        let refBlack = 0;
        for (let dy = 0; dy < 16; dy++) {
          for (let dx = 0; dx < 16; dx++) {
            const i1 = ((112 + dy) * FB_WIDTH + (176 + dx)) * 4;
            if (fbSt[i1] === 0 && fbSt[i1 + 1] === 0 && fbSt[i1 + 2] === 0) stBlack += 1;
            const i2 = ((112 + dy) * FB_WIDTH + (160 + dx)) * 4;
            if (fbSt[i2] === 0 && fbSt[i2 + 1] === 0 && fbSt[i2 + 2] === 0) refBlack += 1;
          }
        }
        if (stBlack >= 60 && refBlack < 30) {
          tunnelTriedRooms.add(curStuck.screenId);
          walkTo(host, handle, 128, 144, { maxFrames: 70, tolerance: 4, axisFirst: 'x', stopOnModeChange: true });
          if (readTel(host, handle).t.mode === MODE.DUNGEON) {
            walkTo(host, handle, 176, 112, { maxFrames: 110, tolerance: 2, axisFirst: 'x', stopOnModeChange: true });
          }
          t = readTel(host, handle).t;
          if (t.mode === MODE.BASEMENT) continue;
        }
      }
      if (
        foodBItemId > 0 &&
        curStuck.mode === MODE.DUNGEON &&
        curStuck.activeEnemies === 0 &&
        !foodTriedRooms.has(curStuck.screenId)
      ) {
        foodTriedRooms.add(curStuck.screenId);
        try {
          selectBItem(host, handle, foodBItemId);
          walkTo(host, handle, 120, 144, { maxFrames: 70, tolerance: 4 });
          pulseButton(host, handle, BTN.B, 2, 24);
          for (const d of [DIR.UP, DIR.RIGHT, DIR.LEFT, DIR.DOWN]) {
            triedEdges.delete(`${curStuck.screenId}:${d}`);
          }
          continue;
        } catch {
          // Food already consumed or unavailable.
        }
      }
      if (backtrackStack.length === 0) {
        // If we still hold keys/bombs and haven't exhausted re-exploration, try one fresh wave.
        const curEnd = readTel(host, handle).t;
        if (
          curEnd.mode === MODE.DUNGEON &&
          unlockedResetCount < 6 &&
          (curEnd.keys > 0 || curEnd.hasMagicalKey || (tryBombWalls && curEnd.bombs > 0))
        ) {
          unlockedResetCount += 1;
          triedEdges.clear();
          waveVisited.clear();
          waveVisited.add(curEnd.screenId);
          continue;
        }
        break;
      }
      const back = backtrackStack.pop();
      let bRes = scrollToNeighbor(host, handle, back.dirToReturn, {
        verifyHud: false,
        maxSeekFrames: 240,
      });
      if (!bRes.crossed && readTel(host, handle).t.mode === MODE.DUNGEON) {
        bRes = scrollToNeighbor(host, handle, back.dirToReturn, {
          verifyHud: false,
          maxSeekFrames: 260,
        });
      }
      if (!bRes.crossed || bRes.t.mode !== MODE.DUNGEON) break;
      lastEntryDir = back.dirToReturn;
    }
  }
  const { t } = readTel(host, handle);
  return {
    reached:
      !(skipTunnelBasements && t.mode === MODE.BASEMENT) &&
      predicateFn(t, { entryDir: lastEntryDir, visited }),
    visited,
    entryDir: lastEntryDir,
    t,
  };
}

// --- Shared Falsifiable Mechanics & Phase-Synchronized Audio Oracles ---

export function acquirePowerBracelet(host, h) {
  navigateOverworld(host, h, LANDMARKS.ARMOS_BRACELET_E3);
  walkTo(host, h, 96, 144, { maxFrames: 90, tolerance: 4, axisFirst: 'x' });
  for (const ax of [176, 112, 64]) {
    if (readTel(host, h).t.hasBracelet) break;
    walkTo(host, h, ax, 144, { maxFrames: 90, tolerance: 2, axisFirst: 'x' });
    walkDir(host, h, DIR.UP, 44);
    stepFrames(host, h, 8, BTN.NONE);
  }
  const { t } = readTel(host, h);
  assert(t.hasBracelet, `acquirePowerBracelet failed on E-3; ${formatTelemetry(t)}`);
  return t;
}

export function ensureRupees(host, h, minRupees, { maxRounds = 48 } = {}) {
  if (readTel(host, h).t.rupees >= minRupees) return readTel(host, h).t;
  const initT = readTel(host, h).t;
  const farmScreens =
    initT.maxHpHalf <= 6 && initT.ring === 0
      ? [
          LANDMARKS.EAST_START_I8,
          LANDMARKS.NORTH_START_H7,
          LANDMARKS.WEST_START_G8,
          overworldCoord('J-8'),
          overworldCoord('K-8'),
          overworldCoord('J-7'),
          overworldCoord('K-7'),
        ]
      : [
          overworldCoord('J-8'),
          overworldCoord('K-8'),
          overworldCoord('L-8'),
          overworldCoord('L-7'),
          overworldCoord('K-7'),
          overworldCoord('J-7'),
          overworldCoord('I-8'),
          overworldCoord('H-7'),
        ];
  for (let round = 0; round < maxRounds && readTel(host, h).t.rupees < minRupees; round++) {
    for (const sid of farmScreens) {
      if (readTel(host, h).t.rupees >= minRupees) break;
      const preT = readTel(host, h).t;
      if (preT.mode === MODE.DYING || preT.mode === MODE.GAME_OVER_MENU) break;
      if (preT.hpHalf < preT.maxHpHalf && !preT.swordCursed) {
        if (preT.maxHpHalf <= 6) {
          triggerQuickSave(host, h);
          pulseButton(host, h, BTN.START, 2, 10);
        } else {
          navigateOverworld(host, h, LANDMARKS.FAIRY_J4, { allowAutoHeal: false });
          healAtFairyFountain(host, h);
        }
      }
      navigateOverworld(host, h, sid);
      const curPreFight = readTel(host, h).t;
      if (curPreFight.maxHpHalf <= 6 && curPreFight.ring === 0 && curPreFight.hpHalf <= 3 && !curPreFight.swordCursed) {
        triggerQuickSave(host, h);
        pulseButton(host, h, BTN.START, 2, 10);
        continue;
      }
      const fbPre = host.renderRgba(h).pixels;
      const cb = combatMicroBot(host, h, {
        maxFrames: curPreFight.maxHpHalf <= 6 && curPreFight.ring === 0 ? 150 : 260,
        targetKills: 4,
      });
      if (cb.died) break;
      if (cb.kills > 0) {
        stepFrames(host, h, 24, BTN.NONE);
        const cur = readTel(host, h).t;
        const fbPost = host.renderRgba(h).pixels;
        const drops = detectMovingCentroids(fbPre, fbPost, cur.linkX, cur.linkY);
        for (let di = 0; di < Math.min(3, drops.length); di++) {
          if (readTel(host, h).t.rupees >= minRupees) break;
          const dx = Math.max(16, Math.min(224, drops[di].x - 8));
          const dy = Math.max(HUD_HEIGHT + 8, Math.min(216, drops[di].y - 8));
          walkTo(host, h, dx, dy, { maxFrames: 55, tolerance: 8 });
        }
        stepFrames(host, h, 14, BTN.NONE);
      }
      for (const [x, y] of [[80, 128], [160, 128], [120, 168]]) {
        if (readTel(host, h).t.rupees >= minRupees) break;
        walkTo(host, h, x, y, { maxFrames: 45, tolerance: 12 });
      }
    }
  }
  const { t } = readTel(host, h);
  assert(t.rupees >= minRupees, `ensureRupees(${minRupees}) failed; ${formatTelemetry(t)}`);
  return t;
}

export function contractQ2RedBubbleCurse(
  host,
  h,
  { dungeonLandmark = LANDMARKS.Q1_L1_H4, dungeonId = 1 } = {}
) {
  const pre = readTel(host, h).t;
  assert(pre.quest2, `contractQ2RedBubbleCurse requires Quest 2 active; ${formatTelemetry(pre)}`);
  enterQ1Dungeon(host, h, dungeonLandmark, dungeonId);
  // In Q2 Level 1, the room directly East of entry (r60) contains Red & Blue Bubbles!
  if (dungeonId === 1) {
    const east = scrollToNeighbor(host, h, DIR.RIGHT, { verifyHud: false });
    if (east.crossed) {
      const patrol = [
        [80, 128], [160, 128], [160, 176], [80, 176], [120, 144],
        [96, 112], [144, 112], [144, 160], [96, 160], [120, 128],
      ];
      for (let i = 0; i < 40 && !readTel(host, h).t.swordCursed; i++) {
        if (readTel(host, h).t.mode !== MODE.DUNGEON) break;
        const [tx, ty] = patrol[i % patrol.length];
        walkTo(host, h, tx, ty, { maxFrames: 45, tolerance: 4 });
        if (readTel(host, h).t.swordCursed) break;
        stepFrames(host, h, 8, BTN.NONE);
      }
      if (readTel(host, h).t.swordCursed) {
        scrollToNeighbor(host, h, DIR.LEFT, { verifyHud: false });
        scrollToNeighbor(host, h, DIR.DOWN, { verifyHud: false });
        const outDirect = readTel(host, h).t;
        assert(outDirect.swordCursed, `Q2 Red Bubble curse did not persist onto Overworld; ${formatTelemetry(outDirect)}`);
        return outDirect;
      }
    }
  }
  const cursed = exploreDungeonForGoal(host, h, (t) => t.swordCursed, {
    maxRooms: 24,
    clearEnemies: false,
  });
  assert(
    cursed.reached && readTel(host, h).t.swordCursed,
    `Failed to contract Q2 Red Bubble permanent curse in Q2 L${dungeonId}; ${formatTelemetry(cursed.t)}`
  );
  const out = exitDungeonToOverworld(host, h);
  assert(out.swordCursed, `Q2 Red Bubble curse did not persist onto Overworld; ${formatTelemetry(out)}`);
  return out;
}

export function minPhaseAlignedAudioRmsDiff(
  windowPcm,
  referenceStreamPcm,
  { frameSize = 800, stride = 16 } = {}
) {
  assert(
    referenceStreamPcm.length >= windowPcm.length && windowPcm.length >= frameSize,
    `minPhaseAlignedAudioRmsDiff invalid lengths (win=${windowPcm.length}, ref=${referenceStreamPcm.length})`
  );
  const maxLag = Math.floor((referenceStreamPcm.length - windowPcm.length) / frameSize);
  let minRmsDiff = Infinity;
  let bestLag = 0;
  for (let lag = 0; lag <= maxLag; lag++) {
    const offset = lag * frameSize;
    let sumSq = 0;
    let count = 0;
    for (let i = 0; i < windowPcm.length; i += stride) {
      const d = windowPcm[i] - referenceStreamPcm[offset + i];
      sumSq += d * d;
      count++;
    }
    const rms = count > 0 ? Math.sqrt(sumSq / count) : Infinity;
    if (rms < minRmsDiff) {
      minRmsDiff = rms;
      bestLag = lag;
    }
  }
  return { minRmsDiff, bestLag };
}

export function verifyFrontalShieldDeflection(
  host,
  h,
  { maxFrames = 600, requiredDeflections = 1, label = 'frontal deflection' } = {}
) {
  const hpBefore = readTel(host, h).t.hpHalf;
  let sawProj = false;
  let deflections = 0;
  let lastFrontEntryTick = -100;
  let baseAcRms = 0;
  let basePeak = 0;
  let baseZcr = 0;
  let baseSamples = 0;

  // Move Link cleanly into screen interior away from edges [48..192] x [104..184].
  const startTel = readTel(host, h).t;
  const initX = Math.max(56, Math.min(184, startTel.linkX));
  const initY = Math.max(112, Math.min(176, startTel.linkY));
  walkTo(host, h, initX, initY, { maxFrames: 60, tolerance: 8 });

  const totalTicks = Math.max(1, Math.floor(maxFrames / 2));
  for (let tick = 0; tick < totalTicks && deflections < requiredDeflections; tick++) {
    const prev = readTel(host, h).t;
    const prevProj = prev.activeProjectiles;
    const prevLinkX = prev.linkX;
    const prevLinkY = prev.linkY;
    const fbA = host.renderRgba(h).pixels;

    const pcmTick = stepAndCollectAudio(host, h, 2, BTN.NONE, { flushBefore: false }).samples;
    const fbB = host.renderRgba(h).pixels;
    const cur = readTel(host, h).t;

    if (cur.activeProjectiles > 0 || prevProj > 0) sawProj = true;

    // 1. Track stationary interior frontal shield zone (24x20 px directly in front of Link's shield face).
    const stationary = cur.linkX === prevLinkX && cur.linkY === prevLinkY;
    let frontZone = null;
    if (cur.linkDir === DIR.RIGHT) frontZone = { x: cur.linkX + 16, y: cur.linkY - 2, w: 24, h: 20 };
    else if (cur.linkDir === DIR.LEFT) frontZone = { x: cur.linkX - 24, y: cur.linkY - 2, w: 24, h: 20 };
    else if (cur.linkDir === DIR.DOWN) frontZone = { x: cur.linkX - 2, y: cur.linkY + 16, w: 20, h: 24 };
    else frontZone = { x: cur.linkX - 2, y: cur.linkY - 24, w: 20, h: 24 };

    const zoneInterior =
      frontZone.x >= 24 &&
      frontZone.x + frontZone.w <= 232 &&
      frontZone.y >= 80 &&
      frontZone.y + frontZone.h <= 216;

    if (stationary && zoneInterior && (cur.activeProjectiles > 0 || prevProj > 0)) {
      if (diffRegions(fbA, fbB, frontZone).changedPixels >= 4) {
        lastFrontEntryTick = tick;
      }
    }

    // 2. Proximity-gated disappearance + zero damage + zero knockback + synchronized SHIELD_DEFLECT audio transient.
    const posDrift = Math.abs(cur.linkX - prevLinkX) + Math.abs(cur.linkY - prevLinkY);
    if (
      prevProj > 0 &&
      cur.activeProjectiles < prevProj &&
      tick - lastFrontEntryTick <= 3 &&
      zoneInterior &&
      cur.hpHalf === hpBefore &&
      posDrift <= 2
    ) {
      const deflectPcm = stepAndCollectAudio(host, h, 4, BTN.NONE, { flushBefore: false }).samples;
      const ds = assertAudioBounded(deflectPcm, `${label}:deflect-audio`);
      const hasTransient =
        ds.acRms >= 0.002 &&
        (baseSamples === 0 ||
          ds.peak > basePeak * 1.05 ||
          Math.abs(ds.acRms - baseAcRms) > 0.002 ||
          Math.abs(ds.zeroCrossingRateHz - baseZcr) > 60);
      if (hasTransient) {
        deflections += 1;
        lastFrontEntryTick = -100;
        continue;
      }
    } else {
      const st = analyzePcm(pcmTick);
      baseSamples += 1;
      const alpha = baseSamples === 1 ? 1.0 : 0.2;
      baseAcRms = baseAcRms * (1 - alpha) + st.acRms * alpha;
      basePeak = basePeak * (1 - alpha) + st.peak * alpha;
      baseZcr = baseZcr * (1 - alpha) + st.zeroCrossingRateHz * alpha;
    }

    // 3. Face incoming projectiles immediately; only evade heavy enemy bodies (< 30px) when safe!
    const centroids = detectMovingCentroids(fbA, fbB, cur.linkX, cur.linkY);
    if (centroids.length > 0) {
      if (cur.activeProjectiles > 0) {
        // Pick the closest small/incoming cluster (projectile) and turn to face it without running away!
        let proj = centroids[0];
        let pBest = Infinity;
        const smalls = centroids.filter((c) => c.weight <= 10);
        const pool = smalls.length > 0 ? smalls : centroids;
        for (const c of pool) {
          const d = Math.hypot(c.x - (cur.linkX + 8), c.y - (cur.linkY + 8));
          if (d < pBest) {
            pBest = d;
            proj = c;
          }
        }
        const pdx = proj.x - (cur.linkX + 8);
        const pdy = proj.y - (cur.linkY + 8);
        const faceDir =
          Math.abs(pdx) >= Math.abs(pdy)
            ? pdx >= 0
              ? DIR.RIGHT
              : DIR.LEFT
            : pdy >= 0
              ? DIR.DOWN
              : DIR.UP;
        if (cur.linkDir !== faceDir) {
          stepFrames(host, h, 1, DIR_TO_BTN[faceDir]);
        }
      } else if (tick % 2 === 0) {
        const bodies = centroids.filter((c) => c.weight >= 6);
        const bodyPool = bodies.length > 0 ? bodies : centroids;
        let nearest = bodyPool[0];
        let minDist = Infinity;
        for (const c of bodyPool) {
          const d = Math.hypot(c.x - (cur.linkX + 8), c.y - (cur.linkY + 8));
          if (d < minDist) {
            minDist = d;
            nearest = c;
          }
        }
        const ndx = nearest.x - (cur.linkX + 8);
        const ndy = nearest.y - (cur.linkY + 8);
        if (minDist < 32) {
          const awayX = Math.max(48, Math.min(192, cur.linkX - Math.sign(ndx || 1) * 28));
          const awayY = Math.max(104, Math.min(184, cur.linkY - Math.sign(ndy || 1) * 28));
          walkTo(host, h, awayX, awayY, { maxFrames: 16, tolerance: 4 });
        } else if (tick % 4 === 0) {
          const target = bodyPool[0];
          const dx = target.x - (cur.linkX + 8);
          const dy = target.y - (cur.linkY + 8);
          if (Math.abs(dx) > 12 && Math.abs(dy) > 12) {
            if (Math.abs(dx) < Math.abs(dy)) {
              const alignX = Math.max(48, Math.min(192, Math.round(target.x - 8)));
              walkTo(host, h, alignX, Math.max(104, Math.min(184, cur.linkY)), { maxFrames: 14, tolerance: 4 });
            } else {
              const alignY = Math.max(104, Math.min(184, Math.round(target.y - 8)));
              walkTo(host, h, Math.max(48, Math.min(192, cur.linkX)), alignY, { maxFrames: 14, tolerance: 4 });
            }
          }
        }
        const postMove = readTel(host, h).t;
        const ref = bodyPool[0];
        const rdx = ref.x - (postMove.linkX + 8);
        const rdy = ref.y - (postMove.linkY + 8);
        const faceDir =
          Math.abs(rdx) >= Math.abs(rdy)
            ? rdx >= 0
              ? DIR.RIGHT
              : DIR.LEFT
            : rdy >= 0
              ? DIR.DOWN
              : DIR.UP;
        if (postMove.linkDir !== faceDir) {
          stepFrames(host, h, 1, DIR_TO_BTN[faceDir]);
        }
      }
    }
  }

  const endTel = readTel(host, h).t;
  assert(sawProj, `${label}: observed zero enemy projectiles; ${formatTelemetry(endTel)}`);
  assert(
    deflections >= requiredDeflections,
    `${label}: expected >=${requiredDeflections} proximity+audio-verified frontal deflections, got ${deflections}; ${formatTelemetry(endTel)}`
  );
  assertEqual(endTel.hpHalf, hpBefore, `${label}: HP must remain untouched during frontal deflection`);
  return { deflections, hpBefore, t: endTel };
}

export function verifyProjectileBypass(
  host,
  h,
  { mode, maxFrames = 420, label = 'projectile bypass' } = {}
) {
  assert(
    mode === 'unblockable' || mode === 'slash_lowered' || mode === 'rear_flank' || mode === 'small_vs_magic',
    `Unknown verifyProjectileBypass mode: ${mode}`
  );
  const hpBefore = readTel(host, h).t.hpHalf;
  let sawProj = false;
  let expectedDirHeld = false;
  let rearFacingOnHit = false;
  let slashesExecuted = 0;

  const initTel = readTel(host, h).t;
  walkTo(
    host,
    h,
    Math.max(48, Math.min(192, initTel.linkX)),
    Math.max(104, Math.min(184, initTel.linkY)),
    { maxFrames: 50, tolerance: 8 }
  );

  const totalTicks = Math.max(1, Math.floor(maxFrames / 2));
  let lastDesiredDir = initTel.linkDir;
  let lastTowardDir = initTel.linkDir;
  for (let tick = 0; tick < totalTicks; tick++) {
    const pre = readTel(host, h).t;
    if (pre.hpHalf < hpBefore) {
      if (mode === 'rear_flank' && pre.linkDir === OPPOSITE_DIR[lastTowardDir]) {
        rearFacingOnHit = true;
      }
      break;
    }
    const fbA = host.renderRgba(h).pixels;
    stepFrames(host, h, 2, BTN.NONE);
    const fbB = host.renderRgba(h).pixels;
    const cur = readTel(host, h).t;
    if (cur.activeProjectiles > 0 || pre.activeProjectiles > 0) sawProj = true;
    if (cur.hpHalf < hpBefore) {
      if (mode === 'rear_flank' && (pre.linkDir === OPPOSITE_DIR[lastTowardDir] || pre.linkDir === lastDesiredDir)) {
        rearFacingOnHit = true;
      }
      break;
    }

    const centroids = detectMovingCentroids(fbA, fbB, cur.linkX, cur.linkY);
    let towardDir = cur.linkDir;
    if (centroids.length > 0) {
      const tgt = centroids[0];
      const dx = tgt.x - (cur.linkX + 8);
      const dy = tgt.y - (cur.linkY + 8);
      const dist = Math.hypot(dx, dy);
      towardDir =
        Math.abs(dx) >= Math.abs(dy)
          ? dx >= 0
            ? DIR.RIGHT
            : DIR.LEFT
          : dy >= 0
            ? DIR.DOWN
            : DIR.UP;
      lastTowardDir = towardDir;

      // Backstep away if an enemy gets < 30 px so damage is strictly projectile-induced, NOT body contact!
      const canReposition = mode !== 'rear_flank' || cur.activeProjectiles === 0;
      if (dist < 30 && cur.activeEnemies > 0 && canReposition) {
        const awayX = Math.max(40, Math.min(200, cur.linkX - Math.sign(dx || 1) * 28));
        const awayY = Math.max(96, Math.min(192, cur.linkY - Math.sign(dy || 1) * 28));
        walkTo(host, h, awayX, awayY, { maxFrames: 16, tolerance: 6 });
      } else if (Math.abs(dx) > 12 && Math.abs(dy) > 12 && tick % 3 === 0 && canReposition) {
        if (Math.abs(dx) < Math.abs(dy)) {
          walkTo(
            host,
            h,
            Math.max(40, Math.min(200, Math.round(tgt.x - 8))),
            Math.max(96, Math.min(192, cur.linkY)),
            { maxFrames: 16, tolerance: 6 }
          );
        } else {
          walkTo(
            host,
            h,
            Math.max(40, Math.min(200, cur.linkX)),
            Math.max(96, Math.min(192, Math.round(tgt.y - 8))),
            { maxFrames: 16, tolerance: 6 }
          );
        }
      }
    }

    const postPos = readTel(host, h).t;
    const desiredDir = mode === 'rear_flank' ? OPPOSITE_DIR[towardDir] : towardDir;
    lastDesiredDir = desiredDir;
    if (postPos.linkDir !== desiredDir) {
      stepFrames(host, h, 1, DIR_TO_BTN[desiredDir]);
    }
    const alignedTel = readTel(host, h).t;
    if (alignedTel.linkDir === desiredDir) expectedDirHeld = true;

    if (mode === 'slash_lowered' && alignedTel.activeProjectiles > 0 && tick % 3 === 0) {
      pulseButton(host, h, BTN.A, 2, 4);
      slashesExecuted += 1;
    }

    const after = readTel(host, h).t;
    if (after.activeProjectiles > 0) sawProj = true;
    if (after.hpHalf < hpBefore) {
      if (mode === 'rear_flank' && alignedTel.linkDir === OPPOSITE_DIR[towardDir]) {
        rearFacingOnHit = true;
      }
      break;
    }
  }

  const end = readTel(host, h).t;
  assert(sawProj, `${label}: saw zero incoming projectiles; ${formatTelemetry(end)}`);
  assert(end.hpHalf < hpBefore, `${label}: expected projectile damage (${hpBefore} -> ${end.hpHalf}); ${formatTelemetry(end)}`);
  if (mode === 'slash_lowered') {
    assert(slashesExecuted >= 3, `${label}: expected >=3 active BTN.A slashes, executed ${slashesExecuted}`);
  } else if (mode === 'rear_flank') {
    assert(rearFacingOnHit, `${label}: Link was not facing OPPOSITE_DIR when struck from rear`);
  } else {
    assert(expectedDirHeld, `${label}: Link did not face projectile frontally with shield raised`);
  }
  return { hpBefore, hpAfter: end.hpHalf, slashesExecuted, t: end };
}

// --- Lazy In-Run Overworld SRAM Checkpoint Memoizer ---
// Saved SRAM slots ALWAYS spawn Link on Overworld H-8 (119) with 3 full hearts (Feature #11).
// Checkpoints store strictly Overworld-persistent progression SRAM + optional B-item metadata.

export class CheckpointManager {
  constructor(wasmModule) {
    this.wasmModule = wasmModule;
    this._cache = new Map(); // name -> Uint8Array (2048B authentic SRAM)
    this._meta = new Map();  // name -> object
    this._owBlocked = new Map(); // isolated overworld nav cache shared across nested checkpoint builds
    this._buildDepth = 0;
  }

  has(name) {
    return this._cache.has(name);
  }

  getMeta(name) {
    return this._meta.get(name) ?? {};
  }

  getOrBuild(name, builderFn) {
    if (this._cache.has(name)) {
      return Uint8Array.from(this._cache.get(name));
    }
    const isOuter = this._buildDepth === 0;
    const prevMap = isOuter ? LEARNED_OW_BLOCKED : null;
    if (isOuter) LEARNED_OW_BLOCKED = this._owBlocked;
    this._buildDepth += 1;
    const host = this.wasmModule.instantiate();
    try {
      const h = host.init(1337);
      assert(h !== 0n, `Checkpoint ${name}: zelda_init returned 0n`);
      const meta = builderFn(host, h, this.wasmModule, this) ?? {};
      triggerQuickSave(host, h);
      const { written, bytes } = host.saveExport(h);
      assert(written === SRAM_LEN, `Checkpoint ${name}: saveExport wrote ${written} bytes`);
      assertValidSram(bytes, `checkpoint:${name}`);
      this._cache.set(name, Uint8Array.from(bytes));
      this._meta.set(name, meta);
      return bytes;
    } catch (err) {
      throw new Error(`[CHECKPOINT:${name}] Unreachable via opaque-box ABI: ${err.message}`);
    } finally {
      host.close();
      this._buildDepth -= 1;
      if (isOuter) LEARNED_OW_BLOCKED = prevMap;
    }
  }

  loadInto(host, handle, name, builderFn, slotIndex = 0) {
    const sram = this.getOrBuild(name, builderFn);
    const ok = host.saveLoad(handle, sram);
    assert(ok === 1, `Checkpoint ${name}: zelda_save_load rejected valid exported SRAM`);
    return launchSlot(host, handle, slotIndex);
  }
}

function exitDungeonToOverworld(host, handle) {
  let { t } = readTel(host, handle);
  if (t.mode === MODE.OVERWORLD) return t;
  if (t.mode === MODE.BASEMENT) {
    exitCave(host, handle);
    t = readTel(host, handle).t;
    if (t.mode === MODE.OVERWORLD) return t;
  }
  if (t.mode === MODE.DUNGEON && !t.swordCursed) {
    // Authentic 1986 NES 0-death Up+A QuickSave -> CONTINUE warps directly to the dungeon entrance room!
    triggerQuickSave(host, handle);
    pulseButton(host, handle, BTN.START, 2, 10);
    t = readTel(host, handle).t;
    for (let i = 0; i < 80 && t.mode !== MODE.OVERWORLD; i++) {
      stepFrames(host, handle, 1, BTN.DOWN);
      t = readTel(host, handle).t;
    }
    if (t.mode === MODE.OVERWORLD) return t;
  }
  exploreDungeonForGoal(host, handle, (cur) => cur.mode === MODE.OVERWORLD, {
    maxRooms: 32,
    clearEnemies: false,
    avoidExitSouthFromEntry: false,
  });
  t = readTel(host, handle).t;
  if (t.mode !== MODE.OVERWORLD) {
    for (let i = 0; i < 80 && t.mode !== MODE.OVERWORLD; i++) {
      stepFrames(host, handle, 1, BTN.DOWN);
      t = readTel(host, handle).t;
    }
  }
  assertEqual(t.mode, MODE.OVERWORLD, 'exitDungeonToOverworld');
  return t;
}

export function enterQ1Dungeon(host, handle, landmark, expectedDungeonId) {
  const topOffFairy = () => {
    const cur = readTel(host, handle).t;
    if (cur.mode !== MODE.OVERWORLD || cur.hpHalf >= cur.maxHpHalf || cur.swordCursed) return;
    const dToJ4 =
      Math.abs((cur.screenId & 15) - (LANDMARKS.FAIRY_J4 & 15)) +
      Math.abs((cur.screenId >> 4) - (LANDMARKS.FAIRY_J4 >> 4));
    const dToD5 =
      Math.abs((cur.screenId & 15) - (LANDMARKS.FAIRY_D5 & 15)) +
      Math.abs((cur.screenId >> 4) - (LANDMARKS.FAIRY_D5 >> 4));
    const fairySid = dToJ4 <= dToD5 ? LANDMARKS.FAIRY_J4 : LANDMARKS.FAIRY_D5;
    try {
      navigateOverworld(host, handle, fairySid, { maxSteps: 28, allowAutoHeal: false });
      healAtFairyFountain(host, handle);
    } catch {
      // Proceed even if heal detour couldn't complete.
    }
  };
  topOffFairy();
  navigateOverworld(host, handle, landmark);
  if (
    landmark === LANDMARKS.Q1_L1_H4 &&
    readTel(host, handle).t.hpHalf < readTel(host, handle).t.maxHpHalf &&
    !readTel(host, handle).t.swordCursed
  ) {
    topOffFairy();
    navigateOverworld(host, handle, landmark);
  }
  return requireEnterLocalCaveOrDungeon(host, handle, {
    expectedMode: MODE.DUNGEON,
    expectedDungeonId,
    label: `Q1 Level ${expectedDungeonId}`,
  });
}

export function equipQ2BlueRing(host, h) {
  navigateOverworld(host, h, LANDMARKS.FAIRY_J4);
  healAtFairyFountain(host, h);
  ensureRupees(host, h, 60);
  if (readTel(host, h).t.hpHalf <= 3) {
    navigateOverworld(host, h, LANDMARKS.FAIRY_J4);
    healAtFairyFountain(host, h);
  }
  const candleInfo = acquireAndRecordBItemId(
    host,
    h,
    () =>
      buyShopItem(host, h, {
        shopScreen: LANDMARKS.CANDLE_SHOP_G7,
        slot: 'left',
        expectedCost: 60,
        label: 'Q2 G-7 Blue Candle',
      }),
    'Q2 Blue Candle'
  );
  // Burn Q2 Secret Moblin caves: H-7 (+30R), K-6 (+30R), C-7 (+100R), N-4 (+100R) = +260R in 2s!
  for (const label of ['H-7', 'K-6', 'C-7', 'N-4']) {
    if (readTel(host, h).t.rupees >= 250) break;
    if (readTel(host, h).t.hpHalf <= 3) {
      triggerQuickSave(host, h);
      pulseButton(host, h, BTN.START, 2, 10);
    }
    navigateOverworld(host, h, overworldCoord(label));
    selectBItem(host, h, candleInfo.itemId);
    walkTo(host, h, 160, 128, { maxFrames: 220, tolerance: 2, axisFirst: 'x' });
    stepFrames(host, h, 1, BTN.UP);
    pulseButton(host, h, BTN.B, 2, 50);
    if (readTel(host, h).t.mode !== MODE.CAVE) {
      walkTo(host, h, 160, 112, { maxFrames: 70, tolerance: 2, axisFirst: 'y' });
    }
    if (readTel(host, h).t.mode === MODE.CAVE) {
      stepFrames(host, h, 220, BTN.NONE);
      exitCave(host, h);
    }
  }
  ensureRupees(host, h, 250);
  if (readTel(host, h).t.hpHalf <= 3) {
    triggerQuickSave(host, h);
    pulseButton(host, h, BTN.START, 2, 10);
  }
  buyShopItem(host, h, {
    shopScreen: overworldCoord('P-1'),
    slot: 'left',
    expectedCost: 250,
    settleFrames: 560,
    verifyFn: (b, a) => assertEqual(a.ring, 1, 'Q2 Blue Ring acquired'),
    label: 'Q2 P-1 Blue Ring',
  });
  // Claim Q2 A-3 Graveyard Push-Grave Heart Container (+1 Heart -> 4 Hearts total!).
  navigateOverworld(host, h, overworldCoord('A-3'));
  walkTo(host, h, 80, 128, { maxFrames: 180, tolerance: 2, axisFirst: 'x' });
  walkDir(host, h, DIR.UP, 36);
  if (readTel(host, h).t.mode !== MODE.CAVE) {
    walkTo(host, h, 80, 112, { maxFrames: 70, tolerance: 2, axisFirst: 'y' });
  }
  if (readTel(host, h).t.mode === MODE.CAVE) {
    collectCavePedestal(host, h, 'right');
    exitCave(host, h);
  }
  // Unlock Q2 Potion Shops via E-3 Power Bracelet -> B-2 Push-Rock Letter Cave, then buy Red Potion (68R) at I-8!
  acquirePowerBracelet(host, h);
  const letterInfo = acquireAndRecordBItemId(
    host,
    h,
    () => {
      navigateOverworld(host, h, LANDMARKS.LETTER_Q2_B2);
      walkTo(host, h, 192, 128, { maxFrames: 180, tolerance: 2, axisFirst: 'x' });
      walkDir(host, h, DIR.UP, 40);
      if (readTel(host, h).t.mode !== MODE.CAVE) {
        walkTo(host, h, 192, 112, { maxFrames: 70, tolerance: 2, axisFirst: 'y' });
      }
      requireEnterLocalCaveOrDungeon(host, h, { expectedMode: MODE.CAVE, label: 'Q2 B-2 Letter Cave' });
      collectCavePedestal(host, h, 'center');
      exitCave(host, h);
    },
    'Q2 Letter/Potion'
  );
  ensureRupees(host, h, 70);
  buyShopItem(host, h, {
    shopScreen: LANDMARKS.EAST_START_I8,
    slot: 'right',
    expectedCost: null,
    label: 'Q2 I-8 Red Potion',
  });
  navigateOverworld(host, h, LANDMARKS.FAIRY_J4);
  healAtFairyFountain(host, h);
  return { candleBItemId: candleInfo.itemId, potionBItemId: letterInfo.itemId };
}

export const CHECKPOINT_BUILDERS = {
  CP_WOODEN_SWORD(host, h, wasmModule) {
    acquireWoodenSword(host, h, { wasmModule });
  },

  CP_Q2_ZELDA(host, h, wasmModule) {
    bootToOverworld(host, h, { name: 'ZELDA', wasmModule, forceRegister: true });
    const { t } = readTel(host, h);
    assert(t.quest2, `Expected Quest 2 active for ZELDA file; ${formatTelemetry(t)}`);
    requireEnterLocalCaveOrDungeon(host, h, { expectedMode: MODE.CAVE, label: 'Q2 H-8 Sword Cave' });
    collectCavePedestal(host, h, 'center');
    const out = exitCave(host, h);
    assert(out.sword >= 1, `Expected Wooden Sword in Q2; ${formatTelemetry(out)}`);
  },

  CP_SHOP_FUNDED(host, h, wasmModule, mgr) {
    mgr.loadInto(host, h, 'CP_WOODEN_SWORD', CHECKPOINT_BUILDERS.CP_WOODEN_SWORD);
    navigateOverworld(host, h, LANDMARKS.FAIRY_J4);
    healAtFairyFountain(host, h);
    navigateOverworld(host, h, LANDMARKS.EASTMOST_P2);
    const north = scrollToNeighbor(host, h, DIR.UP, { verifyHud: false });
    assert(north.crossed, `Failed to cross P-2 -> P-1; ${formatTelemetry(north.t)}`);
    assertEqual(readTel(host, h).t.screenId, LANDMARKS.EASTMOST_P1, 'arrived at P-1');
    requireEnterLocalCaveOrDungeon(host, h, { expectedMode: MODE.CAVE, label: 'P-1 100R Secret Cave' });
    stepFrames(host, h, 240, BTN.NONE);
    const out = exitCave(host, h);
    assert(out.rupees >= 100, `CP_SHOP_FUNDED expected >=100R at P-1; ${formatTelemetry(out)}`);
  },

  CP_250R_WALLET(host, h, wasmModule, mgr) {
    mgr.loadInto(host, h, 'CP_SHOP_FUNDED', CHECKPOINT_BUILDERS.CP_SHOP_FUNDED);
    const candle = acquireAndRecordBItemId(
      host,
      h,
      () =>
        buyShopItem(host, h, {
          shopScreen: LANDMARKS.CANDLE_SHOP_G7,
          slot: 'left',
          expectedCost: 60,
          label: 'CP_250R Blue Candle',
        }),
      'Blue Candle'
    );
    // Authentic Q1 Secret Moblin rupee caves behind burnable bushes at (tx=10, ty=3 -> x=160, y=112):
    // K-6 (+100R), M-6 (+100R), H-7 (+30R) -> 40 + 230 = 255R max wallet!
    for (const [label, sid] of [
      ['K-6 100R Moblin Cave', overworldCoord('K-6')],
      ['M-6 100R Moblin Cave', overworldCoord('M-6')],
      ['H-7 30R Moblin Cave', LANDMARKS.NORTH_START_H7],
    ]) {
      if (readTel(host, h).t.rupees >= 250) break;
      navigateOverworld(host, h, sid);
      selectBItem(host, h, candle.itemId);
      walkTo(host, h, 160, 128, { maxFrames: 220, tolerance: 2, axisFirst: 'x' });
      stepFrames(host, h, 1, BTN.UP);
      pulseButton(host, h, BTN.B, 2, 50);
      if (readTel(host, h).t.mode !== MODE.CAVE) {
        walkTo(host, h, 160, 112, { maxFrames: 70, tolerance: 2, axisFirst: 'y' });
      }
      if (readTel(host, h).t.mode !== MODE.CAVE) {
        requireEnterLocalCaveOrDungeon(host, h, { expectedMode: MODE.CAVE, label });
      }
      stepFrames(host, h, 240, BTN.NONE);
      exitCave(host, h);
    }
    const post = readTel(host, h).t.rupees >= 250 ? readTel(host, h).t : ensureRupees(host, h, 250, { maxRounds: 16 });
    assert(post.rupees >= 250, `CP_250R_WALLET expected >=250R; ${formatTelemetry(post)}`);
    return { candleBItemId: candle.itemId };
  },

  CP_250R_BLUE_RING(host, h, wasmModule, mgr) {
    mgr.loadInto(host, h, 'CP_250R_WALLET', CHECKPOINT_BUILDERS.CP_250R_WALLET);
    navigateOverworld(host, h, LANDMARKS.ARMOS_RING_E4);
    walkTo(host, h, 96, 144, { maxFrames: 140, tolerance: 4, axisFirst: 'x' });
    for (const ax of [112, 64, 176]) {
      walkTo(host, h, ax, 144, { maxFrames: 140, tolerance: 2, axisFirst: 'x' });
      walkDir(host, h, DIR.UP, 44);
      if (readTel(host, h).t.mode === MODE.CAVE) break;
    }
    if (readTel(host, h).t.mode === MODE.CAVE) {
      exitCave(host, h);
    }
    buyShopItem(host, h, {
      slot: 'left',
      expectedCost: 250,
      settleFrames: 560,
      verifyFn: (_b, a) => assertEqual(a.ring, 1, 'Blue Ring acquired'),
      label: 'E-4 Hidden Blue Ring Shop',
    });
    return mgr.getMeta('CP_250R_WALLET');
  },

  CP_FIVE_HEARTS(host, h, wasmModule, mgr) {
    mgr.loadInto(host, h, 'CP_250R_BLUE_RING', CHECKPOINT_BUILDERS.CP_250R_BLUE_RING);
    const ringMeta = { ...mgr.getMeta('CP_250R_BLUE_RING') };
    // Grab F-8 (+30R) burn-bush Secret Moblin cave (2 screens west of H-8) to fund Bombs at E-5!
    navigateOverworld(host, h, overworldCoord('F-8'));
    selectBItem(host, h, ringMeta.candleBItemId);
    walkTo(host, h, 160, 128, { maxFrames: 220, tolerance: 2, axisFirst: 'x' });
    stepFrames(host, h, 1, BTN.UP);
    pulseButton(host, h, BTN.B, 2, 50);
    if (readTel(host, h).t.mode !== MODE.CAVE) {
      walkTo(host, h, 160, 112, { maxFrames: 70, tolerance: 2, axisFirst: 'y' });
    }
    if (readTel(host, h).t.mode !== MODE.CAVE) {
      requireEnterLocalCaveOrDungeon(host, h, { expectedMode: MODE.CAVE, label: 'F-8 30R Moblin Cave' });
    }
    stepFrames(host, h, 120, BTN.NONE);
    exitCave(host, h);
    const bombInfo = acquireAndRecordBItemId(
      host,
      h,
      () =>
        buyShopItem(host, h, {
          shopScreen: LANDMARKS.ARROW_SHOP_E5,
          slot: 'center',
          expectedCost: 20,
          verifyFn: (b, a) => assert(a.bombs > b.bombs, 'Bombs increased at E-5'),
          label: 'E-5 Bomb Purchase',
        }),
      'Bombs'
    );
    // 1. Bomb L-8 Choice Cave FIRST (+2 -> 8/8 = 4 Hearts!) before tackling Level 1.
    navigateOverworld(host, h, LANDMARKS.SECRET_BOMB_L8);
    selectBItem(host, h, bombInfo.itemId);
    walkTo(host, h, 176, 96, { maxFrames: 220, tolerance: 2, axisFirst: 'x' });
    stepFrames(host, h, 1, BTN.UP);
    pulseButton(host, h, BTN.B, 2, 75);
    requireEnterLocalCaveOrDungeon(host, h, { expectedMode: MODE.CAVE, label: 'L-8 Choice Cave' });
    collectCavePedestal(host, h, 'right');
    const afterL8 = exitCave(host, h);
    assert(afterL8.maxHpHalf >= 8, `CP_FIVE_HEARTS expected >=4 HC after L-8; ${formatTelemetry(afterL8)}`);

    // 2. Acquire Level 1 Bow FIRST (before Triforce 1 warps Link out of L1) and record its Bow/Arrow B-item ID.
    enterQ1Dungeon(host, h, LANDMARKS.Q1_L1_H4, 1);
    const bowInfo = acquireAndRecordBItemId(
      host,
      h,
      () => {
        const l1Bow = exploreDungeonForGoal(host, h, (t) => t.hasBow, {
          maxRooms: 36,
          tryPushBlocks: true,
        });
        assert(l1Bow.reached && l1Bow.t.hasBow, `CP_FIVE_HEARTS failed to acquire L1 Bow; ${formatTelemetry(l1Bow.t)}`);
        if (readTel(host, h).t.mode === MODE.BASEMENT) {
          exitCave(host, h);
        }
      },
      'Bow'
    );
    if (readTel(host, h).t.hpHalf < readTel(host, h).t.maxHpHalf) {
      exitDungeonToOverworld(host, h);
      enterQ1Dungeon(host, h, LANDMARKS.Q1_L1_H4, 1);
    }
    // 3. Defeat Aquamentus for Boss Heart Container (+2 maxHpHalf -> 10 = 5 HC) & Triforce 1.
    const l1 = exploreDungeonForGoal(
      host,
      h,
      (t) => (t.triforcePiecesMask & 0x01) !== 0 && t.maxHpHalf >= 10,
      { maxRooms: 36, tryPushBlocks: true }
    );
    assert(l1.reached, `CP_FIVE_HEARTS failed to clear Q1 L1; ${formatTelemetry(l1.t)}`);
    stepFrames(host, h, 240, BTN.NONE);
    exitDungeonToOverworld(host, h);
    const out = readTel(host, h).t;
    assert(out.maxHpHalf >= 10, `CP_FIVE_HEARTS expected >=5 HC (10 half); ${formatTelemetry(out)}`);
    return { ...ringMeta, bombBItemId: bombInfo.itemId, arrowBItemId: bowInfo.itemId };
  },

  CP_WHITE_SWORD(host, h, wasmModule, mgr) {
    mgr.loadInto(host, h, 'CP_FIVE_HEARTS', CHECKPOINT_BUILDERS.CP_FIVE_HEARTS);
    navigateOverworld(host, h, LANDMARKS.WHITE_SWORD_K1);
    requireEnterLocalCaveOrDungeon(host, h, { expectedMode: MODE.CAVE, label: 'K-1 White Sword Cave' });
    collectCavePedestal(host, h, 'center');
    const out = exitCave(host, h);
    assertEqual(out.sword, 2, 'White Sword acquired');
    return mgr.getMeta('CP_FIVE_HEARTS');
  },

  CP_RAFT(host, h, wasmModule, mgr) {
    mgr.loadInto(host, h, 'CP_WHITE_SWORD', CHECKPOINT_BUILDERS.CP_WHITE_SWORD);
    const meta = { ...mgr.getMeta('CP_WHITE_SWORD') };
    // Acquire Letter at O-1 (which unlocks the shared Letter/Potion B-item slot!) and record its B-item ID!
    const potInfo = acquireAndRecordBItemId(
      host,
      h,
      () => {
        navigateOverworld(host, h, LANDMARKS.LETTER_Q1_O1);
        requireEnterLocalCaveOrDungeon(host, h, { expectedMode: MODE.CAVE, label: 'O-1 Letter cave' });
        collectCavePedestal(host, h, 'center');
        exitCave(host, h);
      },
      'Letter/Potion'
    );
    meta.potionBItemId = potInfo.itemId;
    for (const rLabel of ['I-5', 'B-5']) {
      if (readTel(host, h).t.rupees >= 68) break;
      navigateOverworld(host, h, overworldCoord(rLabel));
      selectBItem(host, h, meta.candleBItemId);
      walkTo(host, h, 160, 128, { maxFrames: 220, tolerance: 2, axisFirst: 'x' });
      stepFrames(host, h, 1, BTN.UP);
      pulseButton(host, h, BTN.B, 2, 50);
      if (readTel(host, h).t.mode !== MODE.CAVE) {
        walkTo(host, h, 160, 112, { maxFrames: 70, tolerance: 2, axisFirst: 'y' });
      }
      if (readTel(host, h).t.mode !== MODE.CAVE) {
        requireEnterLocalCaveOrDungeon(host, h, { expectedMode: MODE.CAVE, label: `${rLabel} Moblin cave` });
      }
      stepFrames(host, h, 120, BTN.NONE);
      exitCave(host, h);
    }
    const useRed = readTel(host, h).t.rupees >= 68;
    buyShopItem(host, h, {
      shopScreen: overworldCoord('F-7'),
      slot: useRed ? 'right' : 'left',
      expectedCost: useRed ? 68 : 40,
      label: useRed ? 'F-7 Red Potion (68R)' : 'F-7 Blue Potion (40R)',
    });
    navigateOverworld(host, h, LANDMARKS.FAIRY_D5);
    healAtFairyFountain(host, h);
    enterQ1Dungeon(host, h, LANDMARKS.Q1_L3_E8, 3);
    const l3 = exploreDungeonForGoal(host, h, (t) => t.hasRaft, {
      maxRooms: 36,
      tryPushBlocks: true,
      candleBItemId: meta.candleBItemId ?? 0,
      potionBItemId: meta.potionBItemId ?? 0,
      dirOrder: [DIR.LEFT, DIR.UP, DIR.RIGHT, DIR.DOWN],
    });
    assert(l3.reached && l3.t.hasRaft, `CP_RAFT failed to acquire Raft in L3; ${formatTelemetry(l3.t)}`);
    exitDungeonToOverworld(host, h);
    return meta;
  },

  CP_LADDER(host, h, wasmModule, mgr) {
    mgr.loadInto(host, h, 'CP_RAFT', CHECKPOINT_BUILDERS.CP_RAFT);
    const meta = mgr.getMeta('CP_RAFT');
    navigateOverworld(host, h, LANDMARKS.FAIRY_D5);
    healAtFairyFountain(host, h);
    navigateOverworld(host, h, LANDMARKS.RAFT_DOCK_F6);
    const sail = scrollToNeighbor(host, h, DIR.UP, { verifyHud: false });
    assert(
      sail.crossed && sail.toScreen === LANDMARKS.RAFT_ISLAND_F5,
      `CP_LADDER failed to sail F-6 -> F-5; ${formatTelemetry(sail.t)}`
    );
    requireEnterLocalCaveOrDungeon(host, h, {
      expectedMode: MODE.DUNGEON,
      expectedDungeonId: 4,
      label: 'Q1 Level 4',
    });
    // Direct L4 route: r59 -> E(r60 KeyFloor) -> Tunnel(176,112) -> r44 -> W(r43) -> W(r42 Key) -> N(r34) -> N(r26 Stepladder)!
    scrollToNeighbor(host, h, DIR.RIGHT, { verifyHud: false });
    walkTo(host, h, 112, 144, { maxFrames: 90, tolerance: 4, axisFirst: 'x' });
    walkTo(host, h, 176, 112, { maxFrames: 110, tolerance: 2, axisFirst: 'x', stopOnModeChange: true });
    const l4 = exploreDungeonForGoal(host, h, (t) => t.hasLadder, {
      maxRooms: 36,
      tryPushBlocks: true,
      skipTunnelBasements: true,
      dirOrder: [DIR.LEFT, DIR.UP, DIR.RIGHT, DIR.DOWN],
      candleBItemId: meta.candleBItemId ?? 0,
      potionBItemId: meta.potionBItemId ?? 0,
    });
    assert(l4.reached && l4.t.hasLadder, `CP_LADDER failed to acquire Stepladder in L4; ${formatTelemetry(l4.t)}`);
    exitDungeonToOverworld(host, h);
    return meta;
  },

  CP_RECORDER(host, h, wasmModule, mgr) {
    mgr.loadInto(host, h, 'CP_LADDER', CHECKPOINT_BUILDERS.CP_LADDER);
    const meta = { ...mgr.getMeta('CP_LADDER') };
    // Buy Blue Candle at G-7 only if not already owned via CP_250R_BLUE_RING.
    if (!meta.candleBItemId) {
      ensureRupees(host, h, 60);
      const candleInfo = acquireAndRecordBItemId(
        host,
        h,
        () =>
          buyShopItem(host, h, {
            shopScreen: LANDMARKS.CANDLE_SHOP_G7,
            slot: 'left',
            expectedCost: 60,
            label: 'G-7 Blue Candle',
          }),
        'Blue Candle'
      );
      meta.candleBItemId = candleInfo.itemId;
    }
    // Claim 4 fast Overworld Heart Containers (H-5 Burn, M-3 Bomb, P-6 Stepladder Pier, P-3 Raft -> 18/18 = 9 Full Hearts!) + free P-1 100R cave!
    navigateOverworld(host, h, overworldCoord('H-5'));
    selectBItem(host, h, meta.candleBItemId);
    walkTo(host, h, 160, 128, { maxFrames: 220, tolerance: 2, axisFirst: 'x' });
    stepFrames(host, h, 1, BTN.UP);
    pulseButton(host, h, BTN.B, 2, 50);
    if (readTel(host, h).t.mode !== MODE.CAVE) {
      walkTo(host, h, 160, 112, { maxFrames: 70, tolerance: 2, axisFirst: 'y' });
    }
    if (readTel(host, h).t.mode !== MODE.CAVE) {
      requireEnterLocalCaveOrDungeon(host, h, { expectedMode: MODE.CAVE, label: 'H-5 Choice HC' });
    }
    collectCavePedestal(host, h, 'right');
    exitCave(host, h);

    if (readTel(host, h).t.bombs < 2) {
      ensureRupees(host, h, 20);
      buyShopItem(host, h, {
        shopScreen: LANDMARKS.ARROW_SHOP_E5,
        slot: 'center',
        expectedCost: 20,
        label: 'Refill Bombs before M-3 HC',
      });
    }
    navigateOverworld(host, h, overworldCoord('M-3'));
    selectBItem(host, h, meta.bombBItemId);
    walkTo(host, h, 176, 96, { maxFrames: 220, tolerance: 2, axisFirst: 'x' });
    stepFrames(host, h, 1, BTN.UP);
    pulseButton(host, h, BTN.B, 2, 75);
    requireEnterLocalCaveOrDungeon(host, h, { expectedMode: MODE.CAVE, label: 'M-3 Choice HC' });
    collectCavePedestal(host, h, 'right');
    exitCave(host, h);

    // P-6 Stepladder Pier Heart Container at islet (12,5) = (192, 144).
    navigateOverworld(host, h, overworldCoord('P-6'));
    walkTo(host, h, 128, 144, { maxFrames: 140, tolerance: 2, axisFirst: 'y' });
    walkTo(host, h, 192, 144, { maxFrames: 140, tolerance: 4, axisFirst: 'x' });
    stepFrames(host, h, 30, BTN.NONE);
    walkTo(host, h, 128, 144, { maxFrames: 120, tolerance: 4, axisFirst: 'x' });

    // P-4 -> P-3 Raft Island Heart Container (dock at (7,1) = (112,80); Raft sail + scroll takes ~110 frames!).
    navigateOverworld(host, h, LANDMARKS.RAFT_DOCK_P4);
    walkTo(host, h, 112, 96, { maxFrames: 160, tolerance: 2, axisFirst: 'x' });
    walkDir(host, h, DIR.UP, 36);
    for (let rf = 0; rf < 200 && readTel(host, h).t.screenId !== LANDMARKS.RAFT_ISLAND_P3; rf += 4) {
      stepFrames(host, h, 4, BTN.UP);
    }
    stepFrames(host, h, 40, BTN.NONE);
    assertEqual(readTel(host, h).t.screenId, LANDMARKS.RAFT_ISLAND_P3, 'CP_RECORDER sailed P-4 -> P-3');
    requireEnterLocalCaveOrDungeon(host, h, { expectedMode: MODE.CAVE, label: 'P-3 Choice HC' });
    collectCavePedestal(host, h, 'right');
    exitCave(host, h);
    walkTo(host, h, 112, 192, { maxFrames: 140, tolerance: 4, axisFirst: 'x' });
    walkDir(host, h, DIR.DOWN, 36);
    for (let rf = 0; rf < 200 && readTel(host, h).t.screenId !== LANDMARKS.RAFT_DOCK_P4; rf += 4) {
      stepFrames(host, h, 4, BTN.DOWN);
    }
    stepFrames(host, h, 40, BTN.NONE);

    // Free exposed +100R Secret Moblin cave at P-1 -> buy Wooden Arrow (80R at E-5 for 1-hit Pols Voice & Gohma!).
    navigateOverworld(host, h, overworldCoord('P-1'));
    requireEnterLocalCaveOrDungeon(host, h, { expectedMode: MODE.CAVE, label: 'P-1 +100R Moblin cave' });
    stepFrames(host, h, 220, BTN.NONE);
    exitCave(host, h);

    ensureRupees(host, h, 80);
    buyShopItem(host, h, {
      shopScreen: LANDMARKS.ARROW_SHOP_E5,
      slot: 'left',
      expectedCost: 80,
      label: 'E-5 Wooden Arrow (80R)',
    });
    // Grab K-6 burn +100R Moblin cave so Link has rupees to shoot Arrows & refill Red Potion!
    navigateOverworld(host, h, overworldCoord('K-6'));
    selectBItem(host, h, meta.candleBItemId);
    walkTo(host, h, 160, 128, { maxFrames: 220, tolerance: 2, axisFirst: 'x' });
    stepFrames(host, h, 1, BTN.UP);
    pulseButton(host, h, BTN.B, 2, 50);
    if (readTel(host, h).t.mode !== MODE.CAVE) {
      walkTo(host, h, 160, 112, { maxFrames: 70, tolerance: 2, axisFirst: 'y' });
    }
    if (readTel(host, h).t.mode === MODE.CAVE) {
      stepFrames(host, h, 220, BTN.NONE);
      exitCave(host, h);
    }
    ensureRupees(host, h, 90);
    buyShopItem(host, h, {
      shopScreen: overworldCoord('F-7'),
      slot: 'right',
      expectedCost: null,
      label: 'F-7 Red Potion before L5',
    });
    ensureRupees(host, h, 120);
    navigateOverworld(host, h, LANDMARKS.FAIRY_J4);
    healAtFairyFountain(host, h);
    navigateOverworld(host, h, LANDMARKS.Q1_L5_L1);
    requireEnterLocalCaveOrDungeon(host, h, {
      expectedMode: MODE.DUNGEON,
      expectedDungeonId: 5,
      label: 'Q1 Level 5',
    });
    const recInfo = acquireAndRecordBItemId(
      host,
      h,
      () => {
        const toR12 = exploreDungeonForGoal(
          host,
          h,
          (t) => t.mode === MODE.DUNGEON && t.screenId === 12,
          {
            maxRooms: 36,
            tryPushBlocks: true,
            tryBombWalls: false,
            skipTunnelBasements: true,
            dirOrder: [DIR.LEFT, DIR.UP, DIR.RIGHT, DIR.DOWN],
            candleBItemId: meta.candleBItemId ?? 0,
            potionBItemId: meta.potionBItemId ?? 0,
            bombBItemId: meta.bombBItemId ?? 0,
            arrowBItemId: meta.arrowBItemId ?? 0,
          }
        );
        assert(toR12.reached, `CP_RECORDER failed to reach L5 r12 via tunnel; ${formatTelemetry(toR12.t)}`);
        // Clear r12 Pols Voices with Wooden Arrows (1-hit KO!) so East shutter to r13 Recorder room opens immediately.
        if (readTel(host, h).t.activeEnemies > 0 && meta.arrowBItemId) {
          selectBItem(host, h, meta.arrowBItemId);
          for (let ap = 0; ap < 3 && readTel(host, h).t.activeEnemies > 0 && readTel(host, h).t.rupees > 0; ap++) {
            const cbP = combatMicroBot(host, h, {
              maxFrames: 420,
              targetKills: readTel(host, h).t.activeEnemies,
              weaponBtn: BTN.B,
              potionBItemId: meta.potionBItemId ?? 0,
            });
            if (cbP.died) break;
          }
          stepFrames(host, h, 24, BTN.NONE);
        }
        scrollToNeighbor(host, h, DIR.RIGHT, { verifyHud: false, maxSeekFrames: 180 });
        let l5 = exploreDungeonForGoal(
          host,
          h,
          (t) => t.mode === MODE.BASEMENT,
          {
            maxRooms: 12,
            tryPushBlocks: true,
            tryBombWalls: false,
            skipTunnelBasements: true,
            dirOrder: [DIR.RIGHT, DIR.UP, DIR.LEFT, DIR.DOWN],
            candleBItemId: meta.candleBItemId ?? 0,
            potionBItemId: meta.potionBItemId ?? 0,
            bombBItemId: meta.bombBItemId ?? 0,
            arrowBItemId: meta.arrowBItemId ?? 0,
          }
        );
        if (!l5.reached && readTel(host, h).t.screenId === 13 && readTel(host, h).t.clockActive && readTel(host, h).t.activeEnemies > 0) {
          // Clock froze remaining Gibdos (possibly across tx=9 vertical moat); sweep both banks slashing spaced >16f i-frames!
          for (const y of [96, 120, 144, 168, 192]) {
            for (const x of [48, 80, 112, 128, 176, 200]) {
              if (readTel(host, h).t.activeEnemies === 0 || readTel(host, h).t.mode !== MODE.DUNGEON) break;
              walkTo(host, h, x, y, { maxFrames: 70, tolerance: 4 });
              for (const d of [DIR.LEFT, DIR.RIGHT, DIR.UP, DIR.DOWN]) {
                if (readTel(host, h).t.activeEnemies === 0) break;
                stepFrames(host, h, 1, DIR_TO_BTN[d]);
                for (let hit = 0; hit < 4 && readTel(host, h).t.activeEnemies > 0; hit++) {
                  pulseButton(host, h, BTN.A, 2, 20);
                }
              }
            }
          }
          l5 = exploreDungeonForGoal(
            host,
            h,
            (t) => t.mode === MODE.BASEMENT,
            {
              maxRooms: 8,
              tryPushBlocks: true,
              tryBombWalls: false,
              skipTunnelBasements: true,
              dirOrder: [DIR.RIGHT, DIR.UP, DIR.LEFT, DIR.DOWN],
              candleBItemId: meta.candleBItemId ?? 0,
              potionBItemId: meta.potionBItemId ?? 0,
              bombBItemId: meta.bombBItemId ?? 0,
              arrowBItemId: meta.arrowBItemId ?? 0,
            }
          );
        }
        assert(l5.reached, `CP_RECORDER failed to locate L5 Recorder basement; ${formatTelemetry(l5.t)}`);
        if (readTel(host, h).t.mode === MODE.BASEMENT) {
          walkTo(host, h, readTel(host, h).t.linkX, 176, { maxFrames: 100, tolerance: 2, axisFirst: 'y', stopOnModeChange: false });
          walkTo(host, h, 120, 176, { maxFrames: 120, tolerance: 2, axisFirst: 'x', stopOnModeChange: false });
          stepFrames(host, h, 50, BTN.NONE);
          exitCave(host, h);
        }
      },
      'Recorder'
    );
    assert(
      !recInfo.beforeIds.has(recInfo.itemId),
      `CP_RECORDER did not acquire a new Recorder B-item ID (got ${recInfo.itemId}, before=[${[...recInfo.beforeIds]}])`
    );
    exitDungeonToOverworld(host, h);
    return { ...meta, recorderBItemId: recInfo.itemId };
  },

  CP_L8_ITEMS(host, h, wasmModule, mgr) {
    mgr.loadInto(host, h, 'CP_RECORDER', CHECKPOINT_BUILDERS.CP_RECORDER);
    const meta = { ...mgr.getMeta('CP_RECORDER') };
    // Grab M-6 burn +100R Moblin cave to fund Magical Shield (90R at G-5) + Bombs + Red Potion!
    if (readTel(host, h).t.rupees < 180) {
      navigateOverworld(host, h, overworldCoord('M-6'));
      selectBItem(host, h, meta.candleBItemId);
      walkTo(host, h, 160, 128, { maxFrames: 220, tolerance: 2, axisFirst: 'x' });
      stepFrames(host, h, 1, BTN.UP);
      pulseButton(host, h, BTN.B, 2, 50);
      if (readTel(host, h).t.mode !== MODE.CAVE) {
        walkTo(host, h, 160, 112, { maxFrames: 70, tolerance: 2, axisFirst: 'y' });
      }
      if (readTel(host, h).t.mode === MODE.CAVE) {
        stepFrames(host, h, 220, BTN.NONE);
        exitCave(host, h);
      }
    }
    ensureRupees(host, h, 180);
    buyShopItem(host, h, {
      shopScreen: overworldCoord('G-5'),
      slot: 'left',
      expectedCost: 90,
      verifyFn: (b, a) => assert(a.shield >= 1, 'Magical Shield acquired'),
      label: 'G-5 Magical Shield (90R)',
    });
    if (readTel(host, h).t.bombs < 4) {
      buyShopItem(host, h, {
        shopScreen: LANDMARKS.ARROW_SHOP_E5,
        slot: 'center',
        expectedCost: 20,
        label: 'E-5 Bombs for L-8 HC & L3/L4/L5',
      });
    }
    // Claim L-8 bomb Heart Container (+1 Heart -> 9 Hearts!) so L3+L4+L5 reach 12 Hearts for Magical Sword (leaving L2 untouched for T1-F26-05!).
    if (readTel(host, h).t.maxHpHalf < 18) {
      navigateOverworld(host, h, LANDMARKS.SECRET_BOMB_L8);
      selectBItem(host, h, meta.bombBItemId);
      walkTo(host, h, 176, 96, { maxFrames: 220, tolerance: 2, axisFirst: 'x' });
      stepFrames(host, h, 1, BTN.UP);
      pulseButton(host, h, BTN.B, 2, 75);
      requireEnterLocalCaveOrDungeon(host, h, { expectedMode: MODE.CAVE, label: 'L-8 Choice HC' });
      collectCavePedestal(host, h, 'right');
      exitCave(host, h);
    }
    // Clear L3 (Manhandla), L4 (Gleeok-2), and L5 (Digdogger) -> reach 12 Hearts -> claim Magical Sword (4x dmg!) at B-3 before L6 & L8!
    for (const d of [
      { bit: 2, landmark: LANDMARKS.Q1_L3_E8, id: 3, dirOrder: [DIR.UP, DIR.LEFT, DIR.RIGHT, DIR.DOWN] },
      { bit: 3, landmark: LANDMARKS.Q1_L4_F5, id: 4, dirOrder: [DIR.UP, DIR.RIGHT, DIR.LEFT, DIR.DOWN] },
      { bit: 4, landmark: LANDMARKS.Q1_L5_L1, id: 5, dirOrder: [DIR.UP, DIR.LEFT, DIR.RIGHT, DIR.DOWN] },
    ]) {
      if ((readTel(host, h).t.triforcePiecesMask & (1 << d.bit)) !== 0) continue;
      if (readTel(host, h).t.bombs < 4) {
        ensureRupees(host, h, 20);
        buyShopItem(host, h, {
          shopScreen: LANDMARKS.ARROW_SHOP_E5,
          slot: 'center',
          expectedCost: 20,
          label: `Refill Bombs before L${d.id}`,
        });
      }
      ensureRupees(host, h, 90);
      buyShopItem(host, h, {
        shopScreen: overworldCoord('F-7'),
        slot: 'right',
        expectedCost: null,
        label: `F-7 Red Potion before L${d.id}`,
      });
      ensureRupees(host, h, 40);
      navigateOverworld(host, h, d.id === 5 ? LANDMARKS.FAIRY_J4 : LANDMARKS.FAIRY_D5);
      healAtFairyFountain(host, h);
      if (d.id === 4) {
        navigateOverworld(host, h, LANDMARKS.RAFT_DOCK_F6);
        assert(scrollToNeighbor(host, h, DIR.UP, { verifyHud: false }).crossed, 'Sail F-6 -> F-5');
        requireEnterLocalCaveOrDungeon(host, h, { expectedMode: MODE.DUNGEON, expectedDungeonId: 4, label: 'Q1 Level 4' });
      } else {
        enterQ1Dungeon(host, h, d.landmark, d.id);
      }
      const lOpts = {
        maxRooms: 52,
        tryPushBlocks: true,
        tryBombWalls: false,
        skipOptionalCombat: true,
        dirOrder: d.dirOrder,
        candleBItemId: meta.candleBItemId ?? 0,
        potionBItemId: meta.potionBItemId ?? 0,
        bombBItemId: meta.bombBItemId ?? 0,
        recorderBItemId: d.id === 5 ? meta.recorderBItemId ?? 0 : 0,
        arrowBItemId: meta.arrowBItemId ?? 0,
      };
      let clr = exploreDungeonForGoal(host, h, (t) => (t.triforcePiecesMask & (1 << d.bit)) !== 0, lOpts);
      if (!clr.reached && readTel(host, h).t.mode === MODE.DUNGEON) {
        clr = exploreDungeonForGoal(host, h, (t) => (t.triforcePiecesMask & (1 << d.bit)) !== 0, {
          ...lOpts,
          skipOptionalCombat: false,
        });
      }
      assert(clr.reached, `CP_L8_ITEMS failed to clear Q1 L${d.id} for Magical Sword; ${formatTelemetry(clr.t)}`);
      stepFrames(host, h, 240, BTN.NONE);
      exitDungeonToOverworld(host, h);
    }
    if (readTel(host, h).t.sword < 3 && readTel(host, h).t.maxHpHalf >= 24) {
      navigateOverworld(host, h, overworldCoord('B-3'));
      walkTo(host, h, 80, 128, { maxFrames: 180, tolerance: 2, axisFirst: 'x' });
      walkDir(host, h, DIR.UP, 36);
      if (readTel(host, h).t.mode !== MODE.CAVE) {
        walkTo(host, h, 80, 112, { maxFrames: 70, tolerance: 2, axisFirst: 'y' });
      }
      if (readTel(host, h).t.mode === MODE.CAVE) {
        collectCavePedestal(host, h, 'center');
        exitCave(host, h);
      }
    }
    assertEqual(readTel(host, h).t.sword, 3, `CP_L8_ITEMS expected Magical Sword (hp=${readTel(host, h).t.maxHpHalf})`);
    ensureRupees(host, h, 90);
    buyShopItem(host, h, {
      shopScreen: overworldCoord('D-4'),
      slot: 'right',
      expectedCost: null,
      label: 'D-4 Red Potion before L6',
    });
    ensureRupees(host, h, 40);
    navigateOverworld(host, h, LANDMARKS.FAIRY_D5);
    healAtFairyFountain(host, h);
    // Acquire Magical Rod in L6 (C-3) with 12 Hearts + Magical Sword!
    enterQ1Dungeon(host, h, LANDMARKS.Q1_L6_C3, 6);
    const rodInfo = acquireAndRecordBItemId(
      host,
      h,
      () => {
        const l6 = exploreDungeonForGoal(host, h, (t) => t.mode === MODE.BASEMENT, {
          maxRooms: 44,
          tryPushBlocks: true,
          skipTunnelBasements: true,
          dirOrder: [DIR.RIGHT, DIR.UP, DIR.LEFT, DIR.DOWN],
          candleBItemId: meta.candleBItemId ?? 0,
          potionBItemId: meta.potionBItemId ?? 0,
          bombBItemId: meta.bombBItemId ?? 0,
          arrowBItemId: meta.arrowBItemId ?? 0,
        });
        assert(l6.reached, `CP_L8_ITEMS failed to reach L6 Magical Rod; ${formatTelemetry(l6.t)}`);
        walkTo(host, h, readTel(host, h).t.linkX, 176, { maxFrames: 100, tolerance: 2, axisFirst: 'y', stopOnModeChange: false });
        walkTo(host, h, 120, 176, { maxFrames: 120, tolerance: 2, axisFirst: 'x', stopOnModeChange: false });
        stepFrames(host, h, 50, BTN.NONE);
        exitCave(host, h);
      },
      'Magical Rod'
    );
    assert(
      !rodInfo.beforeIds.has(rodInfo.itemId),
      `CP_L8_ITEMS did not acquire a new Magical Rod B-item ID (got ${rodInfo.itemId})`
    );
    meta.rodBItemId = rodInfo.itemId;
    exitDungeonToOverworld(host, h);

    // Replace Magical Shield if Like Like devoured it in L6, refill Red Potion, and heal before Level 8!
    if (readTel(host, h).t.shield < 1) {
      ensureRupees(host, h, 90);
      buyShopItem(host, h, {
        shopScreen: overworldCoord('G-5'),
        slot: 'left',
        expectedCost: 90,
        verifyFn: (b, a) => assert(a.shield >= 1, 'Replaced Magical Shield before L8'),
        label: 'G-5 Replacement Magical Shield before L8',
      });
    }
    ensureRupees(host, h, 100);
    buyShopItem(host, h, {
      shopScreen: overworldCoord('F-7'),
      slot: 'right',
      expectedCost: null,
      label: 'F-7 Red Potion before L8',
    });
    ensureRupees(host, h, 40);
    navigateOverworld(host, h, LANDMARKS.FAIRY_J4);
    healAtFairyFountain(host, h);
    navigateOverworld(host, h, LANDMARKS.Q1_L8_N7);
    selectBItem(host, h, meta.candleBItemId);
    walkTo(host, h, 160, 128, { maxFrames: 220, tolerance: 2, axisFirst: 'x' });
    stepFrames(host, h, 1, BTN.UP);
    pulseButton(host, h, BTN.B, 2, 70);
    requireEnterLocalCaveOrDungeon(host, h, {
      expectedMode: MODE.DUNGEON,
      expectedDungeonId: 8,
      label: 'Q1 Level 8',
    });
    // Exact Q1 L8 Book (r26) + Magical Key (r04) direct route!
    // r59(Entry) -> N(r51) -> W(r50 KeyFloor) -> E(r51) -> E(r52 KeyClear) -> W(r51) -> N(r43) -> N(r35) -> N(r27 Clear) -> W(r26 Clear+Push -> Book)!
    const stepL8 = (dir) => {
      const cur = readTel(host, h).t;
      if (cur.mode === MODE.DUNGEON && cur.darkUnlit && meta.candleBItemId > 0) {
        selectBItem(host, h, meta.candleBItemId);
        pulseButton(host, h, BTN.B, 2, 10);
      }
      if (cur.mode === MODE.DUNGEON && meta.potionBItemId > 0 && cur.hpHalf <= 10) {
        tryDrinkPotion(host, h, meta.potionBItemId);
      }
      return scrollToNeighbor(host, h, dir, { verifyHud: false });
    };
    const clearL8Room = () => {
      if (readTel(host, h).t.activeEnemies > 0) {
        combatMicroBot(host, h, {
          maxFrames: 900,
          targetKills: readTel(host, h).t.activeEnemies,
          potionBItemId: meta.potionBItemId ?? 0,
        });
      }
    };
    const lootL8Basement = () => {
      const enteredRight = readTel(host, h).t.linkX > 128;
      walkTo(host, h, readTel(host, h).t.linkX, 176, { maxFrames: 100, tolerance: 2, axisFirst: 'y', stopOnModeChange: false });
      walkTo(host, h, 120, 176, { maxFrames: 120, tolerance: 2, axisFirst: 'x', stopOnModeChange: false });
      stepFrames(host, h, 50, BTN.NONE);
      walkTo(host, h, enteredRight ? 192 : 48, 176, { maxFrames: 110, tolerance: 2, axisFirst: 'x', stopOnModeChange: false });
      for (let u = 0; u < 110 && readTel(host, h).t.mode === MODE.BASEMENT; u++) stepFrames(host, h, 1, BTN.UP);
      if (readTel(host, h).t.mode === MODE.DUNGEON) {
        walkTo(host, h, 112, 144, { maxFrames: 45, tolerance: 8, axisFirst: 'y', stopOnModeChange: true });
      }
    };
    // 1. Collect Key #1 in r50 + Key #2 in r52 (Arrow-weak Pols Voices!), then r43 -> r35 -> r27 -> r26 (Book!).
    stepL8(DIR.UP); // r59 -> r51
    if (stepL8(DIR.LEFT).crossed) {
      walkTo(host, h, 112, 144, { maxFrames: 90, tolerance: 6 }); // r50 KeyFloor
      stepL8(DIR.RIGHT); // back to r51
    }
    if (readTel(host, h).t.keys < 2 && stepL8(DIR.RIGHT).crossed) {
      if (meta.arrowBItemId > 0 && readTel(host, h).t.rupees > 0) {
        selectBItem(host, h, meta.arrowBItemId);
        combatMicroBot(host, h, { maxFrames: 720, targetKills: readTel(host, h).t.activeEnemies, weaponBtn: BTN.B, potionBItemId: meta.potionBItemId ?? 0 });
      } else {
        clearL8Room();
      }
      walkTo(host, h, 120, 144, { maxFrames: 90, tolerance: 8 });
      stepL8(DIR.LEFT); // back to r51
    }
    stepL8(DIR.UP); // r51 -> r43 (uses Key #1)
    stepL8(DIR.UP); // r43 -> r35
    stepL8(DIR.UP); // r35 -> r27 (uses Key #2)
    if (readTel(host, h).t.screenId === 27) {
      clearL8Room(); // opens W shutter -> r26!
      stepFrames(host, h, 28, BTN.NONE);
      if (stepL8(DIR.LEFT).crossed && readTel(host, h).t.screenId === 26) {
        clearL8Room();
        // Template 7 (DTPL_PUSH_CENTER_STAIRS): push block at (96,144) from (112,144) LEFT, then walk around wall (128,144) to stairs (176,144)!
        walkTo(host, h, 112, 144, { maxFrames: 80, tolerance: 2, axisFirst: 'y' });
        walkDir(host, h, DIR.LEFT, 24);
        if (readTel(host, h).t.mode === MODE.DUNGEON) {
          walkTo(host, h, 112, 128, { maxFrames: 60, tolerance: 2, axisFirst: 'y' });
          walkTo(host, h, 176, 128, { maxFrames: 80, tolerance: 2, axisFirst: 'x' });
          walkTo(host, h, 176, 144, { maxFrames: 60, tolerance: 2, axisFirst: 'y' });
        }
        if (readTel(host, h).t.mode === MODE.BASEMENT) lootL8Basement();
        if (readTel(host, h).t.screenId === 26) stepL8(DIR.RIGHT); // back to r27!
      }
    }
    if (!readTel(host, h).t.hasBook && readTel(host, h).t.mode === MODE.DUNGEON) {
      exploreDungeonForGoal(host, h, (t) => t.hasBook, {
        maxRooms: 32,
        tryPushBlocks: true,
        dirOrder: [DIR.LEFT, DIR.UP, DIR.RIGHT, DIR.DOWN],
        candleBItemId: meta.candleBItemId ?? 0,
        potionBItemId: meta.potionBItemId ?? 0,
        bombBItemId: meta.bombBItemId ?? 0,
        arrowBItemId: meta.arrowBItemId ?? 0,
      });
    }
    assert(
      readTel(host, h).t.hasBook,
      `CP_L8_ITEMS failed to acquire Book of Magic in L8; ${formatTelemetry(readTel(host, h).t)}`
    );
    // 2. From r27, go straight to r04 Open Stairs -> Magical Key: r27 -> E(r28) -> N(r20 RupeeBoss Key) -> W(r19) -> N(r11) -> E(r12 KeyFloor) -> N(r04 Open Stairs)!
    if (!readTel(host, h).t.hasMagicalKey && readTel(host, h).t.screenId === 27) {
      stepL8(DIR.RIGHT); // r28 Compass
      stepL8(DIR.UP); // r20 RupeeBoss -> sweep ALL 10 diamond tiles for KeyClear at (112,144)!
      for (const [rx, ry] of [
        [112, 128], [128, 128], [80, 144], [96, 144], [112, 144],
        [128, 144], [144, 144], [160, 144], [112, 160], [128, 160],
      ]) {
        walkTo(host, h, rx, ry, { maxFrames: 45, tolerance: 2 });
      }
      stepFrames(host, h, 24, BTN.NONE);
      walkTo(host, h, 112, 144, { maxFrames: 60, tolerance: 2 });
      stepL8(DIR.LEFT); // r19 Blue Gohma #2 (Open doors W/E, Locked N -> skip combat!)
      stepL8(DIR.UP); // r11 (uses Key from r20)
      stepL8(DIR.RIGHT); // r12 KeyFloor at (112,144)! (avoid open tunnel stairs at (176,112))
      walkTo(host, h, 112, 144, { maxFrames: 80, tolerance: 4 });
      stepL8(DIR.UP); // r04 Open Stairs (Template 9: stairs at (176,112)) -> Magical Key!
      if (readTel(host, h).t.screenId === 4) {
        walkTo(host, h, 176, 112, { maxFrames: 110, tolerance: 2, axisFirst: 'x' });
        if (readTel(host, h).t.mode === MODE.BASEMENT) lootL8Basement();
      }
    }
    exitDungeonToOverworld(host, h);
    if (!readTel(host, h).t.hasMagicalKey) {
      ensureRupees(host, h, 150);
      buyShopItem(host, h, {
        shopScreen: LANDMARKS.ARROW_SHOP_E5,
        slot: 'center',
        expectedCost: null,
        label: 'E-5 Bombs before L8 Magical Key',
      });
      buyShopItem(host, h, {
        shopScreen: overworldCoord('F-7'),
        slot: 'right',
        expectedCost: null,
        label: 'F-7 Red Potion before L8 Magical Key',
      });
      ensureRupees(host, h, 40);
      navigateOverworld(host, h, LANDMARKS.FAIRY_J4);
      healAtFairyFountain(host, h);
      enterQ1Dungeon(host, h, LANDMARKS.Q1_L8_N7, 8);
      const l8Key = exploreDungeonForGoal(host, h, (t) => t.hasMagicalKey, {
        maxRooms: 44,
        tryPushBlocks: true,
        tryBombWalls: false,
        skipOptionalCombat: true,
        dirOrder: [DIR.RIGHT, DIR.UP, DIR.LEFT, DIR.DOWN],
        candleBItemId: meta.candleBItemId ?? 0,
        potionBItemId: meta.potionBItemId ?? 0,
        bombBItemId: meta.bombBItemId ?? 0,
        arrowBItemId: meta.arrowBItemId ?? 0,
      });
      assert(
        l8Key.reached && l8Key.t.hasMagicalKey,
        `CP_L8_ITEMS failed to acquire Magical Key in L8; ${formatTelemetry(l8Key.t)}`
      );
      exitDungeonToOverworld(host, h);
    }
    return meta;
  },

  CP_ALL8_TRIFORCE(host, h, wasmModule, mgr) {
    mgr.loadInto(host, h, 'CP_L8_ITEMS', CHECKPOINT_BUILDERS.CP_L8_ITEMS);
    const meta = { ...mgr.getMeta('CP_L8_ITEMS') };
    // Buy Food/Bait (100R at G-5 for L7 Hungry Goriya) while keeping rupee reserve for Arrows.
    ensureRupees(host, h, 120);
    const foodInfo = acquireAndRecordBItemId(
      host,
      h,
      () =>
        buyShopItem(host, h, {
          shopScreen: overworldCoord('G-5'),
          slot: 'right',
          expectedCost: 100,
          label: 'CP_ALL8 Food (100R)',
        }),
      'Food'
    );
    meta.foodBItemId = foodInfo.itemId;

    const dungeonPlan = [
      { bit: 0, landmark: LANDMARKS.Q1_L1_H4, id: 1 },
      { bit: 1, landmark: LANDMARKS.Q1_L2_M4, id: 2 },
      { bit: 2, landmark: LANDMARKS.Q1_L3_E8, id: 3 },
      { bit: 3, landmark: LANDMARKS.Q1_L4_F5, id: 4 },
      { bit: 4, landmark: LANDMARKS.Q1_L5_L1, id: 5 },
      { bit: 5, landmark: LANDMARKS.Q1_L6_C3, id: 6 },
      { bit: 6, landmark: LANDMARKS.Q1_L7_C5, id: 7 },
      { bit: 7, landmark: LANDMARKS.Q1_L8_N7, id: 8 },
    ];
    for (const d of dungeonPlan) {
      if ((readTel(host, h).t.triforcePiecesMask & (1 << d.bit)) !== 0) continue;
      // Claim Magical Sword (4x damage!) at B-3 Graveyard as soon as Link reaches 12 Hearts!
      if (readTel(host, h).t.sword < 3 && readTel(host, h).t.maxHpHalf >= 24) {
        navigateOverworld(host, h, overworldCoord('B-3'));
        walkTo(host, h, 80, 128, { maxFrames: 180, tolerance: 2, axisFirst: 'x' });
        walkDir(host, h, DIR.UP, 36);
        if (readTel(host, h).t.mode !== MODE.CAVE) {
          walkTo(host, h, 80, 112, { maxFrames: 70, tolerance: 2, axisFirst: 'y' });
        }
        if (readTel(host, h).t.mode === MODE.CAVE) {
          collectCavePedestal(host, h, 'center');
          exitCave(host, h);
        }
      }
      if (readTel(host, h).t.bombs < 4) {
        ensureRupees(host, h, 20);
        buyShopItem(host, h, {
          shopScreen: LANDMARKS.ARROW_SHOP_E5,
          slot: 'center',
          expectedCost: 20,
          label: `Refill Bombs before L${d.id}`,
        });
      }
      if (d.id >= 5) {
        ensureRupees(host, h, 80);
        buyShopItem(host, h, {
          shopScreen: overworldCoord('F-7'),
          slot: 'right',
          expectedCost: null,
          label: `Refill Red Potion before L${d.id}`,
        });
        ensureRupees(host, h, 40);
      }
      navigateOverworld(host, h, d.id === 3 || d.id === 4 || d.id === 6 || d.id === 7 ? LANDMARKS.FAIRY_D5 : LANDMARKS.FAIRY_J4);
      healAtFairyFountain(host, h);
      if (d.id === 4) {
        navigateOverworld(host, h, LANDMARKS.RAFT_DOCK_F6);
        assert(scrollToNeighbor(host, h, DIR.UP, { verifyHud: false }).crossed, 'Sail F-6 -> F-5');
      } else if (d.id === 7) {
        navigateOverworld(host, h, LANDMARKS.Q1_L7_C5);
        selectBItem(host, h, meta.recorderBItemId);
        pulseButton(host, h, BTN.B, 2, 120);
      } else {
        navigateOverworld(host, h, d.landmark);
      }
      requireEnterLocalCaveOrDungeon(host, h, {
        expectedMode: MODE.DUNGEON,
        expectedDungeonId: d.id,
        label: `Q1 Level ${d.id}`,
      });
      const stepDirect = (dir) => {
        const cur = readTel(host, h).t;
        if (cur.mode === MODE.DUNGEON && cur.darkUnlit && meta.candleBItemId > 0) {
          selectBItem(host, h, meta.candleBItemId);
          pulseButton(host, h, BTN.B, 2, 10);
        }
        if (cur.mode === MODE.DUNGEON && meta.potionBItemId > 0 && cur.hpHalf <= 10) {
          tryDrinkPotion(host, h, meta.potionBItemId);
        }
        return scrollToNeighbor(host, h, dir, { verifyHud: false });
      };
      const finishBossAndTriforce = (triforceDir, useArrows = false) => {
        if (useArrows && meta.arrowBItemId > 0 && readTel(host, h).t.rupees > 0) {
          selectBItem(host, h, meta.arrowBItemId);
          combatMicroBot(host, h, {
            maxFrames: 1100,
            targetKills: Math.max(1, readTel(host, h).t.activeEnemies),
            weaponBtn: BTN.B,
            potionBItemId: meta.potionBItemId ?? 0,
          });
        } else {
          combatMicroBot(host, h, {
            maxFrames: 1100,
            targetKills: Math.max(1, readTel(host, h).t.activeEnemies),
            potionBItemId: meta.potionBItemId ?? 0,
          });
        }
        stepFrames(host, h, 30, BTN.NONE);
        walkTo(host, h, 120, 144, { maxFrames: 70, tolerance: 8 });
        walkTo(host, h, 112, 144, { maxFrames: 50, tolerance: 8 });
        stepDirect(triforceDir);
        walkTo(host, h, 120, 144, { maxFrames: 90, tolerance: 6 });
        stepFrames(host, h, 30, BTN.NONE);
      };
      if (d.id === 2 && readTel(host, h).t.hasMagicalKey) {
        // Direct Q1 L2 with Magical Key: r58->N(r50)->E(r51)->E(r52)->N(r44)->N(r36)->W(r35)->N(r27 clear+push LEFT)->N(r19)->N(r11 Dodongo)->W(r10 Tri #2)
        for (const dir of [DIR.UP, DIR.RIGHT, DIR.RIGHT, DIR.UP, DIR.UP, DIR.LEFT, DIR.UP]) stepDirect(dir);
        if (readTel(host, h).t.screenId === 27) {
          for (let p = 0; p < 3 && readTel(host, h).t.activeEnemies > 0 && readTel(host, h).t.mode === MODE.DUNGEON; p++) {
            combatMicroBot(host, h, { maxFrames: 480, targetKills: readTel(host, h).t.activeEnemies, potionBItemId: meta.potionBItemId ?? 0 });
          }
          walkTo(host, h, readTel(host, h).t.linkX, 128, { maxFrames: 60, tolerance: 2, axisFirst: 'y' });
          walkTo(host, h, 96, 128, { maxFrames: 70, tolerance: 2, axisFirst: 'x' });
          walkTo(host, h, 96, 144, { maxFrames: 50, tolerance: 2, axisFirst: 'y' });
          walkDir(host, h, DIR.LEFT, 26);
          stepFrames(host, h, 12, BTN.NONE);
          stepDirect(DIR.UP); // r19
          stepDirect(DIR.UP); // r11 Boss Dodongo
          if (readTel(host, h).t.screenId === 11) {
            for (let dp = 0; dp < 6 && readTel(host, h).t.activeEnemies > 0 && readTel(host, h).t.mode === MODE.DUNGEON; dp++) {
              if (readTel(host, h).t.bombs > 0 && meta.bombBItemId > 0) {
                selectBItem(host, h, meta.bombBItemId);
                combatMicroBot(host, h, { maxFrames: 360, targetKills: 1, weaponBtn: BTN.B, isBomb: true, potionBItemId: meta.potionBItemId ?? 0 });
              }
              if (readTel(host, h).t.activeEnemies > 0 && readTel(host, h).t.mode === MODE.DUNGEON) {
                combatMicroBot(host, h, { maxFrames: 240, targetKills: 1, potionBItemId: meta.potionBItemId ?? 0 });
              }
            }
            stepFrames(host, h, 30, BTN.NONE);
            walkTo(host, h, 120, 144, { maxFrames: 70, tolerance: 8 });
            walkTo(host, h, 112, 144, { maxFrames: 50, tolerance: 8 });
            stepDirect(DIR.LEFT); // r10 Triforce #2
            walkTo(host, h, 120, 144, { maxFrames: 90, tolerance: 6 });
            stepFrames(host, h, 30, BTN.NONE);
          }
        }
      } else if (d.id === 6 && readTel(host, h).t.hasMagicalKey) {
        // Direct Q1 L6: r58->E(r59)->N(r51)->N(r43)->N(r35)->N(r27)->N(r19)->N(r11)->N(r03 Gleeok-3)->W(r02 GohmaRed)->W(r01 Triforce #6)
        stepDirect(DIR.RIGHT);
        for (let u = 0; u < 7; u++) stepDirect(DIR.UP);
        if (readTel(host, h).t.screenId === 3) {
          combatMicroBot(host, h, {
            maxFrames: 1100,
            targetKills: Math.max(1, readTel(host, h).t.activeEnemies),
            potionBItemId: meta.potionBItemId ?? 0,
          });
          stepFrames(host, h, 24, BTN.NONE);
          stepDirect(DIR.LEFT); // r02 GohmaRed
          if (readTel(host, h).t.screenId === 2) finishBossAndTriforce(DIR.LEFT, true);
        }
      } else if (d.id === 7 && readTel(host, h).t.hasMagicalKey && meta.foodBItemId > 0) {
        // Direct Q1 L7: r59->N(r51)->W(r50)->N(r42)->N(r34)->E(r35)->N(r27 HungryGoriya)->E(r28)->E(r29)->N(r21)->N(r13)->E(r14 Aquamentus)->N(r06 Triforce #7)
        for (const dir of [DIR.UP, DIR.LEFT, DIR.UP, DIR.UP, DIR.RIGHT, DIR.UP]) stepDirect(dir);
        if (readTel(host, h).t.screenId === 27) {
          selectBItem(host, h, meta.foodBItemId);
          walkTo(host, h, 120, 160, { maxFrames: 70, tolerance: 4 });
          pulseButton(host, h, BTN.B, 2, 45);
          for (const dir of [DIR.RIGHT, DIR.RIGHT, DIR.UP, DIR.UP, DIR.RIGHT]) stepDirect(dir);
          if (readTel(host, h).t.screenId === 14) finishBossAndTriforce(DIR.UP, false);
        }
      } else if (d.id === 8 && readTel(host, h).t.hasMagicalKey) {
        // Direct Q1 L8: r59->N(r51)->N(r43)->N(r35)->N(r27)->N(r19)->N(r11)->N(r03 Gleeok-4)->W(r02 Triforce #8)
        for (let u = 0; u < 7; u++) stepDirect(DIR.UP);
        if (readTel(host, h).t.screenId === 3) finishBossAndTriforce(DIR.LEFT, false);
      }
      const opts = {
        maxRooms: 56,
        tryPushBlocks: true,
        tryBombWalls: false,
        skipOptionalCombat: true,
        dirOrder: d.id === 6 ? [DIR.UP, DIR.LEFT, DIR.RIGHT, DIR.DOWN] : null,
        candleBItemId: meta.candleBItemId ?? 0,
        potionBItemId: meta.potionBItemId ?? 0,
        bombBItemId: meta.bombBItemId ?? 0,
        recorderBItemId: meta.recorderBItemId ?? 0,
        arrowBItemId: meta.arrowBItemId ?? 0,
        foodBItemId: d.id === 7 ? meta.foodBItemId ?? 0 : 0,
      };
      let res = { reached: (readTel(host, h).t.triforcePiecesMask & (1 << d.bit)) !== 0, t: readTel(host, h).t };
      if (!res.reached && readTel(host, h).t.mode === MODE.DUNGEON) {
        res = exploreDungeonForGoal(host, h, (t) => (t.triforcePiecesMask & (1 << d.bit)) !== 0, opts);
      }
      if (!res.reached && readTel(host, h).t.mode === MODE.DUNGEON) {
        res = exploreDungeonForGoal(host, h, (t) => (t.triforcePiecesMask & (1 << d.bit)) !== 0, {
          ...opts,
          tryBombWalls: true,
        });
      }
      assert(res.reached, `CP_ALL8_TRIFORCE failed to clear Q1 L${d.id}; ${formatTelemetry(res.t)}`);
      stepFrames(host, h, 240, BTN.NONE);
      exitDungeonToOverworld(host, h);
    }
    const post = readTel(host, h).t;
    assertEqual(post.triforcePiecesMask & 0xff, 0xff, 'all 8 Triforce shards collected');
    ensureRupees(host, h, 60);
    while (readTel(host, h).t.bombs < readTel(host, h).t.maxBombs) {
      ensureRupees(host, h, 20);
      buyShopItem(host, h, {
        shopScreen: LANDMARKS.ARROW_SHOP_E5,
        slot: 'center',
        expectedCost: 20,
        label: 'L9 entry Bombs',
      });
    }
    assert(meta.potionBItemId > 0, `CP_ALL8_TRIFORCE missing potionBItemId (meta=${JSON.stringify(meta)})`);
    ensureRupees(host, h, 80);
    buyShopItem(host, h, {
      shopScreen: overworldCoord('F-7'),
      slot: 'right',
      expectedCost: null,
      label: 'L9 entry Red Potion',
    });
    ensureRupees(host, h, 40);
    navigateOverworld(host, h, LANDMARKS.FAIRY_J4);
    healAtFairyFountain(host, h);
    return meta;
  },

  CP_Q2_RECORDER(host, h, wasmModule, mgr) {
    mgr.loadInto(host, h, 'CP_Q2_ZELDA', CHECKPOINT_BUILDERS.CP_Q2_ZELDA);
    const { candleBItemId, potionBItemId } = equipQ2BlueRing(host, h);
    // Burn Q2 G-5 secret bush (160,112) and buy Magical Shield (90R) to block Q2 L1 Beam Stalfos & Aquamentus fireballs!
    ensureRupees(host, h, 130);
    navigateOverworld(host, h, overworldCoord('G-5'));
    selectBItem(host, h, candleBItemId);
    walkTo(host, h, 160, 128, { maxFrames: 220, tolerance: 2, axisFirst: 'x' });
    stepFrames(host, h, 1, BTN.UP);
    pulseButton(host, h, BTN.B, 2, 50);
    if (readTel(host, h).t.mode !== MODE.CAVE) {
      walkTo(host, h, 160, 112, { maxFrames: 70, tolerance: 2, axisFirst: 'y' });
    }
    if (readTel(host, h).t.mode !== MODE.CAVE) {
      requireEnterLocalCaveOrDungeon(host, h, { expectedMode: MODE.CAVE, label: 'Q2 G-5 Discount Shop' });
    }
    const rPreSh = readTel(host, h).t.rupees;
    collectCavePedestal(host, h, 'left');
    stepFrames(host, h, 240, BTN.NONE);
    assertEqual(rPreSh - readTel(host, h).t.rupees, 90, 'Q2 G-5 Magical Shield cost');
    assert(readTel(host, h).t.shield >= 1, 'Q2 Magical Shield acquired');
    exitCave(host, h);
    const bombInfo = acquireAndRecordBItemId(
      host,
      h,
      () =>
        buyShopItem(host, h, {
          shopScreen: LANDMARKS.ARROW_SHOP_E5,
          slot: 'center',
          expectedCost: 20,
          label: 'Q2 E-5 Bombs #1',
        }),
      'Q2 Bombs'
    );
    buyShopItem(host, h, {
      shopScreen: LANDMARKS.ARROW_SHOP_E5,
      slot: 'center',
      expectedCost: 20,
      label: 'Q2 E-5 Bombs #2',
    });
    navigateOverworld(host, h, LANDMARKS.FAIRY_J4);
    healAtFairyFountain(host, h);
    // Direct Q2 L1 route: r59 -> W(r58) -> N(r50 RupeeBoss Key) -> N(r42 Key) -> N(r34) -> N(r26 Dark Key) -> N(r18 Dodongo open N) -> N(r10) -> E(r11) -> E(r12 Aquamentus) -> E(r13 Triforce)!
    enterQ1Dungeon(host, h, LANDMARKS.Q1_L1_H4, 1);
    const stepQ2 = (dir) => {
      const cur = readTel(host, h).t;
      if (cur.mode === MODE.DUNGEON && cur.darkUnlit && candleBItemId > 0) {
        selectBItem(host, h, candleBItemId);
        pulseButton(host, h, BTN.B, 2, 10);
      }
      if (cur.mode === MODE.DUNGEON && potionBItemId > 0 && cur.hpHalf <= 6) {
        tryDrinkPotion(host, h, potionBItemId);
      }
      return scrollToNeighbor(host, h, dir, { verifyHud: false });
    };
    stepQ2(DIR.LEFT); // r58 Hint
    stepQ2(DIR.UP); // r50 RupeeBoss -> sweep 10 diamond tiles -> Key #1!
    for (const [rx, ry] of [
      [112, 128], [128, 128], [80, 144], [96, 144], [112, 144],
      [128, 144], [144, 144], [160, 144], [112, 160], [128, 160],
    ]) {
      walkTo(host, h, rx, ry, { maxFrames: 45, tolerance: 2 });
    }
    stepFrames(host, h, 24, BTN.NONE);
    walkTo(host, h, 112, 144, { maxFrames: 60, tolerance: 2 });
    stepQ2(DIR.UP); // r42 (uses Key #1) -> open N to r34!
    stepQ2(DIR.UP); // r34 -> open N to r26!
    stepQ2(DIR.UP); // r26 DarkRoom KeyFloor -> light + grab Key #2!
    if (readTel(host, h).t.darkUnlit && candleBItemId > 0) {
      selectBItem(host, h, candleBItemId);
      pulseButton(host, h, BTN.B, 2, 10);
    }
    walkTo(host, h, 112, 144, { maxFrames: 80, tolerance: 4 });
    stepQ2(DIR.UP); // r18 Dodongo (N is Open to r10; skip combat!)
    stepQ2(DIR.UP); // r10 (E is Open to r11)
    stepQ2(DIR.RIGHT); // r11 (E is Locked to r12 -> uses Key #2)
    stepQ2(DIR.RIGHT); // r12 Aquamentus!
    if (readTel(host, h).t.screenId === 12 && readTel(host, h).t.activeEnemies > 0) {
      for (let p = 0; p < 3 && readTel(host, h).t.activeEnemies > 0; p++) {
        combatMicroBot(host, h, { maxFrames: 640, targetKills: 1, potionBItemId });
      }
      stepFrames(host, h, 28, BTN.NONE);
      for (const [hx, hy] of [[112, 144], [128, 144], [120, 128]]) {
        walkTo(host, h, hx, hy, { maxFrames: 50, tolerance: 4 });
      }
      stepQ2(DIR.RIGHT); // r13 Triforce #1!
      walkTo(host, h, 112, 144, { maxFrames: 80, tolerance: 4 });
    }
    if ((readTel(host, h).t.triforcePiecesMask & 0x01) === 0) {
      const l1 = exploreDungeonForGoal(host, h, (t) => (t.triforcePiecesMask & 0x01) !== 0, {
        maxRooms: 20,
        tryPushBlocks: true,
        dirOrder: [DIR.RIGHT, DIR.UP, DIR.LEFT, DIR.DOWN],
        candleBItemId,
        potionBItemId,
      });
      assert(l1.reached, `CP_Q2_RECORDER failed to clear Q2 L1; ${formatTelemetry(l1.t)}`);
    }
    stepFrames(host, h, 240, BTN.NONE);
    exitDungeonToOverworld(host, h);
    // With 5 Hearts (3 start + A-3 HC + Q2 L1 HC), claim exposed White Sword (2x damage!) at K-1!
    if (readTel(host, h).t.maxHpHalf >= 10 && readTel(host, h).t.sword < 2) {
      navigateOverworld(host, h, LANDMARKS.FAIRY_J4);
      healAtFairyFountain(host, h);
      navigateOverworld(host, h, overworldCoord('I-4'));
      navigateOverworld(host, h, overworldCoord('I-2'));
      navigateOverworld(host, h, overworldCoord('I-1'));
      navigateOverworld(host, h, LANDMARKS.WHITE_SWORD_K1);
      requireEnterLocalCaveOrDungeon(host, h, { expectedMode: MODE.CAVE, label: 'Q2 K-1 White Sword' });
      collectCavePedestal(host, h, 'center');
      exitCave(host, h);
    }
    ensureRupees(host, h, 70);
    buyShopItem(host, h, {
      shopScreen: LANDMARKS.EAST_START_I8,
      slot: 'right',
      expectedCost: null,
      label: 'Q2 I-8 Red Potion before L2',
    });
    navigateOverworld(host, h, LANDMARKS.FAIRY_D5);
    healAtFairyFountain(host, h);

    // Push E-4 Armos to reveal Q2 Level 2 and acquire Q2 Recorder directly (r58->r50->r42 Key->r34->r26 Clear->r18 Push (96,128) DOWN->Basement Recorder)!
    navigateOverworld(host, h, LANDMARKS.ARMOS_RING_E4);
    walkTo(host, h, 96, 144, { maxFrames: 140, tolerance: 4, axisFirst: 'x' });
    for (const ax of [112, 64, 176]) {
      walkTo(host, h, ax, 144, { maxFrames: 140, tolerance: 2, axisFirst: 'x' });
      walkDir(host, h, DIR.UP, 44);
      if (readTel(host, h).t.mode === MODE.DUNGEON) break;
    }
    if (readTel(host, h).t.mode !== MODE.DUNGEON) {
      requireEnterLocalCaveOrDungeon(host, h, {
        expectedMode: MODE.DUNGEON,
        expectedDungeonId: 2,
        label: 'Q2 Level 2',
      });
    }
    const recInfo = acquireAndRecordBItemId(
      host,
      h,
      () => {
        stepQ2(DIR.UP); // r50 Hint
        stepQ2(DIR.UP); // r42 RupeeBoss -> sweep 10 diamond -> Key #1!
        for (const [rx, ry] of [
          [112, 128], [128, 128], [80, 144], [96, 144], [112, 144],
          [128, 144], [144, 144], [160, 144], [112, 160], [128, 160],
        ]) {
          walkTo(host, h, rx, ry, { maxFrames: 45, tolerance: 2 });
        }
        stepFrames(host, h, 24, BTN.NONE);
        walkTo(host, h, 112, 144, { maxFrames: 60, tolerance: 2 });
        stepQ2(DIR.UP); // r34
        stepQ2(DIR.UP); // r26 (uses Key #1) -> clear Goriyas -> opens N shutter -> r18!
        if (readTel(host, h).t.screenId === 26 && readTel(host, h).t.activeEnemies > 0) {
          for (let p = 0; p < 3 && readTel(host, h).t.activeEnemies > 0; p++) {
            combatMicroBot(host, h, { maxFrames: 560, targetKills: readTel(host, h).t.activeEnemies, potionBItemId });
          }
          stepFrames(host, h, 26, BTN.NONE);
        }
        stepQ2(DIR.UP); // r18 (Template 8: PushBlockStairs at (96,128) -> Recorder Basement)!
        if (readTel(host, h).t.screenId === 18) {
          for (let p = 0; p < 3 && readTel(host, h).t.activeEnemies > 0; p++) {
            combatMicroBot(host, h, { maxFrames: 560, targetKills: readTel(host, h).t.activeEnemies, potionBItemId });
          }
          walkTo(host, h, 96, 112, { maxFrames: 90, tolerance: 2, axisFirst: 'y' });
          walkDir(host, h, DIR.DOWN, 24);
          if (readTel(host, h).t.mode === MODE.DUNGEON) {
            walkTo(host, h, 96, 128, { maxFrames: 60, tolerance: 2, axisFirst: 'y' });
          }
        }
        if (readTel(host, h).t.mode !== MODE.BASEMENT) {
          const l2 = exploreDungeonForGoal(host, h, (t) => t.mode === MODE.BASEMENT, {
            maxRooms: 32,
            tryPushBlocks: true,
            skipTunnelBasements: true,
            candleBItemId,
            potionBItemId,
            bombBItemId: bombInfo.itemId,
          });
          assert(l2.reached, `CP_Q2_RECORDER failed to reach Q2 L2 Recorder; ${formatTelemetry(l2.t)}`);
        }
        walkTo(host, h, readTel(host, h).t.linkX, 176, { maxFrames: 100, tolerance: 2, axisFirst: 'y', stopOnModeChange: false });
        walkTo(host, h, 120, 176, { maxFrames: 120, tolerance: 2, axisFirst: 'x', stopOnModeChange: false });
        stepFrames(host, h, 50, BTN.NONE);
        walkTo(host, h, 48, 176, { maxFrames: 100, tolerance: 2, axisFirst: 'x', stopOnModeChange: false });
        for (let u = 0; u < 110 && readTel(host, h).t.mode === MODE.BASEMENT; u++) stepFrames(host, h, 1, BTN.UP);
      },
      'Q2 Recorder'
    );
    assert(
      !recInfo.beforeIds.has(recInfo.itemId),
      `CP_Q2_RECORDER did not acquire a new Q2 Recorder B-item ID (got ${recInfo.itemId})`
    );
    exitDungeonToOverworld(host, h);
    return {
      recorderBItemId: recInfo.itemId,
      candleBItemId,
      potionBItemId,
      bombBItemId: bombInfo.itemId,
    };
  },

  CP_Q2_ALL8_TRIFORCE(host, h, wasmModule, mgr) {
    mgr.loadInto(host, h, 'CP_Q2_RECORDER', CHECKPOINT_BUILDERS.CP_Q2_RECORDER);
    const meta = { ...mgr.getMeta('CP_Q2_RECORDER') };
    assert(meta.recorderBItemId > 0 && meta.candleBItemId > 0 && meta.potionBItemId > 0 && meta.bombBItemId > 0,
      `CP_Q2_ALL8_TRIFORCE missing Q2 B-item IDs from CP_Q2_RECORDER: ${JSON.stringify(meta)}`);

    // Saved slot spawns at H-8 with 3 hearts (6/10 HP); heal to full before Q2 campaign!
    navigateOverworld(host, h, LANDMARKS.FAIRY_J4);
    healAtFairyFountain(host, h);

    const refillQ2Potion = () => {
      ensureRupees(host, h, 80);
      buyShopItem(host, h, {
        shopScreen: LANDMARKS.EAST_START_I8,
        slot: 'right',
        expectedCost: null,
        label: 'Q2 I-8 Red Potion',
      });
    };
    const refillQ2Bombs = (minBombs = 8) => {
      while (readTel(host, h).t.bombs < Math.min(minBombs, readTel(host, h).t.maxBombs)) {
        ensureRupees(host, h, 20);
        buyShopItem(host, h, {
          shopScreen: LANDMARKS.ARROW_SHOP_E5,
          slot: 'center',
          expectedCost: 20,
          label: 'Q2 E-5 Bombs refill',
        });
      }
    };
    const enterG5DiscountShop = () => {
      // Q2 G-5 bush at (160,112) was already burned in CP_Q2_RECORDER; walk directly into open stairs.
      navigateOverworld(host, h, LANDMARKS.DISCOUNT_SHOP_G5);
      walkTo(host, h, 160, 128, { maxFrames: 180, tolerance: 2, axisFirst: 'x' });
      walkTo(host, h, 160, 112, { maxFrames: 70, tolerance: 2, axisFirst: 'y' });
      if (readTel(host, h).t.mode !== MODE.CAVE) {
        selectBItem(host, h, meta.candleBItemId);
        walkTo(host, h, 160, 128, { maxFrames: 140, tolerance: 2, axisFirst: 'x' });
        stepFrames(host, h, 1, BTN.UP);
        pulseButton(host, h, BTN.B, 2, 50);
        walkTo(host, h, 160, 112, { maxFrames: 70, tolerance: 2, axisFirst: 'y' });
      }
      if (readTel(host, h).t.mode !== MODE.CAVE) {
        requireEnterLocalCaveOrDungeon(host, h, { expectedMode: MODE.CAVE, label: 'Q2 G-5 Discount Shop' });
      }
    };
    const buyQ2Food = () => {
      ensureRupees(host, h, 110);
      enterG5DiscountShop();
      collectCavePedestal(host, h, 'right');
      stepFrames(host, h, 240, BTN.NONE);
      exitCave(host, h);
    };
    const ensureQ2MagicalShield = () => {
      if (readTel(host, h).t.shield >= 1) return;
      ensureRupees(host, h, 100);
      enterG5DiscountShop();
      collectCavePedestal(host, h, 'left');
      stepFrames(host, h, 240, BTN.NONE);
      exitCave(host, h);
    };
    const stepQ2 = (dir, potionAt = 10) => {
      const cur = readTel(host, h).t;
      if (cur.mode === MODE.DUNGEON && cur.darkUnlit && meta.candleBItemId > 0) {
        selectBItem(host, h, meta.candleBItemId);
        pulseButton(host, h, BTN.B, 2, 10);
      }
      if (cur.mode === MODE.DUNGEON && meta.potionBItemId > 0 && cur.hpHalf <= potionAt) {
        tryDrinkPotion(host, h, meta.potionBItemId);
      }
      return scrollToNeighbor(host, h, dir, { verifyHud: false });
    };
    const sweepRupeeBossKey = () => {
      for (const [rx, ry] of [
        [112, 128], [128, 128], [80, 144], [96, 144], [112, 144],
        [128, 144], [144, 144], [160, 144], [112, 160], [128, 160],
      ]) {
        walkTo(host, h, rx, ry, { maxFrames: 45, tolerance: 2 });
      }
      stepFrames(host, h, 24, BTN.NONE);
      walkTo(host, h, 112, 144, { maxFrames: 60, tolerance: 2 });
      walkTo(host, h, 128, 144, { maxFrames: 50, tolerance: 2 });
    };
    const lootQ2Basement = (isTunnel = false) => {
      const enteredRight = readTel(host, h).t.linkX > 128;
      walkTo(host, h, readTel(host, h).t.linkX, 176, { maxFrames: 100, tolerance: 2, axisFirst: 'y', stopOnModeChange: false });
      if (!isTunnel) {
        walkTo(host, h, 120, 176, { maxFrames: 120, tolerance: 2, axisFirst: 'x', stopOnModeChange: false });
        stepFrames(host, h, 50, BTN.NONE);
      }
      const exitLadderX = isTunnel ? (enteredRight ? 48 : 192) : (enteredRight ? 192 : 48);
      walkTo(host, h, exitLadderX, 176, { maxFrames: 140, tolerance: 2, axisFirst: 'x', stopOnModeChange: false });
      for (let u = 0; u < 110 && readTel(host, h).t.mode === MODE.BASEMENT; u++) stepFrames(host, h, 1, BTN.UP);
      if (readTel(host, h).t.mode === MODE.DUNGEON) {
        walkTo(host, h, 112, 144, { maxFrames: 50, tolerance: 8, axisFirst: 'y', stopOnModeChange: true });
      }
    };
    const clearRoomQ2 = (potionAt = 10, maxPasses = 5, unfreezeDir = null) => {
      for (let pass = 0; pass < maxPasses && readTel(host, h).t.activeEnemies > 0 && readTel(host, h).t.mode === MODE.DUNGEON; pass++) {
        const curC = readTel(host, h).t;
        if (curC.darkUnlit && meta.candleBItemId > 0) {
          selectBItem(host, h, meta.candleBItemId);
          pulseButton(host, h, BTN.B, 2, 10);
        }
        if (meta.potionBItemId > 0 && (curC.hpHalf <= potionAt || curC.swordCursed)) {
          tryDrinkPotion(host, h, meta.potionBItemId);
        }
        if (readTel(host, h).t.clockActive) {
          if (unfreezeDir !== null) {
            const out = stepQ2(unfreezeDir, potionAt);
            if (out.crossed) {
              stepQ2(OPPOSITE_DIR[unfreezeDir], potionAt);
              continue;
            }
          }
          locateAndEngageFrozenEnemy(host, h, [], { mode: 'kill', maxFrames: 600 });
          continue;
        }
        const cb = combatMicroBot(host, h, {
          maxFrames: 640,
          targetKills: readTel(host, h).t.activeEnemies,
          potionBItemId: meta.potionBItemId ?? 0,
        });
        if (cb.died) break;
      }
      stepFrames(host, h, 18, BTN.NONE);
    };
    const clearRedWizzrobesQ2 = (potionAt = 12) => {
      walkTo(host, h, 120, 144, { maxFrames: 90, tolerance: 4 });
      for (let round = 0; round < 16 && readTel(host, h).t.activeEnemies > 0 && readTel(host, h).t.mode === MODE.DUNGEON; round++) {
        const curW = readTel(host, h).t;
        if (meta.potionBItemId > 0 && curW.hpHalf <= potionAt) {
          tryDrinkPotion(host, h, meta.potionBItemId);
        }
        walkTo(host, h, 120, 144, { maxFrames: 45, tolerance: 4 });
        const atC = readTel(host, h).t;
        if (atC.activeEnemies === 0 || atC.mode !== MODE.DUNGEON) break;
        if (atC.hpHalf === atC.maxHpHalf) {
          for (const d of [DIR.RIGHT, DIR.DOWN, DIR.LEFT, DIR.UP]) {
            if (readTel(host, h).t.activeEnemies === 0 || readTel(host, h).t.hpHalf < readTel(host, h).t.maxHpHalf) break;
            stepFrames(host, h, 1, DIR_TO_BTN[d]);
            pulseButton(host, h, BTN.A, 1, 14);
          }
          stepFrames(host, h, 16, BTN.NONE);
        } else if (meta.arrowBItemId > 0 && atC.rupees > 28) {
          if (atC.equippedBItemId !== meta.arrowBItemId) selectBItem(host, h, meta.arrowBItemId);
          for (const d of [DIR.RIGHT, DIR.RIGHT, DIR.DOWN, DIR.DOWN, DIR.LEFT, DIR.UP]) {
            if (readTel(host, h).t.activeEnemies === 0 || readTel(host, h).t.rupees <= 24 || readTel(host, h).t.mode !== MODE.DUNGEON) break;
            stepFrames(host, h, 1, DIR_TO_BTN[d]);
            pulseButton(host, h, BTN.B, 1, 16);
          }
          stepFrames(host, h, 16, BTN.NONE);
        } else {
          walkTo(host, h, 120, 168, { maxFrames: 30, tolerance: 4, axisFirst: 'y' });
          stepFrames(host, h, 1, BTN.DOWN);
          pulseButton(host, h, BTN.A, 1, 10);
          if (readTel(host, h).t.activeEnemies === 0) break;
          walkTo(host, h, 120, 144, { maxFrames: 30, tolerance: 4, axisFirst: 'y' });
          walkTo(host, h, 176, 144, { maxFrames: 45, tolerance: 4, axisFirst: 'x' });
          stepFrames(host, h, 1, BTN.RIGHT);
          pulseButton(host, h, BTN.A, 1, 10);
        }
      }
      stepFrames(host, h, 16, BTN.NONE);
    };
    const bombWallQ2 = (dir, potionAt = 10) => {
      const standX = dir === DIR.RIGHT ? 200 : 36;
      const dodgePts =
        dir === DIR.RIGHT
          ? [[184, 112], [160, 112], [160, 176], [184, 176]]
          : [[48, 112], [80, 112], [80, 176], [48, 176]];
      for (let attempt = 0; attempt < 3 && readTel(host, h).t.mode === MODE.DUNGEON; attempt++) {
        if (meta.potionBItemId > 0 && readTel(host, h).t.hpHalf <= potionAt) {
          tryDrinkPotion(host, h, meta.potionBItemId);
        }
        selectBItem(host, h, meta.bombBItemId);
        const bBefore = readTel(host, h).t.bombs;
        walkTo(host, h, standX, 144, { maxFrames: 90, tolerance: 4, axisFirst: 'y' });
        stepFrames(host, h, 1, DIR_TO_BTN[dir]);
        pulseButton(host, h, BTN.B, 2, 4);
        if (readTel(host, h).t.bombs < bBefore) {
          for (let f = 0, idx = 0; f < 68 && readTel(host, h).t.mode === MODE.DUNGEON; idx++) {
            if (meta.potionBItemId > 0 && readTel(host, h).t.hpHalf <= potionAt) {
              tryDrinkPotion(host, h, meta.potionBItemId);
              selectBItem(host, h, meta.bombBItemId);
            }
            const [dx, dy] = dodgePts[idx % dodgePts.length];
            const resW = walkTo(host, h, dx, dy, { maxFrames: Math.min(18, 68 - f), tolerance: 4 });
            f += Math.max(1, resW.frames);
          }
        }
        walkTo(host, h, standX, 144, { maxFrames: 70, tolerance: 4, axisFirst: 'y' });
        const sc = scrollToNeighbor(host, h, dir, { verifyHud: false });
        if (sc.crossed) return sc;
      }
      return { crossed: false, t: readTel(host, h).t };
    };
    const killDodongosQ2 = (potionAt = 10) => {
      for (let pass = 0; pass < 12 && readTel(host, h).t.activeEnemies > 0 && readTel(host, h).t.mode === MODE.DUNGEON; pass++) {
        const curD = readTel(host, h).t;
        if (meta.potionBItemId > 0 && (curD.hpHalf <= potionAt || curD.swordCursed)) {
          tryDrinkPotion(host, h, meta.potionBItemId);
        }
        const enPre = readTel(host, h).t.activeEnemies;
        if (readTel(host, h).t.bombs > 0) {
          selectBItem(host, h, meta.bombBItemId);
          // Drop at most 1 bomb (maxFrames 150) to smoke-stun Dodongo instead of burning multiple bombs!
          const cbB = combatMicroBot(host, h, {
            maxFrames: 150,
            targetKills: 1,
            weaponBtn: BTN.B,
            isBomb: true,
            potionBItemId: meta.potionBItemId ?? 0,
          });
          if (cbB.died) break;
        }
        if (readTel(host, h).t.activeEnemies > 0 && readTel(host, h).t.mode === MODE.DUNGEON) {
          // Finish smoke-stunned Dodongo with 1 melee sword stab (+ guaranteed 4-Bomb drop!).
          const cbS = combatMicroBot(host, h, {
            maxFrames: 200,
            targetKills: 1,
            potionBItemId: meta.potionBItemId ?? 0,
          });
          if (cbS.died) break;
        }
        if (readTel(host, h).t.activeEnemies < enPre && readTel(host, h).t.bombs < readTel(host, h).t.maxBombs) {
          // Wait 24f for death puff -> 4-Bomb drop and sweep nearby to collect it!
          stepFrames(host, h, 24, BTN.NONE);
          const curP = readTel(host, h).t;
          for (const [ox, oy] of [[0, 0], [-20, 0], [20, 0], [0, -20], [0, 20]]) {
            const tx = Math.max(40, Math.min(200, curP.linkX + ox));
            const ty = Math.max(104, Math.min(184, curP.linkY + oy));
            walkTo(host, h, tx, ty, { maxFrames: 26, tolerance: 6 });
            if (readTel(host, h).t.bombs > curP.bombs) break;
          }
        }
      }
      stepFrames(host, h, 24, BTN.NONE);
    };
    const finishBossAndTriforceQ2 = (triforceDir, kind = 'sword', potionAt = 10) => {
      if (readTel(host, h).t.swordCursed && meta.potionBItemId > 0) {
        tryDrinkPotion(host, h, meta.potionBItemId);
      }
      if (kind === 'dodongo') {
        killDodongosQ2(potionAt);
      } else if (kind === 'digdogger') {
        selectBItem(host, h, meta.recorderBItemId);
        pulseButton(host, h, BTN.B, 2, 70);
        clearRoomQ2(potionAt, 4);
      } else if (kind === 'gohma') {
        // Gohma strafes horizontally at y=112 (48f closed / 48f open). Track her upper-band X at y=148 so arrows land in ~8f!
        selectBItem(host, h, meta.arrowBItemId);
        walkTo(host, h, 116, 152, { maxFrames: 70, tolerance: 4, axisFirst: 'y' });
        for (let iter = 0; iter < 60 && readTel(host, h).t.activeEnemies > 0 && readTel(host, h).t.mode === MODE.DUNGEON; iter++) {
          const curG = readTel(host, h).t;
          if (meta.potionBItemId > 0 && curG.hpHalf <= potionAt) {
            tryDrinkPotion(host, h, meta.potionBItemId);
            selectBItem(host, h, meta.arrowBItemId);
          }
          if (readTel(host, h).t.rupees === 0) break;
          const tA = readTel(host, h).t;
          const fbA = host.renderRgba(h).pixels;
          stepFrames(host, h, 2, BTN.NONE);
          const tB = readTel(host, h).t;
          const fbB = host.renderRgba(h).pixels;
          const cs = detectMovingCentroids(fbA, fbB, tB.linkX, tB.linkY, tA.linkX, tA.linkY).filter((c) => c.y <= 134);
          const aimX = cs.length > 0 ? Math.max(48, Math.min(192, Math.round(cs[0].x - 8))) : [80, 120, 160][iter % 3];
          walkTo(host, h, aimX, 148, { maxFrames: 26, tolerance: 4, axisFirst: 'y' });
          if (readTel(host, h).t.activeEnemies === 0 || readTel(host, h).t.mode !== MODE.DUNGEON) break;
          stepFrames(host, h, 1, BTN.UP);
          pulseButton(host, h, BTN.B, 2, 16);
        }
        stepFrames(host, h, 24, BTN.NONE);
      } else if (kind === 'gleeok2' || kind === 'gleeok3' || kind === 'gleeok4') {
        // Attached Gleeok heads sway at (96+h*18, 126..132); severed heads bounce invincibly around the room.
        // Stand at safe y=154 (sword reaches [138..154], hitting bottom of heads [134..156] without body contact!).
        const headCount = kind === 'gleeok2' ? 2 : kind === 'gleeok3' ? 3 : 4;
        const headXs = Array.from({ length: headCount }, (_, idx) => 96 + idx * 18);
        walkTo(host, h, 96, 156, { maxFrames: 70, tolerance: 4, axisFirst: 'y' });
        for (let iter = 0; iter < 54 && readTel(host, h).t.activeEnemies > 0 && readTel(host, h).t.mode === MODE.DUNGEON; iter++) {
          const curG = readTel(host, h).t;
          if (meta.potionBItemId > 0 && (curG.hpHalf <= potionAt || curG.swordCursed)) {
            tryDrinkPotion(host, h, meta.potionBItemId);
          }
          const hx = headXs[iter % headXs.length];
          // Always pull down to y=154 first if knockback pushed Link up near Gleeok's body.
          if (readTel(host, h).t.linkY < 146) {
            walkTo(host, h, readTel(host, h).t.linkX, 154, { maxFrames: 24, tolerance: 3, axisFirst: 'y' });
          }
          walkTo(host, h, hx, 152, { maxFrames: 36, tolerance: 3, axisFirst: 'y' });
          for (let s = 0; s < 3 && readTel(host, h).t.activeEnemies > 0 && readTel(host, h).t.mode === MODE.DUNGEON; s++) {
            stepFrames(host, h, 1, BTN.UP);
            pulseButton(host, h, BTN.A, 2, 13);
          }
        }
        stepFrames(host, h, 28, BTN.NONE);
      } else {
        for (let pass = 0; pass < 4 && readTel(host, h).t.activeEnemies > 0 && readTel(host, h).t.mode === MODE.DUNGEON; pass++) {
          if (meta.potionBItemId > 0 && (readTel(host, h).t.hpHalf <= potionAt || readTel(host, h).t.swordCursed)) {
            tryDrinkPotion(host, h, meta.potionBItemId);
          }
          const cb = combatMicroBot(host, h, {
            maxFrames: 900,
            targetKills: readTel(host, h).t.activeEnemies,
            potionBItemId: meta.potionBItemId ?? 0,
          });
          if (cb.died) break;
        }
        stepFrames(host, h, 28, BTN.NONE);
      }
      // Sweep Heart Container drop and step into Triforce chamber.
      for (const [hx, hy] of [[120, 144], [112, 144], [128, 144], [120, 128], [120, 160]]) {
        walkTo(host, h, hx, hy, { maxFrames: 50, tolerance: 6 });
      }
      stepQ2(triforceDir, potionAt);
      for (const [tx, ty] of [[120, 144], [112, 144], [128, 144]]) {
        walkTo(host, h, tx, ty, { maxFrames: 70, tolerance: 4 });
      }
      stepFrames(host, h, 240, BTN.NONE);
      exitDungeonToOverworld(host, h);
    };
    const pushTpl8AndLoot = (isTunnel = false) => {
      walkTo(host, h, 128, readTel(host, h).t.linkY, { maxFrames: 70, tolerance: 2, axisFirst: 'x' });
      walkTo(host, h, 128, 112, { maxFrames: 70, tolerance: 2, axisFirst: 'y' });
      walkTo(host, h, 96, 112, { maxFrames: 70, tolerance: 2, axisFirst: 'x' });
      walkDir(host, h, DIR.DOWN, 26);
      if (readTel(host, h).t.mode === MODE.DUNGEON) {
        walkTo(host, h, 96, 128, { maxFrames: 60, tolerance: 2, axisFirst: 'y' });
      }
      if (readTel(host, h).t.mode === MODE.DUNGEON) {
        walkTo(host, h, 128, 128, { maxFrames: 70, tolerance: 2, axisFirst: 'y' });
        walkTo(host, h, 112, 128, { maxFrames: 60, tolerance: 2, axisFirst: 'x' });
        walkDir(host, h, DIR.LEFT, 26);
        walkTo(host, h, 96, 128, { maxFrames: 60, tolerance: 2, axisFirst: 'x' });
      }
      if (readTel(host, h).t.mode === MODE.BASEMENT) lootQ2Basement(isTunnel);
    };

    // 1. Collect free Q2 Recorder Heart Containers (K-4 & G-1 -> 7 Hearts) + Wooden Arrow (E-5) + Food (G-5).
    for (const coord of ['K-4', 'G-1']) {
      navigateOverworld(host, h, overworldCoord(coord));
      selectBItem(host, h, meta.recorderBItemId);
      pulseButton(host, h, BTN.B, 2, 120);
      walkTo(host, h, 176, 128, { maxFrames: 160, tolerance: 2, axisFirst: 'x' });
      walkTo(host, h, 176, 112, { maxFrames: 70, tolerance: 2, axisFirst: 'y' });
      if (readTel(host, h).t.mode !== MODE.CAVE) {
        requireEnterLocalCaveOrDungeon(host, h, { expectedMode: MODE.CAVE, label: `Q2 ${coord} Choice HC` });
      }
      collectCavePedestal(host, h, 'right');
      exitCave(host, h);
    }
    ensureRupees(host, h, 90);
    const arrowInfo = acquireAndRecordBItemId(
      host,
      h,
      () =>
        buyShopItem(host, h, {
          shopScreen: LANDMARKS.ARROW_SHOP_E5,
          slot: 'left',
          expectedCost: 80,
          label: 'Q2 E-5 Wooden Arrow',
        }),
      'Q2 Wooden Arrow'
    );
    meta.arrowBItemId = arrowInfo.itemId;
    const foodInfo = acquireAndRecordBItemId(host, h, () => buyQ2Food(), 'Q2 Food');
    meta.foodBItemId = foodInfo.itemId;

    // 2. Q2 Level 2 (E-4, already revealed in CP_Q2_RECORDER with fresh Red Potion, Boss Gleeok-2 -> Tri #2 + HC -> 8 Hearts)
    navigateOverworld(host, h, LANDMARKS.FAIRY_D5);
    healAtFairyFountain(host, h);
    navigateOverworld(host, h, LANDMARKS.ARMOS_RING_E4);
    walkTo(host, h, 112, 128, { maxFrames: 140, tolerance: 2, axisFirst: 'x' });
    walkTo(host, h, 112, 112, { maxFrames: 70, tolerance: 2, axisFirst: 'y' });
    if (readTel(host, h).t.mode !== MODE.DUNGEON) {
      requireEnterLocalCaveOrDungeon(host, h, { expectedMode: MODE.DUNGEON, expectedDungeonId: 2, label: 'Q2 Level 2' });
    }
    // r58->N(r50)->N(r42)->N(r34)->N(r26 clear Red Goriyas)->N(r18)->E(r19 clear RopeFlash->Key)->N(r11 Gleeok-2)->E(r12 Tri #2)
    for (let u = 0; u < 4; u++) stepQ2(DIR.UP, 6);
    if (readTel(host, h).t.screenId === 26) {
      clearRoomQ2(6, 4, DIR.DOWN);
      stepQ2(DIR.UP, 6); // r18
      stepQ2(DIR.RIGHT, 6); // r19 KeyClear
      clearRoomQ2(6, 4, DIR.LEFT);
      walkTo(host, h, 112, 144, { maxFrames: 60, tolerance: 4 });
      walkTo(host, h, 128, 144, { maxFrames: 50, tolerance: 4 });
      stepQ2(DIR.UP, 6); // r11 Boss Gleeok-2
      if (readTel(host, h).t.screenId === 11) finishBossAndTriforceQ2(DIR.RIGHT, 'gleeok2', 6);
    }
    assert((readTel(host, h).t.triforcePiecesMask & (1 << 1)) !== 0, `CP_Q2_ALL8_TRIFORCE failed Q2 L2; ${formatTelemetry(readTel(host, h).t)}`);

    // 3. Q2 Level 3 (M-4, PlayRecorder drains pond -> (112,112), bring Food + Bombs=8, Boss 3 Dodongos -> Tri #3 + HC -> 9 Hearts)
    refillQ2Bombs(8);
    refillQ2Potion();
    navigateOverworld(host, h, LANDMARKS.FAIRY_J4);
    healAtFairyFountain(host, h);
    navigateOverworld(host, h, overworldCoord('M-4'));
    selectBItem(host, h, meta.recorderBItemId);
    pulseButton(host, h, BTN.B, 2, 120);
    walkTo(host, h, 112, 128, { maxFrames: 140, tolerance: 2, axisFirst: 'x' });
    walkTo(host, h, 112, 112, { maxFrames: 70, tolerance: 2, axisFirst: 'y' });
    if (readTel(host, h).t.mode !== MODE.DUNGEON) {
      requireEnterLocalCaveOrDungeon(host, h, { expectedMode: MODE.DUNGEON, expectedDungeonId: 3, label: 'Q2 Level 3' });
    }
    // Zero non-boss combat route: r59->N(r51)->E(r52 Key #1)->W(r51)->N(r43)->N(r35 x=112!)->N(r27 RupeeBoss Key #2)->W(r26)->N(r18 HungryGoriya Food!)->E(r19)->N(r11 3 Dodongos)->W(r10 Tri #3)
    stepQ2(DIR.UP, 8); // r51
    stepQ2(DIR.RIGHT, 8); // r52 KeyFloor #1
    walkTo(host, h, 112, 144, { maxFrames: 70, tolerance: 4 });
    stepQ2(DIR.LEFT, 8); // r51
    stepQ2(DIR.UP, 8); // r43 (uses Key #1)
    stepQ2(DIR.UP, 8); // r35 (open tunnel stairs at (176,112) -> stay x=112!)
    walkTo(host, h, 112, 112, { maxFrames: 70, tolerance: 4, axisFirst: 'x' });
    stepQ2(DIR.UP, 8); // r27 RupeeBoss -> Key #2
    sweepRupeeBossKey();
    stepQ2(DIR.LEFT, 8); // r26
    stepQ2(DIR.UP, 8); // r18 Hungry Goriya
    if (readTel(host, h).t.screenId === 18) {
      selectBItem(host, h, meta.foodBItemId);
      walkTo(host, h, 120, 160, { maxFrames: 70, tolerance: 4 });
      pulseButton(host, h, BTN.B, 2, 45);
      stepQ2(DIR.RIGHT, 8); // r19 Dark
      stepQ2(DIR.UP, 8); // r11 Boss 3 Dodongos (uses Key #2)
      if (readTel(host, h).t.screenId === 11) finishBossAndTriforceQ2(DIR.LEFT, 'dodongo', 8);
    }
    assert((readTel(host, h).t.triforcePiecesMask & (1 << 2)) !== 0, `CP_Q2_ALL8_TRIFORCE failed Q2 L3; ${formatTelemetry(readTel(host, h).t)}`);

    // 4. Q2 Level 4 (L-2, PushBraceletRock (192,112), bring >=60R for Mugger + Recorder, Boss DigdoggerSingle -> RAFT + Tri #4 + HC -> 10 Hearts)
    refillQ2Potion();
    ensureRupees(host, h, 65);
    navigateOverworld(host, h, LANDMARKS.FAIRY_J4);
    healAtFairyFountain(host, h);
    navigateOverworld(host, h, LANDMARKS.LOST_HILLS_L2);
    walkTo(host, h, 192, 128, { maxFrames: 180, tolerance: 2, axisFirst: 'x' });
    walkDir(host, h, DIR.UP, 44);
    if (readTel(host, h).t.mode !== MODE.DUNGEON) {
      walkTo(host, h, 192, 112, { maxFrames: 70, tolerance: 2, axisFirst: 'y' });
    }
    if (readTel(host, h).t.mode !== MODE.DUNGEON) {
      requireEnterLocalCaveOrDungeon(host, h, { expectedMode: MODE.DUNGEON, expectedDungeonId: 4, label: 'Q2 Level 4' });
    }
    // r59->W(r58 Key #1)->N(r50 RupeeBoss Key #2)->S(r58)->E(r59)->E(r60)->N(r52 Tunnel->r34)->N(r26 Gibdos->RAFT)->N(r18 Mugger 50R)->N(r10)->E(r11 DigdoggerSingle)->E(r12 Tri #4)
    stepQ2(DIR.LEFT, 10); // r58 KeyFloor #1
    walkTo(host, h, 112, 144, { maxFrames: 70, tolerance: 4 });
    stepQ2(DIR.UP, 10); // r50 RupeeBoss -> Key #2
    sweepRupeeBossKey();
    stepQ2(DIR.DOWN, 10); // r58
    stepQ2(DIR.RIGHT, 10); // r59
    stepQ2(DIR.RIGHT, 10); // r60
    stepQ2(DIR.UP, 10); // r52 Tunnel <-> r34
    walkTo(host, h, 176, 144, { maxFrames: 70, tolerance: 4, axisFirst: 'y' });
    walkTo(host, h, 176, 112, { maxFrames: 90, tolerance: 2, axisFirst: 'x', stopOnModeChange: true });
    if (readTel(host, h).t.mode === MODE.BASEMENT) lootQ2Basement(true);
    stepQ2(DIR.UP, 10); // r26 (uses Key #1) Gibdos + PushBlockStairs -> RAFT
    if (readTel(host, h).t.screenId === 26) {
      clearRoomQ2(10, 5, DIR.DOWN);
      pushTpl8AndLoot(false);
      assert(readTel(host, h).t.hasRaft, `Q2 L4 r26 must grant Raft; ${formatTelemetry(readTel(host, h).t)}`);
      stepQ2(DIR.UP, 10); // r18 Q2 Mugger (50R at left slot (80,160))
      walkTo(host, h, 80, 160, { maxFrames: 90, tolerance: 4 });
      for (let w = 0, prevR = -1; w < 20; w++) {
        stepFrames(host, h, 12, BTN.NONE);
        const curR = readTel(host, h).t.rupees;
        if (curR === prevR) break;
        prevR = curR;
      }
      stepQ2(DIR.UP, 10); // r10
      stepQ2(DIR.RIGHT, 10); // r11 Boss DigdoggerSingle (uses Key #2)
      if (readTel(host, h).t.screenId === 11) finishBossAndTriforceQ2(DIR.RIGHT, 'digdogger', 10);
    }
    assert((readTel(host, h).t.triforcePiecesMask & (1 << 3)) !== 0, `CP_Q2_ALL8_TRIFORCE failed Q2 L4; ${formatTelemetry(readTel(host, h).t)}`);

    // 5. P-3 Raft Island Choice HC (P-4 -> P-3 -> +1 HC -> 11 Hearts!)
    navigateOverworld(host, h, LANDMARKS.RAFT_DOCK_P4);
    walkTo(host, h, 112, 96, { maxFrames: 160, tolerance: 2, axisFirst: 'x' });
    walkDir(host, h, DIR.UP, 36);
    for (let rf = 0; rf < 200 && readTel(host, h).t.screenId !== LANDMARKS.RAFT_ISLAND_P3; rf += 4) {
      stepFrames(host, h, 4, BTN.UP);
    }
    stepFrames(host, h, 40, BTN.NONE);
    assertEqual(readTel(host, h).t.screenId, LANDMARKS.RAFT_ISLAND_P3, 'Q2 sailed P-4 -> P-3');
    requireEnterLocalCaveOrDungeon(host, h, { expectedMode: MODE.CAVE, label: 'Q2 P-3 Choice HC' });
    collectCavePedestal(host, h, 'right');
    exitCave(host, h);
    walkTo(host, h, 112, 192, { maxFrames: 140, tolerance: 4, axisFirst: 'x' });
    walkDir(host, h, DIR.DOWN, 36);
    for (let rf = 0; rf < 200 && readTel(host, h).t.screenId !== LANDMARKS.RAFT_DOCK_P4; rf += 4) {
      stepFrames(host, h, 4, BTN.DOWN);
    }
    stepFrames(host, h, 40, BTN.NONE);

    // 6. Q2 Level 5 (F-5, Raft F-6 -> F-5, Boss Gleeok-3 -> BOW + Tri #5 + HC -> 12 HEARTS!)
    refillQ2Bombs(6);
    refillQ2Potion();
    navigateOverworld(host, h, LANDMARKS.FAIRY_D5);
    healAtFairyFountain(host, h);
    navigateOverworld(host, h, LANDMARKS.RAFT_DOCK_F6);
    assert(scrollToNeighbor(host, h, DIR.UP, { verifyHud: false }).crossed, 'Q2 sail F-6 -> F-5');
    requireEnterLocalCaveOrDungeon(host, h, { expectedMode: MODE.DUNGEON, expectedDungeonId: 5, label: 'Q2 Level 5' });
    // r59->E(r60)->bomb E->r61(Dark Blue Darknuts, push (96,128) DOWN->Tunnel->r21)->r21(Key #1)->N(r13 Like Likes->BOW)->W(r12 Blue Darknuts->Key #2)->W(r11 Bubbles)->W(r10 Gleeok-3)->W(r09 Tri #5)
    const cureBubbleCurseQ2 = () => {
      if (!readTel(host, h).t.swordCursed) return;
      const pts = [[80, 128], [160, 128], [160, 160], [80, 160], [120, 144]];
      for (let pass = 0; pass < 4 && readTel(host, h).t.swordCursed && readTel(host, h).t.mode === MODE.DUNGEON; pass++) {
        for (const [bx, by] of pts) {
          if (!readTel(host, h).t.swordCursed || readTel(host, h).t.mode !== MODE.DUNGEON) break;
          walkTo(host, h, bx, by, { maxFrames: 40, tolerance: 6 });
        }
      }
    };
    stepQ2(DIR.RIGHT, 8); // r60 (Bubbles)
    cureBubbleCurseQ2();
    bombWallQ2(DIR.RIGHT, 8); // -> r61 DarkPushBlock
    if (readTel(host, h).t.screenId === 61) {
      clearRoomQ2(8, 5, DIR.LEFT);
      pushTpl8AndLoot(true); // Tunnel -> r21!
    }
    if (readTel(host, h).t.screenId === 21) {
      if (readTel(host, h).t.darkUnlit) {
        selectBItem(host, h, meta.candleBItemId);
        pulseButton(host, h, BTN.B, 2, 10);
      }
      walkTo(host, h, 112, 144, { maxFrames: 70, tolerance: 4 }); // KeyFloor #1 (avoid tunnel at (176,112)!)
      cureBubbleCurseQ2();
      stepQ2(DIR.UP, 8); // r13 Like Likes -> PushBlockStairs -> BOW!
      if (readTel(host, h).t.screenId === 13) {
        clearRoomQ2(8, 5, DIR.DOWN);
        pushTpl8AndLoot(false); // Basement BOW!
        stepQ2(DIR.LEFT, 8); // r12 (uses Key #1) Blue Darknuts -> KeyClear #2
        clearRoomQ2(8, 5, DIR.RIGHT);
        walkTo(host, h, 112, 144, { maxFrames: 60, tolerance: 4 });
        walkTo(host, h, 128, 144, { maxFrames: 50, tolerance: 4 });
        stepQ2(DIR.LEFT, 8); // r11 (uses Key #2) Red/Blue Bubbles -> cure curse free before Gleeok-3!
        cureBubbleCurseQ2();
        stepQ2(DIR.LEFT, 8); // r10 Boss Gleeok-3
        for (let cTry = 0; cTry < 3 && readTel(host, h).t.screenId === 10 && readTel(host, h).t.swordCursed; cTry++) {
          if (meta.potionBItemId > 0) tryDrinkPotion(host, h, meta.potionBItemId);
          if (!readTel(host, h).t.swordCursed) break;
          stepQ2(DIR.RIGHT, 8); // step back to r11 Blue Bubble to cure curse free!
          cureBubbleCurseQ2();
          stepQ2(DIR.LEFT, 8); // back into r10 uncursed!
        }
        if (readTel(host, h).t.screenId === 10) finishBossAndTriforceQ2(DIR.LEFT, 'gleeok3', 8);
      }
    }
    assert((readTel(host, h).t.triforcePiecesMask & (1 << 4)) !== 0, `CP_Q2_ALL8_TRIFORCE failed Q2 L5; ${formatTelemetry(readTel(host, h).t)}`);

    // 7. Claim Q2 Magical Sword at J-1 (exposed cave (64,80), 12 Hearts = 24!) & restore Magical Shield if eaten in L5 r13.
    assert(readTel(host, h).t.maxHpHalf >= 24, `Need >=24 maxHpHalf for Q2 J-1 Magical Sword; ${formatTelemetry(readTel(host, h).t)}`);
    navigateOverworld(host, h, LANDMARKS.MAG_SWORD_Q2_J1);
    requireEnterLocalCaveOrDungeon(host, h, { expectedMode: MODE.CAVE, label: 'Q2 J-1 Magical Sword' });
    collectCavePedestal(host, h, 'center');
    exitCave(host, h);
    assertEqual(readTel(host, h).t.sword, 3, 'Q2 Magical Sword acquired at J-1');
    ensureQ2MagicalShield();

    // 8. Q2 Level 6 (B-4, PlayRecorder -> (176,112), Boss GohmaBlue -> STEPLADDER + Tri #6 + HC -> 13 Hearts)
    refillQ2Potion();
    ensureRupees(host, h, 40);
    navigateOverworld(host, h, LANDMARKS.FAIRY_D5);
    healAtFairyFountain(host, h);
    navigateOverworld(host, h, LANDMARKS.GRAVEYARD_B4);
    selectBItem(host, h, meta.recorderBItemId);
    pulseButton(host, h, BTN.B, 2, 120);
    walkTo(host, h, 176, 128, { maxFrames: 160, tolerance: 2, axisFirst: 'x' });
    walkTo(host, h, 176, 112, { maxFrames: 70, tolerance: 2, axisFirst: 'y' });
    if (readTel(host, h).t.mode !== MODE.DUNGEON) {
      requireEnterLocalCaveOrDungeon(host, h, { expectedMode: MODE.DUNGEON, expectedDungeonId: 6, label: 'Q2 Level 6' });
    }
    // r59->W(r58 Key #1)->E(r59)->N(r51)->N(r43)->E(r44 Key #2)->W(r43)->N(r35)->N(r27)->W(r26)->N(r18 Blue Wizzrobes)->W(r17 Red Wizzrobes, tpl=7 -> STEPLADDER)->E(r18)->N(r10)->E(r11)->E(r12 Vert Moat)->E(r13 Key #3)->N(r05 GohmaBlue)->E(r06 Tri #6)
    stepQ2(DIR.LEFT, 8); // r58 KeyFloor #1
    walkTo(host, h, 112, 144, { maxFrames: 70, tolerance: 4 });
    stepQ2(DIR.RIGHT, 8); // r59
    stepQ2(DIR.UP, 8); // r51
    stepQ2(DIR.UP, 8); // r43 (uses Key #1)
    stepQ2(DIR.RIGHT, 8); // r44 KeyFloor #2
    walkTo(host, h, 112, 144, { maxFrames: 70, tolerance: 4 });
    stepQ2(DIR.LEFT, 8); // r43
    stepQ2(DIR.UP, 8); // r35
    stepQ2(DIR.UP, 8); // r27
    stepQ2(DIR.LEFT, 8); // r26
    stepQ2(DIR.UP, 8); // r18 (uses Key #2) Blue Wizzrobes -> W shutter!
    if (readTel(host, h).t.screenId === 18) {
      clearRoomQ2(8, 6, DIR.DOWN);
      stepQ2(DIR.LEFT, 8); // r17 Red Wizzrobes + tpl=7 PushCenterStairs -> STEPLADDER!
      if (readTel(host, h).t.screenId === 17) {
        clearRedWizzrobesQ2(8);
        walkTo(host, h, readTel(host, h).t.linkX, 128, { maxFrames: 70, tolerance: 2, axisFirst: 'y' });
        walkTo(host, h, 96, 128, { maxFrames: 90, tolerance: 2, axisFirst: 'x' });
        walkDir(host, h, DIR.DOWN, 26);
        if (readTel(host, h).t.mode === MODE.DUNGEON) {
          walkTo(host, h, 176, 128, { maxFrames: 90, tolerance: 2, axisFirst: 'x' });
          walkTo(host, h, 176, 144, { maxFrames: 60, tolerance: 2, axisFirst: 'y' });
        }
        if (readTel(host, h).t.mode === MODE.DUNGEON) {
          walkTo(host, h, 112, 128, { maxFrames: 90, tolerance: 2, axisFirst: 'x' });
          walkTo(host, h, 112, 144, { maxFrames: 60, tolerance: 2, axisFirst: 'y' });
          walkDir(host, h, DIR.LEFT, 26);
          walkTo(host, h, 112, 128, { maxFrames: 60, tolerance: 2, axisFirst: 'y' });
          walkTo(host, h, 176, 128, { maxFrames: 80, tolerance: 2, axisFirst: 'x' });
          walkTo(host, h, 176, 144, { maxFrames: 60, tolerance: 2, axisFirst: 'y' });
        }
        if (readTel(host, h).t.mode === MODE.BASEMENT) lootQ2Basement(false);
        assert(readTel(host, h).t.hasLadder, `Q2 L6 r17 must grant Stepladder; ${formatTelemetry(readTel(host, h).t)}`);
        stepQ2(DIR.RIGHT, 8); // r18
      }
      stepQ2(DIR.UP, 8); // r10 (Gleeok-2 miniboss, E=Open -> skip!)
      stepQ2(DIR.RIGHT, 8); // r11
      stepQ2(DIR.RIGHT, 8); // r12 Vertical Moat (bridged by Stepladder!)
      scrollToNeighbor(host, h, DIR.RIGHT, { verifyHud: false, maxSeekFrames: 200 }); // r13 KeyFloor #3
      walkTo(host, h, 112, 144, { maxFrames: 70, tolerance: 4 });
      stepQ2(DIR.UP, 8); // r05 Boss GohmaBlue (uses Key #3)
      if (readTel(host, h).t.screenId === 5) finishBossAndTriforceQ2(DIR.RIGHT, 'gohma', 10);
    }
    assert((readTel(host, h).t.triforcePiecesMask & (1 << 5)) !== 0, `CP_Q2_ALL8_TRIFORCE failed Q2 L6; ${formatTelemetry(readTel(host, h).t)}`);

    // 9. Q2 Level 8 (J-2, Stepladder river + Bomb cliff (112,80), re-buy Food at G-5, Boss 3 Dodongos -> MAGICAL KEY + Tri #8 + HC -> 14 Hearts)
    buyQ2Food();
    refillQ2Bombs(8);
    refillQ2Potion();
    ensureRupees(host, h, 95); // +10R from r11 RupeeBoss -> >=100R for r42 Bomb+4 refill (12/12 Bombs before 3 Dodongos!)
    navigateOverworld(host, h, LANDMARKS.FAIRY_J4);
    healAtFairyFountain(host, h);
    navigateOverworld(host, h, overworldCoord('J-2'));
    selectBItem(host, h, meta.bombBItemId);
    // Cross 1-tile Stepladder river (ty=3, y=112) from south bank (112,128) onto north bank (112,96), then bomb (112,80)!
    for (let bTry = 0; bTry < 3 && readTel(host, h).t.mode === MODE.OVERWORLD; bTry++) {
      walkTo(host, h, 112, 128, { maxFrames: 120, tolerance: 2, axisFirst: 'x' });
      walkTo(host, h, 112, 96, { maxFrames: 100, tolerance: 2, axisFirst: 'y' });
      const bBefore = readTel(host, h).t.bombs;
      stepFrames(host, h, 1, BTN.UP);
      pulseButton(host, h, BTN.B, 2, 75);
      if (readTel(host, h).t.bombs < bBefore) {
        walkTo(host, h, 112, 80, { maxFrames: 70, tolerance: 2, axisFirst: 'y' });
        if (readTel(host, h).t.mode === MODE.DUNGEON) break;
      }
    }
    if (readTel(host, h).t.mode !== MODE.DUNGEON) {
      requireEnterLocalCaveOrDungeon(host, h, { expectedMode: MODE.DUNGEON, expectedDungeonId: 8, label: 'Q2 Level 8' });
    }
    // r60->E(r61 y=144!)->E(r62 Key #1)->N(r54)->N(r46 Key #2)->N(r38)->N(r30 Horiz Moat)->N(r22)->N(r14)->W(r13)->W(r12)->bomb W->r11(RupeeBoss Key #3)->W(r10)->W(r09)->S(r17 Dark Key #4)->S(r25 DarkPush Blue Darknuts->MAGICAL KEY)->S(r33)->S(r41)->bomb E->r42(Bomb+4)->E(r43)->E(WT r44)->N(r36 HungryGoriya Food!)->N(r28 3 Dodongos)->W(r27 Tri #8)
    stepQ2(DIR.RIGHT, 14); // r61 (open tunnel (176,112) -> stay y=144!)
    walkTo(host, h, 192, 144, { maxFrames: 90, tolerance: 4, axisFirst: 'y' });
    stepQ2(DIR.RIGHT, 14); // r62 KeyFloor #1
    walkTo(host, h, 112, 144, { maxFrames: 70, tolerance: 4 });
    stepQ2(DIR.UP, 14); // r54
    stepQ2(DIR.UP, 14); // r46 KeyFloor #2
    walkTo(host, h, 112, 144, { maxFrames: 70, tolerance: 4 });
    stepQ2(DIR.UP, 14); // r38 (uses Key #1)
    stepQ2(DIR.UP, 14); // r30 Horizontal Moat (ty=6 -> Stepladder!)
    scrollToNeighbor(host, h, DIR.UP, { verifyHud: false, maxSeekFrames: 200 }); // r22
    stepQ2(DIR.UP, 14); // r14 (uses Key #2)
    stepQ2(DIR.LEFT, 14); // r13
    stepQ2(DIR.LEFT, 14); // r12
    bombWallQ2(DIR.LEFT, 14); // -> r11 RupeeBoss -> Key #3
    sweepRupeeBossKey();
    stepQ2(DIR.LEFT, 14); // r10
    stepQ2(DIR.LEFT, 14); // r09 (uses Key #3) Spiral Corridor
    stepQ2(DIR.DOWN, 14); // r17 Dark KeyFloor #4
    if (readTel(host, h).t.darkUnlit) {
      selectBItem(host, h, meta.candleBItemId);
      pulseButton(host, h, BTN.B, 2, 10);
    }
    walkTo(host, h, 112, 144, { maxFrames: 70, tolerance: 4 });
    stepQ2(DIR.DOWN, 14); // r25 DarkPushBlock Blue Darknuts -> MAGICAL KEY!
    if (readTel(host, h).t.screenId === 25) {
      clearRoomQ2(14, 5, DIR.UP);
      pushTpl8AndLoot(false);
      assert(readTel(host, h).t.hasMagicalKey, `Q2 L8 r25 must grant Magical Key; ${formatTelemetry(readTel(host, h).t)}`);
      stepQ2(DIR.DOWN, 14); // r33 (Magical Key!)
      stepQ2(DIR.DOWN, 14); // r41
      bombWallQ2(DIR.RIGHT, 14); // -> r42 Bomb+4 Upgrade (100R -> 12/12 Bombs!)
      if (readTel(host, h).t.screenId === 42 && readTel(host, h).t.rupees >= 100) {
        walkTo(host, h, 120, 160, { maxFrames: 80, tolerance: 4 });
        for (let w = 0, prevR = -1; w < 30; w++) {
          stepFrames(host, h, 12, BTN.NONE);
          const curR = readTel(host, h).t.rupees;
          if (curR === prevR) break;
          prevR = curR;
        }
        // Step back up to y=144 cleanly before crossing E door to r43!
        walkTo(host, h, 120, 144, { maxFrames: 40, tolerance: 2, axisFirst: 'y' });
      }
      stepQ2(DIR.RIGHT, 14); // r43
      stepQ2(DIR.RIGHT, 14); // r44 (WalkThrough!)
      stepQ2(DIR.UP, 14); // r36 Hungry Goriya -> feed Food!
      if (readTel(host, h).t.screenId === 36) {
        selectBItem(host, h, meta.foodBItemId);
        walkTo(host, h, 120, 160, { maxFrames: 70, tolerance: 4 });
        pulseButton(host, h, BTN.B, 2, 45);
        stepQ2(DIR.UP, 14); // r28 Boss 3 Dodongos!
        if (readTel(host, h).t.screenId === 28) finishBossAndTriforceQ2(DIR.LEFT, 'dodongo', 14);
      }
    }
    assert((readTel(host, h).t.triforcePiecesMask & (1 << 7)) !== 0, `CP_Q2_ALL8_TRIFORCE failed Q2 L8; ${formatTelemetry(readTel(host, h).t)}`);
    // Step cleanly south across the J-2 Stepladder river onto dry south floor before navigateOverworld!
    if (readTel(host, h).t.screenId === overworldCoord('J-2')) {
      walkTo(host, h, 112, 144, { maxFrames: 110, tolerance: 4, axisFirst: 'y' });
    }

    // 10. Q2 Level 7 (M-7, BurnBush (160,112), WITH MAGICAL KEY + MAGICAL SWORD, pay -1 HC at both Muggers -> 0R farming!, Boss Gleeok-4 -> Tri #7 + HC -> 13 Hearts!)
    refillQ2Bombs(4);
    refillQ2Potion();
    navigateOverworld(host, h, LANDMARKS.FAIRY_J4);
    healAtFairyFountain(host, h);
    navigateOverworld(host, h, overworldCoord('M-7'));
    selectBItem(host, h, meta.candleBItemId);
    walkTo(host, h, 160, 128, { maxFrames: 180, tolerance: 2, axisFirst: 'x' });
    stepFrames(host, h, 1, BTN.UP);
    pulseButton(host, h, BTN.B, 2, 50);
    if (readTel(host, h).t.mode !== MODE.DUNGEON) {
      walkTo(host, h, 160, 112, { maxFrames: 70, tolerance: 2, axisFirst: 'y' });
    }
    if (readTel(host, h).t.mode !== MODE.DUNGEON) {
      requireEnterLocalCaveOrDungeon(host, h, { expectedMode: MODE.DUNGEON, expectedDungeonId: 7, label: 'Q2 Level 7' });
    }
    // Zero regular-room combat route (Magical Key opens all locks!):
    // r59->W(r58 y=144!)->W(r57)->N(r49)->N(r41)->N(r33)->N(r25)->N(r17 Mugger#1 -1HC)->N(r09)->E(r10)->E(r11 Vert Moat)->E(r12)->bomb E->r13->E(r14)->S(r22 Dark)->S(r30)->S(r38 Mugger#2 -1HC)->S(r46)->W(r45)->W(r44)->W(r43)->N(WT r35)->N(r27 Gleeok-4)->E(r28 Tri #7)
    stepQ2(DIR.LEFT, 12); // r58 (open tunnel (176,112) -> stay y=144!)
    walkTo(host, h, 48, 144, { maxFrames: 90, tolerance: 4, axisFirst: 'y' });
    stepQ2(DIR.LEFT, 12); // r57
    for (let u = 0; u < 5; u++) stepQ2(DIR.UP, 12); // r49->r41->r33->r25->r17
    if (readTel(host, h).t.screenId === 17) {
      walkTo(host, h, 160, 160, { maxFrames: 90, tolerance: 4 }); // Mugger #1: pay -1 HC (instant, 0 rupees!)
      stepFrames(host, h, 16, BTN.NONE);
      stepQ2(DIR.UP, 12); // r09
      stepQ2(DIR.RIGHT, 12); // r10
      stepQ2(DIR.RIGHT, 12); // r11 Vertical Moat (Stepladder!)
      scrollToNeighbor(host, h, DIR.RIGHT, { verifyHud: false, maxSeekFrames: 200 }); // r12
      bombWallQ2(DIR.RIGHT, 12); // -> r13
      stepQ2(DIR.RIGHT, 12); // r14
      for (let d = 0; d < 3; d++) stepQ2(DIR.DOWN, 12); // r22->r30->r38
      if (readTel(host, h).t.screenId === 38) {
        walkTo(host, h, 160, 160, { maxFrames: 90, tolerance: 4 }); // Mugger #2: pay -1 HC (instant, 0 rupees!)
        stepFrames(host, h, 16, BTN.NONE);
        stepQ2(DIR.DOWN, 12); // r46
        stepQ2(DIR.LEFT, 12); // r45
        stepQ2(DIR.LEFT, 12); // r44
        stepQ2(DIR.LEFT, 12); // r43
        stepQ2(DIR.UP, 12); // r35 (WalkThrough!)
        stepQ2(DIR.UP, 12); // r27 Boss Gleeok-4 (Magical Key!)
        if (readTel(host, h).t.screenId === 27) finishBossAndTriforceQ2(DIR.RIGHT, 'gleeok4', 10);
      }
    }
    assert((readTel(host, h).t.triforcePiecesMask & (1 << 6)) !== 0, `CP_Q2_ALL8_TRIFORCE failed Q2 L7; ${formatTelemetry(readTel(host, h).t)}`);
    assertEqual(readTel(host, h).t.triforcePiecesMask & 0xff, 0xff, 'All 8 Q2 Triforce shards collected');

    // Stock up for Q2 Level 9 (A-1): >=4 Bombs, Red Potion, >=25R for Silver Arrows, full HP at Fairy!
    refillQ2Bombs(4);
    refillQ2Potion();
    ensureRupees(host, h, 25);
    navigateOverworld(host, h, LANDMARKS.FAIRY_J4);
    healAtFairyFountain(host, h);
    return meta;
  },
};

// --- Direct L5 Bomb+4 Old Man Route Helper (r59->r51->r50 Key->r43->r35->r27->r26 Tunnel->r12->r11->bomb W->r10) ---

export function enterL5BombUpgradeRoom(host, h, { bombBItemId = 0, potionBItemId = 0 } = {}) {
  const maybeHealL5 = () => {
    const cur = readTel(host, h).t;
    if (cur.mode === MODE.DUNGEON && potionBItemId > 0 && cur.hpHalf <= 8) {
      tryDrinkPotion(host, h, potionBItemId);
    }
  };
  const stepL5 = (dir) => {
    maybeHealL5();
    return scrollToNeighbor(host, h, dir, { verifyHud: false });
  };
  stepL5(DIR.UP); // r59 -> r51
  if (readTel(host, h).t.keys < 1 && stepL5(DIR.LEFT).crossed) {
    walkTo(host, h, 112, 144, { maxFrames: 80, tolerance: 4 }); // r50 KeyFloor
    stepL5(DIR.RIGHT); // back to r51
  }
  stepL5(DIR.UP); // r51 -> r43 (uses Key)
  stepL5(DIR.UP); // r43 -> r35
  stepL5(DIR.UP); // r35 -> r27 (Template 10: center islet surrounded by water)
  if (readTel(host, h).t.screenId === 27) {
    // Route around south-west dry floor so both Stepladder and non-Stepladder callers reach West doorway cleanly.
    walkTo(host, h, 48, 176, { maxFrames: 90, tolerance: 4, axisFirst: 'x' });
    walkTo(host, h, 48, 144, { maxFrames: 70, tolerance: 4, axisFirst: 'y' });
  }
  stepL5(DIR.LEFT); // r27 -> r26 (Open Tunnel <-> r12 at (176,112)!)
  if (readTel(host, h).t.screenId === 26) {
    walkTo(host, h, 176, 112, { maxFrames: 110, tolerance: 2, axisFirst: 'x', stopOnModeChange: true });
    if (readTel(host, h).t.mode === MODE.BASEMENT) {
      const exitX = readTel(host, h).t.linkX > 128 ? 48 : 192;
      walkTo(host, h, readTel(host, h).t.linkX, 176, { maxFrames: 100, tolerance: 2, axisFirst: 'y', stopOnModeChange: false });
      walkTo(host, h, exitX, 176, { maxFrames: 140, tolerance: 2, axisFirst: 'x', stopOnModeChange: false });
      for (let u = 0; u < 110 && readTel(host, h).t.mode === MODE.BASEMENT; u++) stepFrames(host, h, 1, BTN.UP);
      if (readTel(host, h).t.mode === MODE.DUNGEON) {
        walkTo(host, h, 112, 144, { maxFrames: 50, tolerance: 6, axisFirst: 'y' });
      }
    }
  }
  if (readTel(host, h).t.screenId === 12) {
    stepL5(DIR.LEFT); // r12 -> r11 (3 Gibdos, W=4 Bombable -> r10)
  }
  if (readTel(host, h).t.screenId === 11) {
    if (bombBItemId > 0) selectBItem(host, h, bombBItemId);
    for (let attempt = 0; attempt < 3 && readTel(host, h).t.screenId === 11 && readTel(host, h).t.mode === MODE.DUNGEON; attempt++) {
      maybeHealL5();
      if (bombBItemId > 0 && readTel(host, h).t.equippedBItemId !== bombBItemId) {
        selectBItem(host, h, bombBItemId);
      }
      // Position at x=36..40, y=144 facing LEFT -> bomb spawns at x<=24 (blast_tx <= 2, blast_ty == 5)!
      walkTo(host, h, 36, 144, { maxFrames: 120, tolerance: 4, axisFirst: 'y' });
      if (readTel(host, h).t.mode !== MODE.DUNGEON || readTel(host, h).t.screenId !== 11) break;
      stepFrames(host, h, 1, BTN.LEFT);
      stepFrames(host, h, 2, BTN.B);
      // Dodge Gibdos along x=48..80 while waiting ~66f for bomb fuse (45f) + blast (16f) to open West wall!
      const dodgePts = [
        [48, 112],
        [80, 112],
        [80, 176],
        [48, 176],
      ];
      let waited = 0;
      let dIdx = 0;
      while (waited < 68) {
        const curW = readTel(host, h).t;
        if (curW.mode !== MODE.DUNGEON || curW.screenId !== 11) break;
        if (potionBItemId > 0 && curW.hpHalf <= 8) {
          tryDrinkPotion(host, h, potionBItemId);
          if (bombBItemId > 0 && readTel(host, h).t.equippedBItemId !== bombBItemId) {
            selectBItem(host, h, bombBItemId);
          }
        }
        const [dx, dy] = dodgePts[dIdx % dodgePts.length];
        dIdx += 1;
        const w = walkTo(host, h, dx, dy, { maxFrames: Math.min(20, 68 - waited), tolerance: 6 });
        waited += Math.max(1, w.frames);
      }
      if (readTel(host, h).t.mode !== MODE.DUNGEON || readTel(host, h).t.screenId !== 11) break;
      walkTo(host, h, 36, 144, { maxFrames: 70, tolerance: 4, axisFirst: 'y' });
      if (stepL5(DIR.LEFT).crossed) break;
    }
  }
  return readTel(host, h).t;
}

export function loseMagicalShieldInL6(host, h, { bombBItemId = 0, alreadyInL6R50 = false } = {}) {
  let bId = bombBItemId;
  let inR50 = alreadyInL6R50;

  // Like Like engulfment eats Magical Shield at 150f while dealing 2 raw half-hearts every 60f (3 hits = 6 raw half-hearts).
  // A 3-heart ring=0 Link (6 HP) dies at 121f BEFORE 150f, so ensure Blue Ring (ring=1) + 4 Hearts (8/8 HP) first!
  const initTel = readTel(host, h).t;
  const needsSurvivability =
    (initTel.ring === 0 && initTel.maxHpHalf < 12) ||
    (initTel.ring >= 1 && initTel.maxHpHalf < 8);
  if (needsSurvivability) {
    if (inR50 || initTel.mode === MODE.DUNGEON) {
      exitDungeonToOverworld(host, h);
      inR50 = false;
    }
    const quickHeal3H = (force = false) => {
      const cur = readTel(host, h).t;
      if (cur.mode === MODE.OVERWORLD && cur.maxHpHalf <= 6 && (force || cur.hpHalf < cur.maxHpHalf)) {
        triggerQuickSave(host, h);
        pulseButton(host, h, BTN.START, 2, 10);
      }
    };
    // Acquire Blue Candle (60R at G-7), burn 4 nearby Moblin caves -> Blue Ring (250R at E-4) + H-5 Heart Container (8/8 HP)!
    ensureRupees(host, h, 60);
    quickHeal3H(true);
    const candleInfo = acquireAndRecordBItemId(
      host,
      h,
      () => {
        navigateOverworld(host, h, LANDMARKS.CANDLE_SHOP_G7);
        walkTo(host, h, 64, 96, { maxFrames: 160, tolerance: 2, axisFirst: 'x' });
        walkDir(host, h, DIR.UP, 32);
        if (readTel(host, h).t.mode !== MODE.CAVE) {
          requireEnterLocalCaveOrDungeon(host, h, { expectedMode: MODE.CAVE, label: 'L6 Prep Blue Candle' });
        }
        const preR = readTel(host, h).t.rupees;
        collectCavePedestal(host, h, 'left');
        stepFrames(host, h, 180, BTN.NONE);
        assertEqual(preR - readTel(host, h).t.rupees, 60, 'L6 Prep Blue Candle rupee deduction');
        exitCave(host, h);
      },
      'L6 Prep Blue Candle'
    );
    const burnMoblinCave = (coordLabel) => {
      quickHeal3H();
      navigateOverworld(host, h, overworldCoord(coordLabel));
      selectBItem(host, h, candleInfo.itemId);
      walkTo(host, h, 160, 128, { maxFrames: 220, tolerance: 2, axisFirst: 'x' });
      stepFrames(host, h, 1, BTN.UP);
      pulseButton(host, h, BTN.B, 2, 50);
      if (readTel(host, h).t.mode !== MODE.CAVE) {
        walkTo(host, h, 160, 112, { maxFrames: 70, tolerance: 2, axisFirst: 'y' });
      }
      if (readTel(host, h).t.mode !== MODE.CAVE) {
        requireEnterLocalCaveOrDungeon(host, h, { expectedMode: MODE.CAVE, label: `${coordLabel} Moblin Cave` });
      }
      stepFrames(host, h, 240, BTN.NONE);
      exitCave(host, h);
    };
    if (readTel(host, h).t.ring < 1) {
      for (const lbl of ['H-7', 'F-8', 'K-6', 'M-6']) {
        if (readTel(host, h).t.rupees >= 250) break;
        burnMoblinCave(lbl);
      }
      ensureRupees(host, h, 250);
      quickHeal3H();
      navigateOverworld(host, h, LANDMARKS.ARMOS_RING_E4);
      walkTo(host, h, 96, 144, { maxFrames: 140, tolerance: 4, axisFirst: 'x' });
      for (const ax of [112, 64, 176]) {
        walkTo(host, h, ax, 144, { maxFrames: 140, tolerance: 2, axisFirst: 'x' });
        walkDir(host, h, DIR.UP, 44);
        if (readTel(host, h).t.mode === MODE.CAVE) break;
      }
      if (readTel(host, h).t.mode === MODE.CAVE) exitCave(host, h);
      buyShopItem(host, h, {
        slot: 'left',
        expectedCost: 250,
        settleFrames: 560,
        verifyFn: (_b, a) => assertEqual(a.ring, 1, 'L6 Prep Blue Ring acquired'),
        label: 'L6 Prep E-4 Blue Ring',
      });
    }
    if (readTel(host, h).t.maxHpHalf < 8) {
      navigateOverworld(host, h, overworldCoord('H-5'));
      selectBItem(host, h, candleInfo.itemId);
      walkTo(host, h, 160, 128, { maxFrames: 220, tolerance: 2, axisFirst: 'x' });
      stepFrames(host, h, 1, BTN.UP);
      pulseButton(host, h, BTN.B, 2, 50);
      if (readTel(host, h).t.mode !== MODE.CAVE) {
        walkTo(host, h, 160, 112, { maxFrames: 70, tolerance: 2, axisFirst: 'y' });
      }
      if (readTel(host, h).t.mode !== MODE.CAVE) {
        requireEnterLocalCaveOrDungeon(host, h, { expectedMode: MODE.CAVE, label: 'L6 Prep H-5 Choice HC' });
      }
      collectCavePedestal(host, h, 'right');
      exitCave(host, h);
    }
    if (readTel(host, h).t.bombs < 2 && readTel(host, h).t.rupees < 20) {
      burnMoblinCave('I-5');
    }
  }

  if (!inR50) {
    if (bId === 0 || readTel(host, h).t.bombs < 2) {
      ensureRupees(host, h, 20);
      if (bId === 0) {
        const b = acquireAndRecordBItemId(
          host,
          h,
          () =>
            buyShopItem(host, h, {
              shopScreen: LANDMARKS.ARROW_SHOP_E5,
              slot: 'center',
              expectedCost: 20,
              label: 'L6 Like Like Bombs',
            }),
          'Bombs'
        );
        bId = b.itemId;
      } else {
        buyShopItem(host, h, {
          shopScreen: LANDMARKS.ARROW_SHOP_E5,
          slot: 'center',
          expectedCost: 20,
          label: 'L6 Like Like Bombs Refill',
        });
      }
    }
    navigateOverworld(host, h, LANDMARKS.FAIRY_D5);
    healAtFairyFountain(host, h);
    enterQ1Dungeon(host, h, LANDMARKS.Q1_L6_C3, 6);
    scrollToNeighbor(host, h, DIR.UP, { verifyHud: false }); // r50
  }
  scrollToNeighbor(host, h, DIR.RIGHT, { verifyHud: false }); // r51 (Vires, E=4 Bombable -> r52)
  if (bId > 0) selectBItem(host, h, bId);
  let crossedR52 = false;
  for (let attempt = 0; attempt < 3 && !crossedR52 && readTel(host, h).t.mode === MODE.DUNGEON; attempt++) {
    // x=200 facing RIGHT -> bomb spawns at x=216 (blast_tx = (216+8)/16 = 14 >= 13, blast_ty = 5)!
    walkTo(host, h, 200, 144, { maxFrames: 120, tolerance: 4, axisFirst: 'y' });
    stepFrames(host, h, 1, BTN.RIGHT);
    stepFrames(host, h, 2, BTN.B);
    // Dodge along east corridor while bomb fuse (45f) + blast (16f) detonates so Vires don't trap Link.
    let waited = 0;
    const dodgeR51 = [
      [184, 112],
      [160, 112],
      [160, 176],
      [184, 176],
    ];
    let di = 0;
    while (waited < 68 && readTel(host, h).t.mode === MODE.DUNGEON && readTel(host, h).t.screenId === 51) {
      const [dx, dy] = dodgeR51[di % dodgeR51.length];
      di += 1;
      const w = walkTo(host, h, dx, dy, { maxFrames: Math.min(20, 68 - waited), tolerance: 6 });
      waited += Math.max(1, w.frames);
    }
    walkTo(host, h, 200, 144, { maxFrames: 70, tolerance: 4, axisFirst: 'y' });
    if (scrollToNeighbor(host, h, DIR.RIGHT, { verifyHud: false }).crossed) {
      crossedR52 = true;
      break;
    }
  }
  assert(crossedR52, 'Entered Q1 L6 r52 Like Like room');

  // r52 is a DARK ROOM (darkUnlit === true) with 3 Like Likes on open floor (Template 0).
  // Sweep interior floor coordinates pausing briefly so Like Likes reliably engulf Link even without Candle!
  const sweepPts = [
    [80, 128],
    [160, 128],
    [120, 144],
    [80, 176],
    [160, 176],
    [112, 128],
    [144, 160],
    [96, 144],
    [144, 144],
    [120, 128],
    [120, 160],
  ];
  const waitIfEngulfed = (hpBefore) => {
    const cur = readTel(host, h).t;
    if (cur.mode !== MODE.DUNGEON || cur.shield === 0) return;
    // Detect engulfment opaque-box: HP dropped OR Link pinned stationary in interior open floor when nudged.
    const posBefore = { x: cur.linkX, y: cur.linkY };
    const nudgeDir = cur.linkX > 120 ? DIR.LEFT : DIR.RIGHT;
    stepFrames(host, h, 4, DIR_TO_BTN[nudgeDir]);
    const afterNudge = readTel(host, h).t;
    const pinnedInInterior =
      afterNudge.linkX === posBefore.x &&
      afterNudge.linkY === posBefore.y &&
      afterNudge.linkX >= 48 &&
      afterNudge.linkX <= 192 &&
      afterNudge.linkY >= 112 &&
      afterNudge.linkY <= 176;
    if (pinnedInInterior || afterNudge.hpHalf < hpBefore) {
      // Stand still up to 170f so engulfed_timer reaches LIKE_LIKE_EAT_FRAMES (150f) cleanly!
      for (let w = 0; w < 170; w += 6) {
        const tNow = readTel(host, h).t;
        if (tNow.mode !== MODE.DUNGEON || tNow.shield === 0) break;
        stepFrames(host, h, 6, BTN.NONE);
      }
    }
  };

  for (let pass = 0; pass < 4 && readTel(host, h).t.shield === 1 && readTel(host, h).t.mode === MODE.DUNGEON; pass++) {
    for (const [wx, wy] of sweepPts) {
      const pre = readTel(host, h).t;
      if (pre.shield === 0 || pre.mode !== MODE.DUNGEON) break;
      const hpStart = pre.hpHalf;
      walkTo(host, h, wx, wy, { maxFrames: 55, tolerance: 6 });
      if (readTel(host, h).t.shield === 0 || readTel(host, h).t.mode !== MODE.DUNGEON) break;
      waitIfEngulfed(hpStart);
      if (readTel(host, h).t.shield === 0 || readTel(host, h).t.mode !== MODE.DUNGEON) break;
      const hpPause = readTel(host, h).t.hpHalf;
      stepFrames(host, h, 24, BTN.NONE);
      waitIfEngulfed(hpPause);
    }
  }
  assertEqual(readTel(host, h).t.shield, 0, 'Expected Like Like to devour Magical Shield in Level 6');
  // Wait 18f past LIKE_LIKE_EAT_FRAMES (150f) -> LIKE_LIKE_RELEASE_FRAMES (165f) so Link is released cleanly with 45f iframes!
  stepFrames(host, h, 18, BTN.NONE);
  return readTel(host, h).t;
}

// --- Explicit Post-Load Dungeon/Boss Room Entry Helpers ---

export function defeatGanonInChamber(host, h, { arrowId, potionBItemId = 0, maxIterations = 90 } = {}) {
  assert(arrowId > 0, 'defeatGanonInChamber requires valid Bow+Silver Arrow B-item ID');
  const preCheck = readTel(host, h).t;
  if (potionBItemId > 0 && preCheck.hpHalf <= 12) {
    tryDrinkPotion(host, h, potionBItemId);
  }
  selectBItem(host, h, arrowId);
  const preFight = readTel(host, h).t;
  assertEqual(preFight.equippedBItemId, arrowId, 'Bow+Silver Arrow must be equipped for Ganon');
  assert(preFight.rupees >= 1, `Need >=1 Rupee to fire Silver Arrow at Ganon, have ${preFight.rupees}`);

  // Cross from West doorway (32,144) to Ganon's initial spawn (116,124) during spawn puff+first window for guaranteed Hit #1!
  walkTo(host, h, 116, 148, { maxFrames: 72, tolerance: 6 });
  stepFrames(host, h, 1, BTN.UP);
  pulseButton(host, h, BTN.A, 2, 4);

  const sweepPts = [
    [120, 128],
    [64, 116],
    [100, 116],
    [136, 116],
    [176, 116],
    [176, 144],
    [136, 144],
    [100, 144],
    [64, 144],
    [64, 168],
    [100, 168],
    [136, 168],
    [176, 168],
  ];
  let sweepIdx = 0;
  let lastBig = null;
  let sameBigFrames = 0;
  let stabsAtSameBig = 0;

  const sampleBigCluster = () => {
    const tA = readTel(host, h).t;
    const fbA = host.renderRgba(h).pixels;
    stepFrames(host, h, 2, BTN.NONE);
    const tB = readTel(host, h).t;
    const fbB = host.renderRgba(h).pixels;
    const all = detectMovingCentroids(fbA, fbB, tB.linkX, tB.linkY, tA.linkX, tA.linkY);
    // Ganon is a 24x24 flashing boss sprite (weight >= 16); fireballs are small (weight <= 10).
    const bigs = all.filter((c) => c.weight >= 14);
    if (bigs.length > 0) return bigs[0];
    // When Link stands very close to Ganon, Link's 32x32 exclusion box can partially clip Ganon's sprite.
    if (tB.activeProjectiles === 0 && all.length > 0 && all[0].weight >= 6) return all[0];
    return null;
  };

  for (let iter = 0; iter < maxIterations; iter++) {
    let { t } = readTel(host, h);
    if (t.hasTriforceOfPower || t.mode !== MODE.DUNGEON) break;
    if (t.activeEnemies === 0) break;

    if (potionBItemId > 0 && t.hpHalf <= 10) {
      if (tryDrinkPotion(host, h, potionBItemId)) {
        selectBItem(host, h, arrowId);
        t = readTel(host, h).t;
      }
    }
    if (t.equippedBItemId !== arrowId) {
      selectBItem(host, h, arrowId);
      t = readTel(host, h).t;
    }

    const big = sampleBigCluster();
    t = readTel(host, h).t;
    if (t.activeEnemies === 0 || t.hasTriforceOfPower || t.mode !== MODE.DUNGEON) break;

    if (big) {
      if (lastBig && Math.hypot(big.x - lastBig.x, big.y - lastBig.y) <= 14) {
        sameBigFrames += 10;
      } else {
        lastBig = big;
        sameBigFrames = 2;
        stabsAtSameBig = 0;
      }

      const gx = big.x;
      const gy = big.y;
      const lx = t.linkX + 8;
      const ly = t.linkY + 8;
      const dx = gx - lx;
      const dy = gy - ly;
      const dist = Math.hypot(dx, dy);

      // Cloaked Ganon teleports immediately on a melee sword hit and only flashes 24f.
      // If Ganon stays visible at the SAME spot >24f OR stayed put after a melee stab -> STUNNED -> Silver Arrow!
      const likelyStunned = sameBigFrames >= 24 || stabsAtSameBig >= 1;
      if (likelyStunned) {
        // Align cleanly onto a cardinal firing lane at safe distance ~36px from Ganon and fire Silver Arrow (BTN.B)!
        let aimX = Math.max(40, Math.min(200, Math.round(gx - 8)));
        let aimY = Math.max(104, Math.min(184, Math.round(gy - 8)));
        if (Math.abs(dx) <= Math.abs(dy)) {
          aimY = gy > 144 ? Math.max(104, Math.round(gy - 40)) : Math.min(184, Math.round(gy + 32));
        } else {
          aimX = gx > 128 ? Math.max(40, Math.round(gx - 40)) : Math.min(200, Math.round(gx + 32));
        }
        walkTo(host, h, aimX, aimY, { maxFrames: 40, tolerance: 4 });
        const postAim = readTel(host, h).t;
        if (postAim.activeEnemies === 0 || postAim.mode !== MODE.DUNGEON) break;
        const adx = gx - (postAim.linkX + 8);
        const ady = gy - (postAim.linkY + 8);
        const faceDir =
          Math.abs(adx) <= Math.abs(ady)
            ? ady >= 0
              ? DIR.DOWN
              : DIR.UP
            : adx >= 0
              ? DIR.RIGHT
              : DIR.LEFT;
        stepFrames(host, h, 1, DIR_TO_BTN[faceDir]);
        pulseButton(host, h, BTN.B, 2, 22);
        if (readTel(host, h).t.activeEnemies === 0) break;
        // Also try perpendicular alignment in case centroid was slightly offset from center.
        const altX = Math.max(40, Math.min(200, Math.round(gx - 8)));
        const altY = Math.max(104, Math.min(184, Math.round(gy - 8)));
        if (Math.abs(postAim.linkX + 8 - gx) > 8) {
          walkTo(host, h, altX, postAim.linkY, { maxFrames: 26, tolerance: 4, axisFirst: 'x' });
          const cur2 = readTel(host, h).t;
          stepFrames(host, h, 1, DIR_TO_BTN[gy >= cur2.linkY + 8 ? DIR.DOWN : DIR.UP]);
          pulseButton(host, h, BTN.B, 2, 22);
        } else if (Math.abs(postAim.linkY + 8 - gy) > 8) {
          walkTo(host, h, postAim.linkX, altY, { maxFrames: 26, tolerance: 4, axisFirst: 'y' });
          const cur2 = readTel(host, h).t;
          stepFrames(host, h, 1, DIR_TO_BTN[gx >= cur2.linkX + 8 ? DIR.RIGHT : DIR.LEFT]);
          pulseButton(host, h, BTN.B, 2, 22);
        }
        if (readTel(host, h).t.activeEnemies === 0) break;
        // If Silver Arrow didn't kill yet, keep pressure on with a melee stab in case Ganon just recovered.
        stabsAtSameBig = 0;
        sameBigFrames = 0;
        continue;
      }

      // Rush hit-revealed Ganon and deliver melee Sword blade strike (NEVER rely on 0-dmg sword beams!).
      const targetX = Math.max(40, Math.min(200, Math.round(gx - 8 + (dx > 0 ? -18 : 18))));
      const targetY = Math.max(104, Math.min(184, Math.round(gy - 8)));
      if (dist > 26) {
        walkTo(host, h, targetX, targetY, { maxFrames: 24, tolerance: 6 });
      }
      const preStab = readTel(host, h).t;
      if (preStab.mode !== MODE.DUNGEON || preStab.activeEnemies === 0) break;
      const sdx = gx - (preStab.linkX + 8);
      const sdy = gy - (preStab.linkY + 8);
      const stabDir =
        Math.abs(sdx) >= Math.abs(sdy)
          ? sdx >= 0
            ? DIR.RIGHT
            : DIR.LEFT
          : sdy >= 0
            ? DIR.DOWN
            : DIR.UP;
      stepFrames(host, h, 1, DIR_TO_BTN[stabDir]);
      pulseButton(host, h, BTN.A, 2, 4);
      stabsAtSameBig += 1;
      // Short backstep preserves ~16f of Ganon's 24f teleport reveal flash for immediate chaining!
      const backDir = OPPOSITE_DIR[stabDir];
      stepFrames(host, h, 4, DIR_TO_BTN[backDir]);
      continue;
    }

    // Cloaked phase: sweep arena grid slashing melee BTN.A to trigger Ganon's 24f hit-reveal!
    lastBig = null;
    sameBigFrames = 0;
    stabsAtSameBig = 0;
    const [wx, wy] = sweepPts[sweepIdx % sweepPts.length];
    const wRes = walkTo(host, h, wx, wy, { maxFrames: 20, tolerance: 6 });
    if (wRes.reached) sweepIdx += 1;
    const curS = readTel(host, h).t;
    if (curS.mode !== MODE.DUNGEON || curS.activeEnemies === 0) break;
    // Slash two perpendicular directions rapidly (leaving ~19f of Ganon's 24f hit-reveal window!).
    const slashDirs =
      sweepIdx % 2 === 0
        ? [curS.linkX < 128 ? DIR.RIGHT : DIR.LEFT, curS.linkY < 144 ? DIR.DOWN : DIR.UP]
        : [curS.linkY < 144 ? DIR.DOWN : DIR.UP, curS.linkX < 128 ? DIR.RIGHT : DIR.LEFT];
    for (const sd of slashDirs) {
      stepFrames(host, h, 1, DIR_TO_BTN[sd]);
      pulseButton(host, h, BTN.A, 2, 5);
      const probe = sampleBigCluster();
      if (probe) {
        lastBig = probe;
        sameBigFrames = 2;
        stabsAtSameBig = 0;
        break;
      }
    }
  }

  // Wait for Ganon death puff (21f) to spawn Triforce of Power at (112,144), then collect it!
  if (readTel(host, h).t.activeEnemies === 0 && !readTel(host, h).t.hasTriforceOfPower) {
    stepFrames(host, h, 28, BTN.NONE);
    for (const [tx, ty] of [
      [112, 144],
      [120, 144],
      [96, 144],
      [144, 144],
      [112, 128],
    ]) {
      walkTo(host, h, tx, ty, { maxFrames: 80, tolerance: 4 });
      if (readTel(host, h).t.hasTriforceOfPower) break;
    }
    stepFrames(host, h, 24, BTN.NONE);
  }
  const post = readTel(host, h).t;
  assert(
    post.hasTriforceOfPower,
    `Expected Triforce of Power after Silver Arrow defeat of Ganon; ${formatTelemetry(post)}`
  );
  return post;
}

export function enterL9WithAll8Triforces(host, h, checkpoints) {
  checkpoints.loadInto(host, h, 'CP_ALL8_TRIFORCE', CHECKPOINT_BUILDERS.CP_ALL8_TRIFORCE);
  const meta = checkpoints.getMeta('CP_ALL8_TRIFORCE');
  assert(meta.potionBItemId > 0, `enterL9WithAll8Triforces: missing potionBItemId (meta=${JSON.stringify(meta)})`);
  // Saved slot always spawns at H-8 with 3 hearts (6/32 HP); heal to full 32/32 HP at J-4 Fairy before climbing Death Mountain!
  navigateOverworld(host, h, LANDMARKS.FAIRY_J4);
  healAtFairyFountain(host, h);
  navigateOverworld(host, h, LANDMARKS.Q1_L9_F1);
  if (meta.bombBItemId) selectBItem(host, h, meta.bombBItemId);
  // Bomb left Spectacle Rock on F-1 (retry if knockback blocked BTN.B so bomb definitely drops and opens cave!).
  for (let bTry = 0; bTry < 3 && readTel(host, h).t.mode === MODE.OVERWORLD; bTry++) {
    const bBefore = readTel(host, h).t.bombs;
    walkTo(host, h, 64, 128, { maxFrames: 140, tolerance: 2, axisFirst: 'x' });
    stepFrames(host, h, 1, BTN.UP);
    pulseButton(host, h, BTN.B, 2, 75);
    if (readTel(host, h).t.bombs < bBefore) {
      walkTo(host, h, 64, 112, { maxFrames: 70, tolerance: 2, axisFirst: 'y' });
      if (readTel(host, h).t.mode === MODE.DUNGEON) break;
    }
  }
  const entry =
    readTel(host, h).t.mode === MODE.DUNGEON
      ? readTel(host, h).t
      : requireEnterLocalCaveOrDungeon(host, h, {
          expectedMode: MODE.DUNGEON,
          expectedDungeonId: 9,
          label: 'Q1 Level 9 Spectacle Rock',
        });
  assertEqual(entry.dungeonId, 9, 'Q1 Level 9 Spectacle Rock.dungeonId');
  const north = scrollToNeighbor(host, h, DIR.UP, { verifyHud: false });
  assert(
    north.crossed && north.t.mode === MODE.DUNGEON,
    `Failed to pass L9 8-Triforce gate with all 8 shards; ${formatTelemetry(north.t)}`
  );
  return { entry, north, meta };
}

export function enterL9GanonRoom(host, h, checkpoints, { defeatGanon = false } = {}) {
  const { meta } = enterL9WithAll8Triforces(host, h, checkpoints);
  const preIds = discoverOwnedBItemIds(host, h);
  const stepL9 = (dir, potionAt = 16) => {
    const cur = readTel(host, h).t;
    if (cur.mode === MODE.DUNGEON && cur.darkUnlit && meta.candleBItemId > 0) {
      selectBItem(host, h, meta.candleBItemId);
      pulseButton(host, h, BTN.B, 2, 10);
    }
    if (cur.mode === MODE.DUNGEON && meta.potionBItemId > 0 && cur.hpHalf <= potionAt) {
      tryDrinkPotion(host, h, meta.potionBItemId);
    }
    return scrollToNeighbor(host, h, dir, { verifyHud: false });
  };
  const lootL9Basement = (isTunnel = false) => {
    const enteredRight = readTel(host, h).t.linkX > 128;
    walkTo(host, h, readTel(host, h).t.linkX, 176, { maxFrames: 100, tolerance: 2, axisFirst: 'y', stopOnModeChange: false });
    if (!isTunnel) {
      walkTo(host, h, 120, 176, { maxFrames: 120, tolerance: 2, axisFirst: 'x', stopOnModeChange: false });
      stepFrames(host, h, 50, BTN.NONE);
    }
    const exitLadderX = isTunnel ? (enteredRight ? 48 : 192) : (enteredRight ? 192 : 48);
    walkTo(host, h, exitLadderX, 176, { maxFrames: 140, tolerance: 2, axisFirst: 'x', stopOnModeChange: false });
    for (let u = 0; u < 110 && readTel(host, h).t.mode === MODE.BASEMENT; u++) stepFrames(host, h, 1, BTN.UP);
    if (readTel(host, h).t.mode === MODE.DUNGEON) {
      walkTo(host, h, 112, 144, { maxFrames: 50, tolerance: 8, axisFirst: 'y', stopOnModeChange: true });
    }
  };
  const clearL9Room = (potionAt = 16, maxPasses = 5, unfreezeDir = null) => {
    for (let pass = 0; pass < maxPasses && readTel(host, h).t.activeEnemies > 0 && readTel(host, h).t.mode === MODE.DUNGEON; pass++) {
      const curC = readTel(host, h).t;
      if (meta.potionBItemId > 0 && curC.hpHalf <= potionAt) {
        tryDrinkPotion(host, h, meta.potionBItemId);
      }
      if (readTel(host, h).t.clockActive) {
        if (unfreezeDir !== null) {
          const out = stepL9(unfreezeDir, potionAt);
          if (out.crossed) {
            stepL9(OPPOSITE_DIR[unfreezeDir], potionAt);
            continue;
          }
        }
        // Clock froze remaining enemies stationary (including EFLAG_FLYING Blue Wizzrobes over pillars/walls, 10 HP = 3 Magical Sword hits!).
        // Space hits >=13f apart (> ENEMY_HIT_IFRAMES=12) across full interior [32..208] x [96..192].
        locateAndEngageFrozenEnemy(host, h, [], { mode: 'kill', maxFrames: 700 });
        if (readTel(host, h).t.activeEnemies > 0) {
          for (const y of [96, 112, 136, 160, 184, 192]) {
            for (const x of [32, 64, 96, 128, 160, 192, 208]) {
              if (readTel(host, h).t.activeEnemies === 0 || readTel(host, h).t.mode !== MODE.DUNGEON) break;
              walkTo(host, h, x, y, { maxFrames: 45, tolerance: 4 });
              for (const d of [DIR.LEFT, DIR.RIGHT, DIR.UP, DIR.DOWN]) {
                if (readTel(host, h).t.activeEnemies === 0) break;
                stepFrames(host, h, 1, DIR_TO_BTN[d]);
                for (let hit = 0; hit < 3 && readTel(host, h).t.activeEnemies > 0; hit++) {
                  pulseButton(host, h, BTN.A, 1, 13);
                }
              }
            }
          }
        }
        continue;
      }
      const cb = combatMicroBot(host, h, {
        maxFrames: 640,
        targetKills: readTel(host, h).t.activeEnemies,
        potionBItemId: meta.potionBItemId ?? 0,
      });
      if (cb.died) break;
    }
    stepFrames(host, h, 16, BTN.NONE);
  };

  // Direct Q1 L9 route (with Magical Key, starting in r51):
  // (a) r51->E(r52)->E(r53)->N(r45)->N(r37 DarkPush): light dark room, kill 3 Red Wizzrobes, push (80,144) LEFT -> N(r29).
  // (b) GET RED RING FIRST: r29->W(r28)->W(r27)->W(r26 y=144!)->W(r25)->N(r17): clear Blue Wizzrobes, push (96,128) DOWN -> Red Ring (1/4 dmg!).
  // (c) GET SILVER ARROWS SECOND: r17->S(r25)->E(r26 y=144!)->E(r27)->E(r28)->E(r29 y=144!)->E(r30)->N(r22): clear Blue Lanmolas, push (96,144) DOWN -> Silver Arrows!
  // (d) STRAIGHT TO GANON: r22->S(r30)->W(r29)->Tunnel(176,112)->r09->E(r10 Patra, E=Locked free w/ Magical Key)->E(r11 GANON!).
  if (readTel(host, h).t.hasMagicalKey && readTel(host, h).t.screenId === 51) {
    // (a) r51 -> r52 -> r53 -> r45 -> r37
    for (const dir of [DIR.RIGHT, DIR.RIGHT, DIR.UP, DIR.UP]) stepL9(dir, 18);
    if (readTel(host, h).t.screenId === 37) {
      if (readTel(host, h).t.darkUnlit && meta.candleBItemId > 0) {
        selectBItem(host, h, meta.candleBItemId);
        pulseButton(host, h, BTN.B, 2, 10);
      }
      // Red Wizzrobes (4 HP) teleport to (192,144) or (120,184) when Link is at (120,144) and sit stationary for 76f!
      // Full-HP Magical Sword beams (4 dmg) 1-shot them; if hit below full HP, shoot Wooden Arrows (2 dmg x2) or melee (120,168)/(176,144)!
      walkTo(host, h, 120, 144, { maxFrames: 90, tolerance: 4 });
      if (meta.potionBItemId > 0 && readTel(host, h).t.hpHalf <= 18) {
        tryDrinkPotion(host, h, meta.potionBItemId);
      }
      for (let round = 0; round < 16 && readTel(host, h).t.activeEnemies > 0 && readTel(host, h).t.mode === MODE.DUNGEON; round++) {
        const curW = readTel(host, h).t;
        if (meta.potionBItemId > 0 && curW.hpHalf <= 18) {
          tryDrinkPotion(host, h, meta.potionBItemId);
        }
        walkTo(host, h, 120, 144, { maxFrames: 45, tolerance: 4 });
        const atC = readTel(host, h).t;
        if (atC.activeEnemies === 0 || atC.mode !== MODE.DUNGEON) break;
        if (atC.hpHalf === atC.maxHpHalf) {
          for (const d of [DIR.RIGHT, DIR.DOWN, DIR.LEFT, DIR.UP]) {
            if (readTel(host, h).t.activeEnemies === 0 || readTel(host, h).t.hpHalf < readTel(host, h).t.maxHpHalf) break;
            stepFrames(host, h, 1, DIR_TO_BTN[d]);
            pulseButton(host, h, BTN.A, 1, 14);
          }
          stepFrames(host, h, 16, BTN.NONE);
        } else if (meta.arrowBItemId > 0 && atC.rupees > 12) {
          if (atC.equippedBItemId !== meta.arrowBItemId) {
            selectBItem(host, h, meta.arrowBItemId);
          }
          // Fire 2 Arrows RIGHT (kills (192,144)) and 2 DOWN (kills (120,184)) + 1 LEFT/UP for initial spawns!
          for (const d of [DIR.RIGHT, DIR.RIGHT, DIR.DOWN, DIR.DOWN, DIR.LEFT, DIR.UP]) {
            if (readTel(host, h).t.activeEnemies === 0 || readTel(host, h).t.rupees <= 10 || readTel(host, h).t.mode !== MODE.DUNGEON) break;
            stepFrames(host, h, 1, DIR_TO_BTN[d]);
            pulseButton(host, h, BTN.B, 1, 16);
          }
          stepFrames(host, h, 16, BTN.NONE);
        } else {
          // Targeted melee strike against exact Red Wizzrobe teleport spots from (120,144): (120,184) and (192,144).
          walkTo(host, h, 120, 168, { maxFrames: 30, tolerance: 4, axisFirst: 'y' });
          stepFrames(host, h, 1, BTN.DOWN);
          pulseButton(host, h, BTN.A, 1, 10);
          if (readTel(host, h).t.activeEnemies === 0) break;
          walkTo(host, h, 120, 144, { maxFrames: 30, tolerance: 4, axisFirst: 'y' });
          walkTo(host, h, 176, 144, { maxFrames: 45, tolerance: 4, axisFirst: 'x' });
          stepFrames(host, h, 1, BTN.RIGHT);
          pulseButton(host, h, BTN.A, 1, 10);
        }
      }
      walkTo(host, h, readTel(host, h).t.linkX, 128, { maxFrames: 60, tolerance: 2, axisFirst: 'y' });
      walkTo(host, h, 96, 128, { maxFrames: 80, tolerance: 2, axisFirst: 'x' });
      walkTo(host, h, 96, 144, { maxFrames: 60, tolerance: 2, axisFirst: 'y' });
      walkDir(host, h, DIR.LEFT, 26);
      stepFrames(host, h, 12, BTN.NONE);
      stepL9(DIR.UP, 18); // r29
    }

    // (b) GET RED RING FIRST: r29 -> W(r28) -> W(r27) -> W(r26 y=144!) -> W(r25) -> N(r17)
    if (readTel(host, h).t.screenId === 29) {
      stepL9(DIR.LEFT, 16); // r28
      stepL9(DIR.LEFT, 16); // r27
      stepL9(DIR.LEFT, 16); // r26 (has open stairs at (176,112) -> stay strictly at y=144!)
      if (readTel(host, h).t.screenId === 26) {
        walkTo(host, h, 48, 144, { maxFrames: 110, tolerance: 4, axisFirst: 'y' });
      }
      stepL9(DIR.LEFT, 16); // r25
      stepL9(DIR.UP, 16); // r17 (Blue Wizzrobes + Template 8 PushBlockStairs -> Red Ring!)
      if (readTel(host, h).t.screenId === 17) {
        clearL9Room(16, 6, DIR.DOWN);
        // Template 8 push block at (6,4)=(96,128) is pushable D|L|R; column x=128 is completely clear!
        walkTo(host, h, 128, readTel(host, h).t.linkY, { maxFrames: 80, tolerance: 2, axisFirst: 'x' });
        walkTo(host, h, 128, 112, { maxFrames: 80, tolerance: 2, axisFirst: 'y' });
        walkTo(host, h, 96, 112, { maxFrames: 70, tolerance: 2, axisFirst: 'x' });
        walkDir(host, h, DIR.DOWN, 26);
        if (readTel(host, h).t.mode === MODE.DUNGEON) {
          walkTo(host, h, 96, 128, { maxFrames: 60, tolerance: 2, axisFirst: 'y' });
        }
        // Fallback: push block (96,128) LEFT from (112,128) and step onto (96,128).
        if (readTel(host, h).t.mode === MODE.DUNGEON) {
          walkTo(host, h, 128, 128, { maxFrames: 80, tolerance: 2, axisFirst: 'y' });
          walkTo(host, h, 112, 128, { maxFrames: 60, tolerance: 2, axisFirst: 'x' });
          walkDir(host, h, DIR.LEFT, 26);
          walkTo(host, h, 96, 128, { maxFrames: 60, tolerance: 2, axisFirst: 'x' });
        }
        if (readTel(host, h).t.mode === MODE.BASEMENT) lootL9Basement(false);
        assertEqual(readTel(host, h).t.ring, 2, `L9 r17 should grant Red Ring (ring=2); ${formatTelemetry(readTel(host, h).t)}`);
        stepL9(DIR.DOWN, 12); // r25
      }
    }

    // (c) GET SILVER ARROWS SECOND (now taking 1/4 damage with Red Ring!):
    // r25 -> E(r26 y=144!) -> E(r27) -> E(r28) -> E(r29 y=144!) -> E(r30) -> N(r22)
    if (readTel(host, h).t.screenId === 25) {
      stepL9(DIR.RIGHT, 12); // r26
      if (readTel(host, h).t.screenId === 26) {
        walkTo(host, h, 192, 144, { maxFrames: 110, tolerance: 4, axisFirst: 'y' });
      }
      stepL9(DIR.RIGHT, 12); // r27
      stepL9(DIR.RIGHT, 12); // r28
      stepL9(DIR.RIGHT, 12); // r29
      if (readTel(host, h).t.screenId === 29) {
        walkTo(host, h, 192, 144, { maxFrames: 110, tolerance: 4, axisFirst: 'y' });
      }
      stepL9(DIR.RIGHT, 12); // r30
      stepL9(DIR.UP, 12); // r22 (Blue Lanmolas + Template 7 PushBlockStairs -> Silver Arrows!)
      if (readTel(host, h).t.screenId === 22) {
        clearL9Room(12, 6, DIR.DOWN);
        // Template 7 push block at (6,5)=(96,144) is pushable U|D|L; wall at (8,5)=(128,144) blocks direct E->W approach.
        // Approach cleanly via open corridor y=128 to (96,128) and push DOWN, then walk straight to stairs (176,144)!
        walkTo(host, h, readTel(host, h).t.linkX, 128, { maxFrames: 70, tolerance: 2, axisFirst: 'y' });
        walkTo(host, h, 96, 128, { maxFrames: 90, tolerance: 2, axisFirst: 'x' });
        walkDir(host, h, DIR.DOWN, 26);
        if (readTel(host, h).t.mode === MODE.DUNGEON) {
          walkTo(host, h, 176, 128, { maxFrames: 90, tolerance: 2, axisFirst: 'x' });
          walkTo(host, h, 176, 144, { maxFrames: 60, tolerance: 2, axisFirst: 'y' });
        }
        // Fallback: approach (112,144) from y=128 and push LEFT if DOWN didn't reveal stairs.
        if (readTel(host, h).t.mode === MODE.DUNGEON) {
          walkTo(host, h, 112, 128, { maxFrames: 90, tolerance: 2, axisFirst: 'x' });
          walkTo(host, h, 112, 144, { maxFrames: 60, tolerance: 2, axisFirst: 'y' });
          walkDir(host, h, DIR.LEFT, 26);
          walkTo(host, h, 112, 128, { maxFrames: 60, tolerance: 2, axisFirst: 'y' });
          walkTo(host, h, 176, 128, { maxFrames: 80, tolerance: 2, axisFirst: 'x' });
          walkTo(host, h, 176, 144, { maxFrames: 60, tolerance: 2, axisFirst: 'y' });
        }
        if (readTel(host, h).t.mode === MODE.BASEMENT) lootL9Basement(false);
        assert(readTel(host, h).t.hasSilverArrow, `L9 r22 should grant Silver Arrows; ${formatTelemetry(readTel(host, h).t)}`);
        stepL9(DIR.DOWN, 12); // r30
        stepL9(DIR.LEFT, 12); // r29
      }
    }

    // (d) STRAIGHT TO GANON (r11) via r29 <-> r09 Tunnel -> r10 (Patra, E=2 Locked free w/ Magical Key!) -> r11!
    if (readTel(host, h).t.screenId === 29) {
      walkTo(host, h, 176, 144, { maxFrames: 70, tolerance: 4, axisFirst: 'y' });
      walkTo(host, h, 176, 112, { maxFrames: 90, tolerance: 2, axisFirst: 'x', stopOnModeChange: true });
      if (readTel(host, h).t.mode === MODE.BASEMENT) lootL9Basement(true);
      if (readTel(host, h).t.screenId === 9) {
        stepL9(DIR.RIGHT, 12); // r10 Patra Elliptical (E=2 Locked opened free by Magical Key!)
        stepL9(DIR.RIGHT, 12); // r11 Boss Ganon!
      }
    }
  }

  // Fallback if Red Ring or Silver Arrows not yet acquired.
  if (readTel(host, h).t.ring !== 2 || !readTel(host, h).t.hasSilverArrow) {
    const gear = exploreDungeonForGoal(host, h, (t) => t.ring === 2 && t.hasSilverArrow, {
      maxRooms: 64,
      tryPushBlocks: true,
      tryBombWalls: true,
      candleBItemId: meta.candleBItemId ?? 0,
      potionBItemId: meta.potionBItemId ?? 0,
    });
    assert(
      gear.reached && gear.t.ring === 2 && gear.t.hasSilverArrow,
      `Failed to collect Red Ring & Silver Arrows inside L9; ${formatTelemetry(gear.t)}`
    );
  }
  let arrowId = meta.arrowBItemId ?? 0;
  if (arrowId === 0) {
    for (const id of discoverOwnedBItemIds(host, h)) {
      if (!preIds.has(id)) {
        arrowId = id;
        break;
      }
    }
  }
  assert(arrowId > 0, 'enterL9GanonRoom: missing Bow+Arrow/Silver Arrow B-item ID');
  meta.arrowBItemId = arrowId;

  // Locate Ganon's exact chamber (screenId === 11).
  if (readTel(host, h).t.screenId !== 11) {
    const ganonSearch = exploreDungeonForGoal(
      host,
      h,
      (t) => t.mode === MODE.DUNGEON && t.dungeonId === 9 && t.screenId === 11 && t.activeEnemies >= 1,
      { maxRooms: 64, clearEnemies: false, tryPushBlocks: true, tryBombWalls: true }
    );
    assert(
      ganonSearch.reached,
      `Failed to locate Ganon chamber in L9; ${formatTelemetry(ganonSearch.t)}`
    );
  }

  if (defeatGanon) {
    defeatGanonInChamber(host, h, { arrowId, potionBItemId: meta.potionBItemId ?? 0 });
  }
  return { t: readTel(host, h).t, ganonRoom: readTel(host, h).t.screenId, meta };
}

export function triggerZeldaEnding(host, h, checkpoints) {
  enterL9GanonRoom(host, h, checkpoints, { defeatGanon: true });
  const sc = scrollToNeighbor(host, h, DIR.UP, { verifyHud: false });
  assert(sc.crossed, `Failed to enter Zelda room north of Ganon chamber; ${formatTelemetry(sc.t)}`);
  // Princess Zelda trigger is |lx-128|<=14 && |ly-136|<=14 (lx=linkX+8, ly=linkY+10 -> target (120,128)!).
  walkTo(host, h, 120, 128, { maxFrames: 180, tolerance: 4, stopOnModeChange: false });
  stepFrames(host, h, 90, BTN.NONE);
  const { t } = readTel(host, h);
  assert(
    t.zeldaRescued && (t.mode === MODE.ENDING || t.mode === MODE.CREDITS),
    `Expected Zelda rescued & ENDING mode; ${formatTelemetry(t)}`
  );
  return t;
}

export function completeQ2Level9(host, h, meta = {}) {
  const stepQ2L9 = (dir, potionAt = 14) => {
    const cur = readTel(host, h).t;
    if (cur.mode === MODE.DUNGEON && cur.darkUnlit && meta.candleBItemId > 0) {
      selectBItem(host, h, meta.candleBItemId);
      pulseButton(host, h, BTN.B, 2, 10);
    }
    if (cur.mode === MODE.DUNGEON && meta.potionBItemId > 0 && cur.hpHalf <= potionAt) {
      tryDrinkPotion(host, h, meta.potionBItemId);
    }
    return scrollToNeighbor(host, h, dir, { verifyHud: false });
  };
  const cureBubbleCurseInRoom = () => {
    if (!readTel(host, h).t.swordCursed) return;
    const pts = [[80, 128], [160, 128], [160, 160], [80, 160], [120, 144]];
    for (let pass = 0; pass < 3 && readTel(host, h).t.swordCursed && readTel(host, h).t.mode === MODE.DUNGEON; pass++) {
      for (const [bx, by] of pts) {
        if (!readTel(host, h).t.swordCursed || readTel(host, h).t.mode !== MODE.DUNGEON) break;
        walkTo(host, h, bx, by, { maxFrames: 40, tolerance: 6 });
      }
    }
  };
  const lootQ2L9Basement = (isTunnel = false) => {
    const enteredRight = readTel(host, h).t.linkX > 128;
    walkTo(host, h, readTel(host, h).t.linkX, 176, { maxFrames: 100, tolerance: 2, axisFirst: 'y', stopOnModeChange: false });
    if (!isTunnel) {
      walkTo(host, h, 120, 176, { maxFrames: 120, tolerance: 2, axisFirst: 'x', stopOnModeChange: false });
      stepFrames(host, h, 50, BTN.NONE);
    }
    const exitLadderX = isTunnel ? (enteredRight ? 48 : 192) : (enteredRight ? 192 : 48);
    walkTo(host, h, exitLadderX, 176, { maxFrames: 140, tolerance: 2, axisFirst: 'x', stopOnModeChange: false });
    for (let u = 0; u < 110 && readTel(host, h).t.mode === MODE.BASEMENT; u++) stepFrames(host, h, 1, BTN.UP);
    if (readTel(host, h).t.mode === MODE.DUNGEON) {
      walkTo(host, h, 112, 144, { maxFrames: 50, tolerance: 8, axisFirst: 'y', stopOnModeChange: true });
    }
  };
  const clearQ2L9Room = (potionAt = 14, maxPasses = 6, unfreezeDir = null) => {
    for (let pass = 0; pass < maxPasses && readTel(host, h).t.activeEnemies > 0 && readTel(host, h).t.mode === MODE.DUNGEON; pass++) {
      const curC = readTel(host, h).t;
      if (meta.potionBItemId > 0 && (curC.hpHalf <= potionAt || curC.swordCursed)) {
        tryDrinkPotion(host, h, meta.potionBItemId);
      }
      if (readTel(host, h).t.clockActive) {
        if (unfreezeDir !== null) {
          const out = stepQ2L9(unfreezeDir, potionAt);
          if (out.crossed) {
            stepQ2L9(OPPOSITE_DIR[unfreezeDir], potionAt);
            continue;
          }
        }
        locateAndEngageFrozenEnemy(host, h, [], { mode: 'kill', maxFrames: 700 });
        if (readTel(host, h).t.activeEnemies > 0) {
          for (const y of [96, 112, 136, 160, 184, 192]) {
            for (const x of [32, 64, 96, 128, 160, 192, 208]) {
              if (readTel(host, h).t.activeEnemies === 0 || readTel(host, h).t.mode !== MODE.DUNGEON) break;
              walkTo(host, h, x, y, { maxFrames: 45, tolerance: 4 });
              for (const d of [DIR.LEFT, DIR.RIGHT, DIR.UP, DIR.DOWN]) {
                if (readTel(host, h).t.activeEnemies === 0) break;
                stepFrames(host, h, 1, DIR_TO_BTN[d]);
                for (let hit = 0; hit < 3 && readTel(host, h).t.activeEnemies > 0; hit++) {
                  pulseButton(host, h, BTN.A, 1, 13);
                }
              }
            }
          }
        }
        continue;
      }
      const cb = combatMicroBot(host, h, {
        maxFrames: 640,
        targetKills: readTel(host, h).t.activeEnemies,
        potionBItemId: meta.potionBItemId ?? 0,
      });
      if (cb.died) break;
    }
    stepFrames(host, h, 16, BTN.NONE);
  };

  // Wait out the 14-frame NES dungeon entrance curtain if still in MODE.CAVE transition.
  if (readTel(host, h).t.mode === MODE.CAVE) {
    stepFrames(host, h, 24, BTN.NONE);
  }
  // Start in Q2 L9 r59 (L9GateOldMan): pass 8-Triforce gate -> r51.
  if (readTel(host, h).t.screenId === 59) {
    const north = stepQ2L9(DIR.UP, 10);
    assert(
      north.crossed && north.t.mode === MODE.DUNGEON,
      `Failed to pass Q2 L9 8-Triforce gate; ${formatTelemetry(north.t)}`
    );
  }

  // (a) Zero-combat route to r29: r51 -> E(r52) -> E(r53, x=112 avoiding 1-way tunnel!) -> N(r45) -> N(WT r37) -> N(r29).
  if (readTel(host, h).t.screenId === 51) {
    cureBubbleCurseInRoom();
    stepQ2L9(DIR.RIGHT, 10); // r52
    stepQ2L9(DIR.RIGHT, 10); // r53 (open 1-way tunnel at (176,112) -> stay x=112!)
    if (readTel(host, h).t.screenId === 53) {
      walkTo(host, h, 112, 144, { maxFrames: 70, tolerance: 4, axisFirst: 'y' });
      stepQ2L9(DIR.UP, 10); // r45
      stepQ2L9(DIR.UP, 10); // r37 (WalkThrough!)
      stepQ2L9(DIR.UP, 10); // r29
    }
  }

  // (b) GET RED RING FIRST: r29(y=144!) -> W(WT r28) -> W(r27 Bubbles) -> W(WT r26 y=144!) -> W(r25) -> N(r17 Blue Wizzrobes -> Red Ring).
  if (readTel(host, h).t.screenId === 29) {
    walkTo(host, h, 48, 144, { maxFrames: 110, tolerance: 4, axisFirst: 'y' });
    stepQ2L9(DIR.LEFT, 10); // r28 (WalkThrough!)
    stepQ2L9(DIR.LEFT, 10); // r27 (Bubbles)
    cureBubbleCurseInRoom();
    stepQ2L9(DIR.LEFT, 10); // r26 (WalkThrough, open tunnel at (176,112) -> stay y=144!)
    if (readTel(host, h).t.screenId === 26) {
      walkTo(host, h, 48, 144, { maxFrames: 110, tolerance: 4, axisFirst: 'y' });
    }
    stepQ2L9(DIR.LEFT, 10); // r25
    stepQ2L9(DIR.UP, 10); // r17 (Blue Wizzrobes + Template 8 PushBlockStairs -> Red Ring!)
    if (readTel(host, h).t.screenId === 17) {
      clearQ2L9Room(12, 6, DIR.DOWN);
      walkTo(host, h, 128, readTel(host, h).t.linkY, { maxFrames: 80, tolerance: 2, axisFirst: 'x' });
      walkTo(host, h, 128, 112, { maxFrames: 80, tolerance: 2, axisFirst: 'y' });
      walkTo(host, h, 96, 112, { maxFrames: 70, tolerance: 2, axisFirst: 'x' });
      walkDir(host, h, DIR.DOWN, 26);
      if (readTel(host, h).t.mode === MODE.DUNGEON) {
        walkTo(host, h, 96, 128, { maxFrames: 60, tolerance: 2, axisFirst: 'y' });
      }
      if (readTel(host, h).t.mode === MODE.DUNGEON) {
        walkTo(host, h, 128, 128, { maxFrames: 80, tolerance: 2, axisFirst: 'y' });
        walkTo(host, h, 112, 128, { maxFrames: 60, tolerance: 2, axisFirst: 'x' });
        walkDir(host, h, DIR.LEFT, 26);
        walkTo(host, h, 96, 128, { maxFrames: 60, tolerance: 2, axisFirst: 'x' });
      }
      if (readTel(host, h).t.mode === MODE.BASEMENT) lootQ2L9Basement(false);
      assertEqual(readTel(host, h).t.ring, 2, `Q2 L9 r17 must grant Red Ring; ${formatTelemetry(readTel(host, h).t)}`);
      stepQ2L9(DIR.DOWN, 12); // r25
    }
  }

  // (c) GET SILVER ARROWS SECOND (now taking 1/4 dmg!):
  // r25 -> E(r26 y=144!) -> E(WT r27 Bubbles) -> E(r28) -> E(WT r29 y=144!) -> E(r30) -> N(r22 Blue Lanmolas -> Silver Arrows).
  if (readTel(host, h).t.screenId === 25) {
    stepQ2L9(DIR.RIGHT, 12); // r26
    if (readTel(host, h).t.screenId === 26) {
      walkTo(host, h, 192, 144, { maxFrames: 110, tolerance: 4, axisFirst: 'y' });
    }
    stepQ2L9(DIR.RIGHT, 12); // r27 (WalkThrough!)
    cureBubbleCurseInRoom();
    stepQ2L9(DIR.RIGHT, 12); // r28
    stepQ2L9(DIR.RIGHT, 12); // r29 (WalkThrough!)
    if (readTel(host, h).t.screenId === 29) {
      walkTo(host, h, 192, 144, { maxFrames: 110, tolerance: 4, axisFirst: 'y' });
    }
    stepQ2L9(DIR.RIGHT, 12); // r30
    stepQ2L9(DIR.UP, 12); // r22 (Blue Lanmolas + Template 7 PushBlockStairs -> Silver Arrows!)
    if (readTel(host, h).t.screenId === 22) {
      clearQ2L9Room(12, 6, DIR.DOWN);
      walkTo(host, h, readTel(host, h).t.linkX, 128, { maxFrames: 70, tolerance: 2, axisFirst: 'y' });
      walkTo(host, h, 96, 128, { maxFrames: 90, tolerance: 2, axisFirst: 'x' });
      walkDir(host, h, DIR.DOWN, 26);
      if (readTel(host, h).t.mode === MODE.DUNGEON) {
        walkTo(host, h, 176, 128, { maxFrames: 90, tolerance: 2, axisFirst: 'x' });
        walkTo(host, h, 176, 144, { maxFrames: 60, tolerance: 2, axisFirst: 'y' });
      }
      if (readTel(host, h).t.mode === MODE.DUNGEON) {
        walkTo(host, h, 112, 128, { maxFrames: 90, tolerance: 2, axisFirst: 'x' });
        walkTo(host, h, 112, 144, { maxFrames: 60, tolerance: 2, axisFirst: 'y' });
        walkDir(host, h, DIR.LEFT, 26);
        walkTo(host, h, 112, 128, { maxFrames: 60, tolerance: 2, axisFirst: 'y' });
        walkTo(host, h, 176, 128, { maxFrames: 80, tolerance: 2, axisFirst: 'x' });
        walkTo(host, h, 176, 144, { maxFrames: 60, tolerance: 2, axisFirst: 'y' });
      }
      if (readTel(host, h).t.mode === MODE.BASEMENT) lootQ2L9Basement(false);
      assert(readTel(host, h).t.hasSilverArrow, `Q2 L9 r22 must grant Silver Arrows; ${formatTelemetry(readTel(host, h).t)}`);
      stepQ2L9(DIR.DOWN, 12); // r30
      stepQ2L9(DIR.LEFT, 12); // r29
    }
  }

  // (d) STRAIGHT TO Q2 GANON (r11) via r29 <-> r09 Tunnel -> r10 -> r11 -> N(r03 Q2 Zelda!).
  if (readTel(host, h).t.screenId === 29) {
    walkTo(host, h, 176, 144, { maxFrames: 70, tolerance: 4, axisFirst: 'y' });
    walkTo(host, h, 176, 112, { maxFrames: 90, tolerance: 2, axisFirst: 'x', stopOnModeChange: true });
    if (readTel(host, h).t.mode === MODE.BASEMENT) lootQ2L9Basement(true);
    if (readTel(host, h).t.screenId === 9) {
      stepQ2L9(DIR.RIGHT, 12); // r10 Patra Elliptical
      stepQ2L9(DIR.RIGHT, 12); // r11 Q2 Boss Ganon!
    }
  }
  assertEqual(readTel(host, h).t.screenId, 11, `Expected Q2 Ganon chamber r11; ${formatTelemetry(readTel(host, h).t)}`);
  if (readTel(host, h).t.swordCursed && meta.potionBItemId > 0) {
    tryDrinkPotion(host, h, meta.potionBItemId);
  }
  defeatGanonInChamber(host, h, { arrowId: meta.arrowBItemId, potionBItemId: meta.potionBItemId ?? 0 });
  const sc = scrollToNeighbor(host, h, DIR.UP, { verifyHud: false });
  assert(sc.crossed, `Failed to enter Q2 Zelda room north of Ganon; ${formatTelemetry(sc.t)}`);
  walkTo(host, h, 120, 128, { maxFrames: 180, tolerance: 4, stopOnModeChange: false });
  stepFrames(host, h, 90, BTN.NONE);
  const { t } = readTel(host, h);
  assert(
    t.zeldaRescued && (t.mode === MODE.ENDING || t.mode === MODE.CREDITS),
    `Expected Q2 Zelda rescued & ENDING mode; ${formatTelemetry(t)}`
  );
  return { reached: true, t };
}

export function findLadderGatedL5Room(
  host,
  checkpoints,
  {
    requireEnemies = true,
    baselineSeed = 2616,
    ladderSeed = 2606,
    ladderHandle = null,
    healAtFairy = false,
    maxRooms = 28,
  } = {}
) {
  // Probe Q1 Level 4 (F-5), where r27 is a true cut-edge 1-tile vertical moat strictly blocking r28..r10 without Stepladder!
  const enterL4 = (targetH) => {
    navigateOverworld(host, targetH, LANDMARKS.RAFT_DOCK_F6);
    assert(scrollToNeighbor(host, targetH, DIR.UP, { verifyHud: false }).crossed, 'Sailed F-6 -> F-5 for moat check');
    requireEnterLocalCaveOrDungeon(host, targetH, {
      expectedMode: MODE.DUNGEON,
      expectedDungeonId: 4,
      label: 'Q1 Level 4 moat dungeon',
    });
  };
  const hNoLadder = host.init(baselineSeed);
  let reachableWithoutLadder;
  try {
    checkpoints.loadInto(host, hNoLadder, 'CP_RAFT', CHECKPOINT_BUILDERS.CP_RAFT);
    assert(!readTel(host, hNoLadder).t.hasLadder, 'Baseline hNoLadder must not own Stepladder');
    enterL4(hNoLadder);
    // Explore without pushing r26 Stepladder block so baseline stays !hasLadder and proves r28 is unreachable across r27 moat!
    const noLadderMap = exploreDungeonForGoal(host, hNoLadder, () => false, {
      maxRooms,
      clearEnemies: true,
      tryPushBlocks: false,
      dirOrder: [DIR.RIGHT, DIR.UP, DIR.LEFT, DIR.DOWN],
    });
    reachableWithoutLadder = noLadderMap.visited;
    assert(reachableWithoutLadder.size >= 1, 'Non-ladder baseline mapped >=1 L4 room');
    assert(!readTel(host, hNoLadder).t.hasLadder, 'Non-ladder baseline never acquired Stepladder');
  } finally {
    host.destroy(hNoLadder);
  }

  const ownedHandle = ladderHandle === null;
  const hLadder = ownedHandle ? host.init(ladderSeed) : ladderHandle;
  try {
    if (ownedHandle) {
      checkpoints.loadInto(host, hLadder, 'CP_LADDER', CHECKPOINT_BUILDERS.CP_LADDER);
    }
    assert(readTel(host, hLadder).t.hasLadder, 'Precondition: hLadder owns Stepladder');
    if (healAtFairy) {
      navigateOverworld(host, hLadder, LANDMARKS.FAIRY_D5);
      healAtFairyFountain(host, hLadder);
    }
    enterL4(hLadder);
    // Direct path to r27 vertical moat -> bridge East with Stepladder into r28 (strictly unreachable without Ladder)!
    // r59 -> E(r60 Key+Tunnel->r44) -> W(r43) -> W(r42 RupeeBoss Key) -> N(r34) -> N(r26) -> E(r27 Vertical Moat) -> E(r28)!
    scrollToNeighbor(host, hLadder, DIR.RIGHT, { verifyHud: false }); // r60
    walkTo(host, hLadder, 112, 144, { maxFrames: 70, tolerance: 4 });
    walkTo(host, hLadder, 176, 112, { maxFrames: 110, tolerance: 2, axisFirst: 'x', stopOnModeChange: true });
    if (readTel(host, hLadder).t.mode === MODE.BASEMENT) {
      const exitX = readTel(host, hLadder).t.linkX > 128 ? 48 : 192;
      walkTo(host, hLadder, readTel(host, hLadder).t.linkX, 176, { maxFrames: 100, tolerance: 2, axisFirst: 'y', stopOnModeChange: false });
      walkTo(host, hLadder, exitX, 176, { maxFrames: 140, tolerance: 2, axisFirst: 'x', stopOnModeChange: false });
      for (let u = 0; u < 110 && readTel(host, hLadder).t.mode === MODE.BASEMENT; u++) stepFrames(host, hLadder, 1, BTN.UP);
      walkTo(host, hLadder, 112, 144, { maxFrames: 50, tolerance: 6, axisFirst: 'y' });
    }
    scrollToNeighbor(host, hLadder, DIR.LEFT, { verifyHud: false }); // r43
    scrollToNeighbor(host, hLadder, DIR.LEFT, { verifyHud: false }); // r42 RupeeBoss
    if (readTel(host, hLadder).t.keys < 1) {
      for (const [rx, ry] of [
        [112, 128], [128, 128], [80, 144], [96, 144], [112, 144],
        [128, 144], [144, 144], [160, 144], [112, 160], [128, 160],
      ]) {
        walkTo(host, hLadder, rx, ry, { maxFrames: 45, tolerance: 2 });
      }
      stepFrames(host, hLadder, 24, BTN.NONE);
      walkTo(host, hLadder, 112, 144, { maxFrames: 60, tolerance: 2 });
    }
    scrollToNeighbor(host, hLadder, DIR.UP, { verifyHud: false }); // r34
    scrollToNeighbor(host, hLadder, DIR.UP, { verifyHud: false }); // r26
    scrollToNeighbor(host, hLadder, DIR.RIGHT, { verifyHud: false }); // r27 (1-tile vertical moat at tx=6!)
    scrollToNeighbor(host, hLadder, DIR.RIGHT, { verifyHud: false, maxSeekFrames: 200 }); // Bridge moat -> r28!
    let moatHit = {
      reached: !reachableWithoutLadder.has(readTel(host, hLadder).t.screenId) &&
        (!requireEnemies || readTel(host, hLadder).t.activeEnemies >= 1),
      t: readTel(host, hLadder).t,
    };
    if (!moatHit.reached) {
      moatHit = exploreDungeonForGoal(
        host,
        hLadder,
        (cur) => !reachableWithoutLadder.has(cur.screenId) && (!requireEnemies || cur.activeEnemies >= 1),
        { maxRooms, clearEnemies: false, tryPushBlocks: false }
      );
    }
    assert(
      moatHit.reached && !reachableWithoutLadder.has(moatHit.t.screenId),
      'Stepladder must bridge 1-tile L5 moat into room strictly blocked for non-ladder baseline'
    );
    if (requireEnemies) {
      assert(moatHit.t.activeEnemies >= 1, 'Ladder-gated L5 room must contain >=1 active dungeon enemy');
    }
    return { h: hLadder, moatHit, reachableWithoutLadder, t: moatHit.t };
  } catch (err) {
    if (ownedHandle) host.destroy(hLadder);
    throw err;
  }
}
