#!/usr/bin/env python3
"""Layer 3 Real Dual-Mobile (iPhone WebKit + Android Pixel 7 Chromium) & Desktop E2E CLI Runner.

Strictly serves ONLY the real `<project-root>/web/` directory — NEVER substitutes any mock!
Fails loudly (exit 2) if `web/index.html` or `web/zelda.wasm` is absent or invalid.
"""

from __future__ import annotations

import argparse
import json
import re
import sys
from dataclasses import dataclass
from pathlib import Path

PROJECT_DEFAULT = Path(__file__).resolve().parents[2]
if str(PROJECT_DEFAULT) not in sys.path:
    sys.path.insert(0, str(PROJECT_DEFAULT))

from tests.e2e.lib.browser_harness import BrowserMatrix
from tests.e2e.lib.server import StaticWebServer, validate_web_dir
from tests.e2e.suites import WebTestRegistry
from tests.e2e.suites.f34_canvas_loop import register_f34
from tests.e2e.suites.f35_input_controls import register_f35
from tests.e2e.suites.f36_ios_audio import register_f36
from tests.e2e.suites.f37_persistence_pwa import register_f37
from tests.e2e.suites.tier3_web_combos import register_tier3_web
from tests.e2e.suites.tier4_mobile_journeys import register_tier4_web


def build_web_registry() -> WebTestRegistry:
    reg = WebTestRegistry()
    register_f34(reg)
    register_f35(reg)
    register_f36(reg)
    register_f37(reg)
    register_tier3_web(reg)
    register_tier4_web(reg)
    return reg


@dataclass
class RunContext:
    project_root: Path
    web_dir: Path
    root_url: str
    root_server: StaticWebServer
    matrix: BrowserMatrix
    artifacts_dir: Path | None


class FailLoudArgumentParser(argparse.ArgumentParser):
    def error(self, message: str) -> None:
        print(f"[FAIL-LOUD] {message}", file=sys.stderr)
        self.print_usage(sys.stderr)
        raise SystemExit(2)


def _parse_feature_id(raw: str) -> int:
    if not re.fullmatch(r"[0-9]+", raw):
        raise argparse.ArgumentTypeError(
            f"Invalid --feature value: {raw!r} (expected integer 1..37)"
        )
    val = int(raw, 10)
    if val < 1 or val > 37:
        raise argparse.ArgumentTypeError(
            f"Invalid --feature value: {raw!r} (expected integer 1..37)"
        )
    return val


def _parse_non_empty(flag_name: str):
    def _validator(raw: str) -> str:
        if raw == "" or raw.startswith("--"):
            raise argparse.ArgumentTypeError(f"Missing value for {flag_name}")
        return raw
    return _validator


def _parse_non_empty_path(flag_name: str):
    def _validator(raw: str) -> Path:
        if raw == "" or raw.startswith("--"):
            raise argparse.ArgumentTypeError(f"Missing value for {flag_name}")
        return Path(raw)
    return _validator


def parse_args(argv: list[str]) -> argparse.Namespace:
    parser = FailLoudArgumentParser(
        description="Blood Legend of Zelda Layer 3 Playwright E2E Runner"
    )
    parser.add_argument("--tier", default="all", choices=["1", "2", "3", "4", "all"])
    parser.add_argument("--feature", type=_parse_feature_id, default=None)
    parser.add_argument("--filter", dest="pattern", type=_parse_non_empty("--filter"), default=None)
    parser.add_argument("--list", action="store_true")
    parser.add_argument("--json", action="store_true")
    parser.add_argument(
        "--project-root",
        type=_parse_non_empty_path("--project-root"),
        default=PROJECT_DEFAULT,
    )
    parser.add_argument(
        "--artifacts-dir",
        type=_parse_non_empty_path("--artifacts-dir"),
        default=None,
    )
    return parser.parse_args(argv)


def main(argv: list[str] | None = None) -> int:
    args = parse_args(sys.argv[1:] if argv is None else argv)
    reg = build_web_registry()
    selected = reg.filter(tier=args.tier, feature=args.feature, pattern=args.pattern)

    if args.list:
        descriptors = reg.to_descriptors(selected)
        if args.json:
            print(json.dumps(descriptors, indent=2))
        else:
            for d in descriptors:
                print(f"{d['id']}\tT{d['tier']}\t{d['area']}\tF{d['features']}\t{d['title']}")
        return 0

    if not selected:
        print("[FAIL-LOUD] Zero Web E2E tests matched filter criteria (refusing silent pass)", file=sys.stderr)
        return 2

    project_root = args.project_root.resolve()
    web_dir = project_root / "web"
    try:
        validate_web_dir(web_dir, require_wasm=True)
    except Exception as exc:
        print(str(exc), file=sys.stderr)
        return 2

    artifacts_dir = args.artifacts_dir.resolve() if args.artifacts_dir else None
    if artifacts_dir is not None:
        artifacts_dir.mkdir(parents=True, exist_ok=True)

    with StaticWebServer(web_dir, mount_prefix="", require_wasm=True) as srv, BrowserMatrix() as matrix:
        ctx = RunContext(
            project_root=project_root,
            web_dir=web_dir,
            root_url=srv.base_url,
            root_server=srv,
            matrix=matrix,
            artifacts_dir=artifacts_dir,
        )
        summary = reg.run_all(selected, ctx, json_mode=args.json)

    if args.json:
        print(json.dumps(summary, indent=2))
    else:
        print(
            f"[WEB SUMMARY] executed={summary['executed']} passed={summary['passed']} "
            f"failed={summary['failed']} skipped={summary['skipped']} durationMs={summary['durationMs']}",
            flush=True,
        )

    ok = summary["executed"] > 0 and summary["failed"] == 0 and summary["skipped"] == 0
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
