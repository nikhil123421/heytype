/**
 * Google sign-in completion: exchanges the Supabase access token for a game
 * session. A first sign-in without a name parks the token here until the
 * player has chosen one.
 */
import { create } from 'zustand';
import { googleSignIn } from '../api/auth';
import { ApiError } from '../api/client';
import { useAppStore } from '../state/store';
import { supabase, supabaseSignOut } from './supabase';

interface PendingGoogle {
  accessToken: string | null;
  error: string | null;
  set(accessToken: string | null): void;
  setError(error: string | null): void;
}

export const usePendingGoogle = create<PendingGoogle>()((set) => ({
  accessToken: null,
  error: null,
  set: (accessToken) => set({ accessToken }),
  setError: (error) => set({ error }),
}));

let inflight: Promise<'signed_in' | 'needs_username' | 'failed'> | null = null;
let lastFailedToken: string | null = null;

/** True when the URL contains a returning Supabase OAuth callback payload. */
export function hasOAuthCallbackParams(): boolean {
  if (typeof window === 'undefined') return false;
  const search = new URLSearchParams(window.location.search);
  const hash = new URLSearchParams(window.location.hash.startsWith('#') ? window.location.hash.slice(1) : '');
  return Boolean(
    search.get('code') ||
      search.get('access_token') ||
      hash.get('access_token') ||
      hash.get('refresh_token'),
  );
}

const OAUTH_KEYS = [
  'access_token',
  'refresh_token',
  'expires_in',
  'expires_at',
  'token_type',
  'provider_token',
  'type',
  'code',
  'error',
  'error_code',
  'error_description',
];

/** Remove Supabase OAuth callback params/hash from the browser URL without reloading. */
export function clearOAuthUrlParams(): void {
  if (typeof window === 'undefined' || typeof window.history?.replaceState !== 'function') return;
  const url = new URL(window.location.href);
  let changed = false;
  for (const k of OAUTH_KEYS) {
    if (url.searchParams.has(k)) {
      url.searchParams.delete(k);
      changed = true;
    }
  }
  const hashRaw = url.hash.startsWith('#') ? url.hash.slice(1) : '';
  if (hashRaw) {
    const hashParams = new URLSearchParams(hashRaw);
    if (OAUTH_KEYS.some((k) => hashParams.has(k))) {
      for (const k of OAUTH_KEYS) hashParams.delete(k);
      const nextHash = hashParams.toString();
      url.hash = nextHash ? `#${nextHash}` : '';
      changed = true;
    }
  }
  if (changed) window.history.replaceState(null, '', url.pathname + url.search + url.hash);
}

/** Check if the OAuth redirect returned an error query/hash parameter. */
export function checkOAuthUrlError(): boolean {
  if (typeof window === 'undefined') return false;
  const search = new URLSearchParams(window.location.search);
  const hash = new URLSearchParams(window.location.hash.startsWith('#') ? window.location.hash.slice(1) : '');
  const hasErr = Boolean(search.get('error') || search.get('error_code') || hash.get('error') || hash.get('error_code'));
  if (hasErr) {
    usePendingGoogle.getState().setError('oauth_error');
    clearOAuthUrlParams();
  }
  return hasErr;
}

/** Returns what happened. Username errors (taken, invalid) are thrown for the name sheet. */
export async function completeGoogleSignIn(accessToken: string, username?: string): Promise<'signed_in' | 'needs_username'> {
  lastFailedToken = null;
  usePendingGoogle.getState().setError(null);
  const res = await googleSignIn(accessToken, username);
  if ('needsUsername' in res) {
    usePendingGoogle.getState().set(accessToken);
    clearOAuthUrlParams();
    return 'needs_username';
  }
  usePendingGoogle.getState().set(null);
  usePendingGoogle.getState().setError(null);
  useAppStore.getState().setSession(res.profile, res.profile.player_token ?? null);
  clearOAuthUrlParams();
  return 'signed_in';
}

/** Sign in from an existing Supabase session, if any. Never throws. */
export function resumeGoogleSession(directToken?: string): Promise<'signed_in' | 'needs_username' | 'failed'> {
  if (!supabase && !directToken) return Promise.resolve('failed');
  if (directToken && directToken === lastFailedToken) return Promise.resolve('failed');
  if (inflight) return inflight;
  const client = supabase;
  inflight = (async () => {
    let attempted: string | undefined;
    try {
      let token = directToken;
      if (!token && client) {
        const { data } = await client.auth.getSession();
        token = data.session?.access_token;
      }
      if (!token || token === lastFailedToken) return 'failed' as const;
      attempted = token;
      return await completeGoogleSignIn(token);
    } catch (e) {
      if (e instanceof ApiError && e.errorCode === 'invalid_google_token') await supabaseSignOut();
      lastFailedToken = attempted ?? null;
      usePendingGoogle.getState().setError(e instanceof ApiError ? e.errorCode : 'generic');
      clearOAuthUrlParams();
      return 'failed' as const;
    } finally {
      inflight = null;
    }
  })();
  return inflight;
}

/** Abandon a half-finished Google sign-in. */
export async function cancelPendingGoogle(): Promise<void> {
  lastFailedToken = null;
  usePendingGoogle.getState().set(null);
  await supabaseSignOut();
}
