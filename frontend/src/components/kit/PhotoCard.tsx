import type { ReactNode } from 'react';
import { images, type ImageName } from '../../theme/images';
import { FILTER_IDS } from './SvgDefs';

export interface PhotoCardProps {
  image: ImageName;
  /** Tilt in degrees, clamped to -3..3 (design). */
  tilt?: number;
  /** Informative alt text. Omit for a decorative photo. */
  alt?: string;
  caption?: ReactNode;
  className?: string;
  sizes?: string;
}

/** Tilted card with a torn border and a graded local photograph. */
export default function PhotoCard({
  image,
  tilt = 0,
  alt = '',
  caption,
  className = '',
  sizes = '(min-width: 1024px) 320px, 50vw',
}: PhotoCardProps) {
  const set = images[image];
  const deg = Math.max(-3, Math.min(3, tilt));
  return (
    <figure
      className={`relative inline-block bg-bone p-2 pb-3 text-ink ${className}`}
      style={{ transform: `rotate(${deg}deg)`, filter: `url(#${FILTER_IDS.torn})` }}
      data-testid="photo-card"
    >
      <picture>
        <source type="image/avif" srcSet={set.avif} sizes={sizes} />
        <source type="image/webp" srcSet={set.webp} sizes={sizes} />
        <img
          src={set.src}
          alt={alt}
          width={set.width}
          height={set.height}
          loading="lazy"
          decoding="async"
          className="block h-auto w-full brightness-75 contrast-125 grayscale-[40%]"
        />
      </picture>
      {caption ? <figcaption className="mt-2 text-center font-mono text-sm">{caption}</figcaption> : null}
    </figure>
  );
}
