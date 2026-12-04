import { useCallback, useEffect, useRef, useState } from 'react';
import { playSfx } from '../audio/sfx';
import { getMatches } from '../api/stats';
import ResultsTable, { CappedMarker } from '../components/results/ResultsTable';
import { formatDuration } from '../components/results/format';
import WinnerCard from '../components/results/WinnerCard';
import { BrushButton, InkBleed, TornPanel } from '../components/kit';
import { ai, results as t } from '../copy';
import { findMatch } from '../realtime/matchmaking';
import { getSocketClient } from '../realtime/socket';
import { useAppStore } from '../state/store';

/** Results (Req 31.5, 31.13, 32.3, 9.2, 9.8, 6.5, 42.17). */
export default function MatchResultsPage() {
  const results = useAppStore((s) => s.match.results);
  const playerNames = useAppStore((s) => s.match.playerNames);
  const members = useAppStore((s) => s.room.members);
  const matchmade = useAppStore((s) => s.room.matchmade);
  const roomMode = useAppStore((s) => s.room.mode);
  const roomLevel = useAppStore((s) => s.room.aiDifficulty);
  const ownId = useAppStore((s) => s.session.playerId);

  const [coinOverrides, setCoinOverrides] = useState<Record<string, number>>({});
  const [refreshError, setRefreshError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [rematchSent, setRematchSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const playedResult = useRef(false);

  useEffect(() => {
    if (results && !playedResult.current) {
      playedResult.current = true;
      playSfx('result');
    }
  }, [results]);

  const usernames: Record<string, string> = { ...playerNames };
  for (const m of members) usernames[m.player_id] = m.username;

  const refreshCoins = useCallback(async () => {
    if (!results || !ownId) return;
    setRefreshError(null);
    try {
      const body = await getMatches(20);
      const mine = body.matches.find((m) => m.match_id === results.match_id);
      if (mine) setCoinOverrides((c) => ({ ...c, [ownId]: mine.coins_granted }));
    } catch {
      setRefreshError(t.ledgerError);
    }
  }, [results, ownId]);

  const rematch = useCallback(async () => {
    setActionError(null);
    try {
      const ack = await getSocketClient().requestRematch();
      if (ack.ok) setRematchSent(true);
      else setActionError(ack.message);
    } catch {
      setActionError(t.rematchError);
    }
  }, []);

  /** leave_room; the socket client resets the local room on success, which returns to the landing screen. */
  const leave = useCallback(async (): Promise<boolean> => {
    try {
      const ack = await getSocketClient().leaveRoom();
      if (ack.ok) return true;
      setActionError(ack.message);
    } catch {
      setActionError(t.leaveError);
    }
    return false;
  }, []);

  const backToStart = useCallback(async () => {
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
      setActionError(t.searchError);
    } finally {
      setBusy(false);
    }
  }, [leave]);

  if (!results) {
    return (
      <main className="mx-auto flex min-h-screen w-full min-w-0 max-w-5xl flex-col items-center justify-center gap-4 p-8">
        <InkBleed as="h1" className="font-display text-5xl text-bone">{t.heading}</InkBleed>
        <p role="status" className="text-ash">{t.loading}</p>
      </main>
    );
  }

  const isAi = (results?.mode ?? roomMode) === 'AI';
  const level = results?.ai_difficulty ?? roomLevel;
  const winnerName = results.winner_id ? (usernames[results.winner_id] ?? t.unknownTypist) : null;
  const own = results.players.find((p) => p.player_id === ownId);
  const ownCoins = own ? (own.coins_granted ?? coinOverrides[own.player_id] ?? null) : null;
  const pending = results.players.some(
    (p) => p.coins_granted == null && coinOverrides[p.player_id] === undefined,
  );

  return (
    <main className="mx-auto flex min-h-screen w-full min-w-0 max-w-5xl flex-col gap-6 p-8 text-bone">
      <header className="border-b border-maroon pb-4">
        <p className="font-mono text-xs uppercase tracking-widest text-ash">
          {t.kicker}
          <span className="mx-2" aria-hidden="true">/</span>
          {isAi && level && (
            <>
              <span data-testid="match-mode" className="mr-2">{ai.modeLabel.replace('{level}', ai.levels[level])}</span>
              <span className="mr-2" aria-hidden="true">/</span>
            </>
          )}
          {t.duration}
          <span data-testid="match-duration" className="ml-2 tabular-nums">
            {formatDuration(results.match_duration_seconds)}
          </span>
        </p>
        <InkBleed as="h1" className="font-display text-5xl tracking-wide text-bone">{t.heading}</InkBleed>
        {own && (
          <p data-testid="own-verdict" className="mt-2 font-serif text-xl text-bone">
            {own.result === 'FINISHED'
              ? t.verdictFinished
              : t.verdictDnf}
          </p>
        )}
      </header>
      <div className="grid grid-cols-[18rem_minmax(0,1fr)] items-start gap-8">
        <WinnerCard winnerName={winnerName} />
        <TornPanel edges={['top', 'bottom']} className="px-4 py-6">
          <p className="mb-2 font-mono text-xs uppercase tracking-widest text-ash">{t.standings}</p>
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
          aria-label={t.rewardRegion}
          className="flex items-baseline gap-3 bg-surface-2 p-4"
        >
          <span className="font-mono text-xs uppercase tracking-widest text-ash">
            {t.coinsReceived}
          </span>
          <span data-testid="own-coins" className="font-mono text-2xl tabular-nums text-bone">
            {ownCoins === null ? '…' : ownCoins}
          </span>
          {own.coins_capped === true && <CappedMarker />}
        </section>
      )}
      {pending && (
        <div className="flex items-center gap-3 text-ash">
          <span>{t.counting}</span>
          <button type="button" className="underline hover:text-bone" onClick={refreshCoins}>
            {t.refreshCoins}
          </button>
        </div>
      )}
      {refreshError && <p role="alert" className="text-blood-text">{refreshError}</p>}
      <p className="text-ash">
        {t.autoReturn}
      </p>
      <div className="flex flex-wrap gap-4">
        <BrushButton onClick={rematch} disabled={rematchSent || busy}>
          {rematchSent ? t.rematchSent : t.rematch}
        </BrushButton>
        {matchmade && !isAi && (
          <BrushButton variant="ghost" onClick={findNewMatch} disabled={busy}>
            {t.findNew}
          </BrushButton>
        )}
        <BrushButton variant="ghost" onClick={backToStart} disabled={busy}>
          {t.backToStart}
        </BrushButton>
      </div>
      {actionError && <p role="alert" className="text-blood-text">{actionError}</p>}
    </main>
  );
}