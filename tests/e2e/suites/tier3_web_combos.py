"""Tier 3 — Web <-> WASM Dual-Mobile Pairwise Combinations (T3-37..T3-40 = 4 tests).
Each test runs on BOTH iPhone 15 Pro (WebKit) AND Android Pixel 7 (Chromium Mobile).
"""

from __future__ import annotations

import tempfile
from pathlib import Path

from tests.e2e.lib.browser_harness import (
    ALL_MOBILE_PROFILES,
    AUDIO_INTERRUPTION_AND_SESSION_SPY,
    MOBILE_PORTRAIT_PROFILES,
    RAF_VIRTUAL_CLOCK_HARNESS,
    SYNTHETIC_POINTER_CAPTURE_BRIDGE,
)
from tests.e2e.lib.probes import (
    probe_audio_unlock_and_signal,
    probe_canvas_geometry,
    probe_dpad_slide_and_multitouch,
    probe_ghost_finger_reset,
    probe_live_ac_audio_signal,
    probe_mute_toggle,
    probe_promotion_120hz_and_dt_clamp,
    probe_quicksave_and_reload,
    probe_viewport_fit_and_no_overlap,
    probe_wasm_liveness_and_input_routing,
    probe_zsave_roundtrip,
    wait_for_ready,
)
from tests.e2e.suites import WebTestRegistry


def register_tier3_web(registry: WebTestRegistry) -> None:
    def t3_37(ctx) -> None:
        for profile in ALL_MOBILE_PROFILES:
            with ctx.matrix.open_session(profile, init_scripts=[RAF_VIRTUAL_CLOCK_HARNESS]) as s:
                wait_for_ready(s, ctx.root_url)
                probe_canvas_geometry(s)
                probe_viewport_fit_and_no_overlap(s)
                probe_promotion_120hz_and_dt_clamp(s)
                s.assert_zero_errors("T3-37")

    registry.define(
        id="T3-37",
        tier=3,
        features=[34, 2],
        area="T3",
        properties=["invariant"],
        title="(F34, F2) 120 Hz High-Refresh Loop <-> 256x240 Pixelated Canvas across iPhone & Pixel 7 P/L",
        run=t3_37,
    )

    def t3_38(ctx) -> None:
        for profile in MOBILE_PORTRAIT_PROFILES:
            with ctx.matrix.open_session(profile, init_scripts=[SYNTHETIC_POINTER_CAPTURE_BRIDGE]) as s:
                wait_for_ready(s, ctx.root_url)
                probe_wasm_liveness_and_input_routing(s)
                probe_dpad_slide_and_multitouch(s)
                probe_ghost_finger_reset(s)
                s.assert_zero_errors("T3-38")

    registry.define(
        id="T3-38",
        tier=3,
        features=[35, 3],
        area="T3",
        properties=["postcondition"],
        title="(F35, F3) Multi-Touch Slide D-pad + A/B <-> Blood $4016 Link Input & Ghost-Finger Reset (iPhone + Pixel 7)",
        run=t3_38,
    )

    def t3_39(ctx) -> None:
        for profile in MOBILE_PORTRAIT_PROFILES:
            with ctx.matrix.open_session(profile, init_scripts=[AUDIO_INTERRUPTION_AND_SESSION_SPY]) as s:
                wait_for_ready(s, ctx.root_url)
                probe_audio_unlock_and_signal(s, expect_audio_session_spy=(profile == "webkit_iphone_portrait"))
                idle_sig = probe_live_ac_audio_signal(
                    s,
                    settle_ms=140,
                    window_gap_ms=70,
                    required_windows=2,
                    min_zcr=4,
                    label=f"T3-39-bipolar:{profile}",
                )
                if idle_sig["min"] >= -1e-4 or idle_sig["max"] <= 1e-4 or idle_sig["trueZcr"] < idle_sig["eff_min_zcr"]:
                    raise AssertionError(
                        f"[{profile}] Expected bipolar 2A03 AC signal on master bus, got {idle_sig}"
                    )
                pcm_before = s.page.evaluate(
                    """() => {
                        const a = window.__zeldaAudioAnalyser;
                        const buf = new Float32Array(a.fftSize || 2048);
                        a.getFloatTimeDomainData(buf);
                        return {
                            sampleRate: a.context ? a.context.sampleRate : 0,
                            fftSize: buf.length,
                            samples: Array.from(buf),
                        };
                    }"""
                )
                fft_sz = int(pcm_before["fftSize"])
                if pcm_before["sampleRate"] < 44100 or fft_sz < 256 or (fft_sz & (fft_sz - 1)) != 0:
                    raise AssertionError(
                        f"[{profile}] Invalid F36<->F33 AnalyserNode config: sr={pcm_before['sampleRate']}, fft={fft_sz}"
                    )
                f_pre = s.page.evaluate("() => window.__zeldaDebug.getFrameCount()")
                s.page.locator("#btn-start").tap()
                s.page.wait_for_function(
                    "(prev) => window.__zeldaDebug.getFrameCount() >= prev + 3",
                    arg=f_pre,
                    timeout=2500,
                )
                f_mid = s.page.evaluate("() => window.__zeldaDebug.getFrameCount()")
                s.page.locator("#btn-a").tap()
                s.page.wait_for_function(
                    "(prev) => window.__zeldaDebug.getFrameCount() >= prev + 4",
                    arg=f_mid,
                    timeout=2500,
                )
                pcm_after = s.page.evaluate(
                    """(prevSamples) => {
                        const a = window.__zeldaAudioAnalyser;
                        const buf = new Float32Array(a.fftSize || 2048);
                        a.getFloatTimeDomainData(buf);
                        let sumDiffSq = 0;
                        let maxAbs = 0;
                        let bad = 0;
                        const n = Math.min(buf.length, prevSamples.length);
                        for (let i = 0; i < n; i++) {
                            const v = buf[i];
                            if (!Number.isFinite(v) || v < -1.0 || v > 1.0) { bad++; continue; }
                            if (Math.abs(v) > maxAbs) maxAbs = Math.abs(v);
                            const d = v - prevSamples[i];
                            sumDiffSq += d * d;
                        }
                        return { rmsDiff: n > 0 ? Math.sqrt(sumDiffSq / n) : 0, maxAbs, bad };
                    }""",
                    pcm_before["samples"],
                )
                if pcm_after["bad"] > 0:
                    raise AssertionError(f"[{profile}] Invalid/OOR 2A03 PCM samples after input: {pcm_after}")
                if pcm_after["rmsDiff"] <= 1e-4:
                    f_retry = s.page.evaluate("() => window.__zeldaDebug.getFrameCount()")
                    s.page.wait_for_function(
                        "(prev) => window.__zeldaDebug.getFrameCount() >= prev + 2",
                        arg=f_retry,
                        timeout=2500,
                    )
                    pcm_after = s.page.evaluate(
                        """(prevSamples) => {
                            const a = window.__zeldaAudioAnalyser;
                            const buf = new Float32Array(a.fftSize || 2048);
                            a.getFloatTimeDomainData(buf);
                            let sumDiffSq = 0;
                            let bad = 0;
                            const n = Math.min(buf.length, prevSamples.length);
                            for (let i = 0; i < n; i++) {
                                const v = buf[i];
                                if (!Number.isFinite(v) || v < -1.0 || v > 1.0) { bad++; continue; }
                                const d = v - prevSamples[i];
                                sumDiffSq += d * d;
                            }
                            return { rmsDiff: n > 0 ? Math.sqrt(sumDiffSq / n) : 0, bad };
                        }""",
                        pcm_before["samples"],
                    )
                if pcm_after["bad"] > 0 or pcm_after["rmsDiff"] <= 1e-4:
                    raise AssertionError(
                        f"[{profile}] 2A03 PCM window did not diverge after #btn-start/#btn-a: {pcm_after}"
                    )
                mute_res = probe_mute_toggle(s)
                if (
                    mute_res["muted_rms"] >= 1e-3
                    or mute_res["unmuted_ac_rms"] <= 1e-4
                    or mute_res["unmuted_min"] >= -1e-4
                    or mute_res["unmuted_max"] <= 1e-4
                ):
                    raise AssertionError(f"[{profile}] F36 mute/unmute failed to gate bipolar 2A03 PCM: {mute_res}")
                s.assert_zero_errors("T3-39")

    registry.define(
        id="T3-39",
        tier=3,
        features=[36, 33],
        area="T3",
        properties=["postcondition"],
        title="(F36, F33) Dual-Mobile Audio Unlock <-> Blood 2A03 Synth PCM streaming into AnalyserNode (iPhone + Pixel 7)",
        run=t3_39,
    )

    def t3_40(ctx) -> None:
        with tempfile.TemporaryDirectory(prefix="zelda-t340-") as td:
            for profile in MOBILE_PORTRAIT_PROFILES:
                with ctx.matrix.open_session(profile) as s:
                    wait_for_ready(s, ctx.root_url)
                    probe_quicksave_and_reload(s, ctx.root_url)
                    probe_zsave_roundtrip(s, Path(td))
                    s.assert_zero_errors("T3-40")

    registry.define(
        id="T3-40",
        tier=3,
        features=[37, 10],
        area="T3",
        properties=["postcondition"],
        title="(F37, F10) Browser localStorage & .zsave <-> Blood 2048B CRC32 SRAM round-trip (iPhone + Pixel 7)",
        run=t3_40,
    )
