// Feature: hextype-mvp, Property 46: Reconciliation always converges to the authoritative buffer (frontend)
// Compact-ack model (Req 43.16, 43.17, 36.14).
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  applyResync,
  buffersEqual,
  predictBuffer,
  reconcileAck,
  reconcileRejection,
  type PendingKeystroke,
} from '../../src/realtime/reconciliation';
import type { KeystrokeAck, KeystrokeRejection, TypedBuffer, TypedEntry } from '../../src/types/domain';
import { summaryOf } from '../helpers/bufferSummary';

const PASSAGE_LEN = 300;
const PASSAGE = 'abcdefghij'.repeat(PASSAGE_LEN / 10);

const entry: fc.Arbitrary<TypedEntry> = fc.oneof(
  { weight: 5, arbitrary: fc.constantFrom('a', 'b', 'c', 'x', 'y').map((c): TypedEntry => ({ c })) },
  { weight: 1, arbitrary: fc.constant<TypedEntry>({ c: null, phantom: true }) },
);
const key = fc.oneof(
  { weight: 4, arbitrary: fc.constantFrom('a', 'b', 'c', 'x', 'y') },
  { weight: 1, arbitrary: fc.constant('BACKSPACE') },
);

/** Random server-side edit of the buffer the client predicted. */
const edit = (len: number): fc.Arbitrary<(b: TypedBuffer) => TypedBuffer> =>
  fc.oneof(
    fc.constant((b: TypedBuffer) => b),
    fc.tuple(fc.nat(Math.max(0, len)), entry).map(([i, e]) => (b: TypedBuffer) => {
      if (b.length === 0) return b;
      const out = b.slice();
      out[i % b.length] = e; // replace (same length, content differs)
      return out;
    }),
    entry.map((e) => (b: TypedBuffer) => (b.length < PASSAGE_LEN ? [...b, e] : b)),
    fc.constant((b: TypedBuffer) => b.slice(0, -1)),
  );

const scenario = fc
  .tuple(
    fc.array(entry, { maxLength: 120 }),
    fc.array(key, { minLength: 1, maxLength: 8 }),
  )
  .chain(([confirmed, keys]) =>
    fc.tuple(
      fc.constant(confirmed),
      fc.constant(keys),
      fc.integer({ min: 1, max: keys.length }),
      edit(confirmed.length + keys.length),
      fc.boolean(),
    ),
  );

function pendingOf(keys: string[]): PendingKeystroke[] {
  return keys.map((k, i) => ({ eventId: `e${i + 1}`, sequenceNumber: i + 1, key: k }));
}

describe('Property 46: reconciliation converges to the authoritative buffer', () => {
  it('ack: never silently keeps a wrong buffer; resync (when asked) yields exactly the server buffer', () => {
    fc.assert(
      fc.property(scenario, ([confirmed, keys, ackedSeq, mutate]) => {
        const pending = pendingOf(keys);
        const upTo = pending.filter((p) => p.sequenceNumber <= ackedSeq);
        const server = mutate(predictBuffer(confirmed, upTo, PASSAGE));
        const ack: KeystrokeAck = {
          event_id: `e${ackedSeq}`,
          sequence_number: ackedSeq,
          outcome: 'APPLIED',
          ...summaryOf(server),
          correct_prefix_len: 0,
          armed_character: null,
          last_consumed_sequence: ackedSeq,
        };
        const r = reconcileAck({ confirmed, pending }, PASSAGE, ack);
        // Later keystrokes stay pending until individually resolved.
        expect(r.pending.map((p) => p.sequenceNumber)).toEqual(
          pending.filter((p) => p.sequenceNumber > ackedSeq).map((p) => p.sequenceNumber),
        );
        if (!r.needsResync) {
          expect(buffersEqual(r.confirmed, server)).toBe(true);
        } else {
          const after = applyResync({ confirmed: r.confirmed, crcs: r.crcs, pending: r.pending }, PASSAGE, server);
          expect(buffersEqual(after.confirmed, server)).toBe(true);
          expect(after.pending).toEqual([]);
        }
        // Whatever happened, a replacement is reported iff the prediction differed.
        const predicted = predictBuffer(confirmed, upTo, PASSAGE);
        if (buffersEqual(predicted, server)) {
          expect(r.replaced).toBe(false);
          expect(r.needsResync).toBe(false);
        } else {
          expect(r.replaced).toBe(true);
        }
      }),
      { numRuns: 300 },
    );
  });

  it('rejection with a summary behaves like an ack as of last_consumed_sequence; without one it requests resync', () => {
    fc.assert(
      fc.property(scenario, ([confirmed, keys, rejectedSeq, mutate, withSummary]) => {
        const pending = pendingOf(keys);
        const rejected = pending[rejectedSeq - 1];
        const last = rejectedSeq - 1; // non-consuming rejection
        const others = pending.filter((p) => p !== rejected);
        const server = mutate(predictBuffer(confirmed, others.filter((p) => p.sequenceNumber <= last), PASSAGE));
        const rej: KeystrokeRejection = {
          event_id: rejected.eventId,
          sequence_number: rejected.sequenceNumber,
          reason: 'SEQUENCE_GAP',
          last_consumed_sequence: last,
          ...(withSummary ? summaryOf(server) : {}),
        };
        const r = reconcileRejection({ confirmed, pending }, PASSAGE, rej);
        expect(r.pending.every((p) => p.eventId !== rejected.eventId)).toBe(true);
        if (!withSummary) {
          expect(r.needsResync).toBe(true);
        } else if (!r.needsResync) {
          expect(buffersEqual(r.confirmed, server)).toBe(true);
        } else {
          expect(buffersEqual(applyResync(r, PASSAGE, server).confirmed, server)).toBe(true);
        }
      }),
      { numRuns: 300 },
    );
  });
});
