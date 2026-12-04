import { act, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import PassageDisplay, { PHANTOM_GLYPH } from '../../src/components/arena/PassageDisplay';
import EffectOverlay, { useLocalEffects } from '../../src/components/powers/EffectOverlay';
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
        <PassageDisplay passage="abc" buffer={buffer} armedCharacter={fx.armedCharacter} />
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
