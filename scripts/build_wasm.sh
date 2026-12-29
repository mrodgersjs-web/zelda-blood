#!/usr/bin/env bash
set -euo pipefail

export PATH="$HOME/.blood/bin:$PATH"

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
cd "$ROOT_DIR"

mkdir -p web

# PID-unique temp file in SAME directory (web/) for atomic POSIX rename(2)
TMP_WASM="web/zelda.wasm.tmp.$$"
cleanup() {
    rm -f "$TMP_WASM"
}
trap cleanup EXIT INT TERM

# 1. Build freestanding zero-import WASM32 cdylib into temp file (relative path only!)
blood build zelda_wasm \
    --emit cdylib \
    --target wasm32-unknown-unknown \
    --opt z \
    -o "$TMP_WASM"

# 2. Structural WebAssembly validation on temp file
wasm-validate "$TMP_WASM"

# 3. Node v22 ABI, 0-import, 22-export, path-hygiene & live M1+M2+M3+M4+M5 smoke gate on temp file
TMP_WASM="$TMP_WASM" node --input-type=module - <<'EOF'
import crypto from 'node:crypto';
import fs from 'node:fs';

const wasmPath = process.env.TMP_WASM;
const bytes = fs.readFileSync(wasmPath);

if (!WebAssembly.validate(bytes)) {
    throw new Error(`${wasmPath} failed WebAssembly.validate`);
}

// GitHub Pages / privacy hygiene: ensure no hardcoded absolute workspace path leaked into binary
if (bytes.includes(Buffer.from('/home/antigravity'))) {
    throw new Error(`${wasmPath} contains leaked absolute host path /home/antigravity`);
}

const mod = await WebAssembly.compile(bytes);
const imports = WebAssembly.Module.imports(mod);
if (imports.length !== 0) {
    throw new Error(`Expected 0 host imports, got ${imports.length}: ${JSON.stringify(imports)}`);
}

const requiredExports = [
    'memory',
    'blood_alloc',
    'blood_free',
    '__blood_last_trap_ptr',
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
];

const exportedNames = new Set(WebAssembly.Module.exports(mod).map((e) => e.name));
const missing = requiredExports.filter((name) => !exportedNames.has(name));
if (missing.length > 0) {
    throw new Error(`Missing required WASM exports: ${missing.join(', ')}`);
}
if (exportedNames.size !== 22) {
    throw new Error(`Expected exact 22 WASM exports, got ${exportedNames.size}: ${[...exportedNames].join(', ')}`);
}

// Exact 54-color NTSC NES 2C02 Master RGB Set (matches zelda_core/src/ppu_palette.blood)
const PAL_2C02_TRIPLES = [
    [0,0,0], [252,252,252], [102,102,102], [173,173,173],
    [252,216,168], [0,168,0], [88,216,84], [168,76,0],
    [252,152,56], [216,40,0], [60,188,252], [0,0,188],
    [0,88,248], [252,184,248], [108,40,0], [252,216,0],
    [60,60,60], [212,212,212],
    [0,32,136], [68,40,188], [148,0,132], [168,0,32],
    [168,16,0], [80,48,0], [0,120,0], [0,104,0],
    [0,88,0], [0,64,88],
    [0,112,236], [104,68,252], [216,0,204], [228,0,88],
    [172,124,0], [0,184,0], [0,168,68], [0,136,136],
    [104,136,252], [152,120,248], [248,120,248], [248,88,152],
    [248,120,88], [184,248,24], [88,248,152], [0,232,216],
    [164,228,252], [184,184,248], [216,184,248], [248,164,192],
    [248,216,120], [228,228,160], [216,248,120], [184,248,184],
    [184,248,216], [160,248,248],
];
const PAL_2C02_SET = new Set(PAL_2C02_TRIPLES.map(([r, g, b]) => (r << 16) | (g << 8) | b));
if (PAL_2C02_SET.size !== 54) {
    throw new Error(`Expected 54 unique 2C02 colors in smoke LUT, got ${PAL_2C02_SET.size}`);
}

const instance = await WebAssembly.instantiate(mod, {});
const e = instance.exports;
if (typeof e.__wasm_call_ctors === 'function') {
    e.__wasm_call_ctors();
}

const assertEq = (label, got, want) => {
    if (got !== want) throw new Error(`${label}: got ${got}, want ${want}`);
};
const sha256Hex = (u8) => crypto.createHash('sha256').update(u8).digest('hex');

assertEq('zelda_abi_version', e.zelda_abi_version() >>> 0, 1);
assertEq('zelda_framebuffer_len', e.zelda_framebuffer_len() >>> 0, 245760);
assertEq('zelda_audio_sample_rate', e.zelda_audio_sample_rate() >>> 0, 48000);
assertEq('zelda_audio_samples_per_frame', e.zelda_audio_samples_per_frame() >>> 0, 800);
assertEq('zelda_save_max_len', e.zelda_save_max_len() >>> 0, 2048);
assertEq('zelda_root(0)', e.zelda_root(0) >>> 0, 0x5A454C44);
assertEq('zelda_root(magic)', e.zelda_root(0x5A454C44) >>> 0, 0x5A454C44);

const h = e.zelda_init(1);
if (h === 0n) throw new Error('zelda_init(1) returned null handle 0n');

const fbPtr = e.blood_alloc(245760, 16) >>> 0;
const pcmPtr = e.blood_alloc(3200 * 4, 16) >>> 0;
const sramPtr = e.blood_alloc(2048, 16) >>> 0;
const telPtr = e.blood_alloc(16 * 4, 16) >>> 0;
if (!fbPtr || !pcmPtr || !sramPtr || !telPtr) {
    throw new Error('blood_alloc failed during smoke test');
}

const readTel = () => {
    assertEq('zelda_read_telemetry', e.zelda_read_telemetry(h, telPtr, 16) >>> 0, 16);
    return new Uint32Array(e.memory.buffer, telPtr, 16);
};
const press = (btn) => {
    e.zelda_step_frame(h, btn);
    e.zelda_step_frame(h, 0);
};
const hold = (btn, n) => {
    for (let i = 0; i < n; i++) e.zelda_step_frame(h, btn);
};
const drainAllPcm = (handle) => {
    return e.zelda_drain_audio(handle, pcmPtr, 3200) >>> 0;
};
const measureAudioFrames = (handle, nFrames, label) => {
    drainAllPcm(handle);
    let sum = 0;
    let sq = 0;
    let peak = 0;
    let total = 0;
    const hash = crypto.createHash('sha256');
    for (let f = 0; f < nFrames; f++) {
        e.zelda_step_frame(handle, 0);
        const got = e.zelda_drain_audio(handle, pcmPtr, 800) >>> 0;
        assertEq(`${label} drained frame ${f}`, got, 800);
        const view = new Float32Array(e.memory.buffer, pcmPtr, 800);
        hash.update(new Uint8Array(e.memory.buffer, pcmPtr, 800 * 4));
        for (let i = 0; i < 800; i++) {
            const v = view[i];
            if (!Number.isFinite(v) || v < -0.95 || v > 0.95) {
                throw new Error(`${label}: Invalid PCM sample at f=${f} i=${i}: ${v}`);
            }
            const a = Math.abs(v);
            if (a > peak) peak = a;
            if (f >= Math.floor(nFrames / 2)) {
                sum += v;
                sq += v * v;
                total++;
            }
        }
    }
    const rms = total > 0 ? Math.sqrt(sq / total) : 0;
    const dcMean = total > 0 ? Math.abs(sum / total) : 0;
    return { rms, peak, dcMean, digest: hash.digest('hex') };
};

// M5 54-Color 2C02 Purity & <=25 Simultaneous Colors/Frame Checker
const checkFb = (label) => {
    assertEq(`render_rgba(${label})`, e.zelda_render_rgba(h, fbPtr, 245760) >>> 0, 245760);
    const fbView = new Uint8Array(e.memory.buffer, fbPtr, 245760);
    let nonBlack = 0;
    const colors = new Set();
    for (let i = 0; i < 245760; i += 4) {
        if (fbView[i + 3] !== 0xFF) throw new Error(`${label}: Pixel alpha != 0xFF at byte ${i}`);
        const rgb = (fbView[i] << 16) | (fbView[i + 1] << 8) | fbView[i + 2];
        if (!PAL_2C02_SET.has(rgb)) {
            throw new Error(`${label}: Non-2C02 RGB (${fbView[i]},${fbView[i+1]},${fbView[i+2]}) at byte ${i}`);
        }
        colors.add(rgb);
        if (rgb !== 0) nonBlack++;
    }
    if (nonBlack === 0) throw new Error(`${label}: Rendered framebuffer is completely black`);
    if (colors.size < 4) throw new Error(`${label}: Expected >=4 distinct 2C02 colors, got ${colors.size}`);
    if (colors.size > 25) throw new Error(`${label}: Exceeded NES 2C02 25-color/frame ceiling: got ${colors.size}`);
    return { nonBlack, colorCount: colors.size };
};

const stepFlags = e.zelda_step_frame(h, 0) >>> 0;
if ((stepFlags & 0x01) === 0) throw new Error(`zelda_step_frame failed: flags=0x${stepFlags.toString(16)}`);
checkFb('Title');

// Verify Frame-1 audio PCM is non-silent, finite, and within [-0.95, 0.95]
const drained = e.zelda_drain_audio(h, pcmPtr, 800) >>> 0;
assertEq('Title frame-1 drained', drained, 800);
{
    const pcmView = new Float32Array(e.memory.buffer, pcmPtr, drained);
    let peak = 0;
    for (let i = 0; i < drained; i++) {
        const v = pcmView[i];
        if (!Number.isFinite(v) || v < -0.95 || v > 0.95) {
            throw new Error(`Invalid Frame-1 PCM sample at ${i}: ${v}`);
        }
        const a = Math.abs(v);
        if (a > peak) peak = a;
    }
    if (peak <= 0.02) throw new Error(`Title frame-1 audio too quiet / silent: peak=${peak}`);
}

// M5 2A03 Audio DSP Gate on Title (30 frames): DC mean < 0.02, RMS > 0.02
const titleAudio = measureAudioFrames(h, 30, 'Title');
if (titleAudio.rms <= 0.02) throw new Error(`Title 2A03 RMS too low: ${titleAudio.rms}`);
if (titleAudio.dcMean >= 0.02) throw new Error(`Title 2A03 DC offset too high: ${titleAudio.dcMean}`);

assertEq('zelda_save_export', e.zelda_save_export(h, sramPtr, 2048) >>> 0, 2048);
assertEq('zelda_save_load(valid)', e.zelda_save_load(h, sramPtr, 2048) >>> 0, 1);

// Verify corrupt SRAM is rejected atomically
const sramView = new Uint8Array(e.memory.buffer, sramPtr, 2048);
sramView[100] ^= 0x01;
assertEq('zelda_save_load(corrupt)', e.zelda_save_load(h, sramPtr, 2048) >>> 0, 0);

let tel = readTel();
assertEq('telemetry[0] mode=Title(0)', tel[0], 0);
assertEq('telemetry[14] frame_lo=31', tel[14], 31);

assertEq('zelda_is_save_dirty', e.zelda_is_save_dirty(h) >>> 0, 0);
assertEq('zelda_clear_save_dirty', e.zelda_clear_save_dirty(h) >>> 0, 1);

// --- Live M2+M5 WASM Gameplay Smoke: Title -> Register -> H-8 Cave Wooden Sword -> Pause Mute -> Scroll I-8 ---
const BTN_A = 0x01, BTN_SELECT = 0x04, BTN_START = 0x08, BTN_UP = 0x10, BTN_DOWN = 0x20, BTN_LEFT = 0x40, BTN_RIGHT = 0x80, BTN_QUICKSAVE = 0x0100;
press(BTN_START);                       // Title -> FileSelect
press(BTN_DOWN); press(BTN_DOWN); press(BTN_DOWN); // cursor -> REGISTER
press(BTN_A);                           // NameRegister
press(BTN_A);                           // letter 'A'
press(BTN_START);                       // commit slot 0 -> FileSelect
press(BTN_START);                       // load slot 0 -> Overworld H-8 (119)
tel = readTel();
assertEq('live Overworld mode=6', tel[0], 6);
assertEq('live Overworld screen=H-8(119)', tel[1], 119);
checkFb('Overworld H-8');

// M5 Overworld 2A03 Audio DSP Check + Distinctness vs Title + SelectFreeze Pause Silence/Resume!
const owAudio = measureAudioFrames(h, 30, 'Overworld');
if (owAudio.rms <= 0.02) throw new Error(`Overworld 2A03 RMS too low: ${owAudio.rms}`);
if (owAudio.dcMean >= 0.02) throw new Error(`Overworld 2A03 DC offset too high: ${owAudio.dcMean}`);
if (owAudio.digest === titleAudio.digest) throw new Error('Overworld audio digest identical to Title!');

// Pause via SELECT (SelectFreeze) -> verify steady-state silence (RMS < 0.005) -> unpause -> verify BGM resumes!
press(BTN_SELECT);
assertEq('live SelectFreeze mode=12', readTel()[0], 12);
const pauseAudio = measureAudioFrames(h, 24, 'SelectFreeze');
if (pauseAudio.rms >= 0.005) throw new Error(`SelectFreeze BGM did not mute cleanly: rms=${pauseAudio.rms}`);
press(BTN_SELECT);
assertEq('live unpaused Overworld mode=6', readTel()[0], 6);
const resumeAudio = measureAudioFrames(h, 16, 'OverworldResume');
if (resumeAudio.rms <= 0.02) throw new Error(`Overworld BGM did not resume after unpause: rms=${resumeAudio.rms}`);

// Subscreen pause slide check (44f slide -> checkFb strictly <= 25 colors -> close)
press(BTN_START);
hold(0, 46);
assertEq('live SubscreenPause mode=11', readTel()[0], 11);
checkFb('SubscreenPause');
press(BTN_START);
hold(0, 46);
assertEq('live closed SubscreenPause -> Overworld(6)', readTel()[0], 6);

// Walk Left from x=120 to x=64 (aligns with H-8 cave at tx=4, ty=1), then Up into Wooden Sword Cave!
hold(BTN_LEFT, 38);
hold(BTN_UP, 50);
tel = readTel();
assertEq('live entered H-8 Cave mode=8', tel[0], 8);
checkFb('Cave WoodenSword');

// Walk Up inside Cave to collect Wooden Sword, verify live pickup keeps committed SRAM clean until Quick-Save, then reload!
assertEq('clear dirty before WoodenSword', e.zelda_clear_save_dirty(h) >>> 0, 1);
hold(BTN_UP, 40);
tel = readTel();
assertEq('live picked WoodenSword(1)', tel[12] & 0x07, 1);
assertEq('live clean before Quick-Save', e.zelda_is_save_dirty(h) >>> 0, 0);
press(BTN_QUICKSAVE);
assertEq('live dirty after Quick-Save', e.zelda_is_save_dirty(h) >>> 0, 1);
assertEq('live quicksave export', e.zelda_save_export(h, sramPtr, 2048) >>> 0, 2048);

const h2 = e.zelda_init(99);
if (h2 === 0n) throw new Error('zelda_init(99) returned null handle 0n');
assertEq('live autosave load h2', e.zelda_save_load(h2, sramPtr, 2048) >>> 0, 1);
const press2 = (btn) => { e.zelda_step_frame(h2, btn); e.zelda_step_frame(h2, 0); };
press2(BTN_START); // Title -> FileSelect
press2(BTN_START); // FileSelect -> load slot 0
assertEq('zelda_read_telemetry(h2)', e.zelda_read_telemetry(h2, telPtr, 16) >>> 0, 16);
const tel2 = new Uint32Array(e.memory.buffer, telPtr, 16);
assertEq('live autosave h2 mode=6', tel2[0], 6);
assertEq('live autosave h2 screen=H-8(119)', tel2[1], 119);
assertEq('live autosave persisted WoodenSword(1)', tel2[12] & 0x07, 1);
assertEq('zelda_destroy(h2)', e.zelda_destroy(h2) >>> 0, 1);

hold(BTN_DOWN, 60);
tel = readTel();
assertEq('live exited Cave to Overworld(6)', tel[0], 6);
assertEq('live returned to H-8(119)', tel[1], 119);

// Walk Down to y=144 lane, then East until ScrollTransition starts -> prove stationary HUD during scroll!
hold(BTN_DOWN, 35);
const stepWhile = (btn, cond, maxF, label) => {
    for (let i = 0; i < maxF; i++) {
        tel = readTel();
        if (!cond(tel)) return tel;
        e.zelda_step_frame(h, btn);
    }
    tel = readTel();
    if (cond(tel)) {
        throw new Error(`${label} timed out after ${maxF}f (mode=${tel[0]}, scr=${tel[1]}, dg=${tel[2] & 0xFF}, x=${tel[3]}, y=${tel[4]})`);
    }
    return tel;
};
const settleScroll = () => stepWhile(0, (t) => t[0] === 10, 80, 'settleScroll');

stepWhile(BTN_RIGHT, (t) => t[0] === 6 && t[1] === 119, 180, 'start East scroll H-8 -> I-8');
assertEq('live entered ScrollTransition(10)', readTel()[0], 10);
hold(0, 10);
checkFb('ScrollTransition f=10');
const hudHash1 = sha256Hex(new Uint8Array(e.memory.buffer, fbPtr, 64 * 256 * 4));
const pfHash1 = sha256Hex(new Uint8Array(e.memory.buffer, fbPtr + 64 * 256 * 4, 176 * 256 * 4));
hold(0, 22);
checkFb('ScrollTransition f=32');
const hudHash2 = sha256Hex(new Uint8Array(e.memory.buffer, fbPtr, 64 * 256 * 4));
const pfHash2 = sha256Hex(new Uint8Array(e.memory.buffer, fbPtr + 64 * 256 * 4, 176 * 256 * 4));
assertEq('M5 stationary HUD hash during scroll', hudHash2, hudHash1);
if (pfHash2 === pfHash1) throw new Error('M5 playfield did not pan during ScrollTransition!');
settleScroll();

tel = readTel();
assertEq('live scrolled East to I-8(120)', tel[1], 120);
if (((tel[13] >>> 8) & 0xFF) < 2) {
    throw new Error(`Expected >=2 live M4 Overworld enemies on I-8, got ${(tel[13] >>> 8) & 0xFF}`);
}
// Live M4+M5 Overworld combat smoke: fire Full-HP Wooden Sword Beam on I-8 + verify immediate SFX transient!
drainAllPcm(h);
e.zelda_step_frame(h, BTN_A);
tel = readTel();
if (((tel[13] >>> 16) & 0xFF) < 1) {
    throw new Error(`Expected >=1 active M4 SwordBeam projectile on I-8, got ${(tel[13] >>> 16) & 0xFF}`);
}
{
    const got = e.zelda_drain_audio(h, pcmPtr, 800) >>> 0;
    assertEq('Sword swing SFX frame drained', got, 800);
    const v = new Float32Array(e.memory.buffer, pcmPtr, 800);
    let pk = 0;
    for (let i = 0; i < 800; i++) {
        if (!Number.isFinite(v[i]) || v[i] < -0.95 || v[i] > 0.95) throw new Error(`Bad SFX PCM: ${v[i]}`);
        const a = Math.abs(v[i]);
        if (a > pk) pk = a;
    }
    if (pk <= 0.05) throw new Error(`Sword swing SFX transient too weak: peak=${pk}`);
}
hold(0, 20);
checkFb('Overworld I-8 M4 Combat');

// --- Live M3 WASM Gameplay Smoke: I-8 -> H-4 -> Q1 L1 Eagle -> r58 Key -> Unlock r59->r51 -> Exit H-4 ---
stepWhile(BTN_RIGHT, (t) => t[3] < 112, 120, 'align x=112 on I-8');
for (const wantScr of [104, 88, 72, 56]) {
    stepWhile(BTN_UP, (t) => t[0] === 6 && t[1] !== wantScr, 160, `walk north to ${wantScr}`);
    settleScroll();
    tel = readTel();
    assertEq(`live reached Overworld screen ${wantScr}`, tel[1], wantScr);
}
stepWhile(BTN_UP, (t) => t[4] > 144, 120, 'align y=144 on I-4');
stepWhile(BTN_DOWN, (t) => t[4] < 144, 120, 'align y=144 down on I-4');
stepWhile(BTN_LEFT, (t) => t[0] === 6 && t[1] === 56, 180, 'cross bridge I-4 -> H-4');
settleScroll();
tel = readTel();
assertEq('live arrived H-4(55) L1 island', tel[1], 55);
checkFb('Overworld H-4');

stepWhile(BTN_LEFT, (t) => t[3] > 112, 180, 'align x=112 on H-4');
stepWhile(BTN_UP, (t) => t[0] === 6, 120, 'enter L1 entrance on H-4');
hold(0, 26); // settle 14f curtain + 8f step-in
tel = readTel();
assertEq('live entered Dungeon mode=7', tel[0], 7);
assertEq('live Dungeon L1 id=1', tel[2] & 0xFF, 1);
assertEq('live Dungeon L1 entry room=59', tel[1], 59);
checkFb('Dungeon Q1 L1 r59');

// Verify Dungeon Underworld 2A03 track is distinct from Overworld & Title!
const dgAudio = measureAudioFrames(h, 30, 'DungeonL1');
if (dgAudio.rms <= 0.02) throw new Error(`Dungeon L1 2A03 RMS too low: ${dgAudio.rms}`);
if (dgAudio.dcMean >= 0.02) throw new Error(`Dungeon L1 2A03 DC offset too high: ${dgAudio.dcMean}`);
if (dgAudio.digest === owAudio.digest) throw new Error('Dungeon L1 audio digest identical to Overworld!');

// Walk Up to y=144 (ty=5) and West through Open door into r58 (KeyFloor), collect Small Key!
stepWhile(BTN_UP, (t) => t[4] > 144, 60, 'align y=144 in r59');
stepWhile(BTN_LEFT, (t) => t[0] === 7 && t[1] === 59, 120, 'walk West r59 -> r58');
settleScroll();
hold(0, 24);
tel = readTel();
assertEq('live entered Q1 L1 r58', tel[1], 58);
if (((tel[13] >>> 8) & 0xFF) < 1) {
    throw new Error(`Expected >=1 live M4 Dungeon enemies in Q1 L1 r58, got ${(tel[13] >>> 8) & 0xFF}`);
}
stepWhile(BTN_LEFT, (t) => (t[9] & 0xFF) === 0, 120, 'collect KeyFloor in r58');
tel = readTel();
assertEq('live collected Key in r58', tel[9] & 0xFF, 1);

// Return East to r59, align x=120, walk through open North door r59 -> r51, unlock r51 -> r43!
stepWhile(BTN_RIGHT, (t) => t[0] === 7 && t[1] === 58, 160, 'return East r58 -> r59');
settleScroll();
hold(0, 24);
assertEq('live returned to r59', readTel()[1], 59);
stepWhile(BTN_RIGHT, (t) => t[3] < 120, 120, 'align x=120 in r59');
stepWhile(BTN_UP, (t) => t[0] === 7 && t[1] === 59, 120, 'walk open North r59 -> r51');
settleScroll();
hold(0, 24);
assertEq('live entered open Q1 L1 r51', readTel()[1], 51);
assertEq('clear dirty before unlock', e.zelda_clear_save_dirty(h) >>> 0, 1);
stepWhile(BTN_UP, (t) => t[0] === 7 && t[1] === 51, 120, 'unlock & scroll North r51 -> r43');
settleScroll();
hold(0, 24);
tel = readTel();
assertEq('live unlocked & entered Q1 L1 r43', tel[1], 43);
assertEq('live key consumed (1->0)', tel[9] & 0xFF, 0);
assertEq('live clean before L1 Quick-Save', e.zelda_is_save_dirty(h) >>> 0, 0);
press(BTN_QUICKSAVE);
assertEq('live dirty after L1 Quick-Save', e.zelda_is_save_dirty(h) >>> 0, 1);
checkFb('Dungeon Q1 L1 r43');

// Verify atomic SRAM persistence of L1 Locked door across fresh WASM handle h3 (0 keys!)
assertEq('live M3 sram export', e.zelda_save_export(h, sramPtr, 2048) >>> 0, 2048);
const h3 = e.zelda_init(123);
if (h3 === 0n) throw new Error('zelda_init(123) returned null handle 0n');
assertEq('live M3 sram load h3', e.zelda_save_load(h3, sramPtr, 2048) >>> 0, 1);
const readTel3 = () => {
    assertEq('zelda_read_telemetry(h3)', e.zelda_read_telemetry(h3, telPtr, 16) >>> 0, 16);
    return new Uint32Array(e.memory.buffer, telPtr, 16);
};
const press3 = (btn) => { e.zelda_step_frame(h3, btn); e.zelda_step_frame(h3, 0); };
const hold3 = (btn, n) => { for (let i = 0; i < n; i++) e.zelda_step_frame(h3, btn); };
const stepWhile3 = (btn, cond, maxF, label) => {
    let t3 = readTel3();
    for (let i = 0; i < maxF; i++) {
        t3 = readTel3();
        if (!cond(t3)) return t3;
        e.zelda_step_frame(h3, btn);
    }
    t3 = readTel3();
    if (cond(t3)) {
        throw new Error(`h3 ${label} timed out after ${maxF}f (mode=${t3[0]}, scr=${t3[1]}, dg=${t3[2] & 0xFF}, x=${t3[3]}, y=${t3[4]})`);
    }
    return t3;
};
const settleScroll3 = () => stepWhile3(0, (t) => t[0] === 10, 80, 'settleScroll3');
press3(BTN_START);
press3(BTN_START);
let tel3 = readTel3();
assertEq('h3 loaded Overworld mode=6', tel3[0], 6);
assertEq('h3 loaded screen=H-8(119)', tel3[1], 119);
assertEq('h3 loaded keys=0', tel3[9] & 0xFF, 0);
stepWhile3(BTN_RIGHT, (t) => t[0] === 6 && t[1] === 119, 160, 'walk H-8 -> I-8');
settleScroll3();
stepWhile3(BTN_RIGHT, (t) => t[3] < 112, 120, 'align x=112 on I-8');
for (const wantScr of [104, 88, 72, 56]) {
    stepWhile3(BTN_UP, (t) => t[0] === 6 && t[1] !== wantScr, 160, `walk north to ${wantScr}`);
    settleScroll3();
}
stepWhile3(BTN_UP, (t) => t[4] > 144, 120, 'align y=144 on I-4');
stepWhile3(BTN_DOWN, (t) => t[4] < 144, 120, 'align y=144 down on I-4');
stepWhile3(BTN_LEFT, (t) => t[0] === 6 && t[1] === 56, 180, 'cross bridge I-4 -> H-4');
settleScroll3();
stepWhile3(BTN_LEFT, (t) => t[3] > 112, 180, 'align x=112 on H-4');
stepWhile3(BTN_UP, (t) => t[0] === 6, 120, 'enter L1 entrance on H-4');
hold3(0, 26);
tel3 = readTel3();
assertEq('h3 entered Q1 L1 r59', tel3[1], 59);
assertEq('h3 entered with 0 keys', tel3[9] & 0xFF, 0);
stepWhile3(BTN_UP, (t) => t[0] === 7 && t[1] === 59, 140, 'walk North r59 -> r51');
settleScroll3();
hold3(0, 24);
stepWhile3(BTN_UP, (t) => t[0] === 7 && t[1] === 51, 140, 'walk North r51 -> r43 with 0 keys');
settleScroll3();
hold3(0, 24);
tel3 = readTel3();
assertEq('h3 passed persisted unlocked door into r43', tel3[1], 43);
assertEq('h3 still has 0 keys', tel3[9] & 0xFF, 0);
assertEq('zelda_destroy(h3)', e.zelda_destroy(h3) >>> 0, 1);

// Walk South from r43 -> r51 -> r59 -> South Overworld exit back onto H-4 (55)!
stepWhile(BTN_DOWN, (t) => t[0] === 7 && t[1] === 43, 120, 'walk South r43 -> r51');
settleScroll();
hold(0, 24);
stepWhile(BTN_DOWN, (t) => t[0] === 7 && t[1] === 51, 120, 'walk South r51 -> r59');
settleScroll();
hold(0, 24);
assertEq('live back in r59 before exit', readTel()[1], 59);
stepWhile(BTN_DOWN, (t) => t[0] === 7, 120, 'exit L1 South to H-4');
tel = readTel();
assertEq('live exited L1 to Overworld(6)', tel[0], 6);
assertEq('live exited L1 to H-4(55)', tel[1], 55);
assertEq('live exited L1 dungeon_id=0', tel[2] & 0xFF, 0);

// --- M5 2-Instance Bit-Exact Determinism Gate (RGBA SHA-256 + PCM Float32 SHA-256) ---
const runDetRun = (seed) => {
    const hd = e.zelda_init(seed);
    if (hd === 0n) throw new Error('det handle init failed');
    const pcmHash = crypto.createHash('sha256');
    for (let f = 0; f < 30; f++) {
        const btn = f === 10 ? BTN_START : 0;
        e.zelda_step_frame(hd, btn);
        const n = e.zelda_drain_audio(hd, pcmPtr, 800) >>> 0;
        assertEq('det audio drained', n, 800);
        pcmHash.update(new Uint8Array(e.memory.buffer, pcmPtr, 800 * 4));
    }
    assertEq('det render_rgba', e.zelda_render_rgba(hd, fbPtr, 245760) >>> 0, 245760);
    const rgbaDigest = sha256Hex(new Uint8Array(e.memory.buffer, fbPtr, 245760));
    assertEq('det destroy', e.zelda_destroy(hd) >>> 0, 1);
    return { rgbaDigest, pcmDigest: pcmHash.digest('hex') };
};
const detA = runDetRun(777);
const detB = runDetRun(777);
assertEq('M5 2-instance RGBA SHA-256 determinism', detA.rgbaDigest, detB.rgbaDigest);
assertEq('M5 2-instance PCM SHA-256 determinism', detA.pcmDigest, detB.pcmDigest);

assertEq('zelda_reset(soft)', e.zelda_reset(h, 42, 0) >>> 0, 1);
assertEq('zelda_destroy', e.zelda_destroy(h) >>> 0, 1);
assertEq('zelda_destroy(double)', e.zelda_destroy(h) >>> 0, 0);

// Invalid and destroyed handle guard checks (must return 0 without trapping)
for (const badH of [0n, h]) {
    assertEq('invalid reset', e.zelda_reset(badH, 1, 0) >>> 0, 0);
    assertEq('invalid step_frame', e.zelda_step_frame(badH, 0) >>> 0, 0);
    assertEq('invalid render_rgba', e.zelda_render_rgba(badH, fbPtr, 245760) >>> 0, 0);
    assertEq('invalid drain_audio', e.zelda_drain_audio(badH, pcmPtr, 800) >>> 0, 0);
    assertEq('invalid save_export', e.zelda_save_export(badH, sramPtr, 2048) >>> 0, 0);
    assertEq('invalid save_load', e.zelda_save_load(badH, sramPtr, 2048) >>> 0, 0);
    assertEq('invalid is_save_dirty', e.zelda_is_save_dirty(badH) >>> 0, 0);
    assertEq('invalid clear_save_dirty', e.zelda_clear_save_dirty(badH) >>> 0, 0);
    assertEq('invalid read_telemetry', e.zelda_read_telemetry(badH, telPtr, 16) >>> 0, 0);
}

e.blood_free(telPtr, 16 * 4);
e.blood_free(sramPtr, 2048);
e.blood_free(pcmPtr, 3200 * 4);
e.blood_free(fbPtr, 245760);

console.log(`OK: ${wasmPath} (${bytes.length} bytes, 0 imports, ${exportedNames.size} exports, M1+M2+M3+M4+M5 live smoke passed | Title RMS=${titleAudio.rms.toFixed(4)} DC=${titleAudio.dcMean.toFixed(5)} | OW RMS=${owAudio.rms.toFixed(4)} | Pause RMS=${pauseAudio.rms.toFixed(5)} | Det RGBA=${detA.rgbaDigest.slice(0,12)} PCM=${detA.pcmDigest.slice(0,12)})`);
EOF

# 4. Atomic publish ONLY after build + wasm-validate + Node M1-M5 smoke all pass
chmod 0644 "$TMP_WASM"
mv -f "$TMP_WASM" web/zelda.wasm
echo "OK: atomically published web/zelda.wasm ($(wc -c < web/zelda.wasm) bytes, sha256=$(sha256sum web/zelda.wasm | awk '{print $1}'))"
