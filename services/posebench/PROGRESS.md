# posebench progress (resume here)

Goal (user, 2026-12-15): accurate pose tracking first — compare several pose models on frontal fixed-camera action-song clips; joints kept = body 13 + head direction (face points) + hands (thumb tip, index MCP, middle tip, pinky MCP).

Setup: `KC_MEDIA_ROOT=~/Desktop/github/KC-local`; source videos in `corpus/`, benchmark windows in the private `posebench/windows.tsv` (which clips were used is not published). Windows + RTX A6000, `uv sync` here (torch cu126, onnxruntime-gpu<1.24; import torch before onnxruntime).

Pipeline: `prep.py` (frames 15 fps + YOLOX-x HumanArt + ByteTrack, shared by all models) -> `run_pose.py <model>` -> `stabilize.py <model>` -> `metrics.py` (label-free: L/R swaps, orientation blinks, wrist jitter, bone CV, drop %, hand %, unison spread, speed) -> `render.py` blind 2x2 review.

Status:
- [x] prep.py on 6 windows
- [x] rtmpose-l-tta, rtmw-x, rtmw3d-x, vitpose-h, sapiens2-1b on all windows; metrics table
- [x] render.py blind 2x2 review (crop to dancer region)
- [x] SAM 3D Body runner `sam3d-body` (repo in KC-local/third_party/sam-3d-body, `uv run --group sam3d`, PYTHONPATH=that repo); gated access granted
- [ ] SAM 3D Body on all windows (running), stabiliser + metrics + blind videos for all
- [ ] speed: `inference_type="body"` measured 3.7x faster than "full" (4.7 vs 1.3 crops/s with another job on the GPU; body-keypoint diff 0.13 px median); bf16 autocast over the whole model fails in TorchScript MHR
- [ ] write results to docs/rebuild/LOG.md, commit
