import { useId, type ReactNode } from 'react';
import { palette } from '../theme/palette';
import { FILTER_IDS } from '../components/kit/SvgDefs';

/** Shared props of every illustration. Decorative (aria-hidden) unless `title` is given. */
export interface ArtProps {
  className?: string;
  /** Accessible name. Omit for a decorative illustration (aria-hidden). */
  title?: string;
  /** How the art fits its box. Scenes default to "slice" so they fill a card or hero. */
  preserveAspectRatio?: string;
}

/** RED ROOM tokens only; no other colours are introduced (Req 46.3). */
export const C = palette;

export const SCENE_BOX = { w: 640, h: 360 } as const;

interface SvgProps extends ArtProps {
  viewBox: string;
  children: ReactNode;
  /** Overlay the shared procedural grain (SvgDefs filter) at this opacity. 0 disables it. */
  grain?: number;
}

/** <svg> wrapper handling a11y, scaling and the optional grain overlay. */
export function Svg({ viewBox, title, className, preserveAspectRatio = 'xMidYMid slice', grain = 0, children }: SvgProps) {
  const id = useId();
  const [, , w, h] = viewBox.split(' ').map(Number);
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox={viewBox}
      preserveAspectRatio={preserveAspectRatio}
      className={className}
      focusable="false"
      {...(title ? { role: 'img', 'aria-labelledby': id } : { 'aria-hidden': true })}
    >
      {title ? <title id={id}>{title}</title> : null}
      {children}
      {grain > 0 ? (
        <rect width={w} height={h} filter={`url(#${FILTER_IDS.grain})`} opacity={grain} style={{ mixBlendMode: 'overlay' }} />
      ) : null}
    </svg>
  );
}

/** Soft radial glow definition; ids are made unique per instance by the caller. */
export function Glow({ id, color, inner = 0.9, outer = 0 }: { id: string; color: string; inner?: number; outer?: number }) {
  return (
    <radialGradient id={id}>
      <stop offset="0" stopColor={color} stopOpacity={inner} />
      <stop offset="1" stopColor={color} stopOpacity={outer} />
    </radialGradient>
  );
}
