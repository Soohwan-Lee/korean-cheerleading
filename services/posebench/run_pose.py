"""Stage 2: run one pose model top-down on the shared tracks of every window.

    uv run python run_pose.py <model> [window ...]

Writes <work_root>/<window>/pose_<model>.npz with
  kp     float32 (F, T, 25, 3)  x, y (pixels), score; NaN where the model has no such point
  tids   int32   (T,)           ByteTrack ids (column order)
  sec    float                  wall seconds for the window (inference only)
The 25 KC points are KC_POINTS below: COCO-17 body + per hand thumb tip / index MCP / middle tip / pinky MCP.
"""

from __future__ import annotations

import json
import os
import sys
import time
from pathlib import Path

import torch  # noqa: F401  (load CUDA/cuDNN DLLs before onnxruntime on Windows)
import cv2
import numpy as np

from clips import load_windows, window_id, work_root

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "analyzer" / "src"))

KC_POINTS = [
    "nose", "l_eye", "r_eye", "l_ear", "r_ear", "l_sho", "r_sho", "l_elb", "r_elb", "l_wri", "r_wri",
    "l_hip", "r_hip", "l_kne", "r_kne", "l_ank", "r_ank",
    "l_thumb_tip", "l_index_mcp", "l_middle_tip", "l_pinky_mcp",
    "r_thumb_tip", "r_index_mcp", "r_middle_tip", "r_pinky_mcp",
]
NK = len(KC_POINTS)

# COCO-WholeBody 133 -> KC (hands: 91 = left wrist block start, 112 = right)
WB_MAP = list(range(17)) + [91 + 4, 91 + 5, 91 + 12, 91 + 17, 112 + 4, 112 + 5, 112 + 12, 112 + 17]
# Sapiens2 / Goliath 308 -> KC
G_MAP = [0, 1, 2, 3, 4, 5, 6, 7, 8, 62, 41, 9, 10, 11, 12, 13, 14,
         42, 49, 50, 61,   # left: thumb4 (tip), forefinger third joint (MCP), middle4 (tip), pinky third joint (MCP)
         21, 28, 29, 40]   # right


class Runner:
    name = ""

    def __call__(self, img: np.ndarray, boxes: np.ndarray) -> np.ndarray:  # (N,4) xyxy -> (N,25,3)
        raise NotImplementedError


class RtmposeTTA(Runner):
    """The analyzer's current refine model (rtmpose-l body7 + feature-level flip TTA + bleed guard)."""

    def __init__(self, model: str = "rtmpose-l"):
        from kc_analyzer.pose import TopDownPoseRefiner
        self.r = TopDownPoseRefiner(model=model, device="cuda", flip_tta=True)

    def __call__(self, img, boxes):
        flip = cv2.flip(img, 1)
        out = np.full((len(boxes), NK, 3), np.nan, np.float32)
        for i, b in enumerate(boxes):
            out[i, :17] = self.r.infer_one(img, flip, b, padding=1.25)
        return out


class Rtmw(Runner):
    """RTMW-x whole-body (133 kp), rtmlib, no TTA."""

    URL = "https://download.openmmlab.com/mmpose/v1/projects/rtmw/onnx_sdk/rtmw-dw-x-l_simcc-cocktail14_270e-384x288_20231122.zip"

    def __init__(self):
        from rtmlib import RTMPose
        self.m = RTMPose(self.URL, model_input_size=(288, 384), backend="onnxruntime", device="cuda")

    def __call__(self, img, boxes):
        if len(boxes) == 0:
            return np.zeros((0, NK, 3), np.float32)
        kp, sc = self.m(img, bboxes=[list(b) for b in boxes])
        return np.concatenate([kp[:, WB_MAP], np.clip(sc[:, WB_MAP], 0, 1)[..., None]], axis=2).astype(np.float32)


def _xywh(boxes: np.ndarray) -> list[list[float]]:
    return [[float(b[0]), float(b[1]), float(b[2] - b[0]), float(b[3] - b[1])] for b in boxes]


class VitPosePlus(Runner):
    """ViTPose++-H (transformers, COCO head), flip TTA off (processor has none)."""

    def __init__(self, repo: str = "usyd-community/vitpose-plus-huge"):
        from transformers import AutoProcessor, VitPoseForPoseEstimation
        self.p = AutoProcessor.from_pretrained(repo)
        self.m = VitPoseForPoseEstimation.from_pretrained(repo, torch_dtype=torch.float16).cuda().eval()

    @torch.inference_mode()
    def __call__(self, img, boxes):
        if len(boxes) == 0:
            return np.zeros((0, NK, 3), np.float32)
        rgb = np.ascontiguousarray(img[:, :, ::-1])
        bx = [_xywh(boxes)]
        inp = self.p(rgb, boxes=bx, return_tensors="pt").to("cuda")
        inp["pixel_values"] = inp["pixel_values"].half()
        out = self.m(**inp, dataset_index=torch.zeros(len(boxes), dtype=torch.long, device="cuda"))
        out.heatmaps = out.heatmaps.float()
        res = self.p.post_process_pose_estimation(out, boxes=bx)[0]
        arr = np.full((len(boxes), NK, 3), np.nan, np.float32)
        for i, r in enumerate(res):
            arr[i, :17, :2] = r["keypoints"].float().cpu().numpy()
            arr[i, :17, 2] = r["scores"].float().cpu().numpy()
        return arr


class Sapiens2(Runner):
    """Sapiens2 pose (308 kp, transformers), flip TTA via outputs_flipped."""

    def __init__(self, size: str = "1b", tta: bool = True):
        from transformers import AutoProcessor, Sapiens2ForPoseEstimation
        repo = f"facebook/sapiens2-pose-{size}"
        self.p = AutoProcessor.from_pretrained(repo)
        self.m = Sapiens2ForPoseEstimation.from_pretrained(repo, torch_dtype=torch.bfloat16).cuda().eval()
        self.tta = tta

    @torch.inference_mode()
    def __call__(self, img, boxes):
        if len(boxes) == 0:
            return np.zeros((0, NK, 3), np.float32)
        rgb = np.ascontiguousarray(img[:, :, ::-1])
        bx = [_xywh(boxes)]
        inp = self.p(rgb, boxes=bx, return_tensors="pt").to("cuda")
        pv = inp["pixel_values"].to(torch.bfloat16)
        out = self.m(pixel_values=pv)
        out_f = self.m(pixel_values=torch.flip(pv, dims=[3])) if self.tta else None
        res = self.p.post_process_pose_estimation(out, boxes=bx, outputs_flipped=out_f)[0]
        arr = np.full((len(boxes), NK, 3), np.nan, np.float32)
        for i, r in enumerate(res):
            k = r["keypoints"].float().cpu().numpy()
            s = r["scores"].float().cpu().numpy()
            arr[i, :, :2] = k[G_MAP]
            arr[i, :, 2] = np.clip(s[G_MAP], 0, 1)
        return arr


class Sam3dBody(Runner):
    """SAM 3D Body (MHR70 keypoints; first 70 share Goliath order). Needs PYTHONPATH=<sam-3d-body repo>
    and the `sam3d` dependency group. 2D keypoints are the model's projections; it has no per-point score,
    so score = 1 for every point (the model always returns a full body). 3D keypoints go to `self.last3d`."""

    # small per-person outputs kept for later use (MHR rotations/shape drive the 3D avatar)
    PARAM_MAX = 1024

    def __init__(self, repo: str = "facebook/sam-3d-body-dinov3", mode: str = "full"):
        import io
        import contextlib
        from sam_3d_body import SAM3DBodyEstimator, load_sam_3d_body_hf
        model, cfg = load_sam_3d_body_hf(repo)
        self.est = SAM3DBodyEstimator(sam_3d_body_model=model, model_cfg=cfg)
        self._quiet = lambda: contextlib.redirect_stdout(io.StringIO())
        self.mode = mode  # "full" = body + hand decoders; "body" = body decoder only (~3.7x faster)
        self.last3d = None
        self.last_params: list[dict] = []

    @torch.inference_mode()
    def __call__(self, img, boxes):
        n = len(boxes)
        arr = np.full((n, NK, 3), np.nan, np.float32)
        self.last3d = np.full((n, NK, 3), np.nan, np.float32)
        if n == 0:
            return arr
        rgb = np.ascontiguousarray(img[:, :, ::-1])
        with self._quiet():
            outs = self.est.process_one_image(rgb, bboxes=np.asarray(boxes, np.float32), inference_type=self.mode)
        self.last_params = []
        for i, o in enumerate(outs[:n]):
            self.last_params.append({
                k: np.asarray(v, np.float32) for k, v in o.items()
                if k not in ("pred_keypoints_2d", "pred_keypoints_3d", "pred_vertices")
                and np.ndim(v) > 0 and np.size(v) <= self.PARAM_MAX
                and np.issubdtype(np.asarray(v).dtype, np.number)
            })
            k2 = np.asarray(o["pred_keypoints_2d"], np.float32)
            k3 = np.asarray(o["pred_keypoints_3d"], np.float32)
            arr[i, :, :2] = k2[G_MAP, :2]
            arr[i, :, 2] = 1.0
            self.last3d[i] = k3[G_MAP]
        return arr


class Rtmw3d(Runner):
    """RTMW3D-x (rtmlib, 133 whole-body points with a z coordinate, Apache-2.0)."""

    URL = "https://huggingface.co/Soykaf/RTMW3D-x/resolve/main/onnx/rtmw3d-x_8xb64_cocktail14-384x288-b0a0eab7_20240626.onnx"

    def __init__(self):
        from rtmlib import RTMPose3d
        self.m = RTMPose3d(self.URL, model_input_size=(288, 384), backend="onnxruntime", device="cuda")
        self.last3d = None

    def __call__(self, img, boxes):
        n = len(boxes)
        self.last3d = np.full((n, NK, 3), np.nan, np.float32)
        if n == 0:
            return np.zeros((0, NK, 3), np.float32)
        k3, sc, _simcc, k2 = self.m(img, bboxes=[list(b) for b in boxes])
        self.last3d[:] = k3[:, WB_MAP, :3]
        return np.concatenate([k2[:, WB_MAP, :2], np.clip(sc[:, WB_MAP], 0, 1)[..., None]], axis=2).astype(np.float32)


class Nlf(Runner):
    """NLF (Neural Localizer Fields, NeurIPS 2024; github.com/isarandi/nlf, torchscript release v0.3.2, code MIT,
    weights non-commercial research), top-down on our boxes (estimate_smpl_batched, boxes as x, y, w, h).
    SMPL output mapped to the 25 KC points: body joints from the SMPL joints, face and fingertips from the
    usual SMPL vertex ids (nose 332, eyes 2800 / 6260, ears 583 / 4071; thumb 2746 / 6191, middle 2445 / 5905);
    the index / pinky knuckles are approximated by the SMPL hand joint. 3D in metres (camera frame)."""

    PATH = os.path.join(os.environ.get("KC_MEDIA_ROOT", ""), "third_party", "nlf", "nlf_l_multi_0.3.2.torchscript")
    # per KC point: ("j", SMPL joint) or ("v", SMPL vertex)
    SRC = (("v", 332), ("v", 2800), ("v", 6260), ("v", 583), ("v", 4071), ("j", 16), ("j", 17), ("j", 18), ("j", 19),
           ("j", 20), ("j", 21), ("j", 1), ("j", 2), ("j", 4), ("j", 5), ("j", 7), ("j", 8),
           ("v", 2746), ("j", 22), ("v", 2445), ("j", 22), ("v", 6191), ("j", 23), ("v", 5905), ("j", 23))

    def __init__(self):
        import torchvision  # noqa: F401  (registers the nms op the torchscript calls)
        torch.set_grad_enabled(False)
        self.m = torch.jit.load(self.PATH, map_location="cuda")
        self.last3d = None

    def __call__(self, img, boxes):
        n = len(boxes)
        self.last3d = np.full((n, NK, 3), np.nan, np.float32)
        arr = np.full((n, NK, 3), np.nan, np.float32)
        if n == 0:
            return arr
        x = torch.from_numpy(np.ascontiguousarray(img[:, :, ::-1])).permute(2, 0, 1)[None].cuda()
        b = np.asarray(boxes, np.float32)
        xywh = torch.tensor(np.c_[b[:, :2], b[:, 2:4] - b[:, :2]], device="cuda")
        out = self.m.estimate_smpl_batched(x, [xywh])
        j2, v2 = out["joints2d"][0].cpu().numpy(), out["vertices2d"][0].cpu().numpy()
        j3, v3 = out["joints3d"][0].cpu().numpy() / 1000, out["vertices3d"][0].cpu().numpy() / 1000
        for k, (kind, i) in enumerate(self.SRC):
            arr[:, k, :2] = (j2 if kind == "j" else v2)[:, i]
            self.last3d[:, k] = (j3 if kind == "j" else v3)[:, i]
        arr[:, :, 2] = 1.0
        return arr


def make(name: str) -> Runner:
    if name == "rtmw3d-x":
        return Rtmw3d()
    if name == "nlf-l":
        return Nlf()
    if name == "sam3d-body":
        return Sam3dBody()
    if name == "sam3d-body-fast":
        return Sam3dBody(mode="body")
    if name == "rtmpose-l-tta":
        return RtmposeTTA("rtmpose-l")
    if name == "rtmw-x":
        return Rtmw()
    if name == "vitpose-h":
        return VitPosePlus()
    if name.startswith("sapiens2-"):
        return Sapiens2(name.split("-", 1)[1])
    raise SystemExit(f"unknown model {name}")


def main() -> None:
    name = sys.argv[1]
    only = set(sys.argv[2:])
    runner = make(name)
    for clip, start, end, _ in load_windows():
        wid = window_id(clip, start, end)
        if only and wid not in only and clip not in only:
            continue
        d = work_root() / wid
        tr = json.loads((d / "tracks.json").read_text())
        tids = sorted({int(r[5]) for f in tr["frames"] for r in f["boxes"]})
        col = {t: i for i, t in enumerate(tids)}
        kp = np.full((len(tr["frames"]), len(tids), NK, 3), np.nan, np.float32)
        kp3 = np.full_like(kp, np.nan)
        params: dict[str, np.ndarray] = {}
        sec = 0.0
        for fi, f in enumerate(tr["frames"]):
            if not f["boxes"]:
                continue
            img = cv2.imread(str(d / "frames" / f"{fi:06d}.jpg"))
            boxes = np.array([r[:4] for r in f["boxes"]], np.float32)
            t0 = time.perf_counter()
            res = runner(img, boxes)
            sec += time.perf_counter() - t0
            for j, (r, k) in enumerate(zip(f["boxes"], res)):
                kp[fi, col[int(r[5])]] = k
                if getattr(runner, "last3d", None) is not None:
                    kp3[fi, col[int(r[5])]] = runner.last3d[j]
                for key, v in (getattr(runner, "last_params", None) or [{}] * len(res))[j].items():
                    if key not in params:
                        params[key] = np.full((len(tr["frames"]), len(tids), *v.shape), np.nan, np.float32)
                    params[key][fi, col[int(r[5])]] = v
        extra = {"kp3d": kp3} if not np.isnan(kp3).all() else {}
        extra.update({f"mhr_{k}": v for k, v in params.items()})
        np.savez_compressed(d / f"pose_{name}.npz", kp=kp, tids=np.array(tids, np.int32), sec=sec, **extra)
        n = sum(len(f["boxes"]) for f in tr["frames"])
        print(f"{name} {wid}: {n} person-crops in {sec:.1f}s ({n / max(sec, 1e-6):.1f} crops/s)", flush=True)


if __name__ == "__main__":
    main()
