import type { ReactNode } from 'react';
import type { IllustrationName } from '../../illustrations';
import { images } from '../../theme/images';
import { FILTER_IDS } from './SvgDefs';

export interface IllustrationCardProps {
  /** A scene name (rendered as a local photograph), or a ready-made element. */
  illustration: IllustrationName | ReactNode;
  /** Tilt in degrees, clamped to -3..3 (design). */
  tilt?: number;
  /** Informative accessible name. Omit for a decorative image. */
  alt?: string;
  caption?: ReactNode;
  className?: string;
}

/** Tilted card with a torn border around a self-hosted photograph (Req 44.9). */
export default function IllustrationCard({ illustration, tilt = 0, alt, caption, className = '' }: IllustrationCardProps) {
  const deg = Math.max(-3, Math.min(3, tilt));
  const photo = typeof illustration === 'string' ? images[illustration as IllustrationName] : null;
  return (
    <figure
      className={`relative inline-block bg-bone p-2 pb-3 text-ink ${className}`}
      style={{ transform: `rotate(${deg}deg)`, filter: `url(#${FILTER_IDS.torn})` }}
      data-testid="illustration-card"
    >
      <div className="aspect-[4/3] w-full overflow-hidden bg-ink">
        {photo ? (
          <picture>
            <source type="image/avif" srcSet={photo.avif} sizes="(min-width: 1024px) 320px, 50vw" />
            <source type="image/webp" srcSet={photo.webp} sizes="(min-width: 1024px) 320px, 50vw" />
            <img
              src={photo.src}
              alt={alt ?? ''}
              width={photo.width}
              height={photo.height}
              loading="lazy"
              decoding="async"
              className="block h-full w-full object-cover grayscale-[35%] contrast-125"
            />
          </picture>
        ) : (
          illustration
        )}
      </div>
      {caption ? <figcaption className="mt-2 text-center font-mono text-sm">{caption}</figcaption> : null}
    </figure>
  );
}
