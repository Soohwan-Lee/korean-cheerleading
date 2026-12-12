"""Stage 4a: short-term tracking (Roboflow `trackers` ByteTrack) -> tracklets."""

from __future__ import annotations

import numpy as np


def build_tracklets(frames: list[dict], fps: float, width: int, height: int, min_len: int = 3) -> dict[str, list[list[int]]]:
    """Run ByteTrack over cached detections.

    Returns {"t1": [[frame_idx, det_idx], ...], ...}; ids are assigned in order of first
    appearance so they are stable across reruns on the same cache. Tracklets shorter than
    `min_len` samples are dropped.
    """
    import supervision as sv
    from trackers import ByteTrackTracker

    tracker = ByteTrackTracker(
        lost_track_buffer=int(max(fps * 1.0, 8)),
        frame_rate=fps,
        track_activation_threshold=0.5,
        minimum_consecutive_frames=1,
        minimum_iou_threshold=0.1,
        high_conf_det_threshold=0.5,
    )
    raw: dict[int, list[list[int]]] = {}
    for fi, fr in enumerate(frames):
        dets = fr["dets"]
        if not dets:
            xyxy = np.zeros((0, 4), dtype=float)
            conf = np.zeros((0,), dtype=float)
            idx = np.zeros((0,), dtype=int)
        else:
            xyxy = np.array([[d["box"][0] * width, d["box"][1] * height, d["box"][2] * width, d["box"][3] * height] for d in dets], dtype=float)
            conf = np.array([d["score"] for d in dets], dtype=float)
            idx = np.arange(len(dets))
        det = sv.Detections(xyxy=xyxy, confidence=conf, data={"det_idx": idx})
        out = tracker.update(det)
        if out.tracker_id is None:
            continue
        for tid, di in zip(out.tracker_id, out.data["det_idx"]):
            if int(tid) < 0:
                continue
            raw.setdefault(int(tid), []).append([fi, int(di)])
    pieces: list[list[list[int]]] = []
    for members in raw.values():
        pieces.extend(split_on_jumps(members, frames, width, height))
    pieces.sort(key=lambda m: (m[0][0], m[0][1]))
    result: dict[str, list[list[int]]] = {}
    k = 1
    for members in pieces:
        if len(members) < min_len:
            continue
        result[f"t{k}"] = members
        k += 1
    return result


def split_on_jumps(members: list[list[int]], frames: list[dict], width: int, height: int, max_jump: float = 0.9) -> list[list[list[int]]]:
    """Split a tracklet where the person centre jumps more than `max_jump` body heights between
    consecutive samples (an ID swap inside the online tracker)."""
    if len(members) < 2:
        return [members]
    pieces: list[list[list[int]]] = [[members[0]]]
    prev = None
    for m in members:
        b = frames[m[0]]["dets"][m[1]]["box"]
        cx, cy = (b[0] + b[2]) / 2 * width, (b[1] + b[3]) / 2 * height
        h = max((b[3] - b[1]) * height, 1.0)
        if prev is not None and m is not members[0]:
            d = float(np.hypot(cx - prev[0], cy - prev[1])) / max(h, prev[2] * 0.5)
            gap = m[0] - pieces[-1][-1][0]
            if d > max_jump * max(gap, 1) ** 0.5 * 1.0:
                pieces.append([])
        if not pieces[-1] or pieces[-1][-1] is not m:
            pieces[-1].append(m)
        prev = (cx, cy, h)
    return pieces
