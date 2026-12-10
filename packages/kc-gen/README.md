# `packages/kc-gen` (Track B — Neuro-Symbolic Compositional Choreography Generation)

Music-driven 3-stage neuro-symbolic generator and club-constraint solver producing human-readable, teachable Korean cheerleading choreographies for arbitrary squad sizes $N$.

> **Status:** Scaffolding only (no implementation code committed yet).

## 3-Stage Pipeline

1. **Stage 0 · Video-Bootstrapped Primitive Library (Offline Calibration):**
   - Uses 3D pose clips extracted from ~20 reference videos (`services/cv-extractor`) to populate lower-body loops, canonical upper-body poses, authentic ease-out snap curves, and an empirical pose-transition motion graph — requiring zero mocap studio hardware.
2. **Stage 1 · Music-Structure Macro Planner (`macro-planner`):**
   - Consumes `AudioAnalysisResult` (BPM, 8-count bars, functional sections, RMS/onset curves, self-similarity matrix) to plan section energy, formation templates, symmetry operators, and **locked Chorus motif IDs** for long-horizon coherence.
3. **Stage 2 · Factorized Micro-Sequencer & Club Constraint Solver (`micro-sequencer`):**
   - Generates decoupled `LowerLoop`, `UpperPhrase` (transition-constrained graph search + LLM/beam scoring), and collision-free `FormationPath` (Hungarian assignment + min clearance $\ge 0.8\text{m}$).
   - Enforces anatomical joint-velocity limits, **stamina budgets**, **freshman vs. varsity difficulty scaling**, and **audience sightline rules** (front low / back high).
   - Supports **orthogonal track-locking** (keep lower loop & formation locked; regenerate upper phrase only) and exports teachable **8-count club sheets** plus direct reference handoff to `packages/kc-eval`.

## Planned Structure

```text
packages/kc-gen/
├── README.md
├── src/              # Macro planner, graph sequencer, constraint solver, sheet exporter
└── tests/            # Beat alignment, motif consistency, collision & stamina tests
```
