"""Socket.IO payload models for match handlers (shape/type validation only)."""

from __future__ import annotations

from pydantic import BaseModel, ConfigDict, StrictStr, field_validator

_ID_CHARS = set("abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_-")


class ResyncPayload(BaseModel):
    """Client ``resync`` event. Unknown fields are ignored."""

    model_config = ConfigDict(extra="ignore")

    match_id: StrictStr

    @field_validator("match_id")
    @classmethod
    def _match_id_format(cls, v: str) -> str:
        if not (1 <= len(v) <= 64) or not set(v) <= _ID_CHARS:
            raise ValueError("match_id has an invalid format")
        return v
