/**
 * Power shortcuts: plain keys 1 .. 4 (Digit1..Digit4 / Numpad1..Numpad4).
 * Ctrl/Meta/Alt/Shift combinations are ignored so browser shortcuts stay intact.
 * preventDefault is called only for a handled 1..4 key.
 */
import { useEffect, useRef } from 'react';

export type PowerSlot = 1 | 2 | 3 | 4;

/** Returns the slot for an unmodified 1..4 key event, or null. */
export function slotFromEvent(e: Pick<KeyboardEvent, 'altKey' | 'ctrlKey' | 'metaKey' | 'shiftKey' | 'key' | 'code'>): PowerSlot | null {
  if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return null;
  const m = /^(?:Digit|Numpad)([1-4])$/.exec(e.code ?? '') ?? /^([1-4])$/.exec(e.key ?? '');
  return m ? (Number(m[1]) as PowerSlot) : null;
}

export function useKeyboardShortcuts(onSlot: (slot: PowerSlot) => void, enabled = true): void {
  const ref = useRef(onSlot);
  ref.current = onSlot;
  useEffect(() => {
    if (!enabled) return;
    const handler = (e: KeyboardEvent) => {
      const slot = slotFromEvent(e);
      if (slot === null) return;
      e.preventDefault();
      if (e.repeat) return;
      ref.current(slot);
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [enabled]);
}
