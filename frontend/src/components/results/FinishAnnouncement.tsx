import type { CSSProperties } from 'react';
import { useReducedMotion } from '../../hooks/useReducedMotion';
import { getMotion } from '../../theme/motion';

/** Finish cue for the local player (Req 32.3); flash is replaced by a fade under reduced motion. */
export default function FinishAnnouncement({ finished }: { finished: boolean }) {
  const reduced = useReducedMotion();
  const token = getMotion('flash', reduced);
  const style: CSSProperties = { animation: `${token.animation} ${token.durationMs}ms ease-out 1` };
  return (
    <p
      role="status"
      data-testid="finish-announcement"
      data-motion={reduced ? 'static' : 'animated'}
      className="text-xl text-bone"
      style={style}
    >
      {finished ? 'You held the line until the clock ran out.' : 'You left the broadcast early. Your spirit lingers.'}
    </p>
  );
}
