import json
import os
from pathlib import Path

import numpy as np
import pytest

from kc_analyzer.timing import (format_null_test, half_beat_bars, lock_stats, null_test, points_for, signed_errors, warp_beats)


def beats_at(bpm=158.0, dur=120.0, t0=1.0):
    return t0 + np.arange(0, dur, 60.0 / bpm)


def locked_stops(beats, sd=0.035, per_beat=3, offset=0.0, seed=1):
    rng = np.random.default_rng(seed)
    t = np.repeat(beats[:-2], per_beat) + offset + rng.normal(0, sd, (len(beats) - 2) * per_beat)
    return np.sort(t)


def test_signed_errors_nearest_beat_and_offset():
    b = beats_at()
    per = b[1] - b[0]
    e, k = signed_errors(np.array([b[5] + 0.02, b[6] - 0.03, b[7] + 0.6 * per]), b)
    assert np.allclose(e[:2], [0.02, -0.03], atol=1e-9) and k[0] == 10 and k[1] == 12  # half-beat grid indices
    assert k[2] == 16 and e[2] < 0  # 0.6 of the way to the next beat is nearer to beat 8
    e2, k2 = signed_errors(np.array([b[5] + 0.1]), b, offset=0.1)  # latency removed
    assert abs(e2[0]) < 1e-9 and k2[0] == 10
    e3, k3 = signed_errors(np.array([b[5] + 0.02]), b, offset=0.1)  # lands before its expected time
    assert k3[0] == 10 and abs(e3[0] + 0.08) < 1e-9


def test_random_phases_do_not_lock_and_score_good_or_miss():
    b = beats_at()
    rng = np.random.default_rng(3)
    t = rng.uniform(b[0], b[-2], 900)
    st = lock_stats(t, b)
    assert not st["ok"] and st["R"] < 0.1
    pts = points_for(signed_errors(t, b)[0]).mean()
    assert 25 <= pts <= 55  # chance lands in GOOD, never PERFECT/GREAT (old thresholds gave ~95)


def test_true_grid_beats_wrong_tempo_by_a_clear_margin():
    b = beats_at()
    t = locked_stops(b)
    res = null_test(t, b)
    r = res["rows"]
    assert r["true"]["ok"] and r["true"]["R"] > 0.6
    assert not r["tempo x1.06"]["ok"] and not r["tempo x0.94"]["ok"]
    m = res["margins"]
    assert m["R_true_over_wrongTempo"] > 4
    assert m["calibPoints_true_minus_wrongTempo"] > 25
    assert m["calibPoints_true_minus_chance"] > 25
    assert abs(m["trueOffsetSec"]) < 0.02
    assert "margins" in format_null_test(res)


def test_quarter_beat_shift_is_visible_in_offset_and_raw_score():
    b = beats_at()
    t = locked_stops(b)
    res = null_test(t, b)
    q = res["rows"]["shift+1/4"]
    assert abs(q["offsetSec"]) > 0.08                       # reported, so a human sees the misalignment
    assert res["margins"]["shiftRawPointsGap"] > 25         # raw (uncalibrated) points: true grid wins clearly
    assert abs(res["rows"]["true"]["calibPoints"] - q["calibPoints"]) < 5  # offset-calibrated grade is shift invariant by design


def test_constant_latency_is_calibrated_away_when_locked():
    b = beats_at()
    t = locked_stops(b, offset=0.12)
    st = lock_stats(t, b)
    assert st["ok"] and abs(st["offsetSec"] - 0.12) < 0.01
    err, _ = signed_errors(t, b, st["offsetSec"])
    assert np.median(np.abs(err)) < 0.04


def test_warp_beats_keeps_first_beat():
    b = beats_at()
    w = warp_beats(b, 1.06)
    assert w[0] == b[0] and abs((w[1] - w[0]) / (b[1] - b[0]) - 1.06) < 1e-9


MEDIA = Path(os.environ.get("KC_MEDIA_ROOT", Path.home() / "Desktop" / "KC-local"))
LIB = MEDIA / "library"


def private_clip_id(alias: str) -> str:
    """Real clip id of a public alias (`clip-NN`) from the private, untracked corpus/private/aliases.tsv."""
    f = MEDIA / "corpus" / "private" / "aliases.tsv"
    if f.exists():
        for line in f.read_text(encoding="utf-8").splitlines()[1:]:
            cols = line.split("\t")
            if len(cols) > 1 and cols[0] == alias:
                return cols[1]
    return alias


JILPUNG_CLIP = private_clip_id("clip-54")  # a fixed-camera stage performance of a fast action song, real audio


@pytest.mark.skipif(not (LIB / JILPUNG_CLIP / "analysis.json").exists(), reason="local corpus analysis not available")
def test_real_jilpung_clip_true_grid_wins():
    a = json.loads((LIB / JILPUNG_CLIP / "analysis.json").read_text(encoding="utf-8"))
    if not str(a["pipeline"].get("beats")).startswith("beat_this"):
        pytest.skip("clip has no real audio beats")
    t = np.array([s["t"] for s in a["events"]["stopPoints"]])
    # stop times in the file are rounded, grid errors are what matters here
    # recompute against the real grid: errSec + nearestBeat gives t back
    res = null_test(t, np.array(a["audio"]["beats"]))
    assert res["rows"]["true"]["ok"]
    assert res["margins"]["R_true_over_wrongTempo"] > 4
    assert not res["rows"]["tempo x1.06"]["ok"]


def test_half_beat_grid_only_where_offbeat_stops_exist():
    b = beats_at(dur=60)
    bar_of = [j // 8 for j in range(len(b))]
    rng = np.random.default_rng(2)
    per = b[1] - b[0]
    on = np.repeat(b[:-2], 3) + rng.normal(0, 0.02, (len(b) - 2) * 3)             # stops on beats only
    t = on.copy()
    sel = np.array([bar_of[min(int((x - b[0]) / per), len(b) - 1)] for x in t])
    # bars 2 and 3 additionally get as many stops on the half-beats ("and" counts)
    extra = np.concatenate([b[16:32] + per / 2 + rng.normal(0, 0.02, 16) for _ in range(3)])
    t = np.sort(np.concatenate([t, extra]))
    got = half_beat_bars(t, b, bar_of)
    assert set(got) == {2, 3}
    assert half_beat_bars(on, b, bar_of) == {}                                      # on-beat stops stay on the beat grid
    # with k=2 the half-beat stops are on-grid, with k=1 they are ~half a beat off
    e1, _ = signed_errors(np.array([b[20] + per / 2]), b, 0.0, 1)
    e2, g2 = signed_errors(np.array([b[20] + per / 2]), b, 0.0, 2)
    assert abs(e1[0]) > 0.15 and abs(e2[0]) < 1e-9 and g2[0] == 2 * 20 + 1


# ---------------------------------------------------------------- A7b: suggest-only half-time check
def _grid(period, n=400):
    return np.arange(n) * period


def test_tempo_check_fires_when_stops_sit_on_half_beats_of_a_slow_grid():
    from kc_analyzer.timing import tempo_check
    beats = _grid(0.69)  # 87 BPM grid
    rng = np.random.default_rng(0)
    stops = np.sort(np.concatenate([beats[:-1], beats[:-1] + 0.345]) + rng.normal(0, 0.01, 2 * (len(beats) - 1)))
    r = tempo_check(stops, beats, 87.0)
    assert r["suggest"] == "double" and r["suggestedBpm"] == 174.0 and r["R2"] > 0.8 and r["R1"] < 0.15


def test_tempo_check_stays_quiet_for_beat_locked_stops_fast_grids_and_few_stops():
    from kc_analyzer.timing import tempo_check
    rng = np.random.default_rng(1)
    beats = _grid(0.69)
    on_beat = np.sort(beats[:-1] + rng.normal(0, 0.01, len(beats) - 1))
    assert tempo_check(on_beat, beats, 87.0)["suggest"] is None  # a true 87 BPM clip
    fast = _grid(0.375)  # 160 BPM: doubling would be 320
    both = np.sort(np.concatenate([fast[:-1], fast[:-1] + 0.1875]))
    assert tempo_check(both, fast, 160.0)["suggest"] is None
    few = np.sort(np.concatenate([beats[:50], beats[:50] + 0.345]))
    assert tempo_check(few, beats, 87.0)["suggest"] is None  # < 200 stops
    assert tempo_check(np.array([]), beats, 87.0) is None
