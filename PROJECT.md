# Project: The Legend of Zelda (1986 NES Clean-Room Clone in Blood)

## Overview
A complete, fully playable, clean-room clone of the original 1986 NES *The Legend of Zelda* (First Quest complete + Second Quest mode & remixed world/dungeons) written in the **Blood programming language (`v0.0.25`)**, compiled to zero-import freestanding **`wasm32-unknown-unknown` (`--emit cdylib`)**, wrapped in a **mobile-first iPhone Safari Web/PWA shell** (portrait & landscape multi-touch virtual NES gamepad, iOS Safari Web Audio unlock, 60 Hz ProMotion-safe loop, `localStorage` + `.zsave` persistence), and verified across 3 automated test layers (`blood test` + `pkg/verify`, Node.js `v22` WASM host runner, and Python Playwright real **WebKit + Chromium** iPhone 15 Pro E2E suites).

- **Project Root**: `/home/antigravity/zelda-blood` (strictly isolated from `/home/antigravity/mrodgersjs-web/obvious`)
- **Clean-Room IP Guarantee**: Zero ripped Nintendo ROM bytes, zero ripped CHR pixel art, zero ripped copyrighted music. Uses authentic NES 2C02 54-color palette constraints and NES 2A03 4-channel synthesis math with 100% original procedural/pixel-art tiles, sprites, and chiptune compositions.
- **Confirmed Engineering Skills & QA Discipline**:
  - **`DeadInternetStudios/100x-engineer-skill`**: Installed in toolchain/skills; every milestone records 6-property formal specs (State, Transitions, Preconditions, Postconditions, Invariants, Liveness), proof runs, code hashes, mutation checks, and Playwright screenshots in `/home/antigravity/zelda-blood/verify/ledger.tsv` (paired with Blood's native `blood test` + `pkg/verify`).
  - **`opengamehq/opengame` (42 modular game skills) + `nexu-io/opengame` (28 craft/QA handbooks)**: Installed in `/home/antigravity/zelda-blood/.skills/` (or `~/.agents/skills/`) and actively applied across implementation & QA — specifically iOS Safari mobile ergonomics (`audioSession.type='playback'`, `'interrupted'` recovery, pointer-capture multi-touch + `pointercancel`/`visibilitychange` ghost-finger reset, WCAG `>= 44×44` px touch targets, 120 Hz ProMotion 60 Hz timestep stability), game-feel craft, audio polish, maps/enemies craft, capture/screenshots, and game-gates review rubrics — without replacing the Blood engine!
- **iPhone & Android Mobile Delivery**: Built for seamless play on **both iPhone (iOS Safari) and Android (Chrome)** — `100dvh` dynamic address-bar safe layout, `env(safe-area-inset-*)`, multi-touch pointer-captured NES gamepad, guarded Android tactile vibration (`navigator.vibrate`), iOS Safari + Android Chrome Web Audio unlock, PWA `manifest.webmanifest` (`any maskable` icons) + Add-to-Home-Screen on both iOS and Android, and Playwright **WebKit (iPhone 15 Pro) + Chromium Mobile (Pixel 7 Android)** verification. Published to **GitHub Pages (HTTPS)** under public repo `mrodgersjs-web/zelda-blood` (`https://mrodgersjs-web.github.io/zelda-blood/`).

---

## Architecture

```
┌────────────────────────────────────────────────────────────────────────────┐
│                   iPhone Safari / Desktop Browser (web/)                   │
│  ┌───────────────────┐  ┌─────────────────────┐  ┌──────────────────────┐  │
│  │ Canvas 256×240    │  │ Multi-Touch Gamepad │  │ Dual-Path Web Audio  │  │
│  │ (pixelated, 60Hz  │  │ + Keyboard + Web    │  │ AudioWorklet (HTTPS) │  │
│  │ fixed timestep)   │  │ Gamepad + SOCD      │  │ BufferSource (HTTP)  │  │
│  └────────▲──────────┘  └──────────┬──────────┘  └──────────▲───────────┘  │
│           │ RGBA8888 (245,760 B)   │ 8-bit NES $4016        │ 48kHz f32    │
│           │                        ▼                        │ (800 smp/f)  │
│  ┌────────┴─────────────────────────────────────────────────┴───────────┐  │
│  │       wasm-engine.js + persistence.js (localStorage + .zsave)        │  │
│  └──────────────────────────▲──────────────────────────┬────────────────┘  │
└─────────────────────────────┼──────────────────────────┼───────────────────┘
                              │ Freestanding WASM32 ABI  │ (0 host imports)
┌─────────────────────────────┴──────────────────────────▼───────────────────┐
│  zelda_wasm (Blood v0.0.25 cdylib, caps: [], ffi: ["zelda_*"])             │
│  std.hot opaque u64 handle + blood_alloc slice marshaling + zelda_root     │
└───────────────────────────────────────┬────────────────────────────────────┘
                                        ▼
┌────────────────────────────────────────────────────────────────────────────┐
│  zelda_core (Pure Blood v0.0.25 library, caps: [], zero Unsafe)            │
│  ├── types / constants / input / save (CRC32 2048B SRAM)                   │
│  ├── flow (Title, Attract, File Select, ZELDA Q2, Game Over, Ending)       │
│  ├── player (1.5 px/f, 8px snap, 16×8 terrain hitbox, scroll, subscreen)   │
│  ├── overworld (16×8 = 128 screens Q1 & Q2, secrets, puzzles, caves/shops) │
│  ├── dungeon (9 Q1 + 9 Q2 labyrinths, 5 door kinds, blocks, dark, NPCs)    │
│  ├── combat / items / drops (A/B/C/D/X + 10th/16th) / enemies / bosses     │
│  ├── ppu (54-color 2C02, 64px HUD + 176px playfield, clean-room CHR)       │
│  └── apu (NTSC 2A03 4-ch synth @ 48kHz, 10 tracks, 25 SFX cues)            │
└────────────────────────────────────────────────────────────────────────────┘
```

### Blood `v0.0.25` Architectural Invariants (Mandatory Across All Milestones)
1. **No top-level mutable globals**: Use `std.hot.box_new<Engine>` opaque `u64` handles in `zelda_wasm` with `std.hot.try_box_take` + `defer { std.hot.box_put }`.
2. **1 MiB WASM stack (`--stack-first -z stack-size=1048576`)**: NEVER place large mutable arrays (e.g., 245 KiB RGBA framebuffer) on the stack; keep mutable pools in heap `Vec` / `Bytes` inside boxed `GameState`, and immutable ROM-like lookup tables in `const` arrays (lowered to `.rodata`).
3. **Zero per-frame heap allocations**: Use `@derive(Copy, Eq)` flat structs in fixed-capacity `Vec` pools, index with `v[i]` / `v.slice_mut(a, b)` (never `.get(i)` / `.filter()` in 60 Hz loops), and test hot paths with `@budget(max_heap_allocs: 0)`.
4. **Checked arithmetic**: Annotate wrapping bit-math, PRNG/LFSR, CRC32, and audio phase accumulators with `@overflow(wrap)` or `wrapping_*`.
5. **No `import`/`use` statements**: Reference Blood items by full dotted `namespace` paths; write explicit `pub` / `priv` visibility; no `/* */` comments; no `as` casts (use `.to_u8()` etc.); `.Some(...)`/`.None`/`.Ok(...)`/`.Err(...)`.
6. **Zero `Unsafe`, zero host imports**: `caps: []` on both `zelda_core` and `zelda_wasm`; verify `WebAssembly.Module.imports(mod).length === 0`.
7. **Keep-alive export anchor**: Include `@export("zelda_root")` referencing every `zelda_*` export inside a magic guard, and build by package name (`blood build zelda_wasm --emit cdylib --target wasm32-unknown-unknown --opt z -o web/zelda.wasm`).

---

## Code Layout

```
/home/antigravity/zelda-blood/
├── PROJECT.md                       # Living global index (Orchestrator owned)
├── TEST_INFRA.md                    # E2E testing plan & infra (E2E Track owned)
├── TEST_READY.md                    # E2E suite completion signal (E2E Track owned)
├── workspace.blood                  # Blood workspace: members ["zelda_core", "zelda_wasm"]
├── scripts/
│   ├── build_wasm.sh                # Builds web/zelda.wasm + runs wasm-validate (M1)
│   └── serve.sh                     # Serves web/ with application/wasm MIME on localhost/LAN (M6)
├── zelda_core/                      # Pure Blood v0.0.25 game engine (caps: [])
│   ├── package.blood                # Package manifest (M1)
│   ├── src/
│   │   ├── constants.blood          # Engine, screen, HUD, damage, physics constants (M1)
│   │   ├── types.blood              # Shared @derive(Copy, Eq) enums, structs, GameState (M1)
│   │   ├── input.blood              # NES $4016 bitmask, edge detection, SOCD sanitizer (M1)
│   │   ├── save.blood               # 2048-byte deterministic SRAM codec + IEEE CRC32 (M1)
│   │   ├── player.blood             # Link 1.5px/f, 8px snap, 16×8 hitbox, scroll, i-frames (M1)
│   │   ├── flow.blood               # Title, Attract, File Select/ZELDA, Game Over, Ending, Subscreen (M1)
│   │   ├── game.blood               # Top-level GameState step_frame / render / audio / telemetry wiring (M1, integrated M2–M5)
│   │   ├── overworld_data.blood     # 128-screen Q1 & Q2 maps, biomes, landmarks, caves, shops (M2)
│   │   ├── overworld.blood          # Overworld screen loading, secrets, Lost Woods/Hills, Raft, Warps, Caves/NPCs (M2)
│   │   ├── dungeon_data.blood       # 9 Q1 + 9 Q2 dungeon room graphs, doors, rooms, items, bosses (M3)
│   │   ├── dungeon.blood            # Dungeon transitions, 5 door kinds, push blocks, dark rooms, basements, NPCs (M3)
│   │   ├── items.blood              # Swords, Shields, Rings, all 8 B-items, Passives, weapon physics (M4)
│   │   ├── drops.blood              # Dual kill-counter drop system (A/B/C/D/X, 10th/16th, 21f puff) & Clock (M4)
│   │   ├── combat.blood             # Hitboxes, knockback, shield blocking matrix, ring scaling, damage resolution (M4)
│   │   ├── enemies.blood            # All 10 Overworld enemy families + 17 Dungeon enemy & hazard types (M4)
│   │   ├── bosses.blood             # Aquamentus, Dodongo, Manhandla, Gleeok, Digdogger, Gohma, Patra, Ganon + Zelda (M4)
│   │   ├── ppu_palette.blood        # Exact 54-color NES 2C02 master palette + BG/Sprite sub-palettes (M5)
│   │   ├── ppu_tiles.blood          # Clean-room 8×8 CHR font/UI/tiles/sprites & 16×16 metatile defs (M5)
│   │   ├── ppu.blood                # 256×240 RGBA8888 renderer: 64px HUD, 176px playfield, scroll, subscreen, animations (M5)
│   │   ├── apu_synth.blood          # NTSC 2A03 4-ch synth @ 48kHz (Pulse1/2, Tri, 15-bit LFSR Noise, nonlinear mix + HP/LP) (M5)
│   │   ├── apu_scores.blood         # 10 original clean-room chiptune music tracks + 25 SFX cue envelopes (M5)
│   │   └── apu.blood                # Sequencer, channel preemption (SFX over music), 800-sample frame drain (M5)
│   └── tests/                       # Native `blood test` unit & property test suites (owned per milestone M1–M5)
│       ├── core_flow_tests.blood    # (M1)
│       ├── overworld_tests.blood    # (M2)
│       ├── dungeon_tests.blood      # (M3)
│       ├── combat_ai_tests.blood    # (M4)
│       └── ppu_apu_tests.blood      # (M5)
├── zelda_wasm/                      # Freestanding WASM32 cdylib adapter (M1, finalized M5)
│   ├── package.blood                # caps: [], ffi: Ffi { symbols: ["zelda_*"] }
│   └── src/
│       └── abi.blood                # All zelda_* exports + std.hot handle + zelda_root keep-alive
├── web/                             # 100% static iPhone-first Web/PWA shell (M6; zelda.wasm built by M1/M5)
│   ├── index.html                   # Safe-area viewport, Apple PWA meta tags, semantic controls
│   ├── styles.css                   # 100dvh, portrait/landscape responsive grids, pixelated canvas, >=44px touch targets
│   ├── app.js                       # Fixed 60Hz ProMotion-safe loop, visibility pause, UI wiring, __zeldaDebug
│   ├── wasm-engine.js               # Streaming/fallback WASM loader, blood_alloc buffers, memory.grow view refresh, trap decoder
│   ├── input.js                     # Pointer-captured multi-touch slide D-pad (4-way hysteresis), B/A cluster, ghost-finger guard, Keyboard, Gamepad API, SOCD
│   ├── audio.js                     # iOS audioSession='playback', sync unlock, 'interrupted' recovery, AudioWorklet + BufferSource fallback, AnalyserNode
│   ├── audio-worklet.js             # Low-latency 4096-sample ring-buffer AudioWorkletProcessor
│   ├── persistence.js               # localStorage zelda_blood_sram_v1 auto-save, corrupt backup, .zsave export/import
│   ├── manifest.webmanifest         # Standalone PWA manifest
│   ├── sw.js                        # Versioned offline cache service worker
│   ├── icons/                       # Clean-room SVG/PNG 180/192/512 app icons
│   └── zelda.wasm                   # Compiled output from `scripts/build_wasm.sh`
└── tests/                           # Opaque-box E2E Testing Track (E2E Orchestrator owned; Tier 5 hardened in M7)
    ├── run_e2e.sh                   # Master E2E test runner (runs Layer 2 WASM + Layer 3 Playwright suites)
    ├── wasm/                        # Node v22 zero-dep WASM host E2E tests (Tiers 1–4 + Tier 5)
    └── e2e/                         # Python Playwright WebKit + Chromium iPhone 15 Pro E2E tests
```

---

## Feature Inventory

Every feature discovered in Step 0 Survey (32 NES LoZ feature families + 5 Blood WASM / iPhone PWA / Hosting features = **37 total features**) is assigned a concrete Milestone (zero unassigned).

| # | Feature | Description | Milestone | Source |
|---|---------|-------------|-----------|--------|
| 1 | Blood `v0.0.25` Workspace & Freestanding `wasm32` ABI | Pure `zelda_core` + `zelda_wasm` `cdylib` (`lld`/`wasm-ld`), zero host imports, `std.hot` opaque handle, `blood_alloc` slices, `zelda_root`, `zelda_*` exports & trap diagnostics | M1 | survey_1, survey_3 |
| 2 | Native 256×240 Framebuffer & 64 px HUD Split | 256×240 geometry: top 64 px stationary HUD (8 px overscan + 56 px visible) + bottom 176 px (`16×11` metatiles of 16×16 px) playfield at fixed 60 FPS | M1 (geometry/state), M5 (rasterizer) | survey_2 |
| 3 | 4-Directional Movement & 8 px Half-Tile Snap | Link moves cardinally at `1.5 px/frame` (8.8 fixed-point `0x0180`), automatic 8 px half-tile perpendicular alignment snap, canonical `$4016` input + SOCD | M1 | survey_2 |
| 4 | 16×8 Lower-Half Terrain Hitbox | `16×16` sprite with bottom-half `16×8` terrain collision box (`y+8..y+15`) + partial 8×8 slope corners | M1 | survey_2 |
| 5 | 4-Way Screen Scroll Transitions | Horizontal `4 px/f` (`64f`) and Vertical `8 px/2f` (`44f`) smooth pans freezing input/AI while HUD stays stationary; dungeon auto-walk 2 tiles inside | M1 | survey_2 |
| 6 | Screen Enemy Persistence & Respawn Buffer | ~6-screen history buffer retaining partial/cleared enemy counts; dungeon entry/exit resets non-boss rooms; defeated bosses/Triforces never respawn | M1 (buffer), M4 (spawning) | survey_2 |
| 7 | HUD Layout & Sliding Pause Subscreen | Top HUD (minimap, Rupee/Key/Bomb counters, B/A boxes, 16-heart meter), `Start` sliding 176 px subscreen (2×4 B-items, passives, Triforce/Dungeon map), `Select` freeze pause | M1 (state), M5 (rendering) | survey_2 |
| 8 | Title Display & Attract Loop | Mountain cliff & animated waterfall, `"PUSH START BUTTON"`, ~9s idle fade to story scroll + `"ALL OF TREASURES"` showcase + loop | M1 (state), M5 (rendering) | survey_2 |
| 9 | File Select, Registration, Elimination & `ZELDA` Code | 3 persistent save slots (name 1–8 chars, hearts, deaths, Q2 sword icon), Register/Eliminate modes, naming `ZELDA` unlocks Second Quest immediately | M1 | survey_2 |
| 10 | Deterministic Binary Save RAM (CRC32) | Fixed 2048-byte SRAM serialization (`"ZBLD"` magic, version, 3 slots, IEEE CRC32), atomic load/validation, dirty flag | M1 | survey_2, survey_3 |
| 11 | Death Sequence, Game Over Menu & Respawn Rules | Spin/dim/puff death, `CONTINUE / SAVE / RETRY` + Quick-Save, respawn with exactly 3 full hearts at `H-8` or dungeon entry, death counter rules | M1 | survey_2 |
| 12 | Ending Cutscene, Credits & Second Quest Unlock | Triforce of Power unlocks Zelda room, Rescue Fanfare, shared Ring dress color, ending text, credits + death count, Start converts slot to Quest 2 | M1 (flow), M4 (trigger), M5 (rendering) | survey_2 |
| 13 | 128-Screen 16×8 Overworld Grid (Q1 & Q2) | Full `A1..P8` (`16×8`) grid, start `H-8 (7,7)`, distinct biomes (Plains, Hills, Coast/Lake, Dead Woods/Graveyard, Desert, Death Mountain), Q1 & Q2 layouts | M2 | survey_2 |
| 14 | Overworld Tile & 6 Secret Reveal Triggers | Walkable, solid, water, bridge, dock, waterfall, desert, stairs + Burn Bush, Bomb Wall, Push Armos, Push Grave, Power Bracelet Push Rock, Recorder Drain/Reveal + Secret Chime | M2 | survey_2 |
| 15 | Lost Woods, Lost Hills & Eastmost Peninsula | Lost Woods `B-7` (`N,W,S,W`), Lost Hills `L-2` (`N×4` to `L-1`), Eastmost Peninsula invisible north wall `P-2 → P-1` | M2 | survey_2 |
| 16 | Fairy Fountains, Raft Docks & 4 Warp Halls | Fairy Fountains (`D-5, J-4`, +Q2 `L-1`) full heal + curse cure; Raft Docks (`F-6→F-5`, `P-4→P-3`); 4 Power Bracelet Warp Halls (`D-3, J-5, J-8, N-2`) | M2 | survey_2 |
| 17 | Overworld Shops (4 Tiers) & Potion Shops | Candle (`60/100/160R`), Arrow (`80/20/130R`), Discount (`90/10/100R`), Ring (`250/60/80R`) shops; Old Woman Potion Shops (`40R` Blue / `68R` Red) unlocked by Letter | M2 | survey_2 |
| 18 | Overworld Cave NPCs & Mini-Games | Wooden (`H-8`), White (`K-1`, ≥5 HC), Magical (`B-3`/Q2 `J-1`, ≥12 HC) Sword caves; 4 HC-or-Potion Choice caves; Money Making Game; Secret Moblins (`10/30/100R`); Door Repair (`-20R`); Paid Hints | M2 | survey_2 |
| 19 | 9 First Quest & 9 Second Quest Dungeons | Full room graphs for Q1 L1–L9 (Eagle..Death Mountain Skull) and Q2 L1–L9 (`E-A-L-D-Z`, Link's Head, Spirals 7&8, Ganon's Head), `12×7` inner floors, L9 8-Triforce gate, Map & Compass | M3 | survey_2 |
| 20 | 5 Dungeon Door Types | Open, Locked (Key or Magical Key `A`), Shutter (clear enemies / push block / Hungry Goriya / Mugger), Bombable Wall, and Q2 Walk-Through Wall | M3 | survey_2 |
| 21 | Dungeon Room Features | Push Blocks, Dark Rooms (Candle/Book-Rod lit), Side-View Basement Item Rooms, 2-Ladder Underground Tunnels, Rupee Bosses (10-Rupee diamond) | M3 | survey_2 |
| 22 | Dungeon NPCs & Upgrades | Hint Old Men (+ slashing triggers flanking torch fireballs), Hungry Goriya (`Food` permanent consume), Bomb+4 Upgrades (`100R`, Q1 L5/L7, Q2 L4/L8, cap 16), Q2 Mugger (`50R` or `-1 HC`) | M3 | survey_2 |
| 23 | Swords & Full-HP Sword Beam | Wooden (`1`), White (`2`), Magical (`4`) melee thrust + full-HP Sword Beam (1 active, 4 diagonal shatter sparks) + sword collects floor drops | M4 | survey_2 |
| 24 | Shields (Small vs Magical) & Blocking Matrix | Frontal non-attacking deflection: Small blocks rocks/spears/arrows/boomerangs; Magical also blocks Zora/Lynel/Wizzrobe/Aquamentus; unblockables enforced; Like Like eats Magical Shield | M4 | survey_2 |
| 25 | All 8 B-Button Active Items | Boomerang/Magical Boomerang, Bombs (8/12/16), Bow + Wooden/Silver Arrow (`1R`/shot), Blue (`1/screen`)/Red Candle (`1 dmg`, self-burn), Recorder (6-note, secrets, Digdogger, directional warp), Food/Bait, Letter/Blue/Red Potion, Magical Rod (+ Book fire) | M4 | survey_2 |
| 26 | All Passive Equipment Upgrades | Raft, Stepladder (1-tile chasm + keeps ground mobs off), Power Bracelet, Blue Ring (`½×` dmg), Red Ring (`¼×` dmg), Book of Magic, Magical Key (`A`) | M4 | survey_2 |
| 27 | Dual Kill-Counter Item Drop System | Global `0..9` cyclic counter + Drop Groups `A/B/C/D/X` + Consecutive No-Hit Counter (10th kill → 5R or 4-Bomb stored on X; 16th kill → Fairy skipped on X; 21-frame puff evaluation & hit cancellation) | M4 | survey_2 |
| 28 | Clock Screen Freeze | Freezes all screen enemy AI/projectiles until exit while Link palette flashes; contact damage still applies; airborne Peahat stays invulnerable | M4 | survey_2 |
| 29 | Overworld Bestiary (10 Families) | Red/Blue Octorok, Tektite, Leever, Moblin, Lynel, Peahat, Armos, True/Grave Ghini (slaying True kills all & rolls drops), Zora, Falling Rock | M4 | survey_2 |
| 30 | Dungeon Bestiary & Hazards (17 Types) | Keese, Gel, Zol (splits on 1 dmg), Stalfos (Q2 beams), Rope (Q2 4HP flash), Goriya, Darknut (frontal shield), Wallmaster (warps to entry), Gibdo, Vire (splits on <4 dmg), Like Like, Pols Voice (1-Arrow KO, Recorder no-op), Red/Blue Wizzrobe, Lanmola, Moldorm, Q1/Q2 Red&Blue Bubbles, Patra, Blade Trap, Stone Statue | M4 | survey_2 |
| 31 | All 7 Dungeon Bosses & Ganon → Zelda Rescue | Aquamentus, Dodongo (2 Bombs or smoke-stun+sword forced 4-Bomb), Manhandla (4 mouths accelerating), Gleeok (2/3/4 heads), Digdogger (Recorder shrink), Red/Blue Gohma (open-eye Arrow), Ganon (invisible, 15 melee sword dmg → stun → Silver Arrow → Triforce of Power → Zelda) | M4 | survey_2 |
| 32 | Clean-Room 54-Color 2C02 PPU Renderer | Exact 54-color NES 2C02 master palette, 4 BG + 4 Sprite sub-palettes, SP0 dynamic Ring swap (Link/Zelda/Old Man), original 8×8 CHR & 16×16 metatile/sprite pixel art, 8×8 bitmap font, smooth scroll & pause slide | M5 | survey_2 |
| 33 | Clean-Room NTSC 2A03 4-Channel Audio Synth | 48,000 Hz (800 samples/frame) Pulse 1 & 2 (4 duties, envelope, sweep), Triangle (32-step), 15-bit LFSR Noise (Mode 0/1, 16 NTSC periods), nonlinear mixer + 90 Hz HP / 14 kHz LP filters, 10 original music tracks + 25 SFX cues with channel preemption | M5 | survey_2 |
| 34 | iPhone Safari Responsive Canvas & 60 Hz ProMotion-Safe Loop | Fixed-timestep 60 Hz accumulator immune to 120 Hz ProMotion, `image-rendering: pixelated` 256×240 (optional 4:3 CRT toggle), `100dvh` + `env(safe-area-inset-*)` portrait & landscape layouts, visibility pause | M6 | survey_3 |
| 35 | iPhone Multi-Touch Virtual NES Gamepad, Keyboard & Gamepad API | Pointer-captured continuous slide-tracking 4-way D-pad with hysteresis, simultaneous B/A rock-thumb cluster, Start/Select/Quick-Save (`>= 44×44` px targets), `pointercancel`/`visibilitychange`/`blur` ghost-finger reset, Keyboard + Web Gamepad API + SOCD | M6 | survey_3 |
| 36 | iOS Safari Web Audio Unlock & Dual-Path Streaming | `navigator.audioSession.type = 'playback'`, sync first-gesture `AudioContext` unlock, `'interrupted'` recovery, `AudioWorkletNode` ring buffer (HTTPS) + scheduled `AudioBufferSourceNode` fallback (LAN HTTP), smooth mute + `AnalyserNode` | M6 | survey_3 |
| 37 | Browser Save Persistence, Backup & Standalone PWA | `localStorage` (`zelda_blood_sram_v1`) auto-save + corrupt backup protection, 1-tap `.zsave` export/import, `manifest.webmanifest`, Apple Home Screen meta tags, icons, offline `sw.js`, static bundle ready for HTTPS GitHub Pages / LAN HTTP | M6 | survey_3 |

---

## Milestones

| # | Name | Scope | Dependencies | Status |
|---|------|-------|-------------|--------|
| M1 | Toolchain, Workspace Foundation, Core Flow, Save RAM & WASM32 ABI | Install `lld`/`wabt`/`binaryen`; create Blood workspace (`zelda_core`, `zelda_wasm`); implement `constants`, `types`, `input`, `save` (CRC32), `player` (1.5px/f + 8px snap + 16×8 hitbox + scroll), `flow` (Title/Attract/File Select/ZELDA Q2/Game Over/Ending/Subscreen), initial `game` & complete `zelda_wasm/src/abi.blood` + `scripts/build_wasm.sh`; verify real `wasm32` build & Node smoke instantiation. | none | **DONE** (`22/22` tests, `0` lint, `web/zelda.wasm` `59,460 B` `0` imports, `6/6` `100x` holds, `CLEAN` audit) |
| M2 | Complete 16×8 Overworld (Q1 & Q2), Puzzles, Secrets & Caves | Implement `overworld_data.blood` & `overworld.blood` covering all 128 Q1 + 128 Q2 screens, biomes, all 6 secret triggers, Lost Woods/Lost Hills/Eastmost Peninsula, Raft docks, Fairy Fountains, 4 Warp Halls, 4 shop tiers, Potion shops, Sword caves, Choice caves, Gambling, Secret Moblins, Door Repair, Paid Hints; wire into `game.blood` + `overworld_tests.blood`. | M1 | **DONE** (5/5 green, `38/38` tests dev/`--release`/`--guard`, `0` lint, `web/zelda.wasm` `91,435 B` `0` imports, `12/12` `100x` holds, `CLEAN` audit) |
| M3 | Complete Dungeons 1–9 (Q1 & Q2), Doors, Puzzles & Dungeon NPCs | Implement `dungeon_data.blood` & `dungeon.blood` covering all 9 Q1 & 9 Q2 labyrinths (`12×7` inner rooms), all 5 door types, push blocks, dark rooms, basement item rooms, underground tunnels, Rupee bosses, Hint Old Men (with torch retaliation), Hungry Goriya, Bomb+4 upgrades, Q2 Muggers, Map/Compass, L9 8-Triforce gate; prove Q1 & Q2 graph solvability in `dungeon_tests.blood`. | M2 | **DONE** (5/5 green Iter 4, `50/50` tests dev/`--release`/`--guard`, `0` lint, `web/zelda.wasm` `136,226 B` `0` imports, `18/18` `100x` holds, `0` traps across 696k+ states, `CLEAN` audit) |
| M4 | Combat, Equipment, Items, Drops, Bestiary & All 7 Bosses + Ganon | Implement `items.blood`, `drops.blood`, `combat.blood`, `enemies.blood`, `bosses.blood` covering all swords/beams, shield blocking matrix, all 8 B-items, all passives, Dual Kill-Counter drop system (Groups A/B/C/D/X + 10th/16th + 21f puff), Clock freeze, 10 overworld enemy families, 17 dungeon enemy/hazard types, all 7 bosses + Patra + Ganon → Zelda rescue; wire into `game.blood` + `combat_ai_tests.blood`. | M3 | **DONE** (5/5 green Iter 3, `62/62` tests dev/`--release`/`--guard`, `0` lint, `web/zelda.wasm` `204,481 B` `0` imports, `24/24` `100x` holds, `p99=0.797ms`, `CLEAN` audit) |
| M5 | Clean-Room 2C02 PPU Renderer, 2A03 4-Channel Audio Synth & Full Integration | Implement `ppu_palette.blood`, `ppu_tiles.blood`, `ppu.blood` (54-color 2C02, 256×240 RGBA8888, 64px HUD + 176px playfield, clean-room pixel art, SP0 Ring swap, scrolls, subscreen, attract/ending screens) and `apu_synth.blood`, `apu_scores.blood`, `apu.blood` (48kHz NTSC 2A03 4-ch synth, 10 original tracks + 25 SFX); finalize `game.blood` & `zelda_wasm` release build (`web/zelda.wasm`) + `ppu_apu_tests.blood` + `@budget(max_heap_allocs: 0)` check. | M4 | **DONE** (5/5 green Iter 2, `68/68` tests dev/`--release`/`--guard`, `0` lint, `web/zelda.wasm` `229,552 B` `0` imports, `30/30` `100x` holds, `p99=1.157ms`, 54-color 2C02 + 2A03 4-ch, `CLEAN` audit) |
| M6 | iPhone Safari & Android Chrome Mobile-First Web/PWA Shell | Implement complete static `web/` bundle (`index.html`, `styles.css`, `app.js`, `wasm-engine.js`, `input.js`, `audio.js`, `audio-worklet.js`, `persistence.js`, `manifest.webmanifest`, `sw.js`, `icons/`, `scripts/serve.sh`) meeting all iPhone Safari & Android Chrome portrait/landscape, multi-touch D-pad/A/B, 60Hz ProMotion-safe loop, iOS/Android Web Audio unlock/dual-path, `localStorage`/`.zsave`, Keyboard, and Web Gamepad requirements. *(Runs in parallel with M2–M5; touches ONLY `web/` and `scripts/serve.sh`.)* | M1 | **DONE** (5/5 green Iter 5, 0 defects, WebKit iPhone 15 Pro + Chromium Pixel 7 + CDP + `/zelda-blood/` subpath verified, `6/6` `ledger_m6.tsv` holds, `CLEAN` audit) |
| M7 | Final Milestone — E2E Pass (Tiers 1–4) & Tier 5 Adversarial Hardening | Phase 1: Wait for `TEST_READY.md`, run sequential Tier 1 → Tier 2 → Tier 3 → Tier 4 E2E sub-orchestrators until 100% pass across Blood native, Node WASM, and Playwright WebKit+Chromium iPhone suites. Phase 2: Dedicated Tier 5 white-box adversarial hardening sub-orchestrator (Challenger-initiated) until zero gaps remain. | M5, M6, E2E Track (`TEST_READY.md`) | IN_PROGRESS (`081f60a5339c24042fb0d79d5468a815`) |

### Parallel E2E Testing Track
| Track | Owner | Scope | Dependencies | Status |
|-------|-------|-------|-------------|--------|
| E2E Testing Track | `E2E Testing Orchestrator` | Opaque-box, requirement-driven 4-tier E2E test infrastructure (`TEST_INFRA.md`) and full test suites in `tests/` (`tests/wasm/` Node `v22` WASM host + `tests/e2e/` Playwright WebKit & Chromium iPhone 15 Pro + `tests/run_e2e.sh`) covering all 37 features; publishes `TEST_READY.md`. | none (uses locked contracts in `PROJECT.md`) | **DONE** (`TEST_READY.md` published, 5/5 green Iter 6, `431` tests, `37/37` features, `10/10` `--self-check`, `53/53` real Web, `19/19` Web + `14/14` WASM mutations, `CLEAN` audit) |

---

## Interface Contracts

### 1. `zelda_wasm` ↔ Host (Web / Node) WASM32 ABI Contract (`zelda_wasm/src/abi.blood`)
- **Target**: `wasm32-unknown-unknown`, `--emit cdylib`, `caps: []`, `ffi: Ffi { symbols: ["zelda_*"] }`
- **Host imports**: **STRICTLY ZERO** (`WebAssembly.Module.imports(module).length === 0`)
- **Blood runtime exports**: `memory`, `blood_alloc(bytes: i32, align: i32) -> i32`, `blood_free(ptr: i32, bytes: i32)`, `__blood_last_trap_ptr() -> i32`, optional `__wasm_call_ctors()`
- **Required `zelda_*` exports** (all anchored in `zelda_root`):
  - `zelda_abi_version() -> u32` (`1`)
  - `zelda_init(seed: u32) -> u64` (returns non-zero opaque `std.hot` handle)
  - `zelda_reset(handle: u64, seed: u32, hard: u32) -> u32` (`1` ok / `0` err)
  - `zelda_destroy(handle: u64) -> u32` (`1` ok / `0` err)
  - `zelda_step_frame(handle: u64, buttons: u32) -> u32` (returns flags: `0x01=ok`, `0x02=save_dirty`, `0x04=audio_ready`)
  - `zelda_framebuffer_len() -> u32` (`245760` = `256 * 240 * 4`)
  - `zelda_render_rgba(handle: u64, mut out_rgba: [u8]) -> u32` (returns `245760` or `0`)
  - `zelda_audio_sample_rate() -> u32` (`48000`)
  - `zelda_audio_samples_per_frame() -> u32` (`800`)
  - `zelda_drain_audio(handle: u64, mut out_pcm: [f32]) -> u32` (returns `f32` samples written)
  - `zelda_save_max_len() -> u32` (`2048`)
  - `zelda_save_export(handle: u64, mut out_sram: [u8]) -> u32` (returns `2048` or `0`)
  - `zelda_save_load(handle: u64, sram: [u8]) -> u32` (returns `1` valid & restored / `0` rejected, state untouched)
  - `zelda_is_save_dirty(handle: u64) -> u32` (`0` or `1`)
  - `zelda_clear_save_dirty(handle: u64) -> u32` (`1` ok / `0` err)
  - `zelda_read_telemetry(handle: u64, mut out_u32: [u32]) -> u32` (writes 16 `u32` words; returns `16` or `0`)
  - `zelda_root(flag: u32) -> u32` (keep-alive anchor for `flag == 0x5A45_4C44u32`)

### 2. Canonical NES `$4016` Controller Bitmask Contract
| Bit | Hex | Button |
|-----|-----|--------|
| 0 | `0x01` | `A` (Sword / Confirm) |
| 1 | `0x02` | `B` (Use Item / Space-skip) |
| 2 | `0x04` | `SELECT` (Freeze Pause / Menu Move) |
| 3 | `0x08` | `START` (Inventory Subscreen / Start) |
| 4 | `0x10` | `UP` |
| 5 | `0x20` | `DOWN` |
| 6 | `0x40` | `LEFT` |
| 7 | `0x80` | `RIGHT` |

- **SOCD Rule**: If `(mask & 0x30) == 0x30`, clear `0x30`; if `(mask & 0xC0) == 0xC0`, clear `0xC0`.

### 3. 16-Word Read-Only Telemetry Layout (`zelda_read_telemetry`)
| Word | Field | Semantics |
|------|-------|-----------|
| `[0]` | `mode` | `0=Title, 1=AttractStory, 2=AttractTreasures, 3=FileSelect, 4=NameRegister, 5=Elimination, 6=Overworld, 7=Dungeon, 8=Cave, 9=Basement, 10=ScrollTransition, 11=SubscreenPause, 12=SelectFreeze, 13=Dying, 14=GameOverMenu, 15=Ending, 16=Credits` |
| `[1]` | `screen_id` | Overworld `row*16 + col` (`0..127`; start `H-8` = `119`); Dungeon `row*8 + col` (`0..63`) |
| `[2]` | `dungeon_id` | Low byte `0` (Overworld/Cave) or `1..9` (Level 1–9); bit 8 (`0x100`) = Quest 2 active |
| `[3]` | `link_x` | Link X pixel (`0..255`) |
| `[4]` | `link_y` | Link Y pixel (`0..239`, playfield `64..239`) |
| `[5]` | `link_dir` | `0=Up, 1=Down, 2=Left, 3=Right` |
| `[6]` | `hp_half` | Current HP in half-hearts (`0..32`, starts `6`) |
| `[7]` | `max_hp_half` | Max HP in half-hearts (`6..32`, starts `6`) |
| `[8]` | `rupees` | Wallet (`0..255`) |
| `[9]` | `keys` | Low byte keys (`0..9`); bit 8 (`0x100`) = Magical Key owned |
| `[10]` | `bombs_packed` | Low byte `bombs (0..16)`; bits `8..15` = `max_bombs (8\|12\|16)` |
| `[11]` | `triforce_mask` | Bits `0..7` = Triforce pieces 1..8; bit 8 (`0x100`) = Triforce of Power; bit 9 (`0x200`) = Zelda rescued |
| `[12]` | `equip_packed` | Bits `0..2` = sword (`0..3`); `3..4` = shield (`0..1`); `5..6` = ring (`0..2`); `8..15` = passives (`b8=Raft, b9=Ladder, b10=Bracelet, b11=Book, b12=MagKey, b13=Letter, b14=Bow, b15=SilverArrow`) |
| `[13]` | `b_item_packed` | Low byte `equipped_b_item_id`; bits `8..15` = active enemies; bits `16..23` = active projectiles |
| `[14]` | `frame_lo` | Low 32 bits of total stepped frames |
| `[15]` | `frame_hi_flags` | Low 16 bits `frame_hi`; bits `16..23` = deaths low8; `b24=clock_active`; `b25=sword_cursed`; `b26=dark_unlit`; `b27=save_dirty` |

### 4. Deterministic Save RAM Format (`2048` bytes)
- Bytes `0..4`: ASCII magic `"ZBLD"` (`0x5A, 0x42, 0x4C, 0x44`)
- Bytes `4..6`: `u16` little-endian schema version (`1`)
- Bytes `6..8`: `u16` little-endian flags (`0`)
- Bytes `8..2044`: 3 fixed-layout Save Slots (`678` bytes/slot × 3 = `2034` bytes + 2 reserved bytes): `occupied`, `name[8]`, `quest (1|2)`, `deaths (u16)`, `max_hp_half`, `sword`, `shield`, `ring`, `b_items_bitmask`, `passives_bitmask`, `potions`, `arrows`, `candle_tier`, `boomerang_tier`, `equipped_b`, `rupees`, `keys`, `bombs`, `max_bombs`, `triforce_mask`, `overworld_secrets[16]` (128 bits), `overworld_hc_taken` (8 bits), `overworld_misc_flags[16]`, `dungeon_state[9]` (`map`, `compass`, `boss_defeated`, `triforce_taken`, `item_flags`, `rooms_visited[8]`, `doors_opened[32]`)
- Bytes `2044..2048`: `u32` little-endian IEEE 802.3 CRC32 over bytes `0..2044`

### 5. Web/PWA Shell DOM & Diagnostic Contract (`web/`)
- Canvas: `#game-canvas` (`width="256"`, `height="240"`, `image-rendering: pixelated`)
- Controls: `#dpad` (`data-control="dpad"`), `#btn-a` (`data-button="a"`), `#btn-b` (`data-button="b"`), `#btn-start` (`data-button="start"`), `#btn-select` (`data-button="select"`), `#btn-quicksave` (`data-button="quicksave"`)
- Utility buttons: `#btn-mute` (`aria-pressed`, `data-audio-state`), `#btn-save-export`, `#input-save-import`, `#btn-aspect`, `#btn-controls-toggle`
- Persistence key: `localStorage["zelda_blood_sram_v1"]` (Base64 of 2048-byte SRAM); corrupt fallback key: `localStorage["zelda_blood_sram_corrupt_backup"]`
- Read-only test hooks: `window.__zeldaAudioAnalyser` (`AnalyserNode`), `window.__zeldaDebug` (`{ isReady(), getTelemetry(), getInputMask(), getAudioState(), getFrameCount(), getAudioPath() }`)

---

## Authoritative Survey References
- `/home/antigravity/.agents/teamwork/explorer_survey_1/handoff.md` — Blood `v0.0.25` toolchain/WASM32 compiler internals & `1000xengineer`/`opengame` audit
- `/home/antigravity/.agents/teamwork/spec_miner_survey_2/handoff.md` — Complete 1986 NES *The Legend of Zelda* specification (32 feature families, 25 edge cases, Tables A–H, Q1 & Q2 dependency graphs)
- `/home/antigravity/.agents/teamwork/explorer_survey_3/handoff.md` — iPhone Safari Web/PWA architecture, multi-touch gamepad, dual-path audio, and 3-layer testing architecture
