# Reference system: "AI돌분석가" 칼군무 일치율 shorts

Source: public YouTube shorts (e.g. `uVOKvWdH_xw`, `JbVyeRGzYk4`, `xQXZHWoc6Ls`, `4Q44081Ja1E`), analysed 2026-12-12 from downloaded frames + video descriptions. Frames are not stored in this repo.

## Scoring (stated in the video descriptions — reliable)

- Joint tracking at 24–30 Hz.
- **Total = 25% arm + 25% leg + 25% timing + 25% formation** (formation = position / spacing / transition, ⅓ each).
- Arm/leg: joint-angle difference vs **the mean of all other members** (leave-one-out), not a leader. Small time shift (~1/60 s) allowed for fast moves.
- Timing: moments where hands/feet **stop** (velocity minima, "stop points") vs a half-beat grid at a fixed BPM.
- Judgement unit: **half beat**.

| Grade | Pts | Arm | Leg | Timing | Position/spacing | Transition |
|---|---|---|---|---|---|---|
| PERFECT | 100 | ≤10° | ≤5° | ≤0.08 s | ≤15 cm | ≤0.12 s |
| GREAT | 80 | ≤20° | ≤10° | ≤0.16 s | ≤30 cm | ≤0.25 s |
| GOOD | 50 | ≤30° | ≤15° | ≤0.24 s | ≤45 cm | ≤0.37 s |
| MISS | 0 | more | | | | |

- Position: distance on a floor map (cm → homography) to the nearest symmetric formation; spacing: neighbour gap vs centre gap; transition: departure/arrival time spread of movers.
- Occlusion, jitter, all-members-wrong-together and hair-flip moments are **manually excluded**. Member names assigned manually left→right on the first frame.

## Visual spec (9:16, 608×1080 @30fps)

- Header: channel badge, source line, member icons, episode badge, gradient title.
- HUD: left "live ranking" (rank · colour dot · name · bar · %), centre big "칼군무 일치율 94.6%" + grade word + N COMBO + streak pill + BPM/difficulty, right cross-song leaderboard with percentile.
- Video: 16:9 source cropped/panned (follow-cam).
- Skeleton: 12 body keypoints (no face/hands/feet), thick rounded glowing lines, **coloured by judgement** (mint green default, wrong limb red), no joint dots, no boxes. Member name + personal % above head, member-coloured floor glow ellipse under feet. Point moves: neon glow + wrist ring.
- Floor FX: dashed symmetry axis, yellow spacing bars between feet, dashed target circles during formation transitions, neon line linking feet on all-PERFECT.
- 4 cards: Formation (score, formation name tag, mini floor map), Arm angle / Leg angle (score, badge, "all members overlaid" limb thumbnail), Timing (early/late bar, ±0.08 s green band). Gradient progress bars.
- Timeline: half-beat segments coloured by grade, 8-count ticks, formation-transition brackets, best 8-count box ★, glowing playhead, running PERFECT/GREAT/GOOD/MISS counts, rotating one-line commentary.
- Likely stack (inferred, unverified): COCO-17 pose (RTMPose/ViTPose/YOLO-pose), ByteTrack/BoT-SORT + manual ID fix, fixed BPM grid, manual 4-point homography, code-driven motion graphics renderer.

## Where we must go beyond (cheerleading context)

1. Assumes everyone does the same move → wrong for **mirror / canon / wave / level** roles; they hand-exclude instead. We model roles.
2. No reference choreography comparison (only leave-one-out). We support both leave-one-out and reference (정모션 / leader / generated routine).
3. No corrective feedback. We produce per-member drill cards ("count 5: right arm 18° low; snap 0.12 s late").
4. Cheer specifics: snap onset vs hold angle, pompom tip height, wave lag decomposition, formation path vs arrival, 8-count teaching sheet.
