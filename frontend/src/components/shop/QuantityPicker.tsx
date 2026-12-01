export const MIN_QUANTITY = 1;
export const MAX_QUANTITY = 10;

export function clampQuantity(n: number): number {
  if (!Number.isFinite(n)) return MIN_QUANTITY;
  return Math.min(MAX_QUANTITY, Math.max(MIN_QUANTITY, Math.trunc(n)));
}

/** Quantity 1-10 (Req 28.5). */
export default function QuantityPicker({
  value,
  onChange,
  label,
  disabled = false,
}: {
  value: number;
  onChange: (n: number) => void;
  label: string;
  disabled?: boolean;
}) {
  const btn =
    'h-8 w-8 rounded-sm border border-line bg-surface font-mono text-bone hover:bg-raised focus-visible:bg-raised disabled:opacity-40';
  return (
    <div className="flex items-center gap-2" role="group" aria-label={`${label} quantity`}>
      <button
        type="button"
        className={btn}
        aria-label={`Decrease ${label} quantity`}
        disabled={disabled || value <= MIN_QUANTITY}
        onClick={() => onChange(clampQuantity(value - 1))}
      >
        -
      </button>
      <input
        type="number"
        min={MIN_QUANTITY}
        max={MAX_QUANTITY}
        step={1}
        value={value}
        disabled={disabled}
        aria-label={`${label} quantity value`}
        className="w-14 rounded-sm border border-line bg-bg px-2 py-1 text-center font-mono tabular-nums text-bone disabled:opacity-40"
        onChange={(e) => onChange(clampQuantity(Number(e.target.value)))}
      />
      <button
        type="button"
        className={btn}
        aria-label={`Increase ${label} quantity`}
        disabled={disabled || value >= MAX_QUANTITY}
        onClick={() => onChange(clampQuantity(value + 1))}
      >
        +
      </button>
    </div>
  );
}
