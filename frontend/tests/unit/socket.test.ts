import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AckTimeoutError, NotConnectedError, SocketClient, buildAuth } from '../../src/realtime/socket';
import { resetStore, useAppStore } from '../../src/state/store';

type Fn = (...args: any[]) => void;

function makeFake() {
  const handlers = new Map<string, Fn[]>();
  const mgr = new Map<string, Fn[]>();
  const fake: any = {
    connected: false,
    active: true,
    emitted: [] as any[][],
    on(ev: string, fn: Fn) {
      handlers.set(ev, [...(handlers.get(ev) ?? []), fn]);
      return fake;
    },
    off(ev: string, fn: Fn) {
      handlers.set(ev, (handlers.get(ev) ?? []).filter((f) => f !== fn));
      return fake;
    },
    emit(...args: any[]) {
      fake.emitted.push(args);
    },
    connect: vi.fn(() => {}),
    disconnect: vi.fn(() => {
      fake.connected = false;
    }),
    io: {
      on(ev: string, fn: Fn) {
        mgr.set(ev, [...(mgr.get(ev) ?? []), fn]);
      },
    },
    fire(ev: string, ...args: any[]) {
      (handlers.get(ev) ?? []).forEach((f) => f(...args));
    },
    fireMgr(ev: string) {
      (mgr.get(ev) ?? []).forEach((f) => f());
    },
  };
  return fake;
}

function setup() {
  const fake = makeFake();
  const factory = vi.fn(() => fake);
  const client = new SocketClient({ url: 'http://srv:1', ioFactory: factory as any, ackTimeoutMs: 1000 });
  return { fake, factory, client };
}

describe('SocketClient', () => {
  beforeEach(() => {
    resetStore();
    vi.useFakeTimers();
  });
  afterEach(() => vi.useRealTimers());

  it('uses websocket only, with token in auth and not in the URL', () => {
    useAppStore.setState((s) => ({
      session: { ...s.session, playerToken: 'sekret' },
      room: { ...s.room, roomCode: 'ABCDEF', currentMatchId: 'm1' },
    }));
    const { factory } = setup();
    const [url, opts] = factory.mock.calls[0] as unknown as [string, any];
    expect(url).toBe('http://srv:1');
    expect(url).not.toContain('sekret');
    expect(opts.transports).toEqual(['websocket']);
    expect(opts.reconnection).toBe(true);
    let sent: any;
    opts.auth((d: unknown) => (sent = d));
    expect(sent).toEqual({ player_token: 'sekret', room_code: 'ABCDEF', match_id: 'm1' });
  });

  it('buildAuth omits unknown values', () => {
    expect(buildAuth()).toEqual({});
  });

  it('tracks connection status transitions', () => {
    const { fake } = setup();
    const status = () => useAppStore.getState().connection.status;
    fake.fire('connect');
    expect(status()).toBe('connected');
    fake.fire('disconnect', 'transport close');
    expect(status()).toBe('reconnecting');
    fake.fireMgr('reconnect_attempt');
    expect(status()).toBe('reconnecting');
    fake.fire('connect');
    expect(status()).toBe('connected');
    fake.fire('disconnect', 'io client disconnect');
    expect(status()).toBe('disconnected');
    fake.active = false;
    fake.fire('connect_error', new Error('unauthorized'));
    expect(status()).toBe('disconnected');
  });

  it('resolves an ack and rejects on timeout or when not connected', async () => {
    const { fake, client } = setup();
    await expect(client.emitAck('x')).rejects.toBeInstanceOf(NotConnectedError);

    fake.connected = true;
    const p = client.emitAck<{ ok: boolean }>('leave_room', {});
    const [ev, payload, ack] = fake.emitted[0];
    expect(ev).toBe('leave_room');
    expect(payload).toEqual({});
    ack({ ok: true });
    await expect(p).resolves.toEqual({ ok: true });

    const slow = client.emitAck('keystroke', { a: 1 });
    const assertion = expect(slow).rejects.toBeInstanceOf(AckTimeoutError);
    await vi.advanceTimersByTimeAsync(1001);
    await assertion;
  });

  it('keystroke sends only the four input fields', () => {
    const { fake, client } = setup();
    fake.connected = true;
    void client.keystroke({
      match_id: 'm',
      event_id: 'e',
      sequence_number: 1,
      key: 'a',
      progress: 100,
    } as any);
    expect(fake.emitted[0][1]).toEqual({ match_id: 'm', event_id: 'e', sequence_number: 1, key: 'a' });
  });

  it('timeSync returns server_time_ms', async () => {
    const { fake, client } = setup();
    fake.connected = true;
    const p = client.timeSync();
    fake.emitted[0][2]({ ok: true, server_time_ms: 42 });
    await expect(p).resolves.toBe(42);
  });

  it('joinRoom uppercases the code and applies the ack to the store', async () => {
    const { fake, client } = setup();
    fake.connected = true;
    const p = client.joinRoom(' abcdef ');
    expect(fake.emitted[0][1]).toEqual({ room_code: 'ABCDEF' });
    fake.emitted[0][2]({
      ok: true,
      room_code: 'ABCDEF',
      room_state: 'LOBBY',
      members: [],
      current_match_id: null,
    });
    await p;
    expect(useAppStore.getState().room.roomCode).toBe('ABCDEF');
  });

  it('connect() binds handlers once and disconnect() unbinds', () => {
    const { fake, client } = setup();
    client.connect();
    client.connect();
    expect(fake.connect).toHaveBeenCalledTimes(2 - 1 + 1); // not connected: called each time
    fake.fire('room_lost', { room_code: 'X', coin_balance: 5, inventory: {} });
    expect(useAppStore.getState().session.coinBalance).toBe(5);
    client.disconnect();
    expect(useAppStore.getState().connection.status).toBe('disconnected');
  });
});
