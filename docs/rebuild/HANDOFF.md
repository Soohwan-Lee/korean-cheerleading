# Handoff — start here (2026-12-17)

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

Done and pushed today (details and numbers in LOG.md, newest at the bottom):

- Evaluation: photo count sheet (real crops per count, no drawn figures), joint lines on the video coloured by
  match/near/off, automatic entrance/exit trimming, tracking fixes, lenient leg judgement (coarse classes only, level
  parts not counted as slips; leg slips 109 -> 36 on the 5 windows, AI spot check 19/20; 12 after marking two role-exempt members), role-exempt
  members (clip-37 member 3, clip-76 member 5).
- Generation: `/create` runs the learned 3D generator as a one-at-a-time GPU job; song upload and beat finding on the
  page; formation changes with real stepping travel (per-foot slip p90 0.048 m/s, 0 collisions on 50 seeds), named
  steps on the count sheet, sheet highlight follows the real beat times.
- Every big task up to c1012e9 was reviewed by Codex (AI, static read) and every finding was reproduced before being
  fixed. **Not yet reviewed:** the role-exempt commit 2d9763f; review it first.

## 6. Next tasks (in the user's order)

0. Codex-style review of 2d9763f (role-exempt), fix what is real.
1. **Generator: turns and toe runs.** Real squads travel with turns in 46 % of travel counts and toe runs in 11 %; the
   travel clip library has neither and only 4 back-step clips. Mine them from the corpus like the existing stepping clips.
2. **Tighter photo crops** in crowded or distant footage (neighbours leak into a member's crop, clip-75).
3. **Role-exempt from the UI**: today role-exempt members of the posebench sheet are set in a private file (see LOG,
   2026-12-17 role-exempt entry). Add a toggle on the member card so a club user can mark them.
4. clip-75 bars 11-12 member 9 sits outside the fixed floor check range for 124 frames; not frame-checked.
5. Optional fine-tuned arm-shape judgement model if rule decoding plateaus.
6. **User testing with club members** (no human validation exists yet), then README/screenshots refresh.

## 7. How work was organised (optional to keep)

Claude orchestrated: planned, reviewed, did UI design itself, and delegated coding to Gemini through the `agy` CLI
(`../KC-local/agy-tasks/<task>/brief.md` -> `pwsh -NoProfile -File delegate.ps1 <task>` -> `report.md` in Korean; Gemini
never commits). After each big task a Codex review (read-only) was requested; findings went back to Gemini, which
reproduced each before fixing; Claude checked, committed and pushed. Any agent can work directly instead.
