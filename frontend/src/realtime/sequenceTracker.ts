/**
 * Event_Id / Sequence_Number bookkeeping for outgoing Keystrokes (task 14.7).
 *
 * Framework-free. Clock, timers, id generation and the transport callbacks are
 * injected. Requirements: 14.3, 14.4, 24.7, 36.15, 36.16, 36.19, 40.8.
 */
import type {
  KeystrokeAck,
  KeystrokePayload,
  KeystrokeRejection,
  RejectionReason,
} from '../types/domain';

/** Backend Event_Id: 1-64 chars of [A-Za-z0-9_-]. A UUID satisfies this. */
export const EVENT_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;

export const RETRANSMIT_AFTER_MS = 1000;
export const RESYNC_AFTER_MS = 2000;

/** Rejections after which the next press reuses the unconsumed Sequence_Number. */
const DISCARD_REASONS: ReadonlySet<RejectionReason> = new Set<RejectionReason>([
  'NOT_MEMBER',
  'WRONG_MATCH',
  'MATCH_CLOSED',
  'NOT_RACING',
  'PLAYER_FINISHED',
  'PLAYER_DNF',
  'SEQUENCE_GAP',
]);

export type KeystrokeToSend = KeystrokePayload;

export interface PendingKeystroke {
  event_id: string;
  sequence_number: number;
  key: string;
  match_id: string;
  sent_at: number;
  retransmitted: boolean;
}

export interface SequenceTrackerOptions {
  /** Emits a Keystroke (also used for the single retransmission). */
  send: (k: KeystrokeToSend) => void;
  requestResync: () => void;
  /** Id of the current Realtime_Channel connection. */
  connectionId?: string;
  now?: () => number;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (handle: unknown) => void;
  generateId?: () => string;
}

interface Entry extends PendingKeystroke {
  connectionId: string;
  allowRetransmit: boolean;
  timers: unknown[];
}

function defaultId(): string {
  return globalThis.crypto.randomUUID();
}

export class SequenceTracker {
  private readonly sendFn: (k: KeystrokeToSend) => void;
  private readonly resyncFn: () => void;
  private readonly now: () => number;
  private readonly setTimer: (fn: () => void, ms: number) => unknown;
  private readonly clearTimer: (h: unknown) => void;
  private readonly genId: () => string;

  private matchId: string | null = null;
  private connectionId: string;
  private lastConsumed = 0;
  private nextSeq = 1;
  private resyncRequested = false;
  private entries: Entry[] = [];

  constructor(opts: SequenceTrackerOptions) {
    this.sendFn = opts.send;
    this.resyncFn = opts.requestResync;
    this.connectionId = opts.connectionId ?? 'initial';
    this.now = opts.now ?? (() => Date.now());
    this.setTimer = opts.setTimer ?? ((fn, ms) => setTimeout(fn, ms));
    this.clearTimer =
      opts.clearTimer ?? ((h) => clearTimeout(h as ReturnType<typeof setTimeout>));
    this.genId = opts.generateId ?? defaultId;
  }

  // ------------------------------------------------------------ getters

  get currentMatchId(): string | null {
    return this.matchId;
  }
  get lastConsumedSequence(): number {
    return this.lastConsumed;
  }
  /** Sequence_Number the next physical key press will carry. */
  get nextSequenceNumber(): number {
    return this.nextSeq;
  }
  get resyncPending(): boolean {
    return this.resyncRequested;
  }
  /** Snapshot of unacknowledged Keystrokes, in send order. */
  pending(): PendingKeystroke[] {
    return this.entries.map((e) => ({
      event_id: e.event_id,
      sequence_number: e.sequence_number,
      key: e.key,
      match_id: e.match_id,
      sent_at: e.sent_at,
      retransmitted: e.retransmitted,
    }));
  }

  // ------------------------------------------------------------ sending

  /**
   * One physical key press -> exactly one Keystroke with a new Event_Id and the
   * next Sequence_Number (Req 14.3). Returns null when no Match is active.
   */
  next(key: string): KeystrokeToSend | null {
    if (this.matchId === null) return null;
    const payload: KeystrokeToSend = {
      match_id: this.matchId,
      event_id: this.genId(),
      sequence_number: this.nextSeq,
      key,
    };
    this.nextSeq += 1;
    const entry: Entry = {
      ...payload,
      sent_at: this.now(),
      retransmitted: false,
      connectionId: this.connectionId,
      allowRetransmit: !this.resyncRequested,
      timers: [],
    };
    this.entries.push(entry);
    entry.timers.push(this.setTimer(() => this.retransmit(entry), RETRANSMIT_AFTER_MS));
    entry.timers.push(this.setTimer(() => this.timeout(entry), RESYNC_AFTER_MS));
    this.sendFn(payload);
    return payload;
  }

  // ------------------------------------------------------------ responses

  onAck(ack: Pick<KeystrokeAck, 'event_id' | 'last_consumed_sequence'>): void {
    this.remove(ack.event_id);
    this.advance(ack.last_consumed_sequence);
  }

  onRejection(
    rej: Pick<
      KeystrokeRejection,
      'event_id' | 'reason' | 'last_consumed_sequence' | 'expected_sequence'
    >,
  ): void {
    this.remove(rej.event_id);
    this.advance(rej.last_consumed_sequence);

    if (rej.reason === 'DUPLICATE_EVENT') return; // acknowledgement of the original outcome
    if (!DISCARD_REASONS.has(rej.reason)) return; // INVALID_KEY, RATE_LIMITED, STALE_SEQUENCE

    const expected =
      rej.reason === 'SEQUENCE_GAP' && typeof rej.expected_sequence === 'number'
        ? rej.expected_sequence
        : this.lastConsumed + 1;
    this.discardFrom(expected);
    this.nextSeq = expected;
    if (rej.reason === 'SEQUENCE_GAP') this.freezeRetransmission();
  }

  /** `event_budget_exceeded` (Req 40.8): treat the Keystroke as not applied. */
  onEventBudgetExceeded(lastConsumed?: number): void {
    if (typeof lastConsumed === 'number') this.advance(lastConsumed);
    this.discardAll();
    this.nextSeq = this.lastConsumed + 1;
  }

  /** Authoritative resync answer (Req 36.16): drop unacked keys, continue at last+1. */
  onResync(lastConsumed: number): void {
    this.discardAll();
    this.resyncRequested = false;
    this.lastConsumed = lastConsumed;
    this.nextSeq = lastConsumed + 1;
  }

  /** New Realtime_Channel connection (Req 24.7). */
  onReconnect(lastConsumed: number, connectionId: string): void {
    this.discardAll();
    this.connectionId = connectionId;
    this.resyncRequested = false;
    this.lastConsumed = lastConsumed;
    this.nextSeq = lastConsumed + 1;
  }

  /** Sequence_Number restarts at 1 per Player per Match (Req 14.3, 36.8). */
  onMatchStarted(matchId: string): void {
    this.discardAll();
    this.matchId = matchId;
    this.resyncRequested = false;
    this.lastConsumed = 0;
    this.nextSeq = 1;
  }

  /** Stop all timers (e.g. on unmount). */
  dispose(): void {
    this.discardAll();
  }

  // ------------------------------------------------------------ internals

  private retransmit(entry: Entry): void {
    if (!this.entries.includes(entry)) return;
    if (
      entry.retransmitted ||
      !entry.allowRetransmit ||
      entry.connectionId !== this.connectionId
    ) {
      return;
    }
    entry.retransmitted = true;
    this.sendFn({
      match_id: entry.match_id,
      event_id: entry.event_id,
      sequence_number: entry.sequence_number,
      key: entry.key,
    });
  }

  private timeout(entry: Entry): void {
    if (!this.entries.includes(entry)) return;
    if (this.resyncRequested) return;
    this.resyncRequested = true;
    this.freezeRetransmission();
    this.resyncFn();
  }

  private freezeRetransmission(): void {
    for (const e of this.entries) e.allowRetransmit = false;
  }

  private advance(lastConsumed: number): void {
    if (lastConsumed > this.lastConsumed) this.lastConsumed = lastConsumed;
    if (this.nextSeq < this.lastConsumed + 1) this.nextSeq = this.lastConsumed + 1;
  }

  private remove(eventId: string): void {
    const i = this.entries.findIndex((e) => e.event_id === eventId);
    if (i < 0) return;
    this.clear(this.entries[i]);
    this.entries.splice(i, 1);
  }

  private discardFrom(seq: number): void {
    const keep: Entry[] = [];
    for (const e of this.entries) {
      if (e.sequence_number >= seq) this.clear(e);
      else keep.push(e);
    }
    this.entries = keep;
  }

  private discardAll(): void {
    for (const e of this.entries) this.clear(e);
    this.entries = [];
  }

  private clear(e: Entry): void {
    for (const t of e.timers) this.clearTimer(t);
    e.timers = [];
  }
}
