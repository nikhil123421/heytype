/**
 * Restrained state cue for the Effects active on the local Player (Req 44.16, 44.21).
 * One fixed-height, in-flow row directly under the Passage_Area, outside the
 * (possibly rotated) game area, so it never overlays the Passage_Area box and stays
 * upright. Text only, static: no animation, so nothing can flash (Req 44.13).
 * DOUBLE_TAP_CURSE shows the armed marker "press again" while an Armed_Character is pending.
 */
import { useAppStore } from '../../state/store';
import { POWERS, type Power } from '../../types/domain';
import { POWER_NAMES } from '../shop/powerInfo';
import { useLocalEffects } from './EffectOverlay';

export const ARMED_HINT = 'press again';

const TREATMENT: Record<Power, string> = {
  PHANTOM_FINGERS: 'ghost keys count as mistakes',
  SHADOW_FLICKER: 'text flickers',
  SUDDEN_SHIFT: 'some letters must be capitals',
  DOUBLE_TAP_CURSE: 'keys may need a second press',
  MIRROR_CURSE: 'keys are mirrored',
  BACKSPACE_BAN: 'Backspace is disabled',
  EXORCISM: 'cleansing',
  IRON_WILL: 'warded against curses',
  BLOOD_TAX: 'typed text is taxed',
  ADRENALINE_RUSH: 'typing quickens',
};

export default function EffectStateCue() {
  const fx = useLocalEffects();
  const racing = useAppStore((s) => s.match.matchState === 'RACING');
  const active = racing ? POWERS.filter((p) => fx.active[p] !== null) : [];
  const armed = racing && fx.armedCharacter !== null;
  return (
    <div
      data-testid="effect-state-cue"
      aria-live="polite"
      className="mx-auto flex h-6 w-full max-w-5xl items-center justify-between gap-4 px-1 text-xs uppercase tracking-widest text-ash"
    >
      <ul className="flex flex-wrap gap-x-4">
        {active.map((p) => (
          <li key={p} data-testid={`state-cue-${p}`} data-power={p}>
            {POWER_NAMES[p]}: {TREATMENT[p]}
          </li>
        ))}
      </ul>
      {armed && (
        <span data-testid="armed-hint" className="rounded-sm border border-amber px-2 py-0.5 text-amber">
          {ARMED_HINT}
        </span>
      )}
    </div>
  );
}
