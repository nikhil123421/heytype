/**
 * Original inline SVG card art, one cursed item per Power (Req 44.20). Vector only,
 * drawn with currentColor strokes plus a blood fill accent; no raster asset.
 * Final art for the ten-Power roster lands in task 42.2; the strokes here are interim.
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

const ART: Record<Power, string> = {
  // a pale gloved hand with a ghostly trailing finger
  PHANTOM_FINGERS:
    'M14 42V24l-2-6M14 24V12M20 24V8M26 24V10M32 24V14l2 12v8a4 4 0 0 1-4 4H18a4 4 0 0 1-4-4M38 14c2 4 2 8 0 12',
  SHADOW_FLICKER: 'M8 14h10M24 14h4M32 14h8M10 22h8M24 22h14M8 30h12M26 30h10',
  SUDDEN_SHIFT: 'M24 38V10M14 20l10-10 10 10M10 38h28',
  // two coffin nails driven side by side
  DOUBLE_TAP_CURSE: 'M14 6h8M18 6v30l2 6M26 6h8M30 6v30l2 6',
  MIRROR_CURSE: 'M24 6v36M16 16L6 24l10 8M32 16l10 8-10 8',
  BACKSPACE_BAN: 'M18 12h24v24H18L6 24zM24 18l12 12M36 18L24 30',
  EXORCISM: 'M24 6v36M10 18h28M14 42h20',
  IRON_WILL: 'M24 6l16 6v12c0 10-8 16-16 18-8-2-16-8-16-18V12z',
  BLOOD_TAX: 'M24 6c8 10 12 16 12 22a12 12 0 0 1-24 0c0-6 4-12 12-22z',
  ADRENALINE_RUSH: 'M27 4L10 28h12l-2 16 18-26H26z',
};

export default function PowerArt({ power, className = 'h-12 w-12' }: { power: Power; className?: string }): ReactElement {
  return (
    <svg {...common} className={className} data-testid={`art-${power}`}>
      <path d={ART[power]} />
      <circle cx="24" cy="44" r="1.8" fill={BLOOD} stroke="none" />
    </svg>
  );
}
