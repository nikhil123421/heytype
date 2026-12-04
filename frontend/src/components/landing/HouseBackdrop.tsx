/**
 * "The house" backdrop (Req 44.17): the hallway illustration full bleed, a slow
 * scroll-linked parallax on the content and a drifting fog layer. Reduced
 * motion removes parallax and drift (Req 44.12). Used by LandingPage only.
 */
import { motion, useScroll, useTransform } from 'motion/react';
import type { ReactNode } from 'react';
import CinematicHero from '../kit/CinematicHero';
import { useMotionPresets } from '../../hooks/useMotionPresets';
import { parallaxRange } from '../../theme/motion';

export default function HouseBackdrop({ children }: { children: ReactNode }) {
  const { reduced, presets } = useMotionPresets();
  const { scrollYProgress } = useScroll();
  const range = parallaxRange(reduced);
  const y = useTransform(scrollYProgress, [0, 1], [0, -range]);

  return (
    <CinematicHero illustration="hallway" className="min-h-[calc(100vh-48px)]">
      {!reduced && (
        <motion.div
          aria-hidden="true"
          data-testid="fog-drift"
          className="pointer-events-none absolute -inset-x-12 inset-y-0 -z-0"
          style={{
            background:
              'radial-gradient(ellipse at 30% 70%, rgba(232,225,217,0.10), transparent 60%), radial-gradient(ellipse at 75% 40%, rgba(232,225,217,0.07), transparent 55%)',
            filter: 'blur(24px)',
          }}
          variants={presets.fogDrift.variants}
          animate="drift"
        />
      )}
      <motion.div style={{ y }} className="relative">
        {children}
      </motion.div>
    </CinematicHero>
  );
}
