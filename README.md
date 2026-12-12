<div align="center">

<img src="docs/mark.svg" alt="Korean Cheerleading Studio mark" width="68" height="68">

# Korean Cheerleading Studio (`KC-Gen` · `KC-Eval`)

**Upload a fight song to co-create 16-pose university cheer routines visually — then overlay live skeleton coaching directly onto your rehearsal video.**

**English** · [한국어 (Korean)](README.ko.md)

[![Node Tests](https://img.shields.io/badge/Node%20tests-61%2F61%20passing-10B981)](#honest-status--verification)
[![Python Tests](https://img.shields.io/badge/Python%20tests-14%2F14%20passing-10B981)](#honest-status--verification)
[![Tracks](https://img.shields.io/badge/tracks-KC--Gen%20%2B%20KC--Eval-2563EB)](#closed-loop-dual-track-architecture)
[![Target](https://img.shields.io/badge/target-UIST%20%2F%20CHI-F43F5E)](#why-cheerleading-needs-beyond-syncup)
[![License](https://img.shields.io/badge/license-MIT-64748B)](LICENSE)

<br>

<img src="docs/hero-cheer-studio.png" alt="Editorial illustration of a 5-member Korean university cheerleading squad in a V-formation executing 45-degree High-V poses with skeletal angle arcs, top-down minimap, and 8-count timeline" width="940">

<sub><strong>Create Visually</strong> (<code>KC-Gen</code>) &rarr; <strong>Print Role Sheets</strong> (<code>.md</code>) &rarr; <strong>Overlay &amp; Coach Real Rehearsal Videos</strong> (<code>KC-Eval</code>) — built for Korean university cheerleading clubs (응원단).</sub>

</div>

---

Korean university cheerleading (**응원단**) follows a **geometrically crisp, role-synchronized group grammar**: cyclic lower-body footwork loops, canonical straight- and bent-elbow upper holds (`High-V`, `T`, `Dagger`, `Broken-T`, `Bow & Arrow`, `K-Line`) with sharp ease-out snaps, and formation-driven role transforms (`Unison`, `Mirror-LR`, `Alternating`, `Level`, and cross-bar `Canon` waves).

This repository pursues two aligned goals:
1. **Practical, Effortless Club Studio:** Help choreographers go from an `.mp3` song or template to a clickable visual 8-count routine and printable `.md` club sheet in seconds — and overlay live 17-joint coaching skeletons straight onto rehearsal `.mp4` videos without false alarms on occlusions or waves.
2. **HCI & Applied AI Research (UIST / CHI):** Empirically ground cheerleading motion synthesis (`motion_miner.py` across 4 real university clips) and study **Beyond-SyncUp** coaching that separates role intention, wave order vs. global timing offset, formation paths, and uncertainty abstention.

---

## Friendly Daylight Studio (`apps/studio-web`)

Built for **zero learning curve** on a clean light canvas (`#F7F8FA` / `#FFFFFF` / Cobalt `#2563EB`) with plain Korean copy, guided steps, and zero research jargon on screen.

<div align="center">

### 1. Create Choreography Visually (`#gen`)
<img src="docs/studio-preview.png" alt="Bright consumer-friendly KC Studio #gen view showing the 4-item header, preset and MP3 upload strip, single focal cheerleader stage with front/top toggle, bar setup card, 8 visual count cards, and 16-pose illustrated picture picker" width="940">

<br><br>

### 2. Coach Directly on Rehearsal Video (`#eval`)
<img src="docs/studio-coaching.png" alt="Bright KC Studio #eval view featuring the layered video + canvas skeleton overlay workspace, plain-Korean 3-card coaching summary, jump-to-scene drill cards, and clickable member timeline" width="940">

<sub>Actual headless Chrome captures (<code>1440px</code>) of <code>apps/studio-web</code> serving locally at <code>http://127.0.0.1:4173</code>.</sub>

</div>

<br>

| Studio Workspace Feature | Designed for First-Time Club Members | Implementation |
| --- | --- | --- |
| **Step 1 · Song Strip & MP3 Drop** | Click `ELKA 5인 기본`, `파도타기·2열`, `입문 4인 루틴`, `질풍가도 스타일` (`152 BPM`), `Returns 스타일` (`152 BPM`), or drop any `.mp3`/`.wav` file for instant browser beat detection and synced `<audio>` playback. | [`song-templates.ts`](apps/studio-web/src/song-templates.ts), [`audio-browser.ts`](apps/studio-web/src/audio-browser.ts) |
| **Step 2 · Focal Stage + Bar Controls** | Toggle **`앞에서 보기`** / **`위에서 대형 보기`** cleanly without split clutter. Articulated cheerleaders render all **16 basic poses** (including bent elbows on `Dagger`, `Broken-T`, `Bow & Arrow`, `Clasp`) with `0.5×` slow motion and click audio. | [`figure.ts`](apps/studio-web/src/figure.ts), [`stage.ts`](apps/studio-web/src/stage.ts) |
| **Step 3 · Visual 16-Pose Picture Picker** | Click any of the **8 visual count cards**, then pick a new posture from the **16 illustrated pose cards** with 1-line beginner hints, lower footwork chips, and lock toggles — no cramped text dropdowns. | [`main.ts`](apps/studio-web/src/main.ts), [`labels.ts`](apps/studio-web/src/labels.ts) |
| **Video Mode · Live `<video>+<canvas>` Overlay** | Drop an `.mp4` rehearsal video + `kc-pose-track-v2` JSON to draw color-coded 17-joint COCO skeletons, dotted green target arms on mismatches, and amber `가림 · 자동 보류` badges synced directly over the video frame. | [`video-overlay.ts`](apps/studio-web/src/video-overlay.ts), [`practice-demo.ts`](apps/studio-web/src/practice-demo.ts) |

---

## 30-Second Quickstart

Requires **Node.js 22.18+**. From the repository root:

```sh
npm ci
npm test
npm run typecheck
npm run serve
```

Open **[http://127.0.0.1:4173](http://127.0.0.1:4173)** and try:

1. **Create a routine (`1. 안무 만들기`):** Click **질풍가도 스타일** (or drop your own `.mp3`), watch the articulated front/top stage with **0.5×** slow playback, click any count card, and swap poses using the **16-pose picture grid**. Export a printable Korean club sheet with **동작표 받기 `.md`**.
2. **Inspect real-video coaching (`2. 영상으로 연습 점검`):** Click **예시 연습 결과 보기** to preview the skeleton overlay, wave/occlusion diagnosis, and **`이 장면 보기 ▶`** seek cards — or load a local `.mp4` + `track_cli.py` `kc-pose-track-v2` JSON (with `overlayFrames`) and click **1카운트 맞추기**.

---

## Real-Video Basic-Motion Mining (`services/cv-extractor/motion_miner.py`)

Why did we expand from 10 straight-arm poses to **16 articulated poses**? We ran [`motion_miner.py`](services/cv-extractor/motion_miner.py) with `YOLO11s-Pose` + `ByteTrack` + foreground height gating across **4 real UNICH & ELKA university cheerleading clips** (`8` windows, **`4,747` tracked dancer-frames**, videos kept strictly outside git):

| Empirical Finding Across 4 Real Clips (`4,747` Frames) | Measured Value | How It Informed `KC-Gen` & `KC-Eval` |
| --- | --- | --- |
| **Bent-Elbow Cheer Shapes (`>= 35°` elbow angle)** | **`76.5%`** overall (`94.9%` / `93.7%` on ELKA `NeSFp4C3Hf4`) | Straight-arm templates miss most real choreography; adding `dagger`, `broken-t`, `bow-arrow-left/right`, and `k-left/right` brought 16-pose frame match coverage to **`91.5%`** (`4,264 / 4,659` arm-observed frames). |
| **Most Frequent Bent-Elbow Basic Poses** | `dagger` **`447`** (#4 overall, #1 on ELKA `@3s` with `229` frames), `bow-arrow-right` **`196`**, `bow-arrow-left` **`145`**, `k-left` **`120`**, `k-right` **`63`**, `broken-t` **`42`** | Included directly in `POSE_ARM_ANGLES`, `POSE_KINEMATICS`, and the visual 16-pose picture picker. |
| **Top Empirical Pose Transitions** | `dagger <-> clasp` (`117×`), `low-v <-> neutral` (`84×`), `neutral <-> clasp` (`52×`), `dagger <-> bow-arrow-right` (`42×`) | Grounded **16 set-phrases** in `packages/kc-gen/src/routine.ts` (`CHEER_SET_PHRASES`), pairing `dagger`/`clasp`/`bow-arrow`/`k-line`/`broken-t` with straight-arm hits. |
| **Snap vs. Hold Velocity Split** | **`30.8%`** fast snap frames (`>= 12°/f`, `p90 = 37.87°/f`), **`51.5%`** steady hold (`< 6°/f`, median `5.6°/f`), **`50.4%`** wide stance (`>= 1.55×` hip width) | Validates the quick snap-to-crisp-hold motion envelope and V-stance stage modeling in `POSE_KINEMATICS`. |

---

## Real-Video Foreground Gating & Skeleton Overlay (`track_cli.py`, `render_overlay.py`)

Stock single-frame detectors collapse on dark auditorium footage: baseline MediaPipe `cli.py` detected `>= 2` people in only **`1 / 64` sampled beats (`1.6%`)**. Pairing LAB CLAHE dark-stage enhancement (`gamma 0.80`) with `YOLO11s-Pose` + `ByteTrack` raised `>= 2` dancer detections to **`930 / 968` frames (`96.1%`)** across the 8 windows, and adding `--min-box-height-ratio 0.55` foreground gating + the 16-pose vocabulary further sharpened stage tracking:

| Clip Window (`120 BPM · 8 Counts`) | MediaPipe `>=2` Beats | Un-gated YOLO11s (`>=2` f) | **16-Pose + FG Gating (`>=2` f)** | Mean Det/f (`Before → After`) | Tracked IDs | Abstained Cells (`Before → After`) | Dark Boost |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `ELKA NeSFp4C3Hf4 @ 3s` | `0 / 8` | `121 / 121` | **`121 / 121`** | `6.26 → 5.21` | `6` | **`36 → 12`** | `true` |
| `ELKA NeSFp4C3Hf4 @ 10.5s` | `0 / 8` | `121 / 121` | **`121 / 121`** | `6.33 → 5.33` | `6` | **`37 → 19`** | `true` |
| `UNICH AA_L3ujlRN4 @ 3s` | `0 / 8` | `121 / 121` | **`121 / 121`** | `5.16 → 4.68` | **`5`** | **`16 → 13`** | `false` |
| `UNICH AA_L3ujlRN4 @ 10.5s` | `0 / 8` | `121 / 121` | **`121 / 121`** | `5.82 → 5.36` | `8` | `28 → 29` | `false` |
| `UNICH Fgrzwi1sR5Q @ 3s` | `1 / 8` | `118 / 121` | **`118 / 121`** | `5.46 → 5.29` | `8` | `23 → 22` | `true` |
| `UNICH Fgrzwi1sR5Q @ 10.5s` | `0 / 8` | `87 / 121` | **`87 / 121`** | `2.17 → 2.13` | **`6`** | **`49 → 37`** | `true` |
| `ELKA j6ErVC36jiM @ 3s` | `0 / 8` | `121 / 121` | **`121 / 121`** | `12.43 → 12.43` | `8` | `20 → 15` | `true` |
| `ELKA j6ErVC36jiM @ 10.5s` | `0 / 8` | `121 / 121` | **`121 / 121`** | `12.26 → 12.26` | `8` | `11 → 5` | `true` |

- **Observed Limitation:** Height gating filters distant upper/lower silhouettes cleanly on mid-frame shots (`ELKA 5인` drops to `5.21` mean detections and detects all 5 dancers cleanly as `Dagger` in rendered overlay checks), whereas on wide full-stage shots (`j6ErVC36jiM`) back-row band members have similar pixel height to dancers (`12.43`), still requiring spatial stage ROI polygon filtering in future work.

---

## Real Cheer Song Analysis (`services/audio-analyzer/cli.py`)

Offline tests on two 55-second cheer anthem excerpts (stored outside git under `~/Desktop/KC-local/audio/`) verify BPM normalization, 8-count bar slicing, and SSM Chorus motif grouping (`kc-audio-analysis-v1`):

| Test Track (`54.994 s` Excerpt) | Estimated BPM | Beat 1 Offset | Section & Energy Breakdown (`cli.py`) | Chorus Motif Lock |
| --- | --- | --- | --- | --- |
| **유정석 — 질풍가도** | `152.0 BPM` | `0.348 s` | `Bar 0`: `intro` (`0.000`) &rarr; `Bar 1`: `pre-chorus` (`0.505`, onset `1.000`) &rarr; `Bars 2–7`: `chorus` (`0.883–1.000`) | `Bars 2–7` &rarr; `"M1"` |
| **엠씨더맥스 — Returns** | `152.0 BPM` | `0.557 s` | `Bar 0`: `intro` (`0.090`) &rarr; `Bars 1–2`: `verse` (`0.208 / 0.000`) &rarr; `Bars 3–7`: `chorus` (`0.518–1.000`) | `Bars 3–7` &rarr; `"M1"` |

---

## Why Cheerleading Needs "Beyond SyncUp"

<div align="center">
<img src="docs/beyond-syncup-diagram.png" alt="Split concept diagram contrasting rigid unison grid false alarms on mirrored dancers against role-aware mirror arcs, domino wave ripples, formation paths, and frosted-glass occlusion abstention" width="880">
<sub><strong>Left:</strong> Unison-only comparisons falsely penalize intentional left-right mirroring. <strong>Right:</strong> Role-aware normalization, wave ripple decomposition, formation path tracking, and uncertainty abstention.</sub>
</div>

<br>

Prior group-dance feedback systems such as [SyncUp (2021)](https://arxiv.org/abs/2107.13847) explicitly excluded waves and formation-driven role differences, while entertainment sync percentages hide root causes and corrupt scores when lighting drops or arms cross. **KC Studio** evaluates **`Unison`, `Mirror-LR`, `Alternating`, `Level`, and cross-bar `Canon`**, decomposes waves into **Order vs. Spacing vs. Global Music Offset**, separates **Formation Path Safety** from **Arrival Error**, abstains transparently on occluded/swapped segments (`occluded`, `idSwitchRisk`, low confidence), supports **Leader Intent Overrides**, and compares **Attempt 1 vs. Attempt 2**.

---

## Closed-Loop Dual-Track Architecture

<div align="center">
<img src="docs/architecture.svg" alt="KC Studio dual-track closed-loop architecture connecting 16-pose Shared Motion DSL, Track B KC-Gen, Track A KC-Eval, Consumer-Friendly Studio UI with Video Overlay, and Offline CV/Audio Extractors" width="940">
</div>

<br>

```text
korean-cheerleading/
├── apps/
│   └── studio-web/          # Daylight consumer UI: #gen 3-step visual studio, #eval <video>+<canvas> skeleton overlay, 16-pose cards
├── packages/
│   ├── shared-domain/       # Routine v2 DSL, 16 poses + POSE_KINEMATICS, formations, assignFormationSlots, snapEaseOut, overlayFrames
│   ├── kc-gen/              # 16 real-motion set-phrases × 6 loops, presets, generateRoutineFromAudio, motif sync, audit, .md sheets
│   └── kc-eval/             # Role-normalized scorer, wave 3-factor, formation path/arrival, abstention, overrides, retry diff
├── services/
│   ├── audio-analyzer/      # Offline Python CLI (librosa + ffmpeg): BPM, 8-count bars, energy, SSM chorus -> kc-audio-analysis-v1
│   └── cv-extractor/        # Offline Python CV suite: cli.py, track_cli.py (YOLO11+ByteTrack+FG gating), motion_miner.py, render_overlay.py
└── docs/                    # Editorial illustrations, consumer studio screenshots, SVG architecture & roadmap
```

---

## Honest Status & Verification

All `.mp4` videos, `.mp3` songs, and `.pt`/`.task` model weights stay strictly outside git under `~/Desktop/KC-local/`:

| Category | Verified Status |
| --- | --- |
| **TypeScript Core & Friendly Studio (Verified Locally)** | **`61 / 61` Node tests passing** (`audio-browser`, `dom-contract`, `studio-modules`, `kc-eval`, `kc-gen`, `shared-domain`), **`tsc --noEmit` `0` errors**, **`esbuild` bundle `208.6kb`**, headless Chrome screenshots verified at `1440px` width on `#gen` & `#eval`. |
| **Offline Python Audio & CV Pipelines (Verified Locally)** | **`2 / 2`** `services/audio-analyzer` unit tests + **`12 / 12`** `services/cv-extractor` unit tests passing (`4,747`-frame 4-clip motion mining + rendered `overlay-elka-NeSFp4C3Hf4.mp4` & `overlay-unich-AA_L3ujlRN4.mp4` verified locally). |
| **Open Research & Validation Work** | <ul><li>Benchmarking in-browser `audio-browser.ts` accuracy against manual beat ground truth on noisy live stadium audio, and upgrading Python CLI with `Beat This!` + `All-In-One`.</li><li>Adding spatial stage ROI polygon filtering for wide-shot back-row bands (`j6ErVC36jiM`), measuring 16-pose classification F1 against human frame annotations, and adding Tier A 3D (`Multi-HMR`/`GVHMR` + `SAM 2`).</li><li>Running choreographer generation usability tests (`KC-Gen`) and club rehearsal coaching evaluations (`KC-Eval`) with UNICH / ELKA squads.</li></ul> |

See [the implementation roadmap](docs/roadmap.md) for phased milestones. Released under the [MIT License](LICENSE).
