import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const socketMock = vi.hoisted(() => ({
  connect: vi.fn(),
  disconnect: vi.fn(),
  timeSync: vi.fn(async () => Date.now()),
  emitAck: vi.fn(async (): Promise<unknown> => ({ ok: true, status: 'SEARCHING', searching_since_ms: 1000, server_time_ms: 4000 })),
}));
vi.mock('../../src/realtime/socket', () => ({ getSocketClient: () => socketMock }));

import App from '../../src/App';
import { getToken, setToken } from '../../src/api/tokenStorage';
import { resetNav } from '../../src/state/nav';
import { resetStore, useAppStore } from '../../src/state/store';
import type { Member } from '../../src/types/domain';

const profile = {
  player_id: 'p1',
  username: 'Ghoul_1',
  coin_balance: 100,
  inventory: {},
};

function stubMe(status: number) {
  const fetchMock = vi.fn(async () =>
    status === 200
      ? new Response(JSON.stringify(profile), { status })
      : new Response(JSON.stringify({ error_code: 'unauthorized', message: 'Invalid token.' }), { status }),
  );
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

const members: Member[] = [
  { player_id: 'p1', username: 'Ghoul_1', ready: false, host: true, connected: true },
];

beforeEach(() => {
  localStorage.clear();
  resetStore();
  resetNav();
  Object.values(socketMock).forEach((m) => m.mockClear());
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('App', () => {
  it('without a token shows landing, then username entry', async () => {
    const fetchMock = stubMe(401);
    render(<App />);
    fireEvent.click(await screen.findByRole('button', { name: /play as guest/i }));
    expect(screen.getByLabelText('Username')).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(socketMock.connect).not.toHaveBeenCalled();
  });

  it('with a valid token shows the station actions and connects the socket', async () => {
    setToken('good-token');
    stubMe(200);
    render(<App />);
    expect(await screen.findByRole('button', { name: /create private room/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /find match/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /join room/i })).toBeInTheDocument();
    expect(screen.getByLabelText(/room code/i)).toBeInTheDocument();
    expect(socketMock.connect).toHaveBeenCalled();
  });

  it('with an invalid token clears it and shows username entry path', async () => {
    setToken('bad-token');
    stubMe(401);
    render(<App />);
    const begin = await screen.findByRole('button', { name: /play as guest/i });
    expect(getToken()).toBeNull();
    fireEvent.click(begin);
    expect(screen.getByLabelText('Username')).toBeInTheDocument();
  });

  it('lets the player open the armory and archive from the nav and come back', async () => {
    setToken('good-token');
    stubMe(200);
    render(<App />);
    await screen.findByRole('button', { name: /find match/i });
    const nav = screen.getByRole('navigation', { name: 'Primary' });
    fireEvent.click(within(nav).getByRole('button', { name: 'ARMORY' }));
    expect(screen.getByRole('heading', { name: /armory/i })).toBeInTheDocument();
    fireEvent.click(within(nav).getByRole('button', { name: 'ARCHIVE' }));
    expect(screen.getByRole('heading', { name: /archive/i })).toBeInTheDocument();
  });

  it('switches screens when the Room_State changes, and returns to landing on room_lost', async () => {
    setToken('good-token');
    stubMe(200);
    render(<App />);
    await screen.findByRole('button', { name: /create private room/i });

    const base = { room_code: 'ABCDEF', members, current_match_id: null };
    act(() => useAppStore.getState().applyRoomState({ ...base, room_state: 'LOBBY' }));
    expect(screen.getByRole('heading', { name: /ready the keys/i })).toBeInTheDocument();

    act(() => useAppStore.getState().applyRoomState({ ...base, room_state: 'RACING', current_match_id: 'm1' }));
    expect(screen.getByRole('heading', { name: /arena/i })).toBeInTheDocument();

    act(() => useAppStore.getState().applyRoomState({ ...base, room_state: 'FINISHED', current_match_id: 'm1' }));
    expect(screen.getByRole('heading', { name: /page closed/i })).toBeInTheDocument();

    act(() => useAppStore.getState().applyRoomLost({ room_code: 'ABCDEF', coin_balance: 90, inventory: {} }));
    await waitFor(() => expect(screen.getByRole('button', { name: /create private room/i })).toBeInTheDocument());
  });

  it('disconnects the socket on sign out', async () => {
    setToken('good-token');
    stubMe(200);
    render(<App />);
    fireEvent.click(await screen.findByRole('button', { name: /forget me/i }));
    expect(socketMock.disconnect).toHaveBeenCalled();
    expect(getToken()).toBeNull();
    expect(screen.getByRole('button', { name: /play as guest/i })).toBeInTheDocument();
  });

  describe('matchmaking screens', () => {
    async function ready() {
      setToken('good-token');
      stubMe(200);
      render(<App />);
      return screen.findByRole('button', { name: 'FIND MATCH' });
    }

    it('FIND MATCH shows the searching screen with elapsed time, and Cancel returns to the landing', async () => {
      fireEvent.click(await ready());
      expect(await screen.findByRole('heading', { name: 'THE MACHINE IS LISTENING' })).toBeInTheDocument();
      expect(socketMock.emitAck).toHaveBeenCalledWith('find_match', {});
      expect(screen.getByTestId('search-elapsed')).toHaveTextContent('00:03');

      socketMock.emitAck.mockResolvedValueOnce({ ok: true, status: 'IDLE' });
      fireEvent.click(screen.getByRole('button', { name: 'CANCEL SEARCH' }));
      expect(await screen.findByRole('button', { name: 'FIND MATCH' })).toBeInTheDocument();
    });

    it('renders match found from the store, keeps the armory open, then the arena takes over', async () => {
      await ready();
      act(() => {
        useAppStore.getState().applyMatchFound({
          room_code: 'ABCDEF',
          opponent_username: 'Bob_2',
          match_found_delay_seconds: 2,
          countdown_starts_at_ms: Date.now() + 2000,
          server_time_ms: Date.now(),
        });
      });
      expect(screen.getByRole('heading', { name: 'TWO SEATS, ONE PAGE' })).toBeInTheDocument();
      expect(screen.getByTestId('opponent-username')).toHaveTextContent('Bob_2');

      fireEvent.click(within(screen.getByRole('navigation', { name: 'Primary' })).getByRole('button', { name: 'ARMORY' }));
      expect(screen.getByRole('heading', { name: /armory/i })).toBeInTheDocument();
      fireEvent.click(within(screen.getByRole('navigation', { name: 'Primary' })).getByRole('button', { name: 'PLAY' }));
      expect(screen.getByRole('heading', { name: 'TWO SEATS, ONE PAGE' })).toBeInTheDocument();

      act(() => {
        useAppStore.getState().applyRoomState({
          room_code: 'ABCDEF',
          room_state: 'LOBBY',
          members: [],
          current_match_id: null,
        });
      });
      expect(screen.getByRole('heading', { name: 'TWO SEATS, ONE PAGE' })).toBeInTheDocument();
      act(() => {
        useAppStore.getState().applyMatchCountdown({
          match_id: 'm1',
          passage_text: 'abc',
          countdown_deadline: Date.now() + 3000,
          server_time: Date.now(),
        });
      });
      expect(screen.getByRole('heading', { name: /arena/i })).toBeInTheDocument();
    });

    it('shows the search-lost notice on the landing', async () => {
      await ready();
      act(() => {
        useAppStore.getState().applySearchStatus({ status: 'SEARCHING', searching_since_ms: 1, server_time_ms: 2, reason: null });
        useAppStore.getState().applySearchStatus({ status: 'IDLE', searching_since_ms: null, server_time_ms: 3, reason: 'not_searching' });
      });
      expect(await screen.findByTestId('connection-notice')).toHaveAttribute('data-notice', 'search_lost');
    });
  });
});