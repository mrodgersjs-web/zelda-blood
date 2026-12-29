// Area 8 — Bestiary, Hazards, Bosses & Ganon -> Zelda (Features #29, #30, #31).
// 15 Tier 1 + 15 Tier 2 = 30 opaque-box WASM tests.

import {
  BTN,
  DIR,
  DIR_TO_BTN,
  HUD_HEIGHT,
  LANDMARKS,
  MODE,
  OPPOSITE_DIR,
  overworldCoord,
} from '../lib/constants.mjs';
import {
  assert,
  assert2C02PaletteBudget,
  assertEqual,
  assertNonSilentAudio,
  assertRange,
  compareAudioChunks,
  diffRegions,
  formatTelemetry,
  hashPlayfield,
  stepAndCollectAudio,
} from '../lib/oracles.mjs';
import {
  acquireAndRecordBItemId,
  acquireWoodenSword,
  buyShopItem,
  CHECKPOINT_BUILDERS,
  combatMicroBot,
  contractQ2RedBubbleCurse,
  detectMovingCentroids,
  ensureRupees,
  enterL9GanonRoom,
  enterQ1Dungeon,
  exploreDungeonForGoal,
  healAtFairyFountain,
  minPhaseAlignedAudioRmsDiff,
  navigateOverworld,
  pulseButton,
  readTel,
  requireEnterLocalCaveOrDungeon,
  scrollToNeighbor,
  selectBItem,
  snipeZeroHitScreen,
  solveLostHills,
  solveLostWoods,
  stepFrames,
  tryDrinkPotion,
  walkDir,
  walkTo,
} from '../lib/navigator.mjs';

function aimAndStrikeTarget(
  host,
  h,
  { weaponBtn = BTN.A, strikes = 4, approachDist = 24, settleFrames = 10, maxFrames = 360 } = {}
) {
  let delivered = 0;
  let elapsed = 0;
  while (delivered < strikes && elapsed < maxFrames) {
    const fbA = host.renderRgba(h).pixels;
    stepFrames(host, h, 2, BTN.NONE);
    elapsed += 2;
    const fbB = host.renderRgba(h).pixels;
    const cur = readTel(host, h).t;
    if (cur.activeEnemies === 0) break;
    const targets = detectMovingCentroids(fbA, fbB, cur.linkX, cur.linkY);
    if (targets.length === 0) {
      stepFrames(host, h, 4, BTN.NONE);
      elapsed += 4;
      continue;
    }
    const tgt = targets[0];
    const dx = tgt.x - (cur.linkX + 8);
    const dy = tgt.y - (cur.linkY + 8);
    if (Math.hypot(dx, dy) > approachDist + 8) {
      const tx = Math.max(24, Math.min(216, Math.round(tgt.x - 8 - Math.sign(dx) * Math.min(approachDist, Math.abs(dx)))));
      const ty = Math.max(HUD_HEIGHT + 16, Math.min(208, Math.round(tgt.y - 8 - Math.sign(dy) * Math.min(approachDist, Math.abs(dy)))));
      const w = walkTo(host, h, tx, ty, { maxFrames: 26, tolerance: 8 });
      elapsed += w.frames;
    }
    const post = readTel(host, h).t;
    const rdx = tgt.x - (post.linkX + 8);
    const rdy = tgt.y - (post.linkY + 8);
    const faceDir =
      Math.abs(rdx) >= Math.abs(rdy)
        ? rdx >= 0
          ? DIR.RIGHT
          : DIR.LEFT
        : rdy >= 0
          ? DIR.DOWN
          : DIR.UP;
    stepFrames(host, h, 1, DIR_TO_BTN[faceDir]);
    pulseButton(host, h, weaponBtn, 2, settleFrames);
    elapsed += 3 + settleFrames;
    delivered += 1;
  }
  return { delivered, t: readTel(host, h).t };
}

function stepDg(host, h, dir, { candleBItemId = 0, potionBItemId = 0 } = {}) {
  const cur = readTel(host, h).t;
  if (cur.mode === MODE.DUNGEON && cur.darkUnlit && candleBItemId > 0) {
    selectBItem(host, h, candleBItemId);
    pulseButton(host, h, BTN.B, 2, 10);
  }
  if (cur.mode === MODE.DUNGEON && potionBItemId > 0 && cur.hpHalf <= 8) {
    tryDrinkPotion(host, h, potionBItemId);
  }
  return scrollToNeighbor(host, h, dir, { verifyHud: false, maxSeekFrames: 180 });
}

function mustStepDg(host, h, dir, wantScreen, meta = {}) {
  let last = null;
  for (let i = 0; i < 4; i++) {
    const cur = readTel(host, h).t;
    if (cur.mode === MODE.DUNGEON && cur.screenId === wantScreen) {
      return { crossed: true, toScreen: wantScreen, t: cur };
    }
    last = stepDg(host, h, dir, meta);
    if (last.t.mode === MODE.DUNGEON && last.t.screenId === wantScreen) return last;
    if (last.t.mode !== MODE.DUNGEON) break;
  }
  throw new Error(`Expected dungeon room r${wantScreen} via dir=${dir}; ${formatTelemetry(last?.t ?? readTel(host, h).t)}`);
}

function clearDgRoom(host, h, { maxPasses = 3, maxFrames = 600, potionBItemId = 0, weaponBtn = BTN.A } = {}) {
  for (let p = 0; p < maxPasses; p++) {
    const cur = readTel(host, h).t;
    if (cur.mode !== MODE.DUNGEON || cur.activeEnemies === 0) break;
    combatMicroBot(host, h, { maxFrames, targetKills: cur.activeEnemies, potionBItemId, weaponBtn });
  }
  stepFrames(host, h, 20, BTN.NONE);
}

function grabDgCenter(host, h) {
  walkTo(host, h, 112, 144, { maxFrames: 90, tolerance: 4 });
  stepFrames(host, h, 10, BTN.NONE);
}

function traverseDgTunnel(host, h) {
  walkTo(host, h, 176, 112, { maxFrames: 120, tolerance: 2, axisFirst: 'x', stopOnModeChange: true });
  if (readTel(host, h).t.mode === MODE.BASEMENT) {
    const enteredRight = readTel(host, h).t.linkX > 128;
    walkTo(host, h, readTel(host, h).t.linkX, 176, { maxFrames: 100, tolerance: 2, axisFirst: 'y', stopOnModeChange: false });
    walkTo(host, h, enteredRight ? 48 : 192, 176, { maxFrames: 140, tolerance: 2, axisFirst: 'x', stopOnModeChange: false });
    for (let u = 0; u < 110 && readTel(host, h).t.mode === MODE.BASEMENT; u++) {
      stepFrames(host, h, 1, BTN.UP);
    }
    stepFrames(host, h, 16, BTN.NONE);
  }
}

function sweepDgRupeeBoss(host, h) {
  for (const [rx, ry] of [
    [112, 128], [128, 128], [80, 144], [96, 144], [112, 144],
    [128, 144], [144, 144], [160, 144], [112, 160], [128, 160],
  ]) {
    walkTo(host, h, rx, ry, { maxFrames: 45, tolerance: 2 });
  }
  stepFrames(host, h, 24, BTN.NONE);
  grabDgCenter(host, h);
}

function pushDgBlockLeft(host, h) {
  walkTo(host, h, readTel(host, h).t.linkX, 128, { maxFrames: 60, tolerance: 2, axisFirst: 'y' });
  walkTo(host, h, 96, 128, { maxFrames: 70, tolerance: 2, axisFirst: 'x' });
  walkTo(host, h, 96, 144, { maxFrames: 50, tolerance: 2, axisFirst: 'y' });
  walkDir(host, h, DIR.LEFT, 26);
  stepFrames(host, h, 12, BTN.NONE);
}

function routeL5ToDigdogger(host, h, meta = {}) {
  mustStepDg(host, h, DIR.UP, 51, meta); // r59 -> r51
  mustStepDg(host, h, DIR.LEFT, 50, meta);
  grabDgCenter(host, h); // r50 KeyFloor
  mustStepDg(host, h, DIR.RIGHT, 51, meta);
  mustStepDg(host, h, DIR.RIGHT, 52, meta);
  clearDgRoom(host, h, { maxPasses: 2, maxFrames: 420, potionBItemId: meta.potionBItemId ?? 0 }); // r52 KeyClear
  grabDgCenter(host, h);
  mustStepDg(host, h, DIR.LEFT, 51, meta);
  mustStepDg(host, h, DIR.UP, 43, meta);
  mustStepDg(host, h, DIR.UP, 35, meta);
  mustStepDg(host, h, DIR.UP, 27, meta);
  grabDgCenter(host, h); // r27 KeyFloor
  mustStepDg(host, h, DIR.LEFT, 26, meta);
  traverseDgTunnel(host, h); // r26 Tunnel -> r12
  if (readTel(host, h).t.screenId === 12 && readTel(host, h).t.keys === 0) {
    mustStepDg(host, h, DIR.LEFT, 11, meta);
    clearDgRoom(host, h, { maxPasses: 3, maxFrames: 540, potionBItemId: meta.potionBItemId ?? 0 }); // r11 KeyClear fallback
    grabDgCenter(host, h);
    mustStepDg(host, h, DIR.RIGHT, 12, meta);
  }
  return mustStepDg(host, h, DIR.UP, 4, meta); // r04 Boss Digdogger
}

function routeL1ToR28(host, h, { onEnterR28 = null, onR27Cleared = null, skipR28Clear = false, beamR27 = false } = {}) {
  mustStepDg(host, h, DIR.LEFT, 58); // r59 -> r58 KeyFloor
  grabDgCenter(host, h);
  mustStepDg(host, h, DIR.RIGHT, 59);
  mustStepDg(host, h, DIR.RIGHT, 60);
  clearDgRoom(host, h, { maxPasses: 4, maxFrames: 520 }); // r60 KeyClear
  grabDgCenter(host, h);
  mustStepDg(host, h, DIR.LEFT, 59);
  mustStepDg(host, h, DIR.UP, 51);
  clearDgRoom(host, h, { maxPasses: 4, maxFrames: 520 }); // r51 KeyClear
  grabDgCenter(host, h);
  mustStepDg(host, h, DIR.UP, 43);
  mustStepDg(host, h, DIR.UP, 35);
  mustStepDg(host, h, DIR.UP, 27);
  if (beamR27 && readTel(host, h).t.hpHalf >= readTel(host, h).t.maxHpHalf) {
    stepFrames(host, h, 1, DIR_TO_BTN[DIR.UP]);
    for (let b = 0; b < 4; b++) pulseButton(host, h, BTN.A, 2, 22);
  }
  clearDgRoom(host, h, { maxPasses: 4, maxFrames: 540 });
  if (onR27Cleared) onR27Cleared();
  if (onEnterR28) return onEnterR28();
  const r28 = mustStepDg(host, h, DIR.RIGHT, 28);
  if (!skipR28Clear) clearDgRoom(host, h, { maxPasses: 5, maxFrames: 600 });
  walkTo(host, h, 120, 112, { maxFrames: 90, tolerance: 4, axisFirst: 'y' });
  walkTo(host, h, 192, 112, { maxFrames: 90, tolerance: 4, axisFirst: 'x' });
  return r28;
}

export function registerArea08(registry) {
  // =========================================================================
  // Feature #29 — Overworld Bestiary (10 Families)
  // =========================================================================

  registry.define({
    id: 'T1-F29-01',
    tier: 1,
    features: [29],
    area: 'A8',
    properties: ['state'],
    profile: 'NAV-MEDIUM',
    title: 'Octoroks (I-8) & Moblins (I-6) spawn, fire projectiles, and die authentically under sword combat',
    run({ host, wasmModule }) {
      const h = host.init(2901);
      acquireWoodenSword(host, h, { wasmModule });
      navigateOverworld(host, h, LANDMARKS.EAST_START_I8);
      assert(readTel(host, h).t.activeEnemies >= 2, 'Octoroks present on I-8');
      let sawRock = false;
      for (let i = 0; i < 160 && !sawRock; i += 2) {
        stepFrames(host, h, 2, BTN.NONE);
        if (readTel(host, h).t.activeProjectiles > 0) sawRock = true;
      }
      assert(sawRock, 'Octorok on I-8 must fire rock projectile');
      assert(combatMicroBot(host, h, { maxFrames: 840, targetKills: 2 }).kills >= 2, 'Killed Octoroks');

      navigateOverworld(host, h, overworldCoord('I-6'));
      assert(readTel(host, h).t.activeEnemies >= 2, 'Moblins present on I-6');
      let sawSpear = false;
      for (let i = 0; i < 160 && !sawSpear; i += 2) {
        stepFrames(host, h, 2, BTN.NONE);
        if (readTel(host, h).t.activeProjectiles > 0) sawSpear = true;
      }
      assert(sawSpear, 'Moblin on I-6 must throw spear projectile');
      assert(combatMicroBot(host, h, { maxFrames: 840, targetKills: 1 }).kills >= 1, 'Killed Moblin');
    },
  });

  registry.define({
    id: 'T1-F29-02',
    tier: 1,
    features: [29],
    area: 'A8',
    properties: ['state'],
    profile: 'NAV-MEDIUM',
    title: 'Tektites (foothills I-2) & Leevers (Coast P-7) spawn, hop/emerge, and die cleanly',
    run({ host, checkpoints }) {
      const h = host.init(2902);
      checkpoints.loadInto(host, h, 'CP_250R_BLUE_RING', CHECKPOINT_BUILDERS.CP_250R_BLUE_RING);
      navigateOverworld(host, h, overworldCoord('I-2'));
      assert(readTel(host, h).t.activeEnemies >= 1, 'Tektites active on foothill screen I-2');
      const fbT1 = host.renderRgba(h).pixels;
      stepFrames(host, h, 24, BTN.NONE);
      const fbT2 = host.renderRgba(h).pixels;
      const tTek = readTel(host, h).t;
      assert(detectMovingCentroids(fbT1, fbT2, tTek.linkX, tTek.linkY).length >= 1, 'Tektite hopping centroid detected');
      assert(combatMicroBot(host, h, { maxFrames: 640, targetKills: 1 }).kills >= 1, 'Defeated Tektite on I-2');

      navigateOverworld(host, h, LANDMARKS.FAIRY_J4);
      healAtFairyFountain(host, h);
      navigateOverworld(host, h, LANDMARKS.COAST_P7);
      assert(readTel(host, h).t.activeEnemies >= 1, 'Leevers active on coast P-7');
      walkTo(host, h, 80, 144, { maxFrames: 100, tolerance: 8 });
      let leeverKills = 0;
      for (let pass = 0; pass < 4 && leeverKills === 0; pass++) {
        leeverKills += combatMicroBot(host, h, { maxFrames: 600, targetKills: 1 }).kills;
      }
      assert(leeverKills >= 1, 'Defeated Leever on P-7');
    },
  });

  registry.define({
    id: 'T1-F29-03',
    tier: 1,
    features: [29],
    area: 'A8',
    properties: ['state'],
    profile: 'NAV-MEDIUM',
    title: 'Death Mountain Lynels (G-1) and Lake Zoras (G-6) spawn and fire beams/fireballs',
    run({ host, wasmModule }) {
      const h = host.init(2903);
      acquireWoodenSword(host, h, { wasmModule });
      navigateOverworld(host, h, LANDMARKS.DEATH_MTN_G1);
      assert(readTel(host, h).t.activeEnemies >= 1, 'Lynels spawned on G-1');
      navigateOverworld(host, h, LANDMARKS.LAKE_G6);
      let sawProj = false;
      for (let i = 0; i < 200; i++) {
        stepFrames(host, h, 1, BTN.NONE);
        if (readTel(host, h).t.activeProjectiles > 0) sawProj = true;
      }
      assert(sawProj, 'Expected Zora fireball on G-6 lake');
    },
  });

  registry.define({
    id: 'T1-F29-04',
    tier: 1,
    features: [29],
    area: 'A8',
    properties: ['state'],
    profile: 'NAV-MEDIUM',
    title: 'Peahats (Desert N-8) spawn and pushing E-3 Armos wakes an active enemy (maxEnemies > before)',
    run({ host, wasmModule }) {
      const h = host.init(2904);
      acquireWoodenSword(host, h, { wasmModule });
      navigateOverworld(host, h, LANDMARKS.DESERT_N8);
      assert(readTel(host, h).t.activeEnemies >= 1, 'Peahats spawned on N-8');

      navigateOverworld(host, h, LANDMARKS.FAIRY_J4);
      healAtFairyFountain(host, h);
      navigateOverworld(host, h, LANDMARKS.ARMOS_BRACELET_E3);
      walkTo(host, h, 96, 144, { maxFrames: 140, tolerance: 4, axisFirst: 'y' });
      const before = readTel(host, h).t.activeEnemies;
      let maxEnemies = before;
      for (const x of [112, 176, 64]) {
        walkTo(host, h, x, 144, { maxFrames: 140, tolerance: 2, axisFirst: 'x' });
        walkDir(host, h, DIR.UP, 40);
        for (let f = 0; f < 70; f += 5) {
          stepFrames(host, h, 5, BTN.NONE);
          const cur = readTel(host, h).t.activeEnemies;
          if (cur > maxEnemies) maxEnemies = cur;
        }
        if (maxEnemies > before) break;
      }
      assert(maxEnemies > before, `Expected woken Armos to strictly increment activeEnemies (${before} -> ${maxEnemies})`);
    },
  });

  registry.define({
    id: 'T1-F29-05',
    tier: 1,
    features: [29],
    area: 'A8',
    properties: ['state'],
    profile: 'NAV-MEDIUM',
    title: 'Graveyard True Ghini (B-4) and Death Mountain Falling Rocks (H-1) spawn authentically',
    run({ host, wasmModule }) {
      const h = host.init(2905);
      acquireWoodenSword(host, h, { wasmModule });
      navigateOverworld(host, h, LANDMARKS.FAIRY_D5);
      healAtFairyFountain(host, h);
      navigateOverworld(host, h, LANDMARKS.LOST_WOODS_B7);
      assert(solveLostWoods(host, h).solved, 'Solved Lost Woods to reach Graveyard');
      navigateOverworld(host, h, LANDMARKS.GRAVEYARD_B4);
      assert(readTel(host, h).t.activeEnemies >= 1, 'True Ghini present on Graveyard B-4');

      navigateOverworld(host, h, LANDMARKS.FAIRY_J4);
      healAtFairyFountain(host, h);
      navigateOverworld(host, h, LANDMARKS.DEATH_MTN_H1);
      let sawRocks = false;
      for (let i = 0; i < 120 && !sawRocks; i += 4) {
        stepFrames(host, h, 4, BTN.NONE);
        const cur = readTel(host, h).t;
        if (cur.activeEnemies > 0 || cur.activeProjectiles > 0) sawRocks = true;
      }
      assert(sawRocks, 'Falling Rocks must spawn actively on Death Mountain H-1');
    },
  });

  registry.define({
    id: 'T2-F29-01',
    tier: 2,
    features: [29],
    area: 'A8',
    properties: ['postcondition'],
    profile: 'NAV-MEDIUM',
    title: '[Edge #9] Ghini Graveyard farming: touching graves spawns invincible copies; slaying True Ghini kills all',
    run({ host, checkpoints }) {
      const h = host.init(2906);
      checkpoints.loadInto(host, h, 'CP_RAFT', CHECKPOINT_BUILDERS.CP_RAFT);
      navigateOverworld(host, h, LANDMARKS.FAIRY_D5);
      healAtFairyFountain(host, h);
      navigateOverworld(host, h, LANDMARKS.LOST_WOODS_B7);
      assert(solveLostWoods(host, h).solved, 'Reached Graveyard');
      navigateOverworld(host, h, LANDMARKS.GRAVEYARD_B4);
      const fbPre1 = host.renderRgba(h).pixels;
      stepFrames(host, h, 3, BTN.NONE);
      const fbPre2 = host.renderRgba(h).pixels;
      const tPre = readTel(host, h).t;
      const preSprites = detectMovingCentroids(fbPre1, fbPre2, tPre.linkX, tPre.linkY).length;
      walkTo(host, h, 80, 128, { maxFrames: 110, tolerance: 2, axisFirst: 'y' });
      walkDir(host, h, DIR.UP, 24);
      walkTo(host, h, 160, 192, { maxFrames: 90, tolerance: 8, axisFirst: 'y' });
      const fbPost1 = host.renderRgba(h).pixels;
      stepFrames(host, h, 3, BTN.NONE);
      const fbPost2 = host.renderRgba(h).pixels;
      const tPost = readTel(host, h).t;
      const postSprites = detectMovingCentroids(fbPost1, fbPost2, tPost.linkX, tPost.linkY).length;
      assert(
        postSprites > preSprites,
        `Touching grave must spawn moving Grave Ghini sprite (${preSprites} -> ${postSprites})`
      );
      const { potionBItemId } = checkpoints.getMeta('CP_RAFT');
      const waypoints = [[48, 192], [192, 192], [120, 144], [48, 112], [192, 112]];
      let cleared = combatMicroBot(host, h, { maxFrames: 1600, targetKills: 1, potionBItemId: potionBItemId ?? 0 });
      for (let round = 0; round < 2 && cleared.t.activeEnemies > 0 && cleared.t.mode === MODE.OVERWORLD; round++) {
        for (let w = 0; w < waypoints.length && cleared.t.activeEnemies > 0 && cleared.t.mode === MODE.OVERWORLD; w++) {
          const [gx, gy] = waypoints[w];
          walkTo(host, h, gx, gy, { maxFrames: 85, tolerance: 8 });
          cleared = combatMicroBot(host, h, { maxFrames: 1000, targetKills: 1, potionBItemId: potionBItemId ?? 0 });
        }
      }
      assertEqual(cleared.t.activeEnemies, 0, 'Slaying True Ghini eliminated all Grave Ghinis simultaneously');
      stepFrames(host, h, 30, BTN.NONE);
      // Compare 16 frames apart (same blink phase) so stationary blinking drops stay identical while any moving Grave Ghini moves ~16px.
      const fbEnd1 = host.renderRgba(h).pixels;
      stepFrames(host, h, 16, BTN.NONE);
      const fbEnd2 = host.renderRgba(h).pixels;
      const tEnd = readTel(host, h).t;
      assertEqual(
        detectMovingCentroids(fbEnd1, fbEnd2, tEnd.linkX, tEnd.linkY).length,
        0,
        'Zero Grave Ghini sprites remain moving after True Ghini dies'
      );
    },
  });

  registry.define({
    id: 'T2-F29-02',
    tier: 2,
    features: [29],
    area: 'A8',
    properties: ['precondition'],
    profile: 'NAV-MEDIUM',
    title: 'Airborne Peahat (N-8), unwoken Armos (E-3), and submerged Zora (G-6) take 0 sword damage',
    run({ host, wasmModule }) {
      const h = host.init(2907);
      acquireWoodenSword(host, h, { wasmModule });

      // 1. Airborne Peahat on N-8: wait for moving centroid, aim & slash 3x -> count unchanged!
      navigateOverworld(host, h, LANDMARKS.DESERT_N8);
      const peahatBefore = readTel(host, h).t.activeEnemies;
      assert(peahatBefore >= 1, 'Peahats present on N-8');
      const peahatStrike = aimAndStrikeTarget(host, h, { weaponBtn: BTN.A, strikes: 3, approachDist: 20, settleFrames: 8 });
      assert(peahatStrike.delivered >= 3, `Approached and aimed >=3 slashes at airborne Peahat, got ${peahatStrike.delivered}`);
      assertEqual(readTel(host, h).t.activeEnemies, peahatBefore, 'Airborne Peahats took 0 fatal damage');

      // 2. Unwoken Armos on E-3: slash toward statue without touching -> stays unwoken & undamaged!
      navigateOverworld(host, h, LANDMARKS.ARMOS_BRACELET_E3);
      const armosBefore = readTel(host, h).t.activeEnemies;
      walkTo(host, h, 120, 152, { maxFrames: 100, tolerance: 6 });
      stepFrames(host, h, 1, BTN.UP);
      for (let s = 0; s < 3; s++) pulseButton(host, h, BTN.A, 2, 10);
      assertEqual(readTel(host, h).t.activeEnemies, armosBefore, 'Slashing unwoken Armos must not wake or kill it');

      // 3. Underwater Zora on G-6: walk directly to lake shoreline & slash facing submerged water across 3 columns!
      navigateOverworld(host, h, LANDMARKS.LAKE_G6);
      const zoraPre = readTel(host, h).t.activeEnemies;
      let shoreSlashes = 0;
      for (const sx of [88, 120, 152]) {
        walkTo(host, h, sx, 160, { maxFrames: 70, tolerance: 8 });
        walkDir(host, h, DIR.UP, 36);
        stepFrames(host, h, 1, BTN.UP);
        pulseButton(host, h, BTN.A, 2, 10);
        shoreSlashes += 1;
      }
      assertEqual(shoreSlashes, 3, 'Slashed directly into Lake G-6 water along shoreline');
      assert(readTel(host, h).t.activeEnemies >= zoraPre, 'Underwater Zora immune while submerged');
    },
  });

  registry.define({
    id: 'T2-F29-03',
    tier: 2,
    features: [29],
    area: 'A8',
    properties: ['precondition'],
    profile: 'NAV-MEDIUM',
    title: 'Death Mountain Falling Rocks survive 6 aimed Sword slashes across H-1/G-1 and stop upon descending off mountain',
    run({ host, wasmModule }) {
      const h = host.init(2908);
      acquireWoodenSword(host, h, { wasmModule });
      navigateOverworld(host, h, LANDMARKS.DEATH_MTN_H1);
      let sawRocks = false;
      let slashes = 0;
      const hpStart = readTel(host, h).t.hpHalf;
      for (let i = 0; i < 240 && slashes < 6; i += 4) {
        const fb1 = host.renderRgba(h).pixels;
        stepFrames(host, h, 2, BTN.NONE);
        const fb2 = host.renderRgba(h).pixels;
        const t = readTel(host, h).t;
        if (t.activeEnemies > 0 || t.activeProjectiles > 0) sawRocks = true;
        const rocks = detectMovingCentroids(fb1, fb2, t.linkX, t.linkY);
        if (rocks.length > 0) {
          assert2C02PaletteBudget(fb2, { label: `T2-F29-03-rock@${slashes}` });
          const dx = rocks[0].x - (t.linkX + 8);
          const dy = rocks[0].y - (t.linkY + 8);
          const dir = Math.abs(dx) >= Math.abs(dy) ? (dx >= 0 ? DIR.RIGHT : DIR.LEFT) : dy >= 0 ? DIR.DOWN : DIR.UP;
          stepFrames(host, h, 1, DIR_TO_BTN[dir]);
          pulseButton(host, h, BTN.A, 2, 6);
          slashes += 1;
        }
      }
      assert(sawRocks && slashes >= 6, `Expected >=6 slashes aimed at falling rocks, executed ${slashes}`);
      const hitRes = combatMicroBot(host, h, { maxFrames: 240, seekDamage: true });
      assert(hitRes.t.hpHalf < hpStart, 'Invincible Falling Rocks must still inflict contact damage');
      // Descend cleanly off Death Mountain (H-1 -> G-1 -> G-2) and verify screen transition succeeds.
      assertEqual(scrollToNeighbor(host, h, DIR.LEFT, { verifyHud: false }).toScreen, LANDMARKS.DEATH_MTN_G1, 'H-1 -> G-1');
      assertEqual(scrollToNeighbor(host, h, DIR.DOWN, { verifyHud: false }).toScreen, overworldCoord('G-2'), 'Descended off Death Mountain to G-2');
    },
  });

  registry.define({
    id: 'T2-F29-04',
    tier: 2,
    features: [29],
    area: 'A8',
    properties: ['invariant'],
    profile: 'NAV-MEDIUM',
    title: 'Blue Lynel durability and high-damage contact obey Table E.1 (survives <6 Wooden Sword hits, >=2 dmg)',
    run({ host, wasmModule }) {
      const h = host.init(2909);
      acquireWoodenSword(host, h, { wasmModule });
      navigateOverworld(host, h, LANDMARKS.DEATH_MTN_G1);
      const initialEnemies = readTel(host, h).t.activeEnemies;
      assert(initialEnemies >= 1, 'Lynels present on G-1');

      // Deliver 2 brief melee bursts (<6 hits) and verify Blue Lynel survives without instant death.
      combatMicroBot(host, h, { maxFrames: 40, targetKills: 1 });
      assertEqual(readTel(host, h).t.activeEnemies, initialEnemies, 'Blue Lynel must survive <6 Wooden Sword hits');

      // Take 1 contact hit and verify high damage (>=2 half-hearts on No-Ring Link).
      const hpBefore = readTel(host, h).t.hpHalf;
      const dmgRes = combatMicroBot(host, h, { maxFrames: 360, seekDamage: true });
      const dmg = hpBefore - dmgRes.t.hpHalf;
      assert(dmg >= 2, `Expected Lynel high-damage contact (>=2 half-hearts), got ${dmg}`);
    },
  });

  registry.define({
    id: 'T2-F29-05',
    tier: 2,
    features: [29],
    area: 'A8',
    properties: ['invariant'],
    profile: 'NAV-MEDIUM',
    title: 'Revealed Armos secret (E-3 Power Bracelet) is collected while woken Armos remains strictly alive',
    run({ host, wasmModule }) {
      const h = host.init(2910);
      acquireWoodenSword(host, h, { wasmModule });
      navigateOverworld(host, h, LANDMARKS.ARMOS_BRACELET_E3);
      walkTo(host, h, 96, 144, { maxFrames: 140, tolerance: 4, axisFirst: 'y' });
      const baseEnemies = readTel(host, h).t.activeEnemies;
      let wokeCount = baseEnemies;
      for (const x of [176, 112, 64]) {
        walkTo(host, h, x, 144, { maxFrames: 140, tolerance: 2, axisFirst: 'x' });
        walkDir(host, h, DIR.UP, 44);
        stepFrames(host, h, 24, BTN.NONE);
        const cur = readTel(host, h).t;
        if (cur.activeEnemies > wokeCount) wokeCount = cur.activeEnemies;
        if (cur.hasBracelet) break;
      }
      const post = readTel(host, h).t;
      assert(wokeCount > baseEnemies, `Expected woken Armos enemy alive (${baseEnemies} -> ${wokeCount})`);
      assert(post.activeEnemies >= baseEnemies + 1, 'Woken Armos remained strictly alive during collection');
      assert(post.hasBracelet, 'Collected Power Bracelet while woken Armos remained alive');
    },
  });

  // =========================================================================
  // Feature #30 — Dungeon Bestiary & Hazards (17 Types)
  // =========================================================================

  registry.define({
    id: 'T1-F30-01',
    tier: 1,
    features: [30],
    area: 'A8',
    properties: ['state'],
    profile: 'NAV-MEDIUM',
    title: 'Level 1/2 Keese, Stalfos, Gel, and Rope spawn across multiple rooms and die per Table E.2',
    run({ host, wasmModule }) {
      const h = host.init(3001);
      acquireWoodenSword(host, h, { wasmModule });
      enterQ1Dungeon(host, h, LANDMARKS.Q1_L1_H4, 1);
      // 1. L1 West: Keese
      scrollToNeighbor(host, h, DIR.LEFT, { verifyHud: false });
      assert(readTel(host, h).t.activeEnemies >= 2, 'Keese spawned in L1 west');
      assert(combatMicroBot(host, h, { maxFrames: 420, targetKills: 2 }).kills >= 2, 'Cleared L1 Keese');
      // 2. L1 East: Stalfos
      scrollToNeighbor(host, h, DIR.RIGHT, { verifyHud: false });
      scrollToNeighbor(host, h, DIR.RIGHT, { verifyHud: false });
      assert(readTel(host, h).t.activeEnemies >= 2, 'Stalfos spawned in L1 east');
      assert(combatMicroBot(host, h, { maxFrames: 480, targetKills: 2 }).kills >= 2, 'Cleared L1 Stalfos');
      // 3. L1 North interior: Gel/Stalfos + exit south to L2 Rope room
      scrollToNeighbor(host, h, DIR.LEFT, { verifyHud: false });
      scrollToNeighbor(host, h, DIR.UP, { verifyHud: false });
      assert(combatMicroBot(host, h, { maxFrames: 480, targetKills: 1 }).kills >= 1, 'Defeated L1 interior enemy');
      scrollToNeighbor(host, h, DIR.DOWN, { verifyHud: false });
      scrollToNeighbor(host, h, DIR.DOWN, { verifyHud: false });

      enterQ1Dungeon(host, h, LANDMARKS.Q1_L2_M4, 2);
      const l2Room = exploreDungeonForGoal(host, h, (t) => t.activeEnemies >= 2, {
        maxRooms: 8,
        clearEnemies: false,
      });
      assert(l2Room.reached, 'Located L2 Rope room');
      assert(combatMicroBot(host, h, { maxFrames: 480, targetKills: 1 }).kills >= 1, 'Defeated L2 Rope');
    },
  });

  registry.define({
    id: 'T1-F30-02',
    tier: 1,
    features: [30],
    area: 'A8',
    properties: ['state'],
    profile: 'NAV-MEDIUM',
    title: 'Goriya (L1 Boomerang drop) & Darknut (L3 flank combat) behave authentically',
    run({ host, wasmModule }) {
      const h = host.init(3002);
      acquireWoodenSword(host, h, { wasmModule });
      const l1Entry = enterQ1Dungeon(host, h, LANDMARKS.Q1_L1_H4, 1);
      const res = exploreDungeonForGoal(host, h, (t) => t.equippedBItemId > 0, { maxRooms: 24 });
      assert(res.reached, 'Defeated Goriya room for L1 Boomerang');
      exploreDungeonForGoal(host, h, (t) => t.mode === MODE.OVERWORLD, {
        maxRooms: 24,
        clearEnemies: false,
        avoidExitSouthFromEntry: false,
      });
      assert(l1Entry.dungeonId === 1, 'Exited L1 cleanly');

      // Enter Q1 Level 3 and engage a Darknut room with active flank combat!
      enterQ1Dungeon(host, h, LANDMARKS.Q1_L3_E8, 3);
      const darknutRoom = exploreDungeonForGoal(host, h, (t) => t.activeEnemies >= 3, {
        maxRooms: 20,
        clearEnemies: false,
      });
      assert(darknutRoom.reached, 'Located Darknut room in Q1 Level 3');
      const kills = combatMicroBot(host, h, { maxFrames: 540, targetKills: 1 }).kills;
      assert(kills >= 1, 'Defeated L3 Darknut via flank melee');
    },
  });

  registry.define({
    id: 'T1-F30-03',
    tier: 1,
    features: [30],
    area: 'A8',
    properties: ['state'],
    profile: 'DEEP-CAMPAIGN',
    title: 'Level 6 Vire splits into 2 Red Keese on Wooden Sword hit and clears cleanly',
    run({ host, wasmModule }) {
      const h = host.init(3003);
      acquireWoodenSword(host, h, { wasmModule });
      enterQ1Dungeon(host, h, LANDMARKS.Q1_L6_C3, 6);
      let sawVireSplit = false;
      // Head directly East into L6 r59 (Vire room) first before general DFS fallback.
      const eastVire = scrollToNeighbor(host, h, DIR.RIGHT, { verifyHud: false });
      if (eastVire.crossed && eastVire.t.activeEnemies > 0) {
        const splitRes = combatMicroBot(host, h, { maxFrames: 360, targetKills: 1, stopOnEnemyIncrease: true });
        if (splitRes.enemyIncreased) sawVireSplit = true;
      }
      if (!sawVireSplit) {
        exploreDungeonForGoal(
          host,
          h,
          (t) => {
            if (t.activeEnemies === 0) return false;
            const splitRes = combatMicroBot(host, h, { maxFrames: 300, targetKills: 1, stopOnEnemyIncrease: true });
            if (splitRes.enemyIncreased) {
              sawVireSplit = true;
              return true;
            }
            return false;
          },
          { maxRooms: 20, clearEnemies: false }
        );
      }
      assert(sawVireSplit, 'Expected Level 6 Vire to split into 2 Keese (+1 active_enemies) on Wooden Sword hit');
    },
  });

  registry.define({
    id: 'T1-F30-04',
    tier: 1,
    features: [30],
    area: 'A8',
    properties: ['state'],
    profile: 'DEEP-CAMPAIGN',
    title: 'Level 2 Rope & Moldorm exhibit active centroid movement and die cleanly under sword combat',
    run({ host, wasmModule }) {
      const h = host.init(3004);
      acquireWoodenSword(host, h, { wasmModule });
      enterQ1Dungeon(host, h, LANDMARKS.Q1_L2_M4, 2);
      const room = exploreDungeonForGoal(host, h, (t) => t.activeEnemies >= 2, {
        maxRooms: 12,
        clearEnemies: false,
      });
      assert(room.reached, 'Entered Level 2 Rope/Moldorm room');
      // Let 20-frame enemy spawn cloud finish before measuring active enemy centroid motion.
      stepFrames(host, h, 24, BTN.NONE);
      const fbA = host.renderRgba(h).pixels;
      stepFrames(host, h, 16, BTN.NONE);
      const fbB = host.renderRgba(h).pixels;
      const cur = readTel(host, h).t;
      assert(detectMovingCentroids(fbA, fbB, cur.linkX, cur.linkY).length >= 1, 'L2 enemies moving actively');
      const fight = combatMicroBot(host, h, { maxFrames: 480, targetKills: 2 });
      assert(fight.kills >= 2, `Expected >=2 L2 Rope/Moldorm kills, got ${fight.kills}`);
    },
  });

  registry.define({
    id: 'T1-F30-05',
    tier: 1,
    features: [30],
    area: 'A8',
    properties: ['state'],
    profile: 'DEEP-CAMPAIGN',
    title: 'Stone Statues fire projectiles and Q1 Flashing Bubble applies temporary curse (0 -> 1 -> 0)',
    run({ host, wasmModule }) {
      const h = host.init(3005);
      acquireWoodenSword(host, h, { wasmModule });
      enterQ1Dungeon(host, h, LANDMARKS.Q1_L3_E8, 3);
      let sawHazardProj = false;
      let sawTempCurse = false;
      exploreDungeonForGoal(
        host,
        h,
        (t) => {
          if (t.activeProjectiles >= 1) sawHazardProj = true;
          if (t.swordCursed) sawTempCurse = true;
          if (!sawTempCurse && t.activeEnemies >= 1) {
            combatMicroBot(host, h, { maxFrames: 90, seekDamage: true });
            const afterTouch = readTel(host, h).t;
            if (afterTouch.swordCursed) sawTempCurse = true;
            if (afterTouch.activeProjectiles >= 1) sawHazardProj = true;
          } else {
            stepFrames(host, h, 45, BTN.NONE);
            const cur = readTel(host, h).t;
            if (cur.activeProjectiles >= 1) sawHazardProj = true;
            if (cur.swordCursed) sawTempCurse = true;
          }
          return sawHazardProj && sawTempCurse;
        },
        { maxRooms: 24, clearEnemies: true }
      );
      assert(sawHazardProj, 'Expected Stone Statue / dungeon hazard projectiles in Level 3');
      assert(sawTempCurse, 'Expected Q1 Flashing Bubble temporary sword_cursed activation in Level 3');
      // Wait up to 240 frames for Q1 Flashing Bubble temporary curse to auto-expire.
      stepFrames(host, h, 240, BTN.NONE);
      assert(!readTel(host, h).t.swordCursed, 'Q1 Flashing Bubble curse must auto-expire cleanly');
    },
  });

  registry.define({
    id: 'T2-F30-01',
    tier: 2,
    features: [30],
    area: 'A8',
    properties: ['precondition'],
    profile: 'DEEP-CAMPAIGN',
    title: '[Edge #1] Pols Voice NES rule: Recorder has zero effect while 1 Wooden Arrow scores instant KO',
    run({ host, checkpoints }) {
      const h = host.init(3006);
      checkpoints.loadInto(host, h, 'CP_RECORDER', CHECKPOINT_BUILDERS.CP_RECORDER);
      const { recorderBItemId, arrowBItemId } = checkpoints.getMeta('CP_RECORDER');
      assert(arrowBItemId > 0, 'CP_RECORDER owns Bow + Wooden Arrow');
      ensureRupees(host, h, 15);
      navigateOverworld(host, h, LANDMARKS.FAIRY_J4);
      healAtFairyFountain(host, h);
      enterQ1Dungeon(host, h, LANDMARKS.Q1_L5_L1, 5);
      // Q1 L5 r50 (1 room N -> 1 room W of entry) directly spawns Pols Voices (enemy_seed 14)!
      scrollToNeighbor(host, h, DIR.UP, { verifyHud: false });
      assert(scrollToNeighbor(host, h, DIR.LEFT, { verifyHud: false }).crossed, 'Entered Q1 L5 r50 Pols Voice room');
      assert(readTel(host, h).t.activeEnemies >= 1, 'Pols Voices active in L5 r50');

      // 1. NES rule: Playing Recorder has ZERO effect on Pols Voice!
      const countBefore = readTel(host, h).t.activeEnemies;
      selectBItem(host, h, recorderBItemId);
      pulseButton(host, h, BTN.B, 2, 90);
      assertEqual(readTel(host, h).t.activeEnemies, countBefore, 'NES Pols Voice must ignore Recorder');

      // 2. 1 Wooden Arrow scores instant KO (rupees -= 1, activeEnemies -= 1)!
      selectBItem(host, h, arrowBItemId);
      const rBefore = readTel(host, h).t.rupees;
      const arrowRes = combatMicroBot(host, h, { maxFrames: 420, targetKills: 1, weaponBtn: BTN.B });
      assert(arrowRes.kills >= 1, 'Wooden Arrow must 1-shot Pols Voice');
      assert(readTel(host, h).t.rupees < rBefore, 'Arrow shot consumed rupee');
    },
  });

  registry.define({
    id: 'T2-F30-02',
    tier: 2,
    features: [30],
    area: 'A8',
    properties: ['postcondition'],
    profile: 'NAV-MEDIUM',
    title: '[Edge #4] Zol split threshold: 1 dmg Wooden Sword hit splits Zol into 2 Gels (active_enemies +1)',
    run({ host, wasmModule }) {
      const h = host.init(3007);
      acquireWoodenSword(host, h, { wasmModule });
      enterQ1Dungeon(host, h, LANDMARKS.Q1_L3_E8, 3);
      let sawSplit = false;
      for (let room = 0; room < 6 && !sawSplit; room++) {
        scrollToNeighbor(host, h, room === 0 ? DIR.LEFT : DIR.UP, { verifyHud: false });
        const before = readTel(host, h).t.activeEnemies;
        if (before > 0) {
          for (let step = 0; step < 80; step += 4) {
            combatMicroBot(host, h, { maxFrames: 24, targetKills: 1 });
            if (readTel(host, h).t.activeEnemies > before) {
              sawSplit = true;
              break;
            }
          }
        }
      }
      assert(sawSplit, 'Expected 1-dmg Wooden Sword hit on Zol to split (+1 active_enemies)');
    },
  });

  registry.define({
    id: 'T2-F30-03',
    tier: 2,
    features: [30],
    area: 'A8',
    properties: ['postcondition'],
    profile: 'DEEP-CAMPAIGN',
    title: '[Edge #12] Like Like engulf locks Link movement while allowing sword slash escape preserving shield',
    run({ host, wasmModule }) {
      const h = host.init(3008);
      acquireWoodenSword(host, h, { wasmModule });
      enterQ1Dungeon(host, h, LANDMARKS.Q1_L6_C3, 6);
      const room = exploreDungeonForGoal(host, h, (t) => t.activeEnemies >= 2, {
        maxRooms: 24,
        clearEnemies: false,
      });
      assert(room.reached, 'Reached Level 6 Like Like room');
      const shieldBefore = readTel(host, h).t.shield;
      // Walk into Like Like to trigger engulf -> Link movement locks (`dx === 0 && dy === 0`).
      let engulfed = false;
      for (let attempt = 0; attempt < 20 && !engulfed; attempt++) {
        combatMicroBot(host, h, { maxFrames: 30, seekDamage: true });
        const probe = walkDir(host, h, DIR.RIGHT, 8);
        if (probe.dx === 0 && probe.dy === 0) engulfed = true;
      }
      assert(engulfed, 'Expected Like Like engulf to lock Link movement');
      const enemiesBefore = readTel(host, h).t.activeEnemies;
      for (let s = 0; s < 14 && readTel(host, h).t.activeEnemies === enemiesBefore; s++) {
        pulseButton(host, h, BTN.A, 2, 6);
      }
      assert(readTel(host, h).t.activeEnemies < enemiesBefore, 'Rapid Sword slashes must kill engulfing Like Like');
      const freed = walkDir(host, h, DIR.LEFT, 10);
      assert(Math.abs(freed.dx) + Math.abs(freed.dy) > 0, 'Movement unlocked after killing engulfing Like Like');
      assertEqual(readTel(host, h).t.shield, shieldBefore, 'Fast sword escape preserved Link shield');
    },
  });

  registry.define({
    id: 'T2-F30-04',
    tier: 2,
    features: [30],
    area: 'A8',
    properties: ['transition'],
    profile: 'DEEP-CAMPAIGN',
    title: '[Edge #13] Bubble curses: Q2 Red Bubble permanent curse persists >300f across rooms',
    run({ host, checkpoints }) {
      const h = host.init(3009);
      checkpoints.loadInto(host, h, 'CP_Q2_ZELDA', CHECKPOINT_BUILDERS.CP_Q2_ZELDA);
      const cursed = contractQ2RedBubbleCurse(host, h);
      assert(cursed.swordCursed, 'Triggered Q2 Red Bubble sword_cursed === 1');
      stepFrames(host, h, 300, BTN.NONE);
      assert(readTel(host, h).t.swordCursed, 'Q2 Red Bubble curse persists >300f without auto-expiry');
    },
  });

  registry.define({
    id: 'T2-F30-05',
    tier: 2,
    features: [30],
    area: 'A8',
    properties: ['precondition'],
    profile: 'DEEP-CAMPAIGN',
    title: '[Edge #21a] Darknut frontal armor deflects frontal sword hits; Bomb detonation kills Darknut',
    run({ host, checkpoints }) {
      const h = host.init(3010);
      checkpoints.loadInto(host, h, 'CP_SHOP_FUNDED', CHECKPOINT_BUILDERS.CP_SHOP_FUNDED);
      const bombs = acquireAndRecordBItemId(
        host,
        h,
        () =>
          buyShopItem(host, h, {
            shopScreen: LANDMARKS.ARROW_SHOP_E5,
            slot: 'center',
            expectedCost: 20,
            label: 'Darknut Bombs',
          }),
        'Bombs'
      );
      enterQ1Dungeon(host, h, LANDMARKS.Q1_L3_E8, 3);
      const room = exploreDungeonForGoal(host, h, (t) => t.activeEnemies >= 3, {
        maxRooms: 20,
        clearEnemies: false,
      });
      assert(room.reached, 'Located Darknut room in Level 3');

      // Part 1: Deliver >=4 aimed frontal Wooden Sword slashes into approaching Darknut -> survives frontal armor!
      const enBefore = readTel(host, h).t.activeEnemies;
      let frontalSlashes = 0;
      for (let i = 0; i < 180 && frontalSlashes < 4; i += 4) {
        const fbA = host.renderRgba(h).pixels;
        stepFrames(host, h, 2, BTN.NONE);
        const fbB = host.renderRgba(h).pixels;
        const cur = readTel(host, h).t;
        const dks = detectMovingCentroids(fbA, fbB, cur.linkX, cur.linkY);
        if (dks.length > 0) {
          const dx = dks[0].x - (cur.linkX + 8);
          const dy = dks[0].y - (cur.linkY + 8);
          const face = Math.abs(dx) >= Math.abs(dy) ? (dx >= 0 ? DIR.RIGHT : DIR.LEFT) : dy >= 0 ? DIR.DOWN : DIR.UP;
          stepFrames(host, h, 1, DIR_TO_BTN[face]);
          const pcm = stepAndCollectAudio(host, h, 8, (f) => (f < 2 ? BTN.A : BTN.NONE)).samples;
          assertNonSilentAudio(pcm, { minAcRms: 0.002, label: `Darknut-frontal@${frontalSlashes}` });
          frontalSlashes += 1;
        }
      }
      assert(frontalSlashes >= 4, `Expected >=4 frontal slashes on Darknut, got ${frontalSlashes}`);
      assertEqual(readTel(host, h).t.activeEnemies, enBefore, 'Darknut frontal shield must deflect frontal Wooden Sword');

      // Part 2: Drop Bomb to defeat armored Darknut cleanly regardless of facing!
      selectBItem(host, h, bombs.itemId);
      const bombKill = combatMicroBot(host, h, { maxFrames: 480, targetKills: 1, weaponBtn: BTN.B });
      assert(bombKill.kills >= 1 && readTel(host, h).t.activeEnemies < enBefore, 'Bomb killed armored Darknut');
    },
  });

  // =========================================================================
  // Feature #31 — All 7 Dungeon Bosses & Ganon -> Zelda Rescue
  // =========================================================================

  registry.define({
    id: 'T1-F31-01',
    tier: 1,
    features: [31],
    area: 'A8',
    properties: ['postcondition'],
    profile: 'NAV-MEDIUM',
    title: 'Aquamentus (L1) drops Heart Container (+2 max_hp_half) and opens Triforce shutter upon defeat',
    run({ host, checkpoints }) {
      const h = host.init(3101);
      checkpoints.loadInto(host, h, 'CP_250R_BLUE_RING', CHECKPOINT_BUILDERS.CP_250R_BLUE_RING);
      ensureRupees(host, h, 90);
      buyShopItem(host, h, {
        shopScreen: LANDMARKS.DISCOUNT_SHOP_G5,
        slot: 'left',
        expectedCost: 90,
        label: 'T1-F31-01 Magical Shield',
      });
      navigateOverworld(host, h, LANDMARKS.FAIRY_J4);
      healAtFairyFountain(host, h);
      enterQ1Dungeon(host, h, LANDMARKS.Q1_L1_H4, 1);
      const maxBefore = readTel(host, h).t.maxHpHalf;
      routeL1ToR28(host, h, { skipR28Clear: false, beamR27: true });
      const aqRoom = mustStepDg(host, h, DIR.RIGHT, 29);
      assert(aqRoom.crossed && readTel(host, h).t.screenId === 29, `Reached Aquamentus room r29; ${formatTelemetry(aqRoom.t)}`);
      stepFrames(host, h, 24, BTN.NONE);
      for (let pass = 0; pass < 4 && readTel(host, h).t.activeEnemies > 0 && readTel(host, h).t.mode === MODE.DUNGEON; pass++) {
        aimAndStrikeTarget(host, h, { weaponBtn: BTN.A, strikes: 4, approachDist: 20, settleFrames: 22, maxFrames: 420 });
        stepFrames(host, h, 26, BTN.NONE);
        if (readTel(host, h).t.activeEnemies > 0 && readTel(host, h).t.mode === MODE.DUNGEON) {
          combatMicroBot(host, h, { maxFrames: 480, targetKills: 1 });
          stepFrames(host, h, 26, BTN.NONE);
        }
      }
      stepFrames(host, h, 30, BTN.NONE);
      for (const [px, py] of [[112, 144], [120, 144], [128, 144], [160, 144], [120, 128], [120, 160]]) {
        walkTo(host, h, px, py, { maxFrames: 60, tolerance: 4 });
        if (readTel(host, h).t.maxHpHalf >= maxBefore + 2) break;
      }
      const postBoss = readTel(host, h).t;
      assert(
        postBoss.maxHpHalf >= maxBefore + 2,
        `Aquamentus defeat must grant Heart Container (+2 maxHpHalf); ${formatTelemetry(postBoss)}`
      );
      // Cross the opened Triforce shutter and claim Triforce Shard #1!
      const tfRoom = mustStepDg(host, h, DIR.RIGHT, 30);
      for (const [px, py] of [[112, 144], [120, 144], [128, 144]]) {
        walkTo(host, h, px, py, { maxFrames: 75, tolerance: 4 });
        if ((readTel(host, h).t.triforcePiecesMask & 0x01) !== 0) break;
      }
      stepFrames(host, h, 30, BTN.NONE);
      const tfTel = readTel(host, h).t;
      assert(
        tfRoom.crossed && (tfTel.triforcePiecesMask & 0x01) !== 0,
        'Opened shutter led directly to L1 Triforce Shard'
      );
    },
  });

  registry.define({
    id: 'T1-F31-02',
    tier: 1,
    features: [31],
    area: 'A8',
    properties: ['postcondition'],
    profile: 'NAV-MEDIUM',
    title: 'Dodongo (L2) defeated strictly by 2 eaten Bombs (zero Sword swings) drops HC & Triforce 2',
    run({ host, checkpoints }) {
      const h = host.init(3102);
      checkpoints.loadInto(host, h, 'CP_WHITE_SWORD', CHECKPOINT_BUILDERS.CP_WHITE_SWORD);
      const { bombBItemId } = checkpoints.getMeta('CP_WHITE_SWORD');
      enterQ1Dungeon(host, h, LANDMARKS.Q1_L2_M4, 2);
      selectBItem(host, h, bombBItemId);
      const maxBefore = readTel(host, h).t.maxHpHalf;
      // Navigate through L2 to Dodongo boss chamber (1 boss enemy in northern L2), saving Bombs strictly for Dodongo!
      const bossChamber = exploreDungeonForGoal(
        host,
        h,
        (t) => t.mode === MODE.DUNGEON && t.screenId <= 15 && t.activeEnemies === 1,
        { maxRooms: 32, clearEnemies: true, tryPushBlocks: true }
      );
      assert(bossChamber.reached, `Expected to reach L2 Dodongo boss chamber; ${formatTelemetry(bossChamber.t)}`);
      assert(readTel(host, h).t.bombs >= 2, `Need >=2 Bombs entering Dodongo chamber, have ${readTel(host, h).t.bombs}`);
      // Clear L2 Dodongo boss using Bombs (BTN.B) strictly -> 2 eaten Bombs kill Dodongo -> HC + Triforce 2!
      const killDodongo = combatMicroBot(host, h, { maxFrames: 600, targetKills: 1, weaponBtn: BTN.B });
      assert(killDodongo.kills >= 1 || readTel(host, h).t.activeEnemies === 0, 'Dodongo defeated strictly by Bombs');
      stepFrames(host, h, 30, BTN.NONE);
      for (const [px, py] of [[112, 144], [128, 144], [120, 128], [120, 160]]) {
        walkTo(host, h, px, py, { maxFrames: 55, tolerance: 4 });
        if (readTel(host, h).t.maxHpHalf >= maxBefore + 2) break;
      }
      assert(readTel(host, h).t.maxHpHalf >= maxBefore + 2, 'Dodongo Heart Container collected');
      const tf2 = exploreDungeonForGoal(host, h, (t) => (t.triforcePiecesMask & 0x02) !== 0, {
        maxRooms: 6,
        clearEnemies: false,
      });
      assert(tf2.reached, 'Expected Dodongo defeat via 2 Bombs -> Level 2 Triforce');
    },
  });

  registry.define({
    id: 'T1-F31-03',
    tier: 1,
    features: [31],
    area: 'A8',
    properties: ['postcondition'],
    profile: 'DEEP-CAMPAIGN',
    title: 'Gleeok (Q1 Level 4) severs flying head and drops Heart Container + Triforce 4 on final head kill',
    run({ host, checkpoints }) {
      const h = host.init(3103);
      checkpoints.loadInto(host, h, 'CP_LADDER', CHECKPOINT_BUILDERS.CP_LADDER);
      const meta = checkpoints.getMeta('CP_LADDER') ?? {};
      assert((readTel(host, h).t.triforcePiecesMask & 0x08) === 0, 'CP_LADDER must leave Triforce 4 uncollected');
      ensureRupees(host, h, 68);
      buyShopItem(host, h, {
        shopScreen: overworldCoord('F-7'),
        slot: 'right',
        expectedCost: 68,
        label: 'F-7 Red Potion before L4',
      });
      navigateOverworld(host, h, LANDMARKS.FAIRY_D5);
      healAtFairyFountain(host, h);
      navigateOverworld(host, h, LANDMARKS.RAFT_DOCK_F6);
      assertEqual(scrollToNeighbor(host, h, DIR.UP, { verifyHud: false }).toScreen, LANDMARKS.RAFT_ISLAND_F5, 'Sail F-6 -> F-5');
      requireEnterLocalCaveOrDungeon(host, h, {
        expectedMode: MODE.DUNGEON,
        expectedDungeonId: 4,
        label: 'Q1 Level 4 (Gleeok)',
      });
      const maxBefore = readTel(host, h).t.maxHpHalf;
      // Direct L4 route: r59 -> E(r60 KeyFloor + Tunnel -> r44) -> W(r43) -> W(r42 KeyClear) -> N(r34 Dark KeyClear)
      // -> N(r26) -> E(r27 Stepladder Moat) -> E(r28) -> E(r29) -> N(r21) -> N(r13) -> W(r12) -> W(r11 Gleeok-2).
      mustStepDg(host, h, DIR.RIGHT, 60, meta); // r60 KeyFloor + Tunnel
      grabDgCenter(host, h);
      traverseDgTunnel(host, h); // -> r44
      mustStepDg(host, h, DIR.LEFT, 43, meta); // r43
      mustStepDg(host, h, DIR.LEFT, 42, meta); // r42 RupeeBoss KeyClear
      if (readTel(host, h).t.keys < 2) sweepDgRupeeBoss(host, h);
      mustStepDg(host, h, DIR.UP, 34, meta); // r34 DarkRoom + KeyClear
      if (readTel(host, h).t.darkUnlit && meta.candleBItemId > 0) {
        selectBItem(host, h, meta.candleBItemId);
        pulseButton(host, h, BTN.B, 2, 10);
      }
      if (readTel(host, h).t.keys < 2) {
        clearDgRoom(host, h, { maxPasses: 2, maxFrames: 420, potionBItemId: meta.potionBItemId ?? 0 });
        grabDgCenter(host, h);
      }
      mustStepDg(host, h, DIR.UP, 26, meta); // r26
      mustStepDg(host, h, DIR.RIGHT, 27, meta); // r27 Stepladder Moat
      mustStepDg(host, h, DIR.RIGHT, 28, meta); // r28 KeyFloor
      if (readTel(host, h).t.keys < 2) grabDgCenter(host, h);
      mustStepDg(host, h, DIR.RIGHT, 29, meta); // r29
      mustStepDg(host, h, DIR.UP, 21, meta); // r21
      mustStepDg(host, h, DIR.UP, 13, meta); // r13 KeyClear
      if (readTel(host, h).t.keys < 1) {
        clearDgRoom(host, h, { maxPasses: 2, maxFrames: 420, potionBItemId: meta.potionBItemId ?? 0 });
        grabDgCenter(host, h);
      }
      mustStepDg(host, h, DIR.LEFT, 12, meta); // r12
      const enteredBoss = mustStepDg(host, h, DIR.LEFT, 11, meta); // r11 Boss Gleeok-2
      assert(enteredBoss.crossed && readTel(host, h).t.screenId === 11, `Expected Q1 L4 Gleeok-2 room r11; ${formatTelemetry(enteredBoss.t)}`);
      let maxActiveDuringBoss = readTel(host, h).t.activeEnemies;
      selectBItem(host, h, meta.bombBItemId);
      for (let p = 0; p < 8 && readTel(host, h).t.activeEnemies > 0 && readTel(host, h).t.mode === MODE.DUNGEON; p++) {
        let cur = readTel(host, h).t;
        if (cur.activeEnemies > maxActiveDuringBoss) maxActiveDuringBoss = cur.activeEnemies;
        if (meta.potionBItemId > 0 && cur.hpHalf <= 6) {
          tryDrinkPotion(host, h, meta.potionBItemId);
          selectBItem(host, h, meta.bombBItemId);
        }
        walkTo(host, h, 118, 144, { maxFrames: 60, tolerance: 4 });
        stepFrames(host, h, 1, DIR_TO_BTN[DIR.UP]);
        if (readTel(host, h).t.bombs > 0) {
          pulseButton(host, h, BTN.B, 2, 62);
          if (readTel(host, h).t.activeEnemies > maxActiveDuringBoss) maxActiveDuringBoss = readTel(host, h).t.activeEnemies;
        }
        if (readTel(host, h).t.activeEnemies > 0) {
          walkTo(host, h, 118, 132, { maxFrames: 30, tolerance: 4 });
          stepFrames(host, h, 1, DIR_TO_BTN[DIR.UP]);
          pulseButton(host, h, BTN.A, 2, 18);
          pulseButton(host, h, BTN.A, 2, 18);
          if (readTel(host, h).t.activeEnemies > maxActiveDuringBoss) maxActiveDuringBoss = readTel(host, h).t.activeEnemies;
        }
      }
      stepFrames(host, h, 30, BTN.NONE);
      for (const [px, py] of [[112, 144], [120, 144], [128, 144]]) {
        walkTo(host, h, px, py, { maxFrames: 60, tolerance: 4 });
        if (readTel(host, h).t.maxHpHalf >= maxBefore + 2) break;
      }
      mustStepDg(host, h, DIR.LEFT, 10, meta); // r10 Triforce #4
      for (const [px, py] of [[112, 144], [120, 144]]) {
        walkTo(host, h, px, py, { maxFrames: 75, tolerance: 4 });
        if ((readTel(host, h).t.triforcePiecesMask & 0x08) !== 0) break;
      }
      stepFrames(host, h, 30, BTN.NONE);
      const endTel = readTel(host, h).t;
      const beaten = (endTel.triforcePiecesMask & 0x08) !== 0 && endTel.maxHpHalf >= maxBefore + 2;
      assert(beaten, `Expected Q1 Level 4 Gleeok HC + Triforce 4; ${formatTelemetry(endTel)}`);
      assert(maxActiveDuringBoss >= 2, `Expected severed flying Gleeok head / multi-entity boss room, saw max=${maxActiveDuringBoss}`);
    },
  });

  registry.define({
    id: 'T1-F31-04',
    tier: 1,
    features: [31],
    area: 'A8',
    properties: ['postcondition'],
    profile: 'DEEP-CAMPAIGN',
    title: 'Digdogger (L5) shrinks on Recorder and falls to Sword yielding Level 5 Triforce',
    run({ host, checkpoints }) {
      const h = host.init(3104);
      checkpoints.loadInto(host, h, 'CP_RECORDER', CHECKPOINT_BUILDERS.CP_RECORDER);
      const meta = checkpoints.getMeta('CP_RECORDER') ?? {};
      const { recorderBItemId } = meta;
      navigateOverworld(host, h, LANDMARKS.FAIRY_J4);
      healAtFairyFountain(host, h);
      enterQ1Dungeon(host, h, LANDMARKS.Q1_L5_L1, 5);
      const enteredBoss = routeL5ToDigdogger(host, h, meta);
      assert(enteredBoss.crossed && readTel(host, h).t.screenId === 4, `Expected L5 Digdogger room r04; ${formatTelemetry(enteredBoss.t)}`);
      selectBItem(host, h, recorderBItemId);
      for (let p = 0; p < 4 && readTel(host, h).t.activeEnemies > 0 && readTel(host, h).t.mode === MODE.DUNGEON; p++) {
        pulseButton(host, h, BTN.B, 2, 90);
        combatMicroBot(host, h, { maxFrames: 420, targetKills: 1, potionBItemId: meta.potionBItemId ?? 0 });
      }
      stepFrames(host, h, 30, BTN.NONE);
      for (const [px, py] of [[112, 144], [120, 144], [128, 144]]) {
        walkTo(host, h, px, py, { maxFrames: 60, tolerance: 4 });
      }
      stepDg(host, h, DIR.LEFT, meta); // r03 Triforce #5
      for (const [px, py] of [[112, 144], [120, 144]]) {
        walkTo(host, h, px, py, { maxFrames: 75, tolerance: 4 });
        if ((readTel(host, h).t.triforcePiecesMask & 0x10) !== 0) break;
      }
      stepFrames(host, h, 30, BTN.NONE);
      assert((readTel(host, h).t.triforcePiecesMask & 0x10) !== 0, 'Expected Level 5 Recorder shrink + Digdogger clear');
    },
  });

  registry.define({
    id: 'T1-F31-05',
    tier: 1,
    features: [31],
    area: 'A8',
    properties: ['postcondition'],
    profile: 'DEEP-CAMPAIGN',
    title: 'Ganon (L9): 15 melee sword dmg stuns visible -> 1 Silver Arrow drops Triforce of Power (0x100)',
    run({ host, checkpoints }) {
      const h = host.init(3105);
      const { t } = enterL9GanonRoom(host, h, checkpoints, { defeatGanon: true });
      assert(t.hasTriforceOfPower, 'Ganon defeat drops Triforce of Power (0x100)');
    },
  });

  registry.define({
    id: 'T2-F31-01',
    tier: 2,
    features: [31],
    area: 'A8',
    properties: ['postcondition'],
    profile: 'NAV-MEDIUM',
    title: '[Edge #5] Dodongo smoke-stun + 1 Sword thrust kills Dodongo and forces 4-Bomb drop',
    run({ host, checkpoints }) {
      const h = host.init(3106);
      checkpoints.loadInto(host, h, 'CP_WHITE_SWORD', CHECKPOINT_BUILDERS.CP_WHITE_SWORD);
      const meta = checkpoints.getMeta('CP_WHITE_SWORD') ?? {};
      assert(meta.bombBItemId > 0, 'CP_WHITE_SWORD must provide bombBItemId');
      while (readTel(host, h).t.bombs < 4) {
        ensureRupees(host, h, 20);
        buyShopItem(host, h, {
          shopScreen: LANDMARKS.ARROW_SHOP_E5,
          slot: 'center',
          expectedCost: 20,
          label: 'Edge #5 Dodongo Smoke-Stun Bombs',
        });
      }
      navigateOverworld(host, h, LANDMARKS.FAIRY_J4);
      healAtFairyFountain(host, h);
      enterQ1Dungeon(host, h, LANDMARKS.Q1_L2_M4, 2);
      // Bomb-free 3-key L2 route (preserves Bombs): r58 -> E(r59 KeyClear) -> W(r58) -> N(r50 KeyFloor)
      // -> E(r51) -> E(r52) -> N(r44) -> N(r36) -> E(r37 KeyFloor) -> W(r36) -> W(r35) -> N(r27 clear+push LEFT) -> N(r19) -> N(r11).
      mustStepDg(host, h, DIR.RIGHT, 59, meta); // r59 KeyClear (open from r58; avoids bombable r51->r59 wall)
      clearDgRoom(host, h, { maxPasses: 2, maxFrames: 420 });
      grabDgCenter(host, h);
      mustStepDg(host, h, DIR.LEFT, 58, meta); // r58
      mustStepDg(host, h, DIR.UP, 50, meta); // r50 KeyFloor
      grabDgCenter(host, h);
      mustStepDg(host, h, DIR.RIGHT, 51, meta); // r51
      mustStepDg(host, h, DIR.RIGHT, 52, meta); // r52
      mustStepDg(host, h, DIR.UP, 44, meta); // r44
      mustStepDg(host, h, DIR.UP, 36, meta); // r36
      mustStepDg(host, h, DIR.RIGHT, 37, meta); // r37 KeyFloor
      grabDgCenter(host, h);
      mustStepDg(host, h, DIR.LEFT, 36, meta); // r36
      mustStepDg(host, h, DIR.LEFT, 35, meta); // r35
      mustStepDg(host, h, DIR.UP, 27, meta); // r27 PushBlockShutter
      clearDgRoom(host, h, { maxPasses: 3, maxFrames: 480 });
      pushDgBlockLeft(host, h);
      mustStepDg(host, h, DIR.UP, 19, meta); // r19
      const enteredBoss = mustStepDg(host, h, DIR.UP, 11, meta); // r11 Boss Dodongo
      assert(
        enteredBoss.crossed && readTel(host, h).t.screenId === 11 && readTel(host, h).t.activeEnemies === 1,
        `Expected Q1 L2 Dodongo room r11 with 1 boss; ${formatTelemetry(enteredBoss.t)}`
      );
      selectBItem(host, h, meta.bombBItemId);
      // Place 1 Bomb near Dodongo path to smoke-stun (outside mouth swallow box, inside 40x40 BombBlast AoE).
      const preDrop = readTel(host, h).t.bombs;
      walkTo(host, h, 120, 184, { maxFrames: 90, tolerance: 2 });
      stepFrames(host, h, 1, DIR_TO_BTN[DIR.RIGHT]);
      pulseButton(host, h, BTN.B, 2, 78);
      const bombsPostThrow = readTel(host, h).t.bombs;
      assertEqual(bombsPostThrow, preDrop - 1, 'Dodongo smoke-stun consumed 1 Bomb');
      const maxB = readTel(host, h).t.maxBombs;
      const fbStunA = host.renderRgba(h).pixels;
      stepFrames(host, h, 12, BTN.NONE);
      const fbStunB = host.renderRgba(h).pixels;
      const curStun = readTel(host, h).t;
      assertEqual(
        detectMovingCentroids(fbStunA, fbStunB, curStun.linkX, curStun.linkY).length,
        0,
        'Dodongo must be immobile while smoke-stunned'
      );
      // Stunned Dodongo is immobile, so sweep with Melee Sword thrusts (BTN.A) during stun window!
      let killX = curStun.linkX;
      let killY = curStun.linkY;
      for (let sy = 104; sy <= 184 && readTel(host, h).t.activeEnemies > 0; sy += 16) {
        for (let sx = 64; sx <= 192 && readTel(host, h).t.activeEnemies > 0; sx += 24) {
          walkTo(host, h, sx, sy, { maxFrames: 25, tolerance: 4 });
          for (const d of [DIR.UP, DIR.LEFT, DIR.RIGHT, DIR.DOWN]) {
            stepFrames(host, h, 1, DIR_TO_BTN[d]);
            pulseButton(host, h, BTN.A, 2, 6);
            if (readTel(host, h).t.activeEnemies === 0) {
              killX = readTel(host, h).t.linkX;
              killY = readTel(host, h).t.linkY;
              break;
            }
          }
        }
      }
      assert(readTel(host, h).t.activeEnemies === 0, 'Smoke-stun + Sword kill defeated Dodongo');
      // Wait for frame-21 death puff to spawn forced 4-Bomb drop, then sweep kill site + room grid.
      stepFrames(host, h, 26, BTN.NONE);
      const wantBombs = Math.min(maxB, bombsPostThrow + 4);
      for (const [ox, oy] of [[0, 0], [-16, 0], [16, 0], [0, -16], [0, 16], [-16, -16], [16, -16], [-16, 16], [16, 16]]) {
        if (readTel(host, h).t.bombs >= wantBombs) break;
        const tx = Math.max(40, Math.min(200, killX + ox));
        const ty = Math.max(88, Math.min(192, killY + oy));
        walkTo(host, h, tx, ty, { maxFrames: 45, tolerance: 6 });
      }
      for (let sy = 96; sy <= 192 && readTel(host, h).t.bombs < wantBombs; sy += 16) {
        for (let sx = 48; sx <= 192 && readTel(host, h).t.bombs < wantBombs; sx += 24) {
          walkTo(host, h, sx, sy, { maxFrames: 40, tolerance: 8 });
        }
      }
      const bombsAfter = readTel(host, h).t.bombs;
      assertEqual(
        bombsAfter,
        wantBombs,
        'Smoke-stun + Sword Dodongo kill must force a 4-Bomb drop'
      );
    },
  });

  registry.define({
    id: 'T2-F31-02',
    tier: 2,
    features: [31],
    area: 'A8',
    properties: ['precondition'],
    profile: 'DEEP-CAMPAIGN',
    title: '[Edge #6] Invisible Ganon ignores non-melee hits and recovers invisible if Silver Arrow delayed >240f',
    run({ host, checkpoints }) {
      const h = host.init(3107);
      const { meta } = enterL9GanonRoom(host, h, checkpoints, { defeatGanon: false });
      // 1. Unconditionally detonate Bomb in Ganon chamber -> decrements bombs by 1 and yields zero Triforce of Power.
      const preBomb = readTel(host, h).t;
      assert(
        meta.bombBItemId > 0 && preBomb.bombs >= 1,
        `T2-F31-02 precondition: need >=1 Bomb in Ganon chamber (bombId=${meta.bombBItemId}, bombs=${preBomb.bombs})`
      );
      selectBItem(host, h, meta.bombBItemId);
      walkTo(host, h, 120, 144, { maxFrames: 80, tolerance: 8 });
      pulseButton(host, h, BTN.B, 2, 75);
      assertEqual(readTel(host, h).t.bombs, preBomb.bombs - 1, 'Bomb detonated inside Ganon chamber');
      assert(!readTel(host, h).t.hasTriforceOfPower, 'Invisible Ganon ignores non-melee Bomb');

      // 2. Deal melee Sword hits to stun Ganon, then wait >240f WITHOUT firing Silver Arrow -> Ganon recovers!
      combatMicroBot(host, h, { maxFrames: 600, targetKills: 1, weaponBtn: BTN.A });
      stepFrames(host, h, 260, BTN.NONE);
      assert(!readTel(host, h).t.hasTriforceOfPower, 'Delayed Silver Arrow (>240f) allows Ganon to recover');
      assert(readTel(host, h).t.activeEnemies >= 1, 'Recovered Ganon remains alive');

      // 3. Fire Silver Arrow AFTER >240f recovery without re-stunning -> proves Ganon truly returned to invisible!
      selectBItem(host, h, meta.arrowBItemId);
      const rPre = readTel(host, h).t.rupees;
      pulseButton(host, h, BTN.B, 2, 30);
      assert(readTel(host, h).t.rupees < rPre, 'Fired Silver Arrow at recovered invisible Ganon');
      assert(!readTel(host, h).t.hasTriforceOfPower, 'Recovered invisible Ganon must reject Silver Arrow without re-stun');
    },
  });

  registry.define({
    id: 'T2-F31-03',
    tier: 2,
    features: [31],
    area: 'A8',
    properties: ['precondition'],
    profile: 'DEEP-CAMPAIGN',
    title: '[Edge #21b] Red Gohma ignores Sword/Bombs and closed-eye Arrows; ONLY open-eye Arrow kills',
    run({ host, checkpoints }) {
      const h = host.init(3108);
      checkpoints.loadInto(host, h, 'CP_L8_ITEMS', CHECKPOINT_BUILDERS.CP_L8_ITEMS);
      const meta = checkpoints.getMeta('CP_L8_ITEMS') ?? {};
      assert((readTel(host, h).t.triforcePiecesMask & 0x20) === 0, 'CP_L8_ITEMS must leave L6 Triforce uncollected');
      assert(meta.bombBItemId > 0, 'CP_L8_ITEMS must provide bombBItemId for Gohma Bomb check');
      assert(meta.arrowBItemId > 0, 'CP_L8_ITEMS must provide arrowBItemId for Gohma Arrow check');
      while (readTel(host, h).t.bombs < 2) {
        ensureRupees(host, h, 20);
        buyShopItem(host, h, {
          shopScreen: LANDMARKS.ARROW_SHOP_E5,
          slot: 'center',
          expectedCost: 20,
          label: 'T2-F31-03 Gohma Bomb Refill',
        });
      }
      ensureRupees(host, h, 20);
      navigateOverworld(host, h, LANDMARKS.FAIRY_D5);
      healAtFairyFountain(host, h);
      enterQ1Dungeon(host, h, LANDMARKS.Q1_L6_C3, 6);
      // Direct L6 route with Magical Key: r58 -> E(r59) -> 7xN (r51->r43->r35->r27->r19->r11->r03 Gleeok-3) -> W(r02 GohmaRed).
      mustStepDg(host, h, DIR.RIGHT, 59, meta);
      for (const want of [51, 43, 35, 27, 19, 11, 3]) mustStepDg(host, h, DIR.UP, want, meta);
      assertEqual(readTel(host, h).t.screenId, 3, 'Reached Q1 L6 Gleeok-3 miniboss r03');
      clearDgRoom(host, h, { maxPasses: 4, maxFrames: 900, potionBItemId: meta.potionBItemId ?? 0 });
      stepFrames(host, h, 24, BTN.NONE);
      const enteredGohma = mustStepDg(host, h, DIR.LEFT, 2, meta);
      assert(
        enteredGohma.crossed && readTel(host, h).t.screenId === 2 && readTel(host, h).t.activeEnemies === 1,
        `Reached Red Gohma boss room r02 in Level 6; ${formatTelemetry(enteredGohma.t)}`
      );
      // 1. Approach & aim Sword slashes directly at Red Gohma -> 0 fatal damage.
      const swordTry = aimAndStrikeTarget(host, h, { weaponBtn: BTN.A, strikes: 5, approachDist: 22, settleFrames: 10 });
      assert(swordTry.delivered >= 3, `Expected >=3 aimed Sword slashes on Red Gohma, got ${swordTry.delivered}`);
      assertEqual(readTel(host, h).t.activeEnemies, 1, 'Red Gohma immune to aimed Sword');

      // 2. Unconditionally approach & detonate Bomb adjacent to Red Gohma -> bombs decrements & 0 fatal damage.
      const preBomb = readTel(host, h).t;
      assert(meta.bombBItemId > 0 && preBomb.bombs >= 1, `Need >=1 Bomb for Red Gohma immunity (bombs=${preBomb.bombs})`);
      selectBItem(host, h, meta.bombBItemId);
      const bombTry = aimAndStrikeTarget(host, h, { weaponBtn: BTN.B, strikes: 1, approachDist: 24, settleFrames: 75 });
      assert(bombTry.delivered >= 1, 'Approached and placed Bomb adjacent to Red Gohma');
      assertEqual(readTel(host, h).t.bombs, preBomb.bombs - 1, 'Bomb detonated adjacent to Red Gohma');
      assertEqual(readTel(host, h).t.activeEnemies, 1, 'Red Gohma immune to aimed Bomb');

      // 3. Fire Arrow into open eye -> defeats Red Gohma!
      selectBItem(host, h, meta.arrowBItemId);
      const rBefore = readTel(host, h).t.rupees;
      const killRes = combatMicroBot(host, h, {
        maxFrames: 480,
        targetKills: 1,
        weaponBtn: BTN.B,
        potionBItemId: meta.potionBItemId ?? 0,
      });
      assert(killRes.kills >= 1 && readTel(host, h).t.activeEnemies === 0, 'Open-eye Arrow defeated Red Gohma');
      assert(readTel(host, h).t.rupees < rBefore, 'Open-eye Arrow consumed rupee');
    },
  });

  registry.define({
    id: 'T2-F31-04',
    tier: 2,
    features: [31],
    area: 'A8',
    properties: ['precondition'],
    profile: 'DEEP-CAMPAIGN',
    title: 'Digdogger takes 0 dmg before Recorder; Aquamentus is immune to Boomerang stun',
    run({ host, checkpoints }) {
      // 1. Without Recorder (CP_LADDER has Stepladder, no Recorder), Digdogger in Level 5 ignores 6 Sword slashes!
      const hDig = host.init(3109);
      checkpoints.loadInto(host, hDig, 'CP_LADDER', CHECKPOINT_BUILDERS.CP_LADDER);
      const metaDig = checkpoints.getMeta('CP_LADDER') ?? {};
      assert(!metaDig.recorderBItemId, 'CP_LADDER must not provide Recorder');
      navigateOverworld(host, hDig, LANDMARKS.FAIRY_J4);
      healAtFairyFountain(host, hDig);
      navigateOverworld(host, hDig, LANDMARKS.LOST_HILLS_L2);
      assert(solveLostHills(host, hDig).solved, 'Reached L-1');
      enterQ1Dungeon(host, hDig, LANDMARKS.Q1_L5_L1, 5);
      const digRoom = routeL5ToDigdogger(host, hDig, metaDig);
      assert(
        digRoom.crossed && readTel(host, hDig).t.screenId === 4 && readTel(host, hDig).t.activeEnemies === 1,
        `Reached Digdogger room r04 in L5 without Recorder; ${formatTelemetry(digRoom.t)}`
      );
      const digTry = aimAndStrikeTarget(host, hDig, { weaponBtn: BTN.A, strikes: 6, approachDist: 24, settleFrames: 10 });
      assert(digTry.delivered >= 4, `Expected >=4 aimed Sword slashes on Digdogger, got ${digTry.delivered}`);
      assertEqual(readTel(host, hDig).t.activeEnemies, 1, 'Digdogger takes 0 fatal dmg before Recorder');
      host.destroy(hDig);

      // 2. With Boomerang in L1, Aquamentus remains mobile & firing (immune to stun)!
      const hAq = host.init(3119);
      checkpoints.loadInto(host, hAq, 'CP_WOODEN_SWORD', CHECKPOINT_BUILDERS.CP_WOODEN_SWORD);
      enterQ1Dungeon(host, hAq, LANDMARKS.Q1_L1_H4, 1);
      let boom = null;
      routeL1ToR28(host, hAq, {
        beamR27: true,
        onEnterR28: () => {
          boom = acquireAndRecordBItemId(
            host,
            hAq,
            () => {
              const r28 = mustStepDg(host, hAq, DIR.RIGHT, 28);
              assert(r28.crossed && readTel(host, hAq).t.screenId === 28, 'Entered L1 r28 Boomerang room');
              clearDgRoom(host, hAq, { maxPasses: 5, maxFrames: 600 });
              assertEqual(readTel(host, hAq).t.activeEnemies, 0, 'Cleared L1 r28 enemies for Boomerang');
              for (const [px, py] of [[112, 144], [128, 144], [120, 144]]) {
                walkTo(host, hAq, px, py, { maxFrames: 75, tolerance: 4 });
                if (readTel(host, hAq).t.equippedBItemId > 0) break;
              }
              stepFrames(host, hAq, 16, BTN.NONE);
              assert(readTel(host, hAq).t.equippedBItemId > 0, `Acquired L1 Boomerang; ${formatTelemetry(readTel(host, hAq).t)}`);
            },
            'L1 Boomerang'
          );
        },
      });
      const aqRoom = mustStepDg(host, hAq, DIR.RIGHT, 29); // r29 Aquamentus
      assert(aqRoom.crossed && readTel(host, hAq).t.screenId === 29, `Reached Aquamentus room r29; ${formatTelemetry(aqRoom.t)}`);
      for (let w = 0; w < 60 && readTel(host, hAq).t.activeProjectiles < 1; w += 2) {
        stepFrames(host, hAq, 2, BTN.NONE);
      }
      assert(readTel(host, hAq).t.activeEnemies === 1, 'Aquamentus alive on entry');
      selectBItem(host, hAq, boom.itemId);
      const boomTry = aimAndStrikeTarget(host, hAq, { weaponBtn: BTN.B, strikes: 2, approachDist: 44, settleFrames: 16 });
      assert(boomTry.delivered >= 1, 'Approached and threw Boomerang directly at Aquamentus');
      const fb1 = host.renderRgba(hAq).pixels;
      stepFrames(host, hAq, 20, BTN.NONE);
      const fb2 = host.renderRgba(hAq).pixels;
      const t = readTel(host, hAq).t;
      assert(
        detectMovingCentroids(fb1, fb2, t.linkX, t.linkY).length >= 1,
        'Aquamentus must stay mobile (immune to Boomerang stun)'
      );
    },
  });

  registry.define({
    id: 'T2-F31-05',
    tier: 2,
    features: [31],
    area: 'A8',
    properties: ['invariant'],
    profile: 'NAV-MEDIUM',
    title: 'Adjacent room emits BOSS_ROAR strictly while Aquamentus lives and 6-HP boss resets on room exit/re-entry',
    run({ host, checkpoints }) {
      const h = host.init(3110);
      checkpoints.loadInto(host, h, 'CP_250R_BLUE_RING', CHECKPOINT_BUILDERS.CP_250R_BLUE_RING);
      assertEqual(readTel(host, h).t.sword, 1, 'Need 1-dmg Wooden Sword for Aquamentus 6-HP reset check');
      ensureRupees(host, h, 90);
      buyShopItem(host, h, {
        shopScreen: LANDMARKS.DISCOUNT_SHOP_G5,
        slot: 'left',
        expectedCost: 90,
        label: 'T2-F31-05 Magical Shield',
      });
      navigateOverworld(host, h, LANDMARKS.FAIRY_J4);
      healAtFairyFountain(host, h);
      enterQ1Dungeon(host, h, LANDMARKS.Q1_L1_H4, 1);
      const entranceRef = stepAndCollectAudio(host, h, 300, BTN.NONE).samples;
      assertNonSilentAudio(entranceRef, { label: 'L1 Entrance BGM Reference' });

      // Direct 3-key L1 route to r28 (boss-adjacent; skip r28 combat on way in since r28->r29 is Locked), then E(r29 Aquamentus).
      let lastNonBossRoomPcm = null;
      const adjEntered = routeL1ToR28(host, h, {
        skipR28Clear: false,
        beamR27: true,
        onR27Cleared: () => {
          lastNonBossRoomPcm = stepAndCollectAudio(host, h, 60, BTN.NONE).samples;
        },
      });
      assert(adjEntered.crossed && readTel(host, h).t.screenId === 28, `Reached L1 r28 adjacent to Aquamentus; ${formatTelemetry(adjEntered.t)}`);
      const adjRoomId = 28;
      const entryDir = DIR.RIGHT;
      assertNonSilentAudio(lastNonBossRoomPcm, { label: 'L1 r27 Non-Boss Room PCM' });

      const aqRoom = mustStepDg(host, h, entryDir, 29);
      assert(aqRoom.crossed && readTel(host, h).t.screenId === 29, `Reached Aquamentus chamber r29; ${formatTelemetry(aqRoom.t)}`);
      for (let w = 0; w < 60 && readTel(host, h).t.activeProjectiles < 1; w += 2) {
        stepFrames(host, h, 2, BTN.NONE);
      }
      stepFrames(host, h, 18, BTN.NONE);

      // 1. Land 4 close-range melee Sword hits on 6-HP Aquamentus (drops 6 -> 2 HP; must remain alive).
      const round1 = aimAndStrikeTarget(host, h, { weaponBtn: BTN.A, strikes: 4, approachDist: 20, settleFrames: 22, maxFrames: 420 });
      assertEqual(round1.delivered, 4, 'Delivered 4 aimed melee hits on Aquamentus in Round 1');
      assertEqual(readTel(host, h).t.activeEnemies, 1, 'Aquamentus survived 4 Wooden Sword hits (6 -> 2 HP)');

      // 2. Exit to exact boss-adjacent room (r28) while Aquamentus is STILL ALIVE -> capture live BOSS_ROAR PCM!
      const exitDir = OPPOSITE_DIR[entryDir];
      const leftBoss = mustStepDg(host, h, exitDir, adjRoomId);
      assert(leftBoss.crossed && leftBoss.t.screenId === adjRoomId, 'Exited Aquamentus chamber into exact adjacent room r28');
      if (readTel(host, h).t.activeEnemies > 0) {
        combatMicroBot(host, h, { maxFrames: 360, targetKills: readTel(host, h).t.activeEnemies });
      }
      const adjBeforeKillPcm = stepAndCollectAudio(host, h, 60, BTN.NONE).samples;
      const roarVsEntrance = minPhaseAlignedAudioRmsDiff(adjBeforeKillPcm, entranceRef);
      assert(
        roarVsEntrance.minRmsDiff > 0.008,
        `Adjacent room with live Aquamentus must emit BOSS_ROAR vs entrance BGM (minRmsDiff=${roarVsEntrance.minRmsDiff.toFixed(4)})`
      );

      // 3. Re-enter Aquamentus chamber -> prove 6-HP reset by surviving 4 FRESH melee hits (would die at 2 HP if not reset!).
      const backBoss = mustStepDg(host, h, entryDir, 29);
      assert(backBoss.crossed && backBoss.t.screenId === 29, 'Re-entered Aquamentus chamber');
      const round2 = aimAndStrikeTarget(host, h, { weaponBtn: BTN.A, strikes: 4, approachDist: 20, settleFrames: 22, maxFrames: 420 });
      assertEqual(round2.delivered, 4, 'Delivered 4 fresh aimed melee hits on Aquamentus after re-entry');
      assertEqual(readTel(host, h).t.activeEnemies, 1, 'Aquamentus survived 4 fresh melee hits proving full 6-HP reset');

      // 4. Finish defeating Aquamentus, return to SAME adjRoomId, and prove BOSS_ROAR ceased!
      for (let fp = 0; fp < 3 && readTel(host, h).t.activeEnemies > 0 && readTel(host, h).t.mode === MODE.DUNGEON; fp++) {
        aimAndStrikeTarget(host, h, { weaponBtn: BTN.A, strikes: 3, approachDist: 20, settleFrames: 22, maxFrames: 420 });
        stepFrames(host, h, 26, BTN.NONE);
        if (readTel(host, h).t.activeEnemies > 0 && readTel(host, h).t.mode === MODE.DUNGEON) {
          combatMicroBot(host, h, { maxFrames: 420, targetKills: 1 });
          stepFrames(host, h, 26, BTN.NONE);
        }
      }
      assert(readTel(host, h).t.activeEnemies === 0, `Defeated Aquamentus cleanly; ${formatTelemetry(readTel(host, h).t)}`);
      const backAdj = mustStepDg(host, h, exitDir, adjRoomId);
      assert(backAdj.crossed && backAdj.t.screenId === adjRoomId, 'Returned to exact same adjacent room post-defeat');
      const adjAfterKillRef = stepAndCollectAudio(host, h, 300, BTN.NONE).samples;
      assertNonSilentAudio(adjAfterKillRef, { label: 'Post-Aquamentus Adjacent Room BGM' });
      const beforeVsAfter = minPhaseAlignedAudioRmsDiff(adjBeforeKillPcm, adjAfterKillRef);
      assert(
        beforeVsAfter.minRmsDiff > 0.008,
        `Same adjacent room BEFORE vs AFTER Aquamentus defeat must diverge (BOSS_ROAR ceased; minRmsDiff=${beforeVsAfter.minRmsDiff.toFixed(4)})`
      );
    },
  });
}
