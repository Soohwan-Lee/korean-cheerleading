"""Cheer arms as a closed vocabulary, decoded per arm with an HMM over the counts.

Cheer arms have right answers (squad coaches, 2026-12-17): an arm is either STRAIGHT, pointing on the cheer grid
in the body plane (punched or circled there), or FOLDED onto the body with the hand on a fixed spot: the hip
(fist on the hip, wrist straight, elbow out), the opposite shoulder, the neck, beside / behind its own ear, beside
the opposite ear (arm over the head), over the face, at the chest. There is no half-bent elbow and no drooping
straight arm. An arm that is not extended is a hand on the hip unless it clearly touches the head or a shoulder.

A 3D estimate under wide sleeves does not see that: held straight arms read 30-50 deg bent, held shapes wobble.
So the shape is not read from angles frame by frame. Per frame and arm:
  straight evidence  P(straight) from the 3D reach (shoulder->hand over the member's own arm length), the 3D
                     elbow, and the 2D whole-body model's elbow at full image reach (sleeves fool it less)
  emissions          straight states: angle of shoulder->hand to the state's grid direction;
                     fold states: distance of the hand to the state's spot on the body (shoulder widths);
                     a TRANSIT state with a flat score takes frames that fit nothing (the arm on its way)
  decoding           Viterbi over the states with a switching cost: a shape is kept until the evidence for
                     another one outweighs the cost, so wobble does not create shapes, and a fold is not
                     confused frame by frame with the straight arm next to it
  count label        the decoded state at the count's landing frame (the nearest held state within 1 frame)

Outputs per count and arm a label of VOCAB; pair names (High V, T, hands on hips, ...) where both arms form one.

usage: python cheer_canon.py <window id> [--member N] [--compare labels.json index.json]
"""

from __future__ import annotations

import argparse
import itertools
import json
from collections import Counter
from pathlib import Path

import numpy as np

from clips import media_root, role_exempt_key, work_root
from notation import ARM, OUT, from_el_az, source_row
from pilot_eval import HAND, L_EAR, L_HIP, L_SHO, NOSE, R_EAR, R_HIP, R_SHO, body_frame, load_session, unit

# ---------------------------------------------------------------- vocabulary (outward frame: x out, y up, z fwd)

STRAIGHT = {
    "up": (90, 0), "high diagonal out": (45, 0), "T side": (0, 0), "low diagonal out": (-45, 0), "down": (-90, 0),
    "front high": (45, 90), "front": (0, 90), "front low": (-45, 90),
    "across high": (45, 180), "across": (0, 180), "across low": (-45, 180),
}
FOLDS = ("hand on hip", "hand on opposite shoulder", "hand at neck", "hand beside own ear / back of head",
         "hand beside opposite ear / back of head", "over face", "fist at chest")
TRANSIT = "moving"
VOCAB = (*STRAIGHT, *FOLDS, TRANSIT)
KO = {"up": "위로 뻗기", "high diagonal out": "위 대각", "T side": "옆 수평(T)", "low diagonal out": "아래 대각",
      "down": "아래로", "front high": "앞 위", "front": "앞으로 찌르기", "front low": "앞 아래",
      "across high": "반대쪽 위 대각 찌르기", "across": "반대쪽 수평", "across low": "반대쪽 아래 대각",
      "hand on hip": "손허리", "hand on opposite shoulder": "반대 어깨에 손", "hand at neck": "목 옆에 손",
      "hand beside own ear / back of head": "귀 옆·뒤통수에 손", "hand beside opposite ear / back of head":
      "반대쪽 귀 옆에 손(머리 위로)", "over face": "얼굴 감싸기", "fist at chest": "가슴 앞 주먹", TRANSIT: "이동 중"}
PAIRS = {("high diagonal out", "high diagonal out"): "High V", ("low diagonal out", "low diagonal out"): "Low V",
         ("T side", "T side"): "T", ("up", "up"): "Touchdown", ("hand on hip", "hand on hip"): "Hands on hips",
         ("high diagonal out", "low diagonal out"): "Diagonal", ("low diagonal out", "high diagonal out"): "Diagonal",
         ("hand beside own ear / back of head", "hand beside own ear / back of head"): "Hands behind head",
         ("front", "front"): "Punch front (both)", ("down", "down"): "Arms down"}

# ---------------------------------------------------------------- model constants

SIGMA_DIR = 22.0  # deg: spread of a held straight arm around its grid direction (3D wobble on holds is 15-30)
SIGMA_SPOT = 0.45  # shoulder widths: spread of the hand around a fold's spot
HIP_PRIOR = np.log(6.0)  # not extended and not clearly elsewhere -> hand on hip
FOLD_PRIOR = 0.0  # the other folds
# Note (clip-54 centre, AI labels): SAM 3D Body pulls straight arms towards horizontal. Arms labelled up / high
# diagonal / T / low diagonal / down measured 49 / 26 / -2 / -38 / -54 deg (median shoulder->hand elevation).
# Mapping the elevation back did not raise agreement (0.724 -> 0.651..0.703): the classes overlap by noise more
# than by bias. Canonical playback puts every hold exactly on its grid direction anyway.
OFF_PLANE = np.log(0.2)  # front / across: real, but monocular depth noise fakes them
TRANSIT_LL = -3.2  # flat score of the transit state (an arm ~2.5 sigma from everything)
SWITCH = np.log(0.04)  # cost of changing from one held shape to another
TO_TRANSIT = np.log(0.25)  # leaving / entering a hold through the transit state is cheaper
REACH_MID, REACH_W = 0.78, 0.05
# A dancer turned side-on (shoulder line this far into depth, as a share of its length) hides the far arm behind
# the body; the 3D model then guesses it hanging straight. Such an arm is only "probably straight" at most.
SIDE_ON, OCC_P_STR = 0.6, 0.5
USE_OCC = True
# "carry": while the far arm is hidden its estimate is not evidence at all - the decoder carries the shape seen
# before the turn through the hidden stretch (hip before and hip after -> hip all along), like a viewer would.
# "cap": the hidden arm is only "probably straight". "both": cap, and carry when the hidden arm is not raised.
# "bridge": cap, then after decoding, a hidden stretch whose shape is the same just before and just after it takes
# that shape all along (hip before the turn and hip after it -> hip in between); a change stays as decoded.
OCC_MODE = "cap"  # "bridge" tested: tutorials 0.748 -> 0.741, clip-54 equal (hidden arms often really move)
BRIDGE_MAX_S = 2.0  # longer hidden stretches are not bridged (the dancer may really have done something)
MAX_GAP_COUNTS = 2  # an unobserved gap of at most this many counts keeps a held shape when both sides agree
HOLD_FREE, SIGMA_SPEED = 200.0, 140.0  # deg/s: wobble of a held arm costs nothing up to HOLD_FREE
MISSING_SPOT_LL = TRANSIT_LL - 2.0  # penalty when a state's body spot (nose/ear/...) is NaN on an ok frame
CANON_VERSION = 3  # v3: NaN-safe emissions, all observed held-shape scores, time-based score window
SCORE_WIN_S = 0.14  # seconds on each side of the landing frame when averaging held-shape emissions (±2 @ 15 fps, ±4 @ 30 fps)
# Defaults chosen by grid search against AI (Gemini) labels of clip-54's centre dancer (118 counts): exact-label
# agreement 0.724 on 192 arms (0.578 before tuning). That is one dancer and an AI viewer, not ground truth.


def _frame(k3m: np.ndarray) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """Body-frame positions relative to the shoulder centre, in shoulder widths. Returns (P, R, sw)."""
    R = body_frame(k3m)
    c = (k3m[:, L_SHO] + k3m[:, R_SHO]) / 2
    sw = np.linalg.norm(k3m[:, L_SHO] - k3m[:, R_SHO], axis=-1)
    P = np.einsum("fij,fkj->fki", R, k3m - c[:, None]) / sw[:, None, None]
    return P, R, sw


def smooth_track_safe(x: np.ndarray) -> np.ndarray:
    from notation import smooth_track
    return smooth_track(x, 5) if np.isfinite(x).all(-1).sum() >= 7 else x


def spots(P: np.ndarray, side: str) -> dict[str, np.ndarray]:
    """Where the hand of `side` sits in each fold, per frame (outward frame of that arm, shoulder widths)."""
    mir = OUT if side == "R" else np.ones(3)
    own_hip = L_HIP if side == "L" else R_HIP
    own_ear, other_ear = (L_EAR, R_EAR) if side == "L" else (R_EAR, L_EAR)
    other_sho = R_SHO if side == "L" else L_SHO
    p = P * mir
    return {
        "hand on hip": p[:, own_hip] + np.array([0.25, 0.25, 0.0]),  # fist on the waist above the hip joint
        "hand on opposite shoulder": p[:, other_sho] + np.array([0.0, 0.0, 0.25]),
        "hand at neck": np.broadcast_to([0.0, 0.3, 0.1], p[:, own_hip].shape),
        "hand beside own ear / back of head": p[:, own_ear] + np.array([0.1, 0.0, -0.15]),
        "hand beside opposite ear / back of head": p[:, other_ear] + np.array([-0.1, 0.0, -0.15]),
        "over face": p[:, NOSE] + np.array([0.0, 0.0, 0.3]),
        "fist at chest": np.broadcast_to([0.0, -0.5, 0.45], p[:, own_hip].shape),
    }


USE_2D = False  # image-plane evidence (below): no gain against AI labels on clip-54 (0.66-0.72 vs 0.724 without), off
USE_2D_ANGLE, USE_2D_FOLD, USE_2D_REACH = True, True, True
REACH2D_FOLD = 0.55  # 2D reach (share of the arm's full image reach) below which a frontal arm is folded
FRONTAL = 0.45  # 2D shoulder width over 2D torso height above which the dancer faces the camera enough


def member_2d(S: dict, m: int) -> np.ndarray | None:
    """The member's 2D whole-body keypoints (F, 25, 3: x, y, score), same track stitching as the 3D."""
    if "_rtmw_kp" not in S:
        p = S["d"] / "pose_rtmw-x.npz"
        if not p.exists():
            S["_rtmw_kp"] = None
        else:
            z = np.load(p)
            if "tids" in z.files and [int(x) for x in z["tids"]] != [int(x) for x in S["tids"]]:
                S["_rtmw_kp"] = None
            else:
                S["_rtmw_kp"] = z["kp"]
    kr = S["_rtmw_kp"]
    if kr is None:
        return None
    k2 = np.full((kr.shape[0], 25, 3), np.nan, np.float32)
    pieces = S.get("member_pieces")
    if pieces is not None:
        for c, fr in pieces[m]:
            if not fr:
                continue
            idx = np.fromiter(fr, dtype=np.intp, count=len(fr))
            has = ~np.isnan(kr[idx, c, 0, 0])
            k2[idx[has]] = kr[idx[has], c, :25]
    else:
        for c in S["member_cols"][m]:
            has = ~np.isnan(kr[:, c, 0, 0])
            k2[has] = kr[has, c, :25]
    return k2


def evidence_2d(k2: np.ndarray, side: str) -> dict:
    """Image-plane view of one arm when the dancer faces the camera: hand position against 2D body spots and
    the straight-arm angle in the image (for a frontal dancer the body plane IS the image plane, without the
    depth guess of the 3D model), in 2D shoulder widths, x outward, y up."""
    xy = k2[..., :2].astype(float)
    xy[k2[..., 2] < 0.3] = np.nan
    c = (xy[:, L_SHO] + xy[:, R_SHO]) / 2
    hip = (xy[:, L_HIP] + xy[:, R_HIP]) / 2
    sw = np.linalg.norm(xy[:, L_SHO] - xy[:, R_SHO], axis=-1)
    up = c - hip
    th = np.linalg.norm(up, axis=-1)
    up = up / th[:, None]
    ex = xy[:, L_SHO] - xy[:, R_SHO]
    ex = ex - (ex * up).sum(-1, keepdims=True) * up
    ex = ex / np.linalg.norm(ex, axis=-1, keepdims=True)
    sgn = 1.0 if side == "L" else -1.0

    def q(p):
        v = p - c
        return np.stack([sgn * (v * ex).sum(-1), (v * up).sum(-1)], -1) / sw[:, None]
    s_, _, w = ARM[side]
    hand = q(np.nanmean(xy[:, HAND[w]], axis=1))
    hand = np.where(np.isnan(hand), q(xy[:, w]), hand)
    own_hip, own_ear, oth_ear = (L_HIP, L_EAR, R_EAR) if side == "L" else (R_HIP, R_EAR, L_EAR)
    oth_sho = R_SHO if side == "L" else L_SHO
    z = np.zeros_like(hand)
    sp = {"hand on hip": q(xy[:, own_hip]) + [0.25, 0.25], "hand on opposite shoulder": q(xy[:, oth_sho]),
          "hand at neck": z + [0.0, 0.3], "hand beside own ear / back of head": q(xy[:, own_ear]) + [0.1, 0.0],
          "hand beside opposite ear / back of head": q(xy[:, oth_ear]) + [-0.1, 0.0], "over face": q(xy[:, NOSE]),
          "fist at chest": z + [0.0, -0.5]}
    sho = q(xy[:, s_])
    arm = hand - sho
    L = np.nanpercentile(np.linalg.norm(arm, axis=-1), 90)  # full reach in the image
    return {"frontal": (sw / th > FRONTAL) & np.isfinite(hand).all(-1), "hand": hand, "spots": sp,
            "dir": arm / np.linalg.norm(arm, axis=-1, keepdims=True), "reach": np.linalg.norm(arm, axis=-1) / L}


def arm_evidence(S: dict, m: int) -> dict:
    """Per arm, per frame: hand position, shoulder->hand direction (outward frame), P(straight)."""
    k3m = S["k3"][:, m]
    P, _, _ = _frame(k3m)
    k2 = member_2d(S, m) if USE_2D else None
    out = {}
    for j, side in enumerate("LR"):
        s, e, w = ARM[side]
        mir = OUT if side == "R" else np.ones(3)
        hand = np.nanmean(P[:, HAND[w]], axis=1)
        hand = np.where(np.isnan(hand), P[:, w], hand)  # the wrist when the hand points are missing
        ua = np.linalg.norm(P[:, e] - P[:, s], axis=-1)
        fa = np.linalg.norm(P[:, w] - P[:, e], axis=-1)
        L = np.nanmedian(ua) + np.nanmedian(fa)  # the member's own arm length
        reach = np.linalg.norm(P[:, w] - P[:, s], axis=-1) / L
        p_str = 1 / (1 + np.exp(-(reach - REACH_MID) / REACH_W))
        if S.get("elbow2d") is not None and S.get("reach2d") is not None:
            bend2 = 180 - S["elbow2d"][:, m, j]
            seen = (bend2 < 25) & (S["reach2d"][:, m, j] >= 0.8)
            p_str = np.where(seen, np.maximum(p_str, 0.9), p_str)
        from notation import ang_speed, smooth_dirs
        d = unit((P[:, w] - P[:, s]) * mir)
        hand_sp = np.linalg.norm(np.gradient(smooth_track_safe(hand * mir), axis=0), axis=-1) * S["fps"]
        speed = np.fmax(ang_speed(smooth_dirs(d), S["fps"]), np.degrees(hand_sp / 1.6))
        e2 = evidence_2d(k2, side) if k2 is not None else None
        if e2 is not None and USE_2D_REACH:
            # clearly short in the image while the 3D arm does not point at the camera: folded
            short = e2["frontal"] & (e2["reach"] < REACH2D_FOLD) & (np.abs(d[:, 2]) < 0.6)
            p_str = np.where(short, np.minimum(p_str, 0.25), p_str)
        if USE_OCC:
            other = ARM["R" if side == "L" else "L"][0]
            sho = k3m[:, other] - k3m[:, s]  # camera frame: z grows away from the camera
            far = sho[:, 2] / np.maximum(np.linalg.norm(sho, axis=-1), 1e-6) < -SIDE_ON  # this shoulder is the far one
            if OCC_MODE in ("cap", "both", "bridge"):
                p_str = np.where(far, np.minimum(p_str, OCC_P_STR), p_str)
        else:
            far = np.zeros(len(P), bool)
        out[side] = {"hand": hand * mir, "dir": d, "p_str": np.clip(p_str, 0.02, 0.98), "speed": speed,
                     "spots": spots(P, side), "ok": np.isfinite(hand).all(-1) & np.isfinite(reach), "e2": e2,
                     "hidden": far}
        if USE_OCC and OCC_MODE in ("carry", "both"):
            hidden = far if OCC_MODE == "carry" else far & (P[:, w, 1] < P[:, s, 1])  # "both": a raised arm stays visible
            out[side]["ok"] = out[side]["ok"] & ~hidden
    return out


def emissions(ev: dict, *, keep_nan: bool = False) -> np.ndarray:
    """(F, len(VOCAB)) log scores of one arm.

    On `ev["ok"]` frames where a fold's body spot (e.g. nose or ear) is NaN, that state is unobserved:
    with `keep_nan=False` (default, for Viterbi) it gets `MISSING_SPOT_LL` (below `TRANSIT_LL`) so it
    can never win; with `keep_nan=True` (for per-count score averaging) NaN is kept so only observed
    frames contribute.
    """
    F = len(ev["dir"])
    ll = np.zeros((F, len(VOCAB)))
    for i, (_, (el, az)) in enumerate(STRAIGHT.items()):
        d = from_el_az(el, az)
        a = np.degrees(np.arccos(np.clip(ev["dir"] @ d, -1, 1)))
        e2 = ev.get("e2")
        if e2 is not None and USE_2D_ANGLE and az == 0:  # body-plane shape of a frontal dancer: the image angle decides
            a2 = np.degrees(np.arccos(np.clip(e2["dir"] @ np.array([np.cos(np.radians(el)), np.sin(np.radians(el))]), -1, 1)))
            a = np.where(e2["frontal"] & np.isfinite(a2), a2, a)
        ll[:, i] = np.log(ev["p_str"]) - 0.5 * (a / SIGMA_DIR) ** 2 + (OFF_PLANE if az else 0.0)
    n0 = len(STRAIGHT)
    for i, name in enumerate(FOLDS):
        dist = np.linalg.norm(ev["hand"] - ev["spots"][name], axis=-1)
        e2 = ev.get("e2")
        if e2 is not None and USE_2D_FOLD:  # a fold seen in either view counts (the 3D model misses folds by the head)
            d2 = np.linalg.norm(e2["hand"] - e2["spots"][name], axis=-1)
            dist = np.where(e2["frontal"] & np.isfinite(d2), np.fmin(dist, d2), dist)
        ll[:, n0 + i] = np.log(1 - ev["p_str"]) - 0.5 * (dist / SIGMA_SPOT) ** 2
        ll[:, n0 + i] += HIP_PRIOR if name == "hand on hip" else FOLD_PRIOR
    # a held arm is still: the faster the arm moves, the less a hold explains the frame
    sp = np.nan_to_num(ev["speed"], nan=0.0)
    ll[:, :-1] -= 0.5 * (np.maximum(sp - HOLD_FREE, 0) / SIGMA_SPEED)[:, None] ** 2
    ll[:, -1] = TRANSIT_LL
    ll[~ev["ok"]] = 0.0  # no evidence: every state equally likely, the decoder carries the shape through
    if keep_nan:
        return ll
    return np.nan_to_num(ll, nan=MISSING_SPOT_LL)


def viterbi(ll: np.ndarray) -> np.ndarray:
    F, K = ll.shape
    T = np.full((K, K), SWITCH)
    np.fill_diagonal(T, 0.0)
    T[:, -1] = TO_TRANSIT
    T[-1, :] = TO_TRANSIT
    T[-1, -1] = 0.0
    score = ll[0].copy()
    back = np.zeros((F, K), int)
    for f in range(1, F):
        cand = score[:, None] + T
        back[f] = np.argmax(cand, axis=0)
        score = cand[back[f], np.arange(K)] + ll[f]
    path = np.zeros(F, int)
    path[-1] = int(np.argmax(score))
    for f in range(F - 1, 0, -1):
        path[f - 1] = back[f, path[f]]
    return path


def bridge_hidden(path: np.ndarray, hidden: np.ndarray, max_len: int) -> np.ndarray:
    """Fill each hidden stretch with the held shape seen on both sides of it, when both sides agree."""
    path = path.copy()
    tr = VOCAB.index(TRANSIT)
    F, f = len(path), 0
    while f < F:
        if not hidden[f]:
            f += 1
            continue
        g = f
        while g < F and hidden[g]:
            g += 1
        if g - f <= max_len:
            before = next((path[i] for i in range(f - 1, -1, -1) if path[i] != tr), None)
            after = next((path[i] for i in range(g, F) if path[i] != tr), None)
            if before is not None and before == after:
                path[f:g] = before
        f = g
    return path


def count_phases(S: dict, counts: list[dict]) -> list[str | None]:
    """Label each count as `'entrance'`, `'exit'`, or `None` from `S['active_range']`.

    Leading/trailing 8-count bars where >=50% of counts fall outside `active_range` are marked
    as `'entrance'` / `'exit'` in full so partial walk-in/walk-out bars are not graded as errors.
    """
    n = len(counts)
    n_frames = len(S["t"])
    a0, a1 = S.get("active_range", (0, n_frames))
    if a0 <= 0 and a1 >= n_frames:
        return [None] * n
    t_arr = np.asarray(S["t"], dtype=float)
    phases: list[str | None] = []
    for rec in counts:
        fi_raw = rec.get("fi")
        if fi_raw is not None:
            fi = int(fi_raw)
        elif rec.get("t") is not None and len(t_arr) > 0:
            fi = int(np.argmin(np.abs(t_arr - float(rec["t"]))))
        else:
            phases.append(rec.get("phase") if rec.get("phase") in ("entrance", "exit") else None)
            continue
        if fi < a0:
            phases.append("entrance")
        elif fi >= a1:
            phases.append("exit")
        else:
            phases.append(None)
    # Group indices by bar in chronological order
    bar_runs: list[tuple[int, list[int]]] = []
    for k, rec in enumerate(counts):
        b = int(rec["bar"])
        if bar_runs and bar_runs[-1][0] == b:
            bar_runs[-1][1].append(k)
        else:
            bar_runs.append((b, [k]))
    for _, idx in bar_runs:
        if sum(phases[k] == "entrance" for k in idx) * 2 >= len(idx):
            for k in idx:
                phases[k] = "entrance"
        else:
            break
    for _, idx in reversed(bar_runs):
        if sum(phases[k] == "exit" for k in idx) * 2 >= len(idx):
            for k in idx:
                phases[k] = "exit"
        else:
            break
    return phases


def decode_member(S: dict, m: int) -> dict:
    ev = arm_evidence(S, m)
    # evidence per second, not per frame: at a higher frame rate each frame counts for less, so the switching
    # costs (set at 15 fps) mean the same thing
    raw_ll = {side: emissions(ev[side], keep_nan=True) for side in "LR"}
    em_ll = {side: np.nan_to_num(raw_ll[side], nan=MISSING_SPOT_LL) for side in "LR"}
    em_best = {side: np.argmax(em_ll[side], axis=1) for side in "LR"}
    paths = {side: viterbi(em_ll[side] * (15.0 / S["fps"])) for side in "LR"}
    if USE_OCC and OCC_MODE == "bridge":
        for side in "LR":
            paths[side] = bridge_hidden(paths[side], ev[side]["hidden"], round(BRIDGE_MAX_S * S["fps"]))
    reach = max(1, round(0.14 * S["fps"]))
    near = [d for k in range(1, reach + 1) for d in (k, -k)]
    inside = np.where(S["beats_in"])[0]
    occluded = S["occluded"][:, m]
    counts = []
    obs = {"L": [], "R": []}
    for b in inside:
        fi = int(S["beat_idx"][b])
        rec = {"t": round(float(S["t"][fi]), 3), "bar": S["counts"][b]["bar"], "count": S["counts"][b]["count"], "fi": fi}
        lo, hi = max(0, fi - reach), min(len(occluded), fi + reach + 1)
        for side in "LR":
            ok = ev[side]["ok"]
            p = paths[side]
            if occluded[fi]:
                # Landing frame is occluded: require >=2 unmasked valid 3D frames in +-0.14 s whose per-frame
                # emissions and decoded states all agree on the same held shape, else let 2D fallback try it.
                good = [f for f in range(lo, hi) if ok[f] and not occluded[f]]
                e_set = {VOCAB[em_best[side][f]] for f in good}
                v_set = {VOCAB[p[f]] for f in good}
                if len(good) >= 2 and len(e_set) == 1 and TRANSIT not in e_set and v_set == e_set:
                    obs[side].append(True)
                    rec[side] = next(iter(e_set))
                else:
                    obs[side].append(False)
                    rec[side] = TRANSIT
            else:
                obs[side].append(bool(ok[lo:hi].any()))
                lab = VOCAB[p[fi]]
                if lab == TRANSIT:  # landing a frame early / late: the nearest held state
                    for d in near:
                        if 0 <= fi + d < len(p) and VOCAB[p[fi + d]] != TRANSIT:
                            lab = VOCAB[p[fi + d]]
                            break
                rec[side] = lab
        counts.append(rec)
    # Do not carry Viterbi held labels across missing 3D stretches; only short (<= MAX_GAP_COUNTS) occlusions
    # bounded by the same held shape on both sides may keep that shape. Masked unobserved counts with confident
    # 2D keypoints that hold a validated coarse shape (shape_2d.FILL_CLASSES) are filled from 2D and tagged.
    from shape_2d import FILL_CLASSES, classify_2d_arms, hold_label_2d

    n = len(counts)
    src: dict[str, list[str | None]] = {"L": [None] * n, "R": [None] * n}
    k2_cached: np.ndarray | None = None
    k2_loaded = False
    p2: dict[str, list[str]] = {}
    for side in "LR":
        v = obs[side]
        for k in range(n):
            if v[k] and counts[k][side] != TRANSIT:
                src[side][k] = "3d"
        i = 0
        while i < n:
            if v[i]:
                i += 1
                continue
            j = i
            while j < n and not v[j]:
                j += 1
            keep = (j - i <= MAX_GAP_COUNTS and i > 0 and j < n
                    and counts[i - 1][side] != TRANSIT and counts[i - 1][side] == counts[j][side])
            for k in range(i, j):
                if keep and counts[k][side] == counts[i - 1][side]:
                    src[side][k] = "3d"
                else:
                    counts[k][side] = TRANSIT
                    if not k2_loaded:
                        k2_cached = member_2d(S, m)
                        k2_loaded = True
                    if k2_cached is not None:
                        if side not in p2:
                            p2[side] = classify_2d_arms(k2_cached, side)
                        lab2 = hold_label_2d(p2[side], counts[k]["fi"])
                        if lab2 in FILL_CLASSES:
                            counts[k][side] = lab2
                            src[side][k] = "2d"
            i = j
    phases = count_phases(S, counts)
    held_vocab = VOCAB[:-1]  # held shapes only (exclude TRANSIT)
    n_frames = len(S["t"])
    score_win = max(1, round(SCORE_WIN_S * S["fps"]))
    for k, rec in enumerate(counts):
        if phases[k] is not None:
            rec["phase"] = phases[k]
            rec["L"] = TRANSIT
            rec["R"] = TRANSIT
            rec["pair"] = None
            rec["src"] = {"L": None, "R": None}
            rec["scores"] = {"L": {}, "R": {}}
        else:
            rec["pair"] = PAIRS.get((rec["L"], rec["R"]))
            rec["src"] = {"L": src["L"][k], "R": src["R"][k]}
            fi = rec["fi"]
            lo_e, hi_e = max(0, fi - score_win), min(n_frames, fi + score_win + 1)
            sc_rec: dict[str, dict[str, float]] = {}
            for side in "LR":
                lab = rec[side]
                if lab == TRANSIT or src[side][k] != "3d":
                    sc_rec[side] = {}
                    continue
                m_ok = ev[side]["ok"][lo_e:hi_e]
                if not m_ok.any():
                    sc_rec[side] = {}
                    continue
                sub = raw_ll[side][lo_e:hi_e, :-1][m_ok]
                has_obs = np.isfinite(sub).any(axis=0)
                if not has_obs.any():
                    sc_rec[side] = {}
                    continue
                mean_ll = np.full(len(held_vocab), np.nan, dtype=float)
                mean_ll[has_obs] = np.nanmean(sub[:, has_obs], axis=0)
                obs_idx = np.where(has_obs)[0]
                order = obs_idx[np.argsort(-mean_ll[obs_idx], kind="stable")]
                sc_rec[side] = {
                    held_vocab[int(idx)]: round(float(mean_ll[int(idx)]), 2)
                    for idx in order
                }
            rec["scores"] = sc_rec
    from leg_eval import decode_member_legs

    legs = decode_member_legs(S, m, counts)
    for rec, lg in zip(counts, legs, strict=True):
        rec["leg"] = lg["leg"]
        rec["leg_conf"] = lg["leg_conf"]
        rec["leg_low_peak"] = lg["leg_low_peak"]
        rec["leg_v"] = lg["leg_v"]
    return {"paths": {s: [VOCAB[i] for i in paths[s]] for s in "LR"}, "counts": counts}


# ---------------------------------------------------------------- canonical playback (library / generation)

# where the elbow points in each fold (outward frame): out and a little back on the hip, down-out for folds in
# front of the body, out-up beside the own head, up when the arm goes over the head to the other ear
POLE = {"hand on hip": (1.0, 0.0, -0.35), "hand on opposite shoulder": (0.5, -1.0, 0.3), "hand at neck": (0.7, -0.8, 0.3),
        "hand beside own ear / back of head": (1.0, 0.5, 0.0), "hand beside opposite ear / back of head": (0.4, 1.0, 0.0),
        "over face": (0.6, -0.8, 0.4), "fist at chest": (0.6, -1.0, 0.2)}
MIN_HOLD_S = 0.12  # a decoded shape shorter than this is a pass, not a hold
IN_PLANE = 0.0  # heading of the body plane


def two_bone(sho: np.ndarray, tgt: np.ndarray, a: float, b: float, pole: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    """(u, f) unit directions of an arm whose hand reaches tgt from sho (per frame), elbow towards pole."""
    v = tgt - sho
    d = np.clip(np.linalg.norm(v, axis=-1), abs(a - b) + 1e-3, (a + b) * 0.999)
    n = unit(v)
    ca = np.clip((a * a + d * d - b * b) / (2 * a * d), -1, 1)
    q = unit(np.broadcast_to(pole, n.shape) - (n * np.broadcast_to(pole, n.shape)).sum(-1, keepdims=True) * n)
    elbow = sho + a * (ca[:, None] * n + np.sqrt(1 - ca ** 2)[:, None] * q)
    return unit(elbow - sho), unit(sho + d[:, None] * n - elbow)


def canonical_arms(S: dict, m: int, paths: dict) -> dict:
    """Per arm, per frame (u, f) in the outward frame: every hold exactly on its shape (straight arms straight on
    the grid; folds by two-bone IK with the hand on its spot), holds held still; between holds a straight arm
    stays straight along its measured way (an arm circle stays a circle) and in the body plane when both holds are
    in it; travel into or out of a fold is a minimum-jerk blend."""
    from notation import bend_path, minjerk, smooth_dirs
    k3m = S["k3"][:, m]
    P, _, _ = _frame(k3m)
    out = {}
    for side in "LR":
        s, e, w = ARM[side]
        mir = OUT if side == "R" else np.ones(3)
        a = float(np.nanmedian(np.linalg.norm(P[:, e] - P[:, s], axis=-1)))
        b = float(np.nanmedian(np.linalg.norm(P[:, w] - P[:, e], axis=-1)))
        sho = P[:, s] * mir
        sp = spots(P, side)
        lab = list(paths[side])
        F = len(lab)
        # holds: runs of one shape at least MIN_HOLD long; shorter runs become transit
        runs, f = [], 0
        min_hold = max(2, round(MIN_HOLD_S * S["fps"]))
        while f < F:
            g = f
            while g < F and lab[g] == lab[f]:
                g += 1
            if lab[f] != TRANSIT and g - f >= min_hold:
                runs.append((f, g, lab[f]))
            f = g
        U = np.full((F, 3), np.nan)
        Fo = np.full((F, 3), np.nan)
        for f0, f1, name in runs:
            if name in STRAIGHT:
                el, az = STRAIGHT[name]
                d = from_el_az(el, az)
                U[f0:f1], Fo[f0:f1] = d, d
            else:
                tgt = np.nanmedian(sp[name][f0:f1], axis=0)  # a hold does not drift with the body estimate
                sh = np.nanmedian(sho[f0:f1], axis=0)
                u, fo = two_bone(sh[None], tgt[None], a, b, unit(np.array(POLE[name])))
                U[f0:f1], Fo[f0:f1] = u[0], fo[0]
        # measured straight direction for travel between straight holds
        meas = smooth_dirs(np.where(np.isfinite(P[:, w]).all(-1)[:, None], (P[:, w] - P[:, s]) * mir, np.nan))
        for (a0, a1, na), (b0, b1, nb) in itertools.pairwise(runs):
            n = b0 - a1
            if n <= 0:
                continue
            if na in STRAIGHT and nb in STRAIGHT:
                d = meas[a1:b0].copy()
                if STRAIGHT[na][1] == IN_PLANE and STRAIGHT[nb][1] == IN_PLANE:
                    d[:, 2] = 0.0  # both holds in the body plane: so is the way between them
                d = unit(d)
                bad = ~np.isfinite(d).all(-1)
                if bad.any():
                    ub, fb = bend_path(U[a1 - 1], Fo[a1 - 1], U[b0], Fo[b0], n + 2)
                    d[bad] = ub[1:-1][bad]
                # pin the ends: blend from the hold into the measured way and out of it again
                wgt = np.minimum(np.arange(1, n + 1), np.arange(n, 0, -1)) / max(1.0, n / 2)
                wgt = np.clip(wgt, 0, 1)[:, None]
                lin = bend_path(U[a1 - 1], Fo[a1 - 1], U[b0], Fo[b0], n + 2)[0][1:-1]
                d = unit(wgt * d + (1 - wgt) * lin)
                U[a1:b0], Fo[a1:b0] = d, d
            else:
                ub, fb = bend_path(U[a1 - 1], Fo[a1 - 1], U[b0], Fo[b0], n + 2, minjerk(np.linspace(0, 1, n + 2)))
                U[a1:b0], Fo[a1:b0] = ub[1:-1], fb[1:-1]
        # before the first / after the last hold: carry the nearest hold
        if runs:
            U[:runs[0][0]], Fo[:runs[0][0]] = U[runs[0][0]], Fo[runs[0][0]]
            U[runs[-1][1]:], Fo[runs[-1][1]:] = U[runs[-1][1] - 1], Fo[runs[-1][1] - 1]
        out[side] = (U, Fo)
    return out


def render(S: dict, m: int, res: dict, canon: np.ndarray, path: str, t_from: float, t_to: float) -> None:
    """Video: source crop | 3D estimate | canonical playback, with the decoded labels."""
    import os
    import subprocess

    import cv2

    from notation import draw_skel, smooth_track
    z = np.load(S["d"] / "pose_sam3d-body-fast.npz")
    kp2 = z["kp"]
    raw = S["k3"][:, m]
    t = S["t"]
    size, pad = 420, 300
    tmp = path + ".avi"
    vw = cv2.VideoWriter(tmp, cv2.VideoWriter_fourcc(*"MJPG"), S["fps"], (size * 3, size))
    hip = (raw[:, L_HIP] + raw[:, R_HIP]) / 2
    torso = np.nanmedian(np.linalg.norm((raw[:, L_SHO] + raw[:, R_SHO]) / 2 - hip, axis=-1))
    scale = size * 0.22 / torso
    ctr = smooth_track(hip, 15)
    for fi in range(len(t)):
        if t[fi] < t_from or t[fi] > t_to:
            continue
        img = cv2.imread(str(S["d"] / "frames" / f"{fi:06d}.jpg"))
        pieces = S.get("member_pieces")
        if pieces is not None:
            live = [c for c, fr in pieces[m] if fi in fr and not np.isnan(kp2[fi, c, 0, 0])]
        else:
            live = [c for c in S["member_cols"][m] if not np.isnan(kp2[fi, c, 0, 0])]
        if live:
            kk = kp2[fi, live[-1], :17, :2]
            cx, cy = np.nanmean(kk[:, 0]), np.nanmean(kk[:, 1])
            hgt = (np.nanmax(kk[:, 1]) - np.nanmin(kk[:, 1])) * 1.5 + 60
            padded = cv2.copyMakeBorder(img, pad, pad, pad, pad, cv2.BORDER_CONSTANT)
            y0, x0 = int(cy - hgt / 2) + pad, int(cx - hgt / 2) + pad
            crop = cv2.resize(padded[y0:y0 + int(hgt), x0:x0 + int(hgt)], (size, size))
        else:
            crop = np.zeros((size, size, 3), np.uint8)
        cv2.putText(crop, f"{t[fi]:6.2f}s", (10, 24), cv2.FONT_HERSHEY_SIMPLEX, 0.6, (255, 255, 255), 2, cv2.LINE_AA)
        lab = [f"L: {res['paths']['L'][fi]}", f"R: {res['paths']['R'][fi]}"]
        A = draw_skel(raw[fi], size, ctr[fi], scale, "3D estimate")
        B = draw_skel(canon[fi], size, ctr[fi], scale, "canonical playback", lab)
        vw.write(np.hstack([crop, A, B]))
    vw.release()
    subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-i", tmp, "-c:v", "libx264", "-pix_fmt", "yuv420p", "-crf", "26",
                    path], check=True)
    os.remove(tmp)


# ---------------------------------------------------------------- comparison with AI labels

COARSE = {"up": "up", "high diagonal out": "high", "T side": "side", "low diagonal out": "low", "down": "down",
          "front high": "front", "front": "front", "front low": "front", "across high": "across",
          "across": "across", "across low": "across", "hand on hip": "hip"}


def coarse(lab: str) -> str:
    return COARSE.get(lab, "fold" if lab in FOLDS else lab)


def compare(counts: list[dict], labels: dict, index: list[dict]) -> dict:
    by_t = {round(c["t"], 2): c for c in counts}
    exact = co = n = 0
    conf = Counter()
    for it in index:
        ai = labels.get(str(it["k"]))
        mine = by_t.get(round(it["t"], 2))
        if not ai or not mine or ai.get("conf") == "low":
            continue
        for side in "LR":
            a = ai.get(side)
            if a in (None, "moving", "unclear"):
                continue
            n += 1
            exact += a == mine[side]
            co += coarse(a) == coarse(mine[side])
            conf[(coarse(a), coarse(mine[side]))] += 1
    return {"arms": n, "exact": round(exact / max(n, 1), 3), "coarse": round(co / max(n, 1), 3),
            "confusions": [[f"AI {a} -> ours {b}", k] for (a, b), k in conf.most_common(14) if a != b]}


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("wid")
    ap.add_argument("--member", type=int, default=None)
    ap.add_argument("--all", action="store_true", help="decode every member, write <window>_canon.json")
    ap.add_argument("--render", default=None)
    ap.add_argument("--from", dest="t_from", type=float, default=0.0)
    ap.add_argument("--to", dest="t_to", type=float, default=1e9)
    ap.add_argument("--compare", nargs=2, default=None, metavar=("LABELS", "INDEX"))
    a = ap.parse_args()
    row = source_row(a.wid)
    S = load_session(a.wid, row["model"], str(media_root() / row["audio"].replace("\\", "/")), row["members"])
    S["model"] = row["model"]
    if a.all:
        doc = {
            "window": a.wid,
            "canon_v": CANON_VERSION,
            "trim": {
                "start_s": S.get("trim_start_s", 0.0),
                "end_s": S.get("trim_end_s", 0.0),
                "active_range": list(S.get("active_range", (0, len(S["t"])))),
            },
            "role_exempt": role_exempt_key(a.wid),
            "members": {},
        }
        for mm in range(S["M"]):
            doc["members"][str(mm + 1)] = decode_member(S, mm)["counts"]
        p = work_root() / "notation" / f"{a.wid}_canon.json"
        p.write_text(json.dumps(doc, ensure_ascii=False), encoding="utf-8")
        dups = S["dup_frames"]
        cuts = len(S.get("track_cuts", []))
        ts, te = S.get("trim_start_s", 0.0), S.get("trim_end_s", 0.0)
        print(f"{a.wid}: {S['M']} members (cuts: {cuts}, dup frames/member: {dups}, total {sum(dups)}, trim: start={ts:.2f}s end={te:.2f}s) ->", p)
        return
    m = (a.member or row["ref"] or 1) - 1
    res = decode_member(S, m)
    out = work_root() / "notation" / f"{a.wid}_canon_m{m + 1}.json"
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(res["counts"], ensure_ascii=False, indent=1), encoding="utf-8")
    c = Counter(x for r in res["counts"] for x in (r["L"], r["R"]))
    print(f"{a.wid} member {m + 1}: {len(res['counts'])} counts ->", out)
    print("  arm labels:", c.most_common())
    if a.render:
        from notation import rebuild
        canon = rebuild(S["k3"][:, m], canonical_arms(S, m, res["paths"]))
        np.savez_compressed(work_root() / "notation" / f"{a.wid}_canon_m{m + 1}.npz", canon=canon.astype(np.float32))
        render(S, m, res, canon, a.render, a.t_from, a.t_to)
        print("  ->", a.render)
    if a.compare:
        labels = json.loads(Path(a.compare[0]).read_text(encoding="utf-8"))
        index = json.loads(Path(a.compare[1]).read_text(encoding="utf-8"))
        print("  vs AI:", json.dumps(compare(res["counts"], labels, index), ensure_ascii=False))


if __name__ == "__main__":
    main()
