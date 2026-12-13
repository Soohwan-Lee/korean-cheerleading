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

from .config import (L_ANK, L_EAR, L_ELB, L_EYE, L_HIP, L_KNE, L_SHO, L_WRI, NOSE,
                     R_ANK, R_EAR, R_ELB, R_EYE, R_HIP, R_KNE, R_SHO, R_WRI)

COCO_LR_PAIRS: tuple[tuple[int, int], ...] = (
    (L_EYE, R_EYE), (L_EAR, R_EAR),
    (L_SHO, R_SHO), (L_ELB, R_ELB), (L_WRI, R_WRI),
    (L_HIP, R_HIP), (L_KNE, R_KNE), (L_ANK, R_ANK),
)
_BILATERAL_BODY = (L_SHO, R_SHO, L_ELB, R_ELB, L_WRI, R_WRI, L_HIP, R_HIP, L_KNE, R_KNE, L_ANK, R_ANK)

INF = 1e9
COST_ACCEPT = 2.2
COST_FILL = 6.0  # second pass: a long leftover may take a slot that is empty during its whole interval
GAP_CAP_SEC = 4.0
OVERLAP_SEC = 0.5  # one person may be split in two tracklets that overlap briefly (re-detected under a new id)
ORDER_MAX_GAP_SEC = 3.0  # left-to-right prior only means something shortly after the slot was last seen
SEED_MIN_SEC = 2.0
ANCHOR_SEC = 3.0  # tracklets at least this long are placed before short fragments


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
    # the gap term is capped: a member who left the frame for 20 s is not 5x less likely the same person
    # than one gone for 4 s (that made post-formation-change re-entries unassignable); position evidence
    # already fades with the gap (pos denominator)
    return pos + 0.5 * size + 0.4 * shape + 0.5 * colour + 0.25 * float(np.clip(gap, 0.0, GAP_CAP_SEC))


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


def _brief_overlap_ok(t: Trk, b: Trk, fps: float) -> bool:
    """`t` and `b` share a few frames (<= OVERLAP_SEC) and sit on top of each other there: the tracker
    re-detected one person under a new id, so they may be chained in one slot."""
    common = np.intersect1d(t.f, b.f)
    if len(common) == 0:
        return True
    if len(common) > max(int(OVERLAP_SEC * fps), 2):
        return False
    ia, ib = np.searchsorted(t.f, common), np.searchsorted(b.f, common)
    d = np.linalg.norm(t.pos[ia] - b.pos[ib], axis=1)
    h = max(float(np.median(np.concatenate([t.h[ia], b.h[ib]]))), 1.0)
    return bool(np.median(d) < 0.6 * h)


def slot_cost(slot: Slot, b: Trk, fps: float, sigs: dict, hists: dict) -> float:
    """Cost of putting `b` in `slot` (INF if it would overlap an existing tracklet)."""
    tol = 2
    dup_penalty = 0.0
    for t in slot.trks:
        if not (b.f1 < t.f0 + tol or b.f0 > t.f1 - tol):
            if is_duplicate_overlap(t, b):
                dup_penalty += 0.2
                continue
            # brief hand-over overlap: the earlier one must end inside the later one's first frames
            first, second = (t, b) if t.f0 <= b.f0 else (b, t)
            if second.f1 > first.f1 and _brief_overlap_ok(first, second, fps):
                dup_penalty += 0.3
                continue
            return INF
    prev = [t for t in slot.trks if t.f1 <= b.f0 + max(tol, int(OVERLAP_SEC * fps)) and not is_duplicate_overlap(t, b) and t.f0 < b.f0]
    nxt = [t for t in slot.trks if t.f0 >= b.f1 - max(tol, int(OVERLAP_SEC * fps)) and not is_duplicate_overlap(t, b) and t.f1 > b.f1]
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


def _order_penalty(slots: list[Slot], s_idx: int, b: Trk, order: list[int], fps: float) -> float:
    """Soft left-to-right prior: penalty when `b` would sit on the wrong side of a co-present slot.

    Only used shortly after the slot was last seen: after a formation change the seed-time left-to-right
    order says nothing, and it used to block every re-entry (the cast stayed unlabelled for minutes).
    """
    prev_end = [t.f1 for t in slots[s_idx].trks if t.f1 <= b.f0 + 2]
    if prev_end and (b.f0 - max(prev_end)) / fps > ORDER_MAX_GAP_SEC:
        return 0.0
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
            pen += 0.4
    return pen


def seed_frame(cands: list[Trk], n: int, n_frames: int, fps: float = 15.0) -> tuple[int, list[Trk]]:
    """First frame where >= n candidate tracklets coexist (else the frame with the most).

    Only tracklets that live >= SEED_MIN_SEC may seed a slot: a 2-second flicker that happens to coexist
    with the cast must not become "member 1" while the real person starts a moment later.
    """
    min_len = int(SEED_MIN_SEC * fps)
    pool = [t for t in cands if len(t.f) >= min_len] or list(cands)
    counts = np.zeros(n_frames, dtype=int)
    for t in pool:
        counts[t.f] += 1
    if n > 0 and (counts >= n).any():
        fi = int(np.argmax(counts >= n))
    else:
        fi = int(np.argmax(counts))
    present = [t for t in pool if t.f0 <= fi <= t.f1]
    present.sort(key=lambda t: float(t.pos[np.searchsorted(t.f, fi).clip(0, len(t.f) - 1), 0]))
    return fi, present[:n] if n > 0 else present


def stitch(cands: list[Trk], n: int, n_frames: int, fps: float) -> tuple[list[Slot], list[Trk], int, dict]:
    """Assign candidates to N slots. Returns (slots left->right, leftover tracklets, seed_frame, info).

    Anchors first: tracklets of >= ANCHOR_SEC are placed before short fragments, so a 1-second fragment
    can never occupy the slot a 60-second dancer needs later (that left whole dancers unlabelled after
    formation changes). Short fragments then fill the gaps that remain. `info["joins"]` holds, per placed
    tracklet, the cost, the margin to the next-best slot and the pass, used for `idConfidence`.
    """
    sigs = {t.id: shape_signature(t) for t in cands}
    hists = {t.id: mean_hist(t) for t in cands}
    fi, seeds = seed_frame(cands, n, n_frames, fps)
    slots = [Slot([t]) for t in seeds]
    order = list(range(len(slots)))  # slot x-order at the seed frame
    seeded = {t.id for t in seeds}
    rest = [t for t in cands if t.id not in seeded]
    min_anchor = int(ANCHOR_SEC * fps)
    anchors = sorted([t for t in rest if len(t.f) >= min_anchor], key=lambda t: t.f0)
    shorts = sorted([t for t in rest if len(t.f) < min_anchor], key=lambda t: t.f0)
    leftover: list[Trk] = []
    log: list[dict] = []
    joins: dict[str, dict] = {t.id: {"slot": i, "cost": 0.0, "margin": 1.0, "pass": "seed"} for i, t in enumerate(seeds)}

    def costs_for(b: Trk) -> np.ndarray:
        row = np.full(len(slots), INF)
        for si, s in enumerate(slots):
            c = slot_cost(s, b, fps, sigs, hists)
            if c < INF:
                c += _order_penalty(slots, si, b, order, fps)
            row[si] = c
        return row

    def place(b: Trk, si: int, cost: float, row: np.ndarray, how: str) -> None:
        prev_end = [t.f1 for t in slots[si].trks if t.f1 <= b.f0 + 2]
        gap = (b.f0 - max(prev_end)) / fps if prev_end else None
        slots[si].trks.append(b)
        alt = np.delete(row, si)
        alt = alt[alt < INF]
        margin = float(alt.min() - cost) if len(alt) else 1.0
        joins[b.id] = {"slot": int(si), "cost": round(float(cost), 3), "margin": round(margin, 3), "pass": how,
                       "gap": None if gap is None else round(float(gap), 2)}
        log.append({"tracklet": b.id, "slot": int(si), "cost": round(float(cost), 2), **({"pass": how} if how != "main" else {})})

    def run(items: list[Trk], allow_new: bool, how: str) -> list[Trk]:
        left: list[Trk] = []
        i = 0
        while i < len(items):
            j = i
            while j + 1 < len(items) and items[j + 1].f0 - items[i].f0 <= 2:
                j += 1
            batch = items[i : j + 1]
            i = j + 1
            if not slots:
                slots.append(Slot([batch[0]]))
                order.append(len(order))
                joins[batch[0].id] = {"slot": 0, "cost": 0.0, "margin": 1.0, "pass": "seed"}
                batch = batch[1:]
                if not batch:
                    continue
            cost = np.vstack([costs_for(b) for b in batch])
            rows, cols = linear_sum_assignment(cost)
            assigned = set()
            for r, c in zip(rows, cols):
                if cost[r, c] <= COST_ACCEPT:
                    place(batch[r], int(c), float(cost[r, c]), cost[r], how)
                    assigned.add(r)
            for bi, b in enumerate(batch):
                if bi in assigned:
                    continue
                if allow_new and n > 0 and len(slots) < n:
                    slots.append(Slot([b]))
                    order.append(len(order))
                    joins[b.id] = {"slot": len(slots) - 1, "cost": 0.0, "margin": 1.0, "pass": "new-slot"}
                else:
                    left.append(b)
        return left

    def fill(items: list[Trk], min_len: int) -> list[Trk]:
        """A leftover may take a slot that is free during its whole interval at a looser continuity cost."""
        items = sorted(items, key=lambda t: -len(t.f))
        still: list[Trk] = []
        for b in items:
            if len(b.f) < min_len:
                still.append(b)
                continue
            row = costs_for(b)
            si = int(np.argmin(row))
            if row[si] < COST_FILL:
                place(b, si, float(row[si]), row, "fill")
            else:
                still.append(b)
        return still

    left_a = run(anchors, True, "main")
    left_a = fill(left_a, max(int(1.0 * fps), 5))
    left_s = run(shorts, False, "short")
    left_s = fill(left_s, max(int(1.0 * fps), 5))
    leftover = left_a + left_s
    _swap_margins(slots, joins, fps, sigs, hists)
    _competitor_margins(slots, leftover, joins, fps, sigs, hists)
    return slots, leftover, fi, {"assignments": log, "seedTracklets": [t.id for t in seeds], "joins": joins}


SWAP_WINDOW_SEC = 2.0
COMPETITOR_OVERLAP_SEC = 1.0


def _competitor_margins(slots: list[Slot], leftover: list[Trk], joins: dict[str, dict], fps: float, sigs: dict, hists: dict) -> None:
    """A leftover tracklet that is on stage at the same time as a placed one and would have continued the same
    slot almost as well (a foreground staff member vs the 7th dancer, a ghost track) makes the join ambiguous:
    margin = cost(a -> competitor) - cost(a -> chosen)."""
    for s in slots:
        chain = sorted(s.trks, key=lambda t: t.f0)
        for a, b in zip(chain[:-1], chain[1:]):
            j = joins.get(b.id)
            if j is None:
                continue
            cb = pair_cost(a, b, fps, sigs[a.id], sigs[b.id], hists[a.id], hists[b.id])
            for L in leftover:
                if L.id not in sigs or a.f1 > L.f0 + max(2, int(OVERLAP_SEC * fps)):
                    continue
                ov = min(b.f1, L.f1) - max(b.f0, L.f0)
                if ov < COMPETITOR_OVERLAP_SEC * fps:
                    continue
                m = pair_cost(a, L, fps, sigs[a.id], sigs[L.id], hists[a.id], hists[L.id]) - cb
                j["margin"] = round(min(j["margin"], m), 3)


def _swap_margins(slots: list[Slot], joins: dict[str, dict], fps: float, sigs: dict, hists: dict) -> None:
    """Pairwise ambiguity: two slots that took a new tracklet within SWAP_WINDOW_SEC of each other could have
    exchanged them. margin = cost(swapped) - cost(chosen) (<= 0.3 means a near tie); lowers both joins' margin.
    This is what a re-entering group (formation change, blackout) looks like: every pair is a near tie."""
    prev: dict[str, tuple[Trk, int]] = {}
    for si, s in enumerate(slots):
        chain = sorted(s.trks, key=lambda t: t.f0)
        for a, b in zip(chain[:-1], chain[1:]):
            prev[b.id] = (a, si)
    byid = {t.id: t for s in slots for t in s.trks}
    ids = sorted(prev, key=lambda k: byid[k].f0)
    tol = max(2, int(OVERLAP_SEC * fps))
    for x, b1 in enumerate(ids):
        for b2 in ids[x + 1 :]:
            B1, B2 = byid[b1], byid[b2]
            if (B2.f0 - B1.f0) / fps > SWAP_WINDOW_SEC:
                break
            (a1, s1), (a2, s2) = prev[b1], prev[b2]
            if s1 == s2 or a1.f1 > B2.f0 + tol or a2.f1 > B1.f0 + tol:
                continue
            cur = pair_cost(a1, B1, fps, sigs[a1.id], sigs[b1], hists[a1.id], hists[b1]) + pair_cost(a2, B2, fps, sigs[a2.id], sigs[b2], hists[a2.id], hists[b2])
            alt = pair_cost(a1, B2, fps, sigs[a1.id], sigs[b2], hists[a1.id], hists[b2]) + pair_cost(a2, B1, fps, sigs[a2.id], sigs[b1], hists[a2.id], hists[b1])
            m = alt - cur
            for k in (b1, b2):
                joins[k]["margin"] = round(min(joins[k]["margin"], m), 3)


# ------------------------------------------------------------------ labelling + overrides
@dataclass
class Person:
    id: str
    src: str  # source tracklet id
    kp: np.ndarray  # (17,3) normalised
    box: np.ndarray  # (4,)
    occluded: bool = False
    interpolated: bool = False
    id_conf: float = 1.0  # heuristic 0-1 "is this really member <id>" (stitch ambiguity, crossings); not a probability
    id_why: str = ""


@dataclass
class Identity:
    frames: list[dict[str, Person]]
    members: list[dict]
    info: dict


def _label_frames(n_frames: int, assignment: list[tuple[str, Trk]], tconf: dict[str, tuple[float, str]] | None = None, fps: float = 15.0) -> list[dict[str, Person]]:
    frames: list[dict[str, Person]] = [dict() for _ in range(n_frames)]
    for label, t in assignment:
        conf, why = (tconf or {}).get(t.id, (1.0, ""))
        for r, fi in enumerate(t.f):
            # the doubt is about the hand-over (is this the same person as the slot's previous tracklet?):
            # it holds right after the join and fades; deep inside a tracklet the label is as good as the tracker
            tau = (int(fi) - t.f0) / fps
            f = conf if tau < JOIN_HOLD_SEC else conf + (1.0 - conf) * min((tau - JOIN_HOLD_SEC) / JOIN_RAMP_SEC, 1.0)
            p = Person(id=label, src=t.id, kp=t.kp[r].copy(), box=t.box[r].copy(), id_conf=f, id_why=why if f < 1.0 else "")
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
                p.id_conf, p.id_why = 1.0, ""  # the user decided
                frames[fi][sp["newId"]] = p
    for pair in overrides.get("merge", []) or []:
        src, dst = pair[0], pair[1]
        for fr in frames:
            movers = [k for k, p in fr.items() if (k == src or p.src == src) and k != dst]
            for k in movers:
                p = fr.pop(k)
                p.id = dst
                p.id_conf, p.id_why = 1.0, ""  # the user decided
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
                    frames[a + g][pid] = Person(id=pid, src=pa.src, kp=kp, box=box, interpolated=True,
                                                id_conf=min(pa.id_conf, pb.id_conf), id_why=pa.id_why or pb.id_why)
                    filled += 1
    return filled


def _swap_kp_lr(kp: np.ndarray) -> np.ndarray:
    """Return a copy of (17, 3) keypoints with all COCO bilateral L/R joints swapped."""
    out = kp.copy()
    for a, b in COCO_LR_PAIRS:
        out[a], out[b] = kp[b].copy(), kp[a].copy()
    return out


def _member_body_scales(kps: list[np.ndarray]) -> tuple[float, float, float]:
    """Estimate (frontal shoulder width, frontal hip width, torso length) for a member."""
    arr = np.stack(kps)
    ok_sho = (arr[:, L_SHO, 2] >= 0.3) & (arr[:, R_SHO, 2] >= 0.3)
    w_front = float(np.percentile(np.abs(arr[ok_sho, L_SHO, 0] - arr[ok_sho, R_SHO, 0]), 90)) if ok_sho.sum() >= 3 else 0.02
    w_front = max(w_front, 1e-4)

    ok_hip = (arr[:, L_HIP, 2] >= 0.3) & (arr[:, R_HIP, 2] >= 0.3)
    h_front = float(np.percentile(np.abs(arr[ok_hip, L_HIP, 0] - arr[ok_hip, R_HIP, 0]), 90)) if ok_hip.sum() >= 3 else 0.55 * w_front
    h_front = max(h_front, 1e-4)

    ok_tor = ok_sho & ok_hip
    if ok_tor.any():
        sm = (arr[ok_tor, L_SHO, :2] + arr[ok_tor, R_SHO, :2]) / 2.0
        hm = (arr[ok_tor, L_HIP, :2] + arr[ok_tor, R_HIP, :2]) / 2.0
        torso = float(np.median(np.linalg.norm(sm - hm, axis=1)))
    else:
        torso = 2.0 * w_front
    return w_front, h_front, max(torso, w_front, 1e-4)


def _split_orientation_segments(frames: list[dict[str, Person]], indices: list[int], pid: str, max_gap: int) -> list[list[int]]:
    """Split a member's frame list into kinematically contiguous segments."""
    if not indices:
        return []
    segs: list[list[int]] = [[indices[0]]]
    for prev_i, cur_i in zip(indices[:-1], indices[1:]):
        gap = cur_i - prev_i
        pa, pb = frames[prev_i][pid], frames[cur_i][pid]
        ca = np.array([(pa.box[0] + pa.box[2]) / 2.0, (pa.box[1] + pa.box[3]) / 2.0])
        cb = np.array([(pb.box[0] + pb.box[2]) / 2.0, (pb.box[1] + pb.box[3]) / 2.0])
        bh = max(float(pa.box[3] - pa.box[1]), float(pb.box[3] - pb.box[1]), 1e-4)
        jump = float(np.linalg.norm(cb - ca)) > 0.85 * bh * max(gap ** 0.5, 1.0)
        if gap > max_gap or jump:
            segs.append([cur_i])
        else:
            segs[-1].append(cur_i)
    return segs


def resolve_orientation_continuity(frames: list[dict[str, Person]], fps: float) -> int:
    """Resolve transient L/R body-orientation flips along each track via global Viterbi DP.

    Models binary state per frame (0=keep raw keypoints, 1=swap COCO bilateral L/R pairs).
    Heavily penalizes instantaneous wide-shoulder L<->R reversals and limb teleports across
    short gaps, while allowing genuine slow turns through narrow profile (|sho_dx| < 0.35*w_front)
    with zero reversal penalty so sustained back-facing sequences stay intact.
    Returns total number of frames swapped.
    """
    max_seg_gap = max(4, int(round(0.45 * fps)))
    max_trans_gap = max(3, int(round(0.25 * fps)))
    flipped_total = 0

    for pid in sorted({k for fr in frames for k in fr if k.startswith("m")}):
        indices = [i for i, fr in enumerate(frames) if pid in fr]
        if len(indices) < 3:
            continue
        w_front, h_front, torso = _member_body_scales([frames[i][pid].kp for i in indices])
        segs = _split_orientation_segments(frames, indices, pid, max_seg_gap)

        def emission(p: Person, kp_s: np.ndarray, state: int) -> float:
            cost = 0.0 if state == 0 else (0.25 if p.interpolated else 0.65)
            sho_ok = kp_s[L_SHO, 2] >= 0.3 and kp_s[R_SHO, 2] >= 0.3
            hip_ok = kp_s[L_HIP, 2] >= 0.3 and kp_s[R_HIP, 2] >= 0.3
            sdx = float(kp_s[L_SHO, 0] - kp_s[R_SHO, 0])
            hdx = float(kp_s[L_HIP, 0] - kp_s[R_HIP, 0])
            if sho_ok and hip_ok and abs(sdx) >= 0.30 * w_front and abs(hdx) >= 0.25 * h_front:
                if (sdx > 0) != (hdx > 0):
                    cost += 0.45
            # High-confidence upright face with matching eye order modestly anchors front-facing shoulders.
            if (
                sho_ok
                and min(kp_s[NOSE, 2], kp_s[L_EYE, 2], kp_s[R_EYE, 2]) >= 0.65
                and abs(float(kp_s[L_EYE, 0] - kp_s[R_EYE, 0])) >= 0.12 * w_front
            ):
                sho_mid_y = float((kp_s[L_SHO, 1] + kp_s[R_SHO, 1]) / 2.0)
                if kp_s[NOSE, 1] <= sho_mid_y + 0.10 * torso:
                    if kp_s[L_EYE, 0] > kp_s[R_EYE, 0] and sdx < -0.25 * w_front:
                        cost += 1.2
            return cost

        def transition(kp_a: np.ndarray, kp_b: np.ndarray, dt: int) -> float:
            if dt > max_trans_gap:
                return 0.0
            cost = 0.0
            inv_sq = dt ** -0.5
            if (kp_a[L_SHO, 2] >= 0.3 and kp_a[R_SHO, 2] >= 0.3
                    and kp_b[L_SHO, 2] >= 0.3 and kp_b[R_SHO, 2] >= 0.3):
                ua = float(kp_a[L_SHO, 0] - kp_a[R_SHO, 0]) / w_front
                ub = float(kp_b[L_SHO, 0] - kp_b[R_SHO, 0]) / w_front
                if (ua > 0) != (ub > 0):
                    alpha = float(np.clip((min(abs(ua), abs(ub)) - 0.35) / 0.20, 0.0, 1.0))
                    cost += 6.5 * inv_sq * alpha
            if (kp_a[L_HIP, 2] >= 0.3 and kp_a[R_HIP, 2] >= 0.3
                    and kp_b[L_HIP, 2] >= 0.3 and kp_b[R_HIP, 2] >= 0.3):
                va = float(kp_a[L_HIP, 0] - kp_a[R_HIP, 0]) / h_front
                vb = float(kp_b[L_HIP, 0] - kp_b[R_HIP, 0]) / h_front
                if (va > 0) != (vb > 0):
                    beta = float(np.clip((min(abs(va), abs(vb)) - 0.38) / 0.22, 0.0, 1.0))
                    cost += 2.0 * inv_sq * beta
            if dt <= 2:
                disps = []
                for j in _BILATERAL_BODY:
                    if kp_a[j, 2] >= 0.3 and kp_b[j, 2] >= 0.3:
                        disps.append(float(np.linalg.norm(kp_b[j, :2] - kp_a[j, :2])) / torso)
                if disps:
                    cost += (1.5 / dt) * min(float(np.mean(disps)), 2.0)
            return cost

        for seg in segs:
            m = len(seg)
            if m < 3:
                continue
            states = [(frames[fi][pid].kp, _swap_kp_lr(frames[fi][pid].kp)) for fi in seg]
            emis = np.array([[emission(frames[fi][pid], states[k][s], s) for s in (0, 1)] for k, fi in enumerate(seg)], dtype=float)
            dp = np.zeros((m, 2), dtype=float)
            bp = np.zeros((m, 2), dtype=int)
            dp[0] = emis[0]
            trans_cache: list[np.ndarray] = []
            for k in range(1, m):
                dt = seg[k] - seg[k - 1]
                mat = np.array([[transition(states[k - 1][sp], states[k][sc], dt) for sc in (0, 1)] for sp in (0, 1)], dtype=float)
                trans_cache.append(mat)
                for sc in (0, 1):
                    c0 = dp[k - 1, 0] + mat[0, sc]
                    c1 = dp[k - 1, 1] + mat[1, sc]
                    if c1 < c0:
                        dp[k, sc] = c1 + emis[k, sc]
                        bp[k, sc] = 1
                    else:
                        dp[k, sc] = c0 + emis[k, sc]
                        bp[k, sc] = 0

            path = [0] * m
            path[-1] = int(np.argmin(dp[-1]))
            for k in range(m - 1, 0, -1):
                path[k - 1] = bp[k, path[k]]

            # Only commit contiguous state-1 runs that yield a clear continuity gain (>= 1.5).
            k = 0
            while k < m:
                if path[k] != 1:
                    k += 1
                    continue
                j = k
                while j + 1 < m and path[j + 1] == 1:
                    j += 1
                cost_keep = float(emis[k : j + 1, 0].sum())
                cost_swap = float(emis[k : j + 1, 1].sum())
                for t in range(k + 1, j + 1):
                    cost_keep += float(trans_cache[t - 1][0, 0])
                    cost_swap += float(trans_cache[t - 1][1, 1])
                if k > 0:
                    sp = path[k - 1]
                    cost_keep += float(trans_cache[k - 1][sp, 0])
                    cost_swap += float(trans_cache[k - 1][sp, 1])
                if j + 1 < m:
                    sn = path[j + 1]
                    cost_keep += float(trans_cache[j][0, sn])
                    cost_swap += float(trans_cache[j][1, sn])
                if cost_keep - cost_swap >= 1.5:
                    for t in range(k, j + 1):
                        fi = seg[t]
                        frames[fi][pid].kp = states[t][1]
                        flipped_total += 1
                k = j + 1
    return flipped_total


def suppress_brief_side_ambiguity(frames: list[dict[str, Person]], fps: float) -> int:
    """Abstain on brief bilateral label reversals, without choosing anatomical sides.

    A stable surrounding pose can identify a discontinuity but cannot establish
    which side labels are correct. Zero limb confidence excludes these samples
    from confident-joint smoothing and downstream pose scoring; retain raw xy.
    Only 1–2 confident, same-track samples with two stable shoulder anchors on
    either side qualify. Sustained turns, crossings and missing data are left alone.
    """
    arm = np.arange(L_SHO, R_WRI + 1)
    swap = np.array([R_SHO, L_SHO, R_ELB, L_ELB, R_WRI, L_WRI])
    count = 0
    for pid in sorted({k for fr in frames for k in fr if k.startswith("m")}):
        original = {i: fr[pid].kp.copy() for i, fr in enumerate(frames) if pid in fr}
        last = -1
        for start in range(2, len(frames) - 2):
            if start <= last:
                continue
            for length in range(1, min(2, int(fps * .15)) + 1):
                stop = start + length
                indices = list(range(start - 2, stop + 2))
                if any(i not in original for i in indices):
                    continue
                people = [frames[i][pid] for i in indices]
                if any(p.interpolated or p.src != people[0].src for p in people):
                    continue
                if any(not np.isfinite(original[i][arm]).all() for i in indices):
                    continue
                a, b = original[start - 1], original[stop]
                scale = min(np.linalg.norm(q[L_SHO, :2] - q[R_SHO, :2]) for q in (a, b))
                if scale < .005 or min(a[arm, 2].min(), b[arm, 2].min()) < .6:
                    continue
                anchors = [original[i] for i in (start - 2, start - 1, stop, stop + 1)]
                if any(q[arm[:2], 2].min() < .6 or
                       np.linalg.norm(q[arm[:2], :2] - a[arm[:2], :2], axis=1).max() > scale * .45
                       for q in anchors):
                    continue
                good = True
                for i in range(start, stop):
                    q = original[i]
                    if q[arm, 2].min() < .6:
                        good = False
                        break
                    for ref in (a, b):
                        flipped = np.linalg.norm(q[swap, :2] - ref[arm, :2], axis=1)
                        unchanged = np.linalg.norm(q[arm, :2] - ref[arm, :2], axis=1)
                        if flipped.max() > scale * .65 or np.any(flipped * 3 >= unchanged):
                            good = False
                            break
                    if not good:
                        break
                if good:
                    for i in range(start, stop):
                        frames[i][pid].kp[L_SHO:R_ANK + 1, 2] = 0
                    count += length
                    last = stop - 1
                    break
    return count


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


def join_confidence(j: dict) -> tuple[float, str]:
    """Heuristic confidence that a tracklet belongs to the slot it was stitched into.

    From the continuity cost (low = same place/size/shape/colour as the slot's previous tracklet) and the
    margin to the next-best slot (a tie means the two members could be swapped). Seeds are 1 by definition.
    Not a calibrated probability.
    """
    if j.get("pass") in ("seed", "new-slot"):
        return 1.0, ""
    c_cost = float(np.clip((3.0 - j["cost"]) / 2.2, 0.0, 1.0))
    c_margin = float(np.clip(j["margin"] / 0.5, 0.0, 1.0))
    conf = 0.5 * c_cost + 0.5 * c_margin
    if conf >= 0.5:
        return round(conf, 3), ""
    if j["margin"] < 0.15:
        why = "ambiguous-stitch"
    elif (j.get("gap") or 0.0) > 8.0:
        why = "long-gap"
    else:
        why = "weak-continuity"
    return round(conf, 3), why


CROSS_IOU = 0.3
CROSS_CONF = 0.45
CROSS_RAMP_SEC = 1.0
CROSS_MIN_SEC = 1.0  # a brief overlap is not worth a flag; a sustained one (lift, huddle) is
JOIN_HOLD_SEC = 1.0
JOIN_RAMP_SEC = 1.0


def apply_crossing_confidence(frames: list[dict[str, Person]], fps: float) -> None:
    """A member whose box overlaps another person's (crossing, lift, huddle) may be swapped by the tracker:
    confidence drops to CROSS_CONF while overlapping and recovers linearly over CROSS_RAMP_SEC after."""
    last_cross: dict[str, int] = {}
    ramp = max(int(CROSS_RAMP_SEC * fps), 1)
    for fi, fr in enumerate(frames):
        for k, p in fr.items():
            if not k.startswith("m"):
                continue
            over = any(_iou(p.box, q.box) >= CROSS_IOU for kk, q in fr.items() if kk != k)
            if over:
                last_cross[k] = fi
                f = CROSS_CONF
            elif k in last_cross and fi - last_cross[k] <= ramp:
                f = CROSS_CONF + (1.0 - CROSS_CONF) * (fi - last_cross[k]) / ramp
            else:
                continue
            if f < p.id_conf:
                p.id_conf = f
                p.id_why = "crossing" if over or not p.id_why else p.id_why


ID_UNCERTAIN_THR = 0.5


def uncertain_spans(frames: list[dict[str, Person]], times: list[float], fps: float,
                    thr: float = ID_UNCERTAIN_THR, min_dur: float = 0.5) -> list[dict]:
    """Per-member spans where `id_conf < thr` for at least `min_dur` seconds (kc-analysis-v3 events.idUncertain).

    Runs separated by <= 2 absent/confident samples are merged. `reason` is the cause of the lowest confidence.
    """
    ids = sorted({k for fr in frames for k in fr if k.startswith("m")}, key=lambda s: int(s[1:]))
    n = len(frames)
    dt = 1.0 / fps
    out = []
    for k in ids:
        conf = np.array([fr[k].id_conf if k in fr else np.nan for fr in frames])
        low = np.nan_to_num(conf, nan=1.0) < thr
        idx = np.flatnonzero(low)
        if len(idx) == 0:
            continue
        runs = []
        start = prev = int(idx[0])
        for i in idx[1:]:
            if i - prev > 3:
                runs.append((start, prev))
                start = int(i)
            prev = int(i)
        runs.append((start, prev))
        for a_, b_ in runs:
            t0, t1 = float(times[a_]), float(times[b_]) + dt
            seg = [(frames[i][k].id_conf, frames[i][k].id_why) for i in range(a_, b_ + 1) if k in frames[i] and frames[i][k].id_conf < thr]
            lo, why = min(seg, key=lambda x: x[0])
            if t1 - t0 < (CROSS_MIN_SEC if why == "crossing" else min_dur):
                continue
            out.append({"member": k, "t0": round(t0, 3), "t1": round(t1, 3), "reason": why or "low-confidence",
                        "minConfidence": round(float(lo), 2)})
    out.sort(key=lambda d: (d["t0"], d["member"]))
    return out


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
    tconf = {tid: join_confidence(j) for tid, j in sinfo["joins"].items()}
    frames = _label_frames(n_frames, assignment, tconf, fps)
    frames, rename = apply_overrides(frames, times, overrides)
    dedupe_frames(frames)
    interpolate_gaps(frames)
    orient_fixed = resolve_orientation_continuity(frames, fps)
    suppress_brief_side_ambiguity(frames, fps)
    smooth_members(frames)
    flag_occlusion(frames)
    apply_crossing_confidence(frames, fps)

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
        "orientationFixed": orient_fixed,
        "uncertain": uncertain_spans(frames, times, fps),
    }
    return Identity(frames=frames, members=mem, info=info)
