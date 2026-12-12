# Data contract: `kc-analysis-v3`

Single JSON produced by `services/analyzer` for one video, consumed by `apps/studio-web`. TypeScript types + validating parser live in `packages/shared-domain/src/analysis-v3.ts`; Python writer in `services/analyzer`. Both sides must round-trip the fixture `packages/shared-domain/test/fixtures/analysis-v3.min.json`.

Conventions: times in **seconds** (float, video timeline); image coords **normalized 0..1** (x right, y down) relative to the full video frame; floor coords in **metres** (x = stage right from audience view positive, y = depth away from audience positive, origin = stage centre front); angles in degrees. Keypoint order = COCO-17. Missing values = `null`, never NaN.

```jsonc
{
  "schema": "kc-analysis-v3",
  "createdAt": "2026-12-12T12:00:00Z",
  "source": {
    "videoFile": "NeSFp4C3Hf4.mp4",          // basename only (relative to media root)
    "title": "KAIST ELKA — 그대 그리고 나",   // optional display title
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
          "occluded": false }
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
                  "abstain": null }            // or "occluded" | "low-conf" | "role-exempt" (different role / persistently off the group)
        },
        "pattern": "unison",                    // detected/declared: unison | mirror | canon | wave | level | transition
        "tags": ["point-move"] }      // also: "timing-no-lock" (beat grid does not explain the motion: timing null),
                                           // "timing-ungraded" (motion-derived beats), "subgroup", "role-exempt-members", "level", "stagger-removed"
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
                      "excludedFrac": 0.545, "medianErrDeg": 12.1, "othersMedianErrDeg": 8.2 } ]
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
The analyzer re-applies `ids.json` (identity overrides, `roleExempt`, `roleInclude`) and recomputes judgements without re-running pose (`kc-analyze reapply`).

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

---

# Data contract: `kc-motion-lib-v1` (real-motion library for generation)

Produced by `kc-analyze motionlib` (A8) from analyzed corpus clips; consumed by `packages/kc-gen` + `/create` (W3). File: `$KC_MEDIA_ROOT/motion-library.json` (local only — derived from club videos; never commit). A tiny synthetic fixture for tests lives at `packages/shared-domain/test/fixtures/motion-lib.min.json`.

Normalization: COCO-17 keypoints, root = hip midpoint at (0,0), y **up**, unit = torso length (shoulder-mid ↔ hip-mid) = 1.0, facing the audience (viewer-left = performer's right, as in video). Each snippet is resampled to a fixed **`stepsPerBeat` = 12** grid, so it can be time-warped onto any BPM by placing beat k at the song's beat k.

```jsonc
{
  "schema": "kc-motion-lib-v1",
  "createdAt": "2026-12-13T00:00:00Z",
  "stepsPerBeat": 12,
  "sources": [ { "clipId": "UJlXXOm4xeg", "title": "성균관대 킹고 — 질풍가도", "bpm": 158.2 } ],
  "moves": [
    { "id": "dagger-hold",                    // stable slug
      "label": "대거",                         // Korean display name (16-pose vocabulary when matched, else "동작 7")
      "pose": "dagger",                       // RoutinePose id when matched, else null
      "kind": "hold",                         // "hold" (snap→hold on a count) | "phrase" (8-count) | "step" (footwork) | "transition"
      "beats": 1,                             // length in beats (1 for count moves, 8 for phrases)
      "mirrorOf": "dagger-hold-m",            // id of the L↔R mirrored move, or null
      "snippets": [
        { "id": "UJlXXOm4xeg:m2:41.33",
          "clipId": "UJlXXOm4xeg", "member": "m2", "t0": 41.33, "t1": 41.71,
          "quality": 0.86,                    // 0..1 (confidence, smoothness, agreement with other members)
          "snapAt": 0.25,                     // fraction of the snippet where the snap lands (0..1), null for steps
          "kp": [ [[0.0, 1.0, 0.95]] ]        // (beats*stepsPerBeat + 1) frames × 17 × [x, y, conf]
        } ] }
  ],
  "transitions": [ { "from": "dagger-hold", "to": "clasp-hold", "count": 117 } ]   // observed n-gram counts
}
```

Rules: no NaN; low-confidence joints are interpolated and their conf kept low (renderer may fade them); at most ~40 best snippets per move to keep the file < 20 MB.
