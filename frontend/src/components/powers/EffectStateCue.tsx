/**
 * Restrained state cue for the Effects active on the local Player (Req 45.39, 44.16, 44.21).
 * One fixed-height, in-flow row directly under the Passage_Area, outside the
 * game area, so it never overlays the Passage_Area box and stays upright (a Mirror
 * Curse flips only the Passage box). Text only, static: no animation, so nothing can flash.
 * Named states: "Backspace sealed", "press again" (armed Double Tap), "Ward up",
 * "Adrenaline", "Shadow". Colour is never the only carrier of the state.
 */
import { useAppStore } from '../../state/store';
import { POWERS, type Power } from '../../types/domain';
import { POWER_NAMES } from '../shop/powerInfo';
import { useLocalEffects } from './EffectOverlay';

export const ARMED_HINT = 'press again';

/** Exact state texts required by Req 45.39. */
export const STATE_TEXT: Partial<Record<Power, string>> = {
  BACKSPACE_BAN: 'Backspace sealed',
  IRON_WILL: 'Ward up',
  ADRENALINE_RUSH: 'Adrenaline',
  SHADOW_FLICKER: 'Shadow',
};

const TREATMENT: Record<Power, string> = {
  PHANTOM_FINGERS: 'ghost keys count as mistakes',
  SHADOW_FLICKER: 'only the caret is lit',
  SUDDEN_SHIFT: 'some letters must be capitals',
  DOUBLE_TAP_CURSE: 'keys may need a second press',
  MIRROR_CURSE: 'the passage is mirrored',
  BACKSPACE_BAN: 'Backspace is disabled',
  EXORCISM: 'cleansing',
  IRON_WILL: 'warded against curses',
  BLOOD_TAX: 'every typo costs two words',
  ADRENALINE_RUSH: 'small typos fix themselves',
  INVERT_CURSE: 'the passage is upside down',
  THE_WATCHER: 'an eye is watching your cursor',
  THE_VISITOR: 'a silhouette is behind the text',
};

export function stateCueText(p: Power): string {
  return STATE_TEXT[p] ?? `${POWER_NAMES[p]}: ${TREATMENT[p]}`;
}

export default function EffectStateCue() {
  const fx = useLocalEffects();
  const racing = useAppStore((s) => s.match.matchState === 'RACING');
  const wardUp = useAppStore((s) => s.match.ward !== null);
  const active = racing ? POWERS.filter((p) => fx.active[p] !== null || (p === 'IRON_WILL' && wardUp)) : [];
  const armed = racing && fx.armedCharacter !== null;
  return (
    <div
      data-testid="effect-state-cue"
      aria-live="polite"
      className="mx-auto flex h-5 w-full max-w-5xl items-center justify-between gap-4 px-1 text-xs uppercase tracking-widest text-ash"
    >
      <ul className="flex flex-wrap gap-x-4">
        {active.map((p) => (
          <li key={p} data-testid={`state-cue-${p}`} data-power={p}>
            {stateCueText(p)}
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
