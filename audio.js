/* Cross-Platform iOS Safari + Android Chrome + Desktop Dual-Path Web Audio Engine
 * - navigator.audioSession.type = 'playback' (iOS 17+ silent-switch override)
 * - Synchronous first-gesture AudioContext unlock + 1-sample silent kick
 * - Automatic 'interrupted' / 'suspended' recovery via statechange + visibility + gesture re-arm
 * - Path A: AudioWorkletNode (./audio-worklet.js) with transferable buffer pool
 * - Path B: Scheduled 2-frame (1600-sample) AudioBufferSourceNode fallback with 120ms drift clamp
 * - Master GainNode (15ms mute ramp) -> AnalyserNode (fftSize=256, window.__zeldaAudioAnalyser) -> destination
 */

const MUTE_STORAGE_KEY = 'zelda_blood_muted_v1';
const SOURCE_SAMPLE_RATE = 48000;
const PATH_B_BATCH_SAMPLES = 1600; // 2 frames @ 800 samples/frame (33.33ms)
const PATH_B_LEAD_SEC = 0.030;
const PATH_B_MAX_DRIFT_SEC = 0.120;
const MUTE_RAMP_SEC = 0.015;
const MAX_POOL_SIZE = 8;
const MAX_PRE_WORKLET_FRAMES = 4;
const MUTE_BTN_AWAIT_CLICK_MS = 120;
const MUTE_BTN_ENTER_CLICK_MS = 250;
const CAPTURE_PASSIVE_OPTS = Object.freeze({ capture: true, passive: true });
const BUBBLE_PASSIVE_OPTS = Object.freeze({ capture: false, passive: true });

function isPrimaryPointerDown(event) {
  return Boolean(event && (typeof event.button !== 'number' || event.button === 0));
}

function isSpaceKey(event) {
  return Boolean(event && (event.key === ' ' || event.key === 'Spacebar' || event.code === 'Space'));
}

function isEnterKey(event) {
  return Boolean(event && (event.key === 'Enter' || event.code === 'Enter' || event.code === 'NumpadEnter'));
}

function isOtherPointer(trackedId, event) {
  if (trackedId === null) return false;
  if (!event || typeof event.pointerId !== 'number') return false;
  // Synthetic PointerEvent without explicit pointerId defaults to 0; treat as wildcard against concrete IDs
  if (event.pointerId === 0 && trackedId !== 0) return false;
  return event.pointerId !== trackedId;
}

function isSameConcretePointer(trackedId, event) {
  if (trackedId === null || trackedId === 0) return false;
  return Boolean(event && typeof event.pointerId === 'number' && event.pointerId === trackedId);
}

function getAudioContextCtor() {
  if (typeof window === 'undefined') return null;
  return window.AudioContext || window.webkitAudioContext || null;
}

function configureAudioSession() {
  if (typeof navigator !== 'undefined' && 'audioSession' in navigator && navigator.audioSession) {
    try {
      navigator.audioSession.type = 'playback';
    } catch {
      // Safe no-op on Android Chrome / restricted environments
    }
  }
}

function readStoredMute() {
  try {
    return globalThis.localStorage?.getItem(MUTE_STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

function writeStoredMute(muted) {
  try {
    globalThis.localStorage?.setItem(MUTE_STORAGE_KEY, muted ? '1' : '0');
  } catch {
    // Safe no-op in Safari Private Mode / blocked storage
  }
}

export class ZeldaAudioEngine {
  #ctx = null;
  #masterGain = null;
  #compressor = null;
  #makeupGain = null;
  #analyser = null;
  #workletNode = null;
  #workletLoading = false;
  #audioPath = 'idle'; // 'idle' | 'worklet' | 'buffer-source'
  #muted = false;
  #destroyed = false;
  #available = false;
  #gestureArmed = false;
  #muteBtnEl = null;
  // Formal 5-state #btn-mute unlock-vs-mute suppression FSM:
  // 'idle' | 'holding-pointer' | 'holding-touch' | 'holding-key' | 'awaiting-click'
  #muteBtnState = 'idle';
  #muteBtnPointerId = null;
  #muteBtnPointerType = '';
  #muteBtnTouchId = null;
  #muteBtnKey = null; // 'space' | 'enter' | null
  #muteBtnArmEvent = null;
  #muteBtnClearTimer = 0;
  #muteBtnListenersArmed = false;
  #ctxStateHandler = null;
  #isHidden = false;
  #suspendPending = false;
  #resumeRefusals = 0;

  // Path A buffer pool & pre-worklet startup queue
  #pool = [];
  #preWorkletQueue = [];

  // Path B batched AudioBufferSourceNode scheduler
  #batchBuf = new Float32Array(PATH_B_BATCH_SAMPLES);
  #batchFill = 0;
  #nextTime = 0;
  #activeSources = new Set();

  #onStateChange = null;
  #lastEmittedUiState = null;

  constructor({ onStateChange, muteBtnEl } = {}) {
    this.#onStateChange = typeof onStateChange === 'function' ? onStateChange : null;
    this.#muteBtnEl = muteBtnEl || null;
    this.#available = getAudioContextCtor() !== null;
    this.#muted = readStoredMute();
    this.#isHidden = typeof document !== 'undefined' ? Boolean(document.hidden) : false;
    if (typeof window !== 'undefined') {
      window.__zeldaAudioAnalyser = null;
    }
    configureAudioSession();
    this.#armGestureListeners();
    this.#emitUiState();
  }

  #getMuteBtnEl() {
    if (this.#muteBtnEl) return this.#muteBtnEl;
    if (typeof document !== 'undefined') return document.getElementById('btn-mute');
    return null;
  }

  #isInsideMuteBtn(target) {
    const btn = this.#getMuteBtnEl();
    if (!btn || !target) return false;
    if (target === btn) return true;
    if (typeof btn.contains === 'function' && typeof Node !== 'undefined' && target instanceof Node) {
      return btn.contains(target);
    }
    if (typeof target.closest === 'function') {
      return Boolean(target.closest('#btn-mute'));
    }
    return false;
  }

  #isEventTargetMuteBtn(event) {
    if (!event) return false;
    if (this.#isInsideMuteBtn(event.target)) return true;
    if (event.type === 'touchstart' && event.changedTouches && typeof event.changedTouches.length === 'number') {
      for (let i = 0; i < event.changedTouches.length; i++) {
        const t = event.changedTouches[i];
        if (t && this.#isInsideMuteBtn(t.target)) return true;
      }
    }
    return false;
  }

  #findMuteBtnTouch(touchList) {
    if (!touchList || typeof touchList.length !== 'number') return null;
    for (let i = 0; i < touchList.length; i++) {
      const t = touchList[i];
      if (t && this.#isInsideMuteBtn(t.target)) return t;
    }
    return touchList.length > 0 ? touchList[0] : null;
  }

  #findTouchById(touchList, touchId) {
    if (!touchList || typeof touchList.length !== 'number') return null;
    if (touchId === null) return touchList.length > 0 ? touchList[0] : null;
    for (let i = 0; i < touchList.length; i++) {
      const t = touchList[i];
      if (t && t.identifier === touchId) return t;
    }
    return null;
  }

  #isPointInMuteBtn(point, fallbackTarget, isTrusted = false) {
    const btn = this.#getMuteBtnEl();
    if (!btn) return false;
    const r = typeof btn.getBoundingClientRect === 'function' ? btn.getBoundingClientRect() : null;
    const cx = point ? point.clientX : NaN;
    const cy = point ? point.clientY : NaN;
    const sx = point ? point.screenX : NaN;
    const sy = point ? point.screenY : NaN;
    const trusted = isTrusted === true || Boolean(point && point.isTrusted === true);
    const hasCoords = Number.isFinite(cx)
      && Number.isFinite(cy)
      && (trusted || !(cx === 0 && cy === 0 && sx === 0 && sy === 0));
    if (hasCoords && r && r.width > 0 && r.height > 0) {
      return cx >= r.left && cx <= r.right && cy >= r.top && cy <= r.bottom;
    }
    return this.#isInsideMuteBtn(fallbackTarget);
  }

  #clearMuteBtnTimer() {
    if (this.#muteBtnClearTimer) {
      clearTimeout(this.#muteBtnClearTimer);
      this.#muteBtnClearTimer = 0;
    }
  }

  #armMuteBtnListeners() {
    if (this.#muteBtnListenersArmed || this.#destroyed || typeof window === 'undefined') {
      return;
    }
    this.#muteBtnListenersArmed = true;
    window.addEventListener('pointerdown', this.#onMuteBtnPendingInput, CAPTURE_PASSIVE_OPTS);
    window.addEventListener('touchstart', this.#onMuteBtnPendingInput, CAPTURE_PASSIVE_OPTS);
    window.addEventListener('keydown', this.#onMuteBtnPendingInput, CAPTURE_PASSIVE_OPTS);
    window.addEventListener('pointerup', this.#onMuteBtnPointerRelease, CAPTURE_PASSIVE_OPTS);
    window.addEventListener('pointercancel', this.#onMuteBtnPointerRelease, CAPTURE_PASSIVE_OPTS);
    window.addEventListener('touchend', this.#onMuteBtnTouchRelease, CAPTURE_PASSIVE_OPTS);
    window.addEventListener('touchcancel', this.#onMuteBtnTouchRelease, CAPTURE_PASSIVE_OPTS);
    window.addEventListener('keyup', this.#onMuteBtnKeyRelease, CAPTURE_PASSIVE_OPTS);
    // CRITICAL: bubble-phase (capture: false) so child element blur (e.g. #game-canvas -> #btn-mute) never aborts!
    window.addEventListener('blur', this.#onMuteBtnAbort, BUBBLE_PASSIVE_OPTS);
    window.addEventListener('pagehide', this.#onMuteBtnAbort, BUBBLE_PASSIVE_OPTS);
  }

  #disarmMuteBtnListeners() {
    if (!this.#muteBtnListenersArmed || typeof window === 'undefined') {
      return;
    }
    this.#muteBtnListenersArmed = false;
    window.removeEventListener('pointerdown', this.#onMuteBtnPendingInput, CAPTURE_PASSIVE_OPTS);
    window.removeEventListener('touchstart', this.#onMuteBtnPendingInput, CAPTURE_PASSIVE_OPTS);
    window.removeEventListener('keydown', this.#onMuteBtnPendingInput, CAPTURE_PASSIVE_OPTS);
    window.removeEventListener('pointerup', this.#onMuteBtnPointerRelease, CAPTURE_PASSIVE_OPTS);
    window.removeEventListener('pointercancel', this.#onMuteBtnPointerRelease, CAPTURE_PASSIVE_OPTS);
    window.removeEventListener('touchend', this.#onMuteBtnTouchRelease, CAPTURE_PASSIVE_OPTS);
    window.removeEventListener('touchcancel', this.#onMuteBtnTouchRelease, CAPTURE_PASSIVE_OPTS);
    window.removeEventListener('keyup', this.#onMuteBtnKeyRelease, CAPTURE_PASSIVE_OPTS);
    window.removeEventListener('blur', this.#onMuteBtnAbort, BUBBLE_PASSIVE_OPTS);
    window.removeEventListener('pagehide', this.#onMuteBtnAbort, BUBBLE_PASSIVE_OPTS);
  }

  #resetMuteBtnState() {
    this.#muteBtnState = 'idle';
    this.#muteBtnPointerId = null;
    this.#muteBtnPointerType = '';
    this.#muteBtnTouchId = null;
    this.#muteBtnKey = null;
    this.#muteBtnArmEvent = null;
    this.#clearMuteBtnTimer();
    this.#disarmMuteBtnListeners();
  }

  #enterMuteBtnHoldingPointer(event) {
    if (this.#destroyed) return;
    this.#clearMuteBtnTimer();
    this.#muteBtnState = 'holding-pointer';
    this.#muteBtnPointerId = typeof event.pointerId === 'number' ? event.pointerId : null;
    this.#muteBtnPointerType = typeof event.pointerType === 'string' ? event.pointerType : '';
    this.#muteBtnTouchId = null;
    this.#muteBtnKey = null;
    this.#muteBtnArmEvent = event;
    this.#armMuteBtnListeners();
  }

  #enterMuteBtnHoldingTouch(event) {
    if (this.#destroyed) return;
    this.#clearMuteBtnTimer();
    const touch = this.#findMuteBtnTouch(event && event.changedTouches);
    this.#muteBtnState = 'holding-touch';
    this.#muteBtnPointerId = null;
    this.#muteBtnPointerType = '';
    this.#muteBtnTouchId = touch && typeof touch.identifier === 'number' ? touch.identifier : null;
    this.#muteBtnKey = null;
    this.#muteBtnArmEvent = event;
    this.#armMuteBtnListeners();
  }

  #enterMuteBtnHoldingKey(event, keyKind) {
    if (this.#destroyed) return;
    this.#clearMuteBtnTimer();
    this.#muteBtnState = 'holding-key';
    this.#muteBtnPointerId = null;
    this.#muteBtnPointerType = '';
    this.#muteBtnTouchId = null;
    this.#muteBtnKey = keyKind;
    this.#muteBtnArmEvent = event;
    this.#armMuteBtnListeners();
  }

  #enterMuteBtnAwaitingClick(ms = MUTE_BTN_AWAIT_CLICK_MS, armEvent = null, keyKind = null) {
    if (this.#destroyed) return;
    this.#clearMuteBtnTimer();
    this.#muteBtnState = 'awaiting-click';
    this.#muteBtnPointerId = null;
    this.#muteBtnPointerType = '';
    this.#muteBtnTouchId = null;
    this.#muteBtnKey = keyKind;
    this.#muteBtnArmEvent = armEvent;
    this.#armMuteBtnListeners();
    this.#muteBtnClearTimer = setTimeout(() => {
      this.#muteBtnClearTimer = 0;
      this.#resetMuteBtnState();
    }, ms);
  }

  #onMuteBtnAbort = (event) => {
    if (this.#destroyed || this.#muteBtnState === 'idle') return;
    if (event && event.type === 'blur' && typeof window !== 'undefined' && event.target && event.target !== window) {
      return;
    }
    this.#resetMuteBtnState();
  };

  #onMuteBtnPendingInput = (event) => {
    if (this.#destroyed || this.#muteBtnState === 'idle' || !event) return;
    if (event === this.#muteBtnArmEvent) return;

    const ctxRunning = Boolean(this.#ctx && this.#ctx.state === 'running');
    const isMuteBtn = this.#isEventTargetMuteBtn(event);

    if (event.type === 'pointerdown') {
      if (
        this.#muteBtnState === 'holding-pointer'
        && isSameConcretePointer(this.#muteBtnPointerId, event)
      ) {
        this.#resetMuteBtnState();
        return;
      }
      if (isMuteBtn && ctxRunning && isPrimaryPointerDown(event)) {
        this.#resetMuteBtnState();
        return;
      }
      if (!isMuteBtn && this.#muteBtnState === 'holding-key') {
        this.#resetMuteBtnState();
      }
      return;
    }

    if (event.type === 'touchstart') {
      if (this.#muteBtnState === 'holding-pointer' && this.#muteBtnPointerType !== 'mouse') {
        return;
      }
      if (isMuteBtn && ctxRunning) {
        this.#resetMuteBtnState();
      }
      return;
    }

    if (event.type === 'keydown') {
      if (this.#muteBtnState === 'holding-key') {
        if (event.key === 'Tab' || event.key === 'Escape') {
          this.#resetMuteBtnState();
          return;
        }
        if (this.#muteBtnKey === 'space' && isSpaceKey(event) && event.repeat) {
          return;
        }
      }
      if (
        isMuteBtn
        && ctxRunning
        && !event.repeat
        && !event.ctrlKey && !event.altKey && !event.metaKey
        && (isSpaceKey(event) || isEnterKey(event))
      ) {
        this.#resetMuteBtnState();
      }
    }
  };

  #onMuteBtnPointerRelease = (event) => {
    if (this.#destroyed || this.#muteBtnState !== 'holding-pointer') return;
    // CRITICAL (N4a): Guard pointerId BEFORE pointercancel so Finger 2 cancel on #dpad NEVER clears Finger 1!
    if (isOtherPointer(this.#muteBtnPointerId, event)) return;

    if (event && event.type === 'pointercancel') {
      this.#resetMuteBtnState();
      return;
    }

    // Ignore non-primary button release (e.g. chorded right-click release while holding primary button)
    if (event && typeof event.button === 'number' && event.button !== 0) {
      return;
    }

    if (!this.#isPointInMuteBtn(event, event && event.target, Boolean(event && event.isTrusted))) {
      this.#resetMuteBtnState();
    } else {
      this.#enterMuteBtnAwaitingClick(MUTE_BTN_AWAIT_CLICK_MS);
    }
  };

  #onMuteBtnTouchRelease = (event) => {
    if (this.#destroyed) return;

    // Support synthetic touchcancel-only cancellation while in 'holding-pointer' (touch/unknown pointerType)
    if (this.#muteBtnState === 'holding-pointer') {
      if (!event || event.type !== 'touchcancel' || this.#muteBtnPointerType === 'mouse') {
        return;
      }
      const list = event.changedTouches;
      if (list && typeof list.length === 'number' && list.length > 0) {
        let hitsMuteBtn = false;
        for (let i = 0; i < list.length; i++) {
          if (list[i] && this.#isInsideMuteBtn(list[i].target)) {
            hitsMuteBtn = true;
            break;
          }
        }
        if (!hitsMuteBtn) return;
      }
      this.#resetMuteBtnState();
      return;
    }

    if (this.#muteBtnState !== 'holding-touch') return;

    const list = event && event.changedTouches;
    let matchedTouch = null;
    if (this.#muteBtnTouchId !== null && list && typeof list.length === 'number' && list.length > 0) {
      matchedTouch = this.#findTouchById(list, this.#muteBtnTouchId);
      if (!matchedTouch) {
        return;
      }
    } else if (list && typeof list.length === 'number' && list.length > 0) {
      matchedTouch = list[0];
    }

    if (event && event.type === 'touchcancel') {
      this.#resetMuteBtnState();
      return;
    }

    const point = matchedTouch || event;
    const fallbackTarget = (matchedTouch && matchedTouch.target) || (event && event.target);
    if (!this.#isPointInMuteBtn(point, fallbackTarget, Boolean(event && event.isTrusted))) {
      this.#resetMuteBtnState();
    } else {
      this.#enterMuteBtnAwaitingClick(MUTE_BTN_AWAIT_CLICK_MS);
    }
  };

  #onMuteBtnKeyRelease = (event) => {
    if (this.#destroyed) return;
    if (this.#muteBtnState === 'holding-key') {
      if (this.#muteBtnKey === 'space' && !isSpaceKey(event)) return;
      if (this.#muteBtnKey === 'enter' && !isEnterKey(event)) return;
      if (this.#isInsideMuteBtn(event && event.target)) {
        this.#enterMuteBtnAwaitingClick(MUTE_BTN_AWAIT_CLICK_MS);
      } else {
        this.#resetMuteBtnState();
      }
      return;
    }
    if (this.#muteBtnState === 'awaiting-click' && this.#muteBtnKey === 'enter' && isEnterKey(event)) {
      if (!this.#isInsideMuteBtn(event && event.target)) {
        this.#resetMuteBtnState();
      }
    }
  };

  #onGesture = (event) => {
    if (this.#destroyed) return;
    if (event && event.type === 'keydown') {
      if (
        event.key === 'Shift'
        || event.key === 'Control'
        || event.key === 'Alt'
        || event.key === 'Meta'
        || event.ctrlKey
        || event.altKey
        || event.metaKey
      ) {
        return;
      }
    }
    const wasInactive = !this.#ctx
      || this.#ctx.state === 'suspended'
      || this.#ctx.state === 'interrupted';
    const isMuteBtn = this.#isEventTargetMuteBtn(event);

    if (wasInactive && isMuteBtn && event) {
      if (event.type === 'pointerdown') {
        if (isPrimaryPointerDown(event)) {
          this.#enterMuteBtnHoldingPointer(event);
        }
      } else if (event.type === 'touchstart') {
        if (this.#muteBtnState !== 'holding-pointer' || this.#muteBtnPointerType === 'mouse') {
          this.#enterMuteBtnHoldingTouch(event);
        }
      } else if (event.type === 'keydown') {
        if (isSpaceKey(event) && !event.repeat) {
          this.#enterMuteBtnHoldingKey(event, 'space');
        } else if (isEnterKey(event) && !event.repeat) {
          this.#enterMuteBtnAwaitingClick(MUTE_BTN_ENTER_CLICK_MS, event, 'enter');
        }
      }
    }

    this.unlock();
  };

  #armGestureListeners() {
    if (this.#gestureArmed || this.#destroyed || !this.#available || typeof window === 'undefined') {
      return;
    }
    this.#gestureArmed = true;
    window.addEventListener('pointerdown', this.#onGesture, CAPTURE_PASSIVE_OPTS);
    window.addEventListener('touchstart', this.#onGesture, CAPTURE_PASSIVE_OPTS);
    window.addEventListener('keydown', this.#onGesture, CAPTURE_PASSIVE_OPTS);
  }

  #disarmGestureListeners() {
    if (!this.#gestureArmed || typeof window === 'undefined') return;
    this.#gestureArmed = false;
    window.removeEventListener('pointerdown', this.#onGesture, CAPTURE_PASSIVE_OPTS);
    window.removeEventListener('touchstart', this.#onGesture, CAPTURE_PASSIVE_OPTS);
    window.removeEventListener('keydown', this.#onGesture, CAPTURE_PASSIVE_OPTS);
  }

  /**
   * Synchronous first-gesture AudioContext unlock (and 'interrupted'/'suspended' recovery).
   * Must execute synchronously before any await for iOS Safari user-activation rules.
   */
  unlock() {
    if (this.#destroyed) return false;
    const AudioCtx = getAudioContextCtor();
    if (!AudioCtx) {
      this.#available = false;
      this.#emitUiState();
      return false;
    }

    configureAudioSession();

    if (!this.#ctx) {
      let ctx;
      try {
        ctx = new AudioCtx({ sampleRate: SOURCE_SAMPLE_RATE, latencyHint: 'interactive' });
      } catch {
        try {
          ctx = new AudioCtx();
        } catch {
          this.#available = false;
          this.#emitUiState();
          return false;
        }
      }
      this.#ctx = ctx;

      const gain = ctx.createGain();
      gain.gain.setValueAtTime(this.#muted ? 0.0 : 1.0, ctx.currentTime);
      this.#masterGain = gain;

      // Mastering chain: mute gain -> soft-knee compressor -> makeup gain -> analyser -> destination
      const comp = ctx.createDynamicsCompressor();
      comp.threshold.setValueAtTime(-12, ctx.currentTime);
      comp.knee.setValueAtTime(16, ctx.currentTime);
      comp.ratio.setValueAtTime(3, ctx.currentTime);
      comp.attack.setValueAtTime(0.003, ctx.currentTime);
      comp.release.setValueAtTime(0.2, ctx.currentTime);
      this.#compressor = comp;

      const makeup = ctx.createGain();
      makeup.gain.setValueAtTime(1.38, ctx.currentTime);
      this.#makeupGain = makeup;

      const analyser = ctx.createAnalyser();
      analyser.fftSize = 256;
      analyser.smoothingTimeConstant = 0.8;
      this.#analyser = analyser;

      gain.connect(comp);
      comp.connect(makeup);
      makeup.connect(analyser);
      analyser.connect(ctx.destination);
      if (typeof window !== 'undefined') {
        window.__zeldaAudioAnalyser = analyser;
      }

      // 1-sample silent kick unlocks WebKit/iOS audio hardware synchronously
      try {
        const kickBuf = ctx.createBuffer(1, 1, ctx.sampleRate || SOURCE_SAMPLE_RATE);
        const kickSrc = ctx.createBufferSource();
        kickSrc.buffer = kickBuf;
        kickSrc.connect(gain);
        kickSrc.onended = () => {
          try { kickSrc.disconnect(); } catch {}
        };
        kickSrc.start(0);
      } catch {
        // Non-fatal
      }

      this.#suspendPending = false;
      const onStateChange = () => {
        if (this.#destroyed || this.#ctx !== ctx) return;
        const st = ctx.state;
        if (st === 'running' && this.#isHidden) {
          this.#suspendForHidden(ctx);
          this.#armGestureListeners();
          this.#emitUiState();
          return;
        }
        if (st === 'interrupted' || st === 'suspended') {
          this.#armGestureListeners();
        } else if (st === 'running') {
          this.#disarmGestureListeners();
        }
        this.#emitUiState();
      };
      this.#ctxStateHandler = onStateChange;
      ctx.addEventListener('statechange', onStateChange);

      this.#selectStreamingPath();
    }

    const ctx = this.#ctx;
    if (ctx && (ctx.state === 'suspended' || ctx.state === 'interrupted')) {
      try {
        const p = ctx.resume();
        if (p && typeof p.then === 'function') {
          p.then(() => {
            if (this.#destroyed || this.#ctx !== ctx) return;
            if (this.#isHidden) {
              this.#suspendForHidden(ctx);
              this.#armGestureListeners();
              this.#emitUiState();
              return;
            }
            if (ctx.state === 'running') {
              this.#disarmGestureListeners();
            }
            this.#emitUiState();
          }).catch(() => {
            if (this.#destroyed || this.#ctx !== ctx) return;
            this.#resumeRefusals++;
            this.#armGestureListeners();
            this.#emitUiState();
          });
        } else if (ctx.state === 'running') {
          if (this.#isHidden) {
            this.#suspendForHidden(ctx);
            this.#armGestureListeners();
          } else {
            this.#disarmGestureListeners();
          }
        }
      } catch {
        this.#resumeRefusals++;
        this.#armGestureListeners();
      }
    } else if (ctx && ctx.state === 'running') {
      if (this.#isHidden) {
        this.#suspendForHidden(ctx);
        this.#armGestureListeners();
      } else {
        this.#disarmGestureListeners();
      }
    }

    this.#emitUiState();
    return true;
  }

  #selectStreamingPath() {
    const ctx = this.#ctx;
    if (!ctx) return;
    const canWorklet = Boolean(
      typeof window !== 'undefined'
      && window.isSecureContext
      && ctx.audioWorklet
      && typeof ctx.audioWorklet.addModule === 'function'
      && typeof AudioWorkletNode === 'function',
    );

    if (canWorklet) {
      this.#startWorklet();
    } else {
      this.#activateBufferSourcePath();
    }
  }

  #activateBufferSourcePath() {
    this.#workletLoading = false;
    this.#audioPath = 'buffer-source';
    this.#nextTime = 0;
    this.#batchFill = 0;
    if (this.#preWorkletQueue.length > 0) {
      const queued = this.#preWorkletQueue.splice(0, this.#preWorkletQueue.length);
      if (!this.#isHidden && this.#ctx && this.#ctx.state === 'running') {
        for (const frame of queued) {
          this.#pushBufferSource(frame, frame.length);
        }
      }
    }
    this.#emitUiState();
  }

  async #startWorklet() {
    const ctx = this.#ctx;
    if (!ctx || this.#workletLoading || this.#workletNode) return;
    this.#workletLoading = true;
    this.#audioPath = 'worklet-loading';
    try {
      await ctx.audioWorklet.addModule('./audio-worklet.js');
      if (this.#destroyed || this.#ctx !== ctx) return;
      const node = new AudioWorkletNode(ctx, 'zelda-pcm-processor', {
        numberOfInputs: 0,
        numberOfOutputs: 1,
        outputChannelCount: [2],
        processorOptions: { sourceSampleRate: SOURCE_SAMPLE_RATE },
      });
      node.port.onmessage = (event) => {
        const returned = event.data;
        if (returned instanceof Float32Array && this.#pool.length < MAX_POOL_SIZE) {
          this.#pool.push(returned);
        }
      };
      node.connect(this.#masterGain);
      this.#workletNode = node;
      this.#workletLoading = false;
      this.#audioPath = 'worklet';

      if (this.#preWorkletQueue.length > 0) {
        const queued = this.#preWorkletQueue.splice(0, this.#preWorkletQueue.length);
        if (!this.#isHidden && this.#ctx && this.#ctx.state === 'running') {
          for (const frame of queued) {
            this.#pushWorklet(frame, frame.length);
          }
        }
      }
      this.#emitUiState();
    } catch {
      if (!this.#destroyed && this.#ctx === ctx) {
        this.#activateBufferSourcePath();
      }
    }
  }

  pushPcm(pcmView, count) {
    if (this.#destroyed || !pcmView || count <= 0) return;
    const ctx = this.#ctx;
    if (!ctx || ctx.state !== 'running') {
      // Drop pre-unlock / suspended samples cleanly (caller still drains Blood's ring)
      return;
    }

    if (this.#audioPath === 'worklet' && this.#workletNode) {
      this.#pushWorklet(pcmView, count);
      return;
    }

    if (this.#workletLoading) {
      if (this.#preWorkletQueue.length >= MAX_PRE_WORKLET_FRAMES) {
        this.#preWorkletQueue.shift();
      }
      const copy = new Float32Array(count);
      for (let i = 0; i < count; i++) {
        const s = pcmView[i];
        copy[i] = Number.isFinite(s) ? (s > 0.95 ? 0.95 : s < -0.95 ? -0.95 : s) : 0;
      }
      this.#preWorkletQueue.push(copy);
      return;
    }

    if (this.#audioPath === 'buffer-source') {
      this.#pushBufferSource(pcmView, count);
    }
  }

  #acquireTransferBuffer(count) {
    for (let i = this.#pool.length - 1; i >= 0; i--) {
      if (this.#pool[i].length === count) {
        const buf = this.#pool[i];
        this.#pool.splice(i, 1);
        return buf;
      }
    }
    return new Float32Array(count);
  }

  #pushWorklet(pcmView, count) {
    if (!this.#workletNode) return;
    const buf = this.#acquireTransferBuffer(count);
    for (let i = 0; i < count; i++) {
      const s = pcmView[i];
      buf[i] = Number.isFinite(s) ? (s > 0.95 ? 0.95 : s < -0.95 ? -0.95 : s) : 0;
    }
    try {
      this.#workletNode.port.postMessage({ type: 'samples', buffer: buf, count }, [buf.buffer]);
    } catch {
      // Fallback safely if worklet port fails
      this.#activateBufferSourcePath();
    }
  }

  #pushBufferSource(pcmView, count) {
    const ctx = this.#ctx;
    if (!ctx || !this.#masterGain) return;

    let offset = 0;
    while (offset < count) {
      const space = PATH_B_BATCH_SAMPLES - this.#batchFill;
      const take = Math.min(space, count - offset);
      for (let i = 0; i < take; i++) {
        const s = pcmView[offset + i];
        this.#batchBuf[this.#batchFill + i] = Number.isFinite(s)
          ? (s > 0.95 ? 0.95 : s < -0.95 ? -0.95 : s)
          : 0;
      }
      this.#batchFill += take;
      offset += take;

      if (this.#batchFill === PATH_B_BATCH_SAMPLES) {
        const ab = ctx.createBuffer(1, PATH_B_BATCH_SAMPLES, SOURCE_SAMPLE_RATE);
        ab.copyToChannel(this.#batchBuf, 0);

        const now = ctx.currentTime;
        if (this.#nextTime < now + 0.005 || this.#nextTime > now + PATH_B_MAX_DRIFT_SEC) {
          this.#nextTime = now + PATH_B_LEAD_SEC;
        }

        const src = ctx.createBufferSource();
        src.buffer = ab;
        src.connect(this.#masterGain);
        this.#activeSources.add(src);
        src.onended = () => {
          this.#activeSources.delete(src);
          try { src.disconnect(); } catch {}
        };
        try {
          src.start(this.#nextTime);
        } catch {
          this.#activeSources.delete(src);
          try { src.disconnect(); } catch {}
        }
        this.#nextTime += PATH_B_BATCH_SAMPLES / SOURCE_SAMPLE_RATE;
        this.#batchFill = 0;
      }
    }
  }

  clear() {
    this.#preWorkletQueue.length = 0;
    this.#batchFill = 0;
    this.#nextTime = 0;
    if (this.#workletNode) {
      try {
        this.#workletNode.port.postMessage({ type: 'clear' });
      } catch {}
    }
    for (const src of this.#activeSources) {
      try { src.stop(); } catch {}
      try { src.disconnect(); } catch {}
    }
    this.#activeSources.clear();
  }

  #suspendForHidden(ctx) {
    if (!ctx || this.#destroyed || this.#ctx !== ctx || ctx.state !== 'running' || this.#suspendPending) {
      return;
    }
    try {
      const sp = ctx.suspend();
      if (sp && typeof sp.then === 'function') {
        this.#suspendPending = true;
        sp.then(() => {
          this.#suspendPending = false;
          if (this.#destroyed || this.#ctx !== ctx) return;
          if (!this.#isHidden && ctx.state !== 'closed') {
            this.#resumeForVisible(ctx);
            return;
          }
          this.#emitUiState();
        }).catch(() => {
          this.#suspendPending = false;
          if (this.#destroyed || this.#ctx !== ctx) return;
          if (!this.#isHidden && ctx.state !== 'closed') {
            this.#resumeForVisible(ctx);
            return;
          }
          this.#emitUiState();
        });
      }
    } catch {}
  }

  #resumeForVisible(ctx) {
    if (!ctx || this.#destroyed || this.#ctx !== ctx || ctx.state === 'closed') {
      return;
    }
    if (this.#suspendPending) {
      this.#armGestureListeners();
      return;
    }
    if (ctx.state === 'running') {
      this.#disarmGestureListeners();
      this.#emitUiState();
      return;
    }
    this.#armGestureListeners();
    try {
      const p = ctx.resume();
      if (p && typeof p.then === 'function') {
        p.then(() => {
          if (this.#destroyed || this.#ctx !== ctx) return;
          if (this.#isHidden) {
            this.#suspendForHidden(ctx);
            this.#armGestureListeners();
            this.#emitUiState();
            return;
          }
          if (ctx.state === 'running') {
            this.#disarmGestureListeners();
          }
          this.#emitUiState();
        }).catch(() => {
          if (this.#destroyed || this.#ctx !== ctx) return;
          this.#armGestureListeners();
          this.#emitUiState();
        });
      } else if (ctx.state === 'running') {
        if (this.#isHidden) {
          this.#suspendForHidden(ctx);
          this.#armGestureListeners();
        } else {
          this.#disarmGestureListeners();
        }
        this.#emitUiState();
      }
    } catch {
      this.#armGestureListeners();
    }
  }

  handleVisibilityHidden() {
    if (this.#destroyed) return;
    this.#isHidden = true;
    this.#resetMuteBtnState();
    this.clear();
    this.#suspendForHidden(this.#ctx);
    this.#armGestureListeners();
    this.#emitUiState();
  }

  handleVisibilityVisible() {
    if (this.#destroyed) return;
    this.#isHidden = false;
    configureAudioSession();
    this.#resumeForVisible(this.#ctx);
    this.#emitUiState();
  }

  toggleMute() {
    if (this.#destroyed) return false;
    if (!this.#available) {
      this.#emitUiState();
      return false;
    }

    // If user activated #btn-mute while locked/suspended/interrupted, gesture unlocked/resumed ctx
    if (this.#muteBtnState !== 'idle') {
      this.#resetMuteBtnState();
      if (this.#muted) {
        this.#setMuted(false);
      }
      this.unlock();
      this.#emitUiState();
      return this.#muted;
    }

    if (!this.#ctx) {
      this.#muted = false;
      writeStoredMute(false);
      this.unlock();
      return this.#muted;
    }

    if (this.#ctx.state === 'suspended' || this.#ctx.state === 'interrupted') {
      this.#setMuted(false);
      this.unlock();
      return this.#muted;
    }

    this.#setMuted(!this.#muted);
    return this.#muted;
  }

  #setMuted(nextMuted) {
    this.#muted = Boolean(nextMuted);
    writeStoredMute(this.#muted);
    if (this.#ctx && this.#masterGain) {
      const now = this.#ctx.currentTime;
      const g = this.#masterGain.gain;
      try {
        g.cancelScheduledValues(now);
        g.setValueAtTime(g.value, now);
        g.linearRampToValueAtTime(this.#muted ? 0.0 : 1.0, now + MUTE_RAMP_SEC);
      } catch {
        g.value = this.#muted ? 0.0 : 1.0;
      }
    }
    this.#emitUiState();
  }

  isMuted() {
    return this.#muted;
  }

  /** Raw Web Audio state exposed via window.__zeldaDebug.getAudioState() */
  getState() {
    if (!this.#available) return 'unavailable';
    return this.#ctx ? this.#ctx.state : 'suspended';
  }

  /** Canonical #btn-mute data-audio-state: suspended | running | muted | interrupted | unavailable */
  getUiState() {
    if (!this.#available) return 'unavailable';
    if (!this.#ctx) return 'suspended';
    const st = this.#ctx.state;
    if (st === 'interrupted') return 'interrupted';
    if (st !== 'running') return 'suspended';
    return this.#muted ? 'muted' : 'running';
  }

  getPath() {
    return this.#audioPath;
  }

  getAnalyser() {
    return this.#analyser;
  }

  getResumeRefusals() {
    return this.#resumeRefusals;
  }

  #emitUiState() {
    const uiState = this.getUiState();
    const rawState = this.getState();
    const key = `${uiState}|${rawState}|${this.#muted}|${this.#audioPath}`;
    if (key === this.#lastEmittedUiState) return;
    this.#lastEmittedUiState = key;
    if (this.#onStateChange) {
      try {
        this.#onStateChange({
          uiState,
          rawState,
          muted: this.#muted,
          path: this.#audioPath,
          unlocked: Boolean(this.#ctx && this.#ctx.state === 'running'),
        });
      } catch {}
    }
  }

  destroy() {
    if (this.#destroyed) return;
    this.#destroyed = true;
    this.#suspendPending = false;
    this.#resetMuteBtnState();
    this.#disarmGestureListeners();
    this.clear();
    if (this.#workletNode) {
      try { this.#workletNode.port.onmessage = null; } catch {}
      try { this.#workletNode.port.postMessage({ type: 'stop' }); } catch {}
      try { this.#workletNode.disconnect(); } catch {}
      this.#workletNode = null;
    }
    if (this.#masterGain) {
      try { this.#masterGain.disconnect(); } catch {}
      this.#masterGain = null;
    }
    if (this.#compressor) {
      try { this.#compressor.disconnect(); } catch {}
      this.#compressor = null;
    }
    if (this.#makeupGain) {
      try { this.#makeupGain.disconnect(); } catch {}
      this.#makeupGain = null;
    }
    if (this.#analyser) {
      try { this.#analyser.disconnect(); } catch {}
      this.#analyser = null;
    }
    if (this.#ctx) {
      if (this.#ctxStateHandler) {
        try { this.#ctx.removeEventListener('statechange', this.#ctxStateHandler); } catch {}
        this.#ctxStateHandler = null;
      }
      try {
        const cp = this.#ctx.close();
        if (cp && typeof cp.catch === 'function') cp.catch(() => {});
      } catch {}
      this.#ctx = null;
    }
    if (typeof window !== 'undefined') {
      window.__zeldaAudioAnalyser = null;
    }
    this.#pool.length = 0;
    this.#audioPath = 'idle';
  }
}

export function createAudioEngine(opts) {
  return new ZeldaAudioEngine(opts);
}
