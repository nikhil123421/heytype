/**
 * Self-hosted CC0 dark-thriller ambient soundtrack with mute persistence.
 * Starts softly after the user's first pointer/key gesture (browser autoplay rule).
 */
import { useEffect, useRef } from 'react';
import { create } from 'zustand';
import { refocusTypingInput } from '../arena/TypingInput';

const MUTE_KEY = 'hextype.music_muted';
const AMBIENT_VOLUME = 0.22;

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

export default function Soundtrack() {
  const muted = useMusicStore((s) => s.muted);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const unlocked = useRef(false);

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;
    audio.volume = AMBIENT_VOLUME;
    audio.muted = muted;
    if (muted) {
      if (typeof audio.pause === 'function') audio.pause();
    } else if (unlocked.current) {
      tryPlay(audio);
    }
  }, [muted]);

  useEffect(() => {
    const unlock = () => {
      unlocked.current = true;
      if (!useMusicStore.getState().muted) tryPlay(audioRef.current);
    };
    window.addEventListener('pointerdown', unlock, { once: true, passive: true });
    window.addEventListener('keydown', unlock, { once: true, passive: true });
    return () => {
      window.removeEventListener('pointerdown', unlock);
      window.removeEventListener('keydown', unlock);
    };
  }, []);

  return <audio ref={audioRef} src="/audio/ambient-thriller.mp3" loop preload="none" aria-hidden="true" />;
}
