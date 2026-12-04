/**
 * Local WPM, Accuracy and correct characters (Req 44.15), shown next to the
 * Passage_Area and re-rendered every second.
 *
 * While racing, WPM uses Monkeytype's word-based Net WPM formula:
 * (chars in error-free words including spaces / 5) / (elapsedMs / 60000),
 * capped at Match_Duration (0 before 1 s). After Finish or DNF, or once the
 * Match is no longer racing, the server's average held WPM is shown.
 */
import { serverNowMs } from '../../realtime/clockSync';
import { useAppStore } from '../../state/store';
import { isPhantom, type TypedBuffer } from '../../types/domain';
import { DEFAULT_MATCH_DURATION_S } from './RaceTimer';
import { useNow } from './useNow';

export function monkeytypeCorrectChars(buffer: TypedBuffer, passage: string): number {
  const nBuf = buffer.length;
  const nPas = passage.length;
  if (nBuf === 0 || nPas === 0) return 0;
  let total = 0;
  let i = 0;
  while (i < nPas && i < nBuf) {
    if (passage[i] === ' ') {
      const e = buffer[i];
      if (!isPhantom(e) && e.c === ' ') total += 1;
      i += 1;
      continue;
    }
    const wStart = i;
    while (i < nPas && passage[i] !== ' ') i += 1;
    const wEnd = i;
    const hasSpace = wEnd < nPas && passage[wEnd] === ' ';
    const limit = Math.min(nBuf, wEnd + (hasSpace ? 1 : 0));
    let wordOk = true;
    for (let j = wStart; j < limit; j++) {
      const e = buffer[j];
      if (isPhantom(e) || e.c !== passage[j]) {
        wordOk = false;
        break;
      }
    }
    if (wordOk) total += limit - wStart;
    if (hasSpace) i = wEnd + 1;
  }
  return total;
}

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
  correctChars: number,
  _unusedErrors: number,
  startTimeServerMs: number | null,
  clientNowMs: number,
  offsetMs: number,
  durationSeconds: number = DEFAULT_MATCH_DURATION_S,
): number {
  if (startTimeServerMs === null) return 0;
  const elapsedMs = Math.min(serverNowMs(clientNowMs, offsetMs) - startTimeServerMs, durationSeconds * 1000);
  if (elapsedMs < 1000) return 0;
  return Math.round(((correctChars / 5) / (elapsedMs / 60000)) * 10) / 10;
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
  const members = useAppStore((s) => s.room.members);
  const players = useAppStore((s) => s.match.players);

  const frozen = me?.status === 'FINISHED' || me?.status === 'DNF' || !racing;
  const liveChars = buffer !== undefined && passage !== undefined && (buffer.length > 0 || prefix === 0)
    ? monkeytypeCorrectChars(buffer, passage)
    : prefix;
  const wpm = frozen
    ? (me?.wpm ?? 0)
    : liveWpm(liveChars, startTime, now, offset, duration);
  const chars = frozen ? (me?.correctChars ?? prefix) : prefix;
  const accuracy = me?.accuracy ?? 100;

  const opponents = members.filter((m) => m.player_id !== playerId);
  const maxOpp = opponents.reduce((best, m) => Math.max(best, players[m.player_id]?.correctChars ?? 0), 0);
  const gap = chars - maxOpp;
  const gapLabel = opponents.length === 0 ? null : gap > 0 ? `+${gap} ch lead` : gap < 0 ? `${gap} ch behind` : 'Tied';
  const gapTone = gap > 0 ? 'text-amber' : gap < 0 ? 'text-blood-text' : 'text-ash';

  return (
    <dl data-testid="local-stats" className="flex flex-wrap items-end gap-6 font-mono text-bone">
      <div>
        <dt className="text-[11px] uppercase tracking-widest text-ash">WPM</dt>
        <dd data-testid="local-wpm" className="text-2xl tabular-nums leading-tight">
          {wpm.toFixed(1)}
        </dd>
      </div>
      <div>
        <dt className="text-[11px] uppercase tracking-widest text-ash">Accuracy</dt>
        <dd data-testid="local-accuracy" className="text-2xl tabular-nums leading-tight">
          {accuracy.toFixed(1)}%
        </dd>
      </div>
      <div>
        <dt className="text-[11px] uppercase tracking-widest text-ash">Chars</dt>
        <dd data-testid="local-chars" className="text-2xl tabular-nums leading-tight">
          {chars}
        </dd>
      </div>
      {gapLabel && (
        <div>
          <dt className="text-[11px] uppercase tracking-widest text-ash">Duel</dt>
          <dd data-testid="local-gap" className={`text-sm tabular-nums leading-7 ${gapTone}`}>
            {gapLabel}
          </dd>
        </div>
      )}
    </dl>
  );
}
