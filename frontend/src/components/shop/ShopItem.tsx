import { motion } from 'motion/react';
import { useRef, useState } from 'react';
import { ApiError } from '../../api/client';
import { fmt, shop as copy } from '../../copy';
import { useMotionPresets } from '../../hooks/useMotionPresets';
import type { PurchaseBody, PurchaseRequestBody, ShopItemBody } from '../../types/domain';
import { BrushButton, Stamp, TornPanel } from '../kit';
import { POWER_NAMES } from './powerInfo';
import PriceTag from './PriceTag';
import QuantityPicker, { clampQuantity } from './QuantityPicker';
import RelicArt from './RelicArt';

/** Themed copy per error code (Req 32.7); the wording lives in src/copy. */
export const PURCHASE_ERROR_MESSAGES: Record<string, string> = copy.purchaseErrors;

export function purchaseErrorMessage(e: unknown): string {
  if (e instanceof ApiError) {
    return PURCHASE_ERROR_MESSAGES[e.errorCode] ?? copy.purchaseFailed;
  }
  return copy.purchaseFailed;
}

/** A Power with no duration (the server sends 0) acts at once. */
export function durationLabel(seconds: number): string {
  return seconds <= 0 ? copy.instant : fmt(copy.seconds, { n: seconds });
}

export function newPurchaseId(): string {
  return crypto.randomUUID().replace(/[{}]/g, '');
}

/** One key: illustration, torn price tag, quantity, purchase and feedback (Req 44.23). */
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
  const { presets } = useMotionPresets();
  // One Purchase_Id per purchase intent; reused only when retrying after a network error.
  const intent = useRef<{ id: string; quantity: number } | null>(null);

  const name = item.name ?? POWER_NAMES[item.power];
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
    <li className="min-w-0 pb-3" data-testid={`shop-item-${item.power}`}>
      <TornPanel className="flex h-full flex-col" edges={['bottom']}>
        <RelicArt power={item.power} />
        <div className="flex flex-1 flex-col gap-4 p-5">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              {item.category && (
                <p
                  data-testid={`category-${item.power}`}
                  className="font-sans text-xs uppercase tracking-widest text-ash"
                >
                  {item.category}
                </p>
              )}
              <h3 className="font-serif text-2xl font-semibold text-bone">{name}</h3>
            </div>
            <PriceTag price={item.price} />
          </div>
          <p className="font-sans text-sm leading-relaxed text-bone">{item.description}</p>
          <dl className="grid grid-cols-3 gap-2 border-y border-maroon py-3 font-sans text-xs uppercase tracking-widest text-ash">
            <div>
              <dt>{copy.duration}</dt>
              <dd
                data-testid={`duration-${item.power}`}
                className="mt-1 font-mono text-sm normal-case tracking-normal tabular-nums text-bone"
              >
                {durationLabel(item.duration_seconds)}
              </dd>
            </div>
            {item.target && (
              <div>
                <dt>{copy.target}</dt>
                <dd
                  data-testid={`target-kind-${item.power}`}
                  className="mt-1 font-mono text-sm normal-case tracking-normal text-bone"
                >
                  {item.target === 'self' ? copy.targetSelf : copy.targetOpponent}
                </dd>
              </div>
            )}
            <div>
              <dt>{copy.owned}</dt>
              <dd className="mt-1 font-mono text-sm tracking-normal tabular-nums text-bone">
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
          <BrushButton
            className="w-full font-mono tabular-nums normal-case"
            disabled={busy || disabled || !affordable}
            onClick={() => void buy()}
          >
            {busy ? copy.buying : fmt(copy.buy, { total })}
          </BrushButton>
          <p className="font-sans text-xs uppercase tracking-widest text-ash">
            {copy.balance} <span className="font-mono tabular-nums text-bone">{balance}</span>
          </p>
          {!affordable && <p className="text-sm text-ash">{copy.cannotAfford}</p>}
          {acquired && (
            <motion.div
              role="status"
              data-testid={`acquired-${item.power}`}
              variants={presets.stamp.variants}
              initial="hidden"
              animate="visible"
            >
              <Stamp className="!border-2 !px-3 !text-base" rotate={-4}>
                {copy.acquired}
              </Stamp>
              <span className="sr-only"> {fmt(copy.acquiredSr, { name })}</span>
            </motion.div>
          )}
          {error && (
            <p role="alert" className="text-sm text-blood-text">
              {error}
            </p>
          )}
          {blocked && (
            <p className="text-xs uppercase tracking-widest text-amber">
              {copy.sealed}
            </p>
          )}
        </div>
      </TornPanel>
    </li>
  );
}
