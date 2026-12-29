// Canonical Layer 2 Test Registry, Filter, --list --json Emitter, and Execution Reporter.
// Emits `PASS <id> (<ms>ms)` / `FAIL <id> — <reason>` lines matching 100x-engineer-skill red-proof regex.

import { performance } from 'node:perf_hooks';
import { PROP6_SET } from './constants.mjs';

const VALID_PROFILES = new Set(['DIRECT-FAST', 'NAV-MEDIUM', 'DEEP-CAMPAIGN']);

export class TestRegistry {
  constructor() {
    this._tests = [];
    this._ids = new Set();
  }

  define({ id, tier, features, area, properties, profile = 'DIRECT-FAST', title, run }) {
    if (!id || typeof id !== 'string') {
      throw new Error(`Invalid test id: ${String(id)}`);
    }
    if (this._ids.has(id)) {
      throw new Error(`Duplicate test id registered: ${id}`);
    }
    if (![1, 2, 3, 4].includes(tier)) {
      throw new Error(`Test ${id} has invalid tier: ${tier}`);
    }
    if (!Array.isArray(features) || features.length === 0) {
      throw new Error(`Test ${id} must declare non-empty features array`);
    }
    for (const f of features) {
      if (!Number.isInteger(f) || f < 1 || f > 37) {
        throw new Error(`Test ${id} has invalid feature ID: ${f}`);
      }
    }
    if (!area || typeof area !== 'string') {
      throw new Error(`Test ${id} must declare area`);
    }
    if (!Array.isArray(properties) || properties.length === 0) {
      throw new Error(`Test ${id} must declare non-empty 6-property tags`);
    }
    for (const p of properties) {
      if (!PROP6_SET.has(p)) {
        throw new Error(`Test ${id} has invalid 6-property tag: ${p}`);
      }
    }
    if (!VALID_PROFILES.has(profile)) {
      throw new Error(`Test ${id} has invalid profile: ${profile}`);
    }
    if (!title || typeof title !== 'string') {
      throw new Error(`Test ${id} must declare non-empty title`);
    }
    if (typeof run !== 'function') {
      throw new Error(`Test ${id} must provide callable run(ctx) function`);
    }

    this._ids.add(id);
    this._tests.push({
      id,
      layer: 'wasm',
      tier,
      features: [...features],
      area,
      properties: [...properties],
      profile,
      title,
      run,
    });
  }

  filter({ tier = 'all', feature = null, filter = null } = {}) {
    return this._tests.filter((t) => {
      if (tier !== 'all' && tier !== null && t.tier !== Number(tier)) return false;
      if (feature !== null && !t.features.includes(Number(feature))) return false;
      if (filter && !t.id.toLowerCase().includes(String(filter).toLowerCase()) &&
          !t.title.toLowerCase().includes(String(filter).toLowerCase())) {
        return false;
      }
      return true;
    });
  }

  toDescriptors(tests = this._tests) {
    return tests.map((t) => ({
      id: t.id,
      layer: t.layer,
      tier: t.tier,
      features: t.features,
      area: t.area,
      properties: t.properties,
      profile: t.profile,
      title: t.title,
    }));
  }

  async runAll(tests, { wasmModule, checkpoints, json = false, beforeEach = null }) {
    const results = [];
    let passed = 0;
    let failed = 0;
    const suiteStart = performance.now();

    for (const test of tests) {
      if (typeof beforeEach === 'function') beforeEach(test);
      const start = performance.now();
      const host = wasmModule.instantiate();
      try {
        await test.run({ host, wasmModule, checkpoints });
        const durationMs = Math.round((performance.now() - start) * 10) / 10;
        passed += 1;
        results.push({ id: test.id, status: 'PASS', durationMs, tier: test.tier, features: test.features });
        if (!json) {
          process.stdout.write(`PASS ${test.id} (${durationMs}ms)\n`);
        }
      } catch (err) {
        const durationMs = Math.round((performance.now() - start) * 10) / 10;
        const reason = (err && err.message ? err.message : String(err)).replace(/\s+/g, ' ').trim();
        failed += 1;
        results.push({
          id: test.id,
          status: 'FAIL',
          durationMs,
          tier: test.tier,
          features: test.features,
          reason,
        });
        if (!json) {
          process.stdout.write(`FAIL ${test.id} — ${reason}\n`);
        }
      } finally {
        host.close();
      }
    }

    const totalDurationMs = Math.round((performance.now() - suiteStart) * 10) / 10;
    return {
      layer: 'wasm',
      executed: results.length,
      passed,
      failed,
      skipped: 0,
      durationMs: totalDurationMs,
      results,
    };
  }
}
