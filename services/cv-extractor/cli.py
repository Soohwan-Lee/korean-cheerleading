"""Sample eight scheduled counts and report visible image-plane arm segments."""

import argparse
import json
import math
from pathlib import Path


ARM_JOINTS = {"left": (11, 13, 15), "right": (12, 14, 16)}


def count_times(start, bpm):
    if not math.isfinite(start) or start < 0 or not math.isfinite(bpm) or bpm <= 0:
        raise ValueError("start must be finite and non-negative and bpm must be finite and positive")
    times = [start + count * 60 / bpm for count in range(8)]
    if not all(math.isfinite(time) for time in times):
        raise ValueError("count times must be finite")
    return times


def landmark_confidence(point):
    values = (point.visibility, point.presence)
    if any(value is None or not math.isfinite(value) or not 0 <= value <= 1 for value in values):
        return None
    return min(values)


def visible(point, threshold):
    confidence = landmark_confidence(point)
    return confidence is not None and confidence >= threshold and 0 <= point.x <= 1 and 0 <= point.y <= 1


def segment_direction(origin, end, width, height, threshold):
    if not visible(origin, threshold) or not visible(end, threshold):
        return {"status": "unavailable", "angleDegrees": None}

    dx = (end.x - origin.x) * width
    dy = (origin.y - end.y) * height
    if math.hypot(dx, dy) < 4:
        return {"status": "too-short", "angleDegrees": None}

    return {"status": "observed", "angleDegrees": round(math.degrees(math.atan2(dy, dx)), 1)}


def summarize_detections(poses, width, height, threshold):
    detections = []
    for pose in poses:
        position_x = None
        for first, second in ((11, 12), (23, 24)):
            if visible(pose[first], threshold) and visible(pose[second], threshold):
                position_x = (pose[first].x + pose[second].x) / 2
                break
        arms = {}
        for side, (shoulder, elbow, wrist) in ARM_JOINTS.items():
            arms[side] = {
                "upperArm": segment_direction(pose[shoulder], pose[elbow], width, height, threshold),
                "forearm": segment_direction(pose[elbow], pose[wrist], width, height, threshold),
            }
        detections.append({"positionX": position_x, "arms": arms})

    detections.sort(key=lambda detection: detection["positionX"] if detection["positionX"] is not None else math.inf)
    for index, detection in enumerate(detections, start=1):
        detection["leftToRightOrderInFrame"] = index if detection["positionX"] is not None else None
        if detection["positionX"] is not None:
            detection["positionX"] = round(detection["positionX"], 4)
    return detections


def inspect_video(video, model, start, bpm, max_poses, threshold, min_detection_confidence=0.5):
    sample_times = count_times(start, bpm)
    if max_poses < 1 or not 0 <= threshold <= 1:
        raise ValueError("max poses must be positive and landmark confidence must be between 0 and 1")
    if not 0 <= min_detection_confidence <= 1:
        raise ValueError("detection confidence must be between 0 and 1")
    if not video.is_file() or not model.is_file():
        raise ValueError("video and model must be existing local files")

    import cv2
    import mediapipe as mp

    capture = cv2.VideoCapture(str(video))
    try:
        fps = capture.get(cv2.CAP_PROP_FPS)
        if not capture.isOpened() or not math.isfinite(fps) or fps <= 0:
            raise ValueError("cannot open the video with a valid nominal frame rate")
        frame_count = capture.get(cv2.CAP_PROP_FRAME_COUNT)

        options = mp.tasks.vision.PoseLandmarkerOptions(
            base_options=mp.tasks.BaseOptions(model_asset_path=str(model), delegate=mp.tasks.BaseOptions.Delegate.CPU),
            running_mode=mp.tasks.vision.RunningMode.IMAGE,
            num_poses=max_poses,
            min_pose_detection_confidence=min_detection_confidence,
        )
        counts = []
        with mp.tasks.vision.PoseLandmarker.create_from_options(options) as landmarker:
            for count, time in enumerate(sample_times, start=1):
                frame_offset = time * fps
                if not math.isfinite(frame_offset):
                    raise ValueError("requested frame index is outside the numeric range")
                index = round(frame_offset)
                sample = {
                    "count": count,
                    "requestedSeconds": round(time, 6),
                    "nominalFrameIndex": index,
                    "nominalFrameSeconds": round(index / fps, 6),
                    "status": "frame-unavailable",
                    "detections": [],
                }
                counts.append(sample)
                if math.isfinite(frame_count) and frame_count > 0 and index >= frame_count:
                    continue
                if not capture.set(cv2.CAP_PROP_POS_FRAMES, index):
                    continue
                ok, frame = capture.read()
                if not ok:
                    continue

                rgb = cv2.cvtColor(frame, cv2.COLOR_BGR2RGB)
                image = mp.Image(image_format=mp.ImageFormat.SRGB, data=rgb)
                result = landmarker.detect(image)
                height, width = rgb.shape[:2]
                sample["status"] = "sampled"
                sample["detections"] = summarize_detections(result.pose_landmarks, width, height, threshold)
    finally:
        capture.release()

    return {
        "schema": "kc-frame-pose-diagnostics-v1",
        "identityTracking": False,
        "angleSpace": "image-plane-positive-up",
        "startSeconds": start,
        "bpm": bpm,
        "nominalFps": fps,
        "maxPosesPerFrame": max_poses,
        "minDetectionConfidence": min_detection_confidence,
        "minLandmarkConfidence": threshold,
        "counts": counts,
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("video", type=Path, help="local video file")
    parser.add_argument("--model", type=Path, required=True, help="local MediaPipe Pose Landmarker .task bundle")
    parser.add_argument("--bpm", type=float, required=True)
    parser.add_argument("--start", type=float, required=True, help="count 1 time in seconds")
    parser.add_argument("--max-poses", type=int, default=12)
    parser.add_argument("--min-detection-confidence", type=float, default=0.5)
    parser.add_argument("--min-landmark-confidence", type=float, default=0.6)
    args = parser.parse_args()
    try:
        report = inspect_video(
            args.video,
            args.model,
            args.start,
            args.bpm,
            args.max_poses,
            args.min_landmark_confidence,
            min_detection_confidence=args.min_detection_confidence,
        )
    except (ValueError, RuntimeError, OSError) as error:
        parser.exit(2, f"{error}\n")
    print(json.dumps(report, indent=2, allow_nan=False))


if __name__ == "__main__":
    main()
