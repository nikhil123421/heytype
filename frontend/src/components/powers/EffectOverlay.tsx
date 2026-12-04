/**
 * Effect presentation on the LOCAL player's arena (Req 17.2, 18, 19.12, 20, 21.11).
 *
 * Everything here is derived from `match.effects`, which only changes on the
 * server's effect_started / effect_expired messages (plus snapshots). No local
 * timer ever ends an Effect (Req 17.2).
 */
import type { ReactNode } from 'react';
import { useAppStore } from '../../state/store';
import type { EffectView, Power } from '../../types/domain';

export interface LocalEffects {
  active: Record<Power, EffectView | null>;
  doubleTap: boolean;
  phantom: boolean;
  /** Armed_Character reported by the last ack, or null. */
  armedCharacter: string | null;
}

/** Effects currently afflicting the local player, from the store only. */
export function useLocalEffects(): LocalEffects {
  const myId = useAppStore((s) => s.session.playerId);
  const effects = useAppStore((s) => s.match.effects);
  const armedCharacter = useAppStore((s) => s.match.armedCharacter);
  const active: Record<Power, EffectView | null> = {
    PHANTOM_FINGERS: null,
    SHADOW_FLICKER: null,
    SUDDEN_SHIFT: null,
    DOUBLE_TAP_CURSE: null,
    MIRROR_CURSE: null,
    BACKSPACE_BAN: null,
    EXORCISM: null,
    IRON_WILL: null,
    BLOOD_TAX: null,
    ADRENALINE_RUSH: null,
  };
  for (const e of effects) if (e.target_id === myId) active[e.power] = e;
  return {
    active,
    doubleTap: active.DOUBLE_TAP_CURSE !== null,
    phantom: active.PHANTOM_FINGERS !== null,
    armedCharacter: active.DOUBLE_TAP_CURSE !== null ? armedCharacter : null,
  };
}

/**
 * The game area container (countdown, typing surface and Passage). Visuals for the
 * ten-Power roster come with task 42.2; only data attributes are set here.
 */
export default function EffectOverlay({ children }: { children: ReactNode }) {
  const { doubleTap, phantom } = useLocalEffects();
  return (
    <div
      data-slot="arena-root"
      data-testid="arena-root"
      data-double-tap={doubleTap ? 'true' : undefined}
      data-phantom={phantom ? 'true' : undefined}
      // .no-texture lifts it above the grain overlay so the Passage is never textured.
      className="no-texture relative rounded-lg"
    >
      {children}
    </div>
  );
}
