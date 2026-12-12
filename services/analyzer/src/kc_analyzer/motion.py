"""Per-member time series and event detectors: stop points, wave/canon stagger, transitions,
motion-derived beats (fallback when the video has no audio)."""

from __future__ import annotations

from dataclasses import dataclass, field

import numpy as np

from .config import L_ANK, L_HIP, L_SHO, L_WRI, R_ANK, R_HIP, R_SHO, R_WRI
from .geometry import CONF


@dataclass
class Series:
    """Member keypoints on the uniform analysis grid. kp is pixel-space (n,17,3), NaN when absent."""

    T: np.ndarray
    fps: float
    W: int
    H: int
    kp: dict[str, np.ndarray]
    occluded: dict[str, np.ndarray]
    idconf: dict[str, np.ndarray] = field(default_factory=dict)  # (n,) identity confidence 0-1 (NaN when absent)

    @property
    def ids(self) -> list[str]:
        return list(self.kp)

    def present(self, mid: str) -> np.ndarray:
        return np.isfinite(self.kp[mid][:, 0, 0]) | (self.kp[mid][:, :, 2] > 0).any(axis=1)


def build_series(frames, times: list[float], member_ids: list[str], fps: float, W: int, H: int) -> Series:
    n = len(frames)
    kp = {m: np.full((n, 17, 3), np.nan) for m in member_ids}
    occ = {m: np.zeros(n, dtype=bool) for m in member_ids}
    idc = {m: np.full(n, np.nan) for m in member_ids}
    scale = np.array([W, H, 1.0])
    for i, fr in enumerate(frames):
        for pid, p in fr.items():
            if pid in kp:
                kp[pid][i] = p.kp * scale
                occ[pid][i] = p.occluded
                idc[pid][i] = getattr(p, "id_conf", 1.0)
    return Series(T=np.asarray(times, dtype=float), fps=fps, W=W, H=H, kp=kp, occluded=occ, idconf=idc)


def torso_len(kp: np.ndarray) -> float:
    sho = (kp[:, L_SHO, :2] + kp[:, R_SHO, :2]) / 2
    hip = (kp[:, L_HIP, :2] + kp[:, R_HIP, :2]) / 2
    ok = (kp[:, [L_SHO, R_SHO, L_HIP, R_HIP], 2] > CONF).all(axis=1)
    d = np.linalg.norm(sho - hip, axis=1)[ok]
    return float(np.median(d)) if len(d) else float("nan")


def _smooth(x: np.ndarray) -> np.ndarray:
    """[1,2,1]/4 that tolerates NaN."""
    out = x.copy()
    for i in range(1, len(x) - 1):
        w = np.array([1.0, 2.0, 1.0])
        v = x[i - 1 : i + 2]
        ok = np.isfinite(v)
        if ok[1]:
            out[i] = float((w[ok] * v[ok]).sum() / w[ok].sum())
    return out


def joint_speed(kp: np.ndarray, joint: int, fps: float, torso: float) -> np.ndarray:
    """Speed of one joint in torso-lengths per second (central difference)."""
    n = len(kp)
    pos = kp[:, joint, :2].copy()
    pos[kp[:, joint, 2] < CONF] = np.nan
    s = np.full(n, np.nan)
    if not np.isfinite(torso) or torso <= 1:
        return s
    d = np.linalg.norm(pos[2:] - pos[:-2], axis=1) / (2.0 / fps)
    s[1:-1] = d / torso
    return _smooth(s)


LIMB_JOINT = {"lArm": L_WRI, "rArm": R_WRI, "lLeg": L_ANK, "rLeg": R_ANK}


def detect_stops(series: Series, min_peak: float = 1.6, max_after: float = 0.6) -> list[dict]:
    """Stop points: local speed minima right after a fast move of a wrist/ankle.

    A stop is the first local minimum of the joint's speed (torso-lengths/s) following a speed
    peak >= max(min_peak, 0.5 * member 95th percentile) whose value fell under 40% of the peak
    (and < 1.2 torso/s). Time is refined by a parabola through the minimum. Returns
    [{t, member, limb, peak}] sorted by time.
    """
    fps = series.fps
    stops = []
    kmax = int(max_after * fps)
    for mid in series.ids:
        kp = series.kp[mid]
        torso = torso_len(kp)
        for limb, joint in LIMB_JOINT.items():
            s = joint_speed(kp, joint, fps, torso)
            fin = s[np.isfinite(s)]
            if len(fin) < 8:
                continue
            thr = max(min_peak, 0.5 * float(np.percentile(fin, 95)))
            i = 2
            while i < len(s) - 2:
                if np.isfinite(s[i]) and s[i] >= thr and s[i] >= s[i - 1] and s[i] > s[i + 1]:
                    pk = s[i]
                    found = None
                    for j in range(i + 1, min(i + kmax, len(s) - 1)):
                        if not (np.isfinite(s[j]) and np.isfinite(s[j - 1]) and np.isfinite(s[j + 1])):
                            continue
                        if s[j] <= s[j - 1] and s[j] <= s[j + 1] and s[j] <= 0.4 * pk and s[j] < 1.2:
                            found = j
                            break
                    if found is not None:
                        j = found
                        y0, y1, y2 = s[j - 1], s[j], s[j + 1]
                        den = y0 - 2 * y1 + y2
                        off = 0.5 * (y0 - y2) / den if abs(den) > 1e-9 else 0.0
                        off = float(np.clip(off, -0.5, 0.5))
                        stops.append({"t": float(series.T[j] + off / fps), "member": mid, "limb": limb, "peak": float(pk)})
                        i = j + 1
                        continue
                i += 1
    stops.sort(key=lambda d: d["t"])
    return stops


# ------------------------------------------------------------------ stagger (wave / canon)
def arm_elevation_series(series: Series, mid: str) -> np.ndarray:
    """Mean arm elevation relative to the shoulders, in torso lengths (up positive), NaN-filled by
    linear interpolation over short gaps."""
    kp = series.kp[mid]
    torso = torso_len(kp)
    n = len(kp)
    if not np.isfinite(torso) or torso <= 1:
        return np.full(n, np.nan)
    vals = []
    for sho, wri in ((L_SHO, L_WRI), (R_SHO, R_WRI)):
        ok = (kp[:, sho, 2] > CONF) & (kp[:, wri, 2] > CONF)
        v = np.where(ok, (kp[:, sho, 1] - kp[:, wri, 1]) / torso, np.nan)
        vals.append(v)
    e = np.nanmean(np.stack(vals), axis=0) if n else np.array([])
    idx = np.arange(n)
    fin = np.isfinite(e)
    if fin.sum() < 4:
        return np.full(n, np.nan)
    filled = np.interp(idx, idx[fin], e[fin])
    # do not fabricate across long gaps
    gap = np.zeros(n, dtype=bool)
    last = -10**9
    for i in range(n):
        if fin[i]:
            last = i
        gap[i] = i - last > 4
    nxt = 10**9
    for i in range(n - 1, -1, -1):
        if fin[i]:
            nxt = i
        gap[i] |= nxt - i > 4
    filled[gap] = np.nan
    return filled


def best_lag(x: np.ndarray, y: np.ndarray, max_lag: int) -> tuple[float, float]:
    """Lag (samples, + means `y` happens later than `x`) maximising normalised correlation.
    Returns (lag_samples_refined, rho). NaN rows are ignored pairwise."""
    best = (0.0, -1.0)
    rhos = {}
    for lag in range(-max_lag, max_lag + 1):
        if lag >= 0:
            a, b = x[: len(x) - lag], y[lag:]
        else:
            a, b = x[-lag:], y[: len(y) + lag]
        ok = np.isfinite(a) & np.isfinite(b)
        if ok.sum() < max(8, 0.5 * len(x)):
            rhos[lag] = -1.0
            continue
        aa, bb = a[ok] - a[ok].mean(), b[ok] - b[ok].mean()
        den = np.sqrt((aa**2).sum() * (bb**2).sum())
        rhos[lag] = float((aa * bb).sum() / den) if den > 1e-9 else -1.0
    lag_best = max(rhos, key=rhos.get)
    rho = rhos[lag_best]
    refined = float(lag_best)
    if -max_lag < lag_best < max_lag:
        y0, y1, y2 = rhos[lag_best - 1], rho, rhos[lag_best + 1]
        den = y0 - 2 * y1 + y2
        if abs(den) > 1e-9 and min(y0, y2) > -1:
            refined += float(np.clip(0.5 * (y0 - y2) / den, -0.5, 0.5))
    best = (refined, rho)
    return best


def _x_order(series: Series, ids: list[str], i0: int, i1: int) -> list[str]:
    def mx(m):
        k = series.kp[m][i0:i1]
        x = (k[:, L_HIP, 0] + k[:, R_HIP, 0]) / 2
        return float(np.nanmedian(x)) if np.isfinite(x).any() else 1e9

    return sorted(ids, key=mx)


def stagger_in_span(series: Series, E: dict[str, np.ndarray], i0: int, i1: int, beat_period: float,
                    min_lag: float = 0.09, min_rho: float = 0.55) -> dict | None:
    """Detect a monotone lag chain (wave / canon) over samples [i0, i1). None if the group is in unison."""
    fps = series.fps
    ids = []
    for m, e in E.items():
        seg = e[i0:i1]
        if np.isfinite(seg).mean() >= 0.8 and np.nanstd(seg) >= 0.15:
            ids.append(m)
    if len(ids) < 3:
        return None
    order = _x_order(series, ids, i0, i1)
    max_lag = int(round(0.45 * fps))
    lags, rhos = [], []
    for a, b in zip(order[:-1], order[1:]):
        lag, rho = best_lag(E[a][i0:i1], E[b][i0:i1], max_lag)
        if abs(lag) >= max_lag - 0.75:  # peak on the search boundary = periodic-signal ambiguity
            rho = -1.0
        lags.append(lag / fps)
        rhos.append(rho)
    # longest run of consecutive well-correlated pairs
    best_run = (0, 0)
    start = None
    for k, r in enumerate(rhos + [-1.0]):
        if r >= min_rho and start is None:
            start = k
        if r < min_rho and start is not None:
            if k - start > best_run[1] - best_run[0]:
                best_run = (start, k)
            start = None
    s, e_ = best_run
    if e_ - s < 2:  # need >= 3 members => >= 2 steps
        return None
    chain = order[s : e_ + 1]
    steps = np.array(lags[s:e_])
    med = float(np.median(steps))
    if abs(med) < min_lag:
        return None
    same_sign = float(np.mean(np.sign(steps) == np.sign(med)))
    if same_sign < 0.75 or float(np.mean(np.abs(steps))) < min_lag or float(np.min(np.abs(steps))) < 0.05:
        return None
    mag = np.abs(steps)
    cv = float(np.std(mag) / np.mean(mag)) if np.mean(mag) > 0 else None
    offsets = np.concatenate([[0.0], np.cumsum(steps)])
    offsets -= offsets.min()
    hb = beat_period / 2.0
    mean_mag = float(np.mean(mag))
    near_grid = np.mean([abs(((m / hb) + 0.5) % 1.0 - 0.5) * hb < 0.2 * hb for m in mag])
    kind = "canon" if (mean_mag >= 0.8 * hb and near_grid >= 0.5) else "wave"
    return {
        "kind": kind,
        "direction": "left-to-right" if med > 0 else "right-to-left",
        "order": chain,
        "lag": [float(v) for v in offsets],
        "spacingCv": cv,
        "meanStep": mean_mag,
        "rho": float(np.mean(rhos[s:e_])),
    }


def detect_staggers(series: Series, beat_period: float, span: float = 2.0, hop: float = 0.5) -> list[dict]:
    """Sliding-window stagger detection, merged into segments with per-member offsets."""
    fps = series.fps
    E = {m: arm_elevation_series(series, m) for m in series.ids}
    n = len(series.T)
    L = int(round(span * fps))
    H = max(int(round(hop * fps)), 1)
    hits = []
    for i0 in range(0, max(n - L, 0) + 1, H):
        res = stagger_in_span(series, E, i0, min(i0 + L, n), beat_period)
        if res:
            hits.append((i0, min(i0 + L, n), res))
    segs: list[dict] = []
    for i0, i1, res in hits:
        if segs and i0 <= segs[-1]["_i1"] and segs[-1]["kind"] == res["kind"] and segs[-1]["direction"] == res["direction"]:
            segs[-1]["_i1"] = i1
            segs[-1]["_res"].append(res)
        else:
            segs.append({"kind": res["kind"], "direction": res["direction"], "_i0": i0, "_i1": i1, "_res": [res]})
    out = []
    for sg in segs:
        i0, i1 = sg["_i0"], sg["_i1"]
        full = stagger_in_span(series, E, i0, i1, beat_period) or sg["_res"][len(sg["_res"]) // 2]
        out.append({**full, "t0": float(series.T[i0]), "t1": float(series.T[min(i1, n) - 1] + 1.0 / fps)})
    return out


# ------------------------------------------------------------------ transitions
def hip_speed(series: Series, mid: str) -> np.ndarray:
    """Net hip-centre speed over +-0.3 s in torso lengths / s."""
    kp = series.kp[mid]
    torso = torso_len(kp)
    n = len(kp)
    s = np.full(n, np.nan)
    if not np.isfinite(torso) or torso <= 1:
        return s
    hip = (kp[:, L_HIP, :2] + kp[:, R_HIP, :2]) / 2
    hip[(kp[:, [L_HIP, R_HIP], 2] < CONF).any(axis=1)] = np.nan
    k = max(int(round(0.3 * series.fps)), 1)
    for i in range(k, n - k):
        d = np.linalg.norm(hip[i + k] - hip[i - k]) / (2 * k / series.fps)
        s[i] = d / torso
    return s


def detect_transitions(series: Series, thr: float = 2.5, min_dur: float = 0.8, frac: float = 0.5) -> list[dict]:
    """Formation transitions: >= `frac` of present members travel faster than `thr` torso-lengths/s."""
    n = len(series.T)
    speeds = {m: hip_speed(series, m) for m in series.ids}
    moving = np.zeros(n)
    present = np.zeros(n)
    for m, s in speeds.items():
        ok = np.isfinite(s)
        present += ok
        moving += ok & (s > thr)
    flag = (present >= 2) & (moving >= np.maximum(2, np.ceil(frac * present)))
    out = []
    i = 0
    while i < n:
        if flag[i]:
            j = i
            while j + 1 < n and flag[j + 1]:
                j += 1
            if (j - i + 1) / series.fps >= min_dur:
                t0, t1 = float(series.T[i]), float(series.T[j] + 1 / series.fps)
                movers, dep, arr = [], [], []
                for m, s in speeds.items():
                    seg = s[max(i - 3, 0) : j + 4]
                    fin = np.isfinite(seg)
                    if fin.sum() < 3 or not (seg[fin] > thr).any():
                        continue
                    idx = np.where(fin & (seg > thr))[0]
                    movers.append(m)
                    dep.append(float(series.T[max(i - 3, 0) + idx[0]]))
                    arr.append(float(series.T[max(i - 3, 0) + idx[-1]]))
                if len(movers) >= 2:
                    out.append({
                        "t0": t0, "t1": t1, "movers": movers,
                        "departSpreadSec": float(np.ptp(dep)), "arriveSpreadSec": float(np.ptp(arr)),
                        "departT": float(np.min(dep)), "arriveT": float(np.max(arr)),
                    })
            i = j + 1
        else:
            i += 1
    return out


# ------------------------------------------------------------------ motion-derived beats
def motion_beats(series: Series, stops: list[dict], duration: float, lo: float = 90.0, hi: float = 175.0) -> dict | None:
    """Fallback tempo for videos without audio.

    Group motion energy (mean wrist/ankle speed over members) -> autocorrelation -> period in
    [60/hi, 60/lo] s; phase by aligning stop points to the grid. Much less reliable than
    `beat-this` on real audio - always flagged "motion-derived".
    """
    fps = series.fps
    n = len(series.T)
    acc = np.zeros(n)
    cnt = np.zeros(n)
    for m in series.ids:
        torso = torso_len(series.kp[m])
        for joint in (L_WRI, R_WRI, L_ANK, R_ANK):
            s = joint_speed(series.kp[m], joint, fps, torso)
            ok = np.isfinite(s)
            acc[ok] += np.minimum(s[ok], 8.0)
            cnt[ok] += 1
    e = np.where(cnt > 0, acc / np.maximum(cnt, 1), 0.0)
    if n < fps * 4 or e.std() < 1e-6:
        return None
    # remove slow trends (phrase-level energy) so the beat-scale periodicity can show
    k = max(int(round(1.0 * fps)), 3)
    trend = np.convolve(np.pad(e, (k, k), mode="edge"), np.ones(2 * k + 1) / (2 * k + 1), mode="valid")[: n]
    e = e - trend
    e = e - e.mean()
    ac = np.correlate(e, e, mode="full")[n - 1 :]
    ac = ac / (ac[0] + 1e-9)
    lags = np.arange(len(ac)) / fps
    cand = [k_ for k_ in range(2, len(ac) - 1) if 0.3 <= lags[k_] <= min(2.2, lags[-1]) and ac[k_] > 0.05
            and ac[k_] >= ac[k_ - 1] and ac[k_] >= ac[k_ + 1]]
    if not cand:
        return None
    k_best = max(cand, key=lambda k_: ac[k_])
    y0, y1, y2 = ac[k_best - 1], ac[k_best], ac[k_best + 1]
    den = y0 - 2 * y1 + y2
    off = 0.5 * (y0 - y2) / den if abs(den) > 1e-9 else 0.0
    period = (k_best + float(np.clip(off, -0.5, 0.5))) / fps
    # fold the dominant motion period into the beat range (moves usually repeat every 1-2 beats)
    while 60.0 / period < lo:
        period /= 2.0
    while 60.0 / period > hi:
        period *= 2.0
    bpm = 60.0 / period
    # phase from stop points
    ts = np.array([s["t"] for s in stops]) if stops else np.array([])
    if len(ts) >= 4:
        z = np.exp(2j * np.pi * ts / period).sum()
        phase = (np.angle(z) / (2 * np.pi)) * period
        strength = float(abs(z) / len(ts))
    else:
        phase, strength = 0.0, 0.0
    t0 = phase % period
    beats = np.arange(t0, duration + 1e-9, period)
    return {"bpm": float(bpm), "period": float(period), "beats": beats, "acf": float(ac[k_best]), "phaseStrength": strength}
