import type { MatchHistoryEntry } from '../../types/domain';

const W = 320;
const H = 56;
const PAD = 6;

/** Points are the real WPM values of the given matches, oldest first. Null WPM is skipped. */
export function wpmSeries(matches: MatchHistoryEntry[]): number[] {
  return matches
    .filter((m) => m.wpm !== null && m.wpm !== undefined)
    .slice()
    .sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime())
    .map((m) => m.wpm as number);
}

/** Inline SVG sparkline of WPM over recent matches. Hidden with fewer than 2 points. */
export default function WpmSparkline({ matches }: { matches: MatchHistoryEntry[] }) {
  const series = wpmSeries(matches);
  if (series.length < 2) return null;
  const min = Math.min(...series);
  const max = Math.max(...series);
  const span = max - min || 1;
  const pts = series.map((v, i) => {
    const x = PAD + (i * (W - 2 * PAD)) / (series.length - 1);
    const y = H - PAD - ((v - min) / span) * (H - 2 * PAD);
    return [x, y] as const;
  });
  const last = pts[pts.length - 1];
  const desc = `WPM over your last ${series.length} races, oldest to newest: from ${series[0].toFixed(1)} to ${series[
    series.length - 1
  ].toFixed(1)}, low ${min.toFixed(1)}, high ${max.toFixed(1)}.`;
  return (
    <figure className="w-full">
      <figcaption className="mb-2 flex items-baseline justify-between font-mono text-xs tracking-widest text-ink-secondary">
        <span>NET WPM TREND</span>
        <span className="tabular-nums">
          {min.toFixed(1)}–{max.toFixed(1)}
        </span>
      </figcaption>
      <svg
        role="img"
        aria-labelledby="wpm-trend-title"
        aria-describedby="wpm-trend-desc"
        viewBox={`0 0 ${W} ${H}`}
        className="h-14 w-full max-w-md text-accent"
        preserveAspectRatio="none"
      >
        <title id="wpm-trend-title">WPM trend</title>
        <desc id="wpm-trend-desc">{desc}</desc>
        <polyline
          data-testid="wpm-sparkline-line"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.5"
          vectorEffect="non-scaling-stroke"
          points={pts.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(' ')}
        />
        <circle cx={last[0]} cy={last[1]} r="2.5" fill="currentColor" />
      </svg>
    </figure>
  );
}
