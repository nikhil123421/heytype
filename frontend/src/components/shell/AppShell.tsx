/**
 * App shell (design: Frontend Art Direction, App Shell; Req 31.11).
 *
 * Variants:
 *  - guest:  no session. Brand only, then the landing or username entry.
 *  - player: brand, primary navigation, signal status and Coin balance.
 *  - arena:  Room in COUNTDOWN or RACING. Minimal header (brand and signal
 *            status), no navigation and no balance, the content owns the
 *            viewport and sits above the texture overlay so typing is
 *            undisturbed. The 1024 px desktop minimum applies only here.
 *
 * Navigation choice: ARMORY, ARCHIVE and PROFILE are hidden (not just disabled)
 * during COUNTDOWN and RACING, because the whole nav is removed. In LOBBY and
 * FINISHED they stay available (Req 5.5 allows shop use in the lobby).
 */
import type { ReactNode } from 'react';
import { useAppStore } from '../../state/store';
import BalanceBadge from './BalanceBadge';
import Logo from './Logo';
import NavBar from './NavBar';

export type ShellVariant = 'guest' | 'player' | 'arena';

export interface AppShellProps {
  variant: ShellVariant;
  children: ReactNode;
}

type Tone = 'ok' | 'warn' | 'danger';

export function signalLabel(
  status: 'connected' | 'reconnecting' | 'disconnected',
  inMatch: boolean,
): { text: string; tone: Tone } {
  if (status === 'disconnected') return { text: 'DEAD AIR', tone: 'danger' };
  if (status === 'reconnecting') return { text: 'RETUNING', tone: 'warn' };
  return inMatch ? { text: 'TRANSMISSION ACTIVE', tone: 'ok' } : { text: 'SIGNAL DETECTED', tone: 'ok' };
}

const toneText: Record<Tone, string> = {
  ok: 'text-accent',
  warn: 'text-warn',
  danger: 'text-danger',
};
const toneDot: Record<Tone, string> = {
  ok: 'bg-accent',
  warn: 'bg-warn',
  danger: 'bg-danger',
};

function SignalStatus({ inMatch }: { inMatch: boolean }) {
  const status = useAppStore((s) => s.connection.status);
  const { text, tone } = signalLabel(status, inMatch);
  return (
    <span
      data-testid="signal-status"
      className={`inline-flex items-center gap-2 font-mono text-xs tracking-widest ${toneText[tone]}`}
    >
      <span aria-hidden="true" className={`h-2 w-2 rounded-full ${toneDot[tone]}`} />
      {text}
    </span>
  );
}

export default function AppShell({ variant, children }: AppShellProps) {
  if (variant === 'arena') {
    return (
      <div data-testid="app-shell" data-variant="arena" className="min-w-app">
        <header className="no-texture flex items-center justify-between border-b border-line bg-surface px-4 py-2">
          <Logo />
          <SignalStatus inMatch />
        </header>
        <div className="no-texture">{children}</div>
      </div>
    );
  }

  return (
    <div data-testid="app-shell" data-variant={variant} className="shell-content min-h-screen max-w-full">
      <header className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-line bg-surface px-4 py-2">
        <div className="order-1">
          <Logo />
        </div>
        {variant === 'player' && (
          <>
            <div className="order-3 w-full md:order-2 md:w-auto md:flex-1">
              <NavBar />
            </div>
            <div className="order-2 ml-auto flex items-center gap-3 md:order-3">
              <span className="hidden sm:inline">
                <SignalStatus inMatch={false} />
              </span>
              <BalanceBadge />
            </div>
          </>
        )}
      </header>
      {children}
    </div>
  );
}
