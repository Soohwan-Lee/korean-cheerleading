# Handoff 2026-12-16: status, open questions, and the brief for an independent reviewer (agy / Gemini)

This file is the hand-over for the next stage, which another agent (Gemini through the `agy` CLI) works on before Claude reviews it. Source videos appear by alias only (`clip-NN`); the alias table stays in `KC-local/corpus/private/`.

## 1. Where things stand (repo head de284aa)

| Area | Implemented | Measured | Not verified |
|---|---|---|---|
| Pose | YOLOX + ByteTrack + stitching, SAM 3D Body (fast) + stabiliser, 15 fps | real-member meshes overlaid on video look close (`recon_check.py`) | joint error against any ground truth |
| Evaluation | group-relative grading of holds per body part, arm plane, wrong side, timing and motion-curve lag, relations (same / mirror / +k counts), arm circles, steps, plausibility gate | planted-error self-test on 3 clips ([EVAL-v2.md](EVAL-v2.md)) | agreement with experienced cheer members |
| Vocabulary | 18 arm positions, 6 path kinds, 10 step kinds, from 4 clips | counts in [LOG.md](LOG.md) | naming checked by people |
| Generation | `generate2.py`: real 4-count units chained by boundary pose, time-warped to beats, MHR mesh preview | one multimodal-model rating (v1 2/5 → v2 4/5) | people's judgement; rules were tuned on the same model's feedback |
| Review UI | proposal only (EVAL-v2.md) | – | – |

## 2. Checked in code: does grading account for body proportions?

| Measure | How it is normalised | Remaining risk |
|---|---|---|
| Hold pose (`pilot_eval.segment_dirs`) | unit segment directions in each person's own body frame: length-free | – |
| Arm plane | arcsin of the normalised arm direction's forward component: length-free | – |
| Bands | from this team's own spread | a uniformly wrong team looks fine (no absolute standard) |
| Plausibility (`pilot_eval.plausibility`) | bone length vs the person's own median | – |
| Arm-circle size (`technique.circle_events`) | wrist hull area / π·(person's 95th-percentile 2D shoulder–wrist distance)² | the reach is taken over the whole clip: a member who moves toward or away from the camera, or between rows, gets a biased size |
| Steps (`motion_units.foot_tracks`) | per-frame 2D shoulder–ankle height | this height shrinks when kneeling or squatting, which inflates lift |
| Timing | seconds: proportion-free | 15 fps = 67 ms per frame |

## 3. External review points (Codex), checked against the code

| Point | Status |
|---|---|
| `avatar.to_front` faces every frame front, resets hip x/z and puts the lowest vertex on the floor every frame; jump height is then added from 2D | confirmed (`avatar.py:77-88`, `generate2.py` `UnitMesh`): weight shift, travel, turns and contact are lost |
| other-side repeat (35%) records the join cost but never rejects a large one | confirmed (`plan_routine`, `other_side_p`) |
| the main-part filter lets units through when the evaluation has no verdict (`majority_side` → None) | confirmed |
| "off" needs a neighbouring hold, with no time limit between the two holds | confirmed (`status` inside `pilot_eval.evaluate`, `prv` / `nxt`) |
| a consistently wrong member can be absorbed as a habit | partly: habits are reported, but removed before per-count grading |
| self-test detection counts slight or off; it does not check that the right part and direction were named | confirmed |
| Gemini cross-checks are not independent (rules were changed after seeing its answers) | agreed: treat as exploratory |

## 4. Open design questions

1. **Correct answer vs team agreement.** Cheer moves have a standard form: a T is both arms straight, horizontal, in the body plane; an arm circle keeps the arm straight and sweeps the full circle in the body plane. A forearm swinging from a bent elbow like a wiper is wrong. Steps have an intended pattern. We cannot get labelled answers for every routine, but the standard form of the basic shapes can be written as rules. Clubs differ in style, so thresholds should be adjustable.
   - Proposal: two separate scores, "standard form" (absolute rules per named shape) and "team sync" (current group-relative grading). One should not hide the other.
   - Tutorial videos of the basic moves are listed in the private table (clip-01, clip-02, clip-03, clip-09; not downloaded yet). They could set the standard form.
2. **Silhouettes instead of joints?** A silhouette loses which limb is which and the arm's depth (in-plane vs forward), which are the things graded. Use it as a check on the 3D estimate instead: project the mesh and compare with a person mask; low overlap = do not grade.
3. **Timing vs pose double counting.** A late arm is also a wrong angle at the landing frame.
4. **Generation realism.** Where does awkwardness first appear: estimate → neutral body → per-frame front-facing → cut and re-join in order → tempo change → joining different units?

## 5. Brief for the reviewer (Korean, given verbatim to agy)

```text
너는 이 저장소(korean-cheerleading)의 독립 검토자이자 다음 단계 구현자다. 결과는 나중에 다른 AI(Claude)가 다시 검토한다.
목표: 한국 대학 응원단(정면 고정 카메라, 액션곡, 소수 인원) 영상의 (A) 평가, (B) 안무 생성을 실제 쓸 만한 수준으로 만드는 것.
기존 구현을 옳다고 전제하지 말고, 반례를 찾고 더 나은 대안이 있으면 근거와 함께 제시해라.

먼저 읽을 것
- AGENTS.md (규칙), docs/rebuild/HANDOFF-agy.md (현황·확인된 문제·열린 질문), docs/rebuild/EVAL-v2.md, docs/rebuild/LOG.md 첫 항목
- 코드: services/posebench/ 의 pilot_eval.py, technique.py, motion_units.py, eval_selftest.py, moves.py, generate2.py, generate.py, avatar.py, recon_check.py
- 외부 검토 의견: %USERPROFILE%\Downloads\KC-review-handoff-de284aa.md (참고용. 이것도 틀릴 수 있음)

데이터와 실행 (모두 로컬, 비공개)
- 영상: %USERPROFILE%\Desktop\github\KC-local\corpus\<video_id>.mp4, 별칭 표: KC-local\corpus\private\aliases.tsv
- 분석 결과: KC-local\posebench\<window id>\ (pose_*.npz, eval_sam3d-body-fast+stab.json), 비트: KC-local\posebench\audio\<video_id>.json
- 이미 처리된 클립: clip-36(4명), clip-37(5명), clip-100(7명), clip-101(10명)
- 실행: services/posebench 에서 $env:KC_MEDIA_ROOT="$env:USERPROFILE\Desktop\github\KC-local"; uv run python pilot_eval.py <window id> sam3d-body-fast+stab <audio json> [members]
  메시 렌더링/생성은 $env:PYTHONPATH="$env:KC_MEDIA_ROOT\third_party\sam-3d-body"; uv run --group sam3d python ...
- GPU(A6000)는 다른 작업과 공유한다. 네가 시작하지 않은 프로세스는 건드리지 마라.

반드시 지킬 것
- 응원단·학교·곡·영상 ID·채널 이름을 저장소의 어떤 파일, 커밋, 문서에도 쓰지 마라. 별칭(clip-NN)만 쓴다. 영상, 음원, 모델, 개인 데이터는 커밋하지 않는다. 산출 영상·이미지는 KC-local\posebench\agy\ 에 둔다.
- 새 브랜치 agy/review-2026-12-16 에서만 작업하고, 단계마다 파일을 명시해 따로 커밋한다. main 에 커밋하거나 push 하지 마라. force 금지.
- 구현된 사실 / 직접 측정한 결과 / 추정 / 제안을 항상 구분해 써라. 돌려보지 않은 수치를 쓰지 마라.
- 각 실험은 돌리기 전에 성공·실패 기준을 먼저 적어라.

작업 (순서대로. 한 단계가 끝나면 커밋하고 보고서에 기록한 뒤 다음으로)

1. 검토 (코드 변경 없음)
   - EVAL-v2.md, LOG.md 의 주장과 수치가 코드·저장된 결과와 맞는지 확인하고, 틀린 것은 file:line 과 함께 적어라.
   - HANDOFF-agy.md 3절의 확인된 문제 외에 놓친 버그나 위험이 있는지 찾아라.

2. 정답(정석) 평가 층 설계와 구현
   - 응원 동작에는 정석이 있다: T·V·대각선 등은 팔을 곧게 펴고(팔꿈치 거의 180°) 몸 평면 안에서 정해진 높이로 든다. 팔 돌리기는 팔을 곧게 편 채 몸 평면에서 크게 돌아야 하고, 팔꿈치를 굽혀 아래팔만 와이퍼처럼 흔드는 것은 틀린 것이다. 스텝도 의도된 정답이 있다. 응원단마다 스타일 차이는 있다.
   - 현재 평가는 팀 기준 상대 평가뿐이다. 팀 일치 점수와 별개로, 이름 붙은 자세·팔 돌리기·스텝마다 정석 규칙 점수를 내는 층을 설계하고 구현해라. 기준값은 조정 가능하게 하고, 기본값의 근거를 적어라.
   - 사람마다 팔 길이·키·카메라 거리가 다르다. 모든 측정이 이 차이에 영향을 받지 않는지 확인하는 테스트를 만들어라(예: 한 멤버의 팔·다리 길이를 ±15% 바꿔도 판정이 같아야 함). HANDOFF-agy.md 2절의 남은 위험(팔 돌리기 reach, 무릎 꿇을 때 스텝 정규화)을 고쳐라.
   - 검증: (a) 정석 규칙에 맞게/틀리게 만든 합성 동작(심은 오류), (b) 네가 직접 영상을 보고 매긴 판정. (b)는 아래 3단계 방식으로 하되, 규칙 출력을 보기 전에 먼저 판정을 기록해라.

3. 영상 기반 블라인드 판정 (네 멀티모달 능력 활용)
   - 이전에 규칙 조정에 쓰인 구간(clip-36 20–30 s)은 쓰지 마라. clip-37, clip-100, clip-101 에서 홀드 자세, 팔 돌리기, 스텝이 들어간 짧은 구간 6–10개를 고르고, 시간 표시를 넣은 클립을 만들어 직접 봐라.
   - 멤버·카운트·부위마다 정석 여부(맞음 / 틀림 + 어디가 어떻게 / 판단 불가)를 JSON 으로 남긴 뒤, 그다음에 규칙 출력과 비교해라. 불일치 사례는 프레임을 보고 누가 맞는지 판단 근거와 함께 분류해라(규칙 오류 / 3D 추정 오류 / 내 판정 오류 / 모호함).
   - 네 판정도 정답이 아니다. 그 한계를 보고서에 명시해라.

4. 생성: 어색함의 원인 분리, 그다음 첫 번째로 깨지는 단계 수정
   - 한 멤버의 실제 8카운트(스텝, 팔 스냅, 가능하면 점프 포함)로 단계별 영상을 나란히 만들어라: 원본 → 3D 추정 재투영 → 표준 체형 메시 → 매 프레임 정면화·골반 초기화(to_front) → 원래 순서로 자르고 다시 잇기 → 다른 BPM → 서로 다른 단위 잇기.
   - 직접 보고 어색함이 처음 나타나는 단계를 찾아 고쳐라(예상 후보: 골반 이동·몸 방향 소실, 발 접지, 점프 준비·착지). 연결 비용이 큰 반전 반복 거절, 판정 없는 단위 통과 문제도 고쳐라.
   - 고친 뒤 같은 seed 로 이전/이후 영상을 만들고, 정해진 항목(접지 중 발 미끄러짐, 착지 전후 골반 높이, 연결부 속도 불연속, 뼈 길이 편차, 정지 동작 유지)을 수치로 비교해라.

5. 다음 단계 제안 (구현하지 말 것)
   - 영상 업로드 후 검토 화면(무엇을 어떤 순서로 보여줄지), 정석 vs 팀 일치를 함께 보여주는 방법, 생성 방식(현재 단위 연결 / 모션 그래프 / 기존 안무 부분 변형 / 상하체 조합 / 연결부만 학습 모델)의 비교. 각 제안에 가장 싸게 기각할 수 있는 실험을 붙여라.

산출물
- docs/rebuild/REVIEW-agy.md: 단계별로 무엇을 했는지, 측정 결과(명령어와 함께, 재현 가능하게), 판정 불일치 분석, 남은 문제, 제안. 별칭만 사용.
- 브랜치의 단계별 커밋. 비교 영상·이미지 경로 목록(KC-local 쪽).
- 마지막에 커밋 목록과 바뀐 파일, 실행한 테스트 결과를 요약해라.
```

Suggested command (run from the repo root):

```
agy -p (Get-Content docs\rebuild\HANDOFF-agy.md -Raw) --model gemini-4-neon-high --add-dir $env:USERPROFILE\Desktop\github\KC-local --dangerously-skip-permissions
```

A long multi-stage task may go better in an interactive `agy` session: paste the brief there and let it work stage by stage.
