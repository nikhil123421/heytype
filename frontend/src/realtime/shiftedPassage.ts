/**
 * SUDDEN_SHIFT expectation (Req 45.17, 45.29): at each Shifted_Position the
 * expected character is the uppercase of the Text_Stream character. The
 * server compares against the same expectation, so the client's local
 * comparison (and therefore its predicted correct/mistake state) matches it.
 */
export function expectedChar(passage: string, i: number, shifted: ReadonlySet<number> | readonly number[]): string | undefined {
  const ch = passage[i];
  if (ch === undefined) return undefined;
  const isShifted = Array.isArray(shifted) ? shifted.includes(i) : (shifted as ReadonlySet<number>).has(i);
  if (!isShifted) return ch;
  const up = ch.toUpperCase();
  return up.length === 1 ? up : ch;
}

/** The passage with the expected (uppercase) characters at the Shifted_Positions; same length. */
export function applyShiftedPositions(passage: string, positions: readonly number[]): string {
  if (positions.length === 0) return passage;
  const set = new Set(positions);
  let out = '';
  for (let i = 0; i < passage.length; i++) out += expectedChar(passage, i, set) as string;
  return out;
}
