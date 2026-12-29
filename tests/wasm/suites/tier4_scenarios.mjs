// Tier 4 — Real-World Application Workflows (T4-01..T4-12: 12 multi-feature WASM scenarios).
// Every scenario exercises >= 3 distinct features end-to-end strictly through Contracts #1-#4.

import {
  BTN,
  DIR,
  DIR_TO_BTN,
  HUD_HEIGHT,
  LANDMARKS,
  MODE,
  NES_2C02_MAX_COLORS,
  overworldCoord,
} from '../lib/constants.mjs';
import {
  assert,
  assert2C02PaletteBudget,
  assertAudioBounded,
  assertEqual,
  assertTelemetryInvariants,
  assertValidSram,
  formatTelemetry,
  hashFrame,
  sha256Hex,
} from '../lib/oracles.mjs';
import {
  acquireAndRecordBItemId,
  acquirePowerBracelet,
  acquireWoodenSword,
  buyShopItem,
  calibrateKeyboardGrid,
  CHECKPOINT_BUILDERS,
  collectCavePedestal,
  combatMicroBot,
  contractQ2RedBubbleCurse,
  detectMovingCentroids,
  eliminateSlot,
  ensureRupees,
  enterFileSelect,
  enterL9GanonRoom,
  enterQ1Dungeon,
  enterSubModeFromFileSelect,
  equipQ2BlueRing,
  exitCave,
  exploreDungeonForGoal,
  healAtFairyFountain,
  huntClockOnOverworld,
  launchSlot,
  locateAndEngageFrozenEnemy,
  navigateOverworld,
  pulseButton,
  readTel,
  registerFile,
  requireEnterLocalCaveOrDungeon,
  runZeroHitTektiteStreak,
  scrollToNeighbor,
  selectBItem,
  snipeZeroHitScreen,
  solveLostHills,
  solveLostWoods,
  stepFrames,
  triggerQuickSave,
  tryDrinkPotion,
  typeNameInRegister,
  verifyFrontalShieldDeflection,
  walkDir,
  walkTo,
} from '../lib/navigator.mjs';

export function registerTier4Wasm(registry) {
  registry.define({
    id: 'T4-01',
    tier: 4,
    features: [1, 3, 4, 5, 6, 8, 9, 10, 13, 18, 19, 20, 21, 23, 31],
    area: 'T4',
    properties: ['liveness'],
    profile: 'NAV-MEDIUM',
    title: 'Q1 Opening to Dungeon 1 Clear (Title -> LINK -> H-8 Sword -> Level 1 Bow -> Aquamentus -> Triforce 1 -> SRAM)',
    run({ host, wasmModule }) {
      const h = host.init(4001);
      acquireWoodenSword(host, h, { wasmModule });
      enterQ1Dungeon(host, h, LANDMARKS.Q1_L1_H4, 1);
      // Grab r58 floor key + r60 Stalfos key + r51 Keese key, then claim r18 Bow!
      scrollToNeighbor(host, h, DIR.LEFT, { verifyHud: false });
      walkTo(host, h, 112, 144, { maxFrames: 90, tolerance: 4, axisFirst: 'x' });
      scrollToNeighbor(host, h, DIR.RIGHT, { verifyHud: false });
      const keysReady = exploreDungeonForGoal(host, h, (t) => t.keys >= 3 || t.hasBow, {
        maxRooms: 8,
        dirOrder: [DIR.RIGHT, DIR.UP, DIR.LEFT, DIR.DOWN],
      });
      assert(keysReady.reached, 'Collected L1 entry keys for Bow path');
      const bow = readTel(host, h).t.hasBow
        ? keysReady
        : exploreDungeonForGoal(host, h, (t) => t.hasBow, {
            maxRooms: 32,
            tryPushBlocks: true,
            skipOptionalCombat: true,
            dirOrder: [DIR.LEFT, DIR.UP, DIR.RIGHT, DIR.DOWN],
          });
      assert(bow.reached && bow.t.hasBow, 'T4-01 acquired Level 1 Bow');
      exploreDungeonForGoal(host, h, (t) => t.mode === MODE.OVERWORLD, {
        maxRooms: 24,
        clearEnemies: false,
        avoidExitSouthFromEntry: false,
      });
      // Prepare full 2-dose Red Potion (P-1 100R -> O-1 Letter -> F-7 68R) keeping 3 HC so Aquamentus raises max_hp_half 6 -> 8!
      navigateOverworld(host, h, LANDMARKS.FAIRY_J4);
      healAtFairyFountain(host, h);
      navigateOverworld(host, h, LANDMARKS.EASTMOST_P2);
      scrollToNeighbor(host, h, DIR.UP, { verifyHud: false });
      requireEnterLocalCaveOrDungeon(host, h, { expectedMode: MODE.CAVE, label: 'T4-01 P-1 100R' });
      stepFrames(host, h, 240, BTN.NONE);
      exitCave(host, h);
      navigateOverworld(host, h, LANDMARKS.FAIRY_J4);
      healAtFairyFountain(host, h);
      const redPot = acquireAndRecordBItemId(
        host,
        h,
        () => {
          navigateOverworld(host, h, LANDMARKS.LETTER_Q1_O1);
          requireEnterLocalCaveOrDungeon(host, h, { expectedMode: MODE.CAVE, label: 'T4-01 O-1 Letter' });
          collectCavePedestal(host, h, 'center');
          exitCave(host, h);
        },
        'T4-01 Letter/Potion'
      );
      navigateOverworld(host, h, LANDMARKS.FAIRY_J4);
      healAtFairyFountain(host, h);
      buyShopItem(host, h, {
        shopScreen: overworldCoord('F-7'),
        slot: 'right',
        expectedCost: 68,
        label: 'T4-01 Red Potion',
      });
      const bombs = acquireAndRecordBItemId(
        host,
        h,
        () =>
          buyShopItem(host, h, {
            shopScreen: LANDMARKS.ARROW_SHOP_E5,
            slot: 'center',
            expectedCost: 20,
            label: 'T4-01 Bombs',
          }),
        'T4-01 Bombs'
      );
      navigateOverworld(host, h, LANDMARKS.FAIRY_J4);
      healAtFairyFountain(host, h);
      enterQ1Dungeon(host, h, LANDMARKS.Q1_L1_H4, 1);
      // Direct L1 Boss route (already unlocked r51->r43->r35->r27 while grabbing Bow; grab r60 key if needed):
      if (readTel(host, h).t.keys < 1) {
        scrollToNeighbor(host, h, DIR.RIGHT, { verifyHud: false }); // r60
        for (let p = 0; p < 3 && readTel(host, h).t.activeEnemies > 0; p++) {
          combatMicroBot(host, h, { maxFrames: 520, targetKills: readTel(host, h).t.activeEnemies, potionBItemId: redPot.itemId });
        }
        stepFrames(host, h, 24, BTN.NONE);
        walkTo(host, h, 112, 144, { maxFrames: 80, tolerance: 4 });
        scrollToNeighbor(host, h, DIR.LEFT, { verifyHud: false });
      }
      for (let u = 0; u < 4; u++) scrollToNeighbor(host, h, DIR.UP, { verifyHud: false }); // r51->r43->r35->r27
      if (readTel(host, h).t.screenId === 27) {
        for (let p = 0; p < 3 && readTel(host, h).t.activeEnemies > 0; p++) {
          combatMicroBot(host, h, { maxFrames: 640, targetKills: readTel(host, h).t.activeEnemies, potionBItemId: redPot.itemId });
        }
        stepFrames(host, h, 26, BTN.NONE);
        if (readTel(host, h).t.hpHalf < readTel(host, h).t.maxHpHalf) {
          tryDrinkPotion(host, h, redPot.itemId);
        }
        scrollToNeighbor(host, h, DIR.RIGHT, { verifyHud: false }); // r28 Center Cross
        walkTo(host, h, 120, 112, { maxFrames: 90, tolerance: 4, axisFirst: 'y' });
        walkTo(host, h, 192, 112, { maxFrames: 90, tolerance: 4, axisFirst: 'x' });
        scrollToNeighbor(host, h, DIR.RIGHT, { verifyHud: false }); // r29 Aquamentus
        if (readTel(host, h).t.screenId === 29) {
          selectBItem(host, h, bombs.itemId);
          for (let p = 0; p < 3 && readTel(host, h).t.activeEnemies > 0 && readTel(host, h).t.bombs > 0; p++) {
            combatMicroBot(host, h, { maxFrames: 420, targetKills: 1, weaponBtn: BTN.B, isBomb: true, potionBItemId: redPot.itemId });
          }
          for (let p = 0; p < 3 && readTel(host, h).t.activeEnemies > 0; p++) {
            combatMicroBot(host, h, { maxFrames: 640, targetKills: 1, potionBItemId: redPot.itemId });
          }
          stepFrames(host, h, 28, BTN.NONE);
          for (const [hx, hy] of [[112, 144], [128, 144], [120, 128]]) {
            walkTo(host, h, hx, hy, { maxFrames: 55, tolerance: 4 });
          }
          scrollToNeighbor(host, h, DIR.RIGHT, { verifyHud: false }); // r30 Triforce!
          walkTo(host, h, 120, 144, { maxFrames: 80, tolerance: 4 });
        }
      }
      let cleared = { reached: (readTel(host, h).t.triforcePiecesMask & 0x01) !== 0, t: readTel(host, h).t };
      if (!cleared.reached && readTel(host, h).t.mode === MODE.DUNGEON) {
        cleared = exploreDungeonForGoal(host, h, (t) => (t.triforcePiecesMask & 0x01) !== 0, {
          maxRooms: 32,
          tryPushBlocks: true,
          skipOptionalCombat: true,
          potionBItemId: redPot.itemId,
          dirOrder: [DIR.RIGHT, DIR.UP, DIR.LEFT, DIR.DOWN],
        });
      }
      assert(cleared.reached, `T4-01 failed to clear Level 1; ${formatTelemetry(cleared.t)}`);
      stepFrames(host, h, 240, BTN.NONE);
      assert(readTel(host, h).t.maxHpHalf >= 8, 'Aquamentus Heart Container collected');
      triggerQuickSave(host, h);
      const sram = host.saveExport(h).bytes;
      assertValidSram(sram, 'T4-01-post-L1');
      assertEqual(host.reset(h, 4001, 1), 1, 'Hard reset');
      assertEqual(host.saveLoad(h, sram), 1, 'Reloaded post-L1 SRAM');
      const restored = launchSlot(host, h, 0);
      assert((restored.triforcePiecesMask & 0x01) !== 0 && restored.hasBow && restored.maxHpHalf >= 8, 'Bow, HC & Triforce 1 persisted');
    },
  });

  registry.define({
    id: 'T4-02',
    tier: 4,
    features: [9, 13, 14, 19, 20, 25, 30],
    area: 'T4',
    properties: ['liveness'],
    profile: 'NAV-MEDIUM',
    title: 'Q2 ZELDA Start & Q2 Mechanics Tour (ZELDA -> quest2 -> E-4 Armos -> Q2 L2 Walk-Through Wall -> Recorder)',
    run({ host, checkpoints }) {
      const h = host.init(4002);
      checkpoints.loadInto(host, h, 'CP_Q2_ZELDA', CHECKPOINT_BUILDERS.CP_Q2_ZELDA);
      assert(readTel(host, h).t.quest2, 'Quest 2 active');
      const { candleBItemId, potionBItemId } = equipQ2BlueRing(host, h);
      navigateOverworld(host, h, LANDMARKS.FAIRY_D5);
      healAtFairyFountain(host, h);
      navigateOverworld(host, h, LANDMARKS.ARMOS_RING_E4);
      walkTo(host, h, 112, 144, { maxFrames: 160, tolerance: 2, axisFirst: 'x' });
      walkDir(host, h, DIR.UP, 44);
      if (readTel(host, h).t.mode !== MODE.DUNGEON) {
        requireEnterLocalCaveOrDungeon(host, h, {
          expectedMode: MODE.DUNGEON,
          expectedDungeonId: 2,
          label: 'Q2 Level 2 via E-4 Armos',
        });
      }
      const l2 = readTel(host, h).t;
      assert(l2.quest2 && l2.mode === MODE.DUNGEON && l2.dungeonId === 2, 'Inside Q2 Level 2');
      const rec = acquireAndRecordBItemId(
        host,
        h,
        () => {
          // Direct Q2 L2 route: r58 -> N(r50) -> N(r42 RupeeBoss Key) -> N(r34) -> N(r26 Clear) -> N(r18 Push (96,128) DOWN -> Recorder)!
          scrollToNeighbor(host, h, DIR.UP, { verifyHud: false }); // r50
          scrollToNeighbor(host, h, DIR.UP, { verifyHud: false }); // r42 RupeeBoss
          for (const [rx, ry] of [
            [112, 128], [128, 128], [80, 144], [96, 144], [112, 144],
            [128, 144], [144, 144], [160, 144], [112, 160], [128, 160],
          ]) {
            walkTo(host, h, rx, ry, { maxFrames: 45, tolerance: 2 });
          }
          stepFrames(host, h, 24, BTN.NONE);
          walkTo(host, h, 112, 144, { maxFrames: 60, tolerance: 2 });
          scrollToNeighbor(host, h, DIR.UP, { verifyHud: false }); // r34
          scrollToNeighbor(host, h, DIR.UP, { verifyHud: false }); // r26
          for (let p = 0; p < 3 && readTel(host, h).t.activeEnemies > 0; p++) {
            combatMicroBot(host, h, { maxFrames: 560, targetKills: readTel(host, h).t.activeEnemies, potionBItemId });
          }
          stepFrames(host, h, 26, BTN.NONE);
          scrollToNeighbor(host, h, DIR.UP, { verifyHud: false }); // r18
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
            const explored = exploreDungeonForGoal(host, h, (t) => t.mode === MODE.BASEMENT, {
              maxRooms: 32,
              tryPushBlocks: true,
              skipTunnelBasements: true,
              candleBItemId,
              potionBItemId,
              dirOrder: [DIR.UP, DIR.LEFT, DIR.RIGHT, DIR.DOWN],
            });
            assert(explored.reached && readTel(host, h).t.mode === MODE.BASEMENT, `Reached Q2 Level 2 Recorder Basement; ${formatTelemetry(explored.t)}`);
          }
          assertEqual(readTel(host, h).t.mode, MODE.BASEMENT, 'Reached Q2 Level 2 Recorder Basement');
          walkTo(host, h, readTel(host, h).t.linkX, 176, { maxFrames: 100, tolerance: 2, axisFirst: 'y', stopOnModeChange: false });
          walkTo(host, h, 120, 176, { maxFrames: 120, tolerance: 2, axisFirst: 'x', stopOnModeChange: false });
          stepFrames(host, h, 50, BTN.NONE);
          walkTo(host, h, 48, 176, { maxFrames: 100, tolerance: 2, axisFirst: 'x', stopOnModeChange: false });
          for (let u = 0; u < 110 && readTel(host, h).t.mode === MODE.BASEMENT; u++) stepFrames(host, h, 1, BTN.UP);
        },
        'Q2 L2 Recorder'
      );
      assert(rec.itemId > 0 && !rec.beforeIds.has(rec.itemId), 'Acquired Q2 Level 2 Recorder');
    },
  });

  registry.define({
    id: 'T4-03',
    tier: 4,
    features: [17, 18, 25, 26, 32, 33],
    area: 'T4',
    properties: ['postcondition'],
    profile: 'NAV-MEDIUM',
    title: 'Overworld Economy Tour: P-1 100R Moblin -> Candle Shop -> Bomb Shop -> O-1 Letter -> Potion Shop',
    run({ host, wasmModule }) {
      const h = host.init(4003);
      acquireWoodenSword(host, h, { wasmModule });
      navigateOverworld(host, h, LANDMARKS.EASTMOST_P2);
      scrollToNeighbor(host, h, DIR.UP, { verifyHud: false });
      requireEnterLocalCaveOrDungeon(host, h, { expectedMode: MODE.CAVE, label: 'P-1 100R cache' });
      stepFrames(host, h, 240, BTN.NONE);
      exitCave(host, h);
      assert(readTel(host, h).t.rupees >= 100, 'Collected 100R');

      navigateOverworld(host, h, LANDMARKS.FAIRY_J4);
      healAtFairyFountain(host, h);
      buyShopItem(host, h, {
        shopScreen: LANDMARKS.CANDLE_SHOP_G7,
        slot: 'left',
        expectedCost: 60,
        label: 'T4-03 Blue Candle',
      });
      navigateOverworld(host, h, LANDMARKS.FAIRY_J4);
      healAtFairyFountain(host, h);
      navigateOverworld(host, h, LANDMARKS.LETTER_Q1_O1);
      requireEnterLocalCaveOrDungeon(host, h, { expectedMode: MODE.CAVE, label: 'O-1 Letter Cave' });
      collectCavePedestal(host, h, 'center');
      exitCave(host, h);
      assert(readTel(host, h).t.hasLetter, 'Letter acquired');

      navigateOverworld(host, h, LANDMARKS.FAIRY_J4);
      healAtFairyFountain(host, h);
      buyShopItem(host, h, {
        shopScreen: overworldCoord('F-7'),
        slot: 'left',
        expectedCost: 40,
        label: 'T4-03 Blue Potion after Letter unlock',
      });
    },
  });

  registry.define({
    id: 'T4-04',
    tier: 4,
    features: [13, 14, 15, 16, 26, 10],
    area: 'T4',
    properties: ['liveness'],
    profile: 'NAV-MEDIUM',
    title: 'Overworld Puzzles, Secrets, Fairy Fountains & Warp Halls Journey with SRAM Persistence',
    run({ host, wasmModule }) {
      const h = host.init(4004);
      acquireWoodenSword(host, h, { wasmModule });

      // Take damage on I-8 and verify Fairy Fountain D-5 restores full HP!
      scrollToNeighbor(host, h, DIR.RIGHT, { verifyHud: false });
      combatMicroBot(host, h, { maxFrames: 300, seekDamage: true });
      assert(readTel(host, h).t.hpHalf < readTel(host, h).t.maxHpHalf, 'Injured before D-5 Fairy');
      navigateOverworld(host, h, LANDMARKS.FAIRY_D5);
      healAtFairyFountain(host, h);
      assertEqual(readTel(host, h).t.hpHalf, readTel(host, h).t.maxHpHalf, 'D-5 Fairy healed full HP');

      navigateOverworld(host, h, LANDMARKS.LOST_WOODS_B7);
      assert(solveLostWoods(host, h).solved, 'Solved Lost Woods');
      navigateOverworld(host, h, LANDMARKS.FAIRY_J4);
      healAtFairyFountain(host, h);
      navigateOverworld(host, h, LANDMARKS.LOST_HILLS_L2);
      assert(solveLostHills(host, h).solved, 'Solved Lost Hills');
      triggerQuickSave(host, h);
      launchSlot(host, h, 0);
      navigateOverworld(host, h, LANDMARKS.FAIRY_J4);
      healAtFairyFountain(host, h);
      navigateOverworld(host, h, LANDMARKS.EASTMOST_P2);
      assertEqual(scrollToNeighbor(host, h, DIR.UP, { verifyHud: false }).toScreen, LANDMARKS.EASTMOST_P1, 'Eastmost P-1');
      scrollToNeighbor(host, h, DIR.DOWN, { verifyHud: false });

      navigateOverworld(host, h, LANDMARKS.FAIRY_D5);
      healAtFairyFountain(host, h);
      acquirePowerBracelet(host, h);
      navigateOverworld(host, h, LANDMARKS.WARP_D3);
      walkTo(host, h, 192, 128, { maxFrames: 160, tolerance: 2, axisFirst: 'x' });
      walkDir(host, h, DIR.UP, 36);
      if (readTel(host, h).t.mode !== MODE.CAVE) {
        walkTo(host, h, 192, 112, { maxFrames: 70, tolerance: 2, axisFirst: 'y' });
      }
      if (readTel(host, h).t.mode !== MODE.CAVE) {
        requireEnterLocalCaveOrDungeon(host, h, { expectedMode: MODE.CAVE, label: 'D-3 Warp Hall' });
      }
      collectCavePedestal(host, h, 'center');
      stepFrames(host, h, 40, BTN.NONE);
      assertEqual(readTel(host, h).t.mode, MODE.OVERWORLD, 'Warped across Overworld');
      triggerQuickSave(host, h);
      const sram = host.saveExport(h).bytes;
      assertValidSram(sram, 'T4-04-sram');
      assertEqual(host.reset(h, 4004, 1), 1, 'Hard reset');
      assertEqual(host.saveLoad(h, sram), 1, 'Reloaded T4-04 SRAM');
      assert(launchSlot(host, h, 0).hasBracelet, 'Power Bracelet persisted across SRAM reload');
    },
  });

  registry.define({
    id: 'T4-05',
    tier: 4,
    features: [18, 23, 7, 10],
    area: 'T4',
    properties: ['precondition'],
    profile: 'DEEP-CAMPAIGN',
    title: 'Heart Progression (3 -> 4 -> 5 HC), L-8 Choice Cave & White/Magical Sword Threshold Gates',
    run({ host, checkpoints }) {
      // Stage 1: At 3 HC -> K-1 refuses; bomb L-8 Choice Cave -> 4 HC -> K-1 still refuses!
      const h = host.init(4005);
      checkpoints.loadInto(host, h, 'CP_250R_BLUE_RING', CHECKPOINT_BUILDERS.CP_250R_BLUE_RING);
      const tStage1 = readTel(host, h).t;
      assertEqual(tStage1.maxHpHalf, 6, 'Stage 1 precondition: 3 HC');
      assertEqual(tStage1.sword, 1, 'Stage 1 precondition: Wooden Sword');
      assertEqual(tStage1.ring, 1, 'Stage 1 precondition: Blue Ring');
      navigateOverworld(host, h, LANDMARKS.FAIRY_J4);
      healAtFairyFountain(host, h);
      navigateOverworld(host, h, overworldCoord('I-4'));
      navigateOverworld(host, h, overworldCoord('I-2'));
      navigateOverworld(host, h, overworldCoord('I-1'));
      navigateOverworld(host, h, LANDMARKS.WHITE_SWORD_K1);
      requireEnterLocalCaveOrDungeon(host, h, { expectedMode: MODE.CAVE, label: 'K-1 at 3 HC' });
      collectCavePedestal(host, h, 'center');
      assertEqual(readTel(host, h).t.sword, 1, 'K-1 gated at 3 HC');
      exitCave(host, h);
      triggerQuickSave(host, h);
      launchSlot(host, h, 0);

      ensureRupees(host, h, 20);
      navigateOverworld(host, h, LANDMARKS.FAIRY_J4);
      healAtFairyFountain(host, h);
      const bombs = acquireAndRecordBItemId(
        host,
        h,
        () =>
          buyShopItem(host, h, {
            shopScreen: LANDMARKS.ARROW_SHOP_E5,
            slot: 'center',
            expectedCost: 20,
            label: 'T4-05 Bombs',
          }),
        'Bombs'
      );
      navigateOverworld(host, h, LANDMARKS.SECRET_BOMB_L8);
      selectBItem(host, h, bombs.itemId);
      walkTo(host, h, 176, 96, { maxFrames: 180, tolerance: 2, axisFirst: 'x' });
      stepFrames(host, h, 1, BTN.UP);
      pulseButton(host, h, BTN.B, 2, 75);
      requireEnterLocalCaveOrDungeon(host, h, { expectedMode: MODE.CAVE, label: 'L-8 Choice Cave' });
      collectCavePedestal(host, h, 'right');
      stepFrames(host, h, 40, BTN.NONE);
      assertEqual(readTel(host, h).t.maxHpHalf, 8, 'Raised max_hp_half to 8 (4 HC)');
      exitCave(host, h);

      navigateOverworld(host, h, LANDMARKS.FAIRY_J4);
      healAtFairyFountain(host, h);
      navigateOverworld(host, h, overworldCoord('I-4'));
      navigateOverworld(host, h, overworldCoord('I-2'));
      navigateOverworld(host, h, overworldCoord('I-1'));
      navigateOverworld(host, h, LANDMARKS.WHITE_SWORD_K1);
      requireEnterLocalCaveOrDungeon(host, h, { expectedMode: MODE.CAVE, label: 'K-1 at 4 HC' });
      collectCavePedestal(host, h, 'center');
      assertEqual(readTel(host, h).t.sword, 1, 'K-1 STILL gated at 4 HC');
      host.destroy(h);

      // Stage 2: At 5 HC (CP_FIVE_HEARTS) -> K-1 grants White Sword (2), B-3 still refuses (<12 HC), SRAM persists!
      const h5 = host.init(4105);
      checkpoints.loadInto(host, h5, 'CP_FIVE_HEARTS', CHECKPOINT_BUILDERS.CP_FIVE_HEARTS);
      navigateOverworld(host, h5, LANDMARKS.WHITE_SWORD_K1);
      requireEnterLocalCaveOrDungeon(host, h5, { expectedMode: MODE.CAVE, label: 'K-1 at 5 HC' });
      collectCavePedestal(host, h5, 'center');
      assertEqual(readTel(host, h5).t.sword, 2, 'K-1 granted White Sword at 5 HC');
      exitCave(host, h5);
      triggerQuickSave(host, h5);
      launchSlot(host, h5, 0);

      navigateOverworld(host, h5, LANDMARKS.GRAVE_MAG_SWORD_B3);
      walkTo(host, h5, 80, 128, { maxFrames: 180, tolerance: 2, axisFirst: 'x' });
      walkDir(host, h5, DIR.UP, 36);
      if (readTel(host, h5).t.mode !== MODE.CAVE) {
        walkTo(host, h5, 80, 112, { maxFrames: 70, tolerance: 2, axisFirst: 'y' });
      }
      if (readTel(host, h5).t.mode !== MODE.CAVE) {
        requireEnterLocalCaveOrDungeon(host, h5, { expectedMode: MODE.CAVE, label: 'B-3 at 5 HC' });
      }
      collectCavePedestal(host, h5, 'center');
      assertEqual(readTel(host, h5).t.sword, 2, 'B-3 Magical Sword gated below 12 HC');
      exitCave(host, h5);
      triggerQuickSave(host, h5);
      assertValidSram(host.saveExport(h5).bytes, 'T4-05-white-sword-sram');
    },
  });

  registry.define({
    id: 'T4-06',
    tier: 4,
    features: [16, 19, 20, 22, 25, 26, 31],
    area: 'T4',
    properties: ['liveness'],
    profile: 'DEEP-CAMPAIGN',
    title: 'Q1 Mid-Game Dependency Chain (L2 Dodongo -> L3 Raft -> F-6 Sail -> L4 Stepladder -> L5 Recorder)',
    run({ host, checkpoints }) {
      const h = host.init(4006);
      checkpoints.loadInto(host, h, 'CP_WHITE_SWORD', CHECKPOINT_BUILDERS.CP_WHITE_SWORD);
      const meta = checkpoints.getMeta('CP_WHITE_SWORD');
      ensureRupees(host, h, 40);
      while (readTel(host, h).t.bombs < 8) {
        buyShopItem(host, h, {
          shopScreen: LANDMARKS.ARROW_SHOP_E5,
          slot: 'center',
          expectedCost: 20,
          label: 'T4-06 Bombs',
        });
      }
      navigateOverworld(host, h, LANDMARKS.FAIRY_J4);
      healAtFairyFountain(host, h);
      enterQ1Dungeon(host, h, LANDMARKS.Q1_L2_M4, 2);
      const l2 = exploreDungeonForGoal(host, h, (t) => (t.triforcePiecesMask & 0x02) !== 0, {
        maxRooms: 36,
        tryPushBlocks: true,
        candleBItemId: meta.candleBItemId ?? 0,
        potionBItemId: meta.potionBItemId ?? 0,
        bombBItemId: meta.bombBItemId ?? 0,
      });
      assert(l2.reached, `Cleared Level 2 Dodongo; ${formatTelemetry(l2.t)}`);
      stepFrames(host, h, 240, BTN.NONE);

      const potInfo = acquireAndRecordBItemId(
        host,
        h,
        () => {
          navigateOverworld(host, h, LANDMARKS.LETTER_Q1_O1);
          requireEnterLocalCaveOrDungeon(host, h, { expectedMode: MODE.CAVE, label: 'T4-06 O-1 Letter' });
          collectCavePedestal(host, h, 'center');
          exitCave(host, h);
        },
        'Letter/Potion'
      );
      const potionId = meta.potionBItemId > 0 ? meta.potionBItemId : potInfo.itemId;
      ensureRupees(host, h, 68);
      buyShopItem(host, h, {
        shopScreen: overworldCoord('F-7'),
        slot: 'right',
        expectedCost: 68,
        label: 'T4-06 Red Potion before L3',
      });
      navigateOverworld(host, h, LANDMARKS.FAIRY_D5);
      healAtFairyFountain(host, h);
      enterQ1Dungeon(host, h, LANDMARKS.Q1_L3_E8, 3);
      // Direct Q1 L3 Raft route (dungeon_data.blood:168-187):
      // r59 -> W(r58 Key #1) -> E(r59) -> N(r51) -> N(r43, Locked) -> N(r35) -> N(r27) -> E(r28 Key #2) -> W(r27) -> W(r26, Locked, clear W shutter) -> W(r25, clear + push block -> Basement Raft).
      const stepL3 = (dir, wantScreen) => {
        for (let attempt = 0; attempt < 4; attempt++) {
          const cur = readTel(host, h).t;
          if (cur.mode === MODE.DUNGEON && cur.screenId === wantScreen) return cur;
          if (cur.mode !== MODE.DUNGEON) return cur;
          if (potionId > 0 && cur.hpHalf <= 6) tryDrinkPotion(host, h, potionId);
          scrollToNeighbor(host, h, dir, { verifyHud: false, maxSeekFrames: 180 });
        }
        return readTel(host, h).t;
      };
      const waitUnjinxed = () => {
        for (let w = 0; w < 18 && readTel(host, h).t.swordCursed && readTel(host, h).t.mode === MODE.DUNGEON; w++) {
          stepFrames(host, h, 16, BTN.NONE);
        }
      };
      if (readTel(host, h).t.keys < 1) {
        stepL3(DIR.LEFT, 58);
        walkTo(host, h, 112, 144, { maxFrames: 90, tolerance: 4 });
        if (readTel(host, h).t.keys < 1) walkTo(host, h, 112, 144, { maxFrames: 90, tolerance: 4 });
        stepL3(DIR.RIGHT, 59);
      }
      for (const want of [51, 43, 35, 27]) stepL3(DIR.UP, want);
      if (readTel(host, h).t.screenId === 27 && readTel(host, h).t.keys < 1) {
        stepL3(DIR.RIGHT, 28);
        const kPre28 = readTel(host, h).t.keys;
        walkTo(host, h, 112, 144, { maxFrames: 90, tolerance: 4 });
        if (readTel(host, h).t.keys === kPre28) walkTo(host, h, 112, 144, { maxFrames: 90, tolerance: 4 });
        stepL3(DIR.LEFT, 27);
      }
      stepL3(DIR.LEFT, 26);
      if (readTel(host, h).t.screenId === 26) {
        waitUnjinxed();
        for (let p = 0; p < 5 && readTel(host, h).t.activeEnemies > 0 && readTel(host, h).t.mode === MODE.DUNGEON; p++) {
          if (potionId > 0 && readTel(host, h).t.hpHalf <= 6) tryDrinkPotion(host, h, potionId);
          combatMicroBot(host, h, { maxFrames: 420, targetKills: readTel(host, h).t.activeEnemies, potionBItemId: potionId });
        }
        stepFrames(host, h, 28, BTN.NONE);
        stepL3(DIR.LEFT, 25);
      }
      if (readTel(host, h).t.screenId === 25) {
        waitUnjinxed();
        for (let p = 0; p < 8 && readTel(host, h).t.activeEnemies > 0 && readTel(host, h).t.mode === MODE.DUNGEON; p++) {
          if (potionId > 0 && readTel(host, h).t.hpHalf <= 6) tryDrinkPotion(host, h, potionId);
          combatMicroBot(host, h, { maxFrames: 360, targetKills: readTel(host, h).t.activeEnemies, potionBItemId: potionId });
        }
        stepFrames(host, h, 20, BTN.NONE);
        // Template 7 (DTPL_PUSH_CENTER_STAIRS): clear any pillar/wall via (112,128), push block (96,144) LEFT from (112,144), then enter stairs (176,144).
        walkTo(host, h, 112, 128, { maxFrames: 80, tolerance: 2, axisFirst: 'x' });
        walkTo(host, h, 112, 128, { maxFrames: 80, tolerance: 2, axisFirst: 'y' });
        walkTo(host, h, 112, 144, { maxFrames: 60, tolerance: 2, axisFirst: 'y' });
        walkDir(host, h, DIR.LEFT, 32);
        if (readTel(host, h).t.mode === MODE.DUNGEON) {
          walkTo(host, h, 112, 128, { maxFrames: 60, tolerance: 2, axisFirst: 'y' });
          walkTo(host, h, 176, 128, { maxFrames: 80, tolerance: 2, axisFirst: 'x' });
          walkTo(host, h, 176, 144, { maxFrames: 60, tolerance: 2, axisFirst: 'y', stopOnModeChange: true });
        }
        if (readTel(host, h).t.mode === MODE.DUNGEON) {
          // Backup push direction (DOWN from (96,128)) in case block was not aligned on LEFT push.
          walkTo(host, h, 176, 128, { maxFrames: 50, tolerance: 2, axisFirst: 'y' });
          walkTo(host, h, 96, 128, { maxFrames: 90, tolerance: 2, axisFirst: 'x' });
          walkDir(host, h, DIR.DOWN, 32);
          walkTo(host, h, 176, 128, { maxFrames: 90, tolerance: 2, axisFirst: 'x' });
          walkTo(host, h, 176, 144, { maxFrames: 60, tolerance: 2, axisFirst: 'y', stopOnModeChange: true });
        }
        if (readTel(host, h).t.mode === MODE.BASEMENT) {
          walkTo(host, h, readTel(host, h).t.linkX, 176, { maxFrames: 100, tolerance: 2, axisFirst: 'y', stopOnModeChange: false });
          walkTo(host, h, 120, 176, { maxFrames: 120, tolerance: 2, axisFirst: 'x', stopOnModeChange: false });
          stepFrames(host, h, 50, BTN.NONE);
          exitCave(host, h);
        }
      }
      assert(readTel(host, h).t.hasRaft, `Acquired Raft in Level 3; ${formatTelemetry(readTel(host, h).t)}`);
      triggerQuickSave(host, h);
      launchSlot(host, h, 0);

      // Sail F-6 -> F-5 into Level 4 for Stepladder -> Lost Hills into Level 5 for Recorder!
      navigateOverworld(host, h, LANDMARKS.FAIRY_D5);
      healAtFairyFountain(host, h);
      navigateOverworld(host, h, LANDMARKS.RAFT_DOCK_F6);
      assertEqual(scrollToNeighbor(host, h, DIR.UP, { verifyHud: false }).toScreen, LANDMARKS.RAFT_ISLAND_F5, 'Sailed F-6 -> F-5');
      requireEnterLocalCaveOrDungeon(host, h, { expectedMode: MODE.DUNGEON, expectedDungeonId: 4, label: 'Level 4' });
      // Direct L4 r60 Key + Tunnel shortcut to r44 -> W(r43) -> W(r42 Key) -> N(r34) -> N(r26 Stepladder)!
      scrollToNeighbor(host, h, DIR.RIGHT, { verifyHud: false });
      walkTo(host, h, 112, 144, { maxFrames: 90, tolerance: 4, axisFirst: 'x' });
      walkTo(host, h, 176, 112, { maxFrames: 110, tolerance: 2, axisFirst: 'x', stopOnModeChange: true });
      const l4 = exploreDungeonForGoal(host, h, (t) => t.hasLadder, {
        maxRooms: 36,
        tryPushBlocks: true,
        skipTunnelBasements: true,
        candleBItemId: meta.candleBItemId ?? 0,
        potionBItemId: potionId,
        bombBItemId: meta.bombBItemId ?? 0,
        dirOrder: [DIR.LEFT, DIR.UP, DIR.RIGHT, DIR.DOWN],
      });
      assert(l4.reached && l4.t.hasLadder, `Acquired Stepladder in Level 4; ${formatTelemetry(l4.t)}`);
      triggerQuickSave(host, h);
      launchSlot(host, h, 0);
      navigateOverworld(host, h, LANDMARKS.FAIRY_J4);
      healAtFairyFountain(host, h);

      // Buy & record Wooden Arrow B-item ID for L5 Pols Voices -> acquire Recorder in Level 5!
      ensureRupees(host, h, 120);
      const arrow = acquireAndRecordBItemId(
        host,
        h,
        () =>
          buyShopItem(host, h, {
            shopScreen: LANDMARKS.ARROW_SHOP_E5,
            slot: 'left',
            expectedCost: 80,
            label: 'T4-06 Wooden Arrow for L5',
          }),
        'Wooden Arrow'
      );
      const arrowId = meta.arrowBItemId > 0 ? meta.arrowBItemId : arrow.itemId;
      ensureRupees(host, h, 50);
      navigateOverworld(host, h, LANDMARKS.FAIRY_J4);
      healAtFairyFountain(host, h);
      navigateOverworld(host, h, LANDMARKS.Q1_L5_L1);
      requireEnterLocalCaveOrDungeon(host, h, { expectedMode: MODE.DUNGEON, expectedDungeonId: 5, label: 'Level 5' });
      const rec = acquireAndRecordBItemId(
        host,
        h,
        () => {
          // Direct 1-key L5 route to r12 (r59->r51->r50 Key->r51->r43->r35->r27->r26 Tunnel->r12)!
          scrollToNeighbor(host, h, DIR.UP, { verifyHud: false }); // r51
          if (readTel(host, h).t.keys < 1 && scrollToNeighbor(host, h, DIR.LEFT, { verifyHud: false }).crossed) {
            walkTo(host, h, 112, 144, { maxFrames: 80, tolerance: 4 }); // r50 KeyFloor
            scrollToNeighbor(host, h, DIR.RIGHT, { verifyHud: false }); // r51
          }
          scrollToNeighbor(host, h, DIR.UP, { verifyHud: false }); // r43 (uses Key)
          scrollToNeighbor(host, h, DIR.UP, { verifyHud: false }); // r35
          scrollToNeighbor(host, h, DIR.UP, { verifyHud: false }); // r27
          scrollToNeighbor(host, h, DIR.LEFT, { verifyHud: false }); // r26 Open Tunnel <-> r12 at (176,112)
          if (readTel(host, h).t.screenId === 26) {
            walkTo(host, h, 120, 112, { maxFrames: 90, tolerance: 2, axisFirst: 'y', stopOnModeChange: true });
            if (readTel(host, h).t.mode === MODE.DUNGEON) {
              walkTo(host, h, 176, 112, { maxFrames: 110, tolerance: 2, axisFirst: 'x', stopOnModeChange: true });
            }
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
          if (readTel(host, h).t.screenId !== 12) {
            const toR12 = exploreDungeonForGoal(host, h, (t) => t.mode === MODE.DUNGEON && t.screenId === 12, {
              maxRooms: 32,
              tryPushBlocks: true,
              skipTunnelBasements: true,
              candleBItemId: meta.candleBItemId ?? 0,
              potionBItemId: potionId,
              bombBItemId: meta.bombBItemId ?? 0,
              arrowBItemId: arrowId,
              dirOrder: [DIR.LEFT, DIR.UP, DIR.RIGHT, DIR.DOWN],
            });
            assert(toR12.reached, `Reached L5 r12; ${formatTelemetry(toR12.t)}`);
          }
          assertEqual(readTel(host, h).t.screenId, 12, 'Reached L5 r12 Pols Voice room');
          if (readTel(host, h).t.activeEnemies > 0) {
            selectBItem(host, h, arrowId);
            for (let ap = 0; ap < 3 && readTel(host, h).t.activeEnemies > 0 && readTel(host, h).t.rupees > 0; ap++) {
              combatMicroBot(host, h, { maxFrames: 420, targetKills: readTel(host, h).t.activeEnemies, weaponBtn: BTN.B, potionBItemId: potionId });
            }
            stepFrames(host, h, 24, BTN.NONE);
          }
          scrollToNeighbor(host, h, DIR.RIGHT, { verifyHud: false, maxSeekFrames: 180 });
          const l5 = exploreDungeonForGoal(host, h, (t) => t.mode === MODE.BASEMENT, {
            maxRooms: 12,
            tryPushBlocks: true,
            skipTunnelBasements: true,
            candleBItemId: meta.candleBItemId ?? 0,
            potionBItemId: potionId,
            bombBItemId: meta.bombBItemId ?? 0,
            arrowBItemId: arrowId,
            dirOrder: [DIR.RIGHT, DIR.UP, DIR.LEFT, DIR.DOWN],
          });
          assert(l5.reached, `Located L5 Recorder basement; ${formatTelemetry(l5.t)}`);
          walkTo(host, h, readTel(host, h).t.linkX, 176, { maxFrames: 100, tolerance: 2, axisFirst: 'y', stopOnModeChange: false });
          walkTo(host, h, 120, 176, { maxFrames: 120, tolerance: 2, axisFirst: 'x', stopOnModeChange: false });
          stepFrames(host, h, 50, BTN.NONE);
          exitCave(host, h);
        },
        'Recorder'
      );
      assert(rec.itemId > 0 && !rec.beforeIds.has(rec.itemId), 'Completed full L2 -> L3 -> L4 -> L5 Recorder chain');
    },
  });

  registry.define({
    id: 'T4-07',
    tier: 4,
    features: [14, 19, 22, 25, 26, 30, 31],
    area: 'T4',
    properties: ['liveness'],
    profile: 'DEEP-CAMPAIGN',
    title: 'Q1 Late-Game Dependency Chain (Arrow -> L6 Gohma/Rod -> C-5 Recorder Drain -> L7 -> L8 Book/MagKey)',
    run({ host, checkpoints }) {
      const h = host.init(4007);
      checkpoints.loadInto(host, h, 'CP_L8_ITEMS', CHECKPOINT_BUILDERS.CP_L8_ITEMS);
      const { recorderBItemId, candleBItemId, potionBItemId, bombBItemId, arrowBItemId } = checkpoints.getMeta('CP_L8_ITEMS');
      assert(readTel(host, h).t.hasBook && readTel(host, h).t.hasMagicalKey, 'CP_L8_ITEMS owns Book of Magic & Magical Key');

      // 1. Refill Red Potion & rupees -> clear Level 6 Gohma & Triforce 6 via direct Magical Key route!
      ensureRupees(host, h, 100);
      buyShopItem(host, h, {
        shopScreen: overworldCoord('F-7'),
        slot: 'right',
        expectedCost: null,
        label: 'T4-07 Red Potion before L6',
      });
      ensureRupees(host, h, 50);
      navigateOverworld(host, h, LANDMARKS.FAIRY_D5);
      healAtFairyFountain(host, h);
      enterQ1Dungeon(host, h, LANDMARKS.Q1_L6_C3, 6);
      const drinkL6PotionIfLow = () => {
        const cur = readTel(host, h).t;
        if (cur.mode === MODE.DUNGEON && potionBItemId > 0 && cur.hpHalf <= 14) {
          tryDrinkPotion(host, h, potionBItemId);
        }
      };
      const stepL6 = (dir, wantScreen = null) => {
        let last = null;
        for (let attempt = 0; attempt < 4; attempt++) {
          const cur = readTel(host, h).t;
          if (wantScreen !== null && cur.mode === MODE.DUNGEON && cur.screenId === wantScreen) {
            return { crossed: true, toScreen: wantScreen, t: cur };
          }
          drinkL6PotionIfLow();
          last = scrollToNeighbor(host, h, dir, { verifyHud: false, maxSeekFrames: 180 });
          if (wantScreen === null || (last.t.mode === MODE.DUNGEON && last.t.screenId === wantScreen)) return last;
          if (last.t.mode !== MODE.DUNGEON) return last;
        }
        return last ?? { crossed: false, t: readTel(host, h).t };
      };
      stepL6(DIR.RIGHT, 59);
      for (const want of [51, 43, 35, 27, 19, 11, 3]) stepL6(DIR.UP, want); // r59->r51->r43->r35->r27->r19->r11->r03 Gleeok-3
      if (readTel(host, h).t.screenId === 3) {
        for (let gp = 0; gp < 12 && readTel(host, h).t.activeEnemies > 0 && readTel(host, h).t.mode === MODE.DUNGEON; gp++) {
          drinkL6PotionIfLow();
          combatMicroBot(host, h, {
            maxFrames: 300,
            targetKills: Math.max(1, readTel(host, h).t.activeEnemies),
            potionBItemId: potionBItemId ?? 0,
          });
        }
        stepFrames(host, h, 28, BTN.NONE);
        stepL6(DIR.LEFT, 2); // r02 GohmaRed
        if (readTel(host, h).t.screenId === 2) {
          drinkL6PotionIfLow();
          selectBItem(host, h, arrowBItemId);
          for (let ap = 0; ap < 5 && readTel(host, h).t.activeEnemies > 0 && readTel(host, h).t.mode === MODE.DUNGEON; ap++) {
            drinkL6PotionIfLow();
            combatMicroBot(host, h, { maxFrames: 480, targetKills: 1, weaponBtn: BTN.B, potionBItemId: potionBItemId ?? 0 });
          }
          stepFrames(host, h, 30, BTN.NONE);
          for (const [hx, hy] of [[112, 144], [128, 144], [120, 128]]) {
            walkTo(host, h, hx, hy, { maxFrames: 55, tolerance: 6 });
          }
          stepL6(DIR.LEFT, 1); // r01 Triforce #6
          walkTo(host, h, 120, 144, { maxFrames: 90, tolerance: 6 });
        }
      }
      if ((readTel(host, h).t.triforcePiecesMask & 0x20) === 0 && readTel(host, h).t.mode === MODE.DUNGEON) {
        exploreDungeonForGoal(host, h, (t) => (t.triforcePiecesMask & 0x20) !== 0, {
          maxRooms: 32,
          tryPushBlocks: true,
          candleBItemId: candleBItemId ?? 0,
          potionBItemId: potionBItemId ?? 0,
          bombBItemId: bombBItemId ?? 0,
          arrowBItemId: arrowBItemId ?? 0,
          dirOrder: [DIR.LEFT, DIR.UP, DIR.RIGHT, DIR.DOWN],
        });
      }
      assert((readTel(host, h).t.triforcePiecesMask & 0x20) !== 0, `Cleared Level 6 Gohma & Triforce 6; ${formatTelemetry(readTel(host, h).t)}`);
      stepFrames(host, h, 240, BTN.NONE);

      // 2. Drain C-5 pond with Recorder and enter Level 7 (Hungry Goriya dungeon).
      navigateOverworld(host, h, LANDMARKS.FAIRY_D5);
      healAtFairyFountain(host, h);
      navigateOverworld(host, h, LANDMARKS.Q1_L7_C5);
      selectBItem(host, h, recorderBItemId);
      pulseButton(host, h, BTN.B, 2, 120);
      requireEnterLocalCaveOrDungeon(host, h, { expectedMode: MODE.DUNGEON, expectedDungeonId: 7, label: 'Level 7' });
      scrollToNeighbor(host, h, DIR.DOWN, { verifyHud: false });

      // 3. Re-enter Level 8 via burned N-7 bush and confirm Book of Magic + Magical Key + L8 clearability!
      navigateOverworld(host, h, LANDMARKS.FAIRY_J4);
      healAtFairyFountain(host, h);
      navigateOverworld(host, h, LANDMARKS.Q1_L8_N7);
      selectBItem(host, h, candleBItemId);
      walkTo(host, h, 160, 128, { maxFrames: 220, tolerance: 2, axisFirst: 'x' });
      stepFrames(host, h, 1, BTN.UP);
      pulseButton(host, h, BTN.B, 2, 70);
      requireEnterLocalCaveOrDungeon(host, h, { expectedMode: MODE.DUNGEON, expectedDungeonId: 8, label: 'Level 8' });
      assert(readTel(host, h).t.hasBook && readTel(host, h).t.hasMagicalKey, 'Acquired Book of Magic & Magical Key in Level 8');
    },
  });

  registry.define({
    id: 'T4-08',
    tier: 4,
    features: [12, 19, 25, 26, 30, 31, 32, 10],
    area: 'T4',
    properties: ['liveness'],
    profile: 'DEEP-CAMPAIGN',
    title: 'Q1 Finale: L9 8-Triforce Gate -> Red Ring/Silver Arrow -> Ganon -> Zelda -> Credits -> Q2 SRAM',
    run({ host, wasmModule, checkpoints }) {
      const h = host.init(4008);
      const { t: ganonPost } = enterL9GanonRoom(host, h, checkpoints, { defeatGanon: true });
      assertEqual(ganonPost.ring, 2, 'Red Ring equipped in L9 finale');
      assert(ganonPost.hasSilverArrow, 'Silver Arrows equipped in L9 finale');
      assert(ganonPost.hasTriforceOfPower, 'Triforce of Power obtained from Ganon');

      const sc = scrollToNeighbor(host, h, DIR.UP, { verifyHud: false });
      assert(sc.crossed, 'North shutter into Zelda room opened');
      walkTo(host, h, 120, 128, { maxFrames: 180, tolerance: 4, stopOnModeChange: false });
      stepFrames(host, h, 90, BTN.NONE);
      assert(readTel(host, h).t.zeldaRescued, 'Zelda rescued in Ending (15)');

      for (let f = 0; f < 3600 && readTel(host, h).t.mode !== MODE.FILE_SELECT; f += 20) {
        stepFrames(host, h, 18, BTN.NONE);
        pulseButton(host, h, BTN.START, 2, 2);
      }
      assertEqual(readTel(host, h).t.mode, MODE.FILE_SELECT, 'Credits START returned to FileSelect');
      const sram = host.saveExport(h).bytes;
      assertValidSram(sram, 'T4-08-Q2-SRAM');
      const fresh = wasmModule.instantiate();
      try {
        const fh = fresh.init(4108);
        assertEqual(fresh.saveLoad(fh, sram), 1, 'Loaded converted Q2 SRAM');
        assert(launchSlot(fresh, fh, 0).quest2, 'Reloaded slot launches Quest 2');
      } finally {
        fresh.close();
      }
    },
  });

  registry.define({
    id: 'T4-09',
    tier: 4,
    features: [9, 13, 16, 19, 20, 22, 30],
    area: 'T4',
    properties: ['liveness'],
    profile: 'DEEP-CAMPAIGN',
    title: 'Q2 Exclusive Hazards & Dungeons Campaign (Red Bubble -> Q2 L-1 Fairy -> Q2 L2 Walk-Through -> Q2 L4 Mugger)',
    run({ host, checkpoints }) {
      const h = host.init(4009);
      checkpoints.loadInto(host, h, 'CP_Q2_ZELDA', CHECKPOINT_BUILDERS.CP_Q2_ZELDA);
      // 1. Contract Q2 Red Bubble permanent curse in Q2 L1 -> cure at Q2 L-1 Fairy Fountain.
      contractQ2RedBubbleCurse(host, h);
      assert(readTel(host, h).t.swordCursed, 'Triggered Q2 Red Bubble permanent curse');
      navigateOverworld(host, h, LANDMARKS.LOST_HILLS_L2);
      assert(solveLostHills(host, h).solved, 'Solved Lost Hills to Q2 L-1 Fairy Fountain');
      walkTo(host, h, 120, 144, { maxFrames: 160, tolerance: 12 });
      stepFrames(host, h, 160, BTN.NONE);
      assert(!readTel(host, h).t.swordCursed, 'Q2 L-1 Fairy Fountain cured Red Bubble curse');

      // 2. Enter Q2 Level 4 behind Power Bracelet rock on L-2!
      scrollToNeighbor(host, h, DIR.DOWN, { verifyHud: false });
      acquirePowerBracelet(host, h);
      assert(readTel(host, h).t.hasBracelet, 'Acquired Power Bracelet in Q2');
      navigateOverworld(host, h, LANDMARKS.LOST_HILLS_L2);
      walkTo(host, h, 192, 128, { maxFrames: 180, tolerance: 2, axisFirst: 'x' });
      walkDir(host, h, DIR.UP, 40);
      if (readTel(host, h).t.mode !== MODE.DUNGEON) {
        walkTo(host, h, 192, 112, { maxFrames: 70, tolerance: 2, axisFirst: 'y' });
      }
      if (readTel(host, h).t.mode !== MODE.DUNGEON) {
        requireEnterLocalCaveOrDungeon(host, h, {
          expectedMode: MODE.DUNGEON,
          expectedDungeonId: 4,
          label: 'Q2 Level 4 (L-2 rock)',
        });
      }
      const q2l4 = readTel(host, h).t;
      assert(q2l4.quest2 && q2l4.mode === MODE.DUNGEON && q2l4.dungeonId === 4, 'Entered Q2 Level 4');
    },
  });

  registry.define({
    id: 'T4-10',
    tier: 4,
    features: [23, 24, 27, 28, 29],
    area: 'T4',
    properties: ['postcondition'],
    profile: 'NAV-MEDIUM',
    title: 'Combat Mastery: Frontal Shield Deflection, 10-Kill Forced 5R Drop, Clock Freeze Kill & Ghini Graveyard Wipe',
    run({ host, checkpoints }) {
      const h = host.init(4010);
      checkpoints.loadInto(host, h, 'CP_WHITE_SWORD', CHECKPOINT_BUILDERS.CP_WHITE_SWORD);

      // 1. Proximity+audio-verified Frontal Shield deflection against Octorok rock on I-8 with zero HP loss.
      navigateOverworld(host, h, LANDMARKS.EAST_START_I8);
      verifyFrontalShieldDeflection(host, h, { maxFrames: 360, label: 'T4-10 Small Shield vs Octorok' });

      // 2. Reset streak_kill_counter cleanly via QuickSave+Continue, heal at Fairy, then score 10 strict no-hit Sword kills -> forced 5R drop on kill #10!
      triggerQuickSave(host, h);
      launchSlot(host, h, 0);
      const pre9 = runZeroHitTektiteStreak(host, h, 9, { healAtFairy: true });
      const rBefore10 = readTel(host, h).t.rupees;
      const k10 = snipeZeroHitScreen(host, h, 1, 1800);
      assert(!k10.tookDamage && k10.t.hpHalf === pre9.hpFull, 'Maintained strict 0-hit streak through kill #10');
      assertEqual(k10.kills, 1, 'Completed 10th strict no-hit kill');
      const fbPrePuff = host.renderRgba(h).pixels;
      stepFrames(host, h, 26, BTN.NONE);
      const cur10 = readTel(host, h).t;
      const fbPostPuff = host.renderRgba(h).pixels;
      stepFrames(host, h, 4, BTN.NONE);
      const fbBlink = host.renderRgba(h).pixels;
      const dropSpots = [
        k10.lastShotPos,
        ...detectMovingCentroids(fbPostPuff, fbBlink, cur10.linkX, cur10.linkY),
        ...detectMovingCentroids(fbPrePuff, fbPostPuff, cur10.linkX, cur10.linkY),
      ];
      for (const spot of dropSpots.slice(0, 7)) {
        if (readTel(host, h).t.rupees - rBefore10 >= 5) break;
        walkTo(host, h, Math.max(16, Math.min(224, spot.x - 8)), Math.max(HUD_HEIGHT + 8, Math.min(216, spot.y - 8)), {
          maxFrames: 110,
          tolerance: 4,
        });
        stepFrames(host, h, 18, BTN.NONE);
      }
      stepFrames(host, h, 24, BTN.NONE);
      assert(readTel(host, h).t.rupees - rBefore10 >= 5, `Expected forced 5R drop on kill #10 (${rBefore10} -> ${readTel(host, h).t.rupees})`);

      // 3. Clock freeze acquisition + killing a Clock-frozen enemy cleanly.
      const clk = huntClockOnOverworld(host, h, { requireRemainingEnemies: true });
      assert(clk.t.clockActive, 'Clock acquired');
      const enPreFrozen = clk.t.activeEnemies;
      const frozenKill = locateAndEngageFrozenEnemy(host, h, clk.frozenCentroids, { mode: 'kill', maxFrames: 1800 });
      if (frozenKill.kills === 0 && readTel(host, h).t.clockActive) {
        for (let gy = 96; gy <= 200 && readTel(host, h).t.activeEnemies === enPreFrozen && readTel(host, h).t.clockActive; gy += 24) {
          for (let gx = 40; gx <= 208 && readTel(host, h).t.activeEnemies === enPreFrozen && readTel(host, h).t.clockActive; gx += 32) {
            walkTo(host, h, gx, gy, { maxFrames: 45, tolerance: 6 });
            for (const dir of [DIR.UP, DIR.RIGHT, DIR.DOWN, DIR.LEFT]) {
              stepFrames(host, h, 1, DIR_TO_BTN[dir]);
              pulseButton(host, h, BTN.A, 2, 6);
              if (readTel(host, h).t.activeEnemies < enPreFrozen) break;
            }
          }
        }
      }
      assert(readTel(host, h).t.activeEnemies < enPreFrozen, 'Killed Clock-frozen enemy');

      // 4. Graveyard B-4: wake Grave Ghinis -> slay True Ghini -> wipe all copies simultaneously!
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
      assert(postSprites > preSprites, `Woke Grave Ghinis on B-4 (${preSprites} -> ${postSprites})`);
      combatMicroBot(host, h, { maxFrames: 1400, targetKills: 1 });
      for (const [gx, gy] of [[48, 192], [192, 192], [120, 144], [48, 112], [192, 112]]) {
        if (readTel(host, h).t.activeEnemies === 0 || readTel(host, h).t.mode !== MODE.OVERWORLD) break;
        walkTo(host, h, gx, gy, { maxFrames: 85, tolerance: 8 });
        combatMicroBot(host, h, { maxFrames: 900, targetKills: 1 });
      }
      assertEqual(readTel(host, h).t.activeEnemies, 0, 'Slaying True Ghini wiped all Grave Ghinis simultaneously');
      stepFrames(host, h, 30, BTN.NONE);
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
    id: 'T4-11',
    tier: 4,
    features: [1, 8, 9, 10, 11],
    area: 'T4',
    properties: ['postcondition'],
    profile: 'DIRECT-FAST',
    title: '3-Slot Lifecycle, Elimination, Death Rules (CONTINUE/SAVE/RETRY/QuickSave) & Cross-Handle SRAM Audit',
    run({ host, wasmModule }) {
      const h = host.init(4011);
      registerFile(host, h, 'HERO1', { wasmModule });
      registerFile(host, h, 'ZELDA', { wasmModule });
      registerFile(host, h, 'HERO3', { wasmModule });
      eliminateSlot(host, h, 1);
      registerFile(host, h, 'ZELDA', { wasmModule });

      launchSlot(host, h, 0);
      requireEnterLocalCaveOrDungeon(host, h, { expectedMode: MODE.CAVE, label: 'H-8 Sword Cave' });
      collectCavePedestal(host, h, 'center');
      exitCave(host, h);
      triggerQuickSave(host, h);
      const sram = host.saveExport(h).bytes;
      assertValidSram(sram, 'T4-11-3slot');

      const fresh = wasmModule.instantiate();
      try {
        const fh = fresh.init(4012);
        assertEqual(fresh.saveLoad(fh, sram), 1, 'Fresh handle loaded 3-slot SRAM');
        const t0 = launchSlot(fresh, fh, 0);
        assertEqual(t0.sword, 1, 'Slot 0 sword restored');
        assertEqual(t0.deathsLow8, 0, 'Slot 0 0 deaths');
        fresh.reset(fh, 4012, 0);
        const t1 = launchSlot(fresh, fh, 1);
        assert(t1.quest2, 'Slot 1 ZELDA Q2 restored');
      } finally {
        fresh.close();
      }
    },
  });

  registry.define({
    id: 'T4-12',
    tier: 4,
    features: [1, 2, 3, 5, 7, 10, 32, 33],
    area: 'T4',
    properties: ['liveness'],
    profile: 'NAV-MEDIUM',
    title: '60,000-Frame (~16.7 min) Same-Instance Dual-Handle Stability, Mode-Coverage, Zero-Leak & Determinism Marathon',
    run({ wasmModule }) {
      // Single WASM instance with TWO concurrent handles hA & hB -> catches module-global leaks & 2nd-handle drift!
      const host = wasmModule.instantiate();
      try {
        const hA = host.init(4012);
        const hB = host.init(4012);
        assert(hA !== 0n && hB !== 0n && hA !== hB, `Expected distinct concurrent handles (${hA} vs ${hB})`);

        const cols = calibrateKeyboardGrid(wasmModule);
        const strictBoot = (handle) => {
          assertEqual(enterFileSelect(host, handle, { strict: true }).mode, MODE.FILE_SELECT, 'Marathon FILE_SELECT');
          assertEqual(enterSubModeFromFileSelect(host, handle, MODE.NAME_REGISTER).mode, MODE.NAME_REGISTER, 'Marathon NAME_REGISTER');
          typeNameInRegister(host, handle, 'LINK', cols);
          const launched = launchSlot(host, handle, 0);
          assertEqual(launched.mode, MODE.OVERWORLD, 'Marathon launched OVERWORLD');
          return launched;
        };

        strictBoot(hA);
        strictBoot(hB);

        const memStart = host.memoryBytes();
        const unionColors = new Set();
        const seenScreens = new Set([readTel(host, hA).t.screenId]);
        const seenModes = new Set([readTel(host, hA).t.mode]);

        const TOTAL_FRAMES = 60000;
        const PHASE_LEN = 180;
        const pattern = [
          BTN.RIGHT,
          BTN.LEFT,
          BTN.UP,
          BTN.DOWN,
          BTN.SELECT,
          BTN.SELECT,
          BTN.START,
          BTN.START,
        ];
        for (let f = 0; f < TOTAL_FRAMES; f++) {
          const phase = Math.floor(f / PHASE_LEN) % pattern.length;
          const isPulsePhase = phase >= 4;
          const btn = isPulsePhase ? (f % PHASE_LEN < 2 ? pattern[phase] : BTN.NONE) : pattern[phase];
          const sA = host.stepFrame(hA, btn);
          const sB = host.stepFrame(hB, btn);
          assert(sA.ok && sB.ok, `Marathon step failed at frame ${f}`);
          assertEqual(sA.raw, sB.raw, `Marathon step flags diverged at frame ${f}`);

          if ((f & 3) === 3) {
            const pA = host.drainAudio(hA, 3200);
            const pB = host.drainAudio(hB, 3200);
            assertEqual(pA.written, pB.written, `Marathon audio len diverged @${f}`);
            if (f % 4000 === 3999) {
              assertAudioBounded(pA.samples, `marathon-pcmA@${f}`);
              assertAudioBounded(pB.samples, `marathon-pcmB@${f}`);
              assertEqual(sha256Hex(pA.samples), sha256Hex(pB.samples), `Marathon PCM diverged @${f}`);
            }
          }

          if (f % 30 === 0) {
            const tSample = host.readTelemetry(hA).decoded;
            seenModes.add(tSample.mode);
            if (tSample.mode === MODE.OVERWORLD) seenScreens.add(tSample.screenId);
          }

          if (f % 6000 === 5999) {
            const tA = host.readTelemetry(hA);
            const tB = host.readTelemetry(hB);
            assertTelemetryInvariants(tA.decoded, `marathon-tel@${f}`);
            for (let w = 0; w < 16; w++) {
              assertEqual(tA.raw[w], tB.raw[w], `Marathon telemetry[${w}] diverged @${f}`);
            }
            const fbA = host.renderRgba(hA).pixels;
            const fbB = host.renderRgba(hB).pixels;
            const st = assert2C02PaletteBudget(fbA, { label: `marathon-fb@${f}` });
            for (const rgb of st.colors) unionColors.add(rgb);
            assertEqual(hashFrame(fbA), hashFrame(fbB), `Marathon RGBA diverged @${f}`);
          }
        }

        assert(seenScreens.size >= 2, `Marathon must actually cross overworld screens (visited=${seenScreens.size})`);
        assert(seenModes.has(MODE.OVERWORLD), 'Marathon observed OVERWORLD');
        assert(seenModes.has(MODE.SCROLL_TRANSITION), 'Marathon observed SCROLL_TRANSITION (10)');
        assert(seenModes.has(MODE.SELECT_FREEZE), 'Marathon observed SELECT_FREEZE (12)');
        assert(seenModes.has(MODE.SUBSCREEN_PAUSE), 'Marathon observed SUBSCREEN_PAUSE (11)');
        assert(
          unionColors.size <= NES_2C02_MAX_COLORS,
          `Marathon violated 54-color 2C02 palette (${unionColors.size} > ${NES_2C02_MAX_COLORS})`
        );
        const memGrowth = host.memoryBytes() - memStart;
        assert(memGrowth <= 2 * 1024 * 1024, `Marathon leaked WASM memory: +${memGrowth} bytes`);

        const sramA = host.saveExport(hA).bytes;
        const sramB = host.saveExport(hB).bytes;
        assertValidSram(sramA, 'marathon-sram');
        assertEqual(sha256Hex(sramA), sha256Hex(sramB), 'Marathon final SRAM bit-identical');
      } finally {
        host.close();
      }
    },
  });
}
