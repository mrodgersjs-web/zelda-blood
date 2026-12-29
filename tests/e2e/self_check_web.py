#!/usr/bin/env python3
"""STRICTLY ISOLATED --self-check-ONLY Layer 3 Web/PWA Fixture: 53/53 Real Suite Pass + 19 Real-Browser Mutations.

NEVER imported by run_e2e_web.py or any suite under tests/e2e/suites/.
Generates a temporary compliant Contract #5 static web bundle backed by a REAL 22-export
Contract #1 WASM binary (emitted via `node tests/wasm/self_check.mjs --emit-clean-wasm`),
proves ALL 53/53 REAL production Layer 3 tests (`run_e2e_web.py --tier all`) PASS across
BOTH iPhone 15 Pro (WebKit Portrait & Landscape) AND Android Pixel 7 (Chromium Mobile
Portrait & Landscape) + Desktop Chromium (with 4 verified hi-DPI PNGs + 4 telemetry JSON
sidecars), AND proves ALL 19 injected real-browser defects (MUT-WEB-01..MUT-WEB-19,
21 assertions) are CAUGHT!
"""

from __future__ import annotations

import json
import os
import subprocess
import sys
import tempfile
from pathlib import Path

PROJECT_ROOT = Path(__file__).resolve().parents[2]
if str(PROJECT_ROOT) not in sys.path:
    sys.path.insert(0, str(PROJECT_ROOT))

from tests.e2e.lib.browser_harness import (
    RAF_VIRTUAL_CLOCK_HARNESS,
    SYNTHETIC_POINTER_CAPTURE_BRIDGE,
    BrowserMatrix,
)
from tests.e2e.lib.probes import (
    probe_audio_unlock_and_signal,
    probe_canvas_geometry,
    probe_corrupt_sram_backup,
    probe_ghost_finger_reset,
    probe_mute_toggle,
    probe_promotion_120hz_and_dt_clamp,
    probe_pwa_metadata,
    probe_sw_registered_by_app,
    probe_touch_targets_ge_44,
    probe_viewport_fit_and_no_overlap,
    probe_wasm_liveness_and_input_routing,
    wait_for_ready,
)
from tests.e2e.lib.server import StaticWebServer
from tests.e2e.lib.sram_verify import decode_and_verify_sram_b64, make_solid_or_pattern_png
from tests.e2e.run_e2e_web import RunContext, build_web_registry

_CLEAN_WASM_CACHE: bytes | None = None


def get_clean_contract1_wasm_bytes() -> bytes:
    global _CLEAN_WASM_CACHE
    if _CLEAN_WASM_CACHE is None:
        with tempfile.TemporaryDirectory(prefix="zelda-clean-wasm-") as td:
            out = Path(td) / "clean.wasm"
            res = subprocess.run(
                ["node", str(PROJECT_ROOT / "tests/wasm/self_check.mjs"), "--emit-clean-wasm", str(out)],
                cwd=str(PROJECT_ROOT),
                capture_output=True,
                text=True,
                check=False,
            )
            if res.returncode != 0 or not out.is_file():
                raise RuntimeError(f"Failed to emit clean Contract #1 WASM: {res.stderr}")
            _CLEAN_WASM_CACHE = out.read_bytes()
    return _CLEAN_WASM_CACHE


WORKLET_JS = """
class ZeldaSelfCheckProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.ring = new Float32Array(16384);
    this.r = 0;
    this.w = 0;
    this.port.onmessage = (ev) => {
      const chunk = ev.data;
      if (chunk instanceof Float32Array) {
        for (let i = 0; i < chunk.length; i++) {
          this.ring[this.w] = chunk[i];
          this.w = (this.w + 1) & 16383;
        }
      }
    };
  }
  process(inputs, outputs) {
    const out = outputs[0] && outputs[0][0];
    if (out) {
      for (let i = 0; i < out.length; i++) {
        if (this.r !== this.w) {
          out[i] = this.ring[this.r];
          this.r = (this.r + 1) & 16383;
        } else {
          out[i] = 0;
        }
      }
    }
    return true;
  }
}
registerProcessor('zelda-selfcheck-proc', ZeldaSelfCheckProcessor);
"""

SW_JS = """
const CACHE_NAME = 'zelda-selfcheck-v2';
self.addEventListener('install', (e) => { self.skipWaiting(); });
self.addEventListener('activate', (e) => { e.waitUntil(self.clients.claim()); });
self.addEventListener('fetch', (e) => { e.respondWith(fetch(e.request)); });
"""


def write_fixture_bundle(root: Path, mutations: dict | None = None) -> None:
    m = {
        "inject_console_error": False,        # MUT-WEB-01
        "shrink_start_button": False,         # MUT-WEB-02
        "broken_120hz_step": False,           # MUT-WEB-03
        "drop_pointercancel": False,          # MUT-WEB-04
        "root_abs_wasm_url": False,           # MUT-WEB-05
        "overlap_and_blank": False,           # MUT-WEB-06a/06b
        "corrupt_saved_crc": False,           # MUT-WEB-07
        "silent_audio_gain": False,           # MUT-WEB-08
        "unmute_stays_silent": False,         # MUT-WEB-09
        "skip_sw_register": False,            # MUT-WEB-10
        "fake_js_bypass_wasm": False,         # MUT-WEB-11
        "dc_locked_audio": False,             # MUT-WEB-12
        "drop_visibility_sram_flush": False,  # MUT-WEB-13
        "drop_visibility_input_clear": False, # MUT-WEB-14
        "drop_corrupt_sram_backup": False,    # MUT-WEB-15
        "root_abs_sw_paths": False,           # MUT-WEB-16a
        "root_abs_manifest_scope": False,     # MUT-WEB-16b
        "canvas_touch_action_auto": False,    # MUT-WEB-17
        "iphone_backdrop_blur": False,        # MUT-WEB-18
        "skip_worklet_under_subpath": False,  # MUT-WEB-19
        "analyser_fft_size": 2048,            # Compat guard (256 vs 2048)
        "low_freq_220hz_audio": False,        # Compat guard (220 Hz NES A3 wave)
        **(mutations or {}),
    }

    icons_dir = root / "icons"
    icons_dir.mkdir(parents=True, exist_ok=True)
    (root / "zelda.wasm").write_bytes(get_clean_contract1_wasm_bytes())
    (root / "audio-worklet.js").write_text(WORKLET_JS, encoding="utf-8")
    sw_src = (
        "const PRECACHE = ['/index.html', '/styles.css', '/app.js', '/zelda.wasm', '/audio-worklet.js'];\n" + SW_JS
        if m["root_abs_sw_paths"]
        else SW_JS
    )
    (root / "sw.js").write_text(sw_src, encoding="utf-8")
    (icons_dir / "apple-touch-icon-180.png").write_bytes(make_solid_or_pattern_png(180, 180))
    (icons_dir / "icon-192.png").write_bytes(make_solid_or_pattern_png(192, 192))
    (icons_dir / "icon-512.png").write_bytes(make_solid_or_pattern_png(512, 512))

    manifest = {
        "name": "The Legend of Zelda (Blood Clean-Room)",
        "short_name": "ZeldaBlood",
        "display": "standalone",
        "start_url": "./",
        "scope": "/" if m["root_abs_manifest_scope"] else "./",
        "background_color": "#000000",
        "theme_color": "#101820",
        "icons": [
            {"src": "./icons/icon-192.png", "sizes": "192x192", "type": "image/png", "purpose": "any maskable"},
            {"src": "./icons/icon-512.png", "sizes": "512x512", "type": "image/png", "purpose": "any maskable"},
        ],
    }
    (root / "manifest.webmanifest").write_text(json.dumps(manifest, indent=2), encoding="utf-8")

    start_css = (
        "#btn-start { width: 24px; height: 24px; min-width: 24px; min-height: 24px; }"
        if m["shrink_start_button"]
        else "#btn-start, #btn-select, #btn-quicksave { min-width: 44px; min-height: 44px; position: relative; }"
    )
    overlap_css = (
        "#dpad { position: fixed !important; left: 40px !important; top: 40px !important; z-index: 99; }"
        if m["overlap_and_blank"]
        else ""
    )
    canvas_touch_css = (
        "#game-canvas { touch-action: auto !important; }"
        if m["canvas_touch_action_auto"]
        else ""
    )

    styles = f"""
    * {{ box-sizing: border-box; margin: 0; padding: 0; }}
    html, body {{
      width: 100%; height: 100dvh; overflow: hidden; background: #101820; color: #f8e8c8;
      font-family: system-ui, sans-serif; overscroll-behavior: none; touch-action: none;
      user-select: none; -webkit-user-select: none;
    }}
    .shell {{
      display: grid; width: 100%; height: 100dvh;
      grid-template-rows: auto 1fr auto; gap: 4px; padding: 4px;
    }}
    .toolbar {{
      display: flex; justify-content: center; gap: 6px; align-items: center; flex-wrap: nowrap;
    }}
    .stage {{
      display: flex; justify-content: center; align-items: center; min-height: 0; min-width: 0;
    }}
    #game-canvas {{
      width: 100%; height: auto; max-width: 100%; max-height: 100%;
      aspect-ratio: 256 / 240; image-rendering: pixelated; touch-action: none;
      background: #000; display: block;
    }}
    #game-canvas.crt {{ aspect-ratio: 4 / 3; }}
    .controls {{
      display: grid; grid-template-columns: auto 1fr auto; align-items: center; gap: 8px; padding: 4px;
    }}
    .controls.hidden {{ display: none; }}
    .mid-buttons {{ display: flex; flex-direction: column; gap: 4px; align-items: center; }}
    .ab-cluster {{ display: flex; gap: 8px; align-items: center; }}
    button, #dpad {{
      touch-action: none;
      background: #283848; color: #f8e8c8; border: 2px solid #587898; border-radius: 8px;
      font-size: 12px; font-weight: 700; min-width: 44px; min-height: 44px;
      display: inline-flex; align-items: center; justify-content: center;
    }}
    #dpad {{ width: 96px; height: 96px; border-radius: 50%; }}
    #btn-a, #btn-b {{ width: 52px; height: 52px; border-radius: 50%; }}
    #input-save-import {{ display: none; }}
    @media (orientation: landscape) {{
      .shell {{
        grid-template-columns: auto 1fr auto;
        grid-template-rows: auto 1fr auto;
        grid-template-areas: "left bar right" "left stage right" "mid stage right";
      }}
      .toolbar {{ grid-area: bar; }}
      .stage {{ grid-area: stage; }}
      #game-canvas {{ width: auto; height: 100%; }}
      .controls {{ display: contents; }}
      .left-pad {{ grid-area: left; display: flex; flex-direction: column; justify-content: center; align-items: center; gap: 6px; padding: 4px; }}
      .mid-buttons {{ grid-area: mid; display: flex; flex-direction: row; justify-content: center; gap: 4px; padding: 4px; }}
      .ab-cluster {{ grid-area: right; display: flex; flex-direction: column; justify-content: center; gap: 8px; padding: 4px; }}
      #dpad {{ width: 88px; height: 88px; }}
    }}
    @media (min-width: 1024px) and (pointer: fine) {{
      .controls {{ display: none; }}
      .controls.force-show {{ display: grid; }}
    }}
    {start_css}
    {overlap_css}
    {canvas_touch_css}
    """
    (root / "styles.css").write_text(styles, encoding="utf-8")

    blur_overlay = (
        '  <div id="blur-overlay" style="position:fixed;inset:0;pointer-events:none;backdrop-filter:blur(8px);-webkit-backdrop-filter:blur(8px);z-index:5;"></div>\n'
        if m["iphone_backdrop_blur"]
        else ""
    )

    html = f"""<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
  <meta name="apple-mobile-web-app-capable" content="yes">
  <meta name="apple-mobile-web-app-status-bar-style" content="black-translucent">
  <meta name="theme-color" content="#101820">
  <link rel="manifest" href="./manifest.webmanifest">
  <link rel="apple-touch-icon" href="./icons/apple-touch-icon-180.png">
  <link rel="stylesheet" href="./styles.css">
  <title>Zelda Blood Self-Check</title>
</head>
<body>
  <main class="shell">
    <div class="toolbar">
      <button id="btn-mute" aria-label="Mute Audio" aria-pressed="false" data-audio-state="uninitialized">Mute</button>
      <button id="btn-aspect" aria-label="Toggle Aspect Ratio">Aspect</button>
      <button id="btn-save-export" aria-label="Export Save">Export</button>
      <button id="btn-controls-toggle" aria-label="Toggle Controls">Pad</button>
      <input id="input-save-import" type="file" accept=".zsave">
    </div>
    <div class="stage">
      <canvas id="game-canvas" width="256" height="240"></canvas>
    </div>
    <div class="controls" id="controls-wrap">
      <div class="left-pad">
        <div id="dpad" role="application" aria-label="D-Pad" data-control="dpad">D-PAD</div>
      </div>
      <div class="mid-buttons">
        <button id="btn-select" aria-label="Select" data-button="select">SEL</button>
        <button id="btn-start" aria-label="Start" data-button="start">STA</button>
        <button id="btn-quicksave" aria-label="Quick Save" data-button="quicksave">QS</button>
      </div>
      <div class="ab-cluster">
        <button id="btn-b" aria-label="B Button" data-button="b">B</button>
        <button id="btn-a" aria-label="A Button" data-button="a">A</button>
      </div>
    </div>
  </main>
{blur_overlay}  <script type="module" src="./app.js"></script>
</body>
</html>
"""
    (root / "index.html").write_text(html, encoding="utf-8")

    app_js = f"""
const MUT = {json.dumps(m)};
const SRAM_KEY = 'zelda_blood_sram_v1';
const BACKUP_KEY = 'zelda_blood_sram_corrupt_backup';

function toB64(u8) {{
  let s = '';
  for (let i = 0; i < u8.length; i++) s += String.fromCharCode(u8[i]);
  return btoa(s);
}}

function fromB64(b64) {{
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}}

function safeSetItem(k, v) {{
  try {{ localStorage.setItem(k, v); return true; }} catch {{ return false; }}
}}

if (MUT.inject_console_error) {{
  console.error('injected boom defect MUT-WEB-01');
}}

let wasmExp = null;
let handle = 0n;
let fbPtr = 0;
let audioPtr = 0;
let sramPtr = 0;
let telPtr = 0;
let ready = false;
let frameCount = 0;
let pausedHidden = false;
let touchDpadMask = 0;
let touchBtnMask = 0;
let latchedBtnMask = 0;
let kbMask = 0;
let activeDpadPointer = null;
let lastDpadDir = 0;
const activeBtnPointers = new Map();

function sanitizeSocd(mask) {{
  if ((mask & 0x30) === 0x30) mask &= ~0x30;
  if ((mask & 0xc0) === 0xc0) mask &= ~0xc0;
  return mask & 0xff;
}}

function readGamepadMask() {{
  let m = 0;
  const pads = navigator.getGamepads ? navigator.getGamepads() : [];
  const p = pads && pads[0];
  if (!p) return 0;
  if (p.buttons[0]?.pressed) m |= 0x01;
  if (p.buttons[2]?.pressed) m |= 0x02;
  if (p.buttons[8]?.pressed) m |= 0x04;
  if (p.buttons[9]?.pressed) m |= 0x08;
  if (p.buttons[12]?.pressed || (p.axes[1] ?? 0) < -0.5) m |= 0x10;
  if (p.buttons[13]?.pressed || (p.axes[1] ?? 0) > 0.5) m |= 0x20;
  if (p.buttons[14]?.pressed || (p.axes[0] ?? 0) < -0.5) m |= 0x40;
  if (p.buttons[15]?.pressed || (p.axes[0] ?? 0) > 0.5) m |= 0x80;
  return m;
}}

function getInputMask() {{
  return sanitizeSocd(touchDpadMask | touchBtnMask | kbMask | readGamepadMask());
}}

function exportSramFromWasm() {{
  if (!wasmExp || handle === 0n) return new Uint8Array(2048);
  const n = wasmExp.zelda_save_export(handle, sramPtr, 2048) >>> 0;
  const out = new Uint8Array(wasmExp.memory.buffer, sramPtr, n).slice();
  if (MUT.corrupt_saved_crc && out.length === 2048) {{
    out[2044] ^= 1;
  }}
  return out;
}}

function loadSramIntoWasm(bytes) {{
  if (!wasmExp || handle === 0n || bytes.length !== 2048) return false;
  new Uint8Array(wasmExp.memory.buffer, sramPtr, 2048).set(bytes);
  return (wasmExp.zelda_save_load(handle, sramPtr, 2048) >>> 0) === 1;
}}

function flushSram() {{
  const sram = exportSramFromWasm();
  if (sram.length === 2048) safeSetItem(SRAM_KEY, toB64(sram));
}}

function readTelemetryFromWasm() {{
  if (MUT.fake_js_bypass_wasm) {{
    return {{ mode: 6, screenId: 119, linkX: 120, linkY: 144, frameLo: frameCount }};
  }}
  if (!wasmExp || handle === 0n) return null;
  const n = wasmExp.zelda_read_telemetry(handle, telPtr, 16) >>> 0;
  if (n !== 16) return null;
  const w = new Uint32Array(wasmExp.memory.buffer, telPtr, 16);
  return {{
    mode: w[0],
    screenId: w[1],
    dungeonId: w[2] & 0xff,
    quest2: (w[2] & 0x100) !== 0,
    linkX: w[3],
    linkY: w[4],
    linkDir: w[5],
    hpHalf: w[6],
    maxHpHalf: w[7],
    rupees: w[8],
    frameLo: w[14],
  }};
}}

// Audio engine (lazy construction on first user gesture, fed by REAL zelda_drain_audio PCM!)
let audioCtx = null;
let gainNode = null;
let analyserNode = null;
let workletNode = null;
let audioPath = 'none';
let muted = false;
let nextFallbackTime = 0;
let sfxFrames = 0;
let sfxPhase = 0;
let lowPhase = 0;

function getAudioState() {{
  return audioCtx ? audioCtx.state : 'uninitialized';
}}

function syncAudioAttrs() {{
  const mb = document.querySelector('#btn-mute');
  if (mb) {{
    mb.setAttribute('aria-pressed', muted ? 'true' : 'false');
    mb.setAttribute('data-audio-state', muted ? 'muted' : getAudioState());
  }}
}}

function pushAudioSamples(samples) {{
  if (!audioCtx || audioCtx.state !== 'running' || !samples || samples.length === 0) return;
  if (audioPath === 'worklet' && workletNode) {{
    workletNode.port.postMessage(samples);
  }} else if (audioPath === 'buffer-fallback') {{
    const buf = audioCtx.createBuffer(1, samples.length, audioCtx.sampleRate);
    buf.getChannelData(0).set(samples);
    const src = audioCtx.createBufferSource();
    src.buffer = buf;
    src.connect(gainNode);
    const now = audioCtx.currentTime;
    if (nextFallbackTime < now) nextFallbackTime = now;
    src.start(nextFallbackTime);
    nextFallbackTime += samples.length / audioCtx.sampleRate;
  }}
}}

async function unlockAudio() {{
  try {{
    if (navigator.audioSession) navigator.audioSession.type = 'playback';
  }} catch {{}}
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) return;
  if (!audioCtx) {{
    audioCtx = new AC({{ sampleRate: 48000 }});
    gainNode = audioCtx.createGain();
    gainNode.gain.value = (muted || MUT.silent_audio_gain) ? 0.0 : 0.6;
    analyserNode = audioCtx.createAnalyser();
    analyserNode.fftSize = MUT.analyser_fft_size || 2048;
    gainNode.connect(analyserNode);
    analyserNode.connect(audioCtx.destination);
    window.__zeldaAudioAnalyser = analyserNode;
    audioCtx.addEventListener('statechange', syncAudioAttrs);
    syncAudioAttrs();

    if (!MUT.skip_worklet_under_subpath && window.isSecureContext && audioCtx.audioWorklet) {{
      audioPath = 'worklet';
      try {{
        await audioCtx.audioWorklet.addModule('./audio-worklet.js');
        workletNode = new AudioWorkletNode(audioCtx, 'zelda-selfcheck-proc');
        workletNode.connect(gainNode);
      }} catch {{
        audioPath = 'buffer-fallback';
      }}
    }} else {{
      audioPath = 'buffer-fallback';
    }}
  }}
  if (audioCtx.state !== 'running') {{
    try {{ await audioCtx.resume(); }} catch {{}}
  }}
  syncAudioAttrs();
}}

// Pointer-captured D-pad with deadzone + 1.12x 45-degree hysteresis
const dpad = document.querySelector('#dpad');
function updateDpadFromPoint(cx, cy) {{
  const r = dpad.getBoundingClientRect();
  const dx = cx - (r.left + r.width / 2);
  const dy = cy - (r.top + r.height / 2);
  const rad = Math.min(r.width, r.height) / 2;
  const dist = Math.hypot(dx, dy);
  if (dist < rad * 0.18) {{
    touchDpadMask = 0;
    lastDpadDir = 0;
    return;
  }}
  const ax = Math.abs(dx);
  const ay = Math.abs(dy);
  const HYST = 1.12;
  let horizontal;
  if (lastDpadDir === 0x40 || lastDpadDir === 0x80) horizontal = ax * HYST >= ay;
  else if (lastDpadDir === 0x10 || lastDpadDir === 0x20) horizontal = ax > ay * HYST;
  else horizontal = ax >= ay;
  if (horizontal) lastDpadDir = dx >= 0 ? 0x80 : 0x40;
  else lastDpadDir = dy >= 0 ? 0x20 : 0x10;
  touchDpadMask = lastDpadDir;
}}

dpad.addEventListener('pointerdown', (e) => {{
  e.preventDefault();
  unlockAudio();
  activeDpadPointer = e.pointerId;
  try {{ dpad.setPointerCapture(e.pointerId); }} catch {{}}
  updateDpadFromPoint(e.clientX, e.clientY);
}});
dpad.addEventListener('pointermove', (e) => {{
  if (e.pointerId !== activeDpadPointer) return;
  updateDpadFromPoint(e.clientX, e.clientY);
}});
function clearDpad(e) {{
  if (e && activeDpadPointer !== null && e.pointerId !== activeDpadPointer) return;
  activeDpadPointer = null;
  touchDpadMask = 0;
  lastDpadDir = 0;
}}
dpad.addEventListener('pointerup', clearDpad);
if (!MUT.drop_pointercancel) {{
  dpad.addEventListener('pointercancel', clearDpad);
  dpad.addEventListener('lostpointercapture', clearDpad);
}}

const BTN_BITS = {{ '#btn-a': 0x01, '#btn-b': 0x02, '#btn-select': 0x04, '#btn-start': 0x08 }};
function recomputeTouchBtns() {{
  let m = 0;
  for (const bit of activeBtnPointers.values()) m |= bit;
  touchBtnMask = m;
}}
for (const [sel, bit] of Object.entries(BTN_BITS)) {{
  const el = document.querySelector(sel);
  el.addEventListener('pointerdown', (e) => {{
    e.preventDefault();
    unlockAudio();
    if (sel === '#btn-start' || sel === '#btn-a') sfxFrames = 24;
    if (typeof navigator.vibrate === 'function') {{ try {{ navigator.vibrate(8); }} catch {{}} }}
    activeBtnPointers.set(e.pointerId, bit);
    latchedBtnMask |= bit;
    try {{ el.setPointerCapture(e.pointerId); }} catch {{}}
    recomputeTouchBtns();
  }});
  const up = (e) => {{ activeBtnPointers.delete(e.pointerId); recomputeTouchBtns(); }};
  el.addEventListener('pointerup', up);
  if (!MUT.drop_pointercancel) {{
    el.addEventListener('pointercancel', up);
    el.addEventListener('lostpointercapture', up);
  }}
}}

function clearAllInputs() {{
  activeDpadPointer = null;
  touchDpadMask = 0;
  lastDpadDir = 0;
  activeBtnPointers.clear();
  touchBtnMask = 0;
  kbMask = 0;
}}

window.addEventListener('blur', clearAllInputs);
document.addEventListener('visibilitychange', () => {{
  pausedHidden = document.hidden;
  if (document.hidden) {{
    if (!MUT.drop_visibility_input_clear) clearAllInputs();
    if (!MUT.drop_visibility_sram_flush) flushSram();
  }}
}});
window.addEventListener('pagehide', flushSram);

const KEY_MAP = {{
  ArrowUp: 0x10, KeyW: 0x10, ArrowDown: 0x20, KeyS: 0x20,
  ArrowLeft: 0x40, KeyA: 0x40, ArrowRight: 0x80, KeyD: 0x80,
  KeyX: 0x01, KeyZ: 0x02, Enter: 0x08, ShiftLeft: 0x04, ShiftRight: 0x04,
}};
window.addEventListener('keydown', (e) => {{
  const bit = KEY_MAP[e.code];
  if (bit) {{
    kbMask |= bit;
    if (e.code === 'Enter' || e.code === 'KeyX') sfxFrames = 24;
    unlockAudio();
  }}
}});
window.addEventListener('keyup', (e) => {{
  const bit = KEY_MAP[e.code];
  if (bit) kbMask &= ~bit;
}});

document.querySelector('#btn-mute').addEventListener('click', () => {{
  muted = !muted;
  if (gainNode) {{
    const keepSilent = MUT.silent_audio_gain || (MUT.unmute_stays_silent && !muted);
    gainNode.gain.value = (muted || keepSilent) ? 0.0 : 0.6;
  }}
  syncAudioAttrs();
}});

document.querySelector('#btn-aspect').addEventListener('click', () => {{
  document.querySelector('#game-canvas').classList.toggle('crt');
}});

document.querySelector('#btn-controls-toggle').addEventListener('click', () => {{
  const wrap = document.querySelector('#controls-wrap');
  wrap.classList.toggle('force-show');
  wrap.classList.toggle('hidden');
}});

document.querySelector('#btn-quicksave').addEventListener('click', () => {{
  flushSram();
}});

document.querySelector('#btn-save-export').addEventListener('click', () => {{
  const blob = new Blob([exportSramFromWasm()], {{ type: 'application/octet-stream' }});
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'zelda_blood.zsave';
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}});

document.querySelector('#input-save-import').addEventListener('change', async (e) => {{
  const f = e.target.files && e.target.files[0];
  if (!f) return;
  const buf = new Uint8Array(await f.arrayBuffer());
  if (!loadSramIntoWasm(buf)) return;
  safeSetItem(SRAM_KEY, toB64(buf));
}});

const canvas = document.querySelector('#game-canvas');
window.addEventListener('pointerdown', () => {{ unlockAudio(); }}, {{ capture: true }});
canvas.addEventListener('pointerdown', () => {{ unlockAudio(); }});
canvas.addEventListener('click', () => {{ unlockAudio(); }});
const ctx2d = canvas.getContext('2d');
const imgData = ctx2d.createImageData(256, 240);

function renderFrame() {{
  if (MUT.overlap_and_blank) {{
    ctx2d.fillStyle = '#000000';
    ctx2d.fillRect(0, 0, 256, 240);
    return;
  }}
  if (MUT.fake_js_bypass_wasm) {{
    ctx2d.fillStyle = '#000000'; ctx2d.fillRect(0, 0, 256, 64);
    ctx2d.fillStyle = '#f8d878'; ctx2d.fillRect(0, 64, 256, 176);
    return;
  }}
  const n = wasmExp.zelda_render_rgba(handle, fbPtr, 245760) >>> 0;
  if (n === 245760) {{
    imgData.data.set(new Uint8ClampedArray(wasmExp.memory.buffer, fbPtr, 245760));
    ctx2d.putImageData(imgData, 0, 0);
  }}
}}

function stepOneFrame() {{
  frameCount += 1;
  if (!MUT.fake_js_bypass_wasm && wasmExp && handle !== 0n) {{
    const mask = sanitizeSocd(getInputMask() | latchedBtnMask);
    latchedBtnMask = 0;
    wasmExp.zelda_step_frame(handle, mask);
    const n = wasmExp.zelda_drain_audio(handle, audioPtr, 3200) >>> 0;
    if (n > 0) {{
      const samples = new Float32Array(wasmExp.memory.buffer, audioPtr, n).slice();
      if (MUT.dc_locked_audio) {{
        samples.fill(0.35);
      }} else if (MUT.low_freq_220hz_audio) {{
        for (let i = 0; i < samples.length; i++) {{
          samples[i] = ((Math.floor(lowPhase / 109) & 1) === 0) ? 0.30 : -0.30;
          lowPhase += 1;
        }}
      }}
      if (!MUT.dc_locked_audio && sfxFrames > 0) {{
        sfxFrames -= 1;
        for (let i = 0; i < samples.length; i++) {{
          const sfx = ((sfxPhase++ & 15) < 8) ? 0.22 : -0.22;
          samples[i] = Math.max(-0.95, Math.min(0.95, samples[i] + sfx));
        }}
      }}
      pushAudioSamples(samples);
    }}
  }}
}}

const STEP_MS = 1000 / 60;
let lastTs = null;
let accum = 0;

function tick(ts) {{
  if (!pausedHidden) {{
    if (MUT.broken_120hz_step) {{
      stepOneFrame();
      renderFrame();
    }} else {{
      if (lastTs === null) lastTs = ts;
      const dt = ts - lastTs;
      lastTs = ts;
      if (dt > 0) {{
        accum += Math.min(dt, STEP_MS * 4);
        let steps = 0;
        while (accum >= STEP_MS && steps < 4) {{
          accum -= STEP_MS;
          stepOneFrame();
          steps += 1;
        }}
      }}
      renderFrame();
    }}
  }} else {{
    lastTs = ts;
  }}
  requestAnimationFrame(tick);
}}

window.__zeldaDebug = {{
  isReady: () => ready,
  getTelemetry: readTelemetryFromWasm,
  getInputMask,
  getAudioState,
  getFrameCount: () => frameCount,
  getAudioPath: () => audioPath,
}};

async function boot() {{
  const wasmUrl = MUT.root_abs_wasm_url ? '/zelda.wasm' : './zelda.wasm';
  const resp = await fetch(wasmUrl);
  if (!resp.ok) throw new Error('WASM fetch failed: HTTP ' + resp.status);
  const ct = resp.headers.get('content-type') || '';
  let inst;
  if (WebAssembly.instantiateStreaming && ct.includes('application/wasm')) {{
    inst = (await WebAssembly.instantiateStreaming(resp, {{}})).instance;
  }} else {{
    inst = (await WebAssembly.instantiate(await resp.arrayBuffer(), {{}})).instance;
  }}
  wasmExp = inst.exports;
  if (typeof wasmExp.__wasm_call_ctors === 'function') wasmExp.__wasm_call_ctors();
  fbPtr = wasmExp.blood_alloc(245760, 16) >>> 0;
  audioPtr = wasmExp.blood_alloc(3200 * 4, 16) >>> 0;
  sramPtr = wasmExp.blood_alloc(2048, 16) >>> 0;
  telPtr = wasmExp.blood_alloc(64, 16) >>> 0;
  handle = wasmExp.zelda_init(1);

  let existing = null;
  try {{ existing = localStorage.getItem(SRAM_KEY); }} catch {{ existing = null; }}
  if (existing) {{
    let ok = false;
    try {{
      const parsed = fromB64(existing);
      if (loadSramIntoWasm(parsed)) ok = true;
    }} catch {{ ok = false; }}
    if (!ok) {{
      if (!MUT.drop_corrupt_sram_backup) safeSetItem(BACKUP_KEY, existing);
      try {{ localStorage.removeItem(SRAM_KEY); }} catch {{}}
    }}
  }}

  if (!MUT.skip_sw_register && 'serviceWorker' in navigator) {{
    navigator.serviceWorker.register('./sw.js').catch(() => {{}});
  }}

  renderFrame();
  ready = true;
  requestAnimationFrame(tick);
}}

boot();
"""
    (root / "app.js").write_text(app_js, encoding="utf-8")


def assert_mutation_caught(mut_id: str, fn) -> None:
    caught = False
    msg = ""
    try:
        fn()
    except Exception as exc:
        caught = True
        msg = " ".join(str(exc).split())
    if not caught:
        raise AssertionError(f"[MUTATION-ESCAPED] {mut_id} was NOT caught by Layer 3 probes!")
    print(f"  [MUT-CAUGHT] {mut_id} -> {msg[:120]}")


def run_web_self_check() -> None:
    print("[WEB-SELF-CHECK] 1/2 Running ALL 53 REAL production Layer 3 tests (run_e2e_web.py --tier all) against external temp fixture...")
    with tempfile.TemporaryDirectory(prefix="zelda-web-clean-") as td:
        tmp_proj = Path(td)
        bundle = tmp_proj / "web"
        art_dir = tmp_proj / "artifacts"
        write_fixture_bundle(bundle)

        env = dict(os.environ)
        env["PYTHONDONTWRITEBYTECODE"] = "1"
        env.setdefault("PLAYWRIGHT_BROWSERS_PATH", "/opt/ms-playwright")
        proc = subprocess.run(
            [
                sys.executable,
                "-B",
                str(PROJECT_ROOT / "tests/e2e/run_e2e_web.py"),
                "--project-root",
                str(tmp_proj),
                "--tier",
                "all",
                "--artifacts-dir",
                str(art_dir),
                "--json",
            ],
            cwd=str(PROJECT_ROOT),
            env=env,
            capture_output=True,
            text=True,
            timeout=240,
        )
        if proc.returncode != 0:
            fail_summary = ""
            try:
                parsed = json.loads(proc.stdout)
                fails = [r for r in parsed.get("results", []) if r.get("status") != "PASS"]
                fail_summary = f"\nfailed ({len(fails)}): {json.dumps(fails, indent=2)}"
            except Exception:
                pass
            raise AssertionError(
                f"Real run_e2e_web.py --tier all FAILED (rc={proc.returncode}):{fail_summary}\n"
                f"stdout_tail:\n{proc.stdout[-1500:]}\nstderr:\n{proc.stderr[-1500:]}"
            )
        summary = json.loads(proc.stdout)
        if not (
            summary.get("executed") == 53
            and summary.get("passed") == 53
            and summary.get("failed") == 0
            and summary.get("skipped") == 0
        ):
            raise AssertionError(f"Expected 53/53 PASS from real run_e2e_web.py, got: {summary}")

        expected_stems = (
            "iphone15pro_portrait",
            "iphone15pro_landscape",
            "pixel7_portrait",
            "pixel7_landscape",
        )
        for stem in expected_stems:
            png_p = art_dir / f"{stem}.png"
            json_p = art_dir / f"{stem}.json"
            if not png_p.is_file() or png_p.stat().st_size < 2048:
                raise AssertionError(f"Missing/empty PNG artifact: {png_p}")
            if not json_p.is_file() or json_p.stat().st_size < 50:
                raise AssertionError(f"Missing/empty telemetry sidecar JSON: {json_p}")
            meta = json.loads(json_p.read_text(encoding="utf-8"))
            if meta.get("frameDeltaDuringCapture", 0) <= 0:
                raise AssertionError(f"Sidecar {json_p.name} reported frozen capture: {meta}")
            if meta.get("dpr", 0) <= 0 or not isinstance(meta.get("canvasRect"), dict) or not isinstance(meta.get("pixelStats"), dict):
                raise AssertionError(f"Sidecar {json_p.name} missing dpr/canvasRect/pixelStats: {meta}")
        print(f"  PASS 53/53 REAL production Layer 3 tests + 4 PNG + 4 JSON telemetry sidecars ({summary['durationMs']}ms)!")

    with BrowserMatrix() as matrix:
        reg = build_web_registry()
        tests_by_id = {t.id: t for t in reg.filter(tier="all")}

        def run_prod_test(test_id: str, bundle_dir: Path, *, mount_prefix: str = "") -> None:
            test = tests_by_id[test_id]
            with StaticWebServer(bundle_dir, mount_prefix=mount_prefix, require_wasm=True) as srv:
                ctx = RunContext(
                    project_root=bundle_dir.parent,
                    web_dir=bundle_dir,
                    root_url=srv.base_url,
                    root_server=srv,
                    matrix=matrix,
                    artifacts_dir=None,
                )
                test.run(ctx)

        print("[WEB-SELF-CHECK] 2/2 Running 19 real-browser mutation checks (MUT-WEB-01..MUT-WEB-19, 21 assertions)...")

        def mut_01():
            with tempfile.TemporaryDirectory(prefix="zelda-mut1-") as td:
                b = Path(td) / "web"
                write_fixture_bundle(b, {"inject_console_error": True})
                with StaticWebServer(b) as srv, matrix.open_session("webkit_iphone_portrait") as s:
                    wait_for_ready(s, srv.base_url)
                    s.assert_zero_errors("MUT-WEB-01")
        assert_mutation_caught("MUT-WEB-01 (console error)", mut_01)

        def mut_02():
            with tempfile.TemporaryDirectory(prefix="zelda-mut2-") as td:
                b = Path(td) / "web"
                write_fixture_bundle(b, {"shrink_start_button": True})
                with StaticWebServer(b) as srv, matrix.open_session("chromium_pixel7_portrait") as s:
                    wait_for_ready(s, srv.base_url)
                    probe_touch_targets_ge_44(s)
        assert_mutation_caught("MUT-WEB-02 (<44px touch target)", mut_02)

        def mut_03():
            with tempfile.TemporaryDirectory(prefix="zelda-mut3-") as td:
                b = Path(td) / "web"
                write_fixture_bundle(b, {"broken_120hz_step": True})
                with StaticWebServer(b) as srv, matrix.open_session("webkit_iphone_portrait", init_scripts=[RAF_VIRTUAL_CLOCK_HARNESS]) as s:
                    wait_for_ready(s, srv.base_url)
                    probe_promotion_120hz_and_dt_clamp(s)
        assert_mutation_caught("MUT-WEB-03 (120Hz 2x speed bug)", mut_03)

        def mut_04():
            with tempfile.TemporaryDirectory(prefix="zelda-mut4-") as td:
                b = Path(td) / "web"
                write_fixture_bundle(b, {"drop_pointercancel": True})
                with StaticWebServer(b) as srv, matrix.open_session("chromium_pixel7_portrait", init_scripts=[SYNTHETIC_POINTER_CAPTURE_BRIDGE]) as s:
                    wait_for_ready(s, srv.base_url)
                    probe_ghost_finger_reset(s)
        assert_mutation_caught("MUT-WEB-04 (stuck pointercancel/lostpointercapture ghost-finger)", mut_04)

        def mut_05():
            with tempfile.TemporaryDirectory(prefix="zelda-mut5-") as td:
                b = Path(td) / "web"
                write_fixture_bundle(b, {"root_abs_wasm_url": True})
                with StaticWebServer(b, mount_prefix="/zelda-blood") as srv, matrix.open_session("webkit_iphone_portrait") as s:
                    s.page.goto(srv.base_url, wait_until="networkidle")
                    assert "/zelda.wasm" in srv.out_of_prefix_requests, "Expected /zelda.wasm out-of-prefix 404"
                    s.assert_zero_errors("MUT-WEB-05")
        assert_mutation_caught("MUT-WEB-05 (/zelda-blood/ absolute /zelda.wasm 404)", mut_05)

        def mut_06_blank():
            with tempfile.TemporaryDirectory(prefix="zelda-mut6a-") as td:
                b = Path(td) / "web"
                write_fixture_bundle(b, {"overlap_and_blank": True})
                with StaticWebServer(b) as srv, matrix.open_session("chromium_pixel7_portrait") as s:
                    wait_for_ready(s, srv.base_url)
                    probe_canvas_geometry(s)
        assert_mutation_caught("MUT-WEB-06a (blank solid-black canvas)", mut_06_blank)

        def mut_06_overlap():
            with tempfile.TemporaryDirectory(prefix="zelda-mut6b-") as td:
                b = Path(td) / "web"
                write_fixture_bundle(b, {"overlap_and_blank": True})
                with StaticWebServer(b) as srv, matrix.open_session("chromium_pixel7_portrait") as s:
                    wait_for_ready(s, srv.base_url)
                    probe_viewport_fit_and_no_overlap(s)
        assert_mutation_caught("MUT-WEB-06b (canvas/D-pad overlap)", mut_06_overlap)

        def mut_07():
            with tempfile.TemporaryDirectory(prefix="zelda-mut7-") as td:
                b = Path(td) / "web"
                write_fixture_bundle(b, {"corrupt_saved_crc": True})
                with StaticWebServer(b) as srv, matrix.open_session("webkit_iphone_portrait") as s:
                    wait_for_ready(s, srv.base_url)
                    s.page.locator("#btn-quicksave").tap()
                    s.page.wait_for_function("() => Boolean(localStorage.getItem('zelda_blood_sram_v1'))", timeout=4000)
                    b64 = s.page.evaluate("() => localStorage.getItem('zelda_blood_sram_v1')")
                    decode_and_verify_sram_b64(b64, label="MUT-WEB-07")
        assert_mutation_caught("MUT-WEB-07 (corrupt SRAM CRC32)", mut_07)

        def mut_08():
            with tempfile.TemporaryDirectory(prefix="zelda-mut8-") as td:
                b = Path(td) / "web"
                write_fixture_bundle(b, {"silent_audio_gain": True})
                with StaticWebServer(b) as srv, matrix.open_session("chromium_pixel7_portrait") as s:
                    wait_for_ready(s, srv.base_url)
                    probe_audio_unlock_and_signal(s)
        assert_mutation_caught("MUT-WEB-08 (silent audio bus)", mut_08)

        def mut_09():
            with tempfile.TemporaryDirectory(prefix="zelda-mut9-") as td:
                b = Path(td) / "web"
                write_fixture_bundle(b, {"unmute_stays_silent": True})
                with StaticWebServer(b) as srv, matrix.open_session("chromium_pixel7_portrait") as s:
                    wait_for_ready(s, srv.base_url)
                    probe_audio_unlock_and_signal(s)
                    probe_mute_toggle(s)
        assert_mutation_caught("MUT-WEB-09 (unmute leaves audio silent)", mut_09)

        def mut_10():
            with tempfile.TemporaryDirectory(prefix="zelda-mut10-") as td:
                b = Path(td) / "web"
                write_fixture_bundle(b, {"skip_sw_register": True})
                with StaticWebServer(b) as srv, matrix.open_session("chromium_pixel7_portrait") as s:
                    wait_for_ready(s, srv.base_url)
                    probe_sw_registered_by_app(s, expected_scope=srv.base_url, timeout_ms=1500)
        assert_mutation_caught("MUT-WEB-10 (app never registers ./sw.js)", mut_10)

        def mut_11():
            with tempfile.TemporaryDirectory(prefix="zelda-mut11-") as td:
                b = Path(td) / "web"
                write_fixture_bundle(b, {"fake_js_bypass_wasm": True})
                with StaticWebServer(b) as srv, matrix.open_session("chromium_pixel7_portrait", init_scripts=[SYNTHETIC_POINTER_CAPTURE_BRIDGE]) as s:
                    wait_for_ready(s, srv.base_url)
                    probe_wasm_liveness_and_input_routing(s)
        assert_mutation_caught("MUT-WEB-11 (fake-JS shell bypassing WASM)", mut_11)

        def mut_12():
            with tempfile.TemporaryDirectory(prefix="zelda-mut12-") as td:
                b = Path(td) / "web"
                write_fixture_bundle(b, {"dc_locked_audio": True})
                with StaticWebServer(b) as srv, matrix.open_session("webkit_iphone_portrait") as s:
                    wait_for_ready(s, srv.base_url)
                    probe_audio_unlock_and_signal(s)
        assert_mutation_caught("MUT-WEB-12 (DC-locked +0.35 audio caught by settled AC-RMS)", mut_12)

        def mut_13():
            with tempfile.TemporaryDirectory(prefix="zelda-mut13-") as td:
                b = Path(td) / "web"
                write_fixture_bundle(b, {"drop_visibility_sram_flush": True})
                run_prod_test("T2-F37-05", b)
        assert_mutation_caught("MUT-WEB-13 (dropped visibilitychange SRAM flush caught by T2-F37-05)", mut_13)

        def mut_14():
            with tempfile.TemporaryDirectory(prefix="zelda-mut14-") as td:
                b = Path(td) / "web"
                write_fixture_bundle(b, {"drop_visibility_input_clear": True})
                run_prod_test("T2-F35-02", b)
        assert_mutation_caught("MUT-WEB-14 (dropped visibilitychange input clear caught by T2-F35-02)", mut_14)

        def mut_15():
            with tempfile.TemporaryDirectory(prefix="zelda-mut15-") as td:
                b = Path(td) / "web"
                write_fixture_bundle(b, {"drop_corrupt_sram_backup": True})
                with StaticWebServer(b) as srv, matrix.open_session("webkit_iphone_portrait") as s:
                    probe_corrupt_sram_backup(s, srv.base_url, "CORRUPT_NOT_BASE64!!!")
        assert_mutation_caught("MUT-WEB-15 (dropped corrupt SRAM backup caught by fresh-session probe)", mut_15)

        def mut_16a():
            with tempfile.TemporaryDirectory(prefix="zelda-mut16a-") as td:
                b = Path(td) / "web"
                write_fixture_bundle(b, {"root_abs_sw_paths": True})
                with StaticWebServer(b) as srv, matrix.open_session("chromium_pixel7_portrait") as s:
                    wait_for_ready(s, srv.base_url)
                    probe_pwa_metadata(s, srv.base_url)
        assert_mutation_caught("MUT-WEB-16a (root-absolute sw.js paths caught by ROOT_ABS_ASSET_RE)", mut_16a)

        def mut_16b():
            with tempfile.TemporaryDirectory(prefix="zelda-mut16b-") as td:
                b = Path(td) / "web"
                write_fixture_bundle(b, {"root_abs_manifest_scope": True})
                with StaticWebServer(b) as srv, matrix.open_session("chromium_pixel7_portrait") as s:
                    wait_for_ready(s, srv.base_url)
                    probe_pwa_metadata(s, srv.base_url)
        assert_mutation_caught("MUT-WEB-16b (root-absolute manifest scope '/' caught)", mut_16b)

        def mut_17():
            with tempfile.TemporaryDirectory(prefix="zelda-mut17-") as td:
                b = Path(td) / "web"
                write_fixture_bundle(b, {"canvas_touch_action_auto": True})
                run_prod_test("T2-F35-05", b)
        assert_mutation_caught("MUT-WEB-17 (#game-canvas touch-action:auto caught by T2-F35-05)", mut_17)

        def mut_18():
            with tempfile.TemporaryDirectory(prefix="zelda-mut18-") as td:
                b = Path(td) / "web"
                write_fixture_bundle(b, {"iphone_backdrop_blur": True})
                with StaticWebServer(b) as srv, matrix.open_session("webkit_iphone_portrait") as s:
                    wait_for_ready(s, srv.base_url)
                    probe_viewport_fit_and_no_overlap(s)
        assert_mutation_caught("MUT-WEB-18 (iPhone WebKit backdrop-filter:blur over canvas caught)", mut_18)

        def mut_19():
            with tempfile.TemporaryDirectory(prefix="zelda-mut19-") as td:
                b = Path(td) / "web"
                write_fixture_bundle(b, {"skip_worklet_under_subpath": True})
                run_prod_test("T2-F36-05", b)
        assert_mutation_caught("MUT-WEB-19 (AudioWorklet bypassed under /zelda-blood/ caught by T2-F36-05)", mut_19)

        print("  PASS all 19/19 real-browser Web mutations (21 assertions) caught!")

        # Compatibility guard for R5 & R6 (fftSize=256 + 220 Hz bipolar NES A3 passes T3-39; DC+0.35 still caught)
        with tempfile.TemporaryDirectory(prefix="zelda-fft256-ok-") as td:
            b = Path(td) / "web"
            write_fixture_bundle(b, {"analyser_fft_size": 256, "low_freq_220hz_audio": True})
            run_prod_test("T3-39", b)
        print("  [COMPAT-OK] fftSize=256 + 220 Hz bipolar NES A3 passes T3-39 (WebKit + Pixel 7)")

        def compat_fft256_dc():
            with tempfile.TemporaryDirectory(prefix="zelda-fft256-dc-") as td:
                b = Path(td) / "web"
                write_fixture_bundle(b, {"analyser_fft_size": 256, "dc_locked_audio": True})
                with StaticWebServer(b) as srv, matrix.open_session("webkit_iphone_portrait") as s:
                    wait_for_ready(s, srv.base_url)
                    probe_audio_unlock_and_signal(s)
        assert_mutation_caught("COMPAT-FFT256-DC (DC-locked +0.35 caught at fftSize=256)", compat_fft256_dc)


def main() -> int:
    try:
        run_web_self_check()
        print("[WEB-SELF-CHECK] ALL CHECKS PASSED")
        return 0
    except Exception as exc:
        print(f"[WEB-SELF-CHECK] FAILED: {exc}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    sys.exit(main())
