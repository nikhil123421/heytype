/**
 * HEYTYPE wordmark: set type plus a small hexagon with a signal trace (pure SVG,
 * no stock artwork). "HEY" in the text colour, "TYPE" in phosphor green.
 */
export interface LogoProps {
  size?: 'sm' | 'lg';
}

export default function Logo({ size = 'sm' }: LogoProps) {
  const text = size === 'lg' ? 'text-4xl' : 'text-lg';
  const icon = size === 'lg' ? 'h-9 w-9' : 'h-6 w-6';
  return (
    <span role="img" aria-label="HEYTYPE" data-testid="logo" className="inline-flex items-center gap-2">
      <svg viewBox="0 0 24 24" className={`${icon} shrink-0`} aria-hidden="true" focusable="false" fill="none">
        <polygon
          points="12,1.5 21.1,6.75 21.1,17.25 12,22.5 2.9,17.25 2.9,6.75"
          stroke="#C4D59C"
          strokeWidth="1.5"
          strokeLinejoin="round"
        />
        <polyline
          points="5.5,12.5 8.5,12.5 10,8 12.5,16 14.5,10.5 15.5,12.5 18.5,12.5"
          stroke="#C4D59C"
          strokeWidth="1.5"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
      <span aria-hidden="true" className={`font-display ${text} font-bold leading-none tracking-[0.18em]`}>
        <span className="text-ink">HEY</span>
        <span className="text-accent">TYPE</span>
      </span>
    </span>
  );
}
