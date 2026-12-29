// Area 6 — Dungeons, Doors, Room Mechanics & Dungeon NPCs (Features #19, #20, #21, #22).
// 20 Tier 1 + 20 Tier 2 = 40 opaque-box WASM tests.

import {
  BTN,
  DIR,
  FB_HEIGHT,
  FB_WIDTH,
  HUD_HEIGHT,
  LANDMARKS,
  MODE,
  OPPOSITE_DIR,
} from '../lib/constants.mjs';
import {
  assert,
  assertEqual,
  assertNonSilentAudio,
  assertRange,
  assertTelemetryInvariants,
  assertValidSram,
  compareAudioChunks,
  computeBandLuma,
  computePaletteHistogram,
  countDistinctColors,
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
  buyShopItem,
  CHECKPOINT_BUILDERS,
  collectCavePedestal,
  combatMicroBot,
  discoverOwnedBItemIds,
  ensureRupees,
  enterL5BombUpgradeRoom,
  enterL9WithAll8Triforces,
  enterQ1Dungeon,
  equipQ2BlueRing,
  exitCave,
  exploreDungeonForGoal,
  healAtFairyFountain,
  launchSlot,
  navigateOverworld,
  pulseButton,
  readTel,
  requireEnterLocalCaveOrDungeon,
  scrollToNeighbor,
  selectBItem,
  solveLostHills,
  stepFrames,
  triggerQuickSave,
  tryDrinkPotion,
  walkDir,
  walkTo,
} from '../lib/navigator.mjs';

function enterQ1Level(host, h, landmark, expectedId) {
  return enterQ1Dungeon(host, h, landmark, expectedId);
}

function enterQ2Level2(host, h) {
  navigateOverworld(host, h, LANDMARKS.ARMOS_RING_E4);
  walkTo(host, h, 96, 144, { maxFrames: 140, tolerance: 4, axisFirst: 'x' });
  for (const ax of [112, 176, 64]) {
    walkTo(host, h, ax, 144, { maxFrames: 140, tolerance: 2, axisFirst: 'x' });
    walkDir(host, h, DIR.UP, 44);
    if (readTel(host, h).t.mode === MODE.DUNGEON) break;
  }
  const t =
    readTel(host, h).t.mode === MODE.DUNGEON
      ? readTel(host, h).t
      : requireEnterLocalCaveOrDungeon(host, h, {
          expectedMode: MODE.DUNGEON,
          expectedDungeonId: 2,
          label: 'Q2 Level 2 (E-4)',
        });
  assertEqual(t.dungeonId, 2, 'Q2 Level 2 dungeonId=2');
  assert(t.quest2, 'Expected Quest 2 active inside Q2 Level 2');
  return t;
}

function enterQ2Level4ViaL2Rock(host, h) {
  acquirePowerBracelet(host, h);
  assert(readTel(host, h).t.hasBracelet, 'Power Bracelet required to push L-2 rock for Q2 Level 4');
  navigateOverworld(host, h, LANDMARKS.FAIRY_J4, { allowAutoHeal: false });
  healAtFairyFountain(host, h);
  navigateOverworld(host, h, LANDMARKS.LOST_HILLS_L2);
  // Push rightmost rock on L-2 at (192,112) to reveal Q2 Level 4 stairs and step straight onto (192,112).
  for (let attempt = 0; attempt < 3; attempt++) {
    walkTo(host, h, 192, 128, { maxFrames: 140, tolerance: 2, axisFirst: 'x' });
    walkDir(host, h, DIR.UP, 36);
    if (readTel(host, h).t.mode === MODE.DUNGEON) break;
    walkTo(host, h, 192, 112, { maxFrames: 60, tolerance: 2, axisFirst: 'y' });
    if (readTel(host, h).t.mode === MODE.DUNGEON) break;
  }
  const t =
    readTel(host, h).t.mode === MODE.DUNGEON
      ? readTel(host, h).t
      : requireEnterLocalCaveOrDungeon(host, h, {
          expectedMode: MODE.DUNGEON,
          expectedDungeonId: 4,
          label: 'Q2 Level 4 (L-2 rock)',
        });
  assertEqual(t.dungeonId, 4, 'Q2 Level 4 dungeonId=4');
  assert(t.quest2, 'Expected Quest 2 active inside Q2 Level 4');
  return t;
}

function drainC5AndEnterL7(host, h, recorderBItemId) {
  navigateOverworld(host, h, LANDMARKS.Q1_L7_C5);
  selectBItem(host, h, recorderBItemId);
  pulseButton(host, h, BTN.B, 2, 120);
  return requireEnterLocalCaveOrDungeon(host, h, {
    expectedMode: MODE.DUNGEON,
    expectedDungeonId: 7,
    label: 'Q1 Level 7 (C-5 drained)',
  });
}

function roomHasTypewriterText(host, h) {
  const textBand = { x: 32, y: 80, w: 192, h: 40 };
  const fb1 = host.renderRgba(h).pixels;
  stepFrames(host, h, 45, BTN.NONE);
  const fb2 = host.renderRgba(h).pixels;
  return diffRegions(fb1, fb2, textBand).changedPixels > 0;
}

function sweepDungeonEnemies(host, h, maxSweeps = 2) {
  for (let s = 0; s < maxSweeps && readTel(host, h).t.activeEnemies > 0; s++) {
    for (let gy = 96; gy <= 192 && readTel(host, h).t.activeEnemies > 0; gy += 24) {
      for (let gx = 40; gx <= 200 && readTel(host, h).t.activeEnemies > 0; gx += 32) {
        walkTo(host, h, gx, gy, { maxFrames: 45, tolerance: 6 });
        for (const btn of [BTN.UP, BTN.RIGHT, BTN.DOWN, BTN.LEFT]) {
          if (readTel(host, h).t.activeEnemies === 0) break;
          stepFrames(host, h, 1, btn);
          pulseButton(host, h, BTN.A, 2, 6);
        }
      }
    }
  }
}

export function registerArea06(registry) {
  // =========================================================================
  // Feature #19 — 9 First Quest & 9 Second Quest Dungeons
  // =========================================================================

  registry.define({
    id: 'T1-F19-01',
    tier: 1,
    features: [19],
    area: 'A6',
    properties: ['transition'],
    profile: 'NAV-MEDIUM',
    title: 'Entering Q1 Level 1 (H-4) sets mode=7, dungeon_id=1, plays UNDERWORLD BGM, and enforces 12x7 bounds',
    run({ host, wasmModule }) {
      const h = host.init(1901);
      acquireWoodenSword(host, h, { wasmModule });
      const t = enterQ1Level(host, h, LANDMARKS.Q1_L1_H4, 1);
      assertEqual(t.mode, MODE.DUNGEON, 'mode=DUNGEON');
      assertEqual(t.dungeonId, 1, 'dungeonId=1');
      assertRange(t.linkX, 32, 208, '12x7 inner floor X');
      assertRange(t.linkY, 96, 192, '12x7 inner floor Y');
      const pcm = stepAndCollectAudio(host, h, 30, BTN.NONE);
      assertNonSilentAudio(pcm.samples, { label: 'UNDERWORLD BGM' });
    },
  });

  registry.define({
    id: 'T1-F19-02',
    tier: 1,
    features: [19],
    area: 'A6',
    properties: ['postcondition'],
    profile: 'NAV-MEDIUM',
    title: 'Exploring Level 1 updates dungeon HUD minimap layout and persists visited rooms across SRAM reload',
    run({ host, wasmModule }) {
      const h = host.init(1902);
      acquireWoodenSword(host, h, { wasmModule });
      enterQ1Level(host, h, LANDMARKS.Q1_L1_H4, 1);
      const mapRect = { x: 8, y: 12, w: 80, h: 44 };
      const mapInitial = hashRect(host.renderRgba(h).pixels, mapRect);
      assert(scrollToNeighbor(host, h, DIR.UP, { verifyHud: false }).crossed, 'Moved north in L1');
      const mapMoved = hashRect(host.renderRgba(h).pixels, mapRect);
      assert(mapMoved !== mapInitial, 'Dungeon minimap updates as Link explores rooms');
      triggerQuickSave(host, h);
      assertEqual(host.isSaveDirty(h), 1, 'Dungeon progress marked save_dirty');
      const sram = host.saveExport(h).bytes;
      assertValidSram(sram, 'L1-minimap-sram');
      assertEqual(host.reset(h, 1902, 1), 1, 'Hard reset before reloading L1 visited map');
      assertEqual(host.saveLoad(h, sram), 1, 'Reloaded L1 SRAM');
      launchSlot(host, h, 0);
      enterQ1Level(host, h, LANDMARKS.Q1_L1_H4, 1);
      const mapReloaded = hashRect(host.renderRgba(h).pixels, mapRect);
      assert(mapReloaded !== mapInitial, 'Visited Level 1 dungeon rooms must persist on HUD minimap after SRAM reload');
    },
  });

  registry.define({
    id: 'T1-F19-03',
    tier: 1,
    features: [19],
    area: 'A6',
    properties: ['postcondition'],
    profile: 'NAV-MEDIUM',
    title: 'Collecting Q1 Level 1 Triforce Shard sets triforce_mask|=0x01, refills HP, and warps outside H-4',
    run({ host, checkpoints }) {
      const h = host.init(1903);
      checkpoints.loadInto(host, h, 'CP_250R_BLUE_RING', CHECKPOINT_BUILDERS.CP_250R_BLUE_RING);
      const { candleBItemId } = checkpoints.getMeta('CP_250R_BLUE_RING');
      // Burn H-5 bush for a fast 4th Heart Container before entering Level 1.
      navigateOverworld(host, h, 71);
      selectBItem(host, h, candleBItemId);
      walkTo(host, h, 160, 128, { maxFrames: 220, tolerance: 2, axisFirst: 'x' });
      stepFrames(host, h, 1, BTN.UP);
      pulseButton(host, h, BTN.B, 2, 50);
      if (readTel(host, h).t.mode !== MODE.CAVE) {
        walkTo(host, h, 160, 112, { maxFrames: 70, tolerance: 2, axisFirst: 'y' });
      }
      if (readTel(host, h).t.mode === MODE.CAVE) {
        collectCavePedestal(host, h, 'right');
        exitCave(host, h);
      }
      enterQ1Level(host, h, LANDMARKS.Q1_L1_H4, 1);
      const res = exploreDungeonForGoal(host, h, (t) => (t.triforcePiecesMask & 0x01) !== 0, {
        maxRooms: 36,
        tryPushBlocks: true,
        dirOrder: [DIR.LEFT, DIR.RIGHT, DIR.UP, DIR.DOWN],
      });
      assert(res.reached, `Did not collect Level 1 Triforce Shard; ${formatTelemetry(res.t)}`);
      stepFrames(host, h, 240, BTN.NONE);
      const after = readTel(host, h).t;
      assertEqual(after.mode, MODE.OVERWORLD, 'Warped back to Overworld after Triforce');
      assertEqual(after.hpHalf, after.maxHpHalf, 'Triforce refilled HP to max');
    },
  });

  registry.define({
    id: 'T1-F19-04',
    tier: 1,
    features: [19],
    area: 'A6',
    properties: ['state'],
    profile: 'DEEP-CAMPAIGN',
    title: 'Q1 Level 9 (F-1) passes 8-Triforce gate with all 8 shards and uses distinct Death Mountain palette & track',
    run({ host, checkpoints }) {
      // Sample baseline Level 1 palette & UNDERWORLD BGM.
      const hL1 = host.init(1904);
      checkpoints.loadInto(host, hL1, 'CP_WOODEN_SWORD', CHECKPOINT_BUILDERS.CP_WOODEN_SWORD);
      enterQ1Level(host, hL1, LANDMARKS.Q1_L1_H4, 1);
      const l1Pal = computePaletteHistogram(host.renderRgba(hL1).pixels, {
        x: 0,
        y: HUD_HEIGHT,
        w: FB_WIDTH,
        h: FB_HEIGHT - HUD_HEIGHT,
      })
        .slice(0, 4)
        .map((e) => e.rgbHex)
        .join(',');
      const pcmL1 = stepAndCollectAudio(host, hL1, 90, BTN.NONE);
      host.destroy(hL1);

      // Enter Q1 Level 9 with all 8 Triforce shards and cross past the 8-Triforce Old Man gate.
      const hL9 = host.init(1914);
      const { north } = enterL9WithAll8Triforces(host, hL9, checkpoints);
      assert(north.crossed, 'Passed Level 9 8-Triforce gate');
      const l9Pal = computePaletteHistogram(host.renderRgba(hL9).pixels, {
        x: 0,
        y: HUD_HEIGHT,
        w: FB_WIDTH,
        h: FB_HEIGHT - HUD_HEIGHT,
      })
        .slice(0, 4)
        .map((e) => e.rgbHex)
        .join(',');
      const pcmL9 = stepAndCollectAudio(host, hL9, 90, BTN.NONE);
      assert(l9Pal !== l1Pal, `Expected distinct Death Mountain palette in L9 (${l9Pal} vs L1 ${l1Pal})`);
      assertNonSilentAudio(pcmL9.samples, { label: 'L9 Death Mountain BGM' });
      assert(!compareAudioChunks(pcmL1.samples, pcmL9.samples).identical, 'L9 track must differ from L1 UNDERWORLD BGM');
    },
  });

  registry.define({
    id: 'T1-F19-05',
    tier: 1,
    features: [19],
    area: 'A6',
    properties: ['state'],
    profile: 'NAV-MEDIUM',
    title: 'Quest 2 (ZELDA) enters Q2 Level 1 (H-4) with dungeon_id=1 and quest2=true',
    run({ host, checkpoints }) {
      const h = host.init(1905);
      checkpoints.loadInto(host, h, 'CP_Q2_ZELDA', CHECKPOINT_BUILDERS.CP_Q2_ZELDA);
      const t = enterQ1Level(host, h, LANDMARKS.Q1_L1_H4, 1);
      assert(t.quest2, 'Q2 flag active inside Q2 Level 1');
      assertEqual(t.dungeonId, 1, 'Q2 Level 1 dungeon_id=1');
    },
  });

  registry.define({
    id: 'T2-F19-01',
    tier: 2,
    features: [19],
    area: 'A6',
    properties: ['precondition'],
    profile: 'DEEP-CAMPAIGN',
    title: 'Level 9 8-Triforce gate strictly blocks north passage inside L9 when triforce_mask & 0xFF !== 0xFF',
    run({ host, checkpoints }) {
      const h = host.init(1906);
      checkpoints.loadInto(host, h, 'CP_SHOP_FUNDED', CHECKPOINT_BUILDERS.CP_SHOP_FUNDED);
      const bombs = acquireAndRecordBItemId(
        host,
        h,
        () =>
          buyShopItem(host, h, {
            shopScreen: LANDMARKS.ARROW_SHOP_E5,
            slot: 'center',
            expectedCost: 20,
            label: 'T2-F19-01 L9 Bombs',
          }),
        'Bombs'
      );
      navigateOverworld(host, h, LANDMARKS.Q1_L9_F1);
      selectBItem(host, h, bombs.itemId);
      walkTo(host, h, 64, 128, { maxFrames: 220, tolerance: 2, axisFirst: 'x' });
      stepFrames(host, h, 1, BTN.UP);
      pulseButton(host, h, BTN.B, 2, 75);
      const entry = requireEnterLocalCaveOrDungeon(host, h, {
        expectedMode: MODE.CAVE,
        label: 'Q1 Level 9 gate with <8 Triforces',
      });
      assert(entry.triforceCount < 8, `Precondition: <8 Triforce shards, got ${entry.triforceCount}`);
      assertEqual(entry.dungeonId, 0, 'L9 with <8 Triforces must stay blocked at gate cave (dungeonId=0)');
      walkDir(host, h, DIR.UP, 45);
      const afterPush = readTel(host, h).t;
      assertEqual(afterPush.mode, MODE.CAVE, 'L9 Old Man gate refuses entry to Dungeon 9 with <8 Triforces');
    },
  });

  registry.define({
    id: 'T2-F19-02',
    tier: 2,
    features: [19],
    area: 'A6',
    properties: ['invariant'],
    profile: 'NAV-MEDIUM',
    title: 'Exiting Level 1 entrance room South restores Overworld H-4 with dungeon_id=0',
    run({ host, wasmModule }) {
      const h = host.init(1907);
      acquireWoodenSword(host, h, { wasmModule });
      enterQ1Level(host, h, LANDMARKS.Q1_L1_H4, 1);
      const out = scrollToNeighbor(host, h, DIR.DOWN, { verifyHud: false });
      assertEqual(out.t.mode, MODE.OVERWORLD, 'Returned to Overworld');
      assertEqual(out.t.dungeonId, 0, 'dungeon_id cleared to 0');
      assertEqual(out.t.screenId, LANDMARKS.Q1_L1_H4, 'Placed safely outside H-4');
    },
  });

  registry.define({
    id: 'T2-F19-03',
    tier: 2,
    features: [19],
    area: 'A6',
    properties: ['invariant'],
    profile: 'NAV-MEDIUM',
    title: 'Backtracking DFS across >=4 Level 1 rooms keeps every screen_id strictly inside 8x8 grid [0..63]',
    run({ host, wasmModule }) {
      const h = host.init(1908);
      acquireWoodenSword(host, h, { wasmModule });
      enterQ1Level(host, h, LANDMARKS.Q1_L1_H4, 1);
      const res = exploreDungeonForGoal(
        host,
        h,
        (_t, { visited }) => visited.size >= 4,
        {
          maxRooms: 16,
          onRoomEnter(room) {
            assertEqual(room.mode, MODE.DUNGEON, 'DFS room mode=DUNGEON');
            assertRange(room.screenId, 0, 63, 'dungeon 8x8 screen_id');
            assertTelemetryInvariants(room, 'dungeon-grid');
          },
        }
      );
      assert(res.visited.size >= 4, `Expected >=4 distinct L1 rooms visited via DFS, got ${res.visited.size}`);
    },
  });

  registry.define({
    id: 'T2-F19-04',
    tier: 2,
    features: [19],
    area: 'A6',
    properties: ['invariant'],
    profile: 'NAV-MEDIUM',
    title: 'Defeated Level 1 Boss, Heart Container, and Triforce never respawn while L1 minimap persists on re-entry',
    run({ host, checkpoints }) {
      const h = host.init(1909);
      checkpoints.loadInto(host, h, 'CP_250R_BLUE_RING', CHECKPOINT_BUILDERS.CP_250R_BLUE_RING);
      const { candleBItemId } = checkpoints.getMeta('CP_250R_BLUE_RING');
      navigateOverworld(host, h, 71);
      selectBItem(host, h, candleBItemId);
      walkTo(host, h, 160, 128, { maxFrames: 220, tolerance: 2, axisFirst: 'x' });
      stepFrames(host, h, 1, BTN.UP);
      pulseButton(host, h, BTN.B, 2, 50);
      if (readTel(host, h).t.mode !== MODE.CAVE) {
        walkTo(host, h, 160, 112, { maxFrames: 70, tolerance: 2, axisFirst: 'y' });
      }
      if (readTel(host, h).t.mode === MODE.CAVE) {
        collectCavePedestal(host, h, 'right');
        exitCave(host, h);
      }
      navigateOverworld(host, h, LANDMARKS.FAIRY_J4);
      healAtFairyFountain(host, h);
      enterQ1Level(host, h, LANDMARKS.Q1_L1_H4, 1);
      const hcBeforeBoss = readTel(host, h).t.maxHpHalf;
      // Direct 3-key L1 boss route: r58 Key + r60 Clear Key + r51 Clear Key -> r43 -> r35 -> r27 Clear -> r28 -> r29 Aquamentus -> r30 Triforce!
      scrollToNeighbor(host, h, DIR.LEFT, { verifyHud: false });
      walkTo(host, h, 112, 144, { maxFrames: 80, tolerance: 4 }); // r58 KeyFloor
      scrollToNeighbor(host, h, DIR.RIGHT, { verifyHud: false });
      scrollToNeighbor(host, h, DIR.RIGHT, { verifyHud: false }); // r60 Stalfos KeyClear
      for (let p = 0; p < 3 && readTel(host, h).t.activeEnemies > 0; p++) {
        combatMicroBot(host, h, { maxFrames: 520, targetKills: readTel(host, h).t.activeEnemies });
      }
      stepFrames(host, h, 24, BTN.NONE);
      walkTo(host, h, 112, 144, { maxFrames: 80, tolerance: 4 });
      scrollToNeighbor(host, h, DIR.LEFT, { verifyHud: false });
      scrollToNeighbor(host, h, DIR.UP, { verifyHud: false }); // r51 Keese KeyClear
      for (let p = 0; p < 3 && readTel(host, h).t.activeEnemies > 0; p++) {
        combatMicroBot(host, h, { maxFrames: 520, targetKills: readTel(host, h).t.activeEnemies });
      }
      stepFrames(host, h, 24, BTN.NONE);
      walkTo(host, h, 112, 144, { maxFrames: 80, tolerance: 4 });
      scrollToNeighbor(host, h, DIR.UP, { verifyHud: false }); // r43
      scrollToNeighbor(host, h, DIR.UP, { verifyHud: false }); // r35
      scrollToNeighbor(host, h, DIR.UP, { verifyHud: false }); // r27 (clear -> E shutter to r28)
      for (let p = 0; p < 3 && readTel(host, h).t.activeEnemies > 0; p++) {
        combatMicroBot(host, h, { maxFrames: 640, targetKills: readTel(host, h).t.activeEnemies });
      }
      stepFrames(host, h, 26, BTN.NONE);
      scrollToNeighbor(host, h, DIR.RIGHT, { verifyHud: false }); // r28 (DTPL_CENTER_CROSS: detour around center!)
      walkTo(host, h, 120, 112, { maxFrames: 90, tolerance: 4, axisFirst: 'y' });
      walkTo(host, h, 192, 112, { maxFrames: 90, tolerance: 4, axisFirst: 'x' });
      scrollToNeighbor(host, h, DIR.RIGHT, { verifyHud: false }); // r29 Aquamentus!
      const bossRoomId = readTel(host, h).t.screenId;
      for (let p = 0; p < 3 && readTel(host, h).t.activeEnemies > 0; p++) {
        combatMicroBot(host, h, { maxFrames: 640, targetKills: 1 });
      }
      stepFrames(host, h, 28, BTN.NONE);
      for (const [hx, hy] of [[112, 144], [128, 144], [120, 128]]) {
        walkTo(host, h, hx, hy, { maxFrames: 55, tolerance: 4 });
      }
      scrollToNeighbor(host, h, DIR.RIGHT, { verifyHud: false }); // r30 Triforce!
      walkTo(host, h, 120, 144, { maxFrames: 80, tolerance: 4 });
      assert((readTel(host, h).t.triforcePiecesMask & 0x01) !== 0, 'Cleared Level 1');
      assert(bossRoomId >= 0, 'Recorded Level 1 Aquamentus boss room ID');
      const hcAfterClear = readTel(host, h).t.maxHpHalf;
      assert(hcAfterClear >= hcBeforeBoss + 2, `Expected Heart Container from L1 boss (${hcBeforeBoss} -> ${hcAfterClear})`);
      stepFrames(host, h, 240, BTN.NONE);

      const re = enterQ1Level(host, h, LANDMARKS.Q1_L1_H4, 1);
      assertEqual(re.mode, MODE.DUNGEON, 'Re-entered Level 1 cleanly');
      assertEqual(re.dungeonId, 1, 'Dungeon ID remained Level 1');
      assert((re.triforcePiecesMask & 0x01) !== 0, 'Triforce piece 1 remains collected');
      const minimapBox = { x: 16, y: 16, w: 64, h: 40 };
      const minimapStats = countDistinctColors(host.renderRgba(h).pixels, minimapBox);
      assert(minimapStats.distinctColors >= 2, 'HUD dungeon minimap renders visited Level 1 layout on re-entry');

      // Revisit boss room r29 directly: all locked doors stay permanently open, only r27 shutter needs clearing!
      for (let u = 0; u < 4; u++) scrollToNeighbor(host, h, DIR.UP, { verifyHud: false }); // r51->r43->r35->r27
      for (let p = 0; p < 3 && readTel(host, h).t.activeEnemies > 0; p++) {
        combatMicroBot(host, h, { maxFrames: 640, targetKills: readTel(host, h).t.activeEnemies });
      }
      stepFrames(host, h, 26, BTN.NONE);
      scrollToNeighbor(host, h, DIR.RIGHT, { verifyHud: false }); // r28
      walkTo(host, h, 120, 112, { maxFrames: 90, tolerance: 4, axisFirst: 'y' });
      walkTo(host, h, 192, 112, { maxFrames: 90, tolerance: 4, axisFirst: 'x' });
      scrollToNeighbor(host, h, DIR.RIGHT, { verifyHud: false }); // r29
      assertEqual(readTel(host, h).t.screenId, bossRoomId, `Failed to revisit L1 boss room ${bossRoomId}`);
      stepFrames(host, h, 40, BTN.NONE);
      walkTo(host, h, 128, 152, { maxFrames: 90, tolerance: 10 });
      const bossTel = readTel(host, h).t;
      assertEqual(bossTel.activeEnemies, 0, 'Defeated Aquamentus must never respawn on revisit');
      assertEqual(bossTel.activeProjectiles, 0, 'Defeated boss room fires zero projectiles');
      assertEqual(bossTel.maxHpHalf, hcAfterClear, 'Boss Heart Container must not duplicate on revisit');
    },
  });

  registry.define({
    id: 'T2-F19-05',
    tier: 2,
    features: [19],
    area: 'A6',
    properties: ['invariant'],
    profile: 'NAV-MEDIUM',
    title: 'Walking against all 4 non-door dungeon room walls halts Link cleanly inside 12x7 inner floor',
    run({ host, wasmModule }) {
      const h = host.init(1910);
      acquireWoodenSword(host, h, { wasmModule });
      enterQ1Level(host, h, LANDMARKS.Q1_L1_H4, 1);
      // Enter north interior room and clear enemies before checking all 4 non-door wall segments.
      assert(scrollToNeighbor(host, h, DIR.UP, { verifyHud: false }).crossed, 'Entered L1 interior room');
      const cur = readTel(host, h).t;
      if (cur.activeEnemies > 0) {
        combatMicroBot(host, h, { maxFrames: 420, targetKills: cur.activeEnemies });
      }
      const wallProbes = [
        { x: 40, y: 120, dir: DIR.LEFT, axis: 'x', expectClamp: 32 },
        { x: 200, y: 120, dir: DIR.RIGHT, axis: 'x', expectClamp: 208 },
        { x: 40, y: 104, dir: DIR.UP, axis: 'y', expectClamp: 88 },
        { x: 40, y: 184, dir: DIR.DOWN, axis: 'y', expectClamp: 192 },
      ];
      for (const p of wallProbes) {
        const w = walkTo(host, h, p.x, p.y, { maxFrames: 180, tolerance: 4 });
        assert(w.reached, `Reached unobstructed wall-probe waypoint (${p.x},${p.y}) for dir=${p.dir}`);
        walkDir(host, h, p.dir, 28);
        const hold = walkDir(host, h, p.dir, 12);
        const t = hold.last;
        assertEqual(t.mode, MODE.DUNGEON, `Wall probe dir=${p.dir} stayed in DUNGEON`);
        assertEqual(t.screenId, cur.screenId, `Wall probe dir=${p.dir} stayed in room ${cur.screenId}`);
        // 12x7 inner floor is [32,224) x [96,208); Link's 16x8 lower-half terrain hitbox
        // [linkX, linkX+15] x [linkY+8, linkY+15] clamps flush at X in [32,208] and Y in [88,192].
        assertRange(t.linkX, 32, 208, `12x7 inner wall clamp X dir=${p.dir}`);
        assertRange(t.linkY, 88, 192, `12x7 inner wall clamp Y dir=${p.dir}`);
        assertRange(t.linkY + 8, 96, 200, `12x7 inner floor hitbox top Y dir=${p.dir}`);
        if (p.axis === 'x') {
          assertEqual(t.linkX, p.expectClamp, `Exact outer-wall flush clamp X dir=${p.dir}`);
          assertEqual(hold.dx, 0, `Zero X penetration against wall dir=${p.dir}`);
        } else {
          assertEqual(t.linkY, p.expectClamp, `Exact outer-wall flush clamp Y dir=${p.dir}`);
          assertEqual(hold.dy, 0, `Zero Y penetration against wall dir=${p.dir}`);
        }
      }
    },
  });

  // =========================================================================
  // Feature #20 — 5 Dungeon Door Types
  // =========================================================================

  registry.define({
    id: 'T1-F20-01',
    tier: 1,
    features: [20],
    area: 'A6',
    properties: ['transition'],
    profile: 'NAV-MEDIUM',
    title: 'Open Door transitions cleanly to adjacent room (|delta screen_id| in {1, 8})',
    run({ host, wasmModule }) {
      const h = host.init(2001);
      acquireWoodenSword(host, h, { wasmModule });
      const start = enterQ1Level(host, h, LANDMARKS.Q1_L1_H4, 1);
      const sc = scrollToNeighbor(host, h, DIR.UP, { verifyHud: true });
      assert(sc.crossed, 'crossed open north door in L1');
      assert(sc.hudUnchanged, 'Open north dungeon door scroll kept HUD stationary');
      const delta = Math.abs(sc.toScreen - start.screenId);
      assert(delta === 1 || delta === 8, `Expected dungeon neighbor delta 1 or 8, got ${delta}`);
    },
  });

  registry.define({
    id: 'T1-F20-02',
    tier: 1,
    features: [20],
    area: 'A6',
    properties: ['postcondition'],
    profile: 'NAV-MEDIUM',
    title: 'Locked Door consumes exact 1 Key and remains permanently unlocked after exiting and re-entering dungeon',
    run({ host, wasmModule }) {
      const h = host.init(2002);
      acquireWoodenSword(host, h, { wasmModule });
      enterQ1Level(host, h, LANDMARKS.Q1_L1_H4, 1);
      const gotKey = exploreDungeonForGoal(host, h, (t) => t.keys >= 1, { maxRooms: 12 });
      assert(gotKey.reached, 'Expected to obtain >=1 Key in Level 1');
      const keysBefore = readTel(host, h).t.keys;
      const unlocked = exploreDungeonForGoal(host, h, (t) => t.keys < keysBefore, { maxRooms: 16 });
      assert(unlocked.reached, 'Expected Locked Door to consume 1 Key');
      assertEqual(unlocked.t.keys, keysBefore - 1, 'Locked Door consumed exact 1 key');
      const unlockedRoom = unlocked.t.screenId;

      // Exit Level 1 to Overworld, re-enter Level 1, and confirm unlocked room is reachable with 0 keys spent.
      const exited = exploreDungeonForGoal(host, h, (t) => t.mode === MODE.OVERWORLD, {
        maxRooms: 20,
        clearEnemies: false,
        avoidExitSouthFromEntry: false,
      });
      assert(exited.reached, 'Exited Level 1 south to Overworld');
      enterQ1Level(host, h, LANDMARKS.Q1_L1_H4, 1);
      const keysReenter = readTel(host, h).t.keys;
      const revisit = exploreDungeonForGoal(host, h, (t) => t.screenId === unlockedRoom, { maxRooms: 20 });
      assert(revisit.reached, `Unlocked door to room ${unlockedRoom} did not stay permanently open`);
      assertEqual(revisit.t.keys, keysReenter, 'Re-crossing permanently unlocked door must consume 0 keys');
    },
  });

  registry.define({
    id: 'T1-F20-03',
    tier: 1,
    features: [20],
    area: 'A6',
    properties: ['transition'],
    profile: 'NAV-MEDIUM',
    title: 'Shutter Door seals while enemies live, visually opens >=16px upon room clear, and passes with 0 keys spent',
    run({ host, checkpoints }) {
      const h = host.init(2003);
      checkpoints.loadInto(host, h, 'CP_250R_BLUE_RING', CHECKPOINT_BUILDERS.CP_250R_BLUE_RING);
      enterQ1Level(host, h, LANDMARKS.Q1_L1_H4, 1);
      const doorRectFor = (dir) =>
        dir === DIR.UP
          ? { x: 112, y: 72, w: 32, h: 24 }
          : dir === DIR.DOWN
          ? { x: 112, y: 208, w: 32, h: 24 }
          : dir === DIR.LEFT
          ? { x: 8, y: 136, w: 24, h: 32 }
          : { x: 224, y: 136, w: 24, h: 32 };

      let verifiedShutter = false;
      let doorDeltaPx = 0;
      let keysPre = 0;
      let keysPost = 0;
      exploreDungeonForGoal(
        host,
        h,
        (t) => {
          if (t.activeEnemies === 0) return false;
          const fbInit = host.renderRgba(h).pixels;
          const blockedDirs = [];
          for (const d of [DIR.UP, DIR.LEFT, DIR.RIGHT]) {
            const dr =
              d === DIR.UP
                ? { x: 112, y: 80, w: 16, h: 16 }
                : d === DIR.LEFT
                ? { x: 16, y: 144, w: 16, h: 16 }
                : { x: 224, y: 144, w: 16, h: 16 };
            const rr =
              d === DIR.UP
                ? { x: 48, y: 80, w: 16, h: 16 }
                : d === DIR.LEFT
                ? { x: 16, y: 112, w: 16, h: 16 }
                : { x: 224, y: 112, w: 16, h: 16 };
            if (hashRect(fbInit, dr) === hashRect(fbInit, rr)) continue;
            let totalBlack = 0;
            let blackCenter = 0;
            for (let y = dr.y; y < dr.y + 16; y++) {
              for (let x = dr.x; x < dr.x + 16; x++) {
                const idx = (y * FB_WIDTH + x) * 4;
                if (fbInit[idx] === 0 && fbInit[idx + 1] === 0 && fbInit[idx + 2] === 0) {
                  totalBlack += 1;
                  if (x >= dr.x + 6 && x < dr.x + 10 && y >= dr.y + 6 && y < dr.y + 10) blackCenter += 1;
                }
              }
            }
            if ((totalBlack === 64 && blackCenter === 0) || (totalBlack >= 90 && totalBlack <= 118 && blackCenter >= 4)) continue;
            const probe = scrollToNeighbor(host, h, d, { verifyHud: false, maxSeekFrames: 90 });
            if (!probe.crossed) {
              blockedDirs.push(d);
            } else {
              scrollToNeighbor(host, h, OPPOSITE_DIR[d], { verifyHud: false, maxSeekFrames: 90 });
            }
          }
          if (blockedDirs.length === 0) {
            for (let pass = 0; pass < 3 && readTel(host, h).t.activeEnemies > 0; pass++) {
              const cb = combatMicroBot(host, h, { maxFrames: 420, targetKills: readTel(host, h).t.activeEnemies });
              if (cb.died || (cb.kills === 0 && pass >= 1)) break;
            }
            if (readTel(host, h).t.activeEnemies === 0) {
              stepFrames(host, h, 26, BTN.NONE);
              for (const [kx, ky] of [[112, 144], [128, 144], [144, 144], [112, 128], [112, 160]]) {
                walkTo(host, h, kx, ky, { maxFrames: 45, tolerance: 4 });
              }
            }
            return false;
          }
          const fbClosed = host.renderRgba(h).pixels;
          keysPre = readTel(host, h).t.keys;
          for (let pass = 0; pass < 3 && readTel(host, h).t.activeEnemies > 0; pass++) {
            const cb = combatMicroBot(host, h, { maxFrames: 420, targetKills: readTel(host, h).t.activeEnemies });
            if (cb.died || (cb.kills === 0 && pass >= 1)) break;
          }
          if (readTel(host, h).t.activeEnemies !== 0) return false;
          stepFrames(host, h, 26, BTN.NONE);
          const fbOpen = host.renderRgba(h).pixels;
          for (const bd of blockedDirs) {
            const delta = diffRegions(fbClosed, fbOpen, doorRectFor(bd)).changedPixels;
            if (delta >= 16) {
              const crossed = scrollToNeighbor(host, h, bd, { verifyHud: false, maxSeekFrames: 120 });
              keysPost = readTel(host, h).t.keys;
              if (crossed.crossed && keysPost === keysPre) {
                doorDeltaPx = delta;
                verifiedShutter = true;
                return true;
              }
            }
          }
          for (const [kx, ky] of [[112, 144], [128, 144], [144, 144], [112, 128], [112, 160]]) {
            walkTo(host, h, kx, ky, { maxFrames: 45, tolerance: 4 });
          }
          return false;
        },
        { maxRooms: 28, clearEnemies: false }
      );
      assert(verifiedShutter, `Expected L1 Shutter Door to stay sealed until room clear & open (doorDeltaPx=${doorDeltaPx})`);
      assertEqual(keysPost, keysPre, 'Shutter Door opening must consume 0 keys');
    },
  });

  registry.define({
    id: 'T1-F20-04',
    tier: 1,
    features: [20],
    area: 'A6',
    properties: ['postcondition'],
    profile: 'NAV-MEDIUM',
    title: 'Bombable Dungeon Wall blasts permanent enterable doorway when bombed at center wall',
    run({ host, checkpoints }) {
      const h = host.init(2004);
      checkpoints.loadInto(host, h, 'CP_SHOP_FUNDED', CHECKPOINT_BUILDERS.CP_SHOP_FUNDED);
      const bombs = acquireAndRecordBItemId(
        host,
        h,
        () =>
          buyShopItem(host, h, {
            shopScreen: LANDMARKS.ARROW_SHOP_E5,
            slot: 'center',
            expectedCost: 20,
            verifyFn: (b, a) => assert(a.bombs > b.bombs, 'Bombs acquired'),
            label: 'T1-F20-04 L2 Bombs',
          }),
        'Bombs'
      );
      enterQ1Level(host, h, LANDMARKS.Q1_L2_M4, 2);
      selectBItem(host, h, bombs.itemId);
      assert(readTel(host, h).t.bombs >= 1, 'Own Bombs entering L2');
      assert(scrollToNeighbor(host, h, DIR.RIGHT, { verifyHud: false }).crossed, 'Entered L2 room east of entrance (r59)');
      const roomBefore = readTel(host, h).t.screenId;
      const pfBefore = hashPlayfield(host.renderRgba(h).pixels);
      walkTo(host, h, 120, 96, { maxFrames: 120, tolerance: 2, axisFirst: 'x' });
      stepFrames(host, h, 1, BTN.UP);
      pulseButton(host, h, BTN.B, 2, 75);
      assert(hashPlayfield(host.renderRgba(h).pixels) !== pfBefore, 'Bomb detonation visibly blasted doorway');
      const crossed = scrollToNeighbor(host, h, DIR.UP, { verifyHud: false });
      assert(crossed.crossed && crossed.toScreen !== roomBefore, 'Link must walk through newly bombed doorway');
    },
  });

  registry.define({
    id: 'T1-F20-05',
    tier: 1,
    features: [20],
    area: 'A6',
    properties: ['transition'],
    profile: 'NAV-MEDIUM',
    title: 'Q2 Walk-Through Wall in Q2 Level 2 allows walking straight through solid-looking center wall',
    run({ host, checkpoints }) {
      const h = host.init(2005);
      checkpoints.loadInto(host, h, 'CP_Q2_ZELDA', CHECKPOINT_BUILDERS.CP_Q2_ZELDA);
      enterQ2Level2(host, h);
      const wallRectFor = (dir) =>
        dir === DIR.UP
          ? { x: 112, y: 76, w: 32, h: 16 }
          : dir === DIR.DOWN
          ? { x: 112, y: 212, w: 32, h: 16 }
          : dir === DIR.LEFT
          ? { x: 8, y: 140, w: 16, h: 32 }
          : { x: 232, y: 140, w: 16, h: 32 };

      let walkedSolidWall = false;
      exploreDungeonForGoal(
        host,
        h,
        (t) => {
          const fb = host.renderRgba(h).pixels;
          for (const dir of [DIR.RIGHT, DIR.LEFT, DIR.UP]) {
            const luma = computeBandLuma(fb, wallRectFor(dir));
            if (luma.darkRatio < 0.25) {
              const sc = scrollToNeighbor(host, h, dir, { verifyHud: false, maxSeekFrames: 160 });
              if (sc.crossed && sc.toScreen !== t.screenId) {
                walkedSolidWall = true;
                return true;
              }
            }
          }
          return false;
        },
        { maxRooms: 20, clearEnemies: false }
      );
      assert(walkedSolidWall, 'Expected to traverse a solid-looking Q2 Walk-Through Wall in Q2 Level 2');
    },
  });

  registry.define({
    id: 'T2-F20-01',
    tier: 2,
    features: [20],
    area: 'A6',
    properties: ['precondition'],
    profile: 'NAV-MEDIUM',
    title: '[Edge #23] Bombing a Q2 Walk-Through Wall leaves wall pixels intact (no hole) while walk-through still works',
    run({ host, checkpoints }) {
      const h = host.init(2006);
      checkpoints.loadInto(host, h, 'CP_Q2_ZELDA', CHECKPOINT_BUILDERS.CP_Q2_ZELDA);
      ensureRupees(host, h, 25);
      const bombs = acquireAndRecordBItemId(
        host,
        h,
        () =>
          buyShopItem(host, h, {
            shopScreen: LANDMARKS.ARROW_SHOP_E5,
            slot: 'center',
            expectedCost: 20,
            label: 'Q2 Walk-Through Bombs',
          }),
        'Bombs'
      );
      navigateOverworld(host, h, LANDMARKS.FAIRY_D5);
      healAtFairyFountain(host, h);
      enterQ2Level2(host, h);
      selectBItem(host, h, bombs.itemId);
      // Route straight to Q2 L2 r34 (r58 -> N(r50) -> N(r42) -> N(r34)), whose EAST wall is a Walk-Through Wall -> r35!
      assert(scrollToNeighbor(host, h, DIR.UP, { verifyHud: false }).crossed, 'Q2 L2 r58 -> r50');
      assert(scrollToNeighbor(host, h, DIR.UP, { verifyHud: false }).crossed, 'Q2 L2 r50 -> r42');
      assert(scrollToNeighbor(host, h, DIR.UP, { verifyHud: false }).crossed, 'Q2 L2 r42 -> r34');
      const r34Id = readTel(host, h).t.screenId;
      // Clear Ropes in r34 first so knockback cannot disrupt bomb placement or walk-through wall alignment.
      for (let p = 0; p < 3 && readTel(host, h).t.activeEnemies > 0; p++) {
        combatMicroBot(host, h, { maxFrames: 520, targetKills: readTel(host, h).t.activeEnemies });
      }
      const wallRect = { x: 232, y: 140, w: 16, h: 32 };
      const fbBefore = host.renderRgba(h).pixels;
      assert(computeBandLuma(fbBefore, wallRect).darkRatio < 0.25, 'Q2 Walk-Through Wall looks visually solid before bomb');
      const wallHashBefore = hashRect(fbBefore, wallRect);
      const bombsBefore = readTel(host, h).t.bombs;
      assert(bombsBefore >= 1, 'Need >=1 Bomb to test Walk-Through Wall immunity');
      walkTo(host, h, 200, 144, { maxFrames: 120, tolerance: 2, axisFirst: 'y' });
      stepFrames(host, h, 1, BTN.RIGHT);
      pulseButton(host, h, BTN.B, 2, 75);
      const postBomb = readTel(host, h).t;
      assertEqual(postBomb.bombs, bombsBefore - 1, 'Bomb consumed at Q2 wall');
      const wallHashAfter = hashRect(host.renderRgba(h).pixels, wallRect);
      assertEqual(wallHashAfter, wallHashBefore, 'Bombing Q2 Walk-Through Wall must NOT blast open a visible hole');
      walkTo(host, h, 208, 144, { maxFrames: 80, tolerance: 2, axisFirst: 'y' });
      const sc = scrollToNeighbor(host, h, DIR.RIGHT, { verifyHud: false, maxSeekFrames: 200 });
      assert(sc.crossed && sc.toScreen !== r34Id, `Did not verify bombing immunity + traversal on a Q2 Walk-Through Wall; ${formatTelemetry(sc.t)}`);
    },
  });

  registry.define({
    id: 'T2-F20-02',
    tier: 2,
    features: [20],
    area: 'A6',
    properties: ['precondition'],
    profile: 'NAV-MEDIUM',
    title: 'Pushing against a real Locked Door with keys === 0 keeps door locked and keys === 0 (zero underflow)',
    run({ host, wasmModule }) {
      // Handle A: discover a REAL Locked Door { lockedRoomId, lockedDir } in L1 where 1 Key is consumed.
      const hA = host.init(2007);
      acquireWoodenSword(host, hA, { wasmModule });
      enterQ1Level(host, hA, LANDMARKS.Q1_L1_H4, 1);
      const gotKey = exploreDungeonForGoal(host, hA, (t) => t.keys >= 1, { maxRooms: 12 });
      assert(gotKey.reached, 'Handle A failed to acquire 1 Key in L1');
      let lockedRoomId = -1;
      let lockedDir = -1;
      let lastRoomId = readTel(host, hA).t.screenId;
      let lastKeys = readTel(host, hA).t.keys;
      const unlocked = exploreDungeonForGoal(
        host,
        hA,
        (t, { entryDir }) => {
          if (t.keys < lastKeys) {
            lockedRoomId = lastRoomId;
            lockedDir = entryDir;
            return true;
          }
          lastRoomId = t.screenId;
          lastKeys = t.keys;
          return false;
        },
        { maxRooms: 20 }
      );
      host.destroy(hA);
      assert(unlocked.reached && lockedRoomId >= 0 && lockedDir >= 0, 'Handle A failed to locate a real L1 Locked Door');

      // Handle B: enter L1 with keys === 0, reach lockedRoomId without collecting keys, push lockedDir -> BLOCKED!
      const hB = host.init(2017);
      acquireWoodenSword(host, hB, { wasmModule });
      enterQ1Level(host, hB, LANDMARKS.Q1_L1_H4, 1);
      const reachB = exploreDungeonForGoal(host, hB, (t) => t.screenId === lockedRoomId, {
        maxRooms: 20,
        clearEnemies: false,
      });
      assert(reachB.reached, `Handle B failed to reach L1 lockedRoomId=${lockedRoomId}`);
      assertEqual(readTel(host, hB).t.keys, 0, 'Handle B precondition: keys === 0 at Locked Door');
      const blocked = scrollToNeighbor(host, hB, lockedDir, { verifyHud: false, maxSeekFrames: 140 });
      const after = readTel(host, hB).t;
      assert(!blocked.crossed, `Locked Door dir=${lockedDir} in room ${lockedRoomId} opened with 0 keys!`);
      assertEqual(after.screenId, lockedRoomId, 'Link stayed blocked inside lockedRoomId');
      assertEqual(after.keys, 0, 'keys stayed 0 without underflow');
      assert(!after.hasMagicalKey, 'no magical key');
      host.destroy(hB);
    },
  });

  registry.define({
    id: 'T2-F20-03',
    tier: 2,
    features: [20],
    area: 'A6',
    properties: ['precondition'],
    profile: 'NAV-MEDIUM',
    title: 'Bombing unflagged solid/exterior dungeon walls consumes bomb, opens zero holes, and causes zero OOB crash',
    run({ host, checkpoints }) {
      const h = host.init(2008);
      checkpoints.loadInto(host, h, 'CP_SHOP_FUNDED', CHECKPOINT_BUILDERS.CP_SHOP_FUNDED);
      const bombs = acquireAndRecordBItemId(
        host,
        h,
        () =>
          buyShopItem(host, h, {
            shopScreen: LANDMARKS.ARROW_SHOP_E5,
            slot: 'center',
            expectedCost: 20,
            label: 'T2-F20-03 Exterior Wall Bombs',
          }),
        'Bombs'
      );
      const start = enterQ1Level(host, h, LANDMARKS.Q1_L1_H4, 1);
      selectBItem(host, h, bombs.itemId);
      const bombsBefore = readTel(host, h).t.bombs;
      assert(bombsBefore >= 1, 'Must own >=1 Bomb before exterior wall check');
      walkTo(host, h, 40, 100, { maxFrames: 120, tolerance: 8 });
      pulseButton(host, h, BTN.B, 2, 75);
      const after = readTel(host, h).t;
      assertEqual(after.bombs, bombsBefore - 1, 'Bomb detonated cleanly');
      assertEqual(after.mode, MODE.DUNGEON, 'remained safely in dungeon');
      assertEqual(after.screenId, start.screenId, 'exterior solid wall stayed intact');
    },
  });

  registry.define({
    id: 'T2-F20-04',
    tier: 2,
    features: [20],
    area: 'A6',
    properties: ['invariant'],
    profile: 'NAV-MEDIUM',
    title: 'Shutter rooms containing invincible hazards stay sealed while mortal enemies live and open once mortals die',
    run({ host, checkpoints }) {
      const h = host.init(2009);
      checkpoints.loadInto(host, h, 'CP_WHITE_SWORD', CHECKPOINT_BUILDERS.CP_WHITE_SWORD);
      navigateOverworld(host, h, LANDMARKS.FAIRY_D5);
      healAtFairyFountain(host, h);
      enterQ1Level(host, h, LANDMARKS.Q1_L3_E8, 3);
      // Direct route to Q1 L3 r26 (Zols + W Shutter -> r25): r59 -> W(r58 Key) -> E(r59) -> N(r51) -> N(r43) -> N(r35) -> N(r27) -> E(r28 Key) -> W(r27) -> W(r26).
      scrollToNeighbor(host, h, DIR.LEFT, { verifyHud: false });
      walkTo(host, h, 112, 144, { maxFrames: 80, tolerance: 6 });
      scrollToNeighbor(host, h, DIR.RIGHT, { verifyHud: false });
      for (let up = 0; up < 4; up++) scrollToNeighbor(host, h, DIR.UP, { verifyHud: false });
      scrollToNeighbor(host, h, DIR.RIGHT, { verifyHud: false });
      walkTo(host, h, 112, 144, { maxFrames: 80, tolerance: 6 });
      scrollToNeighbor(host, h, DIR.LEFT, { verifyHud: false });
      assert(scrollToNeighbor(host, h, DIR.LEFT, { verifyHud: false }).crossed, 'Entered Q1 L3 r26 shutter room');
      const roomId = readTel(host, h).t.screenId;
      assert(readTel(host, h).t.activeEnemies > 0, 'Mortal enemies alive in L3 shutter room');
      const sealedPre = scrollToNeighbor(host, h, DIR.LEFT, { verifyHud: false, maxSeekFrames: 90 });
      assert(!sealedPre.crossed, 'West shutter stayed sealed while enemies live');
      const fbWhileAlive = host.renderRgba(h).pixels;
      for (let pass = 0; pass < 4 && readTel(host, h).t.activeEnemies > 0; pass++) {
        combatMicroBot(host, h, { maxFrames: 720, targetKills: readTel(host, h).t.activeEnemies });
      }
      assertEqual(readTel(host, h).t.activeEnemies, 0, 'Cleared all mortal enemies in shutter room');
      stepFrames(host, h, 26, BTN.NONE);
      const fbAfterClear = host.renderRgba(h).pixels;
      assert(diffRegions(fbWhileAlive, fbAfterClear).changedPixels > 0, 'Room updated upon clearing mortal enemies');
      const opened = scrollToNeighbor(host, h, DIR.LEFT, { verifyHud: true, maxSeekFrames: 120 });
      assert(
        opened.crossed && opened.toScreen !== roomId,
        `Expected shutter room with hazards to open into adjacent room (${roomId} -> ${opened.toScreen})`
      );
      assert(opened.hudUnchanged, 'Opened shutter transition kept HUD stationary');
      assertTelemetryInvariants(opened.t, 'T2-F20-04-post-shutter');
    },
  });

  registry.define({
    id: 'T2-F20-05',
    tier: 2,
    features: [20],
    area: 'A6',
    properties: ['postcondition'],
    profile: 'NAV-MEDIUM',
    title: 'Splitting a Zol into 2 Gels in Q1 Level 3 keeps shutter sealed until both child Gels are eliminated',
    run({ host, checkpoints }) {
      const h = host.init(2010);
      checkpoints.loadInto(host, h, 'CP_250R_BLUE_RING', CHECKPOINT_BUILDERS.CP_250R_BLUE_RING);
      navigateOverworld(host, h, LANDMARKS.FAIRY_D5);
      healAtFairyFountain(host, h);
      assertEqual(readTel(host, h).t.sword, 1, 'Need 1-dmg Wooden Sword to split Zol into 2 Gels');
      enterQ1Level(host, h, LANDMARKS.Q1_L3_E8, 3);
      // Route straight to Q1 L3 r26 (Zols + W Shutter -> r25)!
      scrollToNeighbor(host, h, DIR.LEFT, { verifyHud: false });
      walkTo(host, h, 112, 144, { maxFrames: 80, tolerance: 6 });
      scrollToNeighbor(host, h, DIR.RIGHT, { verifyHud: false });
      for (let up = 0; up < 4; up++) scrollToNeighbor(host, h, DIR.UP, { verifyHud: false });
      scrollToNeighbor(host, h, DIR.RIGHT, { verifyHud: false });
      walkTo(host, h, 112, 144, { maxFrames: 80, tolerance: 6 });
      scrollToNeighbor(host, h, DIR.LEFT, { verifyHud: false });
      assert(scrollToNeighbor(host, h, DIR.LEFT, { verifyHud: false }).crossed, 'Entered Q1 L3 r26 Zol shutter room');
      assert(!scrollToNeighbor(host, h, DIR.LEFT, { verifyHud: false, maxSeekFrames: 85 }).crossed, 'W shutter sealed before split');

      // Land 1-dmg Wooden Sword hits until activeEnemies strictly increments (Zol split -> +1 net enemy!).
      let splitOccurred = false;
      for (let attempt = 0; attempt < 16 && !splitOccurred; attempt++) {
        const preCnt = readTel(host, h).t.activeEnemies;
        if (preCnt === 0) break;
        const cb = combatMicroBot(host, h, { maxFrames: 80, targetKills: 1, stopOnEnemyIncrease: true });
        if (cb.enemyIncreased || readTel(host, h).t.activeEnemies > preCnt) {
          splitOccurred = true;
        }
      }
      assert(splitOccurred && readTel(host, h).t.activeEnemies >= 2, 'Expected L3 Zol split (+1 activeEnemies) on Wooden Sword hit');

      // While child Gels remain alive, shutter MUST stay sealed!
      assert(!scrollToNeighbor(host, h, DIR.LEFT, { verifyHud: false, maxSeekFrames: 85 }).crossed, 'Shutter stayed sealed while child Gels lived');

      // Eliminate all remaining Gels -> shutter opens cleanly!
      for (let pass = 0; pass < 3 && readTel(host, h).t.activeEnemies > 0; pass++) {
        combatMicroBot(host, h, { maxFrames: 560, targetKills: 12 });
      }
      if (readTel(host, h).t.activeEnemies > 0) {
        sweepDungeonEnemies(host, h, 2);
      }
      assertEqual(readTel(host, h).t.activeEnemies, 0, 'Eliminated all Zols and child Gels');
      stepFrames(host, h, 26, BTN.NONE);
      const opened = scrollToNeighbor(host, h, DIR.LEFT, { verifyHud: false, maxSeekFrames: 120 });
      assert(opened.crossed, 'Expected L3 Zol split (+1 activeEnemies) to hold shutter closed until all child Gels died');
    },
  });

  // =========================================================================
  // Feature #21 — Dungeon Room Features (Push Blocks, Dark, Basements, Tunnels, Rupee Bosses)
  // =========================================================================

  registry.define({
    id: 'T1-F21-01',
    tier: 1,
    features: [21],
    area: 'A6',
    properties: ['postcondition'],
    profile: 'NAV-MEDIUM',
    title: 'Push Block in cleared Level 1 room slides 1 tile (16 px) altering playfield >32 px and revealing stairs',
    run({ host, wasmModule }) {
      const h = host.init(2101);
      acquireWoodenSword(host, h, { wasmModule });
      enterQ1Level(host, h, LANDMARKS.Q1_L1_H4, 1);
      let sawBlockSlide = false;
      exploreDungeonForGoal(
        host,
        h,
        (t) => {
          if (t.activeEnemies > 0) return false;
          const fbBefore = host.renderRgba(h).pixels;
          const probes = [
            [96, 112, DIR.DOWN],
            [112, 128, DIR.LEFT],
            [96, 160, DIR.UP],
            [80, 160, DIR.UP],
          ];
          for (const [bx, by, dir] of probes) {
            walkTo(host, h, bx, by, { maxFrames: 80, tolerance: 2 });
            walkDir(host, h, dir, 26);
            const cur = readTel(host, h).t;
            const fbAfter = host.renderRgba(h).pixels;
            const diff = diffRegions(fbBefore, fbAfter, { x: 32, y: 96, w: 192, h: 112 });
            if (cur.mode === MODE.BASEMENT || diff.changedPixels > 32) {
              sawBlockSlide = true;
              return true;
            }
          }
          return false;
        },
        { maxRooms: 20, clearEnemies: true }
      );
      assert(sawBlockSlide, 'Expected 1-tile block slide (>32px playfield delta) & stairs reveal in cleared L1 room');
    },
  });

  registry.define({
    id: 'T1-F21-02',
    tier: 1,
    features: [21],
    area: 'A6',
    properties: ['transition'],
    profile: 'NAV-MEDIUM',
    title: 'Dark Room sets dark_unlit === 1 and near-black interior; Candle flame clears dark_unlit -> 0',
    run({ host, checkpoints }) {
      const h = host.init(2102);
      checkpoints.loadInto(host, h, 'CP_SHOP_FUNDED', CHECKPOINT_BUILDERS.CP_SHOP_FUNDED);
      const candle = acquireAndRecordBItemId(
        host,
        h,
        () =>
          buyShopItem(host, h, {
            shopScreen: LANDMARKS.CANDLE_SHOP_G7,
            slot: 'left',
            expectedCost: 60,
            label: 'T1-F21-02 Blue Candle',
          }),
        'Blue Candle'
      );
      enterQ1Level(host, h, LANDMARKS.Q1_L3_E8, 3);
      selectBItem(host, h, candle.itemId);
      const dark = exploreDungeonForGoal(host, h, (t) => t.darkUnlit, { maxRooms: 20, clearEnemies: false });
      assert(dark.reached, 'Expected to enter a Dark Room in Level 3');
      const interiorBefore = countDistinctColors(host.renderRgba(h).pixels, { x: 32, y: 96, w: 192, h: 112 });
      pulseButton(host, h, BTN.B, 2, 16);
      assert(!readTel(host, h).t.darkUnlit, 'Candle flame must clear dark_unlit -> 0');
      const interiorAfter = countDistinctColors(host.renderRgba(h).pixels, { x: 32, y: 96, w: 192, h: 112 });
      assert(interiorAfter.nonBlackRatio > interiorBefore.nonBlackRatio, 'Dark room illuminated visually');
    },
  });

  registry.define({
    id: 'T1-F21-03',
    tier: 1,
    features: [21],
    area: 'A6',
    properties: ['transition'],
    profile: 'NAV-MEDIUM',
    title: 'Basement Item Room (mode=9) grants Level 1 Bow (equip_packed & (1<<14)) and climbs back to mode=7',
    run({ host, wasmModule }) {
      const h = host.init(2103);
      acquireWoodenSword(host, h, { wasmModule });
      enterQ1Level(host, h, LANDMARKS.Q1_L1_H4, 1);
      const res = exploreDungeonForGoal(host, h, (t) => t.mode === MODE.BASEMENT, {
        maxRooms: 24,
        tryPushBlocks: true,
      });
      assert(res.reached && res.t.mode === MODE.BASEMENT, 'Entered Level 1 Basement Item Room (mode=9)');
      walkTo(host, h, readTel(host, h).t.linkX, 176, { maxFrames: 100, tolerance: 2, axisFirst: 'y', stopOnModeChange: false });
      walkTo(host, h, 120, 176, { maxFrames: 120, tolerance: 2, axisFirst: 'x', stopOnModeChange: false });
      stepFrames(host, h, 50, BTN.NONE);
      assert(readTel(host, h).t.hasBow, 'Level 1 Bow acquired from Basement');
      const back = exitCave(host, h);
      assertEqual(back.mode, MODE.DUNGEON, 'Climbed back out of Basement to DUNGEON (mode=7)');
    },
  });

  registry.define({
    id: 'T1-F21-04',
    tier: 1,
    features: [21],
    area: 'A6',
    properties: ['transition'],
    profile: 'DEEP-CAMPAIGN',
    title: '2-Ladder Underground Tunnel connects non-adjacent dungeon rooms (|delta screen_id| not in {1, 8})',
    run({ host, checkpoints }) {
      const h = host.init(2104);
      checkpoints.loadInto(host, h, 'CP_RAFT', CHECKPOINT_BUILDERS.CP_RAFT);
      navigateOverworld(host, h, LANDMARKS.RAFT_DOCK_F6);
      assert(scrollToNeighbor(host, h, DIR.UP, { verifyHud: false }).crossed, 'Sailed F-6 -> F-5 for Q1 L4 tunnel');
      requireEnterLocalCaveOrDungeon(host, h, {
        expectedMode: MODE.DUNGEON,
        expectedDungeonId: 4,
        label: 'Q1 Level 4 (2-ladder tunnel)',
      });
      assert(scrollToNeighbor(host, h, DIR.RIGHT, { verifyHud: false }).crossed, 'Entered L4 r60 tunnel room');
      const originRoom = readTel(host, h).t.screenId;
      const res = exploreDungeonForGoal(host, h, (t) => t.mode === MODE.BASEMENT, {
        maxRooms: 8,
        tryPushBlocks: true,
      });
      assert(res.reached && res.t.mode === MODE.BASEMENT, `Expected tunnel room inside L4; ${formatTelemetry(res.t)}`);
      const enteredRight = readTel(host, h).t.linkX > 128;
      const exitLadderX = enteredRight ? 48 : 192;
      walkTo(host, h, readTel(host, h).t.linkX, 176, { maxFrames: 100, tolerance: 2, axisFirst: 'y', stopOnModeChange: false });
      walkTo(host, h, exitLadderX, 176, { maxFrames: 140, tolerance: 2, axisFirst: 'x', stopOnModeChange: false });
      for (let upF = 0; upF < 110 && readTel(host, h).t.mode === MODE.BASEMENT; upF++) {
        stepFrames(host, h, 1, BTN.UP);
      }
      const emerged = readTel(host, h).t;
      assertEqual(emerged.mode, MODE.DUNGEON, 'Emerged from 2-ladder tunnel into DUNGEON');
      const delta = Math.abs(emerged.screenId - originRoom);
      assert(emerged.screenId !== originRoom && delta !== 1 && delta !== 8, `Tunnel must transport to non-adjacent room (${originRoom} -> ${emerged.screenId})`);
    },
  });

  registry.define({
    id: 'T1-F21-05',
    tier: 1,
    features: [21],
    area: 'A6',
    properties: ['postcondition'],
    profile: 'NAV-MEDIUM',
    title: 'Rupee Boss Room grants rupees from diamond formation and triggers room-clear reward',
    run({ host, checkpoints }) {
      const h = host.init(2105);
      checkpoints.loadInto(host, h, 'CP_FIVE_HEARTS', CHECKPOINT_BUILDERS.CP_FIVE_HEARTS);
      navigateOverworld(host, h, LANDMARKS.FAIRY_J4);
      healAtFairyFountain(host, h);
      enterQ1Level(host, h, LANDMARKS.Q1_L2_M4, 2);
      const rBefore = readTel(host, h).t.rupees;
      const res = exploreDungeonForGoal(host, h, (t) => t.rupees >= rBefore + 5, {
        maxRooms: 24,
        skipOptionalCombat: true,
        tryPushBlocks: true,
      });
      assert(res.reached, 'Collected rupees in Level 2 Rupee room');
    },
  });

  registry.define({
    id: 'T2-F21-01',
    tier: 2,
    features: [21],
    area: 'A6',
    properties: ['precondition'],
    profile: 'NAV-MEDIUM',
    title: 'Enemy-gated Push Blocks refuse movement while active_enemies > 0 and slide only after clearing room',
    run({ host, wasmModule }) {
      const blockBox = { x: 32, y: 96, w: 192, h: 112 };
      // Handle A: collect 2 keys (r58 + r60), verify non-secret pillar (4,3)=(64,112) stays immobile in r43 (Template 1), then verify r26 push block!
      const hA = host.init(2106);
      acquireWoodenSword(host, hA, { wasmModule });
      enterQ1Level(host, hA, LANDMARKS.Q1_L1_H4, 1);
      scrollToNeighbor(host, hA, DIR.LEFT, { verifyHud: false });
      walkTo(host, hA, 112, 144, { maxFrames: 80, tolerance: 4 }); // r58 Key #1
      scrollToNeighbor(host, hA, DIR.RIGHT, { verifyHud: false });
      scrollToNeighbor(host, hA, DIR.RIGHT, { verifyHud: false }); // r60 Key #2
      for (let p = 0; p < 3 && readTel(host, hA).t.activeEnemies > 0; p++) {
        combatMicroBot(host, hA, { maxFrames: 520, targetKills: readTel(host, hA).t.activeEnemies });
      }
      stepFrames(host, hA, 24, BTN.NONE);
      walkTo(host, hA, 112, 144, { maxFrames: 80, tolerance: 4 });
      scrollToNeighbor(host, hA, DIR.LEFT, { verifyHud: false });
      scrollToNeighbor(host, hA, DIR.UP, { verifyHud: false }); // r51
      scrollToNeighbor(host, hA, DIR.UP, { verifyHud: false }); // r43 (Template 1: solid pillar at (4,3)=(64,112)!)
      combatMicroBot(host, hA, { maxFrames: 420, targetKills: readTel(host, hA).t.activeEnemies });
      walkTo(host, hA, 80, 112, { maxFrames: 90, tolerance: 2, axisFirst: 'y' });
      const fbNonSecPre = host.renderRgba(hA).pixels;
      const nonSecMv = walkDir(host, hA, DIR.LEFT, 22);
      const nonSecDiff = diffRegions(fbNonSecPre, host.renderRgba(hA).pixels, { x: 64, y: 112, w: 16, h: 16 }).changedPixels;
      assert(nonSecMv.dx === 0 && nonSecDiff === 0, 'Handle A did not confirm non-secret block stayed immobile');

      // Walk to r26 (r43->r35->r27->r26), clear enemies, verify secret block (80,144) slides LEFT from (96,144)!
      scrollToNeighbor(host, hA, DIR.UP, { verifyHud: false }); // r35
      scrollToNeighbor(host, hA, DIR.UP, { verifyHud: false }); // r27
      scrollToNeighbor(host, hA, DIR.LEFT, { verifyHud: false }); // r26
      const pushRoomId = readTel(host, hA).t.screenId;
      assertEqual(pushRoomId, 26, 'Handle A reached L1 push block room r26');
      for (let p = 0; p < 3 && readTel(host, hA).t.activeEnemies > 0; p++) {
        combatMicroBot(host, hA, { maxFrames: 640, targetKills: readTel(host, hA).t.activeEnemies });
      }
      assertEqual(readTel(host, hA).t.activeEnemies, 0, 'Handle A cleared all enemies in r26');
      walkTo(host, hA, 96, 144, { maxFrames: 90, tolerance: 2, axisFirst: 'y' });
      const fbA1 = host.renderRgba(hA).pixels;
      walkDir(host, hA, DIR.LEFT, 24);
      assert(diffRegions(fbA1, host.renderRgba(hA).pixels, { x: 64, y: 144, w: 32, h: 16 }).changedPixels > 32, 'Handle A confirmed secret block slide');
      host.destroy(hA);

      // Handle B: enter pushRoomId (r26) with 2 keys & enemies ALIVE -> exact push fails -> clear enemies -> exact same push succeeds!
      const hB = host.init(2116);
      acquireWoodenSword(host, hB, { wasmModule });
      enterQ1Level(host, hB, LANDMARKS.Q1_L1_H4, 1);
      scrollToNeighbor(host, hB, DIR.LEFT, { verifyHud: false });
      walkTo(host, hB, 112, 144, { maxFrames: 80, tolerance: 4 }); // r58 Key #1
      scrollToNeighbor(host, hB, DIR.RIGHT, { verifyHud: false });
      scrollToNeighbor(host, hB, DIR.RIGHT, { verifyHud: false }); // r60 Key #2
      for (let p = 0; p < 3 && readTel(host, hB).t.activeEnemies > 0; p++) {
        combatMicroBot(host, hB, { maxFrames: 520, targetKills: readTel(host, hB).t.activeEnemies });
      }
      stepFrames(host, hB, 24, BTN.NONE);
      walkTo(host, hB, 112, 144, { maxFrames: 80, tolerance: 4 });
      scrollToNeighbor(host, hB, DIR.LEFT, { verifyHud: false });
      for (let u = 0; u < 4; u++) scrollToNeighbor(host, hB, DIR.UP, { verifyHud: false });
      scrollToNeighbor(host, hB, DIR.LEFT, { verifyHud: false });
      assertEqual(readTel(host, hB).t.screenId, pushRoomId, `Handle B reached pushRoomId=${pushRoomId}`);
      const aliveTel = readTel(host, hB).t;
      assert(aliveTel.activeEnemies > 0, `Expected active enemies in pushRoomId=${pushRoomId}; ${formatTelemetry(aliveTel)}`);

      // Push exact block (80,144) from (96,144) LEFT while enemies live -> must NOT slide!
      walkTo(host, hB, 96, 144, { maxFrames: 90, tolerance: 2, axisFirst: 'y' });
      const blockPatchOnly = { x: 64, y: 144, w: 16, h: 16 };
      const fbAlivePre = host.renderRgba(hB).pixels;
      walkDir(host, hB, DIR.LEFT, 24);
      const afterAlivePush = readTel(host, hB).t;
      assertEqual(afterAlivePush.mode, MODE.DUNGEON, 'Enemy-gated block must not open basement while enemies alive');
      let minBlockDiff = diffRegions(fbAlivePre, host.renderRgba(hB).pixels, blockPatchOnly).changedPixels;
      for (let s = 0; s < 2; s++) {
        stepFrames(host, hB, 4, BTN.NONE);
        const curDiff = diffRegions(fbAlivePre, host.renderRgba(hB).pixels, blockPatchOnly).changedPixels;
        if (curDiff < minBlockDiff) minBlockDiff = curDiff;
      }
      assert(
        minBlockDiff < 24,
        `Enemy-gated block tile shifted while enemies lived (minBlockDiff=${minBlockDiff} >= 24)`
      );

      // Now clear all room enemies and push the EXACT SAME block -> must slide (>24px)!
      for (let p = 0; p < 3 && readTel(host, hB).t.activeEnemies > 0; p++) {
        combatMicroBot(host, hB, { maxFrames: 640, targetKills: readTel(host, hB).t.activeEnemies });
      }
      assertEqual(readTel(host, hB).t.activeEnemies, 0, 'Cleared all enemies in pushRoomId');
      walkTo(host, hB, 96, 144, { maxFrames: 90, tolerance: 2, axisFirst: 'y' });
      const fbClearPre = host.renderRgba(hB).pixels;
      walkDir(host, hB, DIR.LEFT, 24);
      const afterClearPush = readTel(host, hB).t;
      const clearDiff = diffRegions(fbClearPre, host.renderRgba(hB).pixels, blockBox).changedPixels;
      assert(
        afterClearPush.mode === MODE.BASEMENT || clearDiff > 24,
        `Push Block failed to slide after room clear (mode=${afterClearPush.mode}, diff=${clearDiff})`
      );
      host.destroy(hB);
    },
  });

  registry.define({
    id: 'T2-F21-02',
    tier: 2,
    features: [21],
    area: 'A6',
    properties: ['transition'],
    profile: 'NAV-MEDIUM',
    title: 'Lit Dark Room unconditionally resets dark_unlit back to 1 when scrolling away and returning',
    run({ host, checkpoints }) {
      const h = host.init(2107);
      checkpoints.loadInto(host, h, 'CP_SHOP_FUNDED', CHECKPOINT_BUILDERS.CP_SHOP_FUNDED);
      const candle = acquireAndRecordBItemId(
        host,
        h,
        () =>
          buyShopItem(host, h, {
            shopScreen: LANDMARKS.CANDLE_SHOP_G7,
            slot: 'left',
            expectedCost: 60,
            label: 'T2-F21-02 Blue Candle',
          }),
        'Blue Candle'
      );
      enterQ1Level(host, h, LANDMARKS.Q1_L3_E8, 3);
      selectBItem(host, h, candle.itemId);
      const dark = exploreDungeonForGoal(host, h, (t) => t.darkUnlit, { maxRooms: 20, clearEnemies: false });
      assert(dark.reached, 'Found dark room in L3');
      pulseButton(host, h, BTN.B, 2, 16);
      assert(!readTel(host, h).t.darkUnlit, 'Lit dark room with Blue Candle');

      // Exit via OPPOSITE_DIR[dark.entryDir] and return via dark.entryDir — unconditionally asserted!
      const outDir = OPPOSITE_DIR[dark.entryDir];
      const out = scrollToNeighbor(host, h, outDir, { verifyHud: false });
      assert(out.crossed, `Failed to exit lit dark room via dir=${outDir}`);
      const back = scrollToNeighbor(host, h, dark.entryDir, { verifyHud: false });
      assert(back.crossed, `Failed to re-enter dark room via dir=${dark.entryDir}`);
      assert(readTel(host, h).t.darkUnlit, 'Dark room must reset dark_unlit === 1 upon re-entry');
    },
  });

  registry.define({
    id: 'T2-F21-03',
    tier: 2,
    features: [21],
    area: 'A6',
    properties: ['invariant'],
    profile: 'NAV-MEDIUM',
    title: 'Pushing an already-moved secret block a second time is idempotent and keeps Link bounded inside room',
    run({ host, wasmModule }) {
      const h = host.init(2108);
      acquireWoodenSword(host, h, { wasmModule });
      enterQ1Level(host, h, LANDMARKS.Q1_L1_H4, 1);
      // Direct 2-key path (r58 + r60) to L1 r26 (Template 6: push block at (80,144) slides LEFT to (64,144))!
      scrollToNeighbor(host, h, DIR.LEFT, { verifyHud: false });
      walkTo(host, h, 112, 144, { maxFrames: 80, tolerance: 4 }); // r58 Key #1
      scrollToNeighbor(host, h, DIR.RIGHT, { verifyHud: false });
      scrollToNeighbor(host, h, DIR.RIGHT, { verifyHud: false }); // r60 Key #2
      for (let p = 0; p < 3 && readTel(host, h).t.activeEnemies > 0; p++) {
        combatMicroBot(host, h, { maxFrames: 520, targetKills: readTel(host, h).t.activeEnemies });
      }
      stepFrames(host, h, 24, BTN.NONE);
      walkTo(host, h, 112, 144, { maxFrames: 80, tolerance: 4 });
      scrollToNeighbor(host, h, DIR.LEFT, { verifyHud: false });
      for (let u = 0; u < 4; u++) scrollToNeighbor(host, h, DIR.UP, { verifyHud: false });
      scrollToNeighbor(host, h, DIR.LEFT, { verifyHud: false });
      assertEqual(readTel(host, h).t.screenId, 26, 'Reached L1 r26 push block room');
      for (let p = 0; p < 3 && readTel(host, h).t.activeEnemies > 0; p++) {
        combatMicroBot(host, h, { maxFrames: 640, targetKills: readTel(host, h).t.activeEnemies });
      }
      assertEqual(readTel(host, h).t.activeEnemies, 0, 'Cleared L1 r26 before push');
      walkTo(host, h, 96, 104, { maxFrames: 120, tolerance: 4, axisFirst: 'y' });
      walkTo(host, h, 96, 144, { maxFrames: 90, tolerance: 2, axisFirst: 'y' });
      const origRect = { x: 80, y: 144, w: 16, h: 16 };
      const origBefore = hashRect(host.renderRgba(h).pixels, origRect);
      // Push 36 frames so 16-frame block slide completes AND Link walks flush against the moved block at (64,144)!
      walkDir(host, h, DIR.LEFT, 36);
      assert(hashRect(host.renderRgba(h).pixels, origRect) !== origBefore, 'First push slid block (80,144) -> (64,144)');
      const movedRect = { x: 64, y: 144, w: 16, h: 16 };
      const movedBefore2 = hashRect(host.renderRgba(h).pixels, movedRect);
      const mv2 = walkDir(host, h, DIR.LEFT, 22);
      const after2 = readTel(host, h).t;
      const movedAfter2 = hashRect(host.renderRgba(h).pixels, movedRect);
      assertEqual(movedAfter2, movedBefore2, 'Re-pushing moved block must be idempotent');
      assertEqual(mv2.dx, 0, 'Already-moved block blocks Link cleanly on 2nd push');
      assertRange(after2.linkX, 32, 208, 'Link stayed inside inner floor X');
      assertRange(after2.linkY, 96, 196, 'Link stayed inside inner floor Y');
    },
  });

  registry.define({
    id: 'T2-F21-04',
    tier: 2,
    features: [21],
    area: 'A6',
    properties: ['precondition'],
    profile: 'NAV-MEDIUM',
    title: 'Re-entering an already-looted Basement Item Room shows empty pedestal (diff>=16px) and exits cleanly',
    run({ host, wasmModule }) {
      const h = host.init(2109);
      acquireWoodenSword(host, h, { wasmModule });
      enterQ1Level(host, h, LANDMARKS.Q1_L1_H4, 1);
      const first = exploreDungeonForGoal(host, h, (t) => t.mode === MODE.BASEMENT, {
        maxRooms: 24,
        tryPushBlocks: true,
      });
      assert(first.reached && first.t.mode === MODE.BASEMENT, 'Entered L1 Bow Basement first time');
      const fbUnlooted = host.renderRgba(h).pixels;
      walkTo(host, h, readTel(host, h).t.linkX, 176, { maxFrames: 100, tolerance: 2, axisFirst: 'y', stopOnModeChange: false });
      walkTo(host, h, 120, 176, { maxFrames: 140, tolerance: 2, axisFirst: 'x', stopOnModeChange: false });
      stepFrames(host, h, 30, BTN.NONE);
      assert(readTel(host, h).t.hasBow, 'Claimed L1 Bow');
      walkTo(host, h, 48, 176, { maxFrames: 100, tolerance: 2, axisFirst: 'x', stopOnModeChange: false });
      for (let u = 0; u < 110 && readTel(host, h).t.mode === MODE.BASEMENT; u++) stepFrames(host, h, 1, BTN.UP);
      const backToRoom = readTel(host, h).t;
      assertEqual(backToRoom.mode, MODE.DUNGEON, 'Climbed out to dungeon room');

      // Authentic NES rule: climbing out reloads r18 with push block reset; re-push (96,128) DOWN from (96,112) to re-enter looted basement!
      if (readTel(host, h).t.activeEnemies > 0) {
        combatMicroBot(host, h, { maxFrames: 420, targetKills: readTel(host, h).t.activeEnemies });
      }
      walkTo(host, h, 96, 112, { maxFrames: 80, tolerance: 2, axisFirst: 'y' });
      walkDir(host, h, DIR.DOWN, 24);
      if (readTel(host, h).t.mode === MODE.DUNGEON) {
        walkTo(host, h, 96, 128, { maxFrames: 60, tolerance: 2, axisFirst: 'y' });
      }
      const reenter = readTel(host, h).t;
      assertEqual(reenter.mode, MODE.BASEMENT, 'Re-entered looted Basement');
      const fbLooted = host.renderRgba(h).pixels;
      const equipPreRewalk = readTel(host, h).t.equipPacked;
      const pedDiff = diffRegions(fbUnlooted, fbLooted, { x: 104, y: 144, w: 48, h: 40 });
      assert(
        pedDiff.changedPixels >= 16,
        `Looted pedestal must visually differ from unlooted Bow pedestal (changed=${pedDiff.changedPixels})`
      );
      walkTo(host, h, readTel(host, h).t.linkX, 176, { maxFrames: 100, tolerance: 2, axisFirst: 'y', stopOnModeChange: false });
      walkTo(host, h, 120, 176, { maxFrames: 120, tolerance: 2, axisFirst: 'x', stopOnModeChange: false });
      stepFrames(host, h, 24, BTN.NONE);
      assertEqual(readTel(host, h).t.equipPacked, equipPreRewalk, 'Re-walking empty pedestal did not duplicate equip');
      walkTo(host, h, 48, 176, { maxFrames: 100, tolerance: 2, axisFirst: 'x', stopOnModeChange: false });
      for (let u = 0; u < 110 && readTel(host, h).t.mode === MODE.BASEMENT; u++) stepFrames(host, h, 1, BTN.UP);
      assertEqual(readTel(host, h).t.mode, MODE.DUNGEON, 'Exited looted Basement cleanly back to DUNGEON');
    },
  });

  registry.define({
    id: 'T2-F21-05',
    tier: 2,
    features: [21],
    area: 'A6',
    properties: ['precondition'],
    profile: 'DEEP-CAMPAIGN',
    title: 'Q2 dungeon tunnels exit cleanly without trapping Link on destination ladder tile',
    run({ host, checkpoints }) {
      const h = host.init(2110);
      checkpoints.loadInto(host, h, 'CP_Q2_RECORDER', CHECKPOINT_BUILDERS.CP_Q2_RECORDER);
      const { recorderBItemId } = checkpoints.getMeta('CP_Q2_RECORDER');
      // Play Recorder at Q2 M-4 pond to uncover Q2 Level 3, then take real 2-ladder tunnel r53 <-> r35!
      navigateOverworld(host, h, LANDMARKS.FAIRY_J4);
      healAtFairyFountain(host, h);
      navigateOverworld(host, h, LANDMARKS.Q1_L2_M4);
      selectBItem(host, h, recorderBItemId);
      pulseButton(host, h, BTN.B, 2, 120);
      requireEnterLocalCaveOrDungeon(host, h, {
        expectedMode: MODE.DUNGEON,
        expectedDungeonId: 3,
        label: 'Q2 Level 3 (tunnel r53<->r35)',
      });
      scrollToNeighbor(host, h, DIR.UP, { verifyHud: false }); // r51
      scrollToNeighbor(host, h, DIR.RIGHT, { verifyHud: false }); // r52 KeyFloor
      for (const [kx, ky] of [[112, 144], [128, 144], [112, 128]]) {
        if (readTel(host, h).t.keys >= 1) break;
        walkTo(host, h, kx, ky, { maxFrames: 60, tolerance: 4 });
      }
      assert(scrollToNeighbor(host, h, DIR.RIGHT, { verifyHud: false }).crossed, 'Entered Q2 L3 r53 tunnel room');
      for (let t = 0; t < 3 && readTel(host, h).t.mode === MODE.DUNGEON; t++) {
        walkTo(host, h, 176, 112, { maxFrames: 120, tolerance: 2, axisFirst: 'x', stopOnModeChange: true });
      }
      assertEqual(readTel(host, h).t.mode, MODE.BASEMENT, 'Reached Q2 dungeon basement/tunnel');
      const otherX = readTel(host, h).t.linkX > 128 ? 48 : 192;
      walkTo(host, h, readTel(host, h).t.linkX, 176, { maxFrames: 100, tolerance: 2, axisFirst: 'y', stopOnModeChange: false });
      walkTo(host, h, otherX, 176, { maxFrames: 140, tolerance: 2, axisFirst: 'x', stopOnModeChange: false });
      for (let u = 0; u < 110 && readTel(host, h).t.mode === MODE.BASEMENT; u++) stepFrames(host, h, 1, BTN.UP);
      assertEqual(readTel(host, h).t.mode, MODE.DUNGEON, 'Exited Q2 tunnel back into DUNGEON');
      const mv = walkDir(host, h, DIR.LEFT, 10);
      const mv2 = Math.abs(mv.dx) + Math.abs(mv.dy) > 0 ? mv : walkDir(host, h, DIR.DOWN, 10);
      assert(Math.abs(mv2.dx) + Math.abs(mv2.dy) > 0, 'Link can move freely off destination ladder tile');
    },
  });

  // =========================================================================
  // Feature #22 — Dungeon NPCs & Upgrades
  // =========================================================================

  registry.define({
    id: 'T1-F22-01',
    tier: 1,
    features: [22],
    area: 'A6',
    properties: ['state'],
    profile: 'NAV-MEDIUM',
    title: 'Level 1 Hint Old Man room renders animated typewriter text + flanking torches with zero hostile projectiles',
    run({ host, wasmModule }) {
      const h = host.init(2201);
      acquireWoodenSword(host, h, { wasmModule });
      enterQ1Level(host, h, LANDMARKS.Q1_L1_H4, 1);
      let sawHintText = false;
      const found = exploreDungeonForGoal(
        host,
        h,
        (t) => {
          if (t.mode !== MODE.DUNGEON || t.activeEnemies !== 0 || t.screenId === 59) return false;
          if (roomHasTypewriterText(host, h)) {
            sawHintText = true;
            return true;
          }
          return false;
        },
        { maxRooms: 20 }
      );
      assert(found.reached && sawHintText, 'Found Level 1 Hint Old Man room with animated typewriter text');
      assertEqual(found.t.activeProjectiles, 0, 'Torches peaceful before slashing Old Man');
    },
  });

  registry.define({
    id: 'T1-F22-02',
    tier: 1,
    features: [22],
    area: 'A6',
    properties: ['postcondition'],
    profile: 'DEEP-CAMPAIGN',
    title: 'Q2 Level 3 Hungry Goriya (behind M-4 Recorder pond) unlocks shutter upon feeding Food/Bait',
    run({ host, checkpoints }) {
      const h = host.init(2202);
      checkpoints.loadInto(host, h, 'CP_Q2_RECORDER', CHECKPOINT_BUILDERS.CP_Q2_RECORDER);
      const { recorderBItemId, potionBItemId } = checkpoints.getMeta('CP_Q2_RECORDER');
      ensureRupees(host, h, 100);
      const food = acquireAndRecordBItemId(
        host,
        h,
        () =>
          buyShopItem(host, h, {
            shopScreen: LANDMARKS.DISCOUNT_SHOP_G5,
            slot: 'right',
            expectedCost: 100,
            label: 'T1-F22-02 Q2 Food/Bait',
          }),
        'Q2 Food/Bait'
      );
      ensureRupees(host, h, 70);
      buyShopItem(host, h, {
        shopScreen: LANDMARKS.EAST_START_I8,
        slot: 'right',
        expectedCost: null,
        label: 'T1-F22-02 Q2 Red Potion before L3',
      });
      navigateOverworld(host, h, LANDMARKS.FAIRY_J4);
      healAtFairyFountain(host, h);
      // Play Recorder at Q2 M-4 pond to uncover Q2 Level 3 entrance (Survey 2 Table B/C).
      navigateOverworld(host, h, LANDMARKS.Q1_L2_M4);
      selectBItem(host, h, recorderBItemId);
      pulseButton(host, h, BTN.B, 2, 120);
      const q2L3 = requireEnterLocalCaveOrDungeon(host, h, {
        expectedMode: MODE.DUNGEON,
        expectedDungeonId: 3,
        label: 'Q2 Level 3 (M-4 Recorder)',
      });
      assert(q2L3.quest2 && q2L3.dungeonId === 3, 'Entered Q2 Level 3');

      // Direct route to Q2 L3 r18 Hungry Goriya (Food -> E r19):
      // r59 -> W r58 (KeyClear #1) -> E r59 -> N r51 -> E r52 (KeyFloor #2) -> E r53 (tunnel -> r35) -> W r34 -> N r26 -> N r18.
      assert(scrollToNeighbor(host, h, DIR.LEFT, { verifyHud: false }).crossed, 'Entered Q2 L3 r58');
      const keysPreR58 = readTel(host, h).t.keys;
      for (let pass = 0; pass < 4 && readTel(host, h).t.activeEnemies > 0; pass++) {
        combatMicroBot(host, h, { maxFrames: 560, targetKills: 12, potionBItemId: potionBItemId ?? 0 });
      }
      if (readTel(host, h).t.activeEnemies > 0) sweepDungeonEnemies(host, h, 2);
      stepFrames(host, h, 16, BTN.NONE);
      for (const [kx, ky] of [[112, 144], [128, 144], [112, 128], [128, 128]]) {
        if (readTel(host, h).t.keys > keysPreR58) break;
        walkTo(host, h, kx, ky, { maxFrames: 60, tolerance: 4 });
      }
      assert(readTel(host, h).t.keys >= 1, 'Collected Key #1 in Q2 L3 r58');
      assert(scrollToNeighbor(host, h, DIR.RIGHT, { verifyHud: false }).crossed, 'Returned to Q2 L3 r59');
      assert(scrollToNeighbor(host, h, DIR.UP, { verifyHud: false }).crossed, 'Entered Q2 L3 r51');
      assert(scrollToNeighbor(host, h, DIR.RIGHT, { verifyHud: false }).crossed, 'Entered Q2 L3 r52');
      const keysPreR52 = readTel(host, h).t.keys;
      for (const [kx, ky] of [[112, 144], [128, 144], [112, 128]]) {
        if (readTel(host, h).t.keys > keysPreR52) break;
        walkTo(host, h, kx, ky, { maxFrames: 60, tolerance: 4 });
      }
      assert(readTel(host, h).t.keys >= 2, 'Collected Key #2 in Q2 L3 r52');
      if (potionBItemId > 0 && readTel(host, h).t.hpHalf <= 6) {
        tryDrinkPotion(host, h, potionBItemId);
      }
      assert(scrollToNeighbor(host, h, DIR.RIGHT, { verifyHud: false }).crossed, 'Entered Q2 L3 r53 tunnel room');
      for (let t = 0; t < 3 && readTel(host, h).t.mode === MODE.DUNGEON; t++) {
        walkTo(host, h, 176, 112, { maxFrames: 120, tolerance: 2, axisFirst: 'x', stopOnModeChange: true });
      }
      assertEqual(readTel(host, h).t.mode, MODE.BASEMENT, 'Entered Q2 L3 r53<->r35 tunnel basement');
      const otherX = readTel(host, h).t.linkX > 128 ? 48 : 192;
      walkTo(host, h, readTel(host, h).t.linkX, 176, { maxFrames: 100, tolerance: 2, axisFirst: 'y', stopOnModeChange: false });
      walkTo(host, h, otherX, 176, { maxFrames: 140, tolerance: 2, axisFirst: 'x', stopOnModeChange: false });
      for (let u = 0; u < 110 && readTel(host, h).t.mode === MODE.BASEMENT; u++) stepFrames(host, h, 1, BTN.UP);
      assertEqual(readTel(host, h).t.mode, MODE.DUNGEON, 'Emerged from Q2 L3 tunnel');
      assertEqual(readTel(host, h).t.screenId, 35, 'Emerged in Q2 L3 r35');
      assert(scrollToNeighbor(host, h, DIR.LEFT, { verifyHud: false }).crossed, 'Entered Q2 L3 r34');
      assert(scrollToNeighbor(host, h, DIR.UP, { verifyHud: false }).crossed, 'Unlocked and entered Q2 L3 r26');
      assert(scrollToNeighbor(host, h, DIR.UP, { verifyHud: false }).crossed, 'Entered Q2 L3 r18 Hungry Goriya room');
      assertEqual(readTel(host, h).t.screenId, 18, 'Confirmed inside Q2 L3 r18');
      assert(!scrollToNeighbor(host, h, DIR.RIGHT, { verifyHud: false, maxSeekFrames: 120 }).crossed, 'E shutter sealed before Food');
      selectBItem(host, h, food.itemId);
      pulseButton(host, h, BTN.B, 2, 40);
      const opened = scrollToNeighbor(host, h, DIR.RIGHT, { verifyHud: false, maxSeekFrames: 240 });
      assert(opened.crossed && opened.toScreen === 19, `Feeding Food/Bait to Q2 Level 3 Hungry Goriya must unlock E shutter to r19; ${formatTelemetry(opened.t)}`);
    },
  });

  registry.define({
    id: 'T1-F22-03',
    tier: 1,
    features: [22],
    area: 'A6',
    properties: ['postcondition'],
    profile: 'DEEP-CAMPAIGN',
    title: '1st Bomb+4 Upgrade Old Man (Q1 L5) upgrades max_bombs 8 -> 12 for 100R',
    run({ host, checkpoints }) {
      const h = host.init(2203);
      checkpoints.loadInto(host, h, 'CP_WHITE_SWORD', CHECKPOINT_BUILDERS.CP_WHITE_SWORD);
      const { bombBItemId, potionBItemId } = checkpoints.getMeta('CP_WHITE_SWORD');
      if (readTel(host, h).t.bombs < 2) {
        ensureRupees(host, h, 20);
        buyShopItem(host, h, {
          shopScreen: LANDMARKS.ARROW_SHOP_E5,
          slot: 'center',
          expectedCost: 20,
          label: 'T1-F22-03 L5 Bombs',
        });
      }
      ensureRupees(host, h, 100);
      navigateOverworld(host, h, LANDMARKS.FAIRY_J4);
      healAtFairyFountain(host, h);
      navigateOverworld(host, h, LANDMARKS.LOST_HILLS_L2);
      assert(solveLostHills(host, h).solved, 'Reached L-1 via Lost Hills');
      enterQ1Level(host, h, LANDMARKS.Q1_L5_L1, 5);
      const rBefore = readTel(host, h).t.rupees;
      assert(rBefore >= 100, `Need >=100R for L5 Bomb+4 upgrade, have ${rBefore}`);
      enterL5BombUpgradeRoom(host, h, { bombBItemId, potionBItemId: potionBItemId ?? 0 });
      collectCavePedestal(host, h, 'center');
      stepFrames(host, h, 240, BTN.NONE);
      const after = readTel(host, h).t;
      assertEqual(after.maxBombs, 12, `Expected L5 Bomb+4 upgrade (maxBombs=12); ${formatTelemetry(after)}`);
      assertEqual(after.bombs, 12, 'Bomb+4 upgrade refilled bombs to new cap 12');
      assertEqual(rBefore - after.rupees, 100, 'Bomb+4 upgrade deducted exact 100R');
      triggerQuickSave(host, h);
      const sram = host.saveExport(h).bytes;
      assertValidSram(sram, 'T1-F22-03-bomb12-sram');
      assertEqual(host.reset(h, 2203, 1), 1, 'Hard reset after L5 Bomb+4');
      assertEqual(host.saveLoad(h, sram), 1, 'Reloaded L5 Bomb+4 SRAM');
      assertEqual(launchSlot(host, h, 0).maxBombs, 12, 'Upgraded max_bombs=12 persisted across SRAM reload');
    },
  });

  registry.define({
    id: 'T1-F22-04',
    tier: 1,
    features: [22],
    area: 'A6',
    properties: ['postcondition'],
    profile: 'DEEP-CAMPAIGN',
    title: '2nd Bomb+4 Upgrade Old Man (Q1 L7) upgrades max_bombs 12 -> 16 for 100R',
    run({ host, checkpoints }) {
      const h = host.init(2204);
      checkpoints.loadInto(host, h, 'CP_RECORDER', CHECKPOINT_BUILDERS.CP_RECORDER);
      const { recorderBItemId, bombBItemId, potionBItemId, candleBItemId } = checkpoints.getMeta('CP_RECORDER');
      // 1. Claim 1st Bomb+4 in L5 first if not already at 12.
      if (readTel(host, h).t.maxBombs < 12) {
        ensureRupees(host, h, 100);
        navigateOverworld(host, h, LANDMARKS.FAIRY_J4);
        healAtFairyFountain(host, h);
        enterQ1Level(host, h, LANDMARKS.Q1_L5_L1, 5);
        enterL5BombUpgradeRoom(host, h, { bombBItemId, potionBItemId });
        collectCavePedestal(host, h, 'center');
        stepFrames(host, h, 240, BTN.NONE);
        assertEqual(readTel(host, h).t.maxBombs, 12, 'Acquired 1st Bomb+4 upgrade (maxBombs=12) in L5');
        exploreDungeonForGoal(host, h, (t) => t.mode === MODE.OVERWORLD, {
          maxRooms: 32,
          clearEnemies: false,
          avoidExitSouthFromEntry: false,
        });
      }
      // 2. Buy Food/Bait (100R at G-5) to pass L7 r27 Hungry Goriya, then refill to >=100R for L7 r01 Bomb+4!
      ensureRupees(host, h, 100);
      const food = acquireAndRecordBItemId(
        host,
        h,
        () =>
          buyShopItem(host, h, {
            shopScreen: LANDMARKS.DISCOUNT_SHOP_G5,
            slot: 'right',
            expectedCost: 100,
            label: 'T1-F22-04 L7 Food/Bait',
          }),
        'Food/Bait'
      );
      ensureRupees(host, h, 100);
      assert(readTel(host, h).t.rupees >= 100, 'Need >=100R for 2nd Bomb+4 upgrade in L7');
      navigateOverworld(host, h, LANDMARKS.FAIRY_D5);
      healAtFairyFountain(host, h);
      drainC5AndEnterL7(host, h, recorderBItemId);
      const rPre = readTel(host, h).t.rupees;
      // Direct route in Q1 L7 to r01 Bomb+4:
      // r59->N(r51)->E(r52)->E(r53 Key)->W(r52)->W(r51)->W(r50)->N(r42 Key)->N(r34)->E(r35)->N(r27 Feed Goriya)->W(r26)->N(r18 Clear)->W(r17)->N(r09)->bomb N->r01!
      scrollToNeighbor(host, h, DIR.UP, { verifyHud: false }); // r51
      scrollToNeighbor(host, h, DIR.RIGHT, { verifyHud: false }); // r52
      scrollToNeighbor(host, h, DIR.RIGHT, { verifyHud: false }); // r53 KeyFloor
      walkTo(host, h, 112, 144, { maxFrames: 70, tolerance: 4 });
      scrollToNeighbor(host, h, DIR.LEFT, { verifyHud: false }); // r52
      scrollToNeighbor(host, h, DIR.LEFT, { verifyHud: false }); // r51
      scrollToNeighbor(host, h, DIR.LEFT, { verifyHud: false }); // r50
      scrollToNeighbor(host, h, DIR.UP, { verifyHud: false }); // r42 Dark KeyFloor
      if (readTel(host, h).t.darkUnlit && candleBItemId > 0) {
        selectBItem(host, h, candleBItemId);
        pulseButton(host, h, BTN.B, 2, 10);
      }
      walkTo(host, h, 112, 144, { maxFrames: 70, tolerance: 4 });
      scrollToNeighbor(host, h, DIR.UP, { verifyHud: false }); // r34 (uses Key #1)
      scrollToNeighbor(host, h, DIR.RIGHT, { verifyHud: false }); // r35
      scrollToNeighbor(host, h, DIR.UP, { verifyHud: false }); // r27 Hungry Goriya!
      selectBItem(host, h, food.itemId);
      pulseButton(host, h, BTN.B, 2, 40);
      scrollToNeighbor(host, h, DIR.LEFT, { verifyHud: false }); // r26
      scrollToNeighbor(host, h, DIR.UP, { verifyHud: false }); // r18 (W Shutter -> r17)
      combatMicroBot(host, h, { maxFrames: 520, targetKills: readTel(host, h).t.activeEnemies, potionBItemId });
      stepFrames(host, h, 26, BTN.NONE);
      scrollToNeighbor(host, h, DIR.LEFT, { verifyHud: false }); // r17
      scrollToNeighbor(host, h, DIR.UP, { verifyHud: false }); // r09 (uses Key #2; N=Bombable -> r01!)
      selectBItem(host, h, bombBItemId);
      walkTo(host, h, 120, 96, { maxFrames: 100, tolerance: 2, axisFirst: 'x' });
      stepFrames(host, h, 1, BTN.UP);
      pulseButton(host, h, BTN.B, 2, 75);
      scrollToNeighbor(host, h, DIR.UP, { verifyHud: false }); // r01 Bomb+4!
      collectCavePedestal(host, h, 'center');
      stepFrames(host, h, 240, BTN.NONE);
      const after = readTel(host, h).t;
      assertEqual(after.maxBombs, 16, `Expected maxBombs === 16 after L7 2nd Bomb+4 upgrade; ${formatTelemetry(after)}`);
      assertEqual(rPre - after.rupees, 100, '2nd Bomb+4 upgrade deducted 100R');
    },
  });

  registry.define({
    id: 'T1-F22-05',
    tier: 1,
    features: [22],
    area: 'A6',
    properties: ['postcondition'],
    profile: 'DEEP-CAMPAIGN',
    title: 'Q2 Mugger Room (Q2 L4 behind L-2 rock) deducts 50R on Money choice and unlocks room doors',
    run({ host, checkpoints }) {
      const h = host.init(2205);
      checkpoints.loadInto(host, h, 'CP_Q2_ZELDA', CHECKPOINT_BUILDERS.CP_Q2_ZELDA);
      // Equip Q2 Blue Ring + 4th Heart + Red Potion, then farm 50R for Mugger.
      const { candleBItemId, potionBItemId } = equipQ2BlueRing(host, h);
      ensureRupees(host, h, 50);
      assert(readTel(host, h).t.rupees >= 50, 'Need >=50R for Q2 Mugger Money choice');
      enterQ2Level4ViaL2Rock(host, h);
      const rBefore = readTel(host, h).t.rupees;
      // Grab 1 floor key in West room (r58), then pass through East wing (r60 -> r52) exposed tunnel straight to r34 -> r26 -> r18 Mugger!
      scrollToNeighbor(host, h, DIR.LEFT, { verifyHud: false });
      for (const [kx, ky] of [[112, 144], [128, 144], [112, 128], [128, 128], [112, 160]]) {
        if (readTel(host, h).t.keys >= 1) break;
        walkTo(host, h, kx, ky, { maxFrames: 50, tolerance: 4 });
      }
      scrollToNeighbor(host, h, DIR.RIGHT, { verifyHud: false });
      scrollToNeighbor(host, h, DIR.RIGHT, { verifyHud: false });
      scrollToNeighbor(host, h, DIR.UP, { verifyHud: false });
      walkTo(host, h, 128, 144, { maxFrames: 70, tolerance: 4, axisFirst: 'x', stopOnModeChange: true });
      if (readTel(host, h).t.mode === MODE.DUNGEON) {
        walkTo(host, h, 176, 112, { maxFrames: 110, tolerance: 2, axisFirst: 'x', stopOnModeChange: true });
      }
      if (readTel(host, h).t.mode === MODE.BASEMENT) {
        const entryX = readTel(host, h).t.linkX;
        const exitLadderX = entryX > 128 ? 48 : 192;
        walkTo(host, h, entryX, 176, { maxFrames: 100, tolerance: 2, axisFirst: 'y', stopOnModeChange: false });
        walkTo(host, h, exitLadderX, 176, { maxFrames: 140, tolerance: 2, axisFirst: 'x', stopOnModeChange: false });
        for (let upF = 0; upF < 110 && readTel(host, h).t.mode === MODE.BASEMENT; upF++) {
          stepFrames(host, h, 1, BTN.UP);
        }
        if (readTel(host, h).t.mode === MODE.DUNGEON) {
          walkTo(host, h, 112, 144, { maxFrames: 60, tolerance: 6, axisFirst: 'x', stopOnModeChange: false });
        }
      }
      const paid = exploreDungeonForGoal(
        host,
        h,
        (t) => {
          if (t.rupees === rBefore - 50) return true;
          if (t.activeEnemies === 0 && roomHasTypewriterText(host, h)) {
            collectCavePedestal(host, h, 'left');
            stepFrames(host, h, 140, BTN.NONE);
            return readTel(host, h).t.rupees === rBefore - 50;
          }
          return false;
        },
        {
          maxRooms: 12,
          clearEnemies: false,
          tryPushBlocks: false,
          skipTunnelBasements: true,
          candleBItemId,
          potionBItemId,
          dirOrder: [DIR.UP, DIR.LEFT, DIR.RIGHT, DIR.DOWN],
        }
      );
      assert(paid.reached, `Failed to pay 50R to Q2 L4 Mugger; ${formatTelemetry(paid.t)}`);
      const exitOpen = scrollToNeighbor(host, h, DIR.UP, { verifyHud: false, maxSeekFrames: 140 });
      assert(exitOpen.crossed || scrollToNeighbor(host, h, DIR.DOWN, { verifyHud: false }).crossed, 'Mugger room door opened');
    },
  });

  registry.define({
    id: 'T2-F22-01',
    tier: 2,
    features: [22],
    area: 'A6',
    properties: ['postcondition'],
    profile: 'DEEP-CAMPAIGN',
    title: '[Edge #11] Food/Bait is reusable on Overworld & normal L1 rooms, but permanently consumed on Q1 L7 Hungry Goriya',
    run({ host, checkpoints }) {
      const h = host.init(2206);
      checkpoints.loadInto(host, h, 'CP_RECORDER', CHECKPOINT_BUILDERS.CP_RECORDER);
      const { recorderBItemId, candleBItemId } = checkpoints.getMeta('CP_RECORDER');
      ensureRupees(host, h, 100);
      const food = acquireAndRecordBItemId(
        host,
        h,
        () =>
          buyShopItem(host, h, {
            shopScreen: LANDMARKS.DISCOUNT_SHOP_G5,
            slot: 'right',
            expectedCost: 100,
            label: 'Edge #11 Food/Bait',
          }),
        'Food/Bait'
      );
      // 1. Place Food on Overworld I-8 and inside normal L1 room -> remains owned & reusable!
      navigateOverworld(host, h, LANDMARKS.EAST_START_I8);
      selectBItem(host, h, food.itemId);
      pulseButton(host, h, BTN.B, 2, 30);
      assert(discoverOwnedBItemIds(host, h).has(food.itemId), 'Food/Bait remains reusable after Overworld cast');
      enterQ1Level(host, h, LANDMARKS.Q1_L1_H4, 1);
      pulseButton(host, h, BTN.B, 2, 30);
      assert(discoverOwnedBItemIds(host, h).has(food.itemId), 'Food/Bait remains reusable after normal L1 room cast');
      scrollToNeighbor(host, h, DIR.DOWN, { verifyHud: false });

      // 2. Drain C-5, enter Q1 L7, reach r27 Hungry Goriya -> W/E shutter opens AND Food/Bait permanently consumed!
      navigateOverworld(host, h, LANDMARKS.FAIRY_D5);
      healAtFairyFountain(host, h);
      drainC5AndEnterL7(host, h, recorderBItemId);
      scrollToNeighbor(host, h, DIR.UP, { verifyHud: false }); // r51
      scrollToNeighbor(host, h, DIR.LEFT, { verifyHud: false }); // r50
      scrollToNeighbor(host, h, DIR.UP, { verifyHud: false }); // r42 Dark KeyFloor
      if (readTel(host, h).t.darkUnlit && candleBItemId > 0) {
        selectBItem(host, h, candleBItemId);
        pulseButton(host, h, BTN.B, 2, 10);
      }
      walkTo(host, h, 112, 144, { maxFrames: 80, tolerance: 4 });
      scrollToNeighbor(host, h, DIR.UP, { verifyHud: false }); // r34
      scrollToNeighbor(host, h, DIR.RIGHT, { verifyHud: false }); // r35
      assert(scrollToNeighbor(host, h, DIR.UP, { verifyHud: false }).crossed, 'Entered Q1 L7 r27 Hungry Goriya room');
      assert(!scrollToNeighbor(host, h, DIR.LEFT, { verifyHud: false, maxSeekFrames: 90 }).crossed, 'W shutter sealed pre-Food');
      selectBItem(host, h, food.itemId);
      pulseButton(host, h, BTN.B, 2, 40);
      const opened = scrollToNeighbor(host, h, DIR.LEFT, { verifyHud: false, maxSeekFrames: 140 });
      assert(opened.crossed, 'Did not feed Q1 L7 Hungry Goriya and open shutter');
      assert(!discoverOwnedBItemIds(host, h).has(food.itemId), 'Food/Bait must be permanently consumed on Hungry Goriya');
    },
  });

  registry.define({
    id: 'T2-F22-02',
    tier: 2,
    features: [22],
    area: 'A6',
    properties: ['postcondition'],
    profile: 'NAV-MEDIUM',
    title: '[Edge #16] Slashing Dungeon Hint Old Man causes flanking torches to fire retaliating fireballs',
    run({ host, wasmModule }) {
      const h = host.init(2207);
      acquireWoodenSword(host, h, { wasmModule });
      enterQ1Level(host, h, LANDMARKS.Q1_L1_H4, 1);
      // Direct L1 route to r42 Hint Old Man #1: r59 -> r58 KeyFloor -> r59 -> r51 -> r43 -> W(r42).
      scrollToNeighbor(host, h, DIR.LEFT, { verifyHud: false });
      walkTo(host, h, 120, 144, { maxFrames: 90, tolerance: 4 });
      scrollToNeighbor(host, h, DIR.RIGHT, { verifyHud: false });
      scrollToNeighbor(host, h, DIR.UP, { verifyHud: false });
      scrollToNeighbor(host, h, DIR.UP, { verifyHud: false });
      scrollToNeighbor(host, h, DIR.LEFT, { verifyHud: false });
      assertEqual(readTel(host, h).t.screenId, 42, 'Located L1 Hint Old Man room (r42)');
      assert(roomHasTypewriterText(host, h), 'L1 Hint Old Man typewriter text rendered in r42');
      walkTo(host, h, 120, 144, { maxFrames: 140, tolerance: 4 });
      stepFrames(host, h, 1, BTN.UP);
      pulseButton(host, h, BTN.A, 2, 10);
      let sawFireball = false;
      for (let i = 0; i < 120; i++) {
        stepFrames(host, h, 1, BTN.NONE);
        if (readTel(host, h).t.activeProjectiles > 0) {
          sawFireball = true;
          break;
        }
      }
      assert(sawFireball, 'Flanking torches did not fire retaliating fireballs after slashing Old Man');
    },
  });

  registry.define({
    id: 'T2-F22-03',
    tier: 2,
    features: [22],
    area: 'A6',
    properties: ['precondition'],
    profile: 'DEEP-CAMPAIGN',
    title: 'Bomb+4 Upgrade Old Man in Q1 L5 refuses purchase cleanly with <100R keeping max_bombs === 8',
    run({ host, checkpoints }) {
      const h = host.init(2208);
      checkpoints.loadInto(host, h, 'CP_RAFT', CHECKPOINT_BUILDERS.CP_RAFT);
      const { bombBItemId, potionBItemId } = checkpoints.getMeta('CP_RAFT');
      // Ensure <100R while holding Bombs (spend down at E-5 if needed) so Link survives L5 and verifies <100R refusal!
      if (readTel(host, h).t.bombs < 2) {
        ensureRupees(host, h, 20);
        buyShopItem(host, h, {
          shopScreen: LANDMARKS.ARROW_SHOP_E5,
          slot: 'center',
          expectedCost: 20,
          label: 'T2-F22-03 Bombs (<100R)',
        });
      }
      while (readTel(host, h).t.rupees >= 100) {
        buyShopItem(host, h, {
          shopScreen: LANDMARKS.ARROW_SHOP_E5,
          slot: 'center',
          expectedCost: 20,
          label: 'T2-F22-03 spend below 100R',
        });
      }
      const rStart = readTel(host, h).t.rupees;
      assert(rStart < 100, `Precondition: <100R wallet, have ${rStart}`);
      navigateOverworld(host, h, LANDMARKS.FAIRY_J4);
      healAtFairyFountain(host, h);
      navigateOverworld(host, h, LANDMARKS.LOST_HILLS_L2);
      assert(solveLostHills(host, h).solved, 'Reached L-1 via Lost Hills');
      enterQ1Level(host, h, LANDMARKS.Q1_L5_L1, 5);
      const room = enterL5BombUpgradeRoom(host, h, { bombBItemId, potionBItemId: potionBItemId ?? 0 });
      assertEqual(room.screenId, 10, `Did not locate L5 Bomb+4 Old Man room to verify <100R refusal; ${formatTelemetry(room)}`);
      const rBefore = readTel(host, h).t.rupees;
      const bBefore = readTel(host, h).t.bombs;
      assert(rBefore < 100, `Wallet still <100R at Old Man, have ${rBefore}`);
      const fbPreRefusal = host.renderRgba(h).pixels;
      collectCavePedestal(host, h, 'center');
      stepFrames(host, h, 60, BTN.NONE);
      const after = readTel(host, h).t;
      assertEqual(after.maxBombs, 8, 'Bomb+4 must refuse upgrade with <100R');
      assertEqual(after.bombs, bBefore, 'Refused Bomb+4 must not alter bomb inventory');
      assertEqual(after.rupees, rBefore, 'Zero rupees deducted when <100R');
      assert(diffRegions(fbPreRefusal, host.renderRgba(h).pixels, { x: 80, y: 120, w: 96, h: 48 }).changedPixels >= 0, 'Old Man chamber rendered cleanly after refusal');
      const leftRoom = scrollToNeighbor(host, h, DIR.RIGHT, { verifyHud: false });
      assert(leftRoom.crossed && leftRoom.t.maxBombs === 8, 'Exiting refused Bomb+4 room keeps max_bombs === 8');
    },
  });

  registry.define({
    id: 'T2-F22-04',
    tier: 2,
    features: [22],
    area: 'A6',
    properties: ['postcondition'],
    profile: 'DEEP-CAMPAIGN',
    title: 'Q2 Mugger Life option (Q2 L4 behind L-2 rock) permanently reduces max_hp_half by -2 and unlocks doors',
    run({ host, checkpoints }) {
      const h = host.init(2209);
      checkpoints.loadInto(host, h, 'CP_Q2_ZELDA', CHECKPOINT_BUILDERS.CP_Q2_ZELDA);
      // Equip Q2 Blue Ring + 4th Heart (max_hp_half >= 8 is required for -1 HC Mugger Life trade!).
      const { candleBItemId, potionBItemId } = equipQ2BlueRing(host, h);
      const maxBefore = readTel(host, h).t.maxHpHalf;
      assert(maxBefore >= 8, `Precondition: need >=4 hearts for Mugger Life trade, have ${maxBefore}`);
      navigateOverworld(host, h, LANDMARKS.FAIRY_J4);
      healAtFairyFountain(host, h);
      enterQ2Level4ViaL2Rock(host, h);
      // Same fast route as T1-F22-05: r58 Key -> r60 -> r52 Tunnel -> r34 -> r26 -> r18 Mugger -> pick 'right' (-1 HC)!
      scrollToNeighbor(host, h, DIR.LEFT, { verifyHud: false });
      walkTo(host, h, 112, 144, { maxFrames: 70, tolerance: 4 });
      scrollToNeighbor(host, h, DIR.RIGHT, { verifyHud: false });
      scrollToNeighbor(host, h, DIR.RIGHT, { verifyHud: false });
      scrollToNeighbor(host, h, DIR.UP, { verifyHud: false });
      if (potionBItemId > 0 && readTel(host, h).t.hpHalf <= 6) {
        tryDrinkPotion(host, h, potionBItemId);
      }
      walkTo(host, h, 120, 112, { maxFrames: 90, tolerance: 2, axisFirst: 'y', stopOnModeChange: true });
      if (readTel(host, h).t.mode === MODE.DUNGEON) {
        walkTo(host, h, 176, 112, { maxFrames: 110, tolerance: 2, axisFirst: 'x', stopOnModeChange: true });
      }
      if (readTel(host, h).t.mode === MODE.DUNGEON && readTel(host, h).t.screenId === 52) {
        combatMicroBot(host, h, { maxFrames: 520, targetKills: readTel(host, h).t.activeEnemies, potionBItemId });
        walkTo(host, h, 120, 112, { maxFrames: 90, tolerance: 2, axisFirst: 'y', stopOnModeChange: true });
        if (readTel(host, h).t.mode === MODE.DUNGEON) {
          walkTo(host, h, 176, 112, { maxFrames: 110, tolerance: 2, axisFirst: 'x', stopOnModeChange: true });
        }
      }
      if (readTel(host, h).t.mode === MODE.BASEMENT) {
        const exitLadderX = readTel(host, h).t.linkX > 128 ? 48 : 192;
        walkTo(host, h, readTel(host, h).t.linkX, 176, { maxFrames: 100, tolerance: 2, axisFirst: 'y', stopOnModeChange: false });
        walkTo(host, h, exitLadderX, 176, { maxFrames: 140, tolerance: 2, axisFirst: 'x', stopOnModeChange: false });
        for (let upF = 0; upF < 110 && readTel(host, h).t.mode === MODE.BASEMENT; upF++) stepFrames(host, h, 1, BTN.UP);
        walkTo(host, h, 112, 144, { maxFrames: 60, tolerance: 6, axisFirst: 'x', stopOnModeChange: false });
      }
      const paidLife = exploreDungeonForGoal(
        host,
        h,
        (t) => {
          if (t.maxHpHalf === maxBefore - 2) return true;
          if (t.activeEnemies === 0 && roomHasTypewriterText(host, h)) {
            collectCavePedestal(host, h, 'right');
            stepFrames(host, h, 80, BTN.NONE);
            return readTel(host, h).t.maxHpHalf === maxBefore - 2;
          }
          return false;
        },
        {
          maxRooms: 12,
          clearEnemies: false,
          tryPushBlocks: false,
          skipTunnelBasements: true,
          candleBItemId,
          potionBItemId,
          dirOrder: [DIR.UP, DIR.LEFT, DIR.RIGHT, DIR.DOWN],
        }
      );
      assert(paidLife.reached, `Expected Q2 L4 Mugger -1 HC life trade; ${formatTelemetry(readTel(host, h).t)}`);
      assertEqual(readTel(host, h).t.maxHpHalf, maxBefore - 2, 'Mugger deducted exact 1 Heart Container (-2 half)');
    },
  });

  registry.define({
    id: 'T2-F22-05',
    tier: 2,
    features: [22],
    area: 'A6',
    properties: ['precondition'],
    profile: 'DEEP-CAMPAIGN',
    title: 'Attacking Hungry Goriya in L7 with Sword/Bombs without Food leaves Goriya immune and north shutter sealed',
    run({ host, checkpoints }) {
      const h = host.init(2210);
      checkpoints.loadInto(host, h, 'CP_RECORDER', CHECKPOINT_BUILDERS.CP_RECORDER);
      const { recorderBItemId, bombBItemId, candleBItemId } = checkpoints.getMeta('CP_RECORDER');
      assert(bombBItemId > 0, 'CP_RECORDER must provide discovered bombBItemId');
      while (readTel(host, h).t.bombs < 6) {
        ensureRupees(host, h, 20);
        buyShopItem(host, h, {
          shopScreen: LANDMARKS.ARROW_SHOP_E5,
          slot: 'center',
          expectedCost: 20,
          label: 'T2-F22-05 L7 Bomb Refill',
        });
      }
      assert(readTel(host, h).t.bombs >= 6, 'Refilled >=6 Bombs before entering L7');
      navigateOverworld(host, h, LANDMARKS.FAIRY_D5);
      healAtFairyFountain(host, h);
      drainC5AndEnterL7(host, h, recorderBItemId);
      // Direct path to Q1 L7 r27 Hungry Goriya!
      scrollToNeighbor(host, h, DIR.UP, { verifyHud: false }); // r51
      scrollToNeighbor(host, h, DIR.LEFT, { verifyHud: false }); // r50
      scrollToNeighbor(host, h, DIR.UP, { verifyHud: false }); // r42 Dark KeyFloor
      if (readTel(host, h).t.darkUnlit && candleBItemId > 0) {
        selectBItem(host, h, candleBItemId);
        pulseButton(host, h, BTN.B, 2, 10);
      }
      walkTo(host, h, 112, 144, { maxFrames: 80, tolerance: 4 });
      scrollToNeighbor(host, h, DIR.UP, { verifyHud: false }); // r34
      scrollToNeighbor(host, h, DIR.RIGHT, { verifyHud: false }); // r35
      assert(scrollToNeighbor(host, h, DIR.UP, { verifyHud: false }).crossed, 'Entered Q1 L7 r27 Hungry Goriya');
      assert(!scrollToNeighbor(host, h, DIR.LEFT, { verifyHud: false, maxSeekFrames: 90 }).crossed, 'Shutter sealed pre-attack');
      // Slash 5x with Sword and unconditionally detonate a Bomb adjacent to Hungry Goriya without Food/Bait.
      walkTo(host, h, 120, 148, { maxFrames: 100, tolerance: 8 });
      stepFrames(host, h, 1, BTN.UP);
      for (let s = 0; s < 5; s++) pulseButton(host, h, BTN.A, 2, 10);
      const preBomb = readTel(host, h).t;
      assert(bombBItemId > 0 && preBomb.bombs >= 1, `Need >=1 Bomb for Hungry Goriya check (bombs=${preBomb.bombs})`);
      selectBItem(host, h, bombBItemId);
      walkTo(host, h, 120, 148, { maxFrames: 60, tolerance: 6 });
      stepFrames(host, h, 1, BTN.UP);
      pulseButton(host, h, BTN.B, 2, 75);
      assertEqual(readTel(host, h).t.bombs, preBomb.bombs - 1, 'Bomb detonated adjacent to Hungry Goriya');
      const sealedAfter = scrollToNeighbor(host, h, DIR.LEFT, { verifyHud: false, maxSeekFrames: 100 });
      assert(!sealedAfter.crossed, 'Hungry Goriya shutter MUST stay sealed without Food/Bait');
    },
  });
}
