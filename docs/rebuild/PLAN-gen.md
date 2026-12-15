# Generation plan (Stage G) — basic moves from 3D, then routines that look like people

Status (2026-12-16): G1-G4 baseline implemented on two pilot clips (`moves.py`, `generate.py`, `avatar.py`; results in `LOG.md`). G1 v2 adds connecting motions and steps; G2b (`generate2.py`) replaces per-count stitching with real 4-count units joined at landings, after the v1 preview did not look like the videos. Still to do: jump take-off/landing, learned G2, relation templates (canon / wave parts per member), formation travel, browser mesh, G5.

## What we have to learn from

- SAM 3D Body (body mode) on frontal, fixed-camera action-song clips: per member, per frame, 25 KC keypoints in 3D plus MHR pose parameters (`mhr_body_pose_params`, `mhr_global_rot`, joint coordinates), stabilised.
- Beat grid per song (beats, 8-count bars, sections) from the analyzer's `audio` block.
- Stage E prototype already gives, per count: landing frame (beat + group offset), hold vs moving, and who moves with whom (unison / mirror / groups / lead part).
- Size today: 2 pilot clips (9 dancers, ~650 counts each side of the beat grid); 2 more clips queued. The private list of clips stays in `KC-local`.

## Principles

1. **Domain grammar first, learning second.** Cheer action songs are built from a small set of arm shapes hit on the beat, held, repeated on the other side, and arranged in 8-counts. Encode that explicitly; learn only what the data can support.
2. **Real motion, not synthesized limbs.** Every generated count is realised from a real dancer's 3D motion (retimed), so it moves like a person.
3. **Local only.** No paid API. A local LLM is optional and only for naming / explaining / turning a text request into constraints.
4. **Every step is checked by eye** (contact sheets, rendered previews) and by the Stage E evaluator (a generated routine should score as clean unison).

## G1 — basic-move vocabulary (first)

Unit: one member, one count (from the previous landing to this landing).

- **Per-arm states.** Each arm at a landing: upper-arm direction + forearm direction in the dancer's body frame. Left arms are mirrored into the right-arm frame so both arms share one alphabet. Agglomerative clustering with an angle threshold on the same scale as the evaluation tolerance (~25°). Rule-based names from geometry: elevation (up / high diagonal / side / low diagonal / down), azimuth (out / front / across), elbow (straight / bent), e.g. `up-out straight`.
- **Leg states** by rules: stand, kneel, lunge, squat, leg lift / kick.
- **Pose token** = (left arm state, right arm state, leg state). Mirror folding: a pose and its left-right mirror share one canonical token with a side flag. Known cheer shapes get their names when the rules match clearly (high V, low V, T, touchdown, hands on hips, clasp); everything else keeps a descriptive name.
- **Count token** = pose token + motion type (`hold` if the pose did not change from the previous count, `hit` if it snapped there, `flow` if it never stops).
- **Phrases.** Each member's 8-count is a token sequence; near-identical 8-counts (edit distance, mirror-aware) are merged into phrases with their occurrences, which reveals repeats, "other side" repeats and choruses.
- Output (private): `KC-local/posebench/moves/vocab.json` and a contact sheet per arm state and per pose token with real video crops. Check: crops in one cluster look like the same move; counts per token; what share of counts the top-N tokens cover.

## G2 — sequence model

- **Baseline (now):** back-off n-gram over count tokens plus explicit structure:
  - 8-count closure: the phrase ends on a hold;
  - left-right repeat of the next 8-count;
  - chorus repetition by song section;
  - relation template per 8-count: unison, mirror pair, alternating, levels.
- **Learned (when the corpus is ~20+ clips):** small Transformer over count tokens conditioned on beat position, section and template, trained on the A6000. Decoding is constrained by the same rules.
- **Fine-tuning option, tested later as a comparison, not the core:** music-to-dance models trained on AIST++ in SMPL. Examples are EDGE (diffusion) and Bailando (VQ + GPT); the closest recent work is AtomicDance (see the vault survey).
  - Reasons it is not the core: our data is small, comes from monocular estimates, and is a different style. Those models also give little control over symmetry and 8-count structure.
  - If tried: convert MHR to SMPL, fine-tune on our clips, then score with Stage E and a user check. Licences must be checked before use.

## G3 — realisation

- **Motion matching:** for each generated count, pick a real member-count of that token. Choose it so its start pose matches the end of the previous count; joint-angle distance in the body frame, mirrored clips allowed.
- **Time-warp:** piecewise time-warp so every landing hits its beat (plus the measured natural lead) and snap speed is preserved. Short blends at the count boundaries; the feet are anchored.
- **Formation:** members are placed on a formation template (existing `formation` code). Relation templates assign each member's token: same, mirror, delayed for a wave, or a different level.

## G4 — looks like a person

- Drive a neutral, gender-neutral skinned mannequin from the MHR pose parameters. Preview offline first (rendered video), then in the browser (three.js), replacing the Canvas silhouettes in `/create`.
- No costumes and no faces. An optional pose-to-video model only for demos.

## G5 — teach and hand off

- 8-count sheet with move names and side flags; the per-arm states become the "move cards" (picture + name).
- The generated routine is exported as a reference analysis, so Stage E compares a team's rehearsal against it (kept from v3).

## How we will know it works

- **Vocabulary:** cluster purity by eye; coverage, i.e. the top 30 tokens covering most counts.
- **Generated routines:**
  - beat-hit alignment;
  - rule violations, which should be zero;
  - Stage E sync score on the realised group, which should be clean;
  - diversity versus copying, via n-gram overlap with the training phrases;
  - a club member's rating of teachability / "looks like a cheer".

## Order

G1 on the pilots → contact-sheet check → G2 baseline → G3 → G4 offline preview → review with the user → more clips → learned G2 and the fine-tuning comparison.
