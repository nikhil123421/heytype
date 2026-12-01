import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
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
const base = { room_code: 'ABCDEF', members, current_match_id: null };

function stubMe(balance = 100) {
  vi.stubGlobal(
    'fetch',
    vi.fn(
      async () =>
        new Response(
          JSON.stringify({ player_id: 'p1', username: 'Ghoul_1', coin_balance: balance, inventory: {} }),
          { status: 200 },
        ),
    ),
  );
}

beforeEach(() => {
  localStorage.clear();
  resetStore();
  resetNav();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

async function signedIn() {
  setToken('good-token');
  stubMe();
  render(<App />);
  await screen.findByRole('button', { name: /create private room/i });
}

describe('AppShell navigation', () => {
  it('renders PLAY, ARMORY, ARCHIVE, PROFILE with PLAY current', async () => {
    await signedIn();
    const nav = screen.getByRole('navigation', { name: 'Primary' });
    for (const label of ['PLAY', 'ARMORY', 'ARCHIVE', 'PROFILE']) {
      expect(within(nav).getByRole('button', { name: label })).toBeInTheDocument();
    }
    expect(within(nav).getByRole('button', { name: 'PLAY' })).toHaveAttribute('aria-current', 'page');
    expect(within(nav).getByRole('button', { name: 'ARMORY' })).not.toHaveAttribute('aria-current');
  });

  it('marks the active entry with a brush underline, not colour alone', async () => {
    await signedIn();
    const nav = screen.getByRole('navigation', { name: 'Primary' });
    expect(within(nav).getAllByTestId('nav-underline')).toHaveLength(1);
    expect(within(nav).getByRole('button', { name: 'PLAY' }).querySelector('[data-testid="nav-underline"]')).not.toBeNull();
    fireEvent.click(within(nav).getByRole('button', { name: 'ARMORY' }));
    expect(within(nav).getByRole('button', { name: 'ARMORY' }).querySelector('[data-testid="nav-underline"]')).not.toBeNull();
    expect(within(nav).getByRole('button', { name: 'PLAY' }).querySelector('[data-testid="nav-underline"]')).toBeNull();
  });

  it('switches views and moves aria-current', async () => {
    await signedIn();
    const nav = screen.getByRole('navigation', { name: 'Primary' });

    fireEvent.click(within(nav).getByRole('button', { name: 'ARMORY' }));
    expect(screen.getByRole('heading', { name: /armory/i })).toBeInTheDocument();
    expect(within(nav).getByRole('button', { name: 'ARMORY' })).toHaveAttribute('aria-current', 'page');
    expect(within(nav).getByRole('button', { name: 'PLAY' })).not.toHaveAttribute('aria-current');

    fireEvent.click(within(nav).getByRole('button', { name: 'ARCHIVE' }));
    expect(screen.getByRole('heading', { name: /archive/i })).toBeInTheDocument();
    expect(within(nav).getByRole('button', { name: 'ARCHIVE' })).toHaveAttribute('aria-current', 'page');

    fireEvent.click(within(nav).getByRole('button', { name: /^profile/i }));
    expect(screen.getByRole('heading', { name: /^profile/i })).toBeInTheDocument();
    expect(within(nav).getByRole('button', { name: /^profile/i })).toHaveAttribute('aria-current', 'page');

    fireEvent.click(within(nav).getByRole('button', { name: 'PLAY' }));
    expect(screen.getByRole('button', { name: /create private room/i })).toBeInTheDocument();
  });

  it('nav items are keyboard focusable buttons in visual order', async () => {
    await signedIn();
    const nav = screen.getByRole('navigation', { name: 'Primary' });
    const labels = within(nav)
      .getAllByRole('button')
      .map((b) => b.textContent);
    expect(labels).toEqual(['PLAY', 'ARMORY', 'ARCHIVE', 'PROFILE']);
    const armory = within(nav).getByRole('button', { name: 'ARMORY' });
    armory.focus();
    expect(armory).toHaveFocus();
  });
});

describe('AppShell header', () => {
  it('shows the balance and updates with the store', async () => {
    await signedIn();
    expect(screen.getByTestId('balance-value')).toHaveTextContent('100');
    expect(screen.getByTestId('balance-badge').querySelector('.tabular-nums')).not.toBeNull();
    act(() => useAppStore.getState().applyBalances({ coin_balance: 175 }));
    expect(screen.getByTestId('balance-value')).toHaveTextContent('175');
  });

  it('shows a zero balance from the server, in tabular mono numbers', async () => {
    setToken('good-token');
    stubMe(0);
    render(<App />);
    await screen.findByRole('button', { name: /create private room/i });
    expect(screen.getByTestId('balance-value')).toHaveTextContent(/^0$/);
    expect(screen.getByTestId('balance-badge')).toHaveClass('font-mono');
    expect(screen.getByTestId('balance-value')).toHaveClass('tabular-nums');
    expect(screen.getByTestId('balance-badge')).toHaveTextContent('Coins');
  });

  it('has no leftover Midnight Frequency hex colors in shell SVGs', async () => {
    await signedIn();
    const html = screen.getByTestId('app-shell').querySelector('header')!.innerHTML.toLowerCase();
    for (const old of ['#c4d59c', '#d19a59']) expect(html).not.toContain(old);
  });

  it('offers a skip link to the main content', async () => {
    await signedIn();
    const skip = screen.getByRole('link', { name: /skip to content/i });
    expect(skip).toHaveAttribute('href', '#main-content');
    expect(document.getElementById('main-content')).not.toBeNull();
  });

  it('labels the signal by connection status', async () => {
    await signedIn();
    const status = screen.getByTestId('signal-status');
    expect(status).toHaveTextContent('DEAD AIR');
    act(() => useAppStore.getState().setConnectionStatus('connected'));
    expect(status).toHaveTextContent('SIGNAL DETECTED');
    act(() => useAppStore.getState().setConnectionStatus('reconnecting'));
    expect(status).toHaveTextContent('RETUNING');
  });

  it('shows the HEYTYPE logo', async () => {
    await signedIn();
    expect(screen.getByTestId('logo')).toHaveAccessibleName('HEYTYPE');
  });
});

describe('AppShell arena and room screens', () => {
  it('keeps only a minimal header during COUNTDOWN and hides all chrome during RACING', async () => {
    await signedIn();
    act(() => useAppStore.getState().setConnectionStatus('connected'));

    act(() => useAppStore.getState().applyRoomState({ ...base, room_state: 'COUNTDOWN', current_match_id: 'm1' }));
    expect(screen.queryByRole('navigation', { name: 'Primary' })).toBeNull();
    expect(screen.queryByTestId('balance-badge')).toBeNull();
    expect(screen.getByTestId('signal-status')).toHaveTextContent('TRANSMISSION ACTIVE');
    expect(screen.getByTestId('logo')).toBeInTheDocument();

    act(() => useAppStore.getState().applyRoomState({ ...base, room_state: 'RACING', current_match_id: 'm1' }));
    expect(screen.getByTestId('app-shell')).toHaveAttribute('data-variant', 'arena');
    expect(screen.getByTestId('app-shell')).toHaveAttribute('data-racing', 'true');
    expect(screen.queryByRole('navigation', { name: 'Primary' })).toBeNull();
    expect(screen.queryByTestId('balance-badge')).toBeNull();
    expect(screen.queryByTestId('signal-status')).toBeNull();
    expect(screen.queryByTestId('logo')).toBeNull();
    expect(screen.queryByTestId('grain')).toBeNull();
    expect(screen.queryByTestId('vignette')).toBeNull();
    expect(screen.queryByRole('link', { name: /skip to content/i })).toBeNull();
    expect(screen.getByRole('heading', { name: /arena/i })).toBeInTheDocument();
  });

  it('brings the chrome back when the match finishes', async () => {
    await signedIn();
    act(() => useAppStore.getState().applyRoomState({ ...base, room_state: 'RACING', current_match_id: 'm1' }));
    expect(screen.queryByRole('navigation', { name: 'Primary' })).toBeNull();
    act(() => useAppStore.getState().applyRoomState({ ...base, room_state: 'FINISHED', current_match_id: 'm1' }));
    expect(screen.getByRole('navigation', { name: 'Primary' })).toBeInTheDocument();
    expect(screen.getByTestId('balance-badge')).toBeInTheDocument();
  });

  it('keeps the nav in the lobby and results, and lets ARMORY open over the lobby', async () => {
    await signedIn();
    act(() => useAppStore.getState().applyRoomState({ ...base, room_state: 'LOBBY' }));
    const nav = screen.getByRole('navigation', { name: 'Primary' });
    expect(screen.getByRole('heading', { name: /frequency room/i })).toBeInTheDocument();

    fireEvent.click(within(nav).getByRole('button', { name: 'ARMORY' }));
    expect(screen.getByRole('heading', { name: /armory/i })).toBeInTheDocument();

    fireEvent.click(within(nav).getByRole('button', { name: 'PLAY' }));
    expect(screen.getByRole('heading', { name: /frequency room/i })).toBeInTheDocument();
  });

  it('a Room_State change closes a secondary view and the arena takes over', async () => {
    await signedIn();
    act(() => useAppStore.getState().applyRoomState({ ...base, room_state: 'LOBBY' }));
    fireEvent.click(within(screen.getByRole('navigation', { name: 'Primary' })).getByRole('button', { name: 'ARCHIVE' }));
    act(() => useAppStore.getState().applyRoomState({ ...base, room_state: 'RACING', current_match_id: 'm1' }));
    expect(screen.getByRole('heading', { name: /arena/i })).toBeInTheDocument();
    act(() => useAppStore.getState().applyRoomState({ ...base, room_state: 'FINISHED', current_match_id: 'm1' }));
    expect(screen.getByRole('heading', { name: /transmission archived/i })).toBeInTheDocument();
  });
});

describe('AppShell without a session', () => {
  it('shows only the brand, no nav, balance or status, and the username entry path', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 401 })));
    render(<App />);
    fireEvent.click(await screen.findByRole('button', { name: /tune in/i }));
    expect(screen.getByTestId('app-shell')).toHaveAttribute('data-variant', 'guest');
    expect(screen.getByTestId('logo')).toBeInTheDocument();
    expect(screen.queryByRole('navigation', { name: 'Primary' })).toBeNull();
    expect(screen.queryByTestId('balance-badge')).toBeNull();
    expect(screen.queryByTestId('signal-status')).toBeNull();
    expect(screen.getByLabelText('Username')).toBeInTheDocument();
  });
});

describe('Texture overlay', () => {
  it('is mounted exactly once across screens', async () => {
    await signedIn();
    expect(screen.getAllByTestId('texture-overlay')).toHaveLength(1);
    act(() => useAppStore.getState().applyRoomState({ ...base, room_state: 'RACING', current_match_id: 'm1' }));
    expect(screen.getAllByTestId('texture-overlay')).toHaveLength(1);
    expect(screen.getByTestId('texture-overlay')).toHaveAttribute('aria-hidden', 'true');
  });
});
