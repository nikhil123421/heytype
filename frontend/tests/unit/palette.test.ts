import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  contrastRatio,
  focusRing,
  palette,
  relativeLuminance,
  surfaceColors,
  textColors,
} from "../../src/theme/palette";
import { motion, getMotion, type MotionKind } from "../../src/theme/motion";
import tailwind, { legacyColorAliases, redRoomColors } from "../../src/theme/tailwind.config";

/** Every .ts/.tsx/.css file under src. */
function sourceFiles(dir = "src"): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) return sourceFiles(p);
    return /\.(tsx?|css)$/.test(name) ? [p] : [];
  });
}

describe("palette (RED ROOM, Req 44.1)", () => {
  it("defines the specified tokens", () => {
    expect(palette).toEqual({
      ink: "#0B0909",
      surface1: "#141112",
      surface2: "#1C1718",
      surface3: "#241D1E",
      bone: "#E8E1D9",
      ash: "#A79F98",
      bloodText: "#F2545B",
      blood: "#B3121F",
      maroon: "#3A0A10",
      amber: "#E0A040",
    });
  });

  it("computes known luminance and contrast values", () => {
    expect(relativeLuminance("#000000")).toBe(0);
    expect(relativeLuminance("#ffffff")).toBeCloseTo(1, 5);
    expect(contrastRatio("#000000", "#ffffff")).toBeCloseTo(21, 5);
  });
});

describe("contrast (Req 44.2, 44.3)", () => {
  for (const fg of textColors) {
    for (const bg of surfaceColors) {
      it(`${fg} on ${bg} is at least 4.5:1`, () => {
        expect(contrastRatio(palette[fg], palette[bg])).toBeGreaterThanOrEqual(4.5);
      });
    }
  }

  it("bone on blood (button label) is at least 4.5:1", () => {
    expect(contrastRatio(palette.bone, palette.blood)).toBeGreaterThanOrEqual(4.5);
  });

  it("blood and maroon fail 4.5:1 on ink, so they can never serve as text", () => {
    expect(contrastRatio(palette.blood, palette.ink)).toBeLessThan(4.5);
    expect(contrastRatio(palette.maroon, palette.ink)).toBeLessThan(4.5);
  });

  it("focus ring (bone) is visible on every surface", () => {
    for (const bg of surfaceColors) {
      expect(contrastRatio(focusRing, palette[bg])).toBeGreaterThanOrEqual(4.5);
    }
  });

  it("never uses blood or maroon as a text colour in src", () => {
    const offenders: string[] = [];
    // Tailwind text classes (text-blood-text is the allowed red text token).
    const cls = /\btext-(blood(?!-text)|maroon)\b/;
    // CSS or inline-style color declarations pointing at blood or maroon.
    const decl = /(?<![-\w])color\s*:\s*(var\(--color-(blood|maroon)\)|["']?#(b3121f|3a0a10)\b|palette\.(blood|maroon)\b)/i;
    for (const file of sourceFiles()) {
      readFileSync(file, "utf8")
        .split("\n")
        .forEach((line, i) => {
          if (cls.test(line) || decl.test(line)) offenders.push(`${file}:${i + 1}: ${line.trim()}`);
        });
    }
    expect(offenders).toEqual([]);
  });
});

describe("tailwind theme (Req 44.1, 44.5)", () => {
  const ext = tailwind.theme!.extend as {
    colors: Record<string, string>;
    fontFamily: Record<string, string[]>;
  };

  it("exposes every RED ROOM token", () => {
    expect(ext.colors).toMatchObject({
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
    });
  });

  it("maps legacy aliases onto RED ROOM colours only", () => {
    const allowed = new Set<string>(Object.values(palette));
    for (const v of Object.values(legacyColorAliases)) expect(allowed).toContain(v);
    for (const v of Object.values(redRoomColors)) expect(allowed).toContain(v);
    expect(ext.colors).not.toHaveProperty("ink-secondary");
  });

  it("sets the four typefaces", () => {
    expect(ext.fontFamily.display[0]).toBe('"Butcherman"');
    expect(ext.fontFamily.serif[0]).toBe('"Playfair Display"');
    expect(ext.fontFamily.sans[0]).toBe('"Inter"');
    expect(ext.fontFamily.mono[0]).toBe('"IBM Plex Mono"');
  });
});

describe("index.css", () => {
  const css = readFileSync("src/index.css", "utf8");

  it("mirrors every palette token as a CSS variable", () => {
    const vars: Record<string, string> = {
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
    };
    for (const [name, hex] of Object.entries(vars)) {
      expect(css.toLowerCase()).toContain(`--color-${name}: ${hex.toLowerCase()};`);
    }
  });

  it("self-hosts the four faces via theme/fonts.ts, with no legacy faces", () => {
    const fonts = readFileSync("src/theme/fonts.ts", "utf8");
    for (const pkg of ["butcherman", "playfair-display", "inter", "ibm-plex-mono"]) {
      expect(fonts).toContain(`@fontsource/${pkg}`);
    }
    expect(fonts + css).not.toMatch(/creepster|jetbrains|space-grotesk|space grotesk/i);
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
