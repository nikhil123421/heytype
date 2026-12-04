import type { ReactNode } from 'react';
import { ILLUSTRATIONS, type IllustrationName } from '../../illustrations';
import { FILTER_IDS } from './SvgDefs';

export interface IllustrationCardProps {
  /** An illustration name, or a ready-made element (e.g. a custom SVG). */
  illustration: IllustrationName | ReactNode;
  /** Tilt in degrees, clamped to -3..3 (design). */
  tilt?: number;
  /** Informative accessible name. Omit for a decorative illustration. */
  alt?: string;
  caption?: ReactNode;
  className?: string;
}

/** Tilted card with a torn border around an original inline-SVG illustration (Req 46.3, 46.5). */
export default function IllustrationCard({ illustration, tilt = 0, alt, caption, className = '' }: IllustrationCardProps) {
  const deg = Math.max(-3, Math.min(3, tilt));
  const Art = typeof illustration === 'string' ? ILLUSTRATIONS[illustration as IllustrationName] : null;
  return (
    <figure
      className={`relative inline-block bg-bone p-2 pb-3 text-ink ${className}`}
      style={{ transform: `rotate(${deg}deg)`, filter: `url(#${FILTER_IDS.torn})` }}
      data-testid="illustration-card"
    >
      <div className="aspect-[4/3] w-full overflow-hidden bg-ink">
        {Art ? <Art className="block h-full w-full" title={alt} /> : illustration}
      </div>
      {caption ? <figcaption className="mt-2 text-center font-mono text-sm">{caption}</figcaption> : null}
    </figure>
  );
}
