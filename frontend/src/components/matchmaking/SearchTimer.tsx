/**
 * Elapsed search time (Req 42.6, 44.18).
 *
 * Derived from the Game_Server timestamps of the latest match_search_status
 * (`searchElapsedMs`: server_time - searching_since + local time since receipt).
 * Because only deltas of the local clock are used, the result is already
 * independent of the measured clock offset. Recomputed once per second.
 */
import { useEffect, useState } from 'react';
import { fmt, searching as t } from '../../copy';
import { searchElapsedMs, useAppStore } from '../../state/store';

export function formatElapsed(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export default function SearchTimer() {
  const since = useAppStore((s) => s.matchmaking.searchingSinceMs);
  const serverTime = useAppStore((s) => s.matchmaking.serverTimeMs);
  const receivedAt = useAppStore((s) => s.matchmaking.receivedAtMs);
  const [, setTick] = useState(0);

  useEffect(() => {
    const id = setInterval(() => setTick((t) => t + 1), 1000);
    return () => clearInterval(id);
  }, []);

  const elapsed = searchElapsedMs(
    { searchingSinceMs: since, serverTimeMs: serverTime, receivedAtMs: receivedAt },
    Date.now(),
  );

  return (
    <div className="flex flex-col items-center gap-1">
      <p className="font-mono text-xs uppercase tracking-widest text-ash">{t.timerLabel}</p>
      <p
        data-testid="search-elapsed"
        className="font-mono text-4xl font-medium tabular-nums text-bone"
        aria-label={fmt(t.timerAria, { time: formatElapsed(elapsed) })}
      >
        {formatElapsed(elapsed)}
      </p>
    </div>
  );
}
