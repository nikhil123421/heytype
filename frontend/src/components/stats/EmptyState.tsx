/** Themed empty state when no matches are recorded (Req 30.4). */
export default function EmptyState() {
  return (
    <div role="status" className="w-full border border-dashed border-line p-8 text-center">
      <p className="font-mono text-xl tracking-widest text-warn">DEAD AIR</p>
      <p className="mt-2 text-ink-secondary">No transmissions archived yet. Race to record your first broadcast.</p>
    </div>
  );
}
