/**
 * HEYTYPE logo (Req 46.4): the emblem mark plus the custom wordmark, both
 * original SVG art. The accessible name is "HEYTYPE"; the art is decorative.
 */
import { EmblemMark, Wordmark } from '../../illustrations';

export interface LogoProps {
  size?: 'sm' | 'lg';
}

export default function Logo({ size = 'sm' }: LogoProps) {
  const emblem = size === 'lg' ? 'h-12 w-12' : 'h-8 w-8';
  const word = size === 'lg' ? 'h-9' : 'h-6';
  return (
    <span role="img" aria-label="HEYTYPE" data-testid="logo" className="inline-flex items-center gap-2">
      <EmblemMark className={`${emblem} shrink-0`} />
      <Wordmark className={`${word} w-auto shrink-0`} />
    </span>
  );
}
