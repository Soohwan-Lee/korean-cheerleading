"""Cheer arm grammar learned from the decoded squads, and the routine writer that uses it.

Data: per base window, per count, the group's shape of each arm (most common decoded cheer shape among the
members, canon_eval.references) - the group vote is steadier than any one dancer's estimate.
Learned:
  step[a][b]   per arm, how often an arm holding shape a holds shape b on the next count (left and right arms
               pooled: names are in each arm's own outward frame)
  pairs        how often each (left, right) pair is held - symmetric pairs dominate, odd asymmetric ones are rare;
               two straight arms one grid step apart (T + high diagonal) are left out as sloppy / misestimated holds
  second half  how often the second 4 counts of an 8-count repeat the first 4 (>= 3 of 4 counts the same)
Writing, count by count: the next pair is drawn among pairs the squads hold (>= MIN_PAIR times), weighted by
the pair's frequency and by each arm's step probability from the current shape. A step an arm never or almost
never takes in one count (P < MIN_STEP, e.g. hand on hip straight to up) is not drawn; when the writer must
reach such a shape (a repeated half, a chorus), it goes through the most likely connecting shape (shortest path
over allowed steps) instead of jumping.

usage: python canon_grammar.py      (prints the learned model and a sample 8-count sheet)
"""

from __future__ import annotations

import heapq
import itertools
import json
from collections import Counter, defaultdict

import numpy as np

from canon_eval import references
from cheer_canon import KO
from clips import work_root

MIN_PAIR = 4  # a (left, right) pair must be held this many times in the data to be written
MIN_STEP = 0.03  # an arm step a -> b in one count needs at least this probability (and MIN_STEP_N sightings)
MIN_STEP_N = 5
PAIR_POWER = 1.0
MAX_HOLD = 4  # counts one pair may be held at most (a half); the data's pair hold rate is ~0.4
HIP_PAIR = ("hand on hip", "hand on hip")
MAX_HIP_HOLD = 2  # hands on hips is a resting/linking pose, not held for a whole half mid-routine
MAX_BAR_HIP = 3  # max counts per 8-count with both hands on hips (real active squads: median 0, p90 0.50)
MIN_BAR_PAIRS = 3  # fewest distinct pairs in a written 8-count (forbids static bars; real active p10=2, median=5)
HIP_WEIGHT = 0.45  # writer-only damping on both-hands-on-hips to counter waiting-bar bias in training data
BAR_RETRIES = 30
# folds as a coach teaches them (generate4.BENT_CANON, blind-reviewed before): the reference dancer's own IK folds
# put the fist inside the belly once the arm is placed on another torso (AI review of the first learned routine)
COACH_FOLDS = {"hand on hip": "hand on hip", "hand beside own ear / back of head": "hand to head",
               "fist at chest": "across the chest"}  # weight of the pair frequency against the arms' step probabilities


def group_sequences(windows: list[str]) -> list[list[tuple]]:
    """Per window: [(bar, count, L, R)] of the group's shapes (None where too few members hold a shape)."""
    out = []
    for w in windows:
        p = work_root() / "notation" / f"{w}_canon.json"
        if not p.exists():
            continue
        d = json.loads(p.read_text(encoding="utf-8"))
        refs = references(d["members"], None)
        m0 = next(iter(d["members"].values()))
        out.append([(m0[i]["bar"], m0[i]["count"], r["L"], r["R"]) for i, r in enumerate(refs)])
    return out


def one_step_apart(L: str, R: str) -> bool:
    """Both arms straight, same heading, 45 deg apart (T with the other arm slightly raised): in the squads'
    choreography an estimate artefact or a sloppy hold, not a written shape - never written."""
    from cheer_canon import STRAIGHT
    if L not in STRAIGHT or R not in STRAIGHT:
        return False
    (e1, a1), (e2, a2) = STRAIGHT[L], STRAIGHT[R]
    return a1 == a2 and abs(e1 - e2) == 45


def learn(windows: list[str], extra: list[list[tuple]] | None = None) -> dict:
    """Arm steps, pair steps, held pairs and repeat rate from the squads' windows (plus `extra` sequences in the
    same (bar, count, L, R) form, e.g. tutorial basics from basics.sequences())."""
    step: dict[str, Counter] = defaultdict(Counter)
    pair_step: dict[tuple, Counter] = defaultdict(Counter)
    pairs, halves = Counter(), Counter()
    for seq in group_sequences(windows) + list(extra or []):
        for (_, _, L0, R0), (_, _, L1, R1) in itertools.pairwise(seq):
            for a, b in ((L0, L1), (R0, R1)):
                if a and b:
                    step[a][b] += 1
            if L0 and R0 and L1 and R1:
                pair_step[(L0, R0)][(L1, R1)] += 1
        for _, _, L, R in seq:
            if L and R:
                pairs[(L, R)] += 1
        bars: dict[int, dict] = defaultdict(dict)
        for b, c, L, R in seq:
            bars[b][c] = (L, R)
        for cs in bars.values():
            if len(cs) == 8 and all(None not in v for v in cs.values()):
                same = sum(cs[i] == cs[i + 4] for i in range(1, 5))
                halves["repeat" if same >= 3 else "new"] += 1
    prob = {a: {b: k / sum(c.values()) for b, k in c.items()} for a, c in step.items()}
    allowed = {a: {b for b, p in pb.items() if b == a or (p >= MIN_STEP and step[a][b] >= MIN_STEP_N)}
               for a, pb in prob.items()}
    keep = Counter({k: v for k, v in pairs.items()
                    if v >= MIN_PAIR and k[0] in allowed and k[1] in allowed and not one_step_apart(*k)})
    return {"step": prob, "allowed": allowed, "pairs": keep, "pair_step": pair_step, "repeat": halves["repeat"] / max(sum(halves.values()), 1),
            "n_bars": sum(halves.values())}


def bridge(model: dict, a: str, b: str) -> list[str]:
    """Most likely chain of allowed one-count steps from a to b (a and b included)."""
    if b in model["allowed"].get(a, ()):
        return [a, b]
    best = {a: 0.0}
    prev: dict[str, str] = {}
    q = [(0.0, a)]
    while q:
        cost, x = heapq.heappop(q)
        if x == b:
            break
        if cost > best.get(x, np.inf):
            continue
        for y in model["allowed"].get(x, ()):
            if y == x:
                continue
            c = cost - np.log(model["step"][x][y])
            if c < best.get(y, np.inf):
                best[y], prev[y] = c, x
                heapq.heappush(q, (c, y))
    if b not in prev:
        return [a, b]
    path = [b]
    while path[-1] != a:
        path.append(prev[path[-1]])
    return path[::-1]


def next_pair(rng, model: dict, cur: tuple | None, hold_ok: bool = True, hip_scale: float = 1.0) -> tuple:
    cands, w = pair_weights(model, cur, hold_ok)
    if hip_scale != 1.0:
        w2 = w.copy()
        for i, p in enumerate(cands):
            if p == HIP_PAIR:
                w2[i] *= hip_scale
        if w2.sum() > 0:
            w = w2 / w2.sum()
    return cands[rng.choice(len(cands), p=w)]


def pair_weights(model: dict, cur: tuple | None, hold_ok: bool = True) -> tuple[list[tuple], np.ndarray]:
    """The writer's distribution over the next held pair (candidates, probabilities)."""
    cands = list(model["pairs"])
    w = np.array([model["pairs"][p] ** PAIR_POWER for p in cands], float)
    if cur is not None:
        for i, (L, R) in enumerate(cands):
            ok = L in model["allowed"].get(cur[0], ()) and R in model["allowed"].get(cur[1], ())
            w[i] *= model["step"].get(cur[0], {}).get(L, 0.0) * model["step"].get(cur[1], {}).get(R, 0.0) if ok else 0.0
            if not hold_ok and (L, R) == cur:
                w[i] = 0.0
        if w.sum() > 0:
            # the arms move together: what the squads did next after this very pair, backed off to the arms' own
            # steps where the pair was seen only a few times (Witten-Bell style weight; pruned rare exits back off
            # instead of inflating self-hold)
            seen = model["pair_step"].get(cur, Counter())
            n, kinds = sum(seen.values()), len(seen)
            big = np.array([seen.get(p, 0) for p in cands], float)
            if not hold_ok:
                big[[i for i, p in enumerate(cands) if p == cur]] = 0.0
            big[w == 0] = 0.0  # a pair step is still made of allowed arm steps
            kept = float(big.sum())
            lam = kept / (n + max(kinds, 1)) if n else 0.0
            w = (1 - lam) * w / w.sum() + (lam * big / kept if kept > 0 else 0.0)
        else:  # nothing allowed from here (a shape the squads barely use): restart from the pair counts
            w = np.array([model["pairs"][p] for p in cands], float)
            if not hold_ok:
                w[[i for i, p in enumerate(cands) if p == cur]] = 0.0
            if w.sum() <= 0:
                w = np.array([model["pairs"][p] for p in cands], float)
    return cands, w / w.sum()


def reach(model: dict, cur: tuple, target: tuple) -> list[tuple]:
    """Pairs, one per count, that take both arms from cur to target over allowed steps (target last)."""
    pl, pr = bridge(model, cur[0], target[0]), bridge(model, cur[1], target[1])
    n = max(len(pl), len(pr)) - 1
    pl = pl + [pl[-1]] * (n + 1 - len(pl))
    pr = pr + [pr[-1]] * (n + 1 - len(pr))
    return list(zip(pl[1:], pr[1:]))


def _max_runs(seq: list[tuple]) -> tuple[int, int]:
    """Longest consecutive run of any pair, and of HIP_PAIR, in seq."""
    best_any = best_hip = 0
    cur_p, run = None, 0
    for p in seq:
        if p == cur_p:
            run += 1
        else:
            cur_p, run = p, 1
        best_any = max(best_any, run)
        if p == HIP_PAIR:
            best_hip = max(best_hip, run)
    return best_any, best_hip


def _trailing_run(seq: list[tuple]) -> int:
    if not seq:
        return 0
    run = 1
    while run < len(seq) and seq[-1 - run] == seq[-1]:
        run += 1
    return run


def _disallowed_count(model: dict, seq: list[tuple]) -> int:
    return sum(1 for a, b in itertools.pairwise(seq) for s in (0, 1) if b[s] not in model["allowed"].get(a[s], ()))


def _realise_bar(model: dict, want: list[tuple], cur: tuple | None) -> list[tuple]:
    """Make every count reachable from the one before it: a jump becomes connecting shape(s)."""
    bar, c = [], cur
    for p in want:
        if c is None or len(bar) >= 8:
            bar.append(p)
            c = p
            continue
        path = reach(model, c, p)
        bar.extend(path)
        c = path[-1] if path else c
    return bar[:8]


def write_routine(rng, model: dict, bars: list[int], section_of: dict) -> list[list[dict]]:
    """8 counts per bar: {"pair": (L, R), "move": hold | snap}. A chorus that comes back is danced the same."""
    written: dict = {}
    routine, cur = [], None
    tail: list[tuple] = []
    for b in bars:
        key = section_of.get(b)
        reused = False
        if key in written:
            want = [c["pair"] for c in written[key]]
            bar = _realise_bar(model, want, cur)
            if _disallowed_count(model, tail[-1:] + bar) == 0:
                reused = True
        if not reused:
            best_bar, best_score = None, (999, 999, 999, 999)
            for _ in range(BAR_RETRIES):
                want, c = [], cur
                for i in range(8):
                    if i == 4 and len(set(want)) >= 2 and rng.random() < model["repeat"]:
                        cand = want + want[:4]
                        r_any, r_hip = _max_runs(tail[-MAX_HOLD:] + cand)
                        if r_any <= MAX_HOLD and r_hip <= MAX_HIP_HOLD:
                            want = cand
                            break
                    hist = tail[-MAX_HOLD:] + want
                    lim = MAX_HIP_HOLD if c == HIP_PAIR else MAX_HOLD
                    hold_ok = c is not None and _trailing_run(hist) < lim
                    hip_ok = sum(p == HIP_PAIR for p in want) < MAX_BAR_HIP
                    c = next_pair(rng, model, c, hold_ok=hold_ok, hip_scale=HIP_WEIGHT if hip_ok else 0.0)
                    want.append(c)
                bar = _realise_bar(model, want, cur)
                full = tail[-MAX_HOLD:] + bar
                bad_n = _disallowed_count(model, full)
                r_any, r_hip = _max_runs(full)
                run_over = max(0, r_any - MAX_HOLD) + max(0, r_hip - MAX_HIP_HOLD)
                pair_short = max(0, MIN_BAR_PAIRS - len(set(bar)))
                hip_over = max(0, sum(p == HIP_PAIR for p in bar) - MAX_BAR_HIP)
                score = (bad_n, run_over, pair_short, hip_over)
                if score == (0, 0, 0, 0):
                    best_bar = bar
                    break
                if score < best_score:
                    best_score, best_bar = score, bar
            bar = best_bar
        out = []
        prev = cur
        for p in bar:
            out.append({"pair": p, "move": "hold" if p == prev else "snap", "template": "learned"})
            prev = p
        if key is not None and key not in written:
            written[key] = out
        routine.append(out)
        cur = out[-1]["pair"]
        tail.extend(bar)
    return routine


def shape_table(S: dict, m: int) -> dict:
    """Outward-frame (upper arm, forearm) direction of every shape as the reference dancer holds it in the
    canonical playback: straight shapes exactly on the grid, folds by two-bone IK on the dancer's own body
    (median over the dancer's holds of that fold); folds the dancer never holds keep the generic pose."""
    from cheer_canon import STRAIGHT, canonical_arms, decode_member
    from notation import from_el_az
    from pilot_eval import unit
    dec = decode_member(S, m)
    arms = canonical_arms(S, m, dec["paths"])
    acc: dict[str, list] = defaultdict(list)
    for side in "LR":
        U, Fo = arms[side]
        for f, lab in enumerate(dec["paths"][side]):
            if lab not in STRAIGHT and np.isfinite(U[f]).all():
                acc[lab].append((U[f], Fo[f]))
    table = {n: (from_el_az(el, az), from_el_az(el, az)) for n, (el, az) in STRAIGHT.items()}
    for n, v in acc.items():
        if len(v) >= 5 and n != "moving":
            table[n] = (unit(np.median([x[0] for x in v], 0)), unit(np.median([x[1] for x in v], 0)))
    from generate4 import BENT_CANON
    for n, c in COACH_FOLDS.items():
        u, f = BENT_CANON[c]
        table[n] = (unit(np.array(u, float)), unit(np.array(f, float)))
    return table


def check(model: dict, routine: list[list[dict]]) -> dict:
    """How the written counts sit in the data: steps never allowed, asymmetric pairs, holds."""
    flat = [c["pair"] for bar in routine for c in bar]
    bad = sum(1 for a, b in itertools.pairwise(flat) for s in (0, 1) if b[s] not in model["allowed"].get(a[s], ()))
    return {"counts": len(flat), "disallowed_steps": bad, "symmetric": round(np.mean([L == R for L, R in flat]), 2),
            "holds": round(np.mean([a == b for a, b in itertools.pairwise(flat)]), 2)}


def main() -> None:
    from generate4 import base_windows
    model = learn(base_windows())
    print(f"{model['n_bars']} full 8-counts, second half repeats {model['repeat']:.2f}; {len(model['pairs'])} pairs")
    for a in sorted(model["allowed"], key=lambda x: -len(model["allowed"][x])):
        nxt = sorted(model["allowed"][a] - {a}, key=lambda b: -model["step"][a][b])
        print(f"  {a:<36} -> {', '.join(nxt)}")
    print("never in one count (bridged):", "hand on hip -> up:", " -> ".join(bridge(model, "hand on hip", "up")))
    sym = sum(v for k, v in model["pairs"].items() if k[0] == k[1]) / sum(model["pairs"].values())
    print(f"symmetric share of held pairs: {sym:.2f}")
    rng = np.random.default_rng(1)
    r = write_routine(rng, model, [1, 2], {})
    for bar in r:
        print(" | ".join(f"{KO.get(c['pair'][0], c['pair'][0])}/{KO.get(c['pair'][1], c['pair'][1])}" for c in bar))
    print(check(model, r))


if __name__ == "__main__":
    main()
