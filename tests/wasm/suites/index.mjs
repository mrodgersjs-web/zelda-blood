// Registers all Layer 2 WASM test suites (Areas 1-9 + Tier 3 + Tier 4 = 378 unique tests).

import { TestRegistry } from '../lib/registry.mjs';
import { registerArea01 } from './area01_runtime_abi.mjs';
import { registerArea02 } from './area02_input_movement.mjs';
import { registerArea03 } from './area03_hud_flows.mjs';
import { registerArea04 } from './area04_overworld.mjs';
import { registerArea05 } from './area05_economy_caves.mjs';
import { registerArea06 } from './area06_dungeons.mjs';
import { registerArea07 } from './area07_combat_items.mjs';
import { registerArea08 } from './area08_bestiary_bosses.mjs';
import { registerArea09 } from './area09_ppu_apu.mjs';
import { registerTier3Wasm } from './tier3_combinations.mjs';
import { registerTier4Wasm } from './tier4_scenarios.mjs';

export function buildWasmRegistry() {
  const registry = new TestRegistry();
  registerArea01(registry);
  registerArea02(registry);
  registerArea03(registry);
  registerArea04(registry);
  registerArea05(registry);
  registerArea06(registry);
  registerArea07(registry);
  registerArea08(registry);
  registerArea09(registry);
  registerTier3Wasm(registry);
  registerTier4Wasm(registry);
  return registry;
}
