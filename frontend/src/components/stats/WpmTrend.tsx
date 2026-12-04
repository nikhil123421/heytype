import type { MatchHistoryEntry } from '../../types/domain';
import { RedThread } from '../kit';
import { archive as t } from '../../copy';
import type { ThreadPoint } from '../kit/RedThread';

const W = 600;
const H = 140;
const PAD = 16;

/**
 * Net WPM of the FINISHED rows, oldest first (Req 43.18). DNF rows and rows without a WPM are
 * never part of the trend.
 */
export function wpmSeries(matches: MatchHistoryEntry[]): number[] {
  return matches
    .filter((m) => m.result === 'FINISHED' && m.wpm !== null && m.wpm !== undefined)
    .slice()
    .sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime())
    .map((m) => m.wpm as number);
}

/** Pin positions for a series inside the W x H viewBox (higher WPM is higher on the board). */
export function threadPoints(series: number[]): ThreadPoint[] {
  const min = Math.min(...series);
  const span = Math.max(...series) - min || 1;
  return series.map((v, i) => ({
    x: series.length === 1 ? W / 2 : PAD + (i * (W - 2 * PAD)) / (series.length - 1),
    y: H - PAD - ((v - min) / span) * (H - 2 * PAD),
  }));
}

/** WPM trend as a red thread pinned through the FINISHED races. Hidden with fewer than 2 points. */
export default function WpmTrend({ matches }: { matches: MatchHistoryEntry[] }) {
  const series = wpmSeries(matches);
  if (series.length < 2) return null;
  const min = Math.min(...series);
  const max = Math.max(...series);
  const first = series[0];
  const last = series[series.length - 1];
  const desc = `Net WPM over your last ${series.length} finished races, oldest to newest: from ${first.toFixed(1)} to ${last.toFixed(1)}, low ${min.toFixed(1)}, high ${max.toFixed(1)}.`;
  return (
    <figure className="w-full" data-testid="wpm-trend">
      <figcaption className="mb-2 flex items-baseline justify-between font-sans text-xs uppercase tracking-widest text-ash">
        <span>{t.trendCaption}</span>
        <span className="font-mono tabular-nums">
          {min.toFixed(1)} to {max.toFixed(1)}
        </span>
      </figcaption>
      <div className="bg-surface-2 px-4 py-3">
        <RedThread points={threadPoints(series)} width={W} height={H} label="WPM trend" className="h-36" />
      </div>
      <p data-testid="wpm-trend-desc" className="mt-2 font-sans text-xs text-ash">
        {desc}
      </p>
    </figure>
  );
}
