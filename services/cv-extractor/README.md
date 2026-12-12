# `services/cv-extractor`

The offline prototype samples eight frames from a local video at a supplied start time and tempo. It runs [MediaPipe Pose Landmarker](https://developers.google.com/edge/mediapipe/solutions/vision/pose_landmarker?tab=Python) independently on each frame with the CPU delegate. Use a [Pose Landmarker model bundle](https://developers.google.com/edge/mediapipe/solutions/vision/pose_landmarker#models) stored outside the repository.

From the repository root, run the following with Python 3.12 and uv. Substitute local paths outside the repository for the video, model, and report.

```sh
uv run --project services/cv-extractor --frozen python services/cv-extractor/cli.py practice.mp4 --model pose_landmarker_full.task --start 3 --bpm 120 > frame-diagnostics.json
python -m unittest discover -s services/cv-extractor -p 'test_*.py'
```

The JSON includes the requested beat time and the nearest frame at the video's nominal FPS. The default limit is 12 detections per sampled frame. Arm directions are image-plane segment angles in degrees, with 0° pointing right and 90° pointing up. Each segment needs two in-frame endpoints that meet the default 0.6 presence and visibility thresholds. Unavailable directions carry a null angle. Perspective, occlusion, and small motions can limit the measurements.

The detector score threshold defaults to 0.5. `--min-detection-confidence 0.25` admits lower-confidence pose candidates for inspection and can add false positives or duplicate estimates for one person. Read array lengths as counts of pose candidates. The arm direction confidence threshold applies independently.

Left-to-right order uses the midpoint between visible shoulders or hips in that frame. Order can change over time and carries no identity information. Constant frame rate is assumed for sampling times. A count outside the clip or without a decodable frame carries `frame-unavailable`.

## 2026 Multi-Person Tracking & Temporal Recovery (`track_cli.py`)

In addition to the single-frame `cli.py` MediaPipe diagnostic, `track_cli.py` implements an upgraded 2026 Tier B pipeline combining:
- **Dark-stage contrast normalization:** LAB-channel CLAHE + gentle gamma lift on dark auditorium footage (`--no-stage-enhance` to disable).
- **Persistent tracking:** `YOLO11-Pose` + `ByteTrack` (`--min-det-conf 0.25 --imgsz 960`) sorted left-to-right across the window.
- **Data-centric reliability (`temporal_filter.py`):** anatomical limb-proportion checks rejecting torso-occlusion collapse, circular impulse-glitch rejection that preserves real cheerleading snaps, short-gap (`<=3` frames) circular `cos/sin` interpolation, pairwise bounding-box IoU `idSwitchRisk` flagging, and honest abstention (`pose: null, occluded: true`) on extended dropouts.

Run locally with model weights stored outside the repository:

```sh
uv run --project services/cv-extractor --frozen python services/cv-extractor/track_cli.py practice.mp4 --model ~/Desktop/KC-local/models/yolo11s-pose.pt --start 3 --bpm 120 --counts 8 > pose-track-v2.json
```

## Planned 2-tier extraction architecture

| Mode | Intended Input | Core Stack | Output & Tradeoff |
|---|---|---|---|
| **Tier A · World-Grounded 3D** | Angled, zoomed, or moving-camera stage/rehearsal videos | `Multi-HMR` / `GVHMR` + `SAM 2` occlusion tracking | Estimated gravity-aligned 3D joint angles and floor coordinates `(x, z)`. GPU recommended. |
| **Tier B · Fast Club Mode** | Static rehearsal tripod/mirror videos on laptops | `RTMPose` / `YOLO-Pose` + `ByteTrack` + optional 4-pt floor homography | High-throughput 2D torso-normalized arm/leg angles + homography top-down positions (zero-calibration row-band fallback when floor clicks are omitted) |

The target architecture calls for both tiers to emit a shared `PoseTrackResult` schema for downstream KC-Eval analytics.
