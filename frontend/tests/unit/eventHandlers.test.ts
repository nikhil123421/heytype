import { beforeEach, describe, expect, it, vi } from 'vitest';
import { bindEventHandlers } from '../../src/realtime/eventHandlers';
import { currentScreen, resetStore, useAppStore } from '../../src/state/store';

function fakeSocket() {
  const map = new Map<string, (p: any) => void>();
  return {
    on: (ev: string, fn: (p: any) => void) => void map.set(ev, fn),
    off: (ev: string) => void map.delete(ev),
    map,
  } as any;
}

const EVENTS: Array<[string, string, any, any[]?]> = [
  ['room_state', 'applyRoomState', { room_code: 'A' }],
  ['match_countdown', 'applyMatchCountdown', { match_id: 'm' }],
  ['countdown_cancelled', 'applyCountdownCancelled', { reason: 'r' }],
  ['match_started', 'applyMatchStarted', { match_id: 'm', start_time: 1 }],
  ['progress_update', 'applyProgressUpdate', { players: [] }],
  ['winner_declared', 'applyWinnerDeclared', { player_id: 'p' }],
  ['match_results', 'applyMatchResults', { match_id: 'm', winner_id: null, players: [] }],
  ['room_returned_to_lobby', 'applyRoomReturnedToLobby', { room_code: 'A', members: [] }],
  ['effect_started', 'applyEffectStarted', { power: 'MIRROR_CURSE' }],
  ['effect_expired', 'applyEffectExpired', { power: 'MIRROR_CURSE' }],
  ['player_disconnected', 'applyPlayerConnection', { player_id: 'p' }, [false]],
  ['player_reconnected', 'applyPlayerConnection', { player_id: 'p' }, [true]],
  ['reconnected_state', 'applyReconnectedState', { room_code: 'A' }],
  ['removed_from_room', 'applyRemovedFromRoom', { room_code: 'A', message: 'm' }],
  ['room_lost', 'applyRoomLost', { room_code: 'A' }],
  ['match_search_status', 'applySearchStatus', { status: 'IDLE' }],
  ['match_found', 'applyMatchFound', { room_code: 'A' }],
  ['loadout_snapshot', 'applyLoadoutSnapshot', { match_id: 'm', loadout_snapshot: ['EXORCISM'] }],
  ['power_blocked', 'applyPowerBlocked', { power: 'MIRROR_CURSE', caster_id: 'a', target_id: 'b', reason: 'blocked' }],
  ['ward_started', 'applyWardStarted', { power: 'IRON_WILL', caster_id: 'a', start_time: 1, expiry_time: 2 }],
  ['ward_ended', 'applyWardEnded', { power: 'IRON_WILL', caster_id: 'a', reason: 'expired' }],
];

describe('bindEventHandlers', () => {
  beforeEach(() => resetStore());

  it.each(EVENTS)('%s calls %s', (event, action, payload, extra = []) => {
    const socket = fakeSocket();
    const spy = vi.fn();
    const store = { getState: () => ({ [action]: spy }) } as any;
    bindEventHandlers(socket, store);
    socket.map.get(event)(payload);
    expect(spy).toHaveBeenCalledWith(payload, ...extra);
  });

  it('event_budget_exceeded passes the message', () => {
    const socket = fakeSocket();
    const spy = vi.fn();
    bindEventHandlers(socket, { getState: () => ({ applyEventBudgetExceeded: spy }) } as any);
    socket.map.get('event_budget_exceeded')({ ok: false, error_code: 'x', message: 'slow' });
    expect(spy).toHaveBeenCalledWith('slow');
  });

  it('binds all 22 events and unbinds them', () => {
    const socket = fakeSocket();
    const off = bindEventHandlers(socket);
    expect(socket.map.size).toBe(22);
    off();
    expect(socket.map.size).toBe(0);
  });

  it('room_lost and removed_from_room return to the landing screen', () => {
    useAppStore.setState({
      session: { ...useAppStore.getState().session, playerId: 'me' },
      room: { roomCode: 'A', roomState: 'LOBBY', members: [], currentMatchId: null, matchmade: false },
    });
    const socket = fakeSocket();
    bindEventHandlers(socket);
    expect(currentScreen(useAppStore.getState())).toBe('lobby');
    socket.map.get('room_lost')({ room_code: 'A', coin_balance: 7, inventory: { MIRROR_CURSE: 1 } });
    expect(currentScreen(useAppStore.getState())).toBe('landing');
    expect(useAppStore.getState().session.coinBalance).toBe(7);

    useAppStore.setState({ room: { roomCode: 'B', roomState: 'RACING', members: [], currentMatchId: 'm', matchmade: false } });
    socket.map.get('removed_from_room')({ room_code: 'B', message: 'gone', coin_balance: 9, inventory: {} });
    expect(currentScreen(useAppStore.getState())).toBe('landing');
  });
});
