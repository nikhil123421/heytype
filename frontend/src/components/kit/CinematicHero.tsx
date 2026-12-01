import type { ReactNode } from 'react';
import { images, type ImageName } from '../../theme/images';

export interface CinematicHeroProps {
  image: ImageName;
  children?: ReactNode;
  className?: string;
}

/**
 * Full-bleed photo with CSS grading. The photo is eager (it is the first
 * viewport). A dark ink and maroon gradient keeps overlaid text at 4.5:1 or
 * better. Parallax and fog drift come from the motion presets (task 24.4).
 */
export default function CinematicHero({ image, children, className = '' }: CinematicHeroProps) {
  const set = images[image];
  return (
    <section className={`relative isolate overflow-hidden bg-ink ${className}`} data-testid="cinematic-hero">
      <picture>
        <source type="image/avif" srcSet={set.avif} sizes="100vw" />
        <source type="image/webp" srcSet={set.webp} sizes="100vw" />
        <img
          src={set.src}
          alt=""
          width={set.width}
          height={set.height}
          loading="eager"
          decoding="async"
          fetchPriority="high"
          className="absolute inset-0 -z-20 h-full w-full object-cover brightness-50 contrast-125 grayscale-[30%]"
        />
      </picture>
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
