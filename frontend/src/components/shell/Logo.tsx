/**
 * HEYTYPE wordmark (Req 44.5): Butcherman lettering (32 px and above only) plus
 * a small hexagon with a signal trace, pure SVG with palette colours.
 * "HEY" in bone, "TYPE" in blood-text.
 */
export interface LogoProps {
  size?: 'sm' | 'lg';
}

export default function Logo({ size = 'sm' }: LogoProps) {
  // Butcherman is only legible and allowed at 32 px or more.
  const text = size === 'lg' ? 'text-5xl' : 'text-[2rem]';
  const icon = size === 'lg' ? 'h-10 w-10' : 'h-7 w-7';
  return (
    <span role="img" aria-label="HEYTYPE" data-testid="logo" className="inline-flex items-center gap-2">
      <svg
        viewBox="0 0 24 24"
        className={`${icon} shrink-0 text-blood-text`}
        aria-hidden="true"
        focusable="false"
        fill="none"
      >
        <polygon
          points="12,1.5 21.1,6.75 21.1,17.25 12,22.5 2.9,17.25 2.9,6.75"
          stroke="currentColor"
          strokeWidth="1.5"
          strokeLinejoin="round"
        />
        <polyline
          points="5.5,12.5 8.5,12.5 10,8 12.5,16 14.5,10.5 15.5,12.5 18.5,12.5"
          className="text-bone"
          stroke="currentColor"
          strokeWidth="1.5"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
      <span aria-hidden="true" className={`font-display ${text} font-normal leading-none tracking-wide`}>
        <span className="text-bone">HEY</span>
        <span className="text-blood-text">TYPE</span>
      </span>
    </span>
  );
}
