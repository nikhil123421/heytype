"""Economy service: purchase orchestration and match reward processing.

Requirements 25.10, 26.1, 26.2, 28.1, 28.11, 28.12, 28.13, 39.7, 39.8, 39.9.

Transport-agnostic. The HTTP routes (12.x), Socket.IO handlers (11.x) and the
background scheduling loop (10.9) call the public methods defined here.

Decisions:
* ``is_player_in_active_match`` must be injected (the room/match services do
  not exist yet); there is no default, so a wiring mistake fails loudly instead
  of silently allowing purchases during a race (Req 28.12).
* The purchase rate limit (Req 28.13, 40.6) counts every purchase request of a
  Player, including ones later rejected for format or for being in a Match. The
  requirements are silent on this; counting all requests is the stricter reading
  of "at most 10 purchase requests per 10 seconds". The limit is checked first.
* Match results are passed in as the small dataclasses below, decoupled from
  ``domain.room``/``domain.match``; 10.x adapts its Match into them.
  Ratios (``peak_progress``, ``accuracy``) are UNROUNDED 0.0-1.0 values;
  entitlements are decided from them (Req 9.12, 12.9, 25.7) and only then are
  the display columns rounded.
* Results that cannot be persisted after the repository's retries are kept in
  memory and retried by ``retry_unpersisted`` (Req 39.8). They are lost if the
  process restarts (Known MVP Limitation).
"""

from __future__ import annotations

import asyncio
import logging
import time
from dataclasses import dataclass, field
from datetime import datetime
from typing import Any, Awaitable, Callable, Mapping, Sequence
from uuid import UUID

from app.config import POWERS, GameConfig
from app.domain import economy, typing_engine
from app.domain.rate_limit import FixedWindowCounterState, try_increment
from app.repositories import (
    inventory_repo,
    matches_repo,
    players_repo,
    rewards_repo,
)
from app.repositories.matches_repo import MatchPlayerRow

logger = logging.getLogger("hextype.economy")

RATE_LIMITED = "rate_limited"
IN_MATCH = "in_match"

POWER_DESCRIPTIONS: dict[str, str] = {
    "FLIP_CURSE": "Turns the target's typing arena upside down.",
    "DOUBLE_TAP_CURSE": "Forces the target to press each key twice.",
    "FOG_OF_FEAR": "Blurs the target's passage text.",
    "PHANTOM_FINGERS": "The target's keypresses become phantom placeholders.",
}


class EconomyError(Exception):
    """A rejected economy request. ``code`` is the stable error code."""

    def __init__(self, code: str, message: str = "") -> None:
        self.code = code
        super().__init__(message or code)


# --- Shop -------------------------------------------------------------------

@dataclass(frozen=True)
class ShopItem:
    power: str
    description: str
    duration_seconds: int
    price: int


@dataclass(frozen=True)
class ShopView:
    items: list[ShopItem]
    coin_balance: int
    inventory: dict[str, int]


@dataclass(frozen=True)
class PurchaseOutcome:
    """Data for the client after a successful purchase (Req 28.11)."""

    coin_balance: int
    inventory: dict[str, int]
    replayed: bool = False


# --- Match result inputs ----------------------------------------------------

@dataclass(frozen=True)
class PlayerMatchResult:
    player_id: UUID
    rank: int
    finished: bool
    peak_progress: float  # unrounded ratio 0.0-1.0
    accuracy: float  # unrounded ratio 0.0-1.0 (1.0 when no Counted_Keystrokes)
    wpm: float | None = None
    elapsed_typing_seconds: float | None = None
    present_at_start: bool = True


@dataclass(frozen=True)
class ClosedMatchResult:
    match_id: UUID
    room_code: str
    passage_id: str
    winner_id: UUID | None
    started_at: datetime
    closed_at: datetime
    players: Sequence[PlayerMatchResult]


# --- Timed match inputs (Requirement 43, task 22.8) --------------------------

@dataclass(frozen=True)
class TimedPlayerMatchResult:
    """One Player of a closed timed Match. All counts are exact integers (no rounding)."""

    player_id: UUID
    rank: int
    result: str  # "FINISHED" (Full_Time_Player) or "DNF"
    correct_chars: int  # Correct_Prefix length at closure, or at the DNF instant
    counted_correct: int
    counted_total: int
    present_at_start: bool = True
    elapsed_typing_seconds: float | None = None


@dataclass(frozen=True)
class TimedClosedMatchResult:
    """A closed timed Match, ready for ``EconomyService.close_and_pay`` (task 22.7 builds this).

    ``passage_ids`` is the ordered id list of the Text_Stream (first id is stored in
    ``matches.passage_id``); ``stream_length`` is only used for the audit column
    ``peak_progress`` (correct_chars / stream_length).
    """

    match_id: UUID
    room_code: str
    passage_ids: Sequence[str]
    winner_id: UUID | None
    started_at: datetime
    closed_at: datetime
    duration_seconds: int
    stream_length: int
    players: Sequence[TimedPlayerMatchResult]

    @property
    def passage_id(self) -> str:
        return self.passage_ids[0]


@dataclass(frozen=True)
class CloseResult:
    match_id: UUID
    persisted: bool  # False: kept in memory for retry_unpersisted (Req 39.8)
    payment: rewards_repo.PaymentResult | None  # None: not paid yet (stays UNPAID)


@dataclass(frozen=True)
class ReprocessReport:
    ran: bool  # False when another pass was already running (Req 39.7)
    paid: list[UUID] = field(default_factory=list)
    failed: list[UUID] = field(default_factory=list)


def build_match_rows(
    result: ClosedMatchResult, reward_table: Mapping[str, int]
) -> list[MatchPlayerRow]:
    """Per-Player rows with entitlements decided from unrounded values (Req 25, 26.1)."""
    view = economy.MatchResultView(
        players=[
            economy.PlayerResultView(
                player_id=str(p.player_id),
                peak_progress=p.peak_progress,
                finished=p.finished,
                accuracy=p.accuracy,
                present_at_start=p.present_at_start,
            )
            for p in result.players
        ]
    )
    winner = str(result.winner_id) if result.winner_id is not None else None
    granted: dict[str, list[str]] = {}
    for ent in economy.compute_entitlements(view, winner, reward_table):
        granted.setdefault(ent.player_id, []).append(ent.reward_type)

    rows: list[MatchPlayerRow] = []
    for p in sorted(result.players, key=lambda x: x.rank):
        rows.append(
            MatchPlayerRow(
                player_id=p.player_id,
                rank=p.rank,
                result="FINISHED" if p.finished else "DNF",
                wpm=None if p.wpm is None else round(p.wpm, 1),
                accuracy=round(p.accuracy * 100, 1),
                peak_progress=round(p.peak_progress * 100, 2),
                elapsed_typing_seconds=p.elapsed_typing_seconds,
                is_winner=result.winner_id is not None and p.player_id == result.winner_id,
                entitlements=tuple(granted.get(str(p.player_id), ())),
            )
        )
    return rows


def build_timed_match_rows(
    result: TimedClosedMatchResult, reward_table: Mapping[str, int], reward_min_wpm: int
) -> list[MatchPlayerRow]:
    """Per-Player rows of a timed Match; entitlements from exact integers (Req 43.15, 43.16)."""
    view = economy.TimedMatchResultView(
        players=[
            economy.TimedPlayerResult(
                player_id=str(p.player_id),
                correct_chars=p.correct_chars,
                correct_counted=p.counted_correct,
                total_counted=p.counted_total,
                result="FINISHED" if p.result == "FINISHED" else "DNF",
                present_at_start=p.present_at_start,
            )
            for p in result.players
        ]
    )
    winner = str(result.winner_id) if result.winner_id is not None else None
    granted: dict[str, list[str]] = {}
    for ent in economy.compute_timed_entitlements(
        view, winner, reward_table, result.duration_seconds, reward_min_wpm
    ):
        granted.setdefault(ent.player_id, []).append(ent.reward_type)

    rows: list[MatchPlayerRow] = []
    for p in sorted(result.players, key=lambda x: x.rank):
        accuracy = 100.0 if p.counted_total == 0 else 100 * p.counted_correct / p.counted_total
        wpm = None
        if p.result == "FINISHED" and result.duration_seconds > 0:
            wpm = round(p.correct_chars / 5 / (result.duration_seconds / 60), 1)
        progress = (
            min(100.0, 100 * p.correct_chars / result.stream_length) if result.stream_length > 0 else 0.0
        )
        rows.append(
            MatchPlayerRow(
                player_id=p.player_id,
                rank=p.rank,
                result="FINISHED" if p.result == "FINISHED" else "DNF",
                wpm=wpm,
                accuracy=round(accuracy, 1),
                peak_progress=round(progress, 2),
                elapsed_typing_seconds=p.elapsed_typing_seconds,
                is_winner=result.winner_id is not None and p.player_id == result.winner_id,
                entitlements=tuple(granted.get(str(p.player_id), ())),
                correct_chars=p.correct_chars,
            )
        )
    return rows


class EconomyService:
    def __init__(
        self,
        pool: Any,
        config: GameConfig,
        is_player_in_active_match: Callable[[UUID], bool],
        *,
        clock: Callable[[], float] = time.monotonic,
        retry_backoff: float | None = None,
    ) -> None:
        self._pool = pool
        self._config = config
        self._in_match = is_player_in_active_match
        self._clock = clock
        self._backoff = retry_backoff
        self._purchase_windows: dict[UUID, FixedWindowCounterState] = {}
        self._unpersisted: dict[
            UUID, tuple[ClosedMatchResult | TimedClosedMatchResult, list[MatchPlayerRow]]
        ] = {}
        self._reprocess_lock = asyncio.Lock()
        self._retry_lock = asyncio.Lock()

    # --- shop / purchases -------------------------------------------------

    def catalog(self) -> list[ShopItem]:
        """Powers with description, duration and current price (Req 27.4, 28.1)."""
        prices = self._config.price_table
        durations = self._config.power_durations
        return [ShopItem(p, POWER_DESCRIPTIONS[p], durations[p], prices[p]) for p in POWERS]

    async def get_shop(self, player_id: UUID) -> ShopView:
        """Catalog plus the Player's balance and owned charges (Req 28.1)."""
        async with self._pool.acquire() as conn:
            balances = await players_repo.get_balances(conn, [player_id])
            inventory = await inventory_repo.get_inventory(conn, player_id)
        if player_id not in balances:
            raise EconomyError(players_repo.PlayerNotFound.code, "player not found")
        return ShopView(self.catalog(), balances[player_id], inventory)

    def _check_purchase_rate(self, player_id: UUID) -> bool:
        now = self._clock()
        state = self._purchase_windows.get(player_id) or FixedWindowCounterState(now, 0)
        ok, state = try_increment(
            state, now, self._config["purchase_window_seconds"], self._config["purchase_limit"]
        )
        self._purchase_windows[player_id] = state
        return ok

    def evict_expired_limits(self) -> int:
        """Drop purchase windows that have fully elapsed; return how many."""
        now = self._clock()
        window = self._config["purchase_window_seconds"]
        stale = [p for p, s in self._purchase_windows.items() if now >= s.window_start + window]
        for p in stale:
            del self._purchase_windows[p]
        return len(stale)

    async def purchase(
        self, player_id: UUID, purchase_id: Any, power: Any, quantity: Any
    ) -> PurchaseOutcome:
        """Buy Power_Charges. Raises ``EconomyError`` with a stable ``code``.

        Codes: rate_limited, in_match, and the ``PurchaseError`` codes of
        ``players_repo`` (invalid_purchase_id, invalid_purchase_request,
        insufficient_balance, inventory_cap_exceeded, purchase_id_conflict,
        player_not_found). Other database failures propagate unchanged.
        """
        if not self._check_purchase_rate(player_id):  # Req 28.13, 40.6
            raise EconomyError(RATE_LIMITED, "too many purchase requests")
        if self._in_match(player_id):  # Req 28.12
            raise EconomyError(IN_MATCH, "purchases are not allowed during a match")
        kwargs: dict[str, Any] = {}
        if self._backoff is not None:
            kwargs["backoff"] = self._backoff
        try:
            res = await players_repo.purchase_power_charges(
                self._pool,
                player_id,
                purchase_id,
                power,
                quantity,
                price_table=self._config.price_table,
                quantity_min=self._config["purchase_quantity_min"],
                quantity_max=self._config["purchase_quantity_max"],
                inventory_cap=self._config["inventory_cap"],
                retries=self._config["payment_retries"],
                **kwargs,
            )
        except players_repo.PurchaseError as exc:
            raise EconomyError(exc.code, str(exc)) from exc
        logger.info("purchase player=%s power=%s qty=%s replayed=%s", player_id, power, quantity, res.replayed)
        return PurchaseOutcome(res.coin_balance, res.inventory, res.replayed)

    # --- rewards ------------------------------------------------------------

    def _pay_kwargs(self) -> dict[str, Any]:
        kw: dict[str, Any] = {
            "reward_table": self._config.reward_table,
            "window_minutes": self._config["reward.cap_window_minutes"],
            "retries": self._config["payment_retries"],
        }
        if self._backoff is not None:
            kw["backoff"] = self._backoff
        return kw

    def _rows_for(self, result: ClosedMatchResult | TimedClosedMatchResult) -> list[MatchPlayerRow]:
        if isinstance(result, TimedClosedMatchResult):
            return build_timed_match_rows(
                result, self._config.reward_table, self._config["reward_min_wpm"]
            )
        return build_match_rows(result, self._config.reward_table)

    async def _persist(
        self, result: ClosedMatchResult | TimedClosedMatchResult, rows: list[MatchPlayerRow]
    ) -> None:
        kw: dict[str, Any] = {"retries": self._config["payment_retries"]}
        if self._backoff is not None:
            kw["backoff"] = self._backoff
        if isinstance(result, TimedClosedMatchResult):
            kw["duration_seconds"] = result.duration_seconds
            kw["passage_ids"] = list(result.passage_ids)
        await matches_repo.persist_closed_match(
            self._pool,
            result.match_id,
            result.room_code,
            result.passage_id,
            result.winner_id,
            result.started_at,
            result.closed_at,
            rows,
            **kw,
        )

    async def _try_pay(self, match_id: UUID) -> rewards_repo.PaymentResult | None:
        try:
            return await rewards_repo.pay_match_rewards(self._pool, match_id, **self._pay_kwargs())
        except Exception as exc:
            # Match stays UNPAID; reprocess_unpaid picks it up (Req 26.10).
            logger.error("payment of match %s failed (%s); left UNPAID", match_id, type(exc).__name__)
            return None

    async def close_and_pay(self, result: ClosedMatchResult | TimedClosedMatchResult) -> CloseResult:
        """Persist a closed Match as UNPAID, then pay its rewards (Req 26.1, 26.2).

        Never raises for database failures. If persistence fails the result is
        kept in memory for ``retry_unpersisted`` (Req 39.8); if payment fails
        the Match stays UNPAID for ``reprocess_unpaid``. Each reward type is
        paid at most once per Player per Match by the ledger key (Req 25.10).
        """
        rows = self._rows_for(result)
        try:
            await self._persist(result, rows)
        except Exception as exc:
            logger.error(
                "could not persist match %s (%s); kept in memory for retry",
                result.match_id, type(exc).__name__,
            )
            self._unpersisted[result.match_id] = (result, rows)
            return CloseResult(result.match_id, False, None)
        self._unpersisted.pop(result.match_id, None)
        payment = await self._try_pay(result.match_id)
        return CloseResult(result.match_id, True, payment)

    @property
    def unpersisted_match_ids(self) -> list[UUID]:
        return list(self._unpersisted)

    async def retry_unpersisted(self) -> list[CloseResult]:
        """Retry persisting (then paying) every in-memory result (Req 39.8)."""
        results: list[CloseResult] = []
        async with self._retry_lock:
            for match_id, (result, rows) in list(self._unpersisted.items()):
                try:
                    await self._persist(result, rows)
                except Exception as exc:
                    logger.warning(
                        "retry persisting match %s failed (%s)", match_id, type(exc).__name__
                    )
                    results.append(CloseResult(match_id, False, None))
                    continue
                self._unpersisted.pop(match_id, None)
                results.append(CloseResult(match_id, True, await self._try_pay(match_id)))
        return results

    async def reprocess_unpaid(self, limit: int = 100) -> ReprocessReport:
        """One pass over UNPAID Matches (Req 39.4-39.7, 39.9).

        At most one pass runs at a time; a concurrent call returns
        ``ReprocessReport(ran=False)``. The Reward_Cap is evaluated at the
        payment transaction time, and PAID/ledger idempotency prevents double
        payment (Req 39.6).
        """
        if self._reprocess_lock.locked():
            return ReprocessReport(ran=False)
        async with self._reprocess_lock:
            async with self._pool.acquire() as conn:
                ids = await matches_repo.list_unpaid_match_ids(conn, limit)
            paid: list[UUID] = []
            failed: list[UUID] = []
            for match_id in ids:
                payment = await self._try_pay(match_id)
                if payment is None:
                    failed.append(match_id)
                    outcome, count = "failed", 0
                else:
                    paid.append(match_id)
                    outcome, count = "paid", len(payment.balances)
                logger.info(
                    "reprocess match=%s players=%d outcome=%s", match_id, count, outcome
                )
            return ReprocessReport(True, paid, failed)
