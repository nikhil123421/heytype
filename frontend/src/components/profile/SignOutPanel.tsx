import { useState } from 'react';
import { guest as g, profile as t } from '../../copy';
import { BrushButton } from '../kit';

/** Sign-out with an explicit confirmation: the guest identity cannot be recovered (Req 31.12, 44.23). */
export default function SignOutPanel({ onConfirm, kind = 'legacy' }: { onConfirm: () => void; kind?: 'guest' | 'google' | 'legacy' }) {
  const [confirming, setConfirming] = useState(false);

  if (!confirming) {
    return (
      <BrushButton variant="ghost" className="self-start" onClick={() => setConfirming(true)}>
        {kind === 'guest' ? g.leave : t.signOut}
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
        {kind === 'guest' ? g.leaveTitle : t.signOutTitle}
      </h2>
      <p id="signout-warning" className="font-sans text-bone">
        {kind === 'guest' ? g.leaveWarning : kind === 'google' ? t.googleSignOutWarning : t.signOutWarning}
      </p>
      <div className="flex flex-wrap gap-3">
        <BrushButton onClick={onConfirm}>
          {kind === 'guest' ? g.leaveConfirm : kind === 'google' ? t.googleSignOutConfirm : t.signOutConfirm}
        </BrushButton>
        <BrushButton variant="ghost" autoFocus onClick={() => setConfirming(false)}>
          {t.stay}
        </BrushButton>
      </div>
    </div>
  );
}
