import { useId } from 'react';
import { C, Glow, Svg, type ArtProps } from './Art';
import { EMBLEM_GEOMETRY } from './EmblemMark';

/** A shut house door at night: blood light under the sill, a hex knocker echoing the emblem. */
export default function HouseDoor(props: ArtProps) {
  const g = useId();
  return (
    <Svg viewBox="0 0 640 360" grain={0.14} {...props}>
      <defs>
        <Glow id={`${g}a`} color={C.blood} inner={0.55} />
        <Glow id={`${g}b`} color={C.amber} inner={0.5} />
      </defs>
      <rect width="640" height="360" fill={C.ink} />
      {/* clapboard wall */}
      <rect y="40" width="640" height="320" fill={C.surface1} />
      {Array.from({ length: 11 }, (_, i) => (
        <rect key={i} y={50 + i * 30} width="640" height="2.5" fill={C.ink} opacity=".7" />
      ))}
      {/* gable and roof shadow */}
      <polygon points="0,40 320,-40 640,40" fill={C.ink} />
      <polygon points="0,40 320,-30 640,40 640,52 0,52" fill={C.maroon} opacity=".55" />
      {/* lit window, upper left */}
      <circle cx="120" cy="150" r="70" fill={`url(#${g}b)`} />
      <rect x="92" y="118" width="56" height="64" fill={C.surface3} />
      <rect x="96" y="122" width="48" height="56" fill={C.amber} opacity=".72" />
      <path d="M120 122v56M96 150h48" stroke={C.ink} strokeWidth="4" />
      {/* door glow and frame */}
      <ellipse cx="400" cy="340" rx="190" ry="60" fill={`url(#${g}a)`} />
      <rect x="318" y="78" width="164" height="262" fill={C.ink} />
      <rect x="328" y="88" width="144" height="252" fill={C.surface3} />
      <rect x="342" y="104" width="52" height="96" fill={C.surface2} />
      <rect x="406" y="104" width="52" height="96" fill={C.surface2} />
      <rect x="342" y="214" width="52" height="108" fill={C.surface2} />
      <rect x="406" y="214" width="52" height="108" fill={C.surface2} />
      <rect x="328" y="338" width="144" height="4" fill={C.blood} />
      {/* hex knocker with eye slot */}
      <polygon points="400,148 420,160 420,184 400,196 380,184 380,160" fill={C.blood} />
      <path d={EMBLEM_GEOMETRY.eye} fill={C.ink} transform="translate(400 172) scale(.6) translate(-32 -32)" />
      {/* steps and ground */}
      <rect x="298" y="340" width="204" height="10" fill={C.surface2} />
      <rect x="278" y="350" width="244" height="10" fill={C.surface1} />
      <rect width="640" height="360" fill={C.ink} opacity=".25" />
    </Svg>
  );
}

