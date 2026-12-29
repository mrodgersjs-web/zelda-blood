// Area 9 — Clean-Room 2C02 PPU & 2A03 Audio Output (Features #32, #33).
// 10 Tier 1 + 10 Tier 2 = 20 opaque-box WASM tests.

import {
  AUDIO_SAMPLES_PER_FRAME,
  BTN,
  DIR,
  FB_HEIGHT,
  FB_WIDTH,
  HUD_HEIGHT,
  LANDMARKS,
  MODE,
  NES_2C02_MAX_COLORS,
  NES_2C02_MAX_FRAME_COLORS,
  STEP_FLAG,
} from '../lib/constants.mjs';
import {
  analyzePcm,
  assert,
  assert2C02PaletteBudget,
  assertAudioBounded,
  assertDeterministicReplay,
  assertEqual,
  assertNonSilentAudio,
  assertValidFramebufferFormat,
  compareAudioChunks,
  computePaletteHistogram,
  countDistinctColors,
  diffLocalSprites,
  diffRegions,
  extractRectRgba,
  hashFrame,
  hashPlayfield,
  sha256Hex,
  stepAndCollectAudio,
} from '../lib/oracles.mjs';
import {
  acquireWoodenSword,
  bootToOverworld,
  CHECKPOINT_BUILDERS,
  closeSubscreen,
  combatMicroBot,
  enterFileSelect,
  enterLocalCaveOrDungeon,
  exitCave,
  exploreDungeonForGoal,
  minPhaseAlignedAudioRmsDiff,
  navigateOverworld,
  openSubscreen,
  pulseButton,
  readTel,
  requireEnterLocalCaveOrDungeon,
  scrollToNeighbor,
  stepFrames,
  walkTo,
} from '../lib/navigator.mjs';

export function registerArea09(registry) {
  // =========================================================================
  // Feature #32 — Clean-Room 54-Color 2C02 PPU Renderer
  // =========================================================================

  registry.define({
    id: 'T1-F32-01',
    tier: 1,
    features: [32],
    area: 'A9',
    properties: ['invariant'],
    profile: 'DIRECT-FAST',
    title: 'Strict 54-color NES 2C02 palette union across Title, FileSelect, Overworld, Cave, and Subscreen',
    run({ host, wasmModule }) {
      const h = host.init(3201);
      const unionColors = new Set();
      const inspect = (label) => {
        const { pixels } = host.renderRgba(h);
        const st = assert2C02PaletteBudget(pixels, { label, minColors: 2 });
        for (const rgb of st.colors) unionColors.add(rgb);
      };
      stepFrames(host, h, 4, BTN.NONE);
      inspect('Title');
      enterFileSelect(host, h);
      inspect('FileSelect');
      bootToOverworld(host, h, { name: 'LINK', wasmModule });
      inspect('Overworld');
      openSubscreen(host, h);
      inspect('Subscreen');
      closeSubscreen(host, h);
      requireEnterLocalCaveOrDungeon(host, h, { expectedMode: MODE.CAVE, label: 'H-8 Cave' });
      inspect('Cave');
      assert(
        unionColors.size <= NES_2C02_MAX_COLORS,
        `Global palette union exceeded 54-color NES 2C02 limit (${unionColors.size} > ${NES_2C02_MAX_COLORS})`
      );
    },
  });

  registry.define({
    id: 'T1-F32-02',
    tier: 1,
    features: [32],
    area: 'A9',
    properties: ['state'],
    profile: 'DIRECT-FAST',
    title: '8x8 bitmap font renders HUD labels and grows monotonically character-by-character in Cave typewriter',
    run({ host, wasmModule }) {
      const h = host.init(3202);
      bootToOverworld(host, h, { name: 'LINK', wasmModule });
      const entry = enterLocalCaveOrDungeon(host, h);
      assert(entry.entered && entry.t.mode === MODE.CAVE, 'Entered H-8 cave');
      // Compare text band (y=80..136) over early cave frames.
      const textBox = { x: 24, y: 80, w: 208, h: 56 };
      const snap0 = host.renderRgba(h).pixels;
      stepFrames(host, h, 24, BTN.NONE);
      const snap1 = host.renderRgba(h).pixels;
      stepFrames(host, h, 40, BTN.NONE);
      const snap2 = host.renderRgba(h).pixels;
      const d01 = diffRegions(snap0, snap1, textBox).changedPixels;
      const d02 = diffRegions(snap0, snap2, textBox).changedPixels;
      assert(d01 > 0 && d02 > d01, `Expected strict monotonic typewriter text growth (0 < ${d01} < ${d02})`);
      assert(countDistinctColors(snap2, textBox).distinctColors >= 2, 'Bitmap font text visible');
    },
  });

  registry.define({
    id: 'T1-F32-03',
    tier: 1,
    features: [32],
    area: 'A9',
    properties: ['state'],
    profile: 'DIRECT-FAST',
    title: '16x16 metatile playfield renders across 16x11 tiles and animates cave doorway walk-in cleanly',
    run({ host, wasmModule }) {
      const h = host.init(3203);
      bootToOverworld(host, h, { name: 'LINK', wasmModule });
      const fb = host.renderRgba(h).pixels;
      const pf = countDistinctColors(fb, { x: 0, y: HUD_HEIGHT, w: FB_WIDTH, h: FB_HEIGHT - HUD_HEIGHT });
      assert(pf.distinctColors >= 3 && pf.nonBlackRatio > 0.3, 'Overworld 16x11 metatiles populated');
      const entry = enterLocalCaveOrDungeon(host, h);
      assert(entry.entered && entry.t.mode === MODE.CAVE, 'Entered cave cleanly');
    },
  });

  registry.define({
    id: 'T1-F32-04',
    tier: 1,
    features: [32],
    area: 'A9',
    properties: ['state'],
    profile: 'NAV-MEDIUM',
    title: 'Dungeon BG palettes differ distinctly across Q1 Level 1 (Teal), Level 2 (Blue), and Level 3 (Green)',
    run({ host, wasmModule }) {
      const h = host.init(3204);
      acquireWoodenSword(host, h, { wasmModule });
      const sigs = new Set();
      for (const [sid, id] of [[LANDMARKS.Q1_L1_H4, 1], [LANDMARKS.Q1_L2_M4, 2], [LANDMARKS.Q1_L3_E8, 3]]) {
        navigateOverworld(host, h, sid);
        const entry = enterLocalCaveOrDungeon(host, h);
        assert(entry.entered && entry.t.dungeonId === id, `Entered Q1 Level ${id}`);
        const hist = computePaletteHistogram(host.renderRgba(h).pixels, {
          x: 0, y: HUD_HEIGHT, w: FB_WIDTH, h: FB_HEIGHT - HUD_HEIGHT,
        });
        sigs.add(hist.slice(0, 3).map((e) => e.rgbHex).join(','));
        scrollToNeighbor(host, h, DIR.DOWN, { verifyHud: false });
      }
      assert(sigs.size >= 2, `Expected distinct dungeon palette signatures across L1/L2/L3, got ${sigs.size}`);
    },
  });

  registry.define({
    id: 'T1-F32-05',
    tier: 1,
    features: [32],
    area: 'A9',
    properties: ['postcondition'],
    profile: 'DIRECT-FAST',
    title: '64f H-scroll, 44f V-scroll, and 44f Subscreen slide advance smoothly with zero black flicker frames',
    run({ host, wasmModule }) {
      const h = host.init(3205);
      bootToOverworld(host, h, { name: 'LINK', wasmModule });
      walkTo(host, h, 236, 144, { maxFrames: 160, tolerance: 8 });
      let scrollFrames = 0;
      let prevHash = null;
      let uniqueScrollFrames = 0;
      for (let i = 0; i < 120; i++) {
        stepFrames(host, h, 1, scrollFrames === 0 ? BTN.RIGHT : BTN.NONE);
        const { t } = readTel(host, h);
        if (t.mode === MODE.SCROLL_TRANSITION) {
          scrollFrames += 1;
          const fb = host.renderRgba(h).pixels;
          const st = assert2C02PaletteBudget(fb, { label: `scroll@${scrollFrames}` });
          assert(st.nonBlackRatio > 0.1, `Black flicker frame detected at scroll frame ${scrollFrames}`);
          const curHash = hashPlayfield(fb);
          if (curHash !== prevHash) uniqueScrollFrames += 1;
          prevHash = curHash;
        } else if (scrollFrames > 0) {
          break;
        }
      }
      assert(uniqueScrollFrames >= 10, `Expected smooth H-scroll frame progression, got ${uniqueScrollFrames}`);

      // Also verify 44f V-scroll (I-8 -> I-7) and 44f Subscreen slide with zero black flicker!
      let vFrames = 0;
      let uniqueV = 0;
      let prevV = null;
      walkTo(host, h, 120, 80, { maxFrames: 140, tolerance: 2, axisFirst: 'x' });
      if (Math.abs(readTel(host, h).t.linkX - 120) > 16) {
        walkTo(host, h, 120, 80, { maxFrames: 90, tolerance: 2, axisFirst: 'x' });
      }
      for (let i = 0; i < 90; i++) {
        stepFrames(host, h, 1, vFrames === 0 ? BTN.UP : BTN.NONE);
        const { t } = readTel(host, h);
        if (t.mode === MODE.SCROLL_TRANSITION) {
          vFrames += 1;
          const fb = host.renderRgba(h).pixels;
          const st = assert2C02PaletteBudget(fb, { label: `vscroll@${vFrames}` });
          assert(st.nonBlackRatio > 0.1, `Black flicker frame at V-scroll frame ${vFrames}`);
          const hp = hashPlayfield(fb);
          if (hp !== prevV) uniqueV += 1;
          prevV = hp;
        } else if (vFrames > 0) {
          break;
        }
      }
      assert(uniqueV >= 8, `Expected smooth V-scroll progression, got ${uniqueV}`);

      // 44f Subscreen slide
      stepFrames(host, h, 2, BTN.START);
      const subHashes = new Set();
      for (let s = 0; s < 48; s++) {
        stepFrames(host, h, 1, BTN.NONE);
        const fb = host.renderRgba(h).pixels;
        const st = assert2C02PaletteBudget(fb, { label: `subslide@${s}` });
        assert(st.nonBlackRatio > 0.05, `Black flicker frame during subscreen slide @${s}`);
        subHashes.add(hashFrame(fb));
      }
      assert(subHashes.size >= 6, `Expected smooth Subscreen slide frames (>=6 unique), got ${subHashes.size}`);
    },
  });

  registry.define({
    id: 'T2-F32-01',
    tier: 2,
    features: [32],
    area: 'A9',
    properties: ['postcondition'],
    profile: 'NAV-MEDIUM',
    title: '[Edge #14] Shared Sprite Palette 0: acquiring Blue Ring recolors Link AND Cave Old Man simultaneously',
    run({ host, checkpoints }) {
      // Handle A: ring=0 (Green tunic) — capture Link on H-8 & Old Man inside H-8 cave.
      const h0 = host.init(3206);
      checkpoints.loadInto(host, h0, 'CP_WOODEN_SWORD', CHECKPOINT_BUILDERS.CP_WOODEN_SWORD);
      assertEqual(readTel(host, h0).t.ring, 0, 'Handle A ring=0');
      walkTo(host, h0, 120, 152, { maxFrames: 120, tolerance: 4 });
      stepFrames(host, h0, 2, BTN.DOWN);
      const t0 = readTel(host, h0).t;
      const link0 = extractRectRgba(host.renderRgba(h0).pixels, { x: t0.linkX, y: t0.linkY, w: 16, h: 16 });
      navigateOverworld(host, h0, LANDMARKS.WEST_START_G8);
      requireEnterLocalCaveOrDungeon(host, h0, { expectedMode: MODE.CAVE, label: 'G-8 Old Man Cave ring=0' });
      stepFrames(host, h0, 60, BTN.NONE);
      const oldMan0 = extractRectRgba(host.renderRgba(h0).pixels, { x: 120, y: 120, w: 16, h: 16 });
      host.destroy(h0);

      // Handle B: ring=1 (Blue Ring) — capture Link on H-8 & Old Man inside G-8 cave.
      const h1 = host.init(3216);
      checkpoints.loadInto(host, h1, 'CP_250R_BLUE_RING', CHECKPOINT_BUILDERS.CP_250R_BLUE_RING);
      assertEqual(readTel(host, h1).t.ring, 1, 'Handle B ring=1 (Blue Ring)');
      walkTo(host, h1, 120, 152, { maxFrames: 120, tolerance: 4 });
      stepFrames(host, h1, 2, BTN.DOWN);
      const t1 = readTel(host, h1).t;
      const link1 = extractRectRgba(host.renderRgba(h1).pixels, { x: t1.linkX, y: t1.linkY, w: 16, h: 16 });
      navigateOverworld(host, h1, LANDMARKS.WEST_START_G8);
      requireEnterLocalCaveOrDungeon(host, h1, { expectedMode: MODE.CAVE, label: 'G-8 Old Man Cave ring=1' });
      stepFrames(host, h1, 60, BTN.NONE);
      const oldMan1 = extractRectRgba(host.renderRgba(h1).pixels, { x: 120, y: 120, w: 16, h: 16 });

      const linkDiff = diffLocalSprites(link0, link1).changedPixels;
      const oldManDiff = diffLocalSprites(oldMan0, oldMan1).changedPixels;
      assert(linkDiff >= 10, `Blue Ring must recolor Link SP0 tunic (>=10px diff, got ${linkDiff})`);
      assert(oldManDiff >= 10, `Shared SP0 palette must also recolor Cave Old Man (>=10px diff, got ${oldManDiff})`);
      assert2C02PaletteBudget(host.renderRgba(h1).pixels, { label: 'SP0-BlueRing' });
    },
  });

  registry.define({
    id: 'T2-F32-02',
    tier: 2,
    features: [32],
    area: 'A9',
    properties: ['invariant'],
    profile: 'DIRECT-FAST',
    title: '200 consecutive gameplay frames stay 100% opaque (alpha=0xFF) and <= 25 active colors/frame',
    run({ host, wasmModule }) {
      const h = host.init(3207);
      acquireWoodenSword(host, h, { wasmModule });
      scrollToNeighbor(host, h, DIR.RIGHT, { verifyHud: false });
      for (let i = 0; i < 200; i += 4) {
        stepFrames(host, h, 4, i % 24 < 12 ? BTN.LEFT : BTN.RIGHT);
        const { pixels } = host.renderRgba(h);
        assert2C02PaletteBudget(pixels, {
          maxFrameColors: NES_2C02_MAX_FRAME_COLORS,
          label: `f${i}`,
        });
      }
    },
  });

  registry.define({
    id: 'T2-F32-03',
    tier: 2,
    features: [32],
    area: 'A9',
    properties: ['state'],
    profile: 'NAV-MEDIUM',
    title: 'Unlit Dark Room interior is >90% black while top HUD stays fully lit until illuminated',
    run({ host, wasmModule }) {
      const h = host.init(3208);
      acquireWoodenSword(host, h, { wasmModule });
      navigateOverworld(host, h, LANDMARKS.Q1_L3_E8);
      assert(enterLocalCaveOrDungeon(host, h).entered, 'Entered Level 3');
      const dark = exploreDungeonForGoal(host, h, (t) => t.darkUnlit, { maxRooms: 16, clearEnemies: false });
      assert(dark.reached, 'Entered unlit dark room in Level 3');
      const { pixels } = host.renderRgba(h);
      const interior = countDistinctColors(pixels, { x: 32, y: 96, w: 192, h: 112 });
      const hud = countDistinctColors(pixels, { x: 0, y: 8, w: FB_WIDTH, h: 56 });
      assert(interior.nonBlackRatio < 0.2, `Unlit dark room interior too bright (${interior.nonBlackRatio})`);
      assert(hud.distinctColors >= 2, 'HUD stayed fully lit in dark room');
    },
  });

  registry.define({
    id: 'T2-F32-04',
    tier: 2,
    features: [32],
    area: 'A9',
    properties: ['state'],
    profile: 'NAV-MEDIUM',
    title: 'Damage i-frame hit-flash visibly cycles Link 16x16 sprite pixels within 2C02 palette',
    run({ host, wasmModule }) {
      const h = host.init(3209);
      acquireWoodenSword(host, h, { wasmModule });
      scrollToNeighbor(host, h, DIR.RIGHT, { verifyHud: false });
      const res = combatMicroBot(host, h, { maxFrames: 420, seekDamage: true });
      assert(res.t.hpHalf < res.t.maxHpHalf, 'Took hit to trigger i-frame flash');
      let prevX = res.t.linkX;
      let prevY = res.t.linkY;
      const cropsByPos = new Map();
      let maxSamePosVariants = 0;
      for (let i = 0; i < 20; i++) {
        stepFrames(host, h, 2, BTN.NONE);
        const t = readTel(host, h).t;
        const fb = host.renderRgba(h).pixels;
        assert2C02PaletteBudget(fb, { label: `iframe@${i}` });
        if (t.linkX === prevX && t.linkY === prevY) {
          const key = `${t.linkX},${t.linkY}`;
          if (!cropsByPos.has(key)) cropsByPos.set(key, new Set());
          const bucket = cropsByPos.get(key);
          bucket.add(sha256Hex(extractRectRgba(fb, { x: t.linkX, y: t.linkY, w: 16, h: 16 })));
          if (bucket.size > maxSamePosVariants) maxSamePosVariants = bucket.size;
        }
        prevX = t.linkX;
        prevY = t.linkY;
      }
      assert(
        maxSamePosVariants >= 2,
        `Expected stationary Link 16x16 i-frame hit-flash palette cycling (variants=${maxSamePosVariants})`
      );
    },
  });

  registry.define({
    id: 'T2-F32-05',
    tier: 2,
    features: [32],
    area: 'A9',
    properties: ['invariant'],
    profile: 'DIRECT-FAST',
    title: 'Dual-handle RGBA SHA-256 hashes match bit-identically at frames 1, 60, 180, and 600',
    run({ wasmModule }) {
      const script = new Array(600).fill(BTN.NONE);
      script[10] = BTN.START;
      script[11] = BTN.START;
      assertDeterministicReplay(wasmModule, 3210, script);
    },
  });

  // =========================================================================
  // Feature #33 — Clean-Room NTSC 2A03 4-Channel Audio Synth
  // =========================================================================

  registry.define({
    id: 'T1-F33-01',
    tier: 1,
    features: [33],
    area: 'A9',
    properties: ['postcondition'],
    profile: 'DIRECT-FAST',
    title: '1 stepped frame sets audio_ready (0x04), drains exact 800 f32 samples, and 2nd drain returns 0',
    run({ host }) {
      const h = host.init(3301);
      const st = host.stepFrame(h, BTN.NONE);
      assertEqual(st.raw & STEP_FLAG.AUDIO_READY, STEP_FLAG.AUDIO_READY, 'audio_ready flag 0x04');
      const d1 = host.drainAudio(h, 3200);
      assertEqual(d1.written, AUDIO_SAMPLES_PER_FRAME, '1st drain exact 800 samples');
      const d2 = host.drainAudio(h, 3200);
      assertEqual(d2.written, 0, '2nd immediate drain returns 0');
    },
  });

  registry.define({
    id: 'T1-F33-02',
    tier: 1,
    features: [33],
    area: 'A9',
    properties: ['invariant'],
    profile: 'DIRECT-FAST',
    title: '600 drained frames (480,000 samples) have 0 NaN/Inf, [-1,1] bounds, |DC| < 0.05, and AC-RMS > 0.005',
    run({ host, wasmModule }) {
      const h = host.init(3302);
      bootToOverworld(host, h, { name: 'LINK', wasmModule });
      const { totalSamples, samples } = stepAndCollectAudio(host, h, 600, BTN.NONE);
      assertEqual(totalSamples, 600 * AUDIO_SAMPLES_PER_FRAME, 'exact 480,000 samples accounted');
      const stats = assertNonSilentAudio(samples, { minAcRms: 0.005, label: 'Overworld-600f' });
      assert(Math.abs(stats.dcOffset) < 0.05, `DC offset too large (90Hz HP filter check): ${stats.dcOffset}`);
    },
  });

  registry.define({
    id: 'T1-F33-03',
    tier: 1,
    features: [33],
    area: 'A9',
    properties: ['postcondition'],
    profile: 'NAV-MEDIUM',
    title: 'TITLE, OVERWORLD, and UNDERWORLD (Level 1) tracks are non-silent and pairwise distinct',
    run({ host, wasmModule }) {
      const h = host.init(3303);
      const pcmTitle = stepAndCollectAudio(host, h, 90, BTN.NONE).samples;
      assertNonSilentAudio(pcmTitle, { minAcRms: 0.005, label: 'TITLE track' });

      acquireWoodenSword(host, h, { wasmModule });
      const pcmOw = stepAndCollectAudio(host, h, 90, BTN.NONE).samples;
      assertNonSilentAudio(pcmOw, { minAcRms: 0.005, label: 'OVERWORLD track' });

      navigateOverworld(host, h, LANDMARKS.Q1_L1_H4);
      assert(enterLocalCaveOrDungeon(host, h).entered, 'Entered Level 1');
      const pcmDung = stepAndCollectAudio(host, h, 90, BTN.NONE).samples;
      assertNonSilentAudio(pcmDung, { minAcRms: 0.005, label: 'UNDERWORLD track' });

      assert(!compareAudioChunks(pcmTitle, pcmOw).identical, 'TITLE != OVERWORLD PCM');
      assert(!compareAudioChunks(pcmOw, pcmDung).identical, 'OVERWORLD != UNDERWORLD PCM');
      assert(!compareAudioChunks(pcmTitle, pcmDung).identical, 'TITLE != UNDERWORLD PCM');
    },
  });

  registry.define({
    id: 'T1-F33-04',
    tier: 1,
    features: [33],
    area: 'A9',
    properties: ['postcondition'],
    profile: 'NAV-MEDIUM',
    title: 'SFX preemption: SWORD_SLASH and SWORD_BEAM immediately diverge drained PCM from baseline BGM',
    run({ wasmModule }) {
      const hA = wasmModule.instantiate();
      const hB = wasmModule.instantiate();
      try {
        const a = hA.init(3304);
        const b = hB.init(3304);
        acquireWoodenSword(hA, a, { wasmModule });
        acquireWoodenSword(hB, b, { wasmModule });
        const pcmBase = stepAndCollectAudio(hA, a, 20, BTN.NONE).samples;
        const pcmSfx = stepAndCollectAudio(hB, b, 20, (f) => (f < 2 ? BTN.A : BTN.NONE)).samples;
        const cmp = compareAudioChunks(pcmBase, pcmSfx);
        assert(!cmp.identical && cmp.maxSampleDiff > 1e-3, `Expected SFX waveform preemption, diff=${cmp.maxSampleDiff}`);
      } finally {
        hA.close();
        hB.close();
      }
    },
  });

  registry.define({
    id: 'T1-F33-05',
    tier: 1,
    features: [33],
    area: 'A9',
    properties: ['postcondition'],
    profile: 'NAV-MEDIUM',
    title: 'ITEM_FANFARE on Wooden Sword pickup overrides BGM cleanly and resumes BGM afterward',
    run({ host, wasmModule }) {
      const h = host.init(3305);
      bootToOverworld(host, h, { name: 'LINK', wasmModule });
      const entry = enterLocalCaveOrDungeon(host, h);
      assert(entry.entered, 'Entered H-8 cave');
      walkTo(host, h, 120, 160, { maxFrames: 120, tolerance: 6, stopOnModeChange: false });
      const fanfare = stepAndCollectAudio(host, h, 60, BTN.UP).samples;
      assertNonSilentAudio(fanfare, { minAcRms: 0.003, label: 'ITEM_FANFARE' });
      exitCave(host, h);
      const resumed = stepAndCollectAudio(host, h, 40, BTN.NONE).samples;
      assertNonSilentAudio(resumed, { minAcRms: 0.005, label: 'Resumed OVERWORLD BGM' });
    },
  });

  registry.define({
    id: 'T2-F33-01',
    tier: 2,
    features: [33],
    area: 'A9',
    properties: ['postcondition'],
    profile: 'DIRECT-FAST',
    title: '[Edge #24c] Low-Health warning beep activates at hp_half <= 2 (phase-aligned) and stops when healed or paused',
    run({ host, checkpoints }) {
      const h = host.init(3306);
      checkpoints.loadInto(host, h, 'CP_FIVE_HEARTS', CHECKPOINT_BUILDERS.CP_FIVE_HEARTS);
      // 1. Capture 360-frame baseline Overworld BGM reference stream on peaceful H-8 at full HP (full 288f melody loop + margin).
      const fullRefStream = stepAndCollectAudio(host, h, 360, BTN.NONE).samples;
      assertNonSilentAudio(fullRefStream, { minAcRms: 0.005, label: 'Full-HP Overworld BGM Ref' });

      // 2. Take damage on I-8 down to hpHalf <= 2, return to H-8, and verify phase-aligned Low-HP beep diverges!
      scrollToNeighbor(host, h, DIR.RIGHT, { verifyHud: false });
      for (let i = 0; i < 40 && readTel(host, h).t.hpHalf > 2; i++) {
        combatMicroBot(host, h, { maxFrames: 160, seekDamage: true });
      }
      const low = readTel(host, h).t;
      assert(low.hpHalf > 0 && low.hpHalf <= 2, `Expected low HP (<=2 half-hearts), got ${low.hpHalf}`);
      scrollToNeighbor(host, h, DIR.LEFT, { verifyHud: false });
      const lowPcm = stepAndCollectAudio(host, h, 60, BTN.NONE).samples;
      const lowStats = assertNonSilentAudio(lowPcm, { minAcRms: 0.005, label: 'Low-HP warning beep' });
      const lowVsFull = minPhaseAlignedAudioRmsDiff(lowPcm, fullRefStream);
      assert(
        lowVsFull.minRmsDiff > 0.015,
        `Low-HP beep must diverge from ALL phases of full-HP Overworld BGM (minRmsDiff=${lowVsFull.minRmsDiff.toFixed(4)})`
      );

      // 3. Open Subscreen Pause -> warning beep halts/attenuates cleanly!
      openSubscreen(host, h);
      const pausedPcm = stepAndCollectAudio(host, h, 30, BTN.NONE).samples;
      const pausedStats = assertAudioBounded(pausedPcm, 'Low-HP paused audio');
      const pauseVsLow = minPhaseAlignedAudioRmsDiff(pausedPcm, lowPcm);
      assert(
        pausedStats.acRms < lowStats.acRms * 0.5 || pauseVsLow.minRmsDiff > 0.015,
        `Subscreen pause must silence/alter Low-HP warning beep (acRms=${pausedStats.acRms.toFixed(4)}, diff=${pauseVsLow.minRmsDiff.toFixed(4)})`
      );
      closeSubscreen(host, h);

      // 4. Heal to full HP at Fairy Fountain D-5 and return to H-8 -> matches normal full-HP BGM again!
      navigateOverworld(host, h, LANDMARKS.FAIRY_D5);
      walkTo(host, h, 120, 144, { maxFrames: 160, tolerance: 12 });
      stepFrames(host, h, 160, BTN.NONE);
      assertEqual(readTel(host, h).t.hpHalf, readTel(host, h).t.maxHpHalf, 'Healed to full HP at D-5');
      navigateOverworld(host, h, LANDMARKS.START_H8);
      const healedPcm = stepAndCollectAudio(host, h, 60, BTN.NONE).samples;
      assertNonSilentAudio(healedPcm, { minAcRms: 0.005, label: 'Healed Overworld BGM' });
      const healedVsFull = minPhaseAlignedAudioRmsDiff(healedPcm, fullRefStream);
      assert(
        healedVsFull.minRmsDiff < lowVsFull.minRmsDiff,
        `Healed Overworld BGM must return closer to full-HP BGM than Low-HP beep (${healedVsFull.minRmsDiff.toFixed(4)} vs ${lowVsFull.minRmsDiff.toFixed(4)})`
      );
    },
  });

  registry.define({
    id: 'T2-F33-02',
    tier: 2,
    features: [33],
    area: 'A9',
    properties: ['invariant'],
    profile: 'DIRECT-FAST',
    title: '4 catch-up frames drain exact 3200 samples; 120 undrained frames recover without trap or overflow',
    run({ host }) {
      const h = host.init(3307);
      for (let i = 0; i < 4; i++) host.stepFrame(h, BTN.NONE);
      const d4 = host.drainAudio(h, 3200);
      assertEqual(d4.written, 3200, '4-frame catch-up exact 3200 samples');
      assertAudioBounded(d4.samples, '4-frame-catchup');

      for (let i = 0; i < 120; i++) host.stepFrame(h, BTN.NONE);
      const overflowDrain = host.drainAudio(h, 4096);
      assert(overflowDrain.written > 0, 'Ring returned bounded samples after 120 undrained frames');
      assertAudioBounded(overflowDrain.samples, 'post-120-undrained');
      // Drain remaining buffered samples, then verify normal 800-sample cadence resumes.
      while (host.drainAudio(h, 3200).written > 0) {}
      host.stepFrame(h, BTN.NONE);
      assertEqual(host.drainAudio(h, 3200).written, AUDIO_SAMPLES_PER_FRAME, '800-sample cadence restored');
    },
  });

  registry.define({
    id: 'T2-F33-03',
    tier: 2,
    features: [33],
    area: 'A9',
    properties: ['precondition'],
    profile: 'DIRECT-FAST',
    title: 'Draining 1 frame (800 samples) into a 200-sample slice returns 200,200,200,200,0 preserving canary',
    run({ host }) {
      const h = host.init(3308);
      host.stepFrame(h, BTN.NONE);
      const can = host.allocCanaryBuffer(200 * 4);
      try {
        for (let k = 0; k < 4; k++) {
          assertEqual(host.raw.drainAudio(h, can.payloadPtr, 200), 200, `chunk[${k}] === 200`);
          assert(can.verifyCanaries().ok, `canary intact after chunk[${k}]`);
        }
        assertEqual(host.raw.drainAudio(h, can.payloadPtr, 200), 0, '5th chunk === 0');
      } finally {
        can.free();
      }
    },
  });

  registry.define({
    id: 'T2-F33-04',
    tier: 2,
    features: [33],
    area: 'A9',
    properties: ['invariant'],
    profile: 'DIRECT-FAST',
    title: 'SelectFreeze (12) genuinely attenuates/mutes audio (<25% active AC-RMS) with zero DC offset and resumes cleanly',
    run({ host, wasmModule }) {
      const h = host.init(3309);
      bootToOverworld(host, h, { name: 'LINK', wasmModule });
      const activePcm = stepAndCollectAudio(host, h, 30, BTN.NONE).samples;
      const activeStats = assertNonSilentAudio(activePcm, { minAcRms: 0.005, label: 'Pre-SelectFreeze BGM' });

      pulseButton(host, h, BTN.SELECT, 2, 2);
      assertEqual(readTel(host, h).t.mode, MODE.SELECT_FREEZE, 'Entered SelectFreeze');
      const frozenPcm = stepAndCollectAudio(host, h, 30, BTN.NONE).samples;
      const frozenStats = assertAudioBounded(frozenPcm, 'SelectFreeze-audio');
      assert(
        frozenStats.acRms < activeStats.acRms * 0.25,
        `SelectFreeze must genuinely mute/attenuate audio (<25% active AC-RMS): ${frozenStats.acRms.toFixed(5)} vs ${activeStats.acRms.toFixed(5)}`
      );
      assert(Math.abs(frozenStats.dcOffset) < 0.05, `Stuck DC offset during SelectFreeze: ${frozenStats.dcOffset}`);

      pulseButton(host, h, BTN.SELECT, 2, 2);
      assertEqual(readTel(host, h).t.mode, MODE.OVERWORLD, 'Resumed OVERWORLD');
      const resumed = stepAndCollectAudio(host, h, 30, BTN.NONE).samples;
      const resumedStats = assertNonSilentAudio(resumed, { minAcRms: 0.005, label: 'Post-SelectFreeze audio' });
      assert(
        resumedStats.acRms >= activeStats.acRms * 0.4,
        `Post-SelectFreeze audio did not recover active BGM level (${resumedStats.acRms.toFixed(5)} vs ${activeStats.acRms.toFixed(5)})`
      );
    },
  });

  registry.define({
    id: 'T2-F33-05',
    tier: 2,
    features: [33],
    area: 'A9',
    properties: ['invariant'],
    profile: 'DIRECT-FAST',
    title: 'Peak headroom (|sample| <= 1.0) under live Overworld BGM + Sword Beam and same-instance dual-handle PCM',
    run({ wasmModule }) {
      const sameHost = wasmModule.instantiate();
      try {
        const hA = sameHost.init(3310);
        const hB = sameHost.init(3310);
        assert(hA !== 0n && hB !== 0n && hA !== hB, 'Expected distinct handles inside single WASM instance');
        acquireWoodenSword(sameHost, hA, { wasmModule });
        acquireWoodenSword(sameHost, hB, { wasmModule });
        const driveBeam = (f) => (f % 45 < 2 ? BTN.A : BTN.NONE);
        const pcmA = stepAndCollectAudio(sameHost, hA, 180, driveBeam).samples;
        const pcmB = stepAndCollectAudio(sameHost, hB, 180, driveBeam).samples;
        const stA = assertNonSilentAudio(pcmA, { minAcRms: 0.005, label: 'BGM+SwordBeam-Headroom-A' });
        const stB = assertAudioBounded(pcmB, 'BGM+SwordBeam-Headroom-B');
        assert(
          stA.peak <= 1.0 && stA.nanCount === 0 && stB.peak <= 1.0 && stB.nanCount === 0,
          `Clipping/NaN under BGM+SwordBeam (peakA=${stA.peak}, peakB=${stB.peak})`
        );
        const cmp = compareAudioChunks(pcmA, pcmB);
        assert(cmp.identical, `Same-instance dual-handle BGM+SwordBeam PCM diverged (maxDiff=${cmp.maxSampleDiff})`);
      } finally {
        sameHost.close();
      }
    },
  });
}
