import { useState } from 'react';

export interface RoomCodeDisplayProps {
  code: string;
  /** False for a matchmade Room: it cannot be joined by code, so no share prompt (Req 42.15). */
  shareable?: boolean;
}

export default function RoomCodeDisplay({ code, shareable = true }: RoomCodeDisplayProps) {
  const [status, setStatus] = useState<'idle' | 'copied' | 'failed'>('idle');

  async function copy() {
    try {
      await navigator.clipboard.writeText(code);
      setStatus('copied');
    } catch {
      setStatus('failed');
    }
  }

  return (
    <div className="flex min-w-0 flex-col items-center gap-2">
      <p className="font-mono text-xs uppercase tracking-widest text-ink-secondary">Frequency</p>
      <p
        aria-label="Room code"
        className="break-all font-mono text-5xl font-semibold tracking-widest text-accent tabular-nums"
      >
        {code}
      </p>
      {shareable && (
        <>
          <button
            type="button"
            onClick={copy}
            className="rounded border border-line bg-surface px-3 py-1 text-sm text-ink hover:bg-raised focus:outline-none focus-visible:ring-2 focus-visible:ring-accent"
          >
            Copy code
          </button>
          <p role="status" className="min-h-5 text-sm text-ink-secondary">
            {status === 'copied' && 'Code copied to the clipboard.'}
            {status === 'failed' && 'Could not copy. Select the code and copy it by hand.'}
          </p>
        </>
      )}
    </div>
  );
}
