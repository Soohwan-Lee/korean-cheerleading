<img src="docs/mark.svg" width="56" alt="CheerSync 로고">

# CheerSync (치어싱크) — 한국 대학 응원단 싱크 코칭

[English](README.md) · **한국어**

한국 대학 응원단(응원단) 연습 영상을 오프라인으로 분석해 박자 단위 싱크 코칭을 만들고, 같은 분석 데이터에서 뽑은 실제 사람의 동작 조각으로 8카운트 안무를 만들어 보는 로컬 도구입니다. 영상 한 편에서 멤버를 고정(ID)하고, 반박자마다 팔·다리·타이밍·대형을 판정하고, 실제 동작 구절을 곡의 박자에 얹어 새 루틴을 만든 뒤, 만든 루틴(또는 선배 영상)을 기준으로 다시 비교합니다. 영상·음원·모델 가중치는 모두 내 컴퓨터(`KC_MEDIA_ROOT`, 기본 `~/Desktop/KC-local`)에만 있고 저장소에는 들어가지 않습니다.

공개 저장소에는 응원단·학교 이름, 영상 제목, 영상 ID를 싣지 않습니다. 본문에서는 영상을 코퍼스 번호(clip-36, clip-54 …)로 부르고, 스크린샷의 제목은 "샘플 영상 A" 같은 자리 표시로 바꾸거나 가렸습니다. 예전 커밋 기록에는 일부 실제 제목과 ID가 남아 있습니다.

> 상태: 연구용 프로토타입입니다. **영상 분석·코칭·기준 비교가 주력이고, 안무 생성(`/create`)은 실험 단계이며 지금은 중단했습니다**(직접 써 본 결과 아직 쓸 만하지 않다고 판단). 점수는 사람 심사와 비교해 검증한 적이 없고, 생성 결과도 사용자 평가를 받지 않았습니다. 확인한 것과 못 한 것은 아래 [검증된 수치](#검증된-수치)와 [한계](#한계--아직-검증-안-된-것)에 모았습니다.

## 무엇을 할 수 있나요

| 화면 | 하는 일 | 구현 위치 |
| --- | --- | --- |
| `/` 라이브러리 | 분석된 영상 목록(카운트 악보가 있는 영상은 8카운트 색 띠 카드로 먼저, 다른 팀 영상, 기본 동작 튜토리얼 순), 웹에서 영상 올려 분석 시작(진행률·취소·재시작 후 복구) | `apps/studio-web/src/app/page.tsx`, `lib/server/analysis-*.ts` |
| `/analyze/<clipId>` 카운트 악보 | 카운트마다 각 멤버의 팔을 응원 기본 동작(손허리, T, 위·아래 대각 등)으로 읽어 파트 대표 동작과 비교: 8카운트별 색 띠(초록·노랑·주황·빨강), 확인할 동작을 말로 설명, 멤버×카운트 악보, 3D가 안 잡힌 팔은 실루엣(2D)으로 읽고 "추정" 표시 | `components/sheet/*`, `services/posebench` |
| 〃 예전 리뷰 룸(분석 플레이어) | 어두운 영상 중심 화면: 영상 위 스켈레톤·판정 오버레이, 멤버별 한 줄 타임라인(8카운트별 점수 색, 문제 표시), 팀 싱크와 연습할 3가지, 대형 미니맵, 멤버별 상세 | `components/player/*` |
| 〃 ID·역할 확인 | 사람 지정/제외/합치기, "번호가 헷갈린 곳" 알림과 목록, 역할 제외 제안 확인, 바닥 4점 보정 | `IdEditor`, `IdUncertainCard`, `RoleExemptCards`, `FloorCalibLayer` |
| 〃 기준 안무와 비교 | 다른 분석 영상 또는 `/create` 가 내보낸 안무를 기준으로 박자에 맞춰 겹쳐 비교 (그룹 기준 / 기준 안무 전환) | `packages/kc-eval/src/reference`, `ReferenceCard` |
| `/create` 안무 만들기 | 곡 → 박자 격자 → 8카운트별 실제 구절을 시퀀서처럼 배치 → 중립적인 마네킹 인형으로 재생 → 8카운트표(.md)·기준 안무(JSON) 내보내기 | `components/create/*`, `packages/kc-gen` |
| `/create/library` 동작 조각 검수 | 모션 라이브러리의 조각을 승인/반려/라벨 수정 | `motion-curation.json` (로컬) |

<p align="center">
  <img src="docs/screenshots/ui-sheet.png" alt="카운트 악보: 무대 위 멤버별 일치율, 8카운트마다 한 칸인 색 띠, 이번 8카운트에서 확인할 동작, 멤버별·카운트별 팔 모양 악보" width="880"><br>
  <sub>카운트 악보 (영상은 가렸고, 영상 제목은 "샘플 영상 A" 같은 자리 표시로 바꿨습니다)</sub>
</p>

<p align="center">
  <img src="docs/screenshots/ui-player.png" alt="리뷰 룸: 빈 무대 위의 관절 선, 팀 싱크, 번호 붙은 연습할 3가지, 멤버별 한 줄 타임라인" width="880"><br>
  <sub>리뷰 룸 (영상 대신 빈 무대 위 관절 선만 보이는 화면입니다. 실제 영상 화면은 저장소에 싣지 않았고, 영상 제목은 "샘플 영상 A" 같은 자리 표시로 바꿨습니다)</sub>
</p>

<p align="center">
  <img src="docs/screenshots/ui-create.png" alt="안무 만들기: 어두운 무대 위 마네킹, 재생 줄, 파형이 있는 8카운트 시퀀서, 카운트 편집 패널" width="880"><br>
  <sub>안무 만들기: 8카운트마다 실제 구절을 시퀀서처럼 배치하고 마네킹 인형으로 재생합니다. 오른쪽에서 카운트별로 고칠 수 있습니다</sub>
</p>

<p align="center">
  <img src="docs/screenshots/ui-reference.png" alt="기준 안무와 비교: 타임라인의 기준과 다름 레인과 기준 카드" width="880"><br>
  <sub>기준 안무와 비교 (관계없는 영상을 기준으로 고른 경우: "같은 안무로 보기 어려워요 · 맞는 8카운트 9 % (우연 수준 6 %)"라고 알려 줍니다)</sub>
</p>

<p align="center">
  <img src="docs/screenshots/ui-practice-card.png" alt="멤버별 연습 카드: 점수, 순위별 연습 포인트, 나란히 보는 실루엣" width="640">
  <img src="docs/screenshots/ui-phone-practice.png" alt="폰 화면의 연습 카드" width="200"><br>
  <sub>멤버별 연습 카드 (왼쪽: 데스크톱, 오른쪽: 폰 화면). 인쇄하거나 카톡용 글로 복사할 수 있습니다</sub>
</p>

## 빠른 시작

필요한 것: Node.js 22.18+, [uv](https://docs.astral.sh/uv/), `ffmpeg`/`ffprobe`(PATH), Python 3.12(uv가 관리). 분석기는 macOS(Apple Silicon)에서만 개발·측정했습니다. 웹 앱은 Windows 11에서도 테스트·타입 검사·빌드·개발 서버를 돌려 봤고, 분석기는 Windows에서 돌려 본 적이 없습니다.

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

## 생성 파이프라인 (`packages/kc-gen`, 실험 단계 · 중단)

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

아래는 이 저장소의 코드로 실제로 재서 로그에 남긴 값만 적었습니다(따로 적지 않으면 2026-12-13 작업분). "사람 심사와 일치한다"는 뜻이 아닙니다.

| 무엇 | 값 | 출처 (LOG.md 항목) |
| --- | --- | --- |
| 자동 테스트 | Node `npm test` 263개 통과 + 1개 건너뜀(2026-12-15 디자인 개편, Windows 11), Python `pytest` 138개 통과(2026-12-13, 작업 트리). 깨끗한 clone + 빈 `KC_MEDIA_ROOT`에서도 통과했고(당시 Node 258 + 1개 건너뜀, pytest 125 + 1개 건너뜀: 로컬 데이터가 없을 때 건너뜀) 이후 테스트가 늘었습니다 | P1 점검, 디자인 개편 |
| 박자 격자가 동작과 맞는지 (질풍가도 clip-54, 정지점 1332개) | 진짜 격자 R=0.303 (p≈1e-53), 템포 ×0.94/×1.06 격자는 R=0.046/0.022. 틀린 템포의 타이밍 점수는 43.2/39.0점으로 우연 수준(39.3) | A1 + A2 |
| 타이밍 잠금 | 5개 클립에서 박자 단위 R 0.15–0.36, 반박자 단위 R 0.04–0.13. 클립 2개(clip-82, clip-84)는 잠금이 없어 타이밍을 `null` 로 둠 | A1 + A2 |
| 템포 추정 버그 수정 | 박 슬롯이 ~90박마다 미끄러지던 오류를 고쳐 clip-36 156.9, clip-54 157.0, clip-66 165.0 BPM. 선형 적합 뒤 박 잔차 sd 11–17 ms | A1 + A2 |
| ID 유지 개선 (정답 라벨 없음, 대리 지표) | 멤버-프레임 커버리지 clip-54 69.2→86.3 %, clip-66 70.6→79.7 %. 바뀌었을 수 있는 구간은 `events.idUncertain` 로 표시 | A5 |
| 분석 속도 | RTMO-m 포즈 단계 약 7–8 fps (표준), `--quality high`는 약 2 fps (Apple M3 Pro, 다른 작업과 겹쳐 측정) | A4 |
| 코퍼스 분석과 모션 라이브러리 | 24개 클립(공연 19 + 튜토리얼 5)을 모두 분석, 실패 0건. 라이브러리는 동작 198개, 조각 1348개(8카운트 구절 조각 98, 4카운트 구절 조각 121). 1박 창의 상당수는 품질 게이트에서 탈락 | A7 + A7b |
| 생성 결과의 내부 일관성 (질풍가도·Returns, 8명 칼군무, 시드 4개) | 후렴 칸의 100 %가 실제 구절, 연속 반복 0회, 박 도착 오차 중앙값 14.5–17 ms. 한 포즈가 8카운트 중 6개 이상인 "단조" 8카운트는 56–65 %였고 단조 페널티(0.3)로 29–35 %, 8카운트당 서로 다른 포즈 2.4 → 2.8–2.9개. 생성기 출력 키포인트에서 잰 값이며 사람이 보기에 좋다는 뜻은 아님 | W4/W5, G1 |
| 기준 비교의 잡음 바닥 | 기준=자기 자신일 때 "다름"으로 표시되는 반박자 23.1 % → 2.0 % (원인은 개인 vs 기준 합의 비교, 다리만 기준 그룹의 흩어짐을 허용) | W8b |
| 기준 비교가 의도한 것만 잡는지 | 기준의 11~14번째 8카운트 왼팔만 45° 돌리면 그 구간 왼팔 MISS 2 %→76 %, 구간 밖 2 %, 오른팔(대조) 0 %. 21~24번째를 1박 늦추면 22~24번째가 "1박 빠름" | W8, W8b |
| 다른 안무를 기준으로 삼았을 때 | 같은 곡의 다른 응원단 영상 3개와 생성 안무 기준으로 비교한 결과 59–75 %의 반박자가 "다름". 자동 맞춤은 모두 신뢰 기준 미만으로 표시 | W8, W8b |

## 한계 / 아직 검증 안 된 것

- **점수의 타당성**: 사람 심사나 정답 라벨과 비교한 적이 없습니다. 타이밍은 정지점이 박 격자에 통계적으로 잠겼을 때만 채점하는데(위 수치), 15 fps 분석이라 프레임 하나가 67 ms입니다. 한 정지점의 타이밍은 잡음이 커서(원형 sd 약 0.09초) 집계에서만 의미가 있고, 일정한 카메라·오디오 지연은 분리할 수 없어 보정값으로 따로 보고합니다. 반박자("and") 동작은 박에 대한 오차처럼 보입니다.
- **ID 유지**: 정답 라벨이 없고 눈으로 몇 편만 확인했습니다. 교차·가림·무대 위 스태프(크루) 때문에 번호가 바뀌거나 비멤버가 자리를 차지할 수 있습니다. 15명 이상의 밀집 대형, 작고 먼 무용수는 놓칩니다.
- **영상 한 대 기준 이미지 평면 각도**: 카메라 방향과 몸의 회전에 영향을 받고, 요 보정은 어깨너비 휴리스틱입니다. 대형 위치는 **4점 바닥 보정을 해야** 미터 단위이고, 아니면 미니맵은 대략적인 추정입니다.
- **기준 비교**: 라이브러리에 실제로 같은 안무인 영상이 없어서(같은 곡의 다른 응원단 버전뿐), 같은 안무 기준의 일치율은 아직 없습니다. 정수 카운트로만 맞추고, 편곡이 다르면 수동 오프셋이 필요하며, 다리 열이 가장 불안정합니다. 기준 영상의 좌우 반전 옵션은 실제 데이터로 시험하지 못했습니다.
- **생성**: 규칙 기반 구절 배정이고 사용자(안무가·단원) 평가를 받지 않았습니다. 직접 써 본 첫 반응은 "아직 쓸 만하지 않다"였고, 그래서 생성 작업은 멈춘 상태입니다. 라이브러리가 작아서(곡 하나에 서로 다른 구절 11–13개) 구절 대부분이 1–3개 포즈 변화이거나 한 자세를 오래 유지하는 동작이고, 단조 페널티 이후에도 8카운트의 약 30 %가 그렇습니다. 자세 이름은 팔 각도만으로 붙인 자동 라벨이라 틀릴 수 있습니다(검수 화면은 그래서 있습니다).
- **연구 목표**: 이 프로젝트는 UIST/CHI 수준의 HCI 연구를 목표로 하지만, 이 저장소에는 사용자 연구 결과가 없습니다. 위 수치는 시스템 동작 확인이지 연구 성과가 아닙니다.
- **개발 환경**: 분석기는 macOS에서만 돌려 봤습니다(웹 앱은 Windows 11에서도 확인). 영상·음원·가중치는 저장소 밖이며, 곡과 영상의 저작권 처리는 사용자 몫입니다.

## 저장소 구조

```text
apps/studio-web/      Next.js 16 + React 19 + Tailwind 4 (Canvas 2D). /, /analyze, /create, /create/library, 로컬 API
packages/shared-domain/ TS 타입·파서 (kc-analysis-v3, ids, motion-lib, curation), Routine DSL, 대형, 호모그래피
packages/kc-eval/     pose-label 평가, routine 평가, reference/ 기준 비교
packages/kc-gen/      루틴 생성, 구절 배정·실현, 8카운트표, 기준 안무 내보내기
services/analyzer/    Python 3.12 + uv: RTMO · ByteTrack · 식별 · 바닥 · Beat This! · 판정 · 모션 라이브러리 (kc-analyze)
docs/rebuild/         CONTRACT, PLAN, BACKLOG, LOG, 코퍼스 목록, 스택 조사
docs/screenshots/     화면 캡처 (빈 무대 위 관절 선 / 실루엣 / 영상 숨김만, 제목은 자리 표시)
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
