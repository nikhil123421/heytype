"""Socket.IO payload models (shape/type validation only)."""

from __future__ import annotations

from typing import Literal, Optional

from pydantic import BaseModel, ConfigDict, StrictInt, StrictStr, field_validator

from app.domain.typing_engine import KeystrokeEvent

_ID_CHARS = set("abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_-")


class KeystrokePayload(BaseModel):
    """Client `keystroke` event. Unknown fields (progress, wpm, accuracy,
    finish, timestamp, ...) are ignored and never reach the engine (Req 12.8).

    ``key`` is deliberately unrestricted here: multi-character, non-ASCII and
    control keys must reach the pipeline and be rejected as INVALID_KEY.
    """

    model_config = ConfigDict(extra="ignore")

    match_id: StrictStr
    event_id: StrictStr
    sequence_number: StrictInt
    key: StrictStr

    @field_validator("event_id")
    @classmethod
    def _event_id_format(cls, v: str) -> str:
        if not (1 <= len(v) <= 64) or not set(v) <= _ID_CHARS:
            raise ValueError("event_id must be 1-64 chars of letters, digits, _ or -")
        return v

    @field_validator("match_id")
    @classmethod
    def _match_id_format(cls, v: str) -> str:
        # UUID text (hex digits and hyphens), bounded length
        if not (1 <= len(v) <= 64) or not set(v) <= _ID_CHARS:
            raise ValueError("match_id has an invalid format")
        return v

    def to_event(self) -> KeystrokeEvent:
        return KeystrokeEvent(
            self.match_id, self.event_id, self.sequence_number, self.key
        )


# ---------------------------------------------------------------- matchmaking (Req 42)


class FindMatchPayload(BaseModel):
    """Client ``find_match``: carries nothing; any field (identity included) is ignored."""

    model_config = ConfigDict(extra="ignore")


class CancelMatchSearchPayload(BaseModel):
    """Client ``cancel_match_search``: carries nothing."""

    model_config = ConfigDict(extra="ignore")


class MatchSearchStatusPayload(BaseModel):
    """Server ``match_search_status`` (Req 42.6, 42.21)."""

    status: Literal["SEARCHING", "IDLE"]
    searching_since_ms: Optional[int] = None
    server_time_ms: int
    reason: Optional[Literal["cancelled", "not_searching", "opponent_left"]] = None


class MatchFoundPayload(BaseModel):
    """Server ``match_found`` (Req 42.12)."""

    room_code: str
    opponent_username: str
    match_found_delay_seconds: float
    countdown_starts_at_ms: int
    server_time_ms: int
