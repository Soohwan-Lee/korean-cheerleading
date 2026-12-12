"""Stage 3: multi-person 2D pose (RTMO via rtmlib + onnxruntime), dark-stage enhancement."""

from __future__ import annotations

import sys
import time
from dataclasses import dataclass
from pathlib import Path

import cv2
import numpy as np

from . import ingest
from .config import L_HIP, L_SHO, R_HIP, R_SHO

_BASE = "https://download.openmmlab.com/mmpose/v1/projects/rtmo/onnx_sdk/"
RTMO_MODELS = {
    "s": _BASE + "rtmo-s_8xb32-600e_body7-640x640-dac2bf74_20231211.zip",
    "m": _BASE + "rtmo-m_16xb16-600e_body7-640x640-39e78cc4_20231211.zip",
    "l": _BASE + "rtmo-l_16xb16-600e_body7-640x640-b37118ce_20231211.zip",
}


def enhance_dark_stage(frame_bgr: np.ndarray, luma_threshold: float = 95.0) -> tuple[np.ndarray, bool]:
    """LAB CLAHE + mild gamma lift when the frame is dark (stage / auditorium lighting)."""
    small = frame_bgr[::8, ::8]
    if float(small.mean()) >= luma_threshold:
        return frame_bgr, False
    lab = cv2.cvtColor(frame_bgr, cv2.COLOR_BGR2LAB)
    l_chan, a_chan, b_chan = cv2.split(lab)
    clahe = cv2.createCLAHE(clipLimit=2.2, tileGridSize=(8, 8))
    merged = cv2.cvtColor(cv2.merge((clahe.apply(l_chan), a_chan, b_chan)), cv2.COLOR_LAB2BGR)
    lut = (np.linspace(0, 1, 256) ** 0.80 * 255.0).astype(np.uint8)
    return cv2.LUT(merged, lut), True


def torso_histogram(frame: np.ndarray, kp: np.ndarray, box: np.ndarray, h_bins: int = 8, s_bins: int = 4) -> list[int]:
    """Compact HS histogram (h_bins*s_bins values, sums to ~255) of the torso region."""
    h, w = frame.shape[:2]
    idx = [L_SHO, R_SHO, L_HIP, R_HIP]
    good = kp[idx, 2] > 0.3
    if good.sum() >= 3:
        pts = kp[idx][good][:, :2]
        x0, y0 = pts.min(axis=0)
        x1, y1 = pts.max(axis=0)
    else:
        x0, y0, x1, y1 = box
        y0, y1 = y0 + 0.2 * (y1 - y0), y0 + 0.6 * (y1 - y0)
    x0, x1 = int(max(x0, 0)), int(min(x1, w - 1))
    y0, y1 = int(max(y0, 0)), int(min(y1, h - 1))
    if x1 - x0 < 3 or y1 - y0 < 3:
        return [0] * (h_bins * s_bins)
    patch = frame[y0:y1, x0:x1]
    hsv = cv2.cvtColor(patch, cv2.COLOR_BGR2HSV)
    hist = cv2.calcHist([hsv], [0, 1], None, [h_bins, s_bins], [0, 180, 0, 256]).flatten()
    total = hist.sum()
    if total <= 0:
        return [0] * (h_bins * s_bins)
    return [int(v) for v in np.round(hist / total * 255)]


@dataclass
class Detection:
    kp: np.ndarray  # (17, 3) pixel x, y, conf
    box: np.ndarray  # (4,) pixel xyxy
    score: float


class PoseDetector:
    """RTMO wrapper that also returns person boxes/scores and records the execution provider."""

    def __init__(self, model: str = "m", device: str = "auto", score_thr: float = 0.25, nms_thr: float = 0.5):
        import onnxruntime as ort
        from rtmlib import RTMO

        providers = ort.get_available_providers()
        if device == "auto":
            device = "mps" if "CoreMLExecutionProvider" in providers else "cpu"
        self.model_name = model
        self._rtmo = None
        try:
            self._rtmo = RTMO(RTMO_MODELS[model], model_input_size=(640, 640), score_thr=score_thr,
                              nms_thr=nms_thr, device=device)
            self.provider = self._rtmo.session.get_providers()[0]
        except Exception as exc:  # CoreML compile failure -> CPU
            print(f"[pose] {device} failed ({exc}); falling back to cpu", file=sys.stderr)
            self._rtmo = RTMO(RTMO_MODELS[model], model_input_size=(640, 640), score_thr=score_thr,
                              nms_thr=nms_thr, device="cpu")
            self.provider = self._rtmo.session.get_providers()[0]
        self.score_thr = score_thr
        self.nms_thr = nms_thr

    def detect(self, frame_bgr: np.ndarray, tiles: int = 1) -> list[Detection]:
        """Detect people; `tiles` > 1 also runs overlapping square crops along the long side
        (helps small, far dancers in wide shots) and merges with box NMS."""
        dets = self._detect_full(frame_bgr)
        if tiles <= 1:
            return dets
        h, w = frame_bgr.shape[:2]
        side = min(h, w)
        long_side = max(h, w)
        if long_side <= side * 1.05:
            return dets
        offsets = np.linspace(0, long_side - side, tiles)
        for off in offsets:
            o = int(off)
            crop = frame_bgr[:, o : o + side] if w >= h else frame_bgr[o : o + side]
            for d in self._detect_full(crop):
                if w >= h:
                    d.kp[:, 0] += o
                    d.box[[0, 2]] += o
                else:
                    d.kp[:, 1] += o
                    d.box[[1, 3]] += o
                dets.append(d)
        return _merge_dets(dets, iou_thr=0.5)

    def _detect_full(self, frame_bgr: np.ndarray) -> list[Detection]:
        from rtmlib.tools.object_detection.post_processings import multiclass_nms

        r = self._rtmo
        img, ratio = r.preprocess(frame_bgr)
        outputs = r.inference(img)
        det_outputs, pose_outputs = outputs
        boxes = det_outputs[0, :, :4] / ratio
        scores = det_outputs[0, :, 4]
        kps = pose_outputs[0, :, :, :2] / ratio
        kp_sc = pose_outputs[0, :, :, 2]
        dets, keep = multiclass_nms(boxes, scores[:, None], nms_thr=self.nms_thr, score_thr=self.score_thr)
        if keep is None:
            return []
        out = []
        for d, k in zip(dets, keep):
            kp = np.concatenate([kps[k], kp_sc[k][:, None]], axis=1).astype(np.float32)
            out.append(Detection(kp=kp, box=d[:4].astype(np.float32), score=float(d[4])))
        return out


def _merge_dets(dets: list[Detection], iou_thr: float) -> list[Detection]:
    """Greedy box NMS across tiles (higher person score wins; clipped-by-crop boxes lose ties)."""
    order = sorted(dets, key=lambda d: -d.score)
    keep: list[Detection] = []
    for d in order:
        dup = False
        for k in keep:
            x0, y0 = max(d.box[0], k.box[0]), max(d.box[1], k.box[1])
            x1, y1 = min(d.box[2], k.box[2]), min(d.box[3], k.box[3])
            inter = max(x1 - x0, 0.0) * max(y1 - y0, 0.0)
            a = (d.box[2] - d.box[0]) * (d.box[3] - d.box[1])
            b = (k.box[2] - k.box[0]) * (k.box[3] - k.box[1])
            if inter / max(a + b - inter, 1e-6) >= iou_thr or inter / max(min(a, b), 1e-6) >= 0.8:
                dup = True
                break
        if not dup:
            keep.append(d)
    return keep


def run_pose(
    video: Path,
    start: float,
    end: float,
    fps: float,
    meta: dict,
    model: str = "m",
    device: str = "auto",
    score_thr: float = 0.25,
    enhance: bool = True,
    tiles: int = 1,
    log=print,
) -> dict:
    """Detect people on every sampled frame. Returns the `poses.raw.json` payload (no tracklets yet)."""
    w, h = meta["width"], meta["height"]
    times = ingest.sample_times(start, end, fps)
    det = PoseDetector(model=model, device=device, score_thr=score_thr)
    frames = []
    enhanced_frames = 0
    t_infer = 0.0
    t_wall = time.time()
    for i, t, frame in ingest.iter_frames(video, times):
        proc, was_enh = enhance_dark_stage(frame) if enhance else (frame, False)
        enhanced_frames += int(was_enh)
        t0 = time.time()
        dets = det.detect(proc, tiles=tiles)
        t_infer += time.time() - t0
        people = []
        for d in dets:
            kp = d.kp
            if float(kp[:, 2].mean()) < 0.1:
                continue
            nk = np.stack([kp[:, 0] / w, kp[:, 1] / h, kp[:, 2]], axis=1)
            people.append({
                "kp": [[round(float(a), 4), round(float(b), 4), round(float(c), 3)] for a, b, c in nk],
                "box": [round(float(d.box[0] / w), 4), round(float(d.box[1] / h), 4),
                        round(float(d.box[2] / w), 4), round(float(d.box[3] / h), 4)],
                "score": round(d.score, 3),
                "hist": torso_histogram(frame, kp, d.box),
            })
        frames.append({"t": round(float(t), 4), "dets": people})
        if (i + 1) % 50 == 0:
            log(f"[pose] {i + 1}/{len(times)} frames  {(i + 1) / (time.time() - t_wall):.1f} fps")
    wall = time.time() - t_wall
    n = max(len(frames), 1)
    return {
        "schema": "kc-poses-raw-v1",
        "samplingFps": fps,
        "span": [round(start, 3), round(end, 3)],
        "video": {"width": w, "height": h},
        "pipeline": {
            "pose": f"rtmlib RTMO-{model}",
            "provider": det.provider,
            "enhancedFrames": enhanced_frames,
            "scoreThr": score_thr,
            "tiles": tiles,
        },
        "timing": {
            "frames": len(frames),
            "wallSec": round(wall, 2),
            "pipelineFps": round(n / wall, 2) if wall > 0 else None,
            "inferenceFps": round(n / t_infer, 2) if t_infer > 0 else None,
        },
        "frames": frames,
    }
