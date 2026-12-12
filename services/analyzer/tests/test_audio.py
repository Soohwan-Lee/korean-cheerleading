import numpy as np

from kc_analyzer import audio


def test_robust_bpm_beats_frame_quantisation():
    true = 60 / 157.5
    rng = np.random.default_rng(0)
    beats = np.arange(0.16, 40, true)
    quant = np.round(beats / 0.02) * 0.02  # beat-this style 20 ms quantisation
    est = audio.robust_bpm(quant)
    assert abs(est - 157.5) < 0.15
    med = 60 / np.median(np.diff(quant))
    assert abs(est - 157.5) <= abs(med - 157.5) + 1e-6


def test_robust_bpm_survives_missed_beats():
    beats = np.arange(0, 30, 0.4)
    beats = np.delete(beats, [10, 11, 30])
    assert abs(audio.robust_bpm(beats) - 150.0) < 0.1


def test_robust_bpm_too_few():
    assert audio.robust_bpm(np.array([0.0, 0.4])) is None


def test_counts_phase_zero_and_pickup():
    beats = np.arange(0, 10, 0.5)
    c0 = audio.build_counts(len(beats), beats, 0)
    assert c0[0] == {"t": 0.0, "bar": 0, "count": 1}
    assert c0[7]["count"] == 8 and c0[8] == {"t": 4.0, "bar": 1, "count": 1}
    c3 = audio.build_counts(len(beats), beats, 3)
    assert [c["bar"] for c in c3[:3]] == [0, 0, 0]  # pickup 8-count
    assert c3[3] == {"t": 1.5, "bar": 1, "count": 1}
    assert min(c["bar"] for c in c3) == 0
    assert all(1 <= c["count"] <= 8 for c in c3)


def test_half_beat_grid():
    g = audio.half_beat_grid(np.array([0.0, 0.5, 1.0]))
    assert np.allclose(g, [0, 0.25, 0.5, 0.75, 1.0, 1.25])


def test_sections_reuse_letters_and_merge_short():
    beats = np.arange(0, 64, 0.5)
    env_t = np.arange(0, 64, 0.01)
    rms = np.where((env_t > 16) & (env_t < 32), -10.0, -25.0)
    secs = audio.sections_from_energy(beats, 0, env_t, rms, 64.0)
    labels = [s["label"] for s in secs]
    assert labels == ["구간 A", "구간 B", "구간 A"]
    assert secs[0]["start"] == 0 and secs[-1]["end"] == 64.0


def test_pick_count_phase_prefers_energy_rise():
    beats = np.arange(0, 33.0, 0.5)
    downbeats = beats[::4]
    env_t = np.arange(0, 33.0, 0.01)
    rms = np.where(env_t >= 16, -10.0, -30.0)  # loudness jump at 16 s = downbeat index 8 (even parity)
    onset = np.zeros_like(env_t)
    onset[np.abs(env_t - 16) < 0.03] = 5.0
    phase, info = audio.pick_count_phase(beats, downbeats, env_t, rms, onset)
    assert phase == 0 and info["chosenParity"] == 0
    onset2 = np.zeros_like(env_t)
    onset2[np.abs(env_t - 18) < 0.03] = 5.0
    rms2 = np.where(env_t >= 18, -10.0, -30.0)
    phase2, info2 = audio.pick_count_phase(beats, downbeats, env_t, rms2, onset2)
    assert info2["chosenParity"] == 1 and phase2 == 4


def test_robust_bpm_long_clip_no_slot_slips():
    # 165 BPM over 200 s, 20 ms quantised: the median gap is 0.36 s (=166.67 BPM); rounding against it
    # used to slip a slot every ~90 beats and report the quantised value instead of ~165.
    beats = np.arange(0.2, 200, 60 / 165.0)
    quant = np.round(beats / 0.02) * 0.02
    assert abs(audio.robust_bpm(quant) - 165.0) < 0.3
    assert abs(audio.robust_bpm(np.round(np.arange(0.2, 200, 60 / 157.0) / 0.02) * 0.02) - 157.0) < 0.3
