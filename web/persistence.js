/* Browser Save RAM Persistence & .zsave Export/Import Controller
 * - localStorage["zelda_blood_sram_v1"] (chunked Base64 of 2048-byte Blood SRAM)
 * - Corrupt SRAM verbatim preservation under localStorage["zelda_blood_sram_corrupt_backup"]
 * - Safari Private Mode / QuotaExceededError / SecurityError resilient (zero 60Hz retry storms)
 * - 1-tap .zsave JSON export + JSON / raw 2048B binary / plain Base64 import
 */

export const STORAGE_KEY = 'zelda_blood_sram_v1';
export const CORRUPT_BACKUP_KEY = 'zelda_blood_sram_corrupt_backup';
export const SRAM_BYTE_LENGTH = 2048;
export const ZSAVE_FORMAT = 'zelda-blood-sram-v1';
export const ZSAVE_FILENAME = 'zelda-blood-save.zsave';
export const MAX_IMPORT_BYTES = 16384;

const ERROR_TOAST_COOLDOWN_MS = 30000;
const textDecoder = new TextDecoder('utf-8', { fatal: false });

export function bytesToBase64(bytes) {
  if (!(bytes instanceof Uint8Array)) {
    throw new TypeError('bytesToBase64 expects a Uint8Array');
  }
  const CHUNK = 1024;
  let binary = '';
  for (let i = 0; i < bytes.length; i += CHUNK) {
    const slice = bytes.subarray(i, Math.min(i + CHUNK, bytes.length));
    binary += String.fromCharCode.apply(null, slice);
  }
  return btoa(binary);
}

export function base64ToBytes(input) {
  if (typeof input !== 'string') return null;
  const clean = input.replace(/\s+/g, '');
  if (clean.length === 0 || (clean.length & 3) !== 0) return null;
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(clean)) return null;
  try {
    const binary = atob(clean);
    const out = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      out[i] = binary.charCodeAt(i);
    }
    return out;
  } catch {
    return null;
  }
}

/**
 * Parses an imported .zsave file ArrayBuffer accepting:
 *   1. Raw 2048-byte binary SRAM (magic "ZBLD" or exact-length non-JSON binary)
 *   2. JSON .zsave envelope ({ format, sramBase64 })
 *   3. Plain Base64 text fallback
 */
export function parseImportedSaveBuffer(arrayBuffer, expectedLen = SRAM_BYTE_LENGTH) {
  if (!(arrayBuffer instanceof ArrayBuffer)) {
    return { ok: false, error: 'Unsupported file buffer.' };
  }
  if (arrayBuffer.byteLength === 0 || arrayBuffer.byteLength > MAX_IMPORT_BYTES) {
    return { ok: false, error: `Save file size (${arrayBuffer.byteLength} B) out of range.` };
  }

  const raw = new Uint8Array(arrayBuffer);

  // 1. Raw 2048-byte binary SRAM
  if (raw.length === expectedLen) {
    const isZbld = raw[0] === 0x5A && raw[1] === 0x42 && raw[2] === 0x4C && raw[3] === 0x44;
    if (isZbld) {
      return { ok: true, format: 'binary', bytes: raw };
    }
    let firstNonWs = 0;
    while (
      firstNonWs < raw.length
      && (raw[firstNonWs] === 0x20 || raw[firstNonWs] === 0x09 || raw[firstNonWs] === 0x0A || raw[firstNonWs] === 0x0D)
    ) {
      firstNonWs += 1;
    }
    if (firstNonWs >= raw.length || raw[firstNonWs] !== 0x7B /* '{' */) {
      return { ok: true, format: 'binary', bytes: raw };
    }
  }

  // 2. JSON envelope (.zsave)
  const text = textDecoder.decode(raw).trim();
  if (text.startsWith('{')) {
    let parsed;
    try {
      parsed = JSON.parse(text);
    } catch {
      return { ok: false, error: 'Malformed JSON in .zsave file.' };
    }
    if (!parsed || typeof parsed !== 'object') {
      return { ok: false, error: 'Invalid .zsave JSON object.' };
    }
    if (parsed.format !== undefined && parsed.format !== ZSAVE_FORMAT) {
      return { ok: false, error: `Unsupported save format "${String(parsed.format)}".` };
    }
    const b64 = typeof parsed.sramBase64 === 'string'
      ? parsed.sramBase64
      : (typeof parsed.sram === 'string' ? parsed.sram : null);
    if (!b64) {
      return { ok: false, error: 'Missing sramBase64 field in .zsave file.' };
    }
    const decoded = base64ToBytes(b64);
    if (!decoded || decoded.length !== expectedLen) {
      return { ok: false, error: `Decoded SRAM must be exactly ${expectedLen} bytes.` };
    }
    return { ok: true, format: 'json', bytes: decoded };
  }

  // 3. Plain Base64 text fallback
  const decoded = base64ToBytes(text);
  if (decoded && decoded.length === expectedLen) {
    return { ok: true, format: 'base64', bytes: decoded };
  }

  return {
    ok: false,
    error: 'Unrecognized .zsave file (expected JSON .zsave or 2048-byte binary SRAM).',
  };
}

function resolveStorage(override) {
  if (override !== undefined) return override;
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

function safeGet(storageOverride, key) {
  const ls = resolveStorage(storageOverride);
  if (!ls) return { ok: false, value: null, error: 'StorageUnavailable' };
  try {
    return { ok: true, value: ls.getItem(key), error: null };
  } catch (err) {
    return { ok: false, value: null, error: err && err.name ? err.name : 'StorageError' };
  }
}

function safeSet(storageOverride, key, value) {
  const ls = resolveStorage(storageOverride);
  if (!ls) return { ok: false, error: 'StorageUnavailable' };
  try {
    ls.setItem(key, value);
    return { ok: true, error: null };
  } catch (err) {
    return { ok: false, error: err && err.name ? err.name : 'StorageError' };
  }
}

function safeRemove(storageOverride, key) {
  const ls = resolveStorage(storageOverride);
  if (!ls || typeof ls.removeItem !== 'function') return { ok: false, error: 'StorageUnavailable' };
  try {
    ls.removeItem(key);
    return { ok: true, error: null };
  } catch (err) {
    return { ok: false, error: err && err.name ? err.name : 'StorageError' };
  }
}

export function createPersistenceController({ storage, onToast, documentRef } = {}) {
  const notifyToast = typeof onToast === 'function' ? onToast : () => {};
  const doc = documentRef !== undefined ? documentRef : (typeof document !== 'undefined' ? document : null);

  const state = {
    storageBlocked: false,
    lastPersistedB64: null,
    lastSavedAt: 0,
    lastErrorToastAt: 0,
  };

  let attachedEngine = null;
  let onPageHide = null;
  let onVisChange = null;

  function restore(engine) {
    const res = safeGet(storage, STORAGE_KEY);
    if (!res.ok) {
      state.storageBlocked = true;
      state.lastErrorToastAt = Date.now();
      notifyToast('Browser storage unavailable (Private Mode or full). Use Export (.zsave) to back up.', {
        level: 'warn',
      });
      return { restored: false, status: 'unavailable', error: res.error, backedUp: false };
    }
    if (res.value === null || res.value === '') {
      return { restored: false, status: 'empty', backedUp: false };
    }

    const expectedLen = engine && typeof engine.saveMaxLen === 'number'
      ? engine.saveMaxLen
      : SRAM_BYTE_LENGTH;
    const bytes = base64ToBytes(res.value);
    const loaded = Boolean(
      bytes !== null
      && bytes.length === expectedLen
      && engine
      && engine.loadSave(bytes),
    );

    if (!loaded && engine && typeof engine.isTrapped === 'function' && engine.isTrapped()) {
      return { restored: false, status: 'trapped', backedUp: false };
    }

    if (!loaded) {
      // Preserve exact raw corrupt string verbatim before cleaning primary key & starting fresh
      const backup = safeSet(storage, CORRUPT_BACKUP_KEY, res.value);
      if (backup.ok) {
        safeRemove(storage, STORAGE_KEY);
      }
      state.lastPersistedB64 = null;
      notifyToast('Corrupted save detected and backed up safely. Starting with clean slots.', { level: 'warn' });
      return { restored: false, status: 'corrupt', backedUp: backup.ok };
    }

    engine.clearSaveDirty();
    state.lastPersistedB64 = res.value;
    state.storageBlocked = false;
    return { restored: true, status: 'restored', backedUp: false };
  }

  function flush(engine, { force = false, notify = false } = {}) {
    if (!engine || (typeof engine.isReady === 'function' && !engine.isReady())) {
      return { saved: false, reason: 'not-ready' };
    }
    if (!force && !engine.isSaveDirty()) {
      return { saved: false, reason: 'clean' };
    }

    const expectedLen = typeof engine.saveMaxLen === 'number' ? engine.saveMaxLen : SRAM_BYTE_LENGTH;
    const bytes = engine.exportSave();
    if (!(bytes instanceof Uint8Array) || bytes.length !== expectedLen) {
      return { saved: false, reason: 'export-failed' };
    }

    const b64 = bytesToBase64(bytes);
    const wr = safeSet(storage, STORAGE_KEY, b64);

    // ALWAYS clear Blood's save dirty flag after attempting flush to prevent 60Hz error/toast storms
    // under Safari Private Mode or QuotaExceededError.
    engine.clearSaveDirty();

    if (wr.ok) {
      state.storageBlocked = false;
      state.lastPersistedB64 = b64;
      state.lastSavedAt = Date.now();
      if (notify) {
        notifyToast('Progress saved.', { level: 'success' });
      }
      return { saved: true, reason: 'ok' };
    }

    const wasBlocked = state.storageBlocked;
    state.storageBlocked = true;
    const now = Date.now();
    if (!wasBlocked || notify || now - state.lastErrorToastAt > ERROR_TOAST_COOLDOWN_MS) {
      state.lastErrorToastAt = now;
      notifyToast('Browser storage unavailable (Private Mode or full). Use Export (.zsave) to back up.', {
        level: 'warn',
      });
    }
    return { saved: false, reason: wr.error };
  }

  function exportFile(engine) {
    if (!engine || (typeof engine.isReady === 'function' && !engine.isReady())) {
      notifyToast('Game engine is not ready to export save.', { level: 'warn' });
      return false;
    }
    const expectedLen = typeof engine.saveMaxLen === 'number' ? engine.saveMaxLen : SRAM_BYTE_LENGTH;
    const bytes = engine.exportSave();
    if (!(bytes instanceof Uint8Array) || bytes.length !== expectedLen) {
      notifyToast('Save export failed.', { level: 'error' });
      return false;
    }

    const envelope = {
      format: ZSAVE_FORMAT,
      version: 1,
      byteLength: bytes.length,
      exportedAt: new Date().toISOString(),
      sramBase64: bytesToBase64(bytes),
    };
    const json = JSON.stringify(envelope, null, 2) + '\n';
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);

    if (doc && doc.body) {
      const a = doc.createElement('a');
      a.href = url;
      a.download = ZSAVE_FILENAME;
      a.rel = 'noopener';
      a.style.display = 'none';
      doc.body.appendChild(a);
      a.click();
      a.remove();
    }
    // Delay revocation 10s so iOS Safari / WebKit never aborts download startup
    setTimeout(() => URL.revokeObjectURL(url), 10000);
    notifyToast(`Save exported (${ZSAVE_FILENAME}).`, { level: 'success' });
    return true;
  }

  async function importFile(engine, file) {
    if (!engine || (typeof engine.isReady === 'function' && !engine.isReady())) {
      notifyToast('Game engine is not ready to import save.', { level: 'warn' });
      return false;
    }
    if (!file) return false;
    if (typeof file.size === 'number' && (file.size === 0 || file.size > MAX_IMPORT_BYTES)) {
      notifyToast(`Import failed: file size (${file.size} B) out of range.`, { level: 'error' });
      return false;
    }

    let arrayBuffer;
    try {
      arrayBuffer = await file.arrayBuffer();
    } catch {
      notifyToast('Import failed: unable to read selected file.', { level: 'error' });
      return false;
    }

    const expectedLen = typeof engine.saveMaxLen === 'number' ? engine.saveMaxLen : SRAM_BYTE_LENGTH;
    const parsed = parseImportedSaveBuffer(arrayBuffer, expectedLen);
    if (!parsed.ok || !parsed.bytes) {
      notifyToast(`Import failed: ${parsed.error || 'invalid file'}`, { level: 'error' });
      return false;
    }

    const loaded = Boolean(engine.loadSave(parsed.bytes));
    if (!loaded) {
      if (typeof engine.isTrapped === 'function' && engine.isTrapped()) {
        return false;
      }
      notifyToast('Import rejected: invalid magic, checksum, or slot bounds.', { level: 'error' });
      return false;
    }

    const canonical = engine.exportSave() || parsed.bytes;
    const b64 = bytesToBase64(canonical);
    const wr = safeSet(storage, STORAGE_KEY, b64);
    engine.clearSaveDirty();

    if (wr.ok) {
      state.storageBlocked = false;
      state.lastPersistedB64 = b64;
      state.lastSavedAt = Date.now();
      notifyToast('Save imported and persisted.', { level: 'success' });
    } else {
      state.storageBlocked = true;
      notifyToast('Save imported into session (browser storage unavailable).', { level: 'warn' });
    }
    return true;
  }

  function detachLifecycle() {
    if (typeof window !== 'undefined' && onPageHide) {
      window.removeEventListener('pagehide', onPageHide);
      onPageHide = null;
    }
    if (doc && onVisChange) {
      doc.removeEventListener('visibilitychange', onVisChange);
      onVisChange = null;
    }
    attachedEngine = null;
  }

  function attachLifecycle(engine) {
    detachLifecycle();
    attachedEngine = engine;
    if (typeof window !== 'undefined') {
      onPageHide = () => {
        if (attachedEngine) flush(attachedEngine, { force: true });
      };
      window.addEventListener('pagehide', onPageHide);
    }
    if (doc) {
      onVisChange = () => {
        if (doc.visibilityState === 'hidden' && attachedEngine) {
          flush(attachedEngine, { force: true });
        }
      };
      doc.addEventListener('visibilitychange', onVisChange);
    }
  }

  function getStatus() {
    return {
      storageBlocked: state.storageBlocked,
      hasPersistedSave: state.lastPersistedB64 !== null,
      lastSavedAt: state.lastSavedAt,
    };
  }

  return {
    restore,
    flush,
    flushIfDirty: flush,
    exportFile,
    importFile,
    attachLifecycle,
    detachLifecycle,
    getStatus,
  };
}
