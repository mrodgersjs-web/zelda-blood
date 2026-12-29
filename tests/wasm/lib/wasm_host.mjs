// Layer 2 Node.js v22 Zero-Dependency WASM Host Driver.
// Strictly implements PROJECT.md Contract #1 (zelda_wasm ABI) + Blood v0.0.25 trap decoding.
// NEVER imports any mock or self-check fixture; fails loudly on missing/invalid artifacts.

import fs from 'node:fs';
import {
  AUDIO_SCRATCH_SAMPLES,
  FB_LEN,
  MANDATORY_RUNTIME_EXPORTS,
  MANDATORY_ZELDA_EXPORTS,
  OPTIONAL_EXPORTS,
  ROOT_KEEP_ALIVE_FLAG,
  SRAM_LEN,
  STEP_FLAG,
  TELEMETRY_WORDS,
} from './constants.mjs';
import { decodeTelemetry } from './oracles.mjs';

export class ArtifactMissingError extends Error {
  constructor(wasmPath) {
    super(`[FAIL-LOUD] Missing required WASM artifact: ${wasmPath}`);
    this.name = 'ArtifactMissingError';
    this.wasmPath = wasmPath;
  }
}

export class WasmContractError extends Error {
  constructor(code, message, details = {}) {
    super(`[WASM-CONTRACT:${code}] ${message}`);
    this.name = 'WasmContractError';
    this.code = code;
    this.details = details;
  }
}

export class BloodWasmTrapError extends Error {
  constructor(trap, cause) {
    const fnDesc = trap.fnName ? `${trap.fnName}` : `fn#${trap.fnWord}`;
    super(
      `Blood Wasm trap kind=${trap.kind} expr=${trap.exprId} in ${fnDesc} (${cause?.message ?? 'RuntimeError'})`
    );
    this.name = 'BloodWasmTrapError';
    this.trap = trap;
    this.cause = cause;
  }
}

function toU32(v) {
  return Number(v) >>> 0;
}

function toU64(v) {
  return BigInt.asUintN(64, typeof v === 'bigint' ? v : BigInt(v));
}

export class ZeldaWasmModule {
  constructor(mod, bytes, meta = {}) {
    this.mod = mod;
    this.bytes = bytes;
    this.sourcePath = meta.sourcePath ?? '<memory>';
    this.imports = meta.imports ?? [];
    this.exports = meta.exports ?? [];
    this.exportMap = new Map(this.exports.map((e) => [e.name, e.kind]));
  }

  static fromFile(wasmPath) {
    if (!wasmPath || !fs.existsSync(wasmPath)) {
      throw new ArtifactMissingError(wasmPath);
    }
    const stat = fs.statSync(wasmPath);
    if (!stat.isFile() || stat.size < 8) {
      throw new WasmContractError(
        'INVALID_WASM_FILE',
        `WASM artifact is empty or not a regular file (${stat.size} bytes): ${wasmPath}`
      );
    }
    const bytes = new Uint8Array(fs.readFileSync(wasmPath));
    return ZeldaWasmModule.fromBytes(bytes, { sourcePath: wasmPath });
  }

  static fromBytes(bytes, opts = {}) {
    const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    if (u8.byteLength < 8 || !WebAssembly.validate(u8)) {
      throw new WasmContractError(
        'INVALID_WASM_BINARY',
        `WebAssembly.validate() rejected binary (${u8.byteLength} bytes) from ${opts.sourcePath ?? '<memory>'}`
      );
    }

    const mod = new WebAssembly.Module(u8);
    const imports = WebAssembly.Module.imports(mod);
    if (imports.length !== 0) {
      throw new WasmContractError(
        'UNEXPECTED_HOST_IMPORTS',
        `Contract #1 requires strictly 0 host imports, found ${imports.length}: ${imports
          .map((i) => `${i.module}.${i.name}(${i.kind})`)
          .join(', ')}`,
        { imports }
      );
    }

    const exportsList = WebAssembly.Module.exports(mod);
    const byName = new Map(exportsList.map((e) => [e.name, e.kind]));
    const missing = [];
    const wrongKind = [];

    for (const req of MANDATORY_RUNTIME_EXPORTS) {
      const actual = byName.get(req.name);
      if (!actual) missing.push(req.name);
      else if (actual !== req.kind) wrongKind.push({ name: req.name, expected: req.kind, actual });
    }
    for (const name of MANDATORY_ZELDA_EXPORTS) {
      const actual = byName.get(name);
      if (!actual) missing.push(name);
      else if (actual !== 'function') wrongKind.push({ name, expected: 'function', actual });
    }
    for (const opt of OPTIONAL_EXPORTS) {
      const actual = byName.get(opt.name);
      if (actual && actual !== opt.kind) {
        wrongKind.push({ name: opt.name, expected: opt.kind, actual });
      }
    }

    if (missing.length > 0 || wrongKind.length > 0) {
      throw new WasmContractError(
        'MISSING_OR_INVALID_EXPORTS',
        `WASM export contract violation: missing=[${missing.join(', ')}] wrongKind=[${wrongKind
          .map((w) => `${w.name}:${w.actual}!=${w.expected}`)
          .join(', ')}]`,
        { missing, wrongKind }
      );
    }

    return new ZeldaWasmModule(mod, u8, {
      sourcePath: opts.sourcePath ?? '<memory>',
      imports,
      exports: exportsList,
    });
  }

  instantiate() {
    return new ZeldaWasmHost(this);
  }
}

export class ZeldaWasmHost {
  constructor(wasmModule) {
    if (!(wasmModule instanceof ZeldaWasmModule)) {
      throw new TypeError('ZeldaWasmHost requires a ZeldaWasmModule instance');
    }
    this.module = wasmModule;
    this.instance = new WebAssembly.Instance(wasmModule.mod, {});
    this.ex = this.instance.exports;
    this.ctorsCalled = false;
    this.memoryGrowCount = 0;
    this._lastBuffer = this.ex.memory.buffer;
    this._allocations = new Map(); // ptr -> size
    this._activeHandles = new Set();
    this._closed = false;

    this._fbView = null;
    this._pcmView = null;
    this._sramView = null;
    this._telemetryView = null;

    if (typeof this.ex.__wasm_call_ctors === 'function') {
      this._call(() => this.ex.__wasm_call_ctors());
      this.ctorsCalled = true;
    }

    // Standard 16-byte-aligned scratch buffers via blood_alloc.
    this.fbPtr = this.alloc(FB_LEN, 16);
    this.pcmPtr = this.alloc(AUDIO_SCRATCH_SAMPLES * 4, 16);
    this.sramPtr = this.alloc(SRAM_LEN, 16);
    this.telemetryPtr = this.alloc(TELEMETRY_WORDS * 4, 16);

    this.raw = this._buildRawSurface();
  }

  _buildRawSurface() {
    const self = this;
    return Object.freeze({
      abiVersion: () => toU32(self._call(() => self.ex.zelda_abi_version())),
      init: (seed = 1) => toU64(self._call(() => self.ex.zelda_init(toU32(seed)))),
      reset: (h, seed = 1, hard = 0) =>
        toU32(self._call(() => self.ex.zelda_reset(toU64(h), toU32(seed), toU32(hard)))),
      destroy: (h) => toU32(self._call(() => self.ex.zelda_destroy(toU64(h)))),
      stepFrame: (h, buttons = 0) =>
        toU32(self._call(() => self.ex.zelda_step_frame(toU64(h), toU32(buttons)))),
      framebufferLen: () => toU32(self._call(() => self.ex.zelda_framebuffer_len())),
      renderRgba: (h, ptr, len) =>
        toU32(self._call(() => self.ex.zelda_render_rgba(toU64(h), ptr | 0, len | 0))),
      audioSampleRate: () => toU32(self._call(() => self.ex.zelda_audio_sample_rate())),
      audioSamplesPerFrame: () => toU32(self._call(() => self.ex.zelda_audio_samples_per_frame())),
      drainAudio: (h, ptr, len) =>
        toU32(self._call(() => self.ex.zelda_drain_audio(toU64(h), ptr | 0, len | 0))),
      saveMaxLen: () => toU32(self._call(() => self.ex.zelda_save_max_len())),
      saveExport: (h, ptr, len) =>
        toU32(self._call(() => self.ex.zelda_save_export(toU64(h), ptr | 0, len | 0))),
      saveLoad: (h, ptr, len) =>
        toU32(self._call(() => self.ex.zelda_save_load(toU64(h), ptr | 0, len | 0))),
      isSaveDirty: (h) => toU32(self._call(() => self.ex.zelda_is_save_dirty(toU64(h)))),
      clearSaveDirty: (h) => toU32(self._call(() => self.ex.zelda_clear_save_dirty(toU64(h)))),
      readTelemetry: (h, ptr, len) =>
        toU32(self._call(() => self.ex.zelda_read_telemetry(toU64(h), ptr | 0, len | 0))),
      root: (flag = ROOT_KEEP_ALIVE_FLAG) =>
        toU32(self._call(() => self.ex.zelda_root(toU32(flag)))),
      alloc: (bytes, align = 16) =>
        toU32(self._call(() => self.ex.blood_alloc(bytes | 0, align | 0))),
      free: (ptr, bytes) => self._call(() => self.ex.blood_free(ptr | 0, bytes | 0)),
      lastTrapPtr: () => toU32(self._call(() => self.ex.__blood_last_trap_ptr())),
    });
  }

  _refreshViewsIfGrown() {
    const cur = this.ex.memory.buffer;
    if (cur !== this._lastBuffer || (this._lastBuffer && this._lastBuffer.detached)) {
      this._lastBuffer = cur;
      this.memoryGrowCount += 1;
      this._fbView = null;
      this._pcmView = null;
      this._sramView = null;
      this._telemetryView = null;
    }
  }

  _decodeLastTrap() {
    this._refreshViewsIfGrown();
    const buf = this.ex.memory.buffer;
    let ptr = 0;
    try {
      ptr = toU32(this.ex.__blood_last_trap_ptr());
    } catch {
      return { ptr: 0, kind: 0, exprId: 0, fnWord: 0, fnLen: 0, fnName: '' };
    }
    if (ptr === 0 || ptr + 16 > buf.byteLength) {
      return { ptr, kind: 0, exprId: 0, fnWord: 0, fnLen: 0, fnName: '' };
    }
    const dv = new DataView(buf);
    const kind = dv.getUint32(ptr + 0, true);
    const exprId = dv.getUint32(ptr + 4, true);
    const fnWord = dv.getUint32(ptr + 8, true);
    const fnLen = dv.getUint32(ptr + 12, true);
    let fnName = '';
    if (fnLen > 0 && fnLen <= 256 && fnWord > 0 && fnWord + fnLen <= buf.byteLength) {
      fnName = new TextDecoder().decode(new Uint8Array(buf, fnWord, fnLen));
    }
    return { ptr, kind, exprId, fnWord, fnLen, fnName };
  }

  _call(fn) {
    if (this._closed) {
      throw new Error('ZeldaWasmHost has already been closed');
    }
    try {
      const res = fn();
      this._refreshViewsIfGrown();
      return res;
    } catch (err) {
      this._refreshViewsIfGrown();
      if (err instanceof WebAssembly.RuntimeError) {
        throw new BloodWasmTrapError(this._decodeLastTrap(), err);
      }
      throw err;
    }
  }

  memoryBytes() {
    this._refreshViewsIfGrown();
    return Number(this.ex.memory.buffer.byteLength);
  }

  memoryPages() {
    return this.memoryBytes() / 65536;
  }

  memU8(ptr, len) {
    this._refreshViewsIfGrown();
    return new Uint8Array(this.ex.memory.buffer, ptr, len);
  }

  alloc(bytes, align = 16) {
    const ptr = toU32(this._call(() => this.ex.blood_alloc(bytes | 0, align | 0)));
    if (ptr === 0) {
      throw new WasmContractError('ALLOC_FAILED', `blood_alloc(${bytes}, ${align}) returned 0`);
    }
    if (align > 0 && ptr % align !== 0) {
      throw new WasmContractError(
        'ALLOC_MISALIGNED',
        `blood_alloc(${bytes}, ${align}) returned unaligned ptr=0x${ptr.toString(16)}`
      );
    }
    this._allocations.set(ptr, bytes);
    return ptr;
  }

  free(ptr, bytes) {
    if (!ptr) return;
    const size = bytes ?? this._allocations.get(ptr) ?? 0;
    this._allocations.delete(ptr);
    this._call(() => this.ex.blood_free(ptr | 0, size | 0));
  }

  // Allocates [canaryBytes][payloadBytes][canaryBytes] filled with 0xA5 guard pattern.
  allocCanaryBuffer(payloadBytes, canaryBytes = 64, align = 16) {
    const pad = Math.ceil(canaryBytes / align) * align;
    const total = pad + payloadBytes + pad;
    const basePtr = this.alloc(total, align);
    this.memU8(basePtr, total).fill(0xa5);
    return {
      basePtr,
      payloadPtr: basePtr + pad,
      payloadBytes,
      pad,
      total,
      verifyCanaries: () => {
        const view = this.memU8(basePtr, total);
        for (let i = 0; i < pad; i++) {
          if (view[i] !== 0xa5) {
            return { ok: false, side: 'leading', offset: i, value: view[i] };
          }
        }
        const tailStart = pad + payloadBytes;
        for (let i = 0; i < pad; i++) {
          if (view[tailStart + i] !== 0xa5) {
            return { ok: false, side: 'trailing', offset: i, value: view[tailStart + i] };
          }
        }
        return { ok: true };
      },
      free: () => this.free(basePtr, total),
    };
  }

  _getFbView() {
    this._refreshViewsIfGrown();
    if (!this._fbView || this._fbView.buffer !== this.ex.memory.buffer) {
      this._fbView = new Uint8Array(this.ex.memory.buffer, this.fbPtr, FB_LEN);
    }
    return this._fbView;
  }

  _getPcmView() {
    this._refreshViewsIfGrown();
    if (!this._pcmView || this._pcmView.buffer !== this.ex.memory.buffer) {
      this._pcmView = new Float32Array(this.ex.memory.buffer, this.pcmPtr, AUDIO_SCRATCH_SAMPLES);
    }
    return this._pcmView;
  }

  _getSramView() {
    this._refreshViewsIfGrown();
    if (!this._sramView || this._sramView.buffer !== this.ex.memory.buffer) {
      this._sramView = new Uint8Array(this.ex.memory.buffer, this.sramPtr, SRAM_LEN);
    }
    return this._sramView;
  }

  _getTelemetryView() {
    this._refreshViewsIfGrown();
    if (!this._telemetryView || this._telemetryView.buffer !== this.ex.memory.buffer) {
      this._telemetryView = new Uint32Array(this.ex.memory.buffer, this.telemetryPtr, TELEMETRY_WORDS);
    }
    return this._telemetryView;
  }

  // --- High-level Contract #1 API ---

  abiVersion() {
    return toU32(this._call(() => this.ex.zelda_abi_version()));
  }

  framebufferLen() {
    return toU32(this._call(() => this.ex.zelda_framebuffer_len()));
  }

  audioSampleRate() {
    return toU32(this._call(() => this.ex.zelda_audio_sample_rate()));
  }

  audioSamplesPerFrame() {
    return toU32(this._call(() => this.ex.zelda_audio_samples_per_frame()));
  }

  saveMaxLen() {
    return toU32(this._call(() => this.ex.zelda_save_max_len()));
  }

  rootAnchor(flag = ROOT_KEEP_ALIVE_FLAG) {
    return toU32(this._call(() => this.ex.zelda_root(toU32(flag))));
  }

  init(seed = 1) {
    const h = toU64(this._call(() => this.ex.zelda_init(toU32(seed))));
    if (h !== 0n) this._activeHandles.add(h);
    return h;
  }

  reset(handle, seed = 1, hard = 0) {
    return toU32(this._call(() => this.ex.zelda_reset(toU64(handle), toU32(seed), toU32(hard))));
  }

  destroy(handle) {
    const h = toU64(handle);
    const res = toU32(this._call(() => this.ex.zelda_destroy(h)));
    if (res === 1) this._activeHandles.delete(h);
    return res;
  }

  stepFrame(handle, buttons = 0) {
    const raw = toU32(this._call(() => this.ex.zelda_step_frame(toU64(handle), toU32(buttons))));
    return {
      raw,
      ok: (raw & STEP_FLAG.OK) !== 0,
      saveDirty: (raw & STEP_FLAG.SAVE_DIRTY) !== 0,
      audioReady: (raw & STEP_FLAG.AUDIO_READY) !== 0,
    };
  }

  renderRgba(handle) {
    const written = toU32(
      this._call(() => this.ex.zelda_render_rgba(toU64(handle), this.fbPtr, FB_LEN))
    );
    const view = this._getFbView();
    const pixels = Uint8Array.from(view.subarray(0, Math.min(written, FB_LEN)));
    return { written, pixels };
  }

  renderRgbaView(handle) {
    const written = toU32(
      this._call(() => this.ex.zelda_render_rgba(toU64(handle), this.fbPtr, FB_LEN))
    );
    const view = this._getFbView();
    return { written, view: view.subarray(0, Math.min(written, FB_LEN)) };
  }

  drainAudio(handle, maxSamples = AUDIO_SCRATCH_SAMPLES) {
    if (maxSamples <= AUDIO_SCRATCH_SAMPLES) {
      const written = toU32(
        this._call(() => this.ex.zelda_drain_audio(toU64(handle), this.pcmPtr, maxSamples))
      );
      const view = this._getPcmView();
      const samples = Float32Array.from(view.subarray(0, Math.min(written, maxSamples)));
      return { written, samples };
    }
    const tmpPtr = this.alloc(maxSamples * 4, 16);
    try {
      const written = toU32(
        this._call(() => this.ex.zelda_drain_audio(toU64(handle), tmpPtr, maxSamples))
      );
      this._refreshViewsIfGrown();
      const view = new Float32Array(this.ex.memory.buffer, tmpPtr, maxSamples);
      return { written, samples: Float32Array.from(view.subarray(0, Math.min(written, maxSamples))) };
    } finally {
      this.free(tmpPtr, maxSamples * 4);
    }
  }

  saveExport(handle) {
    const written = toU32(
      this._call(() => this.ex.zelda_save_export(toU64(handle), this.sramPtr, SRAM_LEN))
    );
    const view = this._getSramView();
    const bytes = Uint8Array.from(view.subarray(0, Math.min(written, SRAM_LEN)));
    return { written, bytes };
  }

  saveLoad(handle, bytes) {
    const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    if (u8.byteLength === SRAM_LEN) {
      this._getSramView().set(u8);
      return toU32(this._call(() => this.ex.zelda_save_load(toU64(handle), this.sramPtr, SRAM_LEN)));
    }
    if (u8.byteLength === 0) {
      return toU32(this._call(() => this.ex.zelda_save_load(toU64(handle), this.sramPtr, 0)));
    }
    const tmpPtr = this.alloc(u8.byteLength, 16);
    try {
      this.memU8(tmpPtr, u8.byteLength).set(u8);
      return toU32(this._call(() => this.ex.zelda_save_load(toU64(handle), tmpPtr, u8.byteLength)));
    } finally {
      this.free(tmpPtr, u8.byteLength);
    }
  }

  isSaveDirty(handle) {
    return toU32(this._call(() => this.ex.zelda_is_save_dirty(toU64(handle))));
  }

  clearSaveDirty(handle) {
    return toU32(this._call(() => this.ex.zelda_clear_save_dirty(toU64(handle))));
  }

  readTelemetry(handle) {
    const written = toU32(
      this._call(() =>
        this.ex.zelda_read_telemetry(toU64(handle), this.telemetryPtr, TELEMETRY_WORDS)
      )
    );
    const view = this._getTelemetryView();
    const raw = Uint32Array.from(view.subarray(0, Math.min(written, TELEMETRY_WORDS)));
    const decoded = written === TELEMETRY_WORDS ? decodeTelemetry(raw) : null;
    return { written, raw, decoded };
  }

  close() {
    if (this._closed) return;
    // Destroy tracked handles and free tracked allocations best-effort.
    for (const h of Array.from(this._activeHandles)) {
      try {
        this.ex.zelda_destroy(h);
      } catch {
        // Ignore on already-trapped instance during teardown.
      }
      this._activeHandles.delete(h);
    }
    for (const [ptr, size] of Array.from(this._allocations.entries())) {
      try {
        this.ex.blood_free(ptr | 0, size | 0);
      } catch {
        // Ignore on trapped instance teardown.
      }
      this._allocations.delete(ptr);
    }
    this._fbView = null;
    this._pcmView = null;
    this._sramView = null;
    this._telemetryView = null;
    this._closed = true;
  }
}
