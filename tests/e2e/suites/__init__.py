"""Layer 3 Canonical Web Test Registry enforcing shared --list --json descriptor schema."""

from __future__ import annotations

import time
from dataclasses import dataclass
from typing import Any, Callable

PROP6_SET = frozenset({"state", "transition", "precondition", "postcondition", "invariant", "liveness"})


@dataclass
class WebTestCase:
    id: str
    tier: int
    features: list[int]
    area: str
    properties: list[str]
    profile: str
    title: str
    run: Callable[[Any], None]
    layer: str = "web"

    def to_descriptor(self) -> dict[str, Any]:
        return {
            "id": self.id,
            "layer": self.layer,
            "tier": self.tier,
            "features": list(self.features),
            "area": self.area,
            "properties": list(self.properties),
            "profile": self.profile,
            "title": self.title,
        }


class WebTestRegistry:
    def __init__(self) -> None:
        self._tests: list[WebTestCase] = []
        self._ids: set[str] = set()

    def define(
        self,
        *,
        id: str,
        tier: int,
        features: list[int],
        area: str,
        properties: list[str],
        profile: str = "WEB-E2E",
        title: str,
        run: Callable[[Any], None],
    ) -> None:
        if id in self._ids:
            raise ValueError(f"Duplicate web test ID: {id}")
        if tier not in (1, 2, 3, 4):
            raise ValueError(f"Invalid tier {tier} for {id}")
        if not features or any(not isinstance(f, int) or f < 1 or f > 37 for f in features):
            raise ValueError(f"Invalid features {features} for {id}")
        if not properties or any(p not in PROP6_SET for p in properties):
            raise ValueError(f"Invalid 6-property tags {properties} for {id}")
        if not callable(run):
            raise ValueError(f"Test {id} missing callable run(ctx)")

        self._ids.add(id)
        self._tests.append(
            WebTestCase(
                id=id,
                tier=tier,
                features=list(features),
                area=area,
                properties=list(properties),
                profile=profile,
                title=title,
                run=run,
            )
        )

    def filter(
        self,
        *,
        tier: str | int | None = "all",
        feature: int | None = None,
        pattern: str | None = None,
    ) -> list[WebTestCase]:
        out: list[WebTestCase] = []
        for t in self._tests:
            if tier not in (None, "all") and t.tier != int(tier):
                continue
            if feature is not None and int(feature) not in t.features:
                continue
            if pattern:
                low = pattern.lower()
                if low not in t.id.lower() and low not in t.title.lower():
                    continue
            out.append(t)
        return out

    def to_descriptors(self, tests: list[WebTestCase] | None = None) -> list[dict[str, Any]]:
        items = self._tests if tests is None else tests
        return [t.to_descriptor() for t in items]

    def run_all(self, tests: list[WebTestCase], ctx: Any, *, json_mode: bool = False) -> dict[str, Any]:
        results: list[dict[str, Any]] = []
        passed = 0
        failed = 0
        t0_suite = time.perf_counter()

        for test in tests:
            t0 = time.perf_counter()
            try:
                test.run(ctx)
                ms = round((time.perf_counter() - t0) * 1000, 1)
                passed += 1
                results.append(
                    {"id": test.id, "status": "PASS", "durationMs": ms, "tier": test.tier, "features": test.features}
                )
                if not json_mode:
                    print(f"PASS {test.id} ({ms}ms)", flush=True)
            except Exception as exc:
                ms = round((time.perf_counter() - t0) * 1000, 1)
                reason = " ".join(str(exc).split())
                failed += 1
                results.append(
                    {
                        "id": test.id,
                        "status": "FAIL",
                        "durationMs": ms,
                        "tier": test.tier,
                        "features": test.features,
                        "reason": reason,
                    }
                )
                if not json_mode:
                    print(f"FAIL {test.id} — {reason}", flush=True)

        total_ms = round((time.perf_counter() - t0_suite) * 1000, 1)
        return {
            "layer": "web",
            "executed": len(results),
            "passed": passed,
            "failed": failed,
            "skipped": 0,
            "durationMs": total_ms,
            "results": results,
        }
