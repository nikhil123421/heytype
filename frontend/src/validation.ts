/** Client-side mirror of the server Username rules (Req 1.2). The server stays authoritative. */
export const USERNAME_MIN = 3;
export const USERNAME_MAX = 16;

/** Returns a message naming the violated rule, or null when the Username is valid. */
export function validateUsername(value: string): string | null {
  if (value.length === 0) return 'Enter a username to enter the crypt.';
  if (value.length < USERNAME_MIN) return `Username must be at least ${USERNAME_MIN} characters long.`;
  if (value.length > USERNAME_MAX) return `Username must be at most ${USERNAME_MAX} characters long.`;
  if (!/^[A-Za-z0-9_]+$/.test(value)) {
    return 'Username may contain only letters, digits and underscores.';
  }
  return null;
}
