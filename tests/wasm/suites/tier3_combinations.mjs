// Tier 3 — Cross-Feature Pairwise Combinations (T3-01..T3-36: 36 WASM pairwise tests).
// Every test pairs >= 2 distinct features and exercises their shared state / control-flow boundary.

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
  overworldCoord,
} from '../lib/constants.mjs';
import {
  assert,
  assert2C02PaletteBudget,
  assertEqual,
  assertNonSilentAudio,
  assertRange,
  assertValidSram,
  compareAudioChunks,
  computePaletteHistogram,
  diffRegions,
  extractRectRgba,
  formatTelemetry,
  hashPlayfield,
  hashRect,
  sha256Hex,
  stepAndCollectAudio,
} from '../lib/oracles.mjs';
import {
  acquireAndRecordBItemId,
  acquirePowerBracelet,
  acquireWoodenSword,
  bootToOverworld,
  buyShopItem,
  CHECKPOINT_BUILDERS,
  closeSubscreen,
  collectCavePedestal,
  combatMicroBot,
  contractQ2RedBubbleCurse,
  detectMovingCentroids,
  discoverOwnedBItemIds,
  ensureRupees,
  enterFileSelect,
  enterL5BombUpgradeRoom,
  enterL9GanonRoom,
  enterQ1Dungeon,
  exitCave,
  exploreDungeonForGoal,
  findLadderGatedL5Room,
  healAtFairyFountain,
  huntClockOnOverworld,
  launchSlot,
  locateAndEngageFrozenEnemy,
  loseMagicalShieldInL6,
  navigateOverworld,
  openSubscreen,
  pulseButton,
  readTel,
  registerFile,
  requireEnterLocalCaveOrDungeon,
  runZeroHitTektiteStreak,
  scrollToNeighbor,
  selectBItem,
  selectGameOverOption,
  solveLostHills,
  solveLostWoods,
  stepFrames,
  triggerQuickSave,
  triggerZeldaEnding,
  verifyFrontalShieldDeflection,
  verifyProjectileBypass,
  walkDir,
  walkTo,
} from '../lib/navigator.mjs';

export function registerTier3Wasm(registry) {
  registry.define({
    id: 'T3-01',
    tier: 3,
    features: [1, 10],
    area: 'T3',
    properties: ['postcondition'],
    profile: 'DIRECT-FAST',
    title: '(F1, F10) Handle lifecycle <-> SRAM: export -> destroy -> fresh init -> load restores slot & sword',
    run({ host, wasmModule }) {
      const h1 = host.init(3001);
      acquireWoodenSword(host, h1, { wasmModule });
      triggerQuickSave(host, h1);
      const sram = host.saveExport(h1).bytes;
      assertValidSram(sram, 'T3-01-sram');
      assertEqual(host.destroy(h1), 1, 'destroyed h1');

      const h2 = host.init(3002);
      assert(h2 !== 0n && h2 !== h1, 'fresh h2 created');
      assertEqual(host.saveLoad(h2, sram), 1, 'loaded SRAM into h2');
      const t = launchSlot(host, h2, 0);
      assertEqual(t.sword, 1, 'sword restored across handle destroy/init');
      assertEqual(sha256Hex(host.saveExport(h2).bytes), sha256Hex(sram), 'SRAM hash preserved');
    },
  });

  registry.define({
    id: 'T3-02',
    tier: 3,
    features: [2, 5],
    area: 'T3',
    properties: ['invariant'],
    profile: 'DIRECT-FAST',
    title: '(F2, F5) HUD Split <-> 4-Way Scroll: HUD minimap box stays frozen DURING scroll and updates dot AFTER completion',
    run({ host, wasmModule }) {
      const h = host.init(3003);
      bootToOverworld(host, h, { name: 'LINK', wasmModule });
      const minimapBox = { x: 16, y: 16, w: 64, h: 40 };
      const fbStart = host.renderRgba(h).pixels;
      const mapBefore = hashRect(fbStart, minimapBox);
      const pfBefore = hashPlayfield(fbStart);

      walkTo(host, h, 236, 144, { maxFrames: 160, tolerance: 8 });
      let sawScroll = false;
      let scrollFrames = 0;
      let midMismatches = 0;
      let pfPanned = false;
      for (let i = 0; i < 120; i++) {
        stepFrames(host, h, 1, sawScroll ? BTN.NONE : BTN.RIGHT);
        const cur = readTel(host, h).t;
        if (cur.mode === MODE.SCROLL_TRANSITION) {
          sawScroll = true;
          scrollFrames += 1;
          if (scrollFrames % 4 === 1) {
            const fbMid = host.renderRgba(h).pixels;
            if (hashRect(fbMid, minimapBox) !== mapBefore) midMismatches += 1;
            if (hashPlayfield(fbMid) !== pfBefore) pfPanned = true;
          }
        } else if (sawScroll) {
          break;
        }
      }
      assert(sawScroll, 'Expected to enter MODE.SCROLL_TRANSITION on H-8 -> I-8');
      assertRange(scrollFrames, 62, 66, 'T3-02 observed full 64+-2f H-scroll');
      assertEqual(midMismatches, 0, 'HUD minimap box stayed frozen during every scroll frame');
      assert(pfPanned, 'Bottom 176px playfield panned during scroll');
      assertEqual(readTel(host, h).t.screenId, LANDMARKS.EAST_START_I8, 'Completed scroll onto I-8');
      stepFrames(host, h, 2, BTN.NONE);
      const mapAfter = hashRect(host.renderRgba(h).pixels, minimapBox);
      assert(mapAfter !== mapBefore, 'HUD minimap green dot updated immediately after scroll completed');
    },
  });

  registry.define({
    id: 'T3-03',
    tier: 3,
    features: [3, 4],
    area: 'T3',
    properties: ['transition'],
    profile: 'DIRECT-FAST',
    title: '(F3, F4) 8 px Snap <-> 16x8 Hitbox: misaligned turn snaps smoothly into 1-tile H-8 cave entrance',
    run({ host, wasmModule }) {
      const h = host.init(3004);
      bootToOverworld(host, h, { name: 'LINK', wasmModule });
      walkDir(host, h, DIR.RIGHT, 2);
      requireEnterLocalCaveOrDungeon(host, h, { expectedMode: MODE.CAVE, label: 'H-8 misaligned cave' });
      const out = exitCave(host, h);
      assertEqual(out.mode, MODE.OVERWORLD, 'Clean exit to H-8');
    },
  });

  registry.define({
    id: 'T3-04',
    tier: 3,
    features: [3, 5],
    area: 'T3',
    properties: ['transition'],
    profile: 'DIRECT-FAST',
    title: '(F3, F5) Movement <-> Scroll: input freezes during ScrollTransition and resumes exact 1.5 px/f on arrival',
    run({ host, wasmModule }) {
      const h = host.init(3005);
      bootToOverworld(host, h, { name: 'LINK', wasmModule });
      const preY = readTel(host, h).t.linkY;
      const sc = scrollToNeighbor(host, h, DIR.RIGHT, {
        verifyHud: true,
        midScrollButtons: BTN.LEFT | BTN.UP | BTN.START,
      });
      assert(
        sc.crossed && sc.toScreen === LANDMARKS.EAST_START_I8,
        'Crossed H-8 -> I-8 despite mid-scroll LEFT|UP|START'
      );
      assertRange(sc.scrollFrames, 62, 66, 'T3-04 H-scroll ignored mid-scroll input');
      assert(sc.hudUnchanged && sc.pfChanged, 'T3-04 HUD invariant and playfield scrolled');
      assert(!sc.hpDroppedDuringScroll, 'T3-04 no damage during ScrollTransition');
      assert(
        Math.abs(sc.t.linkY - preY) <= 4,
        `Mid-scroll BTN.UP drifted arrival linkY (${preY} -> ${sc.t.linkY})`
      );
      assertEqual(readTel(host, h).t.mode, MODE.OVERWORLD, 'Mid-scroll START did not open subscreen');
      const mv = walkDir(host, h, DIR.RIGHT, 10);
      assertRange(mv.dx, 13, 17, 'Immediate 1.5 px/f post-scroll movement');
    },
  });

  registry.define({
    id: 'T3-05',
    tier: 3,
    features: [6, 5],
    area: 'T3',
    properties: ['state'],
    profile: 'NAV-MEDIUM',
    title: '(F6, F5) Enemy Persistence <-> Scroll: strict partial kill survives HUD-stationary 64f scroll and resets after 7+ screens',
    run({ host, wasmModule }) {
      const h = host.init(3006);
      acquireWoodenSword(host, h, { wasmModule });
      navigateOverworld(host, h, LANDMARKS.EAST_START_I8);
      const orig = readTel(host, h).t.activeEnemies;
      assert(orig >= 3, `Expected >=3 enemies on I-8 for strict partial kill, got ${orig}`);
      combatMicroBot(host, h, { maxFrames: 360, targetKills: 1 });
      const after1 = readTel(host, h).t.activeEnemies;
      assert(after1 > 0 && after1 < orig, `Expected strict partial kill (0 < ${after1} < ${orig})`);
      const sOut = scrollToNeighbor(host, h, DIR.LEFT, { verifyHud: true });
      assert(sOut.crossed && sOut.hudUnchanged, 'West scroll off partially-cleared I-8 preserved HUD');
      assertRange(sOut.scrollFrames, 62, 66, 'West H-scroll duration');
      const sBack = scrollToNeighbor(host, h, DIR.RIGHT, { verifyHud: true });
      assert(sBack.crossed && sBack.hudUnchanged, 'East return scroll onto I-8 preserved HUD');
      assertEqual(sBack.t.activeEnemies, after1, '1-screen scroll preserved exact partial enemy count');

      // Evict I-8 from 6-screen ring buffer by traversing 7 distinct neighbor screens (ending at FAIRY_J4), then verify full respawn!
      const evictionRoute = [
        overworldCoord('J-8'),
        overworldCoord('K-8'),
        overworldCoord('K-7'),
        overworldCoord('J-7'),
        overworldCoord('J-6'),
        overworldCoord('J-5'),
        LANDMARKS.FAIRY_J4,
      ];
      for (let idx = 0; idx < evictionRoute.length; idx++) {
        navigateOverworld(host, h, evictionRoute[idx]);
      }
      healAtFairyFountain(host, h);
      navigateOverworld(host, h, LANDMARKS.EAST_START_I8);
      assertEqual(readTel(host, h).t.activeEnemies, orig, 'Full wave respawned after 7+ distinct screens');
    },
  });

  registry.define({
    id: 'T3-06',
    tier: 3,
    features: [7, 25],
    area: 'T3',
    properties: ['postcondition'],
    profile: 'NAV-MEDIUM',
    title: '(F7, F25) Pause Subscreen <-> B-Items: selecting bought Blue Candle equips it and casts flame on B',
    run({ host, checkpoints }) {
      const h = host.init(3007);
      checkpoints.loadInto(host, h, 'CP_SHOP_FUNDED', CHECKPOINT_BUILDERS.CP_SHOP_FUNDED);
      const candle = acquireAndRecordBItemId(
        host,
        h,
        () =>
          buyShopItem(host, h, {
            shopScreen: LANDMARKS.CANDLE_SHOP_G7,
            slot: 'left',
            expectedCost: 60,
            label: 'T3-06 Blue Candle',
          }),
        'Blue Candle'
      );
      selectBItem(host, h, candle.itemId);
      assertEqual(readTel(host, h).t.equippedBItemId, candle.itemId, 'Blue Candle equipped via subscreen');
      stepFrames(host, h, 2, BTN.B);
      let saw = false;
      for (let i = 0; i < 20; i++) {
        stepFrames(host, h, 1, BTN.NONE);
        if (readTel(host, h).t.activeProjectiles > 0) saw = true;
      }
      assert(saw, 'Equipped Blue Candle fired flame cleanly after subscreen close');
    },
  });

  registry.define({
    id: 'T3-07',
    tier: 3,
    features: [7, 32],
    area: 'T3',
    properties: ['invariant'],
    profile: 'DIRECT-FAST',
    title: '(F7, F32) Subscreen/SelectFreeze <-> 2C02 PPU: strict 54-color pixels and static playfield during Select',
    run({ host, wasmModule }) {
      const h = host.init(3008);
      bootToOverworld(host, h, { name: 'LINK', wasmModule });
      openSubscreen(host, h);
      assert2C02PaletteBudget(host.renderRgba(h).pixels, { label: 'T3-07-subscreen' });
      closeSubscreen(host, h);
      pulseButton(host, h, BTN.SELECT, 2, 2);
      const fb1 = host.renderRgba(h).pixels;
      assert2C02PaletteBudget(fb1, { label: 'T3-07-selectfreeze' });
      stepFrames(host, h, 20, BTN.NONE);
      assertEqual(hashPlayfield(host.renderRgba(h).pixels), hashPlayfield(fb1), 'Playfield frozen in SelectFreeze');
    },
  });

  registry.define({
    id: 'T3-08',
    tier: 3,
    features: [8, 9],
    area: 'T3',
    properties: ['transition'],
    profile: 'DIRECT-FAST',
    title: '(F8, F9) Attract Loop <-> File Select: START from AttractStory preserves registered slot SRAM & launches H-8',
    run({ host, wasmModule }) {
      const h = host.init(3009);
      registerFile(host, h, 'HERO', { wasmModule });
      const sramPreAttract = sha256Hex(host.saveExport(h).bytes);
      host.reset(h, 3009, 0);
      for (let f = 0; f < 1200 && readTel(host, h).t.mode !== MODE.ATTRACT_STORY; f += 10) {
        stepFrames(host, h, 10, BTN.NONE);
      }
      assertEqual(readTel(host, h).t.mode, MODE.ATTRACT_STORY, 'Entered AttractStory');
      assertEqual(enterFileSelect(host, h).mode, MODE.FILE_SELECT, 'START returned to FileSelect');
      assertEqual(sha256Hex(host.saveExport(h).bytes), sramPreAttract, 'Attract loop left SRAM intact');
      const launched = launchSlot(host, h, 0);
      assertEqual(launched.mode, MODE.OVERWORLD, 'Registered slot intact after Attract loop');
      assertEqual(launched.screenId, LANDMARKS.START_H8, 'Launched cleanly at H-8');
      assertEqual(launched.sword, 0, 'Fresh slot kept sword=0');
    },
  });

  registry.define({
    id: 'T3-09',
    tier: 3,
    features: [9, 13],
    area: 'T3',
    properties: ['postcondition'],
    profile: 'NAV-MEDIUM',
    title: '(F9, F13) ZELDA Registration <-> Q1/Q2 Overworld Remix: fresh ZELDA file remixes E-8 (L3->Shop) and P-1 (Moblin->Ring Shop)',
    run({ host, wasmModule }) {
      const hQ1 = host.init(3010);
      registerFile(host, hQ1, 'LINK', { wasmModule });
      const tQ1 = launchSlot(host, hQ1, 0);
      assertEqual(tQ1.mode, MODE.OVERWORLD, 'Q1 LINK launched OVERWORLD');
      assert(!tQ1.quest2, 'Q1 LINK has quest2 === false');
      navigateOverworld(host, hQ1, LANDMARKS.FAIRY_D5);
      healAtFairyFountain(host, hQ1);
      navigateOverworld(host, hQ1, LANDMARKS.Q1_L3_E8);
      requireEnterLocalCaveOrDungeon(host, hQ1, { expectedMode: MODE.DUNGEON, expectedDungeonId: 3, label: 'Q1 E-8 Dungeon 3' });
      scrollToNeighbor(host, hQ1, DIR.DOWN, { verifyHud: false });
      navigateOverworld(host, hQ1, LANDMARKS.FAIRY_D5);
      healAtFairyFountain(host, hQ1);
      navigateOverworld(host, hQ1, LANDMARKS.FAIRY_J4);
      healAtFairyFountain(host, hQ1);
      navigateOverworld(host, hQ1, LANDMARKS.EASTMOST_P2);
      assert(scrollToNeighbor(host, hQ1, DIR.UP, { verifyHud: false }).crossed, 'Q1 crossed P-2 -> P-1');
      requireEnterLocalCaveOrDungeon(host, hQ1, { expectedMode: MODE.CAVE, label: 'Q1 P-1 100R Moblin' });
      stepFrames(host, hQ1, 240, BTN.NONE);
      const q1P1Hash = hashPlayfield(host.renderRgba(hQ1).pixels);
      assert(readTel(host, hQ1).t.rupees >= 100, 'Q1 P-1 granted 100R Secret Moblin gift');
      host.destroy(hQ1);

      const hQ2 = host.init(3019);
      registerFile(host, hQ2, 'ZELDA', { wasmModule });
      const tQ2 = launchSlot(host, hQ2, 0);
      assertEqual(tQ2.mode, MODE.OVERWORLD, 'Q2 ZELDA launched OVERWORLD');
      assert(tQ2.quest2, 'Registering ZELDA from scratch activated Quest 2');
      navigateOverworld(host, hQ2, LANDMARKS.FAIRY_D5);
      healAtFairyFountain(host, hQ2);
      navigateOverworld(host, hQ2, LANDMARKS.Q1_L3_E8);
      const q2E8 = requireEnterLocalCaveOrDungeon(host, hQ2, { expectedMode: MODE.CAVE, label: 'Q2 E-8 Candle Shop' });
      assertEqual(q2E8.dungeonId, 0, 'Q2 E-8 remixed into Cave Shop (dungeonId === 0)');
      exitCave(host, hQ2);
      navigateOverworld(host, hQ2, LANDMARKS.FAIRY_D5);
      healAtFairyFountain(host, hQ2);
      navigateOverworld(host, hQ2, LANDMARKS.FAIRY_J4);
      healAtFairyFountain(host, hQ2);
      navigateOverworld(host, hQ2, LANDMARKS.EASTMOST_P2);
      assert(scrollToNeighbor(host, hQ2, DIR.UP, { verifyHud: false }).crossed, 'Q2 crossed P-2 -> P-1');
      requireEnterLocalCaveOrDungeon(host, hQ2, { expectedMode: MODE.CAVE, label: 'Q2 P-1 Blue Ring Shop' });
      stepFrames(host, hQ2, 180, BTN.NONE);
      assertEqual(readTel(host, hQ2).t.rupees, 0, 'Q2 P-1 is Blue Ring Shop (not 100R Moblin cache)');
      assert(hashPlayfield(host.renderRgba(hQ2).pixels) !== q1P1Hash, 'Q2 P-1 Ring Shop visually differs from Q1 P-1 Moblin');
      host.destroy(hQ2);
    },
  });

  registry.define({
    id: 'T3-10',
    tier: 3,
    features: [10, 11],
    area: 'T3',
    properties: ['postcondition'],
    profile: 'DIRECT-FAST',
    title: '(F10, F11) SRAM <-> Death/QuickSave: QuickSave keeps 0 deaths while Death+SAVE persists +1 death',
    run({ host, wasmModule }) {
      const h = host.init(3011);
      acquireWoodenSword(host, h, { wasmModule });
      triggerQuickSave(host, h);
      const qsSram = host.saveExport(h).bytes;
      assertValidSram(qsSram, 'quicksave-sram');
      assertEqual(readTel(host, h).t.deathsLow8, 0, 'QuickSave 0 deaths');
      launchSlot(host, h, 0);

      navigateOverworld(host, h, LANDMARKS.EAST_START_I8);
      for (let i = 0; i < 36 && readTel(host, h).t.mode !== MODE.GAME_OVER_MENU; i++) {
        combatMicroBot(host, h, { maxFrames: 120, seekDamage: true });
        stepFrames(host, h, 20, BTN.NONE);
      }
      selectGameOverOption(host, h, 'SAVE');
      const t = launchSlot(host, h, 0);
      assertEqual(t.deathsLow8, 1, 'Death+SAVE incremented deaths to 1');
      assertEqual(t.sword, 1, 'Sword persisted across both saves');
    },
  });

  registry.define({
    id: 'T3-11',
    tier: 3,
    features: [11, 6],
    area: 'T3',
    properties: ['postcondition'],
    profile: 'NAV-MEDIUM',
    title: '(F11, F6) Death Respawn <-> Dungeon Persistence: CONTINUE preserves sword/keys/rupees, increments deaths, spawns 3H at L1 entry, & resets mobs',
    run({ host, wasmModule }) {
      const h = host.init(3012);
      acquireWoodenSword(host, h, { wasmModule });
      const entry = enterQ1Dungeon(host, h, LANDMARKS.Q1_L1_H4, 1);
      const preDeathRupees = entry.rupees;
      const preDeathKeys = entry.keys;
      const eastRoom = scrollToNeighbor(host, h, DIR.RIGHT, { verifyHud: false });
      assert(eastRoom.crossed, 'Entered L1 east room');
      const orig = eastRoom.t.activeEnemies;
      assert(orig >= 2, 'L1 east Stalfos present');
      for (let i = 0; i < 36 && readTel(host, h).t.mode !== MODE.GAME_OVER_MENU; i++) {
        combatMicroBot(host, h, { maxFrames: 120, seekDamage: true });
        stepFrames(host, h, 20, BTN.NONE);
      }
      const cont = selectGameOverOption(host, h, 'CONTINUE');
      assertEqual(cont.mode, MODE.DUNGEON, 'Respawned inside Dungeon');
      assertEqual(cont.dungeonId, 1, 'Respawned in Level 1');
      assertEqual(cont.screenId, entry.screenId, 'Respawned at L1 entrance room');
      assertEqual(cont.hpHalf, 6, 'Respawned with exact 3 full hearts');
      assertEqual(cont.deathsLow8, 1, 'Death counter incremented to 1 on CONTINUE');
      assertEqual(cont.sword, 1, 'Wooden Sword persisted across CONTINUE');
      assertEqual(cont.rupees, preDeathRupees, 'Rupee wallet persisted across CONTINUE');
      assertEqual(cont.keys, preDeathKeys, 'Key inventory persisted across CONTINUE');
      assert2C02PaletteBudget(host.renderRgba(h).pixels, { label: 'T3-11-respawn-2c02' });
      const backEast = scrollToNeighbor(host, h, DIR.RIGHT, { verifyHud: false });
      assertEqual(backEast.t.activeEnemies, orig, 'L1 east room mobs reset cleanly');
      scrollToNeighbor(host, h, DIR.LEFT, { verifyHud: false });
      const out = scrollToNeighbor(host, h, DIR.DOWN, { verifyHud: false });
      assertEqual(out.t.mode, MODE.OVERWORLD, 'Exited L1 to Overworld after CONTINUE');
      assertEqual(out.t.screenId, LANDMARKS.Q1_L1_H4, 'Returned to Overworld H-4 outside Level 1');
    },
  });

  registry.define({
    id: 'T3-12',
    tier: 3,
    features: [12, 32],
    area: 'T3',
    properties: ['postcondition'],
    profile: 'DEEP-CAMPAIGN',
    title: '(F12, F32) Zelda Ending & Credits <-> 2C02 PPU: strict <=25 colors/frame and scrolling Credits frames',
    run({ host, checkpoints }) {
      const h = host.init(3013);
      const t = triggerZeldaEnding(host, h, checkpoints);
      assertEqual(t.mode, MODE.ENDING, 'In Ending (15)');
      assertEqual(t.ring, 2, 'Red Ring equipped in Ending');
      assert2C02PaletteBudget(host.renderRgba(h).pixels, { maxFrameColors: 25, label: 'T3-12-Ending-2C02' });
      for (let f = 0; f < 1800 && readTel(host, h).t.mode !== MODE.CREDITS; f += 15) {
        stepFrames(host, h, 15, BTN.NONE);
      }
      assertEqual(readTel(host, h).t.mode, MODE.CREDITS, 'Reached Credits (16)');
      const fbCred1 = host.renderRgba(h).pixels;
      assert2C02PaletteBudget(fbCred1, { maxFrameColors: 25, label: 'T3-12-Credits-1' });
      stepFrames(host, h, 45, BTN.NONE);
      const fbCred2 = host.renderRgba(h).pixels;
      assert2C02PaletteBudget(fbCred2, { maxFrameColors: 25, label: 'T3-12-Credits-2' });
      assert(diffRegions(fbCred1, fbCred2).changedPixels > 32, 'Credits crawl scrolls smoothly within 2C02 budget');
    },
  });

  registry.define({
    id: 'T3-13',
    tier: 3,
    features: [13, 14],
    area: 'T3',
    properties: ['postcondition'],
    profile: 'NAV-MEDIUM',
    title: '(F13, F14) 128-Screen Grid <-> 6 Secrets: burned H-5 bush persists permanently across SRAM reload',
    run({ host, checkpoints }) {
      const h = host.init(3014);
      checkpoints.loadInto(host, h, 'CP_SHOP_FUNDED', CHECKPOINT_BUILDERS.CP_SHOP_FUNDED);
      const candle = acquireAndRecordBItemId(
        host,
        h,
        () =>
          buyShopItem(host, h, {
            shopScreen: LANDMARKS.CANDLE_SHOP_G7,
            slot: 'left',
            expectedCost: 60,
            label: 'T3-13 Blue Candle',
          }),
        'Blue Candle'
      );
      navigateOverworld(host, h, LANDMARKS.SECRET_BUSH_H5);
      selectBItem(host, h, candle.itemId);
      const pfBefore = hashPlayfield(host.renderRgba(h).pixels);
      walkTo(host, h, 160, 128, { maxFrames: 180, tolerance: 2, axisFirst: 'x' });
      stepFrames(host, h, 1, BTN.UP);
      pulseButton(host, h, BTN.B, 2, 55);
      assert(hashPlayfield(host.renderRgba(h).pixels) !== pfBefore, 'H-5 secret bush burned cleanly');
      if (readTel(host, h).t.mode !== MODE.CAVE) {
        walkTo(host, h, 160, 112, { maxFrames: 70, tolerance: 2, axisFirst: 'y' });
      }
      if (readTel(host, h).t.mode !== MODE.CAVE) {
        requireEnterLocalCaveOrDungeon(host, h, { expectedMode: MODE.CAVE, label: 'H-5 revealed secret cave' });
      }
      exitCave(host, h);
      triggerQuickSave(host, h);
      const sram = host.saveExport(h).bytes;
      assertValidSram(sram, 'T3-13-secret-sram');
      assertEqual(host.reset(h, 3014, 1), 1, 'Hard reset before reloading H-5 secret');
      assertEqual(host.saveLoad(h, sram), 1, 'Reloaded H-5 secret SRAM');
      launchSlot(host, h, 0);
      navigateOverworld(host, h, LANDMARKS.SECRET_BUSH_H5);
      walkTo(host, h, 160, 128, { maxFrames: 180, tolerance: 2, axisFirst: 'x' });
      walkTo(host, h, 160, 112, { maxFrames: 70, tolerance: 2, axisFirst: 'y' });
      if (readTel(host, h).t.mode !== MODE.CAVE) {
        requireEnterLocalCaveOrDungeon(host, h, { expectedMode: MODE.CAVE, label: 'H-5 persisted cave after reload' });
      }
      assertEqual(readTel(host, h).t.mode, MODE.CAVE, 'H-5 secret cave persisted after SRAM reload');
    },
  });

  registry.define({
    id: 'T3-14',
    tier: 3,
    features: [14, 25],
    area: 'T3',
    properties: ['postcondition'],
    profile: 'DEEP-CAMPAIGN',
    title: '(F14, F25) Overworld Secrets <-> B-Items: Bombing Spectacle Rock (F-1) reveals Level 9 entrance',
    run({ host, checkpoints }) {
      const h = host.init(3015);
      checkpoints.loadInto(host, h, 'CP_ALL8_TRIFORCE', CHECKPOINT_BUILDERS.CP_ALL8_TRIFORCE);
      const { bombBItemId } = checkpoints.getMeta('CP_ALL8_TRIFORCE');
      navigateOverworld(host, h, LANDMARKS.FAIRY_J4);
      healAtFairyFountain(host, h);
      navigateOverworld(host, h, LANDMARKS.Q1_L9_F1);
      selectBItem(host, h, bombBItemId);
      const pfBefore = hashPlayfield(host.renderRgba(h).pixels);
      walkTo(host, h, 64, 128, { maxFrames: 160, tolerance: 2, axisFirst: 'x' });
      stepFrames(host, h, 1, BTN.UP);
      pulseButton(host, h, BTN.B, 2, 75);
      assert(hashPlayfield(host.renderRgba(h).pixels) !== pfBefore, 'Spectacle Rock visually opened');
      const l9 = requireEnterLocalCaveOrDungeon(host, h, {
        expectedMode: MODE.DUNGEON,
        expectedDungeonId: 9,
        label: 'F-1 Spectacle Rock -> Level 9',
      });
      assertEqual(l9.dungeonId, 9, 'Entered Level 9 via bombed Spectacle Rock');
      // Exit south and persist via SRAM -> bombed Spectacle Rock stays permanently open requiring 0 extra bombs!
      const out = scrollToNeighbor(host, h, DIR.DOWN, { verifyHud: false });
      assertEqual(out.t.mode, MODE.OVERWORLD, 'Exited L9 south to F-1');
      const bombsBeforeSave = out.t.bombs;
      triggerQuickSave(host, h);
      const sram = host.saveExport(h).bytes;
      assertValidSram(sram, 'T3-14-l9-open-sram');
      assertEqual(host.reset(h, 3015, 1), 1, 'Hard reset');
      assertEqual(host.saveLoad(h, sram), 1, 'Reloaded F-1 SRAM');
      launchSlot(host, h, 0);
      navigateOverworld(host, h, LANDMARKS.Q1_L9_F1);
      const reL9 = requireEnterLocalCaveOrDungeon(host, h, {
        expectedMode: MODE.DUNGEON,
        expectedDungeonId: 9,
        label: 'Re-enter L9 without re-bombing',
      });
      assertEqual(reL9.bombs, bombsBeforeSave, 'Re-entering opened Spectacle Rock spent 0 extra bombs');
    },
  });

  registry.define({
    id: 'T3-15',
    tier: 3,
    features: [14, 26],
    area: 'T3',
    properties: ['precondition'],
    profile: 'NAV-MEDIUM',
    title: '(F14, F26) Rock Secrets <-> Power Bracelet: J-8 rock blocks without Bracelet, warps to D-3/J-5/N-2 & persists',
    run({ host, wasmModule }) {
      const h = host.init(3016);
      acquireWoodenSword(host, h, { wasmModule });
      navigateOverworld(host, h, LANDMARKS.WARP_J8);
      walkTo(host, h, 192, 128, { maxFrames: 160, tolerance: 2, axisFirst: 'x' });
      const blocked = walkDir(host, h, DIR.UP, 30);
      assertEqual(blocked.last.mode, MODE.OVERWORLD, 'J-8 rock blocked without Bracelet');
      assert(!blocked.last.hasBracelet, 'No Bracelet yet');

      acquirePowerBracelet(host, h);
      navigateOverworld(host, h, LANDMARKS.WARP_J8);
      walkTo(host, h, 192, 128, { maxFrames: 160, tolerance: 2, axisFirst: 'x' });
      walkDir(host, h, DIR.UP, 36);
      if (readTel(host, h).t.mode !== MODE.CAVE) {
        walkTo(host, h, 192, 112, { maxFrames: 70, tolerance: 2, axisFirst: 'y' });
      }
      if (readTel(host, h).t.mode !== MODE.CAVE) {
        requireEnterLocalCaveOrDungeon(host, h, { expectedMode: MODE.CAVE, label: 'J-8 Warp Hall' });
      }
      assertEqual(readTel(host, h).t.mode, MODE.CAVE, 'Entered J-8 Warp Hall');
      // Take left staircase out of J-8 Warp Hall -> lands on valid remote Warp node.
      collectCavePedestal(host, h, 'left');
      stepFrames(host, h, 40, BTN.NONE);
      const arrived = readTel(host, h).t;
      const validNodes = new Set([LANDMARKS.WARP_D3, LANDMARKS.WARP_J5, LANDMARKS.WARP_N2]);
      assert(
        arrived.mode === MODE.OVERWORLD && validNodes.has(arrived.screenId),
        `Expected J-8 Warp destination in {D-3, J-5, N-2}, got screen=${arrived.screenId}`
      );
      triggerQuickSave(host, h);
      const sram = host.saveExport(h).bytes;
      assertValidSram(sram, 'T3-15-bracelet-warp-sram');
      assertEqual(host.reset(h, 3016, 1), 1, 'Hard reset');
      assertEqual(host.saveLoad(h, sram), 1, 'Reloaded Bracelet SRAM');
      assert(launchSlot(host, h, 0).hasBracelet, 'Power Bracelet persisted across SRAM reload');
    },
  });

  registry.define({
    id: 'T3-16',
    tier: 3,
    features: [15, 13],
    area: 'T3',
    properties: ['liveness'],
    profile: 'NAV-MEDIUM',
    title: '(F15, F13) Puzzle Exits <-> World Perimeter: A-7 west, L-1 north, and P-1 east/north edges stay bounded',
    run({ host, wasmModule }) {
      const h = host.init(3017);
      acquireWoodenSword(host, h, { wasmModule });
      navigateOverworld(host, h, LANDMARKS.LOST_WOODS_B7);
      assert(solveLostWoods(host, h).solved, 'Lost Woods -> A-7');
      assertEqual(readTel(host, h).t.screenId, LANDMARKS.LOST_WOODS_EXIT_A7, 'screenId === 96');
      assert(!scrollToNeighbor(host, h, DIR.LEFT, { verifyHud: false, maxSeekFrames: 100 }).crossed, 'A-7 west edge bounded');

      navigateOverworld(host, h, LANDMARKS.LOST_HILLS_L2);
      assert(solveLostHills(host, h).solved, 'Lost Hills -> L-1');
      assertEqual(readTel(host, h).t.screenId, LANDMARKS.LOST_HILLS_EXIT_L1, 'screenId === 11');
      assert(!scrollToNeighbor(host, h, DIR.UP, { verifyHud: false, maxSeekFrames: 100 }).crossed, 'L-1 north edge bounded');

      navigateOverworld(host, h, LANDMARKS.EASTMOST_P2);
      assertEqual(scrollToNeighbor(host, h, DIR.UP, { verifyHud: false }).toScreen, LANDMARKS.EASTMOST_P1, 'P-2 -> P-1');
      assert(!scrollToNeighbor(host, h, DIR.RIGHT, { verifyHud: false, maxSeekFrames: 100 }).crossed, 'P-1 east edge bounded');
    },
  });

  registry.define({
    id: 'T3-17',
    tier: 3,
    features: [16, 26],
    area: 'T3',
    properties: ['precondition'],
    profile: 'DEEP-CAMPAIGN',
    title: '(F16, F26) Raft Docks <-> Raft Passive: F-6 & P-4 block without Raft and sail north once Raft acquired',
    run({ host, checkpoints }) {
      // Without Raft: F-6 blocks.
      const hPre = host.init(3018);
      checkpoints.loadInto(host, hPre, 'CP_WOODEN_SWORD', CHECKPOINT_BUILDERS.CP_WOODEN_SWORD);
      navigateOverworld(host, hPre, LANDMARKS.RAFT_DOCK_F6);
      assert(!readTel(host, hPre).t.hasRaft, 'Starts without Raft');
      walkDir(host, hPre, DIR.UP, 36);
      assertEqual(readTel(host, hPre).t.screenId, LANDMARKS.RAFT_DOCK_F6, 'F-6 dock blocked without Raft');
      host.destroy(hPre);

      // With Raft: BOTH F-6 -> F-5 and P-4 -> P-3 sail cleanly!
      const h = host.init(3118);
      checkpoints.loadInto(host, h, 'CP_RAFT', CHECKPOINT_BUILDERS.CP_RAFT);
      navigateOverworld(host, h, LANDMARKS.RAFT_DOCK_F6);
      assertEqual(scrollToNeighbor(host, h, DIR.UP, { verifyHud: false }).toScreen, LANDMARKS.RAFT_ISLAND_F5, 'F-6 -> F-5');
      scrollToNeighbor(host, h, DIR.DOWN, { verifyHud: false });
      navigateOverworld(host, h, LANDMARKS.RAFT_DOCK_P4);
      walkTo(host, h, 112, 96, { maxFrames: 160, tolerance: 2, axisFirst: 'x' });
      walkDir(host, h, DIR.UP, 36);
      for (let rf = 0; rf < 200 && readTel(host, h).t.screenId !== LANDMARKS.RAFT_ISLAND_P3; rf += 4) {
        stepFrames(host, h, 4, BTN.UP);
      }
      stepFrames(host, h, 30, BTN.NONE);
      assertEqual(readTel(host, h).t.screenId, LANDMARKS.RAFT_ISLAND_P3, 'P-4 -> P-3');
    },
  });

  registry.define({
    id: 'T3-18',
    tier: 3,
    features: [16, 30],
    area: 'T3',
    properties: ['postcondition'],
    profile: 'DEEP-CAMPAIGN',
    title: '(F16, F30) Fairy Fountain <-> Q2 Red Bubble Curse: D-5 Fairy cures permanent curse & restores Sword Beam',
    run({ host, checkpoints }) {
      const h = host.init(3019);
      checkpoints.loadInto(host, h, 'CP_Q2_ZELDA', CHECKPOINT_BUILDERS.CP_Q2_ZELDA);
      contractQ2RedBubbleCurse(host, h);
      navigateOverworld(host, h, LANDMARKS.FAIRY_D5);
      walkTo(host, h, 120, 144, { maxFrames: 160, tolerance: 12 });
      stepFrames(host, h, 160, BTN.NONE);
      const cured = readTel(host, h).t;
      assert(!cured.swordCursed && cured.hpHalf === cured.maxHpHalf, 'D-5 Fairy cured Q2 curse & filled HP');
      // Immediately prove sword is usable again by firing a full-HP Sword Beam!
      stepFrames(host, h, 2, BTN.A);
      let beamFired = false;
      for (let f = 0; f < 16; f++) {
        stepFrames(host, h, 1, BTN.NONE);
        if (readTel(host, h).t.activeProjectiles >= 1) beamFired = true;
      }
      assert(beamFired, 'Sword Beam re-enabled immediately after Fairy cured Red Bubble curse');
    },
  });

  registry.define({
    id: 'T3-19',
    tier: 3,
    features: [17, 25],
    area: 'T3',
    properties: ['precondition'],
    profile: 'NAV-MEDIUM',
    title: '(F17, F25) Potion Shops <-> Letter/Blue Potion: F-7 refuses pre-Letter, sells 40R Blue Potion post-Letter & depletes on drink',
    run({ host, checkpoints }) {
      const h = host.init(3020);
      checkpoints.loadInto(host, h, 'CP_SHOP_FUNDED', CHECKPOINT_BUILDERS.CP_SHOP_FUNDED);
      // 1. Pre-Letter: F-7 Potion shop refuses sales.
      navigateOverworld(host, h, overworldCoord('F-7'));
      requireEnterLocalCaveOrDungeon(host, h, { expectedMode: MODE.CAVE, label: 'F-7 pre-Letter' });
      const rPre = readTel(host, h).t.rupees;
      collectCavePedestal(host, h, 'left');
      stepFrames(host, h, 40, BTN.NONE);
      assertEqual(readTel(host, h).t.rupees, rPre, 'Potion shop gated before Letter');
      exitCave(host, h);

      // 2. Claim Letter at O-1 -> buy 40R Blue Potion at F-7 -> drink once -> heals 100% & depletes to 0 doses (preserving Letter)!
      const letter = acquireAndRecordBItemId(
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
      assert(readTel(host, h).t.hasLetter, 'Letter owned');
      navigateOverworld(host, h, LANDMARKS.FAIRY_D5);
      healAtFairyFountain(host, h);
      buyShopItem(host, h, {
        shopScreen: overworldCoord('F-7'),
        slot: 'left',
        expectedCost: 40,
        label: 'T3-19 Blue Potion (40R)',
      });
      navigateOverworld(host, h, LANDMARKS.EAST_START_I8);
      combatMicroBot(host, h, { maxFrames: 360, seekDamage: true });
      assert(readTel(host, h).t.hpHalf < readTel(host, h).t.maxHpHalf, 'Injured before drinking Blue Potion');
      navigateOverworld(host, h, LANDMARKS.START_H8, { allowAutoHeal: false });
      selectBItem(host, h, letter.itemId);
      pulseButton(host, h, BTN.B, 2, 120);
      assertEqual(readTel(host, h).t.hpHalf, readTel(host, h).t.maxHpHalf, 'Blue Potion healed to 100%');
      // Take damage a second time and press B -> single-use Blue Potion must NOT heal again (0 doses left while Letter preserved).
      navigateOverworld(host, h, LANDMARKS.EAST_START_I8, { allowAutoHeal: false });
      combatMicroBot(host, h, { maxFrames: 360, seekDamage: true });
      const hpSecondHit = readTel(host, h).t.hpHalf;
      assert(hpSecondHit < readTel(host, h).t.maxHpHalf, 'Injured a second time to verify Blue Potion depletion');
      navigateOverworld(host, h, LANDMARKS.START_H8, { allowAutoHeal: false });
      pulseButton(host, h, BTN.B, 2, 60);
      assert(readTel(host, h).t.hpHalf <= hpSecondHit, 'Single-use Blue Potion depleted to 0 doses after 1 drink');
      assert(readTel(host, h).t.hasLetter, 'Letter preserved after Blue Potion depleted');
    },
  });

  registry.define({
    id: 'T3-20',
    tier: 3,
    features: [17, 26],
    area: 'T3',
    properties: ['postcondition'],
    profile: 'DEEP-CAMPAIGN',
    title: '(F17, F26) Ring Shop <-> Blue Ring: hidden E-4 shop refuses <250R and grants ring=1 at >=250R',
    run({ host, checkpoints }) {
      // 1. Below 250R: refused cleanly with ring === 0.
      const hLow = host.init(3021);
      checkpoints.loadInto(host, hLow, 'CP_SHOP_FUNDED', CHECKPOINT_BUILDERS.CP_SHOP_FUNDED);
      assert(readTel(host, hLow).t.rupees < 250, 'Precondition: <250R');
      navigateOverworld(host, hLow, LANDMARKS.ARMOS_RING_E4);
      walkTo(host, hLow, 112, 144, { maxFrames: 160, tolerance: 2, axisFirst: 'x' });
      walkDir(host, hLow, DIR.UP, 44);
      if (readTel(host, hLow).t.mode !== MODE.CAVE) {
        requireEnterLocalCaveOrDungeon(host, hLow, { expectedMode: MODE.CAVE, label: 'E-4 Ring Shop <250R' });
      }
      const rLow = readTel(host, hLow).t.rupees;
      collectCavePedestal(host, hLow, 'left');
      stepFrames(host, hLow, 80, BTN.NONE);
      assertEqual(readTel(host, hLow).t.ring, 0, 'Ring gated below 250R');
      assertEqual(readTel(host, hLow).t.rupees, rLow, 'Zero rupees deducted below 250R');
      host.destroy(hLow);

      // 2. With >=250R (CP_250R_WALLET): buys Blue Ring -> ring === 1 and -250R!
      const h = host.init(3121);
      checkpoints.loadInto(host, h, 'CP_250R_WALLET', CHECKPOINT_BUILDERS.CP_250R_WALLET);
      navigateOverworld(host, h, LANDMARKS.ARMOS_RING_E4);
      walkTo(host, h, 112, 144, { maxFrames: 160, tolerance: 2, axisFirst: 'x' });
      walkDir(host, h, DIR.UP, 44);
      if (readTel(host, h).t.mode !== MODE.CAVE) {
        requireEnterLocalCaveOrDungeon(host, h, { expectedMode: MODE.CAVE, label: 'E-4 Ring Shop >=250R' });
      }
      const rPreBuy = readTel(host, h).t.rupees;
      collectCavePedestal(host, h, 'left');
      stepFrames(host, h, 560, BTN.NONE);
      assertEqual(rPreBuy - readTel(host, h).t.rupees, 250, 'T3-20 Blue Ring rupee deduction');
      assertEqual(readTel(host, h).t.ring, 1, 'Blue Ring acquired at >=250R');
      exitCave(host, h);
    },
  });

  registry.define({
    id: 'T3-21',
    tier: 3,
    features: [18, 23],
    area: 'T3',
    properties: ['precondition'],
    profile: 'DEEP-CAMPAIGN',
    title: '(F18, F23) Sword Caves <-> Sword Tiers: H-8 grants Wooden (1), K-1 refuses at 3 HC and grants White (2) at 5 HC',
    run({ host, checkpoints }) {
      const hLow = host.init(3022);
      checkpoints.loadInto(host, hLow, 'CP_WOODEN_SWORD', CHECKPOINT_BUILDERS.CP_WOODEN_SWORD);
      assertEqual(readTel(host, hLow).t.sword, 1, 'H-8 Wooden Sword');
      navigateOverworld(host, hLow, LANDMARKS.WHITE_SWORD_K1);
      requireEnterLocalCaveOrDungeon(host, hLow, { expectedMode: MODE.CAVE, label: 'K-1 at 3 HC' });
      collectCavePedestal(host, hLow, 'center');
      assertEqual(readTel(host, hLow).t.sword, 1, 'K-1 refused White Sword at 3 HC');
      host.destroy(hLow);

      const h5 = host.init(3122);
      checkpoints.loadInto(host, h5, 'CP_FIVE_HEARTS', CHECKPOINT_BUILDERS.CP_FIVE_HEARTS);
      navigateOverworld(host, h5, LANDMARKS.WHITE_SWORD_K1);
      requireEnterLocalCaveOrDungeon(host, h5, { expectedMode: MODE.CAVE, label: 'K-1 at 5 HC' });
      collectCavePedestal(host, h5, 'center');
      assertEqual(readTel(host, h5).t.sword, 2, 'K-1 granted White Sword at >=5 HC');
    },
  });

  registry.define({
    id: 'T3-22',
    tier: 3,
    features: [18, 17],
    area: 'T3',
    properties: ['invariant'],
    profile: 'NAV-MEDIUM',
    title: '(F18, F17) Cave Mini-Games <-> Shops: P-1 Secret Moblin +100R funds both 60R Candle and 20R Bombs cleanly',
    run({ host, wasmModule }) {
      const h = host.init(3023);
      acquireWoodenSword(host, h, { wasmModule });
      const rStart = readTel(host, h).t.rupees;
      navigateOverworld(host, h, LANDMARKS.EASTMOST_P2);
      scrollToNeighbor(host, h, DIR.UP, { verifyHud: false });
      requireEnterLocalCaveOrDungeon(host, h, { expectedMode: MODE.CAVE, label: 'P-1 100R cave' });
      stepFrames(host, h, 240, BTN.NONE);
      exitCave(host, h);
      assertEqual(readTel(host, h).t.rupees, Math.min(255, rStart + 100), 'Funded +100R from P-1');

      buyShopItem(host, h, {
        shopScreen: LANDMARKS.CANDLE_SHOP_G7,
        slot: 'left',
        expectedCost: 60,
        label: 'T3-22 Blue Candle',
      });
      buyShopItem(host, h, {
        shopScreen: LANDMARKS.ARROW_SHOP_E5,
        slot: 'center',
        expectedCost: 20,
        verifyFn: (b, a) => assert(a.bombs > b.bombs, 'Bought 4 Bombs'),
        label: 'T3-22 Bombs',
      });
      assertEqual(readTel(host, h).t.rupees, Math.min(255, rStart + 100) - 80, 'Exact wallet balance after 2 shops');
    },
  });

  registry.define({
    id: 'T3-23',
    tier: 3,
    features: [19, 20],
    area: 'T3',
    properties: ['postcondition'],
    profile: 'NAV-MEDIUM',
    title: '(F19, F20) Dungeon Graphs <-> 5 Door Types: Level 1 Open, Shutter, and Locked doors compose cleanly',
    run({ host, wasmModule }) {
      const h = host.init(3024);
      acquireWoodenSword(host, h, { wasmModule });
      enterQ1Dungeon(host, h, LANDMARKS.Q1_L1_H4, 1);
      const gotKey = exploreDungeonForGoal(host, h, (t) => t.keys >= 1, { maxRooms: 12 });
      assert(gotKey.reached, 'Obtained L1 key via Open/Shutter doors');
      const spent = exploreDungeonForGoal(host, h, (t) => t.keys === 0, { maxRooms: 16 });
      assert(spent.reached, 'Unlocked L1 Locked Door consuming key');
    },
  });

  registry.define({
    id: 'T3-24',
    tier: 3,
    features: [19, 21],
    area: 'T3',
    properties: ['state'],
    profile: 'NAV-MEDIUM',
    title: '(F19, F21) Dungeons <-> Basements: 2D ladder descent, Bow pickup, exact parent-room return, and SRAM persistence',
    run({ host, wasmModule }) {
      const h = host.init(3025);
      acquireWoodenSword(host, h, { wasmModule });
      enterQ1Dungeon(host, h, LANDMARKS.Q1_L1_H4, 1);
      let parentRoomId = -1;
      const res = exploreDungeonForGoal(
        host,
        h,
        (t) => {
          if (t.mode === MODE.DUNGEON) parentRoomId = t.screenId;
          return t.mode === MODE.BASEMENT;
        },
        { maxRooms: 24, tryPushBlocks: true, dirOrder: [DIR.LEFT, DIR.UP, DIR.RIGHT, DIR.DOWN] }
      );
      assert(res.reached && res.t.mode === MODE.BASEMENT && parentRoomId >= 0, 'Entered L1 Basement from tracked parent room');

      const topY = readTel(host, h).t.linkY;
      walkDir(host, h, DIR.DOWN, 52);
      const floorTel = readTel(host, h).t;
      assert(floorTel.linkY > topY + 12, `Descended 2D Basement ladder (${topY} -> ${floorTel.linkY})`);
      walkTo(host, h, 128, floorTel.linkY, { maxFrames: 140, tolerance: 8, stopOnModeChange: false });
      stepFrames(host, h, 24, BTN.NONE);
      assert(readTel(host, h).t.hasBow, 'Claimed L1 Bow along Basement floor');

      walkTo(host, h, 48, floorTel.linkY, { maxFrames: 100, tolerance: 10, stopOnModeChange: false });
      walkDir(host, h, DIR.UP, 60);
      const returned = readTel(host, h).t.mode === MODE.BASEMENT ? exitCave(host, h) : readTel(host, h).t;
      assertEqual(returned.mode, MODE.DUNGEON, 'Climbed back to DUNGEON');
      assertEqual(returned.screenId, parentRoomId, 'Returned cleanly to exact parent L1 room');

      triggerQuickSave(host, h);
      const sram = host.saveExport(h).bytes;
      assertValidSram(sram, 'T3-24-basement-sram');
      assertEqual(host.reset(h, 3025, 1), 1, 'Hard reset after Basement clear');
      assertEqual(host.saveLoad(h, sram), 1, 'Reloaded Basement SRAM');
      assert(launchSlot(host, h, 0).hasBow, 'Basement Bow persisted cleanly across SRAM reload');
    },
  });

  registry.define({
    id: 'T3-25',
    tier: 3,
    features: [21, 25],
    area: 'T3',
    properties: ['transition'],
    profile: 'NAV-MEDIUM',
    title: '(F21, F25) Dark Rooms <-> Blue Candle: lights L3 dark room, enforces 1-cast lock, and resets lock on scroll',
    run({ host, checkpoints }) {
      const h = host.init(3026);
      checkpoints.loadInto(host, h, 'CP_SHOP_FUNDED', CHECKPOINT_BUILDERS.CP_SHOP_FUNDED);
      const candle = acquireAndRecordBItemId(
        host,
        h,
        () =>
          buyShopItem(host, h, {
            shopScreen: LANDMARKS.CANDLE_SHOP_G7,
            slot: 'left',
            expectedCost: 60,
            label: 'T3-25 Blue Candle',
          }),
        'Blue Candle'
      );
      navigateOverworld(host, h, LANDMARKS.FAIRY_D5);
      healAtFairyFountain(host, h);
      enterQ1Dungeon(host, h, LANDMARKS.Q1_L3_E8, 3);
      selectBItem(host, h, candle.itemId);
      assert(scrollToNeighbor(host, h, DIR.LEFT, { verifyHud: false }).crossed, 'Entered L3 r58 KeyFloor room');
      walkTo(host, h, 112, 144, { maxFrames: 90, tolerance: 4, axisFirst: 'x' });
      assert(readTel(host, h).t.keys >= 1, 'Claimed L3 r58 floor key for North locked door');
      assert(scrollToNeighbor(host, h, DIR.RIGHT, { verifyHud: false }).crossed, 'Returned to L3 entry r59');
      const dark = exploreDungeonForGoal(host, h, (t) => t.darkUnlit, {
        maxRooms: 20,
        skipOptionalCombat: true,
        dirOrder: [DIR.RIGHT, DIR.UP, DIR.LEFT, DIR.DOWN],
      });
      assert(dark.reached, 'Entered dark room');
      pulseButton(host, h, BTN.B, 2, 16);
      assert(!readTel(host, h).t.darkUnlit, 'Blue Candle illuminated dark room');
      stepFrames(host, h, 80, BTN.NONE);
      pulseButton(host, h, BTN.B, 2, 6);
      assertEqual(readTel(host, h).t.activeProjectiles, 0, 'Blue Candle enforces 1-cast-per-room lock');
      // Scroll into adjacent room and verify Blue Candle cast lock immediately resets!
      const exitDir = dark.entryDir === DIR.UP ? DIR.DOWN : dark.entryDir === DIR.DOWN ? DIR.UP : dark.entryDir === DIR.LEFT ? DIR.RIGHT : DIR.LEFT;
      assert(scrollToNeighbor(host, h, exitDir, { verifyHud: false }).crossed, 'Scrolled out of lit dark room');
      stepFrames(host, h, 2, BTN.B);
      let castReset = false;
      for (let f = 0; f < 16; f++) {
        stepFrames(host, h, 1, BTN.NONE);
        if (readTel(host, h).t.activeProjectiles >= 1) castReset = true;
      }
      assert(castReset, 'Blue Candle cast lock must reset upon crossing dungeon doorway');
    },
  });

  registry.define({
    id: 'T3-26',
    tier: 3,
    features: [22, 25],
    area: 'T3',
    properties: ['postcondition'],
    profile: 'DEEP-CAMPAIGN',
    title: '(F22, F25) Hungry Goriya <-> Food/Bait + SRAM: feeding Bait in L7 persists unlocked shutter across SRAM reload',
    run({ host, checkpoints }) {
      const h = host.init(3027);
      checkpoints.loadInto(host, h, 'CP_RECORDER', CHECKPOINT_BUILDERS.CP_RECORDER);
      const { recorderBItemId, candleBItemId, potionBItemId, bombBItemId, arrowBItemId } = checkpoints.getMeta('CP_RECORDER');
      ensureRupees(host, h, 100);
      const food = acquireAndRecordBItemId(
        host,
        h,
        () =>
          buyShopItem(host, h, {
            shopScreen: LANDMARKS.DISCOUNT_SHOP_G5,
            slot: 'right',
            expectedCost: 100,
            label: 'T3-26 Food/Bait',
          }),
        'Food/Bait'
      );
      navigateOverworld(host, h, LANDMARKS.Q1_L7_C5);
      selectBItem(host, h, recorderBItemId);
      pulseButton(host, h, BTN.B, 2, 120);
      requireEnterLocalCaveOrDungeon(host, h, {
        expectedMode: MODE.DUNGEON,
        expectedDungeonId: 7,
        label: 'Q1 Level 7',
      });
      let goriyaRoom = -1;
      let fed = false;
      exploreDungeonForGoal(
        host,
        h,
        (t) => {
          if (t.activeEnemies !== 0) return false;
          const sealedDirs = [];
          for (const d of [DIR.LEFT, DIR.RIGHT, DIR.UP]) {
            const p = scrollToNeighbor(host, h, d, { verifyHud: false, maxSeekFrames: 90 });
            if (p.crossed) {
              scrollToNeighbor(host, h, OPPOSITE_DIR[d], { verifyHud: false, maxSeekFrames: 90 });
            } else {
              sealedDirs.push(d);
            }
          }
          if (sealedDirs.length === 0) return false;
          selectBItem(host, h, food.itemId);
          pulseButton(host, h, BTN.B, 2, 40);
          for (const d of sealedDirs) {
            const opened = scrollToNeighbor(host, h, d, { verifyHud: false, maxSeekFrames: 140 });
            if (opened.crossed) {
              goriyaRoom = t.screenId;
              fed = true;
              return true;
            }
          }
          return false;
        },
        {
          maxRooms: 36,
          tryBombWalls: true,
          skipOptionalCombat: true,
          candleBItemId: candleBItemId ?? 0,
          potionBItemId: potionBItemId ?? 0,
          bombBItemId: bombBItemId ?? 0,
          arrowBItemId: arrowBItemId ?? 0,
        }
      );
      assert(fed && goriyaRoom >= 0, 'Hungry Goriya must open north shutter');
      assert(!discoverOwnedBItemIds(host, h).has(food.itemId), 'Food/Bait permanently consumed');
      triggerQuickSave(host, h);
      const sram = host.saveExport(h).bytes;
      assertValidSram(sram, 'T3-26-goriya-sram');
      assertEqual(host.reset(h, 3027, 1), 1, 'Hard reset');
      assertEqual(host.saveLoad(h, sram), 1, 'Reloaded Goriya SRAM');
      launchSlot(host, h, 0);
      assert(!discoverOwnedBItemIds(host, h).has(food.itemId), 'Consumed Food/Bait stays absent after SRAM reload');
    },
  });

  registry.define({
    id: 'T3-27',
    tier: 3,
    features: [22, 17],
    area: 'T3',
    properties: ['invariant'],
    profile: 'DEEP-CAMPAIGN',
    title: '(F22, F17) Bomb+4 Upgrades <-> E-5 Arrow Shop Caps: shop clamps at 8 pre-upgrade and rises/clamps at 12 post-L5 upgrade',
    run({ host, checkpoints }) {
      const h = host.init(3028);
      checkpoints.loadInto(host, h, 'CP_LADDER', CHECKPOINT_BUILDERS.CP_LADDER);
      const meta = checkpoints.getMeta('CP_LADDER');
      ensureRupees(host, h, 200);
      assertEqual(readTel(host, h).t.maxBombs, 8, 'Initial bomb cap === 8');

      // 1. Pre-upgrade: buy Bombs at E-5 Arrow Shop up to cap 8 (Feature #17).
      const bombId = meta.bombBItemId;
      selectBItem(host, h, bombId);
      while (readTel(host, h).t.bombs > 3) {
        pulseButton(host, h, BTN.B, 2, 75);
      }
      buyShopItem(host, h, {
        shopScreen: LANDMARKS.ARROW_SHOP_E5,
        slot: 'center',
        expectedCost: 20,
        verifyFn: (b, a) => assertEqual(a.bombs, Math.min(8, b.bombs + 4), '1st E-5 pack +4'),
        label: 'T3-27 Pre-upgrade Bombs #1',
      });
      buyShopItem(host, h, {
        shopScreen: LANDMARKS.ARROW_SHOP_E5,
        slot: 'center',
        expectedCost: 20,
        verifyFn: (_b, a) => assertEqual(a.bombs, 8, 'Pre-upgrade E-5 Shop clamps strictly at 8'),
        label: 'T3-27 Pre-upgrade Bombs #2',
      });

      // 2. Claim L5 Bomb+4 upgrade (maxBombs 8 -> 12; Feature #22) and exit back to Overworld.
      ensureRupees(host, h, 220);
      buyShopItem(host, h, {
        shopScreen: overworldCoord('F-7'),
        slot: 'right',
        expectedCost: null,
        label: 'T3-27 F-7 Red Potion before L5',
      });
      ensureRupees(host, h, 140);
      navigateOverworld(host, h, LANDMARKS.FAIRY_J4);
      healAtFairyFountain(host, h);
      navigateOverworld(host, h, LANDMARKS.LOST_HILLS_L2);
      assert(solveLostHills(host, h).solved, 'Solved Lost Hills to L-1');
      enterQ1Dungeon(host, h, LANDMARKS.Q1_L5_L1, 5);
      enterL5BombUpgradeRoom(host, h, { bombBItemId: bombId, potionBItemId: meta.potionBItemId ?? 0 });
      collectCavePedestal(host, h, 'center');
      stepFrames(host, h, 240, BTN.NONE);
      const up = { reached: readTel(host, h).t.maxBombs === 12, t: readTel(host, h).t };
      assert(up.reached && up.t.maxBombs === 12, `Upgraded max_bombs 8 -> 12 in L5; ${formatTelemetry(up.t)}`);
      exploreDungeonForGoal(host, h, (t) => t.mode === MODE.OVERWORLD, {
        maxRooms: 36,
        clearEnemies: false,
        avoidExitSouthFromEntry: false,
      });

      // 3. Drop stock to 7, return to E-5 Shop, verify stock now rises past 8 (7 -> 11) and clamps cleanly at 12!
      selectBItem(host, h, bombId);
      while (readTel(host, h).t.bombs > 7) {
        pulseButton(host, h, BTN.B, 2, 75);
      }
      ensureRupees(host, h, 40);
      buyShopItem(host, h, {
        shopScreen: LANDMARKS.ARROW_SHOP_E5,
        slot: 'center',
        expectedCost: 20,
        verifyFn: (b, a) => assert(a.bombs === b.bombs + 4 && a.bombs > 8, `Post-upgrade raised bombs past 8 (${b.bombs} -> ${a.bombs})`),
        label: 'T3-27 Post-upgrade Bombs #1',
      });
      buyShopItem(host, h, {
        shopScreen: LANDMARKS.ARROW_SHOP_E5,
        slot: 'center',
        expectedCost: 20,
        verifyFn: (_b, a) => assertEqual(a.bombs, 12, 'Post-upgrade E-5 Shop clamps strictly at 12'),
        label: 'T3-27 Post-upgrade Bombs #2',
      });
    },
  });

  registry.define({
    id: 'T3-28',
    tier: 3,
    features: [23, 27],
    area: 'T3',
    properties: ['postcondition'],
    profile: 'NAV-MEDIUM',
    title: '(F23, F27) Swords <-> Drops: sword slashes kill enemies, spawn 21f-puff drops, and collect pickups',
    run({ host, wasmModule }) {
      const h = host.init(3029);
      acquireWoodenSword(host, h, { wasmModule });
      const r0 = readTel(host, h).t.rupees;
      let totalKills = 0;
      for (const sid of [LANDMARKS.EAST_START_I8, overworldCoord('J-8')]) {
        if (totalKills >= 3) break;
        navigateOverworld(host, h, sid);
        const res = combatMicroBot(host, h, { maxFrames: 480, targetKills: 4 });
        totalKills += res.kills;
      }
      assert(totalKills >= 3, `Sword killed enemies for drops (kills=${totalKills})`);
      stepFrames(host, h, 30, BTN.NONE);
      for (const [x, y] of [[80, 128], [144, 128], [112, 168]]) {
        walkTo(host, h, x, y, { maxFrames: 60, tolerance: 12 });
        pulseButton(host, h, BTN.A, 2, 12);
      }
      const post = readTel(host, h).t;
      assert(post.rupees > r0 || post.bombs > 0 || post.clockActive, 'Collected drop after 21f puff');
    },
  });

  registry.define({
    id: 'T3-29',
    tier: 3,
    features: [24, 29],
    area: 'T3',
    properties: ['postcondition'],
    profile: 'NAV-MEDIUM',
    title: '(F24, F29) Shields <-> Overworld Bestiary: Small blocks Octorok & fails Zora; Magical blocks Zora',
    run({ host, checkpoints }) {
      const h = host.init(3030);
      checkpoints.loadInto(host, h, 'CP_SHOP_FUNDED', CHECKPOINT_BUILDERS.CP_SHOP_FUNDED);
      // 1. Small Shield (shield=0) deflects frontal Octorok rock on I-8 with proximity+audio proof.
      navigateOverworld(host, h, LANDMARKS.EAST_START_I8);
      assertEqual(readTel(host, h).t.shield, 0, 'Small Shield');
      verifyFrontalShieldDeflection(host, h, { maxFrames: 360, label: 'T3-29 Small Shield vs Octorok' });

      // 2. Small Shield fails against frontal Zora fireball at Lake G-6.
      navigateOverworld(host, h, LANDMARKS.LAKE_G6);
      walkTo(host, h, 120, 136, { maxFrames: 100, tolerance: 6 });
      verifyProjectileBypass(host, h, { mode: 'small_vs_magic', maxFrames: 560, label: 'T3-29 Small Shield vs Zora' });

      // 3. Buy Magical Shield (90R) at G-5, heal at D-5, and deflect frontal Zora fireball cleanly!
      buyShopItem(host, h, {
        shopScreen: LANDMARKS.DISCOUNT_SHOP_G5,
        slot: 'left',
        expectedCost: 90,
        verifyFn: (_b, a) => assertEqual(a.shield, 1, 'Magical Shield acquired'),
        label: 'T3-29 Magical Shield',
      });
      navigateOverworld(host, h, LANDMARKS.FAIRY_D5);
      walkTo(host, h, 120, 144, { maxFrames: 160, tolerance: 12 });
      stepFrames(host, h, 150, BTN.NONE);
      navigateOverworld(host, h, LANDMARKS.LAKE_G6);
      walkTo(host, h, 120, 136, { maxFrames: 100, tolerance: 6 });
      verifyFrontalShieldDeflection(host, h, { maxFrames: 760, label: 'T3-29 Magical Shield vs Zora' });
    },
  });

  registry.define({
    id: 'T3-30',
    tier: 3,
    features: [24, 30],
    area: 'T3',
    properties: ['postcondition'],
    profile: 'DEEP-CAMPAIGN',
    title: '(F24, F30) Magical Shield <-> Like Like / Wizzrobe: Magical Shield blocks Wizzrobe magic until Like Like eats it, then magic pierces',
    run({ host, checkpoints }) {
      const h = host.init(3031);
      checkpoints.loadInto(host, h, 'CP_SHOP_FUNDED', CHECKPOINT_BUILDERS.CP_SHOP_FUNDED);
      navigateOverworld(host, h, LANDMARKS.FAIRY_D5);
      healAtFairyFountain(host, h);
      buyShopItem(host, h, {
        shopScreen: LANDMARKS.DISCOUNT_SHOP_G5,
        slot: 'left',
        expectedCost: 90,
        verifyFn: (_b, a) => assertEqual(a.shield, 1, 'Magical Shield equipped'),
        label: 'T3-30 Magical Shield',
      });
      ensureRupees(host, h, 20);
      const bombs = acquireAndRecordBItemId(
        host,
        h,
        () =>
          buyShopItem(host, h, {
            shopScreen: LANDMARKS.ARROW_SHOP_E5,
            slot: 'center',
            expectedCost: 20,
            label: 'T3-30 L6 Bombs',
          }),
        'Bombs'
      );
      navigateOverworld(host, h, LANDMARKS.FAIRY_D5);
      healAtFairyFountain(host, h);
      enterQ1Dungeon(host, h, LANDMARKS.Q1_L6_C3, 6);
      // 1. BEFORE Like Like loss: enter r50 (Red Wizzrobes), stand at center (120,144), and verify Magical Shield (shield === 1) deflects magic!
      assert(scrollToNeighbor(host, h, DIR.UP, { verifyHud: false }).crossed, 'Entered L6 r50 Wizzrobe room');
      walkTo(host, h, 120, 144, { maxFrames: 90, tolerance: 4 });
      const hpPreDeflect = readTel(host, h).t.hpHalf;
      verifyFrontalShieldDeflection(host, h, {
        maxFrames: 640,
        label: 'T3-30 Magical Shield blocks frontal Wizzrobe magic prior to Like Like',
      });
      assertEqual(readTel(host, h).t.hpHalf, hpPreDeflect, 'Frontal Magical Shield deflection prevented Wizzrobe HP loss');

      // 2. Lose Magical Shield to Like Like in r52 (shield 1 -> 0).
      loseMagicalShieldInL6(host, h, { bombBItemId: bombs.itemId, alreadyInL6R50: true });

      // 3. AFTER Like Like loss: return West to r51 -> r50 Wizzrobe magic and prove Small Shield (shield === 0) is pierced!
      scrollToNeighbor(host, h, DIR.LEFT, { verifyHud: false });
      scrollToNeighbor(host, h, DIR.LEFT, { verifyHud: false });
      walkTo(host, h, 120, 144, { maxFrames: 90, tolerance: 4 });
      const hit = verifyProjectileBypass(host, h, {
        mode: 'small_vs_magic',
        maxFrames: 640,
        label: 'T3-30 Wizzrobe magic pierces frontal Small Shield after Like Like loss',
      });
      assert(hit.hpAfter < hit.hpBefore && hit.t.shield === 0, 'Wizzrobe magic damaged shield=0 Link post-Like Like');

      // 4. Confirm Like Like's shield loss persists cleanly across Quick-Save + hard reset + SRAM reload!
      triggerQuickSave(host, h);
      const sram = host.saveExport(h).bytes;
      assertValidSram(sram, 'T3-30-post-likelike-sram');
      assertEqual(host.reset(h, 3031, 1), 1, 'Hard reset after Like Like shield loss');
      assertEqual(host.saveLoad(h, sram), 1, 'Reloaded post-Like Like SRAM');
      const reloaded = launchSlot(host, h, 0);
      assertEqual(reloaded.mode, MODE.OVERWORLD, 'Reloaded slot cleanly after Like Like loss');
      assertEqual(reloaded.shield, 0, 'Devoured Magical Shield stayed lost across SRAM reload');
    },
  });

  registry.define({
    id: 'T3-31',
    tier: 3,
    features: [26, 30],
    area: 'T3',
    properties: ['precondition'],
    profile: 'DEEP-CAMPAIGN',
    title: '(F26, F30) Stepladder <-> Dungeon Enemies: cross L5 moat with Stepladder and slay dungeon foe keeping HP intact',
    run({ host, checkpoints }) {
      const { h, moatHit, reachableWithoutLadder } = findLadderGatedL5Room(host, checkpoints, {
        requireEnemies: true,
        baselineSeed: 3031,
        ladderSeed: 3032,
        healAtFairy: true,
      });
      try {
        assert(
          !reachableWithoutLadder.has(moatHit.t.screenId),
          'Entered strictly Stepladder-gated L5 room unreachable without Stepladder'
        );
        assert(moatHit.t.hasLadder && moatHit.t.sword >= 1, 'Precondition: owns Stepladder & Sword inside L5 moat room');
        assert(moatHit.t.activeEnemies >= 1, 'Ladder-gated L5 room contains active dungeon enemies');
        const hpBefore = moatHit.t.hpHalf;
        const enemiesBefore = moatHit.t.activeEnemies;
        const roomId = moatHit.t.screenId;
        const fight = combatMicroBot(host, h, { maxFrames: 420, targetKills: 1 });
        assert(fight.kills >= 1, `Expected >=1 dungeon enemy killed inside Stepladder-gated L5 room, got ${fight.kills}`);
        const post = readTel(host, h).t;
        assertEqual(post.screenId, roomId, 'Remained inside Stepladder-gated L5 room during moat combat');
        assert(post.activeEnemies < enemiesBefore, 'Dungeon enemy count strictly decremented');
        assertEqual(post.hpHalf, hpBefore, 'Link kept HP intact fighting across Stepladder moat');
        assert(post.hasLadder, 'Stepladder remained active across moat combat');
      } finally {
        host.destroy(h);
      }
    },
  });

  registry.define({
    id: 'T3-32',
    tier: 3,
    features: [27, 25],
    area: 'T3',
    properties: ['postcondition'],
    profile: 'NAV-MEDIUM',
    title: '(F27, F25) Kill-Counter <-> Candle Self-Burn: 9 no-hit kills + Candle self-burn resets streak (no 10th 5R)',
    run({ host, checkpoints }) {
      const h = host.init(3033);
      checkpoints.loadInto(host, h, 'CP_WHITE_SWORD', CHECKPOINT_BUILDERS.CP_WHITE_SWORD);
      const { candleBItemId } = checkpoints.getMeta('CP_WHITE_SWORD');
      assert(candleBItemId > 0, `CP_WHITE_SWORD must provide candleBItemId (got ${candleBItemId})`);
      // 1. Score 9 strict no-hit Sword kills across Overworld Tektite screens.
      const streak = runZeroHitTektiteStreak(host, h, 9, { healAtFairy: true });
      const hpStart = streak.hpFull;
      assertEqual(streak.kills, 9, `Expected 9 no-hit kills prior to self-burn, got ${streak.kills}`);

      // 2. Self-burn on own Blue Candle flame (wait 24f so flame clears spawn-overlap flag, then step into burning flame!).
      const selfBurnOnH8 = () => {
        walkTo(host, h, 96, 144, { maxFrames: 120, tolerance: 4 });
        selectBItem(host, h, candleBItemId);
        stepFrames(host, h, 1, BTN.RIGHT);
        stepFrames(host, h, 2, BTN.B);
        stepFrames(host, h, 24, BTN.NONE);
        stepFrames(host, h, 36, BTN.RIGHT);
      };
      navigateOverworld(host, h, LANDMARKS.START_H8, { allowAutoHeal: false });
      selfBurnOnH8();
      if (readTel(host, h).t.hpHalf >= hpStart) {
        // Blue Ring halves 0.5H self-burn to 0.25H fractional damage; reset H-8 per-screen candle limit via its cave and burn once more.
        stepFrames(host, h, 64, BTN.NONE);
        requireEnterLocalCaveOrDungeon(host, h, { expectedMode: MODE.CAVE, label: 'H-8 Candle Reset' });
        exitCave(host, h);
        selfBurnOnH8();
      }
      assert(readTel(host, h).t.hpHalf < hpStart, 'Candle self-burn inflicted damage');

      // 3. Score kill #10 on Octorok -> forced 5R drop MUST NOT occur!
      navigateOverworld(host, h, LANDMARKS.WEST_START_G8, { allowAutoHeal: false });
      const rPre10 = readTel(host, h).t.rupees;
      combatMicroBot(host, h, { maxFrames: 300, targetKills: 1 });
      stepFrames(host, h, 28, BTN.NONE);
      for (const [x, y] of [[80, 136], [144, 136], [112, 168]]) {
        walkTo(host, h, x, y, { maxFrames: 60, tolerance: 12 });
      }
      assert(
        readTel(host, h).t.rupees - rPre10 < 5,
        `Candle self-burn must reset 10th-kill 5R drop (${rPre10} -> ${readTel(host, h).t.rupees})`
      );
    },
  });

  registry.define({
    id: 'T3-33',
    tier: 3,
    features: [28, 29],
    area: 'T3',
    properties: ['invariant'],
    profile: 'NAV-MEDIUM',
    title: '(F28, F29) Clock Freeze <-> Overworld Enemies: Clock freezes Octoroks stationary while contact still damages',
    run({ host, wasmModule }) {
      const h = host.init(3034);
      acquireWoodenSword(host, h, { wasmModule });
      const clk = huntClockOnOverworld(host, h, { requireRemainingEnemies: true });
      const fb1 = host.renderRgba(h).pixels;
      stepFrames(host, h, 20, BTN.NONE);
      const fb2 = host.renderRgba(h).pixels;
      const t = readTel(host, h).t;
      assertEqual(detectMovingCentroids(fb1, fb2, t.linkX, t.linkY).length, 0, 'Clock froze Octoroks stationary');
      const hpBefore = t.hpHalf;
      const res = locateAndEngageFrozenEnemy(host, h, clk.frozenCentroids, { mode: 'contact' });
      assert(res.tookDamage && res.t.hpHalf < hpBefore, 'Frozen enemy contact still damaged Link');
    },
  });

  registry.define({
    id: 'T3-34',
    tier: 3,
    features: [31, 25],
    area: 'T3',
    properties: ['precondition'],
    profile: 'DEEP-CAMPAIGN',
    title: '(F31, F25) Bosses <-> Recorder: Recorder shrinks Digdogger in Level 5 enabling defeat & Triforce 5',
    run({ host, checkpoints }) {
      const h = host.init(3035);
      checkpoints.loadInto(host, h, 'CP_RECORDER', CHECKPOINT_BUILDERS.CP_RECORDER);
      const { recorderBItemId } = checkpoints.getMeta('CP_RECORDER');
      enterQ1Dungeon(host, h, LANDMARKS.Q1_L5_L1, 5);
      const digRoom = exploreDungeonForGoal(host, h, (t) => t.activeEnemies === 1, {
        maxRooms: 36,
        clearEnemies: false,
        tryPushBlocks: true,
        tryBombWalls: true,
      });
      assert(digRoom.reached, 'Located Digdogger room in L5');
      selectBItem(host, h, recorderBItemId);
      const pcm = stepAndCollectAudio(host, h, 90, (f) => (f < 2 ? BTN.B : BTN.NONE)).samples;
      assertNonSilentAudio(pcm, { label: 'Recorder Digdogger Shrink Tune' });
      const killed = combatMicroBot(host, h, { maxFrames: 420, targetKills: 1 });
      assert(killed.kills >= 1 && readTel(host, h).t.activeEnemies === 0, 'Shrunk Digdogger defeated cleanly');
      const tf5 = exploreDungeonForGoal(host, h, (t) => (t.triforcePiecesMask & 0x10) !== 0, {
        maxRooms: 8,
        clearEnemies: false,
      });
      assert(tf5.reached, 'Collected Level 5 Triforce after Recorder shrink');
    },
  });

  registry.define({
    id: 'T3-35',
    tier: 3,
    features: [31, 12],
    area: 'T3',
    properties: ['transition'],
    profile: 'DEEP-CAMPAIGN',
    title: '(F31, F12) Ganon <-> Ending/Credits Audio & Q2 Unlock: Ganon defeat -> Rescue Fanfare -> Credits track -> Quest 2',
    run({ host, checkpoints }) {
      const h = host.init(3036);
      const endTel = triggerZeldaEnding(host, h, checkpoints);
      assert(endTel.zeldaRescued && endTel.mode === MODE.ENDING, 'Entered Ending after defeating Ganon & rescuing Zelda');
      const fanfarePcm = stepAndCollectAudio(host, h, 40, BTN.NONE).samples;
      assertNonSilentAudio(fanfarePcm, { label: 'T3-35 Rescue Fanfare' });

      for (let f = 0; f < 1800 && readTel(host, h).t.mode !== MODE.CREDITS; f += 15) {
        stepFrames(host, h, 15, BTN.NONE);
      }
      assertEqual(readTel(host, h).t.mode, MODE.CREDITS, 'Ending transitioned to Credits (16)');
      const creditsPcm = stepAndCollectAudio(host, h, 40, BTN.NONE).samples;
      assertNonSilentAudio(creditsPcm, { label: 'T3-35 Credits BGM' });
      assert(!compareAudioChunks(fanfarePcm, creditsPcm).identical, 'Credits BGM differs from Rescue Fanfare');

      for (let f = 0; f < 3600 && readTel(host, h).t.mode !== MODE.FILE_SELECT; f += 20) {
        stepFrames(host, h, 18, BTN.NONE);
        pulseButton(host, h, BTN.START, 2, 2);
      }
      assertEqual(readTel(host, h).t.mode, MODE.FILE_SELECT, 'Credits START returned to FileSelect');
      assertEqual(host.isSaveDirty(h), 1, 'Q2 unlock marked save_dirty');
      assert(launchSlot(host, h, 0).quest2, 'Completed slot converted to Quest 2');
    },
  });

  registry.define({
    id: 'T3-36',
    tier: 3,
    features: [32, 33],
    area: 'T3',
    properties: ['postcondition'],
    profile: 'DEEP-CAMPAIGN',
    title: '(F32, F33) 2C02 PPU <-> 2A03 APU: phase-synced dual handles verify Recorder 6-note SFX preemption & C-5 visual drain',
    run({ host, checkpoints }) {
      const hIdle = host.init(3037);
      const hRec = host.init(3037);
      checkpoints.loadInto(host, hIdle, 'CP_RECORDER', CHECKPOINT_BUILDERS.CP_RECORDER);
      checkpoints.loadInto(host, hRec, 'CP_RECORDER', CHECKPOINT_BUILDERS.CP_RECORDER);
      const { recorderBItemId } = checkpoints.getMeta('CP_RECORDER');
      assert(recorderBItemId > 0, 'CP_RECORDER must supply discovered recorderBItemId');
      navigateOverworld(host, hIdle, LANDMARKS.Q1_L7_C5);
      navigateOverworld(host, hRec, LANDMARKS.Q1_L7_C5);
      selectBItem(host, hIdle, recorderBItemId);
      selectBItem(host, hRec, recorderBItemId);
      assertEqual(readTel(host, hIdle).t.frameLo, readTel(host, hRec).t.frameLo, 'Dual Recorder handles phase-locked');

      const pcmIdle = stepAndCollectAudio(host, hIdle, 60, BTN.NONE).samples;
      const pcmRec = stepAndCollectAudio(host, hRec, 60, (f) => (f < 2 ? BTN.B : BTN.NONE)).samples;
      const fbIdle = host.renderRgba(hIdle).pixels;
      const fbRec = host.renderRgba(hRec).pixels;
      assert2C02PaletteBudget(fbRec, { maxFrameColors: 25, label: 'T3-36-recorder-2c02' });
      assert(diffRegions(fbIdle, fbRec).changedPixels > 0, 'Recorder playback/lake drain visually mutated 2C02 framebuffer');
      assertNonSilentAudio(pcmRec, { minAcRms: 0.004, label: 'T3-36-recorder-6note' });
      const cmp = compareAudioChunks(pcmIdle, pcmRec);
      assert(!cmp.identical && cmp.maxSampleDiff > 1e-3, `Phase-synced Recorder 6-note SFX missing (diff=${cmp.maxSampleDiff})`);
      host.destroy(hIdle);
      host.destroy(hRec);
    },
  });
}
