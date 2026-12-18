<div align="center">

<img src="docs/mark.svg" width="72" alt="CheerSync 로고">

# CheerSync

**응원단 연습 영상에서 박자마다 어긋난 팔과 대열을 찾아 주고, 새 안무 초안도 3D로 미리 만들어 보는 로컬 전용 도구입니다.**

[![License: MIT](https://img.shields.io/badge/license-MIT-17171a)](LICENSE)
![Tests](https://img.shields.io/badge/tests-429%20node%20%2B%20161%20python%20passing-13795b)
![Platform](https://img.shields.io/badge/platform-Windows%2011%20(CUDA)%20%7C%20macOS-111827)
![Node](https://img.shields.io/badge/node-%E2%89%A522.18-339933?logo=nodedotjs&logoColor=white)
![Python](https://img.shields.io/badge/python-3.12-3776ab?logo=python&logoColor=white)
![Status](https://img.shields.io/badge/status-research%20prototype-a8670a)

[이게 뭔가요?](#이게-뭔가요) · [할 수 있는 일](#할-수-있는-일) · [용어 풀이](#용어-풀이) · [지금 어디까지 됐나요](#지금-어디까지-됐나요) · [빠른 시작](#빠른-시작) · [기술 상세](#화면과-기능-자세히-보기) · [English](README.md)

<br>

<img src="docs/screenshots/ui-create-3d.png" width="880" alt="CheerSync /create 3D 안무 미리보기와 바닥 대열 지도: 단색 바닥 위 회색 3D 사람 네 명이 V자 대열에서 양팔을 위로 뻗고 오른발을 차는 모습과 현재 카운트, 바닥 지도">

<sub><code>/create</code>에서 만든 3D 안무 미리보기와 바닥 대열 지도입니다(단색 바닥 위 회색 3D 사람 모델). <code>/analyze</code> 화면에는 실제 연습 영상과 단원 사진이 나오므로 여기에는 스크린샷을 올리지 않습니다. 이 저장소의 스크린샷에는 실제 카메라 화면이나 동아리·학교·곡·영상·사람 이름이 들어가지 않습니다.</sub>

</div>

<br>

## 이게 뭔가요?

대학 응원단 안무는 여러 사람이 음악 박자에 맞춰 같은 팔 모양과 대칭 대열을 정확히 맞추는 것이 중요합니다. 하지만 스마트폰으로 찍은 연습 영상을 돌려 봐도, 정확히 몇 번째 박자에서 누구의 어느 팔이 어떻게 어긋났는지 한눈에 찾기 어렵습니다.

CheerSync는 연습 영상을 분석해 단원별·박자별 피드백으로 정리해 주고, 곡에 맞춘 새 안무 초안을 3D로 미리 만들어 볼 수 있게 돕는 연구용 도구입니다. 영상과 음원은 인터넷에 올라가지 않고 내 컴퓨터 안에서만 처리합니다.

## 할 수 있는 일

### (A) 연습 영상 평가 (`/analyze`)

1. **영상 넣기** — 연습 영상을 컴퓨터에서 분석해 음악의 8카운트(여덟 박자)마다 각 단원의 팔·다리·바닥 자리를 정리합니다.
2. **8카운트마다 누가 어디서 어긋났는지 보기** — 팀 전체를 보거나 사진으로 단원 한 명을 고르면, 어긋난 순간과 대열이 틀어진 8카운트를 바로 찾습니다.
3. **본인 사진 위에 고칠 팔 표시·그 장면 반복 재생** — 틀린 순간의 본인 사진 위에 지금 팔을 빨간 선으로 표시하고, 컴퓨터가 확신할 때만 같은 카운트 참고 팔(초록 선)과 흰 화살표를 함께 그립니다. 한 카운트 빠르거나 늦은 것으로 보이는 동작은 주황색과 시계 아이콘으로 따로 알려 주며, 버튼 하나로 2카운트 전부터 0.5배속으로 반복 재생하며 연습할 수 있습니다.

### (B) 안무 만들기 (`/create`)

1. **곡 고르기** — 노래를 고르거나 올리면 컴퓨터가 박자와 8카운트를 자동으로 찾습니다. 원하는 구간, 인원(4~12명), 만드는 방식(`기본` 또는 시험 중인 `실제 동작 기반`)을 고릅니다.
2. **실제 응원단 동작 조각으로 안무 생성** — 실제 응원단 영상에서 모은 팔·다리·이동 동작 조각을 규칙에 맞춰 이어 붙여 안무 초안을 만듭니다(로컬 GPU에서 한 번에 1건씩, 보통 약 3분).
3. **3D 미리보기·8카운트 악보** — 회색 3D 사람 영상, 위에서 본 바닥 대열 지도, 클릭해서 바로 그 카운트로 이동하는 8카운트 악보를 한 화면에서 확인합니다.

## 용어 풀이

치어리딩이나 영상 분석을 처음 접하는 분을 위한 기본 용어입니다.

| 용어 | 쉬운 설명 |
| --- | --- |
| **8카운트** | 음악 박자를 1부터 8까지 센 한 묶음입니다. 응원단 안무는 보통 8카운트 단위로 동작을 짜고 연습합니다. |
| **파트** | 같은 8카운트 안에서 서로 다른 동작을 맡아 추는 조입니다. 앞줄은 앉고 뒷줄은 서서 추는 식으로 나뉘면, 같은 파트 단원끼리 비교합니다. |
| **기준 단원 (비교 대상)** | 동작이 맞았는지 비교할 때 기준으로 삼는 같은 파트의 단원입니다. |
| **대열 (대형)** | 무대 위에서 단원들이 서 있는 전체 배치 모양입니다(한 줄, 두 줄, V자 등). |
| **동선 (이동)** | 한 대열에서 다음 대열로 자리를 옮길 때 걸어가는 길과 스텝입니다. |
| **파도 (웨이브)** | 옆 사람이 조금씩 늦게 같은 동작을 이어받아 물결처럼 보이게 하는 표현입니다(1~4카운트 간격으로 나누어 추는 캐논 포함). |
| **홀드 / 스냅** | **홀드**는 정해진 자세에서 팔다리를 딱 멈춰 버티는 동작이고, **스냅**은 다음 자세로 빠르고 강하게 끊어 치며 옮기는 동작입니다. |
| **2D / 3D 포즈** | **2D 포즈**는 사진 위 평면(가로·세로)에서 관절 위치를 찾는 것이고, **3D 포즈**는 앞뒤 깊이까지 포함해 입체 공간에서 관절 위치를 추정하는 것입니다. |

## 지금 어디까지 됐나요

아래 수치는 모두 [`docs/rebuild/LOG.md`](docs/rebuild/LOG.md)(2026-12-19까지)에 기록된 실행 결과이거나 2026-12-18~19에 직접 실행해 확인한 값입니다.

이 결과들을 그림으로 정리한 페이지 (그래프만, 모든 숫자는 LOG에서 가져옴): [`docs/figures/README.md`](docs/figures/README.md).

### 확인된 것 (코드 실행·자동 측정 결과)

- **자동 테스트 통과:** 웹·도메인 Node 테스트 **430개 중 429개 통과**(1개 건너뜀; LOG `waves-eval` 427개 + 클립 대형 안내 테스트 2개, 2026-12-18 직접 실행), 예전 2D 분석기 Python 테스트 **162개 중 161개 통과**(1개 건너뜀; 2026-12-18 직접 실행)했습니다.
- **확실하지 않은 칸은 '확인 필요'로 돌려 빨간 경고를 줄임:** 표준 연습·공연 영상 5편(`clip-54`, `clip-37`, `clip-36`, `clip-76`, `clip-75`)에서 카메라로 구분하기 어려운 비슷한 자세는 '거의 같음'으로 보고, 판독이 불확실한 팔은 틀림 대신 '확인 어려움(회색)'으로 뺐습니다. 파도타기 마디를 채점에서 빼기 전 기준 빨간 틀림 칸이 **2,408칸에서 799칸으로** 줄었습니다(보류 522칸, 전체 팔 일치·근접률 **93.99%**; LOG 2026-12-18). 사람 정답이 없는 AI 점검 기준이며, 60쌍 블라인드 AI 홀드아웃(Codex Astra 6.3)에서 회색으로 빠진 칸 중 판독 가능한 34칸 가운데 28칸은 같은 동작이었지만 **34칸 중 6칸은 실제 실수**였습니다.
- **한 카운트 박자 어긋남 후보 분리:** 위 파도타기 제외 전 틀림 799칸 중 **189칸(24%)**은 바로 앞이나 뒤 카운트 동작과 겹치는 박자 어긋남 후보(늦음 103칸, 빠름 86칸)로 따로 표시합니다. 점수는 그대로 틀림이지만, 사진 위에서 주황색과 시계 아이콘으로 구분합니다(LOG 2026-12-18).
- **확신할 때만 초록 참고 팔 표시:** 잘못된 초록 선으로 엉뚱한 동작을 가르치지 않도록, 팔을 뻗은 5가지 자세에서 참고 단원과 본인 사진이 2D 각도 30° 안에서 맞을 때만 초록 팔과 흰 화살표를 그립니다. `clip-36` 기준 초록 팔이 그려지는 사진이 **29장 중 18장에서 29장 중 5장으로** 엄격하게 줄었습니다(LOG 2026-12-18).
- **파도타기(웨이브) 마디는 동시 동작 기준으로 채점하지 않음:** 감지된 파도타기 마디를 유니슨 채점에서 빼서 해당 마디 팔 틀림 칸을 0으로 만들었습니다(`clip-36` 19마디 **11 → 0**, 클립 전체 틀림 110 → 99; `clip-100` 32마디 **21 → 0**; **AI가 점검한 파도타기 후보**인 `clip-37` 15마디 **22 → 0**; 파도타기가 없는 `clip-54`, `clip-75`, `clip-76`은 바이트 단위 동일; LOG 2026-12-18). v1 맞바꿈(트레이드오프)으로 파도타기 8카운트 전체의 양팔·다리는 중립(미채점) 처리합니다.
- **가려진 대형은 판정 보류·너그러운 다리 판정:** 가려진 단원이 있거나 짝이 빠졌거나 이동 중인 마디는 '대칭'이라고 잘못 말하지 않고 `unknown`(판정 안 함)으로 돌리고, 무릎 꿇는 마디는 2D 무릎·발목으로 바닥 점을 잡았습니다(서 있는 164/164마디 동일; LOG 2026-12-18). 11명 3줄 핸드헬드 `clip-75`는 **42마디 중 36마디가 판정 안 함**이 됐습니다(`대칭/깨짐/비대칭/미판정` `36/2/4/0 → 0/2/4/36`; 나머지 4편은 `clip-54` `23/7/0/0`, `clip-76` `25/3/0/0`, `clip-37` `34/2/3/4`, `clip-36` `38/0/1/0`). 다리는 서기·무릎 꿇기·스쿼트·런지·차기·점프처럼 큰 동작만 너그럽게 보며, 파도타기 제외 전 5편 합계 5,167칸 중 **36칸(0.70%)**만 다리 틀림으로 잡았습니다(LOG 2026-12-17; 이후 `clip-37` 15마디 다리 틀림 1칸 제외).
- **안무 생성기 (규칙 위반 0건 · 렌더링 전 CPU 근사 + 소규모 GPU 메시 점검 · 선택적 파도타기):** `/create`의 기본 방식(`기본`)은 200개 시드 x 2회 검사에서 규칙·충돌 위반 **0건**, 이동 시 디딘 발 미끄러짐 상위 10%(p90) **0.048 m/s**를 기록했습니다(LOG 2026-12-17). 시험 중인 `실제 동작 기반 (시험 중)`(`--phrase-first`)은 실제 영상 4카운트 전신 구절 **691개(서로 다른 패턴 415종)**를 이어 붙이며, `inv_v` 대형과 3줄 앞줄 간격 보정을 더하고 **이동 구간의 팔 동작을 모두 좁은 모양으로 바꾸는 맞바꿈(트레이드오프)**을 적용했습니다. **렌더링 전 CPU 캡슐 근사** 측정에서 이동 중 팔 겹침(실손끝 기준)이 `clip-75` 3~10마디(20시드) **8.93% → 0.10%**(전체 3.60% → 2.43%, 제자리 2.81% → 2.78%; 풀 캡슐 이동 18.58% → 0.16%), `clip-80`(2시드) **4.17% → 0.00%**, `clip-100`(2시드) **3.94% → 0.00%**로 줄었습니다(LOG 2026-12-18). 선택적 파도타기 8카운트(`--wave auto|on|off`, 8마디 약 9.2%)는 강제 생성(`on`) 24시드 중 **23개**를 계획했고, 자체 감지기(`wave.find_waves`)를 생성 결과에 다시 돌려 본 **감지기–생성기 일관성 점검 23/23**(자동 `auto` 4/4)을 통과했습니다(CPU 근사 측정). **GPU 렌더 점검(초기 5편 + 재렌더 2편; 메시 수치와 AI[Gemini] 정지 화면 점검만, 사람 검토 없음):** 대열을 유지한 채 옆으로 이동하는 구간은 최종 메시에서도 팔 겹침 **0.00%**였고, 렌더된 파도타기 2개도 다시 찾아냈습니다(파도 없는 7편에서 오탐 0건). 하지만 `v_shape -> two_rows` 대열 변경 1건(`clip-75` s13)에서 CPU 근사가 놓친 실제 겹침(두 단원이 계획보다 26cm 가까워짐)이 나왔습니다(이동 시작 직전 박자를 이동 구간에 포함하면 **9.78%**, 포함하지 않은 초기 `render-check` 기준으로는 **2.17%**). 후속 수정 뒤 **2편만 재렌더**(`clip-75` s13 대열 변경 1건 + `clip-80` s1; `three_rows`·`clip-100` 재렌더 없음)한 결과 두 편 모두 메시 기준 이동 중 팔 겹침은 **0.00%**였고(`clip-75` s13: 9.78% → 0.00%, 가장 가까운 골반 거리 0.69 → 0.85 m), 다만 `clip-75` s13의 `fix5` 재렌더에서는 루틴이 바뀌면서 제자리 접촉이 **1.84% → 2.92%**(전체 1.62% → 2.56%)로 올랐고 **시각 점검을 다시 하지 않았습니다**(AI 정지 화면 점검은 `fix3`까지만 수행). `clip-75`(20시드) CPU 점검에서는 다리 꼬임 프레임이 **14,734프레임 중 616에서 134로 줄었고(0은 아님)**, `inv_v`의 뻣뻣한 `up/up` 이동 팔은 **0/32**로 사라졌습니다(LOG 2026-12-19). 제자리 발 미끄러짐은 메시에서 p90 0.31~0.42 m/s로 근사(0.00)보다 여전히 커서 남은 과제입니다.

### 아직 확인 안 된 것

- **사람·응원단원 검증이 아직 없습니다.** 평가 점수, 본인 사진 위 초록 선 안내, 파도타기 판정, 생성된 안무 모두 실제 응원단 선배·후배·안무가와 테스트하기 전입니다.
- **안무 생성 점검은 주로 CPU 근사이며, GPU 렌더 표본도 소규모 AI 점검뿐입니다(사람 영상 검토 없음).** 20시드 이동 팔 겹침(`8.93% → 0.10%`)과 파도타기(`23/23` 자체 감지기–생성기 일관성 점검)는 렌더링 전 CPU 캡슐 근사이며, 겹치는 이동 팔을 모두 좁은 모양으로 바꾼 맞바꿈(트레이드오프) 결과입니다. 여기에 더해 **GPU 렌더 5편 + 재렌더 2편**을 최종 메시 수치와 **AI(Gemini) 정지 화면 점검**으로 확인했지만(`fix5` 재렌더는 시각 점검 미수행, `three_rows`·`clip-100` 재렌더 없음), **사람·응원단원이 렌더링된 영상을 검토한 적은 아직 없습니다.** `실제 동작 기반` 수치는 주로 `clip-75` 3~10마디(이동 겹침·파도타기는 `clip-80`, `clip-100` 각 2시드 추가)에서만 쟀으며, 다른 곡과 학습에 쓰지 않은 새 영상(hold-out) 검증이 남아 있습니다.
- **지금까지의 시각 점검은 모두 AI 의견입니다.** 아래 기록에 나오는 Gemini·Codex Astra의 사진/영상 점수와 점검 결과(`clip-37` 15마디 파도타기 후보 포함)는 AI 모델의 의견이지 사람 검증이 아닙니다.
- **아직 빠진 기능과 실행 제약이 있습니다.** `clip-75`(11명 3줄 핸드헬드)는 가려진 단원·이동 때문에 42마디 중 36마디가 대형 미판정이며, 보이는 짝만 부분 판정하는 기능은 아직 없습니다. 안무 생성기에는 회전(`turn`), 발끝으로 뛰는 이동(`run on the toes`), `leg lift`가 아직 없습니다. 웹 업로드 버튼(`영상 분석하기`)은 아직 예전 2D 분석기를 돌리며, 최신 3D 평가(`services/posebench`)와 `/create` 3D 생성은 NVIDIA CUDA GPU가 있는 Windows 11 컴퓨터가 필요합니다.

## 빠른 시작

### 실행 환경 (실제로 돌려 본 환경)

| 구성 요소 | Windows 11 | macOS (Apple Silicon) | 비고 |
| --- | --- | --- | --- |
| 스튜디오 웹 앱 (`apps/studio-web`, TS 패키지) | 검증 완료 (Node 24.16, 테스트·타입검사·개발 서버) | 검증 완료 | 양쪽 모두 동작 (`/create` 3D 작업은 아래 CUDA `posebench` 환경 필요) |
| 3D 자세·피드백 시트·`/create` 3D 생성 (`services/posebench`) | **검증 완료 (NVIDIA RTX A6000 48 GB, CUDA 12.6)** | 미검증 | `pyproject.toml`이 `torch` cu126과 `onnxruntime-gpu`를 고정하며 GPU(`cuda`)를 대상으로 합니다. CPU 전용 실행은 검증하지 않았습니다 |
| 예전 2D 분석기 (`services/analyzer`, RTMO + Beat This!) | `pytest`(161 통과, 1 건너뜀)와 `kc-analyze audio` 검증 완료; 전체 `kc-analyze video`는 벤치마크하지 않음 | **전체 흐름 검증 완료** (M3 Pro 측정) | macOS에서는 CoreML/CPU를 씁니다. `services/analyzer`는 CUDA `onnxruntime-gpu`를 묶어 두지 않았습니다 |

필요한 프로그램: Node.js `>= 22.18`, [uv](https://docs.astral.sh/uv/), Python 3.12(`uv`가 관리), `PATH`에 등록된 `ffmpeg`와 `ffprobe`.

### 1. 스튜디오 웹 앱 실행 (Windows · macOS)

```sh
npm install
npm run dev          # http://127.0.0.1:4173
```

로컬 영상 데이터가 없으면 라이브러리가 합성 `demo` 클립을 불러옵니다. 로컬 데이터 폴더를 지정하려면 `KC_MEDIA_ROOT`(기본 `~/Desktop/KC-local`)를 설정하세요.

### 2. 3D 평가·생성 파이프라인 (`services/posebench`, Windows PowerShell + NVIDIA GPU)

모델 가중치와 외부 저장소는 이 저장소에 들어 있지 않습니다. SAM 3D Body를 실행하기 전에 아래 두 가지를 먼저 준비하세요.

1. Meta의 `sam-3d-body` 저장소를 `$KC_MEDIA_ROOT\third_party\sam-3d-body`에 clone합니다.
2. Hugging Face에서 `facebook/sam-3d-body-dinov3` 접근 권한을 신청하고 로컬에서 로그인합니다(`hf auth login` / `HF_TOKEN`). 첫 실행 시 모델 가중치는 로컬 Hugging Face 캐시에, YOLOX-x와 RTMW-x ONNX 가중치는 로컬 `rtmlib` 캐시에 내려받아집니다.

```powershell
$env:KC_MEDIA_ROOT = "$env:USERPROFILE\Desktop\github\KC-local"
$env:PYTHONIOENCODING = "utf-8"
$env:PYTHONPATH = "$env:KC_MEDIA_ROOT\third_party\sam-3d-body"

cd services\posebench
uv sync --group sam3d

# 30 fps 윈도를 돌릴 때는 KC_FPS=30 설정 (출력에 "_f30" 접미사가 붙음, 기본값은 15 fps)
$env:KC_FPS = "30"

# 윈도 파이프라인 (윈도 목록은 비공개 파일 $KC_MEDIA_ROOT\posebench\windows.tsv에 보관)
uv run python prep.py <window_or_clip>
uv run --group sam3d python run_pose.py sam3d-body-fast <window_or_clip>
uv run python run_pose.py rtmw-x <window_or_clip>
uv run python cheer_canon.py <window_id> --all
uv run python canon_eval.py <window_id>
uv run python sheet_export.py <window_id>        # $KC_MEDIA_ROOT\library\<clipId>\sheet.json 저장
uv run python overlay_export.py <window_id>      # overlay.json/.bin + crops.json + crops/bar-*.jpg 저장

# CLI 3D 안무 생성 (웹 앱 /create에서도 실행 가능; 시험 중인 구절 기반은 --phrase-first 추가)
uv run --group sam3d python generate4.py <audio.json> --writer learned --bars 8 --seed 1 --members 5 --out demo
```

### 3. 예전 2D 분석기 (`services/analyzer`, macOS · Windows)

```sh
cd services/analyzer
uv sync
uv run kc-analyze video ~/Desktop/KC-local/samples/clip.mp4 --clip-id my-clip --title "My clip" [--members 5]
# 박자만 추출 (/create, /create/classic, posebench에서도 사용):
uv run kc-analyze audio ~/Desktop/KC-local/audio/song.mp3 --out ~/Desktop/KC-local/songs/song/beats.json
```

결과는 `$KC_MEDIA_ROOT/library/<clipId>/analysis.json`에 저장됩니다. 환경변수: `KC_MEDIA_ROOT`(기본 `~/Desktop/KC-local`), `KC_FPS`(`posebench` 샘플링 FPS, 기본 `15`), `KC_TRIM_EDGES`(기본 `1`; `0`으로 두면 입퇴장 자동 제외를 끔), `KC_ANALYZER_DIR`, `KC_UV`, `KC_FFMPEG`, `KC_FFPROBE`. 전체 옵션은 [`services/analyzer/README.md`](services/analyzer/README.md)를 참고하세요.

### 4. 검사 및 테스트

Windows 11에서 2026-12-18에 확인한 명령입니다.

```powershell
# 저장소 루트 (Windows PowerShell 또는 macOS/Linux)
node --experimental-strip-types --test packages/*/test/*.test.ts apps/studio-web/test/*.test.ts
# 429 통과, 1 건너뜀 (총 430; 건너뛴 1개는 로컬 임시 모션 라이브러리 또는 실제 영상 필요)
npm run typecheck

# 예전 2D 분석기 테스트 (2026-12-18 확인)
cd services\analyzer
uv run pytest -q               # 161 통과, 1 건너뜀 (총 162; 건너뛴 1개는 로컬 코퍼스 분석 결과 필요)

# posebench 린트 및 회귀 테스트 (2026-12-19 LOG에서 확인)
cd ..\posebench
uvx ruff check --line-length 130 .
$env:KC_MEDIA_ROOT = "$env:USERPROFILE\Desktop\github\KC-local"
$env:PYTHONIOENCODING = "utf-8"
uv run python test_invariance_and_standard.py   # 로컬 KC_MEDIA_ROOT 윈도 필요
```

> **폰에서 미리 보기 (주의).** 개발 서버는 기본적으로 `127.0.0.1`에서만 열립니다. `npm run dev -- --hostname 0.0.0.0`으로 열면 같은 Wi-Fi의 폰에서 볼 수 있지만, **같은 네트워크의 누구나 이 컴퓨터의 연습 영상을 모두 보고, 영상을 올리고, GPU 안무 생성을 실행하고, 단원 ID와 역할을 바꿀 수 있습니다(로그인이 없습니다).** 믿을 수 있는 네트워크에서만 필요한 동안만 쓰세요.

---

## 화면과 기능 자세히 보기

### 연습 영상 평가 (`/analyze/<clipId>`)

`sheet.json`이 있는 영상의 기본 화면입니다(실제 연습 영상과 단원 사진이 나오므로 스크린샷은 넣지 않았습니다).

- **피드백부터 보여 주는 첫 화면.** 맨 위 `누구의 피드백을 볼까요?`에서 단원 사진이나 `팀 전체` 버튼을 고릅니다. 영상은 옆에 계속 보입니다.
- **팀 피드백과 단원 피드백.** 팀 화면은 같은 실수를 한 단원이 많은 순서대로 최대 3개 장면을 뽑아 카운트마다 한 줄씩 보여 줍니다. 각 줄에는 같은 순간의 참고 단원 사진과 어긋난 단원 사진을 나란히 놓고, `2카운트 전부터 천천히 반복`(0.5배속) 버튼으로 바로 연습할 수 있게 합니다. 단원 화면은 잘한 점 1가지와 자주 반복된 습관 최대 3가지를 모아서 보여 줍니다.
- **본인 사진 위 팔 표시 (선택적 교정).**
  - **빨간 선:** 지금 본인의 팔 위치입니다.
  - **초록 선 + 흰 점선 화살표:** 같은 카운트 참고 단원의 팔을 내 몸 비율로 다시 그린 선입니다. 컴퓨터가 확신할 때만(팔을 뻗은 5가지 평면 자세이고, 참고 단원의 2D 팔이 목표와 30° 안에서 맞으며, 본인 팔이 라벨과 모순되지 않고 이미 목표 자세가 아닐 때) 그립니다. `참고 자세 숨기기/보이기` 버튼으로 끌 수 있습니다.
  - **주황색 선 + 시계 아이콘:** 한 카운트 늦었거나 빠른 것으로 보이는 후보입니다. 초록 팔 대신 "앞 카운트 동작이 남아 있는 것 같아요"처럼 추정 문구로 안내하며, 점수는 그대로 틀림으로 셉니다.
  - **회색 보류 (`확인 어려움`):** 판독이 애매한 팔은 빨간 틀림으로 잡지 않고 채점에서 뺍니다.
- **자세히 보기 (접혀 있는 도구들).**
  - **영상 위 관절 선과 연습 도구:** 프레임별 3D 투영 관절 선과 번호표를 영상 위에 겹쳐 보여 줍니다(`관절 선` 토글). 재생/일시정지(`Space`), 8카운트 반복, `0.5x` / `0.75x` / `1x` 배속, 좌우 반전(`거울 모드`), 방향키 이동(`←`/`→` 1카운트, `Shift+←`/`→` 8카운트)을 지원합니다.
  - **8카운트 색 띠와 파도타기 안내:** 8카운트마다 초록(`>= 90%`), 노랑(`>= 80%`), 주황(`>= 70%`), 빨강(`< 70%`)으로 표시합니다. 감지된 파도타기(`파도타기`) 마디는 동시 동작 채점에서 빼고 회색 중립 배너·밑줄로 표시하며, 자동으로 잘라 낸 입장·퇴장(`entrance`/`exit`) 구간과 판정 불가 칸은 회색으로 두고 채점하지 않습니다.
  - **사진 카운트 시트 (그린 인형 없음):** 카운트마다 영상에서 잘라 낸 단원 사진(`kc-crops-v1`)으로 악보를 만듭니다. 다리는 큰 갈래(서기·무릎 꿇기·스쿼트·런지·차는 발·점프)만 너그럽게 보고, 역할 예외 단원(예: 역할 의상을 입은 단장)은 `역할 예외 · 채점 안 함`으로 표시해 채점에서 뺍니다.
  - **바닥 대열 카드 (`이 8카운트 대형`):** 위에서 본 바닥 배치도에서 **관객석 시점**과 **단원 시점**을 바꿀 수 있습니다. 전원이 보이고 멈춰 선 마디에서 좌우 대칭 짝과 0.4 m 이상 어긋나면 주황색 목표 위치와 화살표로 표시하며, 가려지거나 이동 중인 마디는 중립 `unknown`(판정 안 함)으로 둡니다. 전체 대형 마디의 절반 이상이 판정 안 함이면 카드 맨 위에 클립 단위 안내 한 줄을 함께 보여 줍니다.
- **예전 2D 리뷰 화면 (`/analyze/<clipId>?view=classic`).** `sheet.json`이 없는 영상은 예전 2D 플레이어로 열립니다. 클릭으로 ID를 고치는 기능(`이 사람 아님`), 4점 바닥 보정, 다른 영상이나 내보낸 안무와의 기준 비교, 인쇄용 연습 카드를 제공합니다.

### 3D 안무 만들기 (`/create`)

로컬 Windows 11 + NVIDIA CUDA GPU `posebench` 환경에서 동작합니다.

- **4단계 설정과 GPU 대기열.** (1) 곡 고르기 또는 `음악 파일 올리기`(박자와 8카운트를 약 5~10초 만에 자동 추출), (2) 구간별 8카운트 타일에서 연속 길이(`2`·`4`·`8`·`16`개) 선택, (3) 인원(`4`~`12`명) 선택, (4) 만드는 방식 선택 — 기본값은 카운트마다 동작을 짜는 **`기본`**(`style: "classic"`)이며, 실제 영상의 4카운트 전신 구절을 통째로 가져오는 **`실제 동작 기반 (시험 중)`**(`style: "phrase"`, `--phrase-first`)을 선택해 볼 수 있습니다. 작업은 **한 번에 하나씩** FIFO 대기열로 돌아가며 5단계 진행률과 함께 보통 약 3분 걸립니다.
- **3D 미리보기, 바닥 대열 지도, 8카운트 악보.** 재생 위치는 곡의 실제 박자 시각을 따릅니다. 회색 3D 사람 영상, 이동 경로가 보이는 바닥 지도, 동작(`동작`)·유지(`유지`)·다리·스텝 이름(`스텝 이동`, 예: `왼발 옆으로 딛기`)이 적힌 클릭 가능한 8카운트 악보를 함께 봅니다. `다른 버전 만들기`로 시드만 바꿔 다시 만들 수 있습니다.
- **예전 만들기 화면 (`/create/classic`).** 개발을 멈춘 이전 2D 규칙 기반 생성기(`packages/kc-gen`)와 동작 조각 검수(`/create/library`)가 남아 있습니다.

<table>
<tr>
<td width="50%" valign="top">
<img src="docs/screenshots/ui-create-sheet.png" alt="/create에서 만든 8카운트 악보: 2개 8카운트 행에 동작, 유지, 점프·차기 다리 동작과 범례가 표시된 화면"><br>
<b>생성된 8카운트 악보 (<code>/create</code>).</b> 카운트를 누르면 해당 시각으로 이동하며, 동작(실선)·유지(점선, <code>그대로</code>)·스텝 이동(노란 선과 스텝 이름)·다리 동작을 3D 미리보기와 맞춰 보여 줍니다.
</td>
<td width="50%" valign="top">
<img src="docs/screenshots/ui-reference.png" alt="기준 안무 비교: 선택한 기준과 다른 구간을 타임라인에 표시한 화면"><br>
<b>기준 안무 비교 (예전 플레이어).</b> 다른 영상이나 내보낸 안무와 카운트 단위로 맞춰 다른 점을 봅니다. 예시 화면은 관계없는 영상을 기준으로 고른 경우입니다(맞는 8카운트 9%, 우연 수준 6%).
</td>
</tr>
<tr>
<td width="50%" valign="top">
<img src="docs/screenshots/ui-practice-card.png" alt="점수 구성, 주요 연습 포인트, 나란히 보는 실루엣이 담긴 단원별 연습 카드"><br>
<b>단원별 연습 카드 (예전 플레이어).</b> 주요 연습 포인트, 느린 반복 재생, 팀 평균 자세와 본인 자세 비교를 보여 줍니다. 인쇄와 단톡방용 텍스트 복사를 지원합니다.
</td>
<td width="50%" valign="top" align="center">
<img src="docs/screenshots/ui-phone-practice.png" width="260" alt="폰 크기 화면에 맞춘 연습 카드"><br>
<b>폰 화면.</b> 평가 피드백, 카운트 시트, 연습 카드는 폰 너비에서도 동작합니다. <code>/create/classic</code>은 폰에서 보기 전용입니다.
</td>
</tr>
</table>

## 동작 방식 (기술 구조)

웹 앱과 파이썬 파이프라인은 서로를 직접 import하지 않습니다. 버전이 붙은 JSON·바이너리 파일([`docs/rebuild/CONTRACT.md`](docs/rebuild/CONTRACT.md))과 로컬 작업 대기열로만 통신합니다.

```mermaid
flowchart LR
  classDef src fill:#ffffff,stroke:#8b8b96,color:#17171a
  classDef py fill:#f1f1f3,stroke:#5b5b66,color:#17171a
  classDef file fill:#ffffff,stroke:#d4d4da,color:#17171a
  classDef web fill:#eef1fc,stroke:#3451d1,color:#17171a
  classDef exp fill:#ffffff,stroke:#8b8b96,color:#5b5b66,stroke-dasharray:4 3

  V([연습 영상]):::src --> AN
  V --> PB
  S([곡 파일]):::src --> AN

  AN["<b>services/analyzer</b><br/>RTMO 2D · Beat This!"]:::py --> AJ[("analysis.json<br/>kc-analysis-v3")]:::file
  AJ -.->|"박자 + 바닥 H"| PB["<b>services/posebench</b><br/>SAM 3D Body · CUDA"]:::py
  PB --> SH[("sheet.json · overlay.bin<br/>crops 사진 시트")]:::file
  PB -->|"generate4 --writer learned<br/>(선택: --phrase-first)"| GM[("routine.json · preview.mp4<br/>kc-gen-routine-v1")]:::exp

  AN --> ML[("motion-library.json")]:::file

  subgraph WEB["스튜디오 웹 · Next.js"]
    direction TB
    CS["피드백 화면 · 사진 위 팔 안내<br/>관절 선 · 대열 · 카운트 시트"]:::web
    CR["/create 3D 안무 만들기<br/>GPU 대기열 (1건씩)"]:::web
    PL["예전 플레이어 · ID 편집<br/>기준 안무 비교"]:::web
    CRC["/create/classic<br/>이전 규칙 생성기"]:::exp
  end

  SH --> CS
  GM --> CR
  CR -.->|"GPU 작업"| PB
  AJ --> PL
  ML -.-> CRC
  CRC -.->|"내보낸 기준 안무"| PL

  style WEB fill:none,stroke:#d4d4da,stroke-dasharray:6 4
```

**현재 3D 평가 파이프라인 (`services/posebench`, Windows 11 + NVIDIA CUDA GPU).**

| 단계 | 모듈 | 하는 일 |
| --- | --- | --- |
| 검출·추적 | `prep.py` | `KC_FPS`(기본 15 fps, `_f30` 윈도는 30 fps)로 프레임을 뽑고, YOLOX-x HumanArt로 사람을 찾아 ByteTrack으로 추적합니다 |
| 3D·2D 자세 | `run_pose.py` | 같은 사람 박스 위에서 `sam3d-body-fast`(SAM 3D Body, MHR70 3D 관절)와 `rtmw-x`(2D 전신)를 실행합니다 |
| 이어붙이기·입퇴장 제외 | `session_io.py`, `track_split.py`, `track_stitch.py` | 주변 인물을 빼고, 번호 뒤바뀜 지점을 자른 뒤, 시간 기반 바닥 좌표 최소 비용 흐름으로 트랙을 잇습니다(`dups=0`). 입장·퇴장 걷기 구간을 자동으로 제외합니다(`detect_entrance_exit()`) |
| 응원 어휘 해석 | `cheer_canon.py`, `shape_2d.py`, `leg_eval.py` | Viterbi HMM으로 팔을 11개 직선 모양, 7개 접힘, 이동으로 해석하고 후보 자세별 점수를 저장합니다(`canon_v: 3`). 3D 누락 카운트는 검증된 5개 모양에 한해 2D로 채우며, 다리는 큰 동작만 보수적으로 분류합니다 |
| 파트·싱크·파도타기 | `canon_eval.py`, `wave.py` | 입장·퇴장 8카운트와 역할 예외 단원을 뺀 뒤 8카운트마다 파트를 묶어 판정하고(`match`, `near`, `off`, 불확실한 팔은 `unsure`), 파도타기(`파도타기`) 마디를 감지해 동시 동작 채점에서 뺍니다 |
| 대열 검사 | `formation_check.py` | 바닥에 닿은 발(무릎 꿇기 마디는 2D 무릎·발목)을 호모그래피로 투영해 깊이 줄을 나누고(0.5 m 간격), 평활화한 중심선 기준으로 줄마다 좌우 대칭을 검사하며 가려짐·짝 빠짐·이동 마디는 `unknown`으로 표시합니다 |
| 내보내기 | `sheet_export.py`, `overlay_export.py` | `$KC_MEDIA_ROOT/library/<clipId>/` 아래에 `sheet.json`(`kc-sheet-v1`), `overlay.json`+`overlay.bin`(`kc-overlay-v1`), `crops.json`+`crops/bar-<n>.jpg`(`kc-crops-v1`)를 저장합니다 |

<details>
<summary><b>예전 2D 분석 파이프라인 (<code>services/analyzer</code>)</b></summary>

자세 추정과 추적 결과는 캐시(`poses.raw.json`)로 남습니다. `kc-analyze reapply`를 쓰면 자세 추정을 다시 돌리지 않고 ID·바닥·판정만 다시 계산합니다.

| 단계 | 하는 일 |
| --- | --- |
| 입력 준비 | `ffprobe`, 오디오 추출 |
| 박자 | Beat This!로 비트, 다운비트, BPM, 8카운트, 구간을 뽑습니다(`posebench`와 `/create`에서도 이 결과를 씁니다) |
| 자세 | `rtmlib`과 `onnxruntime`으로 RTMO(COCO-17)를 실행합니다(선택적으로 top-down `rtmpose-l` 보정 가능) |
| 추적·ID | ByteTrack + Hungarian 매칭으로 단원 슬롯에 이어붙입니다(`idConfidence`, `ids.json`) |
| 바닥 | 사용자가 찍은 4점 호모그래피 또는 대략적인 `auto-feet` 추정을 씁니다 |
| 판정 | 패턴 감지, 정지(hold) 감지, 반박자 채점(팔 10/20/35 deg, 다리 7/12/20 deg, 타이밍 0.03/0.06/0.10 s + Rayleigh 잠금 검사, 대형 0.15/0.30/0.45 m), 이벤트와 요약을 만듭니다 |

**기준 안무 비교** (`packages/kc-eval/src/reference`)는 브라우저에서 두 `kc-analysis-v3`의 박자 격자를 정수 카운트 단위로 맞추고, `analysis.json`을 건드리지 않은 채 반박자마다 모든 단원을 비교합니다.

</details>

<details>
<summary><b>실험용 3D 안무 생성기 (<code>/create</code>와 <code>/create/classic</code>)</b></summary>

1. **기본 3D 안무 생성기 (`/create`의 `기본` -> `services/posebench/generate4.py --writer learned`).** 응원단 기본 윈도에서 팔 전이·유지 길이·다리 트랙을 학습하고, 규칙(같은 팔 쌍 최대 4카운트, 손허리 최대 2카운트, 킥 번갈아 차기, 무릎 꿇기 블록, 마디 연결·후렴 반복)으로 위반 0건을 지킵니다. 하체는 동적 계획법으로 실제 4카운트·2카운트·1카운트 하체 조각과 실제 서기(`check_real_stand`)를 이어 붙이고, 곧은 팔은 바닥 수평 좌표계에서 맞추며, 손날은 전완과 일직선으로 폅니다. 대열 변경은 교차 줄 배치와 실제 스텝 조각 95개(반전·역재생 298개), 미분 가능한 다리 솔버로 발 미끄러짐을 줄입니다.
2. **시험 중인 실제 동작 기반 생성기 (`/create`의 `실제 동작 기반 (시험 중)` -> `generate4.py --writer learned --phrase-first`).** `phrases.py`로 뽑은 실제 4카운트 전신 구절 카탈로그(691개, 서로 다른 패턴 415종)에서 제자리 반마디(4카운트)를 통째로 고릅니다. 지지 발 연결 필터(`SUPPORT_JOIN_MAX_M = 0.15 m`)와 루트 위치 정렬로 이음새 발 튐을 줄이고, `arm_clear=True` 대열 간격(1.80 m 기준, 짝수 3줄 앞줄 중심 간격 포함, `inv_v` 추가, 6명 이상 한 줄 제외), 이동 구간 팔 동작을 좁은 모양으로 바꾸는 충돌 회피, 선택적 파도타기 8카운트(`--wave auto|on|off`)를 지원합니다. 사람 A/B 비교가 끝날 때까지 선택(opt-in) 모드로 둡니다.
3. **예전 규칙 기반 생성기 (`/create/classic`, `packages/kc-gen`, 중단).** `kc-motion-lib-v1` 위에서 2D 실루엣을 재생하는 이전 생성기이며, `/create/library` 조각 검수를 위해 유지합니다.

</details>

## 측정 수치 모음

모든 수치는 [`docs/rebuild/LOG.md`](docs/rebuild/LOG.md)(2026-12-19까지)의 실행 기록 또는 2026-12-18~19 직접 실행 결과입니다. **실측 결과와 AI(Gemini·Codex Astra) 시각 의견은 분리해 적었습니다. 사람 검증 결과는 아직 없습니다.**

### 1. 실측 결과 — 3D 평가·생성 (`services/posebench`, `apps/studio-web`, Windows 11 + RTX A6000)

| 항목 | 실측 값 | 날짜 | 출처 |
| --- | --- | --- | --- |
| 자동 테스트 (Windows 11) | Node `packages/*/test/*.test.ts` + `apps/studio-web/test/*.test.ts`: **429 통과 / 1 건너뜀**(총 430; LOG `waves-eval` 427 + 클립 대형 안내 테스트 2; 2026-12-18); `analyzer` pytest **161 통과 / 1 건너뜀**(총 162; 2026-12-18); `posebench` `ruff` + `test_invariance_and_standard.py` + `test_formation_eval.py` + `test_formation_gen.py` + `test_waves_eval.py` + `test_waves_gen.py` + `test_travel_mesh.py` 통과(2026-12-19) | 2026-12-18 / 19 | 직접 실행 + LOG |
| 확실하지 않은 팔 보류로 빨간 경고 줄이기 (`canon_eval.py`, 5개 표준 윈도, 총 13,848 판정 칸 출발) | 비슷한 자세 `near` 적용 + 불확실 팔 `unsure` 보류(`canon_v: 3`, 파도타기 제외 전): 빨간 틀림 **2,408 -> 1,373 -> 903 -> 799칸**, 보류 **522칸**, 전체 일치·근접률 **93.99%**. 파도타기 제외 전 틀림 799칸 중 **189칸(24%)**은 1카운트 박자 어긋남 후보(늦음 103, 빠름 86). 사람 정답 기준 아님: 블라인드 AI 홀드아웃(아래 2절)에서 `off -> unsure` 34칸 중 **6칸은 실제 실수** | 2026-12-18 | LOG (look-alike, eval-unsure, unsure-fix, timing) |
| 파도타기 감지 및 채점 제외 (`wave.py`, `sheet_export.py`) | 감지된 파도타기 마디를 동시 동작 채점에서 제외(v1 맞바꿈: 해당 마디 양팔·다리 전체 미채점). `clip-36` 19마디 팔 틀림 **11 -> 0**(클립 전체 틀림 110 -> 99, 일치·근접률 94.54% -> 94.94%); `clip-100` 32마디 팔 틀림 **21 -> 0**, 다리 1 -> 0; `clip-37` 15마디(**AI가 점검한 파도타기 후보**) 팔 틀림 **22 -> 0**, 다리 1 -> 0. 비파도타기 윈도(`clip-54`, `clip-75`, `clip-76`) 100% 바이트 동일 | 2026-12-18 | LOG (waves-eval) |
| 본인 사진 위 초록 참고 팔 (`OverlayStill`, `clip-36`) | 팔 뻗은 5개 자세 + 2D 참고 팔 30° 일치 조건 적용 후 초록 팔 표시: **29장 중 18장 -> 29장 중 5장**(대부분 접힌 자세 제외). 5개 영상 직선 팔 라벨과 2D 관절 67.5° 이상 불일치율 **6.1%**(5,799개 중 353개) | 2026-12-18 | LOG (photo-overlay, overlay-trust) |
| 바닥 대열 판정 (`formation_check.py`, `sheet_export.py`, 마디별 `대칭/깨짐/비대칭/미판정`) | 가려짐·짝 빠짐·이동 마디를 `symmetric` 대신 `unknown`으로 변경하고 무릎 꿇기 마디에 2D 무릎·발목 바닥점 적용(서 있는 164/164마디 동일). `clip-54` **23/7/0/0** · `clip-75` **0/2/4/36**(이전 36/2/4/0; **42마디 중 36마디 미판정**) · `clip-76` **25/3/0/0**(이전 24/4/0/0) · `clip-37` **34/2/3/4**(이전 37/3/3/0) · `clip-36` **38/0/1/0**(이전 37/1/1/0) | 2026-12-18 | LOG (formfix) |
| 너그러운 다리 판정 및 역할 예외 (`leg_eval.py`, `roles.json`) | 파도타기 제외 전 5편 합계 판정 **5,167/10,250칸(50.4%)**, 다리 틀림 **109 -> 36칸(0.70%)**, 의도적 레벨 **18칸**. 역할 예외(`clip-37` 3번, `clip-76` 5번) 적용 후 `clip-37` 다리 틀림 **25 -> 2칸**(파도타기 15마디에서 1칸 추가 제외), 대열 깨짐 **6 -> 3마디**(`formfix` 후 2마디) | 2026-12-17 / 18 | LOG (legeval, roleexempt, formfix, waves-eval) |
| 포즈 모델 비교 (어려운 6개 윈도, 10,859 사람-프레임, 15 fps) | SAM 3D Body: 좌우 뒤바뀜 **11.33회/1k**, 방향 깜빡임 **4.05회/1k**(다른 5개 모델은 37.4–74.2회 / 13.9–32.5회). `sam3d-body-fast`: 4.7 vs 전체 1.3 crops/s(중앙값 차이 0.13 px) | 2026-12-15 | LOG v4 P1 |
| 2D 보조 판독 (`shape_2d.py`) 및 연습복 vs 무대 의상 (`clip-54`, 30 fps) | 5개 허용 동작에서 SAM 3D Body 라벨과의 일치율 **0.918–0.989**(사람 정답 아님; 평가용 `clip-76`+`clip-37` 7,047칸). 연습복 vs 무대 의상: 부자연스러운 프레임 **1.1% vs 10.1%**, 곧은 팔 팔꿈치 굽힘 중앙값 **13.2 vs 20.0 deg** | 2026-12-17 | LOG (9) |
| 기본 3D 생성기 (`generate4.py`, `기본` 경로) | 200 시드 x 2 + 50 시드 규칙·충돌 위반 **0건**, 연속 하체 4카운트+ 구절 비율 **55%**, 팔 몸통 관통 **92 -> 0쌍**. 대열 변경 **1.57–1.76회/분**(실제 기준 1.68회/분), 이동 발 미끄러짐 p90 **0.048 m/s**(연속 하체 변경 후 0.079 m/s, 최대 0.59 m/s). 다음 팔 쌍 perplexity **57.44**(응원단 7윈도) | 2026-12-17 / 18 | LOG (9), travelfix, gen-phrase |
| 시험 중 구절 기반 생성기 (`--phrase-first`, CPU 캡슐 근사 + GPU 렌더 5편 / 재렌더 2편) | 카탈로그 **691개**(응원단 275, 튜토리얼 416; 서로 다른 패턴 415종). 제자리 반마디 전신 연속 비율 **0% -> 100%**, 구현된 규칙 위반 **0건**(20 시드). 지지 발 이음새 이동 **129 -> 66/229**(앵커 후 34 -> 12), 발 바뀜 **12 -> 0**; 렌더 메시 이음새 속도 p90 **0.446 m/s**(더 부드러워졌으나 완전 무결 아님). 이동 팔 겹침 보정(`gen-formation2`, **겹치는 이동 팔을 모두 좁은 모양으로 바꾼 맞바꿈**, **렌더링 전 CPU 캡슐 근사**): `clip-75`(20시드) 실손끝 전체 **3.60% -> 2.43%**, 제자리 **2.81% -> 2.78%**, **이동 8.93% -> 0.10%**(풀 캡슐 이동 **18.58% -> 0.16%**; 이전 `gen-armclash` 실행은 전체 7.75% -> 3.56%, 이동 26.6% -> 8.8%); `clip-80`(2시드) 이동 **4.17% -> 0.00%**(풀 27.08% -> 0.00%); `clip-100`(2시드) 이동 **3.94% -> 0.00%**(풀 25.98% -> 0.00%). 선택적 파도타기(`waves-gen2`, CPU 근사; 렌더된 파도 2/2 메시에서 재검출): `wave="on"` **23/24** 계획, 자체 감지기–생성기 일관성 점검 **23/23**(생성 결과에 자체 감지기 실행; 간격 `{0.75: 16, 0.5: 7}`, `clip-75` 실손끝 2.35%); `wave="auto"` **4/24** 계획, 일관성 점검 **4/4**(300시드 비율 0.097 vs 목표 0.092). GPU 메시 점검(`render-check` 5편 + `travel-mesh-fix…fix5` 재렌더 2편; 대열 변경 재렌더 1건뿐, `three_rows`·`clip-100` 재렌더 없음, `fix5` 시각 재점검 없음): 옆 이동은 메시 **0.00%**; `clip-75` s13(`v_shape -> two_rows`) 초기 메시 겹침은 이동 시작 직전 박자를 빼면 **2.17%**, 이동 구간에 포함하면 **9.78%**였고 수정 후 **0.00%**(최소 골반 거리 **0.690 -> 0.854 m**)로 줄었으나, `fix5`에서 루틴이 바뀌며 제자리 접촉이 **1.84% -> 2.92%**로 상승(전체 **2.83% -> 1.62%(`fix3`) -> 2.56%(`fix5`)**); `clip-80` s1 이동 **1.05% -> 0.00%**(최소 골반 **1.026 -> 1.147 m**, 25마디 파도 재검출). `fix5` CPU 점검(`clip-75`, 20시드)에서 다리 꼬임 프레임 **616 -> 134 / 14,734**(0 아님), `inv_v` `up/up` 이동 팔 **9/32 -> 0/32**, 이동 실손끝 **0.05%**(`clip-80`/`clip-100` 각 2시드: 이동 **0.00%**, 다리 꼬임 **8/1,096**, **16/992**). 제자리 메시 발 미끄러짐 p90 **0.305–0.416 m/s**(근사 0.000)는 미해결 | 2026-12-18 / 19 | LOG (gen-wholebody, gen-seams, gen-armclash, gen-formation2, waves-gen2, render-check, travel-mesh-fix…fix5) |

<details>
<summary><b>예전 2D 파이프라인 (<code>services/analyzer</code>) 및 기준 비교 (<code>@kc/eval</code>) 실측 결과</b></summary>

| 항목 | 실측 값 | 날짜 | 출처 |
| --- | --- | --- | --- |
| 박자 격자 타이밍 잠금 (`clip-54`, 정지점 1,332개) | 실제 격자 R = **0.303**(`p ~ 1e-53`) vs x0.94 / x1.06 템포 격자 R = 0.046 / 0.022; 5개 클립 R 0.15–0.36(`clip-82`, `clip-84`는 잠금 없음 -> `null`) | 2026-12-13 | LOG A1 + A2 |
| 2D 코퍼스와 모션 라이브러리 | 배치 v1 24편(실패 0건) + v2 정면 동작 14편 -> 206개 동작, 1,598개 조각, 165개 전이(Apple M3 Pro RTMO-m ~7–8 fps) | 2026-12-13 / 14 | LOG A4, A7, A9 |
| 기준 안무 비교 (`@kc/eval/reference`) | 자기 자신 기준 잡음 바닥 "다름" **2.0%**. 11–14마디 왼팔 45 deg 회전 주입 시 해당 구간 왼팔 MISS **2% -> 76%**(구간 밖 2%, 오른팔 0%). 관계없는 안무는 59–75% 다름 | 2026-12-13 | LOG W8, W8b |
| 예전 `/create/classic` 규칙 생성기 (2곡, 8명, 4 시드) | 후렴 칸 100% 실제 구절, 연속 반복 0회, 박자 도착 오차 중앙값 14.5–17 ms(내부 일관성 지표) | 2026-12-13 | LOG W4/W5, G1 |

</details>

### 2. AI 시각 점검 결과 (Gemini · Codex Astra 의견 — 사람 검증 아님)

아래는 AI 비전 모델이 사진이나 영상을 보고 내린 의견입니다. 참고용 자동 점검일 뿐이며 사람 정답이 아닙니다.

| 항목 (AI 의견) | AI 점검 결과 | 날짜 | 출처 |
| --- | --- | --- | --- |
| 불확실 팔 보류(`unsure`) 홀드아웃 점검 (Codex Astra 6.3, 60쌍 블라인드) | `off -> unsure`로 옮긴 칸 중 판독 가능한 34쌍의 **28쌍(82%)**이 실제 같은 동작, **6쌍은 실제 실수**. 여전히 `off`인 14쌍 중 8쌍은 실제 틀림, 6쌍은 같거나 애매함(디코딩 오류 일부 잔존) | 2026-12-18 | LOG (eval-unsure) |
| 다리 틀림·레벨 표본 점검 (Gemini, 무작위 20 + 10건) | 남은 다리 틀림 **20건 중 19건**이 실제 다리 차이, 레벨 판정 **10건 중 10건**이 실제 중앙/대칭 레벨 파트 | 2026-12-17 | LOG (legeval) |
| 기본 동작 튜토리얼 13편 및 기준 단원 팔 어휘 (Gemini) | 튜토리얼 3,418팔: 정확 일치 **0.693** / 큰 분류 **0.730**. `clip-54` 중앙 192팔: 정확 일치 **0.724**(AI 자체 2차 일치율 0.905) | 2026-12-16 / 17 | LOG (7), (9) |
| 3줄 핸드헬드 추적·대열·파트 표본 점검 (Gemini) | `clip-75` 응원단 밖 프레임 **590 -> 66**, 뒤바뀜 **36% -> 12%**, 빈 슬롯 18% -> 28%. 바닥 대칭 **12마디 중 11개 맞음**(1개 경계). `clip-54` 파트 구분 **8마디 중 7개 일치** | 2026-12-17 | LOG (9) |
| `실제 동작 기반` 생성기 비교 (Codex Astra 6.3, 주관적 AI 점수) | 실제 영상과 나란히 본 점수: 기존 **4/10** vs 구절 기반 **6.5/10**(이음새 수정 후 **6/10**, 0.25초 정지 화면 기준) | 2026-12-18 | LOG (gen-wholebody, gen-seams) |

## 한계

- **사람·응원단원 검증이 없습니다.** 코치·선배·신입 단원이 참여한 평가나 안무 비교는 아직 진행하지 않았습니다.
- **3D 자세와 무대 의상 오차.** SAM 3D Body는 팔 올림 각도를 실제보다 낮게 잡는 경향이 있고, 소매가 넓은 무대 의상에서는 곧은 팔꿈치를 굽은 것처럼 읽습니다. 귀 옆·머리 뒤 같은 접힌 자세와 가림이 심한 뒷줄에서도 약합니다.
- **밀집 다열 영상의 추적 뒤바뀜과 뒷줄 가림.** `clip-75`(11명, 3줄, 핸드헬드)는 AI 점검 기준 단원 뒤바뀜 12%와 빈 슬롯 28%가 남아 있으며, 42개 대형 마디 중 36마디가 미판정(`unknown`)입니다.
- **웹 업로드와 GPU 환경 제약.** 웹 업로드 버튼(`영상 분석하기`)은 아직 예전 2D `services/analyzer`를 실행합니다. 최신 3D 피드백 시트와 `/create` 3D 생성은 Windows 11 + NVIDIA CUDA GPU가 필요합니다.
- **안무 생성기의 빈틈.** 회전(`turn`), 발끝 이동(`run on the toes`), `leg lift`가 아직 없습니다. 20시드 이동 팔 겹침(`8.93% -> 0.10%`, 겹치는 이동 팔을 좁은 모양으로 교체)과 선택적 파도타기(`23/23` 자체 감지기–생성기 일관성 점검)는 렌더링 전 CPU 캡슐 근사입니다. 여기에 더해 GPU 렌더 5편 + 재렌더 2편을 메시 수치와 AI(Gemini) 정지 화면으로 점검했지만(`fix5` 재렌더는 시각 재점검 없음, `three_rows`·`clip-100` 재렌더 없음), 사람이나 응원단원이 렌더링된 영상을 검토한 적은 아직 없습니다. 제자리 메시 발 미끄러짐(p90 0.31~0.42 m/s, 근사 0.00)이 남아 있고, `실제 동작 기반`의 최근 수치는 주로 `clip-75` 3~10마디(이동·파도타기는 `clip-80`, `clip-100` 각 2시드 포함) 기준입니다.
- **발표된 논문이 없습니다.** HCI 학회(UIST / CHI)를 목표로 연구 중이며, 분석하는 영상과 음원의 저작권 책임은 사용자에게 있습니다.

## 데이터와 개인정보

- 영상, 음원, 모델 가중치, 클립별 분석 결과(`analysis.json`, `sheet.json`, `overlay.*`, `crops/*`), 생성된 영상·루틴, 모션 라이브러리는 모두 `KC_MEDIA_ROOT`(기본 `~/Desktop/KC-local`)에 남으며 git에 올라가지 않습니다.
- 이 저장소에는 영상, 음원, 모델 가중치, 실제 분석 파일, 카메라 프레임, 동아리·학교·곡·영상·사람 이름이 들어 있지 않습니다. 문서에서는 `clip-54` 같은 중립 별칭만 씁니다.

## 저장소 구조

```text
apps/studio-web/          Next.js 16, React 19, Tailwind 4, Canvas 2D: 피드백 중심 /analyze 화면,
                          사진 위 팔 안내, 사진 카운트 시트, 관절 선, 대열 카드, /create 3D GPU 생성기,
                          /create/classic, 예전 플레이어, 로컬 API 및 작업 대기열
packages/shared-domain/   TS 타입과 검증 파서 (kc-sheet-v1, kc-gen-routine-v1, kc-analysis-v3, kc-ids-v1,
                          kc-motion-lib-v1, kc-motion-curation-v1), Routine DSL, 대형, 호모그래피
packages/kc-eval/         자세 라벨, 루틴 평가, 브라우저 기준 안무 비교 (reference/)
packages/kc-gen/          이전 규칙 기반 루틴 생성기, 8카운트표, 기준 안무 내보내기 (중단)
services/posebench/       Python 3.12 + uv (CUDA): SAM 3D Body + RTMW-x, 뒤바뀜 절단 추적기·입퇴장 제외,
                          응원 팔 어휘, 파트·다리 평가, 바닥 대칭, 시트/오버레이/사진 내보내기,
                          학습·구절 기반 3D 안무 생성기
services/analyzer/        Python 3.12 + uv: RTMO 2D 자세, ByteTrack, ID, 바닥, Beat This!, 판정 (kc-analyze)
docs/rebuild/             CONTRACT, PLAN*, BACKLOG, LOG, HANDOFF, 코퍼스 메모
docs/screenshots/         UI 캡처 (회색 3D 메시, 바닥 지도, 일반 UI 또는 실루엣; 카메라 프레임·실명 없음)
```

| 형식 | 담는 내용 | 쓰는 곳 -> 읽는 곳 |
| --- | --- | --- |
| `kc-sheet-v1` | 카운트별 팔·다리 모양(`inferL`/`inferR`, `entrance`/`exit`, `unsure`, `roleExempt` 포함), 파트 분리, 감지된 `waves`, 줄별 바닥 대열(`unknown` 포함), 요약 | `services/posebench/sheet_export.py` -> `studio-web` `/analyze` |
| `kc-overlay-v1` | 프레임별 19개 관절 정규화 2D 좌표(`overlay.json` + int16 `overlay.bin`), 가림 표시 | `services/posebench/overlay_export.py` -> `studio-web` 관절 선·사진 위 팔 표시 |
| `kc-crops-v1` | 매니페스트(`crops.json`) + 8카운트별 사진 스프라이트(`crops/bar-<n>.jpg`) | `services/posebench/overlay_export.py` -> `studio-web` 사진 카운트 시트 |
| `kc-gen-routine-v1` | 생성된 8카운트 팔·다리·점프·스텝 표기, 교차 대열, 이동 이벤트, 실제 박자 시각 | `services/posebench/generate4.py` -> `studio-web` `/create` |
| `kc-analysis-v3` | 2D 키포인트, 단원, 박자 격자, 바닥 호모그래피, 반박자 판정, 이벤트, 요약 | `services/analyzer`, `kc-gen` -> `studio-web`, `kc-eval`, `posebench` |
| `kc-ids-v1` | 사람이 수정한 단원 ID(합치기·이름·분리·제외·역할 예외) | `studio-web` -> `services/analyzer` `reapply` |
| `kc-motion-lib-v1` | 추출된 2D 정지 동작, 구절, 전이 | `services/analyzer` `motionlib` -> `kc-gen` (`/create/classic`) |
| `kc-motion-curation-v1` | 동작 조각 승인, 반려, 라벨 수정 | `studio-web` (`/create/library`) -> `services/analyzer`, `kc-gen` |

## 라이선스

이 저장소의 코드는 [MIT](LICENSE)입니다. 아래 서드파티 라이선스는 설치된 패키지 메타데이터와 로컬 라이선스 파일을 확인해 적었습니다(2026-12-17 확인).

| 구성 요소 | 용도 | 라이선스 |
| --- | --- | --- |
| Meta `sam-3d-body` + `facebook/sam-3d-body-dinov3` | 3D 전신 자세 및 MHR 메시 (`posebench`, HF 승인 필요) | **SAM License** (Meta). **상업적 이용 또는 재배포 전 약관 확인 필요** |
| `rtmlib` 0.0.16 | YOLOX-x, RTMW-x, RTMO 추론 래퍼 | Apache-2.0 |
| RTMO / RTMW-x / YOLOX-x 가중치 (OpenMMLab MMPose 배포본) | 2D 검출 및 자세 가중치 | `rtmlib`에 명시되지 않음. **상업적 이용 전 MMPose 및 데이터셋 조건 확인 필요** |
| `beat-this` 1.1.0 | 비트·다운비트 추정 코드 | MIT |
| Beat This! 체크포인트 `final0` | 박자 모델 가중치 | 설치된 패키지에 명시되지 않음. **상업적 이용 전 확인 필요** |
| `trackers` 2.7.1 / `supervision` 0.33.2–0.33.4 | ByteTrack / 비전 유틸리티 | Apache-2.0 / MIT |
| `transformers` 5.27.1 | 포즈 벤치마크 러너 (`posebench`) | Apache-2.0 |
| `onnxruntime` / `onnxruntime-gpu`, `torch`, `numpy`, `scipy`, `networkx` | 추론 및 수치 연산 | MIT / 복합 (Apache-2.0, BSD, MIT) / BSD-3-Clause |
| Next.js 16.5.1, React 19.3.1, Tailwind 4.3.5 | 스튜디오 웹 앱 | MIT |
| Wanted Sans 1.0.3, Barlow Condensed 5.3.1, Pretendard 1.3.9 | UI 및 숫자 글꼴 | OFL-1.1 |

## 인용

아직 발표된 논문이 없습니다. 이 소프트웨어를 사용했다면 저장소를 인용해 주세요.

```bibtex
@software{cheersync_2026,
  title  = {CheerSync: beat-level sync coaching for Korean university cheerleading},
  author = {Lee, Soohwan},
  year   = {2026},
  url    = {https://github.com/Soohwan-Lee/korean-cheerleading},
  note   = {Research prototype, no publication yet}
}
```

## 감사의 글

Meta의 [SAM 3D Body](https://github.com/facebookresearch/sam-3d-body), [rtmlib](https://github.com/Tau-J/rtmlib), OpenMMLab의 [MMPose](https://github.com/open-mmlab/mmpose)(YOLOX-x, RTMW-x, RTMO), JKU Linz의 [Beat This!](https://github.com/CPJKU/beat_this), Roboflow의 [trackers](https://github.com/roboflow/trackers)와 [supervision](https://github.com/roboflow/supervision), ONNX Runtime, PyTorch, Next.js, Wanted Sans, Barlow Condensed, Pretendard를 바탕으로 만들었습니다. 개발 과정에서 사용한 영상의 권리는 원작자에게 있으며 재배포하지 않습니다.

---

<details>
<summary><b>English summary</b> · <a href="README.md">Full English README</a></summary>

<br>

CheerSync is a local-first research prototype for Korean university cheerleading clubs. Put in a rehearsal video to see, every 8-count, who went off beat or out of formation, with your own arm drawn in red on your photo, a green reference arm and white arrow shown only when confident, one-count timing candidates marked in orange with a clock icon, and one-click slow-motion looping. Or pick a song in `/create` to draft a 3D routine from real squad movement clips (default `classic` style, plus opt-in `--phrase-first` experimental style), with a floor map and clickable 8-count sheet. Videos, audio, model weights and analyses stay on your machine, and human or club-member validation has not been run yet.

</details>
