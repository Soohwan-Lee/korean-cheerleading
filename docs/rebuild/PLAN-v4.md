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

## Stage E — evaluation (after P5)

Baseline references: SyncUp (Zhou, Xu, Yatani — vision-based practice support for synchronised dancing; to re-read before citing details) and the "AI돌분석가" reference in `reference-aidol.md`. Proposed improvements, each measured on the corpus:

1. **Camera-invariant pose agreement:** compare body-frame 3D joint angles (upper arm / forearm direction relative to the torso, knee angle) instead of image angles; holds graded on angle, snaps on timing.
2. **Beat timing:** per member, stop-point (velocity minimum) times vs the beat grid and vs the group median; report early/late in ms per 8-count.
3. **Wave (파도타기) / canon:** detect the same move across members, take each member's onset time, fit lag vs position order; grade order errors, spacing evenness (lag variance) and total sweep time.
4. **Formation and travel:** 3D feet -> floor (homography or the model's camera), arrival position and arrival count per formation change, path smoothness; "arrived 1 count late" style feedback.
5. **Head direction and hands:** member vs group yaw/pitch difference on holds; wrist bend and thumb angle only when visible.
6. **Role-aware grouping:** unison / mirror / canon / level groups decided per 8-count (kept from v3, now on 3D angles).

## Stage G — generation (after E1)

1. **Vocabulary from real 3D motion:** re-mine the library from SAM 3D Body output (joint rotations, not 2D points) so moves are view-independent.
2. **Planning with an LLM, realisation from real motion:** the song's beat grid and sections + club rules (symmetry, canon, level, formation) go to an LLM (Claude/GPT) that writes an 8-count plan over the move vocabulary; the existing phrase realiser retrieves real 3D phrases. No large model training (the corpus is far too small for music-to-dance models and they do not know cheer grammar).
3. **Smooth transitions:** beat-aligned time-warp inside phrases (snaps land on counts), rotation-space blending at boundaries, foot anchoring; a small learned in-betweener only if the measured foot slide / snap error stays high.
4. **Looks like a person, cheaply:** drive a skinned human mesh (the MHR body that SAM 3D Body uses, or a simple rigged avatar) in the browser with three.js from the joint rotations — real-time, no heavy rendering. Optional offline: pose-driven video models (e.g. Wan-Animate) for a photoreal demo clip, only if GPU time allows.
5. Handoff: a generated routine is the reference for Stage E comparison (kept from v3).

## Order and rules

P1 -> P2 -> P3 -> P4 -> P5 -> E1..E6 -> G1..G5, one step at a time, each committed separately with its check in `LOG.md`. UI work runs in parallel only where it does not touch the same files.
