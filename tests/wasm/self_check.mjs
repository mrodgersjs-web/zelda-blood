#!/usr/bin/env node
// Layer 2 Isolated Self-Check & 14-Mutation Verification Suite.
// ONLY this file imports tests/wasm/lib/self_check_wasm.mjs.
// Supports:
//   node tests/wasm/self_check.mjs                            -> Full 4-part self-check (14 WASM + 14 ledger checks)
//   node tests/wasm/self_check.mjs --emit-clean-wasm <path>   -> Emit clean synthetic Contract #1 WASM binary
//   node tests/wasm/self_check.mjs --emit-mutant <name> <out> -> Emit specific fault-injected mutant WASM binary

import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  ABI_VERSION,
  AUDIO_SAMPLE_RATE,
  AUDIO_SAMPLES_PER_FRAME,
  BTN,
  FB_LEN,
  MODE,
  ROOT_KEEP_ALIVE_FLAG,
  SRAM_LEN,
} from './lib/constants.mjs';
import { BloodWasmTrapError, ZeldaWasmModule } from './lib/wasm_host.mjs';
import {
  assert,
  assert2C02PaletteBudget,
  assertAudioBounded,
  assertDeterministicReplay,
  assertEqual,
  assertHudPlayfieldSplit,
  assertNonSilentAudio,
  assertTelemetryInvariants,
  assertValidFramebufferFormat,
  assertValidSram,
  corruptSramBadMagic,
  corruptSramBadVersion,
  corruptSramFlipCrcBit,
  corruptSramFlipPayloadBit,
  hashHud,
  hashPlayfield,
  ieeeCrc32,
} from './lib/oracles.mjs';
import { RED_MAGIC, hashCovers, validateLedger } from './lib/ledger.mjs';
import { minPhaseAlignedAudioRmsDiff } from './lib/navigator.mjs';
import { SYNTHETIC_MUTATION_NAMES, buildSyntheticZeldaWasm } from './lib/self_check_wasm.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

function runStaticImportIsolationAudit() {
  const dirsToScan = [
    path.join(__dirname, 'run_wasm_tests.mjs'),
    path.join(__dirname, 'lib'),
    path.join(__dirname, 'suites'),
    path.resolve(__dirname, '..', 'e2e'),
    path.resolve(__dirname, '..', 'run_e2e.sh'),
  ];
  const violations = [];

  function scanFile(filePath) {
    if (!fs.existsSync(filePath)) return;
    const base = path.basename(filePath);
    if (base === 'self_check_wasm.mjs' || base === 'self_check.mjs') return;
    if (base === 'validate_registry.py') return; // Enforces isolation itself
    const content = fs.readFileSync(filePath, 'utf8');
    if (content.includes('self_check_wasm')) {
      violations.push(path.relative(path.resolve(__dirname, '..'), filePath));
    }
  }

  function walkDir(target) {
    if (!fs.existsSync(target)) return;
    const st = fs.statSync(target);
    if (st.isFile()) {
      scanFile(target);
    } else if (st.isDirectory()) {
      for (const entry of fs.readdirSync(target)) {
        const full = path.join(target, entry);
        const est = fs.statSync(full);
        if (est.isDirectory()) {
          if (entry !== '__pycache__') walkDir(full);
        } else if (entry.endsWith('.mjs') || entry.endsWith('.js') || entry.endsWith('.py') || entry.endsWith('.sh')) {
          scanFile(full);
        }
      }
    }
  }

  for (const target of dirsToScan) {
    walkDir(target);
  }

  assert(
    violations.length === 0,
    `Import-isolation violation: files outside tests/wasm/self_check*.mjs reference self_check_wasm: [${violations.join(', ')}]`
  );
}

function runCleanSyntheticPassChecks() {
  // 1. IEEE 802.3 CRC32 canonical test vector.
  const vec = new TextEncoder().encode('123456789');
  assertEqual(ieeeCrc32(vec), 0xcbf43926, 'IEEE CRC32("123456789")');

  // 2. Compile & validate clean synthetic WASM (0 imports, 22 exports).
  const bytes = buildSyntheticZeldaWasm({});
  const mod = ZeldaWasmModule.fromBytes(bytes, { sourcePath: '<synthetic-clean>' });
  assertEqual(mod.imports.length, 0, 'clean.imports.length');

  const host = mod.instantiate();
  try {
    assert(host.ctorsCalled, 'Expected __wasm_call_ctors to be invoked');
    assertEqual(host.abiVersion(), ABI_VERSION, 'abiVersion');
    assertEqual(host.framebufferLen(), FB_LEN, 'framebufferLen');
    assertEqual(host.audioSampleRate(), AUDIO_SAMPLE_RATE, 'audioSampleRate');
    assertEqual(host.audioSamplesPerFrame(), AUDIO_SAMPLES_PER_FRAME, 'audioSamplesPerFrame');
    assertEqual(host.saveMaxLen(), SRAM_LEN, 'saveMaxLen');
    assertEqual(host.rootAnchor(ROOT_KEEP_ALIVE_FLAG), 1, 'rootAnchor');

    const h = host.init(42);
    assert(h !== 0n, 'init returned 0n');
    const memBefore = host.memoryBytes();

    // Negative handle checks on clean module.
    assertEqual(host.raw.stepFrame(0n, 0), 0, 'stepFrame(0n)');
    assertEqual(host.raw.destroy(0n), 0, 'destroy(0n)');

    // Transition Title -> Overworld via START.
    const st1 = host.stepFrame(h, BTN.START);
    assert(st1.ok && st1.audioReady && st1.saveDirty, 'START step flags');
    assertEqual(host.isSaveDirty(h), 1, 'isSaveDirty');
    assertEqual(host.clearSaveDirty(h), 1, 'clearSaveDirty');
    assertEqual(host.isSaveDirty(h), 0, 'isSaveDirty after clear');

    // Audio verification (AC-RMS & exact 800 sample accounting).
    const audio1 = host.drainAudio(h);
    assertEqual(audio1.written, AUDIO_SAMPLES_PER_FRAME, 'audio1.written');
    assertNonSilentAudio(audio1.samples, { label: 'clean-audio' });
    assertEqual(host.drainAudio(h).written, 0, 'audio second drain empty');

    // Framebuffer, HUD vs playfield split, 2C02 palette & movement check.
    const fbA = host.renderRgba(h);
    assertEqual(fbA.written, FB_LEN, 'fbA.written');
    assert2C02PaletteBudget(fbA.pixels, { label: 'clean-fbA' });
    assertHudPlayfieldSplit(fbA.pixels, 'clean-hud-split');

    const telBefore = host.readTelemetry(h).decoded;
    assertEqual(telBefore.mode, MODE.OVERWORLD, 'mode=OVERWORLD');
    assertTelemetryInvariants(telBefore, 'clean-telBefore');

    // Move RIGHT 4 frames -> HUD unchanged, playfield changes.
    for (let i = 0; i < 4; i++) {
      host.stepFrame(h, BTN.RIGHT);
      host.drainAudio(h);
    }
    const telAfter = host.readTelemetry(h).decoded;
    assertEqual(telAfter.linkX, telBefore.linkX + 4, 'linkX moved +4');
    const fbB = host.renderRgba(h);
    assertEqual(hashHud(fbA.pixels), hashHud(fbB.pixels), 'HUD invariant on movement');
    assert(hashPlayfield(fbA.pixels) !== hashPlayfield(fbB.pixels), 'Playfield changed on movement');

    // Strict 4-way cardinal exclusivity check on UP|RIGHT diagonal input.
    const preDiag = host.readTelemetry(h).decoded;
    host.stepFrame(h, BTN.UP | BTN.RIGHT);
    host.drainAudio(h);
    const postDiag = host.readTelemetry(h).decoded;
    const ddx = postDiag.linkX - preDiag.linkX;
    const ddy = postDiag.linkY - preDiag.linkY;
    assert(ddx === 0 || ddy === 0, `Clean binary violated 4-way exclusivity: dx=${ddx}, dy=${ddy}`);

    // SOCD check: LEFT|RIGHT and UP|DOWN produce zero displacement.
    const xPreSocd = postDiag.linkX;
    const yPreSocd = postDiag.linkY;
    for (let i = 0; i < 10; i++) host.stepFrame(h, BTN.SOCD_H | BTN.SOCD_V);
    const telPostSocd = host.readTelemetry(h).decoded;
    assertEqual(telPostSocd.linkX, xPreSocd, 'SOCD_H dx=0');
    assertEqual(telPostSocd.linkY, yPreSocd, 'SOCD_V dy=0');

    // SRAM valid export/load + bad-CRC/magic/version rejection.
    const exported = host.saveExport(h);
    assertEqual(exported.written, SRAM_LEN, 'saveExport.written');
    assertValidSram(exported.bytes, 'clean-sram');
    assertEqual(host.saveLoad(h, exported.bytes), 1, 'saveLoad valid');
    assertEqual(host.saveLoad(h, corruptSramFlipPayloadBit(exported.bytes, 16, 0)), 0, 'reject payload flip');
    assertEqual(host.saveLoad(h, corruptSramFlipCrcBit(exported.bytes, 0, 0)), 0, 'reject crc flip');
    assertEqual(host.saveLoad(h, corruptSramBadMagic(exported.bytes)), 0, 'reject bad magic');
    assertEqual(host.saveLoad(h, corruptSramBadVersion(exported.bytes, 2)), 0, 'reject bad version');

    // Memory stability check.
    assertEqual(host.memoryBytes(), memBefore, 'no unexpected memory growth');

    // Destroy & true ABA generational handle reuse check!
    assertEqual(host.destroy(h), 1, 'destroy(h)');
    assertEqual(host.destroy(h), 0, 'double destroy(h) rejected');
    assertEqual(host.raw.stepFrame(h, 0), 0, 'stepFrame(destroyed) rejected');
    const h2 = host.init(42);
    assert(h2 !== 0n && h2 !== h, `ABA check failed: expected h2 !== h (${h2} vs ${h})`);
    assertEqual(host.raw.stepFrame(h, 0), 0, 'stale h still rejected after slot reuse');
    assert(host.stepFrame(h2, 0).ok, 'fresh ABA handle h2 steps cleanly');
  } finally {
    host.close();
  }

  // 3. 3-Phase (same-instance dual-handle + sequential reuse + cross-instance) determinism check.
  assertDeterministicReplay(mod, 99, [BTN.START, BTN.RIGHT, BTN.RIGHT, BTN.DOWN, BTN.NONE]);

  // 4. Blood v0.0.25 16-byte trap decoding check on dedicated disposable instance.
  const trapHost = mod.instantiate();
  try {
    const th = trapHost.init(7);
    let caught = null;
    try {
      trapHost.raw.readTelemetry(th, 0, 16);
    } catch (err) {
      caught = err;
    }
    assert(caught instanceof BloodWasmTrapError, `Expected BloodWasmTrapError, got ${caught}`);
    assertEqual(caught.trap.kind, 7, 'trap.kind');
    assertEqual(caught.trap.exprId, 42, 'trap.exprId');
    assertEqual(caught.trap.fnName, 'zelda_trap', 'trap.fnName');
  } finally {
    trapHost.close();
  }

  // 5. Phase-aligned audio RMS oracle self-check (defeats false-positive phase shift while catching real beep/roar).
  const ref = new Float32Array(120 * AUDIO_SAMPLES_PER_FRAME);
  for (let i = 0; i < ref.length; i++) {
    ref[i] = 0.25 * Math.sin((2 * Math.PI * 220 * i) / AUDIO_SAMPLE_RATE);
  }
  const shiftedSame = ref.slice(37 * AUDIO_SAMPLES_PER_FRAME, 97 * AUDIO_SAMPLES_PER_FRAME);
  const sameRes = minPhaseAlignedAudioRmsDiff(shiftedSame, ref);
  assert(sameRes.minRmsDiff < 1e-6 && sameRes.bestLag === 37, `Phase-shifted same BGM should align cleanly (${sameRes.minRmsDiff})`);

  const withBeep = new Float32Array(shiftedSame.length);
  for (let i = 0; i < withBeep.length; i++) {
    withBeep[i] = shiftedSame[i] + 0.15 * Math.sin((2 * Math.PI * 880 * i) / AUDIO_SAMPLE_RATE);
  }
  const diffRes = minPhaseAlignedAudioRmsDiff(withBeep, ref);
  assert(diffRes.minRmsDiff > 0.05, `Added beep/roar tone must exceed threshold (${diffRes.minRmsDiff})`);
}

function assertMutationFails(name, fn) {
  let threw = false;
  let msg = '';
  try {
    fn();
  } catch (err) {
    threw = true;
    msg = err?.message ?? String(err);
  }
  assert(threw, `[MUTATION-ESCAPED] Mutation "${name}" was NOT caught by harness/oracles!`);
  process.stdout.write(`  [MUT-CAUGHT] ${name} -> ${msg.slice(0, 120)}\n`);
}

function runAll14MutationChecks() {
  // 1. injectHostImport
  assertMutationFails('injectHostImport', () => {
    ZeldaWasmModule.fromBytes(buildSyntheticZeldaWasm({ injectHostImport: true }));
  });

  // 2. skipExport
  assertMutationFails('skipExport', () => {
    ZeldaWasmModule.fromBytes(buildSyntheticZeldaWasm({ skipExport: 'zelda_read_telemetry' }));
  });

  // 3. corruptAlpha
  assertMutationFails('corruptAlpha', () => {
    const mod = ZeldaWasmModule.fromBytes(buildSyntheticZeldaWasm({ corruptAlpha: true }));
    const host = mod.instantiate();
    try {
      const h = host.init(1);
      host.stepFrame(h, BTN.START);
      assertValidFramebufferFormat(host.renderRgba(h).pixels, 'mut-alpha');
    } finally {
      host.close();
    }
  });

  // 4. tooManyColors
  assertMutationFails('tooManyColors', () => {
    const mod = ZeldaWasmModule.fromBytes(buildSyntheticZeldaWasm({ tooManyColors: true }));
    const host = mod.instantiate();
    try {
      const h = host.init(1);
      host.stepFrame(h, BTN.START);
      assert2C02PaletteBudget(host.renderRgba(h).pixels, { label: 'mut-colors' });
    } finally {
      host.close();
    }
  });

  // 5. nanAudio
  assertMutationFails('nanAudio', () => {
    const mod = ZeldaWasmModule.fromBytes(buildSyntheticZeldaWasm({ nanAudio: true }));
    const host = mod.instantiate();
    try {
      const h = host.init(1);
      host.stepFrame(h, BTN.START);
      assertAudioBounded(host.drainAudio(h).samples, 'mut-nan');
    } finally {
      host.close();
    }
  });

  // 6. silentAudio
  assertMutationFails('silentAudio', () => {
    const mod = ZeldaWasmModule.fromBytes(buildSyntheticZeldaWasm({ silentAudio: true }));
    const host = mod.instantiate();
    try {
      const h = host.init(1);
      host.stepFrame(h, BTN.START);
      assertNonSilentAudio(host.drainAudio(h).samples, { label: 'mut-silent' });
    } finally {
      host.close();
    }
  });

  // 7. dcLockedAudio
  assertMutationFails('dcLockedAudio', () => {
    const mod = ZeldaWasmModule.fromBytes(buildSyntheticZeldaWasm({ dcLockedAudio: true }));
    const host = mod.instantiate();
    try {
      const h = host.init(1);
      host.stepFrame(h, BTN.START);
      assertNonSilentAudio(host.drainAudio(h).samples, { label: 'mut-dc' });
    } finally {
      host.close();
    }
  });

  // 8. acceptBadCrc
  assertMutationFails('acceptBadCrc', () => {
    const mod = ZeldaWasmModule.fromBytes(buildSyntheticZeldaWasm({ acceptBadCrc: true }));
    const host = mod.instantiate();
    try {
      const h = host.init(1);
      const bad = corruptSramFlipPayloadBit(host.saveExport(h).bytes, 32, 3);
      assertEqual(host.saveLoad(h, bad), 0, 'bad-crc-rejected');
    } finally {
      host.close();
    }
  });

  // 9. leakMemory
  assertMutationFails('leakMemory', () => {
    const mod = ZeldaWasmModule.fromBytes(buildSyntheticZeldaWasm({ leakMemory: true }));
    const host = mod.instantiate();
    try {
      const h = host.init(1);
      const bytesBefore = host.memoryBytes();
      for (let i = 0; i < 8; i++) host.stepFrame(h, BTN.NONE);
      assertEqual(host.readTelemetry(h).written, 16, 'telemetry survived memory.grow');
      assert(host.memoryGrowCount >= 8, 'memoryGrowCount tracked');
      assert(
        host.memoryBytes() <= bytesBefore + 65536,
        `Detected unbounded WASM memory leak: ${bytesBefore} -> ${host.memoryBytes()} bytes`
      );
    } finally {
      host.close();
    }
  });

  // 10. brokenSocd
  assertMutationFails('brokenSocd', () => {
    const mod = ZeldaWasmModule.fromBytes(buildSyntheticZeldaWasm({ brokenSocd: true }));
    const host = mod.instantiate();
    try {
      const h = host.init(1);
      host.stepFrame(h, BTN.START);
      const before = host.readTelemetry(h).decoded;
      for (let i = 0; i < 10; i++) host.stepFrame(h, BTN.SOCD_H);
      const after = host.readTelemetry(h).decoded;
      assertEqual(after.linkX, before.linkX, 'SOCD_H zero horizontal movement');
    } finally {
      host.close();
    }
  });

  // 11. badHandleAccept
  assertMutationFails('badHandleAccept', () => {
    const mod = ZeldaWasmModule.fromBytes(buildSyntheticZeldaWasm({ badHandleAccept: true }));
    const host = mod.instantiate();
    try {
      assertEqual(host.raw.stepFrame(0n, 0), 0, 'stepFrame(0n) must return 0');
    } finally {
      host.close();
    }
  });

  // 12. nondetSecondHandle (same-instance 2nd-handle drift!)
  assertMutationFails('nondetSecondHandle', () => {
    const mod = ZeldaWasmModule.fromBytes(buildSyntheticZeldaWasm({ nondetSecondHandle: true }));
    assertDeterministicReplay(mod, 42, [BTN.START, BTN.RIGHT, BTN.RIGHT, BTN.NONE]);
  });

  // 13. flatNoHud (uniform frame with zero HUD split!)
  assertMutationFails('flatNoHud', () => {
    const mod = ZeldaWasmModule.fromBytes(buildSyntheticZeldaWasm({ flatNoHud: true }));
    const host = mod.instantiate();
    try {
      const h = host.init(1);
      host.stepFrame(h, BTN.START);
      assertHudPlayfieldSplit(host.renderRgba(h).pixels, 'mut-flat-no-hud');
    } finally {
      host.close();
    }
  });

  // 14. diagonal8Way (illegal simultaneous X+Y movement in 1 frame!)
  assertMutationFails('diagonal8Way', () => {
    const mod = ZeldaWasmModule.fromBytes(buildSyntheticZeldaWasm({ diagonal8Way: true }));
    const host = mod.instantiate();
    try {
      const h = host.init(1);
      host.stepFrame(h, BTN.START);
      const before = host.readTelemetry(h).decoded;
      host.stepFrame(h, BTN.UP | BTN.RIGHT);
      const after = host.readTelemetry(h).decoded;
      const dx = after.linkX - before.linkX;
      const dy = after.linkY - before.linkY;
      assert(dx === 0 || dy === 0, `Detected illegal 8-way diagonal move: dx=${dx}, dy=${dy}`);
    } finally {
      host.close();
    }
  });
}

function runLedgerSelfCheck() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'zelda-ledger-sc-'));
  try {
    fs.writeFileSync(path.join(tmpDir, 'a.txt'), 'alpha\n');
    fs.mkdirSync(path.join(tmpDir, 'sub', 'nested'), { recursive: true });
    fs.writeFileSync(path.join(tmpDir, 'sub', 'b.txt'), 'beta\n');
    fs.writeFileSync(path.join(tmpDir, 'sub', 'nested', 'c.txt'), 'gamma\n');
    // Ignored dotfiles & SKIP_DIRS
    fs.writeFileSync(path.join(tmpDir, 'sub', '.hidden'), 'ignore\n');
    fs.mkdirSync(path.join(tmpDir, 'sub', 'node_modules'), { recursive: true });
    fs.writeFileSync(path.join(tmpDir, 'sub', 'node_modules', 'x.js'), 'ignore\n');
    fs.mkdirSync(path.join(tmpDir, 'sub', 'dist'), { recursive: true });
    fs.writeFileSync(path.join(tmpDir, 'sub', 'dist', 'y.js'), 'ignore\n');
    fs.mkdirSync(path.join(tmpDir, 'sub', '.git'), { recursive: true });
    fs.writeFileSync(path.join(tmpDir, 'sub', '.git', 'HEAD'), 'ref: refs/heads/main\n');
    fs.mkdirSync(path.join(tmpDir, 'sub', 'vendor'), { recursive: true });
    fs.writeFileSync(path.join(tmpDir, 'sub', 'vendor', 'v.js'), 'ignore\n');

    // Case 1: Recursive directory + dedup + ./ and / stripping hash parity
    const refH = crypto.createHash('sha256');
    for (const rel of ['a.txt', 'sub/b.txt', 'sub/nested/c.txt']) {
      refH.update(`${rel}\0`).update(fs.readFileSync(path.join(tmpDir, rel))).update('\0');
    }
    const expectedHash = refH.digest('hex').slice(0, 16);
    const gotHash = hashCovers(tmpDir, './a.txt,sub/,sub/b.txt');
    assertEqual(gotHash, expectedHash, 'Ledger Case 1 recursive dir hash');

    fs.mkdirSync(path.join(tmpDir, 'verify', 'red'), { recursive: true });
    fs.writeFileSync(path.join(tmpDir, 'verify', 'red', 'p1.txt'), 'FAIL T1-F01-01 — seeded\n');
    fs.writeFileSync(path.join(tmpDir, 'verify', 'red', 'bad_no_fail.txt'), 'PASS ok\n');

    const toolBody = 'FAIL T1-F01-01 — planted\n';
    const toolCmd = 'tests/run_e2e.sh --tier 1';
    const toolDigest = crypto.createHash('sha256').update(toolBody).digest('hex').slice(0, 16);
    const toolRed = [
      RED_MAGIC,
      `# command: ${toolCmd}`,
      '# defect: mutate check',
      '# exit: 1',
      `# digest: ${toolDigest}`,
      toolBody,
    ].join('\n');
    fs.writeFileSync(path.join(tmpDir, 'verify', 'red', 'p_tool.txt'), toolRed);
    fs.writeFileSync(path.join(tmpDir, 'verify', 'red', 'p_tool_bad.txt'), `${toolRed}tampered\n`);

    const header =
      'id\tkind\tproperty\tcovers\tcovers_hash\tcommand\tlevel\tred\tstatus\tchecked_at\tcommit\tran_hash';
    const writeRows = (rows) => {
      fs.writeFileSync(
        path.join(tmpDir, 'verify', 'ledger.tsv'),
        `${[header, ...rows.map((r) => r.join('\t'))].join('\n')}\n`
      );
    };

    const aHash = hashCovers(tmpDir, 'a.txt');

    // Case 2: Valid holds row with file + directory covers
    writeRows([
      ['p1', 'invariant', 'File and folder covers hash cleanly', './a.txt,sub/', expectedHash, toolCmd, 'bounded', 'verify/red/p1.txt', 'holds', '2026-12-28T00:00:00Z', 'no-commit', expectedHash],
    ]);
    assert(validateLedger(tmpDir).ok, `Case 2 valid holds rejected: ${validateLedger(tmpDir).errors.join('; ')}`);

    // Case 3: Valid waived row alongside holds row
    writeRows([
      ['p1', 'invariant', 'File and folder covers hash cleanly', './a.txt,sub/', expectedHash, toolCmd, 'bounded', 'verify/red/p1.txt', 'holds', '2026-12-28T00:00:00Z', 'no-commit', expectedHash],
      ['waived-a-txt', 'waived', 'Static copy with no invariant', 'a.txt', aHash, '', '', '', 'waived', '2026-12-28T00:00:00Z', 'no-commit', ''],
    ]);
    assert(validateLedger(tmpDir).ok, `Case 3 valid waived rejected: ${validateLedger(tmpDir).errors.join('; ')}`);

    // Case 4: Valid tool-made RED_MAGIC red proof
    writeRows([
      ['p-tool', 'invariant', 'Tool red proof validates cleanly', 'a.txt', aHash, toolCmd, 'bounded', 'verify/red/p_tool.txt', 'holds', '2026-12-28T00:00:00Z', 'no-commit', aHash],
    ]);
    assert(validateLedger(tmpDir).ok, `Case 4 tool red proof rejected: ${validateLedger(tmpDir).errors.join('; ')}`);

    // Cases 5..14: Negative rows (ALL MUST FAIL)
    const negatives = [
      ['Case 5 tampered ran_hash', ['p5', 'invariant', 'Tampered ran_hash', 'a.txt', aHash, toolCmd, 'bounded', 'verify/red/p1.txt', 'holds', '2026-12-28T00:00:00Z', 'no-commit', 'deadbeef00000000']],
      ['Case 6 empty covers_hash', ['p6', 'invariant', 'Empty covers_hash', 'a.txt', '', toolCmd, 'bounded', 'verify/red/p1.txt', 'holds', '2026-12-28T00:00:00Z', 'no-commit', aHash]],
      ['Case 7 empty ran_hash', ['p7', 'invariant', 'Empty ran_hash', 'a.txt', aHash, toolCmd, 'bounded', 'verify/red/p1.txt', 'holds', '2026-12-28T00:00:00Z', 'no-commit', '']],
      ['Case 8 red="-"', ['p8', 'invariant', 'Dash red on holds', 'a.txt', aHash, toolCmd, 'bounded', '-', 'holds', '2026-12-28T00:00:00Z', 'no-commit', aHash]],
      ['Case 9 empty red', ['p9', 'invariant', 'Empty red on holds', 'a.txt', aHash, toolCmd, 'bounded', '', 'holds', '2026-12-28T00:00:00Z', 'no-commit', aHash]],
      ['Case 10 missing red file', ['p10', 'invariant', 'Missing red file', 'a.txt', aHash, toolCmd, 'bounded', 'verify/red/missing.txt', 'holds', '2026-12-28T00:00:00Z', 'no-commit', aHash]],
      ['Case 11 red lacks FAIL', ['p11', 'invariant', 'Red lacks FAIL line', 'a.txt', aHash, toolCmd, 'bounded', 'verify/red/bad_no_fail.txt', 'holds', '2026-12-28T00:00:00Z', 'no-commit', aHash]],
      ['Case 12 tampered tool red', ['p12', 'invariant', 'Tampered tool digest', 'a.txt', aHash, toolCmd, 'bounded', 'verify/red/p_tool_bad.txt', 'holds', '2026-12-28T00:00:00Z', 'no-commit', aHash]],
      ['Case 13a missing covers', ['p13a', 'invariant', 'Missing covers file', 'no_such_file.txt', aHash, toolCmd, 'bounded', 'verify/red/p1.txt', 'holds', '2026-12-28T00:00:00Z', 'no-commit', aHash]],
      ['Case 13b path traversal', ['p13b', 'invariant', 'Path traversal covers', '../escape.txt', aHash, toolCmd, 'bounded', 'verify/red/p1.txt', 'holds', '2026-12-28T00:00:00Z', 'no-commit', aHash]],
      ['Case 14 inconsistent waiver', ['p14', 'waived', 'Inconsistent waiver', 'a.txt', aHash, '', '', '', 'holds', '2026-12-28T00:00:00Z', 'no-commit', '']],
    ];
    for (const [label, row] of negatives) {
      writeRows([row]);
      const res = validateLedger(tmpDir);
      assert(!res.ok, `${label}: validator falsely accepted invalid ledger row`);
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

export function runWasmSelfCheck() {
  process.stdout.write('[WASM-SELF-CHECK] 1/4 Static import-isolation audit...\n');
  runStaticImportIsolationAudit();
  process.stdout.write('  PASS static import isolation (0 references to self_check_wasm outside tests/wasm/self_check*.mjs)\n');

  process.stdout.write('[WASM-SELF-CHECK] 2/4 Clean synthetic WASM + ABA + HUD split + 4-way + Blood trap + 3-phase determinism...\n');
  runCleanSyntheticPassChecks();
  process.stdout.write('  PASS clean synthetic WASM end-to-end + ABA + HUD split + IEEE CRC32 + trap decoder\n');

  process.stdout.write('[WASM-SELF-CHECK] 3/4 Running 14 fault-injection mutation checks...\n');
  runAll14MutationChecks();
  process.stdout.write('  PASS all 14/14 WASM mutations caught!\n');

  process.stdout.write('[WASM-SELF-CHECK] 4/4 Read-only 100x ledger validator 14-case parity check...\n');
  runLedgerSelfCheck();
  process.stdout.write('  PASS ledger.tsv validator 14/14 positive & negative parity checks\n');
}

if (path.resolve(process.argv[1] || '') === __filename) {
  try {
    const args = process.argv.slice(2);
    if (args[0] === '--emit-clean-wasm') {
      const outPath = args[1];
      if (!outPath) {
        process.stderr.write('[FAIL-LOUD] Usage: self_check.mjs --emit-clean-wasm <out_path>\n');
        process.exit(2);
      }
      fs.mkdirSync(path.dirname(path.resolve(outPath)), { recursive: true });
      fs.writeFileSync(outPath, buildSyntheticZeldaWasm({}));
      process.exit(0);
    }
    if (args[0] === '--emit-mutant') {
      const mutName = args[1];
      const outPath = args[2];
      if (!mutName || !outPath || !SYNTHETIC_MUTATION_NAMES.includes(mutName)) {
        process.stderr.write(
          `[FAIL-LOUD] Usage: self_check.mjs --emit-mutant <${SYNTHETIC_MUTATION_NAMES.join('|')}> <out_path>\n`
        );
        process.exit(2);
      }
      const opts = mutName === 'skipExport' ? { skipExport: 'zelda_read_telemetry' } : { [mutName]: true };
      fs.mkdirSync(path.dirname(path.resolve(outPath)), { recursive: true });
      fs.writeFileSync(outPath, buildSyntheticZeldaWasm(opts));
      process.exit(0);
    }

    runWasmSelfCheck();
    process.stdout.write('[WASM-SELF-CHECK] ALL CHECKS PASSED\n');
    process.exit(0);
  } catch (err) {
    process.stderr.write(`[WASM-SELF-CHECK] FAILED: ${err?.stack || err}\n`);
    process.exit(1);
  }
}
