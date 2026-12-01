import { useRef, useState } from 'react';
import { ApiError } from '../../api/client';
import type { PurchaseBody, PurchaseRequestBody, ShopItemBody } from '../../types/domain';
import { POWER_NAMES, PowerIcon } from './powerInfo';
import QuantityPicker, { clampQuantity } from './QuantityPicker';

/** Themed copy per error code (Req 32.7). */
export const PURCHASE_ERROR_MESSAGES: Record<string, string> = {
  insufficient_balance: 'Your purse is too light. Win more souls (Coins) before bargaining here.',
  purchase_id_conflict: 'That bargain was already struck differently. Choose again to start a new one.',
  in_match: 'The shop is sealed while a race is under way. Return after the match.',
  rate_limited: 'Too many offers at once. Wait a moment, then try again.',
  inventory_cap_exceeded: 'Your satchel cannot hold that many charges. Buy fewer.',
  invalid_purchase_request: 'The crypt keeper did not understand that request. Adjust it and try again.',
  network_error: 'The spirits could not be reached. Try again; you will not be charged twice.',
};

export function purchaseErrorMessage(e: unknown): string {
  if (e instanceof ApiError) {
    return PURCHASE_ERROR_MESSAGES[e.errorCode] ?? 'The ritual failed. Please try again.';
  }
  return 'The ritual failed. Please try again.';
}

export function newPurchaseId(): string {
  return crypto.randomUUID().replace(/[{}]/g, '');
}

export default function ShopItem({
  item,
  owned,
  balance,
  onPurchase,
  disabled = false,
}: {
  item: ShopItemBody;
  owned: number;
  balance: number;
  onPurchase: (req: PurchaseRequestBody) => Promise<PurchaseBody>;
  disabled?: boolean;
}) {
  const [quantity, setQuantity] = useState(1);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [acquired, setAcquired] = useState(false);
  const [blocked, setBlocked] = useState(false);
  // One Purchase_Id per purchase intent; reused only when retrying after a network error.
  const intent = useRef<{ id: string; quantity: number } | null>(null);

  const name = POWER_NAMES[item.power];
  const total = item.price * quantity;
  const affordable = balance >= total;

  async function buy() {
    if (intent.current === null || intent.current.quantity !== quantity) {
      intent.current = { id: newPurchaseId(), quantity };
    }
    setBusy(true);
    setError(null);
    setAcquired(false);
    setBlocked(false);
    try {
      await onPurchase({ purchase_id: intent.current.id, power: item.power, quantity });
      intent.current = null;
      setAcquired(true);
    } catch (e) {
      if (!(e instanceof ApiError && e.errorCode === 'network_error')) intent.current = null;
      setBlocked(e instanceof ApiError && e.errorCode === 'in_match');
      setError(purchaseErrorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <li
      className="flex min-w-0 flex-col gap-4 rounded-sm border border-line bg-surface p-5 transition-colors hover:bg-raised focus-within:bg-raised"
      data-testid={`shop-item-${item.power}`}
    >
      <div className="flex items-center gap-3 text-accent">
        <PowerIcon power={item.power} />
        <h2 className="text-xl font-semibold text-ink">{name}</h2>
      </div>
      <p className="text-sm leading-relaxed text-ink">{item.description}</p>
      <dl className="grid grid-cols-3 gap-2 border-y border-line py-3 text-xs uppercase tracking-widest text-ink-secondary">
        <div>
          <dt>Duration</dt>
          <dd className="mt-1 font-mono text-sm normal-case tracking-normal tabular-nums text-ink">
            {item.duration_seconds} s
          </dd>
        </div>
        <div>
          <dt>Price</dt>
          <dd className="mt-1 font-mono text-sm normal-case tracking-normal tabular-nums text-ink">
            {item.price} Coins
          </dd>
        </div>
        <div>
          <dt>Owned</dt>
          <dd className="mt-1 font-mono text-sm tracking-normal tabular-nums text-accent">
            <span aria-hidden="true" className="sr-only">
              OWNED{' '}
            </span>
            <span data-testid={`owned-${item.power}`}>{owned}</span>
          </dd>
        </div>
      </dl>
      <QuantityPicker
        label={name}
        value={quantity}
        onChange={(n) => {
          setQuantity(clampQuantity(n));
          setAcquired(false);
        }}
        disabled={busy || disabled}
      />
      <button
        type="button"
        className="rounded-sm border border-accent bg-transparent px-4 py-2 font-mono text-sm tabular-nums text-accent hover:bg-raised focus-visible:bg-raised disabled:cursor-not-allowed disabled:border-line disabled:text-ink-secondary"
        disabled={busy || disabled || !affordable}
        onClick={() => void buy()}
      >
        {busy ? 'Bargaining...' : `Buy for ${total} Coins`}
      </button>
      <p className="font-mono text-xs uppercase tracking-widest text-ink-secondary">
        Balance <span className="tabular-nums text-ink">{balance}</span>
      </p>
      {!affordable && <p className="text-sm text-ink-secondary">Not enough Coins.</p>}
      {acquired && (
        <p role="status" className="font-mono text-sm uppercase tracking-widest text-accent">
          Acquired
        </p>
      )}
      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
      {blocked && (
        <p className="text-xs uppercase tracking-widest text-warn">
          Armory sealed during a race. Return after the match.
        </p>
      )}
    </li>
  );
}
