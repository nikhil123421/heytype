import { useState } from 'react';
import { startGoogleSignIn, googleEnabled } from '../../auth/supabase';
import { landing as t } from '../../copy';
import BrushButton from '../kit/BrushButton';

/** "Continue with Google". Renders nothing when Supabase is not configured. */
export default function GoogleButton({
  variant = 'primary',
  label = t.googleCta,
  className = '',
}: {
  variant?: 'primary' | 'ghost';
  label?: string;
  className?: string;
}) {
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  if (!googleEnabled) return null;
  async function go() {
    setBusy(true);
    setFailed(false);
    try {
      await startGoogleSignIn();
    } catch {
      setFailed(true);
      setBusy(false);
    }
  }
  return (
    <span className="inline-flex flex-col items-start gap-2">
      <BrushButton variant={variant} onClick={() => void go()} disabled={busy} className={className}>
        {busy ? t.googleStarting : label}
      </BrushButton>
      {failed && (
        <span role="alert" className="text-sm text-blood-text">
          {t.googleFailed}
        </span>
      )}
    </span>
  );
}
