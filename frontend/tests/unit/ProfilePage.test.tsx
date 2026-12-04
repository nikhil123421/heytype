import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const meMock = vi.hoisted(() => vi.fn());
const getInventoryMock = vi.hoisted(() => vi.fn());
vi.mock('../../src/api/auth', async (orig) => ({
  ...(await orig<typeof import('../../src/api/auth')>()),
  me: meMock,
}));
vi.mock('../../src/api/shop', () => ({
  getShop: vi.fn(),
  purchase: vi.fn(),
  getInventory: getInventoryMock,
}));

import { ApiError } from '../../src/api/client';
import { TOKEN_KEY, getToken, setToken } from '../../src/api/tokenStorage';
import ProfilePage from '../../src/pages/ProfilePage';
import { resetNav, useNavStore } from '../../src/state/nav';
import { resetStore, useAppStore } from '../../src/state/store';

beforeEach(() => {
  meMock.mockReset();
  getInventoryMock.mockReset();
  resetStore();
  resetNav();
  localStorage.clear();
  useAppStore.getState().setSession(
    { player_id: 'p1', username: 'Grim_Reader', coin_balance: 10, inventory: {} },
    'tok',
  );
  setToken('tok');
  meMock.mockResolvedValue({ player_id: 'p1', username: 'Grim_Reader', coin_balance: 140, inventory: {} });
  getInventoryMock.mockResolvedValue({ inventory: { MIRROR_CURSE: 3, SHADOW_FLICKER: 1 } });
});
afterEach(cleanup);

describe('ProfilePage', () => {
  it('shows username, server balance and inventory per Power', async () => {
    render(<ProfilePage />);
    expect(screen.getByTestId('profile-username')).toHaveTextContent('Grim_Reader');
    await waitFor(() => expect(screen.getByTestId('profile-balance')).toHaveTextContent('140'));
    expect(screen.getByTestId('charges-MIRROR_CURSE')).toHaveTextContent('3');
    expect(screen.getByTestId('charges-SHADOW_FLICKER')).toHaveTextContent('1');
    expect(screen.getByTestId('charges-DOUBLE_TAP_CURSE')).toHaveTextContent('0');
    expect(screen.getAllByTestId(/^icon-/)).toHaveLength(10);
    expect(useAppStore.getState().session.coinBalance).toBe(140);
  });

  it('shows a themed error with retry when loading fails', async () => {
    getInventoryMock.mockRejectedValueOnce(new ApiError(500, 'server_error', 'boom'));
    render(<ProfilePage />);
    expect(await screen.findByRole('alert')).toHaveTextContent(/could not be loaded/i);
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(screen.getByTestId('charges-MIRROR_CURSE')).toHaveTextContent('3'));
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('requires confirmation, then clears the token, resets the store and returns to username entry', async () => {
    render(<ProfilePage />);
    await waitFor(() => expect(screen.getByTestId('profile-balance')).toHaveTextContent('140'));

    fireEvent.click(screen.getByRole('button', { name: 'Sign out' }));
    expect(screen.getByRole('alertdialog')).toHaveTextContent(/cannot be recovered/i);
    expect(getToken()).toBe('tok');
    expect(useAppStore.getState().session.playerId).toBe('p1');

    fireEvent.click(screen.getByRole('button', { name: 'Stay' }));
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(getToken()).toBe('tok');

    fireEvent.click(screen.getByRole('button', { name: 'Sign out' }));
    fireEvent.click(screen.getByRole('button', { name: /sign out and forget me/i }));
    expect(localStorage.getItem(TOKEN_KEY)).toBeNull();
    expect(useAppStore.getState().session.playerId).toBeNull();
    expect(useNavStore.getState().view).toBe('username');
  });
});
