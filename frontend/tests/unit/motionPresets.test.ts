import { describe, expect, it } from "vitest";
import {
  FLASH_OPACITY_DELTA,
  INK_BLEED_MS,
  INK_BLEED_REDUCED_MS,
  inkBleedFilterAt,
  MAX_FLASHES_PER_SECOND,
  MIN_LOOP_PERIOD_MS,
  PARALLAX_RANGE_PX,
  REDUCED_FADE_MAX_MS,
  flashesPerSecond,
  getMotion,
  motion,
  parallaxRange,
  presets,
  type MotionKind,
  type PresetName,
} from "../../src/theme/motion";

const NAMES: PresetName[] = ["pageTransition", "reveal", "stamp", "inkSpread", "inkBleed", "parallax", "fogDrift"];

describe("RED ROOM motion presets", () => {
  it("defines every required preset in both modes", () => {
    for (const reduced of [false, true]) {
      expect(Object.keys(presets(reduced)).sort()).toEqual([...NAMES].sort());
    }
  });

  // Validates: Requirements 44.13
  describe.each(NAMES)("flash rate of %s", (name) => {
    for (const reduced of [false, true]) {
      it(`is at most 3 per second (reduced=${reduced})`, () => {
        const t = presets(reduced)[name].timeline;
        expect(flashesPerSecond(t)).toBeLessThanOrEqual(MAX_FLASHES_PER_SECOND);
        if (t.loop) expect(t.durationMs).toBeGreaterThanOrEqual(MIN_LOOP_PERIOD_MS);
      });
    }
  });

  it("flash-rate function detects a fast flicker", () => {
    expect(flashesPerSecond({ opacity: [0, 1, 0, 1, 0], durationMs: 200, loop: true })).toBeGreaterThan(3);
    expect(flashesPerSecond({ opacity: [0, 1], durationMs: 300, loop: false })).toBe(0);
  });

  it("only fog drift loops, slowly and with low amplitude", () => {
    const loops = NAMES.filter((n) => presets(false)[n].timeline.loop);
    expect(loops).toEqual(["fogDrift"]);
    const t = presets(false).fogDrift.timeline;
    expect(t.durationMs).toBeGreaterThanOrEqual(10000);
    expect(Math.max(...t.opacity) - Math.min(...t.opacity)).toBeLessThan(FLASH_OPACITY_DELTA);
  });

  // Validates: Requirements 44.12
  it("reduced motion has no loop, parallax, drift or spread and fades of at most 200 ms", () => {
    const reduced = presets(true);
    for (const n of NAMES) {
      const p = reduced[n];
      expect(p.timeline.loop).toBe(false);
      expect(p.timeline.durationMs).toBeLessThanOrEqual(REDUCED_FADE_MAX_MS);
      for (const v of Object.values(p.variants)) {
        if (typeof v === "string" || Array.isArray(v) || !v) continue;
        const keys = Object.keys(v).filter((k) => k !== "transition");
        expect(keys.every((k) => k === "opacity")).toBe(true);
        const dur = (v as { transition?: { duration?: number } }).transition?.duration;
        if (dur !== undefined) expect(dur * 1000).toBeLessThanOrEqual(REDUCED_FADE_MAX_MS);
      }
    }
    expect(parallaxRange(true)).toBe(0);
    expect(parallaxRange(false)).toBe(PARALLAX_RANGE_PX);
  });

  // Validates: Requirements 46.7
  it("inkBleed runs once, within 600 ms, and falls back to a fade of at most 200 ms", () => {
    const full = presets(false).inkBleed;
    expect(full.timeline.loop).toBe(false);
    expect(full.timeline.durationMs).toBe(INK_BLEED_MS);
    expect(INK_BLEED_MS).toBeLessThanOrEqual(600);
    expect(presets(true).inkBleed.timeline.durationMs).toBeLessThanOrEqual(REDUCED_FADE_MAX_MS);
    expect(INK_BLEED_REDUCED_MS).toBeLessThanOrEqual(REDUCED_FADE_MAX_MS);
    // the opacity track only rises: no flicker
    const o = full.timeline.opacity;
    expect(o.every((v, i) => i === 0 || v >= o[i - 1])).toBe(true);
  });

  it("inkBleed filter ramps from hidden ink to none and never increases", () => {
    const start = inkBleedFilterAt(0);
    const end = inkBleedFilterAt(1);
    expect(end.scale).toBe(0);
    expect(end.blur).toBe(0);
    expect(end.intercept).toBe(0);
    let prev = start;
    for (let i = 1; i <= 10; i++) {
      const v = inkBleedFilterAt(i / 10);
      expect(v.scale).toBeLessThanOrEqual(prev.scale);
      expect(v.blur).toBeLessThanOrEqual(prev.blur);
      expect(v.intercept).toBeGreaterThanOrEqual(prev.intercept);
      prev = v;
    }
  });

  it("legacy getMotion tokens are capped at 200 ms when reduced", () => {
    for (const kind of Object.keys(motion) as MotionKind[]) {
      expect(getMotion(kind, true).durationMs).toBeLessThanOrEqual(REDUCED_FADE_MAX_MS);
    }
  });
});
