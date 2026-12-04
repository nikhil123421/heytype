/** Player_Token persistence in localStorage (design open decision 3). Never put it in a URL (Req 35.4). */

export const TOKEN_KEY = 'hextype.player_token';

function storage(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

export function getToken(): string | null {
  try {
    return getGuestToken() ?? storage()?.getItem(TOKEN_KEY) ?? null;
  } catch {
    return null;
  }
}

export function setToken(token: string): void {
  try {
    storage()?.setItem(TOKEN_KEY, token);
  } catch {
    /* storage unavailable: session-only identity */
  }
}

export function clearToken(): void {
  clearGuestToken();
  try {
    storage()?.removeItem(TOKEN_KEY);
  } catch {
    /* ignore */
  }
}

/**
 * Guest token: sessionStorage only, so closing the tab drops it (never localStorage).
 * getToken prefers it over the saved (Google or legacy) token.
 */
export const GUEST_TOKEN_KEY = 'hextype.guest_token';

function session(): Storage | null {
  try {
    return typeof sessionStorage === 'undefined' ? null : sessionStorage;
  } catch {
    return null;
  }
}

export function getGuestToken(): string | null {
  try {
    return session()?.getItem(GUEST_TOKEN_KEY) ?? null;
  } catch {
    return null;
  }
}

export function setGuestToken(token: string): void {
  try {
    session()?.setItem(GUEST_TOKEN_KEY, token);
  } catch {
    /* unavailable: the guest lives in memory only */
  }
}

export function clearGuestToken(): void {
  try {
    session()?.removeItem(GUEST_TOKEN_KEY);
  } catch {
    /* ignore */
  }
}