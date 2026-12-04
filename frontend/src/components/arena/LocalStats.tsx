/**
 * Local WPM, Accuracy and correct characters (Req 44.15), shown next to the
 * Passage_Area and re-rendered every second.
 *
 * While racing, WPM uses the standard Net WPM formula:
 * max(0, ((typedChars / 5) - uncorrectedErrors) / (elapsedMs / 60000)),
 * capped at Match_Duration (0 before 1 s), so it keeps moving between server
 * updates. After Finish or DNF, or once the Match is no longer racing, the
 * server values are shown. Accuracy is always the server value.
 */
import { serverNowMs } from '../../realtime/clockSync';
import { useAppStore } from '../../state/store';
import { isPhantom, type TypedBuffer } from '../../types/domain';
import { DEFAULT_MATCH_DURATION_S } from './RaceTimer';
import { useNow } from './useNow';

export function countBufferStats(
  buffer: TypedBuffer,
  passage: string,
): { typedChars: number; uncorrectedErrors: number } {
  let errors = 0;
  for (let i = 0; i < buffer.length; i++) {
    const entry = buffer[i];
    if (i >= passage.length || isPhantom(entry) || entry.c !== passage[i]) {
      errors += 1;
    }
  }
  return { typedChars: buffer.length, uncorrectedErrors: errors };
}

export function liveNetWpm(
  typedChars: number,
  uncorrectedErrors: number,
  startTimeServerMs: number | null,
  clientNowMs: number,
  offsetMs: number,
  durationSeconds: number = DEFAULT_MATCH_DURATION_S,
): number {
  if (startTimeServerMs === null) return 0;
  const elapsedMs = Math.min(serverNowMs(clientNowMs, offsetMs) - startTimeServerMs, durationSeconds * 1000);
  if (elapsedMs < 1000) return 0;
  const net = Math.max(0, (typedChars / 5 - uncorrectedErrors) / (elapsedMs / 60000));
  return Math.round(net * 10) / 10;
}

export function liveWpm(
  correctPrefixLen: number,
  startTimeServerMs: number | null,
  clientNowMs: number,
  offsetMs: number,
  durationSeconds: number = DEFAULT_MATCH_DURATION_S,
): number {
  return liveNetWpm(correctPrefixLen, 0, startTimeServerMs, clientNowMs, offsetMs, durationSeconds);
}

export default function LocalStats({ buffer, passage }: { buffer?: TypedBuffer; passage?: string } = {}) {
  const now = useNow(1000);
  const playerId = useAppStore((s) => s.session.playerId);
  const me = useAppStore((s) => (playerId ? s.match.players[playerId] : undefined));
  const startTime = useAppStore((s) => s.match.startTime);
  const duration = useAppStore((s) => s.match.durationSeconds) ?? DEFAULT_MATCH_DURATION_S;
  const prefix = useAppStore((s) => s.match.correctPrefixLen);
  const offset = useAppStore((s) => s.connection.clockOffsetMs);
  const racing = useAppStore((s) => s.match.matchState === 'RACING');

  const frozen = me?.status === 'FINISHED' || me?.status === 'DNF' || !racing;
  const stats = buffer !== undefined && passage !== undefined && (buffer.length > 0 || prefix === 0)
    ? countBufferStats(buffer, passage)
    : { typedChars: prefix, uncorrectedErrors: 0 };
  const wpm = frozen
    ? (me?.wpm ?? 0)
    : liveNetWpm(stats.typedChars, stats.uncorrectedErrors, startTime, now, offset, duration);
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
