import { motion } from 'motion/react';
import { useMotionPresets } from '../../hooks/useMotionPresets';
import { IllustrationCard, TornPanel } from '../kit';

/** "Missing person" poster with the Username and Coin balance from the Game_Server (Req 44.23). */
export default function MissingPoster({ username, coinBalance }: { username: string | null; coinBalance: number }) {
  const { presets } = useMotionPresets();
  return (
    <motion.section
      aria-label="Operator"
      data-testid="missing-poster"
      variants={presets.reveal.variants}
      initial="hidden"
      animate="visible"
      className="pb-3"
    >
      <TornPanel className="grid gap-8 p-8 sm:grid-cols-[240px_1fr]" edges={['top', 'bottom']}>
        <IllustrationCard illustration="silhouette" tilt={-2} caption={username ?? undefined} className="self-start" />
        <div className="flex min-w-0 flex-col gap-4">
          <p className="font-display text-6xl leading-none tracking-wide text-bone">MISSING</p>
          <div className="border-t border-maroon pt-4">
            <p className="font-sans text-xs uppercase tracking-widest text-ash">Operator</p>
            <p className="break-all font-serif text-4xl font-semibold text-bone" data-testid="profile-username">
              {username}
            </p>
          </div>
          <div>
            <p className="font-sans text-xs uppercase tracking-widest text-ash">Coins</p>
            <p className="font-mono text-2xl tabular-nums text-bone" data-testid="profile-balance">
              {coinBalance}
            </p>
          </div>
        </div>
      </TornPanel>
    </motion.section>
  );
}
