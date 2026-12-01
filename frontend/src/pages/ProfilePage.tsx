import { useCallback, useEffect, useState } from 'react';
import { logout, me } from '../api/auth';
import { ApiError } from '../api/client';
import { getInventory } from '../api/shop';
import InventoryList from '../components/profile/InventoryList';
import SignOutPanel from '../components/profile/SignOutPanel';
import { useNavStore } from '../state/nav';
import { useAppStore } from '../state/store';

/**
 * PROFILE (Req 31.12): Username, balance and Inventory from /api/me and
 * /api/inventory only. Server values replace the store's values.
 */
export default function ProfilePage() {
  const username = useAppStore((s) => s.session.username);
  const coinBalance = useAppStore((s) => s.session.coinBalance);
  const inventory = useAppStore((s) => s.session.inventory);
  const applyBalances = useAppStore((s) => s.applyBalances);
  const go = useNavStore((s) => s.go);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const [profile, inv] = await Promise.all([me(), getInventory()]);
      applyBalances({ coin_balance: profile.coin_balance, inventory: inv.inventory });
    } catch (e) {
      setLoadError(
        e instanceof ApiError && e.errorCode === 'network_error'
          ? 'The signal is lost. Check your connection and try again.'
          : 'Your credentials are lost in static. Try again in a moment.',
      );
    } finally {
      setLoading(false);
    }
  }, [applyBalances]);

  useEffect(() => {
    void load();
  }, [load]);

  function signOut() {
    logout(); // clears the stored token and resets the store; App then drops the socket
    go('username');
  }

  return (
    <main className="mx-auto flex min-h-screen w-full min-w-0 max-w-3xl flex-col gap-6 p-8">
      <header className="border-b border-line pb-4">
        <p className="font-mono text-xs uppercase tracking-widest text-ink-secondary">Operator credentials</p>
        <h1 className="text-4xl font-semibold tracking-wide text-ink">
          PROFILE<span className="sr-only"> - Operator</span>
        </h1>
      </header>

      <section aria-label="Operator" className="flex flex-col gap-4 rounded border border-line bg-surface p-6">
        <div>
          <p className="font-mono text-xs uppercase tracking-widest text-ink-secondary">Operator</p>
          <p className="text-3xl font-semibold text-accent" data-testid="profile-username">
            {username}
          </p>
        </div>
        <div>
          <p className="font-mono text-xs uppercase tracking-widest text-ink-secondary">Coins</p>
          <p className="font-mono text-2xl tabular-nums text-ink" data-testid="profile-balance">
            {coinBalance}
          </p>
        </div>
      </section>

      {loading && (
        <p role="status" className="text-ink-secondary">
          Tuning in...
        </p>
      )}
      {loadError && (
        <div role="alert" className="flex flex-col items-start gap-2 text-danger">
          <p>{loadError}</p>
          <button type="button" className="underline hover:text-ink focus-visible:text-ink" onClick={() => void load()}>
            Try again
          </button>
        </div>
      )}

      <section aria-label="Inventory" className="flex flex-col gap-3">
        <h2 className="text-xl font-semibold text-ink">Inventory</h2>
        <InventoryList inventory={inventory} />
      </section>

      <SignOutPanel onConfirm={signOut} />
    </main>
  );
}
