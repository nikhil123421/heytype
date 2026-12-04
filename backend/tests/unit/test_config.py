"""Unit tests for app.config, app.logging_setup and the startup lifespan."""

from __future__ import annotations

import logging

import pytest

from app.config import ConfigError, GameConfig, Settings
from app.logging_setup import REDACTED, RedactionFilter, redact_text

DB_URL = "postgresql://postgres:s3cretPW@db.example.com:5432/postgres"


def test_defaults_match_requirements() -> None:
    cfg = GameConfig.defaults()
    assert cfg.price_table == {
        "PHANTOM_FINGERS": 100, "SHADOW_FLICKER": 100, "SUDDEN_SHIFT": 100,
        "DOUBLE_TAP_CURSE": 150, "MIRROR_CURSE": 150, "BACKSPACE_BAN": 150,
        "EXORCISM": 150, "IRON_WILL": 150, "BLOOD_TAX": 200, "ADRENALINE_RUSH": 200,
        "INVERT_CURSE": 150,
    }
    assert cfg.power_durations == {
        "PHANTOM_FINGERS": 5, "SHADOW_FLICKER": 6, "SUDDEN_SHIFT": 7,
        "DOUBLE_TAP_CURSE": 6, "MIRROR_CURSE": 5, "BACKSPACE_BAN": 5,
        "EXORCISM": 0, "IRON_WILL": 8, "BLOOD_TAX": 6, "ADRENALINE_RUSH": 5,
        "INVERT_CURSE": 5,
    }
    r = cfg.reward_table
    assert (r["participation"], r["win"], r["accuracy_bonus"]) == (40, 120, 40)
    assert (r["accuracy_threshold_pct"], r["participation_progress_threshold_pct"]) == (95, 25)
    assert (r["starting_balance"], r["cap"], r["cap_window_minutes"]) == (300, 600, 60)
    assert cfg["bucket_rate_per_second"] == 30 and cfg["bucket_capacity"] == 45
    assert cfg["max_race_duration_seconds"] == 300 and cfg["post_finish_window_seconds"] == 30
    assert cfg["inventory_cap"] == 99 and cfg["fog_blur_radius_px"] == 4
    assert cfg["unpaid_reprocessing_interval_seconds"] == 60 and cfg["payment_retries"] == 3


def test_timed_defaults_and_legacy_keys_accepted() -> None:
    cfg = GameConfig.defaults()
    assert cfg["match_duration_seconds"] == 90 and cfg["min_stream_length"] == 3700
    assert cfg["racing_disconnect_grace_seconds"] == 20 and cfg["reward_min_wpm"] == 10
    GameConfig.from_mapping({"max_race_duration_seconds": 99, "post_finish_window_seconds": 9})


def test_min_stream_length_must_exceed_bucket_budget() -> None:
    # 30 * 90 + 45 = 2745
    GameConfig.from_mapping({"min_stream_length": 2746})
    for v in (2745, 100):
        with pytest.raises(ConfigError) as ei:
            GameConfig.from_mapping({"min_stream_length": v})
        assert ei.value.keys == ["min_stream_length"]
        assert str(v) not in str(ei.value)
    with pytest.raises(ConfigError) as ei:
        GameConfig.from_mapping({"match_duration_seconds": 125})
    assert ei.value.keys == ["min_stream_length"]


def test_test_overrides_only_with_integration_db() -> None:
    from app.config import test_only_config_overrides as overrides

    raw = '{"match_duration_seconds": 5, "min_stream_length": 500}'
    assert overrides({"HEXTYPE_TEST_CONFIG_OVERRIDES": raw}) == {}
    assert overrides({"HEXTYPE_TEST_CONFIG_OVERRIDES": raw, "HEXTYPE_INTEGRATION_DB": "0"}) == {}
    got = overrides({"HEXTYPE_TEST_CONFIG_OVERRIDES": raw, "HEXTYPE_INTEGRATION_DB": "1"})
    assert GameConfig.from_mapping(got)["match_duration_seconds"] == 5
    with pytest.raises(ConfigError) as ei:
        overrides({"HEXTYPE_TEST_CONFIG_OVERRIDES": "[1]", "HEXTYPE_INTEGRATION_DB": "1"})
    assert ei.value.keys == ["HEXTYPE_TEST_CONFIG_OVERRIDES"]


def test_overrides_are_applied() -> None:
    cfg = GameConfig.from_mapping({"price.BLOOD_TAX": 80, "reward.win": 0})
    assert cfg.price_table["BLOOD_TAX"] == 80
    assert cfg.reward_table["win"] == 0


@pytest.mark.parametrize(
    "key,value",
    [
        ("price.BLOOD_TAX", 0),
        ("duration.IRON_WILL", -1),
        ("bucket_capacity", 0),
        ("reward.win", -1),
        ("reward.accuracy_threshold_pct", 0),
        ("reward.accuracy_threshold_pct", 101),
        ("reward.participation_progress_threshold_pct", 100.5),
        ("event_budget_per_second", "100"),
        ("inventory_cap", True),
    ],
)
def test_invalid_values_name_only_the_key(key: str, value: object) -> None:
    with pytest.raises(ConfigError) as ei:
        GameConfig.from_mapping({key: value})
    assert ei.value.keys == [key]
    assert str(value) not in str(ei.value) or str(value) in key


def test_legacy_power_keys_are_ignored() -> None:
    """Req 45.3: price/duration keys of the removed Powers are ignored, even if invalid."""
    cfg = GameConfig.from_mapping(
        {"price.FLIP_CURSE": 0, "duration.FOG_OF_FEAR": -1, "price.FOG_OF_FEAR": 9}
    )
    assert "FLIP_CURSE" not in cfg.price_table and "FOG_OF_FEAR" not in cfg.power_durations
    assert cfg.price_table == GameConfig.defaults().price_table


def test_unknown_key_rejected_and_quantity_range_checked() -> None:
    with pytest.raises(ConfigError) as ei:
        GameConfig.from_mapping({"nope": 1})
    assert ei.value.keys == ["nope"]
    with pytest.raises(ConfigError):
        GameConfig.from_mapping({"purchase_quantity_min": 11})


def test_settings_missing_keys_reported_without_values(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv("DATABASE_URL", raising=False)
    monkeypatch.delenv("TOKEN_HASH_KEY", raising=False)
    with pytest.raises(ConfigError) as ei:
        Settings(_env_file=None).validate_required()
    assert ei.value.keys == ["DATABASE_URL", "TOKEN_HASH_KEY"]


def test_settings_parsing(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("DATABASE_URL", DB_URL)
    monkeypatch.setenv("TOKEN_HASH_KEY", "k" * 32)
    monkeypatch.setenv("CORS_ORIGINS", "https://a.example, https://b.example")
    monkeypatch.setenv("TRUSTED_FORWARDED_HEADER", "X-Forwarded-For")
    s = Settings(_env_file=None)
    s.validate_required()
    assert s.cors_origins_list == ["https://a.example", "https://b.example"]
    assert s.trusted_forwarded_header == "X-Forwarded-For"
    assert DB_URL in s.secret_values()


def test_redact_connection_string_and_password() -> None:
    out = redact_text(f"connect failed for {DB_URL} and mysql://u:pw@h/db")
    assert "s3cretPW" not in out and "pw@" not in out
    assert REDACTED in out


def test_redact_tokens_and_hashes() -> None:
    token = "A" * 43
    digest = "ab" * 32
    out = redact_text(f"token={token} hash {digest} Authorization: Bearer xyz.abc player_token=hello")
    assert token not in out and digest not in out
    assert "xyz.abc" not in out and "hello" not in out


def test_redact_known_secret_value() -> None:
    assert "my-service-key" not in redact_text("key my-service-key used", ["my-service-key"])


def test_filter_redacts_message_args_and_exceptions() -> None:
    f = RedactionFilter([DB_URL, "svc-role-key-123"])
    try:
        raise RuntimeError("bad svc-role-key-123")
    except RuntimeError:
        import sys
        exc_info = sys.exc_info()
    rec = logging.LogRecord("t", logging.ERROR, __file__, 1, "db %s tok %s", (DB_URL, "B" * 43), exc_info)
    assert f.filter(rec)
    text = rec.getMessage() + (rec.exc_text or "")
    assert "s3cretPW" not in text and "B" * 43 not in text and "svc-role-key-123" not in text
    assert rec.args is None and rec.exc_info is None


async def test_lifespan_refuses_to_start_without_settings(
    monkeypatch: pytest.MonkeyPatch, caplog: pytest.LogCaptureFixture
) -> None:
    from app.main import app, lifespan

    monkeypatch.delenv("DATABASE_URL", raising=False)
    monkeypatch.delenv("TOKEN_HASH_KEY", raising=False)
    monkeypatch.delenv("CORS_ORIGINS", raising=False)
    monkeypatch.delenv("HEXTYPE_SKIP_DB", raising=False)
    monkeypatch.setenv("HEXTYPE_ENV_FILE", "")  # never read a real dotenv file
    with caplog.at_level(logging.ERROR):
        with pytest.raises(ConfigError):
            async with lifespan(app):
                pass
    assert "DATABASE_URL" in caplog.text and "TOKEN_HASH_KEY" in caplog.text


async def test_lifespan_starts_with_valid_settings(monkeypatch: pytest.MonkeyPatch) -> None:
    from app.main import app, lifespan

    monkeypatch.setenv("DATABASE_URL", DB_URL)
    monkeypatch.setenv("TOKEN_HASH_KEY", "k" * 32)
    monkeypatch.setenv("HEXTYPE_SKIP_DB", "1")
    async with lifespan(app):
        assert app.state.game_config.price_table["PHANTOM_FINGERS"] == 100
    assert app.state.auth_service is None  # no pool -> no auth service (503 / 'unavailable')


def test_env_files_default_order_and_override(monkeypatch: pytest.MonkeyPatch, tmp_path) -> None:
    from app.config import env_files

    monkeypatch.delenv("HEXTYPE_ENV_FILE", raising=False)
    files = env_files()
    # repo-root .env first (lower precedence), backend/.env last (higher), cwd independent
    assert [f.replace("\\", "/").rsplit("/", 2)[-2:] for f in files][1] == ["backend", ".env"]
    assert files[0].replace("\\", "/").endswith("hextype/.env") or files[0].endswith(".env")
    monkeypatch.setenv("HEXTYPE_ENV_FILE", "")
    assert env_files() == ()
    monkeypatch.setenv("HEXTYPE_ENV_FILE", "x.env")
    assert env_files() == ("x.env",)


def test_settings_load_dotenv_and_env_wins(monkeypatch: pytest.MonkeyPatch, tmp_path) -> None:
    f = tmp_path / "t.env"
    f.write_text("DATABASE_URL=from-file\nTOKEN_HASH_KEY=file-key\n")
    monkeypatch.setenv("HEXTYPE_ENV_FILE", str(f))
    monkeypatch.delenv("DATABASE_URL", raising=False)
    monkeypatch.setenv("TOKEN_HASH_KEY", "from-env")
    s = Settings()
    assert s.DATABASE_URL == "from-file" and s.TOKEN_HASH_KEY == "from-env"


def test_matchmaking_defaults_and_validation() -> None:
    cfg = GameConfig.from_mapping({})
    assert cfg["match_found_delay_seconds"] == 2
    assert cfg["matchmaking_event_limit"] == 10
    assert cfg["matchmaking_event_window_seconds"] == 60
    assert GameConfig.from_mapping({"match_found_delay_seconds": 5})["match_found_delay_seconds"] == 5
    for key in ("match_found_delay_seconds", "matchmaking_event_limit", "matchmaking_event_window_seconds"):
        with pytest.raises(ConfigError) as exc:
            GameConfig.from_mapping({key: 0})
        assert exc.value.keys == [key]
