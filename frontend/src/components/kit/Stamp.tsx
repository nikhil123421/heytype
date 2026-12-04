import InkBleed from './InkBleed';
import { FILTER_IDS } from './SvgDefs';

export interface StampProps {
  /** Label such as WINNER, READY or CAPPED. The lettering bleeds in once (Req 46.7). */
  children: string;
  /** Rotation in degrees. */
  rotate?: number;
  className?: string;
}

/**
 * Rubber-stamp label. The text stays real text (readable by assistive
 * technology); only the border is roughened by the filter. blood-text on dark
 * surfaces keeps at least 4.5:1 (Req 44.2).
 */
export default function Stamp({ children, rotate = -8, className = '' }: StampProps) {
  return (
    <span
      data-testid="stamp"
      className={`inline-block select-none border-4 border-blood-text px-4 py-1 font-sans text-2xl font-extrabold uppercase tracking-widest text-blood-text ${className}`}
      style={{ transform: `rotate(${rotate}deg)`, filter: `url(#${FILTER_IDS.torn})` }}
    >
      <InkBleed>{children}</InkBleed>
    </span>
  );
}
