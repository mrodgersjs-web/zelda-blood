#!/usr/bin/env node
// Layer 2 Real WASM E2E CLI Runner (Node.js v22, zero external dependencies).
// Strictly loads ONLY real web/zelda.wasm — never substitutes any synthetic fixture!
// Fails loudly (exit 2) if CLI args are invalid or web/zelda.wasm is missing/invalid.

import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ArtifactMissingError, ZeldaWasmModule } from './lib/wasm_host.mjs';
import { CheckpointManager, resetOverworldNavCache } from './lib/navigator.mjs';
import { validateLedger } from './lib/ledger.mjs';
import { buildWasmRegistry } from './suites/index.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DEFAULT_PROJECT_ROOT = path.resolve(__dirname, '..', '..');

const VALID_TIERS = new Set(['1', '2', '3', '4', 'all']);
const FEATURE_INT_RE = /^[0-9]+$/;

function failCli(message) {
  process.stderr.write(`[FAIL-LOUD] ${message}\n`);
  process.exit(2);
}

function requireOptValue(argv, index, flag) {
  if (index + 1 >= argv.length) {
    failCli(`Missing value for ${flag}`);
  }
  const value = argv[index + 1];
  if (value === '' || value.startsWith('--')) {
    failCli(`Missing value for ${flag}`);
  }
  return value;
}

function parseArgs(argv) {
  const opts = {
    tier: 'all',
    rawFeature: null,
    feature: null,
    filter: null,
    list: false,
    json: false,
    verifyLedger: false,
    projectRoot: DEFAULT_PROJECT_ROOT,
    wasmPath: null,
    help: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--tier') {
      opts.tier = requireOptValue(argv, i, a);
      i += 1;
    } else if (a === '--feature') {
      opts.rawFeature = requireOptValue(argv, i, a);
      i += 1;
    } else if (a === '--filter') {
      opts.filter = requireOptValue(argv, i, a);
      i += 1;
    } else if (a === '--project-root') {
      opts.projectRoot = path.resolve(requireOptValue(argv, i, a));
      i += 1;
    } else if (a === '--wasm') {
      opts.wasmPath = path.resolve(requireOptValue(argv, i, a));
      i += 1;
    } else if (a === '--list') {
      opts.list = true;
    } else if (a === '--json') {
      opts.json = true;
    } else if (a === '--verify-ledger') {
      opts.verifyLedger = true;
    } else if (a === '--help' || a === '-h') {
      opts.help = true;
    } else {
      failCli(`Unknown argument: ${a}`);
    }
  }

  if (!opts.help) {
    if (!VALID_TIERS.has(String(opts.tier))) {
      failCli(`Invalid --tier value: ${opts.tier} (expected 1|2|3|4|all)`);
    }
    if (opts.rawFeature !== null) {
      if (!FEATURE_INT_RE.test(opts.rawFeature)) {
        failCli(`Invalid --feature value: ${opts.rawFeature} (expected integer 1..37)`);
      }
      const n = Number.parseInt(opts.rawFeature, 10);
      if (!Number.isInteger(n) || n < 1 || n > 37) {
        failCli(`Invalid --feature value: ${opts.rawFeature} (expected integer 1..37)`);
      }
      opts.feature = n;
    }
  }

  if (!opts.wasmPath) {
    opts.wasmPath = path.join(opts.projectRoot, 'web', 'zelda.wasm');
  }
  return opts;
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) {
    process.stdout.write(
      'Usage: node tests/wasm/run_wasm_tests.mjs [--tier 1|2|3|4|all] [--feature 1..37] [--filter pat] [--list] [--json] [--project-root dir] [--wasm path] [--verify-ledger]\n'
    );
    process.exitCode = 0;
    return;
  }

  if (opts.verifyLedger) {
    const res = validateLedger(opts.projectRoot);
    if (opts.json) {
      process.stdout.write(`${JSON.stringify(res, null, 2)}\n`);
    } else if (res.ok) {
      process.stdout.write(`PASS verify-ledger (${res.rows.length} rows valid)\n`);
    } else {
      for (const e of res.errors) process.stderr.write(`FAIL verify-ledger — ${e}\n`);
    }
    process.exitCode = res.ok ? 0 : 1;
    return;
  }

  const registry = buildWasmRegistry();
  const selected = registry.filter({
    tier: opts.tier,
    feature: opts.feature,
    filter: opts.filter,
  });

  if (opts.list) {
    const descriptors = registry.toDescriptors(selected);
    if (opts.json) {
      process.stdout.write(`${JSON.stringify(descriptors, null, 2)}\n`);
    } else {
      for (const d of descriptors) {
        process.stdout.write(`${d.id}\tT${d.tier}\t${d.area}\tF[${d.features.join(',')}]\t${d.title}\n`);
      }
    }
    process.exitCode = 0;
    return;
  }

  if (selected.length === 0) {
    process.stderr.write('[FAIL-LOUD] Zero WASM tests matched filter criteria (refusing silent pass)\n');
    process.exitCode = 2;
    return;
  }

  let wasmModule;
  try {
    wasmModule = ZeldaWasmModule.fromFile(opts.wasmPath);
  } catch (err) {
    if (err instanceof ArtifactMissingError) {
      process.stderr.write(`${err.message}\n`);
      process.exitCode = 2;
      return;
    }
    process.stderr.write(`[FAIL-LOUD] Invalid WASM artifact ${opts.wasmPath}: ${err.message}\n`);
    process.exitCode = 2;
    return;
  }

  const checkpoints = new CheckpointManager(wasmModule);
  const summary = await registry.runAll(selected, {
    wasmModule,
    checkpoints,
    json: opts.json,
    beforeEach: resetOverworldNavCache,
  });

  if (opts.json) {
    process.stdout.write(`${JSON.stringify(summary, null, 2)}\n`);
  } else {
    process.stdout.write(
      `[WASM SUMMARY] executed=${summary.executed} passed=${summary.passed} failed=${summary.failed} skipped=${summary.skipped} durationMs=${summary.durationMs}\n`
    );
  }

  const exitOk = summary.executed > 0 && summary.failed === 0 && summary.skipped === 0;
  process.exitCode = exitOk ? 0 : 1;
}

main().catch((err) => {
  process.stderr.write(`[FAIL-LOUD] Unhandled Layer 2 runner error: ${err?.stack || err}\n`);
  process.exit(2);
});
