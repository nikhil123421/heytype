import type { MatchResultRow } from '../../types/domain';
import { results as t } from '../../copy';
import GuestTag from '../auth/GuestTag';
import { formatChars, formatPercent, formatWpm } from './format';

/** Small marker shown when the hourly Reward_Cap truncated a player's rewards (Req 31.13). */
export function CappedMarker() {
  return (
    <abbr
      title={t.cappedTitle}
      aria-label={t.cappedTitle}
      data-testid="capped-marker"
      className="ml-2 cursor-help font-mono text-xs uppercase tracking-widest text-amber no-underline"
    >
      {t.capped}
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
      aria-label={t.tableLabel}
    >
      <thead>
        <tr className="border-b border-maroon text-ash">
          <th scope="col" className={head}>{t.columns.rank}</th>
          <th scope="col" className={head}>{t.columns.player}</th>
          <th scope="col" className={head} title="Net WPM">{t.columns.wpm}</th>
          <th scope="col" className={head}>{t.columns.accuracy}</th>
          <th scope="col" className={head}>{t.columns.chars}</th>
          <th scope="col" className={head}>{t.columns.coins}</th>
        </tr>
      </thead>
      <tbody>
        {sorted.map((r) => {
          const isWinner = winnerId !== null && r.player_id === winnerId;
          const isOwn = r.player_id === ownPlayerId;
          const dnf = r.result === 'DNF';
          const coins = r.coins_granted ?? coinOverrides[r.player_id] ?? null;
          const name = usernames[r.player_id] ?? t.unknownTypist;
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
                {r.is_guest === true && <GuestTag />}
                {isWinner && <span className="sr-only">{t.winnerSr}</span>}
                {dnf && (
                  <span
                    data-testid="dnf-marker"
                    title={t.dnfTitle}
                    className="ml-2 font-mono text-xs uppercase tracking-widest text-blood-text"
                  >
                    {t.dnf}
                  </span>
                )}
              </td>
              <td className="p-2 font-mono">{formatWpm(r.score ?? r.wpm)}</td>
              <td className="p-2 font-mono">{formatPercent(r.accuracy)}</td>
              <td className="p-2 font-mono">{formatChars(r.correct_chars)}</td>
              <td className="p-2 font-mono">
                {coins === null ? (
                  <span className="uppercase tracking-wide text-amber">{t.countingCoins}</span>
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
