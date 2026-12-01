"""Logging setup with secret redaction (Requirement 34.9, 38.5)."""

from __future__ import annotations

import logging
import re
import traceback
from typing import Iterable

REDACTED = "[REDACTED]"

# Passwords/userinfo in connection URLs, e.g. postgresql://user:pass@host/db
_URL_CREDENTIALS = re.compile(r"(?i)\b([a-z][a-z0-9+.\-]*://)[^\s/@]*@")
# Whole connection strings with a postgres scheme.
_POSTGRES_URL = re.compile(r"(?i)\bpostgres(?:ql)?(?:\+\w+)?://\S+")
# key=value / key: value for sensitive field names.
_SENSITIVE_KV = re.compile(
    r"(?i)\b(player_token|token_hash|token_hash_key|service_role_key|service-role-key|"
    r"database_url|authorization)\b(\"?\s*[=:]\s*\"?)(?:bearer\s+)?[^\s\",;}]+"
)
_BEARER = re.compile(r"(?i)\bbearer\s+[A-Za-z0-9._~+/=\-]+")
# 256-bit URL-safe token (43 chars) and 64-char hex digests.
_TOKEN_43 = re.compile(r"(?<![A-Za-z0-9_\-])[A-Za-z0-9_\-]{43}(?![A-Za-z0-9_\-])")
_HEX_64 = re.compile(r"(?<![A-Za-z0-9])[0-9a-fA-F]{64}(?![A-Za-z0-9])")


def redact_text(text: str, secrets: Iterable[str] = ()) -> str:
    """Return ``text`` with known secrets and secret-shaped values removed."""
    for secret in sorted({s for s in secrets if s}, key=len, reverse=True):
        text = text.replace(secret, REDACTED)
    text = _POSTGRES_URL.sub(REDACTED, text)
    text = _URL_CREDENTIALS.sub(lambda m: f"{m.group(1)}{REDACTED}@", text)
    text = _SENSITIVE_KV.sub(lambda m: f"{m.group(1)}{m.group(2)}{REDACTED}", text)
    text = _BEARER.sub(f"Bearer {REDACTED}", text)
    text = _HEX_64.sub(REDACTED, text)
    text = _TOKEN_43.sub(REDACTED, text)
    return text


class RedactionFilter(logging.Filter):
    """Redacts the formatted message and exception text of every record."""

    def __init__(self, secrets: Iterable[str] = ()) -> None:
        super().__init__()
        self._secrets: set[str] = {s for s in secrets if s}

    def add_secrets(self, secrets: Iterable[str]) -> None:
        """Register exact secret values to remove from future records."""
        self._secrets.update(s for s in secrets if s)

    def filter(self, record: logging.LogRecord) -> bool:
        try:
            message = record.getMessage()
        except Exception:  # malformed format/args: never leak raw args
            message = str(record.msg)
        record.msg = redact_text(message, self._secrets)
        record.args = None
        if record.exc_info:
            text = "".join(traceback.format_exception(*record.exc_info))
            record.exc_text = redact_text(text, self._secrets)
            record.exc_info = None
        elif record.exc_text:
            record.exc_text = redact_text(record.exc_text, self._secrets)
        if record.stack_info:
            record.stack_info = redact_text(record.stack_info, self._secrets)
        return True


_installed: RedactionFilter | None = None


def setup_logging(secrets: Iterable[str] = (), level: int = logging.INFO) -> RedactionFilter:
    """Configure root logging with the redaction filter on every handler.

    Safe to call repeatedly; extra secrets are added to the existing filter.
    """
    global _installed
    root = logging.getLogger()
    if not root.handlers:
        logging.basicConfig(level=level, format="%(asctime)s %(levelname)s %(name)s: %(message)s")
    if _installed is None:
        _installed = RedactionFilter(secrets)
    else:
        _installed.add_secrets(secrets)
    for handler in root.handlers:
        if _installed not in handler.filters:
            handler.addFilter(_installed)
    return _installed
