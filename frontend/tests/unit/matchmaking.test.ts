import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { bindEventHandlers } from '../../src/realtime/eventHandlers';
import { cancelMatchSearch, findMatch } from '../../src/realtime/matchmaking';
import { currentScreen, resetStore, searchElapsedMs, useAppStore } from '../../src/state/store';
import type { Member } from '../../src/types/domain';

const st = () => useAppStore.getState();
const screen = () => currentScreen(st());
const members: Member[] = [
  { player_id: 'me', username: 'alice', ready: false, host: true, connected: true },
  { player_id: 'op', username: 'bob', ready: false, host: false, connected: true },
];
const searching = (since = 1000, now = 1500, reason: any = null) =>
  st().applySearchStatus({ status: 'SEARCHING', searching_since_ms: since, server_time_ms: now, reason });
const found = () =>
  st().applyMatchFound({
    room_code: 'ABCDEF',
    opponent_username: 'bob',
    match_found_delay_seconds: 2,
    countdown_starts_at_ms: 9000,
    server_time_ms: 7000,
  });
const roomState = (room_state: any = 'LOBBY') =>
  st().applyRoomState({ room_code: 'ABCDEF', room_state, members, current_match_id: null });

beforeEach(() => {
  resetStore();
  st().setSession({ player_id: 'me', username: 'alice', coin_balance: 0, inventory: {} }, 't');
});
afterEach(() => vi.useRealTimers());

describe('matchmaking slice', () => {
  it('starts idle on the landing screen', () => {
    expect(st().matchmaking.status).toBe('idle');
    expect(screen()).toBe('landing');
  });

  it('setSearchRequested is optimistic and a no-op when not idle', () => {
    st().setSearchRequested();
    expect(st().matchmaking.status).toBe('searching');
    expect(screen()).toBe('searching');
    found();
    st().setSearchRequested();
    expect(st().matchmaking.status).toBe('matched');
  });

  it('SEARCHING stores server timestamps and elapsed time is offset-free', () => {
    vi.useFakeTimers();
    vi.setSystemTime(100_000);
    searching(1000, 4000);
    expect(st().matchmaking.searchingSinceMs).toBe(1000);
    expect(searchElapsedMs(st().matchmaking, 100_000)).toBe(3000);
    expect(searchElapsedMs(st().matchmaking, 102_000)).toBe(5000);
    expect(searchElapsedMs({ searchingSinceMs: null, serverTimeMs: null, receivedAtMs: null })).toBe(0);
  });

  it('cancelled IDLE returns to landing without a notice', () => {
    searching();
    st().applySearchStatus({ status: 'IDLE', searching_since_ms: null, server_time_ms: 2, reason: 'cancelled' });
    expect(st().matchmaking.status).toBe('idle');
    expect(st().matchmaking.lastReason).toBe('cancelled');
    expect(st().matchmaking.notice).toBeNull();
    expect(screen()).toBe('landing');
  });

  it('IDLE not_searching while searching returns to landing with a notice', () => {
    searching();
    st().applySearchStatus({ status: 'IDLE', searching_since_ms: null, server_time_ms: 2, reason: 'not_searching' });
    expect(screen()).toBe('landing');
    expect(st().matchmaking.notice).toBe('search_lost');
    st().dismissMatchmakingNotice();
    expect(st().matchmaking.notice).toBeNull();
  });

  it('IDLE not_searching while idle sets no notice', () => {
    st().applySearchStatus({ status: 'IDLE', searching_since_ms: null, server_time_ms: 2, reason: 'not_searching' });
    expect(st().matchmaking.notice).toBeNull();
  });

  it('match_found is authoritative over a local cancel and later IDLE', () => {
    searching();
    found();
    st().applySearchStatus({ status: 'IDLE', searching_since_ms: null, server_time_ms: 8, reason: 'cancelled' });
    expect(st().matchmaking.status).toBe('matched');
    expect(st().matchmaking.found).toMatchObject({
      roomCode: 'ABCDEF',
      opponentUsername: 'bob',
      delaySeconds: 2,
      countdownStartsAtMs: 9000,
    });
  });

  it('match_found overrides an idle (already cancelled) client', () => {
    found();
    expect(st().matchmaking.status).toBe('matched');
  });

  it('screens: searching -> match_found -> arena', () => {
    st().setSearchRequested();
    expect(screen()).toBe('searching');
    searching();
    expect(screen()).toBe('searching');
    found();
    expect(screen()).toBe('match_found'); // before room_state
    roomState('LOBBY');
    expect(screen()).toBe('match_found'); // room in LOBBY during the delay
    st().applyMatchCountdown({
      match_id: 'm1',
      passage_text: 'abc',
      countdown_deadline: 12000,
      server_time: 9000,
    });
    expect(screen()).toBe('arena');
    expect(st().matchmaking.status).toBe('idle');
  });

  it('room_state outside LOBBY clears matchmaking (e.g. reconnect into RACING)', () => {
    found();
    roomState('RACING');
    expect(st().matchmaking.status).toBe('idle');
    expect(screen()).toBe('arena');
  });

  it('opponent_left re-queues: stays searching with the reason and drops the deleted room', () => {
    searching();
    found();
    roomState('LOBBY');
    searching(1000, 6000, 'opponent_left');
    expect(st().matchmaking.status).toBe('searching');
    expect(st().matchmaking.lastReason).toBe('opponent_left');
    expect(st().matchmaking.found).toBeNull();
    expect(st().room.roomCode).toBeNull();
    expect(screen()).toBe('searching');
  });

  it('leaving a room clears matchmaking but keeps a notice', () => {
    found();
    roomState('LOBBY');
    st().leaveLocalRoom();
    expect(st().matchmaking.status).toBe('idle');
    expect(screen()).toBe('landing');
  });

  it('room_lost, removed_from_room, returned_to_lobby clear matchmaking', () => {
    found();
    st().applyRoomLost({ room_code: 'ABCDEF', coin_balance: 1, inventory: {} });
    expect(st().matchmaking.status).toBe('idle');
    found();
    st().applyRemovedFromRoom({ room_code: 'ABCDEF', message: 'x', coin_balance: 1, inventory: {} });
    expect(st().matchmaking.status).toBe('idle');
    found();
    st().applyRoomReturnedToLobby({ room_code: 'ABCDEF', members });
    expect(st().matchmaking.status).toBe('idle');
    expect(screen()).toBe('lobby');
  });

  it('clearMatchmaking and clearSession reset the slice', () => {
    searching();
    st().clearMatchmaking();
    expect(st().matchmaking.status).toBe('idle');
    found();
    st().clearSession();
    expect(st().matchmaking.status).toBe('idle');
  });

  it('is bound to the socket events', () => {
    const map = new Map<string, (p: any) => void>();
    bindEventHandlers({ on: (e: string, f: any) => void map.set(e, f), off: () => {} } as any);
    map.get('match_search_status')!({ status: 'SEARCHING', searching_since_ms: 1, server_time_ms: 2, reason: null });
    expect(st().matchmaking.status).toBe('searching');
    map.get('match_found')!({
      room_code: 'ABCDEF',
      opponent_username: 'bob',
      match_found_delay_seconds: 2,
      countdown_starts_at_ms: 3,
      server_time_ms: 2,
    });
    expect(screen()).toBe('match_found');
  });
});

describe('emit helpers', () => {
  const client = (ack: unknown) => ({ emitAck: vi.fn().mockResolvedValue(ack) }) as any;

  it('findMatch applies the SEARCHING ack', async () => {
    const c = client({ ok: true, status: 'SEARCHING', searching_since_ms: 10, server_time_ms: 20 });
    await findMatch(c);
    expect(c.emitAck).toHaveBeenCalledWith('find_match', {});
    expect(st().matchmaking).toMatchObject({ status: 'searching', searchingSinceMs: 10, serverTimeMs: 20 });
  });

  it('a SEARCHING ack arriving after match_found and room_state keeps the match', async () => {
    const c = {
      emitAck: vi.fn().mockImplementation(async () => {
        found();
        roomState('LOBBY');
        return { ok: true, status: 'SEARCHING', searching_since_ms: 10, server_time_ms: 20 };
      }),
    } as any;
    await findMatch(c);
    expect(st().matchmaking.status).toBe('matched');
    expect(st().room.roomCode).toBe('ABCDEF');
    expect(screen()).toBe('match_found');
  });

  it.each(['already_in_room', 'rate_limited'])('findMatch surfaces %s and leaves searching', async (code) => {
    await findMatch(client({ ok: false, error_code: code, message: 'no', room_code: 'ZZ' }));
    expect(st().matchmaking.status).toBe('idle');
    expect(st().connection.lastError).toEqual({ code, message: 'no' });
  });

  it('findMatch already_searching keeps the searching state', async () => {
    await findMatch(client({ ok: false, error_code: 'already_searching', message: 'busy' }));
    expect(st().matchmaking.status).toBe('searching');
    expect(st().connection.lastError?.code).toBe('already_searching');
  });

  it('findMatch drops the optimistic state when no ack arrives', async () => {
    const c = { emitAck: vi.fn().mockRejectedValue(new Error('timeout')) } as any;
    await expect(findMatch(c)).rejects.toThrow('timeout');
    expect(st().matchmaking.status).toBe('idle');
  });

  it('cancelMatchSearch returns to idle on ack', async () => {
    searching();
    const c = client({ ok: true, status: 'IDLE' });
    await cancelMatchSearch(c);
    expect(c.emitAck).toHaveBeenCalledWith('cancel_match_search', {});
    expect(st().matchmaking.status).toBe('idle');
    expect(st().matchmaking.lastReason).toBe('cancelled');
  });

  it('cancel ack arriving after match_found does not undo the match', async () => {
    searching();
    found();
    await cancelMatchSearch(client({ ok: true, status: 'IDLE' }));
    expect(st().matchmaking.status).toBe('matched');
    expect(screen()).toBe('match_found');
  });

  it('cancel rate_limited is surfaced and search continues', async () => {
    searching();
    await cancelMatchSearch(client({ ok: false, error_code: 'rate_limited', message: 'slow' }));
    expect(st().matchmaking.status).toBe('searching');
    expect(st().connection.lastError?.code).toBe('rate_limited');
  });
});
