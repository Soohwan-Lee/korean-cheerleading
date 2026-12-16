"""Stage 1: sample frames for each window, detect people (YOLOX-x HumanArt), track (ByteTrack).

Output per window in <work_root>/<window>/:
  frames/000000.jpg ...      sampled frames (FPS)
  tracks.json                {"fps", "size", "frames": [{"t", "boxes": [[x1,y1,x2,y2,score,track_id], ...]}]}
Every pose model then runs top-down on exactly these boxes, so only the pose model differs.
"""

from __future__ import annotations

import json
import sys

import cv2
import numpy as np

from clips import FPS, load_windows, media_root, window_id, work_root

DET_URL = "https://download.openmmlab.com/mmpose/v1/projects/rtmposev1/onnx_sdk/yolox_x_8xb8-300e_humanart-a39d44ed.zip"


def sample_frames(video: str, start: float, end: float, fps: float):
    cap = cv2.VideoCapture(video)
    src_fps = cap.get(cv2.CAP_PROP_FPS)
    cap.set(cv2.CAP_PROP_POS_MSEC, start * 1000.0)
    t_next = start
    while True:
        ok, frame = cap.read()
        if not ok:
            break
        t = cap.get(cv2.CAP_PROP_POS_MSEC) / 1000.0
        if t > end:
            break
        if t + 0.5 / src_fps >= t_next:
            yield round(t_next, 4), frame
            t_next += 1.0 / fps
    cap.release()


DET_LOW = 0.1  # keep weak detections too: ByteTrack's second stage uses them to keep partly hidden dancers


def scored_detector(url: str, low: float):
    """rtmlib's YOLOX returns boxes only, filtered at 0.7 (or 0.3 for an ONNX with built-in NMS), so a
    dancer half hidden behind another scored below that was never detected, and every box went to the
    tracker as confidence 0.9. This keeps the real score and boxes down to `low`."""
    import torch  # noqa: F401  (import torch before onnxruntime, see PROGRESS.md)
    from rtmlib import YOLOX
    from rtmlib.tools.object_detection.post_processings import multiclass_nms

    class ScoredYOLOX(YOLOX):
        def postprocess(self, outputs, ratio=1.0):
            if outputs.shape[-1] == 5:  # NMS inside the ONNX model
                b, sc = outputs[0, :, :4] / ratio, outputs[0, :, 4]
                keep = sc > low
                return b[keep], sc[keep]
            grids, strides_ = [], []
            for stride in (8, 16, 32):
                hs, ws = self.model_input_size[0] // stride, self.model_input_size[1] // stride
                xv, yv = np.meshgrid(np.arange(ws), np.arange(hs))
                grids.append(np.stack((xv, yv), 2).reshape(1, -1, 2))
                strides_.append(np.full((1, hs * ws, 1), stride))
            grids, strides_ = np.concatenate(grids, 1), np.concatenate(strides_, 1)
            outputs[..., :2] = (outputs[..., :2] + grids) * strides_
            outputs[..., 2:4] = np.exp(outputs[..., 2:4]) * strides_
            pr = outputs[0]
            bx = pr[:, :4]
            xyxy = np.stack([bx[:, 0] - bx[:, 2] / 2, bx[:, 1] - bx[:, 3] / 2, bx[:, 0] + bx[:, 2] / 2, bx[:, 1] + bx[:, 3] / 2], 1) / ratio
            dets, _ = multiclass_nms(xyxy, pr[:, 4:5] * pr[:, 5:], nms_thr=self.nms_thr, score_thr=low)
            if dets is None:
                return np.zeros((0, 4)), np.zeros(0)
            person = dets[:, 5].astype(int) == 0
            return dets[person, :4], dets[person, 4]

    return ScoredYOLOX(url, model_input_size=(640, 640), backend="onnxruntime", device="cuda")


def main() -> None:
    import supervision as sv
    from trackers import ByteTrackTracker

    det = scored_detector(DET_URL, DET_LOW)
    only = set(sys.argv[1:])
    for clip, start, end, _why in load_windows():
        wid = window_id(clip, start, end)
        if only and wid not in only and clip not in only:
            continue
        out = work_root() / wid
        (out / "frames").mkdir(parents=True, exist_ok=True)
        tracker = ByteTrackTracker(
            lost_track_buffer=int(FPS * 1.5), frame_rate=FPS, track_activation_threshold=0.4,
            minimum_consecutive_frames=1, minimum_iou_threshold=0.1, high_conf_det_threshold=0.5,
        )
        frames = []
        size = None
        for i, (t, frame) in enumerate(sample_frames(str(media_root() / "corpus" / f"{clip}.mp4"), start, end, FPS)):
            size = [frame.shape[1], frame.shape[0]]
            cv2.imwrite(str(out / "frames" / f"{i:06d}.jpg"), frame, [cv2.IMWRITE_JPEG_QUALITY, 95])
            boxes, scores = det(frame)  # (N,4) xyxy + real scores, down to DET_LOW
            boxes, scores = np.asarray(boxes, dtype=float).reshape(-1, 4), np.asarray(scores, dtype=float).reshape(-1)
            # keep plausible person boxes only (drop tiny audience heads)
            keep = (boxes[:, 3] - boxes[:, 1]) > frame.shape[0] * 0.06
            boxes, scores = boxes[keep], scores[keep]
            d = sv.Detections(xyxy=boxes, confidence=scores)
            tr = tracker.update(d)
            rows = []
            if tr.tracker_id is not None:
                conf = tr.confidence if tr.confidence is not None else np.full(len(tr.xyxy), np.nan)
                for b, c, tid in zip(tr.xyxy, conf, tr.tracker_id):
                    if int(tid) >= 0:
                        rows.append([round(float(v), 1) for v in b] + [round(float(c), 3), int(tid)])
            frames.append({"t": t, "boxes": rows})
        (out / "tracks.json").write_text(json.dumps({"fps": FPS, "size": size, "frames": frames}))
        ids = {r[5] for f in frames for r in f["boxes"]}
        print(f"{wid}: {len(frames)} frames, {len(ids)} track ids", flush=True)


if __name__ == "__main__":
    main()
