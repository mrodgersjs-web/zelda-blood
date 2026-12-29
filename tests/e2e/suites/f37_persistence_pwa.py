"""Area 10 — Feature #37: Browser Save Persistence, Backup & Cross-Platform Standalone PWA (iOS + Android).
5 Tier 1 + 5 Tier 2 = 10 opaque-box Playwright tests across iPhone 15 Pro (WebKit) & Pixel 7 (Chromium).
"""

from __future__ import annotations

import tempfile
import urllib.parse
from pathlib import Path

from tests.e2e.lib.browser_harness import (
    MOBILE_PORTRAIT_PROFILES,
    SAFARI_PRIVATE_MODE_INIT,
)
from tests.e2e.lib.probes import (
    assert_server_served_asset,
    make_bad_crc_b64,
    probe_corrupt_sram_backup,
    probe_pwa_metadata,
    probe_quicksave_and_reload,
    probe_sw_registered_by_app,
    probe_zsave_roundtrip,
    wait_for_ready,
)
from tests.e2e.lib.server import StaticWebServer
from tests.e2e.lib.sram_verify import build_valid_sram_bytes, decode_and_verify_sram_b64, extract_and_verify_zsave_bytes
from tests.e2e.suites import WebTestRegistry


def register_f37(registry: WebTestRegistry) -> None:
    def t1_f37_01(ctx) -> None:
        for profile in MOBILE_PORTRAIT_PROFILES:
            with ctx.matrix.open_session(profile) as s:
                wait_for_ready(s, ctx.root_url)
                s.page.locator("#btn-quicksave").tap()
                s.page.wait_for_function("() => Boolean(localStorage.getItem('zelda_blood_sram_v1'))", timeout=4000)
                b64 = s.page.evaluate("() => localStorage.getItem('zelda_blood_sram_v1')")
                decode_and_verify_sram_b64(b64, label=f"{profile}:T1-F37-01")
                s.assert_zero_errors("T1-F37-01")

    registry.define(
        id="T1-F37-01",
        tier=1,
        features=[37],
        area="A10",
        properties=["postcondition"],
        title="Auto-save / Quick-Save writes valid 2048B 'ZBLD' + IEEE CRC32 SRAM to localStorage on iPhone & Pixel 7",
        run=t1_f37_01,
    )

    def t1_f37_02(ctx) -> None:
        for profile in MOBILE_PORTRAIT_PROFILES:
            with ctx.matrix.open_session(profile) as s:
                wait_for_ready(s, ctx.root_url)
                probe_quicksave_and_reload(s, ctx.root_url)
                s.assert_zero_errors("T1-F37-02")

    registry.define(
        id="T1-F37-02",
        tier=1,
        features=[37],
        area="A10",
        properties=["postcondition"],
        title="Persisted 2048B SRAM in localStorage survives page.reload() identically on iPhone WebKit & Pixel 7",
        run=t1_f37_02,
    )

    def t1_f37_03(ctx) -> None:
        with tempfile.TemporaryDirectory(prefix="zelda-zsave-") as td:
            tmp_dir = Path(td)
            for profile in MOBILE_PORTRAIT_PROFILES:
                with ctx.matrix.open_session(profile) as s:
                    wait_for_ready(s, ctx.root_url)
                    s.page.locator("#btn-quicksave").tap()
                    s.page.wait_for_timeout(120)
                    probe_zsave_roundtrip(s, tmp_dir)
                    s.assert_zero_errors("T1-F37-03")

    registry.define(
        id="T1-F37-03",
        tier=1,
        features=[37],
        area="A10",
        properties=["postcondition"],
        title="1-tap .zsave export (#btn-save-export) and import (#input-save-import) round-trip on iPhone & Pixel 7",
        run=t1_f37_03,
    )

    def t1_f37_04(ctx) -> None:
        for profile in MOBILE_PORTRAIT_PROFILES:
            with ctx.matrix.open_session(profile) as s:
                wait_for_ready(s, ctx.root_url)
                probe_pwa_metadata(s, ctx.root_url)
                s.assert_zero_errors("T1-F37-04")

    registry.define(
        id="T1-F37-04",
        tier=1,
        features=[37],
        area="A10",
        properties=["state"],
        title="iOS Home Screen meta + 180 icon AND Android Chrome installable manifest (standalone, 192/512 icons) all HTTP 200",
        run=t1_f37_04,
    )

    def t1_f37_05(ctx) -> None:
        for profile in MOBILE_PORTRAIT_PROFILES:
            with ctx.matrix.open_session(profile) as s:
                wait_for_ready(s, ctx.root_url)
                probe_pwa_metadata(s, ctx.root_url)
                probe_sw_registered_by_app(s, expected_scope=ctx.root_url)
                s.assert_zero_errors("T1-F37-05")

    registry.define(
        id="T1-F37-05",
        tier=1,
        features=[37],
        area="A10",
        properties=["postcondition"],
        title="App autonomously registers offline Service Worker (./sw.js) with zero root-absolute paths",
        run=t1_f37_05,
    )

    def t2_f37_01(ctx) -> None:
        valid_raw = build_valid_sram_bytes(b"TEST")
        bad_crc_b64 = make_bad_crc_b64(valid_raw)
        for profile in MOBILE_PORTRAIT_PROFILES:
            with ctx.matrix.open_session(profile) as s:
                probe_corrupt_sram_backup(s, ctx.root_url, "CORRUPT_NOT_BASE64!!!")
                s.assert_zero_errors("T2-F37-01-not-b64")
            with ctx.matrix.open_session(profile) as s:
                probe_corrupt_sram_backup(s, ctx.root_url, bad_crc_b64)
                s.assert_zero_errors("T2-F37-01-bad-crc")

    registry.define(
        id="T2-F37-01",
        tier=2,
        features=[37],
        area="A10",
        properties=["postcondition"],
        title="Corrupt non-Base64 & bad-CRC32 localStorage SRAM backed up to zelda_blood_sram_corrupt_backup cleanly",
        run=t2_f37_01,
    )

    def t2_f37_02(ctx) -> None:
        with tempfile.TemporaryDirectory(prefix="zelda-priv-") as td:
            for profile in MOBILE_PORTRAIT_PROFILES:
                with ctx.matrix.open_session(profile, init_scripts=[SAFARI_PRIVATE_MODE_INIT]) as s:
                    wait_for_ready(s, ctx.root_url)
                    s.page.locator("#btn-quicksave").tap()
                    s.page.wait_for_timeout(120)
                    # Even under QuotaExceededError, .zsave export download still works!
                    with s.page.expect_download(timeout=5000) as dl_info:
                        s.page.locator("#btn-save-export").tap()
                    dl_path = Path(td) / f"{profile}.zsave"
                    dl_info.value.save_as(str(dl_path))
                    extract_and_verify_zsave_bytes(dl_path.read_bytes(), label=f"{profile}:private-zsave")
                    s.assert_zero_errors("T2-F37-02")

    registry.define(
        id="T2-F37-02",
        tier=2,
        features=[37],
        area="A10",
        properties=["invariant"],
        title="Safari Private Mode / Android Incognito QuotaExceededError never crashes boot, play, or .zsave export",
        run=t2_f37_02,
    )

    def t2_f37_03(ctx) -> None:
        with tempfile.TemporaryDirectory(prefix="zelda-bad-zsave-") as td:
            bad_file = Path(td) / "corrupt.zsave"
            bad_file.write_bytes(b"TRUNCATED_INVALID_SAVE")
            for profile in MOBILE_PORTRAIT_PROFILES:
                with ctx.matrix.open_session(profile) as s:
                    wait_for_ready(s, ctx.root_url)
                    s.page.locator("#btn-quicksave").tap()
                    s.page.wait_for_function("() => Boolean(localStorage.getItem('zelda_blood_sram_v1'))", timeout=4000)
                    valid_before = s.page.evaluate("() => localStorage.getItem('zelda_blood_sram_v1')")
                    s.page.locator("#input-save-import").set_input_files(str(bad_file))
                    s.page.wait_for_timeout(150)
                    after = s.page.evaluate("() => localStorage.getItem('zelda_blood_sram_v1')")
                    if after != valid_before:
                        raise AssertionError(f"[{profile}] Corrupt .zsave import overwrote existing valid SRAM!")
                    s.assert_zero_errors("T2-F37-03")

    registry.define(
        id="T2-F37-03",
        tier=2,
        features=[37],
        area="A10",
        properties=["precondition"],
        title="Importing a malformed/truncated .zsave rejects cleanly without wiping existing valid SRAM",
        run=t2_f37_03,
    )

    def t2_f37_04(ctx) -> None:
        with StaticWebServer(ctx.web_dir, mount_prefix="/zelda-blood", require_wasm=True) as srv:
            for profile in MOBILE_PORTRAIT_PROFILES:
                log_idx = len(srv.request_log)
                with ctx.matrix.open_session(profile) as s:
                    wait_for_ready(s, srv.bare_prefix_url)
                    final_path = urllib.parse.urlsplit(s.page.url).path
                    if not final_path.endswith("/zelda-blood/"):
                        raise AssertionError(
                            f"[{profile}] Expected redirect to /zelda-blood/, got final URL {s.page.url!r}"
                        )
                    new_reqs = srv.request_log[log_idx:]
                    assert_server_served_asset(
                        new_reqs,
                        exact_path="/zelda-blood",
                        expected_status=301,
                        label=f"T2-F37-04-301:{profile}",
                    )
                    assert_server_served_asset(
                        new_reqs,
                        exact_path="/zelda-blood/zelda.wasm",
                        expected_status=200,
                        mime_substring="application/wasm",
                        label=f"T2-F37-04-wasm:{profile}",
                    )
                    probe_pwa_metadata(s, srv.base_url)
                    probe_sw_registered_by_app(s, expected_scope=srv.base_url)
                    s.assert_zero_errors("T2-F37-04")
                    s.assert_no_coop_coep("T2-F37-04")
            if srv.out_of_prefix_requests:
                raise AssertionError(f"Subpath PWA escaped /zelda-blood/: {srv.out_of_prefix_requests}")

    registry.define(
        id="T2-F37-04",
        tier=2,
        features=[37],
        area="A10",
        properties=["invariant"],
        title="GitHub Pages /zelda-blood (301 -> /zelda-blood/) serves WASM, PWA manifest, icons & SW with 0 root 404s",
        run=t2_f37_04,
    )

    def t2_f37_05(ctx) -> None:
        for profile in MOBILE_PORTRAIT_PROFILES:
            with ctx.matrix.open_session(profile) as s:
                wait_for_ready(s, ctx.root_url)
                # 1. Verify #btn-quicksave writes valid 2048B CRC32 SRAM
                s.page.locator("#btn-quicksave").tap()
                s.page.wait_for_function("() => Boolean(localStorage.getItem('zelda_blood_sram_v1'))", timeout=4000)
                b64_qs = s.page.evaluate("() => localStorage.getItem('zelda_blood_sram_v1')")
                decode_and_verify_sram_b64(b64_qs, label=f"{profile}:quicksave")

                # 2. Clear localStorage, then verify visibilitychange(hidden) independently flushes valid SRAM
                s.page.evaluate("() => localStorage.removeItem('zelda_blood_sram_v1')")
                if s.page.evaluate("() => localStorage.getItem('zelda_blood_sram_v1')") is not None:
                    raise AssertionError(f"[{profile}] Failed to clear localStorage before visibilitychange flush")
                s.page.evaluate(
                    """() => {
                        Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
                        Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
                        document.dispatchEvent(new Event('visibilitychange'));
                    }"""
                )
                s.page.wait_for_function("() => Boolean(localStorage.getItem('zelda_blood_sram_v1'))", timeout=3000)
                b64_vis = s.page.evaluate("() => localStorage.getItem('zelda_blood_sram_v1')")
                decode_and_verify_sram_b64(b64_vis, label=f"{profile}:visibilitychange-flush")
                s.page.evaluate(
                    """() => {
                        Object.defineProperty(document, 'hidden', { configurable: true, get: () => false });
                        Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' });
                        document.dispatchEvent(new Event('visibilitychange'));
                    }"""
                )

                # 3. Clear localStorage AGAIN, then verify pagehide independently flushes valid SRAM
                s.page.evaluate("() => localStorage.removeItem('zelda_blood_sram_v1')")
                if s.page.evaluate("() => localStorage.getItem('zelda_blood_sram_v1')") is not None:
                    raise AssertionError(f"[{profile}] Failed to clear localStorage before pagehide flush")
                s.page.evaluate("() => window.dispatchEvent(new Event('pagehide'))")
                s.page.wait_for_function("() => Boolean(localStorage.getItem('zelda_blood_sram_v1'))", timeout=3000)
                b64_ph = s.page.evaluate("() => localStorage.getItem('zelda_blood_sram_v1')")
                decode_and_verify_sram_b64(b64_ph, label=f"{profile}:pagehide-flush")
                s.assert_zero_errors("T2-F37-05")

    registry.define(
        id="T2-F37-05",
        tier=2,
        features=[37],
        area="A10",
        properties=["postcondition"],
        title="visibilitychange(hidden) & pagehide independently flush valid CRC32 SRAM to localStorage on iPhone & Pixel 7",
        run=t2_f37_05,
    )
