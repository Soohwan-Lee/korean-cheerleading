"""Stage 4b: offline tracklet stitching into N persistent member IDs + `ids.json` overrides.

Pipeline
  1. build `Trk` objects from the tracklet cache
  2. drop non-members (audience / band / flicker) with explicit, inspectable rules
  3. estimate N (or use `--members`) and seed N slots from the first frame where N people coexist
  4. assign the remaining tracklets to slots with Hungarian matching on a cost made of
     position continuity + box size + limb-length-ratio pose shape + torso colour histogram
     (+ left-to-right order prior); a slot never holds two tracklets at the same time
  5. name slots m1..mN left->right at the seed frame; unassigned tracklets keep `t<k>`
  6. apply user overrides (split / merge / exclude / rename) and interpolate short gaps
"""

from __future__ import annotations

from dataclasses import dataclass, field

import numpy as np
from scipy.optimize import linear_sum_assignment

from .config import (L_ANK, L_ELB, L_HIP, L_KNE, L_SHO, L_WRI, R_ANK, R_ELB, R_HIP, R_KNE, R_SHO, R_WRI)

INF = 1e9
COST_ACCEPT = 2.2
COST_FILL = 6.0  # second pass: a long leftover may take a slot that is empty during its whole interval


# ------------------------------------------------------------------ data
@dataclass
class Trk:
    id: str
    f: np.ndarray  # (n,) frame indices
    kp: np.ndarray  # (n,17,3) normalised
    box: np.ndarray  # (n,4) normalised
    hist: np.ndarray  # (n,K)
    score: np.ndarray  # (n,)
    W: int = 1
    H: int = 1
    pos: np.ndarray = field(init=False)  # (n,2) hip centre in pixels
    h: np.ndarray = field(init=False)  # (n,) box height in pixels

    def __post_init__(self) -> None:
        self.pos = hip_centre(self.kp, self.box, self.W, self.H)
        self.h = (self.box[:, 3] - self.box[:, 1]) * self.H

    @property
    def f0(self) -> int:
        return int(self.f[0])

    @property
    def f1(self) -> int:
        return int(self.f[-1])

    def med_h(self) -> float:
        return float(np.median(self.h))


def hip_centre(kp: np.ndarray, box: np.ndarray, W: int, H: int) -> np.ndarray:
    """Per-frame hip centre (pixels); falls back to box centre when hips are not visible."""
    hips = kp[:, [L_HIP, R_HIP], :]
    ok = (hips[:, :, 2] > 0.3).all(axis=1)
    c = (hips[:, 0, :2] + hips[:, 1, :2]) / 2.0
    fallback = np.stack([(box[:, 0] + box[:, 2]) / 2, box[:, 1] + 0.55 * (box[:, 3] - box[:, 1])], axis=1)
    out = np.where(ok[:, None], c, fallback)
    return out * np.array([W, H], dtype=float)


def limb_ratios(kp: np.ndarray) -> np.ndarray | None:
    """Scale-free body shape descriptor from one (17,3) pose: segment lengths / torso length.

    [upper arm, forearm, thigh, shin, shoulder width] (left/right averaged). NaN where invisible.
    """
    def seg(a: int, b: int) -> float:
        if kp[a, 2] < 0.3 or kp[b, 2] < 0.3:
            return np.nan
        return float(np.hypot(*(kp[a, :2] - kp[b, :2])))

    def avg(x: float, y: float) -> float:
        v = [t for t in (x, y) if np.isfinite(t)]
        return float(np.mean(v)) if v else np.nan

    if min(kp[L_SHO, 2], kp[R_SHO, 2], kp[L_HIP, 2], kp[R_HIP, 2]) < 0.3:
        return None
    sho = (kp[L_SHO, :2] + kp[R_SHO, :2]) / 2
    hip = (kp[L_HIP, :2] + kp[R_HIP, :2]) / 2
    torso = float(np.hypot(*(sho - hip)))
    if torso < 1e-4:
        return None
    r = np.array([
        avg(seg(L_SHO, L_ELB), seg(R_SHO, R_ELB)),
        avg(seg(L_ELB, L_WRI), seg(R_ELB, R_WRI)),
        avg(seg(L_HIP, L_KNE), seg(R_HIP, R_KNE)),
        avg(seg(L_KNE, L_ANK), seg(R_KNE, R_ANK)),
        seg(L_SHO, R_SHO),
    ]) / torso
    return r


def shape_signature(trk: Trk) -> np.ndarray:
    rs = [limb_ratios(k) for k in trk.kp]
    rs = [r for r in rs if r is not None]
    if not rs:
        return np.full(5, np.nan)
    with np.errstate(all="ignore"):
        return np.nanmedian(np.stack(rs), axis=0)


def mean_hist(trk: Trk) -> np.ndarray:
    h = trk.hist.astype(float).mean(axis=0)
    s = h.sum()
    return h / s if s > 0 else h


def bhattacharyya(a: np.ndarray, b: np.ndarray) -> float:
    if a.sum() <= 0 or b.sum() <= 0:
        return 0.0
    bc = float(np.sum(np.sqrt(a * b)))
    return float(np.sqrt(max(1.0 - bc, 0.0)))


# ------------------------------------------------------------------ build
def build_trks(raw: dict) -> list[Trk]:
    W, H = raw["video"]["width"], raw["video"]["height"]
    frames = raw["frames"]
    out = []
    for tid, members in raw["tracklets"].items():
        f = np.array([m[0] for m in members], dtype=int)
        dets = [frames[m[0]]["dets"][m[1]] for m in members]
        out.append(Trk(
            id=tid,
            f=f,
            kp=np.array([d["kp"] for d in dets], dtype=float),
            box=np.array([d["box"] for d in dets], dtype=float),
            hist=np.array([d["hist"] for d in dets], dtype=float),
            score=np.array([d["score"] for d in dets], dtype=float),
            W=W, H=H,
        ))
    out.sort(key=lambda t: t.f0)
    return out


# ------------------------------------------------------------------ member filter
def motion_score(trk: Trk) -> float:
    """Median wrist/ankle speed in torso-lengths per frame (how much the person actually dances)."""
    kp = trk.kp
    if len(kp) < 4:
        return 0.0
    sho = (kp[:, L_SHO, :2] + kp[:, R_SHO, :2]) / 2
    hip = (kp[:, L_HIP, :2] + kp[:, R_HIP, :2]) / 2
    torso = np.linalg.norm((sho - hip) * np.array([trk.W, trk.H]), axis=1)
    torso = np.maximum(np.median(torso), 1.0)
    speeds = []
    for j in (L_WRI, R_WRI, L_ANK, R_ANK):
        ok = (kp[1:, j, 2] > 0.3) & (kp[:-1, j, 2] > 0.3) & (np.diff(trk.f) == 1)
        if ok.sum() < 3:
            continue
        d = np.linalg.norm(np.diff(kp[:, j, :2], axis=0) * np.array([trk.W, trk.H]), axis=1)[ok]
        speeds.append(float(np.median(d)) / torso)
    return float(np.mean(speeds)) if speeds else 0.0


def leg_visibility(trk: Trk) -> float:
    return float(np.mean(trk.kp[:, [L_ANK, R_ANK], 2] > 0.3))


def select_candidates(trks: list[Trk], n_frames: int, fps: float) -> tuple[list[Trk], dict[str, str]]:
    """Split tracklets into plausible performers and excluded ones (with reasons)."""
    reasons: dict[str, str] = {}
    min_len = max(int(0.8 * fps), 6)
    long_trks = [t for t in trks if len(t.f) >= min_len]
    if not long_trks:
        return list(trks), reasons
    weights = np.array([len(t.f) for t in long_trks], dtype=float)
    heights = np.array([t.med_h() for t in long_trks])
    order = np.argsort(heights)
    cw = np.cumsum(weights[order]) / weights.sum()
    h_ref = float(heights[order][np.searchsorted(cw, 0.75)])
    mot = np.array([motion_score(t) for t in long_trks])
    mot_ref = float(np.median(mot)) if len(mot) else 0.0
    foot_y = np.array([np.median(t.box[:, 3]) for t in long_trks])
    cands = []
    for t in trks:
        n = len(t.f)
        if n < min_len:
            continue  # short flicker: neither member nor reported
        if t.med_h() < 0.28 * h_ref:
            reasons[t.id] = "tiny"
            continue
        if float(np.median(t.score)) < 0.35:
            reasons[t.id] = "low-score"
            continue
        m = motion_score(t)
        if mot_ref > 0 and ((m < 0.22 * mot_ref and leg_visibility(t) < 0.5) or m < 0.12 * mot_ref):
            reasons[t.id] = "static"  # standing staff / band / audience
            continue
        # audience: bottom edge of frame, large & dark-low in the image
        if float(np.median(t.box[:, 3])) > 0.985 and float(np.median(t.box[:, 1])) > 0.7:
            reasons[t.id] = "audience-edge"
            continue
        cands.append(t)
    return cands, reasons


# ------------------------------------------------------------------ estimate N
def estimate_member_count(cands: list[Trk], n_frames: int) -> int:
    counts = np.zeros(n_frames, dtype=int)
    for t in cands:
        counts[t.f] += 1
    live = counts[counts > 0]
    if len(live) == 0:
        return 0
    # Mode under-counts when dancers are intermittently missed (occlusion / small far people);
    # the 75th percentile of the per-frame count is a more robust "full cast" estimate.
    vals, cnt = np.unique(live, return_counts=True)
    mode = int(vals[np.where(cnt == cnt.max())[0][-1]])
    return max(mode, int(np.ceil(np.percentile(live, 75))))


# ------------------------------------------------------------------ stitching
@dataclass
class Slot:
    trks: list[Trk] = field(default_factory=list)

    def intervals(self) -> list[tuple[int, int]]:
        return [(t.f0, t.f1) for t in self.trks]


def _end_state(t: Trk, fps: float) -> tuple[np.ndarray, np.ndarray, float]:
    k = min(3, len(t.f))
    pos = t.pos[-k:].mean(axis=0)
    if len(t.f) >= 4:
        n = min(len(t.f) - 1, int(0.5 * fps) + 1)
        v = (t.pos[-1] - t.pos[-1 - n]) / max((t.f[-1] - t.f[-1 - n]) / fps, 1e-3)
        sp = np.linalg.norm(v)
        cap = 1.5 * t.med_h()  # px/s cap
        if sp > cap:
            v = v / sp * cap
    else:
        v = np.zeros(2)
    return pos, v, float(np.median(t.h[-k:]))


def _start_state(t: Trk, fps: float) -> tuple[np.ndarray, np.ndarray, float]:
    k = min(3, len(t.f))
    pos = t.pos[:k].mean(axis=0)
    if len(t.f) >= 4:
        n = min(len(t.f) - 1, int(0.5 * fps) + 1)
        v = (t.pos[n] - t.pos[0]) / max((t.f[n] - t.f[0]) / fps, 1e-3)
        sp = np.linalg.norm(v)
        cap = 1.5 * t.med_h()
        if sp > cap:
            v = v / sp * cap
    else:
        v = np.zeros(2)
    return pos, v, float(np.median(t.h[:k]))


def pair_cost(a: Trk, b: Trk, fps: float, sig_a: np.ndarray, sig_b: np.ndarray, hist_a: np.ndarray, hist_b: np.ndarray) -> float:
    """Cost of `b` being the same person as `a` (a ends before b starts, small overlap tolerated)."""
    gap = (b.f0 - a.f1) / fps
    pa, va, ha = _end_state(a, fps)
    pb, _, hb = _start_state(b, fps)
    expected = pa + va * float(np.clip(gap, 0.0, 0.5))
    H = max((ha + hb) / 2.0, 1.0)
    d = float(np.linalg.norm(pb - expected)) / H
    pos = d / (0.45 + 1.6 * max(gap, 0.0))
    size = abs(np.log(max(hb, 1.0) / max(ha, 1.0))) / 0.4
    both = np.isfinite(sig_a) & np.isfinite(sig_b)
    shape = float(np.linalg.norm(sig_a[both] - sig_b[both]) / np.sqrt(both.sum())) / 0.18 if both.sum() >= 2 else 0.0
    colour = bhattacharyya(hist_a, hist_b) / 0.6
    return pos + 0.5 * size + 0.4 * shape + 0.5 * colour + 0.25 * max(gap, 0.0)


def _is_dup_frame(ka: np.ndarray, ba: np.ndarray, kb: np.ndarray, bb: np.ndarray) -> bool:
    """Two detections in one frame describe the same body: boxes coincide / one nests in the other at
    similar scale, or confident keypoints sit on top of each other."""
    if _box_iou(ba, bb) >= 0.45:
        return True
    aa = (ba[2] - ba[0]) * (ba[3] - ba[1])
    ab = (bb[2] - bb[0]) * (bb[3] - bb[1])
    x0, y0 = max(ba[0], bb[0]), max(ba[1], bb[1])
    x1, y1 = min(ba[2], bb[2]), min(ba[3], bb[3])
    inter = max(x1 - x0, 0.0) * max(y1 - y0, 0.0)
    small, big = min(aa, ab), max(aa, ab)
    if small > 0 and inter / small >= 0.85 and small / big >= 0.35:
        return True
    ok = (ka[:, 2] > 0.3) & (kb[:, 2] > 0.3)
    if ok.sum() >= 5:
        scale = max(np.sqrt(small), 1e-6)
        d = np.linalg.norm(ka[ok, :2] - kb[ok, :2], axis=1).mean()
        return bool(d < 0.12 * scale)
    return False


def drop_duplicate_tracklets(cands: list[Trk], min_frac: float = 0.5) -> tuple[list[Trk], dict[str, str]]:
    """Remove tracklets that mostly shadow another one (same body detected twice for a long time).

    Without this a "ghost" tracklet can occupy a member slot and lock the real person out.
    The weaker of the pair (length x mean score) is dropped.
    """
    dropped: dict[str, str] = {}
    order = sorted(cands, key=lambda t: -(len(t.f) * float(np.mean(t.score))))
    kept: list[Trk] = []
    for b in order:
        dup_of = None
        for a in kept:
            common = np.intersect1d(a.f, b.f)
            if len(common) < 5 or len(common) < min_frac * len(b.f):
                continue
            ia, ib = np.searchsorted(a.f, common), np.searchsorted(b.f, common)
            hits = sum(_is_dup_frame(a.kp[i], a.box[i], b.kp[j], b.box[j]) for i, j in zip(ia, ib))
            if hits / len(common) >= 0.6:
                dup_of = a.id
                break
        if dup_of:
            dropped[b.id] = f"duplicate-of-{dup_of}"
        else:
            kept.append(b)
    kept.sort(key=lambda t: t.f0)
    return kept, dropped


def is_duplicate_overlap(a: Trk, b: Trk, iou_thr: float = 0.45, frac: float = 0.7, max_frames: int = 45) -> bool:
    """True if two time-overlapping tracklets are really one person detected twice (boxes coincide)."""
    common = np.intersect1d(a.f, b.f)
    if len(common) == 0 or len(common) > max_frames:
        return False
    ia = np.searchsorted(a.f, common)
    ib = np.searchsorted(b.f, common)
    hits = sum(_box_iou(a.box[i], b.box[j]) >= iou_thr for i, j in zip(ia, ib))
    return hits / len(common) >= frac


def _box_iou(a: np.ndarray, b: np.ndarray) -> float:
    x0, y0 = max(a[0], b[0]), max(a[1], b[1])
    x1, y1 = min(a[2], b[2]), min(a[3], b[3])
    inter = max(x1 - x0, 0.0) * max(y1 - y0, 0.0)
    ua = (a[2] - a[0]) * (a[3] - a[1]) + (b[2] - b[0]) * (b[3] - b[1]) - inter
    return inter / ua if ua > 0 else 0.0


def slot_cost(slot: Slot, b: Trk, fps: float, sigs: dict, hists: dict) -> float:
    """Cost of putting `b` in `slot` (INF if it would overlap an existing tracklet)."""
    tol = 2
    dup_penalty = 0.0
    for t in slot.trks:
        if not (b.f1 < t.f0 + tol or b.f0 > t.f1 - tol):
            if is_duplicate_overlap(t, b):
                dup_penalty += 0.2
                continue
            return INF
    prev = [t for t in slot.trks if t.f1 <= b.f0 + tol and not is_duplicate_overlap(t, b)]
    nxt = [t for t in slot.trks if t.f0 >= b.f1 - tol and not is_duplicate_overlap(t, b)]
    costs = []
    if prev:
        a = max(prev, key=lambda t: t.f1)
        costs.append(pair_cost(a, b, fps, sigs[a.id], sigs[b.id], hists[a.id], hists[b.id]))
    if nxt:
        c = min(nxt, key=lambda t: t.f0)
        costs.append(pair_cost(b, c, fps, sigs[b.id], sigs[c.id], hists[b.id], hists[c.id]))
    if not costs:
        return 1.0 + dup_penalty
    return float(max(costs)) + dup_penalty


def _order_penalty(slots: list[Slot], s_idx: int, b: Trk, order: list[int]) -> float:
    """Soft left-to-right prior: penalty when `b` would sit on the wrong side of a co-present slot."""
    pen = 0.0
    xb = float(np.median(b.pos[:, 0]))
    for j, other in enumerate(slots):
        if j == s_idx:
            continue
        ov = [t for t in other.trks if not (t.f1 < b.f0 or t.f0 > b.f1)]
        if not ov:
            continue
        xo = float(np.median(np.concatenate([t.pos[:, 0] for t in ov])))
        want = order[s_idx] - order[j]  # >0 : this slot should be right of `other`
        have = xb - xo
        if want * have < 0:
            pen += 0.6
    return pen


def seed_frame(cands: list[Trk], n: int, n_frames: int) -> tuple[int, list[Trk]]:
    """First frame where >= n candidate tracklets coexist (else the frame with the most)."""
    counts = np.zeros(n_frames, dtype=int)
    for t in cands:
        counts[t.f] += 1
    if n > 0 and (counts >= n).any():
        fi = int(np.argmax(counts >= n))
    else:
        fi = int(np.argmax(counts))
    present = [t for t in cands if t.f0 <= fi <= t.f1]
    present.sort(key=lambda t: float(t.pos[np.searchsorted(t.f, fi).clip(0, len(t.f) - 1), 0]))
    return fi, present[:n] if n > 0 else present


def stitch(cands: list[Trk], n: int, n_frames: int, fps: float) -> tuple[list[Slot], list[Trk], int, dict]:
    """Assign candidates to N slots. Returns (slots left->right, leftover tracklets, seed_frame, info)."""
    sigs = {t.id: shape_signature(t) for t in cands}
    hists = {t.id: mean_hist(t) for t in cands}
    fi, seeds = seed_frame(cands, n, n_frames)
    slots = [Slot([t]) for t in seeds]
    order = list(range(len(slots)))  # slot x-order at the seed frame
    seeded = {t.id for t in seeds}
    rest = [t for t in cands if t.id not in seeded]
    rest.sort(key=lambda t: t.f0)
    leftover: list[Trk] = []
    log: list[dict] = []
    i = 0
    while i < len(rest):
        j = i
        while j + 1 < len(rest) and rest[j + 1].f0 - rest[i].f0 <= 2:
            j += 1
        batch = rest[i : j + 1]
        i = j + 1
        if not slots:
            slots.append(Slot([batch[0]]))
            order.append(len(order))
            batch = batch[1:]
            if not batch:
                continue
        cost = np.full((len(batch), len(slots)), INF)
        for bi, b in enumerate(batch):
            for si, s in enumerate(slots):
                c = slot_cost(s, b, fps, sigs, hists)
                if c < INF:
                    c += _order_penalty(slots, si, b, order)
                cost[bi, si] = c
        rows, cols = linear_sum_assignment(cost)
        assigned = set()
        for r, c in zip(rows, cols):
            if cost[r, c] <= COST_ACCEPT:
                slots[c].trks.append(batch[r])
                assigned.add(r)
                log.append({"tracklet": batch[r].id, "slot": int(c), "cost": round(float(cost[r, c]), 2)})
        for bi, b in enumerate(batch):
            if bi in assigned:
                continue
            if n > 0 and len(slots) < n:
                slots.append(Slot([b]))
                order.append(len(order))
            else:
                leftover.append(b)
    # second pass: slots that are empty while a leftover tracklet is on stage = that member is missing
    # there (formation change / long dropout), so accept a looser continuity cost. Longest first.
    leftover.sort(key=lambda t: -len(t.f))
    still: list[Trk] = []
    for b in leftover:
        if len(b.f) < max(int(1.0 * fps), 5):
            still.append(b)
            continue
        best, best_c = None, COST_FILL
        for si, sl in enumerate(slots):
            c = slot_cost(sl, b, fps, sigs, hists)
            if c < INF:
                c += _order_penalty(slots, si, b, order)
            if c < best_c:
                best, best_c = si, c
        if best is None:
            still.append(b)
        else:
            slots[best].trks.append(b)
            log.append({"tracklet": b.id, "slot": int(best), "cost": round(float(best_c), 2), "pass": 2})
    return slots, still, fi, {"assignments": log, "seedTracklets": [t.id for t in seeds]}


# ------------------------------------------------------------------ labelling + overrides
@dataclass
class Person:
    id: str
    src: str  # source tracklet id
    kp: np.ndarray  # (17,3) normalised
    box: np.ndarray  # (4,)
    occluded: bool = False
    interpolated: bool = False


@dataclass
class Identity:
    frames: list[dict[str, Person]]
    members: list[dict]
    info: dict


def _label_frames(n_frames: int, assignment: list[tuple[str, Trk]]) -> list[dict[str, Person]]:
    frames: list[dict[str, Person]] = [dict() for _ in range(n_frames)]
    for label, t in assignment:
        for r, fi in enumerate(t.f):
            p = Person(id=label, src=t.id, kp=t.kp[r].copy(), box=t.box[r].copy())
            cur = frames[fi].get(label)
            if cur is None or float(p.kp[:, 2].mean()) > float(cur.kp[:, 2].mean()):
                frames[fi][label] = p
    return frames


def _iou(a: np.ndarray, b: np.ndarray) -> float:
    x0, y0 = max(a[0], b[0]), max(a[1], b[1])
    x1, y1 = min(a[2], b[2]), min(a[3], b[3])
    inter = max(x1 - x0, 0.0) * max(y1 - y0, 0.0)
    ua = (a[2] - a[0]) * (a[3] - a[1]) + (b[2] - b[0]) * (b[3] - b[1]) - inter
    return inter / ua if ua > 0 else 0.0


def apply_overrides(frames: list[dict[str, Person]], times: list[float], overrides: dict | None) -> tuple[list[dict[str, Person]], dict[str, str]]:
    """Apply `ids.json` (split -> merge -> exclude). Returns (frames, rename map)."""
    if not overrides:
        return frames, {}
    t_arr = np.asarray(times)
    for sp in overrides.get("split", []) or []:
        i0 = int(np.searchsorted(t_arr, float(sp["at"])))
        for fi in range(i0, len(frames)):
            if sp["id"] in frames[fi]:
                p = frames[fi].pop(sp["id"])
                p.id = sp["newId"]
                frames[fi][sp["newId"]] = p
    for pair in overrides.get("merge", []) or []:
        src, dst = pair[0], pair[1]
        for fr in frames:
            movers = [k for k, p in fr.items() if (k == src or p.src == src) and k != dst]
            for k in movers:
                p = fr.pop(k)
                p.id = dst
                cur = fr.get(dst)
                if cur is None or float(p.kp[:, 2].mean()) > float(cur.kp[:, 2].mean()):
                    fr[dst] = p
    ex = set(overrides.get("exclude", []) or [])
    if ex:
        for fr in frames:
            for k in [k for k, p in fr.items() if k in ex or p.src in ex]:
                fr.pop(k)
    return frames, dict(overrides.get("rename", {}) or {})


def dedupe_frames(frames: list[dict[str, Person]], iou_thr: float = 0.55) -> int:
    """Drop the weaker of two labelled people whose boxes coincide (one body detected twice and
    claimed by two slots). Members win over unassigned tracklets. Returns #removed."""
    removed = 0
    for fr in frames:
        ids = list(fr)
        gone: set[str] = set()
        for i, a in enumerate(ids):
            for b in ids[i + 1 :]:
                if a in gone or b in gone:
                    continue
                if _iou(fr[a].box, fr[b].box) >= iou_thr or _is_dup_frame(fr[a].kp, fr[a].box, fr[b].kp, fr[b].box):
                    def key(k: str) -> tuple[int, float]:
                        return (1 if k.startswith("m") else 0, float(fr[k].kp[:, 2].mean()))
                    gone.add(min((a, b), key=key))
        for k in gone:
            fr.pop(k)
            removed += 1
    return removed


def interpolate_gaps(frames: list[dict[str, Person]], max_gap: int = 3) -> int:
    """Linearly fill gaps of <= max_gap samples for member ids. Returns #frames filled."""
    ids = {k for fr in frames for k in fr if k.startswith("m")}
    filled = 0
    for pid in ids:
        idx = [i for i, fr in enumerate(frames) if pid in fr]
        for a, b in zip(idx[:-1], idx[1:]):
            gap = b - a - 1
            if 0 < gap <= max_gap:
                pa, pb = frames[a][pid], frames[b][pid]
                for g in range(1, gap + 1):
                    w = g / (gap + 1)
                    kp = pa.kp * (1 - w) + pb.kp * w
                    kp[:, 2] = np.minimum(pa.kp[:, 2], pb.kp[:, 2]) * 0.8
                    box = pa.box * (1 - w) + pb.box * w
                    frames[a + g][pid] = Person(id=pid, src=pa.src, kp=kp, box=box, interpolated=True)
                    filled += 1
    return filled


def smooth_members(frames: list[dict[str, Person]]) -> None:
    """3-tap [1,2,1]/4 temporal smoothing of x,y for member tracks (confident keypoints only)."""
    ids = {k for fr in frames for k in fr if k.startswith("m")}
    for pid in ids:
        idx = [i for i, fr in enumerate(frames) if pid in fr]
        originals = {i: frames[i][pid].kp.copy() for i in idx}
        for i in idx:
            if i - 1 in originals and i + 1 in originals:
                kp0, kp1, kp2 = originals[i - 1], originals[i], originals[i + 1]
                ok = (kp0[:, 2] > 0.3) & (kp1[:, 2] > 0.3) & (kp2[:, 2] > 0.3)
                sm = (kp0[:, :2] + 2 * kp1[:, :2] + kp2[:, :2]) / 4
                frames[i][pid].kp[ok, :2] = sm[ok]


def flag_occlusion(frames: list[dict[str, Person]], iou_thr: float = 0.35, conf_thr: float = 0.35) -> None:
    from .config import L_KNE as LK, R_KNE as RK

    body = [L_SHO, R_SHO, L_HIP, R_HIP, LK, RK]
    for fr in frames:
        ps = list(fr.values())
        for i, p in enumerate(ps):
            low = float(p.kp[body, 2].mean()) < conf_thr
            over = any(_iou(p.box, q.box) >= iou_thr for j, q in enumerate(ps) if j != i)
            p.occluded = bool(low or (over and float(p.kp[body, 2].mean()) < 0.6))


def x_slot_order(frames: list[dict[str, Person]], ids: list[str], fps: float) -> dict[str, int]:
    """Left->right order of ids by x at their first appearance (mean of first 1 s)."""
    first_x = {}
    for pid in ids:
        xs = []
        for fr in frames:
            if pid in fr:
                p = fr[pid]
                xs.append(float((p.kp[L_HIP, 0] + p.kp[R_HIP, 0]) / 2))
                if len(xs) >= max(int(fps), 3):
                    break
        first_x[pid] = float(np.mean(xs)) if xs else 9.0
    return {pid: r for r, pid in enumerate(sorted(ids, key=lambda k: first_x[k]))}


def resolve(raw: dict, fps: float, members: int | None = None, overrides: dict | None = None) -> Identity:
    """Full stage 4b: tracklets -> member ids (+ overrides). `raw` is the poses.raw.json payload."""
    n_frames = len(raw["frames"])
    times = [f["t"] for f in raw["frames"]]
    trks = build_trks(raw)
    cands, excluded = select_candidates(trks, n_frames, fps)
    cands, dups = drop_duplicate_tracklets(cands)
    excluded.update(dups)
    n_est = estimate_member_count(cands, n_frames)
    n = members if members else n_est
    slots, leftover, sf, sinfo = stitch(cands, n, n_frames, fps)

    assignment: list[tuple[str, Trk]] = []
    for si, s in enumerate(slots):
        for t in s.trks:
            assignment.append((f"m{si + 1}", t))
    for t in leftover:
        assignment.append((t.id, t))
    frames = _label_frames(n_frames, assignment)
    frames, rename = apply_overrides(frames, times, overrides)
    dedupe_frames(frames)
    interpolate_gaps(frames)
    smooth_members(frames)
    flag_occlusion(frames)

    member_ids = sorted({k for fr in frames for k in fr if k.startswith("m")}, key=lambda s: int(s[1:]))
    order = x_slot_order(frames, member_ids, fps)
    mem = []
    from .config import MEMBER_COLORS

    for k in member_ids:
        i = int(k[1:]) - 1
        mem.append({
            "id": k,
            "label": k[1:],
            "name": rename.get(k),
            "color": MEMBER_COLORS[i % len(MEMBER_COLORS)],
            "slotOrder": order[k],
            "role": None,
        })
    info = {
        "membersRequested": members,
        "membersEstimated": n_est,
        "seedFrame": sf,
        "stitch": sinfo,
        "tracklets": len(trks),
        "candidates": [t.id for t in cands],
        "excluded": excluded,
        "leftover": [t.id for t in leftover],
        "slots": {f"m{i + 1}": [t.id for t in s.trks] for i, s in enumerate(slots)},
    }
    return Identity(frames=frames, members=mem, info=info)
