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

## Full-length 16:9 version (`Ow0nmT7SEHE`, 1920×1080, 24 fps, 2:58, 8 members)

Same engine, desktop dashboard layout — **this is the closest template for our desktop analysis player**:

- Centre: fixed (not follow-cam) video with the same skeleton; top-centre card = sync %, grade word / status ("동선 판정", "판정 제외"), COMBO.
- Left column: member ranking; arm / leg / timing cards with semicircle gauge, "평균 6.7° 차이", "PERFECT 76% · MISS 1%", live status badge; formation card with position / spacing / transition sub-scores and "동선 전환 6/31번 판정" dot row.
- Right column: "지금 안무" section name + progress; **comparison-mode pill** ("같은 동작 · 7명 비교 중", "4명 좌우 반대 · 거울 비교", "대형 전환 · 걷는 동안은 동선만 판정", "바닥 안무 · 판정 제외"); "다음 ▶ 뭉친 대형 4초 후" preview; top-view minimap with names, centre axis, camera direction, formation name, depart/arrive error; always-visible threshold table.
- Bottom full-width timeline: section band + section averages; **one bar per half-beat, height = score, colour = grade**, 90/75 guide lines; combo markers; hatched excluded / route-only spans; **special-move lane** (different move / mirror / parts / group pose / floor / ending); whole-song progress.
- Ending: result card (big %, 4 sub-scores, best/worst member tags, one-line verdict, confetti).
- Description rules: compare only members **doing the same move**; mirror pairs/symmetric formations flipped before comparison; canon ("바깥 짝부터 차례로") → subtract the stagger then judge timing; subgroups compared within group; mixed sitting/standing rows → legs excluded; floor choreography excluded and skeleton hidden; when most members are wrong together the member mean is the reference. Tracking: "멤버마다 확대·좌우 반전해 다시 찾아 합침" (TTA re-detection), identity by practice clothes + hair colour. Section / special-move spans are **hand-annotated**.

### Weak for 응원단 (our opportunities)
- No prescriptive feedback; member ranking can discourage freshmen → we lead with drill cards, ranking optional.
- Hand-annotated exclusions/modes do not scale to weekly 3–4 min rehearsal videos → **auto pattern segmentation** (unison / mirror / canon-wave / subgroup / transition / floor) with user correction.
- Reference = mean of others (shared mistakes pass) → support canonical-pose and reference-video comparison.
- 12 keypoints, bright practice room, clothes/hair identity → 응원단 has identical uniforms, stage lighting, pompoms: need pose+position based ID and whole-body option (RTMW) for wrists/pompoms.
- Single judgement colour for 10–20 members gets unreadable → toggle member-colour skeleton; focus mode on one member.
- Panel overload for shared practice-room screens → "coach mode" (few big panels) vs "detail mode".
