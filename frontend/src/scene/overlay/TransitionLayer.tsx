/**
 * HTML/CSS transition overlay (Req 44.11).
 *
 * Fixed above the page, pointer-events none, never focusable, aria-hidden, so
 * clicks and key events reach the page underneath during a transition. It only
 * paints; it never delays navigation or a Countdown.
 */
import type { CSSProperties } from 'react';
import { useTransitionStore, type ActiveTransition } from './transitionStore';
import { type TransitionPlan } from '../transitions';

const BLACK = '#0A0806';
const PHOSPHOR = '#8FBF86';

const NOISE =
  "url(\"data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='160' height='160'>" +
  "<filter id='n'><feTurbulence type='fractalNoise' baseFrequency='0.9' numOctaves='2'/></filter>" +
  "<rect width='100%' height='100%' filter='url(%23n)' opacity='0.8'/></svg>\")";

const ROOT: CSSProperties = {
  position: 'fixed',
  inset: 0,
  zIndex: 50,
  pointerEvents: 'none',
  overflow: 'hidden',
};
const FILL: CSSProperties = { position: 'absolute', inset: 0 };

/** Keyframes text for a plan. Pure, exported for tests. */
export function keyframesFor(id: number, plan: TransitionPlan): string {
  const n = `da-${id}`;
  switch (plan.kind) {
    case 'crt-off-on': {
      const off = Math.round((plan.offMs / plan.durationMs) * 100);
      const mid = Math.round(off * 0.6);
      return (
        `@keyframes ${n}-cover{0%{opacity:0}${off}%{opacity:1}100%{opacity:0}}` +
        `@keyframes ${n}-line{0%{opacity:0;transform:scaleX(0) scaleY(1)}${mid}%{opacity:1;transform:scaleX(1) scaleY(.01)}` +
        `${off}%{opacity:1;transform:scaleX(.02) scaleY(.01)}${Math.min(99, off + 6)}%{opacity:0}100%{opacity:0}}`
      );
    }
    case 'vhs-wipe':
      return (
        `@keyframes ${n}-band{0%{transform:translateY(-120%);opacity:0}15%{opacity:.85}85%{opacity:.85}100%{transform:translateY(560%);opacity:0}}` +
        `@keyframes ${n}-tint{0%{opacity:0}50%{opacity:.22}100%{opacity:0}}`
      );
    case 'static-wipe':
      return `@keyframes ${n}-static{0%{opacity:0}40%{opacity:.5}100%{opacity:0}}`;
    case 'fade':
      return `@keyframes ${n}-fade{0%{opacity:0}50%{opacity:.5}100%{opacity:0}}`;
    default:
      return '';
  }
}

function Body({ t }: { t: ActiveTransition }) {
  const { plan, id } = t;
  const n = `da-${id}`;
  const dur = `${plan.durationMs}ms`;
  switch (plan.kind) {
    case 'crt-off-on':
      return (
        <>
          <div
            data-part="cover"
            style={{ ...FILL, background: BLACK, opacity: 0, animation: `${n}-cover ${dur} ease-out forwards` }}
          />
          <div
            data-part="line"
            style={{
              position: 'absolute',
              left: 0,
              right: 0,
              top: '50%',
              height: 120,
              marginTop: -60,
              background: PHOSPHOR,
              boxShadow: `0 0 24px ${PHOSPHOR}`,
              opacity: 0,
              animation: `${n}-line ${dur} ease-in-out forwards`,
            }}
          />
        </>
      );
    case 'vhs-wipe':
      return (
        <>
          <div
            data-part="tint"
            style={{ ...FILL, background: BLACK, opacity: 0, animation: `${n}-tint ${dur} linear forwards` }}
          />
          <div
            data-part="band"
            style={{
              position: 'absolute',
              left: 0,
              right: 0,
              top: 0,
              height: '18%',
              opacity: 0,
              background:
                'repeating-linear-gradient(0deg, rgba(217,203,163,.35) 0 2px, rgba(10,8,6,.55) 2px 4px)',
              animation: `${n}-band ${dur} ease-in-out forwards`,
            }}
          />
        </>
      );
    case 'static-wipe':
      return (
        <div
          data-part="static"
          style={{ ...FILL, backgroundImage: NOISE, opacity: 0, animation: `${n}-static ${dur} ease-out forwards` }}
        />
      );
    case 'fade':
      return (
        <div
          data-part="fade"
          style={{ ...FILL, background: BLACK, opacity: 0, animation: `${n}-fade ${dur} linear forwards` }}
        />
      );
    default:
      return null;
  }
}

export default function TransitionLayer() {
  const active = useTransitionStore((s) => s.active);
  if (!active) return null;
  return (
    <div
      key={active.id}
      data-testid="transition-layer"
      data-kind={active.plan.kind}
      data-duration-ms={active.plan.durationMs}
      aria-hidden="true"
      tabIndex={-1}
      style={ROOT}
    >
      <style>{keyframesFor(active.id, active.plan)}</style>
      <Body t={active} />
    </div>
  );
}
