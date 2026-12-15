# posebench progress (resume here)

Goal (user, 2026-12-15): accurate pose tracking first — compare several pose models on frontal fixed-camera action-song clips; joints kept = body 13 + head direction (face points) + hands (thumb tip, index MCP, middle tip, pinky MCP).

Setup: `KC_MEDIA_ROOT=~/Desktop/github/KC-local`; videos in `corpus/` (85lm83M1ydM, C9er8zlV03g, CVdP0_X7ME4, GTIhu4Flc6k, 2NNv1uZhQdk; QU1i/NeSF are DRM-blocked, skipped). Windows + RTX A6000, `uv sync` here (torch cu126, onnxruntime-gpu<1.24; import torch before onnxruntime).

Pipeline: `prep.py` (frames 15 fps + YOLOX-x HumanArt + ByteTrack, shared by all models) -> `run_pose.py <model>` -> `metrics.py` (label-free: L/R swaps, orientation blinks, wrist jitter, bone CV, drop %, hand %, speed) -> blind side-by-side review (todo).

Status:
- [x] prep.py on 6 windows
- [x] smoke test rtmpose-l-tta, rtmw-x, vitpose-h on 85lm 085-095 (sapiens2-1b ~0.4 s/crop with TTA)
- [ ] all 4 models x all windows (background run started), metrics table
- [x] render.py blind 2x2 review (crop to dancer region)
- [ ] SAM 3D Body: runner `sam3d-body` written (repo cloned to KC-local/third_party/sam-3d-body, `uv run --group sam3d`, PYTHONPATH=that repo). HF login done (appleorangejuice) but gated access NOT yet granted (403) -> waiting for Meta approval.
- [ ] write results to docs/rebuild/LOG.md, commit
