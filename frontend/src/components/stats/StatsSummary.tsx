import type { StatsBody } from '../../types/domain';

const one = (n: number): string => n.toFixed(1);

/** Lifetime statistics as compact stat blocks (Req 30.1, 32.9). */
export default function StatsSummary({ stats }: { stats: StatsBody }) {
  const items: Array<[string, string]> = [
    ['Total races', String(stats.matches_played)],
    ['Wins', String(stats.wins)],
    ['Win rate', `${one(stats.win_rate)}%`],
    ['Best net WPM', one(stats.best_wpm)],
    ['Average net WPM', one(stats.average_wpm)],
    ['Average accuracy', `${one(stats.average_accuracy)}%`],
    ['Coins earned', String(stats.total_coins_earned)],
  ];
  return (
    <section className="w-full" aria-labelledby="race-records-label">
      <h2 id="race-records-label" className="mb-3 font-mono text-xs tracking-widest text-ink-secondary">
        RACE RECORDS
      </h2>
      <p className="mb-3 text-xs text-ink-secondary">Net WPM: correct characters over 2-minute timed matches.</p>
      <dl
        aria-label="Lifetime statistics"
        className="relative grid grid-cols-2 gap-px border border-line bg-line sm:grid-cols-4"
      >
        <span aria-hidden="true" className="absolute -left-px -top-px h-3 w-3 border-l-2 border-t-2 border-accent" />
        <span aria-hidden="true" className="absolute -bottom-px -right-px h-3 w-3 border-b-2 border-r-2 border-accent" />
        {items.map(([label, value]) => (
          <div key={label} className="bg-surface px-4 py-3">
            <dt className="text-xs uppercase tracking-wider text-ink-secondary">{label}</dt>
            <dd className="mt-1 font-mono text-2xl tabular-nums text-ink">{value}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
