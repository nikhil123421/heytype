import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mm = vi.hoisted(() => ({ findMatch: vi.fn() }));
const client = vi.hoisted(() => ({ createRoom: vi.fn(), joinRoom: vi.fn(), startAiMatch: vi.fn() }));
vi.mock('../../src/realtime/matchmaking', () => ({ findMatch: mm.findMatch }));
vi.mock('../../src/realtime/socket', () => ({ getSocketClient: () => client }));
vi.mock('../../src/auth/supabase', () => ({
  supabase: null,
  googleEnabled: false,
  startGoogleSignIn: vi.fn(),
  supabaseSignOut: vi.fn(),
}));

import LandingPage from '../../src/pages/LandingPage';
import { resetNav, useNavStore } from '../../src/state/nav';
import { resetStore, useAppStore } from '../../src/state/store';

beforeEach(() => {
  resetStore();
  resetNav();
  mm.findMatch.mockReset();
  client.createRoom.mockReset();
  client.joinRoom.mockReset();
  client.startAiMatch.mockReset();
});
afterEach(cleanup);

describe('LandingPage (player)', () => {
  it('FIND MATCH calls findMatch', async () => {
    mm.findMatch.mockResolvedValue({ ok: true, status: 'SEARCHING', searching_since_ms: 1, server_time_ms: 2 });
    render(<LandingPage username="alice" coinBalance={50} />);
    fireEvent.click(screen.getByRole('button', { name: 'FIND MATCH' }));
    await waitFor(() => expect(mm.findMatch).toHaveBeenCalledTimes(1));
  });

  it('shows themed copy when find_match is rejected', async () => {
    mm.findMatch.mockResolvedValue({ ok: false, error_code: 'already_in_room', message: 'x', room_code: 'ABCDEF' });
    render(<LandingPage username="alice" />);
    fireEvent.click(screen.getByRole('button', { name: 'FIND MATCH' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/already hold a seat/i);
  });

  it('CREATE PRIVATE ROOM calls createRoom and shows errors', async () => {
    client.createRoom.mockResolvedValue({ ok: false, error_code: 'already_searching', message: 'x' });
    render(<LandingPage username="alice" />);
    fireEvent.click(screen.getByRole('button', { name: 'CREATE PRIVATE ROOM' }));
    await waitFor(() => expect(client.createRoom).toHaveBeenCalledTimes(1));
    expect(await screen.findByRole('alert')).toHaveTextContent(/already looking/i);
  });

  it('room code input is uppercase, limited to the alphabet and 6 characters', () => {
    render(<LandingPage username="alice" />);
    const input = screen.getByLabelText('Room code') as HTMLInputElement;
    fireEvent.change(input, { target: { value: 'ab0o1c2' } });
    expect(input.value).toBe('ABC2');
    expect(input).toHaveAttribute('maxlength', '6');
  });

  it('JOIN ROOM rejects an invalid code beside the field without calling the server', () => {
    render(<LandingPage username="alice" />);
    fireEvent.change(screen.getByLabelText('Room code'), { target: { value: 'ABC' } });
    fireEvent.click(screen.getByRole('button', { name: 'JOIN ROOM' }));
    expect(screen.getByRole('alert')).toHaveTextContent(/6 characters/i);
    expect(client.joinRoom).not.toHaveBeenCalled();
  });

  it('JOIN ROOM submits a valid code and shows server errors', async () => {
    client.joinRoom.mockResolvedValue({ ok: false, error_code: 'room_not_found', message: 'x' });
    render(<LandingPage username="alice" />);
    fireEvent.change(screen.getByLabelText('Room code'), { target: { value: 'abc234' } });
    fireEvent.click(screen.getByRole('button', { name: 'JOIN ROOM' }));
    await waitFor(() => expect(client.joinRoom).toHaveBeenCalledWith('ABC234'));
    expect(await screen.findByRole('alert')).toHaveTextContent(/no room answers/i);
  });

  it('shows balance, owned charges and the signal label', () => {
    useAppStore.getState().setSession(
      { player_id: 'p', username: 'alice', coin_balance: 120, inventory: { MIRROR_CURSE: 2, SHADOW_FLICKER: 3 } },
      't',
    );
    useAppStore.getState().setConnectionStatus('connected');
    render(<LandingPage username="alice" coinBalance={120} />);
    expect(screen.getByTestId('landing-coins')).toHaveTextContent('120');
    expect(screen.getByTestId('landing-charges')).toHaveTextContent('5');
    expect(screen.getByTestId('landing-signal')).toHaveTextContent('SIGNAL LIVE');
  });

  it('calls onSignOut', () => {
    const out = vi.fn();
    render(<LandingPage username="alice" onSignOut={out} />);
    fireEvent.click(screen.getByRole('button', { name: /forget me/i }));
    expect(out).toHaveBeenCalled();
  });
});
describe('LandingPage mode cards', () => {
  it('shows two equal cards, MULTIPLAYER and VS AI, with their buttons', () => {
    render(<LandingPage username="alice" />);
    const mp = within(screen.getByTestId('mode-multiplayer'));
    const vs = within(screen.getByTestId('mode-vs-ai'));
    expect(mp.getByRole('heading', { level: 2 })).toHaveTextContent(/multiplayer/i);
    expect(vs.getByRole('heading', { level: 2 })).toHaveTextContent(/vs ai/i);
    expect(mp.getByRole('button', { name: 'FIND MATCH' })).toBeInTheDocument();
    expect(mp.getByRole('button', { name: 'CREATE PRIVATE ROOM' })).toBeInTheDocument();
    expect(mp.getByRole('button', { name: 'JOIN ROOM' })).toBeInTheDocument();
    for (const level of ['easy', 'medium', 'hard']) {
      expect(vs.getByTestId(`ai-${level}`)).toBeInTheDocument();
    }
    expect(vs.queryByRole('button', { name: 'FIND MATCH' })).toBeNull();
  });

  it('an AI difficulty button calls startAiMatch with that level and shows errors', async () => {
    client.startAiMatch.mockResolvedValue({ ok: false, error_code: 'already_searching', message: 'x' });
    render(<LandingPage username="alice" />);
    fireEvent.click(screen.getByTestId('ai-hard'));
    await waitFor(() => expect(client.startAiMatch).toHaveBeenCalledWith('HARD'));
    expect(await screen.findByRole('alert')).toHaveTextContent(/already looking/i);
    expect(mm.findMatch).not.toHaveBeenCalled();
  });

  it('shows the GUEST tag for a guest account without a landing banner, and omits it for google accounts', () => {
    useAppStore.getState().setSession(
      { player_id: 'g', username: 'ghost', coin_balance: 1, inventory: {}, account: 'guest' },
      't',
    );
    const { unmount } = render(<LandingPage username="ghost" onSignOut={() => undefined} />);
    expect(screen.getByText('GUEST')).toBeInTheDocument();
    expect(screen.queryByTestId('guest-notice')).toBeNull();
    expect(screen.getByRole('button', { name: 'Leave' })).toBeInTheDocument();
    unmount();
    resetStore();
    useAppStore.getState().setSession(
      { player_id: 'p', username: 'alice', coin_balance: 1, inventory: {}, account: 'google' },
      't',
    );
    render(<LandingPage username="alice" onSignOut={() => undefined} />);
    expect(screen.queryByText('GUEST')).toBeNull();
    expect(screen.queryByTestId('guest-notice')).toBeNull();
  });
});

describe('LandingPage (signed out)', () => {
  it('shows the headline, hides game actions, and Play as guest leads to the name sheet', () => {
    render(<LandingPage username={null} />);
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(/types back/i);
    expect(screen.queryByRole('button', { name: 'FIND MATCH' })).toBeNull();
    expect(screen.queryByTestId('guest-notice')).toBeNull();
    // Supabase is not configured in tests: the Google button is shown disabled, with the reason.
    const google = screen.getByRole('button', { name: /continue with google/i });
    expect(google).toBeDisabled();
    expect(google).toHaveAccessibleDescription(/not switched on/i);
    expect(screen.getByTestId('race-preview')).toBeInTheDocument();
    expect(screen.getByTestId('power-showcase').querySelectorAll('li')).toHaveLength(11);
    fireEvent.click(screen.getByRole('button', { name: 'Play as guest' }));
    expect(useNavStore.getState().view).toBe('username');
  });
});
