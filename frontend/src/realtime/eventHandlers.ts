/**
 * Binds every server-to-client Socket.IO event to a store action (task 14.3).
 *
 * `room_lost` and `removed_from_room` reset the room and match slices, so
 * `currentScreen` derives `landing` (Req 31.10, 39.2, 24.5).
 */
import type { Socket } from 'socket.io-client';
import { useAppStore } from '../state/store';
import type {
  CountdownCancelledView,
  EffectView,
  ErrAck,
  LoadoutSnapshotView,
  MatchCountdownView,
  MatchFoundView,
  MatchResultsView,
  MatchStartedView,
  PlayerConnectionView,
  PowerBlockedView,
  ProgressUpdateView,
  ReconnectedStateView,
  RemovedFromRoomView,
  RoomLostView,
  RoomReturnedToLobbyView,
  RoomStateView,
  SearchStatusView,
  WardEndedView,
  WardView,
  WinnerDeclaredView,
} from '../types/domain';

type SocketLike = Pick<Socket, 'on' | 'off'>;
type StoreApi = Pick<typeof useAppStore, 'getState'>;

/** Registers all handlers and returns a function that removes them. */
export function bindEventHandlers(socket: SocketLike, store: StoreApi = useAppStore): () => void {
  const a = () => store.getState();

  const handlers: Record<string, (payload: never) => void> = {
    room_state: (v: RoomStateView) => a().applyRoomState(v),
    match_countdown: (v: MatchCountdownView) => a().applyMatchCountdown(v),
    countdown_cancelled: (v: CountdownCancelledView) => a().applyCountdownCancelled(v),
    match_started: (v: MatchStartedView) => a().applyMatchStarted(v),
    progress_update: (v: ProgressUpdateView) => a().applyProgressUpdate(v),
      winner_declared: (v: WinnerDeclaredView) => a().applyWinnerDeclared(v),
    match_results: (v: MatchResultsView) => a().applyMatchResults(v),
    room_returned_to_lobby: (v: RoomReturnedToLobbyView) => a().applyRoomReturnedToLobby(v),
    effect_started: (v: EffectView) => a().applyEffectStarted(v),
    effect_expired: (v: EffectView) => a().applyEffectExpired(v),
    loadout_snapshot: (v: LoadoutSnapshotView) => a().applyLoadoutSnapshot(v),
    power_blocked: (v: PowerBlockedView) => a().applyPowerBlocked(v),
    ward_started: (v: WardView) => a().applyWardStarted(v),
    ward_ended: (v: WardEndedView) => a().applyWardEnded(v),
    player_disconnected: (v: PlayerConnectionView) => a().applyPlayerConnection(v, false),
    player_reconnected: (v: PlayerConnectionView) => a().applyPlayerConnection(v, true),
    reconnected_state: (v: ReconnectedStateView) => a().applyReconnectedState(v),
    removed_from_room: (v: RemovedFromRoomView) => a().applyRemovedFromRoom(v),
    room_lost: (v: RoomLostView) => a().applyRoomLost(v),
    match_search_status: (v: SearchStatusView) => a().applySearchStatus(v),
    match_found: (v: MatchFoundView) => a().applyMatchFound(v),
    event_budget_exceeded: (v?: ErrAck) => a().applyEventBudgetExceeded(v?.message),
  };

  for (const [event, fn] of Object.entries(handlers)) {
    socket.on(event, fn as (...args: unknown[]) => void);
  }
  return () => {
    for (const [event, fn] of Object.entries(handlers)) {
      socket.off(event, fn as (...args: unknown[]) => void);
    }
  };
}
