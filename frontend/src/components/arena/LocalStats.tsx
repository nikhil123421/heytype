/**
 * Local WPM, Accuracy and correct characters (Req 44.15), shown next to the
 * Passage_Area and re-rendered every second.
 *
 * While racing, WPM is the Correct_Prefix length over the server-clock elapsed
 * time, capped at the Match_Duration (same formula as the server, 0 before
 * 1 s), so it keeps moving between server updates. After the Finish or DNF, or
 * once the Match is no longer racing, the server values are shown. Accuracy is
 * always the server value. All numbers are IBM Plex Mono with tabular numerals.
 */
import { serverNowMs } from '../../realtime/clockSync';
import { useAppStore } from '../../state/store';
import { DEFAULT_MATCH_DURATION_S } from './RaceTimer';
import { useNow } from './useNow';

export function liveWpm(
  correctPrefixLen: number,
  startTimeServerMs: number | null,
  clientNowMs: number,
  offsetMs: number,
  durationSeconds: number = DEFAULT_MATCH_DURATION_S,
): number {
  if (startTimeServerMs === null) return 0;
  const elapsedMs = Math.min(serverNowMs(clientNowMs, offsetMs) - startTimeServerMs, durationSeconds * 1000);
  if (elapsedMs < 1000) return 0;
  return Math.round((correctPrefixLen / 5 / (elapsedMs / 60000)) * 10) / 10;
}

export default function LocalStats() {
  const now = useNow(1000);
  const playerId = useAppStore((s) => s.session.playerId);
  const me = useAppStore((s) => (playerId ? s.match.players[playerId] : undefined));
  const startTime = useAppStore((s) => s.match.startTime);
  const duration = useAppStore((s) => s.match.durationSeconds) ?? DEFAULT_MATCH_DURATION_S;
  const prefix = useAppStore((s) => s.match.correctPrefixLen);
  const offset = useAppStore((s) => s.connection.clockOffsetMs);
  const racing = useAppStore((s) => s.match.matchState === 'RACING');

  const frozen = me?.status === 'FINISHED' || me?.status === 'DNF' || !racing;
  const wpm = frozen ? (me?.wpm ?? 0) : liveWpm(prefix, startTime, now, offset, duration);
  const chars = frozen ? (me?.correctChars ?? prefix) : prefix;
  const accuracy = me?.accuracy ?? 100;

  return (
    <dl data-testid="local-stats" className="flex items-end gap-8 font-mono text-bone">
      <div>
        <dt className="text-xs uppercase tracking-widest text-ash">WPM</dt>
        <dd data-testid="local-wpm" className="text-3xl tabular-nums">
          {wpm.toFixed(1)}
        </dd>
      </div>
      <div>
        <dt className="text-xs uppercase tracking-widest text-ash">Accuracy</dt>
        <dd data-testid="local-accuracy" className="text-3xl tabular-nums">
          {accuracy.toFixed(1)}%
        </dd>
      </div>
      <div>
        <dt className="text-xs uppercase tracking-widest text-ash">Chars</dt>
        <dd data-testid="local-chars" className="text-3xl tabular-nums">
          {chars}
        </dd>
      </div>
    </dl>
  );
}
