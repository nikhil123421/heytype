import type { ReactNode } from 'react';
import { FILTER_IDS } from './SvgDefs';

export interface InkRingProps {
  /** Content in the middle, such as a countdown number or avatar. */
  children?: ReactNode;
  size?: number;
  className?: string;
}

/** Circular brush ring around its children. The ring is decorative. */
export default function InkRing({ children, size = 160, className = '' }: InkRingProps) {
  return (
    <div
      className={`relative inline-flex items-center justify-center ${className}`}
      style={{ width: size, height: size }}
      data-testid="ink-ring"
    >
      <svg
        aria-hidden="true"
        focusable="false"
        viewBox="0 0 100 100"
        className="pointer-events-none absolute inset-0 h-full w-full"
      >
        <circle
          cx="50"
          cy="50"
          r="44"
          fill="none"
          stroke="#B3121F"
          strokeWidth="6"
          strokeLinecap="round"
          strokeDasharray="250 27"
          filter={`url(#${FILTER_IDS.ink})`}
        />
      </svg>
      <div className="relative">{children}</div>
    </div>
  );
}
