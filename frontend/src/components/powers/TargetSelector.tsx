/**
 * Target choice for a Power (Req 16.4, 16.5).
 * Exactly one eligible opponent: preselected. Two or more: the caster picks one.
 * The server validates the target again; this only avoids obviously wasted requests.
 */
import type { PlayerView } from '../../state/store';
import type { Member } from '../../types/domain';
import { refocusTypingInput } from '../arena/TypingInput';

export interface TargetCandidate {
  player_id: string;
  username: string;
}

/** Opponents that are present, connected and still racing (excludes self, finished, DNF, disconnected). */
export function eligibleTargets(
  members: readonly Member[],
  players: Record<string, Pick<PlayerView, 'status' | 'connected'> | undefined>,
  myId: string | null,
): TargetCandidate[] {
  return members
    .filter((m) => m.player_id !== myId)
    .filter((m) => {
      const p = players[m.player_id];
      const status = p?.status ?? 'ACTIVE';
      const connected = p?.connected ?? m.connected;
      return status === 'ACTIVE' && connected;
    })
    .map((m) => ({ player_id: m.player_id, username: m.username }));
}

/** Preselect when there is exactly one candidate, otherwise only a valid explicit choice. */
export function effectiveTarget(candidates: readonly TargetCandidate[], selected: string | null): string | null {
  if (candidates.length === 1) return candidates[0].player_id;
  return selected !== null && candidates.some((c) => c.player_id === selected) ? selected : null;
}

export interface TargetSelectorProps {
  candidates: readonly TargetCandidate[];
  selected: string | null;
  onSelect: (playerId: string) => void;
}

export default function TargetSelector({ candidates, selected, onSelect }: TargetSelectorProps) {
  const chosen = effectiveTarget(candidates, selected);
  if (candidates.length === 0) {
    return (
      <p data-testid="target-none" className="text-sm text-ash">
        No living opponent to curse.
      </p>
    );
  }
  return (
    <div role="radiogroup" aria-label="Target" data-testid="target-selector" className="flex flex-wrap items-center gap-2">
      <span className="text-xs uppercase tracking-widest text-ash">Target</span>
      {candidates.map((c) => {
        const on = chosen === c.player_id;
        return (
          <button
            key={c.player_id}
            type="button"
            role="radio"
            aria-checked={on}
            data-testid={`target-${c.player_id}`}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => {
              onSelect(c.player_id);
              refocusTypingInput();
            }}
            className={`t-fast rounded border px-3 py-1 font-mono text-sm ${
              on ? 'border-bone bg-blood text-bone' : 'border-maroon bg-surface-2 text-bone hover:border-bone'
            }`}
          >
            {on ? '✓ ' : ''}
            {c.username}
          </button>
        );
      })}
    </div>
  );
}
