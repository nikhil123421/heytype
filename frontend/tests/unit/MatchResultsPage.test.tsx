import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const rematchMock = vi.hoisted(() => vi.fn());
const getMatchesMock = vi.hoisted(() => vi.fn());
const reducedMock = vi.hoisted(() => vi.fn(() => false));
const leaveMock = vi.hoisted(() => vi.fn());
const findMatchMock = vi.hoisted(() => vi.fn());
vi.mock('../../src/realtime/socket', () => ({
  getSocketClient: () => ({ requestRematch: rematchMock, leaveRoom: leaveMock }),
}));
vi.mock('../../src/realtime/matchmaking', () => ({ findMatch: findMatchMock }));
vi.mock('../../src/api/stats', () => ({ getMatches: getMatchesMock }));
vi.mock('../../src/hooks/useReducedMotion', () => ({ useReducedMotion: reducedMock }));

import MatchResultsPage from '../../src/pages/MatchResultsPage';
import { resetStore, useAppStore } from '../../src/state/store';
import type { MatchResultsView } from '../../src/types/domain';

const PASSAGE = 'a'.repeat(150);

function seed(results: MatchResultsView) {
  useAppStore.setState({
    session: { ...useAppStore.getState().session, playerId: 'p1', username: 'alice' },
    room: {
      roomCode: 'ABCDEF',
      roomState: 'FINISHED',
      currentMatchId: 'm1',
      matchmade: false,
      members: [
        { player_id: 'p1', username: 'alice', ready: false, host: true, connected: true },
        { player_id: 'p2', username: 'bob', ready: false, host: false, connected: true },
      ],
    },
    match: { ...useAppStore.getState().match, matchId: 'm1', passageText: PASSAGE, results },
  });
}

const base: MatchResultsView = {
  match_id: 'm1',
  winner_id: 'p1',
  match_duration_seconds: 120,
  players: [
    { player_id: 'p2', rank: 2, result: 'DNF', wpm: 20, score: 20, correct_chars: 200, accuracy: 80, progress: 40, coins_granted: 10 },
    { player_id: 'p1', rank: 1, result: 'FINISHED', wpm: 60, score: 60, correct_chars: 600, accuracy: 97.5, progress: 100, coins_granted: 50 },
  ],
};

beforeEach(() => {
  rematchMock.mockReset();
  leaveMock.mockReset();
  findMatchMock.mockReset();
  getMatchesMock.mockReset();
  reducedMock.mockReturnValue(false);
  resetStore();
});
afterEach(cleanup);

describe('MatchResultsPage', () => {
  it('renders every column and DNF for unfinished players', () => {
    seed(base);
    render(<MatchResultsPage />);
    for (const h of ['Rank', 'Player', 'WPM', 'Accuracy', 'Chars', 'Coins']) {
      expect(screen.getByRole('columnheader', { name: h })).toBeInTheDocument();
    }
    const r1 = within(screen.getByTestId('result-row-p1'));
    expect(r1.getByText('1')).toBeInTheDocument();
    expect(r1.getByText(/alice/)).toBeInTheDocument();
    expect(r1.getByText('60.0')).toBeInTheDocument();
    expect(r1.getByText('97.5%')).toBeInTheDocument();
    expect(r1.getByText('600')).toBeInTheDocument();
    expect(r1.queryByTestId('dnf-marker')).toBeNull();
    expect(r1.getByText('50')).toBeInTheDocument();
    const r2 = within(screen.getByTestId('result-row-p2'));
    expect(r2.getByTestId('dnf-marker')).toHaveTextContent('DNF');
    expect(r2.getByText('200')).toBeInTheDocument();
    expect(r2.getByText('10')).toBeInTheDocument();
  });

  it('has no finish time column', () => {
    seed(base);
    render(<MatchResultsPage />);
    expect(screen.queryByRole('columnheader', { name: 'Time' })).toBeNull();
    expect(screen.queryByText(/42\.3/)).toBeNull();
  });

  it('highlights the winner', () => {
    seed(base);
    render(<MatchResultsPage />);
    expect(screen.getByTestId('result-row-p1')).toHaveAttribute('data-winner', 'true');
    expect(screen.getByTestId('result-row-p2')).toHaveAttribute('data-winner', 'false');
    expect(screen.getByTestId('winner-announcement')).toHaveTextContent('alice');
  });

  it('shows a no-winner message with no highlight when winner is null', () => {
    seed({ ...base, winner_id: null });
    render(<MatchResultsPage />);
    expect(screen.getByTestId('no-winner')).toBeInTheDocument();
    expect(screen.queryByTestId('winner-announcement')).toBeNull();
    for (const id of ['p1', 'p2']) {
      expect(screen.getByTestId(`result-row-${id}`)).toHaveAttribute('data-winner', 'false');
    }
  });

  it('shows pending coins when null and fills them from a refresh', async () => {
    seed({
      ...base,
      players: base.players.map((p) => ({ ...p, coins_granted: null })),
    });
    getMatchesMock.mockResolvedValue({
      matches: [{ match_id: 'm1', coins_granted: 35, date: '', placement: 1, wpm: 60, accuracy: 97.5, player_count: 2, result: 'FINISHED' }],
    });
    render(<MatchResultsPage />);
    expect(screen.getAllByText('counting coins…')).toHaveLength(2);
    fireEvent.click(screen.getByRole('button', { name: /refresh coins/i }));
    await waitFor(() =>
      expect(within(screen.getByTestId('result-row-p1')).getByText('35')).toBeInTheDocument(),
    );
    expect(getMatchesMock).toHaveBeenCalledWith(20);
  });

  it('shows an accessible CAPPED marker only for capped rows and the own coins panel', () => {
    seed({
      ...base,
      players: base.players.map((p) => ({ ...p, coins_capped: p.player_id === 'p1' })),
    });
    render(<MatchResultsPage />);
    expect(within(screen.getByTestId('result-row-p1')).getByTestId('capped-marker')).toHaveAttribute(
      'aria-label',
      'hourly reward cap reached',
    );
    expect(within(screen.getByTestId('result-row-p2')).queryByTestId('capped-marker')).toBeNull();
    expect(within(screen.getByLabelText('Your reward')).getByTestId('capped-marker')).toBeInTheDocument();
  });
  it('fills coins when the store later provides them', () => {
    seed({ ...base, players: base.players.map((p) => ({ ...p, coins_granted: null })) });
    render(<MatchResultsPage />);
    expect(screen.getAllByText('counting coins…')).toHaveLength(2);
    act(() => useAppStore.getState().applyMatchResults(base));
    expect(screen.queryByText('counting coins…')).toBeNull();
    expect(within(screen.getByTestId('result-row-p1')).getByText('50')).toBeInTheDocument();
  });

  it('rematch calls requestRematch', async () => {
    seed(base);
    rematchMock.mockResolvedValue({ ok: true });
    render(<MatchResultsPage />);
    expect(screen.getByText(/30 seconds/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Rematch' }));
    await waitFor(() => expect(rematchMock).toHaveBeenCalledTimes(1));
    await screen.findByText('Rematch requested');
  });

  it('shows the match duration and the local player coins', () => {
    seed(base);
    render(<MatchResultsPage />);
    expect(screen.getByTestId('match-duration')).toHaveTextContent('120 s');
    expect(screen.getByTestId('result-row-p1')).toHaveAttribute('data-own', 'true');
    expect(screen.getByTestId('own-coins')).toHaveTextContent('50');
  });

  it('return to station leaves the room', async () => {
    seed(base);
    leaveMock.mockResolvedValue({ ok: true });
    render(<MatchResultsPage />);
    expect(screen.queryByRole('button', { name: 'Find new match' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Back to start' }));
    await waitFor(() => expect(leaveMock).toHaveBeenCalledTimes(1));
    expect(findMatchMock).not.toHaveBeenCalled();
  });

  it('shows an error when leaving fails', async () => {
    seed(base);
    leaveMock.mockResolvedValue({ ok: false, error_code: 'x', message: 'Stuck.' });
    render(<MatchResultsPage />);
    fireEvent.click(screen.getByRole('button', { name: 'Back to start' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Stuck.');
  });

  it('find new match (matchmade room) leaves the room, then searches', async () => {
    const order: string[] = [];
    leaveMock.mockImplementation(async () => {
      order.push('leave');
      return { ok: true };
    });
    findMatchMock.mockImplementation(async () => {
      order.push('find');
      return { ok: true };
    });
    seed(base);
    act(() => useAppStore.setState((s) => ({ room: { ...s.room, matchmade: true } })));
    render(<MatchResultsPage />);
    fireEvent.click(screen.getByRole('button', { name: 'Find new match' }));
    await waitFor(() => expect(findMatchMock).toHaveBeenCalledTimes(1));
    expect(order).toEqual(['leave', 'find']);
  });

  it('AI match: hides Find new match even in a matchmade room and labels the mode', () => {
    seed({ ...base, mode: 'AI', ai_difficulty: 'HARD' });
    act(() => useAppStore.setState((s) => ({ room: { ...s.room, matchmade: true } })));
    render(<MatchResultsPage />);
    expect(screen.queryByRole('button', { name: 'Find new match' })).toBeNull();
    expect(screen.getByTestId('match-mode')).toHaveTextContent(/hard/i);
  });

  it('renders the winner card with a WINNER stamp, static under reduced motion', () => {
    reducedMock.mockReturnValue(true);
    seed(base);
    render(<MatchResultsPage />);
    const card = screen.getByTestId('winner-announcement');
    expect(card).toHaveAttribute('data-motion', 'static');
    expect(within(card).getByTestId('illustration-card')).toBeInTheDocument();
    expect(within(card).getByTestId('stamp')).toHaveTextContent('WINNER');
    expect(screen.getByTestId('own-verdict')).toHaveTextContent(/ribbon ran out/);
  });

  it('shows no WINNER stamp when there is no winner', () => {
    seed({ ...base, winner_id: null });
    render(<MatchResultsPage />);
    expect(screen.queryByTestId('stamp')).toBeNull();
    expect(screen.getByTestId('no-winner')).toHaveTextContent(/no one finished/i);
  });
});
