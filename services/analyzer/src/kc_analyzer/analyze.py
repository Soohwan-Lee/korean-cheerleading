"""Stage 6: half-beat judgements (arm / leg / timing / formation), leave-one-out, auto pattern
detection (unison / mirror / canon / wave / level / transition / excluded), events, summary."""

from __future__ import annotations

from dataclasses import dataclass

import numpy as np
from scipy.optimize import linear_sum_assignment

from .audio import half_beat_grid
from .config import ARM_LIMBS, GRADES, LEG_LIMBS, LIMB_ORDER, THRESHOLDS
from .geometry import (CONF, SWAP, adiff, circ_mean, circ_mean_w, elevation, flip_angles, grade_of, grade_of_total,
                       mean_or_none, points_of, sample_circ, seg_angles, seg_weights, spread_grade)
from .smooth import smooth_keypoints, yaw_xscale
from .timing import half_beat_bars, lock_stats, signed_errors, tempo_check
from .motion import (LIMB_JOINT, Series, detect_staggers, detect_stops, detect_transitions, joint_speed, torso_len)



@dataclass
class Options:
    """Noise-reduction switches for the angle judgements (A3). Defaults = calibrated production setting;
    `Options.baseline()` is the pre-A3 behaviour used by the calibration report."""

    smooth: bool = True          # Savitzky-Golay on keypoints before angles
    conf_weight: bool = True     # weight samples by keypoint confidence
    hold_only: bool = True       # arms are compared only while the wrist is (nearly) still
    hold_speed: float = 1.0      # torso-lengths/s below which a wrist counts as holding
    yaw_norm: bool = True        # undo shoulder-width foreshortening of x
    cluster_arms: bool = True    # decide "same move" from the arms only
    exempt: tuple = ()           # member ids the USER confirmed as a different role (ids.json roleExempt): not graded
    include: tuple = ()          # suggestions the user dismissed (ids.json roleInclude)
    auto_exempt: bool = True     # suggest persistent outliers (events.roleExempt, status 'suggested')

    @staticmethod
    def baseline() -> "Options":
        return Options(smooth=False, conf_weight=False, hold_only=False, yaw_norm=False, cluster_arms=False, auto_exempt=False)


MIRROR_RATIO = 0.6   # flipped fit must beat the plain fit by this ratio ...
MIRROR_GAIN = 20.0   # ... and by this many degrees before two members count as mirrored
TAU_RELATED = 50.0  # deg: two members are doing "the same move" (possibly mirrored) below this
MIN_VALID_SAMPLES = 2


# ------------------------------------------------------------------ helpers
ID_TAG_FRAC = 0.25
ID_MIN_CONF = 0.5  # below this a member's identity in a window is in doubt: no timing / formation credit or blame
ROLE_MIN_WINDOWS = 40
ROLE_FRAC = 0.25      # share of judged windows with a worst arm error above ROLE_ERR_DEG ...
ROLE_ERR_DEG = 60.0
ROLE_RATIO = 2.5      # ... and at least this many times the median share of the other members


def role_suggestions(rows: list[dict]) -> dict[str, dict]:
    """Members that are persistently far from the group, judged from a first pass, with the evidence.

    Examples: the soloist of NeSFp4C3Hf4 (different costume/choreography, 120-145 deg 'errors') -- but a
    struggling junior looks the same, so this is only a SUGGESTION: the member stays graded unless the user
    confirms (`ids.json` roleExempt). A member qualifies when the share of windows with worst arm error >
    60 deg (or left out of the main same-move cluster) is >= 25 % and >= 2.5x the median of the other
    members (>= 40 windows, >= 3 members); a uniformly noisy clip suggests nobody.
    Evidence: bad-window share vs the others' median, windows counted, typical (median) worst-arm error vs the others.
    """
    byk: dict[str, list[float]] = {}
    for r in rows:
        if r.get("excluded"):                      # left out of the main "same move" cluster of that window
            byk.setdefault(r["member"], []).append(float("inf"))
        elif r.get("armErrWorst") is not None:
            byk.setdefault(r["member"], []).append(r["armErrWorst"])
    ok = {m: np.array(v) for m, v in byk.items() if len(v) >= ROLE_MIN_WINDOWS}
    frac = {m: float(np.mean(v > ROLE_ERR_DEG)) for m, v in ok.items()}
    out: dict[str, dict] = {}
    if len(frac) < 3:
        return out
    for m, f in frac.items():
        others = [k for k in frac if k != m]
        med = float(np.median([frac[k] for k in others]))
        if f >= ROLE_FRAC and f >= ROLE_RATIO * max(med, 0.02):
            fin = ok[m][np.isfinite(ok[m])]
            ofin = np.concatenate([ok[k][np.isfinite(ok[k])] for k in others])
            out[m] = {"frac": round(f, 3), "othersMedian": round(med, 3), "windows": int(len(ok[m])),
                      "excludedFrac": round(float(np.mean(~np.isfinite(ok[m]))), 3),
                      "medianErrDeg": round(float(np.median(fin)), 1) if len(fin) else None,
                      "othersMedianErrDeg": round(float(np.median(ofin)), 1) if len(ofin) else None}
    return out


def analyze(series: Series, beats: np.ndarray, counts: list[dict], beat_source: str, floors, floor_method, bpm: float,
            options: Options | None = None, collect: list | None = None) -> dict:
    """Judgements for a clip. `options.exempt` = members the user CONFIRMED as a different role (not graded);
    `options.include` = suggestions the user dismissed. Persistent outliers that are neither are reported in
    `events.roleExempt` with status "suggested" and are graded like everybody else."""
    opt = options or Options()
    confirmed = tuple(opt.exempt)
    rows: list[dict] = []
    first = _analyze_once(series, beats, counts, beat_source, floors, floor_method, bpm,
                          Options(**{**opt.__dict__, "exempt": ()}), rows)
    if confirmed:
        res = _analyze_once(series, beats, counts, beat_source, floors, floor_method, bpm, opt, collect)
    else:
        res = first
        if collect is not None:
            collect.extend(rows)
    cand = role_suggestions(rows) if opt.auto_exempt else {}
    entries = []
    for m in sorted(set(cand) | set(confirmed)):
        status = "confirmed" if m in confirmed else ("dismissed" if m in opt.include else "suggested")
        entries.append({"member": m, "status": status, **cand.get(m, {})})
    if entries:
        res["events"]["roleExempt"] = entries
    return res


def _round(v, nd=2):
    return None if v is None or not np.isfinite(v) else round(float(v), nd)


def pair_distance(a: np.ndarray, b: np.ndarray, arms_only: bool = False) -> float:
    """Mean circular angle difference. With arms_only the legs (similar for everybody) do not dilute
    large arm differences, so members doing a different upper-body move stay out of the cluster."""
    d = adiff(a, b)
    if arms_only:
        da = d[:, :4]
        if np.isfinite(da).sum() >= 4:
            return float(np.nanmean(da))
    return float(np.nanmean(d)) if np.isfinite(d).sum() >= 4 else float("nan")


def cluster_members(A: dict[str, np.ndarray], tau: float = TAU_RELATED, arms_only: bool = False) -> list[dict]:
    """Group members doing the same move; members whose L-R flipped angles match are flagged.

    Returns [{members: [ids], flipped: {id: bool}}] (clusters of size >= 2 first, then singletons).
    Mirror is only chosen over unison when it is clearly better (symmetric poses stay unison).
    """
    ids = list(A)
    n = len(ids)
    D = np.full((n, n), np.nan)
    M = np.full((n, n), np.nan)
    for i in range(n):
        for j in range(i + 1, n):
            D[i, j] = D[j, i] = pair_distance(A[ids[i]], A[ids[j]], arms_only)
            M[i, j] = M[j, i] = pair_distance(A[ids[i]], flip_angles(A[ids[j]]), arms_only)
    rel = np.zeros((n, n), dtype=bool)
    flip = np.zeros((n, n), dtype=bool)
    for i in range(n):
        for j in range(n):
            if i == j or not (np.isfinite(D[i, j]) or np.isfinite(M[i, j])):
                continue
            d, m = D[i, j], M[i, j]
            use_flip = np.isfinite(m) and (not np.isfinite(d) or (m < MIRROR_RATIO * d and d - m > MIRROR_GAIN))
            best = m if use_flip else d
            if np.isfinite(best) and best < tau:
                rel[i, j] = True
                flip[i, j] = use_flip
    left = set(range(n))
    clusters = []
    while left:
        piv = max(left, key=lambda i: sum(rel[i, j] for j in left if j != i))
        grp = [piv] + [j for j in left if j != piv and rel[piv, j]]
        clusters.append({"members": [ids[j] for j in grp], "flipped": {ids[j]: bool(flip[piv, j]) for j in grp if j != piv}})
        left -= set(grp)
    clusters.sort(key=lambda c: -len(c["members"]))
    for c in clusters:
        c["flipped"].setdefault(c["members"][0], False)
    return clusters


def limb_errors(As: dict[str, dict[int, np.ndarray]], ids: list[str], Ws: dict[str, dict[int, np.ndarray]] | None = None) -> dict[str, dict]:
    """Leave-one-out limb errors with +-1 sample shift tolerance.

    As[id][s] = (m,8) angles (flip already applied) sampled with shift s in {-1,0,1} samples; Ws the matching
    confidence weights (None = unweighted). Reference for member i = (weighted) circular mean of the *other*
    members at shift 0. Returns {id: {"err": {limb: deg|nan}, "signed": {limb: deg|nan}}}.
    """
    out = {}
    for i in ids:
        others = [j for j in ids if j != i]
        if Ws is None:
            ref = circ_mean(np.stack([As[j][0] for j in others]), axis=0)  # (m,8)
            wref = None
        else:
            wst = np.stack([Ws[j][0] for j in others])
            ref = circ_mean_w(np.stack([As[j][0] for j in others]), wst, axis=0)
            wref = wst.mean(axis=0)
        best_err = np.full(4, np.nan)
        best_signed = np.full(4, np.nan)
        for s in (-1, 0, 1):
            a = As[i][s]
            d = adiff(a, ref)  # (m,8)
            w = None if Ws is None else Ws[i][s] * wref
            for li in range(4):
                cols = d[:, li * 2 : li * 2 + 2]
                if np.isfinite(cols).sum() < MIN_VALID_SAMPLES:
                    continue
                if w is None:
                    e = float(np.nanmean(cols))
                else:
                    cw = w[:, li * 2 : li * 2 + 2]
                    okc = np.isfinite(cols) & (cw > 0)
                    if not okc.any():
                        continue
                    e = float(np.sum(cols[okc] * cw[okc]) / np.sum(cw[okc]))
                if not np.isfinite(best_err[li]) or e < best_err[li]:
                    best_err[li] = e
                    ea = elevation(a[:, li * 2 : li * 2 + 2])
                    er = elevation(ref[:, li * 2 : li * 2 + 2])
                    sd = np.nanmean(ea - er)
                    best_signed[li] = sd
        out[i] = {"err": dict(zip(LIMB_ORDER, best_err)), "signed": dict(zip(LIMB_ORDER, best_signed))}
    return out


APPROX_MIN_MEMBERS = 4     # auto-floor formation needs a group, not a pair
APPROX_SPREAD_M = (2.0, 30.0)  # lateral spread (max - min x, m) a plausible group has; outside it the auto floor is distrusted


def formation_score(pos: dict[str, np.ndarray], lateral_only: bool = False) -> tuple[float | None, dict]:
    """Team formation score from floor positions (metres): symmetric-fit residual + spacing evenness.

    - position error: mean distance each member must move to make the group mirror-symmetric
      about the vertical centre line (Hungarian match of points to their reflections, /2)
    - spacing error: median deviation of neighbour gaps (sorted by x) from the median gap
    Both graded with the 15/30/45 cm thresholds and averaged. `lateral_only` ignores depth (auto-feet floor, A6).
    """
    pts = np.array([p for p in pos.values() if np.all(np.isfinite(p))])
    if len(pts) < 3:
        return None, {}
    if lateral_only:  # the auto floor's depth is not trustworthy: judge only left-right symmetry and spacing
        pts = pts.copy()
        pts[:, 1] = 0.0
    c = pts[:, 0].mean()
    refl = pts.copy()
    refl[:, 0] = 2 * c - refl[:, 0]
    cost = np.linalg.norm(pts[:, None, :] - refl[None, :, :], axis=2)
    r, cidx = linear_sum_assignment(cost)
    pos_err = float(np.mean(cost[r, cidx]) / 2.0)
    xs = np.sort(pts[:, 0])
    gaps = np.diff(xs)
    sp_err = float(np.median(np.abs(gaps - np.median(gaps)))) if len(gaps) >= 2 else 0.0
    g1, g2 = grade_of(pos_err, "position"), grade_of(sp_err, "position")
    return float(np.mean([points_of(g1), points_of(g2)])), {"posErr": pos_err, "spacingErr": sp_err}


# ------------------------------------------------------------------ main
def _analyze_once(
    series: Series,
    beats: np.ndarray,
    counts: list[dict],
    beat_source: str,
    floors: dict[str, np.ndarray] | None,
    floor_method: str | None,
    bpm: float,
    options: Options | None = None,
    collect: list | None = None,
) -> dict:
    """Return {"judgements", "events", "summary"} per the kc-analysis-v3 contract.

    `collect`, when given, receives one dict per judged member-window (arm/leg mean limb errors, hold flag)
    for the calibration report.
    """
    opt = options or Options()
    if not bpm or len(beats) < 2:
        raise ValueError("no usable beat grid (tempo missing): pass --bpm or analyze a clip with music")
    fps = series.fps
    T = series.T
    dt = 1.0 / fps
    beat_period = 60.0 / bpm
    ids = series.ids
    kps = {m: (smooth_keypoints(series.kp[m]) if opt.smooth else series.kp[m]) for m in ids}
    torsos = {m: torso_len(series.kp[m]) for m in ids}
    xs = {m: (yaw_xscale(series.kp[m], torsos[m]) if opt.yaw_norm else None) for m in ids}
    ang = {m: seg_angles(kps[m], xscale=xs[m]) for m in ids}
    wts = {m: seg_weights(kps[m]) for m in ids}
    # wrist hold flags (per angle column; arms only): wrist speed below the hold threshold
    hold = {}
    for m in ids:
        h = np.ones((series.T.size, 8), dtype=bool)
        for li, limb in enumerate(LIMB_ORDER[:2]):
            sp = joint_speed(kps[m], LIMB_JOINT[limb], fps, torsos[m])
            h[:, li * 2 : li * 2 + 2] = (np.isfinite(sp) & (sp < opt.hold_speed))[:, None]
        hold[m] = h

    # ---- events independent of the grid
    stops = detect_stops(series)
    staggers = detect_staggers(series, beat_period)
    transitions = detect_transitions(series)

    grid = half_beat_grid(beats)
    count_of = {round(c["t"], 3): c for c in counts}
    # half-beat -> (bar, count, half)
    cell_info = []
    for bi, b in enumerate(beats):
        c = counts[bi]
        cell_info.append((float(b), c["bar"], c["count"], 0))
        if bi + 1 < len(beats):
            cell_info.append((float((b + beats[bi + 1]) / 2), c["bar"], c["count"], 1))
    cell_info.sort(key=lambda x: x[0])
    t_lo, t_hi = float(T[0]), float(T[-1] + dt)

    # ---- stop points -> adjusted timing errors
    def stagger_offset(mid: str, t: float) -> float:
        for sg in staggers:
            if sg["t0"] - 0.2 <= t <= sg["t1"] + 0.2 and mid in sg["order"]:
                return float(sg["lag"][sg["order"].index(mid)])
        return 0.0

    # Stop errors are measured against the nearest BEAT (stops are phase-locked at beat rate; their
    # half-beat lock is ~0, see timing.py). The Rayleigh lock decides whether timing is gradable at all and
    # the clip-level offset (latency) is removed only when the lock is significant.
    t_adj_all = np.array([s["t"] - stagger_offset(s["member"], s["t"]) for s in stops])
    lock = lock_stats(t_adj_all, beats) if (len(stops) and beat_source != "motion-derived") else None
    offset = lock["offsetSec"] if (lock and lock["ok"]) else 0.0
    stop_events = []
    half_bars: dict[int, dict] = {}
    if len(stops):
        if lock and lock["ok"]:
            half_bars = half_beat_bars(t_adj_all, beats, [c["bar"] for c in counts])
        kvec = np.ones(len(stops), dtype=int)
        if half_bars:
            nb_ = np.clip(np.searchsorted(beats, t_adj_all) - 1, 0, len(beats) - 2)
            kvec = np.array([2 if counts[j]["bar"] in half_bars else 1 for j in nb_])
        errs, gidx = signed_errors(t_adj_all, beats, offset, kvec)
        for s, t_adj, e, gi in zip(stops, t_adj_all, errs, gidx):
            stop_events.append({**s, "tAdj": float(t_adj), "nearest": float(grid[gi]), "err": float(e), "gridIdx": int(gi)})
    timing_gradable = bool(lock and lock["ok"])

    windows = []
    n_cells = len(cell_info)
    for ci in range(n_cells):
        t0 = cell_info[ci][0]
        t1 = cell_info[ci + 1][0] if ci + 1 < n_cells else t0 + (cell_info[ci][0] - cell_info[ci - 1][0] if ci else beat_period / 2)
        if t1 <= t0 or t0 < t_lo - 1e-6 or t1 > t_hi + 1e-6:
            continue
        _, bar, count, half = cell_info[ci]
        ts = T[(T >= t0 - 1e-9) & (T < t1 - 1e-9)]
        if len(ts) == 0:
            ts = np.array([(t0 + t1) / 2])
        tmid = (t0 + t1) / 2
        win = {"t0": t0, "t1": t1, "bar": int(bar), "count": int(count), "half": int(half)}

        # members present in this window
        idx = np.searchsorted(T, ts).clip(0, len(T) - 1)
        present = []
        occl: dict[str, bool] = {}
        idc: dict[str, float] = {}  # identity confidence of each present member in this window (identity.py)
        for m in ids:
            ok = (series.kp[m][idx][:, :, 2] > CONF).sum(axis=1) >= 6
            if ok.mean() >= 0.5:
                present.append(m)
                occl[m] = bool(series.occluded[m][idx].mean() > 0.5)
                ic = series.idconf.get(m)
                if ic is not None and np.isfinite(ic[idx]).any():
                    idc[m] = float(np.nanmean(ic[idx]))

        stagger = next((sg for sg in staggers if sg["t0"] <= tmid <= sg["t1"]), None)
        trans = next((tr for tr in transitions if tr["t0"] <= tmid <= tr["t1"]), None)

        members_out: dict[str, dict] = {}

        def attach_idc(mo_all: dict[str, dict]) -> None:
            for m_, mo_ in mo_all.items():
                if m_ in idc:
                    mo_["idConfidence"] = _round(idc[m_], 2)

        def empty_member(abstain=None):
            return {"arm": None, "leg": None, "timing": None, "total": None, "grade": None, "limbs": {},
                    "armErrDeg": None, "legErrDeg": None, "timingErrSec": None, "abstain": abstain}

        # ---- transition: route only
        if trans is not None:
            for m in present:
                members_out[m] = empty_member("role-exempt")
            dep_g, arr_g = spread_grade(trans["departSpreadSec"]), spread_grade(trans["arriveSpreadSec"])
            parts = []
            if t0 - 1e-9 <= trans["departT"] <= t1:
                parts.append(points_of(dep_g))
            if t0 - 1e-9 <= trans["arriveT"] <= t1:
                parts.append(points_of(arr_g))
            f = mean_or_none(parts)
            win.update(team={"arm": None, "leg": None, "timing": None, "formation": _round(f), "total": _round(f),
                             "grade": grade_of_total(f)},
                       members=members_out, pattern="transition", tags=["route-only"])
            attach_idc(members_out)
            windows.append(win)
            continue

        # ---- build aligned angle samples per present member
        offs = {m: (stagger["lag"][stagger["order"].index(m)] if stagger and m in stagger["order"] else 0.0) for m in present}
        judged_ids = [m for m in present if (stagger is None or m in stagger["order"]) and m not in opt.exempt]
        for m in present:
            if m in opt.exempt:
                members_out[m] = empty_member("role-exempt")
        if stagger is not None:
            for m in present:
                if m not in judged_ids:
                    members_out[m] = empty_member("role-exempt")
        As_all = {m: {s: sample_circ(ang[m], T, ts + offs[m] + s * dt) for s in (-1, 0, 1)} for m in judged_ids}
        As_raw = {m: {s: a.copy() for s, a in As_all[m].items()} for m in judged_ids}
        Ws_raw = None
        if opt.conf_weight:
            Ws_raw = {m: {s: _sample_w(wts[m], T, ts + offs[m] + s * dt) for s in (-1, 0, 1)} for m in judged_ids}
        hold_have: dict[str, bool] = {}
        for m in judged_ids:
            for s_ in (-1, 0, 1):
                fi = np.clip(np.round((ts + offs[m] + s_ * dt - T[0]) * fps).astype(int), 0, len(T) - 1)
                hm = hold[m][fi]
                if s_ == 0:
                    hold_have[m] = bool(hm[:, :4].any())
                if opt.hold_only:
                    As_raw[m][s_][:, :4] = np.where(hm[:, :4], As_raw[m][s_][:, :4], np.nan)
        # low-conf / occluded abstentions
        usable = []
        for m in judged_ids:
            a0 = As_all[m][0]
            nlimbs = sum(np.isfinite(a0[:, li * 2 : li * 2 + 2]).sum() >= MIN_VALID_SAMPLES for li in range(4))
            if occl.get(m):
                members_out[m] = empty_member("occluded")
            elif nlimbs < 2:
                members_out[m] = empty_member("low-conf")
            else:
                usable.append(m)

        pattern = None
        tags: list[str] = []
        flips: dict[str, bool] = {m: False for m in usable}
        comparable = list(usable)
        if len(usable) >= 2:
            if stagger is not None:
                pattern = stagger["kind"]
                tags.append("stagger-removed")
            else:
                clusters = cluster_members({m: As_all[m][0] for m in usable}, arms_only=opt.cluster_arms)
                main = clusters[0]
                if len(main["members"]) >= 2:
                    comparable = main["members"]
                    flips = {m: main["flipped"].get(m, False) for m in comparable}
                    pattern = "mirror" if any(flips.values()) else "unison"
                    for other in usable:
                        if other not in comparable:
                            sub = next((c for c in clusters[1:] if other in c["members"] and len(c["members"]) >= 2), None)
                            if sub is None:
                                members_out[other] = empty_member("role-exempt")
                                if collect is not None:
                                    collect.append({"t0": t0, "member": other, "excluded": True, "arm": None, "armErrWorst": None,
                                                    "leg": None, "group": len(comparable), "hold": False, "flipped": False})
                    if len(clusters) > 1 and any(len(c["members"]) >= 2 for c in clusters[1:]):
                        tags.append("subgroup")
                        # second sub-group is judged within itself
                        for sub in clusters[1:]:
                            if len(sub["members"]) >= 2:
                                _judge_group(sub["members"], {m: sub["flipped"].get(m, False) for m in sub["members"]}, As_raw, members_out, Ws=Ws_raw, collect=collect, ctx=(t0, hold_have))
                    if len(comparable) < len(usable):
                        tags.append("role-exempt-members")
                else:
                    comparable = []
        else:
            comparable = []

        if len(comparable) < 2:
            reason = "few-members" if len(present) < 2 else ("no-common-move" if len(usable) >= 2 else "low-conf")
            for m in present:
                members_out.setdefault(m, empty_member("low-conf"))
            win.update(team={"arm": None, "leg": None, "timing": None, "formation": None, "total": None, "grade": None},
                       members=members_out, pattern=None, tags=["excluded", reason])
            attach_idc(members_out)
            windows.append(win)
            continue

        # ---- levels: mixed kneeling / standing => legs exempt
        legs_exempt = False
        ratios = {}
        for m in comparable:
            k = series.kp[m][idx]
            tl = torso_len(series.kp[m])
            ok = (k[:, [L_HIP_I, R_HIP_I, L_ANK_I, R_ANK_I], 2] > CONF).all(axis=1)
            if ok.any() and np.isfinite(tl) and tl > 1:
                hip_y = (k[ok][:, L_HIP_I, 1] + k[ok][:, R_HIP_I, 1]) / 2
                ank_y = (k[ok][:, L_ANK_I, 1] + k[ok][:, R_ANK_I, 1]) / 2
                ratios[m] = float(np.mean(ank_y - hip_y) / tl)
        if len(ratios) >= 3:
            med = float(np.median(list(ratios.values())))
            if med > 1.2 and any(r < 0.7 * med for r in ratios.values()):
                legs_exempt = True
                tags.append("level")
                if pattern == "unison":
                    pattern = "level"

        _judge_group(comparable, flips, As_raw, members_out, legs_exempt=legs_exempt, Ws=Ws_raw, collect=collect, ctx=(t0, hold_have))

        # ---- timing from stop points whose nearest grid point is this cell's start
        gk = int(np.argmin(np.abs(grid - t0)))
        timing_by_member: dict[str, list[dict]] = {}
        for se in stop_events:
            if se["gridIdx"] == gk and se["member"] in comparable:
                timing_by_member.setdefault(se["member"], []).append(se)
        for m, lst in timing_by_member.items():
            mo = members_out.get(m)
            if mo is None or mo["abstain"]:
                continue
            if not timing_gradable:
                continue  # motion-derived grid (circular) or no significant beat lock: do not grade timing
            if idc.get(m, 1.0) < ID_MIN_CONF:
                continue  # a stop attributed to a member whose identity is in doubt here would be charged to the wrong person
            pts = [points_of(grade_of(s["err"], "timing")) for s in lst]
            mo["timing"] = _round(np.mean(pts))
            mo["timingErrSec"] = _round(float(np.median([s["err"] for s in lst])), 3)
        if beat_source == "motion-derived":
            tags.append("timing-ungraded")
        elif not timing_gradable:
            tags.append("timing-no-lock")

        # ---- member totals
        for m, mo in members_out.items():
            if mo["abstain"]:
                continue
            if pattern != "transition" and mo["arm"] is None:
                mo["total"] = None
                mo["grade"] = None
            else:
                mo["total"] = _round(mean_or_none([mo["arm"], mo["leg"], mo["timing"]]))
                mo["grade"] = grade_of_total(mo["total"])

        # ---- team
        live = [mo for mo in members_out.values() if not mo["abstain"]]
        arm = mean_or_none([mo["arm"] for mo in live])
        leg = mean_or_none([mo["leg"] for mo in live])
        timing = mean_or_none([mo["timing"] for mo in live])
        formation = None
        formation_approx = False
        if floors is not None and floor_method in ("manual-4pt", "auto-feet"):
            fi = idx
            pos = {}
            for m in comparable:
                if idc.get(m, 1.0) < ID_MIN_CONF:
                    continue  # formation is about WHO stands WHERE: leave out members whose identity is in doubt
                p = floors[m][fi]
                if np.isfinite(p).all(axis=1).any():
                    pos[m] = np.nanmedian(p[np.isfinite(p).all(axis=1)], axis=0)
            if floor_method == "manual-4pt":
                formation, _ = formation_score(pos)
            else:  # auto-feet: approximate, lateral only, plausibility-gated, and kept out of `total` (metres are a guess)
                xs_ = [float(p[0]) for p in pos.values() if np.all(np.isfinite(p))]
                if len(xs_) >= APPROX_MIN_MEMBERS and APPROX_SPREAD_M[0] <= max(xs_) - min(xs_) <= APPROX_SPREAD_M[1]:
                    formation, _ = formation_score(pos, lateral_only=True)
                    formation_approx = formation is not None
        if pattern != "transition" and arm is None:
            total = None
            if "arm-ungraded" not in tags:
                tags.append("arm-ungraded")
        else:
            total = mean_or_none([arm, leg, timing] if formation_approx else [arm, leg, timing, formation])
        if idc and sum(v < ID_MIN_CONF for v in idc.values()) >= max(1.0, ID_TAG_FRAC * len(idc)):
            tags.append("id-uncertain")  # a quarter of the people on stage may be mislabelled here; see members[*].idConfidence
        win.update(team={"arm": _round(arm), "leg": _round(leg), "timing": _round(timing),
                         "formation": _round(formation), "total": _round(total), "grade": grade_of_total(total),
                         **({"formationApprox": True} if formation_approx else {})},
                   members=members_out, pattern=pattern, tags=tags)
        attach_idc(members_out)
        windows.append(win)

    # ---- events output
    waves_out = [{"t0": _round(sg["t0"], 3), "t1": _round(sg["t1"], 3), "direction": sg["direction"], "order": sg["order"],
                  "lagSec": [_round(v, 3) for v in sg["lag"]], "spacingCv": _round(sg["spacingCv"], 3), "kind": sg["kind"]}
                 for sg in staggers]
    trans_out = [{"t0": _round(tr["t0"], 3), "t1": _round(tr["t1"], 3), "movers": tr["movers"],
                  "departSpreadSec": _round(tr["departSpreadSec"], 3), "arriveSpreadSec": _round(tr["arriveSpreadSec"], 3)}
                 for tr in transitions]
    stops_out = [{"t": _round(s["t"], 3), "member": s["member"], "limb": s["limb"], "nearestBeat": _round(s["nearest"], 3),
                  "errSec": _round(s["err"], 3)} for s in stop_events]
    events = {"stopPoints": stops_out, "waves": waves_out, "transitions": trans_out}
    if lock is not None:
        events["beatLock"] = {"n": lock["n"], "R": _round(lock["R"], 3), "Z": _round(lock["Z"], 1), "p": float(f"{lock['p']:.3g}"),
                              "offsetSec": _round(lock["offsetSec"], 3), "periodSec": _round(lock["periodSec"], 3),
                              "graded": timing_gradable, "halfBeatBars": sorted(half_bars)}
    tc = tempo_check(t_adj_all, beats, bpm) if (len(stops) and beat_source != "motion-derived") else None
    if tc is not None:
        events["tempoCheck"] = tc  # suggest-only: the beat grid itself is never changed
    summary = summarize(windows, ids, counts)
    return {"windows": windows, "events": events, "summary": summary,
            "_stats": {"stopPoints": len(stop_events), "staggers": len(staggers), "transitions": len(transitions)}}


L_HIP_I, R_HIP_I, L_ANK_I, R_ANK_I = 11, 12, 15, 16


def _sample_w(w: np.ndarray, T: np.ndarray, times: np.ndarray) -> np.ndarray:
    """Linear interpolation of (n,8) weights at `times` (clamped; NaN -> 0)."""
    w = np.nan_to_num(w, nan=0.0)
    return np.stack([np.interp(times, T, w[:, c]) for c in range(w.shape[1])], axis=1)


def _judge_group(group: list[str], flips: dict[str, bool], As_raw, members_out: dict, legs_exempt: bool = False,
                 Ws=None, collect: list | None = None, ctx=None) -> None:
    """Fill members_out[id] for a set of members doing the same (possibly mirrored) move."""
    As = {}
    Wf = None if Ws is None else {}
    for m in group:
        As[m] = {}
        if Wf is not None:
            Wf[m] = {}
        for s in (-1, 0, 1):
            a = As_raw[m][s]
            As[m][s] = flip_angles(a) if flips.get(m) else a
            if Wf is not None:
                Wf[m][s] = Ws[m][s][:, SWAP] if flips.get(m) else Ws[m][s]
    errs = limb_errors(As, group, Wf)
    for m in group:
        e = errs[m]["err"]
        sg = errs[m]["signed"]
        # limb names are reported in the member's own labelling: a flipped member's own lArm was
        # compared in the rArm column after the L/R swap
        names = {li: (LIMB_ORDER[li] if not flips.get(m) else LIMB_ORDER[{0: 1, 1: 0, 2: 3, 3: 2}[li]]) for li in range(4)}
        limbs: dict[str, str | None] = {}
        arm_pts, leg_pts = [], []
        arm_errs, leg_errs = [], []
        arm_signed, leg_signed = [], []
        for li, limb in enumerate(LIMB_ORDER):
            val = e[limb]
            own = names[li]
            if limb in LEG_LIMBS and legs_exempt:
                limbs[own] = None
                continue
            kind = "arm" if limb in ARM_LIMBS else "leg"
            g = grade_of(val, kind)
            limbs[own] = g
            if g is None:
                continue
            if kind == "arm":
                arm_pts.append(points_of(g)); arm_errs.append(val); arm_signed.append(sg[limb])
            else:
                leg_pts.append(points_of(g)); leg_errs.append(val); leg_signed.append(sg[limb])

        def worst_signed(errs_, signed):
            if not errs_:
                return None
            k = int(np.argmax(errs_))
            sgn = 1.0 if (np.isfinite(signed[k]) and signed[k] >= 0) else -1.0
            return sgn * errs_[k]

        if collect is not None and ctx is not None:
            collect.append({"t0": ctx[0], "member": m, "group": len(group), "flipped": bool(flips.get(m)),
                            "arm": float(np.mean(arm_errs)) if arm_errs else None,
                            "leg": float(np.mean(leg_errs)) if leg_errs else None,
                            "hold": bool(ctx[1].get(m)), "armErrWorst": float(max(arm_errs)) if arm_errs else None})
        mo = members_out.get(m) or {"timing": None, "timingErrSec": None, "abstain": None}
        mo.update({
            "arm": _round(mean_or_none(arm_pts)), "leg": _round(mean_or_none(leg_pts)),
            "timing": mo.get("timing"), "total": None, "grade": None, "limbs": limbs,
            "armErrDeg": _round(worst_signed(arm_errs, arm_signed), 1), "legErrDeg": _round(worst_signed(leg_errs, leg_signed), 1),
            "timingErrSec": mo.get("timingErrSec"), "abstain": None,
        })
        if mo["arm"] is None and mo["leg"] is None:
            mo["abstain"] = "low-conf"
        members_out[m] = mo


def summarize(windows: list[dict], ids: list[str], counts: list[dict]) -> dict:
    total_w = len(windows)
    judged = [w for w in windows if w["team"]["total"] is not None]
    judged_w = len(judged)
    arm_w = sum(1 for w in windows if w["team"]["arm"] is not None)
    gc = {g: 0 for g in GRADES}
    for w in judged:
        gc[w["team"]["grade"]] += 1

    def avg(key):
        return _round(mean_or_none([w["team"][key] for w in windows]))

    # best 8-count bar
    bars: dict[int, list[float]] = {}
    for w in judged:
        bars.setdefault(w["bar"], []).append(w["team"]["total"])
    need = min(8, max((len(v) for v in bars.values()), default=0))
    best_bar = None
    best = -1.0
    for b, v in bars.items():
        if len(v) >= need and need > 0 and np.mean(v) > best:
            best, best_bar = float(np.mean(v)), b

    min_wins = min(10, max(3, total_w // 4)) if total_w > 0 else 1
    ratio = judged_w / max(total_w, 1)
    sufficient = (
        (total_w > 0)
        and (judged_w >= min_wins)
        and (ratio >= 0.15)
        and (arm_w > 0 or all(w.get("pattern") == "transition" for w in windows))
    )

    # member totals
    min_member_wins = min(8, max(2, judged_w // 5)) if judged_w > 0 else 1
    mt: dict[str, float | None] = {}
    for m in ids:
        vals = [w["members"][m]["total"] for w in windows if m in w["members"] and w["members"][m]["total"] is not None]
        if vals and judged_w > 0 and len(vals) >= min_member_wins and (len(vals) / judged_w) >= 0.15:
            mt[m] = _round(float(np.mean(vals)))
        else:
            mt[m] = None
    ranked = sorted([m for m in ids if mt[m] is not None], key=lambda m: -mt[m])
    members = {}
    rank = {m: i + 1 for i, m in enumerate(ranked)}
    for m in ids:
        members[m] = {"total": mt[m], "rank": rank.get(m, len(ids))}
    return {
        "total": _round(mean_or_none([w["team"]["total"] for w in windows])) if sufficient else None,
        "arm": avg("arm"), "leg": avg("leg"), "timing": avg("timing"), "formation": avg("formation"),
        "gradeCounts": gc, "bestBar": best_bar, "members": members,
        "coverage": {
            "judged": judged_w,
            "total": total_w,
            "arm": arm_w,
            "ratio": round(ratio, 3),
            "sufficient": sufficient,
        },
        **({"formationApprox": True} if any(w["team"].get("formationApprox") for w in windows) else {}),
    }
