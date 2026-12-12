import json
import math

import numpy as np

from kc_analyzer import floor, identity, track, writer
from conftest import make_pose


def trk(tid, f0, f1, x0, x1, W=1280, H=720, scale=1.0, hist=None, arm=(0, 0, 180, 180)):
    f = np.arange(f0, f1 + 1)
    kp, box = [], []
    for k, fi in enumerate(f):
        x = x0 + (x1 - x0) * k / max(len(f) - 1, 1)
        p = make_pose(x, 400, arm=arm, scale=scale)
        kp.append(p / np.array([W, H, 1.0]))
        top = p[0, 1] - 15
        box.append([(x - 40) / W, top / H, (x + 40) / W, (400 + 90 * scale) / H])
    h = np.tile(hist if hist is not None else np.ones(32) * 8, (len(f), 1))
    return identity.Trk(id=tid, f=f, kp=np.array(kp), box=np.array(box), hist=h, score=np.full(len(f), 0.8), W=W, H=H)


def test_limb_ratios_scale_free():
    a = identity.limb_ratios(make_pose(500, 400, scale=1.0))
    b = identity.limb_ratios(make_pose(100, 300, scale=1.7))
    assert np.allclose(a, b, atol=1e-6)


def test_pair_cost_prefers_continuation():
    fps = 15.0
    a = trk("a", 0, 30, 300, 320)
    near = trk("b", 36, 80, 330, 340)
    far = trk("c", 36, 80, 900, 900)
    sig = {k.id: identity.shape_signature(k) for k in (a, near, far)}
    h = {k.id: identity.mean_hist(k) for k in (a, near, far)}
    c_near = identity.pair_cost(a, near, fps, sig["a"], sig["b"], h["a"], h["b"])
    c_far = identity.pair_cost(a, far, fps, sig["a"], sig["c"], h["a"], h["c"])
    assert c_near < 1.0 < c_far


def test_stitch_reconnects_after_gap_without_swapping_neighbours():
    fps, n = 15.0, 120
    L1 = trk("t1", 0, 40, 300, 300)
    L2 = trk("t2", 55, 119, 300, 310)   # same person after a 1 s dropout
    R = trk("t3", 0, 119, 800, 800)
    cands = [L1, R, L2]
    slots, leftover, sf, info = identity.stitch(cands, 2, n, fps)
    ids = [[t.id for t in s.trks] for s in slots]
    assert ["t1", "t2"] in ids and ["t3"] in ids
    assert leftover == []
    assert [t.id for t in slots[0].trks][0] in ("t1",)  # left slot first


def test_duplicate_overlap_is_tolerated_not_double_counted():
    a = trk("a", 0, 40, 300, 300)
    b = trk("b", 30, 90, 302, 302)
    assert identity.is_duplicate_overlap(a, b)
    c = trk("c", 30, 90, 700, 700)
    assert not identity.is_duplicate_overlap(a, c)


def test_estimate_member_count_ignores_brief_dips():
    cands = [trk(f"t{i}", 0, 99, 100 + 150 * i, 100 + 150 * i) for i in range(5)]
    cands[4] = trk("t4", 0, 59, 700, 700)
    assert identity.estimate_member_count(cands, 100) == 5


def test_overrides_split_merge_exclude():
    from kc_analyzer.identity import Person, apply_overrides

    def person(pid, src):
        return Person(id=pid, src=src, kp=np.full((17, 3), 0.9), box=np.array([0, 0, 1, 1.0]))

    frames = [{"m2": person("m2", "t2"), "t9": person("t9", "t9"), "t5": person("t5", "t5")} for _ in range(10)]
    times = [i / 10 for i in range(10)]
    ov = {"split": [{"id": "m2", "at": 0.5, "newId": "m6"}], "merge": [["t9", "m3"]], "exclude": ["t5"], "rename": {"m3": "지민"}}
    out, ren = apply_overrides(frames, times, ov)
    assert "m2" in out[4] and "m6" not in out[4] and "m6" in out[5] and "m2" not in out[5]
    assert all("m3" in f and "t9" not in f and "t5" not in f for f in out)
    assert ren == {"m3": "지민"}


def test_track_jump_split():
    W, H = 1280, 720
    frames = []
    for i in range(10):
        x = 0.2 if i < 5 else 0.7
        frames.append({"dets": [{"box": [x, 0.3, x + 0.05, 0.6]}]})
    members = [[i, 0] for i in range(10)]
    parts = track.split_on_jumps(members, frames, W, H)
    assert [len(p) for p in parts] == [5, 5]


def test_manual_homography_maps_corners():
    W, H = 1280, 720
    pts = floor.parse_floor_arg("0.1,0.9,0.9,0.9,0.8,0.6,0.2,0.6", W, H)
    fl = floor.manual_floor(pts)
    hm = floor.homography(fl, W, H)
    out = floor.apply_h(hm, np.array([[0.1 * W, 0.9 * H], [0.8 * W, 0.6 * H]]))
    assert np.allclose(out[0], [-5, 0], atol=1e-6) and np.allclose(out[1], [5, 6], atol=1e-6)
    # pixels accepted too
    px = floor.parse_floor_arg("128,648,1152,648,1024,432,256,432", W, H)
    assert np.allclose(px, pts, atol=1e-6)
    assert fl["method"] == "manual-4pt"


def test_auto_floor_is_flagged_and_orders_depth():
    W, H = 1280, 720
    from kc_analyzer.identity import Person

    frames = []
    rng = np.random.default_rng(1)
    for _ in range(40):
        fr = {}
        for k, (x, y, sc) in enumerate([(300, 600, 1.0), (640, 600, 1.0), (500, 420, 0.7)]):
            kp = make_pose(x, y - 90 * sc, scale=sc)
            kp[15] = (x - 8 * sc, y, 0.9)
            kp[16] = (x + 8 * sc, y, 0.9)
            fr[f"m{k + 1}"] = Person(id=f"m{k + 1}", src="t", kp=kp / np.array([W, H, 1.0]), box=np.array([0, 0, 1, 1.0]))
        frames.append(fr)
    fl = floor.auto_floor(frames, W, H)
    assert fl is not None and fl["method"] == "auto-feet" and len(fl["imagePoints"]) == 4
    hm = floor.homography(fl, W, H)
    near = floor.apply_h(hm, np.array([[640, 600]]))[0]
    far = floor.apply_h(hm, np.array([[500, 420]]))[0]
    assert far[1] > near[1]


def test_writer_clean_no_nan_and_strict_json():
    doc = {"a": float("nan"), "b": [1.0, float("inf"), {"c": float("-inf")}], "d": 1.5}
    c = writer.clean(doc)
    s = json.dumps(c, allow_nan=False)
    assert "NaN" not in s and c["a"] is None and c["b"][1] is None and c["b"][2]["c"] is None


def test_library_split_title():
    from kc_analyzer.library import split_title

    assert split_title("KAIST ELKA — 그대 그리고 나") == ("KAIST ELKA", "그대 그리고 나")
    assert split_title("Only school") == ("Only school", "")
