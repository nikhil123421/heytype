import type { Variants } from "motion/react";

// Motion presets with reduced-motion fallbacks (Req 32.4, 32.11).
// Every preset runs once or is a steady transition. There is no continuous
// flicker, screen shake or random glitch. Under reduced motion each preset
// becomes a static state or a short fade.

export type MotionKind =
  | "flash"
  | "shake"
  | "pulse"
  | "fade"
  | "hover"
  | "panel"
  | "countdown"
  | "progress"
  | "power"
  | "winner";

export interface MotionToken {
  /** CSS keyframes name (defined in index.css), or "none". */
  animation: string;
  durationMs: number;
}

const FADE = (durationMs: number): MotionToken => ({ animation: "hex-fade", durationMs });
const NONE: MotionToken = { animation: "none", durationMs: 0 };

export const motion: Record<MotionKind, { full: MotionToken; reduced: MotionToken }> = {
  // Single short dip in opacity (never repeated).
  flash: { full: { animation: "hex-flash", durationMs: 300 }, reduced: FADE(300) },
  // Legacy name. No shaking is allowed (Req 32.11): a one-off 2 px settle instead.
  shake: { full: { animation: "hex-settle", durationMs: 300 }, reduced: NONE },
  // Steady, non-random scale pulse for indicators such as searching.
  pulse: { full: { animation: "hex-pulse", durationMs: 1000 }, reduced: FADE(1000) },
  fade: { full: FADE(300), reduced: FADE(300) },
  // Fast hover/focus transitions.
  hover: { full: { animation: "none", durationMs: 120 }, reduced: NONE },
  // Subtle panel entrance.
  panel: { full: { animation: "hex-rise", durationMs: 240 }, reduced: FADE(150) },
  // Countdown number changes: quick fade-in per tick.
  countdown: { full: FADE(250), reduced: NONE },
  // Progress lane width changes.
  progress: { full: { animation: "none", durationMs: 200 }, reduced: NONE },
  // Power start/expiry feedback: one sweep.
  power: { full: { animation: "hex-sweep", durationMs: 500 }, reduced: FADE(300) },
  // Winner reveal: one slow fade and rise.
  winner: { full: { animation: "hex-rise", durationMs: 700 }, reduced: FADE(400) },
};

/** Under reduced motion every transition is a fade of at most this long (Req 44.12). */
export const REDUCED_FADE_MAX_MS = 200;

export function getMotion(kind: MotionKind, reducedMotion: boolean): MotionToken {
  if (!reducedMotion) return motion[kind].full;
  const r = motion[kind].reduced;
  return { ...r, durationMs: Math.min(r.durationMs, REDUCED_FADE_MAX_MS) };
}

// ---------------------------------------------------------------------------
// RED ROOM presets for the `motion` library (Req 44.11 to 44.13).
// Plain data: Variants plus a timeline description used by the flash-rate
// unit check. Nothing here is used over the Passage_Area (Req 44.7).
// ---------------------------------------------------------------------------

/** Largest allowed flash rate (WCAG 2.3.1, Req 44.13). */
export const MAX_FLASHES_PER_SECOND = 3;
/** An infinite loop must have a period of at least this long (1000/3 ms, rounded up). */
export const MIN_LOOP_PERIOD_MS = 334;
/** Opacity changes smaller than this are not counted as a flash. */
export const FLASH_OPACITY_DELTA = 0.1;

export type PresetName =
  | "pageTransition"
  | "reveal"
  | "stamp"
  | "inkSpread"
  | "inkBleed"
  | "parallax"
  | "fogDrift";

/** Ink-bleed reveal length in ms (Req 46.7: at most 600 ms). */
export const INK_BLEED_MS = 550;
/** Under reduced motion the reveal is a plain fade of this length in ms (Req 46.7). */
export const INK_BLEED_REDUCED_MS = 150;

/**
 * Values of the ink-bleed SVG filter at progress p (0 to 1): the displacement
 * scale and blur radius shrink to 0 while the alpha threshold ramps from
 * "only the densest ink shows" to "all ink shows". Pure so it can be tested.
 */
export function inkBleedFilterAt(p: number): { scale: number; blur: number; slope: number; intercept: number } {
  const t = Math.min(1, Math.max(0, p));
  const inv = 1 - t;
  return { scale: 14 * inv, blur: 4 * inv, slope: 12, intercept: -12 * 0.9 * inv + 0 };
}

/** Opacity keyframes of one run of a preset, for the flash-rate check. */
export interface PresetTimeline {
  opacity: number[];
  durationMs: number;
  /** True when the preset repeats forever. */
  loop: boolean;
}

export interface MotionPreset {
  variants: Variants;
  timeline: PresetTimeline;
}

/** Parallax travel in px (scroll-linked, not time-based). */
export const PARALLAX_RANGE_PX = 24;

const EASE_OUT = [0.22, 1, 0.36, 1] as const;

const FULL: Record<PresetName, MotionPreset> = {
  pageTransition: {
    variants: {
      initial: { opacity: 0, y: 8 },
      animate: { opacity: 1, y: 0, transition: { duration: 0.35, ease: EASE_OUT } },
      exit: { opacity: 0, transition: { duration: 0.2 } },
    },
    timeline: { opacity: [0, 1], durationMs: 350, loop: false },
  },
  reveal: {
    variants: {
      hidden: { opacity: 0, y: 16 },
      visible: { opacity: 1, y: 0, transition: { duration: 0.5, ease: EASE_OUT } },
    },
    timeline: { opacity: [0, 1], durationMs: 500, loop: false },
  },
  // A stamp lands once: scale down from 1.15 with a quick fade in. No rotation shake.
  stamp: {
    variants: {
      hidden: { opacity: 0, scale: 1.15 },
      visible: { opacity: 1, scale: 1, transition: { duration: 0.25, ease: EASE_OUT } },
    },
    timeline: { opacity: [0, 1], durationMs: 250, loop: false },
  },
  // Ink ring spreads once from a point and settles (searching, match found).
  inkSpread: {
    variants: {
      hidden: { opacity: 0, scale: 0.2 },
      visible: { opacity: 1, scale: 1, transition: { duration: 0.8, ease: EASE_OUT } },
    },
    timeline: { opacity: [0, 1], durationMs: 800, loop: false },
  },
  // Heading/stamp lettering soaks into the page once (SVG turbulence, displacement and a
  // threshold ramp are driven by useInkBleedReveal; the opacity track is monotonic).
  inkBleed: {
    variants: {
      hidden: { opacity: 0 },
      visible: { opacity: 1, transition: { duration: INK_BLEED_MS / 1000, ease: EASE_OUT } },
    },
    timeline: { opacity: [0, 1], durationMs: INK_BLEED_MS, loop: false },
  },
  // Scroll-linked offset; the consumer maps scroll progress to y (0 to range).
  parallax: {
    variants: { rest: { y: 0 }, shifted: { y: PARALLAX_RANGE_PX } },
    timeline: { opacity: [1, 1], durationMs: 1000, loop: false },
  },
  // Slow low-amplitude sideways drift of fog layers behind the page content.
  fogDrift: {
    variants: {
      drift: {
        x: [0, 24, 0],
        opacity: [0.35, 0.42, 0.35],
        transition: { duration: 40, ease: "easeInOut", repeat: Infinity },
      },
    },
    timeline: { opacity: [0.35, 0.42, 0.35], durationMs: 40000, loop: true },
  },
};

/** Reduced motion: a plain fade of at most 200 ms (Req 44.12). */
const REDUCED_FADE: MotionPreset = {
  variants: {
    initial: { opacity: 0 },
    animate: { opacity: 1, transition: { duration: 0.15 } },
    exit: { opacity: 0, transition: { duration: 0.15 } },
    hidden: { opacity: 0 },
    visible: { opacity: 1, transition: { duration: 0.15 } },
  },
  timeline: { opacity: [0, 1], durationMs: 150, loop: false },
};

/** Reduced motion keeps no parallax, drift or spread: the element is simply shown. */
const REDUCED_STATIC: MotionPreset = {
  variants: { rest: {}, shifted: {}, drift: {}, hidden: { opacity: 1 }, visible: { opacity: 1 } },
  timeline: { opacity: [1, 1], durationMs: 0, loop: false },
};

const REDUCED: Record<PresetName, MotionPreset> = {
  pageTransition: REDUCED_FADE,
  reveal: REDUCED_FADE,
  stamp: REDUCED_FADE,
  inkSpread: REDUCED_STATIC,
  inkBleed: REDUCED_FADE,
  parallax: REDUCED_STATIC,
  fogDrift: REDUCED_STATIC,
};

/** All presets, or their reduced-motion versions. */
export function presets(reduced: boolean): Record<PresetName, MotionPreset> {
  return reduced ? REDUCED : FULL;
}

/** Parallax travel for the current preference: none when reduced. */
export function parallaxRange(reduced: boolean): number {
  return reduced ? 0 : PARALLAX_RANGE_PX;
}

/**
 * Flashes per second of one preset. A flash is an opacity drop of at least
 * FLASH_OPACITY_DELTA followed by a rise of at least that much (or the reverse),
 * i.e. one opposing pair of changes. A one-off preset is measured over a
 * 1-second window, a looping one over its period.
 */
export function flashesPerSecond(t: PresetTimeline): number {
  let flashes = 0;
  let dir = 0;
  for (let i = 1; i < t.opacity.length; i++) {
    const d = t.opacity[i] - t.opacity[i - 1];
    if (Math.abs(d) < FLASH_OPACITY_DELTA) continue;
    const s = Math.sign(d);
    if (dir !== 0 && s !== dir) flashes += 1;
    dir = s;
  }
  // A loop also reverses at the seam when it ends in the direction it started against.
  if (t.loop && dir !== 0) {
    const first = t.opacity.find((v, i) => i > 0 && Math.abs(v - t.opacity[i - 1]) >= FLASH_OPACITY_DELTA);
    const idx = first === undefined ? -1 : t.opacity.indexOf(first);
    if (idx > 0 && Math.sign(t.opacity[idx] - t.opacity[idx - 1]) !== dir) flashes += 1;
  }
  const windowSec = (t.loop ? t.durationMs : Math.max(t.durationMs, 1000)) / 1000;
  return windowSec > 0 ? flashes / windowSec : 0;
}
