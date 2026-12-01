import type { Config } from "tailwindcss";
import { fontFamilies, palette } from "./palette";

/** RED ROOM tokens (Req 44.1). Blood is a fill colour only, never text (Req 44.3; checked by tests/unit/palette.test.ts). */
export const redRoomColors = {
  ink: palette.ink,
  "surface-1": palette.surface1,
  "surface-2": palette.surface2,
  "surface-3": palette.surface3,
  bone: palette.bone,
  ash: palette.ash,
  blood: palette.blood,
  "blood-text": palette.bloodText,
  maroon: palette.maroon,
  amber: palette.amber,
} as const;

/**
 * Legacy Midnight Frequency names kept as aliases on the RED ROOM palette so existing
 * components build and render until they are restyled (tasks 24.6, 25 to 31).
 */
export const legacyColorAliases = {
  bg: palette.ink,
  surface: palette.surface1,
  raised: palette.surface2,
  line: palette.maroon,
  accent: palette.bloodText,
  warn: palette.amber,
  danger: palette.bloodText,
} as const;

const config: Config = {
  content: ["./index.html", "./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: { ...legacyColorAliases, ...redRoomColors },
      fontFamily: {
        display: fontFamilies.display,
        serif: fontFamilies.serif,
        sans: fontFamilies.sans,
        mono: fontFamilies.mono,
      },
      ringColor: { DEFAULT: palette.bone },
      minWidth: { app: "1024px" },
    },
  },
  plugins: [],
};

export default config;
