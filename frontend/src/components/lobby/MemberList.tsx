import type { Member } from '../../types/domain';

export const ROOM_SLOTS = 4;

export interface MemberListProps {
  members: Member[];
  selfId: string | null;
  slots?: number;
}

/** Text label for a member's status. Colour is only a secondary cue. */
export function memberStatus(m: Pick<Member, 'connected' | 'ready'>): 'DISCONNECTED' | 'READY' | 'STANDING BY' {
  if (!m.connected) return 'DISCONNECTED';
  return m.ready ? 'READY' : 'STANDING BY';
}

const STATUS_COLOR = {
  DISCONNECTED: 'text-danger',
  READY: 'text-accent',
  'STANDING BY': 'text-ink-secondary',
} as const;

export default function MemberList({ members, selfId, slots = ROOM_SLOTS }: MemberListProps) {
  const empty = Math.max(0, slots - members.length);
  return (
    <ul aria-label="Room members" className="flex w-full max-w-md flex-col gap-2">
      {members.map((m) => {
        const status = memberStatus(m);
        return (
          <li
            key={m.player_id}
            className="flex flex-wrap items-center justify-between gap-2 rounded border border-line bg-surface px-4 py-2"
          >
            <span className="min-w-0 break-words text-ink">
              {m.username}
              {m.player_id === selfId && <span className="text-ink-secondary"> (you)</span>}
              {m.host && (
                <span className="ml-2 font-mono text-xs uppercase tracking-widest text-warn">HOST</span>
              )}
            </span>
            <span className={`font-mono text-sm uppercase tracking-wide ${STATUS_COLOR[status]}`}>
              {status}
            </span>
          </li>
        );
      })}
      {Array.from({ length: empty }, (_, i) => (
        <li
          key={`empty-${i}`}
          data-testid="empty-slot"
          className="rounded border border-dashed border-line px-4 py-2 font-mono text-sm uppercase tracking-widest text-ink-secondary"
        >
          AWAITING SIGNAL
        </li>
      ))}
    </ul>
  );
}
