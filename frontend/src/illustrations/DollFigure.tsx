import { useId } from 'react';
import { C, Glow, Svg, type ArtProps } from './Art';

/** A seated porcelain doll on a shelf: stitched mouth, button eyes, one cracked. */
export default function DollFigure(props: ArtProps) {
  const g = useId();
  return (
    <Svg viewBox="0 0 640 360" grain={0.15} {...props}>
      <defs>
        <Glow id={`${g}a`} color={C.amber} inner={0.35} />
      </defs>
      <rect width="640" height="360" fill={C.surface1} />
      <rect width="640" height="360" fill={C.maroon} opacity=".4" />
      <circle cx="320" cy="150" r="190" fill={`url(#${g}a)`} />
      {/* shelf */}
      <rect y="292" width="640" height="68" fill={C.ink} />
      <rect y="288" width="640" height="6" fill={C.surface3} />
      {/* dress and limbs */}
      <path d="M270 296l22-100h56l22 100Z" fill={C.blood} />
      <path d="M292 196h56v14h-56Z" fill={C.maroon} />
      <path d="M292 204l-52 52M348 204l52 52" stroke={C.bone} strokeOpacity=".8" strokeWidth="12" strokeLinecap="round" />
      <path d="M296 296v28M344 296v28" stroke={C.bone} strokeOpacity=".8" strokeWidth="12" strokeLinecap="round" />
      {/* hair */}
      <circle cx="320" cy="124" r="62" fill={C.ink} />
      <circle cx="252" cy="154" r="20" fill={C.ink} />
      <circle cx="388" cy="154" r="20" fill={C.ink} />
      {/* head */}
      <ellipse cx="320" cy="138" rx="50" ry="56" fill={C.bone} opacity=".92" />
      <path d="M270 112c24-6 76-6 100 0c-8-26-30-40-50-40s-42 14-50 40Z" fill={C.ink} />
      <circle cx="300" cy="136" r="9" fill={C.ink} />
      <circle cx="340" cy="136" r="9" fill={C.ink} />
      <path d="M336 128l8 16M340 130l-3 6" stroke={C.bone} strokeWidth="1.4" />
      <circle cx="297" cy="133" r="2.2" fill={C.amber} />
      {/* blush and stitched mouth */}
      <circle cx="288" cy="156" r="7" fill={C.blood} opacity=".5" />
      <circle cx="352" cy="156" r="7" fill={C.blood} opacity=".5" />
      <path d="M298 170q22 10 44 0" fill="none" stroke={C.maroon} strokeWidth="2.4" />
      {[304, 312, 320, 328, 336].map((x) => <path key={x} d={`M${x} 166v10`} stroke={C.maroon} strokeWidth="1.6" />)}
      {/* hairline crack */}
      <path d="M356 94l-6 22l8 14l-7 20" fill="none" stroke={C.ink} strokeOpacity=".6" strokeWidth="1.2" />
      <rect width="640" height="360" fill={C.ink} opacity=".2" />
    </Svg>
  );
}
