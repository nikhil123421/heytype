import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import ConnectionNotice from '../../src/components/common/ConnectionNotice';
import { getErrorCopy } from '../../src/components/common/errorCopy';
import { resetStore, useAppStore } from '../../src/state/store';

beforeEach(() => {
  resetStore();
  useAppStore.setState((s) => ({ session: { ...s.session, coinBalance: 77 } }));
});
afterEach(cleanup);

describe('ConnectionNotice', () => {
  it('renders nothing without a notice', () => {
    render(<ConnectionNotice />);
    expect(screen.queryByTestId('connection-notice')).toBeNull();
  });

  it('shows the room-lost notice with kept Coins and dismisses it', () => {
    act(() => useAppStore.getState().setLastError({ code: 'room_lost', message: 'gone' }));
    render(<ConnectionNotice />);
    const n = screen.getByTestId('connection-notice');
    expect(n).toHaveTextContent(getErrorCopy('room_lost').title);
    expect(n).toHaveTextContent(/coins and inventory are kept/i);
    expect(n).toHaveTextContent('77');
    fireEvent.click(screen.getByRole('button', { name: /dismiss/i }));
    expect(screen.queryByTestId('connection-notice')).toBeNull();
    expect(useAppStore.getState().connection.lastError).toBeNull();
  });

  it('shows the search-lost notice and dismisses it through the store', () => {
    useAppStore.setState((s) => ({ matchmaking: { ...s.matchmaking, notice: 'search_lost' } }));
    render(<ConnectionNotice />);
    const n = screen.getByTestId('connection-notice');
    expect(n).toHaveAttribute('data-notice', 'search_lost');
    expect(n).toHaveTextContent(/find match/i);
    expect(n).toHaveTextContent(/coins and inventory are kept/i);
    fireEvent.click(screen.getByRole('button', { name: /dismiss/i }));
    expect(screen.queryByTestId('connection-notice')).toBeNull();
    expect(useAppStore.getState().matchmaking.notice).toBeNull();
  });
});
