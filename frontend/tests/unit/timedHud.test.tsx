import { act, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { layoutStream, windowRange, WINDOW_LINES } from '../../src/components/arena/layoutStream';
import { countBufferStats, liveNetWpm, liveWpm, monkeytypeCorrectChars } from '../../src/components/arena/LocalStats';
import { laneFillPercent, leaderCharsOf } from '../../src/components/arena/OpponentProgressLane';
import PassageDisplay from '../../src/components/arena/PassageDisplay';
import RaceTimer, { formatClock, LOW_TIME_MS, remainingMatchMs, resolveDeadlineMs } from '../../src/components/arena/RaceTimer';
import type { TypedBuffer } from '../../src/types/domain';

function makeStream(length: number): string {
  const words = ['the', 'static', 'hums', 'below', 'a', 'dead', 'channel', 'and', 'nobody', 'answers'];
  let out = '';
  let i = 0;
  while (out.length < length) out += (out ? ' ' : '') + words[i++ % words.length];
  return out.slice(0, length);
}

describe('layoutStream', () => {
  const text = makeStream(4000);

  it('puts every character in exactly one line of at most `columns` chars', () => {
    const layout = layoutStream(text, 56);
    let next = 0;
    for (const [i, l] of layout.lines.entries()) {
      expect(l.start).toBe(next);
      expect(l.end - l.start).toBeLessThanOrEqual(56);
      expect(l.end).toBeGreaterThan(l.start);
      expect(layout.lineOf(l.start)).toBe(i);
      expect(layout.lineOf(l.end - 1)).toBe(i);
      next = l.end;
    }
    expect(next).toBe(text.length);
  });

  it('wraps after spaces and splits words longer than a line', () => {
    const wrapped = layoutStream('aaa bbb ccc', 8);
    expect(wrapped.lines.map((l) => 'aaa bbb ccc'.slice(l.start, l.end))).toEqual(['aaa bbb ', 'ccc']);
    const hard = layoutStream('abcdefghij', 4);
    expect(hard.lines.map((l) => 'abcdefghij'.slice(l.start, l.end))).toEqual(['abcd', 'efgh', 'ij']);
  });

  it('clamps lineOf and handles empty text', () => {
    const layout = layoutStream('ab cd', 3);
    expect(layout.lineOf(-1)).toBe(0);
    expect(layout.lineOf(999)).toBe(layout.lines.length - 1);
    expect(layoutStream('', 10).lines).toEqual([]);
  });

  it('windows about three lines around the cursor line', () => {
    const layout = layoutStream(text, 56);
    const total = layout.lines.length;
    expect(windowRange(layout, 0)).toEqual({ from: 0, to: WINDOW_LINES });
    const mid = layout.lines[10].start;
    expect(windowRange(layout, mid)).toEqual({ from: 9, to: 12 });
    expect(windowRange(layout, text.length)).toEqual({ from: total - WINDOW_LINES, to: total });
  });
});

describe('windowed PassageDisplay', () => {
  it('keeps the rendered character count bounded over 4,000 keystrokes', () => {
    const stream = makeStream(4000);
    const buffer: TypedBuffer = [];
    const { rerender } = render(<PassageDisplay passage={stream} buffer={buffer} />);
    let maxRendered = 0;
    for (let i = 0; i < stream.length; i++) {
      buffer.push({ c: stream[i] });
      rerender(<PassageDisplay passage={stream} buffer={[...buffer]} />);
      const rendered = document.querySelectorAll('[data-state]').length;
      if (rendered > maxRendered) maxRendered = rendered;
      expect(document.querySelectorAll('[data-line]').length).toBeLessThanOrEqual(WINDOW_LINES);
    }
    // 3 lines of at most 56 characters
    expect(maxRendered).toBeLessThanOrEqual(WINDOW_LINES * 56);
    expect(screen.getByTestId('passage')).toHaveAccessibleName(/4000 of 4000 characters correct, 0 mistakes/);
  }, 60_000);

  it('keeps the cursor line visible and marks state in the window', () => {
    const stream = makeStream(1000);
    const layout = layoutStream(stream, 56);
    const pos = layout.lines[8].start + 3;
    const buffer: TypedBuffer = Array.from({ length: pos }, (_, i) => ({ c: stream[i] }));
    buffer[pos - 1] = { c: '#' };
    render(<PassageDisplay passage={stream} buffer={buffer} armedCharacter="x" />);
    const lines = Array.from(document.querySelectorAll('[data-line]')).map((l) => Number(l.getAttribute('data-line')));
    expect(lines).toEqual([7, 8, 9]);
    expect(screen.getByTestId('cursor').closest('[data-line]')).toHaveAttribute('data-line', '8');
    expect(document.querySelectorAll('[data-state="mistake"]')).toHaveLength(1);
    expect(document.querySelectorAll('[data-armed="true"]')).toHaveLength(1);
  });

  it('applies no blur or filter to any character', () => {
    render(<PassageDisplay passage="abc def ghi" buffer={[{ c: 'a' }]} />);
    const chars = Array.from(document.querySelectorAll<HTMLElement>('[data-state]'));
    expect(chars.every((c) => c.style.filter === '')).toBe(true);
    expect(screen.getByTestId('passage').style.transform).toBe('');
  });
});

describe('RaceTimer', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(1_000_000);
  });
  afterEach(() => vi.useRealTimers());

  it('formats and resolves the deadline', () => {
    expect(formatClock(120_000)).toBe('2:00');
    expect(formatClock(9_100)).toBe('0:10');
    expect(resolveDeadlineMs(5, 1, 120)).toBe(5);
    expect(resolveDeadlineMs(null, 1000, 120)).toBe(121_000);
    expect(resolveDeadlineMs(null, null, 120)).toBeNull();
    expect(remainingMatchMs(10_000, 20_000, -5_000)).toBe(0);
  });

  it('counts down from the server deadline adjusted by the offset, amber in the last 10 s, and stops at 0', () => {
    const offset = 3000; // server now = 1_003_000
    render(<RaceTimer deadlineTime={1_003_000 + 120_000} offsetMs={offset} />);
    const timer = () => screen.getByTestId('race-timer');
    expect(timer().textContent).toBe('2:00');
    expect(timer()).not.toHaveClass('text-warn');
    act(() => void vi.advanceTimersByTime(109_000));
    expect(timer().textContent).toBe('0:11');
    expect(timer()).not.toHaveClass('text-warn');
    act(() => void vi.advanceTimersByTime(1_000));
    expect(timer().textContent).toBe('0:10');
    expect(timer()).toHaveClass('text-warn');
    expect(LOW_TIME_MS).toBe(10_000);
    act(() => void vi.advanceTimersByTime(30_000));
    expect(timer().textContent).toBe('0:00');
  });
});

describe('lanes and local stats helpers', () => {
  it('scales to the leader and is empty when nobody typed', () => {
    const p = (correctChars: number) => ({ player_id: 'x', progress: 0, wpm: 0, accuracy: 100, status: 'ACTIVE' as const, correctChars });
    expect(leaderCharsOf([p(10), p(40), undefined])).toBe(40);
    expect(laneFillPercent(40, 40)).toBe(100);
    expect(laneFillPercent(10, 40)).toBe(25);
    expect(laneFillPercent(0, 0)).toBe(0);
    expect(leaderCharsOf([])).toBe(0);
  });

  it('computes the display WPM with elapsed time capped at the Match_Duration', () => {
    expect(liveWpm(100, 0, 60_000, 0, 120)).toBe(20);
    expect(liveWpm(100, 0, 600_000, 0, 120)).toBe(10);
    expect(liveWpm(100, 0, 500, 0, 120)).toBe(0);
    // Standard Net WPM penalizes uncorrected errors without collapsing to prefix-only
    const passage = 'the quick brown fox jumps over';
    const buf: TypedBuffer = Array.from(passage.slice(0, 25), (c, i) => (i === 4 ? { c: 'x' } : { c }));
    expect(countBufferStats(buf, passage)).toEqual({ typedChars: 25, uncorrectedErrors: 1 });
    expect(liveNetWpm(25, 1, 0, 30_000, 0, 120)).toBe(10);
    // Monkeytype excludes the entire broken word ("quick ", 6 chars) and keeps clean words ("the ", 4 + "brown fox jumps ", 15 = 19)
    expect(monkeytypeCorrectChars(buf, passage)).toBe(19);
    const clean = Array.from(passage.slice(0, 10), (c) => ({ c }));
    expect(monkeytypeCorrectChars(clean, passage)).toBe(10);
    // Unfinished clean active word still counts
    expect(monkeytypeCorrectChars(Array.from('the qu', (c) => ({ c })), passage)).toBe(6);
  });
});
