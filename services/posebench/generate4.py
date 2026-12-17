"""Stage G5: choreography as cheer notation, then played back clean.

The earlier generators (generate2 / generate3) cut real 4- or 8-count stretches out of the videos and
joined them. Whatever the 3D estimate got wrong in those stretches (wobbling holds, bent "straight" arms,
fake dips) came along, and the result could only ever be a remix of what was filmed. Here a routine is
written the way a squad writes one, then danced by a body:

  1. notation (rules + data)
     - the song's beat grid gives the counts; a song section that comes back (chorus) gets the same
       8-counts again; every 8-count is two 4-count halves and the second half repeats, mirrors or
       answers the first (GRAMMAR["second_half"])
     - a half is one of a few count templates (GRAMMAR["halves"]): every count a new hit, open-close
       alternation, a held shape then an arm circle into the next shape, a long hold, ...
     - the shapes are the cheer grid shapes (low V, T, high V, punch front, up, diagonals, hands on hips,
       hand to head, ...) with the frequencies the reference squads dance them (notation.py over the
       base-style windows); a new hit never repeats the shape it comes from; bent shapes are the
       textbook ones (BENT_CANON), not the squads' measured ones
  2. arms: every count lands exactly on its shape on the beat and holds; between counts the arm snaps
     the short way with a minimum-jerk profile after holding HOLD_FRAC of the count, or, for a circle,
     turns straight in the body plane through a full turn into the next shape (both arms mirror each other)
  3. legs and torso: whole real 8-counts of the reference dancer (the reference squad's centre), cleaned
     by notation.py and time-warped count by count onto the new beats; every bar is turned to face the
     audience and bars are joined on the downbeat (joints blended, body rotations as quaternions)
  4. body: the MHR mesh is fitted to the composed skeleton (mhr_fit.py), starting from the reference
     dancer's own parameters at that moment of the 8-count

Everything that ends up on screen is either a grid shape, a rule-made transition or the reference
dancer's cleaned legs, so an arm cannot wobble, flip sides or bend for no reason.

usage (sam3d group, PYTHONPATH=<sam-3d-body repo>):
  python generate4.py <audio json> [--bars K] [--start-bar B] [--seed S] [--members N] [--ref window[:member]]
                      [--grammar rules.json] [--video song.mp4] [--out name]
Outputs in <work_root>/gen/<name>/: routine.json (the notation, 8-count by 8-count), sheet.txt, preview.mp4.
"""

from __future__ import annotations

import argparse
import json
import os
import subprocess
import sys
from collections import Counter
from pathlib import Path

import numpy as np

from clips import media_root, work_root
from notation import OUT as OUTWARD
from notation import bend_path, from_el_az, minjerk
from pilot_eval import L_HIP, L_SHO, R_HIP, R_SHO, body_frame, load_audio, unit

OUT_FPS = 30
HOLD_FRAC = 0.35  # share of a count the arm stays on its shape before it moves on to the next one
CIRCLE_START = 0.05  # a circle uses (almost) the whole count
JOIN_S = 0.16  # crossfade of the legs / torso at a bar join (each side of the downbeat)
LEG_JOIN_S = 0.06  # crossfade between non-contiguous real lower-body 1-count clips (each side of the beat)
GRAMMAR = {
    # 4-count templates: hit = any new shape, open = straight-arm shape, close = bent shape,
    # hold = keep the previous count's shape, circle = both arms circle into a new open shape
    "halves": {
        "hits": (["hit", "hit", "hit", "hit"], 0.35),
        "open-close": (["open", "close", "open", "close"], 0.20),
        "hold-circle": (["open", "hold", "circle", "hold"], 0.20),
        "close-open": (["close", "open", "hit", "hold"], 0.20),
        "long hold": (["open", "hold", "hold", "hold"], 0.05),
    },
    "second_half": {"repeat": 0.35, "mirror": 0.30, "new": 0.35},
    "hit_mix": {"open": 0.6, "close": 0.25, "mixed": 0.15},
}
CLOSE_SHAPES = ("hand on hip", "bent up (dagger)", "hand to head", "across the chest")
MIN_PAIR = 8  # an open / mixed shape pair needs this many sightings in the reference squads


# ---------------------------------------------------------------- vocabulary from the notation


def base_windows() -> list[str]:
    from moves import load_source_meta
    return [w for w, m in load_source_meta().items() if m.get("style") == "base"]


def default_ref() -> str:
    from moves import load_source_meta
    meta = load_source_meta()
    for w in base_windows():
        if meta[w].get("ref"):
            return w
    raise SystemExit("no base-style window with a reference member in moves/sources.tsv; pass --ref")


def learn_vocab(windows: list[str]) -> dict:
    """Shape pairs (left arm, right arm) the reference squads hold, with counts, and the typical bent shapes."""
    open_p, close_p, mixed_p = Counter(), Counter(), Counter()
    libs: dict[str, list] = {}
    for w in windows:
        p = work_root() / "notation" / f"{w}.json"
        if not p.exists():
            continue
        doc = json.loads(p.read_text(encoding="utf-8"))
        for n, (u, f) in doc.get("bent_shapes", {}).items():
            libs.setdefault(n, []).append((np.array(u), np.array(f)))
        for cs in doc["members"].values():
            for c in cs:
                L, R = c["L"], c["R"]
                if not L or not R or "unclear" in (L["kind"], R["kind"]):
                    continue
                key = (L["shape"], R["shape"])
                if L["kind"] == R["kind"] == "straight":
                    open_p[key] += 1
                elif L["kind"] == R["kind"] == "bent" and L["shape"] in CLOSE_SHAPES and R["shape"] in CLOSE_SHAPES:
                    close_p[key] += 1
                elif {L["kind"], R["kind"]} == {"straight", "bent"} and (L["shape"] in CLOSE_SHAPES or R["shape"] in CLOSE_SHAPES):
                    mixed_p[key] += 1
    bent = {n: (unit(np.median([x[0] for x in v], 0)), unit(np.median([x[1] for x in v], 0)))
            for n, v in libs.items() if n in CLOSE_SHAPES}
    keep = lambda c: Counter({k: v for k, v in c.items() if v >= MIN_PAIR})
    return {"open": keep(open_p), "close": keep(close_p), "mixed": keep(mixed_p), "bent": bent}


# The bent shapes as a coach teaches them (outward frame: x out, y up, z forward; ~0.28 m upper arm,
# ~0.25 m forearm). The squads' own median bent holds were tried first: a blind review (Gemini) saw them as
# slumped, hands on hips collapsing onto the thighs, because sleeves make the 3D elbows of every dancer soft.
BENT_CANON = {
    "hand on hip": ((0.6, -0.7, -0.2), (-0.6, -0.65, 0.3)),  # elbow out to the side, fist on the hip
    "bent up (dagger)": ((1.0, 0.0, 0.0), (0.0, 1.0, 0.0)),  # goal post: upper arm level, forearm up
    "hand to head": ((0.77, 0.64, 0.0), (-0.85, 0.3, 0.2)),  # elbow up and out, hand beside the head
    "across the chest": ((0.35, -0.45, 0.8), (-1.0, 0.05, 0.1)),  # forearm level across the chest
}


def arm_shape(name: str, vocab: dict) -> dict:
    """Outward-frame upper arm / forearm directions of a named shape."""
    if name in BENT_CANON:
        u, f = BENT_CANON[name]
        return {"name": name, "kind": "bent", "u": unit(np.array(u)), "f": unit(np.array(f))}
    if name in ("up", "down"):
        g = from_el_az(90 if name == "up" else -90, 0)
    else:
        head, el = name.rsplit(" ", 1)
        g = from_el_az(float(el), {"side": 0.0, "front": 90.0, "across": 180.0, "back": -90.0}[head])
    return {"name": name, "kind": "straight", "u": g, "f": g}


# ---------------------------------------------------------------- notation


def choose(rng, counter: Counter, avoid=None):
    items = [(k, v) for k, v in counter.items() if k != avoid]
    if not items:
        items = list(counter.items())
    w = np.array([v for _, v in items], float)
    return items[rng.choice(len(items), p=w / w.sum())][0]


def frontal(shape: dict) -> bool:
    return shape["kind"] == "straight" and abs(float(unit(shape["u"])[2])) < 0.5


def write_half(rng, vocab: dict, grammar: dict, prev: tuple) -> list[dict]:
    """Four counts: per count the (L, R) shape names and how the arms get there."""
    names = list(grammar["halves"])
    w = np.array([grammar["halves"][n][1] for n in names], float)
    tpl_name = names[rng.choice(len(names), p=w / w.sum())]
    tpl = grammar["halves"][tpl_name][0]
    out, cur = [], prev
    for slot in tpl:
        kind = slot
        if slot == "hit":
            mix = grammar["hit_mix"]
            ks = list(mix)
            kind = ks[rng.choice(len(ks), p=np.array([mix[k] for k in ks]) / sum(mix.values()))]
        if slot == "hold" and cur is not None:
            out.append({"slot": "hold", "pair": cur, "move": "hold"})
            continue
        if slot == "circle":
            # circles need straight arms in the body plane at both ends
            opts = Counter({k: v for k, v in vocab["open"].items()
                            if all(frontal(arm_shape(n, vocab)) for n in k)})
            nxt = choose(rng, opts, avoid=None)
            ok = cur is not None and all(frontal(arm_shape(n, vocab)) for n in cur)
            out.append({"slot": "circle", "pair": nxt, "move": "circle" if ok else "snap"})
            cur = nxt
            continue
        pool = vocab.get(kind) or vocab["open"]
        nxt = choose(rng, pool, avoid=cur)
        out.append({"slot": slot, "pair": nxt, "move": "snap"})
        cur = nxt
    for c in out:
        c["template"] = tpl_name
    return out


def mirror_count(c: dict) -> dict:
    d = dict(c)
    d["pair"] = (c["pair"][1], c["pair"][0])
    d["mirrored"] = True
    return d


def write_routine(rng, vocab: dict, grammar: dict, bars: list[int], section_of: dict) -> list[list[dict]]:
    """bars: target bar numbers; section_of: bar -> (section label, bar index inside the section)."""
    written: dict = {}
    routine, prev = [], None
    for b in bars:
        key = section_of.get(b)
        if key in written:  # the chorus comes back: dance it the same way
            bar = [dict(c) for c in written[key]]
        else:
            h1 = write_half(rng, vocab, grammar, prev)
            rel = list(grammar["second_half"])
            r = rel[rng.choice(len(rel), p=np.array([grammar["second_half"][k] for k in rel]) / sum(grammar["second_half"].values()))]
            if h1[0]["template"] == "long hold":
                r = "new"  # a held shape for a whole 8-count is not a routine
            if r == "repeat":
                h2 = [dict(c) for c in h1]
            elif r == "mirror":
                h2 = [mirror_count(c) for c in h1]
            pairs1 = [c["pair"] for c in h1]
            if r != "new" and (pairs1[:2] == pairs1[2:] or (r == "mirror" and [c["pair"] for c in h2] == pairs1)):
                # a half that already repeats itself (or mirrors onto itself) would make the 8-count one
                # 2-count pattern four times over: answer it instead
                r = "new"
            if r == "new":
                h2 = write_half(rng, vocab, grammar, h1[-1]["pair"])
            if h2[0]["pair"] == h1[-1]["pair"] and h2[0]["move"] != "hold":
                h2[0] = dict(h2[0], move="hold")
            for c in h2:
                c["second_half"] = r
            bar = h1 + h2
            if key is not None:
                written[key] = bar
        routine.append(bar)
        prev = bar[-1]["pair"]
    return routine


# ---------------------------------------------------------------- arms


def arm_track(routine_counts: list[dict], beat_t: np.ndarray, t_out: np.ndarray, vocab: dict, side: str,
              rng_sign: list[int], shape_fn=None) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """Outward-frame (u, f, w_floor) of one arm on the output frames. routine_counts[i] lands at beat_t[i].

    w_floor is 1.0 for straight-arm holds/transitions (aimed level with the floor in the dancer's facing
    plane) and 0.0 for folded holds (kept in the torso frame so hands stay on the hip/chest/head),
    blended with the same minimum-jerk curve on straight <-> folded transitions.
    """
    j = 0 if side == "L" else 1
    shapes = [(shape_fn or arm_shape)(c["pair"][j], vocab) for c in routine_counts]
    U = np.zeros((len(t_out), 3))
    Fm = np.zeros((len(t_out), 3))
    Wf = np.zeros(len(t_out))
    for fi, t in enumerate(t_out):
        i = int(np.searchsorted(beat_t, t, side="right"))  # next landing index
        if i == 0:
            U[fi], Fm[fi] = shapes[0]["u"], shapes[0]["f"]
            Wf[fi] = 1.0 if shapes[0]["kind"] == "straight" else 0.0
            continue
        if i >= len(shapes):
            U[fi], Fm[fi] = shapes[-1]["u"], shapes[-1]["f"]
            Wf[fi] = 1.0 if shapes[-1]["kind"] == "straight" else 0.0
            continue
        A, B, c = shapes[i - 1], shapes[i], routine_counts[i]
        wa = 1.0 if A["kind"] == "straight" else 0.0
        wb = 1.0 if B["kind"] == "straight" else 0.0
        t0, t1 = beat_t[i - 1], beat_t[i]
        if c["move"] == "hold" or (A["name"] == B["name"] and c["move"] != "circle"):
            U[fi], Fm[fi] = A["u"], A["f"]
            Wf[fi] = wa
            continue
        start = t0 + (CIRCLE_START if c["move"] == "circle" else HOLD_FRAC) * (t1 - t0)
        s = float(np.clip((t - start) / max(t1 - start, 1e-6), 0, 1))
        if s <= 0:
            U[fi], Fm[fi] = A["u"], A["f"]
            Wf[fi] = wa
            continue
        mj = float(minjerk(np.array([s]))[0])
        if c["move"] == "circle":
            a, b = unit(A["u"]), unit(B["u"])
            ta, tb = np.arctan2(a[1], a[0]), np.arctan2(b[1], b[0])
            sign = rng_sign[i]
            total = (tb - ta) % (2 * np.pi) if sign > 0 else -((ta - tb) % (2 * np.pi))
            if abs(total) < np.radians(200):
                total += sign * 2 * np.pi  # an arm circle goes all the way round
            th = ta + total * mj
            x, y = np.cos(th), np.sin(th)
            v = unit(np.array([x, y, 0.35 * max(0.0, -x)]))
            U[fi], Fm[fi] = v, v
            Wf[fi] = 1.0
        else:
            pu, pf = bend_path(A["u"], A["f"], B["u"], B["f"], 2, prof=np.array([0.0, mj]))
            U[fi], Fm[fi] = pu[-1], pf[-1]
            Wf[fi] = wa + (wb - wa) * mj
    return unit(U), unit(Fm), Wf


# ---------------------------------------------------------------- legs and torso from the reference dancer


def reference(ref: str):
    """Session, cleaned joints, MHR parameters and usable bars of the reference dancer."""
    from mhr_fit import member_params
    from notation import notate_session, source_row
    from pilot_eval import load_session
    wid, _, mem = ref.partition(":")
    row = source_row(wid)
    S = load_session(wid, row["model"], str(media_root() / row["audio"].replace("\\", os.sep)), row["members"])
    m = (int(mem) if mem else (row["ref"] or 1)) - 1
    res = notate_session(S, [m])[m]
    g, b, valid = member_params(S, m, row["model"])
    inside = np.where(S["beats_in"])[0]
    land = S["beat_idx"][inside]
    counts = res["counts"]
    bars: dict[int, list[int]] = {}
    for i, c in enumerate(counts):
        bars.setdefault(c["bar"], [None] * 8)[c["count"] - 1] = i
    ok = res["ok"]
    k = res["clean"]
    usable = []
    for bar, idx in sorted(bars.items()):
        nxt = bars.get(bar + 1)
        if None in idx or not nxt or nxt[0] is None:
            continue
        f0, f1 = int(land[idx[0]]), int(land[nxt[0]])
        legs = [counts[i]["leg"] for i in idx]
        if any(x in ("kneel", "squat", "unknown") for x in legs):
            continue  # floor work and lost legs stay out of the loops for now
        seg = slice(f0, f1 + 1)
        if ok[seg].mean() < 0.85:
            continue
        # turns stay in (the reference dancer turns or faces a diagonal in most 8-counts; the written arms
        # live in the dancer's body frame, so they turn with the body)
        usable.append({"bar": bar, "frames": [int(land[i]) for i in idx] + [f1], "legs": legs})
    return {"S": S, "m": m, "clean": k, "g": g, "b": b, "valid": valid, "bars": usable, "wid": wid}


def warp(src_frames: list[int], beat_t: np.ndarray, t: np.ndarray) -> np.ndarray:
    """Target times -> fractional source frames, count by count (extrapolated past both ends)."""
    f = np.asarray(src_frames, float)
    before = f[0] + (t - beat_t[0]) * (f[1] - f[0]) / (beat_t[1] - beat_t[0])
    after = f[-1] + (t - beat_t[-1]) * (f[-1] - f[-2]) / (beat_t[-1] - beat_t[-2])
    return np.where(t < beat_t[0], before, np.where(t > beat_t[-1], after, np.interp(t, beat_t, f)))


def sample(arr: np.ndarray, x: np.ndarray) -> np.ndarray:
    x = np.clip(x, 0, len(arr) - 1)
    i0 = np.floor(x).astype(int)
    i1 = np.minimum(i0 + 1, len(arr) - 1)
    w = (x - i0).reshape((-1,) + (1,) * (arr.ndim - 1))
    return arr[i0] * (1 - w) + arr[i1] * w


def facing_turn(k: np.ndarray, up: np.ndarray) -> float:
    """Signed angle (rad) about `up` that turns a pose's left-right axis onto the camera's x axis."""
    side = k[L_SHO] - k[R_SHO] + k[L_HIP] - k[R_HIP]
    side = side - (side @ up) * up
    x = np.array([1.0, 0.0, 0.0]) - up[0] * up
    side, x = side / np.linalg.norm(side), x / np.linalg.norm(x)
    return float(np.arctan2(np.cross(side, x) @ up, side @ x))


def lower_body(ref: dict, plan_bars: list[dict], bar_beats: list[np.ndarray], t_out: np.ndarray):
    """Joints (cleaned) and MHR parameters of the reference dancer, the chosen 8-counts warped onto the
    new beats and crossfaded at the downbeats. Every 8-count is first turned (about the vertical) so it
    starts facing the audience: two 8-counts that start facing different ways would otherwise be blended
    through a body lying on its side. Whole-body rotations are blended as rotations (quaternions)."""
    from scipy.spatial.transform import Rotation as Rot

    from avatar import GLOBAL_ROT_ORDER, interp_global_rot
    from mhr_fit import CAM_TO_MODEL
    k = np.nan_to_num(ref["clean"])
    g, b = np.nan_to_num(ref["g"]), np.nan_to_num(ref["b"])
    up = np.nanmedian((ref["clean"][:, L_SHO] + ref["clean"][:, R_SHO] - ref["clean"][:, L_HIP] - ref["clean"][:, R_HIP]) / 2, 0)
    up = up / np.linalg.norm(up)
    J = np.zeros((len(t_out), 25, 3))
    Q = np.zeros((len(t_out), 4))
    B = np.zeros((len(t_out), b.shape[1]))
    W = np.zeros(len(t_out))
    for n, (pb, bt) in enumerate(zip(plan_bars, bar_beats)):
        x = warp(pb["frames"], bt, t_out)
        # weight: 1 inside the bar, fading over JOIN_S around its first / last landing (where the next
        # bar fades in); the routine's first and last bars carry on past the ends
        lo = bt[0] - t_out if n > 0 else np.full(len(t_out), -np.inf)
        hi = t_out - bt[-1] if n < len(plan_bars) - 1 else np.full(len(t_out), -np.inf)
        d = np.maximum(lo, hi)
        w = np.clip(0.5 - d / (2 * JOIN_S), 0, 1)
        w = w * w * (3 - 2 * w)
        sel = w > 0
        if not sel.any():
            continue
        th = facing_turn(k[pb["frames"][0]], up)
        turn_cam = Rot.from_rotvec(up * th)
        turn_model = Rot.from_rotvec(up * CAM_TO_MODEL * th)
        kj = sample(k, x[sel])
        J[sel] += w[sel, None, None] * turn_cam.apply(kj.reshape(-1, 3)).reshape(kj.shape)
        q = (turn_model * Rot.from_euler(GLOBAL_ROT_ORDER, interp_global_rot(g, x[sel]))).as_quat()
        # one hemisphere per frame (the bar already blended in there), so the weighted sum is a blend
        prev = Q[sel]
        has = np.linalg.norm(prev, axis=1) > 0
        ref_q = np.where(has[:, None], prev, q)
        q *= np.where((q * ref_q).sum(1) < 0, -1.0, 1.0)[:, None]
        Q[sel] += w[sel, None] * q
        B[sel] += w[sel, None] * sample(b, x[sel])
        W[sel] += w[sel]
    W = np.maximum(W, 1e-6)
    J = J / W[:, None, None]
    G = Rot.from_quat(Q / np.linalg.norm(Q, axis=1, keepdims=True))
    # basic moves face the audience: the remaining turn of every frame (the reference dancer's turns and
    # diagonals, and what is left of a facing difference at a join) is taken out, smoothly
    from scipy.signal import savgol_filter
    th = np.unwrap([facing_turn(J[i], up) for i in range(len(J))])
    th = savgol_filter(th, min(len(th) // 2 * 2 - 1, 9), 2) if len(th) >= 5 else th
    turn = Rot.from_rotvec(up[None] * th[:, None])
    J = np.stack([turn[i].apply(J[i]) for i in range(len(J))])
    G = (Rot.from_rotvec((up * CAM_TO_MODEL)[None] * th[:, None]) * G).as_euler(GLOBAL_ROT_ORDER)
    return J, G, B / W[:, None]


# ---------------------------------------------------------------- real lower-body motion library


def _leg_state_sided(d: dict[str, np.ndarray], f: int) -> tuple[str, str | None, float, float]:
    """Same geometry as moves.leg_state, also returning active leg ('L'/'R'/'both'/None) and (max_knee, min_knee)."""
    from geom3d import angle
    from moves import _elev
    th = {s: d[f"{s} thigh"][f] for s in "LR"}
    sh = {s: d[f"{s} shin"][f] for s in "LR"}
    if any(np.isnan(v).any() for v in list(th.values()) + list(sh.values())):
        return "unknown", None, 0.0, 0.0
    knee = {s: float(angle(th[s], sh[s])) for s in "LR"}
    kmax, kmin = max(knee.values()), min(knee.values())
    other = {"L": "R", "R": "L"}
    for s in "LR":
        if abs(_elev(sh[s])) < 35 and sh[s][2] < -0.3 and knee[s] > 60:
            if knee[other[s]] > 50:
                return "kneel", s, kmax, kmin
            return "heel kick", s, kmax, kmin
    if kmin > 45:
        return "squat", "both", kmax, kmin
    for s in "LR":
        if _elev(th[s]) > -35 and knee[other[s]] < 30:
            return "leg lift", s, kmax, kmin
    if kmax > 40 and kmin < 25:
        return "lunge", ("L" if knee["L"] > knee["R"] else "R"), kmax, kmin
    return "stand", None, kmax, kmin


def _align_vec_rotvec(src: np.ndarray, dst: np.ndarray) -> np.ndarray:
    """Minimal rotation vector mapping unit vector src onto unit vector dst."""
    a, b = unit(src), unit(dst)
    v = np.cross(a, b)
    s = float(np.linalg.norm(v))
    c = float(np.clip(np.dot(a, b), -1.0, 1.0))
    if s < 1e-8:
        return np.zeros(3) if c > 0 else np.array([np.pi, 0.0, 0.0])
    return (v / s) * float(np.arctan2(s, c))


def _lower_feat(k_al: np.ndarray, fi: int) -> np.ndarray:
    """Pelvis-relative lower-body joint positions (hips, knees, ankles) in leveled front-facing coords."""
    hip = 0.5 * (k_al[fi, L_HIP] + k_al[fi, R_HIP])
    return (k_al[fi, 11:17] - hip[None]).reshape(-1)


def _clip_clarity(lg: str, kmax: float, kmin: float) -> tuple[bool, float]:
    """Keep only unmistakable, anatomically clean leg moves and score their clarity."""
    if lg == "heel kick":
        return (kmax >= 80.0 and kmin <= 35.0), min((kmax - 80.0) / 40.0, 1.0)
    if lg == "lunge":
        return (kmax >= 42.0 and kmin <= 25.0), min((kmax - 42.0) / 25.0, 1.0)
    if lg == "squat":
        return (kmin >= 45.0), min((kmin - 45.0) / 35.0, 1.0)
    if lg == "kneel":
        return (kmax >= 75.0 and kmin >= 55.0), min((kmin - 55.0) / 45.0, 1.0)
    if lg == "stand":
        return (kmax <= 40.0), max(0.0, 1.0 - kmax / 40.0)
    return False, 0.0


def _kinematic_odometry_mhr(k_al: np.ndarray, air: np.ndarray) -> tuple[float, float]:
    """Estimate (dx, dz) root travel in MHR scene coords (+x right, +z front) from planted-foot kinematics on k_al."""
    la, ra = k_al[:, 15], k_al[:, 16]
    pos = np.zeros((len(k_al), 2), np.float64)
    for f in range(1, len(k_al)):
        if air[f] or air[f - 1]:
            pos[f] = pos[f - 1] + (pos[f - 1] - pos[f - 2] if f >= 2 else 0.0) * 0.8
            continue
        ly0, ry0 = float(la[f - 1, 1]), float(ra[f - 1, 1])
        ly1, ry1 = float(la[f, 1]), float(ra[f, 1])
        # k_al has cam_up = [0, -1, 0], so larger y = closer to floor (planted)
        both_down = abs(ly0 - ry0) < 0.035 and abs(ly1 - ry1) < 0.035
        if both_down:
            d = 0.5 * ((la[f] - la[f - 1]) + (ra[f] - ra[f - 1]))
        else:
            d = (la[f] - la[f - 1]) if (ly1 >= ry1) else (ra[f] - ra[f - 1])
        # Camera +x -> MHR +x; camera +z (back) -> MHR -z, so pelvis delta in MHR is (-dx_cam, +dz_cam)
        pos[f] = pos[f - 1] + np.array([-d[0], d[2]])
    return float(pos[-1, 0]), float(pos[-1, 1])


def _travel_dir_from_xz(dx: float, dz: float, min_dist: float = 0.12) -> str | None:
    """Classify MHR-scene floor delta `(dx, dz)` (+x right, +z front) into 6 travel directions."""
    if np.hypot(dx, dz) < min_dist:
        return None
    ax, az = abs(dx), abs(dz)
    if ax >= 2.0 * az:
        return "side_R" if dx > 0 else "side_L"
    if az >= 2.0 * ax:
        return "front" if dz > 0 else "back"
    return "diag_R" if dx > 0 else "diag_L"


def _flip_travel_dir(td: str | None) -> str | None:
    return {"side_L": "side_R", "side_R": "side_L", "diag_L": "diag_R", "diag_R": "diag_L"}.get(td, td)


def lower_body_library(windows: list[str], ref_wid: str | None = None) -> list[dict]:
    """Collect clean, plausible, unoccluded 1-count lower-body MHR motion clips from the base squad windows.

    Every clip is leveled by its window's standing vertical (`up -> [0, -1, 0]` in camera frame and
    `[0, +1, 0]` in MHR model frame) and turned to face the audience, so clips from different windows
    splice without camera-pitch jumps or facing flips. Clips also record real-dancer floor displacement
    (`disp_xz`), planted-foot kinematic stride (`kin_xz`), step class, and `travel_dir` for travelling steps.
    """
    import cv2
    from scipy.spatial.transform import Rotation as Rot

    from avatar import GLOBAL_ROT_ORDER
    from formation_check import load_floor_homography, project_members_to_floor, video_id_from_window
    from generate2 import flight_frames
    from mhr_fit import CAM_TO_MODEL, member_params
    from motion_units import foot_tracks, step_in_count
    from notation import smooth_track, source_row
    from pilot_eval import load_session
    from track_stitch import members_from_tracks

    cam_up = np.array([0.0, -1.0, 0.0])
    clips: list[dict] = []

    for wid in windows:
        row = source_row(wid)
        S = load_session(wid, row["model"], str(media_root() / row["audio"].replace("\\", os.sep)), row["members"])
        torso = []
        for m in range(S["M"]):
            k = S["k3"][:, m]
            v = (k[:, L_SHO] + k[:, R_SHO]) / 2 - (k[:, L_HIP] + k[:, R_HIP]) / 2
            torso.append(v[~np.isnan(v).any(1)])
        up_w = unit(np.median(np.concatenate(torso), axis=0))
        rv_lvl = _align_vec_rotvec(up_w, cam_up)
        lvl_cam = Rot.from_rotvec(rv_lvl)
        lvl_mod = Rot.from_rotvec(rv_lvl * CAM_TO_MODEL)

        z2 = np.load(S["d"] / f"pose_{row['model']}.npz")
        k2, _, _ = members_from_tracks(z2["kp"], S["boxes"], S["tids"], S["M"], fps=S["fps"], app=S.get("app"))
        feet = [foot_tracks(k2[:, m], S["k3"][:, m], S["fps"]) for m in range(S["M"])]
        air_all = [flight_frames(f, S["fps"]) for f in feet]
        inside = np.where(S["beats_in"])[0]
        bi = S["beat_idx"][inside]

        # Real-dancer floor displacement source: homography if available, else leveled mhr_pred_cam_t
        vid = video_id_from_window(wid)
        an_path = media_root() / "library" / vid / "analysis.json"
        xy_h = None
        if an_path.exists():
            f0_im = cv2.imread(str(S["d"] / "frames" / "000000.jpg"))
            if f0_im is not None:
                H_mat, _ = load_floor_homography(an_path)
                xy_h = project_members_to_floor(S, H_mat, float(f0_im.shape[1]), float(f0_im.shape[0]))
        z_base = np.load(S["d"] / f"pose_{row['model'].replace('+stab', '')}.npz")
        cam_t_all = z_base["mhr_pred_cam_t"] if "mhr_pred_cam_t" in z_base.files else None
        kp3d_base = z_base["kp3d"]

        for m in range(S["M"]):
            g, b, valid = member_params(S, m, row["model"])
            plaus = np.asarray(S["plausible"][m], bool)
            k_raw = S["k3"][:, m]
            k_sm = smooth_track(S["k3_fill"][:, m])
            col_m = np.full(len(kp3d_base), -1)
            for cc in S["member_cols"][m]:
                col_m[~np.isnan(kp3d_base[:, cc, 0, 0])] = cc
            for i in range(1, len(bi)):
                f0, f1 = int(bi[i - 1]), int(bi[i])
                if f1 - f0 < 2:
                    continue
                seg = slice(f0, f1 + 1)
                if not (valid[seg].all() and plaus[seg].all()):
                    continue
                if np.isnan(k_raw[seg, 5:17]).any() or np.isnan(g[seg]).any() or np.isnan(b[seg]).any():
                    continue
                lg0, s0, _, _ = _leg_state_sided(S["dirs"][m], f0)
                lg1, s1, kmax1, kmin1 = _leg_state_sided(S["dirs"][m], f1)
                if "unknown" in (lg0, lg1) or lg1 == "leg lift" or lg0 == "leg lift":
                    continue
                ok_clr, clr = _clip_clarity(lg1, kmax1, kmin1)
                if not ok_clr:
                    continue
                th0 = facing_turn(k_sm[f0], up_w)
                th1 = facing_turn(k_sm[f1], up_w)
                max_face = 68.0 if "lunge" in (lg0, lg1) else 55.0
                if max(abs(np.degrees(th0)), abs(np.degrees(th1))) > max_face:
                    continue
                # Level first, then turn the clip by its median horizontal facing so it faces the audience
                k_seg = lvl_cam.apply(k_sm[seg].reshape(-1, 3)).reshape(-1, 25, 3)
                g_rot = lvl_mod * Rot.from_euler(GLOBAL_ROT_ORDER, g[seg])
                ths = np.unwrap([facing_turn(k_seg[j], cam_up) for j in range(len(k_seg))])
                th_med = float(np.median(ths))
                turn_c = Rot.from_rotvec(cam_up * th_med)
                turn_m = Rot.from_rotvec((cam_up * CAM_TO_MODEL) * th_med)
                k_al = turn_c.apply(k_seg.reshape(-1, 3)).reshape(k_seg.shape)
                k_al = k_al - 0.5 * (k_al[:, L_HIP:L_HIP + 1] + k_al[:, R_HIP:R_HIP + 1])
                g_al = (turn_m * g_rot).as_euler(GLOBAL_ROT_ORDER).astype(np.float32)
                b_seg = b[seg].astype(np.float32).copy()
                air_seg = air_all[m][seg].astype(bool).copy()
                has_flight = bool(air_seg[1:-1].any())

                # Real floor displacement & planted-foot kinematic stride in MHR coords (+x right, +z front)
                kx, kz = _kinematic_odometry_mhr(k_al, air_seg)
                # Floor-coordinate foot lift: lowest ankle on each frame sets floor_y (cam_up = [0, -1, 0], +y down),
                # so lowering/bouncing the pelvis shifts both ankles equally and never passes as a foot lift.
                la_y, ra_y = k_al[:, 15, 1], k_al[:, 16, 1]
                floor_y = np.maximum(la_y, ra_y)
                foot_lift = float(max(np.max(floor_y - la_y), np.max(floor_y - ra_y)))
                # Upright torso check in leveled k_al (cam_up = [0, -1, 0]): reject bowing/hunched clips for travel
                t_vec = 0.5 * (k_al[:, L_SHO] + k_al[:, R_SHO]) - 0.5 * (k_al[:, L_HIP] + k_al[:, R_HIP])
                t_norm = np.linalg.norm(t_vec, axis=1, keepdims=True)
                upright_min = float(np.min((t_vec / np.maximum(t_norm, 1e-6)) @ cam_up))
                rx, rz = 0.0, 0.0
                if xy_h is not None and np.isfinite(xy_h[f0, m, 0]) and np.isfinite(xy_h[f1, m, 0]):
                    rx = float(xy_h[f1, m, 0] - xy_h[f0, m, 0])
                    rz = -float(xy_h[f1, m, 1] - xy_h[f0, m, 1])  # stage +y (back) -> MHR -z
                elif cam_t_all is not None and col_m[f0] >= 0 and col_m[f1] >= 0:
                    dct = (turn_c * lvl_cam).apply(cam_t_all[f1, col_m[f1]] - cam_t_all[f0, col_m[f0]])
                    rx, rz = float(dct[0]), -float(dct[2])
                step_kind = step_in_count(feet[m], f0, f1)["step"]
                travel_dir = None
                if (
                    not has_flight
                    and lg0 != "kneel"
                    and lg1 == "stand"
                    and upright_min >= 0.88  # torso within ~28 deg of vertical (no bowing/hunched clips)
                    and foot_lift >= 0.035
                    and step_kind in ("step out", "close", "step", "tap", "plant")
                ):
                    r_mag, k_mag = float(np.hypot(rx, rz)), float(np.hypot(kx, kz))
                    # Require real displacement and kinematic stride to agree in direction (cosine > 0.25)
                    if r_mag >= 0.10 and k_mag >= 0.07 and (rx * kx + rz * kz) / (r_mag * k_mag) >= 0.25:
                        travel_dir = _travel_dir_from_xz(kx, kz, min_dist=0.07)
                    elif k_mag >= 0.12 and step_kind in ("step out", "close", "step"):
                        travel_dir = _travel_dir_from_xz(kx, kz, min_dist=0.12)

                clips.append({
                    "wid": wid, "m": m, "f0": f0, "f1": f1,
                    "lg0": lg0, "s0": s0, "lg1": lg1, "s1": s1,
                    "has_flight": has_flight,
                    "mirrored": False,
                    "step": step_kind,
                    "foot_lift": round(foot_lift, 4),
                    "disp_xz": (round(rx, 4), round(rz, 4)),
                    "kin_xz": (round(kx, 4), round(kz, 4)),
                    "travel_dir": travel_dir,
                    "k": k_al, "g": g_al, "b": b_seg, "air": air_seg,
                    "f_start": _lower_feat(k_al, 0), "f_end": _lower_feat(k_al, -1),
                    "clarity": clr + (0.15 if wid == ref_wid else 0.0),
                })
    return clips


# MHR 133-param L <-> R mirror map (verified against mirror_verts on real clips: ~1.1 mm mean error):
# spine/neck roll+yaw negate; paired arm/wrist/leg/body blocks swap with +1 sign.
_MHR_MIRROR_NEG = (0, 1, 2, 3, 6, 7, 8, 9, 12, 13, 15, 16, 18, 19, 21, 22)
_MHR_MIRROR_SWAPS = (
    (24, 34), (25, 35), (26, 36), (27, 37), (28, 38), (29, 39), (30, 40),
    (31, 41), (32, 42), (33, 43),
    (44, 53), (45, 54), (46, 55), (47, 56), (48, 57), (49, 58), (50, 59), (51, 60), (52, 61),
    (116, 120), (117, 121), (118, 122), (119, 123),
)
_REFLECT_X = np.diag([-1.0, 1.0, 1.0])


def _flip_side(sd: str | None) -> str | None:
    if sd == "L":
        return "R"
    if sd == "R":
        return "L"
    return sd


def _mirror_lower_clip(c: dict) -> dict:
    """Mirror a leveled, front-facing lower-body clip L <-> R (keypoints, global_rot, MHR body_pose)."""
    from scipy.spatial.transform import Rotation as Rot

    from avatar import GLOBAL_ROT_ORDER
    from generate import mirror_pose

    k_m = mirror_pose(c["k"])
    R = Rot.from_euler(GLOBAL_ROT_ORDER, c["g"]).as_matrix()
    R_m = np.einsum("ij,fjk,kl->fil", _REFLECT_X, R, _REFLECT_X)
    g_m = Rot.from_matrix(R_m).as_euler(GLOBAL_ROT_ORDER).astype(np.float32)
    b_m = c["b"].copy()
    b_m[:, list(_MHR_MIRROR_NEG)] *= -1.0
    for i, j in _MHR_MIRROR_SWAPS:
        b_m[:, i], b_m[:, j] = c["b"][:, j].copy(), c["b"][:, i].copy()
    dx_d, dz_d = c.get("disp_xz", (0.0, 0.0))
    kx_d, kz_d = c.get("kin_xz", (0.0, 0.0))
    return {
        **c,
        "s0": _flip_side(c["s0"]),
        "s1": _flip_side(c["s1"]),
        "mirrored": not c.get("mirrored", False),
        "disp_xz": (-dx_d, dz_d),
        "kin_xz": (-kx_d, kz_d),
        "travel_dir": _flip_travel_dir(c.get("travel_dir")),
        "k": k_m,
        "g": g_m,
        "b": b_m,
        "f_start": _lower_feat(k_m, 0),
        "f_end": _lower_feat(k_m, -1),
    }


def _reverse_lower_clip(c: dict) -> dict:
    """Time-reverse a grounded stand->stand lower-body clip to expand backward/diagonal travelling coverage."""
    k_r = c["k"][::-1].copy()
    g_r = c["g"][::-1].copy()
    b_r = c["b"][::-1].copy()
    air_r = c["air"][::-1].copy()
    dx_d, dz_d = c.get("disp_xz", (0.0, 0.0))
    kx_d, kz_d = c.get("kin_xz", (0.0, 0.0))
    step_flip = {"step out": "close", "close": "step out"}.get(c.get("step"), c.get("step"))
    return {
        **c,
        "f0": c["f1"],
        "f1": c["f0"],
        "lg0": c["lg1"],
        "s0": c["s1"],
        "lg1": c["lg0"],
        "s1": c["s0"],
        "reversed": not c.get("reversed", False),
        "step": step_flip,
        "disp_xz": (-dx_d, -dz_d),
        "kin_xz": (-kx_d, -kz_d),
        "travel_dir": _travel_dir_from_xz(-kx_d, -kz_d, min_dist=0.07),
        "k": k_r,
        "g": g_r,
        "b": b_r,
        "air": air_r,
        "f_start": _lower_feat(k_r, 0),
        "f_end": _lower_feat(k_r, -1),
    }


def _clips_contiguous(a: dict, b: dict) -> bool:
    """True iff clip `b` directly continues clip `a` from the same dancer, mirror state, and playback direction."""
    return (
        a["wid"] == b["wid"]
        and a["m"] == b["m"]
        and a["f1"] == b["f0"]
        and bool(a.get("mirrored", False)) == bool(b.get("mirrored", False))
        and bool(a.get("reversed", False)) == bool(b.get("reversed", False))
    )


def plan_lower_body(
    rng, clips: list[dict], routine: list[list[dict]], bars: list[int], section_of: dict,
) -> list[dict]:
    """Choose one real 1-count lower-body clip per count (plus a trailing hold clip), preferring exact
    contiguous continuations of the same dancer and closest boundary leg pose. Mirrors clips L <-> R when
    a side is missing for a transition, and never silently disagrees with the written leg/side/jump."""
    if not clips:
        raise ValueError("plan_lower_body: lower-body clip library is empty")

    from mhr_fit import ARM_PARAMS
    arm_mask = np.zeros(133, bool)
    arm_mask[ARM_PARAMS] = True
    leg_idx = np.where(~arm_mask)[0]

    by_trans: dict[tuple[str, str], list[dict]] = {}
    by_lg1: dict[str, list[dict]] = {}
    by_cont: dict[tuple[str, int, int], list[dict]] = {}
    for c in clips:
        by_trans.setdefault((c["lg0"], c["lg1"]), []).append(c)
        by_lg1.setdefault(c["lg1"], []).append(c)
        by_cont.setdefault((c["wid"], c["m"], c["f0"]), []).append(c)

    mir_cache: dict[tuple[str, int, int, bool], dict] = {}

    def mirror_of(c: dict) -> dict:
        key = (c["wid"], c["m"], c["f0"], bool(c.get("mirrored", False)))
        if key not in mir_cache:
            mir_cache[key] = _mirror_lower_clip(c)
        return mir_cache[key]

    def pick_one(prev_clip: dict | None, lg0: str, s0: str | None, lg1: str, s1: str | None, want_jump: bool, used: Counter) -> dict:
        def filter_cands(pool: list[dict], mir: bool, req_s1: bool, req_s0: bool, req_jump: bool) -> list[dict]:
            want_s1 = _flip_side(s1) if mir else s1
            want_s0 = _flip_side(s0) if mir else s0
            out = pool
            if req_s1 and want_s1 in ("L", "R"):
                out = [c for c in out if c["s1"] == want_s1]
            if req_s0 and want_s0 in ("L", "R"):
                out = [c for c in out if c["s0"] == want_s0]
            if req_jump:
                out = [c for c in out if c["has_flight"] == want_jump]
            return [mirror_of(c) for c in out] if mir else out

        base_pool = by_trans.get((lg0, lg1), [])
        lg1_pool = by_lg1.get(lg1, [])
        cands: list[dict] = []
        for pool, mir, rs1, rs0, rj in (
            (base_pool, False, True, True, True),
            (base_pool, False, True, False, True),
            (base_pool, True, True, True, True),
            (base_pool, True, True, False, True),
            (lg1_pool, False, True, False, True),
            (lg1_pool, True, True, False, True),
            (base_pool, False, True, True, False),
            (base_pool, False, True, False, False),
            (base_pool, True, True, True, False),
            (base_pool, True, True, False, False),
            (lg1_pool, False, True, False, False),
            (lg1_pool, True, True, False, False),
            (base_pool, False, False, False, False),
            (lg1_pool, False, False, False, False),
        ):
            cands = filter_cands(pool, mir, rs1, rs0, rj)
            if cands:
                break
        if not cands:
            cands = by_lg1.get("stand") or list(clips)

        # Prefer exact contiguous continuation from the same dancer ONLY when leg, side, and jump all match
        if prev_clip is not None:
            prev_mir = bool(prev_clip.get("mirrored", False))
            want_s1 = _flip_side(s1) if prev_mir else s1
            cont = [
                c for c in by_cont.get((prev_clip["wid"], prev_clip["m"], prev_clip["f1"]), [])
                if c["lg1"] == lg1
                and (want_s1 not in ("L", "R") or c["s1"] == want_s1)
                and c["has_flight"] == want_jump
            ]
            if cont:
                return mirror_of(cont[0]) if prev_mir else cont[0]

        def score(c: dict) -> float:
            if prev_clip is None:
                gap = 0.0
            else:
                g_kp = float(np.linalg.norm(c["f_start"] - prev_clip["f_end"]))
                g_b = float(np.linalg.norm(c["b"][0, leg_idx] - prev_clip["b"][-1, leg_idx])) / np.sqrt(len(leg_idx))
                gap = g_kp + 0.35 * g_b
            rep = 0.12 * used[(c["wid"], c["m"], c["f0"], bool(c.get("mirrored", False)))]
            mir_pen = 0.03 if c.get("mirrored", False) else 0.0
            return gap + rep + mir_pen - 0.15 * c["clarity"]

        ranked = sorted(cands, key=score)
        k_top = min(2, len(ranked))
        chosen = ranked[int(rng.integers(k_top))] if prev_clip is None or score(ranked[k_top - 1]) < score(ranked[0]) + 0.08 else ranked[0]
        used[(chosen["wid"], chosen["m"], chosen["f0"], bool(chosen.get("mirrored", False)))] += 1
        return chosen

    used: Counter = Counter()
    saved_bars: dict = {}
    plan: list[dict] = []
    prev_clip: dict | None = None
    prev_lg, prev_sd = "stand", None

    for b, bar in zip(bars, routine):
        key = section_of.get(b)
        if (
            key in saved_bars
            and saved_bars[key][0]["lg0"] == prev_lg
            and all(
                cl["lg1"] == c.get("leg", "stand")
                and (c.get("leg_side") not in ("L", "R") or cl["s1"] == c.get("leg_side"))
                and cl["has_flight"] == bool(c.get("jump", False))
                for cl, c in zip(saved_bars[key], bar)
            )
        ):
            bar_clips = saved_bars[key]
            plan.extend(bar_clips)
            prev_clip = bar_clips[-1]
            prev_lg, prev_sd = bar[-1].get("leg", "stand"), bar[-1].get("leg_side")
            continue
        bar_clips = []
        for c in bar:
            lg1 = c.get("leg", "stand")
            s1 = c.get("leg_side")
            jp = bool(c.get("jump", False))
            chosen = pick_one(prev_clip, prev_lg, prev_sd, lg1, s1, jp, used)
            # Keep written notation in sync if a depleted library forced a fallback
            if chosen["lg1"] != lg1:
                c["leg"] = chosen["lg1"]
                c["leg_side"] = chosen["s1"]
                lg1, s1 = chosen["lg1"], chosen["s1"]
            elif s1 in ("L", "R") and chosen["s1"] != s1:
                c["leg_side"] = chosen["s1"]
                s1 = chosen["s1"]
            if jp and not chosen["has_flight"]:
                c["jump"] = False
            bar_clips.append(chosen)
            prev_clip, prev_lg, prev_sd = chosen, lg1, s1
        if key is not None and key not in saved_bars:
            saved_bars[key] = bar_clips
        plan.extend(bar_clips)

    # Trailing count (beat_t[-2] -> beat_t[-1]) holds/returns cleanly after the final written count
    end_lg = prev_lg if prev_lg == "kneel" else "stand"
    plan.append(pick_one(prev_clip, prev_lg, prev_sd, end_lg, prev_sd if end_lg == "kneel" else None, False, used))
    return plan


def lower_body_from_clips(
    clip_plan: list[dict], want_jumps: list[bool], beat_t: np.ndarray, t_out: np.ndarray,
) -> tuple[np.ndarray, np.ndarray, np.ndarray, np.ndarray]:
    """Assemble (J, G0, B0, air_out) over t_out from the chosen real 1-count lower-body clips.

    clip_plan[i] lands on beat_t[i] (transitions over [beat_t[i-1], beat_t[i]]; clip_plan[0] leads into
    beat_t[0] over [beat_t[0] - dt0, beat_t[0]]). Contiguous clips from the same dancer join seamlessly;
    spliced clips crossfade over LEG_JOIN_S around the beat (quaternions for root rotation).
    """
    from scipy.spatial.transform import Rotation as Rot

    from avatar import GLOBAL_ROT_ORDER, interp_global_rot

    n_clips = len(clip_plan)
    assert n_clips == len(beat_t), f"clip_plan ({n_clips}) must match beat_t ({len(beat_t)})"
    dt0 = float(beat_t[1] - beat_t[0])
    starts = np.concatenate([[beat_t[0] - dt0], beat_t[:-1]])
    ends = beat_t

    contiguous = [False] * n_clips
    for i in range(1, n_clips):
        contiguous[i] = _clips_contiguous(clip_plan[i - 1], clip_plan[i])

    J = np.zeros((len(t_out), 25, 3))
    Q = np.zeros((len(t_out), 4))
    B = np.zeros((len(t_out), 133))
    W = np.zeros(len(t_out))
    air_out = np.zeros(len(t_out), bool)

    for i, c in enumerate(clip_plan):
        ta, tb = float(starts[i]), float(ends[i])
        n_fr = len(c["k"])
        x = (t_out - ta) / max(tb - ta, 1e-6) * (n_fr - 1)
        # Weight inside [ta, tb]; crossfade over LEG_JOIN_S only at non-contiguous boundaries
        if i == 0:
            w_lo = np.ones(len(t_out))
        elif contiguous[i]:
            w_lo = (t_out >= ta).astype(float)
        else:
            u = np.clip(0.5 - (ta - t_out) / (2 * LEG_JOIN_S), 0.0, 1.0)
            w_lo = u * u * (3 - 2 * u)
        if i == n_clips - 1:
            w_hi = np.ones(len(t_out))
        elif contiguous[i + 1]:
            w_hi = (t_out < tb).astype(float)
        else:
            u = np.clip(0.5 - (t_out - tb) / (2 * LEG_JOIN_S), 0.0, 1.0)
            w_hi = u * u * (3 - 2 * u)
        w = np.minimum(w_lo, w_hi)
        sel = w > 0
        if not sel.any():
            continue
        xs = x[sel]
        J[sel] += w[sel, None, None] * sample(c["k"], xs)
        q = Rot.from_euler(GLOBAL_ROT_ORDER, interp_global_rot(c["g"], xs)).as_quat()
        prev = Q[sel]
        has = np.linalg.norm(prev, axis=1) > 0
        ref_q = np.where(has[:, None], prev, q)
        q *= np.where((q * ref_q).sum(1) < 0, -1.0, 1.0)[:, None]
        Q[sel] += w[sel, None] * q
        B[sel] += w[sel, None] * sample(c["b"], xs)
        W[sel] += w[sel]
        if want_jumps[i] and c["has_flight"]:
            in_seg = (t_out >= ta) & (t_out < tb)
            if in_seg.any():
                xi = np.clip(np.round(x[in_seg]).astype(int), 0, n_fr - 1)
                air_out[in_seg] |= c["air"][xi]

    W = np.maximum(W, 1e-6)
    J = J / W[:, None, None]
    G = Rot.from_quat(Q / np.linalg.norm(Q, axis=1, keepdims=True)).as_euler(GLOBAL_ROT_ORDER)
    return J, G, B / W[:, None], air_out


def _anchor_feet(verts: np.ndarray, kp: np.ndarray, air: np.ndarray, decay: float = 0.92, max_xz: float = 0.25) -> np.ndarray:
    """Shift the body horizontally so the planted stance foot stays put instead of sliding under a fixed pelvis,
    with a gentle spring back to the lane centre so dancers stay aligned in formation."""
    from scipy.ndimage import uniform_filter1d

    from run_pose import G_MAP
    hip = (kp[:, 9] + kp[:, 10]) / 2
    slow = uniform_filter1d(hip, size=31, axis=0, mode="nearest")
    la = kp[:, G_MAP[15]] - slow
    ra = kp[:, G_MAP[16]] - slow
    low_is_l = la[:, 1] <= ra[:, 1]
    off = np.zeros((len(verts), 2), np.float32)
    for f in range(1, len(verts)):
        if air[f] or air[f - 1]:
            off[f] = off[f - 1] * decay
            continue
        # Only anchor when the same supporting foot stays down (or both feet are flat)
        both_down = abs(float(la[f, 1] - ra[f, 1])) < 0.04 and abs(float(la[f - 1, 1] - ra[f - 1, 1])) < 0.04
        if both_down:
            d = 0.5 * ((la[f] + ra[f]) - (la[f - 1] + ra[f - 1]))
        elif low_is_l[f] == low_is_l[f - 1]:
            p0, p1 = (la[f - 1], la[f]) if low_is_l[f] else (ra[f - 1], ra[f])
            d = p1 - p0
        else:
            off[f] = off[f - 1] * decay
            continue
        # Cap per-frame foot delta to ignore non-contiguous splice snaps
        dxz = np.clip(np.array([d[0], d[2]], np.float32), -0.06, 0.06)
        off[f] = np.clip((off[f - 1] - dxz) * decay, -max_xz, max_xz)
    out = verts.copy()
    out[..., 0] += off[:, None, 0]
    out[..., 2] += off[:, None, 1]
    return out


_MHR_LEG_PARAMS = tuple(range(44, 62))  # 9 right-leg (44..52) + 9 left-leg (53..61); 0 effect on upper body/arms


def plan_travel_clips(
    rng,
    clips: list[dict],
    base_plan: list[dict],
    count_start: int,
    n_counts: int,
    delta_xz: tuple[float, float],
) -> list[dict]:
    """Choose `n_counts` real grounded travelling 1-count lower-body clips for a member moving `delta_xz`
    over counts `[count_start .. count_start + n_counts - 1]`.

    Uses direction-matched real stepping clips (plus L<->R mirrored and time-reversed stand->stand copies),
    tracks cumulative natural stride toward `delta_xz`, prefers alternating `step out` <-> `close` rhythm and
    contiguous same-dancer steps, and minimises boundary pose jumps into `base_plan`.
    """
    from mhr_fit import ARM_PARAMS

    dx, dz = float(delta_xz[0]), float(delta_xz[1])
    dist = float(np.hypot(dx, dz))
    if dist < 0.05:
        return list(base_plan[count_start : count_start + n_counts])

    target_vec = np.array([dx, dz], float)
    dir_u = target_vec / dist

    arm_mask = np.zeros(133, bool)
    arm_mask[ARM_PARAMS] = True
    leg_idx = np.where(~arm_mask)[0]

    # Build directional pool including L<->R mirrors and time-reversed stand->stand copies
    pool_all: list[dict] = []
    for c in clips:
        if c.get("travel_dir") is not None:
            pool_all.append(c)
            pool_all.append(_mirror_lower_clip(c))
            if c["lg0"] == "stand" and c["lg1"] == "stand" and not c["has_flight"]:
                rc = _reverse_lower_clip(c)
                if rc.get("travel_dir") is not None:
                    pool_all.append(rc)
                    pool_all.append(_mirror_lower_clip(rc))
    if not pool_all:
        pool_all = [c for c in clips if c["lg1"] == "stand" and not c["has_flight"]]

    # Filter by true 2D vector alignment along dir_u (so front-right vs back-right diagonals stay distinct)
    def _cos_proj(c: dict) -> tuple[float, float]:
        kv = np.array(c.get("kin_xz", (0.0, 0.0)), float)
        km = float(np.linalg.norm(kv))
        if km < 1e-6:
            return -1.0, 0.0
        pr = float(np.dot(kv, dir_u))
        return pr / km, pr

    strong = [c for c in pool_all if _cos_proj(c)[0] >= 0.65 and _cos_proj(c)[1] >= 0.08]
    aligned = [c for c in pool_all if _cos_proj(c)[0] >= 0.35 and _cos_proj(c)[1] >= 0.05]
    cands = strong if len(strong) >= 4 else (aligned or pool_all)

    prev_c = base_plan[count_start - 1] if count_start > 0 else None
    next_c = base_plan[count_start + n_counts] if (count_start + n_counts) < len(base_plan) else None
    used: Counter = Counter()
    chosen: list[dict] = []
    cum_xz = np.zeros(2, float)

    for j in range(n_counts):
        want_step = "step out" if j % 2 == 0 else "close"
        step_tgt = (target_vec - cum_xz) / max(n_counts - j, 1)
        ranked = []
        for c in cands:
            kv = np.array(c.get("kin_xz", (0.0, 0.0)), float)
            vec_err = float(np.linalg.norm(kv - step_tgt))
            gap = 0.0
            if prev_c is not None:
                g_kp = float(np.linalg.norm(c["f_start"] - prev_c["f_end"]))
                g_b = float(np.linalg.norm(c["b"][0, leg_idx] - prev_c["b"][-1, leg_idx])) / np.sqrt(len(leg_idx))
                gap += 0.55 * (g_kp + 0.35 * g_b)
            if j == n_counts - 1 and next_c is not None:
                gap += 0.35 * float(np.linalg.norm(c["f_end"] - next_c["f_start"]))
            lift_bon = -0.18 if c.get("foot_lift", 0.0) >= 0.06 else 0.08
            step_bon = -0.14 if c.get("step") == want_step else (0.0 if c.get("step") in ("step out", "close", "step") else 0.12)
            cont_bon = -0.25 if prev_c is not None and _clips_contiguous(prev_c, c) else 0.0
            key = (c["wid"], c["m"], c["f0"], bool(c.get("mirrored", False)), bool(c.get("reversed", False)))
            rep = 0.14 * used[key]
            rev_pen = 0.02 if c.get("reversed", False) else 0.0
            sc = gap + vec_err * 2.4 + lift_bon + step_bon + cont_bon + rep + rev_pen - 0.06 * c["clarity"]
            ranked.append((sc, c))
        ranked.sort(key=lambda x: x[0])
        k_top = min(2, len(ranked))
        pick = ranked[int(rng.integers(k_top))][1] if (k_top > 1 and ranked[1][0] < ranked[0][0] + 0.05) else ranked[0][1]
        pkey = (pick["wid"], pick["m"], pick["f0"], bool(pick.get("mirrored", False)), bool(pick.get("reversed", False)))
        used[pkey] += 1
        cum_xz += np.array(pick.get("kin_xz", (0.0, 0.0)), float)
        chosen.append(pick)
        prev_c = pick
    return chosen


def travel_root_trajectory(
    kp_placed: np.ndarray,
    air: np.ndarray,
    beat_t_seg: np.ndarray,
    t_seg: np.ndarray,
    delta_xz: tuple[float, float],
    max_res_per_frame: float = 0.015,
) -> np.ndarray:
    """Compute per-frame `(T, 2)` root `(x, z)` displacement from `(0, 0)` using planted-foot odometry.

    Preferentially distributes residual displacement onto no-foot-continuously-grounded (flight / stance-switch)
    frames capped at `max_res_per_frame`; if any shortfall remains, carries it smoothly across the event interior
    so `root[-1]` always reaches `delta_xz` with zero post-event jump.
    """
    from run_pose import G_MAP

    T = len(kp_placed)
    target = np.array([float(delta_xz[0]), float(delta_xz[1])], np.float64)
    if T <= 1 or float(np.linalg.norm(target)) < 1e-4:
        return np.zeros((T, 2), np.float32)

    la = kp_placed[:, G_MAP[15]].astype(np.float64)  # (T, 3) MHR model frame (+y up)
    ra = kp_placed[:, G_MAP[16]].astype(np.float64)
    floor_y = np.minimum(la[:, 1], ra[:, 1])
    hL = la[:, 1] - floor_y
    hR = ra[:, 1] - floor_y
    gL = (~air) & (hL <= 0.025)
    gR = (~air) & (hR <= 0.025)

    d_nat = np.zeros((T, 2), np.float64)
    for f in range(1, T):
        cL = bool(gL[f] and gL[f - 1])
        cR = bool(gR[f] and gR[f - 1])
        if cL and cR:
            d = -0.5 * ((la[f, [0, 2]] - la[f - 1, [0, 2]]) + (ra[f, [0, 2]] - ra[f - 1, [0, 2]]))
            d_nat[f] = np.clip(d, -0.055, 0.055)
        elif cL:
            d_nat[f] = np.clip(-(la[f, [0, 2]] - la[f - 1, [0, 2]]), -0.055, 0.055)
        elif cR:
            d_nat[f] = np.clip(-(ra[f, [0, 2]] - ra[f - 1, [0, 2]]), -0.055, 0.055)
        else:
            d_nat[f] = d_nat[f - 1] * 0.85

    res = target - d_nat.sum(axis=0)
    # 1. Preferentially absorb residual on frames with NO foot continuously grounded (flight / stance-switch)
    w = np.zeros(T, np.float64)
    for f in range(1, T):
        if not ((gL[f] and gL[f - 1]) or (gR[f] and gR[f - 1])):
            w[f] = 1.0
    r_step = np.zeros((T, 2), np.float64)
    if float(w.sum()) > 0.0:
        raw = np.outer(w / float(w.sum()), res)
        norms = np.linalg.norm(raw, axis=1, keepdims=True)
        scale = np.minimum(1.0, max_res_per_frame / np.maximum(norms, 1e-9))
        r_step = raw * scale

    # 2. If any shortfall remains (continuous stance overlap or per-frame cap), carry it smoothly across
    #    the event interior so root[-1] reaches target exactly with zero post-event teleport.
    rem = target - (d_nat + r_step).sum(axis=0)
    if float(np.linalg.norm(rem)) > 1e-6 and T > 1:
        n_steps = T - 1
        ramp_n = max(1, min(5, n_steps // 4))
        prof = np.ones(n_steps, np.float64)
        if ramp_n > 1:
            r_up = np.linspace(1.0 / (ramp_n + 1), 1.0, ramp_n, dtype=np.float64)
            r_up = r_up * r_up * (3.0 - 2.0 * r_up)
            prof[:ramp_n] = r_up
            prof[-ramp_n:] = np.minimum(prof[-ramp_n:], r_up[::-1])
        both_g = np.array([bool(gL[f] and gL[f - 1] and gR[f] and gR[f - 1]) for f in range(1, T)], dtype=bool)
        w_carry = prof * np.where(both_g, 0.75, 1.25)
        w_sum = float(w_carry.sum())
        if w_sum > 1e-12:
            r_step[1:] += np.outer(w_carry / w_sum, rem)

    root = np.cumsum(d_nat + r_step, axis=0)
    root[0] = 0.0
    root[-1] = target
    return root.astype(np.float32)


def measure_planted_foot_slip(kp_world: np.ndarray, air: np.ndarray, fps: float = OUT_FPS, ground_h: float = 0.03) -> dict:
    """Measure horizontal speed (m/s) of EACH grounded foot independently across grounded frames (no min())."""
    from run_pose import G_MAP

    la = kp_world[:, G_MAP[15]].astype(np.float64)
    ra = kp_world[:, G_MAP[16]].astype(np.float64)
    floor_y = np.minimum(la[:, 1], ra[:, 1])
    gL = (~air) & ((la[:, 1] - floor_y) <= ground_h)
    gR = (~air) & ((ra[:, 1] - floor_y) <= ground_h)
    spd_L, spd_R = [], []
    for f in range(1, len(kp_world)):
        if gL[f] and gL[f - 1]:
            spd_L.append(float(np.linalg.norm(la[f, [0, 2]] - la[f - 1, [0, 2]])) * fps)
        if gR[f] and gR[f - 1]:
            spd_R.append(float(np.linalg.norm(ra[f, [0, 2]] - ra[f - 1, [0, 2]])) * fps)

    def _stat(arr: list[float]) -> dict:
        if not arr:
            return {"n_frames": 0, "median_mps": 0.0, "p90_mps": 0.0, "max_mps": 0.0}
        a = np.asarray(arr, float)
        return {
            "n_frames": len(a),
            "median_mps": round(float(np.median(a)), 3),
            "p90_mps": round(float(np.percentile(a, 90)), 3),
            "max_mps": round(float(np.max(a)), 3),
        }

    both = _stat(spd_L + spd_R)
    return {**both, "L": _stat(spd_L), "R": _stat(spd_R)}


def _foot_and_pelvis_verts(body) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """Identify left-foot sole, right-foot sole, and pelvis vertex indices on the rest MHR mesh."""
    from run_pose import G_MAP

    v0, kp0 = body.posed(np.zeros((1, 3), np.float32), np.zeros((1, 133), np.float32), straight_wrists=False)
    v, kp = v0[0], kp0[0]
    la, ra = kp[G_MAP[15]], kp[G_MAP[16]]
    hip = 0.5 * (kp[9] + kp[10])
    ymin = float(v[:, 1].min())
    low = np.where(v[:, 1] <= ymin + 0.04)[0]
    dL = np.linalg.norm(v[low][:, [0, 2]] - la[[0, 2]], axis=1)
    dR = np.linalg.norm(v[low][:, [0, 2]] - ra[[0, 2]], axis=1)
    p_idx = np.argsort(np.linalg.norm(v - hip[None], axis=1))[:40]
    return low[dL < dR], low[dR <= dL], p_idx


def measure_vertex_foot_slip(
    v_world: np.ndarray,
    l_idx: np.ndarray,
    r_idx: np.ndarray,
    air: np.ndarray,
    fps: float = OUT_FPS,
    ground_h: float = 0.03,
) -> dict:
    """Measure horizontal speed (m/s) of EACH grounded foot directly on final rendered vertices (no min())."""
    l_v = v_world[:, l_idx, :]
    r_v = v_world[:, r_idx, :]
    l_y = l_v[..., 1].min(axis=1)
    r_y = r_v[..., 1].min(axis=1)
    l_xz = l_v[..., [0, 2]].mean(axis=1)
    r_xz = r_v[..., [0, 2]].mean(axis=1)

    gL = (~air) & (l_y <= ground_h)
    gR = (~air) & (r_y <= ground_h)
    spd_L, spd_R = [], []
    for f in range(1, len(v_world)):
        if gL[f] and gL[f - 1]:
            spd_L.append(float(np.linalg.norm(l_xz[f] - l_xz[f - 1])) * fps)
        if gR[f] and gR[f - 1]:
            spd_R.append(float(np.linalg.norm(r_xz[f] - r_xz[f - 1])) * fps)

    def _stat(arr: list[float]) -> dict:
        if not arr:
            return {"n_frames": 0, "median_mps": 0.0, "p90_mps": 0.0, "max_mps": 0.0}
        a = np.asarray(arr, float)
        return {
            "n_frames": len(a),
            "median_mps": round(float(np.median(a)), 3),
            "p90_mps": round(float(np.percentile(a, 90)), 3),
            "max_mps": round(float(np.max(a)), 3),
        }

    both = _stat(spd_L + spd_R)
    return {**both, "L": _stat(spd_L), "R": _stat(spd_R)}


def _build_travel_step_plan(
    t_seg: np.ndarray,
    beat_seg: np.ndarray,
    l_start: np.ndarray,
    r_start: np.ndarray,
    l_start_y: float,
    r_start_y: float,
    l_end: np.ndarray,
    r_end: np.ndarray,
    l_end_y: float,
    r_end_y: float,
    delta_xz: tuple[float, float],
    step_lift: float = 0.085,
) -> tuple[np.ndarray, np.ndarray, np.ndarray, np.ndarray, np.ndarray, np.ndarray, np.ndarray]:
    """Build count-synchronized alternating stepping foothold plan from static entry feet to static exit feet + delta."""
    T = len(t_seg)
    n_cnt = len(beat_seg) - 1
    dx, dz = float(delta_xz[0]), float(delta_xz[1])
    delta = np.array([dx, dz], np.float64)

    # Dancer faces viewer (+z): dancer's L foot sits at +x (viewer right), R foot at -x (viewer left).
    # Lead with the foot on the travel side (+x -> L leads, -x -> R leads) so the legs never cross.
    lead = "L" if dx > 0.04 else "R"
    trail = "R" if lead == "L" else "L"
    order = [lead if (k % 2 == 0) else trail for k in range(n_cnt)]
    n_L = sum(x == "L" for x in order)
    n_R = sum(x == "R" for x in order)

    L_pos = [l_start.astype(np.float64).copy()]
    R_pos = [r_start.astype(np.float64).copy()]
    L_goal = l_end.astype(np.float64) + delta
    R_goal = r_end.astype(np.float64) + delta
    sL, sR = 0, 0
    for k in range(n_cnt):
        if order[k] == "L":
            sL += 1
            L_pos.append(l_start + (L_goal - l_start) * (sL / max(n_L, 1)))
            R_pos.append(R_pos[-1].copy())
        else:
            sR += 1
            R_pos.append(r_start + (R_goal - r_start) * (sR / max(n_R, 1)))
            L_pos.append(L_pos[-1].copy())

    tgt_L_xz = np.zeros((T, 2), np.float64)
    tgt_R_xz = np.zeros((T, 2), np.float64)
    tgt_L_y = np.zeros(T, np.float64)
    tgt_R_y = np.zeros(T, np.float64)
    cL = np.ones(T, bool)
    cR = np.ones(T, bool)

    swing_a, swing_b = 0.16, 0.86
    for f, t in enumerate(t_seg):
        k = int(np.searchsorted(beat_seg, t, side="right")) - 1
        k = max(0, min(k, n_cnt - 1))
        t0, t1 = float(beat_seg[k]), float(beat_seg[k + 1])
        s = float(np.clip((t - t0) / max(t1 - t0, 1e-6), 0.0, 1.0))
        if s <= swing_a:
            u = 0.0
            in_swing = False
        elif s >= swing_b:
            u = 1.0
            in_swing = False
        else:
            u_lin = (s - swing_a) / (swing_b - swing_a)
            u = u_lin * u_lin * (3.0 - 2.0 * u_lin)
            in_swing = True

        if order[k] == "L":
            tgt_L_xz[f] = L_pos[k] * (1.0 - u) + L_pos[k + 1] * u
            tgt_R_xz[f] = R_pos[k]
            if in_swing:
                cL[f] = False
                tgt_L_y[f] = step_lift * np.sin(np.pi * ((s - swing_a) / (swing_b - swing_a)))
        else:
            tgt_R_xz[f] = R_pos[k] * (1.0 - u) + R_pos[k + 1] * u
            tgt_L_xz[f] = L_pos[k]
            if in_swing:
                cR[f] = False
                tgt_R_y[f] = step_lift * np.sin(np.pi * ((s - swing_a) / (swing_b - swing_a)))

        # Smoothly settle an initially elevated foot (e.g. landing from a prior heel kick) over first swing_a
        if k == 0 and s < swing_a:
            w0 = 1.0 - s / swing_a
            if l_start_y > 0.02:
                tgt_L_y[f] = max(tgt_L_y[f], l_start_y * w0)
                cL[f] = False
            if r_start_y > 0.02:
                tgt_R_y[f] = max(tgt_R_y[f], r_start_y * w0)
                cR[f] = False
        if k == n_cnt - 1 and s > swing_b:
            w1 = (s - swing_b) / (1.0 - swing_b)
            if l_end_y > 0.02:
                tgt_L_y[f] = max(tgt_L_y[f], l_end_y * w1)
                cL[f] = False
            if r_end_y > 0.02:
                tgt_R_y[f] = max(tgt_R_y[f], r_end_y * w1)
                cR[f] = False

    tgt_L_xz[0], tgt_R_xz[0] = l_start, r_start
    tgt_L_y[0], tgt_R_y[0] = max(0.0, l_start_y), max(0.0, r_start_y)
    cL[0], cR[0] = (l_start_y <= 0.02), (r_start_y <= 0.02)
    tgt_L_xz[-1], tgt_R_xz[-1] = L_goal, R_goal
    tgt_L_y[-1], tgt_R_y[-1] = max(0.0, l_end_y), max(0.0, r_end_y)
    cL[-1], cR[-1] = (l_end_y <= 0.02), (r_end_y <= 0.02)

    mid0 = 0.5 * (l_start + r_start)
    mid1 = 0.5 * (L_goal + R_goal)
    mid = 0.5 * (tgt_L_xz + tgt_R_xz)
    u_all = np.linspace(0.0, 1.0, T)
    root_xz = (mid - mid0) - np.outer(u_all, (mid1 - mid0) - delta)
    root_xz[0] = 0.0
    root_xz[-1] = delta
    return tgt_L_xz, tgt_R_xz, tgt_L_y, tgt_R_y, cL, cR, root_xz


def _solve_travel_legs(
    body,
    g_tr: np.ndarray,
    b_tr: np.ndarray,
    g_st: np.ndarray,
    b_st: np.ndarray,
    v_st: np.ndarray,
    shift_st: np.ndarray,
    l_idx: np.ndarray,
    r_idx: np.ndarray,
    t_seg: np.ndarray,
    beat_seg: np.ndarray,
    delta_xz: tuple[float, float],
    step_lift: float = 0.085,
    iters: int = 140,
) -> tuple[np.ndarray, np.ndarray]:
    """Optimise MHR leg params (44..61) + local translation on a travel role so every planted foot stays
    pinned to its stationary world foothold (< 0.15 m/s) while swinging feet lift cleanly, torso/arms keep
    the real travel clips + fitted arms, and entry/exit endpoints match `verts_static` with zero blend slip."""
    import torch
    from scipy.spatial.transform import Rotation as Rot

    from avatar import GLOBAL_ROT_ORDER
    from run_pose import G_MAP

    L_seg = len(t_seg)
    # Smoothly blend torso/root rotation from static entry/exit into real travel clip torso over n_edge frames
    n_edge = max(2, min(5, L_seg // 6))
    w_in = np.ones(L_seg, np.float32)
    ramp = np.linspace(0.0, 1.0, n_edge, dtype=np.float32)
    ramp = ramp * ramp * (3.0 - 2.0 * ramp)
    w_in[:n_edge] = ramp
    w_in[-n_edge:] = np.minimum(w_in[-n_edge:], ramp[::-1])
    w_in[0] = 0.0
    w_in[-1] = 0.0

    q_st = Rot.from_euler(GLOBAL_ROT_ORDER, g_st).as_quat()
    q_tr = Rot.from_euler(GLOBAL_ROT_ORDER, g_tr).as_quat()
    q_tr = q_tr * np.where((q_tr * q_st).sum(axis=1) < 0, -1.0, 1.0)[:, None]
    q_mix = (1.0 - w_in[:, None]) * q_st + w_in[:, None] * q_tr
    q_mix /= np.maximum(np.linalg.norm(q_mix, axis=1, keepdims=True), 1e-8)
    g_use = Rot.from_quat(q_mix).as_euler(GLOBAL_ROT_ORDER).astype(np.float32)
    g_use[0] = g_st[0]
    g_use[-1] = g_st[-1]

    b_use = ((1.0 - w_in[:, None]) * b_st + w_in[:, None] * b_tr).astype(np.float32)
    b_use[0] = b_st[0]
    b_use[-1] = b_st[-1]

    l_start = v_st[0, l_idx][:, [0, 2]].mean(axis=0)
    r_start = v_st[0, r_idx][:, [0, 2]].mean(axis=0)
    l_start_y = float(v_st[0, l_idx, 1].min())
    r_start_y = float(v_st[0, r_idx, 1].min())
    l_end = v_st[-1, l_idx][:, [0, 2]].mean(axis=0)
    r_end = v_st[-1, r_idx][:, [0, 2]].mean(axis=0)
    l_end_y = float(v_st[-1, l_idx, 1].min())
    r_end_y = float(v_st[-1, r_idx, 1].min())

    tgt_L_xz, tgt_R_xz, tgt_L_y, tgt_R_y, cL, cR, root_xz = _build_travel_step_plan(
        t_seg, beat_seg, l_start, r_start, l_start_y, r_start_y, l_end, r_end, l_end_y, r_end_y,
        delta_xz, step_lift=step_lift,
    )

    dev = body.device
    g_t = torch.tensor(g_use, dtype=torch.float32, device=dev)
    b_init = torch.tensor(b_use, dtype=torch.float32, device=dev)
    leg_idx_t = torch.tensor(_MHR_LEG_PARAMS, dtype=torch.long, device=dev)
    b_leg = b_init[:, leg_idx_t].clone().requires_grad_(True)
    tr_init = torch.tensor(shift_st.astype(np.float32), dtype=torch.float32, device=dev)
    d_tr = torch.zeros((L_seg, 3), dtype=torch.float32, device=dev, requires_grad=True)

    tL_xz = torch.tensor(tgt_L_xz, dtype=torch.float32, device=dev)
    tR_xz = torch.tensor(tgt_R_xz, dtype=torch.float32, device=dev)
    tL_y = torch.tensor(tgt_L_y, dtype=torch.float32, device=dev)
    tR_y = torch.tensor(tgt_R_y, dtype=torch.float32, device=dev)
    mL = torch.tensor(cL.astype(np.float32), device=dev)
    mR = torch.tensor(cR.astype(np.float32), device=dev)
    r_xz = torch.tensor(root_xz, dtype=torch.float32, device=dev)
    l_idx_t = torch.tensor(l_idx, dtype=torch.long, device=dev)
    r_idx_t = torch.tensor(r_idx, dtype=torch.long, device=dev)
    end_mask = torch.ones((L_seg, 1), dtype=torch.float32, device=dev)
    end_mask[0] = 0.0
    end_mask[-1] = 0.0

    z = lambda k: torch.zeros(L_seg, k, device=dev)
    sh, sc, ex, gt0 = z(45), z(body.head.scale_comps.shape[0]), z(72), z(3)
    hiL, kiL, aiL = G_MAP[11], G_MAP[13], G_MAP[15]
    hiR, kiR, aiR = G_MAP[12], G_MAP[14], G_MAP[16]

    opt = torch.optim.Adam([b_leg, d_tr], lr=0.03)
    for _ in range(iters):
        bb = b_init.clone()
        bb[:, leg_idx_t] = b_init[:, leg_idx_t] + (b_leg - b_init[:, leg_idx_t]) * end_mask
        v_raw_t, kp_t = body.head.mhr_forward(
            global_trans=gt0, global_rot=g_t, body_pose_params=bb, hand_pose_params=None,
            scale_params=sc, shape_params=sh, expr_params=ex, return_keypoints=True,
        )
        tr = tr_init + d_tr * end_mask
        v_loc = v_raw_t + tr[:, None, :]
        lv, rv = v_loc[:, l_idx_t, :], v_loc[:, r_idx_t, :]
        l_xz_w = lv[..., [0, 2]].mean(dim=1) + r_xz
        r_xz_w = rv[..., [0, 2]].mean(dim=1) + r_xz
        l_y_w = lv[..., 1].min(dim=1).values
        r_y_w = rv[..., 1].min(dim=1).values

        wL_xz = 320.0 * mL + 45.0 * (1.0 - mL)
        wR_xz = 320.0 * mR + 45.0 * (1.0 - mR)
        wL_y = 260.0 * mL + 90.0 * (1.0 - mL)
        wR_y = 260.0 * mR + 90.0 * (1.0 - mR)
        loss_pin = (
            (wL_xz * ((l_xz_w - tL_xz) ** 2).sum(dim=-1)).mean()
            + (wR_xz * ((r_xz_w - tR_xz) ** 2).sum(dim=-1)).mean()
            + (wL_y * ((l_y_w - tL_y) ** 2)).mean()
            + (wR_y * ((r_y_w - tR_y) ** 2)).mean()
        )
        loss_floor = 220.0 * (torch.relu(-l_y_w) ** 2 + torch.relu(-r_y_w) ** 2).mean()
        # Anatomical knee-forward guard: knees stay in front of hip-ankle midpoint in front-facing +z
        midL_z = 0.5 * (kp_t[:, hiL, 2] + kp_t[:, aiL, 2])
        midR_z = 0.5 * (kp_t[:, hiR, 2] + kp_t[:, aiR, 2])
        loss_knee = 150.0 * (torch.relu(midL_z - 0.01 - kp_t[:, kiL, 2]) ** 2 + torch.relu(midR_z - 0.01 - kp_t[:, kiR, 2]) ** 2).mean()
        loss_tr = 4.0 * (d_tr[:, [0, 2]] ** 2).mean() + 1.0 * (d_tr[:, 1] ** 2).mean()
        loss_prior = 0.08 * ((b_leg - b_init[:, leg_idx_t]) ** 2).mean()
        loss_sm = (
            0.4 * ((bb[2:, leg_idx_t] - 2 * bb[1:-1, leg_idx_t] + bb[:-2, leg_idx_t]) ** 2).mean()
            + 2.0 * ((tr[2:] - 2 * tr[1:-1] + tr[:-2]) ** 2).mean()
        )
        loss = loss_pin + loss_floor + loss_knee + loss_tr + loss_prior + loss_sm
        opt.zero_grad()
        loss.backward()
        opt.step()

    b_opt = b_use.copy()
    b_opt[1:-1, list(_MHR_LEG_PARAMS)] = b_leg.detach().cpu().numpy()[1:-1]
    tr_opt = (tr_init + d_tr * end_mask).detach().cpu().numpy().astype(np.float32)
    # Render with straight wrists (matching verts_static), so endpoints match verts_static exactly
    v_opt_raw, _ = body.posed(g_use, b_opt)
    v_opt = (v_opt_raw + tr_opt[:, None, :]).astype(np.float32)
    v_opt[0] = v_st[0]
    v_opt[-1] = v_st[-1]
    return v_opt, root_xz.astype(np.float32)


def realise_squad_formation(
    rng,
    body,
    leg_clips: list[dict],
    base_plan: list[dict],
    flat: list[dict],
    beat_t: np.ndarray,
    t_out: np.ndarray,
    arms: dict,
    ref: dict,
    verts_static: np.ndarray,
    formation: dict,
    free: list[int] | None,
    g_static: np.ndarray | None = None,
    b_static: np.ndarray | None = None,
    shift_static: np.ndarray | None = None,
) -> tuple[np.ndarray, dict[int, list[tuple[int, int, np.ndarray]]], list[dict], dict]:
    """Realise per-member meshes and world `(x, z)` positions over `t_out` for a formation track.

    - Mirrors a travel role via `mirror_verts` ONLY when ALL frames in `[fi0:fi1)` have symmetric arms
      (including the held previous pose on the first beat) AND entry/exit static poses match their mirror
      within 5 mm, while keeping pinned endpoint frames unmirrored; otherwise mirrors only the lower-body
      clips and solves with unmirrored arms.
    - Solves foot-pinned MHR travel legs anchored directly to `verts_static[fi0]` and `verts_static[fi1 - 1]`
      (zero entry/exit vertex crossfade slip), measures per-foot slip directly on final rendered vertices
      (including entry/exit boundaries), and verifies pelvis-to-pelvis collision clearance >= 0.45 m on
      every frame of every travel event.
    """
    from avatar import floor_contact, mirror_verts
    from mhr_fit import ARM_PARAMS, CAM_TO_MODEL, fit_sequence, place

    F = len(t_out)
    M = int(formation["n_members"])
    events = formation.get("events", [])
    start_coords = np.asarray(formation["start_coords"], np.float32)  # (M, 2)
    member_pos = np.broadcast_to(start_coords[None, :, :], (F, M, 2)).copy()
    overrides: dict[int, list[tuple[int, int, np.ndarray]]] = {m: [] for m in range(M)}
    travel_sources: list[dict] = []
    all_spd_L: list[float] = []
    all_spd_R: list[float] = []
    all_slips: list[dict] = []

    if not events:
        return member_pos, overrides, travel_sources, {
            "n_member_travels": 0, "median_mps": 0.0, "p90_mps": 0.0, "max_mps": 0.0,
            "L_median_mps": 0.0, "L_p90_mps": 0.0, "R_median_mps": 0.0, "R_p90_mps": 0.0,
            "min_pair_dist_m": None, "collision_violations": 0,
        }

    l_idx, r_idx, p_idx = _foot_and_pelvis_verts(body)
    dt0 = float(beat_t[1] - beat_t[0])
    count_starts = np.concatenate([[beat_t[0] - dt0], beat_t[:-1]])
    floor_up = np.array([0.0, -1.0, 0.0])
    min_pair_dist_all = float("inf")
    collision_violations = 0

    for ev in events:
        c0 = int(ev["count_start"])
        n_cnt = int(ev["n_counts"])
        c1 = c0 + n_cnt
        t_ev0 = float(count_starts[c0])
        t_ev1 = float(beat_t[c1 - 1])
        fi0 = int(np.searchsorted(t_out, t_ev0, side="left"))
        fi1 = int(np.searchsorted(t_out, t_ev1, side="right"))
        fi0 = max(0, min(fi0, F - 1))
        fi1 = max(fi0 + 2, min(fi1, F))

        from_xy = np.asarray(ev["from_coords"], np.float32)
        to_xy = np.asarray(ev["to_coords"], np.float32)
        deltas = to_xy - from_xy  # (M, 2)
        t_seg = t_out[fi0:fi1]
        beat_seg = np.concatenate([[t_ev0], beat_t[c0:c1]])

        # Mirroring via mirror_verts is valid ONLY when every frame in [fi0:fi1) has symmetric arms
        # (including the held previous pose on the first beat) AND symmetric entry/exit static poses.
        sym_arms = bool(
            np.allclose(arms["L"][0][fi0:fi1], arms["R"][0][fi0:fi1], atol=1e-3)
            and np.allclose(arms["L"][1][fi0:fi1], arms["R"][1][fi0:fi1], atol=1e-3)
        )
        sym_ends = bool(
            np.allclose(verts_static[fi0], mirror_verts(verts_static[fi0], body.mirror_perm), atol=0.005)
            and np.allclose(verts_static[fi1 - 1], mirror_verts(verts_static[fi1 - 1], body.mirror_perm), atol=0.005)
        )
        can_mirror_verts = sym_arms and sym_ends

        # Cache canonical clip plans by (|dx|, dz) so mirrored pairs share exact mirrored lower-body clips
        clip_cache: dict[tuple[float, float], list[dict]] = {}
        role_cache: dict[tuple[float, float, int], tuple[np.ndarray, np.ndarray, np.ndarray, list[dict]]] = {}
        ev_v_world: list[np.ndarray] = []

        for m in range(M):
            dx, dz = float(deltas[m, 0]), float(deltas[m, 1])
            dist = float(np.hypot(dx, dz))
            if dist < 0.05:
                member_pos[fi0:fi1, m] = from_xy[m] + np.outer(np.linspace(0.0, 1.0, fi1 - fi0), deltas[m])
                member_pos[fi1:, m] = to_xy[m]
                vm_w = verts_static[fi0:fi1] + np.stack(
                    [member_pos[fi0:fi1, m, 0], np.zeros(fi1 - fi0, np.float32), member_pos[fi0:fi1, m, 1]], axis=-1
                )[:, None, :]
                ev_v_world.append(vm_w)
                continue

            sign_x = 1 if dx >= 0 else -1
            abs_key = (round(abs(dx), 3), round(dz, 3))
            if abs_key not in clip_cache:
                clip_cache[abs_key] = plan_travel_clips(rng, leg_clips, base_plan, c0, n_cnt, (abs(dx), dz))

            canon_key = (abs_key[0], abs_key[1], 1 if can_mirror_verts else sign_x)
            need_mirror_verts = can_mirror_verts and (dx < -1e-3)

            if canon_key not in role_cache:
                role_delta = (abs(dx) if can_mirror_verts else dx, dz)
                tr_clips = (
                    [_mirror_lower_clip(c) for c in clip_cache[abs_key]]
                    if (not can_mirror_verts and dx < -1e-3)
                    else list(clip_cache[abs_key])
                )
                p0 = max(0, c0 - 1)
                p1 = min(len(base_plan), c1 + 1)
                sub_plan = list(base_plan[p0:c0]) + tr_clips + list(base_plan[c1:p1])
                sub_beats = beat_t[p0:p1]
                sub_wj = [False] * len(sub_plan)
                J_s, G0_s, B0_s, air_s = lower_body_from_clips(sub_plan, sub_wj, sub_beats, t_seg)
                arms_s = {s: (arms[s][0][fi0:fi1], arms[s][1][fi0:fi1], arms[s][2][fi0:fi1]) for s in "LR"}
                K_s = compose(J_s, arms_s, ref, up=floor_up)
                B0_s = B0_s.copy()
                B0_s[:, ARM_PARAMS] = 0.0
                g_s, b_s = fit_sequence(body, K_s[:, :17] * CAM_TO_MODEL, G0_s.astype(np.float32), B0_s.astype(np.float32), free=free)

                if g_static is not None and b_static is not None and shift_static is not None:
                    lifts = [float(c.get("foot_lift", 0.08)) for c in tr_clips]
                    step_lift = float(np.clip(np.median(lifts) if lifts else 0.085, 0.065, 0.105))
                    v_role, root_xz = _solve_travel_legs(
                        body, g_s, b_s, g_static[fi0:fi1], b_static[fi0:fi1],
                        verts_static[fi0:fi1], shift_static[fi0:fi1],
                        l_idx, r_idx, t_seg, beat_seg, role_delta, step_lift=step_lift,
                    )
                else:
                    v_raw, kp_raw = body.posed(g_s, b_s)
                    v_role = floor_contact(place(v_raw, kp_raw, np.array([0.0, 1.0, 0.0])), air_s, t_seg)
                    shift = v_role[:, 0, :] - v_raw[:, 0, :]
                    kp_pl = kp_raw + shift[:, None, :]
                    root_xz = travel_root_trajectory(kp_pl, air_s, beat_seg, t_seg, role_delta)
                role_cache[canon_key] = (v_role, root_xz, air_s, tr_clips)

            v_role, root_role, air_role, tr_clips = role_cache[canon_key]
            if need_mirror_verts:
                v_use = mirror_verts(v_role, body.mirror_perm)
                if g_static is not None and b_static is not None and shift_static is not None:
                    # Never mirror pinned endpoint frames: keep the member's exact static mesh at both seams
                    v_use[0] = verts_static[fi0]
                    v_use[-1] = verts_static[fi1 - 1]
                root_use = root_role.copy()
                root_use[:, 0] *= -1.0
            else:
                v_use = v_role.copy()
                root_use = root_role.copy()

            overrides[m].append((fi0, fi1, v_use))
            member_pos[fi0:fi1, m] = from_xy[m] + root_use
            member_pos[fi1:, m] = to_xy[m]
            if fi0 > 0:
                pre_jump = float(np.linalg.norm(member_pos[fi0, m] - member_pos[fi0 - 1, m]))
                assert pre_jump <= 1e-3, f"pre-event root jump {pre_jump:.4f} m for member {m + 1} at frame {fi0}"
            if fi1 < F:
                post_jump = float(np.linalg.norm(member_pos[fi1, m] - member_pos[fi1 - 1, m]))
                assert post_jump <= 1e-3, f"post-event root jump {post_jump:.4f} m for member {m + 1} at frame {fi1}"

            # Build FINAL rendered world vertices including 1-frame pre/post static boundary for exact slip audit
            vm_w = v_use + np.stack(
                [member_pos[fi0:fi1, m, 0], np.zeros(fi1 - fi0, np.float32), member_pos[fi0:fi1, m, 1]], axis=-1
            )[:, None, :]
            ev_v_world.append(vm_w)
            chunks = []
            air_chunks = []
            if fi0 > 0:
                chunks.append(
                    verts_static[fi0 - 1 : fi0] + np.array([from_xy[m, 0], 0.0, from_xy[m, 1]], np.float32)[None, None, :]
                )
                air_chunks.append(np.zeros(1, bool))
            chunks.append(vm_w)
            air_chunks.append(air_role)
            if fi1 < F:
                chunks.append(
                    verts_static[fi1 : fi1 + 1] + np.array([to_xy[m, 0], 0.0, to_xy[m, 1]], np.float32)[None, None, :]
                )
                air_chunks.append(np.zeros(1, bool))
            v_audit = np.concatenate(chunks, axis=0)
            air_audit = np.concatenate(air_chunks, axis=0)
            slip = measure_vertex_foot_slip(v_audit, l_idx, r_idx, air_audit, fps=OUT_FPS)
            all_slips.append(slip)
            # Collect pooled per-foot grounded speeds for accurate aggregate p90
            l_v, r_v = v_audit[:, l_idx, :], v_audit[:, r_idx, :]
            gL_a = (~air_audit) & (l_v[..., 1].min(axis=1) <= 0.03)
            gR_a = (~air_audit) & (r_v[..., 1].min(axis=1) <= 0.03)
            l_xz_a, r_xz_a = l_v[..., [0, 2]].mean(axis=1), r_v[..., [0, 2]].mean(axis=1)
            for f in range(1, len(v_audit)):
                if gL_a[f] and gL_a[f - 1]:
                    all_spd_L.append(float(np.linalg.norm(l_xz_a[f] - l_xz_a[f - 1])) * OUT_FPS)
                if gR_a[f] and gR_a[f - 1]:
                    all_spd_R.append(float(np.linalg.norm(r_xz_a[f] - r_xz_a[f - 1])) * OUT_FPS)

            travel_sources.append({
                "bar": ev["bar"],
                "count_in_bar": ev["count_in_bar"],
                "member": m + 1,
                "delta_xz": [round(dx, 3), round(dz, 3)],
                "mirrored_from_role": need_mirror_verts,
                "slip": slip,
                "clips": [
                    {"wid": c["wid"], "member": c["m"] + 1, "f0": c["f0"], "f1": c["f1"],
                     "step": c.get("step"), "travel_dir": c.get("travel_dir"),
                     "mirrored": bool(c.get("mirrored")), "reversed": bool(c.get("reversed", False))}
                    for c in tr_clips
                ],
            })

        # Per-frame pelvis-to-pelvis collision check across all pairs on the final rendered event meshes
        if len(ev_v_world) >= 2:
            pelv = np.stack([vw[:, p_idx, :][:, :, [0, 2]].mean(axis=1) for vw in ev_v_world], axis=1)  # (L, M, 2)
            ev_min_d = float("inf")
            for i in range(M):
                for j in range(i + 1, M):
                    d_ij = float(np.linalg.norm(pelv[:, i] - pelv[:, j], axis=1).min())
                    ev_min_d = min(ev_min_d, d_ij)
            ev["rendered_min_pair_dist_m"] = round(ev_min_d, 3)
            min_pair_dist_all = min(min_pair_dist_all, ev_min_d)
            if ev_min_d < 0.45:
                collision_violations += 1

    all_spd = all_spd_L + all_spd_R
    slip_summary = {
        "n_member_travels": len(all_slips),
        "median_mps": round(float(np.median(all_spd)), 3) if all_spd else 0.0,
        "p90_mps": round(float(np.percentile(all_spd, 90)), 3) if all_spd else 0.0,
        "max_mps": round(float(np.max(all_spd)), 3) if all_spd else 0.0,
        "L_median_mps": round(float(np.median(all_spd_L)), 3) if all_spd_L else 0.0,
        "L_p90_mps": round(float(np.percentile(all_spd_L, 90)), 3) if all_spd_L else 0.0,
        "R_median_mps": round(float(np.median(all_spd_R)), 3) if all_spd_R else 0.0,
        "R_p90_mps": round(float(np.percentile(all_spd_R, 90)), 3) if all_spd_R else 0.0,
        "min_pair_dist_m": round(min_pair_dist_all, 3) if np.isfinite(min_pair_dist_all) else None,
        "collision_violations": collision_violations,
    }
    return member_pos, overrides, travel_sources, slip_summary


def floor_frame(k3: np.ndarray, up: np.ndarray) -> np.ndarray:
    """(..., 25, 3) -> rotation (..., 3, 3) whose rows are the dancer's horizontal left, world `up`,
    and horizontal forward axes. Straight cheer arms live in this floor-leveled facing frame so T stays
    flat (0 deg) and diagonals stay at +-45 deg even when the borrowed lower body leans the torso."""
    y = np.broadcast_to(unit(np.asarray(up, float)), k3.shape[:-2] + (3,)).copy()
    side = (k3[..., L_SHO, :] - k3[..., R_SHO, :]) + (k3[..., L_HIP, :] - k3[..., R_HIP, :])
    side = side - (side * y).sum(-1, keepdims=True) * y
    x = unit(side)
    z = np.cross(x, y)
    return np.stack([x, y, z], axis=-2)


def compose(J: np.ndarray, arms: dict, ref: dict, up: np.ndarray | None = None) -> np.ndarray:
    """Replace the arms of the leg/torso joints with the written arm motion (reference bone lengths).

    Straight arms (w_floor == 1) are placed in the floor-leveled facing frame `floor_frame(k, up)` so
    torso roll/pitch from the borrowed lower body does not tilt T or diagonals off the floor plane;
    folded arms (w_floor == 0) stay in `body_frame(k)` so hands remain anchored to the torso/head.
    """
    from notation import ARM
    k = J.copy()
    if up is None:
        up = unit(np.nanmedian((k[:, L_SHO] + k[:, R_SHO] - k[:, L_HIP] - k[:, R_HIP]) / 2, axis=0))
    Rt_body = np.transpose(body_frame(k), (0, 2, 1))
    Rt_floor = np.transpose(floor_frame(k, up), (0, 2, 1))
    raw = ref["clean"]
    for side, track in arms.items():
        if len(track) == 3:
            U, F, Wf = track
        else:
            U, F = track
            Wf = np.zeros(len(k))
        s, e, w = ARM[side]
        lu = float(np.nanmedian(np.linalg.norm(raw[:, e] - raw[:, s], axis=-1)))
        lf = float(np.nanmedian(np.linalg.norm(raw[:, w] - raw[:, e], axis=-1)))
        flip = OUTWARD if side == "R" else np.ones(3)
        old = k[:, w].copy()
        wf = Wf[:, None]
        du = unit((1.0 - wf) * np.einsum("fij,fj->fi", Rt_body, U * flip)
                  + wf * np.einsum("fij,fj->fi", Rt_floor, U * flip))
        df = unit((1.0 - wf) * np.einsum("fij,fj->fi", Rt_body, F * flip)
                  + wf * np.einsum("fij,fj->fi", Rt_floor, F * flip))
        k[:, e] = k[:, s] + lu * du
        k[:, w] = k[:, e] + lf * df
        k[:, slice(17, 21) if side == "L" else slice(21, 25)] += (k[:, w] - old)[:, None]
    return k


# ---------------------------------------------------------------- main


def sheet(routine: list[list[dict]], bars: list[int]) -> str:
    lines = []
    for b, bar in zip(bars, routine):
        lines.append(f"bar {b}  ({bar[0].get('template', '-')} / second half: {bar[4].get('second_half', '-')})")
        for i, c in enumerate(bar):
            L, R = c["pair"]
            how = {"hold": "hold", "snap": "snap", "circle": "arm circle"}[c["move"]]
            leg_txt = ""
            if c.get("travel") and c.get("travel_step"):
                leg_txt = f"   | legs: {c['travel_step']}"
            elif "leg" in c:
                lg = c["leg"]
                sd = f" ({c['leg_side']})" if c.get("leg_side") in ("L", "R") else ""
                jp = " + jump" if c.get("jump") else ""
                leg_txt = f"   | legs: {lg}{sd}{jp}"
            form_txt = ""
            if c.get("formation"):
                tr = " [TRAVEL]" if c.get("travel") else ""
                form_txt = f"   | {c['formation']}{tr}"
            lines.append(f"  {i + 1}  L {L:<18} R {R:<18} {how}{leg_txt}{form_txt}")
    return "\n".join(lines)


def main() -> None:
    import cv2

    from avatar import MHRBody, Renderer
    from generate import regularise_counts
    from mhr_fit import CAM_TO_MODEL, fit_sequence
    ap = argparse.ArgumentParser()
    ap.add_argument("audio")
    ap.add_argument("--bars", type=int, default=8)
    ap.add_argument("--start-bar", type=int, default=2, help="song bar number to start from")
    ap.add_argument("--seed", type=int, default=1)
    ap.add_argument("--members", type=int, default=5)
    ap.add_argument("--ref", default=None,
                    help="<window>[:member] whose legs and torso are reused; default: the first base-style window "
                         "of moves/sources.tsv with a reference member")
    ap.add_argument("--grammar", default=None)
    ap.add_argument("--writer", choices=("rules", "learned"), default="rules",
                    help="rules: the hand-set templates above; learned: canon_grammar.py, the cheer vocabulary's "
                         "steps learned from the decoded squads, shapes as the reference dancer's canonical holds")
    ap.add_argument("--video", default=None)
    ap.add_argument("--out", default=None)
    a = ap.parse_args()
    grammar = dict(GRAMMAR)
    if a.grammar:
        grammar.update(json.loads(Path(a.grammar).read_text(encoding="utf-8")))
    rng = np.random.default_rng(a.seed)
    rng_form = np.random.default_rng(np.random.SeedSequence([a.seed, 1007]))
    vocab = learn_vocab(base_windows())
    print(f"shapes: {len(vocab['open'])} open pairs, {len(vocab['close'])} closed, {len(vocab['mixed'])} mixed")
    audio = load_audio(a.audio)
    counts = regularise_counts(audio["counts"])
    by_bar: dict[int, list[float]] = {}
    for c in counts:
        by_bar.setdefault(c["bar"], []).append(c["t"])
    bars = [b for b in range(a.start_bar, a.start_bar + a.bars) if len(by_bar.get(b, [])) == 8 and by_bar.get(b + 1)]
    secs = audio.get("sections", [])
    section_of = {}
    for b in bars:
        t = by_bar[b][0]
        s = next((s for s in secs if s["start"] <= t < s["end"]), None)
        if s:
            first = min(bb for bb in by_bar if s["start"] <= by_bar[bb][0] < s["end"])
            section_of[b] = (s["label"], b - first)
    ref = reference(a.ref or default_ref())
    shape_fn = None
    formation = None
    if a.writer == "learned":
        import canon_grammar
        model = canon_grammar.learn(base_windows())
        routine = canon_grammar.write_routine(rng, model, bars, section_of)
        dur_min = (by_bar[bars[-1] + 1][0] - by_bar[bars[0]][0]) / 60.0
        formation = canon_grammar.plan_formation(
            rng_form, model, routine, bars, section_of, n_members=a.members, dur_min=dur_min,
        )
        print("learned writer:", canon_grammar.check(model, routine))
        print("formation track:", canon_grammar.check_formation(formation, dur_min=dur_min))
        table = canon_grammar.shape_table(ref["S"], ref["m"])

        def shape_fn(name, _vocab):
            u, f = table[name]
            from cheer_canon import STRAIGHT
            return {"name": name, "kind": "straight" if name in STRAIGHT else "bent", "u": u, "f": f}
    else:
        routine = write_routine(rng, vocab, grammar, bars, section_of)
    bar_beats = [np.array(by_bar[b] + [by_bar[b + 1][0]]) for b in bars]
    t0, t1 = bar_beats[0][0] - 0.3, bar_beats[-1][-1]
    t_out = np.arange(t0, t1, 1 / OUT_FPS)
    flat = [c for bar in routine for c in bar]
    beat_t = np.concatenate([bt[:8] for bt in bar_beats] + [bar_beats[-1][8:]])
    flat = flat + [dict(flat[-1], move="hold", jump=False)]
    air_out = np.zeros(len(t_out), bool)
    leg_sources = None
    if a.writer == "learned":
        leg_clips = lower_body_library(base_windows(), ref_wid=ref["wid"])
        n_tr_clips = sum(c.get("travel_dir") is not None for c in leg_clips)
        print(f"lower-body library: {len(leg_clips)} clean frontal clips ({n_tr_clips} travelling) across {len(base_windows())} base windows")
        clip_plan = plan_lower_body(rng, leg_clips, routine, bars, section_of)
        want_jumps = [bool(c.get("jump", False)) for c in flat]
        J, G0, B0, air_out = lower_body_from_clips(clip_plan, want_jumps, beat_t, t_out)
        leg_sources = [{"wid": c["wid"], "member": c["m"] + 1, "f0": c["f0"], "f1": c["f1"],
                        "lg0": c["lg0"], "lg1": c["lg1"], "s1": c["s1"], "flight": c["has_flight"],
                        "mirrored": bool(c.get("mirrored", False))}
                       for c in clip_plan[:-1]]
    else:
        if not ref["bars"]:
            raise SystemExit("no usable 8-counts of the reference dancer")
        # legs: the reference dancer's 8-counts, a chorus that comes back gets the same ones
        pick: dict = {}
        plan_bars, last = [], None
        for b in bars:
            key = section_of.get(b)
            if key in pick:
                pb = pick[key]
            else:
                cands = [x for x in ref["bars"] if x is not last] or ref["bars"]
                pb = cands[rng.integers(len(cands))]
                if key is not None:
                    pick[key] = pb
            plan_bars.append(pb)
            last = pb
        J, G0, B0 = lower_body(ref, plan_bars, bar_beats, t_out)
    signs = list(rng.choice([-1, 1], size=len(flat)))
    arms = {s: arm_track(flat, beat_t, t_out, vocab, s, signs, shape_fn) for s in "LR"}
    floor_up = np.array([0.0, -1.0, 0.0]) if a.writer == "learned" else None
    K = compose(J, arms, ref, up=floor_up)
    body = MHRBody()
    free = None
    if a.writer == "learned":
        from mhr_fit import ARM_PARAMS
        # Legs, spine, root and body-proportion sliders (126 shoulder-width, 127 arm-length) stay fixed:
        # freeing 126 lets Adam collapse shoulder width to ~6 cm chasing torso-taper cosine terms.
        free = [p for p in ARM_PARAMS if p not in (126, 127)]
        B0 = B0.copy()
        B0[:, ARM_PARAMS] = 0.0  # start arms/girdle neutral: never inherit 2*pi-wrapped arm params from lower-body clips
    g1, b1 = fit_sequence(body, K[:, :17] * CAM_TO_MODEL, G0.astype(np.float32), B0.astype(np.float32), free=free)
    verts_raw, kp = body.posed(g1, b1)
    verts = verts_raw
    from mhr_fit import place
    if a.writer == "learned":
        from avatar import floor_contact
        # Clips were already leveled to canonical y-up; place() centres hips gently, floor_contact() plants
        # grounded frames on y=0 and gives jump frames a ballistic arc, _anchor_feet() reduces stance-foot slide
        verts = place(verts, kp, np.array([0.0, 1.0, 0.0]))
        verts = floor_contact(verts, air_out, t_out)
        verts = _anchor_feet(verts, kp, air_out)
        shift_static = (verts[:, 0, :] - verts_raw[:, 0, :]).astype(np.float32)
    else:
        up = np.median((kp[:, 5] + kp[:, 6]) / 2 - (kp[:, 9] + kp[:, 10]) / 2, axis=0)
        verts = place(verts, kp, up)
        # every frame stands on the floor (the reference legs are root-relative: no flight in these loops)
        from scipy.ndimage import uniform_filter1d
        low = uniform_filter1d(verts[..., 1].min(axis=1), size=3, mode="nearest")
        verts[..., 1] -= low[:, None]
        shift_static = None
    name = a.out or f"gen4-s{a.seed}"
    out = work_root() / "gen" / name
    out.mkdir(parents=True, exist_ok=True)
    n = a.members
    member_pos = None
    member_overrides: dict[int, list[tuple[int, int, np.ndarray]]] = {m: [] for m in range(n)}
    travel_sources: list[dict] = []
    travel_slip: dict = {}
    if a.writer == "learned" and formation is not None:
        member_pos, member_overrides, travel_sources, travel_slip = realise_squad_formation(
            rng_form, body, leg_clips, clip_plan, flat, beat_t, t_out, arms, ref, verts, formation, free,
            g_static=g1, b_static=b1, shift_static=shift_static,
        )
        print("travel final-vertex foot slip:", travel_slip)
    else:
        xs = (np.arange(n) - (n - 1) / 2) * 1.45
        member_pos = np.zeros((len(t_out), n, 2), np.float32)
        member_pos[:, :, 0] = xs[None, :]

    ref_doc = (
        {
            "window": ref["wid"],
            "member": ref["m"] + 1,
            "leg_library_clips": len(leg_clips),
            "travel_library_clips": sum(c.get("travel_dir") is not None for c in leg_clips),
            "leg_sources": leg_sources,
            "travel_sources": travel_sources,
            "travel_slip": travel_slip,
        }
        if a.writer == "learned"
        else {"window": ref["wid"], "member": ref["m"] + 1, "bars": [pb["bar"] for pb in plan_bars]}
    )
    doc = {
        "audio": os.path.basename(a.audio),
        "bars": bars,
        "members": n,
        "seed": a.seed,
        "grammar": {k: v for k, v in grammar.items()},
        "reference": ref_doc,
        "notation": [[{k: (list(v) if isinstance(v, tuple) else v) for k, v in c.items()} for c in bar] for bar in routine],
    }
    if formation is not None:
        doc["formation"] = {k: v for k, v in formation.items() if k != "per_count_coords"}
    (out / "routine.json").write_text(json.dumps(doc, ensure_ascii=False, indent=1), encoding="utf-8")
    (out / "sheet.txt").write_text(sheet(routine, bars), encoding="utf-8")
    np.savez_compressed(
        out / "params.npz",
        global_rot=g1,
        body_pose=b1,
        t=t_out,
        member_pos=member_pos,
    )  # to re-render or inspect

    max_abs_x = float(np.max(np.abs(member_pos[:, :, 0]))) if member_pos.size else 2.5
    back = max(1.0, (2.0 * max_abs_x + 2.0) / (4 * 1.45 + 1.8))
    eye_y = (2.15 if (formation is not None and n >= 5) else 1.6) * back
    r = Renderer(body.faces, eye=(0, eye_y, 8.2 * back), target=(0, 0.85, -0.25))
    tmp = out / "preview_raw.avi"
    vw = cv2.VideoWriter(str(tmp), cv2.VideoWriter_fourcc(*"MJPG"), OUT_FPS, (r.W, r.H))
    for fi, t in enumerate(t_out):
        bodies_f = []
        for m in range(n):
            vm = verts[fi]
            for s0, s1, v_seg in member_overrides[m]:
                if s0 <= fi < s1:
                    vm = v_seg[fi - s0]
                    break
            px, pz = float(member_pos[fi, m, 0]), float(member_pos[fi, m, 1])
            bodies_f.append((vm + np.array([px, 0.0, pz], np.float32), False))
        img = r.frame(bodies_f)
        i = int(np.searchsorted(beat_t, t + 1e-6, side="right")) - 1
        if 0 <= i < len(flat) - 1:
            c = flat[i]
            bi = min(i // 8, len(bars) - 1)
            cv2.putText(img, f"{bars[bi]} - {i % 8 + 1}", (28, 46), cv2.FONT_HERSHEY_SIMPLEX, 0.9, (50, 50, 50), 2, cv2.LINE_AA)
            leg_lbl = ""
            if c.get("travel") and c.get("travel_step"):
                leg_lbl = f"  |  {c['travel_step']}"
            elif "leg" in c:
                sd = f" ({c['leg_side']})" if c.get("leg_side") in ("L", "R") else ""
                jp = "+jump" if c.get("jump") else ""
                leg_lbl = f"  |  {c['leg']}{sd}{jp}"
            form_lbl = f"  |  {c['formation']}" + (" [TRAVEL]" if c.get("travel") else "") if c.get("formation") else ""
            cv2.putText(img, f"L {c['pair'][0]}  /  R {c['pair'][1]} ({c['move']}){leg_lbl}{form_lbl}", (28, r.H - 32),
                        cv2.FONT_HERSHEY_SIMPLEX, 0.58, (80, 80, 80), 1, cv2.LINE_AA)
        vw.write(img)
    vw.release()
    final = out / "preview.mp4"
    cmd = ["ffmpeg", "-y", "-loglevel", "error", "-i", str(tmp)]
    if a.video:
        cmd += ["-ss", f"{t_out[0]:.3f}", "-i", a.video, "-map", "0:v", "-map", "1:a", "-shortest", "-c:a", "aac"]
    cmd += ["-c:v", "libx264", "-pix_fmt", "yuv420p", "-crf", "23", str(final)]
    subprocess.run(cmd, check=True)
    tmp.unlink()
    print(sheet(routine, bars))
    print(final)


if __name__ == "__main__":
    sys.exit(main())
