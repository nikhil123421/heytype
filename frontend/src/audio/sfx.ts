/**
 * Procedural Web Audio horror SFX & low-intensity instrumental gameplay loop.
 * Self-contained (zero external assets), respects mute and rapid-event limits.
 */
import { useMusicStore } from '../components/common/Soundtrack';

export type SfxKind = 'cast' | 'hit' | 'blocked' | 'ward' | 'result' | 'watcher' | 'visitor';

let ctx: AudioContext | null = null;
let noiseBuffer: AudioBuffer | null = null;
const lastPlayed: Partial<Record<SfxKind, number>> = {};

export function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const Ctor =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return null;
  if (!ctx) ctx = new Ctor();
  if (ctx.state === 'suspended') void ctx.resume().catch(() => {});
  return ctx;
}

function getNoiseBuffer(ac: AudioContext): AudioBuffer {
  if (noiseBuffer && noiseBuffer.sampleRate === ac.sampleRate) return noiseBuffer;
  const len = Math.floor(ac.sampleRate * 0.6);
  const buf = ac.createBuffer(1, len, ac.sampleRate);
  const data = buf.getChannelData(0);
  for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
  noiseBuffer = buf;
  return buf;
}

function playTone(
  ac: AudioContext,
  type: OscillatorType,
  fStart: number,
  fEnd: number,
  t0: number,
  dur: number,
  peak: number,
  filterHz?: number,
): void {
  const osc = ac.createOscillator();
  const gain = ac.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(fStart, t0);
  osc.frequency.exponentialRampToValueAtTime(Math.max(20, fEnd), t0 + dur);
  gain.gain.setValueAtTime(0.0001, t0);
  gain.gain.linearRampToValueAtTime(peak, t0 + Math.min(0.025, dur * 0.2));
  gain.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  if (filterHz) {
    const flt = ac.createBiquadFilter();
    flt.type = 'lowpass';
    flt.frequency.value = filterHz;
    osc.connect(flt);
    flt.connect(gain);
  } else {
    osc.connect(gain);
  }
  gain.connect(ac.destination);
  osc.start(t0);
  osc.stop(t0 + dur + 0.02);
}

function playNoise(
  ac: AudioContext,
  t0: number,
  dur: number,
  peak: number,
  bandHz: number,
  q = 2.0,
  swell = false,
): void {
  const src = ac.createBufferSource();
  src.buffer = getNoiseBuffer(ac);
  const flt = ac.createBiquadFilter();
  flt.type = 'bandpass';
  flt.frequency.value = bandHz;
  flt.Q.value = q;
  const gain = ac.createGain();
  gain.gain.setValueAtTime(0.0001, t0);
  if (swell) {
    gain.gain.linearRampToValueAtTime(peak, t0 + dur * 0.72);
    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  } else {
    gain.gain.linearRampToValueAtTime(peak, t0 + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  }
  src.connect(flt);
  flt.connect(gain);
  gain.connect(ac.destination);
  src.start(t0);
  src.stop(t0 + dur + 0.02);
}

export function playSfx(kind: SfxKind): void {
  if (useMusicStore.getState().muted) return;
  const nowMs = Date.now();
  if (nowMs - (lastPlayed[kind] ?? 0) < 160) return;
  lastPlayed[kind] = nowMs;

  const ac = getAudioContext();
  if (!ac) return;
  const t = ac.currentTime;

  if (kind === 'cast') {
    // Quiet cursed typewriter lock-in click + whisper breath
    playTone(ac, 'triangle', 190, 110, t, 0.14, 0.045, 700);
    playNoise(ac, t, 0.11, 0.025, 1600, 3.0);
  } else if (kind === 'hit') {
    // Dissonant minor-2nd horror sting + cold static hiss
    playTone(ac, 'sawtooth', 146.8, 65.4, t, 0.32, 0.09, 650);
    playTone(ac, 'sawtooth', 155.6, 69.3, t, 0.34, 0.08, 650);
    playNoise(ac, t, 0.24, 0.055, 1100, 1.8);
  } else if (kind === 'blocked' || kind === 'ward') {
    // Hollow iron bell resonance
    const base = kind === 'ward' ? 293.6 : 220;
    playTone(ac, 'triangle', base, base * 0.98, t, 0.38, 0.075, 1200);
    playTone(ac, 'sine', base * 1.498, base * 1.48, t, 0.32, 0.045);
  } else if (kind === 'result') {
    // Somber funeral chime
    playTone(ac, 'triangle', 146.8, 110, t, 0.65, 0.085, 500);
    playTone(ac, 'sine', 220, 146.8, t + 0.05, 0.6, 0.055, 600);
  } else if (kind === 'watcher') {
    // Reversed ghostly whisper swell + piercing eerie harmonic
    playNoise(ac, t, 0.55, 0.085, 1900, 4.0, true);
    playTone(ac, 'sine', 260, 880, t, 0.52, 0.09, 1400);
  } else if (kind === 'visitor') {
    // Sub-bass slam + harsh static crackle
    playTone(ac, 'sawtooth', 98, 34, t, 0.45, 0.16, 320);
    playNoise(ac, t, 0.34, 0.12, 850, 1.0);
  }
}

let gpTimer: number | null = null;
let gpMaster: GainNode | null = null;
let gpOscLow: OscillatorNode | null = null;
let gpOscDissonant: OscillatorNode | null = null;
let gpStopTimeout: number | null = null;

/** Tense, low-intensity rhythmic horror drone + muted pulse (500 ms fade-in). */
export function startGameplayLoop(): void {
  if (gpStopTimeout !== null) {
    clearTimeout(gpStopTimeout);
    gpStopTimeout = null;
  }
  if (gpOscLow || useMusicStore.getState().muted) return;
  const ac = getAudioContext();
  if (!ac) return;

  const master = ac.createGain();
  master.gain.setValueAtTime(0.0001, ac.currentTime);
  master.gain.linearRampToValueAtTime(0.055, ac.currentTime + 0.5);

  const flt = ac.createBiquadFilter();
  flt.type = 'lowpass';
  flt.frequency.value = 180;
  flt.connect(master);
  master.connect(ac.destination);

  const osc1 = ac.createOscillator();
  osc1.type = 'sawtooth';
  osc1.frequency.value = 55; // A1 sub pulse
  osc1.connect(flt);

  const osc2 = ac.createOscillator();
  osc2.type = 'triangle';
  osc2.frequency.value = 58.27; // Bb1 minor-2nd tension
  const g2 = ac.createGain();
  g2.gain.value = 0.45;
  osc2.connect(g2);
  g2.connect(flt);

  osc1.start();
  osc2.start();
  gpMaster = master;
  gpOscLow = osc1;
  gpOscDissonant = osc2;

  let step = 0;
  gpTimer = window.setInterval(() => {
    if (!ctx || !gpMaster) return;
    const now = ctx.currentTime;
    step = (step + 1) % 4;
    if (step === 0 || step === 2) {
      // Rhythmic muffled heartbeat thump
      playTone(ctx, 'sine', 68, 40, now, 0.18, 0.045, 160);
    } else {
      // Quiet mechanical clockwork tick
      playNoise(ctx, now, 0.035, 0.012, 950, 3.5);
    }
  }, 450);
}

/** Smooth ~400 ms fade-out and cleanup of the gameplay loop. */
export function stopGameplayLoop(): void {
  if (gpTimer !== null) {
    clearInterval(gpTimer);
    gpTimer = null;
  }
  const master = gpMaster;
  const osc1 = gpOscLow;
  const osc2 = gpOscDissonant;
  gpMaster = null;
  gpOscLow = null;
  gpOscDissonant = null;
  if (!osc1 && !osc2) return;

  if (master && ctx) {
    try {
      master.gain.cancelScheduledValues(ctx.currentTime);
      master.gain.setValueAtTime(master.gain.value || 0.055, ctx.currentTime);
      master.gain.linearRampToValueAtTime(0.0001, ctx.currentTime + 0.4);
    } catch {
      /* ignore */
    }
  }
  gpStopTimeout = window.setTimeout(() => {
    gpStopTimeout = null;
    for (const o of [osc1, osc2]) {
      if (!o) continue;
      try {
        o.stop();
        o.disconnect();
      } catch {
        /* ignore */
      }
    }
  }, 420);
}
