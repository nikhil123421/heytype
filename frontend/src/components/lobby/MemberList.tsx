import type { Member } from '../../types/domain';
import type { ImageName } from '../../theme/images';
import { PhotoCard } from '../kit';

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

const SLOT_PHOTOS: readonly ImageName[] = ['silhouette', 'doll', 'room', 'hallway'];
const TILTS = [-2, 1.5, -1, 2] as const;

export default function MemberList({ members, selfId, slots = ROOM_SLOTS }: MemberListProps) {
  const empty = Math.max(0, slots - members.length);
  return (
    <ul aria-label="Room members" className="grid w-full grid-cols-2 gap-6 lg:grid-cols-4">
      {members.map((m, i) => {
        const status = memberStatus(m);
        return (
          <li key={m.player_id} className="flex min-w-0 justify-center">
            <PhotoCard
              image={SLOT_PHOTOS[i % SLOT_PHOTOS.length]}
              tilt={TILTS[i % TILTS.length]}
              className="w-full max-w-[240px]"
              sizes="240px"
              caption={
                <span className="flex flex-col items-center gap-1">
                  <span className="min-w-0 break-words font-sans text-base font-semibold">
                    {m.username}
                    {m.player_id === selfId && <span> (you)</span>}
                  </span>
                  {m.host && (
                    <span className="font-mono text-xs font-bold uppercase tracking-widest">HOST</span>
                  )}
                  <span
                    className={`font-mono text-sm font-bold uppercase tracking-wide ${
                      status === 'STANDING BY' ? '' : 'underline'
                    }`}
                  >
                    {status}
                  </span>
                </span>
              }
            />
          </li>
        );
      })}
      {Array.from({ length: empty }, (_, i) => (
        <li
          key={`empty-${i}`}
          data-testid="empty-slot"
          className="flex min-h-[140px] w-full max-w-[240px] items-center justify-center justify-self-center border border-dashed border-maroon bg-surface-1 px-4 py-6 text-center font-serif text-base italic text-ash"
        >
          awaiting a soul
        </li>
      ))}
    </ul>
  );
}
