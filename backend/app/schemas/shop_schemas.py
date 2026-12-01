"""Shop request models shared by the Socket.IO handler (11.5) and HTTP routes (12.1).

Only the wire shape is checked here (types, bounded length). Format and range
rules (Purchase_Id 16-64 chars of [A-Za-z0-9_-], known Power, quantity 1-10,
Req 28.3/28.5) are enforced by the economy service so that clients get the
specific ``invalid_purchase_id`` / ``invalid_purchase_request`` codes on both
transports. Unknown fields (e.g. a client-asserted player id) are ignored.
"""

from __future__ import annotations

from pydantic import BaseModel, ConfigDict, Field, StrictInt, StrictStr


class PurchaseRequest(BaseModel):
    model_config = ConfigDict(extra="ignore")

    purchase_id: StrictStr = Field(max_length=128)
    power: StrictStr = Field(max_length=64)
    quantity: StrictInt
