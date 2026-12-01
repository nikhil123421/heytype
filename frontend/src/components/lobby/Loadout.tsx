import { POWERS, type Inventory } from '../../types/domain';
import { POWER_NAMES, PowerIcon } from '../shop/powerInfo';

export interface LoadoutProps {
  inventory: Inventory;
  onOpenArmory: () => void;
}

/** Read-only view of the owned Power_Charges, straight from the session (server values). */
export default function Loadout({ inventory, onOpenArmory }: LoadoutProps) {
  return (
    <section aria-label="Loadout" className="flex w-full max-w-md flex-col gap-2">
      <div className="flex items-center justify-between gap-2">
        <h2 className="font-mono text-xs uppercase tracking-widest text-ink-secondary">Loadout</h2>
        <button
          type="button"
          onClick={onOpenArmory}
          className="text-sm text-accent underline focus:outline-none focus-visible:ring-2 focus-visible:ring-accent"
        >
          Open ARMORY
        </button>
      </div>
      <ul className="grid grid-cols-2 gap-2">
        {POWERS.map((power) => (
          <li
            key={power}
            className="flex items-center justify-between gap-2 rounded border border-line bg-surface px-3 py-2"
          >
            <span className="flex min-w-0 items-center gap-2 text-sm text-ink">
              <PowerIcon power={power} className="h-5 w-5 shrink-0 text-accent" />
              <span className="truncate">{POWER_NAMES[power]}</span>
            </span>
            <span className="font-mono tabular-nums text-ink" data-testid={`loadout-${power}`}>
              {inventory[power] ?? 0}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}
