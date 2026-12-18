# Paper figures

Charts and diagrams only (no camera frames). Every number comes from [`../rebuild/LOG.md`](../rebuild/LOG.md); each one
is stored in [`data.json`](data.json) with the LOG entry heading and an exact quoted phrase. The script checks that every
quote appears word for word in LOG.md and stops if one does not.

```bash
# from the repo root
uv run --no-project --with matplotlib python docs/figures/make_figures.py                  # writes figN-*.svg / .png (300 dpi)
uv run --no-project --with matplotlib python docs/figures/make_figures.py --check-palette   # colour-blind simulation
```

Style: one font (DejaVu Sans, bundled with matplotlib, so SVGs look the same everywhere), white background, thin grey
axes, direct labels instead of legends. Colours keep the studio's meaning: green `#1f9d55` reference / after,
red `#d64545` member / error / before, slate `#7b8494` unsure. Colour-blind check (`--check-palette`, Machado 2009
simulation): under deuteranopia green and red have the same lightness (L* 55) and differ by only ΔE 13. So colour is
never the only cue: "before" is always a hollow circle and "after" a filled one, real squads are a diamond, and every
mark has a text label.

---

## Fig. 1 — System overview

![System overview](fig1-overview.svg)

**Caption.** Two pipelines. *Evaluate*: a monocular rehearsal video is turned into per-member 3D poses and tracks, then
into an 8-count sheet of arm and leg shapes, then into feedback photos that draw a teammate's reference arm only when
the system is confident. *Generate*: a song gives a beat grid, and a routine is put together from real 4-count phrases,
shown as a 3D preview with an 8-count sheet.

**쉽게 말하면.** 이 시스템은 두 갈래예요. 위쪽은 연습 영상을 넣으면 사람마다 자세를 읽어서 8카운트 표와 피드백 사진을
만들고, 아래쪽은 노래를 넣으면 박자를 찾아서 실제 응원단 동작 조각을 이어 붙여 새 안무를 만들어요. 이 그림은 구조를
보여 줄 뿐이고, 각 단계가 얼마나 정확한지는 다른 그림에서 다뤄요.

---

## Fig. 2 — Selective correction: the reference arm only when confident

![Selective correction](fig2-selective-correction.svg)

**Caption.** Feedback photos on clip-36 (29 photos). Before confidence gating, 18 photos showed a green reference arm;
after gating, 5 do. The others show only the member's own arm. Most of the drop comes from folded target shapes (hand at
the ear, on the hip, in front of the face) that one 2D photo cannot judge. *Grading is unchanged; this changes only
what is drawn. Not tested with users.*

**쉽게 말하면.** 피드백 사진에 "이렇게 해야 해요"라는 초록 팔을 그리던 것을, 확실할 때만 그리도록 바꿨어요. 그래서
29장 중 18장에서 5장으로 줄었어요. 틀린 초록 선이 잘못된 동작을 가르치는 것을 막으려는 것이고, 채점 자체는 그대로예요.
초록 선이 있을 때와 없을 때 중 어느 쪽이 후배들이 더 잘 배우는지는 아직 사람으로 시험하지 않았어요.

---

## Fig. 3 — 2D plausibility check of sheet labels

![Label check](fig3-label-check.svg)

**Caption.** Across 5 clips, 6.1 % (353 / 5,799) of straight-arm sheet labels contradict the 2D keypoints at the count
instant (shoulder→wrist angle off by more than 67.5°). Among the 73 `off` cells this check can judge, the member's own
label contradicted 2D in 4, so most contradictions lie elsewhere, including the reference side. *A 2D plausibility
check, not a validated label audit.*

**쉽게 말하면.** 표에 적힌 팔 동작 이름이 영상의 실제 팔 방향과 크게 어긋나는 경우가 얼마나 되는지 세어 봤어요. 곧은 팔
동작 이름 중 6.1 %가 어긋났어요. "틀렸다"고 표시된 칸에서 그 사람 자신의 이름표가 어긋난 경우는 73칸 중 4칸뿐이라,
오류는 오히려 비교 기준(참고하는 사람) 쪽에 더 있을 수 있어요. 이건 사진 한 장의 2D로 본 대략적인 점검이라 사람이 직접
정답을 매긴 검증은 아니에요.

---

## Fig. 4 — Generator realism against real squads

![Generator realism](fig4-generator-realism.svg)

**Caption.** Whole-body motion statistics for real squads (five standard windows, diamond), the old generator (hollow) and
the phrase-first generator (filled, seed 1; dotted ring = 20 seeds where LOG gives it). The phrase-first routines move the
torso and pelvis more, closer to the real squads, but still fall short on lean, twist and pelvis turn, and overshoot on
jumps and knee bend. *CPU measurements on one song section (clip-75 bars 3–10); 20 seeds test randomness, not other songs.
Two of the five real windows are also catalogue sources, so this is not a hold-out comparison. No human check.*

**쉽게 말하면.** 자동으로 만든 안무가 실제 응원단처럼 움직이는지, 몸통 기울기·비틀기·골반 회전·점프 수 등을 실제
영상과 비교했어요. 새 방식(초록)은 예전 방식(빨강)보다 실제(검정)에 가까워졌지만, 몸통과 골반은 아직 덜 움직이고 점프와
무릎 굽힘은 오히려 실제보다 많아요. 노래 한 구간에서만 잰 숫자라, 다른 노래에서도 같다는 뜻은 아니에요.

---

## Fig. 5 — Generator fixes, before → after

![Generator fixes](fig5-generator-fixes.svg)

**Caption.** Six problems in generated routines, measured before (hollow red) and after (filled green) each fix, on
clip-75 bars 3–10: non-contiguous lower-body joins (non-travel, seed 1), joins that move the support foot (of 229 joins;
without and with foot anchoring), support-side swaps, and frames where neighbours' arms clash (all frames and during
travel). *CPU keypoint proxies over 20 seeds unless marked; one song section. On the rendered mesh the joins are
smoother but not free of discontinuities, and the arm-clash change has not been re-rendered yet.*

**쉽게 말하면.** 만든 안무의 어색한 부분 여섯 가지를 고치기 전과 후로 세어 봤어요. 동작 조각이 뚝 끊기는 곳, 디딤발이
미끄러지는 이음새, 발이 바뀌는 곳, 옆 사람과 팔이 부딪히는 장면이 모두 줄었어요. 다만 계산용 간이 모델(CPU)로 잰
숫자이고, 실제로 렌더링한 3D 몸에서는 이음새가 "부드러워졌지만 완전히 매끄럽지는 않다"고 기록돼 있어요.

---

## Fig. 6 — Arm grading: from strict to lenient with "unsure"

![Arm grading](fig6-arm-grading.svg)

**Caption.** (a) Arm cells graded `off` on the five standard windows as grading changed: strict (2,408 of 13,848
judged), look-alike shapes graded as near (1,373), low-confidence decodings moved to *unsure* (903 off + 470 unsure), and
the unsure-rule fixes (799 + 522). (b) The same drop per clip (LOG gives per-clip counts only up to v2). (c) Agreement of
AI judges with the new grades on blind photo pairs: the 80-pair calibration set (Gemini) and a separate 60-pair hold-out
(Codex Astra 6.3), counting readable pairs only. *Fewer red cells means a more lenient grader, not a more accurate one.
All checks are AI judgement, not human-validated; in the hold-out, 6 real slips became unsure and 6 of the 14 readable cells still
marked off were judged the same shape or sloppy, i.e. likely decoding errors.*

**쉽게 말하면.** 팔 동작 채점을 세 번 손봤어요. 카메라 각도 때문에 비슷해 보이는 동작은 "거의 같음"으로, 프로그램이
스스로 자신 없는 칸은 빨강 대신 회색 "확인이 어려움"으로 바꿨더니 빨간 칸이 2,408개에서 799개로 줄었어요. AI에게 사진을
보여 줬을 때 이 판단에 대체로 동의했지만(예: 34개 중 28개), 사람이 직접 확인한 것은 아니고, 진짜 실수 일부가 회색으로
숨은 경우도 있었어요. 빨간 칸이 줄었다고 채점이 더 정확해졌다는 뜻은 아니에요.

---

## Fig. 7 — Pose models on the same hard frames

![Pose models](fig7-pose-models.svg)

**Caption.** Six pose models on the same detector boxes and tracks: 6 hard windows, 15 fps, 10,859 person-frames per
model. Filled: left/right swaps; hollow: front/back orientation blinks, both per 1,000 person-frames. SAM 3D Body flips
least and became the pose model. *Label-free stability metrics, not accuracy against ground truth; throughput was
measured with other jobs on the GPU. Rows after the offline stabiliser are left out because LOG calls them partly
circular.*

**쉽게 말하면.** 같은 어려운 장면(뒤돌기, 무대, 작은 사람 등)에서 자세 인식 모델 여섯 개가 왼팔·오른팔을 헷갈리거나
앞뒤를 순간적으로 뒤집는 횟수를 셌어요. SAM 3D Body가 가장 적게 헷갈려서 이 모델을 쓰기로 했어요. 다만 "흔들림이
적다"는 뜻이지, 정답과 비교해 "정확하다"고 잰 것은 아니에요.

---

## Fig. 8 — Formation verdicts, before → after

![Formation verdicts](fig8-formation-verdicts.svg)

**Caption.** Formation verdicts per 8-count bar on the five standard windows, before and after the formation fixes.
Bars with a hidden member, an unpaired visible member or a moving squad are now `unknown` instead of `symmetric`
(clip-75: 36 → 0 symmetric, 0 → 36 unknown). On kneel bars the floor point now comes from 2D knees and ankles; a few
false `broken` bars on clip-76, clip-37 and clip-36 become `symmetric`. All 164 standing (non-kneel) bars are
unchanged. *CPU re-export; no human check. On clip-75, 36 of 42 formation bars are now not judged at all; judging only
the fully visible pairs is not done yet.*

- **무엇을 보여 주나요:** 대형(줄 맞춤)을 "대칭 / 깨짐 / 일부러 비대칭 / 판단 안 함" 중 무엇으로 봤는지, 고치기 전과 후를 영상별로 비교했어요.
- **왜 중요한가요:** 사람이 가려졌거나 이동 중일 때 "대칭이에요(잘했어요)"라고 잘못 말하던 것을 멈췄어요. 대신 clip-75는 대부분 "판단 안 함"이 됐어요.

---

## Fig. 9 — Generated arm clashes during travel, before → after

![Travel arm clashes](fig9-travel-arm-clash.svg)

**Caption.** Share of frames where neighbours' arms interpenetrate in generated 8-member routines (phrase-first,
`arm_clear` on), before and after the travel fix, with tip-bounded and full arm capsules. During travel the clashes almost
vanish (clip-75, 20 seeds: 8.93 % → 0.10 % tip-bounded, 18.58 % → 0.16 % full); in place they stay about the same
(2.81 % → 2.78 %). *CPU capsule proxy before rendering (the plotted values are not rendered or human-judged); clip-80
and clip-100 use only 2 seeds; the fix swaps all clashing travel arms for narrow legal shapes (a trade-off). Later, 5
GPU renders + 2 re-renders were checked on the final mesh and by AI (Gemini) still-frame review, with no human or squad
review of any rendered video yet (LOG 2026-12-18/19). Note: Fig. 5's post-fix baseline (3.56 % overall / 8.8 % travel)
and Fig. 9's pre-fix baseline (3.60 % overall / 8.93 % travel) differ slightly because they were measured in different
runs (at different stages: `gen-armclash` vs `gen-formation`).*

- **무엇을 보여 주나요:** 자동으로 만든 안무에서 자리를 옮길 때 옆 사람과 팔이 겹치는 장면의 비율이에요. 고친 뒤에 거의 0이 됐지만, **이동 구간의 팔 동작을 모두 좁은 모양으로 바꾼 맞바꿈(트레이드오프)** 결과예요.
- **왜 중요한가요:** 실제로는 부딪힐 동작을 만들지 않아야 따라 할 수 있는 안무가 돼요. 다만 그래프 숫자는 **렌더링 전 CPU 캡슐 근사**로 잰 값이에요(제자리 동작의 겹침 약 2.8 %는 그대로예요). 이후 GPU 렌더 5편 + 재렌더 2편을 최종 메시와 AI(Gemini) 정지 화면으로 점검했지만, **사람이나 응원단원이 렌더링된 영상을 검토한 적은 아직 없어요**(LOG 2026-12-18/19). *(참고: Fig. 5의 수정 후 기준값 3.56 %/8.8 %와 Fig. 9의 수정 전 기준값 3.60 %/8.93 %의 작은 차이는 서로 다른 실행에서 잰 값이기 때문이에요.)*

---

## Fig. 10 — Wave bars are no longer graded as unison

![Waves](fig10-waves.svg)

**Caption.** (a, b) Schematic, no data: in unison everyone makes the move on the same count; in a wave the same move
passes along the line one member after another. (c) Arm cells graded `off` in the detected wave bar, before and after wave
detection: clip-36 bar 19 11 → 0, clip-100 bar 32 21 → 0, clip-37 bar 15 (AI-checked wave candidate) 22 → 0. *The drop to
0 means the whole wave bar is no longer graded against unison (a v1 trade-off: both arms are neutral for the full bar),
not that every member was right. Non-wave windows are byte-identical. No human or club-member validation.*

- **무엇을 보여 주나요:** 파도타기(한 사람씩 차례로 같은 동작을 하는 것)를 찾아내서, 그 마디를 "다 같이 동시에" 기준으로 채점하지 않게 했어요. 그래서 빨간 칸이 0이 됐어요(`clip-37` 15마디는 AI가 점검한 파도타기 후보예요).
- **왜 중요한가요:** 일부러 늦게 하는 파도타기를 "틀렸다"고 하면 후배에게 잘못된 지적이 돼요. 대신 그 마디는 아직 아무것도 채점하지 않아요(사람 검증 전).

---

## What the LOG does not support (left out on purpose)

- **Fig. 2 per-reason breakdown** (drawn / not-judgeable / timing / transfer-failed / no-ref): LOG lists the reason
  names but not the counts, so only 18 → 5 of 29 is plotted.
- **Fig. 6 per-clip values after the unsure fixes (v3)**: LOG gives only the pooled 903 → 799.
- **Fig. 9 longest clash runs, formation-type counts and per-seed values**: in LOG but left out to keep the figure
  simple (all in the same LOG entry).
- **Fig. 10 leg cells** (clip-36 0 → 0, clip-100 1 → 0, clip-37 1 → 0): kept in `data.json` notes, not plotted.
- **Human validation** of any number: none has been run yet (LOG, HANDOFF).
