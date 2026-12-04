/**
 * Player preferences persisted locally (jumpscare intensity, etc.).
 */
import { create } from 'zustand';

export type JumpscareMode = 'on' | 'reduced' | 'off';

const JUMPSCARE_KEY = 'hextype.jumpscares';

function readJumpscares(): JumpscareMode {
  try {
    const v = typeof localStorage !== 'undefined' ? localStorage.getItem(JUMPSCARE_KEY) : null;
    if (v === 'reduced' || v === 'off') return v;
  } catch {
    /* ignore */
  }
  return 'on';
}

interface PrefsState {
  jumpscares: JumpscareMode;
  setJumpscares(mode: JumpscareMode): void;
  cycleJumpscares(): void;
}

const ORDER: readonly JumpscareMode[] = ['on', 'reduced', 'off'];

export const usePrefsStore = create<PrefsState>()((set) => ({
  jumpscares: readJumpscares(),
  setJumpscares: (jumpscares) => {
    try {
      if (typeof localStorage !== 'undefined') localStorage.setItem(JUMPSCARE_KEY, jumpscares);
    } catch {
      /* ignore */
    }
    set({ jumpscares });
  },
  cycleJumpscares: () =>
    set((s) => {
      const next = ORDER[(ORDER.indexOf(s.jumpscares) + 1) % ORDER.length];
      try {
        if (typeof localStorage !== 'undefined') localStorage.setItem(JUMPSCARE_KEY, next);
      } catch {
        /* ignore */
      }
      return { jumpscares: next };
    }),
}));
