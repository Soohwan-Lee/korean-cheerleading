"""Form checks taken from the coaching captions of tutorial videos ("팔 굽히지 않게", "T자는 수평", "뒤로 빠지지
않게", "45도 확실히"), measured per held straight arm at each count landing.

  elbow     bend at the elbow (0 = straight)                     tip: keep the elbow locked
  grid      angle between the arm and its shape's exact direction tip: hit the exact angle (T level, 45 deg)
  behind    how far an in-plane arm points behind the body plane  tip: arms out to the side, not drifting back

A check is only worth showing to a dancer when the pose model can measure it: the tutorial demonstrators are
the positive examples, so `python form_checks.py calibrate <model> <window>...` prints each measure's spread on
them. A threshold below what the demonstrators themselves show would flag good form as wrong.

Calibration (SAM 3D Body, 30 fps; three tutorial videos, 241 held straight arms, vs the costumed squad clip-54,
1477): elbow bend median 13.5 / p90 44 deg (tutorials) vs 20.0 / 62 (costumes); grid error 19.8 vs 19.6 deg, with
"up" ~35 deg off in both (the model flattens raised arms). So the elbow and behind checks are usable with
thresholds above what demonstrators show; the absolute angle is not (model bias, not the dancer) - angles are
judged against the group / reference dancer instead (canon_eval.py).

usage:
  python form_checks.py calibrate <model> <window>...   spread of each measure (median / p75 / p90) per shape
  python form_checks.py check <model> <window> <member> per count: the tips this dancer's arms break
"""

from __future__ import annotations

import json
import re
import sys

import numpy as np

from cheer_canon import STRAIGHT, _frame, decode_member
from notation import ARM, OUT, from_el_az, source_row
from pilot_eval import load_session

IN_PLANE = {k for k, (_el, az) in STRAIGHT.items() if az == 0}
HALF = 2  # frames either side of the landing averaged into one measurement
# thresholds: past the demonstrators' 90th percentile (see the calibration above). Blind AI (Gemini) check on
# clip-54's centre dancer, 50 flagged + 50 random unflagged arm crops: at 40 deg the AI calls 30 of 50 flagged arms
# bent (0.60) and 1 of 50 unflagged; at 50 deg 26 of 34 (0.76). 50 was picked on that same set (not held out).
ELBOW_MAX = 50.0
BEHIND_MAX = 20.0
TIPS_KO = {"elbow": "팔꿈치를 끝까지 펴기", "grid": "정확한 각도(T는 수평, 대각은 45도)", "behind": "팔이 몸 뒤로 빠지지 않게"}


def measure(S: dict, m: int, dec: dict | None = None) -> list[dict]:
    """Per count landing and arm holding a straight shape: elbow bend, grid error, behind (all degrees)."""
    dec = dec or decode_member(S, m)
    P, _, _ = _frame(S["k3"][:, m])
    out = []
    for c in dec["counts"]:
        f0, f1 = max(0, c["fi"] - HALF), min(len(P), c["fi"] + HALF + 1)
        for side in "LR":
            shape = c[side]
            if shape not in STRAIGHT:
                continue
            s_, e_, w_ = ARM[side]
            mir = OUT if side == "R" else np.ones(3)
            seg = P[f0:f1] * mir
            ua, fa, arm = seg[:, e_] - seg[:, s_], seg[:, w_] - seg[:, e_], seg[:, w_] - seg[:, s_]
            ok = np.isfinite(arm).all(-1) & np.isfinite(ua).all(-1)
            if not ok.any():
                continue
            ua, fa, arm = (v[ok] / np.linalg.norm(v[ok], axis=-1, keepdims=True) for v in (ua, fa, arm))
            d = arm.mean(0) / np.linalg.norm(arm.mean(0))
            target = from_el_az(*STRAIGHT[shape])
            rec = {"t": c["t"], "side": side, "shape": shape,
                   "elbow": float(np.degrees(np.arccos(np.clip((ua * fa).sum(-1), -1, 1))).mean()),
                   "grid": float(np.degrees(np.arccos(np.clip(d @ target, -1, 1))))}
            if shape in IN_PLANE:
                rec["behind"] = float(np.degrees(np.arcsin(np.clip(-d[2], -1, 1))))  # > 0: behind the body plane
            out.append(rec)
    return out


def check(S: dict, m: int) -> list[dict]:
    """Counts where an arm breaks a usable tip: elbow not locked, arm drifting behind the body."""
    out = []
    for r in measure(S, m):
        broken = [k for k, lim in (("elbow", ELBOW_MAX), ("behind", BEHIND_MAX)) if r.get(k, 0.0) > lim]
        if broken:
            out.append({**{k: (round(v, 1) if isinstance(v, float) else v) for k, v in r.items()},
                        "tips": [TIPS_KO[k] for k in broken]})
    return out


def session(wid: str, model: str) -> dict:
    """A listed window (moves/sources.tsv) with its audio and member count; otherwise a tutorial window, whose
    beat grid is posebench/audio/<video id>.json and whose dancers are all tracked people."""
    from clips import media_root, work_root
    base = re.sub(r"_f\d+(\.\d+)?$", "", wid)
    try:
        r = source_row(base)
        return load_session(wid, model, str(media_root() / r["audio"].replace("\\", "/")), r["members"])
    except SystemExit:
        return load_session(wid, model, str(work_root() / "audio" / f"{base.rsplit('_', 1)[0]}.json"), None)


def calibrate(model: str, wids: list[str]) -> dict:
    rows = []
    for wid in wids:
        S = session(wid, model)
        for m in range(S["M"]):
            rows += measure(S, m)
    res = {"model": model, "windows": wids, "n": len(rows)}
    for key in ("elbow", "grid", "behind"):
        v = np.array([r[key] for r in rows if key in r])
        if len(v):
            res[key] = {"median": round(float(np.median(v)), 1), "p75": round(float(np.percentile(v, 75)), 1),
                        "p90": round(float(np.percentile(v, 90)), 1), "n": len(v)}
    by = {}
    for shape in STRAIGHT:
        v = np.array([r["grid"] for r in rows if r["shape"] == shape])
        if len(v) >= 5:
            by[shape] = [round(float(np.median(v)), 1), len(v)]
    res["grid by shape (median, n)"] = by
    return res


def main() -> None:
    if sys.argv[1] == "calibrate":
        print(json.dumps(calibrate(sys.argv[2], sys.argv[3:]), ensure_ascii=False))
    elif sys.argv[1] == "check":
        S = session(sys.argv[3], sys.argv[2])
        rows = check(S, int(sys.argv[4]) - 1)
        for r in rows:
            print(json.dumps(r, ensure_ascii=False))
        print(f"{len(rows)} arm-counts break a tip")


if __name__ == "__main__":
    main()
