<div align="center">

<img src="docs/mark.svg" alt="Korean Cheerleading Studio mark" width="68" height="68">

# Korean Cheerleading Studio (`KC-Gen` · `KC-Eval`)

**좋아하는 응원곡을 올리면 그림 클릭만으로 16가지 기본동작 안무를 짜고, 내 연습 영상(.mp4) 위에 뼈대와 교정 가이드를 바로 겹쳐 확인하는 스튜디오.**

[English](README.md) · **한국어 (Korean)**

[![Node Tests](https://img.shields.io/badge/Node%20tests-61%2F61%20passing-10B981)](#현재-검증-상태와-연구-경계)
[![Python Tests](https://img.shields.io/badge/Python%20tests-14%2F14%20passing-10B981)](#현재-검증-상태와-연구-경계)
[![Tracks](https://img.shields.io/badge/tracks-KC--Gen%20%2B%20KC--Eval-2563EB)](#양방향-폐루프-아키텍처)
[![Target](https://img.shields.io/badge/target-UIST%20%2F%20CHI-F43F5E)](#왜-SyncUp을-넘어서야-하는가)
[![License](https://img.shields.io/badge/license-MIT-64748B)](LICENSE)

<br>

<img src="docs/hero-cheer-studio.png" alt="V자 대형으로 45도 하이V 동작을 맞추는 대학 응원단 5명과 관절 각도 아크, 상단 대형 미니맵, 8카운트 타임라인 일러스트" width="940">

<sub><strong>그림으로 안무 창작</strong> (<code>KC-Gen</code>) &rarr; <strong>동작표 배포</strong> (<code>.md</code>) &rarr; <strong>실영상 뼈대 오버레이 코칭</strong> (<code>KC-Eval</code>) — 한국 대학 응원단 신입·안무장 모두 바로 쓸 수 있게 설계했습니다.</sub>

</div>

---

한국 대학 응원(**응원단**)은 반복되는 하체 스텝 루프와 직선·굽힘 팔이 조화된 **16가지 기본동작**(`하이 V`, `T 자세`, `대거`, `브로큰 T`, `활시위`, `K-라인` 등), 그리고 대형에 따른 역할 변환(`다 같이`, `좌우 거울`, `번갈아`, `앞뒤 높낮이`, `파도타기`)으로 구성된 군무입니다.

이 저장소는 두 가지 목표를 함께 추구합니다.
1. **누구나 5초 만에 쓰는 실용 스튜디오:** 처음 접속한 신입 단원도 복잡한 전문 용어 없이 `.mp3` 노래를 올려 안무를 만들고, 내 연습 `.mp4` 영상 위에 17관절 뼈대와 목표 팔 가이드를 겹쳐 보며 연습할 수 있습니다.
2. **HCI 및 응용 AI 연구 (UIST / CHI):** 실제 대학 응원단 영상 4편(`4,747` 단원-프레임)의 기본동작 분포와 전이 패턴으로 생성 어휘를 근거화하고, 파도·대형·가림을 구분하는 설명 가능한 **Beyond-SyncUp** 코칭을 구현·연구합니다.

---

## 누구나 쉽게 쓰는 밝은 스튜디오 (`apps/studio-web`)

어렵고 복잡했던 어두운 DAW 화면을 버리고, 따뜻한 낮 시간 톤(`#F7F8FA` · `#FFFFFF` · 코발트 `#2563EB`)과 그림 카드·쉬운 한국어만으로 구성한 **3단계 안내형 스튜디오**입니다.

<div align="center">

### 1. 안무 만들기 (`#gen`)
<img src="docs/studio-preview.png" alt="상단 4개 핵심 메뉴, 노래·테마 선택 카드 및 MP3 올리기, 앞에서·위에서 전환되는 밝은 응원단 무대, 이 마디 설정 카드, 8카운트 그림 카드 및 16가지 기본동작 그림 선택기 화면" width="940">

<br><br>

### 2. 영상으로 연습 점검 (`#eval`)
<img src="docs/studio-coaching.png" alt="실제 연습 영상 위에 17관절 뼈대와 목표 자세 팔 가이드를 겹쳐 그리는 영상 플레이어, 쉬운 3카드 코칭 요약, 장면 이동 버튼이 포함된 교정 목록, 단원별 색깔 타임라인 화면" width="940">

<sub>로컬 <code>http://127.0.0.1:4173</code>에서 실행 중인 화면을 헤드리스 Chrome으로 캡처한 <code>1440px</code> 실제 스크린샷입니다.</sub>

</div>

<br>

| 스튜디오 주요 기능 | 처음 쓰는 단원 기준 사용 경험 | 핵심 모듈 |
| --- | --- | --- |
| **1단계 · 노래 고르기 & MP3 드롭** | `ELKA 5인 기본`, `파도타기·2열`, `입문 4인 루틴`, `질풍가도 스타일(152 BPM)`, `Returns 스타일(152 BPM)`을 한 번에 불러오거나 **`+ 내 노래(MP3) 올리기`**로 박자·후렴에 맞춘 루틴과 동기 재생을 시작합니다. | [`song-templates.ts`](apps/studio-web/src/song-templates.ts), [`audio-browser.ts`](apps/studio-web/src/audio-browser.ts) |
| **2단계 · 무대에서 확인 (앞/위 전환)** | 복잡한 분할 대신 **앞에서 보기 / 위에서 대형 보기** 중 하나를 크게 띄웁니다. `대거`, `브로큰 T`, `활시위`, `클라스프`의 팔꿈치 굽힘까지 반영된 16포즈 인형이 `0.5x 천천히`·박자 소리에 맞춰 움직입니다. | [`figure.ts`](apps/studio-web/src/figure.ts), [`stage.ts`](apps/studio-web/src/stage.ts) |
| **3단계 · 그림으로 16가지 동작 고르기** | 작은 드롭다운 대신 8개의 그림 카운트 카드를 누르고 아래 **16가지 기본동작 그림 카드**(초보자 한 줄 설명 포함)를 클릭해 동작을 바꿉니다. | [`main.ts`](apps/studio-web/src/main.ts), [`labels.ts`](apps/studio-web/src/labels.ts) |
| **연습 영상 + 실시간 뼈대 오버레이** | 내 `.mp4` 연습 영상과 AI 분석 JSON(`kc-pose-track-v2`)을 올리면 `<video>` 위에 17관절 뼈대, 목표 자세 점선 팔 가이드, **`가림 · 자동 보류`** 배지를 프레임 단위로 겹쳐 그립니다. | [`video-overlay.ts`](apps/studio-web/src/video-overlay.ts), [`practice-demo.ts`](apps/studio-web/src/practice-demo.ts) |

---

## 30초 빠른 실행

**Node.js 22.18+** 환경에서 실행합니다.

```sh
npm ci
npm test
npm run typecheck
npm run serve
```

브라우저에서 **[http://127.0.0.1:4173](http://127.0.0.1:4173)** 에 접속하세요.

1. **안무 만들기 (`1. 안무 만들기`):** **질풍가도 스타일** 또는 내 `.mp3` 음원을 올려 무대를 재생하고, 아래 8개 카운트 중 하나를 눌러 **16가지 그림 동작**으로 수정한 뒤 우측 상단 **동작표 받기 `.md`** 를 누르세요.
2. **영상으로 연습 점검 (`2. 영상으로 연습 점검`):** **예시 연습 결과 보기**를 누르거나, 내 `.mp4` 영상과 `track_cli.py`로 뽑은 `kc-pose-track-v2` JSON(`overlayFrames` 포함)을 올려 **뼈대 겹쳐보기**와 **이 장면 보기 ▶** 를 확인하세요.

---

## 실제 영상 4편 기본동작 마이닝 (`services/cv-extractor/motion_miner.py`)

기존 10가지 직선 팔 포즈만으로는 실제 응원단의 핵심 동작이 빠집니다. 이를 데이터로 확인하기 위해 UNICH·ELKA 영상 4편(8구간, **총 `4,747` 단원-프레임**)을 [`motion_miner.py`](services/cv-extractor/motion_miner.py)로 분석했습니다(원본 영상은 Git 외부 보관).

| 실영상 마이닝 지표 (`4,747` 프레임) | 실측 결과 | 시스템 반영 (`KC-Gen` · `KC-Eval`) |
| --- | --- | --- |
| **팔꿈치 굽힘 동작 비율 (`>= 35°`)** | 전체 **`76.5%`** (ELKA `NeSFp4C3Hf4` 구간 **`94.9%`** / **`93.7%`**) | `대거(dagger)`, `브로큰 T(broken-t)`, `왼·오른 활시위`, `K 왼·오른하이` 6종을 추가하자 팔 관측 프레임 중 **`91.5%`** (`4,264 / 4,659`)가 16포즈로 매칭되었습니다. |
| **실영상 주요 굽힘/비대칭 동작 빈도** | `dagger` **`447`** (전체 4위, ELKA `@3s` 1위 `229`프레임), `bow-arrow-right` **`196`**, `bow-arrow-left` **`145`**, `k-left` **`120`**, `k-right` **`63`**, `broken-t` **`42`** | `POSE_ARM_ANGLES`, `POSE_KINEMATICS`, 스튜디오 16포즈 그림 선택기에 모두 반영했습니다. |
| **실측 상위 동작 전이 쌍** | `dagger <-> clasp` (`117회`), `low-v <-> neutral` (`84회`), `neutral <-> clasp` (`52회`), `dagger <-> bow-arrow-right` (`42회`) | `packages/kc-gen/src/routine.ts`의 **16종 세트 프레이즈**(`CHEER_SET_PHRASES`)에 실측 전이 조합을 직접 넣었습니다. |
| **스냅 속도 & 하체 스탠스 분포** | 빠른 스냅(`>= 12°/f`) **`30.8%`** (`p90 = 37.87°/f`), 홀드(`5.6°/f` 중앙값) **`51.5%`**, 넓은 V-스탠스 **`50.4%`** | `POSE_KINEMATICS`의 스냅 구간 비율 및 하체 동작 모델과 일치합니다. |

---

## 전경 필터링 및 실영상 뼈대 오버레이 (`track_cli.py`, `render_overlay.py`)

어두운 암전 무대에서 단일 프레임 MediaPipe(`cli.py`)는 **`1 / 64` 비트 (`1.6%`)** 에서만 2명 이상을 검출했습니다. 저조도 LAB CLAHE·감마(`0.80`) 보정 + `YOLO11s-Pose` + `ByteTrack`은 이를 **`930 / 968` 프레임 (`96.1%`)** 으로 끌어올렸으며, 이번 **`--min-box-height-ratio 0.55` 전경 높이 필터링 + 16포즈 분류** 적용 결과는 다음과 같습니다.

| 영상 구간 (`120 BPM · 8카운트`) | MediaPipe `>=2명` | 기존 YOLO11s (`>=2명`) | **16포즈 + 전경 필터 (`>=2명`)** | 평균 검출/f (`전 → 후`) | 유지 트랙 | 보류 셀 감소 (`전 → 후`) | 저조도 보정 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `ELKA NeSFp4C3Hf4 @ 3s` | `0 / 8` | `121 / 121` | **`121 / 121`** | `6.26 → 5.21` | `6` | **`36 → 12`** | `true` |
| `ELKA NeSFp4C3Hf4 @ 10.5s` | `0 / 8` | `121 / 121` | **`121 / 121`** | `6.33 → 5.33` | `6` | **`37 → 19`** | `true` |
| `UNICH AA_L3ujlRN4 @ 3s` | `0 / 8` | `121 / 121` | **`121 / 121`** | `5.16 → 4.68` | **`5`** | **`16 → 13`** | `false` |
| `UNICH AA_L3ujlRN4 @ 10.5s` | `0 / 8` | `121 / 121` | **`121 / 121`** | `5.82 → 5.36` | `8` | `28 → 29` | `false` |
| `UNICH Fgrzwi1sR5Q @ 3s` | `1 / 8` | `118 / 121` | **`118 / 121`** | `5.46 → 5.29` | `8` | `23 → 22` | `true` |
| `UNICH Fgrzwi1sR5Q @ 10.5s` | `0 / 8` | `87 / 121` | **`87 / 121`** | `2.17 → 2.13` | **`6`** | **`49 → 37`** | `true` |
| `ELKA j6ErVC36jiM @ 3s` | `0 / 8` | `121 / 121` | **`121 / 121`** | `12.43 → 12.43` | `8` | `20 → 15` | `true` |
| `ELKA j6ErVC36jiM @ 10.5s` | `0 / 8` | `121 / 121` | **`121 / 121`** | `12.26 → 12.26` | `8` | `11 → 5` | `true` |

- **확인된 한계:** 높이 필터링은 ELKA 5인 정면(`NeSFp4C3Hf4 @ 3s` 평균 `5.21`명, 5명 전원 `Dagger` 매칭 + 끝 행인 `HOLD` 보류)과 UNICH 계단(`5`트랙)을 깔끔히 정리했지만, 넓은 무대 풀샷(`j6ErVC36jiM`)에서는 단원과 픽셀 키가 비슷한 뒷줄 밴드 인원이 남아 평균 `12.43`명으로 검출됩니다. 향후 무대 다각형 ROI 필터링이 필요합니다.
- 로컬에서는 [`render_overlay.py`](services/cv-extractor/render_overlay.py)로 뼈대·목표 팔·`HOLD`가 입혀진 `.mp4` 및 핵심 프레임 `.png`도 바로 내보낼 수 있습니다.

---

## 실제 응원곡 음원 분석 (`services/audio-analyzer/cli.py`)

저장소 외부에 보관한 실제 응원곡 55초 발췌본 2곡을 `librosa` + `ffmpeg`로 분석한 결과(`kc-audio-analysis-v1`)입니다.

| 테스트 음원 (`54.994 s` 발췌) | 추정 BPM | 1박 시작 | 마디 구간 · 에너지 | 후렴 모티프 |
| --- | --- | --- | --- | --- |
| **유정석 — 질풍가도** | `152.0 BPM` | `0.348 s` | `Bar 0`: `intro` (`0.000`) &rarr; `Bar 1`: `pre-chorus` (`0.505`, onset `1.000`) &rarr; `Bars 2–7`: `chorus` (`0.883–1.000`) | `Bars 2–7` &rarr; `"M1"` |
| **엠씨더맥스 — Returns** | `152.0 BPM` | `0.557 s` | `Bar 0`: `intro` (`0.090`) &rarr; `Bars 1–2`: `verse` (`0.208 / 0.000`) &rarr; `Bars 3–7`: `chorus` (`0.518–1.000`) | `Bars 3–7` &rarr; `"M1"` |

---

## 왜 `SyncUp`을 넘어서야 하는가

<div align="center">
<img src="docs/beyond-syncup-diagram.png" alt="좌우 미러 동작을 획일 비교해 오경보를 내는 기존 방식(왼쪽)과 역할 정규화, 파도 3요인 분해, 동선 추적, 가림 보류를 수행하는 Beyond-SyncUp 방식(오른쪽) 비교 다이어그램" width="880">
<sub><strong>왼쪽:</strong> 단순 유니슨 비교는 의도된 좌우 미러링을 오류로 오판합니다. <strong>오른쪽:</strong> 역할 정규화, 파도 3요인 분해, 대형 경로·도착 분리, 불확실성 보류.</sub>
</div>

<br>

기존 [SyncUp (2021)](https://arxiv.org/abs/2107.13847)은 파도타기와 대형 변화를 제외했고, 일반 점수 오버레이는 왜 틀렸는지나 가림 오류를 가려주지 못합니다. **KC Studio**는 `Unison`, `Mirror-LR`, `Alternating`, `Level`, `Canon` 역할 평가, 파도 3요인(순서 vs 간격 vs 전체 지연) 분리, 대형 이동 경로·도착 분리, 가림/ID 교환/저신뢰 자동 보류, 리더 의도 허용, 1·2차 시도 교정 비교를 통합합니다.

---

## 양방향 폐루프 아키텍처

<div align="center">
<img src="docs/architecture.svg" alt="16포즈 공유 Motion DSL을 중심으로 Track B KC-Gen, Track A KC-Eval, 사용자 친화형 웹 스튜디오(실영상 뼈대 오버레이 포함)와 오프라인 추출기가 연결된 아키텍처" width="940">
</div>

<br>

```text
korean-cheerleading/
├── apps/
│   └── studio-web/          # 밝은 사용자 친화형 UI: #gen 그림 선택 3단계, #eval <video>+<canvas> 실시간 뼈대 오버레이
├── packages/
│   ├── shared-domain/       # Routine v2 DSL, 16포즈 + POSE_KINEMATICS, 대형·슬롯·스냅, overlayFrames 임포트 계약
│   ├── kc-gen/              # 실영상 전이 반영 16세트 프레이즈 × 6스텝 루프, 음원 기반 생성, 모티프 동기화, 감사, .md 동작표
│   └── kc-eval/             # 역할 정규화 채점, 파도 3요인, 대형 분리, 가림 보류, 리더 의도 허용, 1·2차 비교
├── services/
│   ├── audio-analyzer/      # 오프라인 Python CLI (librosa + ffmpeg): BPM, 8카운트 마디, 에너지, 후렴 M1
│   └── cv-extractor/        # 오프라인 CV 도구: track_cli.py(전경 필터+16포즈), motion_miner.py, render_overlay.py
└── docs/                    # 일러스트, 개념도, 밝은 스튜디오 스크린샷, 아키텍처 SVG 및 로드맵
```

---

## 현재 검증 상태와 연구 경계

실제 연습 영상(`.mp4`), 상용 음원(`.mp3`), 모델 가중치(`.pt`/`.task`)는 모두 저장소 밖 `~/Desktop/KC-local/`에만 둡니다.

| 구분 | 검증 완료 · 오픈 과제 |
| --- | --- |
| **TypeScript 코어 & 웹 스튜디오 (검증 완료)** | **`61 / 61` Node 테스트 통과** (`audio-browser`, `dom-contract`, `studio-modules`, `kc-eval`, `kc-gen`, `shared-domain`), **`tsc --noEmit` 오류 `0`**, **`esbuild` 번들 `208.6kb`**, `1440px` 헤드리스 Chrome 스크린샷(`#gen`, `#eval`) 검증 완료. |
| **오프라인 Python 파이프라인 (검증 완료)** | **`audio-analyzer` Python 테스트 `2 / 2` 통과**, **`cv-extractor` Python 테스트 `12 / 12` 통과** (UNICH·ELKA `4,747` 프레임 실영상 기본동작 마이닝 + 실영상 오버레이 `overlay-elka-NeSFp4C3Hf4.mp4`·`overlay-unich-AA_L3ujlRN4.mp4` 로컬 렌더링 검증). |
| **향후 연구 과제** | <ul><li>브라우저 내장 `audio-browser.ts`의 실음원 수동 박자 대비 정량 오차 평가 및 Python CLI로의 `Beat This!`·`All-In-One` 통합</li><li>풀샷 무대(`j6ErVC36jiM`) 뒷줄 밴드 오검출 제거용 무대 다각형 ROI 필터링, 수기 정답표 대비 16포즈 F1 평가, Tier A 3D(`Multi-HMR`/`GVHMR` + `SAM 2`) 확장</li><li>실제 대학 응원단 선배·후배 대상 `KC-Gen` & `KC-Eval` 현장 사용자 연구 수행</li></ul> |

자세한 로드맵은 [구현 로드맵](docs/roadmap.md)을 참고하세요. [MIT License](LICENSE)로 공개됩니다.
