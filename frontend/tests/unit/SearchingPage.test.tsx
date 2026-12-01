import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mm = vi.hoisted(() => ({ cancelMatchSearch: vi.fn() }));
vi.mock('../../src/realtime/matchmaking', () => ({ cancelMatchSearch: mm.cancelMatchSearch }));

import { formatElapsed } from '../../src/components/matchmaking/SearchTimer';
import SearchingPage from '../../src/pages/SearchingPage';
import { currentScreen, resetStore, useAppStore } from '../../src/state/store';

const st = () => useAppStore.getState();
const searching = (since: number, serverNow: number, reason: 'opponent_left' | null = null) =>
  st().applySearchStatus({ status: 'SEARCHING', searching_since_ms: since, server_time_ms: serverNow, reason });

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(1_000_000);
  resetStore();
  st().setSession({ player_id: 'me', username: 'alice', coin_balance: 0, inventory: {} }, 't');
  mm.cancelMatchSearch.mockReset();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('SearchingPage', () => {
  it('formats elapsed time as mm:ss', () => {
    expect(formatElapsed(0)).toBe('00:00');
    expect(formatElapsed(65_999)).toBe('01:05');
  });

  it('shows the heading and elapsed time from server timestamps, updating every second', () => {
    searching(10_000, 17_000); // already 7 s on the server
    render(<SearchingPage />);
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('SEARCHING FOR ANOTHER SIGNAL');
    expect(screen.getByTestId('search-elapsed')).toHaveTextContent('00:07');
    act(() => {
      vi.advanceTimersByTime(3000);
    });
    expect(screen.getByTestId('search-elapsed')).toHaveTextContent('00:10');
  });

  it('shows the opponent_left message when re-queued', () => {
    searching(10_000, 12_000, 'opponent_left');
    render(<SearchingPage />);
    expect(screen.getByTestId('opponent-left')).toHaveTextContent(/dropped off the frequency/i);
  });

  it('has no opponent_left message for a normal search', () => {
    searching(10_000, 12_000);
    render(<SearchingPage />);
    expect(screen.queryByTestId('opponent-left')).toBeNull();
  });

  it('CANCEL SEARCH calls cancelMatchSearch and the store returns to the landing screen', async () => {
    searching(10_000, 12_000);
    mm.cancelMatchSearch.mockImplementation(async () => {
      st().applySearchStatus({ status: 'IDLE', searching_since_ms: null, server_time_ms: 1, reason: 'cancelled' });
      return { ok: true, status: 'IDLE' };
    });
    render(<SearchingPage />);
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'CANCEL SEARCH' }));
    });
    expect(mm.cancelMatchSearch).toHaveBeenCalledTimes(1);
    expect(currentScreen(st())).toBe('landing');
  });

  it('shows themed copy when cancel is rejected', async () => {
    searching(10_000, 12_000);
    mm.cancelMatchSearch.mockResolvedValue({ ok: false, error_code: 'rate_limited', message: 'x' });
    render(<SearchingPage />);
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'CANCEL SEARCH' }));
    });
    expect(screen.getByRole('alert')).toHaveTextContent(/too many requests/i);
  });

  it('renders the scan visual static under reduced motion', () => {
    vi.stubGlobal('matchMedia', (q: string) => ({
      matches: true,
      media: q,
      addEventListener: () => {},
      removeEventListener: () => {},
    }));
    searching(10_000, 12_000);
    render(<SearchingPage />);
    expect(screen.getByTestId('frequency-scan')).toHaveAttribute('data-animated', 'false');
    vi.unstubAllGlobals();
  });
});
