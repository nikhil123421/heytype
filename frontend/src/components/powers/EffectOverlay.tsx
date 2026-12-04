/**
 * Effect presentation on the LOCAL player's arena (Req 45.16, 45.18, 45.37, 45.40).
 *
 * Everything here is derived from `match.effects`, which only changes on the
 * server's effect_started / effect_expired messages (plus snapshots). No local
 * timer ever ends an Effect (Req 17.2). The only visuals that alter the
 * Passage_Area are SHADOW_FLICKER (this overlay), MIRROR_CURSE (a transform on
 * the Passage box, applied by PassageDisplay) and SUDDEN_SHIFT (uppercase text).
 */
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { useReducedMotion } from '../../hooks/useReducedMotion';
import { useAppStore } from '../../state/store';
import { palette } from '../../theme/palette';
import type { EffectView, Power } from '../../types/domain';

/** Shadow Flicker leaves a circle of at least this radius around the caret untouched (Req 45.16). */
export const SHADOW_CLEAR_RADIUS_PX = 170;
/** One fade in and one fade out of this length, never repeated (Req 45.16). */
export const SHADOW_FADE_MS = 300;
/** Width of the soft edge between the lit circle and the dark. */
const SHADOW_EDGE_PX = 60;
/** Darkness outside the circle: the ink colour at this opacity. */
const SHADOW_DARKNESS = 0.96;

export interface LocalEffects {
  active: Record<Power, EffectView | null>;
  doubleTap: boolean;
  phantom: boolean;
  shadow: boolean;
  mirror: boolean;
  invert: boolean;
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
    INVERT_CURSE: null,
    THE_WATCHER: null,
    THE_VISITOR: null,
  };
  for (const e of effects) if (e.target_id === myId) active[e.power] = e;
  return {
    active,
    doubleTap: active.DOUBLE_TAP_CURSE !== null,
    phantom: active.PHANTOM_FINGERS !== null,
    shadow: active.SHADOW_FLICKER !== null,
    mirror: active.MIRROR_CURSE !== null,
    invert: active.INVERT_CURSE !== null,
    armedCharacter: active.DOUBLE_TAP_CURSE !== null ? armedCharacter : null,
  };
}

const INK_RGB = [1, 3, 5].map((i) => parseInt(palette.ink.slice(i, i + 2), 16)).join(', ');

/**
 * Background of the dark layer: fully clear up to the radius around the caret
 * (so text inside keeps its normal bone-on-surface contrast), then ink.
 */
export function shadowMask(x: number, y: number, radius = SHADOW_CLEAR_RADIUS_PX): string {
  return (
    `radial-gradient(circle at ${Math.round(x)}px ${Math.round(y)}px, ` +
    `transparent 0px, transparent ${radius}px, rgba(${INK_RGB}, ${SHADOW_DARKNESS}) ${radius + SHADOW_EDGE_PX}px)`
  );
}

/**
 * The game area container (countdown, typing surface and Passage). Hosts the
 * Shadow Flicker layer: a dark mask with a clear circle that follows the caret.
 */
export default function EffectOverlay({ children }: { children: ReactNode }) {
  const { doubleTap, phantom, shadow, mirror, invert } = useLocalEffects();
  const reduced = useReducedMotion();
  const rootRef = useRef<HTMLDivElement>(null);
  const [mounted, setMounted] = useState(shadow);
  const [caret, setCaret] = useState<{ x: number; y: number } | null>(null);

  // One fade in on mount (CSS animation), one fade out before unmount; instant when reduced.
  useEffect(() => {
    if (shadow) {
      setMounted(true);
      return;
    }
    if (!mounted) return;
    if (reduced) {
      setMounted(false);
      return;
    }
    const t = setTimeout(() => setMounted(false), SHADOW_FADE_MS);
    return () => clearTimeout(t);
  }, [shadow, mounted, reduced]);

  const present = shadow || mounted;
  const leaving = present && !shadow && !reduced;

  // The caret moves with every Keystroke, which re-renders this container; measure then.
  useLayoutEffect(() => {
    if (!present) return;
    const root = rootRef.current;
    const el = root?.querySelector<HTMLElement>('[data-cursor]');
    if (!root || !el) return;
    const r = root.getBoundingClientRect();
    const c = el.getBoundingClientRect();
    const x = c.left - r.left + c.width / 2;
    const y = c.top - r.top + c.height / 2;
    setCaret((prev) => (prev && Math.abs(prev.x - x) < 0.5 && Math.abs(prev.y - y) < 0.5 ? prev : { x, y }));
  });

  const cx = caret?.x ?? 0;
  const cy = caret?.y ?? 0;
  return (
    <div
      ref={rootRef}
      data-slot="arena-root"
      data-testid="arena-root"
      data-double-tap={doubleTap ? 'true' : undefined}
      data-phantom={phantom ? 'true' : undefined}
      data-shadow={shadow ? 'true' : undefined}
      data-mirror={mirror ? 'true' : undefined}
      data-invert={invert ? 'true' : undefined}
      // .no-texture lifts it above the grain overlay so the Passage is never textured.
      className="no-texture relative rounded-lg"
    >
      {children}
      {present && (
        <div
          aria-hidden="true"
          data-testid="shadow-mask"
          data-clear-radius={SHADOW_CLEAR_RADIUS_PX}
          data-caret-x={Math.round(cx)}
          data-caret-y={Math.round(cy)}
          data-fade-ms={reduced ? 0 : SHADOW_FADE_MS}
          data-leaving={leaving ? 'true' : undefined}
          className="pointer-events-none absolute inset-0 rounded-lg"
          style={{
            background: shadowMask(cx, cy),
            ...(reduced
              ? {}
              : leaving
                ? { opacity: 0, transition: `opacity ${SHADOW_FADE_MS}ms linear` }
                : { animation: `hex-fade ${SHADOW_FADE_MS}ms linear both` }),
          }}
        />
      )}
    </div>
  );
}
