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
  INVERT_CURSE: 'flash',
  THE_WATCHER: 'pulse',
  THE_VISITOR: 'shake',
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
  INVERT_CURSE: 'border-l-warn',
  THE_WATCHER: 'border-l-danger',
  THE_VISITOR: 'border-l-danger',
};

interface Cue {
  id: number;
  /** `event` cues report a one-off result: a Ward block, a cleanse or a Blood Tax removal. */
  kind: 'start' | 'expire' | 'event';
  power: Power;
  role: 'target' | 'caster' | 'self';
  text: string;
}

/** Cue texts of Req 45.39 for one-off results. */
export const CUE_CURSE_BLOCKED = 'Curse blocked';
export const CUE_BLOCKED_BY_WARD = 'Blocked by a ward';
export const CUE_CLEANSED = 'Cleansed';
export const bloodTaxText = (n: number) => `Blood tax: ${n} removed`;

/** Self_Powers have no afflicted target: the cue names the state they grant. */
const SELF_TEXT: Partial<Record<Power, { start: string; expire: string }>> = {
  IRON_WILL: { start: 'Ward up', expire: 'Ward fades' },
  ADRENALINE_RUSH: { start: 'Adrenaline', expire: 'Adrenaline fades' },
};

const keyOf = (e: EffectView) => `${e.power}:${e.caster_id}:${e.target_id}`;

export default function PowerCue() {
  const effects = useAppStore((s) => s.match.effects);
  const myId = useAppStore((s) => s.session.playerId);
  const members = useAppStore((s) => s.room.members);
  const lastBlocked = useAppStore((s) => s.match.lastBlocked);
  const lastCleansed = useAppStore((s) => s.match.lastCleansed);
  const lastRemoval = useAppStore((s) => s.match.lastRemoval);
  const reduced = useReducedMotion();
  const [cues, setCues] = useState<Cue[]>([]);
  const prev = useRef<Map<string, EffectView>>(new Map(effects.map((e) => [keyOf(e), e])));
  const seen = useRef({ blocked: lastBlocked, cleansed: lastCleansed, removalId: lastRemoval?.id ?? 0 });
  const nextId = useRef(1);
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);

  const show = (fresh: Cue[]) => {
    if (fresh.length === 0) return;
    setCues((c) => [...c, ...fresh]);
    for (const cue of fresh) {
      timers.current.push(setTimeout(() => setCues((c) => c.filter((x) => x.id !== cue.id)), CUE_DISPLAY_MS));
    }
  };

  // One-off results. Each fires once per store change (a Blood Tax removal per `lastRemoval.id`).
  useEffect(() => {
    const fresh: Cue[] = [];
    const add = (power: Power, role: Cue['role'], text: string) =>
      fresh.push({ id: nextId.current++, kind: 'event', power, role, text });
    if (lastBlocked !== seen.current.blocked) {
      seen.current.blocked = lastBlocked;
      if (lastBlocked?.target_id === myId) add('IRON_WILL', 'target', CUE_CURSE_BLOCKED);
      else if (lastBlocked?.caster_id === myId) add(lastBlocked.power, 'caster', CUE_BLOCKED_BY_WARD);
    }
    if (lastCleansed !== seen.current.cleansed) {
      seen.current.cleansed = lastCleansed;
      if (lastCleansed) add('EXORCISM', 'self', CUE_CLEANSED);
    }
    if (lastRemoval && lastRemoval.id !== seen.current.removalId) {
      seen.current.removalId = lastRemoval.id;
      add('BLOOD_TAX', 'target', bloodTaxText(lastRemoval.count));
    }
    show(fresh);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lastBlocked, lastCleansed, lastRemoval, myId]);

  useEffect(() => {
    const name = (id: string) => members.find((m) => m.player_id === id)?.username ?? 'an opponent';
    const current = new Map(effects.map((e) => [keyOf(e), e]));
    const fresh: Cue[] = [];
    const make = (e: EffectView, kind: 'start' | 'expire') => {
      const self = e.target_id === myId && e.caster_id === myId;
      const role = self ? 'self' : e.target_id === myId ? 'target' : e.caster_id === myId ? 'caster' : null;
      if (!role) return;
      const p = POWER_NAMES[e.power];
      const selfText = SELF_TEXT[e.power];
      const text =
        role === 'self'
          ? (selfText?.[kind] ?? (kind === 'start' ? `${p} begins.` : `${p} fades.`))
          : role === 'target'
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
    show(fresh);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [effects, myId, members]);

  useEffect(
    () => () => {
      timers.current.forEach(clearTimeout);
    },
    [],
  );

  return (
    <div role="status" aria-live="polite" data-testid="power-cues" className="flex h-8 items-center justify-center gap-2 overflow-hidden">
      {cues.map((c) => {
        const token = getMotion(c.kind === 'expire' ? 'fade' : START_MOTION[c.power], reduced);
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
