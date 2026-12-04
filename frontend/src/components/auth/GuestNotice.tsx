import { guest as g } from '../../copy';

/** Subtle session note inside guest sign-in. */
export default function GuestNotice({ className = '' }: { className?: string }) {
  return (
    <p data-testid="guest-notice" role="note" className={`flex items-center gap-1.5 text-xs text-ash ${className}`}>
      <span aria-hidden="true" className="inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full border border-ash/60 font-mono text-[10px] leading-none">
        i
      </span>
      <span>{g.notice}</span>
    </p>
  );
}
