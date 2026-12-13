import numpy as np

from kc_analyzer import analyze, audio
from kc_analyzer.geometry import flip_angles, seg_angles
from conftest import make_pose, make_series


def counts_for(beats):
    return audio.build_counts(len(beats), beats, 0)


def run(series, bpm=150.0, floors=None, floor_method=None, source="audio", options=None):
    period = 60 / bpm
    beats = np.arange(0.0, series.T[-1] + 1e-6, period)
    # the synthetic dancers swing continuously, so most tests judge every sample (hold_only off)
    options = options or analyze.Options(hold_only=False)
    return analyze.analyze(series, beats, counts_for(beats), source, floors, floor_method, bpm, options=options)


def swing(i, phase=0.0, amp=60.0):
    return amp * np.sin(2 * np.pi * (i / 15.0) + phase)


def test_unison_with_one_wrong_arm_is_graded_leave_one_out():
    def f(m, i):
        e = swing(i)
        if m == 3:  # member 4 is 35 deg off the others all the time (a real error, still "the same move")
            return {"arm": (-e + 35, -e + 35, 180 + e + 35, 180 + e + 35)}
        return {"arm": (-e, -e, 180 + e, 180 + e)}

    res = run(make_series(4, 90, 15.0, f), options=analyze.Options(hold_only=False, auto_exempt=False))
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


def _group_with_off_role(n_members=5, n=300):
    def f(m, i):
        e = swing(i)
        if m == n_members - 1:  # one arm 90 deg off all along (mean arm difference 45 < cluster threshold)
            return {"arm": (-e + 90, -e + 90, 180 + e, 180 + e)}
        return {"arm": (-e, -e, 180 + e, 180 + e)}

    return make_series(n_members, n, 15.0, f)


def test_persistent_outlier_is_only_suggested_and_still_graded():
    res = run(_group_with_off_role())
    ex = res["events"].get("roleExempt")
    assert ex and [(e["member"], e["status"]) for e in ex] == [("m5", "suggested")]
    assert ex[0]["frac"] > 0.9 and ex[0]["frac"] > 2.5 * ex[0]["othersMedian"]
    assert ex[0]["medianErrDeg"] > ex[0]["othersMedianErrDeg"] + 30  # evidence: typical pose difference
    mo = [x["members"]["m5"] for x in res["windows"] if "m5" in x["members"]]
    assert mo and any(m["arm"] is not None and m["abstain"] is None for m in mo)  # a struggling dancer must not vanish


def test_confirmed_role_exempt_is_applied_and_dismissed_stays_graded():
    ser = _group_with_off_role()
    conf = run(ser, options=analyze.Options(hold_only=False, exempt=("m5",)))
    assert [(e["member"], e["status"]) for e in conf["events"]["roleExempt"]] == [("m5", "confirmed")]
    mo = [x["members"]["m5"] for x in conf["windows"] if "m5" in x["members"]]
    assert mo and all(m["abstain"] == "role-exempt" and m["arm"] is None for m in mo)
    assert conf["summary"]["arm"] >= 90                      # the others are no longer compared with m5
    dis = run(ser, options=analyze.Options(hold_only=False, include=("m5",)))
    assert [(e["member"], e["status"]) for e in dis["events"]["roleExempt"]] == [("m5", "dismissed")]
    assert any(x["members"]["m5"]["arm"] is not None for x in dis["windows"] if "m5" in x["members"])


def test_uniformly_noisy_group_exempts_nobody():
    rng = np.random.default_rng(5)

    def f(m, i):
        e = swing(i)
        j = rng.normal(0, 25)  # everybody equally far from the mean
        return {"arm": (-e + j, -e + j, 180 + e + j, 180 + e + j)}

    res = run(make_series(5, 300, 15.0, f))
    assert not res["events"].get("roleExempt")


def test_hold_only_grades_arms_only_while_the_wrist_is_still():
    def f(m, i):
        # arms swing for the first 45 frames, then everybody holds; member 4 is wrong only while holding
        if i < 45:
            e = swing(i)
            return {"arm": (-e, -e, 180 + e, 180 + e)}
        if m == 3:
            return {"arm": (-25.0, -25.0, 205.0, 205.0)}  # 35 deg off while holding
        return {"arm": (-60.0, -60.0, 240.0, 240.0)}

    ser = make_series(4, 105, 15.0, f)
    held = run(ser, options=analyze.Options(auto_exempt=False))
    allw = run(ser, options=analyze.Options(hold_only=False, auto_exempt=False))
    moving = [x for x in held["windows"] if x["t1"] < 2.5 and x["members"].get("m1") and not x["members"]["m1"]["abstain"]]
    assert all(x["members"]["m1"]["arm"] is None for x in moving)  # nothing graded while swinging
    late = [x["members"]["m4"]["arm"] for x in held["windows"] if x["t0"] > 3.5 and x["members"].get("m4") and x["members"]["m4"]["arm"] is not None]
    assert late and np.mean(late) < 50                               # the wrong hold is still caught
    assert any(x["members"]["m1"]["arm"] is not None for x in allw["windows"] if x["t1"] < 2.5 and x["members"].get("m1"))


def test_yaw_normalisation_keeps_arm_angle_of_a_turned_dancer():
    from kc_analyzer.smooth import yaw_xscale
    from conftest import make_pose

    frontal = make_pose(300, 400, arm=(-45.0, -45.0, 225.0, 225.0))
    turned = frontal.copy()
    cx = turned[[5, 6, 11, 12], 0].mean()
    turned[:, 0] = cx + (turned[:, 0] - cx) * 0.7  # body yawed: x extents shrink by cos(yaw)=0.7
    kp = np.stack([frontal] * 20 + [turned] * 20)
    xs = yaw_xscale(kp, 60.0)
    a_front = seg_angles(kp[:1])[0]
    a_turn_raw = seg_angles(kp[-1:])[0]
    a_turn_fix = seg_angles(kp[-1:], xscale=xs[-1:])[0]
    assert np.nanmax(np.abs(a_turn_raw[:4] - a_front[:4])) > 8
    assert np.nanmax(np.abs(a_turn_fix[:4] - a_front[:4])) < 4


def test_calibration_summary_runs_on_collected_rows():
    from kc_analyzer.calibrate import summarize_rows

    def f(m, i):
        e = swing(i)
        return {"arm": (-e + 4 * m, -e + 4 * m, 180 + e, 180 + e)}

    rows: list = []
    ser = make_series(4, 150, 15.0, f)
    period = 60 / 150.0
    beats = np.arange(0.0, ser.T[-1], period)
    analyze.analyze(ser, beats, counts_for(beats), "audio", None, None, 150.0, options=analyze.Options(hold_only=False), collect=rows)
    st = summarize_rows(rows, hold_population=False)
    assert st["n"] > 20 and 0 <= st["p50"] < 30 and st["w50"] >= 0


# ---------------------------------------------------------------- A6: approximate formation from the auto floor
def _floors(xs, n=60, ys=None):
    return {f"m{i + 1}": np.tile([x, 0.0 if ys is None else ys[i]], (n, 1)) for i, x in enumerate(xs)}


def _swing_run(n_members, xs, method, ys=None):
    ser = make_series(n_members, 60, 15.0, lambda m, i: {"arm": (-swing(i), -swing(i), 180 + swing(i), 180 + swing(i))})
    return run(ser, floors=_floors(xs, 60, ys), floor_method=method)


def test_lateral_only_formation_ignores_depth():
    flat = {"a": np.array([-2.0, 0.0]), "b": np.array([-1.0, 0.0]), "c": np.array([1.0, 0.0]), "d": np.array([2.0, 0.0])}
    deep = {k: np.array([v[0], d]) for (k, v), d in zip(flat.items(), (0.0, 7.0, 1.0, 9.0))}
    assert analyze.formation_score(flat, lateral_only=True)[0] == analyze.formation_score(deep, lateral_only=True)[0] == 100.0
    assert analyze.formation_score(deep)[0] < 100.0  # with depth the same group is not symmetric


def test_auto_floor_formation_is_approximate_and_kept_out_of_total():
    xs = [-3.0, -1.0, 1.0, 3.0]
    none = _swing_run(4, xs, None)
    auto = _swing_run(4, xs, "auto-feet", ys=[0.0, 5.0, 1.0, 9.0])  # depth garbage must not matter
    judged = [w for w in auto["windows"] if w["team"]["formation"] is not None]
    assert judged and all(w["team"]["formationApprox"] and w["team"]["formation"] == 100.0 for w in judged)
    assert auto["summary"]["formation"] == 100.0 and auto["summary"]["formationApprox"] is True
    assert auto["summary"]["total"] == none["summary"]["total"]  # headline unchanged by an approximate number
    manual = _swing_run(4, xs, "manual-4pt")
    assert manual["summary"]["formation"] is not None and "formationApprox" not in manual["summary"]


def test_auto_floor_formation_needs_a_group_and_a_plausible_spread():
    assert _swing_run(3, [-2.0, 0.0, 2.0], "auto-feet")["summary"]["formation"] is None  # 3 people: too few
    assert _swing_run(4, [-60.0, -20.0, 20.0, 60.0], "auto-feet")["summary"]["formation"] is None  # 120 m wide: the floor is wrong
    assert _swing_run(4, [-0.2, -0.1, 0.1, 0.2], "auto-feet")["summary"]["formation"] is None  # 0.4 m wide: same


def test_leg_only_windows_guard_total_score_and_preserve_leg():
    # Continuous fast arm motion under hold_only=True means wrists never settle, so arm stays ungraded
    # while legs stay measurable; total must remain None instead of reporting a leg-only percentage.
    def f(m, i):
        ph = 2.0 * np.pi * (i / 4.0)
        return {"arm": (80.0 * np.sin(ph), 80.0 * np.cos(ph), 180 + 80.0 * np.sin(ph), 180 + 80.0 * np.cos(ph))}

    ser = make_series(4, 150, 15.0, f)
    res = run(ser, options=analyze.Options(hold_only=True))
    non_tr = [w for w in res["windows"] if w["pattern"] != "transition"]
    assert non_tr
    assert any(w["team"]["leg"] is not None for w in non_tr)
    for w in non_tr:
        assert w["team"]["arm"] is None
        assert w["team"]["total"] is None
        assert w["team"]["grade"] is None
        assert "arm-ungraded" in w["tags"]
        for mo in w["members"].values():
            if not mo["abstain"]:
                assert mo["total"] is None and mo["grade"] is None
    cov = res["summary"]["coverage"]
    assert res["summary"]["total"] is None
    assert cov["arm"] == 0 and cov["sufficient"] is False


def _stub_window(bar: int, count: int, team_total: float | None, arm: float | None, per_member: dict[str, float | None], pattern: str = "unison") -> dict:
    return {
        "t0": 0.0,
        "t1": 0.2,
        "bar": bar,
        "count": count,
        "half": 0,
        "team": {
            "arm": arm,
            "leg": 100.0 if team_total is not None else None,
            "timing": None,
            "formation": None,
            "total": team_total,
            "grade": "PERFECT" if team_total is not None else None,
        },
        "members": {
            m: {
                "arm": arm if v is not None else None,
                "leg": v,
                "timing": None,
                "total": v,
                "grade": "PERFECT" if v is not None else None,
                "limbs": {},
                "armErrDeg": None,
                "legErrDeg": None,
                "timingErrSec": None,
                "abstain": None if v is not None else "low-conf",
            }
            for m, v in per_member.items()
        },
        "pattern": pattern,
        "tags": [],
    }


def test_sparse_judged_coverage_withholds_team_total():
    wins = [_stub_window(0, i % 8 + 1, 100.0, 100.0, {"m1": 100.0, "m2": 100.0}) for i in range(3)]
    wins += [_stub_window((i + 3) // 8, (i + 3) % 8 + 1, None, None, {"m1": None, "m2": None}) for i in range(97)]
    s = analyze.summarize(wins, ["m1", "m2"], [])
    assert s["total"] is None
    assert s["coverage"] == {"judged": 3, "total": 100, "arm": 3, "ratio": 0.03, "sufficient": False}

    # Adequate coverage (12/40 = 30% >= 15% and >= min_wins=10) yields a real total.
    ok_wins = [_stub_window(0, i % 8 + 1, 92.0, 92.0, {"m1": 92.0, "m2": 92.0}) for i in range(12)]
    ok_wins += [_stub_window(2, i % 8 + 1, None, None, {"m1": None, "m2": None}) for i in range(28)]
    s_ok = analyze.summarize(ok_wins, ["m1", "m2"], [])
    assert s_ok["total"] == 92.0
    assert s_ok["coverage"]["sufficient"] is True


def test_brief_appearance_member_is_not_ranked_first():
    wins = []
    for i in range(50):
        m3_val = 100.0 if i < 2 else None
        wins.append(_stub_window(i // 8, i % 8 + 1, 80.0, 80.0, {"m1": 80.0, "m2": 75.0, "m3": m3_val}))
    s = analyze.summarize(wins, ["m1", "m2", "m3"], [])
    assert s["total"] == 80.0
    assert s["members"]["m1"] == {"total": 80.0, "rank": 1}
    assert s["members"]["m2"] == {"total": 75.0, "rank": 2}
    assert s["members"]["m3"] == {"total": None, "rank": 3}
