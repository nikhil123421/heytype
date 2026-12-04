import { useCallback, useEffect, useState } from 'react';
import { logout, me, renameUsername } from '../api/auth';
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
import { usePrefsStore } from '../state/prefs';
import { useAppStore } from '../state/store';
import { validateUsername } from '../validation';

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
  const [editingName, setEditingName] = useState(false);
  const [nextName, setNextName] = useState(username ?? '');
  const [nameError, setNameError] = useState<string | null>(null);
  const setSession = useAppStore((s) => s.setSession);
  const jumpscares = usePrefsStore((s) => s.jumpscares);
  const cycleJumpscares = usePrefsStore((s) => s.cycleJumpscares);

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

  async function saveName() {
    setNameError(null);
    const trimmed = nextName.trim();
    const invalid = validateUsername(trimmed);
    if (invalid) {
      setNameError(invalid);
      return;
    }
    try {
      const profile = await renameUsername(trimmed);
      setSession(profile);
      setEditingName(false);
    } catch (e) {
      setNameError(e instanceof ApiError ? e.message : 'Could not change your name.');
    }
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
      <section aria-label="Change name" className="border border-maroon bg-surface2/50 p-4">
        {editingName ? (
          <form
            className="flex flex-wrap items-center gap-2"
            onSubmit={(e) => { e.preventDefault(); void saveName(); }}
          >
            <label className="sr-only" htmlFor="profile-username">New display name</label>
            <input id="profile-username" value={nextName} onChange={(e) => setNextName(e.target.value)} maxLength={16}
              className="min-w-0 flex-1 border border-ash bg-ink px-3 py-2 font-mono text-bone outline-none focus:border-bone" />
            <button className="border border-blood bg-blood px-3 py-2 font-mono text-sm text-bone" type="submit">Save</button>
            <button className="px-2 py-2 text-sm text-ash" type="button" onClick={() => { setEditingName(false); setNextName(username ?? ''); }}>Cancel</button>
            {nameError && <p className="basis-full text-sm text-blood-text" role="alert">{nameError}</p>}
          </form>
        ) : (
          <div className="flex items-center justify-between gap-3">
            <div><p className="text-xs uppercase tracking-widest text-ash">Display name</p><p className="font-mono text-bone">{username}</p></div>
            <button className="border border-maroon px-3 py-2 text-sm text-ash hover:border-bone hover:text-bone" onClick={() => { setNextName(username ?? ''); setNameError(null); setEditingName(true); }}>Change name</button>
          </div>
        )}
        {isGuest && (
          <p className="mt-2 text-xs text-ash">
            Temporary guest name for this session — sign in with Google to save permanently.
          </p>
        )}
      </section>

      <section aria-label="Jumpscare intensity" className="flex items-center justify-between gap-3 border border-maroon bg-surface2/50 p-4">
        <div>
          <p className="text-xs uppercase tracking-widest text-ash">Jumpscares</p>
          <p className="text-sm text-ash">Control visual intensity of Nightmare powers.</p>
        </div>
        <button
          type="button"
          data-testid="jumpscare-toggle"
          onClick={cycleJumpscares}
          className="border border-maroon px-3 py-2 font-mono text-xs uppercase tracking-wider text-bone hover:border-bone"
        >
          Jumpscares: {jumpscares}
        </button>
      </section>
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
