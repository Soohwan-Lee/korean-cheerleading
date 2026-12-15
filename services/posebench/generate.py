"""Stage G2-G3 baseline: generate a cheer routine for a song from the 3D move vocabulary and realise it
with real motion.

usage: python generate.py <audio json (beats / counts / sections)> [--members N] [--seed S]
                          [--start-bar B] [--bars K] [--video path-with-audio] [--out name]

G2 grammar: interpolated trigram over oriented poses (left arm position, right arm position, legs),
trained on every member sequence of moves/vocab.json plus its left-right mirror. Only transitions that
real dancers made are allowed, so every count can be realised from a real clip. Song sections with the
same label reuse the same bars; an optional "other side" rule repeats a bar mirrored.

G3 realisation: each generated count is a real member-count (previous landing -> this landing) of the
same oriented pose (mirrored clips allowed), chosen so its start pose matches where the dancer is;
it is time-warped so its landing falls on the target beat, and the join is blended (offset decays over
the first part of the count). Poses are normalised to face the front (turns are not kept in v1).

Outputs in <work_root>/gen/<name>/: routine.json (counts, moves, sources), preview.mp4 (mannequin).
"""

from __future__ import annotations

import argparse
import json
import subprocess
from collections import Counter, defaultdict

import cv2
import numpy as np

from clips import media_root, work_root
from moves import load_sources
from pilot_eval import L_HIP, L_SHO, R_HIP, R_SHO, load_audio, load_session, unit

OUT_FPS = 30
SWAP = [0, 2, 1, 4, 3, 6, 5, 8, 7, 10, 9, 12, 11, 14, 13, 16, 15, 21, 22, 23, 24, 17, 18, 19, 20]

# ---------------------------------------------------------------- motion clips


def normalise(k3: np.ndarray, up: np.ndarray) -> np.ndarray:
    """(F, 25, 3) camera coords -> front-facing body coords: x = dancer's left, y = up, z = forward,
    origin between the hips at floor height, torso length 1."""
    hip = (k3[:, L_HIP] + k3[:, R_HIP]) / 2
    side = k3[:, L_HIP] - k3[:, R_HIP] + k3[:, L_SHO] - k3[:, R_SHO]
    side = side - (side @ up)[:, None] * up
    x = unit(side)
    z = np.cross(x, up)
    R = np.stack([x, np.broadcast_to(up, x.shape), z], axis=1)  # rows
    p = np.einsum("fij,fkj->fki", R, k3 - hip[:, None])
    torso = np.nanmedian(np.linalg.norm((k3[:, L_SHO] + k3[:, R_SHO]) / 2 - hip, axis=-1))
    p /= torso
    floor = np.nanmin(p[:, [13, 14, 15, 16], 1], axis=1)  # knees / ankles touch the floor
    p[:, :, 1] -= floor[:, None]
    return p


def mirror_pose(p: np.ndarray) -> np.ndarray:
    q = p[..., SWAP, :].copy()
    q[..., 0] *= -1
    return q


def build_clips(vocab: dict) -> tuple[dict, list]:
    """oriented pose key -> list of clips {frames (n, 25, 3), src}, from consecutive member-counts."""
    sessions = {}
    for wid, model, audio, members in load_sources():
        S = load_session(wid, model, str(media_root() / audio), members)
        torso = []
        for m in range(S["M"]):
            k = S["k3"][:, m]
            v = (k[:, L_SHO] + k[:, R_SHO]) / 2 - (k[:, L_HIP] + k[:, R_HIP]) / 2
            torso.append(v[~np.isnan(v).any(1)])
        up = unit(np.median(np.concatenate(torso), axis=0))
        sessions[wid] = {"S": S, "norm": [normalise(S["k3"][:, m], up) for m in range(S["M"])]}
    clips = defaultdict(list)
    for seq in vocab["sequences"]:
        sess = sessions[seq["clip"]]
        P = sess["norm"][seq["member"] - 1]
        cs = seq["counts"]
        for a, b in zip(cs, cs[1:]):
            if b["i"] != a["i"] + 1 or b["frame"] <= a["frame"]:
                continue
            fr = P[a["frame"]:b["frame"] + 1]
            if np.isnan(fr[:, :17]).any():
                continue
            fr = np.where(np.isnan(fr), np.repeat(fr[:, 9:11].mean(1, keepdims=True), 25, 1), fr)  # missing hand points -> wrist
            key = (b["arms_LR"][0], b["arms_LR"][1], b["legs"])
            prev = (a["arms_LR"][0], a["arms_LR"][1], a["legs"])
            src = {"clip": seq["clip"], "member": seq["member"], "bar": b["bar"], "count": b["count"]}
            clips[key].append({"frames": fr, "from": prev, "src": src, "mirrored": False})
            mk, mp = (key[1], key[0], key[2]), (prev[1], prev[0], prev[2])
            clips[mk].append({"frames": mirror_pose(fr), "from": mp, "src": src, "mirrored": True})
    return clips, list(sessions)


# ---------------------------------------------------------------- grammar


class Grammar:
    """Interpolated trigram over oriented poses with mirror augmentation; support = observed bigrams."""

    def __init__(self, vocab: dict, lambdas=(0.5, 0.35, 0.15)):
        self.uni, self.bi, self.tri = Counter(), defaultdict(Counter), defaultdict(Counter)
        self.lam = lambdas
        for seq in vocab["sequences"]:
            for mirror in (False, True):
                toks = [((c["arms_LR"][1], c["arms_LR"][0], c["legs"]) if mirror else (c["arms_LR"][0], c["arms_LR"][1], c["legs"]), c["i"])
                        for c in seq["counts"]]
                for k, (t, i) in enumerate(toks):
                    self.uni[t] += 1
                    if k >= 1 and toks[k - 1][1] == i - 1:
                        self.bi[toks[k - 1][0]][t] += 1
                        if k >= 2 and toks[k - 2][1] == i - 2:
                            self.tri[(toks[k - 2][0], toks[k - 1][0])][t] += 1
        self.n_uni = sum(self.uni.values())

    def dist(self, p2, p1) -> dict:
        cand = self.bi.get(p1) or self.uni
        bt, tt = sum(self.bi[p1].values()) or 1, sum(self.tri[(p2, p1)].values()) or 1
        out = {}
        for t in cand:
            out[t] = (self.lam[0] * self.tri[(p2, p1)][t] / tt + self.lam[1] * self.bi[p1][t] / bt
                      + self.lam[2] * self.uni[t] / self.n_uni)
        s = sum(out.values())
        return {t: v / s for t, v in out.items()}

    def sample(self, rng, p2, p1, temp=1.0, ban=()):
        d = {t: v for t, v in self.dist(p2, p1).items() if t not in ban} or self.dist(p2, p1)
        keys = list(d)
        w = np.array([d[k] for k in keys]) ** (1 / temp)
        return keys[rng.choice(len(keys), p=w / w.sum())]


def mirror_key(t):
    return (t[1], t[0], t[2])


# ---------------------------------------------------------------- generation


def generate(grammar: Grammar, clips: dict, n_bars: int, sections: list[str], rng, other_side_p=0.2, max_hold=3):
    seq: list[tuple] = []
    runs: dict[str, tuple[int, int]] = {}  # section label -> (first bar, length) of its first run
    run_start = 0
    for bar in range(n_bars):
        lab = sections[bar] if bar < len(sections) else None
        if bar == 0 or lab != sections[bar - 1]:
            run_start = bar
        if lab is not None:
            if lab not in runs:
                runs[lab] = (bar, 1)
            elif runs[lab][0] + runs[lab][1] == bar:
                runs[lab] = (runs[lab][0], runs[lab][1] + 1)
            else:
                b0, length = runs[lab]
                src = b0 + (bar - run_start)
                if src < b0 + length:  # the same section again: reuse its bars (a chorus repeats)
                    seq += seq[src * 8:(src + 1) * 8]
                    continue
        if bar % 2 == 1 and rng.random() < other_side_p:
            seq += [mirror_key(t) for t in seq[-8:]]  # the same 8 counts on the other side
            continue
        for _ in range(8):
            p1 = seq[-1] if seq else max(grammar.uni, key=grammar.uni.get)
            p2 = seq[-2] if len(seq) > 1 else p1
            ban = {p1} if len(seq) >= max_hold and len(set(seq[-max_hold:])) == 1 else set()
            ban |= {t for t in grammar.uni if t not in clips}
            seq.append(grammar.sample(rng, p2, p1, ban=ban))
    return seq[: n_bars * 8]


def realise(seq: list[tuple], clips: dict, beat_times: np.ndarray, rng, start_pose=None, top_k=3):
    """Pick a real clip per count and time-warp it so its landing hits the beat; returns (frames, picks)."""
    t_out = np.arange(beat_times[0], beat_times[-1], 1 / OUT_FPS)
    out = np.zeros((len(t_out), 25, 3))
    cur = start_pose
    picks = []
    prev_key = None
    for k in range(1, len(beat_times)):
        key = seq[k]
        cands = clips[key]
        def cost(c):
            d = 0.0 if cur is None else float(np.linalg.norm(c["frames"][0, :17] - cur[:17], axis=-1).mean())
            return d + (0.3 if prev_key is not None and c["from"] != prev_key else 0.0)
        ranked = sorted(cands, key=cost)[:top_k]
        c = ranked[rng.integers(len(ranked))]
        fr = c["frames"]
        cur_before = cur
        # time-warp: the clip's first frame -> previous beat, last frame -> this beat
        sel = (t_out >= beat_times[k - 1]) & (t_out < beat_times[k] + (1e-9 if k == len(beat_times) - 1 else 0))
        u = (t_out[sel] - beat_times[k - 1]) / (beat_times[k] - beat_times[k - 1])
        x = u * (len(fr) - 1)
        i0 = np.floor(x).astype(int).clip(0, len(fr) - 1)
        i1 = (i0 + 1).clip(0, len(fr) - 1)
        w = (x - i0)[:, None, None]
        seg = fr[i0] * (1 - w) + fr[i1] * w
        if cur is not None:  # blend the join: the start offset decays over the first 40% of the count
            off = cur - fr[0]
            decay = np.clip(1 - u / 0.4, 0, 1)[:, None, None]
            seg = seg + off[None] * decay * (0.5 - 0.5 * np.cos(np.pi * decay))
        out[sel] = seg
        cur = fr[-1]
        prev_key = key
        gap = 0.0 if cur_before is None else float(np.linalg.norm(fr[0, :17] - cur_before[:17], axis=-1).mean())
        picks.append({**c["src"], "mirrored": c["mirrored"], "join_gap": round(gap, 3)})
    return t_out, out, picks


# ---------------------------------------------------------------- render

BONES = [(5, 7), (7, 9), (6, 8), (8, 10), (11, 13), (13, 15), (12, 14), (14, 16)]
LIMB_W = {(5, 7): 0.26, (7, 9): 0.22, (6, 8): 0.26, (8, 10): 0.22, (11, 13): 0.34, (13, 15): 0.28, (12, 14): 0.34, (14, 16): 0.28}


def draw_figure(img, P, cx, base_y, s, tone):
    """A neutral mannequin: capsule limbs, torso shape and head, drawn back to front."""
    def xy(j):
        return np.array([cx + P[j, 0] * s, base_y - P[j, 1] * s])
    fill = np.array(tone, float)
    parts = []
    torso = np.array([xy(5), xy(6), xy(12), xy(11)], np.int32)
    parts.append((float(P[[5, 6, 11, 12], 2].mean()), "torso", torso))
    for a, b in BONES:
        parts.append((float((P[a, 2] + P[b, 2]) / 2), "limb", (a, b)))
    for side, (w, tip) in {"L": (9, 19), "R": (10, 23)}.items():
        parts.append((float(P[w, 2]) + 0.01, "hand", (w, tip)))
    parts.sort(key=lambda p: p[0])  # far (negative z = away from the viewer) first
    outline = tuple(int(v * 0.55) for v in fill)
    for z, kind, data in parts:
        shade = tuple(int(np.clip(v * (0.88 + 0.12 * np.tanh(z * 2)), 0, 255)) for v in fill)
        if kind == "torso":
            cv2.fillConvexPoly(img, data, shade, cv2.LINE_AA)
            cv2.polylines(img, [data], True, outline, 2, cv2.LINE_AA)
        elif kind == "limb":
            a, b = data
            w = max(int(LIMB_W[(a, b)] * s * 0.5), 3)
            p0, p1 = tuple(xy(a).astype(int)), tuple(xy(b).astype(int))
            cv2.line(img, p0, p1, outline, w + 3, cv2.LINE_AA)
            cv2.line(img, p0, p1, shade, w, cv2.LINE_AA)
            cv2.circle(img, p1, w // 2 + 1, shade, -1, cv2.LINE_AA)
        else:
            w_, tip = data
            c = (xy(w_) * 0.4 + xy(tip) * 0.6).astype(int)
            cv2.circle(img, tuple(c), max(int(0.11 * s), 3), outline, -1, cv2.LINE_AA)
            cv2.circle(img, tuple(c), max(int(0.11 * s) - 2, 2), shade, -1, cv2.LINE_AA)
    sh = (xy(5) + xy(6)) / 2
    head_c = sh + np.array([0, -0.42 * s])
    cv2.line(img, tuple(sh.astype(int)), tuple((sh + np.array([0, -0.2 * s])).astype(int)), outline, int(0.14 * s), cv2.LINE_AA)
    cv2.circle(img, tuple(head_c.astype(int)), int(0.25 * s), outline, -1, cv2.LINE_AA)
    cv2.circle(img, tuple(head_c.astype(int)), int(0.25 * s) - 2, tuple(int(v) for v in fill), -1, cv2.LINE_AA)


def render(path, t_out, members: list[np.ndarray], labels, beat_times, bar_of, count_of, W=1280, Hh=720):
    vw = cv2.VideoWriter(str(path), cv2.VideoWriter_fourcc(*"mp4v"), OUT_FPS, (W, Hh))
    n = len(members)
    s = Hh * 0.17
    xs = [W * (i + 1) / (n + 1) for i in range(n)]
    tones = [(196, 190, 184)] * n
    for fi, t in enumerate(t_out):
        img = np.full((Hh, W, 3), 246, np.uint8)
        cv2.rectangle(img, (0, int(Hh * 0.8)), (W, Hh), (232, 232, 230), -1)
        k = int(np.searchsorted(beat_times, t, side="right"))
        for m in range(n):
            draw_figure(img, members[m][fi], xs[m], Hh * 0.8, s, tones[m])
        if 0 < k <= len(labels):
            idx = min(k, len(labels) - 1)
            cv2.putText(img, f"bar {bar_of[idx]}  count {count_of[idx]}", (24, 40), cv2.FONT_HERSHEY_SIMPLEX, 0.8, (40, 40, 40), 2, cv2.LINE_AA)
            cv2.putText(img, labels[idx], (24, Hh - 30), cv2.FONT_HERSHEY_SIMPLEX, 0.7, (60, 60, 60), 1, cv2.LINE_AA)
        vw.write(img)
    vw.release()


# ---------------------------------------------------------------- main


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("audio")
    ap.add_argument("--members", type=int, default=5)
    ap.add_argument("--seed", type=int, default=0)
    ap.add_argument("--start-bar", type=int, default=2)
    ap.add_argument("--bars", type=int, default=8)
    ap.add_argument("--video", help="source of the song audio for the preview (local only)")
    ap.add_argument("--out", default="demo")
    ap.add_argument("--other-side", type=float, default=0.2)
    ap.add_argument("--jitter-ms", type=float, default=20.0)
    a = ap.parse_args()
    rng = np.random.default_rng(a.seed)

    vocab = json.loads((work_root() / "moves" / "vocab.json").read_text(encoding="utf-8"))
    pos = {p["id"]: p for p in vocab["arm_positions"]}
    clips, train = build_clips(vocab)
    grammar = Grammar(vocab)

    audio = load_audio(a.audio)
    counts = audio["counts"]
    bars_idx = [i for i, c in enumerate(counts) if c["count"] == 1]
    start = bars_idx[min(a.start_bar, len(bars_idx) - 1)]
    n_counts = min(a.bars * 8, len(counts) - start - 1)
    sel = counts[start:start + n_counts + 1]
    beat_times = np.array([c["t"] for c in sel])
    secs = audio.get("sections", [])
    sec_of_bar = []
    for b in range(a.bars):
        t = beat_times[min(b * 8, len(beat_times) - 1)]
        sec_of_bar.append(next((s["label"] for s in secs if s["start"] <= t < s["end"]), None))

    seq = generate(grammar, clips, a.bars, sec_of_bar, rng, other_side_p=a.other_side)
    seq = [seq[0]] + seq  # the pose held before the first count
    seq = seq[: len(beat_times)]

    # unison: one realisation (the same real clip per count) for the group; each member gets a small
    # constant timing offset (people never hit together to the millisecond; ~20 ms spread)
    first = clips[seq[0]][0]["frames"][-1]
    t_out, frames, picks0 = realise(seq, clips, beat_times, rng, start_pose=first)
    members = []
    for m in range(a.members):
        delta = float(rng.normal(0, a.jitter_ms / 1000)) if m else 0.0
        idx = np.clip(np.arange(len(t_out)) - delta * OUT_FPS, 0, len(t_out) - 1)
        i0 = np.floor(idx).astype(int)
        i1 = np.minimum(i0 + 1, len(t_out) - 1)
        w = (idx - i0)[:, None, None]
        members.append(frames[i0] * (1 - w) + frames[i1] * w)
    def name(t):
        l, r, legs = t
        cheer = None
        from moves import CHEER_SHAPES
        pair = (pos[l]["name"], pos[r]["name"])
        cheer = CHEER_SHAPES.get(pair) or CHEER_SHAPES.get(pair[::-1])
        arms = cheer or f"L {pos[l]['name']} / R {pos[r]['name']}"
        return arms + ("" if legs == "stand" else f" + {legs}")

    labels = [name(t) for t in seq]
    # novelty: share of generated 4-grams that appear in a training sequence (mirror-aware)
    train4 = set()
    for s_ in vocab["sequences"]:
        toks = [(c["arms_LR"][0], c["arms_LR"][1], c["legs"]) for c in s_["counts"]]
        for k in range(len(toks) - 3):
            g = tuple(toks[k:k + 4])
            train4.add(g)
            train4.add(tuple(mirror_key(x) for x in g))
    gen4 = [tuple(seq[k:k + 4]) for k in range(1, len(seq) - 3)]
    copied = float(np.mean([g in train4 for g in gen4])) if gen4 else float("nan")
    holds = float(np.mean([seq[k] == seq[k - 1] for k in range(1, len(seq))]))

    out = work_root() / "gen" / a.out
    out.mkdir(parents=True, exist_ok=True)
    routine = {"audio": a.audio.split("\\")[-1], "bars": a.bars, "members": a.members, "seed": a.seed,
               "trained_on": len(train), "copied_4gram_share": round(copied, 3), "hold_share": round(holds, 3),
               "mean_join_gap": round(float(np.mean([p["join_gap"] for p in picks0])), 3),
               "counts": [{"t": round(float(beat_times[k]), 3), "bar": sel[k]["bar"], "count": sel[k]["count"],
                           "move": labels[k], "arms_LR": [int(seq[k][0]), int(seq[k][1])], "legs": seq[k][2],
                           "source": picks0[k - 1] if k else None} for k in range(len(seq))]}
    (out / "routine.json").write_text(json.dumps(routine, ensure_ascii=False, indent=1), encoding="utf-8")
    raw = out / "preview_raw.mp4"
    render(raw, t_out, members, labels, beat_times, [c["bar"] for c in sel], [c["count"] for c in sel])
    final = out / "preview.mp4"
    cmd = ["ffmpeg", "-y", "-loglevel", "error", "-i", str(raw)]
    if a.video:
        cmd += ["-ss", f"{beat_times[0]:.3f}", "-i", a.video, "-map", "0:v", "-map", "1:a", "-shortest", "-c:a", "aac"]
    cmd += ["-c:v", "libx264", "-pix_fmt", "yuv420p", "-crf", "23", str(final)]
    subprocess.run(cmd, check=True)
    raw.unlink()
    print(f"{len(seq)} counts, {a.members} members; holds {holds:.2f}, copied 4-grams {copied:.2f}, "
          f"mean join gap {routine['mean_join_gap']} torso -> {final}")
    for k in range(0, min(len(seq), 17)):
        print(f"  {sel[k]['bar']}-{sel[k]['count']}: {labels[k]}")


if __name__ == "__main__":
    main()
