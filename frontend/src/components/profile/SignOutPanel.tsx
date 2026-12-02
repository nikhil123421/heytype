import { useState } from 'react';
import { BrushButton } from '../kit';

/** Sign-out with an explicit confirmation: the guest identity cannot be recovered (Req 31.12, 44.23). */
export default function SignOutPanel({ onConfirm }: { onConfirm: () => void }) {
  const [confirming, setConfirming] = useState(false);

  if (!confirming) {
    return (
      <BrushButton variant="ghost" className="self-start" onClick={() => setConfirming(true)}>
        Sign out
      </BrushButton>
    );
  }
  return (
    <div
      role="alertdialog"
      aria-labelledby="signout-title"
      aria-describedby="signout-warning"
      className="flex flex-col gap-3 border-2 border-blood-text bg-surface-2 p-5"
    >
      <h2 id="signout-title" className="font-serif text-2xl font-semibold text-blood-text">
        Abandon this identity?
      </h2>
      <p id="signout-warning" className="font-sans text-bone">
        Signing out forgets your guest identity on this browser. Your username, coins and powers
        cannot be recovered afterward.
      </p>
      <div className="flex flex-wrap gap-3">
        <BrushButton onClick={onConfirm}>Sign out and forget me</BrushButton>
        <BrushButton variant="ghost" autoFocus onClick={() => setConfirming(false)}>
          Stay
        </BrushButton>
      </div>
    </div>
  );
}
