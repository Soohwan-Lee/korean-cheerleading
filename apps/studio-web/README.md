# `apps/studio-web`

Dark Obsidian Pro Creative Studio integrating **Track B (`KC-Gen`)** 5-track choreography co-creation and **Track A (`KC-Eval`)** Beyond-SyncUp rehearsal coaching in a zero-dependency TypeScript + SVG + Web Audio browser application.

## Run Locally

```sh
npm ci
npm test
npm run typecheck
npm run serve
```

Open **`http://127.0.0.1:4173`** (`#gen` for Choreography Co-Creation, `#eval` for Practice Coaching).

## Implemented Capabilities & Modules

- **Command Bar & Presets (`index.html`, `studio.css`, `src/main.ts`):** Sticky DAW-style transport bar with `ELKA 5인 정면`, `파도·2열 대형`, and `입문 4인 루틴` presets, `Space` / `←` / `→` / `L` / `M` / `O` keyboard shortcuts, global drag-and-drop file detection (audio, `kc-audio-analysis-v1`, `kc-pose-track-v2`, `v1`/`v2` sessions, video), and popover routine settings.
- **In-Browser Audio Engine (`src/audio-browser.ts`):** Decodes `.mp3`/`.wav`/`.m4a` files locally with Web Audio `AudioContext.decodeAudioData`, estimates BPM (`90–175` range) and 8-count beat phase, extracts normalized per-bar RMS energy and onset flux, detects repeated chorus motifs (`M1`), invokes `generateRoutineFromAudio`, and keeps `<audio>` playback synchronized with the playhead (`AudioTransport`). Also imports offline `services/audio-analyzer` `kc-audio-analysis-v1` JSON directly.
- **60fps 2.5D Dual-View Stage (`src/stage-renderer.ts`):** Separates static defs/stage backdrops from dynamic per-frame animation layers:
  - **Audience View (`renderFrontSquadStage`):** Depth-sorted articulated dancers, glowing Volt-Lime pom-poms, `snapEaseOut` arm interpolation (`interpolateArmAngles`), shoulder angle arc indicators, ghost reference overlays on mismatches, and status badges (`불일치` / `보류` / `의도허용` / `대기`).
  - **Top-Down Radar (`renderTopDownStage`):** `8m × 4m` formation minimap with animated transition vectors, collision warning rings, and arrival-drift vectors (`> 0.35 m`).
- **Tab 1 — Co-Creation (`#gen`):** Horizontal multi-bar dock, bar inspector (`section`, `motifId`, `pattern`, `waveDirection`, `formation`, `transitionCounts`) with Motif Sync / Pattern Lock / Formation Lock toggles, 8-count Upper Pose & Lower Step selector grid with per-cell locks, live Feasibility Audit pills, Bar Energy/Onset chart, and Korean `.md` club sheet export.
- **Tab 2 — Coaching (`#eval`):** Reference vs. Team Consensus toggle, `kc-pose-track-v2` CV Track JSON import (`parseCvTrackImport`), synthetic Demo Scenarios 1 & 2, interactive full-routine Sync Strip heatmap, 4-axis KPI cards, Wave 3-Factor diagnosis, formation arrival offset editor, native `<dialog>` cell editor (pose, timing `ms`, confidence, occlusion & ID-switch checkboxes, leader override), Grounded Drill Cards, Retry Diff banner, and reference video sync drawer.

## Verification Files

- `test/audio-browser.test.ts` — verifies synthetic-track tempo recovery, beat/downbeat grids, chorus `M1` motif lock, short-clip rejection, and `AudioTransport` time/beat mapping.
- `test/dom-contract.test.ts` — verifies every DOM ID/selector referenced in `src/main.ts` exists uniquely in `index.html` and `#gen` / `#eval` tab links remain valid.

## Structure

```text
apps/studio-web/
├── index.html               # Semantic Obsidian dark workstation shell + dialogs
├── studio.css               # Pro Studio theme (#090B10 canvas, #CCFF00 accent)
├── src/
│   ├── main.ts              # 3-tier render loop, tabs, shortcuts, file drop, dialogs
│   ├── stage-renderer.ts    # Static/dynamic layered SVG audience stage & top-down radar
│   ├── audio-browser.ts     # Web Audio FFT onset/BPM/bar/motif analyzer + AudioTransport
│   └── metronome.ts         # Web Audio count click synthesizer
└── test/
    ├── audio-browser.test.ts
    └── dom-contract.test.ts
```
