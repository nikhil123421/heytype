import { useId } from 'react';
import { C, Glow, Svg, type ArtProps } from './Art';

/** A backlit figure in a doorway: ink body, thin bone rim light, blood glow behind. */
export default function SilhouetteFigure(props: ArtProps) {
  const g = useId();
  return (
    <Svg viewBox="0 0 640 360" grain={0.14} {...props}>
      <defs>
        <Glow id={`${g}a`} color={C.blood} inner={0.8} />
      </defs>
      <rect width="640" height="360" fill={C.surface1} />
      {/* doorway */}
      <rect x="205" y="0" width="230" height="360" fill={C.maroon} />
      <ellipse cx="320" cy="190" rx="170" ry="210" fill={`url(#${g}a)`} />
      <rect x="205" y="0" width="230" height="360" fill="none" stroke={C.ink} strokeWidth="18" />
      {/* floor streak */}
      <polygon points="270,360 370,360 420,330 220,330" fill={C.blood} opacity=".35" />
      {/* figure */}
      <g>
        <path
          d="M320 96c-24 0-36 18-36 40c0 16 8 30 18 36v10c-38 8-62 28-62 58v120h160V240c0-30-24-50-62-58v-10c10-6 18-20 18-36c0-22-12-40-36-40Z"
          fill={C.ink}
        />
        <path d="M284 136c0-22 12-40 36-40s36 18 36 40" fill="none" stroke={C.bone} strokeOpacity=".4" strokeWidth="1.6" />
        <path d="M258 240c-4 30-6 70-6 120M382 240c4 30 6 70 6 120" stroke={C.bone} strokeOpacity=".22" strokeWidth="1.4" fill="none" />
      </g>
      <rect width="640" height="360" fill={C.ink} opacity=".15" />
    </Svg>
  );
}
