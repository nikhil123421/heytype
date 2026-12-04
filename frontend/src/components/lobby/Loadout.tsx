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

      {/* Equipped 4-slot deck */}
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
              className={`flex min-h-[4.75rem] flex-col justify-between rounded-md border p-3 transition-colors duration-150 ${
                power
                  ? 'cursor-pointer border-bone/75 bg-surface-2 hover:border-blood-text/80'
                  : 'border-dashed border-maroon/70 bg-surface-1/50'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <kbd className="rounded border border-ash/70 bg-ink px-1.5 py-0.5 font-mono text-[11px] font-bold text-bone">
                  {i + 1}
                </kbd>
                <span className="font-mono text-[10px] uppercase tracking-widest text-ash">
                  {power ? `×${inventory[power] ?? 0}` : 'Empty'}
                </span>
              </div>
              {power ? (
                <div className="mt-2 flex items-center gap-2.5">
                  <PowerArt power={power} className="h-8 w-8 shrink-0" />
                  <span className="truncate text-sm font-semibold text-bone">{POWER_NAMES[power]}</span>
                </div>
              ) : (
                <span className="mt-2 text-xs italic text-ash">{t.empty}</span>
              )}
            </li>
          );
        })}
      </ol>

      {/* Full inventory grid */}
      <ul className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4">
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
                className={`t-fast flex w-full items-center justify-between gap-2.5 rounded-md border px-3 py-2.5 text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-bone ${
                  selected
                    ? 'border-bone bg-surface-2 shadow-[inset_0_0_16px_rgba(232,225,217,0.06)]'
                    : blocked
                      ? 'border-dashed border-maroon/60 bg-ink/60 opacity-60'
                      : 'border-maroon bg-surface-1 hover:border-ash hover:bg-surface-2'
                } ${blocked || disabled ? 'cursor-not-allowed text-ash' : 'text-bone'}`}
              >
                <span className="flex min-w-0 items-center gap-2.5">
                  <PowerArt power={power} className="h-8 w-8 shrink-0" />
                  <span className="flex min-w-0 flex-col">
                    <span className="truncate text-sm font-medium">{POWER_NAMES[power]}</span>
                    <span
                      data-testid={`loadout-status-${power}`}
                      className={`font-mono text-[11px] uppercase tracking-wider ${
                        selected ? 'text-amber' : 'text-ash'
                      }`}
                    >
                      {status}
                    </span>
                  </span>
                </span>
                <span
                  data-testid={`loadout-${power}`}
                  className={`rounded border px-1.5 py-0.5 font-mono text-xs tabular-nums ${
                    selected
                      ? 'border-bone/50 bg-ink text-bone'
                      : 'border-maroon/70 bg-surface-2 text-ash'
                  }`}
                >
                  {count}
                </span>
              </button>
            </li>
          );
        })}
      </ul>

      {error && (
        <p role="alert" data-testid="loadout-error" className="text-sm text-danger">
          {error}
        </p>
      )}
    </section>
  );
}
