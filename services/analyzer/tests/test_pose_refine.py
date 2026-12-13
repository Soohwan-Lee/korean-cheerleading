"""Unit tests for top-down crop pose refinement, Flip TTA symmetry, neighbor-bleed guard, and cache matching."""

from __future__ import annotations

import numpy as np

from kc_analyzer import cli, pipeline
from kc_analyzer.config import L_HIP, L_SHO, L_WRI, NOSE, R_HIP, R_SHO, R_WRI
from kc_analyzer.pose import Detection, TopDownPoseRefiner, swap_lr_channels


def _make_det(box=(100.0, 40.0, 220.0, 340.0)) -> Detection:
    kp = np.zeros((17, 3), dtype=np.float32)
    cx, cy = (box[0] + box[2]) / 2.0, (box[1] + box[3]) / 2.0
    kp[:, 0] = cx
    kp[:, 1] = cy
    kp[L_SHO, :2] = [cx + 22, box[1] + 70]
    kp[R_SHO, :2] = [cx - 22, box[1] + 70]
    kp[L_HIP, :2] = [cx + 16, box[1] + 170]
    kp[R_HIP, :2] = [cx - 16, box[1] + 170]
    kp[NOSE, :2] = [cx, box[1] + 30]
    kp[:, 2] = 0.85
    return Detection(kp=kp, box=np.array(box, dtype=np.float32), score=0.9)


class _StubSimccEstimator:
    """Equivariant SimCC stub: locates a high cyan-channel target and low red-channel target by image geometry."""

    def __init__(self, peak_val: float = 0.92):
        self.mean = (0.0, 0.0, 0.0)
        self.std = (1.0, 1.0, 1.0)
        self.peak_val = peak_val
        self.calls: list[np.ndarray] = []

    def inference(self, img: np.ndarray):
        self.calls.append(img.copy())
        wx, wy = 192 * 2, 256 * 2
        sx = np.zeros((1, 17, wx), dtype=np.float32)
        sy = np.zeros((1, 17, wy), dtype=np.float32)
        # Marker 0 (channel 0) = raised arm; Marker 2 (channel 2) = lowered arm.
        y0, x0 = np.where(img[:, :, 0] > 100)
        y2, x2 = np.where(img[:, :, 2] > 100)
        mx0, my0 = (float(x0.mean()), float(y0.mean())) if len(x0) else (120.0, 60.0)
        mx2, my2 = (float(x2.mean()), float(y2.mean())) if len(x2) else (72.0, 120.0)
        # Equivariant anatomy rule: whichever side of crop center (96) is viewer-right gets L_*, viewer-left gets R_*
        marker0_on_right = mx0 >= 96.0
        pts = {
            NOSE: (96.0, 50.0),
            L_SHO: (118.0, 80.0),
            R_SHO: (74.0, 80.0),
            L_WRI: (mx0, my0) if marker0_on_right else (mx2, my2),
            R_WRI: (mx2, my2) if marker0_on_right else (mx0, my0),
            L_HIP: (112.0, 160.0),
            R_HIP: (80.0, 160.0),
        }
        for j in range(17):
            px, py = pts.get(j, (96.0, 128.0))
            bx = int(np.clip(round(px * 2.0), 0, wx - 1))
            by = int(np.clip(round(py * 2.0), 0, wy - 1))
            sx[0, j, bx] = self.peak_val
            sy[0, j, by] = self.peak_val
        return [sx, sy]


class _StubHeatmapEstimator:
    """Equivariant 2D heatmap stub (ViTPose layout: (1, 17, 64, 48))."""

    def __init__(self, peak_val: float = 0.88):
        self.mean = (0.0, 0.0, 0.0)
        self.std = (1.0, 1.0, 1.0)
        self.peak_val = peak_val

    def inference(self, img: np.ndarray):
        hm = np.zeros((1, 17, 64, 48), dtype=np.float32)
        y0, x0 = np.where(img[:, :, 0] > 100)
        y2, x2 = np.where(img[:, :, 2] > 100)
        mx0, my0 = (float(x0.mean()), float(y0.mean())) if len(x0) else (120.0, 60.0)
        mx2, my2 = (float(x2.mean()), float(y2.mean())) if len(x2) else (72.0, 120.0)
        marker0_on_right = mx0 >= 96.0
        pts = {
            NOSE: (96.0, 50.0),
            L_SHO: (118.0, 80.0),
            R_SHO: (74.0, 80.0),
            L_WRI: (mx0, my0) if marker0_on_right else (mx2, my2),
            R_WRI: (mx2, my2) if marker0_on_right else (mx0, my0),
            L_HIP: (112.0, 160.0),
            R_HIP: (80.0, 160.0),
        }
        for j in range(17):
            px, py = pts.get(j, (96.0, 128.0))
            gx = int(np.clip(round(px / 192.0 * 47.0), 0, 47))
            gy = int(np.clip(round(py / 256.0 * 63.0), 0, 63))
            for dy in (-1, 0, 1):
                for dx in (-1, 0, 1):
                    xx, yy = np.clip(gx + dx, 0, 47), np.clip(gy + dy, 0, 63)
                    hm[0, j, yy, xx] = self.peak_val if (dx == 0 and dy == 0) else self.peak_val * 0.5
        return [hm]


def test_swap_lr_channels_is_an_involution():
    arr = np.arange(17 * 4, dtype=np.float32).reshape(1, 17, 4)
    swapped = swap_lr_channels(arr, axis=1)
    assert not np.array_equal(swapped, arr)
    np.testing.assert_array_equal(swap_lr_channels(swapped, axis=1), arr)


def test_simcc_flip_tta_fuses_symmetrically_and_clamps_confidence():
    img = np.zeros((400, 400, 3), dtype=np.uint8)
    # Channel 0 (raised high-V L_WRI) on viewer-right; Channel 2 (low R_WRI) on viewer-left
    img[75:95, 195:215, 0] = 200
    img[240:260, 105:125, 2] = 200
    det = _make_det((100.0, 40.0, 220.0, 340.0))
    est = _StubSimccEstimator(peak_val=1.35)  # intentionally > 1.0 raw SimCC logit
    refiner = TopDownPoseRefiner("rtmpose-l", flip_tta=True, _estimator=est)
    out = refiner.refine(img, [det])
    assert len(est.calls) == 2
    kp = out[0].kp
    assert kp[:, 2].min() >= 0.0 and kp[:, 2].max() <= 1.0
    # After Flip TTA fusion, raised arm stays L_WRI (viewer-right & higher) and lowered arm stays R_WRI (viewer-left & lower)
    assert kp[L_SHO, 0] > kp[R_SHO, 0]
    assert kp[L_WRI, 0] > 180.0 and kp[L_WRI, 1] < 110.0
    assert kp[R_WRI, 0] < 140.0 and kp[R_WRI, 1] > 220.0


def test_vitpose_heatmap_flip_tta_fuses_symmetrically():
    img = np.zeros((400, 400, 3), dtype=np.uint8)
    img[75:95, 195:215, 0] = 200
    img[240:260, 105:125, 2] = 200
    det = _make_det((100.0, 40.0, 220.0, 340.0))
    refiner = TopDownPoseRefiner("vitpose-b", flip_tta=True, _estimator=_StubHeatmapEstimator(peak_val=0.9))
    out = refiner.refine(img, [det])
    kp = out[0].kp
    assert kp[L_SHO, 0] > kp[R_SHO, 0]
    assert kp[L_WRI, 0] > 180.0 and kp[L_WRI, 1] < 110.0
    assert kp[R_WRI, 0] < 140.0 and kp[R_WRI, 1] > 220.0
    assert kp[:, 2].max() <= 1.0


def test_neighbor_bleed_guard_retries_tight_and_falls_back_to_detector():
    img = np.zeros((400, 400, 3), dtype=np.uint8)
    det = _make_det((100.0, 50.0, 200.0, 300.0))
    seen_paddings = []

    class _BleedRefiner(TopDownPoseRefiner):
        def infer_one(self, img_bgr, img_flip, bbox_xyxy, padding=1.25):
            seen_paddings.append(padding)
            kp = det.kp.copy()
            if padding > 1.1:
                # Wide crop drifts onto neighbor +200px to the right (> 0.45 * 250 = 112.5px)
                kp[[L_SHO, R_SHO, L_HIP, R_HIP], 0] += 200.0
            return kp

    r = _BleedRefiner("rtmpose-l", flip_tta=False, _estimator=_StubSimccEstimator())
    res = r.refine(img, [det])
    assert seen_paddings == [1.25, 1.05]
    np.testing.assert_allclose(res[0].kp[:, :2], det.kp[:, :2])

    # Always drifted -> fall back cleanly to original detector keypoints
    class _AlwaysDriftRefiner(TopDownPoseRefiner):
        def infer_one(self, img_bgr, img_flip, bbox_xyxy, padding=1.25):
            kp = det.kp.copy()
            kp[[L_SHO, R_SHO, L_HIP, R_HIP], 0] += 180.0
            kp[NOSE, 0] = 999.0  # distinguishable marker if leaked
            return kp

    r2 = _AlwaysDriftRefiner("rtmpose-l", flip_tta=False, _estimator=_StubSimccEstimator())
    res2 = r2.refine(img, [det])
    assert res2[0].kp[NOSE, 0] != 999.0
    np.testing.assert_array_equal(res2[0].kp, det.kp)


def test_pose_cache_matches_invalidates_on_refine_or_tta_change():
    p = pipeline.Params(clip_id="c", video="v.mp4", pose_model="m", refine="rtmpose-l", flip_tta=True)
    raw = {
        "samplingFps": 15.0,
        "span": [0.0, 10.0],
        "pipeline": {"pose": "rtmlib RTMO-m", "tiles": 1, "quality": "standard", "refine": "rtmpose-l", "flipTta": True},
    }
    assert pipeline.pose_cache_matches(raw, p, 0.0, 10.0)
    assert not pipeline.pose_cache_matches(raw, pipeline.Params(clip_id="c", video="v.mp4", refine="none"), 0.0, 10.0)
    assert not pipeline.pose_cache_matches(raw, pipeline.Params(clip_id="c", video="v.mp4", refine="rtmpose-l", flip_tta=False), 0.0, 10.0)
    old_raw = {"samplingFps": 15.0, "span": [0.0, 10.0], "pipeline": {"pose": "rtmlib RTMO-m", "tiles": 1, "quality": "standard"}}
    assert not pipeline.pose_cache_matches(old_raw, p, 0.0, 10.0)
    assert pipeline.pose_cache_matches(old_raw, pipeline.Params(clip_id="c", video="v.mp4", refine="none"), 0.0, 10.0)


def test_cli_passes_refine_and_flip_tta_flags(monkeypatch):
    captured = {}
    monkeypatch.setattr(pipeline, "run_video", lambda p: captured.update(refine=p.refine, flip_tta=p.flip_tta))
    assert cli.main(["video", "demo.mp4", "--refine", "rtmpose-x", "--no-flip-tta"]) == 0
    assert captured == {"refine": "rtmpose-x", "flip_tta": False}
