import { FILTER_IDS } from './SvgDefs';

export interface TornEdgeProps {
  /** Which side of the parent the torn strip hugs. */
  position?: 'top' | 'bottom';
  /** Fill color, defaults to the surface the strip blends into. */
  fill?: string;
  className?: string;
}

/** Decorative torn-paper strip with a displaced edge (Req 44.8). */
export default function TornEdge({ position = 'bottom', fill = '#141112', className = '' }: TornEdgeProps) {
  const pos = position === 'top' ? 'top-0 -translate-y-1/2' : 'bottom-0 translate-y-1/2';
  return (
    <svg
      aria-hidden="true"
      focusable="false"
      data-testid="torn-edge"
      className={`pointer-events-none absolute inset-x-0 h-4 w-full ${pos} ${className}`}
      preserveAspectRatio="none"
      viewBox="0 0 100 10"
    >
      <rect x="-2" y="2" width="104" height="6" fill={fill} filter={`url(#${FILTER_IDS.torn})`} />
    </svg>
  );
}
