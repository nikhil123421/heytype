import { act, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import PassageDisplay, { PHANTOM_GLYPH } from '../../src/components/arena/PassageDisplay';
import EffectOverlay, { useLocalEffects } from '../../src/components/powers/EffectOverlay';
import EffectStateCue from '../../src/components/powers/EffectStateCue';
import PowerCue from '../../src/components/powers/PowerCue';
import {
  SHADOW_CLEAR_RADIUS_PX,
  shadowMask,
} from '../../src/components/powers/EffectOverlay';
import { applyShiftedPositions } from '../../src/realtime/shiftedPassage';
import { contrastRatio, palette } from '../../src/theme/palette';
import { initialConnection, initialMatch, initialSession, resetStore, useAppStore } from '../../src/state/store';
import type { EffectView, TypedBuffer } from '../../src/types/domain';

const NOW = 1_000_000;
const eff = (power: EffectView['power'], target = 'p1', caster = 'p2'): EffectView => ({
  power,
  caster_id: caster,
  target_id: target,
  start_time: NOW,
  expiry_time: NOW + 5000,
});

function Arena({ buffer = [] as TypedBuffer, passage = 'abc' }) {
  const fx = useLocalEffects();
  return (
    <>
      <PowerCue />
      <EffectOverlay>
        <PassageDisplay
          passage={passage}
          buffer={buffer}
          mirrored={fx.mirror}
          inverted={fx.invert}
          armedCharacter={fx.armedCharacter}
        />
      </EffectOverlay>
      <EffectStateCue />
    </>
  );
}

function setReduced(reduced: boolean) {
  window.matchMedia = ((q: string) => ({
    matches: reduced,
    media: q,
    addEventListener: () => {},
    removeEventListener: () => {},
  })) as unknown as typeof window.matchMedia;
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  resetStore();
  setReduced(false);
  useAppStore.setState({
    session: { ...initialSession(), playerId: 'p1' },
    room: {
      roomCode: 'ABC234',
      roomState: 'RACING',
      currentMatchId: 'm1',
      matchmade: false,
      members: [
        { player_id: 'p1', username: 'me', ready: true, host: true, connected: true },
        { player_id: 'p2', username: 'ghoul', ready: true, host: false, connected: true },
      ],
    },
    match: { ...initialMatch(), matchId: 'm1', matchState: 'RACING', passageText: 'abc' },
    connection: { ...initialConnection(), status: 'connected' },
  });
});
afterEach(() => vi.useRealTimers());

const root = () => screen.getByTestId('arena-root');
const textSpans = () => Array.from(document.querySelectorAll<HTMLElement>('[data-layer="text"] [data-state]'));

describe('Double Tap marker', () => {
  const ack = (armed: string | null, seq: number) => ({
    event_id: `e${seq}`,
    sequence_number: seq,
    outcome: 'ARMED' as const,
    buffer_length: 0,
    tail: [] as TypedBuffer,
    buffer_digest: '00000000',
    correct_prefix_len: 0,
    armed_character: armed,
    last_consumed_sequence: seq,
  });

  it('marks the armed position while an ack reports an armed character and removes it when none', () => {
    render(<Arena />);
    act(() => useAppStore.getState().applyEffectStarted(eff('DOUBLE_TAP_CURSE')));
    expect(document.querySelector('[data-armed]')).toBeNull();
    act(() => useAppStore.getState().applyAck(ack('a', 1)));
    const marked = document.querySelector('[data-armed="true"]');
    expect(marked?.textContent).toBe('a');
    act(() => useAppStore.getState().applyAck(ack(null, 2)));
    expect(document.querySelector('[data-armed]')).toBeNull();
  });

  it('shows "press again" outside the Passage_Area box while armed, and hides it when not armed', () => {
    render(<Arena />);
    act(() => useAppStore.getState().applyEffectStarted(eff('DOUBLE_TAP_CURSE')));
    expect(screen.queryByTestId('armed-hint')).toBeNull();
    act(() => useAppStore.getState().applyAck(ack('a', 1)));
    const hint = screen.getByTestId('armed-hint');
    expect(hint).toHaveTextContent('press again');
    expect(screen.getByTestId('arena-root')).not.toContainElement(hint);
    expect(screen.getByTestId('passage')).not.toContainElement(hint);
    act(() => useAppStore.getState().applyAck(ack(null, 2)));
    expect(screen.queryByTestId('armed-hint')).toBeNull();
  });

  it('shows no marker without a Double Tap effect', () => {
    render(<Arena />);
    act(() => useAppStore.getState().applyAck(ack('a', 1)));
    expect(document.querySelector('[data-armed]')).toBeNull();
  });
});

describe('Effect state cue', () => {
  it('names each active local effect in text, outside the game area, and clears on expiry', () => {
    render(<Arena />);
    const cue = screen.getByTestId('effect-state-cue');
    expect(screen.queryByTestId('state-cue-MIRROR_CURSE')).toBeNull();
    act(() => useAppStore.getState().applyEffectStarted(eff('MIRROR_CURSE')));
    act(() => useAppStore.getState().applyEffectStarted(eff('SHADOW_FLICKER')));
    act(() => useAppStore.getState().applyEffectStarted(eff('PHANTOM_FINGERS', 'p2', 'p1')));
    expect(screen.getByTestId('state-cue-MIRROR_CURSE')).toHaveTextContent('Mirror Curse');
    expect(screen.getByTestId('state-cue-SHADOW_FLICKER')).toBeInTheDocument();
    expect(screen.queryByTestId('state-cue-PHANTOM_FINGERS')).toBeNull();
    expect(root()).not.toContainElement(cue);
    expect(cue.querySelector('[class*="animate"], [style*="animation"]')).toBeNull();
    act(() => useAppStore.getState().applyEffectExpired(eff('MIRROR_CURSE')));
    expect(screen.queryByTestId('state-cue-MIRROR_CURSE')).toBeNull();
  });
});

describe('Phantom Fingers', () => {
  it('renders placeholders as a mistake glyph and never the pressed character', () => {
    render(<Arena buffer={[{ c: null, phantom: true }]} />);
    const first = textSpans()[0];
    expect(first.getAttribute('data-state')).toBe('phantom');
    expect(first.getAttribute('data-mistake')).toBe('true');
    expect(first.textContent).not.toBe('a');
    expect(first.textContent).toBe(PHANTOM_GLYPH);
    expect(first).toHaveClass('text-blood-text', 'underline');
  });
});

describe('start and expiry cues', () => {
  const cues = () => screen.queryAllByTestId('power-cue');

  it('shows distinct cues for target and caster, start and expiry, and does not cue the initial state', () => {
    useAppStore.setState((s) => ({ match: { ...s.match, effects: [eff('SHADOW_FLICKER')] } }));
    render(<Arena />);
    expect(cues()).toHaveLength(0);
    act(() => useAppStore.getState().applyEffectStarted(eff('MIRROR_CURSE')));
    act(() => useAppStore.getState().applyEffectStarted(eff('PHANTOM_FINGERS', 'p2', 'p1')));
    const byPower = Object.fromEntries(cues().map((c) => [c.getAttribute('data-power'), c]));
    expect(byPower.MIRROR_CURSE).toHaveAttribute('data-role', 'target');
    expect(byPower.PHANTOM_FINGERS).toHaveAttribute('data-role', 'caster');
    expect(byPower.MIRROR_CURSE.getAttribute('data-animation')).not.toBe(
      byPower.PHANTOM_FINGERS.getAttribute('data-animation'),
    );
    act(() => useAppStore.getState().applyEffectExpired(eff('MIRROR_CURSE')));
    const expire = cues().find((c) => c.getAttribute('data-kind') === 'expire');
    expect(expire?.getAttribute('data-power')).toBe('MIRROR_CURSE');
    act(() => void vi.advanceTimersByTime(3500));
    expect(cues()).toHaveLength(0);
  });

  it('uses static or fading cues under reduced motion', () => {
    setReduced(true);
    render(<Arena />);
    for (const p of ['MIRROR_CURSE', 'DOUBLE_TAP_CURSE', 'SHADOW_FLICKER', 'PHANTOM_FINGERS'] as const) {
      act(() => useAppStore.getState().applyEffectStarted(eff(p)));
    }
    expect(cues()).toHaveLength(4);
    for (const c of cues()) expect(['hex-fade', 'none']).toContain(c.getAttribute('data-animation'));
  });

  it('uses flash/shake/pulse cues when motion is allowed', () => {
    render(<Arena />);
    act(() => useAppStore.getState().applyEffectStarted(eff('DOUBLE_TAP_CURSE')));
    expect(cues()[0].getAttribute('data-animation')).toBe('hex-settle');
  });
});

describe('Mirror Curse', () => {
  it('flips the Passage_Area only, not the arena root, cues or state row', () => {
    render(<Arena />);
    expect(screen.getByTestId('passage').style.transform).toBe('');
    act(() => useAppStore.getState().applyEffectStarted(eff('MIRROR_CURSE')));
    expect(screen.getByTestId('passage').style.transform).toBe('scaleX(-1)');
    expect(root().style.transform).toBe('');
    expect(root()).toHaveAttribute('data-mirror', 'true');
    expect(screen.getByTestId('effect-state-cue').style.transform).toBe('');
    expect(screen.getByTestId('power-cues').style.transform).toBe('');
    act(() => useAppStore.getState().applyEffectExpired(eff('MIRROR_CURSE')));
    expect(screen.getByTestId('passage').style.transform).toBe('');
  });

  it('does not flip when the Mirror Curse afflicts another player', () => {
    render(<Arena />);
    act(() => useAppStore.getState().applyEffectStarted(eff('MIRROR_CURSE', 'p2', 'p1')));
    expect(screen.getByTestId('passage').style.transform).toBe('');
  });
});

describe('Shadow Flicker', () => {
  const mask = () => screen.queryByTestId('shadow-mask');

  it('darkens the arena with a clear circle of at least 160 px that follows the caret', () => {
    const spy = vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
      const isCaret = this.hasAttribute('data-cursor');
      return (isCaret
        ? { left: 300, top: 50, width: 2, height: 20, right: 302, bottom: 70, x: 300, y: 50, toJSON: () => ({}) }
        : { left: 100, top: 10, width: 800, height: 300, right: 900, bottom: 310, x: 100, y: 10, toJSON: () => ({}) }) as DOMRect;
    });
    render(<Arena />);
    expect(mask()).toBeNull();
    act(() => useAppStore.getState().applyEffectStarted(eff('SHADOW_FLICKER')));
    expect(mask()).toBeInTheDocument();
    expect(Number(mask()!.getAttribute('data-clear-radius'))).toBeGreaterThanOrEqual(160);
    expect(mask()).toHaveAttribute('data-caret-x', '201');
    expect(mask()).toHaveAttribute('data-caret-y', '50');
    // the mask is inside the arena root, over the passage; the cue rows and timer area are not
    expect(root()).toContainElement(mask());
    expect(screen.getByTestId('effect-state-cue')).not.toContainElement(mask());
    expect(mask()).toHaveClass('pointer-events-none');
    spy.mockRestore();
  });

  it('is clear inside the radius, so text there keeps its normal contrast', () => {
    const g = shadowMask(200, 40);
    expect(SHADOW_CLEAR_RADIUS_PX).toBeGreaterThanOrEqual(160);
    expect(g).toContain('circle at 200px 40px');
    expect(g).toContain(`transparent ${SHADOW_CLEAR_RADIUS_PX}px`);
    // the first opaque stop starts beyond the radius
    const opaque = /rgba\([^)]*\) (\d+)px/.exec(g);
    expect(Number(opaque?.[1])).toBeGreaterThan(SHADOW_CLEAR_RADIUS_PX);
    expect(contrastRatio(palette.bone, palette.surface1)).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(palette.ash, palette.surface1)).toBeGreaterThanOrEqual(4.5);
  });

  it('fades in once and out once over 300 ms, without looping', () => {
    render(<Arena />);
    act(() => useAppStore.getState().applyEffectStarted(eff('SHADOW_FLICKER')));
    expect(mask()).toHaveAttribute('data-fade-ms', '300');
    expect(mask()!.style.animation).toContain('hex-fade');
    expect(mask()!.style.animation).toContain('300ms');
    expect(mask()!.style.animation).not.toContain('infinite');
    act(() => useAppStore.getState().applyEffectExpired(eff('SHADOW_FLICKER')));
    expect(mask()).toHaveAttribute('data-leaving', 'true');
    expect(mask()!.style.transition).toContain('opacity 300ms');
    act(() => void vi.advanceTimersByTime(299));
    expect(mask()).toBeInTheDocument();
    act(() => void vi.advanceTimersByTime(2));
    expect(mask()).toBeNull();
  });

  it('is an instant change under reduced motion', () => {
    setReduced(true);
    render(<Arena />);
    act(() => useAppStore.getState().applyEffectStarted(eff('SHADOW_FLICKER')));
    expect(mask()).toHaveAttribute('data-fade-ms', '0');
    expect(mask()!.style.animation).toBe('');
    expect(mask()!.style.transition).toBe('');
    act(() => useAppStore.getState().applyEffectExpired(eff('SHADOW_FLICKER')));
    expect(mask()).toBeNull();
  });
});

describe('Sudden Shift', () => {
  it('renders the Text_Stream character in uppercase at the Shifted_Positions', () => {
    const shifted = applyShiftedPositions('abc', [1]);
    render(<Arena passage={shifted} />);
    expect(textSpans().map((s) => s.textContent).join('')).toBe('aBc');
  });
});

describe('power state cues (Req 45.39)', () => {
  const cueTexts = () => screen.getAllByTestId(/^state-cue-/).map((e) => e.textContent);

  it('names Backspace sealed, Ward up, Adrenaline and Shadow while active, below the Passage_Area', () => {
    render(<Arena />);
    act(() => useAppStore.getState().applyEffectStarted(eff('BACKSPACE_BAN')));
    act(() => useAppStore.getState().applyEffectStarted(eff('ADRENALINE_RUSH', 'p1', 'p1')));
    act(() => useAppStore.getState().applyEffectStarted(eff('SHADOW_FLICKER')));
    act(() => useAppStore.getState().applyWardStarted({ power: 'IRON_WILL', caster_id: 'p1', start_time: NOW, expiry_time: NOW + 8000 }));
    expect(cueTexts()).toEqual(['Shadow', 'Backspace sealed', 'Ward up', 'Adrenaline']);
    const row = screen.getByTestId('effect-state-cue');
    expect(screen.getByTestId('passage')).not.toContainElement(row);
    expect(root()).not.toContainElement(row);
    // the Ward ends: its cue goes
    act(() => useAppStore.getState().applyWardEnded({ power: 'IRON_WILL', caster_id: 'p1', reason: 'expired' }));
    expect(screen.queryByTestId('state-cue-IRON_WILL')).toBeNull();
  });

  it('cues are plain text with no animation', () => {
    render(<Arena />);
    act(() => useAppStore.getState().applyEffectStarted(eff('BACKSPACE_BAN')));
    expect(screen.getByTestId('effect-state-cue').querySelector('[class*="animate"], [style*="animation"]')).toBeNull();
  });
});

describe('one-off power cues', () => {
  const cueTexts = () => screen.queryAllByTestId('power-cue').map((c) => c.textContent);
  const cuesRow = () => screen.getByTestId('power-cues');

  it('shows "Curse blocked" to the warded target and "Blocked by a ward" to the attacker', () => {
    const { unmount } = render(<Arena />);
    act(() => useAppStore.getState().applyPowerBlocked({ power: 'MIRROR_CURSE', caster_id: 'p2', target_id: 'p1', reason: 'blocked' }));
    expect(cueTexts()).toEqual(['Curse blocked']);
    expect(screen.getByTestId('passage')).not.toContainElement(cuesRow());
    unmount();
    useAppStore.setState((s) => ({ session: { ...s.session, playerId: 'p2' }, match: { ...s.match, lastBlocked: null } }));
    render(<Arena />);
    act(() => useAppStore.getState().applyPowerBlocked({ power: 'MIRROR_CURSE', caster_id: 'p2', target_id: 'p1', reason: 'blocked' }));
    expect(cueTexts()).toEqual(['Blocked by a ward']);
  });

  it('shows "Cleansed" when Exorcism ends a curse on the local player', () => {
    render(<Arena />);
    act(() => useAppStore.getState().applyEffectStarted(eff('MIRROR_CURSE')));
    act(() => useAppStore.getState().applyEffectExpired({ ...eff('MIRROR_CURSE'), reason: 'cleansed' }));
    expect(cueTexts()).toContain('Cleansed');
  });

  it('shows "Blood tax: N removed" once per removal id', () => {
    render(<Arena />);
    const removal = (count: number, id: number) =>
      act(() => useAppStore.setState((s) => ({ match: { ...s.match, lastRemoval: { count, id } } })));
    removal(7, 1);
    expect(cueTexts()).toEqual(['Blood tax: 7 removed']);
    removal(7, 1); // same event again: no second cue
    expect(cueTexts()).toEqual(['Blood tax: 7 removed']);
    removal(2, 2);
    expect(cueTexts()).toEqual(['Blood tax: 7 removed', 'Blood tax: 2 removed']);
    act(() => void vi.advanceTimersByTime(3500));
    expect(cueTexts()).toEqual([]);
  });

  it('does not cue a removal, block or cleanse that was already in the store at mount', () => {
    useAppStore.setState((s) => ({
      match: { ...s.match, lastRemoval: { count: 4, id: 3 }, lastCleansed: eff('MIRROR_CURSE') },
    }));
    render(<Arena />);
    expect(cueTexts()).toEqual([]);
  });

  it('names Self_Power starts in text and uses no flashing animation under reduced motion', () => {
    setReduced(true);
    render(<Arena />);
    act(() => useAppStore.getState().applyEffectStarted(eff('IRON_WILL', 'p1', 'p1')));
    act(() => useAppStore.getState().applyEffectStarted(eff('ADRENALINE_RUSH', 'p1', 'p1')));
    expect(cueTexts()).toEqual(['Ward up', 'Adrenaline']);
    for (const c of screen.getAllByTestId('power-cue')) expect(['hex-fade', 'none']).toContain(c.getAttribute('data-animation'));
  });

  it('keeps every cue animation a single run (no infinite loop)', () => {
    render(<Arena />);
    act(() => useAppStore.getState().applyEffectStarted(eff('BLOOD_TAX')));
    act(() => useAppStore.setState((s) => ({ match: { ...s.match, lastRemoval: { count: 1, id: 1 } } })));
    for (const c of screen.getAllByTestId('power-cue')) expect((c as HTMLElement).style.animation).not.toContain('infinite');
  });

  it('flips only the passage upside down under INVERT_CURSE and composes with MIRROR_CURSE', () => {
    render(<Arena />);
    act(() => useAppStore.getState().applyEffectStarted(eff('INVERT_CURSE')));
    expect(root()).toHaveAttribute('data-invert', 'true');
    const passage = screen.getByTestId('passage');
    expect(passage).toHaveAttribute('data-inverted', 'true');
    expect(passage.style.transform).toBe('scaleY(-1)');
    act(() => useAppStore.getState().applyEffectStarted(eff('MIRROR_CURSE')));
    expect(passage.style.transform).toBe('scaleX(-1) scaleY(-1)');
    act(() => useAppStore.getState().applyEffectExpired(eff('INVERT_CURSE')));
    expect(passage.style.transform).toBe('scaleX(-1)');
  });
});
