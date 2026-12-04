/**
 * Procedural Web Audio SFX & low-intensity gameplay loop.
 * Self-contained (zero external assets), respects mute and rate limits.
 */
import { useMusicStore } from '../components/common/Soundtrack';

export type SfxKind = 'cast' | 'hit' | 'blocked' | 'ward' | 'result' | 'watcher' | 'visitor';

let ctx: AudioContext | null = null;
let lastPlayed: Partial<Record<SfxKind, number>> = {};

function getCtx(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const Ctor = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return null;
  if (!ctx) ctx = new Ctor();
  if (ctx.state === 'suspended') void ctx.resume().catch(() => {});
  return ctx;
}

export function playSfx(kind: SfxKind): void {
  if (useMusicStore.getState().muted) return;
  const nowMs = Date.now();
  if (nowMs - (lastPlayed[kind] ?? 0) < 120) return;
  lastPlayed[kind] = nowMs;

  const ac = getCtx();
  if (!ac) return;
  const t = ac.currentTime;

  const osc = ac.createOscillator();
  const gain = ac.createGain();
  osc.connect(gain);
  gain.connect(ac.destination);

  if (kind === 'cast') {
    osc.type = 'sine';
    osc.frequency.setValueAtTime(320, t);
    osc.frequency.exponentialRampToValueAtTime(480, t + 0.08);
    gain.gain.setValueAtTime(0.06, t);
    gain.gain.exponentialRampToValueAtTime(0.001, t + 0.12);
    osc.start(t);
    osc.stop(t + 0.13);
  } else if (kind === 'hit') {
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(160, t);
    osc.frequency.exponentialRampToValueAtTime(75, t + 0.18);
    gain.gain.setValueAtTime(0.11, t);
    gain.gain.exponentialRampToValueAtTime(0.001, t + 0.2);
    osc.start(t);
    osc.stop(t + 0.22);
  } else if (kind === 'blocked' || kind === 'ward') {
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(kind === 'ward' ? 440 : 520, t);
    osc.frequency.exponentialRampToValueAtTime(kind === 'ward' ? 660 : 390, t + 0.15);
    gain.gain.setValueAtTime(0.08, t);
    gain.gain.exponentialRampToValueAtTime(0.001, t + 0.18);
    osc.start(t);
    osc.stop(t + 0.2);
  } else if (kind === 'result') {
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(220, t);
    osc.frequency.exponentialRampToValueAtTime(146.8, t + 0.45);
    gain.gain.setValueAtTime(0.1, t);
    gain.gain.exponentialRampToValueAtTime(0.001, t + 0.5);
    osc.start(t);
    osc.stop(t + 0.52);
  } else if (kind === 'watcher') {
    osc.type = 'sine';
    osc.frequency.setValueAtTime(190, t);
    osc.frequency.exponentialRampToValueAtTime(920, t + 0.35);
    gain.gain.setValueAtTime(0.02, t);
    gain.gain.linearRampToValueAtTime(0.16, t + 0.28);
    gain.gain.exponentialRampToValueAtTime(0.001, t + 0.55);
    osc.start(t);
    osc.stop(t + 0.58);
  } else if (kind === 'visitor') {
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(110, t);
    osc.frequency.exponentialRampToValueAtTime(42, t + 0.32);
    gain.gain.setValueAtTime(0.18, t);
    gain.gain.exponentialRampToValueAtTime(0.001, t + 0.38);
    osc.start(t);
    osc.stop(t + 0.4);
  }
}

let gpTimer: number | null = null;
let gpGain: GainNode | null = null;
let gpOsc: OscillatorNode | null = null;

export function startGameplayLoop(): void {
  if (gpOsc || useMusicStore.getState().muted) return;
  const ac = getCtx();
  if (!ac) return;
  const osc = ac.createOscillator();
  const gain = ac.createGain();
  osc.type = 'triangle';
  osc.frequency.value = 55; // low A1 rhythmic drone
  gain.gain.setValueAtTime(0.0001, ac.currentTime);
  gain.gain.linearRampToValueAtTime(0.045, ac.currentTime + 0.5); // 500ms fade-in
  osc.connect(gain);
  gain.connect(ac.destination);
  osc.start();
  gpOsc = osc;
  gpGain = gain;
  gpTimer = window.setInterval(() => {
    if (!ctx || !gpOsc) return;
    const now = ctx.currentTime;
    gpOsc.frequency.setValueAtTime(55, now);
    gpOsc.frequency.setValueAtTime(58.27, now + 0.25);
  }, 500);
}

export function stopGameplayLoop(): void {
  if (gpTimer !== null) {
    clearInterval(gpTimer);
    gpTimer = null;
  }
  if (gpGain && ctx) {
    try {
      gpGain.gain.linearRampToValueAtTime(0.0001, ctx.currentTime + 0.35);
    } catch {
      /* ignore */
    }
  }
  const osc = gpOsc;
  gpOsc = null;
  gpGain = null;
  if (osc) {
    setTimeout(() => {
      try {
        osc.stop();
        osc.disconnect();
      } catch {
        /* ignore */
      }
    }, 380);
  }
}
