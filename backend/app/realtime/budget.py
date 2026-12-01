"""Per-connection Event_Budget (Req 40.1-40.3). Pure counting, injected clock.

Fixed 1-second windows anchored at connection time. Every received event
counts, including ones later rejected. Events over the budget are dropped.
A connection that exceeds the budget in each of N consecutive windows is
flagged for disconnect; an isolated violation never is.
"""

from __future__ import annotations

import math
from dataclasses import dataclass

WINDOW_SECONDS = 1.0


@dataclass(frozen=True)
class BudgetVerdict:
    accepted: bool
    send_error: bool = False  # first drop in this window: emit one error
    disconnect: bool = False  # sustained abuse reached


class EventBudget:
    def __init__(self, now: float, limit: int, consecutive_limit: int) -> None:
        self.limit = limit
        self.consecutive_limit = consecutive_limit
        self._start = now
        self._count = 0
        self._exceeded = False
        self._error_sent = False
        self._streak = 0  # consecutive completed windows that were exceeded

    def _roll(self, now: float) -> None:
        if now < self._start + WINDOW_SECONDS:
            return
        windows = math.floor((now - self._start) / WINDOW_SECONDS)
        self._streak = self._streak + 1 if self._exceeded else 0
        if windows > 1:  # at least one fully quiet window in between
            self._streak = 0
        self._start += windows * WINDOW_SECONDS
        self._count = 0
        self._exceeded = False
        self._error_sent = False

    def record(self, now: float) -> BudgetVerdict:
        self._roll(now)
        self._count += 1
        if self._count <= self.limit:
            return BudgetVerdict(True)
        first = not self._exceeded
        self._exceeded = True
        send = not self._error_sent
        self._error_sent = True
        disconnect = first and self._streak + 1 >= self.consecutive_limit
        return BudgetVerdict(False, send_error=send, disconnect=disconnect)
