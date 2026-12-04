import { useState } from 'react';
import { BrushButton, InkBleed } from '../components/kit';
import { getErrorCopy, lobby as t } from '../copy';
import Loadout from '../components/lobby/Loadout';
import MemberList from '../components/lobby/MemberList';
import ReadyToggle from '../components/lobby/ReadyToggle';
import RoomCodeDisplay from '../components/lobby/RoomCodeDisplay';
import { findMatch } from '../realtime/matchmaking';
import { getSocketClient } from '../realtime/socket';
import { useNavStore } from '../state/nav';
import { selectOwnReady, useAppStore } from '../state/store';

type AnyAck = { ok: boolean; error_code?: string; message?: string };

/** Lobby: the seats before a race. */
export default function LobbyPage() {
  const roomCode = useAppStore((s) => s.room.roomCode);
  const roomState = useAppStore((s) => s.room.roomState);
  const members = useAppStore((s) => s.room.members);
  const selfId = useAppStore((s) => s.session.playerId);
  const inventory = useAppStore((s) => s.session.inventory);
  const loadout = useAppStore((s) => s.session.loadout);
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
          setError(ack.message ?? t.refused);
        }
      }
    } catch {
      setError(t.connection);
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
        setError(left.error_code ? `${c.title} ${c.action}` : (left.message ?? t.refused));
        return;
      }
      const ack = (await findMatch()) as AnyAck;
      if (!ack.ok && ack.error_code) {
        const c = getErrorCopy(ack.error_code);
        setError(`${c.title} ${c.action}`);
      }
    } catch {
      setError(t.connection);
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="mx-auto flex min-h-screen w-full min-w-0 max-w-5xl flex-col items-center justify-center gap-6 bg-gradient-to-b from-ink to-maroon/40 p-8">
      <header className="flex flex-col items-center gap-1 text-center">
        <p className="font-serif text-base italic text-ash">{t.kicker}</p>
        <InkBleed as="h1" className="font-display text-5xl tracking-wide text-bone">{t.heading}</InkBleed>
      </header>

      {locked && (
        <p role="status" className="border border-amber px-4 py-2 font-mono text-amber">
          {t.sealed}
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
      <p className="text-center text-sm text-ash">
        {matchmade
          ? t.hintMatchmade
          : t.hintPrivate}
      </p>

      <section aria-label={t.passageRegion} className="w-full max-w-md text-center">
        {passage ? (
          <p className="break-words font-mono text-sm text-ash">{passage}</p>
        ) : (
          <p className="text-sm text-ash">{t.passagePending}</p>
        )}
      </section>

      <Loadout
        inventory={inventory}
        loadout={loadout}
        disabled={locked}
        onSetLoadout={(powers) => getSocketClient().setLoadout(powers)}
        onOpenArmory={() => go('shop')}
      />

      {error && (
        <p role="alert" className="max-w-md text-center text-sm text-danger">
          {error}
        </p>
      )}

      <div className="flex flex-wrap items-center justify-center gap-4">
        {matchmade && (
          <BrushButton disabled={busy} onClick={() => void findNew()}>
            {t.findNew}
          </BrushButton>
        )}
        <button
          type="button"
          disabled={busy}
          onClick={() => run(() => getSocketClient().leaveRoom())}
          className="text-sm text-ash underline hover:text-bone focus:outline-none focus-visible:ring-2 focus-visible:ring-bone"
        >
          {t.leave}
        </button>
      </div>
    </main>
  );
}
