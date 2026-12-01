/** Coin balance in the header (Req 31.11). Value comes from the session slice. */
import { useAppStore } from '../../state/store';

export default function BalanceBadge() {
  const balance = useAppStore((s) => s.session.coinBalance);
  return (
    <span
      data-testid="balance-badge"
      title="Coin balance"
      className="inline-flex items-center gap-2 rounded border border-line bg-raised px-3 py-1 font-mono text-sm text-bone"
    >
      <svg viewBox="0 0 16 16" className="h-4 w-4 shrink-0" aria-hidden="true" focusable="false" fill="none">
        <circle cx="8" cy="8" r="6.5" stroke="#D19A59" strokeWidth="1.5" />
        <circle cx="8" cy="8" r="2" fill="#D19A59" />
      </svg>
      <span className="sr-only">Coins</span>
      <span className="tabular-nums" data-testid="balance-value">
        {balance}
      </span>
    </span>
  );
}
