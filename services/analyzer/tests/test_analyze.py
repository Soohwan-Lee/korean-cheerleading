import numpy as np

from kc_analyzer import analyze, audio
from kc_analyzer.geometry import flip_angles, seg_angles
from conftest import make_pose, make_series


def counts_for(beats):
    return audio.build_counts(len(beats), beats, 0)


def run(series, bpm=150.0, floors=None, floor_method=None, source="audio"):
    period = 60 / bpm
    beats = np.arange(0.0, series.T[-1] + 1e-6, period)
    return analyze.analyze(series, beats, counts_for(beats), source, floors, floor_method, bpm)


def swing(i, phase=0.0, amp=60.0):
    return amp * np.sin(2 * np.pi * (i / 15.0) + phase)


def test_unison_with_one_wrong_arm_is_graded_leave_one_out():
    def f(m, i):
        e = swing(i)
        if m == 3:  # member 4 keeps its arms down
            return {"arm": (60.0, 60.0, 120.0, 120.0)}
        return {"arm": (-e, -e, 180 + e, 180 + e)}

    res = run(make_series(4, 90, 15.0, f))
    w = res["windows"]
    assert w and all(x["pattern"] == "unison" for x in w if x["pattern"])
    good = [x["members"]["m1"]["arm"] for x in w if x["members"].get("m1") and x["members"]["m1"]["arm"] is not None]
    bad = [x["members"]["m4"]["arm"] for x in w if x["members"].get("m4") and x["members"]["m4"]["arm"] is not None]
    assert np.mean(good) > np.mean(bad) + 20
    s = res["summary"]
    assert s["members"]["m4"]["rank"] == 4
    assert sum(s["gradeCounts"].values()) == len([x for x in w if x["team"]["total"] is not None])
    assert s["formation"] is None  # no manual floor => formation not judged


def test_perfect_unison_scores_high_and_timing_ungraded_when_motion_derived():
    def f(m, i):
        e = swing(i)
        return {"arm": (-e, -e, 180 + e, 180 + e)}

    res = run(make_series(4, 90, 15.0, f), source="motion-derived")
    assert res["summary"]["arm"] >= 95
    assert res["summary"]["timing"] is None
    assert all(m["timing"] is None for x in res["windows"] for m in x["members"].values())


def test_mirror_subset_detected_and_not_penalised():
    def f(m, i):
        e = swing(i)
        base = np.array([-e, -e - 70, 180 + e, 180 + e + 25])  # asymmetric arm shape
        if m >= 2:  # members 3,4 do the mirrored move: swap sides, reflect
            ang = flip_angles(np.concatenate([base, [90, 90, 90, 90]])[None])[0][:4]
            return {"arm": tuple(ang)}
        return {"arm": tuple(base)}

    res = run(make_series(4, 90, 15.0, f))
    pats = [x["pattern"] for x in res["windows"]]
    assert pats.count("mirror") >= len(pats) * 0.6
    assert res["summary"]["arm"] >= 90


def test_wave_removes_stagger_before_judging():
    def f(m, i):
        e = swing(i - 2 * m)
        return {"arm": (-e, -e, 180 + e, 180 + e)}

    series = make_series(5, 120, 15.0, f)
    res = run(series)
    assert res["events"]["waves"], "wave should be reported"
    wavewin = [x for x in res["windows"] if x["pattern"] in ("wave", "canon")]
    assert wavewin
    arm = np.mean([x["team"]["arm"] for x in wavewin if x["team"]["arm"] is not None])
    assert arm >= 85  # judged after subtracting the stagger


def test_excluded_when_fewer_than_two_members():
    res = run(make_series(1, 60, 15.0, lambda m, i: {}))
    assert all(x["pattern"] is None and "excluded" in x["tags"] for x in res["windows"])
    assert res["summary"]["total"] is None


def test_transition_windows_are_route_only():
    def f(m, i):
        return {"dx": 12.0 * i if 30 <= i < 60 else (360.0 if i >= 60 else 0.0)}

    res = run(make_series(4, 90, 15.0, f))
    tw = [x for x in res["windows"] if x["pattern"] == "transition"]
    assert tw and all(x["team"]["arm"] is None and x["team"]["leg"] is None for x in tw)
    assert all(m["abstain"] == "role-exempt" for x in tw for m in x["members"].values())
    assert res["events"]["transitions"]


def test_level_pattern_exempts_legs():
    def f(m, i):
        e = swing(i)
        d = {"arm": (-e, -e, 180 + e, 180 + e)}
        if m == 3:
            d["leg"] = (150.0, 20.0, 30.0, 150.0)  # folded legs = kneeling
        return d

    res = run(make_series(4, 60, 15.0, f))
    lv = [x for x in res["windows"] if "level" in x["tags"]]
    assert lv
    assert all(x["team"]["leg"] is None for x in lv)


def test_formation_symmetric_vs_skewed():
    sym = {"a": np.array([-2.0, 1.0]), "b": np.array([-1.0, 0.0]), "c": np.array([1.0, 0.0]), "d": np.array([2.0, 1.0])}
    s1, _ = analyze.formation_score(sym)
    skew = dict(sym, d=np.array([3.2, 2.2]))
    s2, info = analyze.formation_score(skew)
    assert s1 == 100.0 and s2 < s1


def test_cluster_members_mirror_vs_symmetric_pose():
    a = np.array([[-30.0, -30.0, 210.0, 210.0, 90, 90, 90, 90]])
    b = np.array([[-30.0, -100.0, 250.0, 150.0, 90, 90, 90, 90]])
    mirrored = flip_angles(b)
    cl = analyze.cluster_members({"x": b, "y": b.copy(), "z": mirrored})
    assert len(cl[0]["members"]) == 3
    fl = cl[0]["flipped"]
    assert fl["z"] != fl["x"] and fl["x"] == fl["y"]
    sym = np.array([[-40.0, -40.0, 220.0, 220.0, 90, 90, 90, 90]])
    cl2 = analyze.cluster_members({"x": sym, "y": sym.copy()})
    assert not any(cl2[0]["flipped"].values())
