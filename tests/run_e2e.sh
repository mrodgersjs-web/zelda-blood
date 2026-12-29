#!/usr/bin/env bash
# Unified Master E2E Test Runner for The Legend of Zelda (Blood v0.0.25 + Dual-Mobile Web/PWA).
# Coordinates Layer 2 (Node.js v22 WASM host) + Layer 3 (Python Playwright iPhone WebKit +
# Android Pixel 7 Chromium Mobile + Desktop Chromium), 5-guard cross-layer registry & AST audits,
# isolated 10-step --self-check (14 WASM + 53/53 real Web + 19 Web mutation checks + 15 ledger parity + CLI checks), and
# 100x verify/ledger.tsv integration.

set -euo pipefail

TESTS_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
DEFAULT_PROJECT_ROOT="$(cd -- "$TESTS_DIR/.." && pwd)"

PYTHON_BIN="${ZELDA_PYTHON:-/opt/pyenv/shims/python3}"
if [[ ! -x "$PYTHON_BIN" ]]; then
  PYTHON_BIN="$(command -v python3)"
fi
NODE_BIN="${ZELDA_NODE:-$(command -v node)}"

export PLAYWRIGHT_BROWSERS_PATH="${PLAYWRIGHT_BROWSERS_PATH:-/opt/ms-playwright}"
export PYTHONDONTWRITEBYTECODE=1

TIER="all"
WASM_ONLY=0
WEB_ONLY=0
SELF_CHECK=0
FEATURE=""
FILTER=""
LIST_ONLY=0
JSON_MODE=0
PROJECT_ROOT="$DEFAULT_PROJECT_ROOT"
ARTIFACTS_DIR=""
VERIFY_LEDGER=0
RECORD_LEDGER=0
WASM_PATH=""
RED_PATH=""

usage() {
  cat <<'EOF'
Usage: tests/run_e2e.sh [OPTIONS]
  --tier 1|2|3|4|all        Run specified tier(s) against real web/zelda.wasm & web/ (default: all)
  --wasm-only               Run Layer 2 (Node v22 WASM host tests) only
  --web-only                Run Layer 3 (Python Playwright iPhone + Android + Desktop tests) only
  --self-check              Run full 10-step parallel-track self-verification:
                              1. bash -n + executable bit on tests/run_e2e.sh
                              2. node --check on all tests/wasm/**/*.mjs
                              3. python3 -m py_compile (temp cache) on all tests/e2e/**/*.py
                              4. validate_registry.py --self-check (all 5 hardened JS+Python anti-cheat guards)
                              5. Unified cross-layer registry completeness, 6-property & 5-guard audit (0.65 Guard 5)
                              6. verify_ledger.py --self-check (15/15 100x ledger parity + Node/Python cross-hash)
                              7. Layer 2 isolated WASM self-check + 14 mutations + isolation + determinism + 14 ledger
                              8. Layer 3 isolated iPhone WebKit + Pixel 7 Chromium real-WASM self-check (53/53 + 19 mutations)
                              9. Fail-loud missing-artifact & --record-ledger refusal checks on empty temp root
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
  --record-ledger           Opt-in M7-only: record passing real-tier E2E proofs into verify/ledger.tsv
                            (refused in --self-check and refused with ad-hoc --filter)
  --help, -h                Show usage and exit 0
EOF
}

require_opt_arg() {
  local flag="$1"
  local argc="$2"
  local val="${3:-}"
  if [[ "$argc" -lt 2 || -z "$val" || "$val" == --* ]]; then
    echo "[FAIL-LOUD] Missing value for ${flag}" >&2
    usage >&2
    exit 2
  fi
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --tier)
      require_opt_arg "$1" "$#" "${2:-}"
      TIER="$2"
      shift 2
      ;;
    --wasm-only)
      WASM_ONLY=1
      shift
      ;;
    --web-only)
      WEB_ONLY=1
      shift
      ;;
    --self-check)
      SELF_CHECK=1
      shift
      ;;
    --feature)
      require_opt_arg "$1" "$#" "${2:-}"
      FEATURE="$2"
      shift 2
      ;;
    --filter)
      require_opt_arg "$1" "$#" "${2:-}"
      FILTER="$2"
      shift 2
      ;;
    --list)
      LIST_ONLY=1
      shift
      ;;
    --json)
      JSON_MODE=1
      shift
      ;;
    --project-root)
      require_opt_arg "$1" "$#" "${2:-}"
      PROJECT_ROOT="$2"
      shift 2
      ;;
    --artifacts-dir)
      require_opt_arg "$1" "$#" "${2:-}"
      ARTIFACTS_DIR="$2"
      shift 2
      ;;
    --wasm)
      require_opt_arg "$1" "$#" "${2:-}"
      WASM_PATH="$2"
      shift 2
      ;;
    --red)
      require_opt_arg "$1" "$#" "${2:-}"
      RED_PATH="$2"
      shift 2
      ;;
    --verify-ledger)
      VERIFY_LEDGER=1
      shift
      ;;
    --record-ledger)
      RECORD_LEDGER=1
      shift
      ;;
    --help|-h)
      usage
      exit 0
      ;;
    *)
      echo "[FAIL-LOUD] Unknown argument: $1" >&2
      usage >&2
      exit 2
      ;;
  esac
done

if [[ "$WASM_ONLY" -eq 1 && "$WEB_ONLY" -eq 1 ]]; then
  echo "[FAIL-LOUD] Cannot specify both --wasm-only and --web-only" >&2
  exit 2
fi

case "$TIER" in
  1|2|3|4|all) ;;
  *)
    echo "[FAIL-LOUD] Invalid --tier value: $TIER (expected 1|2|3|4|all)" >&2
    exit 2
    ;;
esac

if [[ -n "$FEATURE" ]]; then
  if [[ ! "$FEATURE" =~ ^[0-9]+$ ]] || [[ "${#FEATURE}" -gt 9 ]] || (( 10#$FEATURE < 1 || 10#$FEATURE > 37 )); then
    echo "[FAIL-LOUD] Invalid --feature value: $FEATURE (expected integer 1..37)" >&2
    exit 2
  fi
  FEATURE="$((10#$FEATURE))"
fi

if [[ "$SELF_CHECK" -eq 1 && "$RECORD_LEDGER" -eq 1 ]]; then
  echo "[FAIL-LOUD] --record-ledger is strictly refused during --self-check" >&2
  exit 2
fi

if [[ "$RECORD_LEDGER" -eq 1 && -n "$FILTER" ]]; then
  echo "[FAIL-LOUD] --record-ledger cannot be combined with ad-hoc --filter" >&2
  exit 2
fi

# Verify runtime interpreters.
if [[ -z "$NODE_BIN" || ! -x "$NODE_BIN" ]]; then
  echo "[FAIL-LOUD] node binary not found" >&2
  exit 2
fi
NODE_MAJOR="$("$NODE_BIN" -e 'console.log(process.versions.node.split(".")[0])')"
if [[ "$NODE_MAJOR" -lt 22 ]]; then
  echo "[FAIL-LOUD] Node.js >= 22 required, found v$NODE_MAJOR" >&2
  exit 2
fi
if [[ -z "$PYTHON_BIN" || ! -x "$PYTHON_BIN" ]]; then
  echo "[FAIL-LOUD] python3 binary not found" >&2
  exit 2
fi

# --- Mode 1: Read-Only Ledger Validation ---
if [[ "$VERIFY_LEDGER" -eq 1 && "$SELF_CHECK" -eq 0 && "$LIST_ONLY" -eq 0 ]]; then
  LEDGER_ARGS=(--project-root "$PROJECT_ROOT" --verify)
  if [[ "$JSON_MODE" -eq 1 ]]; then LEDGER_ARGS+=(--json); fi
  exec "$PYTHON_BIN" -B "$TESTS_DIR/e2e/verify_ledger.py" "${LEDGER_ARGS[@]}"
fi

# --- Mode 2: Unified Listing (--list [--json]) ---
if [[ "$LIST_ONLY" -eq 1 ]]; then
  COMMON_ARGS=(--tier "$TIER")
  if [[ -n "$FEATURE" ]]; then COMMON_ARGS+=(--feature "$FEATURE"); fi
  if [[ -n "$FILTER" ]]; then COMMON_ARGS+=(--filter "$FILTER"); fi

  if [[ "$JSON_MODE" -eq 1 ]]; then
    WASM_JSON="[]"
    WEB_JSON="[]"
    if [[ "$WEB_ONLY" -eq 0 ]]; then
      WASM_JSON="$("$NODE_BIN" "$TESTS_DIR/wasm/run_wasm_tests.mjs" --list --json "${COMMON_ARGS[@]}")"
    fi
    if [[ "$WASM_ONLY" -eq 0 ]]; then
      WEB_JSON="$("$PYTHON_BIN" -B "$TESTS_DIR/e2e/run_e2e_web.py" --list --json "${COMMON_ARGS[@]}")"
    fi
    "$PYTHON_BIN" -B -c '
import json, sys
wasm = json.loads(sys.argv[1])
web = json.loads(sys.argv[2])
print(json.dumps(wasm + web, indent=2))
' "$WASM_JSON" "$WEB_JSON"
  else
    if [[ "$WEB_ONLY" -eq 0 ]]; then
      "$NODE_BIN" "$TESTS_DIR/wasm/run_wasm_tests.mjs" --list "${COMMON_ARGS[@]}"
    fi
    if [[ "$WASM_ONLY" -eq 0 ]]; then
      "$PYTHON_BIN" -B "$TESTS_DIR/e2e/run_e2e_web.py" --list "${COMMON_ARGS[@]}"
    fi
  fi
  exit 0
fi

# --- Mode 3: Full 10-Step Isolated --self-check ---
if [[ "$SELF_CHECK" -eq 1 ]]; then
  TMP_SELF="$(mktemp -d -t zelda-selfcheck-XXXXXX)"
  trap 'rm -rf "$TMP_SELF"' EXIT

  echo "=== [STEP 1/10] Bash syntax & executable permission on tests/run_e2e.sh ==="
  bash -n "$TESTS_DIR/run_e2e.sh"
  test -x "$TESTS_DIR/run_e2e.sh"
  echo "PASS step-1 bash -n & chmod +x"

  echo "=== [STEP 2/10] Node.js --check syntax audit on all tests/wasm/**/*.mjs ==="
  MJS_COUNT=0
  while IFS= read -r -d '' f; do
    "$NODE_BIN" --check "$f"
    MJS_COUNT=$((MJS_COUNT + 1))
  done < <(find "$TESTS_DIR/wasm" -type f \( -name '*.mjs' -o -name '*.js' \) -print0)
  if [[ "$MJS_COUNT" -eq 0 ]]; then
    echo "FAIL step-2 — zero JS/MJS files found under tests/wasm" >&2
    exit 1
  fi
  echo "PASS step-2 node --check ($MJS_COUNT files)"

  echo "=== [STEP 3/10] Python py_compile audit on all tests/e2e/**/*.py (isolated temp cache) ==="
  PY_CACHE="$TMP_SELF/pycache"
  mkdir -p "$PY_CACHE"
  PY_COUNT=0
  while IFS= read -r -d '' f; do
    PYTHONPYCACHEPREFIX="$PY_CACHE" "$PYTHON_BIN" -m py_compile "$f"
    PY_COUNT=$((PY_COUNT + 1))
  done < <(find "$TESTS_DIR/e2e" -type f -name '*.py' -print0)
  if [[ "$PY_COUNT" -eq 0 ]]; then
    echo "FAIL step-3 — zero Python files found under tests/e2e" >&2
    exit 1
  fi
  echo "PASS step-3 py_compile ($PY_COUNT files, zero __pycache__ pollution)"

  echo "=== [STEP 4/10] Anti-cheat 5-guard self-check (validate_registry.py --self-check) ==="
  "$PYTHON_BIN" -B "$TESTS_DIR/e2e/validate_registry.py" --self-check

  echo "=== [STEP 5/10] Unified cross-layer registry completeness, 6-property & 5-guard audit (0.65 Guard 5) ==="
  "$PYTHON_BIN" -B "$TESTS_DIR/e2e/validate_registry.py" --tests-dir "$TESTS_DIR" --node "$NODE_BIN" --python "$PYTHON_BIN"

  echo "=== [STEP 6/10] 100x verify/ledger.tsv parity, negative self-check (15/15) & JS/Py cross-hash ==="
  "$PYTHON_BIN" -B "$TESTS_DIR/e2e/verify_ledger.py" --self-check
  PY_HASH="$("$PYTHON_BIN" -B -c '
import sys
from pathlib import Path
sys.path.insert(0, sys.argv[1])
from tests.e2e.verify_ledger import hash_covers
print(hash_covers(Path(sys.argv[1]), "./tests/wasm/lib/,tests/wasm/lib/ledger.mjs"))
' "$DEFAULT_PROJECT_ROOT")"
  JS_HASH="$("$NODE_BIN" --input-type=module -e '
const { hashCovers } = await import(process.argv[1]);
console.log(hashCovers(process.argv[2], "./tests/wasm/lib/,tests/wasm/lib/ledger.mjs"));
' "file://${TESTS_DIR}/wasm/lib/ledger.mjs" "$DEFAULT_PROJECT_ROOT")"
  if [[ -z "$PY_HASH" || "$PY_HASH" != "$JS_HASH" ]]; then
    echo "FAIL step-6-cross-hash — Python ($PY_HASH) != Node ($JS_HASH)" >&2
    exit 1
  fi
  echo "  PASS cross-runtime hashCovers parity (py=$PY_HASH == js=$JS_HASH)"

  echo "=== [STEP 7/10] Layer 2 isolated WASM self-check + 14 mutations + isolation + determinism + 14 ledger ==="
  "$NODE_BIN" "$TESTS_DIR/wasm/self_check.mjs"

  echo "=== [STEP 8/10] Layer 3 isolated iPhone WebKit + Pixel 7 Chromium real-WASM self-check (53/53 + 19 mutations) ==="
  "$PYTHON_BIN" -B "$TESTS_DIR/e2e/self_check_web.py"

  echo "=== [STEP 9/10] Fail-loud missing-artifact & --record-ledger refusal checks on empty temp root ==="
  EMPTY_ROOT="$TMP_SELF/empty_project"
  mkdir -p "$EMPTY_ROOT"

  check_fail_loud() {
    local label="$1"
    shift
    local err_file="$TMP_SELF/err_${label}.txt"
    set +e
    "$TESTS_DIR/run_e2e.sh" --project-root "$EMPTY_ROOT" "$@" >"$TMP_SELF/out_${label}.txt" 2>"$err_file"
    local rc=$?
    set -e
    if [[ "$rc" -ne 2 ]]; then
      echo "FAIL step-9-${label} — expected exit 2, got exit $rc" >&2
      cat "$err_file" >&2
      exit 1
    fi
    if ! grep -q '\[FAIL-LOUD\]' "$err_file"; then
      echo "FAIL step-9-${label} — stderr lacked [FAIL-LOUD] diagnostic" >&2
      cat "$err_file" >&2
      exit 1
    fi
    echo "  PASS fail-loud ${label} (exit=$rc): $(head -n 1 "$err_file")"
  }

  check_fail_loud "all_tier1" --tier 1
  check_fail_loud "wasm_only_tier1" --wasm-only --tier 1
  check_fail_loud "web_only_tier1" --web-only --tier 1
  check_fail_loud "self_check_record_refused" --self-check --record-ledger

  echo "=== [STEP 10/10] Automated CLI regression & cross-layer --filter dispatch checks ==="
  expect_cli_exit() {
    local label="$1"
    local expected_rc="$2"
    shift 2
    local out_file="$TMP_SELF/cli_out_${label}.txt"
    local err_file="$TMP_SELF/cli_err_${label}.txt"
    set +e
    "$@" >"$out_file" 2>"$err_file"
    local rc=$?
    set -e
    if [[ "$rc" -ne "$expected_rc" ]]; then
      echo "FAIL step-10-${label} — expected exit ${expected_rc}, got exit ${rc}" >&2
      echo "  stdout: $(head -n 5 "$out_file")" >&2
      echo "  stderr: $(head -n 5 "$err_file")" >&2
      exit 1
    fi
    if [[ "$expected_rc" -eq 2 ]]; then
      if ! grep -q '\[FAIL-LOUD\]' "$err_file"; then
        echo "FAIL step-10-${label} — stderr lacked [FAIL-LOUD] diagnostic" >&2
        cat "$err_file" >&2
        exit 1
      fi
      if grep -qi 'unbound variable' "$err_file"; then
        echo "FAIL step-10-${label} — bash unbound variable crash leaked into stderr" >&2
        cat "$err_file" >&2
        exit 1
      fi
    fi
    echo "  PASS cli-${label} (exit=${rc})"
  }

  # 10A. Master runner missing option values (CLI-4)
  expect_cli_exit "sh_missing_tier"          2 "$TESTS_DIR/run_e2e.sh" --tier
  expect_cli_exit "sh_missing_tier_flagval"  2 "$TESTS_DIR/run_e2e.sh" --tier --list
  expect_cli_exit "sh_missing_feature"       2 "$TESTS_DIR/run_e2e.sh" --feature
  expect_cli_exit "sh_missing_filter"        2 "$TESTS_DIR/run_e2e.sh" --filter
  expect_cli_exit "sh_missing_project_root"  2 "$TESTS_DIR/run_e2e.sh" --project-root
  expect_cli_exit "sh_missing_artifacts_dir" 2 "$TESTS_DIR/run_e2e.sh" --artifacts-dir
  expect_cli_exit "sh_missing_wasm"          2 "$TESTS_DIR/run_e2e.sh" --wasm
  expect_cli_exit "sh_missing_red"           2 "$TESTS_DIR/run_e2e.sh" --red

  # 10B. Master runner invalid --feature / --tier & conflicting flags (CLI-1, CLI-2, CLI-3)
  expect_cli_exit "sh_feature_0_list"        2 "$TESTS_DIR/run_e2e.sh" --feature 0 --list
  expect_cli_exit "sh_feature_38_list"       2 "$TESTS_DIR/run_e2e.sh" --feature 38 --list
  expect_cli_exit "sh_web_feature_0_list"    2 "$TESTS_DIR/run_e2e.sh" --web-only --feature 0 --list
  expect_cli_exit "sh_web_feature_38_list"   2 "$TESTS_DIR/run_e2e.sh" --web-only --feature 38 --list
  expect_cli_exit "sh_feature_abc_list"      2 "$TESTS_DIR/run_e2e.sh" --feature abc --list
  expect_cli_exit "sh_feature_abc_exec"      2 "$TESTS_DIR/run_e2e.sh" --project-root "$EMPTY_ROOT" --feature abc
  expect_cli_exit "sh_feature_neg1_list"     2 "$TESTS_DIR/run_e2e.sh" --feature -1 --list
  expect_cli_exit "sh_tier_99_list"          2 "$TESTS_DIR/run_e2e.sh" --tier 99 --list
  expect_cli_exit "sh_both_only_conflict"    2 "$TESTS_DIR/run_e2e.sh" --wasm-only --web-only
  expect_cli_exit "sh_record_filter_refused" 2 "$TESTS_DIR/run_e2e.sh" --record-ledger --filter T1-F01-01

  # 10C. Direct Layer 2 sub-runner CLI checks (CLI-5)
  expect_cli_exit "wasm_tier_99_list"        2 "$NODE_BIN" "$TESTS_DIR/wasm/run_wasm_tests.mjs" --tier 99 --list
  expect_cli_exit "wasm_feature_0_list"      2 "$NODE_BIN" "$TESTS_DIR/wasm/run_wasm_tests.mjs" --feature 0 --list
  expect_cli_exit "wasm_feature_38_list"     2 "$NODE_BIN" "$TESTS_DIR/wasm/run_wasm_tests.mjs" --feature 38 --list
  expect_cli_exit "wasm_feature_abc_list"    2 "$NODE_BIN" "$TESTS_DIR/wasm/run_wasm_tests.mjs" --feature abc --list
  expect_cli_exit "wasm_missing_tier"        2 "$NODE_BIN" "$TESTS_DIR/wasm/run_wasm_tests.mjs" --tier
  expect_cli_exit "wasm_filter_nomatch"      2 "$NODE_BIN" "$TESTS_DIR/wasm/run_wasm_tests.mjs" --filter NONEXISTENT_XYZ

  # 10D. Direct Layer 3 sub-runner CLI checks (CLI-6)
  expect_cli_exit "web_tier_99_list"         2 "$PYTHON_BIN" -B "$TESTS_DIR/e2e/run_e2e_web.py" --tier 99 --list
  expect_cli_exit "web_feature_0_list"       2 "$PYTHON_BIN" -B "$TESTS_DIR/e2e/run_e2e_web.py" --feature 0 --list
  expect_cli_exit "web_feature_38_list"      2 "$PYTHON_BIN" -B "$TESTS_DIR/e2e/run_e2e_web.py" --feature 38 --list
  expect_cli_exit "web_feature_neg1_list"    2 "$PYTHON_BIN" -B "$TESTS_DIR/e2e/run_e2e_web.py" --feature -1 --list
  expect_cli_exit "web_feature_abc_list"     2 "$PYTHON_BIN" -B "$TESTS_DIR/e2e/run_e2e_web.py" --feature abc --list
  expect_cli_exit "web_missing_tier"         2 "$PYTHON_BIN" -B "$TESTS_DIR/e2e/run_e2e_web.py" --tier
  expect_cli_exit "web_filter_nomatch"       2 "$PYTHON_BIN" -B "$TESTS_DIR/e2e/run_e2e_web.py" --filter NONEXISTENT_XYZ

  # 10E. Cross-layer --filter dispatch on clean populated temp root (CLI-8 + --wasm)
  CLI_POP_ROOT="$TMP_SELF/cli_pop_root"
  mkdir -p "$CLI_POP_ROOT/web"
  "$NODE_BIN" "$TESTS_DIR/wasm/self_check.mjs" --emit-clean-wasm "$CLI_POP_ROOT/web/zelda.wasm"
  printf '<!doctype html><html><head><meta charset="utf-8"></head><body></body></html>\n' > "$CLI_POP_ROOT/web/index.html"

  expect_cli_exit "cross_filter_wasm_text"   0 "$TESTS_DIR/run_e2e.sh" --project-root "$CLI_POP_ROOT" --filter T1-F01-01
  if ! grep -q 'PASS T1-F01-01' "$TMP_SELF/cli_out_cross_filter_wasm_text.txt"; then
    echo "FAIL step-10-cross_filter_wasm_text — expected PASS T1-F01-01 in stdout" >&2
    cat "$TMP_SELF/cli_out_cross_filter_wasm_text.txt" >&2
    exit 1
  fi
  expect_cli_exit "cross_filter_wasm_json"   0 "$TESTS_DIR/run_e2e.sh" --project-root "$CLI_POP_ROOT" --filter T1-F01-01 --json
  "$PYTHON_BIN" -B -c '
import json, sys
d = json.loads(open(sys.argv[1], encoding="utf-8").read())
assert d["executed"] == 1 and d["passed"] == 1 and d["failed"] == 0 and d["skipped"] == 0, d
' "$TMP_SELF/cli_out_cross_filter_wasm_json.txt"
  expect_cli_exit "cross_filter_nomatch"     2 "$TESTS_DIR/run_e2e.sh" --project-root "$CLI_POP_ROOT" --filter NONEXISTENT_XYZ
  expect_cli_exit "wasm_only_web_filter"     2 "$TESTS_DIR/run_e2e.sh" --project-root "$CLI_POP_ROOT" --wasm-only --filter T4-13
  expect_cli_exit "web_only_wasm_filter"     2 "$TESTS_DIR/run_e2e.sh" --project-root "$CLI_POP_ROOT" --web-only --filter T1-F01-01
  expect_cli_exit "wasm_override_flag"       0 "$TESTS_DIR/run_e2e.sh" --project-root "$EMPTY_ROOT" --wasm "$CLI_POP_ROOT/web/zelda.wasm" --wasm-only --filter T1-F01-01

  echo "=== ALL 10 SELF-CHECK STEPS PASSED ==="
  exit 0
fi

# --- Mode 4: Real E2E Execution Against Live web/zelda.wasm & web/ ---
RUN_WASM=1
RUN_WEB=1
if [[ "$WASM_ONLY" -eq 1 ]]; then RUN_WEB=0; fi
if [[ "$WEB_ONLY" -eq 1 ]]; then RUN_WASM=0; fi

EFFECTIVE_WASM="${WASM_PATH:-$PROJECT_ROOT/web/zelda.wasm}"

# Strict fail-loud artifact preflight (NEVER fall back to any fixture!)
if [[ "$RUN_WASM" -eq 1 ]]; then
  if [[ ! -s "$EFFECTIVE_WASM" ]]; then
    echo "[FAIL-LOUD] Missing required WASM artifact: $EFFECTIVE_WASM" >&2
    exit 2
  fi
fi
if [[ "$RUN_WEB" -eq 1 ]]; then
  if [[ ! -s "$PROJECT_ROOT/web/index.html" || ! -s "$PROJECT_ROOT/web/zelda.wasm" ]]; then
    echo "[FAIL-LOUD] Missing required Web artifact(s) in $PROJECT_ROOT/web/ (need index.html and zelda.wasm)" >&2
    exit 2
  fi
fi

OVERALL_RC=0
WASM_OUT=""
WEB_OUT=""

# Pre-flight --list --json match-count dispatch when BOTH layers are active with --filter or --feature.
# Skips a 0-match layer cleanly iff the other layer matches >= 1 test; exits 2 [FAIL-LOUD] when 0+0==0.
# Single-layer --wasm-only / --web-only bypasses this block so 0 matches still fail-loud exit 2.
if [[ "$RUN_WASM" -eq 1 && "$RUN_WEB" -eq 1 && ( -n "$FILTER" || -n "$FEATURE" ) ]]; then
  LIST_ARGS=(--tier "$TIER")
  if [[ -n "$FEATURE" ]]; then LIST_ARGS+=(--feature "$FEATURE"); fi
  if [[ -n "$FILTER" ]]; then LIST_ARGS+=(--filter "$FILTER"); fi

  WASM_MATCH="$("$NODE_BIN" "$TESTS_DIR/wasm/run_wasm_tests.mjs" --list --json "${LIST_ARGS[@]}" | "$PYTHON_BIN" -B -c 'import json,sys; print(len(json.load(sys.stdin)))')"
  WEB_MATCH="$("$PYTHON_BIN" -B "$TESTS_DIR/e2e/run_e2e_web.py" --list --json "${LIST_ARGS[@]}" | "$PYTHON_BIN" -B -c 'import json,sys; print(len(json.load(sys.stdin)))')"

  if (( WASM_MATCH + WEB_MATCH == 0 )); then
    echo "[FAIL-LOUD] Zero E2E tests matched filter criteria across WASM and Web layers (tier=${TIER}, feature=${FEATURE:-all}, filter=${FILTER:-none})" >&2
    exit 2
  fi
  if (( WASM_MATCH == 0 )); then
    RUN_WASM=0
    WASM_OUT='{"layer":"wasm","executed":0,"passed":0,"failed":0,"skipped":0,"durationMs":0,"results":[]}'
  fi
  if (( WEB_MATCH == 0 )); then
    RUN_WEB=0
    WEB_OUT='{"layer":"web","executed":0,"passed":0,"failed":0,"skipped":0,"durationMs":0,"results":[]}'
  fi
fi

COMMON_ARGS=(--tier "$TIER" --project-root "$PROJECT_ROOT")
if [[ -n "$FEATURE" ]]; then COMMON_ARGS+=(--feature "$FEATURE"); fi
if [[ -n "$FILTER" ]]; then COMMON_ARGS+=(--filter "$FILTER"); fi

if [[ "$RUN_WASM" -eq 1 ]]; then
  WASM_ARGS=("${COMMON_ARGS[@]}")
  if [[ -n "$WASM_PATH" ]]; then WASM_ARGS+=(--wasm "$WASM_PATH"); fi
  if [[ "$JSON_MODE" -eq 1 ]]; then WASM_ARGS+=(--json); fi
  set +e
  if [[ "$JSON_MODE" -eq 1 ]]; then
    WASM_OUT="$("$NODE_BIN" "$TESTS_DIR/wasm/run_wasm_tests.mjs" "${WASM_ARGS[@]}")"
    W_RC=$?
  else
    "$NODE_BIN" "$TESTS_DIR/wasm/run_wasm_tests.mjs" "${WASM_ARGS[@]}"
    W_RC=$?
  fi
  set -e
  if [[ "$W_RC" -ne 0 ]]; then
    OVERALL_RC="$W_RC"
  fi
fi

if [[ "$RUN_WEB" -eq 1 ]]; then
  WEB_ARGS=("${COMMON_ARGS[@]}")
  if [[ -n "$ARTIFACTS_DIR" ]]; then WEB_ARGS+=(--artifacts-dir "$ARTIFACTS_DIR"); fi
  if [[ "$JSON_MODE" -eq 1 ]]; then WEB_ARGS+=(--json); fi
  set +e
  if [[ "$JSON_MODE" -eq 1 ]]; then
    WEB_OUT="$("$PYTHON_BIN" -B "$TESTS_DIR/e2e/run_e2e_web.py" "${WEB_ARGS[@]}")"
    B_RC=$?
  else
    "$PYTHON_BIN" -B "$TESTS_DIR/e2e/run_e2e_web.py" "${WEB_ARGS[@]}"
    B_RC=$?
  fi
  set -e
  if [[ "$B_RC" -ne 0 ]]; then
    if [[ "$OVERALL_RC" -eq 0 || "$B_RC" -eq 2 ]]; then
      OVERALL_RC="$B_RC"
    fi
  fi
fi

if [[ "$JSON_MODE" -eq 1 ]]; then
  REPORT_JSON="$("$PYTHON_BIN" -B -c '
import json, sys
parts = []
for raw in (sys.argv[1], sys.argv[2]):
    if raw.strip():
        parts.append(json.loads(raw))
executed = sum(p.get("executed", 0) for p in parts)
passed = sum(p.get("passed", 0) for p in parts)
failed = sum(p.get("failed", 0) for p in parts)
skipped = sum(p.get("skipped", 0) for p in parts)
print(json.dumps({
    "executed": executed,
    "passed": passed,
    "failed": failed,
    "skipped": skipped,
    "layers": parts,
}, indent=2))
' "$WASM_OUT" "$WEB_OUT")"
  echo "$REPORT_JSON"
  if [[ -n "$ARTIFACTS_DIR" ]]; then
    mkdir -p "$ARTIFACTS_DIR"
    printf '%s\n' "$REPORT_JSON" > "$ARTIFACTS_DIR/e2e_report.json"
  fi
fi

if [[ "$OVERALL_RC" -eq 0 && "$RECORD_LEDGER" -eq 1 ]]; then
  RECORD_ID="e2e-tier-${TIER}"
  RECORD_CMD="tests/run_e2e.sh --tier ${TIER}"
  RECORD_COVERS="web/zelda.wasm,web/index.html"
  if [[ "$WASM_ONLY" -eq 1 ]]; then
    RECORD_ID="${RECORD_ID}-wasm"
    RECORD_CMD="${RECORD_CMD} --wasm-only"
    RECORD_COVERS="web/zelda.wasm"
  elif [[ "$WEB_ONLY" -eq 1 ]]; then
    RECORD_ID="${RECORD_ID}-web"
    RECORD_CMD="${RECORD_CMD} --web-only"
  fi
  if [[ -n "$FEATURE" ]]; then
    RECORD_ID="${RECORD_ID}-f${FEATURE}"
    RECORD_CMD="${RECORD_CMD} --feature ${FEATURE}"
  fi
  if [[ -n "$WASM_PATH" ]]; then
    RECORD_CMD="${RECORD_CMD} --wasm ${WASM_PATH}"
  fi

  EXEC_N=0
  if [[ "$JSON_MODE" -eq 1 && -n "${REPORT_JSON:-}" ]]; then
    EXEC_N="$("$PYTHON_BIN" -B -c 'import json,sys; print(json.loads(sys.argv[1]).get("executed", 0))' "$REPORT_JSON")"
  else
    COUNT_ARGS=(--tier "$TIER")
    if [[ -n "$FEATURE" ]]; then COUNT_ARGS+=(--feature "$FEATURE"); fi
    if [[ "$RUN_WASM" -eq 1 ]]; then
      W_CNT="$("$NODE_BIN" "$TESTS_DIR/wasm/run_wasm_tests.mjs" --list --json "${COUNT_ARGS[@]}" | "$PYTHON_BIN" -B -c 'import json,sys; print(len(json.load(sys.stdin)))')"
      EXEC_N=$((EXEC_N + W_CNT))
    fi
    if [[ "$RUN_WEB" -eq 1 ]]; then
      B_CNT="$("$PYTHON_BIN" -B "$TESTS_DIR/e2e/run_e2e_web.py" --list --json "${COUNT_ARGS[@]}" | "$PYTHON_BIN" -B -c 'import json,sys; print(len(json.load(sys.stdin)))')"
      EXEC_N=$((EXEC_N + B_CNT))
    fi
  fi

  REC_ARGS=(
    --project-root "$PROJECT_ROOT"
    --record
    --id "$RECORD_ID"
    --tier "$TIER"
    --executed "$EXEC_N"
    --covers "$RECORD_COVERS"
    --command "$RECORD_CMD"
  )
  if [[ -n "$RED_PATH" ]]; then REC_ARGS+=(--red "$RED_PATH"); fi
  "$PYTHON_BIN" -B "$TESTS_DIR/e2e/verify_ledger.py" "${REC_ARGS[@]}"
fi

exit "$OVERALL_RC"
