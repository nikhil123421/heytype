import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import ReconnectingBanner from '../../src/components/common/ReconnectingBanner';
import { resetStore, useAppStore } from '../../src/state/store';

function mockReducedMotion(matches: boolean) {
  vi.stubGlobal('matchMedia', (q: string) => ({
    matches,
    media: q,
    addEventListener: () => {},
    removeEventListener: () => {},
  }));
}

beforeEach(() => {
  vi.useFakeTimers();
  resetStore();
  mockReducedMotion(false);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('ReconnectingBanner', () => {
  it('appears within 2 s of the drop and hides on reconnect', () => {
    render(<ReconnectingBanner />);
    expect(screen.queryByTestId('reconnecting-banner')).toBeNull();

    act(() => useAppStore.getState().setConnectionStatus('reconnecting'));
    act(() => {
      vi.advanceTimersByTime(2000);
    });
    expect(screen.getByTestId('reconnecting-banner')).toHaveTextContent(/ribbon snapped/i);
    expect(screen.getByRole('status')).toHaveAttribute('aria-live', 'polite');

    act(() => useAppStore.getState().setConnectionStatus('connected'));
    expect(screen.queryByTestId('reconnecting-banner')).toBeNull();
  });

  it('pulses slowly normally and is static under reduced motion', () => {
    act(() => useAppStore.getState().setConnectionStatus('reconnecting'));
    const { unmount } = render(<ReconnectingBanner />);
    expect(screen.getByTestId('reconnecting-banner')).toHaveAttribute('data-motion', 'hex-pulse');
    unmount();

    mockReducedMotion(true);
    render(<ReconnectingBanner />);
    const banner = screen.getByTestId('reconnecting-banner');
    expect(banner).toHaveAttribute('data-motion', 'none');
    expect(banner.style.animation).toBe('');
  });
});
