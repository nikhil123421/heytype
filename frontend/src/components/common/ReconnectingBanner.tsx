/**
 * Shown while the Realtime_Channel is reconnecting (Req 31.9). Amber, restrained:
 * a slow steady pulse when motion is allowed, fully static under reduced motion.
 */
import { signal } from '../../copy';
import { useReducedMotion } from '../../hooks/useReducedMotion';
import { useAppStore } from '../../state/store';
import { getMotion } from '../../theme/motion';

const SLOW_PULSE_MS = 2400;

export default function ReconnectingBanner() {
  const reconnecting = useAppStore((s) => s.connection.status === 'reconnecting');
  const reduced = useReducedMotion();
  const animation = reduced ? 'none' : getMotion('pulse', false).animation;

  return (
    <div role="status" aria-live="polite" data-testid="reconnecting-region">
      {reconnecting && (
        <p
          data-testid="reconnecting-banner"
          data-motion={animation}
          style={
            animation === 'none'
              ? undefined
              : { animation: `${animation} ${SLOW_PULSE_MS}ms ease-in-out infinite` }
          }
          className="fixed inset-x-0 top-0 z-50 bg-warn px-4 py-2 text-center font-mono text-sm uppercase tracking-widest text-bg"
        >
          {signal.bannerOffline}
        </p>
      )}
    </div>
  );
}
