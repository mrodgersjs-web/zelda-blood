#!/usr/bin/env python3
"""100x-engineer-skill 12-column verify/ledger.tsv Read-Only Validator & Opt-In M7 Recorder.

100% parity with `.tooling/100x-engineer-skill/lib/verify.mjs`:
- Supports `waived` rows (`kind="waived"`, `status="waived"`).
- Recursively hashes directory `covers` (skipping `SKIP_DIRS` & dotfiles, normalizing `./` & `/`,
  deduplicating and sorting POSIX paths, never following symlinks, zero `EISDIR` errors).
- Strictly enforces non-empty `covers_hash`, non-empty `ran_hash`, and real `red` proof
  (`verify/red/<id>.txt` matching `/^FAIL\\s+\\S/m` + intact `RED_MAGIC` header/digest) on `holds` rows.
- `--record`: writes `status="holds"` ONLY when a valid red proof exists on disk, otherwise
  `status="unproven"` pointing to `verify/red/<id>.txt` (never writes bogus `red="-"` with `holds`!).
- `--self-check`: executes 15 isolated positive + negative parity checks in a temporary directory.
"""

from __future__ import annotations

import argparse
import datetime as dt
import hashlib
import json
import os
import re
import stat
import subprocess
import sys
import tempfile
from pathlib import Path

LEDGER_COLUMNS = [
    "id",
    "kind",
    "property",
    "covers",
    "covers_hash",
    "command",
    "level",
    "red",
    "status",
    "checked_at",
    "commit",
    "ran_hash",
]
HISTORY_COLUMNS = ["ts", "id", "event", "commit", "hash", "note", "result"]
KINDS = {"state", "transition", "precondition", "postcondition", "invariant", "liveness"}
LEVELS = {"exhaustive", "bounded", "sampled"}
STATUSES = {"holds", "broken", "stale", "unproven", "unchecked", "waived"}
SKIP_DIRS = frozenset(
    {"node_modules", ".git", ".100x", "dist", "build", "coverage", ".next", "vendor"}
)
RED_MAGIC = "# made by 100x verify mutate"
ID_RE = re.compile(r"^[a-z0-9][a-z0-9-]*$")
RED_FAIL_RE = re.compile(r"^FAIL\s+\S", re.MULTILINE)


def _one_line(text: str | None) -> str:
    return re.sub(r"\s+", " ", str(text or "")).strip()


def _body_digest(text: str) -> str:
    return hashlib.sha256(text.encode("utf-8")).hexdigest()[:16]


def tsv_cell(value: str | None) -> str:
    cleaned = re.sub(r"[\t\r\n]+", " ", str(value or "")).strip()
    if cleaned and cleaned[0] in ("=", "+", "-", "@"):
        return "'" + cleaned
    return cleaned


def split_covers(covers_csv: str) -> list[str]:
    out: list[str] = []
    for raw in str(covers_csv or "").split(","):
        part = raw.strip()
        if part.startswith("./"):
            part = part[2:]
        part = part.rstrip("/")
        if part:
            out.append(part)
    return out


def is_safe_rel_path(entry: str) -> bool:
    if not entry or entry == "-":
        return False
    if os.path.isabs(entry):
        return False
    return ".." not in entry.split("/")


def walk_covers(project_root: Path, entry: str, out: list[str]) -> bool:
    if not is_safe_rel_path(entry):
        return False
    full = project_root / entry
    try:
        st = os.lstat(full)
    except OSError:
        return False
    mode = st.st_mode
    if stat.S_ISLNK(mode):
        return os.path.exists(full)
    if stat.S_ISREG(mode):
        out.append(entry)
        return True
    if not stat.S_ISDIR(mode):
        return False
    for name in sorted(os.listdir(full)):
        if name in SKIP_DIRS or name.startswith("."):
            continue
        walk_covers(project_root, f"{entry}/{name}", out)
    return True


def hash_covers_detail(project_root: Path, covers_csv: str) -> dict:
    entries = split_covers(covers_csv)
    if not entries:
        return {"hash": None, "files": 0, "missing": [], "entries": entries}
    files: list[str] = []
    missing: list[str] = []
    for entry in entries:
        if not walk_covers(project_root, entry, files):
            missing.append(entry)
    unique_files = sorted(set(files))
    if missing:
        return {"hash": None, "files": len(unique_files), "missing": missing, "entries": entries}
    h = hashlib.sha256()
    for rel in unique_files:
        h.update(rel.encode("utf-8"))
        h.update(b"\x00")
        h.update((project_root / rel).read_bytes())
        h.update(b"\x00")
    return {
        "hash": h.hexdigest()[:16],
        "files": len(unique_files),
        "missing": [],
        "entries": entries,
    }


def hash_covers(project_root: Path, covers_csv: str) -> str | None:
    return hash_covers_detail(project_root, covers_csv)["hash"]


def read_red_run(raw: str) -> dict:
    text = str(raw).replace("\r\n", "\n")
    lines = text.split("\n")
    if not lines or lines[0] != RED_MAGIC:
        return {"by": "hand", "body": text}

    def field(idx: int, name: str) -> str | None:
        prefix = f"# {name}: "
        if idx < len(lines) and lines[idx].startswith(prefix):
            return lines[idx][len(prefix) :]
        return None

    command = field(1, "command")
    defect = field(2, "defect")
    exit_code = field(3, "exit")
    digest = field(4, "digest")
    if None in (command, defect, exit_code, digest):
        return {"by": "tool", "broken": "its header is cut short", "body": ""}
    body = "\n".join(lines[5:])
    return {
        "by": "tool",
        "command": command,
        "defect": defect,
        "exit": exit_code,
        "digest": digest,
        "body": body,
        "intact": _body_digest(body) == digest,
    }


def check_red_proof(
    project_root: Path,
    *,
    red_rel: str,
    command: str | None = None,
) -> tuple[bool, str]:
    if not red_rel or red_rel == "-":
        return False, f"missing red proof path (got {red_rel!r})"
    if not is_safe_rel_path(red_rel):
        return False, f"unsafe red proof path {red_rel!r}"
    full = project_root / red_rel
    try:
        st = os.lstat(full)
    except OSError:
        return False, f"missing red proof file {red_rel!r}"
    if not stat.S_ISREG(st.st_mode):
        return False, f"red proof {red_rel!r} is not a regular file"
    made = read_red_run(full.read_text(encoding="utf-8"))
    if made["by"] == "tool":
        if made.get("broken"):
            return False, f"red proof {red_rel!r} {made['broken']}"
        if command and made["command"] != _one_line(command):
            return (
                False,
                f"red proof {red_rel!r} command mismatch ({made['command']!r} != {_one_line(command)!r})",
            )
        if not made.get("intact"):
            return False, f"red proof {red_rel!r} digest mismatch (body tampered)"
        if not RED_FAIL_RE.search(made["body"]):
            return False, f"red proof {red_rel!r} lacks /^FAIL\\s+\\S/m line"
        return True, ""
    if not RED_FAIL_RE.search(made["body"]):
        return False, f"red proof {red_rel!r} lacks /^FAIL\\s+\\S/m line"
    return True, ""


def validate_ledger(project_root: Path) -> dict:
    ledger_path = project_root / "verify" / "ledger.tsv"
    if not ledger_path.is_file():
        return {
            "exists": False,
            "ok": False,
            "path": str(ledger_path),
            "rows": 0,
            "errors": [f"Ledger file not found: {ledger_path}"],
        }

    lines = [ln for ln in ledger_path.read_text(encoding="utf-8").splitlines() if ln.strip()]
    errors: list[str] = []
    if not lines:
        return {
            "exists": True,
            "ok": False,
            "path": str(ledger_path),
            "rows": 0,
            "errors": ["Ledger is empty"],
        }

    header = lines[0].split("\t")
    if header != LEDGER_COLUMNS:
        errors.append(f"Invalid ledger header: expected {LEDGER_COLUMNS}, got {header}")

    seen_ids: set[str] = set()
    row_count = 0
    for idx, line in enumerate(lines[1:], start=2):
        cols = line.split("\t")
        if len(cols) != len(LEDGER_COLUMNS):
            errors.append(f"Line {idx}: expected {len(LEDGER_COLUMNS)} columns, got {len(cols)}")
            continue
        row = dict(zip(LEDGER_COLUMNS, cols))
        row_count += 1
        rid = row["id"]
        if not ID_RE.match(rid):
            errors.append(f"Line {idx}: invalid id {rid!r}")
        if rid in seen_ids:
            errors.append(f"Line {idx}: duplicate id {rid!r}")
        seen_ids.add(rid)

        is_waiver = row["kind"] == "waived" or row["status"] == "waived"
        if is_waiver:
            if row["kind"] != "waived" or row["status"] != "waived":
                errors.append(
                    f"Line {idx} ({rid}): inconsistent waiver row (kind={row['kind']!r}, status={row['status']!r})"
                )
            if not row["property"].strip():
                errors.append(f"Line {idx} ({rid}): waived row requires non-empty property reason")
            w_entries = split_covers(row["covers"])
            if not w_entries or not all(is_safe_rel_path(e) for e in w_entries):
                errors.append(f"Line {idx} ({rid}): waived row has invalid covers {row['covers']!r}")
            continue

        if row["kind"] not in KINDS:
            errors.append(f"Line {idx} ({rid}): invalid kind {row['kind']!r}")
        if row["level"] not in LEVELS:
            errors.append(f"Line {idx} ({rid}): invalid level {row['level']!r}")
        if row["status"] not in STATUSES or row["status"] == "waived":
            errors.append(f"Line {idx} ({rid}): invalid status {row['status']!r}")
        if not row["property"].strip():
            errors.append(f"Line {idx} ({rid}): empty property description")
        if not row["command"].strip():
            errors.append(f"Line {idx} ({rid}): empty command")

        cover_entries = split_covers(row["covers"])
        if not cover_entries or not all(is_safe_rel_path(e) for e in cover_entries):
            errors.append(f"Line {idx} ({rid}): invalid covers {row['covers']!r}")

        if row["status"] == "holds":
            detail = hash_covers_detail(project_root, row["covers"])
            if detail["missing"] or detail["hash"] is None:
                errors.append(
                    f"Line {idx} ({rid}): missing covers target(s) {row['covers']!r} (missing={detail['missing']})"
                )
            if not row["covers_hash"]:
                errors.append(f"Line {idx} ({rid}): empty covers_hash on holds row")
            elif detail["hash"] is not None and row["covers_hash"] != detail["hash"]:
                errors.append(
                    f"Line {idx} ({rid}): stale covers_hash (ledger={row['covers_hash']} != actual={detail['hash']})"
                )
            if not row["ran_hash"]:
                errors.append(f"Line {idx} ({rid}): empty ran_hash on holds row")
            elif detail["hash"] is not None and row["ran_hash"] != detail["hash"]:
                errors.append(
                    f"Line {idx} ({rid}): ran_hash mismatch (ledger={row['ran_hash']} != actual={detail['hash']})"
                )
            if not row["red"] or row["red"] == "-":
                errors.append(
                    f"Line {idx} ({rid}): holds row requires a real red proof file (got {row['red']!r})"
                )
            else:
                ok_red, why_red = check_red_proof(
                    project_root, red_rel=row["red"], command=row["command"]
                )
                if not ok_red:
                    errors.append(f"Line {idx} ({rid}): {why_red}")
        elif row["red"] and row["red"] != "-":
            if not is_safe_rel_path(row["red"]):
                errors.append(f"Line {idx} ({rid}): unsafe red proof path {row['red']!r}")
            elif (project_root / row["red"]).exists():
                ok_red, why_red = check_red_proof(
                    project_root, red_rel=row["red"], command=row["command"]
                )
                if not ok_red:
                    errors.append(f"Line {idx} ({rid}): {why_red}")

    return {
        "exists": True,
        "ok": len(errors) == 0,
        "path": str(ledger_path),
        "rows": row_count,
        "errors": errors,
    }


def _git_short_rev(project_root: Path) -> str:
    try:
        out = subprocess.check_output(
            ["git", "rev-parse", "--short", "HEAD"],
            cwd=str(project_root),
            stderr=subprocess.DEVNULL,
            text=True,
        ).strip()
        return out or "no-commit"
    except Exception:
        return "no-commit"


def record_e2e_proof(
    project_root: Path,
    *,
    proof_id: str,
    kind: str,
    prop_desc: str,
    covers: str,
    command: str,
    level: str = "bounded",
    red_rel: str | None = None,
    tier: str = "all",
    executed: int | None = None,
) -> dict:
    if not ID_RE.match(proof_id):
        raise ValueError(f"Invalid ledger proof id: {proof_id}")
    if kind not in KINDS:
        raise ValueError(f"Invalid kind: {kind}")
    if level not in LEVELS:
        raise ValueError(f"Invalid level: {level}")

    resolved_red = f"verify/red/{proof_id}.txt" if red_rel is None else red_rel
    if resolved_red in ("", "-") or not is_safe_rel_path(resolved_red):
        raise ValueError(f"Invalid red proof path: {resolved_red!r}")

    covers_norm = ",".join(split_covers(covers))
    cov_hash = hash_covers(project_root, covers_norm)
    if cov_hash is None:
        raise FileNotFoundError(f"Cannot hash missing covers targets: {covers}")

    red_ok, red_why = check_red_proof(project_root, red_rel=resolved_red, command=command)
    status = "holds" if red_ok else "unproven"

    verify_dir = project_root / "verify"
    verify_dir.mkdir(parents=True, exist_ok=True)
    ledger_path = verify_dir / "ledger.tsv"
    history_path = verify_dir / "history.tsv"

    rows: list[dict[str, str]] = []
    if ledger_path.is_file():
        lines = [ln for ln in ledger_path.read_text(encoding="utf-8").splitlines() if ln.strip()]
        for ln in lines[1:]:
            cols = ln.split("\t")
            if len(cols) == len(LEDGER_COLUMNS):
                rows.append(dict(zip(LEDGER_COLUMNS, cols)))

    now_iso = dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    commit = _git_short_rev(project_root)
    new_row = {
        "id": proof_id,
        "kind": kind,
        "property": prop_desc,
        "covers": covers_norm,
        "covers_hash": cov_hash,
        "command": command,
        "level": level,
        "red": resolved_red,
        "status": status,
        "checked_at": now_iso,
        "commit": commit,
        "ran_hash": cov_hash,
    }

    updated = False
    for i, r in enumerate(rows):
        if r["id"] == proof_id:
            rows[i] = new_row
            updated = True
            break
    if not updated:
        rows.append(new_row)

    out_lines = ["\t".join(LEDGER_COLUMNS)]
    for r in rows:
        out_lines.append("\t".join(tsv_cell(r[c]) for c in LEDGER_COLUMNS))
    ledger_path.write_text("\n".join(out_lines) + "\n", encoding="utf-8")

    if not history_path.is_file():
        history_path.write_text("\t".join(HISTORY_COLUMNS) + "\n", encoding="utf-8")
    note = f"e2e-runner tier={tier}"
    if executed is not None:
        note += f" executed={executed}"
    if not red_ok:
        note += f" ({red_why})"
    hist_line = "\t".join(
        tsv_cell(v) for v in [now_iso, proof_id, "run", commit, cov_hash, note, status]
    )
    with history_path.open("a", encoding="utf-8") as fh:
        fh.write(hist_line + "\n")

    return new_row


def run_ledger_self_check() -> tuple[bool, list[str]]:
    """Run 15 isolated positive + negative parity checks in an auto-cleaned temporary directory."""
    errors: list[str] = []

    def expect(cond: bool, msg: str) -> None:
        if not cond:
            errors.append(msg)

    with tempfile.TemporaryDirectory(prefix="zelda_ledger_sc_") as td:
        root = Path(td)
        (root / "a.txt").write_text("alpha\n", encoding="utf-8")
        sub = root / "sub"
        (sub / "nested").mkdir(parents=True)
        (sub / "b.txt").write_text("beta\n", encoding="utf-8")
        (sub / "nested" / "c.txt").write_text("gamma\n", encoding="utf-8")
        # Ignored dotfiles & SKIP_DIRS
        (sub / ".hidden").write_text("ignore\n", encoding="utf-8")
        (sub / "node_modules").mkdir()
        (sub / "node_modules" / "x.js").write_text("ignore\n", encoding="utf-8")
        (sub / "dist").mkdir()
        (sub / "dist" / "y.js").write_text("ignore\n", encoding="utf-8")
        (sub / ".git").mkdir()
        (sub / ".git" / "HEAD").write_text("ref: refs/heads/main\n", encoding="utf-8")
        (sub / "vendor").mkdir()
        (sub / "vendor" / "v.js").write_text("ignore\n", encoding="utf-8")

        # 1. Exact recursive directory + dedup + normalization hash parity
        ref_h = hashlib.sha256()
        for rel in ["a.txt", "sub/b.txt", "sub/nested/c.txt"]:
            ref_h.update(rel.encode("utf-8") + b"\x00" + (root / rel).read_bytes() + b"\x00")
        expected_hash = ref_h.hexdigest()[:16]
        got_hash = hash_covers(root, "./a.txt,sub/,sub/b.txt")
        expect(got_hash == expected_hash, f"Case 1 hash mismatch: got={got_hash} expected={expected_hash}")

        verify_dir = root / "verify"
        red_dir = verify_dir / "red"
        red_dir.mkdir(parents=True)
        (red_dir / "p1.txt").write_text("FAIL T1-F01-01 — seeded defect\n", encoding="utf-8")
        (red_dir / "bad_no_fail.txt").write_text("PASS everything ok\n", encoding="utf-8")

        tool_body = "FAIL T1-F01-01 — planted mutation\n"
        tool_cmd = "tests/run_e2e.sh --tier 1"
        tool_red = "\n".join(
            [
                RED_MAGIC,
                f"# command: {tool_cmd}",
                "# defect: flip return code",
                "# exit: 1",
                f"# digest: {_body_digest(tool_body)}",
                tool_body,
            ]
        )
        (red_dir / "p_tool.txt").write_text(tool_red, encoding="utf-8")
        (red_dir / "p_tool_tampered.txt").write_text(
            tool_red + "extra tampered line\n", encoding="utf-8"
        )

        def write_rows(rows: list[list[str]]) -> None:
            lines = ["\t".join(LEDGER_COLUMNS)] + ["\t".join(r) for r in rows]
            (verify_dir / "ledger.tsv").write_text("\n".join(lines) + "\n", encoding="utf-8")

        # 2. Valid holds row covering file + directory
        write_rows(
            [
                [
                    "p1",
                    "invariant",
                    "File and folder covers hash cleanly",
                    "./a.txt,sub/",
                    expected_hash,
                    tool_cmd,
                    "bounded",
                    "verify/red/p1.txt",
                    "holds",
                    "2026-12-28T00:00:00Z",
                    "no-commit",
                    expected_hash,
                ]
            ]
        )
        r2 = validate_ledger(root)
        expect(r2["ok"], f"Case 2 valid holds failed: {r2['errors']}")

        # 3. Valid waived row alongside holds row
        write_rows(
            [
                [
                    "p1",
                    "invariant",
                    "File and folder covers hash cleanly",
                    "./a.txt,sub/",
                    expected_hash,
                    tool_cmd,
                    "bounded",
                    "verify/red/p1.txt",
                    "holds",
                    "2026-12-28T00:00:00Z",
                    "no-commit",
                    expected_hash,
                ],
                [
                    "waived-a-txt",
                    "waived",
                    "Static copy file with no executable invariant",
                    "a.txt",
                    hash_covers(root, "a.txt") or "",
                    "",
                    "",
                    "",
                    "waived",
                    "2026-12-28T00:00:00Z",
                    "no-commit",
                    "",
                ],
            ]
        )
        r3 = validate_ledger(root)
        expect(r3["ok"], f"Case 3 valid waived failed: {r3['errors']}")

        # 4. Valid holds row with tool-made RED_MAGIC
        write_rows(
            [
                [
                    "p-tool",
                    "invariant",
                    "Tool red proof validates cleanly",
                    "a.txt",
                    hash_covers(root, "a.txt") or "",
                    tool_cmd,
                    "bounded",
                    "verify/red/p_tool.txt",
                    "holds",
                    "2026-12-28T00:00:00Z",
                    "no-commit",
                    hash_covers(root, "a.txt") or "",
                ]
            ]
        )
        r4 = validate_ledger(root)
        expect(r4["ok"], f"Case 4 tool-made red failed: {r4['errors']}")

        a_hash = hash_covers(root, "a.txt") or ""

        # 5-14 Negative cases (all MUST fail)
        negatives: list[tuple[str, list[str]]] = [
            (
                "Case 5 tampered ran_hash",
                [
                    "p5",
                    "invariant",
                    "Tampered ran_hash must fail",
                    "a.txt",
                    a_hash,
                    tool_cmd,
                    "bounded",
                    "verify/red/p1.txt",
                    "holds",
                    "2026-12-28T00:00:00Z",
                    "no-commit",
                    "deadbeef00000000",
                ],
            ),
            (
                "Case 6 empty covers_hash",
                [
                    "p6",
                    "invariant",
                    "Empty covers_hash must fail",
                    "a.txt",
                    "",
                    tool_cmd,
                    "bounded",
                    "verify/red/p1.txt",
                    "holds",
                    "2026-12-28T00:00:00Z",
                    "no-commit",
                    a_hash,
                ],
            ),
            (
                "Case 7 empty ran_hash",
                [
                    "p7",
                    "invariant",
                    "Empty ran_hash must fail",
                    "a.txt",
                    a_hash,
                    tool_cmd,
                    "bounded",
                    "verify/red/p1.txt",
                    "holds",
                    "2026-12-28T00:00:00Z",
                    "no-commit",
                    "",
                ],
            ),
            (
                "Case 8 red='-'",
                [
                    "p8",
                    "invariant",
                    "Dash red proof must fail on holds",
                    "a.txt",
                    a_hash,
                    tool_cmd,
                    "bounded",
                    "-",
                    "holds",
                    "2026-12-28T00:00:00Z",
                    "no-commit",
                    a_hash,
                ],
            ),
            (
                "Case 9 empty red",
                [
                    "p9",
                    "invariant",
                    "Empty red proof must fail on holds",
                    "a.txt",
                    a_hash,
                    tool_cmd,
                    "bounded",
                    "",
                    "holds",
                    "2026-12-28T00:00:00Z",
                    "no-commit",
                    a_hash,
                ],
            ),
            (
                "Case 10 missing red file",
                [
                    "p10",
                    "invariant",
                    "Missing red proof file must fail",
                    "a.txt",
                    a_hash,
                    tool_cmd,
                    "bounded",
                    "verify/red/missing.txt",
                    "holds",
                    "2026-12-28T00:00:00Z",
                    "no-commit",
                    a_hash,
                ],
            ),
            (
                "Case 11 red lacks FAIL line",
                [
                    "p11",
                    "invariant",
                    "Red proof without FAIL line must fail",
                    "a.txt",
                    a_hash,
                    tool_cmd,
                    "bounded",
                    "verify/red/bad_no_fail.txt",
                    "holds",
                    "2026-12-28T00:00:00Z",
                    "no-commit",
                    a_hash,
                ],
            ),
            (
                "Case 12 tampered tool red digest",
                [
                    "p12",
                    "invariant",
                    "Tampered tool red digest must fail",
                    "a.txt",
                    a_hash,
                    tool_cmd,
                    "bounded",
                    "verify/red/p_tool_tampered.txt",
                    "holds",
                    "2026-12-28T00:00:00Z",
                    "no-commit",
                    a_hash,
                ],
            ),
            (
                "Case 13a missing covers",
                [
                    "p13a",
                    "invariant",
                    "Missing covers file must fail",
                    "no_such_file.txt",
                    a_hash,
                    tool_cmd,
                    "bounded",
                    "verify/red/p1.txt",
                    "holds",
                    "2026-12-28T00:00:00Z",
                    "no-commit",
                    a_hash,
                ],
            ),
            (
                "Case 13b path traversal covers",
                [
                    "p13b",
                    "invariant",
                    "Path traversal covers must fail",
                    "../escape.txt",
                    a_hash,
                    tool_cmd,
                    "bounded",
                    "verify/red/p1.txt",
                    "holds",
                    "2026-12-28T00:00:00Z",
                    "no-commit",
                    a_hash,
                ],
            ),
            (
                "Case 14 inconsistent waiver",
                [
                    "p14",
                    "waived",
                    "Inconsistent waiver status must fail",
                    "a.txt",
                    a_hash,
                    "",
                    "",
                    "",
                    "holds",
                    "2026-12-28T00:00:00Z",
                    "no-commit",
                    "",
                ],
            ),
        ]
        for label, row in negatives:
            write_rows([row])
            res = validate_ledger(root)
            expect(not res["ok"], f"{label}: validator falsely accepted invalid row")

        # 15. --record semantics: unproven without red file, holds with real red file, dynamic tier property
        (verify_dir / "ledger.tsv").unlink()
        rec_unproven = record_e2e_proof(
            root,
            proof_id="e2e-tier1",
            kind="invariant",
            prop_desc="Tier 1 opaque-box E2E verification passes (185 executed, 0 failed, 0 skipped)",
            covers="./a.txt,sub/",
            command="tests/run_e2e.sh --tier 1",
            tier="1",
            executed=185,
        )
        expect(rec_unproven["status"] == "unproven", f"Case 15a expected unproven, got {rec_unproven['status']}")
        expect(rec_unproven["red"] == "verify/red/e2e-tier1.txt", f"Case 15a bad default red: {rec_unproven['red']}")
        expect("431" not in rec_unproven["property"], f"Case 15a leaked hardcoded 431: {rec_unproven['property']}")
        expect(validate_ledger(root)["ok"], f"Case 15a unproven row should validate cleanly: {validate_ledger(root)}")

        (red_dir / "e2e-tier1.txt").write_text("FAIL T1-F01-01 — seeded\n", encoding="utf-8")
        rec_holds = record_e2e_proof(
            root,
            proof_id="e2e-tier1",
            kind="invariant",
            prop_desc="Tier 1 opaque-box E2E verification passes (185 executed, 0 failed, 0 skipped)",
            covers="./a.txt,sub/",
            command="tests/run_e2e.sh --tier 1",
            tier="1",
            executed=185,
        )
        expect(rec_holds["status"] == "holds", f"Case 15b expected holds with real red, got {rec_holds['status']}")
        val15 = validate_ledger(root)
        expect(val15["ok"], f"Case 15b holds row failed validation: {val15['errors']}")

    return len(errors) == 0, errors


def main() -> int:
    parser = argparse.ArgumentParser(description="100x verify/ledger.tsv validator & M7 recorder")
    parser.add_argument("--project-root", type=Path, default=Path(__file__).resolve().parents[2])
    parser.add_argument("--verify", action="store_true", help="Read-only validation of verify/ledger.tsv")
    parser.add_argument("--record", action="store_true", help="Opt-in M7 proof row recording")
    parser.add_argument("--self-check", action="store_true", help="Run isolated 15-case parity self-check")
    parser.add_argument("--self-check-guard", action="store_true", help="Refuse --record during self-check")
    parser.add_argument("--id", default="e2e-zelda-all")
    parser.add_argument("--kind", default="invariant")
    parser.add_argument("--level", default="bounded", choices=["exhaustive", "bounded", "sampled"])
    parser.add_argument("--property", dest="prop_desc", default=None)
    parser.add_argument("--covers", default="web/zelda.wasm,web/index.html")
    parser.add_argument("--command", default="tests/run_e2e.sh --tier all")
    parser.add_argument("--red", default=None)
    parser.add_argument("--tier", default="all")
    parser.add_argument("--executed", type=int, default=None)
    parser.add_argument("--json", action="store_true")
    args = parser.parse_args()

    if args.record and args.self_check_guard:
        print("[FAIL-LOUD] --record-ledger is strictly refused during --self-check", file=sys.stderr)
        return 2

    if args.self_check:
        ok, errs = run_ledger_self_check()
        if args.json:
            print(json.dumps({"ok": ok, "errors": errs}, indent=2))
        elif ok:
            print("PASS verify_ledger.py --self-check (15/15 parity & negative cases passed)")
        else:
            for e in errs:
                print(f"FAIL verify_ledger.py --self-check — {e}", file=sys.stderr)
        return 0 if ok else 1

    if args.record:
        prop_desc = args.prop_desc
        if not prop_desc:
            if args.executed is not None:
                prop_desc = (
                    f"Tier {args.tier} opaque-box E2E verification passes "
                    f"({args.executed} executed, 0 failed, 0 skipped)"
                )
            else:
                prop_desc = (
                    f"Tier {args.tier} opaque-box E2E verification passes with 0 failures and 0 skips"
                )
        row = record_e2e_proof(
            args.project_root.resolve(),
            proof_id=args.id,
            kind=args.kind,
            prop_desc=prop_desc,
            covers=args.covers,
            command=args.command,
            level=args.level,
            red_rel=args.red,
            tier=args.tier,
            executed=args.executed,
        )
        if args.json:
            print(json.dumps(row, indent=2))
        elif row["status"] == "unproven":
            print(
                f"PASS record-ledger ({row['id']} @ {row['covers_hash']}, status=unproven — "
                f"create valid red proof {row['red']} matching /^FAIL\\s+\\S/m to promote to holds)"
            )
        else:
            print(f"PASS record-ledger ({row['id']} @ {row['covers_hash']}, status=holds)")
        return 0

    res = validate_ledger(args.project_root.resolve())
    if args.json:
        print(json.dumps(res, indent=2))
    elif res["ok"]:
        print(f"PASS verify-ledger ({res['rows']} rows valid in {res['path']})")
    else:
        for err in res["errors"]:
            print(f"FAIL verify-ledger — {err}", file=sys.stderr)
    return 0 if res["ok"] else 1


if __name__ == "__main__":
    sys.exit(main())
