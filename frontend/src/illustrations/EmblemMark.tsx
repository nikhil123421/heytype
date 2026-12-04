import { C, Svg, type ArtProps } from './Art';

/**
 * Signature HEYTYPE mark: a hexagonal typewriter keycap whose legend is a
 * watching eye with a keyhole for a pupil. Geometry is shared with
 * public/favicon.svg (checked by a unit test).
 */
export const EMBLEM_GEOMETRY = {
  outer: '32,2.5 57.6,17.25 57.6,46.75 32,61.5 6.4,46.75 6.4,17.25',
  inner: '32,8.5 52.4,20.25 52.4,43.75 32,55.5 11.6,43.75 11.6,20.25',
  eye: 'M16 32Q32 17 48 32Q32 47 16 32Z',
  keyhole: 'M32 28.6a2.5 2.5 0 1 1 0 5a2.5 2.5 0 1 1 0-5ZM30.9 33.2h2.2l.9 4.1h-4Z',
} as const;

export default function EmblemMark({ className, title }: ArtProps) {
  return (
    <Svg viewBox="0 0 64 64" className={className} title={title} preserveAspectRatio="xMidYMid meet">
      <polygon points={EMBLEM_GEOMETRY.outer} fill={C.blood} />
      <polygon points={EMBLEM_GEOMETRY.inner} fill={C.ink} stroke={C.maroon} strokeWidth="1.5" strokeLinejoin="round" />
      {/* keycap bevel: lit upper-left edges */}
      <polyline points="11.6,43.75 11.6,20.25 32,8.5 52.4,20.25" fill="none" stroke={C.bone} strokeOpacity=".28" strokeWidth="1.2" />
      {/* lashes: three key strikes above the eye */}
      <path d="M24.5 22.5l-1.8-3.2M32 20.5v-3.8M39.5 22.5l1.8-3.2" stroke={C.bone} strokeWidth="1.6" strokeLinecap="round" />
      <path d={EMBLEM_GEOMETRY.eye} fill={C.bone} />
      <circle cx="32" cy="32" r="6.4" fill={C.ink} />
      <path d={EMBLEM_GEOMETRY.keyhole} fill={C.bone} />
      {/* sliver under the keycap */}
      <path d="M17 49.5l15 8.7l15-8.7" fill="none" stroke={C.maroon} strokeWidth="1.4" strokeLinecap="round" />
    </Svg>
  );
}

