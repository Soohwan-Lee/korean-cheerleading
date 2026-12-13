# KC Studio — Korean Cheerleading Studio

**한국어** · [English](#english)

한국 대학 응원단(응원단) 연습 영상을 오프라인으로 분석해 박자 단위 싱크 코칭을 만들고, 같은 분석 데이터에서 뽑은 실제 사람의 동작 조각으로 8카운트 안무를 만들어 보는 로컬 도구입니다. 영상 한 편에서 멤버를 고정(ID)하고, 반박자마다 팔·다리·타이밍·대형을 판정하고, 실제 동작 구절을 곡의 박자에 얹어 새 루틴을 만든 뒤, 만든 루틴(또는 선배 영상)을 기준으로 다시 비교합니다. 영상·음원·모델 가중치는 모두 내 컴퓨터(`KC_MEDIA_ROOT`, 기본 `~/Desktop/KC-local`)에만 있고 저장소에는 들어가지 않습니다.

> 상태: 연구용 프로토타입입니다. 점수는 사람 심사와 비교해 검증한 적이 없고, 생성 결과도 사용자 평가를 받지 않았습니다. 확인한 것과 못 한 것은 아래 [검증된 수치](#검증된-수치)와 [한계](#한계--아직-검증-안-된-것)에 모았습니다.

## 무엇을 할 수 있나요

| 화면 | 하는 일 | 구현 위치 |
| --- | --- | --- |
| `/` 라이브러리 | 분석된 영상 목록, 웹에서 영상 올려 분석 시작(진행률·취소·재시작 후 복구) | `apps/studio-web/src/app/page.tsx`, `lib/server/analysis-*.ts` |
| `/analyze/<clipId>` 분석 플레이어 | 영상 위 스켈레톤·판정 오버레이, 반박자 타임라인, 8카운트별 점수, 연습 포인트, 대형 미니맵, 멤버별 상세 | `components/player/*` |
| 〃 ID·역할 확인 | 사람 지정/제외/합치기, "ID 확인 필요" 구간, 역할 제외 제안 확인, 바닥 4점 보정 | `IdEditor`, `IdUncertainCard`, `RoleExemptCards`, `FloorCalibLayer` |
| 〃 기준 안무와 비교 | 다른 분석 영상 또는 `/create` 가 내보낸 안무를 기준으로 박자에 맞춰 겹쳐 비교 (그룹 기준 / 기준 안무 전환) | `packages/kc-eval/src/reference`, `ReferenceCard` |
| `/create` 안무 만들기 | 곡 → 박자 격자 → 8카운트별 실제 구절 배정 → 실루엣 재생 → 8카운트표(.md)·기준 안무(JSON) 내보내기 | `components/create/*`, `packages/kc-gen` |
| `/create/library` 동작 조각 검수 | 모션 라이브러리의 조각을 승인/반려/라벨 수정 | `motion-curation.json` (로컬) |

<p align="center">
  <img src="docs/screenshots/v3-analyze-demo.png" alt="분석 플레이어: 합성 데모 데이터 위의 스켈레톤, 타임라인, 연습 포인트" width="880"><br>
  <sub>분석 플레이어 (합성 데모 데이터; 실제 영상 화면은 저장소에 싣지 않았습니다)</sub>
</p>

<p align="center">
  <img src="docs/screenshots/v3-create-w4-page.png" alt="안무 만들기: 8카운트별 실제 구절 카드와 원본과 나란히 보는 실루엣" width="880"><br>
  <sub>안무 만들기: 8카운트마다 실제 구절(출처 클립·멤버·시각)을 배정하고, 아래에서 원본 동작과 만든 동작의 실루엣을 나란히 봅니다</sub>
</p>

<p align="center">
  <img src="docs/rebuild/w8-reference-injected-arm.png" alt="기준 안무와 비교: 타임라인의 기준과 다름 레인과 8카운트별 차이" width="880"><br>
  <sub>기준 안무와 비교 (검증용으로 기준의 왼팔을 11~14번째 8카운트에서 45° 돌린 경우: 그 구간만 "왼팔 높이 +36° (더 높음)" 등으로 표시됩니다. 영상은 숨기고 스켈레톤만 캡처)</sub>
</p>

## 빠른 시작

필요한 것: Node.js 22.18+, [uv](https://docs.astral.sh/uv/), `ffmpeg`/`ffprobe`(PATH), Python 3.12(uv가 관리). macOS(Apple Silicon)에서 개발·측정했습니다. Windows는 경로·환경변수를 OS 중립으로 썼지만 돌려 본 적이 없습니다.

```sh
npm install                                  # 저장소 루트: 웹 + 패키지 (npm workspaces)
cd services/analyzer && uv sync && cd ../..  # 분석기 (rtmlib, onnxruntime, trackers, beat-this, torch ...)
npm run dev                                  # http://127.0.0.1:4173
```

**폰이나 다른 기기에서 보기 (선택, 주의).** 기본값은 이 컴퓨터에서만 열리는 `127.0.0.1`입니다. 같은 Wi-Fi의 폰에서 연습 카드를 보려면 `npm run dev -- --hostname 0.0.0.0`으로 열고 폰에서 `http://<이 컴퓨터의 IP>:4173`에 접속하세요. **이렇게 열면 같은 네트워크의 누구나 이 컴퓨터의 연습 영상 전체를 보고, 영상을 올리고, 번호·역할 설정을 바꿀 수 있습니다(로그인이 없습니다).** 집이나 동아리방의 믿을 수 있는 네트워크에서만, 필요한 시간 동안만 쓰고 끄세요. 카페·학교 공용 Wi-Fi에서는 쓰지 마세요.

영상 분석은 둘 중 하나로 합니다.

```sh
# 1) 웹: 라이브러리 화면의 "영상 분석하기"에서 영상을 올리거나 고르기 (내부적으로 아래 CLI를 실행, 한 번에 하나씩 순서대로)
# 2) CLI
cd services/analyzer
uv run kc-analyze video ~/Desktop/KC-local/samples/clip.mp4 --clip-id my-clip --title "내 영상" [--members 5]
```

결과는 `$KC_MEDIA_ROOT/library/<clipId>/analysis.json` 에 쌓이고 라이브러리에 나타납니다. `/create` 는 분석된 영상들로 `uv run kc-analyze motionlib` 을 한 번 돌려 만든 모션 라이브러리(`$KC_MEDIA_ROOT/motion-library.json`)가 있어야 실제 구절로 안무를 만듭니다(없으면 화면에 그렇다고 알립니다). 곡 파일(`.mp3/.wav`)은 `/create` 에서 올리면 분석기가 박자 격자를 만듭니다. 환경변수: `KC_MEDIA_ROOT`, `KC_ANALYZER_DIR`, `KC_UV`, `KC_FFMPEG`, `KC_FFPROBE`. CLI 옵션 전체는 [`services/analyzer/README.md`](services/analyzer/README.md).

테스트: `npm test`(Node), `cd services/analyzer && uv run pytest -q`, `npm run typecheck`, `npm run build`.

## 시스템 구조

```mermaid
flowchart LR
  V["연습·공연 영상"] --> AN["services/analyzer<br/>kc-analyze"]
  S["곡 mp3 / wav"] --> AN
  AN --> J[("analysis.json<br/>kc-analysis-v3")]
  AN --> ML[("motion-library.json<br/>kc-motion-lib-v1")]
  J --> LIB["/ 라이브러리"]
  J --> PL["/analyze 플레이어"]
  ML --> GEN["packages/kc-gen<br/>구절 배정 · 실현"]
  AN -->|"박자 격자"| GEN
  GEN --> CR["/create"]
  RV["/create/library 검수"] -.->|"motion-curation.json"| ML
  CR --> SH["8카운트표 .md"]
  CR --> RJ["기준 안무 JSON<br/>kc-analysis-v3"]
  RJ --> CMP["packages/kc-eval/reference<br/>기준 비교"]
  J --> CMP
  CMP --> PL
```

웹은 분석기를 직접 import 하지 않습니다. 둘 사이의 약속은 JSON 파일 형식뿐입니다([데이터 계약](#데이터-계약)).

## 분석 파이프라인 (`services/analyzer`)

```mermaid
flowchart LR
  A["1 ingest<br/>ffprobe · audio.wav"] --> B["2 beats<br/>Beat This! final0<br/>BPM · 8카운트 · 구간"]
  A --> C["3 pose<br/>RTMO COCO-17<br/>onnxruntime"]
  C --> D["4a track<br/>ByteTrack"]
  D --> E["4b identity<br/>slot 배정 · 이어붙이기<br/>idConfidence · ids.json"]
  E --> F["5 floor<br/>4점 호모그래피 또는 auto-feet"]
  E --> G["6 judge<br/>패턴 · 정지점 · 판정 · 이벤트"]
  B --> G
  F --> G
  G --> H["7 writer<br/>analysis.json"]
  C -.-> I[("poses.raw.json 캐시")]
  D -.-> I
```

- **판정 단위는 반박자(half-beat) 창**입니다. 팔·다리는 이미지 평면 관절 각도(Savitzky–Golay 평활, 어깨너비 기반 요 보정, 신뢰도 가중)를 같은 동작을 하는 다른 멤버들의 원형 평균(leave-one-out)과 비교하고, 팔은 손목이 멈춘 홀드 구간에서만 비교합니다. 임계값은 팔 10/20/35°, 다리 7/12/20°, 타이밍 0.03/0.06/0.10초, 위치 0.15/0.30/0.45 m, 점수는 100/80/50/0점이며 팀 점수는 팔·다리·타이밍·대형의 평균입니다.
- **패턴 자동 감지**: 유니즌, 좌우 거울, 카논/웨이브(시간차를 빼고 판정), 레벨(무릎 등 높이 차이는 다리 면제), 대형 전환(동선만 판정). 두 명 미만이 비교 가능하면 그 창은 판정에서 제외합니다.
- **타이밍은 비트 잠금이 통계적으로 확인될 때만** 채점합니다(Rayleigh p<0.01, R≥0.10, 정지점 30개 이상). 아니면 `null` 이고 이유를 태그로 남깁니다.
- **기권(abstain)**: 가림, 낮은 신뢰도, 역할 제외는 점수 대신 기권으로 표시합니다. 역할 제외는 자동 "제안"이고 사람이 확인해야 반영됩니다.
- 오디오 트랙이 없는 영상은 동작에서 추정한 템포를 쓰고 타이밍을 채점하지 않습니다(`--audio`/`--bpm` 지정 권장).

## 생성 파이프라인 (`packages/kc-gen`)

```mermaid
flowchart LR
  CO["코퍼스 영상<br/>manifest.json"] -->|"kc-analyze batch"| AJ[("analysis.json 여러 편")]
  AJ -->|"kc-analyze motionlib"| MLB["motion-library.json<br/>홀드 + 다리 분류 + 8·4카운트 구절"]
  CUR["motion-curation.json<br/>사람 검수"] -.-> MLB
  SONG["곡 + 박자 격자"] --> PLAN["planPhrases<br/>8카운트마다 구절 배정"]
  MLB --> PLAN
  PLAN --> REAL["realizeRoutine<br/>박에 맞춰 시간 정렬<br/>실제 키포인트 재생"]
  REAL --> SIL["실루엣 · 원본과 나란히"]
  REAL --> SHEET["8카운트표 .md"]
  REAL --> REF["기준 안무 JSON"]
```

- 모션 라이브러리는 분석된 영상에서 **박 단위 홀드, 다리 분류(서기·넓게·스텝·무릎·웅크림·들기), 8·4카운트 구절**을 잘라 모은 것입니다. 신뢰할 수 없는 구간(ID 확신 낮음, 역할 제외 멤버)은 제외합니다.
- 생성기는 **규칙 기반**입니다(학습 모델 아님): 에너지·반복 규칙으로 8카운트마다 실제 구절을 고르고, 후렴은 앞 후렴을 의도적으로 반복하며, 좌우 반전·고정·다른 후보를 카드에서 바꿀 수 있습니다. 칸을 직접 고치면 그 8카운트는 "직접 편집"으로 바뀝니다.

## 기준 안무와 비교 (`packages/kc-eval/src/reference`)

그룹 기준(같은 영상 속 다른 멤버)은 "팀 안에서의 차이"를, 기준 안무 모드는 "정해진 안무와의 차이"를 봅니다. 두 클립의 카운트 격자를 정수 카운트로 맞추고(자동 추정 + 수동 오프셋), 멤버마다 반박자 창에서 기준과 같은 팔·다리 각도와 정지점 타이밍을 비교합니다. 자동 맞춤이 우연 수준을 확실히 넘지 못하면 "같은 안무로 보기 어려워요"라고 알립니다. 8카운트별로 "왼팔 높이 −25°", "1박 빠름", "0.09초 늦음" 같은 요약을 만들고, 타임라인에 "기준과 다름" 레인을 그립니다. 계산은 브라우저에서 하며 `analysis.json` 을 바꾸지 않습니다.

## 데이터 계약

| 이름 | 무엇 | 만드는 곳 → 읽는 곳 | 문서 / 파서 |
| --- | --- | --- | --- |
| `kc-analysis-v3` | 영상 한 편의 프레임별 키포인트, 멤버, 박 격자, 반박자 판정, 이벤트, 요약. 생성 안무의 기준 JSON도 같은 형식(판정은 `null`) | analyzer, `kc-gen` → studio-web, `kc-eval` | [CONTRACT.md](docs/rebuild/CONTRACT.md), `packages/shared-domain/src/analysis-v3.ts` |
| `kc-ids-v1` | 사람이 고친 멤버 ID(합치기·이름·분리·제외) | studio-web → analyzer `reapply` | CONTRACT.md |
| `kc-motion-lib-v1` | 실제 동작 라이브러리(홀드·구절·전이) | analyzer `motionlib` → `kc-gen` | CONTRACT.md, `motion-lib.ts` |
| `kc-motion-curation-v1` | 동작 조각 승인/반려/라벨 수정 | studio-web → analyzer, `kc-gen` | CONTRACT.md, `motion-curation.ts` |

분석 작업 큐 API(`/api/analysis/*`, `/api/library/*`)도 CONTRACT.md 에 있습니다. 개발 과정의 결정·수치·실패는 [`docs/rebuild/LOG.md`](docs/rebuild/LOG.md), 남은 일은 [`BACKLOG.md`](docs/rebuild/BACKLOG.md) 입니다.

## 검증된 수치

아래는 이 저장소의 코드로 실제로 재서 로그에 남긴 값만 적었습니다(날짜는 모두 2026-12-13 작업분). "사람 심사와 일치한다"는 뜻이 아닙니다.

| 무엇 | 값 | 출처 (LOG.md 항목) |
| --- | --- | --- |
| 자동 테스트 | Node `npm test` 259개(1개는 로컬 동작 라이브러리가 없으면 건너뜀), Python `pytest` 126개(로컬 코퍼스가 없으면 125개 + 1개 건너뜀) 통과. 2026-12-13, 깨끗한 clone + 빈 `KC_MEDIA_ROOT`에서 다시 실행 | — |
| 박자 격자가 동작과 맞는지 (질풍가도 `85lm83M1ydM`, 정지점 1332개) | 진짜 격자 R=0.303 (p≈1e-53), 템포 ×0.94/×1.06 격자는 R=0.046/0.022. 틀린 템포의 타이밍 점수는 43.2/39.0점으로 우연 수준(39.3) | A1 + A2 |
| 타이밍 잠금 | 5개 클립에서 박자 단위 R 0.15–0.36, 반박자 단위 R 0.04–0.13. 클립 2개(`AA_L3ujlRN4`, `j6ErVC36jiM`)는 잠금이 없어 타이밍을 `null` 로 둠 | A1 + A2 |
| 템포 추정 버그 수정 | 박 슬롯이 ~90박마다 미끄러지던 오류를 고쳐 `UJlXXOm4xeg` 156.9, `85lm83M1ydM` 157.0, `C9er8zlV03g` 165.0 BPM. 선형 적합 뒤 박 잔차 sd 11–17 ms | A1 + A2 |
| ID 유지 개선 (정답 라벨 없음, 대리 지표) | 멤버-프레임 커버리지 `85lm83M1ydM` 69.2→86.3 %, `C9er8zlV03g` 70.6→79.7 %. 바뀌었을 수 있는 구간은 `events.idUncertain` 로 표시 | A5 |
| 분석 속도 | RTMO-m 포즈 단계 약 7–8 fps (표준), `--quality high`는 약 2 fps (Apple M3 Pro, 다른 작업과 겹쳐 측정) | A4 |
| 모션 라이브러리 | 9개 클립에서 동작 137개, 조각 940개, 전이 94개. 8카운트 구절 후보 131개 중 라이브러리 8카운트 조각 54개(7개 클립에서). 1박 창의 약 66 %는 품질 게이트에서 탈락 | A8 + A8b |
| 생성 결과의 내부 일관성 (질풍가도, 17개 8카운트) | 후렴 칸의 100 %가 실제 구절, 박 도착 오차 중앙값 14.5 ms (p90 29.5 ms), 발 미끄러짐 0.113 m/s (홀드 단위 기준선 0.207), 연속 반복 0회. 생성기 출력 키포인트에서 잰 값이며 사람이 보기에 좋다는 뜻은 아님 | W4/W5 re-base |
| 기준 비교의 잡음 바닥 | 기준=자기 자신일 때 "다름"으로 표시되는 반박자 23.1 % → 2.0 % (원인은 개인 vs 기준 합의 비교, 다리만 기준 그룹의 흩어짐을 허용) | W8b |
| 기준 비교가 의도한 것만 잡는지 | 기준의 11~14번째 8카운트 왼팔만 45° 돌리면 그 구간 왼팔 MISS 2 %→76 %, 구간 밖 2 %, 오른팔(대조) 0 %. 21~24번째를 1박 늦추면 22~24번째가 "1박 빠름" | W8, W8b |
| 다른 안무를 기준으로 삼았을 때 | 같은 곡 다른 학교 영상 3개와 생성 안무 기준으로 비교한 결과 59–75 %의 반박자가 "다름". 자동 맞춤은 모두 신뢰 기준 미만으로 표시 | W8, W8b |

## 한계 / 아직 검증 안 된 것

- **점수의 타당성**: 사람 심사나 정답 라벨과 비교한 적이 없습니다. 타이밍은 정지점이 박 격자에 통계적으로 잠겼을 때만 채점하는데(위 수치), 15 fps 분석이라 프레임 하나가 67 ms입니다. 한 정지점의 타이밍은 잡음이 커서(원형 sd 약 0.09초) 집계에서만 의미가 있고, 일정한 카메라·오디오 지연은 분리할 수 없어 보정값으로 따로 보고합니다. 반박자("and") 동작은 박에 대한 오차처럼 보입니다.
- **ID 유지**: 정답 라벨이 없고 눈으로 몇 편만 확인했습니다. 교차·가림·무대 위 스태프(크루) 때문에 번호가 바뀌거나 비멤버가 자리를 차지할 수 있습니다. 15명 이상의 밀집 대형, 작고 먼 무용수는 놓칩니다.
- **영상 한 대 기준 이미지 평면 각도**: 카메라 방향과 몸의 회전에 영향을 받고, 요 보정은 어깨너비 휴리스틱입니다. 대형 위치는 **4점 바닥 보정을 해야** 미터 단위이고, 아니면 미니맵은 대략적인 추정입니다.
- **기준 비교**: 라이브러리에 실제로 같은 안무인 영상이 없어서(같은 곡 다른 학교 버전뿐), 같은 안무 기준의 일치율은 아직 없습니다. 정수 카운트로만 맞추고, 편곡이 다르면 수동 오프셋이 필요하며, 다리 열이 가장 불안정합니다. 기준 영상의 좌우 반전 옵션은 실제 데이터로 시험하지 못했습니다.
- **생성**: 규칙 기반 구절 배정이고 사용자(안무가·단원) 평가를 받지 않았습니다. 라이브러리가 작아서(곡 하나에 서로 다른 구절 10–12개) 구절 대부분이 1–3개 포즈 변화이거나 한 자세를 오래 유지하는 동작입니다. 자세 이름은 팔 각도만으로 붙인 자동 라벨이라 틀릴 수 있습니다(검수 화면은 그래서 있습니다).
- **연구 목표**: 이 프로젝트는 UIST/CHI 수준의 HCI 연구를 목표로 하지만, 이 저장소에는 사용자 연구 결과가 없습니다. 위 수치는 시스템 동작 확인이지 연구 성과가 아닙니다.
- **개발 환경**: macOS에서만 돌려 봤습니다. 영상·음원·가중치는 저장소 밖이며, 곡과 영상의 저작권 처리는 사용자 몫입니다.

## 저장소 구조

```text
apps/studio-web/      Next.js 16 + React 19 + Tailwind 4 (Canvas 2D). /, /analyze, /create, /create/library, 로컬 API
packages/shared-domain/ TS 타입·파서 (kc-analysis-v3, ids, motion-lib, curation), Routine DSL, 대형, 호모그래피
packages/kc-eval/     pose-label 평가, routine 평가, reference/ 기준 비교
packages/kc-gen/      루틴 생성, 구절 배정·실현, 8카운트표, 기준 안무 내보내기
services/analyzer/    Python 3.12 + uv: RTMO · ByteTrack · 식별 · 바닥 · Beat This! · 판정 · 모션 라이브러리 (kc-analyze)
docs/rebuild/         CONTRACT, PLAN, BACKLOG, LOG, 코퍼스 목록, 스택 조사
docs/screenshots/     v3 화면 (합성 데모 / 실루엣 / 영상 숨김 캡처만)
```


## 라이선스와 서드파티

이 저장소의 코드는 [MIT](LICENSE) 입니다. 아래는 2026-12-13에 설치된 패키지의 메타데이터에서 확인한 값입니다(모델 가중치는 별도입니다).

| 구성 요소 | 용도 | 라이선스 |
| --- | --- | --- |
| `rtmlib` 0.0.16 | RTMO 포즈 추론 코드 | Apache-2.0 |
| RTMO 가중치 (`download.openmmlab.com`의 mmpose 배포본, `body7` 학습) | 포즈 모델 | `rtmlib`는 가중치 라이선스를 적지 않음. **상업적 이용 전 mmpose/원 데이터셋 조건 확인 필요** |
| `beat-this` 1.1.0 (JKU) | 박·다운비트 추정 코드 | MIT |
| Beat This! 체크포인트 `final0` | 박 추정 모델 | 설치된 패키지 설명에 체크포인트 라이선스가 따로 적혀 있지 않음. **확인 필요** |
| `trackers` 2.7.1 (Roboflow) / `supervision` 0.33.2 | ByteTrack / 보조 | Apache-2.0 / MIT |
| `onnxruntime` 1.32.0, `torch` 2.15.0, `numpy` 2.5.5 | 추론·수치 | MIT / 복합(Apache-2.0·BSD 등) / BSD-3-Clause 등 |
| Next.js 16.5.1, React 19.3.1, Tailwind 4.3.5 | 웹 | MIT |
| Pretendard 1.3.9 | 글꼴 | OFL-1.1 |

---

<a id="english"></a>

# English

**KC Studio** is a local-first toolkit for Korean university cheerleading clubs (응원단). It (1) analyses a rehearsal video offline into a persistent-member, half-beat-level coaching report (`kc-analysis-v3`), (2) mines real human motion phrases from analysed videos and uses them to build 8-count routines on a song's beat grid, and (3) compares a clip against a reference choreography (another analysed clip or an exported generated routine). Videos, audio and model weights stay on your machine (`KC_MEDIA_ROOT`, default `~/Desktop/KC-local`), never in the repository.

> Status: research prototype. Scores have not been validated against human judges and generated routines have not been user-tested. See "Verified numbers" and "Limits" below; the full evidence trail is in [`docs/rebuild/LOG.md`](docs/rebuild/LOG.md).

**Quick start** (Node.js 22.18+, [uv](https://docs.astral.sh/uv/), `ffmpeg`/`ffprobe` on `PATH`; developed on macOS / Apple Silicon only):

```sh
npm install
cd services/analyzer && uv sync && cd ../..
npm run dev                      # http://127.0.0.1:4173
# analyse a video: upload it on the library page, or (phone preview on the same Wi-Fi: `npm run dev -- --hostname 0.0.0.0`,
# which exposes every local video and the upload/edit endpoints to that network with no login - trusted networks only)
cd services/analyzer && uv run kc-analyze video clip.mp4 --clip-id my-clip --title "My clip"
```

**Architecture.** The three diagrams above (system, analyzer pipeline, generation pipeline) are the same in both languages. `services/analyzer` (Python: RTMO via `rtmlib`, ByteTrack via `trackers`, identity stitching with `idConfidence`, floor homography, Beat This! beats, judgement, motion-library builder) writes JSON; `apps/studio-web` (Next.js, Canvas 2D) and the TypeScript packages read it. The only coupling is the file formats in [`docs/rebuild/CONTRACT.md`](docs/rebuild/CONTRACT.md): `kc-analysis-v3`, `kc-ids-v1`, `kc-motion-lib-v1`, `kc-motion-curation-v1`.

**How judging works.** Half-beat windows; arm/leg image-plane segment angles compared with a leave-one-out circular mean of the other members doing the same move (arms only at holds); thresholds arm 10/20/35 deg, leg 7/12/20 deg, timing 0.03/0.06/0.10 s, position 0.15/0.30/0.45 m; points 100/80/50/0. Patterns (unison, mirror, canon/wave, level, transition) are detected and handled; timing is graded only when stop points are statistically locked to the beat grid; occlusion / low confidence / role-exempt members abstain.

**Verified numbers** (all from `docs/rebuild/LOG.md`, 2026-12-13; they show the system behaves as designed, not that it agrees with human judges): tests 259 (Node; 1 skipped without a local motion library) + 126 (pytest; 125 + 1 skipped without the local corpus) pass, re-run 2026-12-13 from a clean clone with an empty `KC_MEDIA_ROOT`; on the 질풍가도 clip `85lm83M1ydM` the true beat grid has R=0.303 versus 0.046 / 0.022 for grids at x0.94 / x1.06 tempo; ID coverage 69.2 -> 86.3 % there (proxy metric, no ground truth); motion library from 9 clips = 137 moves, 940 snippets; generated 질풍가도 chorus is 100 % real-phrase cells with median beat-arrival error 14.5 ms (internal consistency only); reference-mode self-comparison noise 23.1 % -> 2.0 % of half-beats flagged; an injected 45 deg left-arm edit raises left-arm MISS from 2 % to 76 % in the edited bars only (right arm 0 %).

**Limits.** No human-judge validation; 15 fps analysis (67 ms per frame, per-stop timing noisy); identity stitching has no ground-truth labels and can swap or adopt non-members; image-plane angles depend on camera view; formation distances are metric only after a 4-point floor calibration; no clip in the library shares a choreography with another, so reference comparison has no true same-choreography agreement number yet; generation is rule-based, the library is small, and phrase labels are automatic; no user study exists, so UIST/CHI-level claims are a goal, not a result.

**Licenses.** Repository code: MIT. Dependencies (from installed package metadata): rtmlib Apache-2.0, beat-this MIT, trackers Apache-2.0, supervision MIT, onnxruntime MIT, Next.js / React / Tailwind MIT, Pretendard OFL-1.1. **Not stated in the packages and to be checked before commercial use:** the license of the RTMO weights (OpenMMLab mmpose release trained on body7) and of the Beat This! `final0` checkpoint.
