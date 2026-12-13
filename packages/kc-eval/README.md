# `packages/kc-eval`

Two independent parts. The reference comparison is what the studio uses; the label-level evaluators are older, synthetic-tested code.

## `@kc/eval/reference` — compare an analysed clip with a reference choreography (used by `/analyze`)

`compareToReference(clip, ref, options)` (`src/reference/`) takes two `kc-analysis-v3` objects (the reference can be another analysed clip or a generated routine exported by `@kc/gen`) and returns:

- **Alignment** (`alignByCounts`): clip count k <-> reference count k + delta on the integer count grid. `auto` picks the shift where most 8-count blocks have at least 6 of 8 settled poses within 25 degrees and reports the block hits against chance; a manual +/- counts shift is supported (`withManual`). If the alignment is not clearly above chance the result says so instead of comparing.
- **Per half-beat window grading** of each member's arm and leg segment angles (image plane, optional left/right `mirror`) against the reference: consensus of the reference members when they dance in unison, otherwise the member in the same slot (`target`, `partner`). Legs may deviate by the reference group's own spread (`allowance: 'legs' | 'all' | 'none'`, default `'legs'`; see LOG W8b), arms stay strict. Signed elevation errors, stop-point timing (a TS port of the analyzer's stop detection), count shift ("N counts early/late") and a per-8-count summary (`BarDiff`).
- `flagAgreement(group, cmp)`: how often the reference comparison flags the same windows as the group (leave-one-out) judgement.

It runs in the browser on already-computed data and does not modify `analysis.json`. Known limits and measured behaviour: `docs/rebuild/LOG.md` (W8, W8b): no same-choreography reference clip exists in the corpus, so agreement with a true same-choreography reference is not measured; legs are the least reliable column; a single or unison generated reference has no spread, so legs are graded strictly.

## Label-level evaluators (`src/index.ts`, `src/routine.ts`)

`evaluateObservations(grid, { reference | pattern, timingToleranceMs })` scores one eight-count grid of canonical pose labels and timing offsets against a `Bar` reference or against group consensus (unison / mirror / canon). `evaluateRoutine` and `compareRoutineReports` extend this to multi-bar `Routine`s (patterns, wave entry-order / interval / global-offset decomposition, formation path and arrival checks, abstention on occluded / id-risk / low-confidence cells, leader overrides, retry diffs). Tested on synthetic inputs only (`test/evaluate.test.ts`, `test/routine.test.ts`); the web app does not call them. Measurement from real video is done by `services/analyzer`, which writes the judgements into `kc-analysis-v3`.

Run tests from the repository root: `npm test` (reference tests: `packages/kc-eval/test/reference-compare.test.ts`).
