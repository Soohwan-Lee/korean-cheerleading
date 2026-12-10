# Repository Guidelines

## Communication & Cross-Platform Environment

- Communicate with the user in Korean; keep repository instructions and engineering docs concise.
- Code and private research docs share the same relative layout under the user's home Desktop on both **macOS** (`~/Desktop/...`) and **Windows** (`%USERPROFILE%\Desktop\...`):
  - Code repo: `<HOME>/Desktop/github/korean-cheerleading`
  - Research docs (private Obsidian vault): `<HOME>/Desktop/soohwan/10 Project/13 RESEARCH-PRIVATE/13.0 Future Preparing Research/2027 Korean-Cheerleading` (`2027` is an initial folder prefix and does not fix target venue or year).
- Use OS-appropriate shell syntax (PowerShell 5.1 on Windows, zsh/bash on macOS) and never hardcode OS-specific absolute paths in scripts or instructions.

## Iterative Development & Git Workflow

- Plan code improvements step by step into bounded, verifiable stages before editing.
- Commit each completed stage separately using explicit file staging and clear commit messages so rolling back a mistaken step stays easy.
- After completing each stage, review the previous stage and refine until code quality, correctness, and UX measurably improve.
- Before pushing, run one more full end-to-end review of the entire diff alongside relevant tests, typechecks, and builds; push without `--force` and verify the remote head.
- Never commit secrets, `.env*`, raw private rehearsal videos, audio tracks, model checkpoints/caches, or private Obsidian note bodies into this public repository.

## Research Documentation (Obsidian)

Project proposals, literature reviews, system designs, evaluation plans, and build logs live in the private Obsidian folder `2027 Korean-Cheerleading` (path above). Edit vault notes freely, and never commit or push inside the Obsidian vault (its Git plugin manages sync).

- Entry point: start at `KC00 - Overview.md` and follow the folder-local `AGENTS.md`.
- Folder layout:
  - `0 KC - Shared Domain` — cheerleading motion ontology, club practice context
  - `A KC-Eval` — Track A (안무 평가): `0 Eval - Proposal`, `1 Eval - Related Work`, `2 Eval - System Design`, `3 Eval - Evaluation`, `4 Eval - Implementation`
  - `B KC-Gen` — Track B (안무 생성): `0 Gen - Proposal`, `1 Gen - Related Work`, `2 Gen - System Design`, `3 Gen - Evaluation`, `4 Gen - Implementation`
  - `9 KC - Archive` — byte-preserved superseded notes (`YYYY-MM/`) & archive index
- Versioning: `<PREFIX> - Title (Ver.MAJOR.MINOR.PATCH · YYMMDD)` (`KC`, `Eval`, `Gen`). Archive superseded notes under `9 KC - Archive/YYYY-MM` before replacing, and keep `KC00 - Overview.md` filename stable.

## Repository Layout & Current Phase

- **Current phase:** `Architecture & Scaffolding` — folder contracts, roadmap, and documentation only (no runtime `.ts`/`.py` implementation committed yet).
- **Layout:**
  - `apps/studio-web/` — unified Next.js + Three.js coaching & co-creation studio
  - `packages/shared-domain/` — Motion DSL schema, symmetry operators (`Unison`, `Mirror-LR`, `Canon`, `Level`), formation templates
  - `packages/kc-eval/` — Track A symmetry-/role-aware Hold/Snap synchronization, formation geometry, grounded drill card generator
  - `packages/kc-gen/` — Track B 3-stage neuro-symbolic macro/micro choreography generator, club constraint solver, 8-count sheet exporter
  - `services/cv-extractor/` — Python 2-tier pose & ground-plane extractor (Tier A: `Multi-HMR`/`GVHMR` + `SAM 2` for any monocular video; Tier B: `RTMPose`/`YOLO-Pose` + `ByteTrack` + homography)
  - `services/audio-analyzer/` — Python metrical beat & functional section analyzer (`Beat This!` + `All-In-One`)
  - `docs/` — public visual architecture assets, roadmap, and design contracts

## Project Scope & Two Tracks

- **Dual mission:** (1) Build genuinely useful practice and choreography tools for Korean university cheerleading club juniors; (2) Produce top-tier HCI research targeting **UIST** or **CHI**, grounded in HCI, CV, MIR, and Graphics literature.
- **Track A (`KC-Eval` — 범용 영상 안무 평가):** Any monocular video (rehearsal tripod, stage camcorder, handheld/YouTube clips) analyzed with 2-tier pose/ground recovery, symmetry-/role-aware synchronization (`Unison`, `Mirror-LR`, `Canon`, `Level`), separated Hold angular accuracy (`45°/90°`) vs. Snap transition timing, and biomechanics-grounded Drill Cards.
- **Track B (`KC-Gen` — 뉴로-심볼릭 안무 생성):** 3-stage neuro-symbolic compositional generation grounded in Korean cheerleading's factorized grammar (video-bootstrapped 3–4 lower loops × canonical upper poses/snap curves × formation/symmetry rules), supporting 5-track orthogonal co-creation, 3D previews, teachable 8-count club sheets, and direct handoff to `KC-Eval`.
- **Claim hygiene:** Always separate proposals, implemented behavior, and empirical findings; never fabricate citations, metrics, or verification results.
