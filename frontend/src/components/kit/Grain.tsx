import { FILTER_IDS } from './SvgDefs';

/** Static fixed grain overlay. No animation. Never place over the Passage_Area (Req 44.7). */
export default function Grain({ className = '' }: { className?: string }) {
  return (
    <svg
      aria-hidden="true"
      focusable="false"
      data-testid="grain"
      className={`pointer-events-none fixed inset-0 z-10 h-full w-full opacity-[0.07] ${className}`}
    >
      <rect width="100%" height="100%" filter={`url(#${FILTER_IDS.grain})`} />
    </svg>
  );
}
