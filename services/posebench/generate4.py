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
              rng_sign: list[int], shape_fn=None) -> tuple[np.ndarray, np.ndarray]:
    """Outward-frame (u, f) of one arm on the output frames. routine_counts[i] lands at beat_t[i]."""
    j = 0 if side == "L" else 1
    shapes = [(shape_fn or arm_shape)(c["pair"][j], vocab) for c in routine_counts]
    U = np.zeros((len(t_out), 3))
    Fm = np.zeros((len(t_out), 3))
    for fi, t in enumerate(t_out):
        i = int(np.searchsorted(beat_t, t, side="right"))  # next landing index
        if i == 0:
            U[fi], Fm[fi] = shapes[0]["u"], shapes[0]["f"]
            continue
        if i >= len(shapes):
            U[fi], Fm[fi] = shapes[-1]["u"], shapes[-1]["f"]
            continue
        A, B, c = shapes[i - 1], shapes[i], routine_counts[i]
        t0, t1 = beat_t[i - 1], beat_t[i]
        if c["move"] == "hold" or (A["name"] == B["name"] and c["move"] != "circle"):
            U[fi], Fm[fi] = A["u"], A["f"]
            continue
        start = t0 + (CIRCLE_START if c["move"] == "circle" else HOLD_FRAC) * (t1 - t0)
        s = float(np.clip((t - start) / max(t1 - start, 1e-6), 0, 1))
        if s <= 0:
            U[fi], Fm[fi] = A["u"], A["f"]
            continue
        if c["move"] == "circle":
            a, b = unit(A["u"]), unit(B["u"])
            ta, tb = np.arctan2(a[1], a[0]), np.arctan2(b[1], b[0])
            sign = rng_sign[i]
            total = (tb - ta) % (2 * np.pi) if sign > 0 else -((ta - tb) % (2 * np.pi))
            if abs(total) < np.radians(200):
                total += sign * 2 * np.pi  # an arm circle goes all the way round
            th = ta + total * minjerk(np.array([s]))[0]
            x, y = np.cos(th), np.sin(th)
            v = unit(np.array([x, y, 0.35 * max(0.0, -x)]))
            U[fi], Fm[fi] = v, v
        else:
            pu, pf = bend_path(A["u"], A["f"], B["u"], B["f"], 2, prof=np.array([0.0, minjerk(np.array([s]))[0]]))
            U[fi], Fm[fi] = pu[-1], pf[-1]
    return unit(U), unit(Fm)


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


def compose(J: np.ndarray, arms: dict, ref: dict) -> np.ndarray:
    """Replace the arms of the leg/torso joints with the written arm motion (reference bone lengths)."""
    from notation import ARM
    k = J.copy()
    Rt = np.transpose(body_frame(k), (0, 2, 1))
    raw = ref["clean"]
    for side, (U, F) in arms.items():
        s, e, w = ARM[side]
        lu = float(np.nanmedian(np.linalg.norm(raw[:, e] - raw[:, s], axis=-1)))
        lf = float(np.nanmedian(np.linalg.norm(raw[:, w] - raw[:, e], axis=-1)))
        flip = OUTWARD if side == "R" else np.ones(3)
        old = k[:, w].copy()
        k[:, e] = k[:, s] + lu * np.einsum("fij,fj->fi", Rt, U * flip)
        k[:, w] = k[:, e] + lf * np.einsum("fij,fj->fi", Rt, F * flip)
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
            lines.append(f"  {i + 1}  L {L:<18} R {R:<18} {how}")
    return "\n".join(lines)


def main() -> None:
    import cv2

    from avatar import MHRBody, Renderer
    from generate import regularise_counts
    from mhr_fit import CAM_TO_MODEL, fit_sequence
    ap = argparse.ArgumentParser()
    ap.add_argument("audio")
    ap.add_argument("--bars", type=int, default=8)
    ap.add_argument("--start-bar", type=int, default=2)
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
    if a.writer == "learned":
        import canon_grammar
        model = canon_grammar.learn(base_windows())
        routine = canon_grammar.write_routine(rng, model, bars, section_of)
        print("learned writer:", canon_grammar.check(model, routine))
        table = canon_grammar.shape_table(ref["S"], ref["m"])

        def shape_fn(name, _vocab):
            u, f = table[name]
            from cheer_canon import STRAIGHT
            return {"name": name, "kind": "straight" if name in STRAIGHT else "bent", "u": u, "f": f}
    else:
        routine = write_routine(rng, vocab, grammar, bars, section_of)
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
    bar_beats = [np.array(by_bar[b] + [by_bar[b + 1][0]]) for b in bars]
    t0, t1 = bar_beats[0][0] - 0.3, bar_beats[-1][-1]
    t_out = np.arange(t0, t1, 1 / OUT_FPS)
    J, G0, B0 = lower_body(ref, plan_bars, bar_beats, t_out)
    flat = [c for bar in routine for c in bar]
    beat_t = np.concatenate([bt[:8] for bt in bar_beats] + [bar_beats[-1][8:]])
    flat = flat + [dict(flat[-1], move="hold")]
    signs = list(rng.choice([-1, 1], size=len(flat)))
    arms = {s: arm_track(flat, beat_t, t_out, vocab, s, signs, shape_fn) for s in "LR"}
    K = compose(J, arms, ref)
    body = MHRBody()
    if a.writer == "learned":
        from mhr_fit import WRIST_PARAMS
        B0 = B0.copy()
        B0[:, WRIST_PARAMS] = 0.0  # cheer canon: straight wrists (the reference dancer's sleeves bend them)
    free = None
    if a.writer == "learned":
        from mhr_fit import ARM_PARAMS
        free = ARM_PARAMS  # legs, spine and root stay the reference dancer's: only the arms are written
    g1, b1 = fit_sequence(body, K[:, :17] * CAM_TO_MODEL, G0.astype(np.float32), B0.astype(np.float32), free=free)
    verts, kp = body.posed(g1, b1)
    up = np.median((kp[:, 5] + kp[:, 6]) / 2 - (kp[:, 9] + kp[:, 10]) / 2, axis=0)
    from mhr_fit import place
    verts = place(verts, kp, up)
    # every frame stands on the floor (the reference legs are root-relative: no flight in these loops)
    from scipy.ndimage import uniform_filter1d
    low = uniform_filter1d(verts[..., 1].min(axis=1), size=3, mode="nearest")
    verts[..., 1] -= low[:, None]
    name = a.out or f"gen4-s{a.seed}"
    out = work_root() / "gen" / name
    out.mkdir(parents=True, exist_ok=True)
    doc = {"audio": os.path.basename(a.audio), "bars": bars, "seed": a.seed, "grammar": {k: v for k, v in grammar.items()},
           "reference": {"window": ref["wid"], "member": ref["m"] + 1, "bars": [pb["bar"] for pb in plan_bars]},
           "notation": [[{k: (list(v) if isinstance(v, tuple) else v) for k, v in c.items()} for c in bar] for bar in routine]}
    (out / "routine.json").write_text(json.dumps(doc, ensure_ascii=False, indent=1), encoding="utf-8")
    (out / "sheet.txt").write_text(sheet(routine, bars), encoding="utf-8")
    n = a.members
    xs = (np.arange(n) - (n - 1) / 2) * 1.45
    back = max(1.0, ((n - 1) * 1.45 + 1.8) / (4 * 1.45 + 1.8))
    r = Renderer(body.faces, eye=(0, 1.6 * back, 8.2 * back), target=(0, 0.9, -0.5))
    tmp = out / "preview_raw.avi"
    vw = cv2.VideoWriter(str(tmp), cv2.VideoWriter_fourcc(*"MJPG"), OUT_FPS, (r.W, r.H))
    for fi, t in enumerate(t_out):
        img = r.frame([(verts[fi] + np.array([x, 0, 0], np.float32), False) for x in xs])
        i = int(np.searchsorted(beat_t, t + 1e-6, side="right")) - 1
        if 0 <= i < len(flat) - 1:
            c = flat[i]
            bi = min(i // 8, len(bars) - 1)
            cv2.putText(img, f"{bars[bi]} - {i % 8 + 1}", (28, 46), cv2.FONT_HERSHEY_SIMPLEX, 0.9, (50, 50, 50), 2, cv2.LINE_AA)
            cv2.putText(img, f"L {c['pair'][0]}  /  R {c['pair'][1]}   ({c['move']})", (28, r.H - 32),
                        cv2.FONT_HERSHEY_SIMPLEX, 0.7, (80, 80, 80), 1, cv2.LINE_AA)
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
