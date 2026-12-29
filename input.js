/* Multi-Touch Virtual NES Gamepad, Desktop Keyboard & Web Gamepad Input Controller
 * - Canonical NES $4016 bits 0..7 + bit 8 BTN_QUICKSAVE (0x0100) + SOCD sanitizer
 * - Simultaneous pointer-ID tracking (slide D-pad with 18% deadzone & 1.12x hysteresis +
 *   rock-thumb B/A cluster with 1.55x forgiveness + Start/Select/QuickSave pills)
 * - Separated live held getMask() vs frame-consumed consumeFrameMask() (tap pulse latches)
 * - Ghost-finger immunity on pointercancel, touchcancel, lostpointercapture, blur, pagehide, visibilitychange
 * - Guarded Android Chrome micro-haptics (zero-throw no-op on iOS Safari WebKit)
 */

export const BTN_A = 0x0001;          // Bit 0
export const BTN_B = 0x0002;          // Bit 1
export const BTN_SELECT = 0x0004;     // Bit 2
export const BTN_START = 0x0008;      // Bit 3
export const BTN_UP = 0x0010;         // Bit 4
export const BTN_DOWN = 0x0020;       // Bit 5
export const BTN_LEFT = 0x0040;       // Bit 6
export const BTN_RIGHT = 0x0080;      // Bit 7
export const BTN_QUICKSAVE = 0x0100;  // Bit 8
export const BTN_VALID_MASK = 0x01FF;
export const BTN_UD_MASK = 0x0030;
export const BTN_LR_MASK = 0x00C0;
export const BTN_DPAD_MASK = 0x00F0;

const DPAD_DEADZONE = 0.18;
const DPAD_HYSTERESIS = 1.12;
const AB_HIT_FORGIVENESS = 1.55;
const GAMEPAD_DEADZONE = 0.4;

const KEY_MAP = Object.freeze({
  KeyX: BTN_A,
  KeyK: BTN_A,
  Space: BTN_A,
  KeyZ: BTN_B,
  KeyJ: BTN_B,
  ShiftLeft: BTN_SELECT,
  ShiftRight: BTN_SELECT,
  Enter: BTN_START,
  KeyP: BTN_START,
  ArrowUp: BTN_UP,
  KeyW: BTN_UP,
  ArrowDown: BTN_DOWN,
  KeyS: BTN_DOWN,
  ArrowLeft: BTN_LEFT,
  KeyA: BTN_LEFT,
  ArrowRight: BTN_RIGHT,
  KeyD: BTN_RIGHT,
  F2: BTN_QUICKSAVE,
});

export function sanitizeSocd(mask) {
  let clean = (mask >>> 0) & BTN_VALID_MASK;
  if ((clean & BTN_UD_MASK) === BTN_UD_MASK) clean &= ~BTN_UD_MASK;
  if ((clean & BTN_LR_MASK) === BTN_LR_MASK) clean &= ~BTN_LR_MASK;
  return clean;
}

function triggerHaptic(ms = 8) {
  if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
    try {
      navigator.vibrate(ms);
    } catch {
      // Safe no-op on restricted contexts / pre-activation
    }
  }
}

function trySetPointerCapture(el, pointerId) {
  if (el && typeof el.setPointerCapture === 'function') {
    try {
      el.setPointerCapture(pointerId);
    } catch {
      // Synthetic PointerEvents throw NotFoundError; window listeners handle move/up/cancel
    }
  }
}

function evaluateDpad(dpadEl, clientX, clientY, prevAxis) {
  const rect = dpadEl.getBoundingClientRect();
  const radius = Math.min(rect.width, rect.height) * 0.5;
  if (radius <= 0) return { mask: 0, axis: null };

  const dx = clientX - (rect.left + rect.width * 0.5);
  const dy = clientY - (rect.top + rect.height * 0.5);
  if (Math.hypot(dx, dy) < radius * DPAD_DEADZONE) {
    return { mask: 0, axis: null };
  }

  const ax = Math.abs(dx);
  const ay = Math.abs(dy);
  let horizontal;
  if (prevAxis === 'h') {
    horizontal = !(ay > ax * DPAD_HYSTERESIS);
  } else if (prevAxis === 'v') {
    horizontal = ax > ay * DPAD_HYSTERESIS;
  } else {
    horizontal = ax > ay;
  }

  if (horizontal) {
    return { mask: dx < 0 ? BTN_LEFT : BTN_RIGHT, axis: 'h' };
  }
  return { mask: dy < 0 ? BTN_UP : BTN_DOWN, axis: 'v' };
}

function evaluateAbCluster(btnA, btnB, clientX, clientY, fallbackMask = 0) {
  let mask = 0;
  if (btnA) {
    const rA = btnA.getBoundingClientRect();
    const radA = Math.min(rA.width, rA.height) * 0.5;
    if (radA > 0) {
      const dA = Math.hypot(clientX - (rA.left + rA.width * 0.5), clientY - (rA.top + rA.height * 0.5));
      if (dA <= radA * AB_HIT_FORGIVENESS) mask |= BTN_A;
    }
  }
  if (btnB) {
    const rB = btnB.getBoundingClientRect();
    const radB = Math.min(rB.width, rB.height) * 0.5;
    if (radB > 0) {
      const dB = Math.hypot(clientX - (rB.left + rB.width * 0.5), clientY - (rB.top + rB.height * 0.5));
      if (dB <= radB * AB_HIT_FORGIVENESS) mask |= BTN_B;
    }
  }
  return mask !== 0 ? mask : fallbackMask;
}

function isEditableElement(el) {
  if (!el || el.nodeType !== 1) return false;
  const tag = el.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  return Boolean(el.isContentEditable);
}

export class InputController {
  #els;
  #onFirstGesture;
  #onGamepadChange;
  #activePointers = new Map();
  #heldKeys = new Set();
  #pulseFrames = new Uint8Array(9);
  #handledEvents = new WeakSet();
  #lastTouchPointerMs = -1e9;
  #gamepadMask = 0;
  #lastVisualMask = -1;
  #cleanups = [];
  #destroyed = false;

  constructor({
    deckEl,
    dpadEl,
    abClusterEl,
    btnAEl,
    btnBEl,
    btnStartEl,
    btnSelectEl,
    btnQuickSaveEl,
    canvasEl,
    utilsEl,
    errorCardEl,
    statusToastEl,
    onFirstGesture,
    onGamepadChange,
  }) {
    this.#els = {
      deckEl,
      dpadEl,
      abClusterEl,
      btnAEl,
      btnBEl,
      btnStartEl,
      btnSelectEl,
      btnQuickSaveEl,
      canvasEl,
      utilsEl,
      errorCardEl,
      statusToastEl,
    };
    this.#onFirstGesture = typeof onFirstGesture === 'function' ? onFirstGesture : null;
    this.#onGamepadChange = typeof onGamepadChange === 'function' ? onGamepadChange : null;

    this.#bindEvents();
    this.#syncVisuals(0);
  }

  #listen(target, type, handler, options) {
    if (!target) return;
    target.addEventListener(type, handler, options);
    this.#cleanups.push(() => target.removeEventListener(type, handler, options));
  }

  #notifyGesture() {
    if (this.#onFirstGesture) {
      try {
        this.#onFirstGesture();
      } catch {}
    }
  }

  #latchBits(mask, framesForButton = 1) {
    for (let bit = 0; bit < 9; bit++) {
      if ((mask & (1 << bit)) !== 0) {
        const minFrames = bit === 8 ? Math.max(2, framesForButton) : framesForButton;
        if (this.#pulseFrames[bit] < minFrames) {
          this.#pulseFrames[bit] = minFrames;
        }
      }
    }
  }

  #clearDpadPulses() {
    this.#pulseFrames[4] = 0;
    this.#pulseFrames[5] = 0;
    this.#pulseFrames[6] = 0;
    this.#pulseFrames[7] = 0;
  }

  #purgeTouchFallbackPointers() {
    if (this.#activePointers.size === 0) return;
    for (const key of this.#activePointers.keys()) {
      if (key < 0) {
        this.#activePointers.delete(key);
      }
    }
  }

  #bindEvents() {
    const {
      deckEl,
      dpadEl,
      abClusterEl,
      btnAEl,
      btnBEl,
      btnStartEl,
      btnSelectEl,
      btnQuickSaveEl,
      canvasEl,
    } = this.#els;

    // Suppress Android Chrome long-press menus/selection ONLY on gamepad & canvas (never toolbar!)
    const prevent = (e) => {
      if (e.cancelable) e.preventDefault();
    };
    for (const surface of [deckEl, canvasEl]) {
      this.#listen(surface, 'contextmenu', prevent);
      this.#listen(surface, 'selectstart', prevent);
      this.#listen(surface, 'dragstart', prevent);
    }

    // D-pad pointer events
    const onDpadDown = (e) => {
      if (this.#handledEvents.has(e)) return;
      this.#handledEvents.add(e);
      if (typeof e.button === 'number' && e.button !== 0) return;
      if (e.pointerType === 'touch') {
        this.#lastTouchPointerMs = performance.now();
        this.#purgeTouchFallbackPointers();
      }
      if (e.cancelable) e.preventDefault();
      this.#notifyGesture();
      if (e.pointerType === 'touch') {
        this.#lastTouchPointerMs = performance.now();
      }
      trySetPointerCapture(dpadEl, e.pointerId);

      const { mask, axis } = evaluateDpad(dpadEl, e.clientX, e.clientY, null);
      this.#activePointers.set(e.pointerId, {
        role: 'dpad',
        mask,
        axis,
        pointerType: e.pointerType || 'touch',
        captureEl: dpadEl,
      });
      if (mask !== 0) {
        this.#clearDpadPulses();
        this.#latchBits(mask, 1);
        triggerHaptic(8);
      }
      this.#syncVisuals(this.getMask());
    };
    this.#listen(dpadEl, 'pointerdown', onDpadDown);

    // Rock-thumb B/A cluster (handles direct #btn-a/#btn-b AND #ab-cluster bridge, bubble-safe)
    const makeAbDown = (fallbackMask) => (e) => {
      if (this.#handledEvents.has(e)) return;
      this.#handledEvents.add(e);
      if (typeof e.button === 'number' && e.button !== 0) return;
      if (e.pointerType === 'touch') {
        this.#lastTouchPointerMs = performance.now();
        this.#purgeTouchFallbackPointers();
      }
      if (e.cancelable) e.preventDefault();
      this.#notifyGesture();
      if (e.pointerType === 'touch') {
        this.#lastTouchPointerMs = performance.now();
      }
      trySetPointerCapture(abClusterEl || e.currentTarget, e.pointerId);

      const mask = evaluateAbCluster(btnAEl, btnBEl, e.clientX, e.clientY, fallbackMask);
      this.#activePointers.set(e.pointerId, {
        role: 'ab',
        mask,
        axis: null,
        pointerType: e.pointerType || 'touch',
        captureEl: abClusterEl || e.currentTarget,
      });
      if (mask !== 0) {
        this.#latchBits(mask, 1);
        triggerHaptic(8);
      }
      this.#syncVisuals(this.getMask());
    };
    this.#listen(btnAEl, 'pointerdown', makeAbDown(BTN_A));
    this.#listen(btnBEl, 'pointerdown', makeAbDown(BTN_B));
    this.#listen(abClusterEl, 'pointerdown', makeAbDown(0));

    // Discrete pill buttons (SELECT, START, QUICKSAVE)
    const bindDiscreteButton = (el, bitMask, pulseMin) => {
      const onDown = (e) => {
        if (this.#handledEvents.has(e)) return;
        this.#handledEvents.add(e);
        if (typeof e.button === 'number' && e.button !== 0) return;
        if (e.pointerType === 'touch') {
          this.#lastTouchPointerMs = performance.now();
          this.#purgeTouchFallbackPointers();
        }
        if (e.cancelable) e.preventDefault();
        this.#notifyGesture();
        if (e.pointerType === 'touch') {
          this.#lastTouchPointerMs = performance.now();
        }
        trySetPointerCapture(el, e.pointerId);

        this.#activePointers.set(e.pointerId, {
          role: 'button',
          mask: bitMask,
          axis: null,
          pointerType: e.pointerType || 'touch',
          captureEl: el,
        });
        this.#latchBits(bitMask, pulseMin);
        triggerHaptic(8);
        this.#syncVisuals(this.getMask());
      };
      this.#listen(el, 'pointerdown', onDown);
    };
    bindDiscreteButton(btnSelectEl, BTN_SELECT, 1);
    bindDiscreteButton(btnStartEl, BTN_START, 1);
    bindDiscreteButton(btnQuickSaveEl, BTN_QUICKSAVE, 2);

    // Unified move handler (bound on controls AND window for both captured & synthetic events)
    const onPointerMove = (e) => {
      if (this.#handledEvents.has(e)) return;
      const entry = this.#activePointers.get(e.pointerId);
      if (!entry) return;
      this.#handledEvents.add(e);

      if (entry.role === 'dpad') {
        const next = evaluateDpad(dpadEl, e.clientX, e.clientY, entry.axis);
        if (next.mask !== entry.mask) {
          this.#clearDpadPulses();
          if (next.mask !== 0) {
            this.#latchBits(next.mask, 1);
            triggerHaptic(8);
          }
          entry.mask = next.mask;
          entry.axis = next.axis;
          this.#syncVisuals(this.getMask());
        } else {
          entry.axis = next.axis;
        }
      } else if (entry.role === 'ab') {
        const nextMask = evaluateAbCluster(btnAEl, btnBEl, e.clientX, e.clientY, 0);
        if (nextMask !== entry.mask) {
          const rising = nextMask & ~entry.mask;
          if (rising !== 0) {
            this.#latchBits(rising, 1);
            triggerHaptic(8);
          }
          entry.mask = nextMask;
          this.#syncVisuals(this.getMask());
        }
      }
    };

    const onPointerUp = (e) => {
      if (this.#handledEvents.has(e)) return;
      if (!this.#activePointers.has(e.pointerId)) return;
      this.#handledEvents.add(e);
      this.#activePointers.delete(e.pointerId);
      this.#syncVisuals(this.getMask());
    };

    // Separate abnormal capture loss (no preceding pointerup) from normal tap release
    const onLostPointerCapture = (e) => {
      if (this.#handledEvents.has(e)) return;
      if (!this.#activePointers.has(e.pointerId)) return;
      this.#handledEvents.add(e);
      this.#activePointers.delete(e.pointerId);
      this.#pulseFrames.fill(0);
      this.#syncVisuals(this.getMask());
    };

    const onPointerCancel = (e) => {
      if (this.#handledEvents.has(e)) return;
      if (this.#activePointers.has(e.pointerId)) {
        this.#handledEvents.add(e);
        this.#activePointers.delete(e.pointerId);
        this.#pulseFrames.fill(0);
        this.#syncVisuals(this.getMask());
        return;
      }
      // Unmatched pointercancel outside #gamepad-deck (e.g. Finger 2 on #btn-mute) must not wipe Finger 1 on #dpad.
      // Preserve defensive clear-all for wildcard synthetic pointercancel (pointerId === 0 / non-numeric) or in-deck cancels.
      const isWildcard = typeof e.pointerId !== 'number' || e.pointerId === 0;
      const isInDeck = Boolean(deckEl && typeof Node !== 'undefined' && e.target instanceof Node && deckEl.contains(e.target));
      if (!isWildcard && !isInDeck) {
        return;
      }
      this.#handledEvents.add(e);
      this.#activePointers.clear();
      this.#pulseFrames.fill(0);
      this.#syncVisuals(this.getMask());
    };

    const controlEls = [dpadEl, abClusterEl, btnAEl, btnBEl, btnStartEl, btnSelectEl, btnQuickSaveEl];
    for (const el of controlEls) {
      this.#listen(el, 'pointermove', onPointerMove);
      this.#listen(el, 'pointerup', onPointerUp);
      this.#listen(el, 'pointercancel', onPointerCancel);
      this.#listen(el, 'lostpointercapture', onLostPointerCapture);
    }
    this.#listen(window, 'pointermove', onPointerMove);
    this.#listen(window, 'pointerup', onPointerUp);
    this.#listen(window, 'pointercancel', onPointerCancel);

    // Prevent iOS Safari zoom/scroll on #gamepad-deck & support synthetic TouchEvent fallback
    const onTouchStart = (e) => {
      if (e.cancelable) e.preventDefault();
      const skipFallback = performance.now() - this.#lastTouchPointerMs <= 32;
      this.#notifyGesture();
      if (skipFallback) return;
      for (const touch of e.changedTouches) {
        const key = -(touch.identifier + 1);
        const target = touch.target && typeof touch.target.closest === 'function' ? touch.target : null;
        if (target && target.closest('#dpad')) {
          const { mask, axis } = evaluateDpad(dpadEl, touch.clientX, touch.clientY, null);
          this.#activePointers.set(key, { role: 'dpad', mask, axis, pointerType: 'touch', captureEl: dpadEl });
          if (mask !== 0) {
            this.#clearDpadPulses();
            this.#latchBits(mask, 1);
            triggerHaptic(8);
          }
        } else if (target && target.closest('#ab-cluster')) {
          const fallback = target.closest('#btn-a') ? BTN_A : (target.closest('#btn-b') ? BTN_B : 0);
          const mask = evaluateAbCluster(btnAEl, btnBEl, touch.clientX, touch.clientY, fallback);
          this.#activePointers.set(key, { role: 'ab', mask, axis: null, pointerType: 'touch', captureEl: abClusterEl });
          if (mask !== 0) {
            this.#latchBits(mask, 1);
            triggerHaptic(8);
          }
        } else if (target && target.closest('#btn-start')) {
          this.#activePointers.set(key, { role: 'button', mask: BTN_START, axis: null, pointerType: 'touch', captureEl: btnStartEl });
          this.#latchBits(BTN_START, 1);
          triggerHaptic(8);
        } else if (target && target.closest('#btn-select')) {
          this.#activePointers.set(key, { role: 'button', mask: BTN_SELECT, axis: null, pointerType: 'touch', captureEl: btnSelectEl });
          this.#latchBits(BTN_SELECT, 1);
          triggerHaptic(8);
        } else if (target && target.closest('#btn-quicksave')) {
          this.#activePointers.set(key, { role: 'button', mask: BTN_QUICKSAVE, axis: null, pointerType: 'touch', captureEl: btnQuickSaveEl });
          this.#latchBits(BTN_QUICKSAVE, 2);
          triggerHaptic(8);
        }
      }
      this.#syncVisuals(this.getMask());
    };

    const onTouchMove = (e) => {
      if (e.cancelable) e.preventDefault();
      for (const touch of e.changedTouches) {
        const key = -(touch.identifier + 1);
        const entry = this.#activePointers.get(key);
        if (!entry) continue;
        if (entry.role === 'dpad') {
          const next = evaluateDpad(dpadEl, touch.clientX, touch.clientY, entry.axis);
          if (next.mask !== entry.mask) {
            this.#clearDpadPulses();
            if (next.mask !== 0) {
              this.#latchBits(next.mask, 1);
              triggerHaptic(8);
            }
            entry.mask = next.mask;
            entry.axis = next.axis;
          } else {
            entry.axis = next.axis;
          }
        } else if (entry.role === 'ab') {
          const nextMask = evaluateAbCluster(btnAEl, btnBEl, touch.clientX, touch.clientY, 0);
          const rising = nextMask & ~entry.mask;
          if (rising !== 0) {
            this.#latchBits(rising, 1);
            triggerHaptic(8);
          }
          entry.mask = nextMask;
        }
      }
      this.#syncVisuals(this.getMask());
    };

    const onTouchEnd = (e) => {
      for (const touch of e.changedTouches) {
        this.#activePointers.delete(-(touch.identifier + 1));
      }
      this.#syncVisuals(this.getMask());
    };

    const onTouchCancel = (e) => {
      if (this.#handledEvents.has(e)) return;
      const list = e && e.changedTouches;
      if (list && typeof list.length === 'number' && list.length > 0 && deckEl) {
        let matchedAny = false;
        let anyInDeck = false;
        for (let i = 0; i < list.length; i++) {
          const t = list[i];
          if (!t) continue;
          const key = -(t.identifier + 1);
          if (this.#activePointers.has(key)) {
            this.#activePointers.delete(key);
            matchedAny = true;
          }
          if (typeof Node !== 'undefined' && t.target instanceof Node && deckEl.contains(t.target)) {
            anyInDeck = true;
          }
        }
        if (!matchedAny && !anyInDeck) {
          return;
        }
        this.#handledEvents.add(e);
        if (anyInDeck && !matchedAny) {
          this.#activePointers.clear();
        }
        this.#pulseFrames.fill(0);
        this.#syncVisuals(this.getMask());
        return;
      }
      this.#handledEvents.add(e);
      this.#activePointers.clear();
      this.#pulseFrames.fill(0);
      this.#syncVisuals(this.getMask());
    };

    this.#listen(deckEl, 'touchstart', onTouchStart, { passive: false });
    this.#listen(deckEl, 'touchmove', onTouchMove, { passive: false });
    this.#listen(deckEl, 'touchend', onTouchEnd, { passive: true });
    this.#listen(deckEl, 'touchcancel', onTouchCancel, { passive: true });
    this.#listen(window, 'touchcancel', onTouchCancel, { passive: true });

    // Keyboard input with WCAG 2.1.2 dialog, toolbar, toast & modifier guards
    const onKeyDown = (e) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (isEditableElement(e.target)) return;

      const errCard = this.#els.errorCardEl
        || (typeof document !== 'undefined' ? document.getElementById('error-card') : null);
      if (errCard && !errCard.hidden) {
        return;
      }

      const active = document.activeElement;
      const inUiControl = Boolean(
        active
        && active !== canvasEl
        && active !== document.body
        && active !== document.documentElement
        && typeof active.closest === 'function'
        && active.closest('button, a, input, select, textarea, [role="button"], .shell-utils, #error-card, #status-toast')
        && !(deckEl && deckEl.contains(active)),
      );
      if (inUiControl) {
        if (e.code === 'Escape') {
          const toastEl = this.#els.statusToastEl
            || (typeof document !== 'undefined' ? document.getElementById('status-toast') : null);
          if (toastEl && !toastEl.hidden && toastEl.contains(active)) {
            const dismissBtn = toastEl.querySelector('#btn-toast-dismiss');
            if (dismissBtn && typeof dismissBtn.click === 'function') {
              dismissBtn.click();
            } else {
              toastEl.hidden = true;
            }
          }
          if (canvasEl && typeof canvasEl.focus === 'function') {
            canvasEl.focus();
          }
          e.preventDefault();
          return;
        }
        if (
          e.code === 'Tab'
          || e.code === 'ShiftLeft'
          || e.code === 'ShiftRight'
          || e.code === 'Enter'
          || e.code === 'Space'
        ) {
          return;
        }
      }

      const bit = KEY_MAP[e.code];
      if (!bit) return;

      e.preventDefault();
      this.#notifyGesture();
      if (!e.repeat) {
        this.#latchBits(bit, bit === BTN_QUICKSAVE ? 2 : 1);
      }
      this.#heldKeys.add(e.code);
      this.#syncVisuals(this.getMask());
    };

    const onKeyUp = (e) => {
      if (this.#heldKeys.delete(e.code)) {
        this.#syncVisuals(this.getMask());
      }
    };

    this.#listen(window, 'keydown', onKeyDown);
    this.#listen(window, 'keyup', onKeyUp);

    // Ghost-finger immunity on window blur, pagehide, and tab hide
    const onClearAll = () => this.clearAll();
    const onVisChange = () => {
      if (document.hidden || document.visibilityState === 'hidden') {
        this.clearAll();
      }
    };
    this.#listen(window, 'blur', onClearAll);
    this.#listen(window, 'pagehide', onClearAll);
    this.#listen(document, 'visibilitychange', onVisChange);

    // Hardware Web Gamepad API connect/disconnect
    this.#listen(window, 'gamepadconnected', (e) => {
      const id = e && e.gamepad ? String(e.gamepad.id || 'Gamepad') : 'Gamepad';
      if (this.#onGamepadChange) {
        try { this.#onGamepadChange(true, id); } catch {}
      }
    });
    this.#listen(window, 'gamepaddisconnected', (e) => {
      this.#gamepadMask = 0;
      const id = e && e.gamepad ? String(e.gamepad.id || 'Gamepad') : 'Gamepad';
      if (this.#onGamepadChange) {
        try { this.#onGamepadChange(false, id); } catch {}
      }
      this.#syncVisuals(this.getMask());
    });
  }

  #computeTouchMask() {
    if (this.#activePointers.size === 0) return 0;
    let mask = 0;
    for (const entry of this.#activePointers.values()) {
      mask |= entry.mask;
    }
    return mask;
  }

  #computeKeyboardMask() {
    if (this.#heldKeys.size === 0) return 0;
    let mask = 0;
    for (const code of this.#heldKeys) {
      const bit = KEY_MAP[code];
      if (bit) mask |= bit;
    }
    return mask;
  }

  #pollGamepadMask() {
    if (typeof navigator === 'undefined' || typeof navigator.getGamepads !== 'function') {
      this.#gamepadMask = 0;
      return 0;
    }
    let mask = 0;
    try {
      const pads = navigator.getGamepads();
      if (pads) {
        for (let i = 0; i < pads.length; i++) {
          const pad = pads[i];
          if (!pad || !pad.connected) continue;
          const b = pad.buttons || [];
          const ax = pad.axes || [];
          if (b[0]?.pressed) mask |= BTN_A;
          if (b[1]?.pressed || b[2]?.pressed) mask |= BTN_B;
          if (b[8]?.pressed) mask |= BTN_SELECT;
          if (b[9]?.pressed) mask |= BTN_START;
          if (b[12]?.pressed || (ax.length > 1 && ax[1] < -GAMEPAD_DEADZONE)) mask |= BTN_UP;
          if (b[13]?.pressed || (ax.length > 1 && ax[1] > GAMEPAD_DEADZONE)) mask |= BTN_DOWN;
          if (b[14]?.pressed || (ax.length > 0 && ax[0] < -GAMEPAD_DEADZONE)) mask |= BTN_LEFT;
          if (b[15]?.pressed || (ax.length > 0 && ax[0] > GAMEPAD_DEADZONE)) mask |= BTN_RIGHT;
        }
      }
    } catch {
      mask = 0;
    }
    this.#gamepadMask = mask;
    return mask;
  }

  #syncVisuals(mask) {
    if (mask === this.#lastVisualMask) return;
    this.#lastVisualMask = mask;

    const { dpadEl, btnAEl, btnBEl, btnStartEl, btnSelectEl, btnQuickSaveEl } = this.#els;

    if (dpadEl) {
      let dir = 'none';
      if ((mask & BTN_UP) !== 0) dir = 'up';
      else if ((mask & BTN_DOWN) !== 0) dir = 'down';
      else if ((mask & BTN_LEFT) !== 0) dir = 'left';
      else if ((mask & BTN_RIGHT) !== 0) dir = 'right';
      if (dpadEl.dataset.activeDir !== dir) {
        dpadEl.dataset.activeDir = dir;
      }
    }

    const syncBtn = (el, pressed) => {
      if (!el) return;
      const val = pressed ? 'true' : 'false';
      if (el.dataset.pressed !== val) {
        el.dataset.pressed = val;
      }
    };
    syncBtn(btnAEl, (mask & BTN_A) !== 0);
    syncBtn(btnBEl, (mask & BTN_B) !== 0);
    syncBtn(btnStartEl, (mask & BTN_START) !== 0);
    syncBtn(btnSelectEl, (mask & BTN_SELECT) !== 0);
    syncBtn(btnQuickSaveEl, (mask & BTN_QUICKSAVE) !== 0);
  }

  /**
   * Read-only live sanitized held mask (immediately 0 on pointerup/pointercancel/blur).
   * Exposed via window.__zeldaDebug.getInputMask().
   */
  getMask() {
    if (this.#destroyed) return 0;
    return sanitizeSocd(this.#computeTouchMask() | this.#computeKeyboardMask() | this.#pollGamepadMask());
  }

  sampleMask() {
    return this.getMask();
  }

  /**
   * Called ONCE per 60 Hz stepped tick in app.js.
   * Merges live held inputs with active tap-pulse latches (>=1f NES, >=2f QuickSave)
   * so sub-16ms fast taps never drop, applies SOCD, and updates visuals only on change.
   */
  consumeFrameMask() {
    if (this.#destroyed) return 0;
    const held = this.#computeTouchMask() | this.#computeKeyboardMask() | this.#pollGamepadMask();
    let pulse = 0;
    for (let bit = 0; bit < 9; bit++) {
      if (this.#pulseFrames[bit] > 0) {
        pulse |= (1 << bit);
        this.#pulseFrames[bit] -= 1;
      }
    }
    if ((held & BTN_DPAD_MASK) !== 0) {
      // Live held direction takes precedence over any decaying D-pad pulse bit
      pulse &= ~BTN_DPAD_MASK;
    }
    const finalMask = sanitizeSocd(held | pulse);
    this.#syncVisuals(finalMask);
    return finalMask;
  }

  clearAll() {
    this.#activePointers.clear();
    this.#heldKeys.clear();
    this.#gamepadMask = 0;
    this.#pulseFrames.fill(0);
    this.#syncVisuals(0);
  }

  destroy() {
    if (this.#destroyed) return;
    this.#destroyed = true;
    this.clearAll();
    while (this.#cleanups.length > 0) {
      const fn = this.#cleanups.pop();
      try { fn(); } catch {}
    }
  }
}

export function createInputController(opts) {
  return new InputController(opts);
}
