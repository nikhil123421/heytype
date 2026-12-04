import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { me, register, restoreSession } from '../../src/api/auth';
import { ApiError, request } from '../../src/api/client';
import { purchase } from '../../src/api/shop';
import { getMatches } from '../../src/api/stats';
import { TOKEN_KEY, clearToken, getToken, setToken } from '../../src/api/tokenStorage';
import { resetStore, useAppStore } from '../../src/state/store';

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

const profile = { player_id: 'p', username: 'bob', coin_balance: 100, inventory: {} };

describe('api client', () => {
  const fetchMock = vi.fn();
  beforeEach(() => {
    localStorage.clear();
    resetStore();
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
  });
  afterEach(() => vi.unstubAllGlobals());

  it('token storage get/set/clear', () => {
    expect(getToken()).toBeNull();
    setToken('t1');
    expect(localStorage.getItem(TOKEN_KEY)).toBe('t1');
    expect(getToken()).toBe('t1');
    clearToken();
    expect(getToken()).toBeNull();
  });

  it('sends the Bearer header and never puts the token in the URL', async () => {
    setToken('tok123');
    fetchMock.mockResolvedValue(jsonResponse(200, { matches: [] }));
    await getMatches();
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toMatch(/\/api\/matches\?limit=20$/);
    expect(url).not.toContain('tok123');
    expect(init.headers.Authorization).toBe('Bearer tok123');
  });

  it('POSTs JSON bodies', async () => {
    setToken('tok');
    fetchMock.mockResolvedValue(jsonResponse(200, { coin_balance: 1, inventory: {}, replayed: false }));
    await purchase({ purchase_id: 'x'.repeat(16), power: 'MIRROR_CURSE', quantity: 2 });
    const [, init] = fetchMock.mock.calls[0];
    expect(init.method).toBe('POST');
    expect(init.headers['Content-Type']).toBe('application/json');
    expect(JSON.parse(init.body)).toEqual({ purchase_id: 'x'.repeat(16), power: 'MIRROR_CURSE', quantity: 2 });
  });

  it('parses {error_code, message} into ApiError', async () => {
    fetchMock.mockResolvedValue(jsonResponse(402, { error_code: 'insufficient_balance', message: 'Not enough coins.' }));
    const err: ApiError = (await request('/api/purchases').catch((e: unknown) => e)) as ApiError;
    expect(err).toBeInstanceOf(ApiError);
    expect(err.status).toBe(402);
    expect(err.errorCode).toBe('insufficient_balance');
    expect(err.message).toBe('Not enough coins.');
  });

  it('falls back for non-JSON errors and network failures', async () => {
    fetchMock.mockResolvedValueOnce(new Response('oops', { status: 500 }));
    await expect(request('/x')).rejects.toMatchObject({ status: 500, errorCode: 'http_error' });
    fetchMock.mockRejectedValueOnce(new TypeError('failed'));
    await expect(request('/x')).rejects.toMatchObject({ status: 0, errorCode: 'network_error' });
  });

  it('register sends no auth header and stores the issued token', async () => {
    setToken('stale');
    fetchMock.mockResolvedValue(jsonResponse(201, { ...profile, player_token: 'new-token' }));
    await register('bob');
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toMatch(/\/api\/register$/);
    expect(init.headers.Authorization).toBeUndefined();
    expect(JSON.parse(init.body)).toEqual({ username: 'bob' });
    expect(getToken()).toBe('new-token');
  });

  it('401 from /api/me clears the stored token', async () => {
    setToken('bad');
    fetchMock.mockResolvedValue(jsonResponse(401, { error_code: 'unauthorized', message: 'no' }));
    await expect(me()).rejects.toMatchObject({ status: 401 });
    expect(getToken()).toBeNull();
  });

  it('non-401 errors keep the token', async () => {
    setToken('keep');
    fetchMock.mockResolvedValue(jsonResponse(503, { error_code: 'down', message: 'down' }));
    await expect(me()).rejects.toMatchObject({ status: 503 });
    expect(getToken()).toBe('keep');
  });

  it('restoreSession fills the store, or returns null without a valid token', async () => {
    expect(await restoreSession()).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();

    setToken('good');
    fetchMock.mockResolvedValueOnce(jsonResponse(200, profile));
    await restoreSession();
    expect(useAppStore.getState().session).toMatchObject({ playerId: 'p', playerToken: 'good', coinBalance: 100 });

    setToken('bad');
    fetchMock.mockResolvedValueOnce(jsonResponse(401, { error_code: 'unauthorized', message: 'no' }));
    expect(await restoreSession()).toBeNull();
    expect(getToken()).toBeNull();
  });
});
