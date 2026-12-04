/**
 * Distinct start / expiry cues per Power (Req 32.2) for the Target's arena and
 * the Caster's interface. Cues are display-only notices; they never end an
 * Effect. Rendered outside the (possibly rotated) arena so they stay readable, in a
 * fixed-height in-flow slot above the Passage_Area so no cue ever overlaps it (Req 44.7).
 * Reduced motion swaps flash/shake/pulse for a static or fading cue (Req 32.4).
 */
import { useEffect, useRef, useState } from 'react';
import { useReducedMotion } from '../../hooks/useReducedMotion';
import { useAppStore } from '../../state/store';
import { getMotion, type MotionKind } from '../../theme/motion';
import type { EffectView, Power } from '../../types/domain';
import { POWER_NAMES, PowerIcon } from '../shop/powerInfo';

export const CUE_DISPLAY_MS = 3000;

/** One distinct animation per Power at start; expiry always fades. */
export const START_MOTION: Record<Power, MotionKind> = {
  PHANTOM_FINGERS: 'fade',
  SHADOW_FLICKER: 'pulse',
  SUDDEN_SHIFT: 'flash',
  DOUBLE_TAP_CURSE: 'shake',
  MIRROR_CURSE: 'flash',
  BACKSPACE_BAN: 'shake',
  EXORCISM: 'fade',
  IRON_WILL: 'fade',
  BLOOD_TAX: 'pulse',
  ADRENALINE_RUSH: 'pulse',
};

const TONE: Record<Power, string> = {
  PHANTOM_FINGERS: 'border-l-accent',
  SHADOW_FLICKER: 'border-l-ash',
  SUDDEN_SHIFT: 'border-l-warn',
  DOUBLE_TAP_CURSE: 'border-l-danger',
  MIRROR_CURSE: 'border-l-warn',
  BACKSPACE_BAN: 'border-l-danger',
  EXORCISM: 'border-l-accent',
  IRON_WILL: 'border-l-accent',
  BLOOD_TAX: 'border-l-danger',
  ADRENALINE_RUSH: 'border-l-warn',
};

interface Cue {
  id: number;
  kind: 'start' | 'expire';
  power: Power;
  role: 'target' | 'caster';
  text: string;
}

const keyOf = (e: EffectView) => `${e.power}:${e.caster_id}:${e.target_id}`;

export default function PowerCue() {
  const effects = useAppStore((s) => s.match.effects);
  const myId = useAppStore((s) => s.session.playerId);
  const members = useAppStore((s) => s.room.members);
  const reduced = useReducedMotion();
  const [cues, setCues] = useState<Cue[]>([]);
  const prev = useRef<Map<string, EffectView>>(new Map(effects.map((e) => [keyOf(e), e])));
  const nextId = useRef(1);
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);

  useEffect(() => {
    const name = (id: string) => members.find((m) => m.player_id === id)?.username ?? 'an opponent';
    const current = new Map(effects.map((e) => [keyOf(e), e]));
    const fresh: Cue[] = [];
    const make = (e: EffectView, kind: Cue['kind']) => {
      const role = e.target_id === myId ? 'target' : e.caster_id === myId ? 'caster' : null;
      if (!role) return;
      const p = POWER_NAMES[e.power];
      const text =
        role === 'target'
          ? kind === 'start'
            ? `${p} afflicts you!`
            : `${p} lifts from you.`
          : kind === 'start'
            ? `Your ${p} strikes ${name(e.target_id)}!`
            : `Your ${p} on ${name(e.target_id)} fades.`;
      fresh.push({ id: nextId.current++, kind, power: e.power, role, text });
    };
    current.forEach((e, k) => {
      if (!prev.current.has(k)) make(e, 'start');
    });
    prev.current.forEach((e, k) => {
      if (!current.has(k)) make(e, 'expire');
    });
    prev.current = current;
    if (fresh.length === 0) return;
    setCues((c) => [...c, ...fresh]);
    for (const cue of fresh) {
      timers.current.push(
        setTimeout(() => setCues((c) => c.filter((x) => x.id !== cue.id)), CUE_DISPLAY_MS),
      );
    }
  }, [effects, myId, members]);

  useEffect(
    () => () => {
      timers.current.forEach(clearTimeout);
    },
    [],
  );

  return (
    <div role="status" aria-live="polite" data-testid="power-cues" className="flex h-10 items-center justify-center gap-2 overflow-hidden">
      {cues.map((c) => {
        const token = getMotion(c.kind === 'start' ? START_MOTION[c.power] : 'fade', reduced);
        const animated = token.animation !== 'none';
        return (
          <div
            key={c.id}
            data-testid="power-cue"
            data-power={c.power}
            data-kind={c.kind}
            data-role={c.role}
            data-animation={token.animation}
            style={animated ? { animation: `${token.animation} ${token.durationMs}ms` } : undefined}
            className={`flex items-center gap-2 rounded-md border border-l-4 border-line bg-raised px-4 py-2 text-sm text-bone shadow-lg ${TONE[c.power]}`}
          >
            <PowerIcon power={c.power} className="h-5 w-5" />
            <span>{c.text}</span>
          </div>
        );
      })}
    </div>
  );
}
