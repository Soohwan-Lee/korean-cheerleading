"""Stage G2b: phrase-unit generation. The v1 generator stitched a different real clip into every count;
the joins (mid-motion, between different people and songs) made the motion look unlike the videos and
blended through impossible in-between poses. v2 keeps real motion whole for half a bar:

  unit       a real member's 4 counts (counts 1-4 or 5-8 of a bar), from the landing before count 1 to the
             landing of count 4: one person's own continuous motion, timing and style
  filter     units whose 3D estimate is complete and anatomically possible on every frame (bone lengths
             stay the person's own, knees bend backwards; pilot_eval.plausibility), and where the member
             danced the main part: never outside the group's majority on the evaluation's graded counts
             (front-row kneeling, lead or support parts are not the routine)
  plan       per bar: a first half chosen so its start pose meets where the dancer is, then a second half
             that continues from it or the first half done on the other side (mirror). Song sections that
             repeat reuse their bars.
  realise    each count's landing is time-warped onto the target beat; units join only at landings (the
             dancer is between moves there) with a short blend; jump height comes from the source video's
             feet (lower foot above its floor line), so jumps stay jumps.

usage (sam3d group, PYTHONPATH=<sam-3d-body repo>):
  python generate2.py <audio json> [--members N] [--seed S] [--start-bar B] [--bars K] [--video v] [--out name]
Outputs in <work_root>/gen/<name>/: routine.json, preview.mp4 (private: sources are named there).
"""

from __future__ import annotations

import argparse
import json
from pathlib import Path
import subprocess
from collections import Counter, defaultdict

import numpy as np

from clips import media_root, work_root
from generate import OUT_FPS, MeshSource, jittered, mirror_pose, normalise, regularise_counts, render_mesh
from moves import CHEER_SHAPES, load_sources
from motion_units import foot_tracks
from pilot_eval import L_HIP, L_SHO, R_HIP, R_SHO, load_audio, load_session, majority_side, members_from_tracks, unit

BODY_KP = list(range(5, 17))  # shoulders .. ankles: the boundary pose
JOIN_S = 0.25
PARAM_JOIN_S = 0.24  # MHR parameter-space blend duration at non-mirrored joins
MIRROR_JOIN_S = 0.24  # root-aligned blend for mirrored joins
TURN_JOIN_S = 0.5  # a facing difference at a join is turned out over this long (instead of a snap)
MAX_MIRROR_JOIN_GAP = 0.40  # reject other-side mirror repeats whose boundary gap exceeds this (torso lengths)
MIN_GRADED_IN_UNIT = 1  # require at least this many majority-verified graded counts per unit
LOW_W = 0.3  # floor work (kneel / squat for most of a unit) is used sparingly, never twice in a row
REST_W = 0.15  # per count standing at rest (hands on hips / arms down, no step): waiting, not dancing
REST_ARMS = {"hand on hip", "down straight"}
HOLD_W = 0.4  # keep the routine's share of held counts near the data's (cheer is hits AND holds)
SHOULDER_TO_ANKLE_M = 1.30  # average dancer, for jump height from the on-screen lift


JUMP_LIFT = 0.08
JUMP_MAX_S = 0.6


def jump_height(lift: np.ndarray, fps: float) -> np.ndarray:
    """Height above the floor in body heights, only in short bursts where the lower foot is clearly off
    its floor line (a jump); slow drifts of the floor line (stepping forward, kneeling) give 0."""
    up = lift > JUMP_LIFT
    out = np.zeros_like(lift)
    f = 0
    while f < len(up):
        if not up[f]:
            f += 1
            continue
        g = f
        while g < len(up) and up[g]:
            g += 1
        if (g - f) / fps <= JUMP_MAX_S:
            a, b = max(0, f - 2), min(len(up), g + 2)  # include take-off and landing
            out[a:b] = np.maximum(out[a:b], lift[a:b])
        f = g
    return out


def flight_frames(ft: dict, fps: float) -> np.ndarray:
    """Frames in the air, for the jump arc: a run where the lowest leg point (ankles and knees) is above
    its floor line by JUMP_LIFT/2, that somewhere reaches JUMP_LIFT with BOTH ankles above JUMP_LIFT/2
    (a one-leg kick or a raised heel is not a flight), and lasts at most JUMP_MAX_S. Hysteresis (half the
    threshold for the edges) keeps take-off and landing in the run without padding it."""
    low = np.nan_to_num(ft["low_foot_lift"])
    both = (np.nan_to_num(ft["L"]["lift"]) > JUMP_LIFT / 2) & (np.nan_to_num(ft["R"]["lift"]) > JUMP_LIFT / 2)
    up = low > JUMP_LIFT / 2
    out = np.zeros(len(low), bool)
    f = 0
    while f < len(up):
        if not up[f]:
            f += 1
            continue
        g = f
        while g < len(up) and up[g]:
            g += 1
        if (g - f) / fps <= JUMP_MAX_S and ((low[f:g] > JUMP_LIFT) & both[f:g]).any():
            out[f:g] = True
        f = g
    return out


def build_units(vocab: dict, require_graded: bool = True) -> tuple[list[dict], dict]:
    sessions = {}
    for wid, model, audio, members in load_sources():
        S = load_session(wid, model, str(media_root() / audio), members)
        torso = []
        for m in range(S["M"]):
            k = S["k3"][:, m]
            v = (k[:, L_SHO] + k[:, R_SHO]) / 2 - (k[:, L_HIP] + k[:, R_HIP]) / 2
            torso.append(v[~np.isnan(v).any(1)])
        up = unit(np.median(np.concatenate(torso), axis=0))
        z2 = np.load(S["d"] / f"pose_{model}.npz")
        k2, _, _ = members_from_tracks(z2["kp"], S["boxes"], S["tids"], S["M"], fps=S["fps"], app=S.get("app"))
        ft = [foot_tracks(k2[:, m], S["k3"][:, m], S["fps"]) for m in range(S["M"])]
        lift = [jump_height(np.nan_to_num(f["low_foot_lift"]), S["fps"]) for f in ft]
        # in the air = BOTH ankles above their floor lines and the lowest leg point too (a one-leg kick or
        # a lifted heel is not a flight); jump_height adds the take-off and landing frames, this does not
        air = [flight_frames(f, S["fps"]) for f in ft]
        ev_path = S["d"] / f"eval_{model}.json"
        ev = json.loads(ev_path.read_text(encoding="utf-8")) if ev_path.exists() else {"per_count": [], "own_part_members": []}
        sessions[wid] = {"S": S, "model": model, "norm": [normalise(S.get("k3_fill", S["k3"])[:, m], up) for m in range(S["M"])],
                         "lift": lift, "air": air, "pattern": {round(r["t"], 2): r["pattern"] for r in ev["per_count"]},
                         "own_part": set(ev.get("own_part_members", [])),
                         # 8-counts where a member danced their own part (per bar since the per-8-count exemption)
                         "own_part_bars": ({(int(m), int(b)) for m, bs in ev["own_part_bars"].items() for b in bs}
                                           if "own_part_bars" in ev else None)}
    pos_name = {p["id"]: p["name"] for p in vocab["arm_positions"]}
    units = []
    for seq in vocab["sequences"]:
        sess = sessions[seq["clip"]]
        S, m = sess["S"], seq["member"] - 1
        by_i = {c["i"]: c for c in seq["counts"]}
        for c in seq["counts"]:
            if c["count"] not in (1, 5):
                continue
            cs = [by_i.get(c["i"] + k) for k in range(-1, 4)]  # landing before count 1, then counts 1..4
            if any(x is None for x in cs):
                continue
            L = [x["frame"] for x in cs]
            if any(b <= a for a, b in zip(L, L[1:])):
                continue
            P = sess["norm"][m][L[0]:L[-1] + 1]
            if np.isnan(P[:, :17]).any() or not S["plausible"][m][L[0]:L[-1] + 1].all():
                continue
            if (sess["own_part_bars"] is not None and (m + 1, c["bar"]) in sess["own_part_bars"]) or \
                    (sess["own_part_bars"] is None and m + 1 in sess["own_part"]):
                continue
            side = [majority_side(sess["pattern"].get(round(x["t"], 2)), m) for x in cs[1:]]
            if any(x is False for x in side):
                continue  # the member was doing another part than the group here
            n_verified = sum(x is True for x in side)
            if require_graded and n_verified < MIN_GRADED_IN_UNIT:
                continue  # ungraded / unclear unit: cannot verify it is the main part
            arms = {(x["arms_LR"][0], x["arms_LR"][1]) for x in cs[1:]}
            if len(arms) == 1 and all(x.get("step") in (None, "plant") for x in cs[1:]):
                continue  # four counts of the same pose without a step: waiting (intro, outro, other part), not a phrase
            units.append({"wid": seq["clip"], "m": m, "L": L, "half": 0 if c["count"] == 1 else 1, "bar": c["bar"],
                          "tokens": [(x["arms_LR"][0], x["arms_LR"][1], x["legs"]) for x in cs[1:]],
                          "steps": [x.get("step") for x in cs[1:]], "motion": [x["motion"] for x in cs[1:]],
                          "verified_counts": n_verified,
                          "rest": sum(pos_name.get(x["arms_LR"][0]) in REST_ARMS and pos_name.get(x["arms_LR"][1]) in REST_ARMS
                                      and x.get("step") in (None, "plant") for x in cs[1:]),
                          "start": P[0], "end": P[-1], "mirrored": False})
    # every unit can also be done on the other side
    mirrored = []
    for u in units:
        mirrored.append({**u, "mirrored": True, "start": mirror_pose(u["start"]), "end": mirror_pose(u["end"]),
                         "tokens": [(b, a, legs) for a, b, legs in u["tokens"]]})
    return units + mirrored, sessions


def pose_gap(a: np.ndarray, b: np.ndarray) -> float:
    return float(np.linalg.norm(a[BODY_KP] - b[BODY_KP], axis=-1).mean())


def plan_routine(
    units, n_bars, sections, rng, other_side_p=0.35, top_k=5, hold_target=0.2,
    max_mirror_gap: float | None = MAX_MIRROR_JOIN_GAP,
):
    """One unit per half bar. Returns [(unit, gap)] of length 2 * n_bars."""
    used: Counter = Counter()
    by_label: dict = {}
    plan, cur = [], None

    def pick(half, cur, avoid=()):
        def cost(u):
            g = 0.0 if cur is None else pose_gap(u["start"], cur)
            holds = sum(x == "hold" for x in u["motion"]) / 4
            low = sum(t[2] in ("kneel", "squat") for t in u["tokens"]) >= 3
            return (g + 0.25 * used[(u["wid"], u["m"], u["L"][0])] + (0.1 if u["half"] != half else 0.0)
                    + HOLD_W * abs(holds - hold_target) + (LOW_W if low else 0.0) + (9.0 if low and prev_low[0] else 0.0)
                    + REST_W * u.get("rest", 0))
        cands = [u for u in units if (u["wid"], u["m"], u["L"][0], u["mirrored"]) not in avoid]
        ranked = sorted(cands, key=cost)[:top_k]
        u = ranked[rng.integers(len(ranked))]
        return u, (0.0 if cur is None else pose_gap(u["start"], cur))

    prev_low = [False]  # was the last unit danced kneeling / squatting (do not chain floor work)
    occ: Counter = Counter()  # how many times each section label has started
    pos_in = 0
    for b in range(n_bars):
        lab = sections[b] if b < len(sections) else None
        if b == 0 or lab != sections[b - 1]:
            occ[lab] += 1
            pos_in = 0
        else:
            pos_in += 1
        first = by_label.get((lab, pos_in)) if lab is not None and occ[lab] > 1 else None
        if first is not None:
            u1, u2 = first  # the section comes back: its bars are danced again
            g1 = 0.0 if cur is None else pose_gap(u1["start"], cur)
            g2 = pose_gap(u2["start"], u1["end"])
        else:
            u1, g1 = pick(0, cur)
            if rng.random() < other_side_p:
                u2_cand = next(x for x in units if x["wid"] == u1["wid"] and x["m"] == u1["m"] and x["L"] == u1["L"]
                               and x["mirrored"] != u1["mirrored"])
                g2_cand = pose_gap(u2_cand["start"], u1["end"])
                if max_mirror_gap is not None and g2_cand > max_mirror_gap:
                    u2, g2 = pick(1, u1["end"])
                else:
                    u2, g2 = u2_cand, g2_cand
            else:
                u2, g2 = pick(1, u1["end"])
            if lab is not None and occ[lab] == 1:
                by_label[(lab, pos_in)] = (u1, u2)
        for u, g in ((u1, g1), (u2, g2)):
            used[(u["wid"], u["m"], u["L"][0])] += 1
            plan.append((u, g))
            prev_low[0] = sum(t[2] in ("kneel", "squat") for t in u["tokens"]) >= 3
        cur = u2["end"]
    return plan


class UnitMesh:
    """Mesh frames of a unit: either legacy per-frame `to_front` + 2D jump lift, or improved
    unit-level root/yaw/floor alignment preserving weight shift, turns, crouch and jumps."""

    def __init__(self, sessions, legacy: bool = False):
        self.src = MeshSource({w: {"S": s["S"], "model": s["model"]} for w, s in sessions.items()})
        self.sessions = sessions
        self.legacy = legacy

    def __call__(self, u) -> np.ndarray:
        c = {"wid": u["wid"], "m": u["m"], "fa": u["L"][0], "fb": u["L"][-1], "mirrored": u["mirrored"]}
        if self.legacy:
            v = self.src(c, align_mode="to_front")
            lift = self.sessions[u["wid"]]["lift"][u["m"]][u["L"][0]:u["L"][-1] + 1]
            v = v.copy()
            v[..., 1] += (lift * SHOULDER_TO_ANKLE_M)[:, None].astype(np.float32)
            return v
        return self.src(c, align_mode="unit")


def _interp_array(arr: np.ndarray, x: np.ndarray) -> np.ndarray:
    i0 = np.floor(x).astype(int).clip(0, len(arr) - 1)
    i1 = (i0 + 1).clip(0, len(arr) - 1)
    w = x - i0
    for _ in range(arr.ndim - 1):
        w = w[..., None]
    return (arr[i0] * (1.0 - w) + arr[i1] * w).astype(np.float32)


def _lowest_xz(v_frame: np.ndarray) -> np.ndarray:
    """Horizontal (x, z) centroid of the lowest-y vertices (the stance foot) on a single mesh frame."""
    ymin = float(v_frame[:, 1].min())
    sel = v_frame[:, 1] <= ymin + 0.04
    return v_frame[sel][:, [0, 2]].mean(axis=0)


def realise(plan, beat_times: np.ndarray, get) -> tuple[np.ndarray, np.ndarray]:
    """Legacy vertex-space realisation: time-warp each unit onto target beats and blend vertices."""
    t_out = np.arange(beat_times[0], beat_times[-1], 1 / OUT_FPS)
    out, prev_last = None, None
    for k, (u, _) in enumerate(plan):
        fr = get(u)
        if out is None:
            out = np.zeros((len(t_out),) + fr.shape[1:], np.float32)
        L = np.array(u["L"]) - u["L"][0]
        T = beat_times[4 * k:4 * k + 5]
        if len(T) < 5:
            break
        sel = (t_out >= T[0]) & (t_out < T[-1])
        x = np.interp(t_out[sel], T, L)  # piecewise: each count of the unit onto its beat
        seg = _interp_array(fr, x)
        if prev_last is not None:
            d = np.clip(1 - (t_out[sel] - T[0]) / JOIN_S, 0, 1)
            ease = (0.5 - 0.5 * np.cos(np.pi * d))[:, None, None]
            seg = seg + (prev_last - fr[0])[None] * ease
        out[sel] = seg
        prev_last = fr[-1]
    return t_out, out


def realise_root_preserving(plan, beat_times: np.ndarray, mesh: UnitMesh) -> tuple[np.ndarray, np.ndarray]:
    """Improved realisation:
      1. Preserves intra-unit 3D pelvis weight shift, yaw turns, crouch and jump arc (`align_unit_motion`).
      2. Same-orientation joins (plain->plain or mirror->mirror) blend in MHR pose-parameter space
         BEFORE forward kinematics, guaranteeing 0% bone-length distortion at those joins.
      3. Aligns each unit's starting stance-foot (x, z) to the previous unit's ending stance foot
         with gentle recentering toward the formation slot, preventing boundary teleports & offstage drift.
    """
    from avatar import align_unit_motion, mirror_verts

    t_out = np.arange(beat_times[0], beat_times[-1], 1 / OUT_FPS)
    out = None
    prev_last_v: np.ndarray | None = None
    prev_end_params: tuple[np.ndarray, np.ndarray, bool, str] | None = None  # (g_end, b_end, mirrored, wid)
    prev_facing: float | None = None

    bi = 0  # beat index where the unit starts: units may be 4 counts (half bar) or whole moves (8, 16, ...)
    for k, (u, _) in enumerate(plan):
        L = np.array(u["L"]) - u["L"][0]
        n_c = len(u["L"]) - 1
        T = beat_times[bi:bi + n_c + 1]
        bi += n_c
        if len(T) < n_c + 1:
            break
        sel = (t_out >= T[0]) & (t_out < T[-1])
        if not sel.any():
            continue
        x = np.interp(t_out[sel], T, L)
        c = {"wid": u["wid"], "m": u["m"], "fa": u["L"][0], "fb": u["L"][-1], "mirrored": u["mirrored"]}
        g_raw, b_raw, tc_raw, up = mesh.src.slice_params(c)

        g_seg = _interp_array(g_raw, x)
        b_seg = _interp_array(b_raw, x)
        tc_seg = None if tc_raw is None else _interp_array(tc_raw, x)

        used_param_blend = False
        if prev_end_params is not None and prev_end_params[2] == u["mirrored"]:
            # Same-orientation join: blend body_pose_params in MHR parameter space (0% bone distortion).
            # Only blend camera-frame global_rot when both units come from the same clip/camera.
            pg, pb, _, pwid = prev_end_params
            d = np.clip(1.0 - (t_out[sel] - T[0]) / PARAM_JOIN_S, 0.0, 1.0)
            ease = (0.5 - 0.5 * np.cos(np.pi * d))[:, None].astype(np.float32)
            b_seg = b_seg + (pb - b_seg[0])[None] * ease
            if pwid == u["wid"]:
                dg = ((pg - g_seg[0] + np.pi) % (2 * np.pi) - np.pi).astype(np.float32)
                g_seg = g_seg + dg[None] * ease
            used_param_blend = True

        v_raw, kp_raw = mesh.src.body.posed(g_seg, b_seg, mesh.src.shape, mesh.src.scale)
        # flight frames from the source's 2D feet (both feet off the floor), on the output timeline
        air_src = mesh.sessions[u["wid"]]["air"][u["m"]][u["L"][0]:u["L"][-1] + 1]
        air = air_src[np.clip(np.round(x).astype(int), 0, len(air_src) - 1)]
        seg, facing = align_unit_motion(v_raw, kp_raw, up, cam_t=tc_seg, air=air, t=t_out[sel], return_facing=True)
        if u["mirrored"]:
            seg = mirror_verts(seg, mesh.src.body.mirror_perm)
            facing = -facing
        # Turn-aware join: units are each aligned to their own front, so one that ends turned and the next
        # that starts square met with a snap (an AI review saw sudden 90-degree turns at joins). The new
        # unit starts in the previous unit's facing and turns to its own over TURN_JOIN_S, the short way.
        if prev_facing is not None:
            dy = float((prev_facing - facing[0] + np.pi) % (2 * np.pi) - np.pi)
            if abs(dy) > np.radians(10):
                tt = t_out[sel] - T[0]
                ang = dy * np.clip(1.0 - tt / TURN_JOIN_S, 0.0, 1.0) ** 2
                ang = ang * (3 - 2 * np.clip(1.0 - tt / TURN_JOIN_S, 0.0, 1.0))  # smoothstep ease
                piv = seg[:, :, [0, 2]].mean(axis=1, keepdims=True)
                c, s_ = np.cos(ang)[:, None], np.sin(ang)[:, None]
                x0, z0 = seg[:, :, 0] - piv[..., 0], seg[:, :, 2] - piv[..., 1]
                seg = seg.copy()
                seg[:, :, 0] = piv[..., 0] + c * x0 - s_ * z0
                seg[:, :, 2] = piv[..., 1] + s_ * x0 + c * z0
                facing = facing + ang.astype(np.float32)

        # Contact-aware horizontal alignment at unit boundary with smooth recentering toward stage slot
        if prev_last_v is not None:
            prev_foot = _lowest_xz(prev_last_v)
            curr_foot = _lowest_xz(seg[0])
            shift_xz = np.clip(prev_foot - curr_foot, -0.55, 0.55)
            # Smoothly hold contact at boundary and drift gently back toward x=0 over the 4-count unit
            u_frac = np.linspace(0.0, 1.0, len(seg), dtype=np.float32)
            keep = ((1.0 - 0.65 * u_frac) ** 1.2)[:, None]
            seg[:, :, 0] += shift_xz[0] * keep
            seg[:, :, 2] += shift_xz[1] * keep

            blend_dur = PARAM_JOIN_S if used_param_blend else MIRROR_JOIN_S
            d = np.clip(1.0 - (t_out[sel] - T[0]) / blend_dur, 0.0, 1.0)
            ease = (0.5 - 0.5 * np.cos(np.pi * d))[:, None, None].astype(np.float32)
            seg = seg + (prev_last_v - seg[0])[None] * ease
            # a join falls on a landing: blending two bodies' heights must not lift the feet off the floor
            # there (seen as a float at bar changes); only the blended frames are pinned
            jf = np.where((d > 0) & ~air)[0]
            if len(jf):
                seg[jf, :, 1] -= seg[jf, :, 1].min(axis=1)[:, None]  # feet stay on the floor (no float, no sink)

        if out is None:
            out = np.zeros((len(t_out),) + seg.shape[1:], np.float32)
        out[sel] = seg
        prev_last_v = seg[-1].copy()
        prev_end_params = (g_seg[-1].copy(), b_seg[-1].copy(), bool(u["mirrored"]), str(u["wid"]))
        prev_facing = float(facing[-1])
    return t_out, keep_on_slot(out)


SLOT_WINDOW_S = 3.0  # travel slower than this is drift (the source dancer changing place), not a step
SLOT_MAX_M = 0.6  # a step or a jump may take the dancer this far from the formation spot


def keep_on_slot(track: np.ndarray) -> np.ndarray:
    """Keep each dancer on the formation spot: steps and jumps stay, slow drift of the body centre
    (inherited from where the source dancer was walking) is removed and the rest is soft-limited."""
    if track is None:
        return track
    c = track[:, :, [0, 2]].mean(axis=1)  # (T, 2) body centre on the floor
    w = max(1, int(SLOT_WINDOW_S * OUT_FPS / 2))
    pad = np.pad(c, ((w, w), (0, 0)), mode="edge")
    k = np.ones(2 * w + 1) / (2 * w + 1)
    slow = np.stack([np.convolve(pad[:, j], k, mode="valid") for j in range(2)], axis=1)
    fast = c - slow
    limited = SLOT_MAX_M * np.tanh(fast / SLOT_MAX_M)
    shift = limited - c  # move the centre to the limited fast part around the spot (0, 0)
    out = track.copy()
    out[:, :, 0] += shift[:, None, 0]
    out[:, :, 2] += shift[:, None, 1]
    return out


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("audio")
    ap.add_argument("--members", type=int, default=5)
    ap.add_argument("--seed", type=int, default=0)
    ap.add_argument("--start-bar", type=int, default=2)
    ap.add_argument("--bars", type=int, default=8)
    ap.add_argument("--video")
    ap.add_argument("--out", default="demo-v2")
    ap.add_argument("--other-side", type=float, default=0.35)
    ap.add_argument("--jitter-ms", type=float, default=20.0)
    ap.add_argument("--legacy", action="store_true", help="run legacy to_front + vertex blend + unfiltered planner")
    ap.add_argument("--save-track", action="store_true", help="save rendered mesh track (.npz) for metric evaluation")
    a = ap.parse_args()
    rng = np.random.default_rng(a.seed)

    vocab = json.loads((work_root() / "moves" / "vocab.json").read_text(encoding="utf-8"))
    pos = {p["id"]: p for p in vocab["arm_positions"]}
    units, sessions = build_units(vocab, require_graded=not a.legacy)
    print(f"{len(units) // 2} real 4-count units (+ mirrors) from {len(sessions)} clips (legacy={a.legacy})")

    audio = load_audio(a.audio)
    counts = regularise_counts(audio["counts"])
    bars_idx = [i for i, c in enumerate(counts) if c["count"] == 1]
    start = bars_idx[min(a.start_bar, len(bars_idx) - 1)] - 1  # include the landing before count 1
    n = min(a.bars * 8 + 1, len(counts) - start)
    sel = counts[start:start + n]
    beat_times = np.array([c["t"] for c in sel])
    n_bars = (len(beat_times) - 1) // 8
    secs = audio.get("sections", [])
    sections = [next((s["label"] for s in secs if s["start"] <= beat_times[b * 8 + 1] < s["end"]), None) for b in range(n_bars)]

    data_holds = float(np.mean([c["motion"] == "hold" for s in vocab["sequences"] for c in s["counts"]]))
    plan = plan_routine(
        units, n_bars, sections, rng, other_side_p=a.other_side, hold_target=data_holds,
        max_mirror_gap=None if a.legacy else MAX_MIRROR_JOIN_GAP,
    )
    mesh = UnitMesh(sessions, legacy=a.legacy)
    if a.legacy:
        t_out, track = realise(plan, beat_times, mesh)
    else:
        t_out, track = realise_root_preserving(plan, beat_times, mesh)
    deltas = [0.0] + [float(rng.normal(0, a.jitter_ms / 1000)) for _ in range(a.members - 1)]

    def name(t, step):
        l, r, legs = t
        pair = (pos[l]["name"], pos[r]["name"])
        arms = CHEER_SHAPES.get(pair) or CHEER_SHAPES.get(pair[::-1]) or f"L {pos[l]['name']} / R {pos[r]['name']}"
        feet = step if step and step not in ("plant", "unknown") else (legs if legs != "stand" else "")
        return arms + (f" + {feet}" if feet else "")

    labels = [""]
    for u, _ in plan:
        labels += [name(t, s) for t, s in zip(u["tokens"], u["steps"])]
    holds = float(np.mean([m == "hold" for u, _ in plan for m in u["motion"]]))
    out = work_root() / "gen" / a.out
    out.mkdir(parents=True, exist_ok=True)
    join_gaps = [g for _, g in plan[1:]]
    mirror_gaps = [g for u, g in plan[1:] if u["mirrored"]]
    routine = {"audio": Path(a.audio).name, "bars": n_bars, "members": a.members, "seed": a.seed,
               "legacy": a.legacy, "first_bar": int(sel[1]["bar"]),
               "t_units": [round(float(beat_times[4 * k] - beat_times[0]), 3) for k in range(len(plan))],
               "units": [{"source": {"clip": u["wid"], "member": u["m"] + 1, "bar": u["bar"], "half": u["half"] + 1},
                          "mirrored": u["mirrored"], "join_gap": round(g, 3),
                          "verified_counts": u.get("verified_counts", 0),
                          "moves": labels[1 + 4 * k:5 + 4 * k]}
                         for k, (u, g) in enumerate(plan)],
               "hold_share": round(holds, 3), "data_hold_share": round(data_holds, 3),
               "mean_join_gap": round(float(np.mean(join_gaps)), 3),
               "max_join_gap": round(float(np.max(join_gaps)), 3) if join_gaps else 0.0,
               "max_mirror_gap": round(float(np.max(mirror_gaps)), 3) if mirror_gaps else 0.0,
               "zero_graded_units": sum(u.get("verified_counts", 0) == 0 for u, _ in plan),
               "distinct_sources": len({(u["wid"], u["m"], u["bar"]) for u, _ in plan})}
    (out / "routine.json").write_text(json.dumps(routine, ensure_ascii=False, indent=1), encoding="utf-8")
    if a.save_track:
        np.savez_compressed(out / "track.npz", t_out=t_out, track=track, beat_times=beat_times)
    raw = out / "preview_raw.mp4"
    render_mesh(raw, t_out, track, deltas, labels, beat_times, [c["bar"] for c in sel], [c["count"] for c in sel],
                mesh.src.body.faces)
    final = out / "preview.mp4"
    cmd = ["ffmpeg", "-y", "-loglevel", "error", "-i", str(raw)]
    if a.video:
        cmd += ["-ss", f"{beat_times[0]:.3f}", "-i", a.video, "-map", "0:v", "-map", "1:a", "-shortest", "-c:a", "aac"]
    cmd += ["-c:v", "libx264", "-pix_fmt", "yuv420p", "-crf", "23", str(final)]
    subprocess.run(cmd, check=True)
    raw.unlink()
    print(f"{n_bars} bars, {len(plan)} units; holds {holds:.2f} (data {data_holds:.2f}); "
          f"mean/max join gap {routine['mean_join_gap']}/{routine['max_join_gap']} torso (zero_graded={routine['zero_graded_units']}); "
          f"sources {routine['distinct_sources']} -> {final}")
    for k, (u, g) in enumerate(plan[:8]):
        print(f"  unit {k}: {'mirror ' if u['mirrored'] else ''}gap {g:.2f} :: " + " | ".join(labels[1 + 4 * k:5 + 4 * k]))


if __name__ == "__main__":
    main()
