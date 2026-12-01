import type { CSSProperties } from 'react';
import { useReducedMotion } from '../../hooks/useReducedMotion';
import { getMotion } from '../../theme/motion';

/** Winner moment, or the NO WINNER state when none was declared (Req 9.2, 9.8, 32.3). */
export default function WinnerAnnouncement({ winnerName }: { winnerName: string | null }) {
  const reduced = useReducedMotion();
  if (winnerName === null) {
    return (
      <div role="status" data-testid="no-winner" className="flex flex-col gap-1">
        <p className="font-mono text-xs uppercase tracking-widest text-ink-secondary">NO WINNER</p>
        <p className="text-2xl text-ink-secondary">No winner this night. The crypt stays silent.</p>
      </div>
    );
  }
  const token = getMotion('winner', reduced);
  const style: CSSProperties =
    token.animation === 'none'
      ? {}
      : { animation: `${token.animation} ${token.durationMs}ms ease-out 1` };
  return (
    <div
      role="status"
      data-testid="winner-announcement"
      data-motion={reduced ? 'static' : 'animated'}
      className="flex flex-col gap-1"
      style={style}
    >
      <p className="font-mono text-xs uppercase tracking-widest text-accent">Winner</p>
      <p className="text-5xl font-semibold tracking-wide text-accent">
        {winnerName}
        <span className="sr-only"> claims the crown!</span>
      </p>
    </div>
  );
}
