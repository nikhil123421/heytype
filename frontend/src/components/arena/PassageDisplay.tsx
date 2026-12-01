/**
 * Passage with the player's typed buffer marked (Req 10.2, 10.3, 10.6, 21.11, 32.12).
 *
 * Structure:
 *  - the root (`data-slot="passage"`) is the container Fog of Fear blurs;
 *  - the cursor is its own `<span data-cursor>` so it can stay unblurred;
 *  - a Phantom_Placeholder is shown as a flagged glyph marked as a Mistake; the
 *    pressed character is never known to the client.
 * Every state is distinguishable without colour: correct is plain light text,
 * a Mistake is underlined with a tint, a placeholder is a dashed-outline glyph,
 * the current position carries the caret and an underline.
 * The text sits on a solid surface; the grain/scanline overlay never covers it
 * (the arena root carries `.no-texture`).
 */
import { isPhantom, type TypedBuffer } from '../../types/domain';

export const PHANTOM_GLYPH = '▒';
export const ARMED_HINT = 'press again';

export type CharState = 'correct' | 'mistake' | 'phantom' | 'pending';

export function charState(passage: string, buffer: TypedBuffer, i: number): CharState {
  const entry = buffer[i];
  if (entry === undefined) return 'pending';
  if (isPhantom(entry)) return 'phantom';
  return entry.c === passage[i] ? 'correct' : 'mistake';
}

export const CHAR_CLASS: Record<CharState, string> = {
  correct: 'text-ink',
  mistake: 'bg-danger/15 text-danger underline decoration-danger decoration-2 underline-offset-4',
  phantom: 'bg-danger/15 text-danger outline-dashed outline-1 -outline-offset-1 outline-danger',
  pending: 'text-ink-secondary',
};

/** Extra classes for the character at the cursor position. */
const CURRENT_CLASS = 'text-ink underline decoration-accent decoration-2 underline-offset-4';

export interface PassageDisplayProps {
  passage: string;
  buffer: TypedBuffer;
  /** Fog of Fear: blur radius in px applied to every character except the cursor (Req 20.1, 20.4). */
  fogBlurPx?: number;
  /** Double Tap: the pending Armed_Character from the last ack; marks the cursor position (Req 19.12). */
  armedCharacter?: string | null;
}

export default function PassageDisplay({ passage, buffer, fogBlurPx = 0, armedCharacter = null }: PassageDisplayProps) {
  let correctPrefix = 0;
  while (correctPrefix < buffer.length && charState(passage, buffer, correctPrefix) === 'correct') correctPrefix++;
  const mistakes = buffer.filter((_, i) => {
    const s = charState(passage, buffer, i);
    return s === 'mistake' || s === 'phantom';
  }).length;

  const nodes = [];
  for (let i = 0; i < passage.length; i++) {
    const isCurrent = i === buffer.length;
    if (isCurrent) {
      nodes.push(
        <span
          key="cursor"
          data-cursor="true"
          data-testid="cursor"
          aria-hidden="true"
          className="relative inline-block h-[1.2em] w-[3px] translate-y-1 rounded-sm bg-accent"
        >
          {armedCharacter !== null && (
            <span
              data-testid="armed-hint"
              className="absolute -top-[1.35em] left-0 whitespace-nowrap rounded bg-raised px-1.5 font-sans text-xs uppercase leading-5 tracking-wider text-warn"
            >
              {ARMED_HINT}
            </span>
          )}
        </span>,
      );
    }
    const state = charState(passage, buffer, i);
    const armed = armedCharacter !== null && isCurrent;
    const cls = [CHAR_CLASS[state]];
    if (isCurrent && state === 'pending') cls.push(CURRENT_CLASS);
    if (armed) cls.push('rounded outline outline-2 outline-warn');
    nodes.push(
      <span
        key={i}
        data-state={state}
        data-current={isCurrent ? 'true' : undefined}
        data-mistake={state === 'mistake' || state === 'phantom' ? 'true' : undefined}
        data-armed={armed ? 'true' : undefined}
        title={armed ? `Armed: ${armedCharacter}` : state === 'phantom' ? 'Phantom keystroke (mistake)' : undefined}
        style={fogBlurPx > 0 ? { filter: `blur(${fogBlurPx}px)` } : undefined}
        className={cls.join(' ')}
      >
        {state === 'phantom' ? PHANTOM_GLYPH : passage[i]}
      </span>,
    );
  }

  return (
    <div
      data-slot="passage"
      data-testid="passage"
      role="group"
      aria-label={`Passage, ${correctPrefix} of ${passage.length} characters correct, ${mistakes} mistakes`}
      className="mx-auto w-full max-w-5xl rounded-lg border border-line bg-surface px-8 py-9 font-mono text-2xl leading-[1.7] tracking-normal lg:text-[1.75rem]"
    >
      <div data-layer="text" data-fog={fogBlurPx > 0 ? 'true' : undefined} className="whitespace-pre-wrap break-words">
        {nodes}
      </div>
    </div>
  );
}
