/** Coin balance in the header (Req 44.24). Value comes from the session slice (server data only). */
import { nav } from '../../copy';
import { useAppStore } from '../../state/store';

export default function BalanceBadge() {
  const balance = useAppStore((s) => s.session.coinBalance);
  return (
    <span
      data-testid="balance-badge"
      title={nav.coinBalance}
      className="inline-flex items-center gap-2 rounded-sm border border-maroon bg-surface-2 px-3 py-1 font-mono text-sm text-bone"
    >
      <svg
        viewBox="0 0 16 16"
        className="h-4 w-4 shrink-0 text-bone"
        aria-hidden="true"
        focusable="false"
        fill="none"
      >
        <circle cx="8" cy="8" r="6.5" stroke="currentColor" strokeWidth="1.5" />
        <circle cx="8" cy="8" r="2" fill="currentColor" />
      </svg>
      <span className="sr-only">{nav.coins}</span>
      <span className="tabular-nums" data-testid="balance-value" aria-live="polite">
        {balance}
      </span>
    </span>
  );
}
