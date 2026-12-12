# Backlog — small tickets, one at a time

Rule (user, 2026-12-13): "실제로 쓸만하게. 한번에 다 하지 말고 나눠서." Each ticket is small, has an acceptance check a human can see, and is reviewed by the orchestrator before the next one starts. One commit (or a few) per ticket. Mark `[x]` + commit hash when accepted.

## "Usable" = these user flows work end to end

- **F1 분석:** a club member drops a rehearsal video into the web app → sees progress → within minutes watches it with overlay, per-member drill cards that are *correct enough to act on*, and can fix wrong IDs by clicking.
- **F2 생성:** pick/upload a song → in < 1 min a routine on the song's real beats plays with convincing 3D dancers → edit any 8-count → export a teachable 8-count sheet.
- **F3 연결:** a generated routine (or a 정모션 video) can be the reference when analyzing a rehearsal.

## Analyzer track (agent: analyzer)

- [ ] A1 Re-download 4 legacy samples with audio; re-analyze with real beats. ✔ = 4 clips have `pipeline.beats` = beat_this and non-null timing.
- [ ] A2 Timing validity: phase-consistency + null test (true grid vs ¼-beat shift vs ±6% tempo). ✔ = margins reported on 질풍가도 clip; true grid clearly wins; test in pytest.
- [ ] A3 Arm noise floor from 정모션 clips + smoothing + hold-only angle grading. ✔ = median/p90 error reported before/after; drill cards on ELKA clip no longer show absurd values (e.g. 114°).
- [ ] A4 Recall for small/far dancers (`--quality high`). ✔ = members detected vs visible on AA_L3ujlRN4 & Fgrzwi1sR5Q before/after + FPS cost.
- [ ] A5 ID stability across formation changes + per-window `idConfidence`. ✔ = 85lm83M1ydM debug sheets after transitions look stable; low-confidence spans listed.
- [ ] A6 Auto floor improvement; `reapply --floor`. ✔ = formation score non-null on front clips, flagged as approximate.
- [ ] A7 Batch the corpus (19 clips) in background. ✔ = summary table.

## Web track (agent: web-rebuild)

- [ ] W1 `/create` step 1: song list/upload + beat grid from `kc-analyze audio` (API runs it if missing, with progress) + `<audio>`-driven playback with count HUD and metronome. ✔ = 질풍가도 plays, counts tick exactly on beats (screenshot + timing log).
- [ ] W2 Generation on the real 8-count grid (kc-gen upgrade, chorus motif reuse, energy → intensity, seed, per-bar regenerate/lock). ✔ = tests + generated sheet for 질풍가도 reads sensibly.
- [ ] W3 3D stage + anatomically proportioned mannequins with pompoms, FK from pose angles, snap→hold on beats, footwork, formation paths. ✔ = frame sequence screenshots look convincing.
- [ ] W4 Editing lanes (구간/대형/패턴/상체/하체) + pose picker. ✔ = edit a count, see it in 3D, regenerate one bar.
- [ ] W5 Export 8-count sheet (.md) + reference routine JSON. ✔ = files open and read well.
- [ ] W6 Run analysis from the web (upload video → background `kc-analyze video` job → progress → opens player). ✔ = full F1 without a terminal.
- [ ] W7 Floor calibration UI (click 4 floor points → `reapply --floor`). ✔ = formation map becomes metric.
- [ ] W8 Reference comparison in /analyze (generated routine or 정모션 clip). ✔ = F3.

## Docs

- [ ] D1 README KO/EN rewrite with mermaid pipeline diagrams + verified numbers + v3 screenshots (after W3/A3).
