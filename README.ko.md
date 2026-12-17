<div align="center">

<img src="docs/mark.svg" width="72" alt="CheerSync 로고">

# CheerSync

**연습 영상 한 편으로 한국 대학 응원단의 박자 단위 싱크를 코칭합니다. 모든 처리는 내 컴퓨터 안에서만 돌아갑니다.**

[![License: MIT](https://img.shields.io/badge/license-MIT-17171a)](LICENSE)
![Tests](https://img.shields.io/badge/tests-292%20node%20%2B%20161%20python%20passing-13795b)
![Platform](https://img.shields.io/badge/platform-Windows%2011%20(CUDA)%20%7C%20macOS-111827)
![Node](https://img.shields.io/badge/node-%E2%89%A522.18-339933?logo=nodedotjs&logoColor=white)
![Python](https://img.shields.io/badge/python-3.12-3776ab?logo=python&logoColor=white)
![Status](https://img.shields.io/badge/status-research%20prototype-a8670a)

[기능](#기능) · [동작 방식](#동작-방식) · [빠른 시작](#빠른-시작) · [지금까지의 결과](#지금까지의-결과) · [한계](#한계) · [현황](#프로젝트-현황) · [English](README.md)

<br>

<img src="docs/screenshots/ui-sheet.png" width="880" alt="CheerSync 카운트 시트: 무대 배치도 위 단원별 일치율, 8카운트마다 한 칸인 색 띠, 이번 8카운트에서 확인할 동작, 단원별·카운트별 팔 모양 시트">

<sub>카운트 시트 화면입니다(UI는 한국어이며, 이 캡처에서는 영상을 가렸습니다). 이 저장소의 스크린샷에는 실제 카메라 화면이 들어가지 않습니다. 빈 무대 위 관절 선, 마네킹 실루엣, 또는 일반 UI만 보여 주며, 실제 동아리나 영상 이름 대신 자리 표시 제목을 씁니다.</sub>

</div>

<br>

## 왜 만들었나요

응원단 안무는 모두가 같은 카운트에 같은 모양을 맞추고 대칭 대형을 지키는지 봅니다. 폰으로 찍은 연습 영상을 돌려 보면 어딘가 안 맞는 것은 보이지만, 어느 지점이 언제 어떻게 어긋났는지는 바로 찾기 어렵습니다. CheerSync는 연습 영상을 카운트 단위 피드백으로 바꿔 줍니다. 어느 8카운트에서 어느 팔이나 바닥 자리가 어긋났는지, 같은 파트 단원들은 어떻게 했는지 보여 주고, 그 구간만 반복 재생하며 연습할 수 있게 합니다.

## 하는 일

- **파트별 3D 카운트 시트 (`services/posebench` -> `kc-sheet-v1`).** 3D 자세 추정(SAM 3D Body)에 2D 전신 추정(RTMW-x)을 보조로 씁니다. 번호 뒤바뀜을 끊어 내는 단원 추적, 닫힌 어휘 기반 응원 팔 동작 해석, 파트 구분(유니즌·다른 파트·캐논·미러), 줄별 바닥 대형 검사를 거쳐 스튜디오 웹 앱용 `sheet.json`을 만듭니다.
- **예전 2D 리뷰와 기준 안무 비교 (`services/analyzer` -> `kc-analysis-v3`).** 오프라인 2D RTMO 자세 추정, ByteTrack, Beat This! 박자 격자를 바탕으로 반박자 단위 각도·타이밍·대형 점수를 냅니다. 다른 영상이나 내보낸 안무와의 기준 비교, 클릭으로 고치는 ID 편집, 4점 바닥 보정, 인쇄 가능한 단원별 연습 카드를 제공합니다.
- **모든 데이터는 내 컴퓨터에만 남습니다.** 영상, 음원, 모델 가중치, 분석 결과는 모두 내 컴퓨터(`KC_MEDIA_ROOT`)에 저장되며 이 저장소에는 들어가지 않습니다.
- **실험용 안무 생성 (서로 다른 두 경로).** `services/posebench`의 오프라인 학습 기반 작성기(`generate4.py --writer learned`)는 응원 규칙 아래에서 팔·다리 트랙을 만듭니다. 바닥 수평 기준의 곧은 팔과 곧은 손날을 적용해 MHR 메시로 렌더링합니다. 반면 스튜디오의 `/create` 페이지는 이전 규칙 기반 구절 생성기(`packages/kc-gen`)를 그대로 씁니다. 이 페이지는 개발을 멈춘 상태이며 아직 `posebench`와 연결되지 않았습니다.

## 기능

**카운트 시트** (`sheet.json`이 있을 때 `/analyze/<clipId>`의 기본 화면, 위 이미지 참고).

- **무대 배치도와 단원 선택.** 단원들을 무대 위 위치 그대로 배치하고 각자의 일치율을 보여 줍니다. 한 단원을 클릭하면 아래 모든 패널이 그 단원 기준으로 바뀝니다.
- **연습 도구.** 재생/일시정지(`Space`), 8카운트 반복(`이 8카운트 반복`), `0.5x` / `0.75x` / `1x` 배속, 좌우 반전(`거울 모드`), 키보드 이동(`←`/`→` 1카운트, `Shift+←`/`→` 8카운트), 다음 어긋난 8카운트로 바로 가기, 현재 카운트에서 모든 단원의 정지 동작을 나란히 펼쳐 보는 접이식 보기 기능을 제공합니다.
- **8카운트 색 띠.** 8카운트마다 한 칸씩 네 단계 색으로 표시합니다. 초록(`>= 90%`), 노랑(`>= 80%`), 주황(`>= 70%`), 빨강(`< 70%`)이며, 판정할 수 없는 칸은 회색 빗금으로 표시합니다. 단원이 파트로 나뉘는 8카운트에는 밑줄이, 대형 대칭이 어긋난 곳에는 주황색 점이 찍힙니다.
- **확인할 동작과 전체 시트.** 옆 패널에서 가장 뚜렷한 팔 어긋남을 쉬운 한국어와 기대·실제 팔 그림으로 짚어 줍니다. 아래 8카운트 시트에는 모든 단원의 카운트별 팔 모양이 나옵니다. 3D 모델이 보지 못한 팔을 2D 실루엣으로 읽은 칸에는 `추정` 태그가 붙고, 판정하지 않은 카운트는 빗금으로 남습니다.
- **대형 카드 (`이 8카운트 대형`).** 현재 8카운트의 바닥 배치도를 위에서 본 그림으로 보여 줍니다. 점선 중심선과 한 줄 판정이 함께 나오며, **관객석 시점**(`관객석에서 보기`)과 **단원 시점**(`단원 입장에서 보기`)을 바꿀 수 있습니다. 멈춰 서 있고 추적이 온전한 단원이 좌우 대칭 짝과 0.4 m 이상 어긋나면, 주황색 강조와 점선 목표 위치, 화살표로 표시합니다.
- **개인 리포트 (`N번 리포트`).** 단원을 선택하면 나타납니다. 전체 일치율, 2회 이상 반복된 팔 어긋남(기대·실제 팔 그림과 8카운트 이동 칩 포함), 방향과 거리가 적힌 대형 어긋남, 가장 약한 8카운트 세 곳(원클릭 `0.75x` 반복 연습)을 모아 줍니다. 홈 화면에서는 카운트 시트가 있는 영상이 먼저 나옵니다.

**예전 리뷰 룸** (`/analyze/<clipId>?view=classic`, 또는 `sheet.json`이 없는 영상). 밝은 테마의 플레이어에 어두운 무대 캔버스, 재생 줄, 단원별 타임라인(8카운트별 점수 색과 문제 표시), 팀 점수와 주요 연습 포인트를 담은 옆 열이 있습니다. `ID 확인 필요` 구간을 열면 클릭 한 번(`이 사람 아님`)으로 ID를 고칠 수 있습니다. 무대 바닥 네 곳을 클릭하면 픽셀 좌표를 미터 단위로 보정하며, 솔로 등 역할 제외 제안은 사람이 확인해야 반영됩니다.

<table>
<tr>
<td width="50%" valign="top">
<img src="docs/screenshots/ui-reference.png" alt="기준 안무 비교: 선택한 기준과 다른 구간을 타임라인 레인에 표시한 화면"><br>
<b>기준 안무 비교.</b> 다른 영상이나 내보낸 안무와 정수 카운트 단위로 맞춘 뒤, 8카운트마다 다른 점을 확인합니다. 예시 화면은 관계없는 영상을 기준으로 고른 경우로, 두 영상이 같은 안무로 보이지 않는다고 알려 줍니다(맞는 8카운트 9 %, 우연 수준 6 %).
</td>
<td width="50%" valign="top">
<img src="docs/screenshots/ui-practice-card.png" alt="점수 구성, 순위별 문제, 나란히 보는 실루엣이 담긴 단원별 연습 카드"><br>
<b>단원별 연습 카드 (예전 플레이어).</b> 빈도와 심각도를 곱해 뽑은 주요 연습 포인트, 느린 반복 재생(이 컴퓨터에 영상이 있을 때), 팀 평균 자세와 나란히 보는 본인 자세를 보여 줍니다. 인쇄할 수 있고 단톡방용 텍스트 요약도 복사됩니다.
</td>
</tr>
<tr>
<td width="50%" valign="top">
<img src="docs/screenshots/ui-create.png" alt="안무 만들기: 어두운 무대 위 마네킹, 재생 줄, 파형이 있는 8카운트 시퀀서, 카운트 편집 패널"><br>
<b>안무 만들기 (실험용, 이전 생성기).</b> 곡의 박자 격자 위에 8카운트마다 뽑아 둔 실제 구절을 배치합니다. 실루엣 재생, 카운트별 편집, 8카운트표 내보내기, 조각 검수(`/create/library`)를 지원합니다. 이 페이지는 새로운 `posebench` 학습 작성기가 아니라 이전 규칙 기반 생성기(`packages/kc-gen`)를 그대로 씁니다.
</td>
<td width="50%" valign="top" align="center">
<img src="docs/screenshots/ui-phone-practice.png" width="260" alt="폰 크기 화면에 맞춘 연습 카드"><br>
<b>폰 화면.</b> 카운트 시트, 개인 리포트, 연습 카드, 플레이어는 폰 너비에서도 동작합니다. `/create`는 폰에서 보기 전용입니다.
</td>
</tr>
</table>

## 동작 방식

웹 앱과 파이썬 파이프라인은 서로를 직접 import하지 않습니다. 버전이 붙은 JSON 파일로만 데이터를 주고받습니다([`docs/rebuild/CONTRACT.md`](docs/rebuild/CONTRACT.md)).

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
  PB --> SH[("sheet.json<br/>kc-sheet-v1")]:::file
  PB -.->|"generate4 --writer learned"| GM[("preview.mp4<br/>오프라인 MHR")]:::exp

  AN --> ML[("motion-library.json")]:::file

  subgraph WEB["스튜디오 웹 · Next.js"]
    direction TB
    CS["카운트 시트 · 대형<br/>개인 리포트"]:::web
    PL["예전 플레이어 · ID 편집<br/>기준 안무 비교"]:::web
    CR["/create 안무 만들기<br/>이전 규칙 생성기"]:::exp
  end

  SH --> CS
  AJ --> PL
  ML -.-> CR
  CR -.->|"내보낸 기준 안무"| PL

  style WEB fill:none,stroke:#d4d4da,stroke-dasharray:6 4
```

**현재 3D 카운트 시트 파이프라인 (`services/posebench`).** NVIDIA CUDA GPU가 있는 Windows 11에서 돌려 봤습니다.

| 단계 | 모듈 | 하는 일 |
| --- | --- | --- |
| 검출 및 추적 | `prep.py` | `KC_FPS`(기본 15 fps, `_f30` 윈도는 30 fps)로 프레임을 뽑고, YOLOX-x HumanArt로 사람을 찾아 ByteTrack으로 추적합니다 |
| 3D·2D 자세 | `run_pose.py` | 같은 사람 박스 위에서 `sam3d-body-fast`(SAM 3D Body, `inference_type="body"`, MHR70 3D 키포인트 + MHR 파라미터)와 `rtmw-x`(2D 전신)를 실행합니다 |
| 이어붙이기·정리 | `session_io.py`, `track_split.py`, `track_stitch.py` | 응원단 밖 인물을 빼고, ByteTrack 번호 뒤바뀜 지점을 자른 뒤, 바닥 좌표를 반영한 최소 비용 흐름(min-cost flow)으로 트랙 조각을 잇습니다. 관절별 가림을 마스킹하고, 2D 결과와 비교해 곧은 팔꿈치를 교차 확인합니다(`pose_crosscheck.py`) |
| 응원 어휘 해석 | `cheer_canon.py`, `shape_2d.py` | Viterbi HMM으로 각 팔을 11개 직선 격자 모양, 7개 몸 접촉 접힘, 또는 이동(transit)으로 해석합니다. 3D에서 관측되지 않은 카운트는 검증된 5개 모양에 한해 2D 실루엣으로 채웁니다(`inferL`/`inferR`) |
| 파트·싱크 판정 | `canon_eval.py` | 8카운트마다 단원을 파트로 묶고(유니즌·다른 파트·캐논·미러), 각 단원의 정지 팔 모양을 본인 파트 기준으로 판정합니다(`match`, `near`, `off`) |
| 대형 검사 | `formation_check.py` | 바닥에 닿은 발을 바닥 호모그래피로 투영해 깊이 줄을 나눕니다(0.5 m 간격). 평활화된 중심선과 윈도별 잡음 허용치 기준으로 줄마다 좌우 대칭을 검사합니다 |
| 내보내기 | `sheet_export.py` | 스튜디오 카운트 시트용 `$KC_MEDIA_ROOT/library/<clipId>/sheet.json`(`kc-sheet-v1`)을 저장합니다 |

<details>
<summary><b>예전 2D 분석 파이프라인 (<code>services/analyzer</code>)</b></summary>

자세 추정과 추적 결과는 캐시(`poses.raw.json`)로 남습니다. `kc-analyze reapply`를 쓰면 자세 추정을 다시 돌리지 않고 ID·바닥·판정만 다시 계산합니다.

| 단계 | 하는 일 |
| --- | --- |
| 입력 준비 | `ffprobe`, 오디오 추출 |
| 박자 | Beat This!로 비트, 다운비트, BPM, 8카운트, 구간을 뽑습니다(`posebench`에서도 이 결과를 씁니다) |
| 자세 | `rtmlib`과 `onnxruntime`으로 RTMO(COCO-17)를 실행합니다(선택적으로 top-down `rtmpose-l` 보정 가능) |
| 추적·ID | ByteTrack + Hungarian 매칭으로 단원 슬롯에 이어붙입니다(`idConfidence`, `ids.json`) |
| 바닥 | 사용자가 찍은 4점 호모그래피 또는 대략적인 `auto-feet` 추정을 씁니다 |
| 판정 | 패턴 감지, 정지(hold) 감지, 반박자 채점(팔 10/20/35 deg, 다리 7/12/20 deg, 타이밍 0.03/0.06/0.10 s + Rayleigh 잠금 검사, 대형 0.15/0.30/0.45 m), 이벤트와 요약을 만듭니다 |

**기준 안무 비교** (`packages/kc-eval/src/reference`)는 브라우저에서 두 `kc-analysis-v3`의 박자 격자를 정수 카운트 단위로 맞추고(자동 추정 + 수동 오프셋), `analysis.json`을 건드리지 않은 채 반박자마다 모든 단원을 비교합니다.

</details>

<details>
<summary><b>실험용 안무 생성 (서로 다른 두 경로)</b></summary>

1. **학습 기반 안무 작성기 (`services/posebench/canon_grammar.py`, `generate4.py --writer learned`, 활성 오프라인 프로토타입).** 해석된 응원단 기본 윈도에서 팔별 동작 변화, 양팔 쌍 전이, 유지 길이, 다리 트랙(`stand`, `heel kick`, `kneel`, `lunge`, `squat`, `jump`)을 학습합니다. 고정 규칙으로 같은 팔 쌍 유지(최대 4카운트)와 손허리(최대 2카운트)를 제한하고, 킥 번갈아 차기와 4카운트 이상 낮은 팔 무릎 꿇기 블록을 지키며, 마디 연결과 후렴 반복을 확인합니다(실패 시 결정론적 대체 탐색). 곧은 팔은 바닥 수평 방향 좌표계에서 맞춰 킥이나 스쿼트로 상체가 기울어도 T 자세가 기울지 않게 하고, 접힌 팔은 상체 좌표계를 유지합니다. `MHRBody.posed`는 손날을 전완과 일직선으로 폅니다. 다리는 정면 실제 1카운트 하체 조각 2,020개(한쪽이 없으면 좌우 반전, 점프는 체공 조각 사용)로 구현해 오프라인 MHR 메시(`preview.mp4`)로 렌더링합니다. 아직 `/create`에는 연결되지 않았습니다.
2. **스튜디오 `/create` 안무 만들기 (`packages/kc-gen`, 중단).** `kc-analyze motionlib`으로 뽑고 `/create/library`에서 검수한 `kc-motion-lib-v1` 위에서 동작하는 규칙 기반 구절 생성기(학습 모델 없음)입니다. 곡의 박자에 맞춰 2D 실루엣을 재생하고 Markdown 8카운트표와 기준 안무 JSON을 내보냅니다.

</details>

## 빠른 시작

### 플랫폼 지원 현황 (실제로 돌려 본 환경)

| 구성 요소 | Windows 11 | macOS (Apple Silicon) | 비고 |
| --- | --- | --- | --- |
| 스튜디오 웹 앱 (`apps/studio-web`, TS 패키지) | 검증 완료 (Node 24.16, 테스트/타입검사/빌드/개발 서버) | 검증 완료 | 양쪽 모두 동작 |
| 3D 자세·카운트 시트·학습 기반 생성 (`services/posebench`) | **검증 완료 (NVIDIA RTX A6000 48 GB, CUDA 12.6)** | 미검증 | `pyproject.toml`이 `torch` cu126과 `onnxruntime-gpu`를 고정하며 `run_pose.py`와 `avatar.py`가 `"cuda"`를 대상으로 합니다. CPU 전용 실행은 검증하지 않았습니다 |
| 예전 2D 분석기 (`services/analyzer`, RTMO + Beat This!) | `pytest`(161 통과, 1 건너뜀)와 `kc-analyze audio` 검증 완료; 전체 `kc-analyze video`는 벤치마크하지 않음 | **전체 흐름 검증 완료** (M3 Pro 측정) | macOS에서는 CoreML/CPU를 씁니다. `services/analyzer`는 CUDA `onnxruntime-gpu`를 묶어 두지 않았습니다 |

필요한 환경: Node.js `>= 22.18`, [uv](https://docs.astral.sh/uv/), Python 3.12(`uv`가 관리), `PATH`에 등록된 `ffmpeg`와 `ffprobe`. `services/posebench`는 NVIDIA CUDA GPU가 있는 Windows 11에서만 돌려 봤습니다(다른 환경은 확인 안 함).

### 1. 스튜디오 웹 앱 (Windows · macOS)

```sh
npm install
npm run dev          # http://127.0.0.1:4173
```

로컬 데이터가 없으면 라이브러리가 합성 `demo` 클립을 불러옵니다. 로컬 라이브러리 폴더를 가리키려면 `KC_MEDIA_ROOT`(기본 `~/Desktop/KC-local`)를 설정하세요.

### 2. 3D 카운트 시트·생성 파이프라인 (`services/posebench`, Windows PowerShell + NVIDIA GPU)

모델 가중치와 외부 저장소는 이 저장소에 포함되지 않습니다. SAM 3D Body를 실행하기 전에 아래 두 가지를 준비하세요.

1. Meta의 `sam-3d-body` 저장소를 `$KC_MEDIA_ROOT\third_party\sam-3d-body`에 clone합니다.
2. Hugging Face에서 `facebook/sam-3d-body-dinov3` 접근 권한을 신청하고 로컬에서 인증합니다(`hf auth login` / `HF_TOKEN`). 첫 실행 시 가중치는 로컬 Hugging Face 캐시에, YOLOX-x와 RTMW-x ONNX 가중치는 로컬 `rtmlib` 캐시에 내려받아집니다.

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

# 실험용 오프라인 안무 생성 (sam3d 그룹과 PYTHONPATH 필요)
uv run --group sam3d python generate4.py <audio.json> --writer learned --bars 8 --seed 1 --members 5 --out demo
```

### 3. 예전 2D 분석기 (`services/analyzer`, macOS · Windows)

```sh
cd services/analyzer
uv sync
uv run kc-analyze video ~/Desktop/KC-local/samples/clip.mp4 --clip-id my-clip --title "My clip" [--members 5]
# 박자만 추출 (/create와 posebench에서도 사용):
uv run kc-analyze audio ~/Desktop/KC-local/audio/song.mp3 --out ~/Desktop/KC-local/songs/song/beats.json
```

결과는 `$KC_MEDIA_ROOT/library/<clipId>/analysis.json`에 저장됩니다. 환경변수: `KC_MEDIA_ROOT`(기본 `~/Desktop/KC-local`), `KC_FPS`(`posebench` 샘플링 FPS, 기본 `15`), `KC_ANALYZER_DIR`, `KC_UV`, `KC_FFMPEG`, `KC_FFPROBE`. 전체 CLI 옵션은 [`services/analyzer/README.md`](services/analyzer/README.md)를 참고하세요.

### 4. 검사 및 테스트

Windows 11에서 검증한 명령입니다(2026-12-17):

```powershell
# 저장소 루트 (Windows PowerShell 또는 macOS/Linux)
npm test                       # 292 통과, 1 건너뜀 (건너뛴 테스트는 로컬 임시 모션 라이브러리 필요)
npm run typecheck              # 통과
npm run build                  # 통과

# 예전 분석기 테스트
cd services\analyzer
uv run pytest -q               # 161 통과, 1 건너뜀 (건너뛴 테스트는 로컬 코퍼스 분석 결과 필요)

# posebench 린트 및 불변성 회귀 테스트
cd ..\posebench
uvx ruff check --line-length 130 .   # 모든 검사 통과
$env:KC_MEDIA_ROOT = "$env:USERPROFILE\Desktop\github\KC-local"
$env:PYTHONIOENCODING = "utf-8"
uv run python test_invariance_and_standard.py   # 통과 (로컬 KC_MEDIA_ROOT 윈도 필요)
```

> **폰에서 미리 보기 (주의).** 개발 서버는 기본적으로 `127.0.0.1`에서만 열립니다. `npm run dev -- --hostname 0.0.0.0`으로 열면 같은 Wi-Fi의 폰에서 카운트 시트와 연습 카드를 볼 수 있지만, **같은 네트워크의 누구나 이 컴퓨터의 연습 영상을 모두 보고, 영상을 올리고, 단원 ID와 역할을 바꿀 수 있습니다(로그인이 없습니다).** 믿을 수 있는 네트워크에서만, 필요한 동안만 쓰세요.

## 지금까지의 결과

아래 수치는 모두 [`docs/rebuild/LOG.md`](docs/rebuild/LOG.md)에 기록된 코드 실행 결과이거나 2026-12-17에 직접 확인한 값입니다. **실측 파이프라인 결과, AI(Gemini) 프레임 판정, 앞으로 할 일은 서로 나누어 적었습니다. 어느 수치도 사람 심사위원과의 검증 결과가 아니며, 사람 검증은 아직 하지 않았습니다.**

### 1. 실측 결과 — 3D 카운트 시트·학습 기반 생성 (`services/posebench`, Windows 11 + RTX A6000)

| 항목 | 실측 값 | 날짜 | LOG 출처 |
| --- | --- | --- | --- |
| 자동 검사 (Windows 11) | Node `npm test` 292 통과 / 1 건너뜀; `typecheck` + `build` 통과; `analyzer` pytest 161 통과 / 1 건너뜀; `posebench` `ruff` 통과 + `test_invariance_and_standard.py` 통과 | 2026-12-17 | 현재 트리에서 직접 확인 |
| 포즈 모델 비교 (어려운 6개 윈도, 10,859 사람-프레임, 15 fps) | SAM 3D Body: 좌우 뒤바뀜 11.33회 /1k, 방향 깜빡임 4.05회 /1k (다른 5개 모델은 뒤바뀜 37.4–74.2회, 깜빡임 13.9–32.5회); 안정화 후 유니즌 퍼짐 17.91 deg. 바디 전용 모드(`sam3d-body-fast`): 초당 4.7 vs 전체 1.3 crops/s (중앙값 차이 0.13 px) | 2026-12-15 | v4 P1 |
| 내보낸 윈도별 팀 일치·근접률 (`canon_eval.py`, 추적·뒤바뀜 수정 후) | `clip-54`: **0.856** (파트 분리: 20–24마디) · `clip-37`: **0.839** · `clip-36`: **0.828** · `clip-76`: **0.812** · `clip-75` (11명, 3줄, 핸드헬드): **0.802** (0.743 -> 0.766 -> 0.782 -> 0.802로 개선) | 2026-12-17 | (9) |
| 줄별 바닥 대칭 (`formation_check.py`, 대칭 유지 쌍 비율) | `clip-36`: **97%** · `clip-76`: **96%** · `clip-54`: **94%** · `clip-37`: **88%** · `clip-75`: **87%** | 2026-12-17 | (9) |
| 2D 실루엣 보조 (`shape_2d.py`, 평가용 `clip-76` + `clip-37`, 유효 3D 팔-카운트 7,047개) | 활성화된 5개 동작 정밀도 0.918–0.989 (`hand on hip` 0.989, `up` 0.961, `low diagonal out` 0.960, `high diagonal out` 0.947, `T side` 0.918; 사람 정답이 아닌 3D 디코더 라벨 기준). 깔끔한 연습복 튜토리얼에서는 0.89–1.00 | 2026-12-17 | (9) |
| 연습복 vs 무대 의상 (`clip-54`, 둘 다 30 fps) | 부자연스러운 프레임 1.1% vs 10.1%, 정지 흔들림 0.43 vs 0.76 deg/frame, 곧은 팔 정지 시 팔꿈치 굽힘 중앙값 13.2 vs 20.0 deg, 격자 오차 중앙값 17.5 vs 19.6 deg | 2026-12-17 | (9) |
| 학습 기반 작성기 — 다음 쌍 perplexity (leave-one-window-out, 응원단 7개 윈도, 하한 1e-4) | **57.64** (59.1에서 개선). 튜토리얼 13개를 섞으면 perplexity가 나빠져(65.8 / 68; top-1 0.357 -> 0.324) 튜토리얼은 제외 | 2026-12-17 | (9) |
| 학습 기반 작성기 — 규칙 감사 (`canon_grammar.py`, 200 시드 x 2 설정 = 각 12,800 카운트) | 팔·다리·유지·손허리·무릎 꿇기 블록·마디 연결 규칙 전체 **위반 0건** | 2026-12-17 | (9) |
| 학습 기반 작성기 — 동작 밀도와 다리 (50 시드) | 손허리 비율 평균 0.17, 8카운트당 서로 다른 팔 쌍 5개, 정지 마디 0건, 금지 전이 0건; 다리 비율 stand 0.63 / heel kick 0.20 / kneel 0.08 / lunge 0.05 / squat 0.05; 역방향 무릎 0건; 디딘 발 미끄러짐 중앙값 0.17 m/s (기존 0.31) | 2026-12-17 | (9) |
| 바닥 수평 기준 곧은 팔 (`generate4.py`, 3 시드, 곧은 팔 204카운트) | 바닥 수평 좌표계 적용 후 높이 오차 p90 **6.8 -> 0.3 deg** (T: 6.7 -> 0.3 deg) | 2026-12-17 | (9) |
| 곧은 손날 (`MHRBody.posed`, 560프레임 루틴) | 손목-손끝 굽힘 중앙값 **3.2 deg**, p99 **3.6 deg** (손목 0 고정 시 약 10 deg) | 2026-12-16 | (7) |

### 2. 실측 결과 — 예전 2D 파이프라인 (`services/analyzer`, macOS) 및 기준 비교 (`@kc/eval`)

| 항목 | 실측 값 | 날짜 | LOG 출처 |
| --- | --- | --- | --- |
| 박자 격자 타이밍 잠금 (`clip-54`, 정지점 1,332개) | 실제 격자 R = 0.303 (`p ~ 1e-53`) vs x0.94 / x1.06 템포 격자 R = 0.046 / 0.022 (타이밍 점수 43.2 / 39.0으로 우연 수준 39.3과 같음); 5개 클립의 박자별 R 0.15–0.36 (`clip-82`, `clip-84`는 잠금 없음 -> `null`) | 2026-12-13 | A1 + A2 |
| 분석기 코퍼스와 2D 모션 라이브러리 | 배치 v1 24개 클립(공연 19, 튜토리얼 5, 실패 0건) + v2 정면 동작 14개 클립 -> 모션 라이브러리 206개 동작, 1,598개 조각, 165개 전이 (Apple M3 Pro 기준 RTMO-m 표준 ~7–8 fps, `--quality high` ~2 fps) | 2026-12-13 / 14 | A4, A7, A7b, A9 |
| 기준 안무 비교 (`@kc/eval/reference`) | 자기 자신 기준 잡음 바닥: "다름" 판정 반박자 2.0% (다리 벌어짐 보정 후). 11–14마디 왼팔을 45 deg 돌리면 해당 구간 왼팔 MISS 2% -> 76% (구간 밖 2%, 오른팔 0%). 관계없는 안무 비교 시 59–75%가 다름, 자동 맞춤은 모두 신뢰 기준 미만 표시 | 2026-12-13 | W8, W8b |
| 스튜디오 `/create` 규칙 기반 생성기 (2곡, 8명, 4 시드) | 후렴 칸 100% 실제 구절, 연속 반복 0회, 박자 도착 오차 중앙값 14.5–17 ms; 단조로운 8카운트 29–35% (기존 56–65%), 8카운트당 서로 다른 자세 2.8–2.9개. 내부 일관성 지표일 뿐임 | 2026-12-13 | W4/W5, G1 |

### 3. AI(Gemini) 프레임 판정 — 사람 검증 아님

아래 항목은 AI 비전 모델(Gemini)이 영상 프레임이나 크롭 이미지를 보고 판정한 결과입니다. 잡음이 있는 자동 점검일 뿐이며, 사람이나 응원단 코치의 정답 라벨이 아닙니다.

| 항목 (AI 판정) | AI 판정 결과 | 날짜 | LOG 출처 |
| --- | --- | --- | --- |
| 기본 동작 튜토리얼 13편 (`basics.py`, 3,418 팔-카운트) | 디코더 vs AI 동작 라벨: **정확 일치 0.693 / 큰 분류 일치 0.730** (분할 화면 `clip-112` 0.41, 위상 어긋남 `clip-116` 0.41, 절반 속도 `clip-119` 0.57, 무음 `clip-114` 0.57에서 낮음). 사전 동작 139개; AI 스텝 텍스트와 일치: heel kick 122/139, lunge 116/139, kneel 129/139, squat 112/139, jump 100/139 (AI가 점프로 표시한 82개 중 50개 검출) | 2026-12-17 | (9) |
| 기준 단원 팔 어휘 (`clip-54` 중앙, 118카운트, 192팔) | AI 라벨 대비 **정확 일치 0.724** (AI 2차 판정 자체 일치율: 상한 0.905); `hand on hip` 24/24, `own ear / back of head` 3/12 | 2026-12-16 | (7) |
| 3줄 핸드헬드 추적 (`clip-75`, 42,174 단원-프레임; AI 점검으로 기준 자리 확인) | 응원단 밖 프레임 **590 -> 66**, 단원 뒤바뀜 **36% -> 12%**, 빈 슬롯 **18% -> 28%** (잘못 채우기보다 비워 둠) | 2026-12-17 | (9) |
| 줄별 바닥 대칭 표본 점검 (4개 윈도, 12마디) | 중심선 평활화와 접지 필터링 후 **11/12 맞음, 1개 경계선** (허용치에서 6 mm 이내) | 2026-12-17 | (9) |
| 파트 구분 블라인드 점검 (`clip-54`, 표본 8개 8카운트) | **7/8마디 일치** | 2026-12-17 | (9) |
| 생성된 점프 (`clip-75` 곡, `generate4.py`) | 렌더링 프레임에서 **작성된 점프 7/7개 모두** 발이 바닥에서 떨어짐 | 2026-12-17 | (9) |

### 4. 계획 단계 / 아직 구현되지 않음

- **사람 평가:** 응원단 코치, 심사위원, 단원과의 일치도 연구는 아직 진행하지 않았습니다.
- **브라우저 3D 마네킹과 남은 디자인 개편** ([`docs/rebuild/PLAN-redesign.md`](docs/rebuild/PLAN-redesign.md)): 3D 랜드마크 기반의 단순 Three.js 마네킹, 새 디자인에 맞춘 홈·업로드·`/create` 페이지 개편, `posebench`와 웹 앱의 직접 연동은 제안 단계이며 아직 `apps/studio-web`에 구현되지 않았습니다.

## 한계

- **사람 검증이 없습니다.** 사람 심사위원이나 단원이 만든 정답 데이터가 아직 없습니다. 지금까지의 시각 점검은 제작자 직접 확인이나 AI(Gemini) 프레임 판정뿐입니다.
- **3D 자세와 의상 오차.** SAM 3D Body는 팔 올림 각도를 낮게 잡는 경향이 있고("up"이 낮게 읽힘), 소매가 넓은 무대 의상에서는 곧은 팔꿈치를 굽은 것처럼 완화합니다. 머리 뒤·귀 옆 접힘 동작과 가림이 심한 뒷줄(`clip-76` 7마디)에서도 여전히 약합니다.
- **밀집 다열 영상의 추적 뒤바뀜.** 뒤바뀜 절단과 바닥 기반 이어붙이기를 적용해도 `clip-75`(11명, 3줄, 핸드헬드)에는 단원 뒤바뀜 12%와 빈 슬롯 28%가 남습니다. 가림이 길면 잘못 이어질 수 있습니다.
- **두 파이프라인의 분리와 OS 제약.** 웹 앱의 업로드 버튼(`영상 분석하기`)은 현재 예전 2D `services/analyzer`를 실행합니다. `sheet.json` 카운트 시트를 만들려면 Windows 11 + NVIDIA CUDA GPU 환경에서 `services/posebench`를 오프라인으로 돌려야 합니다. OS 교차 실행(`posebench`의 macOS/CPU 실행, `analyzer`의 Windows 전체 영상 실행)은 검증하지 않았습니다.
- **예전 2D 리뷰의 한계.** 15 fps(프레임당 67 ms, PERFECT 타이밍 기준 30 ms)로 동작하며 이미지 평면 각도에 의존합니다. 미터 단위 대형 점수를 얻으려면 4점 수동 바닥 보정이 필요하고, 같은 안무 영상 쌍이 없어 기준 비교의 동종 안무 일치율은 아직 확인하지 못했습니다.
- **안무 생성은 실험 단계이고 둘로 나뉘어 있습니다.** 스튜디오 `/create` 페이지는 이전 규칙 기반 생성기(`packages/kc-gen`, 중단, 작은 라이브러리)를 그대로 씁니다. 새 학습 기반 작성기(`services/posebench/generate4.py`)는 오프라인 전용이며, 깔끔한 조각이 11개뿐인 `leg lift`를 빼고 학습했고, 아직 실제 단원 평가를 받지 않았습니다.
- **아직 발표된 논문이 없습니다.** HCI 학회(UIST / CHI)를 목표로 하지만 이 저장소에는 사용자 연구 결과가 없습니다. 분석하는 영상과 음원의 저작권 책임은 사용자에게 있습니다.

## 프로젝트 현황

| 트랙 | 상태 |
| --- | --- |
| **평가 — 3D 카운트 시트 (`services/posebench` + 스튜디오 카운트 시트)** | **현재 주력.** 오프라인 파이프라인에서 `kc-sheet-v1`(카운트 시트, 파트, 줄별 대형, 개인 리포트)까지 끝단 연결 완료. 남은 과제는 사람 검증, 뒷줄 추적, 웹 실행 연동 |
| **평가 — 예전 2D 리뷰·기준 비교 (`services/analyzer`, `@kc/eval`)** | **동작 중 (v3).** 박자 격자, 바닥 호모그래피, 웹 업로드, 예전 플레이어(`?view=classic`), 기준 안무 비교 담당 |
| **생성 — 학습 기반 안무 작성기 (`services/posebench/generate4.py`)** | **활성 실험 (오프라인 CLI).** 팔+다리 문법 학습, 200 시드 x 2에서 규칙 위반 0건, 바닥 수평 곧은 팔과 곧은 손날 적용. 아직 `/create` 연동과 사용자 평가 전 |
| **생성 — 스튜디오 안무 만들기 (`/create`, `packages/kc-gen`)** | **실험, 중단.** `kc-motion-lib-v1` 기반 이전 규칙 생성기를 그대로 유지. 코드, 테스트, `packages/kc-gen/scripts/measure-generation.ts`는 현 상태로 보존 |

시간순 결정, 수치, 실패 기록은 [`docs/rebuild/LOG.md`](docs/rebuild/LOG.md), 남은 작업은 [`docs/rebuild/BACKLOG.md`](docs/rebuild/BACKLOG.md), 개편 제안은 [`docs/rebuild/PLAN-redesign.md`](docs/rebuild/PLAN-redesign.md)에 정리되어 있습니다.

## 데이터와 개인정보

- 영상, 음원, 모델 가중치, 클립별 분석 파일(`analysis.json`, `sheet.json`), `posebench` 작업 폴더, 모션 라이브러리, 검수 기록은 모두 `KC_MEDIA_ROOT`(기본 `~/Desktop/KC-local`)에 남으며 git에서 무시됩니다. 모든 처리가 로컬에서 돌아가며 모델 가중치는 첫 사용 시 로컬 캐시에 한 번 내려받습니다.
- 현재 트리에는 영상, 음원, 체크포인트, 실제 분석 JSON, 개인 경로, 카메라 프레임이 들어 있지 않습니다. 테스트 데이터는 합성본입니다. 스크린샷은 일반 UI, 합성 데이터, 마네킹 실루엣, 또는 영상을 숨긴 빈 배경 위 관절 선만 보여 주며 자리 표시 제목("샘플 영상 A")을 씁니다. 본문에서도 동아리·학교·곡·영상 이름이나 ID 대신 중립 별칭(`clip-36`, `clip-54`, `clip-75`, …)만 씁니다.
- P1 푸시 전에 새 커밋에서 얼굴, 영상 프레임, 로컬 경로, 비밀 키, 대용량 파일 여부를 점검했습니다(LOG P1). git의 예전 커밋 기록에는 일부 실제 영상 제목과 ID가 남아 있지만, 현재 트리에는 없습니다.

## 저장소 구조

```text
apps/studio-web/          Next.js 16, React 19, Tailwind 4, Canvas 2D: 라이브러리, 카운트 시트, 대형 카드,
                          개인 리포트, 예전 플레이어, 연습 카드, /create 안무 만들기, 로컬 API
packages/shared-domain/   TS 타입과 검증 파서 (kc-sheet-v1, kc-analysis-v3, kc-ids-v1,
                          kc-motion-lib-v1, kc-motion-curation-v1), Routine DSL, 대형, 호모그래피
packages/kc-eval/         자세 라벨, 루틴 평가, 브라우저 기준 안무 비교 (reference/)
packages/kc-gen/          이전 규칙 기반 루틴 생성기, 구절 배치, 8카운트표, 기준 안무 내보내기 (중단)
services/posebench/       Python 3.12 + uv (CUDA): SAM 3D Body + RTMW-x, 뒤바뀜 절단 추적기, 응원 팔 어휘,
                          파트 평가, 바닥 대칭, kc-sheet-v1 내보내기, 학습 기반 생성기
services/analyzer/        Python 3.12 + uv: RTMO 2D 자세, ByteTrack, ID, 바닥, Beat This!, 판정 (kc-analyze)
docs/rebuild/             CONTRACT, PLAN*, BACKLOG, LOG, 코퍼스 메모, 리뷰
docs/screenshots/         UI 캡처 (합성본, 실루엣 또는 영상 숨김; 자리 표시 제목)
```

| 형식 | 담는 내용 | 쓰는 곳 -> 읽는 곳 |
| --- | --- | --- |
| `kc-sheet-v1` | 카운트별 팔 모양(2D `inferL`/`inferR` 표시 포함), 파트 분리(different/canon/mirror), 선택적 줄별 바닥 대형, 단원별 박스, 요약 | `services/posebench/sheet_export.py` -> `studio-web` 카운트 시트 |
| `kc-analysis-v3` | 프레임별 2D 키포인트, 단원, 박자 격자, 바닥 호모그래피, 반박자 판정, 이벤트, 요약 (내보낸 안무는 판정을 `null`로 두어 이 형식을 재사용) | `services/analyzer`, `kc-gen` -> `studio-web`, `kc-eval`, `posebench` (박자·바닥) |
| `kc-ids-v1` | 사람이 수정한 단원 ID(합치기·이름·분리·제외·역할 제외) | `studio-web` -> `services/analyzer` `reapply` |
| `kc-motion-lib-v1` | 추출된 정지 동작, 구절, 전이 | `services/analyzer` `motionlib` -> `kc-gen` |
| `kc-motion-curation-v1` | 동작 조각 승인, 반려, 라벨 수정 | `studio-web` -> `services/analyzer`, `kc-gen` |

## 라이선스

이 저장소의 코드는 [MIT](LICENSE)입니다. 아래 서드파티 라이선스는 2026-12-17에 설치된 패키지 메타데이터와 로컬 서드파티 라이선스 파일을 직접 확인해 적었습니다.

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

CheerSync is a local-first research prototype for beat-level sync coaching in Korean university cheerleading clubs, from a single rehearsal video on your own machine. The current main pipeline (`services/posebench`, Windows 11 + NVIDIA CUDA GPU) combines SAM 3D Body 3D pose with RTMW-x 2D fallback to decode arm shapes into a closed cheer vocabulary, discover parts (unison, different, canon, mirror) and check row-aware floor symmetry, exporting `sheet.json` for the studio web app's count sheet (member report, audience/squad formation card, loop/speed/mirror practice tools). The classic 2D analyzer (`services/analyzer`, measured on macOS Apple Silicon) supplies beat grids, floor calibration, reference comparison and the classic review view. Generation is experimental and split: an offline learned routine writer lives in `services/posebench` (`generate4.py`), while `/create` still runs the older paused rule-based generator (`packages/kc-gen`). Videos, audio, weights and analyses stay outside this repository, and human-judge validation has not been run yet.

</details>
