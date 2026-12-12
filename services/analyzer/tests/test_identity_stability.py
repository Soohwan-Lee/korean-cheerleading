"""A5: ID stability across formation changes + idConfidence / idUncertain."""
import numpy as np

from kc_analyzer import analyze, identity
from kc_analyzer.identity import Person
from conftest import make_series
from test_identity_floor_writer import trk
from test_analyze import run, swing


def test_short_flicker_never_seeds_a_slot_and_is_chained_to_the_real_person():
    fps, n = 15.0, 200
    A = trk("A", 0, 199, 300, 300)
    B = trk("B", 0, 199, 800, 800)
    F = trk("F", 0, 20, 100, 100)    # 1.4 s flicker at the left edge ...
    C = trk("C", 18, 199, 100, 100)  # ... the same person re-detected under a new id 3 frames before it ends
    slots, leftover, _sf, info = identity.stitch([A, B, F, C], 3, n, fps)
    ids = [[t.id for t in s.trks] for s in slots]
    assert any(set(x) == {"F", "C"} for x in ids), ids  # one slot, not a flicker "member 1" + an unlabelled dancer
    assert leftover == []
    assert "F" not in info["seedTracklets"] and set(info["seedTracklets"]) == {"A", "B", "C"}
    assert info["joins"]["F"]["pass"] == "short" and info["joins"]["C"]["pass"] == "seed"


def test_long_tracklets_are_placed_before_short_fragments():
    fps, n = 15.0, 300
    A = trk("A", 0, 299, 300, 300)
    B = trk("B", 0, 99, 800, 800)
    S = trk("S", 120, 140, 700, 700)    # 1.4 s fragment during B's absence
    B2 = trk("B2", 130, 299, 790, 790)  # B is back, a long track overlapping the fragment
    slots, leftover, _sf, info = identity.stitch([A, B, S, B2], 2, n, fps)
    ids = [[t.id for t in s.trks] for s in slots]
    assert ["B", "B2"] in ids, ids  # the 11 s dancer got B's slot, the fragment did not take it
    assert info["joins"]["B2"]["pass"] == "main"
    assert [t.id for t in leftover] == ["S"]


def test_order_prior_only_applies_shortly_after_the_slot_was_seen():
    fps = 15.0
    L = trk("L", 0, 99, 300, 300)
    R = trk("R", 0, 299, 800, 800)
    slots = [identity.Slot([L]), identity.Slot([R])]
    order = [0, 1]
    soon = trk("s", 105, 200, 950, 950)   # L re-enters to the right of R after 0.4 s: suspicious
    later = trk("l", 400, 500, 950, 950)  # after 20 s the seed-time order says nothing
    R2 = identity.Slot([R, trk("R3", 400, 500, 790, 790)])
    assert identity._order_penalty(slots, 0, soon, order, fps) > 0
    assert identity._order_penalty([identity.Slot([L]), R2], 0, later, order, fps) == 0.0


def test_join_confidence_uses_cost_and_margin():
    assert identity.join_confidence({"pass": "seed", "cost": 0.0, "margin": 1.0})[0] == 1.0
    good, why = identity.join_confidence({"pass": "main", "cost": 0.9, "margin": 1.2})
    assert good > 0.9 and why == ""
    tie, why = identity.join_confidence({"pass": "main", "cost": 1.5, "margin": 0.01})
    assert tie < 0.5 and why == "ambiguous-stitch"
    far, why = identity.join_confidence({"pass": "fill", "cost": 5.0, "margin": 1.0, "gap": 20.0})
    assert far <= 0.5 and (why == "long-gap" or far == 0.5)


def _person(pid, x, conf=1.0):
    p = Person(id=pid, src=pid, kp=np.full((17, 3), 0.9), box=np.array([x, 0.2, x + 0.1, 0.8]))
    p.id_conf = conf
    return p


def test_crossing_lowers_confidence_and_only_sustained_ones_are_reported():
    fps = 15.0
    frames = []
    for i in range(120):
        x2 = 0.12 if 30 <= i < 60 else 0.6  # 2 s overlap, later no overlap
        if 100 <= i < 104:
            x2 = 0.12  # 0.27 s touch
        frames.append({"m1": _person("m1", 0.1), "m2": _person("m2", x2)})
    identity.apply_crossing_confidence(frames, fps)
    assert frames[45]["m1"].id_conf < 0.5 and frames[10]["m1"].id_conf == 1.0
    assert frames[70]["m1"].id_conf < 1.0  # recovering after the overlap
    assert frames[119]["m1"].id_conf == 1.0
    spans = identity.uncertain_spans(frames, [i / fps for i in range(120)], fps)
    assert {s["member"] for s in spans} == {"m1", "m2"}
    assert all(s["reason"] == "crossing" and 1.5 <= s["t1"] - s["t0"] < 4.0 for s in spans)  # the 0.27 s touch is not reported


def test_window_idconfidence_and_tag_and_timing_is_not_charged_to_doubtful_identity():
    def f(m, i):
        e = swing(i)
        return {"arm": (-e, -e, 180 + e, 180 + e)}

    ser = make_series(4, 90, 15.0, f)
    ser.idconf = {m: np.ones(90) for m in ser.ids}
    ser.idconf["m2"][30:60] = 0.3
    res = run(ser, options=analyze.Options(hold_only=False))
    w = res["windows"]
    assert all("idConfidence" in mo for x in w for mo in x["members"].values())
    lows = [x for x in w if x["members"].get("m2") and x["members"]["m2"]["idConfidence"] < 0.5]
    assert lows and all("id-uncertain" in x["tags"] for x in lows)
    assert not any("id-uncertain" in x["tags"] for x in w if x["t1"] < 1.9 or x["t0"] > 4.1)
    # arm/leg are identity-agnostic (vs the group) and stay graded
    assert any(x["members"]["m2"]["arm"] is not None for x in lows)
