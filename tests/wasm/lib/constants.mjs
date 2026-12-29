// Locked Interface Contracts #1-#4 constants, overworld coordinate helpers,
// and 6-property formal verification dimensions (100x-engineer-skill).
// Strictly opaque-box against PROJECT.md — zero coupling to engine internals.

export const ABI_VERSION = 1;
export const FB_WIDTH = 256;
export const FB_HEIGHT = 240;
export const FB_PIXELS = FB_WIDTH * FB_HEIGHT; // 61,440
export const FB_LEN = FB_PIXELS * 4;           // 245,760
export const HUD_OVERSCAN_HEIGHT = 8;
export const HUD_HEIGHT = 64;
export const PLAYFIELD_Y = 64;
export const PLAYFIELD_HEIGHT = 176;           // 11 * 16

export const AUDIO_SAMPLE_RATE = 48000;
export const AUDIO_SAMPLES_PER_FRAME = 800;
export const AUDIO_MAX_CATCHUP_FRAMES = 4;
export const AUDIO_SCRATCH_SAMPLES = AUDIO_SAMPLES_PER_FRAME * AUDIO_MAX_CATCHUP_FRAMES; // 3200

export const SRAM_LEN = 2048;
export const SRAM_MAGIC_STR = 'ZBLD';
export const SRAM_MAGIC_BYTES = new Uint8Array([0x5a, 0x42, 0x4c, 0x44]);
export const SRAM_VERSION = 1;
export const SRAM_FLAGS = 0;
export const SRAM_SLOT_OFFSET = 8;
export const SRAM_SLOT_LEN = 678;
export const SRAM_SLOT_COUNT = 3;
export const SRAM_CRC_OFFSET = 2044;

export const TELEMETRY_WORDS = 16;
export const ROOT_KEEP_ALIVE_FLAG = 0x5a454c44; // "ZELD"

export const NES_2C02_MAX_COLORS = 54;
export const NES_2C02_MAX_FRAME_COLORS = 25;

// Contract #1 mandatory exports (21 total) + 1 optional constructor export.
export const MANDATORY_RUNTIME_EXPORTS = Object.freeze([
  { name: 'memory', kind: 'memory' },
  { name: 'blood_alloc', kind: 'function' },
  { name: 'blood_free', kind: 'function' },
  { name: '__blood_last_trap_ptr', kind: 'function' },
]);

export const MANDATORY_ZELDA_EXPORTS = Object.freeze([
  'zelda_abi_version',
  'zelda_init',
  'zelda_reset',
  'zelda_destroy',
  'zelda_step_frame',
  'zelda_framebuffer_len',
  'zelda_render_rgba',
  'zelda_audio_sample_rate',
  'zelda_audio_samples_per_frame',
  'zelda_drain_audio',
  'zelda_save_max_len',
  'zelda_save_export',
  'zelda_save_load',
  'zelda_is_save_dirty',
  'zelda_clear_save_dirty',
  'zelda_read_telemetry',
  'zelda_root',
]);

export const OPTIONAL_EXPORTS = Object.freeze([
  { name: '__wasm_call_ctors', kind: 'function' },
]);

// Contract #2 canonical NES $4016 controller bitmask.
export const BTN = Object.freeze({
  NONE: 0x00,
  A: 0x01,
  B: 0x02,
  SELECT: 0x04,
  START: 0x08,
  UP: 0x10,
  DOWN: 0x20,
  LEFT: 0x40,
  RIGHT: 0x80,
  SOCD_V: 0x30,
  SOCD_H: 0xc0,
  ALL_DIRS: 0xf0,
});

// zelda_step_frame return flags.
export const STEP_FLAG = Object.freeze({
  OK: 0x01,
  SAVE_DIRTY: 0x02,
  AUDIO_READY: 0x04,
});

// Contract #3 telemetry [0] mode enum (0..16).
export const MODE = Object.freeze({
  TITLE: 0,
  ATTRACT_STORY: 1,
  ATTRACT_TREASURES: 2,
  FILE_SELECT: 3,
  NAME_REGISTER: 4,
  ELIMINATION: 5,
  OVERWORLD: 6,
  DUNGEON: 7,
  CAVE: 8,
  BASEMENT: 9,
  SCROLL_TRANSITION: 10,
  SUBSCREEN_PAUSE: 11,
  SELECT_FREEZE: 12,
  DYING: 13,
  GAME_OVER_MENU: 14,
  ENDING: 15,
  CREDITS: 16,
});

export const MODE_NAMES = Object.freeze(
  Object.fromEntries(Object.entries(MODE).map(([k, v]) => [v, k]))
);

// Contract #3 telemetry [5] link_dir enum.
export const DIR = Object.freeze({
  UP: 0,
  DOWN: 1,
  LEFT: 2,
  RIGHT: 3,
});

export const DIR_TO_BTN = Object.freeze({
  [DIR.UP]: BTN.UP,
  [DIR.DOWN]: BTN.DOWN,
  [DIR.LEFT]: BTN.LEFT,
  [DIR.RIGHT]: BTN.RIGHT,
});

export const OPPOSITE_DIR = Object.freeze({
  [DIR.UP]: DIR.DOWN,
  [DIR.DOWN]: DIR.UP,
  [DIR.LEFT]: DIR.RIGHT,
  [DIR.RIGHT]: DIR.LEFT,
});

// Contract #3 telemetry [12] equip_packed passive bits (bits 8..15 -> shifted >> 8).
export const PASSIVE = Object.freeze({
  RAFT: 1 << 0,         // b8
  LADDER: 1 << 1,       // b9
  BRACELET: 1 << 2,     // b10
  BOOK: 1 << 3,         // b11
  MAG_KEY: 1 << 4,      // b12
  LETTER: 1 << 5,       // b13
  BOW: 1 << 6,          // b14
  SILVER_ARROW: 1 << 7, // b15
});

// Canonical 100x-engineer-skill 6-property formal verification dimensions.
export const PROP6 = Object.freeze([
  'state',
  'transition',
  'precondition',
  'postcondition',
  'invariant',
  'liveness',
]);

export const PROP6_SET = new Set(PROP6);

// Overworld 16x8 coordinate helpers: A1..P8 <-> 0..127 (row*16 + col).
// Column A=0..P=15; Row 1=0..8=7; Start H-8 = 7*16 + 7 = 119.
export function overworldCoord(label) {
  const m = /^([A-Pa-p])-?([1-8])$/.exec(String(label).trim());
  if (!m) {
    throw new RangeError(`Invalid overworld coordinate label: "${label}"`);
  }
  const col = m[1].toUpperCase().charCodeAt(0) - 65;
  const row = Number(m[2]) - 1;
  return row * 16 + col;
}

export function screenIdToLabel(screenId) {
  if (!Number.isInteger(screenId) || screenId < 0 || screenId > 127) {
    return `S${screenId}`;
  }
  const col = screenId % 16;
  const row = (screenId - col) / 16;
  return `${String.fromCharCode(65 + col)}-${row + 1}`;
}

export function screenNeighbor(screenId, dir) {
  const col = screenId % 16;
  const row = (screenId - col) / 16;
  if (dir === DIR.UP) return row > 0 ? screenId - 16 : -1;
  if (dir === DIR.DOWN) return row < 7 ? screenId + 16 : -1;
  if (dir === DIR.LEFT) return col > 0 ? screenId - 1 : -1;
  if (dir === DIR.RIGHT) return col < 15 ? screenId + 1 : -1;
  return -1;
}

export const OVERWORLD_START_SCREEN = overworldCoord('H-8'); // 119

// Authoritative Quest 1 & Quest 2 landmark screens (PROJECT.md & Survey 2 Table B).
export const LANDMARKS = Object.freeze({
  START_H8: overworldCoord('H-8'),             // 119
  EAST_START_I8: overworldCoord('I-8'),        // 120
  WEST_START_G8: overworldCoord('G-8'),        // 118
  NORTH_START_H7: overworldCoord('H-7'),       // 103
  LOST_WOODS_B7: overworldCoord('B-7'),        // 97
  LOST_WOODS_EXIT_A7: overworldCoord('A-7'),   // 96
  LOST_HILLS_L2: overworldCoord('L-2'),        // 27
  LOST_HILLS_EXIT_L1: overworldCoord('L-1'),   // 11
  EASTMOST_P2: overworldCoord('P-2'),          // 31
  EASTMOST_P1: overworldCoord('P-1'),          // 15
  FAIRY_D5: overworldCoord('D-5'),             // 67
  FAIRY_J4: overworldCoord('J-4'),             // 57
  FAIRY_Q2_L1: overworldCoord('L-1'),          // 11
  RAFT_DOCK_F6: overworldCoord('F-6'),         // 85
  RAFT_ISLAND_F5: overworldCoord('F-5'),       // 69
  RAFT_DOCK_P4: overworldCoord('P-4'),         // 63
  RAFT_ISLAND_P3: overworldCoord('P-3'),       // 47
  WARP_D3: overworldCoord('D-3'),              // 35
  WARP_J5: overworldCoord('J-5'),              // 73
  WARP_J8: overworldCoord('J-8'),              // 121
  WARP_N2: overworldCoord('N-2'),              // 29
  ARMOS_BRACELET_E3: overworldCoord('E-3'),    // 36
  ARMOS_RING_E4: overworldCoord('E-4'),        // 52
  GRAVE_MAG_SWORD_B3: overworldCoord('B-3'),   // 33
  GRAVEYARD_B4: overworldCoord('B-4'),         // 49
  WHITE_SWORD_K1: overworldCoord('K-1'),       // 10
  MAG_SWORD_Q2_J1: overworldCoord('J-1'),      // 9
  LETTER_Q1_O1: overworldCoord('O-1'),         // 14
  LETTER_Q2_B2: overworldCoord('B-2'),         // 17
  WATERFALL_K2: overworldCoord('K-2'),         // 26
  CANDLE_SHOP_G7: overworldCoord('G-7'),       // 102
  ARROW_SHOP_E5: overworldCoord('E-5'),        // 68
  DISCOUNT_SHOP_G5: overworldCoord('G-5'),     // 70
  PAID_HINT_A8: overworldCoord('A-8'),         // 112
  SECRET_BUSH_H5: overworldCoord('H-5'),       // 71
  SECRET_BOMB_L8: overworldCoord('L-8'),       // 123
  LAKE_G6: overworldCoord('G-6'),              // 86
  COAST_P7: overworldCoord('P-7'),             // 111
  DESERT_N8: overworldCoord('N-8'),            // 125
  DEATH_MTN_G1: overworldCoord('G-1'),         // 6
  DEATH_MTN_H1: overworldCoord('H-1'),         // 7
  Q1_L1_H4: overworldCoord('H-4'),             // 55
  Q1_L2_M4: overworldCoord('M-4'),             // 60
  Q1_L3_E8: overworldCoord('E-8'),             // 116
  Q1_L4_F5: overworldCoord('F-5'),             // 69
  Q1_L5_L1: overworldCoord('L-1'),             // 11
  Q1_L6_C3: overworldCoord('C-3'),             // 34
  Q1_L7_C5: overworldCoord('C-5'),             // 66
  Q1_L8_N7: overworldCoord('N-7'),             // 109
  Q1_L9_F1: overworldCoord('F-1'),             // 5
  Q2_L9_A1: overworldCoord('A-1'),             // 0
  HEART_LADDER_P6: overworldCoord('P-6'),      // 95
});
