"""Match reward payment transaction (parameterised SQL only).

Requirements 2.5, 9.12, 25.9, 26.2-26.11, 30.3, 30.5, 30.7, 34.6.

Entitlements are decided at closure from unrounded values
(``economy.compute_timed_entitlements``) and persisted in
``match_players.entitled_rewards``; payment pays exactly those, never
re-deriving them from the rounded ``accuracy``/``peak_progress`` display columns.

Lifetime statistics are derived by ``stats_repo`` from ``match_players`` of PAID
matches (DNF counted as played, DNF WPM filtered by elapsed typing time), so the
statistics update of Req 30.3 is the atomic PAID flip in this same transaction.
"""

from __future__ import annotations

import logging
from dataclasses import dataclass, field
from typing import Any, Mapping
from uuid import UUID

from app.domain import economy
from app.repositories import db, ledger_repo, matches_repo, players_repo

logger = logging.getLogger("hextype.rewards")

DEFAULT_WINDOW_MINUTES = 60


class MatchNotFound(Exception):
    """The Match to pay does not exist."""


@dataclass(frozen=True)
class RewardOutcome:
    player_id: UUID
    reward_type: str
    requested: int
    granted: int
    capped: bool


@dataclass(frozen=True)
class PaymentResult:
    match_id: UUID
    status: str  # 'PAID'
    already_paid: bool
    rewards: list[RewardOutcome] = field(default_factory=list)
    balances: dict[UUID, int] = field(default_factory=dict)


async def _previous_result(conn: Any, match_id: UUID, ids: list[UUID]) -> PaymentResult:
    entries = await ledger_repo.list_match_rewards(conn, match_id)
    rewards = [
        RewardOutcome(
            e["player_id"],
            e["reference_key"].rsplit(":", 1)[1],
            int(e["requested_amount"]),
            int(e["granted_amount"]),
            bool(e["capped"]),
        )
        for e in entries
    ]
    balances = await players_repo.get_balances(conn, ids)
    return PaymentResult(match_id, "PAID", True, rewards, balances)


async def _pay_in_tx(
    conn: Any, match_id: UUID, reward_table: Mapping[str, int], window_minutes: int
) -> PaymentResult:
    status = await matches_repo.lock_match_payment(conn, match_id)  # Req 26.5
    if status is None:
        raise MatchNotFound(str(match_id))
    rows = await matches_repo.get_match_players(conn, match_id)
    ids = [r.player_id for r in rows]
    if status == "PAID":  # Req 26.3: nothing changes
        return await _previous_result(conn, match_id, ids)

    # vs-AI matches pay the AI table by difficulty and count against their own cap.
    mode, difficulty = await matches_repo.get_match_mode(conn, match_id)
    is_ai = mode == "AI"

    def amount_of(rtype: str) -> int:
        return economy.reward_amount(reward_table, rtype, mode, difficulty)

    # Pay exactly the entitlements frozen at closure (Req 9.12, 26.1).
    requests: dict[str, dict[str, int]] = {}
    for r in rows:
        for rtype in r.entitlements:
            requests.setdefault(str(r.player_id), {})[rtype] = amount_of(rtype)

    # One timestamp for the whole transaction (Req 26.6).
    tx_now = await conn.fetchval("SELECT now()")
    balances = await players_repo.lock_players_ascending(conn, ids)  # Req 26.5
    cap = economy.reward_cap_for(reward_table, mode)
    outcomes: list[RewardOutcome] = []

    for pid in sorted(ids, key=str):
        per_player = requests.get(str(pid), {})
        granted_total = 0
        for rtype in economy.REWARD_ORDER:  # Req 26.6
            if rtype not in per_player:
                continue
            requested = per_player[rtype]
            used = await ledger_repo.sum_granted_rewards_in_window(
                conn, pid, tx_now, window_minutes, "AI" if is_ai else "MULTIPLAYER"
            )
            granted, capped = economy.apply_reward_cap(requested, used, cap)
            inserted = await ledger_repo.insert_reward_credit(
                conn, pid, match_id, rtype, requested, granted, capped, tx_now
            )
            if inserted:
                if granted > 0:
                    balances[pid] = await players_repo.credit_balance(conn, pid, granted)
                granted_total += granted
                outcomes.append(RewardOutcome(pid, rtype, requested, granted, capped))
            else:
                # Already recorded: report it, never credit or top up (Req 26.8).
                old = await ledger_repo.get_reward_entry(conn, match_id, pid, rtype)
                outcomes.append(
                    RewardOutcome(
                        pid, rtype, int(old["requested_amount"]),
                        int(old["granted_amount"]), bool(old["capped"]),
                    )
                )
                granted_total += int(old["granted_amount"])
        await matches_repo.set_coins_granted(conn, match_id, pid, granted_total)

    await matches_repo.mark_paid(conn, match_id)  # also the statistics update (Req 30.3)
    return PaymentResult(match_id, "PAID", False, outcomes, balances)


async def pay_match_rewards(
    pool: Any,
    match_id: UUID,
    *,
    reward_table: Mapping[str, int],
    window_minutes: int = DEFAULT_WINDOW_MINUTES,
    retries: int = db.DEFAULT_RETRIES,
    backoff: float = db.BACKOFF_BASE_SECONDS,
) -> PaymentResult:
    """Pay the rewards of a persisted Match in one transaction (Req 26.2).

    Idempotent: a PAID match returns its recorded rewards unchanged. Transient
    errors are retried up to ``retries`` times; if they persist (or any other
    error occurs) the transaction has rolled back, balances are unchanged, the
    match stays UNPAID for later reprocessing, and the error propagates
    (Req 26.10).
    """

    async def run(conn: Any) -> PaymentResult:
        return await _pay_in_tx(conn, match_id, reward_table, window_minutes)

    try:
        result = await db.run_in_transaction(pool, run, retries=retries, backoff=backoff)
        if not result.already_paid:
            for r in result.rewards:
                logger.info(
                    "reward match=%s player=%s type=%s requested=%d granted=%d capped=%s",
                    match_id, r.player_id, r.reward_type, r.requested, r.granted, r.capped,
                )
        return result
    except MatchNotFound:
        raise
    except Exception as exc:
        logger.error(
            "Reward payment failed for match %s (%s); left UNPAID", match_id, type(exc).__name__
        )
        try:
            async with pool.acquire() as conn:
                await matches_repo.record_failed_attempt(conn, match_id)
        except Exception:  # best effort only
            logger.warning("Could not record failed payment attempt for match %s", match_id)
        raise
