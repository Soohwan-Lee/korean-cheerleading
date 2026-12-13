# `packages/kc-gen`

Rule-based choreography generator for Korean university cheerleading routines. Deterministic per seed, no learned model, no network. Everything below is implemented and covered by `test/`; whether the output is good choreography has not been judged by users (see "Not implemented / not validated").

Pipeline (see the root README for the diagram): song grid -> routine (poses, steps, formations per 8-count) -> phrase casting from a real-motion library -> realized real keypoints -> 8-count sheet / reference JSON.

## What it does

| Layer | Entry points (`src/`) | Behaviour |
| --- | --- | --- |
| One bar | `generateBar`, `regenerateBar`, `exportClubSheet`, `toEvaluationReference` (`generate.ts`, `club-sheet.ts`) | Eight counts of upper pose + step; beginner/advanced rules; per-track locks (`upper`, `lower`, `pattern`) |
| Routine DSL | `generateRoutine`, `regenerateRoutineBar`, `auditRoutine`, `exportRoutineSheet`, `CHEER_SET_PHRASES`, `CHEER_LOWER_LOOPS`, presets (`routine.ts`) | 1-16 bar routines from set phrases (song routines up to 64 bars, `generateRoutineFromAudio`) and cyclic footwork, chorus motif locking, safe formation transitions, feasibility audit (motif consistency, canon tail, formation speed/collision, sightlines, jump limits) |
| Song grid | `songBlocks`, `classifyBlocks`, `generateSongRoutine`, `songToAudioAnalysis` (`song.ts`) | Puts the routine's 8-counts on a measured `kc-analysis-v3` beat grid and a per-block energy curve; without a measured energy curve it uses section labels, or alternates quiet/loud blocks when there are none |
| Motion library | `buildProvisionalLibrary` (`motionlib-build.ts`), `scripts/build-provisional-motionlib.ts` | Local fallback that mines holds and short snippets from analysed clips (honours `motion-curation.json`). The analyzer's `kc-analyze motionlib` is the primary builder (holds + 8/4-count phrases); the studio reads `motion-library.json` first, then `motion-library.provisional.json` |
| Phrase-first casting | `planPhrases`, `alternativesForBar`, `applyPhraseLabels` (`phrase-plan.ts`) | Per 8-count of the song picks a real 8-count phrase (or two 4-count phrases, then holds when phrases run out) by rule scores: quality, agreement of other members, arm change vs section energy, repeat avoidance, weak-beat repair (`repairWeakBeats`: a weak beat holds its neighbour's pose); no back-to-back repeats; a repeated chorus repeats the earlier choice on purpose; ranked alternatives, mirror flip, pinned and blocked bars; writes the phrase's pose labels back into the routine |
| Realization | `realizeRoutine`, `sampleMember`, `sampleRealization` (`realize.ts`) | Plays the cast snippets as 17 real COCO keypoints per member in metres, arrival frames on the song's own count times (irregular counts followed), approach blend 0.17 s, mirror pattern members dance the mirrored snippet |
| Metrics | `measureRealization` (`phrase-metrics.ts`) | Phrase share, repeats, snap arrival error and foot slide measured on the realized output (internal consistency only) |
| Export | `exportSongSheet`, `routineToReferenceAnalysis` (`reference.ts`) | Korean 8-count Markdown sheet for the whole song; a valid `kc-analysis-v3` with `null` judgements (optionally carrying the realized real keypoints) that `@kc/eval/reference` and the analyze page accept as a reference |

Human review lives in the studio (`/create/library`): a local `motion-curation.json` (`kc-motion-curation-v1`, see `docs/rebuild/CONTRACT.md`) lists approved / rejected / relabelled snippets and rules; `realizeRoutine` and the library builders honour it. Library files and curation derive from club videos and are never committed.

Numbers measured on the realized output (chorus coverage, snap error, foot slide) are in `docs/rebuild/LOG.md` (W4/W5).

## Not implemented / not validated

- No learned generator, no LLM/beam scoring, no collision-free formation path search (formations come from templates with transition checks) and no stamina budget beyond the audit's jump limits.
- Legs come from the cast snippet; there is no step-driven leg synthesis.
- Output quality was checked with metrics and by looking, not by dancers or choreographers. The library is small, so a song reuses few distinct phrases.
- Phrase labels come from automatic arm-angle classification and may be wrong.

Run tests from the repository root: `npm test` (or `node --experimental-strip-types --test packages/kc-gen/test/*.test.ts`).
