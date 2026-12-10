# `services/cv-extractor`

Python monocular video processing service converting **any cheerleading video** (tripod rehearsal, angled stage camcorder, handheld clips, online performances) into standardized `PoseTrackResult` JSON.

> **Status:** Scaffolding only (no implementation code committed yet).

## 2-Tier Extraction Architecture

| Mode | Intended Input | Core Stack | Output & Tradeoff |
|---|---|---|---|
| **Tier A · World-Grounded 3D** | Angled, zoomed, or moving-camera stage/rehearsal videos | `Multi-HMR` / `GVHMR` + `SAM 2` occlusion tracking | Gravity-aligned 3D joint angles (eliminates 2D foreshortening) + world floor `(x, z)` coordinates without manual clicks; GPU recommended |
| **Tier B · Fast Club Mode** | Static rehearsal tripod/mirror videos on laptops | `RTMPose` / `YOLO-Pose` + `ByteTrack` + optional 4-pt floor homography | High-throughput 2D torso-normalized arm/leg angles + homography top-down positions (zero-calibration row-band fallback when floor clicks are omitted) |

Both tiers emit an identical `PoseTrackResult` schema defined in `packages/shared-domain` so downstream `packages/kc-eval` analytics remain extractor-agnostic.

## Planned Structure

```text
services/cv-extractor/
├── README.md
├── tier_a_3d/        # Multi-HMR / GVHMR + SAM 2 pipeline adapters
├── tier_b_2d/        # RTMPose / YOLO-Pose + ByteTrack + floor homography
└── cli.py            # Planned unified CLI entrypoint outputting PoseTrackResult JSON
```
