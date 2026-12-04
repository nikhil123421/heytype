/**
 * Route-aware CC0 audio controller:
 *  - 'menu':     /audio/ambient-thriller.mp3 on landing / homepage / lobby.
 *  - 'gameplay': /audio/grandfather-clock.mp3 (slightly slowed for a haunting antique clock feel) during matches.
 *  - 'silent':   fades out and unloads both tracks on other routes.
 */
import { useEffect, useRef } from 'react';
import { create } from 'zustand';
import { getAudioContext } from '../../audio/sfx';
import { refocusTypingInput } from '../arena/TypingInput';

const MUTE_KEY = 'hextype.music_muted';
const MENU_SRC = '/audio/ambient-thriller.mp3';
const CLOCK_SRC = '/audio/grandfather-clock.mp3';
const MENU_VOLUME = 0.22;
const CLOCK_VOLUME = 0.28;
const CLOCK_RATE = 0.88;

export type SoundMode = 'menu' | 'gameplay' | 'silent';

function readInitialMuted(): boolean {
  try {
    return typeof localStorage !== 'undefined' && localStorage.getItem(MUTE_KEY) === '1';
  } catch {
    return false;
  }
}

interface MusicState {
  muted: boolean;
  toggle(): void;
  setMuted(muted: boolean): void;
}

export const useMusicStore = create<MusicState>()((set) => ({
  muted: readInitialMuted(),
  toggle: () =>
    set((s) => {
      const next = !s.muted;
      try {
        if (typeof localStorage !== 'undefined') localStorage.setItem(MUTE_KEY, next ? '1' : '0');
      } catch {
        /* ignore */
      }
      return { muted: next };
    }),
  setMuted: (muted) => {
    try {
      if (typeof localStorage !== 'undefined') localStorage.setItem(MUTE_KEY, muted ? '1' : '0');
    } catch {
      /* ignore */
    }
    set({ muted });
  },
}));

function tryPlay(audio: HTMLAudioElement | null): void {
  if (!audio || typeof audio.play !== 'function') return;
  try {
    const res = audio.play();
    if (res && typeof res.catch === 'function') res.catch(() => {});
  } catch {
    /* ignore autoplay / jsdom */
  }
}

function stopAndUnload(audio: HTMLAudioElement, unload: boolean): void {
  if (typeof audio.pause === 'function') audio.pause();
  if (unload) {
    audio.removeAttribute('src');
    if (typeof audio.load === 'function') audio.load();
  }
}

function syncTrack(
  audio: HTMLAudioElement | null,
  src: string,
  active: boolean,
  muted: boolean,
  unlocked: boolean,
  targetVolume: number,
  playbackRate: number,
  fadeTimerRef: { current: number | null },
): void {
  if (fadeTimerRef.current !== null) {
    window.clearInterval(fadeTimerRef.current);
    fadeTimerRef.current = null;
  }
  if (!audio) return;
  audio.muted = muted;
  audio.playbackRate = playbackRate;

  if (!muted && active) {
    if (audio.getAttribute('src') !== src) audio.setAttribute('src', src);
    if (unlocked) {
      const startVol = audio.paused ? 0.02 : audio.volume;
      audio.volume = startVol;
      tryPlay(audio);
      if (startVol < targetVolume) {
        const step = (targetVolume - startVol) / 10; // ~500 ms fade-in
        fadeTimerRef.current = window.setInterval(() => {
          if (audio.volume + step < targetVolume) {
            audio.volume = Math.min(targetVolume, audio.volume + step);
          } else {
            audio.volume = targetVolume;
            if (fadeTimerRef.current !== null) window.clearInterval(fadeTimerRef.current);
            fadeTimerRef.current = null;
          }
        }, 50);
      }
    }
    return;
  }

  // Fade out over ~400 ms, then pause & unload when inactive.
  if (typeof audio.paused === 'boolean' && !audio.paused && !muted) {
    const step = Math.max(0.01, audio.volume / 8);
    fadeTimerRef.current = window.setInterval(() => {
      if (audio.volume > step) {
        audio.volume = Math.max(0, audio.volume - step);
      } else {
        if (fadeTimerRef.current !== null) window.clearInterval(fadeTimerRef.current);
        fadeTimerRef.current = null;
        stopAndUnload(audio, !active);
      }
    }, 50);
  } else {
    stopAndUnload(audio, !active);
  }
}

export function MusicToggle({ compact = false }: { compact?: boolean }) {
  const muted = useMusicStore((s) => s.muted);
  const toggle = useMusicStore((s) => s.toggle);
  return (
    <button
      type="button"
      data-testid="music-toggle"
      aria-pressed={!muted}
      aria-label={muted ? 'Unmute background music' : 'Mute background music'}
      onMouseDown={(e) => e.preventDefault()}
      onClick={() => {
        getAudioContext();
        toggle();
        refocusTypingInput();
      }}
      className={`t-fast rounded border border-maroon font-mono text-xs uppercase tracking-wider text-ash hover:border-bone hover:text-bone focus:outline-none focus-visible:ring-2 focus-visible:ring-bone ${
        compact ? 'px-2 py-1' : 'px-2.5 py-1'
      }`}
    >
      {muted ? 'Sound: Off' : 'Sound: On'}
    </button>
  );
}

export default function Soundtrack({ mode = 'menu' }: { mode?: SoundMode }) {
  const muted = useMusicStore((s) => s.muted);
  const menuRef = useRef<HTMLAudioElement | null>(null);
  const clockRef = useRef<HTMLAudioElement | null>(null);
  const menuFade = useRef<number | null>(null);
  const clockFade = useRef<number | null>(null);
  const unlocked = useRef(false);
  const modeRef = useRef(mode);
  modeRef.current = mode;

  useEffect(() => {
    syncTrack(menuRef.current, MENU_SRC, mode === 'menu', muted, unlocked.current, MENU_VOLUME, 1, menuFade);
    syncTrack(clockRef.current, CLOCK_SRC, mode === 'gameplay', muted, unlocked.current, CLOCK_VOLUME, CLOCK_RATE, clockFade);
    return () => {
      if (menuFade.current !== null) window.clearInterval(menuFade.current);
      if (clockFade.current !== null) window.clearInterval(clockFade.current);
    };
  }, [muted, mode]);

  useEffect(() => {
    const unlock = () => {
      unlocked.current = true;
      getAudioContext();
      if (useMusicStore.getState().muted) return;
      const cur = modeRef.current;
      if (cur === 'menu') {
        const el = menuRef.current;
        if (el) {
          if (el.getAttribute('src') !== MENU_SRC) el.setAttribute('src', MENU_SRC);
          el.volume = MENU_VOLUME;
          tryPlay(el);
        }
      } else if (cur === 'gameplay') {
        const el = clockRef.current;
        if (el) {
          if (el.getAttribute('src') !== CLOCK_SRC) el.setAttribute('src', CLOCK_SRC);
          el.playbackRate = CLOCK_RATE;
          el.volume = CLOCK_VOLUME;
          tryPlay(el);
        }
      }
    };
    window.addEventListener('pointerdown', unlock, { once: true, passive: true });
    window.addEventListener('keydown', unlock, { once: true, passive: true });
    return () => {
      window.removeEventListener('pointerdown', unlock);
      window.removeEventListener('keydown', unlock);
    };
  }, []);

  return (
    <>
      <audio ref={menuRef} src={MENU_SRC} loop preload="none" aria-hidden="true" />
      <audio ref={clockRef} loop preload="none" aria-hidden="true" />
    </>
  );
}
