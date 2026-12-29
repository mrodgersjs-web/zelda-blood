"""Layer 3 Opaque-Box Contract #5 Probes for Dual-Mobile (iPhone 15 Pro WebKit + Android Pixel 7 Chromium) & Desktop.

Strictly interacts via DOM selectors, CSS computed styles, Pointer/Touch/Keyboard/Gamepad APIs,
localStorage keys, window.__zeldaAudioAnalyser, and read-only window.__zeldaDebug.
"""

from __future__ import annotations

import base64
import json
import math
import re
import time
import urllib.parse
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from tests.e2e.lib.browser_harness import PageSession, make_seed_corrupt_sram_init_script
from tests.e2e.lib.sram_verify import (
    corrupt_sram_crc_bytes,
    decode_and_verify_sram_b64,
    extract_and_verify_zsave_bytes,
    save_and_verify_png,
    verify_sram_bytes,
)

REQUIRED_CONTROLS = (
    "#dpad",
    "#btn-a",
    "#btn-b",
    "#btn-start",
    "#btn-select",
    "#btn-quicksave",
)

UTILITY_CONTROLS = (
    "#btn-mute",
    "#btn-save-export",
    "#btn-aspect",
    "#btn-controls-toggle",
)

ALL_TOUCH_CONTROLS = REQUIRED_CONTROLS + UTILITY_CONTROLS

PROFILE_SCREENSHOT_NAMES = {
    "webkit_iphone_portrait": "iphone15pro_portrait.png",
    "webkit_iphone_landscape": "iphone15pro_landscape.png",
    "chromium_pixel7_portrait": "pixel7_portrait.png",
    "chromium_pixel7_landscape": "pixel7_landscape.png",
}

CONTRACT5_CONTROL_ATTRS: dict[str, tuple[str, str]] = {
    "#dpad": ("data-control", "dpad"),
    "#btn-a": ("data-button", "a"),
    "#btn-b": ("data-button", "b"),
    "#btn-start": ("data-button", "start"),
    "#btn-select": ("data-button", "select"),
    "#btn-quicksave": ("data-button", "quicksave"),
}

JS_COMMENT_OR_STR_RE = re.compile(
    r"""('(?:\\.|[^'\\])*'|"(?:\\.|[^"\\])*"|`(?:\\.|[^`\\])*`)|//[^\n]*|/\*[\s\S]*?\*/"""
)
ROOT_ABS_ASSET_RE = re.compile(
    r"""(['"`])/(index\.html|styles\.css|app\.js|wasm-engine\.js|input\.js|audio\.js|persistence\.js|zelda\.wasm|audio-worklet\.js|manifest\.webmanifest|sw\.js|icons/[^'"`]*)"""
)
SW_ADDALL_INLINE_RE = re.compile(r"""\baddAll\s*\(\s*\[([\s\S]*?)\]""")
SW_ADDALL_IDENT_RE = re.compile(r"""\baddAll\s*\(\s*([A-Za-z_$][\w$]*)\s*\)""")
BARE_ROOT_ITEM_RE = re.compile(r"""(?:^|[\[,])\s*(['"`])/\1\s*(?=[,\]]|$)""")


def _strip_js_comments(src: str) -> str:
    return JS_COMMENT_OR_STR_RE.sub(lambda m: m.group(1) if m.group(1) is not None else " ", src)


def wait_for_ready(session: PageSession, url: str, timeout_ms: int = 12000) -> dict[str, Any]:
    page = session.page
    page.goto(url, wait_until="domcontentloaded", timeout=timeout_ms)
    page.wait_for_function(
        "() => Boolean(window.__zeldaDebug && typeof window.__zeldaDebug.isReady === 'function' && window.__zeldaDebug.isReady())",
        timeout=timeout_ms,
    )
    return page.evaluate(
        """() => ({
            ready: window.__zeldaDebug.isReady(),
            frameCount: window.__zeldaDebug.getFrameCount(),
            audioState: window.__zeldaDebug.getAudioState(),
            inputMask: window.__zeldaDebug.getInputMask(),
            telemetry: window.__zeldaDebug.getTelemetry ? window.__zeldaDebug.getTelemetry() : null,
        })"""
    )


def assert_server_served_asset(
    request_log: list[dict[str, Any]],
    *,
    exact_path: str | None = None,
    path_suffix: str | None = None,
    expected_status: int = 200,
    mime_substring: str | None = None,
    label: str = "asset",
) -> dict[str, Any]:
    for entry in request_log:
        req_path = urllib.parse.urlsplit(entry["path"]).path
        matched = (
            (exact_path is not None and req_path == exact_path)
            or (path_suffix is not None and req_path.endswith(path_suffix))
        )
        if matched and entry["status"] == expected_status:
            if mime_substring and mime_substring.lower() not in str(entry.get("content_type", "")).lower():
                raise AssertionError(
                    f"{label}: matched {req_path} HTTP {expected_status} but wrong Content-Type "
                    f"{entry.get('content_type')!r} (expected {mime_substring!r})"
                )
            return entry
    raise AssertionError(
        f"{label}: expected request exact={exact_path!r} suffix={path_suffix!r} status={expected_status} "
        f"not found in server log ({[(r['path'], r['status']) for r in request_log]})"
    )


# ---------------------------------------------------------------------------
# Probe Group 1 — Canvas Geometry, Pixel Art & Aspect Toggle
# ---------------------------------------------------------------------------

def probe_canvas_geometry(session: PageSession) -> dict[str, Any]:
    info = session.page.evaluate(
        """() => {
            const c = document.querySelector('#game-canvas');
            if (!c) return { missing: true };
            const rect = c.getBoundingClientRect();
            const cs = getComputedStyle(c);
            let distinct = 0;
            let variance = 0;
            let nonBlack = 0;
            let rgbColors = [];
            try {
                const ctx = c.getContext('2d');
                const img = ctx.getImageData(0, 0, c.width, c.height).data;
                const set = new Set();
                let sum = 0;
                let sumSq = 0;
                const total = c.width * c.height;
                for (let i = 0; i < img.length; i += 4) {
                    const rgb = (img[i] << 16) | (img[i + 1] << 8) | img[i + 2];
                    set.add(rgb);
                    if (rgb !== 0) nonBlack++;
                    const luma = 0.299 * img[i] + 0.587 * img[i + 1] + 0.114 * img[i + 2];
                    sum += luma;
                    sumSq += luma * luma;
                }
                distinct = set.size;
                rgbColors = Array.from(set).slice(0, 64);
                const mean = sum / total;
                variance = Math.max(0, sumSq / total - mean * mean);
            } catch (e) {
                return { readError: String(e) };
            }
            return {
                missing: false,
                width: c.width,
                height: c.height,
                cssW: rect.width,
                cssH: rect.height,
                left: rect.left,
                top: rect.top,
                right: rect.right,
                bottom: rect.bottom,
                innerW: window.innerWidth,
                innerH: window.innerHeight,
                imageRendering: cs.imageRendering,
                distinct,
                rgbColors,
                variance,
                nonBlack,
            };
        }"""
    )
    if info.get("missing"):
        raise AssertionError(f"[{session.profile}] Missing #game-canvas")
    if info.get("readError"):
        raise AssertionError(f"[{session.profile}] Cannot read #game-canvas pixels: {info['readError']}")
    if info["width"] != 256 or info["height"] != 240:
        raise AssertionError(
            f"[{session.profile}] Expected canvas 256x240, got {info['width']}x{info['height']}"
        )
    allowed_ir = {"pixelated", "crisp-edges", "-webkit-optimize-contrast"}
    if info["imageRendering"] not in allowed_ir:
        raise AssertionError(
            f"[{session.profile}] Expected pixelated image-rendering, got {info['imageRendering']!r}"
        )
    if info["cssW"] <= 0 or info["cssH"] <= 0:
        raise AssertionError(f"[{session.profile}] Canvas has zero display size: {info['cssW']}x{info['cssH']}")
    if info["right"] > info["innerW"] + 2 or info["bottom"] > info["innerH"] + 2:
        raise AssertionError(
            f"[{session.profile}] Canvas overflows viewport ({info['right']}x{info['bottom']} vs {info['innerW']}x{info['innerH']})"
        )
    if info["distinct"] < 2 or info["variance"] <= 0.5:
        raise AssertionError(
            f"[{session.profile}] Canvas appears blank (distinct={info['distinct']}, variance={info['variance']:.3f})"
        )
    return info


def probe_aspect_toggle(session: PageSession) -> dict[str, float]:
    page = session.page
    ratio_a = page.evaluate(
        "() => { const r = document.querySelector('#game-canvas').getBoundingClientRect(); return r.width / r.height; }"
    )
    f_before = page.evaluate("() => window.__zeldaDebug.getFrameCount()")
    btn = page.locator("#btn-aspect")
    if session.profile == "chromium_desktop":
        btn.click()
    else:
        btn.tap()
    page.wait_for_timeout(80)
    ratio_b = page.evaluate(
        "() => { const r = document.querySelector('#game-canvas').getBoundingClientRect(); return r.width / r.height; }"
    )
    f_after = page.evaluate("() => window.__zeldaDebug.getFrameCount()")
    if f_after < f_before:
        raise AssertionError(f"[{session.profile}] #btn-aspect reset frame counter ({f_before} -> {f_after})")
    if abs(ratio_b - ratio_a) < 0.12:
        raise AssertionError(
            f"[{session.profile}] #btn-aspect did not toggle 256:240 vs 4:3 aspect ratio ({ratio_a:.3f} -> {ratio_b:.3f})"
        )
    # Toggle back and verify return to original ratio.
    if session.profile == "chromium_desktop":
        btn.click()
    else:
        btn.tap()
    page.wait_for_timeout(80)
    ratio_c = page.evaluate(
        "() => { const r = document.querySelector('#game-canvas').getBoundingClientRect(); return r.width / r.height; }"
    )
    if abs(ratio_c - ratio_a) > 0.06:
        raise AssertionError(
            f"[{session.profile}] #btn-aspect second tap failed to restore aspect ({ratio_a:.3f} vs {ratio_c:.3f})"
        )
    return {"initial": ratio_a, "toggled": ratio_b, "restored": ratio_c}


# ---------------------------------------------------------------------------
# Probe Group 2 — 100dvh Viewport Fit, Touch Targets >= 44px & Zero Overlap
# ---------------------------------------------------------------------------

def probe_no_iphone_backdrop_blur(session: PageSession) -> None:
    """opengame-mobile: forbid live backdrop-filter: blur() over #game-canvas on iPhone WebKit."""
    offenders = session.page.evaluate(
        """() => {
            const canvas = document.querySelector('#game-canvas');
            if (!canvas) return [];
            const cRect = canvas.getBoundingClientRect();
            const out = [];
            for (const el of document.querySelectorAll('*')) {
                const cs = getComputedStyle(el);
                if (cs.display === 'none' || cs.visibility === 'hidden' || parseFloat(cs.opacity) === 0) continue;
                const bfStd = (cs.backdropFilter && cs.backdropFilter !== 'none') ? cs.backdropFilter : '';
                const bfWebkit = (cs.webkitBackdropFilter && cs.webkitBackdropFilter !== 'none') ? cs.webkitBackdropFilter : '';
                const bf = bfStd.toLowerCase().includes('blur(')
                    ? bfStd
                    : (bfWebkit.toLowerCase().includes('blur(') ? bfWebkit : '');
                if (!bf) continue;
                const r = el.getBoundingClientRect();
                if (r.width <= 0 || r.height <= 0) continue;
                const ox = Math.max(0, Math.min(cRect.right, r.right) - Math.max(cRect.left, r.left));
                const oy = Math.max(0, Math.min(cRect.bottom, r.bottom) - Math.max(cRect.top, r.top));
                if (ox * oy > 0 || el.contains(canvas)) {
                    out.push({ tag: el.tagName, id: el.id || '', backdropFilter: bf });
                }
            }
            return out;
        }"""
    )
    if offenders:
        raise AssertionError(
            f"[{session.profile}] opengame-mobile violation: backdrop-filter: blur() over #game-canvas: {offenders}"
        )


def probe_viewport_fit_and_no_overlap(session: PageSession) -> dict[str, Any]:
    data = session.page.evaluate(
        """(selectors) => {
            const docEl = document.documentElement;
            const innerW = window.innerWidth;
            const innerH = window.innerHeight;
            const scrollW = docEl.scrollWidth;
            const scrollH = docEl.scrollHeight;
            const vpMeta = document.querySelector('meta[name="viewport"]')?.getAttribute('content') || '';
            const canvas = document.querySelector('#game-canvas');
            const cRect = canvas ? canvas.getBoundingClientRect() : null;

            const isVisible = (el) => {
                if (!el) return false;
                const cs = getComputedStyle(el);
                if (cs.display === 'none' || cs.visibility === 'hidden' || parseFloat(cs.opacity) === 0) return false;
                const r = el.getBoundingClientRect();
                return r.width > 0 && r.height > 0;
            };

            const rects = {};
            for (const sel of selectors) {
                const el = document.querySelector(sel);
                if (el && isVisible(el)) {
                    const r = el.getBoundingClientRect();
                    rects[sel] = { left: r.left, top: r.top, right: r.right, bottom: r.bottom, w: r.width, h: r.height };
                }
            }
            return {
                innerW, innerH, scrollW, scrollH, vpMeta,
                canvas: cRect ? { left: cRect.left, top: cRect.top, right: cRect.right, bottom: cRect.bottom, w: cRect.width, h: cRect.height } : null,
                rects,
            };
        }""",
        list(ALL_TOUCH_CONTROLS),
    )
    if "width=device-width" not in data["vpMeta"] or "viewport-fit=cover" not in data["vpMeta"]:
        raise AssertionError(f"[{session.profile}] Missing viewport-fit=cover meta: {data['vpMeta']!r}")
    if data["scrollW"] > data["innerW"] + 1:
        raise AssertionError(
            f"[{session.profile}] Horizontal overflow: scrollWidth={data['scrollW']} > innerWidth={data['innerW']}"
        )
    if data["scrollH"] > data["innerH"] + 2:
        raise AssertionError(
            f"[{session.profile}] Vertical 100dvh overflow: scrollHeight={data['scrollH']} > innerHeight={data['innerH']}"
        )
    c = data["canvas"]
    if not c:
        raise AssertionError(f"[{session.profile}] Missing #game-canvas")

    def overlap_area(a: dict[str, float], b: dict[str, float]) -> float:
        ox = max(0.0, min(a["right"], b["right"]) - max(a["left"], b["left"]))
        oy = max(0.0, min(a["bottom"], b["bottom"]) - max(a["top"], b["top"]))
        return ox * oy

    for sel, r in data["rects"].items():
        area = overlap_area(c, r)
        if area > 1.0:
            raise AssertionError(
                f"[{session.profile}] Control {sel} overlaps #game-canvas (area={area:.1f} px^2, c={c}, r={r})"
            )
        if r["right"] > data["innerW"] + 2 or r["bottom"] > data["innerH"] + 2 or r["left"] < -2 or r["top"] < -2:
            raise AssertionError(
                f"[{session.profile}] Control {sel} clipped outside viewport {data['innerW']}x{data['innerH']}: {r}"
            )

    vis_sels = [s for s in ALL_TOUCH_CONTROLS if s in data["rects"]]
    for i in range(len(vis_sels)):
        for j in range(i + 1, len(vis_sels)):
            a, b = vis_sels[i], vis_sels[j]
            area = overlap_area(data["rects"][a], data["rects"][b])
            if area > 1.0:
                raise AssertionError(
                    f"[{session.profile}] Controls {a} and {b} overlap (area={area:.1f} px^2)"
                )
    if session.browser_engine == "webkit":
        probe_no_iphone_backdrop_blur(session)
    return data


def probe_touch_targets_ge_44(session: PageSession) -> dict[str, Any]:
    results = session.page.evaluate(
        """(selectors) => {
            const parsePx = (v) => {
                if (!v || v === 'auto' || v === 'none') return 0;
                const n = parseFloat(v);
                return Number.isFinite(n) ? n : 0;
            };
            const effUserSelect = (cs) =>
                (cs.userSelect === 'none' || cs.webkitUserSelect === 'none')
                    ? 'none'
                    : (cs.userSelect || cs.webkitUserSelect || '');
            const out = {};
            for (const sel of selectors) {
                const el = document.querySelector(sel);
                if (!el) { out[sel] = { missing: true }; continue; }
                const cs = getComputedStyle(el);
                const visible = cs.display !== 'none' && cs.visibility !== 'hidden' && parseFloat(cs.opacity) > 0;
                const r = el.getBoundingClientRect();
                const after = getComputedStyle(el, '::after');
                const hasActiveAfter = Boolean(
                    after &&
                    after.content &&
                    after.content !== 'none' &&
                    after.content !== 'normal' &&
                    after.pointerEvents !== 'none' &&
                    after.display !== 'none' &&
                    after.visibility !== 'hidden'
                );
                const afterW = hasActiveAfter ? parsePx(after.width) : 0;
                const afterH = hasActiveAfter ? parsePx(after.height) : 0;
                const effW = Math.max(r.width, afterW);
                const effH = Math.max(r.height, afterH);
                const label = (el.getAttribute('aria-label') || el.textContent || '').trim();
                const touchAction = cs.touchAction || '';
                const userSelect = effUserSelect(cs);
                const dataControl = el.getAttribute('data-control') || '';
                const dataButton = el.getAttribute('data-button') || '';
                out[sel] = {
                    missing: false, visible, w: r.width, h: r.height, effW, effH,
                    label, touchAction, userSelect, dataControl, dataButton,
                };
            }
            return out;
        }""",
        list(ALL_TOUCH_CONTROLS),
    )
    for sel in REQUIRED_CONTROLS:
        info = results[sel]
        if info.get("missing") or not info.get("visible"):
            raise AssertionError(f"[{session.profile}] Required mobile control missing/hidden: {sel}")
    for sel, (attr_name, expected_val) in CONTRACT5_CONTROL_ATTRS.items():
        info = results[sel]
        actual = info["dataControl"] if attr_name == "data-control" else info["dataButton"]
        if actual != expected_val:
            raise AssertionError(
                f"[{session.profile}] Contract #5 attribute mismatch on {sel}: "
                f"expected {attr_name}={expected_val!r}, got {actual!r}"
            )
    for sel, info in results.items():
        if info.get("missing") or not info.get("visible"):
            continue
        if info["effW"] < 43.5 or info["effH"] < 43.5:
            raise AssertionError(
                f"[{session.profile}] Touch target {sel} below WCAG 44x44 CSS px: {info['effW']:.1f}x{info['effH']:.1f}"
            )
        if not info["label"]:
            raise AssertionError(f"[{session.profile}] Interactive control {sel} missing accessible name/aria-label")
    return results


# ---------------------------------------------------------------------------
# Probe Group 3 & 4 — Cross-Platform PWA Metadata & /zelda-blood/ Subpath
# ---------------------------------------------------------------------------

def assert_sw_js_clean(session: PageSession, base_url: str) -> str:
    sw_url = urllib.parse.urljoin(base_url, "./sw.js")
    swr = session.context.request.get(sw_url)
    ctype = swr.headers.get("content-type", "")
    if swr.status != 200 or "javascript" not in ctype.lower():
        raise AssertionError(
            f"[{session.profile}] ./sw.js invalid: HTTP {swr.status} Content-Type={ctype!r}"
        )
    sw_text = swr.text()
    clean_sw = _strip_js_comments(sw_text)
    bad_matches = [m.group(0) for m in ROOT_ABS_ASSET_RE.finditer(clean_sw)]
    for m in SW_ADDALL_INLINE_RE.finditer(clean_sw):
        if BARE_ROOT_ITEM_RE.search(m.group(1)):
            bad_matches.append("'/' in addAll([...])")
    for m in SW_ADDALL_IDENT_RE.finditer(clean_sw):
        ident = m.group(1)
        decl_re = re.compile(rf"""\b(?:const|let|var)\s+{re.escape(ident)}\s*=\s*\[([\s\S]*?)\]""")
        for dm in decl_re.finditer(clean_sw):
            if BARE_ROOT_ITEM_RE.search(dm.group(1)):
                bad_matches.append(f"'/' in {ident} passed to addAll({ident})")
    if bad_matches:
        raise AssertionError(
            f"[{session.profile}] ./sw.js contains root-absolute asset paths incompatible with subpath Pages: {bad_matches}"
        )
    return sw_text


def probe_pwa_metadata(session: PageSession, base_url: str) -> dict[str, Any]:
    meta = session.page.evaluate(
        """() => ({
            viewport: document.querySelector('meta[name="viewport"]')?.getAttribute('content') || '',
            appleCapable: document.querySelector('meta[name="apple-mobile-web-app-capable"]')?.getAttribute('content') || '',
            appleBar: document.querySelector('meta[name="apple-mobile-web-app-status-bar-style"]')?.getAttribute('content') || '',
            themeColor: document.querySelector('meta[name="theme-color"]')?.getAttribute('content') || '',
            manifestHref: document.querySelector('link[rel="manifest"]')?.getAttribute('href') || '',
            appleIconHref: document.querySelector('link[rel="apple-touch-icon"]')?.getAttribute('href') || '',
        })"""
    )
    if meta["appleCapable"].lower() != "yes":
        raise AssertionError(f"[{session.profile}] Missing apple-mobile-web-app-capable=yes: {meta}")
    if not meta["appleBar"]:
        raise AssertionError(f"[{session.profile}] Missing apple-mobile-web-app-status-bar-style")
    if not meta["themeColor"]:
        raise AssertionError(f"[{session.profile}] Missing <meta name='theme-color'>")
    if not meta["manifestHref"] or meta["manifestHref"].startswith("/"):
        raise AssertionError(
            f"[{session.profile}] Manifest href must be relative for subpath Pages: {meta['manifestHref']!r}"
        )
    if not meta["appleIconHref"] or meta["appleIconHref"].startswith("/"):
        raise AssertionError(
            f"[{session.profile}] apple-touch-icon href must be relative: {meta['appleIconHref']!r}"
        )

    # Fetch manifest.webmanifest, apple-touch-icon, sw.js, and all manifest icons via browser context.
    req = session.context.request
    manifest_url = urllib.parse.urljoin(base_url, meta["manifestHref"])
    m_resp = req.get(manifest_url)
    if m_resp.status != 200:
        raise AssertionError(f"[{session.profile}] Failed fetching manifest {manifest_url}: HTTP {m_resp.status}")
    manifest = json.loads(m_resp.text())
    if not manifest.get("name") or not manifest.get("short_name"):
        raise AssertionError(f"[{session.profile}] Manifest missing name/short_name: {manifest}")
    if manifest.get("display") not in ("standalone", "fullscreen"):
        raise AssertionError(f"[{session.profile}] Manifest display must be standalone/fullscreen: {manifest.get('display')}")
    start_url = manifest.get("start_url", "")
    if not start_url or start_url.startswith("/"):
        raise AssertionError(f"[{session.profile}] Manifest start_url must be relative (not root '/'): {start_url!r}")
    scope = manifest.get("scope")
    if scope is not None and (not isinstance(scope, str) or not scope or scope.startswith("/")):
        raise AssertionError(
            f"[{session.profile}] Manifest scope must be relative (not root '/'): {scope!r}"
        )

    icons = manifest.get("icons", [])
    sizes_found = set()
    for icon in icons:
        src = icon.get("src", "")
        if not src or src.startswith("/"):
            raise AssertionError(f"[{session.profile}] Manifest icon src must be relative: {src!r}")
        icon_url = urllib.parse.urljoin(manifest_url, src)
        ir = req.get(icon_url)
        if ir.status != 200 or len(ir.body()) < 64:
            raise AssertionError(f"[{session.profile}] Manifest icon broken: {icon_url} HTTP {ir.status}")
        for s in str(icon.get("sizes", "")).split():
            sizes_found.add(s)
    if "192x192" not in sizes_found or "512x512" not in sizes_found:
        raise AssertionError(f"[{session.profile}] Android PWA requires 192x192 and 512x512 icons, found {sizes_found}")

    apple_url = urllib.parse.urljoin(base_url, meta["appleIconHref"])
    ar = req.get(apple_url)
    if ar.status != 200 or len(ar.body()) < 64:
        raise AssertionError(f"[{session.profile}] apple-touch-icon broken: {apple_url} HTTP {ar.status}")

    assert_sw_js_clean(session, base_url)

    return {"manifest": manifest, "icon_sizes": sorted(sizes_found)}


# ---------------------------------------------------------------------------
# Probe Group 5 & 6 — Multi-Touch D-Pad Slide, Hysteresis, Ghost-Finger, KB & Gamepad
# ---------------------------------------------------------------------------

def probe_dpad_slide_and_multitouch(session: PageSession) -> dict[str, int]:
    page = session.page
    geom = page.evaluate(
        """() => {
            const box = (sel) => {
                const r = document.querySelector(sel).getBoundingClientRect();
                return { cx: r.left + r.width / 2, cy: r.top + r.height / 2, r: Math.min(r.width, r.height) / 2 };
            };
            return { dpad: box('#dpad'), a: box('#btn-a'), b: box('#btn-b') };
        }"""
    )
    d = geom["dpad"]
    a = geom["a"]
    b = geom["b"]
    off = d["r"] * 0.65

    # 1. Center deadzone -> (mask & 0xF0) === 0
    page.evaluate(
        "([cx, cy]) => window.__dispatchSyntheticPointer('pointerdown', '#dpad', { pointerId: 1001, isPrimary: true, clientX: cx, clientY: cy })",
        [d["cx"], d["cy"]],
    )
    dead_mask = page.evaluate("() => window.__zeldaDebug.getInputMask()")
    if (dead_mask & 0xF0) != 0:
        raise AssertionError(f"[{session.profile}] D-pad center deadzone leaked direction bits: 0x{dead_mask:02x}")

    # 2. Slide UP -> RIGHT -> DOWN -> LEFT without lifting (pointerId 1001)
    steps = [
        ("UP", d["cx"], d["cy"] - off, 0x10),
        ("RIGHT", d["cx"] + off, d["cy"], 0x80),
        ("DOWN", d["cx"], d["cy"] + off, 0x20),
        ("LEFT", d["cx"] - off, d["cy"], 0x40),
        ("RIGHT2", d["cx"] + off, d["cy"], 0x80),
    ]
    observed: dict[str, int] = {"deadzone": dead_mask}
    for name, px, py, expected_dir in steps:
        page.evaluate(
            "([x, y]) => window.__dispatchSyntheticPointer('pointermove', '#dpad', { pointerId: 1001, isPrimary: true, clientX: x, clientY: y })",
            [px, py],
        )
        # <= 1 frame latency: check on next animation frame immediately.
        mask = page.evaluate(
            "() => new Promise(res => requestAnimationFrame(() => res(window.__zeldaDebug.getInputMask())))"
        )
        observed[name] = mask
        if (mask & 0xF0) != expected_dir:
            raise AssertionError(
                f"[{session.profile}] D-pad slide {name}: expected dir 0x{expected_dir:02x}, got mask 0x{mask:02x}"
            )

    # 3. Simultaneous multi-touch: keep D-pad RIGHT (1001), press A (1002) and B (1003)
    page.evaluate(
        "([x, y]) => window.__dispatchSyntheticPointer('pointerdown', '#btn-a', { pointerId: 1002, isPrimary: false, clientX: x, clientY: y })",
        [a["cx"], a["cy"]],
    )
    page.evaluate(
        "([x, y]) => window.__dispatchSyntheticPointer('pointerdown', '#btn-b', { pointerId: 1003, isPrimary: false, clientX: x, clientY: y })",
        [b["cx"], b["cy"]],
    )
    combo_mask = page.evaluate("() => window.__zeldaDebug.getInputMask()")
    observed["right_a_b"] = combo_mask
    if (combo_mask & 0x83) != 0x83:
        raise AssertionError(
            f"[{session.profile}] Simultaneous multi-touch RIGHT+A+B expected 0x83, got 0x{combo_mask:02x}"
        )

    # Release ONLY A (1002) -> RIGHT+B (0x82) remains held!
    page.evaluate(
        "([x, y]) => window.__dispatchSyntheticPointer('pointerup', '#btn-a', { pointerId: 1002, isPrimary: false, clientX: x, clientY: y })",
        [a["cx"], a["cy"]],
    )
    after_a_up = page.evaluate("() => window.__zeldaDebug.getInputMask()")
    observed["after_a_up"] = after_a_up
    if (after_a_up & 0x83) != 0x82:
        raise AssertionError(
            f"[{session.profile}] Releasing A while holding D-pad+B expected 0x82, got 0x{after_a_up:02x}"
        )

    # Release B (1003) and D-pad (1001) -> 0x00
    page.evaluate(
        "([x, y]) => window.__dispatchSyntheticPointer('pointerup', '#btn-b', { pointerId: 1003, isPrimary: false, clientX: x, clientY: y })",
        [b["cx"], b["cy"]],
    )
    page.evaluate(
        "([x, y]) => window.__dispatchSyntheticPointer('pointerup', '#dpad', { pointerId: 1001, isPrimary: true, clientX: x, clientY: y })",
        [d["cx"] + off, d["cy"]],
    )
    final_mask = page.evaluate("() => window.__zeldaDebug.getInputMask()")
    observed["released"] = final_mask
    if final_mask != 0:
        raise AssertionError(f"[{session.profile}] Expected 0x00 after lifting all touches, got 0x{final_mask:02x}")
    return observed


def probe_dpad_hysteresis(session: PageSession) -> None:
    page = session.page
    d = page.evaluate(
        "() => { const r = document.querySelector('#dpad').getBoundingClientRect(); return { cx: r.left + r.width/2, cy: r.top + r.height/2, r: Math.min(r.width, r.height)/2 }; }"
    )
    rad = d["r"] * 0.7
    # Engage RIGHT at 0 deg
    page.evaluate(
        "([x, y]) => window.__dispatchSyntheticPointer('pointerdown', '#dpad', { pointerId: 1010, isPrimary: true, clientX: x, clientY: y })",
        [d["cx"] + rad, d["cy"]],
    )
    # Move to 46 deg (just past 45 deg diagonal: |dy|/|dx| = tan(46) ~= 1.035 < 1.12 hysteresis -> should hold RIGHT!)
    ang46 = math.radians(46)
    page.evaluate(
        "([x, y]) => window.__dispatchSyntheticPointer('pointermove', '#dpad', { pointerId: 1010, isPrimary: true, clientX: x, clientY: y })",
        [d["cx"] + rad * math.cos(ang46), d["cy"] - rad * math.sin(ang46)],
    )
    m46 = page.evaluate("() => window.__zeldaDebug.getInputMask()")
    if (m46 & 0xF0) != 0x80:
        raise AssertionError(f"[{session.profile}] 45-deg hysteresis failed to hold RIGHT at 46 deg: mask=0x{m46:02x}")
    # Move cleanly past hysteresis threshold to 60 deg -> switches cleanly to UP (0x10)
    ang60 = math.radians(60)
    page.evaluate(
        "([x, y]) => window.__dispatchSyntheticPointer('pointermove', '#dpad', { pointerId: 1010, isPrimary: true, clientX: x, clientY: y })",
        [d["cx"] + rad * math.cos(ang60), d["cy"] - rad * math.sin(ang60)],
    )
    m60 = page.evaluate("() => window.__zeldaDebug.getInputMask()")
    page.evaluate(
        "([x, y]) => window.__dispatchSyntheticPointer('pointerup', '#dpad', { pointerId: 1010, isPrimary: true, clientX: x, clientY: y })",
        [d["cx"], d["cy"]],
    )
    if (m60 & 0xF0) != 0x10:
        raise AssertionError(f"[{session.profile}] Expected clean switch to UP at 60 deg: mask=0x{m60:02x}")


def probe_ghost_finger_reset(session: PageSession) -> None:
    page = session.page
    geom = page.evaluate(
        """() => {
            const box = (sel) => {
                const r = document.querySelector(sel).getBoundingClientRect();
                return { cx: r.left + r.width / 2, cy: r.top + r.height / 2, r: Math.min(r.width, r.height) / 2 };
            };
            return { dpad: box('#dpad'), a: box('#btn-a') };
        }"""
    )
    d, a = geom["dpad"], geom["a"]

    def hold_right_and_a(pid_base: int) -> None:
        page.evaluate(
            "([x, y, pid]) => window.__dispatchSyntheticPointer('pointerdown', '#dpad', { pointerId: pid, isPrimary: true, clientX: x, clientY: y })",
            [d["cx"] + d["r"] * 0.65, d["cy"], pid_base],
        )
        page.evaluate(
            "([x, y, pid]) => window.__dispatchSyntheticPointer('pointerdown', '#btn-a', { pointerId: pid, isPrimary: false, clientX: x, clientY: y })",
            [a["cx"], a["cy"], pid_base + 1],
        )
        m = page.evaluate("() => window.__zeldaDebug.getInputMask()")
        if (m & 0x81) != 0x81:
            raise AssertionError(f"[{session.profile}] Setup failed to engage RIGHT+A (0x81), got 0x{m:02x}")

    # (a) pointercancel
    hold_right_and_a(1020)
    page.evaluate(
        "([x, y]) => { window.__dispatchSyntheticPointer('pointercancel', '#dpad', { pointerId: 1020, clientX: x, clientY: y }); window.__dispatchSyntheticPointer('pointercancel', '#btn-a', { pointerId: 1021, clientX: x, clientY: y }); }",
        [d["cx"], d["cy"]],
    )
    m_cancel = page.evaluate("() => window.__zeldaDebug.getInputMask()")
    if m_cancel != 0:
        raise AssertionError(f"[{session.profile}] Ghost finger stuck after pointercancel: mask=0x{m_cancel:02x}")

    # (b) standalone lostpointercapture (NO pointercancel / pointerup)
    hold_right_and_a(1025)
    page.evaluate(
        "([x, y]) => { "
        "window.__dispatchSyntheticPointer('lostpointercapture', '#dpad', { pointerId: 1025, clientX: x, clientY: y }); "
        "window.__dispatchSyntheticPointer('lostpointercapture', '#btn-a', { pointerId: 1026, clientX: x, clientY: y }); "
        "}",
        [d["cx"], d["cy"]],
    )
    m_lpc = page.evaluate("() => window.__zeldaDebug.getInputMask()")
    if m_lpc != 0:
        raise AssertionError(f"[{session.profile}] Ghost finger stuck after standalone lostpointercapture: mask=0x{m_lpc:02x}")

    # (c) visibilitychange (hidden)
    hold_right_and_a(1030)
    page.evaluate(
        """() => {
            Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
            Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
            document.dispatchEvent(new Event('visibilitychange'));
        }"""
    )
    m_vis = page.evaluate("() => window.__zeldaDebug.getInputMask()")
    # Restore visible state
    page.evaluate(
        """() => {
            Object.defineProperty(document, 'hidden', { configurable: true, get: () => false });
            Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' });
            document.dispatchEvent(new Event('visibilitychange'));
        }"""
    )
    if m_vis != 0:
        raise AssertionError(f"[{session.profile}] Ghost finger stuck after visibilitychange(hidden): mask=0x{m_vis:02x}")

    # (d) window.blur
    hold_right_and_a(1040)
    page.evaluate("() => window.dispatchEvent(new Event('blur'))")
    m_blur = page.evaluate("() => window.__zeldaDebug.getInputMask()")
    if m_blur != 0:
        raise AssertionError(f"[{session.profile}] Ghost finger stuck after window.blur: mask=0x{m_blur:02x}")


def probe_vibrate_guard(session: PageSession) -> dict[str, Any]:
    """Inspect window.__vibrateSpy injected by VIBRATE_SPY_INIT (iOS absent-safe + Android valid patterns)."""
    spy = session.page.evaluate(
        "() => window.__vibrateSpy ? { hasVibrate: Boolean(window.__vibrateSpy.hasVibrate), calls: window.__vibrateSpy.getCalls() } : null"
    )
    if spy is None:
        raise AssertionError(f"[{session.profile}] VIBRATE_SPY_INIT missing window.__vibrateSpy")
    if not isinstance(spy.get("calls"), list):
        raise AssertionError(f"[{session.profile}] Invalid window.__vibrateSpy.calls payload: {spy!r}")
    if session.browser_engine == "webkit":
        if spy["hasVibrate"] or spy["calls"]:
            raise AssertionError(f"[{session.profile}] Unexpected navigator.vibrate on WebKit iOS: {spy!r}")
    elif spy["hasVibrate"]:
        for pat in spy["calls"]:
            if isinstance(pat, (int, float)):
                if pat < 0 or pat > 1000:
                    raise AssertionError(f"[{session.profile}] Out-of-range vibrate duration: {pat}")
            elif isinstance(pat, list):
                if any(not isinstance(x, (int, float)) or x < 0 or x > 1000 for x in pat):
                    raise AssertionError(f"[{session.profile}] Invalid vibrate pattern: {pat}")
            else:
                raise AssertionError(f"[{session.profile}] Invalid vibrate argument: {pat!r}")
    return spy


# ---------------------------------------------------------------------------
# Probe Group 7 — 120 Hz ProMotion / Android High-Refresh Pacing & +5000ms Clamp
# ---------------------------------------------------------------------------

def probe_promotion_120hz_and_dt_clamp(session: PageSession) -> dict[str, int]:
    page = session.page
    page.wait_for_function("() => window.__zeldaDebug.getFrameCount() >= 2", timeout=5000)
    res = page.evaluate(
        """async () => {
            window.__rafHarness.enable();
            await window.__rafHarness.waitReady(1000);
            // Prime 1 frame so lastTs synchronizes with virtual clock cleanly.
            window.__rafHarness.step(1000 / 60, 1);
            const f0 = window.__zeldaDebug.getFrameCount();
            // Drive 120 callbacks at 1000/120 ms = exact 1000 ms of simulated 120Hz ProMotion!
            window.__rafHarness.step(1000 / 120, 120);
            const f1 = window.__zeldaDebug.getFrameCount();
            // Drive 1 single +5000 ms background-tab spike -> must clamp <= 4 steps!
            window.__rafHarness.step(5000, 1);
            const f2 = window.__zeldaDebug.getFrameCount();
            // Drive negative dt (-100 ms) -> must advance 0 frames and never NaN/crash!
            window.__rafHarness.step(-100, 1);
            const f3 = window.__zeldaDebug.getFrameCount();
            window.__rafHarness.disable();
            return {
                delta120Hz: f1 - f0,
                deltaSpike: f2 - f1,
                deltaNegDt: f3 - f2,
            };
        }"""
    )
    if not (58 <= res["delta120Hz"] <= 62):
        raise AssertionError(
            f"[{session.profile}] 120Hz ProMotion pacing bug: expected 58..62 steps/sec, got {res['delta120Hz']}"
        )
    if not (1 <= res["deltaSpike"] <= 4):
        raise AssertionError(
            f"[{session.profile}] +5000ms dt spiral-of-death clamp failed: expected 1..4 steps, got {res['deltaSpike']}"
        )
    if res["deltaNegDt"] != 0:
        raise AssertionError(
            f"[{session.profile}] Negative dt stepped {res['deltaNegDt']} frames (expected 0)"
        )
    return res


# ---------------------------------------------------------------------------
# Probe Group 8 — Cross-Platform Web Audio Unlock, Signal Proof, Mute, Interrupted
# ---------------------------------------------------------------------------

def probe_live_ac_audio_signal(
    session: PageSession,
    *,
    settle_ms: int = 140,
    window_gap_ms: int = 70,
    required_windows: int = 2,
    max_attempts: int = 18,
    min_ac_rms: float = 1e-4,
    min_ptp: float = 1e-4,
    min_zcr: int = 4,
    label: str = "audio-signal",
) -> dict[str, Any]:
    """Measure true bipolar AC-RMS, min/max, ptp, raw trueZcr, [-1, 1] bounds, and 0 NaNs across >=2 settled windows.

    Waiting >=140ms flushes any 2048-sample (42.7ms @ 48kHz) turn-on step transient completely out of
    window.__zeldaAudioAnalyser, while bipolarity (min < -minAcRms && max > minAcRms) + fftSize-scaled
    raw trueZcr >= effMinZcr (4 at fftSize=2048, 1 at fftSize=256)
    mathematically defeats unipolar DC-locked audio even under AudioWorklet ring-buffer underruns.
    """
    res = session.page.evaluate(
        """(cfg) => new Promise((resolve) => {
            const analyser = window.__zeldaAudioAnalyser;
            if (!analyser) return resolve({ missing: true });
            const buf = new Float32Array(analyser.fftSize || 2048);
            const effMinZcr = Math.max(1, Math.min(cfg.minZcr, Math.floor((cfg.minZcr * buf.length) / 2048)));
            let attempts = 0;
            let consecutive = 0;
            let totalNan = 0;
            let totalInf = 0;
            let totalOor = 0;
            let last = { acRms: 0, rawRms: 0, dc: 0, min: 0, max: 0, ptp: 0, zcr: 0, trueZcr: 0, waveSample: [] };

            const sampleOnce = () => {
                analyser.getFloatTimeDomainData(buf);
                let sum = 0;
                let sumSq = 0;
                let mn = Infinity;
                let mx = -Infinity;
                let valid = 0;
                let nanC = 0;
                let infC = 0;
                let oorC = 0;
                for (let i = 0; i < buf.length; i++) {
                    const v = buf[i];
                    if (Number.isNaN(v)) { nanC++; continue; }
                    if (!Number.isFinite(v)) { infC++; continue; }
                    if (v < -1.0 || v > 1.0) oorC++;
                    sum += v;
                    sumSq += v * v;
                    if (v < mn) mn = v;
                    if (v > mx) mx = v;
                    valid++;
                }
                totalNan += nanC;
                totalInf += infC;
                totalOor += oorC;
                const dc = valid > 0 ? sum / valid : 0;
                const rawRms = valid > 0 ? Math.sqrt(sumSq / valid) : 0;
                let acSq = 0;
                let zcr = 0;
                let prevSign = 0;
                let trueZcr = 0;
                let prevTrueSign = 0;
                for (let i = 0; i < buf.length; i++) {
                    const v = buf[i];
                    if (!Number.isFinite(v)) continue;
                    const d = v - dc;
                    acSq += d * d;
                    const sign = d > 1e-5 ? 1 : (d < -1e-5 ? -1 : 0);
                    if (sign !== 0 && prevSign !== 0 && sign !== prevSign) zcr++;
                    if (sign !== 0) prevSign = sign;
                    const tSign = v > 1e-5 ? 1 : (v < -1e-5 ? -1 : 0);
                    if (tSign !== 0 && prevTrueSign !== 0 && tSign !== prevTrueSign) trueZcr++;
                    if (tSign !== 0) prevTrueSign = tSign;
                }
                const acRms = valid > 0 ? Math.sqrt(acSq / valid) : 0;
                const minVal = valid > 0 ? mn : 0;
                const maxVal = valid > 0 ? mx : 0;
                const ptp = valid > 0 ? (maxVal - minVal) : 0;
                const step = Math.max(1, Math.floor(buf.length / 64));
                const waveSample = [];
                for (let i = 0; i < buf.length && waveSample.length < 64; i += step) {
                    waveSample.push(Number.isFinite(buf[i]) ? buf[i] : 0);
                }
                last = { acRms, rawRms, dc, min: minVal, max: maxVal, ptp, zcr, trueZcr, waveSample };
                const windowOk = (
                    nanC === 0 && infC === 0 && oorC === 0 &&
                    minVal < -cfg.minAcRms && maxVal > cfg.minAcRms &&
                    acRms > cfg.minAcRms && ptp > cfg.minPtp &&
                    trueZcr >= effMinZcr
                );
                consecutive = windowOk ? (consecutive + 1) : 0;
                attempts++;
                if (consecutive >= cfg.requiredWindows || attempts >= cfg.maxAttempts) {
                    resolve({
                        missing: false,
                        consecutive,
                        attempts,
                        nanCount: totalNan,
                        infCount: totalInf,
                        outOfRange: totalOor,
                        acRms: last.acRms,
                        rawRms: last.rawRms,
                        dcOffset: last.dc,
                        min: last.min,
                        max: last.max,
                        ptp: last.ptp,
                        zcr: last.zcr,
                        trueZcr: last.trueZcr,
                        effMinZcr,
                        fftSize: buf.length,
                        waveSample: last.waveSample,
                    });
                } else {
                    setTimeout(sampleOnce, cfg.windowGapMs);
                }
            };
            setTimeout(sampleOnce, cfg.settleMs);
        })""",
        {
            "settleMs": settle_ms,
            "windowGapMs": window_gap_ms,
            "requiredWindows": required_windows,
            "maxAttempts": max_attempts,
            "minAcRms": min_ac_rms,
            "minPtp": min_ptp,
            "minZcr": min_zcr,
        },
    )
    if res.get("missing"):
        raise AssertionError(f"[{session.profile}] {label}: missing window.__zeldaAudioAnalyser")
    if res["nanCount"] > 0 or res["infCount"] > 0 or res["outOfRange"] > 0:
        raise AssertionError(
            f"[{session.profile}] {label}: invalid audio samples "
            f"(nan={res['nanCount']}, inf={res['infCount']}, outOfRange={res['outOfRange']})"
        )
    if res["consecutive"] < required_windows:
        raise AssertionError(
            f"[{session.profile}] {label}: master bus silent or DC-locked "
            f"(acRms={res['acRms']:.6f}, rawRms={res['rawRms']:.6f}, dc={res['dcOffset']:.6f}, "
            f"min={res['min']:.6f}, max={res['max']:.6f}, ptp={res['ptp']:.6f}, "
            f"trueZcr={res['trueZcr']}/{res['effMinZcr']}, fft={res['fftSize']}, "
            f"zcr={res['zcr']}, consecutive={res['consecutive']}/{required_windows})"
        )
    return {
        "ac_rms": res["acRms"],
        "rms": res["rawRms"],
        "dc_offset": res["dcOffset"],
        "min": res["min"],
        "max": res["max"],
        "ptp": res["ptp"],
        "zcr": res["zcr"],
        "trueZcr": res["trueZcr"],
        "true_zcr": res["trueZcr"],
        "effMinZcr": res["effMinZcr"],
        "eff_min_zcr": res["effMinZcr"],
        "fft_size": res["fftSize"],
        "nan_count": res["nanCount"],
        "out_of_range": res["outOfRange"],
        "windows_passed": res["consecutive"],
        "wave_sample": res["waveSample"],
    }


def probe_audio_unlock_and_signal(session: PageSession, *, expect_audio_session_spy: bool = False) -> dict[str, Any]:
    page = session.page
    pre_state = page.evaluate("() => window.__zeldaDebug.getAudioState()")
    if pre_state not in ("uninitialized", "suspended"):
        raise AssertionError(
            f"[{session.profile}] Pre-gesture audioState must be 'uninitialized' or 'suspended', got {pre_state!r}"
        )
    pre_attr = (page.locator("#btn-mute").get_attribute("data-audio-state") or "").strip()
    if not pre_attr or pre_attr == "running":
        raise AssertionError(
            f"[{session.profile}] Pre-gesture #btn-mute[data-audio-state] invalid: {pre_attr!r}"
        )

    # Real user gesture unlocks Web Audio synchronously (never click hidden #btn-start on desktop!).
    if session.profile == "chromium_desktop":
        start_btn = page.locator("#btn-start")
        if start_btn.is_visible():
            start_btn.click()
        else:
            page.locator("#game-canvas").click()
            page.keyboard.press("Enter")
    else:
        page.locator("#btn-start").tap()

    page.wait_for_function("() => window.__zeldaDebug.getAudioState() === 'running'", timeout=4000)
    try:
        page.wait_for_function(
            "() => { const v = (document.querySelector('#btn-mute')?.getAttribute('data-audio-state') || '').trim(); return Boolean(v) && !['uninitialized', 'suspended', 'muted'].includes(v); }",
            timeout=1500,
        )
    except Exception:
        pass
    post_attr = (page.locator("#btn-mute").get_attribute("data-audio-state") or "").strip()
    if not post_attr or post_attr in ("uninitialized", "suspended", "muted"):
        raise AssertionError(
            f"[{session.profile}] Post-unlock #btn-mute[data-audio-state] did not update: {post_attr!r}"
        )
    audio_path = page.evaluate("() => window.__zeldaDebug.getAudioPath ? window.__zeldaDebug.getAudioPath() : ''")
    if expect_audio_session_spy:
        sets = page.evaluate("() => window.__audioSpy ? window.__audioSpy.getSessionSets() : []")
        if "playback" not in sets:
            raise AssertionError(
                f"[{session.profile}] Expected navigator.audioSession.type = 'playback', observed sets={sets}"
            )

    sig = probe_live_ac_audio_signal(session, label=f"audio-unlock:{session.profile}")
    return {
        "pre_state": pre_state,
        "post_state": "running",
        "pre_data_audio_state": pre_attr,
        "post_data_audio_state": post_attr,
        "audio_path": audio_path,
        **sig,
    }


def probe_mute_toggle(session: PageSession) -> dict[str, Any]:
    page = session.page
    mute_btn = page.locator("#btn-mute")

    def tap_mute():
        if session.profile == "chromium_desktop":
            mute_btn.click()
        else:
            mute_btn.tap()

    tap_mute()
    page.wait_for_timeout(150)
    pressed = mute_btn.get_attribute("aria-pressed")
    if pressed != "true":
        raise AssertionError(f"[{session.profile}] #btn-mute expected aria-pressed='true', got {pressed!r}")
    muted_attr = (mute_btn.get_attribute("data-audio-state") or "").strip()
    if not muted_attr:
        raise AssertionError(f"[{session.profile}] #btn-mute missing data-audio-state while muted")

    muted_stats = page.evaluate(
        """() => {
            const a = window.__zeldaAudioAnalyser;
            const buf = new Float32Array(a.fftSize || 2048);
            a.getFloatTimeDomainData(buf);
            let sum = 0, sumSq = 0, nanCount = 0, valid = 0;
            for (let i = 0; i < buf.length; i++) {
                const v = buf[i];
                if (!Number.isFinite(v)) { nanCount++; continue; }
                sum += v;
                sumSq += v * v;
                valid++;
            }
            const dc = valid > 0 ? sum / valid : 0;
            const rawRms = valid > 0 ? Math.sqrt(sumSq / valid) : 0;
            let acSq = 0;
            for (let i = 0; i < buf.length; i++) {
                const v = buf[i];
                if (!Number.isFinite(v)) continue;
                const d = v - dc;
                acSq += d * d;
            }
            const acRms = valid > 0 ? Math.sqrt(acSq / valid) : 0;
            return { rawRms, acRms, nanCount };
        }"""
    )
    if muted_stats["nanCount"] > 0:
        raise AssertionError(f"[{session.profile}] Master bus produced {muted_stats['nanCount']} NaNs while muted")
    if muted_stats["rawRms"] >= 1e-3 or muted_stats["acRms"] >= 1e-3:
        raise AssertionError(
            f"[{session.profile}] Master bus not silenced on mute "
            f"(rawRms={muted_stats['rawRms']:.6f}, acRms={muted_stats['acRms']:.6f})"
        )

    tap_mute()
    page.wait_for_timeout(180)
    unpressed = mute_btn.get_attribute("aria-pressed")
    if unpressed != "false":
        raise AssertionError(f"[{session.profile}] #btn-mute expected aria-pressed='false' after unmute, got {unpressed!r}")
    unmuted_attr = (mute_btn.get_attribute("data-audio-state") or "").strip()
    if not unmuted_attr or unmuted_attr in ("uninitialized", "suspended", "muted"):
        raise AssertionError(
            f"[{session.profile}] #btn-mute[data-audio-state] did not restore after unmute: {unmuted_attr!r}"
        )

    resumed = probe_live_ac_audio_signal(session, label=f"post-unmute:{session.profile}")
    return {
        "muted_rms": muted_stats["rawRms"],
        "unmuted_ac_rms": resumed["ac_rms"],
        "unmuted_rms": resumed["rms"],
        "unmuted_ptp": resumed["ptp"],
        "unmuted_min": resumed["min"],
        "unmuted_max": resumed["max"],
        "unmuted_true_zcr": resumed["trueZcr"],
    }


# ---------------------------------------------------------------------------
# Probe Group 9 — localStorage SRAM CRC32, Reload, Corrupt Backup, .zsave
# ---------------------------------------------------------------------------

def probe_quicksave_and_reload(session: PageSession, url: str) -> bytes:
    page = session.page
    btn = page.locator("#btn-quicksave")
    if session.profile == "chromium_desktop":
        btn.click()
    else:
        btn.tap()
    page.wait_for_function("() => Boolean(localStorage.getItem('zelda_blood_sram_v1'))", timeout=4000)
    b64_before = page.evaluate("() => localStorage.getItem('zelda_blood_sram_v1')")
    raw_before, _ = decode_and_verify_sram_b64(b64_before, label=f"{session.profile}:pre-reload")

    # If the quicksave tap triggered a global first-gesture audio unlock (e.g. ./audio-worklet.js),
    # wait for audio unlock + in-flight network requests to settle before reloading so WebKit
    # does not abort ./audio-worklet.js with 'Load request cancelled'.
    if page.evaluate(
        "() => Boolean(window.__zeldaDebug && window.__zeldaDebug.getAudioState && window.__zeldaDebug.getAudioState() !== 'uninitialized')"
    ):
        try:
            page.wait_for_function("() => window.__zeldaDebug.getAudioState() === 'running'", timeout=2500)
        except Exception:
            pass
    page.wait_for_load_state("networkidle", timeout=3000)

    page.reload(wait_until="domcontentloaded")
    page.wait_for_function("() => Boolean(window.__zeldaDebug && window.__zeldaDebug.isReady())", timeout=10000)
    b64_after = page.evaluate("() => localStorage.getItem('zelda_blood_sram_v1')")
    raw_after, _ = decode_and_verify_sram_b64(b64_after, label=f"{session.profile}:post-reload")
    if raw_after != raw_before:
        raise AssertionError(f"[{session.profile}] SRAM mutated unexpectedly across reload")
    return raw_after


def probe_zsave_roundtrip(session: PageSession, tmp_dir: Path) -> bytes:
    page = session.page
    btn = page.locator("#btn-save-export")
    with page.expect_download(timeout=5000) as dl_info:
        if session.profile == "chromium_desktop":
            btn.click()
        else:
            btn.tap()
    dl = dl_info.value
    zsave_path = tmp_dir / (dl.suggested_filename or "zelda_export.zsave")
    dl.save_as(str(zsave_path))
    exported_raw = zsave_path.read_bytes()
    exported_sram, _ = extract_and_verify_zsave_bytes(exported_raw, label=f"{session.profile}:zsave-export")

    # Clear localStorage and import the exported .zsave via #input-save-import
    page.evaluate("() => localStorage.removeItem('zelda_blood_sram_v1')")
    page.locator("#input-save-import").set_input_files(str(zsave_path))
    page.wait_for_function("() => Boolean(localStorage.getItem('zelda_blood_sram_v1'))", timeout=4000)
    restored_b64 = page.evaluate("() => localStorage.getItem('zelda_blood_sram_v1')")
    restored, _ = decode_and_verify_sram_b64(restored_b64, label=f"{session.profile}:zsave-import")
    if restored != exported_sram:
        raise AssertionError(f"[{session.profile}] Imported .zsave bytes did not match exported SRAM")
    return restored


def probe_corrupt_sram_backup(session: PageSession, url: str, corrupt_value: str) -> None:
    page = session.page
    if page.url != "about:blank":
        raise RuntimeError(
            "probe_corrupt_sram_backup requires a fresh unnavigated PageSession "
            "so corrupt SRAM is seeded strictly before app.js executes without calling page.reload()."
        )
    page.add_init_script(make_seed_corrupt_sram_init_script(corrupt_value))
    wait_for_ready(session, url)
    backup = page.evaluate("() => localStorage.getItem('zelda_blood_sram_corrupt_backup')")
    if backup != corrupt_value:
        raise AssertionError(
            f"[{session.profile}] Corrupt SRAM was not backed up to zelda_blood_sram_corrupt_backup (got {backup!r})"
        )
    live_val = page.evaluate("() => localStorage.getItem('zelda_blood_sram_v1')")
    if live_val == corrupt_value:
        raise AssertionError(
            f"[{session.profile}] Corrupt SRAM remained uncleaned inside zelda_blood_sram_v1"
        )
    if live_val is not None:
        decode_and_verify_sram_b64(live_val, label=f"{session.profile}:post-corrupt-clean-sram")


def probe_sw_registered_by_app(
    session: PageSession,
    *,
    expected_scope: str | None = None,
    timeout_ms: int = 4000,
) -> dict[str, Any]:
    """Assert the app ITSELF registered ./sw.js with exact scope without calling register() from tests."""
    page = session.page
    supported = page.evaluate(
        "() => Boolean(navigator && navigator.serviceWorker && typeof navigator.serviceWorker.getRegistrations === 'function')"
    )
    if not supported:
        raise AssertionError(f"[{session.profile}] navigator.serviceWorker unavailable (refusing silent pass)")

    base = expected_scope if expected_scope is not None else urllib.parse.urljoin(page.url, "./")
    norm_scope = base if base.endswith("/") else f"{base}/"
    expected_script = urllib.parse.urljoin(norm_scope, "./sw.js")

    deadline = time.monotonic() + timeout_ms / 1000.0
    regs: list[dict[str, Any]] = []
    while True:
        regs = page.evaluate(
            """async () => {
                const rs = await navigator.serviceWorker.getRegistrations();
                return rs.map((r) => ({
                    scope: r.scope || '',
                    script: (r.active || r.waiting || r.installing || {}).scriptURL || '',
                }));
            }"""
        )
        matched = [r for r in regs if r.get("script") == expected_script or str(r.get("script") or "").endswith("/sw.js")]
        if matched:
            reg = matched[0]
            if reg.get("script") != expected_script:
                raise AssertionError(
                    f"[{session.profile}] Service Worker scriptURL mismatch: expected {expected_script!r}, got {reg.get('script')!r}"
                )
            if reg.get("scope") != norm_scope:
                raise AssertionError(
                    f"[{session.profile}] Service Worker scope mismatch: expected {norm_scope!r}, got {reg.get('scope')!r}"
                )
            return {"supported": True, "registered": True, "scope": reg["scope"], "script": reg["script"], "scripts": regs}
        if time.monotonic() >= deadline:
            break
        page.wait_for_timeout(100)

    raise AssertionError(
        f"[{session.profile}] App did not register {expected_script} autonomously within {timeout_ms}ms (regs={regs})"
    )


def normalize_browser_telemetry(tel: Any, profile: str = "browser") -> dict[str, int]:
    """Normalize Contract #3/#5 getTelemetry() across snake_case, camelCase, or 16-word u32 array."""
    out: dict[str, int] | None = None
    if isinstance(tel, list) and len(tel) >= 16:
        out = {
            "mode": int(tel[0]),
            "screenId": int(tel[1]),
            "linkX": int(tel[3]),
            "linkY": int(tel[4]),
            "frameLo": int(tel[14]),
        }
    elif isinstance(tel, dict):
        if isinstance(tel.get("words"), list) and len(tel["words"]) >= 16:
            w = tel["words"]
            out = {
                "mode": int(w[0]),
                "screenId": int(w[1]),
                "linkX": int(w[3]),
                "linkY": int(w[4]),
                "frameLo": int(w[14]),
            }
        else:
            mode = tel.get("mode")
            screen_id = tel.get("screenId", tel.get("screen_id"))
            link_x = tel.get("linkX", tel.get("link_x"))
            link_y = tel.get("linkY", tel.get("link_y"))
            frame_lo = tel.get("frameLo", tel.get("frame_lo"))
            if mode is None or link_x is None or link_y is None or frame_lo is None:
                raise AssertionError(
                    f"[{profile}] __zeldaDebug.getTelemetry() missing Contract #3 fields (mode/link_x/link_y/frame_lo): {tel!r}"
                )
            out = {
                "mode": int(mode),
                "screenId": int(screen_id) if screen_id is not None else 0,
                "linkX": int(link_x),
                "linkY": int(link_y),
                "frameLo": int(frame_lo),
            }
    if out is None:
        raise AssertionError(f"[{profile}] __zeldaDebug.getTelemetry() returned unsupported shape: {tel!r}")
    if not (0 <= out["mode"] <= 16):
        raise AssertionError(f"[{profile}] Telemetry mode out of Contract #3 range 0..16: {out}")
    return out


def read_normalized_telemetry(session: PageSession, label: str = "telemetry") -> dict[str, int]:
    raw = session.page.evaluate(
        "() => { const t = window.__zeldaDebug && typeof window.__zeldaDebug.getTelemetry === 'function' ? window.__zeldaDebug.getTelemetry() : null; return ArrayBuffer.isView(t) ? Array.from(t) : t; }"
    )
    return normalize_browser_telemetry(raw, f"{session.profile}:{label}")


def probe_wasm_liveness_and_input_routing(
    session: PageSession,
    *,
    baseline_tel: dict[str, int] | None = None,
) -> dict[str, Any]:
    """Verify the browser shell genuinely routes input through live zelda.wasm telemetry & 256x240 RGBA pixels."""
    page = session.page

    def wait_frames(delta: int) -> None:
        cur = page.evaluate("() => window.__zeldaDebug.getFrameCount()")
        page.wait_for_function(
            "([prev, d]) => window.__zeldaDebug.getFrameCount() >= prev + d",
            arg=[cur, delta],
            timeout=2500,
        )

    page.wait_for_function("() => window.__zeldaDebug.getFrameCount() >= 1", timeout=2500)
    snap0 = page.evaluate(
        """() => {
            const c = document.querySelector('#game-canvas');
            const ctx = c.getContext('2d');
            const d = ctx.getImageData(0, 0, c.width, c.height).data;
            let hash = 2166136261 >>> 0;
            for (let i = 0; i < d.length; i += 4) {
                hash ^= d[i]; hash = Math.imul(hash, 16777619) >>> 0;
                hash ^= d[i + 1]; hash = Math.imul(hash, 16777619) >>> 0;
                hash ^= d[i + 2]; hash = Math.imul(hash, 16777619) >>> 0;
            }
            const rawTel = window.__zeldaDebug.getTelemetry ? window.__zeldaDebug.getTelemetry() : null;
            const tel = ArrayBuffer.isView(rawTel) ? Array.from(rawTel) : rawTel;
            return {
                frameCount: window.__zeldaDebug.getFrameCount(),
                tel,
                canvasHash: hash >>> 0,
            };
        }"""
    )
    t0 = normalize_browser_telemetry(snap0.get("tel"), session.profile)

    # Drive real START press (Title -> FileSelect/Overworld) + sustained RIGHT input using frame-based waits.
    if session.profile == "chromium_desktop":
        page.keyboard.down("Enter")
        try:
            wait_frames(2)
        finally:
            page.keyboard.up("Enter")
        wait_frames(2)
        page.keyboard.down("ArrowRight")
        try:
            wait_frames(6)
        finally:
            page.keyboard.up("ArrowRight")
    else:
        has_bridge = page.evaluate("() => typeof window.__dispatchSyntheticPointer === 'function'")
        if has_bridge:
            geom = page.evaluate(
                """() => {
                    const box = (sel) => {
                        const r = document.querySelector(sel).getBoundingClientRect();
                        return { cx: r.left + r.width / 2, cy: r.top + r.height / 2, r: Math.min(r.width, r.height) / 2 };
                    };
                    return { dpad: box('#dpad'), start: box('#btn-start') };
                }"""
            )
            st, dp = geom["start"], geom["dpad"]
            page.evaluate(
                "([x, y]) => window.__dispatchSyntheticPointer('pointerdown', '#btn-start', { pointerId: 1098, isPrimary: true, clientX: x, clientY: y })",
                [st["cx"], st["cy"]],
            )
            try:
                wait_frames(2)
            finally:
                page.evaluate(
                    "([x, y]) => window.__dispatchSyntheticPointer('pointerup', '#btn-start', { pointerId: 1098, isPrimary: true, clientX: x, clientY: y })",
                    [st["cx"], st["cy"]],
                )
            wait_frames(2)
            page.evaluate(
                "([x, y]) => window.__dispatchSyntheticPointer('pointerdown', '#dpad', { pointerId: 1099, isPrimary: true, clientX: x, clientY: y })",
                [dp["cx"] + dp["r"] * 0.7, dp["cy"]],
            )
            try:
                wait_frames(6)
            finally:
                page.evaluate(
                    "([x, y]) => window.__dispatchSyntheticPointer('pointerup', '#dpad', { pointerId: 1099, isPrimary: true, clientX: x, clientY: y })",
                    [dp["cx"] + dp["r"] * 0.7, dp["cy"]],
                )
        else:
            page.locator("#btn-start").tap()
            wait_frames(3)

    page.wait_for_function(
        "(prev) => window.__zeldaDebug.getFrameCount() > prev",
        arg=snap0["frameCount"],
        timeout=2500,
    )
    snap1 = page.evaluate(
        """() => {
            const c = document.querySelector('#game-canvas');
            const ctx = c.getContext('2d');
            const d = ctx.getImageData(0, 0, c.width, c.height).data;
            let hash = 2166136261 >>> 0;
            for (let i = 0; i < d.length; i += 4) {
                hash ^= d[i]; hash = Math.imul(hash, 16777619) >>> 0;
                hash ^= d[i + 1]; hash = Math.imul(hash, 16777619) >>> 0;
                hash ^= d[i + 2]; hash = Math.imul(hash, 16777619) >>> 0;
            }
            const rawTel = window.__zeldaDebug.getTelemetry ? window.__zeldaDebug.getTelemetry() : null;
            const tel = ArrayBuffer.isView(rawTel) ? Array.from(rawTel) : rawTel;
            return {
                frameCount: window.__zeldaDebug.getFrameCount(),
                tel,
                canvasHash: hash >>> 0,
            };
        }"""
    )

    if snap1["frameCount"] <= snap0["frameCount"]:
        raise AssertionError(
            f"[{session.profile}] Simulation frameCount stalled ({snap0['frameCount']} -> {snap1['frameCount']})"
        )
    t1 = normalize_browser_telemetry(snap1.get("tel"), session.profile)
    mode_changed = (t0["mode"] != t1["mode"]) or (
        baseline_tel is not None and baseline_tel["mode"] != t1["mode"]
    )
    pos_changed = (t0["linkX"] != t1["linkX"] or t0["linkY"] != t1["linkY"]) or (
        baseline_tel is not None
        and (baseline_tel["linkX"] != t1["linkX"] or baseline_tel["linkY"] != t1["linkY"])
    )
    tel_frame_advanced = t1["frameLo"] > t0["frameLo"]
    if not tel_frame_advanced:
        raise AssertionError(
            f"[{session.profile}] WASM telemetry frame_lo did not advance ({t0['frameLo']} -> {t1['frameLo']})"
        )
    if not (mode_changed or pos_changed):
        raise AssertionError(
            f"[{session.profile}] User START + RIGHT inputs caused zero WASM telemetry transition "
            f"(baseline={baseline_tel}, before={t0}, after={t1})"
        )
    return {
        "before": snap0,
        "after": snap1,
        "mode_changed": mode_changed,
        "pos_changed": pos_changed,
        "canvas_changed": snap0["canvasHash"] != snap1["canvasHash"],
    }


def make_bad_crc_b64(valid_raw: bytes) -> str:
    return base64.b64encode(corrupt_sram_crc_bytes(valid_raw)).decode("ascii")


# ---------------------------------------------------------------------------
# Probe Group 10 — Portrait & Landscape Hi-DPI PNG Screenshot Capture + Sidecar
# ---------------------------------------------------------------------------

def capture_and_verify_profile_screenshot(
    session: PageSession,
    artifacts_dir: Path | None = None,
    filename: str | None = None,
) -> dict[str, Any]:
    pre_frame = session.page.evaluate("() => window.__zeldaDebug.getFrameCount()")
    _ = read_normalized_telemetry(session, "pre-capture")
    session.page.wait_for_function(
        "(prev) => window.__zeldaDebug.getFrameCount() >= prev + 2",
        arg=pre_frame,
        timeout=2500,
    )
    post_frame = session.page.evaluate("() => window.__zeldaDebug.getFrameCount()")
    post_tel = read_normalized_telemetry(session, "post-capture")
    env_info = session.page.evaluate(
        """() => {
            const c = document.querySelector('#game-canvas');
            const r = c ? c.getBoundingClientRect() : null;
            return {
                audioState: window.__zeldaDebug.getAudioState(),
                dpr: window.devicePixelRatio || 1,
                canvasRect: r
                    ? { left: r.left, top: r.top, width: r.width, height: r.height }
                    : null,
            };
        }"""
    )
    if post_frame <= pre_frame:
        raise AssertionError(
            f"[{session.profile}] Refusing frozen capture: frameCount did not advance ({pre_frame} -> {post_frame})"
        )
    png_bytes = session.page.screenshot(type="png")
    fname = filename or PROFILE_SCREENSHOT_NAMES.get(session.profile, f"{session.profile}.png")
    out_path = (artifacts_dir / fname) if artifacts_dir is not None else None
    vp = session.page.viewport_size or {"width": 393, "height": 659}
    png_info = save_and_verify_png(
        png_bytes,
        out_path,
        expected_min_width=vp["width"],
        expected_min_height=vp["height"],
        min_bytes=2048,
        min_unique_colors=4,
        min_stdev=2.0,
        label=f"{session.profile}:{fname}",
    )
    meta = {
        "profile": session.profile,
        "browser_engine": session.browser_engine,
        "filename": fname,
        "url": session.page.url,
        "viewport": vp,
        "dpr": env_info["dpr"],
        "canvasRect": env_info["canvasRect"],
        "mode": post_tel["mode"],
        "screenId": post_tel["screenId"],
        "linkX": post_tel["linkX"],
        "linkY": post_tel["linkY"],
        "frameCount": post_frame,
        "frameDeltaDuringCapture": post_frame - pre_frame,
        "frameLo": post_tel["frameLo"],
        "audioState": env_info["audioState"],
        "pixelStats": {
            "width": png_info["width"],
            "height": png_info["height"],
            "bytes": png_info["bytes"],
            "unique_colors": png_info["unique_colors"],
            "luma_stdev": png_info["luma_stdev"],
        },
        "png": png_info,
        "capturedAtUtc": datetime.now(timezone.utc).isoformat(),
    }
    if out_path is not None:
        sidecar_path = out_path.with_suffix(".json")
        sidecar_path.write_text(json.dumps(meta, indent=2) + "\n", encoding="utf-8")
        png_info["sidecar_path"] = str(sidecar_path)
    return {
        **png_info,
        "mode": post_tel["mode"],
        "frameCount": post_frame,
        "profile": session.profile,
        "viewport": vp,
        "metadata": meta,
    }
