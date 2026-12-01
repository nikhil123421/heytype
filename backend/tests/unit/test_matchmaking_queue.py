from app.domain.matchmaking import MatchmakingQueue


def ids(q):
    return [e.player_id for e in q.entries()]


def test_fifo_and_contains():
    q = MatchmakingQueue()
    q.enqueue("a", "A", 1.0)
    q.enqueue("b", "B", 2.0)
    q.enqueue("c", "C", 3.0)
    assert ids(q) == ["a", "b", "c"]
    assert q.contains("b") and not q.contains("z")


def test_enqueue_idempotent_keeps_position():
    q = MatchmakingQueue()
    first = q.enqueue("a", "A", 1.0, 100)
    q.enqueue("b", "B", 2.0)
    again = q.enqueue("a", "A", 9.0, 999)
    assert again is first
    assert ids(q) == ["a", "b"] and len(q) == 2


def test_cancel_idempotent():
    q = MatchmakingQueue()
    q.enqueue("a", "A", 1.0)
    assert q.cancel("a").player_id == "a"
    assert q.cancel("a") is None
    assert not q.contains("a") and len(q) == 0


def test_pop_pair_sizes():
    q = MatchmakingQueue()
    assert q.pop_pair() is None
    q.enqueue("a", "A", 1.0)
    assert q.pop_pair() is None and ids(q) == ["a"]
    q.enqueue("b", "B", 2.0)
    pair = q.pop_pair()
    assert [e.player_id for e in pair] == ["a", "b"] and len(q) == 0
    for i, p in enumerate("abc"):
        q.enqueue(p, p, float(i))
    pair = q.pop_pair()
    assert [e.player_id for e in pair] == ["a", "b"]
    assert ids(q) == ["c"]


def test_equal_times_ordered_by_arrival_seq():
    q = MatchmakingQueue()
    q.enqueue("x", "X", 5.0)
    q.enqueue("y", "Y", 5.0)
    assert ids(q) == ["x", "y"]


def test_reinsert_restores_original_position():
    q = MatchmakingQueue()
    for i, p in enumerate("abcd"):
        q.enqueue(p, p, float(i))
    a, b = q.pop_pair()
    q.enqueue("e", "E", 10.0)
    q.reinsert_by_enqueue_time(b)
    assert ids(q) == ["b", "c", "d", "e"]


def test_reinsert_tiebreak_by_arrival_seq():
    q = MatchmakingQueue()
    q.enqueue("a", "A", 1.0)
    q.enqueue("b", "B", 1.0)
    a, b = q.pop_pair()
    q.enqueue("c", "C", 1.0)
    q.reinsert_by_enqueue_time(b)
    q.reinsert_by_enqueue_time(a)
    assert ids(q) == ["a", "b", "c"]


def test_reinsert_no_duplicates_and_new_seq_stays_later():
    q = MatchmakingQueue()
    a = q.enqueue("a", "A", 1.0)
    q.cancel("a")
    q.reinsert_by_enqueue_time(a)
    q.reinsert_by_enqueue_time(a)
    assert ids(q) == ["a"]
    n = q.enqueue("n", "N", 1.0)
    assert n.arrival_seq > a.arrival_seq and ids(q) == ["a", "n"]
