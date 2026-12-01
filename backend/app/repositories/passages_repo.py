"""Passage_Library read (Req 8.1). Loaded once at startup into memory."""

from __future__ import annotations

from typing import Any


async def load_passages(pool: Any) -> list[tuple[str, str]]:
    """Return ``(passage_id, text)`` for every Passage, ordered by id."""
    async with pool.acquire() as conn:
        rows = await conn.fetch("SELECT passage_id, text FROM passages ORDER BY passage_id")
    return [(r["passage_id"], r["text"]) for r in rows]
