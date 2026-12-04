import { useCallback, useEffect, useState } from 'react';
import { ApiError } from '../api/client';
import { getShop, purchase } from '../api/shop';
import { groupByCategory } from '../components/shop/groupByCategory';
import ShopItem from '../components/shop/ShopItem';
import { useNavStore } from '../state/nav';
import { useAppStore } from '../state/store';
import type { PurchaseBody, PurchaseRequestBody, ShopBody } from '../types/domain';

/** Coin shop (Req 27.4, 28.1, 28.11, 29.4). Server values always replace displayed ones. */
export default function ShopPage() {
  const go = useNavStore((s) => s.go);
  const applyBalances = useAppStore((s) => s.applyBalances);
  const [shop, setShop] = useState<ShopBody | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const body = await getShop();
      setShop(body);
      applyBalances({ coin_balance: body.coin_balance, inventory: body.inventory });
    } catch (e) {
      setLoadError(
        e instanceof ApiError && e.errorCode === 'network_error'
          ? 'The spirits could not be reached. Check your connection and try again.'
          : 'The shop is shrouded in fog. Try again in a moment.',
      );
    } finally {
      setLoading(false);
    }
  }, [applyBalances]);

  useEffect(() => {
    void load();
  }, [load]);

  async function onPurchase(req: PurchaseRequestBody): Promise<PurchaseBody> {
    const res = await purchase(req);
    setShop((prev) =>
      prev ? { ...prev, coin_balance: res.coin_balance, inventory: res.inventory } : prev,
    );
    applyBalances({ coin_balance: res.coin_balance, inventory: res.inventory });
    return res;
  }

  return (
    <main className="mx-auto flex min-h-screen w-full min-w-0 max-w-5xl flex-col gap-6 p-8">
      <header className="flex flex-wrap items-end justify-between gap-4 border-b border-maroon pb-4">
        <div>
          <p className="font-sans text-xs uppercase tracking-widest text-ash">Armory</p>
          <h1 className="font-display text-5xl tracking-wide text-bone">CURSED RELICS<span className="sr-only"> — Armory</span></h1>
        </div>
        {shop && (
          <p
            className="bg-surface-2 px-4 py-2 font-mono text-lg tabular-nums text-bone"
            data-testid="coin-balance"
            aria-live="polite"
          >
            Coins: {shop.coin_balance}
          </p>
        )}
      </header>

      {loading && (
        <p role="status" className="text-ash">
          Summoning wares...
        </p>
      )}
      {loadError && (
        <div role="alert" className="flex flex-col items-start gap-2 text-danger">
          <p>{loadError}</p>
          <button type="button" className="underline hover:text-bone focus-visible:text-bone" onClick={() => void load()}>
            Try again
          </button>
        </div>
      )}

      {shop && (
        <div className="flex flex-col gap-10">
          {groupByCategory(shop.items).map((group) => (
            <section
              key={group.category}
              aria-label={group.category || 'Relics'}
              data-testid={`shop-group-${group.category || 'other'}`}
              className="flex flex-col gap-4"
            >
              {group.category && (
                <h2 className="border-b border-maroon pb-2 font-sans text-sm uppercase tracking-widest text-ash">
                  {group.category}
                </h2>
              )}
              <ul className="grid gap-6 sm:grid-cols-2">
                {group.items.map((item) => (
                  <ShopItem
                    key={item.power}
                    item={item}
                    owned={shop.inventory[item.power] ?? 0}
                    balance={shop.coin_balance}
                    onPurchase={onPurchase}
                  />
                ))}
              </ul>
            </section>
          ))}
        </div>
      )}

      <button type="button" className="self-start text-ash underline hover:text-bone focus-visible:text-bone" onClick={() => go('landing')}>
        Back
      </button>
    </main>
  );
}
