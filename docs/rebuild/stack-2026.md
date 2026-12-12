# Stack decision (2026-12 survey)

Verified against primary sources on 2026-12-12 unless marked ⚠️. Apple-Silicon FPS not yet measured.

| Stage | Choice | License | Why / alternatives |
|---|---|---|---|
| 2D pose (offline) | **RTMO-m/l via `rtmlib` + onnxruntime** (one-stage, cost flat in #people; COCO 70.9/72.4 AP, CrowdPose 71.1/73.2) | Apache-2.0 | RTMPose-l top-down (76.5 AP, slower per person); RTMW-l for 133 kp whole-body (hands/pompoms). YOLO26/11-pose is **AGPL-3.0** → avoid as default. MediaPipe Pose = single-person/selfie use only. |
| 2D pose (browser) | ONNX Runtime Web (WebGPU→WASM) + `Xenova/RTMO-s` | Apache-2.0 | MoveNet MultiPose caps at 6 people. |
| Tracking | `trackers` (Roboflow, Apache-2.0) BoT-SORT/OC-SORT → **N-slot assignment + offline tracklet stitching (GTA-style) + user ID correction (`ids.json`)** | Apache-2.0 | CAMELTrack (keypoint cues, DanceTrack HOTA 69.3, Apache) as accuracy upgrade; boxmot is AGPL; MOTIP needs CUDA ⚠️. Wave/canon: use position/order priors, not appearance. |
| Floor / top view | ankle keypoints + 4-point floor homography (`cv2.findHomography`) | — | 3D HMR (GVHMR, Multi-HMR CC-BY-NC, PromptHMR) optional research only. |
| Beats | **`beat-this` (CPJKU) final0**, no DBN; 8-count grid from downbeats | MIT | madmom/BeatNet unmaintained (2018 sdist); allin1 needs NATTEN. Structure: `all-in-one-infer` fork ⚠️ or rule-based on 8-count energy. Browser: `musetric/beat-this-onnx` (~190 MB). |
| Generation | rule/neuro-symbolic over a mined vocabulary | — | EDGE/GCD/Lodge need CUDA and/or non-commercial licenses, output SMPL, ignore cheer grammar. 2026 work (ChoreoStudio, Atomic Movements) supports explicit plan + discrete vocabulary. |
