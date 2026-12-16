# Plan: what the evaluation screen and the report should show next

Status: proposal only, nothing here is built yet. Builds on the current coach view (team sync %, per-beat
timeline, practice points) and the member practice card. New inputs that the screen does not use yet:
per-count cheer shapes (`cheer_canon.py`), symbolic relations and late / early / mirrored 8-counts
(`canon_eval.py`), form checks (`form_checks.py`: elbow, arm behind the body, heel kick), basic-move fragments
(`basics.py decompose`).

Reference format: K-pop "dance sync test" videos. What makes them readable: everyone frozen at the same beat,
side by side; one number per dancer; the worst moments replayed slowly; differences drawn on the body, not in a
table.

## 1. Screen

- [ ] 1.1 **Freeze line-up**: at any count, every member cropped side by side at that landing, with the shape name
  under each (e.g. "T / 손허리") and green / yellow / red (match / one grid step / other). Tap a count on the
  timeline to jump. This is the "everyone paused at the same beat" shot.
- [ ] 1.2 **Count sheet** (악보): rows = members, columns = counts of the 8-count, cells = small arm-shape pictograms
  coloured like 1.1. Group shape on top. A late member shows as the same pictograms shifted one cell, with the
  note "1카운트 늦음" instead of eight red cells.
- [ ] 1.3 **Ghost of the right shape**: over the member at a landing, the group / reference shape drawn as a thin
  outline (canonical playback), so "팔이 낮다" is seen, not read. Only for shapes; no absolute angle numbers
  (the model flattens raised arms, see LOG).
- [ ] 1.4 **Form chips** per member: 팔꿈치 n, 팔 뒤로 n, 뒤꿈치 n; tap -> the moments, looped at 0.5x.
- [ ] 1.5 **Basic-move strip** under the timeline: the 4-count fragments named by the basic they match
  (기본 스텝, V 스텝, 손허리 + 위 대각 ...), so a coach sees which basic a weak passage is made of.
- [ ] 1.6a **Parts, not majority**: a first mock (line-up + count sheet, clip-54 bar 24, private) showed the squad
  split into two parts doing different arms (members 1-2-6-7 vs 3-4-5); judged against the team majority, a whole
  part turns red. Members whose counts agree with each other over the 8-count should be grouped into parts first
  and each member judged against their own part; only a member who matches no part is wrong. Evaluation side done
  (8d364d9, c0576b4); screen pending.
- [ ] 1.6 **Unsure marks**: counts where an arm was hidden (side-on turn) or blurred are hatched and not
  scored, instead of being judged wrong.

## 2. Report (per member and per team)

- [ ] 2.1 Member card, top three fixes, each = one sentence + frozen pair (member vs group) + "drill this basic"
  (the tutorial basic the passage is made of, e.g. "V 스텝 8번 천천히"). Form checks count as fixes only when
  repeated (3+ times).
- [ ] 2.2 Team page: the three worst 8-counts as freeze line-ups; who was late / early / mirrored where.
- [ ] 2.3 Highlight clip (private, generated locally): the three worst moments, each slowed, with the line-up
  freeze and shape labels - the sync-test video format, for the club group chat.
- [ ] 2.4 Progress across rehearsals: the same 8-counts scored over sessions (needs a second rehearsal video).

## 3. Honesty rules for the screen

- Shapes and timing are judged against the group or the reference member, not against ideal angles.
- Anything judged by AI (labels used for checking) is never shown as a measured score.
- Hidden / blurred counts are shown as unknown, not as mistakes.

## Order

1.1 and 1.2 first (they use only what exists), then 1.4 and 2.1, then 1.5 / 2.3 once the basic dictionary
covers all 13 tutorials.
