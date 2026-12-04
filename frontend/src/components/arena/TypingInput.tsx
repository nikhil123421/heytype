/**
 * Keyboard capture for the arena (Req 14.1, 14.2, 11.6, 11.7, 14.3).
 *
 * Only `keydown` produces Keystrokes, one per physical press. Paste, drop,
 * cut, composition and beforeinput are discarded, as are auto-repeat events
 * (including a held Backspace) and Backspace with Ctrl/Alt/Meta (no word
 * deletion). Printable ASCII (32-126) is sent as the character, Backspace as
 * the wire value "BACKSPACE". Unmodified 1-4 are reserved for power shortcuts.
 */
import { useEffect, useRef, useState, type ClipboardEvent, type DragEvent, type KeyboardEvent, type ReactNode, type SyntheticEvent } from 'react';
import { slotFromEvent } from '../../hooks/useKeyboardShortcuts';
import { BACKSPACE_KEY } from '../../realtime/reconciliation';

export interface TypingInputProps {
  disabled: boolean;
  onKey: (key: string) => void;
  children?: ReactNode;
}

export function isPrintableAscii(key: string): boolean {
  if (key.length !== 1) return false;
  const code = key.charCodeAt(0);
  return code >= 32 && code <= 126;
}

/** Return focus to the active arena typing input if mounted and enabled. */
export function refocusTypingInput(): void {
  const el = document.querySelector<HTMLInputElement>('[data-testid="typing-input"]');
  if (el && !el.disabled) el.focus({ preventScroll: true });
}

const discard = (e: SyntheticEvent) => e.preventDefault();

export default function TypingInput({ disabled, onKey, children }: TypingInputProps) {
  const ref = useRef<HTMLInputElement>(null);
  const [focused, setFocused] = useState(false);

  useEffect(() => {
    if (disabled) setFocused(false);
    else ref.current?.focus();
  }, [disabled]);

  function onKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (e.nativeEvent.isComposing || e.key === 'Process') {
      e.preventDefault();
      return;
    }
    if (e.key === 'Backspace') {
      e.preventDefault();
      if (disabled || e.repeat || e.ctrlKey || e.altKey || e.metaKey) return;
      onKey(BACKSPACE_KEY);
      return;
    }
    if (!isPrintableAscii(e.key)) return; // other keys (Tab, arrows, F-keys) are ignored
    if (slotFromEvent(e.nativeEvent) !== null) {
      e.preventDefault();
      return; // let window power-shortcut handler fire 1..4 without typing a digit
    }
    e.preventDefault();
    if (disabled || e.repeat || e.ctrlKey || e.altKey || e.metaKey) return;
    onKey(e.key);
  }

  return (
    // eslint-disable-next-line jsx-a11y/no-static-element-interactions
    <div
      data-testid="typing-surface"
      data-focused={focused ? 'true' : 'false'}
      className="relative cursor-text"
      onClick={() => ref.current?.focus()}
    >
      {/* In-flow row above the Passage_Area (fixed height, so nothing shifts and nothing covers the text). */}
      <div className="flex h-5 items-center justify-center">
        {!disabled && !focused && (
          <p role="status" data-testid="focus-hint" className="font-sans text-sm text-ash">
            Click to focus and keep typing
          </p>
        )}
      </div>
      <input
        ref={ref}
        data-testid="typing-input"
        aria-label="Typing input"
        className="sr-only"
        type="text"
        value=""
        disabled={disabled}
        autoComplete="off"
        autoCorrect="off"
        autoCapitalize="off"
        spellCheck={false}
        onChange={() => {}}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        onKeyDown={onKeyDown}
        onBeforeInput={discard}
        onPaste={(e: ClipboardEvent) => discard(e)}
        onCut={(e: ClipboardEvent) => discard(e)}
        onDrop={(e: DragEvent) => discard(e)}
        onCompositionStart={discard}
        onCompositionUpdate={discard}
        onCompositionEnd={discard}
      />
      {children}
    </div>
  );
}
