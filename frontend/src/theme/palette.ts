// RED ROOM palette (Req 44.1 to 44.4). Hex values only; helpers are pure.

export const palette = {
  // Screen backgrounds and panels (Req 44.1).
  ink: "#0B0909",
  surface1: "#141112",
  surface2: "#1C1718",
  surface3: "#241D1E",
  // Text colours: contrast >= 4.5:1 against every surface above (Req 44.2).
  bone: "#E8E1D9",
  ash: "#A79F98",
  bloodText: "#F2545B",
  // Blood: filled shapes >= 24 px high and backgrounds behind bone text only. Never text (Req 44.3).
  blood: "#B3121F",
  // Maroon: gradient depth with ink. Never small text.
  maroon: "#3A0A10",
  // Amber: timer in the last 10 seconds and warnings only (Req 44.4).
  amber: "#E0A040",
} as const;

export type PaletteKey = keyof typeof palette;

/** Surfaces a text token may be rendered on (Req 44.2). */
export const surfaceColors = ["ink", "surface1", "surface2", "surface3"] as const;
/** Text tokens; each must reach 4.5:1 on every surface. */
export const textColors = ["bone", "ash", "bloodText", "amber"] as const;
/** Tokens that must never be used as a text colour. */
export const nonTextColors = ["blood", "maroon"] as const;

/** Focus-visible ring colour (bone). */
export const focusRing = palette.bone;

/** Font stacks (Req 44.5). Faces are self-hosted by theme/fonts.ts. */
export const fontFamilies = {
  // Logo and section titles, 32 px and above only.
  display: ['"Butcherman"', "Georgia", "serif"],
  // Large cinematic headlines.
  serif: ['"Playfair Display"', "Georgia", "Cambria", '"Times New Roman"', "serif"],
  // Interface text.
  sans: ['"Inter"', "ui-sans-serif", "system-ui", "sans-serif"],
  // Text_Stream, Typed_Buffer, numbers, technical labels (Req 44.6).
  mono: ['"IBM Plex Mono"', "ui-monospace", "SFMono-Regular", "Menlo", "Consolas", "monospace"],
};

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
