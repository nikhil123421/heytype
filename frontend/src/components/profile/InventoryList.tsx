import { POWERS, type Inventory } from '../../types/domain';
import { POWER_NAMES, PowerIcon } from '../shop/powerInfo';

/** Owned Power_Charges per Power, exactly as the server reports them (Req 31.12). */
export default function InventoryList({ inventory }: { inventory: Inventory }) {
  return (
    <ul className="grid gap-3 sm:grid-cols-2" aria-label="Inventory">
      {POWERS.map((power) => (
        <li
          key={power}
          className="flex items-center justify-between gap-3 rounded border border-line bg-raised px-4 py-3"
        >
          <span className="flex items-center gap-3 text-bone">
            <PowerIcon power={power} className="h-7 w-7 text-accent" />
            <span>{POWER_NAMES[power]}</span>
          </span>
          <span className="font-mono tabular-nums text-bone" data-testid={`charges-${power}`}>
            {inventory[power] ?? 0}
          </span>
        </li>
      ))}
    </ul>
  );
}
