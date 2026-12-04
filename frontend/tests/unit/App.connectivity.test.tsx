import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const socketMock = vi.hoisted(() => ({
  connect: vi.fn(),
  disconnect: vi.fn(),
  timeSync: vi.fn(async () => Date.now()),
}));
vi.mock('../../src/realtime/socket', () => ({ getSocketClient: () => socketMock }));

import App from '../../src/App';
import { setToken } from '../../src/api/tokenStorage';
import { resetNav } from '../../src/state/nav';
import { resetStore, useAppStore } from '../../src/state/store';
import type { Member } from '../../src/types/domain';

const members: Member[] = [
  { player_id: 'p1', username: 'Ghoul_1', ready: false, host: true, connected: true },
];

beforeEach(() => {
  localStorage.clear();
  resetStore();
  resetNav();
  setToken('good-token');
  vi.stubGlobal(
    'fetch',
    vi.fn(
      async () =>
        new Response(
          JSON.stringify({ player_id: 'p1', username: 'Ghoul_1', coin_balance: 100, inventory: {} }),
          { status: 200 },
        ),
    ),
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

async function inRoom() {
  render(<App />);
  await screen.findByRole('button', { name: /create private room/i });
  act(() =>
    useAppStore.getState().applyRoomState({
      room_code: 'ABCDEF',
      room_state: 'LOBBY',
      members,
      current_match_id: null,
    }),
  );
}

describe('App connectivity UX', () => {
  it('shows the reconnecting banner while reconnecting and hides it after', async () => {
    render(<App />);
    await screen.findByRole('button', { name: /create private room/i });
    act(() => useAppStore.getState().setConnectionStatus('reconnecting'));
    expect(screen.getByTestId('reconnecting-banner')).toBeInTheDocument();
    act(() => useAppStore.getState().setConnectionStatus('connected'));
    expect(screen.queryByTestId('reconnecting-banner')).toBeNull();
  });

  it('room_lost returns to landing with a notice and the balance', async () => {
    await inRoom();
    act(() => useAppStore.getState().applyRoomLost({ room_code: 'ABCDEF', coin_balance: 90, inventory: {} }));
    const notice = await screen.findByTestId('connection-notice');
    expect(notice).toHaveTextContent(/room is gone/i);
    expect(notice).toHaveTextContent('90');
    expect(screen.getByRole('button', { name: /create private room/i })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /dismiss/i }));
    expect(screen.queryByTestId('connection-notice')).toBeNull();
  });

  it('removed_from_room shows the notice with the balance', async () => {
    await inRoom();
    act(() =>
      useAppStore.getState().applyRemovedFromRoom({
        room_code: 'ABCDEF',
        message: 'You were removed from the room.',
        coin_balance: 120,
        inventory: {},
      }),
    );
    const notice = await screen.findByTestId('connection-notice');
    expect(notice).toHaveTextContent(/pulled out/i);
    expect(notice).toHaveTextContent('120');
  });
});
