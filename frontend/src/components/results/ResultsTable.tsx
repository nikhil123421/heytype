import type { MatchResultRow } from '../../types/domain';
import { formatChars, formatPercent, formatWpm } from './format';

/** Small marker shown when the hourly Reward_Cap truncated a player's rewards (Req 31.13). */
export function CappedMarker() {
  return (
    <abbr
      title="hourly reward cap reached"
      aria-label="hourly reward cap reached"
      data-testid="capped-marker"
      className="ml-2 cursor-help font-mono text-xs uppercase tracking-widest text-amber no-underline"
    >
      CAPPED
    </abbr>
  );
}

export interface ResultsTableProps {
  rows: MatchResultRow[];
  winnerId: string | null;
  usernames: Record<string, string>;
  /** Coins filled in by a refresh, keyed by player id; overrides null only. */
  coinOverrides?: Record<string, number>;
  ownPlayerId?: string | null;
}

/** Placement list: rank, player (DNF marker), net WPM, accuracy, correct chars, Coins granted (Req 43.16). */
export default function ResultsTable({
  rows,
  winnerId,
  usernames,
  coinOverrides = {},
  ownPlayerId = null,
}: ResultsTableProps) {
  const sorted = [...rows].sort((a, b) => a.rank - b.rank);
  const head = 'p-2 font-mono text-xs font-normal uppercase tracking-widest';
  return (
    <table
      className="w-full border-collapse text-left font-mono tabular-nums"
      aria-label="Match results"
    >
      <thead>
        <tr className="border-b border-maroon text-ash">
          <th scope="col" className={head}>Rank</th>
          <th scope="col" className={head}>Player</th>
          <th scope="col" className={head} title="Net WPM">WPM</th>
          <th scope="col" className={head}>Accuracy</th>
          <th scope="col" className={head}>Chars</th>
          <th scope="col" className={head}>Coins</th>
        </tr>
      </thead>
      <tbody>
        {sorted.map((r) => {
          const isWinner = winnerId !== null && r.player_id === winnerId;
          const isOwn = r.player_id === ownPlayerId;
          const dnf = r.result === 'DNF';
          const coins = r.coins_granted ?? coinOverrides[r.player_id] ?? null;
          const name = usernames[r.player_id] ?? 'Unknown soul';
          return (
            <tr
              key={r.player_id}
              data-testid={`result-row-${r.player_id}`}
              data-winner={isWinner ? 'true' : 'false'}
              data-own={isOwn ? 'true' : 'false'}
              className={[
                'border-b border-maroon text-bone',
                isOwn ? 'bg-surface-3' : '',
                isWinner ? 'border-l-4 border-l-blood font-semibold' : '',
              ].join(' ')}
            >
              <td className="p-2 font-mono">{r.rank}</td>
              <td className="p-2 font-sans">
                {name}
                {isWinner && <span className="sr-only"> (survivor)</span>}
                {dnf && (
                  <span
                    data-testid="dnf-marker"
                    title="Did not finish: left or lost connection"
                    className="ml-2 font-mono text-xs uppercase tracking-widest text-blood-text"
                  >
                    DNF
                  </span>
                )}
              </td>
              <td className="p-2 font-mono">{formatWpm(r.score ?? r.wpm)}</td>
              <td className="p-2 font-mono">{formatPercent(r.accuracy)}</td>
              <td className="p-2 font-mono">{formatChars(r.correct_chars)}</td>
              <td className="p-2 font-mono">
                {coins === null ? (
                  <span className="uppercase tracking-wide text-amber">counting coins…</span>
                ) : (
                  <>
                    {coins}
                    {r.coins_capped === true && <CappedMarker />}
                  </>
                )}
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}
