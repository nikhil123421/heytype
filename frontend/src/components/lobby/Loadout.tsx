import { useState } from 'react';
import { LOADOUT_MAX, POWERS, type Inventory, type Power, type SetLoadoutAck } from '../../types/domain';
import { getErrorCopy } from '../common/errorCopy';
import { POWER_NAMES, PowerIcon } from '../shop/powerInfo';

export interface LoadoutProps {
  inventory: Inventory;
  /** Loadout last confirmed by the server, in Alt+1..4 order. */
  loadout: readonly Power[];
  /** Sends `set_loadout`; the confirmed Loadout is stored by the caller (server value wins). */
  onSetLoadout: (powers: Power[]) => Promise<SetLoadoutAck>;
  onOpenArmory: () => void;
  /** True while the Lobby is locked (COUNTDOWN). */
  disabled?: boolean;
}

/**
 * Up-to-4 picker over the owned Powers (Req 45.6 to 45.8, 45.41). Selection order is
 * the Alt+1..4 order. Every change is sent at once; the server's ack replaces the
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
      setError('The connection faltered. Your loadout was not changed. Try again.');
    } finally {
      setBusy(false);
    }
  }

  function toggle(p: Power) {
    if (chosen.includes(p)) void commit(chosen.filter((x) => x !== p));
    else if (owned(p) && !full) void commit([...chosen, p]);
  }

  return (
    <section aria-label="Loadout" className="flex w-full max-w-md flex-col gap-2">
      <div className="flex items-center justify-between gap-2">
        <h2 className="font-serif text-lg italic text-bone">Loadout</h2>
        <button
          type="button"
          onClick={onOpenArmory}
          className="text-sm text-blood-text underline focus:outline-none focus-visible:ring-2 focus-visible:ring-bone"
        >
          Open ARMORY
        </button>
      </div>

      <p data-testid="loadout-count" className="text-sm text-ash">
        {chosen.length} of {LOADOUT_MAX} chosen. Alt+1 to Alt+{LOADOUT_MAX} fire them in this order.
      </p>
      <ol aria-label="Loadout order" data-testid="loadout-preview" className="grid gap-1">
        {Array.from({ length: LOADOUT_MAX }, (_, i) => (
          <li
            key={i}
            data-testid={`loadout-slot-${i + 1}`}
            className="flex items-center gap-2 border border-dashed border-maroon px-3 py-1 text-sm text-bone"
          >
            <kbd className="rounded border border-ash px-1 font-mono text-xs text-ash">Alt+{i + 1}</kbd>
            <span>{chosen[i] ? POWER_NAMES[chosen[i]] : 'Empty'}</span>
          </li>
        ))}
      </ol>

      <ul className="grid grid-cols-2 gap-2">
        {POWERS.map((power) => {
          const count = inventory[power] ?? 0;
          const slot = chosen.indexOf(power) + 1;
          const selected = slot > 0;
          const blocked = !selected && (count <= 0 || full);
          const status = selected
            ? `Slot ${slot}`
            : count <= 0
              ? 'Not owned'
              : full
                ? 'Loadout full'
                : 'Available';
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
                className={`flex w-full items-center justify-between gap-2 border px-3 py-2 text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-bone ${
                  selected ? 'border-bone bg-surface-2' : blocked ? 'border-dashed border-maroon bg-surface-1' : 'border-maroon bg-surface-2'
                } ${blocked || disabled ? 'cursor-not-allowed text-ash' : 'text-bone'}`}
              >
                <span className="flex min-w-0 items-center gap-2 text-sm">
                  <PowerIcon power={power} className="h-5 w-5 shrink-0 text-blood-text" />
                  <span className="flex min-w-0 flex-col">
                    <span className="truncate">{POWER_NAMES[power]}</span>
                    <span data-testid={`loadout-status-${power}`} className="font-mono text-xs uppercase tracking-wider text-ash">
                      {status}
                    </span>
                  </span>
                </span>
                <span className="font-mono tabular-nums" data-testid={`loadout-${power}`}>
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
