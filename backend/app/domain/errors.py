"""Rejection reasons and domain exceptions (pure, no I/O)."""

from __future__ import annotations

from enum import Enum


class RejectionReason(str, Enum):
    """Reason a Keystroke is rejected (Requirement 36.11)."""

    NOT_MEMBER = "NOT_MEMBER"
    WRONG_MATCH = "WRONG_MATCH"
    MATCH_CLOSED = "MATCH_CLOSED"
    NOT_RACING = "NOT_RACING"
    PLAYER_FINISHED = "PLAYER_FINISHED"
    PLAYER_DNF = "PLAYER_DNF"
    DUPLICATE_EVENT = "DUPLICATE_EVENT"
    STALE_SEQUENCE = "STALE_SEQUENCE"
    SEQUENCE_GAP = "SEQUENCE_GAP"
    INVALID_KEY = "INVALID_KEY"
    RATE_LIMITED = "RATE_LIMITED"


class ActivationRejectionReason(str, Enum):
    """Reason a Power activation is rejected (Requirement 15.2)."""

    NOT_MEMBER = "NOT_MEMBER"
    WRONG_MATCH = "WRONG_MATCH"
    MATCH_CLOSED = "MATCH_CLOSED"
    DUPLICATE_REQUEST = "DUPLICATE_REQUEST"
    RATE_LIMITED = "RATE_LIMITED"
    INVALID_POWER = "INVALID_POWER"
    NOT_RACING = "NOT_RACING"
    CASTER_FINISHED = "CASTER_FINISHED"
    CASTER_DNF = "CASTER_DNF"
    INVALID_TARGET = "INVALID_TARGET"
    TARGET_UNAVAILABLE = "TARGET_UNAVAILABLE"
    COOLDOWN = "COOLDOWN"
    NO_CHARGE = "NO_CHARGE"
    ALREADY_ACTIVE = "ALREADY_ACTIVE"
    # Requirement 45.14: check (e2) and check (l).
    NOT_IN_LOADOUT = "NOT_IN_LOADOUT"
    NO_ACTIVE_CURSE = "NO_ACTIVE_CURSE"


class DomainError(Exception):
    """Base class for domain-level errors."""


class KeystrokeRejected(DomainError):
    """Raised when a Keystroke is rejected with a specific reason."""

    def __init__(self, reason: RejectionReason) -> None:
        super().__init__(reason.value)
        self.reason = reason


class ActivationRejected(DomainError):
    """Raised when a Power activation is rejected with a specific reason."""

    def __init__(self, reason: ActivationRejectionReason) -> None:
        super().__init__(reason.value)
        self.reason = reason


class IllegalTransition(DomainError):
    """Raised for a Room_State or Match_State transition that is not legal."""

    def __init__(self, current: str, requested: str) -> None:
        super().__init__(f"illegal transition {current} -> {requested}")
        self.current = current
        self.requested = requested
