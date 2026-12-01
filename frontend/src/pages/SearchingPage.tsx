import { useState } from 'react';
import { getErrorCopy } from '../components/common/errorCopy';
import SearchTimer from '../components/matchmaking/SearchTimer';
import { useReducedMotion } from '../hooks/useReducedMotion';
import { cancelMatchSearch } from '../realtime/matchmaking';
import { useAppStore } from '../state/store';
import { getMotion } from '../theme/motion';

/** Frequency dial: static tick marks plus a steady pulsing marker (static under reduced motion). */
function FrequencyScan({ animated }: { animated: boolean }) {
  const pulse = getMotion('pulse', !animated);
  const ticks = Array.from({ length: 41 }, (_, i) => i);
  return (
    <svg
      viewBox="0 0 400 70"
      role="img"
      aria-label="Frequency scan"
      data-testid="frequency-scan"
      data-animated={animated ? 'true' : 'false'}
      className="h-auto w-full max-w-md"
    >
      <line x1="0" y1="50" x2="400" y2="50" stroke="#2A352D" strokeWidth="1" />
      {ticks.map((i) => (
        <line
          key={i}
          x1={i * 10}
          x2={i * 10}
          y1={i % 5 === 0 ? 30 : 40}
          y2="50"
          stroke={i % 5 === 0 ? '#8D968B' : '#2A352D'}
          strokeWidth="1"
        />
      ))}
      <g
        style={{
          transformOrigin: '260px 50px',
          animation: animated ? `${pulse.animation} 2000ms ease-in-out infinite` : 'none',
        }}
      >
        <line x1="260" x2="260" y1="12" y2="50" stroke="#C4D59C" strokeWidth="2" />
        <circle cx="260" cy="12" r="4" fill="#C4D59C" />
      </g>
    </svg>
  );
}

export default function SearchingPage() {
  const reason = useAppStore((s) => s.matchmaking.lastReason);
  const reduced = useReducedMotion();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function cancel() {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const ack = await cancelMatchSearch();
      if (!ack.ok) {
        const c = getErrorCopy(ack.error_code);
        setError(`${c.title} ${c.action}`);
      }
    } catch {
      const c = getErrorCopy('network_error');
      setError(`${c.title} ${c.action}`);
    } finally {
      setBusy(false);
    }
  }

  const left = reason === 'opponent_left' ? getErrorCopy('opponent_left') : null;

  return (
    <main className="mx-auto flex min-h-[70vh] w-full max-w-3xl flex-col items-center justify-center gap-8 px-4 py-10 text-center">
      <p className="font-mono text-xs uppercase tracking-widest text-ink-secondary">Public frequency 1 vs 1</p>
      <h1 className="font-display text-3xl font-bold tracking-wide text-ink sm:text-4xl">
        SEARCHING FOR ANOTHER SIGNAL
      </h1>

      <FrequencyScan animated={!reduced} />

      {left && (
        <p role="status" data-testid="opponent-left" className="max-w-md rounded border border-warn bg-surface px-4 py-3 text-sm text-ink">
          <span className="font-semibold text-warn">{left.title}</span> {left.action}
        </p>
      )}

      <SearchTimer />

      <div className="flex flex-col items-center gap-2">
        <button
          type="button"
          onClick={cancel}
          disabled={busy}
          className="t-fast rounded border border-line bg-surface px-8 py-3 font-display text-sm font-medium tracking-widest text-ink hover:bg-raised focus-visible:bg-raised disabled:opacity-60"
        >
          CANCEL SEARCH
        </button>
        {error && (
          <p role="alert" className="max-w-md text-sm text-danger">
            {error}
          </p>
        )}
        <p className="text-xs text-ink-secondary">The Armory stays open while you wait.</p>
      </div>
    </main>
  );
}
