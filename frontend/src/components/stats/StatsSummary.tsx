import type { StatsBody } from '../../types/domain';
import { archive as t } from '../../copy';
import { TornPanel } from '../kit';

const one = (n: number): string => n.toFixed(1);
const TILTS = [-0.8, 0.6, -0.4, 0.9, -0.6, 0.5, -0.9];

/** Lifetime statistics pinned to the board as case notes (Req 30.1, 44.23). */
export default function StatsSummary({ stats }: { stats: StatsBody }) {
  const items: Array<[string, string]> = [
    [t.totals.races, String(stats.matches_played)],
    [t.totals.wins, String(stats.wins)],
    [t.totals.winRate, `${one(stats.win_rate)}%`],
    [t.totals.bestWpm, one(stats.best_wpm)],
    [t.totals.averageWpm, one(stats.average_wpm)],
    [t.totals.averageAccuracy, `${one(stats.average_accuracy)}%`],
    [t.totals.coinsEarned, String(stats.total_coins_earned)],
  ];
  const aiItems: Array<[string, string]> = [
    [t.aiRaces, String(stats.ai_matches_played ?? 0)],
    [t.aiWins, String(stats.ai_wins ?? 0)],
  ];
  return (
    <section className="w-full" aria-labelledby="race-records-label">
      <h2 id="race-records-label" className="mb-3 font-sans text-xs uppercase tracking-widest text-ash">
        {t.totalsHeading}
      </h2>
      <p className="mb-4 font-sans text-xs text-ash">{t.netWpmNote}</p>
      <dl aria-label={t.totalsLabel} className="grid grid-cols-2 gap-4 pb-3 sm:grid-cols-4">
        {items.map(([label, value], i) => (
          <TornPanel
            key={label}
            className="relative px-4 pb-4 pt-5"
            style={{ transform: `rotate(${TILTS[i % TILTS.length]}deg)` }}
          >
            <span aria-hidden="true" className="absolute left-1/2 top-1.5 h-2.5 w-2.5 -translate-x-1/2 rounded-full bg-blood" />
            <dt className="font-sans text-xs uppercase tracking-wider text-ash">{label}</dt>
            <dd className="mt-1 font-mono text-2xl tabular-nums text-bone">{value}</dd>
          </TornPanel>
        ))}
      </dl>
      <dl aria-label={t.aiRaces} data-testid="ai-stats" className="flex gap-6 font-mono text-sm text-ash">
        {aiItems.map(([label, value]) => (
          <div key={label} className="flex gap-2">
            <dt>{label}</dt>
            <dd className="tabular-nums text-bone">{value}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
