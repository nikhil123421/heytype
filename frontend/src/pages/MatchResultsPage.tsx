import { useCallback, useState } from 'react';
import { getMatches } from '../api/stats';
import ResultsTable, { CappedMarker } from '../components/results/ResultsTable';
import { formatDuration } from '../components/results/format';
import WinnerCard from '../components/results/WinnerCard';
import { BrushButton, TornPanel } from '../components/kit';
import { findMatch } from '../realtime/matchmaking';
import { getSocketClient } from '../realtime/socket';
import { useAppStore } from '../state/store';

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
      <main className="mx-auto flex min-h-screen w-full min-w-0 max-w-5xl flex-col items-center justify-center gap-4 p-8">
        <h1 className="font-display text-5xl text-bone">Transmission Archived</h1>
        <p role="status" className="text-ash">Tallying the dead…</p>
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
    <main className="mx-auto flex min-h-screen w-full min-w-0 max-w-5xl flex-col gap-6 p-8 text-bone">
      <header className="border-b border-maroon pb-4">
        <p className="font-mono text-xs uppercase tracking-widest text-ash">
          Case closed
          <span className="mx-2" aria-hidden="true">/</span>
          Duration
          <span data-testid="match-duration" className="ml-2 tabular-nums">
            {formatDuration(results.match_duration_seconds)}
          </span>
        </p>
        <h1 className="font-display text-5xl tracking-wide text-bone">Transmission Archived</h1>
        {own && (
          <p data-testid="own-verdict" className="mt-2 font-serif text-xl text-bone">
            {own.result === 'FINISHED'
              ? 'You held the line until the clock ran out.'
              : 'You left the broadcast early. Your spirit lingers.'}
          </p>
        )}
      </header>
      <div className="grid grid-cols-[18rem_minmax(0,1fr)] items-start gap-8">
        <WinnerCard winnerName={winnerName} />
        <TornPanel edges={['top', 'bottom']} className="px-4 py-6">
          <p className="mb-2 font-mono text-xs uppercase tracking-widest text-ash">Evidence report</p>
          <ResultsTable
            rows={results.players}
            winnerId={results.winner_id}
            usernames={usernames}
            coinOverrides={coinOverrides}
            ownPlayerId={ownId}
          />
        </TornPanel>
      </div>
      {own && (
        <section
          aria-label="Your reward"
          className="flex items-baseline gap-3 bg-surface-2 p-4"
        >
          <span className="font-mono text-xs uppercase tracking-widest text-ash">
            Coins received
          </span>
          <span data-testid="own-coins" className="font-mono text-2xl tabular-nums text-bone">
            {ownCoins === null ? '…' : ownCoins}
          </span>
          {own.coins_capped === true && <CappedMarker />}
        </section>
      )}
      {pending && (
        <div className="flex items-center gap-3 text-ash">
          <span>Coins are still being counted.</span>
          <button type="button" className="underline hover:text-bone" onClick={refreshCoins}>
            Refresh coins
          </button>
        </div>
      )}
      {refreshError && <p role="alert" className="text-blood-text">{refreshError}</p>}
      <p className="text-ash">
        The room returns to the lobby automatically after 30 seconds, or as soon as someone
        requests a rematch.
      </p>
      <div className="flex flex-wrap gap-4">
        <BrushButton onClick={rematch} disabled={rematchSent || busy}>
          {rematchSent ? 'Rematch requested' : 'Rematch'}
        </BrushButton>
        {matchmade && (
          <BrushButton variant="ghost" onClick={findNewMatch} disabled={busy}>
            Find new match
          </BrushButton>
        )}
        <BrushButton variant="ghost" onClick={returnToStation} disabled={busy}>
          Return to station
        </BrushButton>
      </div>
      {actionError && <p role="alert" className="text-blood-text">{actionError}</p>}
    </main>
  );
}