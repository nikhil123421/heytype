/**
 * Socket.IO client (task 14.3).
 *
 * - websocket-only transport (no polling fallback)
 * - Player_Token in the handshake `auth` payload, never in the URL (Req 35.4),
 *   with the last known room_code / match_id so the server can answer a
 *   reconnect with `reconnected_state`, `removed_from_room` or `room_lost`
 *   (Req 24, 39.2). `auth` is a function, so each reconnect attempt sends the
 *   latest values.
 * - automatic reconnection; the store's connection status flips to
 *   `reconnecting` as soon as the channel drops (Req 31.9).
 */
import { io, type Socket } from 'socket.io-client';
import { config } from '../config';
import { useAppStore } from '../state/store';
import type {
  ActivatePowerPayload,
  ActivationAck,
  ErrAck,
  KeystrokePayload,
  KeystrokeResponse,
  OkAck,
  PurchaseAck,
  Power,
  PurchaseRequestBody,
  ResyncAck,
  RoomAck,
  SetLoadoutAck,
  AiDifficulty,
  StartAiMatchAck,
} from '../types/domain';
import { bindEventHandlers } from './eventHandlers';

export const DEFAULT_ACK_TIMEOUT_MS = 5000;

export class AckTimeoutError extends Error {
  readonly event: string;
  constructor(event: string, timeoutMs: number) {
    super(`No acknowledgement for "${event}" within ${timeoutMs} ms`);
    this.name = 'AckTimeoutError';
    this.event = event;
  }
}

export class NotConnectedError extends Error {
  constructor(event: string) {
    super(`Cannot send "${event}": not connected`);
    this.name = 'NotConnectedError';
  }
}

export interface SocketAuth {
  player_token?: string;
  room_code?: string;
  match_id?: string;
}

/** Handshake auth from the current store state. */
export function buildAuth(state = useAppStore.getState()): SocketAuth {
  const auth: SocketAuth = {};
  if (state.session.playerToken) auth.player_token = state.session.playerToken;
  if (state.room.roomCode) auth.room_code = state.room.roomCode;
  const matchId = state.match.matchId ?? state.room.currentMatchId;
  if (matchId) auth.match_id = matchId;
  return auth;
}

export interface SocketClientOptions {
  url?: string;
  /** Injectable for tests. */
  ioFactory?: typeof io;
  ackTimeoutMs?: number;
}

export class SocketClient {
  readonly socket: Socket;
  private readonly ackTimeoutMs: number;
  private unbind: (() => void) | null = null;

  constructor(opts: SocketClientOptions = {}) {
    const factory = opts.ioFactory ?? io;
    this.ackTimeoutMs = opts.ackTimeoutMs ?? DEFAULT_ACK_TIMEOUT_MS;
    this.socket = factory(opts.url ?? config.socketUrl, {
      autoConnect: false,
      transports: ['websocket'],
      upgrade: false,
      reconnection: true,
      reconnectionAttempts: Infinity,
      reconnectionDelay: 500,
      reconnectionDelayMax: 5000,
      auth: (cb: (data: object) => void) => cb(buildAuth()),
    });
    this.wireStatus();
  }

  private wireStatus(): void {
    const set = (s: 'connected' | 'reconnecting' | 'disconnected') =>
      useAppStore.getState().setConnectionStatus(s);

    this.socket.on('connect', () => set('connected'));
    this.socket.on('disconnect', (reason: string) => {
      // A deliberate close by us stays disconnected; the server's close
      // (displaced channel, budget abuse) is not retried by socket.io, so the
      // user is shown as disconnected too. Everything else is retried.
      if (reason === 'io client disconnect' || reason === 'io server disconnect') set('disconnected');
      else set('reconnecting');
    });
    this.socket.on('connect_error', () => {
      // Handshake refused (bad token) or network failure. socket.io keeps
      // retrying only network failures.
      set(this.socket.active ? 'reconnecting' : 'disconnected');
    });
    this.socket.io.on('reconnect_attempt', () => set('reconnecting'));
  }

  /** Connect and bind server events to the store. */
  connect(): void {
    if (!this.unbind) this.unbind = bindEventHandlers(this.socket);
    if (!this.socket.connected) this.socket.connect();
  }

  disconnect(): void {
    this.unbind?.();
    this.unbind = null;
    this.socket.disconnect();
    useAppStore.getState().setConnectionStatus('disconnected');
  }

  /** Emit with an acknowledgement and a timeout. */
  emitAck<T>(event: string, payload?: unknown, timeoutMs: number = this.ackTimeoutMs): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      if (!this.socket.connected) {
        reject(new NotConnectedError(event));
        return;
      }
      const timer = setTimeout(() => reject(new AckTimeoutError(event, timeoutMs)), timeoutMs);
      const ack = (res: T) => {
        clearTimeout(timer);
        resolve(res);
      };
      if (payload === undefined) this.socket.emit(event, ack);
      else this.socket.emit(event, payload, ack);
    });
  }

  // ---- room (the room_state broadcast also arrives; applying the ack is idempotent)

  async createRoom(): Promise<RoomAck> {
    const ack = await this.emitAck<RoomAck>('create_room', {});
    if (ack.ok) {
      useAppStore.getState().applyRoomState(ack);
      const st = useAppStore.getState().session;
      const chosen = st.loadout.filter((p) => (st.inventory[p] ?? 0) > 0);
      if (chosen.length > 0) void this.setLoadout(chosen).catch(() => {});
    }
    return ack;
  }

  async joinRoom(roomCode: string): Promise<RoomAck> {
    const ack = await this.emitAck<RoomAck>('join_room', { room_code: roomCode.trim().toUpperCase() });
    if (ack.ok) {
      useAppStore.getState().applyRoomState(ack);
      const st = useAppStore.getState().session;
      const chosen = st.loadout.filter((p) => (st.inventory[p] ?? 0) > 0);
      if (chosen.length > 0) void this.setLoadout(chosen).catch(() => {});
    }
    return ack;
  }

  async leaveRoom(): Promise<OkAck | ErrAck> {
    const ack = await this.emitAck<OkAck | ErrAck>('leave_room', {});
    if (ack.ok) useAppStore.getState().leaveLocalRoom();
    return ack;
  }

  /** Play vs AI: the server creates the room with a bot and starts the countdown (no lobby). */
  startAiMatch(difficulty: AiDifficulty): Promise<StartAiMatchAck> {
    const st = useAppStore.getState().session;
    const chosen = st.loadout.filter((p) => (st.inventory[p] ?? 0) > 0);
    return this.emitAck<StartAiMatchAck>(
      'start_ai_match',
      chosen.length > 0 ? { difficulty, loadout: chosen } : { difficulty },
    );
  }

  toggleReady(ready: boolean): Promise<OkAck | ErrAck> {
    return this.emitAck('toggle_ready', { ready });
  }

  requestRematch(): Promise<OkAck | ErrAck> {
    return this.emitAck('request_rematch', {});
  }

  // ---- match

  /** Only the five Keystroke fields are sent (Req 12.7). */
  keystroke(p: KeystrokePayload, timeoutMs?: number): Promise<KeystrokeResponse> {
    const payload: KeystrokePayload = {
      match_id: p.match_id,
      event_id: p.event_id,
      sequence_number: p.sequence_number,
      key: p.key,
    };
    return this.emitAck('keystroke', payload, timeoutMs);
  }

  resync(matchId: string): Promise<ResyncAck> {
    return this.emitAck('resync', { match_id: matchId });
  }

  // ---- power / shop

  activatePower(p: ActivatePowerPayload): Promise<ActivationAck | ErrAck> {
    return this.emitAck('activate_power', {
      match_id: p.match_id,
      activation_request_id: p.activation_request_id,
      power: p.power,
      // Self_Powers carry no target (Req 45.4).
      ...(p.target_player_id !== undefined ? { target_player_id: p.target_player_id } : {}),
    });
  }

  /** Lobby only; the server answers with the stored Loadout or a themed error code (Req 45.6, 45.41). */
  async setLoadout(powers: readonly Power[]): Promise<SetLoadoutAck> {
    const ack = await this.emitAck<SetLoadoutAck>('set_loadout', { powers: [...powers] });
    if (ack.ok) useAppStore.getState().applyLoadout(ack.loadout);
    return ack;
  }

  async purchase(body: PurchaseRequestBody): Promise<PurchaseAck> {
    const ack = await this.emitAck<PurchaseAck>('purchase', body);
    if (ack.ok) useAppStore.getState().applyBalances(ack);
    return ack;
  }

  // ---- clock

  /** Server epoch ms from the `time_sync` event; usable as `ClockSyncDeps.ping`. */
  async timeSync(): Promise<number> {
    const res = await this.emitAck<{ ok: boolean; server_time_ms?: number }>('time_sync', {});
    if (!res.ok || typeof res.server_time_ms !== 'number') throw new Error('time_sync failed');
    return res.server_time_ms;
  }
}

let singleton: SocketClient | null = null;

/** Shared app-wide client (created lazily so importing this module opens nothing). */
export function getSocketClient(): SocketClient {
  if (!singleton) singleton = new SocketClient();
  return singleton;
}

/** Test helper. */
export function resetSocketClient(): void {
  singleton?.disconnect();
  singleton = null;
}
