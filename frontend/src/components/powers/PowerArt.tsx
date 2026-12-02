/**
 * Original inline SVG card art, one cursed item per Power (Req 44.20). Vector only,
 * drawn with currentColor strokes plus a blood fill accent; no raster asset.
 */
import type { ReactElement } from 'react';
import type { Power } from '../../types/domain';

const BLOOD = '#B3121F';

const common = {
  viewBox: '0 0 48 48',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 1.8,
  strokeLinecap: 'round' as const,
  strokeLinejoin: 'round' as const,
  'aria-hidden': true,
  focusable: false,
};

export default function PowerArt({ power, className = 'h-12 w-12' }: { power: Power; className?: string }): ReactElement {
  switch (power) {
    case 'FLIP_CURSE':
      // a hand mirror, shown upside down, cracked across the glass
      return (
        <svg {...common} className={className} data-testid={`art-${power}`}>
          <ellipse cx="24" cy="30" rx="12" ry="14" transform="rotate(180 24 30)" />
          <path d="M24 16V6M20 6h8" />
          <path d="M16 38l7-9 3 4 6-8" stroke={BLOOD} />
        </svg>
      );
    case 'DOUBLE_TAP_CURSE':
      // two coffin nails driven side by side
      return (
        <svg {...common} className={className} data-testid={`art-${power}`}>
          <path d="M14 6h8M18 6v30l2 6" />
          <path d="M26 6h8M30 6v30l2 6" />
          <circle cx="18" cy="40" r="2" fill={BLOOD} stroke="none" />
          <circle cx="30" cy="40" r="2" fill={BLOOD} stroke="none" />
        </svg>
      );
    case 'FOG_OF_FEAR':
      // a lantern whose light is swallowed by drifting haze
      return (
        <svg {...common} className={className} data-testid={`art-${power}`}>
          <path d="M18 8h12M20 8v4h8V8M17 12h14l2 22H15z" />
          <path d="M20 22c2 2 6 2 8 0" stroke={BLOOD} />
          <path d="M6 38c4-3 6 2 10-1s6 2 10-1 6 2 10-1 4 1 6 0" />
          <path d="M8 43c4-2 6 2 10 0s6 2 10 0 6 2 10 0" opacity="0.6" />
        </svg>
      );
    case 'PHANTOM_FINGERS':
      // a pale gloved hand with a ghostly trailing finger
      return (
        <svg {...common} className={className} data-testid={`art-${power}`}>
          <path d="M14 42V24l-2-6M14 24V12M20 24V8M26 24V10M32 24V14l2 12v8a4 4 0 0 1-4 4H18a4 4 0 0 1-4-4" />
          <path d="M38 14c2 4 2 8 0 12" strokeDasharray="2 3" opacity="0.6" />
          <circle cx="32" cy="12" r="1.8" fill={BLOOD} stroke="none" />
        </svg>
      );
  }
}
