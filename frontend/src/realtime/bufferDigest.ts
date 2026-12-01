/**
 * Buffer_Digest (Req 43.19, 43.20): CRC-32 (IEEE, as zlib.crc32) over one byte
 * per Typed_Buffer entry. A character is its ASCII code, a Phantom_Placeholder
 * is 0x00. CRC values here are in finalized form (like zlib.crc32(data, value)),
 * so `crcAppend(crc, byte)` extends a digest in O(1) and a stack of them
 * (`prefixCrcs`) supports append (push) and Backspace (pop).
 */
import type { TypedBuffer, TypedEntry } from '../types/domain';

/** CRC-32 of the empty buffer. */
export const EMPTY_CRC = 0;

const TABLE: Uint32Array = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0xedb88320 : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

/** Byte of one entry: ASCII code, or 0x00 for a Phantom_Placeholder. */
export function entryByte(entry: TypedEntry): number {
  return entry.c === null ? 0 : entry.c.charCodeAt(0) & 0xff;
}

/** Extend a finalized CRC-32 by one byte. */
export function crcAppend(crc: number, byte: number): number {
  const c = (crc ^ 0xffffffff) >>> 0;
  return ((TABLE[(c ^ byte) & 0xff] ^ (c >>> 8)) ^ 0xffffffff) >>> 0;
}

/** 8 lowercase hex characters, zero padded. */
export function crcToHex(crc: number): string {
  return (crc >>> 0).toString(16).padStart(8, '0');
}

/** CRC of every prefix of `buffer`: result[i] is the CRC of the first i entries (length + 1 values). */
export function prefixCrcs(buffer: readonly TypedEntry[]): number[] {
  const out: number[] = new Array(buffer.length + 1);
  out[0] = EMPTY_CRC;
  for (let i = 0; i < buffer.length; i++) out[i + 1] = crcAppend(out[i], entryByte(buffer[i]));
  return out;
}

/** Buffer_Digest of the whole buffer. */
export function bufferDigest(buffer: TypedBuffer): string {
  let crc = EMPTY_CRC;
  for (const e of buffer) crc = crcAppend(crc, entryByte(e));
  return crcToHex(crc);
}
