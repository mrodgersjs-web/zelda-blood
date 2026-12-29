# E2E Testing Infrastructure & 4-Tier Verification Plan (`TEST_INFRA.md`)

- **Project**: The Legend of Zelda (1986 NES Clean-Room Clone in Blood `v0.0.25` — First Quest + Second Quest)
- **Owner**: E2E Testing Track Orchestrator (`e2e_orch_r1`)
- **Methodology**: Requirement-driven, **100% opaque-box** 4-Tier E2E verification strictly against `/home/antigravity/.agents/teamwork/ORIGINAL_REQUEST.md` and the **5 locked Interface Contracts** in `/home/antigravity/zelda-blood/PROJECT.md`.
- **Target Platforms**:
  - **Layer 2 (Engine WASM32)**: Freestanding zero-import `web/zelda.wasm` driven by **Node.js `v22.23.5`** (zero external npm dependencies).
  - **Layer 3 (Dual-Mobile + Desktop Browser)**: Static `web/` PWA bundle driven by **Python `3.12.16` (`/opt/pyenv/shims/python3`) + Playwright `1.65.2`** (`/opt/ms-playwright/{webkit-2388,chromium-1255}`) across **5 real browser profiles**:
    1. **iPhone 15 Pro — WebKit Portrait** (`393×659`, DPR `3`, `has_touch=True`, `is_mobile=True`)
    2. **iPhone 15 Pro — WebKit Landscape** (`852×393`, DPR `3`, `has_touch=True`, `is_mobile=True`)
    3. **Android Pixel 7 — Chromium Mobile Portrait** (`412×839`, DPR `2.625`, `has_touch=True`, `is_mobile=True`)
    4. **Android Pixel 7 — Chromium Mobile Landscape** (`863×360`, DPR `2.625`, `has_touch=True`, `is_mobile=True`)
    5. **Desktop — Chromium** (`1280×800`, DPR `1`, Keyboard + Web Gamepad API)
  - **GitHub Pages HTTPS Subpath Compatibility**: Verifies BOTH root `/` AND subpath `/zelda-blood/` (mimicking `https://mrodgersjs-web.github.io/zelda-blood/`) with **zero 404s** across `./zelda.wasm`, `./audio-worklet.js`, `./manifest.webmanifest`, `./sw.js`, `./icons/*`, and **zero COOP/COEP headers required**.
- **Engineering Discipline Integrations**:
  - **`DeadInternetStudios/100x-engineer-skill`**: Every test is tagged with 6-property formal verification dimensions (`state`, `transition`, `precondition`, `postcondition`, `invariant`, `liveness`), enforces mutation/negative-assertion proof (`--self-check` proves 14 WASM + 53/53 real Web + 19 Web real-browser injected defects [21 assertions] + 5 hardened JS/Python anti-cheat guards at `0.65` Jaccard + 15/15 ledger parity + Node/Python cross-hash + CLI regression checks are caught), emits `FAIL <id>` red-proof lines compatible with `/^FAIL\s+\S/m`, and provides exact 100x-parity validation (`--verify-ledger`) + opt-in M7 recording (`--record-ledger`, supporting `waived` rows, recursive directory `covers` hashing, and strict `red` proof / `ran_hash` enforcement) for the 12-column `/home/antigravity/zelda-blood/verify/ledger.tsv`.
  - **`opengamehq/opengame` + `nexu-io/opengame`**: Enforces mobile Safari & Android Chrome craft invariants (`navigator.audioSession.type='playback'` with graceful Android degradation, `'interrupted'` recovery with live PCM AC-RMS check, pointer-capture multi-touch + `pointercancel`/`lostpointercapture`/`visibilitychange`/`blur` ghost-finger reset, guarded Android `navigator.vibrate`, WCAG `>= 44×44` CSS px touch targets incl. `::after` hit boxes + iPhone `320×568` compact portrait + `backdrop-filter:blur()` WebKit regression guard, 120 Hz ProMotion / high-refresh 60 Hz timestep invariance, `MAX_STEPS <= 4` dt clamp, `<= 1`-frame input latency, settled master-bus `AnalyserNode` AC-RMS output proof defeating DC-locked audio on unlock AND unmute, autonomous app `./sw.js` subpath-scoped registration + asset regex check, real WASM input-to-telemetry routing check, and 4 hi-DPI portrait & landscape PNG screenshots paired with 4 JSON telemetry sidecars on BOTH iPhone and Android).

---

## 1. Strict Opaque-Box Boundaries & Anti-Bypass Rules

1. **Exclusive E2E Track Ownership**:
   - `/home/antigravity/zelda-blood/TEST_INFRA.md`
   - `/home/antigravity/zelda-blood/TEST_READY.md` (published ONLY after all tests pass Reviewer, Challenger, and Forensic Auditor CLEAN gates)
   - `/home/antigravity/zelda-blood/tests/**` (`tests/run_e2e.sh`, `tests/wasm/**`, `tests/e2e/**`)
2. **Forbidden Paths**: E2E tests NEVER read, import, modify, or depend on internal files in `zelda_core/`, `zelda_wasm/`, `web/` internals, `scripts/`, or `/home/antigravity/mrodgersjs-web/obvious`.
3. **Locked Contract Surfaces Only**:
   - **Layer 2 (`tests/wasm/`)**: Strictly interacts via the 17 locked `zelda_*` WASM exports + Blood runtime exports (`memory`, `blood_alloc`, `blood_free`, `__blood_last_trap_ptr`, optional `__wasm_call_ctors`), canonical 8-bit `$4016` bitmask, 16-word telemetry (`u32[16]`), `256×240` RGBA8888 framebuffer (`245,760` B), `48,000 Hz` mono `f32` PCM (`800` samples/frame), and 2048-byte SRAM (`"ZBLD"`, version `1`, flags `0`, 3×678-byte opaque slot regions + trailing IEEE 802.3 CRC32).
     - **SRAM Internal Slot Honesty**: Contract #4 does NOT byte-lock internal field offsets inside bytes `8..2044`; Layer 2 tests NEVER poke guessed offsets inside `8..2044` and instead validate header/CRC, atomic corruption rejection, slot-region byte diffs, and engine-exported SRAM round-trips.
   - **Layer 3 (`tests/e2e/`)**: Strictly interacts via Playwright against the live static HTTP server serving `web/` using Contract #5 DOM selectors (`#game-canvas`, `#dpad`, `#btn-a`, `#btn-b`, `#btn-start`, `#btn-select`, `#btn-quicksave`, `#btn-mute`, `#btn-save-export`, `#input-save-import`, `#btn-aspect`, `#btn-controls-toggle`), `localStorage["zelda_blood_sram_v1"]`, `localStorage["zelda_blood_sram_corrupt_backup"]`, `window.__zeldaAudioAnalyser`, and read-only `window.__zeldaDebug`.
4. **Fail-Loud Guarantee (Zero Production Mocks)**:
   - Any real `--tier 1|2|3|4|all` run MUST fail immediately with non-zero exit code if `web/zelda.wasm` or `web/index.html` is missing, invalid, or fails any assertion.
   - Isolated self-check fixtures (`tests/wasm/lib/self_check_wasm.mjs` and `tests/e2e/self_check_web.py`) are strictly confined to `--self-check` and are NEVER imported or reachable by `run_wasm_tests.mjs`, `run_e2e_web.py`, or any suite module (enforced by static import-isolation check inside `--self-check`!).

---

## 2. Directory Layout (`tests/`)

```text
/home/antigravity/zelda-blood/tests/
├── run_e2e.sh                        # Master E2E CLI Runner (Layers 2 + 3, --self-check, registry & ledger checks)
├── wasm/                             # Layer 2 — Node.js v22 Zero-Dependency WASM Host Harness & Suites
│   ├── run_wasm_tests.mjs            # Real WASM CLI runner (NEVER imports self_check_wasm.mjs)
│   ├── self_check.mjs                # Isolated --self-check + 14-mutation + Blood trap + 3-phase determinism verifier (+ --emit-clean-wasm)
│   ├── lib/
│   │   ├── constants.mjs             # Contracts #1–#4 constants, 128 overworld coords, 6-property kinds
│   │   ├── wasm_host.mjs             # ZeldaWasmModule (cached) + ZeldaWasmHost (hermetic) + BloodWasmTrapError + raw.*
│   │   ├── oracles.mjs               # 2C02 pixel/HUD/playfield/palette/sprite-diff, 2A03 AC-RMS/ZCR/PCM, SRAM IEEE CRC32, Telemetry, Determinism
│   │   ├── navigator.mjs             # Closed-loop dynamic passability BFS, backtracking dungeon DFS, B-item discovery/selection, strict shop/cave helpers, lazy SRAM checkpoint DAG
│   │   ├── registry.mjs              # Canonical --list --json, PASS/FAIL red-proof output, execution & JSON summary
│   │   ├── ledger.mjs                # 100x-parity 12-column verify/ledger.tsv validator (waived, recursive covers, red proof)
│   │   └── self_check_wasm.mjs       # STRICTLY ISOLATED pure-JS WASM 1.0 binary emitter + 14 fault-injection mutations
│   └── suites/
│       ├── index.mjs                 # Registers Areas 1–9 + Tier 3 WASM + Tier 4 WASM
│       ├── area01_runtime_abi.mjs    # Features #1, #2, #10 (T1: 15, T2: 15)
│       ├── area02_input_movement.mjs # Features #3, #4, #5 (T1: 15, T2: 15)
│       ├── area03_hud_flows.mjs      # Features #7, #8, #9, #11, #12 (T1: 25, T2: 25)
│       ├── area04_overworld.mjs      # Features #13, #14, #15, #16 (T1: 20, T2: 20)
│       ├── area05_economy_caves.mjs  # Features #17, #18 (T1: 10, T2: 10)
│       ├── area06_dungeons.mjs       # Features #19, #20, #21, #22 (T1: 20, T2: 20)
│       ├── area07_combat_items.mjs   # Features #6, #23..#28 (T1: 35, T2: 35)
│       ├── area08_bestiary_bosses.mjs# Features #29, #30, #31 (T1: 15, T2: 15)
│       ├── area09_ppu_apu.mjs        # Features #32, #33 (T1: 10, T2: 10)
│       ├── tier3_combinations.mjs    # T3-01..T3-36 (36 WASM pairwise tests)
│       └── tier4_scenarios.mjs       # T4-01..T4-12 (12 WASM multi-feature workflows)
└── e2e/                              # Layer 3 — Python Playwright Dual-Mobile (iPhone WebKit + Android Pixel 7 Chromium) + Desktop
    ├── __init__.py
    ├── run_e2e_web.py                # Real Web CLI runner (NEVER imports self_check_web.py)
    ├── validate_registry.py          # Unified cross-layer registry completeness, 6-property & 5-Guard JS+Python AST audit (0.65 Guard 5 + --self-check)
    ├── verify_ledger.py              # 100x-parity 12-column verify/ledger.tsv validator, opt-in M7 --record-ledger, & 15-case + cross-hash --self-check
    ├── self_check_web.py             # STRICTLY ISOLATED real-WASM temp-dir fixture: 53/53 REAL Layer 3 suite PASS + 19 real-browser mutations (21 assertions)
    ├── lib/
    │   ├── __init__.py
    │   ├── server.py                 # Threaded HTTP server (root / & /zelda-blood/ subpath, strict MIME, 0 COOP/COEP, fail-loud)
    │   ├── browser_harness.py        # 5-profile browser matrix + opt-in init_scripts (synthetic pointer capture >=1000, rAF virtual clock, audio spy, Private Mode, Gamepad)
    │   ├── probes.py                 # Opaque-box Contract #5 probes across iPhone WebKit + Android Pixel 7 Chromium + Desktop (settled AC-RMS, sidecar JSONs, blur guard)
    │   └── sram_verify.py            # Pure-stdlib 2048B "ZBLD" + IEEE CRC32 verifier & hi-DPI PNG pixel-variance verifier (PIL + zlib fallback)
    └── suites/
        ├── __init__.py
        ├── f34_canvas_loop.py        # Feature #34 (T1: 5, T2: 5) — iPhone + Android Canvas, 100dvh, 320x568 SE, 120Hz, dt clamp
        ├── f35_input_controls.py     # Feature #35 (T1: 5, T2: 5) — iPhone + Android Multi-touch, >=44px, ghost-finger (incl. visibilitychange), touch-action, KB, Gamepad, SOCD
        ├── f36_ios_audio.py          # Feature #36 (T1: 5, T2: 5) — iOS WebKit + Android Chrome audio unlock, Worklet/BufferSource, settled AC-RMS, mute, interrupted, subpath worklet
        ├── f37_persistence_pwa.py    # Feature #37 (T1: 5, T2: 5) — localStorage SRAM CRC32, visibilitychange flush, corrupt backup, Private Mode, .zsave, iOS+Android PWA, /zelda-blood/
        ├── tier3_web_combos.py       # T3-37..T3-40 (4 Web↔WASM dual-mobile pairwise combos)
        └── tier4_mobile_journeys.py  # T4-13..T4-21 (9 workflows: iPhone P/L, Pixel 7 P/L, /zelda-blood/, Desktop, .zsave, LAN+Private, Audio Interrupt, Cross-Layer A/V Parity, 4 PNG+JSON sidecars)
```

---

## 3. 10 Independent Requirement Feature Areas & 4-Tier Coverage Matrix (`>= 431` Tests)

Tests are organized by **10 independent requirement feature areas** (NEVER mirroring M1–M6 implementation milestones) covering all **37 features (`#1..#37`)**:

| Area | Requirement Feature Area | Features | Layer | Tier 1 (`>=5`/feat) | Tier 2 (`>=5`/feat) |
|---|---|---|---|---:|---:|
| **A1** | Runtime, ABI & Determinism | `#1, #2, #10` | Layer 2 (`wasm`) | 15 | 15 |
| **A2** | Input, Movement & Camera Transitions | `#3, #4, #5` | Layer 2 (`wasm`) | 15 | 15 |
| **A3** | HUD, UI Flows & Lifecycle Persistence | `#7, #8, #9, #11, #12` | Layer 2 (`wasm`) | 25 | 25 |
| **A4** | Overworld Grid, Biomes, Secrets & Puzzles | `#13, #14, #15, #16` | Layer 2 (`wasm`) | 20 | 20 |
| **A5** | Economy, Shops & Cave NPCs | `#17, #18` | Layer 2 (`wasm`) | 10 | 10 |
| **A6** | Dungeons, Doors, Room Mechanics & Dungeon NPCs | `#19, #20, #21, #22` | Layer 2 (`wasm`) | 20 | 20 |
| **A7** | Combat, Swords, Shields, Items, Passives, Drops & Clock | `#6, #23..#28` | Layer 2 (`wasm`) | 35 | 35 |
| **A8** | Bestiary, Hazards, Bosses & Ganon → Zelda | `#29, #30, #31` | Layer 2 (`wasm`) | 15 | 15 |
| **A9** | Clean-Room 2C02 PPU & 2A03 Audio Output | `#32, #33` | Layer 2 (`wasm`) | 10 | 10 |
| **A10** | Dual-Mobile (iPhone Safari + Android Chrome) Web/PWA Shell, Multi-Touch, Audio & Persistence | `#34, #35, #36, #37` | Layer 3 (`web`) | >= 20 | >= 20 |
| **Tier 3** | Cross-Feature Pairwise Combinations (covering all 37 features) | `#1..#37` | Layer 2 (`36`) + Layer 3 (`>=4`) | — | **>= 40** (`>= 37` req) |
| **Tier 4** | Real-World Application Workflows (Q1/Q2 campaigns, 60k marathon, iPhone P/L, Android Pixel 7 P/L, `/zelda-blood/`, Desktop, Cross-Layer Parity) | `#1..#37` | Layer 2 (`12`) + Layer 3 (`9`) | — | **21** (`>= 19` req) |
| **Total** | **Complete 4-Tier Opaque-Box Suite** | **37 / 37** | **Layer 2 + Layer 3** | **>= 185** | **>= 185 (+ >=61 T3/T4 = >= 431 total)** |

### Canonical Shared `--list --json` Descriptor Schema
Both `node tests/wasm/run_wasm_tests.mjs --list --json` and `python3 tests/e2e/run_e2e_web.py --list --json` emit a JSON array of objects with exact fields:
```json
{
  "id": "T1-F01-01",
  "layer": "wasm",
  "tier": 1,
  "features": [1],
  "area": "A1",
  "properties": ["invariant"],
  "profile": "DIRECT-FAST",
  "title": "Zero host imports and complete 17 zelda_* + Blood runtime exports"
}
```
- `properties`: non-empty array of canonical `100x-engineer-skill` values: `"state"`, `"transition"`, `"precondition"`, `"postcondition"`, `"invariant"`, `"liveness"`.
- `tests/e2e/validate_registry.py` enforces across the merged JSON arrays: unique IDs, all 37 features covered with `>=5` Tier 1 and `>=5` Tier 2 each, `>=37` Tier 3 (`>=2` distinct features each), `>=19` Tier 4 (`>=3` distinct features each), `>=426` grand total, all 6 formal properties exercised, and zero placeholder/skip/empty test bodies!

---

## 4. Layer 2 Technical Specification (Node.js `v22` Zero-Dependency WASM Host)

1. **Module & Hermetic Instance Lifecycle (`wasm_host.mjs`)**:
   - `ZeldaWasmModule.fromFile(path)` validates existence (fail-loud `ArtifactMissingError`), `WebAssembly.validate(bytes)`, `WebAssembly.Module.imports(mod).length === 0`, and all 21 mandatory exports (`memory`, `blood_alloc`, `blood_free`, `__blood_last_trap_ptr`, and all 17 `zelda_*` functions) plus optional `__wasm_call_ctors()`.
   - Each test gets a fresh isolated `WebAssembly.Instance` (`ZeldaWasmHost`) to avoid Blood's `HOT_WASM_SLOTS = 1024` limit and cross-test heap contamination.
   - Pre-allocates 16-byte-aligned scratch buffers via `blood_alloc`: `fb (245760 B)`, `pcm (3200×4 B)`, `sram (2048 B)`, `telemetry (16×4 B)`, refreshes TypedArray views immediately after any `memory.grow` (recording `byteLength` as a primitive number before calls since V8 sets detached `ArrayBuffer.byteLength` to `0`), returns snapshot copies by default to eliminate aliasing, and decodes Blood `v0.0.25`'s exact 16-byte `@__blood_last_trap` struct (`{ kind, expr_id, fn_name_or_id, fn_len }`) on `WebAssembly.RuntimeError`.
   - Trap-provoking negative tests (e.g., `(ptr=0, len=16)`) execute on dedicated disposable instances.
2. **Oracles (`oracles.mjs`)**:
   - **2C02 PPU**: `245,760`-byte length, 100% opaque `alpha === 0xFF`, `<= 54` distinct RGB colors globally (clean-room 2C02 constraint without brittle single-emulator RGB LUT mismatch), HUD (`y=0..63`) vs playfield (`y=64..239`) SHA-256 split (proving stationary HUD during 64f H-scroll & 44f V-scroll), region diffs, and bit-exact SHA-256 replay determinism.
   - **2A03 APU**: exact `800` samples/frame accounting, 0 `NaN`/Inf, bounded `[-1.0, 1.0]`, DC offset, **AC-RMS** (defeats constant DC-rail false positives), zero-crossing rate (ZCR), waveform chunk delta on SFX preemption, and bit-exact PCM SHA-256 determinism.
   - **SRAM**: exact IEEE 802.3 CRC32 (reflected `0xEDB88320`, verified against `"123456789" -> 0xCBF43926`), `"ZBLD"` magic, `ver=1`, `flags=0`, payload/CRC/magic/version/length corruption helpers, and opaque slot-region byte diffs.
   - **Telemetry**: full 16-word decoder + global invariants (`mode <= 16`, `hp <= max_hp <= 32`, `rupees <= 255`, `keys <= 9`, `bombs <= max_bombs <= 16`, `link_y >= 64` in playfield modes, `hasMagicalKey === hasMagKeyEquip`).
3. **Closed-Loop Gameplay Driver (`navigator.mjs`)**:
   - Strict FileSelect/NameRegister calibration (`enterFileSelect({ strict: true })`, `ZELDA -> quest2 === true` verifying NES 11-col keyboard width), stall-detecting dynamic passability BFS walker, HUD-invariant `scrollToNeighbor`, Lost Woods (`B-7`: `N,W,S,W`) / Lost Hills (`L-2`: `N×4`) / Eastmost Peninsula (`P-2→P-1`) solvers, fail-loud `requireEnterLocalCaveOrDungeon`, `buyShopItem`, `discoverOwnedBItemIds`/`acquireAndRecordBItemId`/`selectBItem`, `acquirePowerBracelet`, `ensureRupees`, `contractQ2RedBubbleCurse`, phase-synchronized audio oracle `minPhaseAlignedAudioRmsDiff`, proximity+audio-verified `verifyFrontalShieldDeflection` & `verifyProjectileBypass`, backtracking multi-room `exploreDungeonForGoal` (with `entryDir`, `tryPushBlocks`, `tryBombWalls`, `onRoomEnter`), `huntClockOnOverworld` + `locateAndEngageFrozenEnemy`, and lazy in-run engine-authored SRAM checkpoint DAG (`CP_WOODEN_SWORD`, `CP_SHOP_FUNDED`, `CP_250R_WALLET`, `CP_250R_BLUE_RING`, `CP_FIVE_HEARTS` [L1 Bow-first before Triforce warp], `CP_WHITE_SWORD`, `CP_RAFT`, `CP_LADDER`, `CP_RECORDER`, `CP_L8_ITEMS`, `CP_ALL8_TRIFORCE` [with E-5 Wooden Arrow & rupee reserve], `CP_Q2_ZELDA`, `CP_Q2_RECORDER`, plus `enterL9WithAll8Triforces` / `enterL9GanonRoom` [explicit Silver Arrow equip before Ganon stun] / `triggerZeldaEnding`).
   - **Band D Late-Game Note (M7)**: Tests spanning late dungeons L6–L9 / Ganon / Ending run the autonomous checkpointed progression chain and fail loudly if unreachable; M7 may also validate via deterministic pure-ABI `$4016` input replay scripts or authentic engine-exported SRAM fixtures supplemented by Layer 1 `blood test` white-box proofs — never via cheat exports or silent skips.
4. **Isolated `--self-check` Synthetic WASM & 14 Mutation Checks (`self_check.mjs` + `self_check_wasm.mjs`)**:
   - Pure-JS WebAssembly 1.0 binary emitter (~2.9 KiB, zero external tools) emitting all 22 exports with real in-WASM IEEE CRC32, Blood trap struct, `memory.grow` allocator, SOCD, RGBA render, and oscillating `f32` PCM.
   - Proves positive PASS on clean binary (including Blood `v0.0.25` `@__blood_last_trap` decoding, 3-phase determinism, and `minPhaseAlignedAudioRmsDiff` shifted-phase identity vs added-tone divergence) AND negative FAIL detection on **14 injected faults**: `injectHostImport`, `skipExport`, `corruptAlpha`, `tooManyColors`, `nanAudio`, `silentAudio`, `dcLockedAudio`, `acceptBadCrc`, `leakMemory`, `brokenSocd`, `badHandleAccept`, `nondetSecondHandle`, `flatNoHud`, `diagonal8Way`.

---

## 5. Layer 3 Technical Specification (Python Playwright Dual-Mobile iPhone + Android + Desktop)

1. **Runtime & Environment**:
   - Uses pre-installed `/opt/pyenv/shims/python3` (`3.12.16`) + Playwright `1.65.2` + `PLAYWRIGHT_BROWSERS_PATH=/opt/ms-playwright` (`webkit-2388`, `chromium-1255`) + stdlib (+ `PIL` with pure-stdlib `zlib` PNG fallback; zero `pytest`/`numpy` dependency).
2. **Static HTTP Server (`tests/e2e/lib/server.py`)**:
   - Threaded `127.0.0.1:0` server supporting root `/` AND `--mount-prefix /zelda-blood` (returning HTTP `301` for `/zelda-blood` → `/zelda-blood/` and strict HTTP `404` for any out-of-prefix request like `/zelda.wasm`!).
   - Explicitly overrides `guess_type()` for `.wasm → application/wasm`, `.js → text/javascript; charset=utf-8`, `.webmanifest → application/manifest+json`, sets `Cache-Control: no-store`, explicitly omits COOP/COEP headers, and fails loudly on missing `web/index.html` or `web/zelda.wasm` (except when `override_wasm_mime` is set for the `arrayBuffer()` fallback test).
3. **5-Profile Cross-Platform Browser Matrix (`tests/e2e/lib/browser_harness.py`)**:
   - `webkit_iphone_portrait` (`p.devices["iPhone 15 Pro"]`, `393×659`, DPR `3`, `default_browser_type` stripped)
   - `webkit_iphone_landscape` (`852×393`, DPR `3`)
   - `chromium_pixel7_portrait` (`p.devices["Pixel 7"]`, `412×839`, DPR `2.625`, `default_browser_type` stripped)
   - `chromium_pixel7_landscape` (`p.devices["Pixel 7 landscape"]`, `863×360`, DPR `2.625`)
   - `chromium_desktop` (`1280×800`, `has_touch=False`)
   - Fresh isolated `BrowserContext` per test with automatic zero-error capture (`console_errors`, `page_errors`, `failed_requests`, COOP/COEP header audit).
   - Scoped opt-in `init_scripts`: `SYNTHETIC_POINTER_CAPTURE_BRIDGE` (strictly `pointerId >= 1000`, leaving real `locator.tap()` pointers `< 1000` unshimmed to avoid W3C `NotFoundError` on synthetic multi-touch events while preserving real touch capture fidelity), `RAF_VIRTUAL_CLOCK_HARNESS`, `AUDIO_INTERRUPTION_AND_SESSION_SPY`, `NON_SECURE_AUDIO_FALLBACK_INIT`, `SAFARI_PRIVATE_MODE_INIT`, `MOCK_GAMEPAD_INIT`.
4. **Dual-Mobile Probes & Screenshots (`probes.py` + `sram_verify.py`)**:
   - Verifies on **BOTH iPhone 15 Pro (WebKit) AND Android Pixel 7 (Chromium Mobile)** in Portrait & Landscape: `256×240` pixelated canvas, `100dvh` & safe-area fit with zero horizontal overflow and zero canvas/control overlap (including Android's compact `360px`-tall landscape!), `>= 44×44` CSS px hit boxes (incl. resolved `::after`), continuous D-pad slide + 45° hysteresis + simultaneous B/A multi-touch (`<= 1`f latency), `pointercancel`/`visibilitychange`/`blur` ghost-finger reset (`mask === 0`), guarded Android `navigator.vibrate`, 120 Hz ProMotion/high-refresh 60 Hz pacing (`58..62` steps/s) & `+5000 ms` dt clamp (`<= 4` steps), Web Audio lazy/suspended → `'running'` unlock + `AnalyserNode` RMS > 0 + `'interrupted'` recovery + Path B `AudioBufferSourceNode` fallback, `localStorage["zelda_blood_sram_v1"]` 2048B `"ZBLD"` CRC32 reload persistence + corrupt backup + Private/Incognito resilience + `.zsave` export/import, iOS Home Screen + Android Chrome Install (`display: "standalone"`, `192/512` icons + Apple `180` icon) under `/zelda-blood/` with 0 404s, and 4 verified non-blank hi-DPI screenshots (`iphone15pro_portrait.png`, `iphone15pro_landscape.png`, `pixel7_portrait.png`, `pixel7_landscape.png`).
5. **Isolated `--self-check` Real-WASM Web Fixture: 53/53 Real Production Suite + 19 Mutation Checks (`self_check_web.py`)**:
   - Builds a temporary compliant Contract #5 bundle backed by the real 22-export Contract #1 WASM emitted via `node tests/wasm/self_check.mjs --emit-clean-wasm`, runs the **ENTIRE 53/53 REAL production `run_e2e_web.py --tier all` suite** across iPhone WebKit (Portrait/Landscape), Android Pixel 7 Chromium (Portrait/Landscape), and Desktop Chromium (verifying 4 hi-DPI PNGs + 4 JSON telemetry sidecars + `/zelda-blood/` subpath + zero COOP/COEP), AND proves **19 concrete injected real-browser defects (21 assertions, `MUT-WEB-01..MUT-WEB-19`)** are caught: console error, `<44px` touch target, 120 Hz 2× speed bug, stuck `pointercancel`/`lostpointercapture` ghost-finger, `/zelda-blood/` absolute `/zelda.wasm` 404, blank solid-black canvas & canvas/D-pad overlap, bad SRAM CRC32, silent audio gain `0`, unmute staying silent, omitted `./sw.js` registration, fake-JS shell bypassing WASM, DC-locked `+0.35` audio caught by settled AC-RMS, dropped `visibilitychange` SRAM flush (`T2-F37-05`), dropped `visibilitychange` input clear (`T2-F35-02`), dropped corrupt SRAM backup, root-absolute `sw.js` paths & manifest `scope: "/"`, `#game-canvas` `touch-action: auto` (`T2-F35-05`), iPhone WebKit `backdrop-filter: blur()` over canvas, and bypassed `AudioWorklet` under `/zelda-blood/` (`T2-F36-05`).

---

## 6. Unified Master Runner CLI (`tests/run_e2e.sh`)

```bash
tests/run_e2e.sh [OPTIONS]
  --tier 1|2|3|4|all        Run specified tier(s) against real web/zelda.wasm & web/ (default: all)
  --wasm-only               Run Layer 2 (Node v22 WASM host tests) only
  --web-only                Run Layer 3 (Python Playwright iPhone + Android + Desktop tests) only
  --self-check              Run full 10-step parallel-track self-verification:
                              1. bash -n + executable bit on tests/run_e2e.sh
                              2. node --check on all tests/wasm/**/*.mjs
                              3. python3 -m py_compile (temp cache) on all tests/e2e/**/*.py
                              4. validate_registry.py --self-check (all 5 hardened JS+Python anti-cheat guards catch planted cheats)
                              5. Unified cross-layer registry audit (37 features, 185 T1, 185 T2, 40 T3, 21 T4, 431 total, 6-property tags, 5 anti-cheat guards at 0.65 Guard 5)
                              6. verify_ledger.py --self-check (15/15 100x ledger parity + Node/Python cross-hash checks)
                              7. Layer 2 isolated WASM self-check + 14 mutation checks + static import isolation + Blood trap + 3-phase determinism + phase-aligned audio self-check
                              8. Layer 3 isolated iPhone WebKit + Android Pixel 7 Chromium real-WASM self-check (53/53 REAL production tests + 4 PNG/JSON sidecars + 19 real-browser mutations / 21 assertions)
                              9. Fail-loud missing-artifact & --record-ledger refusal checks on empty temp project root
                             10. Automated CLI regression & cross-layer --filter dispatch checks across all 3 runners
  --feature <1..37>         Filter execution/listing to a single feature ID
  --filter <pattern>        Filter execution/listing by test ID/title substring
  --list                    List registered tests without executing them
  --json                    Emit machine-readable JSON output
  --project-root <dir>      Override project root (default: parent of tests/)
  --artifacts-dir <dir>     Save iPhone & Android PNG screenshots + telemetry sidecars + JSON report
  --wasm <path>             Override WASM binary path for Layer 2 (default: <project-root>/web/zelda.wasm)
  --red <path>              Optional red-proof file path for --record-ledger (default: verify/red/<id>.txt)
  --verify-ledger           Read-only validation of <project-root>/verify/ledger.tsv (12-column 100x schema)
  --record-ledger           Opt-in M7-only: record passing real-tier E2E proofs into verify/ledger.tsv (refused in --self-check & with --filter)
  --help, -h                Show usage and exit 0
```

- **Exit Code Contract**: Exits `0` **ONLY** when `executed > 0 && failed == 0 && skipped == 0`. Missing `web/zelda.wasm` or `web/index.html` during any real `--tier` run exits `2` with explicit `[FAIL-LOUD]` diagnostic on `stderr`.
- **Red-Proof Formatting**: Failing tests emit `FAIL <test_id> — <reason>` lines matching `100x-engineer-skill`'s `/^FAIL\s+\S/m` mutation verifier.

---

## 7. Local OpenGame Skills & Craft/QA Gate Integration

Both cloned OpenGame repositories under `/home/antigravity/zelda-blood/.tooling/` are actively consulted by the E2E Test Writer and Verification Wave (Reviewers & Challengers) to harden Layer 3 (`tests/e2e/`) and cross-layer QA gates:

- **Local OpenGame Skill Sources**:
  - `/home/antigravity/zelda-blood/.tooling/opengamehq/skills/` (`opengame-verification`, `opengame-capture`, `opengame-mobile`, `opengame-quality-bar`, `opengame-scene-audit`, `opengame-stability`, `opengame-audio`, `opengame-game-feel`)
  - `/home/antigravity/zelda-blood/.tooling/nexu-opengame/skills/` (`opengame/SKILL.md`, `opendesign/`, `openmotion-game/`)
- **Concrete OpenGame Checks Enforced in `tests/`**:
  1. **`opengame-mobile`**: Dual-mobile iPhone 15 Pro (WebKit) & Android Pixel 7 (Chromium Mobile) portrait + landscape layout (plus iPhone SE `320×568` compact portrait) read from live `innerWidth`/`innerHeight` & `100dvh`, `>= 44×44` CSS px hit targets (incl. `::after`), zero canvas/control overlap, `touch-action: none` on `#game-canvas` and all touch controls, iOS WebKit `backdrop-filter: blur()` regression guard, pointer-captured multi-touch + `pointercancel`/`lostpointercapture`/`visibilitychange`/`blur` ghost-finger reset, `navigator.audioSession.type='playback'` with graceful Android fallback, and `'interrupted'` recovery.
  2. **`opengame-audio`**: "QA without ears" settled master-bus `AnalyserNode` time-domain AC-RMS proof after real first-gesture unlock (defeating DC-locked audio), smooth mute/unmute ramp verification, `/zelda-blood/` AudioWorklet subpath loading check (`T2-F36-05`), and non-secure HTTP `AudioBufferSourceNode` fallback proof.
  3. **`opengame-capture` & `opengame-scene-audit`**: Automated hi-DPI PNG screenshot capture paired with JSON telemetry sidecars (`profile`, `browser_engine`, `filename`, `url`, `viewport`, `dpr`, `canvasRect`, `mode`, `screenId`, `linkX`, `linkY`, `frameCount`, `frameDeltaDuringCapture`, `frameLo`, `audioState`, `pixelStats`, `png`, `capturedAtUtc`) across all 4 mobile orientations (`iphone15pro_portrait.{png,json}`, `iphone15pro_landscape.{png,json}`, `pixel7_portrait.{png,json}`, `pixel7_landscape.{png,json}`) verified for non-blank pixel variance, valid color diversity, live frame progression, exact viewport framing, and zero console/page/HTTP errors.
  4. **`opengame-stability`, `opengame-game-feel`, `opengame-quality-bar` & `opengame-verification`**: Fixed-timestep 60 Hz ProMotion/120 Hz immunity, `+5000 ms` dt spike clamp (`MAX_STEPS <= 4`), `<= 1`-frame input latency, 60,000-frame zero-memory-leak same-instance dual-handle WASM marathon stability, zero-error session discipline, and mutation-tested negative assertions (`14` WASM + `53/53` real Web + `19` real-browser Web injected defects [21 assertions] + `5` hardened JS/Python anti-cheat guards at `0.65` Guard 5 + `15/15` ledger parity + CLI regression checks in `--self-check`).
  5. **`nexu-opengame` Game Gates & Review Rubric**: End-to-end playability gates (boot → title → file select → active gameplay → combat → save/reload → multi-orientation mobile ergonomics) verified under both root `/` and GitHub Pages `/zelda-blood/` subpath serving with zero COOP/COEP headers.
