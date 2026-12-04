/**
 * Incoming-power symbol cue: centered over the passage area, pointer-transparent,
 * queued so rapid attacks never stack, and 700 ms total (120 ms in, 380 ms hold,
 * 200 ms out) or 1000 ms static under reduced motion.
 */
import { useEffect, useRef, useState } from 'react';
import { playSfx } from '../../audio/sfx';
import { useReducedMotion } from '../../hooks/useReducedMotion';
import { useAppStore } from '../../state/store';
import type { Power } from '../../types/domain';
import { POWER_NAMES, PowerIcon } from '../shop/powerInfo';

export default function IncomingPowerCue() {
  const effects = useAppStore((s) => s.match.effects);
  const myId = useAppStore((s) => s.session.playerId);
  const reduced = useReducedMotion();

  const seen = useRef<Set<string>>(new Set());
  const [queue, setQueue] = useState<Power[]>([]);
  const [current, setCurrent] = useState<Power | null>(null);

  useEffect(() => {
    const incoming: Power[] = [];
    for (const e of effects) {
      if (e.target_id !== myId || e.caster_id === myId) continue;
      const key = `${e.power}:${e.caster_id}:${e.start_time}`;
      if (!seen.current.has(key)) {
        seen.current.add(key);
        incoming.push(e.power);
        if (e.power === 'THE_WATCHER') playSfx('watcher');
        else if (e.power === 'THE_VISITOR') playSfx('visitor');
        else playSfx('hit');
      }
    }
    if (incoming.length > 0) setQueue((q) => [...q, ...incoming]);
  }, [effects, myId]);

  useEffect(() => {
    if (current !== null || queue.length === 0) return;
    const [next, ...rest] = queue;
    setCurrent(next);
    setQueue(rest);
    const ms = reduced ? 1000 : 700;
    const t = setTimeout(() => setCurrent(null), ms);
    return () => clearTimeout(t);
  }, [current, queue, reduced]);

  if (!current) return null;

  return (
    <div
      aria-hidden="true"
      data-testid="incoming-power-cue"
      className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center"
    >
      <div
        className={`flex flex-col items-center gap-1 rounded-md border border-blood bg-ink/90 px-4 py-2 text-bone shadow-lg ${
          reduced ? '' : 'animate-[hex-power-cue_700ms_linear_both]'
        }`}
      >
        <PowerIcon power={current} className="h-7 w-7 text-blood-text" />
        <span className="font-mono text-xs font-semibold uppercase tracking-widest">{POWER_NAMES[current]}</span>
      </div>
    </div>
  );
}
