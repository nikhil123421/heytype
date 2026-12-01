/** Static fixed vignette. No animation. Never place over the Passage_Area (Req 44.7). */
export default function Vignette({ className = '' }: { className?: string }) {
  return (
    <div
      aria-hidden="true"
      data-testid="vignette"
      className={`pointer-events-none fixed inset-0 z-10 ${className}`}
      style={{ background: 'radial-gradient(ellipse at center, transparent 45%, rgba(11,9,9,0.85) 100%)' }}
    />
  );
}
