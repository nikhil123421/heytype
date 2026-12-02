import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import Countdown, { countdownDigit } from '../../src/components/arena/Countdown';
import PassageDisplay from '../../src/components/arena/PassageDisplay';
import TypingInput from '../../src/components/arena/TypingInput';

describe('TypingInput', () => {
  const setup = (disabled = false) => {
    const onKey = vi.fn();
    render(<TypingInput disabled={disabled} onKey={onKey} />);
    return { onKey, input: screen.getByTestId('typing-input') };
  };

  it('sends printable keys and Backspace as the wire value', () => {
    const { onKey, input } = setup();
    fireEvent.keyDown(input, { key: 'a' });
    fireEvent.keyDown(input, { key: 'A', shiftKey: true });
    fireEvent.keyDown(input, { key: ' ' });
    fireEvent.keyDown(input, { key: 'Backspace' });
    expect(onKey.mock.calls.map((c) => c[0])).toEqual(['a', 'A', ' ', 'BACKSPACE']);
  });

  it.each([
    ['paste', () => fireEvent.paste],
    ['drop', () => fireEvent.drop],
    ['cut', () => fireEvent.cut],
    ['compositionStart', () => fireEvent.compositionStart],
    ['compositionUpdate', () => fireEvent.compositionUpdate],
    ['compositionEnd', () => fireEvent.compositionEnd],
  ])('discards %s events without sending a keystroke', (_n, pick) => {
    const { onKey, input } = setup();
    const notPrevented = pick()(input);
    expect(notPrevented).toBe(false);
    expect(onKey).not.toHaveBeenCalled();
  });

  it('discards auto-repeat, including a held Backspace', () => {
    const { onKey, input } = setup();
    fireEvent.keyDown(input, { key: 'a', repeat: true });
    fireEvent.keyDown(input, { key: 'Backspace', repeat: true });
    expect(onKey).not.toHaveBeenCalled();
  });

  it('discards Backspace with Ctrl/Alt/Meta (no word deletion)', () => {
    const { onKey, input } = setup();
    fireEvent.keyDown(input, { key: 'Backspace', ctrlKey: true });
    fireEvent.keyDown(input, { key: 'Backspace', altKey: true });
    fireEvent.keyDown(input, { key: 'Backspace', metaKey: true });
    expect(onKey).not.toHaveBeenCalled();
  });

  it('ignores Alt+digit, non-printable keys and composing keydowns', () => {
    const { onKey, input } = setup();
    fireEvent.keyDown(input, { key: '1', altKey: true });
    fireEvent.keyDown(input, { key: 'Enter' });
    fireEvent.keyDown(input, { key: 'ArrowLeft' });
    fireEvent.keyDown(input, { key: 'é' });
    fireEvent.keyDown(input, { key: 'a', isComposing: true });
    expect(onKey).not.toHaveBeenCalled();
  });

  it('sends nothing while disabled', () => {
    const { onKey, input } = setup(true);
    fireEvent.keyDown(input, { key: 'a' });
    fireEvent.keyDown(input, { key: 'Backspace' });
    expect(onKey).not.toHaveBeenCalled();
  });
});

describe('PassageDisplay', () => {
  it('marks correct, mistake and phantom entries and places the cursor', () => {
    render(<PassageDisplay passage="abcde" buffer={[{ c: 'a' }, { c: 'x' }, { c: null, phantom: true }]} />);
    const states = Array.from(document.querySelectorAll('[data-layer="text"] [data-state]')).map(
      (el) => el.getAttribute('data-state'),
    );
    expect(states).toEqual(['correct', 'mistake', 'phantom', 'pending', 'pending']);
    // phantom glyph never reveals a character
    expect(document.querySelectorAll('[data-state="phantom"]')[0].textContent).toBe('▒');
    // cursor sits before the 4th character (inside the one rendered line)
    const line = document.querySelector('[data-line="0"]')!;
    expect(line.children[3]).toBe(screen.getByTestId('cursor'));
    expect(screen.getByRole('group')).toHaveAccessibleName(/1 of 5 characters correct, 2 mistakes/);
  });

  it('distinguishes character states without relying on colour alone', () => {
    render(<PassageDisplay passage="abcde" buffer={[{ c: 'a' }, { c: 'x' }, { c: null, phantom: true }]} />);
    const el = (state: string) => document.querySelector(`[data-state="${state}"]`) as HTMLElement;
    expect(el('correct')).toHaveClass('text-bone');
    // Mistakes: blood-text on a blood tint with an underline (Req 44.20)
    expect(el('mistake')).toHaveClass('text-blood-text', 'underline', 'bg-blood/[0.28]');
    expect(el('phantom')).toHaveClass('text-blood-text', 'underline', 'outline-dashed');
    expect(el('phantom')).toHaveAttribute('title', expect.stringMatching(/mistake/i));
    // untyped text uses the secondary text colour; the current character sits at the bone caret
    const pending = Array.from(document.querySelectorAll<HTMLElement>('[data-state="pending"]'));
    expect(pending[0]).toHaveAttribute('data-current', 'true');
    expect(screen.getByTestId('cursor')).toHaveClass('border-bone');
    expect(pending[1]).toHaveClass('text-ash');
    expect(pending[1]).not.toHaveAttribute('data-current');
    // no legacy token names remain
    expect(document.querySelector('[data-layer="text"]')!.innerHTML).not.toMatch(/text-correct|bg-mistake|ink-muted/);
  });

  it('labels the armed character with a "press again" hint in a reserved row, never over the text', () => {
    render(<PassageDisplay passage="abc" buffer={[]} armedCharacter="a" />);
    const armed = document.querySelector('[data-armed="true"]')!;
    expect(armed.textContent).toBe('a');
    const hint = screen.getByTestId('armed-hint');
    expect(hint.textContent).toBe('press again');
    expect(armed).not.toContainElement(hint);
    expect(document.querySelector('[data-layer="text"]')).not.toContainElement(hint);
    expect(hint).not.toHaveClass('absolute');
  });

  it('shows no cursor when the buffer fills the passage', () => {
    render(<PassageDisplay passage="ab" buffer={[{ c: 'a' }, { c: 'b' }]} />);
    expect(screen.queryByTestId('cursor')).toBeNull();
  });
});

describe('Countdown', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('derives 3-2-1 from the server deadline and clock offset', () => {
    vi.setSystemTime(1_000_000);
    const offset = 5000; // server clock is 5 s ahead of the client
    const deadline = 1_000_000 + offset + 2500;
    render(<Countdown deadline={deadline} offsetMs={offset} />);
    const digit = () => screen.getByTestId('countdown-digit').textContent;
    expect(digit()).toBe('3');
    act(() => void vi.advanceTimersByTime(1000));
    expect(digit()).toBe('2');
    act(() => void vi.advanceTimersByTime(1000));
    expect(digit()).toBe('1');
  });

  it('countdownDigit clamps to 3..1', () => {
    expect(countdownDigit(10_000, 0, 0)).toBe(3);
    expect(countdownDigit(2_500, 0, 0)).toBe(3);
    expect(countdownDigit(1_500, 0, 0)).toBe(2);
    expect(countdownDigit(500, 0, 0)).toBe(1);
    expect(countdownDigit(-500, 0, 0)).toBe(1);
    expect(countdownDigit(null, 0, 0)).toBeNull();
  });
});
