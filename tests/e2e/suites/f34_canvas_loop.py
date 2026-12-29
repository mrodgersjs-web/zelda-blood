"""Area 10 — Feature #34: Dual-Mobile (iPhone + Android) Responsive Canvas & 60 Hz ProMotion-Safe Loop.
5 Tier 1 + 5 Tier 2 = 10 opaque-box Playwright tests across WebKit (iPhone 15 Pro),
Chromium Mobile (Android Pixel 7), and Chromium Desktop.
"""

from __future__ import annotations

from tests.e2e.lib.browser_harness import (
    ALL_MOBILE_PROFILES,
    MOBILE_PORTRAIT_PROFILES,
    RAF_VIRTUAL_CLOCK_HARNESS,
)
from tests.e2e.lib.probes import (
    assert_server_served_asset,
    probe_aspect_toggle,
    probe_canvas_geometry,
    probe_no_iphone_backdrop_blur,
    probe_promotion_120hz_and_dt_clamp,
    probe_viewport_fit_and_no_overlap,
    wait_for_ready,
)
from tests.e2e.lib.server import StaticWebServer
from tests.e2e.suites import WebTestRegistry


def register_f34(registry: WebTestRegistry) -> None:
    def t1_f34_01(ctx) -> None:
        for profile in (*MOBILE_PORTRAIT_PROFILES, "chromium_desktop"):
            with ctx.matrix.open_session(profile) as s:
                info = wait_for_ready(s, ctx.root_url)
                if not info["ready"]:
                    raise AssertionError(f"[{profile}] __zeldaDebug.isReady() returned False")
                wasm_ok = any(
                    url.endswith("zelda.wasm") and hdr.get("status") == 200
                    for url, hdr in s.response_headers.items()
                )
                if not wasm_ok:
                    raise AssertionError(f"[{profile}] zelda.wasm was not fetched with HTTP 200")
                s.assert_zero_errors("T1-F34-01")
                s.assert_no_coop_coep("T1-F34-01")

    registry.define(
        id="T1-F34-01",
        tier=1,
        features=[34],
        area="A10",
        properties=["state"],
        title="Clean boot with HTTP 200, 0 errors, and isReady() === true on iPhone WebKit, Pixel 7 Chromium & Desktop",
        run=t1_f34_01,
    )

    def t1_f34_02(ctx) -> None:
        for profile in MOBILE_PORTRAIT_PROFILES:
            with ctx.matrix.open_session(profile) as s:
                wait_for_ready(s, ctx.root_url)
                c = probe_canvas_geometry(s)
                if c["distinct"] > 54:
                    raise AssertionError(f"[{profile}] Canvas exceeded 54-color 2C02 palette ({c['distinct']})")
                if s.browser_engine == "webkit":
                    probe_no_iphone_backdrop_blur(s)
                s.assert_zero_errors("T1-F34-02")

    registry.define(
        id="T1-F34-02",
        tier=1,
        features=[34],
        area="A10",
        properties=["state"],
        title="#game-canvas keeps 256x240 backing store, pixelated rendering, and non-blank pixels on iPhone & Pixel 7",
        run=t1_f34_02,
    )

    def t1_f34_03(ctx) -> None:
        for profile in ALL_MOBILE_PROFILES:
            with ctx.matrix.open_session(profile) as s:
                wait_for_ready(s, ctx.root_url)
                probe_viewport_fit_and_no_overlap(s)
                s.assert_zero_errors("T1-F34-03")

    registry.define(
        id="T1-F34-03",
        tier=1,
        features=[34],
        area="A10",
        properties=["state"],
        title="Portrait & Landscape 100dvh fit with 0 overflow and 0 canvas/control overlap on iPhone 15 Pro & Pixel 7",
        run=t1_f34_03,
    )

    def t1_f34_04(ctx) -> None:
        for profile in MOBILE_PORTRAIT_PROFILES:
            with ctx.matrix.open_session(profile) as s:
                wait_for_ready(s, ctx.root_url)
                s.page.wait_for_function(
                    "() => window.__zeldaDebug.getFrameCount() >= 1",
                    timeout=2500,
                )
                f0 = s.page.evaluate("() => window.__zeldaDebug.getFrameCount()")
                s.page.wait_for_timeout(500)
                f1 = s.page.evaluate("() => window.__zeldaDebug.getFrameCount()")
                delta = f1 - f0
                if not (15 <= delta <= 45):
                    raise AssertionError(f"[{profile}] Expected ~30 frames over 500ms (15..45), got {delta}")
                s.assert_zero_errors("T1-F34-04")

    registry.define(
        id="T1-F34-04",
        tier=1,
        features=[34],
        area="A10",
        properties=["liveness"],
        title="Live ~60 Hz simulation progression observed over 500 ms on both iPhone WebKit and Pixel 7 Chromium",
        run=t1_f34_04,
    )

    def t1_f34_05(ctx) -> None:
        for profile in ("webkit_iphone_portrait", "chromium_pixel7_portrait", "chromium_desktop"):
            with ctx.matrix.open_session(profile) as s:
                wait_for_ready(s, ctx.root_url)
                probe_aspect_toggle(s)
                s.assert_zero_errors("T1-F34-05")

    registry.define(
        id="T1-F34-05",
        tier=1,
        features=[34],
        area="A10",
        properties=["transition"],
        title="#btn-aspect toggles 256:240 <-> 4:3 CRT aspect cleanly without resetting simulation frame count",
        run=t1_f34_05,
    )

    def t2_f34_01(ctx) -> None:
        for profile in MOBILE_PORTRAIT_PROFILES:
            with ctx.matrix.open_session(profile, init_scripts=[RAF_VIRTUAL_CLOCK_HARNESS]) as s:
                wait_for_ready(s, ctx.root_url)
                probe_promotion_120hz_and_dt_clamp(s)
                s.assert_zero_errors("T2-F34-01")

    registry.define(
        id="T2-F34-01",
        tier=2,
        features=[34],
        area="A10",
        properties=["invariant"],
        title="120 Hz ProMotion & High-Refresh Android immunity: 120 ticks of 8.33ms step exact 58..62 frames",
        run=t2_f34_01,
    )

    def t2_f34_02(ctx) -> None:
        for profile in MOBILE_PORTRAIT_PROFILES:
            with ctx.matrix.open_session(profile, init_scripts=[RAF_VIRTUAL_CLOCK_HARNESS]) as s:
                wait_for_ready(s, ctx.root_url)
                # Hide document -> verify frame counter freezes cleanly.
                s.page.evaluate(
                    """() => {
                        Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
                        Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
                        document.dispatchEvent(new Event('visibilitychange'));
                    }"""
                )
                f_hidden_0 = s.page.evaluate("() => window.__zeldaDebug.getFrameCount()")
                s.page.wait_for_timeout(200)
                f_hidden_1 = s.page.evaluate("() => window.__zeldaDebug.getFrameCount()")
                if f_hidden_1 - f_hidden_0 > 2:
                    raise AssertionError(
                        f"[{profile}] Simulation did not pause on visibilitychange(hidden): {f_hidden_0} -> {f_hidden_1}"
                    )
                s.page.evaluate(
                    """() => {
                        Object.defineProperty(document, 'hidden', { configurable: true, get: () => false });
                        Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' });
                        document.dispatchEvent(new Event('visibilitychange'));
                    }"""
                )
                probe_promotion_120hz_and_dt_clamp(s)
                s.assert_zero_errors("T2-F34-02")

    registry.define(
        id="T2-F34-02",
        tier=2,
        features=[34],
        area="A10",
        properties=["invariant"],
        title="Background visibilitychange(hidden) pauses simulation and +5000 ms return clamps catch-up <= 4 steps",
        run=t2_f34_02,
    )

    def t2_f34_03(ctx) -> None:
        # Compact iPhone SE (320x568) + Android Pixel 7 landscape (863x360) stress test.
        with ctx.matrix.open_session(
            "webkit_iphone_portrait",
            extra_context_opts={"viewport": {"width": 320, "height": 568}},
        ) as s:
            wait_for_ready(s, ctx.root_url)
            probe_viewport_fit_and_no_overlap(s)
            s.assert_zero_errors("T2-F34-03-iPhoneSE")
        with ctx.matrix.open_session("chromium_pixel7_landscape") as s:
            wait_for_ready(s, ctx.root_url)
            probe_viewport_fit_and_no_overlap(s)
            s.assert_zero_errors("T2-F34-03-Pixel7Land")

    registry.define(
        id="T2-F34-03",
        tier=2,
        features=[34],
        area="A10",
        properties=["invariant"],
        title="Compact iPhone SE (320x568) & Android Pixel 7 Landscape (863x360) keep 0 overflow & 0 overlap",
        run=t2_f34_03,
    )

    def t2_f34_04(ctx) -> None:
        pairs = [
            ("webkit_iphone_portrait", {"width": 852, "height": 393}, {"width": 393, "height": 659}),
            ("chromium_pixel7_portrait", {"width": 863, "height": 360}, {"width": 412, "height": 839}),
        ]
        for profile, land_vp, port_vp in pairs:
            with ctx.matrix.open_session(profile) as s:
                wait_for_ready(s, ctx.root_url)
                s.page.wait_for_function(
                    "() => window.__zeldaDebug.getFrameCount() >= 1",
                    timeout=2500,
                )
                f0 = s.page.evaluate("() => window.__zeldaDebug.getFrameCount()")
                s.page.set_viewport_size(land_vp)
                s.page.wait_for_function(
                    "(prev) => window.__zeldaDebug.getFrameCount() > prev",
                    arg=f0,
                    timeout=2500,
                )
                f_land = s.page.evaluate("() => window.__zeldaDebug.getFrameCount()")
                probe_viewport_fit_and_no_overlap(s)
                probe_canvas_geometry(s)
                s.page.set_viewport_size(port_vp)
                s.page.wait_for_function(
                    "(prev) => window.__zeldaDebug.getFrameCount() > prev",
                    arg=f_land,
                    timeout=2500,
                )
                probe_viewport_fit_and_no_overlap(s)
                f1 = s.page.evaluate("() => window.__zeldaDebug.getFrameCount()")
                if f_land <= f0 or f1 <= f_land:
                    raise AssertionError(
                        f"[{profile}] Mid-play orientation flip stalled/reloaded WASM ({f0} -> {f_land} -> {f1})"
                    )
                s.assert_zero_errors("T2-F34-04")

    registry.define(
        id="T2-F34-04",
        tier=2,
        features=[34],
        area="A10",
        properties=["transition"],
        title="Mid-play Portrait <-> Landscape flip preserves WASM session & layout on iPhone WebKit & Pixel 7 Chromium",
        run=t2_f34_04,
    )

    def t2_f34_05(ctx) -> None:
        with StaticWebServer(
            ctx.web_dir,
            mount_prefix="/zelda-blood",
            require_wasm=True,
            override_wasm_mime="application/octet-stream",
        ) as srv:
            for profile in MOBILE_PORTRAIT_PROFILES:
                log_idx = len(srv.request_log)
                with ctx.matrix.open_session(profile) as s:
                    wait_for_ready(s, srv.base_url)
                    probe_canvas_geometry(s)
                    assert_server_served_asset(
                        srv.request_log[log_idx:],
                        exact_path="/zelda-blood/zelda.wasm",
                        expected_status=200,
                        mime_substring="application/octet-stream",
                        label=f"T2-F34-05:{profile}",
                    )
                    s.assert_zero_errors("T2-F34-05")
                    s.assert_no_coop_coep("T2-F34-05")
            if srv.out_of_prefix_requests:
                raise AssertionError(f"Out-of-prefix requests under /zelda-blood/: {srv.out_of_prefix_requests}")

    registry.define(
        id="T2-F34-05",
        tier=2,
        features=[34],
        area="A10",
        properties=["precondition"],
        title="GitHub Pages /zelda-blood/ subpath + non-WASM MIME (application/octet-stream) arrayBuffer fallback boots cleanly",
        run=t2_f34_05,
    )
