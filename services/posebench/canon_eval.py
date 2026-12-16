"""Evaluation on the cheer vocabulary: per count, is each member's arm shape the group's shape?

Angle checks (pilot_eval) call a member different whenever the estimated arm is far from the group's, and a
held shape wobbles 15-30 deg in the estimate, so a dancer whose silhouette is right can still be flagged.
Here every member's count is first decoded to a cheer shape (cheer_canon.py) and only the shapes are compared:
  reference   per count and arm, the group's most common shape among members who hold one (ties: the
              reference member's); a count with fewer than MIN_VOTERS holding members is not judged
  match       same shape; "near" when both are straight and one grid step apart (45 deg, same heading)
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

from cheer_canon import FOLDS, STRAIGHT, TRANSIT
from clips import work_root
from notation import source_row

MIN_VOTERS = 3
SHIFTS = (-2, -1, 1, 2)
SHIFT_GAIN = 2  # a shift must match this many more arm-counts of the 8-count than no shift


def kind(lab: str | None) -> str:
    return "none" if lab in (None, TRANSIT) else ("straight" if lab in STRAIGHT else "fold" if lab in FOLDS else "?")


def relation(mine: str, ref: str) -> str:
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


def references(members: dict, ref_member: str | None) -> list[dict]:
    n = min(len(v) for v in members.values())
    refs = []
    for i in range(n):
        r = {}
        for side in "LR":
            votes = Counter(v[i][side] for v in members.values() if kind(v[i][side]) != "none")
            if sum(votes.values()) < MIN_VOTERS:
                r[side] = None
                continue
            top = votes.most_common()
            best = [lab for lab, k in top if k == top[0][1]]
            mine = members.get(ref_member, [{}] * n)[i].get(side) if ref_member else None
            r[side] = mine if mine in best else best[0]
        refs.append(r)
    return refs


def evaluate(doc: dict, ref_member: int | None) -> dict:
    members = doc["members"]
    refs = references(members, str(ref_member) if ref_member else None)
    out = {}
    for m, counts in members.items():
        rel = Counter()
        per_count = []
        for i, ref in enumerate(refs):
            row = {"t": counts[i]["t"], "bar": counts[i]["bar"], "count": counts[i]["count"]}
            for side in "LR":
                mine = counts[i][side]
                if ref[side] is None or kind(mine) == "none":
                    row[side] = None
                    continue
                row[side] = relation(mine, ref[side])
                rel[row[side]] += 1
            per_count.append(row)
        # timing / mirror per 8-count
        bars: dict[int, list[int]] = {}
        for i, c in enumerate(counts[:len(refs)]):
            bars.setdefault(c["bar"], []).append(i)
        timing = []
        for bar, idx in sorted(bars.items()):
            def score(shift: int, swap: bool = False, idx=idx, counts=counts) -> int:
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
        out[m] = {"judged_arm_counts": judged, "match": round(rel["match"] / max(judged, 1), 3),
                  "match_or_near": round((rel["match"] + rel["near (one grid step)"]) / max(judged, 1), 3),
                  "relations": dict(rel.most_common()), "timing": timing, "per_count": per_count}
    return out


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("wid")
    a = ap.parse_args()
    doc = json.loads((work_root() / "notation" / f"{a.wid}_canon.json").read_text(encoding="utf-8"))
    ref = source_row(a.wid)["ref"]
    res = evaluate(doc, ref)
    p = work_root() / "notation" / f"{a.wid}_canon_eval.json"
    p.write_text(json.dumps(res, ensure_ascii=False), encoding="utf-8")
    for m, r in res.items():
        tm = [(t["bar"], t.get("shift_counts", "mirror")) for t in r["timing"]]
        print(f"member {m}: {r['judged_arm_counts']} arm-counts judged, match {r['match']}, with near {r['match_or_near']}, "
              f"{dict(list(r['relations'].items())[:4])}, shifted bars {tm}")
    print("->", p)


if __name__ == "__main__":
    main()
