import type { ReactElement } from 'react';

/** Jagged left edge (torn off a ledger sheet) and a punched string hole. Decorative shape only. */
const TORN_CLIP =
  'polygon(10% 0, 100% 0, 100% 100%, 10% 100%, 7% 88%, 11% 76%, 5% 64%, 10% 52%, 4% 40%, 9% 28%, 5% 16%, 8% 7%)';

/**
 * Torn paper price tag (Req 44.23). The price stays real text: ink on a bone tag is far above
 * 4.5:1, and the tag is shown in a plain DOM box so the text never passes through a filter.
 */
export default function PriceTag({ price, testId }: { price: number; testId?: string }): ReactElement {
  return (
    <div
      className="relative inline-flex -rotate-2 items-center bg-bone py-1.5 pl-7 pr-4 text-ink"
      style={{ clipPath: TORN_CLIP }}
      data-testid={testId}
    >
      <span aria-hidden="true" className="absolute left-3 top-1/2 h-2 w-2 -translate-y-1/2 rounded-full bg-ink" />
      <span className="font-mono text-base font-semibold tabular-nums">{price} Coins</span>
    </div>
  );
}
