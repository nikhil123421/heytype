"""Socket.IO payload models for room events (shape/type validation only)."""

from __future__ import annotations

from typing import Literal, Optional

from pydantic import BaseModel, ConfigDict, Field, StrictBool, StrictStr, StringConstraints
from typing_extensions import Annotated


class JoinRoomPayload(BaseModel):
    """``join_room``. Any other field (e.g. a player id) is ignored (Req 35.3)."""

    model_config = ConfigDict(extra="ignore")

    room_code: StrictStr


class SetLoadoutPayload(BaseModel):
    """``set_loadout``. Content rules (size, duplicates, ownership) are answered with the
    reason LOADOUT_INVALID, so only the shape and a sanity bound are checked here."""

    model_config = ConfigDict(extra="ignore")

    powers: list[Annotated[StrictStr, StringConstraints(max_length=64)]] = Field(max_length=32)


class StartAiMatchPayload(BaseModel):
    """``start_ai_match``. ``loadout`` is optional (validated like ``set_loadout``)."""

    model_config = ConfigDict(extra="ignore")

    difficulty: Literal["EASY", "MEDIUM", "HARD"]
    loadout: Optional[list[Annotated[StrictStr, StringConstraints(max_length=64)]]] = Field(
        default=None, max_length=32
    )


class ToggleReadyPayload(BaseModel):
    model_config = ConfigDict(extra="ignore")

    ready: StrictBool
