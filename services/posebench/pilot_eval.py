"""Pilot evaluation on 3D pose (Stage E prototype): relation-aware sync, hit timing and hold quality.

usage: python pilot_eval.py <window id> <model> <analysis.json with audio beats> [members]

Everything is measured in a body frame built from each dancer's own 3D shoulders and hips, so the
camera angle and the dancer's facing do not change the numbers. Outputs <window>/eval_<model>.json.

Tolerances are not fixed by hand: the noise floor (how much a still pose jitters) and the team's own
typical spread set the bands, and joint groups get different weights (see TOL below).
"""

from __future__ import annotations

import json
import sys
from itertools import combinations

import numpy as np

from clips import work_root

# KC 25-point layout: COCO-17, then left hand (thumb tip, index MCP, middle tip, pinky MCP), right hand.
L_SHO, R_SHO, L_ELB, R_ELB, L_WRI, R_WRI = 5, 6, 7, 8, 9, 10
L_HIP, R_HIP, L_KNE, R_KNE, L_ANK, R_ANK = 11, 12, 13, 14, 15, 16
L_MID, R_MID = 19, 23  # middle finger tips
NOSE, L_EAR, R_EAR = 0, 3, 4

# segment name -> (from, to); the mirror partner swaps L/R
SEGMENTS = {
    "L upper arm": (L_SHO, L_ELB), "L forearm": (L_ELB, L_WRI), "L hand": (L_WRI, L_MID),
    "R upper arm": (R_SHO, R_ELB), "R forearm": (R_ELB, R_WRI), "R hand": (R_WRI, R_MID),
    "L thigh": (L_HIP, L_KNE), "L shin": (L_KNE, L_ANK),
    "R thigh": (R_HIP, R_KNE), "R shin": (R_KNE, R_ANK),
}
MIRROR = {k: (k.replace("L ", "R ") if k.startswith("L ") else k.replace("R ", "L ")) for k in SEGMENTS}
GROUP = {"upper arm": "arms", "forearm": "arms", "hand": "hands", "thigh": "legs", "shin": "legs"}
# Tolerance multipliers relative to the arm band: arms define the cheer shape; hands are small and
# noisier; legs move less and matter less on most counts.
TOL = {"arms": 1.0, "hands": 1.6, "legs": 1.4}
OCCLUDED_SHARE = 0.4  # share of a member's box covered by a dancer in front -> occluded, not graded
OWN_PART_SHARE = 0.3  # outside the majority on more than this share of holds -> own part (lead), not graded on angles
LINK_DEG = 30.0  # mean arm-segment angle under which two members count as doing the same pose
DIFFERENT_DEG = 45.0  # a pair this far apart under every relation is doing different choreography (e.g. a lead part)


def unit(v: np.ndarray) -> np.ndarray:
    return v / np.linalg.norm(v, axis=-1, keepdims=True)


def body_frame(k3: np.ndarray) -> np.ndarray:
    """(..., 25, 3) -> rotation (..., 3, 3) whose rows are the dancer's left, up and forward axes."""
    x = unit(k3[..., L_SHO, :] - k3[..., R_SHO, :] + k3[..., L_HIP, :] - k3[..., R_HIP, :])
    up = (k3[..., L_SHO, :] + k3[..., R_SHO, :] - k3[..., L_HIP, :] - k3[..., R_HIP, :]) / 2
    y = unit(up - (up * x).sum(-1, keepdims=True) * x)
    z = np.cross(x, y)
    return np.stack([x, y, z], axis=-2)


def segment_dirs(k3: np.ndarray) -> dict[str, np.ndarray]:
    """Unit direction of every segment in the dancer's body frame, (F, 3) each."""
    R = body_frame(k3)
    out = {}
    for name, (a, b) in SEGMENTS.items():
        d = k3[:, b] - k3[:, a]
        out[name] = unit(np.einsum("fij,fj->fi", R, d))
    return out


def angle(a: np.ndarray, b: np.ndarray) -> np.ndarray:
    return np.degrees(np.arccos(np.clip((a * b).sum(-1), -1, 1)))


def mirrored(dirs: dict[str, np.ndarray]) -> dict[str, np.ndarray]:
    flip = np.array([-1.0, 1.0, 1.0])
    return {name: dirs[MIRROR[name]] * flip for name in dirs}


# ---------------------------------------------------------------- members from tracks

def members_from_tracks(kp3: np.ndarray, boxes: dict[int, dict[int, list]], tids, n_members: int | None):
    """Stitch track fragments into members (no time overlap, close in space), keep the n longest."""
    F = kp3.shape[0]
    spans = []
    for j, t in enumerate(tids):
        fr = sorted(boxes[t])
        if len(fr) < 5:
            continue
        spans.append({"cols": [j], "frames": set(fr), "first": fr[0], "last": fr[-1],
                      "start_box": boxes[t][fr[0]], "end_box": boxes[t][fr[-1]]})
    spans.sort(key=lambda s: -len(s["frames"]))
    # Greedy global stitching: always join the closest (end of one fragment -> start of a later one)
    # pair first. Dancers hidden behind others in a formation change reappear several seconds later,
    # so long gaps are allowed, with a reach that grows with the gap (up to 2.5 body heights).
    while True:
        best = None
        for a, b in combinations(range(len(spans)), 2):
            A, B = spans[a], spans[b]
            if len(A["frames"] & B["frames"]) > 2:
                continue
            first, second = (A, B) if A["last"] < B["first"] else (B, A)
            gap = second["first"] - first["last"]
            if gap > 20 * 15:  # > 20 s apart: do not guess
                continue
            e, s = np.array(first["end_box"][:4]), np.array(second["start_box"][:4])
            h = max(e[3] - e[1], s[3] - s[1])
            dist = np.linalg.norm((e[:2] + e[2:]) / 2 - (s[:2] + s[2:]) / 2) / h
            reach = min(0.8 + gap / 60.0, 2.5)
            if dist < reach and (best is None or dist < best[0]):
                best = (dist, first, second)
        if best is None:
            break
        _, first, second = best
        first["cols"] += second["cols"]
        first["frames"] |= second["frames"]
        first["last"], first["end_box"] = second["last"], second["end_box"]
        spans.remove(second)
    if n_members is None:
        counts = np.bincount([f for s in spans for f in s["frames"]], minlength=F)
        n_members = int(np.median(counts[counts > 0]))
    spans = sorted(spans, key=lambda s: -len(s["frames"]))[:n_members]
    out = np.full((F, len(spans), kp3.shape[2], 3), np.nan, np.float32)
    xs = []
    for m, s in enumerate(spans):
        for c in s["cols"]:
            ok = ~np.isnan(kp3[:, c, 0, 0])
            out[ok, m] = kp3[ok, c]
        xs.append(np.nanmedian([(boxes[tids[c]][f][0] + boxes[tids[c]][f][2]) / 2
                                for c in s["cols"] for f in boxes[tids[c]]]))
    order = np.argsort(xs)  # number members left to right as seen by the camera
    return out[:, order], len(spans), [spans[i]["cols"] for i in order]


# ---------------------------------------------------------------- timing

def wrist_speed(k3: np.ndarray, fps: float) -> np.ndarray:
    """Hand speed in torso lengths per second, both wrists, body frame (independent of travel)."""
    R = body_frame(k3)
    torso = np.linalg.norm((k3[:, L_SHO] + k3[:, R_SHO] - k3[:, L_HIP] - k3[:, R_HIP]) / 2, axis=-1)
    v = 0.0
    for w, s in ((L_WRI, L_SHO), (R_WRI, R_SHO)):
        rel = np.einsum("fij,fj->fi", R, k3[:, w] - k3[:, s]) / torso[:, None]
        v = v + np.linalg.norm(np.gradient(rel, axis=0), axis=-1) * fps
    return v / 2


def hit_offsets(speed: np.ndarray, t: np.ndarray, beats: np.ndarray, beat_s: float) -> np.ndarray:
    """For each beat, offset (s) of the arrival: the speed minimum right after a fast phase,
    searched within +-0.5 beat; NaN when the arms were not moving into that beat (no hit)."""
    out = np.full(len(beats), np.nan)
    for i, b in enumerate(beats):
        win = np.where((t >= b - 0.5 * beat_s) & (t <= b + 0.5 * beat_s))[0]
        pre = np.where((t >= b - beat_s) & (t < b))[0]
        if len(win) < 3 or len(pre) < 2 or np.isnan(speed[win]).any():
            continue
        if np.nanmax(speed[pre]) < 1.5:  # torso lengths/s: no real snap into this beat
            continue
        j = win[np.argmin(speed[win])]
        if 0 < j < len(speed) - 1 and not np.isnan(speed[j - 1:j + 2]).any():
            a, b0, c = speed[j - 1], speed[j], speed[j + 1]
            den = a - 2 * b0 + c
            frac = 0.5 * (a - c) / den if den > 1e-9 else 0.0
            out[i] = t[j] + np.clip(frac, -0.5, 0.5) * (t[1] - t[0]) - b
    return out


# ---------------------------------------------------------------- main

def load_audio(path: str) -> dict:
    """The analyzer's `audio` block, from a library analysis.json or a `kc-analyze audio` output."""
    an = json.loads(open(path, encoding="utf-8").read())
    return an.get("audio", an)


def load_session(wid: str, model: str, audio_path: str, n_members: int | None = None) -> dict:
    """Members' 3D poses on the beat grid: stitched members (occluded frames NaN), body-frame segment
    directions, wrist speeds, hit offsets and the frame where the group lands on every beat."""
    d = work_root() / wid
    z = np.load(d / f"pose_{model}.npz")
    tr = json.loads((d / "tracks.json").read_text())
    fps = float(tr["fps"])
    t0 = float(tr["frames"][0]["t"])
    t = t0 + np.arange(len(tr["frames"])) / fps
    tids = [int(x) for x in z["tids"]]
    boxes: dict[int, dict[int, list]] = {tid: {} for tid in tids}
    for fi, f in enumerate(tr["frames"]):
        for r in f["boxes"]:
            boxes[int(r[5])][fi] = r
    k3, M, member_cols = members_from_tracks(z["kp3d"], boxes, tids, n_members)
    # Visibility (simple P3): a member whose box is mostly covered by another dancer's box is being
    # occluded; the 3D model still returns a full body there, but it is a guess, so it is not graded.
    occluded = np.zeros((k3.shape[0], M), bool)
    for fi in range(k3.shape[0]):
        frame_boxes = [boxes[tid][fi] for tid in tids if fi in boxes[tid]]
        for m, cols in enumerate(member_cols):
            mine = [boxes[tids[c]][fi] for c in cols if fi in boxes[tids[c]]]
            if not mine:
                continue
            x1, y1, x2, y2 = mine[0][:4]
            area = max((x2 - x1) * (y2 - y1), 1e-6)
            for b in frame_boxes:
                if b is mine[0]:
                    continue
                iw = max(0.0, min(x2, b[2]) - max(x1, b[0]))
                ih = max(0.0, min(y2, b[3]) - max(y1, b[1]))
                # only count it when the other dancer is in front (lower feet = closer to the camera)
                if iw * ih / area > OCCLUDED_SHARE and b[3] >= y2:
                    occluded[fi, m] = True
                    break
    k3[occluded] = np.nan

    audio = load_audio(audio_path)
    beats = np.array(audio["beats"], float)
    counts = audio["counts"]
    beat_s = float(np.median(np.diff(beats)))
    beats_in = (beats >= t[0] + beat_s) & (beats <= t[-1] - beat_s)

    dirs = [segment_dirs(k3[:, m]) for m in range(M)]
    mdirs = [mirrored(x) for x in dirs]
    speeds = [wrist_speed(k3[:, m], fps) for m in range(M)]

    # --- noise floor: frame-to-frame direction change while the hands are still (holds)
    still = []
    for m in range(M):
        s = speeds[m]
        calm = max(0.3, float(np.nanpercentile(s, 15))) if np.isfinite(s).any() else 0.3
        for name in ("L upper arm", "R upper arm", "L forearm", "R forearm"):
            a = angle(dirs[m][name][1:], dirs[m][name][:-1])
            ok = (s[1:] < calm) & (s[:-1] < calm) & ~np.isnan(a)
            still.append(a[ok])
    still = np.concatenate(still) if still else np.array([])
    noise = float(np.median(still) * 1.4826 / np.sqrt(2)) if len(still) else float("nan")

    # --- hit timing per member, then sample poses where the group actually lands (beat + group offset):
    # comparing at the bare beat time catches arms mid-snap whenever the whole team hits a little late
    offsets = np.stack([hit_offsets(speeds[m], t, beats, beat_s) for m in range(M)], axis=1)  # (B, M)
    with np.errstate(all="ignore"), __import__("warnings").catch_warnings():
        __import__("warnings").simplefilter("ignore", RuntimeWarning)
        group_off = np.nanmedian(offsets, axis=1)
    land = beats + np.clip(np.nan_to_num(group_off), -0.4 * beat_s, 0.4 * beat_s)
    beat_idx = np.clip(np.round((land - t0) * fps).astype(int), 0, len(t) - 1)
    # holds: the group's hands are (nearly) still at the landing frame -> grade angles; otherwise only timing
    gspeed = np.nanmedian(np.stack(speeds, axis=1), axis=1)
    hold_thr = float(np.nanpercentile(gspeed, 40))
    is_hold = gspeed[beat_idx] <= hold_thr
    return {"d": d, "t": t, "t0": t0, "fps": fps, "k3": k3, "M": M, "member_cols": member_cols, "tids": tids, "boxes": boxes,
            "occluded": occluded, "audio": audio, "beats": beats, "counts": counts, "beat_s": beat_s,
            "beats_in": beats_in, "dirs": dirs, "mdirs": mdirs, "speeds": speeds, "noise": noise,
            "offsets": offsets, "group_off": group_off, "beat_idx": beat_idx, "is_hold": is_hold}


def main() -> None:
    wid, model, analysis_path = sys.argv[1:4]
    n_members = int(sys.argv[4]) if len(sys.argv) > 4 else None
    S = load_session(wid, model, analysis_path, n_members)
    d, t, fps, M, member_cols, occluded = S["d"], S["t"], S["fps"], S["M"], S["member_cols"], S["occluded"]
    beats, counts, beat_s, beats_in = S["beats"], S["counts"], S["beat_s"], S["beats_in"]
    dirs, mdirs, noise = S["dirs"], S["mdirs"], S["noise"]
    offsets, group_off, beat_idx, is_hold = S["offsets"], S["group_off"], S["beat_idx"], S["is_hold"]
    bars: dict[int, list[int]] = {}
    for i, c in enumerate(counts):
        if beats_in[i]:
            bars.setdefault(int(c["bar"]), []).append(i)

    def pose_dist(A, B, ia, ib):
        names = [n for n in SEGMENTS if GROUP[n.split(" ", 1)[1]] == "arms"]
        v = [angle(A[n][ia], B[n][ib]) for n in names]
        return float(np.nanmean(v))

    # --- relation discovery per 8-count bar
    relations = []
    for bar, idxs in sorted(bars.items()):
        if len(idxs) < 6:
            continue
        fi = beat_idx[idxs]
        for a, b in combinations(range(M), 2):
            cand = {"same": pose_dist(dirs[a], dirs[b], fi, fi),
                    "mirror": pose_dist(dirs[a], mdirs[b], fi, fi)}
            for lag in (1, 2):
                ok = fi + int(round(lag * beat_s * fps)) < len(t)
                if ok.sum() >= 5:
                    cand[f"b +{lag} count"] = pose_dist(dirs[a], dirs[b], fi[ok], fi[ok] + int(round(lag * beat_s * fps)))
                    cand[f"a +{lag} count"] = pose_dist(dirs[b], dirs[a], fi[ok], fi[ok] + int(round(lag * beat_s * fps)))
            best = min(cand, key=lambda k: cand[k] if not np.isnan(cand[k]) else 1e9)
            residual = cand[best]
            if residual > DIFFERENT_DEG:
                best = "different"
            relations.append({"bar": bar, "a": a + 1, "b": b + 1, "relation": best,
                              "residual_deg": round(residual, 1),
                              "same_deg": round(cand["same"], 1), "mirror_deg": round(cand["mirror"], 1)})

    # --- who should match whom, per count. Groups change inside an 8-count (kneel/stand levels,
    # alternating members, a lead part), so at every hold the members are linked when their arm
    # poses agree (directly or mirrored) and each member is graded against its own group:
    #   one group                       -> unison, everyone graded against everyone
    #   a majority group + 1 outlier    -> the outlier is graded against the majority (likely a mistake)
    #   several groups of >= 2          -> an intended pattern (levels, alternating, halves); graded inside groups
    #   otherwise                       -> unclear, not graded
    arm_names = [n for n in SEGMENTS if GROUP[n.split(" ", 1)[1]] == "arms"]

    def group_and_grade(members: list[int]):
        dev = {n: np.full((len(beats), M), np.nan) for n in SEGMENTS}
        pattern: dict[int, str] = {}
        outside = np.zeros(M)
        seen = np.zeros(M)
        for i in np.where(beats_in & is_hold)[0]:
            f = beat_idx[i]
            # only members actually seen (not missing / occluded) at this count take part
            active = [m for m in members if not np.isnan(dirs[m]["L upper arm"][f]).any()
                      and not np.isnan(dirs[m]["R upper arm"][f]).any()]
            A = len(active)
            if A < 2:
                continue
            seen[active] += 1
            D = np.full((M, M), np.inf)
            use_mirror = np.zeros((M, M), bool)
            for a, b in combinations(active, 2):
                ds = np.nanmean([angle(dirs[a][n][f], dirs[b][n][f]) for n in arm_names])
                dm = np.nanmean([angle(dirs[a][n][f], mdirs[b][n][f]) for n in arm_names])
                D[a, b] = D[b, a] = min(ds, dm)
                use_mirror[a, b] = use_mirror[b, a] = dm < ds
            comp = {m: m for m in active}  # single-link components at LINK_DEG
            for a, b in combinations(active, 2):
                if D[a, b] < LINK_DEG:
                    ca, cb = comp[a], comp[b]
                    comp = {m: (ca if c == cb else c) for m, c in comp.items()}
            groups = sorted(([m for m in active if comp[m] == c] for c in set(comp.values())), key=len, reverse=True)
            big = groups[0]
            for m in active:
                if m not in big:
                    outside[m] += 1
            if len(groups) == 1:
                pattern[i] = "unison"
                grade = {m: [o for o in big if o != m] for m in active}
            elif len(big) >= A - 1 and A >= 3:
                out = [m for m in active if m not in big]
                pattern[i] = f"outlier {','.join(str(m + 1) for m in out)}"
                grade = {m: [o for o in big if o != m] for m in active}
            elif all(len(g) >= 2 for g in groups):
                pattern[i] = "groups " + " | ".join(",".join(str(m + 1) for m in g) for g in groups)
                grade = {m: [o for o in g if o != m] for g in groups for m in g}
            else:
                pattern[i] = "unclear"
                grade = {}
            for m, others in grade.items():
                if not others:
                    continue
                for n in SEGMENTS:
                    vs = [mdirs[o][n][f] if use_mirror[m, o] else dirs[o][n][f] for o in others]
                    ref = unit(np.nanmedian(np.array(vs), axis=0))
                    dev[n][i, m] = angle(dirs[m][n][f], ref)
        return dev, pattern, outside / np.maximum(seen, 1)

    # pass 1 with everyone; a member outside the majority on many holds has their own part
    # (a lead / captain role): exempt them from angle grading and regroup the rest (timing still graded)
    dev, pattern, outside = group_and_grade(list(range(M)))
    n_holds = max(1, int((beats_in & is_hold).sum()))
    share = outside  # already a share of the holds where each member was seen
    top = int(np.argmax(share))
    rest = np.delete(share, top)
    # only one clear standout: above the share limit and well above everyone else
    exempt = [top] if M >= 4 and share[top] > OWN_PART_SHARE and share[top] > 1.5 * float(np.median(rest)) else []
    if exempt:
        dev, pattern, _ = group_and_grade([m for m in range(M) if m not in exempt])

    # --- tolerance bands from data, per body part: "ok" up to how much this team's same body part
    # usually differs on holds (never below an absolute floor scaled by the part's weight), "off" beyond
    # twice that. A part is flagged relative to the team's own consistency, not against a fixed 1 deg.
    kinds = sorted({n.split(" ", 1)[1] for n in SEGMENTS})
    bands, typical_by_kind = {}, {}
    for kind in kinds:
        v = np.concatenate([dev[n][beats_in & is_hold].ravel() for n in SEGMENTS if n.endswith(kind)])
        v = v[~np.isnan(v)]
        typ = float(np.median(v)) if len(v) else float("nan")
        floor = 10.0 * TOL[GROUP[kind]]
        # a count is graded on its worst body part, so the per-part bands sit in the tail of the
        # team's distribution: ok up to the 75th percentile, off beyond the 95th
        p75, p95 = (np.percentile(v, [75, 95]) if len(v) else (np.nan, np.nan))
        ok_b = max(floor, 3 * noise, float(p75))
        bands[kind] = (ok_b, max(2 * floor, float(p95), 1.5 * ok_b))
        typical_by_kind[kind] = typ
    typical = float(np.nanmean([typical_by_kind["upper arm"], typical_by_kind["forearm"]]))

    hold_list = list(np.where(beats_in & is_hold)[0])
    nxt = {a: b for a, b in zip(hold_list, hold_list[1:])}
    prv = {b: a for a, b in zip(hold_list, hold_list[1:])}

    def status(n: str, v: float, i: int, m: int) -> int:
        """0 ok, 1 slight, 2 off. 'Off' needs the same part to be off on a neighbouring hold too
        (a single-count spike is more likely estimation error than a real mistake)."""
        lo, hi = bands[n.split(" ", 1)[1]]
        if v <= lo:
            return 0
        if v <= hi:
            return 1
        neigh = [dev[n][j, m] for j in (prv.get(i), nxt.get(i)) if j is not None]
        return 2 if any(x > hi for x in neigh if not np.isnan(x)) else 1


    report = {"window": wid, "model": model, "members": M, "fps": fps, "beat_s": round(beat_s, 4),
              "bpm": round(60 / beat_s, 1), "hold_counts": int((beats_in & is_hold).sum()), "counts": int(beats_in.sum()), "noise_deg": round(noise, 2), "typical_arm_dev_deg": round(typical, 1),
              "bands_deg": {g: [round(a, 1), round(b, 1)] for g, (a, b) in bands.items()},
              "typical_deg": {k: round(v, 1) for k, v in typical_by_kind.items()},
              "members_summary": [], "per_count": [], "relations": relations,
              "member_track_cols": [[int(c) for c in cols] for cols in member_cols],
              "own_part_members": [m + 1 for m in exempt],
              "occluded_share": [round(float(x), 3) for x in occluded.mean(axis=0)],
              "outside_share": [round(float(x), 3) for x in outside]}
    for m in range(M):
        segs = {}
        for n in SEGMENTS:
            v = dev[n][beats_in, m]
            v = v[~np.isnan(v)]
            lo, hi = bands[n.split(" ", 1)[1]]
            segs[n] = {"median_deg": round(float(np.median(v)), 1) if len(v) else None,
                       "off_counts": int((v > hi).sum()), "slight_counts": int(((v > lo) & (v <= hi)).sum()),
                       "graded_counts": int(len(v))}
        o = offsets[:, m] - group_off
        o_beat = offsets[:, m]
        report["members_summary"].append({
            "member": m + 1,
            "hits": int((~np.isnan(o_beat)).sum()),
            "vs_beat_ms": {"median": round(float(np.nanmedian(o_beat)) * 1000, 0) if np.isfinite(o_beat).any() else None,
                           "spread": round(float(np.nanstd(o_beat)) * 1000, 0) if np.isfinite(o_beat).any() else None},
            "vs_group_ms": {"median": round(float(np.nanmedian(o)) * 1000, 0) if np.isfinite(o).any() else None,
                            "spread": round(float(np.nanstd(o)) * 1000, 0) if np.isfinite(o).any() else None},
            "segments": segs,
        })
    for i in np.where(beats_in)[0]:
        row = {"t": round(float(beats[i]), 3), "bar": counts[i]["bar"], "count": counts[i]["count"], "hold": bool(is_hold[i]), "pattern": pattern.get(i),
               "hit_ms": [None if np.isnan(x) else round(float(x) * 1000) for x in offsets[i]],
               "status": [], "worst": []}
        for m in range(M):
            graded = [(status(n, dev[n][i, m], i, m), dev[n][i, m], n) for n in SEGMENTS
                      if GROUP[n.split(" ", 1)[1]] != "legs" and not np.isnan(dev[n][i, m])]
            if not graded:
                row["status"].append(None)
                row["worst"].append(None)
                continue
            # A count is graded as a whole, not by its single worst part (with six arm parts each
            # judged at the team's 75th percentile, almost every count would trip one):
            #   off    - some part is past the off line here and on a neighbouring hold
            #   slight - some part is past the off line once, or the arm as a whole (mean of the
            #            upper-arm / forearm deviations relative to their ok bands) is past ok
            #   ok     - otherwise
            s_max, v, n = max(graded)
            arm_rel = [dev[k][i, m] / bands[k.split(" ", 1)[1]][0] for k in SEGMENTS
                       if k.split(" ", 1)[1] in ("upper arm", "forearm") and not np.isnan(dev[k][i, m])]
            s = 2 if s_max == 2 else 1 if (s_max == 1 and v > bands[n.split(" ", 1)[1]][1]) or \
                (arm_rel and float(np.mean(arm_rel)) > 1.0) else 0
            if s == 1 and not (v > bands[n.split(" ", 1)[1]][1]):
                n, v = max(((k, dev[k][i, m]) for k in SEGMENTS if k.split(" ", 1)[1] in ("upper arm", "forearm")
                            and not np.isnan(dev[k][i, m])), key=lambda kv: kv[1] / bands[kv[0].split(" ", 1)[1]][0])
            row["status"].append(s)
            row["worst"].append(f"{n} {v:.0f}deg" if s else None)
        report["per_count"].append(row)
    (d / f"eval_{model}.json").write_text(json.dumps(report, ensure_ascii=False, indent=1))

    # --- console summary
    print(f"{wid} {model}: {M} members, {60 / beat_s:.1f} BPM, noise {noise:.1f} deg, "
          f"typical arm deviation {typical:.1f} deg; bands " + ", ".join(f"{k} {a:.0f}/{b:.0f}" for k, (a, b) in bands.items()))
    st = [s for r in report["per_count"] if r["hold"] for s in r["status"] if s is not None]
    print(f"hold counts {report['hold_counts']}/{report['counts']}; member-counts ok {st.count(0)}, "
          f"slight {st.count(1)}, off {st.count(2)}")
    rel_counts: dict[str, int] = {}
    for r in relations:
        rel_counts[r["relation"]] = rel_counts.get(r["relation"], 0) + 1
    print("relations (pair x bar):", rel_counts)
    for s in report["members_summary"]:
        worst = sorted(s["segments"].items(), key=lambda kv: -kv[1]["off_counts"])[:2]
        print(f"  member {s['member']}: hits {s['hits']}, vs beat {s['vs_beat_ms']}, vs group {s['vs_group_ms']}, "
              f"most off: " + ", ".join(f"{k} {v['off_counts']}/{v['graded_counts']}" for k, v in worst))


if __name__ == "__main__":
    main()
