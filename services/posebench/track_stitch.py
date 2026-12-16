"""Offline tracklet stitching: turn fragmented tracker IDs into consistent per-member tracks.

Why this exists:
  Online trackers (ByteTrack) break a dancer's track whenever someone crosses in front of them, and
  can even swap dancers inside one tracklet. Linking all fragments globally via min-cost flow (after
  `track_split` cuts suspected intra-tracklet swaps) keeps each squad member in one left-to-right
  slot across the whole window without letting an early wrong join strand later fragments.
"""

from __future__ import annotations

import os
import warnings
from itertools import combinations

import numpy as np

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
                if app and a.get("track_end", True) and b.get("track_start", True):
                    # descriptors are taken at a tracklet's own ends, so a piece cut out of its middle has none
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
