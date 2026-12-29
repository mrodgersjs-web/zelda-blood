"""Area 10 — Feature #36: iOS Safari & Android Chrome Web Audio Unlock & Dual-Path Streaming.
5 Tier 1 + 5 Tier 2 = 10 opaque-box Playwright tests across iPhone 15 Pro (WebKit) & Pixel 7 (Chromium).
"""

from __future__ import annotations

from tests.e2e.lib.browser_harness import (
    AUDIO_INTERRUPTION_AND_SESSION_SPY,
    MOBILE_PORTRAIT_PROFILES,
    NON_SECURE_AUDIO_FALLBACK_INIT,
)
from tests.e2e.lib.probes import (
    assert_server_served_asset,
    probe_audio_unlock_and_signal,
    probe_live_ac_audio_signal,
    probe_mute_toggle,
    wait_for_ready,
)
from tests.e2e.lib.server import StaticWebServer
from tests.e2e.suites import WebTestRegistry


def register_f36(registry: WebTestRegistry) -> None:
    def t1_f36_01(ctx) -> None:
        for profile in (*MOBILE_PORTRAIT_PROFILES, "chromium_desktop"):
            with ctx.matrix.open_session(profile) as s:
                wait_for_ready(s, ctx.root_url)
                pre_state = s.page.evaluate("() => window.__zeldaDebug.getAudioState()")
                if pre_state not in ("uninitialized", "suspended"):
                    raise AssertionError(
                        f"[{profile}] Pre-gesture audioState must be 'uninitialized' or 'suspended', got {pre_state!r}"
                    )
                pre_attr = (s.page.locator("#btn-mute").get_attribute("data-audio-state") or "").strip()
                if not pre_attr or pre_attr == "running":
                    raise AssertionError(
                        f"[{profile}] Pre-gesture #btn-mute[data-audio-state] invalid: {pre_attr!r}"
                    )
                if profile == "chromium_desktop":
                    start_btn = s.page.locator("#btn-start")
                    if start_btn.is_visible():
                        start_btn.click()
                    else:
                        s.page.locator("#game-canvas").click()
                        s.page.keyboard.press("Enter")
                else:
                    s.page.locator("#btn-start").tap()
                s.page.wait_for_function("() => window.__zeldaDebug.getAudioState() === 'running'", timeout=4000)
                try:
                    s.page.wait_for_function(
                        "() => { const v = (document.querySelector('#btn-mute')?.getAttribute('data-audio-state') || '').trim(); return Boolean(v) && !['uninitialized', 'suspended', 'muted'].includes(v); }",
                        timeout=1500,
                    )
                except Exception:
                    pass
                post_attr = (s.page.locator("#btn-mute").get_attribute("data-audio-state") or "").strip()
                if not post_attr or post_attr == pre_attr or post_attr in ("uninitialized", "suspended", "muted"):
                    raise AssertionError(
                        f"[{profile}] #btn-mute[data-audio-state] did not transition cleanly: {pre_attr!r} -> {post_attr!r}"
                    )
                has_analyser = s.page.evaluate("() => Boolean(window.__zeldaAudioAnalyser)")
                if not has_analyser:
                    raise AssertionError(f"[{profile}] window.__zeldaAudioAnalyser missing after unlock")
                s.assert_zero_errors("T1-F36-01")

    registry.define(
        id="T1-F36-01",
        tier=1,
        features=[36],
        area="A10",
        properties=["transition"],
        title="First-gesture sync AudioContext unlock (uninitialized/suspended -> running) & data-audio-state on Mobile & Desktop",
        run=t1_f36_01,
    )

    def t1_f36_02(ctx) -> None:
        for profile in MOBILE_PORTRAIT_PROFILES:
            with ctx.matrix.open_session(profile) as s:
                wait_for_ready(s, ctx.root_url)
                probe_audio_unlock_and_signal(s)
                base = probe_live_ac_audio_signal(
                    s,
                    settle_ms=150,
                    window_gap_ms=75,
                    required_windows=2,
                    min_zcr=4,
                    label=f"T1-F36-02-base:{profile}",
                )
                if abs(base["dc_offset"]) >= 0.85:
                    raise AssertionError(
                        f"[{profile}] Suspicious DC rail offset on master bus: dc={base['dc_offset']:.4f}"
                    )
                # Trigger real gameplay/SFX gestures and verify live non-frozen AnalyserNode waveform delta.
                s.page.locator("#btn-start").tap()
                s.page.wait_for_timeout(50)
                s.page.locator("#btn-a").tap()
                post = probe_live_ac_audio_signal(
                    s,
                    settle_ms=80,
                    window_gap_ms=60,
                    required_windows=2,
                    min_zcr=4,
                    label=f"T1-F36-02-sfx:{profile}",
                )
                diff = max((abs(a - b) for a, b in zip(base["wave_sample"], post["wave_sample"])), default=0.0)
                if diff <= 1e-4:
                    # Single 25ms (1200 smp, 1200 % 64 = 48 != 0) phase-offset resample eliminates any
                    # periodic phase-lock coincidence while still 100% failing frozen/DC-locked buffers.
                    s.page.wait_for_timeout(25)
                    post2 = probe_live_ac_audio_signal(
                        s,
                        settle_ms=0,
                        window_gap_ms=45,
                        required_windows=2,
                        min_zcr=4,
                        label=f"T1-F36-02-sfx2:{profile}",
                    )
                    diff = max(diff, max((abs(a - b) for a, b in zip(base["wave_sample"], post2["wave_sample"])), default=0.0))
                if diff <= 1e-4:
                    raise AssertionError(
                        f"[{profile}] AnalyserNode waveform stayed static/frozen across #btn-start/#btn-a (maxDiff={diff:.6f})"
                    )
                s.assert_zero_errors("T1-F36-02")

    registry.define(
        id="T1-F36-02",
        tier=1,
        features=[36],
        area="A10",
        properties=["postcondition"],
        title="window.__zeldaAudioAnalyser proves sustained settled AC-RMS 2A03 PCM & live waveform delta on iPhone & Pixel 7",
        run=t1_f36_02,
    )

    def t1_f36_03(ctx) -> None:
        with ctx.matrix.open_session(
            "webkit_iphone_portrait",
            init_scripts=[AUDIO_INTERRUPTION_AND_SESSION_SPY],
        ) as s:
            wait_for_ready(s, ctx.root_url)
            probe_audio_unlock_and_signal(s, expect_audio_session_spy=True)
            s.assert_zero_errors("T1-F36-03-iOS")
        # Also confirm Android Chrome (no navigator.audioSession) unlocks cleanly with 0 errors.
        with ctx.matrix.open_session("chromium_pixel7_portrait") as s:
            wait_for_ready(s, ctx.root_url)
            probe_audio_unlock_and_signal(s, expect_audio_session_spy=False)
            s.assert_zero_errors("T1-F36-03-Android")

    registry.define(
        id="T1-F36-03",
        tier=1,
        features=[36],
        area="A10",
        properties=["postcondition"],
        title="Sets navigator.audioSession.type='playback' on iOS Safari and degrades cleanly on Android Chrome",
        run=t1_f36_03,
    )

    def t1_f36_04(ctx) -> None:
        for profile in MOBILE_PORTRAIT_PROFILES:
            log_idx = len(ctx.root_server.request_log)
            with ctx.matrix.open_session(profile) as s:
                wait_for_ready(s, ctx.root_url)
                res = probe_audio_unlock_and_signal(s)
                path_low = str(res["audio_path"]).lower()
                if "worklet" not in path_low:
                    raise AssertionError(
                        f"[{profile}] Expected AudioWorklet path on secure localhost, got {res['audio_path']!r}"
                    )
                assert_server_served_asset(
                    ctx.root_server.request_log[log_idx:],
                    path_suffix="/audio-worklet.js",
                    expected_status=200,
                    mime_substring="javascript",
                    label=f"T1-F36-04:{profile}",
                )
                s.assert_zero_errors("T1-F36-04")

    registry.define(
        id="T1-F36-04",
        tier=1,
        features=[36],
        area="A10",
        properties=["postcondition"],
        title="Secure-context AudioWorklet path loads ./audio-worklet.js HTTP 200 on both iPhone & Pixel 7",
        run=t1_f36_04,
    )

    def t1_f36_05(ctx) -> None:
        for profile in MOBILE_PORTRAIT_PROFILES:
            with ctx.matrix.open_session(profile) as s:
                wait_for_ready(s, ctx.root_url)
                probe_audio_unlock_and_signal(s)
                probe_mute_toggle(s)
                s.assert_zero_errors("T1-F36-05")

    registry.define(
        id="T1-F36-05",
        tier=1,
        features=[36],
        area="A10",
        properties=["transition"],
        title="#btn-mute toggles aria-pressed, silences master AnalyserNode bus, and unmutes cleanly on iPhone & Pixel 7",
        run=t1_f36_05,
    )

    def t2_f36_01(ctx) -> None:
        for profile in MOBILE_PORTRAIT_PROFILES:
            with ctx.matrix.open_session(profile) as s:
                wait_for_ready(s, ctx.root_url)
                s.page.wait_for_timeout(200)
                pre = s.page.evaluate("() => window.__zeldaDebug.getAudioState()")
                if pre not in ("uninitialized", "suspended"):
                    raise AssertionError(f"[{profile}] Pre-gesture audio unexpectedly active: {pre!r}")
                s.assert_zero_errors("T2-F36-01-pre")
                probe_audio_unlock_and_signal(s)
                s.assert_zero_errors("T2-F36-01-post")

    registry.define(
        id="T2-F36-01",
        tier=2,
        features=[36],
        area="A10",
        properties=["precondition"],
        title="[Edge #25c] Mobile autoplay suspension produces zero NotAllowedError before first tap, then unlocks",
        run=t2_f36_01,
    )

    def t2_f36_02(ctx) -> None:
        for profile in MOBILE_PORTRAIT_PROFILES:
            with ctx.matrix.open_session(profile, init_scripts=[AUDIO_INTERRUPTION_AND_SESSION_SPY]) as s:
                wait_for_ready(s, ctx.root_url)
                probe_audio_unlock_and_signal(s)
                # Force 'interrupted' state (phone call / Siri / Android audio focus loss).
                s.page.evaluate("() => window.__audioSpy.forceInterrupted('interrupted')")
                s.page.wait_for_timeout(60)
                st_int = s.page.evaluate("() => window.__zeldaDebug.getAudioState()")
                if st_int not in ("interrupted", "suspended"):
                    raise AssertionError(f"[{profile}] Expected interrupted/suspended after focus loss, got {st_int!r}")
                # Subsequent tap recovers cleanly to 'running' AND restores live non-zero PCM signal!
                s.page.locator("#btn-a").tap()
                s.page.wait_for_function("() => window.__zeldaDebug.getAudioState() === 'running'", timeout=4000)
                probe_live_ac_audio_signal(s, label=f"T2-F36-02-interrupted-recovery:{profile}")
                s.assert_zero_errors("T2-F36-02")

    registry.define(
        id="T2-F36-02",
        tier=2,
        features=[36],
        area="A10",
        properties=["liveness"],
        title="iOS Safari 'interrupted' / Android focus-loss state recovers cleanly to 'running' on next user tap",
        run=t2_f36_02,
    )

    def t2_f36_03(ctx) -> None:
        for profile in MOBILE_PORTRAIT_PROFILES:
            with ctx.matrix.open_session(profile, init_scripts=[NON_SECURE_AUDIO_FALLBACK_INIT]) as s:
                wait_for_ready(s, ctx.root_url)
                res = probe_audio_unlock_and_signal(s)
                path_low = str(res["audio_path"]).lower()
                if not any(tok in path_low for tok in ("buffer", "fallback", "scheduled")):
                    raise AssertionError(
                        f"[{profile}] Non-secure HTTP should use AudioBufferSourceNode fallback, got {res['audio_path']!r}"
                    )
                s.assert_zero_errors("T2-F36-03")

    registry.define(
        id="T2-F36-03",
        tier=2,
        features=[36],
        area="A10",
        properties=["transition"],
        title="Non-secure LAN HTTP fallback (no audioWorklet) streams live PCM via AudioBufferSourceNode on iPhone & Pixel 7",
        run=t2_f36_03,
    )

    def t2_f36_04(ctx) -> None:
        for profile in MOBILE_PORTRAIT_PROFILES:
            with ctx.matrix.open_session(profile) as s:
                wait_for_ready(s, ctx.root_url)
                probe_audio_unlock_and_signal(s)
                for _ in range(10):
                    s.page.locator("#btn-mute").tap()
                    s.page.wait_for_timeout(20)
                s.page.wait_for_timeout(140)
                pressed = s.page.locator("#btn-mute").get_attribute("aria-pressed")
                if pressed != "false":
                    raise AssertionError(f"[{profile}] After 10 toggles expected aria-pressed='false', got {pressed!r}")
                probe_live_ac_audio_signal(s, label=f"T2-F36-04-post-rapid-mute:{profile}")
                s.assert_zero_errors("T2-F36-04")

    registry.define(
        id="T2-F36-04",
        tier=2,
        features=[36],
        area="A10",
        properties=["invariant"],
        title="10 rapid #btn-mute toggles during live streaming produce zero exceptions, zero NaNs, and live unmuted PCM",
        run=t2_f36_04,
    )

    def t2_f36_05(ctx) -> None:
        with StaticWebServer(ctx.web_dir, mount_prefix="/zelda-blood", require_wasm=True) as srv:
            for profile in MOBILE_PORTRAIT_PROFILES:
                log_idx = len(srv.request_log)
                with ctx.matrix.open_session(profile) as s:
                    wait_for_ready(s, srv.base_url)
                    res = probe_audio_unlock_and_signal(s)
                    if "worklet" not in str(res["audio_path"]).lower():
                        raise AssertionError(
                            f"[{profile}] Subpath /zelda-blood/ did not activate AudioWorklet: {res['audio_path']!r}"
                        )
                    assert_server_served_asset(
                        srv.request_log[log_idx:],
                        exact_path="/zelda-blood/audio-worklet.js",
                        expected_status=200,
                        mime_substring="javascript",
                        label=f"T2-F36-05:{profile}",
                    )
                    s.assert_zero_errors("T2-F36-05")
                    s.assert_no_coop_coep("T2-F36-05")
            if srv.out_of_prefix_requests:
                raise AssertionError(f"AudioWorklet/assets escaped /zelda-blood/: {srv.out_of_prefix_requests}")

    registry.define(
        id="T2-F36-05",
        tier=2,
        features=[36],
        area="A10",
        properties=["precondition"],
        title="GitHub Pages /zelda-blood/ subpath loads /zelda-blood/audio-worklet.js HTTP 200 with 0 root 404s",
        run=t2_f36_05,
    )
