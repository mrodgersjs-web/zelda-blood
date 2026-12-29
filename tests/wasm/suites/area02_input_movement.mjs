// Area 2 — Input, Movement & Camera Transitions (Features #3, #4, #5).
// 15 Tier 1 + 15 Tier 2 = 30 opaque-box WASM tests.

import {
  BTN,
  DIR,
  FB_HEIGHT,
  FB_WIDTH,
  HUD_HEIGHT,
  LANDMARKS,
  MODE,
  OVERWORLD_START_SCREEN,
} from '../lib/constants.mjs';
import {
  assert,
  assertEqual,
  assertRange,
  computePaletteHistogram,
  countForegroundPixels,
  diffLocalSprites,
  extractRectRgba,
  formatTelemetry,
  hashFrame,
  sha256Hex,
} from '../lib/oracles.mjs';
import {
  acquireWoodenSword,
  bootToOverworld,
  CHECKPOINT_BUILDERS,
  combatMicroBot,
  detectMovingCentroids,
  enterQ1Dungeon,
  exitCave,
  exploreDungeonForGoal,
  healAtFairyFountain,
  navigateOverworld,
  pulseButton,
  readTel,
  requireEnterLocalCaveOrDungeon,
  scrollToNeighbor,
  stepFrames,
  testSocd,
  walkDir,
  walkTo,
} from '../lib/navigator.mjs';

export function registerArea02(registry) {
  // =========================================================================
  // Feature #3 — 4-Directional Movement & 8 px Half-Tile Snap
  // =========================================================================

  registry.define({
    id: 'T1-F03-01',
    tier: 1,
    features: [3],
    area: 'A2',
    properties: ['postcondition'],
    profile: 'DIRECT-FAST',
    title: 'All 4 cardinal inputs displace strictly along commanded axis with matching link_dir (0..3)',
    run({ host, wasmModule }) {
      const h = host.init(301);
      bootToOverworld(host, h, { name: 'LINK', wasmModule });
      const checks = [
        { dir: DIR.RIGHT, axis: 'x', sign: 1 },
        { dir: DIR.LEFT, axis: 'x', sign: -1 },
        { dir: DIR.DOWN, axis: 'y', sign: 1 },
        { dir: DIR.UP, axis: 'y', sign: -1 },
      ];
      for (const c of checks) {
        const res = walkDir(host, h, c.dir, 8);
        assertEqual(res.last.linkDir, c.dir, `linkDir for dir=${c.dir}`);
        if (c.axis === 'x') {
          assert(res.dx * c.sign > 0, `Expected dx*${c.sign} > 0, got dx=${res.dx}`);
        } else {
          assert(res.dy * c.sign > 0, `Expected dy*${c.sign} > 0, got dy=${res.dy}`);
        }
      }
    },
  });

  registry.define({
    id: 'T1-F03-02',
    tier: 1,
    features: [3],
    area: 'A2',
    properties: ['invariant'],
    profile: 'DIRECT-FAST',
    title: 'Open-ground cardinal speed averages 1.5 px/frame (30 +- 1 px in 20 frames) with 1-or-2 px steps',
    run({ host, wasmModule }) {
      const h = host.init(302);
      bootToOverworld(host, h, { name: 'LINK', wasmModule });
      // Center vertically on open H-8 corridor before measuring unobstructed east walk.
      walkTo(host, h, 88, 152, { maxFrames: 120, tolerance: 4 });
      const { trace, dx } = walkDir(host, h, DIR.RIGHT, 20);
      assertRange(dx, 29, 31, '20-frame horizontal displacement (1.5 px/f)');
      for (let i = 1; i < trace.length; i++) {
        const step = trace[i].linkX - trace[i - 1].linkX;
        assert(step === 1 || step === 2, `Expected per-frame step in {1,2}, got ${step} at frame ${i}`);
      }
    },
  });

  registry.define({
    id: 'T1-F03-03',
    tier: 1,
    features: [3],
    area: 'A2',
    properties: ['transition'],
    profile: 'DIRECT-FAST',
    title: '8 px half-tile perpendicular snap aligns link_x % 8 === 0 on vertical turn and link_y % 8 === 0 on horizontal turn',
    run({ host, wasmModule }) {
      const h = host.init(303);
      bootToOverworld(host, h, { name: 'LINK', wasmModule });
      walkTo(host, h, 104, 152, { maxFrames: 120, tolerance: 4 });
      // Step RIGHT 2 frames (~3 px) to move strictly off an 8 px boundary.
      walkDir(host, h, DIR.RIGHT, 2);
      const offX = readTel(host, h).t.linkX;
      assert(offX % 8 !== 0, `Expected off-grid linkX, got ${offX}`);
      walkDir(host, h, DIR.DOWN, 10);
      const snappedX = readTel(host, h).t.linkX;
      assertEqual(snappedX % 8, 0, `Expected linkX snapped to 8px grid, got ${snappedX}`);

      // Step DOWN 2 frames (~3 px) then turn RIGHT to verify vertical snap.
      walkDir(host, h, DIR.DOWN, 2);
      const offY = readTel(host, h).t.linkY;
      assert(offY % 8 !== 0, `Expected off-grid linkY, got ${offY}`);
      walkDir(host, h, DIR.RIGHT, 10);
      const snappedY = readTel(host, h).t.linkY;
      assertEqual(snappedY % 8, 0, `Expected linkY snapped to 8px grid, got ${snappedY}`);
    },
  });

  registry.define({
    id: 'T1-F03-04',
    tier: 1,
    features: [3],
    area: 'A2',
    properties: ['postcondition'],
    profile: 'DIRECT-FAST',
    title: 'Releasing directional input produces zero inertia/drift on immediately following frames',
    run({ host, wasmModule }) {
      const h = host.init(304);
      bootToOverworld(host, h, { name: 'LINK', wasmModule });
      walkDir(host, h, DIR.RIGHT, 12);
      const stopped = readTel(host, h).t;
      stepFrames(host, h, 6, BTN.NONE);
      const after = readTel(host, h).t;
      assertEqual(after.linkX, stopped.linkX, 'zero horizontal drift');
      assertEqual(after.linkY, stopped.linkY, 'zero vertical drift');
    },
  });

  registry.define({
    id: 'T1-F03-05',
    tier: 1,
    features: [3],
    area: 'A2',
    properties: ['postcondition'],
    profile: 'DIRECT-FAST',
    title: 'Link 16x16 sprite alternates walk frames while moving and holds static sprite while idle',
    run({ host, wasmModule }) {
      const h = host.init(305);
      bootToOverworld(host, h, { name: 'LINK', wasmModule, allowDirectStart: true });
      walkTo(host, h, 96, 152, { maxFrames: 120, tolerance: 4 });

      const fbIdle1 = host.renderRgba(h).pixels;
      const bgHist = computePaletteHistogram(fbIdle1, {
        x: 0,
        y: HUD_HEIGHT,
        w: FB_WIDTH,
        h: FB_HEIGHT - HUD_HEIGHT,
      });
      const bgRgb = bgHist[0].rgb;

      // Idle check: Link sprite has >=16 foreground pixels (kills 1x1 dot!) and stays static over 8 idle frames.
      const idleTel = readTel(host, h).t;
      const cropIdle1 = extractRectRgba(fbIdle1, { x: idleTel.linkX, y: idleTel.linkY, w: 16, h: 16 });
      const idleFg = countForegroundPixels(cropIdle1, bgRgb);
      assert(idleFg >= 16, `Expected 16x16 Link sprite with >=16 foreground pixels, got ${idleFg}`);
      stepFrames(host, h, 8, BTN.NONE);
      const fbIdle2 = host.renderRgba(h).pixels;
      const cropIdle2 = extractRectRgba(fbIdle2, { x: idleTel.linkX, y: idleTel.linkY, w: 16, h: 16 });
      assertEqual(diffLocalSprites(cropIdle1, cropIdle2).changedPixels, 0, 'idle Link sprite static');

      // Walk check: compare sprite-local 16x16 crops centered on (linkX, linkY) across 16 walk frames.
      const startX = idleTel.linkX;
      const crops = [];
      const distinctSpriteHashes = new Set();
      for (let i = 0; i < 16; i++) {
        stepFrames(host, h, 1, BTN.RIGHT);
        const t = readTel(host, h).t;
        const curFb = host.renderRgba(h).pixels;
        const crop = extractRectRgba(curFb, { x: t.linkX, y: t.linkY, w: 16, h: 16 });
        crops.push(crop);
        distinctSpriteHashes.add(sha256Hex(crop));
      }
      const totalDx = readTel(host, h).t.linkX - startX;
      assert(totalDx >= 18, `Expected walk displacement >= 18px over 16f, got ${totalDx}`);
      let alternatedFrames = 0;
      for (let k = 1; k < crops.length; k++) {
        if (diffLocalSprites(crops[0], crops[k], { ignoreRgb: bgRgb }).changedPixels >= 4) {
          alternatedFrames += 1;
        }
      }
      assert(
        alternatedFrames >= 2 && distinctSpriteHashes.size >= 2,
        `Expected alternating local walk sprite frames (alt=${alternatedFrames}, hashes=${distinctSpriteHashes.size})`
      );
    },
  });

  registry.define({
    id: 'T2-F03-01',
    tier: 2,
    features: [3],
    area: 'A2',
    properties: ['invariant'],
    profile: 'DIRECT-FAST',
    title: 'Horizontal SOCD (LEFT | RIGHT = 0xC0) neutralizes to 0 and immediately resumes motion on single-key release',
    run({ host, wasmModule }) {
      const h = host.init(306);
      bootToOverworld(host, h, { name: 'LINK', wasmModule, allowDirectStart: true });
      const res = testSocd(host, h, BTN.SOCD_H, 20);
      assertEqual(res.dx, 0, 'SOCD_H dx');
      assertEqual(res.dy, 0, 'SOCD_H dy');
      // Release LEFT while holding RIGHT -> immediately resumes +X motion.
      const resumeRight = walkDir(host, h, DIR.RIGHT, 10);
      assert(resumeRight.dx > 0, `Releasing LEFT from SOCD_H must resume +X (dx=${resumeRight.dx})`);
      assertEqual(resumeRight.last.linkDir, DIR.RIGHT, 'facing RIGHT after SOCD_H release');
      // Re-engage SOCD_H, then release RIGHT while holding LEFT -> immediately resumes -X motion.
      const socdAgain = testSocd(host, h, BTN.SOCD_H, 10);
      assertEqual(socdAgain.dx, 0, 're-engaged SOCD_H dx');
      const resumeLeft = walkDir(host, h, DIR.LEFT, 10);
      assert(resumeLeft.dx < 0, `Releasing RIGHT from SOCD_H must resume -X (dx=${resumeLeft.dx})`);
      assertEqual(resumeLeft.last.linkDir, DIR.LEFT, 'facing LEFT after SOCD_H release');
    },
  });

  registry.define({
    id: 'T2-F03-02',
    tier: 2,
    features: [3],
    area: 'A2',
    properties: ['invariant'],
    profile: 'DIRECT-FAST',
    title: 'Vertical SOCD (0x30) and all-4 cardinals (0xF0) neutralize cleanly with zero displacement',
    run({ host, wasmModule }) {
      const h = host.init(307);
      bootToOverworld(host, h, { name: 'LINK', wasmModule, allowDirectStart: true });
      const v = testSocd(host, h, BTN.SOCD_V, 20);
      assertEqual(v.dx, 0, 'SOCD_V dx');
      assertEqual(v.dy, 0, 'SOCD_V dy');
      const all = testSocd(host, h, BTN.ALL_DIRS, 20);
      assertEqual(all.dx, 0, 'ALL_DIRS dx');
      assertEqual(all.dy, 0, 'ALL_DIRS dy');
    },
  });

  registry.define({
    id: 'T2-F03-03',
    tier: 2,
    features: [3],
    area: 'A2',
    properties: ['invariant'],
    profile: 'DIRECT-FAST',
    title: 'All 4 diagonal chords enforce strict per-frame 4-way cardinal axis exclusivity and <= 1.5 px/f speed cap',
    run({ host, wasmModule }) {
      const h = host.init(308);
      bootToOverworld(host, h, { name: 'LINK', wasmModule, allowDirectStart: true });
      const diagonals = [
        BTN.UP | BTN.RIGHT,
        BTN.DOWN | BTN.LEFT,
        BTN.UP | BTN.LEFT,
        BTN.DOWN | BTN.RIGHT,
      ];
      for (const diag of diagonals) {
        walkTo(host, h, 112, 152, { maxFrames: 120, tolerance: 4 });
        const start = readTel(host, h).t;
        let prev = start;
        for (let f = 0; f < 16; f++) {
          stepFrames(host, h, 1, diag);
          const cur = readTel(host, h).t;
          const stepDx = cur.linkX - prev.linkX;
          const stepDy = cur.linkY - prev.linkY;
          assert(
            stepDx === 0 || stepDy === 0,
            `Illegal simultaneous 8-way diagonal move on chord 0x${diag.toString(16)} frame ${f}: dx=${stepDx}, dy=${stepDy}`
          );
          assert(
            Math.abs(stepDx) + Math.abs(stepDy) <= 2,
            `Per-frame step exceeded 2px on chord 0x${diag.toString(16)} frame ${f}: |dx|+|dy|=${Math.abs(stepDx) + Math.abs(stepDy)}`
          );
          prev = cur;
        }
        const totalDisp = Math.hypot(prev.linkX - start.linkX, prev.linkY - start.linkY);
        assert(
          totalDisp > 0 && totalDisp <= 25,
          `Expected 16f diagonal displacement in (0, 25], got ${totalDisp.toFixed(2)}`
        );
      }
    },
  });

  registry.define({
    id: 'T2-F03-04',
    tier: 2,
    features: [3],
    area: 'A2',
    properties: ['precondition'],
    profile: 'DIRECT-FAST',
    title: 'Undefined upper button bits (0xFFFFFF80, 0xDEAD0000) behave identically to buttons & 0xFF',
    run({ wasmModule }) {
      const hA = wasmModule.instantiate();
      const hB = wasmModule.instantiate();
      try {
        const a = hA.init(309);
        const b = hB.init(309);
        bootToOverworld(hA, a, { name: 'LINK', wasmModule });
        bootToOverworld(hB, b, { name: 'LINK', wasmModule });
        stepFrames(hA, a, 12, 0xffffff80 >>> 0);
        stepFrames(hB, b, 12, BTN.RIGHT);
        stepFrames(hA, a, 8, 0xdead0000 >>> 0);
        stepFrames(hB, b, 8, BTN.NONE);
        const tA = readTel(hA, a).t;
        const tB = readTel(hB, b).t;
        assertEqual(tA.linkX, tB.linkX, 'upper-bits linkX parity');
        assertEqual(tA.linkY, tB.linkY, 'upper-bits linkY parity');
        assertEqual(hashFrame(hA.renderRgba(a).pixels), hashFrame(hB.renderRgba(b).pixels), 'upper-bits RGBA parity');
      } finally {
        hA.close();
        hB.close();
      }
    },
  });

  registry.define({
    id: 'T2-F03-05',
    tier: 2,
    features: [3],
    area: 'A2',
    properties: ['precondition'],
    profile: 'DIRECT-FAST',
    title: 'Sword thrust locks Link movement during attack frames then resumes walking afterward',
    run({ host, wasmModule }) {
      const h = host.init(310);
      acquireWoodenSword(host, h, { wasmModule });
      walkTo(host, h, 96, 152, { maxFrames: 120, tolerance: 4 });
      stepFrames(host, h, 1, BTN.A);
      const pre = readTel(host, h).t;
      stepFrames(host, h, 6, BTN.RIGHT);
      const mid = readTel(host, h).t;
      assertEqual(mid.linkX, pre.linkX, 'Link locked during active sword thrust');
      stepFrames(host, h, 20, BTN.RIGHT);
      const post = readTel(host, h).t;
      assert(post.linkX > pre.linkX + 8, `Expected movement resumption after thrust (${pre.linkX} -> ${post.linkX})`);
    },
  });

  // =========================================================================
  // Feature #4 — 16x8 Lower-Half Terrain Hitbox
  // =========================================================================

  registry.define({
    id: 'T1-F04-01',
    tier: 1,
    features: [4],
    area: 'A2',
    properties: ['precondition'],
    profile: 'DIRECT-FAST',
    title: 'Solid northern cliff on H-8 halts lower 16x8 feet with head overlap and allows clean departure without clipping',
    run({ host, wasmModule }) {
      const h = host.init(401);
      bootToOverworld(host, h, { name: 'LINK', wasmModule });
      walkTo(host, h, 192, 144, { maxFrames: 140, tolerance: 6 });
      walkDir(host, h, DIR.UP, 60);
      const fbAtWall = host.renderRgba(h).pixels;
      const atCliff = readTel(host, h).t;
      const pushAgain = walkDir(host, h, DIR.UP, 18);
      const fbPushed = host.renderRgba(h).pixels;
      assertEqual(pushAgain.dy, 0, 'solid eastern-top cliff halted upward penetration');
      assertEqual(pushAgain.last.screenId, OVERWORLD_START_SCREEN, 'stayed on H-8');
      assert(atCliff.linkY >= HUD_HEIGHT + 8, `Northern cliff must halt Link below HUD (linkY=${atCliff.linkY})`);
      const pfHist = computePaletteHistogram(fbAtWall, {
        x: 0,
        y: HUD_HEIGHT,
        w: FB_WIDTH,
        h: FB_HEIGHT - HUD_HEIGHT,
      });
      const bgRgb = pfHist[0].rgb;
      const headRect = { x: atCliff.linkX, y: atCliff.linkY, w: 16, h: 8 };
      const cropAtWall = extractRectRgba(fbAtWall, headRect);
      const cropPushed = extractRectRgba(fbPushed, headRect);
      const headFg = countForegroundPixels(cropPushed, bgRgb);
      assert(headFg >= 12, `Upper 16x8 head sprite must remain visibly drawn at cliff (fg=${headFg})`);
      const headDiff = diffLocalSprites(cropAtWall, cropPushed, { ignoreRgb: bgRgb }).changedPixels;
      assert(headDiff <= 48, `Upper 16x8 head remained anchored without clipping into cliff (changed=${headDiff})`);
      const depart = walkDir(host, h, DIR.DOWN, 14);
      assert(depart.dy > 0, `Link must step freely away from cliff after halt (dy=${depart.dy})`);
    },
  });

  registry.define({
    id: 'T1-F04-02',
    tier: 1,
    features: [4],
    area: 'A2',
    properties: ['state'],
    profile: 'DIRECT-FAST',
    title: 'Upper 16x8 sprite head overlaps solid cliff bottom edge while lower 16x8 feet stop at metatile edge',
    run({ host, wasmModule }) {
      const h = host.init(402);
      bootToOverworld(host, h, { name: 'LINK', wasmModule });
      // Walk to west side of H-8 and press UP against solid top cliff row.
      walkTo(host, h, 32, 136, { maxFrames: 120, tolerance: 6 });
      walkDir(host, h, DIR.UP, 60);
      const t = readTel(host, h).t;
      assertRange(t.linkY, HUD_HEIGHT + 8, 200, 'linkY bounded below northern cliff (not HUD edge)');
      // Feet at y+8..y+15 align to an 8 px / 16 px solid edge (y % 8 === 0).
      assertEqual(t.linkY % 8, 0, `Lower-half feet aligned at solid edge (linkY=${t.linkY})`);
    },
  });

  registry.define({
    id: 'T1-F04-03',
    tier: 1,
    features: [4],
    area: 'A2',
    properties: ['precondition'],
    profile: 'NAV-MEDIUM',
    title: 'Water tiles at Lake shoreline (G-6) block Link cleanly without Raft or Stepladder',
    run({ host, wasmModule }) {
      const h = host.init(403);
      bootToOverworld(host, h, { name: 'LINK', wasmModule });
      navigateOverworld(host, h, LANDMARKS.LAKE_G6);
      const before = readTel(host, h).t;
      assert(!before.hasRaft && !before.hasLadder, 'Precondition: no Raft and no Stepladder');
      // Push north into Lake shoreline until halted, then verify zero further penetration (retry if enemy knockback displaced Link).
      walkDir(host, h, DIR.UP, 95);
      let stopped = readTel(host, h).t;
      walkDir(host, h, DIR.UP, 20);
      let after = readTel(host, h).t;
      if (after.hpHalf < stopped.hpHalf) {
        walkDir(host, h, DIR.UP, 30);
        stopped = readTel(host, h).t;
        walkDir(host, h, DIR.UP, 20);
        after = readTel(host, h).t;
      }
      assertEqual(after.mode, MODE.OVERWORLD, 'stayed in OVERWORLD at shoreline');
      assertEqual(after.screenId, LANDMARKS.LAKE_G6, 'stayed on LAKE_G6');
      assertEqual(after.linkX, stopped.linkX, 'zero horizontal penetration into water');
      assertEqual(after.linkY, stopped.linkY, 'zero vertical penetration into water');
      assert(after.linkY > HUD_HEIGHT, `Water shoreline must halt Link below HUD (linkY=${after.linkY})`);
    },
  });

  registry.define({
    id: 'T1-F04-04',
    tier: 1,
    features: [4],
    area: 'A2',
    properties: ['state'],
    profile: 'DIRECT-FAST',
    title: 'Solid cliff blocks Link while partial 8x8 overworld slope corner allows walking through open half-tile quadrant',
    run({ host, wasmModule }) {
      const h = host.init(404);
      bootToOverworld(host, h, { name: 'LINK', wasmModule, allowDirectStart: true });
      // 1. Prove solid terrain exists on H-8: southern cliff must halt Link cleanly.
      walkDir(host, h, DIR.DOWN, 80);
      const southCheck = walkDir(host, h, DIR.DOWN, 16);
      assertEqual(southCheck.dy, 0, 'solid southern cliff must block Link');
      assert(southCheck.last.linkY <= 208, `Expected southern cliff stop <= 208, got ${southCheck.last.linkY}`);

      // 2. Push UP at x=32 into solid top-left cliff wall and record blocked Y.
      walkTo(host, h, 32, 144, { maxFrames: 140, tolerance: 6 });
      walkDir(host, h, DIR.UP, 60);
      const cliffStop = walkDir(host, h, DIR.UP, 12);
      const solidStopY = cliffStop.last.linkY;
      assertEqual(cliffStop.dy, 0, 'top-left cliff must halt upward movement');
      assertRange(solidStopY, 80, 144, 'top-left cliff stop Y');

      // 3. Traverse east around slope corner into upper open gap and step north past solidStopY - 8.
      const startX = cliffStop.last.linkX;
      let minY = solidStopY;
      const moveEast = walkTo(host, h, 120, 104, { maxFrames: 200, tolerance: 8 });
      if (moveEast.t.linkY < minY) minY = moveEast.t.linkY;
      const stepNorth = walkDir(host, h, DIR.UP, 24);
      for (const pt of stepNorth.trace) {
        if (pt.linkY < minY) minY = pt.linkY;
      }
      const endTel = readTel(host, h).t;
      assert(endTel.linkX - startX >= 48, `Expected east traversal >= 48px around cliff corner (${startX} -> ${endTel.linkX})`);
      assert(
        minY <= solidStopY - 8 && minY >= HUD_HEIGHT,
        `Expected open corner traversal north of cliff stop (${minY} <= ${solidStopY - 8})`
      );
    },
  });

  registry.define({
    id: 'T1-F04-05',
    tier: 1,
    features: [4],
    area: 'A2',
    properties: ['postcondition'],
    profile: 'DIRECT-FAST',
    title: '16x8 hitbox + 8 px snap smoothly guides misaligned Link into 1-tile H-8 sword cave doorway',
    run({ host, wasmModule }) {
      const h = host.init(405);
      bootToOverworld(host, h, { name: 'LINK', wasmModule });
      walkDir(host, h, DIR.LEFT, 3);
      const caveT = requireEnterLocalCaveOrDungeon(host, h, {
        expectedMode: MODE.CAVE,
        label: 'H-8 misaligned cave entry',
      });
      assertEqual(caveT.mode, MODE.CAVE, 'entered H-8 cave cleanly');
    },
  });

  registry.define({
    id: 'T2-F04-01',
    tier: 2,
    features: [4],
    area: 'A2',
    properties: ['invariant'],
    profile: 'DIRECT-FAST',
    title: 'Corner collision stress: 200f alternating UP/LEFT + sword thrusts never clip Link out of bounds',
    run({ host, wasmModule }) {
      const h = host.init(406);
      acquireWoodenSword(host, h, { wasmModule });
      for (let i = 0; i < 200; i++) {
        const btn = (i % 4 === 0 ? BTN.UP : BTN.LEFT) | (i % 15 === 0 ? BTN.A : 0);
        stepFrames(host, h, 1, btn);
        const { t } = readTel(host, h);
        assert(
          t.mode === MODE.OVERWORLD || t.mode === MODE.CAVE || t.mode === MODE.SCROLL_TRANSITION,
          `Unexpected mode during corner stress@${i}: ${formatTelemetry(t)}`
        );
        assertRange(t.linkX, 0, 240, `stress linkX@${i}`);
        assertRange(t.linkY, HUD_HEIGHT, 224, `stress linkY@${i}`);
      }
    },
  });

  registry.define({
    id: 'T2-F04-02',
    tier: 2,
    features: [4],
    area: 'A2',
    properties: ['invariant'],
    profile: 'NAV-MEDIUM',
    title: 'Outer world-edge clamps (South H-8, West A-8, East P-7) prevent wraparound and out-of-bounds clipping',
    run({ host, wasmModule }) {
      const h = host.init(407);
      bootToOverworld(host, h, { name: 'LINK', wasmModule });
      const worldEdges = [
        { sid: OVERWORLD_START_SCREEN, dir: DIR.DOWN, tag: 'south-H8' },
        { sid: LANDMARKS.PAID_HINT_A8, dir: DIR.LEFT, tag: 'west-A8' },
        { sid: LANDMARKS.COAST_P7, dir: DIR.RIGHT, tag: 'east-P7' },
      ];
      for (const edge of worldEdges) {
        navigateOverworld(host, h, edge.sid);
        walkDir(host, h, edge.dir, 100);
        const clamped = readTel(host, h).t;
        assertEqual(clamped.mode, MODE.OVERWORLD, `${edge.tag}: stayed in OVERWORLD`);
        assertEqual(clamped.screenId, edge.sid, `${edge.tag}: prevented world-edge wraparound`);
        assertRange(clamped.linkX, 0, 240, `${edge.tag}: linkX clamped`);
        assertRange(clamped.linkY, HUD_HEIGHT, 224, `${edge.tag}: linkY clamped`);
      }
    },
  });

  registry.define({
    id: 'T2-F04-03',
    tier: 2,
    features: [4],
    area: 'A2',
    properties: ['precondition'],
    profile: 'NAV-MEDIUM',
    title: 'Enemy knockback adjacent to solid wall/border clamps Link inside valid walkable playfield bounds',
    run({ host, wasmModule }) {
      const h = host.init(408);
      bootToOverworld(host, h, { name: 'LINK', wasmModule });
      const sc = scrollToNeighbor(host, h, DIR.RIGHT, { verifyHud: false });
      assert(sc.crossed, 'scroll to I-8 for enemy contact');
      const res = combatMicroBot(host, h, { maxFrames: 420, seekDamage: true });
      assert(res.tookDamage || res.t.hpHalf < 6, `Expected enemy hit/knockback on I-8; ${formatTelemetry(res.t)}`);
      assertRange(res.t.linkX, 0, 240, 'post-knockback linkX');
      assertRange(res.t.linkY, HUD_HEIGHT, 224, 'post-knockback linkY');
    },
  });

  registry.define({
    id: 'T2-F04-04',
    tier: 2,
    features: [4],
    area: 'A2',
    properties: ['invariant'],
    profile: 'DIRECT-FAST',
    title: 'Pushing North into top-row cliff never drops link_y below HUD scanline y=64',
    run({ host, wasmModule }) {
      const h = host.init(409);
      bootToOverworld(host, h, { name: 'LINK', wasmModule });
      walkTo(host, h, 32, 96, { maxFrames: 120, tolerance: 6 });
      const { trace } = walkDir(host, h, DIR.UP, 60);
      for (const t of trace) {
        assert(
          t.mode === MODE.OVERWORLD || t.mode === MODE.CAVE || t.mode === MODE.SCROLL_TRANSITION,
          `Unexpected mode pushing north cliff: ${formatTelemetry(t)}`
        );
        assert(t.linkY >= HUD_HEIGHT, `Link intruded into HUD (linkY=${t.linkY} < ${HUD_HEIGHT})`);
      }
    },
  });

  registry.define({
    id: 'T2-F04-05',
    tier: 2,
    features: [4],
    area: 'A2',
    properties: ['transition'],
    profile: 'DIRECT-FAST',
    title: 'Entering and exiting H-8 cave places Link cleanly on walkable Overworld ground south of doorway',
    run({ host, wasmModule }) {
      const h = host.init(410);
      bootToOverworld(host, h, { name: 'LINK', wasmModule });
      requireEnterLocalCaveOrDungeon(host, h, { expectedMode: MODE.CAVE, label: 'H-8 cave' });
      const out = exitCave(host, h);
      assertEqual(out.mode, MODE.OVERWORLD, 'exited to OVERWORLD');
      assertEqual(out.screenId, OVERWORLD_START_SCREEN, 'returned to H-8');
      const move = walkDir(host, h, DIR.DOWN, 8);
      assert(move.dy > 0, `Link trapped on cave exit (dy=${move.dy})`);
    },
  });

  // =========================================================================
  // Feature #5 — 4-Way Screen Scroll Transitions
  // =========================================================================

  registry.define({
    id: 'T1-F05-01',
    tier: 1,
    features: [5],
    area: 'A2',
    properties: ['transition'],
    profile: 'DIRECT-FAST',
    title: 'East scroll H-8 -> I-8 enters ScrollTransition (10) for 64+-2 frames and lands at West edge',
    run({ host, wasmModule }) {
      const h = host.init(501);
      bootToOverworld(host, h, { name: 'LINK', wasmModule });
      const res = scrollToNeighbor(host, h, DIR.RIGHT, { verifyHud: true });
      assert(res.crossed, 'failed to scroll east off H-8');
      assertEqual(res.toScreen, LANDMARKS.EAST_START_I8, 'arrived at I-8 (120)');
      assertRange(res.scrollFrames, 62, 66, 'H-scroll duration (64 +- 2f)');
      assertRange(res.t.linkX, 0, 24, 'landed near west edge');
      assert(res.hudUnchanged && res.pfChanged, 'East scroll kept HUD stationary and updated playfield');
      assertEqual(res.t.linkDir, DIR.RIGHT, 'Link faces East after east scroll');
    },
  });

  registry.define({
    id: 'T1-F05-02',
    tier: 1,
    features: [5],
    area: 'A2',
    properties: ['transition'],
    profile: 'DIRECT-FAST',
    title: 'West scroll I-8 -> H-8 completes in 64+-2 frames and lands at East edge',
    run({ host, wasmModule }) {
      const h = host.init(502);
      bootToOverworld(host, h, { name: 'LINK', wasmModule });
      const east = scrollToNeighbor(host, h, DIR.RIGHT, { verifyHud: false });
      assertEqual(east.toScreen, LANDMARKS.EAST_START_I8, 'positioned on I-8');
      const res = scrollToNeighbor(host, h, DIR.LEFT, { verifyHud: true });
      assert(res.crossed && res.toScreen === OVERWORLD_START_SCREEN, 'west scroll returned to H-8 (119)');
      assertRange(res.scrollFrames, 62, 66, 'West H-scroll duration');
      assertRange(res.t.linkX, 216, 248, 'landed near east edge');
      assert(res.hudUnchanged && res.pfChanged, 'West scroll kept HUD stationary and updated playfield');
      const stepBack = walkDir(host, h, DIR.LEFT, 12);
      assert(stepBack.dx < 0, `Link should walk freely West on arrival (dx=${stepBack.dx})`);
    },
  });

  registry.define({
    id: 'T1-F05-03',
    tier: 1,
    features: [5],
    area: 'A2',
    properties: ['transition'],
    profile: 'DIRECT-FAST',
    title: 'North scroll H-8 -> H-7 completes in 44+-2 frames and lands near South edge',
    run({ host, wasmModule }) {
      const h = host.init(503);
      bootToOverworld(host, h, { name: 'LINK', wasmModule });
      const xStart = readTel(host, h).t.linkX;
      const res = scrollToNeighbor(host, h, DIR.UP, { verifyHud: true });
      assert(res.crossed, 'north to H-7');
      assertEqual(res.toScreen, LANDMARKS.NORTH_START_H7, 'arrived at H-7 (103)');
      assertRange(res.scrollFrames, 42, 46, 'North V-scroll duration (44 +- 2f)');
      assertRange(res.t.linkY, 200, 232, 'landed near south edge');
      assert(res.hudUnchanged && res.pfChanged, 'North scroll kept HUD stationary and updated playfield');
      assert(Math.abs(res.t.linkX - xStart) <= 16, `North V-scroll preserves X column (${xStart} -> ${res.t.linkX})`);
    },
  });

  registry.define({
    id: 'T1-F05-04',
    tier: 1,
    features: [5],
    area: 'A2',
    properties: ['transition'],
    profile: 'DIRECT-FAST',
    title: 'South scroll H-7 -> H-8 completes in 44+-2 frames and lands near North edge',
    run({ host, wasmModule }) {
      const h = host.init(504);
      bootToOverworld(host, h, { name: 'LINK', wasmModule });
      assert(scrollToNeighbor(host, h, DIR.UP, { verifyHud: false }).crossed, 'north to H-7');
      const res = scrollToNeighbor(host, h, DIR.DOWN, { verifyHud: true });
      assert(res.crossed, 'south to H-8');
      assertEqual(res.fromScreen, LANDMARKS.NORTH_START_H7, 'departed H-7');
      assertEqual(res.toScreen, OVERWORLD_START_SCREEN, 'returned to H-8 (119)');
      assertRange(res.scrollFrames, 42, 46, 'South V-scroll duration (44 +- 2f)');
      assertRange(res.t.linkY, HUD_HEIGHT, 96, 'landed near north playfield edge');
      assert(res.hudUnchanged && res.pfChanged, 'South scroll kept HUD stationary and updated playfield');
      assert(!res.hpDroppedDuringScroll, 'No damage taken during South scroll');
      assertEqual(res.t.mode, MODE.OVERWORLD, 'South scroll settled cleanly in OVERWORLD');
    },
  });

  registry.define({
    id: 'T1-F05-05',
    tier: 1,
    features: [5],
    area: 'A2',
    properties: ['postcondition'],
    profile: 'NAV-MEDIUM',
    title: 'Dungeon doorway transition scrolls into adjacent room and auto-walks Link into 12x7 inner floor',
    run({ host, checkpoints }) {
      const h = host.init(505);
      checkpoints.loadInto(host, h, 'CP_WOODEN_SWORD', CHECKPOINT_BUILDERS.CP_WOODEN_SWORD);
      enterQ1Dungeon(host, h, LANDMARKS.Q1_L1_H4, 1);
      const res = scrollToNeighbor(host, h, DIR.LEFT, { verifyHud: true });
      assert(res.crossed, 'failed to cross open west door in L1');
      assert(res.hudUnchanged, 'Dungeon doorway scroll kept HUD stationary');
      assertRange(res.t.linkX, 32, 208, 'auto-walked inside 12x7 X');
      assertRange(res.t.linkY, 96, 192, 'auto-walked inside 12x7 Y');
    },
  });

  registry.define({
    id: 'T2-F05-01',
    tier: 2,
    features: [5],
    area: 'A2',
    properties: ['precondition'],
    profile: 'DIRECT-FAST',
    title: 'Mashing START/SELECT/A/B/opposite D-pad during ScrollTransition never pauses or spawns projectiles',
    run({ host, wasmModule }) {
      const h = host.init(506);
      acquireWoodenSword(host, h, { wasmModule });
      walkTo(host, h, 236, 144, { maxFrames: 160, tolerance: 8 });
      let sawScroll = false;
      for (let i = 0; i < 120; i++) {
        stepFrames(host, h, 1, sawScroll ? BTN.START | BTN.SELECT | BTN.A | BTN.B | BTN.LEFT : BTN.RIGHT);
        const { t } = readTel(host, h);
        if (t.mode === MODE.SCROLL_TRANSITION) {
          sawScroll = true;
          assertEqual(t.activeProjectiles, 0, 'zero projectiles during scroll mash');
        } else if (sawScroll) {
          assertEqual(t.mode, MODE.OVERWORLD, 'scroll did not divert to pause/freeze');
          assertEqual(t.screenId, LANDMARKS.EAST_START_I8, 'completed cleanly to I-8');
          return;
        }
      }
      assert(sawScroll, 'Expected to observe ScrollTransition mode');
    },
  });

  registry.define({
    id: 'T2-F05-02',
    tier: 2,
    features: [5],
    area: 'A2',
    properties: ['postcondition'],
    profile: 'DIRECT-FAST',
    title: 'Active Sword Beam clears immediately (active_projectiles === 0) upon crossing screen edge',
    run({ host, wasmModule }) {
      const h = host.init(507);
      acquireWoodenSword(host, h, { wasmModule });
      walkTo(host, h, 224, 144, { maxFrames: 160, tolerance: 8 });
      // Face left and fire full-HP beam, then immediately cross east border.
      stepFrames(host, h, 1, BTN.LEFT);
      stepFrames(host, h, 2, BTN.A);
      assert(readTel(host, h).t.activeProjectiles >= 1, 'Sword beam launched before crossing');
      const res = scrollToNeighbor(host, h, DIR.RIGHT, { verifyHud: false });
      assert(res.crossed, 'crossed to I-8');
      assertEqual(res.t.activeProjectiles, 0, 'projectiles cleared on arrival');
    },
  });

  registry.define({
    id: 'T2-F05-03',
    tier: 2,
    features: [5],
    area: 'A2',
    properties: ['liveness'],
    profile: 'DIRECT-FAST',
    title: '10 rapid back-and-forth edge crossings (H-8 <-> I-8 and H-8 <-> H-7) complete with zero softlock',
    run({ host, wasmModule }) {
      const h = host.init(508);
      bootToOverworld(host, h, { name: 'LINK', wasmModule });
      for (let i = 0; i < 3; i++) {
        assert(scrollToNeighbor(host, h, DIR.RIGHT, { verifyHud: false }).crossed, `E#${i}`);
        assert(scrollToNeighbor(host, h, DIR.LEFT, { verifyHud: false }).crossed, `W#${i}`);
      }
      for (let i = 0; i < 2; i++) {
        assert(scrollToNeighbor(host, h, DIR.UP, { verifyHud: false }).crossed, `N#${i}`);
        assert(scrollToNeighbor(host, h, DIR.DOWN, { verifyHud: false }).crossed, `S#${i}`);
      }
      assertEqual(readTel(host, h).t.screenId, OVERWORLD_START_SCREEN, 'back on H-8 after 10 scrolls');
    },
  });

  registry.define({
    id: 'T2-F05-04',
    tier: 2,
    features: [5],
    area: 'A2',
    properties: ['invariant'],
    profile: 'DIRECT-FAST',
    title: 'Scrolling off enemy-populated I-8 preserves stationary HUD, full 64+-2f pan, and Link invulnerability',
    run({ host, wasmModule }) {
      const h = host.init(509);
      bootToOverworld(host, h, { name: 'LINK', wasmModule });
      const toI8 = scrollToNeighbor(host, h, DIR.RIGHT, { verifyHud: false });
      assert(toI8.crossed && toI8.toScreen === LANDMARKS.EAST_START_I8, 'entered enemy-populated I-8');
      assert(readTel(host, h).t.activeEnemies >= 2, 'I-8 must contain live enemies before scroll test');
      // Approach interior enemies on I-8 briefly while enemies/rocks are active, then scroll West back to H-8.
      walkTo(host, h, 48, 144, { maxFrames: 70, tolerance: 12 });
      stepFrames(host, h, 24, BTN.NONE);
      assert(readTel(host, h).t.hpHalf > 0 && readTel(host, h).t.activeEnemies >= 1, 'Enemies live prior to scroll');
      const res = scrollToNeighbor(host, h, DIR.LEFT, { verifyHud: true });
      assert(res.crossed && res.toScreen === OVERWORLD_START_SCREEN, 'scrolled from I-8 back to H-8');
      assertRange(res.scrollFrames, 62, 66, 'T2-F05-04 observed authentic multi-frame H-scroll');
      assert(res.hudUnchanged && res.pfChanged, 'HUD stayed pixel-identical while playfield panned');
      assert(!res.hpDroppedDuringScroll, 'Link remained invulnerable during every scroll frame');
      assertEqual(res.t.activeProjectiles, 0, 'Enemy projectiles cleared upon completing scroll');
    },
  });

  registry.define({
    id: 'T2-F05-05',
    tier: 2,
    features: [5],
    area: 'A2',
    properties: ['transition'],
    profile: 'NAV-MEDIUM',
    title: 'Dungeon doorway auto-walk clears active room projectiles and resets Clock freeze across L2 room transition',
    run({ host, checkpoints }) {
      const h = host.init(510);
      checkpoints.loadInto(host, h, 'CP_WHITE_SWORD', CHECKPOINT_BUILDERS.CP_WHITE_SWORD);
      const { potionBItemId } = checkpoints.getMeta('CP_WHITE_SWORD');
      // Hunt a Clock drop from drop-eligible Group-B/C Ropes & Goriyas inside Q1 Level 2.
      for (let attempt = 0; attempt < 16 && !readTel(host, h).t.clockActive; attempt++) {
        if (readTel(host, h).t.hpHalf < readTel(host, h).t.maxHpHalf) {
          navigateOverworld(host, h, LANDMARKS.FAIRY_J4);
          healAtFairyFountain(host, h);
        }
        enterQ1Dungeon(host, h, LANDMARKS.Q1_L2_M4, 2);
        const farmClockInRoom = () => {
          const cur0 = readTel(host, h).t;
          if (cur0.clockActive) return true;
          if (cur0.activeEnemies === 0) return false;
          for (let k = 0; k < 6 && readTel(host, h).t.activeEnemies > 0 && !readTel(host, h).t.clockActive; k++) {
            const fA = host.renderRgba(h).pixels;
            stepFrames(host, h, 2, BTN.NONE);
            const fB = host.renderRgba(h).pixels;
            const cur = readTel(host, h).t;
            const cents = detectMovingCentroids(fA, fB, cur.linkX, cur.linkY);
            combatMicroBot(host, h, { maxFrames: 240, targetKills: 1, potionBItemId: potionBItemId ?? 0 });
            if (cents.length > 0) {
              walkTo(host, h, Math.max(32, Math.min(208, cents[0].x - 8)), Math.max(96, Math.min(192, cents[0].y - 8)), {
                maxFrames: 70,
                tolerance: 10,
              });
            }
          }
          return readTel(host, h).t.clockActive;
        };
        // Visit r59 (E), r50 (N from r58), r51 (E), r52 (E), r44 (N), r45 (E), r37 (N) — strictly avoids Compass (r36)!
        if (scrollToNeighbor(host, h, DIR.RIGHT, { verifyHud: false }).crossed && !farmClockInRoom()) {
          scrollToNeighbor(host, h, DIR.LEFT, { verifyHud: false });
          if (scrollToNeighbor(host, h, DIR.UP, { verifyHud: false }).crossed && !farmClockInRoom()) {
            if (scrollToNeighbor(host, h, DIR.RIGHT, { verifyHud: false }).crossed && !farmClockInRoom()) {
              if (scrollToNeighbor(host, h, DIR.RIGHT, { verifyHud: false }).crossed && !farmClockInRoom()) {
                if (scrollToNeighbor(host, h, DIR.UP, { verifyHud: false }).crossed && !farmClockInRoom()) {
                  if (scrollToNeighbor(host, h, DIR.RIGHT, { verifyHud: false }).crossed && !farmClockInRoom()) {
                    if (scrollToNeighbor(host, h, DIR.UP, { verifyHud: false }).crossed) {
                      farmClockInRoom();
                    }
                  }
                }
              }
            }
          }
        }
        if (!readTel(host, h).t.clockActive) {
          exploreDungeonForGoal(host, h, (cur) => cur.mode === MODE.OVERWORLD, {
            maxRooms: 16,
            clearEnemies: false,
            avoidExitSouthFromEntry: false,
          });
        }
      }
      assert(readTel(host, h).t.clockActive && readTel(host, h).t.mode === MODE.DUNGEON, 'Clock active inside Level 2');
      stepFrames(host, h, 24, BTN.NONE);
      pulseButton(host, h, BTN.A, 2, 2);
      let doorRes = null;
      for (const dir of [DIR.LEFT, DIR.DOWN, DIR.UP, DIR.RIGHT]) {
        const probe = scrollToNeighbor(host, h, dir, { verifyHud: true, maxSeekFrames: 160 });
        if (probe.crossed && probe.t.mode === MODE.DUNGEON) {
          doorRes = probe;
          break;
        }
      }
      assert(doorRes !== null, 'Failed to cross open dungeon doorway from clocked L2 room');
      assert(
        doorRes.scrollFrames >= 40 && doorRes.hudUnchanged,
        `Multi-frame dungeon doorway scroll preserved HUD (scrollFrames=${doorRes.scrollFrames}, hudUnchanged=${doorRes.hudUnchanged})`
      );
      assert(!doorRes.t.clockActive, 'Dungeon doorway scroll cleared clock_active 1 -> 0');
      assertEqual(doorRes.t.activeProjectiles, 0, 'Dungeon doorway scroll cleared active projectiles');
      assertRange(doorRes.t.linkX, 32, 208, 'Dungeon doorway auto-walked Link inside 12x7 X');
      assertRange(doorRes.t.linkY, 96, 192, 'Dungeon doorway auto-walked Link inside 12x7 Y');
    },
  });
}
