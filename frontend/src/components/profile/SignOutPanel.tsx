import { useState } from 'react';

/** Sign-out with an explicit confirmation: the guest identity cannot be recovered (Req 31.12). */
export default function SignOutPanel({ onConfirm }: { onConfirm: () => void }) {
  const [confirming, setConfirming] = useState(false);

  if (!confirming) {
    return (
      <button
        type="button"
        className="self-start rounded border border-line px-4 py-2 text-ink-secondary hover:text-ink focus-visible:text-ink"
        onClick={() => setConfirming(true)}
      >
        Sign out
      </button>
    );
  }
  return (
    <div
      role="alertdialog"
      aria-labelledby="signout-title"
      aria-describedby="signout-warning"
      className="flex flex-col gap-3 rounded border border-danger bg-surface p-4"
    >
      <h2 id="signout-title" className="text-lg font-semibold text-danger">
        Abandon this identity?
      </h2>
      <p id="signout-warning" className="text-ink">
        Signing out forgets your guest identity on this browser. Your username, coins and powers
        cannot be recovered afterward.
      </p>
      <div className="flex gap-3">
        <button
          type="button"
          className="rounded border border-danger px-4 py-2 text-danger hover:text-ink focus-visible:text-ink"
          onClick={onConfirm}
        >
          Sign out and forget me
        </button>
        <button
          type="button"
          className="rounded border border-line px-4 py-2 text-ink-secondary hover:text-ink focus-visible:text-ink"
          onClick={() => setConfirming(false)}
        >
          Stay
        </button>
      </div>
    </div>
  );
}
