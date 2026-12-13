# Backlog — small tickets, one at a time

Rule (user, 2026-12-13): "실제로 쓸만하게. 한번에 다 하지 말고 나눠서." Each ticket is small, has an acceptance check a human can see, and is reviewed by the orchestrator before the next one starts. One commit (or a few) per ticket. Mark `[x]` + commit hash when accepted.

## "Usable" = these user flows work end to end

- **F1 분석:** a club member drops a rehearsal video into the web app → sees progress → within minutes watches it with overlay, per-member drill cards that are *correct enough to act on*, and can fix wrong IDs by clicking.
- **F2 생성:** pick/upload a song → in < 1 min a routine on the song's real beats plays with convincing 3D dancers → edit any 8-count → export a teachable 8-count sheet.
- **F3 연결:** a generated routine (or a 정모션 video) can be the reference when analyzing a rehearsal.

## Analyzer track (agent: analyzer)

Order after A3: A4 → A5 → A8 → A6 → A7.

- [x] A1 (cfaa225; timing null on 2/4 by design, see LOG) Re-download 4 legacy samples with audio; re-analyze with real beats. ✔ = 4 clips have `pipeline.beats` = beat_this and non-null timing.
- [x] A2 (d1e065a) Timing validity: phase-consistency + null test (true grid vs ¼-beat shift vs ±6% tempo). ✔ = margins reported on 질풍가도 clip; true grid clearly wins; test in pytest.
- [x] A3 (3acd1b4) Arm noise floor from 정모션 clips + smoothing + hold-only angle grading. ✔ = median/p90 error reported before/after; drill cards on ELKA clip no longer show absurd values (e.g. 114°).
- [x] A4 (60864a8; gain on AA only, see LOG) Recall for small/far dancers (`--quality high`). ✔ = members detected vs visible on AA_L3ujlRN4 & Fgrzwi1sR5Q before/after + FPS cost.
- [x] A5 (006b6c6) ID stability across formation changes + per-window `idConfidence`. ✔ = 85lm83M1ydM debug sheets after transitions look stable; low-confidence spans listed.
- [ ] A6 Auto floor improvement; `reapply --floor`. ✔ = formation score non-null on front clips, flagged as approximate.
- [ ] A7 Batch the corpus (19 clips) in background. ✔ = summary table.
- [x] A8 (8ca34a8) **Real-motion library** (user 2026-12-13: generation must be built from *real human coordinates*): from analyzed corpus clips, cut per-member 8-count (and per-count) keypoint snippets at hold/snap moments, normalize (root-centred, scaled by torso, mirrored variants), smooth, quality-filter (confidence, no occlusion), cluster into moves, auto-label with the 16-pose vocabulary + tutorial clips, and export `motion-library.json` (`kc-motion-lib-v1`: moves → snippets with COCO-17 sequences at fixed fps, source clip/time, bpm, quality). ✔ = library with N moves × M snippets; contact sheet of snippet silhouettes looks like real cheer moves.
- [x] A8b (65c5314) **Lower body + real phrases** (lead 2026-12-13): `legs` class per snippet with kneel/crouch/lift gated into their own moves, mined 8-/4-count beat-aligned phrases with per-beat labels, `changes`, unison consensus and near-duplicate clustering, contact sheets v2. ✔ = counts, sheets, parseMotionLib valid, pytest green.

## Web track (agent: web-rebuild)

- [x] W1 (0b01e7d, ce757ae, 3dd7d05) `/create` step 1: song list/upload + beat grid from `kc-analyze audio` (API runs it if missing, with progress) + `<audio>`-driven playback with count HUD and metronome. ✔ = 질풍가도 plays, counts tick exactly on beats (screenshot + timing log). Evidence in LOG.md (HUD change 2-16 ms after the beat, metronome scheduling +1..16 ms; not listened to).
- [~] W2 (provisional 534df2a; dancers to be replaced by W3) Generation (selects/sequences A8 real snippets; until A8 exists, use a stub library) on the real 8-count grid (kc-gen upgrade, chorus motif reuse, energy → intensity, seed, per-bar regenerate/lock). ✔ = tests + generated sheet for 질풍가도 reads sensibly.
- [x] W3 (4646016, 7625547, 0aed465) **2D silhouette dancers driven by real mined keypoints** (A8 library): generated routine = sequence of real snippets time-warped onto the song's beats (snap lands on the count), blended at boundaries, placed on formation positions; rendered as clean, readable filled silhouettes (body volume around COCO-17 bones, head, pompoms), member colours, front view + top-view formation. Visual language consistent with the /analyze overlay (reference: AI돌분석가). 3D is optional later. ✔ = frame sequence looks like real people doing recognizable cheer moves on the beat. Done with a **provisional** library built by `packages/kc-gen/scripts/build-provisional-motionlib.ts`; see LOG.md for what is and is not real (lower body from snippets, per-pose casting, auto labels).
- [x] W3b (see git log: b15245b) 칼군무 polish: unison uses same/consensus snippet per count, label↔pose consistency test, fuller silhouettes + skirt sway + knee bounce, side-by-side with source frame. ✔ = tight unison sequence, tests, faithful side-by-side.
- [x] W3c (12c799d, 528c58b, c8fd032) 동작 조각 검수 `/create/library`: per-move grid of snippets with the source-video still beside the silhouette, keyboard-first approve/reject/relabel, bulk exclude clip+member, saves `motion-curation.json` (`kc-motion-curation-v1`, CONTRACT.md); builder and `realizeRoutine` honour it; new pose 허리 손. ✔ = 120 snippets (클라스프, 기본 자세, 로우 V) reviewed through the UI, C9er m11 hands-on-hips relabelled, rebuilt chorus casts 0 of them (was 2.6 % of cells). A8 must honour the same file.
- [x] W4/W5 re-based on the real motion library (b34f536 parser, dedc83a + 5145e76 realizer/plan/metrics, a58bf9a /create UI; provisional ec59978 superseded) **Generation from whole mined 8-/4-count phrases**: per 8-count the generator casts a real phrase (energy-aware, no back-to-back repeats, chorus repeats the earlier chorus on purpose, mirror variants, weak beats repaired from the neighbouring beat, kneel/crouch/lift only with "레벨 동작 허용"), plays it straight through time-warped so each beat's arrival lands on the song count, per-8-count cards with labels + source (clip · member · time) + 다른 후보 / 고정 / 좌우 반전, 원본과 나란히 silhouettes, whole-routine regenerate keeps fixed cards; sheet and reference export use the phrase poses. ✔ 질풍가도 chorus: 100 % real-phrase cells, snap |err| median 14.5 ms, foot slide 0.11 m/s (hold-by-hold baseline 0.21), 0 back-to-back repeats; second song Returns likewise; numbers, screenshots and gaps in LOG.md.
- [x] W5 (see W4/W5 above) 8-count sheet (.md) and reference routine JSON export the phrases' pose labels; the reference JSON is still the angle-table synthetic keypoints (not yet the real phrase keypoints).
- [x] W9 (cd34127 job persistence pre-step, 896a4a0 domain + state helpers, 2dfb17e UI) Role-exempt confirmation UI in /analyze: banner per suggested member with evidence, 미리보기 (highlight + 3 example moments), 평가에서 빼기 / 계속 평가 → ids.json → `kc-analyze reapply` job → analysis swapped in place, 역할 제외 tag (greyed, never hidden), 되돌리기. ✔ = C9er8zlV03g m6: total 63.13 → 63.92 → undo 63.13; evidence in LOG.md. Addendum (ead52f7, ab05bb5): A5 identity confidence — `ID 확인 필요` list with jump-to-time, dashed/faded outline when idConfidence < 0.5, tooltip that timing/formation are not graded; ✔ on 85lm83M1ydM.
- [x] W6 (d1dd9b6 clip-id fix, 6bd7a9f job/upload API, ca8f2f2 UI) Run analysis from the web: library page `영상 분석하기` (drag-drop/pick/corpus file → queued background `kc-analyze video` → 7 stage steps with elapsed + estimate → cancel → player). ✔ = a 128 s corpus clip uploaded through the UI under a new id went through to the player (5 min 18 s); evidence and gaps in LOG.md.
- [x] W9b (ead52f7, ab05bb5, 88eaeb0) ID 확인 필요 in /analyze: list with jump-to-time and plain-Korean reasons, dashed/faded outline < 0.5, tooltip, `이 사람 아님` (time-limited exclude via split/split-back/exclude + reapply, undo). ✔ AA_L3ujlRN4 m2 43.0-44.4 s: span gone, total 31.61 → 31.31 → undo 31.61.
- [x] W7 (00b87f5) Floor calibration UI: click 4 floor points with magnifier + grid preview, real width/depth, `reapply --floor` through the queue, minimap badge approximate/calibrated, revert to auto. ✔ C9er8zlV03g: formation null → 53.85 (482 windows) → auto → null; sizes assumed, see LOG.
- [ ] W8 Reference comparison in /analyze (generated routine or 정모션 clip). ✔ = F3.

## Docs

- [ ] D1 README KO/EN rewrite with mermaid pipeline diagrams + verified numbers + v3 screenshots (after W3/A3).
