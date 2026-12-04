/**
 * Compatibility re-export: the error copy now lives in the copy module (Req 46.9).
 * New code should import from `../../copy`.
 */
export {
  ERROR_CODES,
  ERROR_COPY,
  GENERIC_ERROR_COPY,
  getErrorCopy,
  type ErrorCopy,
} from '../../copy/errors';
