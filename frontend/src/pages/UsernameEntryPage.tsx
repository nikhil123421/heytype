/**
 * The guest book (Req 44.18): a torn paper sheet on the hero with the title in
 * Butcherman and one signature line. Behaviour is unchanged (Req 1.2, 1.3).
 */
import { useId, useState, type FormEvent } from 'react';
import { register } from '../api/auth';
import { ApiError } from '../api/client';
import BrushButton from '../components/kit/BrushButton';
import CinematicHero from '../components/kit/CinematicHero';
import TornPanel from '../components/kit/TornPanel';
import { useNavStore } from '../state/nav';
import { useAppStore } from '../state/store';
import { validateUsername } from '../validation';

function serverMessage(e: unknown): string {
  if (e instanceof ApiError) {
    if (e.errorCode === 'username_taken' || e.status === 409) {
      return 'That name is already haunting these halls. Choose another.';
    }
    if (e.status === 429) return 'Too many attempts. Wait a minute, then try again.';
    if (e.status === 0) return 'The crypt is unreachable. Check your connection and try again.';
    return e.message;
  }
  return 'Something went wrong. Try again.';
}

export default function UsernameEntryPage() {
  const go = useNavStore((s) => s.go);
  const setSession = useAppStore((s) => s.setSession);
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
      const profile = await register(value);
      setSession(profile);
      go('landing');
    } catch (e) {
      setError(serverMessage(e));
      setBusy(false);
    }
  }

  return (
    <CinematicHero illustration="door" className="min-h-[calc(100vh-48px)]">
      <main className="mx-auto flex min-h-[calc(100vh-48px)] w-full min-w-0 max-w-5xl flex-col items-center justify-center gap-6 p-8">
        <TornPanel edges={['top', 'bottom']} className="w-full max-w-md px-8 py-12" data-testid="guest-book">
          <p className="font-mono text-xs uppercase tracking-widest text-ash">Guest book</p>
          <h1 className="mt-2 font-display text-5xl leading-none text-bone">Sign here</h1>
          <p className="mt-3 font-serif text-lg italic text-ash">Speak your name before you enter.</p>
          <form onSubmit={onSubmit} noValidate className="mt-8 flex w-full flex-col gap-3">
            <label htmlFor={inputId} className="text-bone">
              Username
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
              className="border-0 border-b-2 border-bone bg-transparent px-1 py-2 font-serif text-2xl italic text-bone focus:outline-none focus-visible:border-b-4"
            />
            {error && (
              <p id={errorId} role="alert" className="text-sm text-blood-text">
                {error}
              </p>
            )}
            <p className="text-sm text-ash">3 to 16 letters, digits or underscores.</p>
            <BrushButton type="submit" disabled={busy} className="mt-2 self-start">
              Enter the crypt
            </BrushButton>
          </form>
        </TornPanel>
        <button
          type="button"
          className="text-sm text-ash underline focus:outline-none focus-visible:ring-2 focus-visible:ring-bone"
          onClick={() => go('landing')}
        >
          Back
        </button>
      </main>
    </CinematicHero>
  );
}
