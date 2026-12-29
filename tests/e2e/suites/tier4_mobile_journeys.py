"""Tier 4 — Real-World Dual-Mobile (iPhone WebKit + Android Pixel 7 Chromium) & Desktop Workflows
(T4-13..T4-21 = 9 end-user application journeys + 4 verified hi-DPI PNG screenshots).
"""

from __future__ import annotations

import json
import os
import subprocess
import tempfile
from pathlib import Path

from tests.e2e.lib.browser_harness import (
    AUDIO_INTERRUPTION_AND_SESSION_SPY,
    MOBILE_PORTRAIT_PROFILES,
    MOCK_GAMEPAD_INIT,
    NON_SECURE_AUDIO_FALLBACK_INIT,
    RAF_VIRTUAL_CLOCK_HARNESS,
    SAFARI_PRIVATE_MODE_INIT,
    SYNTHETIC_POINTER_CAPTURE_BRIDGE,
    VIBRATE_SPY_INIT,
)
from tests.e2e.lib.probes import (
    assert_server_served_asset,
    capture_and_verify_profile_screenshot,
    probe_aspect_toggle,
    probe_audio_unlock_and_signal,
    probe_canvas_geometry,
    probe_corrupt_sram_backup,
    probe_dpad_slide_and_multitouch,
    probe_ghost_finger_reset,
    probe_live_ac_audio_signal,
    probe_mute_toggle,
    probe_promotion_120hz_and_dt_clamp,
    probe_pwa_metadata,
    probe_quicksave_and_reload,
    probe_sw_registered_by_app,
    probe_touch_targets_ge_44,
    probe_vibrate_guard,
    probe_viewport_fit_and_no_overlap,
    probe_wasm_liveness_and_input_routing,
    probe_zsave_roundtrip,
    read_normalized_telemetry,
    wait_for_ready,
)
from tests.e2e.lib.server import StaticWebServer
from tests.e2e.lib.sram_verify import decode_and_verify_sram_b64, extract_and_verify_zsave_bytes
from tests.e2e.suites import WebTestRegistry


def register_tier4_web(registry: WebTestRegistry) -> None:
    def t4_13(ctx) -> None:
        with ctx.matrix.open_session(
            "webkit_iphone_portrait",
            init_scripts=[SYNTHETIC_POINTER_CAPTURE_BRIDGE, AUDIO_INTERRUPTION_AND_SESSION_SPY],
        ) as s:
            wait_for_ready(s, ctx.root_url)
            probe_canvas_geometry(s)
            probe_viewport_fit_and_no_overlap(s)
            probe_touch_targets_ge_44(s)
            probe_audio_unlock_and_signal(s, expect_audio_session_spy=True)
            probe_dpad_slide_and_multitouch(s)
            probe_quicksave_and_reload(s, ctx.root_url)
            probe_wasm_liveness_and_input_routing(s)
            capture_and_verify_profile_screenshot(s, ctx.artifacts_dir, "iphone15pro_portrait.png")
            s.assert_zero_errors("T4-13")
            s.assert_no_coop_coep("T4-13")

    registry.define(
        id="T4-13",
        tier=4,
        features=[34, 35, 36, 37, 10],
        area="T4",
        properties=["liveness"],
        title="iPhone 15 Pro WebKit Portrait Full Play Journey + iphone15pro_portrait.png visual proof",
        run=t4_13,
    )

    def t4_14(ctx) -> None:
        with ctx.matrix.open_session(
            "webkit_iphone_landscape",
            init_scripts=[SYNTHETIC_POINTER_CAPTURE_BRIDGE, RAF_VIRTUAL_CLOCK_HARNESS],
        ) as s:
            wait_for_ready(s, ctx.root_url)
            probe_canvas_geometry(s)
            probe_viewport_fit_and_no_overlap(s)
            probe_touch_targets_ge_44(s)
            probe_dpad_slide_and_multitouch(s)
            probe_promotion_120hz_and_dt_clamp(s)
            probe_ghost_finger_reset(s)
            probe_wasm_liveness_and_input_routing(s)
            capture_and_verify_profile_screenshot(s, ctx.artifacts_dir, "iphone15pro_landscape.png")
            s.assert_zero_errors("T4-14")

    registry.define(
        id="T4-14",
        tier=4,
        features=[34, 35, 2, 3],
        area="T4",
        properties=["invariant"],
        title="iPhone 15 Pro WebKit Landscape + 120 Hz ProMotion + Ghost-Finger Reset + iphone15pro_landscape.png",
        run=t4_14,
    )

    def t4_15(ctx) -> None:
        with StaticWebServer(ctx.web_dir, mount_prefix="/zelda-blood", require_wasm=True) as srv:
            for profile in MOBILE_PORTRAIT_PROFILES:
                log_idx = len(srv.request_log)
                with ctx.matrix.open_session(profile, init_scripts=[SYNTHETIC_POINTER_CAPTURE_BRIDGE]) as s:
                    wait_for_ready(s, srv.base_url)
                    probe_canvas_geometry(s)
                    probe_pwa_metadata(s, srv.base_url)
                    probe_sw_registered_by_app(s, expected_scope=srv.base_url)
                    audio_res = probe_audio_unlock_and_signal(s)
                    if "worklet" not in str(audio_res["audio_path"]).lower():
                        raise AssertionError(
                            f"[{profile}] T4-15 expected AudioWorklet under /zelda-blood/, got {audio_res['audio_path']!r}"
                        )
                    new_reqs = srv.request_log[log_idx:]
                    assert_server_served_asset(
                        new_reqs,
                        exact_path="/zelda-blood/zelda.wasm",
                        expected_status=200,
                        mime_substring="application/wasm",
                        label=f"T4-15-wasm:{profile}",
                    )
                    assert_server_served_asset(
                        new_reqs,
                        exact_path="/zelda-blood/audio-worklet.js",
                        expected_status=200,
                        mime_substring="javascript",
                        label=f"T4-15-worklet:{profile}",
                    )
                    probe_dpad_slide_and_multitouch(s)
                    probe_quicksave_and_reload(s, srv.base_url)
                    s.assert_zero_errors("T4-15")
                    s.assert_no_coop_coep("T4-15")
            if srv.out_of_prefix_requests:
                raise AssertionError(f"T4-15 GitHub Pages subpath escaped /zelda-blood/: {srv.out_of_prefix_requests}")

    registry.define(
        id="T4-15",
        tier=4,
        features=[34, 35, 36, 37],
        area="T4",
        properties=["postcondition"],
        title="GitHub Pages /zelda-blood/ Subpath End-to-End Delivery on BOTH iPhone WebKit & Android Pixel 7",
        run=t4_15,
    )

    def t4_16(ctx) -> None:
        with ctx.matrix.open_session("chromium_desktop", init_scripts=[MOCK_GAMEPAD_INIT]) as s:
            wait_for_ready(s, ctx.root_url)
            probe_canvas_geometry(s)
            tel_pre = read_normalized_telemetry(s, "T4-16-pre")
            probe_audio_unlock_and_signal(s)
            probe_aspect_toggle(s)
            probe_wasm_liveness_and_input_routing(s, baseline_tel=tel_pre)

            # Strict Contract #2 Neutral SOCD (Horizontal & Vertical) after proving non-zero individual axes!
            s.page.keyboard.down("ArrowRight")
            m_r = s.page.evaluate("() => window.__zeldaDebug.getInputMask()")
            if (m_r & 0x80) != 0x80:
                s.page.keyboard.up("ArrowRight")
                raise AssertionError(f"Desktop ArrowRight failed before SOCD: 0x{m_r:02x}")
            s.page.keyboard.down("ArrowLeft")
            m_h = s.page.evaluate("() => window.__zeldaDebug.getInputMask()")
            s.page.keyboard.up("ArrowRight")
            s.page.keyboard.up("ArrowLeft")
            if (m_h & 0xC0) != 0:
                raise AssertionError(f"Desktop Horizontal Neutral SOCD violation (expected 0x00, got 0x{m_h:02x})")

            s.page.keyboard.down("ArrowUp")
            m_u = s.page.evaluate("() => window.__zeldaDebug.getInputMask()")
            if (m_u & 0x10) != 0x10:
                s.page.keyboard.up("ArrowUp")
                raise AssertionError(f"Desktop ArrowUp failed before SOCD: 0x{m_u:02x}")
            s.page.keyboard.down("ArrowDown")
            m_v = s.page.evaluate("() => window.__zeldaDebug.getInputMask()")
            s.page.keyboard.up("ArrowUp")
            s.page.keyboard.up("ArrowDown")
            if (m_v & 0x30) != 0:
                raise AssertionError(f"Desktop Vertical Neutral SOCD violation (expected 0x00, got 0x{m_v:02x})")

            # Gamepad A button & clean reset
            s.page.evaluate("() => window.__mockGamepad.setButton(0, true)")
            s.page.wait_for_timeout(45)
            gp_mask = s.page.evaluate("() => window.__zeldaDebug.getInputMask()")
            s.page.evaluate("() => window.__mockGamepad.reset()")
            if (gp_mask & 0x01) != 0x01:
                raise AssertionError(f"Desktop Gamepad A button failed: 0x{gp_mask:02x}")

            # Explicit #btn-controls-toggle visibility verification: False -> True -> False
            vis_0 = s.page.locator("#dpad").is_visible()
            if vis_0:
                raise AssertionError("[desktop] Expected #dpad hidden by default on chromium_desktop (False)")
            s.page.locator("#btn-controls-toggle").click()
            s.page.wait_for_timeout(60)
            vis_1 = s.page.locator("#dpad").is_visible()
            if not vis_1:
                raise AssertionError("[desktop] #btn-controls-toggle first click did not reveal #dpad (False -> True)")
            s.page.locator("#btn-controls-toggle").click()
            s.page.wait_for_timeout(60)
            vis_2 = s.page.locator("#dpad").is_visible()
            if vis_2:
                raise AssertionError("[desktop] #btn-controls-toggle second click did not hide #dpad (True -> False)")
            s.assert_zero_errors("T4-16")

    registry.define(
        id="T4-16",
        tier=4,
        features=[34, 35, 36, 3],
        area="T4",
        properties=["postcondition"],
        title="Desktop Chromium Keyboard + Bluetooth Gamepad API + Neutral SOCD + Aspect Toggle + Controls Toggle Journey",
        run=t4_16,
    )

    def t4_17(ctx) -> None:
        with tempfile.TemporaryDirectory(prefix="zelda-t417-") as td:
            tmp_dir = Path(td)
            # Context A: Save + export .zsave
            with ctx.matrix.open_session("webkit_iphone_portrait") as sA:
                wait_for_ready(sA, ctx.root_url)
                sA.page.locator("#btn-quicksave").tap()
                sA.page.wait_for_function("() => Boolean(localStorage.getItem('zelda_blood_sram_v1'))", timeout=4000)
                with sA.page.expect_download(timeout=5000) as dl_info:
                    sA.page.locator("#btn-save-export").tap()
                zsave_path = tmp_dir / "migrated.zsave"
                dl_info.value.save_as(str(zsave_path))
                exported_raw = zsave_path.read_bytes()
                exported_sram, _ = extract_and_verify_zsave_bytes(exported_raw, label="T4-17-export")
                sA.assert_zero_errors("T4-17-ctxA")

            # Fresh unnavigated session for zero-race corrupt SRAM backup verification
            with ctx.matrix.open_session("webkit_iphone_portrait") as sA_corrupt:
                probe_corrupt_sram_backup(sA_corrupt, ctx.root_url, "BROKEN_CORRUPT_SRAM!!!")
                sA_corrupt.assert_zero_errors("T4-17-corrupt")

            # Context B (Android Pixel 7): Clean browser imports .zsave from iPhone!
            with ctx.matrix.open_session("chromium_pixel7_portrait") as sB:
                wait_for_ready(sB, ctx.root_url)
                sB.page.locator("#input-save-import").set_input_files(str(zsave_path))
                sB.page.wait_for_function("() => Boolean(localStorage.getItem('zelda_blood_sram_v1'))", timeout=4000)
                b64 = sB.page.evaluate("() => localStorage.getItem('zelda_blood_sram_v1')")
                imported, _ = decode_and_verify_sram_b64(b64, label="T4-17-import-android")
                if imported != exported_sram:
                    raise AssertionError("Cross-platform iPhone -> Android .zsave bytes mismatch")
                sB.assert_zero_errors("T4-17-ctxB")

    registry.define(
        id="T4-17",
        tier=4,
        features=[37, 10, 9],
        area="T4",
        properties=["postcondition"],
        title=".zsave Cross-Device Migration (iPhone WebKit -> Android Pixel 7 Chromium) & Corrupt Recovery",
        run=t4_17,
    )

    def t4_18(ctx) -> None:
        with tempfile.TemporaryDirectory(prefix="zelda-t418-") as td:
            with StaticWebServer(
                ctx.web_dir,
                mount_prefix="",
                require_wasm=True,
                override_wasm_mime="application/octet-stream",
            ) as srv:
                for profile in MOBILE_PORTRAIT_PROFILES:
                    with ctx.matrix.open_session(
                        profile,
                        init_scripts=[NON_SECURE_AUDIO_FALLBACK_INIT, SAFARI_PRIVATE_MODE_INIT],
                    ) as s:
                        wait_for_ready(s, srv.base_url)
                        probe_canvas_geometry(s)
                        res = probe_audio_unlock_and_signal(s)
                        if not any(tok in str(res["audio_path"]).lower() for tok in ("buffer", "fallback", "scheduled")):
                            raise AssertionError(f"[{profile}] Expected non-secure fallback audio path, got {res}")
                        with s.page.expect_download(timeout=5000) as dl_info:
                            s.page.locator("#btn-save-export").tap()
                        p = Path(td) / f"{profile}.zsave"
                        dl_info.value.save_as(str(p))
                        extract_and_verify_zsave_bytes(p.read_bytes(), label=f"{profile}:T4-18-zsave")
                        s.assert_zero_errors("T4-18")

    registry.define(
        id="T4-18",
        tier=4,
        features=[34, 36, 37],
        area="T4",
        properties=["invariant"],
        title="LAN HTTP Non-Secure Fallback (arrayBuffer WASM + BufferSource Audio) + Private/Incognito Resilience",
        run=t4_18,
    )

    def t4_19(ctx) -> None:
        for profile in MOBILE_PORTRAIT_PROFILES:
            with ctx.matrix.open_session(
                profile,
                init_scripts=[AUDIO_INTERRUPTION_AND_SESSION_SPY, RAF_VIRTUAL_CLOCK_HARNESS],
            ) as s:
                wait_for_ready(s, ctx.root_url)
                probe_audio_unlock_and_signal(s, expect_audio_session_spy=(profile == "webkit_iphone_portrait"))
                probe_mute_toggle(s)
                s.page.evaluate("() => window.__audioSpy.forceInterrupted('interrupted')")
                s.page.wait_for_timeout(60)
                s.page.locator("#btn-a").tap()
                s.page.wait_for_function("() => window.__zeldaDebug.getAudioState() === 'running'", timeout=4000)
                probe_live_ac_audio_signal(s, label=f"T4-19-interrupted-recovery:{profile}")
                probe_promotion_120hz_and_dt_clamp(s)
                s.assert_zero_errors("T4-19")

    registry.define(
        id="T4-19",
        tier=4,
        features=[34, 36, 33],
        area="T4",
        properties=["liveness"],
        title="Mobile Audio Interruption, Mute/Unmute, Background Return & +5000 ms Clamp on iPhone & Pixel 7",
        run=t4_19,
    )

    def t4_20(ctx) -> None:
        tests_repo_root = Path(__file__).resolve().parents[3]
        wasm_host_uri = (tests_repo_root / "tests" / "wasm" / "lib" / "wasm_host.mjs").as_uri()
        oracles_uri = (tests_repo_root / "tests" / "wasm" / "lib" / "oracles.mjs").as_uri()
        wasm_path = (ctx.web_dir / "zelda.wasm").resolve()
        node_bin = os.environ.get("ZELDA_NODE", "node")

        probe_js = (
            f"import {{ ZeldaWasmModule }} from {json.dumps(wasm_host_uri)};"
            f"import {{ assert2C02PaletteBudget, assertNonSilentAudio }} from {json.dumps(oracles_uri)};"
            f"const m = ZeldaWasmModule.fromFile({json.dumps(str(wasm_path))});"
            "const h = m.instantiate(); const id = h.init(1);"
            "const sr = h.audioSampleRate(); const spf = h.audioSamplesPerFrame();"
            "const frames = 30; const pcmAll = new Float32Array(frames * spf); let off = 0;"
            "for (let i = 0; i < frames; i++) {"
            "  const st = h.stepFrame(id, 0); if (!st.ok) throw new Error('stepFrame failed at ' + i);"
            "  const d = h.drainAudio(id); if (d.written !== spf) throw new Error('expected ' + spf + ' got ' + d.written);"
            "  pcmAll.set(d.samples.subarray(0, d.written), off); off += d.written;"
            "}"
            "const fb = h.renderRgba(id).pixels;"
            "const pSt = assert2C02PaletteBudget(fb, { minColors: 2, maxColors: 54, maxFrameColors: null, label: 'T4-20-node-fb' });"
            "const aSt = assertNonSilentAudio(pcmAll.subarray(0, off), { label: 'T4-20-node-pcm' });"
            "const tel = h.readTelemetry(id).decoded;"
            "console.log(JSON.stringify({"
            "  abi: h.abiVersion(), mode: tel.mode, screenId: tel.screenId, frameLo: tel.frameLo,"
            "  colors: pSt.distinctColors, rgbPaletteSample: Array.from(pSt.colors).slice(0, 54),"
            "  audioSampleRate: sr, audioSamplesPerFrame: spf,"
            "  audioAcRms: aSt.acRms, audioPeak: aSt.peak, audioNanCount: aSt.nanCount"
            "}));"
            "h.close();"
        )
        node_probe = subprocess.run(
            [node_bin, "--input-type=module", "-e", probe_js],
            cwd=str(tests_repo_root),
            capture_output=True,
            text=True,
            timeout=20,
        )
        if node_probe.returncode != 0:
            raise AssertionError(f"Cross-layer Node WASM probe failed: {node_probe.stderr}")
        wasm_info = json.loads(node_probe.stdout.strip().splitlines()[-1])
        if wasm_info["abi"] != 1:
            raise AssertionError(f"Unexpected WASM ABI version: {wasm_info}")
        if wasm_info["audioSampleRate"] != 48000 or wasm_info["audioSamplesPerFrame"] != 800:
            raise AssertionError(f"Unexpected Node WASM 2A03 audio format: {wasm_info}")
        if wasm_info["audioNanCount"] != 0 or wasm_info["audioAcRms"] <= 1e-4:
            raise AssertionError(f"Node WASM 2A03 audio invalid/silent: {wasm_info}")
        wasm_rgb_set = set(wasm_info["rgbPaletteSample"])
        if len(wasm_rgb_set) < 2:
            raise AssertionError(f"Node WASM rendered <2 colors: {wasm_info}")

        for profile in MOBILE_PORTRAIT_PROFILES:
            with ctx.matrix.open_session(profile, init_scripts=[SYNTHETIC_POINTER_CAPTURE_BRIDGE]) as s:
                wait_for_ready(s, ctx.root_url)
                # 1. Measure idle tel_pre BEFORE any gesture and assert exact mode & screenId parity!
                tel_pre = read_normalized_telemetry(s, "T4-20-pre")
                if tel_pre["mode"] != wasm_info["mode"]:
                    raise AssertionError(
                        f"[{profile}] Initial browser mode ({tel_pre['mode']}) diverged from Node WASM ({wasm_info['mode']})"
                    )
                if tel_pre["screenId"] != wasm_info["screenId"]:
                    raise AssertionError(
                        f"[{profile}] Initial browser screenId ({tel_pre['screenId']}) diverged from Node WASM ({wasm_info['screenId']})"
                    )
                s.page.wait_for_function(
                    "(prev) => { const t = window.__zeldaDebug.getTelemetry ? window.__zeldaDebug.getTelemetry() : null; const f = (ArrayBuffer.isView(t) || Array.isArray(t)) ? t[14] : (t ? (t.frameLo ?? t.frame_lo ?? (t.words && t.words[14])) : null); return typeof f === 'number' && f > prev; }",
                    arg=tel_pre["frameLo"],
                    timeout=1500,
                )
                tel_idle2 = read_normalized_telemetry(s, "T4-20-idle2")
                if tel_idle2["frameLo"] <= tel_pre["frameLo"]:
                    raise AssertionError(
                        f"[{profile}] Browser WASM telemetry frameLo stalled: {tel_pre['frameLo']} -> {tel_idle2['frameLo']}"
                    )

                # 2. Cross-layer 2C02 RGB palette parity (2..54 colors + non-empty RGB intersection!)
                c_info = probe_canvas_geometry(s)
                if not (2 <= c_info["distinct"] <= 54):
                    raise AssertionError(
                        f"[{profile}] Browser canvas distinct colors outside 2..54 NES 2C02 range: {c_info['distinct']}"
                    )
                shared_rgb = set(c_info["rgbColors"]) & wasm_rgb_set
                min_shared = min(2, len(wasm_rgb_set))
                if len(shared_rgb) < min_shared:
                    raise AssertionError(
                        f"[{profile}] Browser 2C02 RGB palette diverges from Node WASM: "
                        f"shared={len(shared_rgb)} < {min_shared} (browser={c_info['rgbColors'][:12]}, wasm={wasm_info['rgbPaletteSample'][:12]})"
                    )

                # 3. Call probe_audio_unlock_and_signal FIRST (fixes R1: checks pre-gesture suspension -> settled AC-RMS!)
                audio_res = probe_audio_unlock_and_signal(s)
                if audio_res["ac_rms"] <= 1e-4 or audio_res["ptp"] <= 1e-4 or audio_res["nan_count"] != 0:
                    raise AssertionError(f"[{profile}] Browser 2A03 AnalyserNode parity failed: {audio_res}")

                # 4. THEN verify real user input routes into live zelda.wasm telemetry (anchored to tel_pre!)
                probe_wasm_liveness_and_input_routing(s, baseline_tel=tel_pre)
                s.assert_zero_errors("T4-20")
                s.assert_no_coop_coep("T4-20")

    registry.define(
        id="T4-20",
        tier=4,
        features=[1, 2, 32, 33, 34, 36],
        area="T4",
        properties=["invariant"],
        profile="NAV-MEDIUM",
        title="Cross-Layer WASM <-> Dual-Mobile Browser (iPhone WebKit + Pixel 7 Chromium) 2C02/2A03 A/V Parity",
        run=t4_20,
    )

    def t4_21(ctx) -> None:
        with StaticWebServer(ctx.web_dir, mount_prefix="/zelda-blood", require_wasm=True) as srv:
            # Android Pixel 7 Portrait full journey + screenshot
            with ctx.matrix.open_session(
                "chromium_pixel7_portrait",
                init_scripts=[SYNTHETIC_POINTER_CAPTURE_BRIDGE, VIBRATE_SPY_INIT],
            ) as sp:
                wait_for_ready(sp, srv.base_url)
                probe_canvas_geometry(sp)
                probe_viewport_fit_and_no_overlap(sp)
                probe_touch_targets_ge_44(sp)
                probe_pwa_metadata(sp, srv.base_url)
                probe_sw_registered_by_app(sp, expected_scope=srv.base_url)
                probe_audio_unlock_and_signal(sp)
                probe_dpad_slide_and_multitouch(sp)
                probe_vibrate_guard(sp)
                probe_ghost_finger_reset(sp)
                probe_quicksave_and_reload(sp, srv.base_url)
                probe_wasm_liveness_and_input_routing(sp)
                capture_and_verify_profile_screenshot(sp, ctx.artifacts_dir, "pixel7_portrait.png")
                sp.assert_zero_errors("T4-21-portrait")
                sp.assert_no_coop_coep("T4-21-portrait")

            # Android Pixel 7 Landscape (863x360) full journey + screenshot
            with ctx.matrix.open_session(
                "chromium_pixel7_landscape",
                init_scripts=[SYNTHETIC_POINTER_CAPTURE_BRIDGE, RAF_VIRTUAL_CLOCK_HARNESS],
            ) as sl:
                wait_for_ready(sl, srv.base_url)
                probe_canvas_geometry(sl)
                probe_viewport_fit_and_no_overlap(sl)
                probe_touch_targets_ge_44(sl)
                probe_dpad_slide_and_multitouch(sl)
                probe_promotion_120hz_and_dt_clamp(sl)
                probe_wasm_liveness_and_input_routing(sl)
                capture_and_verify_profile_screenshot(sl, ctx.artifacts_dir, "pixel7_landscape.png")
                sl.assert_zero_errors("T4-21-landscape")
                sl.assert_no_coop_coep("T4-21-landscape")

            if srv.out_of_prefix_requests:
                raise AssertionError(f"T4-21 Android /zelda-blood/ escaped prefix: {srv.out_of_prefix_requests}")

    registry.define(
        id="T4-21",
        tier=4,
        features=[34, 35, 36, 37, 10],
        area="T4",
        properties=["liveness"],
        title="Android Pixel 7 (Chromium Mobile) Full Portrait & Landscape Journey + pixel7_portrait/landscape.png",
        run=t4_21,
    )
