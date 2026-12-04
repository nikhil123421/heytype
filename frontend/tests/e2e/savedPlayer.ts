/**
 * Saved (database-backed) e2e_ players. `/api/register` and "Play as guest" create in-memory guests
 * with no stored history, so specs asserting archive/stats use this helper. The token goes from the
 * Python process to the browser's localStorage and is never logged.
 */
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { BrowserContext, Page } from '@playwright/test';
import { expect } from './fixtures';

const FRONTEND_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const PYTHON = path.resolve(FRONTEND_DIR, '..', 'backend', '.venv', 'Scripts', 'python.exe');

export interface SavedPlayer {
  username: string;
  token: string;
}

export function createSavedPlayer(): SavedPlayer {
  const env = { ...process.env };
  for (const k of ['DATABASE_URL', 'TOKEN_HASH_KEY', 'HEXTYPE_SKIP_DB', 'CORS_ORIGINS', 'HEXTYPE_ENV_FILE', 'HEXTYPE_INTEGRATION_DB']) {
    delete env[k];
  }
  const r = spawnSync(PYTHON, [path.join(FRONTEND_DIR, 'scripts', 'e2e', 'create_saved_player.py')], {
    cwd: FRONTEND_DIR,
    env,
    encoding: 'utf8',
    timeout: 60_000,
  });
  if (r.status !== 0) throw new Error(`creating a saved e2e player failed (exit ${r.status})`);
  const [username, token] = (r.stdout ?? '').trim().split('\t');
  if (!username || !token) throw new Error('creating a saved e2e player returned no identity');
  return { username, token };
}

/** Creates a saved player, seeds the context's localStorage with its token and opens the app signed in. */
export async function signInSaved(ctx: BrowserContext, page: Page): Promise<SavedPlayer> {
  const player = createSavedPlayer();
  await ctx.addInitScript((t) => {
    try {
      localStorage.setItem('hextype.player_token', t);
    } catch {
      /* ignore */
    }
  }, player.token);
  await page.goto('/');
  await expect(page.getByRole('button', { name: 'FIND MATCH' })).toBeVisible({ timeout: 20_000 });
  await expect(page.getByTestId('landing-signal')).toHaveText('RIBBON LOADED', { timeout: 15_000 });
  return player;
}
