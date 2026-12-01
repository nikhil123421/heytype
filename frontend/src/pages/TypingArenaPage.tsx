/**
 * Typing arena (task 15.3, restyled in 20.6). Thin: the keystroke orchestration
 * lives in useKeystrokeSession; this page only lays out server-driven state.
 *
 * Layout, top to bottom: HUD, game area, race lanes, active effects, powers.
 * Only the game area (countdown, typing surface, Passage) is wrapped by
 * EffectOverlay, so Flip Curse rotates just that area while the HUD, lanes and
 * power controls stay readable and usable.
 */
import ArenaHud from '../components/arena/ArenaHud';
import Countdown from '../components/arena/Countdown';
import EffectsList from '../components/arena/EffectsList';
import OpponentProgressLane from '../components/arena/OpponentProgressLane';
import PassageDisplay from '../components/arena/PassageDisplay';
import EffectOverlay, { useLocalEffects } from '../components/powers/EffectOverlay';
import PowerBar from '../components/powers/PowerBar';
import PowerCue from '../components/powers/PowerCue';
import TypingInput from '../components/arena/TypingInput';
import { useKeystrokeSession } from '../hooks/useKeystrokeSession';
import { getSocketClient } from '../realtime/socket';
import { useAppStore } from '../state/store';

export default function TypingArenaPage() {
  const session = useKeystrokeSession();
  const fx = useLocalEffects();
  const matchState = useAppStore((s) => s.match.matchState);
  const countdownDeadline = useAppStore((s) => s.match.countdownDeadline);
  const offset = useAppStore((s) => s.connection.clockOffsetMs);
  const members = useAppStore((s) => s.room.members);
  const players = useAppStore((s) => s.match.players);
  const myId = useAppStore((s) => s.session.playerId);

  function leave() {
    void getSocketClient()
      .leaveRoom()
      .catch(() => {});
  }

  const counting = matchState === 'COUNTDOWN';

  return (
    <main className="mx-auto flex min-h-screen min-w-app max-w-5xl flex-col gap-5 px-8 py-6">
      <ArenaHud onLeave={leave} />

      <PowerCue />

      {/* Flip rotates this container only; Fog/Armed marks are applied inside PassageDisplay. */}
      <EffectOverlay>
        {counting && <Countdown deadline={countdownDeadline} offsetMs={offset} />}

        <TypingInput disabled={!session.enabled} onKey={session.press}>
          <PassageDisplay
            passage={session.passage}
            buffer={session.displayed}
            fogBlurPx={fx.fogBlurPx}
            armedCharacter={fx.armedCharacter}
          />
        </TypingInput>
      </EffectOverlay>

      <section aria-label="Race progress">
        <ul className="space-y-2">
          {members.map((m) => (
            <OpponentProgressLane
              key={m.player_id}
              username={m.username}
              player={players[m.player_id]}
              isLocal={m.player_id === myId}
              connected={players[m.player_id]?.connected ?? m.connected}
            />
          ))}
        </ul>
      </section>

      <EffectsList />

      <div data-slot="power-bar" data-testid="power-bar-slot">
        <PowerBar />
      </div>
    </main>
  );
}
