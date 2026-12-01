import { describe, expect, it } from "vitest";
import {
  addPending,
  applyResync,
  buffersEqual,
  predictBuffer,
  reconcileAck,
  reconcileRejection,
  type PendingKeystroke,
} from "../../src/realtime/reconciliation";
import { summaryOf } from "../helpers/bufferSummary";
import type { KeystrokeAck, KeystrokeRejection, TypedBuffer } from "../../src/types/domain";

const PASSAGE = "hello world";
const ph = { c: null, phantom: true } as const;
const buf = (s: string): TypedBuffer => [...s].map((c) => ({ c }));
const pk = (seq: number, key: string): PendingKeystroke => ({ eventId: `e${seq}`, sequenceNumber: seq, key });
const ack = (seq: number, typed_buffer: TypedBuffer): KeystrokeAck => ({
  event_id: `e${seq}`,
  sequence_number: seq,
  outcome: "APPLIED",
  ...summaryOf(typed_buffer),
  correct_prefix_len: 0,
  armed_character: null,
  last_consumed_sequence: seq,
});
const rej = (seq: number, extra: Partial<KeystrokeRejection> = {}): KeystrokeRejection => ({
  event_id: `e${seq}`,
  sequence_number: seq,
  reason: "RATE_LIMITED",
  last_consumed_sequence: seq,
  ...extra,
});

describe("predictBuffer", () => {
  it("appends chars and backspace removes one entry", () => {
    expect(predictBuffer(buf("he"), [pk(3, "l"), pk(4, "BACKSPACE"), pk(5, "y")], PASSAGE)).toEqual(buf("hey"));
  });
  it("caps at passage length and backspace on empty is a no-op", () => {
    expect(predictBuffer(buf("hello worl"), [pk(1, "d"), pk(2, "x")], PASSAGE)).toEqual(buf("hello world"));
    expect(predictBuffer([], [pk(1, "BACKSPACE")], PASSAGE)).toEqual([]);
  });
});

describe("buffersEqual", () => {
  it("distinguishes a char from a placeholder at the same length", () => {
    expect(buffersEqual(buf("a"), [ph])).toBe(false);
    expect(buffersEqual([ph], [ph])).toBe(true);
  });
});

describe("reconcileAck", () => {
  it("does not flag replacement when prediction matches", () => {
    const r = reconcileAck({ confirmed: buf("h"), pending: [pk(2, "e")] }, PASSAGE, ack(2, buf("he")));
    expect(r.replaced).toBe(false);
    expect(r.needsResync).toBe(false);
    expect(r.confirmed).toEqual(buf("he"));
    expect(r.pending).toEqual([]);
  });

  it("patches from the tail when the patched buffer's digest equals the server digest", () => {
    const r = reconcileAck({ confirmed: buf("h"), pending: [pk(2, "e")] }, PASSAGE, ack(2, buf("h")));
    expect(r.replaced).toBe(true);
    expect(r.needsResync).toBe(false);
    expect(r.displayed).toEqual(buf("h"));
  });

  it("detects a same-length difference (char vs placeholder) and patches it", () => {
    const r = reconcileAck({ confirmed: [], pending: [pk(1, "a")] }, PASSAGE, ack(1, [ph]));
    expect(r.replaced).toBe(true);
    expect(r.needsResync).toBe(false);
    expect(r.confirmed).toEqual([ph]);
  });

  it("requests resync when a difference lies outside the 64-entry tail", () => {
    const long = "x".repeat(100);
    const server = buf(long);
    server[10] = { c: "y" }; // far before the tail
    const state = { confirmed: buf(long.slice(0, 99)), pending: [pk(1, "x")] };
    const r = reconcileAck(state, long, ack(1, server));
    expect(r.needsResync).toBe(true);
    expect(r.replaced).toBe(true);
  });

  it("requests resync when the server buffer is longer than the client can patch", () => {
    const r = reconcileAck({ confirmed: [], pending: [pk(1, "a")] }, PASSAGE, ack(1, buf("a".repeat(70))));
    expect(r.needsResync).toBe(true);
  });

  it("requests resync on a wrong digest even when length and tail match", () => {
    const a = { ...ack(1, buf("a")), buffer_digest: "deadbeef" };
    const r = reconcileAck({ confirmed: [], pending: [pk(1, "a")] }, PASSAGE, a);
    expect(r.needsResync).toBe(true);
  });

  it("requests resync on a malformed tail length", () => {
    const a = { ...ack(1, buf("a")), tail: [] };
    expect(reconcileAck({ confirmed: [], pending: [pk(1, "a")] }, PASSAGE, a).needsResync).toBe(true);
  });

  it("carries prefix CRCs forward so later acks verify without rescanning", () => {
    const r1 = reconcileAck({ confirmed: [], pending: [pk(1, "h")] }, PASSAGE, ack(1, buf("h")));
    expect(r1.crcs).toHaveLength(2);
    const r2 = reconcileAck(
      { confirmed: r1.confirmed, crcs: r1.crcs, pending: [pk(2, "e"), pk(3, "BACKSPACE")] },
      PASSAGE,
      ack(3, buf("h")),
    );
    expect(r2.replaced).toBe(false);
    expect(r2.needsResync).toBe(false);
    expect(r2.confirmed).toEqual(buf("h"));
  });

  it("keeps later pending on top and removes acknowledged ones", () => {
    const r = reconcileAck(
      { confirmed: [], pending: [pk(1, "h"), pk(2, "e"), pk(3, "l")] },
      PASSAGE,
      ack(2, [ph, { c: "e" }]),
    );
    expect(r.replaced).toBe(true);
    expect(r.needsResync).toBe(false);
    expect(r.pending.map((p) => p.sequenceNumber)).toEqual([3]);
    expect(r.displayed).toEqual([ph, { c: "e" }, { c: "l" }]);
  });
});

describe("reconcileRejection", () => {
  it("compares as of last consumed sequence, excluding the rejected keystroke", () => {
    const state = { confirmed: buf("h"), pending: [pk(2, "e"), pk(3, "x")] };
    const r = reconcileRejection(state, PASSAGE, rej(3, { last_consumed_sequence: 3, ...summaryOf(buf("he")) }));
    expect(r.replaced).toBe(false);
    expect(r.confirmed).toEqual(buf("he"));
    expect(r.pending).toEqual([]);
  });

  it("replaces on difference and keeps pending above last consumed", () => {
    const state = { confirmed: buf("h"), pending: [pk(2, "e"), pk(3, "l")] };
    const r = reconcileRejection(
      state,
      PASSAGE,
      rej(2, { reason: "SEQUENCE_GAP", last_consumed_sequence: 1, ...summaryOf(buf("hx")) }),
    );
    expect(r.replaced).toBe(true);
    expect(r.confirmed).toEqual(buf("hx"));
    expect(r.pending.map((p) => p.sequenceNumber)).toEqual([3]);
    expect(r.displayed).toEqual(buf("hxl"));
  });

  it("requests resync when the rejection carries no buffer", () => {
    const state = { confirmed: buf("h"), pending: [pk(2, "e")] };
    const r = reconcileRejection(state, PASSAGE, rej(2, { reason: "NOT_RACING" }));
    expect(r.needsResync).toBe(true);
    expect(r.replaced).toBe(false);
    expect(r.confirmed).toEqual(buf("h"));
    expect(r.pending).toEqual([]);
  });
});

describe("applyResync and addPending", () => {
  it("replaces confirmed and clears pending", () => {
    const r = applyResync({ confirmed: buf("h"), pending: [pk(2, "e")] }, PASSAGE, buf("hx"));
    expect(r.confirmed).toEqual(buf("hx"));
    expect(r.pending).toEqual([]);
    expect(r.displayed).toEqual(buf("hx"));
    expect(r.replaced).toBe(true);
  });

  it("addPending shows the key optimistically without mutating input", () => {
    const state = { confirmed: buf("h"), pending: [] as PendingKeystroke[] };
    const r = addPending(state, pk(1, "e"), PASSAGE);
    expect(r.displayed).toEqual(buf("he"));
    expect(state.pending).toEqual([]);
  });
});
