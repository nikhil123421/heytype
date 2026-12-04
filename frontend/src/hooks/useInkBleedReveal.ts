import { useEffect, useId, useRef, useState, type CSSProperties, type RefObject } from 'react';
import { INK_BLEED_MS, INK_BLEED_REDUCED_MS, inkBleedFilterAt } from '../theme/motion';
import { useReducedMotion } from './useReducedMotion';

export type InkBleedPhase = 'running' | 'done';

export interface InkBleedReveal<T extends Element> {
  /** Attach to the element that carries the lettering. */
  ref: RefObject<T | null>;
  /** Attach to the <filter> element rendered by InkBleed; the hook animates its primitives. */
  filterRef: RefObject<SVGFilterElement | null>;
  /** Unique, CSS-safe filter id (no colons). */
  filterId: string;
  /** Spread onto the lettering element. Empty once the reveal is over. */
  style: CSSProperties;
  phase: InkBleedPhase;
  reduced: boolean;
}

function applyFilter(filter: SVGFilterElement | null, p: number): void {
  if (!filter) return;
  const v = inkBleedFilterAt(p);
  filter.querySelector('feDisplacementMap')?.setAttribute('scale', v.scale.toFixed(2));
  filter.querySelector('feGaussianBlur')?.setAttribute('stdDeviation', v.blur.toFixed(2));
  filter
    .querySelector('feColorMatrix')
    ?.setAttribute('values', `1 0 0 0 0  0 1 0 0 0  0 0 1 0 0  0 0 0 ${v.slope} ${v.intercept.toFixed(2)}`);
}

/**
 * Ink-bleed reveal (Req 46.7, 46.8, 46.14). The lettering soaks into the page once, in at most
 * INK_BLEED_MS: an SVG turbulence displacement and blur shrink to zero while an alpha threshold
 * ramps open. When the operating system asks for reduced motion the lettering fades in over
 * INK_BLEED_REDUCED_MS (at most 200 ms) instead.
 *
 * It runs once per mount: the `done` ref is set when the reveal ends, and the effect has no
 * dependencies, so a re-render, a changed preference or a StrictMode re-run never repeats it.
 * Never use it for the Passage_Area, the Typed_Buffer, the timer or the WPM (Req 46.8).
 */
export function useInkBleedReveal<T extends Element = HTMLElement>(): InkBleedReveal<T> {
  const reduced = useReducedMotion();
  const reducedRef = useRef(reduced);
  reducedRef.current = reduced;
  const done = useRef(false);
  const ref = useRef<T | null>(null);
  const filterRef = useRef<SVGFilterElement | null>(null);
  const filterId = `ink-${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`;
  const [phase, setPhase] = useState<InkBleedPhase>('running');

  useEffect(() => {
    if (done.current) return;
    let raf = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const finish = () => {
      done.current = true;
      setPhase('done');
    };

    if (reducedRef.current || typeof requestAnimationFrame !== 'function') {
      // The CSS fade (style.animation) runs on its own; just end the phase afterwards.
      timer = setTimeout(finish, INK_BLEED_REDUCED_MS);
    } else {
      const start = performance.now();
      applyFilter(filterRef.current, 0);
      const tick = () => {
        const p = Math.min(1, (performance.now() - start) / INK_BLEED_MS);
        applyFilter(filterRef.current, 1 - (1 - p) * (1 - p));
        if (p < 1) raf = requestAnimationFrame(tick);
        else finish();
      };
      raf = requestAnimationFrame(tick);
    }
    return () => {
      if (raf) cancelAnimationFrame(raf);
      if (timer) clearTimeout(timer);
    };
  }, []);

  let style: CSSProperties = {};
  if (phase === 'running') {
    style = reduced
      ? { animation: `hex-fade ${INK_BLEED_REDUCED_MS}ms ease-out 1 both` }
      : { filter: `url(#${filterId})` };
  }
  return { ref, filterRef, filterId, style, phase, reduced };
}
