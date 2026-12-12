<div align="center">

<img src="docs/mark.svg" alt="Korean Cheerleading Studio mark" width="68" height="68">

# Korean Cheerleading Studio (`KC-Gen` · `KC-Eval`)

**Audio-driven multi-bar choreography co-creation and Beyond-SyncUp rehearsal coaching for Korean university cheerleading squads.**

**English** · [한국어 (Korean)](README.ko.md)

[![Node Tests](https://img.shields.io/badge/Node%20tests-49%2F49%20passing-10B981)](#honest-status--verification)
[![Python Tests](https://img.shields.io/badge/Python%20tests-11%2F11%20passing-10B981)](#honest-status--verification)
[![Tracks](https://img.shields.io/badge/tracks-KC--Gen%20%2B%20KC--Eval-13282e)](#closed-loop-dual-track-architecture)
[![Target](https://img.shields.io/badge/target-UIST%20%2F%20CHI-91451d)](#why-cheerleading-needs-beyond-syncup)
[![License](https://img.shields.io/badge/license-MIT-54645e)](LICENSE)

<br>

<img src="docs/hero-cheer-studio.png" alt="Editorial illustration of a 5-member Korean university cheerleading squad in a V-formation executing 45-degree High-V poses with skeletal angle arcs, top-down minimap, and 8-count timeline" width="940">

<sub><strong>Create</strong> (<code>KC-Gen</code>) &rarr; <strong>Teach</strong> (32-count role sheets) &rarr; <strong>Practice &amp; Coach</strong> (<code>KC-Eval</code>) — built for Korean university cheerleading clubs (응원단).</sub>

</div>

---

Korean university cheerleading (**응원단**) is neither Western acrobatic stunt cheerleading nor free-form street dance. It is a **geometrically crisp, role-synchronized group art** structured around a **factorized compositional grammar**: cyclic lower-body footwork loops, canonical `45°`/`90°` upper-body holds with rapid ease-out snaps, and formation-driven role transformations (`Unison`, `Mirror-LR`, `Alternating`, `Level`, and cross-bar `Canon` waves).

This repository serves two aligned goals:
1. **Practical Club Tools:** Help cheerleading directors go from music selection to lockable multi-bar routines and printable role-specific 8-count sheets — and help juniors review rehearsal videos without false penalties on mirror symmetry, waves, or occlusions.
2. **HCI & Applied AI Research (UIST / CHI):** Investigate structured, lockable music-driven choreography authoring (`KC-Gen`) alongside transparent **Beyond-SyncUp** group coaching (`KC-Eval`) backed by uncertainty-aware CV tracking (`services/cv-extractor`).

---

## Live Dark Pro Studio (`apps/studio-web`)

Rebuilt from scratch in a dark **Obsidian Pro Creative Studio** layout (`#090B10` canvas, `#CCFF00` Volt-Lime active playhead, tabular monospace DAW counters), keeping both the dual-viewport stage and the active workspace visible without scrolling cliffs.

<div align="center">

### Tab 1 · Choreography Co-Creation (`#gen`)
<img src="docs/studio-preview.png" alt="Live screenshot of KC Studio Tab 1 showing the sticky DAW command bar, 60fps dark spotlight stage, top-down 8m x 4m radar minimap, horizontal bar dock, Bar Inspector, 8-count track editor with per-cell locks, and live feasibility audit" width="940">

<br><br>

### Tab 2 · Practice Coaching & Beyond-SyncUp (`#eval`)
<img src="docs/studio-coaching.png" alt="Live screenshot of KC Studio Tab 2 showing the full 32-count sync strip heatmap, 4-axis Beyond-SyncUp KPI cards, Bar evaluation grid, and Wave 3-factor drill card" width="940">

<sub>Actual headless Chrome screenshots (<code>1440px</code> width) of <code>apps/studio-web</code> serving locally on <code>http://127.0.0.1:4173</code> with the <code>ELKA 5인 정면</code> preset.</sub>

</div>

<br>

| Workspace Capability | What It Does in `apps/studio-web` | Core Implementation |
| --- | --- | --- |
| **DAW Command Bar & Direct Audio Drop** | Drop `.mp3`/`.wav`/`.m4a` files anywhere (or load `kc-audio-analysis-v1` JSON) to estimate BPM (`90–175`), 8-count bars, RMS energy, and repeated chorus motifs (`M1`), generate choreography, and sync `<audio>` playback (`Space`, `←`/`→`, `L`, `M`, `O`). | [`audio-browser.ts`](apps/studio-web/src/audio-browser.ts), [`main.ts`](apps/studio-web/src/main.ts) |
| **60fps 2.5D Stage & `8m × 4m` Radar** | Renders depth-sorted articulated dancers with glowing Volt-Lime pom-poms, `snapEaseOut` arm interpolation, shoulder angle arcs, mismatch ghost overlays, animated radar motion paths, collision rings, and arrival-drift vectors (`> 0.35 m`). | [`stage-renderer.ts`](apps/studio-web/src/stage-renderer.ts), [`metronome.ts`](apps/studio-web/src/metronome.ts) |
| **5-Track Co-Creation & Feasibility Audit (`#gen`)** | Presets (`ELKA 5인 정면`, `파도·2열 대형`, `입문 4인 루틴`), **12** cheer set-phrases × **6** lower loops, inline pose/step dropdowns with per-cell locks, Motif Sync, bar energy chart, live sightline/speed/stamina audit, and Markdown club sheets. | [`packages/kc-gen/src/routine.ts`](packages/kc-gen/src/routine.ts) |
| **Beyond-SyncUp Coaching & CV Import (`#eval`)** | Reference vs. Team Consensus modes, `kc-pose-track-v2` CV JSON import, interactive 32-count sync strip heatmap, Wave 3-Factor diagnosis, native `<dialog>` cell editor (occlusion, ID-switch risk, leader override), Drill Cards, and Attempt 1 &rarr; 2 Retry Diff. | [`packages/kc-eval/src/routine.ts`](packages/kc-eval/src/routine.ts), [`routine.ts`](packages/shared-domain/src/routine.ts) |

---

## 30-Second Quickstart

Requires **Node.js 22.18+**. From the repository root:

```sh
npm ci
npm test
npm run typecheck
npm run serve
```

Open **[http://127.0.0.1:4173](http://127.0.0.1:4173)** (`#gen` for authoring, `#eval` for coaching) and explore three workflows:

1. **Generate from your own fight song or presets:** Click **음원 드롭 · 선택** (or drag an `.mp3`/`.wav` file onto the window) to auto-detect BPM, 8-count bars, and Chorus `[M1]` motifs with synced playback — or test the offline Python CLI output (`kc-audio-analysis-v1`) on real Korean cheer tracks.
2. **Edit & lock with Chorus Motif Sync (`#gen`):** Click **03 후렴 `M1`** in the horizontal bar dock, swap or lock specific upper/lower counts, toggle **패턴 잠금 / 대형 잠금**, and click **마디 재생성** — watch linked `[M1]` chorus bars stay synchronized while formations and roles stay protected.
3. **Inspect Beyond-SyncUp Coaching & CV Tracking (`#eval`):** Notice how Bar 2 (`파도타기`) separates a **+145 ms global music offset** from wave order and spacing, while Bar 3 surfaces an **occluded cell safely held (`보류`)** and a **formation arrival drift** on the radar. Click **1차 시도 저장**, load **시나리오 2** (or import `kc-pose-track-v2` JSON from `services/cv-extractor/track_cli.py`), and inspect the **Retry Diff**.

> **Note:** Initial startup loads labeled synthetic coaching observations (`시나리오 1`) so diagnostic charts can be inspected right away. Click **초기화** before entering real practice data or importing CV JSON.

---

## Track B · Music-Driven Generation & Real Cheer Song Runs

`services/audio-analyzer/cli.py` decodes full rehearsal songs via `librosa` + `ffmpeg`, normalizes tempo into the cheerleading metric band (`90–175 BPM`), aligns 8-count downbeat bars, computes per-bar RMS energy & percussive onset density, and labels repeated high-energy chorus bars via chroma + MFCC self-similarity matrices into `kc-audio-analysis-v1` JSON for `generateRoutineFromAudio`.

We tested the offline Python CLI locally on two 55-second cheer anthem excerpts (audio files kept strictly outside git under `~/Desktop/KC-local/audio/`):

| Test Track (55 s Excerpt) | Estimated BPM | Detected Start | 8-Count Bars & Sections (`services/audio-analyzer/cli.py`) | Chorus Motif Grouping |
| --- | --- | --- | --- | --- |
| **유정석 — 질풍가도** (`54.994 s`) | `152.0 BPM` | `0.348 s` | `Bar 0`: `intro` (E `0.000`) &rarr; `Bar 1`: `pre-chorus` (E `0.505`, onset `1.000`) &rarr; `Bars 2–7`: `chorus` (E `0.883–1.000`) | `Bars 2–7` locked to `motifId: "M1"` |
| **엠씨더맥스 — Returns** (`54.994 s`) | `152.0 BPM` | `0.557 s` | `Bar 0`: `intro` (E `0.090`) &rarr; `Bars 1–2`: `verse` (E `0.208 / 0.000`) &rarr; `Bars 3–7`: `chorus` (E `0.518–1.000`) | `Bars 3–7` locked to `motifId: "M1"` |

- **Offline vs. In-Browser Engine:** The Python `services/audio-analyzer` tests above used `librosa` + `ffmpeg` directly (`2/2` Python tests passing). In the browser (`apps/studio-web/src/audio-browser.ts`), a dependency-free Web Audio STFT/onset estimator handles local audio files without a server — verified on synthetic kick+hat tracks (`128 BPM` within `±1`, `96 / 150 / 172 BPM` within `±1.5`, zero octave errors). Quantitative accuracy of the browser heuristic on noisy stadium recordings and `Beat This!` / `All-In-One` neural replacement remain open research items.

---

## Track A · 2026 Occlusion/Glitch Recovery & 4-Clip CV Benchmark

Single-frame detectors like stock MediaPipe frequently collapse to `0–1` detections under dark auditorium stage lighting, silhouettes, or multi-dancer crossings, and flip left/right arms during partial torso occlusions.

Our upgraded **2026 Tier B pipeline** (`services/cv-extractor/track_cli.py` + `temporal_filter.py`) addresses these failure modes at the data level before emitting `kc-pose-track-v2` JSON (`parseCvTrackImport` in `apps/studio-web`):

- **Dark-Stage Luminance Normalization:** Automatically triggers LAB-channel CLAHE + gamma `0.80` lift on low-light stage frames (`mean_luma < 95`).
- **Persistent Tracking:** Runs `YOLO11-Pose` + `ByteTrack` (`imgsz=960`, `conf=0.25`) ordered left-to-right across the window.
- **Anatomical & Circular Temporal Filter:** Rejects collapsed shoulder/torso triangles, catches single-frame circular glitches (`> 38°` jump vs. neighbor agreement so legitimate sharp cheer snaps are preserved), interpolates short `<= 3` frame gaps via circular `cos/sin`, flags intersecting dancer bounding boxes (`IoU >= 0.30`) with `idSwitchRisk: true`, and **abstains cleanly** (`pose: null, occluded: true`) on extended gaps `> 3` frames instead of hallucinating.

### Head-to-Head Benchmark Across 4 University Cheerleading Clips

Run locally (`120 BPM`, `8 counts` = 121 frames per `track_cli.py` window vs. 8 sampled beats for MediaPipe `cli.py`, clips kept outside git):

| Clip Window | MediaPipe `cli.py` (`>=2` Beats) | `YOLO11s-Pose` + `ByteTrack` (`>=2` Frames) | Mean Det / Frame | Tracks Kept | Glitches Repaired | Short Interp (`<=3f`) | Abstained (`>3f`) | `idSwitchRisk` Flags | Dark Boost |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `AA_L3ujlRN4 @ 3s` | `0 / 8` (`>=1`: `5/8`) | **`121 / 121`** | `5.16` | `5` | `16` | `7` | `16` | `0` | `false` |
| `AA_L3ujlRN4 @ 10.5s` | `0 / 8` (`>=1`: `2/8`) | **`121 / 121`** | `5.82` | `8` | `15` | `5` | `28` | `1` | `false` |
| `Fgrzwi1sR5Q @ 3s` | `1 / 8` (`>=1`: `4/8`) | **`118 / 121`** | `5.46` | `8` | `10` | `3` | `23` | `2` | `true` |
| `Fgrzwi1sR5Q @ 10.5s` | `0 / 8` (`>=1`: `4/8`) | **`87 / 121`** | `2.17` | `7` | `0` | `1` | `49` | `0` | `true` |
| `NeSFp4C3Hf4 @ 3s` | `0 / 8` (`>=1`: `2/8`) | **`121 / 121`** | `6.26` | `7` | `29` | `3` | `36` | `2` | `true` |
| `NeSFp4C3Hf4 @ 10.5s` | `0 / 8` (`>=1`: `4/8`) | **`121 / 121`** | `6.33` | `7` | `26` | `2` | `37` | `0` | `true` |
| `j6ErVC36jiM @ 3s` | `0 / 8` (`>=1`: `5/8`) | **`121 / 121`** | `12.43` | `8` | `35` | `6` | `20` | `3` | `true` |
| `j6ErVC36jiM @ 10.5s` | `0 / 8` (`>=1`: `2/8`) | **`121 / 121`** | `12.26` | `8` | `17` | `3` | `11` | `4` | `true` |
| **Total Across 4 Clips** | **`1 / 64` beats (`1.6%`)** | **`930 / 968` frames (`96.1%`)** | — | — | `148` | `30` | `220` | `12` | — |

- **Observed Limitations:** Multi-person detection jumps from `1.6%` to `96.1%` (including `121/121` frames on both 5-person dark-stage ELKA windows), and extended occlusions surface transparently as abstained cells (`220` total) rather than fake errors. However, without foreground stage gating, background band/audience silhouettes also accumulate extra `ByteTrack` IDs (`7` tracks on a 5-dancer clip; `12.43` mean detections on wide auditorium shots). World-space 3D Tier A (`Multi-HMR`/`GVHMR` + `SAM 2`) and foreground ROI filtering remain future work.

---

## Why Cheerleading Needs "Beyond SyncUp"

<div align="center">
<img src="docs/beyond-syncup-diagram.png" alt="Split concept diagram contrasting rigid unison grid false alarms on mirrored dancers against role-aware mirror arcs, domino wave ripples, formation paths, and frosted-glass occlusion abstention" width="880">
<sub><strong>Left:</strong> Unison-only comparisons falsely penalize intentional left-right mirroring. <strong>Right:</strong> Role-aware normalization, wave ripple decomposition, formation path tracking, and uncertainty abstention.</sub>
</div>

<br>

Prior group-dance feedback systems such as [SyncUp (2021)](https://arxiv.org/abs/2107.13847) explicitly excluded sequential waves and formation-dependent variations, while entertainment scoring overlays collapse performance into a single opaque percentage.

| Dimension | SyncUp (2021) | Entertainment Sync Scores | **KC Studio (`Beyond-SyncUp`)** |
| --- | --- | --- | --- |
| **Role Symmetry** | Unison-centric similarity | Unison / fixed overlay | Evaluates **`Unison`, `Mirror-LR`, `Alternating`, `Level`, and `Canon`** roles + cross-bar wave tails |
| **Wave / Canon Errors** | Excluded in limitations | Penalized as timing error | **3-Factor Decomposition:** separates **Order Inversion**, **Inter-Member Spacing Drift**, and **Global Music Offset** |
| **Formations** | Fixed framing | Static 25% sub-score | Separates **Transition Path Safety** (speed, crossings, optimal slots) from **Arrival Position & Beat Error** |
| **Occlusion & ID Swaps** | Assumes clean visibility | Silent score distortion | Explicit **Uncertainty Abstention** (`occluded`, `idSwitchRisk`, `confidence < threshold`) — never falsely penalizes |
| **Leader Intent** | Fixed reference assumption | None | One-click **Leader Override** with reason logging prevents false alarms on intentional variations |
| **Feedback Loop** | Single-run heatmap | Scalar percentage | **Grounded Drill Cards** + **Attempt 1 vs. Attempt 2 Retry Diff** tracking resolved vs. new errors |

---

## Closed-Loop Dual-Track Architecture

<div align="center">
<img src="docs/architecture.svg" alt="KC Studio dual-track closed-loop architecture connecting Shared Cheerleading Motion DSL, Track B KC-Gen, Track A KC-Eval, apps/studio-web, and offline CV/Audio extractors" width="940">
</div>

<br>

```text
korean-cheerleading/
├── apps/
│   └── studio-web/          # Dark Pro Studio: 60fps stage, 8m×4m radar, browser audio MIR, 5-track editor, coaching & CV import
├── packages/
│   ├── shared-domain/       # Bar v1 & Routine v2 DSL, audio/CV import schemas, formations, optimal slots, snap interpolation
│   ├── kc-gen/              # 12 set-phrases × 6 loops, presets, generateRoutineFromAudio, motif sync, feasibility audit, .md sheets
│   └── kc-eval/             # Role-normalized evaluator, wave 3-factor, formation path/arrival, abstention, overrides, retry diff
├── services/
│   ├── audio-analyzer/      # Offline Python CLI (librosa + ffmpeg): BPM, 8-count bars, RMS/onset energy, SSM chorus M1 -> kc-audio-analysis-v1
│   └── cv-extractor/        # Offline Python CLIs: baseline MediaPipe cli.py & 2026 Tier B YOLO11-Pose + ByteTrack track_cli.py -> kc-pose-track-v2
└── docs/                    # Hero illustration, concept diagram, dark studio screenshots, SVG architecture & roadmap
```

| Module | Current Responsibility | Details |
| --- | --- | --- |
| `packages/shared-domain` | `Bar` v1 & `Routine` v2 DSL, 10 poses (`POSE_ARM_ANGLES`), 7 steps, 5 role patterns, 5 formations, `assignFormationSlots`, `snapEaseOut`, `parseAudioAnalysis`, `parseCvTrackImport` | [README](packages/shared-domain/README.md) |
| `packages/kc-gen` | 12 set-phrases, 6 footwork loops, 3 presets, `generateRoutine`, `generateRoutineFromAudio`, `regenerateRoutineBar`, `auditRoutine`, `exportRoutineSheet` | [README](packages/kc-gen/README.md) |
| `packages/kc-eval` | Multi-bar `evaluateRoutine`, wave 3-factor diagnosis, formation path/arrival eval, abstention, `LeaderOverride`, `compareRoutineReports` | [README](packages/kc-eval/README.md) |
| `apps/studio-web` | Dark Obsidian DAW-style studio: 60fps dual-view SVG stage, Web Audio MIR & `<audio>` transport, `#gen` & `#eval` workspaces, `v1`/`v2` persistence | [README](apps/studio-web/README.md) |
| `services/audio-analyzer` | Offline `librosa` + `ffmpeg` CLI producing `kc-audio-analysis-v1` JSON (validated on 55s *질풍가도* & *Returns* excerpts outside git) | [README](services/audio-analyzer/README.md) |
| `services/cv-extractor` | Offline MediaPipe baseline (`cli.py`) & 2026 `YOLO11-Pose` + `ByteTrack` temporal recovery (`track_cli.py`) emitting `kc-pose-track-v2` JSON | [README](services/cv-extractor/README.md) |

---

## Honest Status & Verification

We strictly keep rehearsal videos, commercial `.mp3` songs, and model weights (`.pt` / `.task`) out of git under `~/Desktop/KC-local/`, and separate **verified software behavior** from **offline empirical benchmarks** and **open research hypotheses**:

| Category | Observed & Verified Status |
| --- | --- |
| **TypeScript Core & Web Studio (Verified Locally)** | **`49 / 49` Node tests passing** (`node --experimental-strip-types --test`: `audio-browser`, `dom-contract`, `kc-eval`, `kc-gen`, `shared-domain`), **`tsc --noEmit` passing (`0` errors)**, **`esbuild` bundle `197.1kb` passing**, and headless Chrome renders verified at `1440px` width on `#gen` and `#eval`. |
| **Offline Python Services (Verified Locally)** | **`2 / 2`** `services/audio-analyzer` unit tests passing (`kc-audio-analysis-v1`; manually tested on 55s *질풍가도* & *Returns* clips at `152.0 BPM`). **`9 / 9`** `services/cv-extractor` unit tests passing (`kc-pose-track-v2`; head-to-head 4-clip UNICH/ELKA run: `1/64` MediaPipe beats vs. `930/968` YOLO11s frames `>=2` detections). |
| **Open Research & Validation Work** | <ul><li>Benchmarking browser `audio-browser.ts` BPM/downbeat estimation directly against manual beat annotations on real noisy cheer songs, and upgrading Python CLI with `Beat This!` + `All-In-One`.</li><li>Filtering out background stage-band/audience `ByteTrack` silhouettes and adding Tier A world-grounded 3D (`Multi-HMR`/`GVHMR` + `SAM 2`).</li><li>Validating `KC-Gen` club sheet understandability with university cheerleading choreographers/juniors and running live multi-rehearsal `KC-Eval` coaching studies.</li></ul> |

See [the implementation roadmap](docs/roadmap.md) for phased milestones. Released under the [MIT License](LICENSE).
