/**
 * One cursed-item card (Req 44.20): art, name, owned charges, 1-4 shortcut and a
 * text status line. Disabled states are stated in words (never colour alone) and
 * the card is a real button, so it is reachable and operable from the keyboard.
 */
import type { Power } from '../../types/domain';
import { POWER_NAMES } from '../shop/powerInfo';
import PowerArt from './PowerArt';

export interface PowerCardProps {
  power: Power;
  slot: number;
  charges: number;
  /** Why the card cannot be used right now, or null when it is ready. */
  reason: string | null;
  /** Seconds of Power_Cooldown left (display only), 0 when none. */
  cooldownSec: number;
  onActivate: () => void;
}

export function statusText(charges: number, reason: string | null, cooldownSec: number): string {
  if (charges <= 0) return 'No charges';
  if (cooldownSec > 0) return `Recovering ${cooldownSec}s`;
  if (reason !== null) return 'Unavailable';
  return 'Ready';
}

export default function PowerCard({ power, slot, charges, reason, cooldownSec, onActivate }: PowerCardProps) {
  const disabled = reason !== null;
  const status = statusText(charges, reason, cooldownSec);
  return (
    <button
      type="button"
      data-testid={`power-${power}`}
      data-status={disabled ? 'disabled' : 'ready'}
      disabled={disabled}
      title={reason ?? `${POWER_NAMES[power]} (${slot})`}
      aria-keyshortcuts={`${slot}`}
      onMouseDown={(e) => e.preventDefault()}
      onClick={onActivate}
      className={`flex w-full flex-col items-center gap-0.5 rounded-md border px-2 py-1.5 text-center text-bone transition-colors duration-150 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-bone ${
        disabled
          ? 'cursor-not-allowed border-dashed border-maroon bg-surface-1'
          : 'border-maroon bg-surface-2 hover:border-bone'
      }`}
    >
      <PowerArt power={power} className="h-8 w-8 text-ash" />
      <span className="text-xs font-semibold leading-tight">{POWER_NAMES[power]}</span>
      <span className="flex items-center gap-2 text-xs">
        <span data-testid={`charges-${power}`} className="font-mono font-bold tabular-nums">
          ×{charges}
        </span>
        <kbd className="rounded border border-ash px-1 font-mono text-[11px] text-ash">{slot}</kbd>
      </span>
      <span data-testid={`status-${power}`} className="font-mono text-[11px] uppercase tracking-wider text-ash">
        {status}
      </span>
    </button>
  );
}
