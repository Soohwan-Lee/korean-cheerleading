"""Export a part-aware 8-count cheer sheet (`kc-sheet-v1`) for the studio web app.

Loads a posebench window (reusing `<work_root>/notation/<wid>_canon.json` when present, else decoding every
member with `cheer_canon.decode_member`), computes part-aware references and arm relations via `canon_eval`,
adds per-count normalised 2D bounding boxes, and writes `$KC_MEDIA_ROOT/library/<video_id>/sheet.json`.

usage: uv run python sheet_export.py <window_id> [--ref N]
"""

from __future__ import annotations

import argparse
import json
import math
import re
from collections import Counter
from pathlib import Path
from wave import find_waves

import numpy as np

from canon_eval import (
    LEVEL_ARM_OK,
    NEAR_RELATIONS,
    excluded_count_mask,
    is_unsure_arm,
    kind,
    load_canon_doc,
    outside_part_assignments,
    part_references,
    relation,
)
from cheer_canon import CANON_VERSION, count_phases
from clips import load_role_exempt, media_root
from formation_check import analyze_session, bar_symmetry_slots, video_id_from_window
from leg_eval import apply_level_parts, grade_leg, leg_references, resolve_count_fi
from notation import source_row
from pilot_eval import load_session

SCHEMA = "kc-sheet-v1"
BOX_PAD = 0.15
FORMATION_BROKEN_MIN_M = 0.40  # guardrail: only emit verdict="broken" when not moving, nobody missing, offset >= 0.4 m


def stitch_2d_keypoints(S: dict, model: str) -> np.ndarray:
    """Member-stitched 2D keypoints `(F, M, K, 3)` aligned with `S['member_pieces']` / `S['member_cols']`."""
    kp_raw = np.load(S["d"] / f"pose_{model}.npz")["kp"]
    pieces = S.get("member_pieces")
    if pieces is not None:
        from track_split import stitch_member_array
        return stitch_member_array(kp_raw, pieces)
    k2 = np.full((kp_raw.shape[0], S["M"], kp_raw.shape[2], 3), np.nan, np.float32)
    for m, cols in enumerate(S["member_cols"]):
        for c in cols:
            has = ~np.isnan(kp_raw[:, c, 0, 0])
            k2[has, m] = kp_raw[has, c]
    return k2


def keypoint_box(kp_frame: np.ndarray, width: float, height: float, pad: float = BOX_PAD) -> list[float] | None:
    """Normalised `[x0, y0, x1, y1]` in `[0, 1]` from valid 2D keypoints at one frame, padded on each side."""
    ok = np.isfinite(kp_frame[:, 0]) & np.isfinite(kp_frame[:, 1]) & (kp_frame[:, 2] > 0)
    if not ok.any():
        return None
    pts = kp_frame[ok, :2]
    x0, y0 = float(pts[:, 0].min()), float(pts[:, 1].min())
    x1, y1 = float(pts[:, 0].max()), float(pts[:, 1].max())
    px = (x1 - x0) * pad
    py = (y1 - y0) * pad
    nx0 = max(0.0, min(1.0, (x0 - px) / width))
    ny0 = max(0.0, min(1.0, (y0 - py) / height))
    nx1 = max(0.0, min(1.0, (x1 + px) / width))
    ny1 = max(0.0, min(1.0, (y1 + py) / height))
    if nx1 <= nx0 or ny1 <= ny0:
        return None
    return [round(nx0, 4), round(ny0, 4), round(nx1, 4), round(ny1, 4)]


def map_relation(raw_rel: str) -> str:
    if raw_rel == "match":
        return "match"
    if raw_rel in NEAR_RELATIONS:
        return "near"
    return "off"


def sort_member_ids(member_ids: list[str]) -> list[str]:
    return sorted(member_ids, key=lambda x: (0, int(x)) if x.isdigit() else (1, x))


def build_sheet_waves(
    S: dict,
    member_ids: list[str],
    exclude_bars: set[int] | None = None,
    valid_bars: set[int] | None = None,
    role_exempt: set[str] | None = None,
) -> list[dict]:
    """Run `wave.find_waves(S, role_exempt=...)` and format detected waves for `kc-sheet-v1`."""
    exempt = {str(m) for m in (role_exempt or ())}
    allowed = set(member_ids) - exempt
    excluded = exclude_bars or set()
    waves: list[dict] = []
    for rec in find_waves(S, role_exempt=exempt):
        if not rec.get("wave"):
            continue
        bar = int(rec["bar"])
        if bar in excluded or (valid_bars is not None and bar not in valid_bars):
            continue
        order = [str(m) for m in rec["order"] if str(m) in allowed]
        if len(order) < 3:
            continue
        step = round(float(rec["step_beats"]), 2)
        if step == 0.0:
            continue
        direction = "left_to_right" if step > 0 else "right_to_left"
        raw_off = rec.get("off_beats") or {}
        off_beats: dict[str, float] = {}
        for m_id in order:
            if m_id in raw_off:
                val = round(float(raw_off[m_id]), 2)
                off_beats[m_id] = 0.0 if val == 0.0 else val
        if len(off_beats) != len(order):
            continue
        waves.append(
            {
                "bar": bar,
                "direction": direction,
                "stepBeats": step,
                "order": order,
                "offBeats": off_beats,
            }
        )
    waves.sort(key=lambda w: w["bar"])
    return waves


def classify_sheet_formation_verdict(
    raw_verdict: str,
    *,
    moving: bool,
    missing: list | tuple,
    worst_offender: dict | None,
    unpaired: list | tuple = (),
) -> str:
    """Map raw `formation_check` bar verdict to `kc-sheet-v1` verdict.

    Never promotes an occluded/moving `broken_symmetry` bar, a `symmetric` bar whose missing members
    leave a visible dancer without a mirror partner (excused unpaired), a NaN/missing offset, or an
    unexpected raw verdict to `"symmetric"`; emits `"unknown"` instead so the studio stays neutral.
    """
    if raw_verdict == "asymmetric":
        return "asymmetric"
    if raw_verdict == "symmetric":
        if len(missing) > 0 and len(unpaired) > 0:
            return "unknown"
        return "symmetric"
    if raw_verdict == "broken_symmetry":
        if moving or len(missing) > 0:
            return "unknown"
        if not isinstance(worst_offender, dict) or worst_offender.get("offset_m") is None:
            return "unknown"
        try:
            offset_m = float(worst_offender["offset_m"])
        except (TypeError, ValueError):
            return "unknown"
        if not math.isfinite(offset_m):
            return "unknown"
        if offset_m >= FORMATION_BROKEN_MIN_M:
            return "broken"
        # Tolerance decision: nobody is missing and the bar is not moving, and the finite worst
        # offset is below FORMATION_BROKEN_MIN_M, so keep "symmetric" as inside tolerance.
        return "symmetric"
    return "unknown"


def build_sheet_formation(
    wid: str,
    S: dict,
    width: int,
    height: int,
    member_ids: list[str],
    exclude_bars: set[int] | None = None,
    role_exempt: set[str] | None = None,
    *,
    k2: np.ndarray | None = None,
    member_legs: dict[str, list[dict]] | None = None,
) -> tuple[dict[str, dict] | None, dict[int, tuple[set[str], list[tuple[str, str]]]] | None]:
    """Compute optional per-bar floor formation symmetry & positions when floor homography exists."""
    vid = video_id_from_window(wid)
    analysis_path = media_root() / "library" / vid / "analysis.json"
    if not analysis_path.exists():
        return None, None
    try:
        report = analyze_session(
            wid,
            S,
            float(width),
            float(height),
            analysis_path,
            exclude_bars=exclude_bars,
            role_exempt=role_exempt,
            k2=k2,
            member_legs=member_legs,
        )
    except ValueError:
        return None, None

    allowed = set(member_ids)
    out: dict[str, dict] = {}
    for b in report["bars"]:
        raw_verdict = b["verdict"]
        if raw_verdict == "insufficient_data" or b["centre_x_m"] is None:
            continue
        moving = bool(b["moving"])
        missing = b["missing_members"]
        wo = b["worst_offender"]
        verdict = classify_sheet_formation_verdict(
            raw_verdict,
            moving=moving,
            missing=missing,
            worst_offender=wo,
            unpaired=b.get("unpaired") or (),
        )

        rows: list[list[str]] = []
        positions: dict[str, list[float]] = {}
        for r in b["rows"]:
            row_ids: list[str] = []
            for m in r["members"]:
                mid = str(m["id"])
                if mid not in allowed:
                    continue
                row_ids.append(mid)
                positions[mid] = [round(float(m["x_m"]), 2), round(float(m["y_m"]), 2)]
            if row_ids:
                rows.append(row_ids)

        entry: dict = {
            "verdict": verdict,
            "moving": moving,
            "rows": rows,
            "centreX": round(float(b["centre_x_m"]), 2),
            "positions": positions,
        }
        if verdict == "broken" and wo is not None:
            partner_id = str(wo["partner"]) if wo["partner"] is not None else None
            entry["worstOffender"] = {
                "member": str(wo["member"]),
                "partner": partner_id if partner_id in allowed else None,
                "axis": wo["axis"],
                "direction": wo["direction"],
                "metres": round(float(wo["offset_m"]), 2),
                "ambiguous": bool(wo["blame_ambiguous"]),
            }
        out[str(b["bar"])] = entry
    return (out or None), (bar_symmetry_slots(report) or None)


def export_sheet(
    wid: str,
    ref_override: int | None = None,
    *,
    canon_path: Path | None = None,
    roles_file: Path | None = None,
) -> tuple[dict, str, list[int], int]:
    row = source_row(wid)
    audio_path = str(media_root() / row["audio"].replace("\\", "/"))
    S = load_session(wid, row["model"], audio_path, row["members"])
    S["model"] = row["model"]
    tr = json.loads((S["d"] / "tracks.json").read_text(encoding="utf-8"))
    width, height = int(tr["size"][0]), int(tr["size"][1])
    fps_val = float(S["fps"])
    fps: int | float = int(fps_val) if fps_val.is_integer() else fps_val

    k2 = stitch_2d_keypoints(S, row["model"])
    doc, source_kind = load_canon_doc(
        wid, S, canon_path=canon_path, k2=k2, height=float(height), roles_file=roles_file
    )

    members_counts: dict[str, list[dict]] = doc["members"]
    member_ids = sort_member_ids(list(members_counts.keys()))
    role_exempt = load_role_exempt(wid, roles_file=roles_file)
    ref_num = ref_override if ref_override is not None else row["ref"]
    ref_key = str(ref_num) if ref_num is not None else None
    if ref_key in role_exempt:
        ref_key = None

    n_counts = min(len(v) for v in members_counts.values()) if members_counts else 0
    base_counts = members_counts[member_ids[0]][:n_counts] if member_ids else []
    # Authoritatively derive entrance/exit phases from the current session's active_range so a
    # cache can never disagree with KC_TRIM_EDGES, and promote >=50%-excluded bars to whole-bar
    # exclusion BEFORE computing part references, grading, and formation analysis.
    phases: list[str | None] = count_phases(S, base_counts) if base_counts else []
    bar_idx: dict[int, list[int]] = {}
    for i, c in enumerate(base_counts):
        bar_idx.setdefault(int(c["bar"]), []).append(i)
    full_excluded_bars: set[int] = set()
    for b, idx in bar_idx.items():
        ent = sum(phases[i] == "entrance" for i in idx)
        ext = sum(phases[i] == "exit" for i in idx)
        if (ent + ext) * 2 >= len(idx):
            full_excluded_bars.add(b)
            bar_phase = "entrance" if ent >= ext else "exit"
            for i in idx:
                phases[i] = bar_phase

    # Build phase-aligned member records so part_references() excludes whole entrance/exit bars.
    eval_members: dict[str, list[dict]] = {}
    for m_id in member_ids:
        recs: list[dict] = []
        for i in range(n_counts):
            rec = dict(members_counts[m_id][i])
            if phases[i] in ("entrance", "exit"):
                rec["phase"] = phases[i]
            else:
                rec.pop("phase", None)
            recs.append(rec)
        eval_members[m_id] = recs

    part_refs, found_parts = part_references(eval_members, ref_key, role_exempt=role_exempt)
    waves_out = build_sheet_waves(
        S,
        member_ids,
        exclude_bars=full_excluded_bars,
        valid_bars=set(bar_idx.keys()),
        role_exempt=role_exempt,
    )
    wave_bars = {w["bar"] for w in waves_out}
    for wb in wave_bars:
        found_parts.pop(wb, None)
    excl_mask, _ = excluded_count_mask(eval_members)
    outside = outside_part_assignments(eval_members, found_parts, excl_mask, role_exempt=role_exempt)
    leg_refs = leg_references(eval_members, found_parts, excl_mask, outside_part=outside, role_exempt=role_exempt)

    rel_counts: dict[str, Counter] = {m_id: Counter() for m_id in member_ids}
    unsure_counts: dict[str, int] = {m_id: 0 for m_id in member_ids}
    counts_out: list[dict] = []
    raw_leg_grades: dict[str, list[str]] = {m_id: [] for m_id in member_ids}
    raw_legs: dict[str, list[str | None]] = {m_id: [] for m_id in member_ids}
    raw_ref_legs: dict[str, list[str | None]] = {m_id: [] for m_id in member_ids}
    raw_arm_ok: dict[str, list[bool]] = {m_id: [] for m_id in member_ids}
    t_arr = np.asarray(S["t"], dtype=float)

    for i in range(n_counts):
        base = base_counts[i]
        base_fi = resolve_count_fi(S, base, t_arr=t_arr)
        # S["t"] starts at tracks.json frames[0]["t"], which prep.sample_frames writes in source-video seconds.
        t_sec = round(float(S["t"][base_fi]), 3) if base_fi is not None and 0 <= base_fi < len(S["t"]) else round(float(base["t"]), 3)
        phase = phases[i]
        is_edge = phase in ("entrance", "exit")
        is_wave = (not is_edge) and (int(base["bar"]) in wave_bars)
        cells: dict[str, dict] = {}
        for m_id in member_ids:
            is_exempt = m_id in role_exempt
            rec = eval_members[m_id][i]
            ref = part_refs[m_id][i]
            rels: dict[str, str | None] = {}
            level_ok: list[bool] = []
            # Wave bars run at fractional-beat delays (e.g. +1.23 beats on clip-36 bar 19, -0.83 beats on
            # clip-100 bar 32), whereas `sheet.counts` only samples integer counts (1..8). Re-grading on a
            # rounded-count shifted consensus mis-samples continuous arm motion between beats and introduces
            # false `off` cells (including on the wave starter), while `wave.py` already evaluates continuous
            # per-member wave timing at frame resolution (`waves[].offBeats`). Leave wave-bar arm cells neutral
            # (`rel=None`, `ref=None`, excluded from `judged` and `unsure`) so dancers are never marked `off`
            # for not moving in unison during a wave.
            for side in "LR":
                mine = rec[side]
                r_shape = ref[side]
                if is_edge or is_exempt or is_wave or r_shape is None or kind(mine) == "none":
                    rels[side] = None
                else:
                    raw_rel = relation(mine, r_shape)
                    level_ok.append(raw_rel in LEVEL_ARM_OK)
                    if is_unsure_arm(rec, side, r_shape, raw_rel):
                        rels[side] = None
                        unsure_counts[m_id] += 1
                    else:
                        mapped = map_relation(raw_rel)
                        rels[side] = mapped
                        rel_counts[m_id][mapped] += 1
            m_fi = resolve_count_fi(S, rec, t_arr=t_arr) if "fi" in rec else base_fi
            m_idx = int(m_id) - 1 if m_id.isdigit() else -1
            if 0 <= m_idx < S["M"] and m_fi is not None and 0 <= m_fi < len(k2):
                box = keypoint_box(k2[m_fi, m_idx], width, height)
            else:
                box = None
            m_leg = None if is_edge else rec.get("leg")
            r_leg = None if (is_edge or is_exempt or is_wave) else leg_refs[m_id][i]
            l_grade = "none" if (is_edge or is_exempt or is_wave) else grade_leg(m_leg, rec.get("leg_conf"), r_leg, rec.get("leg_low_peak"))
            raw_leg_grades[m_id].append(l_grade)
            raw_legs[m_id].append(m_leg)
            raw_ref_legs[m_id].append(r_leg)
            raw_arm_ok[m_id].append((not is_edge) and (not is_exempt) and (not is_wave) and bool(level_ok) and all(level_ok))
            cell: dict = {
                "L": rec["L"],
                "R": rec["R"],
                "refL": None if (is_edge or is_exempt or is_wave) else ref["L"],
                "refR": None if (is_edge or is_exempt or is_wave) else ref["R"],
                "relL": rels["L"],
                "relR": rels["R"],
                "box": box,
                "leg": m_leg,
                "refLeg": r_leg,
                "legGrade": l_grade,
            }
            src = rec.get("src") or {}
            if not is_edge:
                if src.get("L") == "2d":
                    cell["inferL"] = True
                if src.get("R") == "2d":
                    cell["inferR"] = True
            cells[m_id] = cell
        cnt_entry: dict = {"t": t_sec, "bar": int(base["bar"]), "count": int(base["count"]), "cells": cells}
        if is_edge:
            cnt_entry["phase"] = phase
        counts_out.append(cnt_entry)

    formation_out, formation_slots = build_sheet_formation(
        wid,
        S,
        width,
        height,
        member_ids,
        exclude_bars=full_excluded_bars,
        role_exempt=role_exempt,
        k2=k2,
        member_legs=eval_members,
    )
    # Reclassify intentional centre/mirror-pair level differences from "off" -> "level"; exempt stays "none".
    count_bars = [int(c["bar"]) for c in base_counts]
    adj_leg_grades = apply_level_parts(
        member_ids,
        raw_leg_grades,
        raw_legs,
        raw_ref_legs,
        raw_arm_ok,
        role_exempt=role_exempt,
        bar_slots=formation_slots,
        count_bars=count_bars,
    )
    for i, cnt_entry in enumerate(counts_out):
        if cnt_entry.get("phase") in ("entrance", "exit") or cnt_entry["bar"] in wave_bars:
            continue
        for m_id in member_ids:
            cnt_entry["cells"][m_id]["legGrade"] = adj_leg_grades[m_id][i]

    parts_out = {
        str(bar): found_parts[bar]
        for bar in sorted(found_parts)
        if bar not in full_excluded_bars and bar not in wave_bars
    }
    summary_out: dict[str, dict] = {}
    for m_id in member_ids:
        if m_id in role_exempt:
            continue
        c = rel_counts[m_id]
        judged = sum(c.values())
        if judged == 0:
            continue  # 0 judged arms: omit from summary so studio shows "—" / no score, never "0%"
        summary_out[m_id] = {
            "judged": judged,
            "match": round(c["match"] / judged, 3),
            "matchOrNear": round((c["match"] + c["near"]) / judged, 3),
            "unsure": unsure_counts[m_id],
        }

    members_out: list[str | dict] = [
        {"id": m_id, "roleExempt": True} if m_id in role_exempt else m_id
        for m_id in member_ids
    ]
    sheet = {
        "schema": SCHEMA,
        "window": wid,
        "canonVersion": CANON_VERSION,
        "fps": fps,
        "refMember": ref_key,
        "video": {"width": width, "height": height},
        "members": members_out,
        "counts": counts_out,
        "parts": parts_out,
        "summary": summary_out,
    }
    trim_s = round(float(S.get("trim_start_s", 0.0)), 2)
    trim_e = round(float(S.get("trim_end_s", 0.0)), 2)
    if trim_s > 0.0 or trim_e > 0.0:
        sheet["trim"] = {"startSec": trim_s, "endSec": trim_e}
    if formation_out is not None:
        sheet["formation"] = formation_out
    if waves_out:
        sheet["waves"] = waves_out
    return sheet, source_kind, S["dup_frames"], len(S.get("track_cuts", []))


def main() -> None:
    ap = argparse.ArgumentParser(description="Export a part-aware 8-count sheet (kc-sheet-v1) for the web app.")
    ap.add_argument("wid", help="posebench window id (e.g. <video_id>_002-094_f30)")
    ap.add_argument("--ref", type=int, default=None, help="1-based reference member id (default: sources.tsv ref)")
    args = ap.parse_args()

    sheet, source_kind, dup_frames, n_cuts = export_sheet(args.wid, args.ref)
    # YouTube ids may contain "_" themselves: strip the window suffix (_SSS-EEE, optional _fNN) instead
    video_id = re.sub(r"_\d+-\d+(?:_f\d+(?:\.\d+)?)?$", "", args.wid)
    out_path = media_root() / "library" / video_id / "sheet.json"
    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_text(json.dumps(sheet, ensure_ascii=False), encoding="utf-8")

    bars_with_parts = sorted(sheet["parts"].keys(), key=int)
    print(f"{args.wid} ({source_kind}): {len(sheet['counts'])} counts, {len(sheet['members'])} members, parts on bars {bars_with_parts}")
    if "formation" in sheet:
        f_vals = list(sheet["formation"].values())
        f_sym = sum(v["verdict"] == "symmetric" for v in f_vals)
        f_brk = sum(v["verdict"] == "broken" for v in f_vals)
        f_asym = sum(v["verdict"] == "asymmetric" for v in f_vals)
        f_unk = sum(v["verdict"] == "unknown" for v in f_vals)
        print(f"  formation: {len(f_vals)} bars (symmetric={f_sym}, broken={f_brk}, asymmetric={f_asym}, unknown={f_unk})")
    if "waves" in sheet:
        w_desc = ", ".join(f"bar {w['bar']}:{w['direction']}({w['stepBeats']:+.2f}b)" for w in sheet["waves"])
        print(f"  waves: {len(sheet['waves'])} bars ({w_desc})")
    print(f"  tracklet cuts: {n_cuts}, duplicate frames per member: {dup_frames} (total {sum(dup_frames)})")
    for entry in sheet["members"]:
        m_id = entry["id"] if isinstance(entry, dict) else str(entry)
        if isinstance(entry, dict) and entry.get("roleExempt") is True:
            print(f"  member {m_id}: role-exempt (not graded)")
        else:
            s = sheet["summary"].get(m_id)
            if s is None:
                print(f"  member {m_id}: judged=0 (no score)")
            else:
                print(f"  member {m_id}: judged={s['judged']}, unsure={s.get('unsure', 0)}, match={s['match']}, matchOrNear={s['matchOrNear']}")
    print("->", out_path)


if __name__ == "__main__":
    main()
