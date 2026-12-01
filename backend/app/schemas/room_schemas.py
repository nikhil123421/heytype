"""Socket.IO payload models for room events (shape/type validation only)."""

from __future__ import annotations

from pydantic import BaseModel, ConfigDict, StrictBool, StrictStr


class JoinRoomPayload(BaseModel):
    """``join_room``. Any other field (e.g. a player id) is ignored (Req 35.3)."""

    model_config = ConfigDict(extra="ignore")

    room_code: StrictStr


class ToggleReadyPayload(BaseModel):
    model_config = ConfigDict(extra="ignore")

    ready: StrictBool
