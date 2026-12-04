import { useAppStore } from '../state/store';
import type { PlayerProfileBody } from '../types/domain';
import { ApiError, request } from './client';
import { config } from '../config';
import { supabaseSignOut } from '../auth/supabase';
import { clearToken, getGuestToken, getToken, setGuestToken, setToken } from './tokenStorage';

/** POST /api/register. Stores the returned Player_Token (issued once, Req 1.10). */
export async function register(username: string, existingToken?: string): Promise<PlayerProfileBody> {
  const body: Record<string, string> = { username };
  if (existingToken) body.player_token = existingToken;
  const profile = await request<PlayerProfileBody>('/api/register', {
    method: 'POST',
    body,
    auth: false,
  });
  if (profile.player_token) setToken(profile.player_token);
  return profile;
}

/** GET /api/me. A 401 means the token is unknown, so it is cleared (Req 1.5). */
export async function me(): Promise<PlayerProfileBody> {
  try {
    return await request<PlayerProfileBody>('/api/me');
  } catch (e) {
    if (e instanceof ApiError && e.status === 401) clearToken();
    throw e;
  }
}

/** Change the authenticated player's display name. */
export const renameUsername = (username: string): Promise<PlayerProfileBody> =>
  request<PlayerProfileBody>('/api/me/username', { method: 'PATCH', body: { username } });

/**
 * Restore the session from a stored token. Returns the profile and fills the
 * store, or null when there is no (valid) token.
 */
export async function restoreSession(): Promise<PlayerProfileBody | null> {
  const token = getToken();
  if (!token) return null;
  try {
    const profile = await me();
    useAppStore.getState().setSession(profile, token);
    return profile;
  } catch (e) {
    if (e instanceof ApiError && e.status === 401) return null;
    throw e;
  }
}

/** POST /api/auth/guest. The guest token lives in sessionStorage only. */
export async function registerGuest(username: string): Promise<PlayerProfileBody> {
  const profile = await request<PlayerProfileBody>('/api/auth/guest', {
    method: 'POST',
    body: { username },
    auth: false,
  });
  clearToken();
  if (profile.player_token) setGuestToken(profile.player_token);
  return profile;
}

export type GoogleSignInResult = { profile: PlayerProfileBody } | { needsUsername: true };

/** POST /api/auth/google with the Supabase access token. */
export async function googleSignIn(accessToken: string, username?: string): Promise<GoogleSignInResult> {
  const body: Record<string, string> = { access_token: accessToken };
  if (username) body.username = username;
  const res = await request<PlayerProfileBody & { needs_username?: boolean }>('/api/auth/google', {
    method: 'POST',
    body,
    auth: false,
  });
  if (res.needs_username === true || !res.player_id) return { needsUsername: true };
  clearToken();
  if (res.player_token) setToken(res.player_token);
  return { profile: res };
}

/** Tell the server to delete a guest. Best effort, survives page unload. */
export function endGuestKeepalive(token: string | null = getGuestToken()): void {
  if (!token) return;
  try {
    void fetch(`${config.apiBaseUrl}/api/auth/guest/end`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
      keepalive: true,
    }).catch(() => undefined);
  } catch {
    /* ignore */
  }
}

/** Forget the identity locally (token and store). Ends a guest; signs a Google player out of Supabase. */
export function logout(): void {
  const account = useAppStore.getState().session.account;
  if (getGuestToken() !== null || account === 'guest') endGuestKeepalive(getGuestToken() ?? getToken());
  if (account === 'google') void supabaseSignOut();
  clearToken();
  useAppStore.getState().clearSession();
}
