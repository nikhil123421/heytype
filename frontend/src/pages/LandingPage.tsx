/**
 * THE BROADCAST STATION (Req 31.1, 31.3, 42.6).
 * Player: FIND MATCH is the dominant action; private rooms are secondary.
 * Guest: the same station feel with a TUNE IN path to username entry.
 */
import { useId, useState, type FormEvent } from 'react';
import { getErrorCopy } from '../components/common/errorCopy';
import { signalLabel } from '../components/shell/AppShell';
import { findMatch } from '../realtime/matchmaking';
import { getSocketClient } from '../realtime/socket';
import { useNavStore } from '../state/nav';
import { useAppStore } from '../state/store';

export interface LandingPageProps {
  /** Null when there is no valid session (Req 31.2). */
  username: string | null;
  coinBalance?: number;
  onSignOut?: () => void;
}

/** Mirrors backend ROOM_CODE_ALPHABET: A-Z and 0-9 without 0, O, 1, I, L. */
const CODE_RE = /^[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{6}$/;
const CODE_CHARS = /[^ABCDEFGHJKMNPQRSTUVWXYZ23456789]/g;

const toneText = { ok: 'text-accent', warn: 'text-warn', danger: 'text-danger' } as const;

function copyText(code: string): string {
  const c = getErrorCopy(code);
  return `${c.title} ${c.action}`;
}

function Headline() {
  return (
    <header className="flex flex-col gap-4">
      <p className="font-mono text-xs uppercase tracking-widest text-ink-secondary">
        The Midnight Frequency / Broadcast station
      </p>
      <h1 className="font-display text-5xl font-bold leading-[1.02] tracking-tight text-ink sm:text-6xl lg:text-7xl">
        THE NIGHT
        <br />
        IS STILL <span className="text-accent">YOUNG.</span>
      </h1>
      <p className="max-w-lg text-ink-secondary">
        Another typist is out there, listening. Tune in, lock the frequency and race the same passage.
      </p>
    </header>
  );
}

function GuestStation() {
  const go = useNavStore((s) => s.go);
  return (
    <main className="mx-auto flex min-h-[70vh] w-full max-w-5xl flex-col justify-center gap-10 px-4 py-10 sm:px-8">
      <Headline />
      <div>
        <button
          type="button"
          onClick={() => go('username')}
          className="t-fast rounded border border-accent bg-accent px-10 py-4 font-display text-lg font-bold tracking-widest text-bg hover:bg-ink focus-visible:bg-ink"
        >
          TUNE IN
        </button>
      </div>
    </main>
  );
}

function PlayerStation({ username, coinBalance, onSignOut }: { username: string; coinBalance: number; onSignOut?: () => void }) {
  const status = useAppStore((s) => s.connection.status);
  const inventory = useAppStore((s) => s.session.inventory);
  const charges = Object.values(inventory).reduce<number>((a, n) => a + (n ?? 0), 0);
  const signal = signalLabel(status, false);

  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [matchError, setMatchError] = useState<string | null>(null);
  const [createError, setCreateError] = useState<string | null>(null);
  const [joinError, setJoinError] = useState<string | null>(null);
  const inputId = useId();
  const joinErrId = useId();

  async function find() {
    if (busy) return;
    setBusy(true);
    setMatchError(null);
    try {
      const ack = await findMatch();
      if (!ack.ok && ack.error_code !== 'already_searching') setMatchError(copyText(ack.error_code));
    } catch {
      setMatchError(copyText('network_error'));
    } finally {
      setBusy(false);
    }
  }

  async function create() {
    if (busy) return;
    setBusy(true);
    setCreateError(null);
    try {
      const ack = await getSocketClient().createRoom();
      if (!ack.ok) setCreateError(copyText(ack.error_code));
    } catch {
      setCreateError(copyText('network_error'));
    } finally {
      setBusy(false);
    }
  }

  async function join(ev: FormEvent) {
    ev.preventDefault();
    if (busy) return;
    if (!CODE_RE.test(code)) {
      setJoinError('A room code has 6 characters: letters and digits, never 0, O, 1, I or L.');
      return;
    }
    setBusy(true);
    setJoinError(null);
    try {
      const ack = await getSocketClient().joinRoom(code);
      if (!ack.ok) setJoinError(copyText(ack.error_code));
    } catch {
      setJoinError(copyText('network_error'));
    } finally {
      setBusy(false);
    }
  }

  const secondary =
    't-fast rounded border border-line bg-surface px-6 py-3 font-display text-sm font-medium tracking-widest text-ink hover:bg-raised focus-visible:bg-raised disabled:opacity-60';

  return (
    <main className="mx-auto flex w-full max-w-5xl flex-col gap-10 px-4 py-10 sm:px-8">
      <Headline />

      <section aria-label="Find a match" className="flex flex-col items-start gap-2">
        <button
          type="button"
          onClick={find}
          disabled={busy}
          className="t-fast w-full rounded border border-accent bg-accent px-10 py-5 font-display text-xl font-bold tracking-widest text-bg hover:bg-ink focus-visible:bg-ink disabled:opacity-60 sm:w-auto"
        >
          FIND MATCH
        </button>
        <p className="text-sm text-ink-secondary">Public 1 vs 1. You are paired with the next searching typist.</p>
        {matchError && (
          <p role="alert" className="text-sm text-danger">
            {matchError}
          </p>
        )}
      </section>

      <div className="grid gap-6 md:grid-cols-[2fr_1fr]">
        <section aria-label="Private room" className="flex flex-col gap-4 rounded border border-line bg-surface p-5">
          <h2 className="font-display text-sm font-medium uppercase tracking-widest text-ink-secondary">
            Private room
          </h2>
          <div className="flex flex-col items-start gap-2">
            <button type="button" onClick={create} disabled={busy} className={secondary}>
              CREATE PRIVATE ROOM
            </button>
            {createError && (
              <p role="alert" className="text-sm text-danger">
                {createError}
              </p>
            )}
          </div>
          <form onSubmit={join} noValidate className="flex flex-col gap-2">
            <label htmlFor={inputId} className="text-sm text-ink-secondary">
              Room code
            </label>
            <div className="flex flex-wrap gap-2">
              <input
                id={inputId}
                name="room_code"
                type="text"
                autoComplete="off"
                autoCapitalize="characters"
                spellCheck={false}
                maxLength={6}
                value={code}
                onChange={(e) => setCode(e.target.value.toUpperCase().replace(CODE_CHARS, ''))}
                aria-invalid={joinError !== null}
                aria-describedby={joinError ? joinErrId : undefined}
                placeholder="ABC234"
                className="w-40 rounded border border-line bg-bg px-3 py-3 font-mono text-lg uppercase tracking-widest text-ink placeholder:text-ink-secondary"
              />
              <button type="submit" disabled={busy} className={secondary}>
                JOIN ROOM
              </button>
            </div>
            {joinError && (
              <p id={joinErrId} role="alert" className="text-sm text-danger">
                {joinError}
              </p>
            )}
          </form>
        </section>

        <section aria-label="Station status" className="flex flex-col gap-3 rounded border border-line bg-surface p-5">
          <h2 className="font-display text-sm font-medium uppercase tracking-widest text-ink-secondary">Station</h2>
          <p className="text-ink">
            Operator <span className="font-semibold text-accent">{username}</span>
          </p>
          <dl className="grid grid-cols-2 gap-2 text-sm">
            <dt className="text-ink-secondary">Coins</dt>
            <dd className="text-right font-mono tabular-nums text-ink" data-testid="landing-coins">
              {coinBalance}
            </dd>
            <dt className="text-ink-secondary">Charges</dt>
            <dd className="text-right font-mono tabular-nums text-ink" data-testid="landing-charges">
              {charges}
            </dd>
          </dl>
          <p data-testid="landing-signal" className={`font-mono text-xs tracking-widest ${toneText[signal.tone]}`}>
            {signal.text}
          </p>
          {onSignOut && (
            <button type="button" className="self-start text-sm text-ink-secondary underline" onClick={onSignOut}>
              Forget me
            </button>
          )}
        </section>
      </div>
    </main>
  );
}

export default function LandingPage({ username, coinBalance = 0, onSignOut }: LandingPageProps) {
  if (username === null) return <GuestStation />;
  return <PlayerStation username={username} coinBalance={coinBalance} onSignOut={onSignOut} />;
}
