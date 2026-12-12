# `packages/kc-gen` (Track B — Neuro-Symbolic Compositional Choreography Generation)

Music-driven 3-stage neuro-symbolic generator and club-constraint solver producing human-readable, teachable Korean cheerleading choreographies for arbitrary squad sizes $N$.

The runnable prototype now provides both:
1. One-bar `Bar` generation (`generateBar`, `regenerateBar`, `exportClubSheet`).
2. Multi-bar cheerleading `Routine` generation (`src/routine.ts`):
   - `generateRoutine(options)` — builds 1–16 bar routines from Korean university cheerleading set-phrases (`CHEER_SET_PHRASES`), cyclic footwork loops (`CHEER_LOWER_LOOPS`), presets (`elka-5-front`, `wave-showcase`, `standard-32`), Chorus motif locking (`M1`), and safe formation transition counts.
   - `regenerateRoutineBar(routine, barIndex, options)` — orthogonal locks per bar (`upper`, `lower`, `pattern`, `formation`) with optional Chorus `motifSync`.
   - `auditRoutine(routine)` — checks motif consistency, canon tail continuity, formation movement speed/collisions, front-back sightlines, stamina jump limits, and cross-bar transitions.
   - `exportRoutineSheet(routine)` — exports multi-bar Korean Markdown 8-count club sheets including `[파도 이어짐]` tail annotations.

## Real-keypoint realization (W3, provisional)

`realizeRoutine(model, library, {seed})` (`src/realize.ts`) turns a routine into motion made of real human keypoint snippets from a `kc-motion-lib-v1` library (`@kc/shared-domain` `parseMotionLib`): per member and count it picks a snippet of the wanted pose (or the left/right mirror of the mirror pose), lands its arrival frame on the beat, blends the previous pose in over 0.17 s with rigid limbs, and `sampleMember(t)` returns 17 joints in metres. Deterministic per seed. `scripts/build-provisional-motionlib.ts` builds a local, **provisional** library from `$KC_MEDIA_ROOT/library/*/analysis.json` until the analyzer's `kc-analyze motionlib` exists; its output is derived from club videos and must not be committed. Not implemented: multi-beat phrases, step-driven legs (legs come from the snippet), real-keypoint reference/sheet export.

Human review (W3c): a local `motion-curation.json` (`kc-motion-curation-v1`, see `docs/rebuild/CONTRACT.md`) lists approved / rejected / relabelled snippets and bulk exclusions made on `/create/library`. `buildProvisionalLibrary(clips, { curation })` and `realizeRoutine(model, library, { curation })` honour it: rejected snippets are never used, approved ones are preferred.

## Prototype API

| Function | Behavior |
| --- | --- |
| `generateBar(options)` | Generates eight counts and uses a seeded pattern when the caller omits `pattern`. |
| `regenerateBar(bar, options)` | Keeps tempo and members and changes as many unlocked counts as the constraints allow. Set `locks.upper` or `locks.lower` to `true` or to an array of one-based count numbers. Set `locks.pattern` to `true` to keep the pattern. |
| `exportClubSheet(bar)` | Exports a Korean Markdown cue sheet with role-specific poses, steps and wait counts. |
| `toEvaluationReference(bar)` | Returns a validated copy for `KC-Eval`. |

Beginner is the default difficulty. Both levels prevent direct high-V to low-V transitions in either direction. Beginner also excludes jumps and direct switches between opposite diagonals. Advanced allows up to two nonconsecutive jumps in each phrase. Contradictory locks produce an error identifying the affected track.

## Planned 3-Stage Pipeline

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
└── test/             # Generation, club sheet and evaluation handoff tests
```
