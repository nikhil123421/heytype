import type { ReactNode } from 'react';
import type { IllustrationName } from '../../illustrations';
import { images } from '../../theme/images';

export interface CinematicHeroProps {
  /** A scene name (rendered as a local photograph), or a ready-made element. */
  illustration: IllustrationName | ReactNode;
  children?: ReactNode;
  className?: string;
}

/**
 * Full-bleed self-hosted photograph. A dark ink and maroon gradient keeps overlaid
 * text at 4.5:1 or better. Loaded eagerly because it is above the fold.
 */
export default function CinematicHero({ illustration, children, className = '' }: CinematicHeroProps) {
  const photo = typeof illustration === 'string' ? images[illustration as IllustrationName] : null;
  return (
    <section className={`relative isolate overflow-hidden bg-ink ${className}`} data-testid="cinematic-hero">
      <div aria-hidden="true" data-testid="hero-art" className="absolute inset-0 -z-20">
        {photo ? (
          <picture>
            <source type="image/avif" srcSet={photo.avif} sizes="100vw" />
            <source type="image/webp" srcSet={photo.webp} sizes="100vw" />
            <img
              src={photo.src}
              alt=""
              width={photo.width}
              height={photo.height}
              loading="eager"
              fetchPriority="high"
              decoding="async"
              className="h-full w-full object-cover brightness-50 contrast-125"
            />
          </picture>
        ) : (
          illustration
        )}
      </div>
      <div
        aria-hidden="true"
        data-testid="hero-gradient"
        className="absolute inset-0 -z-10"
        style={{
          background:
            'linear-gradient(to top, rgba(11,9,9,0.95) 0%, rgba(58,10,16,0.7) 50%, rgba(11,9,9,0.8) 100%)',
        }}
      />
      <div className="relative">{children}</div>
    </section>
  );
}
