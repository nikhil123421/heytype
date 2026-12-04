/**
 * State-driven screens (the design specifies no router).
 *
 * - no session:           landing, then username entry (Req 31.2)
 * - session, in a Room:   lobby / arena / results from `currentScreen`, so a
 *                         Room_State change switches the screen in the same
 *                         render (Req 31.4)
 * - session, no Room:     landing with options (31.3) or the screen the
 *                         Player opened (create/join, shop, statistics)
 */
import { useEffect, useRef, useState } from 'react';
import { logout, restoreSession } from './api/auth';
import {
  checkOAuthUrlError,
  hasOAuthCallbackParams,
  resumeGoogleSession,
  usePendingGoogle,
} from './auth/googleFlow';
import { supabase } from './auth/supabase';
import { app } from './copy';
import { useClockOffset } from './hooks/useClockOffset';
import CreateJoinRoomPage from './pages/CreateJoinRoomPage';
import LandingPage from './pages/LandingPage';
import LobbyPage from './pages/LobbyPage';
import MatchFoundPage from './pages/MatchFoundPage';
import MatchResultsPage from './pages/MatchResultsPage';
import SearchingPage from './pages/SearchingPage';
import ShopPage from './pages/ShopPage';
import StatisticsPage from './pages/StatisticsPage';
import TypingArenaPage from './pages/TypingArenaPage';
import UsernameEntryPage from './pages/UsernameEntryPage';
import { getSocketClient } from './realtime/socket';
import { isSecondaryView, resetNav, useNavStore } from './state/nav';
import { currentScreen, useAppStore } from './state/store';
import ConnectionNotice from './components/common/ConnectionNotice';
import SvgDefs from './components/kit/SvgDefs';
import Texture from './components/common/Texture';
import AppShell, { type ShellVariant } from './components/shell/AppShell';
import ProfilePage from './pages/ProfilePage';
import ReconnectingBanner from './components/common/ReconnectingBanner';
import Soundtrack, { type SoundMode } from './components/common/Soundtrack';

export default function App() {
  return (
    <>
      <SvgDefs />
      <Texture />
      <ReconnectingBanner />
      <AppScreens />
    </>
  );
}

function AppScreens() {
  const [restored, setRestored] = useState(false);
  const playerId = useAppStore((s) => s.session.playerId);
  const username = useAppStore((s) => s.session.username);
  const coinBalance = useAppStore((s) => s.session.coinBalance);
  const screen = useAppStore((s) => currentScreen(s));
  const connected = useAppStore((s) => s.connection.status === 'connected');
  const setClockOffset = useAppStore((s) => s.setClockOffset);
  const view = useNavStore((s) => s.view);
  const go = useNavStore((s) => s.go);
  const roomState = useAppStore((s) => s.room.roomState);
  const pendingGoogle = usePendingGoogle((s) => s.accessToken !== null);
  const bootSettled = useRef(false);

  // Token restore (Req 1.4, 1.5). Returning Google OAuth callbacks take precedence over stored guest tokens.
  useEffect(() => {
    let alive = true;
    const oauthErr = checkOAuthUrlError();
    const oauthCallback = !oauthErr && hasOAuthCallbackParams();
    (oauthCallback
      ? resumeGoogleSession().then(async (r) => {
          if (r === 'failed') await restoreSession().catch(() => null);
        })
      : restoreSession()
          .catch(() => null)
          .then(async (profile) => {
            if (!profile) await resumeGoogleSession();
          })
    ).finally(() => {
      bootSettled.current = true;
      if (alive) setRestored(true);
    });
    return () => {
      alive = false;
    };
  }, []);

  // Returning from Google: the Supabase session may arrive after the first render.
  useEffect(() => {
    if (!supabase) return;
    const { data } = supabase.auth.onAuthStateChange((event, session) => {
      if (
        event === 'SIGNED_IN' &&
        bootSettled.current &&
        useAppStore.getState().session.playerId === null &&
        usePendingGoogle.getState().accessToken === null &&
        session?.access_token
      ) {
        void resumeGoogleSession(session.access_token);
      }
    });
    return () => data.subscription.unsubscribe();
  }, []);

  // Guest sessions: the token lives in sessionStorage only, so closing the tab loses it and
  // the server drops the unreachable guest 30 minutes later. A reload keeps the guest.

  // Realtime channel lives exactly as long as the session.
  useEffect(() => {
    if (playerId === null) return;
    const client = getSocketClient();
    client.connect();
    return () => client.disconnect();
  }, [playerId]);

  useClockOffset({
    enabled: playerId !== null && connected,
    ping: () => getSocketClient().timeSync(),
    now: () => Date.now(),
    onOffset: setClockOffset,
  });

  function signOut() {
    logout();
    resetNav();
  }

  // A Room_State change takes the Player to the room's screen (Req 31.4), so a
  // shop, archive or profile view opened from the lobby is closed.
  useEffect(() => {
    if (isSecondaryView(useNavStore.getState().view)) go('landing');
  }, [roomState, go]);

  const variant: ShellVariant = playerId === null ? 'guest' : screen === 'arena' ? 'arena' : 'player';
  const onMenuScreen =
    playerId === null
      ? view === 'landing'
      : view === 'landing' && (screen === 'landing' || screen === 'lobby');
  const soundMode: SoundMode = screen === 'arena' ? 'gameplay' : onMenuScreen ? 'menu' : 'silent';
  return (
    <><Soundtrack mode={soundMode} /><AppShell variant={variant}>{restored ? renderContent() : <Loading />}</AppShell></>
  );

  function renderContent() {
    if (playerId === null) {
      return view === 'username' || pendingGoogle ? <UsernameEntryPage /> : <LandingPage username={null} />;
    }

    // Server-driven screens take precedence. The arena always wins. Lobby and
    // results let the Player open ARMORY, ARCHIVE or PROFILE (Req 5.5).
    if (screen === 'arena') return <TypingArenaPage />;
    if (!isSecondaryView(view)) {
      // Searching and match found keep the shell, so ARMORY stays usable (Req 42.19).
      if (screen === 'searching') return <SearchingPage />;
      if (screen === 'match_found') return <MatchFoundPage />;
      if (screen === 'lobby') return <LobbyPage />;
      if (screen === 'results') return <MatchResultsPage />;
    }

    switch (view) {
      case 'create_join':
        return <CreateJoinRoomPage />;
      case 'shop':
        return <ShopPage />;
      case 'stats':
        return <StatisticsPage />;
      case 'profile':
        return <ProfilePage />;
      default:
        return (
          <>
            <div className="fixed inset-x-0 top-20 z-40 flex justify-center px-4">
              <ConnectionNotice />
            </div>
            <LandingPage username={username} coinBalance={coinBalance} onSignOut={signOut} />
          </>
        );
    }
  }
}

function Loading() {
  return (
    <main className="flex min-h-[60vh] items-center justify-center">
      <p role="status" className="text-ash">
        {app.loading}
      </p>
    </main>
  );
}
