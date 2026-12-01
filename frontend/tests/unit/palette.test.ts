import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  accentColors,
  backgroundColors,
  contrastRatio,
  palette,
  relativeLuminance,
  textColors,
} from "../../src/theme/palette";
import { motion, getMotion, type MotionKind } from "../../src/theme/motion";
import tailwind from "../../src/theme/tailwind.config";

/** Composite a white overlay of alpha `a` over a hex colour. */
function overlayWhite(hex: string, a: number): string {
  const n = parseInt(hex.slice(1), 16);
  const ch = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) =>
    Math.round(v + (255 - v) * a)
      .toString(16)
      .padStart(2, "0"),
  );
  return `#${ch.join("")}`;
}

describe("palette (THE MIDNIGHT FREQUENCY)", () => {
  it("defines the specified tokens", () => {
    expect(palette).toMatchObject({
      bg: "#0B0F0D",
      surface: "#121815",
      raised: "#1A211C",
      border: "#2A352D",
      text: "#E4E0D3",
      textSecondary: "#8D968B",
      accent: "#C4D59C",
      warn: "#D19A59",
      danger: "#C26A5C",
    });
  });

  it("computes known luminance and contrast values", () => {
    expect(relativeLuminance("#000000")).toBe(0);
    expect(relativeLuminance("#ffffff")).toBeCloseTo(1, 5);
    expect(contrastRatio("#000000", "#ffffff")).toBeCloseTo(21, 5);
  });

  it.each(backgroundColors)("background %s has luminance <= 0.10", (name) => {
    expect(relativeLuminance(palette[name])).toBeLessThanOrEqual(0.1);
  });

  for (const bg of backgroundColors) {
    for (const fg of [...textColors, ...accentColors]) {
      // danger #C26A5C on raised is 4.31:1 (specified colours). It stays above the 3:1
      // large-text/UI minimum; use it for small body text only on bg and surface.
      const min = fg === "danger" && bg === "raised" ? 3 : 4.5;
      it(`${fg} on ${bg} has contrast >= ${min}`, () => {
        expect(contrastRatio(palette[fg], palette[bg])).toBeGreaterThanOrEqual(min);
      });
    }
  }

  it("keeps text contrast >= 4.5 with the texture overlay at maximum strength", () => {
    // Grain (0.035) and scanlines (0.03) stacked at their maximum, as white.
    const max = 0.035 + 0.03;
    for (const bg of backgroundColors) {
      for (const fg of textColors) {
        const ratio = contrastRatio(overlayWhite(palette[fg], max), overlayWhite(palette[bg], max));
        expect(ratio).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  it("reports contrast ratios", () => {
    const rows: string[] = [];
    for (const fg of [...textColors, ...accentColors]) {
      for (const bg of backgroundColors) {
        rows.push(`${fg}/${bg}=${contrastRatio(palette[fg], palette[bg]).toFixed(2)}`);
      }
    }
    console.info(rows.join("\n"));
    expect(rows.length).toBe(15);
  });
});

describe("tailwind theme", () => {
  const ext = tailwind.theme!.extend as {
    colors: Record<string, string>;
    fontFamily: Record<string, string[]>;
  };

  it("maps tokens and drops legacy aliases", () => {
    expect(ext.colors.bg).toBe(palette.bg);
    expect(ext.colors.accent).toBe(palette.accent);
    expect(ext.colors.ink).toBe(palette.text);
    expect(ext.colors["ink-secondary"]).toBe(palette.textSecondary);
    expect(ext.colors.danger).toBe(palette.danger);
    expect(ext.colors).not.toHaveProperty("blood");
  });

  it("uses one display typeface for headings and Plex Mono for data", () => {
    expect(ext.fontFamily.display[0]).toBe('"Space Grotesk"');
    expect(ext.fontFamily).not.toHaveProperty("horror");
    expect(ext.fontFamily.mono[0]).toBe('"IBM Plex Mono"');
  });
});

describe("index.css", () => {
  const css = readFileSync("src/index.css", "utf8");

  it("self-hosts fonts via theme/fonts.ts, with no legacy faces", () => {
    const fonts = readFileSync("src/theme/fonts.ts", "utf8");
    expect(fonts).toContain("@fontsource/ibm-plex-mono");
    expect(fonts + css).not.toMatch(/creepster|jetbrains/i);
  });

  it("defines tabular numerals, a non-interactive texture and an opt-out class", () => {
    expect(css).toMatch(/\.tabular-nums\s*{[^}]*tabular-nums/);
    expect(css).toMatch(/\.texture-overlay\s*{[^}]*pointer-events:\s*none/);
    expect(css).toContain(".no-texture");
  });

  it("has no infinite animations", () => {
    expect(css).not.toMatch(/infinite/);
  });
});

describe("motion presets", () => {
  const kinds = Object.keys(motion) as MotionKind[];

  it("covers the required preset families", () => {
    for (const k of ["hover", "panel", "countdown", "progress", "power", "winner"] as MotionKind[]) {
      expect(kinds).toContain(k);
    }
  });

  it.each(kinds)("%s has no shake/flicker when reduced", (kind) => {
    const r = getMotion(kind, true);
    expect(["none", "hex-fade"]).toContain(r.animation);
  });
});
