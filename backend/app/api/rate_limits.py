"""In-memory per-Network_Address limiter store (single process, no Redis).

Registration attempts and invalid-token attempts are counted separately
(Req 35.6). State is a ``FixedWindowCounterState`` per ``(kind, address)``.
Stale entries are swept periodically so memory stays bounded.
"""

from __future__ import annotations

import time
from typing import Callable

from app.domain.rate_limit import FixedWindowCounterState, try_increment

REGISTRATION = "registration"
INVALID_TOKEN = "invalid_token"

_SWEEP_INTERVAL_SECONDS = 30.0
_SWEEP_SIZE_THRESHOLD = 10_000


class AddressRateLimiter:
    def __init__(self, clock: Callable[[], float] = time.monotonic) -> None:
        self._clock = clock
        self._states: dict[tuple[str, str], tuple[FixedWindowCounterState, float]] = {}
        self._last_sweep = clock()

    def hit(self, kind: str, address: str, window_seconds: float, limit: int) -> bool:
        """Count one attempt. Returns False when the limit is exceeded in this window."""
        now = self._clock()
        self._maybe_sweep(now)
        key = (kind, address)
        state = self._states.get(key, (FixedWindowCounterState(now), window_seconds))[0]
        accepted, new_state = try_increment(state, now, window_seconds, limit)
        self._states[key] = (new_state, window_seconds)
        return accepted

    def _maybe_sweep(self, now: float) -> None:
        if (
            now - self._last_sweep < _SWEEP_INTERVAL_SECONDS
            and len(self._states) < _SWEEP_SIZE_THRESHOLD
        ):
            return
        self._last_sweep = now
        stale = [k for k, (s, w) in self._states.items() if now >= s.window_start + w]
        for k in stale:
            del self._states[k]

    def __len__(self) -> int:
        return len(self._states)
