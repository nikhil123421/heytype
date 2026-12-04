"""Unit tests for app.domain.errors."""

from app.domain.errors import (
    ActivationRejected,
    ActivationRejectionReason,
    KeystrokeRejected,
    RejectionReason,
)

KEYSTROKE = {
    "NOT_MEMBER", "WRONG_MATCH", "MATCH_CLOSED", "NOT_RACING", "PLAYER_FINISHED",
    "PLAYER_DNF", "DUPLICATE_EVENT", "STALE_SEQUENCE", "SEQUENCE_GAP",
    "INVALID_KEY", "RATE_LIMITED",
}
ACTIVATION = {
    "NOT_MEMBER", "WRONG_MATCH", "MATCH_CLOSED", "DUPLICATE_REQUEST",
    "RATE_LIMITED", "INVALID_POWER", "NOT_RACING", "CASTER_FINISHED",
    "CASTER_DNF", "INVALID_TARGET", "TARGET_UNAVAILABLE", "COOLDOWN",
    "NO_CHARGE", "ALREADY_ACTIVE", "NOT_IN_LOADOUT", "NO_ACTIVE_CURSE",
}


def test_rejection_reason_complete() -> None:
    assert {r.value for r in RejectionReason} == KEYSTROKE
    assert all(r.name == r.value for r in RejectionReason)


def test_activation_rejection_reason_complete() -> None:
    assert {r.value for r in ActivationRejectionReason} == ACTIVATION
    assert all(r.name == r.value for r in ActivationRejectionReason)


def test_exceptions_carry_reason() -> None:
    e = KeystrokeRejected(RejectionReason.SEQUENCE_GAP)
    assert e.reason is RejectionReason.SEQUENCE_GAP and str(e) == "SEQUENCE_GAP"
    a = ActivationRejected(ActivationRejectionReason.COOLDOWN)
    assert a.reason is ActivationRejectionReason.COOLDOWN
