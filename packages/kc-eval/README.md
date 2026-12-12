# `packages/kc-eval`

Track A evaluates one eight-count phrase from a member-major grid of observations. Each cell accepts a canonical upper-pose token and a signed timing offset in milliseconds relative to that member's beat. Rows may contain fewer than eight cells. Use `null` for missing interior cells or an entirely unobserved member.

`evaluateObservations(grid, { reference, pattern, timingToleranceMs })` supports two sources of pose targets.

- **Reference** expands a shared-domain `Bar` and compares each observation with the corresponding member's cue. The rows follow `reference.members` order and the reference supplies the pattern.
- **Consensus** uses the declared Unison, Mirror-LR or Canon pattern. It aligns the observations to the source count, normalizes mirrored roles, and requires at least two observations that agree and a strict majority. The resulting score describes agreement with the observed group. Canon counts before a member enters have no target.

Timing compares the supplied offset with zero. Negative offsets are early and positive offsets are late. The default tolerance is ±100 ms, inclusive. Each cell reports pose and timing evidence independently, and the summary counts the assessed cells for each measure. Korean feedback points to the member and performed count. Reference mismatches and timing deviations produce practice cues. Consensus mismatches show vote counts and prompt the member to confirm their intended role and pose with the leader.

`src/routine.ts` adds multi-bar Beyond-SyncUp evaluation (`evaluateRoutine` and `compareRoutineReports`):
- Evaluates `unison`, `mirror`, `alternating`, `level`, and cross-bar `canon` tail continuity in both `reference` and `consensus` modes.
- **Wave 3-Factor Decomposition (`waveAnalysis`):** separates entry order inversions, inter-member interval spread, and global music offset.
- **Formation Evaluation:** separates path speed/collision risks from arrival spatial error and arrival timing.
- **Uncertainty Abstention & Leader Override:** abstains (never falsely penalizes) on `occluded`, `idSwitchRisk`, or low `confidence < minConfidence`, and lets leaders mark intentional variations to prevent false alarms.
- **Retry Diff (`compareRoutineReports`):** tracks resolved, persisting, and newly introduced issues across rehearsal attempts.

Run the synthetic tests from the repository root with `node --experimental-strip-types --test packages/kc-eval/test/evaluate.test.ts`.

## Planned video evaluation

- Extract pose tracks and align snap timing with audio beat estimates.
- Measure hold angles and transition speed from joint trajectories.
- Assess formation spacing, line straightness, and transition clearance on a calibrated ground plane.
- Combine verified measurements across bars into coaching drills.
