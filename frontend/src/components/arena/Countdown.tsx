/** 3-2-1 countdown derived from the server countdown deadline and the clock offset (Req 7.2). */
import { hud } from '../../copy';
import { useReducedMotion } from '../../hooks/useReducedMotion';
import { serverNowMs } from '../../realtime/clockSync';
import { getMotion } from '../../theme/motion';
import { useNow } from './useNow';

/** Whole seconds left shown as 3, 2, 1 (clamped); null when the deadline is unknown. */
export function countdownDigit(deadlineServerMs: number | null, clientNowMs: number, offsetMs: number): number | null {
  if (deadlineServerMs === null) return null;
  const remainingMs = deadlineServerMs - serverNowMs(clientNowMs, offsetMs);
  return Math.min(3, Math.max(1, Math.ceil(remainingMs / 1000)));
}

/**
 * Countdown in a fixed-height in-flow row above the Passage_Area, so it never
 * covers the text (Req 44.7). Each digit change is a short fade-in; under
 * reduced motion the digit simply changes.
 */
export default function Countdown({
  deadline,
  offsetMs,
}: {
  deadline: number | null;
  offsetMs: number;
}) {
  const now = useNow(100);
  const reduced = useReducedMotion();
  const digit = countdownDigit(deadline, now, offsetMs);
  const token = getMotion('countdown', reduced);
  return (
    <div
      role="timer"
      aria-live="polite"
      aria-label="Race starts in"
      data-testid="countdown"
      className="flex h-10 items-center justify-center gap-4"
    >
      <p className="font-sans text-sm uppercase tracking-[0.3em] text-ash">{hud.countdownLabel}</p>
      <span
        key={digit ?? 'none'}
        data-testid="countdown-digit"
        style={token.animation !== 'none' ? { animation: `${token.animation} ${token.durationMs}ms ease-out` } : undefined}
        className="font-mono text-4xl font-bold tabular-nums leading-none text-bone"
      >
        {digit ?? '…'}
      </span>
    </div>
  );
}
