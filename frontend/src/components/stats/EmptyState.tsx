import { IllustrationCard, TornPanel } from '../kit';

/** Themed empty state when no matches are recorded (Req 30.4, 44.23). */
export default function EmptyState() {
  return (
    <TornPanel
      role="status"
      data-testid="archive-empty"
      className="mb-3 flex w-full flex-col items-center gap-6 p-8 text-center sm:flex-row sm:text-left"
    >
      <IllustrationCard illustration="room" tilt={-2} className="w-56 shrink-0" />
      <div>
        <p className="font-display text-4xl tracking-wide text-bone">DEAD AIR</p>
        <p className="mt-2 font-serif text-lg text-ash">
          No transmissions archived yet. Race to record your first broadcast.
        </p>
      </div>
    </TornPanel>
  );
}
