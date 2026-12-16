"""Generate strictly blind review clips & landing strips for visual judgement (Stage 3).

Why this exists:
  Evaluating our grading rules fairly requires human/AI labels made without seeing skeletons,
  rule colours, or scores, on clips that were not used for threshold tuning.

Rules enforced:
  - Excludes clip-36 (20-30 s was used for earlier tuning) — picks segments ONLY from clip-37,
    clip-100, and clip-101.
  - NEVER reads eval_*.json or runs evaluation rules.
  - Renders ONLY raw video frames + timestamp/bar/count HUD + small member ID tags (#1..#M) from
    tracking boxes (zero skeletons, zero rule colors, zero scores).
  - Outputs to <KC_MEDIA_ROOT>/posebench/agy/blind/.

usage:
  $env:KC_MEDIA_ROOT="$env:USERPROFILE\\Desktop\\github\\KC-local"
  uv --project services/posebench run python services/posebench/make_blind_clips.py
"""

from __future__ import annotations

import json
import subprocess

import cv2
import numpy as np

from clips import media_root, work_root
from moves import load_sources
from pilot_eval import load_appearance, load_audio, members_from_tracks

ALIASES = ["clip-36", "clip-37", "clip-100", "clip-101"]

# 8 evenly spread 8-count bars across clip-37 (idx 1), clip-100 (idx 2), clip-101 (idx 3)
# Chosen purely by bar position (early / mid / late) without inspecting any eval JSON.
SEG_SPEC = [
    ("seg01", 1, 8),    # clip-37 early
    ("seg02", 1, 18),   # clip-37 mid
    ("seg03", 1, 29),   # clip-37 late-mid
    ("seg04", 2, 6),    # clip-100 early
    ("seg05", 2, 15),   # clip-100 mid
    ("seg06", 2, 24),   # clip-100 late
    ("seg07", 3, 14),   # clip-101 early-mid
    ("seg08", 3, 38),   # clip-101 mid-late
    ("seg09", 1, 12),   # clip-37 early-mid (extra for arm motion / circles)
    ("seg10", 3, 22),   # clip-101 mid (extra for standing holds / circles)
]


def draw_id_tags(img: np.ndarray, fi: int, member_cols: list[list[int]], tids: list[int],
                 boxes: dict[int, dict[int, list]], scale: float) -> np.ndarray:
    out = img.copy()
    for m, cols in enumerate(member_cols):
        mine = [boxes[tids[c]][fi] for c in cols if fi in boxes[tids[c]]]
        if not mine:
            continue
        x1, y1, x2, _y2 = [int(v * scale) for v in mine[0][:4]]
        cx = (x1 + x2) // 2
        ty = max(18, y1 - 8)
        label = f"#{m + 1}"
        # Neutral white-on-black pill, zero rule information
        (tw, th), _ = cv2.getTextSize(label, cv2.FONT_HERSHEY_SIMPLEX, 0.55, 2)
        cv2.rectangle(out, (cx - tw // 2 - 4, ty - th - 4), (cx + tw // 2 + 4, ty + 4), (20, 20, 20), -1)
        cv2.putText(out, label, (cx - tw // 2, ty), cv2.FONT_HERSHEY_SIMPLEX, 0.55, (255, 255, 255), 2, cv2.LINE_AA)
    return out


def main() -> None:
    sources = load_sources()
    out_dir = work_root() / "agy" / "blind"
    out_dir.mkdir(parents=True, exist_ok=True)

    # Cache loaded clip metadata (tracking boxes + audio beats ONLY; NO evaluation!)
    cache = {}
    manifest = []

    for seg_id, src_idx, target_bar in SEG_SPEC:
        wid, model, audio_rel, n_members = sources[src_idx]
        alias = ALIASES[src_idx]
        if src_idx not in cache:
            d = work_root() / wid
            z = np.load(d / f"pose_{model}.npz")
            tr = json.loads((d / "tracks.json").read_text(encoding="utf-8"))
            fps = float(tr["fps"])
            t0 = float(tr["frames"][0]["t"])
            t = t0 + np.arange(len(tr["frames"])) / fps
            tids = [int(x) for x in z["tids"]]
            boxes: dict[int, dict[int, list]] = {tid: {} for tid in tids}
            for fi, f in enumerate(tr["frames"]):
                for r in f["boxes"]:
                    boxes[int(r[5])][fi] = r
            _, M, member_cols = members_from_tracks(z["kp3d"], boxes, tids, n_members, fps=fps, app=load_appearance(d))
            audio = load_audio(str(media_root() / audio_rel))
            cache[src_idx] = {
                "d": d, "fps": fps, "t0": t0, "t": t, "tids": tids, "boxes": boxes,
                "M": M, "member_cols": member_cols, "audio": audio,
            }
        C = cache[src_idx]
        counts = C["audio"]["counts"]
        beats = np.array(C["audio"]["beats"], float)
        beat_s = float(np.median(np.diff(beats)))

        # Find all counts belonging to target_bar inside valid window
        bar_indices = [
            i for i, c in enumerate(counts)
            if int(c["bar"]) == target_bar and (C["t"][0] + beat_s <= beats[i] <= C["t"][-1] - beat_s)
        ]
        if len(bar_indices) < 8:
            # Fallback to nearest available complete 8-count bar
            avail_bars = sorted({
                int(c["bar"]) for i, c in enumerate(counts)
                if C["t"][0] + beat_s <= beats[i] <= C["t"][-1] - beat_s
            })
            best_bar = min(avail_bars, key=lambda b: abs(b - target_bar))
            bar_indices = [
                i for i, c in enumerate(counts)
                if int(c["bar"]) == best_bar and (C["t"][0] + beat_s <= beats[i] <= C["t"][-1] - beat_s)
            ]
            target_bar = best_bar

        t_start = float(beats[bar_indices[0]] - 0.5 * beat_s)
        t_end = float(beats[bar_indices[-1]] + 0.5 * beat_s)
        f_start = max(0, int(np.searchsorted(C["t"], t_start)))
        f_end = min(len(C["t"]) - 1, int(np.searchsorted(C["t"], t_end)))

        sample_img = cv2.imread(str(C["d"] / "frames" / f"{f_start:06d}.jpg"))
        H, W = sample_img.shape[:2]
        out_w = 960
        scale = out_w / W
        out_h = round(H * scale)

        mp4_name = f"{seg_id}_{alias}_bar{target_bar:02d}.mp4"
        strip_name = f"{seg_id}_{alias}_bar{target_bar:02d}_strip.jpg"
        tmp_avi = out_dir / f"_{seg_id}.avi"
        final_mp4 = out_dir / mp4_name

        vw = cv2.VideoWriter(str(tmp_avi), cv2.VideoWriter_fourcc(*"MJPG"), C["fps"], (out_w, out_h + 44))
        beat_slice = beats[bar_indices]
        count_nums = [int(counts[i]["count"]) for i in bar_indices]

        for fi in range(f_start, f_end + 1):
            raw = cv2.imread(str(C["d"] / "frames" / f"{fi:06d}.jpg"))
            img = cv2.resize(raw, (out_w, out_h))
            img = draw_id_tags(img, fi, C["member_cols"], C["tids"], C["boxes"], scale)
            ci = int(np.argmin(np.abs(beat_slice - C["t"][fi])))
            hud = np.zeros((44, out_w, 3), np.uint8)
            cv2.putText(
                hud,
                f"{seg_id} ({alias}) | t={C['t'][fi]:6.2f}s | bar {target_bar} count {count_nums[ci]} (beat {beat_slice[ci]:.2f}s)",
                (14, 29), cv2.FONT_HERSHEY_SIMPLEX, 0.65, (240, 240, 240), 1, cv2.LINE_AA,
            )
            vw.write(np.vstack([img, hud]))
        vw.release()
        subprocess.run(
            ["ffmpeg", "-y", "-loglevel", "error", "-i", str(tmp_avi),
             "-c:v", "libx264", "-pix_fmt", "yuv420p", "-crf", "24", str(final_mp4)],
            check=True,
        )
        tmp_avi.unlink()

        # High-res 2x4 strip of the 8 beat-landing frames for crisp arm/elbow inspection
        tiles = []
        tile_w, tile_h = 640, round(640 * H / W)
        tile_scale = tile_w / W
        for i_b in bar_indices[:8]:
            fi = int(np.clip(round((beats[i_b] - C["t0"]) * C["fps"]), 0, len(C["t"]) - 1))
            raw = cv2.imread(str(C["d"] / "frames" / f"{fi:06d}.jpg"))
            tile = cv2.resize(raw, (tile_w, tile_h))
            tile = draw_id_tags(tile, fi, C["member_cols"], C["tids"], C["boxes"], tile_scale)
            cnum = int(counts[i_b]["count"])
            cv2.rectangle(tile, (0, 0), (310, 32), (20, 20, 20), -1)
            cv2.putText(
                tile, f"bar {target_bar} c{cnum}  t={beats[i_b]:.2f}s",
                (10, 23), cv2.FONT_HERSHEY_SIMPLEX, 0.65, (255, 255, 255), 2, cv2.LINE_AA,
            )
            tiles.append(tile)
        while len(tiles) < 8:
            tiles.append(np.zeros((tile_h, tile_w, 3), np.uint8))
        grid = np.vstack([np.hstack(tiles[:4]), np.hstack(tiles[4:8])])
        cv2.imwrite(str(out_dir / strip_name), grid, [cv2.IMWRITE_JPEG_QUALITY, 90])

        manifest.append({
            "seg_id": seg_id,
            "alias": alias,
            "src_idx": src_idx,
            "bar": int(target_bar),
            "members": int(C["M"]),
            "t_start": round(t_start, 3),
            "t_end": round(t_end, 3),
            "counts": [{"count": int(counts[i]["count"]), "t": round(float(beats[i]), 3)} for i in bar_indices[:8]],
            "mp4": mp4_name,
            "strip": strip_name,
        })
        print(f"  wrote {mp4_name} + {strip_name} ({f_end - f_start + 1} frames, {C['M']} members)")

    (out_dir / "blind_manifest.json").write_text(json.dumps(manifest, indent=2), encoding="utf-8")
    print(f"Done: {len(manifest)} blind clips in {out_dir}")


if __name__ == "__main__":
    main()
