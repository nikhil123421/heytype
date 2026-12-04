import { act, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import InkBleed from '../../src/components/kit/InkBleed';
import Stamp from '../../src/components/kit/Stamp';
import { INK_BLEED_MS, INK_BLEED_REDUCED_MS, REDUCED_FADE_MAX_MS } from '../../src/theme/motion';

function mockReduced(reduced: boolean) {
  vi.stubGlobal('matchMedia', (q: string) => ({
    matches: reduced && q.includes('prefers-reduced-motion'),
    media: q,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  }));
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

// Validates: Requirements 46.7, 46.8, 46.14
describe('InkBleed / useInkBleedReveal', () => {
  it('keeps the heading text and accessible name while the reveal runs', () => {
    mockReduced(false);
    render(<InkBleed as="h1">Name your keys</InkBleed>);
    const h = screen.getByRole('heading', { level: 1, name: 'Name your keys' });
    expect(h).toHaveAttribute('data-ink-bleed', 'bleed');
    expect(h.style.filter).toMatch(/^url\(["']?#ink-/);
    expect(h.querySelector('filter feTurbulence')).not.toBeNull();
    expect(h.querySelector('filter feDisplacementMap')).not.toBeNull();
    expect(h.querySelector('filter feColorMatrix')).not.toBeNull();
  });

  it('finishes within 600 ms, drops the filter and does not run again on re-render', async () => {
    mockReduced(false);
    expect(INK_BLEED_MS).toBeLessThanOrEqual(600);
    const { rerender } = render(<InkBleed as="h2">Past pages</InkBleed>);
    const h = screen.getByRole('heading', { level: 2 });
    await waitFor(() => expect(h).toHaveAttribute('data-ink-bleed', 'done'), { timeout: 1500 });
    expect(h.style.filter).toBe('');
    expect(h.querySelector('filter')).toBeNull();
    rerender(<InkBleed as="h2">Past pages again</InkBleed>);
    rerender(<InkBleed as="h2">Past pages again</InkBleed>);
    const h2 = screen.getByRole('heading', { level: 2 });
    expect(h2).toHaveAttribute('data-ink-bleed', 'done');
    expect(h2.style.filter).toBe('');
  });

  it('reduced motion: a fade of at most 200 ms, no SVG filter', async () => {
    mockReduced(true);
    expect(INK_BLEED_REDUCED_MS).toBeLessThanOrEqual(REDUCED_FADE_MAX_MS);
    render(<InkBleed as="h1">Blank page</InkBleed>);
    const h = screen.getByRole('heading', { level: 1 });
    expect(h).toHaveAttribute('data-ink-bleed', 'fade');
    expect(h.style.filter).toBe('');
    const ms = Number(/(\d+)ms/.exec(h.style.animation)?.[1]);
    expect(ms).toBeLessThanOrEqual(REDUCED_FADE_MAX_MS);
    expect(h.querySelector('filter')).toBeNull();
    await waitFor(() => expect(h).toHaveAttribute('data-ink-bleed', 'done'), { timeout: 1000 });
    expect(h.style.animation).toBe('');
  });

  it('cancels the animation frame on unmount', () => {
    mockReduced(false);
    const cancel = vi.spyOn(globalThis, 'cancelAnimationFrame');
    const { unmount } = render(<InkBleed as="p">x</InkBleed>);
    act(() => unmount());
    expect(cancel).toHaveBeenCalled();
  });

  it('the Stamp lettering bleeds in while the stamp keeps its text', () => {
    mockReduced(false);
    render(<Stamp>WINNER</Stamp>);
    expect(screen.getByTestId('stamp')).toHaveTextContent('WINNER');
    expect(screen.getByTestId('stamp').querySelector('[data-ink-bleed]')).not.toBeNull();
  });
});
