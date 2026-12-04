"""Pure FIFO matchmaking queue (Requirement 42). No I/O, no clock reads."""

from __future__ import annotations

from dataclasses import dataclass
from typing import Optional


@dataclass(frozen=True)
class QueueEntry:
    player_id: str
    username: str
    enqueued_at: float  # Game_Server_Clock (monotonic) seconds
    enqueued_wall_ms: int  # wall-clock epoch ms, for display only
    arrival_seq: int
    loadout: Optional[tuple[str, ...]] = None

    @property
    def key(self) -> tuple[float, int]:
        return (self.enqueued_at, self.arrival_seq)


class MatchmakingQueue:
    """Ordered by (enqueued_at, arrival_seq); at most one entry per player."""

    def __init__(self) -> None:
        self._entries: list[QueueEntry] = []
        self._next_seq: int = 0

    def __len__(self) -> int:
        return len(self._entries)

    def entries(self) -> tuple[QueueEntry, ...]:
        return tuple(self._entries)

    def contains(self, player_id: str) -> bool:
        return self.get(player_id) is not None

    def get(self, player_id: str) -> Optional[QueueEntry]:
        for e in self._entries:
            if e.player_id == player_id:
                return e
        return None

    def enqueue(
        self,
        player_id: str,
        username: str,
        now: float,
        wall_ms: int = 0,
        loadout: Optional[tuple[str, ...]] = None,
    ) -> QueueEntry:
        """Append an entry. Idempotent: an existing entry is returned unchanged."""
        existing = self.get(player_id)
        if existing is not None:
            return existing
        entry = QueueEntry(player_id, username, now, wall_ms, self._next_seq, loadout)
        self._next_seq += 1
        self._insert_sorted(entry)
        return entry

    def cancel(self, player_id: str) -> Optional[QueueEntry]:
        """Remove the player's entry. Idempotent: returns None when absent."""
        for i, e in enumerate(self._entries):
            if e.player_id == player_id:
                return self._entries.pop(i)
        return None

    def pop_pair(self) -> Optional[tuple[QueueEntry, QueueEntry]]:
        """Remove and return the two earliest entries, or None if fewer than 2."""
        if len(self._entries) < 2:
            return None
        first, second = self._entries[0], self._entries[1]
        del self._entries[:2]
        return first, second

    def reinsert_by_enqueue_time(self, entry: QueueEntry) -> QueueEntry:
        """Restore a previously popped entry at its original position.

        Idempotent: if the player already has an entry, that entry is returned.
        """
        existing = self.get(entry.player_id)
        if existing is not None:
            return existing
        self._next_seq = max(self._next_seq, entry.arrival_seq + 1)
        self._insert_sorted(entry)
        return entry

    def _insert_sorted(self, entry: QueueEntry) -> None:
        k = entry.key
        i = len(self._entries)
        while i > 0 and self._entries[i - 1].key > k:
            i -= 1
        self._entries.insert(i, entry)
