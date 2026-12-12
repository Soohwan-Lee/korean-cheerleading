import numpy as np

from kc_analyzer.geometry import (adiff, circ_mean, elevation, flip_angles, grade_of, grade_of_total, points_of,
                                  sample_circ, seg_angles, spread_grade)
from conftest import make_pose


def test_adiff_wraps():
    assert adiff(179, -179) == 2
    assert adiff(10, 350) == 20
    assert adiff(0, 180) == 180


def test_circ_mean_across_wrap_and_nan():
    assert abs(circ_mean(np.array([350.0, 10.0]))) < 1e-6
    m = circ_mean(np.array([[170.0], [-170.0], [np.nan]]), axis=0)
    assert abs(abs(m[0]) - 180) < 1e-6


def test_seg_angles_directions():
    kp = make_pose(500, 400, arm=(0, 0, 180, 180))
    a = seg_angles(kp[None])[0]
    assert np.allclose(a[:4], [0, 0, 180, 180], atol=1e-6)
    kp = make_pose(500, 400, arm=(-90, -90, -90, -90))
    a = seg_angles(kp[None])[0]
    assert np.allclose(elevation(a[:4]), 90)


def test_missing_keypoint_gives_nan():
    kp = make_pose(500, 400)
    kp[9, 2] = 0.1
    a = seg_angles(kp[None])[0]
    assert np.isfinite(a[0]) and np.isnan(a[1])


def test_flip_is_involution_and_mirrors_arms():
    kp = make_pose(500, 400, arm=(-30, -30, 210, 210))  # both arms symmetric about vertical
    a = seg_angles(kp[None])[0]
    f = flip_angles(a)
    assert np.allclose(adiff(a, f), 0, atol=1e-6)
    b = np.array([0.0, 0.0, 180.0, 180.0, 90, 90, 90, 90])
    assert np.allclose(adiff(flip_angles(flip_angles(b)), b), 0, atol=1e-9)
    # L arm pointing right (0) becomes an R arm pointing left (180)
    assert np.allclose(adiff(flip_angles(b)[2], 180), 0)


def test_sample_circ_interpolates_through_wrap():
    T = np.array([0.0, 1.0])
    ang = np.array([[170.0], [-170.0]])
    out = sample_circ(ang, T, np.array([0.5]))
    assert abs(abs(out[0, 0]) - 180) < 1e-6
    assert np.isnan(sample_circ(ang, T, np.array([2.0]))[0, 0])


def test_grades_match_contract_thresholds():
    assert grade_of(10, "arm") == "PERFECT" and grade_of(10.1, "arm") == "GREAT"
    assert grade_of(30, "arm") == "GOOD" and grade_of(30.1, "arm") == "MISS"
    assert grade_of(5, "leg") == "PERFECT" and grade_of(15.5, "leg") == "MISS"
    assert grade_of(-0.03, "timing") == "PERFECT" and grade_of(0.11, "timing") == "MISS" and grade_of(0.09, "timing") == "GOOD"
    assert grade_of(0.45, "position") == "GOOD"
    assert [points_of(g) for g in ("PERFECT", "GREAT", "GOOD", "MISS")] == [100, 80, 50, 0]
    assert grade_of(np.nan, "arm") is None
    assert grade_of_total(95) == "PERFECT" and grade_of_total(70) == "GREAT" and grade_of_total(30) == "GOOD" and grade_of_total(10) == "MISS"
    assert spread_grade(0.12) == "PERFECT" and spread_grade(0.4) == "MISS"
