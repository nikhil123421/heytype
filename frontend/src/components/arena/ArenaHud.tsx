/**
 * Compact top HUD (Req 31.6): race status, remaining time, own WPM and
 * Accuracy, room code and leave. It sits outside the Flip-rotated game area so
 * it always stays readable. Only server-derived values are rendered.
 */
import { useAppStore } from '../../state/store';
import LocalStats from './LocalStats';
import RaceTimer from './RaceTimer';

export type StatusTone = 'warn' | 'accent' | 'danger' | 'muted';

export function raceStatus(
  matchState: string | null,
  myStatus: string | undefined,
): { label: string; tone: StatusTone } {
  if (matchState === 'COUNTDOWN') return { label: 'Signal incoming', tone: 'warn' };
  if (matchState === 'RACING') {
    if (myStatus === 'FINISHED') return { label: 'Transmission complete', tone: 'accent' };
    if (myStatus === 'DNF') return { label: 'Signal lost', tone: 'danger' };
    return { label: 'Transmission active', tone: 'accent' };
  }
  if (matchState === 'FINISHED') return { label: 'Transmission ended', tone: 'muted' };
  return { label: 'Standing by', tone: 'muted' };
}

const TONE: Record<StatusTone, string> = {
  warn: 'text-warn',
  accent: 'text-accent',
  danger: 'text-danger',
  muted: 'text-ink-secondary',
};

export default function ArenaHud({ onLeave }: { onLeave: () => void }) {
  const matchState = useAppStore((s) => s.match.matchState);
  const startTime = useAppStore((s) => s.match.startTime);
  const offset = useAppStore((s) => s.connection.clockOffsetMs);
  const roomCode = useAppStore((s) => s.room.roomCode);
  const myId = useAppStore((s) => s.session.playerId);
  const myStatus = useAppStore((s) => (myId ? s.match.players[myId]?.status : undefined));
  const status = raceStatus(matchState, myStatus);

  return (
    <header
      data-testid="arena-hud"
      className="flex items-center justify-between gap-6 rounded-lg border border-line bg-surface px-5 py-3"
    >
      <div>
        <h1 className="sr-only">Typing arena</h1>
        <p
          data-testid="race-status"
          data-tone={status.tone}
          className={`flex items-center gap-2 text-sm font-medium uppercase tracking-[0.2em] ${TONE[status.tone]}`}
        >
          <span aria-hidden="true" className="h-2 w-2 rounded-full bg-current" />
          {status.label}
        </p>
        <p className="mt-1 font-mono text-xs text-ink-secondary">Room {roomCode}</p>
      </div>
      <div className="flex items-center gap-10">
        <LocalStats />
        <RaceTimer startTime={startTime} offsetMs={offset} />
        <button
          type="button"
          onClick={onLeave}
          className="t-fast rounded border border-line px-3 py-1.5 text-sm text-ink-secondary hover:border-danger hover:text-danger"
        >
          Leave room
        </button>
      </div>
    </header>
  );
}
