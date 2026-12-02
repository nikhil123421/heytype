import type { ReactElement } from 'react';
import PowerArt from '../powers/PowerArt';
import type { Power } from '../../types/domain';

/**
 * Large relic illustration: the shared per-Power SVG (task 25.2) on a dark dais with a faint
 * blood halo. Decorative; the Power name is the card heading.
 */
export default function RelicArt({ power }: { power: Power }): ReactElement {
  return (
    <div
      className="relative flex h-36 items-center justify-center overflow-hidden bg-surface-3 text-bone"
      data-testid={`relic-${power}`}
    >
      <span
        aria-hidden="true"
        className="absolute h-32 w-32 rounded-full bg-maroon opacity-60"
        style={{ filter: 'blur(14px)' }}
      />
      <PowerArt power={power} className="relative h-28 w-28" />
    </div>
  );
}
