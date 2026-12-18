# Data contract: `kc-analysis-v3`

Single JSON produced by `services/analyzer` for one video, consumed by `apps/studio-web`. TypeScript types + validating parser live in `packages/shared-domain/src/analysis-v3.ts`; Python writer in `services/analyzer`. Both sides must round-trip the fixture `packages/shared-domain/test/fixtures/analysis-v3.min.json`.

Conventions: times in **seconds** (float, video timeline); image coords **normalized 0..1** (x right, y down) relative to the full video frame; floor coords in **metres** (x = stage right from audience view positive, y = depth away from audience positive, origin = stage centre front); angles in degrees. Keypoint order = COCO-17. Missing values = `null`, never NaN.

```jsonc
{
  "schema": "kc-analysis-v3",
  "createdAt": "2026-12-12T12:00:00Z",
  "source": {
    "videoFile": "clip-81.mp4",          // basename only (relative to media root)
    "title": "Club A — 응원가 1",   // optional display title
    "width": 1920, "height": 1080, "fps": 29.97, "duration": 130.2,
    "analysisFps": 15                          // rate at which frames[] are sampled
  },
  "pipeline": {                                 // provenance, free-form strings
    "pose": "rtmlib RTMO-m", "tracker": "bytetrack+stitch", "beats": "beat_this final0",
    "version": "0.3.0"
  },

  "audio": {
    "bpm": 157.9,
    "beats": [0.16, 0.54],                      // all beat times
    "downbeats": [0.16, 1.70],
    "countOffset": 0,                           // index into beats[] that is "count 1" of bar 0
    "counts": [ { "t": 0.16, "bar": 0, "count": 1 } ],   // 8-count grid: count 1..8, bar = 8-count index
    "sections": [ { "start": 0, "end": 12.1, "label": "intro" } ]  // optional
  },

  "members": [
    { "id": "m1", "label": "1", "name": null, "color": "#4F8CFF",
      "slotOrder": 0,                           // left→right order at first appearance
      "role": null }                            // optional: "mirror-L" | "mirror-R" | "center" | "back" ...
  ],

  "frames": [                                   // sampled at analysisFps
    { "t": 0.0,
      "people": [
        { "id": "m1",                           // member id, or "t17" for an unassigned tracklet
          "kp": [[0.51, 0.32, 0.93]],           // 17 × [x, y, conf]
          "box": [0.45, 0.30, 0.58, 0.90],      // x0 y0 x1 y1
          "floor": [-1.2, 0.8],                 // metres or null if no homography
          "occluded": false,
          "idConfidence": 0.35 }                // additive, optional: only present when < 1 (see events.idUncertain)
      ] }
  ],

  "floor": {                                    // null if no homography
    "imagePoints": [[0.1,0.9],[0.9,0.9],[0.8,0.6],[0.2,0.6]],
    "stagePoints": [[-5,0],[5,0],[5,6],[-5,6]],
    "method": "manual-4pt"                      // or "auto-feet"
  },

  "judgements": {
    "unit": "half-beat",
    "thresholds": { "arm": [10,20,35], "leg": [7,12,20], "timing": [0.03,0.06,0.10], "position": [0.15,0.30,0.45] },
    // arm/leg: deg, calibrated on the noise floor of skilled-unison clips (LOG A3); timing: s from the nearest beat
    // (or half-beat in bars where half-beat lock is significant); position: m. The file's values are authoritative.
    "windows": [
      { "t0": 0.16, "t1": 0.35, "bar": 0, "count": 1, "half": 0,
        "team": { "arm": 92.1, "leg": 88.0, "timing": 95.0, "formation": 90.0, "total": 91.3, "grade": "PERFECT" },
        "members": {
          "m1": { "arm": 95, "leg": 90, "timing": 100, "total": 95, "grade": "PERFECT",
                  "limbs": { "lArm": "PERFECT", "rArm": "GREAT", "lLeg": "PERFECT", "rLeg": "PERFECT" },
                  "armErrDeg": 6.2, "legErrDeg": 3.1, "timingErrSec": -0.03,
                  "idConfidence": 0.92,          // additive, optional: mean identity confidence of this member in the window (0-1)
                  "abstain": null }            // or "occluded" | "low-conf" | "role-exempt" (different role / persistently off the group)
        },
        "pattern": "unison",                    // detected/declared: unison | mirror | canon | wave | level | transition
        "tags": ["point-move"] }      // also: "timing-no-lock" (beat grid does not explain the motion: timing null),
                                           // "timing-ungraded" (motion-derived beats), "id-uncertain" (>= 25 % of the people in the window have idConfidence < 0.5), "subgroup", "role-exempt-members", "level", "stagger-removed"
    ]
  },

  "events": {
    "stopPoints": [ { "t": 3.51, "member": "m1", "limb": "rArm", "nearestBeat": 3.48, "errSec": 0.03 } ],
    "waves": [ { "t0": 20.1, "t1": 22.0, "direction": "left-to-right", "order": ["m1","m2"], "lagSec": [0,0.19], "spacingCv": 0.12 } ],
    "transitions": [ { "t0": 30.0, "t1": 31.5, "movers": ["m2","m4"], "departSpreadSec": 0.1, "arriveSpreadSec": 0.2 } ],

    // --- additive, optional (absent for motion-derived beats / when nothing was exempted); ignored by older parsers ---
    // Beat lock of the clip's stop points: Rayleigh test of their phase against the beat grid. `graded` = timing is
    // judged (p < 0.01, R >= 0.10, n >= 30); `offsetSec` = clip-level latency removed from errSec (+: stops land after the beat);
    // `halfBeatBars` = 8-count bars graded against beats AND half-beats (their half-beat lock is significant and clearly stronger).
    "beatLock": { "n": 1329, "R": 0.297, "Z": 117.1, "p": 1.4e-51, "offsetSec": -0.017, "periodSec": 0.38, "graded": true, "halfBeatBars": [] },
    // Members persistently far from the group (different role/costume/choreography ... or simply struggling: the
    // analyzer cannot tell). `status`: "suggested" = graded as usual, UI should ask; "confirmed" = in ids.json
    // roleExempt, NOT graded (windows abstain "role-exempt"); "dismissed" = in ids.json roleInclude, graded, no nag.
    // Evidence: share of windows with a worst arm error > 60 deg or left out of the same-move cluster (frac) vs the
    // others' median share, windows counted, excludedFrac (share of windows left out of the cluster) and the median worst-arm error (deg)
    // over the windows where the member WAS compared, vs the others'.
    "roleExempt": [ { "member": "m3", "status": "confirmed", "frac": 0.575, "othersMedian": 0.075, "windows": 520,
                      "excludedFrac": 0.545, "medianErrDeg": 12.1, "othersMedianErrDeg": 8.2 } ],
    // Where a member id may be swapped or wrongly continued (identity stitching, LOG A5). `idConfidence` is a
    // heuristic 0-1 score, NOT a calibrated probability: it comes from the continuity cost of the hand-over
    // (position/size/limb-shape/colour vs the slot's previous tracklet) and how close the next-best alternative
    // was (another slot, a swap with a neighbour re-entering at the same time, or an unassigned look-alike track),
    // holds for 1 s after the hand-over and then fades; boxes overlapping another person (crossing/lift/huddle)
    // cap it at 0.45 while they overlap. Spans = runs below 0.5 of >= 0.5 s (crossing: >= 1 s).
    // reason: "ambiguous-stitch" (near tie) | "weak-continuity" (poor match) | "long-gap" | "crossing".
    // Windows with idConfidence < 0.5 for a member get NO timing credit/blame and the member is left out of the
    // formation score for that window; arm/leg (compared against the group) are unaffected. ids.json merge/split
    // decisions count as confirmed (confidence 1).
    "idUncertain": [ { "member": "m5", "t0": 128.8, "t1": 130.07, "reason": "ambiguous-stitch", "minConfidence": 0.36 } ]
  },

  "summary": {
    "total": 91.2, "arm": 90.1, "leg": 88.3, "timing": 94.0, "formation": 92.4,
    "gradeCounts": { "PERFECT": 120, "GREAT": 40, "GOOD": 10, "MISS": 3 },
    "bestBar": 5,
    "members": { "m1": { "total": 93.0, "rank": 1 } }
  }
}
```

## Sidecar: `ids.json` (user identity overrides, written by the web UI)

```jsonc
{ "schema": "kc-ids-v1",
  "merge": [["t17", "m3"]],                     // tracklet t17 belongs to member m3 (from t onward or whole)
  "rename": { "m3": "지민" },
  "split": [ { "id": "m2", "at": 41.2, "newId": "m6" } ],  // ID swap fix
  "exclude": ["t40"],                            // not a member (audience, band)
  "roleExempt": ["m3"],                          // optional: user confirmed m3 dances a different role -> not graded
  "roleInclude": ["m6"] }                        // optional: user dismissed the "role exempt?" suggestion for m6
```
The analyzer re-applies `ids.json` (identity overrides, `roleExempt`, `roleInclude`) and recomputes judgements without re-running pose (`kc-analyze reapply`). The web parser (`parseIdsV1`) keeps `roleExempt` / `roleInclude` when present; writers must round-trip them.

## Directory layout for an analyzed clip (local, gitignored)

```
~/Desktop/KC-local/library/<clipId>/
  video.mp4          # or symlink
  audio.wav
  poses.raw.json     # per-frame detections + tracklets (cache, stage 3-4)
  ids.json           # optional user overrides
  analysis.json      # kc-analysis-v3
  thumb.jpg
~/Desktop/KC-local/library/index.json   # [{ clipId, title, school, song, duration, members, total }]
```
`KC_MEDIA_ROOT` env var overrides `~/Desktop/KC-local`.

## Local analysis job API (studio-web, no data contract change)

Runs `kc-analyze video` for the library page. Local only (no auth); one analysis at a time, FIFO. Jobs are saved to `$KC_MEDIA_ROOT/jobs/jobs.json` (`kc-jobs-v1`, atomic) and the analyzer's output goes to `jobs/<id>.log`, so a server restart keeps the list: a still-running job is re-attached (log replayed, pid watched; cancel works), a job whose process is gone is `done` if a fresh `analysis.json` exists, else `interrupted`.
- `PUT /api/analysis/upload?clipId=&title=&members=` body = raw video, header `x-kc-filename` (URI-encoded). Streams to `$KC_MEDIA_ROOT/corpus/<clipId>.<ext>` (`.part` file, atomic rename, max 4 GB, ffprobe-validated, removed again when rejected), then queues the job. `202 { job }`.
- `POST /api/analysis/jobs` `{ file, clipId?, title?, members? }` queues a video already in `corpus/`. `GET /api/analysis/jobs` -> `{ jobs }` (running, queued, recent). `GET|DELETE /api/analysis/jobs/<id>` (DELETE = cancel queued or kill running). `GET /api/analysis/corpus` lists `corpus/` videos.
- `POST /api/library/<clipId>/reapply` queues `kc-analyze reapply -- <clipId>` (job `kind: "reapply"`: re-reads `ids.json`, recomputes judgements, no pose run; needs `poses.raw.json`); follow it with `GET /api/analysis/jobs/<id>`. Used by the role-exempt confirmation UI.
- Floor calibration rides on the same route: optional JSON body `{ "floor": { "points": [[x,y]×4], "stageW": m, "stageD": m } | "auto" }` (points normalised 0..1, any click order: the web sorts them near-left, near-right, far-right, far-left; w/d 1-60 m, area/convexity validated, 400 with a Korean message otherwise). It becomes `kc-analyze reapply --floor=x0,y0,…,x3,y3 --stage-w=W --stage-d=D -- <clipId>`; `"auto"` = `--floor=` (back to auto-feet). The analyzer persists floor + size in `run.json`, so later reapplies keep them. After the run the web checks `analysis.floor.method` is `manual-4pt` (or not, for `auto`). Formation scoring only exists for `manual-4pt`.
- The job runs `uv run --project services/analyzer kc-analyze video <file> --clip-id=<id> --title=<t> [--members=N]` (flags as `--k=v`: ids may start with `-`). Stage progress is parsed from the analyzer's stdout/stderr: `[pose] i/n frames x fps`, `[pose] {...}`, `[track]`, `[id]`, `[floor]`, `[audio]`, `[analyze]`, `[done]`; a stage that never prints is shown as skipped. **These prefixes are now an interface**: renaming them in the analyzer breaks the progress display (the job still runs). Additive, informational: `[stage] <what>` lines are printed when a slow step STARTS (`probe`, `model-load RTMO-m`, `audio beat tracking`, `identity stitching`, `judgements`) so the first seconds show something; they are not stage completions and must not be mapped to a stage. A clip whose audio has no usable beat (speech, silence) falls back to motion-derived beats with timing not graded (`[audio] no usable beat found ...`, window tag `timing-ungraded`); an unrecoverable input problem ends with a single `[error] <message>` line on stderr and exit code 2 (no traceback).

---

# Data contract: `kc-motion-lib-v1` (real-motion library for generation)

Produced by `kc-analyze motionlib` (A8) from analyzed corpus clips; consumed by `packages/kc-gen` + `/create` (W3). File: `$KC_MEDIA_ROOT/motion-library.json` (local only — derived from club videos; never commit). A tiny synthetic fixture for tests lives at `packages/shared-domain/test/fixtures/motion-lib.min.json`.

Normalization: COCO-17 keypoints, root = hip midpoint at (0,0), y **up**, unit = torso length (shoulder-mid ↔ hip-mid) = 1.0, facing the audience (viewer-left = performer's right, as in video). Each snippet is resampled to a fixed **`stepsPerBeat` = 12** grid, so it can be time-warped onto any BPM by placing beat k at the song's beat k.

```jsonc
{
  "schema": "kc-motion-lib-v1",
  "createdAt": "2026-12-13T00:00:00Z",
  "stepsPerBeat": 12,
  "sources": [ { "clipId": "clip-36", "title": "Club B — song A", "bpm": 158.2 } ],
  "moves": [
    { "id": "dagger-hold",                    // stable slug
      "label": "대거",                         // Korean display name (16-pose vocabulary when matched, else "동작 7")
      "pose": "dagger",                       // RoutinePose id when matched, else null
      "kind": "hold",                         // "hold" (snap→hold on a count) | "phrase" (8-count) | "step" (footwork) | "transition"
      "beats": 1,                             // length in beats (1 for count moves, 8 for phrases)
      "mirrorOf": "dagger-hold-m",            // id of the L↔R mirrored move, or null
      "snippets": [
        { "id": "clip-36:m2:41.33",
          "clipId": "clip-36", "member": "m2", "t0": 41.33, "t1": 41.71,
          "quality": 0.86,                    // 0..1 (confidence, smoothness, agreement with other members)
          "snapAt": 0.25,                     // fraction of the snippet where the snap lands (0..1), null for steps
          "approved": true,                   // optional (additive): a human approved it (kc-motion-curation-v1); samplers prefer approved snippets
          "kp": [ [[0.0, 1.0, 0.95]] ]        // (beats*stepsPerBeat + 1) frames × 17 × [x, y, conf]
        } ] }
  ],
  "transitions": [ { "from": "dagger-hold", "to": "clasp-hold", "count": 117 } ]   // observed n-gram counts
}
```

Rules: no NaN; low-confidence joints are interpolated and their conf kept low (renderer may fade them); at most ~40 best snippets per move to keep the file < 20 MB.

Analyzer notes (A8, `kc-analyze motionlib`, `services/analyzer/src/kc_analyzer/motionlib.py`):
- Hold moves: 1 beat, window `[beat - 0.25 p, beat + 0.75 p]`, id `<pose>-hold`, `label` = Korean name from `POSE_KINEMATICS`, snippet id `clip:member:beat` (2 decimals; the same ids the provisional web builder used, so existing `motion-curation.json` decisions keep matching).
- 2-beat phrase moves (start counts 1,3,5,7): `kind: "phrase"`, `beats: 2`, `pose: null`, id `phrase2-<pose>_<pose>`, `label` = poses joined by " → ", snippet id `clip:member:beat+2b`, grouped by exact per-beat pose sequence (mostly sustained poses); built only when both beats pass the hold filters; >= 3 snippets from >= 2 members per move.
- Mined 8-/4-count phrases (A8b): windows cut from count 1 (8-count) and counts 1, 5 (4-count) **whatever they contain** (labels are metadata, not a filter), `kind: "phrase"` with `beats` 8 or 4 (`--literal-phrase-kinds` writes `"phrase8"`/`"phrase4"` instead; the shared-domain parser accepts both spellings and reads them as `kind: "phrase"`, b34f536), `pose: null`, id `phrase<N>-<clip>-<member>-<beat>` of the best snippet, `label` = run-length pose names ("T 자세×2 → 하이 V"), `snapAt` of the first beat, snippet id `clip:member:beat+Nb`. Gates: every beat passes the same frontal-geometry/confidence gates as a hold except at most 2 of 8 (1 of 4) weak beats (listed in `weakBeats`, 0-based); windows overlapping an id-uncertain span are dropped; windows with no pose change (`changes == 0`) are not mined (they are holds); a window needs another member doing the same thing on the same counts (`agree >= 1`, per-beat arm distance <= 30 deg, mirror allowed) or quality >= 0.85. Near-identical windows (mean per-beat arm distance <= 18 deg and compatible legs) are variants of one move (<= 3 snippets); at most 60 moves per length, ranked by agreement, number of changes and quality; left/right-swapped twins link through `mirrorOf`.
- Lower body (A8b): every one-beat snippet has `legs` in `stand | step-L | step-R | wide | kneel | crouch | lift-L | lift-R | null` (null = knee/ankle confidence too low; L/R = viewer-left/right). Hold moves of a pose keep stand/step/wide/unknown; kneel / crouch / lift snippets live in their own `pose: null` hold moves `kneel-hold`, `crouch-hold`, `leg-lift-L-hold`, `leg-lift-R-hold` (the arm pose stays in `labels: [pose]`; lift-L and lift-R are each other's `mirrorOf`). Existing consumers that cast by `move.pose` (kc-gen `realizeRoutine`) therefore never see them. Classes come from hip-knee-ankle geometry relative to the member's standing leg length; thresholds are hand-set on synthetic sheets, not validated.
- Tutorials (A7b, additive, ignored by the current TS parser): clips whose `kind` in the corpus `manifest.json` is `tutorial` get `source: "tutorial"` on every snippet and `kind: "tutorial"` on their `sources[]` entry. A tutorial instructor is authoritative: a mined 8-/4-count window needs no unison partner (`agree` may be 0) but must reach quality >= 0.75 (`--manifest` overrides the manifest path; default `$KC_MEDIA_ROOT/corpus/manifest.json`). Tutorials mine into a move budget of their own (20 per length) so performance phrases with unison do not outrank them. Lower body: stand/step/wide additionally need a mean hip-to-ankle drop >= 1.33 torso, otherwise the snippet is `crouch` (4a80006).
- `events.tempoCheck` (A7b, additive, optional; `{n, R1, R2, suggest: "double" | null, suggestedBpm}`): suggest-only half-time check from the lock of the stop points to the beat grid (R1) and to its 2x harmonic (R2). The beat grid is never changed. `suggest` fires only when bpm < 100, n >= 200, R2 >= 0.25 and R2 >= 1.5 x R1; thresholds were set after the fact on 24 clips with one positive (clip-64), so it is a prompt to listen, not a finding.
- Approximate formation (A6, additive, ignored by the current TS parser): with an `auto-feet` floor the analyzer now fills `team.formation` in windows that have >= 4 identity-trusted members with a 2-30 m lateral spread, and sets `team.formationApprox: true` there (and `summary.formationApprox: true` when any window has it). The score then looks only at left-right symmetry and spacing (depth is ignored because auto-floor depth is unreliable) and is **not part of `team.total` / `summary.total`**. With `manual-4pt` nothing changes: full 2D formation, counted in the total, no flag. UI should label an `formationApprox` number as 대략 추정 and not compare it across clips; transition windows still carry their route score in `formation`, so `summary.formation` mixes both.
- Additive snippet fields (kept by the TS parser since b34f536; all optional): `labels` (per-beat pose id or null), `legs` (dominant class; "mixed" for phrases), `legsByBeat` (phrases), `changes` (adjacent beats whose arms differ by >= 25 deg), `agree`, `weakBeats`.
- Trust filters (new vs the provisional builder): person-frames with `idConfidence < 0.5` are treated as missing; windows overlapping `events.idUncertain` or a window tagged `id-uncertain` are dropped; members with a `confirmed` `events.roleExempt` are skipped. Only clips with a measured beat grid are mined; a re-encode of the same video file is deduped (the longer analysed span wins; e.g. `clip-54-30fps`).
- `transitions` count consecutive 1-beat hold labels per member (only between moves present in the library).
- Curation (`kc-motion-curation-v1`) is applied at build time with the semantics above; a present-but-invalid file aborts with `[error]` (exit 2). `approved` snippets bypass the label-distance and leave-one-out filters only: identity, quality and geometry filters still apply to them (the report lists how many approved snippets those dropped).

# Data contract: `kc-motion-curation-v1` (human review of motion snippets)

Written by the web review page (`/create/library`, W3c) via `GET/PUT /api/motion-curation`. File: `$KC_MEDIA_ROOT/motion-curation.json` (local only — it lists snippets cut from club videos; never commit). Types, parser and the pure `applyCuration` live in `packages/shared-domain/src/motion-curation.ts`.

Why: pose labels are auto-derived from keypoints, and a systematic estimator error (e.g. puffy-sleeve hands-on-hips read as `clasp`, confidence 0.83-0.97, and the other members make the same mistake so leave-one-out agrees) can only be fixed by a person looking at the source frame.

```jsonc
{
  "schema": "kc-motion-curation-v1",
  "updatedAt": "2026-12-13T02:00:00.000Z",
  "snippets": {                               // key = BASE snippet id (a mirrored "~m" id maps to its base id)
    "clip-66:m11:31.76": { "status": "approved", "label": "hands-on-hips" },   // relabel: really this pose
    "clip-84:m15:45.08": { "status": "rejected" },
    "clip-17:m3:15.76":  { "status": "approved" }                              // verified as labelled
  },
  "rules": [                                   // bulk rules for systematic errors
    { "type": "exclude-member", "clipId": "clip-66", "member": "m11", "note": "optional" },
    { "type": "exclude-clip",   "clipId": "clip-54-30fps" }
  ]
}
```

Semantics (consumers must follow these; the analyzer's A8 `motionlib` should honour them too):
- `rejected`, or matched by a rule, and not individually approved: the snippet is **never used**.
- An explicit per-snippet verdict beats a bulk rule (approving one snippet rescues it from an excluded member).
- `approved`: kept, **preferred** when casting (kc-gen `realizeRoutine` adds +0.45 to the score), exempt from per-move caps, and exempt from the label-distance and leave-one-out filters (a human looked at it). A library snippet carries `approved: true`.
- `label` (only with `approved`): the pose the snippet really shows; it is moved to the 1-beat `hold` move of that pose (created if missing). Unknown pose ids are a parse error. A `label` next to `rejected` is dropped.
- Missing file = nothing reviewed. A present but invalid file is an error (never silently ignored: a rejected snippet must not come back).
- Pose vocabulary gained `hands-on-hips` (허리 손, 17th pose in `ROUTINE_POSES`).

Applying: `applyCuration(library, curation)` is pure and idempotent; `buildProvisionalLibrary(clips, { curation })` applies it before selection (so a rejected snippet is replaced by the next best one); `realizeRoutine(model, library, { curation })` applies it too (omit when the library is already curated). `/api/motion-library` serves the curated library (`?curated=0` = as built, used by the review page so decisions can be undone).

---

# Data contract: `kc-sheet-v1` (part-aware 8-count cheer sheet)

Written by `services/posebench/sheet_export.py` to `$KC_MEDIA_ROOT/library/<clipId>/sheet.json` (local only — derived from club videos; never commit). Validated by `parseKcSheetV1` in `packages/shared-domain/src/sheet.ts` and served by `apps/studio-web` via `GET /api/library/<clipId>/sheet` (404 JSON error when missing, 422 when malformed).

Conventions: `t` in **seconds of the source video**; `box` normalised **0..1** (`[x0, y0, x1, y1]`) from the member's 2D keypoints at that count padded 15% on each side (`null` if missing); arm shapes are English labels of `cheer_canon.VOCAB` (`"moving"` = transit); `relL` / `relR` map `canon_eval.relation` (`"match"` -> `"match"`, `"near (one grid step)"` and `"near (look-alike)"` (a `canon_eval.LOOK_ALIKE` camera look-alike pair) -> `"near"`, any other non-match -> `"off"`, unjudged -> `null`). An otherwise `"off"` held arm whose member's own local 3D emission evidence (nanmean over observed `ok` frames in landing frame `+-0.14 s` in `_canon.json` v3 `scores`, storing all observed held shapes) supports the part's shape within `canon_eval.UNSURE_TAU` (`score[ref] >= score[mine] - TAU - 1e-9`) is downgraded to unjudged (`relL`/`relR = null`, shown as grey "판정 보류" in the studio) and counted in `summary[id].unsure`; it is excluded from `judged` and is NOT ok for `LEVEL_ARM_OK` leg level parts. Members with `0` judged arms are omitted from `summary` so the studio renders "—" / no score rather than "0%". Missing values are `null`, never NaN.

```jsonc
{
  "schema": "kc-sheet-v1",
  "window": "clip-54_002-094_f30",
  "canonVersion": 3,                             // optional: cheer_canon.CANON_VERSION used to export this sheet
  "fps": 30,
  "refMember": "4",                              // 1-based reference member id, or null (never a role-exempt member)
  "video": { "width": 1920, "height": 1080 },
  "members": ["1", "2", { "id": "3", "roleExempt": true }, "4"], // string id, or { "id", "roleExempt": true } for role-exempt members (old string-only sheets still parse)
  "counts": [
    {
      "t": 2.7, "bar": 1, "count": 7,            // source-video seconds; count 1..8
      "cells": {
        "1": {
          "L": "T side", "R": "hand on hip",
          "refL": "T side", "refR": "hand on hip",
          "relL": "match", "relR": "match",      // "match" | "near" | "off" | null
          "box": [0.12, 0.55, 0.24, 0.91],       // normalised 0..1, or null
          "inferL": false, "inferR": false,      // optional: arm read from the 2D silhouette (3D not usable)
          "leg": "stand",                        // optional: coarse leg class ("stand" | "kneel" | "squat" | "lunge" | "heel kick L" | "heel kick R" | "jump" | "moving" | "unknown" | null)
          "refLeg": "stand",                     // optional: expected coarse leg class for this member's part (or null)
          "legGrade": "match"                    // optional: conservative leg grade ("match" | "off" | "level" | "none" | null)
        }
      }
    }
  ],
  "parts": {                                     // keyed by bar number; omitted for unison bars
    "20": {
      "parts": [["1", "3"], ["2", "4"]],
      "relations": [{ "kind": "canon", "counts_later": -4, "share": 0.93 }]  // "different" | "canon" | "mirror"
    }
  },
  "formation": {                                 // optional; keyed by bar number (formation_check.py)
    "27": {
      "verdict": "broken",                       // "symmetric" | "broken" | "asymmetric" | "unknown"
      "moving": false,
      "rows": [["1", "2", "3", "4", "5", "6", "7"]],  // front to back, each left to right
      "centreX": -0.02,                          // stage metres, audience view (+x = right, +y = back)
      "positions": { "1": [-2.41, 0.12] },       // ground-contact feet per member, metres
      "worstOffender": {                         // only on "broken": not moving, nobody missing, >= 0.4 m off
        "member": "7", "partner": "1", "axis": "x", "direction": "left", "metres": 0.55, "ambiguous": false
      }
    }
  },
  "waves": [                                     // optional; omitted when no wave bars are detected (wave.py)
    { "bar": 19, "direction": "left_to_right", "stepBeats": 1.23, "order": ["1", "2", "3", "4"], "offBeats": { "1": -0.44, "2": 0.09, "3": 0.09, "4": -0.09 } }
  ],
  "summary": {                                   // role-exempt members are omitted from summary and all team averages
    "4": { "judged": 358, "match": 0.796, "matchOrNear": 0.86, "unsure": 12 } // `unsure` optional: arm cells downgraded off -> unsure
  }
}
```

Role-exempt members (members performing a different role from the squad) are configured privately per posebench window in `$KC_MEDIA_ROOT/posebench/roles.json` (`{ "<window_id>": { "roleExempt": ["3"], "why": "..." } }`; posebench never reads `kc-ids` `ids.json` because member numbering differs). Exempt members are excluded from part clustering, arm/leg majority voting, reference member selection, formation symmetry pairs (their floor position stays visible in `formation[bar].positions`, unjudged), and `summary`; their cells keep decoded arm/leg labels (`L`, `R`, `leg`, `box`) with `refL/refR/relL/relR/refLeg = null` and `legGrade = "none"`. `parseKcSheetV1` normalises `members[]` into `members: string[]` plus optional `roleExempt?: string[]`.

Optional `waves[]` lists 8-count bars where `wave.py` detects a wave (`bar`, `direction`, signed `stepBeats`, left-to-right `order` of graded seen members, and per-member `offBeats` centred on the squad's median where `+` is late), leaving arm and leg cells on those bars unjudged (`relL`/`relR`/`refL`/`refR`/`refLeg = null`, `legGrade = "none"`) so dancers are not marked `off` for not moving in unison. As a known v1 trade-off, both arms are neutralised for the whole 8-count wave bar even when a wave only uses one arm or part of the bar.

Internal posebench canon cache (`$KC_MEDIA_ROOT/posebench/notation/<wid>_canon.json`): carries top-level `canon_v: 3`, `trim`, `role_exempt`, and per-member count records with `scores: { "L": { <shape>: <mean_ll> }, "R": { ... } }` storing all observed held-shape mean emission log-likelihoods over `ok` frames in landing frame `+-0.14 s` (`+-2` frames at 15 fps, `+-4` at 30 fps; unobserved NaN spots are penalized below `TRANSIT_LL` in Viterbi and omitted from `scores` nanmean; empty `{}` for transit/2D/edge counts). `canon_eval.load_canon_doc` invalidates caches whose `canon_v` (or missing `scores`), `trim.active_range`, or `role_exempt` do not match the current session.

