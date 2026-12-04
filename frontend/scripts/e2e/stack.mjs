/**
 * Starts the backend (uvicorn) and the frontend (vite dev or preview) on their
 * own free ports for Playwright, and tears down ONLY the processes it started.
 *
 * Backend secrets come from the repo-root .env through the backend's Settings.
 * Stale process env vars that would override or alter that are removed from the
 * spawned environment. Nothing secret is read or printed here; child output goes
 * to frontend/tests/e2e/.logs/*.log.
 *
 * CLI: node scripts/e2e/stack.mjs [dev|preview]   (runs until Ctrl+C)
 */
import { spawn, spawnSync } from 'node:child_process';
import { closeSync, existsSync, mkdirSync, openSync } from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const FRONTEND_DIR = path.resolve(HERE, '..', '..');
const BACKEND_DIR = path.resolve(FRONTEND_DIR, '..', 'backend');
const LOG_DIR = path.join(FRONTEND_DIR, 'tests', 'e2e', '.logs');
const PYTHON = path.join(BACKEND_DIR, '.venv', 'Scripts', 'python.exe');

const STALE_ENV = [
  'DATABASE_URL',
  'TOKEN_HASH_KEY',
  'HEXTYPE_SKIP_DB',
  'CORS_ORIGINS',
  'HEXTYPE_ENV_FILE',
  'HEXTYPE_INTEGRATION_DB',
];

function freePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.once('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
  });
}

async function waitFor(url, label, timeoutMs, okStatus = (s) => s === 200) {
  const end = Date.now() + timeoutMs;
  let last = 'no response';
  while (Date.now() < end) {
    try {
      const res = await fetch(url);
      if (okStatus(res.status)) return;
      last = `HTTP ${res.status}`;
    } catch (e) {
      last = e instanceof Error ? e.message : String(e);
    }
    await new Promise((r) => setTimeout(r, 1500));
  }
  throw new Error(`${label} not ready within ${timeoutMs} ms (${last}). See tests/e2e/.logs.`);
}

function killTree(child) {
  if (!child || child.exitCode !== null || !child.pid) return;
  // Only the process we spawned and its children.
  spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
}

function run(cmd, args, { cwd, env, logName }) {
  mkdirSync(LOG_DIR, { recursive: true });
  const fd = openSync(path.join(LOG_DIR, `${logName}.log`), 'w');
  const child = spawn(cmd, args, { cwd, env, stdio: ['ignore', fd, fd], windowsHide: true });
  closeSync(fd);
  return child;
}

/** @param {{mode?: 'dev'|'preview', configOverrides?: Record<string, unknown>}} [opts] */
export async function startStack(opts = {}) {
  const mode = opts.mode ?? 'dev';
  if (!existsSync(PYTHON)) throw new Error('backend venv python not found at backend/.venv/Scripts/python.exe');

  const [backendPort, frontendPort] = [await freePort(), await freePort()];
  const apiUrl = `http://127.0.0.1:${backendPort}`;
  const appUrl = `http://127.0.0.1:${frontendPort}`;

  const base = { ...process.env };
  for (const k of STALE_ENV) delete base[k];

  const children = [];
  const stop = () => children.forEach(killTree);

  try {
    const backend = run(
      PYTHON,
      ['-m', 'uvicorn', 'app.main:asgi_app', '--host', '127.0.0.1', '--port', String(backendPort)],
      {
        cwd: BACKEND_DIR,
        env: {
          ...base,
          PYTHONUNBUFFERED: '1',
          CORS_ORIGINS: `${appUrl},http://localhost:${frontendPort}`,
          // Test-only config overrides are honoured by the backend only with this flag (Req 43.25).
          HEXTYPE_INTEGRATION_DB: '1',
          HEXTYPE_TEST_CONFIG_OVERRIDES: JSON.stringify(opts.configOverrides ?? {}),
        },
        logName: 'backend',
      },
    );
    children.push(backend);

    const feEnv = {
      ...base,
      VITE_API_BASE_URL: apiUrl,
      VITE_SOCKET_URL: apiUrl,
      // E2E tests run without Supabase configured (guest.spec.ts checks the disabled state).
      VITE_SUPABASE_URL: '',
      VITE_SUPABASE_PUBLISHABLE_KEY: '',
      VITE_SUPABASE_ANON_KEY: '',
    };
    const vite = path.join(FRONTEND_DIR, 'node_modules', 'vite', 'bin', 'vite.js');
    let frontend;
    if (mode === 'preview') {
      // Own outDir so the user's dist/ is never touched. VITE_* values are baked in at build.
      const build = spawnSync(
        process.execPath,
        [vite, 'build', '--outDir', 'dist-e2e', '--emptyOutDir'],
        { cwd: FRONTEND_DIR, env: feEnv, stdio: 'ignore', windowsHide: true },
      );
      if (build.status !== 0) throw new Error('vite build failed (run `npx vite build --outDir dist-e2e` to see why)');
      frontend = run(
        process.execPath,
        [vite, 'preview', '--outDir', 'dist-e2e', '--host', '127.0.0.1', '--port', String(frontendPort), '--strictPort'],
        { cwd: FRONTEND_DIR, env: feEnv, logName: 'frontend' },
      );
    } else {
      frontend = run(
        process.execPath,
        [vite, '--host', '127.0.0.1', '--port', String(frontendPort), '--strictPort'],
        { cwd: FRONTEND_DIR, env: feEnv, logName: 'frontend' },
      );
    }
    children.push(frontend);

    await Promise.all([
      waitFor(`${apiUrl}/ready`, 'backend /ready', 90_000),
      waitFor(appUrl, 'frontend', 90_000),
    ]);
  } catch (e) {
    stop();
    throw e;
  }
  // One readiness probe (informational): /ready is 503 when the database is unreachable or unmigrated.
  let ready = false;
  try {
    ready = (await fetch(`${apiUrl}/ready`)).status === 200;
  } catch {
    /* ignore */
  }
  if (!ready) {
    console.warn('[e2e] backend /ready is not 200 (see tests/e2e/.logs/backend.log); DB-backed flows may fail.');
  }
  return { apiUrl, appUrl, backendPort, frontendPort, mode, ready, stop };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const mode = process.argv[2] === 'preview' ? 'preview' : 'dev';
  startStack({ mode }).then(
    (s) => {
      console.log(`backend  ${s.apiUrl}\nfrontend ${s.appUrl} (${s.mode})\nCtrl+C to stop`);
      const bye = () => {
        s.stop();
        process.exit(0);
      };
      process.on('SIGINT', bye);
      process.on('SIGTERM', bye);
    },
    (e) => {
      console.error(e.message);
      process.exit(1);
    },
  );
}
