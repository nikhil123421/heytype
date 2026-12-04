/**
 * Start screen (Req 44.17, 44.24).
 * Player: a cinematic hallway, a serif headline, one red brush-stroke FIND MATCH,
 * Create room and Join with code as secondary actions, and a side rail with the
 * Coin balance and owned Power_Charges (Game_Server data only).
 * Guest: the same screen with a path to the name entry.
 */
import { useId, useState, type FormEvent } from 'react';
import { ai, getErrorCopy, landing as t } from '../copy';
import { AI_DIFFICULTIES, type AiDifficulty } from '../types/domain';
import BrushButton from '../components/kit/BrushButton';
import InkBleed from '../components/kit/InkBleed';
import TornPanel from '../components/kit/TornPanel';
import HouseBackdrop from '../components/landing/HouseBackdrop';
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

const toneText = { ok: 'text-ash', warn: 'text-amber', danger: 'text-blood-text' } as const;

function copyText(code: string): string {
  const c = getErrorCopy(code);
  return `${c.title} ${c.action}`;
}

function Headline() {
  return (
    <header className="flex flex-col gap-4">
      <p className="font-mono text-xs uppercase tracking-widest text-ash">{t.kicker}</p>
      <InkBleed as="h1" className="font-serif text-5xl font-bold leading-[1.05] tracking-tight text-bone lg:text-7xl">
        {t.headlineTop}{' '}
        <br />
        {t.headlineBottom}
      </InkBleed>
      <p className="max-w-lg text-ash">{t.lede}</p>
    </header>
  );
}

function GuestHouse() {
  const go = useNavStore((s) => s.go);
  return (
    <HouseBackdrop>
      <main className="mx-auto flex min-h-[70vh] w-full max-w-6xl flex-col justify-center gap-10 px-4 py-10 sm:px-8">
        <Headline />
        <div>
          <BrushButton onClick={() => go('username')} className="px-12 py-4 text-lg">
            {t.guestCta}
          </BrushButton>
        </div>
      </main>
    </HouseBackdrop>
  );
}

function PlayerHouse({ username, coinBalance, onSignOut }: { username: string; coinBalance: number; onSignOut?: () => void }) {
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

  const [aiPending, setAiPending] = useState<AiDifficulty | null>(null);
  const [aiError, setAiError] = useState<string | null>(null);

  async function startAi(level: AiDifficulty) {
    if (busy) return;
    setBusy(true);
    setAiPending(level);
    setAiError(null);
    try {
      const ack = await getSocketClient().startAiMatch(level);
      if (!ack.ok) setAiError(copyText(ack.error_code));
    } catch {
      setAiError(copyText('network_error'));
    } finally {
      setBusy(false);
      setAiPending(null);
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
      setJoinError(t.badCode);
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

  return (
    <HouseBackdrop>
      <main className="mx-auto grid w-full max-w-6xl gap-10 px-4 py-10 sm:px-8 lg:grid-cols-[minmax(0,1fr)_18rem]">
        <div className="flex min-w-0 flex-col gap-10">
          <Headline />

          <section aria-label={t.findMatchRegion} className="flex flex-col items-start gap-2">
            <BrushButton onClick={find} disabled={busy} className="px-14 py-5 text-xl">
              {t.findMatch}
            </BrushButton>
            <p className="text-sm text-ash">{t.findMatchHint}</p>
            {matchError && (
              <p role="alert" className="text-sm text-blood-text">
                {matchError}
              </p>
            )}
          </section>

          <section aria-label={t.aiRegion} className="flex max-w-3xl flex-col gap-3">
            <h2 className="font-sans text-sm font-medium uppercase tracking-widest text-ash">{t.aiHeading}</h2>
            <div role="group" aria-label={t.aiPicker} className="grid gap-3 sm:grid-cols-3">
              {AI_DIFFICULTIES.map((level) => (
                <button
                  key={level}
                  type="button"
                  data-testid={`ai-${level.toLowerCase()}`}
                  disabled={busy}
                  onClick={() => void startAi(level)}
                  className="t-fast flex flex-col items-start gap-1 border border-maroon bg-surface-1/90 px-4 py-3 text-left text-bone hover:border-bone focus:outline-none focus-visible:ring-2 focus-visible:ring-bone disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <span className="font-sans text-base font-semibold uppercase tracking-wider">{ai.levels[level]}</span>
                  <span className="font-mono text-sm text-ash">{ai.speeds[level]}</span>
                  <span className="text-sm text-bone">{ai.rewards[level]}</span>
                  {aiPending === level && <span role="status" className="text-xs text-ash">{t.aiPending}</span>}
                </button>
              ))}
            </div>
            <p className="text-sm text-ash">{t.aiHint}</p>
            {aiError && (
              <p role="alert" className="text-sm text-blood-text">
                {aiError}
              </p>
            )}
          </section>

          <section aria-label={t.privateRegion} className="flex max-w-xl flex-col gap-4 bg-surface-1/90 p-5">
            <h2 className="font-sans text-sm font-medium uppercase tracking-widest text-ash">{t.privateHeading}</h2>
            <div className="flex flex-col items-start gap-2">
              <BrushButton variant="ghost" onClick={create} disabled={busy} className="text-sm">
                {t.createRoom}
              </BrushButton>
              {createError && (
                <p role="alert" className="text-sm text-blood-text">
                  {createError}
                </p>
              )}
            </div>
            <form onSubmit={join} noValidate className="flex flex-col gap-2">
              <label htmlFor={inputId} className="text-sm text-ash">
                {t.roomCode}
              </label>
              <div className="flex flex-wrap items-center gap-3">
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
                  placeholder={t.roomCodePlaceholder}
                  className="w-40 border border-maroon bg-surface-3 px-3 py-3 font-mono text-lg uppercase tracking-widest text-bone placeholder:text-ash focus:outline-none focus-visible:ring-2 focus-visible:ring-bone"
                />
                <BrushButton type="submit" variant="ghost" disabled={busy} className="text-sm">
                  {t.joinRoom}
                </BrushButton>
              </div>
              {joinError && (
                <p id={joinErrId} role="alert" className="text-sm text-blood-text">
                  {joinError}
                </p>
              )}
            </form>
          </section>
        </div>

        <aside aria-label={t.sideRail} className="lg:pt-24">
          <TornPanel edges={['top', 'bottom']} className="flex flex-col gap-3 px-5 py-8">
            <h2 className="font-sans text-sm font-medium uppercase tracking-widest text-ash">{t.typist}</h2>
            <p className="break-words text-bone">
              <span className="font-semibold">{username}</span>
            </p>
            <dl className="grid grid-cols-2 gap-2 text-sm">
              <dt className="text-ash">{t.coins}</dt>
              <dd className="text-right font-mono tabular-nums text-bone" data-testid="landing-coins">
                {coinBalance}
              </dd>
              <dt className="text-ash">{t.charges}</dt>
              <dd className="text-right font-mono tabular-nums text-bone" data-testid="landing-charges">
                {charges}
              </dd>
            </dl>
            <p data-testid="landing-signal" className={`font-mono text-xs tracking-widest ${toneText[signal.tone]}`}>
              {signal.text}
            </p>
            {onSignOut && (
              <button
                type="button"
                className="self-start text-sm text-ash underline focus:outline-none focus-visible:ring-2 focus-visible:ring-bone"
                onClick={onSignOut}
              >
                {t.forgetMe}
              </button>
            )}
          </TornPanel>
        </aside>
      </main>
    </HouseBackdrop>
  );
}

export default function LandingPage({ username, coinBalance = 0, onSignOut }: LandingPageProps) {
  if (username === null) return <GuestHouse />;
  return <PlayerHouse username={username} coinBalance={coinBalance} onSignOut={onSignOut} />;
}
