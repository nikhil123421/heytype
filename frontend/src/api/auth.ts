import { useAppStore } from '../state/store';
import type { PlayerProfileBody } from '../types/domain';
import { ApiError, request } from './client';
import { clearToken, getToken, setToken } from './tokenStorage';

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

/** Forget the identity locally (token and store). */
export function logout(): void {
  clearToken();
  useAppStore.getState().clearSession();
}
