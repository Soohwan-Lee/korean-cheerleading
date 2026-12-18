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

## 5. State at this handoff (2026-12-18)

Done and pushed (details and numbers in LOG.md, newest at the bottom):

- **Direction — selective correction:** Feature expansion is paused so we can run human validation. Track A centers on
  **selective visual feedback**: show a visual fix only when we are confident, and otherwise ask the dancer to check the
  video instead of risking a wrong instruction.
- **Evaluation & feedback UI (`/analyze/<clip>`):**
  - Look-alike arm pairs grade as `near`, and ambiguous arms grade as grey `unsure` instead of red `off` (pooled `off`
    cells on the five standard windows: 2,408 -> 799, `unsure` 522, pooled match-or-near 93.99%; AI photo checks only).
  - Feedback-first page: photo member picker or team view; up to 3 team moments with one photo row per count, a
    same-instant reference photo, and a "2카운트 전부터 천천히 반복" 0.5x loop; member view with 1 strength and up to 3
    habits.
  - On the member's own photo: red own arm, plus a green reference arm and dashed white arrow **only when confident**
    (five straight in-plane shapes, 2D reference within 30°, own arm neither contradicts its label nor already sits on
    target; `clip-36`: 5 of 29 photos, with a hide/show button). One-count timing candidates (189 of 799 off cells, 24%)
    show in orange with a clock icon and hedged wording (no green arm, still graded off). Lenient legs and role-exempt
    members stay in place. Photos where our own 2D reading of the member is doubtful get a neutral grey "영상 확인" look instead of red.
- **Generation (`/create`, `generate4.py`):** Default style is `기본` (`classic`, count-by-count with contiguous
  lower-body clips and real standing). Opt-in `실제 동작 기반 (시험 중)` (`--phrase-first`) builds in-place half-bars
  from whole real 4-count phrases (691 clean instances, 415 distinct), adds support-foot join filtering + root
  alignment, and widens/staggers formations to reduce neighbour arm clashes (`clip-75` bars 3–10, 20 seeds CPU proxy:
  arm-clash frames 7.75% -> 3.56%, travel 26.6% -> 8.8%). Measured on one song section only.
- **Human-check kits ready locally (private, never uploaded):** Two local browser kits — experienced-member judgement
  (205 items) and blind generator A/B (6 pairs, rendered after the arm-clash fix) — were smoke-tested over local
  `http://` (start, answer, reload resume, save, decode). Opening via `file://` on actual participant devices is not
  checked yet.
- **Reviews & validation:** Code got Gemini carbon reviews and visuals got Codex Astra checks (all AI opinions). **No
  human or club-member validation has been run yet.**

## 6. Next tasks

User's own wishes come first; current priorities (2026-12-19):

1. **Human checks first (before adding new features):**
   - Pre-release checks on the local kits: verify offline playback/resume/save on participant devices, keep answer keys
     separate from distribution folders, confirm anonymous IDs/consent/video rules with the user, and lock kit +
     analysis-plan versions.
   - Track A rating: 2+ experienced members independently rate the stratified sample (in 40–50 item chunks; third
     reviewer resolves disagreements).
   - Track A usability: 5–8 first-time juniors try the feedback page (same photo/wording with vs without the green line)
     to measure fix-direction accuracy, decision time, and misleading-correction rate. A local first-time-junior
     usability kit is being built privately (`KC-local/agy-tasks/usability-kit/`).
   - Track B blind A/B: choreographer + 2 juniors compare `기본` vs `실제 동작 기반` on the 6 local blind pairs.
2. **Track B generator code is frozen until the human pilot (2026-12-19, lead decision after the Strategic Reviewer; the user asked on 2026-12-18 to keep improving formations, travel and waves and may lift the freeze):** Do not edit generator code or the fixed A/B
   kit renders (`3d7b0d6`, 6 pairs) before the human pilot runs. In-place mesh foot slip (`p90 0.31–0.42 m/s` vs CPU
   proxy `0.00`, LOG 2026-12-18 `render-check`) is a known limit, left as is unless pilot feedback calls for a fix.
   After A/B: decide whether to revisit generator items (non-catalogue songs, video-level hold-out, `three_rows` /
   `clip-100` GPU re-renders).
3. **Hold Track A guardrails:** Do not loosen the 30° green-arm threshold and do not expand 2D overlays to folded shapes
   yet (test highlighting the reference photo first for folded moves like hand on hip or beside ear).
4. **Older items parked for later:** travel turns/toe runs, tighter crops in crowded footage, UI toggle for role-exempt
   members, web-triggered `posebench`.

## 7. How work was organised (optional to keep)

Claude orchestrated: planned, reviewed, did UI design itself, and delegated coding to Gemini through the `agy` CLI
(`../KC-local/agy-tasks/<task>/brief.md` -> `pwsh -NoProfile -File delegate.ps1 <task>` -> `report.md` in Korean; Gemini
never commits). After each big task a Codex review (read-only) was requested; findings went back to Gemini, which
reproduced each before fixing; Claude checked, committed and pushed. Any agent can work directly instead.
