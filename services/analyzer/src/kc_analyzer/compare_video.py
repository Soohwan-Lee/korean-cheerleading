"""Side-by-side real-video overlay comparison (Baseline vs Improved pose recognition).

Color-codes anatomical Left limbs (cyan/blue) vs Right limbs (orange/red) and tags F/B
shoulder orientation so any left-right label reversal jumps out immediately.
"""

from __future__ import annotations

import subprocess
from pathlib import Path

import cv2
import numpy as np

from .config import L_ANK, L_ELB, L_HIP, L_KNE, L_SHO, L_WRI, NOSE, R_ANK, R_ELB, R_HIP, R_KNE, R_SHO, R_WRI

LEFT_COLOR = (255, 220, 40)    # BGR: bright cyan-blue
RIGHT_COLOR = (40, 120, 255)   # BGR: vivid orange-red
TORSO_COLOR = (235, 235, 235)  # BGR: off-white

_LEFT_BONES = ((L_SHO, L_ELB), (L_ELB, L_WRI), (L_HIP, L_KNE), (L_KNE, L_ANK))
_RIGHT_BONES = ((R_SHO, R_ELB), (R_ELB, R_WRI), (R_HIP, R_KNE), (R_KNE, R_ANK))
_TORSO_BONES = ((L_SHO, R_SHO), (L_HIP, R_HIP), (L_SHO, L_HIP), (R_SHO, R_HIP), (NOSE, L_SHO), (NOSE, R_SHO))


def orientation_tag(kp: np.ndarray) -> str:
    """Return 'F' (front), 'B' (back), or '?' from shoulder x-order."""
    if kp[L_SHO, 2] < 0.25 or kp[R_SHO, 2] < 0.25:
        return "?"
    dx = float(kp[L_SHO, 0] - kp[R_SHO, 0])
    if abs(dx) < 0.004:
        return "|"
    return "F" if dx > 0 else "B"


def draw_lr_people(
    img: np.ndarray,
    people: list[dict],
    t: float | None = None,
    label: str | None = None,
    conf_thr: float = 0.25,
) -> np.ndarray:
    """Draw normalized COCO-17 skeletons with Cyan Left limbs and Orange Right limbs."""
    h, w = img.shape[:2]
    out = img.copy()
    thick = max(2, int(round(min(w, h) / 280.0)))

    for p in people:
        kp = np.asarray(p["kp"], dtype=float)
        for bones, col in ((_TORSO_BONES, TORSO_COLOR), (_LEFT_BONES, LEFT_COLOR), (_RIGHT_BONES, RIGHT_COLOR)):
            for a, b in bones:
                if kp[a, 2] >= conf_thr and kp[b, 2] >= conf_thr:
                    pa = (int(kp[a, 0] * w), int(kp[a, 1] * h))
                    pb = (int(kp[b, 0] * w), int(kp[b, 1] * h))
                    cv2.line(out, pa, pb, col, thick, cv2.LINE_AA)
        for j in (L_SHO, L_ELB, L_WRI, L_HIP, L_KNE, L_ANK):
            if kp[j, 2] >= conf_thr:
                cv2.circle(out, (int(kp[j, 0] * w), int(kp[j, 1] * h)), thick + 1, LEFT_COLOR, -1, cv2.LINE_AA)
        for j in (R_SHO, R_ELB, R_WRI, R_HIP, R_KNE, R_ANK):
            if kp[j, 2] >= conf_thr:
                cv2.circle(out, (int(kp[j, 0] * w), int(kp[j, 1] * h)), thick + 1, RIGHT_COLOR, -1, cv2.LINE_AA)

        x0, y0, x1, y1 = p["box"]
        tag = f"{p['id']} [{orientation_tag(kp)}]"
        tx = int(np.clip(x0 * w, 4, max(w - 70, 4)))
        ty = max(int(y0 * h) - 6, 18)
        cv2.putText(out, tag, (tx, ty), cv2.FONT_HERSHEY_SIMPLEX, 0.55, (0, 0, 0), 3, cv2.LINE_AA)
        cv2.putText(out, tag, (tx, ty), cv2.FONT_HERSHEY_SIMPLEX, 0.55, (255, 255, 255), 1, cv2.LINE_AA)

    header_parts = [x for x in (label, f"t={t:.2f}s" if t is not None else None) if x]
    if header_parts:
        hdr = "  |  ".join(header_parts)
        cv2.rectangle(out, (0, 0), (w, 34), (18, 20, 26), -1)
        cv2.putText(out, hdr, (10, 23), cv2.FONT_HERSHEY_SIMPLEX, 0.62, (245, 245, 245), 2, cv2.LINE_AA)
        # Legend pill top-right
        cv2.putText(out, "L:Cyan", (max(w - 175, 10), 23), cv2.FONT_HERSHEY_SIMPLEX, 0.52, LEFT_COLOR, 2, cv2.LINE_AA)
        cv2.putText(out, "R:Orange", (max(w - 95, 10), 23), cv2.FONT_HERSHEY_SIMPLEX, 0.52, RIGHT_COLOR, 2, cv2.LINE_AA)
    return out


def compose_side_by_side(
    img_left: np.ndarray,
    img_right: np.ndarray,
    panel_width: int = 960,
    gap: int = 4,
) -> np.ndarray:
    """Resize both panels cleanly to the same width/height and stack horizontally with a divider."""
    h, w = img_left.shape[:2]
    panel_h = int(round(h * panel_width / max(w, 1)))
    if panel_h % 2 != 0:
        panel_h += 1
    l_res = cv2.resize(img_left, (panel_width, panel_h), interpolation=cv2.INTER_AREA)
    r_res = cv2.resize(img_right, (panel_width, panel_h), interpolation=cv2.INTER_AREA)
    div = np.full((panel_h, gap, 3), 24, dtype=np.uint8)
    combined = np.hstack([l_res, div, r_res])
    # libx264 yuv420p requires even width & height
    if combined.shape[1] % 2 != 0:
        combined = combined[:, :-1]
    return combined


def _nearest_frame(frames: list[dict], ft: np.ndarray, t: float, tol: float = 0.1) -> list[dict]:
    if not len(ft):
        return []
    idx = int(np.argmin(np.abs(ft - t)))
    if abs(float(ft[idx]) - t) > tol:
        return []
    return frames[idx]["people"]


def render_side_by_side(
    video: Path,
    left_analysis: dict,
    right_analysis: dict,
    out_mp4: Path,
    start: float | None = None,
    end: float | None = None,
    left_label: str = "Baseline (RTMO-m)",
    right_label: str = "Improved (RTMPose-l+TTA+Viterbi)",
    panel_width: int = 960,
    strip_path: Path | None = None,
    strip_frames: int = 10,
) -> dict:
    """Render side-by-side H.264 MP4 + optional contact strip comparing two analyses on one video."""
    out_mp4.parent.mkdir(parents=True, exist_ok=True)
    r_frames = right_analysis["frames"]
    l_frames = left_analysis["frames"]
    rt = np.array([f["t"] for f in r_frames], dtype=float)
    lt = np.array([f["t"] for f in l_frames], dtype=float)
    base_times = rt if len(rt) else lt
    if start is not None:
        base_times = base_times[base_times >= start - 1e-4]
    if end is not None:
        base_times = base_times[base_times <= end + 1e-4]
    if not len(base_times):
        raise ValueError("no analysis frames overlap the requested time range")

    fps = float(right_analysis["source"].get("analysisFps") or left_analysis["source"].get("analysisFps") or 15.0)
    cap = cv2.VideoCapture(str(video))
    if not cap.isOpened():
        raise ValueError(f"cannot open video {video}")

    proc: subprocess.Popen | None = None
    strip_indices = set(np.linspace(0, len(base_times) - 1, min(strip_frames, len(base_times)), dtype=int).tolist())
    strip_imgs: list[np.ndarray] = []
    written = 0
    try:
        for idx, t in enumerate(base_times):
            cap.set(cv2.CAP_PROP_POS_MSEC, float(t) * 1000.0)
            ok, frame = cap.read()
            if not ok:
                continue
            lp = _nearest_frame(l_frames, lt, float(t))
            rp = _nearest_frame(r_frames, rt, float(t))
            vis_l = draw_lr_people(frame, lp, t=float(t), label=left_label)
            vis_r = draw_lr_people(frame, rp, t=float(t), label=right_label)
            side = compose_side_by_side(vis_l, vis_r, panel_width=panel_width)
            if proc is None:
                ch, cw = side.shape[:2]
                cmd = [
                    "ffmpeg", "-y", "-loglevel", "error",
                    "-f", "rawvideo", "-vcodec", "rawvideo", "-pix_fmt", "bgr24",
                    "-s", f"{cw}x{ch}", "-r", f"{fps:.3f}", "-i", "-",
                    "-c:v", "libx264", "-preset", "fast", "-crf", "20",
                    "-pix_fmt", "yuv420p", "-movflags", "+faststart", str(out_mp4),
                ]
                proc = subprocess.Popen(cmd, stdin=subprocess.PIPE)
            assert proc.stdin is not None
            proc.stdin.write(side.tobytes())
            written += 1
            if strip_path is not None and idx in strip_indices:
                strip_imgs.append(side)
    finally:
        cap.release()
        if proc is not None:
            if proc.stdin:
                proc.stdin.close()
            rc = proc.wait()
            if rc != 0:
                raise RuntimeError(f"ffmpeg failed with exit code {rc}")

    if strip_path is not None and strip_imgs:
        strip_path.parent.mkdir(parents=True, exist_ok=True)
        # 2 columns if many frames, 1 column if <= 5 frames for crisp readability
        if len(strip_imgs) <= 5:
            grid = np.vstack(strip_imgs)
        else:
            cols = 2
            while len(strip_imgs) % cols != 0:
                strip_imgs.append(np.zeros_like(strip_imgs[0]))
            rows = [np.hstack(strip_imgs[i : i + cols]) for i in range(0, len(strip_imgs), cols)]
            grid = np.vstack(rows)
        cv2.imwrite(str(strip_path), grid, [cv2.IMWRITE_JPEG_QUALITY, 90])

    return {"framesWritten": written, "fps": fps, "outMp4": str(out_mp4), "stripPath": str(strip_path) if strip_path else None}
