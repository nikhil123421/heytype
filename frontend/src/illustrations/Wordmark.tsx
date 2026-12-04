import { C, Svg, type ArtProps } from './Art';

/**
 * Custom HEYTYPE lettering drawn from stroked paths (not a font): square
 * terminals, a slanted H bar, a round-bowled P and a torn-ribbon
 * underline. "HEY" is bone and "TYPE" is blood-text, both at least 4.5:1 on
 * the dark surfaces.
 */
const LETTERS: Record<string, string> = {
  H: 'M3 3V33M23 3V33M3 24L23 12',
  E: 'M23 3H3V33H23M3 18H17',
  Y: 'M2 3L13 19L24 3M13 19V33',
  T: 'M1 3H25M13 3V33',
  P: 'M3 33V3H16A8 8 0 0 1 16 19H3',
};
const WORD = ['H', 'E', 'Y', 'T', 'Y', 'P', 'E'] as const;
const ADVANCE = 30;
const GAP = 12;

export default function Wordmark({ className, title }: ArtProps) {
  return (
    <Svg viewBox="0 0 220 46" className={className} title={title} preserveAspectRatio="xMinYMid meet">
      <g fill="none" strokeWidth="6" strokeLinejoin="miter" strokeLinecap="butt">
        {WORD.map((ch, i) => (
          <path
            key={i}
            d={LETTERS[ch]}
            transform={`translate(${i * ADVANCE + (i > 2 ? GAP : 0)} 0)`}
            stroke={i < 3 ? C.bone : C.bloodText}
          />
        ))}
      </g>
      <polygon points="0,40 212,40 220,46 8,46" fill={C.blood} />
    </Svg>
  );
}


