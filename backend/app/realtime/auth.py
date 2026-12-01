"""Socket.IO handshake authentication and sid <-> Player binding.

Req 35.2: the Player_Token is read only from the Socket.IO ``auth`` payload
(never from the URL or query string) and verified before any event is
processed. Req 35.3: the acting Player of every event comes from the
``ChannelRegistry`` binding only. Req 23.7: a second channel for the same
Player rebinds to the new sid; the caller closes the older one.
"""

from __future__ import annotations

from typing import Any, Mapping, Optional

from app.api.rate_limits import INVALID_TOKEN
from app.deps import resolve_network_address
from app.repositories.players_repo import PlayerProfile
from app.services.auth_service import InvalidToken

# Generic refusal codes (no secrets, no detail about why a token failed).
REFUSED_UNAUTHORIZED = "unauthorized"
REFUSED_RATE_LIMITED = "rate_limited"
REFUSED_UNAVAILABLE = "unavailable"

TOKEN_KEYS = ("player_token", "token")


class HandshakeRefused(Exception):
    """Handshake failed; ``code`` is a generic, secret-free code."""

    def __init__(self, code: str) -> None:
        self.code = code
        super().__init__(code)


class ChannelRegistry:
    """Bidirectional sid <-> player_id binding; one live channel per Player."""

    def __init__(self) -> None:
        self._by_sid: dict[str, str] = {}
        self._by_player: dict[str, str] = {}

    def bind(self, sid: str, player_id: str) -> Optional[str]:
        """Bind ``sid`` to the Player. Returns the displaced older sid, if any."""
        old = self._by_player.get(player_id)
        if old == sid:
            return None
        if old is not None:
            self._by_sid.pop(old, None)
        self._by_sid[sid] = player_id
        self._by_player[player_id] = sid
        return old

    def unbind(self, sid: str) -> Optional[str]:
        """Remove the binding of ``sid``. Returns the player_id only if ``sid`` was
        the Player's current channel; a stale (displaced) sid changes nothing."""
        player_id = self._by_sid.pop(sid, None)
        if player_id is None:
            return None
        if self._by_player.get(player_id) == sid:
            del self._by_player[player_id]
            return player_id
        return None

    def player_for(self, sid: str) -> Optional[str]:
        return self._by_sid.get(sid)

    def sid_for(self, player_id: str) -> Optional[str]:
        return self._by_player.get(player_id)

    def __len__(self) -> int:
        return len(self._by_sid)


def extract_handshake_token(auth: Any) -> Optional[str]:
    """Token from the ``auth`` payload only. Anything else yields None."""
    if not isinstance(auth, Mapping):
        return None
    for key in TOKEN_KEYS:
        value = auth.get(key)
        if isinstance(value, str) and value:
            return value
    return None


def address_from_environ(environ: Mapping[str, Any], trusted_header: Optional[str]) -> str:
    """Network_Address of a handshake (same rule as HTTP, Req 35.6)."""

    def get_header(name: str) -> Optional[str]:
        value = environ.get("HTTP_" + name.upper().replace("-", "_"))
        return value if isinstance(value, str) else None

    peer = environ.get("REMOTE_ADDR")
    if not isinstance(peer, str) or not peer:
        client = (environ.get("asgi.scope") or {}).get("client")
        peer = client[0] if client else None
    return resolve_network_address(get_header, peer, trusted_header)


async def authenticate_handshake(
    environ: Mapping[str, Any], auth: Any, state: Any
) -> PlayerProfile:
    """Verify the handshake token or raise ``HandshakeRefused``.

    ``state`` supplies ``auth_service``, ``address_limiter``, ``game_config``
    and ``settings`` (the FastAPI ``app.state``).
    """
    auth_service = getattr(state, "auth_service", None)
    if auth_service is None:
        raise HandshakeRefused(REFUSED_UNAVAILABLE)
    token = extract_handshake_token(auth)
    if token is None:
        raise HandshakeRefused(REFUSED_UNAUTHORIZED)
    try:
        return await auth_service.authenticate(token)
    except InvalidToken:
        limiter = getattr(state, "address_limiter", None)
        cfg = getattr(state, "game_config", None)
        settings = getattr(state, "settings", None)
        if limiter is not None and cfg is not None:
            header = settings.trusted_forwarded_header if settings is not None else None
            allowed = limiter.hit(
                INVALID_TOKEN,
                address_from_environ(environ, header),
                cfg["invalid_token_window_seconds"],
                cfg["invalid_token_limit"],
            )
            if not allowed:
                raise HandshakeRefused(REFUSED_RATE_LIMITED)
        raise HandshakeRefused(REFUSED_UNAUTHORIZED)
