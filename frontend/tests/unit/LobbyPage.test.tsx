import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const client = vi.hoisted(() => ({ toggleReady: vi.fn(), leaveRoom: vi.fn(), setLoadout: vi.fn() }));
const mm = vi.hoisted(() => ({ findMatch: vi.fn() }));
vi.mock('../../src/realtime/socket', () => ({ getSocketClient: () => client }));
vi.mock('../../src/realtime/matchmaking', () => mm);

import LobbyPage from '../../src/pages/LobbyPage';
import { resetNav, useNavStore } from '../../src/state/nav';
import { resetStore, useAppStore } from '../../src/state/store';
import type { Member } from '../../src/types/domain';

const members = (aReady: boolean): Member[] => [
  { player_id: 'p1', username: 'Alice', ready: aReady, host: true, connected: true },
  { player_id: 'p2', username: 'Bob', ready: false, host: false, connected: false },
];

beforeEach(() => {
  client.toggleReady.mockReset().mockResolvedValue({ ok: true });
  client.leaveRoom.mockReset().mockResolvedValue({ ok: true });
  mm.findMatch.mockReset().mockResolvedValue({ ok: true });
  resetStore();
  resetNav();
  useAppStore.setState((s) => ({
    session: { ...s.session, playerId: 'p1', username: 'Alice' },
  }));
  useAppStore.getState().applyRoomState({
    room_code: 'ABC234',
    room_state: 'LOBBY',
    members: members(false),
    current_match_id: null,
  });
});
afterEach(cleanup);

describe('LobbyPage', () => {
  it('renders code, members, ready, host and connection as text', () => {
    render(<LobbyPage />);
    expect(screen.getByLabelText('Room code')).toHaveTextContent('ABC234');
    expect(screen.getByText('Frequency')).toBeInTheDocument();
    const items = within(screen.getByRole('list', { name: 'Room members' })).getAllByRole('listitem');
    expect(items).toHaveLength(4);
    expect(items[0]).toHaveTextContent('Alice');
    expect(items[0]).toHaveTextContent('HOST');
    expect(items[0]).toHaveTextContent('STANDING BY');
    expect(items[1]).toHaveTextContent('Bob');
    expect(items[1]).toHaveTextContent('DISCONNECTED');
    expect(screen.getByText(/2 to 4 members are all ready/i)).toBeInTheDocument();
  });

  it('shows "awaiting a soul" for empty slots', () => {
    render(<LobbyPage />);
    expect(screen.getAllByTestId('empty-slot')).toHaveLength(2);
    expect(screen.getAllByText('awaiting a soul')).toHaveLength(2);
  });

  it('puts the Room_Code on a tag and shows the Ready stamp with a text label only when ready', () => {
    render(<LobbyPage />);
    expect(screen.getByTestId('room-code-tag')).toHaveTextContent('ABC234');
    expect(screen.queryByTestId('stamp')).toBeNull();
    expect(screen.getByRole('switch')).toHaveTextContent('Click when ready');
    act(() => {
      useAppStore.getState().applyRoomState({
        room_code: 'ABC234',
        room_state: 'LOBBY',
        members: members(true),
        current_match_id: null,
      });
    });
    expect(screen.getByTestId('stamp')).toHaveTextContent('Ready');
    expect(screen.getByRole('switch')).toHaveTextContent('Ready. Click to wait');
  });

  it('shows READY text for a ready member', () => {
    act(() => {
      useAppStore.getState().applyRoomState({
        room_code: 'ABC234',
        room_state: 'LOBBY',
        members: members(true),
        current_match_id: null,
      });
    });
    render(<LobbyPage />);
    const items = within(screen.getByRole('list', { name: 'Room members' })).getAllByRole('listitem');
    expect(items[0]).toHaveTextContent('READY');
    expect(items[0]).not.toHaveTextContent('STANDING BY');
  });

  it('toggle calls toggleReady and reflects the server value after a store update', async () => {
    render(<LobbyPage />);
    const toggle = screen.getByRole('switch');
    expect(toggle).toHaveAttribute('aria-checked', 'false');
    fireEvent.click(toggle);
    await waitFor(() => expect(client.toggleReady).toHaveBeenCalledWith(true));
    expect(screen.getByRole('switch')).toHaveAttribute('aria-checked', 'false');
    act(() => {
      useAppStore.getState().applyRoomState({
        room_code: 'ABC234',
        room_state: 'LOBBY',
        members: members(true),
        current_match_id: null,
      });
    });
    expect(screen.getByRole('switch')).toHaveAttribute('aria-checked', 'true');
  });

  it('leave calls leaveRoom', async () => {
    render(<LobbyPage />);
    fireEvent.click(screen.getByRole('button', { name: 'Leave room' }));
    await waitFor(() => expect(client.leaveRoom).toHaveBeenCalledTimes(1));
  });

  it('copy button writes the code to the clipboard', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    render(<LobbyPage />);
    fireEvent.click(screen.getByRole('button', { name: 'Copy code' }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith('ABC234'));
  });

  it('shows the Loadout picker with owned charges and an ARMORY link', () => {
    useAppStore.setState((s) => ({
      session: { ...s.session, inventory: { MIRROR_CURSE: 3, SHADOW_FLICKER: 1 } },
    }));
    render(<LobbyPage />);
    expect(screen.getByTestId('loadout-MIRROR_CURSE')).toHaveTextContent('3');
    expect(screen.getByTestId('loadout-SHADOW_FLICKER')).toHaveTextContent('1');
    expect(screen.getByTestId('loadout-DOUBLE_TAP_CURSE')).toHaveTextContent('0');
    fireEvent.click(screen.getByRole('button', { name: 'Open ARMORY' }));
    expect(useNavStore.getState().view).toBe('shop');
  });
  it('picking an owned power sends set_loadout and shows a themed error on refusal', async () => {
    useAppStore.setState((s) => ({ session: { ...s.session, inventory: { EXORCISM: 1 } } }));
    client.setLoadout.mockResolvedValue({ ok: false, error_code: 'NOT_IN_LOBBY', message: 'x' });
    render(<LobbyPage />);
    fireEvent.click(screen.getByTestId('loadout-pick-EXORCISM'));
    await waitFor(() => expect(client.setLoadout).toHaveBeenCalledWith(['EXORCISM']));
    expect(await screen.findByTestId('loadout-error')).toHaveTextContent(/only change in the lobby/i);
  });
  it('does not fabricate a passage preview', () => {
    render(<LobbyPage />);
    expect(screen.getByText('Passage revealed at countdown.')).toBeInTheDocument();
  });

  it('shows the locked state in COUNTDOWN and disables Ready', () => {
    act(() => {
      useAppStore.setState((s) => ({ room: { ...s.room, roomState: 'COUNTDOWN' } }));
    });
    render(<LobbyPage />);
    expect(screen.getByText(/DOOR SEALED/)).toBeInTheDocument();
    expect(screen.getByRole('switch')).toBeDisabled();
  });

  describe('matchmade room', () => {
    beforeEach(() => {
      useAppStore.setState((s) => ({ room: { ...s.room, matchmade: true } }));
    });
    it('hides the share prompt and shows Find new match', () => {
      render(<LobbyPage />);
      expect(screen.queryByRole('button', { name: 'Copy code' })).toBeNull();
      expect(screen.getByRole('button', { name: 'Find new match' })).toBeInTheDocument();
    });

    it('leaves the room then starts a new search', async () => {
      const order: string[] = [];
      client.leaveRoom.mockImplementation(async () => {
        order.push('leave');
        return { ok: true };
      });
      mm.findMatch.mockImplementation(async () => {
        order.push('find');
        return { ok: true };
      });
      render(<LobbyPage />);
      fireEvent.click(screen.getByRole('button', { name: 'Find new match' }));
      await waitFor(() => expect(mm.findMatch).toHaveBeenCalledTimes(1));
      expect(order).toEqual(['leave', 'find']);
    });

    it('does not search when leaving fails', async () => {
      client.leaveRoom.mockResolvedValue({ ok: false, error_code: 'internal_error', message: 'x' });
      render(<LobbyPage />);
      fireEvent.click(screen.getByRole('button', { name: 'Find new match' }));
      expect(await screen.findByRole('alert')).toBeInTheDocument();
      expect(mm.findMatch).not.toHaveBeenCalled();
    });

    it('shows already_searching copy when the search is refused', async () => {
      mm.findMatch.mockResolvedValue({ ok: false, error_code: 'already_searching', message: 'x' });
      render(<LobbyPage />);
      fireEvent.click(screen.getByRole('button', { name: 'Find new match' }));
      expect(await screen.findByRole('alert')).toHaveTextContent(/already scanning/i);
    });
  });

  it('private room has no Find new match', () => {
    render(<LobbyPage />);
    expect(screen.queryByRole('button', { name: 'Find new match' })).toBeNull();
  });
});
