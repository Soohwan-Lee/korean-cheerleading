# KC Studio v3 Rebuild — Plan & Handoff

> Living handoff doc. Any agent (human or AI) continuing this work: read this file first, then `docs/rebuild/CONTRACT.md`, then the latest entry in `docs/rebuild/LOG.md`. Update `LOG.md` at the end of every stage you finish (what changed, what was verified, what is next). Claim hygiene: separate *implemented* vs *verified* vs *planned*; never invent metrics.

## Why a rebuild (review of v2, 2026-12-12)

v2 (`a5d5650`) is roughly a 20% prototype:

- **UI:** vanilla TS + hand-written CSS, card-heavy "daylight" layout, cartoon figures. Looks amateur; no real video is shown by default (eval tab shows an empty drop-zone; the "example" is a synthetic stick-figure clip).
- **Choreography generation:** rule-based phrase picker over 16 poses, rendered as 2D cartoon dolls; not synced to real extracted beats; motion looks robotic.
- **Audio:** librosa tempo guess (said 152 BPM for both test songs). `Beat This!` gives ~158 BPM with downbeats — v2 grid was wrong.
- **CV:** YOLO11s-pose + ByteTrack per short 8-count window, no persistent member identity across a whole performance, no floor homography, no whole-video analysis, so wave (파도타기) and formation moves cannot really be evaluated.
- **Data:** 4 clips / 4,747 member-frames — far too few to ground a vocabulary.
- **Good parts worth keeping:** `packages/shared-domain` vocabulary/formation code, `kc-eval` role-aware ideas (mirror/canon/level/wave decomposition, abstention), CV dark-stage enhancement, test discipline.

## Quality bar (reference systems)

1. **"AI돌분석가" K-pop 칼군무 shorts** (analysis notes: `docs/rebuild/reference-aidol.md`). Leave-one-out joint-angle agreement per half-beat → PERFECT/GREAT/GOOD/MISS; 25% arm / 25% leg / 25% timing (stop-points vs beat grid) / 25% formation (homography floor map); per-member live %, judgement-colored glow skeleton, combo, best 8-count, formation mini-map, "all-members overlay" limb cards. This is the **minimum** bar.
2. Reference video `Ow0nmT7SEHE` (user-supplied, notes appended to the same file).
3. **Go beyond for cheerleading:** role-aware sync (mirror / canon / level / wave), snap-onset vs hold-angle separation, wave timing decomposition (order / spacing / total lag), formation path vs arrival, pompom-height aware arm targets, abstention on occlusion, 8-count teaching sheets, drill cards.

## Target architecture

```
video.mp4 ──► [1 ingest] ffmpeg: frames meta + audio.wav
                 │
audio.wav ──► [2 audio] Beat This! → beats, downbeats → 8-count grid (count 1..8, bar)
                 │
video ──────► [3 pose] multi-person 2D pose (COCO-17 / whole-body) per frame
                 │
              [4 track+ID] online tracker → tracklets → offline stitching
                 │        (appearance + pose + position) → member IDs
                 │        + user override file (ids.json) edited in the web UI
              [5 floor] feet → ground plane homography (auto/4-point) → stage metres
                 │
              [6 analyze] per half-beat judgements (arm/leg/timing/formation),
                 │        leave-one-out + role-aware (mirror/canon/wave), stop points,
                 │        wave lag, formation map, abstention
                 ▼
          kc-analysis-v3.json  ──►  apps/studio-web (Next.js) live overlay player
                                ──►  render (mp4 16:9 / 9:16 shorts) optional
```

Generation track: `song.mp3 → [2 audio] → beat grid + sections → kc-gen (vocabulary mined from many real clips) → routine → 3D humanoid preview synced to the real audio → 8-count sheet → handoff to eval as reference`.

## Stages (each = one or more commits)

| # | Stage | Owner dir | Status |
|---|---|---|---|
| S0 | Research: reference systems, 2026 pose/track/beat stack, sample list | `docs/rebuild/` | in progress |
| S1 | Contract `kc-analysis-v3` + TS types/parser in shared-domain | `packages/shared-domain`, `docs/rebuild/CONTRACT.md` | **done** — types + `parseAnalysisV3`/`parseIdsV1` + fixture + synthetic demo generator (`7131af7`) |
| S2 | Python pipeline `services/analyzer` (stages 1–6), CLI `kc-analyze video.mp4` | `services/analyzer` | **done (v0.3.0)** — 4 local clips analyzed, TS-parser-valid; known gaps in `LOG.md` |
| S3 | Web app rebuild (Next.js + Tailwind + R3F), dark modern UI: Library / Analyze player / Create | `apps/studio-web` | **done (part 1)** — Library, Analyze player (overlay, HUD, timeline, drawer, ID editor, coach/detail), `/create` placeholder; R3F + generation UI belong to S5 |
| S4 | Sample corpus: download 30–60 univ. 응원단 action-song clips locally (`~/Desktop/KC-local/corpus`), batch analyze, mine vocabulary & stats | `services/analyzer/corpus`, local only | todo |
| S5 | Generation v3: beat-synced, vocabulary from corpus, realistic humanoid preview | `packages/kc-gen`, web | **done (rule-based v3)** — real-grid routines, FK/IK mannequins, editing UI, exports; corpus-mined vocabulary and `reference` overlay in /analyze still open |
| S6 | README (KO/EN) with mermaid pipeline diagrams, fresh screenshots, verified numbers only | root | todo |

## Ground rules

- Local media lives in `~/Desktop/KC-local/` (never commit video/audio/weights). Web app reads it via a gitignored `apps/studio-web/public/media` symlink or a local API route.
- Commit each stage separately with explicit `git add <paths>`; if `.git/index.lock` exists because another agent is committing, wait and retry. Never `git add -A`, never force-push.
- Keep Windows compatibility in mind (no hardcoded `/Users/...` in code; use `Path.home()` / env vars).
