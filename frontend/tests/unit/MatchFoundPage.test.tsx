import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import MatchFoundPage, { secondsToStart } from '../../src/pages/MatchFoundPage';
import { resetStore, useAppStore } from '../../src/state/store';

const st = () => useAppStore.getState();

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(500_000);
  resetStore();
  st().setSession({ player_id: 'me', username: 'alice', coin_balance: 0, inventory: {} }, 't');
  st().applyMatchFound({
    room_code: 'ABCDEF',
    opponent_username: 'bob',
    match_found_delay_seconds: 2,
    countdown_starts_at_ms: 9000,
    server_time_ms: 7000,
  });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('MatchFoundPage', () => {
  it('shows TWO SEATS, ONE PAGE, both usernames and the planned start', () => {
    render(<MatchFoundPage />);
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('TWO SEATS, ONE PAGE');
    expect(screen.getByTestId('opponent-username')).toHaveTextContent('bob');
    expect(screen.getByTestId('self-username')).toHaveTextContent('alice');
    expect(screen.getByTestId('start-indicator')).toHaveTextContent('2');
  });

  it('counts down and ends with an opening message', () => {
    render(<MatchFoundPage />);
    act(() => {
      vi.advanceTimersByTime(1100);
    });
    expect(screen.getByTestId('start-indicator')).toHaveTextContent('1');
    act(() => {
      vi.advanceTimersByTime(2000);
    });
    expect(screen.getByTestId('start-indicator')).toHaveTextContent(/striking the first key/i);
  });

  it('secondsToStart uses the clock offset when measured', () => {
    const found = { countdownStartsAtMs: 9000, serverTimeMs: 7000, receivedAtMs: 0 };
    // serverNow = local + offset = 1000 + 6000 = 7000 -> 2 s left
    expect(secondsToStart(found, 6000, 1000)).toBe(2);
    expect(secondsToStart(found, 6000, 4000)).toBe(0);
    // no offset yet: server time of the message plus local time since receipt
    expect(secondsToStart(found, 0, 500)).toBe(2);
  });
});
