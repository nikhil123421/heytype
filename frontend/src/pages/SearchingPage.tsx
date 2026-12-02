import { motion } from 'motion/react';
import { useState } from 'react';
import { getErrorCopy } from '../components/common/errorCopy';
import { BrushButton, InkRing } from '../components/kit';
import SearchTimer from '../components/matchmaking/SearchTimer';
import { useMotionPresets } from '../hooks/useMotionPresets';
import { cancelMatchSearch } from '../realtime/matchmaking';
import { useAppStore } from '../state/store';

export default function SearchingPage() {
  const reason = useAppStore((s) => s.matchmaking.lastReason);
  const { reduced, presets } = useMotionPresets();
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
      <p className="font-mono text-xs uppercase tracking-widest text-ash">Public room, 1 vs 1</p>
      <h1 className="font-display text-4xl tracking-wide text-bone sm:text-5xl">SUMMONING AN OPPONENT</h1>

      <motion.div
        data-testid="summon-ring"
        data-animated={reduced ? 'false' : 'true'}
        variants={presets.inkSpread.variants}
        initial="hidden"
        animate="visible"
      >
        <InkRing size={220}>
          <SearchTimer />
        </InkRing>
      </motion.div>

      {left && (
        <p
          role="status"
          data-testid="opponent-left"
          className="max-w-md border border-amber bg-surface-1 px-4 py-3 text-sm text-bone"
        >
          <span className="font-semibold text-amber">{left.title}</span> {left.action}
        </p>
      )}

      <div className="flex flex-col items-center gap-2">
        <BrushButton variant="ghost" onClick={cancel} disabled={busy}>
          CANCEL SEARCH
        </BrushButton>
        {error && (
          <p role="alert" className="max-w-md text-sm text-blood-text">
            {error}
          </p>
        )}
        <p className="text-xs text-ash">The Armory stays open while you wait.</p>
      </div>
    </main>
  );
}
