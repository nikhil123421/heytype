/**
 * Power shortcuts (Req 31.7): Alt+1 .. Alt+4 only. Plain digits keep typing and
 * Ctrl/Meta+digit (browser tab switching) is never touched. preventDefault is
 * called only for a handled Alt+digit.
 */
import { useEffect, useRef } from 'react';

export type PowerSlot = 1 | 2 | 3 | 4;

/** Returns the slot for an Alt+1..4 event, or null. */
export function slotFromEvent(e: Pick<KeyboardEvent, 'altKey' | 'ctrlKey' | 'metaKey' | 'shiftKey' | 'key' | 'code'>): PowerSlot | null {
  if (!e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return null;
  // `code` is layout/modifier independent (Alt+digit can change `key` on some platforms).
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
