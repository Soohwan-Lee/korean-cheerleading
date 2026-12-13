# `packages/shared-domain`

Types, validating parsers and small pure helpers shared by `apps/studio-web`, `@kc/gen` and `@kc/eval`. No I/O, no dependencies. The JSON formats it parses are specified in `docs/rebuild/CONTRACT.md`.

## Data contracts (v3)

| Format | Module | Exports |
| --- | --- | --- |
| `kc-analysis-v3` (one analysed video) and the `kc-ids-v1` sidecar | `src/analysis-v3.ts` | `parseAnalysisV3`, types for members, frames, floor, judgements, events (`StopPoint`, `WaveEvent`, `TransitionEvent`, `IdUncertainSpan`, `RoleExemptEntry`), `GRADES`, `ID_UNCERTAIN_THRESHOLD` |
| `kc-motion-lib-v1` (real-motion snippets) | `src/motion-lib.ts` | `parseMotionLib`, `MotionSnippet`/`MotionMove`/`MotionLibrary`, `mirrorMotionSnippet`, COCO-17 mirror table |
| `kc-motion-curation-v1` (human review of snippets) | `src/motion-curation.ts` | `parseMotionCuration`, `applyCuration`, `snippetVerdict`, `curatedLabel`, `curationProgress` |
| Floor homography | `src/homography.ts` | `homographyFromPoints`, `applyHomography` |
| Synthetic demo analysis (invented data for UI development and test fixtures) | `src/demo-analysis.ts` | `makeDemoAnalysis`; scripts `scripts/make-demo-analysis.ts`, `scripts/make-motion-lib-fixture.ts` |

## Choreography DSL

- `src/index.ts`: one-bar `Bar` (`parseBar`, `expandBar`; poses `neutral`, `high-v`, `low-v`, `t`, two diagonals; steps; patterns `unison`, `mirror`, `canon`).
- `src/routine.ts`: multi-bar `Routine` with the extended pose table (`POSE_ARM_ANGLES`, `POSE_KINEMATICS`), footwork, patterns (`unison`, `mirror`, `alternating`, `level`, `canon` with wave directions), formation templates (`line`, `v-shape`, `two-rows`, `diagonal`, `diamond`), slot assignment and transition speed/collision checks (`analyzeFormationTransition`), cross-bar expansion (`expandRoutine`), and `version: 2` routine session serialization.
- `AudioAnalysisResult` / `parseAudioAnalysis` is the beat-grid shape `@kc/gen` builds from a `kc-analysis-v3` grid (`songToAudioAnalysis`).

## Older formats kept for compatibility

`parseCvTrackImport` (v2 pose-track import) and `RehearsalSession` / `parseSession` (`src/session.ts`) are v2-era and exercised only by tests; the web app does not use them. The v3 analyzer does not produce them.

Run tests from the repository root: `npm test`.
