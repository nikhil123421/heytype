import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const statsMock = vi.hoisted(() => vi.fn());
const matchesMock = vi.hoisted(() => vi.fn());
vi.mock('../../src/api/stats', () => ({ getStats: statsMock, getMatches: matchesMock }));

import { ApiError } from '../../src/api/client';
import StatisticsPage from '../../src/pages/StatisticsPage';

const stats = {
  matches_played: 12,
  wins: 5,
  win_rate: 41.7,
  best_wpm: 88.2,
  average_wpm: 61.5,
  average_accuracy: 96.3,
  total_coins_earned: 340,
};
const row = (over: Record<string, unknown> = {}) => ({
  match_id: 'm1',
  date: '2024-05-01T12:00:00Z',
  placement: 2,
  wpm: 70.4,
  accuracy: 97.1,
  player_count: 4,
  coins_granted: 35,
  result: 'FINISHED',
  ...over,
});

beforeEach(() => {
  statsMock.mockReset();
  matchesMock.mockReset();
});
afterEach(cleanup);

describe('StatisticsPage', () => {
  it('renders all seven summary values and requests 20 matches', async () => {
    statsMock.mockResolvedValue(stats);
    matchesMock.mockResolvedValue({ matches: [row()] });
    render(<StatisticsPage />);
    const dl = await screen.findByLabelText('Lifetime statistics');
    for (const t of ['12', '5', '41.7%', '88.2', '61.5', '96.3%', '340']) {
      expect(within(dl).getByText(t)).toBeInTheDocument();
    }
    expect(matchesMock).toHaveBeenCalledWith(20);
    expect(within(dl).getByText('Best net WPM')).toBeInTheDocument();
    expect(within(dl).getByText('Average net WPM')).toBeInTheDocument();
  });

  it('renders history columns, null WPM as dash and DNF result', async () => {
    statsMock.mockResolvedValue(stats);
    matchesMock.mockResolvedValue({
      matches: [row(), row({ match_id: 'm2', wpm: null, accuracy: null, result: 'DNF', placement: 3 })],
    });
    render(<StatisticsPage />);
    const table = await screen.findByRole('table', { name: 'Match history' });
    const rows = within(table).getAllByRole('row');
    expect(rows).toHaveLength(3);
    const first = within(rows[1]).getAllByRole('cell').map((c) => c.textContent);
    expect(first.slice(1)).toEqual(['2', '70.4', '97.1%', '4', '35', 'FINISHED']);
    const second = within(rows[2]).getAllByRole('cell').map((c) => c.textContent);
    expect(second.slice(1)).toEqual(['3', '—', '—', '4', '35', 'DNF']);
  });

  it('shows the themed empty state when there are no matches', async () => {
    statsMock.mockResolvedValue({ ...stats, matches_played: 0 });
    matchesMock.mockResolvedValue({ matches: [] });
    render(<StatisticsPage />);
    expect(await screen.findByText(/blank page/i)).toBeInTheDocument();
    expect(screen.queryByRole('table')).toBeNull();
  });

  it('shows an error when loading fails', async () => {
    statsMock.mockRejectedValue(new ApiError(500, 'http_error', 'Request failed.'));
    matchesMock.mockResolvedValue({ matches: [] });
    render(<StatisticsPage />);
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('Request failed.'));
  });

  it('renders a WPM sparkline from real matches when there are at least 2 points', async () => {
    statsMock.mockResolvedValue(stats);
    matchesMock.mockResolvedValue({
      matches: [row(), row({ match_id: 'm2', date: '2024-05-02T12:00:00Z', wpm: 80 })],
    });
    render(<StatisticsPage />);
    await screen.findByRole('img', { name: 'WPM trend' });
    expect(screen.getByTestId('wpm-trend-desc').textContent).toMatch(/last 2 finished races/);
    expect(screen.getAllByTestId('red-thread')).toHaveLength(1);
    expect(document.querySelectorAll('[data-testid="red-thread"] circle')).toHaveLength(2);
  });

  it('builds the trend from FINISHED rows only, never DNF rows (Req 43.18)', async () => {
    statsMock.mockResolvedValue(stats);
    matchesMock.mockResolvedValue({
      matches: [
        row({ match_id: 'a', date: '2024-05-01T12:00:00Z', wpm: 50 }),
        row({ match_id: 'b', date: '2024-05-02T12:00:00Z', wpm: 99, result: 'DNF' }),
        row({ match_id: 'c', date: '2024-05-03T12:00:00Z', wpm: 70 }),
      ],
    });
    render(<StatisticsPage />);
    await screen.findByRole('img', { name: 'WPM trend' });
    expect(document.querySelectorAll('[data-testid="red-thread"] circle')).toHaveLength(2);
    expect(screen.getByTestId('wpm-trend-desc').textContent).toMatch(/from 50\.0 to 70\.0, low 50\.0, high 70\.0/);
  });
  it('hides the trend with fewer than 2 WPM points', async () => {
    statsMock.mockResolvedValue(stats);
    matchesMock.mockResolvedValue({ matches: [row(), row({ match_id: 'm2', wpm: null })] });
    render(<StatisticsPage />);
    await screen.findByRole('table', { name: 'Match history' });
    expect(screen.queryByRole('img', { name: 'WPM trend' })).toBeNull();
  });

  it('uses table semantics with column headers and per-cell labels for stacked layout', async () => {
    statsMock.mockResolvedValue(stats);
    matchesMock.mockResolvedValue({ matches: [row()] });
    render(<StatisticsPage />);
    const table = await screen.findByRole('table', { name: 'Match history' });
    expect(within(table).getAllByRole('columnheader')).toHaveLength(7);
    const labels = within(table).getAllByRole('cell').map((c) => c.getAttribute('data-label'));
    expect(labels).toEqual(['Date', 'Placement', 'Net WPM', 'Accuracy', 'Players', 'Coins', 'Result']);
  });

  it('has an ARCHIVE heading and no own back link', async () => {
    statsMock.mockResolvedValue(stats);
    matchesMock.mockResolvedValue({ matches: [] });
    render(<StatisticsPage />);
    expect(await screen.findByRole('heading', { level: 1, name: 'ARCHIVE' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /back/i })).toBeNull();
  });
});
