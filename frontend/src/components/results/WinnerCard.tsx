import { motion } from 'motion/react';
import { IllustrationCard, Stamp } from '../kit';
import { fmt, results as t } from '../../copy';
import { useMotionPresets } from '../../hooks/useMotionPresets';

export interface WinnerCardProps {
  /** Winner's Username, or null when the Game_Server declared no Winner (Req 43.12). */
  winnerName: string | null;
}

/** Winner illustration card with a red WINNER stamp, or the no-winner state (Req 44.22, 43.12). */
export default function WinnerCard({ winnerName }: WinnerCardProps) {
  const { reduced, presets } = useMotionPresets();
  const motionMode = reduced ? 'static' : 'animated';

  if (winnerName === null) {
    return (
      <div
        role="status"
        data-testid="no-winner"
        data-motion={motionMode}
        className="flex flex-col items-start gap-4"
      >
        <IllustrationCard
          illustration="door"
          tilt={-1.5}
          className="w-64"
          caption={t.noWinnerCaption}
        />
        <div className="flex flex-col gap-1">
          <p className="font-mono text-xs uppercase tracking-widest text-ash">{t.noWinnerLabel}</p>
          <p className="font-serif text-2xl text-ash">{t.noWinnerLine}</p>
        </div>
      </div>
    );
  }

  return (
    <motion.div
      role="status"
      data-testid="winner-announcement"
      data-motion={motionMode}
      className="flex flex-col items-start gap-3"
      variants={presets.reveal.variants}
      initial="hidden"
      animate="visible"
    >
      <div className="relative">
        <IllustrationCard
          illustration="silhouette"
          tilt={2}
          className="w-64"
          alt={fmt(t.winnerAlt, { name: winnerName })}
          caption={<span data-testid="winner-name">{winnerName}</span>}
        />
        <motion.div
          className="absolute -bottom-3 -right-6"
          variants={presets.stamp.variants}
          initial="hidden"
          animate="visible"
        >
          <Stamp rotate={-10}>{t.winnerStamp}</Stamp>
        </motion.div>
      </div>
      <p className="font-mono text-xs uppercase tracking-widest text-ash">
        {t.winnerLabel}
        <span className="sr-only">{fmt(t.winnerWon, { name: winnerName })}</span>
      </p>
    </motion.div>
  );
}
