import { useState } from 'react';
import { getErrorCopy } from '../components/common/errorCopy';
import Loadout from '../components/lobby/Loadout';
import MemberList from '../components/lobby/MemberList';
import ReadyToggle from '../components/lobby/ReadyToggle';
import RoomCodeDisplay from '../components/lobby/RoomCodeDisplay';
import { findMatch } from '../realtime/matchmaking';
import { getSocketClient } from '../realtime/socket';
import { useNavStore } from '../state/nav';
import { selectOwnReady, useAppStore } from '../state/store';

type AnyAck = { ok: boolean; error_code?: string; message?: string };

/** THE FREQUENCY ROOM: the private transmission channel before a race. */
export default function LobbyPage() {
  const roomCode = useAppStore((s) => s.room.roomCode);
  const roomState = useAppStore((s) => s.room.roomState);
  const members = useAppStore((s) => s.room.members);
  const selfId = useAppStore((s) => s.session.playerId);
  const inventory = useAppStore((s) => s.session.inventory);
  const passage = useAppStore((s) => s.match.passageText);
  const ready = useAppStore(selectOwnReady);
  const matchmade = useAppStore((s) => s.room.matchmade);
  const go = useNavStore((s) => s.go);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const locked = roomState === 'COUNTDOWN';

  async function run(action: () => Promise<AnyAck>) {
    setBusy(true);
    setError(null);
    try {
      const ack = await action();
      if (!ack.ok) {
        if (ack.error_code) {
          const c = getErrorCopy(ack.error_code);
          setError(`${c.title} ${c.action}`);
        } else {
          setError(ack.message ?? 'The spirits refused. Try again.');
        }
      }
    } catch {
      setError('The connection faltered. Try again.');
    } finally {
      setBusy(false);
    }
  }

  async function findNew() {
    // Leave first; only search when the leave succeeded (Req 42.17).
    setBusy(true);
    setError(null);
    try {
      const left = (await getSocketClient().leaveRoom()) as AnyAck;
      if (!left.ok) {
        const c = getErrorCopy(left.error_code);
        setError(left.error_code ? `${c.title} ${c.action}` : (left.message ?? 'The spirits refused. Try again.'));
        return;
      }
      const ack = (await findMatch()) as AnyAck;
      if (!ack.ok && ack.error_code) {
        const c = getErrorCopy(ack.error_code);
        setError(`${c.title} ${c.action}`);
      }
    } catch {
      setError('The connection faltered. Try again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="mx-auto flex min-h-screen w-full min-w-0 max-w-5xl flex-col items-center justify-center gap-6 p-8">
      <header className="flex flex-col items-center gap-1 text-center">
        <p className="font-mono text-xs uppercase tracking-widest text-ink-secondary">Private transmission channel</p>
        <h1 className="text-4xl font-semibold tracking-wide text-ink">THE FREQUENCY ROOM</h1>
      </header>

      {locked && (
        <p role="status" className="rounded border border-warn px-4 py-2 font-mono text-warn">
          FREQUENCY LOCKED. Countdown starting.
        </p>
      )}

      {roomCode && <RoomCodeDisplay code={roomCode} shareable={!matchmade} />}
      <MemberList members={members} selfId={selfId} />

      <ReadyToggle
        ready={ready}
        busy={busy}
        disabled={locked}
        onToggle={(next) => run(() => getSocketClient().toggleReady(next))}
      />
      <p className="text-center text-sm text-ink-secondary">
        {matchmade
          ? 'Your opponent is already on this frequency. The countdown begins once both of you are ready.'
          : 'The countdown begins once 2 to 4 members are all ready.'}
      </p>

      <section aria-label="Passage preview" className="w-full max-w-md text-center">
        {passage ? (
          <p className="break-words font-mono text-sm text-ink-secondary">{passage}</p>
        ) : (
          <p className="text-sm text-ink-secondary">Passage revealed at countdown.</p>
        )}
      </section>

      <Loadout inventory={inventory} onOpenArmory={() => go('shop')} />

      {error && (
        <p role="alert" className="max-w-md text-center text-sm text-danger">
          {error}
        </p>
      )}

      <div className="flex flex-wrap items-center justify-center gap-4">
        {matchmade && (
          <button
            type="button"
            disabled={busy}
            onClick={() => void findNew()}
            className="rounded border border-accent bg-surface px-4 py-2 text-ink hover:bg-raised focus:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-60"
          >
            Find new match
          </button>
        )}
        <button
          type="button"
          disabled={busy}
          onClick={() => run(() => getSocketClient().leaveRoom())}
          className="text-sm text-ink-secondary underline hover:text-ink focus:outline-none focus-visible:ring-2 focus-visible:ring-accent"
        >
          Leave room
        </button>
      </div>
    </main>
  );
}
