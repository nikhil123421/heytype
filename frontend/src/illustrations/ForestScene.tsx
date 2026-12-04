import { useId } from 'react';
import { C, Glow, Svg, type ArtProps } from './Art';

/** Deterministic pine row: no randomness, so renders are stable in tests and snapshots. */
function pines(count: number, baseY: number, height: number, seed: number) {
  return Array.from({ length: count }, (_, i) => {
    const x = (i + 0.5) * (680 / count) - 20 + ((i * seed) % 17);
    const h = height * (0.75 + (((i * 7 + seed) % 10) / 10) * 0.5);
    const w = h * 0.34;
    return `${x - w},${baseY} ${x - w * 0.55},${baseY - h * 0.45} ${x - w * 0.8},${baseY - h * 0.45} ${x},${baseY - h} ${x + w * 0.8},${baseY - h * 0.45} ${x + w * 0.55},${baseY - h * 0.45} ${x + w},${baseY}`;
  });
}

/** Three layers of pines under a blood-red moon, with fog bands between layers. */
export default function ForestScene(props: ArtProps) {
  const g = useId();
  return (
    <Svg viewBox="0 0 640 360" grain={0.15} {...props}>
      <defs>
        <Glow id={`${g}a`} color={C.blood} inner={0.6} />
        <linearGradient id={`${g}f`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor={C.bone} stopOpacity="0" />
          <stop offset="1" stopColor={C.bone} stopOpacity=".16" />
        </linearGradient>
      </defs>
      <rect width="640" height="360" fill={C.ink} />
      <rect width="640" height="260" fill={C.maroon} opacity=".55" />
      <circle cx="440" cy="110" r="150" fill={`url(#${g}a)`} />
      <circle cx="440" cy="110" r="42" fill={C.blood} />
      <circle cx="428" cy="100" r="42" fill={C.maroon} opacity=".35" />
      {pines(14, 250, 150, 5).map((p, i) => <polygon key={`b${i}`} points={p} fill={C.surface2} />)}
      <rect y="190" width="640" height="80" fill={`url(#${g}f)`} />
      {pines(10, 290, 210, 3).map((p, i) => <polygon key={`m${i}`} points={p} fill={C.surface1} />)}
      <rect y="240" width="640" height="70" fill={`url(#${g}f)`} />
      {pines(6, 372, 330, 11).map((p, i) => <polygon key={`f${i}`} points={p} fill={C.ink} />)}
      <path d="M0 320C120 300 220 330 340 316S560 300 640 318V360H0Z" fill={C.ink} />
      {/* a lit window far off */}
      <rect x="196" y="232" width="7" height="8" fill={C.amber} />
    </Svg>
  );
}
