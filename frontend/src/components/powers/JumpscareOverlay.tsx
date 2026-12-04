/**
 * Premium jumpscare presentation for THE_WATCHER and THE_VISITOR.
 * Respects Jumpscares: On / Reduced / Off and reduced-motion preferences.
 * Pointer-transparent and never steals typing focus.
 */
import { useEffect, useRef, useState } from 'react';
import { useReducedMotion } from '../../hooks/useReducedMotion';
import { usePrefsStore } from '../../state/prefs';
import { useAppStore } from '../../state/store';

type ActiveScare = 'THE_WATCHER' | 'THE_VISITOR' | null;

export default function JumpscareOverlay() {
  const effects = useAppStore((s) => s.match.effects);
  const myId = useAppStore((s) => s.session.playerId);
  const mode = usePrefsStore((s) => s.jumpscares);
  const reducedMotion = useReducedMotion();

  const seen = useRef<Set<string>>(new Set());
  const [scare, setScare] = useState<ActiveScare>(null);
  const [blockedNotice, setBlockedNotice] = useState(false);

  useEffect(() => {
    for (const e of effects) {
      if (e.target_id !== myId) continue;
      if (e.power !== 'THE_WATCHER' && e.power !== 'THE_VISITOR') continue;
      const key = `${e.power}:${e.start_time}`;
      if (seen.current.has(key)) continue;
      seen.current.add(key);

      if (mode === 'off') {
        setBlockedNotice(true);
        setTimeout(() => setBlockedNotice(false), 1800);
        return;
      }
      setScare(e.power);
      const dur = e.power === 'THE_WATCHER' ? 750 : 900;
      setTimeout(() => setScare(null), dur);
    }
  }, [effects, myId, mode]);

  const effectiveReduced = mode === 'reduced' || reducedMotion;

  return (
    <div aria-live="polite" className="pointer-events-none">
      {blockedNotice && (
        <div
          data-testid="nightmare-blocked-notice"
          className="pointer-events-none fixed bottom-24 left-1/2 z-40 -translate-x-1/2 rounded border border-maroon bg-surface-1/95 px-3 py-1 font-mono text-xs text-ash"
        >
          Nightmare attack blocked visually
        </div>
      )}

      {scare === 'THE_WATCHER' && (
        <div
          data-testid="jumpscare-watcher"
          aria-label="The Watcher appears"
          className="pointer-events-none fixed inset-0 z-30 flex items-center justify-center"
        >
          {effectiveReduced ? (
            <div className="fixed inset-0 border-4 border-blood/60 bg-blood/10" />
          ) : (
            <svg viewBox="0 0 200 120" className="h-64 w-96 opacity-90 drop-shadow-[0_0_24px_rgba(180,20,30,0.65)]">
              <path d="M10 60s35-45 90-45 90 45 90 45-35 45-90 45S10 60 10 60z" fill="#e6dfd3" />
              <circle cx="100" cy="60" r="28" fill="#8b1a24" />
              <circle cx="100" cy="60" r="12" fill="#07090d" />
              <circle cx="108" cy="52" r="4" fill="#e6dfd3" />
            </svg>
          )}
        </div>
      )}

      {scare === 'THE_VISITOR' && (
        <div
          data-testid="jumpscare-visitor"
          aria-label="The Visitor lunges"
          className="pointer-events-none fixed inset-0 z-30 flex items-center justify-center"
        >
          {effectiveReduced ? (
            <div className="fixed inset-0 border-4 border-ash/40 bg-ink/35" />
          ) : (
            <div className="flex flex-col items-center justify-center">
              <svg viewBox="0 0 120 160" className="h-80 w-60 opacity-85">
                <path d="M60 12a22 22 0 0 1 22 22c0 9-4 16-4 22v16l26 24v48H16V96l26-24V56c0-6-4-13-4-22A22 22 0 0 1 60 12z" fill="#0b0d12" stroke="#8b1a24" strokeWidth="2" />
                <circle cx="51" cy="34" r="3" fill="#c93b47" />
                <circle cx="69" cy="34" r="3" fill="#c93b47" />
              </svg>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
