# `services/analyzer`

**KO** — 응원단 영상 한 편을 오프라인으로 분석해 `kc-analysis-v3` JSON(멤버 ID 고정 · 반박(half-beat) 단위 판정 · 이벤트 · 요약)을 만드는 파이프라인입니다. `apps/studio-web`이 이 JSON을 읽습니다. 계약: [`docs/rebuild/CONTRACT.md`](../../docs/rebuild/CONTRACT.md), TS 파서: `packages/shared-domain/src/analysis-v3.ts`.

**EN** — Offline pipeline that turns one cheerleading video into a `kc-analysis-v3` JSON (persistent member IDs, half-beat judgements, events, summary) consumed by `apps/studio-web`. Media, weights and outputs stay outside git (`$KC_MEDIA_ROOT`, default `~/Desktop/KC-local`).

## Install / 설치

Requires `ffmpeg`/`ffprobe` on `PATH` and [uv](https://docs.astral.sh/uv/). Python 3.12 only.

```sh
cd services/analyzer
uv sync                      # installs rtmlib, onnxruntime, trackers, beat-this, torch ...
uv run pytest -q             # 126 tests (math/logic and pipeline units on synthetic data)
```

Model weights download on first use into the user cache: RTMO `m` (~89 MB; `l` ~176 MB) into `~/.cache/rtmlib/hub/checkpoints`, beat-this `final0` via the `beat-this` package. Their licenses are not stated by the packages (see the root README).

## Run / 실행

```sh
# one video -> $KC_MEDIA_ROOT/library/<clipId>/{video.mp4,audio.wav,poses.raw.json,analysis.json,thumb.jpg,run.json}
uv run kc-analyze video ~/Desktop/KC-local/samples/NeSFp4C3Hf4.mp4 \
    --clip-id NeSFp4C3Hf4 --title "KAIST ELKA — 그대 그리고 나" [--members 5] [--start 10 --end 70] [--fps 15]

# stage by stage re-runs: cached stages are reused, --force redoes them
uv run kc-analyze reapply NeSFp4C3Hf4            # re-apply ids.json overrides + recompute judgements (no pose)
uv run kc-analyze reapply NeSFp4C3Hf4 --floor=x0,y0,x1,y1,x2,y2,x3,y3 --stage-w 8 --stage-d 4.5   # manual floor (near-left, near-right, far-right, far-left); --floor= or --floor=auto returns to the automatic floor; saved in run.json
uv run kc-analyze audio song.mp3 --out beats.json # beats / downbeats / 8-count grid / sections only
uv run kc-analyze debug NeSFp4C3Hf4 -n 6          # skeleton + id overlay frames -> $KC_MEDIA_ROOT/debug/<clipId>/ (+ timing null test)
uv run kc-analyze nulltest 85lm83M1ydM            # true beat grid vs +-1/4-beat and +-6 %-tempo grids (timing validity)
uv run kc-analyze calibrate 2yP0YdrRn5w           # arm-angle noise floor per noise-reduction option (skilled-unison clips)
uv run kc-analyze motionlib [clipId ...] [--sheet s.png] [--phrase-sheet p.png] [--report r.md]   # kc-motion-lib-v1 real-motion library (holds + leg classes + mined 8-/4-count phrases) -> $KC_MEDIA_ROOT/motion-library.json (honours motion-curation.json)
uv run kc-analyze batch ~/Desktop/KC-local/corpus/manifest.json   # kind=performance; resumable (skips clips with analysis.json), keeps going on failure,
                                                                  # writes library/batch-summary.{md,json}; --force / --kind all / --only=id1,id2 (use '=' for ids starting with '-')
```

| Option | Meaning |
|---|---|
| `--floor x0,y0,...,x3,y3` | 4 floor corners (near-left, near-right, far-right, far-left; normalised or pixels) -> `manual-4pt` homography on a `--stage-w` × `--stage-d` (10 × 6 m) stage. **Formation is only judged with this.** Without it an `auto-feet` guess is used for the minimap and is *not* metric. |
| `--count-offset N` | shift which beat is count 1 (0-7) |
| `--audio song.mp3 [--audio-offset s]` | take beats from an external song when the video has no audio |
| `--bpm B [--beat-offset s]` | manual tempo grid |
| `--tiles 2` | extra overlapping square detection tiles over the whole long side (2x slower; also picks up audience, kept for experiments) |
| `--quality high` | small/far dancers: finds the stage band (densest 70 % of person-box centres on 24 frames), then detects on overlapping square tiles of that band besides the full frame and merges by box NMS; tile-border-cut boxes are dropped. 3-5x slower pose stage (about 2 fps instead of 7-8 on an M3 Pro). Part of the pose cache key. Default stays `standard` |
| `--pose-model s\|m\|l` | RTMO size (default `m`) |

Videos **without an audio track** (e.g. clips downloaded video-only) fall back to a *motion-derived* tempo (autocorrelation of group wrist/ankle speed). It is flagged in `pipeline.beats`, **timing is not graded** in that case (the grid is fitted on the same stops), and it can be wrong — pass `--audio` or `--bpm` for real scores.

`ids.json` (`kc-ids-v1`, written by the web UI) supports `merge`, `rename`, `split`, `exclude`; `reapply` applies it.

## Pipeline / 파이프라인

```mermaid
flowchart LR
  V[video.mp4] --> I[1 ingest<br/>ffprobe, audio.wav]
  I --> A[2 audio<br/>beat-this final0<br/>robust BPM, 8-count grid, sections]
  I --> P[3 pose<br/>RTMO COCO-17<br/>onnxruntime CoreML/CPU<br/>dark-stage CLAHE]
  P --> T[4a ByteTrack<br/>tracklets]
  T --> S[4b stitching<br/>Hungarian slots<br/>idConfidence<br/>ids.json overrides]
  S --> F[5 floor<br/>4-pt or auto-feet]
  S --> N[6 analyze<br/>stops, wave/canon, mirror,<br/>transition, LOO grades]
  A --> N
  F --> N
  N --> W[7 writer<br/>analysis.json kc-analysis-v3]
  P -. cache .-> R[(poses.raw.json)]
  T -. cache .-> R
```

Stage notes

- **Judgement** per half-beat window: arm (25 %), leg (25 %), timing (25 %), formation (25 %); thresholds arm 10/20/35°, leg 7/12/20° (calibrated on the noise floor of skilled-unison clips, `kc-analyze calibrate`), timing 0.03/0.06/0.10 s from the nearest beat (graded only when the stop phases lock to the beat grid, Rayleigh p<0.01), position 0.15/0.30/0.45 m; points 100/80/50/0. Arms/legs are image-plane segment angles (Savitzky-Golay-smoothed keypoints, shoulder-width yaw correction, confidence-weighted) compared with a **leave-one-out** reference (circular mean of the other members doing the same move), ±1 sample time-shift tolerance; arms are compared only while the wrist is holding (< 1 torso/s); members persistently off the group are exempt (`events.roleExempt`). Window/member totals average the available components; grade of an averaged score uses cuts 90/65/25.
- **Pattern detection** (automatic): `unison`, `mirror` (L-R flipped match clearly better), `canon`/`wave` (monotone lag chain in arm elevation; stagger subtracted before judging, emitted in `events.waves`), `level` (kneeling vs standing -> legs exempt), `transition` (team travelling -> route only, `events.transitions`), and `excluded` windows (`pattern: null`, tags `excluded`+reason) when < 2 comparable members. Per-member `abstain`: `occluded`, `low-conf`, `role-exempt`.
- **Timing**: stop points = wrist/ankle speed minima after a fast move, snapped to the nearest half-beat (stagger-adjusted).
- **Limits**: 15 fps analysis (one sample = 67 ms) limits timing precision; per-stop timing is noisy (circular sd ~0.08-0.09 s at R~0.3, not reduced by smoothing or 30 fps) so only aggregates are meaningful. Identity stitching (anchors first, fragments after; `idConfidence` + `events.idUncertain` mark hand-overs that may be swapped, a heuristic score and not a probability) is validated visually on a few clips only and has no ground-truth labels; a non-member who is on stage at the same time (foreground crew, a 13th dancer) can still take a slot (flagged when it was a near tie, otherwise fix it with `ids.json` `exclude`); dense 15+ person rows and far/small dancers (stairs, wide stages) lose detections.
