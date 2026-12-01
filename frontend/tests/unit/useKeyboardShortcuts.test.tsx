import { fireEvent, render } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { slotFromEvent, useKeyboardShortcuts } from '../../src/hooks/useKeyboardShortcuts';

function Host({ cb, enabled = true }: { cb: (n: number) => void; enabled?: boolean }) {
  useKeyboardShortcuts(cb, enabled);
  return null;
}

describe('useKeyboardShortcuts', () => {
  it('maps Alt+1..4 to slots 1..4 and prevents default', () => {
    const cb = vi.fn();
    render(<Host cb={cb} />);
    for (const n of [1, 2, 3, 4]) {
      const notPrevented = fireEvent.keyDown(window, { key: String(n), code: `Digit${n}`, altKey: true });
      expect(notPrevented).toBe(false);
    }
    expect(cb.mock.calls.map((c) => c[0])).toEqual([1, 2, 3, 4]);
  });

  it('ignores plain digits, Ctrl/Meta+digit, Alt+5 and repeats, without preventing default', () => {
    const cb = vi.fn();
    render(<Host cb={cb} />);
    expect(fireEvent.keyDown(window, { key: '1', code: 'Digit1' })).toBe(true);
    expect(fireEvent.keyDown(window, { key: '1', code: 'Digit1', ctrlKey: true })).toBe(true);
    expect(fireEvent.keyDown(window, { key: '1', code: 'Digit1', ctrlKey: true, altKey: true })).toBe(true);
    expect(fireEvent.keyDown(window, { key: '1', code: 'Digit1', metaKey: true })).toBe(true);
    expect(fireEvent.keyDown(window, { key: '5', code: 'Digit5', altKey: true })).toBe(true);
    fireEvent.keyDown(window, { key: '2', code: 'Digit2', altKey: true, repeat: true });
    expect(cb).not.toHaveBeenCalled();
  });

  it('does nothing when disabled and unbinds on unmount', () => {
    const cb = vi.fn();
    const { rerender, unmount } = render(<Host cb={cb} enabled={false} />);
    fireEvent.keyDown(window, { key: '1', code: 'Digit1', altKey: true });
    expect(cb).not.toHaveBeenCalled();
    rerender(<Host cb={cb} enabled />);
    fireEvent.keyDown(window, { key: '1', code: 'Digit1', altKey: true });
    expect(cb).toHaveBeenCalledTimes(1);
    unmount();
    fireEvent.keyDown(window, { key: '1', code: 'Digit1', altKey: true });
    expect(cb).toHaveBeenCalledTimes(1);
  });

  it('falls back to key when code is missing', () => {
    expect(slotFromEvent({ altKey: true, ctrlKey: false, metaKey: false, shiftKey: false, key: '3', code: '' })).toBe(3);
  });
});
