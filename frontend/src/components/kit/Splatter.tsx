export type SplatterVariant = 1 | 2 | 3;

/** Three original hand-authored splatter shapes. */
const PATHS: Record<SplatterVariant, string> = {
  1: 'M50 12c6 0 8 9 14 11s16-4 18 4-7 11-6 17 12 8 8 15-13 3-16 8 0 15-8 17-10-9-15-11-14 6-20 0 4-13 2-19-14-6-13-14 11-6 14-11-3-14 6-17 10 4 16 0z M88 70c3 0 4 3 3 6s-5 3-6 0 0-6 3-6z M12 30c2 0 3 2 2 4s-4 2-4 0 0-4 2-4z',
  2: 'M30 20c8-6 14 4 22 2s12-12 20-6 2 14 8 20 14 4 12 14-14 6-16 14 4 16-4 20-12-6-20-8-16 8-22 0 2-14-2-22-16-8-14-18 12-8 16-16z M80 10c2 0 3 2 2 4s-4 2-4 0 0-4 2-4z M10 78c3 0 4 3 3 5s-5 2-5-1 0-4 2-4z',
  3: 'M52 8c4 8 2 16 8 20s18-2 22 6-6 14-2 22 14 10 10 20-16 4-22 10-4 18-14 18-10-12-18-16-20 2-22-8 10-14 8-22-14-12-10-22 16-6 22-12 2-16 8-16z M20 12c2 0 3 2 2 4s-4 2-4 0 0-4 2-4z M90 52c2 0 3 2 2 4s-4 2-4 0 0-4 2-4z',
};

export interface SplatterProps {
  variant?: SplatterVariant;
  className?: string;
}

/** Decorative blood splatter (filled shape, never carries information). */
export default function Splatter({ variant = 1, className = '' }: SplatterProps) {
  return (
    <svg
      aria-hidden="true"
      focusable="false"
      data-testid="splatter"
      data-variant={variant}
      viewBox="0 0 100 100"
      className={`pointer-events-none h-32 w-32 ${className}`}
    >
      <path d={PATHS[variant]} className="fill-blood" />
    </svg>
  );
}
