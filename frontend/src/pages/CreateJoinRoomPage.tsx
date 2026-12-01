import { useId, useState, type FormEvent } from 'react';
import { getErrorCopy } from '../components/common/errorCopy';
import { getSocketClient } from '../realtime/socket';
import { useNavStore } from '../state/nav';
import type { ErrAck } from '../types/domain';

/** Mirrors backend ROOM_CODE_ALPHABET: A-Z and 0-9 without 0, O, 1, I, L. */
const CODE_RE = /^[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{6}$/;

export function isValidRoomCode(code: string): boolean {
  return CODE_RE.test(code);
}

/** Themed copy (what went wrong, what to do) from errorCopy; already_in_room names the room. */
export function roomErrorMessage(err: Pick<ErrAck, 'error_code' | 'room_code'>): string {
  const c = getErrorCopy(err.error_code);
  if (err.error_code === 'already_in_room' && err.room_code) {
    return `You already haunt room ${err.room_code}. ${c.action}`;
  }
  return `${c.title} ${c.action}`;
}

/** TUNE IN: create a private room or join one by code. */
export default function CreateJoinRoomPage() {
  const go = useNavStore((s) => s.go);
  const [code, setCode] = useState('');
  const [joinError, setJoinError] = useState<string | null>(null);
  const [createError, setCreateError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const inputId = useId();
  const errorId = useId();

  async function create() {
    if (busy) return;
    setBusy(true);
    setCreateError(null);
    try {
      const ack = await getSocketClient().createRoom();
      if (!ack.ok) setCreateError(roomErrorMessage(ack));
    } catch {
      setCreateError('The connection faltered. Try again.');
    } finally {
      setBusy(false);
    }
  }

  async function join(ev: FormEvent) {
    ev.preventDefault();
    if (busy) return;
    if (!isValidRoomCode(code)) {
      setJoinError('A room code has 6 characters: letters and digits, never 0, O, 1, I or L.');
      return;
    }
    setBusy(true);
    setJoinError(null);
    try {
      const ack = await getSocketClient().joinRoom(code);
      if (!ack.ok) setJoinError(roomErrorMessage(ack));
    } catch {
      setJoinError('The connection faltered. Try again.');
    } finally {
      setBusy(false);
    }
  }

  const button =
    'rounded border border-accent bg-surface px-6 py-3 text-ink hover:bg-raised focus:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-60';

  return (
    <main className="mx-auto flex min-h-screen w-full min-w-0 max-w-5xl flex-col items-center justify-center gap-8 p-8">
      <header className="flex flex-col items-center gap-1 text-center">
        <p className="font-mono text-xs uppercase tracking-widest text-ink-secondary">Private frequencies</p>
        <h1 className="text-4xl font-semibold tracking-wide text-ink">TUNE IN</h1>
        <p className="text-sm text-ink-secondary">Create or join a room</p>
      </header>

      <section aria-label="Create a room" className="flex w-full max-w-sm flex-col items-center gap-2">
        <button type="button" className={button} disabled={busy} onClick={create}>
          Create a room
        </button>
        {createError && (
          <p role="alert" className="text-center text-sm text-danger">
            {createError}
          </p>
        )}
      </section>

      <form onSubmit={join} noValidate className="flex w-full max-w-sm flex-col gap-3">
        <label htmlFor={inputId} className="text-ink">
          Room code
        </label>
        <input
          id={inputId}
          name="room_code"
          type="text"
          autoComplete="off"
          maxLength={6}
          value={code}
          onChange={(e) => setCode(e.target.value.toUpperCase())}
          aria-invalid={joinError !== null}
          aria-describedby={joinError ? errorId : undefined}
          className="rounded border border-line bg-surface px-3 py-2 font-mono uppercase tracking-widest text-ink focus:outline-none focus-visible:ring-2 focus-visible:ring-accent"
        />
        {joinError && (
          <p id={errorId} role="alert" className="text-sm text-danger">
            {joinError}
          </p>
        )}
        <button type="submit" className={button} disabled={busy}>
          Join a room
        </button>
      </form>

      <button
        type="button"
        className="text-sm text-ink-secondary underline hover:text-ink focus:outline-none focus-visible:ring-2 focus-visible:ring-accent"
        onClick={() => go('landing')}
      >
        Back
      </button>
    </main>
  );
}
