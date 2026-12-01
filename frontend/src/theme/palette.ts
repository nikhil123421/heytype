// "THE MIDNIGHT FREQUENCY" palette (Req 32.1, 32.5, 32.8). Hex values only; helpers are pure.

export const palette = {
  // Screen backgrounds: relative luminance must be <= 0.10.
  bg: "#0B0F0D",
  surface: "#121815",
  raised: "#1A211C",
  border: "#2A352D",
  // Text colours: contrast >= 4.5:1 against every background above.
  text: "#E4E0D3",
  textSecondary: "#8D968B",
  // Phosphor green: primary interactive accent, focus ring, cursor.
  accent: "#C4D59C",
  // Amber: countdowns and warnings.
  warn: "#D19A59",
  // Oxide red: errors, mistakes, danger.
  danger: "#C26A5C",
} as const;

export type PaletteKey = keyof typeof palette;

export const backgroundColors = ["bg", "surface", "raised"] as const;
/** Colours required to reach 4.5:1 on every background (body and typing text). */
export const textColors = ["text", "textSecondary"] as const;
/** Accent colours used for headings, icons, status. Reported, and asserted at 4.5:1 too. */
export const accentColors = ["accent", "warn", "danger"] as const;

/** Focus-visible ring colour token (phosphor green). */
export const focusRing = palette.accent;

function channel(v: number): number {
  const c = v / 255;
  return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

export function relativeLuminance(hex: string): number {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex);
  if (!m) throw new Error(`Invalid hex colour: ${hex}`);
  const n = parseInt(m[1], 16);
  const r = (n >> 16) & 255;
  const g = (n >> 8) & 255;
  const b = n & 255;
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}

export function contrastRatio(a: string, b: string): number {
  const la = relativeLuminance(a);
  const lb = relativeLuminance(b);
  const [hi, lo] = la >= lb ? [la, lb] : [lb, la];
  return (hi + 0.05) / (lo + 0.05);
}
