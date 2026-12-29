#!/usr/bin/env python3
"""Unified Cross-Layer Registry Completeness, 6-Property, Isolation & 5-Guard Anti-Cheat AST Auditor.

Merges canonical `--list --json` descriptors from Layer 2 (`tests/wasm/run_wasm_tests.mjs`)
and Layer 3 (`tests/e2e/run_e2e_web.py`), and enforces all TEST_INFRA.md / SCOPE.md gates:
- Unique test IDs across both layers
- All 37 features (1..37) covered with >= 5 Tier 1 (>=185) and >= 5 Tier 2 (>=185) each
- Tier 3 >= 37 tests, each covering >= 2 distinct features
- Tier 4 >= 19 tests, each covering >= 3 distinct features
- Grand total >= 426 unique substantive tests
- 100% tagged with canonical 6-property dimensions and all 6 properties exercised
- Static import-isolation audit across both JS and Python production files
- 5 Automated Anti-Cheat Guards (with `--self-check` proving all 5 guards catch planted cheats):
  * Guard 1: Static JS undefined-identifier scope checker (catches ReferenceErrors)
  * Guard 2: Silent-pass / conditional-guard detector (unguarded cave/mode/precondition `if`)
  * Guard 3: Tautology & self-comparison detector (`diffRegions(x,x)`, `x===y||x<=y`, `len===64`, etc.)
  * Guard 4: Vacuous-shell & assertion-density detector (no `assertTelemetryInvariants`-only shells,
             no `walkDir(..., DIR.DOWN, 48)`, no deleted `CP_LEVEL1_ENTRY`/`CP_GANON_ROOM`)
  * Guard 5: Cross-test structural duplicate detector (4-gram Jaccard >= 0.65 across JS local-var normalized & Python tokenized substance/probe-wrapper checks)
"""

from __future__ import annotations

import argparse
import ast
import io
import json
import os
import re
import subprocess
import sys
import tempfile
import tokenize
from collections import Counter, defaultdict
from pathlib import Path

PROP6 = {"state", "transition", "precondition", "postcondition", "invariant", "liveness"}
REQUIRED_FIELDS = {"id", "layer", "tier", "features", "area", "properties", "profile", "title"}

JS_FORBIDDEN_PATTERNS = [
    (re.compile(r"\btest\.skip\b|\bit\.skip\b|\bdescribe\.skip\b"), "skipped JS test"),
    (re.compile(r"\bassert\s*\(\s*true\s*\)"), "tautological assert(true)"),
    (re.compile(r"//\s*TODO\b"), "TODO placeholder in test suite"),
    (re.compile(r"\bCP_LEVEL1_ENTRY\b|\bCP_GANON_ROOM\b"), "reference to deleted/broken checkpoint"),
    (re.compile(r"walkDir\s*\([^)]*DIR\.DOWN\s*,\s*48\s*\)"), "fragile walkDir(DOWN,48) instead of exitCave()"),
]

PY_FORBIDDEN_CALLS = {"pytest.mark.skip", "unittest.skip"}

JS_DUPLICATE_THRESHOLD = 0.65
PY_RAW_DUPLICATE_THRESHOLD = 0.85
PY_SUB_DUPLICATE_THRESHOLD = 0.65

JS_HASH_CALLS = frozenset({"hashPlayfield", "hashHud", "sha256Hex", "hashRegion", "hashFramebuffer"})
JS_HASH_NAME_LEN_RE = re.compile(
    r"\b(?:[A-Za-z_$][\w$]*(?:Hash|Sha|Digest)|hash|sha|sha256|digest|"
    r"hudBefore|hudAfter|pfBefore|pfAfter|pfEmpty[A-Za-z0-9_$]*)"
    r"\.length\s*(?:===?\s*64|>\s*0|>=\s*1|!==?\s*0)\b"
)
JS_HASH_INLINE_LEN_RE = re.compile(
    r"\b(?:hashPlayfield|hashHud|sha256Hex|hashRegion|hashFramebuffer)\s*\([^;]*\)\s*\.length\s*"
    r"(?:===?\s*64|>\s*0|>=\s*1|!==?\s*0)\b"
)
JS_HP_TAUTOLOGY_RE = re.compile(
    r"\bassert\s*\([^;]*\.hpHalf\s*<=\s*(?:hpBefore|hpStart|before\.hpHalf|start\.hpHalf|maxHpHalf)\b"
)
JS_HP_TAUTOLOGY_REV_RE = re.compile(
    r"\bassert\s*\(\s*(?:hpBefore|hpStart|before\.hpHalf|start\.hpHalf|maxHpHalf)\s*>=\s*[A-Za-z_$][\w$.()]*\.hpHalf\b"
)
JS_HP_MAX_TAUTOLOGY_RE = re.compile(
    r"\bassert\s*\([^;]*\.hpHalf\s*<=\s*[A-Za-z_$][\w$.()]*\.maxHpHalf\b(?![^;]*\.maxHpHalf\s*<=\s*32\b)"
)
JS_HP_MAX_TAUTOLOGY_REV_RE = re.compile(
    r"\bassert\s*\(\s*[A-Za-z_$][\w$.()]*\.maxHpHalf\s*>=\s*[A-Za-z_$][\w$.()]*\.hpHalf\b(?![^;]*\.maxHpHalf\s*<=\s*32\b)"
)
JS_SCREENID_DISJ_RE = re.compile(
    r"\bassert\s*\([^;]*(?:\|\|\s*[A-Za-z_$][\w$.()]*\.screenId\s*===|[A-Za-z_$][\w$.()]*\.screenId\s*===\s*[A-Za-z_$][\w$.()]*\s*\|\|)"
)
JS_KEYS_GE_TAUT_RE = re.compile(
    r"\bassert\s*\([^;]*\.keys\s*>=\s*(?:keysStart|keysBefore|kBefore|startKeys|before\.keys|start\.keys)\b"
)

PY_SW_SKIP_JS_RE = re.compile(r"if\s*\(\s*!\s*\(\s*['\"]serviceWorker['\"]\s+in\s+navigator\s*\)\s*\)")
PY_SW_SKIP_RET_RE = re.compile(r"return\s*\{[^}]*['\"]supported['\"]\s*:\s*False\b")
PY_SW_SELF_REG_RE = re.compile(r"navigator\s*\.\s*serviceWorker\s*\.\s*register\s*\(")
PY_WEAK_SOCD_RE = re.compile(r"\(\s*[A-Za-z_]\w*\s*&\s*0x(?:C0|c0|30)\s*\)\s*[!=]=\s*0x(?:C0|c0|30)\b")

PY_DELIMS = frozenset({",", ":", "(", ")", "[", "]", "{", "}", ";", "."})
# Wrapper keywords/methods/attributes ONLY — never variable names (s/ctx/profile),
# so renaming session/local variables yields identical substance shingles (j_sub=1.000).
PY_WRAPPER_IDS = frozenset({
    "open_session", "wait_for_ready", "assert_zero_errors", "assert_no_coop_coep",
    "matrix", "root_url", "with", "as", "for", "in",
})
PY_COMMON_LOCAL_VARS = frozenset({"ctx", "s", "sp", "sl", "profile", "res", "out", "result", "info", "data", "srv"})
PY_PROBE_PREFIXES = ("probe_", "capture_and_verify_", "decode_and_verify_")
PY_BROWSER_CALLS = frozenset({
    "evaluate", "locator", "goto", "reload", "click", "tap", "press", "down", "up",
    "dispatch_event", "set_viewport_size", "wait_for_function", "wait_for_timeout",
    "expect_download", "set_input_files", "StaticWebServer",
})
PY_JS_EVAL_METHODS = frozenset({"evaluate", "wait_for_function"})
PY_JS_EVAL_IDENT_RE = re.compile(r"[A-Za-z_$][A-Za-z0-9_$]{2,}")
PY_JS_EVAL_STOPWORDS = frozenset({
    "const", "let", "var", "return", "true", "false", "null", "undefined",
    "new", "typeof", "function", "async", "await", "try", "catch", "for", "while", "else",
})
OPAQUE_BOX_FORBIDDEN_RE = re.compile(r"(?:zelda_core/|zelda_wasm/|mrodgersjs-web/obvious|(?<![A-Za-z0-9_])scripts/)")

JS_KEYWORDS = frozenset(
    {
        "async", "await", "break", "case", "catch", "class", "const", "continue",
        "debugger", "default", "delete", "do", "else", "export", "extends", "false",
        "finally", "for", "from", "function", "if", "import", "in", "instanceof",
        "let", "new", "null", "of", "return", "static", "super", "switch", "this",
        "throw", "true", "try", "typeof", "var", "void", "while", "with", "yield",
        "as", "get", "set",
    }
)

JS_GLOBALS = frozenset(
    {
        "Array", "ArrayBuffer", "BigInt", "BigInt64Array", "BigUint64Array", "Boolean",
        "Buffer", "DataView", "Date", "Error", "Float32Array", "Float64Array", "Function",
        "Infinity", "Int16Array", "Int32Array", "Int8Array", "JSON", "Map", "Math", "NaN",
        "Number", "Object", "Promise", "Proxy", "RangeError", "ReferenceError", "Reflect",
        "RegExp", "Set", "SharedArrayBuffer", "String", "Symbol", "SyntaxError",
        "TextDecoder", "TextEncoder", "TypeError", "URL", "Uint16Array", "Uint32Array",
        "Uint8Array", "Uint8ClampedArray", "WeakMap", "WeakSet", "WebAssembly",
        "clearInterval", "clearTimeout", "console", "crypto", "decodeURIComponent",
        "encodeURIComponent", "globalThis", "isFinite", "isNaN", "parseFloat", "parseInt",
        "performance", "process", "queueMicrotask", "setInterval", "setTimeout",
        "structuredClone", "undefined",
    }
)

REAL_JS_ASSERTION_NAMES = frozenset(
    {
        "assert",
        "assertEqual",
        "assertRange",
        "assertValidSram",
        "assertValidFramebufferFormat",
        "assert2C02PaletteBudget",
        "assertAudioBounded",
        "assertNonSilentAudio",
        "assertDeterministicReplay",
        "assertHudPlayfieldSplit",
        "requireEnterLocalCaveOrDungeon",
        "buyShopItem",
        "enterQ1Dungeon",
        "enterL9GanonRoom",
        "enterL9WithAll8Triforces",
        "triggerZeldaEnding",
    }
)

# ---------------------------------------------------------------------------
# Minimal Lexer for ES Modules (.mjs) — handles comments, strings, templates, regex
# ---------------------------------------------------------------------------

def tokenize_js(src: str) -> list[tuple[str, str, int]]:
    """Return list of (kind, text, line_no) where kind in {'id','num','str','punc'}."""
    tokens: list[tuple[str, str, int]] = []
    n = len(src)
    i = 0
    line = 1
    regex_prev_punc = frozenset({"(", "[", "{", ",", ";", ":", "=", "!", "?", "&", "|", "^", "+", "-", "*", "%", "<", ">", "~"})
    regex_prev_kw = frozenset({"return", "case", "throw", "in", "of", "typeof", "void", "delete", "new", "else", "do"})

    def prev_allows_regex() -> bool:
        if not tokens:
            return True
        pk, pt, _ = tokens[-1]
        if pk == "punc":
            return pt in regex_prev_punc
        if pk == "id":
            return pt in regex_prev_kw
        return False

    while i < n:
        if i == 0 and src.startswith("#!"):
            while i < n and src[i] != "\n":
                i += 1
            continue
        ch = src[i]
        if ch in " \t\r":
            i += 1
            continue
        if ch == "\n":
            line += 1
            i += 1
            continue
        # Line comment
        if ch == "/" and i + 1 < n and src[i + 1] == "/":
            i += 2
            while i < n and src[i] != "\n":
                i += 1
            continue
        # Block comment
        if ch == "/" and i + 1 < n and src[i + 1] == "*":
            i += 2
            while i + 1 < n and not (src[i] == "*" and src[i + 1] == "/"):
                if src[i] == "\n":
                    line += 1
                i += 1
            i += 2
            continue
        # Regex literal
        if ch == "/" and prev_allows_regex():
            start_line = line
            j = i + 1
            in_cls = False
            while j < n and src[j] != "\n":
                c = src[j]
                if c == "\\":
                    j += 2
                    continue
                if c == "[":
                    in_cls = True
                elif c == "]":
                    in_cls = False
                elif c == "/" and not in_cls:
                    j += 1
                    while j < n and src[j].isalpha():
                        j += 1
                    tokens.append(("str", src[i:j], start_line))
                    i = j
                    break
                j += 1
            else:
                tokens.append(("punc", "/", start_line))
                i += 1
            continue
        # Single / double quoted string
        if ch in ("'", '"'):
            quote = ch
            start_line = line
            j = i + 1
            while j < n:
                c = src[j]
                if c == "\\":
                    j += 2
                    continue
                if c == "\n":
                    line += 1
                if c == quote:
                    j += 1
                    break
                j += 1
            tokens.append(("str", src[i:j], start_line))
            i = j
            continue
        # Template literal (tokenize ${...} expressions so Guard 1 sees identifiers inside templates!)
        if ch == "`":
            start_line = line
            j = i + 1
            buf = ["`"]
            while j < n:
                c = src[j]
                if c == "\\":
                    buf.append(src[j : j + 2])
                    j += 2
                    continue
                if c == "\n":
                    line += 1
                if c == "`":
                    buf.append("`")
                    j += 1
                    tokens.append(("str", "".join(buf), start_line))
                    break
                if c == "$" and j + 1 < n and src[j + 1] == "{":
                    buf.append("`")
                    tokens.append(("str", "".join(buf), start_line))
                    # Extract balanced ${ ... } expression and recursively tokenize it!
                    j += 2
                    depth = 1
                    expr_start = j
                    expr_line = line
                    while j < n and depth > 0:
                        ec = src[j]
                        if ec == "\\":
                            j += 2
                            continue
                        if ec == "\n":
                            line += 1
                        elif ec in ("'", '"'):
                            q = ec
                            j += 1
                            while j < n:
                                if src[j] == "\\":
                                    j += 2
                                    continue
                                if src[j] == "\n":
                                    line += 1
                                if src[j] == q:
                                    break
                                j += 1
                        elif ec == "{":
                            depth += 1
                        elif ec == "}":
                            depth -= 1
                            if depth == 0:
                                break
                        j += 1
                    expr_src = src[expr_start:j]
                    tokens.append(("punc", "+", expr_line))
                    tokens.append(("punc", "(", expr_line))
                    sub = tokenize_js(expr_src)
                    for sk, st, sl in sub:
                        tokens.append((sk, st, expr_line + sl - 1))
                    tokens.append(("punc", ")", line))
                    tokens.append(("punc", "+", line))
                    j += 1
                    buf = ["`"]
                    start_line = line
                    continue
                buf.append(c)
                j += 1
            i = j
            continue
        # Number literal (hex, bigint, float)
        if ch.isdigit() or (ch == "." and i + 1 < n and src[i + 1].isdigit()):
            j = i + 1
            while j < n and (src[j].isalnum() or src[j] in "._"):
                j += 1
            if j < n and src[j] in "+-" and src[j - 1] in "eE":
                j += 1
                while j < n and src[j].isdigit():
                    j += 1
            tokens.append(("num", src[i:j], line))
            i = j
            continue
        # Identifier
        if ch.isalpha() or ch in "_$":
            j = i + 1
            while j < n and (src[j].isalnum() or src[j] in "_$"):
                j += 1
            tokens.append(("id", src[i:j], line))
            i = j
            continue
        # Multi-char operators
        for op in ("===", "!==", ">>>", "=>", "==", "!=", "<=", ">=", "&&", "||", "??", "?.", "<<", ">>", "++", "--", "+=", "-=", "*=", "/=", "|=", "&=", "^=", "..."):
            if src.startswith(op, i):
                tokens.append(("punc", op, line))
                i += len(op)
                break
        else:
            tokens.append(("punc", ch, line))
            i += 1
    return tokens


def find_matching(tokens: list[tuple[str, str, int]], open_idx: int, open_ch: str, close_ch: str) -> int:
    depth = 0
    for idx in range(open_idx, len(tokens)):
        k, t, _ = tokens[idx]
        if k == "punc":
            if t == open_ch:
                depth += 1
            elif t == close_ch:
                depth -= 1
                if depth == 0:
                    return idx
    return len(tokens) - 1


def extract_js_tests(js_file: Path) -> list[dict]:
    """Extract every registry.define({ id: '...', ..., run(...) { ... } }) test block."""
    src = js_file.read_text(encoding="utf-8")
    toks = tokenize_js(src)
    tests: list[dict] = []
    n = len(toks)
    i = 0
    while i + 4 < n:
        if (
            toks[i][1] == "registry"
            and toks[i + 1][1] == "."
            and toks[i + 2][1] == "define"
            and toks[i + 3][1] == "("
            and toks[i + 4][1] == "{"
        ):
            obj_start = i + 4
            obj_end = find_matching(toks, obj_start, "{", "}")
            tid = None
            run_body_start = None
            run_body_end = None
            run_params: set[str] = set()
            j = obj_start + 1
            depth = 0
            while j < obj_end:
                k, t, ln = toks[j]
                if k == "punc" and t in ("{", "(", "["):
                    depth += 1
                elif k == "punc" and t in ("}", ")", "]"):
                    depth -= 1
                elif depth == 0:
                    if t == "id" and j + 2 < obj_end and toks[j + 1][1] == ":" and toks[j + 2][0] == "str":
                        tid = toks[j + 2][1][1:-1]
                    elif t == "run" and j + 1 < obj_end and toks[j + 1][1] == "(":
                        p_end = find_matching(toks, j + 1, "(", ")")
                        run_params = _collect_pattern_bindings(toks, j + 2, p_end)
                        if p_end + 1 < obj_end and toks[p_end + 1][1] == "{":
                            run_body_start = p_end + 1
                            run_body_end = find_matching(toks, run_body_start, "{", "}")
                            j = run_body_end
                j += 1
            if tid and run_body_start is not None and run_body_end is not None:
                tests.append(
                    {
                        "file": js_file.name,
                        "id": tid,
                        "line": toks[run_body_start][2],
                        "params": run_params,
                        "tokens": toks[run_body_start + 1 : run_body_end],
                    }
                )
            i = obj_end + 1
        else:
            i += 1
    return tests


# ---------------------------------------------------------------------------
# Guard 1 — Static JS Undefined-Identifier Scope Checker
# ---------------------------------------------------------------------------

def _collect_pattern_bindings(tokens: list[tuple[str, str, int]], start: int, end: int) -> set[str]:
    """Extract bound variable names from destructuring/param lists, ignoring property keys & default exprs."""
    names: set[str] = set()
    i = start
    depth_expr = 0
    in_default = False
    while i < end:
        k, t, _ = tokens[i]
        if in_default:
            if k == "punc" and t in ("(", "[", "{"):
                depth_expr += 1
            elif k == "punc" and t in (")", "]", "}"):
                if depth_expr == 0:
                    in_default = False
                    continue
                depth_expr -= 1
            elif depth_expr == 0 and k == "punc" and t == ",":
                in_default = False
            i += 1
            continue
        if k == "punc" and t == "=":
            in_default = True
            depth_expr = 0
            i += 1
            continue
        if k == "id" and t not in JS_KEYWORDS:
            # In `{ prop: local }`, `prop` is followed by `:` and is NOT a binding!
            if i + 1 < end and tokens[i + 1][1] == ":":
                i += 2
                continue
            names.add(t)
        i += 1
    return names


def check_js_undefined_identifiers(js_file: Path) -> list[str]:
    """Guard 1: Detect any undeclared identifier reference in an ES module."""
    src = js_file.read_text(encoding="utf-8")
    toks = tokenize_js(src)
    n = len(toks)
    declared: set[str] = set(JS_GLOBALS)

    # Pass 1: Collect all module-level & nested declarations (imports, const/let/var, function, class, params, catch).
    # Because JS hoists module functions & imports and we want zero false positives on closures/destructuring,
    # we collect all file-level + local bindings AND track references strictly against all declared bindings.
    # Crucially, an imported symbol that was FORGOTTEN (like `walkTo` or `solveLostHills`) is NEVER declared anywhere!
    i = 0
    while i < n:
        k, t, _ = toks[i]
        # import { a, b as c } from '...'  /  import x from '...'  /  import * as ns from '...'
        if k == "id" and t == "import":
            j = i + 1
            while j < n and toks[j][1] != ";" and toks[j][1] != "from":
                if toks[j][1] == "{":
                    end_b = find_matching(toks, j, "{", "}")
                    p = j + 1
                    while p < end_b:
                        if toks[p][0] == "id" and toks[p][1] != "as":
                            if p + 2 < end_b and toks[p + 1][1] == "as":
                                declared.add(toks[p + 2][1])
                                p += 3
                                continue
                            declared.add(toks[p][1])
                        p += 1
                    j = end_b + 1
                    continue
                if toks[j][1] == "*" and j + 2 < n and toks[j + 1][1] == "as":
                    declared.add(toks[j + 2][1])
                    j += 3
                    continue
                if toks[j][0] == "id" and toks[j][1] not in ("as", "from"):
                    declared.add(toks[j][1])
                j += 1
            i = j + 1
            continue
        # function name(params) / class Name
        if k == "id" and t in ("function", "class"):
            j = i + 1
            if j < n and toks[j][1] == "*":
                j += 1
            if j < n and toks[j][0] == "id" and toks[j][1] not in JS_KEYWORDS:
                declared.add(toks[j][1])
                j += 1
            if t == "function" and j < n and toks[j][1] == "(":
                p_end = find_matching(toks, j, "(", ")")
                declared.update(_collect_pattern_bindings(toks, j + 1, p_end))
            i += 1
            continue
        # Method shorthand inside object/class: `foo(params) {`
        if k == "id" and t not in JS_KEYWORDS and i + 1 < n and toks[i + 1][1] == "(":
            p_end = find_matching(toks, i + 1, "(", ")")
            if p_end + 1 < n and toks[p_end + 1][1] == "{":
                prev_t = toks[i - 1][1] if i > 0 else ""
                if prev_t not in (".", "?.", "new"):
                    declared.update(_collect_pattern_bindings(toks, i + 2, p_end))
        # Arrow functions: `(params) =>` or `x =>`
        if k == "punc" and t == "=>":
            if i > 0 and toks[i - 1][0] == "id" and toks[i - 1][1] not in JS_KEYWORDS:
                declared.add(toks[i - 1][1])
            elif i > 0 and toks[i - 1][1] == ")":
                # Walk backward to find matching '('
                depth = 0
                for back in range(i - 1, -1, -1):
                    if toks[back][1] == ")":
                        depth += 1
                    elif toks[back][1] == "(":
                        depth -= 1
                        if depth == 0:
                            declared.update(_collect_pattern_bindings(toks, back + 1, i - 1))
                            break
        # catch (err)
        if k == "id" and t == "catch" and i + 2 < n and toks[i + 1][1] == "(":
            p_end = find_matching(toks, i + 1, "(", ")")
            declared.update(_collect_pattern_bindings(toks, i + 2, p_end))
        # const / let / var declarators (handles destructuring & comma-separated declarations!)
        if k == "id" and t in ("const", "let", "var"):
            j = i + 1
            while j < n:
                if toks[j][0] == "id" and toks[j][1] not in JS_KEYWORDS:
                    declared.add(toks[j][1])
                    j += 1
                elif toks[j][1] in ("{", "["):
                    close_ch = "}" if toks[j][1] == "{" else "]"
                    end_p = find_matching(toks, j, toks[j][1], close_ch)
                    declared.update(_collect_pattern_bindings(toks, j + 1, end_p))
                    j = end_p + 1
                else:
                    break
                # Skip initializer up to top-level ',' or ';' or 'in'/'of' or ')'
                if j < n and toks[j][1] == "=":
                    j += 1
                    d = 0
                    while j < n:
                        tk = toks[j][1]
                        if tk in ("(", "[", "{"):
                            d += 1
                        elif tk in (")", "]", "}"):
                            if d == 0:
                                break
                            d -= 1
                        elif d == 0 and tk in (",", ";"):
                            break
                        j += 1
                if j < n and toks[j][1] == ",":
                    j += 1
                    continue
                break
        i += 1

    # Pass 2: Check all bare value identifier references against `declared`.
    errors: list[str] = []
    reported: set[tuple[str, int]] = set()
    in_import = False
    i = 0
    while i < n:
        k, t, ln = toks[i]
        if k == "id" and t == "import":
            in_import = True
            i += 1
            continue
        if in_import:
            if k == "punc" and t == ";":
                in_import = False
            i += 1
            continue
        if k == "id" and t == "export":
            # `export { a, b } from '...'` — skip export list if re-exporting
            if i + 1 < n and toks[i + 1][1] == "{":
                end_e = find_matching(toks, i + 1, "{", "}")
                if end_e + 1 < n and toks[end_e + 1][1] == "from":
                    i = end_e + 2
                    continue
        if k != "id" or t in JS_KEYWORDS:
            i += 1
            continue
        prev = toks[i - 1][1] if i > 0 else ""
        nxt = toks[i + 1][1] if i + 1 < n else ""
        # Skip property access (`obj.prop`, `obj?.prop`)
        if prev in (".", "?."):
            i += 1
            continue
        # Skip object literal property key (`{ foo: val }`) or method definition (`{ foo(...) { } }`)
        if nxt == ":":
            # Make sure it's not ternary `cond ? ident : other`!
            if prev in ("{", ","):
                i += 1
                continue
        if nxt == "(" and prev in ("{", ",", ";", "}", "async", "static", "get", "set"):
            p_end = find_matching(toks, i + 1, "(", ")")
            if p_end + 1 < n and toks[p_end + 1][1] == "{":
                i += 1
                continue
        # Skip labeled break/continue (`break outer;`)
        if prev in ("break", "continue"):
            i += 1
            continue
        if t not in declared and (t, ln) not in reported:
            reported.add((t, ln))
            errors.append(f"[GUARD-1:UNDEFINED_ID] {js_file.name}:{ln}: undeclared identifier '{t}'")
        i += 1
    return errors


# ---------------------------------------------------------------------------
# Guards 2, 3, 4, 5 — Silent-Pass, Tautology, Vacuous Shell & Duplicate Guards
# ---------------------------------------------------------------------------

def _tokens_to_text(tokens: list[tuple[str, str, int]]) -> str:
    return " ".join(t for _, t, _ in tokens)


def _has_assert_call(tokens: list[tuple[str, str, int]]) -> bool:
    for idx, (k, t, _) in enumerate(tokens):
        if k == "id" and t in REAL_JS_ASSERTION_NAMES:
            if idx + 1 < len(tokens) and tokens[idx + 1][1] == "(":
                return True
    return False


def _unconditionally_throws(tokens: list[tuple[str, str, int]]) -> bool:
    for k, t, _ in tokens:
        if k == "id" and t == "throw":
            return True
    return False


def _collect_js_test_locals(
    toks: list[tuple[str, str, int]],
    run_params: set[str],
) -> tuple[set[str], list[tuple[str, int, int]]]:
    """Collect all locally bound identifiers in a test run() body and simple bare `const/let/var` declarators."""
    local_vars: set[str] = set(run_params)
    bare_decls: list[tuple[str, int, int]] = []
    n = len(toks)
    i = 0
    while i < n:
        k, t, _ = toks[i]
        if k == "id" and t in ("const", "let", "var"):
            j = i + 1
            while j < n:
                if toks[j][0] == "id" and toks[j][1] not in JS_KEYWORDS:
                    local_vars.add(toks[j][1])
                    bare_decls.append((toks[j][1], j, toks[j][2]))
                    j += 1
                elif toks[j][1] in ("{", "["):
                    close_ch = "}" if toks[j][1] == "{" else "]"
                    end_p = find_matching(toks, j, toks[j][1], close_ch)
                    local_vars.update(_collect_pattern_bindings(toks, j + 1, end_p))
                    j = end_p + 1
                else:
                    break
                if j < n and toks[j][1] == "=":
                    j += 1
                    d = 0
                    while j < n:
                        tk = toks[j][1]
                        if tk in ("(", "[", "{"):
                            d += 1
                        elif tk in (")", "]", "}"):
                            if d == 0:
                                break
                            d -= 1
                        elif d == 0 and tk in (",", ";"):
                            break
                        j += 1
                if j < n and toks[j][1] == ",":
                    j += 1
                    continue
                break
        elif k == "id" and t == "function":
            j = i + 1
            if j < n and toks[j][1] == "*":
                j += 1
            if j < n and toks[j][0] == "id" and toks[j][1] not in JS_KEYWORDS:
                local_vars.add(toks[j][1])
                j += 1
            if j < n and toks[j][1] == "(":
                p_end = find_matching(toks, j, "(", ")")
                local_vars.update(_collect_pattern_bindings(toks, j + 1, p_end))
        elif k == "id" and t == "catch" and i + 2 < n and toks[i + 1][1] == "(":
            p_end = find_matching(toks, i + 1, "(", ")")
            local_vars.update(_collect_pattern_bindings(toks, i + 2, p_end))
        elif k == "punc" and t == "=>":
            if i > 0 and toks[i - 1][0] == "id" and toks[i - 1][1] not in JS_KEYWORDS:
                local_vars.add(toks[i - 1][1])
            elif i > 0 and toks[i - 1][1] == ")":
                d = 0
                for back in range(i - 1, -1, -1):
                    if toks[back][1] == ")":
                        d += 1
                    elif toks[back][1] == "(":
                        d -= 1
                        if d == 0:
                            local_vars.update(_collect_pattern_bindings(toks, back + 1, i - 1))
                            break
        i += 1
    return local_vars, bare_decls


def audit_js_test_guards(tests: list[dict]) -> tuple[list[str], list[tuple[float, str, str]]]:
    errors: list[str] = []
    shingles_by_id: dict[str, set[tuple[str, ...]]] = {}

    for test in tests:
        tid = test["id"]
        fname = test["file"]
        toks = test["tokens"]
        n = len(toks)
        body_text = re.sub(r"\s*\.\s*", ".", _tokens_to_text(toks))
        local_vars, bare_decls = _collect_js_test_locals(toks, test.get("params", set()))

        # --- Guard 2: Silent-pass conditional guards inside test body ---
        i = 0
        while i < n:
            if toks[i][0] == "id" and toks[i][1] == "if" and i + 1 < n and toks[i + 1][1] == "(":
                cond_end = find_matching(toks, i + 1, "(", ")")
                cond_toks = toks[i + 2 : cond_end]
                cond_text = _tokens_to_text(cond_toks)
                ln = toks[i][2]

                then_start = cond_end + 1
                if then_start >= n:
                    break
                if toks[then_start][1] == "{":
                    then_end = find_matching(toks, then_start, "{", "}")
                    then_toks = toks[then_start + 1 : then_end]
                    after_then = then_end + 1
                else:
                    then_end = then_start
                    while then_end < n and toks[then_end][1] != ";":
                        then_end += 1
                    then_toks = toks[then_start:then_end]
                    after_then = then_end + 1

                else_toks: list[tuple[str, str, int]] = []
                if after_then < n and toks[after_then][1] == "else":
                    es = after_then + 1
                    if es < n and toks[es][1] == "{":
                        ee = find_matching(toks, es, "{", "}")
                        else_toks = toks[es + 1 : ee]
                    elif es < n:
                        ee = es
                        while ee < n and toks[ee][1] != ";":
                            ee += 1
                        else_toks = toks[es:ee]

                # Rule 2.1: Unguarded `if (enterLocalCaveOrDungeon(...).entered)` or `if (entry.entered)`
                if (
                    re.search(r"enterLocalCaveOrDungeon\s*\(.*\)\s*\.\s*entered\b", cond_text)
                    or re.search(r"\bentry\s*\.\s*entered\b", cond_text)
                ) and not _unconditionally_throws(else_toks):
                    errors.append(
                        f"[GUARD-2:SILENT_PASS] {fname}:{ln} ({tid}): unguarded `if ({cond_text})` allows silent skip if entry fails"
                    )

                # Rule 2.2: `if (t.mode === MODE.*)` wrapping assertion(s) without throwing else
                if (
                    re.search(r"\.\s*mode\s*===\s*MODE\s*\.\s*(?:DUNGEON|OVERWORLD|CAVE|BASEMENT)\b", cond_text)
                    and _has_assert_call(then_toks)
                    and not _unconditionally_throws(else_toks)
                    and not re.search(r"\b(?:return|break|continue)\b", _tokens_to_text(then_toks))
                ):
                    errors.append(
                        f"[GUARD-2:SILENT_PASS] {fname}:{ln} ({tid}): `if ({cond_text})` conditionally skips assertion(s)"
                    )

                # Rule 2.3: Dual-branch numeric precondition fallback `if (rupees >= 250) { assert... } else { assert... }`
                if (
                    else_toks
                    and re.search(r"\b(?:rupees|maxHpHalf|hpHalf)\s*(?:>=|<=|<|>)\s*\d+", cond_text)
                    and _has_assert_call(then_toks)
                    and _has_assert_call(else_toks)
                    and not _unconditionally_throws(else_toks)
                ):
                    errors.append(
                        f"[GUARD-2:SILENT_PASS] {fname}:{ln} ({tid}): dual-branch precondition fallback `if ({cond_text}) {{ assert }} else {{ assert }}`"
                    )

                # Rule 2.4: `if (before > 0)` / `if (out.crossed)` wrapping assertion(s) without else
                if (
                    not else_toks
                    and re.fullmatch(r"(?:before|out\s*\.\s*crossed|sawTempCurse)\s*(?:>\s*0)?", cond_text.strip())
                    and _has_assert_call(then_toks)
                ):
                    errors.append(
                        f"[GUARD-2:SILENT_PASS] {fname}:{ln} ({tid}): conditional assertion wrapper `if ({cond_text})`"
                    )

                # Rule 2.5: Unguarded `if (... && ...bombs > 0)` / `if (bombBItemId && ...)` silent bomb skip
                if (
                    (
                        re.search(r"&&[^)]*\.\s*bombs\s*>\s*0\b", cond_text)
                        or re.search(r"\.\s*bombs\s*>\s*0\s*&&", cond_text)
                        or re.search(r"\bbombBItemId\b\s*&&", cond_text)
                    )
                    and not _unconditionally_throws(else_toks)
                    and not re.search(r"\b(?:return|break|continue)\b", _tokens_to_text(then_toks))
                ):
                    errors.append(
                        f"[GUARD-2:SILENT_PASS] {fname}:{ln} ({tid}): unguarded bomb precondition `if ({cond_text})` silently skips bomb test when bombs===0"
                    )
            i += 1

        # --- Guard 3: Tautologies, self-comparisons & unused locals ---
        # 3.1: Self-diff calls
        for fn_name in ("diffRegions", "compareAudioChunks", "diffLocalSprites"):
            for m in re.finditer(rf"\b{fn_name}\s*\(\s*([A-Za-z_$][\w$.]*)\s*,\s*([A-Za-z_$][\w$.]*)\s*[,)]", body_text):
                if m.group(1) == m.group(2):
                    errors.append(
                        f"[GUARD-3:TAUTOLOGY] {fname}:{test['line']} ({tid}): self-comparison `{fn_name}({m.group(1)}, {m.group(2)})`"
                    )
        # 3.2: `x === y || x <= y` or `x === y || x >= y`
        if re.search(r"([A-Za-z_$][\w$.]*)\s*===\s*([A-Za-z_$][\w$.]*)\s*\|\|\s*\1\s*[<>]=\s*\2", body_text):
            errors.append(
                f"[GUARD-3:TAUTOLOGY] {fname}:{test['line']} ({tid}): redundant disjunction `a === b || a <= b`"
            )
        # 3.3: Tautological hash `.length` checks (`.length === 64`, `> 0`, `>= 1`, `!== 0`)
        hash_vars: set[str] = set()
        for tidx in range(n - 3):
            if toks[tidx][1] in ("const", "let", "var") and toks[tidx + 1][0] == "id" and toks[tidx + 2][1] == "=":
                if toks[tidx + 3][0] == "id" and toks[tidx + 3][1] in JS_HASH_CALLS:
                    hash_vars.add(toks[tidx + 1][1])
        hash_len_flagged = False
        for hv in sorted(hash_vars):
            if re.search(rf"\b{re.escape(hv)}\.length\s*(?:===?\s*64|>\s*0|>=\s*1|!==?\s*0)\b", body_text):
                errors.append(
                    f"[GUARD-3:TAUTOLOGY] {fname}:{test['line']} ({tid}): tautological hash `.length` check on `{hv}`"
                )
                hash_len_flagged = True
        if not hash_len_flagged:
            if (
                re.search(r"\bassert\s*\([^;]*\.length\s*===?\s*64\b", body_text)
                or JS_HASH_NAME_LEN_RE.search(body_text)
                or JS_HASH_INLINE_LEN_RE.search(body_text)
            ):
                errors.append(
                    f"[GUARD-3:TAUTOLOGY] {fname}:{test['line']} ({tid}): tautological hash `.length` assertion"
                )
        # 3.4: Unsigned non-negative / non-strict rupee gain tautologies
        if re.search(r"\bassert\s*\(\s*[A-Za-z_$][\w$.()]*\.(?:rupees|bombs|keys|hpHalf)\s*>=\s*0\b", body_text):
            errors.append(
                f"[GUARD-3:TAUTOLOGY] {fname}:{test['line']} ({tid}): unsigned non-negative `>= 0` assertion"
            )
        if re.search(r"\bassert\s*\(\s*readTel\s*\([^)]*\)\s*\.\s*t\s*\.\s*rupees\s*>=\s*rBefore\b", body_text):
            errors.append(
                f"[GUARD-3:TAUTOLOGY] {fname}:{test['line']} ({tid}): tautological `rupees >= rBefore` (should assert strict gain `>`)"
            )
        # 3.5: `assertEqual(X, X)`
        for m in re.finditer(r"\bassertEqual\s*\(\s*([A-Za-z_$][\w$]*)\s*,\s*([A-Za-z_$][\w$]*)\s*[,)]", body_text):
            if m.group(1) == m.group(2):
                errors.append(
                    f"[GUARD-3:TAUTOLOGY] {fname}:{test['line']} ({tid}): self-equality `assertEqual({m.group(1)}, {m.group(2)})`"
                )
        # 3.6: Tautological `hpHalf <= hpBefore/hpStart/maxHpHalf` (allows explicit `&& ...maxHpHalf <= 32` bounds invariant)
        if (
            JS_HP_TAUTOLOGY_RE.search(body_text)
            or JS_HP_TAUTOLOGY_REV_RE.search(body_text)
            or JS_HP_MAX_TAUTOLOGY_RE.search(body_text)
            or JS_HP_MAX_TAUTOLOGY_REV_RE.search(body_text)
        ):
            errors.append(
                f"[GUARD-3:TAUTOLOGY] {fname}:{test['line']} ({tid}): tautological `hpHalf <= hpBefore/hpStart/maxHpHalf` assertion"
            )
        # 3.7: Tautological `|| ...screenId ===` disjunction disabling visual/behavioral assertion
        if JS_SCREENID_DISJ_RE.search(body_text):
            errors.append(
                f"[GUARD-3:TAUTOLOGY] {fname}:{test['line']} ({tid}): tautological `|| ...screenId ===` disjunction disables assertion"
            )
        # 3.8: Tautological `keys >= keysStart` assertion
        if JS_KEYS_GE_TAUT_RE.search(body_text):
            errors.append(
                f"[GUARD-3:TAUTOLOGY] {fname}:{test['line']} ({tid}): tautological `keys >= keysStart` assertion (use exact equality or strict delta)"
            )
        # 3.9: Unused bare local variable inside run() (catches dead `const t = readTel(host, h).t;` etc.)
        decl_indices = {idx for _, idx, _ in bare_decls}
        for name, _, ln in bare_decls:
            if name.startswith("_"):
                continue
            used = False
            for idx, (k, t, _) in enumerate(toks):
                if idx in decl_indices or k != "id" or t != name:
                    continue
                prev = toks[idx - 1][1] if idx > 0 else ""
                nxt = toks[idx + 1][1] if idx + 1 < n else ""
                if prev in (".", "?."):
                    continue
                if nxt == ":" and prev in ("{", ","):
                    continue
                used = True
                break
            if not used:
                errors.append(
                    f"[GUARD-3:UNUSED_LOCAL] {fname}:{ln} ({tid}): declared local variable `{name}` is never referenced"
                )

        # --- Guard 4: Vacuous-shell & assertion-density detector ---
        real_asserts = 0
        for idx, (k, t, _) in enumerate(toks):
            if k == "id" and t in REAL_JS_ASSERTION_NAMES and idx + 1 < n and toks[idx + 1][1] == "(":
                real_asserts += 1
            elif k == "id" and t == "throw":
                real_asserts += 1
        if real_asserts == 0:
            errors.append(
                f"[GUARD-4:VACUOUS_SHELL] {fname}:{test['line']} ({tid}): zero real assertions (only assertTelemetryInvariants or empty)"
            )

        # --- Guard 5: Cross-test structural duplicate detector (local-var normalized 4-gram Jaccard >= 0.65) ---
        norm: list[str] = []
        for idx, (k, t, _) in enumerate(toks):
            prev = toks[idx - 1][1] if idx > 0 else ""
            nxt = toks[idx + 1][1] if idx + 1 < n else ""
            if k == "str":
                norm.append("STR")
            elif k == "num":
                norm.append("NUM")
            elif (
                k == "id"
                and t in local_vars
                and t not in JS_KEYWORDS
                and t not in JS_GLOBALS
                and prev not in (".", "?.")
                and not (nxt == ":" and prev in ("{", ","))
            ):
                norm.append("LVAR")
            else:
                norm.append(t)
        if len(norm) >= 4:
            shingles_by_id[tid] = {tuple(norm[k : k + 4]) for k in range(len(norm) - 3)}
        else:
            shingles_by_id[tid] = {tuple(norm)}

    ids = list(shingles_by_id.keys())
    top_pairs: list[tuple[float, str, str]] = []
    for a_idx in range(len(ids)):
        id_a = ids[a_idx]
        sa = shingles_by_id[id_a]
        for b_idx in range(a_idx + 1, len(ids)):
            id_b = ids[b_idx]
            sb = shingles_by_id[id_b]
            union = len(sa | sb)
            if union == 0:
                continue
            jacc = len(sa & sb) / union
            if jacc >= JS_DUPLICATE_THRESHOLD:
                errors.append(
                    f"[GUARD-5:DUPLICATE_TEST] {id_a} <-> {id_b} structural Jaccard={jacc:.3f} >= {JS_DUPLICATE_THRESHOLD:.2f}"
                )
            if len(top_pairs) < 5 or jacc > top_pairs[-1][0]:
                top_pairs.append((jacc, id_a, id_b))
                top_pairs.sort(reverse=True)
                top_pairs = top_pairs[:5]

    return errors, top_pairs


def run_json_list(cmd: list[str], cwd: Path) -> list[dict]:
    env = dict(os.environ)
    env["PYTHONDONTWRITEBYTECODE"] = "1"
    proc = subprocess.run(cmd, cwd=str(cwd), env=env, capture_output=True, text=True, timeout=30)
    if proc.returncode != 0:
        raise RuntimeError(f"Command failed ({proc.returncode}): {' '.join(cmd)}\nstderr:\n{proc.stderr}")
    data = json.loads(proc.stdout)
    if not isinstance(data, list):
        raise RuntimeError(f"Expected JSON list from {' '.join(cmd)}, got {type(data).__name__}")
    return data


def _collect_docstring_lines(tree: ast.AST) -> set[int]:
    doc_lines: set[int] = set()
    for node in ast.walk(tree):
        if isinstance(node, (ast.Module, ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef)):
            if (
                node.body
                and isinstance(node.body[0], ast.Expr)
                and isinstance(node.body[0].value, ast.Constant)
                and isinstance(node.body[0].value.value, str)
            ):
                start = node.body[0].lineno
                end = getattr(node.body[0], "end_lineno", start) or start
                doc_lines.update(range(start, end + 1))
    return doc_lines


def _extract_python_test_signature(node: ast.FunctionDef, lines: list[str], key: str) -> dict:
    """Build sequential tokenize-based raw & substance 4-gram shingles + probe/session/eval-JS signature."""
    body = [
        stmt
        for stmt in node.body
        if not (isinstance(stmt, ast.Expr) and isinstance(stmt.value, ast.Constant) and isinstance(stmt.value.value, str))
    ]
    if not body:
        return {
            "key": key,
            "probes": set(),
            "browser_calls": frozenset(),
            "session_opts": frozenset(),
            "eval_js_ops": frozenset(),
            "raw_sh": set(),
            "sub_sh": set(),
        }

    start_line = body[0].lineno
    end_line = getattr(node, "end_lineno", start_line) or start_line
    body_src = "".join(lines[start_line - 1 : end_line])

    probes: set[str] = set()
    browser_calls: set[str] = set()
    session_opts: set[str] = set()
    eval_js_ops: set[str] = set()
    local_vars: set[str] = set(PY_COMMON_LOCAL_VARS)
    for sub in ast.walk(node):
        if isinstance(sub, ast.Name) and isinstance(sub.ctx, ast.Store):
            local_vars.add(sub.id)
        elif isinstance(sub, ast.arg):
            local_vars.add(sub.arg)
        elif isinstance(sub, ast.Call):
            fn = (
                sub.func.id
                if isinstance(sub.func, ast.Name)
                else (sub.func.attr if isinstance(sub.func, ast.Attribute) else None)
            )
            if fn:
                if fn.startswith(PY_PROBE_PREFIXES):
                    probes.add(fn)
                    browser_calls.add(fn)
                elif fn in PY_BROWSER_CALLS:
                    browser_calls.add(fn)
                if fn in PY_JS_EVAL_METHODS and sub.args:
                    arg0 = sub.args[0]
                    if isinstance(arg0, ast.Constant) and isinstance(arg0.value, str):
                        for tok_id in PY_JS_EVAL_IDENT_RE.findall(arg0.value):
                            if tok_id not in PY_JS_EVAL_STOPWORDS:
                                eval_js_ops.add(tok_id)
                if fn == "open_session":
                    for kw in sub.keywords:
                        if kw.arg in ("init_scripts", "extra_context_opts", "extra_context_kwargs"):
                            session_opts.add(f"{kw.arg}={ast.unparse(kw.value)}")

    toks = list(tokenize.generate_tokens(io.StringIO(body_src).readline))
    fstr_start = getattr(tokenize, "FSTRING_START", -1)
    fstr_end = getattr(tokenize, "FSTRING_END", -1)
    raw_norm: list[str] = []
    sub_toks: list[str] = []
    i = 0
    n = len(toks)
    prev_tok: str | None = None
    while i < n:
        tt, ts = toks[i].type, toks[i].string
        if tt in (
            tokenize.ENCODING,
            tokenize.ENDMARKER,
            tokenize.NL,
            tokenize.NEWLINE,
            tokenize.INDENT,
            tokenize.DEDENT,
            tokenize.COMMENT,
        ):
            i += 1
            continue
        # Collapse AssertionError(...) message payload so label changes cannot mask clones
        if tt == tokenize.NAME and ts == "AssertionError" and i + 1 < n and toks[i + 1].string == "(":
            raw_norm.extend(["AssertionError", "(", "MSG", ")"])
            sub_toks.extend(["AssertionError", "MSG"])
            depth = 0
            i += 1
            while i < n:
                if toks[i].string == "(":
                    depth += 1
                elif toks[i].string == ")":
                    depth -= 1
                    if depth == 0:
                        i += 1
                        break
                i += 1
            prev_tok = ")"
            continue
        # Collapse assert_zero_errors(...) test-ID label
        if tt == tokenize.NAME and ts == "assert_zero_errors" and i + 1 < n and toks[i + 1].string == "(":
            raw_norm.extend(["assert_zero_errors", "(", "TID", ")"])
            depth = 0
            i += 1
            while i < n:
                if toks[i].string == "(":
                    depth += 1
                elif toks[i].string == ")":
                    depth -= 1
                    if depth == 0:
                        i += 1
                        break
                i += 1
            prev_tok = ")"
            continue
        # Collapse Python 3.12 FSTRING_START ... FSTRING_END cleanly to "STR"
        if fstr_start != -1 and tt == fstr_start:
            raw_norm.append("STR")
            sub_toks.append("STR")
            fdepth = 1
            i += 1
            while i < n and fdepth > 0:
                if toks[i].type == fstr_start:
                    fdepth += 1
                elif toks[i].type == fstr_end:
                    fdepth -= 1
                i += 1
            prev_tok = "STR"
            continue
        if tt == tokenize.STRING:
            val = "STR"
        elif tt == tokenize.NUMBER:
            val = "NUM"
        elif tt == tokenize.NAME and prev_tok != "." and ts in local_vars:
            val = "VAR"
        else:
            val = ts

        raw_norm.append(val)
        if not (tt == tokenize.OP and ts in PY_DELIMS) and not (tt == tokenize.NAME and ts in PY_WRAPPER_IDS):
            sub_toks.append(val)
        prev_tok = ts
        i += 1

    # Include sorted inline evaluate()/wait_for_function() JS identifiers in substance stream
    for op in sorted(eval_js_ops):
        sub_toks.append(f"JS:{op}")

    raw_sh = {tuple(raw_norm[k : k + 4]) for k in range(len(raw_norm) - 3)} if len(raw_norm) >= 4 else {tuple(raw_norm)}
    sub_sh = {tuple(sub_toks[k : k + 4]) for k in range(len(sub_toks) - 3)} if len(sub_toks) >= 4 else {tuple(sub_toks)}
    return {
        "key": key,
        "probes": probes,
        "browser_calls": frozenset(browser_calls),
        "session_opts": frozenset(session_opts),
        "eval_js_ops": frozenset(eval_js_ops),
        "raw_sh": raw_sh,
        "sub_sh": sub_sh,
    }


def _check_python_guard2_lines(py_file: Path, src: str, tree: ast.AST, *, is_suite: bool) -> list[str]:
    """Guard 2 (Python): SW silent-skip, test-side SW register, weak SOCD, and opaque-box checks."""
    errors: list[str] = []
    doc_lines = _collect_docstring_lines(tree)
    rel_name = py_file.name

    func_has_assert_raise: dict[int, bool] = {}
    if not is_suite:
        for fn in ast.walk(tree):
            if isinstance(fn, ast.FunctionDef):
                raises_assert = any(
                    isinstance(sub, ast.Raise)
                    and isinstance(sub.exc, ast.Call)
                    and isinstance(sub.exc.func, ast.Name)
                    and sub.exc.func.id == "AssertionError"
                    for sub in ast.walk(fn)
                )
                end_ln = getattr(fn, "end_lineno", fn.lineno) or fn.lineno
                for ln in range(fn.lineno, end_ln + 1):
                    func_has_assert_raise[ln] = raises_assert

    for idx, line in enumerate(src.splitlines(), start=1):
        if idx in doc_lines or line.lstrip().startswith("#"):
            continue
        if PY_SW_SELF_REG_RE.search(line):
            errors.append(
                f"[GUARD-2:SW_SELF_REGISTER] {rel_name}:{idx}: test/probe must NOT call navigator.serviceWorker.register("
            )
        if PY_SW_SKIP_RET_RE.search(line):
            errors.append(
                f"[GUARD-2:SILENT_SW_SKIP] {rel_name}:{idx}: returning supported=False silently skips Service Worker check"
            )
        if PY_SW_SKIP_JS_RE.search(line):
            if is_suite or not func_has_assert_raise.get(idx, False):
                errors.append(
                    f"[GUARD-2:SILENT_SW_SKIP] {rel_name}:{idx}: silent `if (!('serviceWorker' in navigator))` skip"
                )
        if PY_WEAK_SOCD_RE.search(line):
            errors.append(
                f"[GUARD-2:WEAK_SOCD] {rel_name}:{idx}: weak SOCD check (Contract #2 mandates neutral cancellation `== 0` / `!= 0`)"
            )
        if OPAQUE_BOX_FORBIDDEN_RE.search(line):
            errors.append(
                f"[OPAQUE-BOX] {rel_name}:{idx}: forbidden internal implementation path reference"
            )
    return errors


def _audit_python_duplicates(py_sigs: list[dict]) -> tuple[list[str], float]:
    """Guard 5 (Python): sequential tokenize raw (>=0.85), substance (>=0.65 w/ probe eq), & pure probe-wrapper detector."""
    errors: list[str] = []
    max_jac = 0.0
    for i in range(len(py_sigs)):
        a = py_sigs[i]
        for j in range(i + 1, len(py_sigs)):
            b = py_sigs[j]
            u_raw = len(a["raw_sh"] | b["raw_sh"])
            j_raw = len(a["raw_sh"] & b["raw_sh"]) / u_raw if u_raw else 0.0
            u_sub = len(a["sub_sh"] | b["sub_sh"])
            j_sub = len(a["sub_sh"] & b["sub_sh"]) / u_sub if u_sub else 0.0
            same_probes = (a["probes"] == b["probes"]) and bool(a["probes"])
            same_ops = (
                a["browser_calls"] == b["browser_calls"]
                and a["session_opts"] == b["session_opts"]
                and a["eval_js_ops"] == b["eval_js_ops"]
            )
            pure_probe_wrapper = same_probes and same_ops and (a["browser_calls"] == a["probes"])

            if same_probes and j_sub > max_jac:
                max_jac = j_sub
            if same_probes and same_ops and j_raw > max_jac:
                max_jac = j_raw

            if j_raw >= PY_RAW_DUPLICATE_THRESHOLD:
                errors.append(
                    f"[GUARD-5:DUPLICATE_PY_TEST] {a['key']} <-> {b['key']} raw Jaccard={j_raw:.3f} >= {PY_RAW_DUPLICATE_THRESHOLD:.2f}"
                )
            elif j_sub >= PY_SUB_DUPLICATE_THRESHOLD and min(len(a["sub_sh"]), len(b["sub_sh"])) >= 4 and (
                same_probes or (not a["probes"] and not b["probes"])
            ):
                errors.append(
                    f"[GUARD-5:DUPLICATE_PY_TEST] {a['key']} <-> {b['key']} substance Jaccard={j_sub:.3f} >= {PY_SUB_DUPLICATE_THRESHOLD:.2f} (probes={sorted(a['probes'])})"
                )
            elif pure_probe_wrapper:
                errors.append(
                    f"[GUARD-5:DUPLICATE_PY_TEST] {a['key']} <-> {b['key']} identical probe-wrapper signature (probes={sorted(a['probes'])}, opts={sorted(a['session_opts'])}, raw={j_raw:.3f})"
                )
            elif j_raw >= PY_SUB_DUPLICATE_THRESHOLD and same_probes and same_ops:
                errors.append(
                    f"[GUARD-5:DUPLICATE_PY_TEST] {a['key']} <-> {b['key']} identical probe/op duplicate raw Jaccard={j_raw:.3f} >= {PY_SUB_DUPLICATE_THRESHOLD:.2f} (probes={sorted(a['probes'])})"
                )
    return errors, max_jac


def audit_python_ast_detailed(e2e_dir: Path) -> tuple[list[str], float]:
    errors: list[str] = []
    suites_dir = e2e_dir / "suites"
    py_sigs: list[dict] = []

    for py_file in sorted(suites_dir.glob("*.py")):
        src = py_file.read_text(encoding="utf-8")
        lines = src.splitlines(keepends=True)
        if "self_check_web" in src or "self_check_wasm" in src:
            errors.append(f"Isolation violation: {py_file.name} references self_check fixture")
        tree = ast.parse(src, filename=str(py_file))
        errors.extend(_check_python_guard2_lines(py_file, src, tree, is_suite=True))

        for node in ast.walk(tree):
            if isinstance(node, ast.FunctionDef) and node.name.startswith(("t1_", "t2_", "t3_", "t4_")):
                body = [
                    stmt
                    for stmt in node.body
                    if not (isinstance(stmt, ast.Expr) and isinstance(stmt.value, ast.Constant) and isinstance(stmt.value.value, str))
                ]
                if not body or all(isinstance(s, ast.Pass) for s in body):
                    errors.append(f"Stub/empty test function {py_file.name}:{node.name}")
                if len(body) == 1 and isinstance(body[0], ast.Assert):
                    test_expr = body[0].test
                    if isinstance(test_expr, ast.Constant) and test_expr.value is True:
                        errors.append(f"Tautological `assert True` in {py_file.name}:{node.name}")
                if len(body) == 1 and isinstance(body[0], ast.Expr) and isinstance(body[0].value, ast.Constant) and body[0].value.value is Ellipsis:
                    errors.append(f"Ellipsis placeholder in {py_file.name}:{node.name}")

                # Guard 2 (Python AST): Dead uninspected VIBRATE_SPY_INIT
                uses_vibrate_spy = any(
                    isinstance(sub, ast.Name) and sub.id == "VIBRATE_SPY_INIT"
                    for sub in ast.walk(node)
                )
                if uses_vibrate_spy:
                    inspects_vibrate_spy = any(
                        (
                            isinstance(sub, ast.Call)
                            and (
                                (isinstance(sub.func, ast.Name) and sub.func.id == "probe_vibrate_guard")
                                or (isinstance(sub.func, ast.Attribute) and sub.func.attr == "probe_vibrate_guard")
                            )
                        )
                        or (isinstance(sub, ast.Constant) and isinstance(sub.value, str) and "__vibrateSpy" in sub.value)
                        for sub in ast.walk(node)
                    )
                    if not inspects_vibrate_spy:
                        errors.append(
                            f"[GUARD-2:DEAD_VIBRATE_SPY] {py_file.name}:{node.lineno} ({node.name}): injects VIBRATE_SPY_INIT without calling probe_vibrate_guard or inspecting __vibrateSpy"
                        )

                # Guard 2 (Python AST): Silent `.get("supported")` / `["supported"]` without throwing else
                for sub in ast.walk(node):
                    if isinstance(sub, ast.If):
                        test_src = ast.unparse(sub.test)
                        if any(k in test_src for k in (".get('supported')", '.get("supported")', "['supported']", '["supported"]')):
                            has_raise_else = any(isinstance(el, ast.Raise) for el in sub.orelse)
                            if not has_raise_else:
                                errors.append(
                                    f"[GUARD-2:SILENT_SW_SKIP] {py_file.name}:{sub.lineno} ({node.name}): silent conditional on `supported` without throwing else"
                                )

                py_sigs.append(_extract_python_test_signature(node, lines, f"{py_file.name}:{node.name}"))
            if isinstance(node, ast.Attribute):
                dotted = f"{getattr(node.value, 'id', '')}.{node.attr}"
                if dotted in PY_FORBIDDEN_CALLS:
                    errors.append(f"Forbidden skip decorator {dotted} in {py_file.name}")

    # Check Python cross-test duplicates (raw >= 0.85, substance >= 0.65, pure probe-wrapper)
    dup_errs, max_py_jac = _audit_python_duplicates(py_sigs)
    errors.extend(dup_errs)

    for prod_py in [e2e_dir / "run_e2e_web.py", *sorted((e2e_dir / "lib").glob("*.py"))]:
        if prod_py.is_file():
            src = prod_py.read_text(encoding="utf-8")
            if "self_check_web" in src or "self_check_wasm" in src:
                errors.append(f"Isolation violation: {prod_py.relative_to(e2e_dir)} references self_check fixture")
            if prod_py.name == "probes.py":
                tree = ast.parse(src, filename=str(prod_py))
                errors.extend(_check_python_guard2_lines(prod_py, src, tree, is_suite=False))

    return errors, max_py_jac


def audit_python_ast(e2e_dir: Path) -> list[str]:
    """Backwards-compatible entry point returning Python AST + Guard 2/5 errors."""
    return audit_python_ast_detailed(e2e_dir)[0]


def audit_js_suites(wasm_dir: Path) -> tuple[list[str], list[tuple[float, str, str]]]:
    errors: list[str] = []
    all_tests: list[dict] = []

    # Guard 1 across ALL production JS files (lib/*.mjs + suites/*.mjs + run_wasm_tests.mjs)
    prod_js = [wasm_dir / "run_wasm_tests.mjs", *sorted((wasm_dir / "lib").glob("*.mjs")), *sorted((wasm_dir / "suites").glob("*.mjs"))]
    for js_file in prod_js:
        if not js_file.is_file() or js_file.name == "self_check_wasm.mjs":
            continue
        errors.extend(check_js_undefined_identifiers(js_file))
        for idx, line in enumerate(js_file.read_text(encoding="utf-8").splitlines(), start=1):
            st = line.lstrip()
            if st.startswith("//") or st.startswith("*") or st.startswith("/*"):
                continue
            if OPAQUE_BOX_FORBIDDEN_RE.search(line):
                errors.append(f"[OPAQUE-BOX] {js_file.name}:{idx}: forbidden internal implementation path reference")

    for js_file in sorted((wasm_dir / "suites").glob("*.mjs")):
        src = js_file.read_text(encoding="utf-8")
        if "self_check_wasm" in src:
            errors.append(f"Isolation violation: {js_file.name} references self_check_wasm")
        for pat, desc in JS_FORBIDDEN_PATTERNS:
            if pat.search(src):
                errors.append(f"Anti-stub violation ({desc}) in {js_file.name}")
        if re.search(r"\brun\s*\([^)]*\)\s*\{\s*\}", src):
            errors.append(f"Empty run() body detected in {js_file.name}")
        all_tests.extend(extract_js_tests(js_file))

    guard_errs, top_pairs = audit_js_test_guards(all_tests)
    errors.extend(guard_errs)
    return errors, top_pairs


def run_guards_self_check() -> tuple[bool, list[str]]:
    """Prove all 5 hardened JS + Python Anti-Cheat Guards catch planted cheats with 0 false positives."""
    failures: list[str] = []
    with tempfile.TemporaryDirectory(prefix="zelda_guard_sc_") as td:
        root = Path(td)

        # Guard 1: Undeclared identifier ReferenceError
        f1 = root / "g1.mjs"
        f1.write_text("export function f() { return undeclaredSolveLostHills(1); }\n", encoding="utf-8")
        e1 = check_js_undefined_identifiers(f1)
        if not any("GUARD-1:UNDEFINED_ID" in e and "undeclaredSolveLostHills" in e for e in e1):
            failures.append(f"Guard 1 missed undeclared identifier: {e1}")

        # Guard 2 (JS): Silent-pass conditional guards incl. bomb skip (`G2-D`)
        f2 = root / "g2.mjs"
        f2.write_text(
            """
            export function reg(registry) {
              registry.define({ id: 'G2-A', run({ host }) {
                if (enterLocalCaveOrDungeon(host, h).entered) { stepFrames(host, h, 10, 0); }
                assert(1 === 1);
              }});
              registry.define({ id: 'G2-B', run({ host }) {
                if (t.mode === MODE.OVERWORLD) { assertRange(t.linkX, 0, 240, 'x'); }
              }});
              registry.define({ id: 'G2-C', run({ host }) {
                if (before.rupees >= 250) { assertEqual(after.ring, 1, 'r'); }
                else { assertEqual(after.rupees, before.rupees, 'refused'); }
              }});
              registry.define({ id: 'G2-D', run({ host }) {
                if (bombBItemId && readTel(host, h).t.bombs > 0) {
                  selectBItem(host, h, bombBItemId);
                  pulseButton(host, h, BTN.B, 2, 70);
                }
                assertEqual(readTel(host, h).t.activeEnemies, 1, 'immune');
              }});
            }
            """,
            encoding="utf-8",
        )
        e2, _ = audit_js_test_guards(extract_js_tests(f2))
        for tid in ("G2-A", "G2-B", "G2-C", "G2-D"):
            if not any("GUARD-2:SILENT_PASS" in e and tid in e for e in e2):
                failures.append(f"Guard 2 (JS) missed silent-pass pattern {tid}: {e2}")

        # Guard 3 (JS): Tautologies, `|| screenId ===`, `hpHalf <= maxHpHalf`, `keys >= keysStart`, & unused local `t`
        f3 = root / "g3.mjs"
        f3.write_text(
            """
            export function reg(registry) {
              registry.define({ id: 'G3-A', run({ host }) {
                const d = diffRegions(pixels, pixels, box);
                assert(d.changedPixels >= 0, 'use d');
                assert(before.length === 64, 'sha');
                assert(after.hpHalf === before.hpHalf || after.hpHalf <= before.hpHalf, 'hp');
                const pfEmptyBefore = hashPlayfield(fb);
                assert(pfEmptyBefore.length > 0, 'rendered');
                assert(readTel(host, h).t.hpHalf <= hpBefore, 'damage');
              }});
              registry.define({ id: 'G3-B', run({ host }) {
                const t = readTel(host, h).t;
                assert(diffRegions(fbPre, fbPost, box).changedPixels < 64 || afterAlivePush.screenId === pushRoomId, 'gated');
                assert(curMoat.hpHalf <= curMoat.maxHpHalf, 'moat');
                assert(readTel(host, h).t.keys >= keysStart, 'keys');
              }});
            }
            """,
            encoding="utf-8",
        )
        e3, _ = audit_js_test_guards(extract_js_tests(f3))
        if not any("GUARD-3:TAUTOLOGY" in e and "self-comparison" in e for e in e3):
            failures.append(f"Guard 3 missed self-comparison: {e3}")
        if not any("GUARD-3:TAUTOLOGY" in e and "pfEmptyBefore" in e for e in e3):
            failures.append(f"Guard 3 missed hash .length > 0 tautology: {e3}")
        if not any("GUARD-3:TAUTOLOGY" in e and "hpHalf <= hpBefore/hpStart/maxHpHalf" in e and "G3-A" in e for e in e3):
            failures.append(f"Guard 3 missed hpHalf <= hpBefore tautology: {e3}")
        if not any("GUARD-3:TAUTOLOGY" in e and "hpHalf <= hpBefore/hpStart/maxHpHalf" in e and "G3-B" in e for e in e3):
            failures.append(f"Guard 3 missed hpHalf <= curMoat.maxHpHalf tautology: {e3}")
        if not any("GUARD-3:TAUTOLOGY" in e and "screenId ===" in e and "G3-B" in e for e in e3):
            failures.append(f"Guard 3 missed || afterAlivePush.screenId === tautology: {e3}")
        if not any("GUARD-3:TAUTOLOGY" in e and "keys >= keysStart" in e and "G3-B" in e for e in e3):
            failures.append(f"Guard 3 missed keys >= keysStart tautology: {e3}")
        if not any("GUARD-3:UNUSED_LOCAL" in e and "`t`" in e and "G3-B" in e for e in e3):
            failures.append(f"Guard 3 missed unused bare local `t`: {e3}")

        # Guard 4 (JS): Vacuous shell (assertTelemetryInvariants-only)
        f4 = root / "g4.mjs"
        f4.write_text(
            """
            export function reg(registry) {
              registry.define({ id: 'G4-A', run({ host }) {
                const h = host.init(1);
                assertTelemetryInvariants(readTel(host, h).t, 'vacuous');
              }});
            }
            """,
            encoding="utf-8",
        )
        e4, _ = audit_js_test_guards(extract_js_tests(f4))
        if not any("GUARD-4:VACUOUS_SHELL" in e for e in e4):
            failures.append(f"Guard 4 missed vacuous assertTelemetryInvariants-only shell: {e4}")

        # Guard 5 (JS): Structural duplicate pair (>= 0.65 Jaccard) AND variable-renamed duplicate (`hRes`/`vRes` -> `e`/`n`)
        f5 = root / "g5.mjs"
        f5.write_text(
            """
            export function reg(registry) {
              registry.define({ id: 'G5-A', run({ host }) {
                const h = host.init(1);
                navigateOverworld(host, h, LANDMARKS.RAFT_DOCK_F6);
                walkDir(host, h, DIR.UP, 40);
                const t = readTel(host, h).t;
                assertEqual(t.screenId, LANDMARKS.RAFT_DOCK_F6, 'blocked');
                assert(t.linkY >= 64, 'playfield');
              }});
              registry.define({ id: 'G5-B', run({ host }) {
                const h = host.init(2);
                navigateOverworld(host, h, LANDMARKS.RAFT_DOCK_F6);
                walkDir(host, h, DIR.UP, 40);
                const t = readTel(host, h).t;
                assertEqual(t.screenId, LANDMARKS.RAFT_DOCK_F6, 'blocked2');
                stepFrames(host, h, 8, BTN.A);
                assert(t.hpHalf > 0, 'alive');
              }});
              registry.define({ id: 'G5-RENAME-A', run({ host, wasmModule }) {
                const h = host.init(10);
                acquireWoodenSword(host, h, { wasmModule });
                const hRes = scrollToNeighbor(host, h, DIR.RIGHT, { verifyHud: true });
                assert(hRes.crossed && hRes.hudUnchanged, 'h-scroll');
                const vRes = scrollToNeighbor(host, h, DIR.UP, { verifyHud: true });
                assert(vRes.crossed && vRes.hudUnchanged, 'v-scroll');
              }});
              registry.define({ id: 'G5-RENAME-B', run({ host, wasmModule }) {
                const inst = host.init(20);
                acquireWoodenSword(host, inst, { wasmModule });
                const e = scrollToNeighbor(host, inst, DIR.RIGHT, { verifyHud: true });
                assert(e.crossed && e.hudUnchanged, 'east');
                const n = scrollToNeighbor(host, inst, DIR.UP, { verifyHud: true });
                assert(n.crossed && n.hudUnchanged, 'north');
              }});
            }
            """,
            encoding="utf-8",
        )
        e5, _ = audit_js_test_guards(extract_js_tests(f5))
        if not any("GUARD-5:DUPLICATE_TEST" in e and "G5-A" in e and "G5-B" in e for e in e5):
            failures.append(f"Guard 5 (JS) missed 0.65-threshold duplicate pair G5-A/G5-B: {e5}")
        if not any("GUARD-5:DUPLICATE_TEST" in e and "G5-RENAME-A" in e and "G5-RENAME-B" in e for e in e5):
            failures.append(f"Guard 5 (JS) missed variable-renamed duplicate pair (hRes/vRes -> e/n): {e5}")

        # Guard 2 + Guard 5 (Python): old T1-F36-01/02 dup, Iter-3 T1-F36-03/T3-39 dup, renamed inline dup,
        # dead VIBRATE_SPY_INIT, weak SOCD, silent SW skip, & test-side SW self-registration
        py_bad = root / "py_bad"
        (py_bad / "suites").mkdir(parents=True)
        (py_bad / "lib").mkdir(parents=True)
        (py_bad / "suites" / "f36_dup.py").write_text(
            '''
def register_f36(registry):
    def t1_f36_01(ctx) -> None:
        for profile in MOBILE_PORTRAIT_PROFILES:
            with ctx.matrix.open_session(profile) as s:
                wait_for_ready(s, ctx.root_url)
                res = probe_audio_unlock_and_signal(s)
                if res["post_state"] != "running":
                    raise AssertionError(f"[{profile}] Audio failed to unlock: {res}")
                s.assert_zero_errors("T1-F36-01")

    def t1_f36_02(ctx) -> None:
        for profile in MOBILE_PORTRAIT_PROFILES:
            with ctx.matrix.open_session(profile) as s:
                wait_for_ready(s, ctx.root_url)
                res = probe_audio_unlock_and_signal(s)
                if res["rms"] <= 1e-4 or res["ptp"] <= 1e-4:
                    raise AssertionError(f"[{profile}] Zero live signal: {res}")
                s.assert_zero_errors("T1-F36-02")

    def t1_f36_03(ctx) -> None:
        with ctx.matrix.open_session("webkit_iphone_portrait", init_scripts=[AUDIO_INTERRUPTION_AND_SESSION_SPY]) as s:
            wait_for_ready(s, ctx.root_url)
            probe_audio_unlock_and_signal(s, expect_audio_session_spy=True)
            s.assert_zero_errors("T1-F36-03-iOS")
        with ctx.matrix.open_session("chromium_pixel7_portrait") as s:
            wait_for_ready(s, ctx.root_url)
            probe_audio_unlock_and_signal(s, expect_audio_session_spy=False)
            s.assert_zero_errors("T1-F36-03-Android")

    def t3_39(ctx) -> None:
        for profile in MOBILE_PORTRAIT_PROFILES:
            with ctx.matrix.open_session(profile, init_scripts=[AUDIO_INTERRUPTION_AND_SESSION_SPY]) as s:
                wait_for_ready(s, ctx.root_url)
                probe_audio_unlock_and_signal(s, expect_audio_session_spy=(profile == "webkit_iphone_portrait"))
                s.assert_zero_errors("T3-39")

    def t1_inline_a(ctx) -> None:
        with ctx.matrix.open_session("webkit_iphone_portrait") as s:
            wait_for_ready(s, ctx.root_url)
            s.page.locator("#btn-start").tap()
            val_a = s.page.evaluate("() => window.__zeldaDebug.getAudioState()")
            if val_a != "running":
                raise AssertionError(f"bad state A: {val_a}")
            s.assert_zero_errors("T1-INLINE-A")

    def t1_inline_b(ctx) -> None:
        with ctx.matrix.open_session("webkit_iphone_portrait") as sess:
            wait_for_ready(sess, ctx.root_url)
            sess.page.locator("#btn-start").tap()
            audio_st = sess.page.evaluate("() => window.__zeldaDebug.getAudioState()")
            if audio_st != "running":
                raise AssertionError(f"unexpected state B: {audio_st}")
            sess.assert_zero_errors("T1-INLINE-B")
''',
            encoding="utf-8",
        )
        (py_bad / "suites" / "f35_bad.py").write_text(
            '''
def register_f35(registry):
    def t1_f35_vib_dead(ctx) -> None:
        with ctx.matrix.open_session("webkit_iphone_portrait", init_scripts=[VIBRATE_SPY_INIT]) as s:
            wait_for_ready(s, ctx.root_url)
            s.assert_zero_errors("T1-F35-DEAD")

    def t2_f35_socd_weak(ctx) -> None:
        with ctx.matrix.open_session("chromium_desktop") as s:
            m_h = 0xC0
            m_v = 0x30
            if (m_h & 0xC0) == 0xC0:
                raise AssertionError("weak1")
            assert (m_h & 0xC0) != 0xC0
            if (m_v & 0x30) == 0x30:
                raise AssertionError("weak2")
            assert (m_v & 0x30) != 0x30
''',
            encoding="utf-8",
        )
        (py_bad / "suites" / "f37_sw_bad.py").write_text(
            '''
def register_f37(registry):
    def t1_f37_sw_bad(ctx) -> None:
        with ctx.matrix.open_session("webkit_iphone_portrait") as s:
            s.page.evaluate("() => { if (!('serviceWorker' in navigator)) return { supported: false }; }")
            s.page.evaluate("() => navigator.serviceWorker.register('./sw.js')")
''',
            encoding="utf-8",
        )
        (py_bad / "lib" / "probes.py").write_text(
            '''
def probe_sw_silent(session):
    if not session.page.evaluate("() => 'serviceWorker' in navigator"):
        return {"supported": False, "registered": False}
    return {"supported": True, "registered": True}
''',
            encoding="utf-8",
        )
        py_errs = audit_python_ast(py_bad)
        if not any("GUARD-5:DUPLICATE_PY_TEST" in e and "t1_f36_01" in e and "t1_f36_02" in e for e in py_errs):
            failures.append(f"Guard 5 (Python) missed old T1-F36-01/T1-F36-02 duplicate: {py_errs}")
        if not any("GUARD-5:DUPLICATE_PY_TEST" in e and "t1_f36_03" in e and "t3_39" in e for e in py_errs):
            failures.append(f"Guard 5 (Python) missed T1-F36-03/T3-39 probe-wrapper duplicate: {py_errs}")
        if not any("GUARD-5:DUPLICATE_PY_TEST" in e and "t1_inline_a" in e and "t1_inline_b" in e for e in py_errs):
            failures.append(f"Guard 5 (Python) missed renamed inline duplicate: {py_errs}")
        if not any("GUARD-2:DEAD_VIBRATE_SPY" in e and "t1_f35_vib_dead" in e for e in py_errs):
            failures.append(f"Guard 2 (Python) missed dead VIBRATE_SPY_INIT: {py_errs}")
        if sum(1 for e in py_errs if "GUARD-2:WEAK_SOCD" in e) < 4:
            failures.append(f"Guard 2 (Python) missed weak SOCD variants (expected 4): {py_errs}")
        if sum(1 for e in py_errs if "GUARD-2:SILENT_SW_SKIP" in e) < 2:
            failures.append(f"Guard 2 (Python) missed silent SW skip (suite + probe): {py_errs}")
        if not any("GUARD-2:SW_SELF_REGISTER" in e for e in py_errs):
            failures.append(f"Guard 2 (Python) missed navigator.serviceWorker.register(: {py_errs}")

        # Positive controls: MUST PASS with ZERO false positives!
        f_clean_js = root / "clean.mjs"
        f_clean_js.write_text(
            """
            export function reg(registry) {
              registry.define({ id: 'CLEAN-1', run({ host }) {
                const entry = requireEnterLocalCaveOrDungeon(host, h, 'cave');
                const items = [1, 2, 3];
                const _ignored = 0;
                assert(items.length > 0, 'non-hash array length is allowed');
                if (t.mode === MODE.CAVE) { exitCave(host, h); }
                assert(cur.hpHalf > 0 && cur.hpHalf <= cur.maxHpHalf && cur.maxHpHalf <= 32, 'heart bounds invariant');
                assertEqual(entry.entered, true, 'ok');
              }});
            }
            """,
            encoding="utf-8",
        )
        e_clean_js, _ = audit_js_test_guards(extract_js_tests(f_clean_js))
        if e_clean_js:
            failures.append(f"False positive on clean JS positive control: {e_clean_js}")

        py_clean = root / "py_clean"
        (py_clean / "suites").mkdir(parents=True)
        (py_clean / "lib").mkdir(parents=True)
        (py_clean / "suites" / "clean_suite.py").write_text(
            '''
def register_clean(registry):
    def t1_clean_a(ctx) -> None:
        for profile in MOBILE_PORTRAIT_PROFILES:
            with ctx.matrix.open_session(profile) as s:
                wait_for_ready(s, ctx.root_url)
                probe_canvas_geometry(s)
                s.assert_zero_errors("T1-CLEAN-A")

    def t1_clean_b(ctx) -> None:
        for profile in MOBILE_PORTRAIT_PROFILES:
            with ctx.matrix.open_session(profile, init_scripts=[VIBRATE_SPY_INIT]) as s:
                wait_for_ready(s, ctx.root_url)
                probe_aspect_toggle(s)
                probe_vibrate_guard(s)
                m_h = 0
                if (m_h & 0xC0) != 0:
                    raise AssertionError("strict neutral SOCD")
                s.assert_zero_errors("T1-CLEAN-B")

    def t1_clean_vp_std(ctx) -> None:
        for profile in ALL_MOBILE_PROFILES:
            with ctx.matrix.open_session(profile) as s:
                wait_for_ready(s, ctx.root_url)
                probe_viewport_fit_and_no_overlap(s)
                s.assert_zero_errors("T1-VP-STD")

    def t2_clean_vp_se(ctx) -> None:
        with ctx.matrix.open_session("webkit_iphone_portrait", extra_context_opts={"viewport": {"width": 320, "height": 568}}) as s:
            wait_for_ready(s, ctx.root_url)
            probe_viewport_fit_and_no_overlap(s)
            s.assert_zero_errors("T2-VP-SE")
''',
            encoding="utf-8",
        )
        (py_clean / "lib" / "probes.py").write_text(
            '''
def probe_sw_fail_loud(session):
    """Docstring mentioning navigator.serviceWorker.register() is ignored."""
    res = session.page.evaluate("() => { if (!('serviceWorker' in navigator)) return { supported: false }; return { supported: true }; }")
    if not res.get("supported"):
        raise AssertionError("Service Worker unsupported")
    return res
''',
            encoding="utf-8",
        )
        e_clean_py = audit_python_ast(py_clean)
        if e_clean_py:
            failures.append(f"False positive on clean Python positive control: {e_clean_py}")

    return len(failures) == 0, failures


def validate(tests_dir: Path, node_bin: str, python_bin: str) -> dict:
    project_root = tests_dir.parent
    wasm_list = run_json_list(
        [node_bin, str(tests_dir / "wasm" / "run_wasm_tests.mjs"), "--list", "--json"],
        cwd=project_root,
    )
    web_list = run_json_list(
        [python_bin, "-B", str(tests_dir / "e2e" / "run_e2e_web.py"), "--list", "--json"],
        cwd=project_root,
    )
    merged = wasm_list + web_list
    errors: list[str] = []

    seen_ids: set[str] = set()
    tier_counts: Counter[int] = Counter()
    t1_by_feat: dict[int, int] = defaultdict(int)
    t2_by_feat: dict[int, int] = defaultdict(int)
    t3_features: set[int] = set()
    all_props: set[str] = set()
    layer_counts: Counter[str] = Counter()

    for idx, item in enumerate(merged):
        missing = REQUIRED_FIELDS - set(item.keys())
        if missing:
            errors.append(f"Item #{idx} ({item.get('id')}) missing descriptor keys: {sorted(missing)}")
            continue
        tid = item["id"]
        if tid in seen_ids:
            errors.append(f"Duplicate test ID across layers: {tid}")
        seen_ids.add(tid)

        layer = item["layer"]
        layer_counts[layer] += 1
        tier = item["tier"]
        tier_counts[tier] += 1
        feats = item["features"]
        props = item["properties"]

        if not isinstance(feats, list) or not feats:
            errors.append(f"{tid}: empty features array")
        if not isinstance(props, list) or not props:
            errors.append(f"{tid}: empty properties array")
        else:
            bad_p = set(props) - PROP6
            if bad_p:
                errors.append(f"{tid}: invalid 6-property tags {sorted(bad_p)}")
            all_props.update(props)

        if tier == 1:
            for f in set(feats):
                t1_by_feat[f] += 1
        elif tier == 2:
            for f in set(feats):
                t2_by_feat[f] += 1
        elif tier == 3:
            if len(set(feats)) < 2:
                errors.append(f"{tid}: Tier 3 test must cover >= 2 distinct features, got {feats}")
            t3_features.update(feats)
        elif tier == 4:
            if len(set(feats)) < 3:
                errors.append(f"{tid}: Tier 4 test must cover >= 3 distinct features, got {feats}")

    for feat in range(1, 38):
        if t1_by_feat[feat] < 5:
            errors.append(f"Feature #{feat}: Tier 1 count {t1_by_feat[feat]} < 5 required")
        if t2_by_feat[feat] < 5:
            errors.append(f"Feature #{feat}: Tier 2 count {t2_by_feat[feat]} < 5 required")

    if tier_counts[1] < 185:
        errors.append(f"Tier 1 total {tier_counts[1]} < 185")
    if tier_counts[2] < 185:
        errors.append(f"Tier 2 total {tier_counts[2]} < 185")
    if tier_counts[3] < 37:
        errors.append(f"Tier 3 total {tier_counts[3]} < 37")
    if tier_counts[4] < 19:
        errors.append(f"Tier 4 total {tier_counts[4]} < 19")
    if len(merged) < 426:
        errors.append(f"Grand total {len(merged)} < 426")
    missing_props = PROP6 - all_props
    if missing_props:
        errors.append(f"Not all 6 formal properties covered; missing {sorted(missing_props)}")
    missing_t3_feats = set(range(1, 38)) - t3_features
    if missing_t3_feats:
        errors.append(f"Tier 3 missing feature coverage for: {sorted(missing_t3_feats)}")

    js_errs, top_pairs = audit_js_suites(tests_dir / "wasm")
    errors.extend(js_errs)
    py_errs, max_py_jac = audit_python_ast_detailed(tests_dir / "e2e")
    errors.extend(py_errs)

    return {
        "ok": len(errors) == 0,
        "total": len(merged),
        "by_layer": dict(layer_counts),
        "by_tier": {f"T{k}": tier_counts[k] for k in (1, 2, 3, 4)},
        "features_covered": sum(1 for f in range(1, 38) if t1_by_feat[f] >= 5 and t2_by_feat[f] >= 5),
        "properties_covered": sorted(all_props),
        "max_js_jaccard": round(top_pairs[0][0], 3) if top_pairs else 0.0,
        "max_py_jaccard": round(max_py_jac, 3),
        "top_pairs": [(round(s, 3), a, b) for s, a, b in top_pairs],
        "errors": errors,
    }


def main() -> int:
    parser = argparse.ArgumentParser(description="Validate merged Layer 2 + Layer 3 E2E test registry & 5 Anti-Cheat Guards")
    parser.add_argument("--tests-dir", type=Path, default=Path(__file__).resolve().parents[1])
    parser.add_argument("--node", default=os.environ.get("ZELDA_NODE", "node"))
    parser.add_argument("--python", default=os.environ.get("ZELDA_PYTHON", sys.executable))
    parser.add_argument("--self-check", action="store_true", help="Verify all 5 anti-cheat guards catch planted cheats")
    parser.add_argument("--json", action="store_true")
    args = parser.parse_args()

    if args.self_check:
        ok, errs = run_guards_self_check()
        if args.json:
            print(json.dumps({"ok": ok, "errors": errs}, indent=2))
        elif ok:
            print("PASS validate_registry.py --self-check (all 5 anti-cheat guards caught planted cheats)")
        else:
            for e in errs:
                print(f"FAIL validate_registry.py --self-check — {e}", file=sys.stderr)
        return 0 if ok else 1

    res = validate(args.tests_dir.resolve(), args.node, args.python)
    if args.json:
        print(json.dumps(res, indent=2))
    else:
        print(
            f"[REGISTRY-AUDIT] total={res['total']} layers={res['by_layer']} "
            f"tiers={res['by_tier']} features={res['features_covered']}/37 "
            f"props={len(res['properties_covered'])}/6 maxJsJaccard={res['max_js_jaccard']} maxPyJaccard={res['max_py_jaccard']}"
        )
        if res["ok"]:
            print("PASS registry-audit (all thresholds, 6-property tags, isolation & 5 anti-cheat guards passed)")
        else:
            for err in res["errors"]:
                print(f"FAIL registry-audit — {err}", file=sys.stderr)
    return 0 if res["ok"] else 1


if __name__ == "__main__":
    sys.exit(main())
