/* Main Application Orchestrator — The Legend of Zelda (Blood NES Web/PWA Shell)
 * - Fixed 60 Hz ProMotion-safe loop (STEP_MS=1000/60, STEP_EPS=0.001, MAX_DT_MS=100, MAX_STEPS=4)
 * - Monotonic boot progress reaching 100% only after WASM init + SRAM restore + Frame 0 paint
 * - Strict visibility/pagehide/pageshow pause, ghost-finger clear & SRAM flush
 * - Read-only frozen window.__zeldaDebug + window.__zeldaAudioAnalyser
 */

import {
  ZeldaWasmEngine,
  SCREEN_WIDTH,
  SCREEN_HEIGHT,
  FRAMEBUFFER_BYTES,
  STEP_FLAG_SAVE_DIRTY,
} from './wasm-engine.js';
import { InputController, BTN_QUICKSAVE } from './input.js';
import { ZeldaAudioEngine } from './audio.js';
import { createPersistenceController } from './persistence.js';

const STEP_MS = 1000 / 60;
const STEP_EPS = 0.001;
const MAX_DT_MS = 100;
const MAX_STEPS = 4;

const ASPECT_STORAGE_KEY = 'zelda_blood_aspect_v1';
const CONTROLS_STORAGE_KEY = 'zelda_blood_controls_v1';
const CRASH_STORAGE_KEY = 'zelda_blood_last_crash_v1';
const SESSION_ACTIVE_KEY = 'zelda_blood_session_active';
const EVENT_RING_CAPACITY = 64;

const $ = (id) => document.getElementById(id);

const els = {
  shell: $('app-shell'),
  utils: document.querySelector('.shell-utils'),
  canvas: $('game-canvas'),
  loadingOverlay: $('loading-overlay'),
  loadingText: $('loading-text'),
  loadingProgressBar: $('loading-progressbar'),
  loadingProgress: $('loading-progress'),
  audioHint: $('audio-hint'),
  statusToast: $('status-toast'),
  statusToastText: $('status-toast-text'),
  btnToastDismiss: $('btn-toast-dismiss'),
  statusLive: $('status-live'),
  errorCard: $('error-card'),
  errorTitle: $('error-title'),
  errorDetail: $('error-detail'),
  btnErrorRetry: $('btn-error-retry'),
  deck: $('gamepad-deck'),
  dpad: $('dpad'),
  abCluster: $('ab-cluster'),
  btnA: $('btn-a'),
  btnB: $('btn-b'),
  btnStart: $('btn-start'),
  btnSelect: $('btn-select'),
  btnQuickSave: $('btn-quicksave'),
  btnMute: $('btn-mute'),
  btnAspect: $('btn-aspect'),
  btnSaveExport: $('btn-save-export'),
  inputSaveImport: $('input-save-import'),
  btnControlsToggle: $('btn-controls-toggle'),
  btnCrt: $('btn-crt'),
  crtCanvas: $('crt-canvas'),
};

const eventRing = [];
function recordEvent(type, detail = '') {
  if (eventRing.length >= EVENT_RING_CAPACITY) {
    eventRing.shift();
  }
  eventRing.push({ ts: Date.now(), type, detail });
}

function safeLocalGet(key) {
  try {
    return globalThis.localStorage?.getItem(key) ?? null;
  } catch {
    return null;
  }
}

function safeLocalSet(key, val) {
  try {
    globalThis.localStorage?.setItem(key, val);
  } catch {}
}

function setSessionActive(active) {
  try {
    if (active) {
      globalThis.sessionStorage?.setItem(SESSION_ACTIVE_KEY, String(Date.now()));
    } else {
      globalThis.sessionStorage?.removeItem(SESSION_ACTIVE_KEY);
    }
  } catch {}
}

function persistCrashReport(kind, payload) {
  try {
    const record = {
      kind,
      timestamp: Date.now(),
      payload,
      events: eventRing.slice(-EVENT_RING_CAPACITY),
    };
    safeLocalSet(CRASH_STORAGE_KEY, JSON.stringify(record));
  } catch {}
}

// Monotonic boot progress tracker (never moves backward on retry; 100% only on Frame 0 paint)
let displayedProgress = 0;
function setBootProgress(pct, label) {
  const clamped = Math.max(displayedProgress, Math.min(100, Math.round(pct)));
  displayedProgress = clamped;
  if (els.loadingProgress) {
    els.loadingProgress.style.transform = `scaleX(${clamped / 100})`;
  }
  if (els.loadingProgressBar) {
    els.loadingProgressBar.setAttribute('aria-valuenow', String(clamped));
  }
  if (label && els.loadingText && els.loadingText.textContent !== label) {
    els.loadingText.textContent = label;
  }
}

// Accessible status toast (solid panel, dismissible, focus-aware pause, live region announcement)
let toastTimer = null;
let toastFocused = false;
function hideToast() {
  if (toastTimer !== null) {
    clearTimeout(toastTimer);
    toastTimer = null;
  }
  if (els.statusToast) {
    els.statusToast.hidden = true;
  }
}

function showToast(message, { level = 'info', durationMs = 4000 } = {}) {
  const text = String(message || '').trim();
  if (!text) return;

  if (els.statusLive) {
    els.statusLive.textContent = '';
    els.statusLive.textContent = text;
  }
  if (typeof document.ariaNotify === 'function') {
    try { document.ariaNotify(text); } catch {}
  }

  if (!els.statusToast || !els.statusToastText) return;
  els.statusToastText.textContent = text;
  els.statusToast.dataset.level = level;
  els.statusToast.hidden = false;

  if (toastTimer !== null) {
    clearTimeout(toastTimer);
    toastTimer = null;
  }
  if (!toastFocused && durationMs > 0) {
    toastTimer = setTimeout(() => {
      if (!toastFocused) hideToast();
    }, durationMs);
  }
}

if (els.btnToastDismiss) {
  els.btnToastDismiss.addEventListener('click', (e) => {
    toastFocused = false;
    hideToast();
    if (e && e.detail === 0 && els.canvas && typeof els.canvas.focus === 'function') {
      els.canvas.focus();
    }
  });
}
if (els.statusToast) {
  els.statusToast.addEventListener('focusin', () => {
    toastFocused = true;
    if (toastTimer !== null) {
      clearTimeout(toastTimer);
      toastTimer = null;
    }
  });
  els.statusToast.addEventListener('focusout', () => {
    toastFocused = false;
    if (!els.statusToast.hidden) {
      toastTimer = setTimeout(() => {
        if (!toastFocused) hideToast();
      }, 2500);
    }
  });
}

let lastMuteUiKey = '';

function showErrorCard(title, detail, buttonLabel = 'Retry') {
  lastMuteUiKey = '';
  if (els.loadingOverlay) els.loadingOverlay.hidden = true;
  if (els.audioHint) els.audioHint.hidden = true;
  if (els.errorTitle) els.errorTitle.textContent = title;
  if (els.errorDetail) els.errorDetail.textContent = detail;
  if (els.btnErrorRetry) els.btnErrorRetry.textContent = buttonLabel;
  if (els.errorCard) els.errorCard.hidden = false;
  if (els.btnErrorRetry && typeof els.btnErrorRetry.focus === 'function') {
    els.btnErrorRetry.focus();
  }
}

function hideErrorCard() {
  lastMuteUiKey = '';
  if (els.errorCard) els.errorCard.hidden = true;
}

// Display aspect toggle (pixel 8:7 vs CRT 4:3)
function applyAspectMode(mode, persist = true) {
  const normalized = mode === 'crt' ? 'crt' : 'pixel';
  if (els.shell) els.shell.dataset.aspect = normalized;
  if (els.btnAspect) {
    els.btnAspect.dataset.aspectMode = normalized;
    els.btnAspect.setAttribute('aria-pressed', normalized === 'crt' ? 'true' : 'false');
    const codeSpan = els.btnAspect.querySelector('.util-code');
    if (codeSpan) codeSpan.textContent = normalized === 'crt' ? '4:3' : '8:7';
  }
  if (persist) safeLocalSet(ASPECT_STORAGE_KEY, normalized);
}

// Virtual controller visibility toggle (auto -> mobile shown, desktop hidden)
function isDesktopFinePointer() {
  return typeof window.matchMedia === 'function'
    && window.matchMedia('(hover: hover) and (pointer: fine)').matches;
}

function isVirtualControlsVisible() {
  const mode = els.shell ? els.shell.dataset.controls : 'auto';
  if (mode === 'shown') return true;
  if (mode === 'hidden') return false;
  return !isDesktopFinePointer();
}

function applyControlsMode(mode, persist = true) {
  const normalized = mode === 'shown' || mode === 'hidden' ? mode : 'auto';
  if (els.shell) els.shell.dataset.controls = normalized;
  if (els.btnControlsToggle) {
    els.btnControlsToggle.setAttribute('aria-pressed', isVirtualControlsVisible() ? 'true' : 'false');
  }
  if (persist) safeLocalSet(CONTROLS_STORAGE_KEY, normalized);
}

// Initialize persisted UI preferences before Frame 0
applyAspectMode(safeLocalGet(ASPECT_STORAGE_KEY) || 'pixel', false);
applyControlsMode(safeLocalGet(CONTROLS_STORAGE_KEY) || 'auto', false);

// Canvas 2D setup (alpha: false, zero per-frame allocations)
const ctx = els.canvas ? els.canvas.getContext('2d', { alpha: false }) : null;
if (ctx) {
  ctx.imageSmoothingEnabled = false;
}
const imageData = ctx ? ctx.createImageData(SCREEN_WIDTH, SCREEN_HEIGHT) : null;

// Core subsystems
let engine = null;
let ready = false;
let running = false;
let pageHidden = false;
let rafId = 0;
let lastTs = 0;
let accMs = 0;
let totalSteps = 0;
let bootInFlight = false;
let swRegistered = false;
let quickSaveHeldPrev = false;
let quickSaveClickPending = false;

// Rolling step-rate circular buffer (zero heap allocation, works with real & synthetic rAF clocks)
const rateTs = new Float64Array(64);
const rateSteps = new Float64Array(64);
let rateHead = 0;
let rateCount = 0;

function resetStepRateSampler() {
  rateHead = 0;
  rateCount = 0;
}

function recordStepRateSample(ts, steps) {
  rateTs[rateHead] = ts;
  rateSteps[rateHead] = steps;
  rateHead = (rateHead + 1) & 63;
  if (rateCount < 64) rateCount += 1;
}

function getStepRate() {
  if (rateCount < 2) return 0;
  const newestIdx = (rateHead - 1) & 63;
  const newestTs = rateTs[newestIdx];
  const newestSteps = rateSteps[newestIdx];

  let chosenIdx = newestIdx;
  for (let i = 1; i < rateCount; i++) {
    const idx = (newestIdx - i) & 63;
    const span = newestTs - rateTs[idx];
    if (span < 0) break;
    chosenIdx = idx;
    if (span >= 1000) break;
  }

  const spanMs = newestTs - rateTs[chosenIdx];
  if (spanMs < 50) return 0;
  return ((newestSteps - rateSteps[chosenIdx]) * 1000) / spanMs;
}

// Audio UI sync (writes DOM attributes ONLY when state changes)
function syncAudioUi({ uiState, muted }) {
  const errorHidden = !els.errorCard || els.errorCard.hidden;
  const key = `${uiState}|${muted}|${ready}|${errorHidden}`;
  if (key === lastMuteUiKey) return;
  lastMuteUiKey = key;

  if (els.btnMute) {
    els.btnMute.dataset.audioState = uiState;
    els.btnMute.setAttribute('aria-pressed', uiState === 'muted' ? 'true' : 'false');
    let label = 'Mute audio';
    if (uiState === 'muted') label = 'Unmute audio';
    else if (uiState === 'interrupted') label = 'Audio interrupted — tap to resume';
    else if (uiState === 'suspended') label = 'Tap to enable audio';
    else if (uiState === 'unavailable') label = 'Audio unavailable';
    els.btnMute.setAttribute('aria-label', label);
  }

  if (els.audioHint) {
    const showHint = ready && errorHidden && (uiState === 'suspended' || uiState === 'interrupted');
    if (showHint) {
      els.audioHint.textContent = uiState === 'interrupted' ? 'Tap to resume sound' : 'Tap to enable sound';
      els.audioHint.hidden = false;
    } else {
      els.audioHint.hidden = true;
    }
  }
}

const audio = new ZeldaAudioEngine({
  muteBtnEl: els.btnMute,
  onStateChange(info) {
    if (info.uiState === 'running') {
      recordEvent('audio_running', info.path);
    } else if (info.uiState === 'interrupted') {
      recordEvent('audio_interrupted');
    }
    syncAudioUi(info);
  },
});

const input = new InputController({
  deckEl: els.deck,
  dpadEl: els.dpad,
  abClusterEl: els.abCluster,
  btnAEl: els.btnA,
  btnBEl: els.btnB,
  btnStartEl: els.btnStart,
  btnSelectEl: els.btnSelect,
  btnQuickSaveEl: els.btnQuickSave,
  canvasEl: els.canvas,
  utilsEl: els.utils,
  errorCardEl: els.errorCard,
  statusToastEl: els.statusToast,
  onFirstGesture() {
    audio.unlock();
  },
  onGamepadChange(connected, id) {
    recordEvent(connected ? 'gamepad_connected' : 'gamepad_disconnected', id);
    if (connected) {
      showToast('Controller connected.', { level: 'info', durationMs: 2500 });
    } else {
      showToast('Controller disconnected.', { level: 'warn', durationMs: 2500 });
    }
  },
});

const persistence = createPersistenceController({
  onToast(msg, opts) {
    showToast(msg, opts);
  },
});

// Toolbar event listeners (pointer clicks blur button so Space/Enter stay routed to game)
function blurIfPointerClick(e, btn) {
  if (e && e.detail > 0 && btn && typeof btn.blur === 'function') {
    btn.blur();
  }
}

if (els.btnMute) {
  els.btnMute.addEventListener('click', (e) => {
    audio.toggleMute();
    blurIfPointerClick(e, els.btnMute);
  });
}

if (els.btnAspect) {
  els.btnAspect.addEventListener('click', (e) => {
    const next = els.shell?.dataset.aspect === 'crt' ? 'pixel' : 'crt';
    applyAspectMode(next, true);
    blurIfPointerClick(e, els.btnAspect);
  });
}

if (els.btnControlsToggle) {
  els.btnControlsToggle.addEventListener('click', (e) => {
    const next = isVirtualControlsVisible() ? 'hidden' : 'shown';
    applyControlsMode(next, true);
    blurIfPointerClick(e, els.btnControlsToggle);
  });
}

if (els.btnSaveExport) {
  els.btnSaveExport.addEventListener('click', (e) => {
    persistence.exportFile(engine);
    blurIfPointerClick(e, els.btnSaveExport);
  });
}

if (els.btnQuickSave) {
  els.btnQuickSave.addEventListener('click', (e) => {
    if (e && e.detail === 0 && engine && engine.isReady()) {
      if (running) {
        quickSaveClickPending = true;
      } else {
        persistence.flush(engine, { force: true, notify: true });
      }
    }
    blurIfPointerClick(e, els.btnQuickSave);
  });
}

if (els.inputSaveImport) {
  els.inputSaveImport.addEventListener('change', async () => {
    const file = els.inputSaveImport.files && els.inputSaveImport.files[0];
    if (!file) return;
    // Clear input immediately after capturing File ref so repeat/concurrent checks observe empty value cleanly
    els.inputSaveImport.value = '';
    try {
      await persistence.importFile(engine, file);
    } finally {
      els.inputSaveImport.value = '';
      if (typeof els.inputSaveImport.blur === 'function') {
        els.inputSaveImport.blur();
      }
    }
  });
}

if (els.btnErrorRetry) {
  els.btnErrorRetry.addEventListener('click', () => {
    boot();
  });
}


// --- Optional WebGL2 CRT scanline / phosphor post-processor (default OFF) ---
const CRT_STORAGE_KEY = 'zelda_blood_crt_v1';
let crtEnabled = false;
let crtGl = null;
let crtProgram = null;
let crtTex = null;
let crtLocRes = null;
let crtFailed = false;

const CRT_VS = `#version 300 es
in vec2 aPos;
out vec2 vUv;
void main() { vUv = aPos * 0.5 + 0.5; gl_Position = vec4(aPos, 0.0, 1.0); }`;

const CRT_FS = `#version 300 es
precision highp float;
uniform sampler2D uTex;
uniform vec2 uRes;
out vec4 outColor;
vec3 texelAt(vec2 t) { return texture(uTex, (t + 0.5) / vec2(256.0, 240.0)).rgb; }
void main() {
  vec2 p = gl_FragCoord.xy / uRes;
  vec2 c = p * 2.0 - 1.0;
  c *= 1.0 + 0.045 * dot(c, c);
  vec2 uv = c * 0.5 + 0.5;
  if (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0) { outColor = vec4(0.0, 0.0, 0.0, 1.0); return; }
  vec2 texel = floor(uv * vec2(256.0, 240.0));
  texel = min(texel, vec2(255.0, 239.0));
  vec3 col = texelAt(texel);
  vec3 glow = (texelAt(texel + vec2(1.0, 0.0)) + texelAt(texel - vec2(1.0, 0.0)) + texelAt(texel + vec2(0.0, 1.0)) + texelAt(texel - vec2(0.0, 1.0))) * 0.25;
  // scanlines locked to the 240 NES scanlines
  float scan = 0.68 + 0.32 * abs(sin(uv.y * 240.0 * 3.14159265));
  col = (col * 0.9 + glow * 0.24) * scan;
  // phosphor tint + vignette
  col *= vec3(1.02, 1.0, 0.96);
  col *= 1.0 - 0.2 * dot(c, c);
  outColor = vec4(col, 1.0);
}`;

function initCrtRenderer() {
  if (crtGl || crtFailed) return;
  const cv = els.crtCanvas;
  if (!cv) { crtFailed = true; return; }
  try {
    const gl = cv.getContext('webgl2', { antialias: false, alpha: false, preserveDrawingBuffer: false });
    if (!gl) { crtFailed = true; return; }
    const compile = (type, src) => {
      const sh = gl.createShader(type);
      gl.shaderSource(sh, src);
      gl.compileShader(sh);
      if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(sh) || 'shader');
      return sh;
    };
    const prog = gl.createProgram();
    gl.attachShader(prog, compile(gl.VERTEX_SHADER, CRT_VS));
    gl.attachShader(prog, compile(gl.FRAGMENT_SHADER, CRT_FS));
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog) || 'link');
    gl.useProgram(prog);
    const vbo = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    const loc = gl.getAttribLocation(prog, 'aPos');
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
    const tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    crtGl = gl;
    crtProgram = prog;
    crtTex = tex;
    crtLocRes = gl.getUniformLocation(prog, 'uRes');
    gl.uniform1i(gl.getUniformLocation(prog, 'uTex'), 0);
  } catch {
    crtFailed = true;
    crtGl = null;
  }
}

function renderCrtFrame() {
  if (!crtEnabled || crtFailed || !els.canvas) return;
  initCrtRenderer();
  if (!crtGl || !crtTex) return;
  const gl = crtGl;
  try {
    gl.viewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight);
    gl.bindTexture(gl.TEXTURE_2D, crtTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, els.canvas);
    gl.useProgram(crtProgram);
    gl.uniform2f(crtLocRes, gl.drawingBufferWidth, gl.drawingBufferHeight);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  } catch {
    crtFailed = true;
  }
}

function applyCrtMode(on, persist = false) {
  crtEnabled = Boolean(on);
  if (els.crtCanvas) els.crtCanvas.style.display = crtEnabled ? 'block' : 'none';
  if (els.btnCrt) {
    els.btnCrt.dataset.crtMode = crtEnabled ? 'on' : 'off';
    els.btnCrt.setAttribute('aria-pressed', crtEnabled ? 'true' : 'false');
    els.btnCrt.setAttribute('aria-label', crtEnabled ? 'Disable CRT scanline shader' : 'Enable CRT scanline shader');
  }
  if (persist) {
    safeLocalSet(CRT_STORAGE_KEY, crtEnabled ? '1' : '0');
  }
  if (crtEnabled) renderCrtFrame();
}

applyCrtMode(safeLocalGet(CRT_STORAGE_KEY) === '1', false);

if (els.btnCrt) {
  els.btnCrt.addEventListener('click', (e) => {
    applyCrtMode(!crtEnabled, true);
    blurIfPointerClick(e, els.btnCrt);
  });
}

// Fixed 60 Hz ProMotion-safe game loop
function pauseLoop() {
  running = false;
  if (rafId !== 0) {
    cancelAnimationFrame(rafId);
    rafId = 0;
  }
  lastTs = 0;
  accMs = 0;
  quickSaveHeldPrev = false;
}

function resumeLoop() {
  if (!ready || !engine || engine.isTrapped() || document.hidden || pageHidden || running) {
    return;
  }
  running = true;
  lastTs = 0;
  accMs = 0;
  rafId = requestAnimationFrame(tick);
}

function tick(ts) {
  if (!running || !engine || engine.isTrapped()) {
    rafId = 0;
    return;
  }

  if (lastTs === 0 || ts < lastTs) {
    lastTs = ts;
  }
  const dt = Math.min(Math.max(ts - lastTs, 0), MAX_DT_MS);
  lastTs = ts;
  accMs += dt;

  let stepped = 0;
  let stepFlags = 0;
  let quickSaveTriggered = quickSaveClickPending;
  quickSaveClickPending = false;
  while (accMs + STEP_EPS >= STEP_MS && stepped < MAX_STEPS) {
    const buttons = input.consumeFrameMask();
    const quickSaveDown = (buttons & BTN_QUICKSAVE) !== 0;
    if (quickSaveDown && !quickSaveHeldPrev) {
      quickSaveTriggered = true;
    }
    quickSaveHeldPrev = quickSaveDown;
    const flags = engine.stepFrame(buttons);
    if (engine.isTrapped()) {
      rafId = 0;
      return;
    }
    stepFlags |= flags;
    accMs = Math.max(0, accMs - STEP_MS);
    totalSteps += 1;
    stepped += 1;

    // Drain audio on every stepped tick (keeps Blood's 3200-sample ring clean & Worklet chunks 800-sample aligned)
    const drained = engine.drainAudio();
    if (engine.isTrapped()) {
      rafId = 0;
      return;
    }
    if (drained.count > 0) {
      audio.pushPcm(drained.view, drained.count);
    }
  }

  // Discard excess accumulator after hitting spiral-of-death cap so a +5000ms spike never bleeds into next rAF
  if (stepped >= MAX_STEPS && accMs >= STEP_MS) {
    accMs = 0;
  }

  recordStepRateSample(ts, totalSteps);

  // One composite draw per rAF (opengame-stability)
  if (stepped > 0 && ctx && imageData) {
    engine.renderInto(ctx, imageData);
    if (engine.isTrapped()) {
      rafId = 0;
      return;
    }
    renderCrtFrame();
    if (quickSaveTriggered) {
      persistence.flush(engine, { force: true, notify: true });
    } else if ((stepFlags & STEP_FLAG_SAVE_DIRTY) !== 0 || engine.isSaveDirty()) {
      persistence.flush(engine);
    }
  }

  if (running && !engine.isTrapped()) {
    rafId = requestAnimationFrame(tick);
  } else {
    rafId = 0;
  }
}

// Visibility, pagehide, pageshow (bfcache-safe), Page Lifecycle freeze/resume, and crash listeners
document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    recordEvent('visibility_hidden');
    pauseLoop();
    input.clearAll();
    if (engine) persistence.flush(engine, { force: true });
    audio.handleVisibilityHidden();
  } else {
    recordEvent('visibility_visible');
    const wasPageHidden = pageHidden;
    pageHidden = false;
    if (wasPageHidden && ready && engine && !engine.isTrapped()) {
      setSessionActive(true);
    }
    audio.handleVisibilityVisible();
    resumeLoop();
  }
});

window.addEventListener('pagehide', () => {
  recordEvent('pagehide');
  pageHidden = true;
  pauseLoop();
  input.clearAll();
  if (engine) persistence.flush(engine, { force: true });
  audio.handleVisibilityHidden();
  setSessionActive(false);
});

window.addEventListener('pageshow', (event) => {
  if ((event && event.persisted) || pageHidden) {
    recordEvent(event && event.persisted ? 'pageshow_bfcache' : 'pageshow_restore');
    pageHidden = false;
    if (ready && engine && !engine.isTrapped()) {
      setSessionActive(true);
    }
    if (!document.hidden) {
      audio.handleVisibilityVisible();
      resumeLoop();
    }
  }
});

document.addEventListener('freeze', () => {
  recordEvent('page_freeze');
  pauseLoop();
  input.clearAll();
  if (engine) persistence.flush(engine, { force: true });
  audio.handleVisibilityHidden();
});

document.addEventListener('resume', () => {
  recordEvent('page_resume');
  if (!document.hidden && !pageHidden) {
    audio.handleVisibilityVisible();
    resumeLoop();
  }
});

window.addEventListener('error', (event) => {
  persistCrashReport('window_error', {
    message: event?.message || 'Uncaught error',
    filename: event?.filename || '',
    lineno: event?.lineno || 0,
    colno: event?.colno || 0,
    stack: event?.error?.stack ? String(event.error.stack).slice(0, 4000) : '',
  });
});

window.addEventListener('unhandledrejection', (event) => {
  const reason = event?.reason;
  persistCrashReport('unhandled_rejection', {
    message: reason instanceof Error ? reason.message : String(reason),
    stack: reason instanceof Error && reason.stack ? String(reason.stack).slice(0, 4000) : '',
  });
});

function registerServiceWorkerOnce() {
  if (swRegistered) return;
  try {
    if (!window.isSecureContext) return;
    const sw = navigator.serviceWorker;
    if (!sw || typeof sw.register !== 'function') return;
    swRegistered = true;
    sw.register('./sw.js', { scope: './' }).catch(() => {
      // Non-fatal; offline cache unavailable in restricted contexts
    });
  } catch {
    // Non-fatal: Service Worker API blocked in a sandboxed iframe (e.g., OpenGame play wrapper)
  }
}

async function boot() {
  if (bootInFlight) return;
  bootInFlight = true;
  ready = false;
  setSessionActive(false);
  pauseLoop();
  input.clearAll();
  audio.clear();
  hideErrorCard();
  displayedProgress = 0;

  if (els.loadingOverlay) els.loadingOverlay.hidden = false;
  setBootProgress(5, 'Checking browser support...');
  recordEvent('boot_start');

  // Immediate capability gate (<1s before network fetch — opengame-mobile / opengame-accessibility)
  if (typeof WebAssembly !== 'object' || typeof WebAssembly.instantiate !== 'function') {
    bootInFlight = false;
    showErrorCard(
      'WebAssembly Required',
      'This browser does not support WebAssembly. Please open this game in Safari 15+, Chrome, Firefox, or Edge.',
      'Retry',
    );
    return;
  }
  if (!ctx || !imageData) {
    bootInFlight = false;
    showErrorCard(
      'Canvas 2D Unavailable',
      'Unable to initialize the 2D display surface required to render the game.',
      'Retry',
    );
    return;
  }

  if (engine) {
    engine.destroy();
    engine = null;
  }
  totalSteps = 0;
  quickSaveHeldPrev = false;
  quickSaveClickPending = false;
  resetStepRateSampler();

  try {
    setBootProgress(10, 'Loading ./zelda.wasm...');
    const created = await ZeldaWasmEngine.create({
      url: './zelda.wasm',
      seed: 1,
      onProgress(fraction) {
        setBootProgress(10 + fraction * 60, 'Loading ./zelda.wasm...');
      },
      onSlowNotice(url) {
        if (els.loadingText && !els.loadingOverlay?.hidden) {
          els.loadingText.textContent = `Slow connection — still loading ${url}...`;
        }
      },
      onTrap(report) {
        recordEvent('wasm_trap', report.trap ? report.trap.formatted : report.errorMessage);
        persistCrashReport('wasm_trap', report);
        pauseLoop();
        ready = false;
        setSessionActive(false);
        input.clearAll();
        audio.clear();
        const detail = report.trap
          ? `${report.trap.formatted} during ${report.opName}`
          : `${report.errorName}: ${report.errorMessage}`;
        showErrorCard('Engine Halted', detail, 'Restart Engine');
      },
    });

    engine = created;
    recordEvent('wasm_ready', `${engine.getMemoryBytes()}B`);
    setBootProgress(85, 'Restoring save memory...');

    const restoreRes = persistence.restore(engine);
    recordEvent('sram_restore', restoreRes.status);
    if (engine.isTrapped()) {
      return;
    }

    setBootProgress(95, 'Drawing first frame...');
    const rendered = engine.renderInto(ctx, imageData);
    if (engine.isTrapped()) {
      return;
    }
    if (rendered !== FRAMEBUFFER_BYTES) {
      throw new Error('Initial frame render failed.');
    }
    renderCrtFrame();

    // Reach 100% ONLY after WASM init, SRAM restore, and Frame 0 paint all succeed
    setBootProgress(100, 'Ready');
    if (els.loadingOverlay) els.loadingOverlay.hidden = true;

    ready = true;
    if (!pageHidden) setSessionActive(true);
    syncAudioUi({ uiState: audio.getUiState(), muted: audio.isMuted() });
    registerServiceWorkerOnce();
    resumeLoop();
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    recordEvent('boot_error', msg);
    persistCrashReport('boot_error', {
      message: msg,
      stack: err instanceof Error && err.stack ? String(err.stack).slice(0, 4000) : '',
    });
    showErrorCard('Unable to load game', msg, 'Retry');
  } finally {
    bootInFlight = false;
  }
}

// Strictly read-only diagnostic surface (Contract #5; zero mutators, zero gameplay branching)
window.__zeldaDebug = Object.freeze({
  isReady() {
    return Boolean(ready && engine && engine.isReady());
  },
  getTelemetry() {
    return ready && engine && engine.isReady() ? engine.readTelemetry() : null;
  },
  getInputMask() {
    return input.getMask();
  },
  getAudioState() {
    return audio.getState();
  },
  getFrameCount() {
    return totalSteps;
  },
  getAudioPath() {
    return audio.getPath();
  },
  getStepRate() {
    return getStepRate();
  },
});

boot();
