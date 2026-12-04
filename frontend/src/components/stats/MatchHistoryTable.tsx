import { ai, archive as t } from '../../copy';
import type { MatchHistoryEntry } from '../../types/domain';

const fmtDate = (iso: string): string => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleString();
};
const fmtNum = (n: number | null): string => (n === null || n === undefined ? '—' : n.toFixed(1));

// Below md each row becomes a stacked block and each cell shows its column label
// from data-label, so nothing overflows horizontally.
const cell =
  'max-md:flex max-md:justify-between max-md:gap-4 max-md:py-0.5 max-md:before:font-sans max-md:before:text-xs ' +
  'max-md:before:uppercase max-md:before:tracking-wider max-md:before:text-ash ' +
  'max-md:before:content-[attr(data-label)] md:px-3 md:py-3';

/** The most recent matches as file entries in a case-file drawer (Req 30.2, 44.23). */
export default function MatchHistoryTable({ matches }: { matches: MatchHistoryEntry[] }) {
  return (
    <section className="w-full" aria-labelledby="tx-log-label">
      <h2 id="tx-log-label" className="mb-3 font-sans text-xs uppercase tracking-widest text-ash">
        {t.historyHeading}
      </h2>
      <table
        className="w-full border-separate border-spacing-y-2 text-left font-mono text-sm tabular-nums"
        aria-label={t.historyLabel}
      >
        <thead className="max-md:sr-only">
          <tr className="font-sans text-xs uppercase tracking-wider text-ash">
            {t.columns.map((h) => (
              <th key={h} scope="col" className="px-3 py-1 font-normal">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="max-md:block">
          {matches.map((m) => {
            const dnf = m.result === 'DNF';
            return (
              <tr
                key={m.match_id}
                data-testid="case-file"
                className="bg-surface-2 text-bone max-md:block max-md:border-l-4 max-md:border-maroon max-md:px-3 max-md:py-2"
              >
                <td data-label="Date" className={`${cell} md:border-l-4 md:border-maroon`}>{fmtDate(m.date)}
                  {m.mode === 'AI' && (
                    <span data-testid="ai-row-label" className="ml-2 font-sans text-xs uppercase tracking-wider text-ash">
                      {ai.modeLabel.replace('{level}', m.ai_difficulty ? ai.levels[m.ai_difficulty] : ai.tag)}
                    </span>
                  )}
                </td>
                <td data-label="Placement" className={cell}>{m.placement}</td>
                <td data-label="Net WPM" className={cell}>{fmtNum(m.wpm)}</td>
                <td data-label="Accuracy" className={cell}>{m.accuracy === null ? '—' : `${fmtNum(m.accuracy)}%`}</td>
                <td data-label="Players" className={cell}>{m.player_count}</td>
                <td data-label="Coins" className={cell}>{m.coins_granted}</td>
                <td data-label="Result" className={`${cell} ${dnf ? 'text-blood-text' : 'text-bone'}`}>
                  <span
                    className={`font-sans text-xs font-bold uppercase tracking-widest ${
                      dnf ? 'border border-blood-text px-2 py-0.5' : ''
                    }`}
                  >
                    {dnf ? t.dnf : t.finished}
                  </span>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </section>
  );
}
