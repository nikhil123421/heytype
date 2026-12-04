import { createElement, type HTMLAttributes, type ReactNode } from 'react';
import { useInkBleedReveal } from '../../hooks/useInkBleedReveal';
import { inkBleedFilterAt } from '../../theme/motion';

export interface InkBleedProps extends HTMLAttributes<HTMLElement> {
  /** Element to render. Headings and stamp lettering only; never the Passage_Area, timer or WPM (Req 46.8). */
  as?: 'h1' | 'h2' | 'h3' | 'p' | 'span';
  children: ReactNode;
}

/**
 * Lettering that soaks into the page once when it first appears (Req 46.7).
 * Renders its own hidden SVG filter inside the element, so the heading's accessible
 * name is still just its text. Reduced motion swaps the filter for a short fade.
 */
export default function InkBleed({ as = 'span', children, style, ...rest }: InkBleedProps) {
  const { ref, filterRef, filterId, style: reveal, phase, reduced } = useInkBleedReveal<HTMLElement>();
  const v = inkBleedFilterAt(0);
  const filter =
    phase === 'running' && !reduced ? (
      <svg
        aria-hidden="true"
        focusable="false"
        width="0"
        height="0"
        style={{ position: 'absolute', width: 0, height: 0, overflow: 'hidden' }}
      >
        <defs>
          <filter ref={filterRef} id={filterId} x="-10%" y="-30%" width="120%" height="160%">
            <feTurbulence type="fractalNoise" baseFrequency="0.05 0.12" numOctaves="2" seed="5" result="n" />
            <feDisplacementMap in="SourceGraphic" in2="n" scale={v.scale} xChannelSelector="R" yChannelSelector="G" result="d" />
            <feGaussianBlur in="d" stdDeviation={v.blur} result="b" />
            <feColorMatrix
              in="b"
              type="matrix"
              values={`1 0 0 0 0  0 1 0 0 0  0 0 1 0 0  0 0 0 ${v.slope} ${v.intercept}`}
            />
          </filter>
        </defs>
      </svg>
    ) : null;

  return createElement(
    as,
    {
      ref,
      'data-ink-bleed': phase === 'done' ? 'done' : reduced ? 'fade' : 'bleed',
      style: { ...style, ...reveal },
      ...rest,
    },
    filter,
    children,
  );
}
