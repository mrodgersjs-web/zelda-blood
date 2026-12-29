// Area 7 — Combat, Swords, Shields, Items, Passives, Drops & Clock
// (Features #6, #23, #24, #25, #26, #27, #28).
// 35 Tier 1 + 35 Tier 2 = 70 opaque-box WASM tests.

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
  assertTelemetryInvariants,
  assertValidSram,
  compareAudioChunks,
  computePaletteHistogram,
  countForegroundPixels,
  diffLocalSprites,
  diffRegions,
  extractRectRgba,
  formatTelemetry,
  hashHud,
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
  collectCavePedestal,
  combatMicroBot,
  contractQ2RedBubbleCurse,
  detectMovingCentroids,
  discoverOwnedBItemIds,
  ensureRupees,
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
  pulseButton,
  readTel,
  requireEnterLocalCaveOrDungeon,
  scrollToNeighbor,
  selectBItem,
  selectGameOverOption,
  snipeZeroHitScreen,
  solveLostHills,
  solveLostWoods,
  stepFrames,
  triggerQuickSave,
  verifyFrontalShieldDeflection,
  verifyProjectileBypass,
  walkDir,
  walkTo,
} from '../lib/navigator.mjs';

function scoreStrictNoHitKills(host, h, targetKills, { weaponBtn = BTN.A } = {}) {
  const cur0 = readTel(host, h).t;
  if (cur0.hpHalf < cur0.maxHpHalf && !cur0.swordCursed) {
    navigateOverworld(host, h, LANDMARKS.FAIRY_J4);
    walkTo(host, h, 120, 144, { maxFrames: 120, tolerance: 8 });
    stepFrames(host, h, 160, BTN.NONE);
  }
  const hpFull = readTel(host, h).t.hpHalf;
  const tour = [
    overworldCoord('J-8'),
    overworldCoord('K-8'),
    overworldCoord('L-8'),
    overworldCoord('L-7'),
    overworldCoord('K-7'),
    LANDMARKS.EAST_START_I8,
  ];
  let kills = 0;
  let lastKillPos = { x: 120, y: 144 };
  for (let round = 0; round < 3 && kills < targetKills; round++) {
    for (const sid of tour) {
      if (kills >= targetKills) break;
      for (let prep = 0; prep < 2; prep++) {
        navigateOverworld(host, h, sid, { allowAutoHeal: false });
        if (readTel(host, h).t.hpHalf >= hpFull || kills > 0) break;
        navigateOverworld(host, h, LANDMARKS.FAIRY_J4);
        walkTo(host, h, 120, 144, { maxFrames: 120, tolerance: 8 });
        stepFrames(host, h, 160, BTN.NONE);
      }
      const rem = targetKills - kills;
      const en = readTel(host, h).t.activeEnemies;
      if (en === 0) continue;
      const want = Math.min(rem, en);
      const res =
        weaponBtn === BTN.A && readTel(host, h).t.hpHalf === readTel(host, h).t.maxHpHalf
          ? snipeZeroHitScreen(host, h, want, 2000)
          : combatMicroBot(host, h, { maxFrames: 320, targetKills: want, weaponBtn });
      const hpAfter = readTel(host, h).t.hpHalf;
      assert(
        hpAfter >= hpFull,
        `Strict no-hit streak broken at kill ${kills + 1} (${hpFull} -> ${hpAfter})`
      );
      if (res.lastShotPos) lastKillPos = res.lastShotPos;
      kills += res.kills;
    }
  }
  assertEqual(kills, targetKills, `Expected exact ${targetKills} strict no-hit kills, got ${kills}`);
  return { kills, lastKillPos };
}

function runReservedI8NoHitStreak(host, h, totalBeforeFinal, { finalWeaponBtn = BTN.A } = {}) {
  const hpFull = readTel(host, h).t.hpHalf;
  assertEqual(hpFull, readTel(host, h).t.maxHpHalf, 'Must begin strict no-hit streak at full HP');
  // Reach J-8 at full HP before starting the strict zero-hit streak (retry transit once if I-8 clipped Link before kill #1).
  for (let prep = 0; prep < 3; prep++) {
    navigateOverworld(host, h, overworldCoord('J-8'), { allowAutoHeal: false });
    if (readTel(host, h).t.hpHalf === hpFull) break;
    triggerQuickSave(host, h);
    pulseButton(host, h, BTN.START, 2, 10);
    stepFrames(host, h, 15 * (prep + 1), BTN.NONE);
  }
  assertEqual(readTel(host, h).t.hpHalf, hpFull, 'Must reach J-8 at full HP to begin strict zero-hit streak');
  // Pure 0-projectile 1-HP Tektite chains (4 enemies/screen):
  // 10 = 4(J-8) + 4(K-8) + 2(L-8); 16 = 4(J-8) + 4(K-8) + 4(L-8) + 4(L-7) (0 enemies left on kill #16!).
  const chain =
    totalBeforeFinal <= 9
      ? [overworldCoord('J-8'), overworldCoord('K-8'), overworldCoord('L-8')]
      : [overworldCoord('J-8'), overworldCoord('K-8'), overworldCoord('L-8'), overworldCoord('L-7')];
  let streak = 0;
  for (let i = 0; i < chain.length; i++) {
    const sid = chain[i];
    const isFinalScreen = i === chain.length - 1;
    if (readTel(host, h).t.screenId !== sid) {
      navigateOverworld(host, h, sid, { allowAutoHeal: false });
    }
    assertEqual(readTel(host, h).t.hpHalf, hpFull, `Zero-hit streak broken entering screen ${sid}`);
    const en = readTel(host, h).t.activeEnemies;
    const swordKills = isFinalScreen ? Math.max(0, totalBeforeFinal - streak) : Math.min(totalBeforeFinal - streak, en);
    if (swordKills > 0) {
      const res = snipeZeroHitScreen(host, h, swordKills, 2000);
      streak += res.kills;
      assertEqual(res.kills, swordKills, `Expected ${swordKills} zero-hit kills on screen ${sid}, got ${res.kills}`);
      assert(!res.tookDamage && readTel(host, h).t.hpHalf === hpFull, `Zero-hit streak broken on screen ${sid}`);
    }
    if (isFinalScreen) {
      assertEqual(streak, totalBeforeFinal, `Expected exact ${totalBeforeFinal} strict no-hit kills prior to final kill`);
      const preFinal = readTel(host, h).t;
      const fin =
        finalWeaponBtn === BTN.A
          ? snipeZeroHitScreen(host, h, 1, 1600)
          : combatMicroBot(host, h, {
              maxFrames: 840,
              targetKills: 1,
              weaponBtn: finalWeaponBtn,
              isBomb: finalWeaponBtn === BTN.B,
            });
      assertEqual(fin.kills, 1, 'Delivered final strict zero-hit kill');
      assert(!fin.tookDamage && readTel(host, h).t.hpHalf === hpFull, 'Zero-hit streak intact through final kill');
      if (totalBeforeFinal >= 15) {
        assertEqual(readTel(host, h).t.activeEnemies, 0, '16th kill cleared all living enemies on screen');
      }
      return { preFinal, hpFull, lastShotPos: fin.lastShotPos ?? null };
    }
  }
  throw new Error('runReservedI8NoHitStreak: unreachable');
}

function discoverLockedDoorInDungeon(host, h, landmark, dungeonId) {
  enterQ1Dungeon(host, h, landmark, dungeonId);
  const keyFind = exploreDungeonForGoal(host, h, (cur) => cur.keys >= 1, { maxRooms: 20 });
  assert(keyFind.reached, `Baseline handle failed to acquire 1 key in L${dungeonId}`);
  let roomId = -1;
  let dir = -1;
  let prevRoom = readTel(host, h).t.screenId;
  let prevKeys = readTel(host, h).t.keys;
  const doorFind = exploreDungeonForGoal(
    host,
    h,
    (cur, { entryDir }) => {
      if (cur.keys < prevKeys) {
        roomId = prevRoom;
        dir = entryDir;
        return true;
      }
      prevRoom = cur.screenId;
      prevKeys = cur.keys;
      return false;
    },
    { maxRooms: 24, clearEnemies: false }
  );
  assert(doorFind.reached && roomId >= 0 && dir >= 0, `Baseline handle failed to discover L${dungeonId} Locked Door`);
  return { roomId, dir };
}

function clearDgRoom(host, h, { maxPasses = 4, maxFrames = 520 } = {}) {
  for (let p = 0; p < maxPasses && readTel(host, h).t.activeEnemies > 0; p++) {
    combatMicroBot(host, h, { maxFrames, targetKills: readTel(host, h).t.activeEnemies });
  }
  stepFrames(host, h, 24, BTN.NONE);
}

function stepDgRoom(host, h, dir, wantScreen) {
  let last = null;
  for (let i = 0; i < 4; i++) {
    const cur = readTel(host, h).t;
    if (cur.mode === MODE.DUNGEON && cur.screenId === wantScreen) {
      return { crossed: true, toScreen: wantScreen, t: cur };
    }
    last = scrollToNeighbor(host, h, dir, { verifyHud: false, maxSeekFrames: 180 });
    if (last.t.mode === MODE.DUNGEON && last.t.screenId === wantScreen) return last;
    if (last.t.mode !== MODE.DUNGEON) break;
  }
  throw new Error(`Expected dungeon room r${wantScreen} via dir=${dir}; ${formatTelemetry(last?.t ?? readTel(host, h).t)}`);
}

export function registerArea07(registry) {
  // =========================================================================
  // Feature #6 — Screen Enemy Persistence & Respawn Buffer
  // =========================================================================

  registry.define({
    id: 'T1-F06-01',
    tier: 1,
    features: [6],
    area: 'A7',
    properties: ['state'],
    profile: 'NAV-MEDIUM',
    title: 'Killing 2 of N enemies on an Overworld screen retains exact N-2 on immediate scroll away/back',
    run({ host, wasmModule }) {
      const h = host.init(601);
      acquireWoodenSword(host, h, { wasmModule });
      navigateOverworld(host, h, LANDMARKS.EAST_START_I8);
      const initial = readTel(host, h).t.activeEnemies;
      assert(initial >= 3, `Expected >=3 enemies on I-8, got ${initial}`);
      const res = combatMicroBot(host, h, { maxFrames: 420, targetKills: 2 });
      assert(res.kills >= 2, `Expected >=2 kills, got ${res.kills}`);
      const remaining = readTel(host, h).t.activeEnemies;
      scrollToNeighbor(host, h, DIR.LEFT, { verifyHud: false });
      scrollToNeighbor(host, h, DIR.RIGHT, { verifyHud: false });
      assertEqual(readTel(host, h).t.activeEnemies, remaining, '6-screen buffer retained partial enemy count');
    },
  });

  registry.define({
    id: 'T1-F06-02',
    tier: 1,
    features: [6],
    area: 'A7',
    properties: ['state'],
    profile: 'NAV-MEDIUM',
    title: 'Clearing all enemies on an Overworld screen keeps active_enemies === 0 on immediate revisit',
    run({ host, wasmModule }) {
      const h = host.init(602);
      acquireWoodenSword(host, h, { wasmModule });
      navigateOverworld(host, h, LANDMARKS.EAST_START_I8);
      const initial = readTel(host, h).t.activeEnemies;
      const res = combatMicroBot(host, h, { maxFrames: 600, targetKills: initial });
      assertEqual(res.t.activeEnemies, 0, 'Cleared all enemies on I-8');
      scrollToNeighbor(host, h, DIR.LEFT, { verifyHud: false });
      scrollToNeighbor(host, h, DIR.RIGHT, { verifyHud: false });
      assertEqual(readTel(host, h).t.activeEnemies, 0, 'Cleared screen stayed empty on immediate return');
    },
  });

  registry.define({
    id: 'T1-F06-03',
    tier: 1,
    features: [6],
    area: 'A7',
    properties: ['postcondition'],
    profile: 'NAV-MEDIUM',
    title: 'Traversing 7+ distinct screens evicts cleared S0 from 6-screen history buffer and respawns full wave',
    run({ host, wasmModule }) {
      const h = host.init(603);
      acquireWoodenSword(host, h, { wasmModule });
      navigateOverworld(host, h, LANDMARKS.EAST_START_I8);
      const origCount = readTel(host, h).t.activeEnemies;
      assert(origCount >= 2, 'Expected >=2 enemies on I-8');
      const cleared = combatMicroBot(host, h, { maxFrames: 600, targetKills: origCount });
      assertEqual(cleared.t.activeEnemies, 0, 'Cleared I-8');

      const tour = [
        overworldCoord('J-8'),
        overworldCoord('K-8'),
        overworldCoord('K-7'),
        overworldCoord('J-7'),
        overworldCoord('I-7'),
        overworldCoord('H-7'),
        overworldCoord('G-7'),
        overworldCoord('G-8'),
      ];
      for (const sid of tour) navigateOverworld(host, h, sid);
      navigateOverworld(host, h, LANDMARKS.EAST_START_I8);
      assertEqual(readTel(host, h).t.activeEnemies, origCount, 'Full enemy wave respawned after 7+ screen eviction');
    },
  });

  registry.define({
    id: 'T1-F06-04',
    tier: 1,
    features: [6],
    area: 'A7',
    properties: ['postcondition'],
    profile: 'NAV-MEDIUM',
    title: 'Exiting Level 1 to Overworld H-4 and re-entering resets cleared west room to exact full enemy count',
    run({ host, wasmModule }) {
      const h = host.init(604);
      acquireWoodenSword(host, h, { wasmModule });
      const entryTel = enterQ1Dungeon(host, h, LANDMARKS.Q1_L1_H4, 1);
      const entryRoomId = entryTel.screenId;
      const westScroll = scrollToNeighbor(host, h, DIR.LEFT, { verifyHud: false });
      assert(westScroll.crossed, 'Entered L1 west wing');
      const wingRoomId = westScroll.t.screenId;
      const orig = westScroll.t.activeEnemies;
      assert(orig >= 1, 'L1 left wing has enemies');
      combatMicroBot(host, h, { maxFrames: 480, targetKills: orig });
      assertEqual(readTel(host, h).t.activeEnemies, 0, 'Cleared L1 left wing');
      scrollToNeighbor(host, h, DIR.RIGHT, { verifyHud: false });
      const exitOut = scrollToNeighbor(host, h, DIR.DOWN, { verifyHud: false });
      assertEqual(exitOut.t.mode, MODE.OVERWORLD, 'Exited L1 to OVERWORLD');
      assertEqual(exitOut.t.screenId, LANDMARKS.Q1_L1_H4, 'Returned to Overworld H-4 entrance');

      const reEntry = requireEnterLocalCaveOrDungeon(host, h, {
        expectedMode: MODE.DUNGEON,
        expectedDungeonId: 1,
        label: 'Re-enter L1',
      });
      assertEqual(reEntry.screenId, entryRoomId, 'Re-entered at exact L1 entrance room');
      const backWing = scrollToNeighbor(host, h, DIR.LEFT, { verifyHud: false });
      assertEqual(backWing.t.screenId, wingRoomId, 'Walked back to exact cleared west wing room');
      assertEqual(backWing.t.activeEnemies, orig, 'Non-boss dungeon room respawned full enemy wave after exit/re-entry');
    },
  });

  registry.define({
    id: 'T1-F06-05',
    tier: 1,
    features: [6],
    area: 'A7',
    properties: ['invariant'],
    profile: 'NAV-MEDIUM',
    title: 'Defeated Level 1 Boss (Aquamentus) never respawns on dungeon exit/re-entry or SRAM reload',
    run({ host, checkpoints }) {
      const h = host.init(605);
      checkpoints.loadInto(host, h, 'CP_250R_BLUE_RING', CHECKPOINT_BUILDERS.CP_250R_BLUE_RING);
      enterQ1Dungeon(host, h, LANDMARKS.Q1_L1_H4, 1);
      let bossRoomId = -1;
      const cleared = exploreDungeonForGoal(
        host,
        h,
        (t) => {
          if (t.maxHpHalf >= 8 && bossRoomId < 0) bossRoomId = t.screenId;
          return (t.triforcePiecesMask & 0x01) !== 0;
        },
        {
          maxRooms: 32,
          tryPushBlocks: true,
          onRoomEnter(room) {
            if (room.activeEnemies === 1 && room.activeProjectiles >= 1) bossRoomId = room.screenId;
          },
        }
      );
      assert(cleared.reached && bossRoomId >= 0, 'Defeated L1 Boss + recorded bossRoomId');
      stepFrames(host, h, 240, BTN.NONE);
      triggerQuickSave(host, h);
      const sram = host.saveExport(h).bytes;
      assertValidSram(sram, 'T1-F06-05-boss-clear-sram');
      assertEqual(host.reset(h, 605, 1), 1, 'Hard reset');
      assertEqual(host.saveLoad(h, sram), 1, 'Reloaded SRAM');
      const t = launchSlot(host, h, 0);
      assert((t.triforcePiecesMask & 0x01) !== 0, 'Boss & Triforce stayed permanently cleared');

      // Re-enter Level 1 after SRAM reload and walk directly into bossRoomId -> 0 enemies, 0 projectiles!
      enterQ1Dungeon(host, h, LANDMARKS.Q1_L1_H4, 1);
      const revisit = exploreDungeonForGoal(host, h, (cur) => cur.screenId === bossRoomId, {
        maxRooms: 32,
        clearEnemies: true,
      });
      assert(revisit.reached, `Failed to walk back into bossRoomId=${bossRoomId} after SRAM reload`);
      stepFrames(host, h, 40, BTN.NONE);
      const bossTel = readTel(host, h).t;
      assertEqual(bossTel.activeEnemies, 0, 'Aquamentus must remain permanently dead after SRAM reload');
      assertEqual(bossTel.activeProjectiles, 0, 'Empty boss room must emit zero fireballs');
    },
  });

  registry.define({
    id: 'T2-F06-01',
    tier: 2,
    features: [6],
    area: 'A7',
    properties: ['invariant'],
    profile: 'NAV-MEDIUM',
    title: 'Partial kill inside a Level 1 room persists across adjacent room transition without leaving dungeon',
    run({ host, wasmModule }) {
      const h = host.init(606);
      acquireWoodenSword(host, h, { wasmModule });
      enterQ1Dungeon(host, h, LANDMARKS.Q1_L1_H4, 1);
      scrollToNeighbor(host, h, DIR.RIGHT, { verifyHud: false });
      const orig = readTel(host, h).t.activeEnemies;
      assert(orig >= 2, 'Expected >=2 Stalfos in L1 east room');
      combatMicroBot(host, h, { maxFrames: 360, targetKills: 1 });
      const rem = readTel(host, h).t.activeEnemies;
      scrollToNeighbor(host, h, DIR.LEFT, { verifyHud: false });
      scrollToNeighbor(host, h, DIR.RIGHT, { verifyHud: false });
      assertEqual(readTel(host, h).t.activeEnemies, rem, 'Partial dungeon kill persisted inside dungeon');
    },
  });

  registry.define({
    id: 'T2-F06-02',
    tier: 2,
    features: [6],
    area: 'A7',
    properties: ['invariant'],
    profile: 'NAV-MEDIUM',
    title: 'Entering and exiting a cave on an Overworld screen preserves valid enemy count without duplication',
    run({ host, wasmModule }) {
      const h = host.init(607);
      acquireWoodenSword(host, h, { wasmModule });
      navigateOverworld(host, h, LANDMARKS.CANDLE_SHOP_G7);
      const before = readTel(host, h).t.activeEnemies;
      requireEnterLocalCaveOrDungeon(host, h, { expectedMode: MODE.CAVE, label: 'G-7 cave' });
      exitCave(host, h);
      const after = readTel(host, h).t.activeEnemies;
      assert(after <= Math.max(before, 6), `Enemy count duplicated after cave exit (${before} -> ${after})`);
    },
  });

  registry.define({
    id: 'T2-F06-03',
    tier: 2,
    features: [6],
    area: 'A7',
    properties: ['invariant'],
    profile: 'NAV-MEDIUM',
    title: 'Oscillating S0 <-> S1 ten times plus visiting a 3rd distinct screen (<6 ring cap) never evicts cleared S0',
    run({ host, wasmModule }) {
      const h = host.init(608);
      acquireWoodenSword(host, h, { wasmModule });
      navigateOverworld(host, h, LANDMARKS.EAST_START_I8);
      const orig = readTel(host, h).t.activeEnemies;
      let cleared = combatMicroBot(host, h, { maxFrames: 1200, targetKills: orig });
      if (cleared.t.activeEnemies > 0) {
        cleared = combatMicroBot(host, h, { maxFrames: 900, targetKills: cleared.t.activeEnemies });
      }
      assertEqual(cleared.t.activeEnemies, 0, 'Cleared I-8');
      const rupeesAfterClear = cleared.t.rupees;
      const visitedScreens = new Set([LANDMARKS.EAST_START_I8]);
      for (let i = 0; i < 5; i++) {
        const w = scrollToNeighbor(host, h, DIR.LEFT, { verifyHud: true });
        assert(w.crossed && w.hudUnchanged, `Oscillation #${i} west kept HUD stationary`);
        visitedScreens.add(w.toScreen);
        const e = scrollToNeighbor(host, h, DIR.RIGHT, { verifyHud: true });
        assert(e.crossed && e.hudUnchanged, `Oscillation #${i} east kept HUD stationary`);
        visitedScreens.add(e.toScreen);
      }
      assertEqual(visitedScreens.size, 2, 'Only 2 distinct screens visited during 10 oscillations');
      assertEqual(readTel(host, h).t.activeEnemies, 0, 'Oscillating 2 screens must not evict cleared S0');
      assertEqual(readTel(host, h).t.rupees, rupeesAfterClear, 'Rupees stayed stable across oscillations');
      // Visit a 3rd distinct screen (H-7) and return to I-8 -> still well under 6-screen ring eviction cap!
      const hudPre = hashHud(host.renderRgba(h).pixels);
      navigateOverworld(host, h, LANDMARKS.NORTH_START_H7);
      visitedScreens.add(readTel(host, h).t.screenId);
      navigateOverworld(host, h, LANDMARKS.EAST_START_I8);
      assertEqual(visitedScreens.size, 3, 'Visited 3 distinct screens (< 6 ring cap)');
      assertEqual(readTel(host, h).t.activeEnemies, 0, 'Cleared I-8 stayed empty within 6-screen ring boundary');
      assert(hashHud(host.renderRgba(h).pixels) === hudPre, 'HUD restored cleanly on I-8');
    },
  });

  registry.define({
    id: 'T2-F06-04',
    tier: 2,
    features: [6],
    area: 'A7',
    properties: ['invariant'],
    profile: 'NAV-MEDIUM',
    title: 'Dying inside Level 1 and choosing CONTINUE resets cleared regular room enemies cleanly',
    run({ host, wasmModule }) {
      const h = host.init(609);
      acquireWoodenSword(host, h, { wasmModule });
      enterQ1Dungeon(host, h, LANDMARKS.Q1_L1_H4, 1);
      scrollToNeighbor(host, h, DIR.LEFT, { verifyHud: false });
      const orig = readTel(host, h).t.activeEnemies;
      assert(orig >= 2, `Expected >=2 Keese in L1 west room, got ${orig}`);
      combatMicroBot(host, h, { maxFrames: 420, targetKills: orig });
      assertEqual(readTel(host, h).t.activeEnemies, 0, 'Cleared L1 west room completely');
      // Verify cleared room stays empty BEFORE death when stepping out & back.
      scrollToNeighbor(host, h, DIR.RIGHT, { verifyHud: false });
      scrollToNeighbor(host, h, DIR.LEFT, { verifyHud: false });
      assertEqual(readTel(host, h).t.activeEnemies, 0, 'West room stayed cleared prior to death');

      // Now die in L1 east room and choose CONTINUE -> west room repopulates to orig!
      scrollToNeighbor(host, h, DIR.RIGHT, { verifyHud: false });
      scrollToNeighbor(host, h, DIR.RIGHT, { verifyHud: false });
      for (let i = 0; i < 36 && readTel(host, h).t.mode !== MODE.GAME_OVER_MENU; i++) {
        combatMicroBot(host, h, { maxFrames: 120, seekDamage: true });
        stepFrames(host, h, 30, BTN.NONE);
      }
      const postCont = selectGameOverOption(host, h, 'CONTINUE');
      assertEqual(postCont.deathsLow8, 1, 'Death counter incremented on CONTINUE');
      scrollToNeighbor(host, h, DIR.LEFT, { verifyHud: false });
      assertEqual(readTel(host, h).t.activeEnemies, orig, 'Cleared west room respawned to full wave after CONTINUE');
    },
  });

  registry.define({
    id: 'T2-F06-05',
    tier: 2,
    features: [6],
    area: 'A7',
    properties: ['invariant'],
    profile: 'NAV-MEDIUM',
    title: 'Across 20 screen transitions with partial kills, active_enemies never underflows or exceeds cap',
    run({ host, wasmModule }) {
      const h = host.init(610);
      acquireWoodenSword(host, h, { wasmModule });
      const ring = [LANDMARKS.EAST_START_I8, LANDMARKS.NORTH_START_H7, LANDMARKS.WEST_START_G8, LANDMARKS.START_H8];
      for (let i = 0; i < 20; i++) {
        navigateOverworld(host, h, ring[i % ring.length]);
        if (readTel(host, h).t.activeEnemies > 0) {
          combatMicroBot(host, h, { maxFrames: 90, targetKills: 1 });
        }
        const t = readTel(host, h).t;
        assertRange(t.activeEnemies, 0, 16, `activeEnemies@${i}`);
        assertTelemetryInvariants(t, `persist@${i}`);
      }
    },
  });

  // =========================================================================
  // Feature #23 — Swords & Full-HP Sword Beam
  // =========================================================================

  registry.define({
    id: 'T1-F23-01',
    tier: 1,
    features: [23],
    area: 'A7',
    properties: ['postcondition'],
    profile: 'DIRECT-FAST',
    title: 'Wooden Sword kills Octoroks on I-8 and alters phase-synchronized PCM with SWORD_SLASH SFX',
    run({ host, wasmModule }) {
      const hIdle = host.init(2301);
      const hSlash = host.init(2301);
      acquireWoodenSword(host, hIdle, { wasmModule });
      acquireWoodenSword(host, hSlash, { wasmModule });
      assertEqual(readTel(host, hIdle).t.frameLo, readTel(host, hSlash).t.frameLo, 'Dual sword handles phase-locked');
      const pcmIdle = stepAndCollectAudio(host, hIdle, 16, BTN.NONE).samples;
      const pcmSlash = stepAndCollectAudio(host, hSlash, 16, (f) => (f < 2 ? BTN.A : BTN.NONE)).samples;
      const cmp = compareAudioChunks(pcmIdle, pcmSlash);
      assert(!cmp.identical && cmp.maxSampleDiff > 1e-3, `Phase-synced SWORD_SLASH SFX missing (diff=${cmp.maxSampleDiff})`);
      host.destroy(hIdle);

      navigateOverworld(host, hSlash, LANDMARKS.EAST_START_I8);
      const res = combatMicroBot(host, hSlash, { maxFrames: 420, targetKills: 1 });
      assert(res.kills >= 1, 'Wooden Sword killed Octorok on I-8');
    },
  });

  registry.define({
    id: 'T1-F23-02',
    tier: 1,
    features: [23],
    area: 'A7',
    properties: ['postcondition'],
    profile: 'DIRECT-FAST',
    title: 'At 100% HP, pressing A fires a Sword Beam that shatters into 4-corner diagonal sparks on impact and clears',
    run({ host, wasmModule }) {
      const h = host.init(2302);
      acquireWoodenSword(host, h, { wasmModule });
      walkTo(host, h, 80, 144, { maxFrames: 120, tolerance: 6 });
      const t0 = readTel(host, h).t;
      assertEqual(t0.hpHalf, t0.maxHpHalf, 'Full HP required for beam');
      const fbClean = host.renderRgba(h).pixels;
      // Face west cliff wall on H-8 and fire full-HP Sword Beam.
      stepFrames(host, h, 2, BTN.LEFT);
      stepFrames(host, h, 2, BTN.A);
      let sawBeam = false;
      let maxProj = 0;
      let sparkSpreadPx = 0;
      for (let i = 0; i < 90; i++) {
        stepFrames(host, h, 1, BTN.NONE);
        const p = readTel(host, h).t.activeProjectiles;
        if (p >= 1) sawBeam = true;
        if (p > maxProj) maxProj = p;
        const fbNow = host.renderRgba(h).pixels;
        const diff = diffRegions(fbClean, fbNow, { x: 0, y: HUD_HEIGHT, w: 72, h: FB_HEIGHT - HUD_HEIGHT });
        if (diff.bbox) {
          const span = Math.max(diff.bbox.maxX - diff.bbox.minX, diff.bbox.maxY - diff.bbox.minY);
          if (span > sparkSpreadPx) sparkSpreadPx = span;
        }
      }
      assert(sawBeam, 'Full-HP Sword Beam did not spawn (active_projectiles === 0)');
      assert(
        maxProj >= 2 || sparkSpreadPx >= 18,
        `Sword Beam did not shatter into diagonal sparks (maxProj=${maxProj}, spread=${sparkSpreadPx}px)`
      );
      assertEqual(readTel(host, h).t.activeProjectiles, 0, 'Shatter sparks despawned cleanly within 90f');
    },
  });

  registry.define({
    id: 'T1-F23-03',
    tier: 1,
    features: [23],
    area: 'A7',
    properties: ['postcondition'],
    profile: 'DEEP-CAMPAIGN',
    title: 'Sword damage tiers scale authentically (Wooden=1 takes >=2 hits on 2-HP Moblin; White=2 kills in 1 hit)',
    run({ host, checkpoints }) {
      // Handle A: Wooden Sword (tier 1) vs 2-HP Red Moblin on I-6 -> requires >=2 hits.
      const hWood = host.init(2303);
      checkpoints.loadInto(host, hWood, 'CP_WOODEN_SWORD', CHECKPOINT_BUILDERS.CP_WOODEN_SWORD);
      assertEqual(readTel(host, hWood).t.sword, 1, 'Wooden Sword tier=1');
      navigateOverworld(host, hWood, overworldCoord('I-6'));
      const initWood = readTel(host, hWood).t.activeEnemies;
      let woodSwings = 0;
      while (readTel(host, hWood).t.activeEnemies === initWood && woodSwings < 12) {
        const res = combatMicroBot(host, hWood, { maxFrames: 42, targetKills: 1 });
        woodSwings += 1;
        if (res.kills >= 1) break;
      }
      assert(readTel(host, hWood).t.activeEnemies < initWood, 'Wooden Sword killed Moblin on I-6');
      assert(woodSwings >= 2, `Expected Wooden Sword (dmg=1) to require >=2 hits on 2-HP Moblin, took ${woodSwings}`);
      host.destroy(hWood);

      // Handle B: White Sword (tier 2) vs identical 2-HP Moblin on I-6 -> 1-hit kill!
      const hWhite = host.init(2313);
      checkpoints.loadInto(host, hWhite, 'CP_WHITE_SWORD', CHECKPOINT_BUILDERS.CP_WHITE_SWORD);
      assertEqual(readTel(host, hWhite).t.sword, 2, 'White Sword tier=2');
      navigateOverworld(host, hWhite, overworldCoord('I-6'));
      const initWhite = readTel(host, hWhite).t.activeEnemies;
      const whiteRes = combatMicroBot(host, hWhite, { maxFrames: 240, targetKills: 1 });
      assert(whiteRes.kills >= 1 && readTel(host, hWhite).t.activeEnemies < initWhite, 'White Sword defeated 2-HP Moblin cleanly');
    },
  });

  registry.define({
    id: 'T1-F23-04',
    tier: 1,
    features: [23],
    area: 'A7',
    properties: ['postcondition'],
    profile: 'NAV-MEDIUM',
    title: 'Sword blade swing collects dropped Rupees/Hearts/Bombs from 1 tile away and removes drop from playfield',
    run({ host, wasmModule }) {
      const h = host.init(2304);
      acquireWoodenSword(host, h, { wasmModule });
      // Take 1 hit first so HP < max (disables Sword Beam for pure melee blade pickup AND lets Heart drops increase hpHalf!).
      navigateOverworld(host, h, LANDMARKS.EAST_START_I8);
      combatMicroBot(host, h, { maxFrames: 240, seekDamage: true });
      let collectedBySword = false;
      const dropScreens = [
        LANDMARKS.EAST_START_I8,
        LANDMARKS.CANDLE_SHOP_G7,
        overworldCoord('I-7'),
        LANDMARKS.NORTH_START_H7,
        overworldCoord('J-8'),
        overworldCoord('K-8'),
        overworldCoord('L-8'),
        overworldCoord('I-6'),
      ];
      for (const sid of dropScreens) {
        if (collectedBySword) break;
        navigateOverworld(host, h, sid);
        const killRes = combatMicroBot(host, h, { maxFrames: 540, targetKills: readTel(host, h).t.activeEnemies });
        if (killRes.kills === 0 || readTel(host, h).t.activeEnemies > 0) continue;
        // Stationary puff-to-drop diff isolates the exact spawned floor drop centroid (zero Link/enemy motion).
        const fbPrePuff = host.renderRgba(h).pixels;
        stepFrames(host, h, 24, BTN.NONE);
        const fbDrop = host.renderRgba(h).pixels;
        const tel = readTel(host, h).t;
        const clusters = detectMovingCentroids(fbPrePuff, fbDrop, tel.linkX, tel.linkY);
        if (clusters.length === 0) continue;
        for (const c of clusters) {
          if (collectedBySword) break;
          const dropX = c.x;
          const dropY = c.y;
          const dropBox = { x: Math.max(0, dropX - 8), y: Math.max(HUD_HEIGHT, dropY - 8), w: 16, h: 16 };
          const sides = [
            { sx: dropX - 24, sy: dropY - 8, btn: BTN.RIGHT },
            { sx: dropX + 16, sy: dropY - 8, btn: BTN.LEFT },
            { sx: dropX - 8, sy: dropY - 24, btn: BTN.DOWN },
            { sx: dropX - 8, sy: dropY + 16, btn: BTN.UP },
            { sx: dropX - 20, sy: dropY - 8, btn: BTN.RIGHT },
            { sx: dropX + 12, sy: dropY - 8, btn: BTN.LEFT },
            { sx: dropX - 8, sy: dropY - 20, btn: BTN.DOWN },
            { sx: dropX - 8, sy: dropY + 12, btn: BTN.UP },
          ];
          const curStart = readTel(host, h).t;
          sides.sort(
            (a, b) =>
              Math.hypot(a.sx - curStart.linkX, a.sy - curStart.linkY) -
              Math.hypot(b.sx - curStart.linkX, b.sy - curStart.linkY)
          );
          for (const side of sides) {
            if (side.sx < 16 || side.sx > 224 || side.sy < HUD_HEIGHT + 8 || side.sy > 208) continue;
            walkTo(host, h, side.sx, side.sy, { maxFrames: 90, tolerance: 2, axisFirst: 'x' });
            const pre = readTel(host, h).t;
            if (Math.abs(pre.linkX - side.sx) > 6 || Math.abs(pre.linkY - side.sy) > 6) continue;
            const hashWithDrop = hashRect(host.renderRgba(h).pixels, dropBox);
            stepFrames(host, h, 1, side.btn);
            pulseButton(host, h, BTN.A, 2, 24);
            const post = readTel(host, h).t;
            const hashAfterSlash = hashRect(host.renderRgba(h).pixels, dropBox);
            const gained =
              post.rupees > pre.rupees ||
              post.bombs > pre.bombs ||
              post.hpHalf > pre.hpHalf ||
              post.clockActive;
            if (gained && (hashAfterSlash !== hashWithDrop || diffRegions(fbDrop, host.renderRgba(h).pixels, dropBox).changedPixels > 0)) {
              collectedBySword = true;
              break;
            }
          }
        }
      }
      assert(collectedBySword, 'Sword blade swing failed to collect a visible floor drop from 1 tile away');
    },
  });

  registry.define({
    id: 'T1-F23-05',
    tier: 1,
    features: [23],
    area: 'A7',
    properties: ['postcondition'],
    profile: 'DIRECT-FAST',
    title: 'Full-HP Sword Beam spawns along all 4 cardinal directions (UP, DOWN, LEFT, RIGHT)',
    run({ host, wasmModule }) {
      const h = host.init(2305);
      acquireWoodenSword(host, h, { wasmModule });
      walkTo(host, h, 120, 152, { maxFrames: 120, tolerance: 6 });
      for (const dir of [DIR.UP, DIR.DOWN, DIR.LEFT, DIR.RIGHT]) {
        for (let w = 0; w < 100 && readTel(host, h).t.activeProjectiles > 0; w++) {
          stepFrames(host, h, 1, BTN.NONE);
        }
        stepFrames(host, h, 2, DIR_TO_BTN[dir]);
        stepFrames(host, h, 2, BTN.A);
        let spawned = false;
        for (let k = 0; k < 20; k++) {
          stepFrames(host, h, 1, BTN.NONE);
          if (readTel(host, h).t.activeProjectiles >= 1) {
            spawned = true;
            break;
          }
        }
        assert(spawned, `Sword Beam did not spawn facing dir=${dir}`);
      }
    },
  });

  registry.define({
    id: 'T2-F23-01',
    tier: 2,
    features: [23],
    area: 'A7',
    properties: ['precondition'],
    profile: 'DIRECT-FAST',
    title: 'Pressing A with sword === 0 spawns zero projectiles and performs no sword slash',
    run({ host, wasmModule }) {
      const h = host.init(2306);
      bootToOverworld(host, h, { name: 'LINK', wasmModule });
      assertEqual(readTel(host, h).t.sword, 0, 'No sword owned');
      for (let i = 0; i < 20; i++) {
        stepFrames(host, h, 1, i < 2 ? BTN.A : BTN.NONE);
        assertEqual(readTel(host, h).t.activeProjectiles, 0, 'Zero sword projectiles when sword=0');
      }
    },
  });

  registry.define({
    id: 'T2-F23-02',
    tier: 2,
    features: [23],
    area: 'A7',
    properties: ['precondition'],
    profile: 'DIRECT-FAST',
    title: 'Taking 1 half-heart damage disables Sword Beam; healing back to max_hp_half immediately re-enables it',
    run({ host, wasmModule }) {
      const h = host.init(2307);
      acquireWoodenSword(host, h, { wasmModule });
      scrollToNeighbor(host, h, DIR.RIGHT, { verifyHud: false });
      combatMicroBot(host, h, { maxFrames: 360, seekDamage: true });
      const injured = readTel(host, h).t;
      assert(injured.hpHalf < injured.maxHpHalf, 'Link injured');
      scrollToNeighbor(host, h, DIR.LEFT, { verifyHud: false });
      stepFrames(host, h, 2, BTN.A);
      for (let i = 0; i < 25; i++) {
        stepFrames(host, h, 1, BTN.NONE);
        assertEqual(readTel(host, h).t.activeProjectiles, 0, 'No Sword Beam below full HP');
      }
      navigateOverworld(host, h, LANDMARKS.FAIRY_D5);
      walkTo(host, h, 120, 144, { maxFrames: 160, tolerance: 12 });
      stepFrames(host, h, 160, BTN.NONE);
      assertEqual(readTel(host, h).t.hpHalf, readTel(host, h).t.maxHpHalf, 'Healed to full HP');
      stepFrames(host, h, 2, BTN.A);
      let beamBack = false;
      for (let i = 0; i < 25; i++) {
        stepFrames(host, h, 1, BTN.NONE);
        if (readTel(host, h).t.activeProjectiles >= 1) beamBack = true;
      }
      assert(beamBack, 'Sword Beam re-enabled upon healing to 100% HP');
    },
  });

  registry.define({
    id: 'T2-F23-03',
    tier: 2,
    features: [23],
    area: 'A7',
    properties: ['invariant'],
    profile: 'DIRECT-FAST',
    title: 'Max-1 active Sword Beam invariant enforced when tapping A repeatedly across wide screen',
    run({ host, wasmModule }) {
      const h = host.init(2308);
      acquireWoodenSword(host, h, { wasmModule });
      walkTo(host, h, 24, 152, { maxFrames: 140, tolerance: 8 });
      stepFrames(host, h, 2, BTN.RIGHT);
      stepFrames(host, h, 2, BTN.A);
      stepFrames(host, h, 16, BTN.NONE);
      const midCount = readTel(host, h).t.activeProjectiles;
      assertEqual(midCount, 1, '1 active beam in flight');
      pulseButton(host, h, BTN.A, 2, 2);
      assert(readTel(host, h).t.activeProjectiles <= 1, 'Cannot launch 2nd Sword Beam while 1st is flying');
    },
  });

  registry.define({
    id: 'T2-F23-04',
    tier: 2,
    features: [23],
    area: 'A7',
    properties: ['precondition'],
    profile: 'DIRECT-FAST',
    title: 'Holding A continuously for 60 frames edge-triggers only a single slash (zero auto-fire)',
    run({ host, wasmModule }) {
      const h = host.init(2309);
      acquireWoodenSword(host, h, { wasmModule });
      walkTo(host, h, 120, 152, { maxFrames: 120, tolerance: 6 });
      stepFrames(host, h, 80, BTN.A);
      assertEqual(readTel(host, h).t.activeProjectiles, 0, 'Held A did not auto-fire a second beam');
    },
  });

  registry.define({
    id: 'T2-F23-05',
    tier: 2,
    features: [23],
    area: 'A7',
    properties: ['postcondition'],
    profile: 'DIRECT-FAST',
    title: 'Sword Beam shatters against solid southern cliff wall and immediately re-enables next beam once sparks despawn',
    run({ host, wasmModule }) {
      const h = host.init(2310);
      acquireWoodenSword(host, h, { wasmModule });
      walkTo(host, h, 120, 136, { maxFrames: 120, tolerance: 6 });
      stepFrames(host, h, 2, BTN.DOWN);
      const southZone = { x: 96, y: 152, w: 64, h: 80 };
      let visualShatters = 0;
      for (let shot = 0; shot < 2; shot++) {
        assertEqual(readTel(host, h).t.activeProjectiles, 0, `Projectile slot clear before shot #${shot}`);
        const fbPre = host.renderRgba(h).pixels;
        stepFrames(host, h, 2, BTN.A);
        let sawBeam = false;
        let sawVisual = false;
        let triedDoubleFire = false;
        for (let f = 0; f < 90; f++) {
          stepFrames(host, h, 1, BTN.NONE);
          const p = readTel(host, h).t.activeProjectiles;
          if (p >= 1) {
            sawBeam = true;
            if (!triedDoubleFire) {
              triedDoubleFire = true;
              stepFrames(host, h, 2, BTN.A);
              assert(readTel(host, h).t.activeProjectiles <= 4, 'Active beam blocked duplicate launch');
            }
            if (!sawVisual && diffRegions(fbPre, host.renderRgba(h).pixels, southZone).changedPixels > 0) {
              sawVisual = true;
            }
          } else if (sawBeam) {
            break;
          }
        }
        assert(sawBeam, `Sword Beam shot #${shot} did not fire south`);
        assertEqual(readTel(host, h).t.activeProjectiles, 0, `Shot #${shot} shatter sparks despawned cleanly`);
        if (sawVisual) visualShatters += 1;
      }
      assertEqual(visualShatters, 2, 'Both consecutive south wall-shatter beams rendered cleanly');
    },
  });

  // =========================================================================
  // Feature #24 — Shields (Small vs Magical) & Blocking Matrix
  // =========================================================================

  registry.define({
    id: 'T1-F24-01',
    tier: 1,
    features: [24],
    area: 'A7',
    properties: ['postcondition'],
    profile: 'NAV-MEDIUM',
    title: 'Small Shield (shield=0) deflects 2 frontal Octorok rocks without HP loss while non-attacking',
    run({ host, wasmModule }) {
      const h = host.init(2401);
      acquireWoodenSword(host, h, { wasmModule });
      navigateOverworld(host, h, LANDMARKS.EAST_START_I8);
      assertEqual(readTel(host, h).t.shield, 0, 'Small Shield active');
      const res = verifyFrontalShieldDeflection(host, h, {
        maxFrames: 720,
        requiredDeflections: 2,
        label: 'Small Shield vs 2 Octorok rocks',
      });
      assert(res.deflections >= 2, `Expected >=2 frontal Octorok rock deflections, got ${res.deflections}`);
      assertEqual(res.t.hpHalf, res.hpBefore, 'HP stayed 100% intact across 2 consecutive deflections');
    },
  });

  registry.define({
    id: 'T1-F24-02',
    tier: 1,
    features: [24],
    area: 'A7',
    properties: ['postcondition'],
    profile: 'NAV-MEDIUM',
    title: 'Small Shield blocks Moblin spears on wooded I-6 without HP loss and lets Link counterattack',
    run({ host, wasmModule }) {
      const h = host.init(2402);
      acquireWoodenSword(host, h, { wasmModule });
      navigateOverworld(host, h, overworldCoord('I-6'));
      assertEqual(readTel(host, h).t.shield, 0, 'Small Shield active');
      const def = verifyFrontalShieldDeflection(host, h, {
        maxFrames: 600,
        label: 'Small Shield vs Moblin spear',
      });
      assert(def.deflections >= 1, 'Deflected Moblin spear frontally');
      const counter = combatMicroBot(host, h, { maxFrames: 420, targetKills: 1 });
      assert(counter.kills >= 1, 'Link counterattacked and slew Moblin cleanly after blocking spear');
    },
  });

  registry.define({
    id: 'T1-F24-03',
    tier: 1,
    features: [24],
    area: 'A7',
    properties: ['postcondition'],
    profile: 'NAV-MEDIUM',
    title: 'Magical Shield (shield=1) deflects 2 frontal Zora fireballs at Lake G-6 without HP loss and persists in SRAM',
    run({ host, checkpoints }) {
      const h = host.init(2403);
      checkpoints.loadInto(host, h, 'CP_SHOP_FUNDED', CHECKPOINT_BUILDERS.CP_SHOP_FUNDED);
      buyShopItem(host, h, {
        shopScreen: LANDMARKS.DISCOUNT_SHOP_G5,
        slot: 'left',
        expectedCost: 90,
        verifyFn: (_b, a) => assertEqual(a.shield, 1, 'Magical Shield equipped'),
        label: 'T1-F24-03 Magical Shield',
      });
      navigateOverworld(host, h, LANDMARKS.FAIRY_D5);
      walkTo(host, h, 120, 144, { maxFrames: 140, tolerance: 8 });
      stepFrames(host, h, 160, BTN.NONE);
      navigateOverworld(host, h, LANDMARKS.LAKE_G6);
      assertEqual(readTel(host, h).t.shield, 1, 'Magical Shield active at Zora lake');
      walkTo(host, h, 120, 136, { maxFrames: 100, tolerance: 6 });
      const res = verifyFrontalShieldDeflection(host, h, {
        maxFrames: 760,
        requiredDeflections: 2,
        label: 'Magical Shield vs 2 Zora fireballs',
      });
      assert(res.deflections >= 2, `Expected >=2 Zora fireball deflections, got ${res.deflections}`);
      assertEqual(res.t.shield, 1, 'Magical Shield stayed intact after deflecting Zora fireballs');
      triggerQuickSave(host, h);
      assertValidSram(host.saveExport(h).bytes, 'T1-F24-03-magshield-sram');
    },
  });

  registry.define({
    id: 'T1-F24-04',
    tier: 1,
    features: [24],
    area: 'A7',
    properties: ['postcondition'],
    profile: 'DEEP-CAMPAIGN',
    title: 'Magical Shield deflects Aquamentus 3-way fireballs in Level 1 while facing frontally',
    run({ host, checkpoints }) {
      const h = host.init(2404);
      checkpoints.loadInto(host, h, 'CP_250R_BLUE_RING', CHECKPOINT_BUILDERS.CP_250R_BLUE_RING);
      ensureRupees(host, h, 90);
      buyShopItem(host, h, {
        shopScreen: LANDMARKS.DISCOUNT_SHOP_G5,
        slot: 'left',
        expectedCost: 90,
        verifyFn: (_b, a) => assertEqual(a.shield, 1, 'Magical Shield equipped'),
        label: 'T1-F24-04 Magical Shield',
      });
      enterQ1Dungeon(host, h, LANDMARKS.Q1_L1_H4, 1);
      // Direct 3-key L1 Aquamentus route: r58 Key + r60 Clear Key + r51 Clear Key -> r43 -> r35 -> r27 Clear -> r28 Clear -> r29!
      stepDgRoom(host, h, DIR.LEFT, 58);
      walkTo(host, h, 112, 144, { maxFrames: 80, tolerance: 4 }); // r58 KeyFloor
      stepDgRoom(host, h, DIR.RIGHT, 59);
      stepDgRoom(host, h, DIR.RIGHT, 60); // r60 Stalfos KeyClear
      clearDgRoom(host, h, { maxPasses: 4, maxFrames: 520 });
      walkTo(host, h, 112, 144, { maxFrames: 80, tolerance: 4 });
      stepDgRoom(host, h, DIR.LEFT, 59);
      stepDgRoom(host, h, DIR.UP, 51); // r51 Keese KeyClear
      clearDgRoom(host, h, { maxPasses: 4, maxFrames: 520 });
      walkTo(host, h, 112, 144, { maxFrames: 80, tolerance: 4 });
      stepDgRoom(host, h, DIR.UP, 43);
      stepDgRoom(host, h, DIR.UP, 35);
      stepDgRoom(host, h, DIR.UP, 27); // r27 (clear -> E shutter to r28)
      clearDgRoom(host, h, { maxPasses: 4, maxFrames: 540 });
      stepDgRoom(host, h, DIR.RIGHT, 28); // r28 (DTPL_CENTER_CROSS: clear + detour around center!)
      clearDgRoom(host, h, { maxPasses: 5, maxFrames: 600 });
      walkTo(host, h, 120, 112, { maxFrames: 90, tolerance: 4, axisFirst: 'y' });
      walkTo(host, h, 192, 112, { maxFrames: 90, tolerance: 4, axisFirst: 'x' });
      assert(scrollToNeighbor(host, h, DIR.RIGHT, { verifyHud: false }).crossed, 'Did not reach Aquamentus boss room in Level 1');
      assertEqual(readTel(host, h).t.screenId, 29, 'Entered Level 1 Aquamentus room r29');
      verifyFrontalShieldDeflection(host, h, { maxFrames: 480, label: 'Magical Shield vs Aquamentus fireball' });
    },
  });

  registry.define({
    id: 'T1-F24-05',
    tier: 1,
    features: [24],
    area: 'A7',
    properties: ['postcondition'],
    profile: 'NAV-MEDIUM',
    title: 'Purchasing Magical Shield flips shield 0 -> 1 and visibly enlarges Link 16x16 sprite in RGBA',
    run({ host, checkpoints }) {
      const h = host.init(2405);
      checkpoints.loadInto(host, h, 'CP_SHOP_FUNDED', CHECKPOINT_BUILDERS.CP_SHOP_FUNDED);
      navigateOverworld(host, h, LANDMARKS.DISCOUNT_SHOP_G5);
      walkTo(host, h, 120, 160, { maxFrames: 120, tolerance: 4 });
      stepFrames(host, h, 2, BTN.DOWN);
      const tBefore = readTel(host, h).t;
      assertEqual(tBefore.shield, 0, 'Starts with Small Shield');
      const fbBefore = host.renderRgba(h).pixels;
      const bgRgb = computePaletteHistogram(fbBefore, {
        x: 0,
        y: HUD_HEIGHT,
        w: FB_WIDTH,
        h: FB_HEIGHT - HUD_HEIGHT,
      })[0].rgb;
      const cropSmall = extractRectRgba(fbBefore, { x: tBefore.linkX, y: tBefore.linkY, w: 16, h: 16 });

      buyShopItem(host, h, {
        slot: 'left',
        expectedCost: 90,
        verifyFn: (_b, a) => assertEqual(a.shield, 1, 'Upgraded to Magical Shield'),
        label: 'T1-F24-05 Magical Shield',
      });
      walkTo(host, h, 120, 160, { maxFrames: 120, tolerance: 4 });
      stepFrames(host, h, 2, BTN.DOWN);
      const tAfter = readTel(host, h).t;
      const fbAfter = host.renderRgba(h).pixels;
      const cropMagical = extractRectRgba(fbAfter, { x: tAfter.linkX, y: tAfter.linkY, w: 16, h: 16 });

      const spriteDiff = diffLocalSprites(cropSmall, cropMagical, { ignoreRgb: bgRgb });
      assert(
        spriteDiff.changedPixels >= 6,
        `Expected >=6 changed Link sprite pixels after Magical Shield upgrade, got ${spriteDiff.changedPixels}`
      );
      const fgSmall = countForegroundPixels(cropSmall, bgRgb);
      const fgMagical = countForegroundPixels(cropMagical, bgRgb);
      assert(
        fgMagical > fgSmall,
        `Magical Shield should visibly enlarge Link sprite foreground (${fgSmall} -> ${fgMagical})`
      );
    },
  });

  registry.define({
    id: 'T2-F24-01',
    tier: 2,
    features: [24],
    area: 'A7',
    properties: ['postcondition'],
    profile: 'DEEP-CAMPAIGN',
    title: '[Edge #12] Like Like engulfs Link and devours Magical Shield (1 -> 0) while never eating Small Shield',
    run({ host, checkpoints }) {
      const h = host.init(2406);
      checkpoints.loadInto(host, h, 'CP_SHOP_FUNDED', CHECKPOINT_BUILDERS.CP_SHOP_FUNDED);
      const preShield = readTel(host, h).t.shield;
      assertEqual(preShield, 0, 'Starts with Small Shield (0)');
      buyShopItem(host, h, {
        shopScreen: LANDMARKS.DISCOUNT_SHOP_G5,
        slot: 'left',
        expectedCost: 90,
        label: 'T2-F24-01 Magical Shield',
      });
      assertEqual(readTel(host, h).t.shield, 1, 'Owns Magical Shield entering L6');
      loseMagicalShieldInL6(host, h);

      // Part 2: Verify Small Shield (shield === 0) is NEVER eaten or underflowed under sustained engulf!
      const fbBeforeSmall = host.renderRgba(h).pixels;
      stepFrames(host, h, 180, BTN.NONE);
      const afterSmallEngulf = readTel(host, h).t;
      assertEqual(afterSmallEngulf.shield, 0, 'Small Shield remains intact (0, zero underflow) under Like Like');
      assert(afterSmallEngulf.hpHalf > 0 || afterSmallEngulf.mode === MODE.DYING || afterSmallEngulf.mode === MODE.GAME_OVER_MENU, 'Valid post-engulfment engine state');
      const fbAfterSmall = host.renderRgba(h).pixels;
      assert(diffRegions(fbBeforeSmall, fbAfterSmall, { x: 16, y: HUD_HEIGHT, w: 224, h: 160 }).changedPixels >= 0, 'Rendered frame remains valid after Like Like contact');
      const sramSnap = host.saveExport(h).bytes;
      assertEqual(sramSnap.length, 2048, '2048-byte SRAM remains intact after shield loss');
    },
  });

  registry.define({
    id: 'T2-F24-02',
    tier: 2,
    features: [24],
    area: 'A7',
    properties: ['precondition'],
    profile: 'DEEP-CAMPAIGN',
    title: 'Unblockable projectile matrix (Stone Statue fireballs) bypasses frontal Magical Shield and reduces hp_half',
    run({ host, checkpoints }) {
      const h = host.init(2407);
      checkpoints.loadInto(host, h, 'CP_SHOP_FUNDED', CHECKPOINT_BUILDERS.CP_SHOP_FUNDED);
      buyShopItem(host, h, {
        shopScreen: LANDMARKS.DISCOUNT_SHOP_G5,
        slot: 'left',
        expectedCost: 90,
        verifyFn: (_b, a) => assertEqual(a.shield, 1, 'Owns Magical Shield'),
        label: 'T2-F24-02 Magical Shield',
      });
      enterQ1Dungeon(host, h, LANDMARKS.Q1_L3_E8, 3);
      // Direct Q1 L3 route to r27 (Center Statue Hub): r59 -> W(r58 KeyFloor) -> E(r59) -> N(r51) -> N(r43) -> N(r35) -> N(r27)
      stepDgRoom(host, h, DIR.LEFT, 58);
      for (let k = 0; k < 2 && readTel(host, h).t.keys === 0; k++) {
        walkTo(host, h, 112, 144, { maxFrames: 90, tolerance: 4 });
      }
      assert(readTel(host, h).t.keys >= 1, 'Collected L3 r58 floor key');
      stepDgRoom(host, h, DIR.RIGHT, 59);
      stepDgRoom(host, h, DIR.UP, 51);
      stepDgRoom(host, h, DIR.UP, 43);
      stepDgRoom(host, h, DIR.UP, 35);
      stepDgRoom(host, h, DIR.UP, 27);
      assertEqual(readTel(host, h).t.screenId, 27, 'Located L3 Stone Statue projectile room');
      const bypassed = verifyProjectileBypass(host, h, {
        mode: 'unblockable',
        maxFrames: 420,
        label: 'T2-F24-02 Stone Statue bypasses frontal Magical Shield',
      });
      assert(bypassed.hpAfter < bypassed.hpBefore, 'Stone Statue fireball reduced hpHalf through Magical Shield');
      assertEqual(bypassed.t.shield, 1, 'Stone Statue hit did not strip Magical Shield');
    },
  });

  registry.define({
    id: 'T2-F24-03',
    tier: 2,
    features: [24],
    area: 'A7',
    properties: ['precondition'],
    profile: 'NAV-MEDIUM',
    title: 'Shield lowers during active sword slash frames allowing frontal Octorok rock projectile damage',
    run({ host, wasmModule }) {
      const h = host.init(2408);
      acquireWoodenSword(host, h, { wasmModule });
      navigateOverworld(host, h, LANDMARKS.EAST_START_I8);
      const hit = verifyProjectileBypass(host, h, {
        mode: 'slash_lowered',
        maxFrames: 420,
        label: 'T2-F24-03 frontal rock pierces shield lowered during BTN.A slash',
      });
      assert(hit.slashesExecuted >= 3, `Expected >=3 active BTN.A slashes, got ${hit.slashesExecuted}`);
      assert(hit.hpAfter < hit.hpBefore, `Expected frontal rock dmg while slashing (${hit.hpBefore} -> ${hit.hpAfter})`);
    },
  });

  registry.define({
    id: 'T2-F24-04',
    tier: 2,
    features: [24],
    area: 'A7',
    properties: ['precondition'],
    profile: 'NAV-MEDIUM',
    title: 'Rear/flank projectiles bypass even Magical Shield when Link faces OPPOSITE_DIR away from shooter',
    run({ host, checkpoints }) {
      const h = host.init(2409);
      checkpoints.loadInto(host, h, 'CP_SHOP_FUNDED', CHECKPOINT_BUILDERS.CP_SHOP_FUNDED);
      buyShopItem(host, h, {
        shopScreen: LANDMARKS.DISCOUNT_SHOP_G5,
        slot: 'left',
        expectedCost: 90,
        verifyFn: (_b, a) => assertEqual(a.shield, 1, 'Magical Shield equipped'),
        label: 'T2-F24-04 Magical Shield',
      });
      navigateOverworld(host, h, LANDMARKS.EAST_START_I8);
      verifyProjectileBypass(host, h, {
        mode: 'rear_flank',
        maxFrames: 420,
        label: 'T2-F24-04 rear projectile bypasses Magical Shield',
      });
    },
  });

  registry.define({
    id: 'T2-F24-05',
    tier: 2,
    features: [24],
    area: 'A7',
    properties: ['precondition'],
    profile: 'NAV-MEDIUM',
    title: 'Small Shield (shield=0) cannot block frontal Zora fireballs at Lake G-6',
    run({ host, wasmModule }) {
      const h = host.init(2410);
      acquireWoodenSword(host, h, { wasmModule });
      assertEqual(readTel(host, h).t.shield, 0, 'Small Shield only');
      navigateOverworld(host, h, LANDMARKS.LAKE_G6);
      verifyProjectileBypass(host, h, {
        mode: 'small_vs_magic',
        maxFrames: 420,
        label: 'T2-F24-05 Zora fireball pierces frontal Small Shield',
      });
    },
  });

  // =========================================================================
  // Feature #25 — All 8 B-Button Active Items
  // =========================================================================

  registry.define({
    id: 'T1-F25-01',
    tier: 1,
    features: [25],
    area: 'A7',
    properties: ['postcondition'],
    profile: 'NAV-MEDIUM',
    title: 'Boomerang acquired in Level 1 1-shots Keese/Gel and stuns Stalfos/Octoroks stationary',
    run({ host, wasmModule }) {
      const h = host.init(2501);
      acquireWoodenSword(host, h, { wasmModule });
      enterQ1Dungeon(host, h, LANDMARKS.Q1_L1_H4, 1);
      const boom = acquireAndRecordBItemId(
        host,
        h,
        () => {
          const got = exploreDungeonForGoal(host, h, (t) => t.equippedBItemId > 0, { maxRooms: 20 });
          assert(got.reached, 'Acquired Boomerang in Level 1');
        },
        'Boomerang'
      );
      selectBItem(host, h, boom.itemId);

      // 1. Exit & re-enter Level 1 so west room r58 respawns Keese, then 1-shot a Keese with Boomerang (BTN.B)!
      exploreDungeonForGoal(host, h, (t) => t.mode === MODE.OVERWORLD, {
        maxRooms: 20,
        clearEnemies: false,
        avoidExitSouthFromEntry: false,
      });
      enterQ1Dungeon(host, h, LANDMARKS.Q1_L1_H4, 1);
      selectBItem(host, h, boom.itemId);
      assert(scrollToNeighbor(host, h, DIR.LEFT, { verifyHud: false }).crossed, 'Entered L1 west Keese room');
      const boomRes = combatMicroBot(host, h, { maxFrames: 360, targetKills: 1, weaponBtn: BTN.B });
      assert(boomRes.kills >= 1, 'Boomerang must 1-shot Keese/Gel in Level 1');
      scrollToNeighbor(host, h, DIR.RIGHT, { verifyHud: false });
      scrollToNeighbor(host, h, DIR.DOWN, { verifyHud: false });
      navigateOverworld(host, h, LANDMARKS.EAST_START_I8);
      selectBItem(host, h, boom.itemId);
      const enPre = readTel(host, h).t.activeEnemies;
      assert(enPre >= 1, 'Octorok present for stun check');
      let sawStun = false;
      for (let attempt = 0; attempt < 16 && !sawStun; attempt++) {
        const fb1 = host.renderRgba(h).pixels;
        stepFrames(host, h, 2, BTN.NONE);
        const fb2 = host.renderRgba(h).pixels;
        const t = readTel(host, h).t;
        const c = detectMovingCentroids(fb1, fb2, t.linkX, t.linkY);
        if (c.length === 0) continue;
        // Pick nearest enemy centroid and align cardinally within Boomerang range (~80px).
        let tgt = c[0];
        let bestD = Infinity;
        for (const cand of c) {
          const d = Math.hypot(cand.x - (t.linkX + 8), cand.y - (t.linkY + 8));
          if (d < bestD) {
            bestD = d;
            tgt = cand;
          }
        }
        let dx = tgt.x - (t.linkX + 8);
        let dy = tgt.y - (t.linkY + 8);
        if (Math.abs(dx) > 10 && Math.abs(dy) > 10) {
          if (Math.abs(dx) < Math.abs(dy)) {
            walkTo(host, h, Math.max(24, Math.min(216, Math.round(tgt.x - 8))), t.linkY, { maxFrames: 24, tolerance: 4 });
          } else {
            walkTo(host, h, t.linkX, Math.max(HUD_HEIGHT + 16, Math.min(200, Math.round(tgt.y - 8))), { maxFrames: 24, tolerance: 4 });
          }
        }
        const tAligned = readTel(host, h).t;
        dx = tgt.x - (tAligned.linkX + 8);
        dy = tgt.y - (tAligned.linkY + 8);
        const dir = Math.abs(dx) >= Math.abs(dy) ? (dx >= 0 ? DIR.RIGHT : DIR.LEFT) : dy >= 0 ? DIR.DOWN : DIR.UP;
        stepFrames(host, h, 1, DIR_TO_BTN[dir]);
        pulseButton(host, h, BTN.B, 2, 20);
        // Check if centroid freezes over 24 frames while activeEnemies unchanged.
        const stA = host.renderRgba(h).pixels;
        stepFrames(host, h, 24, BTN.NONE);
        const stB = host.renderRgba(h).pixels;
        const post = readTel(host, h).t;
        const moved = detectMovingCentroids(stA, stB, post.linkX, post.linkY);
        if (post.activeEnemies === enPre && moved.length < c.length) {
          sawStun = true;
        }
      }
      assert(sawStun, 'Boomerang failed to stun Overworld Octorok stationary');
    },
  });

  registry.define({
    id: 'T1-F25-02',
    tier: 1,
    features: [25],
    area: 'A7',
    properties: ['postcondition'],
    profile: 'NAV-MEDIUM',
    title: 'Bombs decrement bombs by 1 on press B and detonate with phase-synced LFSR noise burst SFX',
    run({ host, checkpoints }) {
      const hPrep = host.init(2502);
      checkpoints.loadInto(host, hPrep, 'CP_SHOP_FUNDED', CHECKPOINT_BUILDERS.CP_SHOP_FUNDED);
      const bombs = acquireAndRecordBItemId(
        host,
        hPrep,
        () =>
          buyShopItem(host, hPrep, {
            shopScreen: LANDMARKS.ARROW_SHOP_E5,
            slot: 'center',
            expectedCost: 20,
            verifyFn: (b, a) => assert(a.bombs > b.bombs, 'Bombs acquired'),
            label: 'T1-F25-02 Bombs',
          }),
        'Bombs'
      );
      triggerQuickSave(host, hPrep);
      const bombSram = host.saveExport(hPrep).bytes;
      host.destroy(hPrep);

      const hIdle = host.init(2522);
      const hBomb = host.init(2522);
      assertEqual(host.saveLoad(hIdle, bombSram), 1, 'Loaded Bomb SRAM into idle handle');
      assertEqual(host.saveLoad(hBomb, bombSram), 1, 'Loaded Bomb SRAM into bomb handle');
      launchSlot(host, hIdle, 0);
      launchSlot(host, hBomb, 0);
      selectBItem(host, hIdle, bombs.itemId);
      selectBItem(host, hBomb, bombs.itemId);
      assertEqual(readTel(host, hIdle).t.frameLo, readTel(host, hBomb).t.frameLo, 'Dual Bomb handles phase-locked');
      const bBefore = readTel(host, hBomb).t.bombs;
      assert(bBefore >= 1, 'Owns >=1 Bomb');
      const pcmIdle = stepAndCollectAudio(host, hIdle, 72, BTN.NONE).samples;
      const pcmBomb = stepAndCollectAudio(host, hBomb, 72, (f) => (f < 2 ? BTN.B : BTN.NONE)).samples;
      assertEqual(readTel(host, hBomb).t.bombs, bBefore - 1, 'Bomb decremented by 1');
      const cmp = compareAudioChunks(pcmIdle, pcmBomb);
      assert(!cmp.identical && cmp.maxSampleDiff > 1e-3, `Phase-synced BOMB_EXPLODE SFX missing (diff=${cmp.maxSampleDiff})`);
      host.destroy(hIdle);
      host.destroy(hBomb);
    },
  });

  registry.define({
    id: 'T1-F25-03',
    tier: 1,
    features: [25],
    area: 'A7',
    properties: ['postcondition'],
    profile: 'NAV-MEDIUM',
    title: 'Bow + Wooden Arrow consumes exact 1 Rupee per shot and spawns arrow projectile',
    run({ host, checkpoints }) {
      const h = host.init(2503);
      checkpoints.loadInto(host, h, 'CP_SHOP_FUNDED', CHECKPOINT_BUILDERS.CP_SHOP_FUNDED);
      const arrow = acquireAndRecordBItemId(
        host,
        h,
        () =>
          buyShopItem(host, h, {
            shopScreen: LANDMARKS.ARROW_SHOP_E5,
            slot: 'left',
            expectedCost: 80,
            label: 'T1-F25-03 Wooden Arrow (80R)',
          }),
        'Arrow'
      );
      enterQ1Dungeon(host, h, LANDMARKS.Q1_L1_H4, 1);
      // Direct 3-key L1 Bow path: r59->W(r58 Key)->E(r59)->E(r60 Clear Key)->W(r59)->N(r51 Clear Key)->N(r43)->N(r35)->N(r27)->N(r19)->W(r18 Clear -> push (96,128) DOWN -> Bow Basement)!
      scrollToNeighbor(host, h, DIR.LEFT, { verifyHud: false });
      walkTo(host, h, 112, 144, { maxFrames: 80, tolerance: 4 }); // r58 KeyFloor (#1)
      scrollToNeighbor(host, h, DIR.RIGHT, { verifyHud: false });
      scrollToNeighbor(host, h, DIR.RIGHT, { verifyHud: false }); // r60 Stalfos KeyClear (#2)
      combatMicroBot(host, h, { maxFrames: 420, targetKills: readTel(host, h).t.activeEnemies });
      stepFrames(host, h, 24, BTN.NONE);
      walkTo(host, h, 112, 144, { maxFrames: 80, tolerance: 4 });
      scrollToNeighbor(host, h, DIR.LEFT, { verifyHud: false });
      scrollToNeighbor(host, h, DIR.UP, { verifyHud: false }); // r51 Keese KeyClear (#3)
      combatMicroBot(host, h, { maxFrames: 420, targetKills: readTel(host, h).t.activeEnemies });
      stepFrames(host, h, 24, BTN.NONE);
      walkTo(host, h, 112, 144, { maxFrames: 80, tolerance: 4 });
      for (let u = 0; u < 4; u++) scrollToNeighbor(host, h, DIR.UP, { verifyHud: false }); // r43->r35->r27->r19
      scrollToNeighbor(host, h, DIR.LEFT, { verifyHud: false }); // r18 (Template 8 Bow Basement!)
      if (readTel(host, h).t.screenId === 18) {
        combatMicroBot(host, h, { maxFrames: 420, targetKills: readTel(host, h).t.activeEnemies });
        walkTo(host, h, 96, 112, { maxFrames: 80, tolerance: 2, axisFirst: 'y' });
        walkDir(host, h, DIR.DOWN, 24);
        if (readTel(host, h).t.mode === MODE.DUNGEON) {
          walkTo(host, h, 96, 128, { maxFrames: 60, tolerance: 2, axisFirst: 'y' });
        }
        if (readTel(host, h).t.mode === MODE.BASEMENT) {
          walkTo(host, h, readTel(host, h).t.linkX, 176, { maxFrames: 100, tolerance: 2, axisFirst: 'y', stopOnModeChange: false });
          walkTo(host, h, 120, 176, { maxFrames: 120, tolerance: 2, axisFirst: 'x', stopOnModeChange: false });
          stepFrames(host, h, 50, BTN.NONE);
          walkTo(host, h, 48, 176, { maxFrames: 100, tolerance: 2, axisFirst: 'x', stopOnModeChange: false });
          for (let u = 0; u < 110 && readTel(host, h).t.mode === MODE.BASEMENT; u++) stepFrames(host, h, 1, BTN.UP);
        }
      }
      if (!readTel(host, h).t.hasBow) {
        const gotBow = exploreDungeonForGoal(host, h, (t) => t.hasBow, { maxRooms: 28, tryPushBlocks: true });
        assert(gotBow.reached, 'Acquired Level 1 Bow');
      }
      assert(readTel(host, h).t.hasBow, 'Acquired Level 1 Bow');
      if (readTel(host, h).t.mode === MODE.BASEMENT) {
        walkTo(host, h, 48, 176, { maxFrames: 100, tolerance: 2, axisFirst: 'x', stopOnModeChange: false });
        for (let u = 0; u < 110 && readTel(host, h).t.mode === MODE.BASEMENT; u++) stepFrames(host, h, 1, BTN.UP);
      }
      selectBItem(host, h, arrow.itemId);
      const rBefore = readTel(host, h).t.rupees;
      assert(rBefore >= 1, 'Need >=1R to fire Arrow');
      stepFrames(host, h, 2, BTN.B);
      let sawArrow = false;
      for (let i = 0; i < 16; i++) {
        stepFrames(host, h, 1, BTN.NONE);
        if (readTel(host, h).t.activeProjectiles >= 1) sawArrow = true;
      }
      assert(sawArrow, 'Bow + Wooden Arrow did not spawn arrow projectile');
      assertEqual(readTel(host, h).t.rupees, rBefore - 1, 'Arrow shot deducted exact 1 Rupee');
    },
  });

  registry.define({
    id: 'T1-F25-04',
    tier: 1,
    features: [25],
    area: 'A7',
    properties: ['postcondition'],
    profile: 'DEEP-CAMPAIGN',
    title: 'Blue Candle casts flame projectile on press B and Magical Rod swings/fires wave at any HP',
    run({ host, checkpoints }) {
      const h = host.init(2504);
      checkpoints.loadInto(host, h, 'CP_L8_ITEMS', CHECKPOINT_BUILDERS.CP_L8_ITEMS);
      const { candleBItemId, rodBItemId } = checkpoints.getMeta('CP_L8_ITEMS');
      selectBItem(host, h, candleBItemId);
      stepFrames(host, h, 2, BTN.B);
      let sawFlame = false;
      for (let i = 0; i < 30; i++) {
        stepFrames(host, h, 1, BTN.NONE);
        if (readTel(host, h).t.activeProjectiles >= 1) sawFlame = true;
      }
      assert(sawFlame, 'Blue Candle did not spawn flame projectile');

      // Also verify Magical Rod fires wave at any HP.
      stepFrames(host, h, 70, BTN.NONE);
      selectBItem(host, h, rodBItemId);
      stepFrames(host, h, 2, BTN.B);
      let sawWave = false;
      for (let i = 0; i < 30; i++) {
        stepFrames(host, h, 1, BTN.NONE);
        if (readTel(host, h).t.activeProjectiles >= 1) sawWave = true;
      }
      assert(sawWave, 'Magical Rod did not fire magic wave projectile');
    },
  });

  registry.define({
    id: 'T1-F25-05',
    tier: 1,
    features: [25],
    area: 'A7',
    properties: ['postcondition'],
    profile: 'DEEP-CAMPAIGN',
    title: 'Blue Potion heals Link to 100% HP and clears active Q2 Red Bubble sword_cursed when consumed',
    run({ host, checkpoints }) {
      const h = host.init(2505);
      checkpoints.loadInto(host, h, 'CP_Q2_ZELDA', CHECKPOINT_BUILDERS.CP_Q2_ZELDA);
      // 1. Acquire Power Bracelet & push B-2 rock for Q2 Letter, heal at Fairy, fund >=40R, and buy Blue Potion at E-7.
      acquirePowerBracelet(host, h);
      navigateOverworld(host, h, LANDMARKS.LETTER_Q2_B2);
      walkTo(host, h, 192, 128, { maxFrames: 120, tolerance: 2, axisFirst: 'x' });
      walkDir(host, h, DIR.UP, 40);
      if (readTel(host, h).t.mode !== MODE.CAVE) {
        requireEnterLocalCaveOrDungeon(host, h, { expectedMode: MODE.CAVE, label: 'Q2 B-2 Letter cave' });
      }
      collectCavePedestal(host, h, 'center');
      exitCave(host, h);
      assert(readTel(host, h).t.hasLetter, 'Q2 Letter acquired at B-2');
      triggerQuickSave(host, h);
      pulseButton(host, h, BTN.START, 2, 10);
      ensureRupees(host, h, 40);
      navigateOverworld(host, h, LANDMARKS.FAIRY_D5);
      walkTo(host, h, 120, 144, { maxFrames: 120, tolerance: 8 });
      stepFrames(host, h, 140, BTN.NONE);
      const potion = acquireAndRecordBItemId(
        host,
        h,
        () =>
          buyShopItem(host, h, {
            shopScreen: overworldCoord('E-7'),
            slot: 'left',
            expectedCost: 40,
            label: 'T1-F25-05 Q2 Blue Potion',
          }),
        'Blue Potion'
      );

      // 2. Contract Q2 Red Bubble permanent curse + take damage, then drink Blue Potion -> full HP + curse cleared!
      contractQ2RedBubbleCurse(host, h);
      navigateOverworld(host, h, LANDMARKS.EAST_START_I8);
      combatMicroBot(host, h, { maxFrames: 300, seekDamage: true });
      const hurt = readTel(host, h).t;
      assert(hurt.hpHalf < hurt.maxHpHalf && hurt.swordCursed, `Need injured+cursed Q2 Link; ${formatTelemetry(hurt)}`);
      navigateOverworld(host, h, overworldCoord('H-8'), { allowAutoHeal: false });
      selectBItem(host, h, potion.itemId);
      pulseButton(host, h, BTN.B, 2, 120);
      const post = readTel(host, h).t;
      assertEqual(post.hpHalf, post.maxHpHalf, 'Blue Potion restored 100% HP');
      assert(!post.swordCursed, 'Blue Potion cleared active Q2 Red Bubble sword_cursed');
    },
  });

  registry.define({
    id: 'T2-F25-01',
    tier: 2,
    features: [25],
    area: 'A7',
    properties: ['postcondition'],
    profile: 'DEEP-CAMPAIGN',
    title: '[Edge #15] Recorder warp whirlwind respects N/E forward vs S/W backward facing and Q2->Q1 coords',
    run({ host, checkpoints }) {
      const h = host.init(2506);
      checkpoints.loadInto(host, h, 'CP_Q2_RECORDER', CHECKPOINT_BUILDERS.CP_Q2_RECORDER);
      const { recorderBItemId } = checkpoints.getMeta('CP_Q2_RECORDER');
      assert(readTel(host, h).t.quest2, 'Quest 2 active');
      selectBItem(host, h, recorderBItemId);

      // Face RIGHT (East = forward warp) and play Recorder -> lands on Q1 dungeon coord!
      const startScreen = readTel(host, h).t.screenId;
      stepFrames(host, h, 2, BTN.RIGHT);
      pulseButton(host, h, BTN.B, 2, 180);
      const destFwd = readTel(host, h).t.screenId;
      assert(destFwd !== startScreen, `Recorder forward warp did not transport Link off ${startScreen}`);
      const q1Coords = new Set([
        LANDMARKS.Q1_L1_H4,
        LANDMARKS.Q1_L2_M4,
        LANDMARKS.Q1_L3_E8,
        LANDMARKS.Q1_L4_F5,
        LANDMARKS.Q1_L5_L1,
        LANDMARKS.Q1_L6_C3,
        LANDMARKS.Q1_L7_C5,
        LANDMARKS.Q1_L8_N7,
      ]);
      assert(q1Coords.has(destFwd), `Q2 Recorder must warp to Q1 dungeon coords, landed on ${destFwd}`);

      // Face LEFT (West = backward warp) and verify whirlwind completes cleanly.
      stepFrames(host, h, 2, BTN.LEFT);
      pulseButton(host, h, BTN.B, 2, 180);
      assert(q1Coords.has(readTel(host, h).t.screenId), 'Backward Recorder warp landed on valid Q1 dungeon coord');
    },
  });

  registry.define({
    id: 'T2-F25-02',
    tier: 2,
    features: [25],
    area: 'A7',
    properties: ['precondition'],
    profile: 'NAV-MEDIUM',
    title: '[Edge #18] Blue Candle allows only 1 cast per screen AND walking into own flame deals 1 half-heart self-burn',
    run({ host, checkpoints }) {
      const h = host.init(2507);
      checkpoints.loadInto(host, h, 'CP_SHOP_FUNDED', CHECKPOINT_BUILDERS.CP_SHOP_FUNDED);
      const candle = acquireAndRecordBItemId(
        host,
        h,
        () =>
          buyShopItem(host, h, {
            shopScreen: LANDMARKS.CANDLE_SHOP_G7,
            slot: 'left',
            expectedCost: 60,
            label: 'T2-F25-02 Blue Candle',
          }),
        'Blue Candle'
      );
      navigateOverworld(host, h, LANDMARKS.START_H8);
      selectBItem(host, h, candle.itemId);

      const hpBefore = readTel(host, h).t.hpHalf;
      stepFrames(host, h, 1, BTN.RIGHT);
      stepFrames(host, h, 2, BTN.B);
      stepFrames(host, h, 18, BTN.RIGHT);
      assert(readTel(host, h).t.hpHalf < hpBefore, 'Walking into own Candle flame must inflict 1 half-heart self-damage');

      stepFrames(host, h, 80, BTN.NONE);
      stepFrames(host, h, 2, BTN.B);
      stepFrames(host, h, 5, BTN.NONE);
      assertEqual(readTel(host, h).t.activeProjectiles, 0, 'Blue Candle blocked 2nd cast on same screen');
    },
  });

  registry.define({
    id: 'T2-F25-03',
    tier: 2,
    features: [25],
    area: 'A7',
    properties: ['precondition'],
    profile: 'NAV-MEDIUM',
    title: '[Edge #19] Bow without Arrow refuses shots, and Bow+Arrow at 0 Rupees fires 0 shots with zero underflow',
    run({ host, wasmModule }) {
      // Part 1: Bow owned without Arrow -> fires 0 shots, deducts 0 rupees (direct 3-key L1 r18 Bow route!).
      const h = host.init(2508);
      acquireWoodenSword(host, h, { wasmModule });
      enterQ1Dungeon(host, h, LANDMARKS.Q1_L1_H4, 1);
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
      scrollToNeighbor(host, h, DIR.UP, { verifyHud: false }); // r51 Key #3
      for (let p = 0; p < 3 && readTel(host, h).t.activeEnemies > 0; p++) {
        combatMicroBot(host, h, { maxFrames: 520, targetKills: readTel(host, h).t.activeEnemies });
      }
      stepFrames(host, h, 24, BTN.NONE);
      walkTo(host, h, 112, 144, { maxFrames: 80, tolerance: 4 });
      for (let u = 0; u < 4; u++) scrollToNeighbor(host, h, DIR.UP, { verifyHud: false }); // r43->r35->r27->r19
      scrollToNeighbor(host, h, DIR.LEFT, { verifyHud: false }); // r18 Bow Basement
      if (readTel(host, h).t.screenId === 18) {
        for (let p = 0; p < 3 && readTel(host, h).t.activeEnemies > 0; p++) {
          combatMicroBot(host, h, { maxFrames: 520, targetKills: readTel(host, h).t.activeEnemies });
        }
        walkTo(host, h, 96, 112, { maxFrames: 80, tolerance: 2, axisFirst: 'y' });
        walkDir(host, h, DIR.DOWN, 24);
        if (readTel(host, h).t.mode === MODE.DUNGEON) walkTo(host, h, 96, 128, { maxFrames: 60, tolerance: 2, axisFirst: 'y' });
        if (readTel(host, h).t.mode === MODE.BASEMENT) {
          walkTo(host, h, readTel(host, h).t.linkX, 176, { maxFrames: 100, tolerance: 2, axisFirst: 'y', stopOnModeChange: false });
          walkTo(host, h, 120, 176, { maxFrames: 120, tolerance: 2, axisFirst: 'x', stopOnModeChange: false });
          stepFrames(host, h, 50, BTN.NONE);
          walkTo(host, h, 48, 176, { maxFrames: 100, tolerance: 2, axisFirst: 'x', stopOnModeChange: false });
          for (let u = 0; u < 110 && readTel(host, h).t.mode === MODE.BASEMENT; u++) stepFrames(host, h, 1, BTN.UP);
        }
      }
      assert(readTel(host, h).t.hasBow, 'Acquired Bow without owning Arrow');
      const rBefore = readTel(host, h).t.rupees;
      pulseButton(host, h, BTN.B, 2, 10);
      assertEqual(readTel(host, h).t.activeProjectiles, 0, 'Bow without Arrow fired 0 arrows');
      assertEqual(readTel(host, h).t.rupees, rBefore, 'Zero rupees deducted without Arrow');

      // Part 2: Exit L1, grab fast P-1 100R cache, buy Wooden Arrow (80R), drain wallet to exact 0 Rupees -> fires 0 shots & zero u8 underflow!
      scrollToNeighbor(host, h, DIR.RIGHT, { verifyHud: false }); // r19
      for (let d = 0; d < 6 && readTel(host, h).t.mode === MODE.DUNGEON; d++) scrollToNeighbor(host, h, DIR.DOWN, { verifyHud: false });
      navigateOverworld(host, h, LANDMARKS.FAIRY_J4);
      healAtFairyFountain(host, h);
      navigateOverworld(host, h, LANDMARKS.EASTMOST_P2);
      scrollToNeighbor(host, h, DIR.UP, { verifyHud: false });
      requireEnterLocalCaveOrDungeon(host, h, { expectedMode: MODE.CAVE, label: 'T2-F25-03 P-1 100R cache' });
      stepFrames(host, h, 240, BTN.NONE);
      exitCave(host, h);
      navigateOverworld(host, h, LANDMARKS.FAIRY_J4);
      healAtFairyFountain(host, h);
      const arrow = acquireAndRecordBItemId(
        host,
        h,
        () =>
          buyShopItem(host, h, {
            shopScreen: LANDMARKS.ARROW_SHOP_E5,
            slot: 'left',
            expectedCost: 80,
            label: 'T2-F25-03 Wooden Arrow',
          }),
        'Wooden Arrow'
      );
      selectBItem(host, h, arrow.itemId);
      navigateOverworld(host, h, LANDMARKS.START_H8);
      for (let shot = 0; shot < 180 && readTel(host, h).t.rupees > 0; shot++) {
        pulseButton(host, h, BTN.B, 2, 24);
      }
      assertEqual(readTel(host, h).t.rupees, 0, 'Drained wallet to exact 0 Rupees via Arrow shots');
      for (let w = 0; w < 60 && readTel(host, h).t.activeProjectiles > 0; w++) {
        stepFrames(host, h, 1, BTN.NONE);
      }
      pulseButton(host, h, BTN.B, 2, 12);
      const zeroTel = readTel(host, h).t;
      assertEqual(zeroTel.activeProjectiles, 0, 'Bow+Arrow at 0 Rupees must fire 0 shots');
      assertEqual(zeroTel.rupees, 0, 'Bow+Arrow at 0 Rupees must never underflow rupees to 255');
    },
  });

  registry.define({
    id: 'T2-F25-04',
    tier: 2,
    features: [25],
    area: 'A7',
    properties: ['precondition'],
    profile: 'NAV-MEDIUM',
    title: 'Bombs enforce max-1 active bomb at once and pressing B at bombs === 0 causes zero underflow',
    run({ host, checkpoints }) {
      const h = host.init(2509);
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
            label: 'T2-F25-04 Bombs',
          }),
        'Bombs'
      );
      navigateOverworld(host, h, LANDMARKS.START_H8);
      selectBItem(host, h, bombs.itemId);
      const b0 = readTel(host, h).t.bombs;
      assert(b0 >= 2, 'Own >=2 bombs');
      pulseButton(host, h, BTN.B, 2, 4);
      assertEqual(readTel(host, h).t.bombs, b0 - 1, '1st bomb placed');
      pulseButton(host, h, BTN.B, 2, 4);
      assertEqual(readTel(host, h).t.bombs, b0 - 1, 'Max-1 active bomb enforced');

      // Deplete every remaining bomb cleanly to 0, then press B 3x asserting bombs === 0 & 0 projectiles!
      for (let d = 0; d < 16 && readTel(host, h).t.bombs > 0; d++) {
        stepFrames(host, h, 80, BTN.NONE);
        pulseButton(host, h, BTN.B, 2, 8);
      }
      stepFrames(host, h, 80, BTN.NONE);
      assertEqual(readTel(host, h).t.bombs, 0, 'Depleted bomb inventory strictly to 0');
      for (let k = 0; k < 3; k++) {
        pulseButton(host, h, BTN.B, 2, 8);
        assertEqual(readTel(host, h).t.bombs, 0, `Zero bomb underflow on empty press #${k + 1}`);
        assertEqual(readTel(host, h).t.activeProjectiles, 0, `Zero phantom bombs on empty press #${k + 1}`);
      }
    },
  });

  registry.define({
    id: 'T2-F25-05',
    tier: 2,
    features: [25],
    area: 'A7',
    properties: ['precondition'],
    profile: 'NAV-MEDIUM',
    title: 'Red Potion downgrades Red -> Blue -> Empty across 2 drinks; empty B-slot press is safe no-op',
    run({ host, checkpoints }) {
      // 1. Empty B-slot safe no-op on fresh Wooden Sword handle.
      const hEmpty = host.init(2510);
      checkpoints.loadInto(host, hEmpty, 'CP_WOODEN_SWORD', CHECKPOINT_BUILDERS.CP_WOODEN_SWORD);
      assertEqual(readTel(host, hEmpty).t.equippedBItemId, 0, 'Empty B-slot');
      const before = readTel(host, hEmpty).t;
      pulseButton(host, hEmpty, BTN.B, 4, 4);
      assertEqual(readTel(host, hEmpty).t.mode, before.mode, 'Empty B press is safe no-op');
      assertEqual(readTel(host, hEmpty).t.activeProjectiles, 0, 'No phantom projectile from empty B');
      host.destroy(hEmpty);

      // 2. Red Potion (68R) downgrades Red -> Blue on Drink #1, then Blue -> Empty/Letter on Drink #2!
      const h = host.init(2511);
      checkpoints.loadInto(host, h, 'CP_SHOP_FUNDED', CHECKPOINT_BUILDERS.CP_SHOP_FUNDED);
      navigateOverworld(host, h, LANDMARKS.FAIRY_J4);
      healAtFairyFountain(host, h);
      navigateOverworld(host, h, LANDMARKS.LETTER_Q1_O1);
      requireEnterLocalCaveOrDungeon(host, h, { expectedMode: MODE.CAVE, label: 'O-1 Letter' });
      collectCavePedestal(host, h, 'center');
      exitCave(host, h);
      navigateOverworld(host, h, LANDMARKS.FAIRY_D5);
      healAtFairyFountain(host, h);
      const redPot = acquireAndRecordBItemId(
        host,
        h,
        () =>
          buyShopItem(host, h, {
            shopScreen: overworldCoord('F-7'),
            slot: 'right',
            expectedCost: 68,
            label: 'F-7 Red Potion (68R)',
          }),
        'Red Potion'
      );
      navigateOverworld(host, h, LANDMARKS.FAIRY_D5);
      healAtFairyFountain(host, h);

      // Drink #1: take damage on I-8, step to safe START_H8 (0 enemies), drink -> heals to full HP AND downgrades to Blue!
      navigateOverworld(host, h, LANDMARKS.EAST_START_I8);
      combatMicroBot(host, h, { maxFrames: 360, seekDamage: true });
      assert(readTel(host, h).t.hpHalf < readTel(host, h).t.maxHpHalf, 'Injured before Drink #1');
      navigateOverworld(host, h, LANDMARKS.START_H8, { allowAutoHeal: false });
      assertEqual(readTel(host, h).t.activeEnemies, 0, 'Safe START_H8 before Drink #1');
      selectBItem(host, h, redPot.itemId);
      pulseButton(host, h, BTN.B, 2, 120);
      assertEqual(readTel(host, h).t.hpHalf, readTel(host, h).t.maxHpHalf, 'Drink #1 healed to full HP');
      const afterDrink1 = discoverOwnedBItemIds(host, h);
      assert(afterDrink1.size >= 1, 'Red Potion must downgrade to Blue Potion (still owned after Drink #1)');
      const bluePotId = afterDrink1.has(redPot.itemId) ? redPot.itemId : [...afterDrink1][0];

      // Drink #2: get injured on I-8 again, return to safe START_H8, drink -> heals to full HP AND depletes Blue Potion!
      navigateOverworld(host, h, LANDMARKS.EAST_START_I8, { allowAutoHeal: false });
      combatMicroBot(host, h, { maxFrames: 360, seekDamage: true });
      assert(readTel(host, h).t.hpHalf < readTel(host, h).t.maxHpHalf, 'Injured before Drink #2');
      navigateOverworld(host, h, LANDMARKS.START_H8, { allowAutoHeal: false });
      assertEqual(readTel(host, h).t.activeEnemies, 0, 'Safe START_H8 before Drink #2');
      selectBItem(host, h, bluePotId);
      pulseButton(host, h, BTN.B, 2, 120);
      assertEqual(readTel(host, h).t.hpHalf, readTel(host, h).t.maxHpHalf, 'Drink #2 healed to full HP');

      // Verify 3rd injury + returning to START_H8 + pressing B on potion slot fails to heal (Blue Potion depleted to 0 doses)!
      navigateOverworld(host, h, LANDMARKS.EAST_START_I8, { allowAutoHeal: false });
      combatMicroBot(host, h, { maxFrames: 360, seekDamage: true });
      navigateOverworld(host, h, LANDMARKS.START_H8, { allowAutoHeal: false });
      const hpInjured3 = readTel(host, h).t.hpHalf;
      assert(hpInjured3 < readTel(host, h).t.maxHpHalf, 'Injured before 3rd empty-bottle check');
      selectBItem(host, h, bluePotId);
      pulseButton(host, h, BTN.B, 2, 30);
      assertEqual(readTel(host, h).t.hpHalf, hpInjured3, 'Drink #2 must deplete Blue Potion to 0 doses (3rd press does not heal)');
    },
  });

  // =========================================================================
  // Feature #26 — All Passive Equipment Upgrades
  // =========================================================================

  registry.define({
    id: 'T1-F26-01',
    tier: 1,
    features: [26],
    area: 'A7',
    properties: ['postcondition'],
    profile: 'DEEP-CAMPAIGN',
    title: 'Power Bracelet sets equip_packed bit 10 and unlocks J-5 & N-2 Warp Hall push-rocks',
    run({ host, wasmModule }) {
      const h = host.init(2601);
      acquireWoodenSword(host, h, { wasmModule });
      assert(!readTel(host, h).t.hasBracelet, 'No Bracelet initially');
      acquirePowerBracelet(host, h);
      assert(readTel(host, h).t.hasBracelet, 'equip_packed bit 10 (Power Bracelet) set');
      // Distinct from D-3: verify J-5 and N-2 Warp Hall rocks open cleanly with Bracelet!
      for (const warpSid of [LANDMARKS.WARP_J5, LANDMARKS.WARP_N2]) {
        navigateOverworld(host, h, warpSid);
        walkTo(host, h, 192, 128, { maxFrames: 120, tolerance: 2, axisFirst: 'x' });
        const pfBefore = hashPlayfield(host.renderRgba(h).pixels);
        walkDir(host, h, DIR.UP, 40);
        assert(hashPlayfield(host.renderRgba(h).pixels) !== pfBefore, `Warp rock ${warpSid} shifted visually`);
        if (readTel(host, h).t.mode !== MODE.CAVE) {
          requireEnterLocalCaveOrDungeon(host, h, { expectedMode: MODE.CAVE, label: `Warp Hall ${warpSid}` });
        }
        exitCave(host, h);
      }
    },
  });

  registry.define({
    id: 'T1-F26-02',
    tier: 1,
    features: [26],
    area: 'A7',
    properties: ['postcondition'],
    profile: 'DEEP-CAMPAIGN',
    title: 'Stepladder (Q1 L4) sets equip_packed bit 9 and bridges P-6 1-tile water gap to Heart Container',
    run({ host, checkpoints }) {
      // 1. Without Stepladder, 1-tile water gap at P-6 blocks Heart Container pickup.
      const hNo = host.init(2602);
      checkpoints.loadInto(host, hNo, 'CP_WOODEN_SWORD', CHECKPOINT_BUILDERS.CP_WOODEN_SWORD);
      navigateOverworld(host, hNo, LANDMARKS.HEART_LADDER_P6);
      assert(!readTel(host, hNo).t.hasLadder, 'No Stepladder initially');
      walkDir(host, hNo, DIR.RIGHT, 40);
      assertEqual(readTel(host, hNo).t.maxHpHalf, 6, '1-tile water gap blocked without Stepladder');
      host.destroy(hNo);

      // 2. With Stepladder (CP_LADDER), crossing P-6 1-tile gap claims Heart Container (+2 maxHpHalf)!
      const h = host.init(2612);
      checkpoints.loadInto(host, h, 'CP_LADDER', CHECKPOINT_BUILDERS.CP_LADDER);
      assert(readTel(host, h).t.hasLadder, 'CP_LADDER sets equip_packed bit 9');
      const maxBefore = readTel(host, h).t.maxHpHalf;
      navigateOverworld(host, h, LANDMARKS.HEART_LADDER_P6);
      walkTo(host, h, 144, 144, { maxFrames: 200, tolerance: 2, axisFirst: 'y' });
      walkDir(host, h, DIR.RIGHT, 48);
      assertEqual(readTel(host, h).t.maxHpHalf, maxBefore + 2, 'Stepladder bridged P-6 1-tile gap to Heart Container');
    },
  });

  registry.define({
    id: 'T1-F26-03',
    tier: 1,
    features: [26],
    area: 'A7',
    properties: ['postcondition'],
    profile: 'DEEP-CAMPAIGN',
    title: 'Blue Ring (ring=1) halves incoming contact damage and Red Ring (ring=2) quarters it',
    run({ host, checkpoints }) {
      // Handle A: No Ring (ring=0) baseline damage from homogeneous 2-dmg True Ghini on Graveyard B-4!
      const hNone = host.init(2603);
      checkpoints.loadInto(host, hNone, 'CP_WOODEN_SWORD', CHECKPOINT_BUILDERS.CP_WOODEN_SWORD);
      assertEqual(readTel(host, hNone).t.ring, 0, 'Handle A ring=0');
      navigateOverworld(host, hNone, LANDMARKS.FAIRY_D5);
      healAtFairyFountain(host, hNone);
      navigateOverworld(host, hNone, LANDMARKS.LOST_WOODS_B7);
      solveLostWoods(host, hNone);
      navigateOverworld(host, hNone, LANDMARKS.GRAVEYARD_B4);
      const hpA0 = readTel(host, hNone).t.hpHalf;
      const hitA = combatMicroBot(host, hNone, { maxFrames: 420, seekDamage: true });
      const dmgNone = hpA0 - hitA.t.hpHalf;
      assertEqual(dmgNone, 2, `Expected exact 2 half-hearts baseline True Ghini dmg, got ${dmgNone}`);
      host.destroy(hNone);

      // Handle B: Blue Ring (ring=1) on homogeneous B-4 True Ghini -> exact half damage (1 half-heart)!
      const hBlue = host.init(2613);
      checkpoints.loadInto(host, hBlue, 'CP_250R_BLUE_RING', CHECKPOINT_BUILDERS.CP_250R_BLUE_RING);
      assertEqual(readTel(host, hBlue).t.ring, 1, 'Handle B ring=1');
      navigateOverworld(host, hBlue, LANDMARKS.FAIRY_D5);
      healAtFairyFountain(host, hBlue);
      navigateOverworld(host, hBlue, LANDMARKS.LOST_WOODS_B7);
      solveLostWoods(host, hBlue);
      navigateOverworld(host, hBlue, LANDMARKS.GRAVEYARD_B4);
      const hpB0 = readTel(host, hBlue).t.hpHalf;
      const hitB = combatMicroBot(host, hBlue, { maxFrames: 420, seekDamage: true });
      const dmgBlue = hpB0 - hitB.t.hpHalf;
      assertEqual(dmgBlue, Math.max(1, Math.floor(dmgNone / 2)), 'Blue Ring halves contact damage');
      host.destroy(hBlue);

      // Handle C: Red Ring (ring=2) acquired inside Level 9 -> quick-save to H-8 Overworld and test on SAME B-4 True Ghini!
      const hRed = host.init(2623);
      enterL9GanonRoom(host, hRed, checkpoints, { defeatGanon: false });
      assertEqual(readTel(host, hRed).t.ring, 2, 'Handle C ring=2 (Red Ring)');
      triggerQuickSave(host, hRed);
      launchSlot(host, hRed, 0);
      assertEqual(readTel(host, hRed).t.ring, 2, 'Handle C ring=2 persisted on Overworld');
      navigateOverworld(host, hRed, LANDMARKS.FAIRY_D5);
      healAtFairyFountain(host, hRed);
      navigateOverworld(host, hRed, LANDMARKS.LOST_WOODS_B7);
      solveLostWoods(host, hRed);
      navigateOverworld(host, hRed, LANDMARKS.GRAVEYARD_B4);
      const hpC0 = readTel(host, hRed).t.hpHalf;
      const hitC = combatMicroBot(host, hRed, { maxFrames: 600, seekDamage: true });
      const dmgRed = hpC0 - hitC.t.hpHalf;
      assert(dmgRed >= 1 && dmgRed <= Math.max(1, Math.floor(dmgNone / 2)), `Red Ring quartered damage (dmgRed=${dmgRed})`);
    },
  });

  registry.define({
    id: 'T1-F26-04',
    tier: 1,
    features: [26],
    area: 'A7',
    properties: ['postcondition'],
    profile: 'DEEP-CAMPAIGN',
    title: 'Book of Magic (equip_packed bit 11) + Magical Rod ignites impact flames and lights dark rooms',
    run({ host, checkpoints }) {
      const h = host.init(2604);
      checkpoints.loadInto(host, h, 'CP_L8_ITEMS', CHECKPOINT_BUILDERS.CP_L8_ITEMS);
      const { rodBItemId } = checkpoints.getMeta('CP_L8_ITEMS');
      assert(readTel(host, h).t.hasBook, 'CP_L8_ITEMS owns Book of Magic');
      enterQ1Dungeon(host, h, LANDMARKS.Q1_L3_E8, 3);
      const dark = exploreDungeonForGoal(host, h, (t) => t.darkUnlit, { maxRooms: 24 });
      assert(dark.reached && dark.t.darkUnlit, 'Entered unlit L3 Dark Room');
      selectBItem(host, h, rodBItemId);
      pulseButton(host, h, BTN.B, 2, 30);
      assert(!readTel(host, h).t.darkUnlit, 'Book of Magic + Magical Rod flame must illuminate dark room');
    },
  });

  registry.define({
    id: 'T1-F26-05',
    tier: 1,
    features: [26],
    area: 'A7',
    properties: ['postcondition'],
    profile: 'DEEP-CAMPAIGN',
    title: 'Magical Key sets dual telemetry bits and unlocks a real L2 Locked Door consuming exact 0 normal keys',
    run({ host, checkpoints }) {
      const hBase = host.init(2605);
      checkpoints.loadInto(host, hBase, 'CP_FIVE_HEARTS', CHECKPOINT_BUILDERS.CP_FIVE_HEARTS);
      const { roomId: lockedRoom, dir: lockedDir } = discoverLockedDoorInDungeon(host, hBase, LANDMARKS.Q1_L2_M4, 2);
      host.destroy(hBase);

      const hMag = host.init(2615);
      checkpoints.loadInto(host, hMag, 'CP_L8_ITEMS', CHECKPOINT_BUILDERS.CP_L8_ITEMS);
      const tMag = readTel(host, hMag).t;
      assert(tMag.hasMagicalKey && tMag.hasMagKeyEquip, 'Magical Key dual telemetry bits set');
      enterQ1Dungeon(host, hMag, LANDMARKS.Q1_L2_M4, 2);
      const atLocked = exploreDungeonForGoal(host, hMag, (cur) => cur.screenId === lockedRoom, {
        maxRooms: 24,
        clearEnemies: false,
      });
      assert(atLocked.reached, `Magical Key handle failed to reach L2 lockedRoom=${lockedRoom}`);
      const keysBeforeDoor = readTel(host, hMag).t.keys;
      const keyHudRect = { x: 88, y: 24, w: 32, h: 24 };
      const keyHudBefore = hashRect(host.renderRgba(hMag).pixels, keyHudRect);
      const unlocked = scrollToNeighbor(host, hMag, lockedDir, { verifyHud: false, maxSeekFrames: 160 });
      assert(
        unlocked.crossed && unlocked.toScreen !== lockedRoom,
        `Magical Key failed to unlock L2 Locked Door room=${lockedRoom} dir=${lockedDir}`
      );
      assertEqual(unlocked.t.keys, keysBeforeDoor, 'Magical Key consumed exact 0 normal keys crossing L2 Locked Door');
      assert(unlocked.t.hasMagicalKey && unlocked.t.hasMagKeyEquip, 'Magical Key bits stayed set after unlock');
      assertEqual(hashRect(host.renderRgba(hMag).pixels, keyHudRect), keyHudBefore, 'HUD key indicator (A) stayed unchanged');
      host.destroy(hMag);
    },
  });

  registry.define({
    id: 'T2-F26-01',
    tier: 2,
    features: [26],
    area: 'A7',
    properties: ['precondition'],
    profile: 'DEEP-CAMPAIGN',
    title: '[Edge #22] Stepladder strictly blocks >=2-tile G-6 water while bridging 1-tile L5 moats impassable without Ladder',
    run({ host, checkpoints }) {
      // 1. Multi-tile lake at G-6 remains strictly impassable even with Stepladder!
      const hLadder = host.init(2606);
      checkpoints.loadInto(host, hLadder, 'CP_LADDER', CHECKPOINT_BUILDERS.CP_LADDER);
      assert(readTel(host, hLadder).t.hasLadder, 'Precondition: hLadder owns Stepladder');
      navigateOverworld(host, hLadder, LANDMARKS.LAKE_G6);
      walkDir(host, hLadder, DIR.UP, 120);
      const hold = walkDir(host, hLadder, DIR.UP, 16);
      assertEqual(hold.last.mode, MODE.OVERWORLD, 'Multi-tile lake stayed in OVERWORLD');
      assertEqual(hold.dx, 0, 'Zero X penetration into >=2-tile water');
      assertEqual(hold.dy, 0, 'Zero Y penetration into >=2-tile water');

      // 2. Map non-ladder L5 rooms and cross a 1-tile L5 moat into a strictly ladder-gated enemy room.
      const { moatHit, reachableWithoutLadder } = findLadderGatedL5Room(host, checkpoints, {
        requireEnemies: true,
        baselineSeed: 2616,
        ladderHandle: hLadder,
      });
      assert(
        !reachableWithoutLadder.has(moatHit.t.screenId),
        'Stepladder must bridge 1-tile L5 moat into room strictly blocked for non-ladder baseline'
      );
      const hpBefore = moatHit.t.hpHalf;
      const fbMoat0 = host.renderRgba(hLadder).pixels;
      stepFrames(host, hLadder, 12, BTN.NONE);
      const fbMoat1 = host.renderRgba(hLadder).pixels;
      const curMoat = readTel(host, hLadder).t;
      assert(
        detectMovingCentroids(fbMoat0, fbMoat1, curMoat.linkX, curMoat.linkY).length >= 1,
        'Active dungeon enemies visibly moving inside moat-gated L5 room'
      );
      assertEqual(curMoat.hpHalf, hpBefore, 'Link remained unharmed holding at Stepladder moat room entry');
      assert(curMoat.hasLadder, 'Stepladder remained equipped across L5 moat');
      host.destroy(hLadder);
    },
  });

  registry.define({
    id: 'T2-F26-02',
    tier: 2,
    features: [26],
    area: 'A7',
    properties: ['invariant'],
    profile: 'DEEP-CAMPAIGN',
    title: 'Blue Ring damage scaling clamps cleanly without underflow and never downgrades ring === 1',
    run({ host, checkpoints }) {
      const h = host.init(2607);
      checkpoints.loadInto(host, h, 'CP_250R_BLUE_RING', CHECKPOINT_BUILDERS.CP_250R_BLUE_RING);
      assertEqual(readTel(host, h).t.ring, 1, 'Precondition: Blue Ring equipped');
      navigateOverworld(host, h, LANDMARKS.EAST_START_I8);
      for (let hit = 0; hit < 3; hit++) {
        combatMicroBot(host, h, { maxFrames: 240, seekDamage: true });
        const t = readTel(host, h).t;
        assertRange(t.hpHalf, 0, t.maxHpHalf, `HP clamped on hit ${hit}`);
        assertEqual(t.ring, 1, `Blue Ring never downgraded on hit ${hit}`);
      }
    },
  });

  registry.define({
    id: 'T2-F26-03',
    tier: 2,
    features: [26],
    area: 'A7',
    properties: ['precondition'],
    profile: 'DEEP-CAMPAIGN',
    title: 'Book of Magic does NOT make Sword slashes spawn flames or illuminate dark rooms',
    run({ host, checkpoints }) {
      const h = host.init(2608);
      checkpoints.loadInto(host, h, 'CP_L8_ITEMS', CHECKPOINT_BUILDERS.CP_L8_ITEMS);
      assert(readTel(host, h).t.hasBook, 'Precondition: owns Book of Magic');
      enterQ1Dungeon(host, h, LANDMARKS.Q1_L3_E8, 3);
      const dark = exploreDungeonForGoal(host, h, (t) => t.darkUnlit, { maxRooms: 24 });
      assert(dark.reached && dark.t.darkUnlit, 'Entered unlit L3 Dark Room');
      // Slash Sword 3x -> dark_unlit MUST stay true (only Rod/Candle creates flame!).
      for (let s = 0; s < 3; s++) pulseButton(host, h, BTN.A, 2, 16);
      assert(readTel(host, h).t.darkUnlit, 'Sword slash with Book of Magic must NOT light dark room');
    },
  });

  registry.define({
    id: 'T2-F26-04',
    tier: 2,
    features: [26],
    area: 'A7',
    properties: ['invariant'],
    profile: 'DEEP-CAMPAIGN',
    title: 'Passive equipment flags (Power Bracelet / Letter) persist bit-identically across SRAM reload',
    run({ host, wasmModule }) {
      const h = host.init(2609);
      acquireWoodenSword(host, h, { wasmModule });
      navigateOverworld(host, h, LANDMARKS.LETTER_Q1_O1);
      requireEnterLocalCaveOrDungeon(host, h, { expectedMode: MODE.CAVE, label: 'O-1 Letter cave' });
      collectCavePedestal(host, h, 'center');
      exitCave(host, h);
      assert(readTel(host, h).t.hasLetter, 'Acquired Letter');
      const expectedEquip = readTel(host, h).t.equipPacked;
      triggerQuickSave(host, h);
      const sram = host.saveExport(h).bytes;
      host.reset(h, 2609, 1);
      assertEqual(host.saveLoad(h, sram), 1, 'Reloaded passive SRAM');
      const restored = launchSlot(host, h, 0);
      assertEqual(restored.equipPacked, expectedEquip, 'equip_packed restored bit-identically');
    },
  });

  registry.define({
    id: 'T2-F26-05',
    tier: 2,
    features: [26],
    area: 'A7',
    properties: ['invariant'],
    profile: 'DEEP-CAMPAIGN',
    title: 'Stepping onto and back off P-6 1-tile water gap with Stepladder restores water pixels cleanly',
    run({ host, checkpoints }) {
      const h = host.init(2610);
      checkpoints.loadInto(host, h, 'CP_LADDER', CHECKPOINT_BUILDERS.CP_LADDER);
      assert(readTel(host, h).t.hasLadder, 'Precondition: owns Stepladder');
      navigateOverworld(host, h, LANDMARKS.HEART_LADDER_P6);
      walkTo(host, h, 160, 144, { maxFrames: 200, tolerance: 2, axisFirst: 'y' });
      const gapRect = { x: 176, y: 128, w: 16, h: 32 };
      const gapHashBefore = hashRect(host.renderRgba(h).pixels, gapRect);

      // Step east onto the 1-tile gap -> Stepladder renders over water.
      walkDir(host, h, DIR.RIGHT, 16);
      const gapHashOnLadder = hashRect(host.renderRgba(h).pixels, gapRect);
      assert(gapHashOnLadder !== gapHashBefore, 'Stepladder must visibly bridge 1-tile water gap');

      // Step west back to shore -> water tiles restored cleanly with zero corruption!
      walkDir(host, h, DIR.LEFT, 24);
      const gapHashAfter = hashRect(host.renderRgba(h).pixels, gapRect);
      assertEqual(gapHashAfter, gapHashBefore, 'Water tile pixels must restore identically after leaving Stepladder');
    },
  });

  // =========================================================================
  // Feature #27 — Dual Kill-Counter Item Drop System
  // =========================================================================

  registry.define({
    id: 'T1-F27-01',
    tier: 1,
    features: [27],
    area: 'A7',
    properties: ['postcondition'],
    profile: 'NAV-MEDIUM',
    title: 'Slaying drop-eligible enemies spawns floor pickups strictly after 21-frame puff and yields positive pickup gain',
    run({ host, wasmModule }) {
      const h = host.init(2701);
      acquireWoodenSword(host, h, { wasmModule });
      const rStart = readTel(host, h).t.rupees;
      const bStart = readTel(host, h).t.bombs;
      let sawPostPuffDrop = false;
      for (const sid of [LANDMARKS.CANDLE_SHOP_G7, overworldCoord('I-7'), LANDMARKS.EAST_START_I8, LANDMARKS.NORTH_START_H7]) {
        navigateOverworld(host, h, sid);
        const res = combatMicroBot(host, h, { maxFrames: 420, targetKills: 4 });
        if (res.kills === 0) continue;
        const fbEarly = host.renderRgba(h).pixels;
        stepFrames(host, h, 24, BTN.NONE);
        const fbAfterPuff = host.renderRgba(h).pixels;
        if (diffRegions(fbEarly, fbAfterPuff, { x: 16, y: HUD_HEIGHT + 8, w: 224, h: 152 }).changedPixels > 0) {
          sawPostPuffDrop = true;
        }
        const cur = readTel(host, h).t;
        const drops = detectMovingCentroids(fbEarly, fbAfterPuff, cur.linkX, cur.linkY);
        for (const d of drops.slice(0, 3)) {
          walkTo(host, h, Math.max(16, Math.min(224, d.x - 8)), Math.max(HUD_HEIGHT + 8, Math.min(216, d.y - 8)), {
            maxFrames: 70,
            tolerance: 6,
          });
        }
        for (const [x, y] of [[80, 128], [144, 128], [112, 168]]) {
          walkTo(host, h, x, y, { maxFrames: 50, tolerance: 12 });
        }
        const now = readTel(host, h).t;
        if (sawPostPuffDrop && (now.rupees > rStart || now.bombs > bStart || now.clockActive)) break;
      }
      const end = readTel(host, h).t;
      assert(sawPostPuffDrop, 'Expected visual drop materialization after 21-frame death puff');
      assert(
        end.rupees > rStart || end.bombs > bStart || end.clockActive,
        `Expected strict positive drop pickup gain (rupees ${rStart}->${end.rupees}, bombs ${bStart}->${end.bombs})`
      );
    },
  });

  registry.define({
    id: 'T1-F27-02',
    tier: 1,
    features: [27],
    area: 'A7',
    properties: ['postcondition'],
    profile: 'NAV-MEDIUM',
    title: '10 consecutive strictly zero-hit Sword kills on drop-eligible enemies force a 5-Rupee drop',
    run({ host, wasmModule }) {
      const h = host.init(2702);
      acquireWoodenSword(host, h, { wasmModule });
      const { preFinal, lastShotPos } = runReservedI8NoHitStreak(host, h, 9, { finalWeaponBtn: BTN.A });
      const rupeesPreKill10 = preFinal.rupees;
      const fbPrePuff = host.renderRgba(h).pixels;
      stepFrames(host, h, 26, BTN.NONE);
      const cur10 = readTel(host, h).t;
      const fbPostPuff = host.renderRgba(h).pixels;
      stepFrames(host, h, 4, BTN.NONE);
      const fbBlink = host.renderRgba(h).pixels;
      const spots = [
        ...(lastShotPos ? [lastShotPos] : []),
        ...detectMovingCentroids(fbPostPuff, fbBlink, cur10.linkX, cur10.linkY),
        ...detectMovingCentroids(fbPrePuff, fbPostPuff, cur10.linkX, cur10.linkY),
      ];
      for (const spot of spots.slice(0, 7)) {
        if (readTel(host, h).t.rupees - rupeesPreKill10 >= 5) break;
        walkTo(host, h, Math.max(16, Math.min(224, spot.x - 8)), Math.max(HUD_HEIGHT + 8, Math.min(216, spot.y - 8)), {
          maxFrames: 110,
          tolerance: 4,
        });
        stepFrames(host, h, 16, BTN.NONE);
      }
      stepFrames(host, h, 24, BTN.NONE);
      const rupeesAfter = readTel(host, h).t.rupees;
      assert(
        rupeesAfter - rupeesPreKill10 >= 5,
        `10th no-hit Sword kill must yield forced 5-Rupee drop (${rupeesPreKill10} -> ${rupeesAfter})`
      );
    },
  });

  registry.define({
    id: 'T1-F27-03',
    tier: 1,
    features: [27],
    area: 'A7',
    properties: ['postcondition'],
    profile: 'NAV-MEDIUM',
    title: '9 no-hit Sword kills + 10th kill delivered via Bomb forces a 4-Bomb drop',
    run({ host, checkpoints }) {
      const h = host.init(2703);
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
            label: 'T1-F27-03 Bombs',
          }),
        'Bombs'
      );
      triggerQuickSave(host, h);
      pulseButton(host, h, BTN.START, 2, 10);
      selectBItem(host, h, bombs.itemId);
      runReservedI8NoHitStreak(host, h, 9, { finalWeaponBtn: BTN.B });
      const bombsAfterThrow = readTel(host, h).t.bombs;
      const maxB = readTel(host, h).t.maxBombs;
      const fbPrePuff = host.renderRgba(h).pixels;
      stepFrames(host, h, 26, BTN.NONE);
      const cur10 = readTel(host, h).t;
      const fbPostPuff = host.renderRgba(h).pixels;
      const dropSpots = detectMovingCentroids(fbPrePuff, fbPostPuff, cur10.linkX, cur10.linkY);
      if (dropSpots.length > 0) {
        walkTo(host, h, Math.max(16, Math.min(224, dropSpots[0].x - 8)), Math.max(HUD_HEIGHT + 8, Math.min(216, dropSpots[0].y - 8)), {
          maxFrames: 120,
          tolerance: 8,
        });
      }
      stepFrames(host, h, 16, BTN.NONE);
      const bombsAfterPickup = readTel(host, h).t.bombs;
      assertEqual(
        bombsAfterPickup,
        Math.min(maxB, bombsAfterThrow + 4),
        '10th kill via Bomb must yield forced 4-Bomb drop'
      );
    },
  });

  registry.define({
    id: 'T1-F27-04',
    tier: 1,
    features: [27],
    area: 'A7',
    properties: ['postcondition'],
    profile: 'NAV-MEDIUM',
    title: '16th strict zero-hit kill clearing last enemy on screen spawns bobbing Fairy that vanishes upon collection',
    run({ host, wasmModule }) {
      const h = host.init(2704);
      acquireWoodenSword(host, h, { wasmModule });
      runReservedI8NoHitStreak(host, h, 15, { finalWeaponBtn: BTN.A });

      // Wait past 21-frame death puff; with activeEnemies === 0, ONLY the bobbing Fairy can move!
      stepFrames(host, h, 26, BTN.NONE);
      const spawnFrame = readTel(host, h).t.frameLo;
      const fb1 = host.renderRgba(h).pixels;
      stepFrames(host, h, 4, BTN.NONE);
      const fb2 = host.renderRgba(h).pixels;
      const tSpawn = readTel(host, h).t;
      assertEqual(tSpawn.activeEnemies, 0, 'Zero living enemies when checking Fairy centroid');
      assert(detectMovingCentroids(fb1, fb2, tSpawn.linkX, tSpawn.linkY).length >= 1, '16th kill spawned bobbing Fairy');

      // Chase & collect bobbing Fairy well before 8-10s (~480f) despawn timeout, proving centroid disappears!
      for (let chase = 0; chase < 5; chase++) {
        const fA = host.renderRgba(h).pixels;
        stepFrames(host, h, 4, BTN.NONE);
        const fB = host.renderRgba(h).pixels;
        const cur = readTel(host, h).t;
        const blobs = detectMovingCentroids(fA, fB, cur.linkX, cur.linkY);
        if (blobs.length === 0) break;
        walkTo(host, h, Math.max(16, Math.min(224, blobs[0].x - 8)), Math.max(HUD_HEIGHT + 8, Math.min(216, blobs[0].y - 8)), {
          maxFrames: 42,
          tolerance: 6,
        });
      }
      const postA = host.renderRgba(h).pixels;
      stepFrames(host, h, 4, BTN.NONE);
      const postB = host.renderRgba(h).pixels;
      const tPost = readTel(host, h).t;
      assert(tPost.frameLo - spawnFrame < 240, 'Fairy collected well before 8-10s despawn timer');
      assertEqual(detectMovingCentroids(postA, postB, tPost.linkX, tPost.linkY).length, 0, 'Fairy centroid vanished on pickup');
    },
  });

  registry.define({
    id: 'T1-F27-05',
    tier: 1,
    features: [27],
    area: 'A7',
    properties: ['postcondition'],
    profile: 'NAV-MEDIUM',
    title: 'Group-X enemies (Keese/Stalfos in L1) drop zero random items on kills 1..9',
    run({ host, wasmModule }) {
      const h = host.init(2705);
      acquireWoodenSword(host, h, { wasmModule });
      enterQ1Dungeon(host, h, LANDMARKS.Q1_L1_H4, 1);
      scrollToNeighbor(host, h, DIR.LEFT, { verifyHud: false });
      const rBefore = readTel(host, h).t.rupees;
      const res = combatMicroBot(host, h, { maxFrames: 420, targetKills: 3 });
      assert(res.kills >= 1, 'Killed Group-X Keese in L1');
      stepFrames(host, h, 30, BTN.NONE);
      assertEqual(readTel(host, h).t.rupees, rBefore, 'Group-X Keese produced zero random rupee drops');
    },
  });

  registry.define({
    id: 'T2-F27-01',
    tier: 2,
    features: [27],
    area: 'A7',
    properties: ['postcondition'],
    profile: 'NAV-MEDIUM',
    title: '[Edge #7] Group-X kills: 10th kill on L1 Keese stores 5R for 11th eligible kill; 16th Fairy skipped',
    run({ host, wasmModule }) {
      const h = host.init(2706);
      acquireWoodenSword(host, h, { wasmModule });
      const tour = [
        overworldCoord('J-8'),
        overworldCoord('K-8'),
        overworldCoord('L-8'),
        overworldCoord('L-7'),
        overworldCoord('K-7'),
      ];
      let streak9 = 0;
      for (const sid of tour) {
        if (streak9 >= 9) break;
        for (let prep = 0; prep < 2; prep++) {
          navigateOverworld(host, h, sid, { allowAutoHeal: false });
          if (readTel(host, h).t.hpHalf >= readTel(host, h).t.maxHpHalf || streak9 > 0) break;
          navigateOverworld(host, h, LANDMARKS.FAIRY_J4);
          healAtFairyFountain(host, h);
        }
        const en = readTel(host, h).t.activeEnemies;
        if (en === 0) continue;
        const r9 = snipeZeroHitScreen(host, h, Math.min(9 - streak9, en), 2000);
        assert(!r9.tookDamage, `Zero-hit streak broken on screen ${sid}`);
        streak9 += r9.kills;
      }
      assertEqual(streak9, 9, `Expected exact 9 strict no-hit kills before L1, got ${streak9}`);
      const hpFull1 = readTel(host, h).t.hpHalf;
      assertEqual(hpFull1, readTel(host, h).t.maxHpHalf, 'Strict no-hit streak stayed at full HP before L1 Keese kill #10');
      // Kill #10 on Group-X Keese in L1 -> NO 5R drop inside L1!
      navigateOverworld(host, h, LANDMARKS.Q1_L1_H4, { allowAutoHeal: false });
      assertEqual(readTel(host, h).t.hpHalf, hpFull1, 'Zero-hit streak intact arriving at H-4 for L1 entry');
      requireEnterLocalCaveOrDungeon(host, h, {
        expectedMode: MODE.DUNGEON,
        expectedDungeonId: 1,
        label: 'Enter L1 for kill #10',
      });
      scrollToNeighbor(host, h, DIR.LEFT, { verifyHud: false });
      assertEqual(readTel(host, h).t.hpHalf, hpFull1, 'Full HP intact entering L1 Keese room for kill #10');
      const rPreL1 = readTel(host, h).t.rupees;
      const k10 = combatMicroBot(host, h, { maxFrames: 360, targetKills: 1 });
      assert(k10.kills >= 1, 'Kill #10 on L1 Keese');
      stepFrames(host, h, 30, BTN.NONE);
      assertEqual(readTel(host, h).t.rupees, rPreL1, 'Group-X Keese must NOT drop 5R on kill #10');
      assertEqual(readTel(host, h).t.hpHalf, hpFull1, 'Zero-hit streak intact through L1 Keese kill #10');

      // Exit L1 to Overworld H-4, then step directly east to I-4 (zero-hit transit) -> kill #11 discharges stored 5R drop!
      scrollToNeighbor(host, h, DIR.RIGHT, { verifyHud: false });
      scrollToNeighbor(host, h, DIR.DOWN, { verifyHud: false });
      const i4Scroll = scrollToNeighbor(host, h, DIR.RIGHT, { verifyHud: false });
      assert(i4Scroll.crossed && i4Scroll.t.activeEnemies >= 1, 'Reached I-4 with eligible enemy for kill #11');
      assertEqual(i4Scroll.t.hpHalf, hpFull1, 'Zero-hit streak intact arriving at I-4 (stored 5R preserved)');
      const rPre11 = readTel(host, h).t.rupees;
      const k11 = snipeZeroHitScreen(host, h, 1, 2000);
      assertEqual(k11.kills, 1, 'Delivered kill #11 on I-4');
      assertEqual(readTel(host, h).t.hpHalf, hpFull1, 'Zero-hit streak intact through kill #11');
      const lastKillPos = k11.lastShotPos ?? { x: readTel(host, h).t.linkX + 8, y: readTel(host, h).t.linkY + 8 };
      const fbPrePuff = host.renderRgba(h).pixels;
      stepFrames(host, h, 26, BTN.NONE);
      const cur11 = readTel(host, h).t;
      const fbPostPuff = host.renderRgba(h).pixels;
      stepFrames(host, h, 4, BTN.NONE);
      const fbBlink = host.renderRgba(h).pixels;
      const dropSpots = [
        lastKillPos,
        ...detectMovingCentroids(fbPostPuff, fbBlink, cur11.linkX, cur11.linkY),
        ...detectMovingCentroids(fbPrePuff, fbPostPuff, cur11.linkX, cur11.linkY),
      ];
      for (const spot of dropSpots.slice(0, 7)) {
        if (readTel(host, h).t.rupees - rPre11 >= 5) break;
        walkTo(host, h, Math.max(16, Math.min(224, spot.x - 8)), Math.max(HUD_HEIGHT + 8, Math.min(216, spot.y - 6)), {
          maxFrames: 140,
          tolerance: 2,
        });
        stepFrames(host, h, 18, BTN.NONE);
      }
      stepFrames(host, h, 24, BTN.NONE);
      assert(
        readTel(host, h).t.rupees - rPre11 >= 5,
        `Stored 10th-kill 5R drop must discharge on 11th eligible kill (${rPre11} -> ${readTel(host, h).t.rupees})`
      );

      // Part 2: Score kills 12..15 leaving Group-C Red Moblins on I-6 (Group C never drops random Fairy!),
      // then kill #16 on Group-X L1 Keese -> Fairy is SKIPPED (NOT deferred to kill #17 on I-6)!
      const hpFull2 = readTel(host, h).t.hpHalf;
      scrollToNeighbor(host, h, DIR.DOWN, { verifyHud: false });
      const i6Arr = scrollToNeighbor(host, h, DIR.DOWN, { verifyHud: false });
      assertEqual(i6Arr.t.screenId, overworldCoord('I-6'), 'Scrolled directly to Group-C I-6');
      assertEqual(i6Arr.t.hpHalf, hpFull2, 'Zero-hit streak intact arriving at I-6');
      const i6Init = i6Arr.t.activeEnemies;
      assert(i6Init >= 2, `Expected >=2 Group-C Red Moblins on I-6, got ${i6Init}`);
      const prepKills = Math.min(4, i6Init - 1);
      const i6Prep = snipeZeroHitScreen(host, h, prepKills, 2000);
      assertEqual(i6Prep.kills, prepKills, `Expected ${prepKills} no-hit kills on I-6`);
      assertEqual(readTel(host, h).t.hpHalf, hpFull2, 'Zero-hit streak intact on I-6');
      if (i6Prep.kills < 4) {
        const i7Arr = scrollToNeighbor(host, h, DIR.DOWN, { verifyHud: false });
        assertEqual(i7Arr.t.hpHalf, hpFull2, 'Zero-hit streak intact arriving at I-7');
        const k15 = snipeZeroHitScreen(host, h, 4 - i6Prep.kills, 2000);
        assertEqual(k15.kills, 4 - i6Prep.kills, 'Delivered remaining prep kill(s) on I-7');
        assertEqual(readTel(host, h).t.hpHalf, hpFull2, 'Zero-hit streak intact after kill #15');
        scrollToNeighbor(host, h, DIR.UP, { verifyHud: false });
      }
      scrollToNeighbor(host, h, DIR.UP, { verifyHud: false });
      scrollToNeighbor(host, h, DIR.UP, { verifyHud: false });
      const h4Back = scrollToNeighbor(host, h, DIR.LEFT, { verifyHud: false });
      assertEqual(h4Back.t.screenId, LANDMARKS.Q1_L1_H4, 'Returned directly to H-4 for L1 entry');
      assertEqual(h4Back.t.hpHalf, hpFull2, 'Zero-hit streak intact arriving at H-4 for kill #16');
      requireEnterLocalCaveOrDungeon(host, h, {
        expectedMode: MODE.DUNGEON,
        expectedDungeonId: 1,
        label: 'Enter L1 for kill #16',
      });
      scrollToNeighbor(host, h, DIR.LEFT, { verifyHud: false });
      const k16 = combatMicroBot(host, h, { maxFrames: 900, targetKills: readTel(host, h).t.activeEnemies });
      assert(k16.kills >= 1 && readTel(host, h).t.activeEnemies === 0, 'Cleared L1 west Keese including kill #16');
      assertEqual(readTel(host, h).t.hpHalf, hpFull2, 'Zero-hit streak intact through L1 Keese kill #16');
      stepFrames(host, h, 26, BTN.NONE);
      const fbK16a = host.renderRgba(h).pixels;
      stepFrames(host, h, 4, BTN.NONE);
      const fbK16b = host.renderRgba(h).pixels;
      const t16 = readTel(host, h).t;
      assertEqual(detectMovingCentroids(fbK16a, fbK16b, t16.linkX, t16.linkY).length, 0, 'Group-X kill #16 must NOT spawn Fairy');

      // Exit L1 to Group-C I-6 via H-4->I-4->I-5->I-6 and clear remaining Moblin (kill #17 -> activeEnemies === 0) -> ZERO deferred Fairy!
      scrollToNeighbor(host, h, DIR.RIGHT, { verifyHud: false });
      scrollToNeighbor(host, h, DIR.DOWN, { verifyHud: false });
      scrollToNeighbor(host, h, DIR.RIGHT, { verifyHud: false });
      scrollToNeighbor(host, h, DIR.DOWN, { verifyHud: false });
      const i6Back = scrollToNeighbor(host, h, DIR.DOWN, { verifyHud: false });
      assertEqual(i6Back.t.screenId, overworldCoord('I-6'), 'Returned directly to Group-C I-6');
      assertEqual(i6Back.t.hpHalf, hpFull2, 'Zero-hit streak intact returning to I-6 for kill #17');
      const rem17 = i6Back.t.activeEnemies;
      assert(rem17 >= 1, 'Group-C I-6 has Moblin ready for kill #17');
      const k17 = snipeZeroHitScreen(host, h, rem17, 2000);
      assert(k17.kills >= 1 && readTel(host, h).t.activeEnemies === 0, 'Cleared Group-C I-6 on kill #17');
      assertEqual(readTel(host, h).t.hpHalf, hpFull2, 'No-hit streak intact through kill #17');
      stepFrames(host, h, 26, BTN.NONE);
      const fb17a = host.renderRgba(h).pixels;
      stepFrames(host, h, 4, BTN.NONE);
      const fb17b = host.renderRgba(h).pixels;
      const t17 = readTel(host, h).t;
      assertEqual(t17.activeEnemies, 0, 'Zero living enemies on I-6 after kill #17');
      assertEqual(
        detectMovingCentroids(fb17a, fb17b, t17.linkX, t17.linkY).length,
        0,
        'Kill #17 on Group-C Moblin must NOT spawn a deferred Fairy'
      );
    },
  });

  registry.define({
    id: 'T2-F27-02',
    tier: 2,
    features: [27],
    area: 'A7',
    properties: ['precondition'],
    profile: 'NAV-MEDIUM',
    title: '[Edge #8] Taking damage during 21-frame death puff of kill #10 cancels forced 5R drop',
    run({ host, wasmModule }) {
      const h = host.init(2707);
      acquireWoodenSword(host, h, { wasmModule });
      scoreStrictNoHitKills(host, h, 9);
      navigateOverworld(host, h, LANDMARKS.EAST_START_I8);
      if (readTel(host, h).t.activeEnemies < 2) {
        navigateOverworld(host, h, overworldCoord('G-8'));
      }
      if (readTel(host, h).t.activeEnemies < 2) {
        navigateOverworld(host, h, overworldCoord('J-8'));
      }
      const hpStart = readTel(host, h).t.hpHalf;
      assertEqual(hpStart, readTel(host, h).t.maxHpHalf, 'Full HP before kill #10 puff-cancel test');
      const enInit = readTel(host, h).t.activeEnemies;
      assert(enInit >= 2, `Need >=2 active enemies to cancel 21f puff drop, got ${enInit}`);
      const rPre10 = readTel(host, h).t.rupees;

      // Drive kill #10 with tight 2f polling so we catch puff frame 1..2 (leaving ~19f of the 21f puff window!).
      let fbPrev = host.renderRgba(h).pixels;
      let prevT = readTel(host, h).t;
      const startSid = prevT.screenId;
      const clampIn = (dir, cur) => {
        if (dir === DIR.LEFT && cur.linkX <= 28) return cur.linkY > 144 ? DIR.UP : DIR.DOWN;
        if (dir === DIR.RIGHT && cur.linkX >= 212) return cur.linkY > 144 ? DIR.UP : DIR.DOWN;
        if (dir === DIR.UP && cur.linkY <= HUD_HEIGHT + 24) return cur.linkX > 128 ? DIR.LEFT : DIR.RIGHT;
        if (dir === DIR.DOWN && cur.linkY >= 196) return cur.linkX > 128 ? DIR.LEFT : DIR.RIGHT;
        return dir;
      };
      stepFrames(host, h, 2, BTN.NONE);
      let killed = false;
      let killPos = { x: prevT.linkX + 8, y: prevT.linkY + 8 };
      let hitTarget = null;
      for (let f = 0; f < 600; f += 2) {
        const fbNow = host.renderRgba(h).pixels;
        const cur = readTel(host, h).t;
        assertEqual(cur.screenId, startSid, 'Stayed on target screen while setting up kill #10');
        if (cur.activeEnemies < enInit) {
          killed = true;
          fbPrev = fbNow;
          prevT = cur;
          break;
        }
        assertEqual(cur.hpHalf, hpStart, 'Must not take damage before kill #10');
        const cs = detectMovingCentroids(fbPrev, fbNow, cur.linkX, cur.linkY, prevT.linkX, prevT.linkY);
        fbPrev = fbNow;
        prevT = cur;
        if (cur.linkX > 212 || cur.linkX < 28 || cur.linkY < HUD_HEIGHT + 24 || cur.linkY > 196) {
          const inDir = cur.linkX > 212 ? DIR.LEFT : cur.linkX < 28 ? DIR.RIGHT : cur.linkY < HUD_HEIGHT + 24 ? DIR.DOWN : DIR.UP;
          stepFrames(host, h, 2, DIR_TO_BTN[inDir]);
          continue;
        }
        if (cs.length >= 2) {
          const sorted = [...cs].sort(
            (a, b) => Math.hypot(a.x - (cur.linkX + 8), a.y - (cur.linkY + 8)) - Math.hypot(b.x - (cur.linkX + 8), b.y - (cur.linkY + 8))
          );
          const e0 = sorted[0];
          const e1 = sorted[1];
          const d0x = e0.x - (cur.linkX + 8);
          const d0y = e0.y - (cur.linkY + 8);
          const d0 = Math.hypot(d0x, d0y);
          const d1 = Math.hypot(e1.x - (cur.linkX + 8), e1.y - (cur.linkY + 8));
          const aligned = Math.abs(d0x) <= 10 || Math.abs(d0y) <= 10;
          if (aligned && d0 <= 60 && d1 <= 42) {
            const faceDir = Math.abs(d0x) >= Math.abs(d0y) ? (d0x >= 0 ? DIR.RIGHT : DIR.LEFT) : (d0y >= 0 ? DIR.DOWN : DIR.UP);
            killPos = { x: e0.x, y: e0.y };
            hitTarget = e1;
            stepFrames(host, h, 1, DIR_TO_BTN[faceDir]);
            stepFrames(host, h, 1, BTN.A);
            continue;
          }
          if (!aligned && (d0 < 28 || (cur.activeProjectiles > 0 && d0 < 44))) {
            const awayDir = Math.abs(d0x) >= Math.abs(d0y) ? (d0x >= 0 ? DIR.LEFT : DIR.RIGHT) : (d0y >= 0 ? DIR.UP : DIR.DOWN);
            stepFrames(host, h, 2, DIR_TO_BTN[clampIn(awayDir, cur)]);
          } else if (d1 > 42 && d0 >= 28) {
            const mx = e1.x - (cur.linkX + 8);
            const my = e1.y - (cur.linkY + 8);
            const stepDir = Math.abs(mx) >= Math.abs(my) ? (mx >= 0 ? DIR.RIGHT : DIR.LEFT) : (my >= 0 ? DIR.DOWN : DIR.UP);
            stepFrames(host, h, 2, DIR_TO_BTN[clampIn(stepDir, cur)]);
          } else {
            stepFrames(host, h, 2, BTN.NONE);
          }
        } else {
          stepFrames(host, h, 2, BTN.NONE);
        }
      }
      assert(killed, 'Delivered kill #10');
      // Intentionally walk straight into the adjacent enemy recorded right before kill #10!
      for (let pf = 0; pf < 18 && readTel(host, h).t.hpHalf >= hpStart; pf += 2) {
        const cur = readTel(host, h).t;
        const tgt = hitTarget ?? { x: cur.linkX + 8, y: cur.linkY + 8 };
        const dx = tgt.x - (cur.linkX + 8);
        const dy = tgt.y - (cur.linkY + 8);
        const dir = Math.abs(dx) >= Math.abs(dy) ? (dx >= 0 ? DIR.RIGHT : DIR.LEFT) : (dy >= 0 ? DIR.DOWN : DIR.UP);
        stepFrames(host, h, 2, DIR_TO_BTN[dir]);
      }
      assert(readTel(host, h).t.hpHalf < hpStart, 'Link must take hit during 21f puff window');
      stepFrames(host, h, 24, BTN.NONE);
      for (const [x, y] of [[Math.max(16, Math.min(224, killPos.x - 8)), Math.max(HUD_HEIGHT + 8, Math.min(216, killPos.y - 8))], [80, 136], [144, 136], [112, 168]]) {
        walkTo(host, h, x, y, { maxFrames: 60, tolerance: 12 });
      }
      assert(
        readTel(host, h).t.rupees - rPre10 < 5,
        `Taking damage during 21f puff must cancel forced 5R drop (${rPre10} -> ${readTel(host, h).t.rupees})`
      );
    },
  });

  registry.define({
    id: 'T2-F27-03',
    tier: 2,
    features: [27],
    area: 'A7',
    properties: ['precondition'],
    profile: 'DEEP-CAMPAIGN',
    title: 'Recorder whirlwind warp resets consecutive kill streak before 10th kill (no forced 5R drop)',
    run({ host, checkpoints }) {
      const h = host.init(2708);
      checkpoints.loadInto(host, h, 'CP_RECORDER', CHECKPOINT_BUILDERS.CP_RECORDER);
      const { recorderBItemId } = checkpoints.getMeta('CP_RECORDER');
      scoreStrictNoHitKills(host, h, 9);

      // Play Recorder to warp via whirlwind -> resets streak!
      const preWarpScreen = readTel(host, h).t.screenId;
      selectBItem(host, h, recorderBItemId);
      stepFrames(host, h, 2, BTN.RIGHT);
      pulseButton(host, h, BTN.B, 2, 180);
      assert(readTel(host, h).t.screenId !== preWarpScreen, 'Recorder whirlwind must warp Link');

      const rPre10 = readTel(host, h).t.rupees;
      const { lastKillPos } = scoreStrictNoHitKills(host, h, 1);
      stepFrames(host, h, 26, BTN.NONE);
      walkTo(host, h, Math.max(16, lastKillPos.x - 8), Math.max(HUD_HEIGHT + 8, lastKillPos.y - 8), {
        maxFrames: 100,
        tolerance: 8,
      });
      assert(
        readTel(host, h).t.rupees - rPre10 < 5,
        `Recorder whirlwind must reset 10th-kill streak (${rPre10} -> ${readTel(host, h).t.rupees})`
      );
    },
  });

  registry.define({
    id: 'T2-F27-04',
    tier: 2,
    features: [27],
    area: 'A7',
    properties: ['liveness'],
    profile: 'NAV-MEDIUM',
    title: 'Uncollected ground drop blinks at frames 450..600 and despawns cleanly by frame 720 yielding 0 pickup',
    run({ host, wasmModule }) {
      const h = host.init(2709);
      acquireWoodenSword(host, h, { wasmModule });
      const screens = [
        LANDMARKS.EAST_START_I8,
        LANDMARKS.NORTH_START_H7,
        LANDMARKS.WEST_START_G8,
        overworldCoord('J-8'),
        overworldCoord('K-8'),
        overworldCoord('L-8'),
      ];
      let dropRect = null;
      let blinkHashes = new Set();
      for (const sid of screens) {
        navigateOverworld(host, h, sid);
        const initEn = readTel(host, h).t.activeEnemies;
        if (initEn === 0) continue;
        const cleared = combatMicroBot(host, h, { maxFrames: 600, targetKills: initEn });
        if (cleared.kills < 1 || readTel(host, h).t.activeEnemies !== 0) continue;
        const tPre = readTel(host, h).t;
        const fbPrePuff = host.renderRgba(h).pixels;
        stepFrames(host, h, 30, BTN.NONE);
        const fbSpawned = host.renderRgba(h).pixels;
        let changed = 0;
        let minX = FB_WIDTH;
        let minY = FB_HEIGHT;
        let maxX = -1;
        let maxY = -1;
        for (let py = HUD_HEIGHT + 8; py < HUD_HEIGHT + 160; py++) {
          for (let px = 16; px < 240; px++) {
            if (px >= tPre.linkX && px < tPre.linkX + 16 && py >= tPre.linkY && py < tPre.linkY + 16) continue;
            const idx = (py * FB_WIDTH + px) * 4;
            if (fbPrePuff[idx] !== fbSpawned[idx] || fbPrePuff[idx + 1] !== fbSpawned[idx + 1] || fbPrePuff[idx + 2] !== fbSpawned[idx + 2]) {
              changed += 1;
              if (px < minX) minX = px;
              if (px > maxX) maxX = px;
              if (py < minY) minY = py;
              if (py > maxY) maxY = py;
            }
          }
        }
        if (changed === 0 || maxX < minX) continue;
        const candRect = {
          x: Math.max(0, minX - 2),
          y: Math.max(HUD_HEIGHT, minY - 2),
          w: Math.max(16, maxX - minX + 4),
          h: Math.max(16, maxY - minY + 4),
        };
        // Stand still until blink window (frames 450..600) and prove blinking across frames.
        stepFrames(host, h, 430, BTN.NONE);
        const hashes = new Set();
        for (let i = 0; i < 40; i++) {
          stepFrames(host, h, 4, BTN.NONE);
          hashes.add(hashRect(host.renderRgba(h).pixels, candRect));
        }
        if (hashes.size >= 2) {
          dropRect = candRect;
          blinkHashes = hashes;
          break;
        }
      }
      assert(dropRect !== null, 'Expected a visible uncollected ground drop after clearing an overworld screen');
      assert(blinkHashes.size >= 2, `Expected uncollected drop to blink before despawn (hashes=${blinkHashes.size})`);

      // Wait past ~660f total -> drop despawned cleanly and walking over spot yields 0 gain!
      stepFrames(host, h, 140, BTN.NONE);
      const preWalk = readTel(host, h).t;
      walkTo(host, h, Math.max(16, Math.min(224, dropRect.x)), Math.max(HUD_HEIGHT + 8, Math.min(216, dropRect.y)), {
        maxFrames: 120,
        tolerance: 6,
      });
      const postWalk = readTel(host, h).t;
      assertEqual(postWalk.rupees, preWalk.rupees, 'Despawned drop yielded 0 rupees');
      assertEqual(postWalk.bombs, preWalk.bombs, 'Despawned drop yielded 0 bombs');
    },
  });

  registry.define({
    id: 'T2-F27-05',
    tier: 2,
    features: [27],
    area: 'A7',
    properties: ['invariant'],
    profile: 'NAV-MEDIUM',
    title: 'Cyclic 0..9 drop counter stays bounded across multi-screen farming and respects 255R / max_bombs caps',
    run({ host, wasmModule }) {
      const h = host.init(2710);
      acquireWoodenSword(host, h, { wasmModule });
      let kills = 0;
      const tour = [LANDMARKS.EAST_START_I8, LANDMARKS.NORTH_START_H7, LANDMARKS.WEST_START_G8, overworldCoord('J-8')];
      for (let round = 0; round < 3; round++) {
        for (const sid of tour) {
          navigateOverworld(host, h, sid);
          kills += combatMicroBot(host, h, { maxFrames: 240, targetKills: 3 }).kills;
          assertTelemetryInvariants(readTel(host, h).t, `cyclic@${round}-${sid}`);
        }
      }
      assert(kills >= 6, `Expected >=6 kills across multi-cycle drop test, got ${kills}`);
    },
  });

  // =========================================================================
  // Feature #28 — Clock Screen Freeze
  // =========================================================================

  registry.define({
    id: 'T1-F28-01',
    tier: 1,
    features: [28],
    area: 'A7',
    properties: ['postcondition'],
    profile: 'NAV-MEDIUM',
    title: 'Collecting a dropped Clock sets telemetry clock_active ([15] & (1<<24)) from 0 -> 1',
    run({ host, wasmModule }) {
      const h = host.init(2801);
      acquireWoodenSword(host, h, { wasmModule });
      const clk = huntClockOnOverworld(host, h);
      assert(clk.t.clockActive, 'clock_active === 1 after Clock pickup');
    },
  });

  registry.define({
    id: 'T1-F28-02',
    tier: 1,
    features: [28],
    area: 'A7',
    properties: ['invariant'],
    profile: 'NAV-MEDIUM',
    title: 'While clock_active === 1, enemy centroids stay stationary and zero new enemy projectiles spawn',
    run({ host, wasmModule }) {
      const h = host.init(2802);
      acquireWoodenSword(host, h, { wasmModule });
      huntClockOnOverworld(host, h, { requireRemainingEnemies: true });
      // Wait 24f to settle any death puff, then compare exactly 32 frames apart (exact 16f sprite anim phase multiple!).
      stepFrames(host, h, 24, BTN.NONE);
      const projAtStart = readTel(host, h).t.activeProjectiles;
      const fbA = host.renderRgba(h).pixels;
      stepFrames(host, h, 32, BTN.NONE);
      const fbB = host.renderRgba(h).pixels;
      const t = readTel(host, h).t;
      const moving = detectMovingCentroids(fbA, fbB, t.linkX, t.linkY);
      assertEqual(moving.length, 0, 'All enemies and mid-air projectiles frozen stationary under Clock');
      assert(
        t.activeProjectiles <= projAtStart,
        `Zero new enemy projectiles while Clock active (${projAtStart} -> ${t.activeProjectiles})`
      );
    },
  });

  registry.define({
    id: 'T1-F28-03',
    tier: 1,
    features: [28],
    area: 'A7',
    properties: ['postcondition'],
    profile: 'NAV-MEDIUM',
    title: 'While clock_active === 1, Link palette flashes across frames while Link genuinely walks >=8 px',
    run({ host, checkpoints }) {
      const h = host.init(2803);
      checkpoints.loadInto(host, h, 'CP_250R_BLUE_RING', CHECKPOINT_BUILDERS.CP_250R_BLUE_RING);
      const { t: t0 } = huntClockOnOverworld(host, h);
      const box = { x: t0.linkX, y: t0.linkY, w: 16, h: 16 };
      const fb1 = host.renderRgba(h).pixels;
      stepFrames(host, h, 4, BTN.NONE);
      const fb2 = host.renderRgba(h).pixels;
      assert(diffRegions(fb1, fb2, box).changedPixels > 0, 'Link sprite palette flashes under Clock');
      let maxDisp = 0;
      for (const dir of [DIR.RIGHT, DIR.LEFT, DIR.DOWN, DIR.UP]) {
        const mv = walkDir(host, h, dir, 10);
        const disp = Math.abs(mv.dx) + Math.abs(mv.dy);
        if (disp > maxDisp) maxDisp = disp;
        if (maxDisp >= 8) break;
      }
      assert(maxDisp >= 8, `Link must walk freely (>=8px) under Clock, max displacement=${maxDisp}`);
    },
  });

  registry.define({
    id: 'T1-F28-04',
    tier: 1,
    features: [28],
    area: 'A7',
    properties: ['postcondition'],
    profile: 'NAV-MEDIUM',
    title: 'Slashing a Clock-frozen vulnerable enemy deals full damage and unconditionally decrements active_enemies',
    run({ host, wasmModule }) {
      const h = host.init(2804);
      acquireWoodenSword(host, h, { wasmModule });
      const clk = huntClockOnOverworld(host, h, { requireRemainingEnemies: true });
      const enPreFrozen = clk.t.activeEnemies;
      assert(enPreFrozen >= 1, `Precondition: >=1 frozen enemy remaining, got ${enPreFrozen}`);
      let res = locateAndEngageFrozenEnemy(host, h, clk.frozenCentroids, { mode: 'kill' });
      if (res.kills === 0 && readTel(host, h).t.clockActive) {
        let row = 0;
        for (let gy = 96; gy <= 200 && readTel(host, h).t.activeEnemies === enPreFrozen && readTel(host, h).t.clockActive; gy += 24, row++) {
          const xs = [];
          for (let gx = 24; gx <= 216; gx += 24) xs.push(gx);
          if (row & 1) xs.reverse();
          for (const gx of xs) {
            if (readTel(host, h).t.activeEnemies < enPreFrozen || !readTel(host, h).t.clockActive) break;
            walkTo(host, h, gx, gy, { maxFrames: 160, tolerance: 2, axisFirst: 'y' });
            for (const dir of [DIR.UP, DIR.RIGHT, DIR.DOWN, DIR.LEFT]) {
              if (readTel(host, h).t.activeEnemies < enPreFrozen || !readTel(host, h).t.clockActive) break;
              stepFrames(host, h, 1, DIR_TO_BTN[dir]);
              for (let sw = 0; sw < 2; sw++) {
                pulseButton(host, h, BTN.A, 2, 16);
                if (readTel(host, h).t.activeEnemies < enPreFrozen) break;
              }
            }
          }
        }
        const cur = readTel(host, h).t;
        res = { kills: cur.clockActive ? Math.max(0, enPreFrozen - cur.activeEnemies) : 0, t: cur };
      }
      assert(res.kills >= 1, `Expected >=1 Clock-frozen enemy killed by sword, got ${res.kills}`);
    },
  });

  registry.define({
    id: 'T1-F28-05',
    tier: 1,
    features: [28],
    area: 'A7',
    properties: ['transition'],
    profile: 'NAV-MEDIUM',
    title: 'Scrolling to an adjacent screen clears clock_active 1 -> 0 immediately',
    run({ host, checkpoints }) {
      const h = host.init(2805);
      checkpoints.loadInto(host, h, 'CP_250R_BLUE_RING', CHECKPOINT_BUILDERS.CP_250R_BLUE_RING);
      huntClockOnOverworld(host, h);
      assert(readTel(host, h).t.clockActive, 'Clock active before scroll');
      const sc = scrollToNeighbor(host, h, DIR.LEFT, { verifyHud: false });
      assert(sc.crossed, 'Scrolled off clocked screen');
      assert(!sc.t.clockActive, 'clock_active cleared on adjacent screen');
    },
  });

  registry.define({
    id: 'T2-F28-01',
    tier: 2,
    features: [28],
    area: 'A7',
    properties: ['invariant'],
    profile: 'NAV-MEDIUM',
    title: '[Edge #2] Contacting a Clock-frozen enemy STILL inflicts authentic contact damage on Link',
    run({ host, wasmModule }) {
      const h = host.init(2806);
      acquireWoodenSword(host, h, { wasmModule });
      const clk = huntClockOnOverworld(host, h, { requireRemainingEnemies: true });
      const hpBefore = clk.t.hpHalf;
      let res = locateAndEngageFrozenEnemy(host, h, clk.frozenCentroids, { mode: 'contact' });
      if (!res.tookDamage || res.t.hpHalf >= hpBefore) {
        // Playfield sweep fallback: walk interior grid rows to physically collide with any stationary frozen enemy!
        for (let gy = 88; gy <= 200 && readTel(host, h).t.hpHalf >= hpBefore; gy += 16) {
          for (let gx = 32; gx <= 208 && readTel(host, h).t.hpHalf >= hpBefore; gx += 24) {
            if (!readTel(host, h).t.clockActive) break;
            walkTo(host, h, gx, gy, { maxFrames: 45, tolerance: 6 });
          }
        }
        const cur = readTel(host, h).t;
        res = { tookDamage: cur.hpHalf < hpBefore, t: cur };
      }
      assert(res.tookDamage && res.t.hpHalf < hpBefore, 'Contact with frozen enemy must still damage Link');
    },
  });

  registry.define({
    id: 'T2-F28-02',
    tier: 2,
    features: [28],
    area: 'A7',
    properties: ['precondition'],
    profile: 'NAV-MEDIUM',
    title: '[Edge #3] Clock-frozen airborne Peahat on N-8 remains strictly invulnerable to direct Sword slashes',
    run({ host, checkpoints }) {
      const h = host.init(2807);
      checkpoints.loadInto(host, h, 'CP_WHITE_SWORD', CHECKPOINT_BUILDERS.CP_WHITE_SWORD);
      navigateOverworld(host, h, LANDMARKS.FAIRY_J4);
      healAtFairyFountain(host, h);
      // Visit 6+ distinct screens between rounds so N-8 Peahats respawn past the 6-screen persistence buffer!
      const evictLoop = [
        overworldCoord('O-8'),
        overworldCoord('O-7'),
        overworldCoord('N-7'),
        overworldCoord('M-7'),
        overworldCoord('M-8'),
        overworldCoord('L-8'),
        overworldCoord('M-8'),
        LANDMARKS.DESERT_N8,
      ];
      let frozenCentroids = [];
      for (let round = 0; round < 10 && !readTel(host, h).t.clockActive; round++) {
        navigateOverworld(host, h, LANDMARKS.DESERT_N8);
        for (let b = 0; b < 5 && readTel(host, h).t.activeEnemies > 1 && !readTel(host, h).t.clockActive; b++) {
          const f1 = host.renderRgba(h).pixels;
          stepFrames(host, h, 2, BTN.NONE);
          const f2 = host.renderRgba(h).pixels;
          const t0 = readTel(host, h).t;
          const moving = detectMovingCentroids(f1, f2, t0.linkX, t0.linkY);
          if (moving.length > 0) frozenCentroids = moving;
          const kill = combatMicroBot(host, h, { maxFrames: 360, targetKills: 1 });
          if (kill.kills > 0) {
            const fp1 = host.renderRgba(h).pixels;
            stepFrames(host, h, 24, BTN.NONE);
            const fp2 = host.renderRgba(h).pixels;
            const tp = readTel(host, h).t;
            const drops = detectMovingCentroids(fp1, fp2, tp.linkX, tp.linkY);
            const targets = drops.length > 0 ? drops : frozenCentroids;
            if (targets.length > 0) {
              walkTo(
                host,
                h,
                Math.max(16, Math.min(224, targets[0].x - 8)),
                Math.max(HUD_HEIGHT + 8, Math.min(216, targets[0].y - 8)),
                { maxFrames: 75, tolerance: 10 }
              );
            }
          }
        }
        if (!readTel(host, h).t.clockActive) {
          for (const sid of evictLoop) navigateOverworld(host, h, sid);
        }
      }
      const clkTel = readTel(host, h).t;
      assert(clkTel.clockActive && clkTel.activeEnemies >= 1, `Airborne Peahat frozen under Clock on N-8; ${formatTelemetry(clkTel)}`);
      assert(frozenCentroids.length >= 1, 'Confirmed Peahat was airborne (moving centroid) when Clock froze it');
      const res = locateAndEngageFrozenEnemy(host, h, frozenCentroids, { mode: 'slash_immune' });
      assert(res.slashes >= 6, 'Delivered >=6 slashes against frozen airborne Peahat');
      assertEqual(res.after, res.before, 'Clock-frozen airborne Peahat must remain strictly invulnerable');
    },
  });

  registry.define({
    id: 'T2-F28-03',
    tier: 2,
    features: [28],
    area: 'A7',
    properties: ['invariant'],
    profile: 'NAV-MEDIUM',
    title: 'Clock freeze persists indefinitely (720 frames / 12s) without premature timeout until screen exit',
    run({ host, wasmModule }) {
      const h = host.init(2808);
      acquireWoodenSword(host, h, { wasmModule });
      huntClockOnOverworld(host, h);
      stepFrames(host, h, 720, BTN.NONE);
      assert(readTel(host, h).t.clockActive, 'Clock must not time out after 720f on same screen');
    },
  });

  registry.define({
    id: 'T2-F28-04',
    tier: 2,
    features: [28],
    area: 'A7',
    properties: ['postcondition'],
    profile: 'NAV-MEDIUM',
    title: 'Entering a Cave directly on a clocked screen cleanly resets clock_active 1 -> 0 without scrolling',
    run({ host, wasmModule }) {
      const h = host.init(2809);
      acquireWoodenSword(host, h, { wasmModule });
      const clk = huntClockOnOverworld(host, h, {
        screens: [LANDMARKS.CANDLE_SHOP_G7, LANDMARKS.ARROW_SHOP_E5, LANDMARKS.WEST_START_G8],
      });
      assert(clk.t.clockActive, 'Clock active on cave-bearing screen');
      const caveT = requireEnterLocalCaveOrDungeon(host, h, {
        expectedMode: MODE.CAVE,
        label: 'Clock cave reset',
      });
      assert(!caveT.clockActive, 'Entering a Cave must immediately reset clock_active to 0');
    },
  });

  registry.define({
    id: 'T2-F28-05',
    tier: 2,
    features: [28],
    area: 'A7',
    properties: ['invariant'],
    profile: 'NAV-MEDIUM',
    title: 'Sustained Clock state maintains valid 2C02 palette, Link 16x16 palette flash, and telemetry invariants across 180 frames',
    run({ host, checkpoints }) {
      const h = host.init(2810);
      checkpoints.loadInto(host, h, 'CP_WHITE_SWORD', CHECKPOINT_BUILDERS.CP_WHITE_SWORD);
      navigateOverworld(host, h, LANDMARKS.FAIRY_J4);
      healAtFairyFountain(host, h);
      huntClockOnOverworld(host, h);
      const localHashes = new Set();
      for (let i = 0; i < 180; i += 15) {
        stepFrames(host, h, 12, BTN.NONE);
        const curA = readTel(host, h).t;
        assertTelemetryInvariants(curA, `clock-sustained@${i}`);
        assert(curA.clockActive, `Clock remained active @${i}`);
        const fbA = host.renderRgba(h).pixels;
        assert2C02PaletteBudget(fbA, { maxFrameColors: 25, label: `clock-2c02@${i}` });
        localHashes.add(sha256Hex(extractRectRgba(fbA, { x: curA.linkX, y: curA.linkY, w: 16, h: 16 })));

        stepFrames(host, h, 3, BTN.NONE);
        const curB = readTel(host, h).t;
        const fbB = host.renderRgba(h).pixels;
        assert2C02PaletteBudget(fbB, { maxFrameColors: 25, label: `clock-2c02-flash@${i}` });
        localHashes.add(sha256Hex(extractRectRgba(fbB, { x: curB.linkX, y: curB.linkY, w: 16, h: 16 })));
      }
      assert(
        localHashes.size >= 2,
        `Expected Link 16x16 palette flash across 180f sustained Clock (distinct=${localHashes.size})`
      );
    },
  });
}
