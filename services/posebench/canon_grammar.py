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
# Phrase-first arm-clearance bounds (MHR neutral T-arm wingspan ~1.70 m):
# single_line needs >= 1.80 m spacing to clear outstretched arms; when that exceeds stage width (n >= 6),
# phrase-first omits single_line in favour of staggered 2-row formations instead of widening the whole stage.
LINE_ARM_CLEAR_STEP_M = 1.80
LINE_MAX_WIDTH_M = 8.0
V_ARM_CLEAR_INNER_M = 0.90  # even-n v_shape/inv_v center pair gap = 1.80 m (vs 1.56 m < 1.70 m span)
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
    """(disallowed_steps + one_step_apart, hold_or_hip_run_over, distinct_pair_shortfall, bar_hip_over) for a candidate 8-count."""
    full = tail[-MAX_HOLD:] + bar
    bad_n = _disallowed_count(model, full) + sum(1 for L, R in bar if one_step_apart(L, R))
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


# ---------------------------------------------------------------- phrase-first routine writer (Stage 2)

_VTH_PAIRS = frozenset({
    ("low diagonal out", "low diagonal out"),
    ("high diagonal out", "high diagonal out"),
    ("T side", "T side"),
    HIP_PAIR,
})

# Hard threshold (m) for planted support-foot displacement / double-support stance-vector change across a half-bar join.
# Grounded in real squad phrases (185 base reps): p90 of 0.20 s (2*LEG_JOIN_S) planted-foot displacement = 0.155 m,
# p90 of consecutive-count double-support stance-vector change = 0.154 m and max(dL, dR) = 0.157 m (~p78 of all counts).
SUPPORT_JOIN_MAX_M = 0.15
PREP_STANCE_MAX_M = 0.45


def _boundary_feet_playback_xz(p: dict, which: str) -> tuple[np.ndarray, tuple[bool, bool]]:
    """Playback-frame (window-front) pelvis-relative ankle XZ `shape (2, 2)` for [L, R] and ground contact `(gL, gR)`."""
    bp = p.get(f"{which}_pose", {})
    feat = np.asarray(bp.get("lower_feat", np.zeros(18)), dtype=float).reshape(6, 3)
    ank_loc = feat[4:6, [0, 2]]  # (2, 2): [L_ANK, R_ANK] in count-local front-facing (x, z)
    pt = float(bp.get("pelvis_turn_deg", 0.0))
    pts_c = [float(c.get("pelvis_turn_deg", 0.0)) for c in p.get("counts", [])]
    pt_med = float(np.median(pts_c)) if pts_c else pt
    off_deg = (pt_med - float(np.sign(pt_med)) * 35.0) if abs(pt_med) > 35.0 else 0.0
    th = float(np.radians(pt - off_deg))
    c0, s0 = float(np.cos(th)), float(np.sin(th))
    rot_m = np.array([[c0, s0], [-s0, c0]], dtype=float)
    ank_pb = (ank_loc @ rot_m).astype(np.float32)
    fc = bp.get("fc")
    if isinstance(fc, (list, tuple)) and len(fc) == 2:
        gL, gR = bool(fc[0]), bool(fc[1])
    else:
        sup = bp.get("sup", "both")
        gL, gR = (sup in ("L", "both")), (sup in ("R", "both"))
    return ank_pb, (gL, gR)


def _edge_runs(seq: list) -> tuple[int, int]:
    """(leading run length, trailing run length) of identical items in a non-empty sequence."""
    lead = 1
    while lead < len(seq) and seq[lead] == seq[0]:
        lead += 1
    trail = 1
    while trail < len(seq) and seq[-1 - trail] == seq[-1]:
        trail += 1
    return lead, trail


def _phrase_candidate_ok(p: dict, model: dict, valid_shapes: set[str]) -> bool:
    """Hard filter verifying an oriented 4-count phrase obeys arm, leg, jump, in-place, and shape_table rules."""
    if p.get("is_travel_like", False):
        return False
    cts = p.get("counts", [])
    if len(cts) != 4:
        return False
    arms = [tuple(c["arm_pair"]) for c in cts]
    if any(a not in valid_shapes for pair in arms for a in pair):
        return False
    if any(one_step_apart(pair[0], pair[1]) for pair in arms):
        return False
    if _disallowed_count(model, arms) > 0:
        return False
    r_any, r_hip = _max_runs(arms)
    if r_any > MAX_HOLD or r_hip > MAX_HIP_HOLD:
        return False

    legs = [c.get("leg", "stand") for c in cts]
    sides = [c.get("leg_side") for c in cts]
    jumps = [bool(c.get("is_jump", False)) for c in cts]
    if any(lg not in LEG_STATES for lg in legs):
        return False
    if any(legs[i] in SINGLE_LEG_STATES and sides[i] not in ("L", "R") for i in range(4)):
        return False
    if any(lg == "kneel" for lg in legs):
        if not all(lg == "kneel" for lg in legs):
            return False
        if any(a in KNEEL_BAD_ARMS for pair in arms for a in pair):
            return False
        if all(pair == HIP_PAIR for pair in arms):
            return False
    else:
        if not _leg_seq_valid(legs, "stand", 0):
            return False
    for i in range(4):
        if jumps[i]:
            if legs[i] not in JUMP_ALLOWED_CUR:
                return False
            if i > 0 and legs[i - 1] not in JUMP_ALLOWED_PREV:
                return False
    return True


def _build_travel_phrase_cands(model: dict, valid_shapes: set[str]) -> list[dict]:
    """Generate legal 4-count simple-arm upright-stand candidates for travel half-bars."""
    simple = [p for p in TRAVEL_SIMPLE_PAIRS if p in model["pairs"] and p[0] in valid_shapes and p[1] in valid_shapes and not one_step_apart(*p)]
    if len(simple) < 2:
        simple = [p for p, _ in model["pairs"].most_common(6) if p[0] in valid_shapes and p[1] in valid_shapes and not one_step_apart(*p)]

    seqs: set[tuple[tuple[str, str], ...]] = set()
    for a in simple:
        for b in simple:
            if a == b:
                continue
            seqs.add((a, a, b, b))
            seqs.add((a, b, b, a))
            seqs.add((a, b, a, b))
            if a != HIP_PAIR:
                seqs.add((a, a, a, b))
            if b != HIP_PAIR:
                seqs.add((a, b, b, b))
            for c in simple:
                if c != a and c != b:
                    seqs.add((a, a, b, c))
                    seqs.add((a, b, b, c))
                    seqs.add((a, b, c, c))

    # Also allow 1-count entry/exit bridges from common shapes into simple travel holds
    common_end = [p for p, _ in model["pairs"].most_common(12) if p[0] in valid_shapes and p[1] in valid_shapes and not one_step_apart(*p)]
    for a in simple:
        for b in simple:
            if a == b:
                continue
            for x in common_end:
                if x != a and x != b:
                    seqs.add((x, a, a, b))
                    seqs.add((a, b, b, x))

    z_feat = np.zeros(18, dtype=np.float32)
    cands: list[dict] = []
    for idx, sq in enumerate(sorted(seqs)):
        arms = list(sq)
        if _disallowed_count(model, arms) > 0:
            continue
        r_any, r_hip = _max_runs(arms)
        if r_any > MAX_HOLD or r_hip > MAX_HIP_HOLD:
            continue
        lead_a, trail_a = _edge_runs(arms)
        simple_share = sum(p in TRAVEL_SIMPLE_PAIRS for p in arms) / 4.0
        cands.append({
            "cid": -1 - idx,
            "id": f"TR{idx:03d}",
            "group_id": f"TR{idx:03d}",
            "core_id": None,
            "is_travel": True,
            "is_squad": True,
            "raw": None,
            "arms": arms,
            "legs": ["stand", "stand", "stand", "stand"],
            "sides": [None, None, None, None],
            "jumps": [False, False, False, False],
            "lead_arm_run": lead_a,
            "trail_arm_run": trail_a,
            "lead_leg_run": 4,
            "trail_leg_run": 4,
            "start_feat": z_feat,
            "end_feat": z_feat,
            "start_sup": "both",
            "end_sup": "both",
            "start_fc": (True, True),
            "end_fc": (True, True),
            "start_ank_xz": np.zeros((2, 2), dtype=np.float32),
            "end_ank_xz": np.zeros((2, 2), dtype=np.float32),
            "is_prep_start": True,
            "start_h": 0.85,
            "end_h": 0.85,
            "start_pt": 0.0,
            "end_pt": 0.0,
            "start_lean": 0.0,
            "end_lean": 0.0,
            "mirror_idx": -1,
            "n_jumps": 0,
            "is_kneel": False,
            "has_step": False,
            "has_non_stand": False,
            "mean_lean": 0.0,
            "mean_twist": 0.0,
            "pelvis_range4": 0.0,
            "knee20_share": 0.0,
            "arm_leg_aligned": False,
            "vth_share": 1.0,
            "simple_share": simple_share,
            "count_squad": 0,
            "count_total": 0,
            "n_filled": 0,
        })
    return cands


def _build_phrase_cands(phrase_catalog: dict | list[dict], model: dict, valid_shapes: set[str]) -> list[dict]:
    """Filter oriented whole-body 4-count phrases from `phrases.json` and link mirror twins."""
    if isinstance(phrase_catalog, dict):
        entries = list(phrase_catalog.get("catalogue", []))
        core_map = {c["id"]: c.get("core_id") for c in phrase_catalog.get("core", []) if "id" in c}
    else:
        entries = list(phrase_catalog)
        core_map = {}

    cands: list[dict] = []
    # Keep track of (entry_id, mirrored_bool) -> candidate index for exact mirror lookup
    id_mir_to_idx: dict[tuple[str, bool], int] = {}

    for g in entries:
        gid = g.get("id", f"P{len(cands):03d}")
        core_id = g.get("core_id") or core_map.get(gid)
        variants = []
        if "representative" in g:
            variants.append((g["representative"], False))
            if "mirror" in g:
                variants.append((g["mirror"], True))
        else:
            variants.append((g, bool(g.get("mirrored", False))))

        for p, is_mir in variants:
            if not _phrase_candidate_ok(p, model, valid_shapes):
                continue
            cts = p["counts"]
            arms = [tuple(c["arm_pair"]) for c in cts]
            legs = [c.get("leg", "stand") for c in cts]
            sides = [c.get("leg_side") for c in cts]
            jumps = [bool(c.get("is_jump", False)) for c in cts]
            lead_a, trail_a = _edge_runs(arms)
            lead_l, trail_l = _edge_runs(legs)
            sp = p["start_pose"]
            ep = p["end_pose"]
            pts = [float(c.get("pelvis_turn_deg", 0.0)) for c in cts]
            leans = [float(c.get("torso_lean_deg", 0.0)) for c in cts]
            twists = [abs(float(c.get("torso_twist_deg", 0.0))) for c in cts]
            k20 = [float(c.get("knee_max_deg", 0.0)) > 20.0 for c in cts]
            land_cts = [c for c in cts if c.get("is_landing", False)] or cts
            land_stances = [float(c["foot_spacing_m"]) for c in land_cts if "foot_spacing_m" in c]
            if not land_stances:
                ep_f = np.asarray(ep.get("lower_feat", np.zeros(18)), dtype=float).reshape(6, 3)
                land_stances = [float(np.hypot(ep_f[4, 0] - ep_f[5, 0], ep_f[4, 2] - ep_f[5, 2]))]
            land_knees = [float(c.get("knee_max_deg", 0.0)) for c in land_cts]
            a_acc = p.get("arm_accent_count")
            l_acc = p.get("leg_accent_count")
            am_arr = np.array([float(c.get("arm_mag_deg", 0.0)) for c in cts], dtype=float)
            lm_arr = np.array([float(c.get("leg_mag", 0.0)) for c in cts], dtype=float)
            # True playback arm-leg coupling: canonical arm change (0 on holds, real snap mag on changes) vs leg_mag
            sp_arm = tuple(sp.get("arm_pair", [None, None]))
            canon_chg = np.array(
                [
                    0.0 if (arms[k] == (sp_arm if k == 0 else arms[k - 1]))
                    else max(am_arr[k], 45.0 if (arms[k][0] != (sp_arm[0] if k == 0 else arms[k - 1][0]) and arms[k][1] != (sp_arm[1] if k == 0 else arms[k - 1][1])) else 30.0)
                    for k in range(4)
                ],
                dtype=float,
            )
            if float(np.std(am_arr)) > 1e-3 and float(np.std(lm_arr)) > 1e-3:
                raw_r = float(np.corrcoef(am_arr, lm_arr)[0, 1])
            else:
                raw_r = 0.0
            if float(np.std(canon_chg)) > 1e-3 and float(np.std(lm_arr)) > 1e-3:
                can_r = float(np.corrcoef(canon_chg, lm_arr)[0, 1])
            else:
                can_r = raw_r
            arm_leg_r = 0.35 * raw_r + 0.65 * can_r
            # Penalise canonical arm holds during active kicks/jumps/lunges (arm=0 while leg spikes)
            hold_active_mismatch = sum(
                1 for k in range(1, 4)
                if arms[k] == arms[k - 1] and (jumps[k] or legs[k] in ("heel kick", "lunge", "squat"))
            )
            # Also check global scale harmony (avoid extreme arm-only or leg-only imbalance)
            scale_gap = abs(float(np.mean(canon_chg)) / 70.0 - float(np.mean(lm_arr)) / 120.0)
            idx = len(cands)
            st_ank, st_fc = _boundary_feet_playback_xz(p, "start")
            en_ank, en_fc = _boundary_feet_playback_xz(p, "end")
            st_stance_m = float(np.linalg.norm(st_ank[1] - st_ank[0]))
            is_kn = all(lg == "kneel" for lg in legs)
            is_prep = bool(
                st_fc[0]
                and st_fc[1]
                and legs[0] == "stand"
                and (not jumps[0])
                and (not is_kn)
                and st_stance_m <= PREP_STANCE_MAX_M
            )
            cands.append({
                "cid": idx,
                "id": f"{gid}{'_M' if is_mir else ''}",
                "group_id": gid,
                "core_id": core_id,
                "is_travel": False,
                "is_squad": p.get("source") == "base",
                "raw": p,
                "arms": arms,
                "legs": legs,
                "sides": sides,
                "jumps": jumps,
                "lead_arm_run": lead_a,
                "trail_arm_run": trail_a,
                "lead_leg_run": lead_l,
                "trail_leg_run": trail_l,
                "start_feat": np.asarray(sp.get("lower_feat", np.zeros(18)), dtype=np.float32),
                "end_feat": np.asarray(ep.get("lower_feat", np.zeros(18)), dtype=np.float32),
                "start_arm_prev": sp_arm,
                "first_leg_mag": float(lm_arr[0]),
                "start_sup": sp.get("sup", "both"),
                "end_sup": ep.get("sup", "both"),
                "start_fc": st_fc,
                "end_fc": en_fc,
                "start_ank_xz": st_ank,
                "end_ank_xz": en_ank,
                "is_prep_start": is_prep,
                "start_h": float(sp.get("pelvis_height_m", 0.85)),
                "end_h": float(ep.get("pelvis_height_m", 0.85)),
                "start_pt": float(sp.get("pelvis_turn_deg", 0.0)),
                "end_pt": float(ep.get("pelvis_turn_deg", 0.0)),
                "start_lean": float(sp.get("torso_lean_deg", 0.0)),
                "end_lean": float(ep.get("torso_lean_deg", 0.0)),
                "mirror_idx": -1,
                "n_jumps": sum(jumps),
                "is_kneel": is_kn,
                "has_step": bool(p.get("has_step", False)),
                "has_non_stand": bool(p.get("has_non_stand", False)),
                "mean_lean": float(np.mean(leans)),
                "mean_twist": float(np.mean(twists)),
                "pelvis_range4": float(max(pts) - min(pts)),
                "knee20_share": float(np.mean(k20)),
                "land_stance_m": float(np.median(land_stances)),
                "land_knee_deg": float(np.median(land_knees)),
                "arm_leg_aligned": (a_acc is not None and l_acc is not None and a_acc == l_acc),
                "arm_leg_r": arm_leg_r,
                "hold_active_mismatch": hold_active_mismatch,
                "scale_gap": scale_gap,
                "vth_share": sum(pair in _VTH_PAIRS for pair in arms) / 4.0,
                "simple_share": 0.0,
                "count_squad": int(g.get("count_squad", 1 if p.get("source") == "base" else 0)),
                "count_total": int(g.get("count_total", 1)),
                "n_filled": int(p.get("n_filled_frames", 0)),
            })
            id_mir_to_idx[(gid, is_mir)] = idx

    for (gid, is_mir), idx in id_mir_to_idx.items():
        twin = id_mir_to_idx.get((gid, not is_mir))
        if twin is not None:
            cands[idx]["mirror_idx"] = twin
    return cands


def _is_contiguous_phrase_pair(u: dict, v: dict) -> bool:
    """True when `v` is the exact same-dancer contiguous 4-count continuation of `u`."""
    ru, rv = u.get("raw"), v.get("raw")
    return bool(
        ru is not None
        and rv is not None
        and ru["wid"] == rv["wid"]
        and ru["member"] == rv["member"]
        and bool(ru.get("mirrored", False)) == bool(rv.get("mirrored", False))
        and ru["frames"][-1] == rv["frames"][0]
    )


def _phrase_support_join_metrics(u: dict, v: dict) -> tuple[float, float, str]:
    """Measure planted support-foot displacement and required root shift across join `u.end -> v.start`.

    Returns `(foot_disp_m, root_shift_m, kind)`:
      - `both`: both feet planted on both sides -> `(stance_vector_change_m, midpoint_shift_m, "both")`
      - `L` / `R`: single shared planted foot -> `(shared_foot_disp_m, shared_foot_disp_m, "L"|"R")`
      - `swap`: opposite single-foot swap (L->R or R->L, no air) -> `(max(dL, dR), midpoint_shift_m, "swap")`
      - `air` / `travel` / `contiguous`: no shared planted-foot teleport constraint -> `(0.0, 0.0, kind)`
    """
    if u.get("is_travel") or v.get("is_travel"):
        return 0.0, 0.0, "travel"
    if _is_contiguous_phrase_pair(u, v):
        return 0.0, 0.0, "contiguous"
    gLu, gRu = u.get("end_fc", (u.get("end_sup", "both") in ("L", "both"), u.get("end_sup", "both") in ("R", "both")))
    gLv, gRv = v.get("start_fc", (v.get("start_sup", "both") in ("L", "both"), v.get("start_sup", "both") in ("R", "both")))
    has_u = bool(gLu or gRu)
    has_v = bool(gLv or gRv)
    if not has_u and not has_v:
        return 0.0, 0.0, "air"

    au = u.get("end_ank_xz")
    av = v.get("start_ank_xz")
    if au is None or av is None:
        return 0.0, 0.0, "air"
    Lu, Ru = au[0], au[1]
    Lv, Rv = av[0], av[1]
    dL = float(np.linalg.norm(Lv - Lu))
    dR = float(np.linalg.norm(Rv - Ru))
    if not has_u or not has_v:
        # One side is airborne and the other is grounded: during the grounded half of the crossfade,
        # the grounded foot(s) still blend against the airborne side's boundary pose.
        gL_g = bool(gLu or gLv)
        gR_g = bool(gRu or gRv)
        if gL_g and gR_g:
            d_stance = float(np.linalg.norm((Rv - Lv) - (Ru - Lu)))
            d_mid = float(np.linalg.norm(0.5 * ((Lu - Lv) + (Ru - Rv))))
            return d_stance, d_mid, "both"
        if gL_g:
            return dL, dL, "L"
        return dR, dR, "R"
    sL = bool(gLu and gLv)
    sR = bool(gRu and gRv)
    if sL and sR:
        d_stance = float(np.linalg.norm((Rv - Lv) - (Ru - Lu)))
        d_mid = float(np.linalg.norm(0.5 * ((Lu - Lv) + (Ru - Rv))))
        return d_stance, d_mid, "both"
    if sL:
        return dL, dL, "L"
    if sR:
        return dR, dR, "R"
    # Opposite single-foot swap (L -> R or R -> L) without flight
    d_mid = float(np.linalg.norm(0.5 * ((Lu - Lv) + (Ru - Rv))))
    return max(dL, dR), d_mid, "swap"


def _phrase_support_join_ok(u: dict, v: dict, max_disp: float = SUPPORT_JOIN_MAX_M) -> bool:
    """Hard filter rejecting half-bar joins that would teleport a planted support foot (or both planted feet)."""
    disp, pshift, kind = _phrase_support_join_metrics(u, v)
    if kind in ("travel", "contiguous", "air"):
        return True
    if kind == "both":
        return (disp <= max_disp) and (pshift <= max_disp)
    return disp <= max_disp


def _phrase_join_ok(
    u: dict,
    v: dict,
    model: dict,
    same_bar: bool,
    check_support: bool = True,
    max_support_disp: float = SUPPORT_JOIN_MAX_M,
) -> bool:
    """Hard rule check for placing 4-count candidate `v` directly after `u`."""
    allowed = model["allowed"]
    ua, va = u["arms"][-1], v["arms"][0]
    if va[0] not in allowed.get(ua[0], ()) or va[1] not in allowed.get(ua[1], ()):
        return False
    if ua == va:
        run_a = u["trail_arm_run"] + v["lead_arm_run"]
        if run_a > MAX_HOLD:
            return False
        if ua == HIP_PAIR and run_a > MAX_HIP_HOLD:
            return False
    if same_bar:
        bar_arms = u["arms"] + v["arms"]
        if len(set(bar_arms)) < MIN_BAR_PAIRS:
            return False
        if sum(p == HIP_PAIR for p in bar_arms) > MAX_BAR_HIP:
            return False
    ul, vl = u["legs"][-1], v["legs"][0]
    if vl not in LEG_ALLOWED.get(ul, set()):
        return False
    if ul == vl == "squat" and (u["trail_leg_run"] + v["lead_leg_run"]) > MAX_SQUAT_RUN:
        return False
    if ul == vl == "lunge" and (u["trail_leg_run"] + v["lead_leg_run"]) > MAX_LUNGE_RUN:
        return False
    if v["jumps"][0] and ul not in JUMP_ALLOWED_PREV:
        return False
    return (not check_support) or _phrase_support_join_ok(u, v, max_disp=max_support_disp)


def _phrase_join_cost(u: dict, v: dict, model: dict) -> float:
    """Smooth boundary join cost from `u.end_pose` to `v.start_pose` (lower is better)."""
    ua, va = u["arms"][-1], v["arms"][0]
    pL = max(float(model["step"].get(ua[0], {}).get(va[0], 1e-4)), 1e-4)
    pR = max(float(model["step"].get(ua[1], {}).get(va[1], 1e-4)), 1e-4)
    arm_c = -0.12 * (float(np.log(pL)) + float(np.log(pR)))
    if u["is_travel"] or v["is_travel"]:
        lean_c = 0.02 * (u["end_lean"] + v["start_lean"])
        return arm_c + lean_c

    # Reward exact same-dancer contiguous 4-count -> 4-count continuation
    if _is_contiguous_phrase_pair(u, v):
        return arm_c - 1.50

    d_feat = float(np.linalg.norm(v["start_feat"] - u["end_feat"]))
    d_foot, d_pshift, _ = _phrase_support_join_metrics(u, v)
    su, sv = u["end_sup"], v["start_sup"]
    d_sup = 0.0 if su == sv else (0.25 if "both" in (su, sv) else 0.55)
    d_h = 2.0 * abs(v["start_h"] - u["end_h"])
    d_ang = 0.015 * abs(v["start_pt"] - u["end_pt"]) + 0.020 * abs(v["start_lean"] - u["end_lean"])
    # Preserve original arm-leg accent relation across the join: reward matching v's original incoming arm
    # and penalise injecting a big arm snap onto a quiet count-1 leg (or an arm hold onto a count-1 jump).
    ctx_c = 0.0
    if ua == v.get("start_arm_prev"):
        ctx_c -= 0.40
    if ua != va and v.get("start_arm_prev") == va and v.get("first_leg_mag", 50.0) < 35.0:
        ctx_c += 0.45
    if ua == va and v["jumps"][0]:
        ctx_c += 0.60
    return d_feat + 1.5 * d_foot + 0.5 * d_pshift + d_sup + d_h + d_ang + arm_c + ctx_c


def _can_join_from_recs(prev_recs: list[dict], v: dict, model: dict) -> bool:
    """Hard rule check for placing 4-count candidate `v` directly after a materialized bar `prev_recs`."""
    if not prev_recs:
        return True
    allowed = model["allowed"]
    ua = tuple(prev_recs[-1]["pair"])
    va = v["arms"][0]
    if va[0] not in allowed.get(ua[0], ()) or va[1] not in allowed.get(ua[1], ()):
        return False
    if ua == va:
        trail_a = _trailing_run([tuple(c["pair"]) for c in prev_recs])
        run_a = trail_a + v["lead_arm_run"]
        if run_a > MAX_HOLD:
            return False
        if ua == HIP_PAIR and run_a > MAX_HIP_HOLD:
            return False
    ul = prev_recs[-1].get("leg", "stand")
    vl = v["legs"][0]
    if vl not in LEG_ALLOWED.get(ul, set()):
        return False
    trail_l = 1
    while trail_l < len(prev_recs) and prev_recs[-1 - trail_l].get("leg", "stand") == ul:
        trail_l += 1
    if ul == vl == "squat" and (trail_l + v["lead_leg_run"]) > MAX_SQUAT_RUN:
        return False
    if ul == vl == "lunge" and (trail_l + v["lead_leg_run"]) > MAX_LUNGE_RUN:
        return False
    return not (v["jumps"][0] and ul not in JUMP_ALLOWED_PREV)


def _fallback_phrase_bar(
    rng,
    model: dict,
    routine_so_far: list[list[dict]],
    tr0: bool,
    tr1: bool,
    valid_shapes: set[str],
    next_cands: list[dict] | None = None,
    beam_width: int = 64,
) -> list[dict]:
    """Build a legal 8-count fallback bar (phrase_ref=None) when no whole-body phrase fits a bar."""
    prev_tail = [tuple(c["pair"]) for bar in routine_so_far for c in bar]
    cur = prev_tail[-1] if prev_tail else None
    hist_prefix = prev_tail[-MAX_HOLD:]
    allowed = model["allowed"]

    pairs_sorted = [
        p for p, _ in model["pairs"].most_common()
        if p[0] in valid_shapes and p[1] in valid_shapes and not one_step_apart(p[0], p[1])
    ]
    if not pairs_sorted:
        pairs_sorted = [(s, s) for s in sorted(valid_shapes) if s in allowed]

    # Target arm pairs that can transition into at least one candidate of the next bar
    next_arm_starts = {c["arms"][0] for c in (next_cands or [])}

    beam: list[list[tuple[str, str]]] = [[]]
    for step_i in range(8):
        is_tr = tr0 if step_i < 4 else tr1
        nxt_beam: list[tuple[tuple[int, int, int, int, int], list[tuple[str, str]]]] = []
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
                can_exit = 0
                if step_i == 7 and next_arm_starts:
                    ok_ex = any(
                        na[0] in allowed.get(p[0], ()) and na[1] in allowed.get(p[1], ())
                        for na in next_arm_starts
                    )
                    can_exit = 0 if ok_ex else 1
                elif step_i == 7:
                    # Prefer ending on a non-sink pair that can reach >= 2 pairs on the next bar
                    out_deg = sum(
                        1 for q in pairs_sorted
                        if q[0] in allowed.get(p[0], ()) and q[1] in allowed.get(p[1], ())
                    )
                    can_exit = 0 if out_deg >= 2 else 1
                tr_pref = 0 if (not is_tr or p in TRAVEL_SIMPLE_PAIRS) else 1
                prio = (can_exit, -min(len(set(cand)), MIN_BAR_PAIRS), tr_pref, sum(x == HIP_PAIR for x in cand), rank)
                nxt_beam.append((prio, cand))
        if not nxt_beam:
            break
        nxt_beam.sort(key=lambda x: x[0])
        beam = [cand for _, cand in nxt_beam[:beam_width]]

    bar_arms: list[tuple[str, str]] | None = None
    for cand in beam:
        if len(cand) == 8 and _arm_bar_score(model, cand, prev_tail) == (0, 0, 0, 0):
            bar_arms = cand
            break
    if bar_arms is None:
        # Last-resort fallback via _fallback_arm_bar on filtered model
        fb_m = dict(model, pairs=Counter({p: model["pairs"].get(p, 1) for p in pairs_sorted}))
        bar_arms = _fallback_arm_bar(fb_m, cur, prev_tail)
    if bar_arms is None:
        # Degenerate graph: hold current or first valid pair (only reachable on broken toy models)
        p0 = cur if cur is not None else pairs_sorted[0]
        bar_arms = [p0] * 8

    # Legs: plain standing on every count (see below)

    bar_out: list[dict] = []
    prev_p = cur
    for k, pair in enumerate(bar_arms):
        is_tr = tr0 if k < 4 else tr1
        move = "hold" if pair == prev_p else "snap"
        # Fallback bars have no real phrase behind them; the lower body comes from a static filler clip,
        # so only plain standing is written (a kick/lunge/jump here could not be realised faithfully).
        rec: dict = {
            "pair": pair,
            "move": move,
            "template": "travel" if is_tr else "fallback",
            "leg": "stand",
            "leg_side": None,
            "jump": False,
            "phrase_ref": None,
        }
        if k >= 4:
            rec["second_half"] = "travel" if tr1 else "fallback"
        bar_out.append(rec)
        prev_p = pair
    return bar_out


def write_phrase_routine(
    rng,
    phrase_catalog: dict | list[dict],
    model: dict,
    bars: list[int],
    section_of: dict,
    travel_slots: list[tuple[int, int, int]] | None = None,
    valid_shapes: set[str] | None = None,
) -> list[list[dict]]:
    """Write an 8-count routine phrase-first from real whole-body 4-count phrases.

    - In-place half-bars are chosen as contiguous real 4-count phrases (arms + legs + torso + timing).
    - Travel half-bars (from `travel_slots`) keep simple upright travel holds so the existing travel
      path (`plan_formation` + `plan_travel_clips` + `_solve_travel_legs`) stays intact.
    - Uses full backward reachability + discounted Viterbi lookahead over all half-bars so a greedy
      bar choice never dead-ends when a legal full-routine phrase path exists; if no phrase fits a
      bar at all, falls back cleanly to a rule-checked generated bar (`phrase_ref=None`) instead of crashing.
    """
    v_shapes = set(valid_shapes) if valid_shapes is not None else set(model["allowed"].keys())
    phrase_cands = _build_phrase_cands(phrase_catalog, model, v_shapes)
    travel_cands = _build_travel_phrase_cands(model, v_shapes)

    all_cands = phrase_cands + travel_cands
    n_ph = len(phrase_cands)
    n_all = len(all_cands)
    ph_ids = list(range(n_ph))
    tr_ids = list(range(n_ph, n_all))

    # Build half-bar travel mask from pre-scheduled travel_slots [(bar_idx, half_idx, n_counts)]
    n_bars = len(bars)
    n_halves = 2 * n_bars
    travel_halves: set[tuple[int, int]] = set()
    for bi, hi, n_cnt in (travel_slots or []):
        for h_off in range(max(1, int(n_cnt) // 4)):
            hh = hi + h_off
            travel_halves.add((bi + hh // 2, hh % 2))

    # Precompute hard-filter adjacency lists (strict = arm/leg + no support-foot teleport;
    # relaxed = arm/leg rules only, consulted solely for preparation/recovery if strict pool is empty).
    adj_bar: list[list[int]] = [[] for _ in range(n_all)]
    adj_cross: list[list[int]] = [[] for _ in range(n_all)]
    adj_bar_rel: list[list[int]] = [[] for _ in range(n_all)]
    adj_cross_rel: list[list[int]] = [[] for _ in range(n_all)]
    join_cache: dict[tuple[int, int], float] = {}
    for i in range(n_all):
        ci = all_cands[i]
        for j in range(n_all):
            cj = all_cands[j]
            if _phrase_join_ok(ci, cj, model, same_bar=False, check_support=False):
                adj_cross_rel[i].append(j)
                same_rel = _phrase_join_ok(ci, cj, model, same_bar=True, check_support=False)
                if same_rel:
                    adj_bar_rel[i].append(j)
                join_cache[(i, j)] = _phrase_join_cost(ci, cj, model)
                if _phrase_support_join_ok(ci, cj):
                    adj_cross[i].append(j)
                    if same_rel:
                        adj_bar[i].append(j)

    adj_cross_set = [set(x) for x in adj_cross]
    adj_cross_rel_set = [set(x) for x in adj_cross_rel]
    adj_bar_set = [set(x) for x in adj_bar]

    # Full backward reachability + discounted Viterbi future join cost across all half-bars (0 .. 2*n_bars-1)
    half_pools: list[list[int]] = [
        tr_ids if (h // 2, h % 2) in travel_halves else ph_ids
        for h in range(n_halves)
    ]
    reach_ok: list[set[int]] = [set() for _ in range(n_halves)]
    bwd_cost: list[dict[int, float]] = [{} for _ in range(n_halves)]
    if n_halves > 0:
        reach_ok[n_halves - 1] = set(half_pools[n_halves - 1])
        bwd_cost[n_halves - 1] = {u: 0.0 for u in reach_ok[n_halves - 1]}
        for h in range(n_halves - 2, -1, -1):
            edges = adj_bar if (h % 2 == 0) else adj_cross
            nxt_ok = reach_ok[h + 1]
            nxt_c = bwd_cost[h + 1]
            for u in half_pools[h]:
                best_vc = float("inf")
                for v in edges[u]:
                    if v in nxt_ok:
                        best_vc = min(best_vc, join_cache[(u, v)] + 0.25 * nxt_c[v])
                if np.isfinite(best_vc):
                    reach_ok[h].add(u)
                    bwd_cost[h][u] = best_vc

    # Pre-sample per-bar arrangement modes for in-place bars (target ~25-50% repeat+mirror, like real 30.1%)
    bar_modes: list[str] = ["new"] * n_bars
    in_place_bars = [
        bi for bi in range(n_bars)
        if (bi, 0) not in travel_halves and (bi, 1) not in travel_halves
    ]
    for bi in in_place_bars:
        r_u = float(rng.random())
        if r_u < 0.16:
            bar_modes[bi] = "repeat"
        elif r_u < 0.36:
            bar_modes[bi] = "mirror"
        else:
            bar_modes[bi] = "new"
    # Keep repeat/mirror count within realistic squad bounds (25%..50% of bars) when >= 4 in-place bars exist
    if len(in_place_bars) >= 4:
        lo_rm = max(1, int(np.ceil(0.25 * n_bars)))
        hi_rm = max(lo_rm, int(np.floor(0.50 * n_bars)))
        cur_rm = [bi for bi in in_place_bars if bar_modes[bi] != "new"]
        if len(cur_rm) < lo_rm:
            avail = [bi for bi in in_place_bars if bar_modes[bi] == "new"]
            rng.shuffle(avail)
            for bi in avail[: lo_rm - len(cur_rm)]:
                bar_modes[bi] = "mirror" if float(rng.random()) < 0.55 else "repeat"
        elif len(cur_rm) > hi_rm:
            rng.shuffle(cur_rm)
            for bi in cur_rm[hi_rm:]:
                bar_modes[bi] = "new"

    used_group: Counter = Counter()
    used_cand: Counter = Counter()
    written_sec: dict[object, tuple[int, int, tuple[bool, bool], str]] = {}
    routine: list[list[dict]] = []
    prev_id: int | None = None
    prev_pair: tuple[str, str] | None = None
    jumps_so_far = 0
    kneel_halves_used = 0

    def _emit_cost(cid: int, bars_done: int, half_in_bar: int, jit_val: float) -> float:
        c = all_cands[cid]
        if c["is_travel"]:
            return -1.4 * c["simple_share"] + 0.15 * used_cand[cid] + jit_val
        cost = 0.0
        # Lead Decision #2: prefer real squad footage over tutorials (no tutorial bonus; real squad wins ties)
        if c["is_squad"]:
            cost -= 1.15
        # Whole-body dynamism grounded in real squad kinematics (torso lean/twist, pelvis turn, knee bend, accent)
        if not c["is_kneel"]:
            cost -= 0.032 * min(c["mean_lean"], 20.0)
            cost -= 0.040 * min(c["mean_twist"], 18.0)
            cost -= 0.016 * min(c["pelvis_range4"], 55.0)
            if c["is_squad"]:
                # Small selection bonus for real squad phrases with wider stance & deeper knee on landings (no pose scaling)
                cost -= 0.65 * min(max(c.get("land_stance_m", 0.0) - 0.35, 0.0), 0.35)
                cost -= 0.012 * min(max(c.get("land_knee_deg", 0.0) - 25.0, 0.0), 40.0)
        cost -= 0.30 * c["knee20_share"]
        if c["arm_leg_aligned"]:
            cost -= 0.45
        cost -= 1.25 * c.get("arm_leg_r", 0.0)
        cost += 0.65 * c.get("hold_active_mismatch", 0)
        cost += 0.35 * c.get("scale_gap", 0.0)
        if c["has_step"] or c["has_non_stand"]:
            cost -= 0.25
        cost += 0.25 * c["vth_share"]
        cost += 0.05 * c["n_filled"]
        # Jump rate calibration (~0.9..1.6 jumps per 8-count, matching real 1.17/8-count)
        target_jumps = 1.25 * (bars_done + 0.5 * (half_in_bar + 1))
        if c["n_jumps"] > 0:
            if jumps_so_far < target_jumps:
                cost -= 1.05 * min(c["n_jumps"], 2)
            elif jumps_so_far > target_jumps + 1.0:
                cost += 0.90 * c["n_jumps"]
        # Keep kneeling as an occasional accent (<= 2 halves per 8-bar routine)
        if c["is_kneel"]:
            cost += 1.25 if kneel_halves_used < 2 else 3.50
        # Freshness across bars
        cost += 1.60 * used_group[c["group_id"]] + 0.55 * used_cand[cid]
        return cost + jit_val

    def _materialize_pair(u_idx: int, v_idx: int, rel: str, p_prev: tuple[str, str] | None) -> tuple[list[dict], tuple[str, str]]:
        bar_out: list[dict] = []
        cur_p = p_prev
        for half_i, cid in enumerate((u_idx, v_idx)):
            c_obj = all_cands[cid]
            raw = c_obj["raw"]
            for k in range(4):
                pair = c_obj["arms"][k]
                rec: dict = {
                    "pair": pair,
                    "move": "hold" if pair == cur_p else "snap",
                    "template": "travel" if c_obj["is_travel"] else "phrase",
                    "leg": c_obj["legs"][k],
                    "leg_side": c_obj["sides"][k],
                    "jump": bool(c_obj["jumps"][k]),
                    "phrase_ref": None,
                }
                if half_i == 1:
                    rec["second_half"] = rel
                if not c_obj["is_travel"] and raw is not None:
                    rc = raw["counts"][k]
                    rec["phrase_ref"] = {
                        "id": c_obj["id"],
                        "group_id": c_obj["group_id"],
                        "core_id": c_obj["core_id"],
                        "wid": raw["wid"],
                        "alias": raw.get("alias"),
                        "source": raw["source"],
                        "member": int(raw["member"]),
                        "frames": [int(f) for f in raw["frames"]],
                        "mirrored": bool(raw.get("mirrored", False)),
                        "count_in_phrase": k + 1,
                        "accent_count": int(raw.get("accent_count", 1)),
                        "n_filled_frames": int(raw.get("n_filled_frames", 0)),
                        "max_gap": int(raw.get("max_gap", 1)),
                    }
                    if "snap_hold_frac" in rc:
                        rec["snap_hold_frac"] = float(rc["snap_hold_frac"])
                bar_out.append(rec)
                cur_p = pair
        return bar_out, cur_p if cur_p is not None else bar_out[-1]["pair"]

    def _solve_pair(
        bi_cur: int,
        h1_cur: int,
        mode_cur: str,
        prev_cur: int | None,
        nxt_reach_cur: set[int],
        jit1_cur: dict[int, float],
        jit2_cur: dict[int, float],
        emit1_cur: dict[int, float],
        emit2_cur: dict[int, float],
        p1_use: list[int],
        p2_use: list[int],
        edges_bar: list[list[int]],
        require_strict_in: bool,
        require_strict_bar: bool,
    ) -> tuple[tuple[int, int] | None, str]:
        p2_s = set(p2_use)
        if not p1_use or not p2_s:
            return None, mode_cur
        j1 = {u: jit1_cur.get(u, float(rng.uniform(0.0, 0.30))) for u in p1_use}
        j2 = {v: jit2_cur.get(v, float(rng.uniform(0.0, 0.30))) for v in p2_use}
        e1 = {u: emit1_cur.get(u, _emit_cost(u, bi_cur, 0, j1[u])) for u in p1_use}
        e2_map = {v: emit2_cur.get(v, _emit_cost(v, bi_cur, 1, j2[v])) for v in p2_use}
        lc: dict[int, float] = {}
        for v in p2_use:
            if v in bwd_cost[h1_cur]:
                lc[v] = 0.25 * bwd_cost[h1_cur][v]
            elif nxt_reach_cur:
                nxts = adj_cross_set[v] & nxt_reach_cur
                lc[v] = 0.25 * min((join_cache[(v, w)] for w in nxts), default=0.0)
            else:
                lc[v] = 0.0

        b_pair: tuple[int, int] | None = None
        b_cost = float("inf")
        b_rel = mode_cur
        for u in p1_use:
            if prev_cur is None:
                jc_in = 0.0
            else:
                if require_strict_in and u not in adj_cross_set[prev_cur]:
                    continue
                jc_in = join_cache[(prev_cur, u)]
                if u not in adj_cross_set[prev_cur]:
                    d_in, _, _ = _phrase_support_join_metrics(all_cands[prev_cur], all_cands[u])
                    jc_in += 8.0 * d_in + (0.0 if all_cands[u].get("is_prep_start") else 3.0)
            cu = jc_in + e1[u]
            cand_u = all_cands[u]
            mir_u = cand_u["mirror_idx"]
            for v in edges_bar[u]:
                if v not in p2_s:
                    continue
                if require_strict_bar and v not in adj_bar_set[u]:
                    continue
                cand_v = all_cands[v]
                is_rep = (u == v)
                is_mir = (v == mir_u) and (v != u) and (
                    cand_v["arms"] != cand_u["arms"] or cand_v["sides"] != cand_u["sides"]
                )
                arr_c = 0.0
                rel = "new"
                if mode_cur == "repeat":
                    if is_rep:
                        arr_c = -4.5
                        rel = "repeat"
                    else:
                        arr_c = 1.5
                elif mode_cur == "mirror":
                    if is_mir:
                        arr_c = -4.5
                        rel = "mirror"
                    else:
                        arr_c = 1.5
                elif mode_cur == "new":
                    if (
                        is_rep
                        or is_mir
                        or (cand_u["group_id"] == cand_v["group_id"])
                        or (cand_u["arms"] == cand_v["arms"] and cand_u["legs"] == cand_v["legs"])
                    ):
                        arr_c = 2.5
                    elif (
                        not cand_u["is_travel"]
                        and not cand_v["is_travel"]
                        and cand_u["n_jumps"] == 0
                        and (cand_v["n_jumps"] > 0 or cand_v["has_non_stand"])
                    ):
                        arr_c = -0.35
                else:
                    rel = "travel"

                e2 = e2_map[v]
                if rel in ("repeat", "mirror"):
                    e2 = e1[u] + (j2[v] - j1[u])

                jc_bar = join_cache[(u, v)]
                if v not in adj_bar_set[u]:
                    d_b, _, _ = _phrase_support_join_metrics(cand_u, cand_v)
                    jc_bar += 8.0 * d_b + (0.0 if cand_v.get("is_prep_start") else 3.0)

                tot = cu + jc_bar + arr_c + e2 + lc[v]
                if tot < b_cost:
                    b_cost = tot
                    b_pair = (u, v)
                    b_rel = rel
        return b_pair, b_rel

    for bi, b in enumerate(bars):
        h0 = 2 * bi
        h1 = h0 + 1
        tr0 = (bi, 0) in travel_halves
        tr1 = (bi, 1) in travel_halves
        key = section_of.get(b)
        prev_recs = routine[-1] if routine else None

        # Next bar's reachable first-half pool (prefer chorus pin only if it stays globally reachable)
        chorus_pin_next: set[int] = set()
        if bi + 1 < n_bars:
            nxt_tr0 = (bi + 1, 0) in travel_halves
            nxt_key = section_of.get(bars[bi + 1])
            if (
                nxt_key is not None
                and nxt_key in written_sec
                and written_sec[nxt_key][2] == (nxt_tr0, (bi + 1, 1) in travel_halves)
            ):
                pin_u = written_sec[nxt_key][0]
                if not reach_ok[h1 + 1] or pin_u in reach_ok[h1 + 1]:
                    chorus_pin_next = {pin_u}
            nxt_reach = reach_ok[h1 + 1] if reach_ok[h1 + 1] else set(half_pools[h1 + 1])
        else:
            nxt_reach = set()

        # 1. Exact chorus / section reuse if feasible from previous bar and globally reachable
        reused = False
        if key is not None and key in written_sec:
            su, sv, saved_tr, saved_mode = written_sec[key]
            if saved_tr == (tr0, tr1):
                if prev_id is not None:
                    ok_in = su in adj_cross_set[prev_id]
                elif prev_recs is not None:
                    ok_in = _can_join_from_recs(prev_recs, all_cands[su], model)
                else:
                    ok_in = True
                ok_reach = (not reach_ok[h1]) or (sv in reach_ok[h1])
                ok_out = (not nxt_reach) or bool(adj_cross_set[sv] & nxt_reach)
                if ok_in and ok_reach and ok_out:
                    bar_out, prev_pair = _materialize_pair(su, sv, saved_mode, prev_pair)
                    routine.append(bar_out)
                    prev_id = sv
                    jumps_so_far += all_cands[su]["n_jumps"] + all_cands[sv]["n_jumps"]
                    kneel_halves_used += int(all_cands[su]["is_kneel"]) + int(all_cands[sv]["is_kneel"])
                    reused = True
        if reused:
            continue

        # 2. Globally reachability-guarded Viterbi DP over (H1, H2) for bar `bi`
        pool1 = list(half_pools[h0])
        pool2 = list(half_pools[h1])
        if prev_id is not None:
            pool1 = [u for u in pool1 if u in adj_cross_set[prev_id]]
        elif prev_recs is not None:
            pool1 = [u for u in pool1 if _can_join_from_recs(prev_recs, all_cands[u], model)]
        # Restrict to globally reachable states whenever a full remaining phrase path exists
        if reach_ok[h0]:
            p1_r = [u for u in pool1 if u in reach_ok[h0]]
            if p1_r:
                pool1 = p1_r
        if reach_ok[h1]:
            p2_r = [v for v in pool2 if v in reach_ok[h1]]
            if p2_r:
                pool2 = p2_r
        if prev_id is None and prev_recs is None:
            # Start upright on bar 1 without an opening kneel or mid-air jump on count 1 (only if still reachable)
            calm_open = [
                u for u in pool1
                if not all_cands[u]["is_kneel"] and all_cands[u]["legs"][0] == "stand" and not all_cands[u]["jumps"][0]
            ]
            if calm_open:
                pool1 = calm_open
            else:
                no_kn = [u for u in pool1 if not all_cands[u]["is_kneel"]]
                if no_kn:
                    pool1 = no_kn

        # Prefer chorus pin on next bar only when at least one valid (u, v) pair exists with it
        if chorus_pin_next:
            p2_pin = {v for v in pool2 if bool(adj_cross_set[v] & chorus_pin_next)}
            if any(v in p2_pin for u in pool1 for v in adj_bar[u]):
                pool2 = [v for v in pool2 if v in p2_pin]

        jit1 = {u: float(rng.uniform(0.0, 0.30)) for u in pool1}
        jit2 = {v: float(rng.uniform(0.0, 0.30)) for v in pool2}
        emit1 = {u: _emit_cost(u, bi, 0, jit1[u]) for u in pool1}
        emit2 = {v: _emit_cost(v, bi, 1, jit2[v]) for v in pool2}

        # Step 1: joint optimization over (u, v) with bar arrangement mode & full-horizon Viterbi lookahead.
        # Strict support-foot-filtered graph first; if no candidate survives, prefer a preparation/recovery
        # phrase (starts from both feet together / stand) before relaxing further or falling back.
        mode = "travel" if (tr0 or tr1) else bar_modes[bi]

        # Tier 1: strict support-foot hard filter (mirror twins fixing the side are already in pool1/pool2)
        best_pair, best_rel = _solve_pair(
            bi, h1, mode, prev_id, nxt_reach, jit1, jit2, emit1, emit2,
            pool1, pool2, adj_bar, require_strict_in=True, require_strict_bar=True,
        )

        # Tier 2: if no strict candidate exists, prefer a preparation/recovery step (both feet together / stand)
        if best_pair is None:
            p1_rel = list(half_pools[h0])
            if prev_id is not None:
                p1_rel = [u for u in p1_rel if u in adj_cross_rel_set[prev_id]]
            elif prev_recs is not None:
                p1_rel = [u for u in p1_rel if _can_join_from_recs(prev_recs, all_cands[u], model)]
            if prev_id is None and prev_recs is None:
                # same opening guard as Tier 1: no kneel / mid-air count 1 on bar 1 when avoidable
                calm_rel = [
                    u for u in p1_rel
                    if not all_cands[u]["is_kneel"] and all_cands[u]["legs"][0] == "stand"
                    and not all_cands[u]["jumps"][0]
                ]
                p1_rel = calm_rel or [u for u in p1_rel if not all_cands[u]["is_kneel"]] or p1_rel
            p2_rel = list(half_pools[h1])
            p1_strict = [u for u in p1_rel if prev_id is None or u in adj_cross_set[prev_id]]
            p1_prep = [u for u in p1_rel if all_cands[u].get("is_prep_start", False)]
            p2_prep = [v for v in p2_rel if all_cands[v].get("is_prep_start", False)]
            # Keep one join strict for as long as possible before relaxing both
            for cand_p1, cand_p2, cand_edges, req_in, req_bar in (
                (p1_strict, p2_prep, adj_bar_rel, True, False),
                (p1_prep, p2_rel, adj_bar, False, True),
                (p1_strict, p2_rel, adj_bar_rel, True, False),
                (p1_rel, p2_rel, adj_bar, False, True),
                (p1_prep, p2_prep, adj_bar_rel, False, False),
                (p1_prep, p2_rel, adj_bar_rel, False, False),
                (p1_rel, p2_rel, adj_bar_rel, False, False),
            ):
                best_pair, best_rel = _solve_pair(
                    bi, h1, mode, prev_id, nxt_reach, jit1, jit2, emit1, emit2,
                    cand_p1, cand_p2, cand_edges, req_in, req_bar,
                )
                if best_pair is not None:
                    break

        if best_pair is None:
            # No phrase pair can satisfy this bar: fall back cleanly to a rule-checked generated bar.
            # Only steer toward the next bar's phrases when a genuinely reachable phrase path exists there.
            nxt_cand_objs = (
                [all_cands[w] for w in reach_ok[h1 + 1]]
                if (bi + 1 < n_bars and reach_ok[h1 + 1])
                else None
            )
            bar_out = _fallback_phrase_bar(rng, model, routine, tr0, tr1, v_shapes, next_cands=nxt_cand_objs)
            routine.append(bar_out)
            prev_id = None
            prev_pair = tuple(bar_out[-1]["pair"])
            jumps_so_far += sum(bool(c.get("jump", False)) for c in bar_out)
            continue

        u_star, v_star = best_pair
        bar_out, prev_pair = _materialize_pair(u_star, v_star, best_rel, prev_pair)
        routine.append(bar_out)
        for cid in (u_star, v_star):
            c_obj = all_cands[cid]
            used_cand[cid] += 1
            if not c_obj["is_travel"]:
                used_group[c_obj["group_id"]] += 1
                jumps_so_far += c_obj["n_jumps"]
                if c_obj["is_kneel"]:
                    kneel_halves_used += 1
        if key is not None and key not in written_sec:
            written_sec[key] = (u_star, v_star, (tr0, tr1), best_rel)
        prev_id = v_star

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


def single_line_fits_arm_clear(n_members: int) -> bool:
    """Whether `n_members` fit in a single line at arm-clear spacing within `LINE_MAX_WIDTH_M`."""
    return (max(int(n_members), 1) - 1) * LINE_ARM_CLEAR_STEP_M <= LINE_MAX_WIDTH_M + 1e-9


def formation_coords(
    name: str,
    n_members: int,
    x_shift: float = 0.0,
    *,
    arm_clear: bool = False,
) -> list[tuple[float, float]]:
    """Symmetric stage-floor `(x, z)` in metres (MHR coords: +x viewer right, +z audience front, -z back).

    Always preserves left-to-right ordering `x_0 < ... < x_{n-1}` (no crossing paths) and exact
    mirrored pairs `(m, n - 1 - m)` with `(x[m] - x_shift) == -(x[n - 1 - m] - x_shift)` and `z[m] == z[n - 1 - m]`.
    When `arm_clear=True` (opt-in for `--phrase-first`), `single_line` uses arm-clear spacing when the squad fits
    within `LINE_MAX_WIDTH_M` (else delegates to staggered `two_rows`), and even-`n` `v_shape`/`inv_v` widen only
    their same-row centre pair to `2 * V_ARM_CLEAR_INNER_M` (`1.80 m`). Other formations stay unchanged.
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
        if arm_clear:
            if not single_line_fits_arm_clear(n):
                return formation_coords("two_rows", n, x_shift=x_shift, arm_clear=True)
            step = LINE_ARM_CLEAR_STEP_M
        else:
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
        inner = (V_ARM_CLEAR_INNER_M if arm_clear else 0.78) if not has_center else 1.02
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
        return formation_coords("two_rows", n, x_shift=x_shift, arm_clear=arm_clear)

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


def plan_travel_slots(
    rng,
    bars: list[int],
    section_of: dict,
    n_members: int = 8,
    dur_min: float | None = None,
    kneel_halves: set[tuple[int, int]] | None = None,
) -> list[tuple[int, int, int]]:
    """Schedule 4- or 8-count travel slots `(bar_idx, half_idx, n_counts)` at musical/section boundaries.

    Member-count invariant for all `n_members >= 2`, calibrated to real squads' ~3.45 group travels/min.
    """
    n_bars = len(bars)
    n_counts = n_bars * 8
    est_dur_min = float(dur_min) if (dur_min is not None and dur_min > 0) else (n_counts * 0.383 / 60.0)
    kn_set = kneel_halves or set()

    sec_change_bars = {
        bi for bi in range(1, n_bars)
        if section_of.get(bars[bi], (None,))[0] != section_of.get(bars[bi - 1], (None,))[0]
    }
    cand_slots: list[tuple[float, int, int]] = []
    for bi in range(1, n_bars):
        for hi in (0, 1):
            if (bi, hi) in kn_set:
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

    target_events = 0
    if n_members >= 2 and cand_slots:
        expected = max(0.0, 3.45 * est_dur_min)
        lo = int(np.floor(expected))
        hi_n = int(np.ceil(expected))
        target_events = hi_n if (hi_n > lo and rng.random() < (expected - lo)) else lo
        target_events = max(1, target_events) if est_dur_min >= 0.25 else target_events

    chosen_slots: list[tuple[int, int, int]] = []
    pool = list(cand_slots)
    while len(chosen_slots) < target_events and pool:
        ws = np.array([x[0] for x in pool], float)
        pick = int(rng.choice(len(pool), p=ws / ws.sum()))
        _, bi, hi = pool.pop(pick)
        c_idx = bi * 8 + hi * 4
        n_cnt = 4
        if hi == 0 and rng.random() < 0.40 and (bi, 1) not in kn_set:
            n_cnt = 8
        if any(
            not (c_idx + n_cnt + 8 <= ob * 8 + oh * 4 or ob * 8 + oh * 4 + on + 8 <= c_idx)
            for ob, oh, on in chosen_slots
        ):
            continue
        chosen_slots.append((bi, hi, n_cnt))
    chosen_slots.sort()
    return chosen_slots


def plan_formation(
    rng,
    model: dict,
    routine: list[list[dict]],
    bars: list[int],
    section_of: dict,
    n_members: int = 8,
    dur_min: float | None = None,
    fixed_slots: list[tuple[int, int, int]] | None = None,
    simplify_arms: bool = True,
    arm_clear: bool = False,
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

    # 1. Choose travel slots & simplify travel arms BEFORE n_members-dependent geometry selection
    if fixed_slots is not None:
        chosen_slots = sorted(fixed_slots)
    else:
        kneel_halves = {
            (bi, hi)
            for bi in range(n_bars)
            for hi in (0, 1)
            if any(c.get("leg") == "kneel" for c in routine[bi][hi * 4 : hi * 4 + 4])
        }
        chosen_slots = plan_travel_slots(
            rng_slot, bars, section_of, n_members=n_members, dur_min=dur_min, kneel_halves=kneel_halves,
        )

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
        elif simplify_arms:
            for h_off in range(ev_cnt // 4):
                _simplify_travel_half_arms(rng_slot, model, routine, bi, hi + h_off)

    # 2. Choose start formation and collision-free transitions using rng_coord
    avail_forms = [
        f for f in FORMATION_TYPES
        if (f != "three_rows" or n_members >= 7)
        and (not arm_clear or f != "single_line" or single_line_fits_arm_clear(n_members))
    ]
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
    cur_coords = formation_coords(cur_form, n_members, cur_xshift, arm_clear=arm_clear)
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
        if fixed_slots is not None:
            return False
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
                    if _travel_ok(cur_coords, formation_coords(f_cand, n_members, 0.0, arm_clear=arm_clear), ev_cnt)
                ]
                # If a 4-count count-1 slot only has wider formation changes, expand 4 -> 8 counts when
                # the second half is already upright stand (keeps routine arms/legs invariant to n_members)
                if not valid_next and _can_expand_to_8(bi, hi, ci, ev_cnt):
                    valid_next = [
                        f_cand for f_cand in other_forms
                        if _travel_ok(cur_coords, formation_coords(f_cand, n_members, 0.0, arm_clear=arm_clear), 8)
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
                    cand_coords = formation_coords(cur_form, n_members, 0.0, arm_clear=arm_clear)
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
                        if _travel_ok(cur_coords, formation_coords(cur_form, n_members, cand_xshift, arm_clear=arm_clear), ev_cnt):
                            nxt_xshift = cand_xshift
                            valid_event = True
                else:
                    shift_mag = 0.80 if ev_cnt == 4 else 1.25
                    cand_xshift = float(rng_coord.choice([-shift_mag, shift_mag]))
                    if _travel_ok(cur_coords, formation_coords(cur_form, n_members, cand_xshift, arm_clear=arm_clear), ev_cnt):
                        nxt_xshift = cand_xshift
                        valid_event = True

            if not valid_event:
                count_form_label[ci] = cur_form
                per_count_coords[ci + 1] = list(cur_coords)
                ci += 1
                continue

            nxt_coords = formation_coords(nxt_form, n_members, nxt_xshift, arm_clear=arm_clear)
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
                c.pop("phrase_ref", None)
                c.pop("snap_hold_frac", None)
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
    arm_viol = sum(1 for L, R in flat if one_step_apart(L, R))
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
