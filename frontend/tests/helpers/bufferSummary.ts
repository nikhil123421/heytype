import { bufferDigest } from '../../src/realtime/bufferDigest';
import type { BufferSummary, TypedBuffer } from '../../src/types/domain';

/** Compact summary the server would send for `buffer` (Req 43.16). */
export function summaryOf(buffer: TypedBuffer): BufferSummary {
  return {
    buffer_length: buffer.length,
    tail: buffer.slice(-64),
    buffer_digest: bufferDigest(buffer),
  };
}
