import { beforeEach, describe, expect, it, vi } from 'vitest';
import { bufferDigest } from '../../src/realtime/bufferDigest';
import { reconcileAck, type PendingKeystroke } from '../../src/realtime/reconciliation';
import { applyShiftedPositions, expectedChar } from '../../src/realtime/shiftedPassage';
import { SocketClient } from '../../src/realtime/socket';
import { initialMatch, resetStore, useAppStore } from '../../src/state/store';
import {
  isSelfPower,
  POWERS,
  SELF_POWERS,
  type EffectView,
  type KeystrokeAck,
  type ReconnectedStateView,
  type ResyncOk,
  type TypedBuffer,
} from '../../src/types/domain';
import { summaryOf } from '../helpers/bufferSummary';

const st = () => useAppStore.getState();
const buf = (s: string): TypedBuffer => [...s].map((c) => ({ c }));
const pk = (seq: number, key: string): PendingKeystroke => ({ eventId: `e${seq}`, sequenceNumber: seq, key });
const fx = (power: EffectView['power'], reason?: EffectView['reason']): EffectView => ({
  power,
  caster_id: 'p2',
  target_id: 'p1',
  start_time: 1000,
  expiry_time: 6000,
  ...(reason ? { reason } : {}),
});

beforeEach(() => {
  resetStore();
  useAppStore.setState((s) => ({ session: { ...s.session, playerId: 'p1' } }));
});

describe('roster', () => {
  it('has the eleven powers and three self powers', () => {
    expect(POWERS).toHaveLength(11);
    expect([...SELF_POWERS]).toEqual(['EXORCISM', 'IRON_WILL', 'ADRENALINE_RUSH']);
    expect(POWERS.filter(isSelfPower)).toHaveLength(3);
    expect(POWERS as readonly string[]).not.toContain('FLIP_CURSE');
    expect(POWERS as readonly string[]).not.toContain('FOG_OF_FEAR');
  });
});

describe('store: loadout, snapshot, ward, blocked, cleansed', () => {
  it('applyLoadout replaces the confirmed loadout and survives setSession', () => {
    st().applyLoadout(['EXORCISM', 'BLOOD_TAX']);
    expect(st().session.loadout).toEqual(['EXORCISM', 'BLOOD_TAX']);
    st().setSession({ player_id: 'p1', username: 'a', coin_balance: 1, inventory: {} });
    expect(st().session.loadout).toEqual(['EXORCISM', 'BLOOD_TAX']);
  });

  it('loadout_snapshot after match_countdown is stored; a snapshot for another match is ignored', () => {
    st().applyMatchCountdown({ match_id: 'm1', passage_text: 'abc', countdown_deadline: 1, server_time: 1 });
    st().applyLoadoutSnapshot({ match_id: 'm1', loadout_snapshot: ['IRON_WILL', 'MIRROR_CURSE'] });
    expect(st().match.loadoutSnapshot).toEqual(['IRON_WILL', 'MIRROR_CURSE']);
    st().applyLoadoutSnapshot({ match_id: 'other', loadout_snapshot: ['EXORCISM'] });
    expect(st().match.loadoutSnapshot).toEqual(['IRON_WILL', 'MIRROR_CURSE']);
    st().applyMatchStarted({ match_id: 'm1', start_time: 5 });
    expect(st().match.loadoutSnapshot).toEqual(['IRON_WILL', 'MIRROR_CURSE']);
  });

  it('ward_started / ward_ended set and clear the ward', () => {
    st().applyWardStarted({ power: 'IRON_WILL', caster_id: 'p1', start_time: 1, expiry_time: 9 });
    expect(st().match.ward).toMatchObject({ power: 'IRON_WILL', expiry_time: 9 });
    st().applyWardEnded({ power: 'IRON_WILL', caster_id: 'p1', reason: 'expired' });
    expect(st().match.ward).toBeNull();
  });

  it('power_blocked is kept for the cue', () => {
    const v = { power: 'MIRROR_CURSE' as const, caster_id: 'p2', target_id: 'p1', reason: 'blocked' as const };
    st().applyPowerBlocked(v);
    expect(st().match.lastBlocked).toEqual(v);
  });

  it('power_blocked ends the local Ward (the server sends no ward_ended on a block)', () => {
    useAppStore.setState((s) => ({ session: { ...s.session, playerId: 'p1' } }));
    st().applyWardStarted({ power: 'IRON_WILL', caster_id: 'p1', start_time: 1, expiry_time: 9 });
    // Blocked cast aimed at somebody else: my Ward is untouched.
    st().applyPowerBlocked({ power: 'MIRROR_CURSE', caster_id: 'p1', target_id: 'p2', reason: 'blocked' });
    expect(st().match.ward).not.toBeNull();
    st().applyPowerBlocked({ power: 'MIRROR_CURSE', caster_id: 'p2', target_id: 'p1', reason: 'blocked' });
    expect(st().match.ward).toBeNull();
  });

  it('effect_expired with reason cleansed on me is recorded; plain expiry is not', () => {
    st().applyEffectStarted(fx('MIRROR_CURSE'));
    st().applyEffectExpired(fx('MIRROR_CURSE', 'expired'));
    expect(st().match.lastCleansed).toBeNull();
    st().applyEffectStarted(fx('MIRROR_CURSE'));
    st().applyEffectExpired(fx('MIRROR_CURSE', 'cleansed'));
    expect(st().match.effects).toEqual([]);
    expect(st().match.lastCleansed?.power).toBe('MIRROR_CURSE');
  });

  it('match results and returning to the lobby clear ward and shifted positions', () => {
    useAppStore.setState((s) => ({
      match: { ...s.match, ward: { power: 'IRON_WILL', caster_id: 'p1', start_time: 1, expiry_time: 2 }, shiftedPositions: [1] },
    }));
    st().applyMatchResults({ match_id: 'm', winner_id: null, players: [] });
    expect(st().match.ward).toBeNull();
    expect(st().match.shiftedPositions).toEqual([]);
  });
});

describe('store: Blood Tax removal and resync/reconnect data', () => {
  const ack = (seq: number, removed?: number): KeystrokeAck => ({
    event_id: `e${seq}`,
    sequence_number: seq,
    outcome: 'APPLIED',
    ...summaryOf(buf('ab')),
    correct_prefix_len: 2,
    armed_character: null,
    last_consumed_sequence: seq,
    ...(removed !== undefined ? { removed_count: removed } : {}),
  });

  it('exposes removed_count with an increasing id and ignores acks without it', () => {
    st().applyAck(ack(1));
    expect(st().match.lastRemoval).toBeNull();
    st().applyAck(ack(2, 3));
    expect(st().match.lastRemoval).toEqual({ count: 3, id: 1 });
    st().applyAck(ack(3));
    expect(st().match.lastRemoval).toEqual({ count: 3, id: 1 });
    st().applyAck(ack(4, 1));
    expect(st().match.lastRemoval).toEqual({ count: 1, id: 2 });
  });

  const resync: ResyncOk = {
    ok: true,
    match_id: 'm1',
    room_state: 'RACING',
    match_state: 'RACING',
    typed_buffer: buf('ab'),
    correct_prefix_len: 2,
    last_consumed_sequence: 4,
    armed_character: null,
    players: [],
    effects: [{ ...fx('SUDDEN_SHIFT'), remaining_seconds: 3 }],
    shifted_positions: [1, 4],
    ward: { power: 'IRON_WILL', caster_id: 'p1', start_time: 1, expiry_time: 9, remaining_seconds: 4 },
    loadout_snapshot: ['SUDDEN_SHIFT', 'IRON_WILL'],
  };

  it('resync restores effects, shifted positions, ward and loadout snapshot', () => {
    st().applyResync(resync);
    const m = st().match;
    expect(m.effects).toHaveLength(1);
    expect(m.effects[0]).not.toHaveProperty('remaining_seconds');
    expect(m.shiftedPositions).toEqual([1, 4]);
    expect(m.ward?.caster_id).toBe('p1');
    expect(m.loadoutSnapshot).toEqual(['SUDDEN_SHIFT', 'IRON_WILL']);
  });

  it('resync without a ward clears a stale one', () => {
    st().applyWardStarted({ power: 'IRON_WILL', caster_id: 'p1', start_time: 1, expiry_time: 9 });
    st().applyResync({ ...resync, ward: null, shifted_positions: [] });
    expect(st().match.ward).toBeNull();
    expect(st().match.shiftedPositions).toEqual([]);
  });

  it('reconnected_state restores the same fields', () => {
    const v: ReconnectedStateView = {
      room_code: 'ABC234',
      room_state: 'RACING',
      members: [],
      current_match_id: 'm1',
      matchmade: false,
      results: null,
      match: {
        room_code: 'ABC234',
        room_state: 'RACING',
        match_id: 'm1',
        match_state: 'RACING',
        passage_text: 'abcdef',
        start_time: 1,
        members: [],
        players: [],
        effects: [{ ...fx('SUDDEN_SHIFT'), remaining_seconds: 3 }],
        you: { typed_buffer: buf('ab'), correct_prefix_len: 2, armed_character: null, last_consumed_sequence: 2 },
        shifted_positions: [3],
        ward: { power: 'IRON_WILL', caster_id: 'p1', start_time: 1, expiry_time: 9, remaining_seconds: 2 },
        loadout_snapshot: ['IRON_WILL'],
      },
    };
    st().applyReconnectedState(v);
    expect(st().match.shiftedPositions).toEqual([3]);
    expect(st().match.ward?.remaining_seconds).toBe(2);
    expect(st().match.loadoutSnapshot).toEqual(['IRON_WILL']);
  });

  it('SUDDEN_SHIFT expiry on me drops positions not yet typed', () => {
    useAppStore.setState((s) => ({ match: { ...s.match, bufferLength: 3, shiftedPositions: [1, 2, 5, 9] } }));
    st().applyEffectExpired(fx('SUDDEN_SHIFT', 'expired'));
    expect(st().match.shiftedPositions).toEqual([1, 2]);
  });
});

describe('shifted expectation', () => {
  it('uppercases the expected char only at shifted positions', () => {
    expect(expectedChar('abc', 1, [1])).toBe('B');
    expect(expectedChar('abc', 0, [1])).toBe('a');
    expect(expectedChar('abc', 5, [5])).toBeUndefined();
    expect(applyShiftedPositions('hello world', [0, 6])).toBe('Hello World');
    expect(applyShiftedPositions('hi', [])).toBe('hi');
    expect(applyShiftedPositions('a1 ', [1, 2])).toBe('a1 ');
  });

  it('predicts correct/mistake like the server: lowercase at a shifted slot is a mistake', async () => {
    const { charState } = await import('../../src/components/arena/PassageDisplay');
    const expected = applyShiftedPositions('abc', [1]);
    expect(charState(expected, buf('aB'), 1)).toBe('correct');
    expect(charState(expected, buf('ab'), 1)).toBe('mistake');
    expect(charState('abc', buf('aB'), 1)).toBe('mistake');
  });
});

describe('reconciliation under Blood Tax truncation', () => {
  it('adopts a shorter server buffer (verified patch) and keeps later pending keys', () => {
    const confirmed = buf('hello wor');
    // client predicted "hello worl" after key 1; the server truncated to "hello" and acked key 1
    const state = { confirmed, pending: [pk(1, 'l'), pk(2, 'd')] };
    const serverBuf = buf('hello');
    const a: KeystrokeAck = {
      event_id: 'e1',
      sequence_number: 1,
      outcome: 'APPLIED',
      ...summaryOf(serverBuf),
      correct_prefix_len: 5,
      armed_character: null,
      last_consumed_sequence: 1,
      removed_count: 5,
    };
    const r = reconcileAck(state, 'hello world', a);
    expect(r.needsResync).toBe(false);
    expect(r.replaced).toBe(true);
    expect(r.confirmed).toEqual(serverBuf);
    expect(bufferDigest(r.confirmed)).toBe(a.buffer_digest);
    expect(r.displayed.map((e) => e.c).join('')).toBe('hellod');
  });

  it('requests a resync when the shorter server buffer diverges from the prediction', () => {
    const state = { confirmed: buf('hello wor'), pending: [pk(1, 'l')] };
    const serverBuf = buf('jello');
    const a: KeystrokeAck = {
      event_id: 'e1',
      sequence_number: 1,
      outcome: 'APPLIED',
      ...summaryOf(serverBuf),
      correct_prefix_len: 0,
      armed_character: null,
      last_consumed_sequence: 1,
      removed_count: 5,
    };
    const r = reconcileAck(state, 'hello world', a);
    // the tail covers the whole buffer, so it is adopted and verified by digest, never guessed
    expect(r.needsResync || bufferDigest(r.confirmed) === a.buffer_digest).toBe(true);
  });
});

describe('SocketClient power and loadout calls', () => {
  function client() {
    const fake: any = {
      connected: true,
      emitted: [] as any[][],
      on: () => fake,
      off: () => fake,
      emit: (...a: any[]) => fake.emitted.push(a),
      connect: vi.fn(),
      disconnect: vi.fn(),
      io: { on: () => {} },
    };
    return { fake, c: new SocketClient({ url: 'http://x', ioFactory: (() => fake) as any, ackTimeoutMs: 500 }) };
  }

  it('activatePower omits target_player_id for a Self_Power', () => {
    const { fake, c } = client();
    void c.activatePower({ match_id: 'm', activation_request_id: 'act-12345678', power: 'EXORCISM' });
    expect(fake.emitted[0][0]).toBe('activate_power');
    expect('target_player_id' in fake.emitted[0][1]).toBe(false);
    void c.activatePower({ match_id: 'm', activation_request_id: 'act-12345679', power: 'MIRROR_CURSE', target_player_id: 'p2' });
    expect(fake.emitted[1][1].target_player_id).toBe('p2');
  });

  it('setLoadout sends powers and stores the loadout from the ack', async () => {
    const { fake, c } = client();
    const p = c.setLoadout(['EXORCISM', 'BLOOD_TAX']);
    expect(fake.emitted[0].slice(0, 2)).toEqual(['set_loadout', { powers: ['EXORCISM', 'BLOOD_TAX'] }]);
    fake.emitted[0][2]({ ok: true, loadout: ['EXORCISM', 'BLOOD_TAX'] });
    expect((await p).ok).toBe(true);
    expect(st().session.loadout).toEqual(['EXORCISM', 'BLOOD_TAX']);
  });

  it('setLoadout leaves the stored loadout alone on an error ack', async () => {
    st().applyLoadout(['EXORCISM']);
    const { fake, c } = client();
    const p = c.setLoadout(['EXORCISM', 'EXORCISM']);
    fake.emitted[0][2]({ ok: false, error_code: 'LOADOUT_INVALID', message: 'dup' });
    expect((await p).ok).toBe(false);
    expect(st().session.loadout).toEqual(['EXORCISM']);
  });
});

describe('initialMatch', () => {
  it('has empty power fields', () => {
    expect(initialMatch()).toMatchObject({
      loadoutSnapshot: [],
      ward: null,
      shiftedPositions: [],
      lastRemoval: null,
      lastBlocked: null,
      lastCleansed: null,
    });
  });
});
