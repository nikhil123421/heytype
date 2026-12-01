export interface ReadyToggleProps {
  /** Server-confirmed value from the store. */
  ready: boolean;
  busy?: boolean;
  disabled?: boolean;
  onToggle: (next: boolean) => void;
}

export default function ReadyToggle({ ready, busy = false, disabled = false, onToggle }: ReadyToggleProps) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={ready}
      disabled={busy || disabled}
      onClick={() => onToggle(!ready)}
      className={`rounded border px-6 py-3 text-bone hover:bg-raised focus:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-60 ${
        ready ? 'border-accent bg-raised' : 'border-line bg-surface'
      }`}
    >
      {ready ? 'Ready. Click to wait' : 'Click when ready'}
    </button>
  );
}
