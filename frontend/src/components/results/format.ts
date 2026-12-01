/** Match_Duration label, e.g. "120 s"; "-" when the server did not send it. */
export function formatDuration(seconds: number | null | undefined): string {
  return typeof seconds === 'number' && seconds > 0 ? `${Math.round(seconds)} s` : '-';
}

/** Correct_Chars as an integer; "-" when missing. */
export function formatChars(v: number | null | undefined): string {
  return typeof v === 'number' ? String(Math.round(v)) : '-';
}

export function formatPercent(v: number | null | undefined): string {
  return typeof v === 'number' ? `${v.toFixed(1)}%` : '-';
}

export function formatWpm(v: number | null | undefined): string {
  return typeof v === 'number' ? v.toFixed(1) : '-';
}
