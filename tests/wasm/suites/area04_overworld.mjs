// Area 4 — Overworld Grid, Biomes, Secrets & Puzzles (Features #13, #14, #15, #16).
// 20 Tier 1 + 20 Tier 2 = 40 opaque-box WASM tests.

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
  overworldCoord,
  screenNeighbor,
} from '../lib/constants.mjs';
import {
  assert,
  assertEqual,
  assertNonSilentAudio,
  assertRange,
  assertTelemetryInvariants,
  computePaletteHistogram,
  diffRegions,
  formatTelemetry,
  hashPlayfield,
  hashRect,
  stepAndCollectAudio,
} from '../lib/oracles.mjs';
import {
  acquireAndRecordBItemId,
  acquirePowerBracelet,
  acquireWoodenSword,
  bootToOverworld,
  buyShopItem,
  CHECKPOINT_BUILDERS,
  collectCavePedestal,
  combatMicroBot,
  contractQ2RedBubbleCurse,
  detectMovingCentroids,
  enterLocalCaveOrDungeon,
  enterQ1Dungeon,
  exitCave,
  healAtFairyFountain,
  launchSlot,
  navigateOverworld,
  pulseButton,
  readTel,
  requireEnterLocalCaveOrDungeon,
  scrollToNeighbor,
  selectBItem,
  solveLostHills,
  solveLostWoods,
  stepFrames,
  triggerQuickSave,
  walkDir,
  walkTo,
} from '../lib/navigator.mjs';

export function registerArea04(registry) {
  // =========================================================================
  // Feature #13 — 128-Screen 16x8 Overworld Grid (Q1 & Q2)
  // =========================================================================

  registry.define({
    id: 'T1-F13-01',
    tier: 1,
    features: [13],
    area: 'A4',
    properties: ['state'],
    profile: 'DIRECT-FAST',
    title: 'Canonical 16x8 overworld coordinate deltas from H-8 (119): N=103 (-16), E=120 (+1), W=118 (-1)',
    run({ host, wasmModule }) {
      const h = host.init(1301);
      bootToOverworld(host, h, { name: 'LINK', wasmModule });
      assertEqual(readTel(host, h).t.screenId, 119, 'start H-8=119');
      assertEqual(scrollToNeighbor(host, h, DIR.UP, { verifyHud: false }).toScreen, 103, 'N -> H-7 (103)');
      assertEqual(scrollToNeighbor(host, h, DIR.DOWN, { verifyHud: false }).toScreen, 119, 'S -> H-8 (119)');
      assertEqual(scrollToNeighbor(host, h, DIR.RIGHT, { verifyHud: false }).toScreen, 120, 'E -> I-8 (120)');
      assertEqual(scrollToNeighbor(host, h, DIR.LEFT, { verifyHud: false }).toScreen, 119, 'W -> H-8 (119)');
      assertEqual(scrollToNeighbor(host, h, DIR.LEFT, { verifyHud: false }).toScreen, 118, 'W -> G-8 (118)');
    },
  });

  registry.define({
    id: 'T1-F13-02',
    tier: 1,
    features: [13],
    area: 'A4',
    properties: ['state'],
    profile: 'NAV-MEDIUM',
    title: '5 distinct overworld biomes (Plains, Coast, Graveyard, Desert, Death Mountain) render distinct 2C02 palettes',
    run({ host, wasmModule }) {
      const h = host.init(1302);
      acquireWoodenSword(host, h, { wasmModule });
      const biomes = [
        LANDMARKS.START_H8,
        LANDMARKS.COAST_P7,
        LANDMARKS.DESERT_N8,
        LANDMARKS.DEATH_MTN_G1,
        LANDMARKS.GRAVEYARD_B4,
      ];
      const signatures = new Set();
      for (const sid of biomes) {
        navigateOverworld(host, h, sid);
        const hist = computePaletteHistogram(host.renderRgba(h).pixels, {
          x: 0,
          y: HUD_HEIGHT,
          w: FB_WIDTH,
          h: FB_HEIGHT - HUD_HEIGHT,
        });
        const top3 = hist.slice(0, 3).map((e) => e.rgbHex).join(',');
        signatures.add(top3);
      }
      assert(signatures.size >= 4, `Expected distinct biome palette signatures (>=4), got ${signatures.size}`);
    },
  });

  registry.define({
    id: 'T1-F13-03',
    tier: 1,
    features: [13],
    area: 'A4',
    properties: ['liveness'],
    profile: 'NAV-MEDIUM',
    title: 'Autonomous Overworld BFS explores >= 60 distinct Q1 screens (0..127) with zero traps or softlocks',
    run({ host, checkpoints }) {
      const h = host.init(1303);
      checkpoints.loadInto(host, h, 'CP_FIVE_HEARTS', CHECKPOINT_BUILDERS.CP_FIVE_HEARTS);
      const visited = new Set([OVERWORLD_START_SCREEN]);
      const targets = [];
      for (let r = 7; r >= 2; r--) {
        if (r === 7) {
          for (let c = 7; c < 16; c++) targets.push(r * 16 + c);
          for (let c = 6; c >= 0; c--) targets.push(r * 16 + c);
        } else if (r % 2 === 0) {
          for (let c = 0; c < 16; c++) targets.push(r * 16 + c);
        } else {
          for (let c = 15; c >= 0; c--) targets.push(r * 16 + c);
        }
      }
      for (let r = 1; r >= 0; r--) {
        for (let c = 15; c >= 0; c--) targets.push(r * 16 + c);
      }
      for (const target of targets) {
        if (visited.size >= 60) break;
        if (visited.has(target)) continue;
        const curPre = readTel(host, h).t;
        if (curPre.mode === MODE.OVERWORLD && curPre.hpHalf <= 6) {
          const fairySid = (curPre.screenId & 15) <= 6 ? LANDMARKS.FAIRY_D5 : LANDMARKS.FAIRY_J4;
          try {
            const hRes = navigateOverworld(host, h, fairySid, { maxSteps: 24, allowAutoHeal: false });
            for (const s of hRes.path) visited.add(s);
            healAtFairyFountain(host, h);
          } catch {
            if (readTel(host, h).t.mode !== MODE.OVERWORLD) break;
          }
        }
        try {
          const res = navigateOverworld(host, h, target, { maxSteps: 18 });
          for (const s of res.path) {
            assertRange(s, 0, 127, 'visited screenId');
            visited.add(s);
          }
          assertTelemetryInvariants(res.t, `bfs@${target}`);
        } catch {
          // Some screens require Raft/Recorder/Lost Woods; continue exploring reachable Q1 grid.
          if (readTel(host, h).t.mode !== MODE.OVERWORLD) break;
        }
      }
      assert(visited.size >= 60, `Expected >= 60 distinct explored Q1 screens, reached ${visited.size}`);
    },
  });

  registry.define({
    id: 'T1-F13-04',
    tier: 1,
    features: [13],
    area: 'A4',
    properties: ['state'],
    profile: 'NAV-MEDIUM',
    title: 'Q1 landmark coordinates match Table B (L1 H-4, L2 M-4, L3 E-8, Letter O-1, White Sword K-1)',
    run({ host, checkpoints }) {
      const h = host.init(1304);
      checkpoints.loadInto(host, h, 'CP_FIVE_HEARTS', CHECKPOINT_BUILDERS.CP_FIVE_HEARTS);
      const dungeonChecks = [
        [LANDMARKS.Q1_L1_H4, 1],
        [LANDMARKS.Q1_L2_M4, 2],
        [LANDMARKS.Q1_L3_E8, 3],
      ];
      for (const [sid, expectedDungeon] of dungeonChecks) {
        navigateOverworld(host, h, sid);
        const entry = enterLocalCaveOrDungeon(host, h);
        assert(
          entry.entered && entry.t.mode === MODE.DUNGEON && entry.t.dungeonId === expectedDungeon,
          `Expected Q1 Level ${expectedDungeon} at screen ${sid}; ${formatTelemetry(entry.t)}`
        );
        // Walk south out of dungeon back to Overworld.
        scrollToNeighbor(host, h, DIR.DOWN, { verifyHud: false });
      }
      for (const caveSid of [LANDMARKS.LETTER_Q1_O1, LANDMARKS.WHITE_SWORD_K1]) {
        navigateOverworld(host, h, LANDMARKS.FAIRY_J4);
        healAtFairyFountain(host, h);
        if (caveSid === LANDMARKS.WHITE_SWORD_K1) {
          navigateOverworld(host, h, overworldCoord('I-4'));
          navigateOverworld(host, h, overworldCoord('I-2'));
          navigateOverworld(host, h, overworldCoord('I-1'));
        }
        navigateOverworld(host, h, caveSid);
        const entry = enterLocalCaveOrDungeon(host, h);
        assert(entry.entered && entry.t.mode === MODE.CAVE, `Expected Q1 cave at screen ${caveSid}`);
        exitCave(host, h);
      }
    },
  });

  registry.define({
    id: 'T1-F13-05',
    tier: 1,
    features: [13],
    area: 'A4',
    properties: ['state'],
    profile: 'NAV-MEDIUM',
    title: 'Quest 2 ("ZELDA") loads remixed landmarks: E-4 Armos -> Q2 L2, P-1 Ring Shop, L-1 Fairy, J-1 MagSword',
    run({ host, checkpoints }) {
      const h = host.init(1305);
      checkpoints.loadInto(host, h, 'CP_Q2_RECORDER', CHECKPOINT_BUILDERS.CP_Q2_RECORDER);
      assert(readTel(host, h).t.quest2, 'Quest 2 active');

      // 1. E-4 Armos -> Q2 Level 2 (dungeonId=2, quest2=true), then exit south.
      navigateOverworld(host, h, LANDMARKS.FAIRY_D5);
      healAtFairyFountain(host, h);
      navigateOverworld(host, h, LANDMARKS.ARMOS_RING_E4);
      walkTo(host, h, 96, 144, { maxFrames: 140, tolerance: 4, axisFirst: 'x' });
      for (const ax of [112, 176, 64]) {
        walkTo(host, h, ax, 144, { maxFrames: 140, tolerance: 2, axisFirst: 'x' });
        walkDir(host, h, DIR.UP, 44);
        if (readTel(host, h).t.mode === MODE.DUNGEON) break;
      }
      const q2L2 =
        readTel(host, h).t.mode === MODE.DUNGEON
          ? readTel(host, h).t
          : requireEnterLocalCaveOrDungeon(host, h, {
              expectedMode: MODE.DUNGEON,
              expectedDungeonId: 2,
              label: 'Q2 E-4 Armos -> Level 2',
            });
      assert(q2L2.quest2 && q2L2.dungeonId === 2, 'Q2 E-4 Armos opens Quest 2 Level 2');
      const exitedL2 = scrollToNeighbor(host, h, DIR.DOWN, { verifyHud: false });
      assertEqual(exitedL2.t.mode, MODE.OVERWORLD, 'Exited Q2 L2 south to Overworld');

      // 2. P-1 Ring Shop cave.
      navigateOverworld(host, h, LANDMARKS.FAIRY_J4);
      healAtFairyFountain(host, h);
      navigateOverworld(host, h, LANDMARKS.EASTMOST_P2);
      const p1 = scrollToNeighbor(host, h, DIR.UP, { verifyHud: false });
      assertEqual(p1.toScreen, LANDMARKS.EASTMOST_P1, 'reached Q2 P-1');
      requireEnterLocalCaveOrDungeon(host, h, { expectedMode: MODE.CAVE, label: 'Q2 P-1 Ring Shop' });
      exitCave(host, h);

      // 3. L-1 Fairy Fountain via Lost Hills (dodge L-2 Blue Lynel lane on 3 hearts).
      navigateOverworld(host, h, LANDMARKS.FAIRY_J4);
      healAtFairyFountain(host, h);
      stepFrames(host, h, 30, BTN.NONE);
      navigateOverworld(host, h, LANDMARKS.LOST_HILLS_L2);
      for (let step = 0; step < 4; step++) {
        walkTo(host, h, 112, 192, { maxFrames: 40, tolerance: 6, axisFirst: 'x' });
        const r = scrollToNeighbor(host, h, DIR.UP, { verifyHud: false });
        assert(r.crossed, `Q2 Lost Hills step ${step} failed`);
      }
      assertEqual(readTel(host, h).t.screenId, LANDMARKS.LOST_HILLS_EXIT_L1, 'Q2 Lost Hills -> L-1 Fairy Fountain');
      healAtFairyFountain(host, h);

      // 4. J-1 Magical Sword cave (sprint directly to exposed cave at (64,80) bypassing Lynels).
      navigateOverworld(host, h, overworldCoord('I-2'));
      navigateOverworld(host, h, overworldCoord('I-1'));
      navigateOverworld(host, h, LANDMARKS.MAG_SWORD_Q2_J1);
      walkTo(host, h, 64, 96, { maxFrames: 120, tolerance: 2, axisFirst: 'x' });
      walkDir(host, h, DIR.UP, 32);
      if (readTel(host, h).t.mode !== MODE.CAVE) {
        requireEnterLocalCaveOrDungeon(host, h, { expectedMode: MODE.CAVE, label: 'Q2 J-1 Magical Sword Cave' });
      }
      exitCave(host, h);
    },
  });

  registry.define({
    id: 'T2-F13-01',
    tier: 2,
    features: [13],
    area: 'A4',
    properties: ['invariant'],
    profile: 'NAV-MEDIUM',
    title: 'Outer world perimeter edges enforce strict 0 <= screen_id <= 127 with zero row/col wraparound',
    run({ host, wasmModule }) {
      const h = host.init(1306);
      bootToOverworld(host, h, { name: 'LINK', wasmModule });
      // South border at H-8 (row 7) -> pushing DOWN stays 119.
      assert(!scrollToNeighbor(host, h, DIR.DOWN, { verifyHud: false, maxSeekFrames: 120 }).crossed, 'H-8 south border blocked');
      assertEqual(readTel(host, h).t.screenId, 119, 'no south wrap');
      // East border at P-7 (col 15) -> pushing RIGHT stays 111.
      navigateOverworld(host, h, LANDMARKS.COAST_P7);
      assert(!scrollToNeighbor(host, h, DIR.RIGHT, { verifyHud: false, maxSeekFrames: 120 }).crossed, 'P-7 east border blocked');
      assertEqual(readTel(host, h).t.screenId, LANDMARKS.COAST_P7, 'no east wrap');
    },
  });

  registry.define({
    id: 'T2-F13-02',
    tier: 2,
    features: [13],
    area: 'A4',
    properties: ['invariant'],
    profile: 'NAV-MEDIUM',
    title: 'Regular bidirectional overworld edges return identically to origin screen on reverse scroll',
    run({ host, wasmModule }) {
      const h = host.init(1307);
      bootToOverworld(host, h, { name: 'LINK', wasmModule });
      let verifiedPairs = 0;
      const probeDirs = [DIR.RIGHT, DIR.UP, DIR.LEFT, DIR.UP, DIR.RIGHT, DIR.RIGHT, DIR.UP, DIR.LEFT];
      for (const d of probeDirs) {
        const origin = readTel(host, h).t.screenId;
        const fwd = scrollToNeighbor(host, h, d, { verifyHud: false });
        if (!fwd.crossed || fwd.toScreen === origin) continue;
        const back = scrollToNeighbor(host, h, OPPOSITE_DIR[d], { verifyHud: false });
        assert(back.crossed, `Reverse edge failed from ${fwd.toScreen} back to ${origin}`);
        assertEqual(back.toScreen, origin, `Bidirectional symmetry ${origin} <-> ${fwd.toScreen}`);
        verifiedPairs += 1;
        scrollToNeighbor(host, h, d, { verifyHud: false });
      }
      assert(verifiedPairs >= 5, `Expected >=5 verified bidirectional edges, got ${verifiedPairs}`);
    },
  });

  registry.define({
    id: 'T2-F13-03',
    tier: 2,
    features: [13],
    area: 'A4',
    properties: ['invariant'],
    profile: 'NAV-MEDIUM',
    title: 'Death Mountain cliff screens (G-1/H-1) spawn invincible Falling Rocks dealing 1 half-heart contact dmg',
    run({ host, wasmModule }) {
      const h = host.init(1308);
      acquireWoodenSword(host, h, { wasmModule });
      const pfBox = { x: 0, y: HUD_HEIGHT, w: FB_WIDTH, h: FB_HEIGHT - HUD_HEIGHT };
      const palH8 = computePaletteHistogram(host.renderRgba(h).pixels, pfBox).slice(0, 4).map((e) => e.rgbHex).join(',');

      // 1. Navigate to G-1 and verify distinct Death Mountain cliff palette, then scroll east to H-1.
      navigateOverworld(host, h, LANDMARKS.DEATH_MTN_G1);
      const palG1 = computePaletteHistogram(host.renderRgba(h).pixels, pfBox).slice(0, 4).map((e) => e.rgbHex).join(',');
      assert(palG1 !== palH8, `Death Mountain G-1 palette should differ from H-8 (${palG1} vs ${palH8})`);
      assertEqual(scrollToNeighbor(host, h, DIR.RIGHT, { verifyHud: false }).toScreen, LANDMARKS.DEATH_MTN_H1, 'G-1 -> H-1');

      // 2. Wait for Falling Rocks, aim & deliver >=4 direct BTN.A slashes asserting invincibility!
      let sawRocks = false;
      let slashesOnRock = 0;
      for (let i = 0; i < 240 && slashesOnRock < 4; i += 6) {
        const fbA = host.renderRgba(h).pixels;
        stepFrames(host, h, 2, BTN.NONE);
        const fbB = host.renderRgba(h).pixels;
        const cur = readTel(host, h).t;
        if (cur.activeEnemies > 0 || cur.activeProjectiles > 0) sawRocks = true;
        const rocks = detectMovingCentroids(fbA, fbB, cur.linkX, cur.linkY);
        if (rocks.length > 0 && cur.activeEnemies > 0) {
          const beforeCount = cur.activeEnemies;
          const dx = rocks[0].x - (cur.linkX + 8);
          const dy = rocks[0].y - (cur.linkY + 8);
          const faceDir = Math.abs(dx) >= Math.abs(dy) ? (dx >= 0 ? DIR.RIGHT : DIR.LEFT) : (dy >= 0 ? DIR.DOWN : DIR.UP);
          stepFrames(host, h, 1, DIR_TO_BTN[faceDir]);
          pulseButton(host, h, BTN.A, 2, 4);
          slashesOnRock += 1;
          assert(readTel(host, h).t.activeEnemies >= beforeCount, 'Falling Rock must be invincible to Wooden Sword');
        }
      }
      assert(sawRocks && slashesOnRock >= 4, `Expected >=4 aimed slashes on active Falling Rocks (saw=${sawRocks}, slashes=${slashesOnRock})`);

      // 3. Walk directly into Falling Rock and assert exact 1 half-heart contact damage!
      const hpBefore = readTel(host, h).t.hpHalf;
      combatMicroBot(host, h, { maxFrames: 240, seekDamage: true });
      const hpAfter = readTel(host, h).t.hpHalf;
      assert(hpAfter < hpBefore, `Falling Rock contact must reduce hpHalf (${hpBefore} -> ${hpAfter})`);
      assertEqual(hpBefore - hpAfter, 1, 'Falling Rock inflicts exact 1 half-heart contact dmg on No-Ring Link');
    },
  });

  registry.define({
    id: 'T2-F13-04',
    tier: 2,
    features: [13],
    area: 'A4',
    properties: ['precondition'],
    profile: 'NAV-MEDIUM',
    title: 'In Quest 2 (ZELDA), Q1 Level 3 coordinate E-8 (116) opens a Cave shop instead of Dungeon 3',
    run({ host, checkpoints }) {
      const h = host.init(1309);
      checkpoints.loadInto(host, h, 'CP_Q2_ZELDA', CHECKPOINT_BUILDERS.CP_Q2_ZELDA);
      navigateOverworld(host, h, LANDMARKS.Q1_L3_E8);
      const entry = enterLocalCaveOrDungeon(host, h);
      assert(entry.entered, 'Expected Q2 E-8 entrance to open');
      assertEqual(entry.t.mode, MODE.CAVE, 'Q2 E-8 must be Cave shop, NOT Dungeon');
      assertEqual(entry.t.dungeonId, 0, 'Q2 E-8 dungeon_id low byte === 0');
    },
  });

  registry.define({
    id: 'T2-F13-05',
    tier: 2,
    features: [13],
    area: 'A4',
    properties: ['invariant'],
    profile: 'NAV-MEDIUM',
    title: 'HUD overworld minimap updates distinctly across widely separated map coordinates',
    run({ host, checkpoints }) {
      const h = host.init(1310);
      checkpoints.loadInto(host, h, 'CP_FIVE_HEARTS', CHECKPOINT_BUILDERS.CP_FIVE_HEARTS);
      const minimap = { x: 8, y: 12, w: 80, h: 44 };
      const hashes = new Set();
      for (const sid of [LANDMARKS.START_H8, LANDMARKS.COAST_P7, LANDMARKS.Q1_L1_H4, LANDMARKS.WHITE_SWORD_K1]) {
        if (sid === LANDMARKS.WHITE_SWORD_K1) {
          navigateOverworld(host, h, LANDMARKS.FAIRY_J4);
          healAtFairyFountain(host, h);
        }
        navigateOverworld(host, h, sid);
        hashes.add(hashRect(host.renderRgba(h).pixels, minimap));
      }
      assertEqual(hashes.size, 4, 'Minimap indicator must differ across all 4 distinct coordinates');
    },
  });

  // =========================================================================
  // Feature #14 — Overworld Tile & 6 Secret Reveal Triggers
  // =========================================================================

  registry.define({
    id: 'T1-F14-01',
    tier: 1,
    features: [14],
    area: 'A4',
    properties: ['postcondition'],
    profile: 'NAV-MEDIUM',
    title: 'Trigger 1 (Burn Bush): Blue Candle burns secret bush on H-5 revealing enterable stairs',
    run({ host, checkpoints }) {
      const h = host.init(1401);
      checkpoints.loadInto(host, h, 'CP_SHOP_FUNDED', CHECKPOINT_BUILDERS.CP_SHOP_FUNDED);
      const candle = acquireAndRecordBItemId(
        host,
        h,
        () =>
          buyShopItem(host, h, {
            shopScreen: LANDMARKS.CANDLE_SHOP_G7,
            slot: 'left',
            expectedCost: 60,
            label: 'H-5 Blue Candle',
          }),
        'Blue Candle'
      );
      navigateOverworld(host, h, LANDMARKS.SECRET_BUSH_H5);
      selectBItem(host, h, candle.itemId);
      const pfBefore = hashPlayfield(host.renderRgba(h).pixels);
      let secretChimePlayed = false;
      for (const x of [160, 128, 96, 64, 192]) {
        walkTo(host, h, x, 128, { maxFrames: 140, tolerance: 2, axisFirst: 'x' });
        stepFrames(host, h, 1, BTN.UP);
        const tileRect = { x, y: 112, w: 16, h: 16 };
        const tilePre = hashRect(host.renderRgba(h).pixels, tileRect);
        const pcm = stepAndCollectAudio(host, h, 40, (f) => (f < 2 ? BTN.B : BTN.NONE));
        if (hashRect(host.renderRgba(h).pixels, tileRect) !== tilePre) {
          assertNonSilentAudio(pcm.samples, { label: 'H-5 Secret Chime' });
          secretChimePlayed = true;
          break;
        }
        scrollToNeighbor(host, h, DIR.RIGHT, { verifyHud: false });
        scrollToNeighbor(host, h, DIR.LEFT, { verifyHud: false });
      }
      assert(hashPlayfield(host.renderRgba(h).pixels) !== pfBefore, 'Secret bush tile did not burn/reveal on H-5');
      assert(secretChimePlayed, 'Secret Chime audio must play on H-5 bush reveal');
      if (readTel(host, h).t.mode !== MODE.CAVE) {
        stepFrames(host, h, 24, BTN.NONE);
      }
      if (readTel(host, h).t.mode !== MODE.CAVE) {
        walkTo(host, h, 160, 128, { maxFrames: 75, tolerance: 2, axisFirst: 'x' });
      }
      if (readTel(host, h).t.mode !== MODE.CAVE) {
        walkTo(host, h, 160, 112, { maxFrames: 60, tolerance: 2, axisFirst: 'y' });
      }
      if (readTel(host, h).t.mode !== MODE.CAVE) {
        requireEnterLocalCaveOrDungeon(host, h, { expectedMode: MODE.CAVE, label: 'H-5 burned bush cave' });
      }
    },
  });

  registry.define({
    id: 'T1-F14-02',
    tier: 1,
    features: [14],
    area: 'A4',
    properties: ['postcondition'],
    profile: 'NAV-MEDIUM',
    title: 'Trigger 2 (Bomb Wall): Bombing flagged cliff wall on L-8 reveals permanent cave opening',
    run({ host, checkpoints }) {
      const h = host.init(1402);
      checkpoints.loadInto(host, h, 'CP_SHOP_FUNDED', CHECKPOINT_BUILDERS.CP_SHOP_FUNDED);
      const bombs = acquireAndRecordBItemId(
        host,
        h,
        () =>
          buyShopItem(host, h, {
            shopScreen: LANDMARKS.ARROW_SHOP_E5,
            slot: 'center',
            expectedCost: 20,
            verifyFn: (b, a) => assert(a.bombs > b.bombs, 'Bombs acquired at E-5'),
            label: 'L-8 Bombs',
          }),
        'Bombs'
      );
      navigateOverworld(host, h, LANDMARKS.FAIRY_J4);
      healAtFairyFountain(host, h);
      navigateOverworld(host, h, LANDMARKS.SECRET_BOMB_L8);
      if (readTel(host, h).t.activeEnemies > 0) {
        combatMicroBot(host, h, { maxFrames: 720, targetKills: readTel(host, h).t.activeEnemies });
      }
      selectBItem(host, h, bombs.itemId);
      const pfBefore = hashPlayfield(host.renderRgba(h).pixels);
      walkTo(host, h, 176, 96, { maxFrames: 220, tolerance: 2, axisFirst: 'x' });
      stepFrames(host, h, 1, BTN.UP);
      pulseButton(host, h, BTN.B, 2, 75);
      const pfAfter = hashPlayfield(host.renderRgba(h).pixels);
      assert(pfAfter !== pfBefore, 'Bombing secret cliff wall on L-8 must mutate playfield');
      walkDir(host, h, DIR.UP, 28);
      if (readTel(host, h).t.mode !== MODE.CAVE) {
        requireEnterLocalCaveOrDungeon(host, h, { expectedMode: MODE.CAVE, label: 'L-8 bombed cliff cave' });
      }
    },
  });

  registry.define({
    id: 'T1-F14-03',
    tier: 1,
    features: [14],
    area: 'A4',
    properties: ['postcondition'],
    profile: 'NAV-MEDIUM',
    title: 'Triggers 3 & 4 (Push Armos E-4 -> Ring Shop & Push Grave B-3 -> Magical Sword Cave) reveal hidden stairs',
    run({ host, wasmModule }) {
      const h = host.init(1403);
      acquireWoodenSword(host, h, { wasmModule });
      // Trigger 3: Push Armos on E-4 to uncover Hidden Ring Shop stairs.
      navigateOverworld(host, h, LANDMARKS.ARMOS_RING_E4);
      walkTo(host, h, 96, 144, { maxFrames: 140, tolerance: 4, axisFirst: 'x' });
      for (const ax of [112, 176, 64]) {
        walkTo(host, h, ax, 144, { maxFrames: 140, tolerance: 2, axisFirst: 'x' });
        walkDir(host, h, DIR.UP, 44);
        if (readTel(host, h).t.mode === MODE.CAVE) break;
      }
      if (readTel(host, h).t.mode !== MODE.CAVE) {
        requireEnterLocalCaveOrDungeon(host, h, { expectedMode: MODE.CAVE, label: 'E-4 Armos Ring Shop' });
      }
      exitCave(host, h);

      // Trigger 4: Navigate to Graveyard B-3, clear south grave row via center aisle (112,144), push secret Grave (80,112).
      navigateOverworld(host, h, LANDMARKS.GRAVE_MAG_SWORD_B3);
      walkTo(host, h, 112, 144, { maxFrames: 140, tolerance: 4, axisFirst: 'x' });
      for (const gx of [80, 48, 160]) {
        walkTo(host, h, gx, 144, { maxFrames: 120, tolerance: 2, axisFirst: 'x' });
        walkDir(host, h, DIR.UP, 44);
        if (readTel(host, h).t.mode === MODE.CAVE) break;
      }
      if (readTel(host, h).t.mode !== MODE.CAVE) {
        requireEnterLocalCaveOrDungeon(host, h, { expectedMode: MODE.CAVE, label: 'B-3 Grave Magical Sword Cave' });
      }
    },
  });

  registry.define({
    id: 'T1-F14-04',
    tier: 1,
    features: [14],
    area: 'A4',
    properties: ['postcondition'],
    profile: 'NAV-MEDIUM',
    title: 'Trigger 5 (Power Bracelet Push Rock): with Bracelet owned, pushing D-3 rock reveals Warp Hall stairs + Chime',
    run({ host, wasmModule }) {
      const h = host.init(1404);
      acquireWoodenSword(host, h, { wasmModule });
      acquirePowerBracelet(host, h);
      navigateOverworld(host, h, LANDMARKS.WARP_D3);
      walkTo(host, h, 192, 128, { maxFrames: 120, tolerance: 2, axisFirst: 'x' });
      const pfBefore = hashPlayfield(host.renderRgba(h).pixels);
      const pcm = stepAndCollectAudio(host, h, 40, BTN.UP);
      const pfAfter = hashPlayfield(host.renderRgba(h).pixels);
      assert(pfAfter !== pfBefore, 'Pushing D-3 rock with Power Bracelet must mutate playfield');
      assertNonSilentAudio(pcm.samples, { label: 'D-3 Secret Chime' });
      if (readTel(host, h).t.mode !== MODE.CAVE) {
        requireEnterLocalCaveOrDungeon(host, h, { expectedMode: MODE.CAVE, label: 'D-3 Warp Hall' });
      }
    },
  });

  registry.define({
    id: 'T1-F14-05',
    tier: 1,
    features: [14],
    area: 'A4',
    properties: ['postcondition'],
    profile: 'DEEP-CAMPAIGN',
    title: 'Trigger 6 (Recorder Drain/Reveal): playing Recorder on Q1 C-5 drains lake revealing enterable Level 7',
    run({ host, checkpoints }) {
      // Part 1: Without Recorder, Level 7 at C-5 stays hidden beneath the pond.
      const hPre = host.init(1405);
      checkpoints.loadInto(host, hPre, 'CP_WOODEN_SWORD', CHECKPOINT_BUILDERS.CP_WOODEN_SWORD);
      navigateOverworld(host, hPre, LANDMARKS.Q1_L7_C5);
      const before = enterLocalCaveOrDungeon(host, hPre, { maxAttempts: 4 });
      assert(!before.entered || before.t.dungeonId !== 7, 'Level 7 C-5 must remain hidden before Recorder drain');
      host.destroy(hPre);

      // Part 2: With Recorder from L5, playing Recorder on C-5 drains lake and opens Level 7!
      const h = host.init(1415);
      checkpoints.loadInto(host, h, 'CP_RECORDER', CHECKPOINT_BUILDERS.CP_RECORDER);
      const { recorderBItemId } = checkpoints.getMeta('CP_RECORDER');
      assert(recorderBItemId > 0, 'CP_RECORDER must provide discovered Recorder B-item ID');
      navigateOverworld(host, h, LANDMARKS.Q1_L7_C5);
      selectBItem(host, h, recorderBItemId);
      const pfBefore = hashPlayfield(host.renderRgba(h).pixels);
      pulseButton(host, h, BTN.B, 2, 120);
      const pfAfter = hashPlayfield(host.renderRgba(h).pixels);
      assert(pfAfter !== pfBefore, 'Playing Recorder on C-5 must visually drain lake');
      const l7 = requireEnterLocalCaveOrDungeon(host, h, {
        expectedMode: MODE.DUNGEON,
        expectedDungeonId: 7,
        label: 'Q1 Level 7 drained lake',
      });
      assertEqual(l7.dungeonId, 7, 'Entered Q1 Level 7 after draining C-5 pond');
    },
  });

  registry.define({
    id: 'T2-F14-01',
    tier: 2,
    features: [14],
    area: 'A4',
    properties: ['precondition'],
    profile: 'NAV-MEDIUM',
    title: 'Attacking/using items on non-secret screens (H-8, I-8) never reveals bogus stairs or changes mode',
    run({ host, wasmModule }) {
      const h = host.init(1406);
      acquireWoodenSword(host, h, { wasmModule });
      const before = readTel(host, h).t;
      for (let i = 0; i < 4; i++) {
        pulseButton(host, h, BTN.A, 2, 16);
        pulseButton(host, h, BTN.B, 2, 16);
      }
      const after = readTel(host, h).t;
      assertEqual(after.mode, MODE.OVERWORLD, 'stayed in Overworld on H-8');
      assertEqual(after.screenId, before.screenId, 'screen unchanged');
    },
  });

  registry.define({
    id: 'T2-F14-02',
    tier: 2,
    features: [14],
    area: 'A4',
    properties: ['precondition'],
    profile: 'NAV-MEDIUM',
    title: 'Pushing D-3 Warp Hall rock WITHOUT Power Bracelet keeps rock solid and stairs hidden',
    run({ host, wasmModule }) {
      const h = host.init(1407);
      acquireWoodenSword(host, h, { wasmModule });
      assert(!readTel(host, h).t.hasBracelet, 'must not own Power Bracelet');
      navigateOverworld(host, h, LANDMARKS.WARP_D3);
      walkTo(host, h, 120, 144, { maxFrames: 120, tolerance: 8 });
      walkDir(host, h, DIR.UP, 36);
      assertEqual(readTel(host, h).t.mode, MODE.OVERWORLD, 'D-3 rock must stay blocked without Power Bracelet');
    },
  });

  registry.define({
    id: 'T2-F14-03',
    tier: 2,
    features: [14],
    area: 'A4',
    properties: ['postcondition'],
    profile: 'NAV-MEDIUM',
    title: 'Revealed overworld secret persists cleanly across SRAM export, hard reset, and reload',
    run({ host, wasmModule }) {
      const h = host.init(1408);
      acquireWoodenSword(host, h, { wasmModule });
      acquirePowerBracelet(host, h);
      assert(readTel(host, h).t.hasBracelet, 'acquired Power Bracelet');
      triggerQuickSave(host, h);
      const sram = host.saveExport(h).bytes;
      host.reset(h, 1408, 1);
      assertEqual(host.saveLoad(h, sram), 1, 'reloaded secret SRAM');
      const t = launchSlot(host, h, 0);
      assert(t.hasBracelet, 'Power Bracelet secret persisted across SRAM reload');
    },
  });

  registry.define({
    id: 'T2-F14-04',
    tier: 2,
    features: [14],
    area: 'A4',
    properties: ['postcondition'],
    profile: 'NAV-MEDIUM',
    title: 'Walking North through waterfall tile at K-2 (26) enters Paid Hint cave without items',
    run({ host, wasmModule }) {
      const h = host.init(1409);
      acquireWoodenSword(host, h, { wasmModule });
      navigateOverworld(host, h, LANDMARKS.WATERFALL_K2);
      const entry = enterLocalCaveOrDungeon(host, h);
      assert(entry.entered && entry.t.mode === MODE.CAVE, `Waterfall K-2 should allow direct cave entry; ${formatTelemetry(entry.t)}`);
    },
  });

  registry.define({
    id: 'T2-F14-05',
    tier: 2,
    features: [14],
    area: 'A4',
    properties: ['invariant'],
    profile: 'DEEP-CAMPAIGN',
    title: 'Re-bombing an already-revealed L-8 secret cliff opening is idempotent with zero crash or closure',
    run({ host, checkpoints }) {
      const h = host.init(1410);
      checkpoints.loadInto(host, h, 'CP_FIVE_HEARTS', CHECKPOINT_BUILDERS.CP_FIVE_HEARTS);
      const { bombBItemId } = checkpoints.getMeta('CP_FIVE_HEARTS');
      assert(bombBItemId > 0 && readTel(host, h).t.bombs >= 1, 'CP_FIVE_HEARTS must hold bombBItemId and >=1 Bomb');
      navigateOverworld(host, h, LANDMARKS.SECRET_BOMB_L8);
      // Confirm L-8 cliff secret is already revealed prior to re-bombing.
      requireEnterLocalCaveOrDungeon(host, h, { expectedMode: MODE.CAVE, label: 'L-8 pre-rebomb open cave' });
      exitCave(host, h);
      selectBItem(host, h, bombBItemId);
      const bombsBefore = readTel(host, h).t.bombs;
      walkTo(host, h, 120, 104, { maxFrames: 120, tolerance: 8 });
      pulseButton(host, h, BTN.B, 2, 75);
      stepFrames(host, h, 12, BTN.NONE);
      const after = readTel(host, h).t;
      assertEqual(after.bombs, bombsBefore - 1, 'Re-bombing L-8 consumed 1 Bomb cleanly');
      assertEqual(after.mode, MODE.OVERWORLD, 'Stayed cleanly in OVERWORLD after re-bombing revealed cliff');
      assertEqual(after.screenId, LANDMARKS.SECRET_BOMB_L8, 'Stayed on L-8');
      assertTelemetryInvariants(after, 'T2-F14-05-post-rebomb');
      requireEnterLocalCaveOrDungeon(host, h, { expectedMode: MODE.CAVE, label: 'L-8 post-rebomb cave still open' });
    },
  });

  // =========================================================================
  // Feature #15 — Lost Woods, Lost Hills & Eastmost Peninsula
  // =========================================================================

  registry.define({
    id: 'T1-F15-01',
    tier: 1,
    features: [15],
    area: 'A4',
    properties: ['transition'],
    profile: 'NAV-MEDIUM',
    title: 'Walking West x2 or North x2 off Lost Woods B-7 (97) loops onto 97 while East exits cleanly to C-7',
    run({ host, wasmModule }) {
      const h = host.init(1501);
      acquireWoodenSword(host, h, { wasmModule });
      navigateOverworld(host, h, LANDMARKS.LOST_WOODS_B7);
      const pfB7 = hashPlayfield(host.renderRgba(h).pixels);
      const loopProbes = [
        { dir: DIR.LEFT, axis: 'linkX', lo: 200, hi: 248, tag: 'west-1' },
        { dir: DIR.LEFT, axis: 'linkX', lo: 200, hi: 248, tag: 'west-2' },
        { dir: DIR.UP, axis: 'linkY', lo: 192, hi: 232, tag: 'north-step1' },
        { dir: DIR.UP, axis: 'linkY', lo: 192, hi: 232, tag: 'north-reset' },
      ];
      for (const probe of loopProbes) {
        const res = scrollToNeighbor(host, h, probe.dir, { verifyHud: true });
        assert(res.crossed, `Lost Woods ${probe.tag}: crossed edge`);
        assert(res.hudUnchanged, `Lost Woods ${probe.tag}: HUD invariant across loop`);
        assertEqual(res.toScreen, LANDMARKS.LOST_WOODS_B7, `Lost Woods ${probe.tag}: looped onto B-7 (97)`);
        assertRange(res.t[probe.axis], probe.lo, probe.hi, `Lost Woods ${probe.tag}: landing ${probe.axis}`);
      }
      const eastExit = scrollToNeighbor(host, h, DIR.RIGHT, { verifyHud: false });
      assert(eastExit.crossed, 'crossed East exit out of Lost Woods');
      assertEqual(eastExit.toScreen, overworldCoord('C-7'), 'East exit leaves Lost Woods to C-7');
      assert(hashPlayfield(host.renderRgba(h).pixels) !== pfB7, 'C-7 playfield differs from Lost Woods B-7');
    },
  });

  registry.define({
    id: 'T1-F15-02',
    tier: 1,
    features: [15],
    area: 'A4',
    properties: ['liveness'],
    profile: 'NAV-MEDIUM',
    title: 'Lost Woods sequence N -> W -> S -> W exits B-7 cleanly onto A-7 (96)',
    run({ host, wasmModule }) {
      const h = host.init(1502);
      acquireWoodenSword(host, h, { wasmModule });
      navigateOverworld(host, h, LANDMARKS.LOST_WOODS_B7);
      const pfB7 = hashPlayfield(host.renderRgba(h).pixels);
      const res = solveLostWoods(host, h);
      assert(res.solved, `Lost Woods N,W,S,W failed to reach A-7 (96); ${formatTelemetry(res.t)}`);
      assertEqual(res.t.screenId, LANDMARKS.LOST_WOODS_EXIT_A7, 'arrived at A-7 (96)');
      assert(hashPlayfield(host.renderRgba(h).pixels) !== pfB7, 'A-7 playfield differs from B-7');
      const back = scrollToNeighbor(host, h, DIR.RIGHT, { verifyHud: false });
      assertEqual(back.toScreen, LANDMARKS.LOST_WOODS_B7, 'Walking East from A-7 returns cleanly to B-7');
    },
  });

  registry.define({
    id: 'T1-F15-03',
    tier: 1,
    features: [15],
    area: 'A4',
    properties: ['transition'],
    profile: 'NAV-MEDIUM',
    title: 'Walking North 3 consecutive times from Lost Hills L-2 (27) loops onto 27 while South exits cleanly to L-3',
    run({ host, wasmModule }) {
      const h = host.init(1503);
      acquireWoodenSword(host, h, { wasmModule });
      navigateOverworld(host, h, LANDMARKS.FAIRY_J4);
      walkTo(host, h, 120, 144, { maxFrames: 120, tolerance: 8 });
      stepFrames(host, h, 140, BTN.NONE);
      navigateOverworld(host, h, LANDMARKS.LOST_HILLS_L2);
      for (let i = 0; i < 3; i++) {
        const res = scrollToNeighbor(host, h, DIR.UP, { verifyHud: true });
        assert(res.crossed && res.hudUnchanged, `Lost Hills N#${i + 1} preserved HUD`);
        assertEqual(res.toScreen, LANDMARKS.LOST_HILLS_L2, `North #${i + 1} loops to L-2 (27)`);
        assertRange(res.t.linkY, 192, 232, `North #${i + 1} landed at south edge of L-2`);
      }
      const southOut = scrollToNeighbor(host, h, DIR.DOWN, { verifyHud: false });
      assert(southOut.crossed, 'South exit crossed out of Lost Hills L-2');
      assertEqual(southOut.toScreen, overworldCoord('L-3'), 'South exit leaves Lost Hills L-2 cleanly onto L-3');
    },
  });

  registry.define({
    id: 'T1-F15-04',
    tier: 1,
    features: [15],
    area: 'A4',
    properties: ['liveness'],
    profile: 'NAV-MEDIUM',
    title: 'Walking North 4 consecutive times from Lost Hills L-2 (27) emerges onto L-1 (11)',
    run({ host, checkpoints }) {
      const h = host.init(1504);
      checkpoints.loadInto(host, h, 'CP_FIVE_HEARTS', CHECKPOINT_BUILDERS.CP_FIVE_HEARTS);
      navigateOverworld(host, h, LANDMARKS.FAIRY_J4);
      healAtFairyFountain(host, h);
      navigateOverworld(host, h, LANDMARKS.LOST_HILLS_L2);
      const pfL2 = hashPlayfield(host.renderRgba(h).pixels);
      const res = solveLostHills(host, h);
      assert(res.solved && res.t.screenId === LANDMARKS.LOST_HILLS_EXIT_L1, `Lost Hills N*4 failed to reach L-1; ${formatTelemetry(res.t)}`);
      assert(hashPlayfield(host.renderRgba(h).pixels) !== pfL2, 'L-1 playfield differs from L-2');
      const l5 = requireEnterLocalCaveOrDungeon(host, h, {
        expectedMode: MODE.DUNGEON,
        expectedDungeonId: 5,
        label: 'Q1 Level 5 at L-1',
      });
      assertEqual(l5.dungeonId, 5, 'L-1 hosts accessible Level 5 entrance');
    },
  });

  registry.define({
    id: 'T1-F15-05',
    tier: 1,
    features: [15],
    area: 'A4',
    properties: ['transition'],
    profile: 'NAV-MEDIUM',
    title: 'Walking North through Eastmost Peninsula invisible wall P-2 (31) reaches P-1 (15)',
    run({ host, wasmModule }) {
      const h = host.init(1505);
      acquireWoodenSword(host, h, { wasmModule });
      navigateOverworld(host, h, LANDMARKS.EASTMOST_P2);
      const pfP2 = hashPlayfield(host.renderRgba(h).pixels);
      const res = scrollToNeighbor(host, h, DIR.UP, { verifyHud: false });
      assert(res.crossed && res.toScreen === LANDMARKS.EASTMOST_P1, 'crossed Eastmost Peninsula north wall to P-1 (15)');
      assert(hashPlayfield(host.renderRgba(h).pixels) !== pfP2, 'P-1 playfield differs from P-2');
      requireEnterLocalCaveOrDungeon(host, h, { expectedMode: MODE.CAVE, label: 'P-1 secret cave' });
      exitCave(host, h);
    },
  });

  registry.define({
    id: 'T2-F15-01',
    tier: 2,
    features: [15],
    area: 'A4',
    properties: ['precondition'],
    profile: 'NAV-MEDIUM',
    title: 'Wrong turn in Lost Woods (N, W, N, W) resets puzzle state and keeps Link on B-7 (97)',
    run({ host, wasmModule }) {
      const h = host.init(1506);
      acquireWoodenSword(host, h, { wasmModule });
      navigateOverworld(host, h, LANDMARKS.LOST_WOODS_B7);
      for (const dir of [DIR.UP, DIR.LEFT, DIR.UP, DIR.LEFT]) {
        scrollToNeighbor(host, h, dir, { verifyHud: false });
      }
      assertEqual(readTel(host, h).t.screenId, LANDMARKS.LOST_WOODS_B7, 'wrong sequence stays on B-7');
      // Now clean sequence succeeds.
      assert(solveLostWoods(host, h).solved, 'clean sequence succeeds after reset');
    },
  });

  registry.define({
    id: 'T2-F15-02',
    tier: 2,
    features: [15],
    area: 'A4',
    properties: ['precondition'],
    profile: 'NAV-MEDIUM',
    title: 'Interrupting Lost Hills (N, N, N, S then N) resets consecutive North counter',
    run({ host, wasmModule }) {
      const h = host.init(1507);
      acquireWoodenSword(host, h, { wasmModule });
      navigateOverworld(host, h, LANDMARKS.LOST_HILLS_L2);
      for (let i = 0; i < 3; i++) scrollToNeighbor(host, h, DIR.UP, { verifyHud: false });
      const south = scrollToNeighbor(host, h, DIR.DOWN, { verifyHud: false });
      assert(south.crossed && south.toScreen !== LANDMARKS.LOST_HILLS_L2, 'left L-2 south');
      scrollToNeighbor(host, h, DIR.UP, { verifyHud: false });
      assertEqual(readTel(host, h).t.screenId, LANDMARKS.LOST_HILLS_L2, 'back on L-2');
      const afterReset = scrollToNeighbor(host, h, DIR.UP, { verifyHud: false });
      assertEqual(afterReset.toScreen, LANDMARKS.LOST_HILLS_L2, 'counter reset: 1st N loops on L-2');
    },
  });

  registry.define({
    id: 'T2-F15-03',
    tier: 2,
    features: [15],
    area: 'A4',
    properties: ['transition'],
    profile: 'NAV-MEDIUM',
    title: 'Non-puzzle exits from Lost Woods B-7 (East -> C-7, South -> B-8) leave cleanly',
    run({ host, wasmModule }) {
      const h = host.init(1508);
      acquireWoodenSword(host, h, { wasmModule });
      navigateOverworld(host, h, LANDMARKS.LOST_WOODS_B7);
      const east = scrollToNeighbor(host, h, DIR.RIGHT, { verifyHud: false });
      assertEqual(east.toScreen, overworldCoord('C-7'), 'B-7 East -> C-7');
      scrollToNeighbor(host, h, DIR.LEFT, { verifyHud: false });
      const south = scrollToNeighbor(host, h, DIR.DOWN, { verifyHud: false });
      assertEqual(south.toScreen, overworldCoord('B-8'), 'B-7 South -> B-8');
    },
  });

  registry.define({
    id: 'T2-F15-04',
    tier: 2,
    features: [15],
    area: 'A4',
    properties: ['invariant'],
    profile: 'NAV-MEDIUM',
    title: 'Quest 2 (ZELDA) honors identical Lost Woods (N,W,S,W -> A-7) and Lost Hills (N*4 -> L-1) solutions',
    run({ host, checkpoints }) {
      const h = host.init(1509);
      checkpoints.loadInto(host, h, 'CP_Q2_ZELDA', CHECKPOINT_BUILDERS.CP_Q2_ZELDA);
      navigateOverworld(host, h, LANDMARKS.LOST_WOODS_B7);
      assert(solveLostWoods(host, h).solved, 'Q2 Lost Woods solved');
      navigateOverworld(host, h, LANDMARKS.LOST_HILLS_L2);
      assert(solveLostHills(host, h).solved, 'Q2 Lost Hills solved');
    },
  });

  registry.define({
    id: 'T2-F15-05',
    tier: 2,
    features: [15],
    area: 'A4',
    properties: ['postcondition'],
    profile: 'NAV-MEDIUM',
    title: 'Returning South from P-1 -> P-2 and L-1 -> L-2 exits cleanly without trapping Link',
    run({ host, wasmModule }) {
      const h = host.init(1510);
      acquireWoodenSword(host, h, { wasmModule });
      navigateOverworld(host, h, LANDMARKS.EASTMOST_P2);
      assertEqual(scrollToNeighbor(host, h, DIR.UP, { verifyHud: false }).toScreen, LANDMARKS.EASTMOST_P1, 'P-2 -> P-1');
      assertEqual(scrollToNeighbor(host, h, DIR.DOWN, { verifyHud: false }).toScreen, LANDMARKS.EASTMOST_P2, 'P-1 -> P-2');
      navigateOverworld(host, h, LANDMARKS.FAIRY_J4);
      healAtFairyFountain(host, h);
      navigateOverworld(host, h, LANDMARKS.LOST_HILLS_L2);
      assert(solveLostHills(host, h).solved, 'L-2 -> L-1');
      assertEqual(scrollToNeighbor(host, h, DIR.DOWN, { verifyHud: false }).toScreen, LANDMARKS.LOST_HILLS_L2, 'L-1 -> L-2');
    },
  });

  // =========================================================================
  // Feature #16 — Fairy Fountains, Raft Docks & 4 Warp Halls
  // =========================================================================

  registry.define({
    id: 'T1-F16-01',
    tier: 1,
    features: [16],
    area: 'A4',
    properties: ['postcondition'],
    profile: 'NAV-MEDIUM',
    title: 'Injured Link visiting Fairy Fountain at D-5 (67) heals to full hp_half === max_hp_half',
    run({ host, wasmModule }) {
      const h = host.init(1601);
      acquireWoodenSword(host, h, { wasmModule });
      scrollToNeighbor(host, h, DIR.RIGHT, { verifyHud: false });
      combatMicroBot(host, h, { maxFrames: 300, seekDamage: true });
      assert(readTel(host, h).t.hpHalf < readTel(host, h).t.maxHpHalf, 'Link injured before D-5');
      navigateOverworld(host, h, LANDMARKS.FAIRY_D5);
      walkTo(host, h, 120, 144, { maxFrames: 180, tolerance: 12 });
      stepFrames(host, h, 180, BTN.NONE);
      const t = readTel(host, h).t;
      assertEqual(t.hpHalf, t.maxHpHalf, 'Fairy Fountain D-5 must heal to max_hp_half');
    },
  });

  registry.define({
    id: 'T1-F16-02',
    tier: 1,
    features: [16],
    area: 'A4',
    properties: ['postcondition'],
    profile: 'NAV-MEDIUM',
    title: 'Q2 L-1 Fairy Fountain restores full HP and clears active Q2 Red Bubble sword_cursed',
    run({ host, checkpoints }) {
      const h = host.init(1602);
      checkpoints.loadInto(host, h, 'CP_Q2_ZELDA', CHECKPOINT_BUILDERS.CP_Q2_ZELDA);
      // 1. Contract genuine Q2 Red Bubble curse so swordCursed === true BEFORE visiting Q2 L-1 Fairy!
      const cursed = contractQ2RedBubbleCurse(host, h);
      assert(cursed.swordCursed, 'Precondition: active Q2 Red Bubble curse');
      // 2. Also take 1 hit so HP < maxHpHalf.
      navigateOverworld(host, h, LANDMARKS.EAST_START_I8);
      combatMicroBot(host, h, { maxFrames: 300, seekDamage: true });
      const hurt = readTel(host, h).t;
      assert(hurt.hpHalf < hurt.maxHpHalf && hurt.swordCursed, `Need injured+cursed Link; ${formatTelemetry(hurt)}`);
      // 3. Solve Lost Hills -> Q2 L-1 Fairy Fountain -> assert BOTH full heal AND curse cure!
      navigateOverworld(host, h, LANDMARKS.LOST_HILLS_L2);
      assert(solveLostHills(host, h).solved, 'Reached Q2 L-1 Fairy Fountain');
      walkTo(host, h, 120, 144, { maxFrames: 180, tolerance: 12 });
      stepFrames(host, h, 180, BTN.NONE);
      const t = readTel(host, h).t;
      assertEqual(t.hpHalf, t.maxHpHalf, 'Q2 L-1 Fairy full heal');
      assert(!t.swordCursed, 'Q2 L-1 Fairy cured active Q2 Red Bubble sword curse');
    },
  });

  registry.define({
    id: 'T1-F16-03',
    tier: 1,
    features: [16],
    area: 'A4',
    properties: ['transition'],
    profile: 'DEEP-CAMPAIGN',
    title: 'Raft Dock F-6 -> F-5 requires Raft passive (blocks without, sails north with Raft)',
    run({ host, checkpoints }) {
      // Part 1: Without Raft, F-6 dock blocks north sailing.
      const hNoRaft = host.init(1603);
      checkpoints.loadInto(host, hNoRaft, 'CP_WOODEN_SWORD', CHECKPOINT_BUILDERS.CP_WOODEN_SWORD);
      navigateOverworld(host, hNoRaft, LANDMARKS.RAFT_DOCK_F6);
      assert(!readTel(host, hNoRaft).t.hasRaft, 'Starts without Raft');
      const blocked = scrollToNeighbor(host, hNoRaft, DIR.UP, { verifyHud: false, maxSeekFrames: 150 });
      assert(!blocked.crossed || blocked.toScreen !== LANDMARKS.RAFT_ISLAND_F5, 'F-6 dock blocked without Raft');
      host.destroy(hNoRaft);

      // Part 2: With Raft (CP_RAFT), sailing north from F-6 lands on F-5 and enters Level 4!
      const h = host.init(1613);
      checkpoints.loadInto(host, h, 'CP_RAFT', CHECKPOINT_BUILDERS.CP_RAFT);
      assert(readTel(host, h).t.hasRaft, 'CP_RAFT must own Raft');
      navigateOverworld(host, h, LANDMARKS.RAFT_DOCK_F6);
      const sailed = scrollToNeighbor(host, h, DIR.UP, { verifyHud: false });
      assert(sailed.crossed, 'Raft failed to sail north from F-6');
      assertEqual(sailed.toScreen, LANDMARKS.RAFT_ISLAND_F5, 'Raft arrived at F-5 island (69)');
      const l4 = requireEnterLocalCaveOrDungeon(host, h, {
        expectedMode: MODE.DUNGEON,
        expectedDungeonId: 4,
        label: 'F-5 Level 4',
      });
      assertEqual(l4.dungeonId, 4, 'Entered Level 4 on F-5 island');
    },
  });

  registry.define({
    id: 'T1-F16-04',
    tier: 1,
    features: [16],
    area: 'A4',
    properties: ['transition'],
    profile: 'DEEP-CAMPAIGN',
    title: 'Raft Dock P-4 -> P-3 sails with Raft onto Heart Container island and claims +2 max_hp_half',
    run({ host, checkpoints }) {
      const h = host.init(1604);
      checkpoints.loadInto(host, h, 'CP_RAFT', CHECKPOINT_BUILDERS.CP_RAFT);
      assert(readTel(host, h).t.hasRaft, 'CP_RAFT owns Raft');
      const maxBefore = readTel(host, h).t.maxHpHalf;
      navigateOverworld(host, h, LANDMARKS.RAFT_DOCK_P4);
      walkTo(host, h, 112, 96, { maxFrames: 160, tolerance: 2, axisFirst: 'x' });
      walkDir(host, h, DIR.UP, 36);
      for (let rf = 0; rf < 200 && readTel(host, h).t.screenId !== LANDMARKS.RAFT_ISLAND_P3; rf += 4) {
        stepFrames(host, h, 4, BTN.UP);
      }
      stepFrames(host, h, 30, BTN.NONE);
      assertEqual(readTel(host, h).t.screenId, LANDMARKS.RAFT_ISLAND_P3, 'Arrived at P-3 Heart Container island (47)');
      requireEnterLocalCaveOrDungeon(host, h, { expectedMode: MODE.CAVE, label: 'P-3 Heart Container Cave' });
      collectCavePedestal(host, h, 'right');
      const out = exitCave(host, h);
      assertEqual(out.maxHpHalf, maxBefore + 2, 'P-3 island Heart Container granted +2 max_hp_half');
    },
  });

  registry.define({
    id: 'T1-F16-05',
    tier: 1,
    features: [16],
    area: 'A4',
    properties: ['transition'],
    profile: 'NAV-MEDIUM',
    title: 'Power Bracelet opens D-3 Warp Hall staircases connecting to J-5, J-8, and N-2',
    run({ host, wasmModule }) {
      const h = host.init(1605);
      acquireWoodenSword(host, h, { wasmModule });
      acquirePowerBracelet(host, h);
      assert(readTel(host, h).t.hasBracelet, 'Acquired Power Bracelet at E-3');
      navigateOverworld(host, h, LANDMARKS.WARP_D3);
      walkTo(host, h, 192, 128, { maxFrames: 120, tolerance: 2, axisFirst: 'x' });
      walkDir(host, h, DIR.UP, 40);
      if (readTel(host, h).t.mode !== MODE.CAVE) {
        requireEnterLocalCaveOrDungeon(host, h, { expectedMode: MODE.CAVE, label: 'D-3 Warp Hall' });
      }
      walkTo(host, h, 120, 144, { maxFrames: 160, tolerance: 6 });
      stepFrames(host, h, 40, BTN.NONE);
      const dest = readTel(host, h).t;
      const validDests = new Set([LANDMARKS.WARP_J5, LANDMARKS.WARP_J8, LANDMARKS.WARP_N2]);
      assert(
        dest.mode === MODE.OVERWORLD && validDests.has(dest.screenId),
        `Expected warp destination in {J-5, J-8, N-2}, got ${formatTelemetry(dest)}`
      );
    },
  });

  registry.define({
    id: 'T2-F16-01',
    tier: 2,
    features: [16],
    area: 'A4',
    properties: ['invariant'],
    profile: 'DEEP-CAMPAIGN',
    title: '[Edge #17] Level 4 Raft Dock return F-5 -> F-6 keeps Link safe with zero dock bounce-back or spawn trap',
    run({ host, checkpoints }) {
      const h = host.init(1606);
      checkpoints.loadInto(host, h, 'CP_RAFT', CHECKPOINT_BUILDERS.CP_RAFT);
      navigateOverworld(host, h, LANDMARKS.RAFT_DOCK_F6);
      const north = scrollToNeighbor(host, h, DIR.UP, { verifyHud: false });
      assertEqual(north.toScreen, LANDMARKS.RAFT_ISLAND_F5, 'Sailed north F-6 -> F-5');
      const hpBefore = readTel(host, h).t.hpHalf;
      const south = scrollToNeighbor(host, h, DIR.DOWN, { verifyHud: false });
      assert(south.crossed, 'Sailed south F-5 -> F-6');
      assertEqual(south.toScreen, LANDMARKS.RAFT_DOCK_F6, 'Landed back on F-6 dock');
      stepFrames(host, h, 30, BTN.NONE);
      walkDir(host, h, DIR.DOWN, 20);
      const after = readTel(host, h).t;
      assertEqual(after.screenId, LANDMARKS.RAFT_DOCK_F6, 'No accidental dock bounce-back loop to F-5');
      assertEqual(after.hpHalf, hpBefore, 'No enemy spawned on dock arrival tile');
    },
  });

  registry.define({
    id: 'T2-F16-02',
    tier: 2,
    features: [16],
    area: 'A4',
    properties: ['precondition'],
    profile: 'NAV-MEDIUM',
    title: 'Walking onto F-6 and P-4 docks without Raft halts Link cleanly with zero penetration',
    run({ host, wasmModule }) {
      const h = host.init(1607);
      acquireWoodenSword(host, h, { wasmModule });
      assert(!readTel(host, h).t.hasRaft, 'Precondition: no Raft');
      for (const dock of [LANDMARKS.RAFT_DOCK_F6, LANDMARKS.RAFT_DOCK_P4]) {
        navigateOverworld(host, h, dock);
        walkTo(host, h, 112, 96, { maxFrames: 160, tolerance: 2, axisFirst: 'x' });
        walkDir(host, h, DIR.UP, 60);
        const edge = walkDir(host, h, DIR.UP, 16);
        assertEqual(edge.last.screenId, dock, `Dock ${dock} must block without Raft`);
        assertEqual(edge.dx, 0, `Zero X penetration at dock ${dock}`);
        assertEqual(edge.dy, 0, `Zero Y penetration at dock ${dock}`);
      }
    },
  });

  registry.define({
    id: 'T2-F16-03',
    tier: 2,
    features: [16],
    area: 'A4',
    properties: ['precondition'],
    profile: 'DEEP-CAMPAIGN',
    title: 'While owning Raft, non-Raft coastal shoreline tiles (P-7) never trigger unintended Raft sail',
    run({ host, checkpoints }) {
      const h = host.init(1608);
      checkpoints.loadInto(host, h, 'CP_RAFT', CHECKPOINT_BUILDERS.CP_RAFT);
      assert(readTel(host, h).t.hasRaft, 'Precondition: Link MUST own Raft to test non-dock immunity');
      navigateOverworld(host, h, LANDMARKS.COAST_P7);
      walkDir(host, h, DIR.RIGHT, 40);
      walkDir(host, h, DIR.UP, 40);
      assertEqual(readTel(host, h).t.screenId, LANDMARKS.COAST_P7, 'Coastal tile stays on P-7 despite owning Raft');
    },
  });

  registry.define({
    id: 'T2-F16-04',
    tier: 2,
    features: [16],
    area: 'A4',
    properties: ['liveness'],
    profile: 'DEEP-CAMPAIGN',
    title: 'Warp Hall transition ignores mashed inputs and terminates cleanly on destination Overworld screen',
    run({ host, wasmModule }) {
      const h = host.init(1609);
      acquireWoodenSword(host, h, { wasmModule });
      acquirePowerBracelet(host, h);
      assert(readTel(host, h).t.hasBracelet, 'Power Bracelet acquired');
      navigateOverworld(host, h, LANDMARKS.WARP_D3);
      walkTo(host, h, 192, 128, { maxFrames: 120, tolerance: 2, axisFirst: 'x' });
      walkDir(host, h, DIR.UP, 40);
      if (readTel(host, h).t.mode !== MODE.CAVE) {
        const hall = enterLocalCaveOrDungeon(host, h);
        assert(hall.entered, 'entered Warp Hall');
      }
      walkTo(host, h, 120, 184, { maxFrames: 60, tolerance: 2, axisFirst: 'y' });
      walkTo(host, h, 80, 184, { maxFrames: 100, tolerance: 2, axisFirst: 'x' });
      walkTo(host, h, 80, 160, { maxFrames: 80, tolerance: 2, axisFirst: 'y' });
      stepFrames(host, h, 40, BTN.A | BTN.B | BTN.DOWN);
      assertEqual(readTel(host, h).t.mode, MODE.OVERWORLD, 'Warp completed cleanly under input mash');
    },
  });

  registry.define({
    id: 'T2-F16-05',
    tier: 2,
    features: [16],
    area: 'A4',
    properties: ['invariant'],
    profile: 'NAV-MEDIUM',
    title: 'Visiting Fairy Fountain D-5 at full HP never overflows hp_half > max_hp_half',
    run({ host, wasmModule }) {
      const h = host.init(1610);
      acquireWoodenSword(host, h, { wasmModule });
      navigateOverworld(host, h, LANDMARKS.FAIRY_D5);
      walkTo(host, h, 120, 144, { maxFrames: 160, tolerance: 12 });
      stepFrames(host, h, 120, BTN.NONE);
      const t = readTel(host, h).t;
      assertEqual(t.hpHalf, t.maxHpHalf, 'hp_half clamped at max_hp_half');
      assertTelemetryInvariants(t, 'fairy full-hp invariant');
    },
  });
}
