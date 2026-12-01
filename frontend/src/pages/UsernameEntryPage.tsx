import { useId, useState, type FormEvent } from 'react';
import { register } from '../api/auth';
import { ApiError } from '../api/client';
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
    <main className="mx-auto flex min-h-screen w-full min-w-0 max-w-5xl flex-col items-center justify-center gap-6 p-8">
      <h1 className="text-4xl font-semibold text-ink">Speak your name</h1>
      <form onSubmit={onSubmit} noValidate className="flex w-full max-w-sm flex-col gap-3">
        <label htmlFor={inputId} className="text-ink">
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
          className="rounded border border-line bg-surface px-3 py-2 text-ink focus:outline-none focus:ring-2 focus:ring-accent"
        />
        {error && (
          <p id={errorId} role="alert" className="text-sm text-danger">
            {error}
          </p>
        )}
        <p className="text-sm text-ink-secondary">3 to 16 letters, digits or underscores.</p>
        <button
          type="submit"
          disabled={busy}
          className="rounded border border-accent bg-surface px-6 py-3 text-ink hover:bg-raised disabled:opacity-60"
        >
          Enter the crypt
        </button>
      </form>
      <button type="button" className="text-sm text-ink-secondary underline" onClick={() => go('landing')}>
        Back
      </button>
    </main>
  );
}
