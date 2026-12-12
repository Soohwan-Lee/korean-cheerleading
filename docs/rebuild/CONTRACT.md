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
    "thresholds": { "arm": [10,20,30], "leg": [5,10,15], "timing": [0.08,0.16,0.24], "position": [0.15,0.30,0.45] },
    "windows": [
      { "t0": 0.16, "t1": 0.35, "bar": 0, "count": 1, "half": 0,
        "team": { "arm": 92.1, "leg": 88.0, "timing": 95.0, "formation": 90.0, "total": 91.3, "grade": "PERFECT" },
        "members": {
          "m1": { "arm": 95, "leg": 90, "timing": 100, "total": 95, "grade": "PERFECT",
                  "limbs": { "lArm": "PERFECT", "rArm": "GREAT", "lLeg": "PERFECT", "rLeg": "PERFECT" },
                  "armErrDeg": 6.2, "legErrDeg": 3.1, "timingErrSec": -0.03,
                  "abstain": null }            // or "occluded" | "low-conf" | "role-exempt"
        },
        "pattern": "unison",                    // detected/declared: unison | mirror | canon | wave | level | transition
        "tags": ["point-move"] }
    ]
  },

  "events": {
    "stopPoints": [ { "t": 3.51, "member": "m1", "limb": "rArm", "nearestBeat": 3.48, "errSec": 0.03 } ],
    "waves": [ { "t0": 20.1, "t1": 22.0, "direction": "left-to-right", "order": ["m1","m2"], "lagSec": [0,0.19], "spacingCv": 0.12 } ],
    "transitions": [ { "t0": 30.0, "t1": 31.5, "movers": ["m2","m4"], "departSpreadSec": 0.1, "arriveSpreadSec": 0.2 } ]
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
  "exclude": ["t40"] }                           // not a member (audience, band)
```
The analyzer re-applies `ids.json` and recomputes judgements without re-running pose.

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
