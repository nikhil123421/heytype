/**
 * Arena HUD: the large match timer and, before the race, the status, room code
 * and a leave action (Req 44.14, 44.20). While RACING only the timer remains
 * visible (the status stays as screen-reader text); the local WPM, Accuracy and
 * correct characters sit next to the Passage_Area (LocalStats). Only
 * server-derived values are rendered.
 */
import { ai, hud } from '../../copy';
import { useAppStore } from '../../state/store';
import { MusicToggle } from '../common/Soundtrack';
import RaceTimer from './RaceTimer';

export type StatusTone = 'warn' | 'accent' | 'danger' | 'muted';

export function raceStatus(
  matchState: string | null,
  myStatus: string | undefined,
): { label: string; tone: StatusTone } {
  if (matchState === 'COUNTDOWN') return { label: hud.countdown, tone: 'warn' };
  if (matchState === 'RACING') {
    if (myStatus === 'FINISHED') return { label: hud.finished, tone: 'accent' };
    if (myStatus === 'DNF') return { label: hud.dnf, tone: 'danger' };
    return { label: hud.racing, tone: 'accent' };
  }
  if (matchState === 'FINISHED') return { label: hud.ended, tone: 'muted' };
  return { label: hud.waiting, tone: 'muted' };
}

const TONE: Record<StatusTone, string> = {
  warn: 'text-amber',
  accent: 'text-bone',
  danger: 'text-blood-text',
  muted: 'text-ash',
};

export default function ArenaHud({ onLeave }: { onLeave: () => void }) {
  const matchState = useAppStore((s) => s.match.matchState);
  const deadlineTime = useAppStore((s) => s.match.deadlineTime);
  const startTime = useAppStore((s) => s.match.startTime);
  const durationSeconds = useAppStore((s) => s.match.durationSeconds);
  const offset = useAppStore((s) => s.connection.clockOffsetMs);
  const roomCode = useAppStore((s) => s.room.roomCode);
  const myId = useAppStore((s) => s.session.playerId);
  const myStatus = useAppStore((s) => (myId ? s.match.players[myId]?.status : undefined));
  const mode = useAppStore((s) => s.room.mode);
  const level = useAppStore((s) => s.room.aiDifficulty);
  const status = raceStatus(matchState, myStatus);
  const racing = matchState === 'RACING';

  return (
    <header data-testid="arena-hud" className="flex items-start justify-end gap-6">
      <h1 className="sr-only">Typing arena</h1>
      <p
        data-testid="race-status"
        data-tone={status.tone}
        className={
          racing
            ? 'sr-only'
            : `mr-auto flex items-center gap-2 text-sm font-medium uppercase tracking-[0.2em] ${TONE[status.tone]}`
        }
      >
        {!racing && <span aria-hidden="true" className="h-2 w-2 rounded-full bg-current" />}
        {status.label}
      </p>
      {!racing && (
        mode === 'AI' && level ? (
          <p data-testid="vs-machine" className="font-mono text-xs text-ash">
            {ai.vs.replace('{level}', ai.levels[level].toUpperCase())}
          </p>
        ) : (
          <p className="font-mono text-xs text-ash">Room {roomCode}</p>
        )
      )}
      {mode === 'AI' && (
        <button
          type="button"
          data-testid="exit-match"
          onClick={onLeave}
          className="t-fast rounded border border-maroon px-3 py-1.5 text-sm text-ash hover:border-bone hover:text-bone"
        >
          {hud.exitAi}
        </button>
      )}
      <MusicToggle compact />
      <RaceTimer deadlineTime={deadlineTime} startTime={startTime} durationSeconds={durationSeconds} offsetMs={offset} />
    </header>
  );
}
