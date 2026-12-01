"""Pure rate limiters (Requirements 37, 40).

No I/O and no clock reads: every function takes ``now``, a monotonic float
in seconds supplied by the caller. States are frozen dataclasses, so a state
can be stored and reused unchanged across reconnections (Req 37.1).

Float safety: token counts are floats. A token is available when
``tokens >= 1 - EPSILON`` (EPSILON = 1e-9), so accumulated rounding error
from refill arithmetic can never reject a token that is owed (for example
the 45th of a 45-token burst). When a token is taken the count is clamped
at zero.

Consecutive over-budget windows (Req 40.3) and consecutive RATE_LIMITED
seconds (Req 37.9) are not part of the design interface. Callers derive them
from the ``accepted`` flag: keep one FixedWindowCounterState per identity,
note whether any request was rejected in a window, and count consecutive
windows (``window_start`` changes tell the caller a new window began).
"""

from __future__ import annotations

import math
from dataclasses import dataclass

EPSILON = 1e-9


@dataclass(frozen=True)
class TokenBucketState:
    """Token bucket snapshot: ``tokens`` available at monotonic ``last_refill``."""

    tokens: float
    last_refill: float  # monotonic seconds

    @classmethod
    def full(cls, capacity: float, now: float) -> "TokenBucketState":
        """A bucket that starts full at ``now`` (Req 37.1)."""
        return cls(tokens=float(capacity), last_refill=now)


def refill(
    state: TokenBucketState, now: float, rate_per_sec: float, capacity: float
) -> TokenBucketState:
    """Add ``rate_per_sec * elapsed`` tokens, capped at ``capacity``.

    If ``now`` is earlier than ``last_refill`` (non-monotonic input) no
    tokens are added and ``last_refill`` is left unchanged.
    """
    elapsed = now - state.last_refill
    if elapsed <= 0:
        return TokenBucketState(min(state.tokens, float(capacity)), state.last_refill)
    tokens = min(float(capacity), state.tokens + elapsed * rate_per_sec)
    return TokenBucketState(tokens, now)


def try_consume(
    state: TokenBucketState, now: float, rate_per_sec: float, capacity: float
) -> tuple[bool, TokenBucketState]:
    """Refill, then remove exactly one token if one is available.

    Returns ``(accepted, new_state)``. On rejection the refilled state is
    returned and no token is removed.
    """
    refilled = refill(state, now, rate_per_sec, capacity)
    if refilled.tokens >= 1.0 - EPSILON:
        return True, TokenBucketState(max(0.0, refilled.tokens - 1.0), refilled.last_refill)
    return False, refilled


@dataclass(frozen=True)
class FixedWindowCounterState:
    """Count of accepted requests in the window starting at ``window_start``."""

    window_start: float
    count: int = 0


def try_increment(
    state: FixedWindowCounterState, now: float, window_seconds: float, limit: int
) -> tuple[bool, FixedWindowCounterState]:
    """Accept a request if fewer than ``limit`` were accepted in the current window.

    Windows are aligned to ``window_start`` (multiples of ``window_seconds``
    after it). When ``now`` passes the end of the window, the window start
    advances by whole windows and the count resets. A ``now`` earlier than
    ``window_start`` is treated as part of the current window. Rejected
    requests are not counted.
    """
    start = state.window_start
    count = state.count
    if now >= start + window_seconds:
        start = start + math.floor((now - start) / window_seconds) * window_seconds
        count = 0
    if count < limit:
        return True, FixedWindowCounterState(start, count + 1)
    return False, FixedWindowCounterState(start, count)
