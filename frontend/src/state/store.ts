/**
 * Zustand store (task 14.2): one store composed of four slices.
 *
 *  - session:    player identity, Coin balance, Inventory
 *  - room:       Room_Code, Room_State, members, current match id
 *  - match:      passage, own authoritative Typed_Buffer, progress, effects, results
 *  - connection: socket status, last error, clock offset placeholder
 *
 * Every server event has one `apply*` action (task 14.3 binds events to them).
 * Server values always REPLACE local ones (Req 29.4): balances and Inventory
 * are never merged. No network code lives here.
 */
import { create } from 'zustand';
import type {
  ActivationRejectionReason,
  AiDifficulty,
  RoomMode,
  CountdownCancelledView,
  EffectView,
  Inventory,
  KeystrokeAck,
  KeystrokeRejection,
  LoadoutSnapshotView,
  Member,
  MatchCountdownView,
  MatchResultsView,
  MatchSnapshot,
  MatchStartedView,
  MatchFoundView,
  MatchState,
  OwnStateView,
  PlayerConnectionView,
  PlayerProfileBody,
  AccountKind,
  PlayerProgress,
  Power,
  PowerBlockedView,
  ProgressUpdateView,
  ReconnectedStateView,
  RemovedFromRoomView,
  ResyncOk,
  RoomLostView,
  RoomReturnedToLobbyView,
  RoomState,
  RoomStateView,
  SearchReason,
  SearchStatusView,
  TypedBuffer,
  WardEndedView,
  WardView,
  WinnerDeclaredView,
} from '../types/domain';

// ---------------------------------------------------------------- state shapes

export interface SessionState {
  playerToken: string | null;
  /** Account kind from the server; guests are never saved. */
  account?: AccountKind | null;
  playerId: string | null;
  username: string | null;
  coinBalance: number;
  inventory: Inventory;
  /** Own Loadout as last confirmed by a set_loadout ack (Req 45.6). */
  loadout: Power[];
}

export interface RoomSliceState {
  roomCode: string | null;
  roomState: RoomState | null;
  members: Member[];
  currentMatchId: string | null;
  /** Room created by public matchmaking (from room_state, Req 42.17). */
  matchmade: boolean;
  /** Room/match mode; AI rooms hide matchmaking actions. */
  mode?: RoomMode;
  aiDifficulty?: AiDifficulty | null;
}

/** Progress entry plus Correct_Chars from `progress_update`. */
export interface PlayerView extends PlayerProgress {
  /** Correct_Chars from progress_update (Req 43.15); 0 until the first update. */
  correctChars?: number;
}

export interface MatchSliceState {
  matchId: string | null;
  matchState: MatchState | null;
  passageText: string | null;
  /** Epoch ms from the server. */
  startTime: number | null;
  countdownDeadline: number | null;
  /** Server clock (epoch ms) when the countdown message was built. */
  countdownServerTime: number | null;
  cancelReason: string | null;
  /** Epoch ms of the Match_Deadline (Req 43.1); null until match_started / resync. */
  deadlineTime: number | null;
  /** Match_Duration in seconds (Req 43.1); null when unknown. */
  durationSeconds: number | null;
  // own authoritative state (Req 36.10). With compact acks (Req 43.16) the full
  // buffer arrives only in resync / reconnected_state; acks update the scalars below.
  typedBuffer: TypedBuffer;
  /** Authoritative buffer length from the latest ack / snapshot. */
  bufferLength: number;
  correctPrefixLen: number;
  armedCharacter: string | null;
  lastConsumedSequence: number;
  players: Record<string, PlayerView>;
  effects: EffectView[];
  winnerId: string | null;
  results: MatchResultsView | null;
  lastActivationRejection: ActivationRejectionReason | null;
  /** Loadout frozen at match start (Req 45.9); Alt+1..4 follow its order. */
  loadoutSnapshot: Power[];
  /** IRON_WILL Ward on the local player, or null (Req 45.23). */
  ward: WardView | null;
  /** Own Shifted_Positions (sorted); expected char is uppercase there (Req 45.17). */
  shiftedPositions: number[];
  /** Latest BLOOD_TAX truncation; id increases so a cue can fire per event. */
  lastRemoval: { count: number; id: number } | null;
  /** Latest power_blocked notification (attacker or warded target). */
  lastBlocked: PowerBlockedView | null;
  /** Latest Effect ended by EXORCISM on the local player. */
  lastCleansed: EffectView | null;
  /** Cached usernames of room members in this match so an exited opponent still shows cleanly in results. */
  playerNames: Record<string, string>;
}

export type ConnectionStatus = 'connected' | 'reconnecting' | 'disconnected';
export interface ErrorInfo {
  code: string;
  message: string;
}
export interface ConnectionSliceState {
  status: ConnectionStatus;
  lastError: ErrorInfo | null;
  /** Placeholder; filled by the clock-sync work (14.4). Milliseconds. */
  clockOffsetMs: number;
}

export type MatchmakingStatus = 'idle' | 'searching' | 'matched';

/** Notice shown on the landing page after a search ended without the Player asking (Req 42.21). */
export type MatchmakingNotice = 'search_lost';

export interface MatchFoundInfo {
  roomCode: string;
  opponentUsername: string;
  delaySeconds: number;
  /** Server epoch ms of the planned Countdown start. */
  countdownStartsAtMs: number;
  /** Server epoch ms when the message was built. */
  serverTimeMs: number;
  /** Local Date.now() at receipt. */
  receivedAtMs: number;
}

export interface MatchmakingSliceState {
  status: MatchmakingStatus;
  /** Server epoch ms of the Queue_Entry (null until the server confirms). */
  searchingSinceMs: number | null;
  /** Server epoch ms carried by the latest status message. */
  serverTimeMs: number | null;
  /** Local Date.now() at receipt: elapsed = serverTimeMs - since + (now - receivedAtMs), offset-free. */
  receivedAtMs: number | null;
  lastReason: SearchReason | null;
  found: MatchFoundInfo | null;
  notice: MatchmakingNotice | null;
}

export interface Balances {
  coin_balance: number | null;
  inventory: Inventory;
}

export interface Actions {
  // session
  setSession(profile: PlayerProfileBody, token?: string | null): void;
  applyBalances(b: { coin_balance?: number | null; inventory?: Inventory | null }): void;
  clearSession(): void;
  // room
  applyRoomState(
    v: Omit<RoomStateView, 'current_match_id' | 'matchmade'> & {
      current_match_id?: string | null;
      matchmade?: boolean;
    },
  ): void;
  applyRoomReturnedToLobby(v: RoomReturnedToLobbyView): void;
  applyPlayerConnection(v: PlayerConnectionView, connected: boolean): void;
  applyRoomLost(v: RoomLostView): void;
  applyRemovedFromRoom(v: RemovedFromRoomView): void;
  leaveLocalRoom(): void;
  // match
  applyMatchCountdown(v: MatchCountdownView): void;
  applyCountdownCancelled(v: CountdownCancelledView): void;
  applyMatchStarted(v: MatchStartedView): void;
  applyProgressUpdate(v: ProgressUpdateView): void;
  applyWinnerDeclared(v: WinnerDeclaredView): void;
  applyAck(ack: KeystrokeAck): void;
  applyRejection(rej: KeystrokeRejection): void;
  applyResync(r: ResyncOk): void;
  applyEffectStarted(e: EffectView): void;
  applyEffectExpired(e: EffectView): void;
  applyActivationRejected(reason: ActivationRejectionReason): void;
  applyLoadout(loadout: Power[]): void;
  applyLoadoutSnapshot(v: LoadoutSnapshotView): void;
  applyPowerBlocked(v: PowerBlockedView): void;
  applyWardStarted(v: WardView): void;
  applyWardEnded(v: WardEndedView): void;
  applyMatchResults(v: MatchResultsView): void;
  applyReconnectedState(v: ReconnectedStateView): void;
  // matchmaking (Req 42)
  applySearchStatus(v: SearchStatusView): void;
  applyMatchFound(v: MatchFoundView): void;
  /** Optimistic 'searching' until the ack / status message arrives. */
  setSearchRequested(): void;
  clearMatchmaking(): void;
  dismissMatchmakingNotice(): void;
  // connection
  setConnectionStatus(s: ConnectionStatus): void;
  setLastError(e: ErrorInfo | null): void;
  setClockOffset(ms: number): void;
  applyEventBudgetExceeded(message?: string): void;
}

export interface AppState extends Actions {
  session: SessionState;
  room: RoomSliceState;
  match: MatchSliceState;
  matchmaking: MatchmakingSliceState;
  connection: ConnectionSliceState;
}

// ---------------------------------------------------------------- initial values

const LOADOUT_KEY = 'hextype.loadout';
function readSavedLoadout(): Power[] {
  try {
    const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(LOADOUT_KEY) : null;
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed.slice(0, 4) as Power[]) : [];
  } catch {
    return [];
  }
}

export const initialSession = (): SessionState => ({
  playerToken: null,
  playerId: null,
  username: null,
  coinBalance: 0,
  inventory: {},
  loadout: readSavedLoadout(),
});

export const initialRoom = (): RoomSliceState => ({
  roomCode: null,
  roomState: null,
  members: [],
  currentMatchId: null,
  matchmade: false,
  mode: 'MULTIPLAYER',
  aiDifficulty: null,
});

export const initialMatch = (): MatchSliceState => ({
  matchId: null,
  matchState: null,
  passageText: null,
  startTime: null,
  countdownDeadline: null,
  countdownServerTime: null,
  cancelReason: null,
  deadlineTime: null,
  durationSeconds: null,
  typedBuffer: [],
  bufferLength: 0,
  correctPrefixLen: 0,
  armedCharacter: null,
  lastConsumedSequence: 0,
  players: {},
  effects: [],
  winnerId: null,
  results: null,
  lastActivationRejection: null,
  loadoutSnapshot: [],
  ward: null,
  shiftedPositions: [],
  lastRemoval: null,
  lastBlocked: null,
  lastCleansed: null,
  playerNames: {},
});

export const initialMatchmaking = (): MatchmakingSliceState => ({
  status: 'idle',
  searchingSinceMs: null,
  serverTimeMs: null,
  receivedAtMs: null,
  lastReason: null,
  found: null,
  notice: null,
});

/** Reset matchmaking after a room event, keeping a pending notice. */
const settled = (m: MatchmakingSliceState): MatchmakingSliceState => ({
  ...initialMatchmaking(),
  notice: m.notice,
});

export const initialConnection = (): ConnectionSliceState => ({
  status: 'disconnected',
  lastError: null,
  clockOffsetMs: 0,
});

// ---------------------------------------------------------------- pure helpers

const sameEffect = (a: EffectView, b: EffectView): boolean =>
  a.power === b.power && a.target_id === b.target_id && a.caster_id === b.caster_id;

function playersMap(
  prev: Record<string, PlayerView>,
  incoming: PlayerProgress[],
): Record<string, PlayerView> {
  const out: Record<string, PlayerView> = {};
  for (const p of incoming) {
    out[p.player_id] = { ...prev[p.player_id], ...p, correctChars: p.correct_chars ?? prev[p.player_id]?.correctChars ?? 0 };
  }
  return out;
}

function ownFrom(v: OwnStateView): Pick<
  MatchSliceState,
  'typedBuffer' | 'bufferLength' | 'correctPrefixLen' | 'armedCharacter' | 'lastConsumedSequence'
> {
  return {
    typedBuffer: v.typed_buffer,
    bufferLength: v.typed_buffer.length,
    correctPrefixLen: v.correct_prefix_len,
    armedCharacter: v.armed_character,
    lastConsumedSequence: v.last_consumed_sequence,
  };
}

function matchFromSnapshot(
  s: MatchSnapshot,
  prev: MatchSliceState,
): MatchSliceState {
  return {
    ...initialMatch(),
    matchId: s.match_id,
    matchState: s.match_state,
    passageText: s.passage_text,
    startTime: s.start_time,
    deadlineTime: s.deadline_time ?? null,
    durationSeconds: s.match_duration_seconds ?? null,
    ...ownFrom(s.you),
    shiftedPositions: [...(s.shifted_positions ?? [])],
    ward: s.ward ?? null,
    loadoutSnapshot: [...(s.loadout_snapshot ?? [])],
    players: playersMap({}, s.players),
    effects: s.effects.map(
      ({ power, caster_id, target_id, start_time, expiry_time }): EffectView => ({
        power,
        caster_id,
        target_id,
        start_time,
        expiry_time,
      }),
    ),
    // keep nothing else from prev: a snapshot is authoritative
    countdownDeadline: prev.countdownDeadline,
    countdownServerTime: prev.countdownServerTime,
  };
}

function applyBalancesTo(
  s: SessionState,
  b: { coin_balance?: number | null; inventory?: Inventory | null },
): SessionState {
  return {
    ...s,
    coinBalance: typeof b.coin_balance === 'number' ? b.coin_balance : s.coinBalance,
    inventory: b.inventory ? { ...b.inventory } : s.inventory,
  };
}

// ---------------------------------------------------------------- store

export const useAppStore = create<AppState>()((set) => ({
  session: initialSession(),
  room: initialRoom(),
  match: initialMatch(),
  matchmaking: initialMatchmaking(),
  connection: initialConnection(),

  // ---- session
  setSession: (profile, token) =>
    set((st) => ({
      session: {
        playerToken: token ?? profile.player_token ?? st.session.playerToken,
        account: profile.account ?? st.session.account ?? null,
        playerId: profile.player_id,
        username: profile.username,
        coinBalance: profile.coin_balance,
        inventory: { ...profile.inventory },
        loadout: st.session.loadout,
      },
      room: st.room.members.some((m) => m.player_id === profile.player_id)
        ? {
            ...st.room,
            members: st.room.members.map((m) =>
              m.player_id === profile.player_id ? { ...m, username: profile.username } : m,
            ),
          }
        : st.room,
    })),
  applyBalances: (b) => set((st) => ({ session: applyBalancesTo(st.session, b) })),
  clearSession: () =>
    set({
      session: initialSession(),
      room: initialRoom(),
      match: initialMatch(),
      matchmaking: initialMatchmaking(),
    }),

  // ---- room
  applyRoomState: (v) =>
    set((st) => {
      const currentMatchId = v.current_match_id ?? null;
      const dropMatch = currentMatchId === null && v.room_state === 'LOBBY';
      const nextNames: Record<string, string> = dropMatch ? {} : { ...st.match.playerNames };
      for (const m of v.members) nextNames[m.player_id] = m.username;
      return {
        room: {
          roomCode: v.room_code,
          roomState: v.room_state,
          members: v.members,
          currentMatchId,
          matchmade: v.matchmade ?? false,
          mode: v.mode ?? 'MULTIPLAYER',
          aiDifficulty: v.ai_difficulty ?? null,
        },
        match: dropMatch ? initialMatch() : { ...st.match, playerNames: nextNames },
        // Once the room leaves LOBBY the match-found screen is over (Req 42.13).
        matchmaking: v.room_state === 'LOBBY' ? st.matchmaking : settled(st.matchmaking),
      };
    }),
  applyRoomReturnedToLobby: (v) =>
    set((st) => ({
      room: {
        roomCode: v.room_code,
        roomState: 'LOBBY',
        members: v.members,
        currentMatchId: null,
        matchmade: st.room.matchmade,
        mode: st.room.mode,
        aiDifficulty: st.room.aiDifficulty,
      },
      match: initialMatch(),
      matchmaking: settled(st.matchmaking),
    })),
  applyPlayerConnection: (v, connected) =>
    set((st) => {
      const prev = st.match.players[v.player_id];
      return {
        room: {
          ...st.room,
          members: st.room.members.map((m) =>
            m.player_id === v.player_id ? { ...m, connected } : m,
          ),
        },
        match: prev
          ? {
              ...st.match,
              players: { ...st.match.players, [v.player_id]: { ...prev, connected } },
            }
          : st.match,
      };
    }),
  applyRoomLost: (v) =>
    set((st) => ({
      session: applyBalancesTo(st.session, v),
      room: initialRoom(),
      match: initialMatch(),
      matchmaking: settled(st.matchmaking),
      connection: {
        ...st.connection,
        lastError: { code: 'room_lost', message: 'Your room was lost. The server restarted.' },
      },
    })),
  applyRemovedFromRoom: (v) =>
    set((st) => ({
      session: applyBalancesTo(st.session, v),
      room: initialRoom(),
      match: initialMatch(),
      matchmaking: settled(st.matchmaking),
      connection: {
        ...st.connection,
        lastError: { code: 'removed_from_room', message: v.message },
      },
    })),
  leaveLocalRoom: () =>
    set((st) => ({
      room: initialRoom(),
      match: initialMatch(),
      matchmaking: settled(st.matchmaking),
    })),

  // ---- match
  applyMatchCountdown: (v) =>
    set((st) => ({
      room: {
        ...st.room,
        roomState: 'COUNTDOWN',
        currentMatchId: v.match_id,
        mode: v.mode ?? st.room.mode,
        aiDifficulty: v.mode === undefined ? st.room.aiDifficulty : (v.ai_difficulty ?? null),
      },
      matchmaking: settled(st.matchmaking),
      match: {
        ...initialMatch(),
        matchId: v.match_id,
        matchState: 'COUNTDOWN',
        passageText: v.passage_text,
        countdownDeadline: v.countdown_deadline,
        countdownServerTime: v.server_time,
        durationSeconds: v.match_duration_seconds ?? null,
      },
    })),
  applyCountdownCancelled: (v) =>
    set((st) => ({
      room: { ...st.room, roomState: 'LOBBY', currentMatchId: null },
      match: { ...initialMatch(), cancelReason: v.reason },
    })),
  applyMatchStarted: (v) =>
    set((st) => {
      if (st.match.matchId !== null && st.match.matchId !== v.match_id) return st;
      return {
        room: { ...st.room, roomState: 'RACING', currentMatchId: v.match_id },
        match: {
          ...st.match,
          matchId: v.match_id,
          matchState: 'RACING',
          startTime: v.start_time,
          deadlineTime: v.deadline_time ?? null,
        },
      };
    }),
  applyProgressUpdate: (v) =>
    set((st) => ({
      match: { ...st.match, players: playersMap(st.match.players, v.players) },
    })),
  applyWinnerDeclared: (v) => set((st) => ({ match: { ...st.match, winnerId: v.player_id } })),
  applyAck: (ack) =>
    set((st) => {
      // Ignore an out-of-order older ack; the newest authoritative state wins.
      if (ack.last_consumed_sequence < st.match.lastConsumedSequence) return st;
      return {
        match: {
          ...st.match,
          // compact ack: no buffer, only its length (full buffer comes with resync)
          bufferLength: ack.buffer_length,
          correctPrefixLen: ack.correct_prefix_len,
          armedCharacter: ack.armed_character,
          lastConsumedSequence: ack.last_consumed_sequence,
          lastRemoval:
            ack.removed_count !== undefined && ack.removed_count > 0
              ? { count: ack.removed_count, id: (st.match.lastRemoval?.id ?? 0) + 1 }
              : st.match.lastRemoval,
        },
      };
    }),
  applyRejection: (rej) =>
    set((st) => {
      if (rej.last_consumed_sequence < st.match.lastConsumedSequence) return st;
      const next: MatchSliceState = {
        ...st.match,
        lastConsumedSequence: rej.last_consumed_sequence,
      };
      if (rej.buffer_length !== undefined) next.bufferLength = rej.buffer_length;
      return { match: next };
    }),
  applyResync: (r) =>
    set((st) => ({
      match: {
        ...st.match,
        matchId: r.match_id,
        matchState: r.match_state,
        typedBuffer: r.typed_buffer,
        bufferLength: r.typed_buffer.length,
        deadlineTime: r.deadline_time ?? st.match.deadlineTime,
        durationSeconds: r.match_duration_seconds ?? st.match.durationSeconds,
        correctPrefixLen: r.correct_prefix_len,
        armedCharacter: r.armed_character,
        lastConsumedSequence: r.last_consumed_sequence,
        players: playersMap(st.match.players, r.players),
        effects: r.effects.map(
          ({ power, caster_id, target_id, start_time, expiry_time }): EffectView => ({
            power,
            caster_id,
            target_id,
            start_time,
            expiry_time,
          }),
        ),
        shiftedPositions: [...(r.shifted_positions ?? [])],
        ward: r.ward ?? null,
        loadoutSnapshot: r.loadout_snapshot ? [...r.loadout_snapshot] : st.match.loadoutSnapshot,
      },
      room: { ...st.room, roomState: r.room_state },
    })),
  applyEffectStarted: (e) =>
    set((st) => ({
      match: {
        ...st.match,
        effects: [...st.match.effects.filter((x) => !sameEffect(x, e)), e],
      },
    })),
  applyEffectExpired: (e) =>
    set((st) => {
      const own = e.power === 'SUDDEN_SHIFT' && e.target_id === st.session.playerId;
      return {
        match: {
          ...st.match,
          effects: st.match.effects.filter((x) => !sameEffect(x, e)),
          // Req 45.30: when SUDDEN_SHIFT ends, positions not yet typed are dropped.
          shiftedPositions: own
            ? st.match.shiftedPositions.filter((i) => i < st.match.bufferLength)
            : st.match.shiftedPositions,
          lastCleansed:
            e.reason === 'cleansed' && e.target_id === st.session.playerId ? e : st.match.lastCleansed,
        },
      };
    }),
  applyActivationRejected: (reason) =>
    set((st) => ({ match: { ...st.match, lastActivationRejection: reason } })),
  applyLoadout: (loadout) => {
    const next = [...loadout];
    try {
      if (typeof localStorage !== 'undefined') localStorage.setItem(LOADOUT_KEY, JSON.stringify(next));
    } catch {
      /* ignore */
    }
    set((st) => ({ session: { ...st.session, loadout: next } }));
  },
  applyLoadoutSnapshot: (v) =>
    set((st) =>
      st.match.matchId !== null && st.match.matchId !== v.match_id
        ? st
        : { match: { ...st.match, loadoutSnapshot: [...v.loadout_snapshot] } },
    ),
  // The server consumes the target's Ward on a block and sends only power_blocked (no ward_ended),
  // so the warded player's own Ward ends here (Req 45.34).
  applyPowerBlocked: (v) =>
    set((st) => ({
      match: {
        ...st.match,
        lastBlocked: v,
        ward: v.target_id === st.session.playerId ? null : st.match.ward,
      },
    })),
  applyWardStarted: (v) => set((st) => ({ match: { ...st.match, ward: v } })),
  applyWardEnded: () => set((st) => ({ match: { ...st.match, ward: null } })),
  applyMatchResults: (v) =>
    set((st) => ({
      room: {
        ...st.room,
        roomState: 'FINISHED',
        mode: v.mode ?? st.room.mode,
        aiDifficulty: v.mode === undefined ? st.room.aiDifficulty : (v.ai_difficulty ?? null),
      },
      match: {
        ...st.match,
        matchId: v.match_id,
        matchState: 'FINISHED',
        winnerId: v.winner_id,
        results: v,
        durationSeconds: v.match_duration_seconds ?? st.match.durationSeconds,
        effects: [],
        ward: null,
        shiftedPositions: [],
      },
    })),
  applyReconnectedState: (v) =>
    set((st) => ({
      room: {
        roomCode: v.room_code,
        roomState: v.room_state,
        members: v.members,
        currentMatchId: v.current_match_id,
        matchmade: v.matchmade ?? false,
        mode: v.mode ?? 'MULTIPLAYER',
        aiDifficulty: v.ai_difficulty ?? null,
      },
      match: v.match
        ? {
            ...matchFromSnapshot(v.match, st.match),
            winnerId: v.results?.winner_id ?? null,
            results: v.results,
          }
        : initialMatch(),
      matchmaking: v.room_state === 'LOBBY' ? st.matchmaking : settled(st.matchmaking),
    })),

  // ---- matchmaking (Req 42)
  applySearchStatus: (v) =>
    set((st) => {
      const mm = st.matchmaking;
      // match_found is authoritative over a local cancel and over late status messages.
      if (mm.status === 'matched' && v.status === 'IDLE') return st;
      if (v.status === 'SEARCHING') {
        const next: MatchmakingSliceState = {
          status: 'searching',
          searchingSinceMs: v.searching_since_ms,
          serverTimeMs: v.server_time_ms,
          receivedAtMs: Date.now(),
          lastReason: v.reason,
          found: null,
          notice: null,
        };
        // Re-queue after the matchmade room was deleted (opponent_left, Req 42.14):
        // the server sends no room_state for the deleted room.
        const wasInRoom = st.room.roomCode !== null;
        return wasInRoom
          ? { matchmaking: next, room: initialRoom(), match: initialMatch() }
          : { matchmaking: next };
      }
      // IDLE
      const lost = v.reason === 'not_searching' && mm.status === 'searching';
      return {
        matchmaking: {
          ...initialMatchmaking(),
          lastReason: v.reason,
          serverTimeMs: v.server_time_ms,
          receivedAtMs: Date.now(),
          notice: lost ? 'search_lost' : mm.notice,
        },
      };
    }),
  applyMatchFound: (v) =>
    set((st) => ({
      matchmaking: {
        status: 'matched',
        searchingSinceMs: null,
        serverTimeMs: v.server_time_ms,
        receivedAtMs: Date.now(),
        lastReason: null,
        notice: null,
        found: {
          roomCode: v.room_code,
          opponentUsername: v.opponent_username,
          delaySeconds: v.match_found_delay_seconds,
          countdownStartsAtMs: v.countdown_starts_at_ms,
          serverTimeMs: v.server_time_ms,
          receivedAtMs: Date.now(),
        },
      },
      room: st.room,
    })),
  setSearchRequested: () =>
    set((st) =>
      st.matchmaking.status === 'idle'
        ? {
            matchmaking: {
              ...initialMatchmaking(),
              status: 'searching',
              receivedAtMs: Date.now(),
            },
          }
        : st,
    ),
  clearMatchmaking: () => set({ matchmaking: initialMatchmaking() }),
  dismissMatchmakingNotice: () =>
    set((st) => ({ matchmaking: { ...st.matchmaking, notice: null } })),

  // ---- connection
  setConnectionStatus: (status) =>
    set((st) => ({ connection: { ...st.connection, status } })),
  setLastError: (lastError) => set((st) => ({ connection: { ...st.connection, lastError } })),
  setClockOffset: (clockOffsetMs) =>
    set((st) => ({ connection: { ...st.connection, clockOffsetMs } })),
  applyEventBudgetExceeded: (message = 'Too many events. Slow down.') =>
    set((st) => ({
      connection: { ...st.connection, lastError: { code: 'event_budget_exceeded', message } },
    })),
}));

/** Reset all state to the initial values (tests, logout). */
export function resetStore(): void {
  useAppStore.setState({
    session: initialSession(),
    room: initialRoom(),
    match: initialMatch(),
    matchmaking: initialMatchmaking(),
    connection: initialConnection(),
  });
}

/** Elapsed search time in ms from server timestamps, independent of the local clock offset. */
export function searchElapsedMs(
  m: Pick<MatchmakingSliceState, 'searchingSinceMs' | 'serverTimeMs' | 'receivedAtMs'>,
  nowLocalMs: number = Date.now(),
): number {
  if (m.searchingSinceMs === null || m.serverTimeMs === null || m.receivedAtMs === null) return 0;
  return Math.max(0, m.serverTimeMs - m.searchingSinceMs + (nowLocalMs - m.receivedAtMs));
}

// ---------------------------------------------------------------- selectors

/**
 * Screens driven by server state (Req 31.4). Shop and statistics are
 * user-navigated routes and are not part of this derivation.
 */
export type Screen =
  | 'username_entry'
  | 'landing'
  | 'searching'
  | 'match_found'
  | 'lobby'
  | 'arena'
  | 'results';

export function currentScreen(
  state: Pick<AppState, 'session' | 'room'> &
    Partial<Pick<AppState, 'match' | 'matchmaking'>>,
): Screen {
  if (state.session.playerId === null) return 'username_entry';
  const mm = state.matchmaking?.status ?? 'idle';
  if (state.room.roomCode === null || state.room.roomState === null) {
    // match_found precedes the room_state of the matchmade room.
    if (mm === 'matched') return 'match_found';
    return mm === 'searching' ? 'searching' : 'landing';
  }
  switch (state.room.roomState) {
    case 'LOBBY':
      return mm === 'matched' ? 'match_found' : 'lobby';
    case 'COUNTDOWN':
    case 'RACING':
      return 'arena';
    case 'FINISHED':
      return 'results';
  }
}

export const selectHostId = (s: Pick<AppState, 'room'>): string | null =>
  s.room.members.find((m) => m.host)?.player_id ?? null;

export const selectIsHost = (s: Pick<AppState, 'room' | 'session'>): boolean =>
  s.session.playerId !== null && selectHostId(s) === s.session.playerId;

export const selectOwnReady = (s: Pick<AppState, 'room' | 'session'>): boolean =>
  s.room.members.find((m) => m.player_id === s.session.playerId)?.ready ?? false;
