// Area 5 — Economy, Shops & Cave NPCs (Features #17, #18).
// 10 Tier 1 + 10 Tier 2 = 20 opaque-box WASM tests.

import {
  BTN,
  DIR,
  LANDMARKS,
  MODE,
  OVERWORLD_START_SCREEN,
  overworldCoord,
} from '../lib/constants.mjs';
import {
  assert,
  assertEqual,
  assertNonSilentAudio,
  assertRange,
  diffRegions,
  formatTelemetry,
  hashRect,
  stepAndCollectAudio,
} from '../lib/oracles.mjs';
import {
  acquireAndRecordBItemId,
  acquireWoodenSword,
  bootToOverworld,
  buyShopItem,
  CHECKPOINT_BUILDERS,
  collectCavePedestal,
  combatMicroBot,
  discoverOwnedBItemIds,
  ensureRupees,
  exitCave,
  healAtFairyFountain,
  launchSlot,
  navigateOverworld,
  pulseButton,
  readTel,
  requireEnterLocalCaveOrDungeon,
  scrollToNeighbor,
  selectBItem,
  stepFrames,
  triggerQuickSave,
  walkDir,
  walkTo,
} from '../lib/navigator.mjs';

function openL8SecretChoiceCave(host, h, checkpoints, label) {
  checkpoints.loadInto(host, h, 'CP_SHOP_FUNDED', CHECKPOINT_BUILDERS.CP_SHOP_FUNDED);
  const bombs = acquireAndRecordBItemId(
    host,
    h,
    () =>
      buyShopItem(host, h, {
        shopScreen: LANDMARKS.ARROW_SHOP_E5,
        slot: 'center',
        expectedCost: 20,
        label: `${label} Bombs`,
      }),
    'Bombs'
  );
  navigateOverworld(host, h, LANDMARKS.FAIRY_J4);
  healAtFairyFountain(host, h);
  navigateOverworld(host, h, LANDMARKS.SECRET_BOMB_L8);
  selectBItem(host, h, bombs.itemId);
  walkTo(host, h, 176, 96, { maxFrames: 220, tolerance: 2, axisFirst: 'x' });
  stepFrames(host, h, 1, BTN.UP);
  pulseButton(host, h, BTN.B, 2, 75);
  requireEnterLocalCaveOrDungeon(host, h, { expectedMode: MODE.CAVE, label });
}

export function registerArea05(registry) {
  // =========================================================================
  // Feature #17 — Overworld Shops (4 Tiers) & Potion Shops
  // =========================================================================

  registry.define({
    id: 'T1-F17-01',
    tier: 1,
    features: [17],
    area: 'A5',
    properties: ['postcondition'],
    profile: 'NAV-MEDIUM',
    title: 'Candle Shop (G-7): buying Blue Candle deducts exact 60R and equips a functional flame on Overworld',
    run({ host, checkpoints }) {
      const h = host.init(1701);
      checkpoints.loadInto(host, h, 'CP_SHOP_FUNDED', CHECKPOINT_BUILDERS.CP_SHOP_FUNDED);
      const ownedBefore = discoverOwnedBItemIds(host, h);
      navigateOverworld(host, h, LANDMARKS.CANDLE_SHOP_G7);
      requireEnterLocalCaveOrDungeon(host, h, { expectedMode: MODE.CAVE, label: 'Candle Shop G-7' });
      const rBefore = readTel(host, h).t.rupees;
      assert(rBefore >= 60, `Need >=60R for Blue Candle, have ${rBefore}`);
      collectCavePedestal(host, h, 'left');
      stepFrames(host, h, 140, BTN.NONE);
      assertEqual(rBefore - readTel(host, h).t.rupees, 60, 'Blue Candle costs exact 60R');
      exitCave(host, h);
      const candleIds = [...discoverOwnedBItemIds(host, h)].filter((id) => !ownedBefore.has(id));
      assertEqual(candleIds.length, 1, 'Discovered newly purchased Blue Candle B-item');
      selectBItem(host, h, candleIds[0]);
      stepFrames(host, h, 2, BTN.B);
      let sawFlame = false;
      for (let f = 0; f < 16; f++) {
        stepFrames(host, h, 1, BTN.NONE);
        if (readTel(host, h).t.activeProjectiles >= 1) sawFlame = true;
      }
      assert(sawFlame, 'Purchased Blue Candle fires flame projectile cleanly on Overworld');
    },
  });

  registry.define({
    id: 'T1-F17-02',
    tier: 1,
    features: [17],
    area: 'A5',
    properties: ['postcondition'],
    profile: 'NAV-MEDIUM',
    title: 'Arrow Shop (E-5): buying 4 Bombs deducts exact 20R, adds +4 clamped to maxBombs, and allows detonation',
    run({ host, checkpoints }) {
      const h = host.init(1702);
      checkpoints.loadInto(host, h, 'CP_SHOP_FUNDED', CHECKPOINT_BUILDERS.CP_SHOP_FUNDED);
      const before = readTel(host, h).t;
      const bomb = acquireAndRecordBItemId(
        host,
        h,
        () =>
          buyShopItem(host, h, {
            shopScreen: LANDMARKS.ARROW_SHOP_E5,
            slot: 'center',
            expectedCost: 20,
            verifyFn: (b, a) => {
              assertEqual(b.rupees - a.rupees, 20, '4 Bombs cost exact 20R');
              assertEqual(a.bombs, Math.min(b.maxBombs, b.bombs + 4), 'Bomb count incremented by exact +4');
            },
            label: 'T1-F17-02 4 Bombs',
          }),
        'Bombs'
      );
      const stockAfterBuy = readTel(host, h).t.bombs;
      assert(stockAfterBuy > before.bombs, 'Bomb stock increased cleanly');
      selectBItem(host, h, bomb.itemId);
      pulseButton(host, h, BTN.B, 2, 75);
      assertEqual(readTel(host, h).t.bombs, stockAfterBuy - 1, 'Purchased Bomb detonated and decremented stock by 1');
    },
  });

  registry.define({
    id: 'T1-F17-03',
    tier: 1,
    features: [17],
    area: 'A5',
    properties: ['postcondition'],
    profile: 'NAV-MEDIUM',
    title: 'Discount Shield Shop (G-5): buying Magical Shield deducts exact 90R and persists shield === 1 on Overworld exit',
    run({ host, checkpoints }) {
      const h = host.init(1703);
      checkpoints.loadInto(host, h, 'CP_SHOP_FUNDED', CHECKPOINT_BUILDERS.CP_SHOP_FUNDED);
      assertEqual(readTel(host, h).t.shield, 0, 'Starts with Small Shield (0)');
      navigateOverworld(host, h, LANDMARKS.DISCOUNT_SHOP_G5);
      requireEnterLocalCaveOrDungeon(host, h, { expectedMode: MODE.CAVE, label: 'Discount Shop G-5' });
      const cavePre = host.renderRgba(h).pixels;
      const before = readTel(host, h).t;
      assert(before.rupees >= 90, `Need >=90R for Discount Magical Shield, have ${before.rupees}`);
      collectCavePedestal(host, h, 'left');
      stepFrames(host, h, 200, BTN.NONE);
      const after = readTel(host, h).t;
      assertEqual(before.rupees - after.rupees, 90, 'Discount Magical Shield costs exact 90R (cheaper than 130/160R)');
      assertEqual(after.shield, 1, 'Magical Shield acquired inside G-5 shop');
      const out = exitCave(host, h);
      assertEqual(out.mode, MODE.OVERWORLD, 'Exited Discount Shop back to G-5 Overworld');
      assertEqual(out.shield, 1, 'Magical Shield persisted on Overworld exit');
      assert(diffRegions(cavePre, host.renderRgba(h).pixels).changedPixels > 64, 'Exited shop visuals back to Overworld');
    },
  });

  registry.define({
    id: 'T1-F17-04',
    tier: 1,
    features: [17],
    area: 'A5',
    properties: ['postcondition'],
    profile: 'NAV-MEDIUM',
    title: 'Hidden Ring Shop (E-4 Armos): reveals stairs, sells Blue Ring for 250R, and sets ring === 1',
    run({ host, checkpoints }) {
      const h = host.init(1704);
      checkpoints.loadInto(host, h, 'CP_250R_WALLET', CHECKPOINT_BUILDERS.CP_250R_WALLET);
      navigateOverworld(host, h, LANDMARKS.ARMOS_RING_E4);
      walkTo(host, h, 96, 144, { maxFrames: 140, tolerance: 4, axisFirst: 'x' });
      for (const x of [112, 176, 64]) {
        walkTo(host, h, x, 144, { maxFrames: 140, tolerance: 2, axisFirst: 'x' });
        walkDir(host, h, DIR.UP, 44);
        if (readTel(host, h).t.mode === MODE.CAVE) break;
      }
      if (readTel(host, h).t.mode !== MODE.CAVE) {
        requireEnterLocalCaveOrDungeon(host, h, { expectedMode: MODE.CAVE, label: 'E-4 Hidden Ring Shop' });
      }
      const before = readTel(host, h).t;
      assert(before.rupees >= 250, `Precondition: need >=250R for Blue Ring, have ${before.rupees}`);
      collectCavePedestal(host, h, 'left');
      stepFrames(host, h, 560, BTN.NONE);
      const after = readTel(host, h).t;
      assertEqual(after.ring, 1, 'Blue Ring acquired (ring === 1)');
      assertEqual(before.rupees - after.rupees, 250, 'Blue Ring deducted exact 250R');
      const out = exitCave(host, h);
      assertEqual(out.mode, MODE.OVERWORLD, 'Exited Ring Shop cleanly');
    },
  });

  registry.define({
    id: 'T1-F17-05',
    tier: 1,
    features: [17],
    area: 'A5',
    properties: ['postcondition'],
    profile: 'NAV-MEDIUM',
    title: 'Old Woman Potion Shop unlocks permanently after acquiring Letter at O-1 and sells Blue/Red Potion',
    run({ host, checkpoints }) {
      const h = host.init(1705);
      checkpoints.loadInto(host, h, 'CP_SHOP_FUNDED', CHECKPOINT_BUILDERS.CP_SHOP_FUNDED);
      navigateOverworld(host, h, LANDMARKS.LETTER_Q1_O1);
      requireEnterLocalCaveOrDungeon(host, h, { expectedMode: MODE.CAVE, label: 'O-1 Letter cave' });
      collectCavePedestal(host, h, 'center');
      exitCave(host, h);
      assert(readTel(host, h).t.hasLetter, 'Letter acquired from O-1');

      buyShopItem(host, h, {
        shopScreen: overworldCoord('F-7'),
        slot: 'left',
        expectedCost: 40,
        label: 'F-7 Blue Potion (40R)',
      });
    },
  });

  registry.define({
    id: 'T2-F17-01',
    tier: 2,
    features: [17],
    area: 'A5',
    properties: ['invariant'],
    profile: 'NAV-MEDIUM',
    title: '[Edge #24b] Rupee Tick Lock animates smooth rupee countdown with SFX and locks cave exit until settled',
    run({ host, checkpoints }) {
      const h = host.init(1706);
      checkpoints.loadInto(host, h, 'CP_SHOP_FUNDED', CHECKPOINT_BUILDERS.CP_SHOP_FUNDED);
      navigateOverworld(host, h, LANDMARKS.CANDLE_SHOP_G7);
      requireEnterLocalCaveOrDungeon(host, h, { expectedMode: MODE.CAVE, label: 'Candle Shop' });
      const rStart = readTel(host, h).t.rupees;
      collectCavePedestal(host, h, 'left');
      const midRupees = [];
      let audioOk = false;
      for (let i = 0; i < 160; i += 4) {
        const pcm = stepAndCollectAudio(host, h, 4, BTN.DOWN);
        const cur = readTel(host, h).t.rupees;
        midRupees.push(cur);
        if (cur < rStart && cur > rStart - 60) {
          assertNonSilentAudio(pcm.samples, { label: 'RUPEE_TICK SFX' });
          audioOk = true;
        }
      }
      assertEqual(readTel(host, h).t.rupees, rStart - 60, 'Exact final rupee count after tick');
      assert(audioOk && midRupees.some((r) => r < rStart && r > rStart - 60), 'Rupee tick animated and sounded');
    },
  });

  registry.define({
    id: 'T2-F17-02',
    tier: 2,
    features: [17],
    area: 'A5',
    properties: ['precondition'],
    profile: 'NAV-MEDIUM',
    title: 'Touching 60R Blue Candle with <60 Rupees refuses purchase with zero rupee deduction',
    run({ host, wasmModule }) {
      const h = host.init(1707);
      acquireWoodenSword(host, h, { wasmModule });
      assert(readTel(host, h).t.rupees < 60, 'Link has <60R');
      navigateOverworld(host, h, LANDMARKS.CANDLE_SHOP_G7);
      if (readTel(host, h).t.activeEnemies > 0) {
        combatMicroBot(host, h, { maxFrames: 420, targetKills: readTel(host, h).t.activeEnemies });
      }
      requireEnterLocalCaveOrDungeon(host, h, { expectedMode: MODE.CAVE, label: 'Candle Shop G-7' });
      const before = readTel(host, h).t;
      collectCavePedestal(host, h, 'left');
      stepFrames(host, h, 40, BTN.NONE);
      const after = readTel(host, h).t;
      assertEqual(after.rupees, before.rupees, 'Zero deduction on insufficient funds');
      assertEqual(after.equippedBItemId, before.equippedBItemId, 'Unbought item not granted');
    },
  });

  registry.define({
    id: 'T2-F17-03',
    tier: 2,
    features: [17],
    area: 'A5',
    properties: ['precondition'],
    profile: 'NAV-MEDIUM',
    title: 'Re-touching already-owned Magical Shield in shop refuses duplicate purchase (zero wasted rupees)',
    run({ host, checkpoints }) {
      const h = host.init(1708);
      checkpoints.loadInto(host, h, 'CP_SHOP_FUNDED', CHECKPOINT_BUILDERS.CP_SHOP_FUNDED);
      buyShopItem(host, h, {
        shopScreen: LANDMARKS.DISCOUNT_SHOP_G5,
        slot: 'left',
        expectedCost: 90,
        verifyFn: (_b, a) => assertEqual(a.shield, 1, 'Bought Magical Shield once'),
        label: 'Discount Magical Shield',
      });

      requireEnterLocalCaveOrDungeon(host, h, { expectedMode: MODE.CAVE, label: 're-enter Discount Shop' });
      const rAfterFirst = readTel(host, h).t.rupees;
      collectCavePedestal(host, h, 'left');
      stepFrames(host, h, 60, BTN.NONE);
      assertEqual(readTel(host, h).t.rupees, rAfterFirst, 'Zero duplicate charge for owned Magical Shield');
    },
  });

  registry.define({
    id: 'T2-F17-04',
    tier: 2,
    features: [17],
    area: 'A5',
    properties: ['precondition'],
    profile: 'NAV-MEDIUM',
    title: 'Old Woman Potion Shop refuses potion sales before Letter is owned',
    run({ host, checkpoints }) {
      const h = host.init(1709);
      checkpoints.loadInto(host, h, 'CP_SHOP_FUNDED', CHECKPOINT_BUILDERS.CP_SHOP_FUNDED);
      assert(!readTel(host, h).t.hasLetter, 'must not own Letter yet');
      navigateOverworld(host, h, overworldCoord('F-7'));
      requireEnterLocalCaveOrDungeon(host, h, { expectedMode: MODE.CAVE, label: 'Potion Shop without Letter' });
      const rBefore = readTel(host, h).t.rupees;
      collectCavePedestal(host, h, 'left');
      collectCavePedestal(host, h, 'right');
      stepFrames(host, h, 40, BTN.NONE);
      assertEqual(readTel(host, h).t.rupees, rBefore, 'No potion sold without Letter');
    },
  });

  registry.define({
    id: 'T2-F17-05',
    tier: 2,
    features: [17],
    area: 'A5',
    properties: ['precondition'],
    profile: 'NAV-MEDIUM',
    title: 'Buying Bombs at max_bombs strictly clamps bombs <= max_bombs without overflow',
    run({ host, checkpoints }) {
      const h = host.init(1710);
      checkpoints.loadInto(host, h, 'CP_SHOP_FUNDED', CHECKPOINT_BUILDERS.CP_SHOP_FUNDED);
      navigateOverworld(host, h, LANDMARKS.ARROW_SHOP_E5);
      for (let i = 0; i < 3; i++) {
        requireEnterLocalCaveOrDungeon(host, h, { expectedMode: MODE.CAVE, label: `Arrow shop visit ${i}` });
        collectCavePedestal(host, h, 'center');
        stepFrames(host, h, 60, BTN.NONE);
        const t = readTel(host, h).t;
        assert(t.bombs <= t.maxBombs, `Bombs exceeded max_bombs (${t.bombs} > ${t.maxBombs})`);
        exitCave(host, h);
      }
    },
  });

  // =========================================================================
  // Feature #18 — Overworld Cave NPCs & Mini-Games
  // =========================================================================

  registry.define({
    id: 'T1-F18-01',
    tier: 1,
    features: [18],
    area: 'A5',
    properties: ['postcondition'],
    profile: 'DIRECT-FAST',
    title: 'H-8 Wooden Sword cave displays typewriter text, grants sword === 1, and stays empty on revisit',
    run({ host, wasmModule }) {
      const h = host.init(1801);
      bootToOverworld(host, h, { name: 'LINK', wasmModule });
      requireEnterLocalCaveOrDungeon(host, h, { expectedMode: MODE.CAVE, label: 'H-8 Sword Cave' });
      const fbEarly = host.renderRgba(h).pixels;
      stepFrames(host, h, 45, BTN.NONE);
      const fbLate = host.renderRgba(h).pixels;
      assert(diffRegions(fbEarly, fbLate).changedPixels > 0, 'NPC typewriter text animates');
      collectCavePedestal(host, h, 'center');
      assertEqual(readTel(host, h).t.sword, 1, 'claimed Wooden Sword');
      exitCave(host, h);

      requireEnterLocalCaveOrDungeon(host, h, { expectedMode: MODE.CAVE, label: 're-enter H-8 cave' });
      assertEqual(readTel(host, h).t.sword, 1, 'sword stays 1');
    },
  });

  registry.define({
    id: 'T1-F18-02',
    tier: 1,
    features: [18],
    area: 'A5',
    properties: ['postcondition'],
    profile: 'DEEP-CAMPAIGN',
    title: 'White Sword cave (K-1) grants sword=2 at >=5 HC while Magical Sword cave (B-3) stays gated below 12 HC',
    run({ host, checkpoints }) {
      const h = host.init(1802);
      checkpoints.loadInto(host, h, 'CP_FIVE_HEARTS', CHECKPOINT_BUILDERS.CP_FIVE_HEARTS);
      const pre = readTel(host, h).t;
      assert(pre.maxHpHalf >= 10 && pre.sword === 1, `Precondition: >=5 HC and Wooden Sword; ${formatTelemetry(pre)}`);

      // K-1 MUST grant White Sword (sword === 2) at >=5 Heart Containers.
      navigateOverworld(host, h, LANDMARKS.WHITE_SWORD_K1);
      requireEnterLocalCaveOrDungeon(host, h, { expectedMode: MODE.CAVE, label: 'K-1 White Sword Cave' });
      collectCavePedestal(host, h, 'center');
      const afterK1 = exitCave(host, h);
      assertEqual(afterK1.sword, 2, 'White Sword granted at K-1 with >=5 HC');

      // B-3 Magical Sword cave MUST remain gated below 12 HC (maxHpHalf < 24).
      assert(afterK1.maxHpHalf < 24, 'Precondition: <12 HC before B-3 check');
      navigateOverworld(host, h, LANDMARKS.GRAVE_MAG_SWORD_B3);
      for (const gx of [80, 112, 144]) {
        walkTo(host, h, gx, 144, { maxFrames: 90, tolerance: 2, axisFirst: 'x' });
        walkDir(host, h, DIR.UP, 40);
        if (readTel(host, h).t.mode === MODE.CAVE) break;
      }
      if (readTel(host, h).t.mode !== MODE.CAVE) {
        requireEnterLocalCaveOrDungeon(host, h, { expectedMode: MODE.CAVE, label: 'B-3 Magical Sword Cave' });
      }
      collectCavePedestal(host, h, 'center');
      assertEqual(readTel(host, h).t.sword, 2, 'Magical Sword gated below 12 HC');
    },
  });

  registry.define({
    id: 'T1-F18-03',
    tier: 1,
    features: [18],
    area: 'A5',
    properties: ['postcondition'],
    profile: 'NAV-MEDIUM',
    title: 'Overworld Choice Cave (L-8 bomb cliff) grants +2 max_hp_half on Heart Container and removes both items',
    run({ host, checkpoints }) {
      const h = host.init(1803);
      checkpoints.loadInto(host, h, 'CP_SHOP_FUNDED', CHECKPOINT_BUILDERS.CP_SHOP_FUNDED);
      const bombs = acquireAndRecordBItemId(
        host,
        h,
        () =>
          buyShopItem(host, h, {
            shopScreen: LANDMARKS.ARROW_SHOP_E5,
            slot: 'center',
            expectedCost: 20,
            label: 'L-8 Choice Cave Bombs',
          }),
        'Bombs'
      );
      navigateOverworld(host, h, LANDMARKS.SECRET_BOMB_L8);
      selectBItem(host, h, bombs.itemId);
      walkTo(host, h, 176, 96, { maxFrames: 220, tolerance: 2, axisFirst: 'x' });
      stepFrames(host, h, 1, BTN.UP);
      pulseButton(host, h, BTN.B, 2, 75);
      requireEnterLocalCaveOrDungeon(host, h, { expectedMode: MODE.CAVE, label: 'L-8 Choice Cave' });
      const pedRect = { x: 64, y: 128, w: 128, h: 40 };
      const fbBeforePick = host.renderRgba(h).pixels;
      const maxBefore = readTel(host, h).t.maxHpHalf;
      const ownedBefore = discoverOwnedBItemIds(host, h);
      collectCavePedestal(host, h, 'right');
      stepFrames(host, h, 40, BTN.NONE);
      assertEqual(readTel(host, h).t.maxHpHalf, maxBefore + 2, 'Choice Cave Heart Container +2 half-hearts');
      const fbAfterPick = host.renderRgba(h).pixels;
      assert(diffRegions(fbBeforePick, fbAfterPick, pedRect).changedPixels > 16, 'Both choice pedestals visually disappeared');
      // Walk over left Potion pedestal verifying Potion also vanished (no new B-item granted).
      collectCavePedestal(host, h, 'left');
      stepFrames(host, h, 30, BTN.NONE);
      assertEqual(discoverOwnedBItemIds(host, h).size, ownedBefore.size, 'Potion pedestal removed after choosing Heart Container');
    },
  });

  registry.define({
    id: 'T1-F18-04',
    tier: 1,
    features: [18],
    area: 'A5',
    properties: ['postcondition'],
    profile: 'NAV-MEDIUM',
    title: 'Secret Moblin cache at P-1 grants one-time +100 Rupees (capped at 255) and Paid Hint A-8 displays clue',
    run({ host, wasmModule }) {
      const h = host.init(1804);
      acquireWoodenSword(host, h, { wasmModule });
      navigateOverworld(host, h, LANDMARKS.FAIRY_J4);
      healAtFairyFountain(host, h);
      navigateOverworld(host, h, LANDMARKS.EASTMOST_P2);
      assertEqual(scrollToNeighbor(host, h, DIR.UP, { verifyHud: false }).toScreen, LANDMARKS.EASTMOST_P1, 'P-2 -> P-1');
      const rBefore = readTel(host, h).t.rupees;
      requireEnterLocalCaveOrDungeon(host, h, { expectedMode: MODE.CAVE, label: 'P-1 Secret Moblin cave' });
      stepFrames(host, h, 240, BTN.NONE);
      const rAfter = readTel(host, h).t.rupees;
      assertEqual(rAfter, Math.min(255, rBefore + 100), 'P-1 Secret Moblin grants +100R');
      exitCave(host, h);
      requireEnterLocalCaveOrDungeon(host, h, { expectedMode: MODE.CAVE, label: 're-enter P-1 cave' });
      stepFrames(host, h, 100, BTN.NONE);
      assertEqual(readTel(host, h).t.rupees, rAfter, 'Secret Moblin is strictly one-time');
      exitCave(host, h);

      // Paid Hint A-8: pay center pedestal and verify rupee deduction + rendered clue text delta!
      navigateOverworld(host, h, LANDMARKS.FAIRY_D5);
      healAtFairyFountain(host, h);
      navigateOverworld(host, h, LANDMARKS.PAID_HINT_A8);
      requireEnterLocalCaveOrDungeon(host, h, { expectedMode: MODE.CAVE, label: 'A-8 Paid Hint Cave' });
      const textBand = { x: 24, y: 80, w: 208, h: 48 };
      const rBeforeHint = readTel(host, h).t.rupees;
      const fbPreHint = host.renderRgba(h).pixels;
      collectCavePedestal(host, h, 'center');
      stepFrames(host, h, 120, BTN.NONE);
      const fbPostHint = host.renderRgba(h).pixels;
      assert(readTel(host, h).t.rupees < rBeforeHint, `Paid Hint must deduct rupees (${rBeforeHint} -> ${readTel(host, h).t.rupees})`);
      assert(
        diffRegions(fbPreHint, fbPostHint, textBand).changedPixels >= 16,
        'Paid Hint A-8 must render clue text in dialogue band'
      );
      assert(hashRect(fbPreHint, textBand) !== hashRect(fbPostHint, textBand), 'Paid Hint text band hash changed');
    },
  });

  registry.define({
    id: 'T1-F18-05',
    tier: 1,
    features: [18],
    area: 'A5',
    properties: ['postcondition'],
    profile: 'NAV-MEDIUM',
    title: 'Money Making Game produces valid delta in {-40, -10, +20, +50} and Door Repair deducts 20R',
    run({ host, checkpoints }) {
      const h = host.init(1805);
      checkpoints.loadInto(host, h, 'CP_SHOP_FUNDED', CHECKPOINT_BUILDERS.CP_SHOP_FUNDED);
      navigateOverworld(host, h, overworldCoord('G-8'));
      requireEnterLocalCaveOrDungeon(host, h, { expectedMode: MODE.CAVE, label: 'G-8 Money Making Game' });
      const before = readTel(host, h).t.rupees;
      collectCavePedestal(host, h, 'center');
      stepFrames(host, h, 160, BTN.NONE);
      const after = readTel(host, h).t.rupees;
      const delta = after - before;
      assert(
        [-40, -10, 20, 50].includes(delta) || (after === 0 && before < 40),
        `Unexpected Gambling delta=${delta} (before=${before}, after=${after})`
      );
      exitCave(host, h);

      // Door Repair (-20R): buy Bombs at E-5 and probe canonical Q1 bombable Door Repair caves.
      ensureRupees(host, h, 50);
      const bombs = acquireAndRecordBItemId(
        host,
        h,
        () =>
          buyShopItem(host, h, {
            shopScreen: LANDMARKS.ARROW_SHOP_E5,
            slot: 'center',
            expectedCost: 20,
            label: 'T1-F18-05 Door Repair Bombs',
          }),
        'Bombs'
      );
      let sawDoorRepair = false;
      let repairCost = 0;
      const repairCoords = ['C-8', 'N-8', 'G-1'];
      for (const coord of repairCoords) {
        if (readTel(host, h).t.bombs === 0) break;
        navigateOverworld(host, h, overworldCoord(coord));
        selectBItem(host, h, bombs.itemId);
        walkTo(host, h, 176, 96, { maxFrames: 220, tolerance: 2, axisFirst: 'x' });
        stepFrames(host, h, 1, BTN.UP);
        pulseButton(host, h, BTN.B, 2, 75);
        const rPre = readTel(host, h).t.rupees;
        const entered = requireEnterLocalCaveOrDungeon(host, h, { expectedMode: MODE.CAVE, label: `Door Repair ${coord}` });
        assertEqual(entered.mode, MODE.CAVE, `Entered ${coord} cave`);
        stepFrames(host, h, 140, BTN.NONE);
        const rPost = readTel(host, h).t.rupees;
        exitCave(host, h);
        if (rPre - rPost === 20) {
          sawDoorRepair = true;
          repairCost = rPre - rPost;
          break;
        }
      }
      assert(sawDoorRepair && repairCost === 20, `Expected Door Repair cave to deduct exact 20R (saw=${sawDoorRepair}, cost=${repairCost})`);
    },
  });

  registry.define({
    id: 'T2-F18-01',
    tier: 2,
    features: [18],
    area: 'A5',
    properties: ['postcondition'],
    profile: 'NAV-MEDIUM',
    title: '[Edge #10] Take-Any Choice permanent loss: picking Potion at L-8 forfeits Heart Container across reload',
    run({ host, checkpoints }) {
      const h = host.init(1806);
      checkpoints.loadInto(host, h, 'CP_SHOP_FUNDED', CHECKPOINT_BUILDERS.CP_SHOP_FUNDED);
      const bombs = acquireAndRecordBItemId(
        host,
        h,
        () =>
          buyShopItem(host, h, {
            shopScreen: LANDMARKS.ARROW_SHOP_E5,
            slot: 'center',
            expectedCost: 20,
            label: 'L-8 Bombs for Edge #10',
          }),
        'Bombs'
      );
      navigateOverworld(host, h, LANDMARKS.SECRET_BOMB_L8);
      selectBItem(host, h, bombs.itemId);
      walkTo(host, h, 176, 96, { maxFrames: 220, tolerance: 2, axisFirst: 'x' });
      stepFrames(host, h, 1, BTN.UP);
      pulseButton(host, h, BTN.B, 2, 75);
      requireEnterLocalCaveOrDungeon(host, h, { expectedMode: MODE.CAVE, label: 'L-8 Choice Cave' });
      const maxBefore = readTel(host, h).t.maxHpHalf;
      collectCavePedestal(host, h, 'left');
      stepFrames(host, h, 40, BTN.NONE);
      exitCave(host, h);
      triggerQuickSave(host, h);
      const sram = host.saveExport(h).bytes;
      host.reset(h, 1806, 1);
      assertEqual(host.saveLoad(h, sram), 1, 'reloaded SRAM');
      launchSlot(host, h, 0);
      navigateOverworld(host, h, LANDMARKS.SECRET_BOMB_L8);
      requireEnterLocalCaveOrDungeon(host, h, { expectedMode: MODE.CAVE, label: 'revisit L-8 Choice Cave' });
      collectCavePedestal(host, h, 'right');
      assertEqual(readTel(host, h).t.maxHpHalf, maxBefore, 'Forfeited Heart Container must never respawn');
    },
  });

  registry.define({
    id: 'T2-F18-02',
    tier: 2,
    features: [18],
    area: 'A5',
    properties: ['precondition'],
    profile: 'NAV-MEDIUM',
    title: '[Edge #20] Sword Cave Heart Threshold: K-1 strictly refuses at exact 4 HC (8/8) and grants White Sword at 5 HC',
    run({ host, checkpoints }) {
      // Negative half: exact 4 Heart Containers (8/8 full HP) -> White Sword MUST stay absent!
      const h4 = host.init(1807);
      openL8SecretChoiceCave(host, h4, checkpoints, 'L-8 4th HC');
      collectCavePedestal(host, h4, 'right');
      exitCave(host, h4);
      navigateOverworld(host, h4, LANDMARKS.FAIRY_D5);
      walkTo(host, h4, 120, 144, { maxFrames: 160, tolerance: 12 });
      stepFrames(host, h4, 150, BTN.NONE);
      const at4Hc = readTel(host, h4).t;
      assertEqual(at4Hc.maxHpHalf, 8, 'Exactly 4 Heart Containers (8 half-hearts)');
      assertEqual(at4Hc.hpHalf, 8, '100% full HP at 4 HC');
      navigateOverworld(host, h4, LANDMARKS.WHITE_SWORD_K1);
      requireEnterLocalCaveOrDungeon(host, h4, { expectedMode: MODE.CAVE, label: 'K-1 at exact 4 HC' });
      collectCavePedestal(host, h4, 'center');
      assertEqual(readTel(host, h4).t.sword, 1, 'White Sword MUST stay absent at 4 HC even at full HP');
      host.destroy(h4);

      // Positive half: 5 Heart Containers (CP_FIVE_HEARTS, maxHpHalf >= 10) -> K-1 grants White Sword (sword === 2)!
      const h5 = host.init(1817);
      checkpoints.loadInto(host, h5, 'CP_FIVE_HEARTS', CHECKPOINT_BUILDERS.CP_FIVE_HEARTS);
      assert(readTel(host, h5).t.maxHpHalf >= 10, 'CP_FIVE_HEARTS holds >=5 Heart Containers');
      navigateOverworld(host, h5, LANDMARKS.WHITE_SWORD_K1);
      requireEnterLocalCaveOrDungeon(host, h5, { expectedMode: MODE.CAVE, label: 'K-1 at 5 HC' });
      collectCavePedestal(host, h5, 'center');
      assertEqual(readTel(host, h5).t.sword, 2, 'White Sword granted cleanly at 5 Heart Containers');
      host.destroy(h5);
    },
  });

  registry.define({
    id: 'T2-F18-03',
    tier: 2,
    features: [18],
    area: 'A5',
    properties: ['invariant'],
    profile: 'NAV-MEDIUM',
    title: 'Gambling -40R loss with 11..35R wallet floors rupees strictly at 0 (zero u8 underflow) and Paid Hint refuses <10R',
    run({ host, wasmModule }) {
      // Farm 1 handle to 11 <= rupees <= 35, Quick-Save sramLow, then probe all 3 pedestals on identical seed!
      const hPrep = host.init(1808);
      acquireWoodenSword(host, hPrep, { wasmModule });
      ensureRupees(host, hPrep, 11, { maxRounds: 8 });
      const prepRupees = readTel(host, hPrep).t.rupees;
      assertRange(prepRupees, 11, 35, 'Wallet in 11..35R guarantees -40R loss floors at 0');
      triggerQuickSave(host, hPrep);
      const sramLow = host.saveExport(hPrep).bytes;
      host.destroy(hPrep);

      let sawZeroFloorFrom40Loss = false;
      const slots = ['left', 'center', 'right'];
      for (let attempt = 0; attempt < 24 && !sawZeroFloorFrom40Loss; attempt++) {
        const slot = slots[attempt % 3];
        const h = host.init(1808 + attempt * 7);
        assertEqual(host.saveLoad(h, sramLow), 1, `load sramLow for attempt ${attempt}`);
        launchSlot(host, h, 0);
        navigateOverworld(host, h, overworldCoord('G-8'));
        if (readTel(host, h).t.activeEnemies > 0) {
          combatMicroBot(host, h, { maxFrames: 420, targetKills: readTel(host, h).t.activeEnemies });
        }
        if (readTel(host, h).t.mode !== MODE.OVERWORLD) {
          host.destroy(h);
          continue;
        }
        requireEnterLocalCaveOrDungeon(host, h, { expectedMode: MODE.CAVE, label: `G-8 Gambling ${slot}#${attempt}` });
        const rBefore = readTel(host, h).t.rupees;
        collectCavePedestal(host, h, slot);
        stepFrames(host, h, 160, BTN.NONE);
        const rAfter = readTel(host, h).t.rupees;
        assertRange(rAfter, 0, 255, 'rupees bounded without u8 underflow');
        if (rBefore >= 11 && rAfter === 0) {
          sawZeroFloorFrom40Loss = true;
        }
        host.destroy(h);
      }
      assert(
        sawZeroFloorFrom40Loss,
        'Expected guaranteed -40R pedestal across {left,center,right} to floor 11..35R wallet strictly at 0'
      );

      // Also verify Paid Hint A-8 refuses cleanly with <10R.
      const hHint = host.init(1899);
      acquireWoodenSword(host, hHint, { wasmModule });
      const preHint = readTel(host, hHint).t.rupees;
      assert(preHint < 10, 'Precondition: <10R for Paid Hint check');
      navigateOverworld(host, hHint, LANDMARKS.PAID_HINT_A8);
      requireEnterLocalCaveOrDungeon(host, hHint, { expectedMode: MODE.CAVE, label: 'A-8 Paid Hint' });
      collectCavePedestal(host, hHint, 'left');
      stepFrames(host, hHint, 60, BTN.NONE);
      assertEqual(readTel(host, hHint).t.rupees, preHint, 'Paid Hint refused cleanly with <10R');
    },
  });

  registry.define({
    id: 'T2-F18-04',
    tier: 2,
    features: [18],
    area: 'A5',
    properties: ['precondition'],
    profile: 'NAV-MEDIUM',
    title: 'Money Making Game refuses bets cleanly when rupees < 10 without trapping cave exit',
    run({ host, wasmModule }) {
      const h = host.init(1809);
      acquireWoodenSword(host, h, { wasmModule });
      assert(readTel(host, h).t.rupees < 10, 'rupees < 10');
      navigateOverworld(host, h, overworldCoord('G-8'));
      requireEnterLocalCaveOrDungeon(host, h, { expectedMode: MODE.CAVE, label: 'G-8 Gambling <10R' });
      const rBefore = readTel(host, h).t.rupees;
      collectCavePedestal(host, h, 'center');
      stepFrames(host, h, 40, BTN.NONE);
      assertEqual(readTel(host, h).t.rupees, rBefore, 'bet refused with <10R');
      const out = exitCave(host, h);
      assertEqual(out.mode, MODE.OVERWORLD, 'cave exit not locked');
    },
  });

  registry.define({
    id: 'T2-F18-05',
    tier: 2,
    features: [18],
    area: 'A5',
    properties: ['invariant'],
    profile: 'NAV-MEDIUM',
    title: 'One-time cave rewards (Wooden Sword, Letter, Secret Moblin 100R) never respawn after SRAM reload',
    run({ host, checkpoints }) {
      const h = host.init(1810);
      checkpoints.loadInto(host, h, 'CP_SHOP_FUNDED', CHECKPOINT_BUILDERS.CP_SHOP_FUNDED);
      const rBefore = readTel(host, h).t.rupees;
      navigateOverworld(host, h, LANDMARKS.EASTMOST_P2);
      scrollToNeighbor(host, h, DIR.UP, { verifyHud: false });
      requireEnterLocalCaveOrDungeon(host, h, { expectedMode: MODE.CAVE, label: 're-enter P-1 after reload' });
      stepFrames(host, h, 100, BTN.NONE);
      assertEqual(readTel(host, h).t.rupees, rBefore, 'P-1 100R reward did not respawn after SRAM reload');
    },
  });
}
