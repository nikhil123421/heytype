"""Guest authentication: token hashing/verification and registration.

Requirements 1.1-1.10, 2.5. The Username is a display name only and is never
a credential (1.8). The raw token exists only in the registration response
(1.10); the database stores its HMAC-SHA256 hash (1.6).

Re-registration (1.3): when the submitted Username already exists and the
request carries that same Player's valid token, the existing profile is
returned with ``player_token=None`` (no new token is issued, since the client
already holds it). A token belonging to a different Player, an invalid token,
or no token yields ``UsernameTaken``.
"""

from __future__ import annotations

import hashlib
import hmac
import re
from dataclasses import dataclass, replace
from typing import Any

import asyncpg

from app.config import GameConfig
from app.domain.ids import generate_token
from app.repositories import db, players_repo
from app.repositories.players_repo import PlayerProfile, PlayerRecord
from app.services.guest_store import GuestProfile, GuestStore
from app.services.supabase_auth import InvalidGoogleToken

USERNAME_MIN = 3
USERNAME_MAX = 16
_USERNAME_CHARS = re.compile(r"[A-Za-z0-9_]+")


class AuthError(Exception):
    """Base class for auth domain errors."""


class InvalidUsername(AuthError):
    """Username violates a format rule; ``rule`` states which (Req 1.2)."""

    def __init__(self, rule: str) -> None:
        self.rule = rule
        super().__init__(rule)


class UsernameTaken(AuthError):
    """Username in use (case-insensitive) without proof of ownership (Req 1.3)."""

    def __init__(self) -> None:
        super().__init__("username taken")


class InvalidToken(AuthError):
    """Token matches no Player (Req 1.5)."""

    def __init__(self) -> None:
        super().__init__("invalid token")


@dataclass(frozen=True)
class RegistrationResult:
    """Outcome of registration. ``player_token`` is set only for a new Player."""

    profile: PlayerProfile
    player_token: str | None


def validate_username(username: str) -> None:
    """Raise ``InvalidUsername`` naming the violated rule (Req 1.2)."""
    if not isinstance(username, str) or len(username) < USERNAME_MIN:
        raise InvalidUsername(f"Username must be at least {USERNAME_MIN} characters long")
    if len(username) > USERNAME_MAX:
        raise InvalidUsername(f"Username must be at most {USERNAME_MAX} characters long")
    if not _USERNAME_CHARS.fullmatch(username):
        raise InvalidUsername("Username may contain only letters, digits and underscores")


def hash_token(token: str, key: str) -> str:
    """HMAC-SHA256 hex digest of ``token`` under the server key (Req 1.6)."""
    if not key:
        raise ValueError("token hash key is empty")
    return hmac.new(key.encode("utf-8"), token.encode("utf-8"), hashlib.sha256).hexdigest()


def verify_token(token: str, stored_hash: str, key: str) -> bool:
    """Constant-time comparison of a presented token against a stored hash (Req 1.9)."""
    return hmac.compare_digest(hash_token(token, key), stored_hash)


class AuthService:
    """Registration and token lookup over a pool-like object."""

    def __init__(
        self,
        pool: Any,
        token_hash_key: str,
        config: GameConfig | None = None,
        guests: GuestStore | None = None,
        verifier: Any = None,
    ) -> None:
        if not token_hash_key:
            raise ValueError("token hash key is empty")
        self._pool = pool
        self._key = token_hash_key
        self._config = config or GameConfig.defaults()
        self.guests = guests if guests is not None else GuestStore()
        self._verifier = verifier  # SupabaseVerifier, or None when SUPABASE_URL is unset

    # ---------------------------------------------------------------- guests

    async def create_guest(self, username: str) -> tuple[GuestProfile, str]:
        """Create an in-memory guest. Nothing is written to the database."""
        validate_username(username)
        if self.guests.username_taken(username):
            raise UsernameTaken()
        if await self._fetch_existing(username) is not None:
            raise UsernameTaken()
        if self.guests.username_taken(username):  # lost a race during the DB lookup
            raise UsernameTaken()
        token = generate_token()
        guest = self.guests.create(
            username, hash_token(token, self._key), self._config["reward.starting_balance"]
        )
        return guest, token

    def end_guest(self, player_token: str) -> bool:
        guest = self.guests.get_by_hash(hash_token(player_token, self._key), touch=False)
        return guest is not None and self.guests.remove(guest.player_id)

    # ---------------------------------------------------------------- google

    @property
    def google_enabled(self) -> bool:
        return self._verifier is not None

    async def google_login(
        self, access_token: str, username: str | None
    ) -> tuple[PlayerProfile | None, str | None]:
        """Sign in with a Supabase access token.

        Returns ``(profile, new_player_token)``, or ``(None, None)`` when the user has
        no player yet and no username was supplied. Raises ``InvalidGoogleToken``,
        ``InvalidUsername``, ``UsernameTaken``.
        """
        if self._verifier is None:
            raise InvalidGoogleToken()
        auth_user_id = await self._verifier.verify(access_token)
        async with self._pool.acquire() as conn:
            existing = await players_repo.get_by_auth_user_id(conn, auth_user_id)
        if existing is None:
            if not username:
                return None, None
            validate_username(username)
            if self.guests.username_taken(username):
                raise UsernameTaken()
            return await self._create_google_player(username, auth_user_id)
        return await self._rotate_token(existing)

    async def _rotate_token(self, record: PlayerRecord) -> tuple[PlayerProfile, str]:
        token = generate_token()
        async with self._pool.acquire() as conn:
            await players_repo.set_token_hash(conn, record.player_id, hash_token(token, self._key))
            profile = await self._profile(conn, record)
        return replace(profile, account="google"), token

    async def _create_google_player(self, username: str, auth_user_id: Any) -> tuple[PlayerProfile, str]:
        token = generate_token()
        token_hash = hash_token(token, self._key)
        starting = self._config["reward.starting_balance"]

        async def create(conn: Any) -> PlayerRecord:
            return await players_repo.create_google_player(
                conn, username, token_hash, starting, auth_user_id
            )

        try:
            record = await db.run_in_transaction(self._pool, create)
        except asyncpg.UniqueViolationError as exc:
            name = getattr(exc, "constraint_name", None)
            if name in (None, players_repo.USERNAME_LOWER_CONSTRAINT):
                raise UsernameTaken() from exc
            async with self._pool.acquire() as conn:  # same user signed in twice concurrently
                existing = await players_repo.get_by_auth_user_id(conn, auth_user_id)
            if existing is None:
                raise
            return await self._rotate_token(existing)
        profile = PlayerProfile(record.player_id, record.username, record.coin_balance, {}, account="google")
        return profile, token

    async def account_of(self, profile: Any) -> str:
        """``guest`` | ``google`` | ``legacy`` for an authenticated profile."""
        if getattr(profile, "is_guest", False):
            return "guest"
        async with self._pool.acquire() as conn:
            linked = await players_repo.get_auth_user_id(conn, profile.player_id)
        return "google" if linked is not None else "legacy"

    async def register(self, username: str, player_token: str | None = None) -> RegistrationResult:
        """Register a new Player or re-register an existing one with its token."""
        validate_username(username)

        existing = await self._fetch_existing(username)
        if existing is not None:
            return await self._reregister(existing, player_token)

        token = generate_token()
        token_hash = hash_token(token, self._key)
        starting = self._config["reward.starting_balance"]

        async def create(conn: Any) -> PlayerRecord:
            return await players_repo.create_player_with_starting_balance(
                conn, username, token_hash, starting
            )

        try:
            record = await db.run_in_transaction(self._pool, create)
        except asyncpg.UniqueViolationError as exc:
            if getattr(exc, "constraint_name", None) in (None, players_repo.USERNAME_LOWER_CONSTRAINT):
                # Lost a registration race for the same name (Req 1.3).
                raise UsernameTaken() from exc
            raise
        profile = PlayerProfile(record.player_id, record.username, record.coin_balance, {})
        return RegistrationResult(profile=profile, player_token=token)

    async def authenticate(self, player_token: str) -> PlayerProfile:
        """Restore a Player from a token (Req 1.4); raise ``InvalidToken`` otherwise (1.5)."""
        if not isinstance(player_token, str) or not player_token:
            raise InvalidToken()
        token_hash = hash_token(player_token, self._key)
        guest = self.guests.get_by_hash(token_hash)
        if guest is not None:
            return guest  # type: ignore[return-value]  # duck-typed like PlayerProfile
        async with self._pool.acquire() as conn:
            record = await players_repo.get_by_token_hash(conn, token_hash)
            if record is None or not hmac.compare_digest(record.token_hash, token_hash):
                raise InvalidToken()
            return await self._profile(conn, record)

    async def rename(self, profile: PlayerProfile, username: str) -> PlayerProfile:
        """Rename a saved or guest player without rotating their session token."""
        validate_username(username)
        if profile.username.lower() == username.lower():
            username = username  # preserve a deliberate casing change
        if getattr(profile, "is_guest", False):
            if await self._fetch_existing(username) is not None:
                raise UsernameTaken()
            guest = self.guests.rename(str(profile.player_id), username)
            if guest is None:
                raise UsernameTaken()
            return guest  # type: ignore[return-value]
        try:
            async with self._pool.acquire() as conn:
                record = await players_repo.rename_player(conn, profile.player_id, username)
                return await self._profile(conn, record)
        except asyncpg.UniqueViolationError as exc:
            raise UsernameTaken() from exc

    async def _fetch_existing(self, username: str) -> PlayerRecord | None:
        async with self._pool.acquire() as conn:
            return await players_repo.get_by_username(conn, username)

    async def _reregister(
        self, existing: PlayerRecord, player_token: str | None
    ) -> RegistrationResult:
        if not player_token or not verify_token(player_token, existing.token_hash, self._key):
            raise UsernameTaken()
        async with self._pool.acquire() as conn:
            profile = await self._profile(conn, existing)
        return RegistrationResult(profile=profile, player_token=None)

    @staticmethod
    async def _profile(conn: Any, record: PlayerRecord) -> PlayerProfile:
        inventory = await players_repo.get_inventory(conn, record.player_id)
        return PlayerProfile(record.player_id, record.username, record.coin_balance, inventory)


__all__ = [
    "AuthError",
    "AuthService",
    "InvalidToken",
    "InvalidUsername",
    "RegistrationResult",
    "UsernameTaken",
    "hash_token",
    "validate_username",
    "verify_token",
]
