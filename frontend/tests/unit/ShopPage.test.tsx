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
import type { ShopBody, ShopItemBody } from '../../src/types/domain';

/** Server-shaped items for the eleven Powers; prices and durations are arbitrary server values. */
const ROSTER: ShopItemBody[] = [
  { power: 'PHANTOM_FINGERS', name: 'Phantom Fingers', category: 'Disruption', target: 'opponent', description: 'Ghost keys.', duration_seconds: 5, price: 50 },
  { power: 'SHADOW_FLICKER', name: 'Shadow Flicker', category: 'Disruption', target: 'opponent', description: 'Darkness but the caret.', duration_seconds: 6, price: 50 },
  { power: 'SUDDEN_SHIFT', name: 'Sudden Shift', category: 'Disruption', target: 'opponent', description: 'Random capitals.', duration_seconds: 7, price: 51 },
  { power: 'DOUBLE_TAP_CURSE', name: 'Double Tap Curse', category: 'Heavy Offense', target: 'opponent', description: 'Press twice.', duration_seconds: 6, price: 75 },
  { power: 'MIRROR_CURSE', name: 'Mirror Curse', category: 'Heavy Offense', target: 'opponent', description: 'Flips the arena.', duration_seconds: 5, price: 50 },
  { power: 'BACKSPACE_BAN', name: 'Backspace Ban', category: 'Tactical Control', target: 'opponent', description: 'No Backspace.', duration_seconds: 5, price: 76 },
  { power: 'EXORCISM', name: 'Exorcism', category: 'Reactive Defense', target: 'self', description: 'Cleanse curses.', duration_seconds: 0, price: 77 },
  { power: 'IRON_WILL', name: 'Iron Will', category: 'Proactive Defense', target: 'self', description: 'Ward.', duration_seconds: 8, price: 78 },
  { power: 'BLOOD_TAX', name: 'Blood Tax', category: 'Punisher', target: 'opponent', description: 'Typos cost words.', duration_seconds: 6, price: 100 },
  { power: 'ADRENALINE_RUSH', name: 'Adrenaline Rush', category: 'Self-Buff', target: 'self', description: 'Auto-correct.', duration_seconds: 4, price: 101 },
  { power: 'INVERT_CURSE', name: 'Invert Curse', category: 'Heavy Offense', target: 'opponent', description: 'Flips upside down.', duration_seconds: 5, price: 150 },
];

const shopBody = (over: Partial<ShopBody> = {}): ShopBody => ({
  prices: {},
  durations: {},
  coin_balance: 120,
  inventory: { MIRROR_CURSE: 2 },
  items: ROSTER,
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
    expect(item('Double Tap Curse').getByText('6 s')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: /key cabinet/i })).toBeInTheDocument();
  });

  it('lists all eleven Powers with category, description, duration, price and art from server data', async () => {
    render(<ShopPage />);
    await screen.findByText('Coins: 120');
    expect(screen.getAllByTestId(/^art-/)).toHaveLength(11);
    for (const r of ROSTER) {
      const card = within(screen.getByTestId(`shop-item-${r.power}`));
      expect(card.getByRole('heading', { name: r.name! })).toBeInTheDocument();
      expect(card.getByTestId(`category-${r.power}`)).toHaveTextContent(r.category!);
      expect(card.getByText(r.description)).toBeInTheDocument();
      expect(card.getByTestId(`duration-${r.power}`)).toHaveTextContent(r.duration_seconds === 0 ? 'Instant' : `${r.duration_seconds} s`);
      expect(card.getByText(`${r.price} Coins`)).toBeInTheDocument();
      expect(card.getByTestId(`target-kind-${r.power}`)).toHaveTextContent(r.target === 'self' ? 'Self' : 'Opponent');
      expect(card.getByTestId(`art-${r.power}`)).toBeInTheDocument();
    }
    expect(screen.getByTestId('duration-EXORCISM')).toHaveTextContent('Instant');
  });

  it('groups the Powers under their category headings, in server order', async () => {
    render(<ShopPage />);
    await screen.findByText('Coins: 120');
    const headings = screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent);
    expect(headings).toEqual([
      'Disruption',
      'Heavy Offense',
      'Tactical Control',
      'Reactive Defense',
      'Proactive Defense',
      'Punisher',
      'Self-Buff',
    ]);
    const group = within(screen.getByTestId('shop-group-Disruption'));
    expect(group.getAllByTestId(/^shop-item-/)).toHaveLength(3);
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
    ['purchase_id_conflict', 409, /already used for something else/i],
    ['in_match', 423, /locked while a race/i],
    ['rate_limited', 429, /too many offers/i],
    ['inventory_cap_exceeded', 400, /cannot carry that many/i],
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
    expect(await screen.findByRole('alert')).toHaveTextContent(/cabinet is jammed/i);
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('Coins: 120')).toBeInTheDocument();
  });
});
