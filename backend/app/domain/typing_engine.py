"""Pure typing engine core (no I/O, no clock reads).

Implements the Typed_Buffer model and the normal typing / Backspace rules
(Requirements 10, 11, 12, 13). The S1-S11 keystroke pipeline, sequence/dedup
handling, Double Tap and Phantom Fingers pairing live in later tasks.

Note: ``KeystrokeOutcome`` is defined here (the design places the outcome
value next to the engine); ``errors.py`` is not touched.
"""

from __future__ import annotations

import zlib
from dataclasses import dataclass, field
from typing import Any, Literal, Mapping, Optional, Sequence

from app.domain.errors import RejectionReason
from app.domain.rate_limit import TokenBucketState, try_consume

OutcomeName = Literal["APPLIED", "ARMED", "NO_OP"]


def replace(obj, **changes):
    """Fast copy-with-changes for the frozen state dataclasses (hot path).

    `dataclasses.replace` costs ~15 getattr calls per call; the Keystroke pipeline
    calls it several times per event. Skips `__post_init__` (the source is valid).
    """
    new = object.__new__(type(obj))
    d = new.__dict__
    d.update(obj.__dict__)
    d.update(changes)
    return new


@dataclass(frozen=True)
class TypedEntry:
    """One Typed_Buffer entry: a real character or a Phantom_Placeholder."""

    kind: Literal["char", "phantom"]
    char: Optional[str]  # None when kind == "phantom"

    @staticmethod
    def of_char(c: str) -> "TypedEntry":
        return TypedEntry("char", c)

    @staticmethod
    def phantom() -> "TypedEntry":
        return TypedEntry("phantom", None)


class TypedBuffer(Sequence):
    """Persistent append-friendly Typed_Buffer (a read-only view over a shared list).

    A plain tuple makes every append O(n) (copy + incref of every entry), i.e. O(n^2)
    over a ~4,000-Keystroke Match. A view is ``(items, n)``: it exposes only
    ``items[:n]``. ``+ (entry,)`` appends IN PLACE to the shared list when this view
    is the list's tip (``n == len(items)``) and returns a new view with ``n + 1``;
    otherwise (a Backspace left entries beyond ``n``) it copies. Slicing off the
    end (``[:-1]``) is an O(1) view. Existing views never observe a change, so
    states stay logically immutable. Invariant: the shared list is only ever
    extended by the single Room worker that owns the Player's state (same ownership
    rule as ``event_outcomes`` on the timed path); the tip check and append are not
    atomic across threads. Compares equal to tuples with the same entries.
    """

    __slots__ = ("_items", "_n")

    def __init__(self, items=(), n=None):
        if not isinstance(items, list):
            items = list(items)
        self._items = items
        self._n = len(items) if n is None else n

    def __len__(self):
        return self._n

    def __iter__(self):
        items = self._items
        if self._n == len(items):
            return iter(items)
        return iter(items[: self._n])

    def __getitem__(self, i):
        n = self._n
        if isinstance(i, slice):
            start, stop, step = i.indices(n)
            if step == 1 and start == 0:
                return TypedBuffer(self._items, stop) if stop != n else self
            return tuple(self._items[start:stop:step])
        if i < 0:
            i += n
        if not 0 <= i < n:
            raise IndexError("TypedBuffer index out of range")
        return self._items[i]

    def __add__(self, other):
        other = tuple(other)
        items, n = self._items, self._n
        if n == len(items):
            items.extend(other)
        else:
            items = items[:n]
            items.extend(other)
        return TypedBuffer(items, n + len(other))

    def __eq__(self, other):
        if isinstance(other, TypedBuffer):
            return self._n == other._n and self._items[: self._n] == other._items[: other._n]
        if isinstance(other, tuple):
            return self._n == len(other) and self._items[: self._n] == list(other)
        return NotImplemented

    def __hash__(self):
        return hash(tuple(self))

    def __repr__(self):
        return f"TypedBuffer({self._items[: self._n]!r})"


def as_typed_buffer(buf):
    """View ``buf`` (tuple or TypedBuffer) as a TypedBuffer; O(n) only for a tuple."""
    return buf if isinstance(buf, TypedBuffer) else TypedBuffer(list(buf))


@dataclass(frozen=True)
class PlayerTypingState:
    """Immutable per-Player typing state for one Match."""

    typed_buffer: tuple[TypedEntry, ...] = ()
    counted_correct: int = 0
    counted_total: int = 0
    peak_progress: float = 0.0  # unrounded ratio 0.0-1.0
    armed_character: Optional[str] = None
    last_consumed_sequence: int = 0
    seen_event_ids: frozenset[str] = field(default_factory=frozenset)
    finished_at: Optional[float] = None  # elapsed seconds since Start_Time
    # Retained ack/rejection payload per processed Event_Id (Req 36.3, 36.18).
    # Treated as immutable: the pipeline copies on write, never mutates in place.
    event_outcomes: Mapping[str, Mapping[str, Any]] = field(default_factory=dict)
    # Which input-affecting Powers were active at the last processed Keystroke.
    # Used to detect Effect start/expiry transitions lazily (Req 19.10, 22.12-22.14).
    dt_was_active: bool = False
    pf_was_active: bool = False
    # Timed matches (Req 43.8-43.10). ``correct_prefix_len`` is maintained
    # incrementally (O(1) per Keystroke). None means "unknown" (a state built by
    # hand around a non-empty buffer); ``resolve_prefix`` then scans once and the
    # pipeline stores the result, so it is incremental from then on.
    correct_prefix_len: Optional[int] = None
    # Last_Progress_Mark: elapsed seconds since Start_Time and Room_Queue_Sequence
    # of the latest Keystroke that INCREASED the Correct_Prefix (None if never).
    last_progress_elapsed: Optional[float] = None
    last_progress_seq: Optional[int] = None
    # CRC-32 after each buffer prefix (one entry per Typed_Buffer entry), kept lazily
    # by ``ensure_crc`` so the compact ack digest is O(1) per Keystroke (Req 43.19).
    # A cache only: excluded from equality.
    crc_stack: Optional[tuple] = field(default=None, compare=False)

    def __post_init__(self) -> None:
        if not self.typed_buffer:
            if self.correct_prefix_len is None:
                object.__setattr__(self, "correct_prefix_len", 0)
            if self.crc_stack is None:
                object.__setattr__(self, "crc_stack", ())


@dataclass(frozen=True)
class KeystrokeOutcome:
    """Result of an accepted Keystroke: outcome name plus the new state."""

    outcome: OutcomeName
    new_state: PlayerTypingState


def correct_prefix_length(buffer: tuple[TypedEntry, ...], passage: str) -> int:
    """Length of the longest leading run of chars equal to the passage.

    A Phantom_Placeholder never matches and ends the prefix.
    """
    n = 0
    for i, entry in enumerate(buffer):
        if i >= len(passage) or entry.kind != "char" or entry.char != passage[i]:
            break
        n += 1
    return n


def resolve_prefix(state: PlayerTypingState, passage: str) -> int:
    """Correct_Prefix length: the incremental value, or one scan if unknown."""
    if state.correct_prefix_len is not None:
        return state.correct_prefix_len
    return correct_prefix_length(state.typed_buffer, passage)


TAIL_LENGTH = 64


def entry_byte(entry: TypedEntry) -> int:
    """Digest byte of one entry: ASCII code, or 0x00 for a Phantom_Placeholder."""
    return ord(entry.char) if entry.kind == "char" and entry.char else 0


def buffer_digest(buffer: Sequence[TypedEntry]) -> str:
    """CRC-32 (IEEE) over one byte per entry, 8 lowercase hex digits (Req 43.19)."""
    return f"{zlib.crc32(bytes(entry_byte(e) for e in buffer)):08x}"


def ensure_crc(state: PlayerTypingState) -> PlayerTypingState:
    """Bring ``crc_stack`` in line with the buffer; O(1) when it changed by one entry."""
    buf, node = state.typed_buffer, state.crc_stack
    n = len(buf)
    # ``crc_stack`` is a persistent cons chain (crc, depth, parent), () when empty:
    # push/pop share structure, so nothing is copied per Keystroke.
    if node is not None and (node[1] if node else 0) == n:
        return state
    if node is None:
        node = ()
    while node and node[1] > n:
        node = node[2]
    depth = node[1] if node else 0
    crc = node[0] if node else 0
    for i in range(depth, n):
        crc = zlib.crc32(bytes((entry_byte(buf[i]),)), crc)
        node = (crc, i + 1, node)
    return replace(state, crc_stack=node)


def digest_of_state(state: PlayerTypingState) -> str:
    """Digest of an ``ensure_crc``-ed state."""
    node = state.crc_stack
    return f"{(node[0] if node else 0):08x}"


def compact_buffer_fields(
    buffer: Sequence[TypedEntry], digest: Optional[str]
) -> dict[str, Any]:
    """buffer_length, tail (last <= 64 entries) and buffer_digest (Req 43.19)."""
    return {
        "buffer_length": len(buffer),
        "tail": encode_buffer(tuple(buffer[-TAIL_LENGTH:])),
        "buffer_digest": digest if digest is not None else buffer_digest(buffer),
    }


def net_wpm_unrounded(correct_chars: int, duration_s: float) -> float:
    """Net_Score = (Correct_Chars / 5) / (duration_s / 60), unrounded (Req 43.9)."""
    if duration_s <= 0:
        return 0.0
    return (correct_chars / 5) / (duration_s / 60.0)


def net_wpm(correct_chars: int, duration_s: float) -> float:
    """Net_Score rounded to one decimal (display only)."""
    return round(net_wpm_unrounded(correct_chars, duration_s), 1)


def progress_ratio(correct_prefix_len: int, passage_len: int) -> float:
    """Unrounded Progress ratio in [0, 1]."""
    if passage_len <= 0:
        return 0.0
    return correct_prefix_len / passage_len


def progress_percent(correct_prefix_len: int, passage_len: int) -> float:
    """Progress percentage rounded to one decimal (display/results only)."""
    return round(progress_ratio(correct_prefix_len, passage_len) * 100, 1)


def wpm_unrounded(correct_prefix_len: int, elapsed_seconds: float) -> float:
    """Unrounded WPM; 0 when less than 1 second has elapsed."""
    if elapsed_seconds < 1.0:
        return 0.0
    return (correct_prefix_len / 5) / (elapsed_seconds / 60.0)


def wpm(correct_prefix_len: int, elapsed_seconds: float) -> float:
    """WPM rounded to one decimal. For finished Players pass the finish elapsed."""
    return round(wpm_unrounded(correct_prefix_len, elapsed_seconds), 1)


def accuracy_ratio(counted_correct: int, counted_total: int) -> float:
    """Unrounded Accuracy ratio in [0, 1]; 1.0 when no Counted_Keystrokes."""
    if counted_total <= 0:
        return 1.0
    return counted_correct / counted_total


def accuracy_percent(counted_correct: int, counted_total: int) -> float:
    """Accuracy percentage rounded to one decimal (display/results only)."""
    return round(accuracy_ratio(counted_correct, counted_total) * 100, 1)


def is_finished(buffer: tuple[TypedEntry, ...], passage: str) -> bool:
    """True only if the buffer exactly equals the passage (no mistake/placeholder)."""
    return len(buffer) == len(passage) and correct_prefix_length(buffer, passage) == len(
        passage
    )


def apply_normal_typing(
    state: PlayerTypingState, passage: str, key: str
) -> KeystrokeOutcome:
    """Normal append rule for one printable character (Req 10.1-10.5, 10.7).

    Buffer full -> NO_OP, unchanged, not counted. Otherwise append the character,
    count one Counted_Keystroke (correct iff it equals the passage char at that
    position, case/space/punctuation significant) and update Peak_Progress.
    """
    pos = len(state.typed_buffer)
    if pos >= len(passage):
        return KeystrokeOutcome("NO_OP", state)
    correct = key == passage[pos]
    new_buffer = as_typed_buffer(state.typed_buffer) + (TypedEntry.of_char(key),)
    # O(1): the prefix grows only if everything before ``pos`` was correct.
    old_prefix = resolve_prefix(state, passage)
    prefix = old_prefix + 1 if (correct and old_prefix == pos) else old_prefix
    new_state = replace(
        state,
        typed_buffer=new_buffer,
        correct_prefix_len=prefix,
        counted_correct=state.counted_correct + (1 if correct else 0),
        counted_total=state.counted_total + 1,
        peak_progress=max(state.peak_progress, progress_ratio(prefix, len(passage))),
    )
    return KeystrokeOutcome("APPLIED", new_state)


def apply_backspace(
    state: PlayerTypingState, passage: Optional[str] = None
) -> KeystrokeOutcome:
    """Single-entry Backspace (Req 11.1-11.3, 11.5, 11.8).

    Removes the last entry (char, Mistake or placeholder) -> APPLIED; empty
    buffer -> NO_OP. Always clears the Armed_Character. Never touches the
    Counted_Keystroke tally or Peak_Progress.
    """
    if not state.typed_buffer:
        return KeystrokeOutcome("NO_OP", replace(state, armed_character=None))
    prefix = state.correct_prefix_len
    if prefix is None and passage is not None:
        prefix = correct_prefix_length(state.typed_buffer, passage)
    if prefix is not None and prefix >= len(state.typed_buffer):
        prefix -= 1  # the removed entry was inside the Correct_Prefix
    return KeystrokeOutcome(
        "APPLIED",
        replace(
            state,
            typed_buffer=state.typed_buffer[:-1],
            armed_character=None,
            correct_prefix_len=prefix,
        ),
    )


# ---------------------------------------------------------------------------
# Keystroke pipeline S1-S5, S7, S10, S11 (Requirement 36)
# ---------------------------------------------------------------------------

BACKSPACE_KEY = "BACKSPACE"  # wire representation of Backspace (design decision 8)

# Rejections that carry the authoritative Typed_Buffer (Req 36.12)
_BUFFER_REJECTIONS = frozenset(
    {
        RejectionReason.DUPLICATE_EVENT,
        RejectionReason.STALE_SEQUENCE,
        RejectionReason.SEQUENCE_GAP,
        RejectionReason.INVALID_KEY,
        RejectionReason.RATE_LIMITED,
    }
)


@dataclass(frozen=True)
class KeystrokeEvent:
    """Server-side view of a Keystroke: only these four fields are ever read."""

    match_id: str
    event_id: str
    sequence_number: int
    key: str  # one printable ASCII char, or BACKSPACE_KEY


@dataclass(frozen=True)
class MatchStatusView:
    """Match/Player status as seen by the pipeline (S1, S2, S11)."""

    is_member: bool  # channel bound to a member of the Room
    is_current_match: bool  # event.match_id is the Room's Current_Match
    is_closed_match: bool  # event.match_id is a Closed_Match of the Room
    match_state: str  # state of the Current_Match: COUNTDOWN | RACING | ...
    player_finished: bool = False
    player_dnf: bool = False
    start_time: float = 0.0  # monotonic Start_Time (for elapsed at Finish)


@dataclass(frozen=True)
class ActiveEffectsView:
    """Independent flags for the input-affecting Powers (set by S6 upstream)."""

    double_tap_active: bool = False
    phantom_fingers_active: bool = False


@dataclass(frozen=True)
class KeystrokeAck:
    event_id: str
    sequence_number: int
    outcome: OutcomeName
    typed_buffer: tuple[TypedEntry, ...]
    correct_prefix_len: int
    armed_character: Optional[str]
    last_consumed_sequence: int
    digest: Optional[str] = None

    def to_payload(
        self, include_buffer: bool = True, compact: bool = False
    ) -> dict[str, Any]:
        p: dict[str, Any] = {
            "event_id": self.event_id,
            "sequence_number": self.sequence_number,
            "outcome": self.outcome,
            "correct_prefix_len": self.correct_prefix_len,
            "armed_character": self.armed_character,
            "last_consumed_sequence": self.last_consumed_sequence,
        }
        if compact:
            p.update(compact_buffer_fields(self.typed_buffer, self.digest))
        elif include_buffer:
            p["typed_buffer"] = encode_buffer(self.typed_buffer)
        return p


@dataclass(frozen=True)
class KeystrokeRejection:
    event_id: str
    sequence_number: int
    reason: RejectionReason
    last_consumed_sequence: int
    typed_buffer: Optional[tuple[TypedEntry, ...]] = None  # per Req 36.12
    expected_sequence: Optional[int] = None  # SEQUENCE_GAP only
    original_outcome: Optional[Mapping[str, Any]] = None  # DUPLICATE_EVENT only
    digest: Optional[str] = None

    def to_payload(
        self, include_buffer: bool = True, compact: bool = False
    ) -> dict[str, Any]:
        p: dict[str, Any] = {
            "event_id": self.event_id,
            "sequence_number": self.sequence_number,
            "reason": self.reason.value,
            "last_consumed_sequence": self.last_consumed_sequence,
        }
        if self.typed_buffer is not None:
            if compact:
                p.update(compact_buffer_fields(self.typed_buffer, self.digest))
            elif include_buffer:
                p["typed_buffer"] = encode_buffer(self.typed_buffer)
        if self.expected_sequence is not None:
            p["expected_sequence"] = self.expected_sequence
        if self.original_outcome is not None:
            p["original_outcome"] = dict(self.original_outcome)
        return p


@dataclass(frozen=True)
class PipelineResult:
    """Result of process_keystroke: ack or rejection plus updated state/bucket."""

    result: "KeystrokeAck | KeystrokeRejection"
    state: PlayerTypingState
    bucket: TokenBucketState
    finished: bool = False  # True only on the Keystroke that completed the Passage


def encode_buffer(buffer: tuple[TypedEntry, ...]) -> list[dict[str, Any]]:
    """Wire encoding: {"c": ch} or {"c": None, "phantom": True} (no hidden char)."""
    return [
        {"c": e.char} if e.kind == "char" else {"c": None, "phantom": True}
        for e in buffer
    ]


def is_valid_key(key: str) -> bool:
    """Exactly one printable ASCII char (32-126) or the Backspace key (Req 14.5, 14.6)."""
    if key == BACKSPACE_KEY:
        return True
    return len(key) == 1 and 32 <= ord(key) <= 126


def reset_for_racing(state: PlayerTypingState) -> PlayerTypingState:
    """Req 36.8: last consumed sequence to 0 and recorded Event_Ids cleared."""
    return replace(
        state,
        last_consumed_sequence=0,
        seen_event_ids=frozenset(),
        event_outcomes={},
    )


def process_keystroke(
    passage: str,
    state: PlayerTypingState,
    bucket: TokenBucketState,
    effects: Sequence[Any],
    event: KeystrokeEvent,
    match_status: MatchStatusView,
    now_monotonic: float,
    rate_per_sec: float,
    capacity: float,
    room_queue_sequence: int = 0,
    timed: bool = False,
) -> PipelineResult:
    """Pure keystroke pipeline S1-S11 (Req 36.1). No I/O, no clock reads.

    ``room_queue_sequence`` is the Room_Queue_Sequence of this event (22.7 passes the
    real value). ``timed=True`` disables Finish detection (Req 43.8: a full buffer is
    just NO_OP); ``timed=False`` keeps the superseded first-to-finish behaviour until
    task 22.23 removes it. ``bucket`` is the Player's token bucket (Req 37); ``effects`` are the Effects on this Player (any objects\n    shaped like power_engine.Effect), evaluated at ``now_monotonic`` (S6).
    """

    def reject(
        reason: RejectionReason, st: PlayerTypingState = state, **extra: Any
    ) -> PipelineResult:
        with_buf = reason in _BUFFER_REJECTIONS
        if with_buf:
            st = ensure_crc(st)
        rej = KeystrokeRejection(
            event.event_id,
            event.sequence_number,
            reason,
            st.last_consumed_sequence,
            typed_buffer=st.typed_buffer if with_buf else None,
            digest=digest_of_state(st) if with_buf else None,
            **extra,
        )
        return PipelineResult(rej, st, bucket)

    # S1: membership (no sequence consumed)
    if not match_status.is_member:
        return reject(RejectionReason.NOT_MEMBER)

    # S2: Match_Id / Match_State / Player status, fixed precedence
    if match_status.is_closed_match:
        return reject(RejectionReason.MATCH_CLOSED)
    if not match_status.is_current_match:
        return reject(RejectionReason.WRONG_MATCH)
    if match_status.match_state == "COUNTDOWN":
        return reject(RejectionReason.NOT_RACING)
    if match_status.match_state != "RACING":
        # FINISHED / CANCELLED current match is closed for typing
        return reject(RejectionReason.MATCH_CLOSED)
    if match_status.player_finished or state.finished_at is not None:
        return reject(RejectionReason.PLAYER_FINISHED)
    if match_status.player_dnf:
        return reject(RejectionReason.PLAYER_DNF)

    # S3: duplicate / stale / gap
    if event.event_id in state.seen_event_ids or event.event_id in state.event_outcomes:
        return reject(
            RejectionReason.DUPLICATE_EVENT,
            original_outcome=state.event_outcomes.get(event.event_id),
        )
    last = state.last_consumed_sequence
    if event.sequence_number <= last:
        return reject(RejectionReason.STALE_SEQUENCE)
    if event.sequence_number > last + 1:
        return reject(RejectionReason.SEQUENCE_GAP, expected_sequence=last + 1)

    # Passed S3: the Event_Id is recorded and the sequence consumed from here on.
    # Timed path: the Event_Id is recorded in ``event_outcomes`` only (below), so no
    # O(n) frozenset copy per Keystroke; duplicates are found through event_outcomes.
    consumed = replace(
        state,
        last_consumed_sequence=event.sequence_number,
        seen_event_ids=(
            state.seen_event_ids
            if timed
            else state.seen_event_ids | {event.event_id}
        ),
    )

    def finalize(
        st: PlayerTypingState,
        res: "KeystrokeAck | KeystrokeRejection",
        new_bucket: TokenBucketState,
        finished: bool = False,
    ) -> PipelineResult:
        # Retain outcome per Event_Id until the Match closes (Req 36.18).
        # The retained record omits the Typed_Buffer (up to ~4,000 entries; one copy
        # per Event_Id would be O(n^2)) and carries only buffer_length.
        payload = res.to_payload(include_buffer=False)
        payload["buffer_length"] = len(st.typed_buffer)
        if timed:
            # The timed-path state owns this dict (single Room worker): extend it in
            # place to avoid an O(n) copy per Keystroke (up to ~4,000 per Match).
            outcomes = st.event_outcomes
            if not isinstance(outcomes, dict):
                outcomes = dict(outcomes)
            outcomes[event.event_id] = payload
        else:
            outcomes = {**st.event_outcomes, event.event_id: payload}
        return PipelineResult(
            res, replace(st, event_outcomes=outcomes), new_bucket, finished
        )

    def rejected_after_consume(reason: RejectionReason, nb: TokenBucketState):
        nonlocal consumed
        consumed = ensure_crc(consumed)
        rej = KeystrokeRejection(
            event.event_id,
            event.sequence_number,
            reason,
            consumed.last_consumed_sequence,
            typed_buffer=consumed.typed_buffer,
            digest=digest_of_state(consumed),
        )
        return finalize(consumed, rej, nb)

    # S4: key validity
    if not is_valid_key(event.key):
        return rejected_after_consume(RejectionReason.INVALID_KEY, bucket)

    # S5: rate limit (a token is removed only here, Req 37.7)
    ok, new_bucket = try_consume(bucket, now_monotonic, rate_per_sec, capacity)
    if not ok:
        return rejected_after_consume(RejectionReason.RATE_LIMITED, new_bucket)

    # S6: lazy Effect expiry. Activity is judged per Effect at dequeue time
    # ``now_monotonic`` (start <= now < expiry); only DOUBLE_TAP_CURSE and
    # PHANTOM_FINGERS are ever read (FLIP/FOG are input-neutral, Req 22.5).
    # Effect start/expiry transitions of the Armed_Character are applied here.
    # Imported lazily: power_engine imports this module.
    from app.domain import power_engine

    fx = power_engine.input_effects_view(effects, now_monotonic)
    consumed = power_engine.sync_effect_transitions(
        consumed, fx.double_tap_active, fx.phantom_fingers_active
    )
    prefix_before = resolve_prefix(consumed, passage)
    if consumed.correct_prefix_len is None:
        consumed = replace(consumed, correct_prefix_len=prefix_before)

    # S7: Backspace
    if event.key == BACKSPACE_KEY:
        outcome = apply_backspace(consumed, passage)
    else:
        # S8 (DT pairing) / S9 (PF placeholder) / S10 (normal): exactly four
        # code paths, selected in power_engine.apply_printable.
        outcome = power_engine.apply_printable(consumed, passage, event.key, fx)
    # S11: Finish detection and acknowledgement
    new_state = outcome.new_state
    if (new_state.correct_prefix_len or 0) > prefix_before:
        new_state = replace(
            new_state,
            last_progress_elapsed=now_monotonic - match_status.start_time,
            last_progress_seq=room_queue_sequence,
        )
    just_finished = False
    if (
        not timed
        and new_state.finished_at is None
        and is_finished(new_state.typed_buffer, passage)
    ):
        new_state = replace(
            new_state, finished_at=now_monotonic - match_status.start_time
        )
        just_finished = True
    new_state = ensure_crc(new_state)
    ack = KeystrokeAck(
        event.event_id,
        event.sequence_number,
        outcome.outcome,
        new_state.typed_buffer,
        resolve_prefix(new_state, passage),
        new_state.armed_character,
        new_state.last_consumed_sequence,
        digest_of_state(new_state),
    )
    return finalize(new_state, ack, new_bucket, just_finished)
