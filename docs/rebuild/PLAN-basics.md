# Plan: learn the basics from tutorial videos, try better pose models, straight wrists everywhere

Status: `[ ]` open, `[~]` partly done (what is missing is written next to it), `[x]` done and verified.
Videos are private; this repo names them only by alias (`clip-67`, `clip-108` … `clip-119`: 13 tutorial /
audition videos of basic cheer moves, one or a few dancers in practice clothes, several mirrored or slowed down,
many with on-screen coaching tips). "AI" means Gemini (gemini-4-neon-high) watching the video, not a person.

Why: stage costumes (wide sleeves, capes) hide elbows and wrists, so the pose estimate on performance videos is
soft. Practice-clothes tutorials show the same moves clearly, often slowly, with the coach's own corrections.

## 0. Finish the previous round
- [ ] 0.1 Second blind AI check of the learned writer (after the upright / longer-hold fix); record it in LOG.
- [ ] 0.2 LOG entry for the canon round; push and verify the remote head.

## 1. Tutorial corpus
- [ ] 1.1 Download the 13 videos (private folder), aliases in the private list, metadata (length, fps, mirrored,
  slowed, number of dancers).
- [ ] 1.2 AI pass per video: every move with start / end time, its name as written or said, arm part and step
  part separately, counts, speed (normal / slowed), mirror mode; every on-screen tip copied verbatim with its
  time and what body part it is about. Output: private JSON per video.
- [ ] 1.3 Tips → rule list: group the tips (e.g. "arm not behind the body", "do not bend", "open fully") into
  checkable rules with the body part and the measurement that would check them. Rules that cannot be measured
  from video are listed as such.

## 2. Pose on the tutorials
- [ ] 2.1 Windows for the tutorial videos; run the current pipeline (tracks, SAM 3D Body, RTMW 2D, stabiliser).
- [ ] 2.2 Practice clothes vs costumes, same metrics: implausible frames, elbow straightness on straight holds,
  hold wobble, decoder agreement with AI labels (labels on sampled moments of the tutorials, like clip-54).

## 3. Other pose models (free, local)
- [ ] 3.1 Check availability / licence / Windows feasibility of the shortlist (NLF, GVHMR, SAM-Body4D,
  2D-to-3D lifting on RTMW) and pick what can actually run here without paid or gated steps; write down what
  needs the user (e.g. a body-model registration).
- [ ] 3.2 Run each runnable candidate on one tutorial window and on the clip-54 window; same metrics as 2.2,
  plus agreement of the cheer decoder with the AI labels. Keep SAM 3D Body unless a candidate wins.

## 4. Basic-move dictionary
- [ ] 4.1 Cut the tutorials at the AI move boundaries; decode arms with the cheer vocabulary per count.
- [ ] 4.2 Steps on their own: a small leg vocabulary (feet together / apart, step out, tap, knee up, heel to
  buttock, lunge, squat) from foot and knee positions relative to the pelvis, checked against the AI's step
  descriptions.
- [ ] 4.3 Dictionary: per basic move, arm tokens per count, step tokens per count, the tips that apply,
  example frames (private). Summary of what basic cheer moves look like (which shapes, which transitions,
  which steps) in plain words.

## 5. Use it
- [ ] 5.1 Evaluation: the measurable tips become checks on held counts (e.g. straight elbow on straight
  shapes, arm not behind the body plane, full extension); report them per member and count.
- [ ] 5.2 Generation: basic-move arm transitions and step patterns added to the learned grammar (weighted
  against the performance data); the step library from the tutorials.
- [ ] 5.3 AI blind check of a routine written with the basics vs without.

## 6. Straight wrists everywhere
- [x] 6.1 Every mesh render (`avatar.posed`): flat knife hand, wrist turned until wrist -> knuckle -> fingertip
  lies on the forearm line (3.2 deg median). Checked on a re-rendered canonical playback (clip-54 centre). Only
  the "estimate as is" panel keeps raw hands. The wrist is never scored in evaluation.
- [ ] 6.2 Found while checking 6.1: canonical shapes are placed in the torso frame, so when the torso leans
  (kneel with the upper body pitched forward) a "T side" arm points up on screen and a low diagonal goes into
  the floor. Shapes should keep their elevation against the vertical, not the torso.

## 7. Docs
- [ ] 7.1 Plain-language guide (private research notes, Korean): what the system does, what was learned from
  the tutorials, how to read the outputs.
- [ ] 7.2 LOG entries per stage with what was verified and what was not.
