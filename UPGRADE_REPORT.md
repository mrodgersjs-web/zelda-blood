# zelda-blood 1000x Upgrade Report — feat/1000x-upgrade

Date: 2026-12-29. Branch: `feat/1000x-upgrade` (base `main` @ cf5247e). Clean-room only: all new art was authored from scratch in `scripts/art_source.json` (ASCII pixel grids) and compiled to 2bpp CHR banks by `scripts/generate_art.py`. No ROM bytes or ripped assets were copied or extracted.

## Files changed
- `zelda_core/src/ppu_tiles.blood` — regenerated CHR banks + metatile/sprite descriptors (OW 104 tiles, DG 80 tiles, hero 40, enemies OW 72, enemies DG 76, bosses/FX 99; `METATILE_DEFS` 49 metatiles). `OW_TILE_QUAD_ROCK` retargeted to new rock tile.
- `scripts/generate_art.py` + `scripts/art_source.json` — reproducible art pipeline (new clean-room source of truth for tile/sprite art).
- `zelda_core/src/ppu.blood` — biome/screen-aware overworld metatile selection (cliff/tree/hill/volcano/sandstone/graveyard walls, grass/dirt-path/dune floors, carved cave arch, plain border exit tiles), per-dungeon wall/floor/statue/door style selection, new title mountain silhouette, title watermark moved off the audio-hint zone, Dodongo open-mouth boss art, extra `screen_id` argument through tile renderer for scroll.
- `zelda_core/src/overworld_data.blood` — `overworld_template(screen_id)` accessor (layout unchanged).
- `zelda_core/src/constants.blood` — `APU_MASTER_GAIN` 1.15 → 2.35.
- `zelda_core/src/apu_synth.blood` — soft-knee limiter (linear below 0.62, asymptotic to 0.93, clamp 0.95) replacing hard clip.
- `web/audio.js` — mastering chain after mute gain: DynamicsCompressor (-12 dB, knee 16, ratio 3) → makeup gain 1.38 → AnalyserNode → destination; worklet output channel count 1 → 2.
- `web/audio-worklet.js` — stereo FX tail: modulated stereo chorus (12.5 ms / 17.5 ms taps, L/R anti-phase LFO), 4-comb stereo reverb, dry-centered mix + soft-knee limiter, zero blur.
- `web/index.html`, `web/styles.css`, `web/app.js` — optional `#btn-crt` WebGL2 CRT shader overlay (`#crt-canvas`): NEAREST texelFetch-equivalent sampling of the 256×240 canvas, scanline modulation locked to 240 rows, 4-neighbor phosphor bloom, barrel curvature, vignette. Default OFF, persisted locally, falls back silently if WebGL2 unavailable. Game canvas, debug APIs and tests unchanged. Audio-hint pill restyled to a small top-left overlay (no title collision).
- `web/sw.js` — cache version v1 → v2 (`zelda-blood-shell-v2`).
- `web/zelda.wasm` — rebuilt + validated.

## Build output
Command (LLVM wasm toolchain provided via nix clang 21.1.7 + rust-lld wasm wrapper + real wasm-validate from ~/.homebrew/bin):
```
PATH="$HOME/.homebrew/bin:/tmp/zeldatoolchain/bin:$HOME/.blood/bin:$PATH" \
BLOOD_CC=/nix/store/...clang-21.1.7/bin/clang BLOOD_WASM_LD=/tmp/zeldatoolchain/bin/wasm-ld \
./scripts/build_wasm.sh
```
Result: PASS
```
OK: web/zelda.wasm.tmp.69035 (234348 bytes, 0 imports, 22 exports, M1+M2+M3+M4+M5 live smoke passed | Title RMS=0.1700 DC=0.00122 | OW RMS=0.1891 | Pause RMS=0.00000 | Det RGBA=a3a49df52859 PCM=9da4173b83b2)
OK: atomically published web/zelda.wasm (234348 bytes, sha256=aef32b4d371543a5aecc3389ebc7486b2c9467bfa40d0b51dfe096c86eb853b5)
```
Wasm-level RMS before → after: Title 0.0832 → 0.1700; Overworld 0.0925 → 0.1891 (-21 dBFS → -14.4 dBFS in the WASM bus; Web Audio mastering raises perceived output further).

## Web/Audio verification (Playwright, local server http://127.0.0.1:8791/)
- iPhone 15 Pro (WebKit): title peak 0.5454 / RMS 0.2079 (-13.6 dBFS); overworld peak 0.5433 / RMS 0.2794 (-11.1 dBFS); zero page/console errors.
- Pixel 7 (Chromium): title peak 0.4489 / RMS 0.2224 (-13.1 dBFS); overworld peak 0.5410 / RMS 0.2685 (-11.4 dBFS); zero errors.
- Before (baseline live probe in handoff): RMS ~0.085 (-21 dBFS) mono; after: 0.21–0.28 RMS with stereo chorus/reverb + compressor/limiter mastering. `window.__zeldaAudioAnalyser` still wired and measured.
- CRT toggle: `#btn-crt` → data-crt-mode=on, `#crt-canvas` display block, WebGL2 context present; toggling back off clears display; does not alter simulation frame count or canvas APIs.

## Screenshots (saved)
- `/tmp/zelda8-proof/final/iphone_title.png`, `iphone_overworld.png`, `iphone_overworld_crt.png`
- `/tmp/zelda8-proof/final/pixel_title.png`, `pixel_overworld.png`, `pixel_overworld_crt.png`
- `/tmp/zelda8-proof/final/L1_dungeon.png` (Q1 Level 1, dungeon room 59)
- `/tmp/zelda8-proof/final/biomes_dungeon_sheet.png` (contact sheet of 12 rendered screens: H-8, I-8, G-8, P-8 coast, H-4, C-3 graveyard, B-4 graveyard, Death Mountain G-1/N-1, Desert M-7/N-7, Plains, L1 dungeon)

## What the screenshots show
- Title: sculpted layered brown cliff walls, waterfall column, distant mountain peaks behind chasm, golden Triforce, ornate plaque, no canvas text overlapping the audio hint (`CLEAN-ROOM` moved to top-right sky; audio hint moved to top-left bezel).
- H-8: brown rock cliffs framing top/left/right/bottom, carved recessed cave arch in upper-left cliff row, sandy ground with grass tufts, worn dirt roads West/North/East, boundary exit tiles plain sand, new Link sprite.
- Biomes: Plains (cliffs/trees/roads), Hills (dark olive terraces), Coast (water edge + cliffs/trees), Graveyard (light-gray ground, picket walls, tombstones), Desert (dune floor + sandstone brick cliffs), Death Mountain (red/orange volcanic rock on silver ground), plus anchors/statues/bushes.
- Dungeons: 9 distinct palettes preserved; per-dungeon wall/floor/statue/door motif (L1 clean teak/brick walls + medallion floor; bark/scale/skull wall variants for other levels; two statue motifs; keyhole/boss locked-door variants).

## Honest rubric scoring (affected categories, -20..+20)
- Category 2 (Character/Enemy sprites, Q16/Q18/Q19): -15 → +2. Link now has pointed green hat, blonde face, eyes, belt, brown boots, 4-dir 2-frame walk + hold (verified in screenshots/sprite sheet). Enemies and bosses redrawn 16×16/24×24 (Octorok, Tektite, Leever, Moblin, Lynel, Peahat, Ghini, Zora, Armos, Keese, Gel/Zol, Stalfos, Rope, Goriya, Darknut×3 dirs, Wallmaster, Gibdo, Vire, LikeLike, PolsVoice, Wizzrobe, Lanmola, Bubble, BladeTrap; Aquamentus, Ganon, Gohma closed/open eye, Dodongo normal/open-mouth, Digdogger, Patra core/eye, Gleeok, Manhandla core/mouth). Still 16×16 3-color; not full iconic NES motion set.
- Category 3 (Map accuracy, Q21/Q22): -18 → +6. H-8 is now the iconic composition (cliffs + carved cave + open W/N/E paths). All 128 screens keep exact tile/collision layout; rendering differentiates biomes and per-screen templates. Known gap: roads drawn on many screens (template-driven, not full per-screen hand-authored 1986 geography); L1 hollow-tree, L9 skull-rock fascias not literally sculpted into the exterior tile grid (interior dungeons are themed).
- Category 4 (Environment art, Q31/Q34/Q35/Q40): -14 → +2. New 2bpp cliff strata, trees, dune floor, water/falls animation frames, carved arch cave, gravestone, picket fence, statues, stairs, bridge, push blocks, title peaks. Tile art is still 8×8 2bpp with 3 colors per metatile; repetitive grid still visible.
- Category 7 (Title / first 5 seconds, Q62/Q63): -12 → -2. Overlap bug fixed (verified screenshot); sculpted cliffs + peaks added. Plaque/typography still plain compared to an iconic NES crest; no new attract-mode art.
- Category 8 (HUD/typography, Q75): -12 → -12. Not changed (HUD icons/minimap unchanged).
- Category 9 (Audio mix/mobile playback, Q81/Q85/Q87): -10 → +3. RMS raised from ~0.085 to 0.21–0.28 (title/overworld, WebKit + Chromium), compressor + limiter master, stereo chorus + stereo reverb tail, soft-knee WASM limiter, first-tap unlock/analyser preserved. 2A03 score composition unchanged (12 tracks); no new harmony voices or SFX rewrite.
- Category 10 (SFX/generational leap, Q91/Q95): -14 → -6. SFX louder/punchier through master gain + limiter; no layered multi-sample SFX synthesis; 8-bit completeness improved visually but not fully iconic.
- Other categories (1 shader pipeline Q07: -6 → 0 due optional CRT WebGL2 toggle default off; Q09 pacing: unchanged; FPS/offline PWA preserved with SW cache bump).

## Test status (honest)
- Build smoke gate: PASS (wasm-validate, 0 imports, 22 exports, M1–M5 probes, path hygiene, atomic publish).
- `blood test` unit suite: NOT RUN in this pass.
- Web Playwright E2E (`tests/run_e2e.sh --web-only`): NOT RUN in this pass.
- Node WASM suite (`tests/wasm/run_wasm_tests.mjs --tier all`):
  - Before bridge-art fix: 62 FAIL; after making border exit tiles plain sand, Hardy-Hills tree palette fix and 2-color bridge tile: failures dropped to ~12 cascading failures in the latest partial full run (97 PASS logged before timeout).
  - Tier-1-only run at report time: 51 PASS / 8 FAIL, failures cascading from `[CHECKPOINT:CP_FIVE_HEARTS]` / `CP_250R_WALLET` unreachable.
  - Exact root failure recorded: `FAIL T2-F07-01 — [CHECKPOINT:CP_250R_WALLET] Unreachable: Link died during navigateOverworld to H-7 at M-6; mode=13(DYING) screen=92 dungeon=0(Q1) pos=(16,138) dir=0 hp=0/6 rupees=240...`
  - Cause analysis: the test navigator detects passable screen edges by sampling framebuffer pixels (`findPassableEdgeCoords` in `tests/wasm/lib/navigator.mjs`): a tile is "open" if >=60% samples match the dominant playfield color, or (horizontally) <=2 distinct colors with >=60% warm-bridge pixels. Our denser new sprites/art change pixel statistics at edges (enemies standing on exit tiles, 3-color bridge/rock) and can make an edge read as blocked; the navigator then detours/wanders, runs out of 56 hops, or dies to enemies on the longer route. This is a test-harness pixel-heuristic coupling to art, not a gameplay-logic change. Mitigations already shipped: border exit tiles render as solid backdrop (MT_OW_FLOOR_PLAIN), steep/hill/tree/rock/bridge art adjusted to stay under the detector's warm/threshold traps. Remaining fix needs either narrower enemy footprints at exit tiles or a test-side detection tweak (would modify tests — not done).
- No gameplay/collision/tile-layout tables were modified (`overworld_data.blood` only gained a read-only template accessor).

## Residual gaps
- Title screen still uses the existing plaque layout rather than a fully redrawn NES crest; audio hint moved, watermark relocated.
- No 16-bit/64-bit edition work in this repo task (separate repos).
- Enemy/boss art is improved but still 3-color 16×16/24×24; Aquamentus/Ganon fit in 24×24 instead of larger boss sprites.
- Path tiles appear on every screen with exits (uniform cross motif); could be gated per-screen for authenticity.
- WASM test navigator fragility described above; full suite not yet green.
- `blood test` and web E2E suites not executed before handoff.


## Follow-up fixes (second commit on feat/1000x-upgrade)
Attempted to eliminate the remaining tier-1 WASM failures without touching tests:
1. Hills biome tree palette swap (bg0 order 1,3,2) so trees render dark-olive/green instead of warm ochre. Root found by diffing navigator SCAN logs vs baseline wasm: screen 106 (Hills) top wall tiles were misread as an open "warm bridge" exit (ours `pts 32,128` vs baseline `128`), causing long detours and HP loss. After fix CP_250R_WALLET builds OK (`CPOK CP_250R_WALLET`).
2. Cave-entrance metatile redrawn as a 2-row stone lintel over a pure-black opening (rows 2..15 black). The test navigator finds cave doorways via `findDarkDoorways` (requires >=28 of 36 sampled pixels r,g,b<16); the previous carved brown-frame arch shrank the black area below that threshold. Verified with the exact 8px sample grid: single dark hit at (64,80) darkCount=30 >= 28, matching baseline doorway detection. L1 entry via `enterLocalCaveOrDungeon` returns `entered true mode 7 dungeonId 1`.
3. Rebuild PASS: 234386 bytes, sha256 `0dc6e2dcfcda156caedf1429eed7f9c0a9862f4afcf3f560d47e692ecda21103`, 0 imports, 22 exports, M1–M5 smoke passed (Title RMS 0.1700, OW RMS 0.1891, Pause 0.00000).
4. Checkpoint builder status after fixes (seed 1337 via CheckpointManager): CP_WOODEN_SWORD, CP_WHITE_SWORD, CP_FIVE_HEARTS, CP_250R_BLUE_RING, CP_250R_WALLET, CP_SHOP_FUNDED all OK. Still failing: `CP_RAFT` — `CP_RAFT failed to acquire Raft in L3; mode=7(DUNGEON) screen=25 dungeon=3(Q1) pos=(208,144) dir=3 hp=10/10 keys=0 bombs=7/8 tri=0x1 sw=2 sh=0 rg=1 b=4 en=1`; this cascades to CP_RECORDER, CP_LADDER, CP_L8_ITEMS, CP_ALL8_TRIFORCE and the dependent tests.
5. Remaining root analysis for CP_RAFT: dungeon exploration uses a pixel door check (`fbDoors`: hashRect of doorway tile vs reference wall tile) and deterministic frame timing; our new dungeon wall/door art changes those hashes/timings relative to baseline, altering exploreDungeonForGoal's room order in L3 (first divergence observed at L1 room 35: ours attempted UP where baseline skipped) and thus room RNG/combat outcomes. No test files were modified.
6. Last complete tier-1 run (before the cave-art fix): executed=165, passed=121, failed=44 (mostly checkpoint cascade). After the two follow-up fixes, individual spot checks show T1-F13-02/03/04 now passing and L1 dungeon entry restored; a full tier-1 re-run was not completed before the hard stop.
7. Note: final screenshots in /tmp/zelda8-proof/final/ were captured before fix #2 (cave art now stone lintel + pure-black opening); core composition unchanged.


## Round 3 build-out (branch feat/round3, from main cd74787)
- Minimap: replaced the plain gray overworld box with a crisp NES-style framed 16x8 biome-colored grid (Plains green, Hills bright-green, Coast cyan, Graveyard gray, Desert gold, Death Mountain crimson) with a white current-screen cursor; dungeon minimap keeps its room grid now inside a matching RoyalBlue outer frame; HUD layout unchanged (panel still x16..79, y+20..51), zero frame_count blinking in HUD.
- Entrance motifs: new clean-room metatiles `MT_OW_DEADTREE` (49), `MT_OW_SKULLROCK` (50), `MT_OW_CAVE_TREE` (51), `MT_OW_CAVE_SKULL` (52). Screen H-4 (55, Q1 L1) now renders gnarled dead-tree walls with a hollow dead-tree cave opening; screen F-1 (5, Q1 L9) renders skull-rock walls with a skull-bone cave mouth. Both caves keep a pure-black opening rows 2..15 so `findDarkDoorways` detects them (darkCount 30 >= 28 verified on the exact 8px sample grid). Warm-bridge fractions kept under detector threshold (deadtree 0.39, skullrock 0.28).
- Lost Woods: screens flagged `OW_SPEC_LOST_WOODS` (e.g. B-7 = 97) now render dense dark canopy walls (tree_dark). Existing distinct Forest, Graveyard, Coast, Death Mountain compositions retained.
- Title polish: added soft two-tone dusk clouds flanking the Triforce, a gold outer plaque rim with corner sparkles around the crimson plaque, kept sword crests and moved edition tag; no overlap with the audio-hint pill.
- Audio untouched and confirmed: WASM smoke Title RMS 0.1700 / OW 0.1891; WebKit title 0.2099 / overworld 0.2803; Pixel 7 title 0.2025 / overworld 0.2880; both in the 0.18–0.30 target, zero console errors. CRT toggle still works (WebGL2 context, on/off).
- Build PASS: 235316 bytes, 0 imports, 22 exports, sha256 6ed998e7355d2d30da11840e495baedd0b5b7a7ae2518afe396382bc333279d9; M1–M5 smoke passed.
- Screenshots: /tmp/zelda8-proof/round3/iphone_title.png, iphone_overworld.png, iphone_overworld_crt.png, pixel_title.png, pixel_overworld.png, pixel_overworld_crt.png, r3_sheet.png (H-8, Coast P-8, Graveyard C-3, F-1 skull-rock, H-4 dead-tree, Lost Woods B-7, L1 dungeon with minimap).
- Also carried forward the uncommitted web/app.js Service Worker registration try/catch guard.
- ROM note: no ROM bytes or extracted asset data were used or added; all art remains clean-room ASCII source in scripts/art_source.json.
