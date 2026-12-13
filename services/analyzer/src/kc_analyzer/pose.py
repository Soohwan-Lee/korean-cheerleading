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

COCO_LR_PAIRS: tuple[tuple[int, int], ...] = (
    (1, 2), (3, 4), (5, 6), (7, 8), (9, 10), (11, 12), (13, 14), (15, 16)
)
_TORSO_IDXS = [L_SHO, R_SHO, L_HIP, R_HIP]

_RTMPOSE_BASE = "https://download.openmmlab.com/mmpose/v1/projects/rtmposev1/onnx_sdk/"
_VITPOSE_BASE = "https://huggingface.co/JunkyByte/easy_ViTPose/resolve/main/onnx/coco/"
REFINE_MODELS: dict[str, dict] = {
    "rtmpose-m": {
        "kind": "rtmpose",
        "url": _RTMPOSE_BASE + "rtmpose-m_simcc-body7_pt-body7_420e-256x192-e48f03d0_20230504.zip",
        "input_size": (192, 256),
    },
    "rtmpose-l": {
        "kind": "rtmpose",
        "url": _RTMPOSE_BASE + "rtmpose-l_simcc-body7_pt-body7_420e-256x192-4dba18fc_20230504.zip",
        "input_size": (192, 256),
    },
    "rtmpose-x": {
        "kind": "rtmpose",
        "url": _RTMPOSE_BASE + "rtmpose-x_simcc-body7_pt-body7_700e-384x288-71d7b7e9_20230629.zip",
        "input_size": (288, 384),
    },
    "vitpose-b": {
        "kind": "vitpose",
        "url": _VITPOSE_BASE + "vitpose-b-coco.onnx",
        "input_size": (192, 256),
    },
    "vitpose-l": {
        "kind": "vitpose",
        "url": _VITPOSE_BASE + "vitpose-l-coco.onnx",
        "input_size": (192, 256),
    },
}


def swap_lr_channels(arr: np.ndarray, axis: int = 1) -> np.ndarray:
    """Swap COCO-17 left/right channels along `axis` after horizontal feature mirror."""
    idx = np.arange(arr.shape[axis])
    for a, b in COCO_LR_PAIRS:
        idx[a], idx[b] = b, a
    return np.take(arr, idx, axis=axis)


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

    def detect_band(self, frame_bgr: np.ndarray, band: tuple[float, float], overlap: float = 0.4,
                    min_side: int = 320) -> list[Detection]:
        """Full frame + square tiles along the stage band (normalised y range), each upscaled to the model
        input. Dancers 80-150 px tall in a wide shot get 1.5-2x more pixels than in the letterboxed frame.
        Detections cut by a tile border (not a frame border) are dropped; the rest is merged by box NMS."""
        h, w = frame_bgr.shape[:2]
        y0, y1 = band[0] * h, band[1] * h
        side = int(np.clip(round((y1 - y0) * 1.15), min_side, min(h, w)))
        ys = int(np.clip((y0 + y1) / 2 - side / 2, 0, h - side))
        step = max(int(side * (1.0 - overlap)), 1)
        xs = list(range(0, max(w - side, 0) + 1, step))
        if xs[-1] != max(w - side, 0):
            xs.append(max(w - side, 0))
        dets = self._detect_full(frame_bgr)
        margin = 4
        for xo in xs:
            crop = frame_bgr[ys : ys + side, xo : xo + side]
            for d in self._detect_full(crop):
                b = d.box
                cut = ((b[0] < margin and xo > 0) or (b[2] > side - margin and xo + side < w)
                       or (b[1] < margin and ys > 0) or (b[3] > side - margin and ys + side < h))
                if cut:
                    continue
                d.kp[:, 0] += xo
                d.kp[:, 1] += ys
                d.box[[0, 2]] += xo
                d.box[[1, 3]] += ys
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


def estimate_band(video: Path, times: list[float], det: "PoseDetector", n: int = 24, enhance: bool = True) -> tuple[float, float] | None:
    """Stage band (normalised y range of the dancers) from full-frame detections on `n` frames spread over the clip."""
    pick = [times[int(i)] for i in np.linspace(0, len(times) - 1, min(n, len(times)))]
    cys, hs = [], []
    for _, _, frame in ingest.iter_frames(video, pick):
        h = frame.shape[0]
        proc, _ = enhance_dark_stage(frame) if enhance else (frame, False)
        for d in det._detect_full(proc):
            bh = (d.box[3] - d.box[1]) / h
            if d.score >= 0.4 and 0.05 <= bh <= 0.7:
                cys.append((d.box[1] + d.box[3]) / 2 / h)
                hs.append(bh)
    if len(cys) < 8:
        return None
    # densest 70 % of the box centres = the stage band (audience heads / screens / lights fall outside it)
    c = np.sort(np.array(cys))
    k = max(int(0.7 * len(c)), 2)
    i = int(np.argmin(c[k - 1 :] - c[: len(c) - k + 1]))
    lo, hi = float(c[i]), float(c[i + k - 1])
    pad = 0.8 * float(np.median(hs))
    return (max(lo - pad, 0.0), min(hi + pad, 1.0))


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


def _detector_torso_anchor(det: Detection) -> np.ndarray:
    """Reference center of the target person from detector torso joints, else bbox center."""
    pts = det.kp[_TORSO_IDXS]
    ok = pts[:, 2] >= 0.3
    if int(ok.sum()) >= 2:
        return pts[ok, :2].mean(axis=0)
    return np.array([(det.box[0] + det.box[2]) / 2.0, (det.box[1] + det.box[3]) / 2.0], dtype=np.float32)


def _refined_torso_center(kp: np.ndarray) -> np.ndarray | None:
    pts = kp[_TORSO_IDXS]
    ok = pts[:, 2] >= 0.25
    if int(ok.sum()) < 2:
        return None
    return pts[ok, :2].mean(axis=0)


class TopDownPoseRefiner:
    """Per-person top-down crop pose estimator (RTMPose / ViTPose) with feature-level Flip TTA
    and a neighbor-bleed guard so crowded crops do not lock onto an adjacent dancer."""

    def __init__(self, model: str = "rtmpose-l", device: str = "auto", flip_tta: bool = True, _estimator=None):
        if model not in REFINE_MODELS:
            raise ValueError(f"unknown refine model: {model!r} (expected one of {list(REFINE_MODELS)})")
        spec = REFINE_MODELS[model]
        self.model_name = model
        self.kind = spec["kind"]
        self.input_size = spec["input_size"]
        self.flip_tta = bool(flip_tta)

        if _estimator is not None:
            self._est = _estimator
            self.provider = getattr(_estimator, "provider", "stub")
            return

        import onnxruntime as ort
        from rtmlib import RTMPose, ViTPose

        cls = RTMPose if self.kind == "rtmpose" else ViTPose
        providers = ort.get_available_providers()
        if device == "auto":
            # Empirically, CoreML speeds RTMPose up ~11x (0.14px parity), whereas ViT attention stays faster on CPU.
            chosen = "mps" if (self.kind == "rtmpose" and "CoreMLExecutionProvider" in providers) else "cpu"
        else:
            chosen = device
        try:
            self._est = cls(spec["url"], model_input_size=self.input_size, backend="onnxruntime", device=chosen)
            self.provider = self._est.session.get_providers()[0]
        except Exception as exc:
            print(f"[pose] refine {model} on {chosen} failed ({exc}); falling back to cpu", file=sys.stderr)
            self._est = cls(spec["url"], model_input_size=self.input_size, backend="onnxruntime", device="cpu")
            self.provider = self._est.session.get_providers()[0]

    def _infer_crop(self, img_bgr: np.ndarray, bbox_xyxy: np.ndarray, padding: float) -> tuple[list[np.ndarray], np.ndarray, np.ndarray]:
        from rtmlib.tools.pose_estimation.pre_processings import bbox_xyxy2cs, top_down_affine

        center, scale = bbox_xyxy2cs(bbox_xyxy, padding=padding)
        resized, scale_out = top_down_affine(self.input_size, scale, center, img_bgr)
        mean = np.asarray(self._est.mean, dtype=np.float32)
        std = np.asarray(self._est.std, dtype=np.float32)
        inp = (resized.astype(np.float32) - mean) / std
        return self._est.inference(inp), center, scale_out

    def infer_one(self, img_bgr: np.ndarray, img_flip: np.ndarray | None, bbox_xyxy: np.ndarray, padding: float = 1.25) -> np.ndarray:
        """Estimate (17, 3) pixel keypoints on one xyxy box, fusing mirrored features if `img_flip` is supplied."""
        w_img = img_bgr.shape[1]
        bbox = np.asarray(bbox_xyxy, dtype=np.float32)
        out_o, center, scale_o = self._infer_crop(img_bgr, bbox, padding)

        if self.kind == "rtmpose":
            from rtmlib.tools.pose_estimation.post_processings import get_simcc_maximum

            sx_o, sy_o = out_o[0], out_o[1]
            if img_flip is not None:
                bbox_f = np.array([w_img - 1 - bbox[2], bbox[1], w_img - 1 - bbox[0], bbox[3]], dtype=np.float32)
                out_f, _, _ = self._infer_crop(img_flip, bbox_f, padding)
                sx_f = swap_lr_channels(out_f[0][:, :, ::-1], axis=1)
                sy_f = swap_lr_channels(out_f[1], axis=1)
                sx = 0.5 * (sx_o + sx_f)
                sy = 0.5 * (sy_o + sy_f)
            else:
                sx, sy = sx_o, sy_o
            locs, scores = get_simcc_maximum(sx, sy)
            kpts = locs[0] / 2.0 / np.asarray(self.input_size, dtype=np.float32) * scale_o + center - scale_o / 2.0
            sc = np.clip(scores[0], 0.0, 1.0)
            return np.concatenate([kpts, sc[:, None]], axis=1).astype(np.float32)

        from rtmlib.tools.pose_estimation.post_processings import post_dark_udp

        hm_o = out_o[0]
        if img_flip is not None:
            bbox_f = np.array([w_img - 1 - bbox[2], bbox[1], w_img - 1 - bbox[0], bbox[3]], dtype=np.float32)
            out_f, _, _ = self._infer_crop(img_flip, bbox_f, padding)
            hm_f = swap_lr_channels(out_f[0][:, :, :, ::-1], axis=1)
            hm = 0.5 * (hm_o + hm_f)
        else:
            hm = hm_o
        n, k, h_hm, w_hm = hm.shape
        hm_r = hm.reshape((n, k, -1))
        idx = np.argmax(hm_r, axis=2).reshape((n, k, 1))
        scores = np.max(hm_r, axis=2).reshape((n, k, 1))
        coords = np.tile(idx, (1, 1, 2)).astype(np.float32)
        coords[..., 0] %= w_hm
        coords[..., 1] //= w_hm
        coords = np.where(np.tile(scores, (1, 1, 2)) > 0.0, coords, -1)
        coords = post_dark_udp(coords, hm.copy(), kernel=11)
        kpts = coords[0] / np.array([w_hm - 1, h_hm - 1], dtype=np.float32) * scale_o + center - scale_o / 2.0
        sc = np.clip(np.squeeze(scores, axis=2)[0], 0.0, 1.0)
        return np.concatenate([kpts, sc[:, None]], axis=1).astype(np.float32)

    def refine(self, frame_bgr: np.ndarray, dets: list[Detection], flip_tta: bool | None = None) -> list[Detection]:
        """Refine every detected person's keypoints; reject drifted crops that snap to a neighbor."""
        if not dets:
            return []
        use_tta = self.flip_tta if flip_tta is None else bool(flip_tta)
        img_flip = cv2.flip(frame_bgr, 1) if use_tta else None
        out: list[Detection] = []
        for d in dets:
            bw = max(float(d.box[2] - d.box[0]), 1.0)
            bh = max(float(d.box[3] - d.box[1]), 1.0)
            max_drift = 0.45 * max(bw, bh)
            anchor = _detector_torso_anchor(d)
            kp = self.infer_one(frame_bgr, img_flip, d.box, padding=1.25)
            rc = _refined_torso_center(kp)
            if rc is None or float(np.linalg.norm(rc - anchor)) > max_drift:
                kp_tight = self.infer_one(frame_bgr, img_flip, d.box, padding=1.05)
                rc_tight = _refined_torso_center(kp_tight)
                if rc_tight is not None and float(np.linalg.norm(rc_tight - anchor)) <= max_drift:
                    kp = kp_tight
                else:
                    kp = d.kp.copy()
            out.append(Detection(kp=kp, box=d.box.copy(), score=d.score))
        return out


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
    quality: str = "standard",
    refine: str = "rtmpose-l",
    flip_tta: bool = True,
    log=print,
) -> dict:
    """Detect people on every sampled frame (optionally with top-down crop refinement + flip TTA)."""
    w, h = meta["width"], meta["height"]
    times = ingest.sample_times(start, end, fps)
    log(f"[stage] model-load RTMO-{model}")
    det = PoseDetector(model=model, device=device, score_thr=score_thr)
    refiner = None
    if refine and refine != "none":
        log(f"[stage] model-load refine={refine}")
        refiner = TopDownPoseRefiner(model=refine, device=device, flip_tta=flip_tta)
    band = None
    if quality == "high":
        band = estimate_band(video, times, det, enhance=enhance)
        log(f"[pose] quality=high stage band y={band[0]:.2f}-{band[1]:.2f}" if band else "[pose] quality=high: no stage band found, using full frame + tiles")
    frames = []
    enhanced_frames = 0
    t_infer = 0.0
    t_wall = time.time()
    for i, t, frame in ingest.iter_frames(video, times):
        proc, was_enh = enhance_dark_stage(frame) if enhance else (frame, False)
        enhanced_frames += int(was_enh)
        t0 = time.time()
        dets = det.detect_band(proc, band) if band else det.detect(proc, tiles=tiles if quality != "high" else 3)
        if refiner is not None:
            dets = refiner.refine(proc, dets, flip_tta=flip_tta)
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
            "refine": refine or "none",
            "flipTta": bool(flip_tta and refine and refine != "none"),
            "refineProvider": refiner.provider if refiner else None,
            "enhancedFrames": enhanced_frames,
            "scoreThr": score_thr,
            "tiles": tiles,
            "quality": quality,
            "band": [round(band[0], 3), round(band[1], 3)] if band else None,
        },
        "timing": {
            "frames": len(frames),
            "wallSec": round(wall, 2),
            "pipelineFps": round(n / wall, 2) if wall > 0 else None,
            "inferenceFps": round(n / t_infer, 2) if t_infer > 0 else None,
        },
        "frames": frames,
    }
