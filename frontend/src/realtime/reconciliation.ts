/**
 * Keystroke reconciliation (task 14.6, Req 36.14, 36.16).
 *
 * Pure functions. The client keeps a `confirmed` buffer (last authoritative
 * Typed_Buffer) plus `pending` keystrokes that have been sent but not yet
 * acknowledged. The displayed buffer is the optimistic prediction
 * confirmed + pending, using only the normal typing rules. Double Tap and
 * Phantom Fingers outcomes are unknowable to the client, so any mismatch with
 * the server is resolved by replacing the buffer with the authoritative one.
 *
 * Sequence-number continuation rules (reuse, retransmission, discard) belong
 * to sequenceTracker.ts and are intentionally not implemented here.
 */
import type {
  BufferSummary,
  KeystrokeAck,
  KeystrokeRejection,
  TypedBuffer,
  TypedEntry,
} from '../types/domain';
import { crcAppend, crcToHex, entryByte, prefixCrcs } from './bufferDigest';

/** Number of trailing entries an acknowledgement carries (Ack_Tail, Req 43.16). */
export const ACK_TAIL_LENGTH = 64;

export const BACKSPACE_KEY = 'BACKSPACE';

/** A sent, not yet acknowledged keystroke. `key` is "BACKSPACE" or one printable char. */
export interface PendingKeystroke {
  readonly eventId: string;
  readonly sequenceNumber: number;
  readonly key: string;
}

export interface ReconcileState {
  readonly confirmed: TypedBuffer;
  readonly pending: readonly PendingKeystroke[];
  /**
   * CRC-32 of every prefix of confirmed (length confirmed.length + 1).
   * Optional: computed once on demand when absent or stale, then carried
   * forward by every result so each ack costs O(pending) hashing, not O(n).
   */
  readonly crcs?: readonly number[];
}

export interface ReconcileResult {
  /** Last authoritative buffer. */
  readonly confirmed: TypedBuffer;
  /** Prefix CRCs of confirmed (see ReconcileState.crcs). */
  readonly crcs: readonly number[];
  /** Keystrokes still awaiting acknowledgement, in order. */
  readonly pending: readonly PendingKeystroke[];
  /** confirmed with the remaining pending keystrokes predicted on top. */
  readonly displayed: TypedBuffer;
  /** True when the prediction differed from the authoritative buffer. */
  readonly replaced: boolean;
  
  readonly needsResync: boolean;
}

/** Entry equality by content: a placeholder equals only another placeholder. */
export function entriesEqual(a: TypedEntry, b: TypedEntry): boolean {
  if (a.c === null || b.c === null) return a.c === null && b.c === null;
  return a.c === b.c;
}

/** Entry-by-entry content comparison, including length. */
export function buffersEqual(a: readonly TypedEntry[], b: readonly TypedEntry[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (!entriesEqual(a[i], b[i])) return false;
  }
  return true;
}

/**
 * Optimistic prediction under the normal typing rules only: a printable char
 * appends while the buffer is shorter than the passage, BACKSPACE removes one
 * entry. Anything else is ignored.
 */
export function predictBuffer(
  confirmed: readonly TypedEntry[],
  pending: readonly PendingKeystroke[],
  passage: string,
): TypedBuffer {
  const out: TypedEntry[] = confirmed.slice();
  for (const p of pending) {
    if (p.key === BACKSPACE_KEY) {
      out.pop();
    } else if (p.key.length === 1 && out.length < passage.length) {
      out.push({ c: p.key });
    }
  }
  return out;
}

function crcsOf(state: ReconcileState): readonly number[] {
  return state.crcs && state.crcs.length === state.confirmed.length + 1
    ? state.crcs
    : prefixCrcs(state.confirmed);
}

function build(
  confirmed: TypedBuffer,
  crcs: readonly number[],
  pending: readonly PendingKeystroke[],
  passage: string,
  replaced: boolean,
  needsResync: boolean,
): ReconcileResult {
  OWNED.add(confirmed);
  OWNED.add(crcs);
  let cached: TypedBuffer | undefined;
  return {
    confirmed,
    crcs,
    pending,
    // Lazy: building the displayed buffer is O(n) and not needed per ack.
    get displayed(): TypedBuffer {
      return (cached ??= predictBuffer(confirmed, pending, passage));
    },
    replaced,
    needsResync,
  };
}

/**
 * Arrays created by this module. A state whose confirmed/crcs are in this set
 * is advanced in place on the ack path (push on char, pop on Backspace), so
 * per-ack work is O(pending + tail). Foreign arrays (e.g. the store's buffer)
 * are copied once, then owned. Consequence: a ReconcileState must not be
 * reused after it has been passed to reconcileAck/reconcileRejection.
 */
const OWNED = new WeakSet<object>();

/** Displayed buffer for a state with no server message (local key press). */
export function displayedBuffer(state: ReconcileState, passage: string): TypedBuffer {
  return predictBuffer(state.confirmed, state.pending, passage);
}

/** Append a newly sent keystroke to the pending list. */
export function addPending(state: ReconcileState, keystroke: PendingKeystroke, passage: string): ReconcileResult {
  return build(state.confirmed, crcsOf(state), [...state.pending, keystroke], passage, false, false);
}

interface Predicted {
  buffer: TypedEntry[];
  crcs: number[];
}

/** predictBuffer plus the prefix CRCs, updated incrementally (push = append, pop = Backspace). */
function predictWithCrcs(
  confirmed: readonly TypedEntry[],
  crcs: readonly number[],
  pending: readonly PendingKeystroke[],
  passage: string,
): Predicted {
  const buffer = confirmed as TypedEntry[];
  const c = crcs as number[];
  for (const p of pending) {
    if (p.key === BACKSPACE_KEY) {
      if (buffer.length > 0) {
        buffer.pop();
        c.pop();
      }
    } else if (p.key.length === 1 && buffer.length < passage.length) {
      const entry: TypedEntry = { c: p.key };
      buffer.push(entry);
      c.push(crcAppend(c[c.length - 1], entryByte(entry)));
    }
  }
  return { buffer, crcs: c };
}

/**
 * Req 43.17: compare (length, Ack_Tail, Buffer_Digest) of the predicted buffer
 * with the server's summary.
 *
 * Match: the prediction is confirmed as is.
 *
 * Mismatch, safe patch (an optimisation, always verified): the server buffer
 * is `prefix + tail` where prefix is the first `buffer_length - tail.length`
 * entries. If the client holds at least that many entries, build
 * `predicted[0..k) + tail` and adopt it ONLY when the CRC-32 of that buffer
 * equals the server's digest (the CRC of the prefix is read from the
 * incrementally kept prefix CRCs, then extended over <= 64 tail bytes, O(64)).
 * Otherwise return null and the caller requests a `resync`.
 */
function verifySummary(
  pred: Predicted,
  s: BufferSummary,
): { buffer: TypedEntry[]; crcs: number[]; replaced: boolean } | null {
  const length = s.buffer_length;
  const tail = s.tail;
  if (!Array.isArray(tail) || tail.length !== Math.min(ACK_TAIL_LENGTH, length)) return null;

  const n = pred.buffer.length;
  if (n === length && crcToHex(pred.crcs[n]) === s.buffer_digest) {
    let same = true;
    for (let i = 0; i < tail.length; i++) {
      if (!entriesEqual(pred.buffer[n - tail.length + i], tail[i])) {
        same = false;
        break;
      }
    }
    if (same) return { buffer: pred.buffer, crcs: pred.crcs, replaced: false };
  }

  const k = length - tail.length;
  if (k > n) return null;
  const buffer = pred.buffer;
  const crcs = pred.crcs;
  buffer.length = k;
  crcs.length = k + 1;
  for (const e of tail) {
    buffer.push(e);
    crcs.push(crcAppend(crcs[crcs.length - 1], entryByte(e)));
  }
  if (crcToHex(crcs[crcs.length - 1]) !== s.buffer_digest) return null;
  return { buffer, crcs, replaced: true };
}

/** Shared ack / rejection path: predict as of `upToSeq`, verify, adopt or request resync. */
function settle(
  state: ReconcileState,
  passage: string,
  keystrokes: readonly PendingKeystroke[],
  upToSeq: number,
  summary: BufferSummary,
): ReconcileResult {
  const upTo = keystrokes.filter((p) => p.sequenceNumber <= upToSeq);
  const remaining = keystrokes.filter((p) => p.sequenceNumber > upToSeq);
  const crcs = crcsOf(state);
  const own = OWNED.has(state.confirmed) && OWNED.has(crcs);
  const pred = predictWithCrcs(
    own ? state.confirmed : state.confirmed.slice(),
    own ? crcs : crcs.slice(),
    upTo,
    passage,
  );
  const v = verifySummary(pred, summary);
  if (v) return build(v.buffer, v.crcs, remaining, passage, v.replaced, false);
  // Divergence that cannot be patched safely: keep the best guess and resync.
  return build(pred.buffer, pred.crcs, remaining, passage, true, true);
}

/**
 * Req 36.14 / 43.17, acknowledgement. Predicts the buffer as of the
 * acknowledged Sequence_Number and compares length, tail and digest with the
 * ack. On match the prediction becomes the confirmed buffer; a verified patch
 * is applied when possible; otherwise `needsResync` is set.
 */
export function reconcileAck(state: ReconcileState, passage: string, ack: KeystrokeAck): ReconcileResult {
  return settle(state, passage, state.pending, ack.sequence_number, ack);
}

/**
 * Req 36.14 / 43.17, rejection. The rejected keystroke is never applied. With a
 * summary, the prediction as of last_consumed_sequence is compared like an
 * ack. Without one, comparison is impossible and a resync is requested.
 * Pending keystrokes above last_consumed_sequence are returned untouched;
 * deciding whether to discard them is the sequence tracker's job.
 */
export function reconcileRejection(
  state: ReconcileState,
  passage: string,
  rejection: KeystrokeRejection,
): ReconcileResult {
  const notRejected = state.pending.filter((p) => p.eventId !== rejection.event_id);
  if (
    rejection.buffer_length === undefined ||
    rejection.tail === undefined ||
    rejection.buffer_digest === undefined
  ) {
    return build(state.confirmed, crcsOf(state), notRejected, passage, false, true);
  }
  return settle(state, passage, notRejected, rejection.last_consumed_sequence, {
    buffer_length: rejection.buffer_length,
    tail: rejection.tail,
    buffer_digest: rejection.buffer_digest,
  });
}

/** Req 36.16, resync response: adopt the authoritative (full) buffer and clear all pending keystrokes. */
export function applyResync(state: ReconcileState, passage: string, authoritative: TypedBuffer): ReconcileResult {
  const before = predictBuffer(state.confirmed, state.pending, passage);
  const confirmed = authoritative.slice();
  return build(confirmed, prefixCrcs(confirmed), [], passage, !buffersEqual(before, authoritative), false);
}