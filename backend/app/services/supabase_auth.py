"""Local verification of Supabase Auth access tokens (Google sign-in).

Asymmetric tokens (ES256/RS256) are verified against the project JWKS
(``{SUPABASE_URL}/auth/v1/.well-known/jwks.json``, cached, refetched on an
unknown ``kid``). If ``SUPABASE_JWT_SECRET`` is set, HS256 tokens of legacy
projects are accepted too.
"""

from __future__ import annotations

import asyncio
import logging
from typing import Optional
from uuid import UUID

import jwt
from jwt import PyJWKClient

logger = logging.getLogger("hextype.supabase_auth")

ASYMMETRIC_ALGS = ["ES256", "RS256"]


class InvalidGoogleToken(Exception):
    """The access token is missing, malformed, expired or not issued for this project."""


class SupabaseVerifier:
    def __init__(self, supabase_url: str, jwt_secret: str = "", *, timeout: float = 10.0) -> None:
        base = supabase_url.strip().rstrip("/")
        if base.endswith("/auth/v1"):
            base = base[: -len("/auth/v1")]
        self._issuer = f"{base}/auth/v1"
        self._secret = jwt_secret.strip()
        self._jwks = PyJWKClient(
            f"{self._issuer}/.well-known/jwks.json",
            cache_keys=True,
            lifespan=3600,
            timeout=timeout,
        )

    def _verify_sync(self, token: str) -> UUID:
        try:
            alg = jwt.get_unverified_header(token).get("alg")
            if alg == "HS256":
                if not self._secret:
                    raise InvalidGoogleToken()
                key: object = self._secret
                algorithms = ["HS256"]
            elif alg in ASYMMETRIC_ALGS:
                key = self._jwks.get_signing_key_from_jwt(token).key
                algorithms = ASYMMETRIC_ALGS
            else:
                raise InvalidGoogleToken()
            claims = jwt.decode(
                token,
                key,  # type: ignore[arg-type]
                algorithms=algorithms,
                audience="authenticated",
                issuer=self._issuer,
                leeway=30,
                options={"require": ["exp", "sub", "iss", "aud"]},
            )
            return UUID(str(claims["sub"]))
        except InvalidGoogleToken:
            raise
        except jwt.PyJWKClientConnectionError:
            logger.warning("could not fetch the Supabase JWKS")
            raise InvalidGoogleToken() from None
        except (jwt.PyJWTError, ValueError, KeyError) as exc:
            logger.warning("invalid Google token (%s)", type(exc).__name__)
            raise InvalidGoogleToken() from None

    async def verify(self, token: Optional[str]) -> UUID:
        """Return the Supabase user id (``sub``) or raise ``InvalidGoogleToken``."""
        if not isinstance(token, str) or not token or len(token) > 8192:
            raise InvalidGoogleToken()
        return await asyncio.to_thread(self._verify_sync, token)
