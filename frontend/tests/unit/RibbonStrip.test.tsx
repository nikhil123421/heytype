import { cleanup, render, screen } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import RibbonStrip, {
  RIBBON_GAP_CLASS,
  RIBBON_GAP_PX,
  RIBBON_HEIGHT_PX,
} from '../../src/components/kit/RibbonStrip';
import TypingArenaPage from '../../src/pages/TypingArenaPage';
import { initialConnection, initialMatch, initialSession, resetStore, useAppStore } from '../../src/state/store';

// Req 46.6, 46.15. jsdom has no layout, so the 8 px gap is asserted through the layout structure:
// the strips are in-flow flex siblings of the passage with a Tailwind gap of 16 px, and nothing
// in the strip can leave its own box. Playwright's checkPassageOverlay measures it in a browser.

vi.mock('../../src/realtime/socket', () => ({
  getSocketClient: () => ({ keystroke: vi.fn(), resync: vi.fn(), leaveRoom: vi.fn() }),
}));

/** Tailwind spacing class -> px (1 unit = 4 px). */
const gapPx = (cls: string): number => {
  const m = /(?:^|\s)gap-(\d+(?:\.\d+)?)(?:\s|$)/.exec(cls);
  return m ? Number(m[1]) * 4 : 0;
};

beforeEach(() => resetStore());
afterEach(cleanup);

function seedRacing() {
  useAppStore.setState({
    session: { ...initialSession(), playerId: 'p1', username: 'me' },
    room: {
      roomCode: 'ABC234',
      roomState: 'RACING',
      members: [{ player_id: 'p1', username: 'me', ready: true, host: true, connected: true }],
      currentMatchId: 'm1',
      matchmade: false,
    },
    match: { ...initialMatch(), matchId: 'm1', matchState: 'RACING', passageText: 'abc', startTime: Date.now() },
    connection: { ...initialConnection(), status: 'connected' },
  });
}

describe('RibbonStrip', () => {
  it('is a static, decorative, in-flow SVG', () => {
    render(<RibbonStrip />);
    const svg = screen.getByTestId('ribbon-strip');
    expect(svg.tagName.toLowerCase()).toBe('svg');
    expect(svg).toHaveAttribute('aria-hidden', 'true');
    expect(svg).toHaveAttribute('focusable', 'false');
    const cls = svg.getAttribute('class') ?? '';
    expect(cls).toContain('pointer-events-none');
    expect(cls).toContain('block');
    expect(cls).toContain('h-6');
    expect(RIBBON_HEIGHT_PX).toBe(24);
    // Nothing that could move it onto the text box.
    expect(cls).not.toMatch(/\b(absolute|fixed|sticky|relative)\b|(^|\s)-m[trblxy]?-|translate|rotate|scale/);
    expect(svg.getAttribute('style')).toBeNull();
    // No animation of any kind (static, Req 46.6).
    expect(svg.querySelector('animate, animateTransform, animateMotion, set')).toBeNull();
    expect(svg.outerHTML).not.toMatch(/animation|transition/i);
  });

  it('draws a red and black two-tone ribbon with an ink texture, with no external image', () => {
    render(<RibbonStrip />);
    const svg = screen.getByTestId('ribbon-strip');
    const html = svg.outerHTML.toLowerCase();
    expect(html).toContain('#b3121f');
    expect(html).toContain('#0b0909');
    expect(svg.querySelector('feTurbulence')).not.toBeNull();
    expect(svg.querySelector('image')).toBeNull();
    expect(html).not.toMatch(/https?:|href=/);
  });

  it('gives each strip its own filter ids so two strips can share a page', () => {
    render(
      <>
        <RibbonStrip side="above" />
        <RibbonStrip side="below" />
      </>,
    );
    const ids = Array.from(document.querySelectorAll('[data-testid="ribbon-strip"] [id]')).map((e) => e.id);
    expect(ids.length).toBe(6);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('the gap constant is at least 8 px and matches the Tailwind gap class', () => {
    expect(RIBBON_GAP_PX).toBeGreaterThanOrEqual(8);
    expect(gapPx(RIBBON_GAP_CLASS)).toBe(RIBBON_GAP_PX);
  });
});

describe('Arena passage frame (Req 46.6, 46.15)', () => {
  it('puts a strip above and below the passage as in-flow flex siblings, at least 8 px apart', () => {
    seedRacing();
    render(<TypingArenaPage />);
    const frame = screen.getByTestId('passage-frame');
    const passage = screen.getByTestId('passage');

    // Flex column container whose gap is at least 8 px.
    const fcls = frame.getAttribute('class') ?? '';
    expect(fcls).toMatch(/\bflex\b/);
    expect(fcls).toMatch(/\bflex-col\b/);
    expect(gapPx(fcls)).toBeGreaterThanOrEqual(8);

    // Exactly: strip, passage wrapper, strip, in that order, and the strips are direct children.
    const kids = Array.from(frame.children);
    expect(kids).toHaveLength(3);
    expect(kids[0]).toHaveAttribute('data-testid', 'ribbon-strip');
    expect(kids[0]).toHaveAttribute('data-side', 'above');
    expect(kids[2]).toHaveAttribute('data-testid', 'ribbon-strip');
    expect(kids[2]).toHaveAttribute('data-side', 'below');
    expect(kids[1].contains(passage)).toBe(true);

    // The strips never contain the passage and the passage never contains a strip.
    for (const strip of screen.getAllByTestId('ribbon-strip')) {
      expect(strip.contains(passage)).toBe(false);
      expect(passage.contains(strip)).toBe(false);
    }
  });

  it('adds no margin that could close the gap on the strips or their wrappers', () => {
    seedRacing();
    render(<TypingArenaPage />);
    const frame = screen.getByTestId('passage-frame');
    for (const el of [frame, ...Array.from(frame.children)]) {
      expect(el.getAttribute('class') ?? '').not.toMatch(/(^|\s)-m[trblxy]?-/);
    }
  });

  it('the arena source keeps the strips outside PassageDisplay and EffectOverlay', () => {
    const src = readFileSync(join(__dirname, '..', '..', 'src', 'pages', 'TypingArenaPage.tsx'), 'utf8');
    const open = src.indexOf('<EffectOverlay>');
    const close = src.indexOf('</EffectOverlay>');
    expect(open).toBeGreaterThan(-1);
    expect(close).toBeGreaterThan(open);
    expect(src.slice(open, close)).not.toContain('RibbonStrip');
    expect(src.lastIndexOf('<RibbonStrip side="above"', open)).toBeGreaterThan(-1);
    expect(src.indexOf('<RibbonStrip side="below"', close)).toBeGreaterThan(-1);
  });
});
