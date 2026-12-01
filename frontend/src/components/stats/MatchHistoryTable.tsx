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
  'max-md:before:uppercase max-md:before:tracking-wider max-md:before:text-ink-secondary ' +
  'max-md:before:content-[attr(data-label)] md:px-3 md:py-2';

/** The most recent matches as a compact transmission log (Req 30.2). */
export default function MatchHistoryTable({ matches }: { matches: MatchHistoryEntry[] }) {
  return (
    <section className="w-full" aria-labelledby="tx-log-label">
      <h2 id="tx-log-label" className="mb-3 font-mono text-xs tracking-widest text-ink-secondary">
        TRANSMISSION LOG
      </h2>
      <table className="w-full border-collapse text-left font-mono text-sm tabular-nums" aria-label="Match history">
        <thead className="max-md:sr-only">
          <tr className="border-b border-line font-sans text-xs uppercase tracking-wider text-ink-secondary">
            {['Date', 'Placement', 'Net WPM', 'Accuracy', 'Players', 'Coins', 'Result'].map((h) => (
              <th key={h} scope="col" className="px-3 py-2 font-normal">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="max-md:block">
          {matches.map((m) => {
            const dnf = m.result === 'DNF';
            return (
              <tr key={m.match_id} className="border-b border-line max-md:block max-md:py-2">
                <td data-label="Date" className={cell}>{fmtDate(m.date)}</td>
                <td data-label="Placement" className={cell}>{m.placement}</td>
                <td data-label="Net WPM" className={cell}>{fmtNum(m.wpm)}</td>
                <td data-label="Accuracy" className={cell}>{m.accuracy === null ? '—' : `${fmtNum(m.accuracy)}%`}</td>
                <td data-label="Players" className={cell}>{m.player_count}</td>
                <td data-label="Coins" className={cell}>{m.coins_granted}</td>
                <td data-label="Result" className={`${cell} ${dnf ? 'text-danger' : 'text-accent'}`}>
                  {dnf ? 'DNF' : 'FINISHED'}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </section>
  );
}
