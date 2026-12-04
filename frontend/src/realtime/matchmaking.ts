/**
 * Emit helpers for public matchmaking (Req 42, task 20.3).
 *
 * Ack contract (design "Public Matchmaking"):
 *  - find_match           -> {ok:true, status:'SEARCHING', searching_since_ms, server_time_ms}
 *                            | {ok:false, error_code: already_in_room | rate_limited, message, room_code?}
 *                            (already_searching is possible if create/join was raced; treated as searching)
 *  - cancel_match_search  -> {ok:true, status:'IDLE'} | {ok:false, error_code:'rate_limited', ...}
 *
 * The store is updated from the acks. The server also emits `match_search_status`
 * and `match_found`; applying both is idempotent. `match_found` always wins over a
 * local cancel (store rule), so a cancel that loses the race leaves the Player matched.
 */
import { useAppStore } from '../state/store';
import type { CancelMatchAck, ErrAck, FindMatchAck } from '../types/domain';
import { getSocketClient, type SocketClient } from './socket';

type Emitter = Pick<SocketClient, 'emitAck'>;

function surface(err: ErrAck): void {
  useAppStore.getState().setLastError({ code: err.error_code, message: err.message });
}

export async function findMatch(client: Emitter = getSocketClient()): Promise<FindMatchAck> {
  const store = useAppStore.getState();
  const inv = store.session.inventory;
  const chosen = store.session.loadout.filter((p) => (inv[p] ?? 0) > 0);
  store.setSearchRequested();
  let ack: FindMatchAck;
  try {
    ack = await client.emitAck<FindMatchAck>('find_match', chosen.length > 0 ? { loadout: chosen } : {});
  } catch (e) {
    // No ack (timeout / not connected): drop the optimistic state unless the server already answered.
    if (useAppStore.getState().matchmaking.searchingSinceMs === null) {
      useAppStore.getState().clearMatchmaking();
    }
    throw e;
  }
  const s = useAppStore.getState();
  if (ack.ok) {
    // The second Player is paired inside find_match, so match_found and the matchmade
    // room_state arrive BEFORE this SEARCHING ack. A late ack must not undo the match
    // (it would wipe the room and skip the match-found screen).
    if (s.matchmaking.status === 'matched' || s.room.roomCode !== null) return ack;
    s.applySearchStatus({
      status: ack.status,
      searching_since_ms: ack.searching_since_ms,
      server_time_ms: ack.server_time_ms,
      reason: null,
    });
  } else if (ack.error_code === 'already_searching') {
    // Keep the searching state; the status event carries the timestamps.
    surface(ack);
  } else {
    if (s.matchmaking.status === 'searching') s.clearMatchmaking();
    surface(ack);
  }
  return ack;
}

export async function cancelMatchSearch(client: Emitter = getSocketClient()): Promise<CancelMatchAck> {
  const ack = await client.emitAck<CancelMatchAck>('cancel_match_search', {});
  const s = useAppStore.getState();
  if (ack.ok) {
    // Ignored by the store if match_found already arrived (matched is authoritative).
    if (s.matchmaking.status === 'searching') {
      s.applySearchStatus({
        status: 'IDLE',
        searching_since_ms: null,
        server_time_ms: Date.now(),
        reason: 'cancelled',
      });
    }
  } else {
    surface(ack);
  }
  return ack;
}
