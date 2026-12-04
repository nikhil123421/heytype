/**
 * Shared TypeScript mirror of the backend wire schemas (task 14.2).
 *
 * Field names are copied from the ACTUAL backend payloads, not the design
 * text. Sources:
 *  - app/realtime/broadcast.py            (server -> client views)
 *  - app/domain/typing_engine.py          (keystroke ack / rejection, Typed_Buffer)
 *  - app/domain/errors.py                 (rejection reason codes)
 *  - app/realtime/handlers_*.py, server.py (ack envelopes)
 *  - app/realtime/connection_lifecycle.py (reconnected_state, removed_from_room, room_lost)
 *  - app/api/*.py                         (HTTP bodies)
 *
 * Timestamps named *_time / *_deadline are epoch milliseconds from the
 * Game_Server wall clock. Pure types: no runtime code except constants.
 */

// ---------------------------------------------------------------- enums

export const POWERS = [
  'PHANTOM_FINGERS',
  'SHADOW_FLICKER',
  'SUDDEN_SHIFT',
  'DOUBLE_TAP_CURSE',
  'MIRROR_CURSE',
  'BACKSPACE_BAN',
  'EXORCISM',
  'IRON_WILL',
  'BLOOD_TAX',
  'ADRENALINE_RUSH',
  'INVERT_CURSE',
  'THE_WATCHER',
  'THE_VISITOR',
] as const;
export type Power = (typeof POWERS)[number];

/** Self_Powers need no target (Req 45.4). */
export const SELF_POWERS = ['EXORCISM', 'IRON_WILL', 'ADRENALINE_RUSH'] as const;
export type SelfPower = (typeof SELF_POWERS)[number];
export function isSelfPower(p: Power): p is SelfPower {
  return (SELF_POWERS as readonly string[]).includes(p);
}

/** Maximum number of Powers in a Loadout (Req 45.6). */
export const LOADOUT_MAX = 4;
export type RoomMode = 'MULTIPLAYER' | 'AI';
export type AiDifficulty = 'EASY' | 'MEDIUM' | 'HARD';
export const AI_DIFFICULTIES: readonly AiDifficulty[] = ['EASY', 'MEDIUM', 'HARD'];
export type RoomState = 'LOBBY' | 'COUNTDOWN' | 'RACING' | 'FINISHED';
export type MatchState = 'COUNTDOWN' | 'RACING' | 'FINISHED' | 'CANCELLED';
export type PlayerStatus = 'ACTIVE' | 'FINISHED' | 'DNF';
export type KeystrokeOutcome = 'APPLIED' | 'ARMED' | 'NO_OP';

export type RejectionReason =
  | 'NOT_MEMBER'
  | 'WRONG_MATCH'
  | 'MATCH_CLOSED'
  | 'NOT_RACING'
  | 'PLAYER_FINISHED'
  | 'PLAYER_DNF'
  | 'DUPLICATE_EVENT'
  | 'STALE_SEQUENCE'
  | 'SEQUENCE_GAP'
  | 'INVALID_KEY'
  | 'RATE_LIMITED';

export type ActivationRejectionReason =
  | 'NOT_MEMBER'
  | 'WRONG_MATCH'
  | 'MATCH_CLOSED'
  | 'DUPLICATE_REQUEST'
  | 'RATE_LIMITED'
  | 'INVALID_POWER'
  | 'NOT_RACING'
  | 'CASTER_FINISHED'
  | 'CASTER_DNF'
  | 'INVALID_TARGET'
  | 'TARGET_UNAVAILABLE'
  | 'COOLDOWN'
  | 'NO_CHARGE'
  | 'ALREADY_ACTIVE'
  | 'NOT_IN_LOADOUT'
  | 'NO_ACTIVE_CURSE';

/** set_loadout error codes (plus 
ot_a_member / invalid_payload, Req 45.6, 45.41). */
export type LoadoutErrorCode = 'LOADOUT_INVALID' | 'NOT_IN_LOBBY' | 'not_a_member' | 'invalid_payload';

/** Room-level error codes (RoomError.code) returned in `{ok:false, error_code}` acks. */
export type RoomErrorCode =
  | 'room_not_found'
  | 'room_full'
  | 'match_in_progress'
  | 'already_in_room'
  | 'not_a_member'
  | 'invalid_room_state'
  | 'cannot_start_countdown'
  | 'rate_limited'
  | 'room_error';

// ------------------------------------------------------------ Typed_Buffer

/** `{c: "x"}` for a real character, `{c: null, phantom: true}` for a Phantom_Placeholder. */
export type TypedEntry = { c: string } | { c: null; phantom: true };
export type TypedBuffer = TypedEntry[];

export function isPhantom(e: TypedEntry): e is { c: null; phantom: true } {
  return e.c === null;
}

// ---------------------------------------------------------------- ack envelopes

export interface OkAck {
  ok: true;
}
/** Uniform error ack of `server.err()`. */
export interface ErrAck {
  ok: false;
  error_code: string;
  message: string;
  room_code?: string;
}
/** Activation rejection (`handlers_power`): `reason` instead of error_code. */
export interface ActivationRejectedAck {
  ok: false;
  reason: ActivationRejectionReason;
  original?: unknown;
}
export interface ActivationOkAck {
  ok: true;
  power: Power;
  /** Omitted for Self_Powers. */
  target_player_id?: string;
  start_time: number;
  expiry_time: number;
  charges: number;
  /** EXORCISM: number of Curses cleansed. */
  cleansed?: number;
  /** True when the target's Ward absorbed the Curse. */
  blocked?: boolean;
}
export type ActivationAck = ActivationOkAck | ActivationRejectedAck;

/** Ack of set_loadout. */
export type SetLoadoutAck = (OkAck & { loadout: Power[] }) | (ErrAck & { error_code: LoadoutErrorCode });

// ---------------------------------------------------------------- room views

export interface Member {
  player_id: string;
  username: string;
  ready: boolean;
  host: boolean;
  connected: boolean;
  /** True for the AI opponent. */
  is_bot?: boolean;
  /** True for a guest (unsaved) account. */
  is_guest?: boolean;
}

/** `room_state` event, and the body of create_room / join_room acks (plus `ok`). */
export interface RoomStateView {
  room_code: string;
  room_state: RoomState;
  members: Member[];
  current_match_id: string | null;
  /** True for a Room created by public matchmaking (Req 42.15, 42.17). */
  matchmade: boolean;
  mode?: RoomMode;
  ai_difficulty?: AiDifficulty | null;
}
export type RoomAck = (OkAck & RoomStateView) | ErrAck;

export interface RoomReturnedToLobbyView {
  room_code: string;
  members: Member[];
}

export interface MatchCountdownView {
  match_id: string;
  /** In a timed Match this is the whole Text_Stream (Req 43.2). */
  passage_text: string;
  countdown_deadline: number | null;
  server_time: number;
  /** Match_Duration in seconds (120 by default); absent from pre-timed servers. */
  match_duration_seconds?: number | null;
  mode?: RoomMode;
  ai_difficulty?: AiDifficulty | null;
}
export interface MatchStartedView {
  match_id: string;
  start_time: number | null;
  /** Epoch ms of the Match_Deadline (Req 43.1). */
  deadline_time?: number | null;
}
export interface CountdownCancelledView {
  reason: string;
}

// ---------------------------------------------------------------- match views

export interface PlayerProgress {
  player_id: string;
  /** Correct_Chars (Req 43.15); progress is the percent of the stream length. */
  correct_chars?: number;
  progress: number;
  wpm: number;
  accuracy: number;
  status: PlayerStatus;
  /** Present when the server could resolve room membership. */
  connected?: boolean;
  is_bot?: boolean;
  /** True for a guest (unsaved) account. */
  is_guest?: boolean;
}
export interface ProgressUpdateView {
  players: PlayerProgress[];
}

export interface WinnerDeclaredView {
  player_id: string;
}
export interface PlayerConnectionView {
  player_id: string;
}

export interface EffectView {
  power: Power;
  caster_id: string;
  target_id: string;
  start_time: number;
  expiry_time: number;
  /** effect_expired only. */
  reason?: 'expired' | 'cleansed';
}

/** power_blocked: sent to the attacker and the warded target only. */
export interface PowerBlockedView {
  power: Power;
  caster_id: string;
  target_id: string;
  reason: 'blocked';
}

/** IRON_WILL Ward on the local player (Req 45.23). */
export interface WardView {
  power: 'IRON_WILL';
  caster_id: string;
  start_time: number;
  expiry_time: number;
  remaining_seconds?: number;
}
export interface WardEndedView {
  power: Power;
  caster_id: string;
  reason: 'expired';
}
/** loadout_snapshot: the Loadout frozen at match start (Req 45.9). */
export interface LoadoutSnapshotView {
  match_id: string;
  loadout_snapshot: Power[];
}
/** Effect inside reconnected_state; also carries remaining duration (Req 17.7). */
export interface EffectWithRemaining extends EffectView {
  remaining_seconds?: number;
}

/** Recipient-private part of a snapshot (own Typed_Buffer only, Req 33.4). */
export interface OwnStateView {
  typed_buffer: TypedBuffer;
  correct_prefix_len: number;
  armed_character: string | null;
  last_consumed_sequence: number;
}

/** `broadcast.match_state_for_recipient`. */
export interface MatchSnapshot {
  room_code: string;
  room_state: RoomState;
  match_id: string;
  match_state: MatchState;
  passage_text: string;
  start_time: number | null;
  /** Timed Matches only (Req 43); null/absent otherwise. */
  deadline_time?: number | null;
  match_duration_seconds?: number | null;
  members: Member[];
  players: PlayerProgress[];
  effects: EffectWithRemaining[];
  you: OwnStateView;
  /** Own only; sorted indices whose expected char is uppercase (Req 45.17). */
  shifted_positions?: number[];
  ward?: WardView | null;
  loadout_snapshot?: Power[];
}

export interface MatchResultRow {
  player_id: string;
  rank: number;
  result: 'FINISHED' | 'DNF';
  /** Net_Score (Req 43.16); same value as score. */
  wpm?: number | null;
  score?: number | null;
  correct_chars?: number | null;
  accuracy?: number | null;
  progress?: number;
  is_bot?: boolean;
  /** True for a guest (unsaved) account. */
  is_guest?: boolean;
  /** null until the background payment completes. */
  coins_granted?: number | null;
  /** True when the hourly Reward_Cap truncated any reward; null until payment completes. */
  coins_capped?: boolean | null;
}
export interface MatchResultsView {
  match_id: string;
  winner_id: string | null;
  match_duration_seconds?: number | null;
  mode?: RoomMode;
  ai_difficulty?: AiDifficulty | null;
  players: MatchResultRow[];
}

// ---------------------------------------------------------------- keystrokes

/**
 * Compact stand-in for the full Typed_Buffer in acks and rejections
 * (Req 43.16): its length, the last <= 64 entries and the CRC-32 digest of the
 * WHOLE buffer (see realtime/bufferDigest.ts).
 */
export interface BufferSummary {
  buffer_length: number;
  tail: TypedBuffer;
  buffer_digest: string;
}

export interface KeystrokeAck extends BufferSummary {
  event_id: string;
  sequence_number: number;
  outcome: KeystrokeOutcome;
  correct_prefix_len: number;
  armed_character: string | null;
  last_consumed_sequence: number;
  /** BLOOD_TAX: entries the server removed from the buffer by this keystroke. */
  removed_count?: number;
}

export interface KeystrokeRejection extends Partial<BufferSummary> {
  event_id: string;
  sequence_number: number;
  reason: RejectionReason;
  last_consumed_sequence: number;
  /**
   * buffer_length / tail / buffer_digest are present for DUPLICATE_EVENT,
   * STALE_SEQUENCE, SEQUENCE_GAP, INVALID_KEY, RATE_LIMITED.
   */
  /** SEQUENCE_GAP only. */
  expected_sequence?: number;
  /** DUPLICATE_EVENT only: the stored ack/rejection of the original Event_Id. */
  original_outcome?: Record<string, unknown>;
}
export type KeystrokeResponse = KeystrokeAck | KeystrokeRejection;

export function isKeystrokeAck(r: KeystrokeResponse): r is KeystrokeAck {
  return 'outcome' in r;
}

/** Client -> server payload; only these fields are ever read (Req 12.7). */
export interface KeystrokePayload {
  match_id: string;
  event_id: string;
  sequence_number: number;
  /** One printable ASCII char or "BACKSPACE". */
  key: string;
}

/** `resync` ack on success (error: ErrAck). */
export interface ResyncOk extends OkAck {
  match_id: string;
  room_state: RoomState;
  match_state: MatchState;
  typed_buffer: TypedBuffer;
  correct_prefix_len: number;
  last_consumed_sequence: number;
  armed_character: string | null;
  players: PlayerProgress[];
  effects: EffectWithRemaining[];
  deadline_time?: number | null;
  match_duration_seconds?: number | null;
  shifted_positions?: number[];
  ward?: WardView | null;
  loadout_snapshot?: Power[];
}
export type ResyncAck = ResyncOk | ErrAck;

export interface ActivatePowerPayload {
  match_id: string;
  activation_request_id: string;
  power: Power;
  /** Omitted for Self_Powers. */
  target_player_id?: string;
}

// ---------------------------------------------------------------- lifecycle events

/** `reconnected_state`: room view plus snapshot and (if FINISHED) results. */
export interface ReconnectedStateView extends RoomStateView {
  match: (Omit<MatchSnapshot, 'effects'> & { effects: EffectWithRemaining[] }) | null;
  results: MatchResultsView | null;
}
export interface RemovedFromRoomView {
  room_code: string;
  message: string;
  coin_balance: number | null;
  inventory: Inventory;
}
export interface RoomLostView {
  room_code: string;
  coin_balance: number | null;
  inventory: Inventory;
}
/** `event_budget_exceeded` payload (an ErrAck shape). */
export type EventBudgetExceededView = ErrAck;

// ---------------------------------------------------------------- HTTP (api/*.py)

export type Inventory = Partial<Record<Power, number>>;

/** `{error_code, message}` for every non-2xx HTTP response. */
export interface ApiErrorBody {
  error_code: string;
  message: string;
}

/** POST /api/register (201 includes player_token; 200 on token re-registration), GET /api/me. */
export interface PlayerProfileBody {
  player_id: string;
  username: string;
  coin_balance: number;
  inventory: Inventory;
  player_token?: string;
  account?: AccountKind;
}

export type AccountKind = 'guest' | 'google' | 'legacy';


export interface ShopItemBody {
  power: Power;
  name?: string;
  description: string;
  category?: string;
  target?: 'opponent' | 'self';
  duration_seconds: number;
  price: number;
}
/** GET /api/shop. */
export interface ShopBody {
  prices: Partial<Record<Power, number>>;
  durations: Partial<Record<Power, number>>;
  items: ShopItemBody[];
  coin_balance: number;
  inventory: Inventory;
}
/** GET /api/inventory. */
export interface InventoryBody {
  inventory: Inventory;
}

export interface PurchaseRequestBody {
  purchase_id: string;
  power: Power;
  quantity: number;
}
/** POST /api/purchases and the Socket.IO `purchase` ack (the latter adds ok:true). */
export interface PurchaseBody {
  coin_balance: number;
  inventory: Inventory;
  replayed: boolean;
  capped?: boolean;
}
export type PurchaseAck = (OkAck & PurchaseBody) | ErrAck;

/** GET /api/stats. */
export interface StatsBody {
  matches_played: number;
  wins: number;
  win_rate: number;
  best_wpm: number;
  average_wpm: number;
  average_accuracy: number;
  total_coins_earned: number;
  ai_matches_played?: number;
  ai_wins?: number;
}
export interface MatchHistoryEntry {
  match_id: string;
  date: string;
  placement: number;
  wpm: number | null;
  accuracy: number | null;
  player_count: number;
  coins_granted: number;
  result: string;
  mode?: RoomMode;
  ai_difficulty?: AiDifficulty | null;
}
/** GET /api/matches. */
export interface MatchesBody {
  matches: MatchHistoryEntry[];
}

// ---------------------------------------------------------------- matchmaking (Req 42)

export type SearchStatus = 'SEARCHING' | 'IDLE';
export type SearchReason = 'cancelled' | 'not_searching' | 'opponent_left';

/** `match_search_status` event (matchmaking_service._emit_status). */
export interface SearchStatusView {
  status: SearchStatus;
  searching_since_ms: number | null;
  server_time_ms: number;
  reason: SearchReason | null;
}

/** `match_found` event (room_service.create_matchmade_room). */
export interface MatchFoundView {
  room_code: string;
  opponent_username: string;
  match_found_delay_seconds: number;
  countdown_starts_at_ms: number;
  server_time_ms: number;
}

/** Ack of `find_match` (success: matchmaking_service._ack; failure: ErrAck, codes already_in_room | rate_limited). */
export interface FindMatchOk extends OkAck {
  status: SearchStatus;
  searching_since_ms: number | null;
  server_time_ms: number;
}
export type FindMatchAck = FindMatchOk | ErrAck;
/** Ack of `cancel_match_search`. */
export type CancelMatchAck = (OkAck & { status: 'IDLE' }) | ErrAck;

/** Ack of start_ai_match: success {ok:true, room_id}; failure ErrAck-like (already_in_room | searching | invalid_payload | ...). */
export type StartAiMatchAck = (OkAck & { room_id: string }) | (Omit<ErrAck, 'message'> & { message?: string });
