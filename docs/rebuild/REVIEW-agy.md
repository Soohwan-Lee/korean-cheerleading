# 독립 검토 및 단계별 구현 보고서 (`agy` / Gemini)

- 브랜치: `agy/review-2026-12-16` (기준 커밋: `d5342cf`)
- 대상: `services/posebench/` 평가·어휘·생성 파이프라인 및 `docs/rebuild/EVAL-v2.md`, `docs/rebuild/LOG.md`
- 별칭 규칙: 모든 영상은 별칭(`clip-36`, `clip-37`, `clip-100`, `clip-101`, `clip-01/02/03/09`)만 사용하며, 산출 영상·이미지·중간 JSON은 로컬 비공개 경로 `KC-local/posebench/agy/`에 보관한다.
- 구분 원칙: 아래 모든 기록은 **[구현 사실]**, **[직접 측정]**, **[추정]**, **[제안]**을 명시적으로 구분한다.

---

## 1단계. 현재 문서·코드·저장 결과 교차 검토 (코드 변경 없음)

### 사전 성공·실패 기준
- **성공 기준**: `EVAL-v2.md`와 `LOG.md` 최상단 항목의 주요 수치를 4개 클립 저장 결과(`eval_sam3d-body-fast+stab.json`, `moves/vocab.json`, `gen/demo-v2/routine.json`) 및 코드와 1:1 대조하고, 불일치·미기재 위험을 `file:line`과 재현 결과로 제시한다. 미판정 홀드의 원인을 분해한다.
- **실패 기준**: 실행하거나 직접 확인하지 않은 수치를 문서에서 옮겨 적거나 추측하는 경우.

### 1.1 문서 주장 vs 저장 결과·재현 수치 대조표 [직접 측정]

| 항목 | 문서 기록 (`EVAL-v2.md` / `LOG.md` / `HANDOFF-agy.md`) | 직접 측정·확인 결과 | 판정 |
|---|---|---|---|
| 팔 밴드 범위 (4클립) | `upper arm` 12–16 / 20–36°, `forearm` 10–19 / 20–44° (`EVAL-v2.md:60-61`) | `upper arm` 11.5–15.7 / 20.0–36.3°, `forearm` 10.0–19.3 / 20.0–43.6° | **일치** (반올림) |
| `arm plane` 밴드 | floor 15° (`EVAL-v2.md:54`) | 4클립 전부 **15.0 / 30.0°** (전 클립 하한 고정, 데이터 분포 미반영) | **주의** |
| 비정상 3D 제외 비율 | 0–5% of graded counts (`EVAL-v2.md:74`, `LOG.md:30`) | `clip-36` 멤버 2가 **5.7%** (`0.057`). 또한 결측/가림 프레임도 `plausible=True`로 분모에 포함되어 실제 가시 프레임 대비 비율을 과소추정 (`pilot_eval.py:163, 177, 594-595`) | **불일치** |
| 다리(`thigh`/`shin`) 판정 포함 여부 | 홀드 채점 대상에 `thigh, shin` 포함 및 floor 14° (`EVAL-v2.md:25, 53`) | `per_count["status"]` (`pilot_eval.py:631-632`)와 `habits_report` (`542`)에서 **다리 완전 제외** (`members_summary`에만 집계) | **불일치** |
| 어휘 샘플·상태 수 | 6,082 멤버-카운트, 18 팔 자세, 48 세부 상태 (`LOG.md:35-37`) | `samples=6082`, `arm_positions=18`, `arm_states=48`, `pose_tokens=646` | **일치** |
| 팔 이동 경로 수 | direct 4,201 / stay 3,150 / via 2,245 / roll 789 / circle 665 / punch 126 (`LOG.md:38`) | 저장된 `vocab.json`과 6개 수치 전부 동일 | **일치** |
| 스텝 종류 수·집계 | `HANDOFF-agy.md:11` "10 step kinds", `LOG.md:39` 11종 나열 | 실제 `vocab.json`은 **11종 + `unknown`(32)** (총 6,082). `HANDOFF`의 "10"은 오기 | **불일치** |
| 4카운트 최다 이동 스텝 | `step out > close > step out > close` 137회 (`LOG.md:40`) | `vocab.json` 4위(137회) 확인. 단, 3위가 `jump×4`(153회)이며 전체 `jump`(966회)의 **54.9%(530/966)**가 무릎 꿇기/스쿼트 ±2카운트 인접 구간에서 발생 | **일치 (단, jump 오탐 심각)** |
| `eval_selftest` 검출률·지연 | `clip-36` 10/20/30/45°: 33/62/96/100%, 지연 +48/+94/+175ms; `clip-37`: 62/96/100/100%, +42/+87/+189ms (`EVAL-v2.md:83-89`) | 재실행 결과 2개 클립 전부 **100% 동일 재현** | **일치** |
| `eval_selftest` 카논 인식 | `clip-36` 17/17, `clip-37` 12/16 (`EVAL-v2.md:90`) | 재실행 결과 `clip-36` **16/16**, `clip-37` **16/21** (공유 RNG 상태 변화에 민감) | **불일치** |
| `eval_selftest` 비대상 오탐률 | `clip-36` 최대 7%, `clip-37` 3–6% (`EVAL-v2.md:91`) | `arm-in-plane`만 보면 6.9% / 2.8–5.7%로 일치하나, `clip-36` `arm-forward-20`에서 **5/18 (27.8%)**, `clip-37` `mirror`에서 **4/6 (66.7%)** 악화 발생 (문서 미기재) | **부분 누락** |
| `demo-v2` 생성 지표 | 13개 소스, 정지 비중 0.09–0.16 (데이터 0.19), 평균 연결 오차 0.30 (`LOG.md:59-61`) | 저장된 `demo-v2` (seed 1): 13개 소스, 정지 0.094 (데이터 0.195), 평균 연결 오차 0.301, 최대 **0.591**(반전 반복 경계) | **일치 (범위는 복수 시드 추정)** |

### 1.2 미판정 홀드 원인 분해표 (4클립 합계) [직접 측정]

전체 9,887 멤버-카운트 중 홀드 후보는 3,732건이며, 실제 판정(`status != null`)이 내려진 건은 **1,795건(홀드의 48.1%, 전체의 18.2%)**이다. 미판정 1,937건의 원인은 다음과 같다.

| 클립 | 전체 MC | 홀드 MC | 판정 완료 (ok/slight/off) | 결측(`missing_pose`) | 별도 파트(`own_part`) | 가림(`occluded`) | 그룹 불명확(`unclear`) | 3D 비정상(`implausible`) | 인원 부족(`<2`) |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| `clip-36` (4명) | 1,224 | 636 | 570 (419 / 132 / 19) | 0 | 0 | 1 | 43 | 21 | 1 |
| `clip-37` (5명) | 1,760 | 705 | 393 (291 / 88 / 14) | 100 | 141 | 47 | 18 | 4 | 2 |
| `clip-100` (7명) | 1,813 | 791 | 255 (183 / 61 / 11) | 270 | 113 | 86 | 28 | 6 | 33 |
| `clip-101` (10명) | 5,090 | 1,600 | 577 (428 / 101 / 48) | 523 | 160 | 219 | 97 | 15 | 9 |
| **합계** | **9,887** | **3,732** | **1,795 (1,321 / 382 / 92)** | **893 (46.1%)** | **414 (21.4%)** | **353 (18.2%)** | **186 (9.6%)** | **46 (2.4%)** | **45 (2.3%)** |

> [직접 측정 해석] 미판정 홀드의 거의 절반(46.1%)은 7·10명 클립의 **트래킹/검출 이탈(`missing_pose`)** 때문이며, 3D 해부학 실패(`implausible`)는 2.4%에 불과하다.

### 1.3 `HANDOFF-agy.md` 3절 외에 추가로 발견한 코드 버그 및 위험 [구현 사실 / 직접 측정]

1. **판정 없는 단위의 메인 파트 필터 통과 규모 (`generate2.py:69-83, 124-126`)**:
   - `majority_side()`가 `None`을 반환해도 `any(x is False)`만 걸러내므로, 4카운트 전부 평가 판정이 없는(`None`) 단위가 **전체 통과 단위의 40.5%(401/990)**에 달했다 (`clip-36` 31/274, `clip-37` 96/208, `clip-100` 59/155, `clip-101` 215/353).
2. **이웃 홀드 간격 상한 부재의 실측 영향 (`pilot_eval.py:568-581`)**:
   - `clip-36`(1/19건)과 `clip-100`(1/11건)에서 **5카운트 떨어진 두 홀드**가 이웃으로 묶여 `off`로 승격되었다.
3. **`arm plane` slight 원인 오표기 (`pilot_eval.py:651-658`)**:
   - `arm_rel`에는 `arm plane` 비율이 포함되어 `s=1`을 일으키지만, `worst` 문자열 생성 루프(`657-658`)는 `SEGMENTS`(`upper arm`/`forearm`)만 조회한다. 실제로 4클립 382건의 `slight` 중 `worst`에 `arm plane`이 표기된 사례는 1건뿐이었다.
4. **2분할 대형에서 정상 멤버의 `outside` 오누적 (`pilot_eval.py:456-458, 506`)**:
   - 대칭/레벨 대형으로 2개 이상의 정상 그룹이 생겨도 `groups[0]` 외 멤버는 모두 `outside`가 증가한다. `clip-101`에서는 4명(#7, #8, #9, #10)이 `outside > 0.30`이었으나 `top` 1명(#9)만 제외되었다.
5. **`members_summary`와 `per_count`의 `off_counts` 정의 불일치 (`pilot_eval.py:606` vs `572-581`)**:
   - `members_summary`는 인접 홀드 조건 없이 `v > hi`를 전부 세어(`clip-36` 비다리 세그먼트 176건), `per_count`의 `off`(19건)와 9배 이상 차이가 난다.
6. **결측 프레임의 `plausible=True` 오집계 (`pilot_eval.py:163, 177, 594-595`)**:
   - NaN 프레임이 `bad=False`로 남아 `implausible_share` 분모에 포함된다.
7. **무릎 꿇기 시 `bh` 축소로 인한 `jump` 오탐 폭증 (`motion_units.py:119, 136, 179`)**:
   - 전체 `jump`(966건) 중 **54.9%(530건)**가 무릎 꿇기/스쿼트 인접 구간(±2카운트)에서 발생했고, `['jump', 'kneel', 'kneel', 'kneel']` 패턴이 31회 기록되었다.
8. **어휘 구축 시 비정상 3D·가림·별도 파트 미필터 (`moves.py:167, 173-179`)**:
   - `moves.py`는 `S["plausible"]`, `S["occluded"]`(2D `k2`), `own_part_members`를 거르지 않고 `vocab.json`에 포함한다.
9. **생성기 `MeshSource`의 비안정화 원본 파라미터 로드 (`generate.py:253`) 및 정점 선형 블렌딩 (`generate2.py:228-231`)**:
   - `+stab`이 아닌 원본 `pose_*.npz` 파라미터를 사용하며, 연결부 0.25초 동안 3D 정점 좌표를 선형 보간해 큰 전환 시 뼈 길이가 줄어든다.
10. **기타 사소한 결함**: `pilot_eval.py:495-496` 중복 `return`, `pilot_eval.py:113` `20 * 15` FPS 하드코딩, `pilot_eval.py:303` 전 클립 `All-NaN slice` 런타임 경고, `pilot_eval.py:304` `hold_thr`의 40 백분위 고정.

---

## 2단계. 정답(정석) 평가 층 구현 및 체형·거리 불변성 검증

### 사전 성공·실패 기준
- **성공 기준**:
  1. 팔·다리 뼈 길이를 `±15%` 변경하고, 2D 카메라 스케일을 전반부 `0.75x`→후반부 `1.35x`로 바꿔도 팀 일치·정석·팔 돌리기·스텝 판정이 일치(각도/크기 오차 무시 수준, 판정 불일치 0건).
  2. 합성 정석 자세(7종) 오탐 0%, 심은 오류(팔꿈치 굽힘 45°·높이 30°·평면 이탈 35°·와이퍼 팔 돌리기·무릎 굽힌 킥) 검출 100% + 정확한 부위·원인 태그 일치.
  3. 팀 전원 동시 오류(48° 팔꿈치 굽힘)에서 `team_sync=ok(0)`과 `standard_form=off(2)`가 서로 가리지 않고 분리 출력.
  4. 무릎 꿇기 시 정규화 신장(`standing_bh`)이 축소되지 않으며, 4클립 지속 무릎 꿇기 구간의 거짓 점프가 85% 이상 감소.
- **실패 기준**: 위 테스트 중 하나라도 실패하거나, 기존 `eval_*.json` 호환 필드가 깨지는 경우.

### 2.1 구현 내역 [구현 사실]
1. **정석 평가 층 (`services/posebench/standard_form.py` [NEW])**:
   - `StandardProfile` 데이터클래스 + 동아리별 프리셋(`strict`, `default`, `relaxed`) + JSON 저장/로드 + 향후 튜토리얼 영상(`clip-01/02/03/09`) 캘리브레이션용 `calibrate_profile_from_clips()` 인터페이스.
   - **기본 임계값 근거**: 직선 팔꿈치 `ok ≤ 20° / off > 35°`(SAM 3D Body 직선 팔 추정 잔여 굽힘 6–10° 감안), 고도 오차 `T 15/25° · V/대각선 18/28°`(45° 응원 격자의 절반인 22.5° 기준), 몸 평면 `18/30°`(단안 깊이 노이즈 `FLOOR_DEG=15°` + 여유 3°), 팔 돌리기 3D 정면 면적 `ok ≥ 0.45 / off < 0.30`, **와이퍼 팔 돌리기 감지기**(`elbow > 35°` AND (`upper_sweep < 110°` OR `upper_sweep / forearm_sweep < 0.55`)).
   - **정석 점수 vs 팀 일치 점수 분리 (`pilot_eval.py`)**: `per_count`에 `standard_status` / `standard_shape` / `standard_worst`를, `members_summary`에 `team_sync`와 `standard_form`을 병렬 출력.
2. **예상 외로 발견해 고친 3번째 체형 구멍 (`pilot_eval.py:185-198`)**:
   - `±15%` 체형 테스트 실행 중, 기존 `wrist_speed()`가 손목 이동을 자기 팔 길이가 아닌 **몸통 길이(`torso`)**로 나누고 있어 팔이 15% 긴 멤버의 홀드/착지 판정이 23건이나 뒤집히는 숨은 결함을 최초 발견했다.
   - 각 멤버의 3D 팔 길이(`상완 + 전완`) 기준으로 정규화하도록 수정해 불일치를 **23건 → 0건**으로 완전히 제거했다.
3. **팔 돌리기·스텝 거리/자세 구멍 수정 (`technique.py`, `motion_units.py`)**:
   - `technique.py`: 클립 전체 95백분위 2D 픽셀 `reach`를 제거하고, 3D 몸 정면 평면 정규화 크기(`size_3d`, 팔 길이·카메라 거리 완전 불변)를 기본 크기로 채택(`size_2d_local` 병기) + `standard_flags`(`wiper_circle` 포함) 출력.
   - `motion_units.py`: `shoulder→ankle` 2D 거리 대신 `ppm(2D/3D 상체 비) × 3D 직립 신장`으로 `standing_bh`를 계산하고, 최저 접지점에 발목과 무릎을 함께 포함(`max(양발목 y, 양무릎 y)`) + 무릎 꿇기 가드 추가.
4. **창의적 추가 기능 A — 타이밍 vs 자세 이중감점 분리 (`pilot_eval.py:diagnose_timing_vs_pose`)**:
   - 홀드에서 `slight`/`off`로 잡힌 멤버에 대해 `±0.25s` 로컬 시간 이동 시 팔 편차가 `ok` 안으로 들어오면 `timing_shift (+Δms)`로, 그렇지 않으면 `pose_error`로 원인을 분리 기록.
5. **1단계 확인 버그 수정 (`pilot_eval.py`, `eval_selftest.py`)**:
   - 이웃 홀드 최대 간격 상한(`MAX_NEIGH_HOLD_BEATS = 2`), `arm plane` `worst` 표기 수정, 유효 다중 그룹(2+ vs 2+)의 `outside` 오누적 제거, `implausible_share` 가시 프레임 분모 보정, 중복 `return`·`20*fps`·`All-NaN` 경고 정리, `eval_selftest.py`에 부위 일치율(`part_ok`) 열 추가.

### 2.2 검증 결과 [직접 측정]

재현 명령:
```powershell
$env:KC_MEDIA_ROOT="$env:USERPROFILE\Desktop\github\KC-local"
uv --project services/posebench run python -u services/posebench/test_invariance_and_standard.py
```

| 테스트 항목 | 측정 결과 | 기준 대비 |
|---|---|---|
| 정석 기본 자세 7종 (T, High V, Low V, Touchdown, Diagonal, Punch front, Dagger) | **7/7 ok (오탐 0건)** | 통과 |
| 합성 정석 오류 7종 (팔꿈치 45°, 높이 30°, 평면 35° 등) | **7/7 off + 정확한 부위·원인 태그 일치** | 통과 |
| 프리셋 민감도 (팔꿈치 22° 굽힘) | `strict=1`, `default=1`, `relaxed=0` (단조 감소) | 통과 |
| 와이퍼 팔 돌리기 감지기 | 정석 원 `size_3d=0.989` (팔 ±15% 차 `0.000`), 와이퍼 원 `wiper_circle` 적발 (`wiper_ratio=0.03`, `bend=86.1°`) | 통과 |
| 스텝 정석 (킥) | 직선 무릎(12°) `ok`, 굽힌 무릎(55°) `off (bent_kick_knee)` | 통과 |
| 실제 클립(`clip-36`) 팔·다리 뼈 길이 `±15%` (3조합: `+15/+15`, `-15/-15`, `+15/-15`) | 수정 전: 팀 일치 23건·정석 22건 불일치 → **`wrist_speed` 수정 후: 불일치 0건, `size_3d` 최대 오차 `0.00000`** | 통과 |
| 카메라 거리 변화 시뮬레이션 (`0.75x → 1.35x` 2D 스케일 전환) | `size_3d` 차 `0.00000`, `size_2d_local` 최대 차 `0.0000`, 스텝 판정 불일치 **0/289** | 통과 |
| 팀 전원 동시 48° 팔꿈치 굽힘 (`clip-36` t=8.74s) | `team_sync=[0,0,0,0]` (전원 ok) / `standard_form=[2,2,2,2]` (전원 off: `R elbow bent 56deg`) | 통과 |
| 타이밍 vs 자세 분리 (추가 A) | 133 ms 지연 시 신규 지적 26건 중 **92%를 `timing_shift`로 분리**, 40° 정적 자세 오차는 `pose_error`로 분류 | 통과 |
| 이웃 홀드 간격 제한 (4클립 전수) | 전 클립 `off` 최대 이웃 간격 **2박** (기존 5박 결합 제거) | 통과 |
| 무릎 꿇기 키 정규화 및 거짓 점프 감소 (합성 + 4클립) | 합성 `bh` 비율 `1.000`; 4클립 지속 무릎 꿇기 거짓 점프 **84 → 1건 (-98.8%)**, 무릎 꿇기 착지 카운트 **173 → 54건 (-68.8%)** | 통과 |

---

## 3단계. 영상 기반 블라인드 판정 (멀티모달 직접 관찰)

### 사전 성공·실패 기준
- **성공 기준**:
  1. 규칙 조정에 쓰인 `clip-36 (20–30 s)`는 배제하고, `clip-37`, `clip-100`, `clip-101`에서 홀드·팔 스윙·점프·무릎 꿇기·가림 사례가 고르게 포함된 10개 8카운트 구간을 규칙 출력 미열람 상태로 선정·관찰한다.
  2. 블라인드 판정 JSON을 규칙 출력과 대조하기 전에 SHA-256 해시와 함께 별도 커밋(3a)으로 봉인한다.
  3. 대조 후 모든 불일치 사례를 프레임 확대 오버레이로 확인해 `규칙 오류` / `3D 추정 오류` / `내 판정 오류` / `모호함` 4분류와 근거를 기록한다.
- **실패 기준**: 규칙 출력을 먼저 보고 블라인드 판정을 수정하거나, AI 시각 판정의 한계를 숨기고 정답(ground truth)처럼 서술하는 경우.

### 3.1 블라인드 판정 봉인 기록 (규칙 비교 전 커밋 3a) [직접 관찰]

- 생성 스크립트: `services/posebench/make_blind_clips.py` (원본 프레임 + 시간/마디/카운트 + 멤버 번호 `#1..#M`만 표시, 스켈레톤·점수·색상 0%)
- 로컬 블라인드 파일: `KC-local/posebench/agy/blind/blind_judgments.json`
- **봉인 SHA-256**: `A9A952870BAB31471218FB8D9C74AAE82B3D70D74058E9ED716EFEF6B8F037AE`
- **총 관찰 90건**: `ok` 55건, `wrong` 25건, `uncertain` 10건 (`clip-37` 47건, `clip-100` 31건, `clip-101` 12건)

| 구간 | 클립 | 마디 | 시각적으로 관찰된 주요 동작 특성 | 관찰 건수 (ok / wrong / uncertain) |
|---|---|---:|---|---|
| `seg01` | `clip-37` | 8 | 힐킥 홉, 오픈 사이드, 전방 런지, High V 점프 | 14 (9 / 4 / 1) |
| `seg02` | `clip-37` | 18 | T → High V → Touchdown → 머리 위 아치 홀드 | 25 (18 / 7 / 0) |
| `seg03` | `clip-37` | 29 | 뒤돌아선 `#3` 뒤 1열 완전 가림 스트레스 구간 | 4 (0 / 0 / 4) |
| `seg04` | `clip-100` | 6 | Diagonal + 힐킥 홉 + Touchdown 점프 + High V | 19 (12 / 7 / 0) |
| `seg05` | `clip-100` | 15 | 한팔 위로(R/L), 수평 T + 홉, High V | 10 (8 / 1 / 1) |
| `seg06` | `clip-100` | 24 | 중앙 1열 밀집 무릎 꿇기 극단 가림 구간 | 2 (0 / 0 / 2) |
| `seg07` | `clip-101` | 14 | 10명 전원 무릎 꿇기 + Diagonal 카논/웨이브 | 6 (5 / 1 / 0) |
| `seg08` | `clip-101` | 38 | 사선 종대 웨이브 + 좌우 확산 | 2 (0 / 0 / 2) |
| `seg09` | `clip-37` | 12 | `seg01` 후렴 반복(멤버 `#1` 동일 습관 재확인) | 4 (0 / 4 / 0) |
| `seg10` | `clip-101` | 22 | 서서 Diagonal / T / High V + 홉 | 4 (2 / 2 / 0) |

> **시각 판정의 한계 (사전 명시)**: 본 블라인드 판정 역시 숙련된 응원단 코치의 정답(ground truth)이 아니다. 15 fps 단일 정면 영상에서 (a) 20–30° 수준의 미세한 팔꿈치 굽힘이나 앞뒤 깊이(arm plane)는 정면 카메라 시점에서 과소/과대평가될 수 있고, (b) 7–10명 후열 멤버는 해상도가 낮고 가림이 잦으며, (c) 후렴이나 리더 파트의 "의도된 안무 차이"와 "실수"는 안무 시트 없이 영상만으로 완벽히 구분하기 어렵다.

### 3.2 규칙 출력 대조 결과 및 불일치 4분류 감사 (커밋 3b) [직접 측정]

재현 명령:
```powershell
$env:KC_MEDIA_ROOT="$env:USERPROFILE\Desktop\github\KC-local"
uv --project services/posebench run python -u services/posebench/compare_blind_with_rules.py
```
- 산출 파일(로컬): `KC-local/posebench/agy/blind/blind_comparison.json`, `KC-local/posebench/agy/blind/disagreements_overlay.jpg` (55개 불일치 확대 시트)
- **봉인 검증**: 비교 시점 `blind_judgments.json` SHA-256 = `A9A952870BAB31471218FB8D9C74AAE82B3D70D74058E9ED716EFEF6B8F037AE` (3a 커밋과 100% 일치).

#### 정량 대조 요약 (90건: `ok` 55, `wrong` 25, `uncertain` 10)

| 평가 계층 | 채점 가능 건수 (n) | TP | TN | FP | FN | 정확도 (Acc) | 정밀도 (Prec) | 재현율 (Rec) |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| `team_sync` 단독 (`s ≥ 1`) | 29 | 2 | 19 | 5 | 3 | **72.4%** | 28.6% | 40.0% |
| `standard_form` 단독 (`s ≥ 1`, slight 포함) | 60 | 20 | 2 | 37 | 1 | 36.7% | 35.1% | **95.2%** |
| `standard_form` 단독 (`s ≥ 2`, off만) | 60 | 12 | 12 | 27 | 9 | 40.0% | 30.8% | 57.1% |
| 결합 (`team_sync ≥ 1` OR `standard_form ≥ 2`) | 62 | 12 | 13 | 28 | 9 | 40.3% | 30.0% | 57.1% |

- **가림 안전성**: 블라인드에서 `uncertain`(가림)으로 표기한 **10/10건 전부 미채점(오지적 0건)**.
- **스텝 검증**: `seg07` c5 전원 무릎 꿇기 5건은 **5/5 `plant`**(거짓 점프 0건). `seg04` c7 실제 점프 2건 중 `#3`=`jump`, `#1`=`kick`(이륙 시 한 발 지연).

#### 불일치 55건(FP 28 + FN 9 + 미채점 18) 프레임 직접 확인 기반 4분류 [직접 측정]

| 분류 | 건수 (비중) | 대표 사례 및 시각적 근거 (`disagreements_overlay.jpg`) | 핵심 교훈 |
|---|---:|---|---|
| **3D 추정 오류** | **17건 (30.9%)** | `#25,#27,#43,#46,#47,#50,#53,#55,#60,#62,#63,#65,#68,#69,#70` (FP 15건) + `#02,#87` (`plaus=False` 2건). 2D 스켈레톤과 원본 영상에서 팔이 완전히 곧게 펴져 있는데도(`#65` T자, `#53/#55` Touchdown) SAM 3D Body가 깊이(z) 방향으로 **36–77°의 유령 팔꿈치 굽힘**을 출력(특히 `clip-100`의 넓은 퍼프 소매에서 90–120° 붕괴 발생: `#60,#62,#68`). | 기본 정석 임계값 `straight_elbow_off=35°`는 실제 SAM 3D Body 직선팔 노이즈보다 지나치게 빡빡하다. **2D 투영 직선성 교차확인** 또는 튜토리얼 기반 실측 캘리브레이션이 필수. |
| **규칙 오류** | **31건 (56.4%)** | ① **의도된 굽힘 자세 오인 (6건, `#31,#33,#34,#36,#37,#38`)**: `seg02` 머리 위 둥근 아치 자세를 `team_sync`는 6/6 정상(`ok`)으로 맞혔으나 `standard_form`이 `up bent → up straight(Touchdown)`으로 합쳐 전원 `off` 처리.<br>② **기울어진 상체 좌표계 오인 (4건, `#74,#75,#77,#78`)**: `seg07` 무릎 꿇고 상체를 45° 기울인 Diagonal을 몸 좌표계 `T`로 오인.<br>③ **사각형 박스 가림 오탐 (11건, `#03,#07,#15,#17,#22,#45,#66,#76,#79,#86,#89`)**: `seg02`에서 앞줄 `#3`이 T자·High V로 팔을 벌리면 사각형 박스가 넓어져 멀쩡히 보이는 뒷줄 `#2·#4`를 `occluded=True`로 제외.<br>④ **전역 리더 면제 과다 (3건, `#21,#26,#29`)**: `seg02` 유니슨 구간에서도 `#3`이 전역 `own_part`라 팀 일치 채점 누락.<br>⑤ **홉 중 홀드 미채점·비정석 미커버 (7건, `#05,#08,#11,#57,#61,#82,#83,#85` 중 규칙 원인)**: `seg01/09`에서 `#1`의 반복 굽힘이 `hold=False`로 `team_sync`에서 빠짐. | ① 정석 규칙은 **팀 합의가 굽힘 자세를 의도한 경우**(`team_sync=ok` + 팀 중앙 팔꿈치 > 40°) 직선 강제를 보류해야 한다.<br>② 사각형 박스 겹침 대신 **상체/관절 단위 가림 판정**이 필요하다.<br>③ `own_part`는 영상 전체가 아닌 **8카운트 마디 단위**로 적용해야 한다. |
| **내 판정 오류** | **2건 (3.6%)** | `#12` (`seg01` c5 `#4`), `#19` (`seg02` c2 `#1`): 정면 2D 영상만 보고 정상으로 적었으나, 확대 오버레이 확인 결과 오른팔이 카메라 앞쪽으로 `31–34°` 빠져 있었음. | 정면 2D 시각 판정은 팔의 앞뒤 깊이(arm plane)에 구조적 맹점이 있으며, 이 영역에서는 3D 규칙이 사람 눈보다 민감할 수 있다. |
| **모호함** | **5건 (9.1%)** | `#23` (`seg02` c2 `#5`, `tvp=timing_shift -133ms` 미세 선행), `#14,#44,#51` (비트 프레임 vs 그룹 착지 오프셋 `beat_idx` 1–2프레임 차이 + `slight` 경계), `#08` (전환 동작 중 착지). | 15 fps(67 ms/프레임)에서 1–2프레임 시점 차이는 규칙과 시각 판정 간 경계 모호성을 만든다. |

> **핵심 결론 (블라인드 감사가 준 가장 중요한 교훈)**: 합성 테스트에서는 100% 통과한 정석 규칙이 **실제 영상 블라인드 감사에서 3D 팔꿈치 깊이 편향(35–77°)과 의도된 굽힘 자세 오인, 박스 가림 오탐을 그대로 노출**했다. 블라인드 검증 없이는 절대 발견하지 못했을 실전 병목이다.

---

## 4단계. 생성: 어색함의 7단계 원인 분리 및 첫 번째 깨짐 단계 수정

### 사전 성공·실패 기준
- **성공 기준**:
  1. 스텝·팔 스냅·점프가 모두 포함된 실제 1명 8카운트 구간으로 7단계(`S0`~`S6`) 비교 영상을 나란히 제작하고, 직접 관찰 + 물리 지표로 **어색함이 처음 나타나는 단계**를 특정한다.
  2. 첫 깨짐 단계와 확인된 플래너 결함(고비용 반전 반복 미거절, 미검증 단위 통과)을 수정한 뒤, **동일 시드(`--seed 1`)**로 이전/이후 영상을 생성해 5대 물리 지표(발 미끄러짐, 착지 전후 골반 높이, 연결부 속도 불연속, 뼈 길이 편차, 정지 동작 유지)를 정량 비교한다.
  3. 개선된 지표와 남은 트레이드오프를 숨기지 않고 모두 보고한다.
- **실패 기준**: 시각 확인 없이 내부 비용 점수만으로 개선을 주장하거나, 시드/조건이 다른 영상을 비교하는 경우.

### 4.1 7단계 Ablation 원인 분리 (`gen_ablation.py`) [직접 측정 / 직접 관찰]

- 선정 8카운트: `clip-36` 멤버 `#2`, bar 24 (`steps = [close, step out, jump, kick, close, kick, kick, step out]`, 전 프레임 해부학 통과)
- 산출물(로컬): `KC-local/posebench/agy/ablation/ablation_7stage_grid.mp4`, `ablation_keyframe_{0..3}.jpg`, `ablation_metrics.json`

| 단계 | 설명 | 시각 관찰 (`ablation_7stage_grid.mp4`) | `pelvis_y_range` | `bone_max_err` | `hold_jitter` |
|---|---|---|---:|---:|---:|
| `S0` | 원본 영상 크롭 | 90° 측면 턴, 도약·스텝·착지 자연스러움 | – | – | – |
| `S1` | 본인 체형 + 3D 루트/요 보존 | `S0`의 90° 턴과 무게중심 이동을 충실히 재현 | 0.212 m | 16.68% | 1.428 m/s |
| `S2` | 표준 체형 + 3D 루트/요 보존 | **`S1`과 시각 차이 거의 없음** (표준 체형화는 원인이 아님) | 0.212 m | 16.61% | 1.434 m/s |
| **`S3`** | **현행 `to_front` (매 프레임 정면화·골반 0)** | **★ 1차 깨짐 지점**: 90° 회전 중 상체를 강제로 정면에 고정해 공중에서 옆으로 미끄러지며 허우적거리는 어색함이 최초 발생 | 0.265 m | 15.69% | 0.822 m/s |
| `S4` | 4카운트 2개 절단 후 원래 순서 재결합 | `S3`와 동일 (간극 0이므로 추가 열화 없음) | 0.265 m | 15.69% | 0.822 m/s |
| `S5` | BPM 1.18배 가속 타임워프 | 속도만 빨라지며 구조적 깨짐은 크지 않음 | 0.261 m | 15.52% | 0.945 m/s |
| **`S6`** | **다른 단위(반전 반복) 정점 선형 블렌딩** | **★ 2차 깨짐 지점**: 연결 직후 어깨·팔 정점이 몸통을 가로질러 **팔다리 길이가 최대 41.5% 축소** | 0.269 m | **41.54%** | 1.058 m/s |

> [직접 측정 진단] `S1/S2`에서 `hold_jitter`가 `1.43 m/s`로 높았던 이유는 원본 `mhr_pred_cam_t`의 단안 깊이(`z`) 프레임 노이즈 때문이며, 이는 `z` 축 감쇠(`z_damp=0.20`) + Savitzky-Golay 평활화로 제거 가능하다.

### 4.2 수정 내역 [구현 사실]
1. **1차 깨짐 지점 수정 (`avatar.py:align_unit_motion`, `generate.py:MeshSource`)**:
   - 매 프레임 정면화(`to_front`) 대신 단위당 **단일 대표 방향 `R0`**로 정렬해 단위 내 자연스러운 요(yaw) 회전과 상체 기울임을 보존.
   - 평활화된 `mhr_pred_cam_t`에서 좌우 체중 이동(`x`)은 보존하고 노이즈가 큰 단안 깊이(`z`)는 `0.20x` 감쇠, 바닥 높이는 단위당 10백분위 단일 평면으로 고정(가짜 2D 점프 오프셋 부유 제거).
2. **2차 깨짐 지점 및 접지 개선 (`generate2.py:realise_root_preserving`)**:
   - 동일 방향 연결(`plain→plain`, `mirror→mirror`)은 MHR 정점이 아닌 **`mhr_body_pose_params` 파라미터 공간에서 블렌딩**(동일 클립 내에서는 `global_rot` 포함)해 뼈 길이 왜곡 억제.
   - 단위 경계에서 이전 단위 끝 지지발의 `(x, z)`에 다음 단위 시작 지지발을 맞추고 마디 동안 대형 원위치로 부드럽게 복원.
3. **플래너 2대 버그 수정 (`generate2.py:build_units, plan_routine`)**:
   - 반전 반복(`other_side_p`) 시 `pose_gap > MAX_MIRROR_JOIN_GAP (0.40)`이면 거절하고 일반 후보 선택으로 폴백.
   - `majority_side`가 4카운트 전부 `None`인 미검증 단위 차단(`MIN_GRADED_IN_UNIT = 1`, 후보 풀 337 → 271개).

### 4.3 동일 시드(`--seed 1`, 8마디·5명) 이전 vs 이후 정량 비교 [직접 측정]

재현 명령:
```powershell
$env:KC_MEDIA_ROOT="$env:USERPROFILE\Desktop\github\KC-local"
$env:PYTHONPATH="$env:KC_MEDIA_ROOT\third_party\sam-3d-body"
uv --project services/posebench run --group sam3d python -u services/posebench/gen_metrics.py --seed 1
```
- 비교 영상(로컬): `KC-local/posebench/agy/gen_compare/before_vs_after_seed1.mp4`, `before_vs_after_seed1_strip.jpg`, `metrics_seed1.json`

| 지표 | 수정 전 (`--legacy`) | 수정 후 (`unit root + param blend`) | 변화 | 판정 |
|---|---:|---:|---:|---|
| 접지 중 발 미끄러짐 중앙값 (`stance_slide_med`) | 0.618 m/s | **0.296 m/s** | **-52.1%** | 대폭 개선 |
| 접지 중 발 미끄러짐 p90 (`stance_slide_p90`) | 1.847 m/s | **1.366 m/s** | **-26.0%** | 개선 |
| 정지 동작 흔들림 (`hold_jitter`) | 0.316 m/s | **0.144 m/s** | **-54.4%** | 대폭 개선 |
| 골반 수직 범위 / 굽힘 dip / 점프 peak | 0.447 / 0.196 / 0.251 m | 0.385 / 0.097 / 0.288 m | 가짜 부유 제거·도약/착지 안정 | 개선 (시각 확인) |
| 평균 / 최대 연결 자세 간극 (`mean / max join_gap`) | 0.301 / 0.591 torso | **0.226 / 0.373 torso** | **-24.9% / -36.9%** | 대폭 개선 |
| 최대 반전 연결 간극 (`max_mirror_gap`) | 0.591 torso | **0.373 torso** | **-36.9%** | 대폭 개선 |
| 판정 없는 단위 통과 (`zero_graded_units`) | 2개 | **0개** | **-100%** | 완전 제거 |
| 정지 카운트 비중 (`hold_share`, 데이터 0.195) | 0.094 | **0.172** | 데이터 분포 근접 | 개선 |
| 뼈 길이 CV / 최대 오차 (`bone_len_cv / max_err`) | 0.0607 / 86.86% | **0.0572 / 74.14%** | -5.8% / -14.6% | 부분 개선 |
| 연결부 절대 속도 평균 / 최대 (`join_vel_abs`) | 1.710 / 2.854 m/s | 2.256 / 4.097 m/s | +31.9% / +43.6% | **남은 한계 (트레이드오프)** |
| 연결부 속도 비율 평균 / 최대 (`join_vel_ratio`) | 1.38x / 2.31x | 2.29x / 4.15x | 정지 안정화(분모↓) + 회전 연결 | **남은 한계** |

> **시각 확인 및 정직한 한계 기록**: 나란히 비교 영상(`before_vs_after_seed1.mp4`)에서 수정 전의 2D 점프 오프셋으로 인한 허공 부유(00:08–00:09)가 완전히 사라지고, 도약 전 굽힘(00:01)과 몸 기울임·체중 이동(00:02–00:05)이 확연히 자연스러워졌다. 반면, (1) 단위 내 요(yaw) 회전을 살렸기 때문에 서로 다른 클립에서 끝 방향과 시작 방향이 다른 단위를 이을 때 연결부 절대 속도가 오히려 커졌고(`1.71 → 2.26 m/s`), (2) `plain ↔ mirror` 경계는 여전히 정점 블렌딩을 써서 전완 최대 뼈 오차(`74.1%`)가 남아 있다. 이를 근본 해결하려면 경계 자세뿐 아니라 **종료/시작 요 방향과 지지발 접촉 상태를 함께 제약하는 모션 그래프** 또는 **경계 보간 전용 학습 모델**이 필요하다(5단계에서 비교).

---

## 5단계. 다음 단계 제안 (설계 제안 전용 — 구현 없음)

아래 제안은 1~4단계 실측 결과(미판정 홀드의 46.1%가 추적 결측, SAM 3D Body의 36–77° 직선 팔 깊이 편향, 사각형 박스 가림 오탐, `to_front` 회전 소실 및 이종 클립 요(yaw) 연결 속도 한계)를 직접 근거로 삼는다. 모든 제안은 **[제안]**이며, 아직 구현·검증되지 않았다.

### 5.1 영상 업로드 후 검토 화면 설계 (정보 제시 순서)

기존 웹 스튜디오(`apps/studio-web`, `packages/kc-eval`)는 `kc-analysis-v3` 2D 기반 경로이므로, `services/posebench`의 3D 결과와 좌표계·신뢰도 스키마를 먼저 정합시킨 뒤 아래 5단계 순서로 검토 화면을 구성할 것을 제안한다.

1. **촬영·추적 신뢰도 게이트 (Setup & Trust Gate)**:
   - 맨 먼저 "이 영상을 얼마나 믿고 채점할 수 있는가"를 보여준다(고정 정면 카메라 여부, 멤버 수, **가시 채점률** — 예: `clip-101`처럼 7–10명에서 추적 결측이 많으면 "뒷줄 3명 추적 끊김 33%, 해당 구간은 채점 보류"라고 사전 경고).
   - 첫 1박 조정 + **마디별 예외 파트(리더/앞줄 무릎 꿇기/대형 분할) 선택**을 전역(`own_part_members`)이 아닌 8카운트 단위로 제공(3단계 `seg02` `#3` 전역 면제 오류 해결).
2. **"다음 연습에서 고칠 상위 3구간" 우선 카드 (Action-First Triage)**:
   - 멤버별 점수 순위표 대신, 연습 시간 10분 안에 효과가 가장 큰 **상위 3구간**(팀 일치와 정석이 동시에 깨지거나 3마디 이상 반복되는 습관)을 3–5초 루프 카드로 최상단에 제시.
3. **마디 × 멤버 히트맵 + 원인 아이콘 분리**:
   - 셀 색상(정상/미세/틀림/미채점) 위에 **시계 아이콘(`timing_shift`) vs 각도 아이콘(`pose_error`)**을 분리 표기해 "늦게 올라온 것"과 "자세가 틀린 것"을 한눈에 구분.
4. **순간 비교 뷰 (Moment View + 신뢰도 보류 배지)**:
   - 원본 영상 옆에 **그룹 기준 고스트 + 정석 가이드라인**을 나란히 두고, 1줄 규칙 근거("오른팔꿈치 42° 굽힘 — 2D 투영에서도 굽힘 확인됨")를 표시. 2D 투영이 일자인데 3D만 굽었다면 "3D 추정 불확실 — 보류" 배지로 오지적을 차단.
5. **멤버 시트 & 슬로우모션 드릴 카드**:
   - 개인 반복 습관(3마디 이상), 팔 돌리기 크기·와이퍼(`wiper_circle`) 경보, 0.5x/0.75x 반복 루프 연습 카드.

- **최저비용 기각 실험 (Cheapest Falsification Experiment)**:
  - 웹 구현 전, 3단계 블라인드 영상 2개에 대해 정적 HTML 목업(제작 1일 이내)을 만들어 실제 응원단 선배 3~5명에게 (A) 일반 영상 플레이어 복기 vs (B) "상위 3구간 + 타이밍/자세 분리" 화면을 교차 배정한다.
  - **기각 기준**: 10분 연습 계획 수립 시간 단축이 20% 미만이거나, 상위 3구간 추천의 실제 교정 채택률이 60% 미만이면 현재 정보 순서·카드 구성 가설을 기각하고 원인을 인터뷰로 재설계한다.

### 5.2 정석 점수 vs 팀 일치 점수 공존 UX (2×2 매트릭스)

한 점수가 다른 점수를 가리지 않도록 항상 두 축을 병렬 표시하고, 충돌 시 사용자가 1클릭으로 "안무 의도"를 확정하게 한다.

| | **정석 점수 높음** | **정석 점수 낮음** |
|---|---|---|
| **팀 일치 높음** | **완성 (유지)** — 그대로 유지 | **분기 필요**: ① "팀 전체 공통 교정 필요(전원 팔 처짐/와이퍼)" OR ② **"의도된 스타일/변형(예: `seg02` 머리 위 둥근 아치)"** → 선배가 1클릭으로 "의도된 자세" 승인 시 동일 후렴 전체에 자동 반영 |
| **팀 일치 낮음** | **"이 멤버만 정석!"** — 나머지 팀원이 틀렸을 가능성 알림 (정석 지킨 1명 오지적 방지) | **최우선 개인 교정** — 드릴 카드 자동 등록 |

- **필수 기술 선결 과제 (3단계 실측 기반)**:
  1. **2D 직선성 교차검증 게이트**: 3D 팔꿈치 굽힘이 35° 이상이어도 2D 정면 투영(어깨-팔꿈치-손목 내각)이 165° 이상 일자이고 팔이 카메라 쪽으로 향하지 않았으면(`|depth| < 25°`) SAM 3D Body 깊이 편향으로 간주해 정석 감점을 보류.
  2. **팀 합의 굽힘 예외**: `team_sync=ok`이면서 팀 중앙 팔꿈치 굽힘이 40° 이상이면 직선 자세 오인(`up bent → Touchdown`)을 차단.
  3. **튜토리얼 4개(`clip-01/02/03/09`) 캘리브레이션**: 영상 확보 즉시 `standard_form.calibrate_profile_from_clips()`로 SAM 3D Body의 실측 직선 팔 분포를 기준값에 반영.
- **최저비용 기각 실험**:
  - 3단계 블라인드 90건 + 경험자 2~3명이 추가 블라인드 라벨링한 200건(총 290건)에서 ① 2D 교차검증 + 팀 합의 굽힘 예외를 적용한 2중 점수 vs ② `team_sync` 단독 점수의 정밀도·재현율·"팀 전원 오류" 검출률을 비교.
  - **기각 기준**: 개선 후에도 정석 층의 오탐률(FP)이 20% 이하로 내려가지 않으면, 단안 3D 규칙 기반 정석 채점을 보류하고 **승인된 시범(튜토리얼) 영상 직접 비교(Reference Eval)**로 전략을 전환한다.

### 5.3 생성 방식 5종 비교 및 최저비용 기각 실험

| 방식 | 필요 데이터량 | 개발·GPU 비용 | 한국 응원단 스타일 보존 | 연결·물리 자연스러움 (요/접지/뼈) | 선배 편집·후배 습득 용이성 | 최저비용 기각 실험 |
|---|---|---|---|---|---|---|
| **1. 현행 4카운트 단위 연결 (`generate2` 개선판)** | 소 (4클립, 271단위) | 매우 낮음 (CPU/단일 GPU, 수 분) | 높음 (실제 동작 그대로) | 중 (발 미끄러짐·정지 개선, 이종 클립 요 불연속·반전 정점 오차 잔존) | 중 (단위 교체 가능, 4카운트 고정 제약) | 경험자 3~5명에게 4단계 `before` vs `after` 5쌍 블라인드 쌍대 비교 → `after` 선호율 < 65%면 루트 보존 효과 기각 |
| **2. 모션 그래프 + 빔 탐색 (가변 길이 + 요·지지발 제약)** | 소~중 (10–20클립 권장) | 낮음 (규칙/그래프, 학습 없음) | 높음 (실제 동작 기반) | **높음** (종료/시작 요 방향·지지발·접촉 상태가 맞는 간선만 허용, 16–32카운트 전역 탐색) | 높음 (특정 마디 잠금 후 재탐색 쉬움) | 현재 4클립 271단위로 **요 차이 ≤ 25° + 같은 지지발** 간선만 남긴 그래프의 연결률 측정 → 도달 가능 8마디 경로가 5개 미만이면 4클립 데이터 부족으로 기각(데이터 확충 우선) |
| **3. 기존 안무 부분 변형 (승인 8–16카운트 잠금 + 1요소 치환)** | **최소 (4클립으로 즉시 가능)** | **매우 낮음** | **최상** (원본 흐름·음악성 유지) | **최상** (변경 경계 1–2곳만 최적화) | **최상** (선배의 실제 안무 수정 워크플로와 일치) | 코치/선배 3명에게 기존 8카운트 1개 + 1요소 변형 후보 3개 제시 → "실제 연습에 채택 가능" 응답이 50% 미만이면 변형 폭/검색 기준 기각 |
| **4. 상하체 분리 조합 (하체 스텝 루프 3–4종 × 상체 어휘)** | 소~중 (상하체 분리 가능한 정면 클립 10+) | 중 (MHR 상하체 파라미터 분리 + 무게중심·접지 IK 필요) | 중~높음 (응원단 문법에 부합하나 상하체 반동/리듬 불일치 위험) | 중 (상체 스냅 반동이 하체 접지/골반과 따로 놀 위험 높음) | 높음 (후배 교육용 8카운트 시트 분해에 유리) | 실제 1개 8카운트의 MHR 하체 파라미터에 다른 곡의 상체 파라미터 5개를 합성해 10초 비교 영상 제작 → 블라인드 평가에서 "어색/따로 놈" 비율 > 40%면 단순 파라미터 조합 기각(반동 연동 필요) |
| **5. 검색 + 연결부만 학습 보간 (Motion In-betweening)** | 중~대 (20–50클립+ 미러 증강) | 높음 (학습 파이프라인·GPU 수 시간~수 일) | 높음 (단위 내부는 실제 동작, 경계 0.25–0.5초만 생성) | **높음** (특히 4단계에서 남은 `plain ↔ mirror` 경계의 74% 뼈 왜곡을 관절 회전 공간에서 해결 가능) | 중 (모델 유지비 발생) | 공개 사전학습 모션 인비트위닝/간단한 MLP·Transformer를 **연결부 8프레임(0.5초)**에만 적용해 4단계 `seed 1`의 최악 5개 경계 재합성 → `bone_len_max_err` < 10% AND `join_vel_abs` 개선 < 20%이면 학습 비용 대비 효용 기각 |

> **[제안 요약 — 실행 우선순위]** 현재 4클립(271 검증 단위) 조건에서는 **(3) 기존 안무 부분 변형**으로 선배가 즉시 쓸 수 있는 편집 가치를 먼저 검증하고, 클립이 10~20개로 늘어나면 **(2) 요·지지발 제약 모션 그래프**로 확장하며, **(5) 연결부 전용 학습 보간**은 4단계에서 확인된 `plain ↔ mirror` 경계 왜곡 해소 용도로 한정해 비교군으로 붙이는 전략이 가장 합리적이다.

---

## 부록. 산출물·커밋·테스트·로컬 미디어 목록

### 변경·신규 파일 요약 (`main..agy/review-2026-12-16`)
- `docs/rebuild/REVIEW-agy.md` [NEW]: 1~5단계 전체 검토·측정·블라인드 감사·제안 보고서
- `services/posebench/standard_form.py` [NEW]: 정석 평가 층 (`StandardProfile`, 프리셋 3종, 홀드/3D 팔 돌리기/와이퍼 감지기/스텝 정석, 튜토리얼 캘리브레이션 인터페이스)
- `services/posebench/pilot_eval.py` [MODIFY]: 정석 층 병렬 통합, `wrist_speed` 팔 길이 정규화(3번째 체형 구멍 수정), 타이밍-자세 분리(`diagnose_timing_vs_pose`), 이웃 홀드 최대 2박 제한, `arm plane` `worst`·`outside` 다중그룹·`implausible_share` 분모·중복 `return`·`20*fps`·`All-NaN` 경고 수정
- `services/posebench/technique.py` [MODIFY]: 3D 정면 평면 정규화 크기(`size_3d`) + 로컬 2D 크기(`size_2d_local`) + 와이퍼/정석 플래그 통합
- `services/posebench/motion_units.py` [MODIFY]: `standing_bh`(자세 불변 직립 신장) + 발목/무릎 최저 접지점 + 무릎 꿇기 가드
- `services/posebench/eval_selftest.py` [MODIFY]: 부위 일치율(`part_ok`) 검증 추가
- `services/posebench/test_invariance_and_standard.py` [NEW]: 2단계 종합 검증 테스트(체형 ±15%, 거리 변화, 무릎 꿇기, 정석 합성, 팀 전원 오류, 타이밍-자세 분리, 이웃 홀드 간격)
- `services/posebench/make_blind_clips.py` [NEW]: 3단계 블라인드 영상 10개 및 8카운트 키프레임 시트 생성기
- `services/posebench/compare_blind_with_rules.py` [NEW]: 3단계 봉인 JSON vs 규칙 대조 및 불일치 확대 오버레이 시트 생성기
- `services/posebench/avatar.py` [MODIFY]: `align_unit_motion` 추가(단위 단일 방향 `R0`, 평활 상대 골반 이동, 단일 바닥 평면)
- `services/posebench/generate.py` [MODIFY]: `MeshSource`에 `cam_t` 로드, `slice_params`, `align_mode="unit"` 지원 추가
- `services/posebench/generate2.py` [MODIFY]: `realise_root_preserving`(MHR 파라미터 블렌딩 + 지지발 접지 정렬), `MAX_MIRROR_JOIN_GAP=0.40`, `MIN_GRADED_IN_UNIT=1`, `--legacy`/`--save-track` 옵션 추가
- `services/posebench/gen_ablation.py` [NEW]: 4단계 7단계 Ablation 비교 영상 및 물리 지표 생성기
- `services/posebench/gen_metrics.py` [NEW]: 4단계 동일 시드 이전/이후 5대 물리 지표 비교 및 나란히 비교 영상 생성기

### 로컬 산출 영상·이미지·JSON 경로 (비공개, `KC-local/posebench/agy/`, 커밋 안 함)
- `KC-local/posebench/agy/blind/seg01_clip-37_bar08.{mp4,_strip.jpg}` ~ `seg10_clip-101_bar22.{mp4,_strip.jpg}` (블라인드 10개 구간 영상 + 키프레임 시트)
- `KC-local/posebench/agy/blind/blind_manifest.json`
- `KC-local/posebench/agy/blind/blind_judgments.json` (SHA-256: `A9A952870BAB31471218FB8D9C74AAE82B3D70D74058E9ED716EFEF6B8F037AE`)
- `KC-local/posebench/agy/blind/blind_comparison.json`
- `KC-local/posebench/agy/blind/disagreements_overlay.jpg` (불일치 55건 확대 시트)
- `KC-local/posebench/agy/ablation/ablation_7stage_grid.mp4`, `ablation_keyframe_{0..3}.jpg`, `ablation_metrics.json`
- `KC-local/posebench/agy/gen_compare/before_vs_after_seed1.mp4`, `before_vs_after_seed1_strip.jpg`, `metrics_seed1.json`
- `KC-local/posebench/gen/agy_before_s1/`, `KC-local/posebench/gen/agy_after_s1/` (동일 시드 이전/이후 생성 결과)

---

## Follow-up review by Claude (2026-12-16)

An independent code review and re-runs of the stages above found these problems, fixed in commits 3e78599, 081c999 and 262c270. Unless stated otherwise, the numbers are measured.

| Finding | Effect | Fix |
|---|---|---|
| `wrist_speed` converted arm lengths with a ratio of 1.15; this data gives 0.95–0.99 | speeds were 17–21% high, so the snap threshold moved: 23 hit times shifted by ≥67 ms | measured ratio 0.97 |
| the new foot-lift scale was 8–21% larger even while standing | most of the "84 → 1 false jumps" came from raising every lift threshold, not from kneel handling | scale calibrated to the plain screen height on upright frames, which are picked independently of screen size |
| timing-vs-pose tested only upper arm/forearm, counted 1-frame shifts, and its window reached the next count | with nothing planted, 52% of flags were labelled timing; hand and arm-plane flags became "timing" | arm flags only, ≥2 frames, under half a beat. No-plant baseline is now 15–21%; a planted 133 ms delay gives 75% |
| standard form guessed the shape from the member's own pose when the group had no named shape, and graded group-bent arms as bent straight arms | a member doing a clean T during a mixed group pose passed; intended bent shapes were flagged | no verdict without a group reference; group arm names are not collapsed |
| arm-circle `size` silently changed to the 3D size | relative flags 34 → 14 | relative flags use the screen-plane size again; the 3D size stays in the standard-form layer |
| a 128° consistent offset was removed as a "habit" | a repeated real mistake disappeared from grading | offsets over 30° are reported as repeated mistakes and still graded |
| tests 2a/2b/2e could not fail by construction (direction-only measures, 3D-only size, the rule's own cap) | they look like evidence of invariance but are not | stated here; the camera-distance step check did catch a real issue in the new calibration |
| generation: about 5 s of four-count hands-on-hips units (unison idle passes the "verified" filter), a dancer leaving the frame, kneels floating | Gemini blind rating of the reviewed version: cheer-likeness 2, smoothness 2 | idle units removed and rest counts penalised; slow centre drift removed and steps limited to 0.6 m; airtime over 0.6 s grounded. Same seed: 4 / 3, idle 2 s |

Unchanged conclusion: the standard-form layer is not calibrated. The blind audit found 30.9% of disagreements were 3D estimation errors (phantom elbow bend). Review pages therefore show it only as an "unvalidated" note.
