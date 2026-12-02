/**
 * Effect presentation on the LOCAL player's arena (Req 17.2, 18, 19.12, 20, 21.11).
 *
 * Everything here is derived from `match.effects`, which only changes on the
 * server's effect_started / effect_expired messages (plus snapshots). No local
 * timer ever ends an Effect (Req 17.2).
 */
import type { ReactNode } from 'react';
import { useMotionPresets } from '../../hooks/useMotionPresets';
import { useAppStore } from '../../state/store';
import type { EffectView, Power } from '../../types/domain';

/** Blur radius in px for Fog of Fear (at least 4 px, Req 20.1). Not exposed by config. */
export const FOG_BLUR_PX = 5;
export const FLIP_ROTATION = 'rotate(180deg)';

export interface LocalEffects {
  active: Record<Power, EffectView | null>;
  flip: boolean;
  fogBlurPx: number;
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
    FLIP_CURSE: null,
    DOUBLE_TAP_CURSE: null,
    FOG_OF_FEAR: null,
    PHANTOM_FINGERS: null,
  };
  for (const e of effects) if (e.target_id === myId) active[e.power] = e;
  return {
    active,
    flip: active.FLIP_CURSE !== null,
    fogBlurPx: active.FOG_OF_FEAR !== null ? FOG_BLUR_PX : 0,
    doubleTap: active.DOUBLE_TAP_CURSE !== null,
    phantom: active.PHANTOM_FINGERS !== null,
    armedCharacter: active.DOUBLE_TAP_CURSE !== null ? armedCharacter : null,
  };
}

/**
 * The game area container (countdown, typing surface and Passage). Flip Curse rotates exactly 180 degrees and restores 0
 * when the server expires the Effect. Keys are never remapped (Req 18.3).
 */
export default function EffectOverlay({ children }: { children: ReactNode }) {
  const { flip, fogBlurPx, doubleTap, phantom } = useLocalEffects();
  const { reduced } = useMotionPresets();
  return (
    <div
      data-slot="arena-root"
      data-testid="arena-root"
      data-flip={flip ? 'true' : undefined}
      data-fog={fogBlurPx > 0 ? 'true' : undefined}
      data-double-tap={doubleTap ? 'true' : undefined}
      data-phantom={phantom ? 'true' : undefined}
      style={{
        transform: flip ? FLIP_ROTATION : 'rotate(0deg)',
        transition: reduced ? 'none' : 'transform 300ms ease-in-out',
      }}
      // Only this game area is rotated; the HUD, lanes and power bar live outside it.
      // .no-texture lifts it above the grain overlay so the Passage is never textured.
      className="no-texture relative rounded-lg"
    >
      {children}
    </div>
  );
}
