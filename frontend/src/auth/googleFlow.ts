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

/** Returns what happened. Username errors (taken, invalid) are thrown for the name sheet. */
export async function completeGoogleSignIn(accessToken: string, username?: string): Promise<'signed_in' | 'needs_username'> {
  const res = await googleSignIn(accessToken, username);
  if ('needsUsername' in res) {
    usePendingGoogle.getState().set(accessToken);
    return 'needs_username';
  }
  usePendingGoogle.getState().set(null);
  usePendingGoogle.getState().setError(null);
  useAppStore.getState().setSession(res.profile, res.profile.player_token ?? null);
  return 'signed_in';
}

/** Sign in from an existing Supabase session, if any. Never throws. */
export function resumeGoogleSession(): Promise<'signed_in' | 'needs_username' | 'failed'> {
  if (!supabase) return Promise.resolve('failed');
  if (inflight) return inflight;
  const client = supabase;
  inflight = (async () => {
    try {
      const { data } = await client.auth.getSession();
      const token = data.session?.access_token;
      if (!token) return 'failed' as const;
      return await completeGoogleSignIn(token);
    } catch (e) {
      if (e instanceof ApiError && e.errorCode === 'invalid_google_token') await supabaseSignOut();
      usePendingGoogle.getState().setError(e instanceof ApiError ? e.errorCode : 'generic');
      return 'failed' as const;
    } finally {
      inflight = null;
    }
  })();
  return inflight;
}

/** Abandon a half-finished Google sign-in. */
export async function cancelPendingGoogle(): Promise<void> {
  usePendingGoogle.getState().set(null);
  await supabaseSignOut();
}
