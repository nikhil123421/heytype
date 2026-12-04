/**
 * One thin red trail lane per player (Req 43.27, 44.20). The fill is the
 * player's correct_chars scaled to the highest correct_chars of the Match, so
 * the leader's lane is full. Server values only.
 *
 * The trail uses blood-text (a thin 6 px shape, 5:1 against the panel) and not
 * the blood token, which is reserved for fills of at least 24 px (Req 44.3).
 * State is always text: the correct_chars count, the status words (Racing,
 * Finished, DNF, Disconnected) and a bone "LEAD" marker on the leader's lane.
 */
import { ai } from '../../copy';
import GuestTag from '../auth/GuestTag';
import type { PlayerView } from '../../state/store';

export interface LaneProps {
  username: string;
  player: PlayerView | undefined;
  isLocal: boolean;
  /** Room membership connection flag; false shows the last known progress. */
  connected: boolean;
  /** Highest correct_chars of the Match, the 100% reference. */
  leaderChars: number;
  /** True on the lane that is strictly ahead of every other lane. */
  isLeader?: boolean;
  /** True for the AI opponent: shows a text "AI" tag. */
  isBot?: boolean;
  /** True for a guest (unsaved) account. */
  isGuest?: boolean;
}

/** Highest correct_chars over the given players (0 when nobody typed). */
export function leaderCharsOf(players: ReadonlyArray<Pick<PlayerView, 'correctChars'> | undefined>): number {
  let max = 0;
  for (const p of players) if (p && (p.correctChars ?? 0) > max) max = p.correctChars ?? 0;
  return max;
}

/** Lane fill 0..100 for `chars` against the leader's correct_chars. */
export function laneFillPercent(chars: number, leaderChars: number): number {
  if (!(leaderChars > 0) || !(chars > 0)) return 0;
  return Math.min(100, (chars / leaderChars) * 100);
}

export function laneStatus(player: PlayerView | undefined, connected: boolean): string {
  const status = player?.status ?? 'ACTIVE';
  if (status === 'DNF') return 'DNF';
  if (status === 'FINISHED') return 'Finished';
  if (!connected) return `Disconnected (last known ${player?.correctChars ?? 0} ch)`;
  return 'Racing';
}

export default function OpponentProgressLane({ username, player, isLocal, connected, leaderChars, isLeader = false, isBot = false, isGuest = false }: LaneProps) {
  const chars = player?.correctChars ?? 0;
  const fill = laneFillPercent(chars, leaderChars);
  const status = player?.status ?? 'ACTIVE';
  const dim = status === 'DNF' || !connected;
  return (
    <li
      data-testid="progress-lane"
      data-local={isLocal ? 'true' : 'false'}
      data-leader={isLeader ? 'true' : undefined}
      className="grid grid-cols-[minmax(5.5rem,9rem)_1fr_auto_auto] items-center gap-2 px-1 py-0.5 font-mono text-xs sm:grid-cols-[9rem_1fr_3rem_4.5rem_6rem_14rem] sm:gap-3"
    >
      <span className={`truncate ${isLocal ? 'text-bone' : 'text-ash'}`}>
        {username}
        {isLocal ? ' (you)' : ''}
        {isGuest && <GuestTag />}
        {isBot && (
          <span data-testid="bot-tag" className="ml-2 border border-ash px-1 text-[10px] font-bold tracking-widest text-bone">
            {ai.tag}
          </span>
        )}
      </span>
      <div
        role="progressbar"
        aria-label={`${username} correct characters`}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(fill)}
        className="h-1.5 overflow-hidden rounded-full bg-surface-3"
      >
        <div
          data-testid="lane-bar"
          className={`h-full rounded-full bg-blood-text transition-[width] duration-300 ease-out motion-reduce:transition-none ${dim ? 'opacity-50' : ''}`}
          style={{ width: `${fill}%` }}
        />
      </div>
      <span data-testid="lane-lead" className="text-xs uppercase tracking-widest text-bone">
        {isLeader ? 'Lead' : ''}
      </span>
      <span data-testid="lane-chars" className="text-right tabular-nums text-bone">
        {chars} ch
      </span>
      <span className="text-right tabular-nums text-ash" data-testid="lane-wpm">
        {(player?.wpm ?? 0).toFixed(1)} WPM
      </span>
      <span
        data-testid="lane-status"
        data-status={!connected && status === 'ACTIVE' ? 'DISCONNECTED' : status}
        className={`truncate text-xs ${
          !connected && status === 'ACTIVE' ? 'text-amber' : status === 'DNF' ? 'text-blood-text' : 'text-ash'
        }`}
      >
        {laneStatus(player, connected)}
      </span>
    </li>
  );
}
