# `apps/studio-web`

응원안무 스튜디오 — a warm, daylight, zero-dependency TypeScript + SVG + Canvas + Web Audio web app for Korean university cheerleading clubs. It combines **Track B (`KC-Gen`)** choreography creation and **Track A (`KC-Eval`)** practice-video coaching. All on-screen copy is plain Korean, written so a first-year member can follow it without a tutorial.

## Run Locally

```sh
npm ci
npm test
npm run typecheck
npm run serve
```

Open **`http://127.0.0.1:4173`**. `#gen` opens **1. 안무 만들기** and `#eval` opens **2. 영상으로 연습 점검**.

## What Is Implemented

- **Top bar:** brand, two mode tabs (`#gen` / `#eval`), **동작표 받기 (.md)** (`exportRoutineSheet`), and a **더보기** menu with 세션 저장 (v2 JSON), 세션 열기 (v1/v2 JSON), and the 인원·속도·마디 수 설정 dialog.
- **1. 안무 만들기 (`#gen`):**
  - Song strip: ELKA 5인 기본, 파도타기·2열, and 입문 4인 루틴 (from `ROUTINE_PRESETS`). It also has two built-in 152 BPM song-structure templates, 질풍가도 스타일 and Returns 스타일 (`src/song-templates.ts`). These are hand-written bar-energy profiles passed to `generateRoutineFromAudio`, so no audio files are bundled. You can also upload your own song: MP3/WAV is analyzed in the browser (`audio-browser.ts`) and plays in sync, or you can load a `kc-audio-analysis-v1` JSON.
  - Single focal stage with a **앞에서 보기 / 위에서 대형 보기** toggle (`src/stage.ts`). It draws articulated SVG figures (`src/figure.ts`) with bent elbows, bouncing legs, pom-poms, and shadows. Arms snap to each pose within that pose's `snapWindowFraction`. The transport offers play, a slider, prev/next, 0.5x speed, and a metronome click.
  - **이 마디 설정** card: formation, team pattern, wave direction, transition counts, **이 마디 새로 짜기** (`regenerateRoutineBar` with per-count locks), and a plain-Korean safety pill.
  - Picture editor: bar chips (plus an energy curve when a song is loaded), 8 count cards, a 16-pose picture picker with `POSE_KINEMATICS` hints, step chips, **이 카운트 잠금**, and **후렴 전체 함께 바꾸기** (motif sync).
- **2. 영상으로 연습 점검 (`#eval`):**
  - `src/video-overlay.ts` layers a real `<video>` with a pixel-synced `<canvas>`. It draws COCO-17 skeletons from `kc-pose-track-v2` `overlayFrames`, upper-arm angle arcs, green/coral match colouring, dotted green target arms, and amber **가림 · 자동 보류** badges. Controls: 뼈대 보기, 목표 자세 겹치기, 0.5x 느리게, and **1카운트 맞추기**, which re-anchors count 1 to the current video time.
  - **예시 연습 결과 보기** (`src/practice-demo.ts`) runs a deterministic synthetic rehearsal with synthetic skeleton frames. It is labelled as an example on screen.
  - Coaching summary: three metric cards, **지금 고치면 좋은 점** drill cards with **이 장면 보기 ▶** seek, and **1차 연습 기록 · 다시 비교** (`compareRoutineReports`).
  - **단원별 연습 타임라인** with 팀 다수와 비교 / 기준 안무와 비교 switching. Clicking a cell opens a `<dialog>` for pose, timing, occlusion, ID switch, and leader-intent override.
- Global drag-and-drop accepts audio, video, `kc-audio-analysis-v1`, `kc-pose-track-v2`, and v1/v2 session JSON.

## Structure

```text
apps/studio-web/
├── index.html            # Daylight shell, dialogs, hidden file inputs
├── studio.css            # Warm daylight theme (#F7F8FA canvas, 18px cards)
├── src/
│   ├── main.ts           # State, rendering, playback clocks, files, dialogs
│   ├── figure.ts         # Articulated cheer figure joints + SVG
│   ├── stage.ts          # Front stage & top formation SVG markup
│   ├── video-overlay.ts  # <video> + <canvas> skeleton overlay
│   ├── practice-demo.ts  # Example rehearsal + synthetic COCO frames
│   ├── song-templates.ts # Built-in 152 BPM energy profiles
│   ├── labels.ts         # Plain-Korean on-screen copy
│   ├── audio-browser.ts  # In-browser beat/section analysis + AudioTransport
│   └── metronome.ts      # Count click
└── test/
    ├── audio-browser.test.ts
    ├── studio-modules.test.ts
    └── dom-contract.test.ts
```

Claim hygiene: the built-in song templates and the example rehearsal are synthetic illustrations, not measured data.
