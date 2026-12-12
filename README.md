<div align="center">

<img src="docs/mark.svg" alt="Korean Cheerleading Studio mark" width="68" height="68">

# Korean Cheerleading Studio (`KC-Gen` · `KC-Eval`)

**Co-create multi-bar university cheerleading routines with formations, waves, and motif locks — then coach rehearsals beyond rigid unison scoring.**

[![Status](https://img.shields.io/badge/status-multi--bar%20prototype-284d41)](#honest-status--research-boundaries)
[![Tracks](https://img.shields.io/badge/tracks-KC--Gen%20%2B%20KC--Eval-13282e)](#closed-loop-dual-track-architecture)
[![Target](https://img.shields.io/badge/target-UIST%20%2F%20CHI-91451d)](#why-cheerleading-needs-beyond-syncup)
[![License](https://img.shields.io/badge/license-MIT-54645e)](LICENSE)

<br>

<img src="docs/hero-cheer-studio.png" alt="Editorial illustration of a 5-member Korean university cheerleading squad in a V-formation executing 45-degree High-V poses with skeletal angle arcs, top-down minimap, and 8-count timeline" width="940">

<sub><strong>Create</strong> (<code>KC-Gen</code>) &rarr; <strong>Teach</strong> (32-count role sheets) &rarr; <strong>Practice &amp; Coach</strong> (<code>KC-Eval</code>) — built for Korean university cheerleading squads (응원단).</sub>

</div>

---

Korean university cheerleading (**응원단**) is neither Western acrobatic stunt cheerleading nor free-form street dance. It is a **geometrically crisp, role-synchronized group dance** built from a **factorized compositional grammar**: 3–4 cyclic lower-body footwork loops, canonical 45°/90° upper-body holds with sharp ease-out snaps, and formation-driven role transformations (`Unison`, `Mirror-LR`, `Alternating`, `Level`, and cross-bar `Canon` waves).

This repository serves two connected goals:
1. **Practical Club Tools:** Help Korean university cheerleading choreographers rapidly draft, lock, edit, and share teachable 8-count/32-count routines — and help juniors review rehearsal mistakes without false penalties.
2. **HCI &amp; Applied AI Research (UIST / CHI):** Investigate constraint-based factorized choreography authoring and **Beyond-SyncUp** group movement coaching that respects intentional differences, waves, formations, and detection uncertainty.

---

## At a Glance · What KC Studio Does Today

<div align="center">
<img src="docs/studio-preview.png" alt="Live screenshot of KC Studio showing the preset sidebar, 60fps audience skeleton preview, top-down 8m x 4m formation minimap, 4-bar timeline, 5-track cue editor, 32-count sync strip heatmap, and Beyond-SyncUp coaching metrics" width="940">
<sub>Actual screenshot of <code>apps/studio-web</code> running locally on <code>http://127.0.0.1:4173</code> with the <code>ELKA 5인 정면 (32카운트)</code> preset and synthetic coaching scenario.</sub>
</div>

<br>

| Workspace Capability | What It Does in `apps/studio-web` | Underlying Engine |
| --- | --- | --- |
| **Live Dual-View Preview &amp; Metronome** | Plays multi-bar routines at **60fps** with `snapEaseOut` arm interpolation, front-back depth scaling, ghost reference arms on mismatches, a **Top-Down `8m × 4m` minimap**, and Web Audio count clicks. | [`stage-renderer.ts`](apps/studio-web/src/stage-renderer.ts), [`metronome.ts`](apps/studio-web/src/metronome.ts) |
| **5-Track Co-Creation &amp; Feasibility Audit** | One-click presets (`ELKA 5인 정면`, `파도·2열 대형`, `입문 4인 루틴`); direct per-count pose/step selectors + locks; `section`, `motifId`, `pattern`, `formation`, and transition controls; real-time speed/collision, sightline, stamina, and motif checks; Korean Markdown export. | [`packages/kc-gen/src/routine.ts`](packages/kc-gen/src/routine.ts) |
| **32-Count Interactive Sync Strip** | Visualizes all members × all counts in one compact heatmap (`일치` / `불일치` / `보류` / `의도 허용` + timing alert dots). Click any tile to jump the playhead and synced video directly to that beat. | [`apps/studio-web/src/main.ts`](apps/studio-web/src/main.ts) |
| **Beyond-SyncUp Coaching &amp; Retry Diff** | Decomposes waves into **Order vs. Spacing vs. Global Shift**, separates **Formation Path vs. Arrival Error**, abstains on occluded/low-confidence cells, supports **Leader Intent Overrides**, and tracks **Attempt 1 &rarr; Attempt 2** fixes. | [`packages/kc-eval/src/routine.ts`](packages/kc-eval/src/routine.ts) |
| **Video-to-Beat Sync &amp; `v1`/`v2` Sessions** | Syncs any local rehearsal video timestamp to count 1 so stepping through beats or clicking heatmap cells seeks the video; saves/loads portable `v2` JSON sessions (plus backward-compatible `v1` import). | [`packages/shared-domain/src/routine.ts`](packages/shared-domain/src/routine.ts) |

---

## 30-Second Quickstart

Requires **Node.js 22.18+**. From the repository root:

```sh
npm ci
npm test
npm run typecheck
npm run serve
```

Open **[http://127.0.0.1:4173](http://127.0.0.1:4173)** and try these three steps:

1. **Watch 60fps snap motion &amp; formations:** Click **재생 (Play)** in the top preview card to see the 5-member squad snap cleanly between poses and shift smoothly across `1열 → 사선 → V자 → 2열` with metronome clicks.
2. **Edit &amp; lock with Chorus motif sync:** Click **3마디 · 후렴 [M1]** on the timeline, change an upper-body cue or lock specific counts, and click **잠금 적용해 선택 마디 재생성** — watch linked `[M1]` chorus bars stay synchronized while formations and roles stay intact.
3. **Explore Beyond-SyncUp coaching &amp; retry comparison:** Notice how Bar 2 (`파도타기`) diagnoses a **+145 ms global music shift** separately from wave order/spacing, while Bar 3 shows an **occluded cell safely held (`보류`)** and a **0.8 m formation arrival drift** on the minimap. Click **현재 결과를 1차 시도로 저장**, then click **시나리오 2: 교정 재시도** to inspect the resolved issues diff.

> **Note:** The workspace opens with a labeled synthetic coaching scenario (`시나리오 1`) so every diagnostic panel can be explored immediately. Click **관찰 초기화** before logging real rehearsal observations.

---

## Why Cheerleading Needs "Beyond SyncUp"

<div align="center">
<img src="docs/beyond-syncup-diagram.png" alt="Split concept diagram contrasting rigid unison grid false alarms on mirrored dancers against role-aware mirror arcs, domino wave ripples, formation paths, and frosted-glass occlusion abstention" width="880">
<sub><strong>Left:</strong> Unison-only comparisons falsely penalize intentional left-right mirroring. <strong>Right:</strong> Role-aware normalization, wave ripple decomposition, formation path tracking, and uncertainty abstention.</sub>
</div>

<br>

Prior group-dance feedback systems such as [SyncUp (2021)](https://arxiv.org/abs/2107.13847) explicitly excluded sequential waves and formation-dependent variations, while entertainment scoring overlays (e.g., 4-axis idol sync shorts) collapse performance into a single opaque percentage without explaining root causes or handling occlusion gracefully.

| Dimension | SyncUp (2021) | Entertainment Sync Scores | **KC Studio (`Beyond-SyncUp`)** |
| --- | --- | --- | --- |
| **Role Symmetry** | Unison-centric similarity | Unison / fixed overlay | Evaluates **`Unison`, `Mirror-LR`, `Alternating`, `Level`, and `Canon`** roles + cross-bar wave tails |
| **Wave / Canon Errors** | Excluded in limitations | Penalized as timing error | **3-Factor Decomposition:** separates **Order Inversion**, **Inter-Member Spacing Drift**, and **Global Music Offset** |
| **Formations** | Fixed framing | Static 25% sub-score | Separates **Transition Path Safety** (speed, crossings, optimal slots) from **Arrival Position &amp; Beat Error** |
| **Occlusion &amp; ID Swaps** | Assumes clean visibility | Silent score distortion | Explicit **Uncertainty Abstention** (`occluded`, `idSwitchRisk`, `confidence < threshold`) — never falsely penalizes |
| **Leader Intent** | Fixed reference assumption | None | One-click **Leader Override** with reason logging prevents false alarms on intentional variations |
| **Feedback Loop** | Single-run heatmap | Scalar percentage | **Grounded Drill Cards** + **Attempt 1 vs. Attempt 2 Retry Diff** tracking resolved vs. new errors |

---

## Closed-Loop Dual-Track Architecture

<div align="center">
<img src="docs/architecture.svg" alt="KC Studio dual-track closed-loop architecture connecting Shared Cheerleading Motion DSL, Track B KC-Gen, Track A KC-Eval, apps/studio-web, and offline extraction roadmap" width="940">
</div>

<br>

```text
korean-cheerleading/
├── apps/
│   └── studio-web/          # Interactive multi-bar 60fps preview, sync strip & coaching studio
├── packages/
│   ├── shared-domain/       # 1-bar Bar (v1) + multi-bar Routine DSL (v2), formations, optimal slots, snap interpolation
│   ├── kc-gen/              # Set-phrase/loop library, presets, motif-locked generator, feasibility audit, .md sheets
│   └── kc-eval/             # Role-normalized evaluator, wave 3-factor, formation eval, abstention, overrides, retry diff
├── services/
│   ├── cv-extractor/        # Offline MediaPipe multi-frame pose diagnostic CLI (8-count sampling; decoupled from web)
│   └── audio-analyzer/      # Research roadmap for Beat This! + All-In-One 8-count & section alignment
└── docs/                    # Editorial illustrations, live studio preview, SVG architecture & roadmap
```

| Module | Current Responsibility | Details |
| --- | --- | --- |
| `packages/shared-domain` | `Bar` v1 &amp; `Routine` v2 DSL, 10 poses (`POSE_ARM_ANGLES`), 7 steps, 5 role patterns, 5 formations, `assignFormationSlots`, `snapEaseOut` | [README](packages/shared-domain/README.md) |
| `packages/kc-gen` | 8 set-phrases, 6 footwork loops, 3 club presets, motif-synced `regenerateRoutineBar`, `auditRoutine`, `exportRoutineSheet` | [README](packages/kc-gen/README.md) |
| `packages/kc-eval` | Multi-bar `evaluateRoutine`, `analyzeWaveBar`, `evaluateFormationBar`, abstention, `LeaderOverride`, `compareRoutineReports` | [README](packages/kc-eval/README.md) |
| `apps/studio-web` | Browser studio with 60fps SVG dual-view stage, Web Audio metronome, 32-count sync strip, direct cue editor, video-to-beat sync | [README](apps/studio-web/README.md) |
| `services/cv-extractor` | Separate offline CLI sampling 8 timestamps via MediaPipe Pose Landmarker (keeps models/clips outside repo) | [README](services/cv-extractor/README.md) |
| `services/audio-analyzer` | Planned `Beat This!` + `All-In-One` integration for beat grids and Chorus/Verse segmentation | [README](services/audio-analyzer/README.md) |

---

## Honest Status &amp; Research Boundaries

We strictly separate **implemented, tested code** from **offline diagnostics** and **unvalidated research hypotheses**:

| Category | Current Status |
| --- | --- |
| **Implemented &amp; Tested Now** | Multi-bar `Routine` DSL + optimal slot assignment + snap interpolation; set-phrase &amp; motif-locked choreography generation + feasibility audit + `.md` export; Beyond-SyncUp multi-bar evaluation (wave 3-factor, formation path/arrival, abstention, leader overrides, retry diff); interactive browser studio (`40/40` Node tests passing, `tsc --noEmit` passing, `esbuild` bundle passing). |
| **Offline Diagnostics Only** | `services/cv-extractor/cli.py` (`5/5` Python unit tests passing) samples 8 frames via MediaPipe and exposes confidence thresholds for offline inspection on local videos (`~/Desktop/KC-local`, outside git). It does **not** track dancer IDs or feed scores into `studio-web`. |
| **Open Research &amp; Future Work** | <ul><li>Benchmarking 2026 multi-person pose &amp; tracking models (`YOLO11-Pose` / `RTMPose` + `ByteTrack`, `Multi-HMR` / `PromptHMR` / `SAM 3D Body` + `SAM 2`) against manual annotations on dark-stage university cheer clips (e.g., UNICH / ELKA).</li><li>Automatic audio beat &amp; section analysis (`Beat This!` + `All-In-One`).</li><li>Validating multi-bar generation quality with university cheerleading leaders first, followed by controlled novice handoff &amp; rehearsal coaching studies.</li></ul> |

See [the implementation roadmap](docs/roadmap.md) for phased milestones. Released under the [MIT License](LICENSE).
