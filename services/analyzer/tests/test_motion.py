import numpy as np

from kc_analyzer import motion
from conftest import make_series


def hits(n=90, period=15, fps=15.0):
    """Arm snaps up every `period` frames then holds."""
    def f(m, i):
        phase = i % period
        up = -90.0 if phase >= 5 else 0.0
        # smooth-ish transition over 3 frames
        if 2 <= phase < 5:
            up = -90.0 * (phase - 2) / 3
        return {"arm": (up, up, 180 - up if up == 0 else 270.0, 180 - up if up == 0 else 270.0)}
    return make_series(1, n, fps, f)


def test_best_lag_recovers_known_delay():
    t = np.arange(120) / 15.0
    x = np.sin(2 * np.pi * 0.7 * t) + 0.3 * np.sin(2 * np.pi * 1.9 * t)
    y = np.interp(t - 0.2, t, x)  # y is x delayed by 0.2 s = 3 samples
    lag, rho = motion.best_lag(x, y, 6)
    assert abs(lag - 3.0) < 0.35 and rho > 0.9
    lag2, _ = motion.best_lag(y, x, 6)
    assert abs(lag2 + 3.0) < 0.35


def test_detect_stops_after_fast_moves():
    s = hits()
    stops = motion.detect_stops(s)
    wrist = [d for d in stops if d["limb"] in ("lArm", "rArm")]
    assert len(wrist) >= 3
    # stops are periodic with the move period (1.0 s)
    ts = sorted(d["t"] for d in wrist if d["limb"] == "lArm")
    assert np.allclose(np.diff(ts), 1.0, atol=0.15)


def test_stagger_wave_detected_with_direction_and_offsets():
    fps, n = 15.0, 90
    lag_samples = 2  # 0.133 s per member

    def f(m, i):
        j = i - lag_samples * m
        e = 60.0 * np.sin(2 * np.pi * j / 15.0)  # arm elevation swings with 1 s period
        return {"arm": (-e, -e, 180 + e, 180 + e)}

    s = motion.Series  # noqa: F841
    series = make_series(5, n, fps, f)
    res = motion.detect_staggers(series, beat_period=0.4)
    assert len(res) == 1
    w = res[0]
    assert w["direction"] == "left-to-right" and w["kind"] == "wave"
    assert w["order"] == ["m1", "m2", "m3", "m4", "m5"]
    assert np.allclose(np.diff(w["lag"]), 2 / fps, atol=0.04)
    assert w["spacingCv"] < 0.3


def test_no_stagger_in_unison():
    def f(m, i):
        e = 60.0 * np.sin(2 * np.pi * i / 15.0)
        return {"arm": (-e, -e, 180 + e, 180 + e)}

    assert motion.detect_staggers(make_series(5, 90, 15.0, f), beat_period=0.4) == []


def test_transition_detected_for_group_walk_only():
    def f(m, i):
        return {"dx": 12.0 * i if 30 <= i < 60 else (360.0 if i >= 60 else 0.0)}

    series = make_series(4, 90, 15.0, f)
    tr = motion.detect_transitions(series)
    assert len(tr) == 1
    assert 1.5 < tr[0]["t0"] < 3.0 and tr[0]["departSpreadSec"] <= 0.1
    assert len(tr[0]["movers"]) == 4
    still = make_series(4, 90, 15.0, lambda m, i: {})
    assert motion.detect_transitions(still) == []


def test_motion_beats_recovers_tempo():
    period_s = 0.4  # 150 bpm
    fps = 15.0

    def f(m, i):
        e = 70.0 * np.sin(2 * np.pi * (i / fps) / (2 * period_s))  # one swing per 2 beats
        return {"arm": (-e, -e, 180 + e, 180 + e)}

    series = make_series(3, 150, fps, f)
    mb = motion.motion_beats(series, [], 10.0)
    assert mb is not None and abs(mb["bpm"] - 150) < 6
