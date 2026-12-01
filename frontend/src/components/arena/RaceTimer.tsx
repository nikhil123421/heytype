/**
 * Remaining race time derived from server timestamps (Req 9.6). It is a
 * display only: the race never ends locally, the server closes the Match.
 */
import { serverNowMs } from '../../realtime/clockSync';
import { useNow } from './useNow';

export const MAX_RACE_DURATION_MS = 300_000;
/** The clock turns amber when this much time is left. */
export const LOW_TIME_MS = 30_000;

export function remainingRaceMs(startTimeServerMs: number | null, clientNowMs: number, offsetMs: number): number | null {
  if (startTimeServerMs === null) return null;
  const end = startTimeServerMs + MAX_RACE_DURATION_MS;
  return Math.max(0, end - serverNowMs(clientNowMs, offsetMs));
}

export function formatClock(ms: number): string {
  const total = Math.ceil(ms / 1000);
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

export default function RaceTimer({
  startTime,
  offsetMs,
}: {
  startTime: number | null;
  offsetMs: number;
}) {
  const now = useNow(250);
  const remaining = remainingRaceMs(startTime, now, offsetMs);
  const low = remaining !== null && remaining <= LOW_TIME_MS;
  return (
    <div role="timer" aria-label="Remaining race time" data-low={low ? 'true' : undefined}>
      <span className="block text-xs uppercase tracking-widest text-ink-secondary">Time left</span>
      <span
        data-testid="race-timer"
        className={`font-mono text-3xl tabular-nums ${low ? 'text-warn' : 'text-ink'}`}
      >
        {remaining === null ? '--:--' : formatClock(remaining)}
      </span>
    </div>
  );
}
