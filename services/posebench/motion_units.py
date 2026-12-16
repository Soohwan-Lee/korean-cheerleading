"""Motion between poses: how each arm travels from one landing pose to the next, and what the feet do.

Arms: a cheer count lands on a pose; between two landings the arm travels. The path is classified per arm
from its shoulder->wrist direction in the body frame (left, up, forward):
  stay      the arm hardly moves (same pose kept)
  direct    shortest way from pose A to pose B (path stays near the great-circle arc between them)
  punch     out-and-back: ends where it started but goes far out in between (punch, pump, tap)
  circle    long sweeping path (travel > 1.6 x the direct distance and > 150 deg) seen from the front:
            the arm circles near the body plane, sweeping > 120 deg around the shoulder
  roll      a long sweeping path that is mostly in front of / behind the body (forward or back circle)
  via       curved path through some other position on the way
Each path also carries the swept angle in the frontal plane (how big a circle looks from the audience) and
how far the arm left the body plane (forward / back) on the way.

Feet (from the 2D ankle in a fixed frontal camera, normalised by the person's height on screen): per
count, for each foot, whether it lifted off and where it landed relative to where it started and to the
other foot. Named steps per count:
  plant        both feet stay down
  tap          a foot lifts and lands back about where it was (stamp, march, tap)
  step out     a foot lands away from the other foot (stance widens)
  close        a foot lands next to the other foot (stance narrows)
  step         a foot lands elsewhere (travel)
  kick         a foot lifts high with a straight knee
  knee up      a thigh rises forward (knee lift)
  jump         both feet in the air at once
"""

from __future__ import annotations

import numpy as np

from pilot_eval import L_HIP, R_HIP, L_SHO, R_SHO, angle, body_frame, unit

ARM = {"L": (5, 9), "R": (6, 10)}  # shoulder, wrist (KC-25)
STAY_DEG = 15.0
DIRECT_EXCURSION_DEG = 25.0
PUNCH_EXCURSION_DEG = 35.0
CIRCLE_PATH_DEG = 150.0
CIRCLE_RATIO = 1.6


def arm_dirs(k3m: np.ndarray, side: str) -> np.ndarray:
    """(T, 3) unit shoulder->wrist direction in the body frame; x mirrored for the right arm so both arms
    share one canonical alphabet (+x = outward)."""
    s, w = ARM[side]
    R = body_frame(k3m)
    v = np.einsum("fij,fj->fi", R, k3m[:, w] - k3m[:, s])
    v = unit(v)
    if side == "R":
        v = v * np.array([-1.0, 1.0, 1.0])
    return v


def slerp(a: np.ndarray, b: np.ndarray, n: int = 24) -> np.ndarray:
    om = np.radians(angle(a, b))
    if om < 1e-3:
        return np.repeat(a[None], n, 0)
    tt = np.linspace(0, 1, n)[:, None]
    return (np.sin((1 - tt) * om) * a + np.sin(tt * om) * b) / np.sin(om)


def front_sweep(v: np.ndarray, min_proj: float = 0.5) -> float:
    """Angle swept around the shoulder as seen from the front, summing steps only between frames where
    the arm's frontal projection is long enough to have a defined angle."""
    p = np.linalg.norm(v[:, :2], axis=1)
    th = np.arctan2(v[:, 1], v[:, 0])
    total = 0.0
    lo = hi = 0.0
    acc = 0.0
    for j in range(1, len(v)):
        if p[j] < min_proj or p[j - 1] < min_proj:
            continue
        d = (th[j] - th[j - 1] + np.pi) % (2 * np.pi) - np.pi
        acc += d
        lo, hi = min(lo, acc), max(hi, acc)
    total = hi - lo
    return float(np.degrees(total))


def classify_path(v: np.ndarray) -> dict | None:
    """v: (n, 3) arm directions from one landing to the next (inclusive). Returns path type and measures."""
    ok = ~np.isnan(v).any(1)
    if ok.sum() < 3 or not ok[0] or not ok[-1]:
        return None
    v = v[ok]
    a, b = v[0], v[-1]
    geo = float(angle(a, b))
    step = angle(v[1:], v[:-1])
    path = float(np.nansum(step))
    arc = slerp(a, b)
    exc = float(np.max([np.min(angle(p[None], arc)) for p in v]))
    far = v[int(np.argmax([np.min(angle(p[None], arc)) for p in v]))]
    # frontal-plane sweep: the angle of the arm around the shoulder as seen from the front
    # (only where the arm is visible in that plane: pointing at the camera its frontal angle is undefined)
    sweep = front_sweep(v)
    depth = np.degrees(np.arcsin(np.clip(v[:, 2], -1, 1)))
    if geo < STAY_DEG and exc < 20:
        kind = "stay"
    elif path > CIRCLE_PATH_DEG and path > CIRCLE_RATIO * max(geo, 1.0):
        # a circle seen from the front (arm stays near the body plane) or a roll (forward / back circle)
        kind = "circle" if sweep > 120 and float(np.median(np.abs(depth))) < 35 else "roll"
    elif geo < 25 and exc >= PUNCH_EXCURSION_DEG:
        kind = "punch"
    elif exc < DIRECT_EXCURSION_DEG:
        kind = "direct"
    else:
        kind = "via"
    return {"kind": kind, "direct_deg": round(geo, 1), "path_deg": round(path, 1), "excursion_deg": round(exc, 1),
            "front_sweep_deg": round(sweep, 1), "max_forward_deg": round(float(np.max(depth)), 1),
            "max_back_deg": round(float(-np.min(depth)), 1), "far_point": [round(float(x), 3) for x in far]}


# ---------------------------------------------------------------- feet

def foot_tracks(k2m: np.ndarray, k3m: np.ndarray, fps: float) -> dict:
    """Per frame for one member: ankle image positions normalised by posture-invariant standing body
    height on screen, lift above the local floor line, and 3D leg measures (knee bend, thigh raise).

    Standing body height on screen is estimated from the local 2D/3D torso scale multiplied by the
    dancer's own 3D standing shoulder-to-ankle length (torso + thigh + shin), so kneeling or
    squatting does NOT shrink the normaliser and inflate foot lift.
    """
    T = len(k2m)
    # 2D torso height (shoulder midpoint -> hip midpoint) stays stable when kneeling or squatting
    sh2 = (k2m[:, L_SHO, :2] + k2m[:, R_SHO, :2]) / 2
    hp2 = (k2m[:, L_HIP, :2] + k2m[:, R_HIP, :2]) / 2
    t2 = np.linalg.norm(sh2 - hp2, axis=-1)

    sh3 = (k3m[:, L_SHO] + k3m[:, R_SHO]) / 2
    hp3 = (k3m[:, L_HIP] + k3m[:, R_HIP]) / 2
    t3 = np.linalg.norm(sh3 - hp3, axis=-1)

    # 3D standing shoulder-to-ankle length from this dancer's own median bone lengths
    lt3 = np.linalg.norm(k3m[:, 13] - k3m[:, L_HIP], axis=-1)
    rt3 = np.linalg.norm(k3m[:, 14] - k3m[:, R_HIP], axis=-1)
    ls3 = np.linalg.norm(k3m[:, 15] - k3m[:, 13], axis=-1)
    rs3 = np.linalg.norm(k3m[:, 16] - k3m[:, 14], axis=-1)
    with np.errstate(all="ignore"):
        l_torso3 = float(np.nanmedian(t3)) if np.isfinite(t3).any() else np.nan
        l_leg3 = float(0.5 * (
            (np.nanmedian(lt3) if np.isfinite(lt3).any() else np.nan)
            + (np.nanmedian(rt3) if np.isfinite(rt3).any() else np.nan)
            + (np.nanmedian(ls3) if np.isfinite(ls3).any() else np.nan)
            + (np.nanmedian(rs3) if np.isfinite(rs3).any() else np.nan)
        ))
        h3 = l_torso3 + l_leg3

    if np.isfinite(h3) and np.isfinite(l_torso3) and l_torso3 > 1e-6:
        # Local pixels-per-meter from 2D/3D torso ratio, multiplied by 3D standing height
        ppm = t2 / np.where(t3 > 1e-6, t3, np.nan)
        bh_raw = ppm * h3
    else:
        bh_raw = np.linalg.norm(sh2 - (k2m[:, 15, :2] + k2m[:, 16, :2]) / 2, axis=-1)
    # Keep the earlier unit while standing: the plain on-screen shoulder->ankle height is the scale the
    # lift thresholds were set in. Calibrate the posture-invariant estimate to it on standing frames
    # (the tallest 40%), so only kneeling / squatting frames differ from before.
    # "Standing" is picked by the ratio itself (plain height / posture-invariant height is largest when
    # upright), which does not depend on how big the dancer is on screen.
    plain = np.linalg.norm(sh2 - (k2m[:, 15, :2] + k2m[:, 16, :2]) / 2, axis=-1)
    ok = np.isfinite(plain) & np.isfinite(bh_raw) & (bh_raw > 1)
    if ok.sum() > 10:
        r = np.where(ok, plain / np.where(ok, bh_raw, 1.0), np.nan)
        tall = ok & (r >= np.nanpercentile(r[ok], 60))
        if tall.sum() > 5:
            bh_raw = bh_raw * float(np.nanmedian(r[tall]))

    good = np.isfinite(bh_raw) & (bh_raw > 1)
    bh_s = np.full(T, np.nan)
    if good.any():
        med = np.nanmedian(bh_raw[good])
        bh_s = np.where(good, bh_raw, med)
        # slow-moving scale (people walk forward/back): rolling median over 2 s
        w = int(2 * fps)
        bh_s = np.array([np.nanmedian(bh_s[max(0, f - w):f + w + 1]) for f in range(T)])
    out = {"bh": bh_s}
    # short floor window: the floor line on screen moves when the dancer steps forward / back or kneels,
    # and a jump or a foot lift lasts well under a second
    w = int(0.6 * fps)

    def lift_above_floor(y):
        floor = np.array([np.nanpercentile(y[max(0, f - w):f + w + 1], 90) if np.isfinite(y[max(0, f - w):f + w + 1]).any()
                          else np.nan for f in range(T)])
        return (floor - y) / bh_s
    for side, a in (("L", 15), ("R", 16)):
        out[side] = {"x": k2m[:, a, 0] / bh_s, "lift": lift_above_floor(k2m[:, a, 1])}
    # Lowest leg contact point (ankles AND knees): outside a jump, either a foot or a knee is on the
    # floor. Including knees prevents kneeling down (where ankles fold up behind while knees rest on
    # the floor) from being misread as a jump, while true jumps lift both ankles and knees.
    y_contact = np.fmax(np.fmax(k2m[:, 15, 1], k2m[:, 16, 1]), np.fmax(k2m[:, 13, 1], k2m[:, 14, 1]))
    out["low_foot_lift"] = lift_above_floor(y_contact)
    R = body_frame(k3m)
    sh_body = {}
    for side, (h, kn, an) in {"L": (L_HIP, 13, 15), "R": (R_HIP, 14, 16)}.items():
        th = unit(k3m[:, kn] - k3m[:, h])
        sh = unit(k3m[:, an] - k3m[:, kn])
        out[side]["knee_bend"] = angle(th, sh)
        out[side]["thigh_raise"] = np.degrees(np.arcsin(np.clip(np.einsum("fi,fi->f", R[:, 2], th), -1, 1)))  # + = forward
        sh_body[side] = unit(np.einsum("fij,fj->fi", R, k3m[:, an] - k3m[:, kn]))
    # Kneeling mask: shin folded nearly horizontal backward with both knees bent (cannot be a jump)
    kneel = np.zeros(T, bool)
    for side, other in (("L", "R"), ("R", "L")):
        sh_elev = np.degrees(np.arcsin(np.clip(sh_body[side][:, 1], -1, 1)))
        k_s = (np.abs(sh_elev) < 35) & (sh_body[side][:, 2] < -0.3) & (out[side]["knee_bend"] > 60) & (out[other]["knee_bend"] > 50)
        kneel |= np.nan_to_num(k_s, nan=False).astype(bool)
    out["kneeling"] = kneel
    return out


LIFT_ON = 0.05   # ankle above its floor line by this share of body height: the foot is off the floor
JUMP_LIFT = 0.08  # the lower foot this far above the floor line: both feet are in the air
KICK_LIFT = 0.18
KICK_KNEE_MAX = 35.0
KNEE_UP_DEG = 45.0
MOVE_TOL = 0.06  # landing within this share of body height of where it took off: in place


def step_in_count(ft: dict, f0: int, f1: int) -> dict:
    """What the feet did between frames f0 and f1 (one count)."""
    if f1 - f0 < 2:
        return {"step": "unknown"}
    res = {}
    air = {}
    for side in "LR":
        lift = ft[side]["lift"][f0:f1 + 1]
        if np.isnan(lift).mean() > 0.5:
            return {"step": "unknown"}
        up = lift > LIFT_ON
        air[side] = up
        x = ft[side]["x"]
        with np.errstate(all="ignore"), __import__("warnings").catch_warnings():
            __import__("warnings").simplefilter("ignore", RuntimeWarning)
            kb_min = float(np.nanmin(ft[side]["knee_bend"][f0:f1 + 1])) if np.isfinite(ft[side]["knee_bend"][f0:f1 + 1]).any() else np.nan
            tr_max = float(np.nanmax(ft[side]["thigh_raise"][f0:f1 + 1])) if np.isfinite(ft[side]["thigh_raise"][f0:f1 + 1]).any() else np.nan
        res[side] = {"lifted": bool(up.any()), "max_lift": round(float(np.nanmax(lift)), 3),
                     "moved": round(float(x[f1] - x[f0]), 3) if np.isfinite([x[f0], x[f1]]).all() else np.nan,
                     "knee_bend_min": round(kb_min, 1) if np.isfinite(kb_min) else np.nan,
                     "thigh_raise_max": round(tr_max, 1) if np.isfinite(tr_max) else np.nan}
    gap0 = ft["L"]["x"][f0] - ft["R"]["x"][f0]
    gap1 = ft["L"]["x"][f1] - ft["R"]["x"][f1]
    low = ft["low_foot_lift"][f0:f1 + 1]
    kneel_mask = ft.get("kneeling")
    is_kneeling = bool(kneel_mask is not None and kneel_mask[f0:f1 + 1].mean() >= 0.4)
    if not is_kneeling and (low > JUMP_LIFT).sum() >= 2:
        kind = "jump"
    else:
        # a foot that slid sideways also stepped (step-touch is often done without a visible lift)
        moved = [s for s in "LR" if np.isfinite(res[s]["moved"]) and abs(res[s]["moved"]) >= MOVE_TOL]
        lifted = [s for s in "LR" if res[s]["lifted"]]
        if not lifted and not moved:
            kind = "plant"
        else:
            s = max(moved, key=lambda q: abs(res[q]["moved"])) if moved else max(lifted, key=lambda q: res[q]["max_lift"])
            r = res[s]
            if r["thigh_raise_max"] > KNEE_UP_DEG and r["knee_bend_min"] > 60:
                kind = "knee up"
            elif r["max_lift"] > KICK_LIFT and r["knee_bend_min"] < KICK_KNEE_MAX:
                kind = "kick"
            elif not moved:
                kind = "tap"
            elif np.isfinite(gap0) and np.isfinite(gap1) and abs(gap1) > abs(gap0) + MOVE_TOL:
                kind = "step out"
            elif np.isfinite(gap0) and np.isfinite(gap1) and abs(gap1) < abs(gap0) - MOVE_TOL:
                kind = "close"
            else:
                kind = "step"
            res["foot"] = s
    res["step"] = kind
    res["stance_width"] = round(float(abs(gap1)), 3) if np.isfinite(gap1) else None
    return res
