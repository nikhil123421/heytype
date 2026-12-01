import { describe, expect, it } from 'vitest';
import {
  EMPTY_CRC,
  bufferDigest,
  crcAppend,
  crcToHex,
  entryByte,
  prefixCrcs,
} from '../../src/realtime/bufferDigest';
import { reconcileAck, type PendingKeystroke } from '../../src/realtime/reconciliation';
import { summaryOf } from '../helpers/bufferSummary';
import type { TypedBuffer } from '../../src/types/domain';

const buf = (s: string): TypedBuffer => [...s].map((c) => ({ c }));
const ph = { c: null, phantom: true } as const;

/** Independent bitwise CRC-32 reference (no table, no incremental trick). */
function referenceCrc(bytes: number[]): string {
  let c = 0xffffffff;
  for (const b of bytes) {
    c ^= b;
    for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0xedb88320 : c >>> 1;
  }
  return ((c ^ 0xffffffff) >>> 0).toString(16).padStart(8, '0');
}

describe('bufferDigest', () => {
  it.each([
    ['123456789', 'cbf43926'],
    ['abc', '352441c2'],
    ['a', 'e8b7be43'],
    ['', '00000000'],
  ])('matches the backend vector for %j', (s, hex) => {
    expect(bufferDigest(buf(s))).toBe(hex);
  });

  it('encodes a Phantom_Placeholder as byte 0x00', () => {
    const b: TypedBuffer = [{ c: 'a' }, { c: 'b' }, ph];
    expect([...b].map(entryByte)).toEqual([0x61, 0x62, 0x00]);
    expect(bufferDigest(b)).toBe(referenceCrc([0x61, 0x62, 0x00]));
    expect(bufferDigest(b)).not.toBe(bufferDigest(buf('ab ')));
  });

  it('is zero-padded lowercase hex', () => {
    expect(crcToHex(0xab)).toBe('000000ab');
    expect(crcToHex(0xffffffff)).toBe('ffffffff');
  });

  it('incremental prefix CRCs equal the digest of each prefix', () => {
    const b: TypedBuffer = [...buf('hello, world'), ph, { c: 'Z' }];
    const crcs = prefixCrcs(b);
    expect(crcs).toHaveLength(b.length + 1);
    expect(crcs[0]).toBe(EMPTY_CRC);
    for (let i = 0; i <= b.length; i++) expect(crcToHex(crcs[i])).toBe(bufferDigest(b.slice(0, i)));
    expect(crcAppend(crcs[3], entryByte(b[3]))).toBe(crcs[4]);
  });
});

describe('reconciliation cost (rolling CRC)', () => {
  it('4,000 compact acks over a growing 4,000-entry buffer take well under 200 ms', () => {
    const N = 4000;
    const passage = 'a'.repeat(N);
    let state: { confirmed: TypedBuffer; crcs?: readonly number[]; pending: PendingKeystroke[] } = {
      confirmed: [],
      pending: [],
    };
    const server: TypedBuffer = [];
    let crc = EMPTY_CRC; // server-side rolling CRC
    const start = performance.now();
    for (let i = 1; i <= N; i++) {
      server.push({ c: 'a' });
      crc = crcAppend(crc, 0x61);
      const pend: PendingKeystroke = { eventId: `e${i}`, sequenceNumber: i, key: 'a' };
      const ack = {
        event_id: `e${i}`,
        sequence_number: i,
        outcome: 'APPLIED' as const,
        // server-side summary: tail is the last 64 entries; digest of the whole buffer.
        buffer_length: i,
        tail: server.slice(-64),
        buffer_digest: crcToHex(crc),
        correct_prefix_len: i,
        armed_character: null,
        last_consumed_sequence: i,
      };
      const r = reconcileAck(
        { confirmed: state.confirmed, crcs: state.crcs, pending: [pend] },
        passage,
        ack,
      );
      if (r.needsResync || r.replaced) throw new Error(`diverged at ${i}`);
      state = { confirmed: r.confirmed, crcs: r.crcs, pending: [] };
    }
    const elapsed = performance.now() - start;
    expect(state.confirmed).toHaveLength(N);
    expect(bufferDigest(state.confirmed)).toBe(summaryOf(server).buffer_digest);
    expect(elapsed).toBeLessThan(200);
  });
});
