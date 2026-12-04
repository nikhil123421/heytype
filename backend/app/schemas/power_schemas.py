"""Socket.IO payload models for Power events (Req 15.1, 16.10).

The activation payload has no Caster field. Unknown fields (including any
``caster_id`` / ``player_id``) are ignored, so the Caster can only come from
the bound Realtime_Channel.

``match_id``, ``power`` and ``target_player_id`` are deliberately only
length-bounded strings: wrong values must surface as the activation reasons
WRONG_MATCH / INVALID_POWER / INVALID_TARGET, not as a generic payload error.
"""

from __future__ import annotations

from typing import Optional

from pydantic import BaseModel, ConfigDict, StringConstraints
from typing_extensions import Annotated

ActivationRequestIdStr = Annotated[
    str, StringConstraints(strict=True, pattern=r"^[A-Za-z0-9_-]{8,64}$")
]
_Short = Annotated[str, StringConstraints(strict=True, min_length=1, max_length=64)]


class ActivatePowerPayload(BaseModel):
    model_config = ConfigDict(extra="ignore")

    match_id: _Short
    activation_request_id: ActivationRequestIdStr
    power: _Short
    # Omitted for a Self_Power; ignored if present (Req 45.13). Wrong values for an
    # Offensive_Power still surface as INVALID_TARGET.
    target_player_id: Optional[_Short] = None

