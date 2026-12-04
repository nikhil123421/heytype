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
let gpStopTimeout: number | null = null;

function playSingleTick(ac: AudioContext, dest: AudioNode, t: number, tock: boolean, vol: number): void {
  // Sharp antique brass/wood escapement click
  const click = ac.createBufferSource();
  click.buffer = getNoiseBuffer(ac);
  const bp = ac.createBiquadFilter();
  bp.type = 'bandpass';
  bp.frequency.value = tock ? 1120 : 1680;
  bp.Q.value = 5.5;
  const cg = ac.createGain();
  cg.gain.setValueAtTime(0.0001, t);
  cg.gain.linearRampToValueAtTime(0.32 * vol, t + 0.003);
  cg.gain.exponentialRampToValueAtTime(0.0001, t + 0.038);
  click.connect(bp);
  bp.connect(cg);
  cg.connect(dest);
  click.start(t);
  click.stop(t + 0.045);

  // Hollow wooden grandfather-clock case thump
  const body = ac.createOscillator();
  const bg = ac.createGain();
  body.type = 'triangle';
  body.frequency.setValueAtTime(tock ? 132 : 185, t);
  body.frequency.exponentialRampToValueAtTime(tock ? 68 : 94, t + 0.085);
  bg.gain.setValueAtTime(0.0001, t);
  bg.gain.linearRampToValueAtTime(0.18 * vol, t + 0.004);
  bg.gain.exponentialRampToValueAtTime(0.0001, t + 0.105);
  body.connect(bg);
  bg.connect(dest);
  body.start(t);
  body.stop(t + 0.115);

  // Metallic spring ring
  const spring = ac.createOscillator();
  const sg = ac.createGain();
  spring.type = 'sine';
  spring.frequency.setValueAtTime(tock ? 523.25 : 698.46, t);
  sg.gain.setValueAtTime(0.0001, t);
  sg.gain.linearRampToValueAtTime(0.032 * vol, t + 0.005);
  sg.gain.exponentialRampToValueAtTime(0.0001, t + 0.16);
  spring.connect(sg);
  sg.connect(dest);
  spring.start(t);
  spring.stop(t + 0.18);
}

function playClockBeat(ac: AudioContext, dest: AudioNode, beat: number): void {
  const t = ac.currentTime;
  const tock = beat % 2 === 1;
  playSingleTick(ac, dest, t, tock, 1.0);
  // Ghostly hallway clock echo 220 ms later
  playSingleTick(ac, dest, t + 0.22, tock, 0.26);

  // Every 4 seconds: faint haunting grandfather-clock bell undertone
  if (beat % 4 === 0) {
    for (const [hz, amp] of [
      [146.83, 0.038],
      [155.56, 0.022],
    ] as const) {
      const bell = ac.createOscillator();
      const bg = ac.createGain();
      bell.type = 'sine';
      bell.frequency.value = hz;
      bg.gain.setValueAtTime(0.0001, t);
      bg.gain.linearRampToValueAtTime(amp, t + 0.03);
      bg.gain.exponentialRampToValueAtTime(0.0001, t + 1.1);
      bell.connect(bg);
      bg.connect(dest);
      bell.start(t);
      bell.stop(t + 1.15);
    }
  }
}

/** 1 Hz haunting antique horror grandfather-clock loop matched to the match timer. */
export function startGameplayLoop(): void {
  if (gpStopTimeout !== null) {
    clearTimeout(gpStopTimeout);
    gpStopTimeout = null;
  }
  if (gpTimer !== null || useMusicStore.getState().muted) return;
  const ac = getAudioContext();
  if (!ac) return;

  const master = ac.createGain();
  master.gain.setValueAtTime(0.0001, ac.currentTime);
  master.gain.linearRampToValueAtTime(0.65, ac.currentTime + 0.5);
  master.connect(ac.destination);
  gpMaster = master;

  let beat = 0;
  playClockBeat(ac, master, beat);
  gpTimer = window.setInterval(() => {
    if (!ctx || !gpMaster) return;
    beat += 1;
    playClockBeat(ctx, gpMaster, beat);
  }, 1000);
}

/** Smooth ~400 ms fade-out and cleanup of the gameplay clock loop. */
export function stopGameplayLoop(): void {
  if (gpTimer !== null) {
    clearInterval(gpTimer);
    gpTimer = null;
  }
  const master = gpMaster;
  gpMaster = null;
  if (!master) return;

  if (ctx) {
    try {
      master.gain.cancelScheduledValues(ctx.currentTime);
      master.gain.setValueAtTime(master.gain.value || 0.85, ctx.currentTime);
      master.gain.linearRampToValueAtTime(0.0001, ctx.currentTime + 0.4);
    } catch {
      /* ignore */
    }
  }
  gpStopTimeout = window.setTimeout(() => {
    gpStopTimeout = null;
    try {
      master.disconnect();
    } catch {
      /* ignore */
    }
  }, 420);
}
