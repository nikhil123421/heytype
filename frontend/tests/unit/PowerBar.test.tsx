import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import PowerBar from '../../src/components/powers/PowerBar';
import TargetSelector, { eligibleTargets } from '../../src/components/powers/TargetSelector';
import {
  initialConnection,
  initialMatch,
  initialSession,
  resetStore,
  useAppStore,
} from '../../src/state/store';

const mockClient = vi.hoisted(() => ({ activatePower: vi.fn() }));
vi.mock('../../src/realtime/socket', () => ({ getSocketClient: () => mockClient }));

const mk = (id: string, name: string) => ({ player_id: id, username: name, ready: true, host: false, connected: true });
const NOW = 1_000_000;

function seed(opts: { members?: string[]; inventory?: Record<string, number>; matchState?: 'RACING' | 'COUNTDOWN'; myStatus?: 'ACTIVE' | 'FINISHED' } = {}) {
  const ids = opts.members ?? ['p1', 'p2'];
  useAppStore.setState({
    session: { ...initialSession(), playerId: 'p1', inventory: opts.inventory ?? { FLIP_CURSE: 2, FOG_OF_FEAR: 1 } },
    room: { roomCode: 'ABC234', roomState: 'RACING', members: ids.map((i) => mk(i, `n${i}`)), currentMatchId: 'm1', matchmade: false },
    match: {
      ...initialMatch(),
      matchId: 'm1',
      matchState: opts.matchState ?? 'RACING',
      players: opts.myStatus ? { p1: { player_id: 'p1', progress: 100, wpm: 1, accuracy: 100, status: opts.myStatus } } : {},
    },
    connection: { ...initialConnection(), status: 'connected', clockOffsetMs: 0 },
  });
}
const btn = (p: string) => screen.getByTestId(`power-${p}`);

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  resetStore();
  mockClient.activatePower.mockReset();
});
afterEach(() => vi.useRealTimers());

describe('PowerBar', () => {
  it('shows charges and disables powers with zero charges', () => {
    seed();
    render(<PowerBar />);
    expect(screen.getByTestId('charges-FLIP_CURSE').textContent).toBe('×2');
    expect(btn('FLIP_CURSE')).toBeEnabled();
    expect(btn('DOUBLE_TAP_CURSE')).toBeDisabled();
    expect(btn('PHANTOM_FINGERS')).toBeDisabled();
  });

  it('renders a cursed-item card per power with art, name, Alt+N and a text status', () => {
    seed();
    render(<PowerBar />);
    const powers = ['FLIP_CURSE', 'DOUBLE_TAP_CURSE', 'FOG_OF_FEAR', 'PHANTOM_FINGERS'];
    powers.forEach((p, i) => {
      expect(btn(p)).toContainElement(screen.getByTestId(`art-${p}`));
      expect(btn(p)).toHaveAttribute('aria-keyshortcuts', `Alt+${i + 1}`);
      expect(btn(p)).toHaveTextContent(`Alt+${i + 1}`);
    });
    expect(btn('FLIP_CURSE')).toHaveTextContent('Flip Curse');
    expect(screen.getByTestId('status-FLIP_CURSE')).toHaveTextContent('Ready');
    expect(screen.getByTestId('status-DOUBLE_TAP_CURSE')).toHaveTextContent('No charges');
  });

  it('states the cooldown in words on every card after a cast', async () => {
    seed();
    mockClient.activatePower.mockResolvedValue({
      ok: true, power: 'FLIP_CURSE', target_player_id: 'p2', start_time: NOW, expiry_time: NOW + 5000, charges: 1,
    });
    render(<PowerBar />);
    await act(async () => {
      fireEvent.click(btn('FLIP_CURSE'));
    });
    expect(screen.getByTestId('status-FLIP_CURSE')).toHaveTextContent(/Recovering \d+s/);
    expect(btn('FLIP_CURSE')).toBeDisabled();
  });

  it('keeps target selection keyboard accessible (radio buttons that are not disabled)', () => {
    seed({ members: ['p1', 'p2', 'p3'] });
    render(<PowerBar />);
    const radios = screen.getAllByRole('radio');
    expect(radios).toHaveLength(2);
    for (const r of radios) expect(r).not.toBeDisabled();
    fireEvent.click(radios[1]);
    expect(radios[1]).toHaveAttribute('aria-checked', 'true');
    expect(radios[1]).toHaveTextContent('✓');
  });

  it('replaces displayed charges when the store inventory changes', () => {
    seed();
    render(<PowerBar />);
    act(() => useAppStore.getState().applyBalances({ inventory: { FLIP_CURSE: 7 } }));
    expect(screen.getByTestId('charges-FLIP_CURSE').textContent).toBe('×7');
  });

  it('is disabled when not racing or when the local player finished', () => {
    seed({ matchState: 'COUNTDOWN' });
    const { unmount } = render(<PowerBar />);
    expect(btn('FLIP_CURSE')).toBeDisabled();
    unmount();
    seed({ myStatus: 'FINISHED' });
    render(<PowerBar />);
    expect(btn('FLIP_CURSE')).toBeDisabled();
  });

  it('activates with a valid request id, the match id and the preselected single opponent; updates charges; starts cooldown', async () => {
    seed();
    mockClient.activatePower.mockResolvedValue({
      ok: true,
      power: 'FLIP_CURSE',
      target_player_id: 'p2',
      start_time: NOW,
      expiry_time: NOW + 5000,
      charges: 1,
    });
    render(<PowerBar />);
    expect(screen.getByTestId('target-p2')).toHaveAttribute('aria-checked', 'true');
    await act(async () => {
      fireEvent.click(btn('FLIP_CURSE'));
    });
    const req = mockClient.activatePower.mock.calls[0][0];
    expect(req).toMatchObject({ match_id: 'm1', power: 'FLIP_CURSE', target_player_id: 'p2' });
    expect(req.activation_request_id).toMatch(/^[A-Za-z0-9_-]{8,64}$/);
    expect(useAppStore.getState().session.inventory.FLIP_CURSE).toBe(1);
    expect(useAppStore.getState().session.inventory.FOG_OF_FEAR).toBe(1);
    // cooldown derived from the server start_time
    expect(btn('FLIP_CURSE')).toBeDisabled();
    expect(btn('FOG_OF_FEAR')).toBeDisabled();
    expect(screen.getByTestId('power-cooldown')).toBeInTheDocument();
    act(() => void vi.advanceTimersByTime(5100));
    expect(btn('FLIP_CURSE')).toBeEnabled();
    expect(screen.queryByTestId('power-cooldown')).toBeNull();
  });

  it('uses the clock offset for the cooldown', async () => {
    seed();
    useAppStore.getState().setClockOffset(10_000); // server is 10 s ahead of the client
    mockClient.activatePower.mockResolvedValue({
      ok: true, power: 'FLIP_CURSE', target_player_id: 'p2', start_time: NOW + 10_000, expiry_time: NOW + 15_000, charges: 1,
    });
    render(<PowerBar />);
    await act(async () => {
      fireEvent.click(btn('FLIP_CURSE'));
    });
    act(() => void vi.advanceTimersByTime(4000));
    expect(btn('FLIP_CURSE')).toBeDisabled();
    act(() => void vi.advanceTimersByTime(1250));
    expect(btn('FLIP_CURSE')).toBeEnabled();
  });

  it('shows a themed message for a rejection and keeps charges', async () => {
    seed();
    mockClient.activatePower.mockResolvedValue({ ok: false, reason: 'ALREADY_ACTIVE' });
    render(<PowerBar />);
    await act(async () => {
      fireEvent.click(btn('FLIP_CURSE'));
    });
    expect(screen.getByTestId('power-message').textContent).toMatch(/already afflicts/i);
    expect(useAppStore.getState().session.inventory.FLIP_CURSE).toBe(2);
    expect(useAppStore.getState().match.lastActivationRejection).toBe('ALREADY_ACTIVE');
    expect(btn('FLIP_CURSE')).toBeEnabled(); // rejection starts no cooldown
  });

  it('requires choosing a target with three players', async () => {
    seed({ members: ['p1', 'p2', 'p3'] });
    mockClient.activatePower.mockResolvedValue({
      ok: true, power: 'FLIP_CURSE', target_player_id: 'p3', start_time: NOW, expiry_time: NOW + 5000, charges: 1,
    });
    render(<PowerBar />);
    expect(screen.getByTestId('target-p2')).toHaveAttribute('aria-checked', 'false');
    expect(screen.getByTestId('target-p3')).toHaveAttribute('aria-checked', 'false');
    await act(async () => {
      fireEvent.click(btn('FLIP_CURSE'));
    });
    expect(mockClient.activatePower).not.toHaveBeenCalled();
    expect(screen.getByTestId('power-message').textContent).toMatch(/choose a target/i);
    fireEvent.click(screen.getByTestId('target-p3'));
    await act(async () => {
      fireEvent.click(btn('FLIP_CURSE'));
    });
    expect(mockClient.activatePower.mock.calls[0][0].target_player_id).toBe('p3');
    // selection is per activation
    expect(screen.getByTestId('target-p3')).toHaveAttribute('aria-checked', 'false');
  });

  it('activates with Alt+1 but not with a plain digit or Ctrl+1', async () => {
    seed();
    mockClient.activatePower.mockResolvedValue({ ok: false, reason: 'COOLDOWN' });
    render(<PowerBar />);
    fireEvent.keyDown(window, { key: '1', code: 'Digit1' });
    fireEvent.keyDown(window, { key: '1', code: 'Digit1', ctrlKey: true });
    expect(mockClient.activatePower).not.toHaveBeenCalled();
    await act(async () => {
      fireEvent.keyDown(window, { key: '1', code: 'Digit1', altKey: true });
    });
    expect(mockClient.activatePower).toHaveBeenCalledTimes(1);
    expect(mockClient.activatePower.mock.calls[0][0].power).toBe('FLIP_CURSE');
  });

  it('Alt+2 does nothing for a power with zero charges', async () => {
    seed();
    render(<PowerBar />);
    await act(async () => {
      fireEvent.keyDown(window, { key: '2', code: 'Digit2', altKey: true });
    });
    expect(mockClient.activatePower).not.toHaveBeenCalled();
  });
});

describe('TargetSelector', () => {
  const players = {};
  it('excludes self, finished, DNF and disconnected players', () => {
    const members = [mk('p1', 'me'), mk('p2', 'a'), mk('p3', 'b'), mk('p4', 'c')];
    const got = eligibleTargets(
      members,
      {
        p3: { status: 'FINISHED', connected: true },
        p4: { status: 'ACTIVE', connected: false },
      },
      'p1',
    );
    expect(got.map((c) => c.player_id)).toEqual(['p2']);
  });

  it('preselects the only candidate and reports clicks otherwise', () => {
    const onSelect = vi.fn();
    const { rerender } = render(
      <TargetSelector candidates={[{ player_id: 'p2', username: 'a' }]} selected={null} onSelect={onSelect} />,
    );
    expect(screen.getByTestId('target-p2')).toHaveAttribute('aria-checked', 'true');
    rerender(
      <TargetSelector
        candidates={[{ player_id: 'p2', username: 'a' }, { player_id: 'p3', username: 'b' }]}
        selected={null}
        onSelect={onSelect}
      />,
    );
    expect(screen.getByTestId('target-p2')).toHaveAttribute('aria-checked', 'false');
    fireEvent.click(screen.getByTestId('target-p3'));
    expect(onSelect).toHaveBeenCalledWith('p3');
    void players;
  });
});
