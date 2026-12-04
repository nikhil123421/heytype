/**
 * Starts the backend (HEXTYPE_INTEGRATION_DB=1, test config overrides) and the frontend, publishes
 * their URLs through E2E_APP_URL / E2E_API_URL, and returns the teardown that stops only what was
 * started and then deletes every `e2e_` player (scripts/e2e/cleanup_players.py, run through the
 * backend venv so the database URL never passes through Node).
 */
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startStack } from '../../scripts/e2e/stack.mjs';

const FRONTEND_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const PYTHON = path.resolve(FRONTEND_DIR, '..', 'backend', '.venv', 'Scripts', 'python.exe');

/** Deletes `e2e_` players; throws unless 0 remain. Output is the count only. */
export function cleanupTestPlayers(): void {
  const env = { ...process.env };
  for (const k of ['DATABASE_URL', 'TOKEN_HASH_KEY', 'HEXTYPE_SKIP_DB', 'CORS_ORIGINS', 'HEXTYPE_ENV_FILE', 'HEXTYPE_INTEGRATION_DB']) {
    delete env[k];
  }
  const r = spawnSync(PYTHON, [path.join(FRONTEND_DIR, 'scripts', 'e2e', 'cleanup_players.py')], {
    cwd: FRONTEND_DIR,
    env,
    encoding: 'utf8',
    timeout: 60_000,
  });
  const out = (r.stdout ?? '').trim().split(/\r?\n/).pop() ?? '';
  if (r.status !== 0) throw new Error(`e2e player cleanup failed (exit ${r.status}): ${out || 'see backend logs'}`);
  console.log(`[e2e] ${out}`);
}

/**
 * Test-only GameConfig overrides (honoured only with HEXTYPE_INTEGRATION_DB=1; the user's
 * app_config rows are never touched). They make a full two-player Match with every Power
 * reachable through real flows: a 90 s Match (min_stream_length 3700 > 30*90+45), cheap Powers
 * and a starting balance that buys one charge of each, and Effects long enough to inspect.
 */
export const E2E_CONFIG_OVERRIDES = {
  match_duration_seconds: 90,
  'reward.starting_balance': 400,
  // Cheap keys, one price per tier (the Armory spec asserts these exact prices).
  'price.PHANTOM_FINGERS': 10,
  'price.SHADOW_FLICKER': 10,
  'price.SUDDEN_SHIFT': 10,
  'price.DOUBLE_TAP_CURSE': 15,
  'price.MIRROR_CURSE': 15,
  'price.BACKSPACE_BAN': 15,
  'price.EXORCISM': 15,
  'price.IRON_WILL': 15,
  'price.BLOOD_TAX': 20,
  'price.ADRENALINE_RUSH': 20,
  // Effects long enough to inspect but short enough to chain several in one 90 s Match.
  // EXORCISM is instant and has no duration key.
  'duration.PHANTOM_FINGERS': 8,
  'duration.SHADOW_FLICKER': 8,
  'duration.SUDDEN_SHIFT': 8,
  'duration.DOUBLE_TAP_CURSE': 8,
  'duration.MIRROR_CURSE': 8,
  'duration.BACKSPACE_BAN': 8,
  'duration.IRON_WILL': 30,
  'duration.BLOOD_TAX': 20,
  'duration.ADRENALINE_RUSH': 8,
  power_cooldown_seconds: 2,
} as const;


export default async function globalSetup(): Promise<() => Promise<void>> {
  if (process.env.E2E_APP_URL && process.env.E2E_API_URL) {
    console.log('[e2e] reusing servers from E2E_APP_URL / E2E_API_URL');
    return async () => cleanupTestPlayers();
  }
  const mode = process.env.E2E_MODE === 'preview' ? 'preview' : 'dev';
  const stack = await startStack({ mode, configOverrides: { ...E2E_CONFIG_OVERRIDES } });
  process.env.E2E_APP_URL = stack.appUrl;
  process.env.E2E_API_URL = stack.apiUrl;
  console.log(`[e2e] backend ${stack.apiUrl}, frontend ${stack.appUrl} (${mode})`);
  return async () => {
    stack.stop();
    cleanupTestPlayers();
  };
}
