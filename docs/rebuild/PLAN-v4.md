# KC Studio v4 plan — 3D pose first, then evaluation and generation on top

Status: draft 2026-12-15. Claim hygiene: "measured" = numbers in `docs/rebuild/LOG.md` or `services/posebench`; everything else is a proposal.

## Why

The biggest practical problem is pose extraction: joints jump when a dancer turns around, when an arm passes behind the torso and when dancers overlap. Every downstream feature (scores, drill cards, motion library, generation) inherits these errors. v3 patched the symptom in 2D (flip TTA + a front/back Viterbi). v4 moves to a 3D body model so front/back and left/right are decided once per body, not per joint.

Target input: frontal, fixed-camera (no zoom/pan) action-song videos.

## Joint set (user decision 2026-12-15)

Body 13 (head, shoulders, elbows, wrists, hips, knees, ankles) + head direction (from face points, used only as one 3D yaw/pitch/roll) + per hand: wrist, thumb tip, index MCP, middle tip, pinky MCP (wrist bend, thumb angle, palm facing). Fine checks (head, hands) are graded only where visible and confident; otherwise "근거 부족".

## Stage P — accurate pose tracking (now)

| # | Step | Check |
|---|---|---|
| P1 | Model comparison on shared boxes/tracks (`services/posebench`): rtmpose-l+TTA (current), RTMW-x, RTMW3D-x, ViTPose++-H, Sapiens2-1B, SAM 3D Body | label-free metrics (L/R swaps, orientation blinks, wrist jitter, bone CV, **unison spread**), blind 2x2 review videos |
| P2 | Temporal stabiliser for the chosen model: (a) torso yaw continuity from 3D shoulders/hips (reject 1-3 frame yaw spikes > 90 deg), (b) Hampel outlier test per joint, (c) gap fill <= 0.4 s by interpolation in joint-rotation space, (d) light offline smoothing that keeps snaps (Savitzky-Golay / One-Euro, chosen by measurement) | before/after metrics + review video of turns and arm-behind-torso spans |
| P3 | Visibility: SAM 3D Body always returns a full body, so "guessed" joints must be marked. Use a fast 2D model's per-joint confidence at the projected point (and self-occlusion from the 3D depth order) as visibility; invisible joints are filled for display but down-weighted / abstained in grading | share of graded windows with an occluded joint; spot-check video |
| P4 | Speed: measure body-only decoding, bf16/fp16, batching; target a 3-min clip with 10 dancers in < 20 min on the A6000 | wall time per clip |
| P5 | Integrate into `services/analyzer` (`--pose sam3d`), write `kp3d` + head direction + hands into `kc-analysis` (contract bump), re-run the corpus, rebuild the motion library | pytest, parser, corpus table |

## Data (user direction 2026-12-15)

- Only frontal (or near-frontal from slightly above/below) fixed-camera action-song (액션곡) videos; drop diagonal/side views, cinematic cuts, zooms and fancams. Cheer songs performed as slow/lyrical pieces are not action songs and are excluded.
- Start small: clubs that perform with few members (4-6) first, then larger groups.
- Pilot first: analyse 1-2 clips end to end, look at the result, adjust, then decide how much more to collect and analyse.
- Which clubs/videos are used is not published in this repo; the list lives in the private local folder.

## Stage E — evaluation (after the pilot clips)

SyncUp (Zhou, Xu, Yatani) is the baseline, not the boundary: it compares each member's 2D limb directions with the group average and a leader-relative timing offset, so mirror / alternate / canon parts read as errors and holds vs snaps are not separated. Literature notes are in the private vault (`싱크 평가 - 확장 조사 2026-12`). What to measure, per 8-count:

1. **Who should match whom (relation discovery):** for each pair of members test identity, left-right mirror, k-count delay (canon / wave) and level offset; pick the relation with the lowest residual, form groups (unison, mirror pair, alternate/checkerboard rows, canon chain, level groups), and grade sync only inside a relation. A leader can confirm/correct the discovered structure.
2. **Hit and hold quality:** treat each snap as a step response in body-frame 3D angles — arrival time vs the beat (per-member bias and spread), overshoot / bounce ("hit, don't bounce"), hold stability, early release; hold-agreement across the relation group.
3. **Beat timing:** stop-point times vs the music beat grid and vs the group, early/late in ms.
4. **Wave / canon:** order errors, lag evenness, total sweep time.
5. **Formation:** floor positions from 3D feet, spacing evenness, line straightness, arrival count after a transition, path.
6. **Head direction and hands:** yaw/pitch vs group on holds; wrist bend and thumb angle only when visible.
7. **Audience view:** the same deviations weighted by how visible they are from the front (a 10° error in depth reads less than one in the image plane).
8. **Validation:** pilot-club leaders mark errors on 2-3 clips; synthetic perturbations (delay one member, mirror error) for detection thresholds.

## Stage G — generation (after E1-E2)

Not LLM-only and no paid API. Learn the cheer grammar from data, realise with real motion (detailed steps in `PLAN-gen.md`):

1. **Move vocabulary:** segment the 3D pose stream on the beat grid into count-level units, cluster, fold left/right mirrors into one token + flag, label clusters with club names for moves (high V, T, punch, clasp, ...). This also serves evaluation (move-level feedback).
2. **Sequence model:** baseline n-gram / grammar, then a small Transformer over move tokens conditioned on beats, song section and a group-relation template (unison / mirror / canon / level); trained on the local corpus on the A6000, constrained decoding for symmetry and 8-count closure. LLMs only optional for naming/explaining.
3. **Realisation:** motion matching over real 3D phrases, piecewise time-warp that pins hits/holds to counts (keeps snap speed), learned or graph-based transitions with a "beats remaining" cost, foot anchoring.
4. **Looks like a person, cheaply:** drive a skinned human mesh (MHR from SAM 3D Body, exported for three.js) from the joint rotations in the browser; neutral mannequin style, no costumes. Optional offline pose-to-video only for demos.
5. Handoff: a generated routine is the reference for Stage E comparison (kept from v3).

## Order and rules

P1 -> P4 (speed) -> pilot clips (1-2, few members) end to end -> P2/P3 on what the pilot shows -> E1-E2 -> G1 -> review with the user -> more data / E3-E7 / G2-G4. One step at a time, each committed separately with its check in `LOG.md`. UI work runs in parallel only where it does not touch the same files.
