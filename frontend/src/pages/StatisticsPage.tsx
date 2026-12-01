import { useEffect, useState } from 'react';
import { ApiError } from '../api/client';
import { getMatches, getStats } from '../api/stats';
import EmptyState from '../components/stats/EmptyState';
import MatchHistoryTable from '../components/stats/MatchHistoryTable';
import StatsSummary from '../components/stats/StatsSummary';
import WpmSparkline from '../components/stats/WpmSparkline';
import type { MatchHistoryEntry, StatsBody } from '../types/domain';

const LIMIT = 20;

type Loaded = { stats: StatsBody; matches: MatchHistoryEntry[] };

/** ARCHIVE: Statistics_Screen (Req 30.1, 30.2, 30.4). Navigation is provided by the app shell. */
export default function StatisticsPage() {
  const [data, setData] = useState<Loaded | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    Promise.all([getStats(), getMatches(LIMIT)])
      .then(([stats, m]) => {
        if (alive) setData({ stats, matches: m.matches.slice(0, LIMIT) });
      })
      .catch((e: unknown) => {
        if (alive)
          setError(
            e instanceof ApiError
              ? e.message
              : 'The archive could not be recovered. Try again shortly.',
          );
      });
    return () => {
      alive = false;
    };
  }, []);

  return (
    <main className="mx-auto flex w-full max-w-5xl flex-col gap-8 px-4 py-8 sm:px-8">
      <header>
        <p className="font-mono text-xs tracking-widest text-ink-secondary">RECOVERED BROADCAST RECORDS</p>
        <h1 className="mt-1 text-4xl font-bold text-ink">ARCHIVE</h1>
      </header>
      {error ? (
        <p role="alert" className="border border-danger p-4 text-danger">
          {error}
        </p>
      ) : !data ? (
        <p role="status" className="font-mono text-sm tracking-widest text-ink-secondary">
          RECOVERING RECORDS…
        </p>
      ) : (
        <>
          <StatsSummary stats={data.stats} />
          {data.matches.length === 0 ? (
            <EmptyState />
          ) : (
            <>
              <WpmSparkline matches={data.matches} />
              <MatchHistoryTable matches={data.matches} />
            </>
          )}
        </>
      )}
    </main>
  );
}
