// STRICTLY ISOLATED --self-check-ONLY Pure-JS WebAssembly 1.0 Binary Emitter.
// ZERO external dependencies / zero wat2wasm required.
// NEVER imported by tests/wasm/run_wasm_tests.mjs or any suite under tests/wasm/suites/.
// Implements all 22 Contract #1 exports + ABA generational handles + per-slot SRAM isolation
// + real in-WASM IEEE 802.3 CRC32 + 16-byte Blood trap struct + memory.grow bump allocator
// + Neutral SOCD + 4-way movement + RGBA HUD/playfield render + oscillating f32 PCM + 14 mutations!

import {
  ABI_VERSION,
  AUDIO_SAMPLE_RATE,
  AUDIO_SAMPLES_PER_FRAME,
  FB_LEN,
  MODE,
  SRAM_CRC_OFFSET,
  SRAM_LEN,
  SRAM_VERSION,
  TELEMETRY_WORDS,
} from './constants.mjs';

// --- Minimal WebAssembly 1.0 Binary Encoder ---

const VAL = { i32: 0x7f, i64: 0x7e, f32: 0x7d, f64: 0x7c };
const OP = {
  unreachable: 0x00,
  nop: 0x01,
  block: 0x02,
  loop: 0x03,
  if: 0x04,
  else: 0x05,
  end: 0x0b,
  br: 0x0c,
  br_if: 0x0d,
  return: 0x0f,
  call: 0x10,
  drop: 0x1a,
  local_get: 0x20,
  local_set: 0x21,
  local_tee: 0x22,
  global_get: 0x23,
  global_set: 0x24,
  i32_load: 0x28,
  i32_load8_u: 0x2d,
  i32_load16_u: 0x2f,
  i32_store: 0x36,
  f32_store: 0x38,
  i32_store8: 0x3a,
  i32_store16: 0x3b,
  memory_size: 0x3f,
  memory_grow: 0x40,
  i32_const: 0x41,
  i64_const: 0x42,
  f32_const: 0x43,
  i32_eqz: 0x45,
  i32_eq: 0x46,
  i32_ne: 0x47,
  i32_lt_u: 0x49,
  i32_gt_u: 0x4b,
  i32_le_u: 0x4d,
  i32_ge_u: 0x4f,
  i64_eq: 0x51,
  i64_ne: 0x52,
  i64_lt_u: 0x54,
  i64_gt_u: 0x56,
  i32_add: 0x6a,
  i32_sub: 0x6b,
  i32_mul: 0x6c,
  i32_and: 0x71,
  i32_or: 0x72,
  i32_xor: 0x73,
  i32_shl: 0x74,
  i32_shr_u: 0x76,
  i64_or: 0x84,
  i64_shl: 0x86,
  i64_shr_u: 0x88,
  i32_wrap_i64: 0xa7,
  i64_extend_i32_u: 0xad,
};

function uleb(v) {
  let n = v >>> 0;
  const out = [];
  do {
    let b = n & 0x7f;
    n >>>= 7;
    if (n !== 0) b |= 0x80;
    out.push(b);
  } while (n !== 0);
  return out;
}

function sleb32(v) {
  let n = v | 0;
  const out = [];
  let more = true;
  while (more) {
    let b = n & 0x7f;
    n >>= 7;
    if ((n === 0 && (b & 0x40) === 0) || (n === -1 && (b & 0x40) !== 0)) {
      more = false;
    } else {
      b |= 0x80;
    }
    out.push(b);
  }
  return out;
}

function sleb64(v) {
  let n = BigInt(v);
  const out = [];
  let more = true;
  while (more) {
    let b = Number(n & 0x7fn);
    n >>= 7n;
    if ((n === 0n && (b & 0x40) === 0) || (n === -1n && (b & 0x40) !== 0)) {
      more = false;
    } else {
      b |= 0x80;
    }
    out.push(b);
  }
  return out;
}

function f32Bytes(val) {
  const buf = new ArrayBuffer(4);
  new DataView(buf).setFloat32(0, val, true);
  return Array.from(new Uint8Array(buf));
}

function f32RawBits(u32) {
  const buf = new ArrayBuffer(4);
  new DataView(buf).setUint32(0, u32 >>> 0, true);
  return Array.from(new Uint8Array(buf));
}

function strBytes(s) {
  const b = Array.from(new TextEncoder().encode(s));
  return [...uleb(b.length), ...b];
}

function section(id, payload) {
  return [id, ...uleb(payload.length), ...payload];
}

function i32c(n) {
  return [OP.i32_const, ...sleb32(n)];
}

function i64c(n) {
  return [OP.i64_const, ...sleb64(n)];
}

function f32c(v) {
  return [OP.f32_const, ...f32Bytes(v)];
}

function f32bits(u32) {
  return [OP.f32_const, ...f32RawBits(u32)];
}

function encodeFuncBody(locals, expr) {
  const localEntries = [];
  for (const [count, type] of locals) {
    localEntries.push(...uleb(count), type);
  }
  const body = [...uleb(locals.length), ...localEntries, ...expr, OP.end];
  return [...uleb(body.length), ...body];
}

// Linear memory layout inside synthetic WASM:
// 0x0100..0x010F: 16-byte Blood @__blood_last_trap struct { kind, expr_id, fn_ptr, fn_len }
// 0x0110..0x0119: ASCII "zelda_trap" (10 bytes)
// 0x0400..0x07FF: Handle table (16 slots * 64 bytes):
//   +0:  generation (u32, 0 = inactive)
//   +4:  mode (u32)
//   +8:  link_x (u32)
//   +12: link_y (u32)
//   +16: link_dir (u32)
//   +20: frame_lo (u32)
//   +24: save_dirty (u32)
//   +28: audio_queued (u32)
//   +32: seed (u32)
//   +36: screen_id (u32)
//   +40: sram_addr (u32, per-slot private 2048B SRAM base)
// 0x1000..0x8FFF: Per-slot 2048B SRAM buffers (16 * 2048 = 32 KiB)
// 0x9000..      : Bump heap managed by blood_alloc / memory.grow

const TRAP_ADDR = 0x0100;
const TRAP_NAME_ADDR = 0x0110;
const TRAP_NAME = 'zelda_trap';
const SLOT_TABLE_ADDR = 0x0400;
const SLOT_STRIDE = 64;
const MAX_SLOTS = 16;
const SRAM_STORE_ADDR = 0x1000;
const HEAP_BASE = 0x9000;

export const SYNTHETIC_MUTATION_NAMES = Object.freeze([
  'injectHostImport',
  'skipExport',
  'corruptAlpha',
  'tooManyColors',
  'nanAudio',
  'silentAudio',
  'dcLockedAudio',
  'acceptBadCrc',
  'leakMemory',
  'brokenSocd',
  'badHandleAccept',
  'nondetSecondHandle',
  'flatNoHud',
  'diagonal8Way',
]);

export function buildSyntheticZeldaWasm(mutations = {}) {
  const m = {
    injectHostImport: false,
    skipExport: null,
    corruptAlpha: false,
    tooManyColors: false,
    nanAudio: false,
    silentAudio: false,
    dcLockedAudio: false,
    acceptBadCrc: false,
    leakMemory: false,
    brokenSocd: false,
    badHandleAccept: false,
    nondetSecondHandle: false,
    flatNoHud: false,
    diagonal8Way: false,
    ...mutations,
  };

  // --- Type Section ---
  const types = [];
  function addType(params, results) {
    const key = `${params.join(',')}=>${results.join(',')}`;
    const existing = types.findIndex((t) => t.key === key);
    if (existing >= 0) return existing;
    types.push({ key, params, results });
    return types.length - 1;
  }

  const T_VOID = addType([], []);
  const T_I32_VOID = addType([VAL.i32], []);
  const T_U32 = addType([], [VAL.i32]);
  const T_I32_I32 = addType([VAL.i32], [VAL.i32]);
  const T_I32_I32_I32 = addType([VAL.i32, VAL.i32], [VAL.i32]);
  const T_I32_I32_VOID = addType([VAL.i32, VAL.i32], []);
  const T_I32_I64 = addType([VAL.i32], [VAL.i64]);
  const T_I64_I32 = addType([VAL.i64], [VAL.i32]);
  const T_I64_I32_I32 = addType([VAL.i64, VAL.i32], [VAL.i32]);
  const T_I64_I32_I32_I32 = addType([VAL.i64, VAL.i32, VAL.i32], [VAL.i32]);

  // --- Import Section (0 unless injectHostImport mutation is active) ---
  const imports = [];
  let fnIndexOffset = 0;
  if (m.injectHostImport) {
    imports.push({ module: 'env', name: 'leak_import', typeIdx: T_VOID });
    fnIndexOffset = 1;
  }

  // --- Globals: 0 = heap_ptr (mut i32), 1 = next_gen (mut i32) ---
  const globalsPayload = [
    ...uleb(2),
    VAL.i32, 0x01, ...i32c(HEAP_BASE), OP.end,
    VAL.i32, 0x01, ...i32c(1), OP.end,
  ];

  // --- Functions ---
  const funcs = [];
  function addFunc(name, typeIdx, locals, expr, exported = true) {
    const idx = fnIndexOffset + funcs.length;
    funcs.push({ name, typeIdx, locals, expr, exported });
    return idx;
  }

  // Internal helper: ieee_crc32(ptr: i32, len: i32) -> i32
  const FN_CRC32 = addFunc(
    '_crc32',
    T_I32_I32_I32,
    [[4, VAL.i32]], // 2=crc, 3=i, 4=k, 5=byte
    [
      ...i32c(-1), OP.local_set, 2,
      ...i32c(0), OP.local_set, 3,
      OP.block, 0x40,
        OP.loop, 0x40,
          OP.local_get, 3, OP.local_get, 1, OP.i32_ge_u, OP.br_if, 1,
          OP.local_get, 2,
          OP.local_get, 0, OP.local_get, 3, OP.i32_add, OP.i32_load8_u, 0, 0,
          OP.i32_xor, OP.local_set, 2,
          ...i32c(0), OP.local_set, 4,
          OP.block, 0x40,
            OP.loop, 0x40,
              OP.local_get, 4, ...i32c(8), OP.i32_ge_u, OP.br_if, 1,
              OP.local_get, 2, ...i32c(1), OP.i32_and,
              OP.if, 0x40,
                OP.local_get, 2, ...i32c(1), OP.i32_shr_u, ...i32c(0xedb88320 | 0), OP.i32_xor, OP.local_set, 2,
              OP.else,
                OP.local_get, 2, ...i32c(1), OP.i32_shr_u, OP.local_set, 2,
              OP.end,
              OP.local_get, 4, ...i32c(1), OP.i32_add, OP.local_set, 4,
              OP.br, 0,
            OP.end,
          OP.end,
          OP.local_get, 3, ...i32c(1), OP.i32_add, OP.local_set, 3,
          OP.br, 0,
        OP.end,
      OP.end,
      OP.local_get, 2, ...i32c(-1), OP.i32_xor,
    ],
    false
  );

  // Internal helper: resolve_slot(handle: i64) -> i32 (slot addr or 0 if invalid)
  // Full ABA generational handle check: handle = (gen << 32) | (slotIdx + 1)
  const resolveBody = m.badHandleAccept
    ? [
        ...i32c(SLOT_TABLE_ADDR),
      ]
    : [
        OP.local_get, 0, OP.i32_wrap_i64, OP.local_tee, 1,
        OP.i32_eqz,
        OP.if, 0x40, ...i32c(0), OP.return, OP.end,
        OP.local_get, 1, ...i32c(MAX_SLOTS), OP.i32_gt_u,
        OP.if, 0x40, ...i32c(0), OP.return, OP.end,
        ...i32c(SLOT_TABLE_ADDR),
        OP.local_get, 1, ...i32c(1), OP.i32_sub, ...i32c(SLOT_STRIDE), OP.i32_mul,
        OP.i32_add, OP.local_tee, 2,
        OP.i32_load, 2, 0, OP.local_tee, 3,
        OP.i32_eqz,
        OP.if, 0x40, ...i32c(0), OP.return, OP.end,
        // ABA generation verification: (handle >>> 32) must match stored gen at +0
        OP.local_get, 0, ...i64c(32), OP.i64_shr_u, OP.i32_wrap_i64,
        OP.local_get, 3, OP.i32_ne,
        OP.if, 0x40, ...i32c(0), OP.return, OP.end,
        OP.local_get, 2,
      ];

  const FN_RESOLVE_SLOT = addFunc(
    '_resolve_slot',
    T_I64_I32,
    [[3, VAL.i32]], // 1=slotIdxPlus1, 2=addr, 3=storedGen
    resolveBody,
    false
  );

  // Internal helper: _check_slice(ptr: i32, len: i32) -> void
  const FN_CHECK_SLICE = addFunc(
    '_check_slice',
    T_I32_I32_VOID,
    [],
    [
      OP.local_get, 0, OP.i32_eqz,
      OP.local_get, 1, ...i32c(0), OP.i32_gt_u,
      OP.i32_and,
      OP.if, 0x40,
        ...i32c(TRAP_ADDR), ...i32c(7), OP.i32_store, 2, 0,
        ...i32c(TRAP_ADDR + 4), ...i32c(42), OP.i32_store, 2, 0,
        ...i32c(TRAP_ADDR + 8), ...i32c(TRAP_NAME_ADDR), OP.i32_store, 2, 0,
        ...i32c(TRAP_ADDR + 12), ...i32c(TRAP_NAME.length), OP.i32_store, 2, 0,
        OP.unreachable,
      OP.end,
    ],
    false
  );

  // Internal helper: _init_sram(sramAddr: i32) -> void (writes valid "ZBLD" v1 flags=0 + CRC32)
  const FN_INIT_SRAM = addFunc(
    '_init_sram',
    T_I32_VOID,
    [[1, VAL.i32]], // 0=sramAddr, 1=i
    [
      ...i32c(0), OP.local_set, 1,
      OP.block, 0x40,
        OP.loop, 0x40,
          OP.local_get, 1, ...i32c(SRAM_LEN), OP.i32_ge_u, OP.br_if, 1,
          OP.local_get, 0, OP.local_get, 1, OP.i32_add, ...i32c(0), OP.i32_store8, 0, 0,
          OP.local_get, 1, ...i32c(1), OP.i32_add, OP.local_set, 1,
          OP.br, 0,
        OP.end,
      OP.end,
      OP.local_get, 0, ...i32c(0x5a), OP.i32_store8, 0, 0,
      OP.local_get, 0, ...i32c(0x42), OP.i32_store8, 0, 1,
      OP.local_get, 0, ...i32c(0x4c), OP.i32_store8, 0, 2,
      OP.local_get, 0, ...i32c(0x44), OP.i32_store8, 0, 3,
      OP.local_get, 0, ...i32c(SRAM_VERSION), OP.i32_store16, 1, 4,
      OP.local_get, 0, ...i32c(0), OP.i32_store16, 1, 6,
      OP.local_get, 0, ...i32c(SRAM_CRC_OFFSET), OP.i32_add,
      OP.local_get, 0, ...i32c(SRAM_CRC_OFFSET), OP.call, ...uleb(FN_CRC32),
      OP.i32_store, 2, 0,
    ],
    false
  );

  // 1. __wasm_call_ctors()
  addFunc('__wasm_call_ctors', T_VOID, [], [
    ...i32c(SRAM_STORE_ADDR), OP.call, ...uleb(FN_INIT_SRAM),
    ...i32c(SLOT_TABLE_ADDR), ...i32c(SRAM_STORE_ADDR), OP.i32_store, 2, 40,
  ]);

  // 2. blood_alloc(bytes: i32, align: i32) -> i32
  addFunc(
    'blood_alloc',
    T_I32_I32_I32,
    [[3, VAL.i32]], // 2=aligned, 3=end, 4=curBytes
    [
      OP.local_get, 1, ...i32c(1), OP.i32_gt_u,
      OP.if, 0x40,
        OP.local_get, 1, ...i32c(1), OP.i32_sub, OP.local_set, 1,
      OP.else,
        ...i32c(15), OP.local_set, 1,
      OP.end,
      OP.global_get, 0, OP.local_get, 1, OP.i32_add,
      OP.local_get, 1, ...i32c(-1), OP.i32_xor, OP.i32_and,
      OP.local_tee, 2,
      OP.local_get, 0, OP.i32_add, OP.local_set, 3,
      OP.memory_size, 0, ...i32c(16), OP.i32_shl, OP.local_tee, 4,
      OP.local_get, 3, OP.i32_lt_u,
      OP.if, 0x40,
        OP.local_get, 3, OP.local_get, 4, OP.i32_sub, ...i32c(65535), OP.i32_add,
        ...i32c(16), OP.i32_shr_u,
        OP.memory_grow, 0, ...i32c(-1), OP.i32_eq,
        OP.if, 0x40, ...i32c(0), OP.return, OP.end,
      OP.end,
      OP.local_get, 3, OP.global_set, 0,
      OP.local_get, 2,
    ]
  );

  // 3. blood_free(ptr: i32, bytes: i32) -> void
  addFunc('blood_free', T_I32_I32_VOID, [], [OP.nop]);

  // 4. __blood_last_trap_ptr() -> i32
  addFunc('__blood_last_trap_ptr', T_U32, [], [...i32c(TRAP_ADDR)]);

  // 5-9. Metadata exports
  addFunc('zelda_abi_version', T_U32, [], [...i32c(ABI_VERSION)]);
  addFunc('zelda_framebuffer_len', T_U32, [], [...i32c(FB_LEN)]);
  addFunc('zelda_audio_sample_rate', T_U32, [], [...i32c(AUDIO_SAMPLE_RATE)]);
  addFunc('zelda_audio_samples_per_frame', T_U32, [], [...i32c(AUDIO_SAMPLES_PER_FRAME)]);
  addFunc('zelda_save_max_len', T_U32, [], [...i32c(SRAM_LEN)]);

  // 10. zelda_root(flag: u32) -> u32
  addFunc('zelda_root', T_I32_I32, [], [OP.local_get, 0, ...i32c(0x5a454c44), OP.i32_eq]);

  // 11. zelda_init(seed: u32) -> u64 (ABA generational handle + per-slot SRAM)
  const initLinkXExpr = m.nondetSecondHandle
    ? [...i32c(120), OP.local_get, 1, OP.i32_add] // Handle #2 starts at 121 -> same-instance drift!
    : [...i32c(120)];

  addFunc(
    'zelda_init',
    T_I32_I64,
    [[4, VAL.i32]], // 1=i, 2=addr, 3=gen, 4=sramAddr
    [
      ...i32c(0), OP.local_set, 1,
      OP.block, 0x40,
        OP.loop, 0x40,
          OP.local_get, 1, ...i32c(MAX_SLOTS), OP.i32_ge_u, OP.br_if, 1,
          ...i32c(SLOT_TABLE_ADDR), OP.local_get, 1, ...i32c(SLOT_STRIDE), OP.i32_mul, OP.i32_add,
          OP.local_tee, 2,
          OP.i32_load, 2, 0, OP.i32_eqz,
          OP.if, 0x40,
            // Allocate monotonically increasing generation
            OP.global_get, 1, OP.local_tee, 3,
            ...i32c(1), OP.i32_add, OP.global_set, 1,
            OP.local_get, 2, OP.local_get, 3, OP.i32_store, 2, 0,
            OP.local_get, 2, ...i32c(MODE.TITLE), OP.i32_store, 2, 4,
            OP.local_get, 2, ...initLinkXExpr, OP.i32_store, 2, 8,
            OP.local_get, 2, ...i32c(144), OP.i32_store, 2, 12,
            OP.local_get, 2, ...i32c(1), OP.i32_store, 2, 16,
            OP.local_get, 2, ...i32c(0), OP.i32_store, 2, 20,
            OP.local_get, 2, ...i32c(0), OP.i32_store, 2, 24,
            OP.local_get, 2, ...i32c(0), OP.i32_store, 2, 28,
            OP.local_get, 2, OP.local_get, 0, OP.i32_store, 2, 32,
            OP.local_get, 2, ...i32c(119), OP.i32_store, 2, 36,
            // Private 2048B SRAM buffer per slot
            ...i32c(SRAM_STORE_ADDR), OP.local_get, 1, ...i32c(SRAM_LEN), OP.i32_mul, OP.i32_add,
            OP.local_tee, 4,
            OP.call, ...uleb(FN_INIT_SRAM),
            OP.local_get, 2, OP.local_get, 4, OP.i32_store, 2, 40,
            // Return (i64(gen) << 32) | i64(i + 1)
            OP.local_get, 3, OP.i64_extend_i32_u, ...i64c(32), OP.i64_shl,
            OP.local_get, 1, ...i32c(1), OP.i32_add, OP.i64_extend_i32_u,
            OP.i64_or,
            OP.return,
          OP.end,
          OP.local_get, 1, ...i32c(1), OP.i32_add, OP.local_set, 1,
          OP.br, 0,
        OP.end,
      OP.end,
      ...i64c(0),
    ]
  );

  // 12. zelda_reset(handle: u64, seed: u32, hard: u32) -> u32
  addFunc(
    'zelda_reset',
    T_I64_I32_I32_I32,
    [[1, VAL.i32]], // 3=addr
    [
      OP.local_get, 0, OP.call, ...uleb(FN_RESOLVE_SLOT), OP.local_tee, 3,
      OP.i32_eqz, OP.if, 0x40, ...i32c(0), OP.return, OP.end,
      OP.local_get, 3, ...i32c(MODE.TITLE), OP.i32_store, 2, 4,
      OP.local_get, 3, ...i32c(120), OP.i32_store, 2, 8,
      OP.local_get, 3, ...i32c(144), OP.i32_store, 2, 12,
      OP.local_get, 3, ...i32c(0), OP.i32_store, 2, 20,
      OP.local_get, 3, ...i32c(0), OP.i32_store, 2, 28,
      OP.local_get, 3, OP.local_get, 1, OP.i32_store, 2, 32,
      OP.local_get, 2,
      OP.if, 0x40,
        OP.local_get, 3, OP.i32_load, 2, 40, OP.call, ...uleb(FN_INIT_SRAM),
        OP.local_get, 3, ...i32c(0), OP.i32_store, 2, 24,
      OP.end,
      ...i32c(1),
    ]
  );

  // 13. zelda_destroy(handle: u64) -> u32
  addFunc(
    'zelda_destroy',
    T_I64_I32,
    [[1, VAL.i32]],
    [
      OP.local_get, 0, OP.call, ...uleb(FN_RESOLVE_SLOT), OP.local_tee, 1,
      OP.i32_eqz, OP.if, 0x40, ...i32c(0), OP.return, OP.end,
      OP.local_get, 1, ...i32c(0), OP.i32_store, 2, 0,
      ...i32c(1),
    ]
  );

  // 14. zelda_step_frame(handle: u64, buttons: u32) -> u32
  const socdSanitizeExpr = m.brokenSocd
    ? [
        OP.local_get, 1, ...i32c(0xff), OP.i32_and, OP.local_set, 3,
      ]
    : [
        OP.local_get, 1, ...i32c(0xff), OP.i32_and, OP.local_set, 3,
        OP.local_get, 3, ...i32c(0x30), OP.i32_and, ...i32c(0x30), OP.i32_eq,
        OP.if, 0x40, OP.local_get, 3, ...i32c(0xcf), OP.i32_and, OP.local_set, 3, OP.end,
        OP.local_get, 3, ...i32c(0xc0), OP.i32_and, ...i32c(0xc0), OP.i32_eq,
        OP.if, 0x40, OP.local_get, 3, ...i32c(0x3f), OP.i32_and, OP.local_set, 3, OP.end,
      ];

  // Clean mode enforces strict 4-way cardinal movement (single chained if/else-if).
  // diagonal8Way mutation runs H and V branches independently so UP|RIGHT moves both axes in 1 frame.
  const moveExpr = m.diagonal8Way
    ? [
        OP.local_get, 3, ...i32c(0x80), OP.i32_and,
        OP.if, 0x40,
          OP.local_get, 2, OP.local_get, 2, OP.i32_load, 2, 8, ...i32c(1), OP.i32_add, OP.i32_store, 2, 8,
          OP.local_get, 2, ...i32c(3), OP.i32_store, 2, 16,
        OP.else,
          OP.local_get, 3, ...i32c(0x40), OP.i32_and,
          OP.if, 0x40,
            OP.local_get, 2, OP.local_get, 2, OP.i32_load, 2, 8, ...i32c(1), OP.i32_sub, OP.i32_store, 2, 8,
            OP.local_get, 2, ...i32c(2), OP.i32_store, 2, 16,
          OP.end,
        OP.end,
        OP.local_get, 3, ...i32c(0x20), OP.i32_and,
        OP.if, 0x40,
          OP.local_get, 2, OP.local_get, 2, OP.i32_load, 2, 12, ...i32c(1), OP.i32_add, OP.i32_store, 2, 12,
          OP.local_get, 2, ...i32c(1), OP.i32_store, 2, 16,
        OP.else,
          OP.local_get, 3, ...i32c(0x10), OP.i32_and,
          OP.if, 0x40,
            OP.local_get, 2, OP.local_get, 2, OP.i32_load, 2, 12, ...i32c(1), OP.i32_sub, OP.i32_store, 2, 12,
            OP.local_get, 2, ...i32c(0), OP.i32_store, 2, 16,
          OP.end,
        OP.end,
      ]
    : [
        OP.local_get, 3, ...i32c(0x80), OP.i32_and,
        OP.if, 0x40,
          OP.local_get, 2, OP.local_get, 2, OP.i32_load, 2, 8, ...i32c(1), OP.i32_add, OP.i32_store, 2, 8,
          OP.local_get, 2, ...i32c(3), OP.i32_store, 2, 16,
        OP.else,
          OP.local_get, 3, ...i32c(0x40), OP.i32_and,
          OP.if, 0x40,
            OP.local_get, 2, OP.local_get, 2, OP.i32_load, 2, 8, ...i32c(1), OP.i32_sub, OP.i32_store, 2, 8,
            OP.local_get, 2, ...i32c(2), OP.i32_store, 2, 16,
          OP.else,
            OP.local_get, 3, ...i32c(0x20), OP.i32_and,
            OP.if, 0x40,
              OP.local_get, 2, OP.local_get, 2, OP.i32_load, 2, 12, ...i32c(1), OP.i32_add, OP.i32_store, 2, 12,
              OP.local_get, 2, ...i32c(1), OP.i32_store, 2, 16,
            OP.else,
              OP.local_get, 3, ...i32c(0x10), OP.i32_and,
              OP.if, 0x40,
                OP.local_get, 2, OP.local_get, 2, OP.i32_load, 2, 12, ...i32c(1), OP.i32_sub, OP.i32_store, 2, 12,
                OP.local_get, 2, ...i32c(0), OP.i32_store, 2, 16,
              OP.end,
            OP.end,
          OP.end,
        OP.end,
      ];

  const leakExpr = m.leakMemory ? [...i32c(1), OP.memory_grow, 0, OP.drop] : [];

  addFunc(
    'zelda_step_frame',
    T_I64_I32_I32,
    [[4, VAL.i32]], // 2=addr, 3=btn, 4=flags/audio, 5=sramAddr
    [
      OP.local_get, 0, OP.call, ...uleb(FN_RESOLVE_SLOT), OP.local_tee, 2,
      OP.i32_eqz, OP.if, 0x40, ...i32c(0), OP.return, OP.end,
      ...leakExpr,
      ...socdSanitizeExpr,
      // Increment frame_lo
      OP.local_get, 2, OP.local_get, 2, OP.i32_load, 2, 20, ...i32c(1), OP.i32_add, OP.i32_store, 2, 20,
      // Queue 800 audio samples (clamped to 3200)
      OP.local_get, 2, OP.i32_load, 2, 28, ...i32c(AUDIO_SAMPLES_PER_FRAME), OP.i32_add,
      OP.local_tee, 4,
      ...i32c(3200), OP.i32_gt_u,
      OP.if, 0x40, ...i32c(3200), OP.local_set, 4, OP.end,
      OP.local_get, 2, OP.local_get, 4, OP.i32_store, 2, 28,
      // Simple state transitions: TITLE -> START -> OVERWORLD; in OVERWORLD move Link
      OP.local_get, 2, OP.i32_load, 2, 4, ...i32c(MODE.TITLE), OP.i32_eq,
      OP.if, 0x40,
        OP.local_get, 3, ...i32c(0x08), OP.i32_and,
        OP.if, 0x40,
          OP.local_get, 2, ...i32c(MODE.OVERWORLD), OP.i32_store, 2, 4,
          OP.local_get, 2, ...i32c(1), OP.i32_store, 2, 24,
          // Mutate this slot's private SRAM byte 8 and recompute CRC32
          OP.local_get, 2, OP.i32_load, 2, 40, OP.local_tee, 5,
          ...i32c(1), OP.i32_store8, 0, 8,
          OP.local_get, 5, ...i32c(SRAM_CRC_OFFSET), OP.i32_add,
          OP.local_get, 5, ...i32c(SRAM_CRC_OFFSET), OP.call, ...uleb(FN_CRC32),
          OP.i32_store, 2, 0,
        OP.end,
      OP.else,
        ...moveExpr,
      OP.end,
      ...i32c(0x05),
      OP.local_get, 2, OP.i32_load, 2, 24,
      OP.if, VAL.i32, ...i32c(0x02), OP.else, ...i32c(0), OP.end,
      OP.i32_or,
    ]
  );

  // 15. zelda_render_rgba(handle: u64, ptr: i32, len: i32) -> u32
  const renderMutations = [];
  if (m.corruptAlpha) {
    renderMutations.push(OP.local_get, 1, ...i32c(0x80), OP.i32_store8, 0, 3);
  }
  if (m.tooManyColors) {
    renderMutations.push(
      ...i32c(0), OP.local_set, 4,
      OP.block, 0x40,
        OP.loop, 0x40,
          OP.local_get, 4, ...i32c(60), OP.i32_ge_u, OP.br_if, 1,
          OP.local_get, 1, OP.local_get, 4, ...i32c(4), OP.i32_mul, OP.i32_add,
          ...i32c(0xff000000 | 0),
          OP.local_get, 4, ...i32c(4), OP.i32_mul, OP.i32_or,
          OP.local_get, 4, ...i32c(3), OP.i32_mul, ...i32c(8), OP.i32_shl, OP.i32_or,
          OP.local_get, 4, ...i32c(2), OP.i32_mul, ...i32c(16), OP.i32_shl, OP.i32_or,
          OP.i32_store, 2, 0,
          OP.local_get, 4, ...i32c(1), OP.i32_add, OP.local_set, 4,
          OP.br, 0,
        OP.end,
      OP.end
    );
  }

  const fillLoopPixelExpr = m.flatNoHud
    ? [...i32c(0xff88d4fc | 0)]
    : [
        OP.local_get, 4, ...i32c(16384), OP.i32_lt_u,
        OP.if, VAL.i32,
          ...i32c(0xff201008 | 0),
        OP.else,
          ...i32c(0xff88d4fc | 0),
        OP.end,
      ];

  const hudHeartAndLinkExpr = m.flatNoHud
    ? []
    : [
        // Draw 1x1 green Link dot at (link_x, link_y) using ABGR 0xFF00A800
        OP.local_get, 1,
        OP.local_get, 3, OP.i32_load, 2, 12, ...i32c(256), OP.i32_mul,
        OP.local_get, 3, OP.i32_load, 2, 8, OP.i32_add,
        ...i32c(4), OP.i32_mul, OP.i32_add,
        ...i32c(0xff00a800 | 0), OP.i32_store, 2, 0,
        // Draw red heart marker in HUD at (200, 32) using ABGR 0xFF0020E4
        OP.local_get, 1, ...i32c((32 * 256 + 200) * 4), OP.i32_add,
        ...i32c(0xff0020e4 | 0), OP.i32_store, 2, 0,
      ];

  addFunc(
    'zelda_render_rgba',
    T_I64_I32_I32_I32,
    [[3, VAL.i32]], // 3=addr, 4=i, 5=pixelVal
    [
      OP.local_get, 1, OP.local_get, 2, OP.call, ...uleb(FN_CHECK_SLICE),
      OP.local_get, 0, OP.call, ...uleb(FN_RESOLVE_SLOT), OP.local_tee, 3,
      OP.i32_eqz, OP.if, 0x40, ...i32c(0), OP.return, OP.end,
      OP.local_get, 2, ...i32c(FB_LEN), OP.i32_lt_u,
      OP.if, 0x40, ...i32c(0), OP.return, OP.end,
      ...i32c(0), OP.local_set, 4,
      OP.block, 0x40,
        OP.loop, 0x40,
          OP.local_get, 4, ...i32c(61440), OP.i32_ge_u, OP.br_if, 1,
          ...fillLoopPixelExpr,
          OP.local_set, 5,
          OP.local_get, 1, OP.local_get, 4, ...i32c(4), OP.i32_mul, OP.i32_add,
          OP.local_get, 5, OP.i32_store, 2, 0,
          OP.local_get, 4, ...i32c(1), OP.i32_add, OP.local_set, 4,
          OP.br, 0,
        OP.end,
      OP.end,
      ...hudHeartAndLinkExpr,
      ...renderMutations,
      ...i32c(FB_LEN),
    ]
  );

  // 16. zelda_drain_audio(handle: u64, ptr: i32, len: i32) -> u32
  let sampleExpr;
  if (m.silentAudio) {
    sampleExpr = [...f32c(0.0)];
  } else if (m.dcLockedAudio) {
    sampleExpr = [...f32c(0.5)];
  } else {
    sampleExpr = [
      OP.local_get, 5, ...i32c(32), OP.i32_and,
      OP.if, VAL.f32, ...f32c(0.25), OP.else, ...f32c(-0.25), OP.end,
    ];
  }

  const nanExpr = m.nanAudio
    ? [
        OP.local_get, 4, ...i32c(17), OP.i32_gt_u,
        OP.if, 0x40,
          OP.local_get, 1, ...i32c(17 * 4), OP.i32_add, ...f32bits(0x7fc00000), OP.f32_store, 2, 0,
        OP.end,
      ]
    : [];

  addFunc(
    'zelda_drain_audio',
    T_I64_I32_I32_I32,
    [[3, VAL.i32]], // 3=addr, 4=toWrite, 5=i
    [
      OP.local_get, 1, OP.local_get, 2, OP.call, ...uleb(FN_CHECK_SLICE),
      OP.local_get, 0, OP.call, ...uleb(FN_RESOLVE_SLOT), OP.local_tee, 3,
      OP.i32_eqz, OP.if, 0x40, ...i32c(0), OP.return, OP.end,
      OP.local_get, 3, OP.i32_load, 2, 28, OP.local_tee, 4,
      OP.local_get, 2, OP.i32_gt_u,
      OP.if, 0x40, OP.local_get, 2, OP.local_set, 4, OP.end,
      ...i32c(0), OP.local_set, 5,
      OP.block, 0x40,
        OP.loop, 0x40,
          OP.local_get, 5, OP.local_get, 4, OP.i32_ge_u, OP.br_if, 1,
          OP.local_get, 1, OP.local_get, 5, ...i32c(4), OP.i32_mul, OP.i32_add,
          ...sampleExpr,
          OP.f32_store, 2, 0,
          OP.local_get, 5, ...i32c(1), OP.i32_add, OP.local_set, 5,
          OP.br, 0,
        OP.end,
      OP.end,
      ...nanExpr,
      OP.local_get, 3, OP.local_get, 3, OP.i32_load, 2, 28, OP.local_get, 4, OP.i32_sub, OP.i32_store, 2, 28,
      OP.local_get, 4,
    ]
  );

  // 17. zelda_save_export(handle: u64, ptr: i32, len: i32) -> u32
  addFunc(
    'zelda_save_export',
    T_I64_I32_I32_I32,
    [[3, VAL.i32]], // 3=addr, 4=i, 5=sramAddr
    [
      OP.local_get, 1, OP.local_get, 2, OP.call, ...uleb(FN_CHECK_SLICE),
      OP.local_get, 0, OP.call, ...uleb(FN_RESOLVE_SLOT), OP.local_tee, 3,
      OP.i32_eqz, OP.if, 0x40, ...i32c(0), OP.return, OP.end,
      OP.local_get, 2, ...i32c(SRAM_LEN), OP.i32_lt_u,
      OP.if, 0x40, ...i32c(0), OP.return, OP.end,
      OP.local_get, 3, OP.i32_load, 2, 40, OP.local_set, 5,
      ...i32c(0), OP.local_set, 4,
      OP.block, 0x40,
        OP.loop, 0x40,
          OP.local_get, 4, ...i32c(SRAM_LEN), OP.i32_ge_u, OP.br_if, 1,
          OP.local_get, 1, OP.local_get, 4, OP.i32_add,
          OP.local_get, 5, OP.local_get, 4, OP.i32_add, OP.i32_load8_u, 0, 0,
          OP.i32_store8, 0, 0,
          OP.local_get, 4, ...i32c(1), OP.i32_add, OP.local_set, 4,
          OP.br, 0,
        OP.end,
      OP.end,
      ...i32c(SRAM_LEN),
    ]
  );

  // 18. zelda_save_load(handle: u64, ptr: i32, len: i32) -> u32
  const crcCheckExpr = m.acceptBadCrc
    ? []
    : [
        OP.local_get, 1, ...i32c(SRAM_CRC_OFFSET), OP.call, ...uleb(FN_CRC32),
        OP.local_get, 1, ...i32c(SRAM_CRC_OFFSET), OP.i32_add, OP.i32_load, 2, 0,
        OP.i32_ne,
        OP.if, 0x40, ...i32c(0), OP.return, OP.end,
      ];

  addFunc(
    'zelda_save_load',
    T_I64_I32_I32_I32,
    [[3, VAL.i32]], // 3=addr, 4=i, 5=sramAddr
    [
      OP.local_get, 1, OP.local_get, 2, OP.call, ...uleb(FN_CHECK_SLICE),
      OP.local_get, 0, OP.call, ...uleb(FN_RESOLVE_SLOT), OP.local_tee, 3,
      OP.i32_eqz, OP.if, 0x40, ...i32c(0), OP.return, OP.end,
      OP.local_get, 2, ...i32c(SRAM_LEN), OP.i32_ne,
      OP.if, 0x40, ...i32c(0), OP.return, OP.end,
      OP.local_get, 1, OP.i32_load, 2, 0, ...i32c(0x444c425a), OP.i32_ne,
      OP.if, 0x40, ...i32c(0), OP.return, OP.end,
      OP.local_get, 1, OP.i32_load16_u, 1, 4, ...i32c(SRAM_VERSION), OP.i32_ne,
      OP.if, 0x40, ...i32c(0), OP.return, OP.end,
      OP.local_get, 1, OP.i32_load16_u, 1, 6, ...i32c(0), OP.i32_ne,
      OP.if, 0x40, ...i32c(0), OP.return, OP.end,
      ...crcCheckExpr,
      OP.local_get, 3, OP.i32_load, 2, 40, OP.local_set, 5,
      ...i32c(0), OP.local_set, 4,
      OP.block, 0x40,
        OP.loop, 0x40,
          OP.local_get, 4, ...i32c(SRAM_LEN), OP.i32_ge_u, OP.br_if, 1,
          OP.local_get, 5, OP.local_get, 4, OP.i32_add,
          OP.local_get, 1, OP.local_get, 4, OP.i32_add, OP.i32_load8_u, 0, 0,
          OP.i32_store8, 0, 0,
          OP.local_get, 4, ...i32c(1), OP.i32_add, OP.local_set, 4,
          OP.br, 0,
        OP.end,
      OP.end,
      ...i32c(1),
    ]
  );

  // 19. zelda_is_save_dirty(handle: u64) -> u32
  addFunc(
    'zelda_is_save_dirty',
    T_I64_I32,
    [[1, VAL.i32]],
    [
      OP.local_get, 0, OP.call, ...uleb(FN_RESOLVE_SLOT), OP.local_tee, 1,
      OP.i32_eqz, OP.if, 0x40, ...i32c(0), OP.return, OP.end,
      OP.local_get, 1, OP.i32_load, 2, 24,
    ]
  );

  // 20. zelda_clear_save_dirty(handle: u64) -> u32
  addFunc(
    'zelda_clear_save_dirty',
    T_I64_I32,
    [[1, VAL.i32]],
    [
      OP.local_get, 0, OP.call, ...uleb(FN_RESOLVE_SLOT), OP.local_tee, 1,
      OP.i32_eqz, OP.if, 0x40, ...i32c(0), OP.return, OP.end,
      OP.local_get, 1, ...i32c(0), OP.i32_store, 2, 24,
      ...i32c(1),
    ]
  );

  // 21. zelda_read_telemetry(handle: u64, ptr: i32, len: i32) -> u32
  addFunc(
    'zelda_read_telemetry',
    T_I64_I32_I32_I32,
    [[1, VAL.i32]], // 3=addr
    [
      OP.local_get, 1, OP.local_get, 2, OP.call, ...uleb(FN_CHECK_SLICE),
      OP.local_get, 0, OP.call, ...uleb(FN_RESOLVE_SLOT), OP.local_tee, 3,
      OP.i32_eqz, OP.if, 0x40, ...i32c(0), OP.return, OP.end,
      OP.local_get, 2, ...i32c(TELEMETRY_WORDS), OP.i32_lt_u,
      OP.if, 0x40, ...i32c(0), OP.return, OP.end,
      OP.local_get, 1, OP.local_get, 3, OP.i32_load, 2, 4, OP.i32_store, 2, 0,
      OP.local_get, 1, OP.local_get, 3, OP.i32_load, 2, 36, OP.i32_store, 2, 4,
      OP.local_get, 1, ...i32c(0), OP.i32_store, 2, 8,
      OP.local_get, 1, OP.local_get, 3, OP.i32_load, 2, 8, OP.i32_store, 2, 12,
      OP.local_get, 1, OP.local_get, 3, OP.i32_load, 2, 12, OP.i32_store, 2, 16,
      OP.local_get, 1, OP.local_get, 3, OP.i32_load, 2, 16, OP.i32_store, 2, 20,
      OP.local_get, 1, ...i32c(6), OP.i32_store, 2, 24,
      OP.local_get, 1, ...i32c(6), OP.i32_store, 2, 28,
      OP.local_get, 1, ...i32c(0), OP.i32_store, 2, 32,
      OP.local_get, 1, ...i32c(0), OP.i32_store, 2, 36,
      OP.local_get, 1, ...i32c(8 << 8), OP.i32_store, 2, 40,
      OP.local_get, 1, ...i32c(0), OP.i32_store, 2, 44,
      OP.local_get, 1, ...i32c(0), OP.i32_store, 2, 48,
      OP.local_get, 1, ...i32c(0), OP.i32_store, 2, 52,
      OP.local_get, 1, OP.local_get, 3, OP.i32_load, 2, 20, OP.i32_store, 2, 56,
      OP.local_get, 1,
      OP.local_get, 3, OP.i32_load, 2, 24,
      OP.if, VAL.i32, ...i32c(1 << 27), OP.else, ...i32c(0), OP.end,
      OP.i32_store, 2, 60,
      ...i32c(TELEMETRY_WORDS),
    ]
  );

  // --- Assemble Binary Sections ---
  const typeSectionPayload = [
    ...uleb(types.length),
    ...types.flatMap((t) => [
      0x60,
      ...uleb(t.params.length),
      ...t.params,
      ...uleb(t.results.length),
      ...t.results,
    ]),
  ];

  const importSection =
    imports.length > 0
      ? section(2, [
          ...uleb(imports.length),
          ...imports.flatMap((imp) => [
            ...strBytes(imp.module),
            ...strBytes(imp.name),
            0x00,
            ...uleb(imp.typeIdx),
          ]),
        ])
      : [];

  const funcSectionPayload = [...uleb(funcs.length), ...funcs.flatMap((f) => uleb(f.typeIdx))];
  const memSectionPayload = [...uleb(1), 0x01, ...uleb(8), ...uleb(512)];

  const exportEntries = [];
  if (m.skipExport !== 'memory') {
    exportEntries.push([...strBytes('memory'), 0x02, ...uleb(0)]);
  }
  funcs.forEach((f, i) => {
    if (!f.exported) return;
    if (m.skipExport && f.name === m.skipExport) return;
    exportEntries.push([...strBytes(f.name), 0x00, ...uleb(fnIndexOffset + i)]);
  });
  const exportSectionPayload = [...uleb(exportEntries.length), ...exportEntries.flat()];

  const codeSectionPayload = [
    ...uleb(funcs.length),
    ...funcs.flatMap((f) => encodeFuncBody(f.locals, f.expr)),
  ];

  const trapNameBytes = Array.from(new TextEncoder().encode(TRAP_NAME));
  const dataSectionPayload = [
    ...uleb(1),
    0x00,
    ...i32c(TRAP_NAME_ADDR),
    OP.end,
    ...uleb(trapNameBytes.length),
    ...trapNameBytes,
  ];

  return new Uint8Array([
    0x00, 0x61, 0x73, 0x6d,
    0x01, 0x00, 0x00, 0x00,
    ...section(1, typeSectionPayload),
    ...importSection,
    ...section(3, funcSectionPayload),
    ...section(5, memSectionPayload),
    ...section(6, globalsPayload),
    ...section(7, exportSectionPayload),
    ...section(10, codeSectionPayload),
    ...section(11, dataSectionPayload),
  ]);
}
