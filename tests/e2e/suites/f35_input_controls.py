"""Area 10 — Feature #35: Dual-Mobile Multi-Touch Virtual NES Gamepad, Keyboard & Gamepad API.
5 Tier 1 + 5 Tier 2 = 10 opaque-box Playwright tests across iPhone 15 Pro (WebKit),
Android Pixel 7 (Chromium Mobile), and Chromium Desktop.
"""

from __future__ import annotations

from tests.e2e.lib.browser_harness import (
    ALL_MOBILE_PROFILES,
    MOBILE_PORTRAIT_PROFILES,
    MOCK_GAMEPAD_INIT,
    SYNTHETIC_POINTER_CAPTURE_BRIDGE,
    VIBRATE_SPY_INIT,
)
from tests.e2e.lib.probes import (
    probe_dpad_hysteresis,
    probe_dpad_slide_and_multitouch,
    probe_ghost_finger_reset,
    probe_touch_targets_ge_44,
    probe_vibrate_guard,
    probe_wasm_liveness_and_input_routing,
    wait_for_ready,
)
from tests.e2e.suites import WebTestRegistry


def register_f35(registry: WebTestRegistry) -> None:
    def t1_f35_01(ctx) -> None:
        for profile in ALL_MOBILE_PROFILES:
            with ctx.matrix.open_session(profile) as s:
                wait_for_ready(s, ctx.root_url)
                probe_touch_targets_ge_44(s)
                s.assert_zero_errors("T1-F35-01")

    registry.define(
        id="T1-F35-01",
        tier=1,
        features=[35],
        area="A10",
        properties=["state"],
        title="WCAG >= 44x44 CSS px touch targets (incl. ::after) & aria-labels on ALL 4 iPhone & Pixel 7 viewports",
        run=t1_f35_01,
    )

    def t1_f35_02(ctx) -> None:
        for profile in MOBILE_PORTRAIT_PROFILES:
            with ctx.matrix.open_session(profile, init_scripts=[SYNTHETIC_POINTER_CAPTURE_BRIDGE]) as s:
                wait_for_ready(s, ctx.root_url)
                probe_dpad_slide_and_multitouch(s)
                s.assert_zero_errors("T1-F35-02")

    registry.define(
        id="T1-F35-02",
        tier=1,
        features=[35],
        area="A10",
        properties=["postcondition"],
        title="Continuous slide-tracking D-pad (UP->RIGHT->DOWN->LEFT) <= 1f latency on iPhone WebKit & Pixel 7 Chromium",
        run=t1_f35_02,
    )

    def t1_f35_03(ctx) -> None:
        for profile in MOBILE_PORTRAIT_PROFILES:
            with ctx.matrix.open_session(
                profile,
                init_scripts=[SYNTHETIC_POINTER_CAPTURE_BRIDGE, VIBRATE_SPY_INIT],
            ) as s:
                wait_for_ready(s, ctx.root_url)
                # Real unshimmed locator.tap() (< 1000 pointerId) routed to live WASM + simultaneous multi-touch.
                probe_wasm_liveness_and_input_routing(s)
                s.page.locator("#btn-a").tap()
                s.page.locator("#btn-b").tap()
                probe_dpad_slide_and_multitouch(s)
                probe_vibrate_guard(s)
                s.assert_zero_errors("T1-F35-03")

    registry.define(
        id="T1-F35-03",
        tier=1,
        features=[35],
        area="A10",
        properties=["postcondition"],
        title="Simultaneous multi-touch (D-pad + B + A = 0x83) + real locator.tap() + guarded vibrate on iPhone & Pixel 7",
        run=t1_f35_03,
    )

    def t1_f35_04(ctx) -> None:
        with ctx.matrix.open_session("chromium_desktop") as s:
            wait_for_ready(s, ctx.root_url)
            key_bits = [
                ("ArrowUp", 0x10),
                ("ArrowDown", 0x20),
                ("ArrowLeft", 0x40),
                ("ArrowRight", 0x80),
                ("KeyX", 0x01),
                ("KeyZ", 0x02),
                ("Enter", 0x08),
                ("ShiftLeft", 0x04),
            ]
            for key, bit in key_bits:
                s.page.keyboard.down(key)
                mask = s.page.evaluate("() => window.__zeldaDebug.getInputMask()")
                if (mask & bit) != bit:
                    s.page.keyboard.up(key)
                    raise AssertionError(f"[desktop] Key {key} down expected bit 0x{bit:02x}, got 0x{mask:02x}")
                s.page.keyboard.up(key)
                mask_up = s.page.evaluate("() => window.__zeldaDebug.getInputMask()")
                if (mask_up & bit) != 0:
                    raise AssertionError(f"[desktop] Key {key} up failed to clear bit 0x{bit:02x}, got 0x{mask_up:02x}")
            # Verify #btn-controls-toggle toggles virtual gamepad visibility cleanly BOTH ways.
            vis_before = s.page.locator("#dpad").is_visible()
            s.page.locator("#btn-controls-toggle").click()
            s.page.wait_for_timeout(60)
            vis_after = s.page.locator("#dpad").is_visible()
            if vis_after == vis_before:
                raise AssertionError(f"[desktop] #btn-controls-toggle first click did not toggle #dpad ({vis_before})")
            s.page.locator("#btn-controls-toggle").click()
            s.page.wait_for_timeout(60)
            vis_restored = s.page.locator("#dpad").is_visible()
            if vis_restored != vis_before:
                raise AssertionError(
                    f"[desktop] #btn-controls-toggle second click did not restore #dpad ({vis_before} -> {vis_after} -> {vis_restored})"
                )
            s.assert_zero_errors("T1-F35-04")

    registry.define(
        id="T1-F35-04",
        tier=1,
        features=[35],
        area="A10",
        properties=["postcondition"],
        title="Desktop Keyboard maps all 8 $4016 NES bits and #btn-controls-toggle toggles virtual gamepad",
        run=t1_f35_04,
    )

    def t1_f35_05(ctx) -> None:
        with ctx.matrix.open_session("chromium_desktop", init_scripts=[MOCK_GAMEPAD_INIT]) as s:
            wait_for_ready(s, ctx.root_url)
            # Test standard gamepad buttons (0=A, 2=B, 8=Select, 9=Start, 12..15=D-pad) + left stick axes.
            checks = [
                ("setButton(0, true)", 0x01),
                ("setButton(2, true)", 0x02),
                ("setButton(8, true)", 0x04),
                ("setButton(9, true)", 0x08),
                ("setButton(15, true)", 0x80),
                ("setAxes(-0.9, 0)", 0x40),
                ("setAxes(0, -0.9)", 0x10),
            ]
            for call_js, bit in checks:
                s.page.evaluate(f"() => {{ window.__mockGamepad.reset(); window.__mockGamepad.{call_js}; }}")
                s.page.wait_for_timeout(45)
                mask = s.page.evaluate("() => window.__zeldaDebug.getInputMask()")
                if (mask & bit) != bit:
                    raise AssertionError(f"[gamepad] {call_js} expected bit 0x{bit:02x}, got 0x{mask:02x}")
            s.page.evaluate("() => window.__mockGamepad.reset()")
            s.page.wait_for_timeout(45)
            reset_mask = s.page.evaluate("() => window.__zeldaDebug.getInputMask()")
            if reset_mask != 0:
                raise AssertionError(f"[gamepad] reset() did not clear input mask: 0x{reset_mask:02x}")
            s.assert_zero_errors("T1-F35-05")

    registry.define(
        id="T1-F35-05",
        tier=1,
        features=[35],
        area="A10",
        properties=["postcondition"],
        title="Web Gamepad API maps standard Bluetooth controller buttons & analog stick axes into $4016 bitmask",
        run=t1_f35_05,
    )

    def t2_f35_01(ctx) -> None:
        for profile in MOBILE_PORTRAIT_PROFILES:
            with ctx.matrix.open_session(profile, init_scripts=[SYNTHETIC_POINTER_CAPTURE_BRIDGE]) as s:
                wait_for_ready(s, ctx.root_url)
                probe_ghost_finger_reset(s)
                s.assert_zero_errors("T2-F35-01")

    registry.define(
        id="T2-F35-01",
        tier=2,
        features=[35],
        area="A10",
        properties=["invariant"],
        title="[Edge #25a] Ghost-finger reset on pointercancel / lostpointercapture clears mask === 0 on iPhone & Pixel 7",
        run=t2_f35_01,
    )

    def t2_f35_02(ctx) -> None:
        # Desktop: blur + visibilitychange + careless-player resize/blur/chord stress.
        with ctx.matrix.open_session("chromium_desktop") as s:
            wait_for_ready(s, ctx.root_url)
            s.page.keyboard.down("ArrowRight")
            s.page.keyboard.down("KeyX")
            m_pre = s.page.evaluate("() => window.__zeldaDebug.getInputMask()")
            if (m_pre & 0x81) != 0x81:
                s.page.keyboard.up("ArrowRight")
                s.page.keyboard.up("KeyX")
                raise AssertionError(f"[desktop] Expected RIGHT+A (0x81) before blur, got 0x{m_pre:02x}")
            s.page.evaluate("() => window.dispatchEvent(new Event('blur'))")
            mask = s.page.evaluate("() => window.__zeldaDebug.getInputMask()")
            s.page.keyboard.up("ArrowRight")
            s.page.keyboard.up("KeyX")
            if mask != 0:
                raise AssertionError(f"[desktop] Keyboard stuck after window.blur: mask=0x{mask:02x}")

            s.page.keyboard.down("ArrowLeft")
            s.page.keyboard.down("KeyZ")
            m_pre2 = s.page.evaluate("() => window.__zeldaDebug.getInputMask()")
            if (m_pre2 & 0x42) != 0x42:
                s.page.keyboard.up("ArrowLeft")
                s.page.keyboard.up("KeyZ")
                raise AssertionError(f"[desktop] Expected LEFT+B (0x42) before visibilitychange, got 0x{m_pre2:02x}")
            s.page.evaluate(
                """() => {
                    Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
                    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
                    document.dispatchEvent(new Event('visibilitychange'));
                }"""
            )
            mask_vis = s.page.evaluate("() => window.__zeldaDebug.getInputMask()")
            s.page.evaluate(
                """() => {
                    Object.defineProperty(document, 'hidden', { configurable: true, get: () => false });
                    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' });
                    document.dispatchEvent(new Event('visibilitychange'));
                }"""
            )
            s.page.keyboard.up("ArrowLeft")
            s.page.keyboard.up("KeyZ")
            if mask_vis != 0:
                raise AssertionError(f"[desktop] Keyboard stuck after visibilitychange(hidden): mask=0x{mask_vis:02x}")

            # Careless-player chord + rapid resize + blur/hide stress
            chord = ("ArrowUp", "ArrowLeft", "ArrowRight", "KeyX", "KeyZ")
            for k in chord:
                s.page.keyboard.down(k)
            s.page.set_viewport_size({"width": 640, "height": 480})
            s.page.wait_for_timeout(40)
            s.page.set_viewport_size({"width": 1280, "height": 800})
            s.page.evaluate(
                """() => {
                    window.dispatchEvent(new Event('blur'));
                    Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
                    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
                    document.dispatchEvent(new Event('visibilitychange'));
                    Object.defineProperty(document, 'hidden', { configurable: true, get: () => false });
                    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' });
                    document.dispatchEvent(new Event('visibilitychange'));
                }"""
            )
            for k in chord:
                s.page.keyboard.up(k)
            if s.page.evaluate("() => window.__zeldaDebug.getInputMask()") != 0:
                raise AssertionError("[desktop] Input leaked after careless-player chord/resize/blur stress")
            f0 = s.page.evaluate("() => window.__zeldaDebug.getFrameCount()")
            s.page.wait_for_function(
                "(prev) => window.__zeldaDebug.getFrameCount() > prev",
                arg=f0,
                timeout=2500,
            )
            f1 = s.page.evaluate("() => window.__zeldaDebug.getFrameCount()")
            if not s.page.evaluate("() => window.__zeldaDebug.isReady()") or f1 <= f0:
                raise AssertionError(f"[desktop] Loop stalled after careless-player stress ({f0} -> {f1})")
            s.assert_zero_errors("T2-F35-02-desktop")

        # Mobile: explicit blur + visibilitychange + mid-hold orientation flip careless-player stress
        for profile in MOBILE_PORTRAIT_PROFILES:
            with ctx.matrix.open_session(profile, init_scripts=[SYNTHETIC_POINTER_CAPTURE_BRIDGE]) as s:
                wait_for_ready(s, ctx.root_url)
                geom = s.page.evaluate(
                    """() => {
                        const box = (sel) => {
                            const r = document.querySelector(sel).getBoundingClientRect();
                            return { cx: r.left + r.width / 2, cy: r.top + r.height / 2, r: Math.min(r.width, r.height) / 2 };
                        };
                        return { dpad: box('#dpad'), a: box('#btn-a'), b: box('#btn-b') };
                    }"""
                )
                d, a, b = geom["dpad"], geom["a"], geom["b"]
                # 1. window.blur clears held RIGHT + A
                s.page.evaluate(
                    "([dx, dy, ax, ay]) => { "
                    "window.__dispatchSyntheticPointer('pointerdown', '#dpad', { pointerId: 1050, isPrimary: true, clientX: dx, clientY: dy }); "
                    "window.__dispatchSyntheticPointer('pointerdown', '#btn-a', { pointerId: 1051, isPrimary: false, clientX: ax, clientY: ay }); "
                    "}",
                    [d["cx"] + d["r"] * 0.65, d["cy"], a["cx"], a["cy"]],
                )
                if (s.page.evaluate("() => window.__zeldaDebug.getInputMask()") & 0x81) != 0x81:
                    raise AssertionError(f"[{profile}] Failed to engage RIGHT+A before blur")
                s.page.evaluate("() => window.dispatchEvent(new Event('blur'))")
                m_blur = s.page.evaluate("() => window.__zeldaDebug.getInputMask()")
                if m_blur != 0:
                    raise AssertionError(f"[{profile}] Touch stuck after window.blur: 0x{m_blur:02x}")

                # 2. visibilitychange(hidden) clears held UP + B
                s.page.evaluate(
                    "([dx, dy, bx, by]) => { "
                    "window.__dispatchSyntheticPointer('pointerdown', '#dpad', { pointerId: 1052, isPrimary: true, clientX: dx, clientY: dy }); "
                    "window.__dispatchSyntheticPointer('pointerdown', '#btn-b', { pointerId: 1053, isPrimary: false, clientX: bx, clientY: by }); "
                    "}",
                    [d["cx"], d["cy"] - d["r"] * 0.65, b["cx"], b["cy"]],
                )
                if (s.page.evaluate("() => window.__zeldaDebug.getInputMask()") & 0x12) != 0x12:
                    raise AssertionError(f"[{profile}] Failed to engage UP+B before visibilitychange")
                s.page.evaluate(
                    """() => {
                        Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
                        Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
                        document.dispatchEvent(new Event('visibilitychange'));
                    }"""
                )
                m_vis = s.page.evaluate("() => window.__zeldaDebug.getInputMask()")
                s.page.evaluate(
                    """() => {
                        Object.defineProperty(document, 'hidden', { configurable: true, get: () => false });
                        Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' });
                        document.dispatchEvent(new Event('visibilitychange'));
                    }"""
                )
                if m_vis != 0:
                    raise AssertionError(f"[{profile}] Touch stuck after visibilitychange(hidden): 0x{m_vis:02x}")

                # 3. Mobile careless-player stress: multi-touch chord + orientation flip + blur + hide
                orig_vp = s.page.viewport_size or {"width": 393, "height": 659}
                land_vp = {"width": 852, "height": 393} if "iphone" in profile else {"width": 863, "height": 360}
                s.page.evaluate(
                    "([dx, dy, ax, ay, bx, by]) => { "
                    "window.__dispatchSyntheticPointer('pointerdown', '#dpad', { pointerId: 1054, isPrimary: true, clientX: dx, clientY: dy }); "
                    "window.__dispatchSyntheticPointer('pointerdown', '#btn-a', { pointerId: 1055, isPrimary: false, clientX: ax, clientY: ay }); "
                    "window.__dispatchSyntheticPointer('pointerdown', '#btn-b', { pointerId: 1056, isPrimary: false, clientX: bx, clientY: by }); "
                    "}",
                    [d["cx"] + d["r"] * 0.65, d["cy"], a["cx"], a["cy"], b["cx"], b["cy"]],
                )
                s.page.set_viewport_size(land_vp)
                s.page.wait_for_timeout(40)
                s.page.set_viewport_size(orig_vp)
                s.page.evaluate(
                    """() => {
                        window.dispatchEvent(new Event('blur'));
                        Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
                        Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
                        document.dispatchEvent(new Event('visibilitychange'));
                        Object.defineProperty(document, 'hidden', { configurable: true, get: () => false });
                        Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' });
                        document.dispatchEvent(new Event('visibilitychange'));
                    }"""
                )
                if s.page.evaluate("() => window.__zeldaDebug.getInputMask()") != 0:
                    raise AssertionError(f"[{profile}] Input stuck after mobile rotation/blur/hide stress")
                mf0 = s.page.evaluate("() => window.__zeldaDebug.getFrameCount()")
                s.page.wait_for_function(
                    "(prev) => window.__zeldaDebug.getFrameCount() > prev",
                    arg=mf0,
                    timeout=2500,
                )
                mf1 = s.page.evaluate("() => window.__zeldaDebug.getFrameCount()")
                if mf1 <= mf0:
                    raise AssertionError(f"[{profile}] Loop stalled after mobile stress ({mf0} -> {mf1})")
                s.assert_zero_errors(f"T2-F35-02-{profile}")

    registry.define(
        id="T2-F35-02",
        tier=2,
        features=[35],
        area="A10",
        properties=["invariant"],
        title="System interruption (window.blur & visibilitychange) unconditionally zeroes held inputs on Desktop & Mobile",
        run=t2_f35_02,
    )

    def t2_f35_03(ctx) -> None:
        for profile in MOBILE_PORTRAIT_PROFILES:
            with ctx.matrix.open_session(profile, init_scripts=[SYNTHETIC_POINTER_CAPTURE_BRIDGE]) as s:
                wait_for_ready(s, ctx.root_url)
                probe_dpad_hysteresis(s)
                s.assert_zero_errors("T2-F35-03")

    registry.define(
        id="T2-F35-03",
        tier=2,
        features=[35],
        area="A10",
        properties=["invariant"],
        title="D-pad center deadzone & 45-degree diagonal hysteresis prevent axis chatter on iPhone & Pixel 7",
        run=t2_f35_03,
    )

    def t2_f35_04(ctx) -> None:
        with ctx.matrix.open_session("chromium_desktop", init_scripts=[MOCK_GAMEPAD_INIT]) as s:
            wait_for_ready(s, ctx.root_url)
            # Prove individual Left responds non-zero, then Left+Right cancels strictly to 0 (Neutral SOCD)!
            s.page.keyboard.down("ArrowLeft")
            m_l = s.page.evaluate("() => window.__zeldaDebug.getInputMask()")
            if (m_l & 0x40) != 0x40:
                s.page.keyboard.up("ArrowLeft")
                raise AssertionError(f"Expected ArrowLeft bit 0x40 before SOCD, got 0x{m_l:02x}")
            s.page.keyboard.down("ArrowRight")
            m_h = s.page.evaluate("() => window.__zeldaDebug.getInputMask()")
            s.page.keyboard.up("ArrowLeft")
            s.page.keyboard.up("ArrowRight")
            if (m_h & 0xC0) != 0:
                raise AssertionError(f"Keyboard Horizontal Neutral SOCD failed (expected 0x00, got 0x{m_h:02x})")

            # Prove individual Up responds non-zero, then Up+Gamepad DOWN cancels strictly to 0 (Neutral SOCD)!
            s.page.keyboard.down("ArrowUp")
            m_u = s.page.evaluate("() => window.__zeldaDebug.getInputMask()")
            if (m_u & 0x10) != 0x10:
                s.page.keyboard.up("ArrowUp")
                raise AssertionError(f"Expected ArrowUp bit 0x10 before SOCD, got 0x{m_u:02x}")
            s.page.evaluate("() => window.__mockGamepad.setButton(13, true)")  # DOWN
            s.page.wait_for_timeout(45)
            m_v = s.page.evaluate("() => window.__zeldaDebug.getInputMask()")
            s.page.keyboard.up("ArrowUp")
            s.page.evaluate("() => window.__mockGamepad.reset()")
            if (m_v & 0x30) != 0:
                raise AssertionError(f"Cross-source Vertical Neutral SOCD failed (expected 0x00, got 0x{m_v:02x})")
            s.assert_zero_errors("T2-F35-04")

    registry.define(
        id="T2-F35-04",
        tier=2,
        features=[35],
        area="A10",
        properties=["invariant"],
        title="Cross-source Neutral SOCD cancellation (Keyboard + Gamepad) zeroes opposing axes (0xC0->0, 0x30->0)",
        run=t2_f35_04,
    )

    def t2_f35_05(ctx) -> None:
        for profile in MOBILE_PORTRAIT_PROFILES:
            with ctx.matrix.open_session(profile, init_scripts=[VIBRATE_SPY_INIT]) as s:
                wait_for_ready(s, ctx.root_url)
                css_info = s.page.evaluate(
                    """() => {
                        const c = document.querySelector('#game-canvas');
                        const d = document.querySelector('#dpad');
                        const a = document.querySelector('#btn-a');
                        const b = document.querySelector('#btn-b');
                        const cc = getComputedStyle(c);
                        const cd = getComputedStyle(d);
                        const ca = getComputedStyle(a);
                        const cb = getComputedStyle(b);
                        const effUserSelect = (cs) =>
                            (cs.userSelect === 'none' || cs.webkitUserSelect === 'none')
                                ? 'none'
                                : (cs.userSelect || cs.webkitUserSelect || '');
                        return {
                            cTouch: cc.touchAction,
                            dTouch: cd.touchAction,
                            aTouch: ca.touchAction,
                            bTouch: cb.touchAction,
                            dSel: effUserSelect(cd),
                            aSel: effUserSelect(ca),
                            bSel: effUserSelect(cb),
                            selected: String(window.getSelection() || ''),
                        };
                    }"""
                )
                if (
                    css_info["cTouch"] != "none"
                    or css_info["dTouch"] != "none"
                    or css_info["aTouch"] != "none"
                    or css_info["bTouch"] != "none"
                ):
                    raise AssertionError(
                        f"[{profile}] Expected touch-action: none on #game-canvas, #dpad, #btn-a, #btn-b; got {css_info}"
                    )
                if css_info["dSel"] != "none" or css_info["aSel"] != "none" or css_info["bSel"] != "none":
                    raise AssertionError(f"[{profile}] Expected user-select: none on controls, got {css_info}")
                s.page.locator("#btn-a").tap()
                s.page.locator("#btn-b").tap()
                sel_after = s.page.evaluate("() => String(window.getSelection() || '')")
                if sel_after != "":
                    raise AssertionError(f"[{profile}] Unexpected text selection after taps: {sel_after!r}")
                probe_vibrate_guard(s)
                s.assert_zero_errors("T2-F35-05")

    registry.define(
        id="T2-F35-05",
        tier=2,
        features=[35],
        area="A10",
        properties=["invariant"],
        title="[Edge #25b] touch-action:none, user-select:none, 0 selection, & guarded navigator.vibrate on iOS & Android",
        run=t2_f35_05,
    )
