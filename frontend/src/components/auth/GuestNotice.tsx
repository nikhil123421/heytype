import { guest as g } from '../../copy';

/** The standing warning that a guest keeps nothing. */
export default function GuestNotice({ className = '' }: { className?: string }) {
  return (
    <p data-testid="guest-notice" role="note" className={`max-w-xl text-sm text-amber ${className}`}>
      {g.notice}
    </p>
  );
}
