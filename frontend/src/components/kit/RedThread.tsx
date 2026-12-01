export interface ThreadPoint {
  x: number;
  y: number;
}

export interface RedThreadProps {
  points: ReadonlyArray<ThreadPoint>;
  width?: number;
  height?: number;
  /** Draw a pin at each point. */
  pins?: boolean;
  className?: string;
  /** Accessible name when the thread carries information. Omit for decoration. */
  label?: string;
}

/** Thin red line through points, evidence-board style. */
export default function RedThread({
  points,
  width = 300,
  height = 100,
  pins = true,
  className = '',
  label,
}: RedThreadProps) {
  const d = points.map((p, i) => `${i === 0 ? 'M' : 'L'}${p.x} ${p.y}`).join(' ');
  const a11y = label ? { role: 'img' as const, 'aria-label': label } : { 'aria-hidden': true as const };
  return (
    <svg
      data-testid="red-thread"
      focusable="false"
      viewBox={`0 0 ${width} ${height}`}
      className={`w-full ${className}`}
      {...a11y}
    >
      {points.length > 1 ? (
        <path d={d} fill="none" stroke="#B3121F" strokeWidth="1.5" strokeLinejoin="round" strokeLinecap="round" />
      ) : null}
      {pins
        ? points.map((p, i) => <circle key={i} cx={p.x} cy={p.y} r="3" fill="#B3121F" />)
        : null}
    </svg>
  );
}
