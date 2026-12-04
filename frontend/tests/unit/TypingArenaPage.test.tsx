import { bufferDigest } from '../../src/realtime/bufferDigest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import TypingArenaPage from '../../src/pages/TypingArenaPage';
import {
  initialConnection,
  initialMatch,
  initialSession,
  resetStore,
  useAppStore,
  type MatchSliceState,
} from '../../src/state/store';

const mockClient = vi.hoisted(() => ({
  keystroke: vi.fn(),
  resync: vi.fn(),
  leaveRoom: vi.fn(),
  activatePower: vi.fn(),
}));
vi.mock('../../src/realtime/socket', () => ({ getSocketClient: () => mockClient }));

const members = [
  { player_id: 'p1', username: 'me', ready: true, host: true, connected: true },
  { player_id: 'p2', username: 'ghoul', ready: true, host: false, connected: true },
];

function seed(match: Partial<MatchSliceState> = {}, offset = 0, roomState: 'RACING' | 'COUNTDOWN' = 'RACING') {
  useAppStore.setState({
    session: { ...initialSession(), playerId: 'p1', username: 'me' },
    room: { roomCode: 'ABC234', roomState, members, currentMatchId: 'm1', matchmade: false },
    match: {
      ...initialMatch(),
      matchId: 'm1',
      matchState: roomState,
      passageText: 'abc',
      startTime: Date.now(),
      ...match,
    },
    connection: { ...initialConnection(), status: 'connected', clockOffsetMs: offset },
  });
}

const input = () => screen.getByTestId('typing-input');
const states = () =>
  Array.from(document.querySelectorAll('[data-layer="text"] [data-state]')).map((e) =>
    e.getAttribute('data-state'),
  );

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(1_000_000);
  resetStore();
  mockClient.keystroke.mockReset().mockReturnValue(new Promise(() => {}));
  mockClient.resync.mockReset().mockReturnValue(new Promise(() => {}));
  mockClient.leaveRoom.mockReset().mockResolvedValue({ ok: true });
});
afterEach(() => {
  vi.useRealTimers();
});

describe('TypingArenaPage', () => {
  it('sends one keystroke per press with a fresh event id and increasing sequence', () => {
    seed();
    render(<TypingArenaPage />);
    fireEvent.keyDown(input(), { key: 'a' });
    fireEvent.keyDown(input(), { key: 'b' });
    expect(mockClient.keystroke).toHaveBeenCalledTimes(2);
    const [p1, p2] = mockClient.keystroke.mock.calls.map((c) => c[0]);
    expect(p1).toMatchObject({ match_id: 'm1', sequence_number: 1, key: 'a' });
    expect(p2).toMatchObject({ match_id: 'm1', sequence_number: 2, key: 'b' });
    expect(p1.event_id).not.toBe(p2.event_id);
    expect(states()).toEqual(['correct', 'correct', 'pending']); // optimistic prediction
  });

  it("sends Backspace as 'BACKSPACE'", () => {
    seed();
    render(<TypingArenaPage />);
    fireEvent.keyDown(input(), { key: 'Backspace' });
    expect(mockClient.keystroke.mock.calls[0][0]).toMatchObject({ key: 'BACKSPACE', sequence_number: 1 });
  });

  it('discards paste, drop, cut, composition and auto-repeat', () => {
    seed();
    render(<TypingArenaPage />);
    fireEvent.paste(input());
    fireEvent.drop(input());
    fireEvent.cut(input());
    fireEvent.compositionStart(input());
    fireEvent.keyDown(input(), { key: 'a', repeat: true });
    fireEvent.keyDown(input(), { key: 'Backspace', ctrlKey: true });
    expect(mockClient.keystroke).not.toHaveBeenCalled();
  });

  it('disables input during the countdown and shows 3-2-1 from server timestamps and offset', () => {
    const offset = 4000;
    seed({ countdownDeadline: 1_000_000 + offset + 2500, startTime: null }, offset, 'COUNTDOWN');
    render(<TypingArenaPage />);
    expect(input()).toBeDisabled();
    fireEvent.keyDown(input(), { key: 'a' });
    expect(mockClient.keystroke).not.toHaveBeenCalled();
    const digit = () => screen.getByTestId('countdown-digit').textContent;
    expect(digit()).toBe('3');
    act(() => void vi.advanceTimersByTime(1000));
    expect(digit()).toBe('2');
    act(() => void vi.advanceTimersByTime(1000));
    expect(digit()).toBe('1');
  });

  it('shows remaining match time from the server deadline and the clock offset', () => {
    // client now 1_000_000 + offset 3000 = server now 1_003_000; deadline 63 s ahead => 1:03 left
    seed({ startTime: 946_000, deadlineTime: 1_066_000, durationSeconds: 120 }, 3000);
    render(<TypingArenaPage />);
    expect(screen.getByTestId('race-timer').textContent).toBe('1:03');
  });

  it('replaces the displayed buffer when the ack differs from the prediction', async () => {
    seed();
    mockClient.keystroke.mockResolvedValue({
      event_id: 'x',
      sequence_number: 1,
      outcome: 'APPLIED',
      buffer_length: 1,
      tail: [{ c: 'z' }],
      buffer_digest: bufferDigest([{ c: 'z' }]),
      correct_prefix_len: 0,
      armed_character: null,
      last_consumed_sequence: 1,
    });
    render(<TypingArenaPage />);
    fireEvent.keyDown(input(), { key: 'a' });
    expect(states()[0]).toBe('correct');
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(states()).toEqual(['mistake', 'pending', 'pending']);
    expect(useAppStore.getState().match.lastConsumedSequence).toBe(1);
  });

  it('renders opponent lanes with statuses and highlights the local player', () => {
    useAppStore.setState({ session: { ...initialSession(), playerId: 'p1', username: 'me' } });
    seed({
      players: {
        p1: { player_id: 'p1', progress: 50, wpm: 40, accuracy: 98, status: 'ACTIVE', correctChars: 50 },
        p2: { player_id: 'p2', progress: 30, wpm: 20, accuracy: 90, status: 'ACTIVE', connected: false, correctChars: 30 },
        p3: { player_id: 'p3', progress: 10, wpm: 5, accuracy: 80, status: 'DNF', correctChars: 10 },
        p4: { player_id: 'p4', progress: 100, wpm: 60, accuracy: 99, status: 'FINISHED', correctChars: 100 },
      },
    });
    useAppStore.setState((s) => ({
      room: {
        ...s.room,
        members: [
          ...members,
          { player_id: 'p3', username: 'wraith', ready: true, host: false, connected: true },
          { player_id: 'p4', username: 'banshee', ready: true, host: false, connected: true },
        ],
      },
    }));
    render(<TypingArenaPage />);
    const lanes = screen.getAllByTestId('progress-lane');
    expect(lanes).toHaveLength(4);
    expect(lanes[0]).toHaveAttribute('data-local', 'true');
    const statuses = screen.getAllByTestId('lane-status').map((e) => e.textContent);
    expect(statuses).toEqual(['Racing', 'Disconnected (last known 30 ch)', 'DNF', 'Finished']);
    // fill = correct_chars / leader (100)
    expect(screen.getAllByRole('progressbar')[1]).toHaveAttribute('aria-valuenow', '30');
    expect(screen.getAllByTestId('lane-chars').map((e) => e.textContent)).toEqual(['50 ch', '30 ch', '10 ch', '100 ch']);
  });

  it('re-renders local stats every second even without new data', () => {
    seed({
      startTime: 1_000_000 - 1000,
      correctPrefixLen: 10,
      players: { p1: { player_id: 'p1', progress: 10, wpm: 0, accuracy: 100, status: 'ACTIVE' } },
    });
    render(<TypingArenaPage />);
    expect(screen.getByTestId('local-wpm').textContent).toBe('120.0');
    act(() => void vi.advanceTimersByTime(1000));
    expect(screen.getByTestId('local-wpm').textContent).toBe('60.0');
    expect(screen.getByTestId('local-accuracy').textContent).toBe('100.0%');
  });

  it('keeps the power bar slot and a wrapper for effects around the passage', () => {
    seed();
    render(<TypingArenaPage />);
    expect(screen.getByTestId('power-bar-slot')).toBeInTheDocument();
    expect(screen.getByTestId('effect-state-cue')).toBeInTheDocument();
    expect(screen.getByTestId('arena-root')).toContainElement(screen.getByTestId('passage'));
  });

  it('an effect on the local player leaves HUD, lanes and power bar outside the game area', () => {
    seed();
    render(<TypingArenaPage />);
    const root = screen.getByTestId('arena-root');
    act(() =>
      useAppStore.getState().applyEffectStarted({
        power: 'DOUBLE_TAP_CURSE',
        caster_id: 'p2',
        target_id: 'p1',
        start_time: 1_000_000,
        expiry_time: 1_005_000,
      }),
    );
    expect(root).toContainElement(screen.getByTestId('passage'));
    expect(root).toContainElement(screen.getByTestId('typing-input'));
    for (const el of [
      screen.getByTestId('arena-hud'),
      screen.getByTestId('power-bar-slot'),
      screen.getAllByTestId('progress-lane')[0],
      screen.getByTestId('local-wpm'),
      screen.getByTestId('race-timer'),
    ]) {
      expect(root).not.toContainElement(el);
    }
    // the game area sits above the grain overlay
    expect(root).toHaveClass('no-texture');
  });

  it('shows a status label in the HUD for countdown and race', () => {
    seed({ countdownDeadline: 1_003_000, startTime: null }, 0, 'COUNTDOWN');
    const { unmount } = render(<TypingArenaPage />);
    expect(screen.getByTestId('race-status').textContent).toMatch(/keys arming/i);
    expect(screen.getByTestId('race-status')).toHaveAttribute('data-tone', 'warn');
    unmount();
    seed();
    render(<TypingArenaPage />);
    expect(screen.getByTestId('race-status').textContent).toMatch(/keys live/i);
  });

  it('shows a focus hint when the typing input loses focus and hides it when clicked', () => {
    seed();
    render(<TypingArenaPage />);
    expect(input()).toHaveFocus();
    expect(screen.queryByTestId('focus-hint')).toBeNull();
    act(() => input().blur());
    expect(screen.getByTestId('focus-hint')).toBeVisible();
    fireEvent.click(screen.getByTestId('passage'));
    expect(input()).toHaveFocus();
    expect(screen.queryByTestId('focus-hint')).toBeNull();
  });

  it('shows no focus hint while the input is disabled (countdown)', () => {
    seed({ countdownDeadline: 1_003_000, startTime: null }, 0, 'COUNTDOWN');
    render(<TypingArenaPage />);
    expect(screen.queryByTestId('focus-hint')).toBeNull();
  });

  it('shows exit button only in vs-AI matches (countdown and racing), never in vs-player matches', () => {
    seed({ countdownDeadline: 1_003_000, startTime: null }, 0, 'COUNTDOWN');
    const { unmount } = render(<TypingArenaPage />);
    expect(screen.queryByRole('button', { name: /exit match|leave room/i })).toBeNull();
    unmount();

    seed();
    const { unmount: unmount2 } = render(<TypingArenaPage />);
    expect(screen.queryByRole('button', { name: /exit match|leave room/i })).toBeNull();
    unmount2();

    useAppStore.setState({
      session: { ...initialSession(), playerId: 'p1', username: 'me' },
      room: { roomCode: 'AI1234', roomState: 'RACING', members, currentMatchId: 'm1', matchmade: false, mode: 'AI', aiDifficulty: 'EASY' },
      match: { ...initialMatch(), matchId: 'm1', matchState: 'RACING', passageText: 'abc', startTime: Date.now() },
      connection: { ...initialConnection(), status: 'connected', clockOffsetMs: 0 },
    });
    render(<TypingArenaPage />);
    const btn = screen.getByRole('button', { name: 'Exit match' });
    expect(btn).toBeVisible();
    fireEvent.click(btn);
    expect(mockClient.leaveRoom).toHaveBeenCalledTimes(1);
  });

  it('keeps typing focus when a powerup card is clicked', async () => {
    mockClient.activatePower.mockResolvedValue({
      ok: true,
      power: 'EXORCISM',
      start_time: 1_000_000,
      expiry_time: 1_000_000,
      charges: 0,
      cleansed: 0,
    });
    useAppStore.setState({
      session: { ...initialSession(), playerId: 'p1', username: 'me', inventory: { EXORCISM: 1 } },
      room: { roomCode: 'ABC234', roomState: 'RACING', members, currentMatchId: 'm1', matchmade: false },
      match: {
        ...initialMatch(),
        matchId: 'm1',
        matchState: 'RACING',
        passageText: 'abc',
        startTime: 1_000_000,
        loadoutSnapshot: ['EXORCISM'],
      },
      connection: { ...initialConnection(), status: 'connected', clockOffsetMs: 0 },
    });
    render(<TypingArenaPage />);
    const powerBtn = screen.getByTestId('power-EXORCISM');
    act(() => powerBtn.focus());
    expect(powerBtn).toHaveFocus();
    await act(async () => {
      fireEvent.click(powerBtn);
    });
    expect(input()).toHaveFocus();
    expect(screen.queryByTestId('focus-hint')).toBeNull();
  });
});
