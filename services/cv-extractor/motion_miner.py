"""Mine empirical basic motions, pose transitions, snaps, and lower-body bounce from real cheer videos."""

from __future__ import annotations

import argparse
import json
import math
from collections import Counter
from pathlib import Path

import numpy as np

from temporal_filter import angle_diff_deg, classify_upper_pose
from track_cli import analyze_video_tracks


def _angle_bin(deg: float | None, step: int = 30) -> str | None:
    if deg is None or not math.isfinite(deg):
        return None
    normalized = ((deg + 180.0) % 360.0) - 180.0
    bucket = int(round(normalized / step) * step)
    if bucket == -180:
        bucket = 180
    return f"{bucket}deg"


def extract_lower_metrics(keypoints: list[list[float]], min_conf: float = 0.45) -> tuple[float | None, float | None]:
    """
    Estimate hip midpoint y (normalized by torso length) and wide-stance ankle width
    from normalized COCO-17 keypoints ([x, y, conf]).
    """
    if len(keypoints) < 17:
        return None, None
    ls, rs = keypoints[5], keypoints[6]
    lh, rh = keypoints[11], keypoints[12]
    la, ra = keypoints[15], keypoints[16]

    torso_len = None
    hip_y_norm = None
    if min(ls[2], rs[2], lh[2], rh[2]) >= min_conf:
        s_mid_x, s_mid_y = 0.5 * (ls[0] + rs[0]), 0.5 * (ls[1] + rs[1])
        h_mid_x, h_mid_y = 0.5 * (lh[0] + rh[0]), 0.5 * (lh[1] + rh[1])
        tlen = math.hypot(h_mid_x - s_mid_x, h_mid_y - s_mid_y)
        if tlen > 0.02:
            torso_len = tlen
            hip_y_norm = h_mid_y / tlen

    stance_ratio = None
    if min(la[2], ra[2]) >= min_conf and min(lh[2], rh[2]) >= min_conf:
        ankle_span = math.hypot(ra[0] - la[0], ra[1] - la[1])
        hip_span = max(0.015, math.hypot(rh[0] - lh[0], rh[1] - lh[1]))
        stance_ratio = ankle_span / hip_span

    return hip_y_norm, stance_ratio


def summarize_overlay_tracks(overlay_frames: list[dict], fps: float = 30.0) -> dict:
    """
    Aggregate empirical pose histograms, elbow bends, pose transitions, snap velocity profile,
    and lower-body bounce/stance metrics from kc-pose-track-v2 overlayFrames.
    """
    pose_counts: Counter[str] = Counter()
    transition_counts: Counter[str] = Counter()
    unmatched_clusters: Counter[str] = Counter()

    total_dancer_frames = 0
    arm_observed_frames = 0
    bent_elbow_frames = 0
    unmatched_frames = 0

    hold_durations_frames: list[int] = []
    angular_speeds_deg_per_frame: list[float] = []
    hip_y_by_track: dict[tuple[int, int], list[float]] = {}
    stance_ratios: list[float] = []

    per_track_frames: dict[int, list[dict]] = {}
    for frame in overlay_frames:
        fidx = int(frame.get("frameIndex", 0))
        for dancer in frame.get("dancers", []):
            tid = int(dancer.get("trackId", dancer.get("memberIndex", 0)))
            per_track_frames.setdefault(tid, []).append({"frameIndex": fidx, **dancer})

    for tid, seq in per_track_frames.items():
        seq.sort(key=lambda item: item["frameIndex"])
        prev_pose: str | None = None
        curr_hold = 0
        prev_angles: tuple[float | None, float | None, int] | None = None
        hip_series: list[float] = []

        for item in seq:
            total_dancer_frames += 1
            kpts = item.get("keypoints") or []
            lu = item.get("leftUpperDeg")
            ru = item.get("rightUpperDeg")

            # Compute forearm angles directly from keypoints when visible for true elbow-bend check
            lf_deg = None
            rf_deg = None
            if len(kpts) >= 11:
                ls, le, lw = kpts[5], kpts[7], kpts[9]
                rs, re, rw = kpts[6], kpts[8], kpts[10]
                if ls[0] > rs[0]:
                    ls, le, lw, rs, re, rw = rs, re, rw, ls, le, lw
                if min(le[2], lw[2]) >= 0.45:
                    lf_deg = math.degrees(math.atan2(le[1] - lw[1], lw[0] - le[0]))
                if min(re[2], rw[2]) >= 0.45:
                    rf_deg = math.degrees(math.atan2(re[1] - rw[1], rw[0] - re[0]))

            if lu is not None or ru is not None:
                arm_observed_frames += 1
                left_bent = lu is not None and lf_deg is not None and abs(angle_diff_deg(lf_deg, lu)) >= 35.0
                right_bent = ru is not None and rf_deg is not None and abs(angle_diff_deg(rf_deg, ru)) >= 35.0
                if left_bent or right_bent:
                    bent_elbow_frames += 1

            pose_name = item.get("pose")
            if pose_name is None and (lu is not None or ru is not None):
                pose_name, _ = classify_upper_pose(lu, lf_deg, ru, rf_deg)

            if pose_name:
                pose_counts[pose_name] += 1
                if prev_pose == pose_name:
                    curr_hold += 1
                else:
                    if prev_pose is not None:
                        transition_counts[f"{prev_pose}->{pose_name}"] += 1
                        hold_durations_frames.append(curr_hold)
                    prev_pose = pose_name
                    curr_hold = 1
            else:
                unmatched_frames += 1
                if lu is not None and ru is not None:
                    b_l, b_r = _angle_bin(lu), _angle_bin(ru)
                    if b_l and b_r:
                        unmatched_clusters[f"L={b_l},R={b_r}"] += 1

            fidx = int(item["frameIndex"])
            if prev_angles is not None:
                p_lu, p_ru, p_fidx = prev_angles
                df = max(1, fidx - p_fidx)
                if df <= 2:
                    diffs = []
                    if lu is not None and p_lu is not None:
                        diffs.append(abs(angle_diff_deg(lu, p_lu)) / df)
                    if ru is not None and p_ru is not None:
                        diffs.append(abs(angle_diff_deg(ru, p_ru)) / df)
                    if diffs:
                        angular_speeds_deg_per_frame.append(max(diffs))
            prev_angles = (lu, ru, fidx)

            hip_y, stance = extract_lower_metrics(kpts)
            if hip_y is not None:
                hip_series.append(hip_y)
            if stance is not None:
                stance_ratios.append(stance)

        if curr_hold > 0 and prev_pose is not None:
            hold_durations_frames.append(curr_hold)
        if len(hip_series) >= 5:
            hip_y_by_track[(tid, len(hip_series))] = hip_series

    bounce_stds = [float(np.std(vals)) for vals in hip_y_by_track.values()]
    snap_frames = sum(1 for v in angular_speeds_deg_per_frame if v >= 12.0)
    hold_frames = sum(1 for v in angular_speeds_deg_per_frame if v < 6.0)
    classified_total = sum(pose_counts.values())

    return {
        "totalDancerFrames": total_dancer_frames,
        "armObservedFrames": arm_observed_frames,
        "classifiedFrames": classified_total,
        "unmatchedFrames": unmatched_frames,
        "bentElbowFrames": bent_elbow_frames,
        "bentElbowRatio": round(bent_elbow_frames / arm_observed_frames, 3) if arm_observed_frames else 0.0,
        "poseHistogram": dict(pose_counts.most_common()),
        "topTransitions": [{"transition": k, "count": v} for k, v in transition_counts.most_common(12)],
        "topUnmatchedAngleClusters": [{"cluster": k, "count": v} for k, v in unmatched_clusters.most_common(8)],
        "meanHoldFrames": round(float(np.mean(hold_durations_frames)), 2) if hold_durations_frames else 0.0,
        "meanHoldMs": round((float(np.mean(hold_durations_frames)) / max(1.0, fps)) * 1000.0, 1)
        if hold_durations_frames
        else 0.0,
        "snapMotionFraction": round(snap_frames / len(angular_speeds_deg_per_frame), 3)
        if angular_speeds_deg_per_frame
        else 0.0,
        "steadyHoldFraction": round(hold_frames / len(angular_speeds_deg_per_frame), 3)
        if angular_speeds_deg_per_frame
        else 0.0,
        "medianAngularSpeedDegPerFrame": round(float(np.median(angular_speeds_deg_per_frame)), 2)
        if angular_speeds_deg_per_frame
        else 0.0,
        "p90AngularSpeedDegPerFrame": round(float(np.percentile(angular_speeds_deg_per_frame, 90)), 2)
        if angular_speeds_deg_per_frame
        else 0.0,
        "lowerBounceTorsoStd": round(float(np.mean(bounce_stds)), 4) if bounce_stds else 0.0,
        "wideStanceRatio": round(
            sum(1 for s in stance_ratios if s >= 1.55) / len(stance_ratios),
            3,
        )
        if stance_ratios
        else 0.0,
    }


def mine_videos(
    videos: list[Path],
    model_path: Path,
    starts: list[float],
    bpm: float = 120.0,
    counts: int = 8,
    max_dancers: int = 8,
) -> dict:
    per_clip: list[dict] = []
    combined_frames: list[dict] = []
    fps_vals: list[float] = []

    for video in videos:
        for start_sec in starts:
            track_report = analyze_video_tracks(
                video,
                model_path,
                start=start_sec,
                bpm=bpm,
                count_total=counts,
                max_dancers=max_dancers,
                include_overlay_frames=True,
            )
            frames = track_report.get("overlayFrames", [])
            fps_vals.append(float(track_report.get("nominalFps", 30.0)))
            clip_stats = summarize_overlay_tracks(frames, fps=float(track_report.get("nominalFps", 30.0)))
            per_clip.append({
                "video": video.name,
                "startSeconds": start_sec,
                "diagnostics": track_report["diagnostics"],
                "stats": clip_stats,
            })
            # Offset trackIds uniquely per clip/window before pooling
            offset = len(per_clip) * 1000
            for fr in frames:
                cloned = {
                    "frameIndex": fr["frameIndex"] + offset * 10,
                    "t": fr["t"],
                    "dancers": [
                        {**d, "trackId": int(d["trackId"]) + offset}
                        for d in fr.get("dancers", [])
                    ],
                }
                combined_frames.append(cloned)

    mean_fps = float(np.mean(fps_vals)) if fps_vals else 30.0
    aggregate = summarize_overlay_tracks(combined_frames, fps=mean_fps)
    return {
        "schema": "kc-motion-mining-v1",
        "model": model_path.stem,
        "windowsPerClip": starts,
        "bpmGrid": bpm,
        "countsPerWindow": counts,
        "aggregate": aggregate,
        "clips": per_clip,
    }


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("videos", nargs="+", type=Path, help="Local video paths")
    parser.add_argument("--model", type=Path, required=True, help="Local YOLO11-Pose .pt model")
    parser.add_argument("--starts", nargs="+", type=float, default=[3.0, 10.5])
    parser.add_argument("--bpm", type=float, default=120.0)
    parser.add_argument("--counts", type=int, default=8)
    parser.add_argument("--max-dancers", type=int, default=8)
    parser.add_argument("--out", type=Path, required=False, help="Optional JSON output path")
    args = parser.parse_args()

    result = mine_videos(
        args.videos,
        args.model,
        starts=args.starts,
        bpm=args.bpm,
        counts=args.counts,
        max_dancers=args.max_dancers,
    )
    payload = json.dumps(result, indent=2, ensure_ascii=False, allow_nan=False)
    if args.out:
        args.out.parent.mkdir(parents=True, exist_ok=True)
        args.out.write_text(payload, encoding="utf-8")
    else:
        print(payload)


if __name__ == "__main__":
    main()
