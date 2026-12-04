import { motion } from 'motion/react';
import { useEffect, useState } from 'react';
import { InkBleed, RedThread } from '../components/kit';
import OpponentCard from '../components/matchmaking/OpponentCard';
import { matchFound as t } from '../copy';
import { useMotionPresets } from '../hooks/useMotionPresets';
import { useAppStore } from '../state/store';

/**
 * Planned start in whole seconds from the server's planned Countdown start.
 * Uses the measured clock offset (serverNow = local + offset). Before the first
 * measurement (offset 0) it falls back to the server time of the message plus
 * the local time since receipt, which is equivalent and needs no sync.
 */
export function secondsToStart(
  found: { countdownStartsAtMs: number; serverTimeMs: number; receivedAtMs: number },
  clockOffsetMs: number,
  nowLocalMs: number,
): number {
  const serverNow =
    clockOffsetMs !== 0 ? nowLocalMs + clockOffsetMs : found.serverTimeMs + (nowLocalMs - found.receivedAtMs);
  return Math.max(0, Math.ceil((found.countdownStartsAtMs - serverNow) / 1000));
}

export default function MatchFoundPage() {
  const found = useAppStore((s) => s.matchmaking.found);
  const username = useAppStore((s) => s.session.username);
  const offset = useAppStore((s) => s.connection.clockOffsetMs);
  const { presets } = useMotionPresets();
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(id);
  }, []);

  if (!found) return null;
  const remaining = secondsToStart(found, offset, now);

  return (
    <main className="mx-auto flex min-h-[70vh] w-full max-w-4xl flex-col items-center justify-center gap-8 px-4 py-10 text-center">
      <p className="font-mono text-xs uppercase tracking-widest text-ash">{t.kicker}</p>
      <InkBleed as="h1" className="font-display text-4xl tracking-wide text-bone sm:text-5xl">{t.heading}</InkBleed>

      <motion.div
        className="flex w-full items-center gap-2"
        variants={presets.reveal.variants}
        initial="hidden"
        animate="visible"
      >
        <OpponentCard role="you" username={username ?? t.you} />
        <div className="relative flex w-24 shrink-0 items-center justify-center" data-testid="vs-slash">
          <RedThread
            points={[
              { x: 70, y: 10 },
              { x: 30, y: 90 },
            ]}
            width={100}
            height={100}
            pins={false}
            className="absolute inset-0 h-full"
          />
          <span className="relative bg-ink px-2 font-display text-4xl text-bone">{t.vs}</span>
        </div>
        <OpponentCard role="opponent" username={found.opponentUsername} />
      </motion.div>

      <p role="status" data-testid="start-indicator" className="font-mono text-lg text-bone">
        {remaining > 0 ? (
          <>
            {t.startsIn} <span className="tabular-nums">{remaining}</span>
          </>
        ) : (
          t.starting
        )}
      </p>
      <p className="text-xs text-ash">{t.note}</p>
    </main>
  );
}