/**
 * Scene store (design: DEAD AIR, Canvas and Scene manager). No three.js import:
 * this module is part of the main bundle.
 */
import { create } from 'zustand';
import type { SceneId } from './sceneIds';

/** A lost WebGL context must be restored within this time, else Classic_View (Req 44.8). */
export const CONTEXT_RESTORE_GRACE_MS = 3000;

export interface SceneState {
  activeScene: SceneId;
  /** Player chose the Classic_View (23.7 persists this). */
  classicChoice: boolean;
  /** Epoch ms of the latest context loss that is not yet restored, else null. */
  contextLostAt: number | null;
  /** Total context losses seen (signal for 23.7). */
  contextLossCount: number;
  /** Lost and not restored within the grace period: Classic_View. */
  contextFailed: boolean;
  /** The Canvas or a Scene failed to load or crashed: Classic_View. */
  canvasFailed: boolean;
  /** Bumped on restore so the active scene remounts with fresh GPU resources. */
  restoreCount: number;
  /** Whether the active scene needs pointer events (hover). Default: no. */
  interactive: boolean;
  setActiveScene(id: SceneId): void;
  setClassicChoice(v: boolean): void;
  setInteractive(v: boolean): void;
  reportContextLost(): void;
  reportContextRestored(): void;
  reportCanvasFailed(): void;
}

let graceTimer: ReturnType<typeof setTimeout> | null = null;
function clearGrace(): void {
  if (graceTimer !== null) {
    clearTimeout(graceTimer);
    graceTimer = null;
  }
}

const initial = () => ({
  activeScene: 'landing' as SceneId,
  classicChoice: false,
  contextLostAt: null as number | null,
  contextLossCount: 0,
  contextFailed: false,
  canvasFailed: false,
  restoreCount: 0,
  interactive: false,
});

export const useSceneStore = create<SceneState>()((set) => ({
  ...initial(),
  setActiveScene: (id) => set((s) => (s.activeScene === id ? s : { activeScene: id, interactive: false })),
  setClassicChoice: (classicChoice) => set({ classicChoice }),
  setInteractive: (interactive) => set({ interactive }),
  reportContextLost: () => {
    clearGrace();
    set((s) => ({ contextLostAt: Date.now(), contextLossCount: s.contextLossCount + 1 }));
    graceTimer = setTimeout(() => {
      graceTimer = null;
      set({ contextFailed: true });
    }, CONTEXT_RESTORE_GRACE_MS);
  },
  reportContextRestored: () => {
    clearGrace();
    set((s) => (s.contextFailed ? s : { contextLostAt: null, restoreCount: s.restoreCount + 1 }));
  },
  reportCanvasFailed: () => {
    clearGrace();
    set({ canvasFailed: true });
  },
}));

export function resetSceneStore(): void {
  clearGrace();
  useSceneStore.setState(initial());
}
