"""A8 kc-motion-lib-v1 miner: pose table parity with the web, normalisation, curation semantics, filters, schema."""

from __future__ import annotations

import json
import math
import re
from pathlib import Path

import numpy as np
import pytest

from kc_analyzer import motionlib as ml
from kc_analyzer.poses import POSE_ARM_ANGLES, POSE_LABEL_KO, ROUTINE_POSES, mirror_pose

ROUTINE_TS = Path(__file__).resolve().parents[3] / "packages" / "shared-domain" / "src" / "routine.ts"


# ---------------------------------------------------------------- pose table parity with the TS source of truth
@pytest.mark.skipif(not ROUTINE_TS.exists(), reason="shared-domain source not in this checkout")
def test_pose_table_matches_shared_domain():
    src = ROUTINE_TS.read_text(encoding="utf-8")
    poses = re.search(r"export const ROUTINE_POSES = \[(.*?)\] as const", src, re.S).group(1)
    assert tuple(re.findall(r"'([^']+)'", poses)) == ROUTINE_POSES
    table = re.search(r"export const POSE_ARM_ANGLES[^=]*= \{(.*?)\n\};", src, re.S).group(1)
    ts = {}
    for m in re.finditer(r"^\s*(?:'([\w-]+)'|(\w+)): \{ leftUpper: (-?\d+), leftForearm: (-?\d+), rightUpper: (-?\d+), rightForearm: (-?\d+) \}", table, re.M):
        ts[m.group(1) or m.group(2)] = tuple(float(x) for x in m.groups()[2:])
    assert ts == {k: tuple(float(x) for x in v) for k, v in POSE_ARM_ANGLES.items()}
    for m in re.finditer(r"^\s*(?:'([\w-]+)'|(\w+)): \{ label: '([^']+)', hint", src, re.M):
        assert POSE_LABEL_KO[m.group(1) or m.group(2)] == m.group(3)
    mirrors = dict(re.findall(r"if \(pose === '([\w-]+)'\) return '([\w-]+)';", src[src.index("export function mirrorRoutinePose"):][:700]))
    for p in ROUTINE_POSES:
        assert mirror_pose(p) == mirrors.get(p, p)


# ---------------------------------------------------------------- geometry
def figure(upper_l, fore_l, upper_r, fore_r, scale=100.0, cx=500.0, cy=500.0) -> np.ndarray:
    """A frontal pixel-space (y down) COCO-17 figure whose arms follow audience-view angles (deg, y up); torso = `scale`."""
    k = np.zeros((17, 3))
    k[:, 2] = 0.95
    hip = np.array([cx, cy])
    sh = hip + np.array([0, -scale])
    k[11, :2], k[12, :2] = hip + [-0.25 * scale, 0], hip + [0.25 * scale, 0]
    k[5, :2], k[6, :2] = sh + [-0.35 * scale, 0], sh + [0.35 * scale, 0]
    k[0, :2] = sh + [0, -0.45 * scale]
    for s, e, w, up, fo in ((5, 7, 9, upper_l, fore_l), (6, 8, 10, upper_r, fore_r)):
        d1 = np.array([math.cos(math.radians(up)), -math.sin(math.radians(up))])
        d2 = np.array([math.cos(math.radians(fo)), -math.sin(math.radians(fo))])
        k[e, :2] = k[s, :2] + 0.5 * scale * d1
        k[w, :2] = k[e, :2] + 0.5 * scale * d2
    for h, kn, an in ((11, 13, 15), (12, 14, 16)):
        k[kn, :2] = k[h, :2] + [0, 0.95 * scale]
        k[an, :2] = k[kn, :2] + [0, 0.95 * scale]
    return k


def test_normalise_root_scale_yup():
    px = np.stack([figure(*POSE_ARM_ANGLES["t"], scale=80, cx=300, cy=700)] * 3)
    n = ml.normalise_frames(px, 40)
    hip = (n[0, 11, :2] + n[0, 12, :2]) / 2
    assert np.allclose(hip, 0, atol=1e-9)
    assert math.isclose(float(np.linalg.norm((n[0, 5, :2] + n[0, 6, :2]) / 2)), 1.0, rel_tol=1e-9)
    assert n[0, 0, 1] > 1.0 and n[0, 15, 1] < -1.0  # head above, ankles below: y up
    assert ml.normalise_frames(px, 200) is None  # torso below the pixel floor


@pytest.mark.parametrize("pose", ROUTINE_POSES)
def test_nearest_pose_recovers_every_pose(pose):
    n = ml.normalise_frames(figure(*POSE_ARM_ANGLES[pose])[None], 40)[0]
    got, deg = ml.nearest_pose(n)
    # a few poses are near-identical in the arm-angle space (e.g. neutral vs hands-on-hips differ by ~30 deg) but the exact table entry is distance 0
    assert deg < 1.0
    assert ml.pose_distance_deg(n, pose) < 1.0


def test_mirror_swaps_pose_and_negates_x():
    n = ml.normalise_frames(figure(*POSE_ARM_ANGLES["punch-left"])[None], 40)[0]
    m = ml.mirror_frame(n)
    assert ml.nearest_pose(m)[0] == "punch-right"
    assert np.allclose(m[:, 1], n[ml.COCO_MIRROR][:, 1])


def test_upper_median_matches_ts_even_length():
    assert ml._median([0.1, 0.2, 0.3, 0.4]) == 0.3  # np.median would give 0.25: thresholds must agree with the TS builder


def test_quality_rejects_side_on_and_low_conf():
    good = ml.normalise_frames(np.stack([figure(*POSE_ARM_ANGLES["t"])] * 13), 40)
    assert ml.snippet_quality(good) > 0.8
    side = good.copy()
    side[:, 6, 0] = side[:, 5, 0] + 0.1  # shoulders collapse
    assert ml.snippet_quality(side) == 0.0
    lowc = good.copy()
    lowc[3, :, 2] = 0.1
    assert ml.snippet_quality(lowc) == 0.0


# ---------------------------------------------------------------- curation
def write_cur(tmp_path, snippets=None, rules=None, schema="kc-motion-curation-v1"):
    p = tmp_path / "motion-curation.json"
    p.write_text(json.dumps({"schema": schema, "updatedAt": "x", "snippets": snippets or {}, "rules": rules or []}))
    return p


def test_curation_semantics(tmp_path):
    cur = ml.load_curation(write_cur(
        tmp_path,
        snippets={"c:m1:1.00": {"status": "approved", "label": "hands-on-hips"}, "c:m2:2.00": {"status": "rejected", "label": "t"}, "c:m3:3.00": {"status": "approved"}},
        rules=[{"type": "exclude-member", "clipId": "c", "member": "m3"}, {"type": "exclude-clip", "clipId": "bad"}],
    ))
    assert cur.verdict("c:m1:1.00~m", "c", "m1") == "approved"  # a mirrored id maps to its base id
    assert cur.label("c:m1:1.00") == "hands-on-hips"
    assert cur.verdict("c:m2:2.00", "c", "m2") == "rejected" and cur.label("c:m2:2.00") is None  # label next to rejected dropped
    assert cur.verdict("c:m3:3.00", "c", "m3") == "approved"  # explicit approval beats the member rule
    assert cur.verdict("c:m3:4.00", "c", "m3") == "rejected"  # rule applies to the rest of the member
    assert cur.verdict("bad:m1:1.00", "bad", "m1") == "rejected"
    assert cur.verdict("c:m9:1.00", "c", "m9") == "pending"


def test_curation_missing_is_none_invalid_is_error(tmp_path):
    assert ml.load_curation(tmp_path / "nope.json") is None
    assert ml.load_curation(None) is None
    for bad in ({"schema": "wrong"}, {"schema": "kc-motion-curation-v1", "snippets": {"a": {"status": "maybe"}}},
                {"schema": "kc-motion-curation-v1", "snippets": {"a": {"status": "approved", "label": "no-such-pose"}}},
                {"schema": "kc-motion-curation-v1", "rules": [{"type": "exclude-member", "clipId": "c"}]}):
        p = tmp_path / "bad.json"
        p.write_text(json.dumps(bad))
        with pytest.raises(ValueError):
            ml.load_curation(p)
    p = tmp_path / "bad.json"
    p.write_text("{not json")
    with pytest.raises(ValueError):
        ml.load_curation(p)


# ---------------------------------------------------------------- synthetic end-to-end
BPM = 150.0
PERIOD = 60.0 / BPM
W, H = 1920, 1080


def synth_analysis(members=4, nbeats=48, poses=None, idconf=None, exempt=(), idunc=(), clip_title="synthetic", video="v.mp4", span="0.0-30.0s", legmods=None, member_poses=None):
    """Every member holds the same pose on each beat; frames at 25 fps; counts cycle 1..8."""
    poses = poses or (["t", "high-v", "hands-on-hips", "low-v"] * 20)
    beats = [round(1.0 + i * PERIOD, 4) for i in range(nbeats)]
    frames = []
    t = 0.0
    while t < beats[-1] + 0.2:
        i = max(0, min(len(beats) - 1, int(math.floor((t - 1.0 + 0.25 * PERIOD) / PERIOD + 1e-9))))  # pose k holds on [beat_k - P/4, beat_k + 3P/4)
        pose = poses[i % len(poses)]
        people = []
        for m in range(members):
            mp = (member_poses or {}).get(f"m{m + 1}")
            k = figure(*POSE_ARM_ANGLES[mp[i % len(mp)] if mp else pose], scale=110, cx=300 + 250 * m, cy=700)
            if legmods and f"m{m + 1}" in legmods:
                legmods[f"m{m + 1}"](k)
            kp = [[float(x / W), float(y / H), float(c)] for (x, y), c in zip(k[:, :2], k[:, 2])]
            person = {"id": f"m{m + 1}", "kp": kp}
            if idconf and f"m{m + 1}" in idconf and idconf[f"m{m + 1}"][0] <= t <= idconf[f"m{m + 1}"][1]:
                person["idConfidence"] = 0.2
            people.append(person)
        frames.append({"t": round(t, 3), "people": people})
        t += 0.04
    return {
        "source": {"videoFile": video, "title": clip_title, "width": W, "height": H},
        "pipeline": {"beats": "beat_this final0", "span": span},
        "audio": {"bpm": BPM, "beats": beats, "counts": [{"t": b, "bar": i // 8, "count": i % 8 + 1} for i, b in enumerate(beats)]},
        "members": [{"id": f"m{m + 1}"} for m in range(members)],
        "frames": frames,
        "events": {"roleExempt": [{"member": e, "status": "confirmed"} for e in exempt], "idUncertain": [{"member": a, "t0": b, "t1": c} for a, b, c in idunc]},
        "judgements": {"windows": []},
    }


def all_snippets(lib):
    return {s["id"]: (m, s) for m in lib["moves"] for s in m["snippets"]}


def test_build_end_to_end_valid_library():
    lib, rep = ml.build([("syn", synth_analysis())])
    assert lib["schema"] == "kc-motion-lib-v1" and lib["stepsPerBeat"] == 12
    ids = {m["id"] for m in lib["moves"]}
    assert {"t-hold", "high-v-hold", "hands-on-hips-hold", "low-v-hold"} <= ids
    for m in lib["moves"]:
        assert m["beats"] in (1, 2, 4, 8)
        for s in m["snippets"]:
            assert len(s["kp"]) == m["beats"] * 12 + 1  # contract frame count
            assert all(len(f) == 17 and all(len(j) == 3 and all(math.isfinite(v) for v in j) for j in f) for f in s["kp"])
            assert 0 <= s["quality"] <= 1 and 0 <= s["snapAt"] <= 1
            assert s["t1"] > s["t0"]
        if m["mirrorOf"]:
            assert m["mirrorOf"] in ids
    assert len(ids) == len(lib["moves"])  # move ids unique
    by_id = {m["id"]: m for m in lib["moves"]}
    t_snip = by_id["t-hold"]["snippets"][0]
    assert all(m["pose"] == "t" for m in lib["moves"] if m["id"] == "t-hold")
    assert t_snip["kp"][0][11][:2] == pytest.approx([-0.25, 0], abs=0.02)  # hip root
    # a phrase (4 beats on counts 1,5) with 4 different poses exists
    assert any(m["kind"] == "phrase" and m["beats"] == 4 for m in lib["moves"])
    assert any(m["kind"] == "phrase" and m["beats"] == 8 for m in lib["moves"])
    assert rep["phrases"]["4"] > 0 and rep["phrases"]["2"] > 0 and rep["phrases"]["8"] > 0
    assert set(rep["clips"]) == {"syn"} and rep["quality"]["n"] > 0
    assert json.loads(json.dumps(lib)) == lib  # JSON-clean (no NaN)


def test_phrases_start_on_counts_and_disabled_with_no_phrases():
    lib, _ = ml.build([("syn", synth_analysis())], ml.Options(phrases=(), mined=()))
    assert all(m["kind"] == "hold" for m in lib["moves"])
    lib, _ = ml.build([("syn", synth_analysis())])
    counts = {i: c["count"] for i, c in enumerate(synth_analysis()["audio"]["counts"])}
    beats = synth_analysis()["audio"]["beats"]
    for m in lib["moves"]:
        if m["kind"] != "phrase":
            continue
        for s in m["snippets"]:
            b = round(s["t0"] + 0.25 * PERIOD, 2)
            idx = min(range(len(beats)), key=lambda i: abs(beats[i] - b))
            assert counts[idx] in {2: (1, 3, 5, 7), 4: (1, 5), 8: (1,)}[m["beats"]]


def test_confirmed_role_exempt_member_excluded_but_suggested_not():
    an = synth_analysis(exempt=["m2"])
    an["events"]["roleExempt"].append({"member": "m3", "status": "suggested"})
    lib, rep = ml.build([("syn", an)])
    who = {s["member"] for _, s in all_snippets(lib).values()}
    assert "m2" not in who and {"m1", "m3", "m4"} <= who
    assert rep["excludedMembers"] == {"syn": ["m2"]}


def test_low_idconfidence_frames_and_uncertain_spans_excluded():
    # m1 low id confidence for 8 s, m2 flagged by events.idUncertain for 8 s
    an = synth_analysis(idconf={"m1": (3.0, 11.0)}, idunc=[("m2", 3.0, 11.0)])
    lib, rep = ml.build([("syn", an)])
    for sid, (_, s) in all_snippets(lib).items():
        if s["member"] in ("m1", "m2"):
            assert s["t1"] < 3.0 or s["t0"] > 11.0, sid
    assert any(s["member"] == "m1" for _, s in all_snippets(lib).values())  # but its other time is kept
    assert rep["framesDroppedIdConf"] > 0 and rep["rejected"]["idUncertain"] > 0
    # parity mode (used to compare against the TS provisional builder) switches both off
    lib2, _ = ml.build([("syn", an)], ml.Options(strict_id_windows=False, min_id_conf=0.0))
    assert any(3.0 < s["t0"] < 11.0 for _, s in all_snippets(lib2).values() if s["member"] in ("m1", "m2"))


def test_curation_applied_in_build(tmp_path):
    base, _ = ml.build([("syn", synth_analysis())], ml.Options(phrases=(), mined=()))
    snips = all_snippets(base)
    t_ids = [i for i, (m, _) in snips.items() if m["id"] == "t-hold"]
    rej, rel, app = t_ids[0], t_ids[1], t_ids[2]
    cur = ml.load_curation(write_cur(tmp_path, snippets={
        rej: {"status": "rejected"}, rel: {"status": "approved", "label": "clasp"}, app: {"status": "approved"}},
        rules=[{"type": "exclude-member", "clipId": "syn", "member": "m4"}]))
    lib, rep = ml.build([("syn", synth_analysis())], ml.Options(phrases=(), mined=()), cur)
    got = all_snippets(lib)
    assert rej not in got
    assert got[rel][0]["id"] == "clasp-hold" and got[rel][1].get("approved") is True  # relabelled move, flagged approved
    assert got[app][1].get("approved") is True and got[app][0]["id"] == "t-hold"
    assert all(s["member"] != "m4" for _, s in got.values() if s["id"] not in cur.snippets)
    assert rep["rejected"]["curated"] > 0 and rep["approvedVerdicts"] == 2 and rep["approvedNotInCorpus"] == 0


def test_duplicate_reencode_is_deduped(tmp_path):
    root = tmp_path / "library"
    for cid, span in (("full", "0.0-200.0s"), ("scratch30", "0.0-100.0s"), ("other", "0.0-50.0s")):
        d = root / cid
        d.mkdir(parents=True)
        an = synth_analysis(video="same.mp4" if cid != "other" else "other.mp4", span=span)
        (d / "analysis.json").write_text(json.dumps(an))
    clips, skipped = ml.pick_clips(["full", "scratch30", "other"], root)
    assert [c for c, _ in clips] == ["full", "other"]
    assert "duplicate of full" in skipped["scratch30"]
    assert ml.discover_clips(root) == ["full", "other", "scratch30"]


def test_clip_without_measured_beats_skipped(tmp_path):
    root = tmp_path / "library"
    (root / "m").mkdir(parents=True)
    an = synth_analysis()
    an["pipeline"]["beats"] = "motion-derived"
    (root / "m" / "analysis.json").write_text(json.dumps(an))
    clips, skipped = ml.pick_clips(["m", "missing"], root)
    assert clips == [] and skipped["m"] == "no measured beat grid" and skipped["missing"] == "no analysis.json"


def test_sheet_renders_synthetic_figures():
    from kc_analyzer import motionsheet

    lib, _ = ml.build([("syn", synth_analysis())])
    img = motionsheet.render(lib, per_move=3)
    assert img.ndim == 3 and img.shape[0] >= 100 and img.min() < 100  # something dark was drawn


# ---------------------------------------------------------------- A8b: lower body
from kc_analyzer import legs as lg  # noqa: E402


def stand_frames(n=6):
    return ml.normalise_frames(np.stack([figure(*POSE_ARM_ANGLES["t"])] * n), 40).copy()


def leg_mod_kneel(k):  # pixel space, y down, scale 110: left knee on the floor level with its folded-back ankle, right foot planted beside it
    k[13, :2] = [k[11, 0], k[11, 1] + 110]
    k[15, :2] = [k[13, 0] - 80, k[13, 1]]
    k[14, :2] = [k[12, 0], k[12, 1] + 80]
    k[16, :2] = [k[14, 0] + 40, k[12, 1] + 110]


def leg_mod_crouch(k):
    for h, kn, an, sgn in ((11, 13, 15, -1), (12, 14, 16, 1)):
        k[kn, :2] = [k[h, 0] + sgn * 30, k[h, 1] + 50]
        k[an, :2] = [k[h, 0] + sgn * 20, k[h, 1] + 132]


def leg_mod_lift_left(k):
    k[15, 1] -= 60  # viewer-left ankle well above the other


def leg_mod_wide(k):
    k[15, 0] -= 70
    k[16, 0] += 70


def leg_mod_step_left(k):
    k[15, 0] -= 55
    k[16, 0] -= 55
    k[13, 0] -= 30
    k[14, 0] -= 30


def leg_mod_short_legs(k):  # straight but short legs: mean hip-to-ankle drop 1.2 torso (a crouched dancer), knees bent just enough to pass the knee gate
    tor = float(np.linalg.norm((k[5, :2] + k[6, :2]) / 2 - (k[11, :2] + k[12, :2]) / 2))
    for h, kn, an in ((11, 13, 15), (12, 14, 16)):
        k[kn, :2] = [k[h, 0], k[h, 1] + 0.62 * tor]
        k[an, :2] = [k[h, 0], k[h, 1] + 1.2 * tor]


def leg_mod_low_conf(k):
    k[13:17, 2] = 0.3


@pytest.mark.parametrize("name,mod,want", [
    ("stand", None, "stand"), ("kneel", leg_mod_kneel, "kneel"), ("crouch", leg_mod_crouch, "crouch"), ("lift", leg_mod_lift_left, "lift-L"),
    ("wide", leg_mod_wide, "wide"), ("step", leg_mod_step_left, "step-L"), ("unknown", leg_mod_low_conf, None),
])
def test_leg_classes(name, mod, want):
    k = figure(*POSE_ARM_ANGLES["t"], scale=110)
    if mod:
        mod(k)
    frames = ml.normalise_frames(np.stack([k] * 6), 40)
    assert lg.classify(frames) == want


def test_short_hip_ankle_drop_is_not_stand():
    # a clip whose own standing reference is small (ref 1.0) would call this a stand by ratio; the absolute floor makes it crouch
    k = figure(*POSE_ARM_ANGLES["t"], scale=110)
    leg_mod_short_legs(k)
    frames = ml.normalise_frames(np.stack([k] * 6), 40)
    assert lg.classify(frames, ref=1.0) == "crouch"
    ok = figure(*POSE_ARM_ANGLES["t"], scale=110)  # unmodified synthetic legs drop 1.9 torso -> still stand at the same ref
    assert lg.classify(ml.normalise_frames(np.stack([ok] * 6), 40), ref=1.0) == "stand"
    # a one-leg lift does not trip the guard through its lowered mean ankle height
    lift = figure(*POSE_ARM_ANGLES["t"], scale=110)
    leg_mod_lift_left(lift)
    assert lg.classify(ml.normalise_frames(np.stack([lift] * 6), 40), ref=1.0) == "lift-L"


def test_leg_mirror_and_dominant():
    assert lg.mirror_leg("lift-L") == "lift-R" and lg.mirror_leg("step-R") == "step-L" and lg.mirror_leg("kneel") == "kneel" and lg.mirror_leg(None) is None
    assert lg.dominant(["stand", None, "stand"]) == "stand" and lg.dominant(["stand", "kneel"]) == "mixed" and lg.dominant([None]) is None
    # mirroring a frame swaps lift-L for lift-R
    k = figure(*POSE_ARM_ANGLES["t"], scale=110)
    leg_mod_lift_left(k)
    f = ml.normalise_frames(np.stack([k] * 6), 40)
    assert lg.classify(np.stack([ml.mirror_frame(x) for x in f])) == "lift-R"


def test_leg_reference_is_standing_drop():
    an = synth_analysis()
    tracks, _ = ml.member_tracks(an, set())
    ref = lg.leg_reference(tracks["m1"].kp, W, H)
    assert ref == pytest.approx(1.9, abs=0.05)  # synthetic legs: 2 x 0.95 torso


def test_kneeling_snippets_leave_pose_moves():
    an = synth_analysis(poses=["t"], legmods={"m4": leg_mod_kneel})
    lib, rep = ml.build([("syn", an)], ml.Options(phrases=(), mined=()))
    by = {m["id"]: m for m in lib["moves"]}
    assert {s["member"] for s in by["t-hold"]["snippets"]} == {"m1", "m2", "m3"}
    assert "kneel-hold" in by and {s["member"] for s in by["kneel-hold"]["snippets"]} == {"m4"}
    assert by["kneel-hold"]["pose"] is None and by["kneel-hold"]["kind"] == "hold" and by["kneel-hold"]["beats"] == 1
    assert all(s["legs"] == "kneel" and s["labels"] == ["t"] for s in by["kneel-hold"]["snippets"])
    assert all(s["legs"] == "stand" for s in by["t-hold"]["snippets"])
    assert rep["legs"]["movedFromPose"]["t"]["kneel"] >= len(by["kneel-hold"]["snippets"])


def test_lift_moves_mirror_each_other():
    an = synth_analysis(poses=["t"], legmods={"m3": leg_mod_lift_left, "m4": lambda k: (k.__setitem__((16, 1), k[16, 1] - 60))})
    lib, _ = ml.build([("syn", an)], ml.Options(phrases=(), mined=()))
    by = {m["id"]: m for m in lib["moves"]}
    assert by["leg-lift-L-hold"]["mirrorOf"] == "leg-lift-R-hold" and by["leg-lift-R-hold"]["mirrorOf"] == "leg-lift-L-hold"


def test_unknown_legs_keep_or_drop():
    an = synth_analysis(poses=["t"], legmods={"m4": leg_mod_low_conf})
    keep, _ = ml.build([("syn", an)], ml.Options(phrases=(), mined=()))
    drop, rep = ml.build([("syn", an)], ml.Options(phrases=(), mined=(), unknown_legs="drop"))
    ids = lambda lib: {s["member"] for m in lib["moves"] for s in m["snippets"]}  # noqa: E731
    assert "m4" in ids(keep) and "m4" not in ids(drop) and rep["legs"]["unknownDropped"] > 0
    assert any(s["legs"] is None for m in keep["moves"] for s in m["snippets"])


# ---------------------------------------------------------------- A8b: mined 8-/4-count phrases
def mined(lib, n):
    return [m for m in lib["moves"] if m["kind"].startswith("phrase") and m["beats"] == n and m["snippets"][0].get("changes") is not None]


def test_mined_phrases_shape_and_consensus():
    lib, rep = ml.build([("syn", synth_analysis())])
    for n in (4, 8):
        mv = mined(lib, n)
        assert mv, n
        for m in mv:
            assert 1 <= len(m["snippets"]) <= 3  # near-identical windows are variants of one move, capped
            for s in m["snippets"]:
                assert len(s["kp"]) == n * 12 + 1 and len(s["labels"]) == n and len(s["legsByBeat"]) == n
                assert s["changes"] >= 1 and s["agree"] >= 1  # all 4 members did the same thing
                assert set(s["labels"]) <= {"t", "high-v", "hands-on-hips", "low-v"}
                assert s["legs"] == "stand"
    assert rep["mined"]["phrase8"]["clusters"] >= 1 and rep["mined"]["phrase8"]["duplicates"] >= 0
    # the same 4-beat sequence recurs every 4 beats: near-duplicates collapse to very few moves
    assert len(mined(lib, 4)) <= 4


def test_static_windows_are_not_mined():
    lib, rep = ml.build([("syn", synth_analysis(poses=["t"]))])
    assert not mined(lib, 4) and not mined(lib, 8)
    assert rep["mined"]["phrase4"]["static"] == rep["mined"]["phrase4"]["candidates"] > 0


def test_unison_beats_lone_dancer_and_lone_needs_quality():
    # three members do the sequence, m4 does something else every beat: m4 has no partner, the others agree
    other = ["touchdown", "clasp", "k-left", "punch-left"]
    an = synth_analysis(member_poses={"m4": other})
    lib, _ = ml.build([("syn", an)])
    for m in mined(lib, 4):
        for s in m["snippets"]:
            if s["member"] == "m4":
                assert s["agree"] == 0
            else:
                assert s["agree"] >= 2
    lib2, rep2 = ml.build([("syn", an)], ml.Options(lone_quality=1.01))  # nobody lone is good enough
    assert all(s["member"] != "m4" for m in mined(lib2, 4) for s in m["snippets"]) and rep2["mined"]["phrase4"]["loneLowQuality"] > 0


def test_weak_beats_allowance():
    an = synth_analysis(nbeats=10)  # a single 8-count window per member
    for fr in an["frames"]:  # beat 3 of the first 8-count (t = 1 + 2P .. 1 + 3P): the figure turns side-on
        if 1.0 + 2 * PERIOD - 0.01 <= fr["t"] <= 1.0 + 3 * PERIOD + 0.01:
            for p in fr["people"]:
                p["kp"][6][0] = p["kp"][5][0] + 0.01
    for bad_beats, want_first in (({8: 0, 4: 0}, False), ({8: 2, 4: 1}, True)):
        lib, _ = ml.build([("syn", an)], ml.Options(bad_beats=bad_beats, phrases=()))
        first = [s for m in mined(lib, 8) for s in m["snippets"] if abs(s["t0"] - (1.0 - 0.25 * PERIOD)) < 0.02]
        assert bool(first) == want_first
        if first:
            assert 2 in first[0]["weakBeats"]


def test_mirror_twins_linked_and_ids_unique():
    an = synth_analysis(poses=["diagonal-left", "t", "punch-left", "low-v"], member_poses={"m3": ["diagonal-right", "t", "punch-right", "low-v"], "m4": ["diagonal-right", "t", "punch-right", "low-v"]})
    lib, _ = ml.build([("syn", an)], ml.Options(dedupe_deg=18.0))
    ids = [m["id"] for m in lib["moves"]]
    assert len(ids) == len(set(ids))
    sids = [s["id"] for m in lib["moves"] for s in m["snippets"]]
    assert len(sids) == len(set(sids))
    pairs = [(m["id"], m["mirrorOf"]) for m in lib["moves"] if m["kind"] == "phrase" and m["beats"] == 4 and m["mirrorOf"]]
    assert pairs and all(dict(pairs).get(b) == a for a, b in pairs)


def test_literal_phrase_kinds_and_no_phrases_flag():
    lib, _ = ml.build([("syn", synth_analysis())], ml.Options(literal_phrase_kinds=True))
    kinds = {(m["kind"], m["beats"]) for m in lib["moves"] if m["kind"].startswith("phrase")}
    assert ("phrase8", 8) in kinds and ("phrase4", 4) in kinds and ("phrase", 2) in kinds
    lib, _ = ml.build([("syn", synth_analysis())], ml.Options(phrases=(), mined=()))
    assert all(m["kind"] == "hold" for m in lib["moves"])


def test_max_phrase_moves_caps_size():
    lib, _ = ml.build([("syn", synth_analysis(poses=["t", "high-v", "low-v", "neutral", "hands-on-hips", "clasp", "touchdown", "punch-left"]))], ml.Options(max_phrase_moves=1))
    assert len(mined(lib, 8)) <= 1 and len(mined(lib, 4)) <= 1


def test_phrase_sheet_renders():
    from kc_analyzer import motionsheet

    lib, _ = ml.build([("syn", synth_analysis())])
    img = motionsheet.render_phrases(lib, n8=2, n4=2)
    assert img.shape[0] >= 150 and img.min() < 100
    img = motionsheet.render(lib, per_move=2, legs_per_class=3)
    assert img.min() < 100


# ---------------------------------------------------------------- A7b: tutorials (single authoritative instructor)
def test_tutorial_instructor_needs_no_unison_and_is_marked():
    an = synth_analysis(members=1)
    perf, rep_p = ml.build([("syn", an)], ml.Options(lone_quality=1.01))  # lone performer below the lone gate: nothing mined
    assert not mined(perf, 4) and not mined(perf, 8) and rep_p["mined"]["phrase4"]["loneLowQuality"] > 0
    tut, rep_t = ml.build([("syn", an)], ml.Options(lone_quality=1.01, clip_kinds={"syn": "tutorial"}))
    for n in (4, 8):
        assert mined(tut, n), n
        for m in mined(tut, n):
            assert all(s["source"] == "tutorial" and s["agree"] == 0 for s in m["snippets"])
    assert all(s["source"] == "tutorial" for m in tut["moves"] for s in m["snippets"])
    assert tut["sources"][0]["kind"] == "tutorial"
    assert rep_t["mined"]["phrase8"].get("loneLowQuality", 0) == 0


def test_tutorial_keeps_a_quality_gate():
    an = synth_analysis(members=1)
    lib, rep = ml.build([("syn", an)], ml.Options(clip_kinds={"syn": "tutorial"}, tutorial_min_quality=1.01))
    assert not mined(lib, 4) and rep["mined"]["phrase4"]["tutorialLowQuality"] > 0


def test_tutorial_phrases_have_their_own_move_budget():
    perf = synth_analysis(members=4)
    tut = synth_analysis(members=1)  # same choreography as the performance: still clustered in a pool of its own
    # performance cap of 0 moves would have squeezed the tutorial out before; the budgets are separate
    lib, _ = ml.build([("perf", perf), ("tut", tut)], ml.Options(max_phrase_moves=0, clip_kinds={"tut": "tutorial"}))
    srcs = {s.get("source") for n in (4, 8) for m in mined(lib, n) for s in m["snippets"]}
    assert srcs == {"tutorial"}
    lib2, _ = ml.build([("perf", perf), ("tut", tut)], ml.Options(max_tutorial_moves=0, clip_kinds={"tut": "tutorial"}))
    assert "tutorial" not in {s.get("source") for n in (4, 8) for m in mined(lib2, n) for s in m["snippets"]}
