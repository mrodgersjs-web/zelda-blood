"""Layer 3 5-Profile Cross-Platform Browser Matrix (iPhone WebKit + Android Pixel 7 Chromium + Desktop)
and Composable Opt-In Init Scripts.

Handles all empirical WebKit/Chromium quirks verified on this VM:
- Strips `default_browser_type` from `p.devices[...]` descriptors.
- Fresh isolated `BrowserContext` per test session (zero localStorage / SW / Audio leakage).
- Scopes `SYNTHETIC_POINTER_CAPTURE_BRIDGE` strictly to `pointerId >= 1000` so real `locator.tap()`
  pointers (< 1000) remain 100% unshimmed.
- Automatic `console_errors`, `page_errors`, `failed_requests`, and COOP/COEP header monitors.
"""

from __future__ import annotations

import json
import os
from dataclasses import dataclass, field
from typing import Any

from playwright.sync_api import Browser, BrowserContext, Page, Playwright, sync_playwright

MOBILE_PORTRAIT_PROFILES = ("webkit_iphone_portrait", "chromium_pixel7_portrait")
MOBILE_LANDSCAPE_PROFILES = ("webkit_iphone_landscape", "chromium_pixel7_landscape")
ALL_MOBILE_PROFILES = (
    "webkit_iphone_portrait",
    "webkit_iphone_landscape",
    "chromium_pixel7_portrait",
    "chromium_pixel7_landscape",
)

# 1. Synthetic Pointer Capture Bridge — strictly scoped to pointerId >= 1000!
# Real browser pointers from locator.tap() (< 1000) pass through completely unshimmed.
SYNTHETIC_POINTER_CAPTURE_BRIDGE = r"""
(() => {
  const captured = new Map();
  const origSet = Element.prototype.setPointerCapture;
  const origRelease = Element.prototype.releasePointerCapture;
  const origHas = Element.prototype.hasPointerCapture;

  Element.prototype.setPointerCapture = function(pointerId) {
    if (typeof pointerId === 'number' && pointerId >= 1000) {
      captured.set(pointerId, this);
      return;
    }
    return origSet.call(this, pointerId);
  };
  Element.prototype.releasePointerCapture = function(pointerId) {
    if (typeof pointerId === 'number' && pointerId >= 1000) {
      if (captured.get(pointerId) === this) captured.delete(pointerId);
      return;
    }
    return origRelease.call(this, pointerId);
  };
  Element.prototype.hasPointerCapture = function(pointerId) {
    if (typeof pointerId === 'number' && pointerId >= 1000) {
      return captured.get(pointerId) === this;
    }
    return origHas.call(this, pointerId);
  };

  window.__dispatchSyntheticPointer = function(type, targetSelector, opts) {
    const pid = opts.pointerId;
    let target = (type !== 'pointerdown' && captured.has(pid))
      ? captured.get(pid)
      : (targetSelector ? document.querySelector(targetSelector) : document.body);
    if (!target) throw new Error('Target not found: ' + targetSelector);
    const isEnd = (type === 'pointerup' || type === 'pointercancel' || type === 'lostpointercapture');
    const ev = new PointerEvent(type, {
      bubbles: true,
      cancelable: type !== 'lostpointercapture',
      composed: true,
      pointerId: pid,
      pointerType: opts.pointerType || 'touch',
      isPrimary: Boolean(opts.isPrimary),
      clientX: opts.clientX ?? 0,
      clientY: opts.clientY ?? 0,
      buttons: isEnd ? 0 : 1,
      pressure: isEnd ? 0 : 0.5,
    });
    if (type === 'lostpointercapture') {
      captured.delete(pid);
      target.dispatchEvent(ev);
      return;
    }
    target.dispatchEvent(ev);
    if (type === 'pointerup' || type === 'pointercancel') {
      const capEl = captured.get(pid);
      captured.delete(pid);
      if (capEl && type === 'pointercancel') {
        try {
          capEl.dispatchEvent(new PointerEvent('lostpointercapture', { bubbles: true, pointerId: pid }));
        } catch {}
      }
    }
  };
})();
"""

# 2. Deterministic Virtual rAF Clock Harness (for 120 Hz ProMotion & +5000ms dt clamp tests).
RAF_VIRTUAL_CLOCK_HARNESS = r"""
(() => {
  const origRaf = window.requestAnimationFrame.bind(window);
  const origCancel = window.cancelAnimationFrame.bind(window);
  let virtualMode = false;
  let nowMs = 1000.0;
  let nextId = 1;
  const queue = new Map();
  const realPending = new Map();

  window.requestAnimationFrame = function(cb) {
    const id = nextId++;
    if (virtualMode) {
      queue.set(id, cb);
      return id;
    }
    const realId = origRaf((ts) => {
      realPending.delete(id);
      if (virtualMode) {
        queue.set(id, cb);
      } else {
        nowMs = ts;
        cb(ts);
      }
    });
    realPending.set(id, realId);
    return id;
  };
  window.cancelAnimationFrame = function(id) {
    if (realPending.has(id)) {
      origCancel(realPending.get(id));
      realPending.delete(id);
    }
    queue.delete(id);
  };

  window.__rafHarness = {
    enable(startMs) {
      virtualMode = true;
      if (typeof startMs === 'number') nowMs = startMs;
    },
    disable() {
      virtualMode = false;
      const pending = Array.from(queue.values());
      queue.clear();
      for (const cb of pending) window.requestAnimationFrame(cb);
    },
    pendingCount() {
      return queue.size;
    },
    waitReady(timeoutMs = 1000) {
      return new Promise((resolve, reject) => {
        const start = performance.now();
        const check = () => {
          if (queue.size > 0) return resolve(queue.size);
          if (performance.now() - start > timeoutMs) return reject(new Error('rAF virtual queue timed out'));
          setTimeout(check, 5);
        };
        check();
      });
    },
    step(dtMs, count = 1) {
      for (let i = 0; i < count; i++) {
        nowMs += dtMs;
        const batch = Array.from(queue.entries());
        queue.clear();
        for (const [, cb] of batch) {
          cb(nowMs);
        }
      }
      return nowMs;
    },
  };
})();
"""

# 3. Audio Interruption & iOS navigator.audioSession Spy.
AUDIO_INTERRUPTION_AND_SESSION_SPY = r"""
(() => {
  const sessionSets = [];
  let sessionType = 'auto';
  try {
    Object.defineProperty(navigator, 'audioSession', {
      configurable: true,
      value: {
        get type() { return sessionType; },
        set type(v) { sessionType = String(v); sessionSets.push(sessionType); },
      },
    });
  } catch {}

  const instances = [];
  const OrigAC = window.AudioContext || window.webkitAudioContext;
  if (OrigAC) {
    class SpyAudioContext extends OrigAC {
      constructor(...args) {
        super(...args);
        this.__forcedState = null;
        instances.push(this);
      }
      get state() {
        return this.__forcedState || super.state;
      }
      async resume() {
        this.__forcedState = null;
        return super.resume();
      }
      __forceInterrupted(nextState = 'interrupted') {
        this.__forcedState = nextState;
        this.dispatchEvent(new Event('statechange'));
      }
    }
    window.AudioContext = SpyAudioContext;
    if (window.webkitAudioContext) window.webkitAudioContext = SpyAudioContext;
  }

  window.__audioSpy = {
    getSessionSets: () => [...sessionSets],
    getSessionType: () => sessionType,
    getContextCount: () => instances.length,
    forceInterrupted: (st = 'interrupted') => {
      if (instances.length === 0) throw new Error('No AudioContext constructed yet');
      instances[instances.length - 1].__forceInterrupted(st);
    },
  };
})();
"""

# 4. Non-Secure LAN HTTP Fallback Init (emulates http://192.168.x.y without AudioWorklet).
NON_SECURE_AUDIO_FALLBACK_INIT = r"""
(() => {
  try {
    Object.defineProperty(window, 'isSecureContext', { configurable: true, get: () => false });
  } catch {}
  const AC = window.AudioContext || window.webkitAudioContext;
  if (AC && AC.prototype) {
    try {
      Object.defineProperty(AC.prototype, 'audioWorklet', { configurable: true, get: () => undefined });
    } catch {}
  }
})();
"""

# 5. Safari Private Mode / Android Incognito QuotaExceededError Init.
SAFARI_PRIVATE_MODE_INIT = r"""
(() => {
  Storage.prototype.setItem = function() {
    throw new DOMException('QuotaExceededError', 'QuotaExceededError');
  };
})();
"""

# 6. Mock Standard Web Gamepad API Init (16 buttons + 4 axes).
MOCK_GAMEPAD_INIT = r"""
(() => {
  const buttons = Array.from({ length: 16 }, () => ({ pressed: false, touched: false, value: 0 }));
  const axes = [0, 0, 0, 0];
  const pad = {
    id: 'Mock Standard NES Bluetooth Gamepad',
    index: 0,
    connected: true,
    mapping: 'standard',
    timestamp: 0,
    buttons,
    axes,
  };
  navigator.getGamepads = () => [pad, null, null, null];
  window.__mockGamepad = {
    setButton(idx, pressed) {
      buttons[idx] = { pressed: Boolean(pressed), touched: Boolean(pressed), value: pressed ? 1 : 0 };
      pad.timestamp = performance.now();
    },
    setAxes(x, y) {
      axes[0] = x;
      axes[1] = y;
      pad.timestamp = performance.now();
    },
    reset() {
      for (let i = 0; i < buttons.length; i++) buttons[i] = { pressed: false, touched: false, value: 0 };
      axes[0] = axes[1] = axes[2] = axes[3] = 0;
      pad.timestamp = performance.now();
    },
  };
})();
"""

# 7. Guarded Android/iOS Vibrate Spy (optional opt-in check for Android haptics + iOS undefined safety).
VIBRATE_SPY_INIT = r"""
(() => {
  const calls = [];
  if (typeof navigator.vibrate === 'function') {
    const orig = navigator.vibrate.bind(navigator);
    navigator.vibrate = function(pattern) {
      calls.push(pattern);
      try { return orig(pattern); } catch { return true; }
    };
  }
  window.__vibrateSpy = {
    hasVibrate: typeof navigator.vibrate === 'function',
    getCalls: () => [...calls],
  };
})();
"""


def make_seed_corrupt_sram_init_script(corrupt_value: str) -> str:
    """One-shot protocol-guarded init script that seeds corrupt localStorage strictly before app.js runs."""
    payload_json = json.dumps(corrupt_value)
    return (
        "(() => {\n"
        "  if (location.protocol !== 'http:' && location.protocol !== 'https:') return;\n"
        "  const GUARD = '__zelda_e2e_corrupt_seeded_v1';\n"
        "  if (!sessionStorage.getItem(GUARD)) {\n"
        "    sessionStorage.setItem(GUARD, '1');\n"
        "    localStorage.removeItem('zelda_blood_sram_corrupt_backup');\n"
        f"    localStorage.setItem('zelda_blood_sram_v1', {payload_json});\n"
        "  }\n"
        "})();\n"
    )


@dataclass
class PageSession:
    profile: str
    browser_engine: str
    context: BrowserContext
    page: Page
    console_errors: list[str] = field(default_factory=list)
    page_errors: list[str] = field(default_factory=list)
    failed_requests: list[str] = field(default_factory=list)
    response_headers: dict[str, dict[str, Any]] = field(default_factory=dict)

    def assert_zero_errors(self, label: str = "session") -> None:
        problems: list[str] = []
        if self.console_errors:
            problems.append(f"console_errors={self.console_errors}")
        if self.page_errors:
            problems.append(f"page_errors={self.page_errors}")
        if self.failed_requests:
            problems.append(f"failed_requests={self.failed_requests}")
        if problems:
            raise AssertionError(f"[{label}:{self.profile}] Browser errors detected: {'; '.join(problems)}")

    def assert_no_coop_coep(self, label: str = "session") -> None:
        bad = []
        for url, info in self.response_headers.items():
            if info.get("coop") or info.get("coep"):
                bad.append(f"{url} (coop={info.get('coop')}, coep={info.get('coep')})")
        if bad:
            raise AssertionError(f"[{label}:{self.profile}] Unexpected COOP/COEP headers: {bad}")

    def close(self) -> None:
        try:
            self.context.close()
        except Exception:
            pass

    def __enter__(self) -> "PageSession":
        return self

    def __exit__(self, exc_type, exc, tb) -> None:
        self.close()


class BrowserMatrix:
    """Reuses headless WebKit & Chromium engines while giving every test an isolated BrowserContext."""

    def __init__(self) -> None:
        self._pw_cm: Any = None
        self._pw: Playwright | None = None
        self._browsers: dict[str, Browser] = {}

    def start(self) -> "BrowserMatrix":
        os.environ.setdefault("PLAYWRIGHT_BROWSERS_PATH", "/opt/ms-playwright")
        self._pw_cm = sync_playwright()
        self._pw = self._pw_cm.start()
        return self

    def stop(self) -> None:
        for b in list(self._browsers.values()):
            try:
                b.close()
            except Exception:
                pass
        self._browsers.clear()
        if self._pw_cm is not None:
            try:
                self._pw_cm.stop()
            except Exception:
                pass
            self._pw_cm = None
            self._pw = None

    def __enter__(self) -> "BrowserMatrix":
        return self.start()

    def __exit__(self, exc_type, exc, tb) -> None:
        self.stop()

    def _get_browser(self, engine: str) -> Browser:
        assert self._pw is not None, "BrowserMatrix not started"
        if engine not in self._browsers:
            if engine == "webkit":
                self._browsers[engine] = self._pw.webkit.launch(headless=True)
            elif engine == "chromium":
                self._browsers[engine] = self._pw.chromium.launch(headless=True)
            else:
                raise ValueError(f"Unsupported browser engine: {engine}")
        return self._browsers[engine]

    def _profile_spec(self, profile: str) -> tuple[str, dict[str, Any]]:
        assert self._pw is not None, "BrowserMatrix not started"
        if profile == "webkit_iphone_portrait":
            opts = {k: v for k, v in self._pw.devices["iPhone 15 Pro"].items() if k != "default_browser_type"}
            opts["accept_downloads"] = True
            return "webkit", opts
        if profile == "webkit_iphone_landscape":
            opts = {k: v for k, v in self._pw.devices["iPhone 15 Pro"].items() if k != "default_browser_type"}
            opts["viewport"] = {"width": 852, "height": 393}
            opts["screen"] = {"width": 852, "height": 393}
            opts["accept_downloads"] = True
            return "webkit", opts
        if profile == "chromium_pixel7_portrait":
            opts = {k: v for k, v in self._pw.devices["Pixel 7"].items() if k != "default_browser_type"}
            opts["accept_downloads"] = True
            return "chromium", opts
        if profile == "chromium_pixel7_landscape":
            opts = {k: v for k, v in self._pw.devices["Pixel 7 landscape"].items() if k != "default_browser_type"}
            opts["accept_downloads"] = True
            return "chromium", opts
        if profile == "chromium_desktop":
            return "chromium", {
                "viewport": {"width": 1280, "height": 800},
                "screen": {"width": 1280, "height": 800},
                "device_scale_factor": 1,
                "is_mobile": False,
                "has_touch": False,
                "accept_downloads": True,
            }
        raise ValueError(f"Unknown browser profile: {profile}")

    def open_session(
        self,
        profile: str,
        *,
        init_scripts: list[str] | tuple[str, ...] = (),
        extra_context_opts: dict[str, Any] | None = None,
    ) -> PageSession:
        engine, opts = self._profile_spec(profile)
        if extra_context_opts:
            opts.update(extra_context_opts)
        browser = self._get_browser(engine)
        ctx = browser.new_context(**opts)
        for script in init_scripts:
            ctx.add_init_script(script)
        page = ctx.new_page()
        session = PageSession(profile=profile, browser_engine=engine, context=ctx, page=page)

        def on_console(msg):
            if msg.type == "error":
                session.console_errors.append(msg.text)

        def on_pageerror(err):
            session.page_errors.append(str(err))

        def on_response(resp):
            headers = {k.lower(): v for k, v in resp.headers.items()}
            session.response_headers[resp.url] = {
                "status": resp.status,
                "content_type": headers.get("content-type", ""),
                "coop": headers.get("cross-origin-opener-policy"),
                "coep": headers.get("cross-origin-embedder-policy"),
            }
            if resp.status >= 400:
                session.failed_requests.append(f"HTTP {resp.status} {resp.url}")

        def on_reqfailed(req):
            failure = req.failure
            session.failed_requests.append(f"REQFAILED {req.url} ({failure})")

        page.on("console", on_console)
        page.on("pageerror", on_pageerror)
        page.on("response", on_response)
        page.on("requestfailed", on_reqfailed)
        return session
