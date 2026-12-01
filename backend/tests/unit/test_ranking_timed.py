from fractions import Fraction

from app.domain.ranking import DnfTimedEntry, TimedEntry, accuracy_fraction, rank_timed


def T(pid, cc=100, ok=10, tot=10, el=5.0, seq=1, j=0.0):
    return TimedEntry(pid, cc, ok, tot, el, seq, j)


def ids(r):
    return [x.player_id for x in r]


def test_score_first():
    assert ids(rank_timed([T("a", 100), T("b", 101)], [])) == ["b", "a"]


def test_accuracy_tiebreak_exact():
    # 2/3 > 0.6667 would be wrong to round; 6667/10000 > 2/3
    a = T("a", ok=2, tot=3)
    b = T("b", ok=6667, tot=10000)
    assert accuracy_fraction(2, 3) < Fraction(6667, 10000)
    assert ids(rank_timed([a, b], [])) == ["b", "a"]
    c = T("c", ok=2, tot=3)
    d = T("d", ok=6666, tot=10000)
    assert ids(rank_timed([d, c], [])) == ["c", "d"]


def test_zero_counted_is_full_accuracy():
    assert accuracy_fraction(0, 0) == 1
    assert ids(rank_timed([T("a", ok=9, tot=10), T("b", ok=0, tot=0)], [])) == ["b", "a"]


def test_mark_elapsed_then_seq_then_join():
    assert ids(rank_timed([T("a", el=6.0), T("b", el=5.0)], [])) == ["b", "a"]
    assert ids(rank_timed([T("a", seq=9), T("b", seq=3)], [])) == ["b", "a"]
    assert ids(rank_timed([T("a", j=2.0), T("b", j=1.0)], [])) == ["b", "a"]


def test_no_mark_ranks_after_marked():
    nm = TimedEntry("n", 100, 10, 10, None, None, 0.0)
    assert ids(rank_timed([nm, T("m", el=999.0)], [])) == ["m", "n"]


def test_dnf_below_all_and_ordering():
    full = [T("f", cc=0, ok=0, tot=0)]
    dnf = [DnfTimedEntry("d1", 50, 2.0), DnfTimedEntry("d2", 500, 3.0), DnfTimedEntry("d3", 50, 1.0)]
    r = rank_timed(full, dnf)
    assert ids(r) == ["f", "d2", "d3", "d1"]
    assert [x.rank for x in r] == [1, 2, 3, 4]
    assert [x.result for x in r] == ["FINISHED", "DNF", "DNF", "DNF"]


def test_deterministic_input_order_independent():
    es = [T("a", 90, j=3.0), T("b", 100, j=2.0), T("c", 100, j=1.0), T("d", 100, ok=5, j=0.0)]
    assert rank_timed(es, []) == rank_timed(list(reversed(es)), [])
    assert ids(rank_timed(es, [])) == ["c", "b", "d", "a"]


def test_empty():
    assert rank_timed([], []) == []
