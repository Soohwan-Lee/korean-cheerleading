"""Stage G3a: a dictionary of complete, recurring moves from the source videos.

The 4-count generator (generate2) cut every phrase at half bars and joined halves from different people:
no 8-count of a generated routine was a contiguous 8-count of anyone, so a prep-execute-finish move was
often cut in the middle. Here the unit is what the squad actually danced as one piece:

  bar        a group 8-count: the landing before count 1 to the landing of count 8, sampled twice a
             count, of every member who danced the main part (not their own part, never outside the
             group's majority on a graded count, a complete and anatomically possible 3D estimate).
             Its descriptor is the members' median; bars where the members disagree (canon, split
             groups) or nobody moves (waiting) are not moves.
  move       bars that are the same 8-count danced again: in a song the chorus comes back, so a move
             recurs. Two bars are the same move when they differ no more than two teammates doing the
             same bar differ (the threshold is measured on this data, not chosen). Only recurring bars
             become moves; a move that is always followed by the same move is joined into a 16-count.
  entry      per count: arms (both sides), step, legs and motion type; start and end stance; mirror
             relation to other moves; every occurrence (video, time, members); the most typical
             performance (closest to the move's median) as the representative. Names are left to the
             reviewers: there is no source for club terms, so none are made up.

The dictionary and its review state live in the private media folder (moves/dictionary.json,
moves/curation.json): occurrences point into private videos.

usage:  python move_dict.py            # build moves/dictionary.json and print a summary
"""

from __future__ import annotations

import json
from collections import Counter, defaultdict

import numpy as np
from scipy.cluster.hierarchy import fcluster, linkage
from scipy.spatial.distance import squareform

from clips import work_root
from generate import mirror_pose
from generate2 import build_units
from moves import load_source_meta
from pilot_eval import majority_side

BASE_STYLE = "base"  # sources.tsv column 5: the squads whose basic moves are the reference

J = list(range(5, 17))  # shoulders .. ankles
PER_COUNT = 2  # samples per count (landings and half-counts): arm paths, not only end poses
MIN_PLAUSIBLE = 0.85  # share of a member's frames in the bar that pass the anatomical check
IDLE_SPEED = 0.06  # torso lengths per half count, mean over joints: below this nobody is dancing
STEP_KO = {"step out": "옆으로 딛기", "close": "발 모으기", "kick": "킥", "jump": "점프", "kneel": "무릎 꿇기",
           "squat": "앉기", "lunge": "런지", "step": "딛기", "tap": "탭", "knee up": "무릎 올리기"}
LEGS_KO = {"stand": "서기", "lunge": "런지", "heel kick": "뒤꿈치 차기", "leg lift": "다리 들기",
           "squat": "앉기", "kneel": "무릎 꿇기"}
MOTION_KO = {"hit": "끊어서", "hold": "멈춤", "flow": "이어서"}


def bar_records(vocab: dict, sessions: dict) -> list[dict]:
    """Every member's 8-counts with samples, before any group decision."""
    recs = []
    for seq in vocab["sequences"]:
        wid, m = seq["clip"], int(seq["member"]) - 1
        sess = sessions[wid]
        S, P = sess["S"], sess["norm"][m]
        by_i = {c["i"]: c for c in seq["counts"]}
        for c in seq["counts"]:
            if c["count"] != 1:
                continue
            cs = [by_i.get(c["i"] + k) for k in range(-1, 8)]
            if any(x is None for x in cs) or [x["count"] for x in cs[1:]] != list(range(1, 9)):
                continue
            L = np.array([x["frame"] for x in cs], float)
            if (np.diff(L) <= 0).any():
                continue
            fr = np.interp(np.arange(8 * PER_COUNT + 1) / PER_COUNT, np.arange(9), L)
            i0 = np.floor(fr).astype(int)
            w = (fr - i0)[:, None, None]
            i1 = np.minimum(i0 + 1, len(P) - 1)
            smp = P[i0][:, J] * (1 - w) + P[i1][:, J] * w
            a, b = int(L[0]), int(L[-1])
            real = np.asarray(S["plausible"][m][a:b + 1], bool)
            # a short glitch bridged by pilot_eval.fill_short_glitches counts for the descriptor, not for "clean"
            pl = real | np.asarray(S["filled"][m][a:b + 1], bool) if "filled" in S else real
            # the descriptor is a median over members: a few implausible frames do not spoil it, but only a
            # fully clean performance is rendered as the move's representative
            ok = (not np.isnan(smp).any()) and pl.mean() >= MIN_PLAUSIBLE
            complete = ok and not np.isnan(P[a:b + 1][:, J]).any()
            clean = complete and bool(real.all())
            side = [majority_side(sess["pattern"].get(round(x["t"], 2)), m) for x in cs[1:]]
            recs.append({"wid": wid, "m": m, "bar": c["bar"], "L": [int(x) for x in L],
                         "t0": cs[0]["t"], "t1": cs[-1]["t"], "smp": smp, "ok": ok, "clean": clean, "renderable": complete and pl.mean() >= 0.9,
                         "main": not (((m + 1, c["bar"]) in sess["own_part_bars"]) if sess["own_part_bars"] is not None
                                         else (m + 1) in sess["own_part"]) and sum(s is False for s in side) <= 1,
                         "tokens": [{"arms": x["arms_LR"], "legs": x["legs"], "step": x.get("step"),
                                     "motion": x["motion"]} for x in cs[1:]]})
    return recs


def dist(a: np.ndarray, b: np.ndarray) -> float:
    return float(np.linalg.norm(a - b, axis=-1).mean())


def group_bars(recs: list[dict], members: dict) -> tuple[list[dict], dict]:
    by_bar = defaultdict(list)
    for r in recs:
        by_bar[(r["wid"], r["bar"])].append(r)
    bars, stats = [], Counter()
    pair_d = []
    for (wid, bar), rs in sorted(by_bar.items()):
        good = [r for r in rs if r["ok"] and r["main"]]
        need = 2  # tracking keeps few members continuous for a whole bar in big groups: two who agree are the evidence
        if len(good) < need:
            stats["too few members"] += 1
            continue
        med = np.median(np.stack([r["smp"] for r in good]), axis=0)
        dm = np.array([dist(r["smp"], med) for r in good])
        pair_d += [dist(a["smp"], b["smp"]) for i, a in enumerate(good) for b in good[i + 1:]]
        speed = float(np.linalg.norm(np.diff(med, axis=0), axis=-1).mean())
        bars.append({"wid": wid, "bar": bar, "t0": good[0]["t0"], "t1": good[0]["t1"], "desc": med,
                     "members": [r["m"] for r in good], "member_d": dm, "speed": speed, "recs": good})
    stats["pair_d_p50"], stats["pair_d_p75"] = float(np.percentile(pair_d, 50)), float(np.percentile(pair_d, 75))
    return bars, stats


def describe_counts(counts: list[dict], pos_ko: dict) -> list[str]:
    """Plain Korean per count: arms, then the feet. Descriptive body words, not club terms."""
    out = []
    for c in counts:
        l, r = pos_ko.get(c["arms"][0], "?"), pos_ko.get(c["arms"][1], "?")
        arms = f"양팔 {l}" if l == r else f"왼팔 {l} · 오른팔 {r}"
        feet = STEP_KO.get(c["step"] or "") or (LEGS_KO.get(c["legs"]) if c["legs"] not in ("stand", "unknown") else "")
        out.append(arms + (f" · {feet}" if feet else ""))
    return out


def summarise(lines: list[str]) -> str:
    """Runs of the same description merged: '1-2 양팔 ... / 3 ...'."""
    parts, k = [], 0
    while k < len(lines):
        j = k
        while j + 1 < len(lines) and lines[j + 1] == lines[k]:
            j += 1
        parts.append(f"{k + 1}{'-' + str(j + 1) if j > k else ''} {lines[k]}")
        k = j + 1
    return " / ".join(parts)


def consensus_counts(bars_: list[dict], n_counts: int) -> list[dict]:
    """Majority token per count over every member of every occurrence."""
    out = []
    for k in range(n_counts):
        toks = [r["tokens"][k % 8] for b in bars_ for r in b["recs"]] if n_counts == 8 else None
        if toks is None:  # 16-count move: count k comes from the (k // 8)-th bar of each occurrence
            toks = [r["tokens"][k % 8] for occ in bars_ for r in occ[k // 8]["recs"]]
        def maj(key, toks=toks):
            return Counter(json.dumps(t[key]) for t in toks).most_common(1)[0][0]
        out.append({"arms": json.loads(maj("arms")), "step": json.loads(maj("step")), "legs": json.loads(maj("legs")),
                    "motion": json.loads(maj("motion"))})
    return out


def stance(p: np.ndarray) -> dict:
    """Feet at a landing (body coords, torso lengths): together / apart, and which foot carries weight."""
    la, ra = p[J.index(15)], p[J.index(16)]
    width = float(abs(la[0] - ra[0]))
    low = "left" if la[1] < ra[1] - 0.05 else "right" if ra[1] < la[1] - 0.05 else "both"
    return {"feet": "apart" if width > 0.55 else "together", "width": round(width, 2), "weight": low}


def rep_key(r: dict, desc: np.ndarray, meta: dict) -> tuple:
    """Preference for a move's representative: fully clean, then from a base-style squad, then the
    window's reference member (the cleanest dancer, named in sources.tsv), then closest to the median."""
    mt = meta.get(r["wid"], {})
    return (not r["clean"], mt.get("style") != BASE_STYLE, mt.get("ref") != r["m"] + 1, dist(r["smp"], desc))


def representative(b: dict, desc: np.ndarray, meta: dict | None = None) -> dict | None:
    """A renderable performance of a bar: see rep_key."""
    cands = [r for r in b["recs"] if r["renderable"]]
    if not cands:
        return None
    r = min(cands, key=lambda r: rep_key(r, desc, meta or {}))
    return {"clip": r["wid"], "member": r["m"] + 1, "bar": r["bar"], "L": r["L"], "t0": r["t0"], "t1": r["t1"],
            "clean": bool(r["clean"])}


def stable_ids(groups: list[set], prev: dict | None) -> list[str]:
    """Move ids that survive a rebuild: a new move keeps the id of the old move it shares most of its
    occurrences with (Jaccard >= 0.5), so reviewers' names and verdicts (moves/curation.json, keyed by
    id) stay on the same move; a move with no such match gets a new, never reused, number."""
    old = {m["id"]: {(o["clip"], o["bar"]) for o in m["occurrences"]} for m in (prev or {}).get("moves", [])}
    pairs = sorted(((len(g & o) / len(g | o), k, i) for k, g in enumerate(groups) for i, o in old.items()), reverse=True)
    ids: dict[int, str] = {}
    taken: set[str] = set()
    for jac, k, i in pairs:
        if jac >= 0.5 and k not in ids and i not in taken:
            ids[k] = i
            taken.add(i)
    nxt = max([int(i[1:]) for i in old] + [(prev or {}).get("last_id", 0)] + [0]) + 1
    for k in range(len(groups)):
        if k not in ids:
            ids[k] = f"M{nxt:02d}"
            nxt += 1
    return [ids[k] for k in range(len(groups))]


def build(vocab: dict, sessions: dict, prev: dict | None = None) -> dict:
    members = {w: s["S"]["M"] for w, s in sessions.items()}
    meta = load_source_meta()
    recs = bar_records(vocab, sessions)
    bars, st = group_bars(recs, members)
    same = st["pair_d_p75"]  # two teammates doing the same bar differ this much (p75)
    bars = [b for b in bars if b["speed"] >= IDLE_SPEED and float(np.median(b["member_d"])) <= same]
    n = len(bars)
    D = np.array([[dist(a["desc"], b["desc"]) for b in bars] for a in bars])
    Dm = np.array([[dist(a["desc"], mirror_pose_j(b["desc"])) for b in bars] for a in bars])
    lab = fcluster(linkage(squareform(D, checks=False), "average"), t=same, criterion="distance") if n > 1 else np.ones(n, int)
    for b, l in zip(bars, lab):
        b["cluster"] = int(l)
    groups = defaultdict(list)
    for i, b in enumerate(bars):
        groups[b["cluster"]].append(i)
    # recurring 8-counts only; ids in order of first appearance
    rec = sorted([g for g in groups.values() if len({(bars[i]["wid"], bars[i]["bar"]) for i in g}) >= 2], key=lambda g: min(g))
    cid = {}
    for k, g in enumerate(rec):
        for i in g:
            cid[i] = k
    # sequence of moves in each video (for transitions and 16-count joins)
    seqs = defaultdict(dict)
    for i, b in enumerate(bars):
        seqs[b["wid"]][b["bar"]] = cid.get(i)
    follow = defaultdict(Counter)
    for bs in seqs.values():
        for bar, c in bs.items():
            if c is not None:
                follow[c][bs.get(bar + 1)] += 1
    pos_ko = {p["id"]: p["name_ko"] for p in vocab["arm_positions"]}
    mid = stable_ids([{(bars[i]["wid"], bars[i]["bar"]) for i in g} for g in rec], prev)
    moves = []
    for k, g in enumerate(rec):
        occ = [bars[i] for i in g]
        medoid = min(g, key=lambda i: D[i, g].sum())
        desc = bars[medoid]["desc"]
        # representative: a fully clean performance closest to the move's medoid
        reps = [x for x in (representative(bars[i], desc, meta) for i in g) if x]
        rec_of = {(r["wid"], r["m"], r["bar"]): r for i in g for r in bars[i]["recs"]}
        rep = min(reps, key=lambda x: rep_key(rec_of[(x["clip"], x["member"] - 1, x["bar"])], desc, meta)) if reps else None
        counts = consensus_counts(occ, 8)
        lines = describe_counts(counts, pos_ko)
        mir = [j for j, h in enumerate(rec) if j != k and np.mean([Dm[a, b] for a in g for b in h]) <= same]
        nxt = follow[k]
        moves.append({
            "id": mid[k], "counts": 8, "name": None, "status": "unreviewed",
            "description": summarise(lines), "per_count": lines,
            "tokens": counts,
            "start": stance(desc[0]), "end": stance(desc[-1]),
            "speed": round(float(np.mean([b["speed"] for b in occ])), 3),
            "spread": round(float(np.mean([np.median(b["member_d"]) for b in occ])), 3),
            "mirror_of": [mid[j] for j in mir],
            "styles": dict(Counter(meta.get(b["wid"], {}).get("style") or "other" for b in occ)),
            "occurrences": [{"clip": b["wid"], "bar": b["bar"], "t0": b["t0"], "t1": b["t1"],
                             "members": [m + 1 for m in b["members"]]} for b in occ],
            "representative": rep,
            "next": {(mid[c] if c is not None else "-"): v for c, v in nxt.items()},
        })
    # a move that is always followed by the same move (twice or more) is one 16-count move in the songs
    joins = []
    for k, mv in enumerate(moves):
        nx = follow[k]
        if len(nx) == 1:
            (c, v), = nx.items()
            if c is not None and c != k and v >= 2 and sum(follow[j][c] for j in range(len(rec))) == v:
                joins.append((mv["id"], moves[c]["id"], v))
    nxt_of = {a: b for a, b, _ in joins}
    starts = [a for a, _, _ in joins if a not in {b for _, b, _ in joins}]
    phrases = []
    for a in starts:
        chain = [a]
        while chain[-1] in nxt_of and nxt_of[chain[-1]] not in chain:
            chain.append(nxt_of[chain[-1]])
        phrases.append({"id": "P" + "".join(x[1:] for x in chain), "moves": chain, "counts": 8 * len(chain)})
    transitions = [{"from": mv["id"], "to": t, "n": v} for mv in moves for t, v in mv["next"].items() if t != "-"]
    return {"version": 1, "same_move_threshold": round(same, 3), "idle_speed": IDLE_SPEED,
            "last_id": max([int(i[1:]) for i in mid] + [(prev or {}).get("last_id", 0)]),
            "bars_considered": n, "moves": moves, "transitions": transitions,
            "phrases": phrases,
            "always_followed": [{"first": a, "then": b, "n": v} for a, b, v in joins],
            "danced_bars": [{"clip": b["wid"], "bar": b["bar"], "move": (mid[cid[i]] if i in cid else None),
                             "speed": round(b["speed"], 3), "start": stance(b["desc"][0]), "end": stance(b["desc"][-1]),
                             "rep": representative(b, b["desc"], meta)} for i, b in enumerate(bars)],
            "one_off_bars": [{"clip": bars[i]["wid"], "bar": bars[i]["bar"], "t0": bars[i]["t0"], "t1": bars[i]["t1"],
                              "members": [m + 1 for m in bars[i]["members"]]} for i in range(n) if i not in cid]}


def mirror_pose_j(desc: np.ndarray) -> np.ndarray:
    """mirror_pose works on the full 25-point layout; descriptors hold joints 5..16 only."""
    full = np.full(desc.shape[:-2] + (25, 3), np.nan, desc.dtype)
    full[..., J, :] = desc
    return mirror_pose(full)[..., J, :]


def main() -> None:
    vocab = json.loads((work_root() / "moves" / "vocab.json").read_text(encoding="utf-8"))
    _, sessions = build_units(vocab, require_graded=False)
    out = work_root() / "moves" / "dictionary.json"
    prev = json.loads(out.read_text(encoding="utf-8")) if out.exists() else None
    d = build(vocab, sessions, prev)
    d["moves"].sort(key=lambda m: m["id"])
    out.write_text(json.dumps(d, ensure_ascii=False, indent=1), encoding="utf-8")
    mv = d["moves"]
    occ = sum(len(m["occurrences"]) for m in mv)
    print(f"{d['bars_considered']} danced group bars -> {len(mv)} recurring 8-count moves ({occ} occurrences), "
          f"{len(d['one_off_bars'])} one-off bars; same-move threshold {d['same_move_threshold']} torso")
    for m in mv:
        print(f"  {m['id']} x{len(m['occurrences'])} {m['styles']} spread {m['spread']} mirror {m['mirror_of']} next {m['next']} rep {'yes' if m['representative'] else 'NO'}")
        print(f"      {m['description'][:150]}")
    print("phrases (moves always danced in this order):", [(p["id"], p["counts"]) for p in d["phrases"]])


if __name__ == "__main__":
    main()
