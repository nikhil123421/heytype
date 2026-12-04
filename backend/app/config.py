"""Configuration: environment ``Settings`` and balance ``GameConfig``.

``Settings`` holds secrets and topology read from the environment.
``GameConfig`` holds game-balance values (Price_Table, Reward_Table, limits).
Both validate eagerly; errors name the offending key only, never a value
(Requirements 27.3, 34.8, 34.9).
"""

from __future__ import annotations

import json
import os
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Mapping

from pydantic_settings import BaseSettings, SettingsConfigDict

# Power Roster order (also the Loadout auto-fill order, Req 45.1, 45.9).
POWERS: tuple[str, ...] = (
    "PHANTOM_FINGERS",
    "SHADOW_FLICKER",
    "SUDDEN_SHIFT",
    "DOUBLE_TAP_CURSE",
    "MIRROR_CURSE",
    "BACKSPACE_BAN",
    "EXORCISM",
    "IRON_WILL",
    "BLOOD_TAX",
    "ADRENALINE_RUSH",
    "INVERT_CURSE",
    "THE_WATCHER",
    "THE_VISITOR",
)

# Self_Powers target the Caster; every other Power is an Offensive_Power (Req 45.2).
SELF_POWERS: frozenset[str] = frozenset({"EXORCISM", "IRON_WILL", "ADRENALINE_RUSH"})
OFFENSIVE_POWERS: frozenset[str] = frozenset(POWERS) - SELF_POWERS

POWER_CATEGORY: dict[str, str] = {
    "PHANTOM_FINGERS": "Disruption",
    "SHADOW_FLICKER": "Disruption",
    "SUDDEN_SHIFT": "Disruption",
    "DOUBLE_TAP_CURSE": "Heavy Offense",
    "MIRROR_CURSE": "Heavy Offense",
    "BACKSPACE_BAN": "Tactical Control",
    "EXORCISM": "Reactive Defense",
    "IRON_WILL": "Proactive Defense",
    "BLOOD_TAX": "Punisher",
    "ADRENALINE_RUSH": "Self-Buff",
    "INVERT_CURSE": "Heavy Offense",
    "THE_WATCHER": "Nightmare",
    "THE_VISITOR": "Nightmare",
}

# Roster defaults: constant -> (price in Coins, duration in seconds). EXORCISM is
# instant: it has no duration key and its duration is 0 (Req 45.3).
_ROSTER_DEFAULTS: dict[str, tuple[int, int]] = {
    "PHANTOM_FINGERS": (100, 5),
    "SHADOW_FLICKER": (100, 6),
    "SUDDEN_SHIFT": (100, 7),
    "DOUBLE_TAP_CURSE": (150, 6),
    "MIRROR_CURSE": (150, 5),
    "BACKSPACE_BAN": (150, 5),
    "EXORCISM": (150, 0),
    "IRON_WILL": (150, 8),
    "BLOOD_TAX": (200, 6),
    "ADRENALINE_RUSH": (200, 5),
    "INVERT_CURSE": (150, 5),
    "THE_WATCHER": (350, 2),
    "THE_VISITOR": (450, 2),
}


# vs-AI rewards per difficulty: (participation, win, accuracy_bonus).
AI_REWARD_DEFAULTS: dict[str, tuple[int, int, int]] = {
    "EASY": (3, 8, 3),
    "MEDIUM": (5, 15, 5),
    "HARD": (8, 25, 8),
}


_BACKEND_DIR = Path(__file__).resolve().parents[1]


def env_files() -> tuple[str, ...]:
    """Dotenv files to read, lowest precedence first: repo-root ``.env``, then ``backend/.env``.

    Real environment variables always win over both. Paths are resolved from the
    package location, not the cwd. ``HEXTYPE_ENV_FILE`` overrides the search: an
    empty value disables dotenv loading (the hermetic tests set it), a non-empty
    value is the single file to read.
    """
    override = os.environ.get("HEXTYPE_ENV_FILE")
    if override is not None:
        return (override,) if override.strip() else ()
    return (str(_BACKEND_DIR.parent / ".env"), str(_BACKEND_DIR / ".env"))


REQUIRED_SETTINGS: tuple[str, ...] = ("DATABASE_URL", "TOKEN_HASH_KEY")


class ConfigError(Exception):
    """Raised when configuration is missing or invalid.

    ``keys`` lists the offending key names. Values are never included.
    """

    def __init__(self, keys: list[str], reason: str) -> None:
        self.keys = list(keys)
        self.reason = reason
        super().__init__(f"{reason}: {', '.join(self.keys)}")


class Settings(BaseSettings):
    """Secrets and topology from environment variables."""

    model_config = SettingsConfigDict(extra="ignore", case_sensitive=True)

    def __init__(self, **values: Any) -> None:
        # Resolved per instantiation so HEXTYPE_ENV_FILE can change at runtime.
        values.setdefault("_env_file", env_files())
        super().__init__(**values)

    DATABASE_URL: str = ""
    TOKEN_HASH_KEY: str = ""
    CORS_ORIGINS: str = ""  # comma-separated list of allowed origins
    TRUSTED_FORWARDED_HEADER: str = ""  # empty means: use the socket peer address
    SUPABASE_URL: str = ""  # https://<ref>.supabase.co ; enables Google sign-in
    SUPABASE_JWT_SECRET: str = ""  # optional: legacy HS256 projects

    @property
    def cors_origins_list(self) -> list[str]:
        """Allowed origins parsed from the comma-separated ``CORS_ORIGINS``."""
        return [o.strip().rstrip("/") for o in self.CORS_ORIGINS.split(",") if o.strip()]

    @property
    def trusted_forwarded_header(self) -> str | None:
        """Configured trusted forwarded header, or ``None`` when unset."""
        return self.TRUSTED_FORWARDED_HEADER.strip() or None

    def missing_keys(self) -> list[str]:
        """Names of required keys that are unset or blank."""
        return [k for k in REQUIRED_SETTINGS if not getattr(self, k).strip()]

    def validate_required(self) -> None:
        """Raise ``ConfigError`` naming each missing required key (Req 34.8)."""
        missing = self.missing_keys()
        if missing:
            raise ConfigError(missing, "missing required setting")

    def secret_values(self) -> list[str]:
        """Secret values that log redaction must remove."""
        return [v for v in (self.DATABASE_URL, self.TOKEN_HASH_KEY, self.SUPABASE_JWT_SECRET) if v.strip()]


TEST_OVERRIDES_ENV = "HEXTYPE_TEST_CONFIG_OVERRIDES"
INTEGRATION_DB_ENV = "HEXTYPE_INTEGRATION_DB"


def test_only_config_overrides(environ: Mapping[str, str] | None = None) -> dict[str, Any]:
    """GameConfig overrides from a JSON object in ``HEXTYPE_TEST_CONFIG_OVERRIDES``.

    Honoured only when ``HEXTYPE_INTEGRATION_DB`` is ``1``; otherwise ignored.
    A malformed value raises ``ConfigError`` naming the variable, never its content.
    """
    env = os.environ if environ is None else environ
    raw = env.get(TEST_OVERRIDES_ENV, "").strip()
    if env.get(INTEGRATION_DB_ENV) != "1" or not raw:
        return {}
    try:
        data = json.loads(raw)
    except ValueError:
        data = None
    if not isinstance(data, dict):
        raise ConfigError([TEST_OVERRIDES_ENV], "invalid configuration key")
    return data


# --- GameConfig -----------------------------------------------------------

_POS, _NONNEG, _PCT = "positive_int", "non_negative_int", "percent_1_100"

# flat key -> (default, kind). Dotted prefixes group the table-like values.
_SPEC: dict[str, tuple[int, str]] = {
    **{f"price.{p}": (_ROSTER_DEFAULTS[p][0], _POS) for p in POWERS},
    "reward.starting_balance": (300, _NONNEG),
    "reward.participation": (40, _NONNEG),
    "reward.win": (120, _NONNEG),
    "reward.accuracy_bonus": (40, _NONNEG),
    "reward.accuracy_threshold_pct": (95, _PCT),
    "reward.participation_progress_threshold_pct": (25, _PCT),
    "reward.cap": (600, _NONNEG),
    **{
        f"reward.ai.{d}.{t}": (v, _NONNEG)
        for d, vals in AI_REWARD_DEFAULTS.items()
        for t, v in zip(("participation", "win", "accuracy_bonus"), vals)
    },
    "reward.ai_cap": (75, _NONNEG),
    "reward.cap_window_minutes": (60, _POS),
    **{f"duration.{p}": (_ROSTER_DEFAULTS[p][1], _POS) for p in POWERS if p != "EXORCISM"},
    "power_cooldown_seconds": (5, _POS),
    "disconnect_grace_seconds": (30, _POS),
    "heartbeat_drop_seconds": (10, _POS),
    "max_race_duration_seconds": (300, _POS),
    "post_finish_window_seconds": (30, _POS),
    "results_to_lobby_seconds": (30, _POS),
    "idle_room_minutes": (10, _POS),
    "idle_room_sweep_interval_seconds": (60, _POS),
    "closure_sweep_interval_ms": (250, _POS),
    "effect_sweep_interval_ms": (100, _POS),
    "heartbeat_sweep_interval_ms": (1000, _POS),
    "bucket_rate_per_second": (30, _POS),
    "bucket_capacity": (45, _POS),
    "event_budget_per_second": (100, _POS),
    "event_budget_consecutive_intervals": (5, _POS),
    "rate_limited_log_intervals": (5, _POS),
    "join_limit_per_player": (10, _POS),
    "join_limit_per_address": (10, _POS),
    "join_window_seconds": (60, _POS),
    "resync_limit_per_second": (1, _POS),
    "purchase_limit": (10, _POS),
    "purchase_window_seconds": (10, _POS),
    "activation_limit": (10, _POS),
    "activation_window_seconds": (5, _POS),
    "registration_limit": (10, _POS),
    "registration_window_seconds": (60, _POS),
    "invalid_token_limit": (20, _POS),
    "invalid_token_window_seconds": (60, _POS),
    "ops_endpoint_limit": (60, _POS),
    "ops_endpoint_window_seconds": (60, _POS),
    "purchase_quantity_min": (1, _POS),
    "purchase_quantity_max": (10, _POS),
    "inventory_cap": (99, _POS),
    "unpaid_reprocessing_interval_seconds": (60, _POS),
    "payment_retries": (3, _POS),
    "fog_blur_radius_px": (4, _POS),
    "match_duration_seconds": (90, _POS),
    "min_stream_length": (3700, _POS),  # Req 43.2
    "racing_disconnect_grace_seconds": (20, _POS),  # Req 43.13
    "reward_min_wpm": (10, _POS),  # Req 43.15
    "match_found_delay_seconds": (2, _POS),
    "matchmaking_event_limit": (10, _POS),
    "matchmaking_event_window_seconds": (60, _POS),
}


# Superseded first-to-finish keys: still seeded in app_config, unused by timed matches (Req 43).
LEGACY_IGNORED_KEYS: frozenset[str] = frozenset(
    {"max_race_duration_seconds", "post_finish_window_seconds"}
)


# Keys of the removed FLIP_CURSE / FOG_OF_FEAR Powers: ignored, not rejected, if present (Req 45.3).
REMOVED_POWER_KEYS: frozenset[str] = frozenset(
    {"price.FLIP_CURSE", "price.FOG_OF_FEAR", "duration.FLIP_CURSE", "duration.FOG_OF_FEAR"}
)


def _is_valid(value: Any, kind: str) -> bool:
    """Check one value against its kind. Booleans are not accepted as ints."""
    if isinstance(value, bool) or not isinstance(value, int):
        return False
    if kind == _POS:
        return value >= 1
    if kind == _NONNEG:
        return value >= 0
    return 1 <= value <= 100  # _PCT


@dataclass(frozen=True)
class GameConfig:
    """Game-balance configuration. Build with ``from_mapping`` or ``defaults``.

    ``values`` maps flat keys (for example ``"price.MIRROR_CURSE"``) to ints.
    """

    values: Mapping[str, int] = field(default_factory=lambda: {k: d for k, (d, _) in _SPEC.items()})

    @classmethod
    def defaults(cls) -> "GameConfig":
        """The default configuration from the requirements."""
        return cls.from_mapping({})

    @classmethod
    def from_mapping(cls, overrides: Mapping[str, Any]) -> "GameConfig":
        """Build a config from defaults plus ``overrides``, validating every value.

        Raises ``ConfigError`` listing every invalid or unknown key name
        (Req 27.3). Values are never included in the error.
        """
        unknown = sorted(
            k for k in overrides if k not in _SPEC and k not in REMOVED_POWER_KEYS
        )
        merged: dict[str, Any] = {k: d for k, (d, _) in _SPEC.items()}
        merged.update({k: v for k, v in overrides.items() if k in _SPEC})
        invalid = [k for k, (_, kind) in _SPEC.items() if not _is_valid(merged[k], kind)]
        cfg = cls(values=dict(merged))
        problems = invalid + unknown
        if problems:
            raise ConfigError(problems, "invalid configuration key")
        errors = cfg._cross_check()
        if errors:
            raise ConfigError(errors, "invalid configuration key")
        return cfg

    def _cross_check(self) -> list[str]:
        """Relations between keys (names of violating keys)."""
        v = self.values
        bad: list[str] = []
        if v["min_stream_length"] <= (
            v["bucket_rate_per_second"] * v["match_duration_seconds"] + v["bucket_capacity"]
        ):  # Req 43.3
            bad.append("min_stream_length")
        if v["purchase_quantity_min"] > v["purchase_quantity_max"]:
            bad.append("purchase_quantity_min")
        return bad

    def __getitem__(self, key: str) -> int:
        return self.values[key]

    @property
    def price_table(self) -> dict[str, int]:
        """Coin price per Power."""
        return {p: self.values[f"price.{p}"] for p in POWERS}

    @property
    def power_durations(self) -> dict[str, int]:
        """Effect duration in seconds per Power."""
        return {p: self.values.get(f"duration.{p}", 0) for p in POWERS}

    @property
    def reward_table(self) -> dict[str, int]:
        """Reward_Table values keyed without the ``reward.`` prefix."""
        return {k[len("reward."):]: v for k, v in self.values.items() if k.startswith("reward.")}
