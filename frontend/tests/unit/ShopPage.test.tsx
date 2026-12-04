import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const getShopMock = vi.hoisted(() => vi.fn());
const purchaseMock = vi.hoisted(() => vi.fn());
vi.mock('../../src/api/shop', () => ({
  getShop: getShopMock,
  purchase: purchaseMock,
  getInventory: vi.fn(),
}));

import { ApiError } from '../../src/api/client';
import ShopPage from '../../src/pages/ShopPage';
import { resetNav } from '../../src/state/nav';
import { resetStore, useAppStore } from '../../src/state/store';
import type { ShopBody } from '../../src/types/domain';

const shopBody = (over: Partial<ShopBody> = {}): ShopBody => ({
  prices: {},
  durations: {},
  coin_balance: 120,
  inventory: { MIRROR_CURSE: 2 },
  items: [
    { power: 'MIRROR_CURSE', description: 'Flips the arena.', duration_seconds: 5, price: 50 },
    { power: 'DOUBLE_TAP_CURSE', description: 'Press twice.', duration_seconds: 7, price: 50 },
    { power: 'SHADOW_FLICKER', description: 'Blurs the text.', duration_seconds: 5, price: 50 },
    { power: 'PHANTOM_FINGERS', description: 'Ghost keys.', duration_seconds: 5, price: 50 },
  ],
  ...over,
});

const ID_RE = /^[A-Za-z0-9_-]{16,64}$/;
const item = (name: string) => within(screen.getByRole('heading', { name }).closest('li')!);

beforeEach(() => {
  getShopMock.mockReset();
  purchaseMock.mockReset();
  resetStore();
  resetNav();
  getShopMock.mockResolvedValue(shopBody());
});
afterEach(cleanup);

describe('ShopPage', () => {
  it('renders powers with description, duration, price, owned charges and balance', async () => {
    render(<ShopPage />);
    expect(await screen.findByText('Coins: 120')).toBeInTheDocument();
    const flip = item('Mirror Curse');
    expect(flip.getByText('Flips the arena.')).toBeInTheDocument();
    expect(flip.getByText('5 s')).toBeInTheDocument();
    expect(flip.getByText('50 Coins')).toBeInTheDocument();
    expect(flip.getByTestId('owned-MIRROR_CURSE')).toHaveTextContent('2');
    expect(item('Double Tap Curse').getByText('7 s')).toBeInTheDocument();
    expect(screen.getAllByTestId(/^art-/)).toHaveLength(4);
    expect(screen.getByRole('heading', { name: /cursed relics/i })).toBeInTheDocument();
  });

  it('limits quantity to 1-10 and shows the total', async () => {
    render(<ShopPage />);
    await screen.findByText('Coins: 120');
    const fog = item('Shadow Flicker');
    const input = fog.getByLabelText('Shadow Flicker quantity value');
    fireEvent.change(input, { target: { value: '99' } });
    expect(input).toHaveValue(10);
    fireEvent.change(input, { target: { value: '0' } });
    expect(input).toHaveValue(1);
    fireEvent.click(fog.getByLabelText('Increase Shadow Flicker quantity'));
    expect(fog.getByRole('button', { name: 'Buy for 100 Coins' })).toBeInTheDocument();
  });

  it('disables buy when unaffordable', async () => {
    render(<ShopPage />);
    await screen.findByText('Coins: 120');
    const flip = item('Mirror Curse');
    fireEvent.change(flip.getByLabelText('Mirror Curse quantity value'), { target: { value: '3' } });
    expect(flip.getByRole('button', { name: 'Buy for 150 Coins' })).toBeDisabled();
  });

  it('sends a valid Purchase_Id and replaces balance/inventory with server values', async () => {
    purchaseMock.mockResolvedValue({ coin_balance: 70, inventory: { MIRROR_CURSE: 3 }, replayed: false });
    render(<ShopPage />);
    await screen.findByText('Coins: 120');
    fireEvent.click(item('Mirror Curse').getByRole('button', { name: 'Buy for 50 Coins' }));
    await screen.findByText('Coins: 70');
    const req = purchaseMock.mock.calls[0][0];
    expect(req.purchase_id).toMatch(ID_RE);
    expect(req).toMatchObject({ power: 'MIRROR_CURSE', quantity: 1 });
    expect(item('Mirror Curse').getByTestId('owned-MIRROR_CURSE')).toHaveTextContent('3');
    expect(useAppStore.getState().session.coinBalance).toBe(70);
    expect(useAppStore.getState().session.inventory).toEqual({ MIRROR_CURSE: 3 });
  });

  it('shows ACQUIRED feedback after a successful purchase and clears it on quantity change', async () => {
    purchaseMock.mockResolvedValue({ coin_balance: 70, inventory: { MIRROR_CURSE: 3 }, replayed: false });
    render(<ShopPage />);
    await screen.findByText('Coins: 120');
    fireEvent.click(item('Mirror Curse').getByRole('button', { name: 'Buy for 50 Coins' }));
    expect(await item('Mirror Curse').findByRole('status')).toHaveTextContent(/acquired/i);
    fireEvent.click(item('Mirror Curse').getByLabelText('Increase Mirror Curse quantity'));
    expect(item('Mirror Curse').queryByRole('status')).toBeNull();
  });

  it('reuses the same Purchase_Id when retrying after a network error', async () => {
    purchaseMock
      .mockRejectedValueOnce(new ApiError(0, 'network_error', 'x'))
      .mockResolvedValueOnce({ coin_balance: 70, inventory: {}, replayed: false });
    render(<ShopPage />);
    await screen.findByText('Coins: 120');
    const buy = () => fireEvent.click(item('Mirror Curse').getByRole('button', { name: 'Buy for 50 Coins' }));
    buy();
    await screen.findByRole('alert');
    buy();
    await screen.findByText('Coins: 70');
    expect(purchaseMock.mock.calls[1][0].purchase_id).toBe(purchaseMock.mock.calls[0][0].purchase_id);
  });

  it.each([
    ['insufficient_balance', 402, /purse is too light/i],
    ['purchase_id_conflict', 409, /already struck differently/i],
    ['in_match', 423, /sealed while a race/i],
    ['rate_limited', 429, /too many offers/i],
    ['inventory_cap_exceeded', 400, /cannot hold that many/i],
    ['invalid_purchase_request', 400, /did not understand/i],
  ])('shows themed message for %s', async (code, status, re) => {
    purchaseMock.mockRejectedValue(new ApiError(status, code, 'raw'));
    render(<ShopPage />);
    await screen.findByText('Coins: 120');
    fireEvent.click(item('Mirror Curse').getByRole('button', { name: 'Buy for 50 Coins' }));
    await waitFor(() => expect(item('Mirror Curse').getByRole('alert')).toHaveTextContent(re));
    expect(screen.getByText('Coins: 120')).toBeInTheDocument();
  });

  it('shows an error with retry when the shop fails to load', async () => {
    getShopMock.mockRejectedValueOnce(new ApiError(500, 'http_error', 'x'));
    render(<ShopPage />);
    expect(await screen.findByRole('alert')).toHaveTextContent(/shrouded in fog/i);
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('Coins: 120')).toBeInTheDocument();
  });
});
