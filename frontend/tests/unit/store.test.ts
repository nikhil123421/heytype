import { summaryOf } from '../helpers/bufferSummary';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  currentScreen,
  resetStore,
  selectHostId,
  useAppStore,
} from '../../src/state/store';
import { isKeystrokeAck, isPhantom } from '../../src/types/domain';
import type {
  EffectView,
  Member,
  ReconnectedStateView,
  RoomState,
} from '../../src/types/domain';

const st = () => useAppStore.getState();

const members: Member[] = [
  { player_id: 'p1', username: 'alice', ready: false, host: true, connected: true },
  { player_id: 'p2', username: 'bob', ready: true, host: false, connected: true },
];

function login() {
  st().setSession({
    player_id: 'p1',
    username: 'alice',
    coin_balance: 100,
    inventory: { MIRROR_CURSE: 2 },
    player_token: 'tok',
  });
}

const effect: EffectView = {
  power: 'SHADOW_FLICKER',
  caster_id: 'p2',
  target_id: 'p1',
  start_time: 1000,
  expiry_time: 6000,
};

beforeEach(() => resetStore());

describe('session', () => {
  it('setSession stores identity and token; balances/inventory are replaced', () => {
    login();
    expect(st().session).toMatchObject({
      playerId: 'p1',
      username: 'alice',
      playerToken: 'tok',
      coinBalance: 100,
    });
    st().applyBalances({ coin_balance: 40, inventory: { DOUBLE_TAP_CURSE: 1 } });
    expect(st().session.coinBalance).toBe(40);
    expect(st().session.inventory).toEqual({ DOUBLE_TAP_CURSE: 1 }); // replaced, not merged
  });

  it('null balance keeps the previous value', () => {
    login();
    st().applyBalances({ coin_balance: null, inventory: {} });
    expect(st().session.coinBalance).toBe(100);
    expect(st().session.inventory).toEqual({});
  });
});

describe('room and match events', () => {
  beforeEach(login);

  it('applyRoomState sets room fields and host', () => {
    st().applyRoomState({
      room_code: 'ABC234',
      room_state: 'LOBBY',
      members,
      current_match_id: null,
    });
    expect(st().room.roomCode).toBe('ABC234');
    expect(selectHostId(st())).toBe('p1');
  });

  it('room.matchmade follows room_state and defaults to false', () => {
    st().applyRoomState({ room_code: 'ABC234', room_state: 'LOBBY', members, matchmade: true });
    expect(st().room.matchmade).toBe(true);
    st().applyRoomState({ room_code: 'ABC234', room_state: 'LOBBY', members });
    expect(st().room.matchmade).toBe(false);
    st().applyRoomLost({ room_code: 'ABC234', coin_balance: 1, inventory: {} });
    expect(st().room.matchmade).toBe(false);
  });
  it('countdown -> started -> cancelled lifecycle', () => {
    st().applyRoomState({ room_code: 'ABC234', room_state: 'LOBBY', members });
    st().applyMatchCountdown({
      match_id: 'm1',
      passage_text: 'hello',
      countdown_deadline: 5000,
      server_time: 2000,
    });
    expect(st().room.roomState).toBe('COUNTDOWN');
    expect(st().match).toMatchObject({ matchId: 'm1', passageText: 'hello', countdownDeadline: 5000 });
    st().applyMatchStarted({ match_id: 'm1', start_time: 5000 });
    expect(st().room.roomState).toBe('RACING');
    expect(st().match.startTime).toBe(5000);
    // another match's start is ignored
    st().applyMatchStarted({ match_id: 'other', start_time: 9 });
    expect(st().match.startTime).toBe(5000);
    st().applyCountdownCancelled({ reason: 'player left' });
    expect(st().room.roomState).toBe('LOBBY');
    expect(st().match.matchId).toBeNull();
    expect(st().match.cancelReason).toBe('player left');
  });

  it('room_state with no match in LOBBY clears match state', () => {
    st().applyMatchCountdown({ match_id: 'm1', passage_text: 'x', countdown_deadline: 1, server_time: 0 });
    st().applyRoomState({ room_code: 'ABC234', room_state: 'LOBBY', members, current_match_id: null });
    expect(st().match.matchId).toBeNull();
  });

  it('progress update, finish, winner and connection flags', () => {
    st().applyRoomState({ room_code: 'ABC234', room_state: 'RACING', members, current_match_id: 'm1' });
    st().applyProgressUpdate({
      players: [
        { player_id: 'p1', progress: 10, wpm: 20, accuracy: 100, status: 'ACTIVE' },
        { player_id: 'p2', progress: 50, wpm: 40, accuracy: 90, status: 'ACTIVE' },
      ],
    });
    st().applyWinnerDeclared({ player_id: 'p2' });
    st().applyProgressUpdate({
      players: [{ player_id: 'p2', progress: 100, wpm: 60, accuracy: 97, status: 'FINISHED' }],
    });
    expect(st().match.players.p2).toMatchObject({ status: 'FINISHED', progress: 100 });
    expect(st().match.winnerId).toBe('p2');
    st().applyPlayerConnection({ player_id: 'p2' }, false);
    expect(st().room.members.find((m) => m.player_id === 'p2')?.connected).toBe(false);
    expect(st().match.players.p2.connected).toBe(false);
  });

  it('applyMatchResults stores results, winner, FINISHED and clears effects', () => {
    st().applyRoomState({ room_code: 'ABC234', room_state: 'RACING', members, current_match_id: 'm1' });
    st().applyEffectStarted(effect);
    st().applyMatchResults({
      match_id: 'm1',
      winner_id: null,
      players: [{ player_id: 'p1', rank: 1, result: 'FINISHED', wpm: 50, accuracy: 99, coins_granted: null }],
    });
    expect(st().room.roomState).toBe('FINISHED');
    expect(st().match.matchState).toBe('FINISHED');
    expect(st().match.winnerId).toBeNull();
    expect(st().match.results?.players).toHaveLength(1);
    expect(st().match.effects).toEqual([]);
  });

  it('room_returned_to_lobby resets the match', () => {
    st().applyMatchCountdown({ match_id: 'm1', passage_text: 'x', countdown_deadline: 1, server_time: 0 });
    st().applyRoomReturnedToLobby({ room_code: 'ABC234', members });
    expect(st().room.roomState).toBe('LOBBY');
    expect(st().match.matchId).toBeNull();
  });
});

describe('keystroke ack / rejection', () => {
  const phantomBuf = [{ c: 'a' }, { c: null, phantom: true as const }];

  it('compact ack updates length, prefix, armed character and sequence (no buffer)', () => {
    st().applyAck({
      event_id: 'e1',
      sequence_number: 2,
      outcome: 'APPLIED',
      ...summaryOf(phantomBuf),
      correct_prefix_len: 1,
      armed_character: 'x',
      last_consumed_sequence: 2,
    });
    expect(st().match).toMatchObject({ bufferLength: 2, correctPrefixLen: 1, armedCharacter: 'x', lastConsumedSequence: 2 });
    expect(st().match.typedBuffer).toEqual([]); // full buffer only arrives with resync / snapshot
  });
  it('older ack is ignored', () => {
    st().applyAck({
      event_id: 'e2', sequence_number: 5, outcome: 'APPLIED',
      ...summaryOf([{ c: 'a' }]), correct_prefix_len: 1, armed_character: null, last_consumed_sequence: 5,
    });
    st().applyAck({
      event_id: 'e1', sequence_number: 4, outcome: 'APPLIED',
      ...summaryOf([]), correct_prefix_len: 0, armed_character: null, last_consumed_sequence: 4,
    });
    expect(st().match.lastConsumedSequence).toBe(5);
    expect(st().match.bufferLength).toBe(1);
  });
  it('rejection with a summary updates the length; without one only the sequence', () => {
    st().applyRejection({
      event_id: 'e', sequence_number: 3, reason: 'RATE_LIMITED',
      last_consumed_sequence: 3, ...summaryOf([{ c: 'z' }]),
    });
    expect(st().match.bufferLength).toBe(1);
    st().applyRejection({
      event_id: 'f', sequence_number: 9, reason: 'SEQUENCE_GAP',
      last_consumed_sequence: 3, expected_sequence: 4,
    });
    expect(st().match.bufferLength).toBe(1);
    expect(st().match.lastConsumedSequence).toBe(3);
  });
  it('isKeystrokeAck discriminates', () => {
    expect(isKeystrokeAck({
      event_id: 'e', sequence_number: 1, outcome: 'NO_OP', ...summaryOf([]),
      correct_prefix_len: 0, armed_character: null, last_consumed_sequence: 1,
    })).toBe(true);
    expect(isKeystrokeAck({
      event_id: 'e', sequence_number: 1, reason: 'NOT_RACING', last_consumed_sequence: 0,
    })).toBe(false);
  });

  it('applyResync replaces authoritative state', () => {
    st().applyResync({
      ok: true, match_id: 'm1', room_state: 'RACING', match_state: 'RACING',
      typed_buffer: [{ c: 'q' }], correct_prefix_len: 0, last_consumed_sequence: 7,
      armed_character: null,
      players: [{ player_id: 'p1', correct_chars: 12, progress: 5, wpm: 1, accuracy: 100, status: 'ACTIVE' }],
      effects: [effect],
      deadline_time: 99_000,
      match_duration_seconds: 120,
    });
    expect(st().match).toMatchObject({ matchId: 'm1', lastConsumedSequence: 7, bufferLength: 1, deadlineTime: 99_000, durationSeconds: 120 });
    expect(st().match.players.p1.correctChars).toBe(12);
    expect(st().match.effects).toEqual([effect]);
    expect(st().room.roomState).toBe('RACING');
  });
});

describe('effects', () => {
  it('start adds (deduped per power/target/caster) and expire removes', () => {
    st().applyEffectStarted(effect);
    st().applyEffectStarted({ ...effect, expiry_time: 7000 });
    expect(st().match.effects).toHaveLength(1);
    expect(st().match.effects[0].expiry_time).toBe(7000);
    st().applyEffectStarted({ ...effect, power: 'MIRROR_CURSE' });
    expect(st().match.effects).toHaveLength(2);
    st().applyEffectExpired(effect);
    expect(st().match.effects.map((e) => e.power)).toEqual(['MIRROR_CURSE']);
  });

  it('records the last activation rejection', () => {
    st().applyActivationRejected('COOLDOWN');
    expect(st().match.lastActivationRejection).toBe('COOLDOWN');
  });
});

describe('reconnect and room loss', () => {
  const reconnected: ReconnectedStateView = {
    room_code: 'ZZZ999',
    room_state: 'RACING',
    members,
    current_match_id: 'm9',
    matchmade: false,
    results: null,
    match: {
      room_code: 'ZZZ999',
      room_state: 'RACING',
      match_id: 'm9',
      match_state: 'RACING',
      passage_text: 'abc',
      start_time: 1234,
      members,
      players: [{ player_id: 'p1', progress: 33, wpm: 10, accuracy: 100, status: 'ACTIVE' }],
      effects: [{ ...effect, remaining_seconds: 2.5 }],
      you: { typed_buffer: [{ c: 'a' }], correct_prefix_len: 1, armed_character: 'b', last_consumed_sequence: 4 },
    },
  };

  it('reconnected_state replaces room and match state', () => {
    login();
    st().applyMatchCountdown({ match_id: 'stale', passage_text: 'old', countdown_deadline: 1, server_time: 1 });
    st().applyReconnectedState(reconnected);
    expect(st().room).toMatchObject({ roomCode: 'ZZZ999', roomState: 'RACING', currentMatchId: 'm9' });
    expect(st().match).toMatchObject({
      matchId: 'm9', passageText: 'abc', startTime: 1234,
      correctPrefixLen: 1, armedCharacter: 'b', lastConsumedSequence: 4,
    });
    expect(st().match.effects).toEqual([effect]);
    expect(st().match.players.p1.progress).toBe(33);
  });

  it('reconnected_state in LOBBY (no match) clears the match; results restore winner', () => {
    st().applyReconnectedState({ ...reconnected, room_state: 'LOBBY', current_match_id: null, match: null });
    expect(st().match.matchId).toBeNull();
    const results = { match_id: 'm9', winner_id: 'p2', players: [] };
    st().applyReconnectedState({
      ...reconnected,
      room_state: 'FINISHED',
      results,
      match: { ...reconnected.match!, match_state: 'FINISHED' },
    });
    expect(st().match.winnerId).toBe('p2');
    expect(st().match.results).toEqual(results);
  });

  it('room_lost resets room/match, keeps session, takes server balances', () => {
    login();
    st().applyRoomState({ room_code: 'ABC234', room_state: 'RACING', members, current_match_id: 'm1' });
    st().applyRoomLost({ room_code: 'ABC234', coin_balance: 77, inventory: { PHANTOM_FINGERS: 3 } });
    expect(st().room.roomCode).toBeNull();
    expect(st().match.matchId).toBeNull();
    expect(st().session).toMatchObject({ playerId: 'p1', coinBalance: 77, inventory: { PHANTOM_FINGERS: 3 } });
    expect(st().connection.lastError?.code).toBe('room_lost');
    expect(currentScreen(st())).toBe('landing');
  });

  it('removed_from_room behaves like room loss with its message', () => {
    login();
    st().applyRoomState({ room_code: 'ABC234', room_state: 'LOBBY', members });
    st().applyRemovedFromRoom({ room_code: 'ABC234', message: 'removed', coin_balance: 5, inventory: {} });
    expect(st().room.roomCode).toBeNull();
    expect(st().session.coinBalance).toBe(5);
    expect(st().connection.lastError).toEqual({ code: 'removed_from_room', message: 'removed' });
  });
});

describe('connection slice', () => {
  it('tracks status, errors and clock offset', () => {
    st().setConnectionStatus('reconnecting');
    st().setClockOffset(-12.5);
    st().applyEventBudgetExceeded();
    expect(st().connection).toMatchObject({
      status: 'reconnecting',
      clockOffsetMs: -12.5,
      lastError: { code: 'event_budget_exceeded' },
    });
    st().setLastError(null);
    expect(st().connection.lastError).toBeNull();
  });
});

describe('currentScreen', () => {
  it('maps session/room state to screens', () => {
    expect(currentScreen(st())).toBe('username_entry');
    login();
    expect(currentScreen(st())).toBe('landing');
    const expected: Record<RoomState, string> = {
      LOBBY: 'lobby',
      COUNTDOWN: 'arena',
      RACING: 'arena',
      FINISHED: 'results',
    };
    for (const rs of Object.keys(expected) as RoomState[]) {
      st().applyRoomState({ room_code: 'ABC234', room_state: rs, members, current_match_id: rs === 'LOBBY' ? null : 'm1' });
      expect(currentScreen(st())).toBe(expected[rs]);
    }
    st().leaveLocalRoom();
    expect(currentScreen(st())).toBe('landing');
  });
});

describe('timed match data (Req 43.15, 43.16)', () => {
  it('stores duration from countdown, deadline from match_started, correctChars from progress and duration from results', () => {
    st().applyMatchCountdown({
      match_id: 'mt', passage_text: 'abc', countdown_deadline: 1, server_time: 0, match_duration_seconds: 120,
    });
    expect(st().match.durationSeconds).toBe(120);
    st().applyMatchStarted({ match_id: 'mt', start_time: 1000, deadline_time: 121_000 });
    expect(st().match).toMatchObject({ startTime: 1000, deadlineTime: 121_000, durationSeconds: 120 });
    st().applyProgressUpdate({
      players: [{ player_id: 'p1', correct_chars: 42, progress: 1.1, wpm: 25.2, accuracy: 98, status: 'ACTIVE' }],
    });
    expect(st().match.players.p1.correctChars).toBe(42);
    st().applyMatchResults({
      match_id: 'mt', winner_id: 'p1', match_duration_seconds: 120,
      players: [{ player_id: 'p1', rank: 1, result: 'FINISHED', wpm: 30, score: 30, correct_chars: 300, accuracy: 99 }],
    });
    expect(st().match.results?.players[0]).toMatchObject({ score: 30, correct_chars: 300 });
    expect(st().match.matchState).toBe('FINISHED');
    expect(st().match.winnerId).toBe('p1');
  });
});
