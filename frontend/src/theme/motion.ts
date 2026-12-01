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

export function getMotion(kind: MotionKind, reducedMotion: boolean): MotionToken {
  return reducedMotion ? motion[kind].reduced : motion[kind].full;
}
