import { useState } from 'react';
import { LOADOUT_MAX, POWERS, type Inventory, type Power, type SetLoadoutAck } from '../../types/domain';
import { fmt, getErrorCopy, loadout as t } from '../../copy';
import PowerArt from '../powers/PowerArt';
import { POWER_NAMES } from '../shop/powerInfo';

export interface LoadoutProps {
  inventory: Inventory;
  /** Loadout last confirmed by the server, in 1..4 order. */
  loadout: readonly Power[];
  /** Sends `set_loadout`; the confirmed Loadout is stored by the caller (server value wins). */
  onSetLoadout: (powers: Power[]) => Promise<SetLoadoutAck>;
  onOpenArmory: () => void;
  /** True while the Lobby is locked (COUNTDOWN). */
  disabled?: boolean;
}

/**
 * Up-to-4 picker over the owned Powers (Req 45.6 to 45.8, 45.41). Selection order is
 * the 1..4 hotkey order. Every change is sent at once; the server's ack replaces the
 * local value, and a refusal leaves the previous Loadout in place with a themed error.
 */
export default function Loadout({ inventory, loadout, onSetLoadout, onOpenArmory, disabled = false }: LoadoutProps) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const owned = (p: Power) => (inventory[p] ?? 0) > 0;
  // A Power whose charges ran out cannot stay in the Loadout (Req 45.6).
  const chosen = loadout.filter(owned);
  const full = chosen.length >= LOADOUT_MAX;

  async function commit(next: Power[]) {
    if (busy || disabled) return;
    setBusy(true);
    setError(null);
    try {
      const ack = await onSetLoadout(next);
      if (!ack.ok) {
        const c = getErrorCopy(ack.error_code);
        setError(`${c.title} ${c.action}`);
      }
    } catch {
      setError(t.connection);
    } finally {
      setBusy(false);
    }
  }

  function toggle(p: Power) {
    if (chosen.includes(p)) void commit(chosen.filter((x) => x !== p));
    else if (owned(p) && !full) void commit([...chosen, p]);
  }

  return (
    <section aria-label={t.region} className="mx-auto flex w-full flex-col gap-5">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-maroon/70 pb-3">
        <div>
          <h2 className="font-serif text-2xl font-semibold tracking-tight text-bone">{t.heading}</h2>
          <p data-testid="loadout-count" className="mt-0.5 text-sm text-ash">
            {fmt(t.count, { n: chosen.length, max: LOADOUT_MAX })}
          </p>
        </div>
        <button
          type="button"
          onClick={onOpenArmory}
          className="t-fast rounded border border-maroon bg-surface-1 px-3 py-1.5 font-mono text-xs uppercase tracking-wider text-bone hover:border-bone focus:outline-none focus-visible:ring-2 focus-visible:ring-bone"
        >
          {t.openArmory}
        </button>
      </div>

      {/* Equipped 4-slot deck: distinct crimson-accented active bar */}
      <div className="rounded-lg border border-blood/60 bg-gradient-to-b from-maroon/25 to-surface-1 p-3.5">
        <p className="mb-2.5 font-mono text-[11px] uppercase tracking-widest text-amber">
          Equipped for match · Keys 1–4
        </p>
        <ol aria-label={t.order} data-testid="loadout-preview" className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          {Array.from({ length: LOADOUT_MAX }, (_, i) => {
            const power = chosen[i];
            return (
              <li
                key={i}
                data-testid={`loadout-slot-${i + 1}`}
                onClick={() => {
                  if (power && !disabled && !busy) toggle(power);
                }}
                className={`flex min-h-[5.5rem] flex-col justify-between rounded-md border p-3 transition-colors duration-150 ${
                  power
                    ? 'cursor-pointer border-bone/50 border-t-2 border-t-blood bg-ink/85 shadow-sm hover:border-blood-text'
                    : 'border-dashed border-maroon/70 bg-ink/40'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <kbd
                    className={`rounded px-1.5 py-0.5 font-mono text-[11px] font-bold ${
                      power ? 'bg-blood text-bone' : 'border border-ash/50 bg-surface-1 text-ash'
                    }`}
                  >
                    {i + 1}
                  </kbd>
                  <span className="font-mono text-[10px] uppercase tracking-widest text-ash">
                    {power ? `×${inventory[power] ?? 0}` : 'Empty'}
                  </span>
                </div>
                {power ? (
                  <div className="mt-2 flex items-center gap-2.5">
                    <PowerArt power={power} className="h-9 w-9 shrink-0" />
                    <span className="truncate text-sm font-semibold text-bone">{POWER_NAMES[power]}</span>
                  </div>
                ) : (
                  <span className="mt-2 text-xs italic text-ash">{t.empty}</span>
                )}
              </li>
            );
          })}
        </ol>
      </div>

      {/* Choosing menu */}
      <div className="flex flex-col gap-2.5">
        <p className="font-mono text-[11px] uppercase tracking-widest text-ash">
          Choose from inventory
        </p>
        <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4">
          {POWERS.map((power) => {
            const count = inventory[power] ?? 0;
            const slot = chosen.indexOf(power) + 1;
            const selected = slot > 0;
            const blocked = !selected && (count <= 0 || full);
            const status = selected
              ? fmt(t.slot, { n: slot })
              : count <= 0
                ? t.notOwned
                : full
                  ? t.full
                  : t.available;
            return (
              <li key={power}>
                <button
                  type="button"
                  role="checkbox"
                  aria-checked={selected}
                  aria-disabled={blocked || busy || disabled || undefined}
                  data-testid={`loadout-pick-${power}`}
                  data-selected={selected ? 'true' : undefined}
                  onClick={() => {
                    if (!blocked) toggle(power);
                  }}
                  className={`t-fast flex w-full items-center justify-between gap-2 rounded border px-2.5 py-2 text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-bone ${
                    selected
                      ? 'border-amber/60 bg-maroon/20'
                      : blocked
                        ? 'border-dashed border-maroon/40 bg-ink/40 opacity-55'
                        : 'border-maroon/60 bg-surface-1/60 hover:border-ash hover:bg-surface-2'
                  } ${blocked || disabled ? 'cursor-not-allowed text-ash' : 'text-bone'}`}
                >
                  <span className="flex min-w-0 items-center gap-2">
                    <PowerArt power={power} className="h-7 w-7 shrink-0" />
                    <span className="flex min-w-0 flex-col">
                      <span className="truncate text-xs font-medium">{POWER_NAMES[power]}</span>
                      <span
                        data-testid={`loadout-status-${power}`}
                        className={`font-mono text-[10px] uppercase tracking-wider ${
                          selected ? 'text-amber' : 'text-ash'
                        }`}
                      >
                        {status}
                      </span>
                    </span>
                  </span>
                  <span
                    data-testid={`loadout-${power}`}
                    className={`rounded px-1.5 py-0.5 font-mono text-[11px] tabular-nums ${
                      selected
                        ? 'bg-amber/20 text-amber'
                        : 'bg-surface-2 text-ash'
                    }`}
                  >
                    {count}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      </div>

      {error && (
        <p role="alert" data-testid="loadout-error" className="text-sm text-danger">
          {error}
        </p>
      )}
    </section>
  );
}
