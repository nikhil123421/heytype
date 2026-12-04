import { useId } from 'react';

/** Vertical gap (px) the Arena keeps between a Ribbon_Strip and the Passage_Area (Req 46.6: at least 8). */
export const RIBBON_GAP_PX = 16;
/** Tailwind classes that produce RIBBON_GAP_PX between the strip and the passage (`gap-4` = 1rem = 16 px). */
export const RIBBON_GAP_CLASS = 'gap-4';
/** Height of the strip in px (`h-6`). The blood fill stays at least 24 px high (Req 44.3). */
export const RIBBON_HEIGHT_PX = 24;

export interface RibbonStripProps {
  /** Which side of the Passage_Area the strip sits on. Only changes which way the ribbon is stitched. */
  side?: 'above' | 'below';
  className?: string;
}

/**
 * Typewriter-ribbon strip motif (Req 46.6, 46.15). Original SVG: a red ribbon with a black
 * ink band, stitched edges and a procedural ink texture.
 *
 * The strip is a plain in-flow block. It has no absolute or fixed position, no negative margin
 * and no transform, so it can never reach into the Passage_Area; its SVG clips everything to its
 * own 24 px box. It is static (no animation), decorative (aria-hidden) and ignores the pointer.
 * The Arena places it as a flex item next to the passage with a gap of RIBBON_GAP_PX.
 */
export default function RibbonStrip({ side = 'above', className = '' }: RibbonStripProps) {
  const uid = useId().replace(/[^A-Za-z0-9_-]/g, '');
  const tex = `ribbon-tex-${uid}`;
  const rough = `ribbon-rough-${uid}`;
  const stitchY = side === 'above' ? 21 : 3;
  return (
    <svg
      data-testid="ribbon-strip"
      data-side={side}
      aria-hidden="true"
      focusable="false"
      viewBox="0 0 960 24"
      preserveAspectRatio="none"
      className={`pointer-events-none block h-6 w-full shrink-0 overflow-hidden ${className}`}
    >
      <defs>
        <filter id={rough} x="0" y="0" width="100%" height="100%">
          <feTurbulence type="fractalNoise" baseFrequency="0.03 0.5" numOctaves="2" seed="5" result="n" />
          <feDisplacementMap in="SourceGraphic" in2="n" scale="2.4" xChannelSelector="R" yChannelSelector="G" />
        </filter>
        <filter id={tex} x="0" y="0" width="100%" height="100%">
          <feTurbulence type="fractalNoise" baseFrequency="0.9 0.25" numOctaves="2" seed="13" />
          <feColorMatrix type="matrix" values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 0.75 -0.22" />
        </filter>
        <clipPath id={`ribbon-clip-${uid}`}>
          <rect x="0" y="0" width="960" height="24" rx="4" />
        </clipPath>
      </defs>
      <g clipPath={`url(#ribbon-clip-${uid})`}>
        {/* Red ribbon body, a 24 px high filled shape. */}
        <rect x="0" y="0" width="960" height="24" fill="#B3121F" filter={`url(#${rough})`} />
        {/* Black ink band over the lower half. */}
        <rect x="0" y="12" width="960" height="12" fill="#0B0909" filter={`url(#${rough})`} />
        {/* Ink texture: speckle over both tones. */}
        <rect x="0" y="0" width="960" height="24" filter={`url(#${tex})`} opacity="0.55" />
        {/* Stitched edge. */}
        <line
          x1="6"
          y1={stitchY}
          x2="954"
          y2={stitchY}
          stroke="#E8E1D9"
          strokeOpacity="0.5"
          strokeWidth="1"
          strokeDasharray="7 6"
        />
        {/* Spool notches at both ends. */}
        <rect x="0" y="0" width="10" height="24" fill="#0B0909" opacity="0.6" />
        <rect x="950" y="0" width="10" height="24" fill="#0B0909" opacity="0.6" />
      </g>
    </svg>
  );
}
