<div align="center">

<img src="docs/mark.svg" alt="Korean Cheerleading Studio mark" width="68" height="68">

# Korean Cheerleading Studio (`KC-Gen` · `KC-Eval`)

**음원 기반 다마디 대학 치어리딩 안무 공동 창작(KC-Gen)과 역할·파도·대형·가림을 구분하는 Beyond-SyncUp 연습 코칭(KC-Eval) 스튜디오.**

[English](README.md) · **한국어 (Korean)**

[![Node Tests](https://img.shields.io/badge/Node%20tests-49%2F49%20passing-10B981)](#현재-검증-상태와-연구-경계)
[![Python Tests](https://img.shields.io/badge/Python%20tests-11%2F11%20passing-10B981)](#현재-검증-상태와-연구-경계)
[![Tracks](https://img.shields.io/badge/tracks-KC--Gen%20%2B%20KC--Eval-13282e)](#양방향-폐루프-아키텍처)
[![Target](https://img.shields.io/badge/target-UIST%20%2F%20CHI-91451d)](#왜-SyncUp을-넘어서야-하는가)
[![License](https://img.shields.io/badge/license-MIT-54645e)](LICENSE)

<br>

<img src="docs/hero-cheer-studio.png" alt="V자 대형으로 45도 하이V 동작을 맞추는 대학 응원단 5명과 관절 각도 아크, 상단 대형 미니맵, 8카운트 타임라인 일러스트" width="940">

<sub><strong>창작</strong> (<code>KC-Gen</code>) &rarr; <strong>전수</strong> (32카운트 역할별 동작표) &rarr; <strong>연습·코칭</strong> (<code>KC-Eval</code>) — 한국 대학 응원단 실전 연습 흐름에 맞춰 설계했습니다.</sub>

</div>

---

한국 대학 응원(**응원단**)은 서구식 아크로바틱 스턴트 치어리딩이나 자유로운 스트릿 댄스와 성격이 다릅니다. 반복되는 하체 스텝 루프와 `45°`/`90°` 기준의 절도 있는 상체 홀드·스냅, 그리고 대형에 따라 달라지는 역할 변환(`Unison`, `Mirror-LR`, `Alternating`, `Level`, 마디 경계를 넘는 `Canon` 파도)이 결합된 **요소 분해형(factorized) 군무 문법**을 따릅니다.

이 저장소는 두 가지 목표를 함께 다룹니다.
1. **동아리 실전 도구:** 선배/안무장이 음원에서 바로 8카운트·32카운트 안무 초안을 잡고 잠금 편집·동작표(.md) 배포까지 빠르게 끝내며, 후배는 거울 대칭·파도·가림 때문에 부당한 감점을 받지 않고 교정 포인트를 파악하도록 돕습니다.
2. **HCI 및 응용 AI 연구 (UIST / CHI):** 부분 잠금 기반 음악 연동 안무 저작(`KC-Gen`), 불확실성 보류를 포함한 설명 가능한 군무 코칭(`KC-Eval`), 그리고 2026 다인 추적·보정 파이프라인(`services/cv-extractor`)을 결합해 연구합니다.

---

## 다크 Pro 스튜디오 (`apps/studio-web`)

Ableton Live · Linear · Figma 스타일의 **Dark Obsidian Pro Studio**(`#090B10` 캔버스, `#CCFF00` Volt-Lime 플레이헤드, 고정폭 DAW 카운터)로 전면 재설계해, 무대 듀얼 뷰와 작업 패널을 한눈에 보고 조작할 수 있습니다.

<div align="center">

### 탭 1 · 안무 창작 워크스페이스 (`#gen`)
<img src="docs/studio-preview.png" alt="상단 DAW 커맨드바, 60fps 정면 2.5D 무대 스포트라이트, 상단 8m x 4m 대형 레이더, 가로 마디 타임라인, BAR 인스펙터, 잠금 토글이 포함된 8카운트 트랙 그리드, 실시간 타당성 감사 화면" width="940">

<br><br>

### 탭 2 · 연습 코칭 & Beyond-SyncUp (`#eval`)
<img src="docs/studio-coaching.png" alt="전체 32카운트 싱크 스트립 히트맵, Beyond-SyncUp 4축 KPI 카드, 마디 평가 그리드, 파도 3요인 드릴 카드 화면" width="940">

<sub>로컬 <code>http://127.0.0.1:4173</code>에서 <code>ELKA 5인 정면</code> 프리셋을 실행해 캡처한 <code>1440px</code> 폭 실제 화면입니다.</sub>

</div>

<br>

| 스튜디오 기능 | `apps/studio-web` 제공 동작 | 핵심 엔진 |
| --- | --- | --- |
| **DAW 커맨드바 · 음원 즉시 드롭** | `.mp3`/`.wav`/`.m4a` 파일을 화면에 드롭(또는 `kc-audio-analysis-v1` JSON 로드)하면 BPM(`90–175`), 8카운트 마디, 에너지, 반복 후렴(`M1`)을 추정해 안무를 생성하고 `<audio>` 재생을 박자에 맞춥니다(`Space`, `←`/`→`, `L`, `M`, `O`). | [`audio-browser.ts`](apps/studio-web/src/audio-browser.ts), [`main.ts`](apps/studio-web/src/main.ts) |
| **60fps 2.5D 무대 & `8m × 4m` 레이더** | 원근 깊이 정렬 단원, 발광 라임 폼폼, `snapEaseOut` 팔 보간, 어깨 각도 아크, 불일치 시 목표 고스트 오버레이, 상단 레이더의 동선 화살표·충돌 경고 링·도착 이탈(`> 0.35 m`) 벡터를 표시합니다. | [`stage-renderer.ts`](apps/studio-web/src/stage-renderer.ts), [`metronome.ts`](apps/studio-web/src/metronome.ts) |
| **5트랙 창작 & 타당성 감사 (`#gen`)** | 프리셋 3종(`ELKA 5인 정면`, `파도·2열 대형`, `입문 4인 루틴`), **12개** 치어 세트 프레이즈 × **6개** 하체 루프, 셀 단위 포즈/스텝 드롭다운·잠금, 모티프 동기화, 마디 에너지 막대, 시야·속도·체력 감사, 한국어 `.md` 동작표 내보내기를 지원합니다. | [`packages/kc-gen/src/routine.ts`](packages/kc-gen/src/routine.ts) |
| **Beyond-SyncUp 코칭 & CV 임포트 (`#eval`)** | 기준 안무/팀 다수 모드 전환, `kc-pose-track-v2` CV JSON 임포트, 32카운트 싱크 스트립 히트맵, 파도 3요인 진단, `<dialog>` 셀 편집기(가림·ID 교환 위험·리더 의도 허용), 근거 기반 드릴 카드, 1차 vs 2차 시도 비교(`Retry Diff`)를 제공합니다. | [`packages/kc-eval/src/routine.ts`](packages/kc-eval/src/routine.ts), [`routine.ts`](packages/shared-domain/src/routine.ts) |

---

## 30초 빠른 실행

**Node.js 22.18+** 환경의 저장소 루트에서 실행합니다.

```sh
npm ci
npm test
npm run typecheck
npm run serve
```

브라우저에서 **[http://127.0.0.1:4173](http://127.0.0.1:4173)** 에 접속한 뒤 아래 세 가지를 바로 확인해 보세요.

1. **음원 드롭 · 프리셋 재생 (`#gen`):** 상단 **음원 드롭 · 선택** 버튼을 누르거나 `.mp3`/`.wav` 파일을 창에 끌어다 놓으면 브라우저가 BPM과 마디·후렴 `[M1]`을 추정해 음원과 동기화된 루틴을 만듭니다(또는 오프라인 Python CLI의 `kc-audio-analysis-v1` JSON 직접 로드 가능).
2. **후렴 모티프 `[M1]` 동기화 편집 (`#gen`):** 하단 마디 타임라인에서 **03 후렴 `M1`**을 누르고 상·하체 동작을 수정·잠금한 뒤 **마디 재생성**을 누르면, 같은 `M1` 후렴 마디의 상체가 함께 동기화되고 대형/패턴 잠금은 유지됩니다.
3. **Beyond-SyncUp 코칭 & 재시도 비교 (`#eval`):** **02 연습 코칭** 탭에서 2마디 `파도타기`의 **전체 박자 +145 ms 지연(순서/간격 정상)** 진단과 3마디 **가림 보류(`보류`)·대형 도착 이탈**을 확인한 뒤, **1차 시도 저장** &rarr; **시나리오 2** (또는 `track_cli.py`가 생성한 `kc-pose-track-v2` JSON 임포트)로 교정 변화를 비교해 보세요.

> **참고:** 초기 실행 시 모든 코칭 패널을 바로 체험할 수 있도록 **합성 시나리오 1**이 켜져 있습니다. 실제 관찰값을 입력하거나 CV JSON을 불러오기 전에 **초기화**를 누르세요.

---

## Track B · 실제 응원곡 음원 분석 및 안무 생성

`services/audio-analyzer/cli.py`는 `librosa` + `ffmpeg`로 음원을 디코딩한 뒤 치어리딩 템포 범위(`90–175 BPM`)로 옥타브를 정규화하고, 8카운트 마디 경계, 마디별 RMS 에너지·percussive onset 밀도, 코사인 자기유사도 행렬(SSM) 기반 반복 후렴(`motifId: "M1"`)을 `kc-audio-analysis-v1` JSON으로 추출해 `generateRoutineFromAudio`에 전달합니다.

저작권을 고려해 저장소 외부(`~/Desktop/KC-local/audio/`)에 둔 실제 응원곡 55초 발췌본 2곡을 대상으로 오프라인 CLI를 실행한 결과입니다.

| 테스트 음원 (55초 발췌) | 추정 BPM | 1박 시작 시각 | 8카운트 마디 구간·에너지 (`services/audio-analyzer/cli.py`) | 후렴 모티프 동기화 |
| --- | --- | --- | --- | --- |
| **유정석 — 질풍가도** (`54.994 s`) | `152.0 BPM` | `0.348 s` | `Bar 0`: `intro` (E `0.000`) &rarr; `Bar 1`: `pre-chorus` (E `0.505`, onset `1.000`) &rarr; `Bars 2–7`: `chorus` (E `0.883–1.000`) | `Bars 2–7` 모두 `motifId: "M1"` 연결 |
| **엠씨더맥스 — Returns** (`54.994 s`) | `152.0 BPM` | `0.557 s` | `Bar 0`: `intro` (E `0.090`) &rarr; `Bars 1–2`: `verse` (E `0.208 / 0.000`) &rarr; `Bars 3–7`: `chorus` (E `0.518–1.000`) | `Bars 3–7` 모두 `motifId: "M1"` 연결 |

- **오프라인 CLI vs 브라우저 엔진 구분:** 위 표의 두 곡 결과는 Python `services/audio-analyzer` (`2/2` 단위 테스트 통과) 실측 출력입니다. 브라우저 내장 `apps/studio-web/src/audio-browser.ts`는 서버 없이 동작하는 경량 Web Audio STFT/저음 킥 가중 추정기이며 합성 트랙 테스트(`128 BPM ±1`, `96/150/172 BPM ±1.5`)는 통과했으나, 실제 라이브 음원에 대한 정량 벤치마크 및 Python CLI로의 `Beat This!` / `All-In-One` 통합은 향후 과제로 남아 있습니다.

---

## Track A · 2026 가림·튐 데이터 보정 및 4편 군무 영상 벤치마크

어두운 대강당 조명의 응원단 영상에서 기존 단일 프레임 검출기(MediaPipe `cli.py`)는 검출 수가 `0–1명`으로 급감하거나 몸통 가림 시 좌우 팔 각도가 180° 뒤집히는 한계가 뚜렷했습니다.

이를 개선한 **2026 Tier B 파이프라인**(`services/cv-extractor/track_cli.py` + `temporal_filter.py`)은 데이터 단에서 다음 처리를 적용해 `kc-pose-track-v2` JSON(`parseCvTrackImport`)을 출력합니다.

- **저조도 무대 대비 정규화:** 프레임 평균 밝기 `mean_luma < 95`일 때 LAB 채널 CLAHE + 감마 `0.80` 보정을 자동 적용합니다.
- **연속 다인 추적:** `YOLO11-Pose` + `ByteTrack`(`imgsz=960`, `conf=0.25`)으로 단원 트랙을 유지하고 X좌표 기준 좌→우 정렬을 적용합니다.
- **해부학 기반·원형 시간 필터:** 어깨-몸통 붕괴 프레임 기각, 실제 치어 스냅을 살리면서 양옆 프레임과 `> 38°` 어긋나는 단발 각도 튐(glitch) 제거, `3프레임 이하` 짧은 유실 구간의 원형 `cos/sin` 보간, 바운딩 박스 `IoU >= 0.30` 교차 시 `idSwitchRisk: true` 태깅, **4프레임 이상 긴 가림에는 추측 대신 `pose: null, occluded: true` 명시적 보류**를 수행합니다.

### UNICH · ELKA 군무 영상 4편 (8개 구간) 비교 실험

저장소 외부에 보관한 4편의 영상에서 동일 조건(`120 BPM`, `8카운트`, 각 `@3s`와 `@10.5s` 구간 — MediaPipe `cli.py`는 8비트 샘플링, `track_cli.py`는 구간당 `121프레임` 전체 추적)으로 비교했습니다.

| 영상 구간 | MediaPipe `cli.py` (`>=2명` 비트) | `YOLO11s-Pose` + `ByteTrack` (`>=2명` 프레임) | 평균 검출 수/프레임 | 유지 트랙 수 | 복구한 튐(glitch) | 단기 보간 (`<=3f`) | 가림 보류 (`>3f`) | `idSwitchRisk` | 저조도 보정 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `AA_L3ujlRN4 @ 3s` | `0 / 8` (`>=1`: `5/8`) | **`121 / 121`** | `5.16` | `5` | `16` | `7` | `16` | `0` | `false` |
| `AA_L3ujlRN4 @ 10.5s` | `0 / 8` (`>=1`: `2/8`) | **`121 / 121`** | `5.82` | `8` | `15` | `5` | `28` | `1` | `false` |
| `Fgrzwi1sR5Q @ 3s` | `1 / 8` (`>=1`: `4/8`) | **`118 / 121`** | `5.46` | `8` | `10` | `3` | `23` | `2` | `true` |
| `Fgrzwi1sR5Q @ 10.5s` | `0 / 8` (`>=1`: `4/8`) | **`87 / 121`** | `2.17` | `7` | `0` | `1` | `49` | `0` | `true` |
| `NeSFp4C3Hf4 @ 3s` | `0 / 8` (`>=1`: `2/8`) | **`121 / 121`** | `6.26` | `7` | `29` | `3` | `36` | `2` | `true` |
| `NeSFp4C3Hf4 @ 10.5s` | `0 / 8` (`>=1`: `4/8`) | **`121 / 121`** | `6.33` | `7` | `26` | `2` | `37` | `0` | `true` |
| `j6ErVC36jiM @ 3s` | `0 / 8` (`>=1`: `5/8`) | **`121 / 121`** | `12.43` | `8` | `35` | `6` | `20` | `3` | `true` |
| `j6ErVC36jiM @ 10.5s` | `0 / 8` (`>=1`: `2/8`) | **`121 / 121`** | `12.26` | `8` | `17` | `3` | `11` | `4` | `true` |
| **4편 합계** | **`1 / 64` 비트 (`1.6%`)** | **`930 / 968` 프레임 (`96.1%`)** | — | — | `148` | `30` | `220` | `12` | — |

- **한계와 다음 과제:** 기존 MediaPipe 기준 **`1.6%`**(`1/64`)였던 2인 이상 동시 검출이 **`96.1%`**(`930/968`프레임, 특히 ELKA 5인 암전 구간 2편은 모두 `121/121`)로 크게 올랐고, 긴 가림 `220`셀을 오경보 대신 `보류`로 분리했습니다. 다만 무대 위 전경 ROI 필터가 아직 없어 배경 밴드·관객 실루엣까지 추가 트랙으로 잡히는 현상(5인 영상에서 `7`트랙, 풀샷에서 평균 `12.43`명 검출)이 관찰되어, 전경 게이팅과 Tier A 3D(`Multi-HMR`/`GVHMR` + `SAM 2`) 확장이 필요합니다.

---

## 왜 `SyncUp`을 넘어서야 하는가

<div align="center">
<img src="docs/beyond-syncup-diagram.png" alt="좌우 미러 동작을 획일 비교해 오경보를 내는 기존 방식(왼쪽)과 역할 정규화, 파도 3요인 분해, 동선 추적, 가림 보류를 수행하는 Beyond-SyncUp 방식(오른쪽) 비교 다이어그램" width="880">
<sub><strong>왼쪽:</strong> 단순 유니슨 비교는 의도된 좌우 미러링을 오류로 오판합니다. <strong>오른쪽:</strong> 역할 정규화, 파도 3요인 분해, 대형 경로·도착 분리, 불확실성 보류.</sub>
</div>

<br>

기존 군무 피드백 시스템인 [SyncUp (2021)](https://arxiv.org/abs/2107.13847)은 순차 파도(canon)와 대형 기반 변형을 제한 사항으로 제외했고, 일반 아이돌 칼군무 점수 오버레이는 가림·대칭·이동 원인을 설명하지 못한 채 단일 퍼센트만 보여줍니다.

| 비교 항목 | SyncUp (2021) | 일반 엔터 칼군무 점수 | **KC Studio (`Beyond-SyncUp`)** |
| --- | --- | --- | --- |
| **역할 대칭** | 유니슨 중심 유사도 | 유니슨·고정 오버레이 | **`Unison`, `Mirror-LR`, `Alternating`, `Level`, `Canon`** 역할 + 마디 간 파도 꼬리(tail)까지 평가 |
| **파도·캐논 오류** | 연구 한계로 제외 | 일반 박자 오차로 감점 | **3요인 분해:** **순서 역전**, **단원 간 간격 편차**, **전체 음악 박자 지연**을 분리 진단 |
| **무대 대형** | 고정 카메라 구도 가정 | 정적 비율 배점 | **이동 경로 안전성**(속도·교차·최적 배정)과 **도착 위치·박자 오차**를 분리 평가 |
| **가림·ID 교환** | 전신 노출 가정 | 점수 왜곡 | **명시적 불확실성 보류** (`occluded`, `idSwitchRisk`, `confidence < 기준치`) — 오경보 방지 |
| **안무장 의도** | 단일 정답 가정 | 불가 | 원클릭 **리더 의도 허용(Override)** + 사유 기록으로 의도된 변형 감점 제외 |
| **교정 루프** | 단일 회차 히트맵 | 단일 숫자 | **근거 기반 드릴 카드** + **1차 vs 2차 시도 비교(Retry Diff)** 로 해결된 문제 추적 |

---

## 양방향 폐루프 아키텍처

<div align="center">
<img src="docs/architecture.svg" alt="공유 Motion DSL을 중심으로 왼쪽 KC-Gen, 오른쪽 KC-Eval, 하단 Dark Pro Studio와 오프라인 CV/Audio 추출기가 연결된 폐루프 아키텍처" width="940">
</div>

<br>

```text
korean-cheerleading/
├── apps/
│   └── studio-web/          # 다크 Pro 스튜디오: 60fps 무대, 8m×4m 레이더, 브라우저 음원 분석, 5트랙 편집, 코칭·CV 임포트
├── packages/
│   ├── shared-domain/       # Bar v1 · Routine v2 DSL, 음원·CV 스키마, 대형 템플릿, 최적 슬롯 배정, 스냅 이징 보간
│   ├── kc-gen/              # 12세트 프레이즈 × 6스텝 루프, 프리셋, 음원 기반 생성, 모티프 동기화, 타당성 감사, .md 동작표
│   └── kc-eval/             # 역할 정규화 채점, 파도 3요인 분해, 대형 경로·도착 분리, 보류, 의도 허용, 시도 간 Diff
├── services/
│   ├── audio-analyzer/      # 오프라인 Python CLI (librosa + ffmpeg): BPM, 8카운트 마디, 에너지, SSM 후렴 M1 -> kc-audio-analysis-v1
│   └── cv-extractor/        # 오프라인 Python CLI: 기준 MediaPipe cli.py & 2026 YOLO11-Pose + ByteTrack track_cli.py -> kc-pose-track-v2
└── docs/                    # 일러스트, 개념 다이어그램, 다크 스튜디오 스크린샷, SVG 아키텍처 및 로드맵
```

---

## 현재 검증 상태와 연구 경계

실제 연습 영상·상용 `.mp3` 음원·모델 가중치(`.pt`/`.task`)는 모두 저장소 밖 `~/Desktop/KC-local/`에만 두며, **검증된 구현 동작**과 **오프라인 실험 수치**, **열린 연구 과제**를 명확히 구분합니다.

| 구분 | 확인된 현재 상태 |
| --- | --- |
| **TypeScript 코어 & 웹 스튜디오 (검증 완료)** | **`49 / 49` Node 단위 테스트 통과** (`node --experimental-strip-types --test`), **`tsc --noEmit` 오류 0**, **`esbuild` 번들(`197.1kb`) 빌드 성공**, `1440px` 헤드리스 Chrome에서 `#gen`/`#eval` 렌더링 검증 완료. |
| **오프라인 Python 서비스 (검증 완료)** | **`audio-analyzer` Python 테스트 `2 / 2` 통과** (`질풍가도`·`Returns` 55초 발췌본 `152.0 BPM`·`M1` 검증). **`cv-extractor` Python 테스트 `9 / 9` 통과** (UNICH·ELKA 4편 8개 구간 비교: MediaPipe `1/64` 비트 vs YOLO11s-Pose `930/968` 프레임 `>=2명` 검출). |
| **향후 연구 및 현장 검증 과제** | <ul><li>브라우저 내장 `audio-browser.ts`의 실제 응원곡 대상 수동 박자 대비 정량 평가 및 Python CLI의 `Beat This!` + `All-In-One` 업그레이드</li><li>무대 전경 ROI 필터링을 통한 관객/밴드 배경 오검출 제거 및 Tier A 3D(`Multi-HMR`/`GVHMR` + `SAM 2`) 확장</li><li>실제 대학 응원단 선배·후배 대상 `KC-Gen` 동작표 이해도 및 다회차 `KC-Eval` 연습 코칭 유저 스터디 수행</li></ul> |

세부 로드맵은 [구현 로드맵 문서](docs/roadmap.md)를 참고하세요. [MIT License](LICENSE)로 배포됩니다.
