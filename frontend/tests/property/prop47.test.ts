// Feature: hextype-mvp, Property 47: Sequence continuation never reuses a consumed number (frontend)
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { SequenceTracker } from '../../src/realtime/sequenceTracker';
import type { RejectionReason } from '../../src/types/domain';

/** Rejections that do NOT consume the Sequence_Number: the next press reuses it. */
const NON_CONSUMING: RejectionReason[] = [
  'NOT_MEMBER', 'WRONG_MATCH', 'MATCH_CLOSED', 'NOT_RACING', 'PLAYER_FINISHED', 'PLAYER_DNF', 'SEQUENCE_GAP',
];
/** Rejections after S3: the number is consumed, continue after it. */
const CONSUMING: RejectionReason[] = ['INVALID_KEY', 'RATE_LIMITED'];

function tracker() {
  let n = 0;
  const sent: { event_id: string; sequence_number: number }[] = [];
  const t = new SequenceTracker({
    send: (k) => sent.push({ event_id: k.event_id, sequence_number: k.sequence_number }),
    requestResync: () => {},
    setTimer: () => 0, // no timers: no retransmission, no resync trigger
    clearTimer: () => {},
    generateId: () => `ev${++n}`,
  });
  t.onMatchStarted('m1');
  return { t, sent };
}

describe('Property 47: sequence continuation', () => {
  it('after a non-consuming rejection the next press reuses last_consumed + 1 with a NEW Event_Id', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 30 }),
        fc.constantFrom(...NON_CONSUMING),
        (n, reason) => {
          const { t, sent } = tracker();
          for (let i = 0; i < n; i++) t.next('a');
          const rejectedSeq = 1 + Math.floor(n / 2);
          const last = rejectedSeq - 1;
          const rejected = sent[rejectedSeq - 1];
          t.onRejection({
            event_id: rejected.event_id,
            reason,
            last_consumed_sequence: last,
            expected_sequence: reason === 'SEQUENCE_GAP' ? last + 1 : undefined,
          });
          const next = t.next('b')!;
          expect(next.sequence_number).toBe(last + 1);
          expect(sent.slice(0, -1).some((s) => s.event_id === next.event_id)).toBe(false);
        },
      ),
      { numRuns: 200 },
    );
  });

  it('after a consuming rejection or an ack the next press never reuses a consumed number', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 30 }),
        fc.constantFrom<RejectionReason | 'ACK' | 'DUPLICATE_EVENT' | 'STALE_SEQUENCE'>(
          ...CONSUMING, 'ACK', 'DUPLICATE_EVENT', 'STALE_SEQUENCE',
        ),
        (n, kind) => {
          const { t, sent } = tracker();
          for (let i = 0; i < n; i++) t.next('a');
          const seq = 1 + Math.floor(n / 2);
          const target = sent[seq - 1];
          if (kind === 'ACK') t.onAck({ event_id: target.event_id, last_consumed_sequence: seq });
          else t.onRejection({ event_id: target.event_id, reason: kind, last_consumed_sequence: seq });
          const next = t.next('b')!;
          expect(next.sequence_number).toBeGreaterThan(t.lastConsumedSequence);
          expect(next.sequence_number).toBe(n + 1);
          expect(sent.slice(0, -1).some((s) => s.event_id === next.event_id)).toBe(false);
        },
      ),
      { numRuns: 200 },
    );
  });

  it('a Sequence_Number is reused only by retransmission with the identical Event_Id', () => {
    fc.assert(
      fc.property(fc.array(fc.constantFrom('a', 'b', 'BACKSPACE'), { minLength: 1, maxLength: 40 }), (keys) => {
        const { t, sent } = tracker();
        for (const k of keys) t.next(k);
        const seen = new Map<number, string>();
        for (const s of sent) {
          if (seen.has(s.sequence_number)) expect(seen.get(s.sequence_number)).toBe(s.event_id);
          seen.set(s.sequence_number, s.event_id);
        }
        expect(new Set(sent.map((s) => s.event_id)).size).toBe(sent.length);
      }),
      { numRuns: 100 },
    );
  });
});
