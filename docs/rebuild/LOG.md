# Rebuild log

Newest entry on top. Each entry: date · stage · who · what changed · how verified · next.

## 2026-12-13 · A1 + A2 · analyzer agent — samples with audio, timing validity
**A1** (cfaa225): the 4 legacy samples were 15 s video-only excerpts; re-downloaded in full with audio into `KC-local/corpus/` (added to `manifest.json`, kind=performance) and re-analyzed with `--force`. Bug found on the way: `library/<id>/video.mp4` stayed a symlink to the old 15 s file (first re-run silently reused it) -> `link_video` now replaces a stale link; caches built from a replaced source need `--force`. All four have `pipeline.beats = beat_this final0`, pass `parseAnalysisV3`. Timing is non-null on 2 of 4 (NeSFp4C3Hf4, Fgrzwi1sR5Q); AA_L3ujlRN4 and j6ErVC36jiM have no significant beat lock (R 0.05 / 0.01, p 0.5 / 0.8) so timing is deliberately `null` (tag `timing-no-lock`). The 4-clip target "non-null timing" is therefore **not** met for those two, on purpose.

**A2** (d1e065a) — why the old metric was invalid: errors were taken to the nearest *half-beat* with 0.08/0.16/0.24 s thresholds; at 158 BPM the half-beat period is 0.19 s so no stop can be farther than 0.095 s -> everything PERFECT/GREAT, unrelated grids scored 96.
- Real stops are phase-locked at **beat** rate (Rayleigh R 0.15-0.36 on 5 clips) but not at half-beat rate (R 0.04-0.13), so errors are now measured to the nearest beat. Thresholds `timing` = 0.03/0.06/0.10 s (`judgements.thresholds.timing`; CONTRACT.md example still shows the old numbers, the file's values are authoritative). Random phases now average ~39-42 points (GOOD), per-clip chance simulated in `nulltest`.
- `events.beatLock` (additive, not in the TS parser yet): `{n, R, Z, p, offsetSec, periodSec, graded}`. Timing is graded only if Rayleigh p<0.01, R>=0.10 and n>=30; otherwise `timing: null`, window tag `timing-no-lock`. When graded, the clip-level offset (mean phase x period = camera/audio latency + detector lag; ranged -0.08..+0.14 s over clips) is removed and reported, because a constant shift cannot be told apart from latency; it is NOT silently hidden.
- `kc-analyze nulltest <clipId...>` (also run by `debug`) writes `KC-local/debug/<id>/nulltest.{md,json}`; code in `timing.py`, tests in `tests/test_timing.py` (synthetic + real 85lm83M1ydM when present, 47 pass).
- **Margins on the 질풍가도 clip 85lm83M1ydM (157.89 BPM, 1332 stops):** true grid R=0.303 (Z=122, p~1e-53), grids x0.94 / x1.06 R=0.046 / 0.022 (not significant) -> R ratio x6.5; calibrated points true 55.0 vs tempo-wrong 43.2 / 39.0 vs chance 39.3 (+11.8 / +15.6); +-1/4-beat shifts keep R but the offset becomes -0.109 / +0.079 s (true -0.015 s) and raw points fall 54.6 -> 32.5 / 41.7 (+12.9 vs best shift). Other 질풍가도 (C9er8zlV03g): R ratio x6.6, calibrated +11.8; but true-grid offset is +0.137 s, so raw ¼-shift is *not* worse there (offset cannot be separated from latency).
- Other clips (R true / best wrong-tempo): UJlXXOm4xeg 0.356/0.077 (x4.6), NeSFp4C3Hf4 x3.4, Fgrzwi1sR5Q x2.7, 2yP0YdrRn5w x2.1 (a +6% grid still has R=0.106), -a1BDL2Jjsw x1.1 (tempo scan peaks at s=1.02, i.e. beat_this tempo is ambiguous by ~2% there). Independent tempo scan x0.7-1.4: peak exactly at 1.00 for NeSFp4C3Hf4, Fgrzwi1sR5Q, 85lm83M1ydM, C9er8zlV03g, UJlXXOm4xeg (the audio grids are validated by the motion), no peak for AA_L3ujlRN4 / j6ErVC36jiM.
- Effect on scores (reapply, same poses): 85lm83M1ydM total 66.4 -> 58.9, C9er8zlV03g 63.1 -> 52.0, UJlXXOm4xeg 62.7 -> 57.2, 2yP0YdrRn5w 59.4 -> 51.5, -a1BDL2Jjsw 64.8 -> 58.3 (timing ~96 -> ~40-55).
- Limits (observed, not fixed): per-stop timing is noisy (circular sd ~0.09 s at R 0.3; 15 fps sampling = 0.067 s), so a single stop says little and only aggregates are meaningful; half-beat ("and") moves are scored against the beat and look like errors; scores are still not validated against human judging.

## 2026-12-13 · W1 · web-rebuild agent — `/create` step 1: song, real beat grid, audio-driven counts
Scope change (orchestrator, user): work in tickets (BACKLOG.md) and drop the R3F capsule-mannequin plan. The S5 entry below describes the superseded 3D stage; its `Stage3D`/`mannequin`, the `three`/`@react-three/fiber` deps and the four 3D screenshots are removed. The kc-gen S5 code (song/motion/reference), `lib/create/{edit,estimate}.ts`, `Timeline.tsx`, `Inspector.tsx`, `PoseGlyph.tsx` stay in the tree **unused by the page** until W2-W4 decide what to keep.

**Built**
- `/create` is now only: song chips + upload -> beat grid -> big 1-8 count HUD (`CountHud`, written to the DOM from the audio clock's own animation frame), whole-song strip (`BeatStrip`: waveform, every beat with its count, bar starts with time, click = seek, snaps to the nearest beat) -> transport (Space, arrows = 1 count, Shift+arrows = 8 counts, 0.5/0.75/1x) + metronome (count 1 = high tone). Deep link `/create?song=<id>&t=<sec>`.
- Missing beats: `POST /api/songs/<id>/analyze` runs `uv run --project services/analyzer kc-analyze audio <song> --out <tmp>` as a background job (`jobs-core.ts`, one per song, 15 min timeout, tail of stdout/stderr, validated with `parseBeats` and renamed atomically to `songs/<id>/beats.json`); `GET` returns `{state, elapsedMs, tail, error, command}`; the page starts it automatically once per song and polls every 0.8 s. The CLI prints nothing while it runs, so progress is an indeterminate bar + elapsed seconds, not a percentage. Failure shows the error, the output tail and the exact command; `uv` is found via `KC_UV`, `~/.local/bin/uv`, then PATH; the analyzer dir via `KC_ANALYZER_DIR` or by searching upwards for `services/analyzer`.
- "1카운트 위치 맞추기": `PUT /api/songs/<id>/beats {countOffset 0..7}` rebuilds the counts with the analyzer's `build_counts` rule (`lib/create/grid.ts`) and saves it, so a wrong count-1 can be fixed by a club member without a terminal. (`kc-analyze audio --count-offset` is the CLI equivalent.)

**Verified** (this machine: macOS, Chrome for Testing 1440x900, `npm run dev`)
- `npm test` 92/92 (5 new: count rebuild vs analyzer rule, binary search, JobRegistry success/dedupe/exit code/invalid output/ENOENT/timeout), `npm run typecheck`, `npm run build` clean.
- Job flow against a temp `KC_MEDIA_ROOT` with only `returns.mp3`: page showed progress, `kc-analyze audio` finished, grid opened by itself (~9 s from page load to HUD, of which ~5 s analysis for a 55 s clip). With `KC_UV` pointing nowhere the job ends as `failed` with a Korean message + the command (screenshot).
- Timing, 질풍가도 (158.2 BPM) and Returns, in-page rAF logger, raw `audio.currentTime` read in the frame in which the HUD digit changed: change happens 2-16 ms after the beat time (median 9 ms, n=35; Returns median 10 ms, p95 17 ms, one 73 ms outlier caused by a 240 ms main-thread stall; at 0.5x median 6 ms, max 12 ms). Digit always equalled the analyzer's count at each change (79 of 79). Chrome updates `audio.currentTime` every ~16.6 ms, so ~1 frame is the floor.
- Metronome scheduling (wrapped `OscillatorNode.start`, predicted audible time in audio-time vs nearest beat): 36 clicks, median +5 ms, max +14 ms (Returns median +6 ms, max +16 ms; 0.5x median +1.5 ms). Count-1 clicks use the high tone (5 of 36). This is scheduling accuracy only: the actual output-device latency is not compensated and the sound was not listened to.
- Grid vs music (offline, independent onset detector, only a rough sanity check): the strongest onset within +-60-70 ms of a beat lies a median 10-35 ms after it (spread sd ~33 ms, 91-128 of ~140 beats usable) depending on detector settings. That is consistent with beat-this' 20 ms frame grid but does not prove sample-accurate alignment.
- Screenshots: `docs/screenshots/v3-create-w1-{analyzing,counts,sequence,failed}.png` (sequence = 8 consecutive counts at 0.5x, 24.8 s onwards).

**Gaps / not verified**
- Not listened to: nobody heard the metronome against the song; "does count 1 land where the band says 하나" is exactly what the 1카운트 buttons are for, and is unverified on real use. Upload through the UI, Windows/Safari and songs longer than ~1 min are untested (decode + analysis time for a 3-4 min song unmeasured).
- `sections` ("구간 B/C") shown in the HUD are the analyzer's energy labels, not intro/verse/chorus. Estimate fallback ("임시 추정") is a single-tempo guess and cannot be saved.
- Next: W2 (generation from A8 real snippets) needs `kc-motion-lib-v1`; until A8 exists W2 uses a stub library.

## 2026-12-13 · S5 · web-rebuild agent — `/create` v3: real-grid routines, 3D mannequins, editing, export
**Built** (`packages/kc-gen`, `apps/studio-web`)
- Songs: `GET/POST /api/songs`, `/api/songs/<id>/audio` (Range 206/416), `/api/songs/<id>/beats` (404 + CLI hint, 422 if unparsable). Songs = `$KC_MEDIA_ROOT/audio/*.mp3` + uploads (`songs/<id>/audio.*`); beats cache `songs/<id>/beats.json` (same fields as `kc-analysis-v3.audio`). Missing -> panel with `cd services/analyzer; uv run kc-analyze audio <song> --out <songs/id/beats.json>` (`--out` is needed: default `beats.json` next to the song would collide between songs) or an in-browser "임시 추정" (onset-flux autocorrelation, single global tempo, count-1 guessed).
- `kc-gen/song.ts`: 8-count blocks from measured counts, loudness-rank energy per block (decoded in the browser), section rule (intro / verse / pre-chorus / chorus runs / outro), chorus motif reuse (M1/M2), energy -> step/pose intensity, `generateSongRoutine` deterministic per seed, partial regenerate with locks (upper/lower counts, pattern, formation, whole bar), 4-20 members.
- `kc-gen/motion.ts`: humanoid proportions, FK arms from the 16-pose angles, two-bone IK legs with pelvis sink, COCO-17 keypoints, playback model (hold, snap-arrive on the beat in 0.17 s ease-out, footwork, formation moves arriving on the count).
- `kc-gen/reference.ts`: `routineToReferenceAnalysis` -> valid `kc-analysis-v3` (`pipeline.kind = reference-routine`, synthetic COCO-17 from a virtual front camera, metric floor positions, null judgements); `exportSongSheet` -> Korean timed 8-count markdown.
- `/create`: R3F stage (dark floor, backdrop, spot cones, hourglass-torso dancers in dress/ribbon/pompoms with contact shadows, COCO-17 overlay), camera 관객석 정면 / 위에서 / 자유 회전 (+ `close` via `?cam=close`), HUD, metronome, rate 0.5/0.75/1x, playback driven only by `audio.currentTime` (`useAudioClock`), timeline lanes (음원 waveform / 구간 / 대형 / 패턴 / 상체 / 하체), inspector with pose picker thumbnails, locks, regenerate bar, seed, 입문/숙련, 8카운트표 .md and 기준 안무 .json export. Deep link `?t=<sec>&cam=front|top|close`.

**Verified** (this machine only)
- `npm test` 87/87 (15 new kc-gen song tests incl. snap arrival, rigid bone lengths over time, stage bounds, reference parse; 6 new studio-web tests), `npm run typecheck`, `npm run build` clean.
- API checked with curl (list, beats, Range 206/416, traversal 404). Playwright (Chrome for Testing, swiftshader) at 1440x900: 질풍가도 playing (audio.currentTime advances, HUD count matches), Returns loads (157.9 BPM), 0.5x sets playbackRate, pose edit -> auto-lock, regenerate bar and full regenerate keep locks, both downloads fire, no console errors (only THREE.Clock deprecation and swiftshader ReadPixels warnings).
- Exported 질풍가도 reference JSON passes `parseAnalysisV3` and opens in `/analyze/<id>` (stage mode, 8 synthetic skeletons, floor distances; all judgements null by design).
- Screenshots: `docs/screenshots/v3-create-{front,skeleton,top,sequence}.png` (synthetic mannequins only, no real people).

**Gaps / not verified**
- Not done: a `reference` overlay inside the analyze player (reference JSON is only loadable as a clip); next step = compare a real clip against it per count.
- Not verified: upload route in browser, Windows/Safari, real-GPU performance (only software GL; 20 members renders but frame rate unmeasured), audible metronome.
- Section labels come from a loudness rule, not the analyzer's "구간 A/B" labels or a learned model. Songs are ~55 s clips. Mannequin is a low-poly primitive figure (no faces, small notches where skirt meets torso); pompom is 90 instanced streamers. "Realism" was judged by eye only; no user study.
- The generator is rule-based over the existing 16 poses / 7 steps, not learned from the corpus keypoints yet (that is the planned S6 step).

## 2026-12-13 · S2b · analyzer agent — corpus `batch` + generalization check
- `kc-analyze batch <manifest.json>`: resumable (skips clips that already have `analysis.json`, `--force` redoes), continues after a failed clip, prints and writes `KC-local/library/batch-summary.{md,json}` (members, BPM, total/arm/leg/timing, grade counts, seconds). Video paths are resolved to absolute, so ids like `-a1BDL2Jjsw` work (pass `--only=-a1BDL2Jjsw`).
- New: `drop_duplicate_tracklets` (a tracklet that mostly shadows a stronger one is dropped before slot seeding, so ghost detections can no longer occupy a member slot) and a stronger frame-level duplicate test (box nesting / keypoint overlap).
- Run on 4 unseen performances (incl. the dash-id clip -a1BDL2Jjsw: 161 s, 9 members, 167 BPM, total 64.8, 10 min) (RTMO-m, CoreML, 15 fps; 4-10 min each): 2yP0YdrRn5w (114 s, 9 members, 150 BPM, total 59.4), C9er8zlV03g (100 s, 12 members, 167 BPM, total 63.1), UJlXXOm4xeg (128 s, 4 members, 158 BPM, total 62.7). All four pass `parseAnalysisV3`. Observed, not verified against ground truth: member counts were estimated automatically (UJlXXOm4xeg 4 matches the visible 4 dancers; the other two not hand-counted), 13-26 leftover tracklets per clip (coverage per member 55-90 % of frames), staggers/transitions are sparse, timing score is high (95-97) for every clip regardless of content, so it is not discriminative at 150-170 BPM. Scores are not comparable to human grading; nothing here is validated.

## 2026-12-13 · S2 · analyzer agent (Claude Opus 5.5) — `services/analyzer` v0.3.0
**Built** (`services/analyzer`, uv, py3.12; README KO/EN + mermaid; legacy `audio-analyzer`/`cv-extractor` READMEs marked superseded)
- CLI `kc-analyze`: `video` (cached stages; `--force`), `reapply <clipId>` (ids.json + judgements, no pose), `audio song.mp3` (beats/8-count/sections), `debug <clipId>` (skeleton+id frames to `KC-local/debug/<clipId>/`), `batch <manifest.json> [--kind performance] [--only ids]` (requested by orchestrator; clip id = manifest `id`, title = manifest `title`).
- Stages: ffprobe/ffmpeg -> beat-this `final0` (mps) with Theil-Sen BPM, 8-count phase = downbeat parity scored by onset+loudness rise (`--count-offset`), "구간 A/B" sections -> RTMO-m (rtmlib, onnxruntime CoreML EP, CPU fallback; dark-stage CLAHE) -> ByteTrack (`trackers`) tracklets (split on impossible jumps) -> Hungarian slot stitching (position/size/limb-ratio/torso-colour, duplicate-overlap tolerance, 2nd gap-fill pass) -> `m1..mN` L->R at seed frame, leftovers `t<k>`, non-members dropped (tiny / low score / static / audience edge) -> floor (`--floor` manual 4-pt, else rough `auto-feet`) -> judgements -> `analysis.json`.
- Judgement: leave-one-out arm/leg (segment angles, +-1 sample shift), stop-point timing vs half-beat grid, **auto patterns**: `unison`, `mirror`, `canon`/`wave` (stagger subtracted; `events.waves` has both, `kind` extra field), `level` (legs exempt), `transition` (route-only; depart/arrive spread), `excluded`.
- 40 pytest tests (`uv run pytest -q`): BPM fit, counts, geometry, stops, synthetic wave/mirror/transition/level, stitching, overrides, homography, writer.

**Contract notes for web** (all validate with `parseAnalysisV3`)
- `pattern: null` + `tags: ["excluded", reason]` for excluded windows (team fields null). Transition windows: `pattern: "transition"`, tags `route-only`, arm/leg null; only the windows containing departure/arrival get a (route) score. `events.waves[]` entries carry an extra `kind: "wave"|"canon"` (parser ignores it).
- `audio.countOffset` = beat index of the first count-1 beat (0-7). If > 0, beats before it are a pickup 8-count with `bar: 0` and bar 1 starts at that beat. Bars are never negative.
- `summary.formation` / `team.formation` are `null` unless `--floor` (manual-4pt) is given (auto-feet is not metric, so the 15/30/45 cm thresholds are not applied). Exception: transition windows carry the route score in `formation`.
- `timing` is `null` everywhere when the beat grid is `motion-derived`/assumed (the grid would be fitted on the same stops). Real audio (`beat_this`) or `--audio`/`--bpm` enables it. `pipeline.beats` says which.
- Judgement `members` keys are member ids only; unassigned `t<k>` people appear in `frames` but are not judged. Auto-excluded non-members are not written to `frames`.
- `source.videoFile` = original file basename; the playable file is `library/<id>/video.mp4` (symlink).

**Verified** (M3 Pro; all `analysis.json` pass `parseAnalysisV3` via `node --experimental-strip-types`)
| clip | members (est.) | team grades PERFECT/GREAT/GOOD/MISS (+excluded) | total | notes |
|---|---|---|---|---|
| NeSFp4C3Hf4 ELKA front (15 s) | 5 (all 5 on stage) | 3/39/30/0 | 66.4 | 0 x-order violations, 0 position jumps, 4.9 members/frame |
| Fgrzwi1sR5Q UNICH stage (15 s) | 5 | 19/33/11 (+8) | 48.4 | only 5 of ~9 dancers detected (side dancers lost in lights); 2 skeletons on one body at some frames |
| j6ErVC36jiM ELKA wide (15 s) | 16 | 12/47/0 | 59.7 | drummer correctly left unassigned (`t19`); dense row, IDs stable by eye over 4 frames, ~6 position jumps |
| AA_L3ujlRN4 UNICH stairs (15 s) | 4 (of ~12) | 2/30/27 (+14) | 30.5 | weak: small far dancers + railings; low recall, tracker follows a staff member at the edge for part of the clip |
| 85lm83M1ydM UNICH 질풍가도 (200 s, corpus, real audio) | 7 | 62/480/379/14 (+64 incl. excluded) | 66.4 | beat_this 157.89 BPM, countOffset 1; timing 96.6 |
- Pose throughput: 6.4-9.7 pipeline FPS on M3 Pro (RTMO-m, CoreML EP, 1280x720, concurrent load varied; isolated 95 ms/frame CoreML vs 163 ms CPU); 200 s clip at 15 fps took ~7.7 min end-to-end.
- ID switches: not measurable without ground truth. Visual check of debug sheets (`~/Desktop/KC-local/debug/<clipId>/sheet.jpg`): ELKA front stable; long clip degrades after formation changes (more `t<k>` leftovers, 17 of 63 tracklets).
- Arm error is large on real clips (median |err| 24-37 deg on 2D image-plane angles) so arm scores are low; leg median 9-11 deg. That reflects the strict 10/20/30 deg thresholds on noisy 2D pose and genuinely different roles, not a calibrated claim.

**Known gaps / honest caveats**
1. The four `samples/*.mp4` have **no audio track** -> their beats are motion-derived (or 120 BPM assumed for j6) and timing is ungraded. The corpus clips do have audio (verified on 85lm83M1ydM).
2. Timing at ~158 BPM is weakly discriminative: half-beat = 0.19 s so errors are bounded by +-0.095 s; an unrelated song grid on ELKA still scored 96 timing. Consider quarter-beat units or stricter thresholds. 15 fps sampling (67 ms) also limits stop-point resolution; `--fps 30` doubles pose cost.
3. Pattern detection is only validated on synthetic data + eyeballing; `mirror` fired on ~15 % of windows in the 200 s clip, unverified. Wave/canon detection (arm-elevation cross-correlation) found 0-2 events per clip; no real labelled wave to check against.
4. Detection recall for small/far/overexposed dancers is the dominant error (AA stairs, UNICH side dancers); `--tiles 2` showed no gain on the one frame tried. Higher-res/RTMW or a stage-ROI crop is next.
5. Formation/position needs a manual `--floor`; no UI for it yet. `auto-feet` is a rough pinhole guess (flat floor, 55 deg FOV, 1.65 m).
6. Window-size, thresholds for non-member exclusion, stop-point peak thresholds and cost weights are hand-tuned on 5 clips.
7. Per-member limb names for mirrored members are mapped back to the member's own limbs; sign convention for `armErrDeg`: positive = member's arm higher than the leave-one-out reference (elevation), magnitude = angular error.

**Next**: run `kc-analyze batch` on the corpus (~2.5 h for 15 performances at current speed; run overnight); web: floor-corner picker -> `--floor`/`reapply`; try RTMW/crop for detection recall; label a few clips to measure ID switches and wave detection.

## 2026-12-13 · S1 + S3 (part 1) · web-rebuild agent (Claude Opus 5.5)
**Built**
- S1 (`7131af7`): `packages/shared-domain/src/analysis-v3.ts` (types for `kc-analysis-v3` / `kc-ids-v1`, `parseAnalysisV3`, `parseIdsV1`, JSON-path errors, `AnalysisParseError`), `homography.ts`, deterministic synthetic generator `demo-analysis.ts` + CLI `scripts/make-demo-analysis.ts` (5 members, 20.6 s, 158 BPM, wave, transition, floor, an unassigned tracklet `t17`, a bystander `t41`, abstained windows), fixture `test/fixtures/analysis-v3.min.json` (generated by `--fixture`: 3 members, 2.2 s, includes a null floor, an abstain window, a tracklet id). `package.json` now has `exports`.
- S3 (`f2cd4bb`, `a6b0e66`, `f9282f8`): `apps/studio-web` replaced by Next.js 16.5 + React 19 + Tailwind 4 + Pretendard. Old vanilla app and its tests deleted (git history keeps them). Root scripts: `dev` (127.0.0.1:4173), `build`, `start`, `typecheck` (root tsc + `next typegen && tsc`), `test` unchanged.
  - API: `/api/library`, `/api/library/[clipId]/{analysis,video,ids,thumb}` reading `KC_MEDIA_ROOT` (default `~/Desktop/KC-local`); Range/206 video, id path guard, atomic `ids.json` writes; built-in `demo` clip.
  - `/analyze/[clipId]`: video (or synthetic stage when no video) + canvas overlay (per-limb grade colours, member colours toggle, floor glow, spacing bars + metres, symmetry axis, transition target circles via homography, wave arrows, abstain badges, label collision avoidance for 16 members); comparison-mode pill; team card; "다음 ▶" preview; practice-point drill cards; arm/leg/timing cards with raw units (`평균 N° 차이`, cumulative PERFECT/MISS %), all-members limb overlay and early/late bar; top-view minimap; bar-height timeline (section band + averages, pattern lane with hatched excluded spans, 90/75 guides, bar ticks, best 8-count ★, combo diamonds, grade tallies); member drawer (sparkline, worst-3 drill cards, focus); coach vs detail mode; focus mode; ID editor (assign/merge, rename, exclude, split) writing `ids.json` with a "재분석 필요" hint; result card at the end; threshold table only in a "판정 기준" popover; shortcuts Space, ←/→ (prev/next count), `,` `.` (frame), loop current 8-count, 0.5×, WebAudio metronome from `audio.beats`. Deep links: `?t=&mode=coach&open=m2&focus=m2&editor=1`.
  - Ranking is de-emphasised: member list defaults to stage-position order; score order is opt-in.
**Verified (run just now)**
- `npm test` → 66/66 pass (incl. 8 analysis-v3 tests, 12 overlay/analysis/range tests in `apps/studio-web/test`). `npm run typecheck` clean. `npm run build` OK (Next 16.5.1).
- `curl` Range checks against a local mp4: `bytes=0-99` → 206 + `content-range`, `bytes=-50` → 206, `bytes=999999999-` → 416; `/api/library/..%2F..%2Fetc/analysis` → 400.
- Headless Chrome (Playwright, Chrome for Testing) at 1440×900 and 1280×720: library, `/analyze/demo` (detail, coach, wave, transition, drawer, ID editor), a synthetic mp4 with Range seeking, and the 4 real analyses the analyzer agent wrote to `~/Desktop/KC-local/library` (all parse and render; real screenshots were NOT committed — club faces). Interaction script confirmed loop-bar wrap, ←/→, `,` `.`, 0.5× playback and metronome start without console errors.
- Committed screenshots (demo only): `docs/screenshots/v3-library.png`, `v3-analyze-demo.png`, `v3-analyze-wave.png`, `v3-analyze-coach.png`, `v3-member-drawer.png`.
**Known gaps / assumptions**
- Not verified: Safari/Firefox, Windows, long (3+ min, ~25 MB JSON) analyses for parse time, metronome audibility (only that it starts without errors), >20 members layout beyond the 16-member clip.
- `armErrDeg` sign is not specified by CONTRACT.md. The UI treats negative = arm too low and switches to direction-neutral wording ("N° 차이") if a clip contains no negative values. The analyzer currently emits signed values.
- ID editor: renames apply instantly in the UI; merge/split/exclude are saved to `ids.json` and hidden/relabelled in the overlay, but scores only change after re-analysis. A split creates an unassigned id (`m6`) until re-analysis. No "new member" creation.
- Pose-level features not drawn: wrist rings for point moves, pompom height, canon stagger markers; reference/leader comparison modes are not selectable (data contract has no field yet).
- Library cards use `thumb.jpg` (404 → broken image if missing); no upload / "run analysis" button — the web app never launches the analyzer.
- `/create` is a placeholder (S5). Root READMEs still describe the old esbuild `npm run serve` — S6 will rewrite them.
- Timeline score axis is adaptive (lower bound 0–60 in steps of 10, printed at the bottom-left) so low-scoring real clips stay readable; guides at 90/75 hide when below the floor.
**Next**: S5 generation UI (`/create`, R3F humanoid preview synced to `audio.beats`), analyzer-side `ids.json` re-apply, README rewrite with these screenshots, optional reference-video/canonical-pose comparison toggle once the contract carries it.

## 2026-12-13 · S4a · orchestrator — corpus downloaded, agents resumed
- Agents web-rebuild and analyzer hit their usage limit (S1 committed as 7131af7; S2/S3 partial, uncommitted) and were resumed with state notes.
- Downloaded 20 corpus clips (1080p, 1.5 GB) to `~/Desktop/KC-local/corpus/` + `manifest.json` (15 performances, 5 tutorials). 질풍가도 × 5 schools: 85lm83M1ydM (UNIST), C9er8zlV03g (충북), FscW1mPRiso (중앙), UJlXXOm4xeg (성균관), awuoiKzjS80 (이화). Caveat: id `-a1BDL2Jjsw` starts with a dash.
- Requested `kc-analyze batch <manifest>` from the analyzer agent.

## 2026-12-12 · S0c · orchestrator — pause (usage limit)
- Corpus list saved: `corpus.md`, `corpus-candidates.tsv` (68 candidates, top 15 + tutorials).
- Agents **web-rebuild** (S1+S3) and **analyzer** (S2) were still running when the orchestrator hit its usage limit; check `git log` and their own LOG entries for how far they got. Uncommitted work may exist in `apps/studio-web`, `packages/shared-domain`, `services/analyzer` — inspect with `git status` before continuing.
- Next after S1–S3: S4 download top corpus + batch `kc-analyze`, S5 generation v3 (beat-synced, realistic humanoid), S6 README with mermaid diagrams.

## 2026-12-12 · S0b · orchestrator — dispatch
- Research done → `stack-2026.md` (RTMO via rtmlib, trackers BoT-SORT + offline stitching + ids.json, Beat This!, homography; avoid AGPL YOLO/boxmot as defaults) and the full-length reference section in `reference-aidol.md`.
- Dispatched in parallel (Sonnet 5.5, high): **web-rebuild** (S1 contract types + S3 Next.js app in `apps/studio-web`, `packages/shared-domain/src/analysis-v3.ts`) and **analyzer** (S2 `services/analyzer`, CLI `kc-analyze`). Sample-list research pending → `/private/tmp/.../scratchpad/cheer-samples.tsv` (will be copied into `docs/rebuild/corpus.md`).
- If you resume after an interruption: check `git log`, each agent's LOG entry, then continue the S-stage table in `PLAN.md`.

## 2026-12-12 · S0 · orchestrator (Claude Opus 5.5)
- Reviewed v2; wrote `PLAN.md`, `CONTRACT.md`, `reference-aidol.md`.
- Probe: `Beat This!` (`final0`, MPS, no DBN) installs on Py3.12 arm64 (torch 2.15). On local excerpts: 질풍가도 135 beats, median IBI → 157.9 BPM, 4 beats/bar; Returns 157.9 BPM. v2 librosa said 152 BPM → v2 grid was off. Runtime ~90 s for both incl. model download.
- Research agents running: 2026 pose/track/beat stack survey; univ. 응원단 sample list (→ scratch TSV); reference video `Ow0nmT7SEHE`.
- Next: S1 contract types, S2 analyzer, S3 web rebuild (parallel).
