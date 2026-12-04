/**
 * Name entry (Req 44.18): a torn paper sheet on the hero with the title and one
 * signature line. Two modes: a guest name (not saved) or, after a first Google
 * sign-in, the name the saved account will carry.
 */
import { useId, useState, type FormEvent } from 'react';
import { registerGuest } from '../api/auth';
import { ApiError } from '../api/client';
import { cancelPendingGoogle, completeGoogleSignIn, usePendingGoogle } from '../auth/googleFlow';
import GuestNotice from '../components/auth/GuestNotice';
import BrushButton from '../components/kit/BrushButton';
import CinematicHero from '../components/kit/CinematicHero';
import InkBleed from '../components/kit/InkBleed';
import TornPanel from '../components/kit/TornPanel';
import { username as t } from '../copy';
import { useNavStore } from '../state/nav';
import { useAppStore } from '../state/store';
import { validateUsername } from '../validation';

function serverMessage(e: unknown): string {
  if (e instanceof ApiError) {
    if (e.errorCode === 'username_taken' || e.status === 409) {
      return t.taken;
    }
    if (e.errorCode === 'invalid_google_token') return t.invalidToken;
    if (e.status === 429) return t.rateLimited;
    if (e.status === 0) return t.unreachable;
    return e.message;
  }
  return t.generic;
}

export default function UsernameEntryPage() {
  const go = useNavStore((s) => s.go);
  const setSession = useAppStore((s) => s.setSession);
  const pendingToken = usePendingGoogle((s) => s.accessToken);
  const [value, setValue] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const inputId = useId();
  const errorId = useId();

  async function onSubmit(ev: FormEvent) {
    ev.preventDefault();
    if (busy) return;
    const problem = validateUsername(value);
    if (problem) {
      setError(problem);
      return;
    }
    setError(null);
    setBusy(true);
    try {
      if (pendingToken !== null) {
        await completeGoogleSignIn(pendingToken, value);
      } else {
        const profile = await registerGuest(value);
        setSession(profile);
      }
      go('landing');
    } catch (e) {
      setError(serverMessage(e));
      setBusy(false);
    }
  }

  function back() {
    if (pendingToken !== null) void cancelPendingGoogle();
    go('landing');
  }

  const googleMode = pendingToken !== null;

  return (
    <CinematicHero illustration="door" className="min-h-[calc(100vh-48px)]">
      <main className="mx-auto flex min-h-[calc(100vh-48px)] w-full min-w-0 max-w-5xl flex-col items-center justify-center gap-6 p-8">
        <TornPanel edges={['top', 'bottom']} className="w-full max-w-md px-8 py-12" data-testid="name-sheet">
          <p className="font-mono text-xs uppercase tracking-widest text-ash">
            {googleMode ? t.googleKicker : t.guestKicker}
          </p>
          <InkBleed as="h1" className="mt-2 font-display text-5xl leading-none text-bone">
            {googleMode ? t.googleHeading : t.guestHeading}
          </InkBleed>
          <p className="mt-3 font-serif text-lg italic text-ash">{googleMode ? t.googleLede : t.guestLede}</p>
          <form onSubmit={onSubmit} noValidate className="mt-8 flex w-full flex-col gap-3">
            <label htmlFor={inputId} className="text-bone">
              {t.label}
            </label>
            <input
              id={inputId}
              name="username"
              type="text"
              autoComplete="off"
              autoFocus
              value={value}
              onChange={(e) => setValue(e.target.value)}
              aria-invalid={error !== null}
              aria-describedby={error ? errorId : undefined}
              className="border-0 border-b-2 border-bone bg-transparent px-1 py-2 font-serif text-2xl italic text-bone focus:outline-none focus-visible:border-b-4 focus-visible:ring-2 focus-visible:ring-bone"
            />
            {error && (
              <p id={errorId} role="alert" className="text-sm text-blood-text">
                {error}
              </p>
            )}
            <p className="text-sm text-ash">{t.hint}</p>
            {!googleMode && <GuestNotice />}
            <BrushButton type="submit" disabled={busy} className="mt-2 self-start">
              {t.submit}
            </BrushButton>
          </form>
        </TornPanel>
        <button
          type="button"
          className="text-sm text-ash underline focus:outline-none focus-visible:ring-2 focus-visible:ring-bone"
          onClick={back}
        >
          {t.back}
        </button>
      </main>
    </CinematicHero>
  );
}
