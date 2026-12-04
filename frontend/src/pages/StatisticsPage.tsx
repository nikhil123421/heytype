import { useEffect, useState } from 'react';
import { ApiError } from '../api/client';
import { getMatches, getStats } from '../api/stats';
import { InkBleed } from '../components/kit';
import GuestArchive from '../components/stats/GuestArchive';
import { useAppStore } from '../state/store';
import { archive as t } from '../copy';
import EmptyState from '../components/stats/EmptyState';
import MatchHistoryTable from '../components/stats/MatchHistoryTable';
import StatsSummary from '../components/stats/StatsSummary';
import WpmTrend from '../components/stats/WpmTrend';
import type { MatchHistoryEntry, StatsBody } from '../types/domain';

const LIMIT = 20;

type Loaded = { stats: StatsBody; matches: MatchHistoryEntry[] };

/** ARCHIVE: Statistics_Screen (Req 30.1, 30.2, 30.4, 44.23). Navigation is provided by the app shell. */
export default function StatisticsPage() {
  const [data, setData] = useState<Loaded | null>(null);
  const [error, setError] = useState<string | null>(null);
  const isGuest = useAppStore((s) => s.session.account === 'guest');

  useEffect(() => {
    if (isGuest) return;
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
              : t.failed,
          );
      });
    return () => {
      alive = false;
    };
  }, [isGuest]);

  return (
    <main className="mx-auto flex min-h-screen w-full min-w-0 max-w-5xl flex-col gap-8 p-8">
      <header className="border-b border-maroon pb-4">
        <p className="font-sans text-xs uppercase tracking-widest text-ash">{t.kicker}</p>
        <InkBleed as="h1" className="font-display text-5xl tracking-wide text-bone">{t.heading}</InkBleed>
      </header>
      {isGuest ? (
        <GuestArchive />
      ) : error ? (
        <p role="alert" className="border border-blood-text p-4 text-blood-text">
          {error}
        </p>
      ) : !data ? (
        <p role="status" className="font-mono text-sm tracking-widest text-ash">
          {t.loading}
        </p>
      ) : (
        <>
          <StatsSummary stats={data.stats} />
          {data.matches.length === 0 ? (
            <EmptyState />
          ) : (
            <>
              <WpmTrend matches={data.matches} />
              <MatchHistoryTable matches={data.matches} />
            </>
          )}
        </>
      )}
    </main>
  );
}
