import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const client = vi.hoisted(() => ({ createRoom: vi.fn(), joinRoom: vi.fn() }));
vi.mock('../../src/realtime/socket', () => ({ getSocketClient: () => client }));

import CreateJoinRoomPage from '../../src/pages/CreateJoinRoomPage';
import { resetNav, useNavStore } from '../../src/state/nav';

beforeEach(() => {
  client.createRoom.mockReset();
  client.joinRoom.mockReset();
  resetNav();
  useNavStore.getState().go('create_join');
});
afterEach(cleanup);

function typeCode(v: string) {
  const input = screen.getByLabelText('Room code');
  fireEvent.change(input, { target: { value: v } });
  return input;
}

describe('CreateJoinRoomPage', () => {
  it('create calls createRoom', async () => {
    client.createRoom.mockResolvedValue({ ok: true });
    render(<CreateJoinRoomPage />);
    fireEvent.click(screen.getByRole('button', { name: 'Create a room' }));
    await waitFor(() => expect(client.createRoom).toHaveBeenCalledTimes(1));
  });

  it('uppercases input and sends the code', async () => {
    client.joinRoom.mockResolvedValue({ ok: true });
    render(<CreateJoinRoomPage />);
    const input = typeCode('abc234');
    expect(input).toHaveValue('ABC234');
    fireEvent.submit(input.closest('form')!);
    await waitFor(() => expect(client.joinRoom).toHaveBeenCalledWith('ABC234'));
  });

  it.each(['ABC12', 'ABCDE0', 'ABCDEO', 'ABCDE1', 'ABCDEI', 'ABCDEL'])(
    'blocks invalid code %s client-side',
    (code) => {
      render(<CreateJoinRoomPage />);
      const input = typeCode(code);
      fireEvent.submit(input.closest('form')!);
      expect(screen.getByRole('alert')).toHaveTextContent(/6 characters/i);
      expect(client.joinRoom).not.toHaveBeenCalled();
    },
  );

  it.each([
    ['room_not_found', undefined, /no room answers/i],
    ['room_full', undefined, /four seats/i],
    ['match_in_progress', undefined, /already on the page/i],
    ['already_in_room', 'QWERTY', /QWERTY/],
    ['rate_limited', undefined, /too many/i],
    ['already_searching', undefined, /already looking/i],
  ])('shows %s beside the field', async (error_code, room_code, message) => {
    client.joinRoom.mockResolvedValue({ ok: false, error_code, message: 'x', room_code });
    render(<CreateJoinRoomPage />);
    const input = typeCode('ABCDEF');
    fireEvent.submit(input.closest('form')!);
    expect(await screen.findByRole('alert')).toHaveTextContent(message);
    expect(input).toHaveAttribute('aria-invalid', 'true');
  });

  it('back returns to landing', () => {
    render(<CreateJoinRoomPage />);
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(useNavStore.getState().view).toBe('landing');
  });
});
