# `packages/shared-domain`

Shared domain ontology, Motion DSL schemas, symmetry operators, and cross-service data contracts used across `KC-Eval`, `KC-Gen`, extraction services, and `apps/studio-web`.

> **Status:** Scaffolding only (no implementation code committed yet).

## Responsibilities

- **Cheerleading Motion DSL:** Formal definitions for orthogonal choreography layers:
  - `LowerLoop` (3–4 cyclic footwork primitives + stage transition walks)
  - `UpperPose` (20–40 canonical geometric poses with target angles and beat-relative snap easing curves)
  - `FormationTemplate` (stage 2D slots for arbitrary squad size $N$)
  - `SymmetryOperator` (`Unison`, `Mirror-LR`, `Canon`, `Level`)
- **Inverse Symmetry Normalization:** Deterministic joint-remapping rules (e.g., `Mirror_X` swapping left/right arm angle sign and channel indices for `Mirror-LR` roles) shared identically by both evaluation and 3D synthesis.
- **Cross-Service JSON Contracts:**
  - `AudioAnalysisResult` (`services/audio-analyzer` → engines)
  - `PoseTrackResult` (`services/cv-extractor` → `packages/kc-eval`)
  - `ChoreographyDSL` (`packages/kc-gen` → `apps/studio-web` & `packages/kc-eval` reference handoff)
  - `EvalReport` (`packages/kc-eval` → `apps/studio-web`)

## Planned Structure

```text
packages/shared-domain/
├── README.md
├── schemas/          # JSON / Zod contracts for Audio, PoseTrack, MotionDSL, EvalReport
├── primitives/       # Canonical upper poses (45°/90°), lower loops, snap curves
└── symmetry/         # Unison, Mirror-LR, Canon, Level role-graph helpers
```
