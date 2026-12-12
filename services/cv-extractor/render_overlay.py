"""Render skeleton, angle arc, ghost target guide, and abstention overlays directly onto real video."""

from __future__ import annotations

import argparse
import json
import math
import subprocess
from collections import Counter
from pathlib import Path

import cv2
import numpy as np

from temporal_filter import CANONICAL_POSE_ARMS

# COCO-17 skeleton pairs
COCO_EDGES: tuple[tuple[int, int], ...] = (
    (5, 6),   # shoulders
    (5, 11),  # left torso
    (6, 12),  # right torso
    (11, 12), # hips
    (5, 7), (7, 9),    # left arm
    (6, 8), (8, 10),   # right arm
    (11, 13), (13, 15),# left leg
    (12, 14), (14, 16),# right leg
    (0, 5), (0, 6),    # neck-head guide
)

POSE_SHORT_DISPLAY: dict[str, str] = {
    "neutral": "Neutral",
    "high-v": "High-V",
    "low-v": "Low-V",
    "t": "T-Pose",
    "diagonal-left": "Diag-L",
    "diagonal-right": "Diag-R",
    "touchdown": "Touchdown",
    "clasp": "Clasp",
    "punch-left": "Punch-L",
    "punch-right": "Punch-R",
    "broken-t": "Broken-T",
    "dagger": "Dagger",
    "bow-arrow-left": "Bow-L",
    "bow-arrow-right": "Bow-R",
    "k-left": "K-Left",
    "k-right": "K-Right",
}


def _consensus_pose(dancers: list[dict]) -> str | None:
    votes = Counter(d["pose"] for d in dancers if d.get("pose") and not d.get("occluded"))
    if not votes:
        return None
    top_pose, top_count = votes.most_common(1)[0]
    if top_count < 2:
        return None
    return top_pose


def _draw_ghost_arms(
    canvas: np.ndarray,
    kpts: list[list[float]],
    width: int,
    height: int,
    target_pose: str,
    color: tuple[int, int, int] = (180, 240, 120),
) -> None:
    ref = CANONICAL_POSE_ARMS.get(target_pose)
    if not ref or len(kpts) < 13:
        return
    ls, rs = kpts[5], kpts[6]
    lh, rh = kpts[11], kpts[12]
    if min(ls[2], rs[2]) < 0.35:
        return

    ls_px = (ls[0] * width, ls[1] * height)
    rs_px = (rs[0] * width, rs[1] * height)
    if ls_px[0] > rs_px[0]:
        ls_px, rs_px = rs_px, ls_px

    torso_len = max(
        28.0,
        math.hypot(
            (lh[0] + rh[0]) * 0.5 * width - (ls[0] + rs[0]) * 0.5 * width,
            (lh[1] + rh[1]) * 0.5 * height - (ls[1] + rs[1]) * 0.5 * height,
        )
        if min(lh[2], rh[2]) >= 0.35
        else abs(rs_px[0] - ls_px[0]) * 1.4,
    )
    seg = torso_len * 0.52

    lu_deg, lf_deg, ru_deg, rf_deg = ref
    for shoulder_px, u_deg, f_deg in ((ls_px, lu_deg, lf_deg), (rs_px, ru_deg, rf_deg)):
        u_rad = math.radians(u_deg)
        f_rad = math.radians(f_deg)
        elb = (shoulder_px[0] + seg * math.cos(u_rad), shoulder_px[1] - seg * math.sin(u_rad))
        wri = (elb[0] + seg * math.cos(f_rad), elb[1] - seg * math.sin(f_rad))
        s_i = (int(round(shoulder_px[0])), int(round(shoulder_px[1])))
        e_i = (int(round(elb[0])), int(round(elb[1])))
        w_i = (int(round(wri[0])), int(round(wri[1])))
        cv2.line(canvas, s_i, e_i, color, 2, cv2.LINE_AA)
        cv2.line(canvas, e_i, w_i, color, 2, cv2.LINE_AA)
        cv2.circle(canvas, w_i, 5, color, -1, cv2.LINE_AA)


def draw_overlay_frame(
    frame_bgr: np.ndarray,
    dancers: list[dict],
    timestamp_sec: float,
    beat_label: str,
    target_pose: str | None = None,
) -> np.ndarray:
    """Draw real-video skeleton, mismatch ghost guide arms, and occlusion hold HUD."""
    out = frame_bgr.copy()
    h, w = out.shape[:2]

    consensus = target_pose or _consensus_pose(dancers)
    abstain_count = 0
    mismatch_count = 0

    for d in dancers:
        pose = d.get("pose")
        occluded = bool(d.get("occluded", False)) or pose is None
        id_risk = bool(d.get("idSwitchRisk", False))
        mismatch = bool(consensus and pose and pose != consensus and not occluded)

        if occluded or id_risk:
            color = (30, 175, 250)  # Amber BGR
            abstain_count += 1
        elif mismatch:
            color = (95, 90, 255)   # Coral Red BGR
            mismatch_count += 1
        elif consensus and pose == consensus:
            color = (129, 185, 16)  # Emerald BGR
        else:
            color = (248, 189, 56)  # Sky Cyan BGR

        kpts = d.get("keypoints") or []
        bbox = d.get("bbox")
        if bbox and len(bbox) == 4:
            x1, y1, x2, y2 = [int(round(v * dim)) for v, dim in zip(bbox, (w, h, w, h))]
            cv2.rectangle(out, (x1, y1), (x2, y2), color, 1, cv2.LINE_AA)

        # Draw ghost target arms before skeleton if mismatched
        if mismatch and consensus:
            ghost = out.copy()
            _draw_ghost_arms(ghost, kpts, w, h, consensus, color=(130, 235, 120))
            cv2.addWeighted(ghost, 0.55, out, 0.45, 0.0, dst=out)

        if len(kpts) >= 17:
            for a, b in COCO_EDGES:
                pa, pb = kpts[a], kpts[b]
                if pa[2] >= 0.35 and pb[2] >= 0.35:
                    pt_a = (int(round(pa[0] * w)), int(round(pa[1] * h)))
                    pt_b = (int(round(pb[0] * w)), int(round(pb[1] * h)))
                    thick = 3 if a in (5, 6, 7, 8) or b in (7, 8, 9, 10) else 2
                    cv2.line(out, pt_a, pt_b, color, thick, cv2.LINE_AA)
            for idx in range(5, 17):
                px, py, pc = kpts[idx]
                if pc >= 0.35:
                    cv2.circle(out, (int(round(px * w)), int(round(py * h))), 4, (255, 255, 255), -1, cv2.LINE_AA)
                    cv2.circle(out, (int(round(px * w)), int(round(py * h))), 3, color, -1, cv2.LINE_AA)

        # Crisp badge above bounding box
        if bbox and len(bbox) == 4:
            bx1 = int(round(bbox[0] * w))
            by1 = max(28, int(round(bbox[1] * h)) - 8)
            idx_num = int(d.get("memberIndex", 0)) + 1
            if occluded:
                tag = f"#{idx_num} HOLD"
            elif mismatch and consensus:
                tag = f"#{idx_num} {POSE_SHORT_DISPLAY.get(pose, pose)}->{POSE_SHORT_DISPLAY.get(consensus, consensus)}"
            else:
                tag = f"#{idx_num} {POSE_SHORT_DISPLAY.get(pose or '', 'Track')}"

            (tw, th), _ = cv2.getTextSize(tag, cv2.FONT_HERSHEY_SIMPLEX, 0.48, 1)
            cv2.rectangle(out, (bx1, by1 - th - 8), (bx1 + tw + 10, by1 + 2), (18, 22, 32), -1)
            cv2.rectangle(out, (bx1, by1 - th - 8), (bx1 + tw + 10, by1 + 2), color, 1)
            cv2.putText(out, tag, (bx1 + 5, by1 - 4), cv2.FONT_HERSHEY_SIMPLEX, 0.48, (245, 248, 255), 1, cv2.LINE_AA)

    # Top sleek translucent HUD banner
    hud = out.copy()
    cv2.rectangle(hud, (0, 0), (w, 42), (12, 16, 24), -1)
    cv2.addWeighted(hud, 0.78, out, 0.22, 0.0, dst=out)
    target_txt = f" | Target: {POSE_SHORT_DISPLAY.get(consensus, consensus)}" if consensus else ""
    hud_text = (
        f"KC-Eval 2026 Overlay  t={timestamp_sec:.2f}s  {beat_label}  "
        f"Dancers:{len(dancers)}  Fix:{mismatch_count}  Hold:{abstain_count}{target_txt}"
    )
    cv2.putText(out, hud_text, (16, 27), cv2.FONT_HERSHEY_SIMPLEX, 0.56, (238, 244, 252), 1, cv2.LINE_AA)
    return out


def render_overlay_video(
    video_path: Path,
    track_json_path: Path,
    out_video_path: Path,
    out_frame_png: Path | None = None,
    target_pose: str | None = None,
) -> dict:
    payload = json.loads(track_json_path.read_text(encoding="utf-8"))
    overlay_frames = payload.get("overlayFrames", [])
    if not overlay_frames:
        raise ValueError("Track JSON does not contain overlayFrames; re-run track_cli.py without --no-overlay-frames")

    by_fidx = {int(fr["frameIndex"]): fr for fr in overlay_frames}
    min_fidx = min(by_fidx)
    max_fidx = max(by_fidx)
    start_sec = float(payload.get("startSeconds", 0.0))
    bpm = float(payload.get("bpm", 120.0))

    cap = cv2.VideoCapture(str(video_path))
    if not cap.isOpened():
        raise ValueError(f"Cannot open video: {video_path}")

    fps = float(cap.get(cv2.CAP_PROP_FPS)) or 30.0
    width = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH))
    height = int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT))

    out_video_path.parent.mkdir(parents=True, exist_ok=True)
    tmp_mp4 = out_video_path.with_suffix(".raw.mp4")
    writer = cv2.VideoWriter(str(tmp_mp4), cv2.VideoWriter_fourcc(*"mp4v"), fps, (width, height))

    frames_written = 0
    best_frame: tuple[int, np.ndarray] | None = None
    best_score = -1

    try:
        cap.set(cv2.CAP_PROP_POS_FRAMES, min_fidx)
        for fidx in range(min_fidx, max_fidx + 1):
            ok, frame = cap.read()
            if not ok:
                break
            fr_data = by_fidx.get(fidx, {"dancers": []})
            dancers = fr_data.get("dancers", [])
            t_sec = fidx / fps
            beat_num = max(1, min(int(payload.get("countTotal", 8)), int((t_sec - start_sec) * (bpm / 60.0)) + 1))
            rendered = draw_overlay_frame(frame, dancers, t_sec, f"Count {beat_num}", target_pose=target_pose)
            writer.write(rendered)
            frames_written += 1

            classified = sum(1 for d in dancers if d.get("pose"))
            score = classified * 10 + len(dancers)
            if t_sec >= start_sec and score > best_score:
                best_score = score
                best_frame = (fidx, rendered.copy())
    finally:
        writer.release()
        cap.release()

    # Re-encode H.264 if ffmpeg is available so QuickTime / Chrome plays cleanly
    try:
        subprocess.run(
            ["ffmpeg", "-y", "-i", str(tmp_mp4), "-vcodec", "libx264", "-pix_fmt", "yuv420p", str(out_video_path)],
            check=True,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
        )
        tmp_mp4.unlink(missing_ok=True)
    except Exception:
        tmp_mp4.replace(out_video_path)

    if out_frame_png and best_frame is not None:
        out_frame_png.parent.mkdir(parents=True, exist_ok=True)
        cv2.imwrite(str(out_frame_png), best_frame[1])

    return {
        "video": out_video_path.name,
        "framesWritten": frames_written,
        "keyframeIndex": best_frame[0] if best_frame else None,
    }


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("video", type=Path)
    parser.add_argument("--track-json", type=Path, required=True)
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--frame-out", type=Path, required=False)
    parser.add_argument("--target-pose", type=str, required=False)
    args = parser.parse_args()

    res = render_overlay_video(
        args.video,
        args.track_json,
        args.out,
        out_frame_png=args.frame_out,
        target_pose=args.target_pose,
    )
    print(json.dumps(res, ensure_ascii=False))


if __name__ == "__main__":
    main()
