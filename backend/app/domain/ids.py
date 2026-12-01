"""Identifier and token helpers (thin wrappers over ``secrets``)."""

from __future__ import annotations

import secrets

# Uppercase letters and digits, excluding easily confused 0, O, 1, I, L.
ROOM_CODE_ALPHABET: str = "".join(
    c for c in "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789" if c not in "0O1IL"
)
ROOM_CODE_LENGTH: int = 6

TOKEN_BYTES: int = 32  # 256 bits


def generate_room_code() -> str:
    """Return a random 6-character Room_Code from the restricted alphabet."""
    return "".join(secrets.choice(ROOM_CODE_ALPHABET) for _ in range(ROOM_CODE_LENGTH))


def is_valid_room_code(code: str) -> bool:
    """Return True if ``code`` is exactly 6 characters from the alphabet."""
    return len(code) == ROOM_CODE_LENGTH and all(c in ROOM_CODE_ALPHABET for c in code)


def normalize_room_code(code: str) -> str:
    """Uppercase a user-supplied Room_Code (matching is case-insensitive)."""
    return code.strip().upper()


def generate_token() -> str:
    """Return a URL-safe Player_Token with 256 bits of entropy."""
    return secrets.token_urlsafe(TOKEN_BYTES)


def generate_token_bytes() -> bytes:
    """Return 32 raw random bytes (256 bits) for token material."""
    return secrets.token_bytes(TOKEN_BYTES)
