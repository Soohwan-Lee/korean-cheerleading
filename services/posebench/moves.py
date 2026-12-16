"""Stage G1: a basic-move vocabulary from 3D poses on the beat grid.

usage: python moves.py            (sources listed in <work_root>/moves/sources.tsv:
                                    window id, model, audio json relative to KC_MEDIA_ROOT, members)

Unit = one member, one count (where the group lands on the beat). Each arm's shape at the landing
(upper-arm + forearm direction in the dancer's body frame; left arms mirrored into the right-arm
frame so both arms share one alphabet) is clustered; clusters get rule-based names from geometry.
Leg states come from rules. A pose token = (left arm state, right arm state, leg state) with left-right
mirrors folded into one token + a side flag. Count tokens add the motion type (hit / hold / flow), and
each bar's 8 count tokens form a phrase; repeated (or mirrored) phrases are grouped.

v2 adds what happens BETWEEN landings: each arm's path from the previous landing (stay, direct, punch,
circle, roll, via; see motion_units) and the feet's step in the count (plant, tap, step out, close,
step, kick, knee up, jump; kneel / squat / lunge come from the leg pose). The report lists the
transition types between arm positions and the most common step patterns over 2 and 4 counts.

Outputs in <work_root>/moves/: vocab.json, arm_states.jpg, pose_tokens.jpg (crops from the videos,
private like the videos themselves).
"""

from __future__ import annotations

import json
from collections import Counter, defaultdict
from itertools import pairwise

import cv2
import numpy as np
from scipy.cluster.hierarchy import fcluster, linkage
from scipy.spatial.distance import squareform

from clips import media_root, work_root
from geom3d import angle, unit
from motion_units import arm_dirs, classify_path, foot_tracks, step_in_count
from session_io import load_session
from track_stitch import members_from_tracks

ARM_LINK_DEG = 25.0  # average-linkage cut: same scale as the evaluation's ok band for arms
MIN_SHARE = 0.004  # arm clusters smaller than this share of samples are folded into their nearest state
HOLD_DEG = 15.0  # arm change from the previous landing below which a count is a hold
FLIP = np.array([-1.0, 1.0, 1.0])

# ---------------------------------------------------------------- naming


def _elev(v: np.ndarray) -> float:
    return float(np.degrees(np.arcsin(np.clip(v[1], -1, 1))))


def _horiz(v: np.ndarray) -> str:
    """Horizontal heading of a canonical right-arm vector: out (to the side), front, across, back."""
    out, fwd = -v[0], v[2]
    if abs(out) >= abs(fwd):
        return "out" if out > 0 else "across"
    return "front" if fwd > 0 else "back"


def name_arm(u: np.ndarray, f: np.ndarray) -> tuple[str, str]:
    """(english, korean) name of a canonical right arm from its upper-arm and forearm directions."""
    elbow = float(angle(u, f))
    h = unit(u + 0.9 * f)  # shoulder -> hand
    e, hz = _elev(h), _horiz(h)
    fe, fx = _elev(f), -f[0]
    if elbow >= 50:
        if e > 30 and (fx < -0.3 or elbow >= 110):
            return "hand to head", "머리 위/옆에 손"
        if fe > 45 and _elev(u) > -45:
            return "bent up (dagger)", "팔꿈치 굽혀 위로"
        if e < -25 and fx < -0.4:
            return "hand on hip", "허리에 손"
        if fx < -0.5 and f[2] > -0.2:
            return "across the chest", "가슴 앞 접기"
        if elbow >= 120:
            return "folded", "팔 접기"
    if e > 55:
        base = ("up", "위로")
    elif e > 25:
        base = {"out": ("high diagonal", "대각 위"), "front": ("front high", "앞 위")}.get(hz, ("up across", "위 안쪽"))
    elif e > -25:
        base = {"out": ("side", "옆 수평"), "front": ("front", "앞으로"), "across": ("across", "안쪽 수평")}.get(hz, ("back", "뒤로"))
    elif e > -65:
        base = {"out": ("low diagonal", "대각 아래"), "front": ("front low", "앞 아래")}.get(hz, ("low across", "아래 안쪽"))
    else:
        base = ("down", "아래로")
    if elbow >= 50:
        return base[0] + " bent", base[1] + " (굽힘)"
    return base[0] + " straight", base[1] + " 뻗기"


# whole-pose names when both arms match a known cheer shape (by the English arm name)
CHEER_SHAPES = {
    ("high diagonal straight", "high diagonal straight"): "High V",
    ("low diagonal straight", "low diagonal straight"): "Low V",
    ("side straight", "side straight"): "T",
    ("up straight", "up straight"): "Touchdown",
    ("hand on hip", "hand on hip"): "Hands on hips",
    ("high diagonal straight", "low diagonal straight"): "Diagonal",
    ("bent up (dagger)", "bent up (dagger)"): "Daggers / goal post",
    ("front straight", "front straight"): "Punch front (both)",
    ("down straight", "down straight"): "Arms down",
}


def leg_state(d: dict[str, np.ndarray], f: int) -> str:
    th = {s: d[f"{s} thigh"][f] for s in "LR"}
    sh = {s: d[f"{s} shin"][f] for s in "LR"}
    if any(np.isnan(v).any() for v in list(th.values()) + list(sh.values())):
        return "unknown"
    knee = {s: float(angle(th[s], sh[s])) for s in "LR"}
    # order matters: a kneel has one thigh horizontal, so it is tested before a leg lift
    other = {"L": "R", "R": "L"}
    for s in "LR":
        if abs(_elev(sh[s])) < 35 and sh[s][2] < -0.3 and knee[s] > 60:
            # shin folded back: a kneel when the other knee is bent too, a heel kick when it is straight
            return "kneel" if knee[other[s]] > 50 else "heel kick"
    if min(knee.values()) > 45:
        return "squat"
    if any(_elev(th[s]) > -35 and knee["L" if s == "R" else "R"] < 30 for s in "LR"):
        return "leg lift"
    if max(knee.values()) > 40 and min(knee.values()) < 25:
        return "lunge"
    return "stand"


LEG_KO = {"stand": "서기", "kneel": "무릎 꿇기", "heel kick": "한 발 뒤로 차올리기", "squat": "앉기(스쿼트)", "lunge": "런지", "leg lift": "다리 들기", "unknown": "?"}

# ---------------------------------------------------------------- data


def name_of_pos(positions: list[dict], k: int) -> str:
    return next(p["name"] for p in positions if p["id"] == k)


def load_sources() -> list[tuple[str, str, str, int | None]]:
    path = work_root() / "moves" / "sources.tsv"
    rows = []
    for line in path.read_text(encoding="utf-8").splitlines():
        if line.strip() and not line.startswith("#"):
            wid, model, audio, members = (line.split("\t") + [""])[:4]
            rows.append((wid, model, audio, int(members) if members.strip() else None))
    return rows


def load_source_meta() -> dict[str, dict]:
    """Optional columns 5-6 of sources.tsv: style group of the squad (e.g. "base" for the squads whose
    basic moves are the reference) and the reference member (1-based, left to right) whose performance
    is preferred as a move's representative. Window id -> {"style": str | None, "ref": int | None}."""
    path = work_root() / "moves" / "sources.tsv"
    out = {}
    for line in path.read_text(encoding="utf-8").splitlines():
        if line.strip() and not line.startswith("#"):
            c = (line.rstrip("\r").split("\t") + ["", ""])
            out[c[0]] = {"style": c[4].strip() or None, "ref": int(c[5]) if c[5].strip() else None}
    return out


def arm_vec(d: dict[str, np.ndarray], side: str, f: int) -> np.ndarray:
    """(6,) upper arm + forearm direction, in the canonical right-arm frame."""
    u, fo = d[f"{side} upper arm"][f], d[f"{side} forearm"][f]
    if side == "L":
        u, fo = u * FLIP, fo * FLIP
    return np.concatenate([u, fo])


def arm_dist_matrix(X: np.ndarray) -> np.ndarray:
    """Mean of the upper-arm and forearm angles between all pairs, degrees."""
    U, F = X[:, :3], X[:, 3:]
    du = np.degrees(np.arccos(np.clip(U @ U.T, -1, 1)))
    df = np.degrees(np.arccos(np.clip(F @ F.T, -1, 1)))
    D = (du + df) / 2
    np.fill_diagonal(D, 0)
    return D


def main() -> None:
    out_dir = work_root() / "moves"
    samples = []  # one per (session, member, count)
    sessions = []
    for wid, model, audio, members in load_sources():
        S = load_session(wid, model, str(media_root() / audio), members)
        z2 = np.load(S["d"] / f"pose_{model}.npz")
        k2, _, _ = members_from_tracks(z2["kp"], S["boxes"], S["tids"], S["M"], fps=S["fps"], app=S.get("app"))
        sessions.append({"wid": wid, "S": S, "k2": k2})
        si = len(sessions) - 1
        bi = S["beat_idx"]
        feet = [foot_tracks(k2[:, m], S["k3"][:, m], S["fps"]) for m in range(S["M"])]
        adirs = [{a: arm_dirs(S["k3"][:, m], a) for a in "LR"} for m in range(S["M"])]
        for i in np.where(S["beats_in"])[0]:
            f = int(bi[i])
            c = S["counts"][i]
            for m in range(S["M"]):
                d = S["dirs"][m]
                if any(np.isnan(d[n][f]).any() for n in ("L upper arm", "L forearm", "R upper arm", "R forearm")):
                    continue
                legs = leg_state(d, f)
                # the motion INTO this landing: arm paths and the feet over the previous count
                paths, step = {}, {"step": "unknown"}
                if i > 0:
                    f0 = int(bi[i - 1])
                    for a in "LR":
                        r = classify_path(adirs[m][a][f0:f + 1])
                        paths[a] = r["kind"] if r else None
                        if r and r["kind"] in ("circle", "roll"):
                            paths[a + "_sweep"] = r["front_sweep_deg"]
                    step = step_in_count(feet[m], f0, f)
                step_name = step["step"]
                if legs in ("kneel", "squat", "lunge") and step_name not in ("jump",):
                    step_name = legs  # going down / staying down reads as the leg pose, not a knee lift
                samples.append({"s": si, "m": m, "i": int(i), "f": f, "bar": int(c["bar"]), "count": int(c["count"]),
                                "t": float(S["beats"][i]), "L": arm_vec(d, "L", f), "R": arm_vec(d, "R", f),
                                "legs": legs, "hit": bool(np.isfinite(S["offsets"][i, m])),
                                "hold_group": bool(S["is_hold"][i]), "path_L": paths.get("L"), "path_R": paths.get("R"),
                                "sweep_L": paths.get("L_sweep"), "sweep_R": paths.get("R_sweep"),
                                "step": step_name, "step_foot": step.get("foot")})
    print(f"{len(samples)} member-counts from {len(sessions)} clips")

    # --- per-arm states: cluster every arm sample (both sides in one alphabet)
    X = np.array([s[a] for s in samples for a in ("L", "R")])
    D = arm_dist_matrix(X)
    Z = linkage(squareform(D, checks=False), method="average")
    lab = fcluster(Z, t=ARM_LINK_DEG, criterion="distance") - 1
    sizes = Counter(lab)
    keep = [c for c, n in sizes.items() if n >= MIN_SHARE * len(X)]
    medoid = {c: int(np.where(lab == c)[0][np.argmin(D[np.ix_(lab == c, lab == c)].sum(1))]) for c in keep}
    # fold tiny clusters into the nearest kept state
    to_medoid = D[:, [medoid[c] for c in keep]]
    lab = np.array([keep[int(np.argmin(to_medoid[j]))] if lab[j] not in medoid else lab[j] for j in range(len(X))])
    order = sorted(keep, key=lambda c: -int((lab == c).sum()))
    state_id = {c: k for k, c in enumerate(order)}
    states = []
    for c in order:
        j = medoid[c]
        en, ko = name_arm(X[j, :3], X[j, 3:])
        members_d = D[j, lab == c]
        states.append({"id": state_id[c], "name": en, "name_ko": ko, "n": int((lab == c).sum()),
                       "spread_deg": round(float(np.median(members_d)), 1),
                       "upper_arm": [round(float(v), 3) for v in X[j, :3]], "forearm": [round(float(v), 3) for v in X[j, 3:]],
                       "medoid_sample": j})
    # names must be unique to read the sheets: suffix repeats
    seen: Counter = Counter()
    for st in states:
        seen[st["name"]] += 1
        if seen[st["name"]] > 1:
            k = seen[st["name"]]
            st["name"], st["name_ko"] = f"{st['name']} #{k}", f"{st['name_ko']} #{k}"
    for k, s in enumerate(samples):
        s["Ls"], s["Rs"] = state_id[lab[2 * k]], state_id[lab[2 * k + 1]]

    # --- named arm positions (the vocabulary level): fine clusters that share a rule name. The fine
    # states stay as variants (used to pick real motion); the grammar works on positions.
    totals: Counter = Counter()
    for st in states:
        st["base"] = st["name"].split(" #")[0]
        totals[st["base"]] += st["n"]
    pos_id = {n: k for k, (n, _) in enumerate(totals.most_common())}
    positions = []
    for n, k in pos_id.items():
        var = [st for st in states if st["base"] == n]
        positions.append({"id": k, "name": n, "name_ko": var[0]["name_ko"].split(" #")[0], "n": totals[n],
                          "variants": [st["id"] for st in var]})
    for st in states:
        st["position"] = pos_id[st.pop("base")]
    for s in samples:
        s["Lp"], s["Rp"] = states[s["Ls"]]["position"], states[s["Rs"]]["position"]

    # --- pose tokens with mirror folding: (L, R, legs) and its mirror (R, L, legs) are one token
    tok_counter: Counter = Counter()
    for s in samples:
        a, b = s["Lp"], s["Rp"]
        s["tok"] = (min(a, b), max(a, b), s["legs"])
        s["side"] = "sym" if a == b else ("L" if a < b else "R")  # which arm carries the lower state id
        tok_counter[s["tok"]] += 1
    tok_ids = {t: k for k, (t, _) in enumerate(tok_counter.most_common())}
    name_of = {p["id"]: p for p in positions}
    tokens = []
    for t, n in tok_counter.most_common():
        a, b, legs = t
        pair = (name_of[a]["name"], name_of[b]["name"])
        cheer = CHEER_SHAPES.get(pair) or CHEER_SHAPES.get(pair[::-1])
        label_ko = (f"양팔 {name_of[a]['name_ko']}" if a == b else f"한팔 {name_of[a]['name_ko']} + 한팔 {name_of[b]['name_ko']}")
        tokens.append({"id": tok_ids[t], "arms": [a, b], "legs": legs, "n": n, "cheer_name": cheer,
                       "name_ko": label_ko + (f" / {LEG_KO[legs]}" if legs != "stand" else "")})

    # --- count tokens and motion type, per member sequence
    by_member = defaultdict(list)
    for s in samples:
        by_member[(s["s"], s["m"])].append(s)
    for seq in by_member.values():
        seq.sort(key=lambda s: s["i"])
        prev = None
        for s in seq:
            if prev is not None and prev["i"] == s["i"] - 1:
                change = max(float(angle(prev["L"][:3], s["L"][:3])), float(angle(prev["R"][:3], s["R"][:3])),
                             float(angle(prev["L"][3:], s["L"][3:])), float(angle(prev["R"][3:], s["R"][3:])))
            else:
                change = np.nan
            s["motion"] = "hold" if change < HOLD_DEG else ("hit" if s["hit"] else "flow")
            prev = s

    # --- phrases: the group's 8-count per bar (majority oriented token per count), then repeated bars
    def oriented(s):  # mirror-aware oriented pose key
        return (s["Lp"], s["Rp"], s["legs"])

    bars = defaultdict(lambda: defaultdict(list))
    for s in samples:
        bars[(s["s"], s["bar"])][s["count"]].append(s)
    bar_phr = {}
    for key, cnts in bars.items():
        if len(cnts) < 7:
            continue
        phr = {}
        for c, ss in cnts.items():
            maj, n = Counter(oriented(s) for s in ss).most_common(1)[0]
            motions = Counter(s["motion"] for s in ss).most_common(1)[0][0]
            phr[c] = (maj, motions, n / len(ss))
        bar_phr[key] = phr

    def phrase_sim(p, q, mirror=False):
        same = 0
        for c in range(1, 9):
            if c in p and c in q:
                # arms decide whether two 8-counts are the same phrase; legs vary more (and are noisier)
                a = p[c][0][:2]
                b = q[c][0][:2] if not mirror else (q[c][0][1], q[c][0][0])
                same += a == b
        return same / 8

    keys = sorted(bar_phr)
    fam = {k: k for k in keys}
    for x in range(len(keys)):
        for y in range(x + 1, len(keys)):
            a, b = keys[x], keys[y]
            if fam[b] != b:
                continue
            if max(phrase_sim(bar_phr[a], bar_phr[b]), phrase_sim(bar_phr[a], bar_phr[b], True)) >= 0.75:
                fam[b] = fam[a]
    families = defaultdict(list)
    for k in keys:
        families[fam[k]].append(k)
    phrases = []
    for root, members_ in sorted(families.items(), key=lambda kv: -len(kv[1])):
        p = bar_phr[root]
        phrases.append({"occurrences": [{"clip": sessions[s]["wid"], "bar": b, "mirrored": phrase_sim(p, bar_phr[(s, b)]) < phrase_sim(p, bar_phr[(s, b)], True)}
                                        for s, b in members_],
                        "counts": [{"count": c, "token": tok_ids[(min(p[c][0][0], p[c][0][1]), max(p[c][0][0], p[c][0][1]), p[c][0][2])],
                                    "arms_LR": [p[c][0][0], p[c][0][1]], "legs": p[c][0][2], "motion": p[c][1],
                                    "agreement": round(p[c][2], 2)} for c in sorted(p)]})

    # --- sequences per member (for the generator)
    seqs = []
    for (si, m), seq in sorted(by_member.items()):
        seqs.append({"clip": sessions[si]["wid"], "member": m + 1,
                     "counts": [{"i": s["i"], "t": round(s["t"], 3), "bar": s["bar"], "count": s["count"], "frame": s["f"],
                                 "token": tok_ids[s["tok"]], "arms_LR": [s["Lp"], s["Rp"]], "variants_LR": [s["Ls"], s["Rs"]], "legs": s["legs"],
                                 "motion": s["motion"], "path_LR": [s["path_L"], s["path_R"]],
                                 "step": s["step"], "step_foot": s["step_foot"]} for s in seq]})

    # --- v2: connecting motions between arm positions, and steps
    trans: Counter = Counter()
    for seq in by_member.values():
        for a, b in pairwise(seq):
            if b["i"] != a["i"] + 1:
                continue
            for side in "LR":
                kind = b[f"path_{side}"]
                if kind:
                    trans[(a[f"{side}p"], b[f"{side}p"], kind)] += 1
    path_counts = Counter(s[f"path_{a}"] for s in samples for a in "LR" if s[f"path_{a}"])
    by_pair = defaultdict(Counter)
    for (x, y, kind), n in trans.items():
        by_pair[(x, y)][kind] += n
    transitions = []
    for (x, y), kinds in sorted(by_pair.items(), key=lambda kv: -sum(kv[1].values()))[:60]:
        transitions.append({"from": x, "to": y, "from_name": name_of_pos(positions, x), "to_name": name_of_pos(positions, y),
                            "n": int(sum(kinds.values())), "kinds": dict(kinds.most_common())})
    step_counts = Counter(s["step"] for s in samples)
    pat2, pat4 = Counter(), Counter()
    for seq in by_member.values():
        st = [(s["i"], s["step"]) for s in seq]
        for k in range(len(st) - 1):
            if st[k + 1][0] == st[k][0] + 1 and "unknown" not in (st[k][1], st[k + 1][1]):
                pat2[(st[k][1], st[k + 1][1])] += 1
        for k in range(len(st) - 3):
            if st[k + 3][0] == st[k][0] + 3 and all(x[1] != "unknown" for x in st[k:k + 4]):
                pat4[tuple(x[1] for x in st[k:k + 4])] += 1

    cover = np.cumsum([t["n"] for t in tokens]) / len(samples)
    report = {"samples": len(samples), "clips": [s["wid"] for s in sessions],
              "arm_link_deg": ARM_LINK_DEG, "arm_positions": positions, "arm_states": states, "leg_states": dict(Counter(s["legs"] for s in samples)),
              "motion": dict(Counter(s["motion"] for s in samples)),
              "pose_tokens": tokens, "token_coverage": {"top10": round(float(cover[min(9, len(cover) - 1)]), 3),
                                                         "top30": round(float(cover[min(29, len(cover) - 1)]), 3)},
              "phrases": phrases, "sequences": seqs,
              "arm_paths": dict(path_counts.most_common()), "transitions": transitions,
              "steps": dict(step_counts.most_common()),
              "step_patterns_2": [{"steps": list(k), "n": n} for k, n in pat2.most_common(20)],
              "step_patterns_4": [{"steps": list(k), "n": n} for k, n in pat4.most_common(20)]}
    for st in states:
        st.pop("medoid_sample")
    out_dir.mkdir(parents=True, exist_ok=True)
    (out_dir / "vocab.json").write_text(json.dumps(report, ensure_ascii=False, indent=1), encoding="utf-8")

    print(f"arm positions {len(positions)} (fine states {len(states)}); pose tokens {len(tokens)}; coverage top10 {report['token_coverage']['top10']}, "
          f"top30 {report['token_coverage']['top30']}; legs {report['leg_states']}; motion {report['motion']}")
    for p in positions:
        print(f"  position {p['id']:2d} n={p['n']:4d} variants {len(p['variants'])}  {p['name']} / {p['name_ko']}")
    for st in states[:0]:
        print(f"  arm {st['id']:2d} n={st['n']:4d} spread {st['spread_deg']:4.1f}  {st['name']}  / {st['name_ko']}")
    for t in tokens[:15]:
        print(f"  token {t['id']:2d} n={t['n']:4d} {t['cheer_name'] or '':20s} {t['name_ko']}")
    print("arm paths into landings:", report["arm_paths"])
    print("steps:", report["steps"])
    print("2-count step patterns:", [(" > ".join(p["steps"]), p["n"]) for p in report["step_patterns_2"][:8]])
    print("4-count step patterns:", [(" > ".join(p["steps"]), p["n"]) for p in report["step_patterns_4"][:6]])
    for t in transitions[:10]:
        print(f"  {t['from_name']} -> {t['to_name']}: {t['n']} {t['kinds']}")
    rep = [p for p in phrases if len(p["occurrences"]) > 1]
    print(f"phrases: {len(phrases)} distinct 8-counts, {len(rep)} repeated; biggest: "
          + ", ".join(str(len(p['occurrences'])) for p in rep[:8]))

    # --- contact sheets (private): real crops per arm state and per pose token
    sheet_arm_states(samples, lab, order, states, sessions, out_dir / "arm_states.jpg")
    sheet_tokens(samples, tokens, tok_ids, sessions, out_dir / "pose_tokens.jpg")


# ---------------------------------------------------------------- sheets

ARM_KP = {"L": (5, 7, 9), "R": (6, 8, 10)}
H = 150


def crop(sess, s, arms=("L", "R")) -> np.ndarray:
    S, k2 = sess["S"], sess["k2"]
    img = cv2.imread(str(S["d"] / "frames" / f"{s['f']:06d}.jpg"))
    p = k2[s["f"], s["m"]]
    if img is None or np.isnan(p[:, :2]).all():
        return np.full((H, H, 3), 40, np.uint8)
    img = img.copy()
    for a in arms:
        pts = [tuple(int(v) for v in p[j, :2]) for j in ARM_KP[a] if not np.isnan(p[j, :2]).any()]
        for q0, q1 in pairwise(pts):
            cv2.line(img, q0, q1, (0, 140, 255), 3, cv2.LINE_AA)
    xs, ys = p[:17, 0][~np.isnan(p[:17, 0])], p[:17, 1][~np.isnan(p[:17, 1])]
    x0, x1, y0, y1 = xs.min(), xs.max(), ys.min(), ys.max()
    hgt = max(y1 - y0, 40) * 1.2
    cx, cy = (x0 + x1) / 2, (y0 + y1) / 2
    xa, xb = int(max(cx - hgt / 2, 0)), int(min(cx + hgt / 2, img.shape[1]))
    ya, yb = int(max(cy - hgt / 2, 0)), int(min(cy + hgt / 2, img.shape[0]))
    c = img[ya:yb, xa:xb]
    if c.size == 0:
        return np.full((H, H, 3), 40, np.uint8)
    return cv2.resize(c, (H, H))


def label_row(text: str, w: int) -> np.ndarray:
    bar = np.full((26, w, 3), 245, np.uint8)
    cv2.putText(bar, text, (6, 18), cv2.FONT_HERSHEY_SIMPLEX, 0.5, (30, 30, 30), 1, cv2.LINE_AA)
    return bar


def pick(cands: list, n: int, key) -> list:
    """n samples spread over clips and members, closest to the centre first."""
    cands = sorted(cands, key=key)
    out, used = [], Counter()
    for c in cands:
        if used[(c[0]["s"], c[0]["m"])] < 2:
            out.append(c)
            used[(c[0]["s"], c[0]["m"])] += 1
        if len(out) == n:
            break
    return out


def sheet_arm_states(samples, lab, order, states, sessions, path, per=7, top=20):
    rows = []
    for st, c in list(zip(states, order))[:top]:
        cands = [(samples[j // 2], "LR"[j % 2], j) for j in np.where(lab == c)[0]]
        u, f = np.array(st["upper_arm"]), np.array(st["forearm"])
        chosen = pick(cands, per, key=lambda x: float(angle(samples[x[2] // 2][x[1]][:3], u) + angle(samples[x[2] // 2][x[1]][3:], f)))
        tiles = [crop(sessions[s["s"]], s, arms=(a,)) for s, a, _ in chosen]
        tiles += [np.full((H, H, 3), 40, np.uint8)] * (per - len(tiles))
        rows.append(label_row(f"arm {st['id']}  {st['name']}  n={st['n']}", per * H))
        rows.append(np.hstack(tiles))
    cv2.imwrite(str(path), np.vstack(rows), [cv2.IMWRITE_JPEG_QUALITY, 85])


def sheet_tokens(samples, tokens, tok_ids, sessions, path, per=6, top=16):
    inv = {v: k for k, v in tok_ids.items()}
    rows = []
    for t in tokens[:top]:
        key = inv[t["id"]]
        cands = [(s, None, k) for k, s in enumerate(samples) if s["tok"] == key and s["motion"] != "flow"]
        chosen = pick(cands, per, key=lambda x: x[2] * 0)
        tiles = [crop(sessions[s["s"]], s) for s, _, _ in chosen]
        tiles += [np.full((H, H, 3), 40, np.uint8)] * (per - len(tiles))
        lab = f"token {t['id']}  {t['cheer_name'] or ''}  arms {t['arms']} {t['legs']}  n={t['n']}"
        rows.append(label_row(lab, per * H))
        rows.append(np.hstack(tiles))
    cv2.imwrite(str(path), np.vstack(rows), [cv2.IMWRITE_JPEG_QUALITY, 85])


if __name__ == "__main__":
    main()
