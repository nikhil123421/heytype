import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  EVENT_ID_PATTERN,
  SequenceTracker,
  type KeystrokeToSend,
} from '../../src/realtime/sequenceTracker';
import type { RejectionReason } from '../../src/types/domain';

function setup(connectionId = 'c1') {
  const sent: KeystrokeToSend[] = [];
  const resync = vi.fn();
  let n = 0;
  const t = new SequenceTracker({
    send: (k) => sent.push(k),
    requestResync: resync,
    connectionId,
    generateId: () => `ev-${++n}`,
  });
  t.onMatchStarted('m1');
  return { t, sent, resync };
}

const rej = (
  event_id: string,
  reason: RejectionReason,
  last: number,
  extra: Record<string, unknown> = {},
) => ({ event_id, reason, last_consumed_sequence: last, ...extra });

describe('SequenceTracker', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('starts at 1, increments, and uses a new valid Event_Id per press', () => {
    const { t, sent } = setup();
    t.next('a');
    t.next('b');
    t.next('BACKSPACE');
    expect(sent.map((s) => s.sequence_number)).toEqual([1, 2, 3]);
    expect(new Set(sent.map((s) => s.event_id)).size).toBe(3);
    expect(sent.every((s) => s.match_id === 'm1')).toBe(true);
    expect(t.pending().map((p) => p.key)).toEqual(['a', 'b', 'BACKSPACE']);
  });

  it('default generator yields backend-valid Event_Ids', () => {
    const sent: KeystrokeToSend[] = [];
    const t = new SequenceTracker({ send: (k) => sent.push(k), requestResync: () => {} });
    t.onMatchStarted('m1');
    t.next('a');
    expect(EVENT_ID_PATTERN.test(sent[0].event_id)).toBe(true);
  });

  it('returns null without an active match and restarts at 1 on a new match', () => {
    const sent: KeystrokeToSend[] = [];
    const t = new SequenceTracker({ send: (k) => sent.push(k), requestResync: () => {} });
    expect(t.next('a')).toBeNull();
    t.onMatchStarted('m1');
    t.next('a');
    t.onMatchStarted('m2');
    expect(t.pending()).toEqual([]);
    expect(t.next('b')?.sequence_number).toBe(1);
    expect(sent[1].match_id).toBe('m2');
  });

  it('retransmits once after 1 s with the same ids', () => {
    const { t, sent } = setup();
    t.next('a');
    vi.advanceTimersByTime(999);
    expect(sent).toHaveLength(1);
    vi.advanceTimersByTime(1);
    expect(sent).toHaveLength(2);
    expect(sent[1]).toEqual(sent[0]);
    vi.advanceTimersByTime(500);
    expect(sent).toHaveLength(2);
    expect(t.pending()[0].retransmitted).toBe(true);
  });

  it('does not retransmit once acknowledged', () => {
    const { t, sent } = setup();
    t.next('a');
    t.onAck({ event_id: 'ev-1', last_consumed_sequence: 1 });
    vi.advanceTimersByTime(5000);
    expect(sent).toHaveLength(1);
    expect(t.pending()).toEqual([]);
  });

  it('does not retransmit after a reconnect', () => {
    const { t, sent, resync } = setup();
    t.next('a');
    t.onReconnect(0, 'c2');
    vi.advanceTimersByTime(5000);
    expect(sent).toHaveLength(1);
    expect(resync).not.toHaveBeenCalled();
  });

  it('does not retransmit after a SEQUENCE_GAP rejection', () => {
    const { t, sent } = setup();
    t.next('a');
    t.next('b');
    t.next('c');
    t.onRejection(rej('ev-1', 'SEQUENCE_GAP', 0, { expected_sequence: 1 }));
    vi.advanceTimersByTime(5000);
    expect(sent).toHaveLength(3);
  });

  it('does not retransmit after a resync was requested', () => {
    const { t, sent, resync } = setup();
    t.next('a');
    vi.advanceTimersByTime(1000); // retransmission
    vi.advanceTimersByTime(1000); // 2 s
    expect(resync).toHaveBeenCalledTimes(1);
    t.next('b');
    vi.advanceTimersByTime(1000);
    expect(sent.filter((s) => s.key === 'b')).toHaveLength(1);
  });

  it('requests a resync once after 2 s without a response', () => {
    const { t, resync } = setup();
    t.next('a');
    t.next('b');
    vi.advanceTimersByTime(1999);
    expect(resync).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(resync).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(10000);
    expect(resync).toHaveBeenCalledTimes(1);
    expect(t.resyncPending).toBe(true);
  });

  it('resync answer discards pending and continues at last+1', () => {
    const { t, sent, resync } = setup();
    t.next('a');
    t.next('b');
    vi.advanceTimersByTime(2000);
    t.onResync(1);
    expect(t.pending()).toEqual([]);
    expect(t.resyncPending).toBe(false);
    const k = t.next('c')!;
    expect(k.sequence_number).toBe(2);
    expect(k.event_id).not.toBe(sent[0].event_id);
    vi.advanceTimersByTime(1000); // fresh retransmission allowed again
    expect(sent.filter((s) => s.key === 'c')).toHaveLength(2);
    expect(resync).toHaveBeenCalledTimes(1);
  });

  describe('rejection continuation', () => {
    const discarding: RejectionReason[] = [
      'NOT_MEMBER',
      'WRONG_MATCH',
      'MATCH_CLOSED',
      'NOT_RACING',
      'PLAYER_FINISHED',
      'PLAYER_DNF',
    ];
    it.each(discarding)('%s: no retransmit, discard >= expected, reuse seq with new id', (reason) => {
      const { t, sent } = setup();
      t.next('a'); // 1
      t.onAck({ event_id: 'ev-1', last_consumed_sequence: 1 });
      t.next('b'); // 2
      t.next('c'); // 3
      t.onRejection(rej('ev-2', reason, 1));
      expect(t.pending()).toEqual([]); // 3 discarded too
      vi.advanceTimersByTime(5000);
      expect(sent).toHaveLength(3);
      const k = t.next('d')!;
      expect(k.sequence_number).toBe(2);
      expect(k.event_id).toBe('ev-4');
    });

    it('SEQUENCE_GAP uses expected_sequence from the payload', () => {
      const { t } = setup();
      t.next('a'); // 1
      t.next('b'); // 2
      t.next('c'); // 3
      t.onRejection(rej('ev-3', 'SEQUENCE_GAP', 0, { expected_sequence: 1 }));
      expect(t.pending()).toEqual([]);
      expect(t.next('d')!.sequence_number).toBe(1);
    });

    it('NOT_RACING just before the start reuses the seq with a new Event_Id (36.19)', () => {
      const { t, sent } = setup();
      t.next('a');
      t.onRejection(rej('ev-1', 'NOT_RACING', 0));
      const k = t.next('a')!;
      expect(k.sequence_number).toBe(1);
      expect(k.event_id).not.toBe(sent[0].event_id);
    });

    it.each(['INVALID_KEY', 'RATE_LIMITED'] as RejectionReason[])(
      '%s consumes the seq and continues at last+1',
      (reason) => {
        const { t, sent } = setup();
        t.next('a'); // 1
        t.next('b'); // 2
        t.onRejection(rej('ev-1', reason, 1));
        expect(t.pending().map((p) => p.sequence_number)).toEqual([2]);
        expect(t.next('c')!.sequence_number).toBe(3);
        vi.advanceTimersByTime(1000);
        expect(sent.length).toBeGreaterThan(3); // 'b' still retransmittable
      },
    );

    it('STALE_SEQUENCE continues from last consumed + 1', () => {
      const { t } = setup();
      t.next('a'); // 1
      t.onRejection(rej('ev-1', 'STALE_SEQUENCE', 5));
      expect(t.lastConsumedSequence).toBe(5);
      expect(t.next('b')!.sequence_number).toBe(6);
    });

    it('DUPLICATE_EVENT is treated as the acknowledgement', () => {
      const { t, sent } = setup();
      t.next('a');
      t.onRejection(rej('ev-1', 'DUPLICATE_EVENT', 1));
      expect(t.pending()).toEqual([]);
      vi.advanceTimersByTime(5000);
      expect(sent).toHaveLength(1);
      expect(t.next('b')!.sequence_number).toBe(2);
    });
  });

  it('event_budget_exceeded: not applied, continue from last consumed + 1', () => {
    const { t, sent } = setup();
    t.next('a'); // 1
    t.onAck({ event_id: 'ev-1', last_consumed_sequence: 1 });
    t.next('b'); // 2 dropped
    t.next('c'); // 3 dropped
    t.onEventBudgetExceeded();
    expect(t.pending()).toEqual([]);
    vi.advanceTimersByTime(5000);
    expect(sent).toHaveLength(3);
    const k = t.next('d')!;
    expect(k.sequence_number).toBe(2);
    expect(k.event_id).toBe('ev-4');
  });

  it('reconnect discards pending and continues at last+1 on the new connection', () => {
    const { t, sent } = setup();
    t.next('a');
    t.next('b');
    t.onReconnect(1, 'c2');
    expect(t.pending()).toEqual([]);
    const k = t.next('c')!;
    expect(k.sequence_number).toBe(2);
    vi.advanceTimersByTime(1000); // new connection may retransmit its own keys once
    expect(sent.filter((s) => s.key === 'c')).toHaveLength(2);
    expect(sent.filter((s) => s.key === 'a')).toHaveLength(1);
  });
});
