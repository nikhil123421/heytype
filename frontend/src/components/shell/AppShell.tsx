/**
 * App shell (design: RED ROOM Frontend; Req 44.14, 44.24).
 *
 * Variants:
 *  - guest:  no session. Brand only, then the landing or username entry.
 *  - player: brand, primary navigation (PLAY, ARMORY, ARCHIVE, PROFILE),
 *            signal status and Coin balance.
 *  - arena:  Room in COUNTDOWN or RACING. In COUNTDOWN a minimal header (brand
 *            and signal status) remains. In RACING all chrome is hidden: no
 *            header, navigation, balance or footer, the content owns the
 *            viewport (Req 44.14). The content sits above the grain overlay
 *            (`no-texture`) so the Passage_Area is never textured (Req 44.7).
 *            The 1024 px desktop minimum applies only here.
 *
 * Grain and vignette are rendered only for guest and player screens, fixed,
 * pointer-events none, and below the content layer.
 *
 * In LOBBY and FINISHED the navigation stays available (Req 5.5 allows shop use
 * in the lobby).
 */
import type { ReactNode } from 'react';
import Grain from '../kit/Grain';
import Vignette from '../kit/Vignette';
import { brand, guest, signal } from '../../copy';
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
  if (status === 'disconnected') return { text: signal.offline, tone: 'danger' };
  if (status === 'reconnecting') return { text: signal.reconnecting, tone: 'warn' };
  return inMatch ? { text: signal.raceLive, tone: 'ok' } : { text: signal.online, tone: 'ok' };
}

/** Text classes per tone. Blood is never used as text; amber is a warning colour. */
const toneText: Record<Tone, string> = {
  ok: 'text-ash',
  warn: 'text-amber',
  danger: 'text-blood-text',
};
const toneDot: Record<Tone, string> = {
  ok: 'bg-bone',
  warn: 'bg-amber',
  danger: 'bg-blood-text',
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

const headerClass =
  'relative z-20 flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-maroon bg-surface-1 px-4 py-2';

export default function AppShell({ variant, children }: AppShellProps) {
  const isGuest = useAppStore((s) => s.session.account === 'guest');
  const racing = useAppStore((s) => s.room.roomState === 'RACING' || s.match.matchState === 'RACING');

  if (variant === 'arena') {
    return (
      <div data-testid="app-shell" data-variant="arena" data-racing={racing ? 'true' : 'false'} className="min-w-app">
        {!racing && (
          <header className="no-texture flex items-center justify-between border-b border-maroon bg-surface-1 px-4 py-2">
            <Logo />
            <SignalStatus inMatch />
          </header>
        )}
        <div className="no-texture">{children}</div>
      </div>
    );
  }

  return (
    <div data-testid="app-shell" data-variant={variant} className="shell-content min-h-screen max-w-full">
      <Vignette />
      <Grain />
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:absolute focus:left-2 focus:top-2 focus:z-50 focus:rounded-sm focus:bg-surface-3 focus:px-3 focus:py-2 focus:text-bone"
      >
        {brand.skipToContent}
      </a>
      <header className={headerClass}>
        <div className="order-1">
          <Logo />
        </div>
        {variant === 'player' && isGuest && (
          <span data-testid="guest-badge" title={guest.notice} className="order-1 border border-amber px-2 py-0.5 font-mono text-xs tracking-widest text-amber">
            {guest.badge}
          </span>
        )}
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
      {variant === 'player' && isGuest && (
        <p data-testid="guest-strip" className="relative z-20 border-b border-maroon bg-surface-1 px-4 py-1 text-xs text-amber">
          {guest.notice}
        </p>
      )}
      <div id="main-content" tabIndex={-1} className="relative z-20 focus:outline-none">
        {children}
      </div>
    </div>
  );
}
