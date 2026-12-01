/**
 * Clock offset estimation (Req 7.8, used by 7.2 and 17.2).
 *
 * offset = serverTime - clientTime, so serverNow = clientNow + offset.
 * The offset of the sample with the median round-trip time is used.
 * Server timestamps stay authoritative for all outcomes.
 */

export const MIN_SAMPLES = 5;
export const DEFAULT_SAMPLE_COUNT = 5;
export const RESYNC_INTERVAL_MS = 30_000;

export interface ClockSample {
  clientSendMs: number;
  serverTimeMs: number;
  clientReceiveMs: number;
}

export function rttMs(s: ClockSample): number {
  return s.clientReceiveMs - s.clientSendMs;
}

/** Offset assuming the server stamped the reply at the midpoint of the round trip. */
export function sampleOffsetMs(s: ClockSample): number {
  return s.serverTimeMs - (s.clientSendMs + rttMs(s) / 2);
}

/**
 * Offset of the median-RTT sample, or null when fewer than MIN_SAMPLES.
 * For an even count the LOWER median (index n/2 - 1 of the RTT-sorted list) is
 * used. Ties in RTT are broken by original order (stable sort).
 */
export function chooseOffset(samples: readonly ClockSample[]): number | null {
  if (samples.length < MIN_SAMPLES) return null;
  const sorted = samples
    .map((s, i) => ({ s, i, rtt: rttMs(s) }))
    .sort((a, b) => a.rtt - b.rtt || a.i - b.i);
  const idx = Math.ceil(sorted.length / 2) - 1;
  return sampleOffsetMs(sorted[idx].s);
}

/** Estimated server time for a client clock reading. */
export function serverNowMs(clientNowMs: number, offsetMs: number): number {
  return clientNowMs + offsetMs;
}

/** Convert a server timestamp to the client clock (countdowns, effect expiry). */
export function toClientMs(serverMs: number, offsetMs: number): number {
  return serverMs - offsetMs;
}

export interface ClockSyncDeps {
  /** Performs one round trip and resolves with the server time in epoch ms. */
  ping: () => Promise<number>;
  /** Client clock in ms. */
  now: () => number;
  sampleCount?: number;
}

/** Collects samples sequentially and returns the chosen offset. */
export async function measureOffset(deps: ClockSyncDeps): Promise<number> {
  const count = Math.max(deps.sampleCount ?? DEFAULT_SAMPLE_COUNT, MIN_SAMPLES);
  const samples: ClockSample[] = [];
  for (let i = 0; i < count; i++) {
    const clientSendMs = deps.now();
    const serverTimeMs = await deps.ping();
    const clientReceiveMs = deps.now();
    samples.push({ clientSendMs, serverTimeMs, clientReceiveMs });
  }
  const offset = chooseOffset(samples);
  if (offset === null) throw new Error("not enough clock samples");
  return offset;
}

export interface TimerApi {
  setInterval: (fn: () => void, ms: number) => unknown;
  clearInterval: (handle: unknown) => void;
}

export interface ClockSyncSessionOptions extends ClockSyncDeps {
  onOffset: (offsetMs: number) => void;
  onError?: (err: unknown) => void;
  intervalMs?: number;
  timers?: TimerApi;
}

/** Measures once on start() and then every 30 s until stop(). */
export class ClockSyncSession {
  private handle: unknown = null;
  private running = false;
  private inFlight = false;
  private readonly opts: ClockSyncSessionOptions;

  constructor(opts: ClockSyncSessionOptions) {
    this.opts = opts;
  }

  get isRunning(): boolean {
    return this.running;
  }

  start(): void {
    if (this.running) return;
    this.running = true;
    const timers: TimerApi = this.opts.timers ?? {
      setInterval: (fn, ms) => globalThis.setInterval(fn, ms),
      clearInterval: (h) => globalThis.clearInterval(h as number),
    };
    void this.measure();
    this.handle = timers.setInterval(() => void this.measure(), this.opts.intervalMs ?? RESYNC_INTERVAL_MS);
  }

  stop(): void {
    if (!this.running) return;
    this.running = false;
    const timers = this.opts.timers;
    if (timers) timers.clearInterval(this.handle);
    else globalThis.clearInterval(this.handle as number);
    this.handle = null;
  }

  /** One measurement round; overlapping rounds are skipped. */
  async measure(): Promise<number | null> {
    if (this.inFlight) return null;
    this.inFlight = true;
    try {
      const offset = await measureOffset(this.opts);
      if (this.running) this.opts.onOffset(offset);
      return offset;
    } catch (err) {
      this.opts.onError?.(err);
      return null;
    } finally {
      this.inFlight = false;
    }
  }
}
