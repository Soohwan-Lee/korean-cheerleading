# `services/cv-extractor`

> **Legacy — superseded by [`services/analyzer`](../analyzer/README.md)** (`uv run kc-analyze video clip.mp4`). Kept for reference only.

Offline multi-person pose tracking, dark-stage enhancement, temporal glitch/occlusion recovery, real-video basic-motion mining, and MP4 skeleton overlay tools for Korean university cheerleading videos. Keeps all copyrighted video clips, model weights, and JSON/MP4 outputs strictly outside git (`~/Desktop/KC-local/`).

## Tools & Pipeline

1. **Baseline single-frame MediaPipe diagnostic (`cli.py`):** Samples 8 timestamps at `--start` and `--bpm` (`Pose Landmarker Full`) to verify dark-stage baseline detection limits.
2. **2026 Tier B Tracker + Temporal Recovery (`track_cli.py`, `temporal_filter.py`):**
   - **Dark-stage contrast normalization:** Auto-applies LAB CLAHE + gamma `0.80` lift when `mean_luma < 95` (`--no-stage-enhance` to disable).
   - **Foreground height gating:** Drops small distant background silhouettes (`< 0.55 * median_top_k_height`, `--min-box-height-ratio`).
   - **Persistent multi-person tracking:** `YOLO11-Pose` + `ByteTrack` (`imgsz=960`, `--min-det-conf 0.25`) ordered viewer left-to-right.
   - **Data-centric recovery & 16-pose classifier:** Rejects collapsed torso occlusions, filters single-frame glitches (`> 38°` left-right agreement gate preserving sharp cheer snaps), interpolates `<= 3` frame gaps via circular `cos/sin`, flags intersecting boxes (`IoU >= 0.30`) with `idSwitchRisk`, honestly abstains (`pose: null, occluded: true`) on `> 3` frame occlusions, classifies **16 cheer poses** (`neutral`, `high-v`, `low-v`, `t`, `diagonal-left/right`, `touchdown`, `clasp`, `punch-left/right`, `broken-t`, `dagger`, `bow-arrow-left/right`, `k-left/right`), and emits `kc-pose-track-v2` JSON with per-frame `overlayFrames` (bboxes + COCO-17 normalized keypoints).
3. **Real-Video Basic Motion Miner (`motion_miner.py`):** Scans real clips to quantify 16-pose frequencies, bent-elbow share, top transition pairs, snap-vs-hold angular velocity ratios, and lower-body stance/bounce metrics (`kc-motion-mining-v1`).
4. **Real-Video Skeleton & Coaching Overlay Renderer (`render_overlay.py`):** Renders 17-joint state-colored skeletons (green match, coral mismatch + ghost target arms, amber `HOLD` abstentions) directly onto `.mp4` video and keyframe `.png`.

## Run Locally & Test

```sh
# 1. Unit tests (12/12 passing, zero heavy weights required)
uv run --project services/cv-extractor --frozen python -m unittest discover -s services/cv-extractor -p 'test_*.py'

# 2. Extract 2026 tracked poses + overlayFrames
uv run --project services/cv-extractor --frozen python services/cv-extractor/track_cli.py \
  ~/Desktop/KC-local/samples/NeSFp4C3Hf4.mp4 \
  --model ~/Desktop/KC-local/models/yolo11s-pose.pt --start 3 --bpm 120 --counts 8 \
  > ~/Desktop/KC-local/outputs/NeSFp4C3Hf4-3-overlay.json

# 3. Render real-video skeleton overlay MP4 + PNG frame
uv run --project services/cv-extractor --frozen python services/cv-extractor/render_overlay.py \
  ~/Desktop/KC-local/samples/NeSFp4C3Hf4.mp4 \
  --track-json ~/Desktop/KC-local/outputs/NeSFp4C3Hf4-3-overlay.json \
  --out ~/Desktop/KC-local/outputs/overlay-elka-NeSFp4C3Hf4.mp4 \
  --frame-out ~/Desktop/KC-local/outputs/overlay-elka-frame.png

# 4. Mine basic motions across clips
uv run --project services/cv-extractor --frozen python services/cv-extractor/motion_miner.py \
  ~/Desktop/KC-local/samples/*.mp4 --model ~/Desktop/KC-local/models/yolo11s-pose.pt \
  --starts 3.0 10.5 --bpm 120 --counts 8 \
  --out ~/Desktop/KC-local/outputs/real-motion-analysis-4clips.json
```
