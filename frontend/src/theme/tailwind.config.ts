import type { Config } from "tailwindcss";
import { palette } from "./palette";

const display = ['"Space Grotesk"', "ui-sans-serif", "system-ui", "sans-serif"];
const data = ['"IBM Plex Mono"', "ui-monospace", "SFMono-Regular", "Menlo", "Consolas", "monospace"];

const config: Config = {
  content: ["./index.html", "./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        bg: palette.bg,
        surface: palette.surface,
        raised: palette.raised,
        line: palette.border,
        ink: palette.text,
        "ink-secondary": palette.textSecondary,
        accent: palette.accent,
        warn: palette.warn,
        danger: palette.danger,
      },
      fontFamily: {
        // One display typeface for every heading and interface text (Req 32.1, 32.9).
        display,
        sans: display,
        // Passages, Room_Codes, numbers, technical labels.
        mono: data,
      },
      ringColor: { DEFAULT: palette.accent },
      minWidth: { app: "1024px" },
    },
  },
  plugins: [],
};

export default config;
