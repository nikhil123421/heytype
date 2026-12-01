/** One compact horizontal progress lane per player (Req 31.6, 23.3). Server values only. */
import type { PlayerView } from '../../state/store';

export interface LaneProps {
  username: string;
  player: PlayerView | undefined;
  isLocal: boolean;
  /** Room membership connection flag; false shows the last known progress. */
  connected: boolean;
}

export function laneStatus(player: PlayerView | undefined, connected: boolean): string {
  const status = player?.status ?? 'ACTIVE';
  if (status === 'DNF') return 'DNF';
  if (status === 'FINISHED') return player?.finishRank ? `Finished #${player.finishRank}` : 'Finished';
  if (!connected) return `Disconnected (last known ${Math.round(player?.progress ?? 0)}%)`;
  return 'Racing';
}

function barTone(player: PlayerView | undefined, connected: boolean, isLocal: boolean): string {
  const status = player?.status ?? 'ACTIVE';
  if (status === 'DNF') return 'bg-danger';
  if (!connected) return 'bg-ink-secondary';
  return isLocal ? 'bg-accent' : 'bg-ink';
}

export default function OpponentProgressLane({ username, player, isLocal, connected }: LaneProps) {
  const progress = Math.max(0, Math.min(100, player?.progress ?? 0));
  const status = player?.status ?? 'ACTIVE';
  return (
    <li
      data-testid="progress-lane"
      data-local={isLocal ? 'true' : 'false'}
      className={`grid grid-cols-[11rem_1fr_6rem_14rem] items-center gap-4 rounded-md border px-3 py-2 ${
        isLocal ? 'border-accent bg-raised' : 'border-line bg-surface'
      }`}
    >
      <span className="truncate font-mono text-sm text-ink">
        {username}
        {isLocal ? ' (you)' : ''}
      </span>
      <div
        role="progressbar"
        aria-label={`${username} progress`}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(progress)}
        className="h-2 overflow-hidden rounded-full bg-bg"
      >
        <div
          className={`h-full rounded-full transition-[width] duration-300 ease-out motion-reduce:transition-none ${barTone(player, connected, isLocal)}`}
          style={{ width: `${progress}%` }}
        />
      </div>
      <span className="text-right font-mono text-sm tabular-nums text-ink">{(player?.wpm ?? 0).toFixed(1)} WPM</span>
      <span
        data-testid="lane-status"
        data-status={!connected && status === 'ACTIVE' ? 'DISCONNECTED' : status}
        className={`truncate text-xs uppercase tracking-wider ${
          status === 'DNF' ? 'text-danger' : !connected ? 'text-warn' : status === 'FINISHED' ? 'text-accent' : 'text-ink-secondary'
        }`}
      >
        {laneStatus(player, connected)}
      </span>
    </li>
  );
}
