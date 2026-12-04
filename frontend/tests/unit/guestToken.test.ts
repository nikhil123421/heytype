import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { logout, registerGuest } from '../../src/api/auth';
import { GUEST_TOKEN_KEY, TOKEN_KEY, getToken, setToken } from '../../src/api/tokenStorage';
import { resetStore, useAppStore } from '../../src/state/store';

const guestProfile = {
  player_id: 'g1',
  username: 'Ghost_1',
  coin_balance: 100,
  inventory: {},
  account: 'guest',
  player_token: 'guest-secret',
};

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  resetStore();
});
afterEach(() => vi.unstubAllGlobals());

describe('guest token storage', () => {
  it('registerGuest keeps the token in sessionStorage only and drops a saved token', async () => {
    setToken('old-saved');
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(guestProfile), { status: 200 })));
    await registerGuest('Ghost_1');
    expect(sessionStorage.getItem(GUEST_TOKEN_KEY)).toBe('guest-secret');
    expect(localStorage.getItem(TOKEN_KEY)).toBeNull();
    expect(JSON.stringify({ ...localStorage })).not.toContain('guest-secret');
    expect(getToken()).toBe('guest-secret');
  });

  it('logout of a guest ends it on the server, clears sessionStorage and the store', async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify(guestProfile), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    const profile = await registerGuest('Ghost_1');
    useAppStore.getState().setSession(profile);
    fetchMock.mockClear();
    logout();
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toMatch(/\/api\/auth\/guest\/end$/);
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer guest-secret');
    expect(sessionStorage.getItem(GUEST_TOKEN_KEY)).toBeNull();
    expect(useAppStore.getState().session.playerId).toBeNull();
  });

  it('pagehide does not end the guest', async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify(guestProfile), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    await registerGuest('Ghost_1');
    fetchMock.mockClear();
    window.dispatchEvent(new Event('pagehide'));
    expect(fetchMock).not.toHaveBeenCalled();
    expect(sessionStorage.getItem(GUEST_TOKEN_KEY)).toBe('guest-secret');
  });
});
