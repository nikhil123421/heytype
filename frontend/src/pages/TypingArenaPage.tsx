/**
 * Typing arena (task 15.3, timed HUD in 25.1). Thin: the keystroke orchestration
 * lives in useKeystrokeSession; this page only lays out server-driven state.
 *
 * Layout (Req 44.14, 44.15, 44.20), top to bottom, one calm column:
 *  - thin red trail lanes (left) and the large timer (right);
 *  - the windowed Passage_Area, wrapped by EffectOverlay;
 *  - local WPM, Accuracy and correct characters right under the Passage_Area,
 *    inside its width;
 *  - active effects and the power cards.
 * While RACING the shell hides all chrome. Nothing is layered over the
 * Passage_Area: the grain and vignette are not rendered in the arena shell and
 * the countdown, cue and focus-hint slots are in-flow rows above it.
 */
import ArenaHud from '../components/arena/ArenaHud';
import Countdown from '../components/arena/Countdown';
import EffectsList from '../components/arena/EffectsList';
import LocalStats from '../components/arena/LocalStats';
import OpponentProgressLane, { leaderCharsOf } from '../components/arena/OpponentProgressLane';
import PassageDisplay from '../components/arena/PassageDisplay';
import EffectOverlay, { useLocalEffects } from '../components/powers/EffectOverlay';
import EffectStateCue from '../components/powers/EffectStateCue';
import JumpscareOverlay from '../components/powers/JumpscareOverlay';
import PowerBar from '../components/powers/PowerBar';
import PowerCue from '../components/powers/PowerCue';
import IncomingPowerCue from '../components/powers/IncomingPowerCue';
import TypingInput, { refocusTypingInput } from '../components/arena/TypingInput';
import { RIBBON_GAP_CLASS, RibbonStrip } from '../components/kit';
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
  const racing = matchState === 'RACING';

  // Lanes are scaled to the highest correct_chars of the Match (Req 43.27).
  const leaderChars = leaderCharsOf(members.map((m) => players[m.player_id]));
  const charsOf = (id: string) => players[id]?.correctChars ?? 0;
  const strictLeaderId =
    leaderChars > 0 ? (members.filter((m) => charsOf(m.player_id) === leaderChars).length === 1 ? members.find((m) => charsOf(m.player_id) === leaderChars)?.player_id : undefined) : undefined;

  return (
    <main
      onMouseDown={(e) => {
        if (!racing) return;
        if (e.target instanceof Element && e.target.closest('button[data-testid="exit-match"]')) return;
        e.preventDefault();
        refocusTypingInput();
      }}
      className={`mx-auto flex ${racing ? 'h-dvh shadow-[inset_0_0_90px_rgba(179,18,31,0.14)]' : 'h-[calc(100dvh-49px)]'} min-w-app max-w-5xl flex-col justify-between gap-2 overflow-hidden px-6 py-2.5`}
    >
      <div className={racing ? 'grid grid-cols-[1fr_auto] items-start gap-4' : 'flex flex-col gap-2'}>
        <ArenaHud onLeave={leave} />
        <section aria-label="Race progress" className={racing ? 'col-start-1 row-start-1' : undefined}>
          <ul className="space-y-1">
            {members.map((m) => (
              <OpponentProgressLane
                key={m.player_id}
                username={m.username}
                player={players[m.player_id]}
                isLocal={m.player_id === myId}
                connected={players[m.player_id]?.connected ?? m.connected}
                leaderChars={leaderChars}
                isLeader={m.player_id === strictLeaderId}
                isBot={m.is_bot === true || players[m.player_id]?.is_bot === true}
                isGuest={m.is_guest === true}
              />
            ))}
          </ul>
        </section>
      </div>

      {/* One fixed-height row above the Passage_Area: the countdown, then power cues. */}
      {counting ? <Countdown deadline={countdownDeadline} offsetMs={offset} /> : <PowerCue />}

      {/*
        Armed marks are applied inside PassageDisplay. Effects may alter only the Passage_Area:
        Shadow Flicker (mask inside EffectOverlay), Mirror Curse (scaleX(-1) on the passage box)
        and Sudden Shift (session.passage already holds the uppercase expected characters).
      */}
      {/* Ribbon_Strip frame (Req 46.6): in-flow siblings of the passage, 16 px apart, never overlapping it. */}
      <div data-testid="passage-frame" className={`flex flex-col ${RIBBON_GAP_CLASS}`}>
        <RibbonStrip side="above" />
        <EffectOverlay>
          <IncomingPowerCue />
          <TypingInput disabled={!session.enabled} onKey={session.press}>
            <PassageDisplay
              passage={session.passage}
              buffer={session.displayed}
              mirrored={fx.mirror}
              inverted={fx.invert}
              armedCharacter={fx.armedCharacter}
            />
          </TypingInput>
        </EffectOverlay>
        <RibbonStrip side="below" />
      </div>

      {/* Upright, in-flow row under the Passage_Area: effect state cue and the "press again" marker. */}
      <EffectStateCue />

      <div className="mx-auto flex w-full max-w-5xl flex-wrap items-end justify-between gap-4 px-1">
        <LocalStats buffer={session.displayed} passage={session.passage} />
        <EffectsList />
      </div>

      <div data-slot="power-bar" data-testid="power-bar-slot" className="overflow-x-auto">
        <PowerBar />
      </div>
      <JumpscareOverlay />
    </main>
  );
}
