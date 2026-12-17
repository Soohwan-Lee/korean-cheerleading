# Repository Guidelines

## Communication & Cross-Platform Environment

- Communicate with the user in Korean; keep repository instructions and engineering docs concise.
- Code and private research docs share the same relative layout under the user's home Desktop on both **macOS** (`~/Desktop/...`) and **Windows** (`%USERPROFILE%\Desktop\...`):
  - Code repo: `<HOME>/Desktop/github/korean-cheerleading`
  - Research docs (private Obsidian vault): `<HOME>/Desktop/soohwan/10 Project/13 RESEARCH-PRIVATE/13.0 Future Preparing Research/2027 Korean-Cheerleading` (`2027` is an initial folder prefix and does not fix target venue or year).
- Use OS-appropriate shell syntax (PowerShell 5.1 on Windows, zsh/bash on macOS) and never hardcode OS-specific absolute paths in scripts or instructions.

## Start Here (handoff)

- Read [`docs/rebuild/HANDOFF.md`](docs/rebuild/HANDOFF.md) first: user preferences, hard rules, how to run, current state and the next tasks. Then the newest entries at the bottom of `docs/rebuild/LOG.md`.
- Before every commit run the private privacy check from the repo root and commit only if it passes: `uv run --no-project python ../KC-local/tools/privacy_check.py` (the ID/name lists live only in the private `KC-local/tools/`).
- Public repo text uses `clip-NN` aliases only: no club, school, song, video-ID or people names.
- Only one GPU generation (`services/posebench/generate4.py`) at a time; never touch GPU processes you did not start.

## Iterative Development & Git Workflow

- Plan code improvements step by step into bounded, verifiable stages before editing.
- Commit each completed stage separately using explicit file staging and clear commit messages so rolling back a mistaken step stays easy.
- After completing each stage, review the previous stage and refine until code quality, correctness, and UX measurably improve.
- Before pushing, run one more full end-to-end review of the entire diff alongside relevant tests, typechecks, and builds; push without `--force` and verify the remote head.
- Never commit secrets, `.env*`, raw private rehearsal videos, audio tracks, model checkpoints/caches, or private Obsidian note bodies into this public repository.

## Research Documentation (Obsidian)

Project proposals, literature reviews, system designs, evaluation plans, and build logs live in the private Obsidian folder `2027 Korean-Cheerleading` (path above). Edit vault notes freely, and never commit or push inside the Obsidian vault (its Git plugin manages sync).

- Entry point: start at `00 시작하기/한눈에 보기.md` and follow the folder-local `AGENTS.md`.
- Folder layout (plain Korean names; `KC/Eval/Gen` are concepts, not folder names):
  - `00 시작하기` — overview (`한눈에 보기`), v3 guide, handoff (resume here)
  - `10 응원단 기초` — cheerleading motion ontology, club practice context, pilot notes
  - `20 영상 평가 (Eval)` — Track A (안무 평가): `1 제안`, `2 관련 연구`, `3 시스템 설계`, `4 평가 방법`, `5 구현 기록`
  - `30 안무 생성 (Gen)` — Track B (안무 생성): same subfolders
  - `90 지난 버전 보관` — superseded notes (`YYYY-MM/`) & `보관 색인`
- Versioning: readable filenames without version suffixes; keep `version`/`created`/`updated`/`status` in YAML frontmatter. Before a major rewrite, copy the old note into `90 지난 버전 보관/YYYY-MM/` with its version in the filename and add a line to `보관 색인`. When renaming a note, update all links.

## Repository Layout & Current Phase

- **Current phase:** Local-first prototype (v3): offline video analysis -> `kc-analysis-v3` JSON -> web player; real-motion library -> phrase-first generation -> reference comparison. Planned work is marked as such in package READMEs and `docs/rebuild/`; `docs/rebuild/LOG.md` records what was verified and what was not.
- **Layout (what exists today):**
  - `apps/studio-web/` — Next.js 16 + React 19 + Tailwind 4 studio, Canvas 2D (no Three.js): `/` library, `/analyze/<clipId>` coaching player (group vs reference comparison, ID / role-exempt review, floor calibration), `/create` generation (song -> beat grid -> routine -> real-keypoint silhouettes, 8-count sheet, reference export), `/create/library` motion snippet review; local API routes that queue `kc-analyze` jobs
  - `packages/shared-domain/` — TS types and validating parsers for `kc-analysis-v3`, `kc-ids-v1`, `kc-motion-lib-v1`, `kc-motion-curation-v1`; `Routine` DSL, formation templates, homography
  - `packages/kc-eval/` — pose-label evaluation, routine evaluator, and `reference/` (beat-grid alignment + per-member comparison against a reference analysis)
  - `packages/kc-gen/` — rule-based routine generator, phrase planner and phrase-first realizer over the real-motion library, 8-count sheet and reference-routine export
  - `services/analyzer/` — Python 3.12 (`uv`): RTMO (`rtmlib`) pose, ByteTrack (`trackers`) + identity stitching, floor homography, `Beat This!` beats, judgement, motion-library builder; CLI `kc-analyze`
  - `docs/` — `rebuild/` (CONTRACT, PLAN, BACKLOG, LOG, corpus, stack notes), `screenshots/` (UI-only or silhouettes), `mark.svg`

## Project Scope & Two Tracks

- **Dual mission:** (1) Build genuinely useful practice and choreography tools for Korean university cheerleading club juniors; (2) Produce top-tier HCI research targeting **UIST** or **CHI**, grounded in HCI, CV, MIR, and Graphics literature.
- **Track A (`KC-Eval` — 범용 영상 안무 평가):** Any monocular video (rehearsal tripod, stage camcorder, handheld/YouTube clips) analyzed with 2-tier pose/ground recovery, symmetry-/role-aware synchronization (`Unison`, `Mirror-LR`, `Canon`, `Level`), separated Hold angular accuracy (`45°/90°`) vs. Snap transition timing, and biomechanics-grounded Drill Cards.
- **Track B (`KC-Gen` — 뉴로-심볼릭 안무 생성):** 3-stage neuro-symbolic compositional generation grounded in Korean cheerleading's factorized grammar (video-bootstrapped 3–4 lower loops × canonical upper poses/snap curves × formation/symmetry rules), supporting 5-track orthogonal co-creation, 3D previews, teachable 8-count club sheets, and direct handoff to `KC-Eval`.
- **Claim hygiene:** Always separate proposals, implemented behavior, and empirical findings; never fabricate citations, metrics, or verification results.
