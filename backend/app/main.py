"""Application entrypoint: FastAPI app wrapped by the Socket.IO ASGI app.

Run with ``uvicorn app.main:asgi_app`` (single worker process, Req 33.8).

Startup sequence (``lifespan``)
-------------------------------
1. Load ``Settings`` and validate required keys; build ``GameConfig`` defaults.
   Refuse to start on failure, logging key names only (Req 27.3, 34.8).
2. Create the asyncpg pool and merge ``app_config`` overrides into ``GameConfig``.
3. Migration CHECK (never applies): every ``migrations/NNNN_*.sql`` must be in
   ``schema_migrations``. Apply them with ``python -m app.repositories.db migrate``.
   Missing migrations or an empty Passage_Library keep ``/ready`` at 503.
4. Load the Passage_Library into memory.
5. Build the services (Match, Economy, Power, Room), ConnectionLifecycle and
   BackgroundJobs, register every Socket.IO handler.
6. ``BackgroundJobs.start()``: sweeps, and the immediate unpaid-match
   reprocessing pass (Req 39.4). No Rooms/Matches exist at this point (39.1).

Shutdown: stop jobs, close progress broadcasters, stop room timers and
workers, drain pending payments, close the pool.

``HEXTYPE_SKIP_DB=1`` (tests) skips the pool and all DB-backed services;
``/ready`` then reports not ready.
"""

from __future__ import annotations

import logging
import os
import time
from contextlib import asynccontextmanager
from types import SimpleNamespace
from typing import Any, AsyncIterator
from uuid import UUID

import asyncpg
import socketio
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.api import health, registration, session, shop, stats
from app.api.errors import install_error_handlers
from app.api.rate_limits import AddressRateLimiter
from app.domain import text_stream
from app.config import ConfigError, GameConfig, Settings, test_only_config_overrides
from app.logging_setup import setup_logging
from app.realtime.connection_lifecycle import ConnectionLifecycle, LifecycleDeps
from app.realtime.handlers_ai import AiHandlerDeps, register_ai_handlers
from app.realtime.handlers_match import MatchHandlerDeps, register_match_handlers
from app.realtime.handlers_matchmaking import (
    MatchmakingHandlerDeps,
    make_room_membership_hooks,
    register_matchmaking_handlers,
)
from app.realtime.handlers_power import register_power_handlers
from app.realtime.handlers_room import RoomHandlerDeps, make_notifier, register_room_handlers
from app.realtime.handlers_shop import register_shop_handlers
from app.realtime.handlers_time import register_time_handlers
from app.realtime.server import RealtimeServer, allowed_origins, create_sio
from app.repositories import inventory_repo
from app.repositories.db import create_pool, load_config_overrides, missing_migrations
from app.repositories.passages_repo import load_passages
from app.services.ai_service import AiService
from app.services.auth_service import AuthService
from app.services.background_jobs import BackgroundJobs
from app.services.economy_service import EconomyService
from app.services.guest_store import is_guest_id
from app.services.supabase_auth import SupabaseVerifier
from app.services.match_service import MatchService
from app.services.matchmaking_service import MatchmakingService
from app.services.power_service import PowerService
from app.services.room_service import RoomService

logger = logging.getLogger("hextype.startup")

# Set to "1" (tests only) to start without a database.
SKIP_DB_ENV = "HEXTYPE_SKIP_DB"

# Does not block readiness: guest play does not need it.
OPTIONAL_MIGRATION = "0009_google_auth.sql"


def to_epoch_ms(t: float) -> int:
    """Shared converter: Game_Server_Clock (monotonic) seconds -> epoch milliseconds."""
    return int((time.time() + (t - time.monotonic())) * 1000)


def load_and_validate_config() -> tuple[Settings, GameConfig]:
    """Load ``Settings`` from the environment and build the ``GameConfig``.

    Raises ``ConfigError`` (key names only) on any problem.
    """
    settings = Settings()
    setup_logging(settings.secret_values())
    settings.validate_required()
    game_config = GameConfig.from_mapping({})
    return settings, game_config


async def build_services(
    app: FastAPI, pool: Any, game_config: GameConfig, passages: list[tuple[str, str]]
) -> SimpleNamespace:
    """Construct and wire every service and Socket.IO handler. Returns the pieces."""
    notifier = make_notifier(sio, lambda: realtime.channels)
    holder: dict[str, Any] = {}
    guests = app.state.auth_service.guests  # in-memory guest accounts (never in the database)

    # EconomyService needs the room check; MatchService needs the economy: late-bound.
    economy = EconomyService(
        pool, game_config, is_player_in_active_match=lambda pid: holder["rooms"].is_player_in_active_match(pid),
        guests=guests,
    )
    match_service = MatchService(game_config, economy, notifier, to_epoch_ms=to_epoch_ms)
    power_service = PowerService(match_service, pool, game_config, to_epoch_ms=to_epoch_ms, guests=guests)
    async def owned_charges(player_id: str) -> dict[str, int]:
        if is_guest_id(player_id):
            guest = guests.get(player_id)
            return dict(guest.inventory) if guest is not None else {}
        async with pool.acquire() as conn:
            return await inventory_repo.get_inventory(conn, UUID(player_id))

    room_service = RoomService(
        match_service, game_config, notifier,
        passages=lambda: passages, to_epoch_ms=to_epoch_ms,
        inventory_lookup=owned_charges,
    )
    holder["rooms"] = room_service

    on_paired, on_dissolved = make_room_membership_hooks(realtime)
    matchmaking = MatchmakingService(
        room_service, game_config, notifier, to_epoch_ms=to_epoch_ms,
        on_paired=on_paired, on_dissolved=on_dissolved,
    )  # also installs room_service.set_matchmaking_hooks
    lifecycle = ConnectionLifecycle(
        realtime,
        LifecycleDeps(room_service, match_service, to_epoch_ms=to_epoch_ms, matchmaking=matchmaking),
    )
    # No on_drop: "stopped responding" (Req 23.6) is detected by the Engine.IO
    # ping/pong heartbeat configured in create_sio. Dropping on app-event silence
    # disconnected idle but healthy players (reading, waiting, results screen).
    jobs = BackgroundJobs(
        match_service, room_service, game_config, economy,
        on_drop=None, to_epoch_ms=to_epoch_ms,
    )
    lifecycle.jobs = jobs
    app.state.background_jobs = jobs
    lifecycle.install()

    register_room_handlers(realtime, RoomHandlerDeps(room_service, username_for=lifecycle.username_for))
    register_matchmaking_handlers(
        realtime, MatchmakingHandlerDeps(matchmaking, username_for=lifecycle.username_for)
    )
    match_handlers = register_match_handlers(
        realtime,
        MatchHandlerDeps(
            match_service, room_service.registry, notifier, game_config, to_epoch_ms=to_epoch_ms
        ),
    )
    register_power_handlers(
        realtime, SimpleNamespace(power_service=power_service, registry=room_service.registry)
    )
    register_shop_handlers(realtime, SimpleNamespace(economy_service=economy))
    register_time_handlers(realtime)
    ai_service = AiService(
        room_service, match_service, power_service,
        on_room_created=on_paired, on_progress=match_handlers.notify_progress,
    )
    register_ai_handlers(realtime, AiHandlerDeps(ai_service, username_for=lifecycle.username_for))
    return SimpleNamespace(
        ai_service=ai_service,
        economy=economy, match_service=match_service, power_service=power_service,
        room_service=room_service, matchmaking=matchmaking, lifecycle=lifecycle, jobs=jobs, match_handlers=match_handlers,
    )


@asynccontextmanager
async def lifespan(app: FastAPI) -> AsyncIterator[None]:
    """Validate configuration, build services, run jobs, tear down on exit."""
    try:
        settings, game_config = load_and_validate_config()
    except ConfigError as exc:
        logger.error("Refusing to start: %s", exc)
        raise
    pool = None
    app.state.ready = False
    app.state.not_ready_reason = "database disabled"
    services = None
    passages: list[tuple[str, str]] = []
    if os.environ.get(SKIP_DB_ENV) == "1":
        logger.warning("%s=1: skipping database pool and app_config overrides", SKIP_DB_ENV)
    else:
        pool = await create_pool(settings.DATABASE_URL)
        try:
            try:
                overrides = await load_config_overrides(pool)
            except asyncpg.UndefinedTableError:
                logger.warning("app_config table missing; run migrations. Using defaults")
                overrides = {}
            game_config = GameConfig.from_mapping({**overrides, **test_only_config_overrides()})
            missing = await missing_migrations(pool)
            if OPTIONAL_MIGRATION in missing:  # guests work without it; Google sign-in needs it
                logger.warning("migration %s not applied: Google sign-in is unavailable", OPTIONAL_MIGRATION)
                missing = [m for m in missing if m != OPTIONAL_MIGRATION]
            if missing:
                logger.error("migrations not applied: %s", ", ".join(missing))
                app.state.not_ready_reason = "migrations missing"
            else:
                passages = await load_passages(pool)
                if not passages:
                    logger.error("passage library is empty")
                    app.state.not_ready_reason = "no passages"
                else:
                    # Req 43.3: refuse to start if the library cannot supply a stream.
                    try:
                        text_stream.check_library(passages, game_config["min_stream_length"])
                    except text_stream.LibraryTooShort:
                        logger.error(
                            "passage library total length is below min_stream_length (%s)",
                            game_config["min_stream_length"],
                        )
                        raise
                    app.state.ready = True
                    app.state.not_ready_reason = ""
        except Exception:
            await pool.close()
            raise
    app.state.settings = settings
    app.state.game_config = game_config
    app.state.db_pool = pool
    app.state.address_limiter = AddressRateLimiter()
    # No pool (HEXTYPE_SKIP_DB): no auth service; HTTP answers 503 and the
    # Socket.IO handshake is refused as "unavailable".
    verifier = (
        SupabaseVerifier(settings.SUPABASE_URL, settings.SUPABASE_JWT_SECRET)
        if settings.SUPABASE_URL.strip()
        else None
    )
    app.state.auth_service = (
        AuthService(pool, settings.TOKEN_HASH_KEY, game_config, verifier=verifier)
        if pool is not None
        else None
    )
    try:
        if pool is not None:
            services = await build_services(app, pool, game_config, passages)
            app.state.economy_service = services.economy
            app.state.match_service = services.match_service
            app.state.power_service = services.power_service
            app.state.room_service = services.room_service
            app.state.matchmaking_service = services.matchmaking
            app.state.lifecycle = services.lifecycle
            services.jobs.start()  # includes startup unpaid reprocessing (39.4)
        yield
    finally:
        if services is not None:
            await services.jobs.stop()
            await services.ai_service.shutdown()
            await services.match_handlers.close()
            await services.room_service.shutdown()
            for code in list(services.room_service.registry.rooms):
                await services.match_service.unregister_room(code)
            await services.match_service.drain()
        if pool is not None:
            await pool.close()


app = FastAPI(title="HEYTYPE", lifespan=lifespan)
app.state.game_config = GameConfig.defaults()
app.state.address_limiter = AddressRateLimiter()
install_error_handlers(app)
_settings_at_import = Settings()
_cors_origins = allowed_origins(_settings_at_import)
app.add_middleware(
    CORSMiddleware,
    allow_origins=_cors_origins,  # never "*" (Req 35.5)
    allow_methods=["GET", "POST", "PATCH", "HEAD", "OPTIONS"],
    allow_headers=["Authorization", "Content-Type"],
)
app.include_router(registration.router)
app.include_router(session.router)
app.include_router(shop.router)
app.include_router(stats.router)
# /health and /ready are the only other unauthenticated routes (Req 35.7, 38.8).
app.include_router(health.router)

sio = create_sio(_settings_at_import)
# Handshake auth, sid binding and the Event_Budget; handlers register in the lifespan.
realtime = RealtimeServer(sio, app.state)

# Outer CORSMiddleware ensures even unhandled FastAPI ServerErrorMiddleware 500s keep CORS headers.
_http_with_cors = CORSMiddleware(
    app,
    allow_origins=_cors_origins,
    allow_methods=["GET", "POST", "PATCH", "HEAD", "OPTIONS"],
    allow_headers=["Authorization", "Content-Type"],
)
asgi_app = socketio.ASGIApp(sio, other_asgi_app=_http_with_cors)
