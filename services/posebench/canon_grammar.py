"""Cheer arm and leg grammar learned from the decoded squads, and the routine writer that uses it.

Data: per base window, per count, the group's shape of each arm (most common decoded cheer shape among the
members, canon_eval.references) and the group's leg state / jump flag (majority over moves/vocab.json) -
the group vote is steadier than any one dancer's estimate.
Learned:
  step[a][b]   per arm, how often an arm holding shape a holds shape b on the next count (left and right arms
               pooled: names are in each arm's own outward frame)
  pairs        how often each (left, right) pair is held - symmetric pairs dominate, odd asymmetric ones are rare;
               two straight arms one grid step apart (T + high diagonal) are left out as sloppy / misestimated holds
  second half  how often the second 4 counts of an 8-count repeat the first 4 (>= 3 of 4 counts the same)
  legs         group leg-state transitions, count-in-bar rhythm, arm-leg pairing, arm-leg co-change rate,
               kneeling half-bar block rates, and upright jump rate over {stand, heel kick, lunge, squat, kneel}
               (leg lift is omitted because the frontal motion library has too few clean transitions)
Writing, count by count: the next arm pair is drawn among pairs the squads hold (>= MIN_PAIR times), weighted by
the pair's frequency and by each arm's step probability from the current shape. A step an arm never or almost
never takes in one count (P < MIN_STEP, e.g. hand on hip straight to up) is not drawn; when the writer must
reach such a shape (a repeated half, a chorus), it goes through the most likely connecting shape (shortest path
over allowed steps) instead of jumping. Legs are written on top of the arm routine with hard physical rules:
single-leg moves (heel kick, lunge) always specify one active leg and a supporting leg (no back-to-back heel
kicks, no kneel <-> heel kick/lunge/jump in one count), kneels occur only in sustained 4-count blocks with
compatible arms, and squats stay 1-2 count accents.

usage: python canon_grammar.py      (prints the learned model and a sample 8-count sheet)
"""

from __future__ import annotations

import heapq
import itertools
import json
import warnings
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
# Leg grammar constants (leg lift omitted: <10 clean frontal stand <-> leg lift transitions in the motion library)
LEG_STATES = ("stand", "heel kick", "lunge", "squat", "kneel")
UPRIGHT_LEGS = ("stand", "heel kick", "lunge", "squat")
SINGLE_LEG_STATES = ("heel kick", "lunge")
LEG_ALLOWED = {
    "stand": {"stand", "heel kick", "lunge", "squat", "kneel"},
    "heel kick": {"stand", "lunge", "squat"},
    "lunge": {"stand", "heel kick", "lunge", "squat"},
    "squat": {"stand", "heel kick", "lunge", "squat", "kneel"},
    "kneel": {"kneel", "stand", "squat"},
}
JUMP_ALLOWED_PREV = {"stand", "heel kick", "lunge", "squat"}
JUMP_ALLOWED_CUR = {"stand", "heel kick"}
MAX_SQUAT_RUN = 2  # real squads: 106/112 squat runs are 1 count, 6/112 are 2 counts
MAX_LUNGE_RUN = 2
MIN_KNEEL_BLOCK = 4  # real squads kneel in half-bar or full-bar blocks (kneel -> kneel ~0.89), not 1-count flickers
KNEEL_BAD_ARMS = {"up", "front high", "across high"}
LEG_MIN_VOTERS = 3
# Formation & travel constants grounded in 11 decoded squad windows (6 homography windows:
# group travel 3.36/min, row-change 1.68/min, median travel 0.61 m over 4 counts, p90 0.47 m/count,
# mirrored pairs preserved median 1.00; turn & run-on-toes omitted because frontal lower-body library
# filters yaw <= 55 deg).
FORMATION_TYPES = ("two_rows", "single_line", "v_shape", "inv_v", "three_rows")
TRAVEL_SIMPLE_PAIRS = (
    HIP_PAIR,
    ("T side", "T side"),
    ("low diagonal out", "low diagonal out"),
    ("high diagonal out", "high diagonal out"),
)
TRAVEL_MAX_STEP_M = 0.28  # max floor travel per count so natural strides cover distance (4c <= 1.12 m, 8c <= 2.24 m)
TRAVEL_MIN_DIST_M = 0.50  # min net member displacement to count as a travel segment
MIN_PAIR_DIST_M = 0.45  # minimum pelvis-to-pelvis distance (m) between any two members on any travel frame
PLAN_MIN_PAIR_DIST_M = 0.55  # planning safety margin above MIN_PAIR_DIST_M for nonlinear step paths
_VOCAB_CACHE: dict | None = None
# folds as a coach teaches them (generate4.BENT_CANON, blind-reviewed before): the reference dancer's own IK folds
# put the fist inside the belly once the arm is placed on another torso (AI review of the first learned routine)
COACH_FOLDS = {"hand on hip": "hand on hip", "hand beside own ear / back of head": "hand to head",
               "fist at chest": "across the chest"}  # weight of the pair frequency against the arms' step probabilities


def _load_vocab_legs() -> dict[str, dict[tuple[int, int], tuple[str, bool]]]:
    """Cached per-window (bar, count) -> (majority leg state, majority jump flag) from moves/vocab.json."""
    global _VOCAB_CACHE
    if _VOCAB_CACHE is not None:
        return _VOCAB_CACHE
    p = work_root() / "moves" / "vocab.json"
    out: dict[str, dict[tuple[int, int], tuple[str, bool]]] = {}
    if not p.exists():
        _VOCAB_CACHE = out
        return out
    doc = json.loads(p.read_text(encoding="utf-8"))
    by_w: dict[str, dict[tuple[int, int], list[tuple[str, str]]]] = defaultdict(lambda: defaultdict(list))
    for seq in doc.get("sequences", []):
        w = seq["clip"]
        for c in seq["counts"]:
            lg = c.get("legs")
            if lg and lg != "unknown":
                by_w[w][(int(c["bar"]), int(c["count"]))].append((lg, c.get("step", "unknown")))
    for w, counts in by_w.items():
        wmap = {}
        for key, vals in counts.items():
            if len(vals) < LEG_MIN_VOTERS:
                continue
            maj_leg = Counter(lg for lg, _ in vals).most_common(1)[0][0]
            steps = [st for _, st in vals if st not in (None, "unknown")]
            is_jump = bool(steps) and Counter(steps).most_common(1)[0][0] == "jump"
            wmap[key] = (maj_leg, is_jump)
        out[w] = wmap
    _VOCAB_CACHE = out
    return out


def learn_legs(windows: list[str]) -> dict:
    """Learn leg transitions, arm-leg affinities, count-in-bar rhythm, co-change rates, kneeling half-bar
    block probabilities and upright jump rate from the base squad windows."""
    vlegs = _load_vocab_legs()
    leg_tot = Counter()
    leg_step: dict[str, Counter] = defaultdict(Counter)
    leg_arm: dict[str, Counter] = defaultdict(Counter)
    leg_pair: dict[tuple[str, str], Counter] = defaultdict(Counter)
    leg_count: dict[int, Counter] = defaultdict(Counter)
    co = Counter()
    hk_even_w, hk_odd_w = 0, 0
    kneel_half = Counter()  # ("enter"|"stay_from_up", "enter_from_kn"|"stay_kn")
    jump_ok = Counter()  # (prev_leg, cur_leg) -> total upright sightings
    jump_hit = Counter()  # (prev_leg, cur_leg) -> jump sightings
    n_valid = 0

    for w in windows:
        p = work_root() / "notation" / f"{w}_canon.json"
        wmap = vlegs.get(w)
        if not p.exists() or not wmap:
            continue
        d = json.loads(p.read_text(encoding="utf-8"))
        refs = references(d["members"], None)
        m0 = next(iter(d["members"].values()))
        seq = []
        for i, r in enumerate(refs):
            b, c = int(m0[i]["bar"]), int(m0[i]["count"])
            lv = wmap.get((b, c))
            lg = lv[0] if lv and lv[0] in LEG_STATES else None
            jp = bool(lv[1]) if lv else False
            seq.append((b, c, r["L"], r["R"], lg, jp))

        w_hk_even = sum(1 for _, c, _, _, lg, _ in seq if lg == "heel kick" and c % 2 == 0)
        w_hk_odd = sum(1 for _, c, _, _, lg, _ in seq if lg == "heel kick" and c % 2 == 1)
        if w_hk_even + w_hk_odd >= 5:
            if w_hk_even >= w_hk_odd:
                hk_even_w += 1
            else:
                hk_odd_w += 1

        for _, c, L, R, lg, _ in seq:
            if lg is None:
                continue
            n_valid += 1
            leg_tot[lg] += 1
            leg_count[c][lg] += 1
            if L and R:
                leg_pair[(L, R)][lg] += 1
            for a in (L, R):
                if a:
                    leg_arm[a][lg] += 1

        for (b0, c0, L0, R0, lg0, _), (b1, c1, L1, R1, lg1, jp1) in itertools.pairwise(seq):
            consec = (b1 == b0 and c1 == c0 + 1) or (b1 == b0 + 1 and c0 == 8 and c1 == 1)
            if not consec or lg0 is None or lg1 is None:
                continue
            leg_step[lg0][lg1] += 1
            if lg0 in JUMP_ALLOWED_PREV and lg1 in JUMP_ALLOWED_CUR:
                jump_ok[(lg0, lg1)] += 1
                if jp1:
                    jump_hit[(lg0, lg1)] += 1
            if L0 and R0 and L1 and R1:
                co[(lg0 != lg1, (L0, R0) != (L1, R1))] += 1

        # Half-bar kneeling blocks (4-count chunks: counts 1..4 and 5..8)
        halves: dict[tuple[int, int], list[tuple[str, str | None, str | None]]] = defaultdict(list)
        for b, c, L, R, lg, _ in seq:
            if lg is not None:
                halves[(b, 0 if c <= 4 else 1)].append((lg, L, R))
        prev_kn = False
        for key in sorted(halves):
            items = halves[key]
            if len(items) < 3:
                prev_kn = False
                continue
            is_kn = sum(x[0] == "kneel" for x in items) / len(items) >= 0.75
            kneel_half[("from_kn" if prev_kn else "from_up", is_kn)] += 1
            prev_kn = is_kn

    tot = max(sum(leg_tot.values()), 1)
    prior = {lg: (leg_tot[lg] + 1.0) / (tot + len(LEG_STATES)) for lg in LEG_STATES}
    step_prob = {}
    for lg0 in LEG_STATES:
        c = leg_step[lg0]
        allowed = LEG_ALLOWED[lg0]
        denom = sum(c[lg1] for lg1 in allowed) + 0.5 * len(allowed)
        step_prob[lg0] = {lg1: (c[lg1] + 0.5) / denom for lg1 in allowed}

    # Smoothed likelihood ratios P(lg | arm) / P(lg)
    arm_aff: dict[str, dict[str, float]] = {}
    for a, c in leg_arm.items():
        n = sum(c.values())
        arm_aff[a] = {lg: ((c[lg] + 4.0 * prior[lg]) / (n + 4.0)) / prior[lg] for lg in LEG_STATES}
    pair_aff: dict[tuple[str, str], dict[str, float]] = {}
    for pr, c in leg_pair.items():
        n = sum(c.values())
        if n >= 5:
            pair_aff[pr] = {lg: ((c[lg] + 6.0 * prior[lg]) / (n + 6.0)) / prior[lg] for lg in LEG_STATES}

    # Count-in-bar likelihood ratios for non-kneel states (squat/lunge/stand)
    count_aff: dict[int, dict[str, float]] = {}
    for k in range(1, 9):
        c = leg_count[k]
        n = sum(c.values())
        count_aff[k] = {lg: ((c[lg] + 8.0 * prior[lg]) / (n + 8.0)) / prior[lg] for lg in LEG_STATES}

    p_chg_arm_chg = co[(True, True)] / max(co[(True, True)] + co[(False, True)], 1)
    p_chg_arm_hold = co[(True, False)] / max(co[(True, False)] + co[(False, False)], 1)
    kn_enter = kneel_half[("from_up", True)] / max(kneel_half[("from_up", True)] + kneel_half[("from_up", False)], 1)
    kn_stay = kneel_half[("from_kn", True)] / max(kneel_half[("from_kn", True)] + kneel_half[("from_kn", False)], 1)
    tot_j_ok = sum(jump_ok.values())
    base_jump = sum(jump_hit.values()) / max(tot_j_ok, 1)
    jump_prob = {k: (jump_hit[k] + 5.0 * base_jump) / (n + 5.0) for k, n in jump_ok.items()}
    return {
        "n_valid": n_valid, "prior": prior, "step": step_prob, "arm_aff": arm_aff, "pair_aff": pair_aff,
        "count_aff": count_aff, "p_chg_arm_chg": p_chg_arm_chg, "p_chg_arm_hold": p_chg_arm_hold,
        "kneel_enter_half": kn_enter, "kneel_stay_half": kn_stay, "jump_base": base_jump, "jump_prob": jump_prob,
        "hk_even_share": hk_even_w / max(hk_even_w + hk_odd_w, 1),
    }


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
            "n_bars": sum(halves.values()), "legs": learn_legs(windows)}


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


def _arm_bar_score(model: dict, bar: list[tuple], tail: list[tuple]) -> tuple[int, int, int, int]:
    """(disallowed_steps, hold_or_hip_run_over, distinct_pair_shortfall, bar_hip_over) for a candidate 8-count."""
    full = tail[-MAX_HOLD:] + bar
    bad_n = _disallowed_count(model, full)
    r_any, r_hip = _max_runs(full)
    run_over = max(0, r_any - MAX_HOLD) + max(0, r_hip - MAX_HIP_HOLD)
    pair_short = max(0, MIN_BAR_PAIRS - len(set(bar)))
    hip_over = max(0, sum(p == HIP_PAIR for p in bar) - MAX_BAR_HIP)
    return (bad_n, run_over, pair_short, hip_over)


def _fallback_arm_bar(model: dict, cur: tuple | None, tail: list[tuple], beam_width: int = 48) -> list[tuple] | None:
    """Deterministic bounded beam search for a legal 8-count when random BAR_RETRIES all fail."""
    pairs_sorted = [p for p, _ in model["pairs"].most_common()]
    if not pairs_sorted:
        return None
    allowed = model["allowed"]
    hist_prefix = tail[-MAX_HOLD:]
    beam: list[list[tuple]] = [[]]
    for _ in range(8):
        nxt_beam: list[tuple[tuple[int, int, int], list[tuple]]] = []
        seen_states: set[tuple] = set()
        for seq in beam:
            prev = seq[-1] if seq else cur
            hist = hist_prefix + seq
            hip_n = sum(p == HIP_PAIR for p in seq)
            for rank, p in enumerate(pairs_sorted):
                if prev is not None and (p[0] not in allowed.get(prev[0], ()) or p[1] not in allowed.get(prev[1], ())):
                    continue
                if p == HIP_PAIR and hip_n >= MAX_BAR_HIP:
                    continue
                r_any, r_hip = _max_runs(hist + [p])
                if r_any > MAX_HOLD or r_hip > MAX_HIP_HOLD:
                    continue
                cand = seq + [p]
                sig = (p, _trailing_run(hist + [p]), min(len(set(cand)), MIN_BAR_PAIRS), sum(x == HIP_PAIR for x in cand))
                if sig in seen_states:
                    continue
                seen_states.add(sig)
                # Prefer hitting MIN_BAR_PAIRS quickly, low hip usage, then common squad pairs
                prio = (-min(len(set(cand)), MIN_BAR_PAIRS), sum(x == HIP_PAIR for x in cand), rank)
                nxt_beam.append((prio, cand))
        if not nxt_beam:
            return None
        nxt_beam.sort(key=lambda x: x[0])
        beam = [cand for _, cand in nxt_beam[:beam_width]]
    for bar in beam:
        if _arm_bar_score(model, bar, tail) == (0, 0, 0, 0):
            return bar
    return None


def _leg_seq_valid(cand_legs: list[str], prev_leg: str, prev_run: int) -> bool:
    """True when appending `cand_legs` after `prev_leg` (repeated `prev_run` times) obeys all hard leg rules."""
    cur_lg, cur_run = prev_leg, prev_run
    for lg in cand_legs:
        if cur_run > 0 and lg not in LEG_ALLOWED.get(cur_lg, set()):
            return False
        if cur_run > 0 and lg == cur_lg:
            cur_run += 1
        else:
            if cur_run > 0 and cur_lg == "kneel" and cur_run < MIN_KNEEL_BLOCK:
                return False
            cur_lg, cur_run = lg, 1
        if cur_lg == "squat" and cur_run > MAX_SQUAT_RUN:
            return False
        if cur_lg == "lunge" and cur_run > MAX_LUNGE_RUN:
            return False
    return not (cur_lg == "kneel" and cur_run < MIN_KNEEL_BLOCK)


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


def _leg_arm_affinity(lm: dict, pair: tuple[str, str], lg: str) -> float:
    if pair in lm["pair_aff"]:
        return lm["pair_aff"][pair][lg]
    aL = lm["arm_aff"].get(pair[0], {}).get(lg, 1.0)
    aR = lm["arm_aff"].get(pair[1], {}).get(lg, 1.0)
    return float(np.sqrt(aL * aR))


def _kneel_compatible(lm: dict, half: list[dict]) -> tuple[bool, float]:
    """True when a 4-count half's arm shapes match real squads' kneeling arm profile (low/level, no up)."""
    arms = [a for c in half for a in c["pair"]]
    if any(a in KNEEL_BAD_ARMS for a in arms):
        return False, 0.0
    if all(c["pair"] == HIP_PAIR for c in half):
        return False, 0.0
    affs = [_leg_arm_affinity(lm, c["pair"], "kneel") for c in half]
    mean_aff = float(np.mean(affs))
    return mean_aff >= 0.65, mean_aff


def _pick_leg_side(rng, lg: str, pair: tuple[str, str], last_side: str | None) -> str | None:
    if lg == "stand":
        return None
    if lg == "squat":
        return "both"
    if lg == "kneel":
        return last_side if last_side in ("L", "R") else ("L" if rng.random() < 0.7 else "R")
    # Single-leg moves (heel kick, lunge): alternate supporting leg naturally; break ties toward active arm
    if last_side in ("L", "R"):
        return "R" if last_side == "L" else "L"
    if pair[0] != pair[1]:
        if pair[0] == "hand on hip":
            return "R"
        if pair[1] == "hand on hip":
            return "L"
    return "R" if rng.random() < 0.5 else "L"


def _sample_upright_leg(
    rng, lm: dict, prev_leg: str, pair: tuple[str, str], count_1_8: int, arm_changed: bool,
    hk_even: bool, run_len: int,
) -> str:
    cands = [lg for lg in UPRIGHT_LEGS if lg in LEG_ALLOWED[prev_leg]]
    if prev_leg == "squat" and run_len >= MAX_SQUAT_RUN and "squat" in cands:
        cands.remove("squat")
    if prev_leg == "lunge" and run_len >= MAX_LUNGE_RUN and "lunge" in cands:
        cands.remove("lunge")
    if not cands:
        return "stand"
    w = np.zeros(len(cands), float)
    for i, lg in enumerate(cands):
        p = lm["step"][prev_leg].get(lg, 0.01)
        p *= _leg_arm_affinity(lm, pair, lg) ** 0.75
        if lg == "heel kick":
            # Individual squads lock heel kicks cleanly to either even (2,4,6,8) or odd (1,3,5,7) counts
            on_beat = (count_1_8 % 2 == 0) if hk_even else (count_1_8 % 2 == 1)
            p *= 1.95 if on_beat else 0.10
        else:
            p *= lm["count_aff"][count_1_8].get(lg, 1.0) ** 0.6
        # Co-change coupling: legs change ~2.3x more often when arms change than when arms hold
        if prev_leg in ("stand", "lunge", "squat"):
            chg = lg != prev_leg
            if arm_changed:
                p *= 1.35 if chg else 0.70
            else:
                p *= 0.35 if chg else 1.50
        w[i] = max(p, 1e-6)
    return cands[int(rng.choice(len(cands), p=w / w.sum()))]


def attach_legs(rng, model: dict, routine: list[list[dict]], bars: list[int], section_of: dict) -> list[list[dict]]:
    """Attach learned leg states (leg, leg_side, jump) to an arm routine, obeying hard physical rules and
    song section repetition."""
    lm = model.get("legs")
    if not lm or lm.get("n_valid", 0) == 0:
        for bar in routine:
            for c in bar:
                c.setdefault("leg", "stand")
                c.setdefault("leg_side", None)
                c.setdefault("jump", False)
        return routine

    hk_even = bool(rng.random() < lm["hk_even_share"])
    written_legs: dict = {}
    prev_leg = "stand"
    prev_side: str | None = None
    last_single_side: str | None = None
    run_len = 0

    for b, bar in zip(bars, routine):
        key = section_of.get(b)
        bar_pairs = [c["pair"] for c in bar]
        if key in written_legs and written_legs[key][0] == bar_pairs:
            saved = written_legs[key][1]
            repaired: list[tuple[str, str | None, bool]] | None = None
            if _leg_seq_valid([x[0] for x in saved], prev_leg, run_len):
                repaired = list(saved)
            else:
                # Repair count 1 to stand if coming from an incompatible state or exceeding a run cap,
                # but only accept if all rules (incl. MIN_KNEEL_BLOCK and squat/lunge caps) still hold.
                cand_rep = [("stand", None, False)] + list(saved[1:])
                if _leg_seq_valid([x[0] for x in cand_rep], prev_leg, run_len):
                    repaired = cand_rep
            if repaired is not None:
                # Never allow jump on a forbidden transition
                for i, (lg, sd, jp) in enumerate(repaired):
                    pl = prev_leg if i == 0 else repaired[i - 1][0]
                    jp_ok = jp and (pl in JUMP_ALLOWED_PREV) and (lg in JUMP_ALLOWED_CUR)
                    bar[i]["leg"], bar[i]["leg_side"], bar[i]["jump"] = lg, sd, jp_ok
                for i in range(len(bar)):
                    lg, sd = bar[i]["leg"], bar[i]["leg_side"]
                    run_len = run_len + 1 if (run_len > 0 and lg == prev_leg) else 1
                    prev_leg, prev_side = lg, sd
                    if lg in SINGLE_LEG_STATES:
                        last_single_side = sd
                continue

        arm_half_repeat = bar_pairs[:4] == bar_pairs[4:]
        bar_legs: list[tuple[str, str | None, bool]] = []
        for half_idx in (0, 1):
            half = bar[half_idx * 4:(half_idx + 1) * 4]
            # Repeat legs on repeated second half only if arms repeat AND join obeys all transition/run/kneel rules
            if half_idx == 1 and arm_half_repeat and _leg_seq_valid([x[0] for x in bar_legs[:4]], prev_leg, run_len):
                # Mirror single-leg side on repeated half for balanced L/R cheer look
                rep_half = []
                for j, (lg, sd, jp) in enumerate(bar_legs[:4]):
                    nsd = ("R" if sd == "L" else "L") if lg in SINGLE_LEG_STATES and sd in ("L", "R") else sd
                    pl = prev_leg if j == 0 else rep_half[j - 1][0]
                    njp = jp and (pl in JUMP_ALLOWED_PREV) and (lg in JUMP_ALLOWED_CUR)
                    rep_half.append((lg, nsd, njp))
                for j, (lg, sd, jp) in enumerate(rep_half):
                    half[j]["leg"], half[j]["leg_side"], half[j]["jump"] = lg, sd, jp
                    bar_legs.append((lg, sd, jp))
                    run_len = run_len + 1 if (run_len > 0 and lg == prev_leg) else 1
                    prev_leg, prev_side = lg, sd
                    if lg in SINGLE_LEG_STATES:
                        last_single_side = sd
                continue

            # Check if this 4-count half should be a sustained kneeling block (only where real squads kneel)
            can_kneel_enter = prev_leg in ("stand", "squat", "kneel")
            compat, kn_aff = _kneel_compatible(lm, half)
            do_kneel = False
            if can_kneel_enter and compat:
                if prev_leg == "kneel":
                    p_kn = lm["kneel_stay_half"]
                else:
                    # Only ~25-35% of written halves are kneel-compatible, so scale the unconditional entry rate
                    # by the compatible-arm affinity to match the squads' overall kneeling share without kneeling on high arms
                    p_kn = min(0.45, lm["kneel_enter_half"] * min(kn_aff * 2.4, 4.0))
                do_kneel = bool(rng.random() < p_kn)

            if do_kneel:
                ksd = prev_side if prev_leg == "kneel" and prev_side in ("L", "R") else _pick_leg_side(rng, "kneel", half[0]["pair"], None)
                for j in range(4):
                    half[j]["leg"], half[j]["leg_side"], half[j]["jump"] = "kneel", ksd, False
                    bar_legs.append(("kneel", ksd, False))
                    run_len = run_len + 1 if prev_leg == "kneel" else 1
                    prev_leg, prev_side = "kneel", ksd
                continue

            for j in range(4):
                count_1_8 = half_idx * 4 + j + 1
                c = half[j]
                arm_chg = c["move"] != "hold"
                lg = _sample_upright_leg(rng, lm, prev_leg, c["pair"], count_1_8, arm_chg, hk_even, run_len)
                if lg in SINGLE_LEG_STATES:
                    sd = prev_side if lg == prev_leg and prev_side in ("L", "R") else _pick_leg_side(rng, lg, c["pair"], last_single_side)
                    last_single_side = sd
                else:
                    sd = _pick_leg_side(rng, lg, c["pair"], prev_side)
                jp = False
                if prev_leg in JUMP_ALLOWED_PREV and lg in JUMP_ALLOWED_CUR:
                    pj = lm["jump_prob"].get((prev_leg, lg), lm["jump_base"])
                    if c["pair"] == HIP_PAIR:
                        pj *= 0.25
                    jp = bool(rng.random() < pj)
                c["leg"], c["leg_side"], c["jump"] = lg, sd, jp
                bar_legs.append((lg, sd, jp))
                run_len = run_len + 1 if lg == prev_leg else 1
                prev_leg, prev_side = lg, sd

        if key is not None and key not in written_legs:
            written_legs[key] = (bar_pairs, bar_legs)
    return routine


def write_routine(rng, model: dict, bars: list[int], section_of: dict) -> list[list[dict]]:
    """8 counts per bar: {"pair": (L, R), "move": hold | snap, "leg": ..., "leg_side": ..., "jump": bool}.
    A chorus that comes back is danced the same."""
    written: dict = {}
    routine, cur = [], None
    tail: list[tuple] = []
    for b in bars:
        key = section_of.get(b)
        reused = False
        if key in written:
            want = [c["pair"] for c in written[key]]
            bar = _realise_bar(model, want, cur)
            if _arm_bar_score(model, bar, tail) == (0, 0, 0, 0):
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
                score = _arm_bar_score(model, bar, tail)
                if score == (0, 0, 0, 0):
                    best_bar, best_score = bar, score
                    break
                if score < best_score:
                    best_score, best_bar = score, bar
            if best_score != (0, 0, 0, 0):
                fb = _fallback_arm_bar(model, cur, tail)
                if fb is not None:
                    best_bar, best_score = fb, (0, 0, 0, 0)
                else:
                    warnings.warn(
                        f"write_routine: bar {b} could not satisfy arm rules after {BAR_RETRIES} retries "
                        f"and fallback (score={best_score})",
                        RuntimeWarning,
                        stacklevel=2,
                    )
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
    return attach_legs(rng, model, routine, bars, section_of)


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


def formation_coords(name: str, n_members: int, x_shift: float = 0.0) -> list[tuple[float, float]]:
    """Symmetric stage-floor `(x, z)` in metres (MHR coords: +x viewer right, +z audience front, -z back).

    Always preserves left-to-right ordering `x_0 < ... < x_{n-1}` (no crossing paths) and exact
    mirrored pairs `(m, n - 1 - m)` with `(x[m] - x_shift) == -(x[n - 1 - m] - x_shift)` and `z[m] == z[n - 1 - m]`.
    """
    n = int(n_members)
    if n <= 1:
        return [(round(x_shift, 3), 0.0)]
    half = n // 2
    has_center = n % 2 == 1
    # Build right half (from inner to outer) and mirror onto left half so symmetry is exact by construction
    xs = [0.0] * n
    zs = [0.0] * n

    if name == "single_line":
        step = 1.05 if n >= 7 else 1.25
        for k in range(half):
            mag = (k + (1.0 if has_center else 0.5)) * step
            xs[half + (1 if has_center else 0) + k] = mag
            xs[half - 1 - k] = -mag
    elif name == "two_rows":
        # Staggered 2 rows: back row sits in the gaps between front-row dancers (half-spacing offset
        # with slight perspective widening on the back row so audience sightlines stay unobstructed).
        z_f, z_b = 0.55, -0.55
        h = 0.86 if n >= 7 else 0.96  # half of within-row spacing (within-row spacing = 2*h = 1.72..1.92 m)
        back_persp = 1.10  # compensate ~10% perspective shrink of back row relative to front row
        if has_center:
            zs[half] = z_f
        for k in range(half):
            is_front = (k % 2 == 1) if has_center else (k % 2 == 0)
            z = z_f if is_front else z_b
            base_mag = (k + 1) * h
            mag = base_mag if is_front else base_mag * back_persp
            r_idx = half + (1 if has_center else 0) + k
            l_idx = half - 1 - k
            xs[r_idx], zs[r_idx] = mag, z
            xs[l_idx], zs[l_idx] = -mag, z
    elif name in ("v_shape", "inv_v"):
        sign = 1.0 if name == "v_shape" else -1.0
        inner = 0.78 if not has_center else 1.02
        step = 0.98 if n >= 7 else 1.08
        max_k = max(half - 1, 1)
        if has_center:
            zs[half] = 0.58 * sign
        for k in range(half):
            frac = (k + (1 if has_center else 0)) / (max_k + (1 if has_center else 0))
            z = sign * (0.58 - 1.16 * frac)
            # Slight perspective widening for deeper dancers (z < 0) so wings stay cleanly separated
            persp = 1.0 + 0.08 * max(0.0, -z)
            mag = (inner + k * step) * persp
            r_idx = half + (1 if has_center else 0) + k
            l_idx = half - 1 - k
            xs[r_idx], zs[r_idx] = mag, z
            xs[l_idx], zs[l_idx] = -mag, z
    elif name == "three_rows" and n >= 7:
        # Staggered 3 rows (front +0.70, mid 0.00, back -0.70) with half-spacing offset between rows,
        # strict left-to-right x-ordering, and perspective widening on deeper rows for clean sightlines.
        h = 0.86 if n <= 8 else 0.84
        row_cycle = (0.0, -0.70, 0.70) if has_center else (0.70, 0.0, -0.70)
        if has_center:
            zs[half] = 0.70
        for k in range(half):
            z = row_cycle[k % 3]
            persp = 1.0 - 0.08 * z
            mag = (k + 1) * h * persp
            r_idx = half + (1 if has_center else 0) + k
            l_idx = half - 1 - k
            xs[r_idx], zs[r_idx] = mag, z
            xs[l_idx], zs[l_idx] = -mag, z
    else:
        return formation_coords("two_rows", n, x_shift=x_shift)

    return [(round(x + x_shift, 3), round(z, 3)) for x, z in zip(xs, zs)]


def _simplify_travel_half_arms(
    rng,
    model: dict,
    routine: list[list[dict]],
    bar_idx: int,
    half_idx: int,
) -> bool:
    """Try to replace a 4-count travel half's arms with simple measured travel holds (hand on hip, T side,
    low/high diagonal holds) while strictly preserving (0, 0, 0, 0) arm rule score across the full routine."""
    bar = routine[bar_idx]
    prev_tail = [c["pair"] for b in routine[:bar_idx] for c in b]
    cur_pairs = [c["pair"] for c in bar]
    c0, c1 = half_idx * 4, half_idx * 4 + 4
    prev_p = cur_pairs[c0 - 1] if c0 > 0 else (prev_tail[-1] if prev_tail else None)
    next_p = cur_pairs[c1] if c1 < 8 else (routine[bar_idx + 1][0]["pair"] if bar_idx + 1 < len(routine) else None)

    simple = [p for p in TRAVEL_SIMPLE_PAIRS if p in model["pairs"]]
    if len(simple) < 2:
        return False
    # Build candidate 4-count simple hold sequences (2+2 holds or 1+2+1 / 2+1+1) featuring hand-on-hip / open holds
    cands: list[list[tuple[str, str]]] = []
    for a in simple:
        for b in simple:
            if a == b:
                continue
            cands.append([a, a, b, b])
            cands.append([a, b, b, a])
            if a == HIP_PAIR:
                cands.append([a, a, b, b])
    rng.shuffle(cands)

    for raw in cands:
        seq = list(raw)
        # Bridge first count from prev_p if direct step is disallowed
        if prev_p is not None and _disallowed_count(model, [prev_p, seq[0]]) > 0:
            path = reach(model, prev_p, seq[0])
            if len(path) == 2:
                seq[0] = path[0]
            else:
                continue
        # Bridge last count into next_p if needed
        if next_p is not None and _disallowed_count(model, [seq[-1], next_p]) > 0:
            path = reach(model, seq[-2], next_p)
            if len(path) == 2 and path[0] in model["pairs"]:
                seq[-1] = path[0]
            else:
                continue
        new_bar = cur_pairs[:c0] + seq + cur_pairs[c1:]
        if _arm_bar_score(model, new_bar, prev_tail) != (0, 0, 0, 0):
            continue
        # Also verify the following bar stays (0, 0, 0, 0)
        if bar_idx + 1 < len(routine):
            nxt_pairs = [c["pair"] for c in routine[bar_idx + 1]]
            if _arm_bar_score(model, nxt_pairs, prev_tail + new_bar) != (0, 0, 0, 0):
                continue
        # Commit replacement and update move flags cleanly
        for k in range(c0, c1):
            p = new_bar[k]
            pp = new_bar[k - 1] if k > 0 else (prev_tail[-1] if prev_tail else None)
            bar[k]["pair"] = p
            bar[k]["move"] = "hold" if p == pp else "snap"
        if c1 < 8:
            bar[c1]["move"] = "hold" if bar[c1]["pair"] == bar[c1 - 1]["pair"] else "snap"
        elif bar_idx + 1 < len(routine):
            routine[bar_idx + 1][0]["move"] = (
                "hold" if routine[bar_idx + 1][0]["pair"] == bar[-1]["pair"] else "snap"
            )
        return True
    return False


def min_travel_pair_dist(
    from_coords: list[tuple[float, float]] | list[list[float]] | np.ndarray,
    to_coords: list[tuple[float, float]] | list[list[float]] | np.ndarray,
) -> float:
    """Exact minimum Euclidean distance (m) between any two members over alpha in [0, 1] along straight paths."""
    a = np.asarray(from_coords, dtype=float)
    b = np.asarray(to_coords, dtype=float)
    n = len(a)
    if n < 2:
        return float("inf")
    best = float("inf")
    v = b - a
    for i in range(n):
        for j in range(i + 1, n):
            dp0 = a[i] - a[j]
            dv = v[i] - v[j]
            denom = float(dv @ dv)
            t = float(np.clip(-(dp0 @ dv) / denom, 0.0, 1.0)) if denom > 1e-12 else 0.0
            d = float(np.linalg.norm(dp0 + t * dv))
            best = min(best, d)
    return best


def _travel_step_labels(kind: str, deltas: list[tuple[float, float]], ev_cnt: int, nxt_xshift: float, cur_xshift: float) -> list[str]:
    """Human-readable per-count travel step labels for routine.json and sheet.txt (e.g. 'step R (side)')."""
    if kind == "unison_shift":
        # Dancer faces viewer (+z): moving +x (viewer right) is dancer's left (L leads); -x is dancer's right (R leads)
        moving_pos_x = nxt_xshift > cur_xshift
        lead, trail = ("L", "R") if moving_pos_x else ("R", "L")
        return [f"step {lead} (side)" if j % 2 == 0 else f"close {trail} (side)" for j in range(ev_cnt)]
    moving = [(abs(dx), abs(dz)) for dx, dz in deltas if np.hypot(dx, dz) >= 0.15]
    if not moving:
        axis = "side"
    else:
        sum_x = sum(ax for ax, _ in moving)
        sum_z = sum(az for _, az in moving)
        if sum_x >= 2.0 * sum_z:
            axis = "side"
        elif sum_z >= 2.0 * sum_x:
            axis = "front/back"
        else:
            axis = "diag"
    return [f"step out ({axis})" if j % 2 == 0 else f"close ({axis})" for j in range(ev_cnt)]


def plan_formation(
    rng,
    model: dict,
    routine: list[list[dict]],
    bars: list[int],
    section_of: dict,
    n_members: int = 8,
    dur_min: float | None = None,
) -> dict:
    """Attach a squad formation & travel track to a written routine.

    - Uses independent internal RNG sub-streams for slot/arm timing vs member-count-dependent formation
      geometry so changing `n_members` (>= 2) never alters arm notation or caller RNG state.
    - Places start formation and 4- or 8-count formation changes / unison side-travels at phrase & section
      boundaries calibrated to real squads' 3.36 group travels/min & 1.68 row-changes/min.
    - Preserves mirrored pairs `(m, n_members - 1 - m)` and checks pairwise clearance `>= PLAN_MIN_PAIR_DIST_M`
      along every candidate travel path.
    - Sets travelling counts to upright `stand` legs (preserving `check_legs` 0 violations) with explicit
      `travel_step` labels (e.g. 'step R (side)'), and simplifies travelling arms toward measured travel holds.
    """
    # Derive fixed-draw child RNGs so caller's RNG advance never depends on n_members or candidate counts
    s_slot, s_coord = int(rng.integers(0, 2**32 - 1)), int(rng.integers(0, 2**32 - 1))
    rng_slot = np.random.default_rng(s_slot)
    rng_coord = np.random.default_rng(s_coord)

    n_bars = len(routine)
    n_counts = n_bars * 8
    est_dur_min = float(dur_min) if (dur_min is not None and dur_min > 0) else (n_counts * 0.383 / 60.0)

    # 1. Choose travel slots & simplify travel arms BEFORE n_members-dependent geometry selection
    sec_change_bars = {
        bi for bi in range(1, n_bars)
        if section_of.get(bars[bi], (None,))[0] != section_of.get(bars[bi - 1], (None,))[0]
    }
    cand_slots: list[tuple[float, int, int]] = []
    for bi in range(1, n_bars):
        for hi in (0, 1):
            c0 = hi * 4
            half = routine[bi][c0 : c0 + 4]
            if any(c.get("leg") == "kneel" for c in half):
                continue
            if bi == 1 and hi == 0:
                continue
            prio = 1.0
            if bi in sec_change_bars and hi == 0:
                prio += 2.5  # section boundary downbeat
            elif (bi + 1) in sec_change_bars and hi == 1:
                prio += 1.8  # lead-in half-bar into new section
            if bi % 4 == 0 and hi == 0:
                prio += 2.0  # 4-bar phrase boundary (e.g. bar 5 count 1)
            elif bi % 2 == 0 and hi == 0:
                prio += 1.2  # 2-bar boundary
            elif bi % 2 == 1 and hi == 1:
                prio += 1.0  # half-bar lead-in (count 5)
            if bi == n_bars - 1 and hi == 1:
                prio *= 0.3  # prefer finishing settled in the final formation
            cand_slots.append((prio, bi, hi))

    # Calibrate total group travels to ~3.45/min (real unique-5 homog 3.36/min, 6-homog 3.54/min, all-11 3.91/min)
    target_events = 0
    if n_members >= 2 and cand_slots:
        expected = max(0.0, 3.45 * est_dur_min)
        lo = int(np.floor(expected))
        hi = int(np.ceil(expected))
        target_events = hi if (hi > lo and rng_slot.random() < (expected - lo)) else lo
        target_events = max(1, target_events) if est_dur_min >= 0.25 else target_events

    chosen_slots: list[tuple[int, int, int]] = []  # (bar_idx, half_idx, n_counts)
    pool = list(cand_slots)
    while len(chosen_slots) < target_events and pool:
        ws = np.array([x[0] for x in pool], float)
        pick = int(rng_slot.choice(len(pool), p=ws / ws.sum()))
        _, bi, hi = pool.pop(pick)
        c_idx = bi * 8 + hi * 4
        # Allow 8-count full-bar travels (~40%) on count-1 starts when kneel-free so wider transitions stay natural
        n_cnt = 4
        if hi == 0 and rng_slot.random() < 0.40 and not any(c.get("leg") == "kneel" for c in routine[bi][4:8]):
            n_cnt = 8
        # Keep at least 8 counts (1 full bar) settled between two travel windows
        if any(
            not (c_idx + n_cnt + 8 <= ob * 8 + oh * 4 or ob * 8 + oh * 4 + on + 8 <= c_idx)
            for ob, oh, on in chosen_slots
        ):
            continue
        chosen_slots.append((bi, hi, n_cnt))
    chosen_slots.sort()

    # Apply upright legs and simplified travel arms on chosen slots (member-count-invariant for all n_members >= 2)
    for bi, hi, ev_cnt in chosen_slots:
        c0_bar = hi * 4
        saved_legs = [
            (routine[bi][c0_bar + j].get("leg"), routine[bi][c0_bar + j].get("leg_side"), routine[bi][c0_bar + j].get("jump"))
            for j in range(ev_cnt)
        ]
        for j in range(ev_cnt):
            routine[bi][c0_bar + j]["leg"] = "stand"
            routine[bi][c0_bar + j]["leg_side"] = None
            routine[bi][c0_bar + j]["jump"] = False
        if check_legs(routine)["disallowed_leg_steps"] > 0:
            for j, (lg, sd, jp) in enumerate(saved_legs):
                routine[bi][c0_bar + j]["leg"], routine[bi][c0_bar + j]["leg_side"], routine[bi][c0_bar + j]["jump"] = lg, sd, jp
        else:
            for h_off in range(ev_cnt // 4):
                _simplify_travel_half_arms(rng_slot, model, routine, bi, hi + h_off)

    # 2. Choose start formation and collision-free transitions using rng_coord
    avail_forms = [f for f in FORMATION_TYPES if f != "three_rows" or n_members >= 7]
    start_weights = {
        "two_rows": 0.40,
        "single_line": 0.25,
        "v_shape": 0.20,
        "three_rows": 0.15,
        "inv_v": 0.0,
    }
    sw = np.array([start_weights.get(f, 0.05) for f in avail_forms], float)
    sw /= sw.sum()
    cur_form = avail_forms[int(rng_coord.choice(len(avail_forms), p=sw))]
    cur_xshift = 0.0
    cur_coords = formation_coords(cur_form, n_members, cur_xshift)
    start_form = cur_form
    start_coords = list(cur_coords)

    events: list[dict] = []
    travel_counts: set[int] = set()
    per_count_coords: list[list[tuple[float, float]]] = [list(cur_coords) for _ in range(n_counts + 1)]
    count_form_label: list[str] = [cur_form] * n_counts
    count_step_label: list[str | None] = [None] * n_counts

    def _travel_ok(
        from_cc: list[tuple[float, float]], to_cc: list[tuple[float, float]], n_cnt_: int,
    ) -> bool:
        dists_ = [
            float(np.hypot(to_cc[m][0] - from_cc[m][0], to_cc[m][1] - from_cc[m][1]))
            for m in range(n_members)
        ]
        return (
            max(dists_) <= n_cnt_ * TRAVEL_MAX_STEP_M + 1e-9
            and sum(d >= TRAVEL_MIN_DIST_M for d in dists_) >= max(2, n_members // 2)
            and min_travel_pair_dist(from_cc, to_cc) >= PLAN_MIN_PAIR_DIST_M
        )

    def _can_expand_to_8(bi_: int, hi_: int, ci_: int, ev_cnt_: int) -> bool:
        if ev_cnt_ != 4 or hi_ != 0:
            return False
        if not all(c.get("leg") == "stand" and not c.get("jump") for c in routine[bi_][4:8]):
            return False
        next_ci = min((k for k in slot_idx_map if k > ci_), default=n_counts + 16)
        return ci_ + 8 + 4 <= next_ci

    slot_idx_map = {bi * 8 + hi * 4: (bi, hi, n_cnt) for bi, hi, n_cnt in chosen_slots}
    has_fc = False
    ci = 0
    while ci < n_counts:
        if ci in slot_idx_map:
            bi, hi, ev_cnt = slot_idx_map[ci]
            # Calibrate formation_change rate to real 1.68/min (+-20% = 1.34..2.02/min):
            # no forced FC on every 24s routine; ~58% FC on first centered event, ~35% on subsequent centered events.
            if cur_xshift != 0.0 or n_members < 4:
                do_unison = True
            else:
                p_fc = 0.35 if has_fc else 0.58
                do_unison = bool(rng_coord.random() >= p_fc)

            nxt_form = cur_form
            nxt_xshift = cur_xshift
            valid_event = False
            if not do_unison:
                kind = "formation_change"
                nxt_xshift = 0.0
                other_forms = [f for f in avail_forms if f != cur_form]
                valid_next = [
                    f_cand for f_cand in other_forms
                    if _travel_ok(cur_coords, formation_coords(f_cand, n_members, 0.0), ev_cnt)
                ]
                # If a 4-count count-1 slot only has wider formation changes, expand 4 -> 8 counts when
                # the second half is already upright stand (keeps routine arms/legs invariant to n_members)
                if not valid_next and _can_expand_to_8(bi, hi, ci, ev_cnt):
                    valid_next = [
                        f_cand for f_cand in other_forms
                        if _travel_ok(cur_coords, formation_coords(f_cand, n_members, 0.0), 8)
                    ]
                    if valid_next:
                        ev_cnt = 8
                if valid_next:
                    nxt_form = valid_next[int(rng_coord.integers(len(valid_next)))]
                    has_fc = True
                    valid_event = True
                else:
                    do_unison = True

            if do_unison:
                kind = "unison_shift"
                nxt_form = cur_form
                if cur_xshift != 0.0:
                    # Apply the same step-cap, 8-count extension, and collision rules to return moves
                    cand_coords = formation_coords(cur_form, n_members, 0.0)
                    if _travel_ok(cur_coords, cand_coords, ev_cnt):
                        nxt_xshift = 0.0
                        valid_event = True
                    elif _can_expand_to_8(bi, hi, ci, ev_cnt) and _travel_ok(cur_coords, cand_coords, 8):
                        ev_cnt = 8
                        nxt_xshift = 0.0
                        valid_event = True
                    else:
                        # Cannot expand to 8 counts: take a valid partial return step toward center
                        max_reach = ev_cnt * TRAVEL_MAX_STEP_M
                        half_step = round(abs(cur_xshift) / 2.0, 3)
                        if TRAVEL_MIN_DIST_M <= half_step <= max_reach + 1e-9:
                            step_mag = half_step
                        else:
                            step_mag = round(min(max_reach, abs(cur_xshift)), 3)
                        cand_xshift = round(cur_xshift - float(np.sign(cur_xshift)) * step_mag, 3)
                        if abs(cand_xshift) < 1e-6:
                            cand_xshift = 0.0
                        if _travel_ok(cur_coords, formation_coords(cur_form, n_members, cand_xshift), ev_cnt):
                            nxt_xshift = cand_xshift
                            valid_event = True
                else:
                    shift_mag = 0.80 if ev_cnt == 4 else 1.25
                    cand_xshift = float(rng_coord.choice([-shift_mag, shift_mag]))
                    if _travel_ok(cur_coords, formation_coords(cur_form, n_members, cand_xshift), ev_cnt):
                        nxt_xshift = cand_xshift
                        valid_event = True

            if not valid_event:
                count_form_label[ci] = cur_form
                per_count_coords[ci + 1] = list(cur_coords)
                ci += 1
                continue

            nxt_coords = formation_coords(nxt_form, n_members, nxt_xshift)
            deltas = [
                (round(nxt_coords[m][0] - cur_coords[m][0], 3), round(nxt_coords[m][1] - cur_coords[m][1], 3))
                for m in range(n_members)
            ]
            dists = [float(np.hypot(dx, dz)) for dx, dz in deltas]
            min_pd = min_travel_pair_dist(cur_coords, nxt_coords)

            lbl = f"{cur_form} -> {nxt_form}" if kind == "formation_change" else f"{cur_form} (shift {'R' if nxt_xshift > cur_xshift else 'L'})"
            step_lbls = _travel_step_labels(kind, deltas, ev_cnt, nxt_xshift, cur_xshift)
            for j in range(ev_cnt):
                travel_counts.add(ci + j)
                count_form_label[ci + j] = lbl
                count_step_label[ci + j] = step_lbls[j]
                frac = (j + 1) / float(ev_cnt)
                per_count_coords[ci + j + 1] = [
                    (round(cur_coords[m][0] + frac * deltas[m][0], 3), round(cur_coords[m][1] + frac * deltas[m][1], 3))
                    for m in range(n_members)
                ]
            events.append({
                "bar": int(bars[bi]),
                "bar_idx": bi,
                "count_in_bar": hi * 4 + 1,
                "count_start": ci,
                "count_end": ci + ev_cnt,
                "n_counts": ev_cnt,
                "kind": kind,
                "from_formation": cur_form,
                "to_formation": nxt_form,
                "from_x_shift": round(cur_xshift, 3),
                "to_x_shift": round(nxt_xshift, 3),
                "from_coords": [list(p) for p in cur_coords],
                "to_coords": [list(p) for p in nxt_coords],
                "member_deltas": [list(d) for d in deltas],
                "med_dist_m": round(float(np.median(dists)), 3),
                "max_dist_m": round(float(np.max(dists)), 3),
                "min_pair_dist_m": round(float(min_pd), 3) if np.isfinite(min_pd) else None,
            })
            cur_form, cur_xshift, cur_coords = nxt_form, nxt_xshift, nxt_coords
            ci += ev_cnt
        else:
            count_form_label[ci] = cur_form
            per_count_coords[ci + 1] = list(cur_coords)
            ci += 1

    # Annotate every count dict in routine
    for bi, bar in enumerate(routine):
        for j, c in enumerate(bar):
            idx = bi * 8 + j
            c["travel"] = idx in travel_counts
            c["formation"] = count_form_label[idx]
            if count_step_label[idx] is not None:
                c["travel_step"] = count_step_label[idx]
            else:
                c.pop("travel_step", None)

    return {
        "n_members": n_members,
        "mirrored_pairs": [[m + 1, n_members - m] for m in range(n_members // 2)],
        "center_member": (n_members // 2 + 1) if n_members % 2 == 1 else None,
        "start_formation": start_form,
        "start_coords": [list(p) for p in start_coords],
        "events": events,
        "travel_counts": sorted(travel_counts),
        "omitted_travel_types": ["turn", "run on the toes"],
        "per_count_coords": [[list(p) for p in row] for row in per_count_coords],
    }


def check_formation(formation: dict, dur_min: float | None = None) -> dict:
    """Verify mirrored-pair symmetry and pairwise collision clearance across all formations/transitions."""
    n = int(formation["n_members"])
    events = formation.get("events", [])
    n_counts = max(len(formation.get("per_count_coords", [])) - 1, 1)
    sym_violations = 0
    collision_violations = 0

    def check_sym(coords: list[list[float]]) -> int:
        xc = float(np.mean([p[0] for p in coords]))
        bad = 0
        for m in range(n // 2):
            pL, pR = coords[m], coords[n - 1 - m]
            if abs((pL[0] - xc) + (pR[0] - xc)) > 1e-2 or abs(pL[1] - pR[1]) > 1e-2:
                bad += 1
        if n % 2 == 1 and abs(coords[n // 2][0] - xc) > 1e-2:
            bad += 1
        return bad

    sym_violations += check_sym(formation["start_coords"])
    min_pair_dist = min_travel_pair_dist(formation["start_coords"], formation["start_coords"])
    if n >= 2 and min_pair_dist < MIN_PAIR_DIST_M:
        collision_violations += 1
    max_mpc = 0.0
    step_violations = 0
    for ev in events:
        sym_violations += check_sym(ev["from_coords"])
        sym_violations += check_sym(ev["to_coords"])
        d_ev = min_travel_pair_dist(ev["from_coords"], ev["to_coords"])
        min_pair_dist = min(min_pair_dist, d_ev)
        if n >= 2 and d_ev < MIN_PAIR_DIST_M:
            collision_violations += 1
        ev_mpc = float(ev["max_dist_m"]) / max(int(ev["n_counts"]), 1)
        max_mpc = max(max_mpc, ev_mpc)
        if ev_mpc > TRAVEL_MAX_STEP_M + 1e-6:
            step_violations += 1

    travel_share = len(formation.get("travel_counts", [])) / n_counts
    n_fc = sum(ev["kind"] == "formation_change" for ev in events)
    out = {
        "events": len(events),
        "formation_changes": n_fc,
        "travel_share": round(travel_share, 3),
        "mirrored_pair_violations": sym_violations,
        "collision_violations": collision_violations,
        "step_violations": step_violations,
        "min_pair_dist_m": round(float(min_pair_dist), 3) if np.isfinite(min_pair_dist) else None,
        "max_m_per_count": round(max_mpc, 3),
    }
    if dur_min and dur_min > 0:
        out["events_per_min"] = round(len(events) / dur_min, 2)
        out["formation_changes_per_min"] = round(n_fc / dur_min, 2)
    return out


def check_legs(routine: list[list[dict]]) -> dict:
    """Verify hard leg rules and summarise leg-state shares and arm-leg co-change."""
    flat = [c for bar in routine for c in bar]
    legs = [c.get("leg", "stand") for c in flat]
    bad = 0
    for i, c in enumerate(flat):
        lg = c.get("leg", "stand")
        sd = c.get("leg_side")
        jp = bool(c.get("jump", False))
        if lg not in LEG_STATES:
            bad += 1
        if lg in SINGLE_LEG_STATES and sd not in ("L", "R"):
            bad += 1
        if i > 0:
            pl = flat[i - 1].get("leg", "stand")
            if lg not in LEG_ALLOWED.get(pl, set()):
                bad += 1
            if jp and (pl not in JUMP_ALLOWED_PREV or lg not in JUMP_ALLOWED_CUR):
                bad += 1
        elif jp and lg not in JUMP_ALLOWED_CUR:
            bad += 1
    # Check kneel run minimum and squat run maximum
    run_lg, run_n = None, 0
    for lg in legs + [None]:
        if lg == run_lg:
            run_n += 1
        else:
            if run_lg == "kneel" and run_n < MIN_KNEEL_BLOCK:
                bad += 1
            if run_lg == "squat" and run_n > MAX_SQUAT_RUN:
                bad += 1
            if run_lg == "lunge" and run_n > MAX_LUNGE_RUN:
                bad += 1
            run_lg, run_n = lg, 1
    n = max(len(flat), 1)
    ctr = Counter(legs)
    shares = {lg: round(ctr[lg] / n, 3) for lg in LEG_STATES}
    jumps = round(sum(bool(c.get("jump")) for c in flat) / n, 3)
    return {"disallowed_leg_steps": bad, "leg_shares": shares, "jump_share": jumps}


def check(model: dict, routine: list[list[dict]]) -> dict:
    """How the written counts sit in the data: steps never allowed, arm rule violations, holds, legs."""
    flat = [c["pair"] for bar in routine for c in bar]
    bad = _disallowed_count(model, flat)
    arm_viol = 0
    cur_p, run = None, 0
    for p in flat + [None]:
        if p == cur_p:
            run += 1
        else:
            if cur_p is not None:
                if run > MAX_HOLD:
                    arm_viol += 1
                if cur_p == HIP_PAIR and run > MAX_HIP_HOLD:
                    arm_viol += 1
            cur_p, run = p, 1
    for bar in routine:
        bp = [c["pair"] for c in bar]
        if len(set(bp)) < MIN_BAR_PAIRS:
            arm_viol += 1
        if sum(p == HIP_PAIR for p in bp) > MAX_BAR_HIP:
            arm_viol += 1
    out = {"counts": len(flat), "disallowed_steps": bad, "arm_rule_violations": arm_viol,
           "symmetric": round(np.mean([L == R for L, R in flat]), 2),
           "holds": round(np.mean([a == b for a, b in itertools.pairwise(flat)]), 2)}
    if any("leg" in c for bar in routine for c in bar):
        out.update(check_legs(routine))
    return out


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
