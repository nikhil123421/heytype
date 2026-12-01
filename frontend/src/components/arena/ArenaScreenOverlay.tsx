/**
 * The arena overlay of the 3D (DEAD_AIR) presentation (task 24.1, Req 44.3, 44.4).
 *
 * The passage and the compact HUD (status, time left, own WPM and Accuracy) are DOM
 * elements laid exactly on the projected CRT glass (arena/screenRect). The glass is
 * covered by one opaque dark panel, so the contrast of the text does not depend on
 * the 3D glass below. Everything else (score lanes, effects, power bar, leave) sits
 * around the glass.
 *
 * Rules kept for the glass panel and every ancestor up to the overlay root: no CSS
 * filter, backdrop-filter, mix-blend-mode or opacity below 1 (transform is allowed;
 * Flip Curse rotates the passage area). The panel is registered as a VHS safe rect,
 * so the post-processing is off inside it. The grain overlay of the Classic_View is
 * not mounted in this presentation (see App).
 *
 * The CSS variables --arena-screen-x/y/w/h on the root carry the glass rectangle.
 */
import { useRef, type CSSProperties } from 'react';
import type { KeystrokeSession } from '../../hooks/useKeystrokeSession';
import { useAppStore } from '../../state/store';
import { computeScreenRect } from '../../scene/arena/screenRect';
import { ARENA_SCREEN_VARS, screenCssVars, screenTypography } from '../../scene/arena/screenRect';
import { useArenaScreenRect } from '../../scene/arena/useArenaScreenRect';
import { useVhsSafeRect } from '../../scene/post/useVhsSafeRect';
import { palette } from '../../theme/palette';
import EffectOverlay, { useLocalEffects } from '../powers/EffectOverlay';
import PowerBar from '../powers/PowerBar';
import PowerCue from '../powers/PowerCue';
import TypingInput from './TypingInput';
import Countdown from './Countdown';
import EffectsList from './EffectsList';
import LocalStats from './LocalStats';
import OpponentProgressLane, { leaderCharsOf } from './OpponentProgressLane';
import PassageDisplay from './PassageDisplay';
import RaceTimer, { resolveDeadlineMs } from './RaceTimer';
import { raceStatus } from './ArenaHud';

/** Safe-rect id of the glass panel. */
export const ARENA_SAFE_RECT_ID = 'arena-screen';

const V = ARENA_SCREEN_VARS;
const SIDE_GAP = 20;

export interface ArenaScreenOverlayProps {
  session: Pick<KeystrokeSession, 'displayed' | 'passage' | 'enabled' | 'press'>;
  onLeave: () => void;
}

export default function ArenaScreenOverlay({ session, onLeave }: ArenaScreenOverlayProps) {
  const rect = useArenaScreenRect();
  const type = screenTypography(rect.width);
  const screenRef = useRef<HTMLDivElement>(null);
  useVhsSafeRect(screenRef, ARENA_SAFE_RECT_ID);

  const fx = useLocalEffects();
  const matchState = useAppStore((s) => s.match.matchState);
  const startTime = useAppStore((s) => s.match.startTime);
  const deadlineTime = useAppStore((s) => s.match.deadlineTime);
  const durationSeconds = useAppStore((s) => s.match.durationSeconds);
  const countdownDeadline = useAppStore((s) => s.match.countdownDeadline);
  const offset = useAppStore((s) => s.connection.clockOffsetMs);
  const roomCode = useAppStore((s) => s.room.roomCode);
  const members = useAppStore((s) => s.room.members);
  const players = useAppStore((s) => s.match.players);
  const myId = useAppStore((s) => s.session.playerId);
  const myStatus = useAppStore((s) => (myId ? s.match.players[myId]?.status : undefined));
  const status = raceStatus(matchState, myStatus);
  const leader = leaderCharsOf(Object.values(players));

  const rootStyle = { ...screenCssVars(rect) } as CSSProperties;
  const glass: CSSProperties = {
    left: `var(${V.x})`,
    top: `var(${V.y})`,
    width: `var(${V.w})`,
    height: `var(${V.h})`,
    background: palette.shadow,
  };
  // Side columns: the space left and right of the glass, never over it.
  const leftW = Math.max(0, rect.left - 2 * SIDE_GAP);
  const rightLeft = rect.left + rect.width + SIDE_GAP;
  const rightW = Math.max(0, window.innerWidth - rightLeft - SIDE_GAP);
  const bottomTop = rect.top + rect.height + SIDE_GAP;

  return (
    <div
      data-testid="arena-overlay"
      data-presentation="scene"
      className="pointer-events-none fixed inset-0"
      style={rootStyle}
    >
      <h1 className="sr-only">Typing arena</h1>

      {/* The CRT glass: opaque panel, passage and compact HUD. */}
      <div
        ref={screenRef}
        data-testid="arena-screen"
        className="pointer-events-auto absolute flex flex-col overflow-hidden"
        style={glass}
      >
        <div
          data-testid="arena-screen-hud"
          className="flex items-end justify-between gap-4"
          style={{ padding: `${Math.round(type.padPx * 0.6)}px ${type.padPx}px 0`, fontSize: type.hudPx }}
        >
          <p
            data-testid="race-status"
            data-tone={status.tone}
            className={`flex items-center gap-2 font-medium uppercase tracking-[0.18em] ${
              status.tone === 'warn'
                ? 'text-warn'
                : status.tone === 'accent'
                  ? 'text-accent'
                  : status.tone === 'danger'
                    ? 'text-danger'
                    : 'text-ink-secondary'
            }`}
          >
            <span aria-hidden="true" className="h-2 w-2 rounded-full bg-current" />
            {status.label}
          </p>
          <LocalStats compact />
          <RaceTimer
            compact
            deadlineTime={resolveDeadlineMs(deadlineTime, startTime, durationSeconds)}
            offsetMs={offset}
          />
        </div>

        <div className="flex min-h-0 flex-1 items-center">
          <div className="w-full">
            {/* Flip rotates this area only; the HUD strip stays upright. */}
            <EffectOverlay>
              {matchState === 'COUNTDOWN' && <Countdown opaque deadline={countdownDeadline} offsetMs={offset} />}
              <TypingInput disabled={!session.enabled} onKey={session.press}>
                <PassageDisplay
                  variant="screen"
                  passage={session.passage}
                  buffer={session.displayed}
                  fogBlurPx={fx.fogBlurPx}
                  armedCharacter={fx.armedCharacter}
                  columns={type.columns}
                  fontPx={type.fontPx}
                  paddingPx={type.padPx}
                />
              </TypingInput>
            </EffectOverlay>
          </div>
        </div>
      </div>

      {/* Left: room, leave, effects and cues. */}
      <aside
        data-testid="arena-left"
        className="pointer-events-auto absolute flex flex-col gap-3"
        style={{ left: SIDE_GAP, top: rect.top, width: leftW }}
      >
        <div className="rounded-md border border-line bg-surface p-3">
          <p className="font-mono text-xs text-ink-secondary">Room {roomCode}</p>
          <button
            type="button"
            onClick={onLeave}
            className="t-fast mt-2 rounded border border-line px-3 py-1.5 text-sm text-ink-secondary hover:border-danger hover:text-danger"
          >
            Leave room
          </button>
        </div>
        <EffectsList />
        <PowerCue className="pointer-events-none flex flex-col gap-2" />
      </aside>

      {/* Right: score lanes. */}
      <aside
        data-testid="arena-right"
        aria-label="Race progress"
        className="pointer-events-auto absolute"
        style={{ left: rightLeft, top: rect.top, width: rightW }}
      >
        <ul className="space-y-2">
          {members.map((m) => (
            <OpponentProgressLane
              compact
              key={m.player_id}
              username={m.username}
              player={players[m.player_id]}
              isLocal={m.player_id === myId}
              connected={players[m.player_id]?.connected ?? m.connected}
              leaderChars={leader}
            />
          ))}
        </ul>
      </aside>

      {/* Below the glass: the power bar. */}
      <div
        data-slot="power-bar"
        data-testid="power-bar-slot"
        className="pointer-events-auto absolute"
        style={{ left: rect.left, width: rect.width, top: bottomTop }}
      >
        <PowerBar />
      </div>
    </div>
  );
}

export { computeScreenRect };
