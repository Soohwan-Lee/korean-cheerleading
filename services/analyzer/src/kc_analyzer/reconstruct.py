"""Stage 5: Standalone 2D human silhouette reconstruction of real 8-count choreography bars."""

from __future__ import annotations

import subprocess
from pathlib import Path

import cv2
import numpy as np

from .compare_video import _nearest_frame, compose_side_by_side, orientation_tag
from .config import (L_ANK, L_ELB, L_HIP, L_KNE, L_SHO, L_WRI, NOSE, R_ANK, R_ELB, R_HIP, R_KNE, R_SHO, R_WRI)

_BG_COLOR = (248, 246, 242)      # warm off-white BGR
_FLOOR_LINE = (224, 222, 216)
_BODY_FILL = (64, 42, 30)        # deep navy-slate BGR (#1E2A40)
_LEFT_ACCENT = (225, 165, 25)    # bright sky-cyan BGR
_RIGHT_ACCENT = (60, 118, 245)   # bright coral-orange BGR
_POM_LEFT = (235, 185, 45)
_POM_RIGHT = (65, 130, 252)


def _capsule(img: np.ndarray, p0: tuple[int, int], p1: tuple[int, int], width: int, fill: tuple[int, int, int], rim: tuple[int, int, int] | None = None) -> None:
    if rim is not None:
        cv2.line(img, p0, p1, rim, max(width + 4, 4), cv2.LINE_AA)
    cv2.line(img, p0, p1, fill, max(width, 2), cv2.LINE_AA)


def draw_silhouette_stage(
    people: list[dict],
    width: int = 960,
    height: int = 540,
    t: float | None = None,
    bar: int | None = None,
    count: int | None = None,
    title: str = "Standalone 2D Silhouette",
    conf_thr: float = 0.25,
) -> np.ndarray:
    """Render filled 2D human silhouettes (no video background) from normalized COCO-17 keypoints."""
    canvas = np.full((height, width, 3), _BG_COLOR, dtype=np.uint8)
    # Subtle stage perspective floor guides
    horizon = int(height * 0.68)
    cv2.line(canvas, (0, horizon), (width, horizon), _FLOOR_LINE, 1, cv2.LINE_AA)
    for frac in (0.76, 0.85, 0.94):
        y = int(height * frac)
        cv2.line(canvas, (0, y), (width, y), (235, 233, 228), 1, cv2.LINE_AA)

    members = [p for p in people if str(p.get("id", "")).startswith("m") or len(people) <= 15]

    def _depth_key(p: dict) -> float:
        kp = p["kp"]
        ys = [kp[j][1] for j in (L_ANK, R_ANK, L_HIP, R_HIP) if kp[j][2] >= conf_thr]
        return float(np.max(ys)) if ys else float(p["box"][3])

    for p in sorted(members, key=_depth_key):
        kp = np.asarray(p["kp"], dtype=float)
        px = np.stack([kp[:, 0] * width, kp[:, 1] * height], axis=1)

        # Torso scale
        sho_ok = kp[L_SHO, 2] >= conf_thr and kp[R_SHO, 2] >= conf_thr
        hip_ok = kp[L_HIP, 2] >= conf_thr and kp[R_HIP, 2] >= conf_thr
        if sho_ok and hip_ok:
            torso = float(np.linalg.norm((px[L_SHO] + px[R_SHO]) / 2.0 - (px[L_HIP] + px[R_HIP]) / 2.0))
        else:
            torso = max((p["box"][3] - p["box"][1]) * height * 0.30, 18.0)
        torso = float(np.clip(torso, 18.0, height * 0.45))

        arm_w = max(int(round(torso * 0.13)), 3)
        leg_w = max(int(round(torso * 0.16)), 4)
        head_r = max(int(round(torso * 0.21)), 5)
        pom_r = max(int(round(torso * 0.12)), 3)

        def pt(j: int) -> tuple[int, int]:
            return int(round(px[j, 0])), int(round(px[j, 1]))

        # Ground shadow ellipse under feet or hips
        foot_pts = [px[j] for j in (L_ANK, R_ANK) if kp[j, 2] >= conf_thr]
        if not foot_pts and hip_ok:
            foot_pts = [(px[L_HIP] + px[R_HIP]) / 2.0 + np.array([0.0, torso * 1.15])]
        if foot_pts:
            fc = np.mean(foot_pts, axis=0)
            cv2.ellipse(
                canvas,
                (int(round(fc[0])), int(round(fc[1] + torso * 0.04))),
                (max(int(torso * 0.36), 8), max(int(torso * 0.09), 3)),
                0, 0, 360, (212, 208, 200), -1, cv2.LINE_AA,
            )

        # Legs (filled silhouette with L cyan / R coral accents)
        for a, b, acc in ((L_HIP, L_KNE, _LEFT_ACCENT), (L_KNE, L_ANK, _LEFT_ACCENT),
                          (R_HIP, R_KNE, _RIGHT_ACCENT), (R_KNE, R_ANK, _RIGHT_ACCENT)):
            if kp[a, 2] >= conf_thr and kp[b, 2] >= conf_thr:
                _capsule(canvas, pt(a), pt(b), leg_w, _BODY_FILL, rim=acc)

        # Torso volume polygon
        if sho_ok and hip_ok:
            poly = np.array([pt(L_SHO), pt(R_SHO), pt(R_HIP), pt(L_HIP)], dtype=np.int32)
            cv2.fillConvexPoly(canvas, poly, _BODY_FILL, cv2.LINE_AA)
            _capsule(canvas, pt(L_SHO), pt(R_SHO), max(arm_w, 4), _BODY_FILL)
            _capsule(canvas, pt(L_HIP), pt(R_HIP), max(arm_w, 4), _BODY_FILL)

        # Arms + Wrist Pompoms
        for a, b, acc in ((L_SHO, L_ELB, _LEFT_ACCENT), (L_ELB, L_WRI, _LEFT_ACCENT),
                          (R_SHO, R_ELB, _RIGHT_ACCENT), (R_ELB, R_WRI, _RIGHT_ACCENT)):
            if kp[a, 2] >= conf_thr and kp[b, 2] >= conf_thr:
                _capsule(canvas, pt(a), pt(b), arm_w, _BODY_FILL, rim=acc)

        if kp[L_WRI, 2] >= conf_thr:
            cv2.circle(canvas, pt(L_WRI), pom_r + 2, _POM_LEFT, -1, cv2.LINE_AA)
        if kp[R_WRI, 2] >= conf_thr:
            cv2.circle(canvas, pt(R_WRI), pom_r + 2, _POM_RIGHT, -1, cv2.LINE_AA)

        # Head + neck
        if sho_ok:
            sho_mid = (px[L_SHO] + px[R_SHO]) / 2.0
            if kp[NOSE, 2] >= conf_thr:
                hc = px[NOSE].copy()
                # Keep head just above shoulder midpoint if heavily bowed so silhouette stays legible
                if hc[1] > sho_mid[1] - 0.12 * torso:
                    hc = sho_mid + np.array([(hc[0] - sho_mid[0]) * 0.5, -0.22 * torso])
            else:
                hc = sho_mid + np.array([0.0, -0.34 * torso])
            _capsule(canvas, (int(sho_mid[0]), int(sho_mid[1])), (int(hc[0]), int(hc[1])), max(arm_w, 4), _BODY_FILL)
            cv2.circle(canvas, (int(round(hc[0])), int(round(hc[1]))), head_r, _BODY_FILL, -1, cv2.LINE_AA)

        # Member ID + F/B tag near floor
        x0, _, x1, y1 = p["box"]
        lbl = f"{str(p['id']).lstrip('m')}[{orientation_tag(kp)}]"
        tx = int(np.clip(((x0 + x1) / 2.0) * width - 16, 4, max(width - 48, 4)))
        ty = min(int(y1 * height) + 18, height - 8)
        cv2.putText(canvas, lbl, (tx, ty), cv2.FONT_HERSHEY_SIMPLEX, 0.45, (75, 85, 105), 1, cv2.LINE_AA)

    # Header bar
    cv2.rectangle(canvas, (0, 0), (width, 34), (240, 239, 235), -1)
    cv2.line(canvas, (0, 34), (width, 34), _FLOOR_LINE, 1)
    parts = [title]
    if bar is not None:
        parts.append(f"Bar #{bar + 1}")
    if count is not None:
        parts.append(f"Count {count}")
    if t is not None:
        parts.append(f"t={t:.2f}s")
    cv2.putText(canvas, "  |  ".join(parts), (10, 23), cv2.FONT_HERSHEY_SIMPLEX, 0.60, (30, 41, 59), 2, cv2.LINE_AA)
    cv2.putText(canvas, "L:Blue", (max(width - 170, 10), 23), cv2.FONT_HERSHEY_SIMPLEX, 0.50, _LEFT_ACCENT, 2, cv2.LINE_AA)
    cv2.putText(canvas, "R:Coral", (max(width - 92, 10), 23), cv2.FONT_HERSHEY_SIMPLEX, 0.50, _RIGHT_ACCENT, 2, cv2.LINE_AA)
    return canvas


def bar_counts_of(analysis: dict, bar: int, counts_override: list[dict] | None = None) -> list[dict]:
    """Return sorted 1..8 count entries for 0-based `bar`."""
    counts = counts_override if counts_override is not None else analysis["audio"]["counts"]
    sel = [c for c in counts if c["bar"] == bar]
    if not sel:
        raise ValueError(f"bar {bar} not found in counts")
    return sorted(sel, key=lambda c: c["t"])


def reconstruct_bar(
    video: Path,
    analysis: dict,
    bar: int,
    out_mp4: Path,
    counts_override: list[dict] | None = None,
    strip_side_by_side: Path | None = None,
    strip_pure: Path | None = None,
    panel_width: int = 960,
    title: str = "2D Silhouette Reconstruction",
) -> dict:
    """Reconstruct one 8-count bar into standalone 2D silhouettes side-by-side with the original video."""
    out_mp4.parent.mkdir(parents=True, exist_ok=True)
    bar_counts = bar_counts_of(analysis, bar, counts_override)
    t_arr = np.array([c["t"] for c in bar_counts], dtype=float)
    beat_p = float(np.median(np.diff(t_arr))) if len(t_arr) >= 2 else 0.4
    t0 = float(t_arr[0]) - 0.15 * beat_p
    t1 = float(t_arr[-1]) + 0.85 * beat_p

    frames = analysis["frames"]
    ft = np.array([f["t"] for f in frames], dtype=float)
    sel = [f for f in frames if t0 - 1e-4 <= f["t"] <= t1 + 1e-4]
    if not sel:
        raise ValueError(f"no analysis frames in bar {bar} range {t0:.2f}..{t1:.2f}s")

    fps = float(analysis["source"].get("analysisFps") or 15.0)
    w_src = int(analysis["source"]["width"])
    h_src = int(analysis["source"]["height"])
    panel_h = int(round(h_src * panel_width / max(w_src, 1)))
    if panel_h % 2 != 0:
        panel_h += 1

    # Map each count timestamp c["t"] to nearest sampled frame timestamp for 8-count keyframe strips
    count_frame_map: dict[int, int] = {}
    sel_t = np.array([f["t"] for f in sel], dtype=float)
    for c in bar_counts:
        ci = int(np.argmin(np.abs(sel_t - c["t"])))
        count_frame_map[ci] = c["count"]

    cap = cv2.VideoCapture(str(video))
    if not cap.isOpened():
        raise ValueError(f"cannot open video {video}")

    proc: subprocess.Popen | None = None
    side_keyframes: list[tuple[int, np.ndarray]] = []
    pure_keyframes: list[tuple[int, np.ndarray]] = []
    written = 0
    try:
        for i, fr in enumerate(sel):
            t = float(fr["t"])
            cap.set(cv2.CAP_PROP_POS_MSEC, t * 1000.0)
            ok, vid_img = cap.read()
            if not ok:
                continue
            # Current active count label
            c_active = bar_counts[max(0, int(np.searchsorted(t_arr, t + 0.05, side="right")) - 1)]["count"]
            sil = draw_silhouette_stage(
                fr["people"], width=panel_width, height=panel_h,
                t=t, bar=bar, count=c_active, title=title,
            )
            orig_hdr = vid_img.copy()
            cv2.rectangle(orig_hdr, (0, 0), (w_src, 34), (18, 20, 26), -1)
            cv2.putText(orig_hdr, f"Original Video  |  Bar #{bar + 1} · Count {c_active}  |  t={t:.2f}s", (10, 23), cv2.FONT_HERSHEY_SIMPLEX, 0.62, (245, 245, 245), 2, cv2.LINE_AA)
            side = compose_side_by_side(orig_hdr, sil, panel_width=panel_width)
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
            if i in count_frame_map:
                cnt_num = count_frame_map[i]
                side_keyframes.append((cnt_num, side))
                pure_keyframes.append((cnt_num, sil))
    finally:
        cap.release()
        if proc is not None:
            if proc.stdin:
                proc.stdin.close()
            rc = proc.wait()
            if rc != 0:
                raise RuntimeError(f"ffmpeg failed with exit code {rc}")

    if strip_side_by_side is not None and side_keyframes:
        strip_side_by_side.parent.mkdir(parents=True, exist_ok=True)
        imgs = [im for _, im in sorted(side_keyframes, key=lambda x: x[0])]
        while len(imgs) % 2 != 0:
            imgs.append(np.full_like(imgs[0], 24))
        grid = np.vstack([np.hstack([imgs[k], imgs[k + 1]]) for k in range(0, len(imgs), 2)])
        cv2.imwrite(str(strip_side_by_side), grid, [cv2.IMWRITE_JPEG_QUALITY, 90])

    if strip_pure is not None and pure_keyframes:
        strip_pure.parent.mkdir(parents=True, exist_ok=True)
        imgs = [cv2.resize(im, (480, max(int(round(480 * panel_h / panel_width)), 1))) for _, im in sorted(pure_keyframes, key=lambda x: x[0])]
        while len(imgs) < 8:
            imgs.append(np.full_like(imgs[0], _BG_COLOR))
        grid = np.vstack([np.hstack(imgs[:4]), np.hstack(imgs[4:8])])
        cv2.imwrite(str(strip_pure), grid, [cv2.IMWRITE_JPEG_QUALITY, 92])

    return {
        "bar": bar,
        "span": [round(t0, 2), round(t1, 2)],
        "framesWritten": written,
        "counts": len(bar_counts),
        "outMp4": str(out_mp4),
        "stripSideBySide": str(strip_side_by_side) if strip_side_by_side else None,
        "stripPure": str(strip_pure) if strip_pure else None,
    }
