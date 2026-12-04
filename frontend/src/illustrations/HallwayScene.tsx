import { useId } from 'react';
import { C, Glow, Svg, type ArtProps } from './Art';

/** One-point-perspective corridor with receding door frames and a blood-red light at the far end. */
export default function HallwayScene(props: ArtProps) {
  const g = useId();
  const vp = { x: 320, y: 168 };
  // Door frames on both walls, shrinking toward the vanishing point.
  const frames = [0, 1, 2, 3].map((i) => {
    const s = 1 / (1 + i * 0.75);
    const half = 150 * s + 20;
    return { i, s, x: vp.x - half, top: vp.y - 120 * s, h: 190 * s, w: 46 * s };
  });
  return (
    <Svg viewBox="0 0 640 360" grain={0.16} {...props}>
      <defs>
        <Glow id={`${g}a`} color={C.blood} inner={0.85} />
        <Glow id={`${g}b`} color={C.amber} inner={0.4} />
      </defs>
      <rect width="640" height="360" fill={C.ink} />
      {/* ceiling, floor, side walls */}
      <polygon points="0,0 640,0 380,128 260,128" fill={C.surface1} />
      <polygon points="0,360 640,360 380,208 260,208" fill={C.surface2} />
      <polygon points="0,0 260,128 260,208 0,360" fill={C.surface1} />
      <polygon points="640,0 380,128 380,208 640,360" fill={C.surface2} />
      {/* floor planks converge on the vanishing point */}
      {[-300, -150, -60, 60, 150, 300].map((dx) => (
        <line key={dx} x1={vp.x + dx * 0.25} y1="208" x2={vp.x + dx * 2.4} y2="360" stroke={C.ink} strokeWidth="2" opacity=".7" />
      ))}
      {/* far end */}
      <rect x="260" y="128" width="120" height="80" fill={C.maroon} />
      <ellipse cx="320" cy="168" rx="150" ry="110" fill={`url(#${g}a)`} />
      <rect x="296" y="144" width="48" height="64" fill={C.blood} />
      {/* door frames, left and right */}
      {frames.map(({ i, s, x, top, h, w }) => {
        const y = top + (vp.y - top) * 0.1;
        return (
          <g key={i} opacity={0.55 + 0.45 * s}>
            <rect x={x} y={y} width={w} height={h} fill={C.ink} />
            <rect x={x + 4 * s} y={y + 6 * s} width={w - 8 * s} height={h - 6 * s} fill={C.surface3} />
            <rect x={2 * vp.x - x - w} y={y} width={w} height={h} fill={C.ink} />
            <rect x={2 * vp.x - x - w + 4 * s} y={y + 6 * s} width={w - 8 * s} height={h - 6 * s} fill={C.surface3} />
          </g>
        );
      })}
      {/* hanging lamp */}
      <circle cx="320" cy="14" r="90" fill={`url(#${g}b)`} />
      <line x1="320" y1="0" x2="320" y2="28" stroke={C.ash} strokeWidth="2" />
      <polygon points="308,34 332,34 326,26 314,26" fill={C.amber} />
      <rect width="640" height="360" fill={C.ink} opacity=".3" />
    </Svg>
  );
}
