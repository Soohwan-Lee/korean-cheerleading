# `packages/kc-eval` (Track A — Any-Video Synchronization & Formation Evaluation)

Core evaluation engine turning `PoseTrackResult` + `AudioAnalysisResult` (from any monocular rehearsal, stage camcorder, handheld, or online video) into symmetry-aware synchronization diagnostics, formation geometry metrics, and biomechanics-grounded coaching drills.

> **Status:** Scaffolding only (no implementation code committed yet).

## Responsibilities

1. **Role- & Symmetry-Aware Synchronization (`symmetry-sync`):**
   - Applies formation role graphs (`Unison`, `Mirror-LR`, `Canon`, `Level`) per 8-count bar before computing inter-dancer pose deviations so intentional symmetry is never penalized.
2. **Hold vs. Snap Decomposition (`hold-snap`):**
   - **Hold Angular Error:** Measures upper-arm angular deviation (`°`) and hold stability at beat peaks against canonical targets (`45°`, `90°`, `180°`) or team median.
   - **Snap Onset Latency:** Measures transition angular-velocity peak offsets (`ms`) across members to capture crispness and simultaneous snap timing.
3. **Top-Down Formation Geometry (`formation-eval`):**
   - Evaluates row/column spacing uniformity (`cm`), line/diagonal/V-shape straightness (perpendicular RMSE), left-right positional balance, sightline inversion, and inter-dancer transition clearance.
4. **Grounded Drill Card Generator (`drill-cards`):**
   - Aggregates worst-performing `(bar, member/wing, metric)` clusters into actionable senior-style coaching prescriptions strictly grounded in verified numeric measurements (with deterministic offline template fallback and optional structured LLM phrasing).

## Planned Structure

```text
packages/kc-eval/
├── README.md
├── src/              # Role graph, Hold/Snap engine, formation geometry, drill cards
└── tests/            # Synthetic error-injection & symmetry-invariance unit tests
```
