/**
 * Line layout of the Text_Stream for the windowed Passage_Area (Req 43.28).
 *
 * The 3,700 to 4,000 character stream is laid out once (it never changes
 * during a Match) into fixed-width lines. The Passage_Area then renders only
 * a window of WINDOW_LINES lines around the cursor, so the DOM work per
 * Keystroke is bounded by the window size and not by the Typed_Buffer length.
 */

/** Lines rendered at once (Req 43.28: about 3 lines around the cursor). */
export const WINDOW_LINES = 3;
/** Characters per line; the Passage_Area is exactly this many `ch` wide (monospace). */
export const COLUMNS = 56;

export interface StreamLine {
  /** Index of the first character of the line. */
  start: number;
  /** Index after the last character of the line (exclusive). */
  end: number;
}

export interface StreamLayout {
  lines: StreamLine[];
  /** Index of the line holding character `index`; clamped to the first and last line. */
  lineOf: (index: number) => number;
}

/**
 * Greedy wrap: a line holds at most `columns` characters and breaks after the
 * last space that fits; a word longer than a line is split at `columns`.
 * Every character belongs to exactly one line (spaces stay at the end of their line).
 */
export function layoutStream(text: string, columns: number = COLUMNS): StreamLayout {
  const lines: StreamLine[] = [];
  const width = Math.max(1, Math.floor(columns));
  let start = 0;
  while (start < text.length) {
    let end: number;
    if (start + width >= text.length) {
      end = text.length;
    } else {
      end = start + width;
      const space = text.lastIndexOf(' ', end - 1);
      if (space >= start) end = space + 1;
    }
    lines.push({ start, end });
    start = end;
  }

  const lineOf = (index: number): number => {
    if (lines.length === 0 || index <= 0) return 0;
    if (index >= text.length) return lines.length - 1;
    let lo = 0;
    let hi = lines.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (lines[mid].start <= index) lo = mid;
      else hi = mid - 1;
    }
    return lo;
  };

  return { lines, lineOf };
}

/** Lines [from, to) to render for a cursor at character `cursor`: one line above the cursor line, then the rest. */
export function windowRange(layout: StreamLayout, cursor: number): { from: number; to: number } {
  const total = layout.lines.length;
  const from = Math.max(0, Math.min(layout.lineOf(cursor) - 1, total - WINDOW_LINES));
  return { from, to: Math.min(total, from + WINDOW_LINES) };
}
