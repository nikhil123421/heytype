import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import ThemedError from '../../src/components/common/ThemedError';
import {
  ERROR_CODES,
  GENERIC_ERROR_COPY,
  getErrorCopy,
} from '../../src/components/common/errorCopy';
import type {
  ActivationRejectionReason,
  RejectionReason,
  RoomErrorCode,
} from '../../src/types/domain';

afterEach(cleanup);

const rejections: RejectionReason[] = [
  'NOT_MEMBER', 'WRONG_MATCH', 'MATCH_CLOSED', 'NOT_RACING', 'PLAYER_FINISHED', 'PLAYER_DNF',
  'DUPLICATE_EVENT', 'STALE_SEQUENCE', 'SEQUENCE_GAP', 'INVALID_KEY', 'RATE_LIMITED',
];
const activations: ActivationRejectionReason[] = [
  'NOT_MEMBER', 'WRONG_MATCH', 'MATCH_CLOSED', 'DUPLICATE_REQUEST', 'RATE_LIMITED', 'INVALID_POWER',
  'NOT_RACING', 'CASTER_FINISHED', 'CASTER_DNF', 'INVALID_TARGET', 'TARGET_UNAVAILABLE', 'COOLDOWN',
  'NO_CHARGE', 'ALREADY_ACTIVE', 'NOT_IN_LOADOUT', 'NO_ACTIVE_CURSE',
];
const rooms: RoomErrorCode[] = [
  'room_not_found', 'room_full', 'match_in_progress', 'already_in_room', 'not_a_member',
  'invalid_room_state', 'cannot_start_countdown', 'rate_limited', 'room_error',
];
const others = [
  'unauthorized', 'not_authenticated', 'invalid_username', 'username_taken', 'validation_error',
  'invalid_payload', 'unknown_event', 'internal_error', 'event_budget_exceeded', 'network_error',
  'timeout', 'in_match', 'insufficient_balance', 'invalid_purchase_id', 'invalid_purchase_request',
  'inventory_cap_exceeded', 'purchase_id_conflict', 'purchase_error', 'player_not_found',
  'room_lost', 'removed_from_room', 'already_searching', 'search_lost', 'not_searching', 'opponent_left', 'not_found', 'method_not_allowed', 'unavailable',
  'loadout_invalid', 'not_in_lobby',
];

describe('errorCopy', () => {
  it('covers every known code with what-went-wrong and what-to-do text', () => {
    for (const code of [...rejections, ...activations, ...rooms, ...others]) {
      const c = getErrorCopy(code);
      expect(c, code).not.toBe(GENERIC_ERROR_COPY);
      expect(c.title.length, code).toBeGreaterThan(5);
      expect(c.action.length, code).toBeGreaterThan(5);
    }
    expect(ERROR_CODES.length).toBeGreaterThan(40);
  });

  it('MATCH_CLOSED after the deadline is in the Machine voice and names the deadline', () => {
    const c = getErrorCopy('MATCH_CLOSED');
    expect(c.title).toMatch(/page is closed/i);
    expect(c.title).toMatch(/deadline/i);
    expect(getErrorCopy('match_closed')).toBe(c);
  });

  it('falls back to generic copy for unknown or missing codes', () => {
    expect(getErrorCopy('totally_new')).toBe(GENERIC_ERROR_COPY);
    expect(getErrorCopy(null)).toBe(GENERIC_ERROR_COPY);
  });
});

describe('ThemedError', () => {
  it('renders title and next step', () => {
    render(<ThemedError code="room_full" />);
    const alert = screen.getByRole('alert');
    expect(alert).toHaveTextContent(getErrorCopy('room_full').title);
    expect(alert).toHaveTextContent(getErrorCopy('room_full').action);
  });

  it('renders the generic message for an unknown code', () => {
    render(<ThemedError code="nope" />);
    expect(screen.getByRole('alert')).toHaveTextContent(GENERIC_ERROR_COPY.title);
  });
});
