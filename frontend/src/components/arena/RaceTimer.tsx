/**
 * Match timer (Req 43.26, 44.4, 44.6, 44.16): counts from the Match_Duration
 * (120 s) down to 0, derived from the server `deadline_time` and the measured
 * clock offset. It is a display only: it waits at 0:00 and the server closes
 * the Match.
 *
 * Amber is used only in the last 10 s, as one steady colour change (no
 * flashing or pulsing). The visible clock is not a live region, so it is not
 * read out every second; a separate polite status announces the remaining time
 * at a few milestones only.
 */
import { serverNowMs } from '../../realtime/clockSync';
import { useNow } from './useNow';

export const DEFAULT_MATCH_DURATION_S = 120;
/** The clock turns amber when this much time is left or less. */
export const LOW_TIME_MS = 10_000;
/** Remaining seconds at which the polite status announces the time. */
export const ANNOUNCE_AT_S = [60, 30, 10] as const;

/**
 * The Match_Deadline in server epoch ms: the server `deadline_time`, or
 * start_time + duration when only the start is known, or null.
 */
export function resolveDeadlineMs(
  deadlineTimeMs: number | null | undefined,
  startTimeMs: number | null | undefined,
  durationSeconds: number | null | undefined,
): number | null {
  if (deadlineTimeMs !== null && deadlineTimeMs !== undefined) return deadlineTimeMs;
  if (startTimeMs === null || startTimeMs === undefined) return null;
  return startTimeMs + (durationSeconds ?? DEFAULT_MATCH_DURATION_S) * 1000;
}

/** Milliseconds left until the server deadline, never negative. */
export function remainingMatchMs(deadlineMs: number, clientNowMs: number, offsetMs: number): number {
  return Math.max(0, deadlineMs - serverNowMs(clientNowMs, offsetMs));
}

export function formatClock(ms: number): string {
  const total = Math.ceil(ms / 1000);
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

/** The latest announcement milestone already reached for the remaining time, or null. */
export function announcementFor(remainingMs: number | null): string | null {
  if (remainingMs === null) return null;
  const seconds = Math.ceil(remainingMs / 1000);
  if (seconds <= 0) return 'Time is up';
  const reached = ANNOUNCE_AT_S.filter((s) => seconds <= s);
  if (reached.length === 0) return null;
  return `${Math.min(...reached)} seconds left`;
}

export interface RaceTimerProps {
  /** Match_Deadline from match_started (server epoch ms). */
  deadlineTime: number | null;
  /** Clock offset: server time minus client time. */
  offsetMs: number;
  /** Fallbacks when the deadline is unknown. */
  startTime?: number | null;
  durationSeconds?: number | null;
}

export default function RaceTimer({ deadlineTime, offsetMs, startTime = null, durationSeconds = null }: RaceTimerProps) {
  const now = useNow(250);
  const deadline = resolveDeadlineMs(deadlineTime, startTime, durationSeconds);
  const remaining = deadline === null ? null : remainingMatchMs(deadline, now, offsetMs);
  // Before the race the full duration is shown, so the clock does not jump at the start.
  const shown = remaining ?? (durationSeconds !== null ? durationSeconds * 1000 : null);
  const low = remaining !== null && remaining <= LOW_TIME_MS;
  return (
    <div role="timer" aria-label="Remaining match time" data-low={low ? 'true' : undefined} className="text-right">
      <span
        data-testid="race-timer"
        className={`block font-mono text-5xl leading-none tabular-nums ${low ? 'text-amber text-warn' : 'text-bone'}`}
      >
        {shown === null ? '--:--' : formatClock(shown)}
      </span>
      <span role="status" aria-live="polite" className="sr-only">
        {announcementFor(remaining)}
      </span>
    </div>
  );
}
