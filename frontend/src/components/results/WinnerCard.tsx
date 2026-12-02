import { motion } from 'motion/react';
import { PhotoCard, Stamp } from '../kit';
import { useMotionPresets } from '../../hooks/useMotionPresets';

export interface WinnerCardProps {
  /** Winner's Username, or null when the Game_Server declared no Winner (Req 43.12). */
  winnerName: string | null;
}

/** Winner photo card with a red SURVIVOR stamp, or the no-survivor state (Req 44.22, 43.12). */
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
        <PhotoCard
          image="door"
          tilt={-1.5}
          className="w-64"
          sizes="256px"
          caption="The door stays shut"
        />
        <div className="flex flex-col gap-1">
          <p className="font-mono text-xs uppercase tracking-widest text-ash">NO WINNER</p>
          <p className="font-serif text-2xl text-ash">No survivor this night. The crypt stays silent.</p>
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
        <PhotoCard
          image="silhouette"
          tilt={2}
          className="w-64"
          sizes="256px"
          alt={`Portrait of the survivor, ${winnerName}`}
          caption={<span data-testid="winner-name">{winnerName}</span>}
        />
        <motion.div
          className="absolute -bottom-3 -right-6"
          variants={presets.stamp.variants}
          initial="hidden"
          animate="visible"
        >
          <Stamp rotate={-10}>SURVIVOR</Stamp>
        </motion.div>
      </div>
      <p className="font-mono text-xs uppercase tracking-widest text-ash">
        Winner
        <span className="sr-only">: {winnerName} claims the crown</span>
      </p>
    </motion.div>
  );
}
