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
    src = ROUTINE_TS.read_text()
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


def synth_analysis(members=4, nbeats=48, poses=None, idconf=None, exempt=(), idunc=(), clip_title="synthetic", video="v.mp4", span="0.0-30.0s"):
    """Every member holds the same pose on each beat; frames at 25 fps; counts cycle 1..8."""
    poses = poses or (["t", "high-v", "hands-on-hips", "low-v"] * 20)
    beats = [round(1.0 + i * PERIOD, 4) for i in range(nbeats)]
    frames = []
    t = 0.0
    while t < beats[-1] + 0.2:
        i = max(0, min(len(beats) - 1, int(round((t - 1.0) / PERIOD))))
        pose = poses[i % len(poses)]
        people = []
        for m in range(members):
            k = figure(*POSE_ARM_ANGLES[pose], scale=110, cx=300 + 250 * m, cy=700)
            kp = [[float(x / W), float(y / H), 0.95] for x, y in k[:, :2]]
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
        assert m["beats"] in (1, 2, 4)
        for s in m["snippets"]:
            assert len(s["kp"]) == m["beats"] * 12 + 1  # contract frame count
            assert all(len(f) == 17 and all(len(j) == 3 and all(math.isfinite(v) for v in j) for j in f) for f in s["kp"])
            assert 0 <= s["quality"] <= 1 and 0 <= s["snapAt"] <= 1
            assert s["t1"] > s["t0"]
        if m["mirrorOf"]:
            assert m["mirrorOf"] in ids
    by_id = {m["id"]: m for m in lib["moves"]}
    t_snip = by_id["t-hold"]["snippets"][0]
    assert all(m["pose"] == "t" for m in lib["moves"] if m["id"] == "t-hold")
    assert t_snip["kp"][0][11][:2] == pytest.approx([-0.25, 0], abs=0.02)  # hip root
    # a phrase (4 beats on counts 1,5) with 4 different poses exists
    assert any(m["kind"] == "phrase" and m["beats"] == 4 for m in lib["moves"])
    assert rep["phrases"]["4"] > 0 and rep["phrases"]["2"] > 0
    assert set(rep["clips"]) == {"syn"} and rep["quality"]["n"] > 0
    assert json.loads(json.dumps(lib)) == lib  # JSON-clean (no NaN)


def test_phrases_start_on_counts_and_disabled_with_no_phrases():
    lib, _ = ml.build([("syn", synth_analysis())], ml.Options(phrases=()))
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
            assert counts[idx] in ((1, 3, 5, 7) if m["beats"] == 2 else (1, 5))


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
    base, _ = ml.build([("syn", synth_analysis())], ml.Options(phrases=()))
    snips = all_snippets(base)
    t_ids = [i for i, (m, _) in snips.items() if m["id"] == "t-hold"]
    rej, rel, app = t_ids[0], t_ids[1], t_ids[2]
    cur = ml.load_curation(write_cur(tmp_path, snippets={
        rej: {"status": "rejected"}, rel: {"status": "approved", "label": "clasp"}, app: {"status": "approved"}},
        rules=[{"type": "exclude-member", "clipId": "syn", "member": "m4"}]))
    lib, rep = ml.build([("syn", synth_analysis())], ml.Options(phrases=()), cur)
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
