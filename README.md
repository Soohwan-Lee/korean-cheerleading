<div align="center">

<img src="docs/mark.svg" width="72" alt="CheerSync mark">

# CheerSync

**A local-only tool that spots off-beat arms and floor formations in cheerleading practice videos, and drafts new routines in 3D.**

[![License: MIT](https://img.shields.io/badge/license-MIT-17171a)](LICENSE)
![Tests](https://img.shields.io/badge/tests-429%20node%20%2B%20161%20python%20passing-13795b)
![Platform](https://img.shields.io/badge/platform-Windows%2011%20(CUDA)%20%7C%20macOS-111827)
![Node](https://img.shields.io/badge/node-%E2%89%A522.18-339933?logo=nodedotjs&logoColor=white)
![Python](https://img.shields.io/badge/python-3.12-3776ab?logo=python&logoColor=white)
![Status](https://img.shields.io/badge/status-research%20prototype-a8670a)

[What is this?](#what-is-this) · [What you can do](#what-you-can-do) · [Glossary](#glossary) · [Where things stand](#where-things-stand) · [Quick start](#quick-start) · [Technical details](#features-in-detail) · [한국어](README.ko.md)

<br>

<img src="docs/screenshots/ui-create-3d.png" width="880" alt="CheerSync /create 3D routine preview and top-down floor map: four grey 3D figures performing high-V arms with a right heel kick in a V formation on a plain floor, next to the current-count readout and numbered floor map">

<sub>Generated 3D preview and floor map from <code>/create</code> (grey 3D body meshes on a plain floor; the UI is in Korean). The <code>/analyze</code> view is intentionally not screenshotted here because it shows real rehearsal video and member photos. Screenshots in this repository never include camera frames or real club, school, song, video or people names.</sub>

</div>

<br>

## What is this?

In Korean university cheerleading, a whole squad tries to hit the exact same arm shape on the same music beat while keeping a balanced formation. Watching a phone video of practice tells you something looked off, but it is hard to spot which person went off on which beat and how to fix it.

CheerSync turns a rehearsal video into beat-by-beat visual feedback and lets you draft new choreography in 3D from real squad moves. Everything runs on your own computer, so no videos or songs are uploaded anywhere.

## What you can do

### (A) Review a practice video (`/analyze`)

1. **Add a video** — Analyse a practice video locally to organise every member's arms, legs and floor spots by 8-count (each group of eight beats).
2. **See who went off in each 8-count** — View the whole team or click one member's photo to jump straight to off-sync moments and lopsided formations.
3. **See the fix on your own photo and loop that moment** — Your own arm is drawn in red on your photo, while a green reference arm and white arrow appear only when the system is confident. One-count timing candidates appear in orange with a clock icon, and one click loops that clip at half speed starting two counts earlier.

### (B) Draft a new routine (`/create`)

1. **Pick a song** — Choose or upload a track to detect beats and 8-counts automatically. Pick the song section, squad size (4–12 members) and generator style (default `기본` / classic, or experimental `실제 동작 기반` / phrase-first).
2. **Build a routine from real squad clips** — Stitch real cheerleading arm, leg and stepping clips into a draft routine following squad rules (local GPU job, one at a time, ~3 min).
3. **Preview in 3D with an 8-count sheet** — Watch grey 3D dancers on a plain floor alongside a live top-down floor map and a clickable 8-count sheet.

## Glossary

Plain-English guide to terms used in cheerleading and in this tool.

| Term | Plain meaning |
| --- | --- |
| **8-count** | One group of eight music beats (counted 1 to 8). Cheer routines are built, taught and practised in 8-count chunks. |
| **Part** | A subgroup doing a different move inside the same 8-count (for example, front row kneeling while the back row stands). Each dancer is compared only against their own part. |
| **Reference dancer** | A teammate in the same part who hit the target shape cleanly and serves as the visual example. |
| **Formation** | The overall shape the squad stands in on stage (single line, two rows, V-shape, etc.). |
| **Travel** | Stepping from one formation spot to the next between phrases. |
| **Wave (canon)** | Neighbours doing the same move slightly one after another so motion ripples across the line (including canon parts offset by 1–4 counts). |
| **Hold / Snap** | A **hold** locks the arms and body still in a clean shape; a **snap** moves sharply into the next shape on the beat. |
| **2D / 3D pose** | **2D pose** finds joint positions on the flat photo (left/right, up/down); **3D pose** estimates joint positions in 3D space including depth (front/back). |

## Where things stand

Every number below comes from [`docs/rebuild/LOG.md`](docs/rebuild/LOG.md) (through 2026-12-19) or commands run directly on 2026-12-18–19.

Figures of these results (charts only, every number traced to the LOG): [`docs/figures/README.md`](docs/figures/README.md).

### Verified in code and measurements

- **Automated tests pass:** **429 of 430** Node web/domain tests pass (1 skipped; 427 in LOG `waves-eval` + 2 clip-formation tests run directly on 2026-12-18), and **161 of 162** Python tests in the classic 2D analyzer pass (1 skipped; run on 2026-12-18).
- **Fewer red flags by marking doubtful cells "unsure":** Across five standard clips (`clip-54`, `clip-37`, `clip-36`, `clip-76`, `clip-75`), camera look-alike arm pairs now grade as "near", and ambiguous reads are deferred as grey `unsure` instead of marked red. Before wave bars were excluded, red `off` arm cells dropped from **2,408 to 799** (522 deferred as unsure; pooled match-or-near **93.99%**; LOG 2026-12-18). This is a leniency trade-off checked only by AI vision models (no human ground truth yet); in a blind 60-pair AI hold-out (Codex Astra 6.3), **28 of 34** readable `off -> unsure` cells were judged the same shape, while **6 of 34** were real mistakes.
- **One-count timing candidates separated:** Out of those 799 pre-wave `off` cells, **189 cells (24%)** match the part's shape one count earlier or later (103 late, 86 early). They still count as off in the score, but show on the photo in orange with a clock icon and hedged wording (LOG 2026-12-18).
- **Green reference arm only when confident:** To avoid teaching a wrong fix, the green reference arm and white arrow appear only on five straight in-plane shapes when both the reference photo and member photo agree within 30° in 2D. On `clip-36`, photos with a green arm dropped from **18 of 29 to 5 of 29** (LOG 2026-12-18).
- **Wave (`파도타기`) bars excluded from unison grading:** Detected wave bars are no longer graded as unison, dropping arm `off` cells in those bars to 0 (`clip-36` bar 19: **11 → 0**, total clip `off` 110 → 99; `clip-100` bar 32: **21 → 0**; `clip-37` bar 15, an **AI-checked wave candidate**: **22 → 0**; non-wave standard windows `clip-54`, `clip-75`, `clip-76` are byte-identical; LOG 2026-12-18). Trade-off in v1: both arms (and legs) are left unjudged for the full wave bar.
- **Honest floor formation verdicts & lenient legs:** Formation bars with a hidden member, an unpaired visible member, or a moving squad are now marked `unknown` (not judged) instead of falsely called `symmetric`, and kneel bars project floor points from 2D knees/ankles (`164/164` non-kneel bars unchanged; LOG 2026-12-18). On `clip-75` (11 members, 3 rows, handheld), **36 of 42** formation bars are now not judged (`0/2/4/36` `sym/brk/asym/unk`, down from `36/2/4/0`); on the other four clips, verdicts are `clip-54` `23/7/0/0`, `clip-76` `25/3/0/0`, `clip-37` `34/2/3/4`, `clip-36` `38/0/1/0`. Legs check only coarse moves (stand, kneel, squat, lunge, heel kick, jump), flagging **36 of 5,167** judged counts (**0.70%**) across the five clips before wave exclusion (LOG 2026-12-17; `waves-eval` also cleared 1 leg `off` cell on `clip-37` bar 15).
- **3D routine generator (zero rule violations; CPU-proxy travel clashes, small GPU mesh check & optional waves):** The default style (`기본` / classic) had **0** rule or collision violations across 200 seeds x 2 + 50 seeds and **0.048 m/s** p90 grounded travel foot slip (LOG 2026-12-17). The opt-in experimental style (`실제 동작 기반 (시험 중)` / `--phrase-first`) builds from **691 clean 4-count whole-body phrases** (415 distinct patterns), adds `inv_v` and wider `three_rows` front-centre spacing, and swaps all clashing travel arms to narrow legal shapes (a trade-off). On a **CPU capsule approximation before rendering** (LOG 2026-12-18), tip-bounded travel arm clashes dropped on `clip-75` bars 3–10 (20 seeds) from **8.93% to 0.10%** (overall 3.60% → 2.43%, in place 2.81% → 2.78%; full-capsule travel 18.58% → 0.16%), `clip-80` (2 seeds) **4.17% → 0.00%**, and `clip-100` (2 seeds) **3.94% → 0.00%**. Optional wave 8-counts (`--wave auto|on|off`, ~9.2% for 8 bars) planned **23/24** when forced on and passed **23/23** on a detector–generator consistency check (our own `wave.find_waves` detector run on our own output; `4/4` under `auto`). **GPU render check (5 initial renders + 2 re-renders; mesh metrics and AI [Gemini] still-frame review only, no human review):** shift-in-place travel arms measured **0.00%** clash on the final mesh and both rendered waves were re-detected (0 false positives on 7 non-wave renders), but one `v_shape -> two_rows` formation change (`clip-75` s13) showed a real clash the CPU proxy missed (two members 26 cm closer than planned; 2.17% travel clash when the onset beat was not counted as travel, or 9.78% when the onset beat was counted as travel). After the follow-up fix and **2 re-renders** (`clip-75` s13 with 1 formation change + `clip-80` s1; no `three_rows` or `clip-100` re-render), travel arm contact on the mesh is **0.00%** on both (`clip-75` s13: 9.78% → 0.00%, closest pelvis gap 0.69 → 0.85 m), but `clip-75` s13's `fix5` re-render raised in-place contact from **1.84% to 2.92%** (overall 1.62% → 2.56%, because the routine changed) and **was not visually re-checked** (AI still-frame review was run on `fix3` only). In the CPU benchmark on `clip-75` (20 seeds), crossed-leg frames dropped from **616 to 134 of 14,734** (not to zero), while stiff `inv_v` `up/up` travel arms went to **0/32** (LOG 2026-12-19). In-place foot slip on the mesh (p90 0.31–0.42 m/s) is still far above the proxy's 0.00 and remains open.

### Not yet verified

- **No human or squad-member study yet.** Evaluation scores, photo overlays, wave bars and generated routines have not yet been tested with real coaches, seniors or juniors.
- **Generator checks are mostly CPU proxies plus a small AI-reviewed GPU sample (no human video review yet).** The 20-seed travel arm clash (`8.93% → 0.10%`) and wave (`23/23` internal consistency) sweeps are pre-render CPU capsule proxies, and all clashing travel arms were swapped to narrow shapes as a trade-off. In addition, **5 GPU renders + 2 re-renders** were checked on the final mesh and by **AI (Gemini) still-frame review** (`fix5`'s re-render was not visually re-checked, and no `three_rows` or `clip-100` re-render was run), but **no human or squad member has reviewed any rendered video yet**. Most phrase-first metrics come from `clip-75` bars 3–10 (plus 2 seeds each on `clip-80` and `clip-100` for travel clashes and waves); broader song coverage and a video-level hold-out are still open.
- **Visual spot checks so far are AI opinions.** Gemini and Codex Astra scores and photo inspections listed below (including the `clip-37` bar 15 wave candidate) are AI model opinions, not human validation.
- **Remaining gaps and hardware limits.** On `clip-75` (11 members, 3 rows, handheld), 36 of 42 formation bars are unjudged because someone is hidden or moving; judging only fully visible pairs is not done yet. Turns (`turn`), toe runs (`run on the toes`) and `leg lift` are not in the generator yet. The web upload button (`영상 분석하기`) still runs the older 2D analyzer, while the 3D pipeline (`services/posebench`) and `/create` 3D generation require Windows 11 with an NVIDIA CUDA GPU.

## Quick start

### Platform support (what has actually been run)

| Component | Windows 11 | macOS (Apple Silicon) | Notes |
| --- | --- | --- | --- |
| Studio web app (`apps/studio-web`, TS packages) | Tested (Node 24.16, tests/typecheck/dev) | Tested | Works on both (`/create` 3D jobs require the CUDA `posebench` setup below) |
| 3D pose, count sheet & `/create` 3D generation (`services/posebench`) | **Tested (NVIDIA RTX A6000 48 GB, CUDA 12.6)** | Not tested | `pyproject.toml` pins `torch` cu126 and `onnxruntime-gpu`; targets `"cuda"`. CPU-only runs are not tested |
| Classic 2D analyzer (`services/analyzer`, RTMO + Beat This!) | `pytest` (161 pass, 1 skipped) and `kc-analyze audio` tested; full `kc-analyze video` not benchmarked | **Tested end to end** (measured on M3 Pro) | Uses CoreML/CPU on macOS; `services/analyzer` does not bundle CUDA `onnxruntime-gpu` |

Requirements: Node.js `>= 22.18`, [uv](https://docs.astral.sh/uv/), Python 3.12 (managed by `uv`), `ffmpeg` and `ffprobe` on `PATH`.

### 1. Studio web app (Windows & macOS)

```sh
npm install
npm run dev          # http://127.0.0.1:4173
```

Without local data, the library loads a synthetic `demo` clip. Set `KC_MEDIA_ROOT` (default `~/Desktop/KC-local`) to point at your local library folder.

### 2. 3D evaluation & generation pipeline (`services/posebench`, Windows PowerShell + NVIDIA GPU)

Model weights and external repositories are never committed here. Before running SAM 3D Body:

1. Clone Meta's `sam-3d-body` repository into `$KC_MEDIA_ROOT\third_party\sam-3d-body`.
2. Request gated access to `facebook/sam-3d-body-dinov3` on Hugging Face and authenticate locally (`hf auth login` / `HF_TOKEN`). Weights download into your local Hugging Face cache on first run; YOLOX-x and RTMW-x ONNX weights download into your local `rtmlib` cache on first run.

```powershell
$env:KC_MEDIA_ROOT = "$env:USERPROFILE\Desktop\github\KC-local"
$env:PYTHONIOENCODING = "utf-8"
$env:PYTHONPATH = "$env:KC_MEDIA_ROOT\third_party\sam-3d-body"

cd services\posebench
uv sync --group sam3d

# Set KC_FPS=30 for 30 fps windows (outputs get a "_f30" suffix; default is 15 fps)
$env:KC_FPS = "30"

# Window pipeline (windows listed privately in $KC_MEDIA_ROOT\posebench\windows.tsv)
uv run python prep.py <window_or_clip>
uv run --group sam3d python run_pose.py sam3d-body-fast <window_or_clip>
uv run python run_pose.py rtmw-x <window_or_clip>
uv run python cheer_canon.py <window_id> --all
uv run python canon_eval.py <window_id>
uv run python sheet_export.py <window_id>        # writes $KC_MEDIA_ROOT\library\<clipId>\sheet.json
uv run python overlay_export.py <window_id>      # writes overlay.json/.bin + crops.json + crops/bar-*.jpg

# CLI 3D generation (also triggered from /create; add --phrase-first for experimental phrase mode)
uv run --group sam3d python generate4.py <audio.json> --writer learned --bars 8 --seed 1 --members 5 --out demo
```

### 3. Classic 2D analyzer (`services/analyzer`, macOS / Windows)

```sh
cd services/analyzer
uv sync
uv run kc-analyze video ~/Desktop/KC-local/samples/clip.mp4 --clip-id my-clip --title "My clip" [--members 5]
# Beats only (also used by /create, /create/classic and posebench):
uv run kc-analyze audio ~/Desktop/KC-local/audio/song.mp3 --out ~/Desktop/KC-local/songs/song/beats.json
```

Results land in `$KC_MEDIA_ROOT/library/<clipId>/analysis.json`. Environment variables: `KC_MEDIA_ROOT` (default `~/Desktop/KC-local`), `KC_FPS` (`posebench` sample rate, default `15`), `KC_TRIM_EDGES` (`1` default; set `0` to disable entrance/exit trimming), `KC_ANALYZER_DIR`, `KC_UV`, `KC_FFMPEG`, `KC_FFPROBE`. Full CLI options: [`services/analyzer/README.md`](services/analyzer/README.md).

### 4. Checks and tests

Commands verified on Windows 11 (2026-12-18):

```powershell
# Repo root (Windows PowerShell or macOS/Linux)
node --experimental-strip-types --test packages/*/test/*.test.ts apps/studio-web/test/*.test.ts
# 429 passed, 1 skipped (430 total; skipped test needs local provisional library or real video)
npm run typecheck

# Classic 2D analyzer tests (verified 2026-12-18)
cd services\analyzer
uv run pytest -q               # 161 passed, 1 skipped (162 total; skipped test needs local corpus analysis)

# Posebench lint & regression tests (verified 2026-12-19 in LOG)
cd ..\posebench
uvx ruff check --line-length 130 .
$env:KC_MEDIA_ROOT = "$env:USERPROFILE\Desktop\github\KC-local"
$env:PYTHONIOENCODING = "utf-8"
uv run python test_invariance_and_standard.py   # requires local KC_MEDIA_ROOT windows
```

> **Phone preview warning.** The dev server listens on `127.0.0.1` only. `npm run dev -- --hostname 0.0.0.0` lets a phone on the same Wi-Fi open the feedback view, but **anyone on that network can watch every practice video on this computer, upload videos, start GPU generation jobs and edit IDs and roles (there is no login).** Use it only on a trusted network, only while needed.

---

## Features in detail

### Practice video review (`/analyze/<clipId>`)

Primary view when `sheet.json` is present (not screenshotted here because it displays rehearsal video and member photos).

- **Feedback-first layout.** Pick the team or a member by photo at the top (`누구의 피드백을 볼까요?`) while the video stays visible beside the cards.
- **Team and member views.** The team view ranks at most three moments by how many members made the same slip, showing one photo row per count with a same-instant reference photo and a one-click `2카운트 전부터 천천히 반복` (0.5x loop) button. The member view shows one strength and up to three recurring habits.
- **Selective arm overlay on the member's own photo.**
  - **Red line:** the member's own arm in that photo.
  - **Green line + dashed white arrow:** the same-count reference teammate's arm redrawn to the member's own proportions. Drawn **only when confident** (one of 5 straight in-plane shapes, 2D reference agrees within 30°, own 2D arm does not contradict own label or already match the target within 30°). Includes a per-photo `참고 자세 숨기기/보이기` toggle.
  - **Orange line + clock icon:** a one-count timing candidate (still graded off), with hedged wording and no green arm.
  - **Grey unsure:** ambiguous arm reads are left unjudged rather than marked red.
- **Detailed tools (folded under `자세히 보기`).**
  - **Video joint overlay & practice controls:** per-frame 3D-projected joints and member badges (`관절 선`), play/pause (`Space`), 8-count loop, `0.5x` / `0.75x` / `1x` speed, mirror flip (`거울 모드`), keyboard stepping (`←`/`→` 1 count, `Shift+←`/`→` 8 counts).
  - **Graded 8-count strip & wave banners:** green (`>= 90%`), yellow (`>= 80%`), orange (`>= 70%`), red (`< 70%`), with grey cells for unjudged counts, neutral slate underlines/banners for detected wave (`파도타기`) bars (not graded as unison), and automatically trimmed `entrance`/`exit` spans.
  - **Photo count sheet (no drawn stick figures):** built from per-count video crops (`kc-crops-v1`), lenient coarse leg grading, and greyed `역할 예외 · 채점 안 함` rows for role-exempt members.
  - **Floor formation card (`이 8카운트 대형`):** top-down floor map switching between **audience view** and **squad view**, highlighting stationary full-squad symmetry slips (`>= 0.4 m`) in orange with a dashed mirror target and arrow, marking occluded or moving bars as neutral `unknown` (not judged), and showing a clip-level notice when half or more of the formation bars are unjudged.
- **Classic 2D review (`/analyze/<clipId>?view=classic`).** Used when `sheet.json` is absent: clickable ID editing (`이 사람 아님`), 4-point floor calibration, reference comparison against another clip or exported routine, and printable practice cards.

### 3D routine generator (`/create`)

Requires the local Windows 11 + NVIDIA CUDA GPU `posebench` setup.

- **Four steps & FIFO GPU queue.** (1) Pick or upload a song (`음악 파일 올리기`, beats detected in ~5–10 s), (2) pick a contiguous span of `2`, `4`, `8` or `16` eight-counts, (3) pick `4`–`12` members, (4) pick the generation style — default **`기본`** (`style: "classic"`, count-by-count learned writer) or opt-in **`실제 동작 기반 (시험 중)`** (`style: "phrase"`, `--phrase-first` whole real 4-count phrases). Jobs run **one at a time** (~3 min) with a 5-stage progress bar.
- **3D preview, floor map & 8-count sheet.** Playback tracks real beat times with grey 3D body meshes, a live floor map showing stepping paths, and a clickable 8-count sheet marking hits (`동작`), holds (`유지`), leg actions and named travel steps (`스텝 이동`), plus `다른 버전 만들기` seed retries.
- **Classic composer (`/create/classic`).** Keeps the older paused rule-based 2D generator (`packages/kc-gen`) and snippet curation (`/create/library`).

<table>
<tr>
<td width="50%" valign="top">
<img src="docs/screenshots/ui-create-sheet.png" alt="Generated 8-count sheet from /create showing hits, holds, leg actions and travel-step legend"><br>
<b>Generated 8-count sheet (<code>/create</code>).</b> Click any count to seek. Shows hits (solid top bar), holds (dotted, <code>그대로</code>), travel steps (yellow bar with step names) and leg moves synced to the 3D preview.
</td>
<td width="50%" valign="top">
<img src="docs/screenshots/ui-reference.png" alt="Reference comparison timeline marking where the clip differs from the chosen reference"><br>
<b>Reference comparison (classic player).</b> Align a clip against another clip or an exported routine by whole counts. Shown: an unrelated clip selected as reference (9% of 8-counts match, 6% by chance).
</td>
</tr>
<tr>
<td width="50%" valign="top">
<img src="docs/screenshots/ui-practice-card.png" alt="Per-member practice card with score breakdown, ranked issues and side-by-side silhouettes"><br>
<b>Per-member practice card (classic player).</b> Top ranked issues, slow-motion loop, and member vs group pose comparison. Printable, with a chat-ready text summary.
</td>
<td width="50%" valign="top" align="center">
<img src="docs/screenshots/ui-phone-practice.png" width="260" alt="Practice card on a phone-sized screen"><br>
<b>On a phone.</b> The feedback view, count sheet and practice cards work at phone width; <code>/create/classic</code> is view-only there.
</td>
</tr>
</table>

## How it works (technical details)

The web app and Python pipelines never import each other; they communicate only through versioned JSON/binary files ([`docs/rebuild/CONTRACT.md`](docs/rebuild/CONTRACT.md)) and local job queues.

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
  PB --> SH[("sheet.json · overlay.bin<br/>crops sprites")]:::file
  PB -->|"generate4 --writer learned<br/>(opt-in: --phrase-first)"| GM[("routine.json · preview.mp4<br/>kc-gen-routine-v1")]:::exp

  AN --> ML[("motion-library.json")]:::file

  subgraph WEB["Studio web · Next.js"]
    direction TB
    CS["Feedback view · photo overlay<br/>joints · formation · count sheet"]:::web
    CR["/create 3D generator<br/>GPU queue (1 at a time)"]:::web
    PL["Classic player · ID editor<br/>reference comparison"]:::web
    CRC["/create/classic<br/>older rule generator"]:::exp
  end

  SH --> CS
  GM --> CR
  CR -.->|"GPU job"| PB
  AJ --> PL
  ML -.-> CRC
  CRC -.->|"exported reference"| PL

  style WEB fill:none,stroke:#d4d4da,stroke-dasharray:6 4
```

**Current 3D evaluation pipeline (`services/posebench`, Windows 11 + NVIDIA CUDA GPU).**

| Step | Module | What happens |
| --- | --- | --- |
| Detect & track | `prep.py` | Samples frames at `KC_FPS` (15 fps default; 30 fps for `_f30` windows), detects people with YOLOX-x HumanArt, tracks with ByteTrack |
| 3D & 2D pose | `run_pose.py` | Runs `sam3d-body-fast` (SAM 3D Body, MHR70 3D keypoints) and `rtmw-x` (2D whole-body) on shared boxes |
| Stitch & trim | `session_io.py`, `track_split.py`, `track_stitch.py` | Drops bystanders, cuts ByteTrack swap points, stitches tracklets by time-based floor-aware min-cost flow (`dups=0`), trims entrance/exit walking edges (`detect_entrance_exit()`) |
| Vocabulary & legs | `cheer_canon.py`, `shape_2d.py`, `leg_eval.py` | Viterbi HMM decodes arms into 11 straight shapes, 7 folds or transit while storing competing-shape scores (`canon_v: 3`); fills missing 3D counts from 2D across 5 validated shapes; classifies legs conservatively |
| Parts, sync & waves | `canon_eval.py`, `wave.py` | Excludes entrance/exit bars and role-exempt members, clusters parts per 8-count, grades held arms (`match`, `near`, `off`, or `unsure` when local evidence supports the part's shape), and detects wave (`파도타기`) bars so they are exported as neutral instead of graded as unison |
| Formation | `formation_check.py` | Projects ground-contact feet (or 2D knees/ankles on majority-kneel bars) via homography, splits depth rows (0.5 m gap), checks row symmetry against smoothed centre lines, and marks occluded/unpaired/moving bars `unknown` |
| Export | `sheet_export.py`, `overlay_export.py` | Writes `sheet.json` (`kc-sheet-v1`), `overlay.json` + `overlay.bin` (`kc-overlay-v1`) and `crops.json` + `crops/bar-<n>.jpg` (`kc-crops-v1`) under `$KC_MEDIA_ROOT/library/<clipId>/` |

<details>
<summary><b>Classic 2D analyzer pipeline (<code>services/analyzer</code>)</b></summary>

Pose and tracking output is cached (`poses.raw.json`); `kc-analyze reapply` recomputes identity, floor and judgement without re-running pose estimation.

| Step | What happens |
| --- | --- |
| Ingest | `ffprobe`, audio extraction |
| Beats | Beat This! produces beats, downbeats, BPM, 8-counts and sections (also used by `posebench` and `/create`) |
| Pose | RTMO (COCO-17) via `rtmlib` and `onnxruntime` (optional top-down `rtmpose-l` refinement) |
| Track & identity | ByteTrack + Hungarian stitching into member slots (`idConfidence`, `ids.json`) |
| Floor | 4-point homography you click, or an approximate `auto-feet` estimate |
| Judge | Pattern/hold detection, half-beat grading (arm 10/20/35 deg, leg 7/12/20 deg, timing 0.03/0.06/0.10 s with Rayleigh lock guard, formation 0.15/0.30/0.45 m), events and summary |

**Reference comparison** (`packages/kc-eval/src/reference`) aligns two `kc-analysis-v3` beat grids by whole counts in the browser and compares every member per half-beat without editing `analysis.json`.

</details>

<details>
<summary><b>Experimental 3D choreography generation (<code>/create</code> and <code>/create/classic</code>)</b></summary>

1. **Default 3D generator (`/create` `기본` -> `services/posebench/generate4.py --writer learned`).** Learns arm transitions, holds and leg tracks from decoded squad windows while enforcing hard rules (0 violations). Lower bodies are chained by dynamic programming over contiguous 4-/2-/1-count real clips and verified standing (`check_real_stand`); straight arms aim in a floor-level frame and hands stay straight; formation changes use staggered rows, 95 upright foot-lifted stepping clips (298 mirrored/reversed) and a differentiable leg solver to keep planted feet steady.
2. **Experimental phrase-first generator (`/create` `실제 동작 기반 (시험 중)` -> `generate4.py --writer learned --phrase-first`).** Plans in-place 4-count half-bars as whole real phrases from `phrases.py` (691 clean instances, 415 distinct patterns), adds a support-foot join filter (`SUPPORT_JOIN_MAX_M = 0.15 m`) + root alignment, plans wider/staggered formations (`arm_clear=True`, 1.80 m spacing including even `three_rows` front-centre pairs, adds `inv_v`, no 6+ single line), swaps clashing travel arms to narrow legal shapes, and supports an optional wave 8-count (`--wave auto|on|off`). Remains opt-in until a human A/B comparison.
3. **Classic composer (`/create/classic`, `packages/kc-gen`, paused).** Older rule-based 2D silhouette generator over `kc-motion-lib-v1`; kept for `/create/library` curation.

</details>

## Detailed measurements

All numbers come from [`docs/rebuild/LOG.md`](docs/rebuild/LOG.md) (through 2026-12-19) or commands run on 2026-12-18–19. **Measured pipeline outputs and AI (Gemini / Codex Astra) visual opinions are kept separate; no human validation has been run yet.**

### 1. Measured results — 3D evaluation & generation (`services/posebench`, `apps/studio-web`, Windows 11 + RTX A6000)

| What | Measured value | Date | Source |
| --- | --- | --- | --- |
| Automated checks (Windows 11) | Node `packages/*/test/*.test.ts` + `apps/studio-web/test/*.test.ts`: **429 pass / 1 skipped** (430 total; 427 in LOG `waves-eval` + 2 clip-formation tests; 2026-12-18); `analyzer` pytest **161 pass / 1 skipped** (162 total; 2026-12-18); `posebench` `ruff` + `test_invariance_and_standard.py` + `test_formation_eval.py` + `test_formation_gen.py` + `test_waves_eval.py` + `test_waves_gen.py` + `test_travel_mesh.py` pass (2026-12-19) | 2026-12-18 / 19 | Direct run + LOG |
| Arm red-flag reduction via `near` & `unsure` deferral (`canon_eval.py`, 5 standard windows, 13,848 initial judged cells) | Look-alike `near` + ambiguous `unsure` (`canon_v: 3`, before wave exclusion): red `off` cells **2,408 -> 1,373 -> 903 -> 799**, `unsure` **522**, pooled match-or-near **93.99%**. Of 799 pre-wave `off` cells, **189 (24%)** are 1-count timing candidates (103 late, 86 early). Not human ground truth: blind AI hold-out (section 2 below) found **6 of 34** readable `off -> unsure` cells were real mistakes | 2026-12-18 | LOG (look-alike, eval-unsure, unsure-fix, timing) |
| Wave detection & neutralisation (`wave.py`, `sheet_export.py`) | Wave bars no longer graded as unison (v1 trade-off: both arms & legs neutral for full bar). `clip-36` bar 19 arm `off` **11 -> 0** (clip `off` 110 -> 99, match-or-near 94.54% -> 94.94%); `clip-100` bar 32 arm `off` **21 -> 0**, leg `off` 1 -> 0; `clip-37` bar 15 (**AI-checked wave candidate**) arm `off` **22 -> 0**, leg `off` 1 -> 0. Non-wave windows (`clip-54`, `clip-75`, `clip-76`) 100% byte-identical | 2026-12-18 | LOG (waves-eval) |
| Selective green reference arm (`OverlayStill`, `clip-36`) | After gating to 5 straight in-plane shapes + 30° 2D agreement: green arm drawn on **5 of 29 photos** (down from 18 of 29; mostly folded shapes excluded). Across 5 clips, **6.1%** (353/5,799) of straight-arm sheet labels contradicted 2D keypoints (>67.5°) | 2026-12-18 | LOG (photo-overlay, overlay-trust) |
| Floor formation verdicts (`formation_check.py`, `sheet_export.py`, `sym/brk/asym/unk` per bar) | Occluded/unpaired/moving bars now `unknown` instead of `symmetric`; 2D knee/ankle floor points on kneel bars (`164/164` non-kneel bars unchanged). `clip-54` **23/7/0/0** · `clip-75` **0/2/4/36** (was 36/2/4/0; **36 of 42** bars not judged) · `clip-76` **25/3/0/0** (was 24/4/0/0) · `clip-37` **34/2/3/4** (was 37/3/3/0) · `clip-36` **38/0/1/0** (was 37/1/1/0) | 2026-12-18 | LOG (formfix) |
| Lenient legs & role exemptions (`leg_eval.py`, `roles.json`) | Pooled 5 windows (pre-wave): **5,167/10,250** judged (50.4%), leg `off` **109 -> 36** (**0.70%**), intentional `level` **18**. After role-exempt (`clip-37` m3, `clip-76` m5): `clip-37` leg `off` **25 -> 2** (then 1 more cleared on wave bar 15), broken formation bars **6 -> 3** (then `2` after `formfix`) | 2026-12-17 / 18 | LOG (legeval, roleexempt, formfix, waves-eval) |
| Pose model comparison (6 hard windows, 10,859 person-frames, 15 fps) | SAM 3D Body: **11.33** L/R swaps/1k, **4.05** orientation blinks/1k (vs 37.4–74.2 / 13.9–32.5 across 5 other models). `sam3d-body-fast`: 4.7 vs 1.3 crops/s full (0.13 px median diff) | 2026-12-15 | LOG v4 P1 |
| 2D fallback (`shape_2d.py`) & practice vs stage costumes (`clip-54`, 30 fps) | 5 enabled classes: **0.918–0.989** agreement with SAM 3D Body labels (not human ground truth; held-out `clip-76`+`clip-37`, 7,047 3D counts). Practice vs costumes: implausible frames **1.1% vs 10.1%**, straight-arm elbow bend median **13.2 vs 20.0 deg** | 2026-12-17 | LOG (9) |
| Default 3D generator (`generate4.py`, `classic` path) | **0** rule/collision violations (200 seeds x 2 + 50 seeds), **55%** of counts in 4+-count contiguous lower-body phrases, arm torso crossings **92 -> 0**. Formation changes **1.57–1.76/min** (real baseline 1.68/min), travel foot slip p90 **0.048 m/s** (0.079 m/s, max 0.59 m/s after contiguous lower-body update). Held-out next-pair perplexity **57.44** (7 squad windows) | 2026-12-17 / 18 | LOG (9), travelfix, gen-phrase |
| Experimental phrase-first generator (`--phrase-first`, CPU capsule proxy + 5 GPU renders / 2 re-renders) | Catalogue **691** clean instances (275 squad, 416 tutorial; 415 distinct patterns); in-place half-bars from one contiguous phrase **0% -> 100%**, **0** rule violations (20 seeds). Support-foot join shifts **129 -> 66/229** unanchored (34 -> 12 anchored), side swaps **12 -> 0**; rendered-mesh join speed p90 **0.446 m/s** (smoother, not discontinuity-free). Travel arm-clash narrowing (`gen-formation2`, all clashing travel arms swapped to narrow legal shapes, CPU capsule proxy): `clip-75` (20 seeds) tip-bounded overall **3.60% -> 2.43%**, static **2.81% -> 2.78%**, **travel 8.93% -> 0.10%** (full travel **18.58% -> 0.16%**; earlier `gen-armclash` run: overall 7.75% -> 3.56%, travel 26.6% -> 8.8%); `clip-80` (2 seeds) travel **4.17% -> 0.00%** (full 27.08% -> 0.00%); `clip-100` (2 seeds) travel **3.94% -> 0.00%** (full 25.98% -> 0.00%). Optional waves (`waves-gen2`, CPU proxy; 2/2 rendered waves re-detected on the mesh): `wave="on"` **23/24** planned, **23/23** detector–generator consistency check (our own detector on our own output; steps `{0.75: 16, 0.5: 7}`, `clip-75` tip 2.35%); `wave="auto"` **4/24** planned, **4/4** consistency check (300-seed rate 0.097 vs 0.092 target). GPU mesh checks (`render-check` 5 renders + `travel-mesh-fix…fix5` 2 re-renders; only 1 formation change re-rendered, no `three_rows` or `clip-100` re-render; `fix5` not visually re-checked): shift travel **0.00%** on the mesh; on `clip-75` s13 (`v_shape -> two_rows`), the initial mesh clash was **2.17%** excluding the onset beat and **9.78%** counting the onset beat as travel, dropping to **0.00%** after the fix (min pelvis **0.690 -> 0.854 m**), while in-place mesh contact rose **1.84% -> 2.92%** in `fix5` (overall **2.83% -> 1.62% (`fix3`) -> 2.56% (`fix5`)**, routine changed); `clip-80` s1 travel **1.05% -> 0.00%** (min pelvis **1.026 -> 1.147 m**, wave bar 25 re-detected). In the `fix5` CPU benchmark (`clip-75`, 20 seeds), crossed-leg frames dropped **616 -> 134 / 14,734** (not zero), `inv_v` `up/up` travel arms dropped **9/32 -> 0/32**, and travel tip was **0.05%** (`clip-80`/`clip-100` 2 seeds: **0.00%** travel, **8/1,096** and **16/992** crossed-leg frames). In-place mesh foot slip p90 **0.305–0.416 m/s** (proxy 0.000) remains open | 2026-12-18 / 19 | LOG (gen-wholebody, gen-seams, gen-armclash, gen-formation2, waves-gen2, render-check, travel-mesh-fix…fix5) |

<details>
<summary><b>Earlier 2D pipeline (<code>services/analyzer</code>) & reference comparison (<code>@kc/eval</code>)</b></summary>

| What | Measured value | Date | Source |
| --- | --- | --- | --- |
| Beat-grid timing lock (`clip-54`, 1,332 stop points) | True grid R = **0.303** (`p ~ 1e-53`) vs x0.94 / x1.06 grids R = 0.046 / 0.022; 5 clips R 0.15–0.36 (`clip-82`, `clip-84` no lock -> `null`) | 2026-12-13 | LOG A1 + A2 |
| 2D corpus & motion library | 24 clips in v1 (0 failures) + 14 frontal clips in v2 -> 206 moves, 1,598 snippets, 165 transitions (Apple M3 Pro RTMO-m ~7–8 fps) | 2026-12-13 / 14 | LOG A4, A7, A9 |
| Reference comparison (`@kc/eval/reference`) | Self-reference noise floor **2.0%** flagged "different". Injecting 45 deg left-arm rotation in bars 11–14 raises left-arm MISS **2% -> 76%** inside (2% outside, right arm 0%). Unrelated choreographies: 59–75% differ | 2026-12-13 | LOG W8, W8b |
| Classic `/create/classic` generator (2 songs, 8 dancers, 4 seeds) | Chorus cells 100% real phrases, 0 back-to-back repeats, beat-arrival error median 14.5–17 ms (internal consistency only) | 2026-12-13 | LOG W4/W5, G1 |

</details>

### 2. AI visual spot checks (Gemini & Codex Astra opinions — not human validation)

These checks used AI vision models inspecting frames or crops; they are noisy automated spot checks, not human ground truth.

| What (AI opinion) | AI-judged result | Date | Source |
| --- | --- | --- | --- |
| `unsure` arm deferral hold-out (Codex Astra 6.3, 60 blind pairs) | Moved `off -> unsure`: **28 of 34** readable (**82%**) were the same shape, 6 were real slips. Still `off`: 8 of 14 readable different, 6 same/sloppy (some decoding errors remain) | 2026-12-18 | LOG (eval-unsure) |
| Leg slip & level spot check (Gemini, 20 + 10 random samples) | Remaining leg `off`: **19 of 20** real leg differences; `level`: **10 of 10** genuine centre or mirror-pair level parts | 2026-12-17 | LOG (legeval) |
| 13 basic tutorials & reference dancer arms (Gemini) | 3,418 tutorial arm-counts: **0.693 exact / 0.730 coarse**. `clip-54` centre 192 arms: **0.724 exact** (second AI pass ceiling 0.905) | 2026-12-16 / 17 | LOG (7), (9) |
| Three-row tracking, symmetry & part spot checks (Gemini) | `clip-75` outside-squad frames **590 -> 66**, member swaps **36% -> 12%**, empty slots 18% -> 28%. Floor symmetry **11 of 12** right (1 borderline). `clip-54` parts **7 of 8** bars agreed | 2026-12-17 | LOG (9) |
| Phrase-first vs old generator (Codex Astra 6.3, subjective AI rating) | Side-by-side vs real video: old **4/10** vs phrase-first **6.5/10** (**6/10** after seam fix, 0.25 s stills) | 2026-12-18 | LOG (gen-wholebody, gen-seams) |

## Limitations

- **No human or squad-member validation yet.** No coach, judge or club-member study has been run for evaluation or generation.
- **3D pose & costume errors.** SAM 3D Body compresses arm elevation, softens straight elbows under wide stage sleeves, and still struggles with folded shapes (behind head / beside ear) and occluded back rows.
- **Tracking swaps & hidden back rows in dense multi-row footage.** `clip-75` (11 members, 3 rows, handheld) still had 12% swapped member-frames and 28% empty slots in the AI check, and 36 of its 42 formation bars are now unjudged (`unknown`).
- **Upload vs 3D GPU split.** The web upload button (`영상 분석하기`) currently runs the older 2D `services/analyzer`; the 3D count sheet and `/create` 3D generation require Windows 11 with an NVIDIA CUDA GPU.
- **Generation gaps.** Turns (`turn`), toe runs (`run on the toes`) and `leg lift` are omitted. The 20-seed narrowed travel arm (`8.93% -> 0.10%`) and wave (`23/23` internal consistency) sweeps are pre-render CPU capsule proxies; 5 GPU renders + 2 re-renders were checked on the final mesh and by AI (Gemini) still-frame review (`fix5`'s re-render was not visually re-checked, with no `three_rows` or `clip-100` re-render), and no human or squad member has reviewed any rendered video yet. In-place mesh foot slip (p90 0.31–0.42 m/s vs proxy 0.00) remains open, and most phrase-first metrics come from `clip-75` bars 3–10 (plus 2 seeds each on `clip-80` and `clip-100`).
- **No publication yet.** Targets HCI venues (UIST / CHI), with no user study in this repository. Copyright of any videos or audio you analyse is your responsibility.

## Data and privacy

- Videos, audio, model weights, per-clip analyses (`analysis.json`, `sheet.json`, `overlay.*`, `crops/*`), generated previews/routines and motion libraries stay in `KC_MEDIA_ROOT` (default `~/Desktop/KC-local`) and are git-ignored.
- This repository contains no videos, audio, checkpoints, real analysis JSON, camera frames, or real club, school, song, video or people names. Text uses neutral aliases (`clip-54`, `clip-75`, …) only.

## Repository layout

```text
apps/studio-web/          Next.js 16, React 19, Tailwind 4, Canvas 2D: feedback-first /analyze view,
                          photo arm overlay, photo count sheet, joint overlay, formation card,
                          /create 3D GPU generator, /create/classic, classic player, local API & queues
packages/shared-domain/   TS types and validating parsers (kc-sheet-v1, kc-gen-routine-v1, kc-analysis-v3,
                          kc-ids-v1, kc-motion-lib-v1, kc-motion-curation-v1), routine DSL, formations, homography
packages/kc-eval/         pose labels, routine evaluation, browser reference comparison (reference/)
packages/kc-gen/          older rule-based routine generator, 8-count sheet, reference export (paused)
services/posebench/       Python 3.12 + uv (CUDA): SAM 3D Body + RTMW-x, swap-cutting tracker & entrance/exit
                          trimming, cheer vocabulary, part/leg evaluation, floor symmetry, sheet/overlay/crop
                          export, learned & phrase-first 3D routine generator
services/analyzer/        Python 3.12 + uv: RTMO 2D pose, ByteTrack, identity, floor, Beat This!, judgement (kc-analyze)
docs/rebuild/             CONTRACT, PLAN*, BACKLOG, LOG, HANDOFF, corpus notes
docs/screenshots/         UI captures (3D grey meshes, floor maps, plain UI or silhouettes; no camera frames or real names)
```

| Format | Holds | Written by -> read by |
| --- | --- | --- |
| `kc-sheet-v1` | Per-count arm/leg shapes (`inferL`/`inferR`, `entrance`/`exit`, `unsure`, `roleExempt`), part splits, detected `waves`, row-aware floor formation (including `unknown`), summary | `services/posebench/sheet_export.py` -> `studio-web` `/analyze` |
| `kc-overlay-v1` | Per-frame 19-joint normalised 2D projections (`overlay.json` + int16 `overlay.bin`), occlusion flags | `services/posebench/overlay_export.py` -> `studio-web` video & photo overlays |
| `kc-crops-v1` | Manifest (`crops.json`) + per-8-count photo sprite sheets (`crops/bar-<n>.jpg`) | `services/posebench/overlay_export.py` -> `studio-web` photo count sheet |
| `kc-gen-routine-v1` | Generated 8-count arm/leg/jump/travel notation, staggered formations, travel events, real beat times | `services/posebench/generate4.py` -> `studio-web` `/create` |
| `kc-analysis-v3` | 2D keypoints, members, beat grid, floor homography, half-beat judgements, events, summary | `services/analyzer`, `kc-gen` -> `studio-web`, `kc-eval`, `posebench` |
| `kc-ids-v1` | Human ID edits (merge, rename, split, exclude, role-exempt) | `studio-web` -> `services/analyzer` `reapply` |
| `kc-motion-lib-v1` | Mined 2D holds, phrases and transitions | `services/analyzer` `motionlib` -> `kc-gen` (`/create/classic`) |
| `kc-motion-curation-v1` | Snippet approve, reject, relabel | `studio-web` (`/create/library`) -> `services/analyzer`, `kc-gen` |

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

CheerSync(치어싱크)는 대학 응원단 연습 영상을 **내 컴퓨터에서만** 분석해 박자별 피드백을 보여 주고, 새 안무 초안도 3D로 미리 만들어 보는 연구용 도구입니다. 연습 영상을 분석하면 8카운트마다 누가 어디서 어긋났는지 찾고, 본인 사진 위에 지금 팔(빨간 선), 확신할 때만 참고 팔(초록 선)과 흰 화살표, 1카운트 박자 어긋남 후보(주황색 + 시계 아이콘)를 표시하며 2카운트 전부터 천천히 반복 재생할 수 있습니다. `/create`에서는 곡을 골라 실제 응원단 동작 조각으로 3D 안무 초안과 8카운트 악보를 만듭니다(기본 `기본` 방식과 시험 중인 `실제 동작 기반` 선택 가능). 영상·음원·모델 가중치는 내 컴퓨터에만 남으며, 사람·응원단원 검증은 아직 진행하지 않았습니다.

</details>
