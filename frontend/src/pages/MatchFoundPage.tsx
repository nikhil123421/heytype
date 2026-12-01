import { useEffect, useState } from 'react';
import OpponentCard from '../components/matchmaking/OpponentCard';
import { useAppStore } from '../state/store';

/**
 * Planned start in whole seconds from the server's planned Countdown start.
 * Uses the measured clock offset (serverNow = local + offset). Before the first
 * measurement (offset 0) it falls back to the server time of the message plus
 * the local time since receipt, which is equivalent and needs no sync.
 */
export function secondsToStart(
  found: { countdownStartsAtMs: number; serverTimeMs: number; receivedAtMs: number },
  clockOffsetMs: number,
  nowLocalMs: number,
): number {
  const serverNow =
    clockOffsetMs !== 0 ? nowLocalMs + clockOffsetMs : found.serverTimeMs + (nowLocalMs - found.receivedAtMs);
  return Math.max(0, Math.ceil((found.countdownStartsAtMs - serverNow) / 1000));
}

export default function MatchFoundPage() {
  const found = useAppStore((s) => s.matchmaking.found);
  const username = useAppStore((s) => s.session.username);
  const offset = useAppStore((s) => s.connection.clockOffsetMs);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(id);
  }, []);

  if (!found) return null;
  const remaining = secondsToStart(found, offset, now);

  return (
    <main className="mx-auto flex min-h-[70vh] w-full max-w-3xl flex-col items-center justify-center gap-8 px-4 py-10 text-center">
      <p className="font-mono text-xs uppercase tracking-widest text-ink-secondary">Match found</p>
      <h1 className="font-display text-4xl font-bold tracking-wide text-accent sm:text-5xl">FREQUENCY LOCKED</h1>

      <div className="flex w-full flex-col items-stretch gap-4 sm:flex-row">
        <OpponentCard role="you" username={username ?? 'You'} />
        <OpponentCard role="opponent" username={found.opponentUsername} />
      </div>

      <p role="status" data-testid="start-indicator" className="font-mono text-lg text-ink">
        {remaining > 0 ? (
          <>
            Race begins in <span className="tabular-nums text-warn">{remaining}</span>
          </>
        ) : (
          'Opening the transmission'
        )}
      </p>
      <p className="text-xs text-ink-secondary">No Ready step. The countdown starts on its own.</p>
    </main>
  );
}
