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

from app.config import POWER_CATEGORY, POWERS, SELF_POWERS, GameConfig
from app.domain import economy, typing_engine
from app.domain.rate_limit import FixedWindowCounterState, try_increment
from app.repositories import (
    inventory_repo,
    matches_repo,
    players_repo,
    rewards_repo,
)
from app.repositories.matches_repo import MatchPlayerRow
from app.services.guest_store import GuestStore, is_guest_id

logger = logging.getLogger("hextype.economy")

RATE_LIMITED = "rate_limited"
IN_MATCH = "in_match"

POWER_DESCRIPTIONS: dict[str, str] = {
    "PHANTOM_FINGERS": "Typed keypresses appear as phantom placeholders.",
    "SHADOW_FLICKER": "Plunges the screen into darkness except around your cursor.",
    "SUDDEN_SHIFT": "Randomly capitalizes letters in the target's passage.",
    "DOUBLE_TAP_CURSE": "Forces the target to press each key twice.",
    "MIRROR_CURSE": "Flips the target's typing arena horizontally (right-to-left).",
    "BACKSPACE_BAN": "Disables the target's Backspace key, locking in every mistake.",
    "EXORCISM": "Immediately cleanses any active curse affecting you.",
    "IRON_WILL": "Grants a protective ward that blocks the next incoming curse.",
    "BLOOD_TAX": "Every typo deletes the target's previous two words.",
    "ADRENALINE_RUSH": "Auto-corrects minor typos instantly so your momentum never breaks.",
    "INVERT_CURSE": "Flips the target's typing arena upside down.",
    "THE_WATCHER": "A pale eye locks onto the target's cursor before filling the frame.",
    "THE_VISITOR": "A distorted silhouette lunges across the target's screen and dissolves into static.",
}


POWER_NAMES: dict[str, str] = {
    "PHANTOM_FINGERS": "Phantom Fingers",
    "SHADOW_FLICKER": "Shadow Flicker",
    "SUDDEN_SHIFT": "Sudden Shift",
    "DOUBLE_TAP_CURSE": "Double Tap Curse",
    "MIRROR_CURSE": "Mirror Curse",
    "BACKSPACE_BAN": "Backspace Ban",
    "EXORCISM": "Exorcism",
    "IRON_WILL": "Iron Will",
    "BLOOD_TAX": "Blood Tax",
    "ADRENALINE_RUSH": "Adrenaline Rush",
    "INVERT_CURSE": "Invert Curse",
    "THE_WATCHER": "The Watcher",
    "THE_VISITOR": "The Visitor",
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
    category: str = ""
    name: str = ""
    target: str = "opponent"  # "opponent" or "self" (Req 45.4)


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
    net_wpm: float | None = None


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
    mode: str = "MULTIPLAYER"  # "AI": only human rows are persisted, AI reward table applies
    ai_difficulty: str | None = None
    # Guests (in-memory accounts, ids "guest-<uuid>") are never persisted; they are rewarded
    # in memory from the same entitlement rules. ``guest_winner_id`` is set if a guest won.
    guest_players: Sequence[TimedPlayerMatchResult] = ()
    guest_winner_id: str | None = None
    has_dnf: bool = False

    @property
    def passage_id(self) -> str:
        return self.passage_ids[0]


@dataclass(frozen=True)
class CloseResult:
    match_id: UUID
    persisted: bool  # False: kept in memory for retry_unpersisted (Req 39.8)
    payment: rewards_repo.PaymentResult | None  # None: not paid yet (stays UNPAID)
    guest_rewards: list[rewards_repo.RewardOutcome] = field(default_factory=list)


@dataclass(frozen=True)
class ReprocessReport:
    ran: bool  # False when another pass was already running (Req 39.7)
    paid: list[UUID] = field(default_factory=list)
    failed: list[UUID] = field(default_factory=list)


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
                net_wpm=p.net_wpm,
            )
            for p in result.players
        ],
        has_dnf=result.has_dnf,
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
            wpm = p.net_wpm if p.net_wpm is not None else round(p.correct_chars / 5 / (result.duration_seconds / 60), 1)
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
        guests: GuestStore | None = None,
    ) -> None:
        self.guests = guests if guests is not None else GuestStore()
        self._pool = pool
        self._config = config
        self._in_match = is_player_in_active_match
        self._clock = clock
        self._backoff = retry_backoff
        self._purchase_windows: dict[UUID, FixedWindowCounterState] = {}
        self._unpersisted: dict[
            UUID, tuple[TimedClosedMatchResult, list[MatchPlayerRow]]
        ] = {}
        self._reprocess_lock = asyncio.Lock()
        self._retry_lock = asyncio.Lock()

    # --- shop / purchases -------------------------------------------------

    def catalog(self) -> list[ShopItem]:
        """Powers with description, duration and current price (Req 27.4, 28.1)."""
        prices = self._config.price_table
        durations = self._config.power_durations
        return [
            ShopItem(
                p, POWER_DESCRIPTIONS[p], durations[p], prices[p], POWER_CATEGORY[p],
                POWER_NAMES[p], "self" if p in SELF_POWERS else "opponent",
            )
            for p in POWERS
        ]

    async def get_shop(self, player_id: UUID) -> ShopView:
        """Catalog plus the Player's balance and owned charges (Req 28.1)."""
        if is_guest_id(player_id):
            guest = self.guests.get(player_id)
            if guest is None:
                raise EconomyError(players_repo.PlayerNotFound.code, "player not found")
            return ShopView(self.catalog(), guest.coin_balance, dict(guest.inventory))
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
        if is_guest_id(player_id):  # in-memory account, same rules, no database
            try:
                balance, inventory, replayed = self.guests.purchase(
                    player_id, purchase_id, power, quantity,
                    price_table=self._config.price_table,
                    quantity_min=self._config["purchase_quantity_min"],
                    quantity_max=self._config["purchase_quantity_max"],
                    inventory_cap=self._config["inventory_cap"],
                )
            except players_repo.PurchaseError as exc:
                raise EconomyError(exc.code, str(exc)) from exc
            return PurchaseOutcome(balance, inventory, replayed)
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

    def _rows_for(self, result: TimedClosedMatchResult) -> list[MatchPlayerRow]:
        return build_timed_match_rows(
            result, self._config.reward_table, self._config["reward_min_wpm"]
        )

    async def _persist(
        self, result: TimedClosedMatchResult, rows: list[MatchPlayerRow]
    ) -> None:
        kw: dict[str, Any] = {"retries": self._config["payment_retries"]}
        if self._backoff is not None:
            kw["backoff"] = self._backoff
        kw["duration_seconds"] = result.duration_seconds
        kw["passage_ids"] = list(result.passage_ids)
        if result.mode != "MULTIPLAYER":
            kw["mode"] = result.mode
            kw["ai_difficulty"] = result.ai_difficulty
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

    async def close_and_pay(self, result: TimedClosedMatchResult) -> CloseResult:
        """Persist a closed Match as UNPAID, then pay its rewards (Req 26.1, 26.2).

        Never raises for database failures. If persistence fails the result is
        kept in memory for ``retry_unpersisted`` (Req 39.8); if payment fails
        the Match stays UNPAID for ``reprocess_unpaid``. Each reward type is
        paid at most once per Player per Match by the ledger key (Req 25.10).
        """
        guest_rewards = self._pay_guests(result)
        if not result.players:  # only guests and/or bots: nothing is persisted
            return CloseResult(result.match_id, True, None, guest_rewards)
        rows = self._rows_for(result)
        try:
            await self._persist(result, rows)
        except Exception as exc:
            logger.error(
                "could not persist match %s (%s); kept in memory for retry",
                result.match_id, type(exc).__name__,
            )
            self._unpersisted[result.match_id] = (result, rows)
            return CloseResult(result.match_id, False, None, guest_rewards)
        self._unpersisted.pop(result.match_id, None)
        payment = await self._try_pay(result.match_id)
        return CloseResult(result.match_id, True, payment, guest_rewards)

    def _pay_guests(self, result: TimedClosedMatchResult) -> list[rewards_repo.RewardOutcome]:
        """Pay guest players in memory with the same entitlement and Reward_Cap rules."""
        if not result.guest_players:
            return []
        table = self._config.reward_table
        view = economy.TimedMatchResultView(
            players=[
                economy.TimedPlayerResult(
                    player_id=str(p.player_id),
                    correct_chars=p.correct_chars,
                    correct_counted=p.counted_correct,
                    total_counted=p.counted_total,
                    result="FINISHED" if p.result == "FINISHED" else "DNF",
                    present_at_start=p.present_at_start,
                    net_wpm=p.net_wpm,
                )
                for p in result.guest_players
            ],
            has_dnf=result.has_dnf,
        )
        requests: dict[str, list[str]] = {}
        for ent in economy.compute_timed_entitlements(
            view, result.guest_winner_id, table, result.duration_seconds,
            self._config["reward_min_wpm"],
        ):
            requests.setdefault(ent.player_id, []).append(ent.reward_type)
        cap = economy.reward_cap_for(table, result.mode)
        window = self._config["reward.cap_window_minutes"]
        out: list[rewards_repo.RewardOutcome] = []
        for pid, types in requests.items():
            for rtype in economy.REWARD_ORDER:
                if rtype not in types:
                    continue
                requested = economy.reward_amount(table, rtype, result.mode, result.ai_difficulty)
                paid = self.guests.pay_reward(
                    pid, rtype, requested, mode=result.mode, cap=cap, window_minutes=window
                )
                if paid is not None:
                    out.append(
                        rewards_repo.RewardOutcome(pid, rtype, requested, paid[0], paid[1])  # type: ignore[arg-type]
                    )
        return out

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
