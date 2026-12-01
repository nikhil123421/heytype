/**
 * Matchmaking flow (task 20.12; Req 31.4, 42.6, 42.7, 42.12, 42.13, 42.14, 42.17, 42.21).
 *
 * Renders the real <App/> with the real SocketClient, eventHandlers and store.
 * Only the `socket.io-client` transport is replaced by a fake socket that
 * records emits and answers acks like the backend (handlers_matchmaking.py,
 * matchmaking_service.py). Server events are pushed through the real binding.
 * The flow is driven through the UI. Elapsed time uses fake timers.
 */
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type Fn = (...args: any[]) => void;

const fake = vi.hoisted(() => {
  const handlers = new Map<string, Fn[]>();
  const emitted: { event: string; payload: unknown }[] = [];
  const server: { handlers: Record<string, (payload: unknown) => unknown> } = { handlers: {} };
  const sock: any = {
    connected: false,
    active: true,
    on(ev: string, fn: Fn) {
      handlers.set(ev, [...(handlers.get(ev) ?? []), fn]);
      return sock;
    },
    off(ev: string, fn: Fn) {
      handlers.set(ev, (handlers.get(ev) ?? []).filter((f) => f !== fn));
      return sock;
    },
    emit(event: string, ...rest: unknown[]) {
      const last = rest[rest.length - 1];
      const ack = typeof last === 'function' ? (last as Fn) : null;
      const payload = rest.length > 1 || !ack ? rest[0] : undefined;
      emitted.push({ event, payload });
      const h = server.handlers[event];
      if (ack) {
        const reply = h ? h(payload) : { ok: true };
        Promise.resolve().then(() => ack(reply));
      }
    },
    connect() {
      sock.connected = true;
      (handlers.get('connect') ?? []).forEach((f) => f());
    },
    disconnect() {
      sock.connected = false;
    },
    io: { on() {} },
    /** Push a server event through the handlers bound by the real client. */
    push(ev: string, payload?: unknown) {
      (handlers.get(ev) ?? []).forEach((f) => f(payload));
    },
  };
  return { sock, emitted, server, handlers };
});

vi.mock('socket.io-client', () => ({ io: () => fake.sock }));

import App from '../../src/App';
import { setToken } from '../../src/api/tokenStorage';
import { resetSocketClient } from '../../src/realtime/socket';
import { resetNav } from '../../src/state/nav';
import { resetStore } from '../../src/state/store';

const ME = { player_id: 'p1', username: 'Ghoul_1', coin_balance: 100, inventory: {} };
const members = () => [
  { player_id: 'p1', username: 'Ghoul_1', ready: false, host: true, connected: true },
  { player_id: 'p2', username: 'Bob_2', ready: false, host: false, connected: true },
];
const roomState = (state: 'LOBBY' | 'COUNTDOWN' | 'RACING' | 'FINISHED', matchId: string | null = null) => ({
  room_code: 'ABCDEF',
  room_state: state,
  members: members(),
  current_match_id: matchId,
  matchmade: true,
});

const emittedEvents = () => fake.emitted.map((e) => e.event);

async function settle(ms = 0) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}
async function click(el: HTMLElement) {
  await act(async () => {
    fireEvent.click(el);
    await vi.advanceTimersByTimeAsync(0);
  });
}
async function push(ev: string, payload?: unknown) {
  await act(async () => {
    fake.sock.push(ev, payload);
    await vi.advanceTimersByTimeAsync(0);
  });
}

/** Backend-like answers (ack shapes from matchmaking_service.py). */
let enqueuedAtMs = 0;
function installServer() {
  fake.server.handlers = {
    time_sync: () => ({ ok: true, server_time_ms: Date.now() }),
    find_match: () => {
      enqueuedAtMs = Date.now() - 5000;
      return { ok: true, status: 'SEARCHING', searching_since_ms: enqueuedAtMs, server_time_ms: Date.now() };
    },
    cancel_match_search: () => ({ ok: true, status: 'IDLE' }),
    leave_room: () => ({ ok: true }),
  };
}

async function boot() {
  setToken('good-token');
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response(JSON.stringify(ME), { status: 200 })),
  );
  render(<App />);
  const find = await screen.findByRole('button', { name: 'FIND MATCH' });
  vi.useFakeTimers();
  return find;
}

async function startSearch() {
  await click(screen.getByRole('button', { name: 'FIND MATCH' }));
  expect(screen.getByRole('heading', { name: 'SEARCHING FOR ANOTHER SIGNAL' })).toBeInTheDocument();
}

function matchFound() {
  return {
    room_code: 'ABCDEF',
    opponent_username: 'Bob_2',
    match_found_delay_seconds: 2,
    countdown_starts_at_ms: Date.now() + 2000,
    server_time_ms: Date.now(),
  };
}

beforeEach(() => {
  localStorage.clear();
  resetStore();
  resetNav();
  fake.emitted.length = 0;
  fake.sock.connected = false;
  installServer();
});

afterEach(() => {
  cleanup();
  resetSocketClient();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('matchmaking flow (real App, fake socket)', () => {
  it('Find match shows Searching with elapsed time from server timestamps, and Cancel returns to the landing page', async () => {
    await boot();
    await startSearch();
    expect(fake.emitted.filter((e) => e.event === 'find_match')).toHaveLength(1);
    // The server says the entry is 5 s old, whatever the local clock shows.
    expect(screen.getByTestId('search-elapsed')).toHaveTextContent('00:05');
    await settle(3000);
    expect(screen.getByTestId('search-elapsed')).toHaveTextContent('00:08');

    await click(screen.getByRole('button', { name: 'CANCEL SEARCH' }));
    expect(emittedEvents()).toContain('cancel_match_search');
    expect(screen.getByRole('button', { name: 'FIND MATCH' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'SEARCHING FOR ANOTHER SIGNAL' })).not.toBeInTheDocument();
  });

  it('match_found shows FREQUENCY LOCKED with the opponent, then the arena countdown with no Ready step', async () => {
    await boot();
    await startSearch();

    await push('match_found', matchFound());
    await push('room_state', roomState('LOBBY'));
    expect(screen.getByRole('heading', { name: 'FREQUENCY LOCKED' })).toBeInTheDocument();
    expect(screen.getByTestId('opponent-username')).toHaveTextContent('Bob_2');
    expect(screen.getByTestId('start-indicator')).toHaveTextContent(/Race begins in/);
    expect(screen.queryByRole('button', { name: /ready/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('checkbox', { name: /ready/i })).not.toBeInTheDocument();

    // After the Match_Found_Delay the server starts the Countdown by itself.
    await settle(2000);
    await push('match_countdown', {
      match_id: 'm1',
      passage_text: 'the night is still young and quiet',
      countdown_deadline: Date.now() + 3000,
      server_time: Date.now(),
    });
    await push('room_state', roomState('COUNTDOWN', 'm1'));
    expect(screen.getByRole('heading', { name: /arena/i })).toBeInTheDocument();
    expect(screen.getByTestId('countdown-digit')).toHaveTextContent('3');
    expect(screen.queryByRole('heading', { name: 'FREQUENCY LOCKED' })).not.toBeInTheDocument();
    // The player never sent a Ready action.
    expect(emittedEvents()).not.toContain('toggle_ready');
  });

  it('opponent_left returns to Searching and keeps the original enqueue time', async () => {
    await boot();
    await startSearch();
    const original = enqueuedAtMs;
    await push('match_found', matchFound());
    await push('room_state', roomState('LOBBY'));
    await settle(4000);
    expect(screen.getByRole('heading', { name: 'FREQUENCY LOCKED' })).toBeInTheDocument();

    // Server deletes the Matchmade_Room and re-queues the remaining Player (Req 42.14).
    await push('match_search_status', {
      status: 'SEARCHING',
      searching_since_ms: original,
      server_time_ms: Date.now(),
      reason: 'opponent_left',
    });
    expect(screen.getByRole('heading', { name: 'SEARCHING FOR ANOTHER SIGNAL' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'FREQUENCY LOCKED' })).not.toBeInTheDocument();
    expect(screen.getByTestId('opponent-left')).toBeInTheDocument();
    // 5 s before the first search began plus 4 s since: the place in line is kept.
    expect(screen.getByTestId('search-elapsed')).toHaveTextContent('00:09');
  });

  it('IDLE not_searching returns to the landing page with a notice', async () => {
    await boot();
    await startSearch();
    await push('match_search_status', {
      status: 'IDLE',
      searching_since_ms: null,
      server_time_ms: Date.now(),
      reason: 'not_searching',
    });
    expect(screen.getByRole('button', { name: 'FIND MATCH' })).toBeInTheDocument();
    expect(screen.getByTestId('connection-notice')).toHaveAttribute('data-notice', 'search_lost');
  });

  it('Find new match from Results leaves the room and searches again', async () => {
    await boot();
    await startSearch();
    await push('match_found', matchFound());
    await push('room_state', roomState('LOBBY'));
    await push('match_countdown', {
      match_id: 'm1',
      passage_text: 'the night is still young and quiet',
      countdown_deadline: Date.now() + 3000,
      server_time: Date.now(),
    });
    await push('room_state', roomState('RACING', 'm1'));
    await push('match_results', {
      match_id: 'm1',
      winner_id: 'p1',
      players: [
        { player_id: 'p1', rank: 1, result: 'FINISHED', wpm: 60, accuracy: 98, progress: 100, finish_time_ms: 40000, coins_granted: 35 },
        { player_id: 'p2', rank: 2, result: 'DNF', wpm: 20, accuracy: 90, progress: 40, finish_time_ms: null, coins_granted: 10 },
      ],
    });
    await push('room_state', roomState('FINISHED', 'm1'));
    expect(screen.getByRole('heading', { name: /transmission archived/i })).toBeInTheDocument();

    fake.emitted.length = 0;
    await click(screen.getByRole('button', { name: /find new match/i }));

    expect(emittedEvents()).toEqual(['leave_room', 'find_match']);
    expect(screen.getByRole('heading', { name: 'SEARCHING FOR ANOTHER SIGNAL' })).toBeInTheDocument();
    expect(screen.getByTestId('search-elapsed')).toHaveTextContent('00:05');
  });
});
