# `packages/shared-domain`

Shared domain ontology, Motion DSL schemas, symmetry operators, and cross-service data contracts used across `KC-Eval`, `KC-Gen`, extraction services, and `apps/studio-web`.

`src/index.ts` implements the one-bar `Bar` contract and exports the multi-bar `Routine` DSL from `src/routine.ts`. A `Bar` holds the
tempo, ordered members, a team pattern, and eight upper-body and footwork cues.
`parseBar` validates the input. `expandBar` produces eight cells per member with
zero-based beat timestamps in milliseconds. Unison assigns the original cues
to every member. Mirror swaps directional cues for the latter half of the team,
with the center member in the original role for odd-sized teams. Canon delays
each successive member by one count, leaves pre-entry cells empty, and ends at
count eight.

`src/routine.ts` adds:
- Extended cheerleading upper poses (`POSE_ARM_ANGLES`), footwork steps, and five role patterns (`unison`, `mirror`, `alternating`, `level`, `canon` with `left-to-right`, `right-to-left`, and `center-out` wave directions).
- Formation templates (`line`, `v-shape`, `two-rows`, `diagonal`, `diamond`) and transition speed/collision checks (`analyzeFormationTransition`).
- Cross-bar routine expansion (`expandRoutine`) carrying `canon` tail cues across bar boundaries, plus `version: 2` portable routine session serialization (`serializeRoutineSession` / `parseRoutineSession`).

## Planned Responsibilities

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
