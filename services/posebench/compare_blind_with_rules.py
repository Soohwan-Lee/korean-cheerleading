"""Stage 3 Pass 2: Compare sealed blind visual judgments against rule outputs (team_sync + standard_form)
and render zoomed 2D/3D skeleton overlay crops for every disagreement so each can be audited by eye.

usage:
  $env:KC_MEDIA_ROOT="$env:USERPROFILE\\Desktop\\github\\KC-local"
  uv --project services/posebench run python -u services/posebench/compare_blind_with_rules.py
"""

from __future__ import annotations

import hashlib
import json
from collections import Counter
from pathlib import Path

import cv2
import numpy as np

from clips import media_root, work_root
from motion_units import foot_tracks, step_in_count
from moves import load_sources
from pilot_eval import evaluate, load_session, members_from_tracks
from standard_form import grade_hold_standard

ALIASES = ["clip-36", "clip-37", "clip-100", "clip-101"]
ALIAS_TO_IDX = {a: i for i, a in enumerate(ALIASES)}
BONES = [(5, 7), (7, 9), (6, 8), (8, 10), (5, 6), (11, 12), (5, 11), (6, 12), (11, 13), (13, 15), (12, 14), (14, 16)]


def render_crop_overlay(d: Path, fi: int, k2_m: np.ndarray, title: str, subtitle: str) -> np.ndarray:
    img = cv2.imread(str(d / "frames" / f"{fi:06d}.jpg"))
    H, W = img.shape[:2]
    # Draw 2D projected pose skeleton (L cyan, R orange)
    for a, b in BONES:
        if np.isnan(k2_m[[a, b], :2]).any():
            continue
        pa, pb = tuple(k2_m[a, :2].astype(int)), tuple(k2_m[b, :2].astype(int))
        col = (240, 200, 40) if a in (5, 7, 11, 13) else (40, 150, 255)
        cv2.line(img, pa, pb, col, 3, cv2.LINE_AA)
    pts = k2_m[:17, :2]
    ok = ~np.isnan(pts).any(axis=1)
    if ok.any():
        xs, ys = pts[ok, 0], pts[ok, 1]
        cx, cy = (xs.min() + xs.max()) / 2, (ys.min() + ys.max()) / 2
        sz = max(xs.max() - xs.min(), ys.max() - ys.min(), 90.0) * 1.5
        x0, x1 = int(max(0, cx - sz / 2)), int(min(W, cx + sz / 2))
        y0, y1 = int(max(0, cy - sz / 2)), int(min(H, cy + sz / 2))
        crop = img[y0:y1, x0:x1]
    else:
        crop = img
    tile = cv2.resize(crop, (340, 340))
    bar = np.zeros((58, 340, 3), np.uint8)
    cv2.putText(bar, title[:42], (6, 20), cv2.FONT_HERSHEY_SIMPLEX, 0.45, (255, 255, 255), 1, cv2.LINE_AA)
    cv2.putText(bar, subtitle[:46], (6, 44), cv2.FONT_HERSHEY_SIMPLEX, 0.42, (160, 230, 255), 1, cv2.LINE_AA)
    return np.vstack([tile, bar])


def main() -> None:
    blind_dir = work_root() / "agy" / "blind"
    jpath = blind_dir / "blind_judgments.json"
    raw_bytes = jpath.read_bytes()
    sha = hashlib.sha256(raw_bytes).hexdigest().upper()
    print(f"Blind JSON SHA-256: {sha}")
    blind = json.loads(raw_bytes.decode("utf-8"))

    sources = load_sources()
    eval_cache = {}
    for alias in ("clip-37", "clip-100", "clip-101"):
        idx = ALIAS_TO_IDX[alias]
        wid, model, audio_rel, members = sources[idx]
        S = load_session(wid, model, str(media_root() / audio_rel), members)
        rep = evaluate(S, alias, model)
        z2 = np.load(S["d"] / f"pose_{model}.npz")
        k2, _, _ = members_from_tracks(z2["kp"], S["boxes"], S["tids"], S["M"], fps=S["fps"], app=S.get("app"))
        fts = [foot_tracks(k2[:, m], S["k3"][:, m], S["fps"]) for m in range(S["M"])]
        eval_cache[alias] = {"S": S, "rep": rep, "k2": k2, "fts": fts, "rows": {r["t"]: r for r in rep["per_count"]}}

    records = []
    disagreements = []

    for idx_item, it in enumerate(blind["items"]):
        alias = it["alias"]
        C = eval_cache[alias]
        S, rep, k2, fts = C["S"], C["rep"], C["k2"], C["fts"]
        m = it["member"] - 1
        # Match nearest count row by timestamp
        best_r = min(rep["per_count"], key=lambda r: abs(r["t"] - it["t"]))
        bi_idx = int(np.argmin(np.abs(S["beats"] - best_r["t"])))
        f_land = int(S["beat_idx"][bi_idx])
        f_prev = int(S["beat_idx"][max(0, bi_idx - 1)])

        # Also evaluate standard_form directly at landing frame (even on moving counts, since human inspected landing)
        std_direct = grade_hold_standard(S["dirs"][m], f_land) if S["plausible"][m][f_land] else {"status": None, "shape": None, "worst": None}
        step_info = step_in_count(fts[m], f_prev, f_land) if bi_idx > 0 else {"step": "unknown"}

        sync_s = best_r["status"][m]
        sync_w = best_r["worst"][m]
        tvp = best_r["timing_vs_pose"][m]
        std_s = best_r["standard_status"][m] if best_r["hold"] else std_direct["status"]
        std_w = best_r["standard_worst"][m] if best_r["hold"] else std_direct["worst"]
        std_sh = best_r["standard_shape"][m] if best_r["hold"] else std_direct["shape"]
        is_occ = bool(S["occluded"][f_land, m])
        is_plaus = bool(S["plausible"][m][f_land])
        is_own = (m + 1) in rep["own_part_members"]

        # Combined rule flag: flagged if EITHER team_sync >= 1 OR standard_form >= 1
        rule_vals = [v for v in (sync_s, std_s) if v is not None]
        if not rule_vals:
            rule_verdict = "ungraded"
        elif max(rule_vals) >= 1:
            rule_verdict = "wrong"
        else:
            rule_verdict = "ok"

        rec = {
            "idx": idx_item,
            **it,
            "hold_flag": best_r["hold"],
            "pattern": best_r["pattern"],
            "occluded": is_occ,
            "plausible": is_plaus,
            "own_part": is_own,
            "sync_status": sync_s,
            "sync_worst": sync_w,
            "timing_vs_pose": tvp,
            "std_status": std_s,
            "std_shape": std_sh,
            "std_worst": std_w,
            "step": step_info.get("step"),
            "rule_verdict": rule_verdict,
            "frame": f_land,
        }
        records.append(rec)

        # Check disagreement on non-uncertain items (and check uncertain items for false alarms)
        bv = it["verdict"]
        is_dis = False
        if bv == "uncertain":
            if rule_verdict == "wrong":
                is_dis = True
        elif bv in ("ok", "wrong"):
            if rule_verdict != bv:
                is_dis = True
        if is_dis:
            disagreements.append(rec)

    # Summary stats
    # 1. Uncertain (occluded) safety: how many of 10 uncertain items were safely NOT flagged as wrong?
    unc = [r for r in records if r["verdict"] == "uncertain"]
    unc_safe = sum(r["rule_verdict"] != "wrong" for r in unc)
    unc_ungraded = sum(r["rule_verdict"] == "ungraded" for r in unc)

    # 2. Definitive blind items (ok vs wrong) that received a rule verdict
    def_items = [r for r in records if r["verdict"] in ("ok", "wrong")]
    graded_def = [r for r in def_items if r["rule_verdict"] in ("ok", "wrong")]
    ungraded_def = [r for r in def_items if r["rule_verdict"] == "ungraded"]

    tp = sum(r["verdict"] == "wrong" and r["rule_verdict"] == "wrong" for r in graded_def)
    tn = sum(r["verdict"] == "ok" and r["rule_verdict"] == "ok" for r in graded_def)
    fp = sum(r["verdict"] == "ok" and r["rule_verdict"] == "wrong" for r in graded_def)
    fn = sum(r["verdict"] == "wrong" and r["rule_verdict"] == "ok" for r in graded_def)

    # Separate breakdown: team_sync ONLY vs standard_form ONLY vs combined
    def metrics_for(key_fn):
        sub = [(r["verdict"], key_fn(r)) for r in def_items if key_fn(r) in ("ok", "wrong")]
        tp_ = sum(b == "wrong" and p == "wrong" for b, p in sub)
        tn_ = sum(b == "ok" and p == "ok" for b, p in sub)
        fp_ = sum(b == "ok" and p == "wrong" for b, p in sub)
        fn_ = sum(b == "wrong" and p == "ok" for b, p in sub)
        n_ = len(sub)
        acc = (tp_ + tn_) / n_ if n_ else 0.0
        prec = tp_ / (tp_ + fp_) if (tp_ + fp_) else 0.0
        rec_ = tp_ / (tp_ + fn_) if (tp_ + fn_) else 0.0
        return {"n": n_, "tp": tp_, "tn": tn_, "fp": fp_, "fn": fn_, "acc": round(acc, 3), "prec": round(prec, 3), "recall": round(rec_, 3)}

    m_sync = metrics_for(lambda r: "ungraded" if r["sync_status"] is None else ("wrong" if r["sync_status"] >= 1 else "ok"))
    m_std_any = metrics_for(lambda r: "ungraded" if r["std_status"] is None else ("wrong" if r["std_status"] >= 1 else "ok"))
    m_std_off = metrics_for(lambda r: "ungraded" if r["std_status"] is None else ("wrong" if r["std_status"] >= 2 else "ok"))
    m_comb_slight = metrics_for(lambda r: r["rule_verdict"])
    # Combined strict (off=2 on standard OR slight/off on team_sync)
    def comb_off(r):
        if r["sync_status"] is None and r["std_status"] is None:
            return "ungraded"
        if (r["sync_status"] or 0) >= 1 or (r["std_status"] or 0) >= 2:
            return "wrong"
        return "ok"
    m_comb_off = metrics_for(comb_off)

    print(f"\n=== BLIND vs RULE COMPARISON (n={len(records)}: ok={sum(r['verdict']=='ok' for r in records)}, wrong={sum(r['verdict']=='wrong' for r in records)}, uncertain={len(unc)}) ===")
    print(f"Uncertain/occluded safety: {unc_safe}/{len(unc)} NOT flagged wrong ({unc_ungraded}/{len(unc)} ungraded)")
    print(f"Definitive items: {len(def_items)} total | combined graded={len(graded_def)}, ungraded={len(ungraded_def)}")
    print(f"  team_sync only (s>=1):              {m_sync}")
    print(f"  standard_form only (s>=1):          {m_std_any}")
    print(f"  standard_form only (s>=2 off):      {m_std_off}")
    print(f"  combined (sync>=1 OR std>=1):       {m_comb_slight}")
    print(f"  combined (sync>=1 OR std>=2 off):   {m_comb_off}")

    # Step sanity on seg07 (all 5 kneeling items should NOT be jump!)
    seg07_steps = [(r["member"], r["step"]) for r in records if r["seg_id"] == "seg07" and r["count"] == 5]
    print(f"  seg07 c5 kneeling steps check (expect != jump): {seg07_steps}")
    seg04_jumps = [(r["member"], r["step"]) for r in records if r["seg_id"] == "seg04" and r["count"] == 7 and r["category"] == "step"]
    print(f"  seg04 c7 real jump check (expect jump): {seg04_jumps}")

    print(f"\n=== ALL DISAGREEMENTS (under combined sync>=1 OR std>=2, plus ungraded wrongs) ===")
    dis_audit = []
    for r in records:
        bv = r["verdict"]
        pv = comb_off(r)
        if (bv == "uncertain" and pv == "wrong") or (bv in ("ok", "wrong") and pv != bv):
            dis_audit.append({**r, "pred_comb_off": pv})
            print(
                f"  #{r['idx']:02d} {r['seg_id']}({r['alias']}) b{r['bar']}c{r['count']} m#{r['member']} "
                f"blind={bv:9s} | pred={pv:8s} (hold={r['hold_flag']} sync={r['sync_status']}:{r['sync_worst']} tvp={r['timing_vs_pose']} "
                f"| std={r['std_status']}:{r['std_shape']}:{r['std_worst']}) | how='{r['how']}'"
            )

    # Render overlay contact sheets for all dis_audit items (max 24 per sheet)
    if dis_audit:
        tiles = []
        for r in dis_audit:
            C = eval_cache[r["alias"]]
            title = f"#{r['idx']:02d} {r['seg_id']} b{r['bar']}c{r['count']} m#{r['member']} B:{r['verdict']} R:{r['pred_comb_off']}"
            sub = f"sync:{r['sync_status']} std:{r['std_status']} {(r['std_worst'] or r['sync_worst'] or 'ungraded')[:26]}"
            tiles.append(render_crop_overlay(C["S"]["d"], r["frame"], C["k2"][r["frame"], r["member"] - 1], title, sub))
        cols = 4
        while len(tiles) % cols != 0:
            tiles.append(np.zeros_like(tiles[0]))
        rows_img = [np.hstack(tiles[k:k + cols]) for k in range(0, len(tiles), cols)]
        sheet_path = blind_dir / "disagreements_overlay.jpg"
        cv2.imwrite(str(sheet_path), np.vstack(rows_img), [cv2.IMWRITE_JPEG_QUALITY, 88])
        print(f"\nSaved disagreement overlay sheet ({len(dis_audit)} tiles) -> {sheet_path}")

    out_json = blind_dir / "blind_comparison.json"
    out_json.write_text(json.dumps({
        "sha256": sha,
        "summary": {
            "total": len(records),
            "uncertain_safe": f"{unc_safe}/{len(unc)}",
            "team_sync_only": m_sync,
            "standard_form_s1": m_std_any,
            "standard_form_s2": m_std_off,
            "combined_s1": m_comb_slight,
            "combined_off": m_comb_off,
        },
        "disagreements": dis_audit,
        "records": records,
    }, indent=2, ensure_ascii=False), encoding="utf-8")
    print(f"Saved full comparison JSON -> {out_json}")


if __name__ == "__main__":
    main()
