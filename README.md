<div align="center">

<img src="docs/mark.svg" width="72" alt="CheerSync mark">

# CheerSync

**Beat-level sync coaching for Korean university cheerleading clubs, from one rehearsal video, entirely on your own machine.**

[![License: MIT](https://img.shields.io/badge/license-MIT-17171a)](LICENSE)
![Tests](https://img.shields.io/badge/tests-292%20node%20%2B%20161%20python%20passing-13795b)
![Platform](https://img.shields.io/badge/platform-Windows%2011%20(CUDA)%20%7C%20macOS-111827)
![Node](https://img.shields.io/badge/node-%E2%89%A522.18-339933?logo=nodedotjs&logoColor=white)
![Python](https://img.shields.io/badge/python-3.12-3776ab?logo=python&logoColor=white)
![Status](https://img.shields.io/badge/status-research%20prototype-a8670a)

[Features](#features) · [How it works](#how-it-works) · [Quick start](#quick-start) · [Results so far](#results-so-far) · [Limitations](#limitations) · [Status](#project-status) · [한국어](README.ko.md)

<br>

<img src="docs/screenshots/ui-sheet.png" width="880" alt="CheerSync count sheet: members on a floor plan with their match rate, a colour strip with one cell per 8-count, the moves to check in this 8-count, and a sheet with one row per member and one arm figure per count">

<sub>The count sheet (the UI is in Korean; the video is hidden in this capture). Screenshots in this repository show stick figures on a blank stage, mannequin silhouettes or plain UI, never camera frames, and use placeholder titles instead of real club or video names.</sub>

</div>

<br>

## Why

A cheerleading routine is judged on whether everyone hits the same shape on the same count and holds a symmetric formation. Watching a phone video of practice, a junior can see that something was off but not where, when or how to fix it. CheerSync turns a rehearsal video into count-by-count feedback: which 8-count, which arm or floor spot, what the rest of the part did, and a looped clip to drill.

## What it does

- **Part-aware 3D count sheet (`services/posebench` -> `kc-sheet-v1`).** Runs 3D pose (SAM 3D Body) with 2D whole-body fallback (RTMW-x), swap-cutting member tracking, closed-vocabulary cheer arm decoding, part discovery (unison, different parts, canon, mirror) and row-aware floor formation checks, then exports `sheet.json` for the studio web app.
- **Classic 2D review & reference comparison (`services/analyzer` -> `kc-analysis-v3`).** Offline 2D RTMO pose + ByteTrack + Beat This! beat grids, half-beat angle/timing/formation scoring, reference comparison against another clip or exported routine, clickable ID editing, 4-point floor calibration and printable per-member practice cards.
- **Everything stays local.** Videos, audio, model weights and analyses live on your machine (`KC_MEDIA_ROOT`), never in this repository.
- **Experimental generation (two separate paths).** An offline learned routine writer in `services/posebench` (`generate4.py --writer learned`) writes arm and leg tracks under cheer rules with floor-level straight arms and straight hands, rendered via MHR meshes. The studio's `/create` page still runs the older rule-based phrase-first generator (`packages/kc-gen`), which is paused and not connected to `posebench` yet.

## Features

**Count sheet** (primary view at `/analyze/<clipId>` when `sheet.json` is present; shown above).

- **Squad floor plan & member picker.** Members are laid out as they stood on stage with their match rate. Clicking a member filters every panel below to that person.
- **Practice tools.** Play/pause (`Space`), 8-count loop (`이 8카운트 반복`), `0.5x` / `0.75x` / `1x` speed, mirror flip (`거울 모드`), keyboard stepping (`←`/`→` by count, `Shift+←`/`→` by 8-count), a jump button to the next off 8-count, and a folded freeze-frame line-up of everyone at the current count.
- **Graded 8-count strip.** One tile per 8-count on a four-step scale: green (`>= 90%`), yellow (`>= 80%`), orange (`>= 70%`) and red (`< 70%`), with grey/hatched cells where nothing could be judged. An underline marks 8-counts where the squad splits into parts; an orange dot marks a formation symmetry slip.
- **Moves to check & full sheet.** The side panel names the clearest arm slips in plain Korean with expected vs actual arm figures. Below, the 8-count sheet shows every member's arm shape per count. Arms the 3D model could not see but the 2D silhouette could read are tagged `추정` (estimate); unjudged counts are hatched.
- **Formation card (`이 8카운트 대형`).** Top-down floor map for the current 8-count with a dashed centre line, a one-line verdict, and a toggle between **audience view** (`관객석에서 보기`) and **squad view** (`단원 입장에서 보기`). When a member stands off their mirrored partner by at least 0.4 m (while stationary and fully tracked), they are highlighted in orange with a dashed mirror target and arrow.
- **Member report (`N번 리포트`).** Shown when a member is selected: overall match rate, recurring arm slips (2+ times, with expected vs actual arm figures and 8-count jump chips), formation slips with direction and distance, and the three weakest 8-counts with one-click `0.75x` loop practice. Clips with a count sheet are listed first on the home page.

**Classic review room** (`/analyze/<clipId>?view=classic`, or clips without `sheet.json`). A light-themed player with a dark stage canvas, transport row, per-member timeline (score colour per 8-count and issue markers) and a side column holding the team score and top practice points. "ID check" spans (`ID 확인 필요`) open with one-click "not this person" (`이 사람 아님`) editing. Four clicks on the stage floor calibrate pixel positions into metres, and suggested role-exempt members (e.g. a soloist) require human confirmation.

<table>
<tr>
<td width="50%" valign="top">
<img src="docs/screenshots/ui-reference.png" alt="Reference comparison: a lane on the timeline marks where the clip differs from the chosen reference"><br>
<b>Reference comparison.</b> Align a clip to another clip or an exported routine by whole counts and see, per 8-count, what differs. Shown: an unrelated clip picked as reference; the tool reports that the two do not look like the same choreography (9 % of 8-counts match, 6 % by chance).
</td>
<td width="50%" valign="top">
<img src="docs/screenshots/ui-practice-card.png" alt="Per-member practice card with the score breakdown, ranked issues and side-by-side silhouettes"><br>
<b>Per-member practice card (classic player).</b> Top issues by frequency times severity, a slow-motion loop (when the video is on this machine), and the member's pose next to the group's typical pose. Printable, with a text summary for group chat.
</td>
</tr>
<tr>
<td width="50%" valign="top">
<img src="docs/screenshots/ui-create.png" alt="Routine composer: mannequin dancers on a dark stage, a transport row, an 8-count sequencer with a waveform per clip, and a count inspector"><br>
<b>Routine composer (experimental, older generator).</b> A song's beat grid, one mined phrase per 8-count, silhouette playback, per-count editing, 8-count sheet export and snippet review (`/create/library`). This page still uses the older rule-based generator (`packages/kc-gen`), not the newer `posebench` learned writer.
</td>
<td width="50%" valign="top" align="center">
<img src="docs/screenshots/ui-phone-practice.png" width="260" alt="The practice card on a phone-sized screen"><br>
<b>On a phone.</b> The count sheet, member report, practice cards and player work at phone width; `/create` is view-only there.
</td>
</tr>
</table>

## How it works

The web app and the Python pipelines never import each other; they communicate only through versioned JSON files ([`docs/rebuild/CONTRACT.md`](docs/rebuild/CONTRACT.md)).

```mermaid
flowchart LR
  classDef src fill:#ffffff,stroke:#8b8b96,color:#17171a
  classDef py fill:#f1f1f3,stroke:#5b5b66,color:#17171a
  classDef file fill:#ffffff,stroke:#d4d4da,color:#17171a
  classDef web fill:#eef1fc,stroke:#3451d1,color:#17171a
  classDef exp fill:#ffffff,stroke:#8b8b96,color:#5b5b66,stroke-dasharray:4 3

  V([Rehearsal video]):::src --> AN
  V --> PB
  S([Song]):::src --> AN

  AN["<b>services/analyzer</b><br/>RTMO 2D · Beat This!"]:::py --> AJ[("analysis.json<br/>kc-analysis-v3")]:::file
  AJ -.->|"beats + floor H"| PB["<b>services/posebench</b><br/>SAM 3D Body · CUDA"]:::py
  PB --> SH[("sheet.json<br/>kc-sheet-v1")]:::file
  PB -.->|"generate4 --writer learned"| GM[("preview.mp4<br/>offline MHR")]:::exp

  AN --> ML[("motion-library.json")]:::file

  subgraph WEB["Studio web · Next.js"]
    direction TB
    CS["Count sheet · formation<br/>member report"]:::web
    PL["Classic player · ID editor<br/>reference comparison"]:::web
    CR["/create composer<br/>older rule generator"]:::exp
  end

  SH --> CS
  AJ --> PL
  ML -.-> CR
  CR -.->|"exported reference"| PL

  style WEB fill:none,stroke:#d4d4da,stroke-dasharray:6 4
```

**Current 3D count-sheet pipeline (`services/posebench`).** Runs on Windows 11 with an NVIDIA CUDA GPU.

| Step | Module | What happens |
| --- | --- | --- |
| Detect & track | `prep.py` | Samples frames at `KC_FPS` (15 fps default; 30 fps for `_f30` windows), detects people with YOLOX-x HumanArt, tracks with ByteTrack |
| 3D & 2D pose | `run_pose.py` | Runs `sam3d-body-fast` (SAM 3D Body, `inference_type="body"`, MHR70 3D keypoints + MHR params) and `rtmw-x` (2D whole-body) on the shared boxes |
| Stitch & clean | `session_io.py`, `track_split.py`, `track_stitch.py` | Drops out-of-squad people, cuts ByteTrack swap points, stitches tracklets by floor-aware min-cost flow, masks per-joint body occlusion, cross-checks straight elbows against 2D (`pose_crosscheck.py`) |
| Cheer vocabulary | `cheer_canon.py`, `shape_2d.py` | Viterbi HMM decodes each arm into 11 straight grid shapes, 7 body-contact folds or transit; fills unobserved 3D counts from 2D silhouettes across 5 validated shapes (`inferL`/`inferR`) |
| Parts & sync | `canon_eval.py` | Per 8-count, clusters members into parts (unison, different, canon, mirror) and grades each member's held arm shapes (`match`, `near`, `off`) against their own part |
| Formation | `formation_check.py` | Projects ground-contact feet through the floor homography, splits depth rows (0.5 m gap), checks mirror symmetry per row against smoothed centre lines and per-window noise tolerances |
| Export | `sheet_export.py` | Writes `$KC_MEDIA_ROOT/library/<clipId>/sheet.json` (`kc-sheet-v1`) for the studio count sheet |

<details>
<summary><b>Classic 2D analyzer pipeline (<code>services/analyzer</code>)</b></summary>

Pose and tracking output is cached (`poses.raw.json`); `kc-analyze reapply` re-runs identity, floor and judgement without redoing pose estimation.

| Step | What happens |
| --- | --- |
| Ingest | `ffprobe`, audio extraction |
| Beats | Beat This! produces beats, downbeats, BPM, 8-counts and sections (also consumed by `posebench`) |
| Pose | RTMO (COCO-17) via `rtmlib` and `onnxruntime` (plus optional top-down `rtmpose-l` refinement) |
| Track & identity | ByteTrack + Hungarian stitching into member slots (`idConfidence`, `ids.json`) |
| Floor | 4-point homography you click, or an approximate `auto-feet` estimate |
| Judge | Pattern detection, hold detection, half-beat grading (arm 10/20/35 deg, leg 7/12/20 deg, timing 0.03/0.06/0.10 s with Rayleigh lock guard, formation 0.15/0.30/0.45 m), events and summary |

**Reference comparison** (`packages/kc-eval/src/reference`) aligns two `kc-analysis-v3` beat grids by whole counts in the browser (automatic + manual offset) and compares every member at each half-beat without modifying `analysis.json`.

</details>

<details>
<summary><b>Experimental choreography generation (two separate paths)</b></summary>

1. **Learned routine writer (`services/posebench/canon_grammar.py`, `generate4.py --writer learned`, active offline prototype).** Learns per-arm steps, arm-pair transitions, hold durations and a leg track (`stand`, `heel kick`, `kneel`, `lunge`, `squat`, plus `jump`) from decoded base-squad windows. Hard rules cap held pairs (4 counts) and hands-on-hips (2 counts), enforce kick alternation and 4+ count low-arm kneel blocks, and check bar joins and chorus repeats (with deterministic fallback search). Straight arms are aimed in a floor-level heading frame so torso lean from kicks or squats does not tilt a T; folded arms stay in the torso frame; `MHRBody.posed` keeps knife hands straight in line with the forearm. Legs are realised from 2,020 real front-facing one-count lower-body clips (mirrored when a side is missing, flight clips for jumps) and rendered offline via MHR meshes (`preview.mp4`). Not yet wired into `/create`.
2. **Studio `/create` composer (`packages/kc-gen`, paused).** Rule-based phrase-first generator (no learned model) over `kc-motion-lib-v1` mined by `kc-analyze motionlib` and curated at `/create/library`. Plays 2D silhouettes on the song's beats and exports Markdown 8-count sheets and reference JSON.

</details>

## Quick start

### Platform support (what has actually been run)

| Component | Windows 11 | macOS (Apple Silicon) | Notes |
| --- | --- | --- | --- |
| Studio web app (`apps/studio-web`, TS packages) | Tested (Node 24.16, tests/typecheck/build/dev) | Tested | Works on both |
| 3D pose, count sheet & learned generation (`services/posebench`) | **Tested (NVIDIA RTX A6000 48 GB, CUDA 12.6)** | Not tested | `pyproject.toml` pins `torch` cu126 and `onnxruntime-gpu`; `run_pose.py` and `avatar.py` target `"cuda"`. CPU-only runs are not tested |
| Classic 2D analyzer (`services/analyzer`, RTMO + Beat This!) | `pytest` (161 pass, 1 skipped) and `kc-analyze audio` tested; full `kc-analyze video` not benchmarked | **Tested end to end** (measured on M3 Pro) | Uses CoreML/CPU on macOS; `services/analyzer` does not bundle CUDA `onnxruntime-gpu` |

Requirements: Node.js `>= 22.18`, [uv](https://docs.astral.sh/uv/), Python 3.12 (managed by `uv`), `ffmpeg` and `ffprobe` on `PATH`. For `services/posebench`: Windows 11 with an NVIDIA CUDA GPU.

### 1. Studio web app (Windows & macOS)

```sh
npm install
npm run dev          # http://127.0.0.1:4173
```

Without local data the library loads a synthetic `demo` clip. Set `KC_MEDIA_ROOT` (default `~/Desktop/KC-local`) to point at your local library folder.

### 2. 3D count-sheet & generation pipeline (`services/posebench`, Windows PowerShell + NVIDIA GPU)

Model weights and external repositories are never committed to this repo. Before running SAM 3D Body:

1. Clone Meta's `sam-3d-body` repository to `$KC_MEDIA_ROOT\third_party\sam-3d-body`.
2. Request gated access to `facebook/sam-3d-body-dinov3` on Hugging Face and authenticate locally (`hf auth login` / `HF_TOKEN`). Weights download into your local Hugging Face cache on first run; YOLOX-x and RTMW-x ONNX weights download into your local `rtmlib` cache on first run.

```powershell
$env:KC_MEDIA_ROOT = "$env:USERPROFILE\Desktop\github\KC-local"
$env:PYTHONIOENCODING = "utf-8"
$env:PYTHONPATH = "$env:KC_MEDIA_ROOT\third_party\sam-3d-body"

cd services\posebench
uv sync --group sam3d

# Add KC_FPS=30 for 30 fps windows (outputs get a "_f30" suffix; default is 15 fps)
$env:KC_FPS = "30"

# Window pipeline (windows listed privately in $KC_MEDIA_ROOT\posebench\windows.tsv)
uv run python prep.py <window_or_clip>
uv run --group sam3d python run_pose.py sam3d-body-fast <window_or_clip>
uv run python run_pose.py rtmw-x <window_or_clip>
uv run python cheer_canon.py <window_id> --all
uv run python canon_eval.py <window_id>
uv run python sheet_export.py <window_id>        # writes $KC_MEDIA_ROOT\library\<clipId>\sheet.json

# Experimental offline generation (requires sam3d group + PYTHONPATH)
uv run --group sam3d python generate4.py <audio.json> --writer learned --bars 8 --seed 1 --members 5 --out demo
```

### 3. Classic 2D analyzer (`services/analyzer`, macOS / Windows)

```sh
cd services/analyzer
uv sync
uv run kc-analyze video ~/Desktop/KC-local/samples/clip.mp4 --clip-id my-clip --title "My clip" [--members 5]
# Beats only (also used by /create and posebench):
uv run kc-analyze audio ~/Desktop/KC-local/audio/song.mp3 --out ~/Desktop/KC-local/songs/song/beats.json
```

Results land in `$KC_MEDIA_ROOT/library/<clipId>/analysis.json`. Environment variables: `KC_MEDIA_ROOT` (default `~/Desktop/KC-local`), `KC_FPS` (`posebench` sample rate, default `15`), `KC_ANALYZER_DIR`, `KC_UV`, `KC_FFMPEG`, `KC_FFPROBE`. Full analyzer CLI options: [`services/analyzer/README.md`](services/analyzer/README.md).

### 4. Checks and tests

Commands verified on Windows 11 (2026-12-17):

```powershell
# Repo root (Windows PowerShell or macOS/Linux)
npm test                       # 292 passed, 1 skipped (skipped test needs local provisional motion library)
npm run typecheck              # passes
npm run build                  # passes

# Classic analyzer tests
cd services\analyzer
uv run pytest -q               # 161 passed, 1 skipped (skipped test needs local corpus analysis)

# Posebench lint & invariance regression tests
cd ..\posebench
uvx ruff check --line-length 130 .   # All checks passed
$env:KC_MEDIA_ROOT = "$env:USERPROFILE\Desktop\github\KC-local"
$env:PYTHONIOENCODING = "utf-8"
uv run python test_invariance_and_standard.py   # passes (requires local KC_MEDIA_ROOT windows)
```

> **Phone preview, with a warning.** The dev server listens on `127.0.0.1` only. `npm run dev -- --hostname 0.0.0.0` lets a phone on the same Wi-Fi open the count sheet and practice cards, but **anyone on that network can watch every practice video on this computer, upload videos and edit IDs and roles (there is no login).** Use it only on a trusted network, only while needed.

## Results so far

Every number below comes from code runs recorded in [`docs/rebuild/LOG.md`](docs/rebuild/LOG.md) or verified directly on 2026-12-17. **Measured pipeline outputs, AI (Gemini) frame judgements and planned work are kept separate. None of these numbers are human-judge validation, which has not been run yet.**

### 1. Measured results — 3D count-sheet & learned generation (`services/posebench`, Windows 11 + RTX A6000)

| What | Measured value | Date | Source in LOG |
| --- | --- | --- | --- |
| Automated checks (Windows 11) | Node `npm test` 292 pass / 1 skipped; `typecheck` + `build` pass; `analyzer` pytest 161 pass / 1 skipped; `posebench` `ruff` pass + `test_invariance_and_standard.py` pass | 2026-12-17 | Verified on this tree |
| Pose model comparison (6 hard windows, 10,859 person-frames, 15 fps) | SAM 3D Body: 11.33 L/R swaps /1k and 4.05 orientation blinks /1k (vs 37.4–74.2 swaps and 13.9–32.5 blinks across 5 other models); + stabiliser unison spread 17.91 deg. Body-only mode (`sam3d-body-fast`): 4.7 vs 1.3 crops/s full (0.13 px median diff) | 2026-12-15 | v4 P1 |
| Team match-or-near per exported window (`canon_eval.py`, after tracking/swap fixes) | `clip-54`: **0.856** (parts: bars 20–24) · `clip-37`: **0.839** · `clip-36`: **0.828** · `clip-76`: **0.812** · `clip-75` (11 members, 3 rows, handheld): **0.802** (up from 0.743 -> 0.766 -> 0.782 -> 0.802) | 2026-12-17 | (9) |
| Row-aware floor symmetry (`formation_check.py`, pairs holding) | `clip-36`: **97%** · `clip-76`: **96%** · `clip-54`: **94%** · `clip-37`: **88%** · `clip-75`: **87%** | 2026-12-17 | (9) |
| 2D silhouette fallback (`shape_2d.py`, held-out `clip-76` + `clip-37`, 7,047 valid 3D arm-counts) | Precision 0.918–0.989 across the 5 enabled classes (`hand on hip` 0.989, `up` 0.961, `low diagonal out` 0.960, `high diagonal out` 0.947, `T side` 0.918; against 3D decoder labels, not human truth). On clean practice-clothes tutorials: 0.89–1.00 | 2026-12-17 | (9) |
| Practice clothes vs stage costumes (`clip-54`, both 30 fps) | Implausible frames 1.1% vs 10.1%, hold wobble 0.43 vs 0.76 deg/frame, straight-hold elbow bend median 13.2 vs 20.0 deg, grid error median 17.5 vs 19.6 deg | 2026-12-17 | (9) |
| Learned routine writer — held-out next-pair perplexity (leave-one-window-out, 7 squad windows, 1e-4 floor) | **57.64** (improved from 59.1). Mixing in the 13 tutorials worsens perplexity (65.8 / 68; top-1 0.357 -> 0.324), so tutorials stay out | 2026-12-17 | (9) |
| Learned routine writer — rule audit (`canon_grammar.py`, 200 seeds x 2 settings = 12,800 counts each) | **0 violations** across every arm, leg, hold, hands-on-hips, kneel-block and bar-join rule | 2026-12-17 | (9) |
| Learned routine writer — busyness & legs (50 seeds) | Hands-on-hips share mean 0.17, 5 distinct arm pairs per 8-count, 0 static bars, 0 disallowed steps; leg mix stand 0.63 / heel kick 0.20 / kneel 0.08 / lunge 0.05 / squat 0.05; 0 backward knees; planted-foot slip median 0.17 m/s (was 0.31) | 2026-12-17 | (9) |
| Floor-level straight arms (`generate4.py`, 3 seeds, 204 straight-arm counts) | Elevation error p90 **6.8 -> 0.3 deg** (T: 6.7 -> 0.3 deg) after aiming straight arms in a floor-level frame | 2026-12-17 | (9) |
| Straight knife hands (`MHRBody.posed`, 560-frame routine) | Wrist-to-fingertip bend median **3.2 deg**, p99 **3.6 deg** (was ~10 deg with zeroed wrists) | 2026-12-16 | (7) |

### 2. Measured results — earlier 2D pipeline (`services/analyzer`, macOS) & reference comparison (`@kc/eval`)

| What | Measured value | Date | Source in LOG |
| --- | --- | --- | --- |
| Beat-grid timing lock (`clip-54`, 1,332 stop points) | True grid R = 0.303 (`p ~ 1e-53`) vs x0.94 / x1.06 tempo grids R = 0.046 / 0.022 (timing scores 43.2 / 39.0 sit at chance 39.3); per-beat R 0.15–0.36 on 5 clips (`clip-82`, `clip-84` have no lock -> `null`) | 2026-12-13 | A1 + A2 |
| Analyzer corpus & 2D motion library | 24 clips in batch v1 (19 performances, 5 tutorials, 0 failures) + 14 frontal action clips in v2 -> motion library 206 moves, 1,598 snippets, 165 transitions (RTMO-m pose ~7–8 fps standard, ~2 fps `--quality high` on Apple M3 Pro) | 2026-12-13 / 14 | A4, A7, A7b, A9 |
| Reference comparison (`@kc/eval/reference`) | Self-reference noise floor 2.0% of half-beats flagged "different" (after leg-spread fix). Injecting a 45 deg left-arm rotation in bars 11–14 raises left-arm MISS 2% -> 76% inside those bars (2% outside, right arm 0%). Unrelated choreographies: 59–75% differ, all auto-alignments flagged below confidence | 2026-12-13 | W8, W8b |
| Studio `/create` rule-based generator (2 songs, 8 dancers, 4 seeds) | Chorus cells 100% real phrases, 0 back-to-back repeats, beat-arrival error median 14.5–17 ms; monotonous 8-counts 29–35% (was 56–65%), 2.8–2.9 distinct poses per 8-count. Internal consistency only | 2026-12-13 | W4/W5, G1 |

### 3. AI (Gemini) frame judgements — not human validation

These checks used an AI vision model (Gemini) inspecting video frames or crops; they are noisy automated spot checks, not human or club-coach labels.

| What (AI judgement) | AI-judged result | Date | Source in LOG |
| --- | --- | --- | --- |
| 13 basic-move tutorials (`basics.py`, 3,418 arm-counts) | Decoder vs AI move labels: **0.693 exact / 0.730 coarse** (low on split-screen `clip-112` 0.41, phase-shifted `clip-116` 0.41, half-speed `clip-119` 0.57, no-music `clip-114` 0.57). 139 dictionary moves; step agreement vs AI step text: heel kick 122/139, lunge 116/139, kneel 129/139, squat 112/139, jump 100/139 (50/82 AI-named jumps found) | 2026-12-17 | (9) |
| Reference dancer arm vocabulary (`clip-54` centre, 118 counts, 192 arms) | **0.724 exact** against AI labels (second AI pass self-agreement: 0.905 ceiling); `hand on hip` 24/24, `own ear / back of head` 3/12 | 2026-12-16 | (7) |
| Three-row handheld tracking (`clip-75`, 42,174 member-frames; home slots from AI checks) | Outside-squad frames **590 -> 66**, member swaps **36% -> 12%**, empty slots **18% -> 28%** (left empty instead of filled wrongly) | 2026-12-17 | (9) |
| Row-aware floor symmetry spot check (12 bars across 4 windows) | **11/12 right, 1 borderline** (within 6 mm of tolerance) after centre-line smoothing and ground-contact filtering | 2026-12-17 | (9) |
| Part discovery blind check (`clip-54`, 8 sampled 8-counts) | Agreed on **7/8 bars** | 2026-12-17 | (9) |
| Generated jumps (`clip-75` song, `generate4.py`) | **7/7 written jumps** leave the floor on rendered frames | 2026-12-17 | (9) |

### 4. Planned / not yet built

- **Human evaluation:** no agreement study with club coaches, judges or juniors has been run yet.
- **Browser 3D mannequin & remaining redesign stages** ([`docs/rebuild/PLAN-redesign.md`](docs/rebuild/PLAN-redesign.md)): a plain Three.js mannequin from 3D landmarks, rebuilding the home/upload and `/create` pages on the new design, and wiring `posebench` directly into the web app are proposed, not implemented in `apps/studio-web` yet.

## Limitations

- **Unvalidated by humans.** No human-judge or club-member ground truth exists yet. All visual checks so far are owner spot checks or AI (Gemini) frame judgements.
- **3D pose & costume errors.** SAM 3D Body compresses arm elevation (e.g. "up" reads low), softens straight elbows under wide stage sleeves, and still struggles with behind-head / own-ear folds and heavily occluded back rows (`clip-76` bar 7).
- **Tracking swaps remain on dense multi-row footage.** Even after swap cutting and floor-aware stitching, `clip-75` (11 members, 3 rows, handheld) still has 12% swapped member-frames and 28% empty slots, and long occlusions can still relink wrongly.
- **Two disconnected pipelines & platform split.** The web app's upload button (`영상 분석하기`) currently runs the older 2D `services/analyzer` pipeline; generating a `sheet.json` count sheet requires running `services/posebench` offline on Windows 11 with an NVIDIA CUDA GPU. Cross-OS parity (`posebench` on macOS/CPU, `analyzer` full video on Windows) is not tested.
- **Classic 2D review limits.** Runs at 15 fps (67 ms per frame vs a 30 ms PERFECT timing band), relies on image-plane angles, requires 4-point manual floor calibration for metric formation scores, and has no same-choreography clip pair for reference-comparison validation yet.
- **Generation is experimental and split.** The studio's `/create` page still runs the older rule-based generator (`packages/kc-gen`, paused, small library). The newer learned writer (`services/posebench/generate4.py`) runs offline only, leaves out `leg lift` (only 11 clean clips), and has not been evaluated by dancers.
- **No publication yet.** Targets HCI venues (UIST / CHI), but this repository contains no user study. Copyright of any videos or audio you analyse is your responsibility.

## Project status

| Track | State |
| --- | --- |
| **Evaluation — 3D count sheet (`services/posebench` + studio count sheet)** | **Active main focus.** End-to-end offline pipeline to `kc-sheet-v1` (count sheet, parts, row-aware formation, member report); open work is human validation, back-row tracking, and web-triggered runs |
| **Evaluation — classic 2D review & reference comparison (`services/analyzer`, `@kc/eval`)** | **Working (v3).** Supplies beat grids, floor homography, web uploads, classic player (`?view=classic`) and reference comparison |
| **Generation — learned routine writer (`services/posebench/generate4.py`)** | **Active experimental (offline CLI).** Learned arm + leg grammar with 0 rule violations across 200 seeds x 2, floor-level straight arms and straight hands; not yet wired into `/create` or user-tested |
| **Generation — studio composer (`/create`, `packages/kc-gen`)** | **Experimental, paused.** Still runs the older rule-based phrase-first generator over `kc-motion-lib-v1`; code, tests and `packages/kc-gen/scripts/measure-generation.ts` stay as-is |

Chronological decisions, numbers and failures: [`docs/rebuild/LOG.md`](docs/rebuild/LOG.md). Open tickets: [`docs/rebuild/BACKLOG.md`](docs/rebuild/BACKLOG.md). Redesign proposal: [`docs/rebuild/PLAN-redesign.md`](docs/rebuild/PLAN-redesign.md).

## Data and privacy

- Videos, audio, model weights, per-clip analyses (`analysis.json`, `sheet.json`), `posebench` work folders, the motion library and curation decisions stay in `KC_MEDIA_ROOT` (default `~/Desktop/KC-local`) and are git-ignored. Everything runs locally; model weights are downloaded once into local caches on first use.
- The current tree contains no videos, audio, checkpoints, real analysis JSON, personal paths or camera frames. Test fixtures are synthetic. Screenshots show plain UI, synthetic data, mannequin silhouettes or stick-figure overlays on a blank background with the video hidden, using placeholder titles ("샘플 영상 A"). In text, clips are referred to strictly by neutral aliases (`clip-36`, `clip-54`, `clip-75`, …) instead of club, school, song or video names/IDs.
- Before the P1 push, new commits were audited for faces, frames, paths, secrets and large files (LOG P1). Older commits in git history still contain some real video titles and IDs; the current tree does not.

## Repository layout

```text
apps/studio-web/          Next.js 16, React 19, Tailwind 4, Canvas 2D: library, count sheet, formation card,
                          member report, classic player, practice cards, /create composer, local API
packages/shared-domain/   TS types and validating parsers (kc-sheet-v1, kc-analysis-v3, kc-ids-v1,
                          kc-motion-lib-v1, kc-motion-curation-v1), routine DSL, formations, homography
packages/kc-eval/         pose labels, routine evaluation, browser reference comparison (reference/)
packages/kc-gen/          older rule-based routine generator, phrase casting, 8-count sheet, reference export (paused)
services/posebench/       Python 3.12 + uv (CUDA): SAM 3D Body + RTMW-x, swap-cutting tracker, cheer arm
                          vocabulary, part evaluation, floor symmetry, kc-sheet-v1 export, learned generator
services/analyzer/        Python 3.12 + uv: RTMO 2D pose, ByteTrack, identity, floor, Beat This!, judgement (kc-analyze)
docs/rebuild/             CONTRACT, PLAN*, BACKLOG, LOG, corpus notes, reviews
docs/screenshots/         UI captures (synthetic, silhouettes or video hidden; placeholder titles)
```

| Format | Holds | Written by -> read by |
| --- | --- | --- |
| `kc-sheet-v1` | Per-count arm shapes (with 2D `inferL`/`inferR` flags), part splits (different/canon/mirror), optional row-aware floor formation, per-member boxes and summary | `services/posebench/sheet_export.py` -> `studio-web` count sheet |
| `kc-analysis-v3` | Per-frame 2D keypoints, members, beat grid, floor homography, half-beat judgements, events, summary (exported routines reuse this format with `null` judgements) | `services/analyzer`, `kc-gen` -> `studio-web`, `kc-eval`, `posebench` (beats & floor) |
| `kc-ids-v1` | Human ID edits (merge, rename, split, exclude, role-exempt) | `studio-web` -> `services/analyzer` `reapply` |
| `kc-motion-lib-v1` | Mined holds, phrases and transitions | `services/analyzer` `motionlib` -> `kc-gen` |
| `kc-motion-curation-v1` | Snippet approve, reject, relabel | `studio-web` -> `services/analyzer`, `kc-gen` |

## Licenses

This repository's code is [MIT](LICENSE). Third-party licenses below were checked against installed package metadata and local third-party license files on 2026-12-17.

| Component | Used for | License |
| --- | --- | --- |
| Meta `sam-3d-body` + `facebook/sam-3d-body-dinov3` | 3D body pose & MHR mesh (`posebench`, gated HF access) | **SAM License** (Meta). **Check terms before commercial or redistribution use** |
| `rtmlib` 0.0.16 | YOLOX-x, RTMW-x and RTMO inference wrapper | Apache-2.0 |
| RTMO / RTMW-x / YOLOX-x weights (OpenMMLab MMPose releases) | 2D detection & pose weights | Not stated by `rtmlib`. **Check MMPose and dataset terms before commercial use** |
| `beat-this` 1.1.0 | Beat and downbeat code | MIT |
| Beat This! checkpoint `final0` | Beat model weights | Not stated in the installed package. **Check before commercial use** |
| `trackers` 2.7.1 / `supervision` 0.33.2–0.33.4 | ByteTrack / vision helpers | Apache-2.0 / MIT |
| `transformers` 5.27.1 | Pose benchmark runners (`posebench`) | Apache-2.0 |
| `onnxruntime` / `onnxruntime-gpu`, `torch`, `numpy`, `scipy`, `networkx` | Inference & numerics | MIT / mixed (Apache-2.0, BSD, MIT) / BSD-3-Clause |
| Next.js 16.5.1, React 19.3.1, Tailwind 4.3.5 | Studio web app | MIT |
| Wanted Sans 1.0.3, Barlow Condensed 5.3.1, Pretendard 1.3.9 | UI & numeral fonts | OFL-1.1 |

## Citation

There is no paper yet. If you use the software, please cite the repository:

```bibtex
@software{cheersync_2026,
  title  = {CheerSync: beat-level sync coaching for Korean university cheerleading},
  author = {Lee, Soohwan},
  year   = {2026},
  url    = {https://github.com/Soohwan-Lee/korean-cheerleading},
  note   = {Research prototype, no publication yet}
}
```

## Acknowledgements

Built on Meta's [SAM 3D Body](https://github.com/facebookresearch/sam-3d-body), [rtmlib](https://github.com/Tau-J/rtmlib) and OpenMMLab's [MMPose](https://github.com/open-mmlab/mmpose) (YOLOX-x, RTMW-x, RTMO), [Beat This!](https://github.com/CPJKU/beat_this) from JKU Linz, Roboflow's [trackers](https://github.com/roboflow/trackers) and [supervision](https://github.com/roboflow/supervision), ONNX Runtime, PyTorch, Next.js, Wanted Sans, Barlow Condensed and Pretendard. The clips used during development belong to their creators and are not redistributed.

---

<details>
<summary><b>한국어 요약</b> · <a href="README.ko.md">전체 한국어 README</a></summary>

<br>

CheerSync(치어싱크)는 한국 대학 응원단 연습 영상을 **내 컴퓨터에서만** 분석해 카운트 단위 싱크 코칭을 만드는 연구용 프로토타입입니다. 현재 주력 파이프라인(`services/posebench`, Windows 11 + NVIDIA CUDA GPU)은 SAM 3D Body 3D 자세 추정과 RTMW-x 2D 보조를 결합해 팔 동작을 응원 기본 어휘로 읽고, 파트 분리(유니즌·다른 파트·캐논·미러)와 줄별 대형 대칭을 판정해 웹 앱 카운트 시트(`sheet.json`, 개인 리포트·관객석/단원 시점 대형 카드·반복/배속/거울 연습 도구 포함)로 보여 줍니다. 이전 2D 분석기(`services/analyzer`, macOS Apple Silicon 기준 측정)는 박자 그리드·바닥 보정·기준 안무 비교·예전 리뷰 화면을 담당합니다. 안무 생성은 실험 단계로, `services/posebench`의 학습 기반 작성기(`generate4.py`)는 오프라인 CLI에서 동작하며 웹 `/create` 페이지는 이전 규칙 기반 생성기(`packages/kc-gen`, 중단)를 그대로 사용합니다. 영상·음원·모델 가중치·분석 결과는 저장소에 들어가지 않으며, 사람 심사위원과의 일치도는 아직 검증하지 않았습니다.

</details>
