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
import subprocess
from collections import Counter, defaultdict

import numpy as np

from clips import media_root, work_root
from generate import OUT_FPS, MeshSource, jittered, mirror_pose, normalise, regularise_counts, render_mesh
from moves import CHEER_SHAPES, load_sources
from motion_units import foot_tracks
from pilot_eval import L_HIP, L_SHO, R_HIP, R_SHO, load_audio, load_session, members_from_tracks, unit

BODY_KP = list(range(5, 17))  # shoulders .. ankles: the boundary pose
JOIN_S = 0.25
LOW_W = 0.3  # floor work (kneel / squat for most of a unit) is used sparingly, never twice in a row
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


def majority_side(pattern: str | None, m: int) -> bool | None:
    """Was member m (0-based) in the group's majority at a graded count? None when not graded/unclear."""
    if not pattern or pattern.startswith("unclear"):
        return None
    main, _, tag = pattern.partition(" / wrong side ")
    if tag and str(m + 1) in tag.split(","):
        return False
    if main.startswith("unison"):
        return True
    if main.startswith("outlier"):
        return str(m + 1) not in main.split(" ", 1)[1].split(",")
    if "groups" in main:
        first = main.split("groups ", 1)[1].split(" | ")[0]
        return str(m + 1) in first.split(",")
    return None


def build_units(vocab: dict) -> tuple[list[dict], dict]:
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
        k2, _, _ = members_from_tracks(z2["kp"], S["boxes"], S["tids"], S["M"])
        lift = [jump_height(np.nan_to_num(foot_tracks(k2[:, m], S["k3"][:, m], S["fps"])["low_foot_lift"]), S["fps"])
                for m in range(S["M"])]
        ev_path = S["d"] / f"eval_{model}.json"
        ev = json.loads(ev_path.read_text(encoding="utf-8")) if ev_path.exists() else {"per_count": [], "own_part_members": []}
        sessions[wid] = {"S": S, "model": model, "norm": [normalise(S["k3"][:, m], up) for m in range(S["M"])],
                         "lift": lift, "pattern": {round(r["t"], 2): r["pattern"] for r in ev["per_count"]},
                         "own_part": set(ev.get("own_part_members", []))}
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
            if m + 1 in sess["own_part"]:
                continue
            side = [majority_side(sess["pattern"].get(round(x["t"], 2)), m) for x in cs[1:]]
            if any(x is False for x in side):
                continue  # the member was doing another part than the group here
            units.append({"wid": seq["clip"], "m": m, "L": L, "half": 0 if c["count"] == 1 else 1, "bar": c["bar"],
                          "tokens": [(x["arms_LR"][0], x["arms_LR"][1], x["legs"]) for x in cs[1:]],
                          "steps": [x.get("step") for x in cs[1:]], "motion": [x["motion"] for x in cs[1:]],
                          "start": P[0], "end": P[-1], "mirrored": False})
    # every unit can also be done on the other side
    mirrored = []
    for u in units:
        mirrored.append({**u, "mirrored": True, "start": mirror_pose(u["start"]), "end": mirror_pose(u["end"]),
                         "tokens": [(b, a, legs) for a, b, legs in u["tokens"]]})
    return units + mirrored, sessions


def pose_gap(a: np.ndarray, b: np.ndarray) -> float:
    return float(np.linalg.norm(a[BODY_KP] - b[BODY_KP], axis=-1).mean())


def plan_routine(units, n_bars, sections, rng, other_side_p=0.35, top_k=5, hold_target=0.2):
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
                    + HOLD_W * abs(holds - hold_target) + (LOW_W if low else 0.0) + (9.0 if low and prev_low[0] else 0.0))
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
                u2 = next(x for x in units if x["wid"] == u1["wid"] and x["m"] == u1["m"] and x["L"] == u1["L"]
                          and x["mirrored"] != u1["mirrored"])
                g2 = pose_gap(u2["start"], u1["end"])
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
    """Mesh frames of a unit: the source member's MHR pose per frame on the neutral body, facing front,
    feet on the floor, plus the jump height measured in the source video."""

    def __init__(self, sessions):
        self.src = MeshSource({w: {"S": s["S"], "model": s["model"]} for w, s in sessions.items()})
        self.sessions = sessions

    def __call__(self, u) -> np.ndarray:
        v = self.src({"wid": u["wid"], "m": u["m"], "fa": u["L"][0], "fb": u["L"][-1], "mirrored": u["mirrored"]})
        lift = self.sessions[u["wid"]]["lift"][u["m"]][u["L"][0]:u["L"][-1] + 1]
        v = v.copy()
        v[..., 1] += (lift * SHOULDER_TO_ANKLE_M)[:, None].astype(np.float32)
        return v


def realise(plan, beat_times: np.ndarray, get) -> tuple[np.ndarray, np.ndarray]:
    """Time-warp each unit so its count landings fall on the target beats; blend at unit joins."""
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
        i0 = np.floor(x).astype(int).clip(0, len(fr) - 1)
        i1 = (i0 + 1).clip(0, len(fr) - 1)
        w = (x - i0)[:, None, None]
        seg = fr[i0] * (1 - w) + fr[i1] * w
        if prev_last is not None:
            d = np.clip(1 - (t_out[sel] - T[0]) / JOIN_S, 0, 1)
            ease = (0.5 - 0.5 * np.cos(np.pi * d))[:, None, None]
            seg = seg + (prev_last - fr[0])[None] * ease
        out[sel] = seg
        prev_last = fr[-1]
    return t_out, out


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
    a = ap.parse_args()
    rng = np.random.default_rng(a.seed)

    vocab = json.loads((work_root() / "moves" / "vocab.json").read_text(encoding="utf-8"))
    pos = {p["id"]: p for p in vocab["arm_positions"]}
    units, sessions = build_units(vocab)
    print(f"{len(units) // 2} real 4-count units (+ mirrors) from {len(sessions)} clips")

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
    plan = plan_routine(units, n_bars, sections, rng, other_side_p=a.other_side, hold_target=data_holds)
    mesh = UnitMesh(sessions)
    t_out, track = realise(plan, beat_times, mesh)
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
    routine = {"audio": a.audio.split("\\")[-1], "bars": n_bars, "members": a.members, "seed": a.seed,
               "units": [{"source": {"clip": u["wid"], "member": u["m"] + 1, "bar": u["bar"], "half": u["half"] + 1},
                          "mirrored": u["mirrored"], "join_gap": round(g, 3), "moves": labels[1 + 4 * k:5 + 4 * k]}
                         for k, (u, g) in enumerate(plan)],
               "hold_share": round(holds, 3), "data_hold_share": round(data_holds, 3),
               "mean_join_gap": round(float(np.mean([g for _, g in plan[1:]])), 3),
               "distinct_sources": len({(u["wid"], u["m"], u["bar"]) for u, _ in plan})}
    (out / "routine.json").write_text(json.dumps(routine, ensure_ascii=False, indent=1), encoding="utf-8")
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
          f"mean join gap {routine['mean_join_gap']} torso; sources {routine['distinct_sources']} -> {final}")
    for k, (u, g) in enumerate(plan[:8]):
        print(f"  unit {k}: {'mirror ' if u['mirrored'] else ''}gap {g:.2f} :: " + " | ".join(labels[1 + 4 * k:5 + 4 * k]))


if __name__ == "__main__":
    main()
