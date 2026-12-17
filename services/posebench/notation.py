"""Cheer notation: every count as a held shape on the cheer grid, and what each arm does between holds.

Cheer arms are not free dance: a count lands on a shape (low V, T, high V, up, punch front, hands on
hips, ...) and HOLDS it; between two holds the arm travels a known way (straight snap, a circle in the
body plane, a punch out and back). A 3D estimate of a held T still wobbles by 15-30 deg from frame to
frame (wide sleeves, motion blur at 15 fps, monocular depth), which looks like the dancer dipping and
coming back. The dancer did not do that. This module reads the motion as notation and plays it back
clean:

  hold        per arm and count: the frames around the landing where the arm stays put (the landing
              frame is the slowest frame within +-0.45 beat of the group's landing)
  shape       a straight arm (3D elbow < 40 deg, or the 2D model sees it straight at full reach) is snapped
              to the grid: elevation -90 / -45 / 0 / 45 / 90 deg, heading side / front / across / back; a
              hold more than SNAP_TOL from every grid shape is kept as measured ("unclear"). A bent arm is
              named (hands on hips, dagger, hand to head, across the chest, folded) and held as measured.
  transition  from one hold to the next, named only (motion_units.classify_path): stay, direct (straight
              snap), circle (in the body plane), punch (out and back), roll / via; the travel itself is
              kept as measured
  playback    the measured motion, de-spiked and lightly smoothed, with every hold of at least
              MIN_HOLD_S held still on its snapped shape; bone lengths are the dancer's own medians

The notation (per count: both arms' shapes, transitions, legs) is what generation composes and what
evaluation can compare without the per-frame wobble.

usage: python notation.py <window id> [--member N (1-based, default: the window's reference member)]
       [--render out.mp4 [--from s --to s]]
Outputs <work_root>/notation/<window id>.json (private: derived from the videos).
"""

from __future__ import annotations

import argparse
import itertools
import json
import re
import sys

import numpy as np
from scipy.signal import savgol_filter

from clips import work_root
from motion_units import classify_path
from pilot_eval import L_ELB, L_HIP, L_SHO, L_WRI, R_ELB, R_HIP, R_SHO, R_WRI, angle, body_frame, load_session, unit

OUT = np.array([-1.0, 1.0, 1.0])  # body frame x = dancer's left; the right arm is mirrored so +x = outward
ARM = {"L": (L_SHO, L_ELB, L_WRI), "R": (R_SHO, R_ELB, R_WRI)}
STRAIGHT_DEG = 40.0  # elbow bend below which an arm counts as straight (3D estimates bend straight arms 6-20 deg)
STRAIGHT_2D_DEG, STRAIGHT_2D_REACH = 30.0, 0.75  # or: 2D elbow bend below this at >= this share of full reach
SNAP_TOL = 28.0  # a straight hold further than this from every grid shape is kept as measured
HOLD_DEV = 12.0  # frames within this of the landing pose belong to the hold
HOLD_SPEED = 200.0  # deg/s; slower than this the arm is held (a snap at 157 bpm moves 600-1200 deg/s)
PASS_SPEED = 420.0  # the slowest frame around a landing still faster than this: the arm passes, no hold
GRID_EL = np.array([-90.0, -45.0, 0.0, 45.0, 90.0])
# heading of a straight arm, deg: 0 = out to the side, 90 = front, 180 = across the body, -90 = behind.
# Cheer arms live in the body plane; on clip-54 the straight holds' headings pile up at -15..+30 deg
# (monocular depth noise plus a slight forward bias), real fronts near 90. So the side plane takes
# everything from -50 to +55 deg; diagonal-front headings are not separated from depth noise.
HEADINGS = ((-50.0, 55.0, 0.0, "side"), (55.0, 125.0, 90.0, "front"), (125.0, 181.0, 180.0, "across"),
            (-181.0, -150.0, 180.0, "across"), (-150.0, -50.0, -90.0, "back"))
EL_KO = {-90: "아래", -45: "아래 대각", 0: "수평", 45: "위 대각", 90: "위"}
AZ_KO = {"side": "옆", "front": "앞", "across": "안쪽", "back": "뒤"}
BENT_KO = {"hand on hip": "허리에 손", "bent up (dagger)": "팔꿈치 굽혀 위로", "hand to head": "머리 위/옆에 손",
           "across the chest": "가슴 앞 접기", "folded": "팔 접기"}


# ---------------------------------------------------------------- geometry


def arm_uf(k3m: np.ndarray, side: str) -> tuple[np.ndarray, np.ndarray]:
    """Upper-arm and forearm unit directions in the body frame, mirrored so +x points outward for both arms."""
    s, e, w = ARM[side]
    R = body_frame(k3m)
    u = unit(np.einsum("fij,fj->fi", R, k3m[:, e] - k3m[:, s]))
    f = unit(np.einsum("fij,fj->fi", R, k3m[:, w] - k3m[:, e]))
    if side == "R":
        u, f = u * OUT, f * OUT
    return u, f


def el_az(h: np.ndarray) -> tuple[float, float]:
    return float(np.degrees(np.arcsin(np.clip(h[1], -1, 1)))), float(np.degrees(np.arctan2(h[2], h[0])))


def from_el_az(el: float, az: float) -> np.ndarray:
    e, a = np.radians(el), np.radians(az)
    return np.array([np.cos(e) * np.cos(a), np.sin(e), np.cos(e) * np.sin(a)])


def snap_straight(h: np.ndarray) -> dict:
    """Nearest grid direction to a straight arm's shoulder->hand direction: heading by the windows above,
    then the nearest of the five elevations in that heading's vertical plane."""
    _, az = el_az(h)
    ga, head = next((c, n) for lo, hi, c, n in HEADINGS if lo <= az < hi)
    best = min(GRID_EL, key=lambda ge: float(angle(h, from_el_az(ge, 0.0 if abs(ge) == 90 else ga))))
    ge = float(best)
    g = from_el_az(ge, 0.0 if abs(ge) == 90 else ga)
    dev = float(angle(h, g))
    if abs(ge) == 90:
        name, ko = ("up", "위") if ge > 0 else ("down", "아래")
    else:
        name = f"{head} {int(ge):+d}"
        ko = f"{AZ_KO[head]} {EL_KO[int(ge)]}"
    return {"kind": "straight", "name": name, "ko": ko + " 뻗기", "u": g, "f": g, "dev": dev,
            "el": int(ge), "az": int(ga)}


def bent_name(u: np.ndarray, f: np.ndarray) -> str:
    from moves import name_arm  # right-arm frame there: out = -x
    return name_arm(u * OUT, f * OUT)[0]


def shape_of(u: np.ndarray, f: np.ndarray, bent_lib: dict, straight_2d: bool = False) -> dict:
    """Snapped shape of one held arm (outward frame). straight_2d: the 2D cross-check model sees this arm
    straight at (nearly) full reach in the image, which a sleeve-bent 3D elbow does not overrule."""
    elbow = float(angle(u, f))
    if elbow < STRAIGHT_DEG or straight_2d:
        s = snap_straight(unit(u + f))
        if s["dev"] <= SNAP_TOL:
            return s
        return {"kind": "unclear", "name": "unclear straight", "ko": "불분명(측정값 유지)", "u": unit(u + f),
                "f": unit(u + f), "dev": s["dev"]}
    # A bent arm is named but played as measured (held still): the elbow angle of a sleeved arm is the
    # least reliable part of the estimate, and a library shape put bends where the video had none
    # (Gemini review of the first version). bent_lib only reports how far the hold is from the typical one.
    n = bent_name(u, f)
    dev = float((angle(u, bent_lib[n][0]) + angle(f, bent_lib[n][1])) / 2) if n in bent_lib else 0.0
    return {"kind": "bent", "name": n, "ko": BENT_KO.get(n, n), "u": u, "f": f, "dev": dev}


def minjerk(s: np.ndarray) -> np.ndarray:
    return 10 * s ** 3 - 15 * s ** 4 + 6 * s ** 5


def ang_speed(h: np.ndarray, fps: float) -> np.ndarray:
    sp = np.full(len(h), np.nan)
    sp[1:] = angle(h[1:], h[:-1]) * fps
    sp[0] = sp[1] if len(h) > 1 else np.nan
    from scipy.ndimage import median_filter
    filled = np.where(np.isfinite(sp), sp, np.nanmax(sp[np.isfinite(sp)]) if np.isfinite(sp).any() else 0)
    return median_filter(filled, size=3, mode="nearest")


# ---------------------------------------------------------------- holds and transitions


def find_holds(h: np.ndarray, ok: np.ndarray, centres: np.ndarray, fps: float, beat_s: float) -> list[dict | None]:
    """Per count: the hold of one arm around the landing frame, or None when the arm passes through."""
    sp = ang_speed(h, fps)
    reach = max(1, round(0.45 * beat_s * fps))
    out: list[dict | None] = []
    for i, c in enumerate(centres):
        lo_lim = (centres[i - 1] + c) // 2 + 1 if i else max(0, c - 2 * reach)
        hi_lim = (c + centres[i + 1]) // 2 if i + 1 < len(centres) else min(len(h) - 1, c + 2 * reach)
        win = [f for f in range(max(lo_lim, c - reach), min(hi_lim, c + reach) + 1) if ok[f]]
        if not win:
            out.append(None)
            continue
        f0 = min(win, key=lambda f: sp[f])
        if sp[f0] > PASS_SPEED:
            out.append(None)
            continue
        a = b = f0
        while a - 1 >= lo_lim and ok[a - 1] and angle(h[a - 1], h[f0]) < HOLD_DEV and sp[a - 1] < HOLD_SPEED:
            a -= 1
        while b + 1 <= hi_lim and ok[b + 1] and angle(h[b + 1], h[f0]) < HOLD_DEV and sp[b + 1] < HOLD_SPEED:
            b += 1
        out.append({"land": int(f0), "a": int(a), "b": int(b)})
    return out


def signed_front_sweep(v: np.ndarray, min_proj: float = 0.45) -> float:
    """Signed angle (deg) the arm turns around the shoulder as seen from the front (+ = outward-up first)."""
    p = np.linalg.norm(v[:, :2], axis=1)
    th = np.arctan2(v[:, 1], v[:, 0])
    acc = 0.0
    for j in range(1, len(v)):
        if p[j] >= min_proj and p[j - 1] >= min_proj:
            acc += (th[j] - th[j - 1] + np.pi) % (2 * np.pi) - np.pi
    return float(np.degrees(acc))


# Canonical shoulder-local outward body geometry (+x out from shoulder, +y up, +z forward) used to keep
# interpolated arm paths from slicing through the dancer's chest or face.
_BP_SHO = np.array([0.145, 0.50, 0.0])  # shoulder position relative to torso midline at hip height
_BP_LU, _BP_LF = 0.25, 0.225
_BP_TORSO_RX, _BP_TORSO_RZ = 0.132, 0.105
_BP_HEAD_C, _BP_HEAD_R = np.array([0.0, 0.695, 0.015]), 0.115
_BP_PROBE_S = np.linspace(0.10, 0.90, 17)
_BP_BENT_COS = float(np.cos(np.radians(STRAIGHT_DEG)))


def _slerp_batch(p: np.ndarray, q: np.ndarray, s: np.ndarray) -> np.ndarray:
    """Spherical linear interpolation between unit vector(s) `p` and `q` at parameters `s` in [0, 1]."""
    p = np.asarray(p, float)
    q = np.asarray(q, float)
    s = np.asarray(s, float)
    if p.ndim == 1:
        p = np.broadcast_to(p[None, :], (len(s), 3))
    if q.ndim == 1:
        q = np.broadcast_to(q[None, :], (len(s), 3))
    dots = np.clip((p * q).sum(axis=-1), -1.0, 1.0)
    om = np.arccos(dots)
    sin_om = np.sin(om)
    out = np.empty_like(p)
    small = om < 1e-3
    anti = om > (np.pi - 1e-3)
    mid = (~small) & (~anti)
    if small.any():
        w = s[small, None]
        out[small] = (1.0 - w) * p[small] + w * q[small]
    if mid.any():
        sm = s[mid, None]
        omm = om[mid, None]
        out[mid] = (np.sin((1.0 - sm) * omm) * p[mid] + np.sin(sm * omm) * q[mid]) / sin_om[mid, None]
    if anti.any():
        # Antipodal vectors: rotate strictly through the outward (+x) or forward (+z) half-space, never inward
        # through the chest. When |pa_x| <= 0.9, e_x - pa_x * pa has ortho_x = sqrt(1 - pa_x^2) >= 0.436;
        # otherwise |pa_z| < 0.436, so e_z - pa_z * pa has ortho_z = sqrt(1 - pa_z^2) >= 0.90.
        pa = p[anti]
        sa = s[anti, None]
        ref = np.tile(np.array([1.0, 0.0, 0.0]), (len(pa), 1))
        alt = np.tile(np.array([0.0, 0.0, 1.0]), (len(pa), 1))
        ref = np.where(np.abs(pa[:, :1]) > 0.9, alt, ref)
        ortho = unit(ref - (ref * pa).sum(-1, keepdims=True) * pa)
        out[anti] = np.cos(sa * np.pi) * pa + np.sin(sa * np.pi) * ortho
    return unit(out)


def _arm_body_clearance(u: np.ndarray, f: np.ndarray) -> tuple[float, float]:
    """Minimum normalised distance (>=1.0 means clear) of forearm/hand samples from torso cylinder and head sphere."""
    u = np.asarray(u, float)
    f = np.asarray(f, float)
    if u.ndim == 1:
        u, f = u[None, :], f[None, :]
    elb = _BP_SHO[None, :] + _BP_LU * u  # (N, 3)
    tr_min, hd_min = 999.0, 999.0
    for alpha in (0.5, 0.75, 1.0, 1.2):
        pt = elb + (alpha * _BP_LF) * f
        in_y = (pt[:, 1] >= -0.05) & (pt[:, 1] <= 0.52)
        if in_y.any():
            tr = np.hypot(pt[in_y, 0] / _BP_TORSO_RX, pt[in_y, 2] / _BP_TORSO_RZ)
            tr_min = min(tr_min, float(np.min(tr)))
        hd = np.linalg.norm(pt - _BP_HEAD_C[None, :], axis=-1) / _BP_HEAD_R
        hd_min = min(hd_min, float(np.min(hd)))
    return tr_min, hd_min


def _bend_waypoint(ua: np.ndarray, fa: np.ndarray, ub: np.ndarray, fb: np.ndarray) -> tuple[np.ndarray, np.ndarray] | None:
    """Return a torso/face-clearing midpoint `(um, fm)` if direct slerp passes through the body or sweeps
    vertically with an inward-folded forearm (e.g. hip <-> ear/head); otherwise None."""
    pu = _slerp_batch(ua, ub, _BP_PROBE_S)
    pf = _slerp_batch(fa, fb, _BP_PROBE_S)
    tr_a, hd_a = _arm_body_clearance(ua, fa)
    tr_b, hd_b = _arm_body_clearance(ub, fb)
    tr_mid, hd_mid = _arm_body_clearance(pu, pf)
    bad_torso = tr_mid < 1.02 and tr_mid < min(tr_a, tr_b) - 0.03
    bad_head = hd_mid < 1.02 and hd_mid < min(hd_a, hd_b) - 0.03
    both_bent_out = (
        float(np.dot(ua, fa)) < _BP_BENT_COS
        and float(np.dot(ub, fb)) < _BP_BENT_COS
        and float(ua[0]) > 0.25
        and float(ub[0]) > 0.25
    )
    hip_ear_like = both_bent_out and fa[0] < -0.35 and fb[0] < -0.35 and abs(float(ub[1] - ua[1])) > 0.45
    if not (bad_torso or bad_head or hip_ear_like):
        return None

    u_avg = 0.5 * (ua + ub)
    f_avg = 0.5 * (fa + fb)
    y_u = float(np.clip(u_avg[1], -0.75, 0.45))
    y_f = float(np.clip(f_avg[1], -0.75, 0.45))
    # Candidate outward/forward midpoints ordered from least detour to widest clearance
    if hip_ear_like:
        cands = [
            (unit(np.array([max(0.80, float(u_avg[0]) + 0.35), float(np.clip(u_avg[1], -0.4, 0.45)), max(0.35, float(u_avg[2]) + 0.35)])),
             unit(np.array([0.35, float(np.clip(f_avg[1], -0.4, 0.45)), 0.90]))),
            (unit(np.array([0.85, float(np.clip(u_avg[1], -0.4, 0.45)), 0.52])),
             unit(np.array([0.55, float(np.clip(f_avg[1], -0.4, 0.45)), 0.83]))),
            (unit(np.array([0.92, float(np.clip(u_avg[1], -0.4, 0.45)), 0.38])),
             unit(np.array([0.85, float(np.clip(f_avg[1], -0.4, 0.45)), 0.52]))),
        ]
    else:
        cands = [
            # Gentle forward push keeping current height/lateral angle (minimal path detour)
            (unit(np.array([float(u_avg[0]), y_u, max(0.60, float(u_avg[2]) + 0.60)])),
             unit(np.array([float(f_avg[0]), y_f, max(0.60, float(f_avg[2]) + 0.60)]))),
            # Forward-first arc (keeps z high immediately when leaving/entering across-body poses)
            (unit(np.array([-0.40, y_u, 0.91])), unit(np.array([-0.40, y_f, 0.91]))),
            (unit(np.array([0.0, y_u, 1.0])), unit(np.array([0.0, y_f, 1.0]))),
            (unit(np.array([0.25, y_u, 0.96])), unit(np.array([0.20, y_f, 0.97]))),
            (unit(np.array([0.45, y_u, 0.88])), unit(np.array([0.35, y_f, 0.93]))),
            (unit(np.array([0.65, y_u, 0.75])), unit(np.array([0.55, y_f, 0.83]))),
            # Outward-forward arc (clears head sphere on low <-> ear/head moves)
            (unit(np.array([0.85, max(0.0, y_u), 0.52])), unit(np.array([0.60, max(0.0, y_f), 0.80]))),
            (unit(np.array([0.92, 0.20, 0.34])), unit(np.array([0.85, 0.30, 0.43]))),
            (unit(np.array([0.85, 0.35, 0.39])), unit(np.array([0.35, 0.55, 0.76]))),
            (unit(np.array([0.92, 0.40, 0.05])), unit(np.array([0.45, 0.75, 0.48]))),
        ]
    base_clr = min(tr_mid, hd_mid)
    end_clr = min(tr_a, tr_b, hd_a, hd_b)
    # Require >= 1.05 when both endpoints are clear; when an endpoint itself sits on the body (e.g. hip or
    # across-low), stop at the first low-detour candidate that clears the interior without dipping below the endpoints.
    tgt_clr = min(1.05, max(end_clr, 0.90))
    best_wp: tuple[np.ndarray, np.ndarray] | None = None
    best_clr = -1.0
    for um, fm in cands:
        qu = _slerp_batch(_slerp_batch(ua, um, _BP_PROBE_S), _slerp_batch(um, ub, _BP_PROBE_S), _BP_PROBE_S)
        qf = _slerp_batch(_slerp_batch(fa, fm, _BP_PROBE_S), _slerp_batch(fm, fb, _BP_PROBE_S), _BP_PROBE_S)
        tr_c, hd_c = _arm_body_clearance(qu, qf)
        clr = min(tr_c, hd_c)
        if clr >= tgt_clr and clr > base_clr + 0.02:
            return um, fm
        if clr > best_clr:
            best_clr, best_wp = clr, (um, fm)
    if best_wp is None or best_clr <= base_clr + 0.02:
        return None
    return best_wp


def bend_path(ua, fa, ub, fb, n: int, prof: np.ndarray | None = None) -> tuple[np.ndarray, np.ndarray]:
    """Interpolate outward-frame upper-arm and forearm directions from `(ua, fa)` to `(ub, fb)`.

    Uses direct slerp when clear of the body, or a smooth quadratic spherical Bezier through an
    outward/forward waypoint when direct slerp would drive the hand through the torso/face (e.g.
    across-body or hip <-> ear/head moves). Deterministic from endpoints alone so frame-by-frame
    queries (`n=2, prof=[0, mj]`) match full-path queries identically.
    """
    s = minjerk(np.linspace(0, 1, n)) if prof is None else np.asarray(prof, float)
    ua_u, fa_u = unit(np.asarray(ua, float)), unit(np.asarray(fa, float))
    ub_u, fb_u = unit(np.asarray(ub, float)), unit(np.asarray(fb, float))
    wp = _bend_waypoint(ua_u, fa_u, ub_u, fb_u)
    if wp is None:
        return _slerp_batch(ua_u, ub_u, s), _slerp_batch(fa_u, fb_u, s)
    um, fm = wp
    pu = _slerp_batch(_slerp_batch(ua_u, um, s), _slerp_batch(um, ub_u, s), s)
    pf = _slerp_batch(_slerp_batch(fa_u, fm, s), _slerp_batch(fm, fb_u, s), s)
    return pu, pf


def bent_library(arms: list[tuple[np.ndarray, np.ndarray, list]]) -> dict:
    """Median upper-arm / forearm direction of every named bent shape over the given holds."""
    acc: dict[str, list] = {}
    for u, f, holds in arms:
        for hd in holds:
            if hd is None:
                continue
            sl = slice(hd["a"], hd["b"] + 1)
            mu, mf = unit(np.nanmedian(u[sl], 0)), unit(np.nanmedian(f[sl], 0))
            if np.isnan(mu).any() or np.isnan(mf).any() or angle(mu, mf) < STRAIGHT_DEG:
                continue
            acc.setdefault(bent_name(mu, mf), []).append((mu, mf))
    return {n: (unit(np.median([x[0] for x in v], 0)), unit(np.median([x[1] for x in v], 0)))
            for n, v in acc.items() if len(v) >= 3}


MIN_HOLD_S = 0.12  # a hold shorter than this is a landing in passing: the arm is left as measured


def notate_arm(u: np.ndarray, f: np.ndarray, ok: np.ndarray, holds: list, bent_lib: dict, fps: float,
               straight2d: np.ndarray | None = None):
    """Shapes per count, the kind of travel between holds, and the clean playback (u, f per frame) of one arm.

    Playback changes as little as possible: the measured motion, de-spiked and lightly smoothed, except
    inside holds of at least MIN_HOLD_S, which are held still on their snapped shape (one frame of blend on
    each side). An earlier version also re-drew every transition from rules (min-jerk snaps, body-plane
    circles); a blind review (Gemini, clip-54 centre, 15-45 s) rated it less faithful to the video than the
    raw estimate, so the travel between holds is no longer replaced."""
    h = unit(u + f)
    cu, cf = smooth_dirs(u), smooth_dirs(f)
    min_len = max(2, round(MIN_HOLD_S * fps))
    shapes: list[dict | None] = []
    for hd in holds:
        if hd is None:
            shapes.append(None)
            continue
        sl = slice(hd["a"], hd["b"] + 1)
        mu, mf = unit(np.nanmedian(u[sl], 0)), unit(np.nanmedian(f[sl], 0))
        s2 = bool(straight2d is not None and np.mean(straight2d[sl]) > 0.5)
        sh = shape_of(mu, mf, bent_lib, s2)
        shapes.append(sh)
        if hd["b"] - hd["a"] + 1 >= min_len:
            cu[sl], cf[sl] = sh["u"], sh["f"]
            for e in (hd["a"] - 1, hd["b"] + 1):
                if 0 <= e < len(cu):
                    cu[e], cf[e] = unit(cu[e] + sh["u"]), unit(cf[e] + sh["f"])
    trans: list[dict | None] = [None] * len(holds)
    held = [i for i, hd in enumerate(holds) if hd is not None]
    for i, j in itertools.pairwise(held):
        a, b = holds[i]["b"], holds[j]["a"]
        if b - a + 1 < 2:
            continue
        seg = h[a:b + 1]
        c = classify_path(seg) if np.isfinite(seg).all() else None
        kind = c["kind"] if c else "direct"
        trans[j] = {"kind": kind, "from": i, "frames": [int(a), int(b)],
                    "sweep_deg": round(signed_front_sweep(seg), 1) if kind == "circle" else None}
    return shapes, trans, cu, cf


def smooth_dirs(v: np.ndarray) -> np.ndarray:
    """Unit directions per frame: gaps filled, one- or two-frame spikes removed, light Savitzky-Golay."""
    return unit(smooth_track(v, 5))


# ---------------------------------------------------------------- whole body


def smooth_track(x: np.ndarray, win: int = 7) -> np.ndarray:
    """(F, ...) positions: fill gaps, reject one- or two-frame spikes, light Savitzky-Golay."""
    from avatar import reject_spikes
    y = x.reshape(len(x), -1).astype(float).copy()
    idx = np.arange(len(y))
    for d in range(y.shape[1]):
        v = y[:, d]
        good = np.isfinite(v)
        if good.sum() < win:
            continue
        v = np.interp(idx, idx[good], v[good])
        y[:, d] = savgol_filter(reject_spikes(v), win, 2)
    return y.reshape(x.shape)


def rebuild(k3m: np.ndarray, arms: dict, knee_straight_deg: float = 15.0) -> np.ndarray:
    """Joints with the clean arms: torso and legs smoothed, arms re-grown from the shoulders along the clean
    directions with the dancer's own median bone lengths; nearly straight standing knees are straightened."""
    k = smooth_track(k3m)
    R = body_frame(k)
    Rt = np.transpose(R, (0, 2, 1))
    for side, (cu, cf) in arms.items():
        s, e, w = ARM[side]
        lu = float(np.nanmedian(np.linalg.norm(k3m[:, e] - k3m[:, s], axis=-1)))
        lf = float(np.nanmedian(np.linalg.norm(k3m[:, w] - k3m[:, e], axis=-1)))
        flip = OUT if side == "R" else np.ones(3)
        du = np.einsum("fij,fj->fi", Rt, cu * flip)
        df = np.einsum("fij,fj->fi", Rt, cf * flip)
        old_w = k[:, w].copy()
        k[:, e] = k[:, s] + lu * du
        k[:, w] = k[:, e] + lf * df
        hand = slice(17, 21) if side == "L" else slice(21, 25)
        k[:, hand] += (k[:, w] - old_w)[:, None]
    for hp, kn, an in ((L_HIP, 13, 15), (R_HIP, 14, 16)):
        th, sh = k[:, kn] - k[:, hp], k[:, an] - k[:, kn]
        bend = angle(unit(th), unit(sh))
        st = bend < knee_straight_deg
        lt, ls = np.linalg.norm(th, axis=-1), np.linalg.norm(sh, axis=-1)
        d = unit(k[:, an] - k[:, hp])
        k[st, kn] = k[st, hp] + d[st] * lt[st, None]
        k[st, an] = k[st, kn] + d[st] * ls[st, None]
    return k


def source_row(wid: str) -> dict:
    """The window's row of moves/sources.tsv; a denser run of a listed window ("<window>_f30", see
    clips.FPS) uses its window's row."""
    from moves import load_source_meta, load_sources
    base = re.sub(r"_f\d+(\.\d+)?$", "", wid)
    for w, model, audio, members in load_sources():
        if w == base:
            meta = load_source_meta().get(w, {})
            return {"model": model, "audio": audio, "members": members, "ref": meta.get("ref")}
    raise SystemExit(f"{wid} is not in moves/sources.tsv")


def notate_session(S: dict, members: list[int] | None = None) -> dict:
    """Notation of the given members (0-based) of a loaded session; the bent-shape library comes from all of
    them. Returns {m: {"counts": [...], "clean": (F, 25, 3)}}."""
    fps, beat_s = S["fps"], S["beat_s"]
    members = list(range(S["M"])) if members is None else members
    inside = np.where(S["beats_in"])[0]
    centres = S["beat_idx"][inside]
    data = {}
    for m in members:
        k = S["k3_fill"][:, m]
        ok = (np.asarray(S["plausible"][m]) | np.asarray(S["filled"][m])) & np.isfinite(k[:, L_SHO, 0])
        arms = {}
        for side in "LR":
            u, f = arm_uf(k, side)
            arms[side] = (u, f, find_holds(unit(u + f), ok, centres, fps, beat_s))
        data[m] = (k, ok, arms)
    lib = bent_library([a for _, _, arms in data.values() for a in arms.values()])
    from moves import leg_state
    out = {}
    for m, (k, ok, arms) in data.items():
        res, clean = {}, {}
        for side, (u, f, holds) in arms.items():
            j = 0 if side == "L" else 1
            s2 = None
            if S.get("elbow2d") is not None and S.get("reach2d") is not None:
                with np.errstate(invalid="ignore"):
                    s2 = ((180 - S["elbow2d"][:, m, j]) < STRAIGHT_2D_DEG) & (S["reach2d"][:, m, j] >= STRAIGHT_2D_REACH)
            shapes, trans, cu, cf = notate_arm(u, f, ok, holds, lib, fps, s2)
            res[side] = (holds, shapes, trans)
            clean[side] = (cu, cf)
        counts = []
        for i, b in enumerate(inside):
            c = S["counts"][b]
            row = {"t": round(float(S["beats"][b]), 3), "bar": c["bar"], "count": c["count"],
                   "leg": leg_state(S["dirs"][m], int(centres[i]))}
            for side in "LR":
                holds, shapes, trans = res[side]
                sh = shapes[i]
                row[side] = None if sh is None else {"shape": sh["name"], "ko": sh["ko"], "kind": sh["kind"],
                                                    "dev": round(sh["dev"], 1), "frames": [holds[i]["a"], holds[i]["b"]]}
                row[side + "_in"] = trans[i]
            counts.append(row)
        out[m] = {"counts": counts, "clean": rebuild(k, clean), "raw": k, "ok": ok}
    out["_lib"] = {n: [v[0].round(3).tolist(), v[1].round(3).tolist()] for n, v in lib.items()}
    return out


# ---------------------------------------------------------------- side-by-side check video

BONES = [(5, 7), (7, 9), (6, 8), (8, 10), (5, 6), (11, 12), (5, 11), (6, 12), (11, 13), (13, 15), (12, 14), (14, 16)]


def draw_skel(k: np.ndarray, size: int, centre: np.ndarray, scale: float, title: str, labels=()) -> np.ndarray:
    import cv2
    img = np.full((size, size, 3), 245, np.uint8)
    cv2.putText(img, title, (10, 24), cv2.FONT_HERSHEY_SIMPLEX, 0.6, (40, 40, 40), 1, cv2.LINE_AA)
    for i, txt in enumerate(labels):
        cv2.putText(img, txt, (10, size - 14 - 20 * i), cv2.FONT_HERSHEY_SIMPLEX, 0.5, (60, 60, 60), 1, cv2.LINE_AA)
    if np.isnan(k[[5, 6, 11, 12]]).any():
        return img
    p = (k[:, :2] - centre[:2]) * scale + np.array([size / 2, size * 0.45])
    cols = {0: (60, 90, 200), 1: (200, 110, 50)}
    for a, b in BONES:
        if np.isnan(p[[a, b]]).any():
            continue
        side = 0 if (a % 2 == 1 and a >= 5) else 1
        col = (90, 90, 90) if (a, b) in ((5, 6), (11, 12), (5, 11), (6, 12)) else cols[side]
        cv2.line(img, tuple(p[a].astype(int)), tuple(p[b].astype(int)), col, 4, cv2.LINE_AA)
    hc = (p[5] + p[6]) / 2 + (p[5] - p[11] + p[6] - p[12]) * 0.28
    cv2.circle(img, tuple(hc.astype(int)), int(0.11 * scale * np.linalg.norm(k[5] - k[11]) / 0.5), (90, 90, 90), 3, cv2.LINE_AA)
    return img


def render_check(S: dict, m: int, res: dict, path: str, t_from: float | None, t_to: float | None) -> None:
    """Video: source crop | raw 3D estimate | clean notation playback, front view, same scale."""
    import subprocess

    import cv2
    z = np.load(S["d"] / f"pose_{'sam3d-body-fast+stab'}.npz")
    kp2 = z["kp"]
    raw, clean = res["raw"], res["clean"]
    t = S["t"]
    counts = res["counts"]
    ct = np.array([c["t"] for c in counts])
    size = 420
    tmp = path + ".avi"
    vw = cv2.VideoWriter(tmp, cv2.VideoWriter_fourcc(*"MJPG"), S["fps"], (size * 3, size))
    hip = (raw[:, L_HIP] + raw[:, R_HIP]) / 2
    torso = np.nanmedian(np.linalg.norm((raw[:, L_SHO] + raw[:, R_SHO]) / 2 - hip, axis=-1))
    scale = size * 0.22 / torso
    centre_tr = smooth_track(hip, 15)
    pad = 300
    for fi in range(len(t)):
        if (t_from is not None and t[fi] < t_from) or (t_to is not None and t[fi] > t_to):
            continue
        img = cv2.imread(str(S["d"] / "frames" / f"{fi:06d}.jpg"))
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
        i = int(np.argmin(np.abs(ct - t[fi]))) if len(ct) else -1
        lab = []
        if i >= 0 and abs(ct[i] - t[fi]) < 0.2:
            c = counts[i]
            lab = [f"{c['bar']}-{c['count']}  L: {c['L']['shape'] if c['L'] else '-'}   R: {c['R']['shape'] if c['R'] else '-'}"]
            tr = [f"{s} {c[s + '_in']['kind']}" for s in "LR" if c[s + "_in"]]
            if tr:
                lab.append("into it: " + ", ".join(tr))
        cv2.putText(crop, f"{t[fi]:6.2f}s", (10, 24), cv2.FONT_HERSHEY_SIMPLEX, 0.6, (255, 255, 255), 2, cv2.LINE_AA)
        c0 = centre_tr[fi]
        a = draw_skel(raw[fi], size, c0, scale, "3D estimate (raw)")
        b = draw_skel(clean[fi], size, c0, scale, "clean notation playback", lab[::-1])
        vw.write(np.hstack([crop, a, b]))
    vw.release()
    subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-i", tmp, "-c:v", "libx264", "-pix_fmt", "yuv420p", "-crf", "26",
                    path], check=True)
    import os
    os.remove(tmp)


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("window")
    ap.add_argument("--member", type=int, default=None)
    ap.add_argument("--render", default=None)
    ap.add_argument("--from", dest="t_from", type=float, default=None)
    ap.add_argument("--to", dest="t_to", type=float, default=None)
    a = ap.parse_args()
    row = source_row(a.window)
    import os
    audio = os.path.join(os.environ.get("KC_MEDIA_ROOT", "."), row["audio"].replace("\\", os.sep))
    S = load_session(a.window, row["model"], audio, row["members"])
    ref = (a.member or row["ref"] or 1) - 1
    res = notate_session(S)
    out_dir = work_root() / "notation"
    out_dir.mkdir(exist_ok=True)
    doc = {"window": a.window, "reference_member": ref + 1, "bent_shapes": res["_lib"],
           "members": {str(m + 1): res[m]["counts"] for m in range(S["M"])}}
    (out_dir / f"{a.window}.json").write_text(json.dumps(doc, ensure_ascii=False, indent=1), encoding="utf-8")
    np.savez_compressed(out_dir / f"{a.window}.npz", **{f"clean_{m + 1}": res[m]["clean"].astype(np.float32) for m in range(S["M"])})
    # summary
    for m in [ref]:
        cs = res[m]["counts"]
        arms = [c[s] for c in cs for s in "LR"]
        held = [x for x in arms if x]
        kinds = {}
        for x in held:
            kinds[x["kind"]] = kinds.get(x["kind"], 0) + 1
        tr = {}
        for c in cs:
            for s in "LR":
                if c[s + "_in"]:
                    tr[c[s + "_in"]["kind"]] = tr.get(c[s + "_in"]["kind"], 0) + 1
        print(f"member {m + 1}: {len(cs)} counts, arm holds {len(held)}/{len(arms)}; shapes {kinds}; transitions {tr}")
        dev = [x["dev"] for x in held if x["kind"] == "straight"]
        if dev:
            print(f"  straight holds: median distance to the grid {np.median(dev):.1f} deg (90th pct {np.percentile(dev, 90):.1f})")
    if a.render:
        render_check(S, ref, res[ref], a.render, a.t_from, a.t_to)
        print(a.render)


if __name__ == "__main__":
    sys.exit(main())
