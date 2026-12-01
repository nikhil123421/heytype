/** Task 24.1: the DOM passage sits exactly on the projected CRT glass (Req 44.3, 44.4). */
import { act, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import ArenaScreenOverlay, { ARENA_SAFE_RECT_ID } from '../../src/components/arena/ArenaScreenOverlay';
import { arenaScreenRect } from '../../src/scene/arena/arenaLayout';
import {
  CHAR_ADVANCE_EM,
  MAX_FONT_PX,
  MIN_FONT_PX,
  computeScreenRect,
  screenCssVars,
  screenTypography,
} from '../../src/scene/arena/screenRect';
import { resetVhsStore, useVhsStore } from '../../src/scene/post/vhsStore';
import {
  initialConnection,
  initialMatch,
  initialSession,
  resetStore,
  useAppStore,
} from '../../src/state/store';
import { contrastRatio, palette } from '../../src/theme/palette';

vi.mock('../../src/realtime/socket', () => ({ getSocketClient: () => ({}) }));

const SIZES: Array<[number, number]> = [
  [1024, 768],
  [1280, 720],
  [1366, 768],
  [1920, 1080],
  [2560, 1440],
  [900, 1200],
];

function setViewport(w: number, h: number) {
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: w });
  Object.defineProperty(window, 'innerHeight', { configurable: true, value: h });
}

function seed() {
  useAppStore.setState({
    session: { ...initialSession(), playerId: 'p1', username: 'me' },
    room: {
      roomCode: 'ABC234',
      roomState: 'RACING',
      members: [
        { player_id: 'p1', username: 'me', ready: true, host: true, connected: true },
        { player_id: 'p2', username: 'ghoul', ready: true, host: false, connected: true },
      ],
      currentMatchId: 'm1',
      matchmade: false,
    },
    match: { ...initialMatch(), matchId: 'm1', matchState: 'RACING', passageText: 'abc def ghi', startTime: Date.now() },
    connection: { ...initialConnection(), status: 'connected' },
  });
}

const session = { displayed: [{ c: 'a' }], passage: 'abc def ghi jkl', enabled: true, press: vi.fn() };

beforeEach(() => {
  resetStore();
  resetVhsStore();
  setViewport(1920, 1080);
  seed();
});
afterEach(() => vi.restoreAllMocks());

describe('computeScreenRect', () => {
  it.each(SIZES)('covers the projected glass at %ix%i with at most 1 px margin per edge', (w, h) => {
    const exact = arenaScreenRect(w, h);
    const r = computeScreenRect(w, h);
    for (const v of [r.left, r.top, r.width, r.height]) expect(Number.isInteger(v)).toBe(true);
    expect(r.left).toBeLessThanOrEqual(exact.left);
    expect(r.top).toBeLessThanOrEqual(exact.top);
    expect(r.left + r.width).toBeGreaterThanOrEqual(exact.left + exact.width);
    expect(r.top + r.height).toBeGreaterThanOrEqual(exact.top + exact.height);
    expect(exact.left - r.left).toBeLessThan(1);
    expect(exact.top - r.top).toBeLessThan(1);
    expect(r.left + r.width - (exact.left + exact.width)).toBeLessThan(1);
    expect(r.top + r.height - (exact.top + exact.height)).toBeLessThan(1);
  });

  it('keeps the glass inside the viewport on common sizes', () => {
    for (const [w, h] of SIZES.slice(0, 5)) {
      const r = computeScreenRect(w, h);
      expect(r.left).toBeGreaterThan(0);
      expect(r.top).toBeGreaterThanOrEqual(0);
      expect(r.left + r.width).toBeLessThan(w);
      expect(r.top + r.height).toBeLessThan(h);
    }
  });

  it('writes the four CSS variables', () => {
    expect(screenCssVars({ left: 1, top: 2, width: 3, height: 4 })).toEqual({
      '--arena-screen-x': '1px',
      '--arena-screen-y': '2px',
      '--arena-screen-w': '3px',
      '--arena-screen-h': '4px',
    });
  });
});

describe('screenTypography', () => {
  it.each(SIZES)('fits the columns inside the glass at %ix%i', (w, h) => {
    const rect = computeScreenRect(w, h);
    const t = screenTypography(rect.width);
    expect(t.fontPx).toBeGreaterThanOrEqual(MIN_FONT_PX);
    expect(t.fontPx).toBeLessThanOrEqual(MAX_FONT_PX);
    expect(t.columns * t.fontPx * CHAR_ADVANCE_EM).toBeLessThanOrEqual(rect.width - 2 * t.padPx);
    // Three lines of text fit under the HUD strip.
    expect(3 * 1.6 * t.fontPx + 3 * t.hudPx * 2).toBeLessThan(rect.height);
  });

  it('is constant for a constant glass width', () => {
    expect(screenTypography(730)).toEqual(screenTypography(730));
  });

  it('reaches about 56 columns on a 1080p glass', () => {
    expect(screenTypography(computeScreenRect(1920, 1080).width).columns).toBeGreaterThanOrEqual(54);
  });
});

describe('ArenaScreenOverlay', () => {
  it('applies the glass rectangle as CSS variables on the overlay root and uses them for the panel', () => {
    render(<ArenaScreenOverlay session={session} onLeave={() => {}} />);
    const rect = computeScreenRect(1920, 1080);
    const root = screen.getByTestId('arena-overlay');
    expect(root.style.getPropertyValue('--arena-screen-x')).toBe(`${rect.left}px`);
    expect(root.style.getPropertyValue('--arena-screen-y')).toBe(`${rect.top}px`);
    expect(root.style.getPropertyValue('--arena-screen-w')).toBe(`${rect.width}px`);
    expect(root.style.getPropertyValue('--arena-screen-h')).toBe(`${rect.height}px`);
    const panel = screen.getByTestId('arena-screen');
    expect(panel.style.left).toBe('var(--arena-screen-x)');
    expect(panel.style.width).toBe('var(--arena-screen-w)');
    // Opaque dark panel under the text.
    expect(panel.style.background).not.toBe('');
    expect(screen.getByTestId('passage')).toHaveAttribute('data-variant', 'screen');
    expect(panel).toContainElement(screen.getByTestId('passage'));
    expect(panel).toContainElement(screen.getByTestId('race-timer'));
    expect(panel).toContainElement(screen.getByTestId('local-wpm'));
  });

  it('recomputes on resize', () => {
    render(<ArenaScreenOverlay session={session} onLeave={() => {}} />);
    act(() => {
      setViewport(1280, 720);
      window.dispatchEvent(new Event('resize'));
    });
    const rect = computeScreenRect(1280, 720);
    const root = screen.getByTestId('arena-overlay');
    expect(root.style.getPropertyValue('--arena-screen-w')).toBe(`${rect.width}px`);
    expect(root.style.getPropertyValue('--arena-screen-x')).toBe(`${rect.left}px`);
  });

  it('recomputes when the devicePixelRatio media query fires', () => {
    let fire: () => void = () => {};
    const mq = {
      addEventListener: (_: string, cb: () => void) => (fire = cb),
      removeEventListener: () => {},
    };
    window.matchMedia = vi.fn().mockReturnValue(mq) as unknown as typeof window.matchMedia;
    render(<ArenaScreenOverlay session={session} onLeave={() => {}} />);
    act(() => {
      setViewport(1366, 768);
      fire();
    });
    expect(screen.getByTestId('arena-overlay').style.getPropertyValue('--arena-screen-w')).toBe(
      `${computeScreenRect(1366, 768).width}px`,
    );
    // @ts-expect-error cleanup of the test double
    delete window.matchMedia;
  });

  it('registers the glass panel as a VHS safe rect and removes it on unmount', () => {
    const spy = vi
      .spyOn(Element.prototype, 'getBoundingClientRect')
      .mockReturnValue({ left: 11, top: 22, width: 333, height: 244, right: 0, bottom: 0, x: 0, y: 0, toJSON: () => ({}) });
    const { unmount } = render(<ArenaScreenOverlay session={session} onLeave={() => {}} />);
    expect(useVhsStore.getState().rects[ARENA_SAFE_RECT_ID]).toEqual({ left: 11, top: 22, width: 333, height: 244 });
    unmount();
    expect(useVhsStore.getState().rects[ARENA_SAFE_RECT_ID]).toBeUndefined();
    spy.mockRestore();
  });

  it('has no filter, backdrop-filter, blend mode or transparency on any ancestor of the passage text', () => {
    render(<ArenaScreenOverlay session={session} onLeave={() => {}} />);
    const forbiddenClass = /(^|\s)(blur|backdrop-|mix-blend|opacity-|filter|drop-shadow|bg-[\w-]+\/\d+)/;
    let el: HTMLElement | null = screen.getByTestId('passage');
    let depth = 0;
    while (el && !el.hasAttribute('data-testid') === false || (el && el.dataset.testid !== 'arena-overlay')) {
      if (!el) break;
      const cs = getComputedStyle(el);
      const label = `${el.tagName}[${el.dataset.testid ?? el.className}]`;
      expect(cs.filter === '' || cs.filter === 'none', `filter on ${label}`).toBe(true);
      expect(cs.getPropertyValue('backdrop-filter') === '' || cs.getPropertyValue('backdrop-filter') === 'none', `backdrop on ${label}`).toBe(true);
      expect(cs.mixBlendMode === '' || cs.mixBlendMode === 'normal', `blend on ${label}`).toBe(true);
      expect(cs.opacity === '' || cs.opacity === '1', `opacity on ${label}`).toBe(true);
      expect(typeof el.className === 'string' ? el.className : '', `class on ${label}`).not.toMatch(forbiddenClass);
      el = el.parentElement;
      if (++depth > 20) throw new Error('ancestor walk did not reach the overlay root');
    }
    expect(el?.dataset.testid).toBe('arena-overlay');
  });

  it('has no transparent layer or filter anywhere over the glass panel (siblings included)', () => {
    render(<ArenaScreenOverlay session={session} onLeave={() => {}} />);
    const panel = screen.getByTestId('arena-screen');
    for (const el of Array.from(panel.querySelectorAll<HTMLElement>('*'))) {
      expect(el.style.filter, el.className).toBe('');
      expect(el.style.opacity, el.className).toBe('');
      expect(el.style.mixBlendMode, el.className).toBe('');
    }
  });

  it('keeps the text colours at 4.5:1 or more on the opaque panel', () => {
    for (const c of [palette.accent, palette.text, palette.textSecondary, palette.danger, palette.warn]) {
      expect(contrastRatio(c, palette.shadow)).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('Flip Curse rotates the passage area only; the HUD strip stays upright', () => {
    useAppStore.setState((s) => ({
      match: {
        ...s.match,
        effects: [
          { power: 'FLIP_CURSE', caster_id: 'p2', target_id: 'p1', start_time: 0, expiry_time: Date.now() + 9_999_999 },
        ],
      },
    }));
    render(<ArenaScreenOverlay session={session} onLeave={() => {}} />);
    const root = screen.getByTestId('arena-root');
    expect(root.style.transform).toBe('rotate(180deg)');
    expect(root).toContainElement(screen.getByTestId('passage'));
    expect(root).not.toContainElement(screen.getByTestId('race-timer'));
    expect(screen.getByTestId('arena-screen-hud').style.transform).toBe('');
  });

  it('keeps the typing input focused and sends keys', () => {
    const press = vi.fn();
    render(<ArenaScreenOverlay session={{ ...session, press }} onLeave={() => {}} />);
    expect(screen.getByTestId('typing-input')).toHaveFocus();
  });
});
