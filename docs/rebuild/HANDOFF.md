# Handoff — start here (2026-12-18)

This is the entry point for the next coding agent (Claude Code on another platform, or any other agent). Read this
file, then [AGENTS.md](../../AGENTS.md), then the newest entries at the bottom of [LOG.md](LOG.md). The older
[HANDOFF-agy.md](HANDOFF-agy.md) is history (2026-12-16 review brief), not the current state.

## 1. The user and how they work

- Korean university cheer squad context. The user speaks Korean, often by voice ("재민이" = Gemini). **Reply in Korean**,
  including progress notes. Tool/model names stay in Latin script.
- They want tools a club junior can actually use, and research-grade honesty (target venue UIST/CHI).
- Preferences, all stated by the user:
  - Simple, domain-grounded methods (discrete moves, relative sync, rules) over heavy SOTA pipelines. A fine-tuned
    small judgement model is acceptable when rules are not enough.
  - Pose accuracy first, then rule-based evaluation.
  - **No stick figures** anywhere in the UI. Show real photos cut from the video, and joint lines drawn on the video.
  - Design: clean and modern, no neon, no AI-slop look, one stage at a time for first-time users, show images.
  - Generated routines must look like a real squad: hold -> connecting move -> hold, steps when travelling, nothing
    physically impossible.
  - Commit each stage, push, and never claim something is done or verified when it is not.
- Cheer canon (use in evaluation and generation): a non-extended arm is 손허리 (hand on hip); T is exactly 180 deg and
  level; no half-bent elbows; wrists never bent. Heels are judged leniently (a heel difference alone is not a slip).
  Formation symmetry pairs are 1/N, 2/N-1, ... (for 7: 1/7, 2/6, 3/5) with tolerance. Grade colours: green >= 90 %,
  yellow >= 80 %, orange >= 70 %, red < 70 %. clip-54 member 4 is the reference dancer for that clip.
- Members in the squad leader's role costume perform a different role; they are role-exempt (not graded). Set them per
  window in the private `../KC-local/posebench/roles.json` (posebench member numbers), then re-run canon_eval and sheet_export.

## 2. Hard rules (privacy, safety, git)

- Public repo. Never commit videos, audio, model weights, per-clip analyses, generated previews, crops, screenshots with
  camera frames, private Obsidian notes, `.env*`, tokens, or the user's email.
- **No real names in the repo**: no club, school, song, video ID or person names. Clips are `clip-NN` aliases only;
  the alias table is private (`../KC-local/corpus/private/aliases.tsv`).
- **Before every commit** run the private check from the repo root and commit only if it passes:
  `uv run --no-project python ../KC-local/tools/privacy_check.py && git commit ...`
  (it scans the staged diff for real IDs and private keywords; the lists live only in `../KC-local/tools/`).
- README screenshots must never show camera frames; grey 3D meshes, floor maps and plain UI only.
- Stage files explicitly (no `git add -A`), one commit per stage, push without `--force`, then check
  `git rev-parse --short HEAD` equals `origin/main`.
- Only **one GPU generation (`generate4.py`) at a time**; the studio queue enforces this, do not start one by hand while
  a studio job runs. The machine may run the user's other GPU jobs: never touch processes you did not start.
- Claim hygiene: separate implemented / measured / planned. Label any AI visual judgement (Gemini, Codex, Claude) as
  AI, never as human validation. No human or squad-member validation has been run yet.

## 3. Where things are

| Path | What |
|---|---|
| `apps/studio-web/` | Next.js 16 studio. `/` library, `/analyze/<clipId>` photo count sheet + joint overlay + formation + member report, `/create` learned 3D generator (song upload, span pick, GPU job), `/create/classic` older rule generator |
| `services/posebench/` | Python 3.12 (uv, CUDA): SAM 3D Body pose, tracking/stitching, entrance/exit trim, arm decoding (`cheer_canon.py`), parts and grading (`canon_eval.py`), legs (`leg_eval.py`), formation (`formation_check.py`), exports (`sheet_export.py`, `overlay_export.py`), generator (`canon_grammar.py`, `generate4.py`) |
| `services/analyzer/` | Older 2D pipeline (`kc-analyze`): beats (Beat This!), web upload analysis |
| `packages/shared-domain/` | TS types + validating parsers: `kc-sheet-v1`, `kc-gen-routine-v1`, `kc-analysis-v3`, ... |
| `docs/rebuild/` | `LOG.md` (dated record of what was verified), `CONTRACT.md` (file formats), `BACKLOG.md`, plans |
| `../KC-local/` (private, not in git) | `library/<videoId>/` (sheet, overlay, crops), `posebench/` (work + `gen/<name>/` outputs), `audio/`, `songs/`, `corpus/private/`, `tools/` (privacy check), `agy-tasks/` (Gemini briefs/reports), `third_party/sam-3d-body` |

Standard evaluation windows (aliases): clip-54, clip-37, clip-36, clip-76, clip-75 (11 members, handheld, hardest).

## 4. How to run (Windows 11, NVIDIA CUDA; PowerShell or Git Bash)

```bash
# env for every posebench command
export KC_MEDIA_ROOT="$USERPROFILE/Desktop/github/KC-local" PYTHONIOENCODING=utf-8   # add KC_FPS=30 for *_f30 windows

# studio (http://127.0.0.1:4173)
npm run dev -w @kc/studio-web

# evaluation pipeline for one window (from services/posebench)
uv run python cheer_canon.py <window_id> --all
uv run python canon_eval.py <window_id>
uv run python sheet_export.py <window_id>
uv run python overlay_export.py <window_id>

# generation by hand (normally started from /create); needs the sam3d group and the SAM 3D Body checkout on PYTHONPATH
PYTHONPATH="$KC_MEDIA_ROOT/third_party/sam-3d-body" uv run --group sam3d python generate4.py <beats.json> \
  --writer learned --start-bar 3 --bars 8 --members 8 --seed 1 --out <name>

# checks before pushing
node --experimental-strip-types --test packages/*/test/*.test.ts apps/studio-web/test/*.test.ts
npm run typecheck -w @kc/studio-web && npm run build -w @kc/studio-web
(cd services/posebench && uvx ruff check --line-length 130 . && uv run python -W ignore test_invariance_and_standard.py)
```

Imports inside `apps/studio-web/src/lib` use explicit `.ts` extensions so the node tests can load them.

## 5. State at this handoff

Done and pushed (details and numbers in LOG.md, newest at the bottom):

- Evaluation: photo count sheet, joint lines on the video, lenient leg judgement, role-exempt members (2026-12-17).
  2026-12-17/18: look-alike arm pairs grade as near; arms whose own evidence also supports the team shape grade as
  unsure (grey), not off (pooled off cells 2,408 -> 799 on the five standard windows; AI photo checks only).
- Feedback-first analysis page (`/analyze/<clip>`): pick a member by photo or the team; at most three team moments
  with an instruction, a reference photo and the members who slipped at the same instant (one photo row per count),
  "2카운트 전부터 천천히 반복"; member view with one strength and up to three habits. One-count timing slips are
  worded as a guess ("앞 카운트 동작이 남아 있는 것 같아요"), still graded off.
- Generation: `generate4.py` default path picks contiguous real lower-body clips and real standing. Opt-in
  `--phrase-first` (studio `/create` step 4 "실제 동작 기반 (시험 중)") writes in-place half-bars as whole real 4-count
  phrases (private catalogue built by `phrases.py`), with a support-foot join filter and root alignment so planted
  feet move less at joins (smoother, not free of discontinuities). Measured on one song section only.
- Reviews: every big task got a Gemini carbon code review (AI) and, for visuals, a Codex Astra 6.3 check (AI opinion);
  findings were reproduced before fixing. No human (club member) check of anything yet.

## 6. Next tasks

Strategic Reviewer (Codex, AI) priorities after 1776f9a; the user's own wishes come first:

0. Waiting on the user: (a) one-count timing slips in orange with a clock icon (still graded off)? (b) build a local
   blind A/B kit (old vs phrase-first, 3 songs x 2 seeds; a choreographer + 2 juniors; never uploaded)?
1. **Generator arm clashes**: pelvis spacing in a 7+ single line is ~1.05 m vs a ~1.6 m side-arm span. Measure arm
   capsule distances first (Gemini task `gen-armclash`, private), then widen only the affected formation or pick a
   staggered 2-row; constrain arms only during short travel moments. Do not forbid T arms or shorten arms.
2. **Track A with people**: stratified sample (off / timing candidate / unsure / near / match) from the five windows,
   judged by experienced members on the original video; first-time junior test of the feedback page (find yourself,
   the thing to fix, the practice loop). Do not optimise for fewer red cells.
3. Generator expressiveness, measured before tuning: landing dip/recovery, weight shift over the support foot, arm
   fold->extend distance and peak speed, arm-stop vs landing timing. Then a video-level hold-out and more songs.
   Do not add random timing/joint noise or force knee bend everywhere.
4. Older items still open: travel turns/toe runs in the clip library, tighter crops in crowded footage, a UI toggle
   for role-exempt members, user testing, README/screenshot refresh.

## 7. How work was organised (optional to keep)

Claude orchestrated: planned, reviewed, did UI design itself, and delegated coding to Gemini through the `agy` CLI
(`../KC-local/agy-tasks/<task>/brief.md` -> `pwsh -NoProfile -File delegate.ps1 <task>` -> `report.md` in Korean; Gemini
never commits). After each big task a Codex review (read-only) was requested; findings went back to Gemini, which
reproduced each before fixing; Claude checked, committed and pushed. Any agent can work directly instead.
