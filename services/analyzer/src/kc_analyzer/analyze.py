"""Stage 6: half-beat judgements (arm / leg / timing / formation), leave-one-out, auto pattern
detection (unison / mirror / canon / wave / level / transition / excluded), events, summary."""

from __future__ import annotations

import numpy as np
from scipy.optimize import linear_sum_assignment

from .audio import half_beat_grid
from .config import ARM_LIMBS, GRADES, LEG_LIMBS, LIMB_ORDER, THRESHOLDS
from .geometry import (CONF, adiff, circ_mean, elevation, flip_angles, grade_of, grade_of_total, mean_or_none,
                       points_of, sample_circ, seg_angles, spread_grade)
from .timing import lock_stats, signed_errors
from .motion import (Series, detect_staggers, detect_stops, detect_transitions, torso_len)

TAU_RELATED = 50.0  # deg: two members are doing "the same move" (possibly mirrored) below this
MIN_VALID_SAMPLES = 2


# ------------------------------------------------------------------ helpers
def _round(v, nd=2):
    return None if v is None or not np.isfinite(v) else round(float(v), nd)


def pair_distance(a: np.ndarray, b: np.ndarray) -> float:
    d = adiff(a, b)
    return float(np.nanmean(d)) if np.isfinite(d).sum() >= 4 else float("nan")


def cluster_members(A: dict[str, np.ndarray], tau: float = TAU_RELATED) -> list[dict]:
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
            D[i, j] = D[j, i] = pair_distance(A[ids[i]], A[ids[j]])
            M[i, j] = M[j, i] = pair_distance(A[ids[i]], flip_angles(A[ids[j]]))
    rel = np.zeros((n, n), dtype=bool)
    flip = np.zeros((n, n), dtype=bool)
    for i in range(n):
        for j in range(n):
            if i == j or not (np.isfinite(D[i, j]) or np.isfinite(M[i, j])):
                continue
            d, m = D[i, j], M[i, j]
            use_flip = np.isfinite(m) and (not np.isfinite(d) or (m < 0.7 * d and d - m > 10.0))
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


def limb_errors(As: dict[str, dict[int, np.ndarray]], ids: list[str]) -> dict[str, dict]:
    """Leave-one-out limb errors with +-1 sample shift tolerance.

    As[id][s] = (m,8) angles (flip already applied) sampled with shift s in {-1,0,1} samples.
    Reference for member i = circular mean of the *other* members at shift 0.
    Returns {id: {"err": {limb: deg|nan}, "signed": {limb: deg|nan}}}.
    """
    out = {}
    for i in ids:
        others = [As[j][0] for j in ids if j != i]
        ref = circ_mean(np.stack(others), axis=0)  # (m,8)
        best_err = np.full(4, np.nan)
        best_signed = np.full(4, np.nan)
        for s in (-1, 0, 1):
            a = As[i][s]
            d = adiff(a, ref)  # (m,8)
            for li in range(4):
                cols = d[:, li * 2 : li * 2 + 2]
                if np.isfinite(cols).sum() < MIN_VALID_SAMPLES:
                    continue
                e = float(np.nanmean(cols))
                if not np.isfinite(best_err[li]) or e < best_err[li]:
                    best_err[li] = e
                    ea = elevation(a[:, li * 2 : li * 2 + 2])
                    er = elevation(ref[:, li * 2 : li * 2 + 2])
                    sd = np.nanmean(ea - er)
                    best_signed[li] = sd
        out[i] = {"err": dict(zip(LIMB_ORDER, best_err)), "signed": dict(zip(LIMB_ORDER, best_signed))}
    return out


def formation_score(pos: dict[str, np.ndarray]) -> tuple[float | None, dict]:
    """Team formation score from floor positions (metres): symmetric-fit residual + spacing evenness.

    - position error: mean distance each member must move to make the group mirror-symmetric
      about the vertical centre line (Hungarian match of points to their reflections, /2)
    - spacing error: median deviation of neighbour gaps (sorted by x) from the median gap
    Both graded with the 15/30/45 cm thresholds and averaged.
    """
    pts = np.array([p for p in pos.values() if np.all(np.isfinite(p))])
    if len(pts) < 3:
        return None, {}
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
def analyze(
    series: Series,
    beats: np.ndarray,
    counts: list[dict],
    beat_source: str,
    floors: dict[str, np.ndarray] | None,
    floor_method: str | None,
    bpm: float,
) -> dict:
    """Return {"judgements", "events", "summary"} per the kc-analysis-v3 contract."""
    fps = series.fps
    T = series.T
    dt = 1.0 / fps
    beat_period = 60.0 / bpm
    ids = series.ids
    ang = {m: seg_angles(series.kp[m]) for m in ids}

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
    if len(stops):
        errs, nbeat = signed_errors(t_adj_all, beats, offset)
        for s, t_adj, e, kb in zip(stops, t_adj_all, errs, nbeat):
            stop_events.append({**s, "tAdj": float(t_adj), "nearest": float(beats[kb]), "err": float(e), "gridIdx": 2 * int(kb)})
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
        for m in ids:
            ok = (series.kp[m][idx][:, :, 2] > CONF).sum(axis=1) >= 6
            if ok.mean() >= 0.5:
                present.append(m)
                occl[m] = bool(series.occluded[m][idx].mean() > 0.5)

        stagger = next((sg for sg in staggers if sg["t0"] <= tmid <= sg["t1"]), None)
        trans = next((tr for tr in transitions if tr["t0"] <= tmid <= tr["t1"]), None)

        members_out: dict[str, dict] = {}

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
            windows.append(win)
            continue

        # ---- build aligned angle samples per present member
        offs = {m: (stagger["lag"][stagger["order"].index(m)] if stagger and m in stagger["order"] else 0.0) for m in present}
        judged_ids = [m for m in present if (stagger is None or m in stagger["order"])]
        if stagger is not None:
            for m in present:
                if m not in judged_ids:
                    members_out[m] = empty_member("role-exempt")
        As_raw = {m: {s: sample_circ(ang[m], T, ts + offs[m] + s * dt) for s in (-1, 0, 1)} for m in judged_ids}
        # low-conf / occluded abstentions
        usable = []
        for m in judged_ids:
            a0 = As_raw[m][0]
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
                clusters = cluster_members({m: As_raw[m][0] for m in usable})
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
                    if len(clusters) > 1 and any(len(c["members"]) >= 2 for c in clusters[1:]):
                        tags.append("subgroup")
                        # second sub-group is judged within itself
                        for sub in clusters[1:]:
                            if len(sub["members"]) >= 2:
                                _judge_group(sub["members"], {m: sub["flipped"].get(m, False) for m in sub["members"]}, As_raw, members_out)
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

        _judge_group(comparable, flips, As_raw, members_out, legs_exempt=legs_exempt)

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
            mo["total"] = _round(mean_or_none([mo["arm"], mo["leg"], mo["timing"]]))
            mo["grade"] = grade_of_total(mo["total"])

        # ---- team
        live = [mo for mo in members_out.values() if not mo["abstain"]]
        arm = mean_or_none([mo["arm"] for mo in live])
        leg = mean_or_none([mo["leg"] for mo in live])
        timing = mean_or_none([mo["timing"] for mo in live])
        formation = None
        if floors is not None and floor_method == "manual-4pt":
            fi = idx
            pos = {}
            for m in comparable:
                p = floors[m][fi]
                if np.isfinite(p).all(axis=1).any():
                    pos[m] = np.nanmedian(p[np.isfinite(p).all(axis=1)], axis=0)
            formation, _ = formation_score(pos)
        total = mean_or_none([arm, leg, timing, formation])
        win.update(team={"arm": _round(arm), "leg": _round(leg), "timing": _round(timing),
                         "formation": _round(formation), "total": _round(total), "grade": grade_of_total(total)},
                   members=members_out, pattern=pattern, tags=tags)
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
                              "graded": timing_gradable}
    summary = summarize(windows, ids, counts)
    return {"windows": windows, "events": events, "summary": summary,
            "_stats": {"stopPoints": len(stop_events), "staggers": len(staggers), "transitions": len(transitions)}}


L_HIP_I, R_HIP_I, L_ANK_I, R_ANK_I = 11, 12, 15, 16


def _judge_group(group: list[str], flips: dict[str, bool], As_raw, members_out: dict, legs_exempt: bool = False) -> None:
    """Fill members_out[id] for a set of members doing the same (possibly mirrored) move."""
    As = {}
    for m in group:
        As[m] = {}
        for s in (-1, 0, 1):
            a = As_raw[m][s]
            As[m][s] = flip_angles(a) if flips.get(m) else a
    errs = limb_errors(As, group)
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
    judged = [w for w in windows if w["team"]["total"] is not None]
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
    # member totals
    mt: dict[str, float | None] = {}
    for m in ids:
        vals = [w["members"][m]["total"] for w in windows if m in w["members"] and w["members"][m]["total"] is not None]
        mt[m] = _round(float(np.mean(vals))) if vals else None
    ranked = sorted([m for m in ids if mt[m] is not None], key=lambda m: -mt[m])
    members = {}
    rank = {m: i + 1 for i, m in enumerate(ranked)}
    for m in ids:
        members[m] = {"total": mt[m], "rank": rank.get(m, len(ids))}
    return {
        "total": _round(mean_or_none([w["team"]["total"] for w in windows])),
        "arm": avg("arm"), "leg": avg("leg"), "timing": avg("timing"), "formation": avg("formation"),
        "gradeCounts": gc, "bestBar": best_bar, "members": members,
    }
