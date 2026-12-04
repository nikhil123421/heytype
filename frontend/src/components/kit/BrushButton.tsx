import type { ButtonHTMLAttributes, ReactNode } from 'react';
import { FILTER_IDS } from './SvgDefs';

export interface BrushButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'primary' | 'ghost';
  children: ReactNode;
}

/** Real button with a brush-stroke blood fill and a bone label (Req 44.3, 44.17). */
export default function BrushButton({
  variant = 'primary',
  className = '',
  type = 'button',
  children,
  ...rest
}: BrushButtonProps) {
  const fill = variant === 'primary' ? 'var(--rr-blood, #B3121F)' : 'transparent';
  const stroke = variant === 'primary' ? 'none' : 'var(--rr-bone, #E8E1D9)';
  return (
    <button
      type={type}
      data-variant={variant}
      className={`group relative inline-flex min-h-[44px] items-center justify-center px-8 py-3 font-sans text-base font-semibold uppercase tracking-wider text-bone focus:outline-none focus-visible:ring-2 focus-visible:ring-bone focus-visible:ring-offset-2 focus-visible:ring-offset-ink disabled:cursor-not-allowed disabled:opacity-50 ${className}`}
      {...rest}
    >
      <svg
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 h-full w-full"
        preserveAspectRatio="none"
        viewBox="0 0 100 40"
      >
        <rect
          x="2"
          y="4"
          width="96"
          height="32"
          rx="2"
          fill={fill}
          stroke={stroke}
          strokeWidth="1.5"
          vectorEffect="non-scaling-stroke"
          filter={`url(#${FILTER_IDS.brush})`}
        />
      </svg>
      <span className="relative inline-flex items-center">{children}</span>
    </button>
  );
}
