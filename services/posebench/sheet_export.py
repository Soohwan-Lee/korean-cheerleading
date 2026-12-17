"""Export a part-aware 8-count cheer sheet (`kc-sheet-v1`) for the studio web app.

Loads a posebench window (reusing `<work_root>/notation/<wid>_canon.json` when present, else decoding every
member with `cheer_canon.decode_member`), computes part-aware references and arm relations via `canon_eval`,
adds per-count normalised 2D bounding boxes, and writes `$KC_MEDIA_ROOT/library/<video_id>/sheet.json`.

usage: uv run python sheet_export.py <window_id> [--ref N]
"""

from __future__ import annotations

import argparse
import json
import re
from collections import Counter

import numpy as np

from canon_eval import (
    excluded_count_mask,
    is_excluded_count,
    kind,
    outside_part_assignments,
    part_references,
    relation,
)
from cheer_canon import count_phases, decode_member
from clips import media_root, work_root
from formation_check import analyze_session, video_id_from_window
from leg_eval import LEG_VERSION, apply_level_parts, decode_member_legs, grade_leg, leg_references, load_role_exempt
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
    if raw_rel == "near (one grid step)":
        return "near"
    return "off"


def sort_member_ids(member_ids: list[str]) -> list[str]:
    return sorted(member_ids, key=lambda x: (0, int(x)) if x.isdigit() else (1, x))


def build_sheet_formation(
    wid: str,
    S: dict,
    width: int,
    height: int,
    member_ids: list[str],
    exclude_bars: set[int] | None = None,
) -> dict[str, dict] | None:
    """Compute optional per-bar floor formation symmetry & positions when floor homography exists."""
    vid = video_id_from_window(wid)
    analysis_path = media_root() / "library" / vid / "analysis.json"
    if not analysis_path.exists():
        return None
    try:
        report = analyze_session(wid, S, float(width), float(height), analysis_path, exclude_bars=exclude_bars)
    except ValueError:
        return None

    allowed = set(member_ids)
    out: dict[str, dict] = {}
    for b in report["bars"]:
        raw_verdict = b["verdict"]
        if raw_verdict == "insufficient_data" or b["centre_x_m"] is None:
            continue
        moving = bool(b["moving"])
        missing = b["missing_members"]
        wo = b["worst_offender"]
        emit_broken = (
            raw_verdict == "broken_symmetry"
            and not moving
            and len(missing) == 0
            and wo is not None
            and float(wo["offset_m"]) >= FORMATION_BROKEN_MIN_M
        )
        if raw_verdict == "asymmetric":
            verdict = "asymmetric"
        elif emit_broken:
            verdict = "broken"
        else:
            verdict = "symmetric"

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
    return out or None


def export_sheet(wid: str, ref_override: int | None = None) -> tuple[dict, str, list[int], int]:
    row = source_row(wid)
    audio_path = str(media_root() / row["audio"].replace("\\", "/"))
    S = load_session(wid, row["model"], audio_path, row["members"])
    S["model"] = row["model"]
    tr = json.loads((S["d"] / "tracks.json").read_text(encoding="utf-8"))
    width, height = int(tr["size"][0]), int(tr["size"][1])
    fps_val = float(S["fps"])
    fps: int | float = int(fps_val) if fps_val.is_integer() else fps_val

    cur_active = list(S.get("active_range", (0, len(S["t"]))))
    canon_path = work_root() / "notation" / f"{wid}_canon.json"
    doc = None
    if canon_path.exists():
        cand = json.loads(canon_path.read_text(encoding="utf-8"))
        cache_trim = cand.get("trim")
        if isinstance(cache_trim, dict) and "active_range" in cache_trim:
            cache_ok = list(cache_trim["active_range"]) == cur_active
        else:
            has_phase = any(
                is_excluded_count(rec)
                for cs in cand.get("members", {}).values()
                for rec in cs
            )
            cache_ok = (cur_active == [0, len(S["t"])]) and not has_phase
        if cache_ok:
            doc = cand
            source_kind = f"cached ({canon_path.name})"
    if doc is None:
        doc = {"window": wid, "members": {str(m + 1): decode_member(S, m)["counts"] for m in range(S["M"])}}
        source_kind = "decoded"

    members_counts: dict[str, list[dict]] = doc["members"]
    member_ids = sort_member_ids(list(members_counts.keys()))
    ref_num = ref_override if ref_override is not None else row["ref"]
    ref_key = str(ref_num) if ref_num is not None else None

    n_counts = min(len(v) for v in members_counts.values()) if members_counts else 0
    base_counts = members_counts[member_ids[0]][:n_counts] if member_ids else []
    # Authoritatively derive entrance/exit phases from the current session's active_range so a
    # cache can never disagree with KC_TRIM_EDGES, and promote >=50%-excluded bars to whole-bar
    # exclusion BEFORE computing part references, grading, and formation analysis.
    if base_counts and all("fi" in c for c in base_counts):
        phases: list[str | None] = count_phases(S, base_counts)
    else:
        phases = [c.get("phase") if is_excluded_count(c) else None for c in base_counts]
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

    part_refs, found_parts = part_references(eval_members, ref_key)
    k2 = stitch_2d_keypoints(S, row["model"])

    # Fill per-count leg classes on eval_members if the cached _canon.json predates the current leg_v.
    for m_id in member_ids:
        recs = eval_members[m_id]
        if recs and not all(r.get("leg_v") == LEG_VERSION for r in recs):
            m_idx = int(m_id) - 1 if m_id.isdigit() else -1
            if 0 <= m_idx < S["M"]:
                legs = decode_member_legs(S, m_idx, recs, k2=k2, height=float(height))
                for rec, lg in zip(recs, legs, strict=True):
                    rec["leg"] = lg["leg"]
                    rec["leg_conf"] = lg["leg_conf"]
                    rec["leg_low_peak"] = lg["leg_low_peak"]
                    rec["leg_v"] = lg["leg_v"]
    excl_mask, _ = excluded_count_mask(eval_members)
    outside = outside_part_assignments(eval_members, found_parts, excl_mask)
    leg_refs = leg_references(eval_members, found_parts, excl_mask, outside_part=outside)
    role_exempt = load_role_exempt(wid)

    rel_counts: dict[str, Counter] = {m_id: Counter() for m_id in member_ids}
    counts_out: list[dict] = []
    raw_leg_grades: dict[str, list[str]] = {m_id: [] for m_id in member_ids}
    raw_legs: dict[str, list[str | None]] = {m_id: [] for m_id in member_ids}
    raw_ref_legs: dict[str, list[str | None]] = {m_id: [] for m_id in member_ids}
    raw_arm_ok: dict[str, list[bool]] = {m_id: [] for m_id in member_ids}

    for i in range(n_counts):
        base = base_counts[i]
        base_fi = base.get("fi")
        # S["t"] starts at tracks.json frames[0]["t"], which prep.sample_frames writes in source-video seconds.
        t_sec = round(float(S["t"][base_fi]), 3) if base_fi is not None and 0 <= base_fi < len(S["t"]) else round(float(base["t"]), 3)
        phase = phases[i]
        is_edge = phase in ("entrance", "exit")
        cells: dict[str, dict] = {}
        for m_id in member_ids:
            rec = eval_members[m_id][i]
            ref = part_refs[m_id][i]
            rels: dict[str, str | None] = {}
            for side in "LR":
                mine = rec[side]
                r_shape = ref[side]
                if is_edge or r_shape is None or kind(mine) == "none":
                    rels[side] = None
                else:
                    mapped = map_relation(relation(mine, r_shape))
                    rels[side] = mapped
                    rel_counts[m_id][mapped] += 1
            m_fi = rec.get("fi", base_fi)
            m_idx = int(m_id) - 1 if m_id.isdigit() else -1
            if 0 <= m_idx < S["M"] and m_fi is not None and 0 <= m_fi < len(k2):
                box = keypoint_box(k2[m_fi, m_idx], width, height)
            else:
                box = None
            m_leg = None if is_edge else rec.get("leg")
            r_leg = None if is_edge else leg_refs[m_id][i]
            l_grade = "none" if is_edge else grade_leg(m_leg, rec.get("leg_conf"), r_leg, rec.get("leg_low_peak"))
            raw_leg_grades[m_id].append(l_grade)
            raw_legs[m_id].append(m_leg)
            raw_ref_legs[m_id].append(r_leg)
            arm_vals = [rels[s] for s in "LR" if rels[s] is not None]
            raw_arm_ok[m_id].append((not is_edge) and bool(arm_vals) and all(v in ("match", "near") for v in arm_vals))
            cell: dict = {
                "L": rec["L"],
                "R": rec["R"],
                "refL": None if is_edge else ref["L"],
                "refR": None if is_edge else ref["R"],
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

    # Reclassify intentional centre/mirror-pair/roleExempt level differences from "off" -> "level".
    adj_leg_grades = apply_level_parts(
        member_ids, raw_leg_grades, raw_legs, raw_ref_legs, raw_arm_ok, role_exempt=role_exempt
    )
    for i, cnt_entry in enumerate(counts_out):
        if cnt_entry.get("phase") in ("entrance", "exit"):
            continue
        for m_id in member_ids:
            cnt_entry["cells"][m_id]["legGrade"] = adj_leg_grades[m_id][i]

    parts_out = {str(bar): found_parts[bar] for bar in sorted(found_parts) if bar not in full_excluded_bars}
    summary_out: dict[str, dict] = {}
    for m_id in member_ids:
        c = rel_counts[m_id]
        judged = sum(c.values())
        summary_out[m_id] = {
            "judged": judged,
            "match": round(c["match"] / max(judged, 1), 3),
            "matchOrNear": round((c["match"] + c["near"]) / max(judged, 1), 3),
        }

    formation_out = build_sheet_formation(wid, S, width, height, member_ids, exclude_bars=full_excluded_bars)
    sheet = {
        "schema": SCHEMA,
        "window": wid,
        "fps": fps,
        "refMember": ref_key,
        "video": {"width": width, "height": height},
        "members": member_ids,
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
        print(f"  formation: {len(f_vals)} bars (symmetric={f_sym}, broken={f_brk}, asymmetric={f_asym})")
    print(f"  tracklet cuts: {n_cuts}, duplicate frames per member: {dup_frames} (total {sum(dup_frames)})")
    for m_id in sheet["members"]:
        s = sheet["summary"][m_id]
        print(f"  member {m_id}: judged={s['judged']}, match={s['match']}, matchOrNear={s['matchOrNear']}")
    print("->", out_path)


if __name__ == "__main__":
    main()
