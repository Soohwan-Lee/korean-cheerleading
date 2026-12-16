<div align="center">

<img src="docs/mark.svg" width="72" alt="CheerSync mark">

# CheerSync

**Beat-level sync coaching for Korean university cheerleading clubs, from one rehearsal video, entirely on your own machine.**

[![License: MIT](https://img.shields.io/badge/license-MIT-17171a)](LICENSE)
![Tests](https://img.shields.io/badge/tests-263%20node%20%2B%20138%20python%20passing-13795b)
![Platform](https://img.shields.io/badge/platform-macOS%20(Apple%20Silicon)-111827?logo=apple)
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

A cheerleading routine is judged on whether everyone hits the same pose on the same beat. Watching a phone video of practice, a junior can see that something was off but not where, when or by how much. CheerSync turns a rehearsal video into specific feedback: which 8-count, which limb, how many degrees or milliseconds off, with a short clip to repeat.

## What it does

- **Analyses any rehearsal video offline.** Persistent member IDs, a measured beat grid, and half-beat judgements of arm angle, leg angle, stop-point timing and formation, with automatic handling of unison, mirror, canon/wave, level and formation-change sections.
- **Coaches instead of only scoring.** Practice points ranked by impact, a printable per-member practice card, an 8-count timeline, and explicit "check this" flags where the tracker may have swapped two people.
- **Compares against a reference choreography.** Another analysed clip or an exported routine is aligned to the beat grid and overlaid, with "left arm +36 deg higher" or "1 count early" per 8-count.
- **Everything stays local.** Videos, audio, model weights and analyses live on your computer (`KC_MEDIA_ROOT`), never in this repository.
- **Experimental:** builds 8-count routines from real motion phrases mined from analysed videos. Generation is paused, see [Project status](#project-status).

## Features

**Count sheet** (above). Each member's arms are read as cheer shapes (손허리, T, high and low diagonals, …) once per count and compared with the shape most of their part does. A colour strip has one cell per 8-count (green matches, then yellow, orange, red); the open 8-count lists the moves to check in plain words with a figure of the expected and the actual arm, and the sheet below shows every member's arm per count. Arms the 3D model could not see but the 2D silhouette could read are tagged 추정 (estimate); counts nobody can judge are hatched. Videos with a count sheet are listed first on the home page.

**Earlier review room.** A dark, video-first player: the stage, a transport row, and a timeline with one row per member (score colour per 8-count, issue markers) under a shared playhead. A side rail holds the team score and three practice points. "ID check" spans where a number may have jumped to another person are gathered in one notice that opens the full list (one click to say "not this person"); unassigned tracks are labelled only inside the ID editor. Overlays, playback options and the ID editor sit in one tools menu. Four clicks on the stage floor turn pixel positions into metres for the formation score, and members who obviously do a different role (a soloist) are suggested for exclusion and need a human yes.

<table>
<tr>
<td width="50%" valign="top">
<img src="docs/screenshots/ui-reference.png" alt="Reference comparison: a lane on the timeline marks where the clip differs from the chosen reference"><br>
<b>Reference comparison.</b> Align a clip to another clip or an exported routine by whole counts and see, per 8-count, what differs. Shown: an unrelated clip picked as reference; the tool says the two do not look like the same choreography (9 % of 8-counts match, 6 % by chance).
</td>
<td width="50%" valign="top">
<img src="docs/screenshots/ui-practice-card.png" alt="Per-member practice card with the score breakdown, ranked issues and side-by-side silhouettes"><br>
<b>Per-member practice card.</b> The top issues by frequency times severity, a slow-motion loop (when the video is on this machine), and the member's pose next to the other members' typical pose. Printable, with a text version for a group chat.
</td>
</tr>
<tr>
<td width="50%" valign="top">
<img src="docs/screenshots/ui-create.png" alt="Routine composer: mannequin dancers on a dark stage, a transport row, an 8-count sequencer with a waveform per clip, and a count inspector"><br>
<b>Routine composer (experimental).</b> A song's beat grid, a real mined phrase per 8-count laid out like a sequencer, playback with neutral mannequin figures, per-count editing and an 8-count sheet export. A review page lets you approve, reject or relabel the mined snippets; decisions stay on your machine.
</td>
<td width="50%" valign="top" align="center">
<img src="docs/screenshots/ui-phone-practice.png" width="260" alt="The practice card on a phone-sized screen"><br>
<b>On a phone.</b> Practice cards and the player work at phone width; the routine builder is view-only there.
</td>
</tr>
</table>

## How it works

The web app and the analyser never import each other. The only contract between them is a set of JSON file formats ([`docs/rebuild/CONTRACT.md`](docs/rebuild/CONTRACT.md)).

```mermaid
flowchart LR
  classDef src fill:#ffffff,stroke:#8b8b96,color:#17171a
  classDef py fill:#f1f1f3,stroke:#5b5b66,color:#17171a
  classDef file fill:#ffffff,stroke:#d4d4da,color:#17171a
  classDef web fill:#eef1fc,stroke:#3451d1,color:#17171a
  classDef exp fill:#ffffff,stroke:#8b8b96,color:#5b5b66,stroke-dasharray:4 3

  V([Rehearsal video]):::src --> AN
  S([Song]):::src --> AN
  AN["<b>Analyzer</b><br/>Python"]:::py
  AN --> J[("analysis.json")]:::file
  AN --> L[("motion library")]:::file

  subgraph WEB["Studio web · Next.js"]
    direction TB
    P["Player · coaching<br/>practice cards"]:::web
    R["Reference<br/>comparison"]:::web
  end

  J --> P
  J --> R
  L -.-> G["Routine builder<br/>experimental"]:::exp
  G -.->|"exported routine"| R

  style WEB fill:none,stroke:#d4d4da,stroke-dasharray:6 4
```

**Analyser pipeline** (`services/analyzer`). Pose and tracking output is cached (`poses.raw.json`), and `kc-analyze reapply` re-runs identity, floor and judgement without running pose estimation again.

```mermaid
flowchart LR
  classDef step fill:#f1f1f3,stroke:#5b5b66,color:#17171a
  classDef out fill:#ffffff,stroke:#d4d4da,color:#17171a

  A["Ingest"]:::step --> B["Beats"]:::step
  A --> C["Pose"]:::step
  C --> D["Track"]:::step
  D --> E["Identity"]:::step
  E --> F["Floor"]:::step
  B --> G["Judge"]:::step
  E --> G
  F --> G
  G --> H[("analysis.json")]:::out
```

| Step | What happens |
| --- | --- |
| Ingest | `ffprobe`, audio extraction |
| Beats | Beat This! gives beats, downbeats, BPM, 8-counts and sections |
| Pose | RTMO (COCO-17) through `rtmlib` and onnxruntime |
| Track | ByteTrack |
| Identity | Stitches tracks into stable member slots, writes `idConfidence` and `ids.json` |
| Floor | 4-point homography you click, or an automatic estimate from the feet |
| Judge | Pattern detection, hold detection, half-beat scoring, events, summary |

**Judging.** Half-beat windows. Arm and leg segment angles (image plane, smoothed, corrected for body yaw by shoulder width, confidence-weighted) are compared with the leave-one-out circular mean of the other members doing the same move; arms only while the wrists are held. Bands: arm 10 / 20 / 35 deg, leg 7 / 12 / 20 deg, timing 0.03 / 0.06 / 0.10 s, position 0.15 / 0.30 / 0.45 m, worth 100 / 80 / 50 / 0 points. Timing is graded only when stop points are statistically locked to the beat grid (Rayleigh p < 0.01, R >= 0.10, at least 30 stops); otherwise it is `null` and the reason is recorded. Occlusion, low confidence and role-exempt members abstain instead of scoring.

**Reference comparison** (`packages/kc-eval/src/reference`). Two clips' beat grids are aligned by whole counts (automatic estimate plus a manual offset), then every member is compared with the reference at each half-beat. If the automatic alignment is not clearly above chance the UI says the clips do not look like the same choreography. It runs in the browser and never writes to `analysis.json`.

<details>
<summary><b>Routine builder pipeline (experimental)</b></summary>

```mermaid
flowchart LR
  classDef step fill:#f1f1f3,stroke:#5b5b66,color:#17171a
  classDef out fill:#ffffff,stroke:#d4d4da,color:#17171a

  CO([Corpus clips]) -->|"kc-analyze batch"| AJ[("analysis.json x N")]:::out
  AJ -->|"kc-analyze motionlib"| ML[("motion-library.json")]:::out
  CUR([Human review]) -.-> ML
  SG([Song + beat grid]) --> PL["Phrase casting<br/>one real phrase per 8-count"]:::step
  ML --> PL
  PL --> RE["Realize on the beats"]:::step
  RE --> O1[Silhouette playback]
  RE --> O2[8-count sheet .md]
  RE --> O3[Reference JSON]
```

The library holds one-beat holds, leg classes (stand, wide, step, kneel, crouch, lift) and 8- and 4-count phrases cut from analysed clips, excluding spans where identity confidence is low or the member is role-exempt. The generator is rule-based (no learned model): it scores each mined phrase by quality, agreement among members, arm-change count versus section energy, repeat avoidance and a penalty for phrases that mostly hold one pose.

</details>

## Quick start

Requirements: Node.js 22.18+, [uv](https://docs.astral.sh/uv/), `ffmpeg` and `ffprobe` on `PATH`. The analyser was developed and measured on macOS (Apple Silicon) only. The web app's tests, typecheck, build and dev server have also been run on Windows 11; the analyser has not.

```sh
npm install                                    # web app + TypeScript packages
(cd services/analyzer && uv sync)              # analyser (rtmlib, onnxruntime, ...)
npm run dev                                    # http://127.0.0.1:4173
```

Analyse a video from the library page ("영상 분석하기": upload or pick, one job at a time, progress and cancel included), or from the terminal:

```sh
cd services/analyzer
uv run kc-analyze video ~/Desktop/KC-local/samples/clip.mp4 --clip-id my-clip --title "My clip" [--members 5]
```

Results land in `$KC_MEDIA_ROOT/library/<clipId>/analysis.json` and appear in the library. Environment variables: `KC_MEDIA_ROOT` (default `~/Desktop/KC-local`), `KC_ANALYZER_DIR`, `KC_UV`, `KC_FFMPEG`, `KC_FFPROBE`. All CLI options: [`services/analyzer/README.md`](services/analyzer/README.md).

```sh
npm test                                       # Node tests
(cd services/analyzer && uv run pytest -q)     # analyser tests
npm run typecheck && npm run build
```

> **Phone preview, with a warning.** The dev server listens on `127.0.0.1` only. `npm run dev -- --hostname 0.0.0.0` lets a phone on the same Wi-Fi open the practice cards, but **then anyone on that network can watch every practice video on this computer, upload videos and change IDs and roles (there is no login).** Use it only on a trusted network, only while needed.

## Results so far

Only values measured with this repository's code and written to [`docs/rebuild/LOG.md`](docs/rebuild/LOG.md) are listed (2026-12-13 unless noted). They show that the system behaves as designed. **They are not agreement with human judges, which has never been measured.**

| What | Value | Source in LOG |
| --- | --- | --- |
| Automated tests | Node 263 pass + 1 skipped (2026-12-15, design overhaul, Windows 11); Python 138 pass (2026-12-13). A clean clone with an empty `KC_MEDIA_ROOT` also passed (then Node 258 + 1 skipped, Python 125 + 1 skipped; those skip without local data) | P1 audit, G1, design overhaul |
| Beat grid really matches the movement (clip-54, 1332 stop points) | True grid R = 0.303 (p ~ 1e-53); grids at x0.94 / x1.06 tempo R = 0.046 / 0.022; their timing scores 43.2 / 39.0 sit at chance (39.3) | A1 + A2 |
| Timing lock | Per-beat R 0.15 to 0.36 on 5 clips, half-beat R 0.04 to 0.13. Two clips (clip-82, clip-84) have no lock, so timing is `null` there | A1 + A2 |
| Tempo bug fixed | Beat slots had slipped about every 90 beats; now clip-36 156.9, clip-54 157.0, clip-66 165.0 BPM, beat residual sd 11 to 17 ms after a linear fit | A1 + A2 |
| Identity stability (no ground truth; proxy) | Member-frame coverage clip-54 69.2 to 86.3 %, clip-66 70.6 to 79.7 %; possible swaps are listed in `events.idUncertain` | A5 |
| Speed | RTMO-m pose stage about 7 to 8 fps standard, about 2 fps with `--quality high` (Apple M3 Pro, other work running) | A4 |
| Corpus | 24 clips analysed (19 performances, 5 tutorials), 0 failures; library 198 moves, 1348 snippets (98 eight-count and 121 four-count phrase snippets) | A7, A7b |
| Reference comparison, noise floor | Reference = the clip itself: half-beats flagged "different" 23.1 % to 2.0 % after the fix (cause: one person versus the group consensus, legs only) | W8b |
| Reference comparison catches what it should | Rotating the reference's left arm 45 deg in bars 11 to 14: left-arm MISS 2 % to 76 % inside those bars, 2 % outside, right arm (control) 0 %. A reference shifted by one count reads "1 count early" | W8, W8b |
| Against a different choreography | Three other clubs' versions of the same song and one generated routine: 59 to 75 % of half-beats differ, and every automatic alignment is flagged below the confidence bar | W8, W8b |
| Generator, internal consistency (2 songs, 8 dancers, 4 seeds) | Chorus cells 100 % real phrases, 0 back-to-back repeats, beat-arrival error median 14.5 to 17 ms. "Monotonous" 8-counts (one pose on 6+ of 8 counts) were 56 to 65 %; a penalty brings them to 29 to 35 % and distinct poses per 8-count from 2.4 to 2.8-2.9. Measured on generated keypoints; says nothing about whether it looks good | W4/W5, G1 |

## Limitations

- **Scores are unvalidated.** No human-judge or ground-truth comparison exists. Analysis runs at 15 fps (one frame is 67 ms against a 30 ms PERFECT band), so a single stop's timing is noisy and only aggregates mean much. A constant camera or audio delay cannot be separated and is reported as a latency estimate.
- **Identity can still swap.** Crossings, occlusion and crew on stage can swap numbers or let a non-member take a slot. Dense formations of 15 or more and small, distant dancers are missed. Verified by eye on a few clips only.
- **One camera, image-plane angles.** Angles depend on viewing direction and body rotation; yaw correction is a shoulder-width heuristic. Formation distances are metric only after a 4-point floor calibration. The automatic floor gives a lateral-only, approximate formation score that is excluded from the total and is wrong on yawed, stair or moving-camera footage without warning.
- **Tempo edge cases.** Tutorial clips with speech have sparse beat grids, and one clip (clip-64) is probably half-time. A suggest-only check flags it; it was set after seeing one positive case and was not verified by ear.
- **Reference comparison** has no same-choreography agreement number yet, because no clip in the library shares a choreography with another. It aligns whole counts only, leg columns are the least reliable, and the mirrored-reference option has not been tried on real data.
- **Generation is not usable yet** (see below): rule-based, small library (about 11 to 13 distinct phrases per song), pose names are automatic labels from arm angles, about 30 % of 8-counts are still mostly one held pose, and it has never been user-tested.
- **No research result yet.** The project aims at HCI venues (UIST / CHI) but this repository contains no user study.
- **The analyser has only been run on macOS** (the web app also on Windows 11). Copyright of songs and videos you analyse is your responsibility.

## Project status

| Track | State |
| --- | --- |
| **Evaluation** (analysis, coaching, reference comparison) | **Main focus.** Working end to end on 24 clips; open work is validation and robustness, see Limitations |
| **Generation** (routine builder, motion library) | **Experimental, paused.** First hands-on use judged it not yet usable. The code, tests and measurement script (`packages/kc-gen/scripts/measure-generation.ts`) stay, nothing new is being built on it |

Decisions, numbers and failures in order: [`docs/rebuild/LOG.md`](docs/rebuild/LOG.md). Open work: [`docs/rebuild/BACKLOG.md`](docs/rebuild/BACKLOG.md).

## Data and privacy

- Videos, audio, model weights, per-clip analyses (`analysis.json`), the motion library and curation decisions stay in `KC_MEDIA_ROOT` (default `~/Desktop/KC-local`) and are git-ignored. Analysis and the web app run locally; the model weights are downloaded once on first use.
- The current tree contains no videos, audio, checkpoints, real analysis JSON, personal paths, or camera frames. Test fixtures are synthetic. Screenshots show the UI, synthetic data, mannequin silhouettes or stick-figure overlays on a blank background with the video hidden. Titles, club and school names and video IDs are replaced by placeholders ("샘플 영상 A") or blanked. In text, clips are referred to by corpus codes (clip-36, clip-54, ...) instead of names or IDs.
- Before the latest push, every new commit was audited for faces, frames, paths, secrets and large files (P1 in the LOG). Older commits in the history still contain some real video titles and IDs in screenshots and text; the current tree does not.

## Repository layout

```text
apps/studio-web/          Next.js 16, React 19, Tailwind 4, Canvas 2D: library, player, practice cards, builder, local API
packages/shared-domain/   TypeScript types and parsers (analysis, ids, motion library, curation), routine DSL, formations, homography
packages/kc-eval/         pose labels, routine evaluation, reference comparison (reference/)
packages/kc-gen/          routine generation, phrase casting, 8-count sheet, reference export (experimental)
services/analyzer/        Python 3.12 + uv: RTMO, ByteTrack, identity, floor, Beat This!, judgement, motion library (kc-analyze)
docs/rebuild/             CONTRACT, PLAN, BACKLOG, LOG, corpus list, stack notes
docs/screenshots/         UI captures (synthetic, silhouettes or video hidden; placeholder titles)
```

| Format | Holds | Written by, read by |
| --- | --- | --- |
| `kc-analysis-v3` | Per-frame keypoints, members, beat grid, half-beat judgements, events, summary (an exported routine uses the same format with `null` judgements) | analyzer, kc-gen; studio-web, kc-eval |
| `kc-ids-v1` | Human ID edits (merge, rename, split, exclude) | studio-web; analyzer `reapply` |
| `kc-motion-lib-v1` | Mined holds, phrases, transitions | analyzer `motionlib`; kc-gen |
| `kc-motion-curation-v1` | Snippet approve, reject, relabel | studio-web; analyzer, kc-gen |

## Licenses

This repository's code is [MIT](LICENSE). Third-party licenses below were read from the installed package metadata on 2026-12-13.

| Component | Used for | License |
| --- | --- | --- |
| `rtmlib` 0.0.16 | RTMO pose inference code | Apache-2.0 |
| RTMO weights (OpenMMLab mmpose release, trained on body7) | Pose model | Not stated by `rtmlib`. **Check the mmpose and dataset terms before commercial use** |
| `beat-this` 1.1.0 | Beat and downbeat code | MIT |
| Beat This! checkpoint `final0` | Beat model | Not stated in the installed package. **Check before commercial use** |
| `trackers` 2.7.1 / `supervision` 0.33.2 | ByteTrack / helpers | Apache-2.0 / MIT |
| `onnxruntime`, `torch`, `numpy` | Inference and numerics | MIT / mixed (Apache-2.0, BSD) / BSD-3-Clause |
| Next.js 16.5.1, React 19.3.1, Tailwind 4.3.5 | Web | MIT |
| Pretendard 1.3.9 | Font | OFL-1.1 |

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

Built on [rtmlib](https://github.com/Tau-J/rtmlib) and OpenMMLab's [MMPose](https://github.com/open-mmlab/mmpose) (RTMO pose estimation), [Beat This!](https://github.com/CPJKU/beat_this) from JKU Linz (beat and downbeat tracking), Roboflow's [trackers](https://github.com/roboflow/trackers) and [supervision](https://github.com/roboflow/supervision) (ByteTrack), ONNX Runtime, PyTorch, Next.js and Pretendard. The clips used during development belong to their creators and are not redistributed.

---

<details>
<summary><b>한국어 요약</b> · <a href="README.ko.md">전체 한국어 README</a></summary>

<br>

CheerSync(치어싱크)는 한국 대학 응원단 연습 영상을 **내 컴퓨터에서만** 분석해 박자 단위(반박자) 싱크 코칭을 만드는 연구용 프로토타입입니다. 영상 한 편에서 멤버를 고정(ID)하고, 팔·다리·타이밍·대형을 판정하고, 연습 포인트와 멤버별 연습 카드를 만들고, 다른 영상이나 만든 안무를 기준으로 다시 비교합니다. 영상·음원·모델·분석 결과는 저장소에 들어가지 않습니다. 점수는 사람 심사와 비교해 검증한 적이 없습니다. **분석·코칭·기준 비교가 주력이고, 안무 생성은 실험 단계이며 지금은 중단**했습니다. 자세한 사용법, 검증된 수치, 한계는 [README.ko.md](README.ko.md)를 보세요.

</details>
