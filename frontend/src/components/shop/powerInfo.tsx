import type { ReactElement } from 'react';
import type { Power } from '../../types/domain';

/** Themed display names (Req 32.1). */
export const POWER_NAMES: Record<Power, string> = {
  FLIP_CURSE: 'Flip Curse',
  DOUBLE_TAP_CURSE: 'Double Tap Curse',
  FOG_OF_FEAR: 'Fog of Fear',
  PHANTOM_FINGERS: 'Phantom Fingers',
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
  switch (power) {
    case 'FLIP_CURSE':
      // waveform with its mirror image inverted below a baseline
      return (
        <svg {...common} className={className} data-testid={`icon-${power}`}>
          <path d="M2 8c2-5 3.5-5 5 0s3 5 5 0 3.5-5 5 0 2 3 3 0" />
          <path d="M2 12h20" strokeDasharray="1.5 2.5" />
          <path d="M2 16c2 5 3.5 5 5 0s3-5 5 0 3.5 5 5 0 2-3 3 0" />
        </svg>
      );
    case 'DOUBLE_TAP_CURSE':
      // two identical pulses in a row
      return (
        <svg {...common} className={className} data-testid={`icon-${power}`}>
          <path d="M2 17h3l1.5-10 3 12 1.5-2H13" />
          <path d="M13 17h2l1.5-10 3 12 1.5-2H22" />
          <path d="M3 21h18" opacity="0.6" />
        </svg>
      );
    case 'FOG_OF_FEAR':
      // static haze: stacked broken scan lines
      return (
        <svg {...common} className={className} data-testid={`icon-${power}`}>
          <path d="M3 6h7M13 6h8" />
          <path d="M5 10h5M12 10h3M17 10h2" />
          <path d="M3 14h3M8 14h8M18 14h3" />
          <path d="M6 18h6M15 18h5" />
        </svg>
      );
    case 'PHANTOM_FINGERS':
      // ghost silhouette emitting a faint signal arc
      return (
        <svg {...common} className={className} data-testid={`icon-${power}`}>
          <path d="M5 21V11a6 6 0 0 1 12 0v10l-2.2-1.6L12.6 21 11 19.4 9.4 21 7.2 19.4z" transform="translate(1 1)" />
          <circle cx="10" cy="12" r="0.9" />
          <circle cx="14" cy="12" r="0.9" />
          <path d="M3 4a8 8 0 0 1 4-2" opacity="0.6" />
        </svg>
      );
  }
}
