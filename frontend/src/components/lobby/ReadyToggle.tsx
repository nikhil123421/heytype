import { lobby as t } from '../../copy';
import { Stamp } from '../kit';

export interface ReadyToggleProps {
  /** Server-confirmed value from the store. */
  ready: boolean;
  busy?: boolean;
  disabled?: boolean;
  onToggle: (next: boolean) => void;
}

/** Ready as a red stamp. The state is always carried by the visible text label too (Req 44.3). */
export default function ReadyToggle({ ready, busy = false, disabled = false, onToggle }: ReadyToggleProps) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={ready}
      disabled={busy || disabled}
      onClick={() => onToggle(!ready)}
      className="flex min-h-[44px] flex-col items-center gap-3 border border-dashed border-maroon bg-surface-2 px-8 py-4 text-bone hover:bg-surface-3 focus:outline-none focus-visible:ring-2 focus-visible:ring-bone disabled:opacity-60"
    >
      <span aria-hidden="true" className="flex h-14 items-center">
        {ready ? (
          <Stamp rotate={-6}>{t.readyLabel}</Stamp>
        ) : (
          <span className="border-4 border-dashed border-ash px-4 py-1 font-sans text-2xl font-extrabold uppercase tracking-widest text-ash">
            {t.readyLabel}
          </span>
        )}
      </span>
      <span className="font-sans text-sm font-semibold uppercase tracking-wider">
        {ready ? t.readyOn : t.readyOff}
      </span>
    </button>
  );
}
