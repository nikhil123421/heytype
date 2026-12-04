/**
 * Incoming-power logo cue: centered over the passage area, pointer-transparent,
 * queued so rapid attacks never stack, and 700 ms total (120 ms in, 380 ms hold,
 * 200 ms out) or 1000 ms static under reduced motion.
 */
import { useEffect, useRef, useState } from 'react';
import { useReducedMotion } from '../../hooks/useReducedMotion';
import { useAppStore } from '../../state/store';
import type { Power } from '../../types/domain';
import PowerArt from './PowerArt';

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
        className={`flex items-center justify-center rounded-lg bg-ink/70 p-2.5 shadow-lg ${
          reduced ? '' : 'animate-[hex-power-cue_700ms_linear_both]'
        }`}
      >
        <PowerArt power={current} className="h-14 w-14 drop-shadow-[0_2px_10px_rgba(11,9,9,0.9)]" />
      </div>
    </div>
  );
}
