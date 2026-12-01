import { useCallback, useState } from 'react';
import { getMatches } from '../api/stats';
import FinishAnnouncement from '../components/results/FinishAnnouncement';
import ResultsTable, { CappedMarker } from '../components/results/ResultsTable';
import { formatDuration } from '../components/results/format';
import WinnerAnnouncement from '../components/results/WinnerAnnouncement';
import { findMatch } from '../realtime/matchmaking';
import { getSocketClient } from '../realtime/socket';
import { useAppStore } from '../state/store';

const btn =
  'rounded border px-4 py-2 font-mono text-sm uppercase tracking-widest focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent disabled:opacity-50';

/** Results / Transmission Archived (Req 31.5, 31.13, 32.3, 9.2, 9.8, 6.5, 42.17). */
export default function MatchResultsPage() {
  const results = useAppStore((s) => s.match.results);
  const members = useAppStore((s) => s.room.members);
  const matchmade = useAppStore((s) => s.room.matchmade);
  const ownId = useAppStore((s) => s.session.playerId);

  const [coinOverrides, setCoinOverrides] = useState<Record<string, number>>({});
  const [refreshError, setRefreshError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [rematchSent, setRematchSent] = useState(false);
  const [busy, setBusy] = useState(false);

  const usernames: Record<string, string> = {};
  for (const m of members) usernames[m.player_id] = m.username;

  const refreshCoins = useCallback(async () => {
    if (!results || !ownId) return;
    setRefreshError(null);
    try {
      const body = await getMatches(20);
      const mine = body.matches.find((m) => m.match_id === results.match_id);
      if (mine) setCoinOverrides((c) => ({ ...c, [ownId]: mine.coins_granted }));
    } catch {
      setRefreshError('The ledger could not be read. Try again shortly.');
    }
  }, [results, ownId]);

  const rematch = useCallback(async () => {
    setActionError(null);
    try {
      const ack = await getSocketClient().requestRematch();
      if (ack.ok) setRematchSent(true);
      else setActionError(ack.message);
    } catch {
      setActionError('The summons went unanswered. Try again.');
    }
  }, []);

  /** leave_room; the socket client resets the local room on success, which returns to the landing screen. */
  const leave = useCallback(async (): Promise<boolean> => {
    try {
      const ack = await getSocketClient().leaveRoom();
      if (ack.ok) return true;
      setActionError(ack.message);
    } catch {
      setActionError('The room did not let go. Try again.');
    }
    return false;
  }, []);

  const returnToStation = useCallback(async () => {
    setActionError(null);
    setBusy(true);
    await leave();
    setBusy(false);
  }, [leave]);

  const findNewMatch = useCallback(async () => {
    setActionError(null);
    setBusy(true);
    try {
      if (await leave()) await findMatch();
    } catch {
      setActionError('The search could not start. Try again.');
    } finally {
      setBusy(false);
    }
  }, [leave]);

  if (!results) {
    return (
      <main className="mx-auto flex min-h-screen w-full min-w-0 max-w-4xl flex-col items-center justify-center gap-4 p-8">
        <h1 className="text-4xl font-semibold text-ink">
          Transmission Archived
        </h1>
        <p role="status" className="text-ink-secondary">Tallying the dead…</p>
      </main>
    );
  }

  const winnerName = results.winner_id ? (usernames[results.winner_id] ?? 'Unknown soul') : null;
  const own = results.players.find((p) => p.player_id === ownId);
  const ownCoins = own ? (own.coins_granted ?? coinOverrides[own.player_id] ?? null) : null;
  const pending = results.players.some(
    (p) => p.coins_granted == null && coinOverrides[p.player_id] === undefined,
  );

  return (
    <main className="mx-auto flex min-h-screen w-full min-w-0 max-w-4xl flex-col gap-6 p-8">
      <header className="border-b border-line pb-4">
        <p className="font-mono text-xs uppercase tracking-widest text-ink-secondary">
          Race complete
          <span data-testid="match-duration" className="ml-3 tabular-nums">
            {formatDuration(results.match_duration_seconds)}
          </span>
        </p>
        <h1 className="text-4xl font-semibold tracking-wide text-ink">
          Transmission Archived
        </h1>
      </header>
      <WinnerAnnouncement winnerName={winnerName} />
      {own && <FinishAnnouncement finished={own.result === 'FINISHED'} />}
      <ResultsTable
        rows={results.players}
        winnerId={results.winner_id}
        usernames={usernames}
        coinOverrides={coinOverrides}
        ownPlayerId={ownId}
      />
      {own && (
        <section
          aria-label="Your reward"
          className="flex items-baseline gap-3 rounded border border-line bg-surface p-4"
        >
          <span className="font-mono text-xs uppercase tracking-widest text-ink-secondary">
            Coins received
          </span>
          <span data-testid="own-coins" className="font-mono text-2xl tabular-nums text-ink">
            {ownCoins === null ? '…' : ownCoins}
          </span>
          {own.coins_capped === true && <CappedMarker />}
        </section>
      )}
      {pending && (
        <div className="flex items-center gap-3 text-ink-secondary">
          <span>Coins are still being counted.</span>
          <button type="button" className="underline hover:text-ink" onClick={refreshCoins}>
            Refresh coins
          </button>
        </div>
      )}
      {refreshError && <p role="alert" className="text-danger">{refreshError}</p>}
      <p className="text-ink-secondary">
        The room returns to the lobby automatically after 30 seconds, or as soon as someone
        requests a rematch.
      </p>
      <div className="flex flex-wrap gap-4">
        <button
          type="button"
          className={`${btn} border-accent text-accent`}
          onClick={rematch}
          disabled={rematchSent || busy}
        >
          {rematchSent ? 'Rematch requested' : 'Rematch'}
        </button>
        {matchmade && (
          <button
            type="button"
            className={`${btn} border-line text-ink`}
            onClick={findNewMatch}
            disabled={busy}
          >
            Find new match
          </button>
        )}
        <button
          type="button"
          className={`${btn} border-line text-ink-secondary`}
          onClick={returnToStation}
          disabled={busy}
        >
          Return to station
        </button>
      </div>
      {actionError && <p role="alert" className="text-danger">{actionError}</p>}
    </main>
  );
}
