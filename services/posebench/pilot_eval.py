"""Pilot evaluation on 3D pose (Stage E prototype): relation-aware sync, hit timing and hold quality.

usage: python pilot_eval.py <window id> <model> <analysis.json with audio beats> [members]

Everything is measured in a body frame built from each dancer's own 3D shoulders and hips, so the
camera angle and the dancer's facing do not change the numbers. Outputs <window>/eval_<model>.json.

Tolerances are not fixed by hand: the noise floor (how much a still pose jitters) and the team's own
typical spread set the bands, and joint groups get different weights (see TOL below).
"""

from __future__ import annotations

import json
import os
import sys
from collections import defaultdict
from itertools import combinations, pairwise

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
GROUP = {"upper arm": "arms", "forearm": "arms", "hand": "hands", "thigh": "legs", "shin": "legs", "arm plane": "arms"}
# Arm plane: how far the whole arm (shoulder -> hand) is in front of (+) or behind (-) the body's frontal
# plane. Graded only on counts where the group holds that arm in the plane (side, diagonals, up, T, V):
# there a member whose arm drifts forward/back shrinks the shape seen from the audience.
PLANE = ["L arm plane", "R arm plane"]
GRADED = list(SEGMENTS) + PLANE
HABIT_MIN_BARS = 3  # ... seen in at least this many different 8-counts
HABIT_MIN_COUNTS = 6  # counts of one shape needed before a member's consistent offset counts as a habit
HABIT_REPORT_DEG = 10.0  # habits at least this large are reported
HABIT_MAX_DEG = 30.0  # a consistent offset beyond this is a repeated mistake: reported, not removed
ARM_SLIGHT = 1.25  # one arm (mean of upper arm + forearm, relative to their ok bands) past this -> slight
PLANE_GROUP_MAX_DEG = 20.0  # the group's own arm depth must be within this for the count to be a plane shape
FLOOR_DEG = {"arm plane": 15.0}  # depth is noisier from one camera than the in-plane direction
# Tolerance multipliers relative to the arm band: arms define the cheer shape; hands are small and
# noisier; legs move less and matter less on most counts.
TOL = {"arms": 1.0, "hands": 1.6, "legs": 1.4}
FULL_REACH = 0.9  # shoulder-wrist in the image / the member's full reach: the arm lies in the image plane
ELBOW_2D_STRAIGHT = 160.0  # independent 2D elbow angle at or above this: the image does not show a bent elbow
OWN_BAR_SHARE = 0.75  # outside the majority on this share of an 8-count's holds -> a possible separate part there
OWN_PART_SHARE = 0.3  # outside the majority on more than this share of holds -> own part (lead), not graded on angles
LINK_DEG = 30.0  # mean arm-segment angle under which two members count as doing the same pose
DIFFERENT_DEG = 45.0  # a pair this far apart under every relation is doing different choreography (e.g. a lead part)
MAX_NEIGH_HOLD_BEATS = 2  # maximum beat distance between two holds to promote an isolated error to "off"
TIME_SHIFT_DIAG_S = 0.25  # local window (+-s) to separate late/early arrival from a static posture error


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

STITCH = os.environ.get("KC_STITCH", "flow")  # "greedy" = the earlier stitching, kept for comparison
REID_W = 20  # frames of link cost per unit of appearance distance above REID_MID (negative below: a bonus)
REID_MID = 0.38  # clip-101: same person 8-sample means median 0.33, different people 0.45 (weak, so soft)
LINK_SPEED = 0.5  # box heights per second a dancer can plausibly travel while unseen (walk / formation change)
HANDOVER_OVERLAP = 2  # max frames two linked track ids may both have a box in (tracker ID hand-over)
# Edited solo tutorial videos (n_members == 1) use short crossfade dissolves (~0.1-0.35 s, 4-10 frames at 30 fps)
# between cuts where the outgoing and incoming boxes of the same solo dancer coexist; keep HANDOVER_OVERLAP = 2
# for multi-dancer videos so two dancers' overlapping tracklets still cannot pile onto one member.
SOLO_CROSSFADE_S = 0.35
# A new track id may start up to this long before the old one's last box, as long as they share at most
# HANDOVER_OVERLAP frames: the old id often flickers on for a few frames after the tracker has already switched
# (clip-37: 0.2-0.7 s, no shared frame). Longer than this, the two ids are two people standing together.
HANDOVER_SPAN_S = 1.0
LINK_DIST_W = 80.0  # concave spatial link cost: 80 * sqrt(dist) avoids cross-stage teleports while keeping close links
LINK_SIZE_W = 40.0  # height-ratio link cost: separates front-row vs back-row dancers in multi-row shows


class _BoxesWithCuts(dict):
    """Dict of `{tid: {fi: box}}` carrying optional intra-tracklet swap cuts so external callers
    (e.g. `members_from_tracks(kp, S["boxes"], S["tids"], ...)`) reuse the exact same cuts."""

    def __init__(self, data: dict, cuts: dict[int, list[int]] | None = None, cut_events: list[dict] | None = None):
        super().__init__(data)
        self.cuts = cuts or {}
        self.cut_events = cut_events or []


def greedy_stitch(spans: list[dict], n_members: int, fps: float) -> list[dict]:
    """Earlier stitching: join the closest end->start pair first, then keep the n longest chains."""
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
            if gap > 20 * fps:  # > 20 s apart: do not guess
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
        if "pieces" in first and "pieces" in second:
            first["pieces"] += second["pieces"]
        first["frames"] |= second["frames"]
        first["last"], first["end_box"] = second["last"], second["end_box"]
        spans.remove(second)
    return sorted(spans, key=lambda s: -len(s["frames"]))[:n_members]


def load_appearance(d) -> dict[int, tuple]:
    """Track column -> (mean descriptor of its first 8 samples, of its last 8), from reid.py."""
    f = d / "appearance.npz"
    if not f.exists():
        return {}
    z = np.load(f)
    by: dict[int, list] = {}
    for (fi, c), x in zip(z["rows"], z["feats"]):
        by.setdefault(int(c), []).append(x)
    import warnings
    out = {}
    with warnings.catch_warnings():
        warnings.simplefilter("ignore", RuntimeWarning)
        for c, xs in by.items():
            xs = np.array(xs)
            out[c] = (np.nanmean(xs[:8], axis=0), np.nanmean(xs[-8:], axis=0))
    return out


def link_tracklets(spans: list[dict], n_members: int, fps: float, app: dict | None = None) -> list[dict]:
    """Choose n member paths through the track fragments together, not one join at a time.

    Offline multi-object tracking as min-cost flow (one unit of flow per member): every fragment can be
    used by one member and is worth its length in frames; a member may go from fragment i to a later
    fragment j when j starts where i ended, allowing for the time in between (LINK_SPEED box heights per
    second, at most 20 s); the link costs up to 15 frames for the distance and 1 frame per second of gap.
    The greedy version joined the closest pair first and then kept the n longest chains, so an early
    wrong join could leave long fragments (up to 48 s on the 10-member clip) with no member at all.
    With `app` (costume/hair colour, reid.py) a link also costs REID_W per unit of colour distance above
    REID_MID (and gains below it): position alone swaps two dancers who cross."""
    import networkx as nx

    from reid import distance as app_distance

    spans = sorted(spans, key=lambda s: s["first"])
    span_tol = round(HANDOVER_SPAN_S * fps)
    ov_tol = max(HANDOVER_OVERLAP, round(SOLO_CROSSFADE_S * fps)) if n_members == 1 else HANDOVER_OVERLAP
    G = nx.DiGraph()
    G.add_node("S", demand=-n_members)
    G.add_node("T", demand=n_members)
    G.add_edge("S", "T", weight=0, capacity=n_members)  # fewer members than slots is allowed
    for i, a in enumerate(spans):
        G.add_edge(("in", i), ("out", i), weight=-len(a["frames"]), capacity=1)
        G.add_edge("S", ("in", i), weight=0, capacity=1)
        G.add_edge(("out", i), "T", weight=0, capacity=1)
        e = np.array(a["end_box"][:4], float)
        he = max(e[3] - e[1], 1.0)
        for j in range(i + 1, len(spans)):
            b = spans[j]
            if b["first"] < a["last"] - span_tol or b["last"] <= a["last"] + ov_tol:
                continue  # forbid long overlaps and nested tracklets (allow a short hand-over)
            if len(a["frames"] & b["frames"]) > ov_tol:
                continue
            # Never immediately re-join two pieces that were just separated at a detected intra-tracklet swap.
            if (a.get("orig_col") is not None and a["orig_col"] == b.get("orig_col")
                    and b.get("piece_idx") == a.get("piece_idx", -99) + 1):
                continue
            gap = max((b["first"] - a["last"]) / fps, 0.0)
            if gap > 20:
                break  # sorted by start: later ones are further away in time
            st = np.array(b["start_box"][:4], float)
            hs = max(st[3] - st[1], 1.0)
            h = 0.5 * (he + hs)
            dist = np.linalg.norm((e[:2] + e[2:]) / 2 - (st[:2] + st[2:]) / 2) / h
            dh_r = abs(hs - he) / max(he, hs)
            reach = 0.8 + LINK_SPEED * gap
            if dist < reach:
                w = LINK_DIST_W * np.sqrt(dist) + LINK_SIZE_W * dh_r + gap
                if app:
                    ea, sb = app.get(a["cols"][-1]), app.get(b["cols"][0])
                    if ea is not None and sb is not None:
                        da = app_distance(ea[1], sb[0])
                        if np.isfinite(da):
                            w += REID_W * (da - REID_MID)
                G.add_edge(("out", i), ("in", j), weight=round(w), capacity=1)
    flow = nx.min_cost_flow(G)
    members = []
    for i, a in enumerate(spans):
        if flow["S"].get(("in", i), 0) != 1:
            continue
        path, k = [a], i
        while True:
            nxt = [node[1] for node, f in flow.get(("out", k), {}).items() if isinstance(node, tuple) and f == 1]
            if not nxt:
                break
            k = nxt[0]
            path.append(spans[k])
        if sum(len(x["frames"]) for x in path) == 0:
            continue
        m = {"cols": [c for x in path for c in x["cols"]],
             "pieces": [p for x in path for p in x.get("pieces", [(x["cols"][0], x["frames"])])],
             "frames": set().union(*[x["frames"] for x in path]),
             "first": path[0]["first"], "last": path[-1]["last"],
             "start_box": path[0]["start_box"], "end_box": path[-1]["end_box"]}
        members.append(m)
    return sorted(members, key=lambda m: -len(m["frames"]))[:n_members]


def duplicate_frames(
    member_cols: list[list[int]],
    tids: list[int],
    boxes: dict[int, dict[int, list]],
    member_pieces: list[list[tuple[int, set[int]]]] | None = None,
) -> list[int]:
    """Per member, count frames where more than one assigned tracklet piece has a box."""
    out = []
    if member_pieces is not None:
        for pieces in member_pieces:
            seen: set[int] = set()
            dups: set[int] = set()
            for _, fr in pieces:
                for fi in fr:
                    if fi in seen:
                        dups.add(fi)
                    else:
                        seen.add(fi)
            out.append(len(dups))
        return out
    for cols in member_cols:
        seen = set()
        dups = set()
        for c in cols:
            for fi in boxes[tids[c]]:
                if fi in seen:
                    dups.add(fi)
                else:
                    seen.add(fi)
        out.append(len(dups))
    return out


def _stitch_tracks(
    kp3: np.ndarray,
    boxes: dict[int, dict[int, list]],
    tids,
    n_members: int | None,
    fps: float = 15.0,
    app: dict | None = None,
    cuts: dict[int, list[int]] | None = None,
) -> tuple[np.ndarray, int, list[list[int]], list[list[tuple[int, set[int]]]]]:
    """Split tracklets at swap cuts (when provided/attached), stitch into members, and sort L->R."""
    from track_split import split_spans, stitch_member_array

    F = kp3.shape[0]
    if cuts is None and os.environ.get("KC_SPLIT_SWAPS", "1") != "0":
        cuts = getattr(boxes, "cuts", None)
    spans = split_spans(boxes, tids, cuts)
    spans.sort(key=lambda s: -len(s["frames"]))
    if n_members is None:
        counts = np.bincount([f for s in spans for f in s["frames"]], minlength=F)
        n_members = int(np.median(counts[counts > 0]))
    # off by default: on clip-101 an AI review counted 17 vs 18 identity switches without / with it, at the
    # same moments: the swaps happen inside the tracker's own fragments at crossings, before stitching
    use_app = app if os.environ.get("KC_REID", "0") == "1" else None
    spans = link_tracklets(spans, n_members, fps, use_app) if STITCH == "flow" else greedy_stitch(spans, n_members, fps)
    raw_pieces = [s["pieces"] for s in spans]
    out = stitch_member_array(kp3, raw_pieces)
    xs = [
        np.nanmedian([(boxes[tids[c]][f][0] + boxes[tids[c]][f][2]) / 2 for c, fr in pieces for f in fr])
        for pieces in raw_pieces
    ]
    order = np.argsort(xs)  # number members left to right as seen by the camera
    return out[:, order], len(spans), [spans[i]["cols"] for i in order], [raw_pieces[i] for i in order]


def members_from_tracks(kp3: np.ndarray, boxes: dict[int, dict[int, list]], tids, n_members: int | None, fps: float = 15.0,
                        app: dict | None = None):
    """Stitch track fragments into members (no time overlap, close in space), keep the n longest."""
    out, M, cols, _ = _stitch_tracks(kp3, boxes, tids, n_members, fps=fps, app=app)
    return out, M, cols


# ---------------------------------------------------------------- timing

BONES = {"L upper arm": (5, 7), "R upper arm": (6, 8), "L forearm": (7, 9), "R forearm": (8, 10),
         "L thigh": (11, 13), "R thigh": (12, 14), "L shin": (13, 15), "R shin": (14, 16)}
BONE_TOL = 0.25  # a bone more than 25% longer / shorter than the person's own median length: bad estimate
KNEE_FORWARD_DEG = 25.0  # the shin bent this far to the FRONT of the thigh line: knees do not bend that way


def plausibility(k3m: np.ndarray) -> dict:
    """Per frame: is this 3D estimate of one person anatomically possible? Two checks a body cannot fail:
    bone lengths stay the person's own (a limb does not stretch or shrink), and a knee bends only
    backwards. Frames that fail are estimation errors: they are not graded rather than called mistakes."""
    T_ = len(k3m)
    bad = np.zeros(T_, bool)
    why = np.full(T_, "", dtype=object)
    for name, (a, b) in BONES.items():
        L = np.linalg.norm(k3m[:, b] - k3m[:, a], axis=-1)
        med = np.nanmedian(L) if np.isfinite(L).any() else np.nan
        off = np.abs(L / med - 1) > BONE_TOL
        off &= np.isfinite(L)
        why[off & ~bad] = f"{name} length"
        bad |= off
    R = body_frame(k3m)
    for side, (h, kn, an) in {"L": (11, 13, 15), "R": (12, 14, 16)}.items():
        th = k3m[:, kn] - k3m[:, h]
        sh = k3m[:, an] - k3m[:, kn]
        thu = th / (np.linalg.norm(th, axis=-1, keepdims=True) + 1e-9)
        # the knee's own front: perpendicular to the thigh in the body's side-view plane (forward when
        # standing, up when the thigh is lifted forward)
        n = np.cross(thu, R[:, 0])
        n /= np.linalg.norm(n, axis=-1, keepdims=True) + 1e-9
        shu = sh / (np.linalg.norm(sh, axis=-1, keepdims=True) + 1e-9)
        front = np.degrees(np.arcsin(np.clip(np.sum(shu * n, -1), -1, 1)))
        off = (front > KNEE_FORWARD_DEG) & np.isfinite(front)
        why[off & ~bad] = f"{side} knee bends forward"
        bad |= off
    return {"ok": ~bad, "why": why}


FILL_MAX = 4  # frames (0.27 s at 15 fps): a shorter run of implausible frames between good ones is a glitch


def fill_short_glitches(k3m: np.ndarray, ok: np.ndarray, max_run: int = FILL_MAX) -> tuple[np.ndarray, np.ndarray]:
    """Bridge short runs of anatomically impossible frames with the good frames around them.

    Measured on clip-54 (stage costumes with wide sleeves): 81% of implausible frames are in runs of at most
    4 frames, and where a 3D arm bone is >25% short its image direction also disagrees with the
    independent 2D model (median 34 deg vs 7 deg when the length is normal), so these frames are wrong,
    not just short. Linear interpolation of each joint between the last good frame before and the first
    good frame after. Returns (filled copy, mask of filled frames). Filled frames are NOT graded; they
    only let the move dictionary and generation use a performance through a glitch."""
    out = k3m.copy()
    filled = np.zeros(len(k3m), bool)
    bad = ~np.asarray(ok, bool) & np.isfinite(k3m[:, :, 0]).all(axis=1)
    good = np.asarray(ok, bool) & np.isfinite(k3m[:, :, 0]).all(axis=1)
    f = 0
    while f < len(bad):
        if not bad[f]:
            f += 1
            continue
        g = f
        while g < len(bad) and bad[g]:
            g += 1
        if g - f <= max_run and f > 0 and g < len(bad) and good[f - 1] and good[g]:
            w = (np.arange(f, g) - (f - 1)) / (g - (f - 1))
            out[f:g] = k3m[f - 1][None] * (1 - w[:, None, None]) + k3m[g][None] * w[:, None, None]
            filled[f:g] = True
        f = g
    return out, filled


ARM_TO_TORSO = 0.97  # median 3D (upper arm + forearm) / torso length on the four pilot clips


def wrist_speed(k3: np.ndarray, fps: float) -> np.ndarray:
    """Hand speed in arm-lengths per second (scaled to torso-equivalent units), both wrists,
    body frame. Normalising by each dancer's own 3D arm length (upper arm + forearm) makes hit
    detection and hold classification invariant to arm-to-torso body proportions."""
    R = body_frame(k3)
    v = 0.0
    for sh, el, wr in ((L_SHO, L_ELB, L_WRI), (R_SHO, R_ELB, R_WRI)):
        al = np.linalg.norm(k3[:, el] - k3[:, sh], axis=-1) + np.linalg.norm(k3[:, wr] - k3[:, el], axis=-1)
        arm_len = float(np.nanmedian(al)) if np.isfinite(al).any() else np.nan
        # Arm lengths are converted back to torso-equivalent units with the arm/torso ratio measured on
        # the pilot clips (0.95-0.99 per member), so the 1.5 snap threshold keeps its earlier meaning
        scale = arm_len / ARM_TO_TORSO if np.isfinite(arm_len) and arm_len > 1e-6 else np.nan
        rel = np.einsum("fij,fj->fi", R, k3[:, wr] - k3[:, sh]) / scale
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
    with open(path, encoding="utf-8") as fh:
        an = json.loads(fh.read())
    return an.get("audio", an)


BODY_LIMBS = [(5, 7), (7, 9), (6, 8), (8, 10), (11, 13), (13, 15), (12, 14), (14, 16), (5, 6), (11, 12), (5, 11), (6, 12)]
BODY_RADIUS = 0.22  # limb thickness incl. costume, in torso lengths (shoulder centre to hip centre)


def majority_side(pattern: str | None, m: int) -> bool | None:
    """Was member m (0-based) in the group's majority at a graded count? None when not graded/unclear."""
    if not pattern or pattern.startswith("unclear"):
        return None
    main, _, tag = pattern.partition(" / wrong side ")
    if tag and str(m + 1) in tag.split(","):
        return False
    if main.startswith("unison"):
        return True
    if main.startswith("outlier"):
        return str(m + 1) not in main.split(" ", 1)[1].split(",")
    if "groups" in main:
        first = main.split("groups ", 1)[1].split(" | ")[0]
        return str(m + 1) in first.split(",")
    return None


def covered_by_bodies(pts: np.ndarray, bodies: np.ndarray) -> np.ndarray:
    """pts (M, J, 2) image points, bodies (P, 17, 2) other people's 2D skeletons -> (M, J, P): point lies on
    that person's body, drawn as thick limbs, the torso quad and the head. NaN points or a skeleton
    without shoulders and hips cover nothing."""
    M, J, P = pts.shape[0], pts.shape[1], bodies.shape[0]
    out = np.zeros((M, J, P), bool)
    if P == 0:
        return out
    torso = np.linalg.norm((bodies[:, 5] + bodies[:, 6]) / 2 - (bodies[:, 11] + bodies[:, 12]) / 2, axis=-1)  # (P,)
    usable = np.isfinite(bodies[:, [5, 6, 11, 12]]).all((1, 2)) & (torso > 1)
    r = BODY_RADIUS * np.where(usable, torso, 0)
    q = pts[:, :, None, :]  # (M, J, 1, 2)
    ok = np.isfinite(pts).all(-1)[:, :, None] & usable[None, None]
    with np.errstate(invalid="ignore"):
        for a, b in BODY_LIMBS:
            A, B = bodies[:, a], bodies[:, b]  # (P, 2)
            ab = B - A
            u = np.clip(((q - A) * ab).sum(-1) / np.maximum((ab * ab).sum(-1), 1e-6), 0, 1)
            dd = np.linalg.norm(q - (A + u[..., None] * ab), axis=-1)
            out |= ok & (dd < r)
        quad = bodies[:, [5, 6, 12, 11]]  # (P, 4, 2) torso polygon (convex)
        cr = []
        for i in range(4):
            e, w = quad[:, (i + 1) % 4] - quad[:, i], q - quad[:, i]
            cr.append(e[:, 0] * w[..., 1] - e[:, 1] * w[..., 0])
        cr = np.stack(cr)
        out |= ok & ((cr > 0).all(0) | (cr < 0).all(0))
        head = np.linalg.norm(q - bodies[:, 0], axis=-1)
        out |= ok & (head < 0.45 * torso)
    return out


FUSE_MIN_SCORE = 0.4  # both ends of a limb at least this confident in the 2D model
FUSE_MIN_LEN = 0.2  # limb at least this long on screen (torso lengths): shorter, its image direction is noise
FUSE_CHAINS = ((L_SHO, L_ELB, L_WRI), (R_SHO, R_ELB, R_WRI), (L_HIP, L_KNE, L_ANK), (R_HIP, R_KNE, R_ANK))
HAND = {L_WRI: list(range(17, 21)), R_WRI: list(range(21, 25))}


def fuse_2d_inplane(k3: np.ndarray, k2: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    """Limb directions in the image plane from an independent 2D model, depth from the 3D model.

    From a front camera, where an arm points ON the image (up, down, out to the side) is exactly what a
    2D keypoint model sees, and wide sleeves or blur mislead the per-frame 3D model there more than the
    2D one (clip-54: a held T read as an arm overhead for a frame). Only the part the image cannot show,
    how far the limb leans towards / away from the camera, is kept from 3D: each limb is turned about the
    viewing axis until its projection points where the 2D limb points, keeping its 3D length and its
    depth component. Chains are rebuilt from the shoulder / hip outwards (hand points move with the wrist).
    k3 (F, M, 25, 3) camera frame (x right, y down); k2 (F, M, 25, 3) pixels + score, same members.
    Returns (fused k3, (F, M, 4, 2) bool: which limbs were turned)."""
    out = k3.copy()
    used = np.zeros(k3.shape[:2] + (4, 2), bool)
    torso2 = np.linalg.norm((k2[..., L_SHO, :2] + k2[..., R_SHO, :2]) / 2 - (k2[..., L_HIP, :2] + k2[..., R_HIP, :2]) / 2,
                            axis=-1)
    for c, (a, b, e) in enumerate(FUSE_CHAINS):
        for j, (p, q) in enumerate(((a, b), (b, e))):
            v = k3[..., q, :] - k3[..., p, :]
            L = np.linalg.norm(v, axis=-1)
            zc = np.clip(v[..., 2] / np.maximum(L, 1e-9), -1, 1)
            d2 = k2[..., q, :2] - k2[..., p, :2]
            l2 = np.linalg.norm(d2, axis=-1)
            ok = ((np.minimum(k2[..., p, 2], k2[..., q, 2]) >= FUSE_MIN_SCORE) & (l2 >= FUSE_MIN_LEN * torso2)
                  & np.isfinite(L) & np.isfinite(l2))
            u2 = d2 / np.maximum(l2, 1e-9)[..., None]
            r = np.sqrt(1 - zc ** 2)
            nv = np.stack([u2[..., 0] * r, u2[..., 1] * r, zc], -1) * L[..., None]
            new_q = out[..., p, :] + nv
            keep_q = out[..., p, :] + v  # unfused limbs still follow a moved parent
            moved = np.where(ok[..., None], new_q, keep_q) - out[..., q, :]
            out[..., q, :] += moved
            used[..., c, j] = ok
            if j == 0:  # the chain's end and hand points ride along with the middle joint
                out[..., e, :] += moved
            if q in HAND or (j == 0 and e in HAND):
                out[..., HAND[e], :] += moved[..., None, :]
    return out, used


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
    raw_boxes: dict[int, dict[int, list]] = {tid: {} for tid in tids}
    for fi, f in enumerate(tr["frames"]):
        for r in f["boxes"]:
            raw_boxes[int(r[5])][fi] = r
    rt = d / "pose_rtmw-x.npz"
    rtmw_kp = None
    if rt.exists():
        zr = np.load(rt)
        if "tids" not in zr.files or [int(x) for x in zr["tids"]] == tids:
            rtmw_kp = zr["kp"]
    if os.environ.get("KC_SPLIT_SWAPS", "1") != "0":
        from track_split import detect_tracklet_swaps
        cuts, cut_events = detect_tracklet_swaps(raw_boxes, tids, rtmw_kp, frames_dir=d / "frames")
    else:
        cuts, cut_events = {}, []
    boxes = _BoxesWithCuts(raw_boxes, cuts=cuts, cut_events=cut_events)
    app = load_appearance(d)
    k3, M, member_cols, member_pieces = _stitch_tracks(z["kp3d"], boxes, tids, n_members, fps=fps, app=app, cuts=cuts)
    # Visibility, per joint: a joint covered by the body of a dancer in front (feet lower = closer to the
    # camera) is hidden; the 3D model still returns it, but as a guess, so it is not graded. The front
    # dancer's body is their skeleton drawn thick (torso, limbs, head), not their box: a box also covers
    # the gaps beside their arms and legs, where the dancer behind is in plain view. Only hidden joints
    # are dropped (an arm on the free side is still graded); a hidden torso drops the whole member.
    from track_split import stitch_member_array
    kp2_all = z["kp"]  # loaded once (indexing the npz itself decompresses the array again every time)
    k2m = stitch_member_array(kp2_all, member_pieces)
    col_of = {tid: i for i, tid in enumerate(tids)}
    hidden = np.zeros(k3.shape[:3], bool)
    for fi in range(k3.shape[0]):
        present = [tid for tid in tids if fi in boxes[tid]]
        own = []  # the track each member is at this frame
        for pieces in member_pieces:
            mine = [tids[c] for c, fr in pieces if fi in fr]
            own.append(mine[0] if mine else None)
        if len(present) < 2:
            continue
        cov = covered_by_bodies(k2m[fi, :, :17, :2], kp2_all[fi, [col_of[t_] for t_ in present], :17, :2])
        feet = np.array([boxes[t_][fi][3] for t_ in present])
        for m, tid in enumerate(own):
            if tid is None:
                continue
            front = (feet >= boxes[tid][fi][3]) & (np.array(present) != tid)
            hidden[fi, m, :17] = cov[m][:, front].any(-1)
    # Phantom elbow bend: where an independent 2D model (pose_crosscheck.py) sees the arm straight at the
    # member's full reach, the arm cannot be bent, so a 3D bend there is an estimation error: the elbow is
    # put back on the shoulder-wrist line (keeping where the hand is). Elsewhere the 3D arm is kept.
    straightened = np.zeros((k3.shape[0], k3.shape[1]), float)
    xc = d / f"xcheck_{model}.npz"
    elbow2d = reach2d = None
    st = None
    if xc.exists() and rtmw_kp is not None:
        # recomputed on this session's own member stitching, so member slots always line up (the cached
        # file follows whatever stitching was current when it was written)
        from pose_crosscheck import straight_arms_2d
        st, elbow2d, reach2d = straight_arms_2d(stitch_member_array(rtmw_kp, member_pieces))
    elif xc.exists():
        xz = np.load(xc)
        st = xz["straight"]
        if xz["elbow2d"].shape[:2] == k3.shape[:2]:
            elbow2d, reach2d = xz["elbow2d"], (xz["reach"] if "reach" in xz.files else None)
    if st is not None and st.shape[:2] == k3.shape[:2]:
        for j, (s_, e_, w_) in enumerate(((L_SHO, L_ELB, L_WRI), (R_SHO, R_ELB, R_WRI))):
            fm = st[..., j]
            up = np.linalg.norm(k3[..., e_, :] - k3[..., s_, :], axis=-1)
            lo = np.linalg.norm(k3[..., w_, :] - k3[..., e_, :], axis=-1)
            share = (up / np.maximum(up + lo, 1e-9))[..., None]
            fixed = k3[..., s_, :] + (k3[..., w_, :] - k3[..., s_, :]) * share
            k3[..., e_, :] = np.where(fm[..., None], fixed, k3[..., e_, :])
            straightened += fm / 2
    fused = None
    if os.environ.get("KC_FUSE2D", "0") == "1" and rtmw_kp is not None:
        k2r = stitch_member_array(rtmw_kp, member_pieces)
        k2r[np.isnan(k3[:, :, 0, 0])] = np.nan
        k3, fused = fuse_2d_inplane(k3, k2r)
    occluded = hidden[:, :, [L_SHO, R_SHO, L_HIP, R_HIP]].sum(-1) >= 2
    hidden[occluded] = True
    k3[hidden] = np.nan
    S = {"app": app, "d": d, "t": t, "t0": t0, "fps": fps, "k3": k3, "M": M, "member_cols": member_cols,
         "member_pieces": member_pieces, "track_cuts": cut_events, "_rtmw_kp": rtmw_kp,
         "dup_frames": duplicate_frames(member_cols, tids, boxes, member_pieces), "tids": tids,
         "boxes": boxes, "occluded": occluded, "hidden": hidden, "straightened": straightened,
         "elbow2d": elbow2d, "reach2d": reach2d, "fused2d": fused, "audio": load_audio(audio_path)}
    return derive(S)


def derive(S: dict) -> dict:
    """Everything measured from the members' 3D poses S["k3"] on the beat grid. Call again after changing
    k3 (the self-test plants known errors this way)."""
    t, t0, fps, k3, M, audio = S["t"], S["t0"], S["fps"], S["k3"], S["M"], S["audio"]
    beats = np.array(audio["beats"], float)
    counts = audio["counts"]
    beat_s = float(np.median(np.diff(beats)))
    beats_in = (beats >= t[0] + beat_s) & (beats <= t[-1] - beat_s)

    dirs = [segment_dirs(k3[:, m]) for m in range(M)]
    mdirs = [mirrored(x) for x in dirs]
    speeds = [wrist_speed(k3[:, m], fps) for m in range(M)]
    plaus = [plausibility(k3[:, m]) for m in range(M)]
    fills = [fill_short_glitches(k3[:, m], plaus[m]["ok"]) for m in range(M)]
    k3_fill = np.stack([f_[0] for f_ in fills], axis=1) if M else k3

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
        # the group's lateness against the beat is steady over a few counts: a rolling median over
        # +-3 counts keeps one member's sudden movement from moving everyone's grading moment
        gw = np.array([np.nanmedian(offsets[max(0, b - 3):b + 4]) if np.isfinite(offsets[max(0, b - 3):b + 4]).any()
                       else np.nan for b in range(len(group_off))])
        group_off = np.where(np.isfinite(gw), gw, group_off)
    land = beats + np.clip(np.nan_to_num(group_off), -0.4 * beat_s, 0.4 * beat_s)
    beat_idx = np.clip(np.round((land - t0) * fps).astype(int), 0, len(t) - 1)
    # holds: the group's hands are (nearly) still at the landing frame -> grade angles; otherwise only timing
    with np.errstate(all="ignore"), __import__("warnings").catch_warnings():
        __import__("warnings").simplefilter("ignore", RuntimeWarning)
        gspeed = np.nanmedian(np.stack(speeds, axis=1), axis=1)
    hold_thr = float(np.nanpercentile(gspeed, 40))
    is_hold = gspeed[beat_idx] <= hold_thr
    S.update({"beats": beats, "counts": counts, "beat_s": beat_s, "beats_in": beats_in, "dirs": dirs, "mdirs": mdirs,
              "speeds": speeds, "plausible": [p_["ok"] for p_ in plaus], "plaus": plaus,
              "k3_fill": k3_fill, "filled": [f_[1] for f_ in fills], "noise": noise, "offsets": offsets, "group_off": group_off, "beat_idx": beat_idx,
              "is_hold": is_hold})
    return S


def evaluate(S: dict, wid: str = "", model: str = "", standard_profile=None) -> dict:
    """Relation-aware team sync, absolute standard-form grading, hit timing and hold quality -> report dict."""
    from standard_form import get_profile, grade_hold_standard
    std_prof = get_profile(standard_profile)
    t, fps, M, member_cols, occluded = S["t"], S["fps"], S["M"], S["member_cols"], S["occluded"]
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

    # --- timing vs the group per 8-count: lag of the member's motion-speed curve against the median
    # curve of the other members (cross-correlation, sub-frame peak). Uses the whole movement, not one
    # stop point per count, so it resolves steady lateness well below the frame interval.
    speeds = S["speeds"]
    max_lag = round(0.5 * beat_s * fps)
    lag_ms = np.full((len(bars), M), np.nan)
    for bi, (bar, idxs) in enumerate(sorted(bars.items())):
        f0, f1 = int(beat_idx[idxs[0]]) - max_lag, int(beat_idx[idxs[-1]]) + max_lag
        if f0 < max_lag or f1 + max_lag >= len(t):
            continue
        for m in range(M):
            others = [speeds[o][f0 - max_lag:f1 + max_lag + 1] for o in range(M) if o != m]
            if not others:
                continue
            with np.errstate(all="ignore"), __import__("warnings").catch_warnings():
                __import__("warnings").simplefilter("ignore", RuntimeWarning)
                ref = np.nanmedian(np.stack(others), axis=0)
            mine = speeds[m][f0:f1 + 1]
            if np.isnan(mine).mean() > 0.2 or np.isnan(ref).mean() > 0.2:
                continue
            mine = np.nan_to_num(mine - np.nanmean(mine))
            ref = np.nan_to_num(ref - np.nanmean(ref))
            # positive lag: the member's curve matches the others' curve shifted later (member is late)
            cc = np.array([np.dot(mine, ref[max_lag - L:max_lag - L + len(mine)]) for L in range(-max_lag, max_lag + 1)])
            k = int(np.argmax(cc))
            frac = 0.0
            if 0 < k < len(cc) - 1:
                den = cc[k - 1] - 2 * cc[k] + cc[k + 1]
                frac = 0.5 * (cc[k - 1] - cc[k + 1]) / den if den < 0 else 0.0
            lag_ms[bi, m] = (k - max_lag + float(np.clip(frac, -0.5, 0.5))) / fps * 1000
    for bar, idxs in sorted(bars.items()):
        if len(idxs) < 6:
            continue
        fi = beat_idx[idxs]
        for a, b in combinations(range(M), 2):
            cand = {"same": pose_dist(dirs[a], dirs[b], fi, fi),
                    "mirror": pose_dist(dirs[a], mdirs[b], fi, fi)}
            for lag in (1, 2):
                lag_f = round(lag * beat_s * fps)
                ok = fi + lag_f < len(t)
                if ok.sum() >= 5:
                    cand[f"b +{lag} count"] = pose_dist(dirs[a], dirs[b], fi[ok], fi[ok] + lag_f)
                    cand[f"a +{lag} count"] = pose_dist(dirs[b], dirs[a], fi[ok], fi[ok] + lag_f)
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

    wrong_side = np.zeros((len(beats), M), bool)

    mine_v = {n: np.full((len(beats), M, 3), np.nan) for n in SEGMENTS}
    ref_v = {n: np.full((len(beats), M, 3), np.nan) for n in SEGMENTS}

    def deviations(mine, ref, habit):
        """Angle of each member's segment from its group reference, after removing the member's habit
        (its consistent offset for that segment in that kind of shape) when one is given; plus the arm
        plane (forward / back) deviation on counts where the group holds that arm in the body plane."""
        out = {n: np.full((len(beats), M), np.nan) for n in GRADED}
        for n in SEGMENTS:
            v = mine[n]
            if habit is not None:
                v = unit(v - habit[n])
            out[n] = angle(v, ref[n])
            mine_c[n] = v
        for side in "LR":
            a_m = mine_c[f"{side} upper arm"] + mine_c[f"{side} forearm"]
            a_r = ref[f"{side} upper arm"] + ref[f"{side} forearm"]
            d_m = np.degrees(np.arcsin(np.clip(a_m[..., 2] / (np.linalg.norm(a_m, axis=-1) + 1e-9), -1, 1)))
            d_r = np.degrees(np.arcsin(np.clip(a_r[..., 2] / (np.linalg.norm(a_r, axis=-1) + 1e-9), -1, 1)))
            out[f"{side} arm plane"] = np.where(np.abs(d_r) <= PLANE_GROUP_MAX_DEG, np.abs(d_m - d_r), np.nan)
        return out

    mine_c: dict = {}

    def group_and_grade(members: list[int], only: set[int] | None = None):
        """Group the members at every graded count (or only at the counts in `only`, leaving the others as
        they are) and fill the references; returns deviations over all counts."""
        todo = [i for i in np.where(beats_in & is_hold)[0] if only is None or i in only]
        for n in SEGMENTS:
            mine_v[n][todo] = np.nan
            ref_v[n][todo] = np.nan
        pattern: dict[int, str] = {}
        outside = np.zeros(M)
        seen = np.zeros(M)
        wrong_side[todo] = False
        for i in todo:
            f = beat_idx[i]
            # only members actually seen (not missing / occluded) at this count take part
            active = [m for m in members if not np.isnan(dirs[m]["L upper arm"][f]).any()
                      and not np.isnan(dirs[m]["R upper arm"][f]).any() and S["plausible"][m][f]]
            A = len(active)
            if A < 2:
                continue
            seen[active] += 1
            # members are linked only when they do the SAME pose (not the mirror image): a member doing the
            # move on the wrong side must not pass as "same". Mirror images are handled after grouping.
            Ds = np.full((M, M), np.inf)
            Dm = np.full((M, M), np.inf)
            for a, b in combinations(active, 2):
                Ds[a, b] = Ds[b, a] = np.nanmean([angle(dirs[a][n][f], dirs[b][n][f]) for n in arm_names])
                Dm[a, b] = Dm[b, a] = np.nanmean([angle(dirs[a][n][f], mdirs[b][n][f]) for n in arm_names])
            comp = {m: m for m in active}  # single-link components at LINK_DEG
            for a, b in combinations(active, 2):
                if Ds[a, b] < LINK_DEG:
                    ca, cb = comp[a], comp[b]
                    comp = {m: (ca if c == cb else c) for m, c in comp.items()}
            groups = sorted(([m for m in active if comp[m] == c] for c in set(comp.values())), key=len, reverse=True)
            big = groups[0]

            def gd(G, H, Dx):
                return float(np.mean([Dx[a, b] for a in G for b in H]))
            # a lone member whose pose is the mirror image of the majority's: the move on the wrong side
            mirror_single = [g[0] for g in groups[1:] if len(g) == 1 and len(big) >= 2 and A >= 3
                             and gd(g, big, Dm) < LINK_DEG]
            for m in mirror_single:
                wrong_side[i, m] = True
            groups = [g for g in groups if not (len(g) == 1 and g[0] in mirror_single)]
            valid_multi_group = len(groups) >= 2 and all(len(g) >= 2 for g in groups)
            for m in active:
                # Valid split/mirror/level groups (all groups >= 2) are intended choreography, not "outside"
                if m not in big and not valid_multi_group:
                    outside[m] += 1
            use_mirror = {m: m in mirror_single for m in active}
            tag = (" / wrong side " + ",".join(str(m + 1) for m in mirror_single)) if mirror_single else ""
            if len(groups) == 1:
                pattern[i] = "unison" + tag
                grade = {m: [o for o in big if o != m] for m in active}
            elif len(big) + len(mirror_single) >= A - 1 and A >= 3:
                out = [m for m in active if m not in big and m not in mirror_single]
                pattern[i] = f"outlier {','.join(str(m + 1) for m in out)}" + tag
                grade = {m: [o for o in big if o != m] for m in active}
            elif all(len(g) >= 2 for g in groups):
                mir = len(groups) == 2 and gd(groups[0], groups[1], Dm) < LINK_DEG
                pattern[i] = ("mirror groups " if mir else "groups ") + " | ".join(",".join(str(m + 1) for m in g) for g in groups) + tag
                grade = {m: [o for o in g if o != m] for g in groups for m in g}
                grade.update({m: list(big) for m in mirror_single})
            else:
                pattern[i] = "unclear"
                grade = {}
            for m, others in grade.items():
                if not others:
                    continue
                # robust reference, per body segment: one wrong member must not drag the reference the
                # others are graded against. 3+ others: leave out the one furthest from the consensus of
                # everyone. 2 others: the median of the three (the member included), so whoever differs
                # from the other two stands out and the two who agree stay close to it.
                mine_dir = {n: (mdirs[m][n][f] if use_mirror.get(m) else dirs[m][n][f]) for n in SEGMENTS}
                for n in SEGMENTS:
                    vs = [dirs[o][n][f] for o in others]
                    if len(others) >= 3:
                        cons = unit(np.nanmedian(np.array(vs + [mine_dir[n]]), axis=0))
                        far = int(np.argmax([np.nan_to_num(angle(v, cons)) for v in vs]))
                        vs = vs[:far] + vs[far + 1:]
                    elif len(others) == 2:
                        vs = vs + [mine_dir[n]]
                    ref_v[n][i, m] = unit(np.nanmedian(np.array(vs), axis=0))
                    mine_v[n][i, m] = mdirs[m][n][f] if use_mirror.get(m) else dirs[m][n][f]
        dev = deviations(mine_v, ref_v, None)
        return dev, pattern, outside / np.maximum(seen, 1)

    # pass 1 with everyone. Own parts are decided per 8-count, not for the whole video:
    #  - a lead: one member outside the majority on many holds of the video (OWN_PART_SHARE). They are
    #    exempt from angle grading only in the 8-counts where they dance something else; where they dance
    #    the group's move they are graded like everyone (a whole-video exemption hid those);
    #  - anyone else who dances something else for a whole 8-count may have a separate part or may have
    #    done the wrong move: the data cannot tell, so it is reported as a candidate (still graded) and a
    #    reviewer decides. Their decision (roles.json in the window folder, written by the review page)
    #    exempts those 8-counts from the next run.
    dev, pattern, outside = group_and_grade(list(range(M)))
    share = outside  # already a share of the holds where each member was seen
    top = int(np.argmax(share))
    rest = np.delete(share, top)
    lead = top if M >= 4 and share[top] > OWN_PART_SHARE and share[top] > 1.5 * float(np.median(rest)) else None
    hold_idx = [int(i) for i in np.where(beats_in & is_hold)[0]]
    bar_of = {i: counts[i]["bar"] for i in hold_idx}
    out_bar: dict = defaultdict(lambda: np.zeros((M, 2)))  # bar -> per member [seen, outside the majority]
    for i in hold_idx:
        for m in range(M):
            side = majority_side(pattern.get(i), m)
            if side is not None:
                out_bar[bar_of[i]][m] += (1, side is False)
    roles_p = S["d"] / "roles.json"
    roles = json.loads(roles_p.read_text(encoding="utf-8")) if roles_p.exists() else {}
    marked = {(int(m) - 1, int(b)) for m, bs in roles.get("own_part", {}).items() for b in bs}
    not_own = {(int(m) - 1, int(b)) for m, bs in roles.get("not_own_part", {}).items() for b in bs}
    exempt_bars: dict = defaultdict(set)
    candidates = []
    for b, c in sorted(out_bar.items()):
        # a separate part is one or a few dancers; when many are out the group itself split or is unclear
        n_whole = sum(c[m][0] >= 2 and c[m][1] / c[m][0] >= OWN_BAR_SHARE for m in range(M))
        for m in range(M):
            n_seen, n_out = c[m]
            whole = n_seen >= 2 and n_out / n_seen >= OWN_BAR_SHARE and n_whole <= max(1, M // 4)
            if (m, b) in marked or (m == lead and n_out >= 1 and (m, b) not in not_own):
                exempt_bars[b].add(m)
            elif whole and (m, b) not in not_own:
                candidates.append({"member": m + 1, "bar": int(b), "outside_share": round(float(n_out / n_seen), 2)})
    for E in {frozenset(v) for v in exempt_bars.values()}:
        idx = {i for i in hold_idx if exempt_bars.get(bar_of[i], set()) == E}
        dev, pat, _ = group_and_grade([m for m in range(M) if m not in E], only=idx)
        pattern.update(pat)
    own_bars = {str(m + 1): sorted(int(b) for b, E in exempt_bars.items() if m in E) for m in range(M)}
    own_bars = {k: v for k, v in own_bars.items() if v}
    exempt = [lead] if lead is not None and own_bars.get(str(lead + 1)) else []

    # --- habits: a member's consistent offset for a segment in a kind of shape (same elevation band and
    # heading of the group reference) is reported once as a habit and removed before grading single
    # counts, so a count is flagged for what differs from the member's own usual way of doing the shape
    # (one-off mistakes), and 3D estimation bias specific to one person does not flag every count.
    def shape_bin(r: np.ndarray, side: str) -> np.ndarray:
        el = np.degrees(np.arcsin(np.clip(r[..., 1], -1, 1)))
        eb = np.digitize(el, [-55, -20, 20, 55])
        out_ = -r[..., 0] if side == "R" else r[..., 0]
        hb = np.where(np.abs(out_) >= np.abs(r[..., 2]), np.where(out_ >= 0, 0, 1), np.where(r[..., 2] >= 0, 2, 3))
        return eb * 4 + hb
    habit = {n: np.zeros((len(beats), M, 3)) for n in SEGMENTS}
    habits_report = []
    for n in SEGMENTS:
        side = n[0]
        bins = shape_bin(ref_v[n], side)
        for m in range(M):
            for b in np.unique(bins[:, m][~np.isnan(ref_v[n][:, m, 0])]):
                sel = (bins[:, m] == b) & ~np.isnan(ref_v[n][:, m, 0]) & ~np.isnan(mine_v[n][:, m, 0])
                if sel.sum() < HABIT_MIN_COUNTS:
                    continue
                # a habit shows up in several 8-counts: each bar votes once (its own median), so a few
                # counts of one long mistaken hold cannot pass as a habit
                diff = mine_v[n][:, m] - ref_v[n][:, m]
                by_bar: dict[int, list[int]] = {}
                for j in np.where(sel)[0]:
                    by_bar.setdefault(int(S["counts"][j]["bar"]), []).append(j)
                if len(by_bar) < HABIT_MIN_BARS:
                    continue
                h = np.median([np.median(diff[js], axis=0) for js in by_bar.values()], axis=0)
                r0 = unit(np.mean(ref_v[n][sel, m], axis=0))
                size = float(angle(unit(r0 + h), r0))
                # a small consistent offset is a personal habit (or a per-person 3D bias) and is taken out
                # before grading single counts; a large one is a repeated mistake and stays graded
                repeated = size > HABIT_MAX_DEG
                if not repeated:
                    habit[n][sel, m] = h
                if size >= HABIT_REPORT_DEG and GROUP[n.split(" ", 1)[1]] != "legs":
                    out_sign = -1 if side == "R" else 1
                    habits_report.append({"member": m + 1, "segment": n, "counts": int(sel.sum()), "deg": round(size, 1),
                                          "kind": "repeated" if repeated else "habit",
                                          "shape": {"elevation_band": int(b // 4), "heading": ["out", "in", "front", "back"][int(b % 4)]},
                                          "higher": round(float(h[1]), 3), "forward": round(float(h[2]), 3),
                                          "outward": round(float(h[0] * out_sign), 3)})
    dev = deviations(mine_v, ref_v, habit)

    # --- tolerance bands from data, per body part: "ok" up to how much this team's same body part
    # usually differs on holds (never below an absolute floor scaled by the part's weight), "off" beyond
    # twice that. A part is flagged relative to the team's own consistency, not against a fixed 1 deg.
    kinds = sorted({n.split(" ", 1)[1] for n in GRADED})
    bands, typical_by_kind = {}, {}
    for kind in kinds:
        v = np.concatenate([dev[n][beats_in & is_hold].ravel() for n in GRADED if n.endswith(kind)])
        v = v[~np.isnan(v)]
        typ = float(np.median(v)) if len(v) else float("nan")
        floor = FLOOR_DEG.get(kind, 10.0 * TOL[GROUP[kind]])
        # a count is graded on its worst body part, so the per-part bands sit in the tail of the
        # team's distribution: ok up to the 75th percentile, off beyond the 95th
        p75, p95 = (np.percentile(v, [75, 95]) if len(v) else (np.nan, np.nan))
        ok_b = max(floor, 3 * noise, float(p75))
        bands[kind] = (ok_b, max(2 * floor, float(p95), 1.5 * ok_b))
        typical_by_kind[kind] = typ
    typical = float(np.nanmean([typical_by_kind["upper arm"], typical_by_kind["forearm"]]))

    hold_list = list(np.where(beats_in & is_hold)[0])
    nxt = {a: b for a, b in pairwise(hold_list) if (b - a) <= MAX_NEIGH_HOLD_BEATS}
    prv = {b: a for a, b in pairwise(hold_list) if (b - a) <= MAX_NEIGH_HOLD_BEATS}

    def status(n: str, v: float, i: int, m: int) -> int:
        """0 ok, 1 slight, 2 off. 'Off' needs the same part to be off on a nearby neighbouring hold
        (within MAX_NEIGH_HOLD_BEATS counts) so a single-count spike or far-apart errors do not combine."""
        lo, hi = bands[n.split(" ", 1)[1]]
        if v <= lo:
            return 0
        if v <= hi:
            return 1
        neigh = [dev[n][j, m] for j in (prv.get(i), nxt.get(i)) if j is not None]
        return 2 if any(x > hi for x in neigh if not np.isnan(x)) else 1

    def diagnose_timing_vs_pose(i: int, m: int) -> str:
        """Check if shifting member m within +-TIME_SHIFT_DIAG_S drops arm deviations into the ok band.
        Separates late/early arrival ('timing_shift') from genuine static posture errors ('pose_error')."""
        f0 = int(beat_idx[i])
        # at most +-TIME_SHIFT_DIAG_S and under half a beat (beyond that the next count's pose starts);
        # a 1-frame shift is within landing-frame noise, so it does not count as a timing error
        w = round(min(TIME_SHIFT_DIAG_S, 0.45 * beat_s) * fps)
        # Only test members who have valid group arm references at count i
        ref_arms = {n: ref_v[n][i, m] for n in arm_names}
        if any(np.isnan(v).any() for v in ref_arms.values()):
            return "pose_error"
        best_df, best_rel = 0, float("inf")
        for df in range(-w, w + 1):
            if abs(df) < 2:
                continue
            fj = f0 + df
            if fj < 0 or fj >= len(t):
                continue
            if not S["plausible"][m][fj]:
                continue
            rels = []
            ok_all = True
            for side in "LR":
                side_rels = []
                for seg in (f"{side} upper arm", f"{side} forearm"):
                    v_m = dirs[m][seg][fj]
                    if np.isnan(v_m).any():
                        ok_all = False
                        break
                    v_adj = unit(v_m - habit[seg][i, m])
                    ang = float(angle(v_adj, ref_arms[seg]))
                    lo, hi = bands[seg.split(" ", 1)[1]]
                    if ang > hi:
                        ok_all = False
                    side_rels.append(ang / lo)
                if not ok_all:
                    break
                if float(np.mean(side_rels)) > ARM_SLIGHT:
                    ok_all = False
                    break
                rels.append(float(np.mean(side_rels)))
            if ok_all and rels:
                score = max(rels)
                if score < best_rel:
                    best_rel = score
                    best_df = df
        if best_df != 0:
            # Positive df means the member reaches the target pose later than the group landing frame (late)
            return f"timing_shift ({best_df / fps * 1000:+.0f}ms)"
        return "pose_error"

    hold_frames = S["beat_idx"][beats_in & is_hold]
    implausible_share = []
    for m in range(M):
        vis = ~np.isnan(S["dirs"][m]["L upper arm"][hold_frames]).any(axis=1)
        if vis.any():
            implausible_share.append(round(float(1.0 - np.mean(S["plausible"][m][hold_frames][vis])), 3))
        else:
            implausible_share.append(0.0)

    report = {"window": wid, "model": model, "members": M, "fps": fps, "beat_s": round(beat_s, 4),
              "bpm": round(60 / beat_s, 1), "hold_counts": int((beats_in & is_hold).sum()), "counts": int(beats_in.sum()), "noise_deg": round(noise, 2), "typical_arm_dev_deg": round(typical, 1),
              "bands_deg": {g: [round(a, 1), round(b, 1)] for g, (a, b) in bands.items()},
              "typical_deg": {k: round(v, 1) for k, v in typical_by_kind.items()},
              "standard_profile": std_prof.name,
              "members_summary": [], "per_count": [], "relations": relations,
              "member_track_cols": [[int(c) for c in cols] for cols in member_cols],
              "own_part_members": [m + 1 for m in exempt],
              "own_part_bars": own_bars, "own_part_candidates": candidates,
              "occluded_share": [round(float(x), 3) for x in occluded.mean(axis=0)],
              "standard_elbow_withheld": None,
              "elbow_straightened_share": [round(float(x), 3) for x in S["straightened"].mean(axis=0)]
                                           if "straightened" in S else None,
              "outside_share": [round(float(x), 3) for x in outside],
              "habits": sorted(habits_report, key=lambda h: -h["deg"]),
              "implausible_share": implausible_share,
              "implausible_reasons": {str(m + 1): {k: int(v) for k, v in zip(*np.unique(
                  S["plaus"][m]["why"][hold_frames][~S["plausible"][m][hold_frames]],
                  return_counts=True))} for m in range(M)}}
    for m in range(M):
        segs = {}
        for n in GRADED:
            v = dev[n][beats_in, m]
            v = v[~np.isnan(v)]
            lo, hi = bands[n.split(" ", 1)[1]]
            segs[n] = {"median_deg": round(float(np.median(v)), 1) if len(v) else None,
                       "off_counts": int((v > hi).sum()), "slight_counts": int(((v > lo) & (v <= hi)).sum()),
                       "graded_counts": len(v)}
        # vs group: against the median of the OTHER members (including oneself halves a lone late member)
        with np.errstate(all="ignore"), __import__("warnings").catch_warnings():
            __import__("warnings").simplefilter("ignore", RuntimeWarning)
            others_med = np.nanmedian(np.delete(offsets, m, axis=1), axis=1) if M > 1 else group_off
        o = offsets[:, m] - others_med
        o_beat = offsets[:, m]
        report["members_summary"].append({
            "member": m + 1,
            "hits": int((~np.isnan(o_beat)).sum()),
            "vs_beat_ms": {"median": round(float(np.nanmedian(o_beat)) * 1000, 0) if np.isfinite(o_beat).any() else None,
                           "spread": round(float(np.nanstd(o_beat)) * 1000, 0) if np.isfinite(o_beat).any() else None},
            "vs_group_ms": {"median": round(float(np.nanmedian(o)) * 1000, 0) if np.isfinite(o).any() else None,
                            "spread": round(float(np.nanstd(o)) * 1000, 0) if np.isfinite(o).any() else None},
            "segments": segs,
            "lag_vs_group_ms": {"median": round(float(np.nanmedian(lag_ms[:, m])), 0) if np.isfinite(lag_ms[:, m]).any() else None,
                                "spread": round(float(np.nanstd(lag_ms[:, m])), 0) if np.isfinite(lag_ms[:, m]).any() else None,
                                "per_bar": [None if np.isnan(x) else round(float(x)) for x in lag_ms[:, m]]},
        })
    elbow_withheld = depth_withheld = 0
    std_counts = [[0, 0, 0] for _ in range(M)]  # ok, slight, off per member for standard_form
    sync_counts = [[0, 0, 0] for _ in range(M)]  # ok, slight, off per member for team_sync
    for i in np.where(beats_in)[0]:
        f_land = int(beat_idx[i])
        row = {"t": round(float(beats[i]), 3), "bar": counts[i]["bar"], "count": counts[i]["count"], "hold": bool(is_hold[i]), "pattern": pattern.get(i),
               "hit_ms": [None if np.isnan(x) else round(float(x) * 1000) for x in offsets[i]],
               "status": [], "worst": [], "parts": [], "timing_vs_pose": [],
               "standard_status": [], "standard_shape": [], "standard_worst": []}
        for m in range(M):
            # --- 1. Absolute standard-form grading (independent of team consensus & own_part)
            if bool(is_hold[i]) and S["plausible"][m][f_land]:
                gref = {n: ref_v[n][i, m] for n in arm_names} if not np.isnan(ref_v["L upper arm"][i, m]).any() else None
                std_res = grade_hold_standard(dirs[m], f_land, profile=std_prof, group_ref_f=gref)
                # "elbow bent" only when the independent 2D model also sees the bend: an arm that looks
                # straight in the image (but short, so possibly pointing at the camera) is left undecided
                w_ = std_res.get("worst") or ""
                if "elbow bent" in w_ and S.get("elbow2d") is not None and f_land < len(S["elbow2d"]):
                    a2 = S["elbow2d"][f_land, m, 0 if w_.startswith("L") else 1]
                    if np.isfinite(a2) and a2 >= ELBOW_2D_STRAIGHT:
                        std_res = {**std_res, "status": None, "worst": f"{w_[0]} elbow undecided (straight in 2D, {a2:.0f}deg)"}
                        elbow_withheld += 1
                # depth claims (arm forward / back of the body plane, depth asymmetry) only when the image
                # agrees: an arm at full reach in the image lies in the image plane (cos 26deg = 0.9)
                R2 = S.get("reach2d")
                if R2 is not None and f_land < len(R2) and std_res.get("status"):
                    full = [bool(np.isfinite(R2[f_land, m, j]) and R2[f_land, m, j] >= FULL_REACH) for j in (0, 1)]
                    if ("arm forward" in w_ or "arm back" in w_) and full[0 if w_.startswith("L") else 1]:
                        std_res = {**std_res, "status": None, "worst": f"{w_[0]} depth undecided (full reach in 2D)"}
                        depth_withheld += 1
                    elif "asymmetric depth" in w_ and all(full):
                        std_res = {**std_res, "status": None, "worst": "depth asymmetry undecided (both arms full reach in 2D)"}
                        depth_withheld += 1
                row["standard_status"].append(std_res["status"])
                row["standard_shape"].append(std_res["shape"])
                row["standard_worst"].append(std_res["worst"])
                if std_res["status"] is not None:
                    std_counts[m][std_res["status"]] += 1
            else:
                row["standard_status"].append(None)
                row["standard_shape"].append(None)
                row["standard_worst"].append(None)

            # --- 2. Team-relative sync grading
            graded = [(status(n, dev[n][i, m], i, m), dev[n][i, m], n) for n in GRADED
                      if GROUP[n.split(" ", 1)[1]] != "legs" and not np.isnan(dev[n][i, m])]
            if not graded:
                row["status"].append(None)
                row["worst"].append(None)
                row["parts"].append(None)
                row["timing_vs_pose"].append(None)
                continue
            # every body part that is off the group on its own, for drawing on the video
            row["parts"].append({k: int(st) for st, _, k in graded if st >= 1})
            s_max, v, n = max(graded)
            arm_rel = []
            for side in "LR":
                r_ = [dev[k][i, m] / bands[k.split(" ", 1)[1]][0] for k in (f"{side} upper arm", f"{side} forearm")
                      if not np.isnan(dev[k][i, m])]
                if r_:
                    arm_rel.append(float(np.mean(r_)))
                pv = dev[f"{side} arm plane"][i, m]
                if not np.isnan(pv):
                    arm_rel.append(float(pv / bands["arm plane"][0]))
            s = 2 if s_max == 2 else 1 if (s_max == 1 and v > bands[n.split(" ", 1)[1]][1]) or \
                (arm_rel and max(arm_rel) > ARM_SLIGHT) else 0
            if s == 1 and not (v > bands[n.split(" ", 1)[1]][1]):
                cands_w = [(k, dev[k][i, m]) for k in GRADED
                           if k.split(" ", 1)[1] in ("upper arm", "forearm", "arm plane")
                           and not np.isnan(dev[k][i, m])]
                n, v = max(cands_w, key=lambda kv: kv[1] / bands[kv[0].split(" ", 1)[1]][0])
            if wrong_side[i, m]:
                neigh = [wrong_side[j, m] for j in (prv.get(i), nxt.get(i)) if j is not None]
                s, n, v = max(s, 2 if any(neigh) else 1), "wrong side (mirror)", 0.0
                row["status"].append(s)
                row["worst"].append(n)
                row["timing_vs_pose"].append("wrong_side")
                sync_counts[m][s] += 1
                continue
            row["status"].append(s)
            row["worst"].append(f"{n} {v:.0f}deg" if s else None)
            # the shift test covers upper arms and forearms only: flags on other parts stay pose errors
            arm_flag = n.split(" ", 1)[1] in ("upper arm", "forearm")
            row["timing_vs_pose"].append((diagnose_timing_vs_pose(i, m) if arm_flag else "pose_error") if s >= 1 else None)
            sync_counts[m][s] += 1
        report["per_count"].append(row)
    report["standard_elbow_withheld"] = elbow_withheld
    report["standard_depth_withheld"] = depth_withheld
    for m, ms in enumerate(report["members_summary"]):
        ts = sync_counts[m]
        st_ = std_counts[m]
        ts_n, st_n = sum(ts), sum(st_)
        ms["team_sync"] = {"ok": ts[0], "slight": ts[1], "off": ts[2], "graded": ts_n,
                           "ok_rate": round(ts[0] / ts_n, 3) if ts_n else None}
        ms["standard_form"] = {"ok": st_[0], "slight": st_[1], "off": st_[2], "graded": st_n,
                               "ok_rate": round(st_[0] / st_n, 3) if st_n else None}
    return report


def main() -> None:
    wid, model, analysis_path = sys.argv[1:4]
    n_members = int(sys.argv[4]) if len(sys.argv) > 4 else None
    S = load_session(wid, model, analysis_path, n_members)
    report = evaluate(S, wid, model)
    # technique between landings (arm circles): needs the image keypoints of the fixed frontal camera
    from technique import circle_events  # local import: technique builds on this module
    z2 = np.load(S["d"] / f"pose_{model}.npz")
    k2, _, _ = members_from_tracks(z2["kp"], S["boxes"], S["tids"], S["M"], fps=S["fps"], app=S.get("app"))
    if S.get("hidden") is not None:
        k2[S["hidden"]] = np.nan
    report["technique"] = {"arm_circles": circle_events(S, k2)}
    (S["d"] / f"eval_{model}.json").write_text(json.dumps(report, ensure_ascii=False, indent=1), encoding="utf-8")
    relations = report["relations"]
    print(f"{wid} {model}: {report['members']} members, {report['bpm']:.1f} BPM, noise {report['noise_deg']:.1f} deg, "
          f"typical arm deviation {report['typical_arm_dev_deg']:.1f} deg; bands "
          + ", ".join(f"{k} {a:.0f}/{b:.0f}" for k, (a, b) in report["bands_deg"].items()))
    st = [s for r in report["per_count"] if r["hold"] for s in r["status"] if s is not None]
    print(f"hold counts {report['hold_counts']}/{report['counts']}; member-counts ok {st.count(0)}, "
          f"slight {st.count(1)}, off {st.count(2)}")
    rel_counts: dict[str, int] = {}
    for r in relations:
        rel_counts[r["relation"]] = rel_counts.get(r["relation"], 0) + 1
    print("relations (pair x bar):", rel_counts)
    print("implausible 3D at graded holds (not graded):", report["implausible_share"], report["implausible_reasons"])
    ev = report["technique"]["arm_circles"]
    fl = [(e["t_start"], r["member"], f) for e in ev for r in e["members"] for f in r["flags"]]
    print(f"arm circles: {len(ev)} group circles, {len(fl)} member flags", fl[:8])
    for h in report["habits"][:6]:
        print(f"  habit: member {h['member']} {h['segment']} {h['deg']} deg over {h['counts']} counts "
              f"(higher {h['higher']:+.2f}, forward {h['forward']:+.2f}, outward {h['outward']:+.2f})")
    for s in report["members_summary"]:
        worst = sorted(s["segments"].items(), key=lambda kv: -kv[1]["off_counts"])[:2]
        print(f"  member {s['member']}: hits {s['hits']}, vs beat {s['vs_beat_ms']}, vs group {s['vs_group_ms']}, lag {s['lag_vs_group_ms']['median']} ms, "
              f"most off: " + ", ".join(f"{k} {v['off_counts']}/{v['graded_counts']}" for k, v in worst))


if __name__ == "__main__":
    main()
