/**
 * Local WPM and Accuracy (Req 12.2), re-rendered every second.
 *
 * While racing, WPM is the authoritative Correct_Prefix length over the
 * server-clock elapsed time (same formula as the server, 0 before 1 s), so it
 * keeps moving between server updates. After the Finish, the frozen server
 * value is shown. Accuracy is always the server value.
 */
import { serverNowMs } from '../../realtime/clockSync';
import { useAppStore } from '../../state/store';
import { useNow } from './useNow';

export function liveWpm(correctPrefixLen: number, startTimeServerMs: number | null, clientNowMs: number, offsetMs: number): number {
  if (startTimeServerMs === null) return 0;
  const elapsedMs = serverNowMs(clientNowMs, offsetMs) - startTimeServerMs;
  if (elapsedMs < 1000) return 0;
  return Math.round((correctPrefixLen / 5 / (elapsedMs / 60000)) * 10) / 10;
}

export default function LocalStats() {
  const now = useNow(1000);
  const playerId = useAppStore((s) => s.session.playerId);
  const me = useAppStore((s) => (playerId ? s.match.players[playerId] : undefined));
  const startTime = useAppStore((s) => s.match.startTime);
  const prefix = useAppStore((s) => s.match.correctPrefixLen);
  const offset = useAppStore((s) => s.connection.clockOffsetMs);
  const racing = useAppStore((s) => s.match.matchState === 'RACING');

  const frozen = me?.status === 'FINISHED' || me?.status === 'DNF' || !racing;
  const wpm = frozen ? (me?.wpm ?? 0) : liveWpm(prefix, startTime, now, offset);
  const accuracy = me?.accuracy ?? 100;

  return (
    <dl className="flex items-end gap-8 text-ink">
      <div>
        <dt className="text-xs uppercase tracking-widest text-ink-secondary">WPM</dt>
        <dd data-testid="local-wpm" className="font-mono text-3xl tabular-nums">
          {wpm.toFixed(1)}
        </dd>
      </div>
      <div>
        <dt className="text-xs uppercase tracking-widest text-ink-secondary">Accuracy</dt>
        <dd data-testid="local-accuracy" className="font-mono text-3xl tabular-nums">
          {accuracy.toFixed(1)}%
        </dd>
      </div>
    </dl>
  );
}
