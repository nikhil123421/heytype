/**
 * Windowed Passage_Area (Req 43.28, 44.6, 44.7, 44.20).
 *
 * Only WINDOW_LINES (3) lines of the Text_Stream around the cursor are in the
 * DOM. Each line is a memoized component that is re-rendered only when its own
 * slice of the Typed_Buffer, the cursor position, the armed marker or the fog
 * changes, so one Keystroke touches at most the cursor line and the line the
 * cursor just left, and the work does not grow with the buffer length.
 *
 * Styling: a calm surface-1 panel, IBM Plex Mono, correct text in bone, untyped
 * text in ash, a static bone caret, and red only for Mistakes (blood-text on a
 * blood tint with an underline, so a Mistake is never colour alone). No grain,
 * vignette, blur or blend layer sits over this panel; the grain overlay is
 * rendered only around it (AppShell) and the arena root carries `.no-texture`.
 *
 * Structure:
 *  - the root (`data-slot="passage"`) is the container Fog of Fear blurs;
 *  - the cursor is its own `<span data-cursor>` so it can stay unblurred;
 *  - a Phantom_Placeholder is shown as a flagged glyph marked as a Mistake; the
 *    pressed character is never known to the client;
 *  - the "press again" label of an armed character sits in a reserved row of the
 *    panel, so it never covers any text.
 */
import { memo, useMemo, useRef, type ReactElement } from 'react';
import { isPhantom, type TypedBuffer, type TypedEntry } from '../../types/domain';
import { COLUMNS, layoutStream, windowRange } from './layoutStream';

export const PHANTOM_GLYPH = '▒';
export const ARMED_HINT = 'press again';

export type CharState = 'correct' | 'mistake' | 'phantom' | 'pending';

export function charState(passage: string, buffer: TypedBuffer, i: number): CharState {
  const entry = buffer[i];
  if (entry === undefined) return 'pending';
  if (isPhantom(entry)) return 'phantom';
  return entry.c === passage[i] ? 'correct' : 'mistake';
}

/** Mistake: blood-text on a 28% blood tint (4.7:1 on surface-1) with an underline. */
const MISTAKE_CLASS = 'bg-blood/[0.28] text-blood-text underline decoration-blood-text decoration-2 underline-offset-4';

export const CHAR_CLASS: Record<CharState, string> = {
  correct: 'text-bone',
  mistake: MISTAKE_CLASS,
  phantom: `${MISTAKE_CLASS} outline-dashed outline-1 -outline-offset-1 outline-blood-text`,
  pending: 'text-ash',
};

const CURRENT_CLASS = 'text-bone';
const ARMED_CLASS = 'rounded-sm outline outline-2 outline-amber';

function sameEntry(a: TypedEntry | undefined, b: TypedEntry | undefined): boolean {
  if (a === b) return true;
  if (a === undefined || b === undefined) return false;
  return a.c === b.c;
}

interface LineProps {
  index: number;
  /** Text of this line only. */
  text: string;
  /** Index of the line's first character in the stream. */
  start: number;
  /** Typed entries covering this line (shorter than `text` where untyped). */
  entries: TypedEntry[];
  /** Offset of the cursor in this line, or -1. */
  cursorAt: number;
  armed: boolean;
  fogBlurPx: number;
}

function sameLine(prev: LineProps, next: LineProps): boolean {
  if (
    prev.index !== next.index ||
    prev.text !== next.text ||
    prev.start !== next.start ||
    prev.cursorAt !== next.cursorAt ||
    prev.armed !== next.armed ||
    prev.fogBlurPx !== next.fogBlurPx ||
    prev.entries.length !== next.entries.length
  ) {
    return false;
  }
  for (let i = 0; i < next.entries.length; i++) if (!sameEntry(prev.entries[i], next.entries[i])) return false;
  return true;
}

interface CharProps {
  state: CharState;
  ch: string;
  current: boolean;
  armed: boolean;
  fogBlurPx: number;
}

/** One character; memoized on primitives so a Keystroke re-renders only the characters whose state changed. */
const Char = memo(function Char({ state, ch, current, armed, fogBlurPx }: CharProps) {
  const cls = [CHAR_CLASS[state]];
  if (current && state === 'pending') cls.push(CURRENT_CLASS);
  if (armed) cls.push(ARMED_CLASS);
  return (
    <span
      data-state={state}
      data-current={current ? 'true' : undefined}
      data-mistake={state === 'mistake' || state === 'phantom' ? 'true' : undefined}
      data-armed={armed ? 'true' : undefined}
      title={state === 'phantom' ? 'Phantom keystroke (mistake)' : undefined}
      style={fogBlurPx > 0 ? { filter: `blur(${fogBlurPx}px)` } : undefined}
      className={cls.join(' ')}
    >
      {state === 'phantom' ? PHANTOM_GLYPH : ch}
    </span>
  );
});

const CURSOR = (
  <span
    key="cursor"
    data-cursor="true"
    data-testid="cursor"
    aria-hidden="true"
    className="-mr-0.5 inline-block h-[1.2em] w-0 border-l-2 border-bone align-middle"
  />
);

interface CachedChar {
  sig: string;
  el: ReactElement;
}

/**
 * A line renders at most COLUMNS characters. Elements are cached per character
 * and reused while its state is unchanged, so a Keystroke creates (and React
 * reconciles) only the one or two characters that changed, not the whole line.
 */
const Line = memo(function Line({ index, text, entries, cursorAt, armed, fogBlurPx }: LineProps) {
  const cache = useRef<CachedChar[]>([]);
  const nodes: ReactElement[] = [];
  for (let i = 0; i < text.length; i++) {
    if (i === cursorAt) nodes.push(CURSOR);
    const entry = entries[i];
    const state: CharState = entry === undefined ? 'pending' : isPhantom(entry) ? 'phantom' : entry.c === text[i] ? 'correct' : 'mistake';
    const isCurrent = i === cursorAt;
    const isArmed = armed && isCurrent;
    const sig = `${text[i]}|${state}|${isCurrent ? 1 : 0}|${isArmed ? 1 : 0}|${fogBlurPx}`;
    let cached = cache.current[i];
    if (cached === undefined || cached.sig !== sig) {
      cached = {
        sig,
        el: <Char key={i} state={state} ch={text[i]} current={isCurrent} armed={isArmed} fogBlurPx={fogBlurPx} />,
      };
      cache.current[i] = cached;
    }
    nodes.push(cached.el);
  }
  return (
    <div data-line={index} className="h-10 leading-10">
      {nodes}
    </div>
  );
}, sameLine);

export interface PassageDisplayProps {
  passage: string;
  buffer: TypedBuffer;
  /** Fog of Fear: blur radius in px applied to every character except the cursor (Req 20.1, 20.4). */
  fogBlurPx?: number;
  /** Double Tap: the pending Armed_Character from the last ack; marks the cursor position (Req 19.12). */
  armedCharacter?: string | null;
}

export default function PassageDisplay({ passage, buffer, fogBlurPx = 0, armedCharacter = null }: PassageDisplayProps) {
  const layout = useMemo(() => layoutStream(passage, COLUMNS), [passage]);
  const { from, to } = windowRange(layout, buffer.length);

  let correctPrefix = 0;
  while (correctPrefix < buffer.length && charState(passage, buffer, correctPrefix) === 'correct') correctPrefix++;
  let mistakes = 0;
  for (let i = 0; i < buffer.length; i++) {
    const s = charState(passage, buffer, i);
    if (s === 'mistake' || s === 'phantom') mistakes++;
  }

  const armedOn = armedCharacter !== null;
  const lines = [];
  for (let n = from; n < to; n++) {
    const { start, end } = layout.lines[n];
    const cursorAt = buffer.length >= start && buffer.length < end ? buffer.length - start : -1;
    lines.push(
      <Line
        key={n}
        index={n}
        text={passage.slice(start, end)}
        start={start}
        entries={buffer.slice(start, Math.min(end, buffer.length))}
        cursorAt={cursorAt}
        armed={armedOn && cursorAt >= 0}
        fogBlurPx={fogBlurPx}
      />,
    );
  }

  return (
    <div
      data-slot="passage"
      data-testid="passage"
      role="group"
      aria-label={`Passage, ${correctPrefix} of ${passage.length} characters correct, ${mistakes} mistakes`}
      className="mx-auto w-full max-w-5xl rounded-lg border border-maroon bg-surface-1 px-8 pb-6 pt-2 font-mono text-2xl tracking-normal"
    >
      {/* Reserved row: the layout never shifts when a Double Tap marker appears. */}
      <div className="flex h-5 items-center justify-end text-xs uppercase tracking-widest text-amber">
        {armedOn && <span data-testid="armed-hint">{ARMED_HINT}</span>}
      </div>
      <div
        data-layer="text"
        data-fog={fogBlurPx > 0 ? 'true' : undefined}
        style={{ width: `${COLUMNS}ch` }}
        className="mx-auto h-[7.5rem] max-w-full overflow-hidden whitespace-pre"
      >
        {lines}
      </div>
    </div>
  );
}
