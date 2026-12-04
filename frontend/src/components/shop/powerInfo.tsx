import type { ReactElement } from 'react';
import type { Power } from '../../types/domain';

/** Themed display names (Req 32.1, 45.1). */
export const POWER_NAMES: Record<Power, string> = {
  PHANTOM_FINGERS: 'Phantom Fingers',
  SHADOW_FLICKER: 'Shadow Flicker',
  SUDDEN_SHIFT: 'Sudden Shift',
  DOUBLE_TAP_CURSE: 'Double Tap Curse',
  MIRROR_CURSE: 'Mirror Curse',
  BACKSPACE_BAN: 'Backspace Ban',
  EXORCISM: 'Exorcism',
  IRON_WILL: 'Iron Will',
  BLOOD_TAX: 'Blood Tax',
  ADRENALINE_RUSH: 'Adrenaline Rush',
  INVERT_CURSE: 'Invert Curse',
  THE_WATCHER: 'The Watcher',
  THE_VISITOR: 'The Visitor',
};

/** Interim single-stroke glyphs for powers whose final art lands in task 42.2. */
const GLYPHS: Record<Power, string> = {
  PHANTOM_FINGERS: 'M5 21V11a6 6 0 0 1 12 0v10l-2.2-1.6L12.6 21 11 19.4 9.4 21 7.2 19.4zM3 4a8 8 0 0 1 4-2',
  SHADOW_FLICKER: 'M3 12h4M10 12h2M15 12h6M5 7h5M13 7h6M5 17h6M14 17h5',
  SUDDEN_SHIFT: 'M12 20V6M6 12l6-6 6 6M5 20h14',
  DOUBLE_TAP_CURSE: 'M2 17h3l1.5-10 3 12 1.5-2H13M13 17h2l1.5-10 3 12 1.5-2H22M3 21h18',
  MIRROR_CURSE: 'M12 3v18M8 8l-5 4 5 4M16 8l5 4-5 4',
  BACKSPACE_BAN: 'M9 6h12v12H9l-6-6zM12 9l6 6M18 9l-6 6',
  EXORCISM: 'M12 3v18M5 9h14M7 21h10',
  IRON_WILL: 'M12 3l8 3v6c0 5-4 8-8 9-4-1-8-4-8-9V6z',
  BLOOD_TAX: 'M12 3c4 5 6 8 6 11a6 6 0 0 1-12 0c0-3 2-6 6-11z',
  ADRENALINE_RUSH: 'M13 2L5 14h6l-1 8 8-12h-6z',
  INVERT_CURSE: 'M3 12h18M8 8l4-5 4 5M8 16l4 5 4-5',
  THE_WATCHER: 'M2 12s4-6 10-6 10 6 10 6-4 6-10 6-10-6-10-6zM12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6z',
  THE_VISITOR: 'M12 3a4 4 0 0 1 4 4c0 2-1.5 3.5-1.5 5v2l3.5 3v4H6v-4l3.5-3v-2C9.5 10.5 8 9 8 7a4 4 0 0 1 4-4z',
};

const common = {
  viewBox: '0 0 24 24',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 1.6,
  strokeLinecap: 'round' as const,
  strokeLinejoin: 'round' as const,
  'aria-hidden': true,
  focusable: false,
};

/**
 * One distinct icon per Power (Req 32.1), drawn as analog radio-signal glyphs.
 * Shared by other screens; the exports are a stable contract.
 */
export function PowerIcon({ power, className = 'h-8 w-8' }: { power: Power; className?: string }): ReactElement {
  return (
    <svg {...common} className={className} data-testid={`icon-${power}`}>
      <path d={GLYPHS[power]} />
    </svg>
  );
}
