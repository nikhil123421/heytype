import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const registerMock = vi.hoisted(() => vi.fn());
const googleMock = vi.hoisted(() => vi.fn());
vi.mock('../../src/api/auth', () => ({ registerGuest: registerMock, googleSignIn: googleMock }));

import { ApiError } from '../../src/api/client';
import { usePendingGoogle } from '../../src/auth/googleFlow';
import UsernameEntryPage from '../../src/pages/UsernameEntryPage';
import { resetNav, useNavStore } from '../../src/state/nav';
import { resetStore, useAppStore } from '../../src/state/store';

async function submit(name: string) {
  const input = screen.getByLabelText('Username');
  fireEvent.change(input, { target: { value: name } });
  fireEvent.submit(input.closest('form')!);
}

beforeEach(() => {
  registerMock.mockReset();
  googleMock.mockReset();
  usePendingGoogle.setState({ accessToken: null, error: null });
  resetStore();
  resetNav();
  useNavStore.getState().go('username');
});
afterEach(cleanup);

describe('UsernameEntryPage validation (Req 1.2)', () => {
  it.each([
    ['', /enter a username/i],
    ['ab', /at least 3 characters/i],
    ['a'.repeat(17), /at most 16 characters/i],
    ['bad name', /only letters, digits and underscores/i],
    ['bad-name', /only letters, digits and underscores/i],
  ])('rejects %j locally', async (name, message) => {
    render(<UsernameEntryPage />);
    await submit(name);
    expect(screen.getByRole('alert')).toHaveTextContent(message);
    expect(registerMock).not.toHaveBeenCalled();
  });
});

describe('UsernameEntryPage submit', () => {
  it('shows username taken beside the field (Req 1.3)', async () => {
    registerMock.mockRejectedValue(new ApiError(409, 'username_taken', 'taken'));
    render(<UsernameEntryPage />);
    await submit('Ghoul_1');
    expect(await screen.findByRole('alert')).toHaveTextContent(/already inked/i);
    expect(screen.getByLabelText('Username')).toHaveAttribute('aria-invalid', 'true');
    expect(useAppStore.getState().session.playerId).toBeNull();
  });

  it('shows a rate-limit message on 429', async () => {
    registerMock.mockRejectedValue(new ApiError(429, 'rate_limited', 'slow'));
    render(<UsernameEntryPage />);
    await submit('Ghoul_1');
    expect(await screen.findByRole('alert')).toHaveTextContent(/too many attempts/i);
  });

  it('stores the session and goes to landing on success', async () => {
    registerMock.mockResolvedValue({
      player_id: 'p1',
      username: 'Ghoul_1',
      coin_balance: 100,
      inventory: {},
      player_token: 't',
    });
    render(<UsernameEntryPage />);
    await submit('Ghoul_1');
    await waitFor(() => expect(useAppStore.getState().session.playerId).toBe('p1'));
    expect(registerMock).toHaveBeenCalledWith('Ghoul_1');
    expect(useNavStore.getState().view).toBe('landing');
  });
});

describe('UsernameEntryPage Google flow', () => {
  it('guest mode shows the Guest kicker and notice', () => {
    render(<UsernameEntryPage />);
    expect(screen.getByTestId('name-sheet')).toHaveTextContent('Guest');
    expect(screen.getByTestId('guest-notice')).toBeInTheDocument();
  });

  it('needs_username: the name sheet submits the pending token with the name, then lands signed in', async () => {
    usePendingGoogle.getState().set('g-access');
    googleMock.mockResolvedValue({
      profile: { player_id: 'g1', username: 'Ghoul_G', coin_balance: 100, inventory: {}, account: 'google', player_token: 'tok' },
    });
    render(<UsernameEntryPage />);
    expect(screen.getByTestId('name-sheet')).toHaveTextContent('Signed in with Google');
    expect(screen.queryByTestId('guest-notice')).toBeNull();
    await submit('Ghoul_G');
    await waitFor(() => expect(useAppStore.getState().session.playerId).toBe('g1'));
    expect(googleMock).toHaveBeenCalledWith('g-access', 'Ghoul_G');
    expect(registerMock).not.toHaveBeenCalled();
    expect(useAppStore.getState().session.account).toBe('google');
    expect(usePendingGoogle.getState().accessToken).toBeNull();
    expect(useNavStore.getState().view).toBe('landing');
  });
});