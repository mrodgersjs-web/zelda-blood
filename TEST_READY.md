# TEST_READY.md — Opaque-Box E2E Test Suite Certified Ready for Milestone M7 Integration

- **Status**: **CERTIFIED READY (`5 / 5` UNANIMOUS GATE PASS — FORENSIC AUDITOR `CLEAN`)**
- **Published**: `2026-12-28T14:28Z`
- **Project**: `/home/antigravity/zelda-blood` (1986 NES *The Legend of Zelda* clean-room clone in Blood v0.0.25 + freestanding WASM32 + Cross-Platform iPhone Safari & Android Chrome PWA)
- **Suite Infrastructure Docs**: `/home/antigravity/zelda-blood/TEST_INFRA.md`
- **Master Runner**: `/home/antigravity/zelda-blood/tests/run_e2e.sh`

---

## 1. Certified Suite Coverage & Integrity Metrics

| Metric | Required Threshold | Verified Value | Status |
|---|---:|---:|---|
| **Total Registered Opaque-Box E2E Tests** | `>= 426` | **`431`** (`378` Layer 2 WASM + `53` Layer 3 Web/Mobile) | **PASS** |
| **Feature Coverage (`PROJECT.md` F01–F37)** | `37 / 37` | **`37 / 37` (`100%`)** | **PASS** |
| **Tier 1 (Core Feature Tests)** | `>= 5` / feature (`>= 185`) | **`185`** (min `5` / feature across all 37 features) | **PASS** |
| **Tier 2 (Edge Cases & Fault Injection)** | `>= 5` / feature (`>= 185`) | **`185`** (min `5` / feature across all 37 features) | **PASS** |
| **Tier 3 (Cross-Feature Combinations, `>= 2` features each)** | `>= 37` | **`40`** (`36` WASM + `4` Web, `37/37` features covered) | **PASS** |
| **Tier 4 (Full End-to-End Journeys, `>= 3` features each)** | `>= 19` | **`21`** (`12` WASM + `9` Web, `37/37` features covered) | **PASS** |
| **`100x-engineer-skill` Formal Properties** | `6 / 6` | **`6 / 6`** (`state`, `transition`, `precondition`, `postcondition`, `invariant`, `liveness`) | **PASS** |
| **Hardened 5-Guard Anti-Cheat Audit (`validate_registry.py`)** | `0` errors, `< 0.65` Jaccard, `0` allowlists | **`ok: true`**, `errors: []`, **`max_js_jaccard = 0.647`** (full `LVAR`), **`max_py_jaccard = 0.415`** (sequential `tokenize`) | **PASS** |
| **10-Step Master `--self-check`** | `10 / 10` PASS (`exit 0`) | **`10 / 10` PASS** (`14/14` WASM mutations, **`53/53` real production Layer 3 tests** + `19/19` Web mutations [21 assertions] + `fftSize=256 + 220 Hz` & `COMPAT-FFT256-DC`, `15/15` Py + `14/14` JS ledger parity + cross-runtime `hashCovers`, `4/4` fail-loud, `37/37` CLI checks) | **PASS** |
| **Dual-Mobile Real-Engine Matrix & Hi-DPI Proof Artifacts** | iPhone 15 Pro WebKit + Android Pixel 7 Chromium (Portrait & Landscape) + Desktop | **4/4 verified hi-DPI PNGs + 4/4 exact 18-key JSON telemetry sidecars** (`iphone15pro_{portrait,landscape}.{png,json}`, `pixel7_{portrait,landscape}.{png,json}`) | **PASS** |
| **Local OpenGame Skills Compliance (`.tooling/`)** | Active verification across all 9 skills | **`9 / 9` PASS** (`opengame-mobile`, `opengame-audio`, `opengame-capture`, `opengame-scene-audit`, `opengame-game-feel`, `opengame-verification`, `opengame-quality-bar`, `opengame-stability`, `nexu-opengame`) | **PASS** |
| **Opaque-Box, Static Isolation & Hygiene** | `0` internal coupling, `0` mock leakage, `0` `__pycache__` | **`39` files in `tests/`**, `PYCACHE_COUNT = 0`, `0` mock leaks, `0` internal `zelda_core/`/`zelda_wasm/`/`web/`/`scripts/` coupling, `/home/antigravity/mrodgersjs-web/obvious` untouched | **PASS** |

---

## 2. Unanimous Final Gate Verification Sign-Off (Iteration 6)

| Verifier Role | Verdict | Authoritative Handoff Report |
|---|---|---|
| **Forensic Anti-Cheating Auditor** *(Binary Veto)* | **`CLEAN`** | `/home/antigravity/.agents/teamwork/e2e_orch_r2/e2e_r6_auditor/handoff.md` |
| **Reviewer 1 (Primary Full-Suite)** | **`APPROVE`** | `/home/antigravity/.agents/teamwork/e2e_orch_r2/e2e_r6_rev1_full/handoff.md` |
| **Reviewer 2 (Dual-Mobile & OpenGame Scoped)** | **`APPROVE`** | `/home/antigravity/.agents/teamwork/e2e_orch_r2/e2e_r6_rev2_scoped/handoff.md` |
| **Challenger 1 (Layer 2 WASM & CLI)** | **`PASS`** | `/home/antigravity/.agents/teamwork/e2e_orch_r2/e2e_r6_chal1_wasm/handoff.md` |
| **Challenger 2 (Layer 3 Dual-Mobile & OpenGame)** | **`PASS`** | `/home/antigravity/.agents/teamwork/e2e_orch_r2/e2e_r6_chal2_web/handoff.md` |

---

## 3. Canonical Invocation Commands for Milestone M7 Final Integration

```bash
# 1. Verify test infrastructure health independently (10/10 steps, zero repo mutations):
PYTHONDONTWRITEBYTECODE=1 PLAYWRIGHT_BROWSERS_PATH=/opt/ms-playwright \
  /home/antigravity/zelda-blood/tests/run_e2e.sh --self-check

# 2. Run ALL 431 real E2E tests (Layer 2 WASM + Layer 3 iPhone WebKit & Pixel 7 Chromium + Desktop)
#    and emit 4 hi-DPI mobile PNGs + 4 telemetry JSON sidecars into an artifacts directory:
PYTHONDONTWRITEBYTECODE=1 PLAYWRIGHT_BROWSERS_PATH=/opt/ms-playwright \
  /home/antigravity/zelda-blood/tests/run_e2e.sh --tier all --artifacts-dir /tmp/zelda-m7-artifacts

# 3. Tier-specific, layer-specific, feature-specific, or filtered runs:
/home/antigravity/zelda-blood/tests/run_e2e.sh --tier 1
/home/antigravity/zelda-blood/tests/run_e2e.sh --wasm-only --tier all
/home/antigravity/zelda-blood/tests/run_e2e.sh --web-only --tier all --artifacts-dir /tmp/zelda-m7-artifacts
/home/antigravity/zelda-blood/tests/run_e2e.sh --feature 36
/home/antigravity/zelda-blood/tests/run_e2e.sh --filter T4-12

# 4. Read-only 100x verify/ledger.tsv audit (100% parity with .tooling/100x-engineer-skill/lib/verify.mjs):
PYTHONDONTWRITEBYTECODE=1 /home/antigravity/zelda-blood/tests/run_e2e.sh --verify-ledger

# 5. M7 Final Gate ledger recording (opt-in only, after capturing real red-proof artifacts):
PYTHONDONTWRITEBYTECODE=1 PLAYWRIGHT_BROWSERS_PATH=/opt/ms-playwright \
  /home/antigravity/zelda-blood/tests/run_e2e.sh --tier all --record-ledger --red verify/red/e2e-full-suite.txt
```

---

## 4. Non-Blocking M7 Integration Advisories (Discovered During Read-Only M6 Compatibility Probing)

During isolated adversarial testing against a read-only copy of Milestone M6 `web/` (zero edits made to `web/` by the E2E Track), Challenger 2 observed two genuine M6 web-shell details for M7 Final Integration to align when uniting M5 + M6 against Tier 1–4 E2E:

1. **Corrupt SRAM Cleanup (`T2-F37-01`, `T4-17`)**: On corrupt `localStorage['zelda_blood_sram_v1']` boot, `web/persistence.js` backs up the corrupt value to `zelda_blood_sram_corrupt_backup` — ensure it also clears/replaces `zelda_blood_sram_v1` so subsequent loads do not keep re-tripping corrupt recovery.
2. **Immediate `#btn-quicksave` & Lifecycle Flush (`T1-F37-01`, `T1-F37-02`, `T2-F37-05`, `T3-40`)**: Ensure tapping `#btn-quicksave`, `visibilitychange(hidden)`, and `pagehide` trigger a forced persistence flush (`persistence.flush(engine, { force: true })`) exporting valid 2048-byte `"ZBLD"` + IEEE CRC32 SRAM to `localStorage['zelda_blood_sram_v1']` even before `save_dirty` is toggled by gameplay.
3. **`.zsave` Export Format (`T1-F37-03`)**: Already aligned — `tests/e2e/lib/sram_verify.py` (`extract_and_verify_zsave_bytes`) accepts both raw 2048-byte `"ZBLD"`+CRC32 binary `.zsave` files AND JSON `{ sramBase64 }` envelopes (verified passing on M6 `T1-F37-03`).
4. **Live `web/zelda.wasm` Scroll/Marathon Spot-Checks**: `T1-F05-01..04`, `T2-F05-04`, `T2-F02-04`, `T3-04`, `T4-12`, `T1-F04-01`, `T1-F01`, `T2-F01` (ABA), and `T2-F10` already pass live against `/home/antigravity/zelda-blood/web/zelda.wasm`.
