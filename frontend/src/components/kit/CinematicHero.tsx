import type { ReactNode } from 'react';
import { ILLUSTRATIONS, type IllustrationName } from '../../illustrations';

export interface CinematicHeroProps {
  /** An illustration name, or a ready-made element. */
  illustration: IllustrationName | ReactNode;
  children?: ReactNode;
  className?: string;
}

/**
 * Full-bleed inline illustration. A dark ink and maroon gradient keeps overlaid
 * text at 4.5:1 or better. Parallax and fog drift come from the motion presets (task 24.4).
 */
export default function CinematicHero({ illustration, children, className = '' }: CinematicHeroProps) {
  const Art = typeof illustration === 'string' ? ILLUSTRATIONS[illustration as IllustrationName] : null;
  return (
    <section className={`relative isolate overflow-hidden bg-ink ${className}`} data-testid="cinematic-hero">
      <div aria-hidden="true" data-testid="hero-art" className="absolute inset-0 -z-20 brightness-75">
        {Art ? <Art className="block h-full w-full" /> : illustration}
      </div>
      <div
        aria-hidden="true"
        data-testid="hero-gradient"
        className="absolute inset-0 -z-10"
        style={{
          background:
            'linear-gradient(to top, rgba(11,9,9,0.95) 0%, rgba(58,10,16,0.6) 50%, rgba(11,9,9,0.75) 100%)',
        }}
      />
      <div className="relative">{children}</div>
    </section>
  );
}
