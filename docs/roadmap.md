# Implementation Roadmap

> **Current phase** — Multi-bar prototype (`Routine` v2 DSL with **16 articulated basic poses** and `POSE_KINEMATICS`, `kc-gen` **16 real-motion set-phrases**/motif/audio-driven generator, `kc-eval` wave/formation/abstention/retry evaluator, daylight consumer-friendly `apps/studio-web` with visual 16-pose picture picker, browser audio sync, and live `<video>+<canvas>` skeleton overlay, plus offline Python `services/audio-analyzer` and `services/cv-extractor` `track_cli.py`, `motion_miner.py`, and `render_overlay.py`). The phases below cover longer-term research &amp; Tier A 3D goals.

## Next validation steps

1. Have a leader annotate intended roles and entrances independently of the observed performance. Include intentional mirror pairs, staggered entrances, occlusions and shared mistakes.
2. Compare simultaneous voting, role-aligned voting and a supplied reference on the same observations. Report false corrections, missed errors and abstentions separately.
3. Compare a common sheet and role-specific sheets for the same phrase. Record first independent performance, questions and role errors before introducing automated extraction.
4. Benchmark video and beat extraction against the manual annotations before connecting either to feedback. Keep recordings and identifying labels outside this repository.

## Phase 0 · Domain Calibration & Video Bootstrapping

- Finalize canonical Korean university cheerleading vocabulary in `packages/shared-domain/`:
  - 3–4 lower-body footwork loops (e.g., bounce, march, step-touch, V-step)
  - 20–40 upper-body canonical poses with target joint-angle tolerances (e.g., High-V 45°, Low-V 45°, T 90°, Diagonal, Punch, Dagger, Clasp)
  - Formation templates & symmetry operators (`Unison`, `Mirror-LR`, `Canon`, `Level`)
- Run offline `GVHMR` / `Multi-HMR` extraction on ~20 reference clips to capture authentic snap-transition ease-out curves and transition probabilities without a motion-capture studio.

## Phase 1 · Extraction Services & Shared Domain Contracts

- **`packages/shared-domain`:** Define TypeScript/JSON schemas for `MotionDSLBar`, `PoseTrackResult`, `AudioAnalysisResult`, and `EvalReport`, plus symmetry inverse transforms.
- **`services/audio-analyzer`:** Integrate `Beat This!` (beat/downbeat & 8-count bar alignment) and `All-In-One` (functional sections, RMS energy, onset density, self-similarity matrix).
- **`services/cv-extractor`:** Implement the 2-tier monocular extractor (`Tier A`: `Multi-HMR`/`GVHMR` + `SAM 2`; `Tier B`: `RTMPose`/`YOLO-Pose` + `ByteTrack` + optional 4-point floor homography) outputting unified `PoseTrackResult` JSON.

## Phase 2 · Dual-Track Core Engines

- **`packages/kc-eval` (Track A):**
  - Role- and symmetry-aware synchronization engine (`Unison`, `Mirror-LR`, `Canon`, `Level`)
  - Separated **Hold Angular Error** (`°`) and **Snap Onset Latency** (`ms`) metrics
  - Top-down formation geometry metrics (spacing uniformity, line straightness, L-R balance, path collisions)
  - Grounded Drill Card synthesizer conditioned strictly on verified kinematic metrics
- **`packages/kc-gen` (Track B):**
  - Stage 1 Music-Structure Macro Planner (enforced Chorus motif consistency & section energy progression)
  - Stage 2 Factorized Micro-Sequencer (transition-constrained motion graph + Hungarian formation matching + club constraints: stamina, freshman difficulty, sightline occlusion)
  - Orthogonal partial-regeneration API & 8-count club sheet exporter

## Phase 3 · Interactive Studio & Evaluation

- **`apps/studio-web`:** Build the unified Next.js + Three.js workspace supporting:
  - **Eval View:** Synced video player + Top-Down Formation Minimap + 8-Count Sync Strip + Grounded Drill Cards + Ghost Ideal / Mirror-Pair comparator
  - **Gen View:** 5-track co-creation timeline (`Music Structure`, `Formation & Path`, `Symmetry Rule`, `Upper-Body Pose`, `Lower-Body Loop`), 3-POV Three.js squad preview (`Audience`, `Top-Down`, `Mirror`), and direct reference handoff to `KC-Eval`
- **Verification & Studies:** Synthetic error-injection benchmark for `KC-Eval`, computational music-motion metrics (`BAS`, motif consistency, collision rate) for `KC-Gen`, and HCI user studies with university cheerleading club members.
