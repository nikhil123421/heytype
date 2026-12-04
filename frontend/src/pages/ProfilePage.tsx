import { useCallback, useEffect, useState } from 'react';
import { logout, me } from '../api/auth';
import { ApiError } from '../api/client';
import { getInventory } from '../api/shop';
import { InkBleed } from '../components/kit';
import TypistPoster from '../components/profile/TypistPoster';
import { guest as g, profile as t } from '../copy';
import GoogleButton from '../components/auth/GoogleButton';
import GuestNotice from '../components/auth/GuestNotice';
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
  const account = useAppStore((s) => s.session.account);
  const isGuest = account === 'guest';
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
          ? t.offline
          : t.failed,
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
    go('landing');
  }

  return (
    <main className="mx-auto flex min-h-screen w-full min-w-0 max-w-3xl flex-col gap-8 p-8">
      <header className="border-b border-maroon pb-4">
        <p className="font-sans text-xs uppercase tracking-widest text-ash">{t.kicker}</p>
        <InkBleed as="h1" className="font-display text-5xl tracking-wide text-bone">
          {t.heading}
        </InkBleed>
      </header>

      <TypistPoster username={username} coinBalance={coinBalance} />
      {loading && (
        <p role="status" className="text-ash">
          {t.loading}
        </p>
      )}
      {loadError && (
        <div role="alert" className="flex flex-col items-start gap-2 text-blood-text">
          <p>{loadError}</p>
          <button type="button" className="underline hover:text-bone focus-visible:text-bone" onClick={() => void load()}>
            {t.retry}
          </button>
        </div>
      )}

      <section aria-label={t.inventory} className="flex flex-col gap-3">
        <h2 className="font-serif text-2xl font-semibold text-bone">{t.inventory}</h2>
        <InventoryList inventory={inventory} />
      </section>

      {isGuest && (
        <section aria-label={g.profileCta} className="flex flex-col items-start gap-3 border border-amber p-5">
          <GuestNotice />
          <GoogleButton label={g.profileCta} />
          <p className="text-sm text-ash">{g.profileNote}</p>
        </section>
      )}

      <SignOutPanel onConfirm={signOut} kind={isGuest ? 'guest' : account === 'google' ? 'google' : 'legacy'} />
    </main>
  );
}
