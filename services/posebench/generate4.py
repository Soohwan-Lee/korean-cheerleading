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
HOLD_FRAC = 0.65  # share of a count the arm holds crisp on its shape before snapping to the next
MIN_SNAP_S = 0.11  # minimum transition time for ordinary snaps (<= 90 deg)
BIG_SNAP_S = 0.20  # minimum transition time for big angle changes (180 deg; scaled linearly from 90..180)
CIRCLE_START = 0.05  # a circle or swing uses almost the whole count (95%)
JOIN_S = 0.16  # crossfade of the legs / torso at a bar join (each side of the downbeat)
LEG_JOIN_S = 0.10  # crossfade between non-contiguous real lower-body clips (each side of the beat)
GROUND_H_M = 0.03  # shared foot-sole height threshold (m) for grounded contact and vertex slip scoring

# Real standing thresholds calibrated from the 13 practice-clothes tutorial windows (basics.py, 30 fps,
# 561 stationary stand beat frames: kmax p95=29.2 deg, ank_dy p95=0.018 m, foot_spacing/hip_w p90=3.52,
# pelv_off/hip_w p95=0.701, ank_spd p95=0.529 m/s).
STAND_MAX_KNEE_DEG = 30.0
STAND_MAX_ANK_DY_M = 0.035  # allows minor 15 fps costumed depth noise while rejecting lifted-foot stands
STAND_MAX_SPACING_RATIO = 3.40  # ankle horizontal spacing / hip width (rejects wide horse stances 3.5..6.1)
STAND_MAX_PELVIS_OFF_RATIO = 0.70  # pelvis horizontal offset from ankle midpoint / hip width
STAND_MAX_ANK_SPD_MPS = 0.65  # stillness at landing for stationary stand->stand clips
STAND_MAX_LIFT_M = 0.055  # max mid-clip foot lift for stationary stand->stand clips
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
        if c["move"] == "hold" or (A["name"] == B["name"] and c["move"] not in ("circle", "swing")):
            U[fi], Fm[fi] = A["u"], A["f"]
            Wf[fi] = wa
            continue
        dt = max(t1 - t0, 1e-6)
        if c["move"] in ("circle", "swing"):
            start = t0 + CIRCLE_START * dt
            s = float(np.clip((t - start) / max(t1 - start, 1e-6), 0, 1))
        else:
            from geom3d import angle as _ang3d
            ang_deg = max(float(_ang3d(A["u"], B["u"])), float(_ang3d(A["f"], B["f"])))
            big_t = float(np.clip((ang_deg - 90.0) / 90.0, 0.0, 1.0))
            min_trans = MIN_SNAP_S + (BIG_SNAP_S - MIN_SNAP_S) * big_t
            if c.get("travel_early_fold"):
                # Incoming wide arm clashes on travel onset beat: fold immediately after t0 before bodies close in
                fold_s = min(0.36 * dt, max(0.12, 0.85 * min_trans))
                s = float(np.clip((t - t0) / max(fold_s, 1e-6), 0.0, 1.0))
            else:
                hold_frac = HOLD_FRAC
                if c.get("snap_hold_frac") is not None:
                    hold_frac = float(np.clip(float(c["snap_hold_frac"]), 0.48, 0.72))
                trans_s = min(0.85 * dt, max((1.0 - hold_frac) * dt, min_trans))
                start = t1 - trans_s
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


WAVE_BLEND_FRAMES = 3  # boundary hold-blend frames for smooth MHR wave-override seams


def wave_member_arm_tracks(
    flat: list[dict],
    beat_t: np.ndarray,
    t_out: np.ndarray,
    vocab: dict,
    shape_fn,
    wave_spec: dict,
) -> tuple[int, int, dict[int, dict[str, tuple[np.ndarray, np.ndarray, np.ndarray]]]]:
    """Build per-member outward-frame arm tracks `(U, F, Wf)` ONLY over the wave 8-count's frame slice `[fi0, fi1)`.

    Every member plays the same wave arm phrase (`wave_spec["phrase_pairs"]` at `wave_spec["phrase_beats"]`)
    delayed by `rank * abs_step_beats`, holding `phrase_pairs[0]` before their turn and rejoining in exact unison
    by count 1 of the next bar (`flat[c0 + 8]["pair"]`). Outside `[fi0, fi1)`, all members remain on the shared track.
    Raises `ValueError` if the wave overflows the 8-count bar (`max_u_end > 8.0`).
    """
    bi = int(wave_spec["bar_idx"])
    c0 = bi * 8
    c1 = c0 + 8
    phrase_pairs = [tuple(p) for p in wave_spec["phrase_pairs"]]
    phrase_beats = [float(u) for u in wave_spec["phrase_beats"]]
    abs_step = float(wave_spec["abs_step_beats"])
    order = [int(m1) - 1 for m1 in wave_spec["order"]]
    if not order or abs_step <= 0.0:
        raise ValueError(f"invalid wave order/step: M={len(order)}, abs_step={abs_step}")
    if len(phrase_pairs) < 2 or len(phrase_pairs) != len(phrase_beats):
        raise ValueError(f"invalid wave phrase length: pairs={len(phrase_pairs)}, beats={len(phrase_beats)}")
    if any(phrase_beats[k] <= phrase_beats[k - 1] for k in range(1, len(phrase_beats))):
        raise ValueError(f"wave phrase_beats must be strictly increasing: {phrase_beats}")
    rank_of = {m: r for r, m in enumerate(order)}

    bt_bar = np.asarray(beat_t[c0 : c1 + 1], dtype=float)
    u_grid = np.arange(len(bt_bar), dtype=float)

    def _u2t(u: float) -> float:
        return float(np.interp(u, u_grid, bt_bar))

    max_u_end = (len(order) - 1) * abs_step + phrase_beats[-1]
    if max_u_end > 8.0 + 1e-6:
        raise ValueError(
            f"wave spec overflows 8-count bar: max_u_end={max_u_end:.3f} > 8.0 "
            f"(M={len(order)}, step={abs_step}, phrase_end={phrase_beats[-1]})"
        )
    finish_at_c8 = max_u_end <= 7.0 + 1e-6
    t_b0 = float(bt_bar[0])
    t_b1 = float(bt_bar[7] if finish_at_c8 else bt_bar[8])
    fi0 = max(0, min(int(np.searchsorted(t_out, t_b0, side="left")), len(t_out)))
    fi1 = max(fi0, min(int(np.searchsorted(t_out, t_b1, side="left")), len(t_out)))
    if not finish_at_c8 and fi1 < len(t_out) and t_out[fi1] <= t_b1 + 1e-9:
        fi1 += 1

    # Extend fi1 by up to WAVE_BLEND_FRAMES frames into the post-wave stationary hold so both keypoints and MHR
    # boundary blending finish after every member has settled — never overlapping next-bar travel or circle/swing.
    next_c1 = flat[c1] if c1 < len(flat) else None
    next_is_travel = bool(next_c1 and next_c1.get("travel", False))
    if not next_is_travel and fi1 < len(t_out):
        if finish_at_c8:
            next_is_circle = bool(next_c1 and next_c1.get("move") in ("circle", "swing"))
            if not next_is_circle:
                t_lim = min(float(bt_bar[7]) + 0.30 * float(bt_bar[8] - bt_bar[7]), float(bt_bar[8]) - 1e-4)
                pad = 0
                while pad < WAVE_BLEND_FRAMES and fi1 < len(t_out) and float(t_out[fi1]) < t_lim:
                    fi1 += 1
                    pad += 1
        elif c1 + 1 < len(beat_t):
            next_c2 = flat[c1 + 1] if (c1 + 1) < len(flat) else None
            if not (next_c2 and (next_c2.get("move") in ("circle", "swing") or next_c2.get("travel", False))):
                t_lim = min(float(bt_bar[8]) + 0.30 * float(beat_t[c1 + 1] - bt_bar[8]), float(beat_t[c1 + 1]) - 1e-4)
                pad = 0
                while pad < WAVE_BLEND_FRAMES and fi1 < len(t_out) and float(t_out[fi1]) < t_lim:
                    fi1 += 1
                    pad += 1

    t_seg = t_out[fi0:fi1]

    nxt_p = tuple(flat[min(c1, len(flat) - 1)]["pair"])
    per_member: dict[int, dict[str, tuple[np.ndarray, np.ndarray, np.ndarray]]] = {}
    for m in order:
        delay = rank_of[m] * abs_step
        events_u: list[tuple[float, tuple[str, str], str]] = [(0.0, phrase_pairs[0], "hold")]
        # Explicit hold waypoint at `delay` ensures identical snap duration `dt` across every rank
        if delay > 1e-4:
            events_u.append((delay, phrase_pairs[0], "hold"))
        for k in range(1, len(phrase_pairs)):
            uk = delay + phrase_beats[k]
            if uk > events_u[-1][0] + 1e-4:
                events_u.append((uk, phrase_pairs[k], "snap"))
        if finish_at_c8:
            if events_u[-1][0] < 7.0 - 1e-4:
                events_u.append((7.0, phrase_pairs[-1], "hold"))
        else:
            if events_u[-1][0] < 8.0 - 1e-4:
                hold_u = max(events_u[-1][0], 7.0)
                if hold_u > events_u[-1][0] + 1e-4 and hold_u < 8.0 - 1e-4:
                    events_u.append((hold_u, phrase_pairs[-1], "hold"))
                events_u.append((8.0, nxt_p, "hold" if nxt_p == phrase_pairs[-1] else "snap"))
            else:
                events_u[-1] = (8.0, nxt_p, "hold" if nxt_p == events_u[-2][1] else "snap")

        mini_bt = np.array([_u2t(u) for u, _, _ in events_u], dtype=float)
        mini_flat = [{"pair": p, "move": mv} for _, p, mv in events_u]
        mini_signs = [1] * len(mini_flat)
        per_member[m] = {
            s: arm_track(mini_flat, mini_bt, t_seg, vocab, s, mini_signs, shape_fn)
            for s in "LR"
        }
    return fi0, fi1, per_member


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


def stand_pose_metrics(k_al: np.ndarray, fi: int, fps: float = 15.0) -> dict[str, float]:
    """Standing geometry metrics at frame `fi` of leveled front-facing `k_al` (cam_up = [0, -1, 0])."""
    from geom3d import angle
    l_hip, r_hip = k_al[fi, L_HIP], k_al[fi, R_HIP]
    l_kne, r_kne = k_al[fi, 13], k_al[fi, 14]
    l_ank, r_ank = k_al[fi, 15], k_al[fi, 16]
    hip_mid = 0.5 * (l_hip + r_hip)
    hip_w = max(float(np.linalg.norm(l_hip - r_hip)), 0.12)
    kL = float(angle(unit(l_kne - l_hip), unit(l_ank - l_kne)))
    kR = float(angle(unit(r_kne - r_hip), unit(r_ank - r_kne)))
    ank_dy = abs(float(l_ank[1] - r_ank[1]))
    foot_dxz = float(np.hypot(l_ank[0] - r_ank[0], l_ank[2] - r_ank[2]))
    ank_mid_xz = 0.5 * (l_ank[[0, 2]] + r_ank[[0, 2]])
    pelv_off_ratio = float(np.linalg.norm(hip_mid[[0, 2]] - ank_mid_xz)) / hip_w
    f0 = max(0, fi - 1)
    f1 = min(len(k_al) - 1, fi + 1)
    dt = max((f1 - f0) / max(fps, 1.0), 1e-6)
    ank_spd = max(
        float(np.linalg.norm(k_al[f1, 15] - k_al[f0, 15])) / dt,
        float(np.linalg.norm(k_al[f1, 16] - k_al[f0, 16])) / dt,
    )
    return {
        "kmax": max(kL, kR),
        "kmin": min(kL, kR),
        "ank_dy": ank_dy,
        "foot_spacing_ratio": foot_dxz / hip_w,
        "pelv_off_ratio": pelv_off_ratio,
        "ank_spd": ank_spd,
    }


def check_real_stand(
    k_al: np.ndarray,
    lg0: str,
    has_flight: bool,
    travel_dir: str | None,
    foot_lift: float,
    fps: float = 15.0,
) -> tuple[bool, float, list[str]]:
    """Verify a clip landing on `stand` is genuinely standing (both feet grounded, straight knees,
    narrow/deliberate hip-normalised stance, centred pelvis, and still on stationary stand->stand)."""
    ft = stand_pose_metrics(k_al, len(k_al) - 1, fps=fps)
    fails: list[str] = []
    if ft["kmax"] > STAND_MAX_KNEE_DEG:
        fails.append("knee")
    if ft["ank_dy"] > STAND_MAX_ANK_DY_M:
        fails.append("ungrounded")
    if ft["foot_spacing_ratio"] > STAND_MAX_SPACING_RATIO:
        fails.append("wide")
    if ft["pelv_off_ratio"] > STAND_MAX_PELVIS_OFF_RATIO:
        fails.append("pelvis")
    if lg0 == "stand" and not has_flight and travel_dir is None:
        if ft["ank_spd"] > STAND_MAX_ANK_SPD_MPS:
            fails.append("moving")
        if foot_lift > STAND_MAX_LIFT_M:
            fails.append("lift")
    # Clarity rewards straighter knees, flatter feet, narrower/centred stance
    clr = (
        0.40 * max(0.0, 1.0 - ft["kmax"] / STAND_MAX_KNEE_DEG)
        + 0.25 * max(0.0, 1.0 - ft["ank_dy"] / STAND_MAX_ANK_DY_M)
        + 0.20 * max(0.0, 1.0 - ft["pelv_off_ratio"] / STAND_MAX_PELVIS_OFF_RATIO)
        + 0.15 * max(0.0, 1.0 - max(0.0, ft["foot_spacing_ratio"] - 1.5) / (STAND_MAX_SPACING_RATIO - 1.5))
    )
    return len(fails) == 0, float(clr), fails


def _lower_plausible(k3m: np.ndarray) -> np.ndarray:
    """Per-frame lower-body plausibility (thigh/shin bone lengths and backward-only knee bend).

    Ignores wide costume sleeve glitches on arms because generated arms replace the source arms.
    """
    from geom3d import body_frame as _bf
    from hit_timing import BONE_TOL, KNEE_FORWARD_DEG

    bad = np.zeros(len(k3m), bool)
    for a, b in ((11, 13), (13, 15), (12, 14), (14, 16)):
        L = np.linalg.norm(k3m[:, b] - k3m[:, a], axis=-1)
        med = np.nanmedian(L) if np.isfinite(L).any() else np.nan
        if np.isfinite(med) and med > 1e-6:
            bad |= (np.abs(L / med - 1.0) > BONE_TOL) & np.isfinite(L)
    R = _bf(k3m)
    for h, kn, an in ((11, 13, 15), (12, 14, 16)):
        th = k3m[:, kn] - k3m[:, h]
        sh = k3m[:, an] - k3m[:, kn]
        thu = th / (np.linalg.norm(th, axis=-1, keepdims=True) + 1e-9)
        n = np.cross(thu, R[:, 0])
        n /= np.linalg.norm(n, axis=-1, keepdims=True) + 1e-9
        shu = sh / (np.linalg.norm(sh, axis=-1, keepdims=True) + 1e-9)
        front = np.degrees(np.arcsin(np.clip(np.sum(shu * n, -1), -1.0, 1.0)))
        bad |= (front > KNEE_FORWARD_DEG) & np.isfinite(front)
    return ~bad


def _clip_boundary_kinematics(k_al: np.ndarray, g_al: np.ndarray, air_seg: np.ndarray, fps: float) -> dict:
    """Start/end boundary kinematics for DP join scoring: support foot, foot contact, pelvis velocity,
    torso orientation, root rotation quaternion, and torso/root angular velocity (deg/s)."""
    from scipy.spatial.transform import Rotation as Rot

    from avatar import GLOBAL_ROT_ORDER

    n_fr = len(k_al)
    dt = 1.0 / max(fps, 1.0)
    rots = Rot.from_euler(GLOBAL_ROT_ORDER, g_al)
    qs = rots.as_quat()

    def _end_state(fi: int, f_a: int, f_b: int) -> dict:
        la, ra = k_al[fi, 15], k_al[fi, 16]
        # cam_up = [0, -1, 0]: larger y = closer to floor (planted)
        fy = max(float(la[1]), float(ra[1]))
        gL = (not bool(air_seg[fi])) and ((fy - float(la[1])) <= 0.035)
        gR = (not bool(air_seg[fi])) and ((fy - float(ra[1])) <= 0.035)
        if gL and gR:
            sup = "both"
        elif gL:
            sup = "L"
        elif gR:
            sup = "R"
        else:
            sup = "air"
        # Pelvis velocity in world frame = negative velocity of planted foot in hip-centred k_al
        if f_b > f_a:
            span_t = (f_b - f_a) * dt
            if gL and gR:
                d_ank = 0.5 * ((k_al[f_b, 15] - k_al[f_a, 15]) + (k_al[f_b, 16] - k_al[f_a, 16]))
            elif gL:
                d_ank = k_al[f_b, 15] - k_al[f_a, 15]
            elif gR:
                d_ank = k_al[f_b, 16] - k_al[f_a, 16]
            else:
                d_ank = 0.5 * ((k_al[f_b, 15] - k_al[f_a, 15]) + (k_al[f_b, 16] - k_al[f_a, 16]))
            pv = (-d_ank / span_t).astype(np.float32)
            # Torso/root angular velocity (deg/s) from global rotation difference
            drot = rots[f_b] * rots[f_a].inv()
            tw = np.degrees(drot.as_rotvec() / span_t).astype(np.float32)
        else:
            pv = np.zeros(3, np.float32)
            tw = np.zeros(3, np.float32)
        hip = 0.5 * (k_al[fi, L_HIP] + k_al[fi, R_HIP])
        sho = 0.5 * (k_al[fi, L_SHO] + k_al[fi, R_SHO])
        tvec = unit(sho - hip).astype(np.float32)
        return {"sup": sup, "fc": (gL, gR), "pv": pv, "tvec": tvec, "q": qs[fi].astype(np.float32), "tw": tw}

    s0 = _end_state(0, 0, min(1, n_fr - 1))
    s1 = _end_state(n_fr - 1, max(0, n_fr - 2), n_fr - 1)
    return {
        "sup_start": s0["sup"], "sup_end": s1["sup"],
        "fc_start": s0["fc"], "fc_end": s1["fc"],
        "pv_start": s0["pv"], "pv_end": s1["pv"],
        "tvec_start": s0["tvec"], "tvec_end": s1["tvec"],
        "q_start": s0["q"], "q_end": s1["q"],
        "tw_start": s0["tw"], "tw_end": s1["tw"],
    }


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


def lower_body_library(windows: list[str], ref_wid: str | None = None, include_tutorials: bool = True) -> list[dict]:
    """Collect clean, plausible, unoccluded 1-count lower-body MHR motion clips from the base squad windows
    and (when available) the 30 fps practice-clothes tutorial windows (`basics.py`).

    Every clip is leveled by its window's standing vertical (`up -> [0, -1, 0]` in camera frame and
    `[0, +1, 0]` in MHR model frame) and turned to face the audience, so clips from different windows
    splice without camera-pitch jumps or facing flips. Standing clips (`lg1 == 'stand'`) must pass the
    tutorial-calibrated real-standing check (`check_real_stand`); active travelling steps (`travel_dir`
    not None) remain available exclusively to `plan_travel_clips` (`stand_ok=False` if not a static stand).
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

    sources: list[tuple[str, str, str, int | None, str, list[tuple[float, float]] | None]] = []
    for wid in windows:
        row = source_row(wid)
        sources.append((wid, row["model"], str(media_root() / row["audio"].replace("\\", os.sep)), row["members"], "base", None))

    if include_tutorials and (media_root() / "corpus" / "private" / "aliases.tsv").exists():
        import basics
        al = basics.aliases()
        seen = set(windows)
        for alias in sorted(al):
            doc, twid = basics.analysis(alias), basics.window_of(alias)
            if doc is None or twid is None or twid in seen:
                continue
            norm_spans = [
                (float(mv["start"]), float(mv["end"]))
                for mv in doc.get("moves", [])
                if mv.get("speed") == "normal" and "start" in mv and "end" in mv
            ]
            if not norm_spans:
                continue
            vid = al[alias]
            aud_p = work_root() / "audio" / f"{vid}.json"
            if not aud_p.exists():
                continue
            n_d = doc.get("dancers") if isinstance(doc.get("dancers"), int) else None
            sources.append((twid, "sam3d-body-fast+stab", str(aud_p), n_d, "tutorial", norm_spans))
            seen.add(twid)

    for wid, model_name, audio_path, n_members, src_kind, norm_spans in sources:
        S = load_session(wid, model_name, audio_path, n_members)
        torso = []
        for m in range(S["M"]):
            k = S["k3"][:, m]
            v = (k[:, L_SHO] + k[:, R_SHO]) / 2 - (k[:, L_HIP] + k[:, R_HIP]) / 2
            torso.append(v[~np.isnan(v).any(1)])
        if not torso:
            continue
        up_w = unit(np.median(np.concatenate(torso), axis=0))
        rv_lvl = _align_vec_rotvec(up_w, cam_up)
        lvl_cam = Rot.from_rotvec(rv_lvl)
        lvl_mod = Rot.from_rotvec(rv_lvl * CAM_TO_MODEL)

        z2 = np.load(S["d"] / f"pose_{model_name}.npz")
        k2, _, _ = members_from_tracks(z2["kp"], S["boxes"], S["tids"], S["M"], fps=S["fps"], app=S.get("app"))
        feet = [foot_tracks(k2[:, m], S["k3"][:, m], S["fps"]) for m in range(S["M"])]
        air_all = [flight_frames(f, S["fps"]) for f in feet]
        inside = np.where(S["beats_in"])[0]
        bi = S["beat_idx"][inside]
        fps = float(S["fps"])

        # Real-dancer floor displacement source (base windows only; tutorials supply non-travel phrases)
        xy_h = None
        cam_t_all = None
        kp3d_base = None
        if src_kind == "base":
            vid = video_id_from_window(wid)
            an_path = media_root() / "library" / vid / "analysis.json"
            if an_path.exists():
                f0_im = cv2.imread(str(S["d"] / "frames" / "000000.jpg"))
                if f0_im is not None:
                    H_mat, _ = load_floor_homography(an_path)
                    xy_h = project_members_to_floor(S, H_mat, float(f0_im.shape[1]), float(f0_im.shape[0]))
            z_base = np.load(S["d"] / f"pose_{model_name.replace('+stab', '')}.npz")
            cam_t_all = z_base["mhr_pred_cam_t"] if "mhr_pred_cam_t" in z_base.files else None
            kp3d_base = z_base["kp3d"]

        for m in range(S["M"]):
            g, b, valid = member_params(S, m, model_name)
            plaus_leg = _lower_plausible(S["k3"][:, m])
            k_raw = S["k3"][:, m]
            k_sm = smooth_track(S["k3_fill"][:, m])
            col_m = None
            if kp3d_base is not None:
                col_m = np.full(len(kp3d_base), -1)
                pieces = S.get("member_pieces")
                if pieces is not None and m < len(pieces):
                    # Same per-frame track column as mhr_fit.member_params (respects swap cuts)
                    for cc, fr in pieces[m]:
                        idx = np.fromiter(fr, dtype=np.intp, count=len(fr)) if fr else np.zeros(0, np.intp)
                        idx = idx[(idx >= 0) & (idx < len(kp3d_base))]
                        col_m[idx[~np.isnan(kp3d_base[idx, cc, 0, 0])]] = cc
                else:
                    for cc in S["member_cols"][m]:
                        col_m[~np.isnan(kp3d_base[:, cc, 0, 0])] = cc
            for i in range(1, len(bi)):
                f0, f1 = int(bi[i - 1]), int(bi[i])
                if f1 - f0 < 2:
                    continue
                if norm_spans is not None:
                    t0_c, t1_c = float(S["t"][f0]), float(S["t"][f1])
                    if not any(ms - 0.1 <= t0_c and t1_c <= me + 0.1 for ms, me in norm_spans):
                        continue
                seg = slice(f0, f1 + 1)
                if not (valid[seg].all() and plaus_leg[seg].all()):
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
                if src_kind == "base":
                    if xy_h is not None and np.isfinite(xy_h[f0, m, 0]) and np.isfinite(xy_h[f1, m, 0]):
                        rx = float(xy_h[f1, m, 0] - xy_h[f0, m, 0])
                        rz = -float(xy_h[f1, m, 1] - xy_h[f0, m, 1])  # stage +y (back) -> MHR -z
                    elif cam_t_all is not None and col_m is not None and col_m[f0] >= 0 and col_m[f1] >= 0:
                        dct = (turn_c * lvl_cam).apply(cam_t_all[f1, col_m[f1]] - cam_t_all[f0, col_m[f0]])
                        rx, rz = float(dct[0]), -float(dct[2])
                step_kind = step_in_count(feet[m], f0, f1)["step"]
                travel_dir = None
                if (
                    src_kind == "base"
                    and not has_flight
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

                stand_ok = True
                if lg1 == "stand":
                    stand_ok, stand_clr, _ = check_real_stand(
                        k_al, lg0, has_flight, travel_dir, foot_lift, fps=fps,
                    )
                    if not stand_ok and travel_dir is None:
                        continue
                    if stand_ok:
                        clr = stand_clr

                bkin = _clip_boundary_kinematics(k_al, g_al, air_seg, fps)
                src_bonus = 0.15 if wid == ref_wid else 0.0
                clips.append({
                    "wid": wid, "m": m, "f0": f0, "f1": f1, "fps": fps, "source": src_kind,
                    "lg0": lg0, "s0": s0, "lg1": lg1, "s1": s1,
                    "has_flight": has_flight,
                    "mirrored": False,
                    "stand_ok": stand_ok,
                    "step": step_kind,
                    "foot_lift": round(foot_lift, 4),
                    "disp_xz": (round(rx, 4), round(rz, 4)),
                    "kin_xz": (round(kx, 4), round(kz, 4)),
                    "travel_dir": travel_dir,
                    "k": k_al, "g": g_al, "b": b_seg, "air": air_seg,
                    "th_med": th_med,
                    "f_start": _lower_feat(k_al, 0), "f_end": _lower_feat(k_al, -1),
                    **bkin,
                    "clarity": clr + src_bonus,
                })
    if clips:
        _get_lower_catalog(clips)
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
    # Analytical mirror of boundary kinematics across YZ plane (x -> -x, L <-> R; axial vectors flip y, z)
    if "pv_start" in c:
        flip_vec = np.array([-1.0, 1.0, 1.0], dtype=np.float32)
        flip_ax = np.array([1.0, -1.0, -1.0], dtype=np.float32)
        bkin = {
            "sup_start": _flip_side(c["sup_start"]), "sup_end": _flip_side(c["sup_end"]),
            "fc_start": (c["fc_start"][1], c["fc_start"][0]), "fc_end": (c["fc_end"][1], c["fc_end"][0]),
            "pv_start": c["pv_start"] * flip_vec, "pv_end": c["pv_end"] * flip_vec,
            "tvec_start": c["tvec_start"] * flip_vec, "tvec_end": c["tvec_end"] * flip_vec,
            "q_start": Rot.from_matrix(R_m[0]).as_quat().astype(np.float32),
            "q_end": Rot.from_matrix(R_m[-1]).as_quat().astype(np.float32),
            "tw_start": c["tw_start"] * flip_ax, "tw_end": c["tw_end"] * flip_ax,
        }
    else:
        bkin = _clip_boundary_kinematics(k_m, g_m, c["air"], float(c.get("fps", 15.0)))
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
        "th_med": -float(c.get("th_med", 0.0)),
        "f_start": _lower_feat(k_m, 0),
        "f_end": _lower_feat(k_m, -1),
        **bkin,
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
    bkin = _clip_boundary_kinematics(k_r, g_r, air_r, float(c.get("fps", 15.0)))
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
        **bkin,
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


_LOWER_CATALOG_CACHE: list[tuple[list[dict], list[int], dict]] = []
_LOWER_CATALOG_CACHE_MAX = 4


def _build_lower_catalog(clips: list[dict]) -> dict:
    """Build mirrored lower-body catalogue, contiguous successor map, and pre-stacked feature matrices once per library."""
    from mhr_fit import ARM_PARAMS

    arm_mask = np.zeros(133, bool)
    arm_mask[ARM_PARAMS] = True
    leg_idx = np.where(~arm_mask)[0]

    clean_clips = [c for c in clips if c.get("stand_ok", True)]
    if not clean_clips or not any(c["lg1"] == "stand" for c in clean_clips):
        clean_clips = list(clips)

    # Expand with L <-> R mirrors so both original and mirrored dancers form unbroken contiguous chains
    all_c: list[dict] = list(clean_clips) + [_mirror_lower_clip(c) for c in clean_clips]
    n_all = len(all_c)

    # Contiguous successor map: succ[i] = j iff all_c[j] directly continues all_c[i]
    by_start_key: dict[tuple[str, int, int, bool, bool], int] = {}
    by_trans_idx: dict[tuple[str, str], list[int]] = {}
    for idx, c in enumerate(all_c):
        by_start_key[(c["wid"], c["m"], c["f0"], bool(c.get("mirrored", False)), bool(c.get("reversed", False)))] = idx
        by_trans_idx.setdefault((c["lg0"], c["lg1"]), []).append(idx)

    succ: dict[int, int] = {}
    for idx, c in enumerate(all_c):
        nxt = by_start_key.get((c["wid"], c["m"], c["f1"], bool(c.get("mirrored", False)), bool(c.get("reversed", False))))
        if nxt is not None:
            succ[idx] = nxt

    # Pre-extracted float32 arrays + squared norms for fast BLAS-backed DP join-cost evaluation
    f_start_arr = np.stack([c["f_start"] for c in all_c]).astype(np.float32)
    f_end_arr = np.stack([c["f_end"] for c in all_c]).astype(np.float32)
    b_start_arr = np.stack([c["b"][0, leg_idx] for c in all_c]).astype(np.float32)
    b_end_arr = np.stack([c["b"][-1, leg_idx] for c in all_c]).astype(np.float32)
    inv_sqrt_leg = np.float32(1.0 / np.sqrt(len(leg_idx)))
    pv_start_arr = np.stack([c.get("pv_start", np.zeros(3, np.float32)) for c in all_c]).astype(np.float32)
    pv_end_arr = np.stack([c.get("pv_end", np.zeros(3, np.float32)) for c in all_c]).astype(np.float32)
    tv_start_arr = np.stack([c.get("tvec_start", np.array([0.0, -1.0, 0.0], np.float32)) for c in all_c]).astype(np.float32)
    tv_end_arr = np.stack([c.get("tvec_end", np.array([0.0, -1.0, 0.0], np.float32)) for c in all_c]).astype(np.float32)
    q_start_arr = np.stack([c.get("q_start", np.array([0.0, 0.0, 0.0, 1.0], np.float32)) for c in all_c]).astype(np.float32)
    q_end_arr = np.stack([c.get("q_end", np.array([0.0, 0.0, 0.0, 1.0], np.float32)) for c in all_c]).astype(np.float32)
    tw_start_arr = np.stack([c.get("tw_start", np.zeros(3, np.float32)) for c in all_c]).astype(np.float32)
    tw_end_arr = np.stack([c.get("tw_end", np.zeros(3, np.float32)) for c in all_c]).astype(np.float32)
    sup_map = {"both": 0, "L": 1, "R": 2, "air": 3}
    sup_start_arr = np.array([sup_map.get(c.get("sup_start", "both"), 0) for c in all_c], dtype=np.int32)
    sup_end_arr = np.array([sup_map.get(c.get("sup_end", "both"), 0) for c in all_c], dtype=np.int32)
    fc_start_code = np.array(
        [int(c.get("fc_start", (True, True))[0]) + 2 * int(c.get("fc_start", (True, True))[1]) for c in all_c],
        dtype=np.int32,
    )
    fc_end_code = np.array(
        [int(c.get("fc_end", (True, True))[0]) + 2 * int(c.get("fc_end", (True, True))[1]) for c in all_c],
        dtype=np.int32,
    )
    clarity_arr = np.array([float(c["clarity"]) for c in all_c], dtype=np.float64)
    mir_arr = np.array([0.03 if c.get("mirrored", False) else 0.0 for c in all_c], dtype=np.float64)
    base_emit_arr = -0.15 * clarity_arr + mir_arr
    succ_arr = np.full(n_all, -1, dtype=np.int32)
    for k_i, k_nxt in succ.items():
        succ_arr[k_i] = k_nxt
    key_to_id: dict[tuple[str, int, int, bool], int] = {}
    key_id_arr = np.empty(n_all, dtype=np.int32)
    for idx, c in enumerate(all_c):
        ck = (c["wid"], c["m"], c["f0"], bool(c.get("mirrored", False)))
        kid = key_to_id.get(ck)
        if kid is None:
            kid = len(key_to_id)
            key_to_id[ck] = kid
        key_id_arr[idx] = kid

    return {
        "n_clean": len(clean_clips),
        "n_all": n_all,
        "n_keys": len(key_to_id),
        "all_c": all_c,
        "by_trans_idx": by_trans_idx,
        "succ": succ,
        "succ_arr": succ_arr,
        "f_start_arr": f_start_arr,
        "f_end_arr": f_end_arr,
        "f_start_sq": np.einsum("ij,ij->i", f_start_arr, f_start_arr),
        "f_end_sq": np.einsum("ij,ij->i", f_end_arr, f_end_arr),
        "b_start_arr": b_start_arr,
        "b_end_arr": b_end_arr,
        "b_start_sq": np.einsum("ij,ij->i", b_start_arr, b_start_arr),
        "b_end_sq": np.einsum("ij,ij->i", b_end_arr, b_end_arr),
        "inv_sqrt_leg": inv_sqrt_leg,
        "pv_start_arr": pv_start_arr,
        "pv_end_arr": pv_end_arr,
        "pv_start_sq": np.einsum("ij,ij->i", pv_start_arr, pv_start_arr),
        "pv_end_sq": np.einsum("ij,ij->i", pv_end_arr, pv_end_arr),
        "tv_start_arr": tv_start_arr,
        "tv_end_arr": tv_end_arr,
        "q_start_arr": q_start_arr,
        "q_end_arr": q_end_arr,
        "tw_start_arr": tw_start_arr,
        "tw_end_arr": tw_end_arr,
        "tw_start_sq": np.einsum("ij,ij->i", tw_start_arr, tw_start_arr),
        "tw_end_sq": np.einsum("ij,ij->i", tw_end_arr, tw_end_arr),
        "sup_start_arr": sup_start_arr,
        "sup_end_arr": sup_end_arr,
        "fc_start_code": fc_start_code,
        "fc_end_code": fc_end_code,
        "base_emit_arr": base_emit_arr,
        "key_id_arr": key_id_arr,
        "step_cache": {},
    }


def _get_lower_catalog(clips: list[dict]) -> dict:
    """Return cached mirrored catalogue + stacked feature arrays for `clips`, rebuilding if list or items changed."""
    # Key on identity AND the fields the catalogue depends on, so in-place edits of a clip dict invalidate it.
    elem_ids = [
        (id(c), bool(c.get("stand_ok", True)), c.get("lg0"), c.get("s0"), c.get("lg1"), c.get("s1"),
         bool(c.get("has_flight", False)), float(c.get("clarity", 0.0)))
        for c in clips
    ]
    for cached_list, cached_ids, cat in _LOWER_CATALOG_CACHE:
        if cached_list is clips and cached_ids == elem_ids:
            return cat
    cat = _build_lower_catalog(clips)
    _LOWER_CATALOG_CACHE.append((clips, elem_ids, cat))
    if len(_LOWER_CATALOG_CACHE) > _LOWER_CATALOG_CACHE_MAX:
        _LOWER_CATALOG_CACHE.pop(0)
    return cat


_SUP_PEN_LUT = np.array(
    [
        [0.0, 0.25, 0.25, 0.25],
        [0.25, 0.0, 0.55, 0.55],
        [0.25, 0.55, 0.0, 0.55],
        [0.25, 0.55, 0.55, 0.0],
    ],
    dtype=np.float32,
)
_FC_PEN_LUT = np.array(
    [
        [0.0, 0.35, 0.35, 0.70],
        [0.35, 0.0, 0.70, 0.35],
        [0.35, 0.70, 0.0, 0.35],
        [0.70, 0.35, 0.35, 0.0],
    ],
    dtype=np.float32,
)


def plan_lower_body(
    rng, clips: list[dict], routine: list[list[dict]], bars: list[int], section_of: dict,
    stats: dict | None = None,
) -> list[dict]:
    """Choose real lower-body clips for the routine (plus a trailing hold clip) via dynamic programming,
    preferring one dancer's contiguous 4-count phrase, then 2-count, then 1-count only as a last resort.

    Non-contiguous joins minimise a composite cost on lower-body pose, support foot, pelvis velocity,
    torso orientation/angular velocity, and foot contact. The fallback ladder never selects a clip that
    only matches the end pose (`lg1`) without matching `lg0`.
    """
    if not clips:
        raise ValueError("plan_lower_body: lower-body clip library is empty")

    # Fixed-draw child RNG keeps caller RNG advance invariant to squad size / clip pool
    rng_lb = np.random.default_rng(int(rng.integers(0, 2**32 - 1)))

    cat = _get_lower_catalog(clips)
    n_clean = cat["n_clean"]
    n_all = cat["n_all"]
    all_c = cat["all_c"]
    by_trans_idx = cat["by_trans_idx"]
    if not by_trans_idx.get(("kneel", "stand")):
        # A kneel block could never be left again with this pool: demote every kneel count to stand up front.
        for bar in routine:
            for c in bar:
                if c.get("leg") == "kneel":
                    c["leg"], c["leg_side"], c["jump"] = "stand", None, False
    succ = cat["succ"]
    succ_arr = cat["succ_arr"]
    f_start_arr = cat["f_start_arr"]
    f_end_arr = cat["f_end_arr"]
    f_start_sq = cat["f_start_sq"]
    f_end_sq = cat["f_end_sq"]
    b_start_arr = cat["b_start_arr"]
    b_end_arr = cat["b_end_arr"]
    b_start_sq = cat["b_start_sq"]
    b_end_sq = cat["b_end_sq"]
    inv_sqrt_leg = cat["inv_sqrt_leg"]
    pv_start_arr = cat["pv_start_arr"]
    pv_end_arr = cat["pv_end_arr"]
    pv_start_sq = cat["pv_start_sq"]
    pv_end_sq = cat["pv_end_sq"]
    tv_start_arr = cat["tv_start_arr"]
    tv_end_arr = cat["tv_end_arr"]
    q_start_arr = cat["q_start_arr"]
    q_end_arr = cat["q_end_arr"]
    tw_start_arr = cat["tw_start_arr"]
    tw_end_arr = cat["tw_end_arr"]
    tw_start_sq = cat["tw_start_sq"]
    tw_end_sq = cat["tw_end_sq"]
    sup_start_arr = cat["sup_start_arr"]
    sup_end_arr = cat["sup_end_arr"]
    fc_start_code = cat["fc_start_code"]
    fc_end_code = cat["fc_end_code"]
    base_emit_arr = cat["base_emit_arr"]
    key_id_arr = cat["key_id_arr"]
    step_cache = cat["step_cache"]

    rung_counts: Counter = Counter()

    def _step_entry(lg0: str, s0: str | None, lg1: str, s1: str | None, want_jump: bool) -> dict:
        """Cached candidate pool + pre-sliced contiguous feature matrices for a step spec."""
        ckey = (lg0, s0 if s0 in ("L", "R") else None, lg1, s1 if s1 in ("L", "R") else None, bool(want_jump))
        cached = step_cache.get(ckey)
        if cached is not None:
            return cached

        base_pool = by_trans_idx.get((lg0, lg1), [])

        def _filt(pool: list[int], rs1: bool, rs0: bool, rj: bool) -> list[int]:
            out = pool
            if rs1 and s1 in ("L", "R"):
                out = [i for i in out if all_c[i]["s1"] == s1]
            if rs0 and s0 in ("L", "R"):
                out = [i for i in out if all_c[i]["s0"] == s0]
            if rj:
                out = [i for i in out if all_c[i]["has_flight"] == want_jump]
            return out

        cands: list[int] | None = None
        rname = ""
        for rung_name, rs1, rs0, rj in (
            ("R0: exact (lg0,lg1) + s1 + s0 + jump", True, True, True),
            ("R1: exact (lg0,lg1) + s1 + jump", True, False, True),
            ("R2: exact (lg0,lg1) + s1 + s0 (relax jump)", True, True, False),
            ("R3: exact (lg0,lg1) + s1 (relax jump)", True, False, False),
            ("R4: exact (lg0,lg1) (relax side & jump)", False, False, False),
        ):
            found = _filt(base_pool, rs1, rs0, rj)
            if found:
                cands, rname = found, rung_name
                break
        if cands is None:
            emerg = by_trans_idx.get((lg0, "stand"), [])
            if emerg:
                cands, rname = emerg, "R5: emergency (lg0->stand)"
            else:
                raise ValueError(f"plan_lower_body: no clips available starting from leg state {lg0!r} -> {lg1!r}")

        ids = np.array(cands, dtype=np.int32)
        entry = {
            "ids": ids,
            "rname": rname,
            "f_s_T": np.ascontiguousarray(f_start_arr[ids].T),
            "f_s_sq": f_start_sq[ids][None, :],
            "b_s_T": np.ascontiguousarray(b_start_arr[ids].T),
            "b_s_sq": b_start_sq[ids][None, :],
            "pv_s_T": np.ascontiguousarray(pv_start_arr[ids].T),
            "pv_s_sq": pv_start_sq[ids][None, :],
            "tv_s_T": np.ascontiguousarray(tv_start_arr[ids].T),
            "q_s_T": np.ascontiguousarray(q_start_arr[ids].T),
            "tw_s_T": np.ascontiguousarray(tw_start_arr[ids].T),
            "tw_s_sq": tw_start_sq[ids][None, :],
            "sup_s": sup_start_arr[ids][None, :],
            "fc_s": fc_start_code[ids][None, :],
            "base_emit": base_emit_arr[ids],
            "key_ids": key_id_arr[ids],
        }
        step_cache[ckey] = entry
        return entry

    _W_B = np.float32(0.35) * inv_sqrt_leg
    _W_PV = np.float32(0.40)
    _W_TORSO = np.float32(0.03 * 180.0 / np.pi)
    _W_ROOT = np.float32(0.05 * 180.0 / np.pi)
    _W_TW = np.float32(0.004)
    _ZERO32 = np.float32(0.0)
    _ONE32 = np.float32(1.0)
    _NEG1_32 = np.float32(-1.0)
    _TWO32 = np.float32(2.0)

    def _join_cost_matrix(prev_ids: np.ndarray, cur_entry: dict) -> np.ndarray:
        """Vectorised (P, C) splice cost matrix using squared norms, BLAS matmul, and in-place accumulation."""
        out = f_end_arr[prev_ids] @ cur_entry["f_s_T"]
        out *= -_TWO32
        out += f_end_sq[prev_ids, None]
        out += cur_entry["f_s_sq"]
        np.maximum(out, _ZERO32, out=out)
        np.sqrt(out, out=out)

        tmp = b_end_arr[prev_ids] @ cur_entry["b_s_T"]
        tmp *= -_TWO32
        tmp += b_end_sq[prev_ids, None]
        tmp += cur_entry["b_s_sq"]
        np.maximum(tmp, _ZERO32, out=tmp)
        np.sqrt(tmp, out=tmp)
        tmp *= _W_B
        out += tmp

        out += _SUP_PEN_LUT[sup_end_arr[prev_ids, None], cur_entry["sup_s"]]
        out += _FC_PEN_LUT[fc_end_code[prev_ids, None], cur_entry["fc_s"]]

        tmp = pv_end_arr[prev_ids] @ cur_entry["pv_s_T"]
        tmp *= -_TWO32
        tmp += pv_end_sq[prev_ids, None]
        tmp += cur_entry["pv_s_sq"]
        np.maximum(tmp, _ZERO32, out=tmp)
        np.sqrt(tmp, out=tmp)
        tmp *= _W_PV
        out += tmp

        tmp = tv_end_arr[prev_ids] @ cur_entry["tv_s_T"]
        np.clip(tmp, _NEG1_32, _ONE32, out=tmp)
        np.arccos(tmp, out=tmp)
        tmp *= _W_TORSO
        out += tmp

        tmp = q_end_arr[prev_ids] @ cur_entry["q_s_T"]
        np.abs(tmp, out=tmp)
        np.clip(tmp, _ZERO32, _ONE32, out=tmp)
        np.arccos(tmp, out=tmp)
        tmp *= _W_ROOT
        out += tmp

        tmp = tw_end_arr[prev_ids] @ cur_entry["tw_s_T"]
        tmp *= -_TWO32
        tmp += tw_end_sq[prev_ids, None]
        tmp += cur_entry["tw_s_sq"]
        np.maximum(tmp, _ZERO32, out=tmp)
        np.sqrt(tmp, out=tmp)
        tmp *= _W_TW
        out += tmp
        return out

    # Contiguous run-length rewards: strictly prefer 4-count phrase > 2-count phrase > 1-count splice
    SPLICE_BASE = 2.2
    CONT_REWARD = {2: -2.2, 3: -2.8, 4: -3.6}
    CONT_REWARD_ARR = np.array([CONT_REWARD.get(r, -2.5) for r in range(9)], dtype=np.float64)
    TOP_K_SPLICE = 48
    inv_pos = np.full(n_all, -1, dtype=np.int32)

    def _solve_chain_dp(
        prev_idx: int | None,
        prev_run: int,
        specs: list[tuple[str, str | None, str, str | None, bool]],
        used_arr: np.ndarray,
    ) -> tuple[list[int], int, list[str]]:
        """Viterbi DP over a multi-count span (e.g. an 8-count bar or trailing step), anchored at `prev_idx`."""
        L = len(specs)
        entries: list[dict] = []
        step_rungs: list[str] = []
        for lg0, s0, lg1, s1, jp in specs:
            ent = _step_entry(lg0, s0, lg1, s1, jp)
            step_rungs.append(ent["rname"])
            entries.append(ent)

        # Emission cost per step (includes light deterministic jitter for seed variety without hurting phrases)
        emit_lists: list[np.ndarray] = []
        for ent in entries:
            rep = 0.12 * used_arr[ent["key_ids"]]
            jit = rng_lb.uniform(0.0, 0.015, size=len(ent["ids"]))
            emit_lists.append(ent["base_emit"] + rep + jit)

        # Forward pass: track best cost, contiguous run length, and backpointer for each candidate at step t
        dp_cost: list[np.ndarray] = []
        dp_run: list[np.ndarray] = []
        dp_bp: list[np.ndarray] = []

        # Step 0 anchored to prev_idx (if any)
        ent0 = entries[0]
        c0 = ent0["ids"]
        e0 = emit_lists[0]
        if prev_idx is None:
            cost0 = e0.copy()
            run0 = np.ones(len(c0), dtype=np.int32)
        else:
            jc0 = _join_cost_matrix(np.array([prev_idx], dtype=np.int32), ent0)[0]
            cost0 = SPLICE_BASE + jc0 + e0
            run0 = np.ones(len(c0), dtype=np.int32)
            nxt_p = succ.get(prev_idx)
            if nxt_p is not None:
                hits = np.nonzero(c0 == nxt_p)[0]
                if len(hits):
                    ci = int(hits[0])
                    r_new = min(prev_run + 1, 8)
                    cost0[ci] = CONT_REWARD.get(r_new, -2.5) + e0[ci]
                    run0[ci] = r_new
        dp_cost.append(cost0)
        dp_run.append(run0)
        dp_bp.append(np.full(len(c0), -1, dtype=np.int32))

        for t in range(1, L):
            p_ids_all = entries[t - 1]["ids"]
            ent_t = entries[t]
            c_ids = ent_t["ids"]
            p_cost = dp_cost[t - 1]
            p_run = dp_run[t - 1]
            e_t = emit_lists[t]

            # 1. Splice transitions from top-K lowest-cost predecessors (vectorised)
            k_sel = min(TOP_K_SPLICE, len(p_ids_all))
            top_local = np.argpartition(p_cost, k_sel - 1)[:k_sel] if len(p_ids_all) > k_sel else np.arange(len(p_ids_all))
            p_ids = p_ids_all[top_local]
            mat = p_cost[top_local, None] + SPLICE_BASE + _join_cost_matrix(p_ids, ent_t)
            best_k = np.argmin(mat, axis=0)
            best_cost = mat[best_k, np.arange(len(c_ids))] + e_t
            best_bp = top_local[best_k].astype(np.int32)
            best_run = np.ones(len(c_ids), dtype=np.int32)

            # 2. ALL exact contiguous transitions (never pruned!)
            nxt_ids = succ_arr[p_ids_all]
            has_nxt = nxt_ids >= 0
            if has_nxt.any():
                inv_pos[c_ids] = np.arange(len(c_ids), dtype=np.int32)
                p_loc_h = np.nonzero(has_nxt)[0]
                ci_h = inv_pos[nxt_ids[p_loc_h]]
                valid = ci_h >= 0
                if valid.any():
                    p_loc_v = p_loc_h[valid]
                    ci_v = ci_h[valid]
                    r_new = np.minimum(p_run[p_loc_v] + 1, 8)
                    cand_cost = p_cost[p_loc_v] + CONT_REWARD_ARR[r_new] + e_t[ci_v]
                    better = cand_cost < best_cost[ci_v]
                    if better.any():
                        ci_b = ci_v[better]
                        best_cost[ci_b] = cand_cost[better]
                        best_bp[ci_b] = p_loc_v[better]
                        best_run[ci_b] = r_new[better]
                inv_pos[c_ids] = -1

            dp_cost.append(best_cost)
            dp_run.append(best_run)
            dp_bp.append(best_bp)

        # Backtrack optimal path
        cur_local = int(np.argmin(dp_cost[-1]))
        end_run = int(dp_run[-1][cur_local])
        chosen_ids = [0] * L
        for t in range(L - 1, -1, -1):
            chosen_ids[t] = int(entries[t]["ids"][cur_local])
            cur_local = int(dp_bp[t][cur_local])
        return chosen_ids, end_run, step_rungs

    def _trailing_run(ids: list[int], anchor_idx: int | None, anchor_run: int) -> int:
        if not ids:
            return anchor_run
        r_cnt = 1
        for k in range(len(ids) - 1, 0, -1):
            if succ.get(ids[k - 1]) == ids[k]:
                r_cnt += 1
            else:
                break
        if r_cnt == len(ids) and anchor_idx is not None and succ.get(anchor_idx) == ids[0]:
            r_cnt += anchor_run
        return min(r_cnt, 8)

    used_arr = np.zeros(cat["n_keys"], dtype=np.int32)
    saved_bars: dict[object, tuple[list[int], int, list[str]]] = {}
    plan_ids: list[int] = []
    prev_idx: int | None = None
    prev_run = 0
    prev_lg, prev_sd = "stand", None

    for b, bar in zip(bars, routine):
        key = section_of.get(b)
        if key in saved_bars:
            saved_ids, saved_run, saved_rungs = saved_bars[key]
            if (
                all_c[saved_ids[0]]["lg0"] == prev_lg
                and (prev_sd not in ("L", "R") or all_c[saved_ids[0]]["s0"] == prev_sd)
                and all(
                    all_c[cid]["lg1"] == c.get("leg", "stand")
                    and (c.get("leg_side") not in ("L", "R") or all_c[cid]["s1"] == c.get("leg_side"))
                    and all_c[cid]["has_flight"] == bool(c.get("jump", False))
                    for cid, c in zip(saved_ids, bar)
                )
            ):
                plan_ids.extend(saved_ids)
                for cid in saved_ids:
                    used_arr[key_id_arr[cid]] += 1
                rung_counts.update(saved_rungs)
                prev_idx = saved_ids[-1]
                prev_run = saved_run
                prev_lg = all_c[prev_idx]["lg1"]
                prev_sd = all_c[prev_idx]["s1"]
                continue

        # Solve this 8-count bar; if an R5 fallback alters lg1 mid-bar, re-plan the remaining steps from
        # the new prev leg (and demote an incomplete 4-count kneel half to stand so MIN_KNEEL_BLOCK holds).
        prefix_ids: list[int] = []
        prefix_rungs: list[str] = []
        prefix_end_idx = prev_idx
        prefix_end_run = prev_run
        prefix_lg, prefix_sd = prev_lg, prev_sd
        start_i = 0
        bar_ids: list[int] = []
        bar_rungs: list[str] = []
        bar_end_run = 1

        for _ in range(len(bar) + 4):
            specs: list[tuple[str, str | None, str, str | None, bool]] = []
            p_lg, p_sd = prefix_lg, prefix_sd
            first_r5: int | None = None
            for k_sp, c in enumerate(bar[start_i:]):
                lg1 = c.get("leg", "stand")
                s1 = c.get("leg_side")
                jp = bool(c.get("jump", False))
                if first_r5 is None and not by_trans_idx.get((p_lg, lg1)):
                    first_r5 = k_sp
                specs.append((p_lg, p_sd, lg1, s1, jp))
                p_lg, p_sd = lg1, s1

            if first_r5 is None:
                sub_ids, sub_end_run, sub_rungs = _solve_chain_dp(prefix_end_idx, prefix_end_run, specs, used_arr)
                bar_ids = prefix_ids + sub_ids
                bar_rungs = prefix_rungs + sub_rungs
                bar_end_run = sub_end_run
                break

            bad_i = start_i + first_r5
            half_a = (bad_i // 4) * 4
            half_b = min(half_a + 4, len(bar))
            if bar[bad_i].get("leg") == "kneel" or any(c.get("leg") == "kneel" for c in bar[half_a:half_b]):
                # Cannot complete this kneel block: demote the entire 4-count half to stand and re-plan from half_a
                if half_a > start_i:
                    pre_ids, _, pre_rungs = _solve_chain_dp(prefix_end_idx, prefix_end_run, specs[: half_a - start_i], used_arr)
                    prefix_ids = prefix_ids + pre_ids
                    prefix_rungs = prefix_rungs + pre_rungs
                else:
                    prefix_ids = prefix_ids[:half_a]
                    prefix_rungs = prefix_rungs[:half_a]
                for k in range(half_a, half_b):
                    bar[k]["leg"] = "stand"
                    bar[k]["leg_side"] = None
                    bar[k]["jump"] = False
                start_i = half_a
                if start_i == 0:
                    prefix_end_idx, prefix_end_run = prev_idx, prev_run
                    prefix_lg, prefix_sd = prev_lg, prev_sd
                else:
                    prefix_end_idx = prefix_ids[-1]
                    prefix_end_run = _trailing_run(prefix_ids, prev_idx, prev_run)
                    prefix_lg = all_c[prefix_end_idx]["lg1"]
                    prefix_sd = all_c[prefix_end_idx]["s1"]
                continue

            # Non-kneel R5 fallback at bad_i: solve only through bad_i (recording R5), then re-plan bar[bad_i + 1 :]
            sub_ids, sub_end_run, sub_rungs = _solve_chain_dp(prefix_end_idx, prefix_end_run, specs[: first_r5 + 1], used_arr)
            chosen_bad = all_c[sub_ids[-1]]
            bar[bad_i]["leg"] = chosen_bad["lg1"]
            bar[bad_i]["leg_side"] = chosen_bad["s1"]
            if bar[bad_i].get("jump") and not chosen_bad["has_flight"]:
                bar[bad_i]["jump"] = False
            prefix_ids = prefix_ids + sub_ids
            prefix_rungs = prefix_rungs + sub_rungs
            start_i = bad_i + 1
            prefix_end_idx = prefix_ids[-1]
            prefix_end_run = sub_end_run
            prefix_lg = chosen_bad["lg1"]
            prefix_sd = chosen_bad["s1"]
            if start_i >= len(bar):
                bar_ids = prefix_ids
                bar_rungs = prefix_rungs
                bar_end_run = prefix_end_run
                break

        rung_counts.update(bar_rungs)
        prev_run = bar_end_run

        # Keep written notation in sync if a fallback relaxed jump/side/leg
        for cid, c in zip(bar_ids, bar):
            chosen = all_c[cid]
            used_arr[key_id_arr[cid]] += 1
            lg1 = c.get("leg", "stand")
            s1 = c.get("leg_side")
            jp = bool(c.get("jump", False))
            if chosen["lg1"] != lg1:
                c["leg"] = chosen["lg1"]
                c["leg_side"] = chosen["s1"]
                lg1, s1 = chosen["lg1"], chosen["s1"]
            elif s1 in ("L", "R") and chosen["s1"] != s1:
                c["leg_side"] = chosen["s1"]
                s1 = chosen["s1"]
            if jp and not chosen["has_flight"]:
                c["jump"] = False
            prev_lg, prev_sd = lg1, s1

        prev_idx = bar_ids[-1]
        if key is not None and key not in saved_bars:
            saved_bars[key] = (list(bar_ids), prev_run, list(bar_rungs))
        plan_ids.extend(bar_ids)

    # Trailing count (beat_t[-2] -> beat_t[-1]) holds/returns cleanly after the final written count
    end_lg = prev_lg if prev_lg == "kneel" else "stand"
    trail_ids, _, trail_rungs = _solve_chain_dp(
        prev_idx, prev_run, [(prev_lg, prev_sd, end_lg, prev_sd if end_lg == "kneel" else None, False)], used_arr,
    )
    rung_counts.update(trail_rungs)
    plan_ids.extend(trail_ids)
    plan = [all_c[i] for i in plan_ids]

    if stats is not None:
        stats["rungs"] = dict(rung_counts)
        stats["n_clean_pool"] = n_clean
        stats["n_catalog_with_mirrors"] = n_all
    return plan


def _contiguous_yaw_offsets(clip_plan: list[dict]) -> np.ndarray:
    """Per-clip horizontal yaw offset (rad) unifying every contiguous dancer run to one median facing."""
    n_clips = len(clip_plan)
    dth_per_clip = np.zeros(n_clips, dtype=float)
    run_a = 0
    while run_a < n_clips:
        run_b = run_a + 1
        while run_b < n_clips and _clips_contiguous(clip_plan[run_b - 1], clip_plan[run_b]):
            run_b += 1
        if run_b - run_a > 1 and all("th_med" in clip_plan[k] for k in range(run_a, run_b)):
            ths_run = np.unwrap([float(clip_plan[k]["th_med"]) for k in range(run_a, run_b)])
            th_run = float(np.median(ths_run))
            for idx_k, k in enumerate(range(run_a, run_b)):
                dth_per_clip[k] = th_run - float(ths_run[idx_k])
        run_a = run_b
    return dth_per_clip


def lower_body_from_clips(
    clip_plan: list[dict],
    want_jumps: list[bool],
    beat_t: np.ndarray,
    t_out: np.ndarray,
    travel_mask: list[bool] | None = None,
    dth_override: np.ndarray | None = None,
) -> tuple[np.ndarray, np.ndarray, np.ndarray, np.ndarray]:
    """Assemble (J, G0, B0, air_out) over t_out from the chosen real 1-count lower-body clips.

    clip_plan[i] lands on beat_t[i] (transitions over [beat_t[i-1], beat_t[i]]; clip_plan[0] leads into
    beat_t[0] over [beat_t[0] - dt0, beat_t[0]]). Contiguous clips from the same dancer join seamlessly;
    spliced clips crossfade over LEG_JOIN_S around the beat (quaternions for root rotation). When
    `travel_mask` marks travel counts, non-contiguous crossfades at static<->travel boundaries are kept
    strictly on the travel side of the seam so unused static-slot clips never leak stance shrinkage into
    the static entry/exit frames audited around a travel window.
    """
    from scipy.spatial.transform import Rotation as Rot

    from avatar import GLOBAL_ROT_ORDER, interp_global_rot
    from mhr_fit import CAM_TO_MODEL

    n_clips = len(clip_plan)
    assert n_clips == len(beat_t), f"clip_plan ({n_clips}) must match beat_t ({len(beat_t)})"
    dt0 = float(beat_t[1] - beat_t[0])
    starts = np.concatenate([[beat_t[0] - dt0], beat_t[:-1]])
    ends = beat_t

    contiguous = [False] * n_clips
    for i in range(1, n_clips):
        contiguous[i] = _clips_contiguous(clip_plan[i - 1], clip_plan[i])

    # Unify horizontal facing alignment across every contiguous dancer run so adjacent clips from the same
    # dancer share one common yaw (eliminates artificial 1-frame yaw snaps from per-clip th_med differences).
    cam_up = np.array([0.0, -1.0, 0.0])
    mod_up = cam_up * CAM_TO_MODEL
    dth_per_clip = (
        np.asarray(dth_override, dtype=float)
        if dth_override is not None
        else _contiguous_yaw_offsets(clip_plan)
    )

    # Precompute boundary fade-in weight s_bound[k] in [0, 1] for each join k=1..n_clips-1 at starts[k],
    # so clip k uses w_lo = s_bound[k] and clip k-1 uses w_hi = 1 - s_bound[k] (always summing to 1).
    dt_pad = 1.0 / OUT_FPS + 1e-4
    if travel_mask is not None and len(travel_mask) != n_clips:
        raise ValueError(f"travel_mask length {len(travel_mask)} != n_clips {n_clips}")
    tmask = [bool(x) for x in travel_mask] if travel_mask is not None else None
    s_bound: list[np.ndarray | None] = [None] * n_clips
    for k in range(1, n_clips):
        tk = float(starts[k])
        if contiguous[k]:
            s_bound[k] = (t_out >= tk).astype(float)
        elif tmask is not None and (not tmask[k - 1]) and tmask[k]:
            # Static -> Travel: fade strictly inside the travel count (after fi0) so static entry stays pure
            fade = min(LEG_JOIN_S, 0.45 * max(float(ends[k] - tk) - dt_pad, 1e-3))
            u = np.clip((t_out - (tk + dt_pad)) / max(fade, 1e-6), 0.0, 1.0)
            s_bound[k] = u * u * (3.0 - 2.0 * u)
        elif tmask is not None and tmask[k - 1] and (not tmask[k]):
            # Travel -> Static: finish fade strictly inside the travel count (before fi1 - 1) so static exit stays pure
            fade = min(LEG_JOIN_S, 0.45 * max(float(tk - starts[k - 1]) - dt_pad, 1e-3))
            u = np.clip((t_out - (tk - dt_pad - fade)) / max(fade, 1e-6), 0.0, 1.0)
            s_bound[k] = u * u * (3.0 - 2.0 * u)
        else:
            u = np.clip(0.5 - (tk - t_out) / (2.0 * LEG_JOIN_S), 0.0, 1.0)
            s_bound[k] = u * u * (3.0 - 2.0 * u)

    J = np.zeros((len(t_out), 25, 3))
    Q = np.zeros((len(t_out), 4))
    B = np.zeros((len(t_out), 133))
    W = np.zeros(len(t_out))
    air_out = np.zeros(len(t_out), bool)

    for i, c in enumerate(clip_plan):
        ta, tb = float(starts[i]), float(ends[i])
        n_fr = len(c["k"])
        x = (t_out - ta) / max(tb - ta, 1e-6) * (n_fr - 1)
        w_lo = np.ones(len(t_out)) if i == 0 else s_bound[i]
        w_hi = np.ones(len(t_out)) if i == n_clips - 1 else (1.0 - s_bound[i + 1])
        w = np.minimum(w_lo, w_hi)
        sel = w > 0
        if not sel.any():
            continue
        xs = x[sel]
        kj = sample(c["k"], xs)
        rot_g = Rot.from_euler(GLOBAL_ROT_ORDER, interp_global_rot(c["g"], xs))
        dth = float(dth_per_clip[i])
        if abs(dth) > 1e-6:
            kj = Rot.from_rotvec(cam_up * dth).apply(kj.reshape(-1, 3)).reshape(kj.shape)
            rot_g = Rot.from_rotvec(mod_up * dth) * rot_g
        rxz = c.get("root_xz")
        if rxz is not None:
            kj = kj.copy()
            kj[..., 0] += float(rxz[0])
            kj[..., 2] += float(rxz[1])
        J[sel] += w[sel, None, None] * kj
        q = rot_g.as_quat()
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
                xs_in = x[in_seg]
                lo_i = np.clip(np.floor(xs_in).astype(int), 0, n_fr - 1)
                hi_i = np.clip(np.ceil(xs_in).astype(int), 0, n_fr - 1)
                seg_air = c["air"][lo_i] | c["air"][hi_i]
                if not seg_air.any():
                    for ai in np.nonzero(c["air"])[0]:
                        seg_air[int(np.argmin(np.abs(xs_in - ai)))] = True
                air_out[in_seg] |= seg_air

    W = np.maximum(W, 1e-6)
    J = J / W[:, None, None]
    G = Rot.from_quat(Q / np.linalg.norm(Q, axis=1, keepdims=True)).as_euler(GLOBAL_ROT_ORDER)
    return J, G, B / W[:, None], air_out


def _interp_isolated_mhr_gaps(
    g: np.ndarray, b: np.ndarray, good_mask: np.ndarray, max_gap: int = 1,
) -> tuple[np.ndarray, np.ndarray]:
    """Fill contiguous interior gaps of length `<= max_gap` in `(g, b)` using quaternion slerp on `g` and linear interp on `b`."""
    from scipy.spatial.transform import Rotation as Rot
    from scipy.spatial.transform import Slerp

    from avatar import GLOBAL_ROT_ORDER

    g_out = g.astype(np.float32).copy()
    b_out = b.astype(np.float32).copy()
    if max_gap <= 0:
        return g_out, b_out
    good = np.asarray(good_mask, dtype=bool)
    n = len(good)
    f = 0
    while f < n:
        if good[f]:
            f += 1
            continue
        hi = f
        while hi < n and not good[hi]:
            hi += 1
        run_len = hi - f
        if 0 < run_len <= max_gap and f > 0 and hi < n and good[f - 1] and good[hi]:
            t_vals = (np.arange(f, hi, dtype=np.float64) - (f - 1)) / float(hi - (f - 1))
            b_out[f:hi] = (
                b_out[f - 1][None] * (1.0 - t_vals[:, None]) + b_out[hi][None] * t_vals[:, None]
            ).astype(np.float32)
            rots = Rot.from_euler(GLOBAL_ROT_ORDER, np.stack([g_out[f - 1], g_out[hi]], axis=0))
            g_out[f:hi] = Slerp([0.0, 1.0], rots)(t_vals).as_euler(GLOBAL_ROT_ORDER).astype(np.float32)
        f = hi
    return g_out, b_out


def _mirror_span_arrays(
    k: np.ndarray, g: np.ndarray, b: np.ndarray,
) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """L <-> R mirror an entire contiguous phrase span `(k, g, b)` in canonical front-facing coordinates."""
    from scipy.spatial.transform import Rotation as Rot

    from avatar import GLOBAL_ROT_ORDER
    from generate import mirror_pose

    k_m = mirror_pose(k)
    R = Rot.from_euler(GLOBAL_ROT_ORDER, g).as_matrix()
    R_m = np.einsum("ij,fjk,kl->fil", _REFLECT_X, R, _REFLECT_X)
    g_m = Rot.from_matrix(R_m).as_euler(GLOBAL_ROT_ORDER).astype(np.float32)
    b_m = b.copy()
    b_m[:, list(_MHR_MIRROR_NEG)] *= -1.0
    for i, j in _MHR_MIRROR_SWAPS:
        b_m[:, i], b_m[:, j] = b[:, j].copy(), b[:, i].copy()
    return k_m, g_m, b_m


def _pick_filler_clip(
    leg_clips: list[dict],
    lg0: str,
    lg1: str,
    prev_end_feat: np.ndarray | None = None,
    rng=None,
) -> dict:
    """Pick a clean 1-count static filler clip (subject to `check_real_stand`) matching `lg0 -> lg1`."""
    pool = [c for c in leg_clips if c.get("stand_ok", True) and c["lg0"] == lg0 and c["lg1"] == lg1 and not c["has_flight"]]
    if not pool:
        pool = [c for c in leg_clips if c.get("stand_ok", True) and c["lg1"] == lg1 and not c["has_flight"]]
    if not pool:
        pool = [c for c in leg_clips if c["lg1"] == "stand" and not c["has_flight"]] or list(leg_clips)
    if prev_end_feat is not None:
        pool.sort(key=lambda c: float(np.linalg.norm(c["f_start"] - prev_end_feat)) - 0.1 * float(c.get("clarity", 0.0)))
        return dict(pool[0], th_med=0.0)
    idx = int(rng.integers(min(5, len(pool)))) if rng is not None else 0
    pool.sort(key=lambda c: -float(c.get("clarity", 0.0)))
    return dict(pool[idx], th_med=0.0)


ROOT_ALIGN_SOFT_M = 0.25  # beyond this, a grounded join pulls the phrase-root offset back towards 0 ...
ROOT_PULL_GROUND_M = 0.03  # ... by at most this much (a <=3 cm support-foot nudge spread over the crossfade)
ROOT_PULL_AIR_M = 0.08  # both sides airborne: nothing is planted, recentre by up to this much per join
ROOT_ALIGN_HARD_M = 0.35  # never let the offset exceed this (matches `_anchor_feet` max_xz)


def _shrink_xz(r: np.ndarray, step: float) -> np.ndarray:
    """Move a 2-vector towards 0 by at most `step` (never past 0)."""
    nrm = float(np.linalg.norm(r))
    return r * max(0.0, 1.0 - step / nrm) if nrm > 1e-9 else r


def _align_phrase_roots_xz(
    clip_plan: list[dict],
    want_jumps: list[bool],
    travel_mask: list[bool],
) -> None:
    """Assign a per-clip horizontal `root_xz` (cam coords) so each non-contiguous 1-count join translates
    clip B by the shared support-foot offset at the join, keeping the planted support foot put across the
    crossfade while leaving every clip's hip-centred `k` untouched.

    The offset `cur_r` is carried through travel half-bars and their static fillers (members who do not move
    in a formation change play the static track, so it must stay continuous there too) and never snaps to 0:
    it recentres by at most `ROOT_PULL_AIR_M` at airborne joins and `ROOT_PULL_GROUND_M` at grounded joins
    once beyond `ROOT_ALIGN_SOFT_M`, and is clipped at `ROOT_ALIGN_HARD_M`. `travel_mask` is accepted for
    call-site symmetry with `lower_body_from_clips`; the alignment itself treats every join the same way.
    """
    from geom3d import L_ANK, R_ANK

    del travel_mask
    cur_r = np.zeros(2, dtype=np.float64)
    for i in range(len(clip_plan)):
        if i == 0 or _clips_contiguous(clip_plan[i - 1], clip_plan[i]):
            clip_plan[i]["root_xz"] = (float(cur_r[0]), float(cur_r[1]))
            continue

        kA = clip_plan[i - 1]["k"][-1]
        kB = clip_plan[i]["k"][0]
        airA = bool(clip_plan[i - 1]["air"][-1]) and bool(want_jumps[i - 1])
        airB = bool(clip_plan[i]["air"][0]) and bool(want_jumps[i])
        fyA = max(float(kA[L_ANK, 1]), float(kA[R_ANK, 1]))
        gLA = (not airA) and ((fyA - float(kA[L_ANK, 1])) <= GROUND_H_M)
        gRA = (not airA) and ((fyA - float(kA[R_ANK, 1])) <= GROUND_H_M)
        fyB = max(float(kB[L_ANK, 1]), float(kB[R_ANK, 1]))
        gLB = (not airB) and ((fyB - float(kB[L_ANK, 1])) <= GROUND_H_M)
        gRB = (not airB) and ((fyB - float(kB[R_ANK, 1])) <= GROUND_H_M)

        dL = kA[L_ANK, [0, 2]].astype(np.float64) + cur_r - kB[L_ANK, [0, 2]].astype(np.float64)
        dR = kA[R_ANK, [0, 2]].astype(np.float64) + cur_r - kB[R_ANK, [0, 2]].astype(np.float64)
        has_A = bool(gLA or gRA)
        has_B = bool(gLB or gRB)
        if not has_A and not has_B:
            cur_r = _shrink_xz(cur_r, ROOT_PULL_AIR_M)
        else:
            if not has_A or not has_B:
                # one side airborne: pin whichever foot (feet) the grounded side stands on
                sL, sR = bool(gLA or gLB), bool(gRA or gRB)
            else:
                sL, sR = bool(gLA and gLB), bool(gRA and gRB)
                if not (sL or sR):
                    sL = sR = True
            cur_r = 0.5 * (dL + dR) if (sL and sR) else (dL if sL else dR)
            excess = float(np.linalg.norm(cur_r)) - ROOT_ALIGN_SOFT_M
            if excess > 0.0:
                cur_r = _shrink_xz(cur_r, min(excess, ROOT_PULL_GROUND_M))
        nrm = float(np.linalg.norm(cur_r))
        if nrm > ROOT_ALIGN_HARD_M:
            cur_r = cur_r * (ROOT_ALIGN_HARD_M / nrm)
        clip_plan[i]["root_xz"] = (float(cur_r[0]), float(cur_r[1]))


def lower_body_from_phrases(
    routine: list[list[dict]],
    leg_clips: list[dict],
    beat_t: np.ndarray,
    t_out: np.ndarray,
    travel_mask: list[bool] | None = None,
    rng=None,
) -> tuple[np.ndarray, np.ndarray, np.ndarray, np.ndarray, list[dict]]:
    """Load real contiguous 4-count whole-body phrases for in-place half-bars and assemble `(J, G0, B0, air_out, clip_plan)`.

    - Inside each chosen 4-count phrase, loads the original contiguous frames `[f_prev..f4]` directly
      WITHOUT `check_real_stand`, preserving wide steps, landing knee bends, weight shifts, torso lean/twist,
      and pelvis turns.
    - Applies ONE frontal offset per 4-count phrase (anchored to the source dancer's window frontal facing,
      clamping only extreme >35 deg diagonal bias) instead of per-count `th_med`, so internal pelvis rotation
      and torso lean survive intact.
    - Crossfades ONLY at half-bar boundaries (zero internal crossfade inside each 4-count phrase), and keeps
      `check_real_stand` static fillers + one-sided `travel_mask` seams for travel half-bars and the trailing hold.
    """
    import re

    from scipy.spatial.transform import Rotation as Rot

    import basics
    import phrases as ph
    from avatar import GLOBAL_ROT_ORDER
    from generate2 import flight_frames
    from mhr_fit import CAM_TO_MODEL, member_params
    from motion_units import foot_tracks
    from notation import smooth_track, source_row
    from pilot_eval import load_session
    from sheet_export import stitch_2d_keypoints

    cam_up = np.array([0.0, -1.0, 0.0], dtype=float)
    flat_routine = [c for bar in routine for c in bar]
    n_counts = len(flat_routine)
    assert len(beat_t) == n_counts + 1, f"beat_t ({len(beat_t)}) must equal routine counts + 1 ({n_counts + 1})"

    # Session and member caches (each referenced window/member loads at most once)
    sess_cache: dict[str, dict] = {}
    mem_cache: dict[tuple[str, int], dict] = {}
    vid2alias = ph._alias_by_vid() if (media_root() / "corpus" / "private" / "aliases.tsv").exists() else {}

    def _get_session(wid: str, src_kind: str) -> dict:
        if wid not in sess_cache:
            if src_kind == "base":
                row = source_row(wid)
                model_name = row["model"]
                audio_p = str(media_root() / row["audio"].replace("\\", os.sep))
                n_mem = row["members"]
            else:
                vid = re.sub(r"_\d+-\d+(?:_f\d+(?:\.\d+)?)?$", "", wid)
                al = vid2alias.get(vid)
                doc = basics.analysis(al) if al else None
                n_mem = doc.get("dancers") if (doc and isinstance(doc.get("dancers"), int)) else None
                model_name = "sam3d-body-fast+stab"
                audio_p = str(work_root() / "audio" / f"{vid}.json")
            S = load_session(wid, model_name, audio_p, n_mem)
            fps = float(S["fps"])
            _, lvl_cam, lvl_mod = ph.level_session_rotations(S)
            k2 = stitch_2d_keypoints(S, model_name)
            feet_all = [foot_tracks(k2[:, mm], S["k3"][:, mm], fps) for mm in range(S["M"])]
            air_all = [flight_frames(f, fps) for f in feet_all]
            sess_cache[wid] = {
                "S": S, "fps": fps, "model_name": model_name,
                "lvl_cam": lvl_cam, "lvl_mod": lvl_mod, "air_all": air_all,
            }
        return sess_cache[wid]

    def _get_member(wid: str, src_kind: str, m: int, max_gap: int = 1) -> dict:
        key = (wid, m, max_gap)
        if key not in mem_cache:
            sc = _get_session(wid, src_kind)
            S = sc["S"]
            g, b, valid = member_params(S, m, sc["model_name"])
            k_raw = S["k3"][:, m]
            plaus_raw = _lower_plausible(k_raw)
            good_raw = valid & plaus_raw & (~np.isnan(k_raw[:, 5:17]).any((1, 2)))
            g_clean, b_clean = _interp_isolated_mhr_gaps(g, b, good_raw, max_gap=max_gap)
            k_use = ph.fill_k3_gaps(k_raw, good_raw, max_gap=max_gap)
            k_sm = smooth_track(k_use)
            k_lvl = ph.level_keypoints(k_sm, sc["lvl_cam"])
            # Window-wide circular-median frontal facing offset for this member (immune to turns/gaps)
            th_win = ph.window_front_turn(k_lvl, good_raw, up=cam_up)
            mem_cache[key] = {
                "k_lvl": k_lvl, "g": g_clean, "b": b_clean,
                "air": sc["air_all"][m], "th_win": th_win,
                "fps": sc["fps"], "lvl_mod": sc["lvl_mod"],
            }
        return mem_cache[key]

    clip_plan: list[dict] = []
    for h0 in range(0, n_counts, 4):
        half_c = flat_routine[h0 : h0 + 4]
        prefs = [c.get("phrase_ref") for c in half_c]
        is_tr_half = any(bool(c.get("travel", False)) for c in half_c)
        same_phrase = (
            len(half_c) == 4
            and (not is_tr_half)
            and all(pr is not None for pr in prefs)
            and len({(pr["wid"], pr["member"], tuple(pr["frames"]), bool(pr["mirrored"])) for pr in prefs}) == 1
        )
        if same_phrase:
            pr0 = prefs[0]
            wid = pr0["wid"]
            src_kind = pr0.get("source", "base")
            m = int(pr0["member"]) - 1
            frames = [int(f) for f in pr0["frames"]]  # [f_prev, f1, f2, f3, f4]
            mirrored = bool(pr0.get("mirrored", False))
            # Gap-filling setting used when the catalogue was extracted (longest run, not the total filled)
            req_gap = max(1, int(pr0.get("max_gap", 1)))
            mc = _get_member(wid, src_kind, m, max_gap=req_gap)

            f_start_span, f_end_span = frames[0], frames[-1]
            span = slice(f_start_span, f_end_span + 1)
            k_span = mc["k_lvl"][span]
            g_rot = mc["lvl_mod"] * Rot.from_euler(GLOBAL_ROT_ORDER, mc["g"][span])
            b_span = mc["b"][span].astype(np.float32).copy()
            air_span = mc["air"][span].astype(bool).copy()

            # One frontal offset per 4-count phrase (anchored to circular-median window front, preserving diagonal <= 35 deg)
            th_phrase = ph.circular_median_angle([facing_turn(k_span[j], cam_up) for j in range(len(k_span))])
            th_win = float(mc["th_win"])
            diff = (th_phrase - th_win + np.pi) % (2.0 * np.pi) - np.pi
            max_diag = float(np.radians(35.0))
            th_off = th_win + (diff - float(np.sign(diff)) * max_diag) if abs(diff) > max_diag else th_win
            th_off = float((th_off + np.pi) % (2.0 * np.pi) - np.pi)

            turn_c = Rot.from_rotvec(cam_up * th_off)
            turn_m = Rot.from_rotvec((cam_up * CAM_TO_MODEL) * th_off)
            k_al_span = turn_c.apply(k_span.reshape(-1, 3)).reshape(k_span.shape)
            k_al_span = k_al_span - 0.5 * (k_al_span[:, L_HIP : L_HIP + 1] + k_al_span[:, R_HIP : R_HIP + 1])
            g_al_span = (turn_m * g_rot).as_euler(GLOBAL_ROT_ORDER).astype(np.float32)

            if mirrored:
                k_al_span, g_al_span, b_span = _mirror_span_arrays(k_al_span, g_al_span, b_span)

            # Slice into 4 contiguous 1-count clip entries sharing exact boundary frames (0 internal crossfade)
            for k_i in range(4):
                fa, fb = frames[k_i], frames[k_i + 1]
                ra, rb = fa - f_start_span, fb - f_start_span
                k_sub = k_al_span[ra : rb + 1].copy()
                g_sub = g_al_span[ra : rb + 1].copy()
                b_sub = b_span[ra : rb + 1].copy()
                air_sub = air_span[ra : rb + 1].copy()
                has_flight = bool(air_sub[1:-1].any()) if len(air_sub) > 2 else bool(air_sub.any())
                c_rec = half_c[k_i]
                prev_lg = half_c[k_i - 1].get("leg", "stand") if k_i > 0 else (clip_plan[-1]["lg1"] if clip_plan else "stand")
                prev_sd = half_c[k_i - 1].get("leg_side") if k_i > 0 else (clip_plan[-1]["s1"] if clip_plan else None)
                bkin = _clip_boundary_kinematics(k_sub, g_sub, air_sub, mc["fps"])
                clip_plan.append({
                    "wid": wid,
                    "m": m,
                    "f0": fa,
                    "f1": fb,
                    "fps": mc["fps"],
                    "source": src_kind,
                    "lg0": prev_lg,
                    "s0": prev_sd,
                    "lg1": c_rec.get("leg", "stand"),
                    "s1": c_rec.get("leg_side"),
                    "has_flight": has_flight,
                    "mirrored": mirrored,
                    "reversed": False,
                    "stand_ok": True,
                    "k": k_sub,
                    "g": g_sub,
                    "b": b_sub,
                    "air": air_sub,
                    "th_med": 0.0,
                    "f_start": _lower_feat(k_sub, 0),
                    "f_end": _lower_feat(k_sub, -1),
                    **bkin,
                    "clarity": 1.0,
                })
        else:
            # Travel half-bar or static filler: keep `check_real_stand`-verified 1-count clips
            for c_rec in half_c:
                prev_end = clip_plan[-1]["f_end"] if clip_plan else None
                prev_lg = clip_plan[-1]["lg1"] if clip_plan else "stand"
                lg1 = c_rec.get("leg", "stand")
                clip_plan.append(_pick_filler_clip(leg_clips, prev_lg, lg1, prev_end_feat=prev_end, rng=rng))

    # Trailing hold clip (beat_t[-2] -> beat_t[-1]) matching final leg state cleanly
    last_c = clip_plan[-1]
    end_lg = last_c["lg1"] if last_c["lg1"] == "kneel" else "stand"
    clip_plan.append(_pick_filler_clip(leg_clips, last_c["lg1"], end_lg, prev_end_feat=last_c["f_end"], rng=rng))

    want_jumps = [bool(c.get("jump", False)) for c in flat_routine] + [False]
    if travel_mask is None:
        t_mask = [bool(c.get("travel", False)) for c in flat_routine] + [False]
    else:
        t_mask = list(travel_mask)
    _align_phrase_roots_xz(clip_plan, want_jumps, t_mask)
    J, G0, B0, air_out = lower_body_from_clips(
        clip_plan, want_jumps, beat_t, t_out,
        travel_mask=t_mask, dth_override=np.zeros(len(clip_plan), dtype=float),
    )
    return J, G0, B0, air_out, clip_plan


def _anchor_feet(
    verts: np.ndarray,
    kp: np.ndarray,
    air: np.ndarray,
    max_xz: float = 0.35,
    ground_h: float = GROUND_H_M,
    max_step: float = 0.06,
    sym_step: float = 0.033,
    recenter_step: float = 0.012,
    track: np.ndarray | None = None,
) -> np.ndarray:
    """Shift the body horizontally so the more stationary planted foot stays pinned while grounded, keeping the
    other foot's relative motion on wide steps/lunges.

    - Symmetric splits (both feet planted and moving apart/together at similar speed, e.g. a Y step or a squat
      jump landing) keep the pelvis centred instead of pinning one foot (which would double the other foot's speed).
    - The pinned foot only switches with a 5 mm/frame hysteresis.
    - Per-frame foot moves above `max_step` (~1.8 m/s at 30 fps) are treated as splice seams, not steps.
    - While airborne, on seams, or with no foot planted, the offset relaxes towards 0 at a capped speed
      (`recenter_step` m/frame), never with a proportional snap; the offset is clamped to `max_xz`.
    - `track` must be the same keypoints `place()` used for its slow hip track (default `kp`).
    """
    from scipy.ndimage import uniform_filter1d

    from run_pose import G_MAP
    trk = kp if track is None else track
    hip = (trk[:, 9] + trk[:, 10]) / 2
    slow = uniform_filter1d(hip, size=31, axis=0, mode="nearest")
    la = kp[:, G_MAP[15]] - slow
    ra = kp[:, G_MAP[16]] - slow
    fy = np.minimum(la[:, 1], ra[:, 1])
    gL = (~air) & ((la[:, 1] - fy) <= ground_h)
    gR = (~air) & ((ra[:, 1] - fy) <= ground_h)
    off = np.zeros((len(verts), 2), np.float32)
    pinned: str | None = None

    def _relax(prev: np.ndarray) -> np.ndarray:
        nrm = float(np.linalg.norm(prev))
        return prev * max(0.0, 1.0 - recenter_step / nrm) if nrm > 1e-6 else prev

    for f in range(1, len(verts)):
        stay_L = bool(gL[f] and gL[f - 1])
        stay_R = bool(gR[f] and gR[f - 1])
        if air[f] or air[f - 1] or not (stay_L or stay_R):
            off[f], pinned = _relax(off[f - 1]), None
            continue
        dL = np.array([la[f, 0] - la[f - 1, 0], la[f, 2] - la[f - 1, 2]], np.float32)
        dR = np.array([ra[f, 0] - ra[f - 1, 0], ra[f, 2] - ra[f - 1, 2]], np.float32)
        if stay_L and stay_R:
            sL = float(np.linalg.norm(dL))
            sR = float(np.linalg.norm(dR))
            if min(sL, sR) > sym_step and float(np.dot(dL, dR)) < 0.0 and min(sL, sR) >= 0.60 * max(sL, sR):
                dxz = 0.5 * (dL + dR)
                if float(np.linalg.norm(dxz)) > max_step:
                    off[f], pinned = _relax(off[f - 1]), None
                    continue
                off[f], pinned = np.clip(_relax(off[f - 1] - dxz), -max_xz, max_xz), None
                continue
            if not ((pinned == "L" and sL <= sR + 0.005) or (pinned == "R" and sR <= sL + 0.005)):
                pinned = "L" if sL <= sR else "R"
            dxz = dL if pinned == "L" else dR
        else:
            pinned, dxz = ("L", dL) if stay_L else ("R", dR)
        if float(np.linalg.norm(dxz)) > max_step:
            off[f], pinned = _relax(off[f - 1]), None
            continue
        off[f] = np.clip(off[f - 1] - dxz, -max_xz, max_xz)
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


def measure_planted_foot_slip(kp_world: np.ndarray, air: np.ndarray, fps: float = OUT_FPS, ground_h: float = GROUND_H_M) -> dict:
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
    ground_h: float = GROUND_H_M,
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
    *,
    face_left: np.ndarray | None = None,
    min_foot_sep: float = 0.08,
    onset_delay: float = 0.0,
    phrase_first: bool = False,
) -> tuple[np.ndarray, np.ndarray, np.ndarray, np.ndarray, np.ndarray, np.ndarray, np.ndarray]:
    """Build count-synchronized alternating stepping foothold plan from static entry feet to static exit feet + delta.

    When `phrase_first=False`, preserves the exact default stepping plan (bit-identical to non-phrase-first).
    When `phrase_first=True`, enforces a no-cross guard in the member's own facing frame (`face_left`),
    keeps root displacement bounded close to the planned travel chord, locks each foot's final step to its
    exact goal, never moves a planted foot in the per-frame guard (pushing only the active swinging foot with
    a smooth bell curve that is 0 at swing start and end), and supports `onset_delay` on count 0.
    """
    T = len(t_seg)
    n_cnt = len(beat_seg) - 1
    dx, dz = float(delta_xz[0]), float(delta_xz[1])
    delta = np.array([dx, dz], np.float64)

    if not phrase_first:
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
                if l_start_y > GROUND_H_M:
                    tgt_L_y[f] = max(tgt_L_y[f], l_start_y * w0)
                    cL[f] = False
                if r_start_y > GROUND_H_M:
                    tgt_R_y[f] = max(tgt_R_y[f], r_start_y * w0)
                    cR[f] = False
            if k == n_cnt - 1 and s > swing_b:
                w1 = (s - swing_b) / (1.0 - swing_b)
                if l_end_y > GROUND_H_M:
                    tgt_L_y[f] = max(tgt_L_y[f], l_end_y * w1)
                    cL[f] = False
                if r_end_y > GROUND_H_M:
                    tgt_R_y[f] = max(tgt_R_y[f], r_end_y * w1)
                    cR[f] = False

        tgt_L_xz[0], tgt_R_xz[0] = l_start, r_start
        tgt_L_y[0], tgt_R_y[0] = max(0.0, l_start_y), max(0.0, r_start_y)
        cL[0], cR[0] = (l_start_y <= GROUND_H_M), (r_start_y <= GROUND_H_M)
        tgt_L_xz[-1], tgt_R_xz[-1] = L_goal, R_goal
        tgt_L_y[-1], tgt_R_y[-1] = max(0.0, l_end_y), max(0.0, r_end_y)
        cL[-1], cR[-1] = (l_end_y <= GROUND_H_M), (r_end_y <= GROUND_H_M)

        mid0 = 0.5 * (l_start + r_start)
        mid1 = 0.5 * (L_goal + R_goal)
        mid = 0.5 * (tgt_L_xz + tgt_R_xz)
        u_all = np.linspace(0.0, 1.0, T)
        root_xz = (mid - mid0) - np.outer(u_all, (mid1 - mid0) - delta)
        root_xz[0] = 0.0
        root_xz[-1] = delta
        return tgt_L_xz, tgt_R_xz, tgt_L_y, tgt_R_y, cL, cR, root_xz

    if face_left is not None and len(face_left) == T:
        fl = np.asarray(face_left, dtype=np.float64).copy()
        fl_n = np.maximum(np.linalg.norm(fl, axis=-1, keepdims=True), 1e-6)
        fl /= fl_n
    else:
        fl = np.zeros((T, 2), dtype=np.float64)
        fl[:, 0] = 1.0

    # If one foot starts airborne (or both are airborne with > 3 cm difference, e.g. heel kick), step with the
    # higher airborne foot first so the supporting foot stays stationary; otherwise lead with the travel-side foot.
    l_air0 = l_start_y > GROUND_H_M
    r_air0 = r_start_y > GROUND_H_M
    if l_air0 and not r_air0:
        lead = "L"
    elif r_air0 and not l_air0:
        lead = "R"
    elif l_air0 and r_air0 and abs(l_start_y - r_start_y) > 0.03:
        lead = "L" if l_start_y > r_start_y else "R"
    else:
        lead = "L" if dx > 0.04 else "R"
    trail = "R" if lead == "L" else "L"
    order = [lead if (k % 2 == 0) else trail for k in range(n_cnt)]
    n_L = sum(x == "L" for x in order)
    n_R = sum(x == "R" for x in order)

    l_st = np.asarray(l_start, dtype=np.float64)
    r_st = np.asarray(r_start, dtype=np.float64)
    L_goal = np.asarray(l_end, dtype=np.float64) + delta
    R_goal = np.asarray(r_end, dtype=np.float64) + delta

    # Use clean uncrossed anchors for intermediate footholds so rotated/kicked entry or exit poses
    # (where world L_x < R_x despite uncrossed local hips) do not pull interior front-facing steps into an X.
    fl_mid = fl[T // 2]
    sep0_loc = float(np.dot(l_st - r_st, fl[0]))
    sep1_loc = float(np.dot(L_goal - R_goal, fl[-1]))
    half_w = float(np.clip(0.5 * max(sep0_loc, sep1_loc, 0.22), 0.11, 0.16))
    mid0 = 0.5 * (l_st + r_st)
    mid1 = 0.5 * (L_goal + R_goal)
    if float(np.dot(l_st - r_st, fl_mid)) >= min_foot_sep:
        L_anc0, R_anc0 = l_st, r_st
    else:
        L_anc0, R_anc0 = mid0 + half_w * fl_mid, mid0 - half_w * fl_mid
    if float(np.dot(L_goal - R_goal, fl_mid)) >= min_foot_sep:
        L_anc1, R_anc1 = L_goal, R_goal
    else:
        L_anc1, R_anc1 = mid1 + half_w * fl_mid, mid1 - half_w * fl_mid

    # Precompute per-frame (k, s, u, in_swing) so the foothold planner knows exact double-support facing axes
    swing_a_base, swing_b_base = 0.16, 0.86
    delay0 = float(np.clip(onset_delay, 0.0, 0.20))
    frame_k = np.zeros(T, dtype=int)
    frame_s = np.zeros(T, dtype=np.float64)
    frame_u = np.zeros(T, dtype=np.float64)
    frame_swing = np.zeros(T, dtype=bool)
    for f, t in enumerate(t_seg):
        k = max(0, min(int(np.searchsorted(beat_seg, t, side="right")) - 1, n_cnt - 1))
        t0, t1 = float(beat_seg[k]), float(beat_seg[k + 1])
        s = float(np.clip((t - t0) / max(t1 - t0, 1e-6), 0.0, 1.0))
        swing_a = min(0.34, swing_a_base + delay0) if k == 0 else swing_a_base
        swing_b = min(0.90, swing_b_base + 0.3 * delay0) if k == 0 else swing_b_base
        if s <= swing_a:
            u, in_sw = 0.0, False
        elif s >= swing_b:
            u, in_sw = 1.0, False
        else:
            u_lin = (s - swing_a) / (swing_b - swing_a)
            u, in_sw = u_lin * u_lin * (3.0 - 2.0 * u_lin), True
        frame_k[f], frame_s[f], frame_u[f], frame_swing[f] = k, s, u, in_sw

    # Facing axes fl[f] during the interior double-support window holding foothold state `idx` (1..n_cnt-1)
    def _state_fls(idx: int) -> list[np.ndarray]:
        out: list[np.ndarray] = []
        for f in range(1, T - 1):
            if (frame_k[f] == idx - 1 and not frame_swing[f] and frame_u[f] >= 0.5) or (
                frame_k[f] == idx and not frame_swing[f] and frame_u[f] <= 0.5
            ):
                out.append(fl[f])
        if not out:
            bi = int(np.clip(np.searchsorted(t_seg, float(beat_seg[min(idx, n_cnt)]), side="left"), 0, T - 1))
            out.append(fl[bi])
        return out

    L_pos = [l_st.copy()]
    R_pos = [r_st.copy()]
    sL, sR = 0, 0
    step_sep_floor = max(min_foot_sep, 0.12)
    for k in range(n_cnt):
        if order[k] == "L":
            sL += 1
            is_last_L = (sL >= n_L)
            if is_last_L:
                # L will remain planted here until T-1: must land exactly on L_goal (never push off L_goal)
                next_L = L_goal.copy()
            else:
                next_L = L_anc0 + (L_anc1 - L_anc0) * (sL / max(n_L, 1))
            next_R = R_pos[-1].copy()
            if not is_last_L:
                for fl_v in _state_fls(k + 1):
                    sep_k = float(np.dot(next_L - next_R, fl_v))
                    if sep_k < step_sep_floor:
                        next_L = next_L + (step_sep_floor - sep_k) * fl_v
                # Lookahead: if step k+1 is R's final step landing at locked R_goal, keep next_L clear of R_goal too
                if k + 1 < n_cnt and order[k + 1] == "R" and (sR + 1 >= n_R):
                    for fl_v in _state_fls(k + 2):
                        sep_next = float(np.dot(next_L - R_goal, fl_v))
                        if sep_next < step_sep_floor:
                            next_L = next_L + (step_sep_floor - sep_next) * fl_v
            L_pos.append(next_L)
            R_pos.append(next_R)
        else:
            sR += 1
            is_last_R = (sR >= n_R)
            if is_last_R:
                # R will remain planted here until T-1: must land exactly on R_goal (never push off R_goal)
                next_R = R_goal.copy()
            else:
                next_R = R_anc0 + (R_anc1 - R_anc0) * (sR / max(n_R, 1))
            next_L = L_pos[-1].copy()
            if not is_last_R:
                for fl_v in _state_fls(k + 1):
                    sep_k = float(np.dot(next_L - next_R, fl_v))
                    if sep_k < step_sep_floor:
                        next_R = next_R - (step_sep_floor - sep_k) * fl_v
                # Lookahead: if step k+1 is L's final step landing at locked L_goal, keep next_R clear of L_goal too
                if k + 1 < n_cnt and order[k + 1] == "L" and (sL + 1 >= n_L):
                    for fl_v in _state_fls(k + 2):
                        sep_next = float(np.dot(L_goal - next_R, fl_v))
                        if sep_next < step_sep_floor:
                            next_R = next_R - (step_sep_floor - sep_next) * fl_v
            L_pos.append(next_L)
            R_pos.append(next_R)

    tgt_L_xz = np.zeros((T, 2), np.float64)
    tgt_R_xz = np.zeros((T, 2), np.float64)
    tgt_L_y = np.zeros(T, np.float64)
    tgt_R_y = np.zeros(T, np.float64)
    cL = np.ones(T, bool)
    cR = np.ones(T, bool)

    for f in range(T):
        k = int(frame_k[f])
        s = float(frame_s[f])
        u = float(frame_u[f])
        in_swing = bool(frame_swing[f])
        swing_a = min(0.34, swing_a_base + delay0) if k == 0 else swing_a_base
        swing_b = min(0.90, swing_b_base + 0.3 * delay0) if k == 0 else swing_b_base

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
            if l_start_y > GROUND_H_M:
                tgt_L_y[f] = max(tgt_L_y[f], l_start_y * w0)
                cL[f] = False
            if r_start_y > GROUND_H_M:
                tgt_R_y[f] = max(tgt_R_y[f], r_start_y * w0)
                cR[f] = False
        if k == n_cnt - 1 and s > swing_b:
            w1 = (s - swing_b) / (1.0 - swing_b)
            if l_end_y > GROUND_H_M:
                tgt_L_y[f] = max(tgt_L_y[f], l_end_y * w1)
                cL[f] = False
            if r_end_y > GROUND_H_M:
                tgt_R_y[f] = max(tgt_R_y[f], r_end_y * w1)
                cR[f] = False

    # Per-frame no-cross guard on interior frames: never move a planted foot; push ONLY the active swinging foot,
    # weighted by a bell curve sin(pi * u_lin) that is 0 at swing start and swing end (zero boundary discontinuity).
    for f in range(1, T - 1):
        if not frame_swing[f]:
            continue
        k = int(frame_k[f])
        s = float(frame_s[f])
        swing_a = min(0.34, swing_a_base + delay0) if k == 0 else swing_a_base
        swing_b = min(0.90, swing_b_base + 0.3 * delay0) if k == 0 else swing_b_base
        u_lin = float(np.clip((s - swing_a) / max(swing_b - swing_a, 1e-6), 0.0, 1.0))
        bell = float(np.sin(np.pi * u_lin))
        if bell <= 1e-6:
            continue
        sep_f = float(np.dot(tgt_L_xz[f] - tgt_R_xz[f], fl[f]))
        if sep_f < min_foot_sep:
            need = (min_foot_sep - sep_f) * bell
            if order[k] == "L" and not cL[f]:
                tgt_L_xz[f] = tgt_L_xz[f] + need * fl[f]
            elif order[k] == "R" and not cR[f]:
                tgt_R_xz[f] = tgt_R_xz[f] - need * fl[f]

    tgt_L_xz[0], tgt_R_xz[0] = l_st, r_st
    tgt_L_y[0], tgt_R_y[0] = max(0.0, l_start_y), max(0.0, r_start_y)
    cL[0], cR[0] = (l_start_y <= GROUND_H_M), (r_start_y <= GROUND_H_M)
    tgt_L_xz[-1], tgt_R_xz[-1] = L_goal, R_goal
    tgt_L_y[-1], tgt_R_y[-1] = max(0.0, l_end_y), max(0.0, r_end_y)
    cL[-1], cR[-1] = (l_end_y <= GROUND_H_M), (r_end_y <= GROUND_H_M)

    mid = 0.5 * (tgt_L_xz + tgt_R_xz)
    if delay0 > 0.0 and n_cnt >= 1:
        t_hold = float(beat_seg[0]) + min(0.34, swing_a_base + delay0) * float(beat_seg[1] - beat_seg[0])
        u_prog = np.clip((t_seg - t_hold) / max(float(t_seg[-1]) - t_hold, 1e-6), 0.0, 1.0)
    else:
        u_prog = np.linspace(0.0, 1.0, T)
    root_raw = (mid - mid0) - np.outer(u_prog, (mid1 - mid0) - delta)
    # Keep root trajectory within 2.5 cm of the planned travel chord so opposite-moving members never drift together
    chord = np.outer(u_prog, delta)
    dev = root_raw - chord
    dev_n = np.linalg.norm(dev, axis=-1, keepdims=True)
    root_xz = chord + dev * np.minimum(1.0, 0.025 / np.maximum(dev_n, 1e-9))
    root_xz[0] = 0.0
    root_xz[-1] = delta
    return tgt_L_xz, tgt_R_xz, tgt_L_y, tgt_R_y, cL, cR, root_xz


def planned_travel_member_pos(
    formation: dict,
    kp_static_m: np.ndarray,
    beat_t: np.ndarray,
    t_out: np.ndarray,
    flat: list[dict] | None = None,
    *,
    phrase_first: bool = True,
) -> np.ndarray:
    """Compute per-frame `(F, M, 2)` world floor root positions using the exact `_build_travel_step_plan` logic.

    Uses local ground height at each event's `fi0`/`fi1 - 1` endpoints and the same left-right mirror rule
    as `realise_squad_formation` so CPU proxies and rendered meshes agree closely on travel roots.
    """
    F = len(t_out)
    M = int(formation["n_members"])
    start_coords = np.asarray(formation["start_coords"], np.float32)
    pos = np.broadcast_to(start_coords[None, :, :], (F, M, 2)).copy()
    events = formation.get("events", [])
    if not events or F < 2:
        return pos

    dt0 = float(beat_t[1] - beat_t[0])
    count_starts = np.concatenate([[beat_t[0] - dt0], beat_t[:-1]])

    hip_lr = kp_static_m[:, L_HIP, [0, 2]] - kp_static_m[:, R_HIP, [0, 2]]
    hip_left_st = hip_lr / np.maximum(np.linalg.norm(hip_lr, axis=-1, keepdims=True), 1e-6)

    def _kp_frame_symmetric(kp_f: np.ndarray, tol: float = 0.01) -> bool:
        xm = 0.5 * float(kp_f[L_HIP, 0] + kp_f[R_HIP, 0])
        for li, ri in ((L_HIP, R_HIP), (15, 16)):
            if (
                abs((float(kp_f[li, 0]) - xm) + (float(kp_f[ri, 0]) - xm)) > tol
                or abs(float(kp_f[li, 1]) - float(kp_f[ri, 1])) > tol
                or abs(float(kp_f[li, 2]) - float(kp_f[ri, 2])) > tol
            ):
                return False
        return True

    for ev in events:
        c0 = int(ev["count_start"])
        n_cnt = int(ev["n_counts"])
        c1 = c0 + n_cnt
        t_ev0 = float(count_starts[c0])
        t_ev1 = float(beat_t[c1 - 1])
        fi0 = max(0, min(int(np.searchsorted(t_out, t_ev0, side="left")), F - 2))
        fi1 = max(fi0 + 2, min(int(np.searchsorted(t_out, t_ev1, side="right")), F))
        from_xy = np.asarray(ev["from_coords"], np.float32)
        to_xy = np.asarray(ev["to_coords"], np.float32)
        deltas = to_xy - from_xy
        t_seg = t_out[fi0:fi1]
        L_seg = len(t_seg)
        beat_seg = np.concatenate([[t_ev0], beat_t[c0:c1]])

        n_edge = min(L_seg, max(2, min(5, L_seg // 6)))
        w_in = np.ones(L_seg, np.float64)
        ramp = np.linspace(0.0, 1.0, n_edge, dtype=np.float64)
        ramp = ramp * ramp * (3.0 - 2.0 * ramp)
        w_in[:n_edge] = ramp
        w_in[-n_edge:] = np.minimum(w_in[-n_edge:], ramp[::-1])
        w_in[0] = 0.0
        w_in[-1] = 0.0
        face_left = (1.0 - w_in[:, None]) * hip_left_st[fi0:fi1] + w_in[:, None] * np.array([1.0, 0.0])
        face_left = face_left / np.maximum(np.linalg.norm(face_left, axis=-1, keepdims=True), 1e-6)

        early_fold = bool(phrase_first and flat is not None and c0 < len(flat) and flat[c0].get("travel_early_fold"))
        onset_delay = 0.14 if early_fold else 0.0

        # Local ground height at fi0 / fi1 - 1 (matches floor_contact() on verts_static)
        l_st0 = kp_static_m[fi0, 15, [0, 2]]
        r_st0 = kp_static_m[fi0, 16, [0, 2]]
        g0_y = float(min(kp_static_m[fi0, 15, 1], kp_static_m[fi0, 16, 1]))
        ly0, ry0 = float(kp_static_m[fi0, 15, 1]) - g0_y, float(kp_static_m[fi0, 16, 1]) - g0_y
        l_st1 = kp_static_m[fi1 - 1, 15, [0, 2]]
        r_st1 = kp_static_m[fi1 - 1, 16, [0, 2]]
        g1_y = float(min(kp_static_m[fi1 - 1, 15, 1], kp_static_m[fi1 - 1, 16, 1]))
        ly1, ry1 = float(kp_static_m[fi1 - 1, 15, 1]) - g1_y, float(kp_static_m[fi1 - 1, 16, 1]) - g1_y

        # Match realise_squad_formation's mirror rule: mirror dx < 0 from (+|dx|, dz) iff arms & endpoints are symmetric
        sym_arms = bool(
            flat is not None
            and all(
                flat[ci_a]["pair"][0] == flat[ci_a]["pair"][1]
                for ci_a in range(max(0, c0 - 1), min(c1, len(flat)))
            )
        )
        sym_ends = _kp_frame_symmetric(kp_static_m[fi0]) and _kp_frame_symmetric(kp_static_m[fi1 - 1])
        can_mirror = sym_arms and sym_ends

        for m in range(M):
            dx, dz = float(deltas[m, 0]), float(deltas[m, 1])
            if np.hypot(dx, dz) < 0.05:
                root_xz = np.outer(np.linspace(0.0, 1.0, L_seg, dtype=np.float32), deltas[m])
            else:
                need_mirror = can_mirror and (dx < -1e-3)
                role_delta = (abs(dx) if need_mirror else dx, dz)
                _, _, _, _, _, _, root_xz = _build_travel_step_plan(
                    t_seg, beat_seg, l_st0, r_st0, ly0, ry0, l_st1, r_st1, ly1, ry1, role_delta,
                    face_left=face_left, onset_delay=onset_delay, phrase_first=phrase_first,
                )
                root_xz = root_xz.astype(np.float32)
                if need_mirror:
                    root_xz[:, 0] *= -1.0
            pos[fi0:fi1, m] = from_xy[m] + root_xz
            pos[fi1:, m] = to_xy[m]
    return pos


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
    *,
    p_idx: np.ndarray | None = None,
    max_d_tr_xz: float | None = 0.035,
    onset_delay: float = 0.0,
    phrase_first: bool = False,
) -> tuple[np.ndarray, np.ndarray]:
    """Optimise MHR leg params (44..61) + local translation on a travel role so every planted foot stays
    pinned to its stationary world foothold (< 0.15 m/s) while swinging feet lift cleanly, torso/arms keep
    the real travel clips + fitted arms, and entry/exit endpoints match `verts_static` with zero blend slip.

    When `phrase_first=False`, preserves the exact default solver (bit-identical to HEAD). When `phrase_first=True`,
    adds facing-frame no-cross guards and optional `max_d_tr_xz` pelvis capping (`None` for free unison shifts,
    `0.0` for in-loop locked-pelvis fallback).
    """
    import torch
    from scipy.spatial.transform import Rotation as Rot

    from avatar import GLOBAL_ROT_ORDER
    from run_pose import G_MAP

    L_seg = len(t_seg)
    # Smoothly blend torso/root rotation from static entry/exit into real travel clip torso over n_edge frames
    n_edge = min(L_seg, max(2, min(5, L_seg // 6)))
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

    face_left = None
    tr_init_np = shift_st.astype(np.float32)
    pelv_st_xz = None
    if phrase_first:
        # Measure initial facing frame and pelvis XZ so the step plan uses the exact per-frame facing axis
        # and the initial translation aligns the travel clip's pelvis to v_st (zero initial xz drift).
        v_init_raw, kp_init = body.posed(g_use, b_use, straight_wrists=False)
        hip_lr = kp_init[:, G_MAP[11], [0, 2]] - kp_init[:, G_MAP[12], [0, 2]]
        face_left = hip_lr / np.maximum(np.linalg.norm(hip_lr, axis=-1, keepdims=True), 1e-6)
        tr_init_np = shift_st.astype(np.float32).copy()
        if p_idx is not None and len(p_idx) > 0:
            pelv_st_xz = v_st[:, p_idx, :][:, :, [0, 2]].mean(axis=1).astype(np.float32)
            pelv_init_raw_xz = v_init_raw[:, p_idx, :][:, :, [0, 2]].mean(axis=1).astype(np.float32)
            tr_init_np[1:-1, 0] = pelv_st_xz[1:-1, 0] - pelv_init_raw_xz[1:-1, 0]
            tr_init_np[1:-1, 2] = pelv_st_xz[1:-1, 1] - pelv_init_raw_xz[1:-1, 1]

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
        delta_xz, step_lift=step_lift, face_left=face_left, onset_delay=(onset_delay if phrase_first else 0.0),
        phrase_first=phrase_first,
    )

    dev = body.device
    g_t = torch.tensor(g_use, dtype=torch.float32, device=dev)
    b_init = torch.tensor(b_use, dtype=torch.float32, device=dev)
    leg_idx_t = torch.tensor(_MHR_LEG_PARAMS, dtype=torch.long, device=dev)
    b_leg = b_init[:, leg_idx_t].clone().requires_grad_(True)
    tr_init = torch.tensor(tr_init_np, dtype=torch.float32, device=dev)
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
    p_idx_t = torch.tensor(p_idx, dtype=torch.long, device=dev) if (phrase_first and p_idx is not None and len(p_idx) > 0) else None
    p_st_xz_t = torch.tensor(pelv_st_xz, dtype=torch.float32, device=dev) if (phrase_first and pelv_st_xz is not None) else None
    end_mask = torch.ones((L_seg, 1), dtype=torch.float32, device=dev)
    end_mask[0] = 0.0
    end_mask[-1] = 0.0
    cap_xz = None if (not phrase_first or max_d_tr_xz is None) else float(max(0.0, max_d_tr_xz))
    lock_pelvis = bool(phrase_first and cap_xz is not None and cap_xz <= 0.0 and p_idx_t is not None and p_st_xz_t is not None)

    z = lambda k: torch.zeros(L_seg, k, device=dev)
    sh, sc, ex, gt0 = z(45), z(body.head.scale_comps.shape[0]), z(72), z(3)
    hiL, kiL, aiL = G_MAP[11], G_MAP[13], G_MAP[15]
    hiR, kiR, aiR = G_MAP[12], G_MAP[14], G_MAP[16]

    def _bound_d_tr(d_raw: torch.Tensor) -> torch.Tensor:
        if cap_xz is None:
            return d_raw
        if cap_xz <= 0.0:
            d_xz = torch.zeros_like(d_raw[:, [0, 2]])
        else:
            raw_xz = d_raw[:, [0, 2]]
            nrm = torch.linalg.norm(raw_xz, dim=-1, keepdim=True)
            d_xz = raw_xz * torch.clamp(cap_xz / torch.clamp(nrm, min=1e-6), max=1.0)
        return torch.stack([d_xz[:, 0], d_raw[:, 1], d_xz[:, 1]], dim=-1)

    opt = torch.optim.Adam([b_leg, d_tr], lr=0.03)
    for _ in range(iters):
        bb = b_init.clone()
        bb[:, leg_idx_t] = b_init[:, leg_idx_t] + (b_leg - b_init[:, leg_idx_t]) * end_mask
        v_raw_t, kp_t = body.head.mhr_forward(
            global_trans=gt0, global_rot=g_t, body_pose_params=bb, hand_pose_params=None,
            scale_params=sc, shape_params=sh, expr_params=ex, return_keypoints=True,
        )
        if not phrase_first:
            tr = tr_init + d_tr * end_mask
        elif lock_pelvis:
            # Lock interior pelvis centroid XZ onto v_st INSIDE optimization so loss_pin solves feet on locked pelvis
            pelv_raw_xz = v_raw_t[:, p_idx_t, :][..., [0, 2]].mean(dim=1)
            tr_xz_lock = p_st_xz_t - pelv_raw_xz
            tr_y = tr_init[:, 1] + d_tr[:, 1] * end_mask[:, 0]
            tr_lock = torch.stack([tr_xz_lock[:, 0], tr_y, tr_xz_lock[:, 1]], dim=-1)
            tr = tr_init * (1.0 - end_mask) + tr_lock * end_mask
            d_eff = _bound_d_tr(d_tr)
        else:
            d_eff = _bound_d_tr(d_tr)
            tr = tr_init + d_eff * end_mask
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
        if not phrase_first:
            loss_tr = 4.0 * (d_tr[:, [0, 2]] ** 2).mean() + 1.0 * (d_tr[:, 1] ** 2).mean()
            loss_nocross = None
        else:
            # No-cross leg guard in the member's own horizontal facing frame (left stays left of right),
            # scaled by the step plan's own separation so loss_nocross never drags a planted foot during
            # rotated entry/exit unrotation where the bell-curve plan intentionally keeps feet pinned.
            fl_t = kp_t[:, hiL, [0, 2]] - kp_t[:, hiR, [0, 2]]
            fl_t = fl_t / torch.clamp(torch.linalg.norm(fl_t, dim=-1, keepdim=True), min=1e-6)
            plan_sep_t = ((tL_xz - tR_xz) * fl_t).sum(dim=-1).detach()
            nocross_w = torch.clamp(plan_sep_t / 0.07, 0.0, 1.0) * end_mask[:, 0]
            # Keep knee separation active with a minimum weight while either foot is airborne
            kne_w = torch.maximum(nocross_w, 0.35 * (1.0 - mL * mR) * end_mask[:, 0])
            foot_sep = ((l_xz_w - r_xz_w) * fl_t).sum(dim=-1)
            ank_sep = ((kp_t[:, aiL, [0, 2]] - kp_t[:, aiR, [0, 2]]) * fl_t).sum(dim=-1)
            kne_sep = ((kp_t[:, kiL, [0, 2]] - kp_t[:, kiR, [0, 2]]) * fl_t).sum(dim=-1)
            loss_nocross = 220.0 * (
                (torch.relu(0.07 - foot_sep) ** 2 + torch.relu(0.06 - ank_sep) ** 2) * nocross_w
                + (torch.relu(0.04 - kne_sep) ** 2) * kne_w
            ).mean()
            if cap_xz is None:
                # Unison shifts move all members identically so pairs cannot close in: allow natural free pelvis sway
                loss_tr = 4.0 * (d_tr[:, [0, 2]] ** 2).mean() + 1.0 * (d_tr[:, 1] ** 2).mean()
            elif lock_pelvis:
                loss_tr = 1.0 * (d_tr[:, 1] ** 2).mean()
            else:
                # Keep pelvis close to its planned path so opposite-moving members never drift together
                loss_tr = 35.0 * (d_eff[:, [0, 2]] ** 2).mean() + 1.0 * (d_eff[:, 1] ** 2).mean()
                if p_idx_t is not None and p_st_xz_t is not None:
                    pelv_cur_xz = v_loc[:, p_idx_t, :][..., [0, 2]].mean(dim=1)
                    pelv_drift = pelv_cur_xz - p_st_xz_t
                    pelv_drift_n = torch.linalg.norm(pelv_drift, dim=-1)
                    loss_tr = (
                        loss_tr
                        + 40.0 * (pelv_drift ** 2).mean()
                        + 400.0 * (torch.relu(pelv_drift_n - max(cap_xz, 0.01)) ** 2 * end_mask[:, 0]).mean()
                    )
        loss_prior = 0.08 * ((b_leg - b_init[:, leg_idx_t]) ** 2).mean()
        loss_sm = (
            0.4 * ((bb[2:, leg_idx_t] - 2 * bb[1:-1, leg_idx_t] + bb[:-2, leg_idx_t]) ** 2).mean()
            + 2.0 * ((tr[2:] - 2 * tr[1:-1] + tr[:-2]) ** 2).mean()
        )
        if loss_nocross is None:
            loss = loss_pin + loss_floor + loss_knee + loss_tr + loss_prior + loss_sm
        else:
            loss = loss_pin + loss_floor + loss_knee + loss_nocross + loss_tr + loss_prior + loss_sm
        opt.zero_grad()
        loss.backward()
        opt.step()

    b_opt = b_use.copy()
    b_opt[1:-1, list(_MHR_LEG_PARAMS)] = b_leg.detach().cpu().numpy()[1:-1]
    if not phrase_first:
        tr_opt = (tr_init + d_tr * end_mask).detach().cpu().numpy().astype(np.float32)
    else:
        tr_opt = (tr_init + _bound_d_tr(d_tr) * end_mask).detach().cpu().numpy().astype(np.float32)
    # Render with straight wrists (matching verts_static), so endpoints match verts_static exactly
    v_opt_raw, _ = body.posed(g_use, b_opt)
    if lock_pelvis and pelv_st_xz is not None and p_idx is not None and len(p_idx) > 0:
        # Apply the exact same locked pelvis XZ translation used inside the optimisation loop (no post-hoc foot slide)
        pelv_opt_raw_xz = v_opt_raw[:, p_idx, :][:, :, [0, 2]].mean(axis=1).astype(np.float32)
        tr_opt[1:-1, 0] = pelv_st_xz[1:-1, 0] - pelv_opt_raw_xz[1:-1, 0]
        tr_opt[1:-1, 2] = pelv_st_xz[1:-1, 1] - pelv_opt_raw_xz[1:-1, 1]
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
    *,
    phrase_first: bool = False,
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
    base_dth = _contiguous_yaw_offsets(base_plan)
    dt0 = float(beat_t[1] - beat_t[0])
    count_starts = np.concatenate([[beat_t[0] - dt0], beat_t[:-1]])
    floor_up = np.array([0.0, -1.0, 0.0])
    min_pair_dist_all = float("inf")
    collision_violations = 0

    for ev in events:
        if F < 2:
            continue
        c0 = int(ev["count_start"])
        n_cnt = int(ev["n_counts"])
        c1 = c0 + n_cnt
        t_ev0 = float(count_starts[c0])
        t_ev1 = float(beat_t[c1 - 1])
        fi0 = int(np.searchsorted(t_out, t_ev0, side="left"))
        fi1 = int(np.searchsorted(t_out, t_ev1, side="right"))
        fi0 = max(0, min(fi0, F - 2))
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
        early_fold = bool(phrase_first and c0 < len(flat) and flat[c0].get("travel_early_fold"))
        onset_delay = 0.14 if early_fold else 0.0
        ev_max_d_tr_xz = None if (ev.get("kind") == "unison_shift") else 0.035
        clip_cache: dict[tuple[float, float], list[dict]] = {}
        role_cache: dict[tuple[float, float, int], tuple[np.ndarray, np.ndarray, np.ndarray, list[dict]]] = {}
        role_fit_cache: dict[tuple[float, float, int], tuple[np.ndarray, np.ndarray, float, tuple[float, float]]] = {}
        ev_v_world: list[np.ndarray] = []
        ev_member_meta: list[tuple[int, tuple[float, float, int] | None, bool, np.ndarray]] = []
        ev_ov_idx: dict[int, int] = {}
        ev_ts_idx: dict[int, int] = {}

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
                ev_member_meta.append((m, None, False, np.zeros(fi1 - fi0, bool)))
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
                sub_dth = _contiguous_yaw_offsets(sub_plan)
                if c0 > p0:
                    sub_dth[: c0 - p0] = base_dth[p0:c0]
                if p1 > c1:
                    sub_dth[len(sub_plan) - (p1 - c1) :] = base_dth[c1:p1]
                J_s, G0_s, B0_s, air_s = lower_body_from_clips(sub_plan, sub_wj, sub_beats, t_seg, dth_override=sub_dth)
                arms_s = {s: (arms[s][0][fi0:fi1], arms[s][1][fi0:fi1], arms[s][2][fi0:fi1]) for s in "LR"}
                K_s = compose(J_s, arms_s, ref, up=floor_up)
                B0_s = B0_s.copy()
                B0_s[:, ARM_PARAMS] = 0.0
                g_s, b_s = fit_sequence(body, K_s[:, :17] * CAM_TO_MODEL, G0_s.astype(np.float32), B0_s.astype(np.float32), free=free)

                if g_static is not None and b_static is not None and shift_static is not None:
                    lifts = [float(c.get("foot_lift", 0.08)) for c in tr_clips]
                    step_lift = float(np.clip(np.median(lifts) if lifts else 0.085, 0.065, 0.105))
                    role_fit_cache[canon_key] = (g_s, b_s, step_lift, role_delta)
                    v_role, root_xz = _solve_travel_legs(
                        body, g_s, b_s, g_static[fi0:fi1], b_static[fi0:fi1],
                        verts_static[fi0:fi1], shift_static[fi0:fi1],
                        l_idx, r_idx, t_seg, beat_seg, role_delta, step_lift=step_lift,
                        p_idx=(p_idx if phrase_first else None),
                        max_d_tr_xz=ev_max_d_tr_xz,
                        onset_delay=onset_delay,
                        phrase_first=phrase_first,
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

            ev_ov_idx[m] = len(overrides[m])
            overrides[m].append((fi0, fi1, v_use))
            member_pos[fi0:fi1, m] = from_xy[m] + root_use
            member_pos[fi1:, m] = to_xy[m]
            if fi0 > 0:
                pre_jump = float(np.linalg.norm(member_pos[fi0, m] - member_pos[fi0 - 1, m]))
                assert pre_jump <= 1e-3, f"pre-event root jump {pre_jump:.4f} m for member {m + 1} at frame {fi0}"
            if fi1 < F:
                post_jump = float(np.linalg.norm(member_pos[fi1, m] - member_pos[fi1 - 1, m]))
                assert post_jump <= 1e-3, f"post-event root jump {post_jump:.4f} m for member {m + 1} at frame {fi1}"

            vm_w = v_use + np.stack(
                [member_pos[fi0:fi1, m, 0], np.zeros(fi1 - fi0, np.float32), member_pos[fi0:fi1, m, 1]], axis=-1
            )[:, None, :]
            ev_v_world.append(vm_w)
            ev_member_meta.append((m, canon_key, need_mirror_verts, air_role))
            ev_ts_idx[m] = len(travel_sources)
            travel_sources.append({
                "bar": ev["bar"],
                "count_in_bar": ev["count_in_bar"],
                "member": m + 1,
                "delta_xz": [round(dx, 3), round(dz, 3)],
                "mirrored_from_role": need_mirror_verts,
                "slip": {},
                "clips": [
                    {"wid": c["wid"], "member": c["m"] + 1, "f0": c["f0"], "f1": c["f1"],
                     "step": c.get("step"), "travel_dir": c.get("travel_dir"),
                     "mirrored": bool(c.get("mirrored")), "reversed": bool(c.get("reversed", False))}
                    for c in tr_clips
                ],
            })

        # Per-frame pelvis-to-pelvis clearance check across all pairs on the final rendered event meshes;
        # for phrase_first, fall back to locked-pelvis solve if solved pair distance falls > 8 cm below plan (or < 0.45 m).
        if len(ev_v_world) >= 2:
            pelv = np.stack([vw[:, p_idx, :][:, :, [0, 2]].mean(axis=1) for vw in ev_v_world], axis=1)  # (L, M, 2)
            ev_min_d = float("inf")
            for i in range(M):
                for j in range(i + 1, M):
                    d_ij = float(np.linalg.norm(pelv[:, i] - pelv[:, j], axis=1).min())
                    ev_min_d = min(ev_min_d, d_ij)

            if phrase_first:
                plan_min_d = float("inf")
                for i in range(M):
                    for j in range(i + 1, M):
                        d_p = float(np.linalg.norm(member_pos[fi0:fi1, i] - member_pos[fi0:fi1, j], axis=1).min())
                        plan_min_d = min(plan_min_d, d_p)
                ev["plan_min_pair_dist_m"] = round(plan_min_d, 3)
                straight_min_d = float(ev["min_pair_dist_m"]) if ev.get("min_pair_dist_m") is not None else plan_min_d
                ref_min_d = min(plan_min_d, straight_min_d)
                if (
                    (ev_min_d < ref_min_d - 0.08 or ev_min_d < 0.45)
                    and g_static is not None and b_static is not None and shift_static is not None
                    and role_fit_cache
                ):
                    print(
                        f"[travel-spacing-fallback] bar {ev['bar']} ({ev['from_formation']}->{ev['to_formation']}): "
                        f"solved min pair {ev_min_d:.3f} m < ref {ref_min_d:.3f} m - 0.08 m; re-solving with locked pelvis",
                        flush=True,
                    )
                    fb_cache: dict[tuple[float, float, int], tuple[np.ndarray, np.ndarray]] = {}
                    for ck, (g_s, b_s, s_lift, r_delta) in role_fit_cache.items():
                        fb_cache[ck] = _solve_travel_legs(
                            body, g_s, b_s, g_static[fi0:fi1], b_static[fi0:fi1],
                            verts_static[fi0:fi1], shift_static[fi0:fi1],
                            l_idx, r_idx, t_seg, beat_seg, r_delta, step_lift=s_lift,
                            p_idx=p_idx, max_d_tr_xz=0.0, onset_delay=onset_delay,
                            phrase_first=True,
                        )
                    for m_i, ck, n_mir, _ in ev_member_meta:
                        if ck is None or ck not in fb_cache:
                            continue
                        v_fb, r_fb = fb_cache[ck]
                        if n_mir:
                            v_u = mirror_verts(v_fb, body.mirror_perm)
                            v_u[0] = verts_static[fi0]
                            v_u[-1] = verts_static[fi1 - 1]
                            r_u = r_fb.copy()
                            r_u[:, 0] *= -1.0
                        else:
                            v_u = v_fb.copy()
                            r_u = r_fb.copy()
                        overrides[m_i][ev_ov_idx[m_i]] = (fi0, fi1, v_u)
                        member_pos[fi0:fi1, m_i] = from_xy[m_i] + r_u
                        ev_v_world[m_i] = v_u + np.stack(
                            [member_pos[fi0:fi1, m_i, 0], np.zeros(fi1 - fi0, np.float32), member_pos[fi0:fi1, m_i, 1]], axis=-1
                        )[:, None, :]
                    pelv = np.stack([vw[:, p_idx, :][:, :, [0, 2]].mean(axis=1) for vw in ev_v_world], axis=1)
                    ev_min_d = float("inf")
                    for i in range(M):
                        for j in range(i + 1, M):
                            d_ij = float(np.linalg.norm(pelv[:, i] - pelv[:, j], axis=1).min())
                            ev_min_d = min(ev_min_d, d_ij)
                    ev["pair_spacing_fallback"] = True

            ev["rendered_min_pair_dist_m"] = round(ev_min_d, 3)
            min_pair_dist_all = min(min_pair_dist_all, ev_min_d)
            if ev_min_d < 0.45:
                collision_violations += 1

        # Build FINAL rendered world vertices including 1-frame pre/post static boundary for exact slip audit
        for m_i, ck, _, air_role in ev_member_meta:
            if ck is None:
                continue
            vm_w = ev_v_world[m_i]
            chunks = []
            air_chunks = []
            if fi0 > 0:
                chunks.append(
                    verts_static[fi0 - 1 : fi0] + np.array([from_xy[m_i, 0], 0.0, from_xy[m_i, 1]], np.float32)[None, None, :]
                )
                air_chunks.append(np.zeros(1, bool))
            chunks.append(vm_w)
            air_chunks.append(air_role)
            if fi1 < F:
                chunks.append(
                    verts_static[fi1 : fi1 + 1] + np.array([to_xy[m_i, 0], 0.0, to_xy[m_i, 1]], np.float32)[None, None, :]
                )
                air_chunks.append(np.zeros(1, bool))
            v_audit = np.concatenate(chunks, axis=0)
            air_audit = np.concatenate(air_chunks, axis=0)
            slip = measure_vertex_foot_slip(v_audit, l_idx, r_idx, air_audit, fps=OUT_FPS)
            all_slips.append(slip)
            travel_sources[ev_ts_idx[m_i]]["slip"] = slip
            l_v, r_v = v_audit[:, l_idx, :], v_audit[:, r_idx, :]
            gL_a = (~air_audit) & (l_v[..., 1].min(axis=1) <= GROUND_H_M)
            gR_a = (~air_audit) & (r_v[..., 1].min(axis=1) <= GROUND_H_M)
            l_xz_a, r_xz_a = l_v[..., [0, 2]].mean(axis=1), r_v[..., [0, 2]].mean(axis=1)
            for f in range(1, len(v_audit)):
                if gL_a[f] and gL_a[f - 1]:
                    all_spd_L.append(float(np.linalg.norm(l_xz_a[f] - l_xz_a[f - 1])) * OUT_FPS)
                if gR_a[f] and gR_a[f - 1]:
                    all_spd_R.append(float(np.linalg.norm(r_xz_a[f] - r_xz_a[f - 1])) * OUT_FPS)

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


def compose(
    J: np.ndarray,
    arms: dict,
    ref: dict,
    up: np.ndarray | None = None,
    relax_floor: bool = False,
    crouch_mask: np.ndarray | None = None,
) -> np.ndarray:
    """Replace the arms of the leg/torso joints with the written arm motion (reference bone lengths).

    Straight arms (w_floor == 1) are placed in the floor-leveled facing frame `floor_frame(k, up)` so
    torso roll/pitch from the borrowed lower body does not tilt T or diagonals off the floor plane;
    folded arms (w_floor == 0) stay in `body_frame(k)` so hands remain anchored to the torso/head.
    When `relax_floor=True` (phrase-first mode), straight-arm `w_floor` relaxes smoothly to ~0.65 when
    the torso leans/twists (> 10 deg) or during lunge/squat so arms ride naturally with the torso.
    """
    from notation import ARM
    k = J.copy()
    if up is None:
        up = unit(np.nanmedian((k[:, L_SHO] + k[:, R_SHO] - k[:, L_HIP] - k[:, R_HIP]) / 2, axis=0))
    Rt_body = np.transpose(body_frame(k), (0, 2, 1))
    Rt_floor = np.transpose(floor_frame(k, up), (0, 2, 1))

    floor_scale = np.ones(len(k), dtype=float)
    if relax_floor:
        up_u = unit(np.asarray(up, float))
        t_vec = unit(0.5 * (k[:, L_SHO] + k[:, R_SHO]) - 0.5 * (k[:, L_HIP] + k[:, R_HIP]))
        lean_deg = np.degrees(np.arccos(np.clip(t_vec @ up_u, -1.0, 1.0)))
        p_side = k[:, L_HIP] - k[:, R_HIP]
        p_side = p_side - (p_side @ up_u)[:, None] * up_u[None, :]
        px = unit(p_side)
        s_side = k[:, L_SHO] - k[:, R_SHO]
        s_side = s_side - (s_side @ up_u)[:, None] * up_u[None, :]
        sx = unit(s_side)
        twist_deg = np.abs(np.degrees(np.arctan2((np.cross(px, sx) @ up_u), (px * sx).sum(-1))))
        ex_lean = np.clip((lean_deg - 10.0) / 20.0, 0.0, 1.0)
        ex_twist = np.clip((twist_deg - 10.0) / 20.0, 0.0, 1.0)
        ex_crouch = np.where(np.asarray(crouch_mask, bool), 0.70, 0.0) if crouch_mask is not None else np.zeros(len(k))
        relax_amt = np.maximum(np.maximum(ex_lean, ex_twist), ex_crouch)
        floor_scale = 1.0 - 0.35 * relax_amt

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
        wf = (Wf * floor_scale)[:, None]
        du = unit((1.0 - wf) * np.einsum("fij,fj->fi", Rt_body, U * flip)
                  + wf * np.einsum("fij,fj->fi", Rt_floor, U * flip))
        df = unit((1.0 - wf) * np.einsum("fij,fj->fi", Rt_body, F * flip)
                  + wf * np.einsum("fij,fj->fi", Rt_floor, F * flip))
        k[:, e] = k[:, s] + lu * du
        k[:, w] = k[:, e] + lf * df
        k[:, slice(17, 21) if side == "L" else slice(21, 25)] += (k[:, w] - old)[:, None]
    return k


def compose_wave_keypoints(
    J: np.ndarray,
    flat: list[dict],
    beat_t: np.ndarray,
    t_out: np.ndarray,
    vocab: dict,
    shape_fn,
    ref: dict,
    wave_spec: dict,
    *,
    up: np.ndarray | None = None,
    relax_floor: bool = True,
    crouch_mask: np.ndarray | None = None,
) -> tuple[int, int, dict[int, np.ndarray]]:
    """Compose per-member 3D keypoints `(L_seg, 25, 3)` over the wave bar slice `[fi0, fi1)` (CPU-only)."""
    fi0, fi1, per_member_arms = wave_member_arm_tracks(flat, beat_t, t_out, vocab, shape_fn, wave_spec)
    J_seg = J[fi0:fi1]
    cm_seg = crouch_mask[fi0:fi1] if crouch_mask is not None else None
    per_member_K: dict[int, np.ndarray] = {}
    for m, m_arms in per_member_arms.items():
        per_member_K[m] = compose(J_seg, m_arms, ref, up=up, relax_floor=relax_floor, crouch_mask=cm_seg)
    return fi0, fi1, per_member_K


def blend_wave_boundary_params(
    b_m: np.ndarray,
    b_static_seg: np.ndarray,
    free: list[int] | None,
    *,
    blend_frames: int = WAVE_BLEND_FRAMES,
    pin_start: bool = True,
    pin_end: bool = True,
) -> np.ndarray:
    """Pin and cosine-blend MHR arm parameters at `[0..k0)` and `[L-k1..L)` into `b_static_seg` to prevent seam pops."""
    out = np.asarray(b_m, dtype=np.float32).copy()
    ref_b = np.asarray(b_static_seg, dtype=np.float32)
    L = len(out)
    if L < 2 or blend_frames <= 0:
        return out
    cols = list(free) if free is not None else list(range(out.shape[1]))
    k = min(int(blend_frames), max(1, L // 4))
    if pin_start:
        for idx in range(k):
            w = 0.5 * (1.0 - float(np.cos(np.pi * idx / float(k))))
            out[idx, cols] = (1.0 - w) * ref_b[idx, cols] + w * out[idx, cols]
    if pin_end:
        for d in range(k):
            idx = L - 1 - d
            w = 0.5 * (1.0 - float(np.cos(np.pi * d / float(k))))
            out[idx, cols] = (1.0 - w) * ref_b[idx, cols] + w * out[idx, cols]
    return out


def realise_wave_overrides(
    body,
    J: np.ndarray,
    G0: np.ndarray,
    B0: np.ndarray,
    flat: list[dict],
    beat_t: np.ndarray,
    t_out: np.ndarray,
    vocab: dict,
    shape_fn,
    ref: dict,
    shift_static: np.ndarray,
    wave_spec: dict,
    free: list[int] | None,
    *,
    g_static: np.ndarray | None = None,
    b_static: np.ndarray | None = None,
    blend_frames: int = WAVE_BLEND_FRAMES,
    floor_up: np.ndarray | None = None,
    relax_floor: bool = True,
    crouch_mask: np.ndarray | None = None,
) -> dict[int, tuple[int, int, np.ndarray]]:
    """Fit MHR arm-only overrides over `[fi0, fi1)` with pinned/cosine-blended boundaries into `b_static`."""
    from mhr_fit import CAM_TO_MODEL, fit_sequence

    fi0, fi1, per_member_K = compose_wave_keypoints(
        J, flat, beat_t, t_out, vocab, shape_fn, ref, wave_spec,
        up=floor_up, relax_floor=relax_floor, crouch_mask=crouch_mask,
    )
    if fi1 <= fi0:
        return {}
    g_seg = (g_static[fi0:fi1] if g_static is not None else G0[fi0:fi1]).astype(np.float32)
    b_init = B0[fi0:fi1].astype(np.float32).copy()
    b_st_seg = b_static[fi0:fi1].astype(np.float32) if b_static is not None else None
    if b_st_seg is not None:
        cols = list(free) if free is not None else list(range(b_init.shape[1]))
        if fi0 > 0:
            b_init[0, cols] = b_st_seg[0, cols]
        if fi1 < len(t_out):
            b_init[-1, cols] = b_st_seg[-1, cols]
    sh_seg = shift_static[fi0:fi1]
    out: dict[int, tuple[int, int, np.ndarray]] = {}
    for m, K_m in per_member_K.items():
        g_m, b_m = fit_sequence(body, K_m[:, :17] * CAM_TO_MODEL, g_seg, b_init, free=free)
        if b_st_seg is not None:
            b_m = blend_wave_boundary_params(
                b_m, b_st_seg, free,
                blend_frames=blend_frames,
                pin_start=(fi0 > 0),
                pin_end=(fi1 < len(t_out)),
            )
        v_raw, _ = body.posed(g_m, b_m)
        v_m = (v_raw + sh_seg[:, None, :]).astype(np.float32)
        out[m] = (fi0, fi1, v_m)
    return out


def check_composed_arm_clearance(K: np.ndarray, tol: float = 0.85) -> dict:
    """Audit composed 3D skeleton `K` for arm-through-torso / arm-through-head penetrations in body frame."""
    from notation import ARM, _arm_body_clearance

    R_b = body_frame(K)
    min_tr, min_hd = 999.0, 999.0
    n_bad_tr, n_bad_hd = 0, 0
    for side in "LR":
        s, e, w = ARM[side]
        flip = OUTWARD if side == "R" else np.ones(3)
        u_b = unit(np.einsum("fij,fj->fi", R_b, K[:, e] - K[:, s])) * flip
        f_b = unit(np.einsum("fij,fj->fi", R_b, K[:, w] - K[:, e])) * flip
        for fi in range(len(K)):
            tr_c, hd_c = _arm_body_clearance(u_b[fi], f_b[fi])
            min_tr = min(min_tr, tr_c)
            min_hd = min(min_hd, hd_c)
            if tr_c < tol:
                n_bad_tr += 1
            if hd_c < tol:
                n_bad_hd += 1
    return {
        "min_torso_clr": round(float(min_tr), 3),
        "min_head_clr": round(float(min_hd), 3),
        "torso_penetrations": n_bad_tr,
        "head_penetrations": n_bad_hd,
    }


# ---------------------------------------------------------------- main


def _serialize_routine_notation(routine: list[list[dict]], formation: dict | None = None) -> list[list[dict]]:
    """Serialize `routine` for `routine.json`, replacing wave-bar internal filler shapes with the actual wave phrase."""
    wspec = formation.get("wave") if isinstance(formation, dict) else None
    w_bi = int(wspec["bar_idx"]) if wspec is not None else -1
    w_phrase = [list(p) for p in wspec["phrase_pairs"]] if wspec is not None else []
    out_bars: list[list[dict]] = []
    for bi, bar in enumerate(routine):
        out_bar: list[dict] = []
        for k, c in enumerate(bar):
            rec = {key: (list(val) if isinstance(val, tuple) else val) for key, val in c.items()}
            if bi == w_bi and w_phrase:
                if k < len(w_phrase):
                    rec["pair"] = list(w_phrase[k])
                    rec["move"] = "hold" if (k > 0 and w_phrase[k] == w_phrase[k - 1]) else ("hold" if k == 0 and c.get("move") == "hold" else "snap")
                else:
                    rec["pair"] = list(w_phrase[-1])
                    rec["move"] = "hold"
            out_bar.append(rec)
        out_bars.append(out_bar)
    return out_bars


def sheet(routine: list[list[dict]], bars: list[int]) -> str:
    lines = []
    for b, bar in zip(bars, routine):
        is_wave = bool(bar and bar[0].get("wave"))
        wave_hdr = f"  [{bar[0]['wave']}]" if is_wave else ""
        lines.append(f"bar {b}  ({bar[0].get('template', '-')} / second half: {bar[4].get('second_half', '-')}){wave_hdr}")
        if is_wave:
            w_sum = bar[0].get("wave_summary") or bar[0]["wave"]
            legs_u = list(dict.fromkeys(
                f"{c.get('leg', 'stand')}"
                + (f" ({c['leg_side']})" if c.get("leg_side") in ("L", "R") else "")
                + (" + jump" if c.get("jump") else "")
                for c in bar
            ))
            leg_txt = f"   | legs: {', '.join(legs_u)}" if any("leg" in c for c in bar) else ""
            form_txt = f"   | {bar[0]['formation']}" if bar[0].get("formation") else ""
            lines.append(f"  1-8  wave: {w_sum}{leg_txt}{form_txt}")
            continue
        for i, c in enumerate(bar):
            L, R = c["pair"]
            how = {"hold": "hold", "snap": "snap", "circle": "arm circle", "swing": "arm swing"}.get(c["move"], c["move"])
            if c.get("travel_early_fold"):
                how = f"{how} [early fold]"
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
    ap.add_argument("--phrase-first", action="store_true",
                    help="With --writer learned, select in-place half-bars as real whole-body 4-count phrases "
                         "from phrases.json (contiguous lower body + torso + wrist-peak snap timing)")
    ap.add_argument("--phrases", default=None, help="Optional path to phrases.json (for --phrase-first)")
    ap.add_argument("--wave", choices=("auto", "on", "off"), default="auto",
                    help="With --phrase-first, optional wave (파도타기) 8-count: auto (length-scaled ~1.2%%/bar), on, or off")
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
        table = canon_grammar.shape_table(ref["S"], ref["m"])
        dur_min = (by_bar[bars[-1] + 1][0] - by_bar[bars[0]][0]) / 60.0
        if a.phrase_first:
            import phrases as _phrases
            phrase_doc = _phrases.load_phrase_catalogue(a.phrases)
            s_slot_pf = int(rng_form.integers(0, 2**32 - 1))
            travel_slots = canon_grammar.plan_travel_slots(
                np.random.default_rng(s_slot_pf), bars, section_of, n_members=a.members, dur_min=dur_min,
            )
            routine = canon_grammar.write_phrase_routine(
                rng, phrase_doc, model, bars, section_of,
                travel_slots=travel_slots, valid_shapes=set(table.keys()),
            )
            formation = canon_grammar.plan_formation(
                rng_form, model, routine, bars, section_of,
                n_members=a.members, dur_min=dur_min,
                fixed_slots=travel_slots, simplify_arms=False, arm_clear=True,
                wave=a.wave, valid_shapes=set(table.keys()),
            )
            if formation.get("wave") is not None:
                print("wave:", formation["wave"]["label"], f"(bar {formation['wave']['bar']})")
        else:
            routine = canon_grammar.write_routine(rng, model, bars, section_of)
            formation = canon_grammar.plan_formation(
                rng_form, model, routine, bars, section_of, n_members=a.members, dur_min=dur_min,
            )
        print("learned writer:", canon_grammar.check(model, routine))
        print("formation track:", canon_grammar.check_formation(formation, dur_min=dur_min))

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
    flat = flat + [dict(flat[-1], move="hold", jump=False, travel=False)]
    air_out = np.zeros(len(t_out), bool)
    leg_sources = None
    leg_plan_stats: dict = {}
    if a.writer == "learned":
        leg_clips = lower_body_library(base_windows(), ref_wid=ref["wid"])
        n_tr_clips = sum(c.get("travel_dir") is not None for c in leg_clips)
        n_clean_clips = sum(c.get("stand_ok", True) for c in leg_clips)
        n_tut_clips = sum(c.get("source") == "tutorial" for c in leg_clips)
        print(
            f"lower-body library: {len(leg_clips)} clips ({n_clean_clips} clean stand/leg, "
            f"{n_tut_clips} tutorial, {n_tr_clips} travelling) across {len(base_windows())} base windows + tutorials"
        )
        want_jumps = [bool(c.get("jump", False)) for c in flat]
        travel_mask = [bool(c.get("travel", False)) for c in flat]
        if a.phrase_first:
            J, G0, B0, air_out, clip_plan = lower_body_from_phrases(
                routine, leg_clips, beat_t, t_out, travel_mask=travel_mask, rng=rng,
            )
            leg_plan_stats = {
                "mode": "phrase_first",
                "phrase_counts": sum(c.get("phrase_ref") is not None for bar in routine for c in bar),
                "travel_counts": sum(bool(c.get("travel", False)) for bar in routine for c in bar),
            }
        else:
            clip_plan = plan_lower_body(rng, leg_clips, routine, bars, section_of, stats=leg_plan_stats)
            J, G0, B0, air_out = lower_body_from_clips(clip_plan, want_jumps, beat_t, t_out, travel_mask=travel_mask)
        leg_sources = [{"wid": c["wid"], "member": c["m"] + 1, "f0": c["f0"], "f1": c["f1"],
                        "lg0": c["lg0"], "lg1": c["lg1"], "s1": c["s1"], "flight": c["has_flight"],
                        "mirrored": bool(c.get("mirrored", False)),
                        "source": c.get("source", "base"),
                        "stand_ok": bool(c.get("stand_ok", True))}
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
    crouch_mask = None
    if a.writer == "learned" and a.phrase_first:
        crouch_mask = np.zeros(len(t_out), dtype=bool)
        for fi, t_v in enumerate(t_out):
            ci = min(int(np.searchsorted(beat_t, t_v, side="right")), len(flat) - 1)
            if flat[ci].get("leg") in ("lunge", "squat"):
                crouch_mask[fi] = True
    K = compose(J, arms, ref, up=floor_up, relax_floor=bool(a.writer == "learned" and a.phrase_first), crouch_mask=crouch_mask)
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
        kp_place = kp
        if a.phrase_first:
            # Propagate phrase-join root XZ alignment from J into verts & kp so shared support feet stay pinned
            # across joins consistently with CPU keypoints and _anchor_feet()
            root_j_m = 0.5 * (J[:, L_HIP] + J[:, R_HIP]) * CAM_TO_MODEL
            verts = verts_raw.copy()
            kp_place = kp.copy()
            verts[..., 0] += root_j_m[:, None, 0]
            verts[..., 2] += root_j_m[:, None, 2]
            kp_place[..., 0] += root_j_m[:, None, 0]
            kp_place[..., 2] += root_j_m[:, None, 2]
        # Clips were already leveled to canonical y-up; place() centres hips gently, floor_contact() plants
        # grounded frames on y=0 and gives jump frames a ballistic arc, _anchor_feet() reduces stance-foot slide
        # The slow hip track comes from the un-offset fit (`kp`): the bounded phrase-join root offset stays
        # exactly in place instead of being smoothed away over ~1 s (which slid the planted foot)
        verts = place(verts, kp_place, np.array([0.0, 1.0, 0.0]), track=kp)
        verts = floor_contact(verts, air_out, t_out)
        verts = _anchor_feet(verts, kp_place, air_out, track=kp)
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
            g_static=g1, b_static=b1, shift_static=shift_static, phrase_first=bool(a.phrase_first),
        )
        print("travel final-vertex foot slip:", travel_slip)
        if a.phrase_first and formation.get("wave") is not None and shift_static is not None:
            wave_ov = realise_wave_overrides(
                body, J, G0, B0, flat, beat_t, t_out, vocab, shape_fn, ref, shift_static,
                formation["wave"], free, g_static=g1, b_static=b1,
                floor_up=floor_up, relax_floor=True, crouch_mask=crouch_mask,
            )
            for m_w, seg_w in wave_ov.items():
                member_overrides[m_w].append(seg_w)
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
            "leg_plan_stats": leg_plan_stats,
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
        "notation": _serialize_routine_notation(routine, formation),
    }
    if formation is not None:
        doc["formation"] = {k: v for k, v in formation.items() if k != "per_count_coords"}
        if formation.get("wave") is not None:
            doc["wave"] = formation["wave"]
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
    if a.writer == "learned" and a.phrase_first and shift_static is not None:
        # phrase-join root offset + foot anchoring move every member sideways by up to ~0.8 m: keep them framed
        max_abs_x += float(np.max(np.abs(shift_static[:, 0])))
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
            if c.get("wave"):
                w_txt = str(c.get("wave_summary") or c["wave"]).replace("→", "->")
                cap_txt = f"WAVE: {w_txt}{leg_lbl}{form_lbl}"
            else:
                mv_txt = f"{c['move']}, early fold" if c.get("travel_early_fold") else c["move"]
                cap_txt = f"L {c['pair'][0]}  /  R {c['pair'][1]} ({mv_txt}){leg_lbl}{form_lbl}"
            cv2.putText(img, cap_txt, (28, r.H - 32),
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
