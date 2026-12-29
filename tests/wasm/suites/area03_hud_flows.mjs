// Area 3 — HUD, UI Flows & Lifecycle Persistence (Features #7, #8, #9, #11, #12).
// 25 Tier 1 + 25 Tier 2 = 50 opaque-box WASM tests.

import {
  BTN,
  DIR,
  FB_HEIGHT,
  FB_WIDTH,
  HUD_HEIGHT,
  HUD_OVERSCAN_HEIGHT,
  LANDMARKS,
  MODE,
  OVERWORLD_START_SCREEN,
} from '../lib/constants.mjs';
import {
  assert,
  assert2C02PaletteBudget,
  assertEqual,
  assertNonSilentAudio,
  assertRange,
  assertTelemetryInvariants,
  assertValidSram,
  computePaletteHistogram,
  countDistinctColors,
  diffRegions,
  diffSramBytes,
  extractRectRgba,
  formatTelemetry,
  hashHudVisible,
  hashPlayfield,
  hashRect,
  slotRegionRange,
  stepAndCollectAudio,
} from '../lib/oracles.mjs';
import {
  acquireAndRecordBItemId,
  acquireWoodenSword,
  bootToOverworld,
  buyShopItem,
  calibrateKeyboardGrid,
  CHECKPOINT_BUILDERS,
  closeSubscreen,
  collectCavePedestal,
  combatMicroBot,
  completeQ2Level9,
  discoverOwnedBItemIds,
  eliminateSlot,
  ensureRupees,
  enterFileSelect,
  enterL9GanonRoom,
  enterQ1Dungeon,
  enterSubModeFromFileSelect,
  exitCave,
  exploreDungeonForGoal,
  healAtFairyFountain,
  launchSlot,
  navigateOverworld,
  openSubscreen,
  pulseButton,
  readTel,
  registerFile,
  requireEnterLocalCaveOrDungeon,
  scrollToNeighbor,
  selectBItem,
  selectGameOverOption,
  stepFrames,
  triggerQuickSave,
  triggerZeldaEnding,
  typeNameInRegister,
  walkDir,
  walkTo,
} from '../lib/navigator.mjs';

function dieOnEnemyScreen(host, h) {
  navigateOverworld(host, h, LANDMARKS.EAST_START_I8);
  let sawDying = false;
  for (let i = 0; i < 24; i++) {
    const cur = readTel(host, h).t;
    if (cur.mode === MODE.CAVE) {
      exitCave(host, h);
      walkDir(host, h, DIR.DOWN, 20);
    } else if (cur.mode === MODE.OVERWORLD && cur.screenId !== LANDMARKS.EAST_START_I8) {
      navigateOverworld(host, h, LANDMARKS.EAST_START_I8, { allowAutoHeal: false });
    }
    const res = combatMicroBot(host, h, { maxFrames: 240, seekDamage: true });
    if (res.t.mode === MODE.DYING) sawDying = true;
    if (res.t.mode === MODE.DYING || res.t.mode === MODE.GAME_OVER_MENU) break;
  }
  for (let f = 0; f < 240; f++) {
    const { t } = readTel(host, h);
    if (t.mode === MODE.DYING) sawDying = true;
    if (t.mode === MODE.GAME_OVER_MENU) return { sawDying, t };
    stepFrames(host, h, 1, BTN.NONE);
  }
  throw new Error(`Link did not reach GAME_OVER_MENU; ${formatTelemetry(readTel(host, h).t)}`);
}

export function registerArea03(registry) {
  // =========================================================================
  // Feature #7 — HUD Layout & Sliding Pause Subscreen
  // =========================================================================

  registry.define({
    id: 'T1-F07-01',
    tier: 1,
    features: [7],
    area: 'A3',
    properties: ['transition'],
    profile: 'DIRECT-FAST',
    title: 'START slides smoothly into SubscreenPause (11) and back to Overworld preserving Link position',
    run({ host, wasmModule }) {
      const h = host.init(701);
      bootToOverworld(host, h, { name: 'LINK', wasmModule });
      const before = readTel(host, h).t;
      const paused = openSubscreen(host, h);
      assertEqual(paused.mode, MODE.SUBSCREEN_PAUSE, 'entered SubscreenPause');
      const resumed = closeSubscreen(host, h);
      assertEqual(resumed.mode, MODE.OVERWORLD, 'returned to Overworld');
      assertEqual(resumed.linkX, before.linkX, 'linkX preserved across subscreen');
      assertEqual(resumed.linkY, before.linkY, 'linkY preserved across subscreen');
    },
  });

  registry.define({
    id: 'T1-F07-02',
    tier: 1,
    features: [7],
    area: 'A3',
    properties: ['transition'],
    profile: 'DIRECT-FAST',
    title: 'SELECT enters SelectFreeze (12) freezing playfield & Link movement, then resumes on second SELECT',
    run({ host, wasmModule }) {
      const h = host.init(702);
      bootToOverworld(host, h, { name: 'LINK', wasmModule });
      pulseButton(host, h, BTN.SELECT, 2, 2);
      const frozen = readTel(host, h).t;
      assertEqual(frozen.mode, MODE.SELECT_FREEZE, 'entered SelectFreeze (12)');
      const pfBefore = hashPlayfield(host.renderRgba(h).pixels);
      stepFrames(host, h, 20, BTN.RIGHT);
      const stillFrozen = readTel(host, h).t;
      assertEqual(stillFrozen.linkX, frozen.linkX, 'Link frozen during SELECT pause');
      assertEqual(hashPlayfield(host.renderRgba(h).pixels), pfBefore, 'playfield frozen');
      pulseButton(host, h, BTN.SELECT, 2, 2);
      assertEqual(readTel(host, h).t.mode, MODE.OVERWORLD, 'resumed from SelectFreeze');
    },
  });

  registry.define({
    id: 'T1-F07-03',
    tier: 1,
    features: [7],
    area: 'A3',
    properties: ['postcondition'],
    profile: 'NAV-MEDIUM',
    title: 'Subscreen cursor cycles owned B-items, updates equipped_b_item_id and HUD B-box pixels',
    run({ host, checkpoints }) {
      const h = host.init(703);
      checkpoints.loadInto(host, h, 'CP_SHOP_FUNDED', CHECKPOINT_BUILDERS.CP_SHOP_FUNDED);
      // Buy two distinct B-items: Blue Candle (60R) at G-7 and 4 Bombs (20R) at E-5.
      buyShopItem(host, h, {
        shopScreen: LANDMARKS.CANDLE_SHOP_G7,
        slot: 'left',
        expectedCost: 60,
        label: 'T1-F07-03 Blue Candle',
      });
      buyShopItem(host, h, {
        shopScreen: LANDMARKS.ARROW_SHOP_E5,
        slot: 'center',
        expectedCost: 20,
        verifyFn: (b, a) => assert(a.bombs > b.bombs, 'Bombs incremented'),
        label: 'T1-F07-03 Bombs',
      });
      const ownedIds = discoverOwnedBItemIds(host, h);
      assert(ownedIds.size >= 2, `Expected >=2 distinct owned B-items, found [${[...ownedIds]}]`);

      const hudBefore = hashHudVisible(host.renderRgba(h).pixels);
      const bBefore = readTel(host, h).t.equippedBItemId;
      openSubscreen(host, h);
      let switched = false;
      for (let i = 0; i < 8; i++) {
        pulseButton(host, h, BTN.RIGHT, 2, 2);
        if (readTel(host, h).t.equippedBItemId !== bBefore && readTel(host, h).t.equippedBItemId > 0) {
          switched = true;
          break;
        }
      }
      assert(switched, 'Subscreen cursor failed to cycle to a second owned B-item');
      closeSubscreen(host, h);
      const tAfter = readTel(host, h).t;
      const hudAfter = hashHudVisible(host.renderRgba(h).pixels);
      assert(tAfter.equippedBItemId !== bBefore, 'equipped_b_item_id must change after cycling');
      assert(hudAfter !== hudBefore, 'HUD B-box pixels must update for newly equipped B-item');
    },
  });

  registry.define({
    id: 'T1-F07-04',
    tier: 1,
    features: [7],
    area: 'A3',
    properties: ['state'],
    profile: 'DIRECT-FAST',
    title: 'Acquiring Wooden Sword and taking damage visibly update HUD A-box and -LIFE- heart region',
    run({ host, wasmModule }) {
      const h = host.init(704);
      bootToOverworld(host, h, { name: 'LINK', wasmModule });
      const hudNoSword = hashHudVisible(host.renderRgba(h).pixels);
      acquireWoodenSword(host, h, { wasmModule });
      const hudWithSword = hashHudVisible(host.renderRgba(h).pixels);
      assert(hudWithSword !== hudNoSword, 'HUD A-box should update upon acquiring Wooden Sword');

      scrollToNeighbor(host, h, DIR.RIGHT, { verifyHud: false });
      const res = combatMicroBot(host, h, { maxFrames: 420, seekDamage: true });
      assert(res.t.hpHalf < res.t.maxHpHalf, 'Expected Link to take damage');
      const hudDamaged = hashHudVisible(host.renderRgba(h).pixels);
      assert(hudDamaged !== hudWithSword, 'HUD heart meter should visibly update on HP loss');
    },
  });

  registry.define({
    id: 'T1-F07-05',
    tier: 1,
    features: [7],
    area: 'A3',
    properties: ['state'],
    profile: 'NAV-MEDIUM',
    title: 'Overworld HUD minimap updates on screen move and Dungeon HUD updates upon entering Level 1',
    run({ host, wasmModule }) {
      const h = host.init(705);
      acquireWoodenSword(host, h, { wasmModule });
      const minimapRect = { x: 8, y: 12, w: 80, h: 44 };
      const mapH8 = hashRect(host.renderRgba(h).pixels, minimapRect);
      scrollToNeighbor(host, h, DIR.UP, { verifyHud: false });
      const mapH7 = hashRect(host.renderRgba(h).pixels, minimapRect);
      assert(mapH7 !== mapH8, 'Overworld HUD minimap dot must update moving H-8 -> H-7');

      enterQ1Dungeon(host, h, LANDMARKS.Q1_L1_H4, 1);
      const mapL1 = hashRect(host.renderRgba(h).pixels, minimapRect);
      assert(mapL1 !== mapH7, 'Dungeon HUD minimap must differ from Overworld minimap');
    },
  });

  registry.define({
    id: 'T2-F07-01',
    tier: 2,
    features: [7],
    area: 'A3',
    properties: ['invariant'],
    profile: 'NAV-MEDIUM',
    title: '[Edge #24a] Rupee counter strictly caps at 255 and Keys cap at 9 without integer wraparound',
    run({ host, checkpoints }) {
      const h = host.init(706);
      checkpoints.loadInto(host, h, 'CP_250R_WALLET', CHECKPOINT_BUILDERS.CP_250R_WALLET);
      // Part 1: Drive rupees strictly to 255, then score 10 additional kills & sweeps asserting cap holds without u8 wrap!
      ensureRupees(host, h, 255, { maxRounds: 8 });
      assertEqual(readTel(host, h).t.rupees, 255, 'Reached exact 255 Rupee cap');
      let extraKills = 0;
      const capScreens = [LANDMARKS.EAST_START_I8, LANDMARKS.WARP_J8, LANDMARKS.NORTH_START_H7];
      for (let round = 0; round < 6 && extraKills < 10; round++) {
        for (const sid of capScreens) {
          if (extraKills >= 10) break;
          if (readTel(host, h).t.hpHalf <= 4) {
            navigateOverworld(host, h, LANDMARKS.FAIRY_J4);
            healAtFairyFountain(host, h);
          }
          navigateOverworld(host, h, sid);
          const c = combatMicroBot(host, h, { maxFrames: 240, targetKills: 3 });
          extraKills += c.kills;
          for (const [x, y] of [[80, 128], [160, 128], [120, 168]]) {
            walkTo(host, h, x, y, { maxFrames: 50, tolerance: 12 });
            assertEqual(readTel(host, h).t.rupees, 255, 'Rupee counter wrapped or dropped below 255 cap');
          }
        }
      }
      assert(extraKills >= 10, `Expected >=10 extra kills at 255R cap, got ${extraKills}`);

      // Part 2: Drive Keys strictly to 9 via fast free dungeon floor Keys (L1/L2/L3/L5/L6) + E-4 Shop 80R Keys, then buy 1 more asserting cap === 9!
      const grabEntranceFloorKeys = (landmark, dgId, dirs) => {
        enterQ1Dungeon(host, h, landmark, dgId);
        for (const [dOut, dBack] of dirs) {
          if (scrollToNeighbor(host, h, dOut, { verifyHud: false }).crossed) {
            walkTo(host, h, 112, 144, { maxFrames: 85, tolerance: 4, axisFirst: 'x' });
            scrollToNeighbor(host, h, dBack, { verifyHud: false });
          }
        }
        scrollToNeighbor(host, h, DIR.DOWN, { verifyHud: false });
      };
      // Reveal E-4 Ring Shop first and buy Blue Ring (250R) so Link safely collects L1/L2/L3/L6 floor keys + remaining 80R shop keys!
      navigateOverworld(host, h, LANDMARKS.FAIRY_D5);
      healAtFairyFountain(host, h);
      navigateOverworld(host, h, LANDMARKS.ARMOS_RING_E4);
      walkTo(host, h, 112, 144, { maxFrames: 140, tolerance: 2, axisFirst: 'x' });
      walkDir(host, h, DIR.UP, 44);
      if (readTel(host, h).t.mode !== MODE.CAVE) {
        requireEnterLocalCaveOrDungeon(host, h, { expectedMode: MODE.CAVE, label: 'E-4 Blue Ring' });
      }
      collectCavePedestal(host, h, 'left');
      stepFrames(host, h, 560, BTN.NONE);
      exitCave(host, h);
      navigateOverworld(host, h, LANDMARKS.FAIRY_J4);
      healAtFairyFountain(host, h);
      grabEntranceFloorKeys(LANDMARKS.Q1_L1_H4, 1, [[DIR.LEFT, DIR.RIGHT]]); // L1 r58 (+1)
      grabEntranceFloorKeys(LANDMARKS.Q1_L2_M4, 2, [[DIR.RIGHT, DIR.LEFT]]); // L2 r60 (+1)
      navigateOverworld(host, h, LANDMARKS.FAIRY_D5);
      healAtFairyFountain(host, h);
      grabEntranceFloorKeys(LANDMARKS.Q1_L3_E8, 3, [[DIR.LEFT, DIR.RIGHT]]); // L3 r58 (+1)
      navigateOverworld(host, h, LANDMARKS.FAIRY_D5);
      healAtFairyFountain(host, h);
      grabEntranceFloorKeys(LANDMARKS.Q1_L6_C3, 6, [[DIR.UP, DIR.DOWN], [DIR.RIGHT, DIR.LEFT]]); // L6 r50 (+1), r59 (+1)
      for (let k = 0; k < 10 && readTel(host, h).t.keys < 9; k++) {
        if (readTel(host, h).t.hpHalf <= 4) {
          navigateOverworld(host, h, LANDMARKS.FAIRY_D5);
          healAtFairyFountain(host, h);
        }
        ensureRupees(host, h, 80);
        buyShopItem(host, h, {
          shopScreen: LANDMARKS.ARMOS_RING_E4,
          slot: 'right',
          expectedCost: 80,
          verifyFn: (b, a) => assertEqual(a.keys, Math.min(9, b.keys + 1), 'Key incremented toward 9'),
          label: `E-4 80R Key #${k + 1}`,
        });
      }
      assertEqual(readTel(host, h).t.keys, 9, 'Reached exact 9-Key cap');
      // Attempt collecting/buying 1 extra Key at keys === 9 -> strictly stays 9 without overflow!
      ensureRupees(host, h, 80);
      navigateOverworld(host, h, LANDMARKS.ARMOS_RING_E4);
      requireEnterLocalCaveOrDungeon(host, h, { expectedMode: MODE.CAVE, label: 'E-4 cap Key check' });
      collectCavePedestal(host, h, 'right');
      stepFrames(host, h, 180, BTN.NONE);
      assertEqual(readTel(host, h).t.keys, 9, 'Key counter strictly caps at 9 without overflow');
    },
  });

  registry.define({
    id: 'T2-F07-02',
    tier: 2,
    features: [7],
    area: 'A3',
    properties: ['precondition'],
    profile: 'DIRECT-FAST',
    title: 'START is ignored during ScrollTransition (10) and Dying (13)',
    run({ host, wasmModule }) {
      const h = host.init(707);
      bootToOverworld(host, h, { name: 'LINK', wasmModule });
      // Part 1: START ignored on every frame of ScrollTransition (10).
      walkTo(host, h, 236, 144, { maxFrames: 160, tolerance: 8 });
      let sawScroll = false;
      let neverPaused = true;
      for (let i = 0; i < 100; i++) {
        stepFrames(host, h, 1, sawScroll ? BTN.START : BTN.RIGHT);
        const { t } = readTel(host, h);
        if (t.mode === MODE.SCROLL_TRANSITION) sawScroll = true;
        if (t.mode === MODE.SUBSCREEN_PAUSE) neverPaused = false;
        if (sawScroll && t.mode === MODE.OVERWORLD) break;
      }
      assert(sawScroll, 'Expected to witness ScrollTransition (10)');
      assert(neverPaused, 'START illegally opened subscreen during ScrollTransition');

      // Part 2: START ignored on every frame of Dying (13).
      navigateOverworld(host, h, LANDMARKS.EAST_START_I8);
      let sawDying = false;
      let dyingFrames = 0;
      for (let round = 0; round < 24 && !sawDying; round++) {
        const res = combatMicroBot(host, h, { maxFrames: 180, seekDamage: true });
        if (res.t.mode === MODE.DYING) {
          sawDying = true;
          break;
        }
      }
      for (let f = 0; f < 240; f++) {
        const { t } = readTel(host, h);
        if (t.mode === MODE.DYING) {
          sawDying = true;
          dyingFrames += 1;
          stepFrames(host, h, 1, BTN.START);
          if (readTel(host, h).t.mode === MODE.SUBSCREEN_PAUSE) neverPaused = false;
        } else if (t.mode === MODE.GAME_OVER_MENU) {
          break;
        } else {
          stepFrames(host, h, 1, BTN.NONE);
        }
      }
      assert(sawDying && dyingFrames >= 10, `Expected >=10 frames in Dying (13), got ${dyingFrames}`);
      assert(neverPaused, 'START illegally opened subscreen during Dying (13)');
      assertEqual(readTel(host, h).t.mode, MODE.GAME_OVER_MENU, 'Dying finished cleanly at GameOverMenu');
    },
  });

  registry.define({
    id: 'T2-F07-03',
    tier: 2,
    features: [7],
    area: 'A3',
    properties: ['precondition'],
    profile: 'DIRECT-FAST',
    title: 'Subscreen with zero B-items owned ignores all 4 D-pad inputs and keeps equipped_b_item_id === 0',
    run({ host, wasmModule }) {
      const h = host.init(708);
      bootToOverworld(host, h, { name: 'LINK', wasmModule });
      openSubscreen(host, h);
      for (const b of [BTN.RIGHT, BTN.DOWN, BTN.LEFT, BTN.UP, BTN.A, BTN.B]) {
        pulseButton(host, h, b, 2, 2);
      }
      const t = closeSubscreen(host, h);
      assertEqual(t.equippedBItemId, 0, 'cannot equip unowned B-item');
    },
  });

  registry.define({
    id: 'T2-F07-04',
    tier: 2,
    features: [7],
    area: 'A3',
    properties: ['invariant'],
    profile: 'DIRECT-FAST',
    title: 'Holding START or SELECT continuously for 60 frames edge-triggers once without oscillation',
    run({ host, wasmModule }) {
      const h = host.init(709);
      bootToOverworld(host, h, { name: 'LINK', wasmModule });
      stepFrames(host, h, 60, BTN.START);
      assertEqual(readTel(host, h).t.mode, MODE.SUBSCREEN_PAUSE, 'held START stays in SubscreenPause');
      stepFrames(host, h, 4, BTN.NONE);
      closeSubscreen(host, h);

      stepFrames(host, h, 60, BTN.SELECT);
      assertEqual(readTel(host, h).t.mode, MODE.SELECT_FREEZE, 'held SELECT stays in SelectFreeze');
    },
  });

  registry.define({
    id: 'T2-F07-05',
    tier: 2,
    features: [7],
    area: 'A3',
    properties: ['invariant'],
    profile: 'NAV-MEDIUM',
    title: 'Heart bounds invariant (0 <= hp_half <= max_hp_half <= 32) and HUD life meter hold across damage and Fairy healing',
    run({ host, wasmModule }) {
      const h = host.init(710);
      acquireWoodenSword(host, h, { wasmModule });
      const lifeRect = { x: 176, y: 24, w: 72, h: 32 };
      const start = readTel(host, h).t;
      assertEqual(start.hpHalf, start.maxHpHalf, 'Starts at full HP');
      const hudFull = hashRect(host.renderRgba(h).pixels, lifeRect);

      // Take genuine enemy damage on I-8 and verify HUD life meter updates.
      scrollToNeighbor(host, h, DIR.RIGHT, { verifyHud: false });
      combatMicroBot(host, h, { maxFrames: 320, seekDamage: true });
      const damaged = readTel(host, h).t;
      assert(damaged.hpHalf < damaged.maxHpHalf && damaged.hpHalf > 0, `Expected genuine damage on I-8; ${formatTelemetry(damaged)}`);
      assertTelemetryInvariants(damaged, 'heart-bound-damaged');
      const hudDamaged = hashRect(host.renderRgba(h).pixels, lifeRect);
      assert(hudDamaged !== hudFull, 'HUD heart meter must visually change after taking damage');

      // Heal back to full at Fairy Fountain D-5, verifying heart bounds every 15 frames.
      navigateOverworld(host, h, LANDMARKS.FAIRY_D5);
      walkTo(host, h, 120, 144, { maxFrames: 180, tolerance: 12 });
      for (let i = 0; i < 12; i++) {
        stepFrames(host, h, 15, BTN.NONE);
        const cur = readTel(host, h).t;
        assertTelemetryInvariants(cur, `heart-bound-heal@${i}`);
        assert(cur.hpHalf > 0 && cur.hpHalf <= cur.maxHpHalf && cur.maxHpHalf <= 32, `Heart invariant broken: ${formatTelemetry(cur)}`);
      }
      const healed = readTel(host, h).t;
      assertEqual(healed.hpHalf, healed.maxHpHalf, 'Fairy Fountain restored full HP');
      assertEqual(hashRect(host.renderRgba(h).pixels, lifeRect), hudFull, 'HUD heart meter restored identically to full-HP hash');
    },
  });

  // =========================================================================
  // Feature #8 — Title Display & Attract Loop
  // =========================================================================

  registry.define({
    id: 'T1-F08-01',
    tier: 1,
    features: [8],
    area: 'A3',
    properties: ['state'],
    profile: 'DIRECT-FAST',
    title: 'Fresh init starts on Title (0) with >4 distinct 2C02 colors and non-silent Title BGM',
    run({ host }) {
      const h = host.init(801);
      const audio = stepAndCollectAudio(host, h, 30, BTN.NONE);
      const { t } = readTel(host, h);
      assertEqual(t.mode, MODE.TITLE, 'starts in Title mode');
      const stats = assert2C02PaletteBudget(host.renderRgba(h).pixels, { minColors: 5, label: 'Title' });
      assert(stats.distinctColors >= 5, `Title needs >4 colors, got ${stats.distinctColors}`);
      assertNonSilentAudio(audio.samples, { minAcRms: 0.005, label: 'Title BGM' });
    },
  });

  registry.define({
    id: 'T1-F08-02',
    tier: 1,
    features: [8],
    area: 'A3',
    properties: ['postcondition'],
    profile: 'DIRECT-FAST',
    title: 'Title waterfall animation alters RGBA pixels across 60 idle frames while mode stays 0',
    run({ host }) {
      const h = host.init(802);
      stepFrames(host, h, 4, BTN.NONE);
      const fb1 = host.renderRgba(h).pixels;
      let changedFrames = 0;
      let prev = fb1;
      for (let i = 0; i < 60; i++) {
        stepFrames(host, h, 1, BTN.NONE);
        const { t } = readTel(host, h);
        assertEqual(t.mode, MODE.TITLE, `still Title at frame ${i}`);
        const cur = host.renderRgba(h).pixels;
        if (diffRegions(prev, cur).changedPixels > 0) changedFrames += 1;
        prev = cur;
      }
      assert(changedFrames >= 2, `Expected animated Title waterfall frames >= 2, got ${changedFrames}`);
    },
  });

  registry.define({
    id: 'T1-F08-03',
    tier: 1,
    features: [8],
    area: 'A3',
    properties: ['liveness'],
    profile: 'DIRECT-FAST',
    title: 'Idling on Title transitions 0 -> 1 (AttractStory) with scrolling prologue pixel deltas',
    run({ host }) {
      const h = host.init(803);
      let enteredStory = false;
      for (let f = 0; f < 1000; f += 10) {
        stepFrames(host, h, 10, BTN.NONE);
        if (readTel(host, h).t.mode === MODE.ATTRACT_STORY) {
          enteredStory = true;
          break;
        }
      }
      assert(enteredStory, `Did not transition Title -> AttractStory within 1000f; ${formatTelemetry(readTel(host, h).t)}`);
      const fbA = host.renderRgba(h).pixels;
      stepFrames(host, h, 30, BTN.NONE);
      const fbB = host.renderRgba(h).pixels;
      assert(diffRegions(fbA, fbB).changedPixels > 20, 'AttractStory prologue text not scrolling');
    },
  });

  registry.define({
    id: 'T1-F08-04',
    tier: 1,
    features: [8],
    area: 'A3',
    properties: ['liveness'],
    profile: 'DIRECT-FAST',
    title: 'AttractStory (1) transitions to AttractTreasures (2) and loops cleanly back to Title (0)',
    run({ host }) {
      const h = host.init(804);
      const seen = new Set([MODE.TITLE]);
      let loopedBackToTitle = false;
      for (let f = 0; f < 6000; f += 15) {
        stepFrames(host, h, 15, BTN.NONE);
        const m = readTel(host, h).t.mode;
        seen.add(m);
        if (seen.has(MODE.ATTRACT_STORY) && seen.has(MODE.ATTRACT_TREASURES) && m === MODE.TITLE) {
          loopedBackToTitle = true;
          break;
        }
      }
      assert(seen.has(MODE.ATTRACT_STORY), 'Never entered AttractStory (1)');
      assert(seen.has(MODE.ATTRACT_TREASURES), 'Never entered AttractTreasures (2)');
      assert(loopedBackToTitle, 'Attract cycle did not loop back to Title (0)');
    },
  });

  registry.define({
    id: 'T1-F08-05',
    tier: 1,
    features: [8],
    area: 'A3',
    properties: ['transition'],
    profile: 'DIRECT-FAST',
    title: 'Pressing START on Title (0) transitions immediately to FileSelect (3)',
    run({ host }) {
      const h = host.init(805);
      stepFrames(host, h, 5, BTN.NONE);
      const t = enterFileSelect(host, h);
      assertEqual(t.mode, MODE.FILE_SELECT, 'START transitions Title -> FileSelect');
    },
  });

  registry.define({
    id: 'T2-F08-01',
    tier: 2,
    features: [8],
    area: 'A3',
    properties: ['transition'],
    profile: 'DIRECT-FAST',
    title: 'Pressing START mid-AttractStory (1) and mid-AttractTreasures (2) both enter FileSelect (3)',
    run({ host }) {
      const h = host.init(806);
      const hTitle = hashPlayfield(host.renderRgba(h).pixels);
      // Wait for AttractStory (1) -> confirm distinct visual & press START
      for (let f = 0; f < 1200 && readTel(host, h).t.mode !== MODE.ATTRACT_STORY; f += 10) {
        stepFrames(host, h, 10, BTN.NONE);
      }
      const storyTel = readTel(host, h).t;
      assertEqual(storyTel.mode, MODE.ATTRACT_STORY, 'reached AttractStory');
      const hStory = hashPlayfield(host.renderRgba(h).pixels);
      assert(hStory !== hTitle, 'AttractStory visuals must differ from Title');
      const fs1 = enterFileSelect(host, h);
      assertEqual(fs1.mode, MODE.FILE_SELECT, 'START from AttractStory entered FileSelect');

      // Soft reset and wait for AttractTreasures (2) -> confirm distinct visual & press START
      assertEqual(host.reset(h, 806, 0), 1, 'soft reset before AttractTreasures');
      for (let f = 0; f < 4000 && readTel(host, h).t.mode !== MODE.ATTRACT_TREASURES; f += 15) {
        stepFrames(host, h, 15, BTN.NONE);
      }
      const treasTel = readTel(host, h).t;
      assertEqual(treasTel.mode, MODE.ATTRACT_TREASURES, 'reached AttractTreasures');
      const hTreas = hashPlayfield(host.renderRgba(h).pixels);
      assert(hTreas !== hStory, 'AttractTreasures visuals must differ from AttractStory');
      const fs2 = enterFileSelect(host, h);
      assertEqual(fs2.mode, MODE.FILE_SELECT, 'START from AttractTreasures entered FileSelect');
    },
  });

  registry.define({
    id: 'T2-F08-02',
    tier: 2,
    features: [8],
    area: 'A3',
    properties: ['precondition'],
    profile: 'DIRECT-FAST',
    title: 'Non-START buttons (A, B, SELECT, D-pad) on Title never bypass FileSelect into Overworld',
    run({ host }) {
      const h = host.init(807);
      for (const b of [BTN.A, BTN.B, BTN.SELECT, BTN.UP, BTN.DOWN, BTN.LEFT, BTN.RIGHT]) {
        pulseButton(host, h, b, 3, 3);
        const { t } = readTel(host, h);
        assert(t.mode !== MODE.OVERWORLD, `Button 0x${b.toString(16)} bypassed FileSelect into Overworld`);
      }
    },
  });

  registry.define({
    id: 'T2-F08-03',
    tier: 2,
    features: [8],
    area: 'A3',
    properties: ['liveness'],
    profile: 'DIRECT-FAST',
    title: '2 consecutive full 0 -> 1 -> 2 -> 0 attract cycles complete deterministically with zero stalls',
    run({ host }) {
      const h = host.init(808);
      let cycles = 0;
      let sawTreasures = false;
      for (let f = 0; f < 12000 && cycles < 2; f += 20) {
        stepFrames(host, h, 20, BTN.NONE);
        const m = readTel(host, h).t.mode;
        if (m === MODE.ATTRACT_TREASURES) sawTreasures = true;
        if (sawTreasures && m === MODE.TITLE) {
          cycles += 1;
          sawTreasures = false;
        }
      }
      assertEqual(cycles, 2, 'completed 2 full attract cycles');
    },
  });

  registry.define({
    id: 'T2-F08-04',
    tier: 2,
    features: [8],
    area: 'A3',
    properties: ['invariant'],
    profile: 'DIRECT-FAST',
    title: 'Idle Title and Attract modes never set save_dirty (zelda_is_save_dirty === 0)',
    run({ host }) {
      const h = host.init(809);
      let sawAttractStory = false;
      let sawAttractTreasures = false;
      for (let f = 0; f < 3600; f += 20) {
        stepFrames(host, h, 20, BTN.NONE);
        const { t } = readTel(host, h);
        if (t.mode === MODE.ATTRACT_STORY) sawAttractStory = true;
        if (t.mode === MODE.ATTRACT_TREASURES) sawAttractTreasures = true;
        assertEqual(host.isSaveDirty(h), 0, `saveDirty stayed 0 at attract frame ${f}`);
        assert(!t.saveDirty, `telemetry.saveDirty stayed false at attract frame ${f}`);
        if (sawAttractStory && sawAttractTreasures) break;
      }
      assert(sawAttractStory, 'Idle Title never transitioned into AttractStory (1)');
      assert(sawAttractTreasures, 'Idle Attract never transitioned into AttractTreasures (2)');
    },
  });

  registry.define({
    id: 'T2-F08-05',
    tier: 2,
    features: [8],
    area: 'A3',
    properties: ['transition'],
    profile: 'DIRECT-FAST',
    title: 'Soft reset from active Overworld returns cleanly to animated Title (mode === 0)',
    run({ host, wasmModule }) {
      const h = host.init(810);
      bootToOverworld(host, h, { name: 'LINK', wasmModule });
      assertEqual(host.reset(h, 810, 0), 1, 'soft reset');
      assertEqual(readTel(host, h).t.mode, MODE.TITLE, 'back on Title');
      const fb1 = host.renderRgba(h).pixels;
      stepFrames(host, h, 30, BTN.NONE);
      const fb2 = host.renderRgba(h).pixels;
      assert(diffRegions(fb1, fb2).changedPixels > 0, 'Title waterfall animating after reset');
    },
  });

  // =========================================================================
  // Feature #9 — File Select, Registration, Elimination & ZELDA Code
  // =========================================================================

  registry.define({
    id: 'T1-F09-01',
    tier: 1,
    features: [9],
    area: 'A3',
    properties: ['transition'],
    profile: 'DIRECT-FAST',
    title: 'Registering "LINK" via NameRegister (4) returns to FileSelect (3) and marks save_dirty',
    run({ host, wasmModule }) {
      const h = host.init(901);
      const t = registerFile(host, h, 'LINK', { wasmModule });
      assertEqual(t.mode, MODE.FILE_SELECT, 'returned to FileSelect after registration');
      assertEqual(host.isSaveDirty(h), 1, 'save_dirty set on registration');
    },
  });

  registry.define({
    id: 'T1-F09-02',
    tier: 1,
    features: [9],
    area: 'A3',
    properties: ['postcondition'],
    profile: 'DIRECT-FAST',
    title: 'Launching Q1 slot "LINK" via FileSelect -> NameRegister starts on H-8 (119) with quest2=false, 3 hearts, 0 deaths',
    run({ host, wasmModule }) {
      const h = host.init(902);
      const fs = enterFileSelect(host, h, { strict: true });
      assertEqual(fs.mode, MODE.FILE_SELECT, 'entered FILE_SELECT (3)');
      const nr = enterSubModeFromFileSelect(host, h, MODE.NAME_REGISTER);
      assertEqual(nr.mode, MODE.NAME_REGISTER, 'entered NAME_REGISTER (4)');
      const cols = calibrateKeyboardGrid(wasmModule);
      const afterReg = typeNameInRegister(host, h, 'LINK', cols);
      assertEqual(afterReg.mode, MODE.FILE_SELECT, 'returned to FILE_SELECT (3) after LINK');
      const t = launchSlot(host, h, 0);
      assertEqual(t.mode, MODE.OVERWORLD, 'mode=OVERWORLD');
      assertEqual(t.screenId, OVERWORLD_START_SCREEN, 'screen=H-8');
      assert(!t.quest2, 'Quest 1 active');
      assertEqual(t.hpHalf, 6, 'hp_half=6');
      assertEqual(t.maxHpHalf, 6, 'max_hp_half=6');
      assertEqual(t.deathsLow8, 0, 'deaths=0');
    },
  });

  registry.define({
    id: 'T1-F09-03',
    tier: 1,
    features: [9],
    area: 'A3',
    properties: ['postcondition'],
    profile: 'DIRECT-FAST',
    title: 'Registering exact name "ZELDA" unlocks Second Quest immediately (dungeon_id & 0x100 !== 0)',
    run({ host, wasmModule }) {
      const h = host.init(903);
      registerFile(host, h, 'ZELDA', { wasmModule });
      const fsFb = host.renderRgba(h).pixels;
      assert2C02PaletteBudget(fsFb, { label: 'FileSelect-Q2' });
      const t = launchSlot(host, h, 0);
      assertEqual(t.mode, MODE.OVERWORLD, 'launched ZELDA slot');
      assert(t.quest2, `Expected Quest 2 active for ZELDA; ${formatTelemetry(t)}`);
    },
  });

  registry.define({
    id: 'T1-F09-04',
    tier: 1,
    features: [9],
    area: 'A3',
    properties: ['transition'],
    profile: 'DIRECT-FAST',
    title: 'Elimination mode (5) erases Slot 1 while preserving occupied Slots 0 and 2',
    run({ host, wasmModule }) {
      const h = host.init(904);
      const emptySram = host.saveExport(h).bytes;
      for (const name of ['HERO1', 'ZELDA', 'HERO3']) {
        registerFile(host, h, name, { wasmModule });
      }
      const populatedSram = host.saveExport(h).bytes;
      assertValidSram(populatedSram, 'T1-F09-04-populated');
      for (const idx of [0, 1, 2]) {
        const span = slotRegionRange(idx);
        assert(
          diffSramBytes(emptySram, populatedSram, span.start, span.end).changedCount > 0,
          `Slot ${idx} must be populated in SRAM prior to elimination`
        );
      }

      host.clearSaveDirty(h);
      eliminateSlot(host, h, 1);
      assertEqual(host.isSaveDirty(h), 1, 'elimination marks save_dirty');
      const erasedSram = host.saveExport(h).bytes;
      assertValidSram(erasedSram, 'T1-F09-04-erased');
      const s0 = slotRegionRange(0);
      const s1 = slotRegionRange(1);
      const s2 = slotRegionRange(2);
      assert(diffSramBytes(populatedSram, erasedSram, s1.start, s1.end).changedCount > 0, 'Slot 1 bytes cleared');
      assertEqual(diffSramBytes(populatedSram, erasedSram, s0.start, s0.end).changedCount, 0, 'Slot 0 bytes untouched');
      assertEqual(diffSramBytes(populatedSram, erasedSram, s2.start, s2.end).changedCount, 0, 'Slot 2 bytes untouched');

      // Erased Slot 1 refuses launch; preserved Slots 0 and 2 both launch OVERWORLD cleanly.
      assertEqual(launchSlot(host, h, 1).mode, MODE.FILE_SELECT, 'erased Slot 1 refuses launch');
      for (const keepIdx of [0, 2]) {
        host.reset(h, 904, 0);
        const launched = launchSlot(host, h, keepIdx);
        assertEqual(launched.mode, MODE.OVERWORLD, `Preserved Slot ${keepIdx} launches OVERWORLD`);
        assert(!launched.quest2, `Preserved Slot ${keepIdx} remained Quest 1`);
      }
    },
  });

  registry.define({
    id: 'T1-F09-05',
    tier: 1,
    features: [9],
    area: 'A3',
    properties: ['state'],
    profile: 'DIRECT-FAST',
    title: '3 independent save slots keep distinct Q1/Q2 quest flags and sword inventory without cross-bleed',
    run({ host, wasmModule }) {
      const h = host.init(905);
      registerFile(host, h, 'HERO1', { wasmModule });
      registerFile(host, h, 'ZELDA', { wasmModule });
      registerFile(host, h, 'HERO3', { wasmModule });

      // Give Slot 0 Wooden Sword and save.
      launchSlot(host, h, 0);
      requireEnterLocalCaveOrDungeon(host, h, { expectedMode: MODE.CAVE, label: 'Slot 0 sword cave' });
      collectCavePedestal(host, h, 'center');
      exitCave(host, h);
      triggerQuickSave(host, h);

      // Launch Slot 1 -> Q2, no sword.
      host.reset(h, 905, 0);
      const t1 = launchSlot(host, h, 1);
      assert(t1.quest2, 'Slot 1 is Quest 2');
      assertEqual(t1.sword, 0, 'Slot 1 has no sword');

      // Launch Slot 2 -> Q1, no sword.
      host.reset(h, 905, 0);
      const t2 = launchSlot(host, h, 2);
      assert(!t2.quest2, 'Slot 2 is Quest 1');
      assertEqual(t2.sword, 0, 'Slot 2 has no sword');
    },
  });

  registry.define({
    id: 'T2-F09-01',
    tier: 2,
    features: [9],
    area: 'A3',
    properties: ['precondition'],
    profile: 'DIRECT-FAST',
    title: 'Blank name registration is refused cleanly and >8 char entry wraps cursor within 8-char limit',
    run({ host }) {
      const h = host.init(906);
      enterSubModeFromFileSelect(host, h, MODE.NAME_REGISTER);
      // Confirm blank name -> slot 0 must remain empty (cannot launch).
      pulseButton(host, h, BTN.START, 2, 4);
      const tryEmpty = launchSlot(host, h, 0);
      assertEqual(tryEmpty.mode, MODE.FILE_SELECT, 'blank name did not create launchable slot');

      // Type 10 'A's + B space-advance -> wraps cleanly, registers valid slot.
      enterSubModeFromFileSelect(host, h, MODE.NAME_REGISTER);
      for (let i = 0; i < 10; i++) pulseButton(host, h, BTN.A, 2, 2);
      pulseButton(host, h, BTN.B, 2, 2);
      pulseButton(host, h, BTN.START, 2, 6);
      const t = launchSlot(host, h, 0);
      assertEqual(t.mode, MODE.OVERWORLD, 'wrapped 8-char name launches cleanly');
    },
  });

  registry.define({
    id: 'T2-F09-02',
    tier: 2,
    features: [9],
    area: 'A3',
    properties: ['precondition'],
    profile: 'DIRECT-FAST',
    title: 'When all 3 slots are occupied, 4th registration is blocked until a slot is eliminated',
    run({ host, wasmModule }) {
      const h = host.init(907);
      const r0 = slotRegionRange(0);
      const r1 = slotRegionRange(1);
      const r2 = slotRegionRange(2);
      const sram0 = host.saveExport(h).bytes;

      registerFile(host, h, 'ONE', { wasmModule });
      const sram1 = host.saveExport(h).bytes;
      assert(diffSramBytes(sram0, sram1, r0.start, r0.end).changedCount > 0, 'Slot 0 populated by ONE');

      registerFile(host, h, 'TWO', { wasmModule });
      const sram2 = host.saveExport(h).bytes;
      assert(diffSramBytes(sram1, sram2, r1.start, r1.end).changedCount > 0, 'Slot 1 populated by TWO');

      registerFile(host, h, 'THREE', { wasmModule });
      const sram3 = host.saveExport(h).bytes;
      assert(diffSramBytes(sram2, sram3, r2.start, r2.end).changedCount > 0, 'Slot 2 populated by THREE');

      // Attempt 4th registration ('FOUR') with all 3 slots occupied -> must NOT overwrite any slot!
      host.reset(h, 907, 0);
      enterFileSelect(host, h);
      pulseButton(host, h, BTN.SELECT, 2, 2);
      pulseButton(host, h, BTN.SELECT, 2, 2);
      pulseButton(host, h, BTN.SELECT, 2, 2);
      pulseButton(host, h, BTN.START, 2, 4);
      if (readTel(host, h).t.mode === MODE.NAME_REGISTER) {
        typeNameInRegister(host, h, 'FOUR');
      }
      assertEqual(
        diffSramBytes(sram3, host.saveExport(h).bytes).changedCount,
        0,
        '4th registration blocked with 3 full slots'
      );

      // Eliminate Slot 0, then verify 'FOUR' registers into freed Slot 0 and launches cleanly!
      eliminateSlot(host, h, 0);
      const sramPostElim = host.saveExport(h).bytes;
      assert(diffSramBytes(sram3, sramPostElim, r0.start, r0.end).changedCount > 0, 'Eliminating Slot 0 cleared slot 0 bytes');
      registerFile(host, h, 'FOUR', { wasmModule });
      const sram4 = host.saveExport(h).bytes;
      assert(diffSramBytes(sramPostElim, sram4, r0.start, r0.end).changedCount > 0, 'Slot 0 re-populated by FOUR after elimination');
      assertEqual(launchSlot(host, h, 0).mode, MODE.OVERWORLD, 'Re-registered Slot 0 FOUR launches OVERWORLD');
    },
  });

  registry.define({
    id: 'T2-F09-03',
    tier: 2,
    features: [9],
    area: 'A3',
    properties: ['precondition'],
    profile: 'DIRECT-FAST',
    title: 'Pressing START on an empty unregistered slot stays on FileSelect (mode === 3)',
    run({ host }) {
      const h = host.init(908);
      enterFileSelect(host, h);
      const t = pulseButton(host, h, BTN.START, 2, 6);
      assertEqual(t.mode, MODE.FILE_SELECT, 'empty slot must not launch Overworld');
    },
  });

  registry.define({
    id: 'T2-F09-04',
    tier: 2,
    features: [9],
    area: 'A3',
    properties: ['precondition'],
    profile: 'DIRECT-FAST',
    title: 'Near-miss names ("ZELD", "ZELDAA", "ZELDA1") stay Quest 1 — ONLY exact "ZELDA" unlocks Q2',
    run({ host, wasmModule }) {
      const cols = calibrateKeyboardGrid(wasmModule);
      // Positive control FIRST: exact "ZELDA" MUST unlock Quest 2 via strict FILE_SELECT -> NAME_REGISTER!
      const hPos = host.init(909);
      assertEqual(enterFileSelect(host, hPos, { strict: true }).mode, MODE.FILE_SELECT, 'pos FILE_SELECT');
      assertEqual(enterSubModeFromFileSelect(host, hPos, MODE.NAME_REGISTER).mode, MODE.NAME_REGISTER, 'pos NAME_REGISTER');
      typeNameInRegister(host, hPos, 'ZELDA', cols);
      const tPos = launchSlot(host, hPos, 0);
      assertEqual(tPos.mode, MODE.OVERWORLD, 'ZELDA launched OVERWORLD');
      assert(tPos.quest2, 'Positive control: exact "ZELDA" MUST unlock Quest 2');
      host.destroy(hPos);

      // Negative controls: near-miss strings must strictly stay Quest 1.
      for (const nearMiss of ['ZELD', 'ZELDAA', 'ZELDA1']) {
        const h = host.init(909);
        assertEqual(enterFileSelect(host, h, { strict: true }).mode, MODE.FILE_SELECT, `${nearMiss} FILE_SELECT`);
        assertEqual(enterSubModeFromFileSelect(host, h, MODE.NAME_REGISTER).mode, MODE.NAME_REGISTER, `${nearMiss} NAME_REGISTER`);
        typeNameInRegister(host, h, nearMiss, cols);
        const t = launchSlot(host, h, 0);
        assertEqual(t.mode, MODE.OVERWORLD, `${nearMiss} launched OVERWORLD`);
        assert(!t.quest2, `Near-miss "${nearMiss}" must NOT unlock Quest 2!`);
        host.destroy(h);
      }
    },
  });

  registry.define({
    id: 'T2-F09-05',
    tier: 2,
    features: [9],
    area: 'A3',
    properties: ['postcondition'],
    profile: 'DIRECT-FAST',
    title: 'Eliminating and re-registering Slot 0 wipes prior sword, rupees, deaths, and triforce cleanly',
    run({ host, wasmModule }) {
      const h = host.init(910);
      acquireWoodenSword(host, h, { wasmModule });
      triggerQuickSave(host, h);
      host.reset(h, 910, 0);
      eliminateSlot(host, h, 0);
      registerFile(host, h, 'FRESH', { wasmModule });
      const t = launchSlot(host, h, 0);
      assertEqual(t.sword, 0, 'sword wiped');
      assertEqual(t.rupees, 0, 'rupees wiped');
      assertEqual(t.deathsLow8, 0, 'deaths wiped');
      assertEqual(t.triforceMaskRaw, 0, 'triforce wiped');
    },
  });

  // =========================================================================
  // Feature #11 — Death Sequence, Game Over Menu & Respawn Rules
  // =========================================================================

  registry.define({
    id: 'T1-F11-01',
    tier: 1,
    features: [11],
    area: 'A3',
    properties: ['transition'],
    profile: 'DIRECT-FAST',
    title: 'Dropping to 0 HP transitions 6 -> 13 (Dying) -> 14 (GameOverMenu) with active death audio',
    run({ host, wasmModule }) {
      const h = host.init(1101);
      bootToOverworld(host, h, { name: 'LINK', wasmModule });
      const res = dieOnEnemyScreen(host, h);
      assert(res.sawDying, 'Expected to observe Dying (13) animation mode');
      assertEqual(res.t.mode, MODE.GAME_OVER_MENU, 'landed on GameOverMenu (14)');
      const pcm = stepAndCollectAudio(host, h, 20, BTN.NONE);
      assertNonSilentAudio(pcm.samples, { label: 'GameOver audio' });
    },
  });

  registry.define({
    id: 'T1-F11-02',
    tier: 1,
    features: [11],
    area: 'A3',
    properties: ['postcondition'],
    profile: 'DIRECT-FAST',
    title: 'CONTINUE after death increments deaths (+1), respawns at H-8 with exact 3 hearts, and keeps sword',
    run({ host, wasmModule }) {
      const h = host.init(1102);
      acquireWoodenSword(host, h, { wasmModule });
      dieOnEnemyScreen(host, h);
      const t = selectGameOverOption(host, h, 'CONTINUE');
      assertEqual(t.mode, MODE.OVERWORLD, 'CONTINUE enters OVERWORLD');
      assertEqual(t.screenId, OVERWORLD_START_SCREEN, 'respawned at H-8');
      assertEqual(t.hpHalf, 6, 'exact 3 full hearts');
      assertEqual(t.sword, 1, 'sword retained');
      assertEqual(t.deathsLow8, 1, 'deaths incremented to 1');
    },
  });

  registry.define({
    id: 'T1-F11-03',
    tier: 1,
    features: [11],
    area: 'A3',
    properties: ['postcondition'],
    profile: 'DIRECT-FAST',
    title: 'SAVE on GameOver increments deaths (+1), persists sword in SRAM, and restores 3 hearts on reload',
    run({ host, wasmModule }) {
      const h = host.init(1103);
      acquireWoodenSword(host, h, { wasmModule });
      host.clearSaveDirty(h);
      dieOnEnemyScreen(host, h);
      selectGameOverOption(host, h, 'SAVE');
      assertEqual(host.isSaveDirty(h), 1, 'SAVE sets save_dirty');
      const sram = host.saveExport(h).bytes;
      assertValidSram(sram, 'post-death-save');

      host.reset(h, 1103, 1);
      assertEqual(host.saveLoad(h, sram), 1, 'reload SRAM');
      const t = launchSlot(host, h, 0);
      assertEqual(t.sword, 1, 'sword persisted by SAVE');
      assertEqual(t.deathsLow8, 1, 'deaths=1 persisted');
      assertEqual(t.hpHalf, 6, 'respawn 3 hearts');
    },
  });

  registry.define({
    id: 'T1-F11-04',
    tier: 1,
    features: [11],
    area: 'A3',
    properties: ['postcondition'],
    profile: 'DIRECT-FAST',
    title: 'RETRY on GameOver discards unsaved Wooden Sword and leaves deaths unchanged',
    run({ host, wasmModule }) {
      const h = host.init(1104);
      bootToOverworld(host, h, { name: 'LINK', wasmModule });
      requireEnterLocalCaveOrDungeon(host, h, { expectedMode: MODE.CAVE, label: 'H-8 unsaved sword cave' });
      collectCavePedestal(host, h, 'center');
      const out = exitCave(host, h);
      assertEqual(out.sword, 1, 'acquired unsaved sword');

      dieOnEnemyScreen(host, h);
      selectGameOverOption(host, h, 'RETRY');
      const t = launchSlot(host, h, 0);
      assertEqual(t.sword, 0, 'RETRY discarded unsaved sword');
      assertEqual(t.deathsLow8, 0, 'RETRY did not increment deaths');
    },
  });

  registry.define({
    id: 'T1-F11-05',
    tier: 1,
    features: [11],
    area: 'A3',
    properties: ['postcondition'],
    profile: 'DIRECT-FAST',
    title: 'Quick-Save persists acquired Wooden Sword in SRAM with exact delta deaths === 0',
    run({ host, wasmModule }) {
      const h = host.init(1105);
      const sramPre = host.saveExport(h).bytes;
      acquireWoodenSword(host, h, { wasmModule });
      host.clearSaveDirty(h);
      const qsTel = triggerQuickSave(host, h);
      assertEqual(qsTel.mode, MODE.FILE_SELECT, 'Quick-Save returns directly to FileSelect (never DYING)');
      assertEqual(host.isSaveDirty(h), 1, 'Quick-Save sets save_dirty');
      const sram = host.saveExport(h).bytes;
      assertValidSram(sram, 'quicksave-sram');
      assert(diffSramBytes(sramPre, sram).changedCount > 0, 'Quick-Save wrote mutated SRAM bytes');
      assertEqual(host.reset(h, 1105, 1), 1, 'hard reset');
      assertEqual(host.saveLoad(h, sram), 1, 'reload quick-saved SRAM');
      const t = launchSlot(host, h, 0);
      assertEqual(t.sword, 1, 'sword persisted');
      assertEqual(t.deathsLow8, 0, 'Quick-Save incurred 0 death penalty');
    },
  });

  registry.define({
    id: 'T2-F11-01',
    tier: 2,
    features: [11],
    area: 'A3',
    properties: ['invariant'],
    profile: 'NAV-MEDIUM',
    title: 'Respawning with >3 Heart Containers still sets exact hp_half === 6 (3 full hearts, not max)',
    run({ host, checkpoints }) {
      const h = host.init(1106);
      checkpoints.loadInto(host, h, 'CP_FIVE_HEARTS', CHECKPOINT_BUILDERS.CP_FIVE_HEARTS);
      assert(readTel(host, h).t.maxHpHalf >= 10, 'Need >=5 Heart Containers for respawn-at-3H check');
      dieOnEnemyScreen(host, h);
      const t = selectGameOverOption(host, h, 'CONTINUE');
      assertEqual(t.hpHalf, 6, 'respawn exact 3 full hearts (6 half-hearts)');
      assert(t.maxHpHalf >= 10, 'maxHpHalf preserved');
    },
  });

  registry.define({
    id: 'T2-F11-02',
    tier: 2,
    features: [11],
    area: 'A3',
    properties: ['postcondition'],
    profile: 'NAV-MEDIUM',
    title: 'Dying while sword_cursed (Q2 Red Bubble) and choosing CONTINUE clears sword_cursed to 0',
    run({ host, checkpoints }) {
      const h = host.init(1107);
      checkpoints.loadInto(host, h, 'CP_Q2_ZELDA', CHECKPOINT_BUILDERS.CP_Q2_ZELDA);
      enterQ1Dungeon(host, h, LANDMARKS.Q1_L1_H4, 1);
      // Q2 Level 1 r60 (1 room East of entrance r59) spawns Red + Blue Bubbles (enemy_seed 20).
      assert(scrollToNeighbor(host, h, DIR.RIGHT, { verifyHud: false }).crossed, 'Entered Q2 L1 r60 Bubble room');
      const patrol = [
        [80, 128], [160, 128], [160, 176], [80, 176], [120, 144],
        [96, 112], [144, 112], [144, 160], [96, 160], [120, 128],
      ];
      for (let i = 0; i < 40 && !readTel(host, h).t.swordCursed; i++) {
        const [tx, ty] = patrol[i % patrol.length];
        walkTo(host, h, tx, ty, { maxFrames: 45, tolerance: 4 });
        if (readTel(host, h).t.swordCursed) break;
        stepFrames(host, h, 8, BTN.NONE);
      }
      assert(readTel(host, h).t.swordCursed, 'Expected to encounter Q2 Red Bubble curse in r60');
      // Leave r60 immediately (avoid Blue Bubble cure) -> Overworld -> die while swordCursed!
      scrollToNeighbor(host, h, DIR.LEFT, { verifyHud: false });
      scrollToNeighbor(host, h, DIR.DOWN, { verifyHud: false });
      assert(readTel(host, h).t.swordCursed, 'Q2 Red Bubble permanent curse must persist across rooms & Overworld');
      dieOnEnemyScreen(host, h);
      const t = selectGameOverOption(host, h, 'CONTINUE');
      assert(!t.swordCursed, 'Death + CONTINUE must clear Q2 sword_cursed');
    },
  });

  registry.define({
    id: 'T2-F11-03',
    tier: 2,
    features: [11],
    area: 'A3',
    properties: ['precondition'],
    profile: 'DIRECT-FAST',
    title: 'Mashing buttons during Dying (13) spin animation never aborts animation before GameOverMenu (14)',
    run({ host, wasmModule }) {
      const h = host.init(1108);
      bootToOverworld(host, h, { name: 'LINK', wasmModule });
      navigateOverworld(host, h, LANDMARKS.EAST_START_I8);
      // Seek fatal damage then mash buttons throughout Dying (13).
      let dyingFrames = 0;
      for (let i = 0; i < 4000; i++) {
        const { t } = readTel(host, h);
        if (t.mode === MODE.DYING) {
          dyingFrames += 1;
          stepFrames(host, h, 1, BTN.START | BTN.SELECT | BTN.A | BTN.B | BTN.UP);
        } else if (t.mode === MODE.GAME_OVER_MENU) {
          break;
        } else {
          combatMicroBot(host, h, { maxFrames: 60, seekDamage: true });
        }
      }
      assert(dyingFrames >= 20, `Expected full Dying animation frames (>=20), got ${dyingFrames}`);
      assertEqual(readTel(host, h).t.mode, MODE.GAME_OVER_MENU, 'arrived cleanly at GameOverMenu');
    },
  });

  registry.define({
    id: 'T2-F11-04',
    tier: 2,
    features: [11],
    area: 'A3',
    properties: ['invariant'],
    profile: 'DIRECT-FAST',
    title: '3 consecutive deaths persisted via SAVE restore exact monotonic deaths === 3 across SRAM reload',
    run({ host, wasmModule }) {
      const h = host.init(1109);
      bootToOverworld(host, h, { name: 'LINK', wasmModule });
      dieOnEnemyScreen(host, h);
      selectGameOverOption(host, h, 'CONTINUE');
      dieOnEnemyScreen(host, h);
      selectGameOverOption(host, h, 'CONTINUE');
      dieOnEnemyScreen(host, h);
      selectGameOverOption(host, h, 'SAVE');
      const sram = host.saveExport(h).bytes;
      host.reset(h, 1109, 1);
      assertEqual(host.saveLoad(h, sram), 1, 'reload 3-death SRAM');
      const t = launchSlot(host, h, 0);
      assertEqual(t.deathsLow8, 3, 'persisted monotonic deaths === 3');
    },
  });

  registry.define({
    id: 'T2-F11-05',
    tier: 2,
    features: [11],
    area: 'A3',
    properties: ['postcondition'],
    profile: 'NAV-MEDIUM',
    title: 'Dying inside Level 1: CONTINUE respawns at L1 entry (dungeon=1), whereas SAVE->reload starts at H-8',
    run({ host, checkpoints }) {
      const h = host.init(1110);
      checkpoints.loadInto(host, h, 'CP_WOODEN_SWORD', CHECKPOINT_BUILDERS.CP_WOODEN_SWORD);
      enterQ1Dungeon(host, h, LANDMARKS.Q1_L1_H4, 1);

      const dieInsideL1 = () => {
        scrollToNeighbor(host, h, DIR.RIGHT, { verifyHud: false });
        for (let i = 0; i < 36 && readTel(host, h).t.mode !== MODE.GAME_OVER_MENU; i++) {
          combatMicroBot(host, h, { maxFrames: 120, seekDamage: true });
          stepFrames(host, h, 30, BTN.NONE);
        }
        assertEqual(readTel(host, h).t.mode, MODE.GAME_OVER_MENU, 'reached GameOver inside L1');
      };

      // Part 1: CONTINUE inside L1 respawns at L1 entrance (mode=DUNGEON, dungeonId=1, 3 hearts).
      dieInsideL1();
      const cont = selectGameOverOption(host, h, 'CONTINUE');
      assertEqual(cont.mode, MODE.DUNGEON, 'CONTINUE stays in Dungeon');
      assertEqual(cont.dungeonId, 1, 'CONTINUE respawns in Level 1');
      assertEqual(cont.hpHalf, 6, 'CONTINUE respawns with 3 hearts');

      // Part 2: SAVE inside L1 -> export SRAM -> hard reset -> reload spawns on Overworld H-8 (119)!
      dieInsideL1();
      selectGameOverOption(host, h, 'SAVE');
      const sram = host.saveExport(h).bytes;
      assertValidSram(sram, 'L1-death-save');
      assertEqual(host.reset(h, 1110, 1), 1, 'hard reset');
      assertEqual(host.saveLoad(h, sram), 1, 'reload L1 saved SRAM');
      const reloaded = launchSlot(host, h, 0);
      assertEqual(reloaded.mode, MODE.OVERWORLD, 'SAVE->reload starts in OVERWORLD');
      assertEqual(reloaded.screenId, OVERWORLD_START_SCREEN, 'SAVE->reload starts at H-8 (119)');
      assertEqual(reloaded.dungeonId, 0, 'SAVE->reload clears dungeonId to 0');
      assertEqual(reloaded.hpHalf, 6, 'SAVE->reload spawns with 3 full hearts');
    },
  });

  // =========================================================================
  // Feature #12 — Ending Cutscene, Credits & Second Quest Unlock
  // =========================================================================

  registry.define({
    id: 'T1-F12-01',
    tier: 1,
    features: [12],
    area: 'A3',
    properties: ['transition'],
    profile: 'DEEP-CAMPAIGN',
    title: 'Collecting Triforce of Power (0x100) after Ganon opens north shutter into Zelda room',
    run({ host, checkpoints }) {
      const h = host.init(1201);
      enterL9GanonRoom(host, h, checkpoints, { defeatGanon: true });
      const t = readTel(host, h).t;
      assert(t.hasTriforceOfPower, 'Triforce of Power required');
      const sc = scrollToNeighbor(host, h, DIR.UP, { verifyHud: false });
      assert(sc.crossed, 'North shutter to Zelda room must open after Triforce of Power');
    },
  });

  registry.define({
    id: 'T1-F12-02',
    tier: 1,
    features: [12],
    area: 'A3',
    properties: ['transition'],
    profile: 'DEEP-CAMPAIGN',
    title: 'Reaching Princess Zelda sets zeldaRescued (0x200), plays Rescue Fanfare, and enters Ending (15)',
    run({ host, checkpoints }) {
      const h = host.init(1202);
      const t = triggerZeldaEnding(host, h, checkpoints);
      const pcm = stepAndCollectAudio(host, h, 30, BTN.NONE);
      assert(t.zeldaRescued, 'zeldaRescued bit 0x200 set');
      assertEqual(t.mode, MODE.ENDING, 'entered Ending (15)');
      assertNonSilentAudio(pcm.samples, { label: 'Rescue Fanfare' });
    },
  });

  registry.define({
    id: 'T1-F12-03',
    tier: 1,
    features: [12],
    area: 'A3',
    properties: ['liveness'],
    profile: 'DEEP-CAMPAIGN',
    title: 'Ending (15) transitions cleanly into Credits (16) with scrolling credits and ENDING_CREDITS track',
    run({ host, checkpoints }) {
      const h = host.init(1203);
      triggerZeldaEnding(host, h, checkpoints);
      for (let f = 0; f < 1800 && readTel(host, h).t.mode !== MODE.CREDITS; f += 10) {
        stepFrames(host, h, 10, BTN.NONE);
      }
      assertEqual(readTel(host, h).t.mode, MODE.CREDITS, 'transitioned to Credits (16)');
      const fb1 = host.renderRgba(h).pixels;
      const pcm = stepAndCollectAudio(host, h, 40, BTN.NONE);
      const fb2 = host.renderRgba(h).pixels;
      assert(diffRegions(fb1, fb2).changedPixels > 0, 'Credits scroll visually');
      assertNonSilentAudio(pcm.samples, { label: 'ENDING_CREDITS BGM' });
    },
  });

  registry.define({
    id: 'T1-F12-04',
    tier: 1,
    features: [12],
    area: 'A3',
    properties: ['postcondition'],
    profile: 'DEEP-CAMPAIGN',
    title: 'Pressing START at end of Credits (16) converts slot to Quest 2 and returns to FileSelect (3)',
    run({ host, checkpoints }) {
      const h = host.init(1204);
      triggerZeldaEnding(host, h, checkpoints);
      for (let f = 0; f < 3600 && readTel(host, h).t.mode !== MODE.FILE_SELECT; f += 20) {
        stepFrames(host, h, 18, BTN.NONE);
        pulseButton(host, h, BTN.START, 2, 2);
      }
      assertEqual(readTel(host, h).t.mode, MODE.FILE_SELECT, 'Credits START returned to FileSelect');
      assertEqual(host.isSaveDirty(h), 1, 'Q2 conversion marked save_dirty');
    },
  });

  registry.define({
    id: 'T1-F12-05',
    tier: 1,
    features: [12],
    area: 'A3',
    properties: ['postcondition'],
    profile: 'DEEP-CAMPAIGN',
    title: 'Launching Q1-completed slot starts Quest 2 at H-8 with sword=0, triforce=0, hp_half=6',
    run({ host, checkpoints }) {
      const h = host.init(1205);
      triggerZeldaEnding(host, h, checkpoints);
      for (let f = 0; f < 3600 && readTel(host, h).t.mode !== MODE.FILE_SELECT; f += 20) {
        stepFrames(host, h, 18, BTN.NONE);
        pulseButton(host, h, BTN.START, 2, 2);
      }
      const t = launchSlot(host, h, 0);
      assert(t.quest2, 'converted slot must launch Quest 2');
      assertEqual(t.screenId, OVERWORLD_START_SCREEN, 'starts at H-8');
      assertEqual(t.sword, 0, 'fresh Q2 sword=0');
      assertEqual(t.triforceMaskRaw, 0, 'fresh Q2 triforce=0');
      assertEqual(t.hpHalf, 6, 'fresh Q2 3 hearts');
    },
  });

  registry.define({
    id: 'T2-F12-01',
    tier: 2,
    features: [12],
    area: 'A3',
    properties: ['precondition'],
    profile: 'DEEP-CAMPAIGN',
    title: 'Zelda north shutter stays sealed inside Ganon chamber before Ganon defeat and Triforce of Power pickup',
    run({ host, checkpoints }) {
      const h = host.init(1206);
      const { t, ganonRoom } = enterL9GanonRoom(host, h, checkpoints, { defeatGanon: false });
      assert(!t.hasTriforceOfPower && !t.zeldaRescued, 'Precondition: inside Ganon room pre-defeat');
      const north = scrollToNeighbor(host, h, DIR.UP, { verifyHud: false, maxSeekFrames: 160 });
      assert(
        !north.crossed || north.toScreen === ganonRoom,
        `Zelda north shutter must remain sealed prior to Triforce of Power (room ${ganonRoom} -> ${north.toScreen})`
      );
      assert(!readTel(host, h).t.zeldaRescued, 'Zelda not rescued while shutter sealed');
    },
  });

  registry.define({
    id: 'T2-F12-02',
    tier: 2,
    features: [12],
    area: 'A3',
    properties: ['invariant'],
    profile: 'DEEP-CAMPAIGN',
    title: 'Ending (15) Zelda dress shares SP0 Ring palette color with Link tunic (distinct from ring=0 green tunic)',
    run({ host, checkpoints, wasmModule }) {
      // Baseline: capture ring=0 Link tunic RGB set on fresh H-8 handle.
      const hBase = host.init(1217);
      const tBase = bootToOverworld(host, hBase, { name: 'BASE', wasmModule });
      assertEqual(tBase.ring, 0, 'Baseline handle has ring=0');
      const basePx = host.renderRgba(hBase).pixels;
      const baseBg = computePaletteHistogram(basePx, { x: 0, y: HUD_HEIGHT, w: FB_WIDTH, h: FB_HEIGHT - HUD_HEIGHT })[0].rgb;
      const baseCrop = extractRectRgba(basePx, { x: Math.max(0, tBase.linkX - 2), y: Math.max(HUD_HEIGHT, tBase.linkY - 2), w: 20, h: 20 });
      const baseTunicColors = new Set();
      for (let i = 0; i < baseCrop.length; i += 4) {
        const rgb = (baseCrop[i] << 16) | (baseCrop[i + 1] << 8) | baseCrop[i + 2];
        if (rgb !== 0 && rgb !== baseBg) baseTunicColors.add(rgb);
      }
      host.destroy(hBase);

      // Ending with Red Ring (ring === 2): Zelda dress must share a Ring SP0 color absent from ring=0 Link tunic!
      const h = host.init(1207);
      const t = triggerZeldaEnding(host, h, checkpoints);
      assertEqual(t.mode, MODE.ENDING, 'in Ending mode');
      assertEqual(t.ring, 2, 'Red Ring equipped in Ending');
      const { pixels } = host.renderRgba(h);
      assert2C02PaletteBudget(pixels, { label: 'Ending-SP0' });
      const bgRgb = computePaletteHistogram(pixels, { x: 0, y: HUD_HEIGHT, w: FB_WIDTH, h: FB_HEIGHT - HUD_HEIGHT })[0].rgb;
      const linkCrop = extractRectRgba(pixels, { x: Math.max(0, t.linkX - 4), y: Math.max(HUD_HEIGHT, t.linkY - 4), w: 24, h: 24 });
      const zeldaBand = extractRectRgba(pixels, { x: 88, y: 112, w: 80, h: 48 });
      const linkColors = new Set();
      for (let i = 0; i < linkCrop.length; i += 4) {
        const rgb = (linkCrop[i] << 16) | (linkCrop[i + 1] << 8) | linkCrop[i + 2];
        if (rgb !== 0 && rgb !== bgRgb) linkColors.add(rgb);
      }
      const sharedRingColors = new Set();
      for (let i = 0; i < zeldaBand.length; i += 4) {
        const rgb = (zeldaBand[i] << 16) | (zeldaBand[i + 1] << 8) | zeldaBand[i + 2];
        if (linkColors.has(rgb) && !baseTunicColors.has(rgb)) sharedRingColors.add(rgb);
      }
      assert(
        sharedRingColors.size >= 1,
        'Expected Link & Zelda in Ending to share an SP0 Red Ring color absent from ring=0 green tunic'
      );
    },
  });

  registry.define({
    id: 'T2-F12-03',
    tier: 2,
    features: [12],
    area: 'A3',
    properties: ['precondition'],
    profile: 'DEEP-CAMPAIGN',
    title: 'Early START/SELECT/A/B button mashing during Ending (15) never aborts cutscene before Credits (16)',
    run({ host, checkpoints }) {
      const h = host.init(1208);
      triggerZeldaEnding(host, h, checkpoints);
      assertEqual(readTel(host, h).t.mode, MODE.ENDING, 'entered Ending (15)');
      for (let i = 0; i < 60; i++) {
        stepFrames(host, h, 1, BTN.START | BTN.SELECT | BTN.A | BTN.B);
        const m = readTel(host, h).t.mode;
        assert(m === MODE.ENDING || m === MODE.CREDITS, `Ending aborted prematurely to mode ${m}`);
      }
    },
  });

  registry.define({
    id: 'T2-F12-04',
    tier: 2,
    features: [12],
    area: 'A3',
    properties: ['postcondition'],
    profile: 'DEEP-CAMPAIGN',
    title: 'Exporting SRAM immediately after Q1->Q2 conversion loads into fresh handle as Quest 2',
    run({ host, wasmModule, checkpoints }) {
      const h = host.init(1209);
      triggerZeldaEnding(host, h, checkpoints);
      for (let f = 0; f < 3600 && readTel(host, h).t.mode !== MODE.FILE_SELECT; f += 20) {
        stepFrames(host, h, 18, BTN.NONE);
        pulseButton(host, h, BTN.START, 2, 2);
      }
      const sram = host.saveExport(h).bytes;
      assertValidSram(sram, 'q2-converted-sram');
      const fresh = wasmModule.instantiate();
      try {
        const fh = fresh.init(1210);
        assertEqual(fresh.saveLoad(fh, sram), 1, 'load Q2 SRAM');
        const t = launchSlot(fresh, fh, 0);
        assert(t.quest2, 'reloaded converted slot launches Quest 2');
      } finally {
        fresh.close();
      }
    },
  });

  registry.define({
    id: 'T2-F12-05',
    tier: 2,
    features: [12],
    area: 'A3',
    properties: ['liveness'],
    profile: 'DEEP-CAMPAIGN',
    title: 'Completing Second Quest preserves quest === 2 on Credits START without quest counter overflow',
    run({ host, checkpoints }) {
      const h = host.init(1211);
      checkpoints.loadInto(host, h, 'CP_Q2_ALL8_TRIFORCE', CHECKPOINT_BUILDERS.CP_Q2_ALL8_TRIFORCE);
      const meta = checkpoints.getMeta('CP_Q2_ALL8_TRIFORCE');
      const { bombBItemId } = meta;
      // Saved slot spawns at H-8 with 3 hearts; heal to full at J-4 Fairy before climbing to Q2 Level 9 (A-1).
      navigateOverworld(host, h, LANDMARKS.FAIRY_J4);
      healAtFairyFountain(host, h);
      if (readTel(host, h).t.bombs < 1) {
        ensureRupees(host, h, 25);
        buyShopItem(host, h, {
          shopScreen: LANDMARKS.ARROW_SHOP_E5,
          slot: 'center',
          expectedCost: 20,
          label: 'Q2 L9 Bombs',
        });
      }
      navigateOverworld(host, h, LANDMARKS.Q2_L9_A1);
      selectBItem(host, h, bombBItemId);
      // OW_Q2_POS[0] = 0x1B -> entrance_tx = 11 (x=176), entrance_ty = 1 (y=80); bomb from (176,96) facing UP!
      for (let bTry = 0; bTry < 3 && readTel(host, h).t.mode === MODE.OVERWORLD; bTry++) {
        const bBefore = readTel(host, h).t.bombs;
        walkTo(host, h, 176, 96, { maxFrames: 160, tolerance: 2, axisFirst: 'x' });
        stepFrames(host, h, 1, BTN.UP);
        pulseButton(host, h, BTN.B, 2, 75);
        if (readTel(host, h).t.bombs < bBefore) {
          walkTo(host, h, 176, 80, { maxFrames: 70, tolerance: 2, axisFirst: 'y' });
          if (readTel(host, h).t.mode === MODE.CAVE) stepFrames(host, h, 24, BTN.NONE);
          if (readTel(host, h).t.mode === MODE.DUNGEON) break;
        }
      }
      const l9 =
        readTel(host, h).t.mode === MODE.DUNGEON
          ? readTel(host, h).t
          : requireEnterLocalCaveOrDungeon(host, h, {
              expectedMode: MODE.DUNGEON,
              expectedDungeonId: 9,
              label: 'Q2 Level 9 A-1',
            });
      assertEqual(l9.dungeonId, 9, 'Q2 Level 9 A-1.dungeonId');
      assert(l9.quest2, 'Inside Q2 Level 9');
      const res = completeQ2Level9(host, h, meta);
      assert(res.reached, 'Did not complete Q2 Zelda rescue');
      for (let f = 0; f < 3600 && readTel(host, h).t.mode !== MODE.FILE_SELECT; f += 20) {
        stepFrames(host, h, 18, BTN.NONE);
        pulseButton(host, h, BTN.START, 2, 2);
      }
      const t = launchSlot(host, h, 0);
      assert(t.quest2, 'quest remained Quest 2 without overflow');
    },
  });
}
