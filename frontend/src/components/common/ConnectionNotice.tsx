/**
 * Dismissible landing notice after `room_lost` / `removed_from_room`
 * (Req 31.10, 24.5) or a lost matchmaking search (Req 42.21).
 * Coins and Inventory are kept, so the balance is shown.
 */
import { useReducedMotion } from '../../hooks/useReducedMotion';
import { useAppStore } from '../../state/store';
import { getMotion } from '../../theme/motion';
import { getErrorCopy } from './errorCopy';

const NOTICE_CODES = new Set(['room_lost', 'removed_from_room']);

export default function ConnectionNotice() {
  const lastError = useAppStore((s) => s.connection.lastError);
  const searchNotice = useAppStore((s) => s.matchmaking.notice);
  const coinBalance = useAppStore((s) => s.session.coinBalance);
  const setLastError = useAppStore((s) => s.setLastError);
  const dismissMatchmakingNotice = useAppStore((s) => s.dismissMatchmakingNotice);
  const reduced = useReducedMotion();
  const token = getMotion('fade', reduced);

  // A room notice wins; the search-lost notice shows when there is no room notice.
  let code: string;
  let detail: string | null = null;
  let dismiss: () => void;
  if (lastError && NOTICE_CODES.has(lastError.code)) {
    code = lastError.code;
    detail = lastError.message;
    dismiss = () => setLastError(null);
  } else if (searchNotice === 'search_lost') {
    code = 'search_lost';
    dismiss = dismissMatchmakingNotice;
  } else {
    return null;
  }
  const { title, action } = getErrorCopy(code);

  return (
    <div
      role="status"
      data-testid="connection-notice"
      data-notice={code}
      data-motion={token.animation}
      style={{ animation: `${token.animation} ${token.durationMs}ms ease-out 1` }}
      className="w-full max-w-xl rounded border border-warn bg-surface p-4 text-ink"
    >
      <p className="font-semibold text-warn">{title}</p>
      {detail && <p className="text-sm text-ink-secondary">{detail}</p>}
      <p className="text-sm text-ink-secondary">{action}</p>
      <p className="mt-2 text-sm">
        Your Coins and Inventory are kept. You hold{' '}
        <span className="font-mono tabular-nums text-accent">{coinBalance}</span> coins.
      </p>
      <button
        type="button"
        className="mt-2 text-sm text-ink-secondary underline focus:outline-none focus:ring-2 focus:ring-accent"
        onClick={dismiss}
      >
        Dismiss
      </button>
    </div>
  );
}
