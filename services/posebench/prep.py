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


def main() -> None:
    import supervision as sv
    from rtmlib import YOLOX
    from trackers import ByteTrackTracker

    det = YOLOX(DET_URL, model_input_size=(640, 640), backend="onnxruntime", device="cuda")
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
            boxes = det(frame)  # (N,4) xyxy; rtmlib YOLOX keeps person class, score-filtered
            boxes = np.asarray(boxes, dtype=float).reshape(-1, 4)
            # keep plausible person boxes only (drop tiny audience heads)
            h = boxes[:, 3] - boxes[:, 1] if len(boxes) else np.zeros(0)
            boxes = boxes[h > frame.shape[0] * 0.06] if len(boxes) else boxes
            d = sv.Detections(xyxy=boxes, confidence=np.full(len(boxes), 0.9))
            tr = tracker.update(d)
            rows = []
            if tr.tracker_id is not None:
                for b, tid in zip(tr.xyxy, tr.tracker_id):
                    if int(tid) >= 0:
                        rows.append([round(float(v), 1) for v in b] + [0.9, int(tid)])
            frames.append({"t": t, "boxes": rows})
        (out / "tracks.json").write_text(json.dumps({"fps": FPS, "size": size, "frames": frames}))
        ids = {r[5] for f in frames for r in f["boxes"]}
        print(f"{wid}: {len(frames)} frames, {len(ids)} track ids", flush=True)


if __name__ == "__main__":
    main()
