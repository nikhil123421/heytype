import { useState } from 'react';
import { BrushButton } from '../kit';

export interface RoomCodeDisplayProps {
  code: string;
  /** False for a matchmade Room: it cannot be joined by code, so no share prompt (Req 42.15). */
  shareable?: boolean;
}

/** The Room_Code on a torn tag hung from a string (Req 44.19). */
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
      <div data-testid="room-code-tag" className="flex flex-col items-center" style={{ transform: 'rotate(-2deg)' }}>
        <span aria-hidden="true" className="block h-6 w-px bg-ash" />
        <div className="relative min-w-0 border border-maroon bg-surface-3 px-8 pb-5 pt-6 text-center">
          <span
            aria-hidden="true"
            className="absolute left-1/2 top-2 block h-3 w-3 -translate-x-1/2 rounded-full bg-ink ring-1 ring-ash"
          />
          <p className="font-mono text-xs uppercase tracking-widest text-ash">Frequency</p>
          <p
            aria-label="Room code"
            className="break-all font-mono text-5xl font-semibold tracking-widest text-bone tabular-nums"
          >
            {code}
          </p>
        </div>
      </div>
      {shareable && (
        <>
          <BrushButton variant="ghost" onClick={copy}>
            Copy code
          </BrushButton>
          <p role="status" className="min-h-5 text-sm text-ash">
            {status === 'copied' && 'Code copied to the clipboard.'}
            {status === 'failed' && 'Could not copy. Select the code and copy it by hand.'}
          </p>
        </>
      )}
    </div>
  );
}
