# Plan: learn the basics from tutorial videos, try better pose models, straight wrists everywhere

Status: `[ ]` open, `[~]` partly done (what is missing is written next to it), `[x]` done and verified.
Videos are private; this repo names them only by alias (`clip-67`, `clip-108` … `clip-119`: 13 tutorial /
audition videos of basic cheer moves, one or a few dancers in practice clothes, several mirrored or slowed down,
many with on-screen coaching tips). "AI" means Gemini (gemini-4-neon-high) watching the video, not a person.

Why: stage costumes (wide sleeves, capes) hide elbows and wrists, so the pose estimate on performance videos is
soft. Practice-clothes tutorials show the same moves clearly, often slowly, with the coach's own corrections.

## 0. Finish the previous round
- [x] 0.1 Second blind AI check of the learned writer (after the upright / longer-hold fix); record it in LOG.
- [x] 0.2 LOG entry for the canon round; push and verify the remote head.

## 1. Tutorial corpus
- [x] 1.1 Download the 13 videos (private folder), aliases in the private list, metadata (length, fps, mirrored,
  slowed, number of dancers).
- [x] 1.2 AI pass per video: every move with start / end time, its name as written or said, arm part and step
  part separately, counts, speed (normal / slowed), mirror mode; every on-screen tip copied verbatim with its
  time and what body part it is about. Output: private JSON per video. Done for 13/13; spot check of one
  video's move names against its frames: matched.
- [~] 1.3 Tips → rule list: group the tips (e.g. "arm not behind the body", "do not bend", "open fully") into
  checkable rules with the body part and the measurement that would check them. Rules that cannot be measured
  from video are listed as such. Captioned tips in only 4 of 13 videos (about 20 tips; two videos share
  one club's caption set); a captions-only second AI pass is running to catch missed text. Measurable so far:
  elbow locked, arm not behind the body. Not measurable with this model: exact angle (SAM 3D flattens raised
  arms ~35 deg). Still to turn into checks: feet together on gather counts, heel to buttock, 45-degree step.

## 2. Pose on the tutorials
- [x] 2.1 Windows for the tutorial videos; run the current pipeline (tracks, SAM 3D Body, RTMW 2D, stabiliser).
  All 13 tutorial windows (`clip-67`, `clip-108` … `clip-119`, 30 fps) finished.
- [x] 2.2 Practice clothes vs costumes, same metrics: implausible frames, elbow straightness on straight holds,
  hold wobble, decoder agreement with AI labels (labels on sampled moments of the tutorials, like clip-54).
  All 13 tutorials vs costumed `clip-54` (both 30 fps, SAM 3D Body): implausible frames 1.1% vs 10.1% pooled
  (per-member median 0.7% vs 9.2%), hold wobble 0.43 vs 0.76 deg/frame, elbow bend median 13.2 (p90 47.0) vs
  20.0 (p90 62.3) deg, grid error median 17.5 vs 19.6 deg (`up` 27.7 vs 31.4 deg); decoder vs AI labels
  0.693 exact / 0.730 coarse across 13 tutorials (3,418 arms; 0.798 / 0.829 on the first three; `clip-54`: 0.724).

## 3. Other pose models (free, local)
- [x] 3.1 Check availability / licence / Windows feasibility of the shortlist (NLF, GVHMR, SAM-Body4D,
  2D-to-3D lifting on RTMW) and pick what can actually run here without paid or gated steps; write down what
  needs the user (e.g. a body-model registration).
- [x] 3.2 Run each runnable candidate on one tutorial window and on the clip-54 window; same metrics as 2.2,
  plus agreement of the cheer decoder with the AI labels. Keep SAM 3D Body unless a candidate wins.
  NLF and RTMW3D-x run; clip-54 SAM 0.669 / RTMW3D-x 0.579 / NLF 0.510, tutorial SAM 0.632 / 0.650 / 0.652.
  No winner: SAM 3D Body stays. GVHMR-family models need a body-model registration (user) and Linux builds.

## 4. Basic-move dictionary
- [x] 4.1 Cut the tutorials at the AI move boundaries; decode arms with the cheer vocabulary per count (all 13
  tutorials, 139 AI-marked moves).
- [x] 4.2 Steps on their own: a small leg vocabulary (feet together / apart, step out, tap, knee up, heel to
  buttock, lunge, squat) from foot and knee positions relative to the pelvis, checked against the AI's step
  descriptions (`basics.py steps` on 139 moves: heel kick 122/139, lunge 116/139, kneel 129/139, squat 112/139,
  jump 100/139 with 50/82 AI-named jumps caught).
- [~] 4.3 Dictionary: per basic move, arm tokens per count, step tokens per count, the tips that apply,
  example frames (private). Full 13-tutorial dictionary (`dictionary.json`: 139 moves, 17 caption-named moves,
  25 tips; `decompose`: 49.2% of squad 4-count arm fragments and 72.0% of step fragments appear in basics) and
  plain-language summary in private notes done; per-move example frames not exported yet.

## 5. Use it
- [~] 5.1 Evaluation: the measurable tips become checks on held counts (e.g. straight elbow on straight
  shapes, arm not behind the body plane, full extension); report them per member and count.
  `form_checks.py calibrate` on all 13 tutorials (3,052 straight arms, 1,336 heel-kick counts): elbow p90 46.8 deg
  (threshold 50 stays), behind p90 5.8 deg (20 stays), heel-kick knee fold median 113.6 / p10 90.9 deg (85 stays,
  slightly below p10). Feet-together and 45-degree step checks still open.
- [~] 5.2 Generation: basic-move arm transitions and step patterns added to the learned grammar (weighted
  against the performance data); the step library from the tutorials. Code in place; full 13-tutorial held-out
  test (138 sequences, 2,689 counts) still worsens squad choreography prediction (LOOCV perplexity at `1e-4` floor
  59.35 -> 67.57, top-1 0.357 -> 0.324), so basics stay excluded by default; tutorial step library not wired in.
- [ ] 5.3 AI blind check of a routine written with the basics vs without.

## 6. Straight wrists everywhere
- [x] 6.1 Every mesh render (`avatar.posed`): flat knife hand, wrist turned until wrist -> knuckle -> fingertip
  lies on the forearm line (3.2 deg median). Checked on a re-rendered canonical playback (clip-54 centre). Only
  the "estimate as is" panel keeps raw hands. The wrist is never scored in evaluation.
- [ ] 6.2 Found while checking 6.1: canonical shapes are placed in the torso frame, so when the torso leans
  (kneel with the upper body pitched forward) a "T side" arm points up on screen and a low diagonal goes into
  the floor. Shapes should keep their elevation against the vertical, not the torso.

## 7. Docs
- [~] 7.1 Plain-language guide (private research notes, Korean): tutorial analysis refreshed with all 13 videos
  (what basic moves look like, tips, what the system can/cannot check); full studio output guide still open.
- [~] 7.2 LOG entries per stage with what was verified and what was not (13-tutorial rerun logged; 5.3 and 6.2 open).
