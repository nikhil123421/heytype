import { act, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import PassageDisplay, { PHANTOM_GLYPH } from '../../src/components/arena/PassageDisplay';
import EffectOverlay, { FOG_BLUR_PX, useLocalEffects } from '../../src/components/powers/EffectOverlay';
import EffectStateCue from '../../src/components/powers/EffectStateCue';
import PowerCue from '../../src/components/powers/PowerCue';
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

function Arena({ buffer = [] as TypedBuffer }) {
  const fx = useLocalEffects();
  return (
    <>
      <PowerCue />
      <EffectOverlay>
        <PassageDisplay passage="abc" buffer={buffer} fogBlurPx={fx.fogBlurPx} armedCharacter={fx.armedCharacter} />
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

describe('Flip Curse', () => {
  it('rotates exactly 180deg while active and restores 0deg only on the expiry message', () => {
    render(<Arena />);
    expect(root().style.transform).toBe('rotate(0deg)');
    act(() => useAppStore.getState().applyEffectStarted(eff('FLIP_CURSE')));
    expect(root().style.transform).toBe('rotate(180deg)');
    // far beyond the expiry timestamp: no local timer ends the effect
    act(() => void vi.advanceTimersByTime(60_000));
    expect(root().style.transform).toBe('rotate(180deg)');
    act(() => useAppStore.getState().applyEffectExpired(eff('FLIP_CURSE')));
    expect(root().style.transform).toBe('rotate(0deg)');
  });

  it('does not rotate when another player is the target', () => {
    render(<Arena />);
    act(() => useAppStore.getState().applyEffectStarted(eff('FLIP_CURSE', 'p2', 'p1')));
    expect(root().style.transform).toBe('rotate(0deg)');
  });
});

describe('Fog of Fear', () => {
  it('blurs text by at least 4px but not the cursor, and removes the blur on expiry', () => {
    render(<Arena />);
    expect(FOG_BLUR_PX).toBeGreaterThanOrEqual(4);
    expect(textSpans().every((s) => s.style.filter === '')).toBe(true);
    act(() => useAppStore.getState().applyEffectStarted(eff('FOG_OF_FEAR')));
    for (const s of textSpans()) {
      const m = /blur\((\d+(?:\.\d+)?)px\)/.exec(s.style.filter);
      expect(m && Number(m[1])).toBeGreaterThanOrEqual(4);
    }
    expect(screen.getByTestId('cursor').style.filter).toBe('');
    expect(screen.getByTestId('cursor')).toBeInTheDocument();
    act(() => useAppStore.getState().applyEffectExpired(eff('FOG_OF_FEAR')));
    expect(textSpans().every((s) => s.style.filter === '')).toBe(true);
  });
});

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
  it('names each active local effect in text, outside the rotated area, and clears on expiry', () => {
    render(<Arena />);
    const cue = screen.getByTestId('effect-state-cue');
    expect(screen.queryByTestId('state-cue-FLIP_CURSE')).toBeNull();
    act(() => useAppStore.getState().applyEffectStarted(eff('FLIP_CURSE')));
    act(() => useAppStore.getState().applyEffectStarted(eff('FOG_OF_FEAR')));
    act(() => useAppStore.getState().applyEffectStarted(eff('PHANTOM_FINGERS', 'p2', 'p1')));
    expect(screen.getByTestId('state-cue-FLIP_CURSE')).toHaveTextContent('Flip Curse');
    expect(screen.getByTestId('state-cue-FOG_OF_FEAR')).toBeInTheDocument();
    expect(screen.queryByTestId('state-cue-PHANTOM_FINGERS')).toBeNull();
    expect(root()).not.toContainElement(cue);
    expect(cue.querySelector('[class*="animate"], [style*="animation"]')).toBeNull();
    act(() => useAppStore.getState().applyEffectExpired(eff('FLIP_CURSE')));
    expect(screen.queryByTestId('state-cue-FLIP_CURSE')).toBeNull();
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
    useAppStore.setState((s) => ({ match: { ...s.match, effects: [eff('FOG_OF_FEAR')] } }));
    render(<Arena />);
    expect(cues()).toHaveLength(0);
    act(() => useAppStore.getState().applyEffectStarted(eff('FLIP_CURSE')));
    act(() => useAppStore.getState().applyEffectStarted(eff('PHANTOM_FINGERS', 'p2', 'p1')));
    const byPower = Object.fromEntries(cues().map((c) => [c.getAttribute('data-power'), c]));
    expect(byPower.FLIP_CURSE).toHaveAttribute('data-role', 'target');
    expect(byPower.PHANTOM_FINGERS).toHaveAttribute('data-role', 'caster');
    expect(byPower.FLIP_CURSE.getAttribute('data-animation')).not.toBe(
      byPower.PHANTOM_FINGERS.getAttribute('data-animation'),
    );
    act(() => useAppStore.getState().applyEffectExpired(eff('FLIP_CURSE')));
    const expire = cues().find((c) => c.getAttribute('data-kind') === 'expire');
    expect(expire?.getAttribute('data-power')).toBe('FLIP_CURSE');
    act(() => void vi.advanceTimersByTime(3500));
    expect(cues()).toHaveLength(0);
  });

  it('uses static or fading cues under reduced motion', () => {
    setReduced(true);
    render(<Arena />);
    for (const p of ['FLIP_CURSE', 'DOUBLE_TAP_CURSE', 'FOG_OF_FEAR', 'PHANTOM_FINGERS'] as const) {
      act(() => useAppStore.getState().applyEffectStarted(eff(p)));
    }
    expect(cues()).toHaveLength(4);
    for (const c of cues()) expect(['hex-fade', 'none']).toContain(c.getAttribute('data-animation'));
    expect(root().style.transition).toBe('none');
  });

  it('uses flash/shake/pulse cues when motion is allowed', () => {
    render(<Arena />);
    act(() => useAppStore.getState().applyEffectStarted(eff('DOUBLE_TAP_CURSE')));
    expect(cues()[0].getAttribute('data-animation')).toBe('hex-settle');
  });
});
