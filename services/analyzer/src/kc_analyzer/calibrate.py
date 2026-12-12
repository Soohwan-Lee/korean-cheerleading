"""Arm-angle noise-floor report (A3): run the judgements with different noise-reduction options on
clips where every member does the same move (skilled unison, e.g. 정모션) and report the leave-one-out
arm error distribution. Errors there are measurement/perspective noise (plus small real differences), so
their distribution is the floor below which a grade threshold cannot be meaningful."""
from __future__ import annotations

import numpy as np

from . import library
from .analyze import Options, analyze
from .pipeline import load_for_analysis

_B = dict(smooth=False, conf_weight=False, hold_only=False, yaw_norm=False, cluster_arms=False, auto_exempt=False)
VARIANTS: list[tuple[str, dict]] = [
    ("baseline (pre-A3)", _B),
    ("+ smoothing (SG 5/2)", {**_B, "smooth": True}),
    ("+ confidence weights", {**_B, "smooth": True, "conf_weight": True}),
    ("+ yaw normalisation", {**_B, "smooth": True, "conf_weight": True, "yaw_norm": True}),
    ("+ hold-only (wrist < 1.0 torso/s)", {**_B, "smooth": True, "conf_weight": True, "yaw_norm": True, "hold_only": True}),
    ("+ arms-only clustering", {**_B, "smooth": True, "conf_weight": True, "yaw_norm": True, "hold_only": True, "cluster_arms": True}),
    ("+ confirmed role-exempt = final", {**_B, "smooth": True, "conf_weight": True, "yaw_norm": True, "hold_only": True, "cluster_arms": True, "auto_exempt": True}),
]


def run_variant(loaded, opts: dict, exempt: tuple = ()) -> list[dict]:
    series, beats, counts, bpm, src = loaded
    rows: list[dict] = []
    if not opts.get("auto_exempt"):
        exempt = ()  # only the final variant applies the user-confirmed exemptions
    analyze(series, beats, counts, src, None, None, bpm, options=Options(**{**opts, "exempt": tuple(exempt)}), collect=rows)
    return rows


def summarize_rows(rows: list[dict], hold_population: bool) -> dict:
    sel = [r for r in rows if r["arm"] is not None and r["group"] >= 3 and (r["hold"] or not hold_population)]
    v = np.array([r["arm"] for r in sel]) if sel else np.array([])
    if len(v) == 0:
        return {"n": 0}
    # per-window consensus: the median member error of each window. Where roles/groups genuinely differ a few
    # members are far from the mean; the window median is the part explained by noise + small real differences.
    byw: dict[float, list[float]] = {}
    for r in sel:
        byw.setdefault(r["t0"], []).append(r["arm"])
    wm = np.array([np.median(x) for x in byw.values() if len(x) >= 3])
    return {"nw": int(len(wm)), "w50": float(np.percentile(wm, 50)) if len(wm) else float("nan"),
            "w75": float(np.percentile(wm, 75)) if len(wm) else float("nan"),
            "w90": float(np.percentile(wm, 90)) if len(wm) else float("nan"),
            "n": int(len(v)), "p25": float(np.percentile(v, 25)), "p50": float(np.percentile(v, 50)),
            "p75": float(np.percentile(v, 75)), "p90": float(np.percentile(v, 90)), "p99": float(np.percentile(v, 99)),
            "gt60": float(np.mean(v > 60))}


def report(clip_ids: list[str], variants=VARIANTS) -> tuple[str, dict]:
    out: dict = {}
    lines = ["| clip | variant | n member-windows | member median | p90 | p99 | >60 deg | n windows | window-median p50 | p75 | p90 |", "|---|---|---|---|---|---|---|---|---|---|---|"]
    for cid in clip_ids:
        loaded = load_for_analysis(cid)
        ov = library.load_ids(library.clip_dir(cid)) or {}
        confirmed = tuple(m for m in ov.get("roleExempt", []) or [] if m in loaded[0].ids)
        for name, opts in variants:
            rows = run_variant(loaded, opts, confirmed)
            # population restricted to windows where the member has hold samples, so rows are comparable
            st = summarize_rows(rows, hold_population=True)
            out[(cid, name)] = st
            if st["n"]:
                lines.append(f"| {cid} | {name} | {st['n']} | {st['p50']:.1f} | {st['p90']:.1f} | {st['p99']:.1f} | {100 * st['gt60']:.1f}% | "
                             f"{st['nw']} | {st['w50']:.1f} | {st['w75']:.1f} | {st['w90']:.1f} |")
            else:
                lines.append(f"| {cid} | {name} | 0 | | | | | | | | |")
    return "\n".join(lines), out
