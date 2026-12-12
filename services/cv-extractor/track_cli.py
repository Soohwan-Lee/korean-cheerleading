"""2026 multi-person pose + ByteTrack extractor with stage enhancement and temporal recovery."""

from __future__ import annotations

import argparse
import json
import math
import time
from pathlib import Path

import cv2
import numpy as np

from temporal_filter import (
    check_anatomical_arm,
    classify_upper_pose,
    filter_angle_series,
    filter_foreground_boxes,
    flag_overlap_risk,
)


def enhance_dark_stage(frame_bgr: np.ndarray) -> tuple[np.ndarray, bool]:
    """Lift dark auditorium contrast via LAB CLAHE + mild gamma when mean luminance is low."""
    mean_luma = float(np.mean(frame_bgr))
    if mean_luma >= 95.0:
        return frame_bgr, False

    lab = cv2.cvtColor(frame_bgr, cv2.COLOR_BGR2LAB)
    l_chan, a_chan, b_chan = cv2.split(lab)
    clahe = cv2.createCLAHE(clipLimit=2.2, tileGridSize=(8, 8))
    l_eq = clahe.apply(l_chan)
    merged = cv2.cvtColor(cv2.merge((l_eq, a_chan, b_chan)), cv2.COLOR_LAB2BGR)

    inv_gamma = 0.80
    lut = np.array([min(255, int(((i / 255.0) ** inv_gamma) * 255.0)) for i in range(256)], dtype=np.uint8)
    return cv2.LUT(merged, lut), True


def _extract_arms_coco17(
    kpts_xy: np.ndarray,
    kpts_conf: np.ndarray,
    width: int,
    height: int,
    min_kpt_conf: float,
) -> tuple[float | None, float, tuple, tuple]:
    """
    Extract viewer-left and viewer-right arm angles from COCO-17 keypoints.
    Assigns viewer-left vs viewer-right by image X so front/back facing stays consistent
    with POSE_ARM_ANGLES in packages/shared-domain.
    """
    def pt(idx: int) -> tuple[float, float, float]:
        return float(kpts_xy[idx, 0]), float(kpts_xy[idx, 1]), float(kpts_conf[idx])

    ls, rs = pt(5), pt(6)
    le, re = pt(7), pt(8)
    lw, rw = pt(9), pt(10)
    lh, rh = pt(11), pt(12)

    valid_shoulders = ls[2] >= min_kpt_conf and rs[2] >= min_kpt_conf
    valid_hips = lh[2] >= min_kpt_conf and rh[2] >= min_kpt_conf

    center_x: float | None = None
    if valid_shoulders:
        center_x = 0.5 * (ls[0] + rs[0]) / width
    elif valid_hips:
        center_x = 0.5 * (lh[0] + rh[0]) / width

    torso_len = 0.0
    if valid_shoulders and valid_hips:
        s_mid = (0.5 * (ls[0] + rs[0]), 0.5 * (ls[1] + rs[1]))
        h_mid = (0.5 * (lh[0] + rh[0]), 0.5 * (lh[1] + rh[1]))
        torso_len = math.hypot(h_mid[0] - s_mid[0], h_mid[1] - s_mid[1])

    # Determine which anatomical arm sits on viewer-left vs viewer-right
    if ls[0] <= rs[0]:
        viewer_left_triplet = (ls, le, lw)
        viewer_right_triplet = (rs, re, rw)
    else:
        viewer_left_triplet = (rs, re, rw)
        viewer_right_triplet = (ls, le, lw)

    left_res = check_anatomical_arm(*viewer_left_triplet, torso_len, width, height, min_conf=min_kpt_conf)
    right_res = check_anatomical_arm(*viewer_right_triplet, torso_len, width, height, min_conf=min_kpt_conf)
    return center_x, torso_len, left_res, right_res


def analyze_video_tracks(
    video: Path,
    model_path: Path,
    start: float,
    bpm: float,
    count_total: int = 8,
    max_dancers: int = 8,
    min_det_conf: float = 0.25,
    min_kpt_conf: float = 0.45,
    imgsz: int = 960,
    enhance_stage: bool = True,
    min_box_height_ratio: float = 0.55,
    include_overlay_frames: bool = True,
) -> dict:
    if not video.is_file():
        raise ValueError(f"Video file not found: {video}")
    if not model_path.is_file():
        raise ValueError(f"YOLO pose model file not found: {model_path}")
    if not math.isfinite(start) or start < 0 or not math.isfinite(bpm) or bpm <= 0:
        raise ValueError("start must be >= 0 and bpm must be > 0")
    if count_total < 1 or count_total > 64:
        raise ValueError("count_total must be between 1 and 64")

    from ultralytics import YOLO

    t_start_wall = time.perf_counter()
    capture = cv2.VideoCapture(str(video))
    try:
        fps = float(capture.get(cv2.CAP_PROP_FPS))
        total_frames = int(capture.get(cv2.CAP_PROP_FRAME_COUNT))
        if not capture.isOpened() or not math.isfinite(fps) or fps <= 0:
            raise ValueError("Cannot open video with a valid frame rate")

        beat_times = [start + k * 60.0 / bpm for k in range(count_total)]
        win_start_sec = max(0.0, start - 0.25)
        win_end_sec = beat_times[-1] + 0.25
        start_frame = max(0, round(win_start_sec * fps))
        end_frame = min(total_frames - 1, round(win_end_sec * fps))
        if end_frame <= start_frame:
            raise ValueError("Requested beat window falls outside the video duration")

        model = YOLO(str(model_path))
        capture.set(cv2.CAP_PROP_POS_FRAMES, start_frame)

        frame_indices: list[int] = []
        raw_tracks: dict[int, dict[int, dict]] = {}
        det_counts: list[int] = []
        enhanced_any = False

        for frame_idx in range(start_frame, end_frame + 1):
            ok, frame = capture.read()
            if not ok:
                break
            height, width = frame.shape[:2]
            proc_frame = frame
            if enhance_stage:
                proc_frame, did_enhance = enhance_dark_stage(frame)
                enhanced_any = enhanced_any or did_enhance

            results = model.track(
                proc_frame,
                persist=True,
                tracker="bytetrack.yaml",
                conf=min_det_conf,
                imgsz=imgsz,
                verbose=False,
            )
            frame_indices.append(frame_idx)
            res = results[0]
            if res.boxes is None or res.keypoints is None or len(res.boxes) == 0:
                det_counts.append(0)
                continue

            boxes_xyxy = res.boxes.xyxy.cpu().numpy()
            track_ids = (
                res.boxes.id.int().cpu().tolist()
                if res.boxes.id is not None
                else list(range(len(boxes_xyxy)))
            )
            kpts_xy = res.keypoints.xy.cpu().numpy()
            kpts_conf = res.keypoints.conf.cpu().numpy() if res.keypoints.conf is not None else np.ones(kpts_xy.shape[:2])

            box_tuples = [tuple(map(float, b)) for b in boxes_xyxy]
            fg_indices = filter_foreground_boxes(
                box_tuples,  # type: ignore[arg-type]
                frame_height=height,
                max_dancers=max_dancers,
                min_height_ratio=min_box_height_ratio,
            )
            det_counts.append(len(fg_indices))
            fg_boxes = [box_tuples[i] for i in fg_indices]
            overlap_flags = flag_overlap_risk(fg_boxes, iou_threshold=0.30)  # type: ignore[arg-type]

            for fg_pos, idx in enumerate(fg_indices):
                tid = track_ids[idx]
                center_x, _, left_res, right_res = _extract_arms_coco17(
                    kpts_xy[idx],
                    kpts_conf[idx],
                    width,
                    height,
                    min_kpt_conf,
                )
                bx1, by1, bx2, by2 = box_tuples[idx]
                norm_kpts = [
                    [
                        round(float(kpts_xy[idx][k, 0]) / width, 4),
                        round(float(kpts_xy[idx][k, 1]) / height, 4),
                        round(float(kpts_conf[idx][k]), 3),
                    ]
                    for k in range(min(17, len(kpts_xy[idx])))
                ]
                raw_tracks.setdefault(tid, {})[frame_idx] = {
                    "centerX": center_x,
                    "bbox": [
                        round(bx1 / width, 4),
                        round(by1 / height, 4),
                        round(bx2 / width, 4),
                        round(by2 / height, 4),
                    ],
                    "keypoints": norm_kpts,
                    "leftUpper": (left_res[0], left_res[2]),
                    "leftForearm": (left_res[1], left_res[2]),
                    "rightUpper": (right_res[0], right_res[2]),
                    "rightForearm": (right_res[1], right_res[2]),
                    "idSwitchRisk": overlap_flags[fg_pos],
                }
    finally:
        capture.release()

    if not frame_indices:
        raise ValueError("No frames decoded in requested window")

    min_hits = max(3, int(len(frame_indices) * 0.15))
    candidate_tids = [
        tid for tid, fdict in raw_tracks.items() if len(fdict) >= min_hits
    ]
    candidate_tids.sort(key=lambda tid: len(raw_tracks[tid]), reverse=True)
    selected_tids = candidate_tids[:max_dancers]

    def median_x(tid: int) -> float:
        xs = [obs["centerX"] for obs in raw_tracks[tid].values() if obs["centerX"] is not None]
        return float(np.median(xs)) if xs else 999.0

    selected_tids.sort(key=median_x)

    beat_frame_indices = [round(t * fps) for t in beat_times]
    frame_pos_map = {fidx: pos for pos, fidx in enumerate(frame_indices)}

    glitches_repaired = 0
    interpolated_cells = 0
    abstained_cells = 0
    id_switch_risk_cells = 0
    members_out: list[dict] = []
    cleaned_series_by_member: list[dict[str, dict]] = []

    for order_idx, tid in enumerate(selected_tids, start=1):
        obs_by_frame = raw_tracks[tid]
        lu_series = [obs_by_frame.get(f, {}).get("leftUpper", (None, 0.0))[0] for f in frame_indices]
        lu_confs = [obs_by_frame.get(f, {}).get("leftUpper", (None, 0.0))[1] for f in frame_indices]
        lf_series = [obs_by_frame.get(f, {}).get("leftForearm", (None, 0.0))[0] for f in frame_indices]
        lf_confs = [obs_by_frame.get(f, {}).get("leftForearm", (None, 0.0))[1] for f in frame_indices]
        ru_series = [obs_by_frame.get(f, {}).get("rightUpper", (None, 0.0))[0] for f in frame_indices]
        ru_confs = [obs_by_frame.get(f, {}).get("rightUpper", (None, 0.0))[1] for f in frame_indices]
        rf_series = [obs_by_frame.get(f, {}).get("rightForearm", (None, 0.0))[0] for f in frame_indices]
        rf_confs = [obs_by_frame.get(f, {}).get("rightForearm", (None, 0.0))[1] for f in frame_indices]

        lu_clean = filter_angle_series(lu_series, lu_confs)
        lf_clean = filter_angle_series(lf_series, lf_confs)
        ru_clean = filter_angle_series(ru_series, ru_confs)
        rf_clean = filter_angle_series(rf_series, rf_confs)
        cleaned_series_by_member.append({
            "tid": tid,
            "order_idx": order_idx,
            "lu": lu_clean,
            "lf": lf_clean,
            "ru": ru_clean,
            "rf": rf_clean,
        })

        glitches_repaired += (
            lu_clean["glitchesCaught"]
            + lf_clean["glitchesCaught"]
            + ru_clean["glitchesCaught"]
            + rf_clean["glitchesCaught"]
        )

        counts_out: list[dict] = []
        for count_idx, target_fidx in enumerate(beat_frame_indices, start=1):
            # Snap to nearest decoded frame within +/-2 frames if needed
            pos = frame_pos_map.get(target_fidx)
            if pos is None:
                nearest = min(frame_indices, key=lambda x: abs(x - target_fidx))
                if abs(nearest - target_fidx) <= 2:
                    pos = frame_pos_map[nearest]

            if pos is None:
                abstained_cells += 1
                counts_out.append({
                    "count": count_idx,
                    "pose": None,
                    "confidence": 0.0,
                    "occluded": True,
                    "idSwitchRisk": False,
                    "recoveryStatus": "abstained",
                    "armAngles": None,
                })
                continue

            f_actual = frame_indices[pos]
            id_risk = bool(obs_by_frame.get(f_actual, {}).get("idSwitchRisk", False))
            if id_risk:
                id_switch_risk_cells += 1

            lu_v = lu_clean["angles"][pos]
            lf_v = lf_clean["angles"][pos]
            ru_v = ru_clean["angles"][pos]
            rf_v = rf_clean["angles"][pos]

            ch_confs = [
                c
                for c in (
                    lu_clean["confidences"][pos],
                    lf_clean["confidences"][pos],
                    ru_clean["confidences"][pos],
                    rf_clean["confidences"][pos],
                )
                if c > 0
            ]
            ch_statuses = (
                lu_clean["statuses"][pos],
                lf_clean["statuses"][pos],
                ru_clean["statuses"][pos],
                rf_clean["statuses"][pos],
            )
            pose_name, mean_err = classify_upper_pose(lu_v, lf_v, ru_v, rf_v)
            mean_conf = round(sum(ch_confs) / len(ch_confs), 3) if ch_confs else 0.0

            if pose_name is None:
                abstained_cells += 1
                rec_status = "abstained"
                is_occluded = True
            elif "interpolated" in ch_statuses:
                interpolated_cells += 1
                rec_status = "interpolated"
                is_occluded = False
            else:
                rec_status = "observed"
                is_occluded = False

            counts_out.append({
                "count": count_idx,
                "pose": pose_name,
                "confidence": mean_conf,
                "occluded": is_occluded,
                "idSwitchRisk": id_risk,
                "recoveryStatus": rec_status,
                "meanPoseErrorDeg": mean_err,
                "armAngles": {
                    "leftUpper": lu_v,
                    "leftForearm": lf_v,
                    "rightUpper": ru_v,
                    "rightForearm": rf_v,
                },
            })

        members_out.append({
            "trackId": tid,
            "label": f"단원{order_idx}",
            "counts": counts_out,
        })

    overlay_frames: list[dict] = []
    if include_overlay_frames:
        for pos, fidx in enumerate(frame_indices):
            dancers_in_frame: list[dict] = []
            for m_info in cleaned_series_by_member:
                tid = m_info["tid"]
                order_idx = m_info["order_idx"]
                obs = raw_tracks[tid].get(fidx)
                if obs is None:
                    continue
                lu_v = m_info["lu"]["angles"][pos]
                lf_v = m_info["lf"]["angles"][pos]
                ru_v = m_info["ru"]["angles"][pos]
                rf_v = m_info["rf"]["angles"][pos]
                pose_name, _ = classify_upper_pose(lu_v, lf_v, ru_v, rf_v)
                confs = [
                    c for c in (
                        m_info["lu"]["confidences"][pos],
                        m_info["lf"]["confidences"][pos],
                        m_info["ru"]["confidences"][pos],
                        m_info["rf"]["confidences"][pos],
                    ) if c > 0
                ]
                dancers_in_frame.append({
                    "memberIndex": order_idx - 1,
                    "trackId": tid,
                    "label": f"단원{order_idx}",
                    "bbox": obs["bbox"],
                    "keypoints": obs["keypoints"],
                    "pose": pose_name,
                    "occluded": pose_name is None,
                    "idSwitchRisk": bool(obs.get("idSwitchRisk", False)),
                    "confidence": round(sum(confs) / len(confs), 3) if confs else 0.0,
                    "leftUpperDeg": lu_v,
                    "rightUpperDeg": ru_v,
                })
            overlay_frames.append({
                "frameIndex": fidx,
                "t": round(fidx / fps, 3),
                "dancers": dancers_in_frame,
            })

    elapsed = round(time.perf_counter() - t_start_wall, 2)
    mean_det = round(sum(det_counts) / len(det_counts), 2) if det_counts else 0.0
    frames_with_2plus = sum(1 for c in det_counts if c >= 2)

    out_payload: dict = {
        "schema": "kc-pose-track-v2",
        "detector": model_path.stem,
        "tracker": "bytetrack",
        "stageEnhanced": enhanced_any,
        "startSeconds": start,
        "bpm": bpm,
        "nominalFps": round(fps, 3),
        "countTotal": count_total,
        "diagnostics": {
            "framesProcessed": len(frame_indices),
            "meanDetectionsPerFrame": mean_det,
            "framesWith2PlusDetections": frames_with_2plus,
            "trackedMembers": len(members_out),
            "glitchesRepaired": glitches_repaired,
            "interpolatedCells": interpolated_cells,
            "abstainedCells": abstained_cells,
            "idSwitchRiskCells": id_switch_risk_cells,
            "elapsedSeconds": elapsed,
        },
        "members": members_out,
    }
    if include_overlay_frames:
        out_payload["overlayFrames"] = overlay_frames
    return out_payload


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("video", type=Path, help="local video file")
    parser.add_argument("--model", type=Path, required=True, help="local YOLO11-Pose .pt path")
    parser.add_argument("--bpm", type=float, required=True)
    parser.add_argument("--start", type=float, required=True, help="count 1 time in seconds")
    parser.add_argument("--counts", type=int, default=8, help="total beat counts to sample")
    parser.add_argument("--max-dancers", type=int, default=8)
    parser.add_argument("--min-det-conf", type=float, default=0.25)
    parser.add_argument("--min-kpt-conf", type=float, default=0.45)
    parser.add_argument("--imgsz", type=int, default=960)
    parser.add_argument("--min-box-height-ratio", type=float, default=0.55)
    parser.add_argument("--no-stage-enhance", action="store_true")
    parser.add_argument("--no-overlay-frames", action="store_true")
    args = parser.parse_args()

    try:
        report = analyze_video_tracks(
            args.video,
            args.model,
            start=args.start,
            bpm=args.bpm,
            count_total=args.counts,
            max_dancers=args.max_dancers,
            min_det_conf=args.min_det_conf,
            min_kpt_conf=args.min_kpt_conf,
            imgsz=args.imgsz,
            enhance_stage=not args.no_stage_enhance,
            min_box_height_ratio=args.min_box_height_ratio,
            include_overlay_frames=not args.no_overlay_frames,
        )
    except (ValueError, RuntimeError, OSError) as exc:
        parser.exit(2, f"{exc}\n")

    print(json.dumps(report, indent=2, ensure_ascii=False, allow_nan=False))


if __name__ == "__main__":
    main()
