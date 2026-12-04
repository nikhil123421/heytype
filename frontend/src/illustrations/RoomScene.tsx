import { useId } from 'react';
import { C, Glow, Svg, type ArtProps } from './Art';

/** A bare room under one swinging-bulb cone: desk, typewriter keys, a chair and a barred window. */
export default function RoomScene(props: ArtProps) {
  const g = useId();
  return (
    <Svg viewBox="0 0 640 360" grain={0.15} {...props}>
      <defs>
        <Glow id={`${g}a`} color={C.amber} inner={0.5} />
        <linearGradient id={`${g}c`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor={C.amber} stopOpacity=".34" />
          <stop offset="1" stopColor={C.amber} stopOpacity="0" />
        </linearGradient>
      </defs>
      <rect width="640" height="360" fill={C.maroon} />
      <rect width="640" height="360" fill={C.ink} opacity=".45" />
      <rect y="262" width="640" height="98" fill={C.surface1} />
      <rect y="258" width="640" height="5" fill={C.ink} />
      {/* barred window */}
      <rect x="64" y="64" width="110" height="130" fill={C.ink} />
      <rect x="72" y="72" width="94" height="114" fill={C.blood} opacity=".5" />
      {[100, 119, 138].map((x) => <rect key={x} x={x} y="72" width="4" height="114" fill={C.ink} />)}
      <rect x="72" y="126" width="94" height="4" fill={C.ink} />
      {/* bulb and light cone */}
      <line x1="360" y1="0" x2="360" y2="64" stroke={C.ash} strokeWidth="2" />
      <polygon points="360,70 190,300 540,300" fill={`url(#${g}c)`} />
      <circle cx="360" cy="72" r="70" fill={`url(#${g}a)`} />
      <circle cx="360" cy="72" r="9" fill={C.amber} />
      {/* desk */}
      <rect x="250" y="226" width="220" height="12" fill={C.surface3} />
      <rect x="262" y="238" width="10" height="76" fill={C.surface2} />
      <rect x="448" y="238" width="10" height="76" fill={C.surface2} />
      {/* typewriter with hex keys */}
      <rect x="294" y="198" width="132" height="28" fill={C.ink} />
      <rect x="310" y="178" width="100" height="20" fill={C.surface2} />
      {[318, 340, 362, 384].map((x) => (
        <polygon key={x} points={`${x},204 ${x + 7},200 ${x + 14},204 ${x + 14},212 ${x + 7},216 ${x},212`} fill={C.bone} opacity=".85" />
      ))}
      <rect x="326" y="168" width="68" height="14" fill={C.bone} opacity=".9" />
      {/* chair */}
      <rect x="170" y="206" width="12" height="108" fill={C.ink} />
      <rect x="170" y="268" width="68" height="10" fill={C.ink} />
      <rect x="228" y="278" width="9" height="36" fill={C.ink} />
      {/* rug */}
      <ellipse cx="360" cy="326" rx="170" ry="20" fill={C.blood} opacity=".4" />
    </Svg>
  );
}
