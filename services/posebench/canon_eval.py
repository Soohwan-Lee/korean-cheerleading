"""Evaluation on the cheer vocabulary: per count, is each member's arm shape the group's shape?

Angle checks (pilot_eval) call a member different whenever the estimated arm is far from the group's, and a
held shape wobbles 15-30 deg in the estimate, so a dancer whose silhouette is right can still be flagged.
Here every member's count is first decoded to a cheer shape (cheer_canon.py) and only the shapes are compared:
  reference   per count and arm, the group's most common shape among members who hold one (ties: the
              reference member's); a count with fewer than MIN_VOTERS holding members is not judged
  match       same shape; "near" when both are straight and one grid step apart (45 deg, same heading) or the
              two shapes are a camera look-alike pair (LOOK_ALIKE: depth, sleeves, neighbouring hand spots)
  wrong       a different shape; the kind is named: straight vs fold, other direction, other fold
  timing      per member and 8-count, the member's shapes are also compared with the reference shifted by
              -2..+2 counts (a banded alignment, DTW with the band at the count grid): when a shift matches
              clearly better than no shift, the member is late / early by that many counts (or in canon)
  mirror      a member whose shapes match the reference with left and right swapped (mirror choreography,
              e.g. the other side of a formation) is reported as mirrored, not wrong

usage: python canon_eval.py <window id>   (needs <work_root>/notation/<window>_canon.json: cheer_canon.py --all)
"""

from __future__ import annotations

import argparse
import json
from collections import Counter
from pathlib import Path

import numpy as np

from cheer_canon import CANON_VERSION, FOLDS, STRAIGHT, TRANSIT
from clips import load_role_exempt, media_root, role_exempt_key, work_root
from leg_eval import LEG_VERSION, apply_level_parts, decode_member_legs, grade_leg, leg_references
from notation import source_row

MIN_VOTERS = 3
SHIFTS = (-2, -1, 1, 2)
SHIFT_GAIN = 2  # a shift must match this many more arm-counts of the 8-count than no shift
# Parts: squads often split an 8-count between two groups doing different arms. Members whose held arm shapes agree
# on at least PART_AGREE of the 8-count are grouped (average linkage); a group of PART_MIN or more is a part, and its
# members are judged against their own part. A member in no part is judged against the whole team.
USE_PARTS = True
PART_AGREE, PART_MIN = 0.6, 2
MIRROR_MIN = 3
PART_DIFFER = 0.4  # a part is kept apart only if its shapes match the first part's on at most this share (or it is
                   # the first part's canon / mirror); otherwise the split is noise and everyone is one team
# Structural disagreement floor for "different" parts: ignores fold-label confusion ("other fold") and 1-step
# straight wobble ("near (one grid step)"), counting only straight-vs-fold and wrong-direction differences.
# Justified on the five sheet windows (clip-54/76/36/37/75): false unison splits sit at 0.08-0.38 (clip-76 bar 2
# 0.08, clip-37 bar 35 0.18, clip-76 bar 3 0.38), while real different-arm splits sit at 0.50-1.00.
PART_STRUCT_DIFF = 0.45
PART_MAX_OUTSIDE = 1 / 3  # drop a bar's split when more than this share of members sit outside every part
MIN_OVERLAP = 4  # fewest shared held arm-counts in an 8-count needed for reliable agreement or part comparison


def kind(lab: str | None) -> str:
    return "none" if lab in (None, TRANSIT) else ("straight" if lab in STRAIGHT else "fold" if lab in FOLDS else "?")


# Look-alike pairs: shapes the 3D estimate confuses on one camera (depth, sleeves, hand spots a hand-width apart).
# A member decoded as one of these while the team holds the other is graded "near" (yellow), not "off".
# Measured 2026-12-17 on the five sheet windows: these pairs were 34 % of all off arm-cells, and in a blind AI
# (Gemini) photo check 24 of 28 readable pairs were judged the same shape (control: other off cells 7/12;
# a split team 4/14, so splits stay off). AI judgement, not a human check.
LOOK_ALIKE = frozenset(frozenset(p) for p in (
    ("up", "front high"),  # depth: straight up vs forward-up
    ("T side", "front"),
    ("high diagonal out", "front high"),
    ("low diagonal out", "front low"),
    ("over face", "hand beside own ear / back of head"),
    ("hand at neck", "hand beside own ear / back of head"),
    ("fist at chest", "over face"),
    ("hand on hip", "fist at chest"),
    ("hand on hip", "low diagonal out"),  # sleeves hide a bent elbow
    ("hand on hip", "down"),
))
NEAR_LOOK = "near (look-alike)"
NEAR_RELATIONS = ("near (one grid step)", NEAR_LOOK)
# Arms that count as "the same" when deciding an intentional level part for the legs (leg_eval.apply_level_parts):
# the plain shape relation only, so the look-alike leniency never turns a leg slip into a level part.
LEVEL_ARM_OK = ("match", "near (one grid step)")
# Unsure arm threshold (log-likelihood units, mean over landing frame +-2 valid 3D frames).
# When an arm would be graded "off" against its part, if the part's shape is nearly as well supported by this
# member's own 3D emission evidence (score[ref] >= score[mine] - UNSURE_TAU), leave the arm unjudged ("unsure")
# instead of red "off". Calibrated 2026-12-18 on 80 blind AI-checked pairs (40 readable non-look-alike off pairs):
# keeps 19/21 (90.5 %) AI-"different" cells off while moving 12/19 (63.2 %) AI-"same"/"sloppy" cells (6/7 "other"
# decoding errors, 0/5 different lost) to unsure. AI judgement, not a human check.
UNSURE_TAU = 1.5


def is_unsure_arm(rec: dict, side: str, ref_shape: str, raw_rel: str, tau: float = UNSURE_TAU) -> bool:
    """True when an 'off' arm cell has competing 3D emission evidence supporting `ref_shape` within `tau`."""
    if raw_rel == "match" or raw_rel in NEAR_RELATIONS:
        return False
    scores = (rec.get("scores") or {}).get(side)
    if not isinstance(scores, dict):
        return False
    mine = rec.get(side)
    if mine not in scores or ref_shape not in scores:
        return False
    return float(scores[ref_shape]) >= float(scores[mine]) - tau - 1e-9


def relation(mine: str, ref: str) -> str:
    if mine != ref and frozenset((mine, ref)) in LOOK_ALIKE:
        return NEAR_LOOK
    return _shape_relation(mine, ref)


def _shape_relation(mine: str, ref: str) -> str:
    if mine == ref:
        return "match"
    km, kr = kind(mine), kind(ref)
    if km == "straight" and kr == "straight":
        (e1, a1), (e2, a2) = STRAIGHT[mine], STRAIGHT[ref]
        if a1 == a2 and abs(e1 - e2) == 45:
            return "near (one grid step)"
        return "wrong direction"
    if km != kr:
        return f"{km} instead of {kr}"
    return "other fold"


def is_structural_diff(mine: str, ref: str) -> bool:
    """True for straight-vs-fold or wrong-direction differences; False for match, 1-step near, or other fold."""
    # Part splitting keeps the plain shape relation (look-alikes are a grading leniency, not part evidence).
    return _shape_relation(mine, ref) not in ("match", "near (one grid step)", "other fold")


def is_excluded_count(rec: dict) -> bool:
    """True for entrance/exit counts that must not be judged or treated as errors."""
    return rec.get("phase") in ("entrance", "exit")


def excluded_count_mask(members: dict) -> tuple[list[bool], set[int]]:
    """Return per-count exclusion mask and excluded bar set.

    A count is excluded if any member tags it entrance/exit, and any bar where half or more of its
    counts are entrance/exit is promoted so the entire bar is excluded before reference estimation.
    """
    if not members:
        return [], set()
    n = min(len(v) for v in members.values())
    direct = [any(is_excluded_count(v[i]) for v in members.values()) for i in range(n)]
    first = next(iter(members.values()))
    bar_idx: dict[int, list[int]] = {}
    for i in range(n):
        bar_idx.setdefault(int(first[i]["bar"]), []).append(i)
    excl_bars = {b for b, idx in bar_idx.items() if sum(direct[i] for i in idx) * 2 >= len(idx)}
    mask = [direct[i] or int(first[i]["bar"]) in excl_bars for i in range(n)]
    return mask, excl_bars


def references(
    members: dict,
    ref_member: str | None,
    min_voters: int = MIN_VOTERS,
    tie_none: bool = False,
    excluded_mask: list[bool] | None = None,
) -> list[dict]:
    n = min(len(v) for v in members.values())
    mask = excluded_mask if excluded_mask is not None else excluded_count_mask(members)[0]
    refs = []
    for i in range(n):
        if i < len(mask) and mask[i]:
            refs.append({"L": None, "R": None})
            continue
        r = {}
        for side in "LR":
            votes = Counter(v[i][side] for v in members.values() if kind(v[i][side]) != "none")
            if sum(votes.values()) < min_voters:
                r[side] = None
                continue
            top = votes.most_common()
            best = [lab for lab, k in top if k == top[0][1]]
            if tie_none and len(best) > 1:  # a split vote inside a small part: no reference, not judged
                r[side] = None
                continue
            mine = members.get(ref_member, [{}] * n)[i].get(side) if ref_member else None
            r[side] = mine if mine in best else best[0]
        refs.append(r)
    return refs


def held_count(counts: list[dict], idx: list[int]) -> int:
    return sum(kind(counts[i][side]) != "none" for i in idx for side in "LR")


def agreement(a: list[dict], b: list[dict], idx: list[int]) -> float | None:
    """Share of shared held arm-counts where two members hold compatible shapes (exact match or same fold family,
    so fold-label confusion does not split unison dancers while 45-deg straight steps still separate canons)."""
    same = n = 0
    for i in idx:
        for side in "LR":
            x, y = a[i][side], b[i][side]
            if kind(x) != "none" and kind(y) != "none":
                n += 1
                same += _shape_relation(x, y) in ("match", "other fold")
    return same / n if n >= MIN_OVERLAP else None


def parts_of_bar(members: dict, idx: list[int]) -> list[list[str]]:
    """Groups of members dancing the same arms over these counts (average-linkage clustering)."""
    groups = [[m] for m in members if held_count(members[m], idx) >= MIN_OVERLAP]
    while len(groups) > 1:
        best, pair = -1.0, None
        for gi in range(len(groups)):
            for gj in range(gi + 1, len(groups)):
                vals = [v for x in groups[gi] for y in groups[gj]
                        if (v := agreement(members[x], members[y], idx)) is not None]
                if not vals:
                    continue
                a = float(np.mean(vals))
                if a > best:
                    best, pair = a, (gi, gj)
        if pair is None or best < PART_AGREE:
            break
        gi, gj = pair
        groups[gi] += groups.pop(gj)
    return sorted((sorted(g, key=int) for g in groups), key=lambda g: (-len(g), int(g[0])))


def part_relation(
    members: dict,
    a: list[str],
    b: list[str],
    idx: list[int],
    all_n: int,
    excluded_mask: list[bool] | None = None,
) -> dict:
    """How part b relates to part a over this 8-count: the same arms some counts later (canon / wave), the same
    arms left-right swapped (mirror), or different choreography."""
    ra = references({m: members[m] for m in a}, None, min(MIN_VOTERS, len(a)), excluded_mask=excluded_mask) if len(a) >= 2 else None
    rb = references({m: members[m] for m in b}, None, min(MIN_VOTERS, len(b)), excluded_mask=excluded_mask) if len(b) >= 2 else None
    if ra is None or rb is None:
        return {"kind": "unclear"}

    def hits(shift: int, swap: bool) -> tuple[int, int]:
        k = n = 0
        for i in idx:
            j = i - shift
            if not 0 <= j < all_n:
                continue
            for side in "LR":
                x, y = rb[i][side], ra[j]["R" if side == "L" else "L"] if swap else ra[j][side]
                if x is not None and y is not None:
                    n += 1
                    k += x == y
        return k, n
    k0, n0 = hits(0, False)
    if n0 < MIN_OVERLAP:
        return {"kind": "unclear"}
    best = {"kind": "different", "share": round(k0 / n0, 2)}
    for shift in (1, -1, 2, -2, 3, -3, 4, -4):  # b this many counts later (negative: earlier) than a
        k, n = hits(shift, False)
        if n >= MIN_OVERLAP and k / n >= 0.7 and k / n > best["share"] + 0.2:
            best = {"kind": "canon", "counts_later": shift, "share": round(k / n, 2)}
            break
    k, n = hits(0, True)
    if best["kind"] == "different" and n >= MIN_OVERLAP and k / n >= 0.7 and k / n > best["share"] + 0.2:
        best = {"kind": "mirror", "share": round(k / n, 2)}
    if best["kind"] == "different":
        sd = sum(
            is_structural_diff(rb[i][side], ra[i][side])
            for i in idx
            for side in "LR"
            if rb[i][side] is not None and ra[i][side] is not None
        )
        if sd / n0 < PART_STRUCT_DIFF:
            return {"kind": "similar", "share": best["share"]}
    return best


def part_references(
    members: dict,
    ref_member: str | None,
    role_exempt: set[str] | None = None,
) -> tuple[dict, dict]:
    """Per member, the reference shapes per count (own part's most common shape; in a bar without parts the
    team's; a member outside every part takes the part they agree with most), and the parts found per 8-count.

    Role-exempt members are excluded from part clustering, part/team majorities, and reference selection,
    and receive `{"L": None, "R": None}` on every count.
    """
    exempt = set(role_exempt or ())
    n = min((len(v) for v in members.values()), default=0)
    active = {m: v for m, v in members.items() if m not in exempt}
    if not active:
        return {m: [{"L": None, "R": None} for _ in range(n)] for m in members}, {}
    eff_ref = None if (ref_member in exempt) else ref_member
    excl_mask, excl_bars = excluded_count_mask(members)
    team = references(active, eff_ref, excluded_mask=excl_mask)
    refs = {
        m: ([{"L": None, "R": None} for _ in range(len(team))] if m in exempt else list(team))
        for m in members
    }
    found = {}
    first = next(iter(active.values()))
    bars: dict[int, list[int]] = {}
    for i in range(len(team)):
        bars.setdefault(int(first[i]["bar"]), []).append(i)
    for bar, idx in bars.items():
        if bar in excl_bars or all(excl_mask[i] for i in idx):
            continue
        active_idx = [i for i in idx if not excl_mask[i]]
        parts = [p for p in parts_of_bar(active, active_idx) if len(p) >= PART_MIN]
        if len(parts) < 2:
            continue
        rels = [part_relation(active, parts[0], q, active_idx, len(team), excluded_mask=excl_mask) for q in parts[1:]]
        # a two-member "mirror" part is usually the pose model swapping left and right, not choreography (an AI
        # blind check on clip-54 saw unison where such a part was found); mirror parts need MIRROR_MIN members
        keep = [0] + [k + 1 for k, r in enumerate(rels)
                      if (r["kind"] == "canon") or (r["kind"] == "mirror" and len(parts[k + 1]) >= MIRROR_MIN)
                      or (r["kind"] == "different" and r["share"] <= PART_DIFFER)]
        if len(keep) < 2:
            continue
        parts = [parts[k] for k in keep]
        inside = {m for p in parts for m in p}
        if (len(active) - len(inside)) / len(active) > PART_MAX_OUTSIDE + 1e-9:
            continue
        found[bar] = {"parts": parts, "relations": [rels[k - 1] for k in keep[1:]]}
        part_refs = [
            references(
                {m: active[m] for m in p},
                eff_ref if eff_ref in p else None,
                min(MIN_VOTERS, len(p)),
                tie_none=True,
                excluded_mask=excl_mask,
            )
            for p in parts
        ]
        for p, sub_refs in zip(parts, part_refs, strict=True):
            for m in p:
                for i in idx:
                    refs[m][i] = {side: sub_refs[i][side] for side in "LR"}
        # a member in no part is judged against the part they dance most like, not the whole team (whose majority
        # may be the other part): their own deviations show, the other part's choreography does not
        for m, counts in active.items():
            if m in inside:
                continue
            scores = []
            for j, p in enumerate(parts):
                vals = [v for x in p if (v := agreement(counts, active[x], active_idx)) is not None]
                if vals:
                    scores.append((float(np.mean(vals)), j))
            if not scores:
                continue  # no reliable overlap with any part: keep the team reference
            _, k = max(scores, key=lambda item: (item[0], -item[1]))
            for i in idx:
                refs[m][i] = {side: part_refs[k][i][side] for side in "LR"}
    return refs, found


def outside_part_assignments(
    members: dict,
    found: dict,
    excluded_mask: list[bool] | None = None,
    role_exempt: set[str] | None = None,
) -> dict[tuple[int, str], int]:
    """Map `(bar, member_id)` -> nearest part index for graded members outside every part of a split bar."""
    if not members or not found:
        return {}
    exempt = set(role_exempt or ())
    active = {m: v for m, v in members.items() if m not in exempt}
    if not active:
        return {}
    mask = excluded_mask if excluded_mask is not None else excluded_count_mask(members)[0]
    n = min(len(v) for v in active.values())
    first = next(iter(active.values()))
    bars: dict[int, list[int]] = {}
    for i in range(n):
        bars.setdefault(int(first[i]["bar"]), []).append(i)
    assigned: dict[tuple[int, str], int] = {}
    for bar, pinfo in found.items():
        idx = bars.get(bar, [])
        active_idx = [i for i in idx if not mask[i]]
        parts = pinfo["parts"]
        inside = {m for p in parts for m in p}
        for m, counts in active.items():
            if m in inside:
                continue
            scores = []
            for j, p in enumerate(parts):
                vals = [v for x in p if x in active and (v := agreement(counts, active[x], active_idx)) is not None]
                if vals:
                    scores.append((float(np.mean(vals)), j))
            if scores:
                _, k = max(scores, key=lambda item: (item[0], -item[1]))
                assigned[(bar, m)] = k
    return assigned


def has_current_legs(members: dict[str, list[dict]]) -> bool:
    """True when `members` is non-empty and every count carries leg labels from the current `LEG_VERSION`."""
    has_any = False
    for cs in members.values():
        for rec in cs:
            has_any = True
            if "leg" not in rec or rec.get("leg_v") != LEG_VERSION:
                return False
    return has_any


def canon_cache_matches_trim(doc: dict, S: dict) -> bool:
    """True when a cached `_canon.json` matches the session's current `KC_TRIM_EDGES` (`active_range`)."""
    if not isinstance(doc, dict) or not isinstance(doc.get("members"), dict) or not doc["members"]:
        return False
    cur_active = list(S.get("active_range", (0, len(S["t"]))))
    cache_trim = doc.get("trim")
    if isinstance(cache_trim, dict) and "active_range" in cache_trim:
        return list(cache_trim["active_range"]) == cur_active
    has_phase = any(is_excluded_count(rec) for cs in doc["members"].values() for rec in cs)
    return (cur_active == [0, len(S["t"])]) and not has_phase


def canon_cache_matches_version(doc: dict) -> bool:
    """True when a cached `_canon.json` matches `CANON_VERSION` and carries `scores` on non-empty member records."""
    if not isinstance(doc, dict) or doc.get("canon_v") != CANON_VERSION:
        return False
    members = doc.get("members")
    if not isinstance(members, dict) or not members:
        return False
    has_records = False
    for cs in members.values():
        if not isinstance(cs, list):
            return False
        for rec in cs:
            has_records = True
            if not isinstance(rec, dict) or not isinstance(rec.get("scores"), dict):
                return False
    return has_records


def canon_cache_matches_roles(doc: dict, role_exempt: set[str] | list[str]) -> bool:
    """True when a cached `_canon.json` matches the current `roles.json` `roleExempt` list for its window."""
    if not isinstance(doc, dict):
        return False
    raw = doc.get("role_exempt")
    cached = sorted({str(x) for x in raw}, key=lambda x: (0, int(x)) if x.isdigit() else (1, x)) if isinstance(raw, list) else []
    cur = sorted({str(x) for x in role_exempt}, key=lambda x: (0, int(x)) if x.isdigit() else (1, x))
    return cached == cur


def load_canon_doc(
    wid: str,
    S: dict,
    *,
    canon_path: Path | None = None,
    k2: np.ndarray | None = None,
    height: float | None = None,
    fill_legs: bool = True,
    roles_file: Path | None = None,
) -> tuple[dict, str]:
    """Load `<work_root>/notation/<wid>_canon.json` when it matches `S['active_range']` (`KC_TRIM_EDGES`)
    and `roles.json`, else decode every member fresh from `S`. When reusing a cache whose `leg_v` predates
    `LEG_VERSION`, recompute legs in-memory so callers never grade stale leg labels.

    Returns `(doc, source_kind)` where count records are copied and safe for callers to mutate.
    """
    path = canon_path if canon_path is not None else (work_root() / "notation" / f"{wid}_canon.json")
    cur_active = list(S.get("active_range", (0, len(S["t"]))))
    cur_roles = role_exempt_key(wid, roles_file=roles_file)
    doc: dict | None = None
    source_kind = "decoded"

    if path.exists():
        cand = json.loads(path.read_text(encoding="utf-8"))
        if (
            canon_cache_matches_version(cand)
            and canon_cache_matches_trim(cand, S)
            and canon_cache_matches_roles(cand, cur_roles)
        ):
            doc = {
                **cand,
                "window": cand.get("window") or wid,
                "canon_v": CANON_VERSION,
                "role_exempt": cur_roles,
                "members": {m_id: [dict(r) for r in cs] for m_id, cs in cand["members"].items()},
            }
            source_kind = f"cached ({path.name})"

    if doc is None:
        from cheer_canon import decode_member

        doc = {
            "window": wid,
            "canon_v": CANON_VERSION,
            "trim": {
                "start_s": S.get("trim_start_s", 0.0),
                "end_s": S.get("trim_end_s", 0.0),
                "active_range": cur_active,
            },
            "role_exempt": cur_roles,
            "members": {str(m + 1): decode_member(S, m)["counts"] for m in range(S["M"])},
        }
        source_kind = "decoded"
    elif fill_legs:
        for m_id, recs in doc["members"].items():
            if recs and not all("leg" in r and r.get("leg_v") == LEG_VERSION for r in recs):
                m_idx = int(m_id) - 1 if m_id.isdigit() else -1
                if 0 <= m_idx < S["M"]:
                    legs = decode_member_legs(S, m_idx, recs, k2=k2, height=height)
                    for rec, lg in zip(recs, legs, strict=True):
                        rec["leg"] = lg["leg"]
                        rec["leg_conf"] = lg["leg_conf"]
                        rec["leg_low_peak"] = lg["leg_low_peak"]
                        rec["leg_v"] = lg["leg_v"]

    return doc, source_kind


def evaluate(
    doc: dict,
    ref_member: int | None,
    *,
    role_exempt: set[str] | None = None,
    roles_file: Path | None = None,
    bar_slots: dict[int, tuple[set[str], list[tuple[str, str]]]] | None = None,
) -> dict:
    members = doc["members"]
    exempt = (
        set(role_exempt)
        if role_exempt is not None
        else (load_role_exempt(doc.get("window"), roles_file=roles_file) if doc.get("window") else set())
    )
    ref_key = str(ref_member) if ref_member else None
    if ref_key in exempt:
        ref_key = None
    excl_mask, excl_bars = excluded_count_mask(members)
    parts: dict = {}
    if USE_PARTS:
        part_refs, parts = part_references(members, ref_key, role_exempt=exempt)
    else:
        active = {m: v for m, v in members.items() if m not in exempt}
        n_c = min((len(v) for v in members.values()), default=0)
        team_refs = references(active, ref_key, excluded_mask=excl_mask) if active else [{"L": None, "R": None} for _ in range(n_c)]
        part_refs = {m: ([{"L": None, "R": None} for _ in range(n_c)] if m in exempt else team_refs) for m in members}
    has_legs = has_current_legs(members)
    outside = outside_part_assignments(members, parts, excl_mask, role_exempt=exempt) if (USE_PARTS and has_legs) else {}
    leg_refs = leg_references(members, parts, excl_mask, outside_part=outside, role_exempt=exempt) if has_legs else {}
    out = {}
    raw_leg_grades: dict[str, list[str]] = {}
    raw_legs: dict[str, list[str | None]] = {}
    raw_ref_legs: dict[str, list[str | None]] = {}
    raw_arm_ok: dict[str, list[bool]] = {}
    for m, counts in members.items():
        is_exempt = m in exempt
        refs = part_refs[m]
        rel = Counter()
        unsure = 0
        per_count = []
        m_grades: list[str] = []
        m_legs: list[str | None] = []
        m_rlegs: list[str | None] = []
        m_arm_ok: list[bool] = []
        for i, ref in enumerate(refs):
            row = {"t": counts[i]["t"], "bar": counts[i]["bar"], "count": counts[i]["count"]}
            phase = counts[i].get("phase")
            is_edge = phase in ("entrance", "exit") or excl_mask[i]
            if is_edge or is_exempt:
                if phase in ("entrance", "exit"):
                    row["phase"] = phase
                row["L"] = None
                row["R"] = None
                if has_legs:
                    row["leg"] = None if is_edge else counts[i].get("leg")
                    row["ref_leg"] = None
                    row["leg_grade"] = "none"
                    m_grades.append("none")
                    m_legs.append(row["leg"])
                    m_rlegs.append(None)
                    m_arm_ok.append(False)
                per_count.append(row)
                continue
            level_ok: list[bool] = []
            for side in "LR":
                mine = counts[i][side]
                if ref[side] is None or kind(mine) == "none":
                    row[side] = None
                    continue
                raw_rel = relation(mine, ref[side])
                level_ok.append(raw_rel in LEVEL_ARM_OK)
                if is_unsure_arm(counts[i], side, ref[side], raw_rel):
                    row[side] = None
                    unsure += 1
                    continue
                row[side] = raw_rel
                rel[raw_rel] += 1
            if has_legs:
                m_leg = counts[i].get("leg")
                r_leg = leg_refs[m][i]
                lg = grade_leg(m_leg, counts[i].get("leg_conf"), r_leg, counts[i].get("leg_low_peak"))
                row["leg"] = m_leg
                row["ref_leg"] = r_leg
                row["leg_grade"] = lg
                m_grades.append(lg)
                m_legs.append(m_leg)
                m_rlegs.append(r_leg)
                m_arm_ok.append(bool(level_ok) and all(level_ok))
            per_count.append(row)
        if has_legs:
            raw_leg_grades[m] = m_grades
            raw_legs[m] = m_legs
            raw_ref_legs[m] = m_rlegs
            raw_arm_ok[m] = m_arm_ok
        # timing / mirror per 8-count (skipped for role-exempt members)
        timing = []
        if not is_exempt:
            bars: dict[int, list[int]] = {}
            for i, c in enumerate(counts[:len(refs)]):
                bars.setdefault(int(c["bar"]), []).append(i)
            for bar, idx in sorted(bars.items()):
                if bar in excl_bars:
                    continue
                def score(shift: int, swap: bool = False, idx=idx, counts=counts, refs=refs) -> int:
                    k = 0
                    for i in idx:
                        j = i - shift
                        if not 0 <= j < len(refs):
                            continue
                        for side in "LR":
                            rs = refs[j]["R" if side == "L" else "L"] if swap else refs[j][side]
                            k += rs is not None and counts[i][side] == rs
                    return k
                s0 = score(0)
                best = max(SHIFTS, key=score)
                if score(best) >= s0 + SHIFT_GAIN:
                    timing.append({"bar": bar, "shift_counts": best, "matches": [s0, score(best)]})
                elif score(0, swap=True) >= s0 + SHIFT_GAIN:
                    timing.append({"bar": bar, "mirrored": True, "matches": [s0, score(0, swap=True)]})
        judged = sum(rel.values())
        entry: dict = {"judged_arm_counts": judged, "unsure_arm_counts": unsure,
                       "match": round(rel["match"] / judged, 3) if judged > 0 else None,
                       "match_or_near": round((rel["match"] + sum(rel[r] for r in NEAR_RELATIONS)) / judged, 3) if judged > 0 else None,
                       "relations": dict(rel.most_common()), "timing": timing, "per_count": per_count}
        if is_exempt:
            entry["role_exempt"] = True
        out[m] = entry
    if has_legs and members:
        first_counts = next(iter(members.values()))
        n_c = min(len(v) for v in members.values())
        count_bars = [int(first_counts[i]["bar"]) for i in range(n_c)]
        adj_grades = apply_level_parts(
            list(members.keys()),
            raw_leg_grades,
            raw_legs,
            raw_ref_legs,
            raw_arm_ok,
            role_exempt=exempt,
            bar_slots=bar_slots,
            count_bars=count_bars,
        )
        for m in members:
            leg_rel = Counter()
            for row, lg in zip(out[m]["per_count"], adj_grades[m], strict=True):
                row["leg_grade"] = lg
                if lg != "none":
                    leg_rel[lg] += 1
            leg_judged = leg_rel["match"] + leg_rel["off"]
            out[m]["leg_summary"] = {
                "judged": leg_judged,
                "match": leg_rel["match"],
                "off": leg_rel["off"],
                "level": leg_rel["level"],
                "off_rate": round(leg_rel["off"] / max(leg_judged, 1), 3),
            }
    if USE_PARTS:
        out["_parts"] = {str(b): p for b, p in parts.items()}
    if exempt:
        out["_role_exempt"] = sorted(exempt, key=lambda x: (0, int(x)) if x.isdigit() else (1, x))
    return out


def main() -> None:
    from formation_check import load_bar_symmetry_slots
    from pilot_eval import load_session

    ap = argparse.ArgumentParser()
    ap.add_argument("wid")
    a = ap.parse_args()
    row = source_row(a.wid)
    S = load_session(a.wid, row["model"], str(media_root() / row["audio"].replace("\\", "/")), row["members"])
    S["model"] = row["model"]
    doc, _ = load_canon_doc(a.wid, S)
    ref = row["ref"]
    exempt = load_role_exempt(a.wid)
    _, excl_bars = excluded_count_mask(doc["members"])
    tr_path = S["d"] / "tracks.json"
    bar_slots = None
    if tr_path.exists():
        tr = json.loads(tr_path.read_text(encoding="utf-8"))
        bar_slots = load_bar_symmetry_slots(
            a.wid,
            S,
            float(tr["size"][0]),
            float(tr["size"][1]),
            exclude_bars=excl_bars,
            role_exempt=exempt,
            member_legs=doc["members"],
        )
    res = evaluate(doc, ref, role_exempt=exempt, bar_slots=bar_slots)
    p = work_root() / "notation" / f"{a.wid}_canon_eval.json"
    p.write_text(json.dumps(res, ensure_ascii=False), encoding="utf-8")
    for b, part in res.get("_parts", {}).items():
        print(f"8-count {b}: parts {part['parts']}, vs the first part: {part['relations']}")
    for m, r in res.items():
        if m.startswith("_"):
            continue
        if r.get("role_exempt"):
            print(f"member {m}: role-exempt (not graded)")
            continue
        tm = [(t["bar"], t.get("shift_counts", "mirror")) for t in r["timing"]]
        print(f"member {m}: {r['judged_arm_counts']} arm-counts judged ({r.get('unsure_arm_counts', 0)} unsure), match {r['match']}, with near {r['match_or_near']}, "
              f"{dict(list(r['relations'].items())[:4])}, shifted bars {tm}")
    print("->", p)


if __name__ == "__main__":
    main()
