/** Active Effects with remaining time from server timestamps (Req 17.2, 31.6). */
import { serverNowMs } from '../../realtime/clockSync';
import { useAppStore } from '../../state/store';
import { POWER_NAMES, PowerIcon } from '../shop/powerInfo';
import { useNow } from './useNow';

export default function EffectsList() {
  const now = useNow(250);
  const effects = useAppStore((s) => s.match.effects);
  const members = useAppStore((s) => s.room.members);
  const offset = useAppStore((s) => s.connection.clockOffsetMs);
  const myId = useAppStore((s) => s.session.playerId);
  const name = (id: string) => (id === myId ? 'you' : (members.find((m) => m.player_id === id)?.username ?? 'unknown'));

  return (
    <section aria-label="Active effects" data-slot="effects-list" className="min-h-6">
      <ul className="flex flex-wrap gap-2 font-mono text-xs text-bone">
        {effects.map((e) => {
          const remaining = Math.max(0, Math.ceil((e.expiry_time - serverNowMs(now, offset)) / 1000));
          const onMe = e.target_id === myId;
          return (
            <li
              key={`${e.power}:${e.caster_id}:${e.target_id}`}
              data-testid="effect-item"
              data-on-me={onMe ? 'true' : undefined}
              className={`flex items-center gap-2 rounded-full border px-3 py-1 ${
                onMe ? 'border-danger bg-danger/10' : 'border-line bg-surface'
              }`}
            >
              <PowerIcon power={e.power} className="h-4 w-4" />
              <span>
                {POWER_NAMES[e.power]} on {name(e.target_id)} (from {name(e.caster_id)})
              </span>
              <span className="tabular-nums text-warn">{remaining}s</span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
