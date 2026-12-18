# Rebuild log

Newest entry on top. Each entry: date · stage · who · what changed · how verified · next.

Source videos are named by neutral aliases (`clip-NN`, `ref-NN`) and clubs are not named; the alias-to-video list stays in the private local folder (`KC-local/corpus/private/aliases.tsv`), never in this repo. The local library folders still use the original video ids.

## 2026-12-17 (9) · parts, redesign plan, clearer test video

**Basics on all 13 tutorials** (`basics.py`, `form_checks.py`, `shape_2d.py`, `pilot_eval.py`). The last four
tutorial windows finished pose extraction. Fixes found on the rerun: solo videos (one dancer) allow tracklet
overlaps up to 0.35 s, because edited crossfades overlap 4-10 frames (clip-114 had lost 68% of its frames; squad
windows keep the 2-frame rule and are unchanged); `decompose` passes the tutorial's dancer count; the 2D reader's
evaluation runs on tutorial windows. Results over 13 tutorials:
- Decoder vs AI (Gemini) move labels: 0.693 exact / 0.730 coarse on 3,418 arm-counts (with the swap cutter
  below; the other tutorial numbers here were measured just before it). Low: clip-112 (split
  screen) 0.41, clip-116 (one-beat phase shift) 0.41, clip-119 (half speed) 0.57, clip-114 (no music) 0.57.
- Practice clothes vs costumes (clip-54, both 30 fps): implausible frames 1.1% vs 10.1%, hold wobble 0.43 vs
  0.76 deg/frame, elbow bend on straight holds median 13.2 vs 20.0 deg, grid error median 17.5 vs 19.6 deg.
- Dictionary 139 moves (17 named on screen, 25 tips). Steps vs AI step text: heel kick 122/139, lunge 116/139,
  kneel 129/139, squat 112/139, jump 100/139 (50 of 82 AI-named jumps found).
- Squad 4-count fragments also seen in the basics: arms 0.37 -> 0.49, steps 0.46 -> 0.72.
- Form-check thresholds stay (elbow 50, behind 20, heel kick 85 deg); the demonstrators' heel-kick p10 moved
  84 -> 91 deg.
- Generation: adding the basics still predicts held-out squad windows worse (perplexity 59 -> 68 at a 1e-4
  floor, top-1 0.357 -> 0.324); not mixed in. The old 62 -> 70 is not reproduced exactly because clip-76's
  canon cache changed since.
- 2D silhouette reader vs the 3D decoder on clean practice-clothes counts: hand on hip 3,621/3,622, T 0.93, high
  diagonal 0.99, low diagonal 0.89, up 0.99 (4 tutorials not used for tuning: 0.89-1.00). Down and front/across
  stay excluded.

**Members stay themselves in a three-row handheld video** (`track_split.py`, `track_stitch.py`, `session_io.py`; Gemini,
reviewed). On clip-75 (11 members, 3 rows, handheld, outdoor) member boxes jumped to a staff member behind the back
row (bars 25-28), to half-visible people at the frame edge, and between rows when the tracker drifted over 5-12
frames. Now: people outside the squad's floor area or much smaller than the squad at that moment are not members;
links are scored in metres on the floor with the camera's pan and zoom taken out, and a member's slot stays empty
rather than taking a stranger; a slow drift between rows is cut, and when two tracks trade places both are cut.
A member's own handover box no longer hides them (it made one frame look occluded and broke the camera-scale test,
which passes unchanged). clip-75, 42,174 member-frames (home slots from AI frame checks): outside-squad frames 590 ->
66, member swaps 36% -> 12%, empty 18% -> 28% (slots left empty instead of filled wrongly), team match 0.782 ->
0.802. clip-76 0.800 -> 0.812, clip-37 0.836 -> 0.839, clip-54 0.859 -> 0.856, clip-36 0.829 -> 0.828, tutorials
unchanged. Left: clip-76 bar 7 still splits two back-row members whose arms are half hidden (AI frame check).

**Generator rule holes closed** (`canon_grammar.py`, `generate*.py`; found by a Codex static read, reproduced and fixed
by Gemini, reviewed). All nine findings reproduced before fixing: a reused chorus or repeated half could break the
hold, hands-on-hips, squat/lunge run and kneel-block rules at bar joins; failed retries shipped rule-breaking bars
silently; a missing left/right clip made the render kick with the other leg than the sheet; a same-dancer
continuation could drop a written jump (3 of 7 on clip-75); an empty clip pool crashed; `--start-bar` meant different
bars in different generators. Now: chorus and half repeats are checked against every rule, failed retries fall back
to a deterministic search and an unsolvable grammar warns and counts violations in `check()`, missing sides use the
lower-body clip mirrored left-right (1.1 mm mean vertex error), jumps use flight clips, and `--start-bar` is the
song bar number everywhere. 200 seeds x 2 settings (12,800 counts each): every rule 0 violations. Arm held-out
perplexity unchanged (57.64). clip-75: 7 of 7 written jumps now leave the floor (seen on frames).

**Straight arms level with the floor** (`generate4.py`; Gemini, reviewed). With real lower bodies the torso leans
(single-leg kicks roll it up to ~13 deg, squats pitch it ~20 deg), and straight arms were aimed in the torso frame, so
a T tilted with it. Straight arms are now aimed in a frame that is level with the floor and faces where the dancer
faces; folded arms (hand on hip, fist at chest, over face) stay in the torso frame so hands stay on the body, blended
over a transition. Measured on rendered joints of 3 seeds (204 straight-arm counts): elevation error p90 6.8 -> 0.3
deg (T 6.7 -> 0.3). Also found: the fit was free to change shoulder width and arm length, and squeezed shoulders to
6-9 cm on some frames; those two body sliders are now fixed. Arm held-out perplexity unchanged (57.64), 0 disallowed
steps, 0 backward knees.

**Generated legs** (`canon_grammar.py`, `generate4.py`; Gemini, reviewed). Measured on the 11 decoded squad windows
(304 full 8-counts): 89% of 8-counts have a non-standing leg move; stand 0.55, kneel 0.19, heel kick 0.17, squat
0.05, lunge 0.03, leg lift 0.01, jumps 0.11. Heel kicks lock to odd or even counts per song and never come twice in a
row; kneeling comes in blocks with low or level arms; squats last 1-2 counts; when the legs change, the arms change
too 81% of the time. The writer now adds a leg track learned from this, with hard rules (a supporting leg on every
kick or lunge, no kick twice in a row, no kneel to kick or jump within one count, kneel only in 4+ count low-arm
blocks). Legs are realised from 2,020 clean front-facing one-count lower-body clips of real dancers (7 base windows,
camera tilt levelled), planted feet held in place. Leg lift is left out: only 11 usable clips. 50 seeds: 0
disallowed arm or leg steps; stand 0.63, heel kick 0.20, kneel 0.08, lunge 0.05, squat 0.05. Arm held-out perplexity
unchanged (57.64). On clip-75's song: 0 backward knees, planted-foot slip median 0.31 -> 0.17 m/s. A level T looked
raised when the borrowed lower body leaned the torso; fixed below.

**Generated routines as busy as real squads** (`canon_grammar.py`, `generate.py`; Gemini, reviewed). Next to a real
squad on the same song (clip-75), the learned writer looked static: 27 of 64 counts had both hands on hips and one
8-count never changed. Measured first on the 11 decoded squad windows (261 full 8-counts): both-hands-on-hips share
median 0 (mean 0.20), 5 distinct arm pairs per 8-count, longest unchanged run 3. Two causes fixed: pruned rare exits
from a pair no longer inflate holding it (the pair term is weighted by what is kept), and the writer now caps a held
pair at 4 counts and hands on hips at 2 even across a repeated half or a bar join, wants 3+ different pairs per
8-count and at most 3 hands-on-hips counts. 50 seeds: hands-on-hips mean 0.17, 5 pairs per 8-count, no static bar,
no disallowed step. The held-out next-pair test (leave one window out, 7 windows) did not get worse: perplexity
59.1 -> 57.6 (with tutorials mixed in 68.0 -> 65.8). Generated bars now carry the song's own bar numbers. Whether it
looks more like a real squad is an AI frame check (Gemini), not people.

**Formation on the count sheet** (studio, design by Claude). The coaching panel shows "이 8카운트 대형": a top-down
floor of the current 8-count (audience at the bottom, centre line dashed, one scale for the whole song) and one
sentence. Only a sideways or front/back slip is blamed ("7번이 왼쪽으로 0.6 m 치우쳤어요"), with the dancer in
orange, the partner ringed and a dashed circle where they would mirror the partner; "unpaired" verdicts (usually a
lost dancer or an intentionally lopsided formation) are shown as neutral. The 8-count strip gets an orange dot on
such bars (for a picked member, only theirs), and the member report lists their bars with direction and distance.
Checked in the browser on clip-54 (desktop and phone); not checked with club members. Also fixed: the member
report's phone one-column rule was overridden by a later base rule.

**Parts need structural differences** (`canon_eval.py`). Members who hold fold shapes that the model confuses
(over face / fist at chest / hand on hip) now agree, and a "different" part needs at least 45% of its held
shapes to differ structurally (straight vs fold, or wrong direction). On the five sheet windows, unison bars that
were split sat at 0.08-0.38 and real splits at 0.50-1.00 (threshold chosen on these same windows, not held out).
clip-54 keeps exactly bars 20-24 and regains members on 22 and 24; false splits removed on clip-36 bar 26 and
clip-37 bar 35 (frames: unison, AI); clip-76 gains a real split at bar 16, bar 17 becomes two halves (1-3 vs
6-8; 4, 5, 9 still outside) and loses a real kneeling-vs-dancing split at bar 26 (the arm shapes differ by only
one grid step; the legs would tell).

**Floor symmetry by rows** (`formation_check.py`). Per 8-count, members' feet are put on the floor (the
window's homography), split into rows where depth jumps by 0.5 m or more (single-row windows never have such a
gap; multi-row ones always do), and mirrored within each row about a centre line fitted per bar, so a handheld
camera's pan does not matter. Tolerance comes from how much a standing member's position jitters in that window
(3 x sqrt 2 x median spread, at least 0.35 m across and 0.45 m in depth). Each bar is symmetric, broken (who,
which way, how far, e.g. "7 is 0.6 m to the left") or asymmetric (also flagged when the formation is moving).
Pairs that hold: clip-54 78/90, clip-75 115/136 (front-back pairing gone), clip-76 114/116, clip-37 72/83.
Three bars per window checked on frames (AI (Gemini)): 9 of 12 right, 1 partly, 2 wrong (an outer dancer not
tracked shifts the centre line; feet in the air during a jump project too far back).
clip-76 parts checked on frames (AI): bar 2 (a part that briefly appeared before the final tracking fix) is a false split (everyone does the same move; fold labels such as
over face / fist at chest / hand on hip were confused and counted as different), bars 17 and 18 are real
half-squad splits, though bar 17's halves were broken into three small groups by noisy shoulder-to-shoulder arms.
Follow-up: the centre line is steadied by the neighbouring +-2 bars (full-squad, still ones first), and feet are
taken from ground-contact frames only (within 0.4 m of the bar's lowest depth). The same 12 bars: 11 right, 1
borderline (clip-37 bar 10, 6 mm inside tolerance). Pairs that hold: clip-54 94%, clip-75 87%, clip-76 96%,
clip-37 88%, clip-36 97%.

**Swaps inside one tracklet** (`track_split.py`, `pilot_eval.py`). At multi-row crossings ByteTrack can keep one
track id while it moves from one dancer to another, which linking cannot undo. The tracklet is now cut where the
box centre or height jumps, the RTMW torso centre breaks, or the torso colour changes (thresholds above clip-54's
99.9th percentile of normal motion; a jump must persist over +-3 samples). Pieces under 5 frames stay unassigned,
a cut is never rejoined directly, and the link cost now grows with the square root of distance and with the
height ratio, so front and back rows do not swap. Same boxes and same 3D poses (SAM 3D runs per box; restabilising
per piece gave the same result on clip-75). The 2D straight-arm check is recomputed on each session's stitching
(`pose_crosscheck.straight_arms_2d`), so a cached file can no longer be misaligned. After a Codex review (AI): a
jump across frames where the tracker had lost the dancer gets 0.5 box heights per second of allowance, and the
appearance term is used only at a tracklet's own ends. Team match-or-near and parts (final code):
- clip-75: 86 cuts, 0.766 -> 0.782; per-member floor spread 1.24 -> 0.86 m. Four cut moments checked on frames
  (AI (Gemini), one also by the lead): the right dancer kept on both sides of each cut.
- clip-54: 9 cuts, 0.860 -> 0.859, judged 2,416 -> 2,462, parts still bars 20-24, members within 1.5 points.
- clip-76: 10 cuts, 0.805 -> 0.798, no member down more than 1.8 points; two real swaps (frames checked, AI) had
  been mixed into one member.
- clip-36: no cuts, unchanged. clip-37: 1 cut, 0.839 -> 0.838, parts unchanged.
- clip-75 floor symmetry (pairs 1-11, 2-10, 3-9, 4-8, 5-7): 1-11 holds; 2-10, 4-8, 5-7 hold on median position
  only; 3-9 fails because members are numbered left to right, which pairs a front-row and a back-row dancer in
  this multi-row formation. Long gaps after the t=102 s occlusion (a cart passing) can still relink wrongly.

**Parts** (`services/posebench/canon_eval.py`, `8d364d9`, `c0576b4`). Per 8-count, members whose held arm shapes
agree on >= 60% of judged arm-counts are grouped by average-linkage clustering. A group of 2+ becomes a part when
it differs from the first part (shares <= 50% of shapes), is its canon (same shapes 1–4 counts earlier or later,
>= 70%), or is its mirror (left-right swapped, >= 70%, only for parts of 3+ members). Each member is then judged
against the most common shape of their own part. A tie inside a part gives no reference (count not judged),
instead of the reference member winning the tie.
- clip-54 (7 members, centre member 4 as reference): parts found in bar 20 (canon: members 2, 4, 6 four counts
  ahead of 1, 3, 5, 7) and bars 21–24 (1, 2, 6, 7 kneel while 3, 4, 5 stand and dance different arms).
- Member 4 exact match against the reference rose from 0.673 (team majority) to 0.796 (own part). Before, bar 20
  was misread as members 2, 4, 6 being 2 counts late; it is now read as a canon.
- Blind AI check (AI judgement by Gemini on numbered member overlays, 8 sampled 8-counts; it did not see our
  output): parts agreed in 7 of 8 bars. In bar 9 we had found a 2-member mirror part where the AI saw unison;
  read as a left-right swap of the pose model, hence the 3-member minimum for mirror parts. In bar 20 the AI put
  member 4 alone, while we put 4 with 2 and 6.

**Screen and report.** A first static mock of the analysis screen (video + three fixes + count sheet grouped by
part + freeze line-up) was made on private data and kept local. It surfaced the need for parts
(`PLAN-ui-report.md` 1.6a).

**Redesign** (`docs/rebuild/PLAN-redesign.md`, proposal). The owner judged the app design and the skirted 2D
figure unusable. A plain 3D mannequin built directly from the 3D landmarks (three.js, capsules between joints,
hands in line with the forearm) was prototyped outside the app on private data; not in the app yet.

**Clearer test video.** clip-54's source is already 1080p, so resolution alone is not the cause of its poor pose
quality (which factor is has not been checked yet). Candidates were compared by frame grids: four stage videos of
another club had small figures (~200 px tall at 1080p) under strong stage light; clip-75 (outdoor, daylight,
fitted practice shirts) has figures ~600–800 px tall. One candidate could not be downloaded (HTTP 403). clip-75
window 12–160 s at 30 fps is being processed; results are not available yet.

**Refresh.** The clip-54 parts numbers above were measured on a cached decode made before later `cheer_canon.py`
changes. Re-decoding all 7 members with current `cheer_canon.py` changed 8–16 arm-counts per member (83/3332
total). On `canon_eval.py` (reference member 4), member 4 now has 350 judged arm-counts (was 358), exact match
0.777 (was 0.796), and match-or-near 0.837 (was 0.860). Parts are now found on bars 9, 20, and 21–24: bar 9
(`different`, share 0.0: members 1, 2, 3, 4 vs 5, 6, 7), bar 20 (`canon`, 4 counts ahead, share 0.93: 1, 3, 5, 7
vs 2, 4, 6), and bars 21–24 (`different`: 1, 2, 6, 7 vs 3, 4, 5 in bars 21 and 23, vs 3, 5 in bar 22, vs 3, 4 in
bar 24).

**Bar 9 false split fixed** (`services/posebench/canon_eval.py`). In clip-54 bar 9, member 6 had valid 3D poses on
10 of 83 frames and 1 held arm-count (count 8 right, `over face`). Because `agreement()` had no minimum overlap,
member 6 scored 1/1 = 1.0 with members 5 and 7 and pulled them into a separate group whose 3-voter reference
collapsed to that single arm-count (`part_relation` compared 0/1, giving `different`, share 0.0); an AI visual
check (Gemini) of the bar 9 count frames saw unison. Added `MIN_OVERLAP = 4`: members with fewer than 4 held
arm-counts in an 8-count stay out of clustering (keeping the team reference if they have no reliable overlap with
any part), `agreement()` requires at least 4 shared held arm-counts, and `part_relation()` drops splits with fewer
than 4 comparable arm-counts. Re-running `canon_eval.py` and `sheet_export.py` on clip-54 (30 fps, ref 4) removes
the bar 9 split and keeps bars 20–24 unchanged (bar 20 canon 1, 3, 5, 7 vs 2, 4, 6; bars 21–24 different); judged
arm-counts rose for members 5 (344 -> 357) and 7 (368 -> 380), and member 4 is 348 judged, 0.802 match, 0.862
match-or-near (was 346 / 0.801 / 0.861).

**Phantom labels and noisy parts fixed** (`services/posebench/cheer_canon.py`, `services/posebench/canon_eval.py`).
`decode_member()` previously let Viterbi carry held shapes across arbitrarily long stretches with no valid 3D pose;
counts with no valid 3D frame within the landing window (`±0.14 s`) now emit `moving` (unjudged), keeping a carried
held shape only across gaps of at most `MAX_GAP_COUNTS = 2` counts when both bounding observed counts share that
same held shape (and recomputing `pair`). In `part_references()`, `PART_DIFFER` was tightened from `0.5` to `0.4`,
and splits are dropped when more than `PART_MAX_OUTSIDE = 1/3` of the squad sits outside every kept part (`canon`
and `mirror` rules unchanged). Re-running `cheer_canon.py --all`, `canon_eval.py`, and `sheet_export.py` on the
four exported clips removed 124 phantom arm-counts on clip-54 (parts unchanged on bars 20–24, none on bar 9; member
1 match 0.751 -> 0.844, member 3 0.834 -> 0.870, member 4 0.802 -> 0.803 on 346 judged), 363 on clip-76 (member 5
judged 398 -> 307, match 0.535 -> 0.664; parts 12 -> 7 bars: bars 1, 12, 16, 17, 23, 26 dropped and bar 19 canon
added, keeping bars 15, 18, 19, 24, 25, 27, 28), 0 on clip-36 (parts bars 22, 26 -> bar 26 canon only), and 167 on
clip-37 (bars 29–31 missing stretch cleared; bar 35 part kept). All four `sheet.json` exports pass `parseKcSheetV1`,
and `ruff check --line-length 130` passes on both edited Python files.

**2D fallback for unobserved 3D counts** (`services/posebench/shape_2d.py`, `services/posebench/cheer_canon.py`,
`services/posebench/sheet_export.py`, `packages/shared-domain/src/sheet.ts`). Added a rule-based 2D arm-shape reader
over RTMW-x whole-body keypoints (normalised by image shoulder width and torso length, requiring confidence >= 0.50
and a 3-frame hold across `fi-1, fi, fi+1`). Rules were tuned only on valid 3D counts of the 9 finished tutorial
windows plus clip-54 (9,188 arm-counts) using 3D-decoded labels as targets, and evaluated without further tuning on
held-out clip-76 and clip-37 (7,047 valid 3D arm-counts including `moving` and other folds; these 3D/heuristic labels
are model outputs, not human ground truth). Held-out 3-frame-hold precision / recall: `hand on hip` 0.989 / 0.445,
`T side` 0.918 / 0.181, `high diagonal out` 0.947 / 0.120, `low diagonal out` 0.960 / 0.345 (clip-76 0.994, clip-37
0.788), `up` 0.961 / 0.186 — all five pass `>= 0.85` and enter `FILL_CLASSES`; `down` (0.217 / 0.034) and ambiguous
`front/across` (0.255 / 0.401) are excluded. In `decode_member()`, counts masked as 3D-unobserved are filled when the
2D reader returns a class in `FILL_CLASSES`, tagged with `"src": {"L": "2d"|"3d"|null, "R": ...}` in `*_canon.json`
and optional `inferL` / `inferR` booleans in `sheet.json` (accepted and tested in `parseKcSheetV1`). Re-running the
four exported clips filled 4 arm-counts on clip-54 (m3 +1, m5 +3; parts unchanged on bars 20–24, none on bar 9; m5
judged 350 -> 353, match 0.789 -> 0.790), 70 on clip-76 (m1 7, m2 19, m3 6, m4 1, m7 11, m8 3, m9 23; all 9 members'
match rose, e.g. m2 0.773 -> 0.822, m9 0.731 -> 0.763; parts 7 -> 9 bars, adding bars 17 and 26 and updating bar 19
canon to -4 counts, share 0.92), 0 on clip-36, and 5 on clip-37 (m4 judged 607 -> 612, match 0.830 -> 0.832; bar 35
kept). Stretches with lost person tracking still have no 2D boxes and remain `moving`. Verified: `ruff check
--line-length 130` passes, `packages/shared-domain` tests pass (40/40), and all four `sheet.json` exports pass
`parseKcSheetV1`.

**Tracklet overlap and occluded-landing leak fixed** (`pilot_eval.py`, `cheer_canon.py`, `sheet_export.py`; implemented by Gemini, span rule relaxed and rerun by Claude). `link_tracklets()` could link a tracklet into a nested or overlapping one, piling 2-3 boxes onto one member in the same frame on clip-75 (1,568 duplicate member-frames; the centre dancer moved between ids). A link now needs the later tracklet to end after the earlier one, share at most `HANDOVER_OVERLAP = 2` frames with it, and start no more than `HANDOVER_SPAN_S = 1.0` s before its last box (a 2-frame span limit dropped real hand-overs on clip-37 where the old id flickers on 0.2-0.7 s after the switch). `duplicate_frames()` prints same-frame duplicates per member on every run. In `decode_member()`, a count whose landing frame is torso-occluded is observed only if at least two unmasked 3D frames within +-0.14 s agree on one held shape; otherwise it is left to the 2D fallback. Rerun of the five sheet windows (team match-or-near, before -> after): clip-54 0.860 -> 0.860, parts still bars 20-24; clip-76 0.804 -> 0.805, parts unchanged; clip-36 0.832 -> 0.832; clip-37 0.838 -> 0.839, bar 35 kept; clip-75 duplicates 1,568 -> 16, 0.743 -> 0.766, no parts. On six clip-75 counts checked by eye (AI judgement, Gemini), bar 36-3's two occluded `off` arms are now read from 2D as T side, matching the frame. Not fixed: ByteTrack itself swaps identities inside overlapping tracklets on clip-75 (`prep.py`), so its floor positions are still not clean enough to check 1-11 / 2-10 symmetry.

## 2026-12-16 (8) · tutorial basics, other pose models, form checks (services/posebench)

Plan with checkboxes: `PLAN-basics.md`. 13 tutorial / audition videos of basic moves (practice clothes; aliases
clip-67, clip-108 … clip-119). "AI" = Gemini (gemini-4-neon-high); not a person. Pose runs on the tutorials were
still in progress (6 of 13 finished): the numbers below use the finished ones.

**AI pass per video** (private JSON): moves with times, names from the captions, arm and step text, per-count arm
shapes of the first repetition, on-screen tips. 13/13 done. A captions-only second pass found the same tips;
captioned coaching tips exist in only 4 videos (~20 tips: T level and flat hand, feet to the centre, 45-degree
step with a big body, kick the back heel and plant far, distinct 45 / T / 45 lines, elbow straight with a firm
fist, full circles). Own spot check: one video's move-name captions match the AI's move list.

**Practice clothes vs costumes** (SAM 3D Body, same measures): elbow bend on held straight arms 13.5 vs 20 deg
median; angle error to the exact shape 19.8 vs 19.6 deg ("up" ~35 deg low in both). Costumes soften elbows; the
angle error is the model's.

**Hidden arm of a side-on dancer** (`c3aaba5`): tutorial steps turn the body 45-90 deg; the far arm was guessed
hanging straight, so hand-on-hip read as low / down. Decoder vs AI per-count labels on three tutorials: 0.627 ->
0.699 (345 arms); clip-54 benchmark unchanged at 0.724.

**Other pose models** (`8c48839`), same decoder (tuned on SAM 3D, so biased towards it), AI labels:
clip-54 centre (costumes, 30 fps) SAM 3D 0.669 / RTMW3D-x 0.579 / NLF 0.510; tutorial clip-111 0.632 / 0.650 /
0.652. No winner; SAM 3D Body stays. RTMW3D-x depth is nearly flat (cannot tell front from side shapes).

**Form checks** (`form_checks.py`): elbow locked (flag > 50 deg), arm behind the body (> 20 deg), heel kick folds
the knee (< 85 deg flagged). Thresholds from the demonstrators' spread. Blind AI check of the elbow flag on
clip-54's centre (100 crops, flagged and random unflagged shuffled): flagged at 40 deg -> AI says bent 30 of 50,
unflagged -> 1 of 50; at 50 deg 26 of 34 (threshold picked on this same set). Many disputed crops are blurred
mid-motion arms in wide sleeves, which neither the AI nor a viewer can settle. Exact angles are not checked
(model bias); angles stay relative to the group.

**Steps** (`basics.py steps`): AI step text vs our leg tokens on 29 moves: heel kick agrees on 24, lunge 23,
jump 23 but only 3 of 7 AI-named jumps found.

**Generation**: tutorial sequences can be added to the learned grammar (`learn(..., extra)`); held-out squad
windows are predicted worse with them (perplexity 62 -> 70), so they are not mixed in by default.

**Straight hands check**: re-rendered canonical playback shows hands in line with the forearm. Found: in a kneel
with the torso pitched forward the canonical shapes follow the torso (a T points up on screen) - open (plan 6.2).

**Not done**: the remaining tutorial pose runs and the full dictionary; feet-together check; AI check of a
routine written with basics.

## 2026-12-16 (7) · cheer arm vocabulary, symbolic evaluation, learned routine writer, straight hands (services/posebench)

Plan with checkboxes: `PLAN-canon.md`. "AI" = Gemini (gemini-4-neon-high) watching videos; not a person.

**Recognition** (`cheer_canon.py`, `1ef1dfd`). Arms are read as a closed vocabulary: 11 straight directions on the cheer grid, 7 body-contact folds (hip, opposite shoulder, neck, own ear / back of head, opposite ear, face, chest) and a transit state. Per arm a Viterbi decoder with a switching cost, a speed term (a fast arm is not a hold) and a hip prior (an arm that is not extended is on the hip).
- Against AI labels of the reference squad's centre dancer (clip-54, 118 counts, 192 arms): 0.724 exact (the earlier angle notation: 0.49); hand on hip 24/24; hand beside own ear / back of head 3/12 (the 3D hand of these folds sits far out and forward). A second AI pass agrees with the first on 0.905 of arms (the ceiling for this check).
- Held frames moving faster than 400°/s: 12% → ~1% (the "skeleton stands still while the dancer moves" complaint, decoder side).
- Negative: SAM 3D Body compresses elevation (AI up / high / T / low / down measure 49 / 26 / −2 / −38 / −54°); calibrating it, and 2D image evidence for frontal dancers, both lowered agreement (0.65–0.72), so both are off.
- 30 fps vs 15 fps on clip-54: implausible frames of the centre 13.4% → 4.3%, one member's occluded share 72% → 0.2%; label agreement not better (0.62–0.66 on fewer matched arms).

**Canonical playback** (`canonical_arms`, `mhr_fit --canon`). Straight holds exactly on the grid, folds by two-bone IK, straight-arm travel kept straight and in the body plane between body-plane holds; the mesh fit may change only the arm parameters (`c5d0eed`; fitting everything let the spine fold over).

**Symbolic evaluation** (`canon_eval.py`, `47f1f2d`). Per count and arm, each member's decoded shape vs the group's most common shape: match / one grid step / other direction / fold instead of straight; per 8-count a ±2-count banded alignment and a left-right swap name late, early, canon and mirrored parts. clip-54 at 30 fps: members match the group on 67–82% of judged arm-counts (73–88% counting one grid step as near). Joint wobble inside a shape no longer counts.

**Learned routine writer** (`canon_grammar.py`, `generate4 --writer learned`, `0d2f3e2`, `c5d0eed`). From the group's per-count shapes in the base windows: per-arm one-count steps, pair steps (interpolated with the arm steps), held pairs, second-half repeat rate (0.15; mirrored halves never seen). Steps an arm almost never takes in one count (P < 0.03, e.g. hip straight to up) are not written; reaching such a shape goes through the most likely connecting shape. Pairs of two straight arms one grid step apart are not written.
- Leave-one-window-out perplexity of the next pair: 23.9 (pair counts) → 18.4 (arm steps) → 16.6 (with pair steps); top-1 0.24 → 0.43. 14.8% of held-out steps are ones the writer forbids.
- AI blind checks (3 videos each, letters shuffled between rounds; 1–5): round 1 learned 1 (fists in the belly on hip holds, spine folding, a new shape every count), retrieval 4, rules 1–2. After arm-only fit, coach folds and holds up to 4 counts: learned 3 (snap-and-hold 4, the best of the three), retrieval 4, rules 1. Remaining AI complaints for the learned writer: bent wrists, too many hip holds late in the routine, one arm passing behind the torso.

**Straight hands** (`3426038`, `437c2bc`). Cheer wrists stay in line with the forearm in every move. Zeroing MHR's six wrist parameters was not enough: a close-up showed hands still bent back, because the estimate's finger joints also tilt the whole hand. `MHRBody.posed` now draws a flat knife hand and turns the wrist parameters until wrist → middle knuckle → fingertip lies on the elbow → wrist line: 3.2° median, 3.6° 99th percentile on a 560-frame routine (was ~10° with zeroed wrists). Only the "estimate as is" panel shows raw hands.

**Not done**: own-ear fold recognition; a second labelled dancer; audio-chunk matching for generation; step rules; models other than SAM 3D Body (started next: `PLAN-basics.md`).

## 2026-12-16 (6) · cheer notation, rotation fix, waves, notation-based generation (services/posebench)

Focus this round: the reference squad's centre dancer (clip-54, member 4). "AI" below means a blind side-by-side by Gemini (labels shuffled, key kept privately), not a person.

**Body flips were a rotation bug** (`be621d8`). MHR's root rotation is extrinsic xyz Euler. When a dancer is sideways the estimator jumps between the two equivalent Euler readings; smoothing, interpolating and join-blending the three angles one by one then turned the whole body over in mid-air. Root rotations are now handled as quaternions (slerp, sign-aligned, spikes rejected). clip-54, all member tracks: frames turning faster than 900°/s after smoothing 52 → 15. The fixed-seed base routine's two mid-air flips (8.1 s, 17.2 s, both called out by AI) are gone on frames.

**Cheer notation** (`cb20538`). Per count and arm: the hold around the landing, straight arms snapped to the grid (elevation −90…90 by 45°, heading side / front / across / back), bent shapes named. clip-54 centre: 238 counts, arm holds found on 446 of 476; median distance to the nearest grid shape 16.7° (p90 25.9°). Playback keeps the measured motion and only pins holds of ≥ 0.12 s to their snapped shape.
- A first version also re-drew every transition from rules. AI (15–45 s): steadier but less faithful than the raw estimate, so it was dropped.
- The minimal version vs raw, AI: match per 5 s block equal or better in all six blocks (e.g. 20–25 s 4 vs 3, 35–40 s 3 vs 2), steadiness 4 vs 3, crispness 5 vs 3. Both miss arms in profile and back-facing turns.

**2D fusion is off** (`5225480`). Rotating each 3D limb in the image plane to follow the 2D whole-body keypoints (keeping depth) changed limbs on 82–88% of frames, left the plausibility share unchanged (0.854 → 0.853) and raised hold noise (0.99 → 1.66). AI rated it below the plain 3D estimate on every block. Kept behind `KC_FUSE2D=1`.

**Body fitting** (`fb22cab`). The MHR body is fitted to cleaned bone directions by gradient descent: arm bones within 0.0° median, p90 0.7° of the target.

**Waves** (`a42167a`). Per 8-count, members ordered on screen, each neighbour pair's best delay. Over 10 windows 2 waves were found: clip-36 (left to right, 4 dancers, ~1.2 beat step) and clip-100 (right to left, 7 dancers, ~0.8 beat step). AI on the same three clips (blind, one with no wave): both waves confirmed with the same direction and dancer count, and no wave on clip-54. Earlier pairwise "+1/+2 count" relations cannot tell a wave from two people out of step.

**Silhouette right, joints jumping.** On holds, member arms whose snapped shape matches the group majority were still flagged by the angle check 23% of the time on clip-54 (146 of 645), 29% on clip-101, 25% on clip-36; arms with a different shape were flagged 65%, 45%, 47%. Not yet verified which flags are right; a notation-level comparison is the next evaluation step.

**Generator G5 from notation** (`72b536e`, experimental). Routine written as notation (half-bar templates, second half repeats / mirrors / answers, shape pairs weighted by the base squads; no repeat after a whole-bar hold), every count lands on its grid or textbook bent shape and holds, snaps by min-jerk or circles in the body plane, legs and torso borrowed per 8-count from the reference dancer and turned to face the audience. AI vs the retrieval generator (generate3, base style): first version 2 vs 4 overall (slumped bent shapes, bodies sideways at joins); after textbook bent shapes and facing correction 1 vs 3 (waist twisted 180°: the Euler bug above). After the rotation fix, AI: G5 2 vs retrieval 3 overall; retrieval's physical plausibility rose from 2 (before the fix) to 4. G5 still shows spine hyperextension and torso self-intersection at a few counts, most likely from fitting the whole body to the composed skeleton (only bone directions, weak prior); the next try freezes spine and legs in the fit. A half that repeats itself is no longer repeated or mirrored (one 2-count pattern four times over).

**Verified:** `test_invariance_and_standard.py` all pass; `eval_selftest.py` on clip-54 passes; new modules ruff-clean.

**Not done:** 30 fps re-run of clip-54 (pose running); identity switches at crossings; a better 3D model than SAM 3D Body (candidates seen, none tried: DanceHMR, SAM-Body4D, CADENCE); per-foot locking; heel-to-buttock and foot-to-centre step rules.

## 2026-12-16 (5) · tracking, motion realism, reference squads for basic moves (services/posebench)

**Review pages.** The skeleton overlay was drawn into a canvas that kept its default 150 px height, so it was squashed out of sight; rebuilding one page also overwrote the index with that page alone. Both fixed (`57ffed9`); pages now carry readable titles (alias · squad · song, method and try for generated routines).

**Tracking** (`9128c8d`).
- Members are stitched from tracker fragments by min-cost flow instead of greedy joins. Mean member coverage: clip-101 0.60 → 0.79, clip-100 0.63 → 0.81, clip-37 0.75 → 0.83, clip-36 0.93 → 0.93.
- Identity switches are not fixed. An AI (Gemini) blind count on clip-101 20–80 s: greedy 7, flow 10 (flow numbers about twice as many dancers), flow + colour re-identification 18 vs 17 at the same moments. The swaps happen inside the tracker's own fragments at crossings, before stitching. Colour re-id (`reid.py`) stays off by default; same-person and different-person colour distances overlap (median 0.33 vs 0.45).
- Detection keeps real scores down to 0.1 for ByteTrack (every box used to enter as 0.9). Applies to windows prepped from now on.
- Not done: cutting fragments where two dancers overlap and re-linking them; an ID-switch metric that does not need an AI viewer.

**Generated motion** (`107c251`). Height now comes from ground contact, not from monocular depth: outside a flight the lowest point is on the floor; a flight (both ankles off their floor lines in the source, 0.12–0.6 s) follows a projectile arc between take-off and landing. Units start in the previous unit's facing and turn to their own over 0.5 s. One- or two-frame parameter spikes are rejected before smoothing. Same fixed-seed routine, v2 → v3: frames below the floor 1.2% → 0%; runs with the feet >3 cm up 44 → 3, each a two-footed jump (0.27–0.43 s, peak 0.11–0.27 m). AI blind side-by-side (first v3 version vs v2): jumps 3 vs 1, smoothness 4 vs 2 of 5, no snap turns. Not rated by a person.

**Reference squads for basic moves** (`21735d0`, `debac5c`).
- The user named the squads whose basic moves are the reference; their action-song videos were added: clip-54 (front camera, 1080p60, 7 dancers, the centre dancer named as the cleanest), clip-102, clip-104, clip-105 and two from a squad that learned the same style, clip-76 and clip-107. Cheer songs were excluded. Analysis spans were chosen with an AI segmentation (fixed camera, all dancers in frame); clip-102's span is lit green and only about 4 of 11 dancers are detected per frame.
- `sources.tsv` marks these windows `base` and names a reference member (clip-54: member 4, the centre dancer, checked on frames at 20, 60 and 85 s). Representatives prefer clean, base, then the reference member; `generate3 --style base` uses only moves danced by base squads. The earlier dictionary is kept in the private folder.
- Wide stage sleeves: on clip-54 a quarter of the centre dancer's frames failed the bone-length check. Where an arm bone was >25% short, its image direction also disagreed with the independent 2D model (median 34° vs 7°), so the rejection is right; 81% of the failing frames are runs of at most 4 frames. Those runs are now bridged by interpolation for the dictionary and the mannequin, never graded.
- Dictionary now: 175 danced group 8-counts → 39 recurring moves (97 occurrences); 19 were danced by base squads (15 only by them), all with a representative.
- Unison measured per window (typical arm deviation from the group at holds; hit-time spread vs the group; share of member pairs dancing the same 8-count): clip-54 8.9° / 101 ms / 0.88; clip-101 8.2° / 102 ms / 0.54; clip-76 9.5° / 100 ms / 0.62; earlier practice clips clip-36 10.5° / 110 ms / 0.82, clip-37 5.7° / 124 ms / 0.62. These mix dancer precision with camera distance, stage light and costume, so they do not show which squad is cleaner.

**Advice asked of Codex** (prioritised): reject spikes before smoothing (done); per-foot contact and explicit jump reconstruction (jumps done, per-foot locking not yet); facing-aware joins (done as a turn-out, not as join cost); fixed-skeleton fitting to the 2D keypoints (not done); learned global-motion models to compare offline (GVHMR, WHAM; licences differ, not tried). Its bug list is still open: `keep_on_slot` can re-introduce foot sliding, `_lowest_xz` averages both feet, elbow corrections in `load_session` do not reach the mannequin.

**Why the reference evaluation video (ref-05) looks steady** (from its frames, not its code): 2D keypoints only, smoothed; a fixed practice room; members identified by clothing; spans with occlusion or floor work excluded by hand. Our 3D-per-frame pipeline jitters more and still swaps identities at crossings (above).

**Verified:** `test_invariance_and_standard.py` all pass; `eval_selftest.py` on clip-37 passes; analyzer pytest 162 passed.

## 2026-12-16 (4) · external review follow-up: move dictionary, whole-move generation, pose reliability (services/posebench)

An external code review (Codex) put generation first. Its main claims, checked against the outputs before any change:
- **Generated 8-counts were not contiguous.** 0 of 16 8-counts in cs-v3-s1/s2 came from one contiguous source 8-count.
- **Units rested on very little.** 11 of 32 units had a single verified count.
- **Confidence was not real.** `run_pose.py` stores every SAM 3D Body keypoint with confidence 1.0, so 3D missing-joint rates say nothing.

**Move dictionary** (`move_dict.py`, `move_clips.py`):
- **What a move is.** A move is a whole group 8-count that recurs, in another bar or another clip. Members' poses on the 9 landings are compared in body coordinates (torso units, floor at y = 0). Average-linkage clustering uses the members' own 75th-percentile disagreement as the "same move" threshold.
- **What is stored.** Each move has:
  - per-count Korean lines;
  - start and end stance;
  - mirror partner;
  - the moves seen next;
  - phrases (moves always danced in the same order);
  - one representative performance.
- **Ids stay stable.** A rebuild keeps a move's id when it shares most of its occurrences with an old move. This keeps reviewers' names and verdicts (`curation.json`) attached.
- **Now:** 83 danced group 8-counts → 17 recurring moves (39 occurrences) + 44 one-off 8-counts, and 3 phrases (16, 24, 24 counts).
- **The corpus is small.** Most moves come from clip-36.
- **Names stay empty.** Moves are not named by us; the review page has fields for experienced members.

**Ladder A–E** (the review's proposal):
- A: the source 8-count.
- B: its 3D rebuild.
- C: source 8-counts recombined.
- D: the earlier 4-count units.
- E: dictionary moves + phrases + stance.

`move_clips.py` renders A|B side by side for every move. `generate3.py` produces C and E, keeping the earlier generators.

The ratings below are AI judgements (Gemini through `agy`), not human ones:
- **A vs B, 15 moves.**
  - Same move: yes 8, mostly 4, no 3.
  - What the rebuild loses most:
    - facing and turns (flattened toward the front);
    - wide stances and kneels;
    - arms close to the body.
- **Ladder, blind, seed 1.** Scores are follow-along / cheer-likeness / smoothness:
  - D: 2 / 2 / 3;
  - C: 2 / 3 / 3;
  - E: 4 / 5 / 4.
  - Issues it named in E: feet floating at a join, a back-turn, a forward hunch.

Generation changes after that:
- feet are pinned to the floor in join-blend frames;
- E only dances a move from the middle of a phrase after the move before it.

E, seed 1, before → after: mean join gap 0.408 → 0.272 torso, max 0.569 → 0.478, with two phrases danced whole.

A second blind run on the same seed (Gemini, follow-along / cheer-likeness / smoothness):
- E after: 4 / 4 / 3;
- E before: 3 / 3 / 2;
- D: 2 / 2 / 3;
- C after: 2 / 2 / 1 (long freezes, floor-to-standing pops).

The same judge scored E-before 4 / 5 / 4 in the first run. A single AI judge is that noisy, so only the order within one run is worth reading.

Still seen in E:
- sudden 90° turns at joins;
- feet floating in wide straddles.

**Pose reliability:**
- **Occlusion per joint.** A joint is hidden when it lies on the skeleton silhouette (thick limbs, torso, head) of a dancer in front, instead of when boxes overlap by 40%. Graded member-counts:
  - clip-37: 391 → 436;
  - clip-100: 251 → 289;
  - clip-101: 578 → 679;
  - clip-36: unchanged.
- **2D/3D cross-check** (`pose_crosscheck.py`, RTMW-x on the same tracks):
  - "Straight" means a 2D elbow ≥ 165° at ≥ 90% of the member's own full reach. Such arms are bent below 150° in 3D in 13–44% of frames, per clip. Those are 1.6–3.8% of all 3D bends, with a median 3D elbow of 136–142°.
  - `pilot_eval` puts those elbows back on the shoulder–wrist line. It leaves "elbow bent" (2D elbow ≥ 160°) and "arm forward/back" (2D reach ≥ 90%) undecided where the image disagrees.
- **Against the sealed blind set** (AI judgements, 80 definitive items), standard form off (s ≥ 2), same code without / with the cross-check:
  - graded 31 → 15;
  - precision 0.30 → 0.43;
  - recall 0.70 → 0.60.
  - Combined with team sync: precision 0.35 → 0.43, recall 0.82 → 0.55.
  - The gate is not clean: of 11 withheld elbow verdicts, 5 were judged wrong. The numbers are small. Treat this as "fewer, more cautious verdicts", not as a calibrated standard.
- **Self-test, clip-37, without → with the cross-check:**
  - planted errors at 10 / 20 / 30 / 45° caught at 42 / 88 / 100 / 100% → 42 / 83 / 100 / 100%;
  - other members flagged worse: 15–28 → 6–22 of 150 comparisons.
- **Own parts per 8-count.**
  - The lead (one standout member) is exempt only in the 8-counts where they dance something else. Before, they were exempt for the whole video.
    - clip-101 #9: exempt in 16 8-counts, graded on 23 holds elsewhere;
    - clip-37 #3: exempt in 14.
  - Anyone else who is outside the majority for a whole 8-count is reported as a candidate and still graded (clip-101: 7). This applies only when at most a quarter of the group is out.
  - A reviewer marks each candidate "separate part" or "mistake" on the review page (`roles.json`); the next run uses that decision.

**Review pages** (private folder; `review_page.py --serve` for saving):
- all members' joints are drawn on the video;
- a seek bar with flagged counts, plus keyboard steps (beat, frame, 5 s);
- separate-part candidates;
- a move dictionary page: A|B clip, source occurrences, per-count lines, and a form for name / approve / exclude / merge / segment shift;
- generation pages with per-8-count lines, source, the reason for each pick, and a now/next card.

Not done:
- the segment shift is recorded but generation does not use it yet;
- dancers are still clones (no roles or formations);
- no human ratings;
- the dictionary needs more source videos and experienced members' names;
- the literature comparison (SyncUp, ChoreoVis, ChoreoMaster) is not written yet.

## 2026-12-16 (3) · independent review (agy / Gemini), fixes, review pages (services/posebench)

The next stage was delegated to another agent (Gemini through `agy`) with the brief in [HANDOFF-agy.md](HANDOFF-agy.md), on branch `agy/review-2026-12-16`. Its full report is in [REVIEW-agy.md](REVIEW-agy.md). It covers:

- a code and document audit;
- a standard-form ("correct answer") layer and body-proportion tests;
- 90 blind video judgements, sealed before the comparison;
- a 7-stage ablation of the generation chain;
- proposals.

Claude then reviewed the branch with an independent code review and re-runs. Fixes are listed at the end of REVIEW-agy.md.

What holds, measured:
- **Untracked holds.** Half of ungraded holds (46%) are lost tracking on the 7- and 10-member clips, not 3D failures (2%).
- **Where generation breaks.** The ablation shows the first break is per-frame front-facing (`to_front`), not the neutral body or time-warping. The second is vertex blending across mirrored joins.
- **Standard form is not trustworthy yet.** On the blind judgements its recall is high (95%) but precision is low (35%). The main causes are SAM 3D Body's phantom elbow bends on straight arms and box-overlap occlusion.

Fixes after review:
- the speed and foot-lift units, restored to their earlier meaning;
- the timing-vs-pose window;
- standard form grading against the member's own pose;
- circle size semantics;
- habit cap;
- idle units, drift and floating in generation.

Results after the fixes:
- **clip-37 self-test:**
  - 10 / 20 / 30° caught at 54 / 88 / 100%;
  - other members worse in at most 6% of comparisons;
  - canon read 15 / 15.
- **Generation:** a blind multimodal rating against the reviewed version (same seed) gave cheer-likeness 4 vs 2 and smoothness 3 vs 2.

`review_page.py` builds local review pages in the private folder:
- evaluated videos with member numbers, a click-to-landing timeline and the reasons for flags;
- generated routines with their units.

Next:
- calibrate standard form, using the tutorial clips and a 2D straightness gate;
- per-joint occlusion instead of box overlap;
- apply the lead exemption per 8-count;
- airtime only where the source jumped;
- human-labelled check.

## 2026-12-16 (2) · E3 evaluation v2, G1 vocabulary v2, G2b phrase-unit generation (services/posebench)

Data: four clips — clip-36, clip-37, plus clip-100 (7 members, studio) and clip-101 (10 members, outdoor stage), all frontal fixed camera. The two new clips went through the same pipeline: detection, SAM 3D Body, stabiliser.

**Evaluation v2** — design, thresholds and numbers in [EVAL-v2.md](EVAL-v2.md).

`eval_selftest.py` plants errors into a real member and re-runs the evaluation. It drove these fixes:

- Wrong-side poses passed as unison: grouping now links the same pose only.
- A one-arm error was diluted by the other arm: grading is now per arm.
- One wrong member flagged the others (18% false alarms on clip-37): the group reference is now robust per segment, and the group landing offset is a rolling median. False alarms are now 0-7%.
- Long mistakes were absorbed as habits: a habit must now be voted by 3 or more 8-counts.

Results:

- Arms off by 30 deg or more are caught 96-100%.
- 20 deg is caught 62-96%, depending on how tight the team is.
- Lateness of 50-200 ms is recovered by the motion-curve lag within about 10%.
- One-count canons are read correctly in 67-100% of pairs.

New checks:

- Arm plane (forward / back) where the group holds the arm in the body plane.
- Anatomical plausibility: bone length and knee direction. 0-5% of counts are not graded because of it.
- Arm circles: size as the wrist's traced area on screen, elbow bend and plane, all vs the group.

Independent check with a multimodal model on a 10 s excerpt: the step labels and the arm-circle size rankings agree (3 of 4 rankings identical). Not validated against human labels.

**Vocabulary v2** (6,082 member-counts, 4 clips):

- Arm positions: 18 named, 48 fine states.
- Paths into each landing: direct 4,201, stay 3,150, via 2,245, roll 789, circle 665, punch 126.
- Steps: jump 966, kneel 960, close 903, plant 893, step out 806, kick 605, squat 375, lunge 226, step 191, tap 105, knee up 20.
- The commonest 4-count step pattern with movement is step out > close > step out > close (step-touch), seen 137 times.

**Generation**

The v1 preview was reviewed by eye and by the multimodal model. Two causes of "does not look like the videos":

- **Mirroring bug:** mirrored meshes kept their vertex labels, so blending a mirrored pose with a plain one flattened the figure to a sliver for a few frames. Fixed with a left/right vertex correspondence (exact to 0.5 mm).
- **Per-count stitching:** every count was a different person and song, joined mid-motion.

`recon_check.py`: the real dancers' own motion as meshes beside the video matches well, so the estimates are usable. `generate2.py` instead uses real 4-count units that are:

- one person's own motion;
- anatomically plausible on every frame;
- danced in the group's main part, not a lead, support or front-row kneel part.

Units are chained by boundary pose, time-warped to the target beats, and joined only at landings. Jump height comes from the video's feet.

Demo, 8 bars, 5 members:

- 13 source units;
- held-count share 0.09-0.16 (data 0.19);
- mean join gap 0.30 torso lengths.

Multimodal-model review of v1 vs v2:

| | cheer-likeness | smoothness |
|---|---|---|
| v1 | 2/5 | 1/5 |
| v2 | 4/5 | 4/5 |

The flattening and levitating-kneel issues are gone. Remaining: some jumps float (no crouch before take-off), a few soft arm transitions and long holds.

Next:

- review interface (EVAL-v2.md);
- jump take-off and landing from the source;
- per-member formation parts (canon / wave) in generation;
- human-labelled check of the evaluation.

## 2026-12-16 · v4 pilots E1-E2, G1-G4 · evaluation prototype, move vocabulary, first generated routine (services/posebench)

Data: two pilot clips, frontal fixed camera, action songs, few members: clip-36 (129 s, 4 members) and clip-37 (172 s, 5 members). SAM 3D Body body mode + stabiliser, 15 fps. Beats from the analyzer.

**Evaluation (`pilot_eval.py`, `render_eval.py`)**

How it works:
- Poses are sampled where the group lands (beat + group offset).
- Only holds are graded on angles; moving counts are graded on timing only.
- Per hold, members are linked when their arm poses agree, directly or mirrored. Each count is then labelled unison / majority + outlier / intended groups (levels, alternating) / unclear, and each member is graded inside its own group.
- Bands come from the team's own spread per body part: ok <= p75, off > p95, with absolute floors.
- "Off" also needs the same part off on a neighbouring hold. A count is graded as a whole.

Added after clip-37:
- Global greedy stitching of track fragments, so dancers hidden behind the lead are re-joined.
- Box-overlap occlusion: an occluded member is not graded.
- Detection of a member with their own part (lead), who is exempt from angle grading.

| clip | holds / counts | ok | slight | off | patterns (holds) |
|---|---|---|---|---|---|
| clip-36 | 198 / 306 | 560 | 141 | 27 | unison 147, outlier 26, groups 7, unclear 16 |
| clip-37 | 164 / 352 | 344 | 76 | 41 | lead auto-exempt; unison 133, unclear 8 (was 82 before stitching/occlusion) |

Timing: medians are 24-61 ms before or after the beat. Spread vs the group is 73-93 ms, limited by 15 fps.

Checked by eye on ~16 flagged moments: most "off" flags are visible differences (arm height, a straight vs bent arm, a member standing during a kneel). Unconfirmed: kick sections where a deliberate stagger is possible.

Not validated against human labels yet.

**Move vocabulary (`moves.py`)**

From 2,634 member-counts:
- 47 arm clusters, grouped into 17 named arm positions by geometric rules. The largest are hand on hip, high diagonal, low diagonal, up, hand to head, side, across the chest and dagger.
- Leg rules: stand, kneel, heel kick, squat, lunge, leg lift. Heel kick was split from kneel after looking at crops.
- 349 pose tokens with left-right mirrors folded. The top 10 cover 36% of counts, the top 30 cover 58%.
- Cheer names found: Hands on hips, High V, Touchdown, Low V, T, Arms down.

Contact sheets with real crops: the clusters look coherent. Some hand-at-head poses were misnamed "across the chest" until the hand-height rule was added.

Structure:
- 72% of consecutive counts change pose.
- 4-count halves repeat in only 12 of 81 bars.
- Exact 8-count repeats are rare apart from intro/outro.

So generation works count by count with light phrase rules.

**Generation (`generate.py`, `avatar.py`)**

How it works:
- Interpolated trigram over oriented poses with mirror augmentation; only observed transitions are allowed.
- Repeated song sections reuse their bars.
- Each count is a real member-count clip, time-warped so it lands on the beat, with a blended join.
- The group shares one plan with a ~20 ms timing spread per member.
- Rendering: the MHR body mesh driven by the dancers' estimated pose parameters on the median estimated body, offscreen OpenGL.

Demo on clip-100's song, which is not in the training data (8 bars, 5 members):
- 41% of generated 4-grams occur in the training sequences.
- Hold share 0.11, against 0.27 in the data.
- Mean join gap 0.29 torso lengths.

Known limits:
- Front-facing only (turns are removed).
- Vertex-space join blends can briefly shorten a limb.
- No formation travel yet.

**Found**
- The analyzer's beat grid can switch between half and double tempo inside a song; seen on clip-100. The generator now puts counts on one level, but the analyzer itself still needs the fix.
- `kc-analyze audio` wrote non-UTF-8 JSON on Windows (fixed).

**Next**
- SAM 3D on clip-100 / clip-101 (running), then re-run the vocabulary on 4 clips.
- Fix the beat octave switch in the analyzer.
- 30 fps for timing.
- Hold-share and relation templates (mirror / levels / wave) in the generator.
- Show the evaluation per member (body-map score sheet) in the studio.
- Club-member validation.

## 2026-12-15 · v4 P1 · pose-model comparison (services/posebench)

What: six pose models on the same YOLOX-x HumanArt boxes + ByteTrack tracks, 6 hard windows (clip-54 36-46 s genuine back turn, clip-54 85-95 s, clip-66 30-45 s gym crowd, clip-70 40-55 s stage, clip-73 60-75 s small dancers outdoors, clip-58 60-75 s stage turns), 15 fps, 10,859 person-frames per model. Label-free metrics (`metrics.py`); "+stab" = offline stabiliser (`stabilize.py`: 3D yaw-spike rejection, Hampel, gap fill <= 0.4 s, Savitzky-Golay 5/2).

| model | L/R swaps /1k | orientation blinks /1k | wrist jitter | bone CV | unison spread (deg) | crops/s |
|---|---|---|---|---|---|---|
| rtmpose-l + flip TTA (v3) | 51.75 | 17.87 | 0.151 | 0.087 | 19.09 | 80.2 |
| RTMW-x | 53.41 | 21.18 | 0.172 | 0.100 | 22.21 | 73.7 |
| RTMW3D-x | 74.22 | 32.51 | 0.163 | 0.096 | 20.32 | 48.3 |
| ViTPose++-H | 43.37 | 13.91 | 0.156 | 0.083 | 20.19 | 53.8 |
| Sapiens2-1B (flip TTA) | 37.39 | 28.46 | 0.152 | 0.086 | 18.00 | 2.4 |
| **SAM 3D Body** | **11.33** | **4.05** | 0.154 | **0.074** | 19.76 | 1.9 |
| rtmpose-l + stab | 7.37 | 4.24 | 0.128 | 0.090 | 19.28 | |
| ViTPose++-H + stab | 3.59 | 3.22 | 0.128 | 0.083 | 18.99 | |
| **SAM 3D Body + stab** | **1.47** | **1.66** | 0.128 | **0.077** | **17.91** | |

Caveats: swaps/blinks after "+stab" are partly circular (the stabiliser removes exactly those events), so the post-stab comparison rests on unison spread and the review videos; 2D models' unison spread skips low-score joints while SAM 3D Body always reports every joint (common-joint comparison still to do). crops/s were measured with other jobs on the same GPU.

Review: blind 2x2 videos (`render.py`) per window, kept locally. On the clip-54 back turn (41 s) the v3 model flips left/right on two of seven dancers; both SAM 3D Body variants keep all seven consistent.

Speed (P4, first measurement): `inference_type="body"` (body decoder only) 4.7 vs 1.3 crops/s for the full model on the same frames (another job on the GPU), body keypoints within 0.13 px median; bf16 autocast over the whole model fails inside the TorchScript MHR; wrapping only the backbone forward in autocast changed neither speed nor output (0.00 px), so it most likely did not take effect; not pursued yet. New runner `sam3d-body-fast`, which also stores the MHR parameters for later avatar playback.

Decision: SAM 3D Body (+ stabiliser) becomes the v4 pose model. Next: pilot runs on two frontal 4-5 member clips (clip-36, clip-37), then visibility (P3) and analyzer integration (P5).

## 2026-12-15 · UI · studio-web design overhaul (light theme, flat canvas, new mark)

- **What changed (style only; routes, APIs, data flow and Korean copy kept, except the team card's "{n} COMBO" now reads "{n}연속 퍼펙트"):** plan and tokens in `apps/studio-web/DESIGN.md`; light tokens, one accent (`#3451d1`), Pretendard, borders instead of shadows; grade colours split into ink (UI) and paint (canvas) with a calm green-olive-amber-red scale; a 12-hue member palette applied by member order on the client (`withMemberPalette`; the analyzer's colours in `analysis.json` and kc-gen's reference export are unchanged). Canvas: glow passes, spotlight gradients and colour rings removed (solid strokes with a thin dark outline). Pages redone one at a time: library + analyze index, player (one side column of hairline sections, light timeline, drawer, result card, popovers, ID editor, floor calibration, reference card), practice card (light figure panels, prints on white), `/create` (flat stage, light inspector/phrase cards/timeline, fewer overlays on phones), `/create/library` (stacks on narrow screens instead of overflowing), new flat mark (`docs/mark.svg`, `src/app/icon.svg`, nav). READMEs: new UI-only screenshots `docs/screenshots/ui-{player,reference,practice-card,create,phone-practice}.png` (every img/video hidden; stage shows stick figures on a blank floor or silhouettes), neutral mermaid colours.
- **Checks (Windows 11, repo root, after every stage):** `npm test` 263 pass / 0 fail / 1 skipped, `npm run typecheck` OK, `npm run build` OK. Python tests were not run (no analyzer code touched).
- **Screenshots (1440 and 390 px, Playwright on the dev server with the local KC-local data; not committed):** before `scratchpad/ui-before/`, after per stage `scratchpad/ui-after/s1` … `s7` (session scratchpad, may be cleared). Interactive states captured: player at mid-song, member drawer, info popover, reference compare, coach mode, result card, ID editor; practice card print emulation; `/create` with the count picker and "원본과 나란히". The reference screenshot shows an unrelated clip as reference; the card reads "같은 안무로 보기 어려워요 · 맞는 8카운트 9 % (우연 수준 6 %)".
- **For the `/create` screenshots** a silent WAV (`KC-local/audio/jippunggado.wav`, length from the existing `beats.json`) was created so the song list was not empty, and deleted afterwards. No audio or video was added to the repo.
- **Not verified:** a clip with a real video file in the player and the practice-card loop (the test clip `clip-58` has no video, so the overlay on bright footage was not looked at); the floor-calibration drag flow and the "영상 분석하기" upload end to end; a real print to PDF (only print media emulation); dark-system-theme users (light only by decision); touch devices (only a 390 px viewport); screen-reader pass. The `/create/library` source stills failed to load on this machine before and after the change, so the still panel was only seen as its placeholder.

## 2026-12-14 · P1–P4 · multi-person pose upgrade, video QA, 8-count reconstruction & score guard

- **Scope & commits:** executed the 4-priority handoff from `987ddbd`:
  - `7e1041a`: top-down per-person crop refinement (`REFINE_MODELS`, default `rtmpose-l`, `CoreMLExecutionProvider` for `rtmpose-*`, CPU for `vitpose-*`), feature-level SimCC/heatmap Flip TTA (`swap_lr_channels`), `[0,1]` clamp, and neighbor-bleed guard (`padding=1.05` retry -> detector fallback) in `pose.py`, `pipeline.py`, `cli.py`, plus `scripts/bench_pose.py` (`pytest` 153 passed).
  - `241510c`: 2-state kinematic Viterbi body-orientation continuity resolver (`resolve_orientation_continuity` in `identity.py` using conservative face anchors `min(nose, leye, reye) >= 0.65` + eye span + shoulder/hip/limb continuity cost, preserving narrow-profile turns; `pytest` 157 passed).
  - `41de306`: side-by-side baseline vs improved pose overlay renderer `kc-analyze compare-video` with L Cyan / R Orange skeleton & `[F]/[B]` tag (`compare_video.py`, `cli.py`; `pytest` 158 passed).
  - `f603843`: standalone 8-count 2D filled-silhouette reconstruction verifier `kc-analyze reconstruct` (`reconstruct.py`, `cli.py`; `pytest` 159 passed).
  - `f2d42b2`: non-transition window `arm`-required guard (`"arm-ungraded"` tag, `leg`/`timing` kept visible), minimum coverage & member-window thresholds in `summarize()` (`summary.coverage`), mirrored TypeScript parser & reference comparison (`packages/shared-domain`, `packages/kc-eval`), and `"근거 부족"` UI state in `apps/studio-web/src/components/player/ResultCard.tsx` (`pytest` 162, `npm test` 264, `typecheck`, `next build` OK).
- **Priority 1a — Model + TTA + FPS benchmarks (`bench_pose.py`, Apple M3 Pro, 4-clip 150f subset `pf=1392` + `clip-54` `m5 89.40–90.20s` 13 frames):**

| config | fps | m5 exact13 (rev) | flips (per 1k pf) | wide flips | jitter med | LOO arm med / p90° |
|---|---|---|---|---|---|---|
| `rtmo-m` (baseline) | 9.13 | 3/13 (4) | 155 (111.35) | 116 | 0.4266 | 30.31 / 81.52 |
| `+rtmpose-m` (noTTA) | 13.66 | 12/12 sub (0) | 65 (46.70) | 44 | 0.3818 | 22.93 / 63.55 |
| `+rtmpose-m` (TTA) | 6.69 | 13/13 (0) | 54 (38.79) | 37 | 0.3400 | 20.68 / 61.83 |
| `+rtmpose-l` (noTTA) | 10.08 | 12/12 sub (0) | 58 (41.67) | 44 | 0.3215 | 22.50 / 60.98 |
| `+rtmpose-l` (TTA, **chosen**) | 6.53 | **13/13 (0)** | **58 (41.67)** | **40** | **0.2965** | **21.80 / 60.47** |
| `+rtmpose-x` (TTA) | 2.32 | 13/13 (0) | 73 (52.44) | 52 | 0.3558 | 25.61 / 65.48 |
| `+vitpose-b` (TTA, CPU) | 0.32 | 9/13 (5) | 108 (77.59) | 82 | — | — |
| `+vitpose-l` (TTA, CPU) | 0.11 | 12/12 sub (0) | 75 (53.88) | 48 | — | — |

  - `15 vs 30 FPS` (`clip-54 85.0–95.0s`, `+rtmpose-l TTA`): `15.0 fps` (`47.8s`, `3.14 fps`, `41` flips / `33` wide, `72` stops, timing error `med 92.9 / p90 177.0 ms`, `jit 0.1148`) vs `30.0 fps` (`102.5s`, `2.93 fps`, `57` flips / `51` wide over 2x frames, `120` stops, `med 68.4 / p90 159.5 ms` `-26.4%`, `jit 0.0709`). Keeps `15 fps` as default for turnaround and documents `30 fps` / A10 fast-motion gain.
- **Priority 1b — Kinematic Viterbi continuity (`identity.py`):**
  - Observed during Stage 3 development that `rtmpose-l` emits `nose_c ~0.71–0.76` even on genuine back-facing turns (`clip-54_turn`, `clip-58_turn`), so face anchors only constrain the DP when `min(nose, leye, reye) >= 0.65`, eye span `>= 0.12*w_front`, and nose is above shoulders.
  - Across a 4-clip 330f benchmark (`+rtmpose-l TTA` -> `+Viterbi`): total flips `416 (126.48/1k) -> 128 (38.92/1k)` (`-69.2%`), wide flips `252 (76.62/1k) -> 8 (2.43/1k)` (`-96.8%`); `clip-54_m5` flips `54->0` (LOO arm diff `27.5->10.5°`), `clip-81` `29->18` (`21->2`), `clip-70` `264->83` (`152->6`), `clip-69` `69->27` (`31->0`).
  - Turn preservation check: full `clip-54` old `RTMO-m + Viterbi` recovered `m5 89.4–90.2s` `13/13` front-facing while preserving genuine 180° back turn `m2 39.5–42.5s` `45/45` back-facing; turn sub-clips `clip-54_turn` (`flips 69->30`, `wide 38->3`, back frames `554->565`) & `clip-58_turn` (`flips 92->27`, `wide 63->5`, back frames `670->648`).
- **Priority 2 & 3 — Visual video overlay comparison & 8-count silhouette reconstruction (local `.mp4` + strip QA in `~/Desktop/KC-local/debug/`):**
  - Verified 4 `compare-video` MP4s (`ffprobe h264 yuv420p`) + strips (`clip-54_m5_zoom13.jpg`, `clip-54_m5_strip.jpg`, `clip-54_chorus_strip.jpg`, `clip-81_stage_strip.jpg`, `clip-69_gym_strip.jpg`): Baseline `m5` oscillates `[B]/[F]` 4 times with collapsed/crossed arms, while Improved holds `[F]` on all `13/13` frames with clean L Cyan / R Orange T-pose arms.
  - Verified 4 `reconstruct` MP4s + 8-count keyframe strips (`clip-54_bar30_kneel_side8.jpg`, `clip-54_bar16_chorus_side8.jpg`, `clip-81_bar6_stage_side8.jpg`, `clip-69_bar7_gym15_side8.jpg`): standalone 2D silhouettes faithfully reproduce bowed-head kneeling T-poses, stage jumps/punches, and 15-dancer asymmetric cannon waves.
  - **Honest failure cases found by eye:** (a) sub-clips starting mid-song (`--start 88` on `clip-54_bar30_kneel`) clip ByteTrack Frame-0 warmup (`track_activation_threshold=0.5`), dropping dancer #2's arms on Counts 1–3 before locking; (b) extreme 90° side profile pivots (`clip-81_bar6` Counts 5–6, `clip-69_bar7` Count 8 left edge) still show transient `[F]/[B]` ambiguity; (c) dense 15-dancer crossings or wide sleeves (`clip-81` dancer #6) can still occlude an inner wrist.
- **Priority 4a + 4b — Library re-analysis (`3` full `rtmpose-l` + `36` `reapply` across `39` cached clips):**
  - `clip-81`: flips `738->336` (`-54.5%`), wide `201->60` (`-70.1%`), armW `317->340`, judged `585->340/595` (non-arm transition windows guarded), `total 74.73->85.93` (`m3` confirmed `role-exempt` -> `total: null`).
  - `clip-66`: flips `737->246` (`-66.6%`), wide `59->29` (`-50.8%`), armW `291->300`, judged `512->300/533`, `arm 63.10->84.92`, `leg 69.26->72.77`, `timing 51.99->60.51`, `total 63.13->78.37`.
  - `clip-54`: flips `938->479` (`-48.9%`), wide `156->66` (`-57.7%`), armW `395->437`, judged `888->437/999`, `arm 81.70->84.43`, `leg 71.65->75.50`, `timing 55.97->61.32`, `total 71.21->76.31`; exact `m5 89.40–90.20s` 13/13 front-facing (`sho_dx +54.5..+57.2 px`, 0 reversals).
  - Aggregate across all `39` clips (`after_library_delta.json`): total flips `30,610 -> 16,378 (-46.5%)`, wide flips `4,636 -> 3,532 (-23.8%)`, `armW 13,729 -> 14,054`; zero multi-member corpus clips regressed on `armW`; 4 single-person tutorials (`clip-01`, `clip-02`, `clip-09`, `clip-03`) correctly have `total: null` & `coverage.sufficient: false`. Note that `reapply` alone (reusing old `RTMO-m` poses) still leaves wide flips high on noisy clips (`clip-70` `1628->1048` flips, `clip-54-30fps` `wide 235->297`), so remaining corpus clips should run full `rtmpose-l` video analysis on a fast workstation.
- **Motion library & generation delta (`38` unique clips, `kc-analyze motionlib` + `measure-generation.ts`):**
  - Library grew from `198 / 1,348` (G1 24c) and `206 / 1,598` (A9 38c) to **`212 moves / 1,729 snippets`** (`phrase2 752`, `phrase4 146`, `phrase8 115`, quality median `0.869`, 15.6 MB); previously 0-snippet `clip-70` (`98/19/1/8`), `clip-79` (`11/2/0/0`), and 9-snippet `clip-71` (`331/79/8/29`) now contribute.
  - `measure-generation.ts` (mean of 4 seeds, G1 24c -> Post-upgrade 38c):
    - Monotony whole: `29.4% -> 22.1%` (song A), `34.7% -> 22.2%` (song B); chorus monotony: `25.0% -> 20.8%` (song A), `32.1% -> 10.7%` (song B, `0.0%` on `kc-2026`).
    - Variety poses/8-count whole: `2.87 -> 3.26` (song A), `2.81 -> 3.33` (song B); chorus `3.04 -> 3.31` / `2.96 -> 3.50`.
    - **Honest regression & generation redesign takeaways:** selecting more dynamic multi-pose phrases pushed chorus snap `|error|` median `14.5 -> 22.3 ms` / p90 `61.2 -> 160.5 ms` (song A) and median `17.0 -> 26.2 ms` / p90 `95.9 -> 142.8 ms` (song B), with foot sliding `10.9% -> 14.6%` / `14.5% -> 15.4%`. `phrases_after.png` still contains occasional weak beats (`weakBeats`) inside dynamic 8-count phrases. Redesign next: (1) time-warp internal beat transitions inside multi-beat real phrases to align snaps onto target beat sub-windows rather than replaying source timing verbatim, (2) infill/filter `weakBeats` inside phrases, and (3) anchor stance feet across phrase boundaries.

## 2026-12-13 · orchestrator checkpoint (before context compaction)
- Process: one ticket at a time per agent; orchestrator reviews evidence (screenshots/numbers) before sending the next ticket. Running agents: **web-rebuild** (now: isValidClipId leading-dash fix → **W6** run analysis from the web), **analyzer** (now: roleExempt-as-suggestion → **A4** recall). Next analyzer order: A5 → A8 → A6 → A7. Next web after W6: W9 role-exempt confirmation UI, then W4/W5 re-base on real snippets, W7, W8. Then D1 README.
- Accepted so far: A1, A2 (+robust_bpm fix 848e384), A3; W1, W3, W3b, W3c (W2/W4/W5 provisional).
- User decisions (2026-12-13): generation must use **real human coordinates** shown at least as readable 2D silhouettes (3D dropped); small tickets, thorough even if slow; docs kept easy in Obsidian (vault restructured to `00 시작하기 / 10 응원단 기초 / 20 영상 평가 (Eval) / 30 안무 생성 (Gen) / 90 지난 버전 보관`, backup `KC-local/backups/kc-vault-261213-0241.zip`).
- Open asks to user: review snippets in `/create/library` (18% curated); try F1 once W6 lands. Nothing pushed yet (~60 local commits) — do a full diff review + tests before pushing.

## 2026-12-13 · D3 · web-rebuild agent — English-first README
- **Change:** `README.md` is now English (centred mark, tagline, static badges, hero = synthetic-demo screenshot, Why / What it does, 2-column feature grid with six committed screenshots, three mermaid diagrams with shared `classDef` colours and short labels, quick start, "Results so far" table with LOG sources, Limitations, Project status table, Data and privacy, layout + data formats, licenses, citation, acknowledgements, collapsed Korean summary). The previous Korean README moved to `README.ko.md` (header, status line, test counts, library numbers, generation row and limit refreshed to the G1 state). New asset: `docs/screenshots/readme-practice-card.png` (top 800 px crop of the existing practice-card capture, no new capture).
- **Claims re-checked against this LOG** (not carried over blindly): tests re-run now (Node 261, pytest 138), corpus/library (A7, A7b: 24 clips = 19 performances + 5 tutorials, 198 moves / 1348 snippets, phrase8 98 / phrase4 121), generator row from G1 (monotonous 56-65 % -> 29-35 %, variety 2.4 -> 2.8-2.9), others unchanged from A1/A2/A4/A5/W8/W8b. Licenses from installed metadata as in D1; repo URLs for rtmlib / beat_this / supervision read from package metadata (trackers URL not in its metadata: roboflow/trackers). Citation block is a `@software` entry for the repository, no paper. Removed one unverified phrase from the first draft ("no network calls of its own") and narrowed "audited history" to "every new commit before the latest push".
- **Rendering check:** marked + github-markdown-css + mermaid in headless Chromium, light and dark (scratchpad, not in the repo): 3/3 mermaid diagrams render, all images load, no console errors; README.ko.md also renders. This is a GitHub-like approximation, not GitHub itself; `valign` on table cells, `<details>`, badge images (shields.io, need network) and the anchor links still have to be looked at after the push.
- **Not done / honest:** screenshots are Korean UI (captions explain them); the feature grid images are small at half width; test badge is static text and will go stale; `docs/roadmap.md` etc. from before v3 are still not mentioned or cleaned.

## 2026-12-13 · G1 · web-rebuild agent — generation metrics re-measured on the 24-clip library
- **What:** `packages/kc-gen/scripts/measure-generation.ts` (committed, re-runnable; reads `$KC_MEDIA_ROOT` default `~/Desktop/KC-local`; prints numbers only, no clip data). Same protocol as W4/W5: song A + song B, 8 dancers, 칼군무 (spread 0.1), no audio decode (analyzer sections -> `fallbackBlockEnergy`), raw library, level moves off, snap/foot slide on dancers 0/4/7 (W4/W5 used 0/3/7), seeds kc-2026 + kc-a/kc-b/kc-c. New pure metric `measureVariety` (distinct poses per 8-count, monotonous 8-count = one pose on >= 6 of 8 counts, distinct sequences, adjacent identical sequences), unit-tested. Reproduce: `node --experimental-strip-types packages/kc-gen/scripts/measure-generation.ts [--clips a,b,..] [--monotony-weight 0] [--json out.json]`.
- **Libraries measured:** `9 clips` = the current library filtered to the nine W4/W5 clips (661 snippets, same classifier as today: reproduces the LOG's old snap numbers exactly, song A 14.5/29.5 ms n=39, song B 14.5/78 ms n=55); `24 clips` = A7b rebuild with tutorial phrases (198 moves, 1348 snippets, phrase8 98, phrase4 121). The A7 library before tutorials gave the same picture (monotonous 66%/67%, variety 2.3-2.4).
- **Finding 1 (no generator change):** a bigger library did not fix monotony. Real-phrase cells, distinct phrases per song (11-12, capped by the 17-18 8-counts), back-to-back repeats (0) are unchanged. 56-67% (mean of 4 seeds) of the 8-counts were >= 6 beats of one pose ("T 자세×7 -> 기본 자세"), variety 2.4 poses per 8-count. Cause: the planner scored phrases only by quality / arm changes / repeats; 26 of the 54 usable 8-count phrases are held poses.
- **Change (separate commit 6c2bd7a):** `monotonyPenalty` in `slotScore` (0 at <= half the beats on one pose, up to 0.3 at all, scaled 0.5-1 by section energy). `PlanOptions.monotonyPenalty` (0 = old casting). Weight picked by sweeping 0 / 0.3 / 0.6 / 1.0: 0.6 removes chorus monotony but snap p90 ~150 ms and foot sliding 17-19%, so 0.3 was kept.
- **Result, mean of 4 seeds (kc-2026 first / mean); before = weight 0, after = default 0.3, both on the 24-clip library; 9-clip column = old library, weight 0:**

| metric | song A 9c | song A 24c before | song A 24c after | song B 9c | song B 24c before | song B 24c after |
|---|---|---|---|---|---|---|
| real-phrase cells chorus / whole | 100 / 95.6% | 100 / 95.6% | 100 / 95.6% | 100 / 97.0% | 100 / 97.0% | 100 / 97.0% |
| distinct phrases (snippets) | 12.0 | 12.0 | 12.0 | 11.2 | 11.2 | 11.0 |
| distinct moves | 9.0 | 9.2 | 8.8 | 8.8 | 8.0 | 9.2 |
| monotonous 8-counts, whole | 55.9% | 64.7% | 29.4% | 62.5% | 63.9% | 34.7% |
| monotonous 8-counts, chorus | 58.3% | 60.4% | 25.0% | 62.5% | 58.9% | 32.1% |
| variety, poses / 8-count (whole) | 2.41 | 2.41 | 2.87 | 2.40 | 2.50 | 2.81 |
| variety, chorus | 2.42 | 2.48 | 3.04 | 2.52 | 2.55 | 2.96 |
| back-to-back repeats | 0 | 0 | 0 | 0 | 0 | 0 |
| snap \|err\| median / p90 ms (chorus) | 14.5 / 35.5 | 14.5 / 69.0 | 14.5 / 61.2 | 14.5 / 67.5 | 15.5 / 70.5 | 17.0 / 95.9 |
| foot slide mean m/s / sliding share | 0.106 / 9.3% | 0.11 / 11.0% | 0.11 / 10.9% | 0.113 / 10.5% | 0.11 / 11.6% | 0.13 / 14.5% |

- **Honest limits:** snap p90 rests on ~45-70 snaps per run, so song A 69 -> 61 and song B 70 -> 96 ms are inside the seed noise; the song A rise of p90 (35 -> 69 ms) and of the sliding share from 9 to 24 clips comes with the new snippets, not the penalty (weight 0 already shows it). Foot slide for song B rose 0.11 -> 0.13 m/s with the penalty (varied phrases move more). Monotony drops to ~30% but not to 0: intro/outro/verse bars still take held poses by design, and the 8-count pool is small (54 non-level phrases). The strip still shows "허리 손×7 -> 오른팔 펀치" in the intro. Variety is counted on the base pose line (no mirror/canon variants) and says nothing about how good a pose sequence looks. Distinct phrases per song is bounded by bar count, not library size, so it cannot show library growth. Nothing here is a user study. The tutorial library arrives with the A7b rebuild: re-run the script after each rebuild.
- **Screenshots (UI + silhouettes only, video hidden):** `docs/screenshots/g1-strip-intro.png`, `g1-strip-chorus.png` (bars 6-10 all varied), `g1-create-page.png`.
- **Verified:** `npm test` 261/261 (259 + measureVariety + monotony tests), `npm run typecheck`, `npm run build` OK, `uv run pytest` 135 passed.

## 2026-12-13 · W11b · web-rebuild agent — W11 open items
- **Scope:** the open/partial frictions of W11 (#8, #10, #23-#29). Same method as W11 (one developer, Chromium 1440 and 390 px; not a usability test). Screenshots `docs/screenshots/w11b-NN-*-{before,after}.png` (video and thumbnails hidden). "Before" files exist only where W11 had already captured the old state (create phone, practice phone, reference card); the others are described, not pictured.
- **Status of the W11 list:**
  - #8 fixed - `cardSubtitle()` (UI-side, 2 tests) drops a school text that is the title itself (w11b-08).
  - #10 fixed - the "-%" placeholder is now "아직 없음" (w11b-06).
  - #23 fixed - `GET /api/motion-library` answers 200 `{status:"missing", reason, command}`; `/create` and `/create/library` read that (no 404 in the console, checked on an empty root).
  - #24 fixed - the number-check card shows the 5 spans with the highest (1 - minConfidence) x duration, grouped by member, rest behind "나머지 N곳 더 보기" (`prioritizeIdSpans`, `groupIdSpansByMember`, 1 test; w11b-04). Decided spans give up their top slot. The priority formula is my choice, not from the analyzer.
  - #25 fixed - one legend line under the timeline header + tooltip: "구간 A·B·C = 소리 크기가 비슷한 부분끼리 묶은 이름", "★ = 가장 잘 맞은 8카운트" (kept honest: audio.py groups by loudness, no verse/chorus claim; w11b-05). "BEST 8카운트" label is now "가장 잘 맞은 8카운트". BPM itself is still not explained in the player (deferred: the number is standard for the club audience; low value).
  - #26 fixed - the cause was not padding: with one frame the 2-column wrapper put the pair in half a column (75x88 px canvases). Now 156x184 on 390 px, aspect 0.85 so the canvas is not square-padded (w11b-02).
  - #27 fixed - `/analyze` shows a picker, most recently analysed first (file mtime of `analysis.json`; the demo only when nothing else exists; w11b-07).
  - #28 fixed - below 1024 px `/create` is view-only: playback, 8-count cards (no edit buttons), the two downloads; song upload, member count, difficulty, looseness, seed, inspector, timeline editing and the 1-count shift are hidden with one line "폰에서는 보기 전용이에요…" (w11b-01). Edits stay possible on a big screen. Not tried on a real phone.
  - #29 fixed (walked it myself end to end: pick clip -> offset -> mode switch -> practice card -> back). Friction found and fixed: (a) the comparison was lost on reload and on "← 분석 화면" from the practice card -> the player keeps `ref/refShift/refMirror/refMode` in the address bar and the practice card's back link carries them; (b) the offset read "106카운트 뒤" -> "8카운트 13개 + 2카운트 뒤"; (c) "만든 안무 파일 열기" and "기준 없애기" wrapped; (d) jargon "κ", "(자동 +106 +8)", "기준과 다른 반박자" -> plain wording, kappa moved to a tooltip; (e) "그룹 63.1" -> "그룹 기준 63.1"; (f) a dev-only bug: React StrictMode's second effect run dropped the `refShift` of a deep link. Not done with an actual junior.
  - #30 still unknown (first-run model download untested here).
- **Also found while screenshotting:** the practice-card header squeezed the member name into a one-letter column on 390 px; fixed (score block wraps to its own row).
- **Checks:** `npm test` 259/259, typecheck, `next build` pass; analyzer untouched.

## 2026-12-13 · W11 · web-rebuild agent — first-time junior walk-through + phone
- **How:** one pass through library -> upload -> wait -> player -> number/role/floor -> practice card -> create -> reference compare with (a) an empty `KC_MEDIA_ROOT`, a 12 s clip uploaded through the page (analysed in 36 s, no console errors), and (b) the real library; phone = Chromium at 390x844 with touch emulation. I did this alone as the developer, not with a real first-time user: the list below is my reading of the screens, not usability-test findings. Screenshots hide `<video>` and thumbnails; before/after files are `docs/screenshots/w11-NN-*-{before,after}.png`.
- **Friction list (30; status = fixed / partial / open):**
  1. fixed - Empty library told a junior to run `uv run kc-analyze ...` and pointed at `~/Desktop/KC-local/library/` and a GitHub doc (w11-01). Now three plain steps; the terminal route sits in a closed `<details>`.
  2. fixed - No orientation for newcomers. Added the dismissible 4-step "처음이에요?" guide (remembered in localStorage, re-openable).
  3. fixed - Upload form showed "영상 ID" and "이미 컴퓨터에 있는 영상 (KC-local/corpus)" with an empty dropdown. The dropdown only appears when the folder has videos; the id became "저장 이름" under "고급".
  4. fixed - Disabled "분석 시작" looked like a broken button with no reason. Now greyed, with "먼저 위에서 영상을 고르세요."
  5. fixed - Running job printed the raw log line `[stage] model-load RTMO-m` and a monospace id (w11-02). Removed; the stage row already says where it is.
  6. fixed - Finished job gave no next step. Added one line ("열어서 재생 -> 번호 고치기 -> 연습 카드").
  7. fixed - On a used install 12 old "판정 다시 계산" jobs sat above the videos. `visibleJobs()` hides finished internal jobs, finished video jobs after 30 min (failures 6 h) and caps finished ones at 4 (2 tests).
  8. partial - Library card repeated the title as its subtitle; fixed when a song name exists, still repeats for clips whose stored school equals the raw title (data, not UI).
  9. fixed - 20 videos, no search. Search box from 8 videos.
  10. partial - Player pill said "판정 대기 중" / "판정 제외" and the team card "-%" before playback. Pill now "재생하면 점수가 나와요" / "이 순간은 점수 없음", card says "재생 전"; the "-%" placeholder itself stays.
  11. fixed - Player jargon: 스켈레톤, 바닥 효과, 사람 지정, 메트로놈, 0.5x, PERFECT/GREAT/GOOD/MISS only in English. Renamed (관절 선, 사람 번호 고치기, 박자 소리, 0.5배속), tooltips on every toggle and on 코치/상세 모드, Korean grade names next to the English ones (w11-07).
  12. fixed - "ID 확인 필요", "두 사람의 ID가" -> "번호".
  13. fixed - The practice card was reachable only through the member drawer, and coach mode had no member list at all. Header chip "연습 카드" scrolls to the list; every member row has a "연습 카드" link in both modes (w11-08).
  14. fixed - "바닥 맞추기" was a 17 px text link with no explanation. Now a chip "바닥 맞추기 (대형 점수용)" with a tooltip.
  15. fixed - Reference card said to use `/create` 's "기준 안무 JSON". Reworded to the actual button.
  16. fixed - Create with no motion library showed `node --experimental-strip-types packages/kc-gen/scripts/...` (w11-03). New button "동작 라이브러리 만들기" (`POST /api/motion-library/make`, runs the same script, refuses to overwrite an existing library, says what is missing when no clip is usable); same on the review page. Command kept under "개발자용". Also fixed the script crashing when `library/` does not exist.
  17. fixed - Create toolbar: "시드", "8카운트표", "기준 안무" unclear -> "안무 번호", "8카운트표 받기", "기준 안무 파일 받기" with tooltips.
  18. fixed - Create with no song showed "타임라인 준비 중…" / "박자를 불러오는 중…" forever. Now says to upload a song.
  19. fixed - Phone: top nav wrapped to three lines (w11-06). Compact nav.
  20. fixed - Phone: the player kept a fixed-height two-column layout; cards were cut off and overlapped (w11-04). Single column below `lg`: video, controls, timeline, cards.
  21. fixed - Touch targets were 24-32 px. `pointer: coarse` makes buttons/chips >= 40 px; practice-card buttons 44 px.
  22. fixed - Phone practice card: "다른 멤버들의 대표 동작" captions overlapped in the 3-up timing view and "반복 재생" wrapped (w11-05).
  23. open - `/create` logs two 404s in the console when the library is missing (the API answers 404 on purpose).
  24. open - Opening a clip with many id-uncertain spans lists all of them at the top of the side panel before the team score (28 on clip-66). Needs a decision on collapsing.
  25. open - Timeline section names ("구간 A/B/C", "BEST 8카운트") and "BPM" are still unexplained.
  26. partial - Phone practice card silhouettes are small (~65 px wide each, side by side); readable, not generous.
  27. open - `/analyze` silently opens the first library entry (the demo on an empty library, whose card shows placeholders).
  28. open - Phone create page stacks six toolbar rows; usable read-only, not designed for editing on a phone.
  29. open - Reference compare walk-through only re-read the wording; not exercised end-to-end with a junior.
  30. unknown - First-run model download on a machine with no cache was not tested (analysis ran because the models were already on this computer).
- **Phone / LAN:** library, player (stacked) and practice card (loop video + silhouettes, "카톡용 글 복사", print) fit 390 px with no horizontal overflow in Chromium emulation; Safari/iOS and a real phone were not tried. `npm run dev -- --hostname 0.0.0.0` works (the later `--hostname` wins; the LAN address answered 200) and README now says plainly that it exposes all local videos and the upload/edit endpoints to that network with no login. Default stays 127.0.0.1.
- **Checks:** `npm test` 256/256, typecheck, `next build` pass; analyzer untouched.

## 2026-12-13 · W10 · web-rebuild agent — per-member practice card
- **Small cleanup first:** `d115f73` removed dead v2 `parseCvTrackImport` / `CvOverlay*`, `RehearsalSession`, `parseSession` and their tests (npm test 245 -> 240); `939dcb4` deleted unlinked `docs/beyond-syncup-diagram.png` (kept `mark.svg`) and ticked W2 as superseded by the W4/W5 re-base.
- **What:** `/analyze/<clip>/member/<id>` (link from the member drawer; `?ref=<clip>&refShift&refMirror` carries an active library reference). Pure logic in `lib/analysis/practice.ts`, silhouette sources in `lib/analysis/figure.ts`, UI in `components/practice/`. kc-eval windows now say which reference members were the target (`refMembers`, `partners`; `e933da9`).
- **Ranking (proposal, not tuned to outcomes):** per category (left/right arm, left/right leg, timing) frequency = flagged / judged windows, severity = mean lost points on flagged windows; both arms/legs merge into one issue when their flagged windows overlap (Jaccard >= 0.5) or share the worst bar. Legs are weighted 0.5 because camera angle makes leg angles less reliable (without it, legs filled the top 3 for most members: 61 % of m1's windows on clip-36). Needs judged >= 8 and flagged >= 3. Worst 8-count = bar with most lost points -> loop segment and figure moment. Direction words (높아요/낮아요, 늦게/빨리) only when >= 70 % of >= 3 signed events agree (arms only when the model has signed errors); otherwise neutral ("모양이 달라요"), or "이 구간에서는 ..." when only the worst 8-count is one-sided.
- **Card contents:** top 3 issues (where, what, size, how often, tip, caveat), loop at 0.5x/0.75x/1x with the member boxed and everyone else dimmed (local video, not printed), member vs medoid of the other members (or reference slot partner / consensus medoid) with the problem limb in colour; timing issues show three silhouettes (-0.13 s, 0, +0.13 s). 잘한 점 (best untouched part or best 8-count), first-half vs second-half trend per part, honest notes (id-uncertain spans, 15 fps resolution, leg camera caveat, team-wide timing bias).
- **Export:** `@media print` (A4, white paper, no nav/buttons/video, issues not split across pages) via browser print -> PDF; "카톡용 글 복사" copies the plain text. Silhouettes are drawn from keypoints only, so exports contain no faces.
- **Checked against the timeline (script, not by eye alone):** for each issue the bar's per-half-beat grades of the member vs the share flagged in all other bars, plus an independent limb-angle distance of the member to the others' medoid at the flagged windows vs the member's best 8-count.
  - clip-36 m1: timing 3마디 flagged 40 % vs 5 % elsewhere (stop points median -0.09 s, i.e. early); leg 18마디 100 % vs 54 %, geometry 50 deg vs 15 deg; arm rArm 1마디 5~8카운트 100 % vs 4 %, 25 deg vs 11 deg. m4: leg 19마디 100 % vs 73 % (77 deg vs 2 deg), timing 3마디 38 % vs 9 % (stop points -0.13 s), lArm 3마디 23 % vs 4 % (27 deg vs 6 deg).
  - clip-66 m2: arm 13마디 100 % vs 21 % (53 deg vs 14 deg), timing 2마디 29 % vs 6 % (stop points +0.11 s late, matching "늦게"), leg 4마디 87 % vs 32 % (44 deg vs 3 deg). m4: timing 31마디 29 % vs 8 %, leg 4마디 93 % vs 32 %.
  - Did not match: clip-66 m4 rArm 27마디 is flagged 47 % vs 7 %, but the member's distance to the all-others medoid is only 15 deg (control 30 deg). That bar is mostly `level` windows where the judged group differs from the all-members medoid, and the sign flips across windows (neutral wording is used). Treat as a limit of the group-mode silhouette, not a confirmed error.
- **Visual:** screenshots (video hidden, silhouettes only): `docs/screenshots/v3-practice-card-screen-clip-36-m1.png`, `v3-practice-card-print-clip-66-m2.png`, `v3-practice-card-print-clip-36-m4.png` (print media emulation). I did not check the loop video against a real browser session with sound; the loop was only exercised headless (no console errors).
- **KakaoTalk sample (clip-36, member 4, group basis):**
```
[연습 카드] 4번
기준: 같은 영상의 다른 멤버들
종합 51점 (팔 78 · 다리 43 · 박자 61)
잘한 점: 가장 잘 맞은 구간은 1마디(99점)예요.

이번에 연습할 것
1. 양다리 각도가 다른 멤버들과 달라요 - 19마디 1~8카운트
   발 간격과 무릎 굽힘을 영상으로 비교해 보세요. (18·21·29마디에서도)
   ※ 다리 각도는 카메라 위치의 영향이 커서 참고로만 봐 주세요.
2. 이 구간에서는 동작이 박자보다 빨리 멈춰요 - 3마디 1~8카운트 (약 0.13초)
   박을 한 번 더 듣고, 박에 딱 맞춰 멈춰 보세요. (2·28·35마디에서도)
3. 왼팔이 다른 멤버들보다 낮아요 - 3마디 1~3카운트 (약 42°)
   왼팔을 끝까지 올려서 한 번 멈춰 보세요. 멈추는 순간 팔 높이를 다른 멤버들 쪽에 맞추는 게 목표예요. (4·7·22마디에서도)

흐름: 팔 나아짐 · 다리 비슷 · 박자 비슷

※ 자동 분석이라 틀릴 수 있어요. 영상과 같이 확인해 주세요.
```
- **Gaps:** group mode gives the angle difference only for the worse limb of a window (the window stores one arm/leg error); canon/wave windows are not drawn as figures; reference by URL works for library clips only (exported reference files cannot be passed); thresholds for trends (+-5 points, >= 12 values) and ranking weights are judgement calls, not validated with the club. `npm test` 254/254, typecheck and `next build` pass.

## 2026-12-13 · D2 · web-rebuild agent — legacy cleanup
- **Removed (restore from git history, last commit containing them: `4bee883`):** `services/cv-extractor` (v2 YOLO-Pose / MediaPipe prototype; its `uv.lock` pulled `ultralytics`, AGPL-3.0) and `services/audio-analyzer` (v2 librosa CLI) in `ab656fb`; `docs/roadmap.md`, `docs/architecture.svg`, `docs/studio-preview.png`, `docs/studio-coaching.png`, `docs/hero-cheer-studio.png` in `5982048` (restore with `git checkout 4bee883 -- <path>`). Local `.venv`/`__pycache__` of the two services were deleted too (regenerable, untracked).
- Before removing: `git grep` over the whole repo (root/workspace `package.json` scripts, `apps`, `packages`, tests, docs, AGENTS.md; no CI config exists) found only prose references (README, AGENTS, analyzer README, kc-gen / shared-domain READMEs, the removed docs); no code in `apps/`, `packages/` or `services/analyzer` imports from them. README "v3 이전 자료" note and the licence rows for ultralytics / mediapipe dropped.
- Kept on purpose, not in the ticket: `docs/mark.svg` (logo) and `docs/beyond-syncup-diagram.png` (concept illustration, no v2 UI; not linked from anywhere now). `shared-domain` still exports the v2-era `parseCvTrackImport` and `RehearsalSession`/`parseSession`; only tests use them, now documented as such in its README (removing them is a separate decision).
- `2f2fecc` READMEs refreshed against the code: `packages/kc-gen` (removed the "Planned 3-stage pipeline", "Not implemented: multi-beat phrases / real-keypoint export" and Hungarian / stamina / LLM claims; now lists song grid, phrase-first casting, realization, metrics, exports and what is still not implemented), `packages/kc-eval` (reference comparison used by the studio vs label-level evaluators tested on synthetic data only), `packages/shared-domain` (v3 contracts and parsers first), `services/analyzer` (test count 40 -> 126, weight sizes read from the cache: RTMO m 89 MB / l 176 MB, `idConfidence` in the diagram, legacy note removed). Weight and checkpoint licences are still unstated by the packages.
- Verified after the removal: `npm test` 245/245, analyzer `pytest` 126 passed, `npm run typecheck` and `npm run build` clean; `git grep -n "cv-extractor\|audio-analyzer\|ultralytics"` outside this LOG finds nothing.

## 2026-12-13 · D1 · web-rebuild agent — README rewrite
- `752547b` AGENTS.md "Repository Layout" now lists what exists (Next.js 16 / React 19 / Tailwind 4 / Canvas 2D without Three.js, kc-eval `reference/`, analyzer = RTMO + ByteTrack + Beat This!, legacy cv-extractor / audio-analyzer marked superseded). `500591c` README.md rewritten (Korean main, English section at the end; `README.ko.md` removed): what/why, quick start, mermaid diagrams (system, analyzer pipeline, generation pipeline), feature table with committed screenshots only (synthetic demo, generation page with silhouettes, w8 reference shot with the video hidden), data-contract table, verified numbers with their LOG entry, limits, licenses.
- Checks: all three mermaid blocks render with `@mermaid-js/mermaid-cli` (Playwright Chromium; run in the scratchpad, not added to the repo); every number in the README table was re-read from this LOG (A1+A2, A4, A5, A8/A8b, W4/W5, W8/W8b) and the test counts were re-run (`npm test` 245, analyzer `pytest` 126). Licenses were read from the installed package metadata (rtmlib Apache-2.0, beat-this MIT, trackers Apache-2.0, supervision MIT, onnxruntime MIT, torch / numpy composite, Next / React / Tailwind MIT, Pretendard OFL-1.1, legacy `ultralytics` AGPL-3.0, `mediapipe` Apache-2.0).
- Not verifiable from the packages and stated as "check before commercial use": the license of the RTMO weights (OpenMMLab mmpose release, body7) and of the Beat This! `final0` checkpoint. Stale material left in place and flagged in the README: `docs/roadmap.md`, `docs/architecture.svg`, `docs/studio-*.png`, `docs/hero-cheer-studio.png` (pre-v3); `packages/*/README.md` still describe earlier states (e.g. kc-gen's "Not implemented: multi-beat phrases" is outdated). The README was not rendered on GitHub itself (nothing is pushed); anchors follow GitHub's slug rules but were not clicked.

## 2026-12-13 · W8b · web-rebuild agent — self-reference noise floor
- Diagnosis first (reference = the clip itself, clip-36, 610 compared half-beats, 1807 member-windows; script not committed). Baseline: 141/610 windows differ (23.1 %), 21.0 % of member-windows flagged, of which legs-only 19.6 % and any arm only 1.4 %; leg MISS 11.7 % of leg cells, arm MISS 2.8 %; leg error median 5.7 / p90 21.7 deg (MISS threshold 20).
  - (a) individual vs reference *consensus*: this is the whole effect. Same member as target (slot by id): 0/610 windows differ, 0.1 % flagged. In consensus mode 77 % of the windows use the consensus; real dancers' legs stray from the group mean by more than the 7/12/20 deg bands (stance width, perspective), arms (choreographed) hardly do.
  - (b) hold-detection mismatch: zero in a self-reference by construction (the hold gate uses the clip member's own speed, same data); cannot be measured here, only matters for cross-clip references where the reference moves while the clip holds. Not changed.
  - (c) leg threshold noise: real but it is (a) seen through the threshold: legs gated to calm ankles only (< 1 torso/s) changed little (member-windows flagged 15.4 % without allowance, 4.5 % with allowance vs 5.7 % without the gate) and was dropped.
  - (d) 15 fps quantization: reference resampled half a frame later (33 ms), same member as target: 0 windows differ, 0.4 % member-windows flagged; negligible.
- Fix (structural, no threshold touched): consensus targets carry the reference members' own median stray from their consensus per column, and **legs** are graded beyond it ("the reference group is not perfectly unison itself"); arms keep the strict comparison. `allowance: 'none' | 'legs' | 'all'` (default legs), `target: 'slot'` / `partner: 'id'` kept as options for same-performance references.
- Before / after, self-reference: windows differing **23.1 % -> 2.0 %**; member-windows flagged 21.0 % -> 5.7 % (legs-only 19.6 % -> 4.3 %, arm 1.4 % unchanged); leg MISS 11.7 % -> 2.4 %; leg points 78.3 -> 95.4, arm 85.3 unchanged, timing 99.9 unchanged. Allowing the spread on arms as well would give 1.1 % but cuts the injected arm detection from 76 % to 47 %, so it is not used.
- Injected-edit check on the real clip unchanged: left arm MISS inside the edited bars 2 % -> 76 % (same as before), outside 2 %, right arm 0 %, left leg 2 % unchanged; "왼팔 높이 +36° / 각도 52° / +21° / 42°" rows identical; one-count-late bars still report "1박 빠름" in bars 22-24 and the spurious leg rows ("오른다리 23° 다름") are gone; shortening the reference list by 8 still finds delta -8. Other candidates (different choreography): windows differing 72 % / 59 % / 73 % / 75 % (was 82 / 65 / 76 / 80), group-mode flag agreement 56 / 64 / 49 / 64 %.
- Tests 244 -> 245 (legs allowance: dancers with different stances are not flagged, a really off leg is, arms unchanged, same-member target exact). Not done / honest: the allowance depends on the reference being a group; a single-dancer or perfectly unison generated reference has no spread, so legs there are graded strictly (the self numbers do not cover that case); legs are still the least reliable column and cross-clip leg noise is not measurable without a same-choreography reference.

## 2026-12-13 · W8 + W4/W5 follow-ups · web-rebuild agent — reference comparison in /analyze
- Pre-step (own commits): `b6074a5` /create right-panel 8-count grid and timeline 상체/하체 rows show the phrase's real per-beat labels, keypoint thumbnails (`FrameGlyph`) and legs for phrase bars; editing a count of a phrase bar bakes the shown poses and converts the bar to 직접 편집 (banner, ruler chip, "실제 구절로" revert, full regenerate keeps it). `25a0ade` + `85283fb` reference JSON export now carries the realized *real* keypoints (15 fps, projected like the old rig); note the real library has the person's left shoulder (kp5) at image-right, the old synthetic export was left/right swapped relative to analysed clips.
- W8 layers: `63cca70`, `2805359` `@kc/eval/reference` (pure TS, `series.ts` / `align.ts` / `compare.ts`), `f949237` wiring (`@kc/eval` dependency, transpilePackages), `f4dc74f` `useReference` hook + pill text + same-song hint, `3e8b114` UI (기준 안무와 비교 card, 그룹 기준 / 기준 안무 switch, timeline "기준과 다름" lane, per-8-count differences). No analyzer change needed; nothing is written to `analysis.json` (reference mode is computed in the browser, ~0.4 s).
- Method (implemented, thresholds are the analyzer's, nothing tuned on outcomes): image-plane limb angles with the analyzer's smoothing / yaw normalisation / hold gating (wrist < 1 torso/s) / +-1 frame tolerance; alignment by whole counts (`clip count k <-> reference count k + delta`), delta = automatic estimate (share of 8-count blocks in which >= 6 of 8 settled poses agree within 25 deg) + manual counts; the estimate reports its block-hit share next to the chance level (90th percentile over all shifts) and is marked "같은 안무로 보기 어려워요" unless clearly above chance. Target per window: consensus of the reference members when most of them do the same plain move, else the reference member in the same slot of the line (keeps mirror / canon / alternating routines meaningful). Errors graded with the clip's thresholds; signed elevation error of the worst arm/leg (negative = lower than the reference); timing = clip stop points vs the reference's nearest stop of the same limb (stops detected by a TS port of `detect_stops` on both, so generated exports work without analyzer stops), constant latency removed only with >= 30 stops and < 0.12 s. Per 8-count summary: median signed arm elevation / leg error with MISS share, count shift (best of -3..+3 counts when it beats the aligned one by >= 35 % and >= 10 deg -> "N박 빠름/늦음"), timing median. Pill/mode: "그룹 기준" vs "기준 안무"; `?ref=<clipId>&refShift=<n>&refMode=group` deep links.
- ✔ clip-36 (4 members, 611 half-beat windows, 535 judged in group mode; group total 57.9, arm 72.6, leg 54.5, timing 59.1). Honest first finding: **no real clip in the library shares its choreography** (the other song A clips are other schools' versions): auto-alignment is below the confidence bar for clip-54 (block-hit 9 %, chance 4 %), clip-66 (17 %, only 124 windows overlap), clip-32 (8 %) and for the generated song A export (14 %, 270 windows overlap). Compared anyway, as designed:

  | reference | delta | windows differing | ref total/arm/leg/timing | same flag as group mode |
  |---|---|---|---|---|
  | itself (sanity, includes the member) | 0, block-hit 79 % | 141/610 (23 %) | 83.8 / 85.3 / 78.3 / 99.9 | 72 % of 1807 member-windows, kappa 0.39 |
  | clip-54 (stage, song A) | +17 | 503/610 (82 %) | 30.3 / 14.8 / 33.9 / 54.6 | 53 %, kappa 0.14 (1735) |
  | clip-66 (outdoor, song A) | +204 | 81/124 (65 %) | 41.2 / 35.2 / 43.9 / 58.1 | 63 %, kappa 0.27 (326) |
  | clip-32 (outdoor, song A) | +245 | 281/368 (76 %) | 19.4 / 15.2 / 19.9 / 36.5 | 49 %, kappa 0.08 (851) |
  | generated song A export | -58 | 215/270 (80 %) | 39.0 / 30.9 / 42.7 / 38.4 | 64 %, kappa 0.30 (752) |

  Reading: against a different choreography almost everything differs, as it should; the two modes agree weakly (kappa 0.1-0.3) because they measure different things (distance to the teammates vs to a reference). The self row is the noise floor: even the clip's own consensus flags 23 % of windows (mostly legs, ~14 % of leg cells MISS at the 20 deg threshold, and members who do not move in unison).
- Controlled check on the real clip (ground truth known; reference = the clip with an edit; scripts not committed): rotating the COCO-left arm by 45 deg in bars 11-14 of the reference: left-arm MISS share inside those bars 2 % -> 76 %, outside 2 %, right arm (control) 0 %, left leg unchanged 14 %; bar rows say "왼팔 높이 +36° (더 높음)" / "왼팔 각도 52° 다름". Reference doing bars 21-24 one count later: bars 22, 23 and 24 report "1박 빠름" (bar 21, the first edited one, shows the differences but no count shift because the move starts at the bar boundary), bar 25 stays clean; windows differing 77 % inside vs 23 % outside. Reference count list shortened by 8 counts: auto delta = -8 (found), manual +8 brings it back to 0 and a deliberately wrong shift drops the score to 28.
- Tests: 229 -> 244 (kc-eval 13: angle maths, stops, count map, alignment found / not confident for another choreography, near-perfect self score, injected arm error only on that arm and bars, signed error both ways, one-count-late, wrong manual shift, 0.125 s delayed bars, role-exempt, flag agreement; studio-web 2 for the same-song hint). `tsc`, `npm run typecheck`, `npm run build` pass. Screenshots (video hidden, silhouettes + UI only): `w8-reference-injected-arm.png`, `w8-reference-card-other-choreography.png`, `w8-reference-card-count-shift.png`.
- Not done / honest: (1) no real same-choreography reference exists yet, so the real-data evidence is the injection check plus the different-choreography rows; a real 정모션 clip of the same routine is what would give a true agreement number. (2) 15 fps limits timing precision (one frame = 67 ms vs the 30 ms PERFECT band); a constant offset is absorbed as latency by design. (3) Alignment is whole counts only and assumes the same tempo grid per count (linear time map between beats); a different arrangement or a cut song needs the manual offset. (4) The comparison uses the clip's group-mode windows (formation score and route-only transition windows are kept from group mode); id-uncertain members are not re-weighted. (5) Mirror-image reference (filmed from the other side) is a checkbox, not tested on real data. (6) Leg grading against a reference is noisy at the analyzer's 7/12/20 deg thresholds (14 % MISS floor); arm and timing are the trustworthy columns. (7) Runs on the main thread (~0.4 s per shift); a worker would be nicer for long clips.

## 2026-12-14 · A9/A10 · analyzer agent — paused at user request

- A9 was already complete before the pause (14 clips analysed, library 206 moves / 1598 snippets; see the entry below). To resume or re-run with new settings: the 12 picked ids are clip-59, clip-76, clip-78, clip-80, clip-71, clip-74, clip-77, clip-75, clip-72, clip-73, clip-37, clip-79 (plus the user's clip-69, clip-70); they are in `~/Desktop/KC-local/corpus/manifest.json`; reject reasons are in the A9 entry. No partial downloads are left in `corpus/`.
- A10 (fast-motion joint accuracy) was not started: no code, no experiments, no ground truth. Suspects as relayed: 15 fps sampling, savgol w7, RTMO-m bottom-up at full frame, motion blur. No WIP code exists; the working tree was clean. pytest: 162 passed.
- A `kc-analyze video ... clip-54 --force` run (pid 52113) was already running when the pause arrived; it was not started by this agent, so I left it alone.

## 2026-12-14 · A9 · analyzer agent — corpus v2 (frontal action songs): 14 clips added, library rebuilt

- **Added (14 clips, all `kind: performance`, 1080p cap, audio kept, 0 analysis failures):** the user's clip-69 and clip-70 plus 12 picked from 46 screened candidates (6-frame contact sheets at 360p, hand-judged, local only). Kept: clip-59, clip-76, clip-78, clip-80 (one club's stage, fixed frontal), clip-71, clip-74 (one club: gym / outdoor night), clip-77 (stage), clip-75 (street), clip-72 (outdoor stage), clip-73 (sports field), clip-37 (outdoor, 5 dancers), clip-79 (weak: overlapping dancers, audience heads, 720p).
- **Rejected (reason):** clip-85, clip-86 (edited / multicam zoom), clip-87 (plaza: far, high angle), clip-88 (audience heads + lyric overlays), clip-89 (edited, smoke, dark, logo), clip-60 and clip-90 (festival: zoom or handheld, dark, backlit), clip-91 (handheld zoom), clip-53, clip-92, clip-93 (orientation stage: figures tiny/dark behind beams, or strong moving beams), clip-94, clip-95, clip-96 (crowd in front, dark, far), clip-97 (mall fancam, audience), clip-98 (screen cut-ins and close zooms), clip-99 (edited, intro, mixed locations), clip-50 (dark, high wide angle). Rejections are by contact sheet only; none was analysed.
- **Per clip (standard quality, 6-9 fps pose; id-unc = share of windows with identity uncertainty; total is as the pipeline reports it, accuracy not validated):**

| clip | school / song | members (est / per frame) | BPM | coverage % | id-unc % | total (arm/leg/timing) |
|---|---|---|---|---|---|---|
| clip-69 | song A | 15 / 10.2 | 165.0 | 67.8 | 25 | 68.67 (72.2/71.3/56.4) |
| clip-70 | Oh My Friend | 8 / 4.9 | 149.9 | 61.5 | 31 | 59.94 (55.3/62.8/48.1) |
| clip-71 | song A | 13 / 8.7 | 157.0 | 67.0 | 29 | 76.67 (74.1/81.6/58.3) |
| clip-37 | 오리 날다 | 5 / 4.1 | 158.5 | 82.8 | 1 | 63.99 (72.5/62.3/61.5) |
| clip-72 | song A | 8 / 6.6 | 157.0 | 82.2 | 16 | 74.80 (75.3/79.6/57.3) |
| clip-73 | song A | 8 / 6.2 | 157.0 | 78.1 | 26 | 66.85 (66.4/65.3/none) |
| clip-74 | Butter-Fly | 7 / 5.8 | 163.0 | 82.4 | 12 | 68.85 (65.6/71.6/56.2) |
| clip-75 | song A | 11 / 8.4 | 157.1 | 76.5 | 37 | 71.94 (74.6/75.7/57.9) |
| clip-59 | Butter-Fly | 9 / 7.7 | 153.8 | 85.8 | 15 | 73.39 (77.8/77.2/56.6) |
| clip-76 | song A | 9 / 7.3 | 157.0 | 80.8 | 6 | 71.04 (76.9/71.0/57.0) |
| clip-77 | 그대에게 | 12 / 7.9 | 159.8 | 65.9 | 23 | 69.39 (66.1/73.1/54.1) |
| clip-78 | other action song | 13 / 9.8 | 150.0 | 75.0 | 10 | 72.80 (75.2/76.4/53.5) |
| clip-79 | other action song (pop) | 10 / 7.0 | 165.0 | 70.0 | 65 | 72.29 (66.5/75.2/none) |
| clip-80 | other action song | 8 / 6.1 | 150.0 | 76.3 | 40 | 75.48 (76.4/81.8/51.0) |

  Formation (A6, approximate, lateral-only) is non-null on all 14. Timing is `none` on two clips (clip-73, clip-79: the pipeline's gradable-metric guard). BPMs near 150-165 are consistent with action songs; not cross-checked against the audio by ear.
- **Library delta (`kc-analyze motionlib`, `parseMotionLib` OK, 14.5 MB):** 198 moves / 1348 snippets / 150 transitions -> **206 / 1598 / 165**. By kind (moves/snippets): hold 21/625 -> 21/688; phrase2 30/504 -> 38/663; phrase4 78/121 -> 78/133; phrase8 69/98 -> 69/114. Mined phrase4/phrase8 moves did not grow because the per-length cap (60 non-tutorial moves) is already full; the new clips add snippets to existing clusters (or displace weaker ones), so the library gained examples per move rather than new 4-/8-count moves.
- **Phrase4/8 snippets contributed by new clips (of 133 / 114):** clip-76 27/6, clip-59 10/12, clip-72 8/15, clip-37 3/8, clip-75 7/1, clip-69 4/0, clip-74 3/2, clip-78 1/8, clip-80 1/0 (sum 64 / 52). No phrase4/8 snippets: clip-70, clip-71, clip-73, clip-77, clip-79. clip-70 and clip-79 contribute no snippets at all; clip-71 (13 dancers, 76.67) only 9 hold/phrase2 snippets. Why was not investigated (likely the identity-uncertain and incomplete-window filters).
- **Not verified:** the contact-sheet screening is hand judgment from 6 frames per clip; skeleton quality was checked on stills only for clip-69, clip-70, clip-79 and clip-71. Wall times were 7-10 min per clip except clip-80 (4010 s, machine heavily loaded and the first batch process died mid-clip and was resumed). Nothing downloaded or derived is committed; the candidate list gained metadata rows only (that list now lives only in the private local folder).

## 2026-12-13 · A9 · analyzer agent — corpus v2 (frontal action songs): progress, user's two clips done

- Tooling: `uvx yt-dlp --js-runtimes node` (1080p cap, mp4 + m4a merge, audio kept), files in `~/Desktop/KC-local/corpus/` with `manifest.json` entries (`kind: performance`, plus optional `school`/`song`). Nothing downloaded is committed.
- **clip-69** (song A, 108 s, 25 fps, source is 2160p, downloaded at 1080p): `[done]`, 15 members (10.2 per frame), BPM 165.0, coverage 67.8 %, id-uncertain 25 % of windows, total 68.67 (arm 72.2 / leg 71.3 / timing 56.4), 242 s wall. Debug sheet: fixed frontal gym camera (same hall as clip-64/clip-63), full-body figures ~170 px tall, all 15 dancers visible: a good clip.
- **clip-70** (Oh My Friend, stage, 159 s, 30 fps): `[done]`, 8 members (4.9 per frame), BPM 149.9, coverage 61.5 %, id-uncertain 31 %, total 59.94 (arm 55.3 / leg 62.8 / timing 48.1), 306 s wall. Debug sheet: heavy moving light beams and smoke, the camera zooms/reframes during the song, hip-hop style costumes; usable but noisier than the other corpus clips (hand-judged).
- Next: screen ~30 more candidates by 6-frame contact sheets (360p previews, local only), download the keepers, batch, reapply, rebuild the library.

## 2026-12-13 · A6 · analyzer agent — approximate formation from the auto floor

Commit `e5e3e8b` (+ this docs commit); pytest 138 passed; all 24 library analyses re-applied (`kc-analyze reapply`, no pose re-run): **every `summary.total` unchanged**, `parseAnalysisV3` OK on 5 of them (incl. a tutorial and clip-82).
- **What was wrong** (measured on the 24 saved analyses): the auto floor (`auto-feet`) gave `formation: null` everywhere because the score was only computed for `manual-4pt`; and its depth axis cannot be used: foot positions near the horizon blow up (clip-54 y up to 168 m, clip-32 115 m, clip-56 43 m) and clip-57 collapses to 0.3 m depth; lateral x is sane on all performance clips (about +-5-7 m).
- **Change:** with `auto-feet`, a window gets a formation score when >= 4 identity-trusted members have a floor position and their lateral spread is 2-30 m. The score ignores depth (mirror symmetry about the group's centre line + spacing evenness, same 15/30/45 cm grading) and is flagged `team.formationApprox` / `summary.formationApprox`. It is **excluded from `total`** so no headline number moved. `manual-4pt` is untouched. Contract note added. 3 tests.
- **Result:** non-null on 19 of 24 clips (all 10 performances of the A7 batch and the 9 earlier ones; null only on the 5 tutorials: 4 with 1 member, clip-08 with 3). Summary formation per clip (approximate windows / all windows, mean): e.g. clip-58 65.3 (797/983), clip-57 66.3, clip-65 71.2, clip-64 82.8, clip-36 93.1 (4 members, trivially symmetric), clip-84 40.1, clip-82 18.1.
- **Hand-judged, not validated:** on clip-58 the window at 80.7 s (one neat row of 11) scores 100, at 120.9 s (kneelers and standers mixed, mirror pattern) 50, at 161.3 s (irregular line) 65, which matches the stills. No ground-truth positions exist, so the metres/score accuracy is unknown; lateral metres depend on the height-vs-row fit of the auto floor (person height 1.65 m assumed), not on the focal-length guess, but a yawed camera, stairs (clip-82) or a moving camera (clip-29) make them wrong without any warning in the data. I did not build a "front clip" detector; "front" is judged by eye.
- `reapply --floor` (the other half of the ticket) was already done in 63af248 and is what a user does when the number matters.

## 2026-12-13 · A7b · analyzer agent — batch no-op, tutorial phrases, half-time check

Commits: `4f05771` (batch), `b3c7c81` (tutorial phrases), `98cecea` (tempoCheck); pytest 135 passed; `parseMotionLib` OK on the rebuilt library and `parseAnalysisV3` OK on reapplied clip-64 / clip-54.

1. **batch no-op**: a selection of 0 clips now prints `[error] no clips matched --kind=performance (5 tutorials available: use --kind tutorial or --kind all)` and exits 2 (`--only` that matches nothing gets its own message); `--kind all` already existed. 4 tests.
2. **Why tutorials gave 0 phrase8/phrase4** (measured, not guessed): not the tracking. In the full library `phrase4` had 170 clusters and `phrase8` 70, capped at 60 moves per length and ranked by `min(agree,4)+...`, so single-instructor candidates (agree 0) always lost; they were also dropped by the lone-quality gate (0.85). Run on the 5 tutorials alone: 15 phrase8 / 75 phrase4 candidates survive the gates. Separate limits that remain: the beat grid on tutorials is sparse where there is speech instead of music (clip-01 95 beats in 669 s, clip-02 62 beats in 684 s), clip-09 is 75 BPM = 0.8 s per beat, over the 0.7 s window limit, so only 18 % of its beats qualify, and tracking gaps (clip-03 98 of 147 count-1 8-windows fully tracked, clip-08 17-30 of 81 per member).
   Change: clips of manifest kind `tutorial` are authoritative (no unison needed), keep `min_quality` + bad-beat gates plus a new `tutorial_min_quality` 0.75, mine into their own budget (20 moves per length) and carry `source:"tutorial"` (CONTRACT note added). 3 tests.
   **Delta from tutorials** (library 24 clips, same code otherwise): phrase4 +18 moves / +21 snippets, phrase8 +9 moves / +9 snippets (clip-03 22, clip-08 4, clip-09 2, clip-01 2). Library 171 moves / 1318 snippets -> **198 / 1348**; phrase4 60/100 -> 78/121; phrase8 60/89 -> 69/98; 12.2 MB. Quality of the added phrases is only gated, not hand-checked.
3. **Half-time BPM**: measured on all 24 clips, per clip stop-point lock to the beat grid (R1) and to its 2x harmonic (R2), plus onset flux at beats vs midpoints. Table in `scratchpad/a7/tempo.md` (not committed). Findings: **clip-64** is the only clear case (1115 stops, R1 0.174, R2 0.335, R2/R1 1.92; onset midpoint/beat 1.08, the highest of the 24, others 0.56-0.96; the same channel's other practice clip clip-63 runs 173.6 BPM, and 87.4 x 2 = 174.8). The 4 other slow clips do **not** support doubling: clip-03 95.1 BPM has the best lock of all tutorials (R1 0.398, R2/R1 0.27), so 95 BPM looks like a real slow teaching tempo and my earlier "looks like half-time" guess for it was wrong; clip-09 (67 stops, R2/R1 0.49) and clip-01 (19 stops) have too few stops; clip-02 has 4 stops (inconclusive). Performance clips at 150-175 BPM all have R2/R1 <= 0.71 except noise-level ones.
   Rule added as `events.tempoCheck` (suggest-only, grid never changed): `suggest:"double"` when bpm < 100, n >= 200 stops, R2 >= 0.25 and R2 >= 1.5 x R1; only clip-64 fires on the 24 clips. **Caveat: one positive, thresholds set after seeing the data**, so this is a prompt to listen, not a validated detector. Not verified by ear that clip-64 is really 175 BPM. 2 tests. The clip-64 library windows (8-counts of 5.5 s) are unchanged until someone re-runs it with `--bpm`/a corrected grid.

## 2026-12-13 · A7 · analyzer agent — full corpus batch (24 clips) + library rebuild

**Done / verified (commands run, numbers from the files):** the 15 clips that had no analysis were analysed sequentially with `kc-analyze batch` (standard quality, 15 fps, resumable); all 15 finished `[done]`, **0 failures**, no `--quality high` rerun (see "hand-judged" below). Crouch guard `4a80006` (stand/step/wide needs mean hip-ankle drop >= 1.33 torso, lift tested first, +1 test, pytest 126 passed). `motion-library.json` rebuilt from all 24 clips (`parseMotionLib` OK: 171 moves, 1318 snippets, 150 transitions, 11.5 MB). Analyses/library stay in `~/Desktop/KC-local` (not committed).

| clip | kind | dur s | BPM | members | members/frame | coverage % | id-unc win % | total | arm/leg/timing | wall s |
|---|---|---|---|---|---|---|---|---|---|---|
| clip-58 | perf | 202 | 161.7 | 11 | 8.65 | 78.6 | 15 | 69.72 | 75.5/69.6/54.1 | 517 |
| clip-65 | perf | 143 | 174.0 | 12 | 7.72 | 64.4 | 29 | 65.95 | 60.9/70.9/56.9 | 289 |
| clip-57 | perf | 239 | 159.9 | 13 | 8.91 | 68.5 | 32 | 67.24 | 71.3/68.3/53.8 | 531 |
| clip-32 | perf | 175 | 157.0 | 8 | 5.25 | 65.6 | 21 | 59.83 | 69.3/54.6/None | 351 |
| clip-19 | perf | 258 | 168.0 | 8 | 5.24 | 65.6 | 30 | 63.75 | 70.5/64.4/55.5 | 532 |
| clip-64 | perf | 122 | 87.4 | 9 | 6.71 | 74.6 | 15 | 70.08 | 75.9/75.1/58.1 | 284 |
| clip-56 | perf | 276 | 172.0 | 9 | 7.09 | 78.8 | 19 | 67.84 | 71.5/68.4/51.3 | 635 |
| clip-29 | perf | 160 | 161.6 | 9 | 6.07 | 67.5 | 17 | 57.41 | 62.6/59.7/46.1 | 341 |
| clip-44 | perf | 173 | 157.0 | 11 | 8.62 | 78.4 | 29 | 76.25 | 75.4/81.9/52.6 | 394 |
| clip-63 | perf | 151 | 173.6 | 15 | 10.62 | 70.8 | 18 | 68.78 | 63.3/77.6/58.4 | 317 |
| clip-01 | tutorial | 669 | 150.2 | 1 | 1.00 | 99.6 | 0 | None | - | 1139 |
| clip-02 | tutorial | 684 | 91.8 | 1 | 1.00 | 99.9 | 0 | None | - | 1163 |
| clip-09 | tutorial | 206 | 75.0 | 1 | 0.96 | 95.6 | 0 | None | - | 327 |
| clip-08 | tutorial | 473 | 140.3 | 3 | 1.76 | 58.7 | 21 | 73.93 | 63.2/88.1/None | 860 |
| clip-03 | tutorial | 833 | 95.1 | 1 | 0.83 | 83.0 | 0 | None | - | 1413 |

(`total` = analyzer's group score, not validated against any human rating; `None` = fewer than 2 members so no group comparison. Per-clip pose cost ~6.5-9.7 fps; the 15 clips took ~2.5 h wall.)

**Library growth, 9 clips (A8b) -> 24 clips + crouch guard** (both include the later changes since A8b only where noted; the two numbers differ by the new clips *and* by `4a80006`, which moves low stances out of stand holds):

| | 9 clips | 24 clips |
|---|---|---|
| moves / snippets | 137 / 940 | 171 / 1318 |
| hold moves / snippets | 19 / 478 | 21 / 625 |
| 2-beat phrase moves / snippets | 19 / 327 | 30 / 504 |
| phrase4 moves / snippets | 60 / 81 | 60 / 100 |
| phrase8 moves / snippets | 39 / 54 | 60 / 89 |
| transitions | 94 | 150 |
| file | 8.0 MB | 11.5 MB |

**Clips contributing nothing:** none (every clip has >= 1 snippet). Lowest: clip-09 3, clip-01 9, clip-57 15, clip-82 16, clip-02 16. Highest: clip-81 169, clip-58 156. The 5 tutorials add 87 snippets in total, all one-beat holds (66) and 2-beat phrases (21), none of the mined 8-/4-count phrases (checked in the file); reason not investigated (likely the 8-/4-count filters on single-instructor demo footage with slow/odd beat grids).

**Hand-judged from debug stills (not measured):**
- clip-57 and clip-58 are wide stage shots with small figures (~150 px tall) and clip-57 has long kneeling/low floor work and heavy occlusion (id-uncertain 32 % of windows, coverage 68 %). Poses still look right on the stills, so no `--quality high` rerun; not tested whether it would help.
- clip-32 is a promo cut: archival photo sequence (1987 caption), handheld close-ups and the performance; analysis covers all of it, so coverage/scores are diluted by non-performance segments.
- clip-29 is a multi-scene promo (courtyard, field, drone-like cuts); the camera changes, so the floor/formation score there is unreliable (lowest total, 57.4).
- BPM for clip-64 (87.4), and the tutorials clip-02 / clip-09 / clip-03 (75-95) look like half-time of the song tempo or the instructor's own counting; not checked against the audio, so 8-count windows in those clips may span two real bars.

**Tooling notes:** `kc-analyze batch` defaults to `--kind performance`, so tutorials need `--kind tutorial` (my first group-3 run silently processed nothing and exited 0; rerun with the flag). One RuntimeWarning (`Mean of empty slice` in `motion.py:144`) shows on at least one clip; harmless so far, not investigated.

**Next:** A6 (auto floor + `reapply --floor`) as agreed; nothing else pending from A7.

## 2026-12-13 · W4/W5 re-base · web-rebuild agent — generation from real 8-count phrases
- Layers (3+1 commits): `b34f536` shared-domain `parseMotionLib` keeps `labels, legs, legsByBeat, changes, agree, weakBeats` (optional, additive), accepts `pose:null` holds and the literal `phrase8/phrase4` kinds (read as `kind:"phrase"`, beats checked). `dedc83a` + `5145e76` kc-gen: `phrase-plan.ts` (`planPhrases`, `alternativesForBar`, `applyPhraseLabels`, `repairWeakBeats`), `realize.ts` (`realizeRoutine({phrases})`), `phrase-metrics.ts`, `song.ts` (`fallbackBlockEnergy`). `a58bf9a` /create UI (`PhraseStrip`, `lib/create/phrases.ts`).
- Casting (proposal = rule-based scoring, no learned model): per 8-count a whole mined 8-count window is preferred (+0.3), else two 4-count windows, else the routine's hold-by-hold casting. Score = quality + agreement of other members - weak beats - |arm changes - energy target| - repeats (previous bar -1, last 3 bars -0.4, same snippet earlier -0.25, same pose sequence in the last 4 bars -0.6) - jump from the last pose, + noise per seed; approved snippets +0.45. Energy: measured loudness when the audio decodes, blended with the section label; without audio the analyzer's structural sections (longest label = loud) or an alternating 2+2 pattern. A repeated chorus (same motif, later run) reuses the earlier chorus's phrases on purpose; inside one run every bar is chosen fresh. Mirror/alternating roles dance the mirror image, canon members lag by their delay (tail beats carry into the next bar), 느슨 may use another recorded variant of the same phrase per member, 칼군무/보통 share one snippet. Bars with hand-edited poses stay with the routine (the phrase would overwrite them); a hand-set step survives.
- Playback: inside a run of beats of one phrase the real motion plays straight through, piecewise-linear in time between beat arrival frames, so each beat's arrival lands exactly on its (possibly irregular) song count; no cross-fade inside a phrase, the existing 0.17 s sine blend only at phrase boundaries. Legs are planted per beat (0.8, own steps kept); arm jitter is constant over a phrase. Weak beats (`weakBeats`): the frames around them are replaced by a blend of the neighbouring good beats' arrival frames, labels copy the neighbour ("보정 N" tag on the card), never a grey/broken pose. Level: a phrase is "level" when `legs`/`legsByBeat` say kneel/crouch/lift **or** its median hip-to-ankle distance is < 1.33 torso (geometry guard; found because a phrase labelled `stand` looked kneeling on stage); level phrases are cast only with "레벨 동작 허용" and tagged 레벨 on the card.
- ✔ numbers (real library, 9 clips, 8 dancers, 칼군무, seed kc-2026; script not committed, metrics are `measureRealization`, measured on the realized output keypoints; members 0/3/7 sampled):
  - song A (158.2 BPM, 17 8-counts, 12 chorus): chorus **100 % real-phrase cells** (0 % holds), whole song 95.6 % (the 4.4 % are canon bars' lead-in counts and bar 1 with no carried tail, which use hold casting); 17/17 bars are whole 8-count phrases, 10 distinct moves / 12 snippets, **0 back-to-back repeats**, 5 deliberate chorus reuses. Snap landing (first time arm speed falls below 15 % of its peak, clear snaps >= 1.5 m/s) |error| median **14.5 ms** p90 29.5 ms (n=39 chorus; hold-by-hold baseline 14.5 / 19.5, n=260). Foot slide (planted ankle < 4 cm, world speed): mean **0.113 m/s**, p95 0.48, 8.1 % of contact samples > 0.25 m/s (baseline 0.207 / 0.99 / 24.6 %).
  - song B (157.9 BPM, 18 8-counts, 14 chorus): chorus 100 %, whole 97.0 %, 9 distinct moves / 11 snippets, 0 back-to-back, 7 chorus reuses; snap |err| median 14.5 ms **p90 78 ms** (n=55); foot slide 0.137 m/s p95 0.66 (baseline 0.214 / 0.97).
  - Level on (song A, 4 seeds): 5-9 of 17 bars become level phrases (marked), off: 0.
- Browser check (Playwright on the running page, `?song=jippunggado`): 다른 후보 changes card 3's label/source on each click (ranked list, not ping-pong), 좌우 반전 flips ("반전" tag), 고정 -> "새 시드" regenerate: card 3 identical, the other 15-16 cards changed; "레벨 동작 허용" 0 -> 5 marked cards and kneeling silhouettes. Screenshots (silhouettes/UI only, no video): `docs/screenshots/v3-create-w4-page.png` (song B, stage + cards + compare), `v3-create-w4-sequence.png` (song A chorus bar, counts 1-8 on the stage), `v3-create-w4-compare.png` (**source vs generated**: top row the recorded person's silhouette per beat, bottom row the generated dancer).
- Tests: 202 -> 224 (parser fields/literal kinds/errors; plan determinism, 8-count preference, 4+4 fallback, pinned/blocked/motif reuse, alternatives, labels, arrival-on-count incl. irregular counts, unison/mirror/loose casting, no pops at 4 ms, metrics, low-stance guard; web helpers). `npm run typecheck` clean, `npm run build` compiled.
- Not done / honest: (1) The library is small: a 17-bar song uses 10-12 distinct phrases, many are 6-8 beats of one pose ("T 자세×7 → 기본 자세", "허리 손×8"), so the result is correct real motion but not rich choreography; it grows only with more clips (A7). (2) Snap error: the median equals the hold-by-hold baseline but phrases have far fewer clear snaps (39 vs 260) and a heavier tail (p90 29-78 ms) because the source's own beat timing is not re-timed per beat; my attempt to detect each beat's landing frame in the source (speed falls below 15 % of the peak) was not reliable (median offset +11 steps), so it is not used. Metric thresholds (15 %, 1.5 m/s) are my choice. (3) Foot slide is better than hold-by-hold, not zero; no IK. (4) Kneel/crouch/lift-only `pose:null` hold moves are not cast on their own, only inside level phrases. (5) 높이차 (level) pattern bars do not lower the front row for phrases (all dance the same phrase); mirror/alternating = mirror image; canon lead-in counts of bar 1 use hold casting. (6) A hand-edited pose blocks the phrase for that whole 8-count. (7) The reference JSON export is still the angle-table synthetic keypoints. (8) Analyzer feedback: several phrases of clip-84 (m6, m11, m13) are labelled `legs: stand` but their median hip-ankle is 1.2-1.35 torso (crouch hold median is 1.15, stand 1.57); the geometry guard in the generator catches them, the classifier could too. (9) The songs here have no energy from audio when decoding fails; the section fallback is a stand-in, not a measurement.

## 2026-12-13 · W7 · web-rebuild agent — 무대 바닥 맞추기 (floor calibration UI)
- Entry: the formation card's minimap now has a badge ("대략 추정 · 거리는 정확하지 않아요" amber / "보정됨 · 가로 W m × 세로 D m" green) and a button 바닥 맞추기 / 다시 맞추기. It pauses the video and opens a click layer on the stage plus a panel in the side column.
- Layer (`FloorCalibLayer`): click 4 floor points in any order (the web sorts them near-left, near-right, far-right, far-left, labels appear after the 4th), drag to adjust, 5x magnifier with crosshair next to the pointer (drawn from the video element), and as soon as the quad is valid the metre grid is projected onto the floor (border yellow, centre line violet, 1 m dashed) so flatness can be checked by eye. Esc closes. Panel (`FloorCalibPanel`): steps, real width (side towards the audience) and depth in m (default 10 x 6 like the CLI, or the clip's current manual calibration), live validation message, 적용하고 다시 계산 / 마지막 점 지우기 / 처음부터 / 닫기, and "보정 지우고 자동 추정으로 되돌리기".
- Pure logic with tests (`lib/analysis/floor-calib.ts`): corner ordering, validation (4 points, in frame, 1-60 m, area >= 1 % of frame, convex, homography exists), CLI flags, request-body parsing, grid lines. Server: `POST /api/library/<id>/reapply` takes the optional `floor` body (CONTRACT.md), job input carries it, command/args are rebuilt from the validated input (a persisted job file is not trusted), and `verifyAnalysis` fails the job if `analysis.floor.method` does not match. The calibration waits in `useReapply` until a run with it succeeded, so a retry does not lose it.
- Analyzer side: asked for `reapply --stage-w/--stage-d` and an empty `--floor=` reset; shipped in 63af248.
- ✔ `clip-66` (12 members, 100 s), flat plaza in front of the stairs, 4 points clicked scrambled, size **assumed** 10 x 6 m (no ground truth: this tests the mechanism, not the accuracy of the metres): before `floor.method auto-feet`, `summary.formation null`, 0 windows with a formation score, total 63.13 → apply 16.9 s → `manual-4pt`, stagePoints (5,6), **formation 53.85 in 482 windows**, total 59.8, minimap badge "보정됨 · 가로 10.0m × 세로 6.0m" → "보정 지우고 자동 추정으로 되돌리기" 19.3 s → auto-feet, formation null, total 63.13, `analysis.json` identical to the backup except `createdAt`; run.json floor null again. Screenshots (UI/overlay only, video hidden, magnifier hidden): `docs/screenshots/v3-analyze-w7-calibrate.png`, `-minimap-before.png`, `-minimap-after.png`. The magnifier was checked by reading its canvas (non-dark pixels) in a scratch run, not committed because it shows the video.
- Not done / honest: the metres are only as good as the clicked rectangle and the typed size; a rectangle that is not a real floor rectangle (stairs, uneven ground) gives plausible-looking but wrong distances (clip-82 is such a clip, a staircase). Points are one frame only (camera moves are not handled). The 4 clicked points define the "stage": people outside it get positions beyond it and the minimap clips them (12번 in the after shot). Formation scores of the same clip before/after are not comparable with other clips until the size is real.

## 2026-12-13 · W9b · web-rebuild agent — ID 확인 필요: 이 사람 아님 (+ the display from the W9 addendum)
The display half (types, list, dashed outline, tooltip) is in the W9 entry below (ead52f7, ab05bb5). This commit (88eaeb0) adds the action and cleans up.
- **이 사람 아님** per span row: the person labelled `m` in [t0,t1) is not `m` (crew crossing the stage). ids.json has no time-limited exclude, so the web writes the analyzer's own primitives: `split m→X at t0`, `split X→m at t1`, `exclude X` (X = synthetic `t9<member#><t0 ms>`), then `reapply`. In `identity.apply_overrides` this removes only that member's frames inside the span. The card lists "제외한 구간" with 되돌리기 (removes the three entries; the span row is gone from `events.idUncertain` once applied, so the undo lives in this list). Helpers + tests in `lib/analysis/id-exclude.ts`.
- `resolveId` now applies splits in file order and chained (same as the analyzer). Before it filtered by the raw id only, so a split of an already re-labelled id (`m6` after `m2→m6`) did nothing in the web view. Behaviour change: two splits of the same raw id no longer both apply (the analyzer never did that either).
- Reason labels as requested: 엇갈림 (crossing), 다시 나타남 (ambiguous-stitch), 오래 안 보임 (long-gap), 연속성 약함 (weak-continuity), generic fallback. Tooltip starts with "이 구간은 타이밍·대형 점수를 매기지 않아요". `ID_UNCERTAIN_TAG = 'id-uncertain'` exported from shared-domain (window tags were already parsed as strings).
- The stage banner "재분석 필요 · 분석 CLI를 …" was out of date since W9 (reapply exists): it now shows only after an editor edit, with "지금 반영하기" (runs reapply) or "점수를 다시 계산하는 중…".
- ✔ on `clip-82` (5 members, 83 s; not clip-54, whose crew-crossing span m1@146.1 is gone since the analyzer regenerated it, and which the analyzer may be using): m2 span 43.0-44.4 s, 이 사람 아님 → ids.json as above → reapply 8 s → span gone from `events.idUncertain` (4 → 3), m2 frames in 43-44.4 s 22 → 1, `summary.total` 31.61 → 31.31; 되돌리기 → 5.5 s → 4 spans, 22 frames, total 31.61, `analysis.json` identical to the backup except `createdAt`. ids.json removed afterwards. Screenshot (video hidden, overlay only): `docs/screenshots/v3-analyze-w9b-exclude.png`.
- Not done: the span is excluded for the whole [t0,t1) even if the member is the right person for part of it (use 사람 지정 to split by hand); no way to say "this is member k" from the card; excluded people are drawn only in the editor.

## 2026-12-13 · W9 · web-rebuild agent — 역할 제외 확인 UI (+ job persistence)
**Pre-step (cd34127): jobs survive a server restart.**
- `$KC_MEDIA_ROOT/jobs/jobs.json` (`kc-jobs-v1`, atomic write, coalesced; progress lines at most once a second) holds every job; the analyzer now writes its output to `jobs/<id>.log` instead of a pipe (a pipe would die with the server and kill the analysis at its next print). A restarted server reads the file, replays the log of a running job (rebuilds progress/tail) and watches its pid; cancel kills the process group. The recorded pid is only trusted after `ps` shows `kc-analyze` and the clip id in its command line (pid reuse); POSIX only, on Windows an old running job becomes "interrupted".
- Process gone: `done` when a valid `analysis.json` newer than the job start exists (finished while the server was down), else `interrupted` ("중단됨 (서버가 재시작됐어요)" + CLI command, 지우기 button). Queued jobs continue after a restart. Stale `.log` files are deleted at start and when a job falls out of the 12 kept.
- Verified for real (36 s clip, `--members=4`): server killed at ~15 s -> restart -> job back as running (`150/540` replayed) -> done; server **and** python killed -> restart -> `interrupted`; server killed -> restart -> `DELETE` -> no `kc-analyze` process left. Unit tests: restore (re-attach, finished-while-down, interrupted, queued continues, cancel via re-attach, failing attach), throttled saves, jobs.json read/write/damaged file, `LogTail`, UTF-8 split across chunks. Also a new job kind `reapply`.

**W9: role-exempt confirmation in `/analyze`.**
- Found on the way: `parseIdsV1` **dropped** `roleExempt` / `roleInclude` (so any ids.json write from the UI would have erased the user's decisions) and `parseEvents` ignored `events.roleExempt`. Both are now parsed (optional, additive: absent stays absent; `RoleExemptEntry` with optional evidence). Tests added.
- Banner (top of the right column, above the team card) per member with `events.roleExempt` status `suggested`: "6번은 다른 단원과 동작이 자주 달라요 (어긋난 구간 54% vs 다른 단원 21%) 솔로이거나 다른 역할이면 평가에서 뺄까요? 아직 점수에는 그대로 들어가 있어요." with **미리보기** (highlights that member on the video via the existing focus + jumps to the first of 3 example moments: the largest worst-arm errors, >= 3 s apart, listed with bar/count and "왼팔 116° 높음 · 양다리 46° 차이", each clickable), **평가에서 빼기**, **계속 평가**. After a choice the card becomes a compact state row with **되돌리기** (confirmed: "평가에서 뺐어요", dismissed: "계속 평가해요 · 더는 묻지 않아요"). State comes from ids.json (truth); `applied` = analysis.json already agrees; otherwise "점수를 다시 계산하는 중… N초" (or "지금 반영하기" if no reapply is running, e.g. after a reload).
- Flow: ids.json is written at once (PUT, no debounce, all other id edits included) -> `POST /api/library/<clipId>/reapply` -> `kc-analyze reapply -- <clipId>` through the W6 queue (compact card in the library launcher too) -> poll -> the page re-fetches analysis + ids and swaps the model in place (playhead and view stay). Clicks during a run are serialised: one more run follows, so the final analysis always matches ids.json. Errors show the message, the CLI command, retry / close; the choice stays saved.
- Member list: confirmed members get a **역할 제외** tag at once; once the analysis reflects it the row is greyed with "–" (never hidden); same tag in the member drawer. The preview focus is released when a decision is made.
- Korean particles (은/는, 이/가) are chosen from the name (Hangul final consonant; digits read in Korean; unknown endings get 은(는)).

**Verified (clip-66, m6 suggested; the red-costume soloist in the middle of the stage)**
- Preview: m6 highlighted on the video, playhead at 0:08 (3마디 7카운트), practice points switch to m6's moments.
- 평가에서 빼기 -> applied after **19-20 s** (reapply job 12-18 s + reload): `summary.total` **63.13 -> 63.92**, m6 row greyed with 역할 제외 and "–", comparison label 9명 -> 6명; 되돌리기 -> **13-14 s** -> total **63.13** again, tag gone, suggestion card back. Run twice with the same numbers. ids.json is removed again afterwards (original state).
- Tests: `role-exempt.test.ts` (decision edits are exclusive/immutable/drop empty lists/leave other overrides alone; card states for suggestion / applied / waiting for reapply / undo waiting; scoreboard tag; evidence text; example windows spaced and sorted; josa), `analysis-v3.test.ts` (roleExempt parse + strictness, ids round-trip). `npm test` 186/186, typecheck, build clean.
- Screenshots `docs/screenshots/v3-analyze-w9-{suggested,preview,recalc,confirmed,confirmed-list,undone}.png`: cropped to the banner and the member list only (no video frames, no faces). The full-page preview shot with the highlighted soloist stays in scratch.

**Not done / honest**
- The suggestion is the analyzer's heuristic; the soloist case (different costume, 116° arm differences) is clear, but the card also fires for a struggling junior and says so only through the wording ("다른 역할이면"); no second opinion in the UI.
- The reapply recomputes all judgements (12-18 s on clip-66, 12 members); no incremental update. The team total moved only +0.8 here because m6 is 1 of 12 members.
- A reapply for a clip with a running `video` job is refused (same clip id); the card shows that message.
- The example moments use the member's worst-arm error only (legs/timing are in the text when large); members with no per-window arm error get "보여줄 만한 어긋난 구간을 찾지 못했어요".
- **Incident (mine):** while editing CONTRACT.md for this ticket a script truncated the file to 0 bytes, which wiped the analyzer's uncommitted CONTRACT.md edits, and the analyzer's commit 006b6c6 then committed the empty file. Restored in 4be0894 from 78940ab + my notes + the three idConfidence hunks I had seen; the analyzer's remaining additions (events.idUncertain etc.) must be re-added by the analyzer (both it and team-lead were told).

**Addendum (same ticket): identity confidence, A5 fields** (ead52f7 domain, ab05bb5 UI)
- shared-domain parses the additive fields: `events.idUncertain[]` {member,t0,t1,reason,minConfidence}, window `members[*].idConfidence`, frame `people[*].idConfidence`; absent stays absent (tests). `reason` is kept as an open string.
- `/analyze`: card "ID 확인 필요 · N곳" (scroll list, one row per span: member, time range, plain-Korean reason: ambiguous-stitch / crossing / long-gap / weak-continuity / other; click jumps to t0-0.3 s; the row playing now is outlined and the list scrolls to it). The (?) button (also `title`) says timing and formation are not graded for that member there, arm/leg angles still are (matches analyze.py: only the timing and formation steps skip `idc < 0.5`).
- Overlay: a person with `idConfidence < 0.5` is drawn dashed, at 0.6 alpha, with a dashed yellow ring on the head and an "ID 확인 필요" tag in the name pill. Interpolation keeps the lower of the two frames. A person the user re-labelled (merge/split) is treated as decided: no doubt styling.
- ✔ `clip-54`: the analysis was regenerated by the analyzer meanwhile (createdAt 2026-12-12T18:22:57Z, 19 spans); the m1 146.133 span from the brief is no longer in it, the 146.x span is now m2 146.733-148.267 (ambiguous-stitch, min 0.21). At t=147.0 m2 and m3 are dashed/ringed, the m2 row is highlighted. Screenshots (video hidden, overlay only; no faces): `docs/screenshots/v3-analyze-w9-idunc-stage.png`, `-card.png`.
- Not done: the timeline has no marks for the spans; "ID 확인 필요" has no way to fix the label from the card (use 사람 지정); the 0.5 threshold is the analyzer's constant, mirrored as `ID_UNCERTAIN_THRESHOLD`, not read from the file.

## 2026-12-13 · W6 · web-rebuild agent — 웹에서 바로 분석 (F1 without a terminal)
**Pre-step (d1dd9b6):** shared `isValidClipId` now accepts a leading `-`/`_` (`clip-17`, whose real YouTube id starts with `-`): `/^[A-Za-z0-9_-][A-Za-z0-9._-]{0,127}$/` and no `..`. Slightly wider than `[A-Za-z0-9_-]{1,64}` (keeps dots and 128 chars so existing clip ids stay valid); safe because the id only becomes a directory name, and CLI calls pass `--clip-id=<id>`. Tests in `apps/studio-web/test/media.test.ts`; `clip-17` now shows in `/` and `/analyze`.

**Built**
- Library page `/`: button `영상 분석하기` opens a panel: drop/pick an mp4/mov/webm (up to 4 GB) **or** choose a file already in `KC-local/corpus` (marked "분석됨" when a result exists), optional title / member count (1-40) / clip id (default: from the file name; collisions get `-2`, `-3`). Right side: job cards.
- Server (`apps/studio-web/src/lib/server/`): `upload.ts` streams the body to `corpus/<id>.<ext>.part` (counter transform enforces the 4 GB limit, disk-space check, atomic rename, `.part` removed on error/abort), `analysis-queue.ts` (`AnalysisQueue`: FIFO, one at a time, cancel queued or running, runner injected so it is unit-tested), `analysis-runtime.ts` (spawns `uv run --project services/analyzer kc-analyze video ... --clip-id=... --title=... [--members=N]` in its own process group, `PYTHONUNBUFFERED=1`; ffprobe validation; verifies that `analysis.json` parses as v3 with frames before calling the job done), `proc.ts` (process-group kill: SIGTERM, SIGKILL after 4 s; `taskkill /T /F` on Windows, untested). API in CONTRACT.md ("Local analysis job API").
- Progress **without touching the analyzer**: `lib/analysis/job-progress.ts` parses the lines it already prints (`[pose] i/n frames x fps`, `[pose] {`, `[track]`, `[id]`, `[floor]`, `[audio]`, `[analyze]`, `[done]`) into 7 steps: 영상 읽기, 포즈 추정 (with `i/n 프레임`), 사람 추적, 멤버 확인, 박자 분석, 판정, 저장; steps that never print (cached) show as skipped. Order is the analyzer's real order (pose first, beats later), not audio first. Elapsed time is live; the estimate is "remaining pose frames / measured fps + 20 s" (before the first fps line: median pipeline fps of earlier `run.json`s on this machine, 5.9 fps now) and says which basis it uses. The page shows the last `[stage]` status line; the failure card shows the exit code plus the last real output line (the exception), the last 6 lines, and the exact CLI command with a copy button.
- Survives page reload (jobs live in the server process on `globalThis`, the page re-fetches and polls every 1.5 s; panel opens by itself while a job runs). When a job finishes the grid refreshes and the card gets `플레이어에서 열기`.

**Verified**
- ✔ run: `clip-36` (128 s) uploaded through the page under the new id `w6-ujl-test` (file picker, title, clip id): upload -> `[pose] 50/1922` at 3 s -> reload at 45 s (job card back with `200/1922 프레임 (10%)`, 지금 속도 기준) -> track/id/beats/judge -> done in **5 min 18 s** (2.5x video length; pose 6.3 fps) -> `플레이어에서 열기` -> `/analyze/w6-ujl-test` showed 156.9 BPM, 4명, 2:08, timeline and practice points. A second run on a 36 s cut (`w6-demo`, members 4) finished in 68 s. Screenshots `docs/screenshots/v3-analyze-w6-{form,pose,queued,beats}.png` (UI only; the failed-card shot contains an absolute path and stays in scratch).
- Queue/cancel: second upload while one runs -> `대기 중 · 앞에 1개`; `분석 중단` on the running job -> cancelled, no `kc-analyze` process left (checked with `ps`), the queued job started at once; `대기 취소` removes a queued job. A video without people / music (4 s test pattern) fails as **분석기가 오류로 끝났어요 (종료 코드 1): TypeError: unsupported operand type(s) for /: 'float' and 'NoneType'** with the traceback tail and the CLI command.
- Streaming: a 1.5 GB body (`curl -T`) was accepted in 3.2 s while the Next server's RSS rose 322 -> 381 MB (+59 MB, not +1.5 GB); rejected by ffprobe -> file removed, no `.part` left. Also checked: wrong extension 415, empty body 400, bad id 400, existing id 409, members 99 400, traversal in `file` 400, drag-and-drop (synthetic `DataTransfer`), pick-from-corpus path.
- Tests: `analysis-queue.test.ts` (progress parsing incl. skipped stages, estimate basis, FIFO, duplicate id, tail bound, failure with exit code / last line / verify failure / spawn failure, cancel running + queued, throwing runner, finished-job trimming, line splitter) and `upload.test.ts` (id from file name, unique ids, stream to disk, size limit, dropped connection, empty body). `npm test` 163/163, typecheck, build clean (no turbopack warnings).

**Not done / honest**
- Jobs and history live in memory: a server restart forgets them, and the python child (own process group) keeps running and still lands in the library, but the page cannot show or cancel it. No persisted job file.
- Estimate is rough: "+20 s" for everything after pose is from two runs (128 s clip ~15 s, 36 s clip ~5 s); `--quality high` / tiles are not offered in the form (CLI only), so the estimate does not model them. Pose speed also drops if another analysis (e.g. the analyzer agent's batch) runs at the same time.
- Windows: `taskkill` cancel, `uv` path and ffprobe lookup are untested there. No `--force` / re-analysis of an existing id from the UI (the page refuses ids that already have an `analysis.json`; use the CLI).
- A Korean-only file name gets the id `clip-<yymmddhhmmss>` (UTC stamp); give a clip id to avoid that.
- Local only and unauthenticated by design (127.0.0.1 dev server); do not expose the port.

**Request for the analyzer agent (none required):** the stage prefixes above are now parsed by the web; keep them stable. Nice to have: (1) `kc-analyze video` exits with a clear one-line message instead of `TypeError: float / NoneType` (`analyze.py:258 beat_period = 60.0 / bpm`) when no beat/bpm is found (silent or music-less video), (2) a `[stage] name` line when video probing and model loading start, so the first step shows more than "영상 읽기".

**Housekeeping:** the test clips (`w6-*`, `clip-26*`) and their `index.json` entries were deleted from `KC-local` again. `library/clip-82-high` (the earlier `--quality high` experiment) existed at the start of this stretch and was gone when I cleaned up; my cleanup only matched `w6-*` / `clip-26*`, so I assume the analyzer agent removed it, but I did not verify.

## 2026-12-13 · W3c · web-rebuild agent — 동작 조각 검수 (`/create/library`)
**Built**
- `hands-on-hips` (허리 손), 17th pose in `ROUTINE_POSES` / `POSE_ARM_ANGLES` / `POSE_KINEMATICS` / label tables / pose picker, so a mislabelled snippet can be relabelled instead of only rejected. Mirror-symmetric (tested). The provisional builder now also labels it by itself.
- `kc-motion-curation-v1` (CONTRACT.md, additive): per-snippet `approved` (+ optional relabel) / `rejected`, plus `exclude-member` / `exclude-clip` rules; an explicit snippet verdict beats a bulk rule. Pure `applyCuration` (idempotent), parser, `curationProgress` in `shared-domain`. **The analyzer's A8 `motionlib` should honour this file too** (semantics are in CONTRACT.md).
- Builder (`buildProvisionalLibrary(clips, {curation})`, script reads `$KC_MEDIA_ROOT/motion-curation.json`, `--no-curation` to ignore): rejected / excluded snippets are dropped before the 40-per-move selection (so the next best takes their place), approved ones skip the label-distance and leave-one-out filters, sort first and are exempt from the caps. `realizeRoutine(model, lib, {curation})`: rejected never cast, approved +0.45 score, relabelled count as the new pose.
- API: `GET/PUT /api/motion-curation` (atomic write), `/api/motion-library` serves the curated library (`?curated=0` = as built), `GET /api/motion-library/frame?clip&member&t` = ffmpeg seek + crop around the member's keypoints, jpeg cached under `$KC_MEDIA_ROOT/cache/curation-frames/` (max 4 ffmpeg at once, `KC_FFMPEG` overrides the binary). Local only; cache and curation file are never committed.
- Page `/create/library` (link "동작 검수" on `/create`): per move a grid of snippets, source still next to the silhouette of the same instant, label dropdown, quality, clip / member / time, progress per move and overall, filter 대기/전체/승인/제외. Keyboard: arrows move, A approve, X reject, 1-9 / R relabel (type the pose number, two digits for 10+), B exclude this clip+member everywhere (listed under "제외 규칙", removable), U clear a decision, Z / Ctrl+Z undo. After a decision the focus jumps to the next pending card. Saves 300 ms after the last change.
- Fixed on the way: the realizer's nearest-pose fallback looked up the snippets of the *mirror* pose when the mirror image was the closer match (empty list -> crash); latent, found by a curation test.

**Review I did through the page** (judged on 288 px stills; arms first, lower body only where obviously wrong): 3 moves x 40 = 120 snippets.
- 클라스프: 13 relabelled 허리 손 (the 7 hands-on-hips of clip-66:m11, plus clip-66 m4 / m6, clip-20 m6 / m9 and clip-17 m8), 10 approved (hands together at chest), 17 rejected (mic/hands at mouth in the mascot suit, opening bow with hands low, back view, a man holding a cloth).
- 기본 자세: **29 of 40 were hands-on-hips**, not neutral: relabelled; 1 approved; 10 rejected (hands behind back, ambiguous sleeves, silhouette, duplicates). So the pose estimator + label table could not tell the Korean "ready" stance from neutral, for the whole library, not just one costume.
- 로우 V: arms were right in all 40, so 20 approved; 20 rejected for lower body (kneeling x13, leg raised high x7).
Result in `motion-curation.json`: 73 approved (42 relabelled), 47 rejected, 0 bulk rules.

**Verified**
- Rebuilt the provisional library with the curation: 허리 손 move 46 snippets from 8 clips (all 73 approved kept, report `approved: 73`); unlabeled windows 1477 -> 671 because the builder now has the pose.
- Chorus check (`scratchpad/w3c-check.ts`: song A, 8 members, 4 seeds x spread 0.1/0.5/1 = 13,056 cells): old library without curation: **336 cells (2.6 %) cast `clip-66:m11` as clasp, 1,960 cells (15 %) cast a snippet I rejected**. With `realizeRoutine({curation})` on the old library and with the rebuilt library: 0 and 0; approved snippets are cast in 2,880 cells (22 %).
- `npm test` 141/141 (curation domain 6, builder 4, realize 4, hands-on-hips pose), typecheck, build clean (no turbopack warnings after scoping the ffmpeg call). Page driven by Playwright: A, X, arrows, R + 1 7, B, Z all update `motion-curation.json` as expected. Screenshots `docs/screenshots/v3-create-w3c-review.png`, `-relabel.png`: **source stills are replaced by a placeholder there** (they show club members); only silhouettes and UI are committed.

**Not done / honest**
- One reviewer (me) on small stills: pose arms judged by eye, no second opinion; the approved clasp from the blue mascot suit (clip-84:m14) are hands near the chest, not certain.
- After a rebuild the rejected snippets are no longer in the library, so the page cannot show them for undo; undo = edit `motion-curation.json` or rebuild with `--no-curation`. Review coverage is the 40 snippets per move that the builder kept (3 of 16 moves reviewed; 410 snippets left, "검수율 18 %").
- The routine generator's motif loops never schedule 허리 손; it appears via the pose picker (editor) only. clip-54-30fps is a re-encode of clip-54 so snippets appear twice.
- Pre-existing, not touched: the shared `isValidClipId` rejects ids starting with `-` (YouTube ids can), so the clip `clip-17` (30 library snippets) is missing from the library list and `/api/library/*`; the new frame route uses its own looser check (the clip only becomes a directory name, never a CLI option).
- Windows/ffmpeg: `ffmpeg` must be on PATH (or `KC_FFMPEG`); not tried on Windows.

## 2026-12-13 · A8b · analyzer agent — lower-body gate + mined 8-/4-count phrases
Code `services/analyzer/src/kc_analyzer/{legs,motionlib,motionsheet}.py`, 20 new tests (119 pytest pass). Library rebuilt: 137 moves, 940 snippets, 8.0 MB, 94 transitions (was 44 moves / 854). Sheets: `docs/rebuild/motionlib-sheet.png` (hold rows + one row per leg class) and `docs/rebuild/motionlib-phrases.png` (8-frame strips of the top 10 eight-count and 6 four-count phrases; grey figure = weak beat, red text = non-standing legs). Synthetic stick figures only.

**1. Lower body.** `legs` per one-beat snippet: stand / step-L / step-R / wide / kneel / crouch / lift-L / lift-R / null (L/R = viewer-left/right, like the arm poses). From knee/ankle height and separation in torso units, relative to the clip's standing hip-to-ankle drop (median 1.62 torso; per-clip median over members, because a per-member reference was fooled by members whose legs are often occluded); null when knee/ankle confidence over the hold is < 0.6 (472 of 2 843 accepted holds). Kneel / crouch / lift go to `kneel-hold`, `crouch-hold`, `leg-lift-L-hold`, `leg-lift-R-hold` (`pose: null`, arm pose kept in `labels`); `realizeRoutine` casts only `pose != null` holds, so it never sees them.
- Accepted one-beat holds by legs (before the per-move cap): stand 1 883, wide 146, step 44, unknown 472, kneel 139, crouch 125, lift-R 27, lift-L 7. **298 moved out of pose moves** (7 of them human-approved; they keep `approved: true` in the new moves). Per pose, moved out: low-v 87 (81 crouch), neutral 54 (48 kneel), hands-on-hips 61 (40 kneel), diagonal-left 24, t 24 (15 lift-R), high-v 17, diagonal-right 16, bow-arrow-left 10, others <= 3. Library counts per pose move before -> after: diagonal-right 23 -> 10, bow-arrow-left 10 -> 0 (all ten were kneel/lunge, from one clip, clip-36 m2; the pose now exists only inside `kneel-hold`), touchdown 18 -> 16, punch-left 23 -> 20, the capped-at-40 moves stay at 40. New moves hold 40 kneel, 40 crouch, 27 lift-R, 7 lift-L.
- `--unknown-legs drop` removes the unknown-legs holds from the pose moves instead of keeping them (default keep: unknown is not evidence of a bad lower body).

**2. Mined phrases** (`kind: "phrase"` with `beats` 8 / 4, see CONTRACT). Windows from count 1 (8) / counts 1,5 (4) regardless of labels, per-beat labels kept as metadata, `changes` = adjacent beats whose arms differ >= 25 deg, `agree` = other members on the same counts within 30 deg (mirror allowed), near-identical windows (<= 18 deg per beat, compatible legs) collapse into variants of one move (<= 3), `mirrorOf` links left/right twins (8 moves).
| | 8-count | 4-count |
|---|---|---|
| windows with a complete track (gap <= 0.2 s) and valid geometry (candidates) | 131 | 503 |
| lost: incomplete track / id-uncertain / geometry gate | 1 423 / 380 / 541 | 2 504 / 768 / 1 517 |
| static (`changes == 0`, not mined: they are holds) | 58 | 324 |
| `changes` distribution of candidates (0,1,2,3,4,5,6,7) | 58,17,17,17,15,1,3,3 | 324,70,67,42 |
| unison (`agree >= 1`) / lone | 95 / 36 | 393 / 110 |
| lone below quality 0.85 (dropped) | 15 | 55 |
| clusters = moves in library (cap 60) | 39 | 60 of 87 |
| snippets in library | 54 | 81 |
| `changes` of library snippets | 1:17, 2:12, 3:14, 4:9, 7:2 | 1:35, 2:26, 3:20 |
The 8-count windows come from 7 clips (clip-81 14, clip-84 12, clip-54 12, clip-36 6, clip-83 4, clip-66 4, clip-20 2; clip-17 and clip-82 none). Per clip counts (holds / 2-beat / 8-count candidates / 4-count candidates) are in the `--report`.

**Honest limits.** (a) The quality gates (frontal shoulder/hip width, limb lengths, confidence) reject 66 % of one-beat windows and make 8 consecutive good beats rare, so 8-count windows are allowed 2 weak beats (4-count: 1): 41 of the 54 library 8-count snippets have 1-2 weak beats (13 have none). Weak beats are listed in `weakBeats`, and they concentrate on the last beat of the window (8-count: 16 of 61 weak beats; 4-count: 31 of 44), plausibly the turn / transition into the next phrase (not checked against video), see the grey figures on the sheet. (b) Track continuity is the bottleneck (1 423 of 2 475 eight-count windows have a gap > 0.2 s; with the strict geometry gate, relaxing the gap to 0.5 s added only 8 candidates). (c) Most mined phrases have 1-3 pose changes: real, but also what a few-second song A excerpt looks like; no ground truth for "this is the choreography". (d) Leg classes are hand-set on synthetic sheets and eyeballed: kneel and stand look right, wide and step plausible, crouch and lift are mixed (some crouch examples are upright figures with short legs, one member of clip-81 appears several times in the crouch row; some lift examples are wide stances with one foot higher). The labels are therefore a coarse filter, not a measurement. (e) Parity with the web's TS builder still holds with the new filters off (3 795 snippets identical on the 9 clips, same transitions, 1 differing move label).

**Side effect to know about.** I wrote a local `ids.json` for clip-54 excluding tracklet `t46` (foreground crew member who was labelled m1 from 146 s) and re-applied it: after the fix the stills at 150/160/175/195 s no longer label that person (the other six members and the unlabelled crew in front are unchanged), clip-54 total 71.17 -> 71.21. A merge of the right-hand tracklet t52 into m1 that I had also tried is NOT kept (nothing verifies that t52 is m1: m1 is last seen at x 0.42 until 131.7 s and t52 sits at x 0.72-0.80 from 154 s); t52 stays unlabelled.

**For web-rebuild / kc-gen.** parseMotionLib accepts the file (137 moves, 940 snippets). It drops the additive fields `labels`, `legs`, `legsByBeat`, `changes`, `agree`, `weakBeats` until the types are extended (additive: optional on `MotionSnippet`). Phrase moves with `beats` 8/4 are `kind: "phrase"`; if you want the literal kinds `"phrase8"`/`"phrase4"`, add them to `KINDS` in `motion-lib.ts` and I rebuild with `--literal-phrase-kinds` (currently would fail parse). Pose-null hold moves are ignored by `realizeRoutine`; a library UI should show them (kneel, crouch, leg-lift) so they can be reviewed. Curation ids for the new moves: phrase snippet ids are `clip:member:beat+Nb`; rules (`exclude-member`, `exclude-clip`) apply, per-snippet verdicts on them are not offered by the current review page.

## 2026-12-13 · A8 · analyzer agent — real-motion library `kc-motion-lib-v1` from the corpus
`uv run kc-analyze motionlib [clipId ...] [--sheet png] [--report md] [--no-phrases] [--per-move N]` -> `$KC_MEDIA_ROOT/motion-library.json` (6.7 MB, local only). Code `services/analyzer/src/kc_analyzer/{motionlib,poses,motionsheet}.py`, 32 new tests (99 pytest pass). Contract notes added under `kc-motion-lib-v1` in CONTRACT.md.

**What it does.** Port of the web's provisional builder (same window `[beat - 0.25 p, beat + 0.75 p]`, 12 steps/beat, hip root, torso = 1, y up, quality, snap detection, arm-angle labelling, leave-one-out consensus) plus: (1) 2- and 4-beat phrases cut on counts 1,3,5,7 / 1,5, labelled by the sequence of per-beat poses; (2) trust filters from A3b/A5: person-frames with `idConfidence < 0.5` become gaps, windows overlapping `events.idUncertain` or an `id-uncertain` window are dropped, confirmed role-exempt members are skipped (clip-81 m3); (3) `motion-curation.json` applied exactly as the CONTRACT says (rejected/rules never used, explicit verdict beats a rule, approved = flagged `approved: true` + exempt from caps, label-distance and leave-one-out; `label` moves it to that pose's 1-beat hold; invalid file = `[error]`, exit 2); (4) `clip-54-30fps` skipped as a re-encode of clip-54 (same video file, shorter span). Pose table, Korean labels and mirror pairs live in `poses.py`; `tests/test_motionlib.py` parses `packages/shared-domain/src/routine.ts` and fails on any drift (17 poses incl. 허리 손).

**Result (9 clips, 14 308 one-beat windows examined).** 44 moves, 854 snippets, 99 transitions, median quality 0.92 (p25 0.88, p75 0.95, min 0.59). 16 hold moves (392 one-beat snippets), 19 two-beat moves (327 snippets), 9 four-beat moves (135 snippets). 55 snippets carry `approved: true` (35 in 허리 손, 17 in 로우 V, 3 in 기본 자세).

| clip | 1-beat | 2-beat | 4-beat | total |
|---|---|---|---|---|
| clip-17 | 26 | 3 | 1 | 30 |
| clip-20 | 32 | 12 | 4 | 48 |
| clip-54 | 60 | 81 | 21 | 162 |
| clip-82 | 3 | 11 | 10 | 24 |
| clip-66 | 27 | 15 | 9 | 51 |
| clip-83 | 22 | 32 | 14 | 68 |
| clip-81 | 79 | 62 | 14 | 155 |
| clip-36 | 67 | 39 | 15 | 121 |
| clip-84 | 76 | 72 | 47 | 195 |

Per move (snippets / clips): 기본 자세 40/6, 하이 V 40/3, 로우 V 40/5, T 40/3, diagonal-left 40/5, diagonal-right 23/5, 터치다운 18/6, 클라스프 38/5, punch-left 23/5, punch-right 11/3, 브로큰 T 12/2, 대거 9/2, bow-arrow-left 10/1, bow-arrow-right 1/1, k-left 7/1, k-right 0 (absent), 허리 손 40/6. Counts are capped at 40 per move (approved snippets are exempt from the cap), so the big moves are truncated (uncapped candidate counts are not reported).

Rejection funnel for the one-beat windows: 8 067 incomplete (track gap > 0.2 s, now also includes frames dropped for identity doubt), 9 479 quality, 2 885 id-uncertain, 492 not within 30 deg of any pose, 225 failed leave-one-out agreement, 711 lone snippets with quality < 0.85, 33 curated away; 12 827 person-frames had `idConfidence < 0.5`.

**Verified.** (a) Parity with the web builder: running the TS `buildProvisionalLibrary` and the Python port on the same 9 analyses with the new filters switched off gives the same 3 828 snippets (0 only on one side), identical quality and snapAt, keypoints within 0.01 (confidence rounding), same transitions (120), and 1 of 3 828 snippets in a different move (a near-tie between two poses). This caught a real bug in my port: JS `median` takes the upper middle element, `np.median` averages, which flipped the forearm-length gate for hands-on-hips; `_median` now matches. (b) `parseMotionLib` (shared-domain, node `--experimental-strip-types`) accepts the output. (c) pytest 99 pass; frame count `beats*12+1`, no NaN, mirror ids resolve, phrases start on the right counts, idConfidence / idUncertain / role-exempt / curation / dedupe each have a synthetic test. (d) Contact sheet `docs/rebuild/motionlib-sheet.png`: synthetic stick figures, 5 snippets (spread over distinct clips) per move at the hold frame, phrase rows show each beat; no video pixels.

**Hand-judged / limits (do not read as validated).** From the sheet: 하이 V, 로우 V, T, 터치다운, 허리 손, punch, bow-arrow and k-left read as the named pose. Labels use arm angles only, so legs are unconstrained: some diagonal-left/right examples and one 2-beat 기본 자세 phrase are crouching or stepping figures (kneeling, wide stance), and the hold of a pose can be mixed with a footwork move. clip-54 and clip-66 have the usual ID-doubt issues (A5) so some snippets may mix two people; the idConfidence filter removes the flagged ones only. Most multi-beat "phrases" are the same pose held for N beats (한 동작 반복/유지): phrases are grouped by exact pose sequence, so genuinely changing sequences are rare and small (e.g. T -> 로우 V 6, diagonal-left -> T 5); pose changes within a phrase are therefore under-represented, and "kind: phrase" does not mean a designed 8-count. Of the 73 human-approved snippets 55 are in the library and 18 are not: 17 are dropped by the objective filters (9 incomplete tracks after identity-doubt frames were removed, 7 inside id-uncertain spans, 1 quality) and 1 id belongs to the skipped clip-54-30fps re-encode; approvals bypass only label distance and consensus, not those filters (the report lists the counts). No ground truth exists for the labels; `snapAt` is the arm-rest heuristic from the web builder.

**For web-rebuild.** `/api/motion-library` can load `$KC_MEDIA_ROOT/motion-library.json` (same schema; no `provisional` flag; already curated, so `applyCuration` is idempotent on it, but `?curated=0` will not show rejected snippets because they were never built). New in this file vs the provisional one: moves with `kind: "phrase"` and `beats` 2 or 4 (snippet `kp` has `beats*12+1` frames, `snapAt` is for the first beat, ids `clip:member:beat+Nb`, `pose: null`, `mirrorOf` points to the left/right-swapped sequence when it exists), hold `label` is now the Korean pose name (was the pose id), and snippets from low-identity-confidence spans are gone. `kc-gen`'s casting should treat `kind: "phrase"` moves as optional: they are mostly sustained poses.

## 2026-12-13 · web requests (stdout stages, no-beat crash)
`[stage] probe | model-load RTMO-m | audio beat tracking | identity stitching | judgements` lines added (prefixes `[pose] [track] [id] [floor] [audio] [analyze] [done]` unchanged, documented as an interface in CONTRACT). Bug: a clip with an audio track but no beat (speech/silence: beat_this returns < 4 beats, bpm None) crashed in `analyze()` with `TypeError` on `60 / bpm`; now `stage_audio` treats an unusable grid (also from a cached audio.json) as "no audio" so beats come from motion and timing stays ungraded, `analyze()` raises a clear ValueError if it is ever called without a tempo, and the CLI prints `[error] <msg>` and exits 2 for ValueErrors. 67 pytest pass (3 new). Not tested on a real speech-only video (none in the corpus): the path is covered with a stubbed beat tracker.

## 2026-12-13 · A5 · analyzer agent — ID stability across formation changes + `idConfidence`
**Baseline diagnosis (before any change)** on `poses.raw.json`, no ground-truth labels exist, so "switches" are proxies: (a) coverage = member-frames / (frames x N); (b) "near-tie swap pairs" = two slots that took a new tracklet within 2 s of each other where exchanging them would cost about the same; (c) joins with a position jump > 1 body height; (d) unassigned person-seconds (candidate tracklets that never got an id). Causes found on clip-54: m1 was seeded from a 2 s flicker (1 % presence) while the real dancer (t8, 104 s) was locked out because the flicker overlapped it by 3 frames; the seed-time left-to-right prior penalised every re-entry after a formation change (cast left unlabelled for the last 60 s: 3 of 7 dancers had no id at t=135-200); the gap penalty (0.25 per second, uncapped) made 20 s re-entries unassignable; short fragments were placed in time order and could occupy the slot a 60 s dancer needed later.

**Changes (identity.py, offline, deterministic, no new deps):** seeds only from tracklets >= 2 s; hand-over overlap tolerated up to 0.5 s when the two tracks sit on each other; gap term capped at 4 s; left-to-right prior only within 3 s of the slot's last sighting (and 0.4 not 0.6); anchors (>= 3 s) are stitched first, short fragments fill what is left; `fill` pass kept. Then `idConfidence` (heuristic 0-1, see CONTRACT): from the continuity cost and the margin to the next-best alternative (other slot, pairwise swap with a neighbour re-entering within 2 s, unassigned look-alike track on stage at the same time), holds 1 s after the hand-over then fades; crossing (box IoU >= 0.3 with anyone) caps it at 0.45. Output: `events.idUncertain[]` (member, t0, t1, reason, minConfidence), optional `members[*].idConfidence` per window and `people[*].idConfidence` per frame (only when < 1), window tag `id-uncertain` (>= 25 % of people below 0.5). Judgement: a member with idConfidence < 0.5 in a window gets no timing credit/blame and is left out of the formation score of that window (formation is only computed with a manual floor today); arm/leg are compared against the group and are NOT changed (a swapped id does not change an angle error). ids.json merge/split count as confirmed (1.0).

| clip | | coverage % | members/frame (N) | lowest member presence % | unassigned person-s | long (>=5 s) unassigned tracks | joins | jump joins >1 h | near-tie swap pairs | flagged spans (member-s) | swap pairs flagged | jump joins flagged |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| clip-54 | before | 69.2 | 4.84 (7) | 1.0 (m1) | 372.7 | 11 | 17 | 6 | 1 | 0 | 0/1 | 0/6 |
| | after | 86.3 | 6.04 (7) | 65.6 (m3) | 135.3 | 4 | 25 | 7 | 3 | 20 (27.5) | 3/3 | 7/7 |
| clip-66 | before | 70.6 | 8.47 (12) | 39.1 | 193.8 | 8 | 35 | 5 | 9 | 0 | 0/9 | 0/5 |
| | after | 79.7 | 9.56 (12) | 65.5 | 89.5 | 5 | 40 | 11 | 9 | 28 (34.7) | 8/9 | 8/11 |

Other 7 clips, coverage % before -> after (flagged spans after): clip-36 72.0 -> 86.7 (7), clip-20 57.2 -> 68.7 (31), clip-17 49.9 -> 73.1 (106), clip-81 78.8 -> 86.4 (3), clip-83 69.5 -> 77.5 (61), clip-82 80.4 -> 84.7 (4), clip-84 75.4 -> 87.1 (70). Share of window-members below 0.5: clip-54 4 %, clip-66 8 %, others 1-25 % (clip-17, a crowded skilled-unison clip, is highest; 46 % of its windows carry the `id-uncertain` tag, the other clips 4-19 %). Total scores moved by <= 1.3 points except clip-82 25.1 -> 31.6 (more of its members are now tracked); arm/leg thresholds were calibrated before this and were not re-fitted.

**What is verified and what is not.** Verified: coverage and counts above (computed from the same raw poses, same code path), pytest (64 pass; new tests for flicker seeding, anchors-before-fragments [fails on the old code], order prior, join confidence, crossing + span reporting, window `idConfidence`/tag), all 9 analyses re-run with `reapply` and `parseAnalysisV3` OK. Hand-judged: debug stills after the changes (local only, not committed): clip-54 t=135 s now 5 labelled members + 1 unlabelled (before 3 + 3 unlabelled), t=150 6 + 1; clip-66 t=52 s still only ~5 labelled of ~11 visible (a dense mid-stage cluster, tracks merge) and clip-66 has ~15 people on stage while N is estimated at 12 (`--members 15` would be the fix). **Known wrong label:** clip-54 m1 from 146 s is the crew member crossing the front of the stage, not the 7th dancer (t52); it is flagged "ambiguous-stitch" at 146.1 s because t52 was a near-tie competitor, but it is not corrected (`ids.json` exclude `t46` would). "Switches" were never counted against ground truth: more coverage means more joins, so the proxy counts go UP while the flagged share of them is 85-100 %; flagged is not the same as correct. `idConfidence` is not calibrated.

## 2026-12-13 · A4 · analyzer agent — recall for small/far dancers (`--quality high`)
What was tried (8 frames spread over each clip, persons detected by RTMO, score>=0.25, after dark-stage enhancement; ms/frame measured while other agents were also using the machine, so absolute numbers are pessimistic, ratios are the point):

| config | clip-82 persons/frame | ms | clip-83 persons/frame | ms |
|---|---|---|---|---|
| RTMO-m full frame (current default) | 9.4 | 115 | 5.9 | 113 |
| RTMO-l full frame | 10.2 | 176 | 6.6 | 200 |
| m, 3 square tiles over the long side + full | 9.9 | 419 | 11.4 | 377 |
| l, 3 tiles + full | 10.0 | 734 | 11.4 | 714 |
| m, 5 tiles + full | 11.0 | 644 | 13.0 | 605 |
| **m, stage-band tiles + full (`--quality high`)** | 8.9 | 370 | 10.5 | 550 |

Raw person counts are NOT recall: on clip-83 the extra boxes in the tile runs are mostly audience heads at the bottom of the frame (green boxes in the debug picture), and in clip-82 the counts include stairs-top staff. The meaningful numbers are members after identity filtering (detections that persist and look like dancers):

| clip (pipeline end to end) | members | people/frame mean | frames with >=6 people | pose fps | total |
|---|---|---|---|---|---|
| clip-82 standard (full 83 s) | 5 | 4.8 | 19 % | 7.2 | 25.1 |
| clip-82 `--quality high` | **7** | **6.0** | 63 % | 2.2 | 45.2 |
| clip-83 60-120 s standard | 8 | 7.0 | - | 8.2 | 79.0 |
| clip-83 60-120 s `--quality high` | 7 | 7.05 | - | 1.1 (machine was loaded by another job, expect about 2) | 74.5 |

Reading: `--quality high` helps where dancers are small AND on a deep stage (clip-82: staircase, ~12 on stage, 5 -> 7 tracked members; still not all of them, and the leg score moves 4.2 -> 9.0 only because more members are compared). On clip-83 the standard pass already finds the ~7 dancers on the stage floor (the other "dancers" are screen reflections and audience), so there is no member gain, only 3-5x cost and more false boxes for identity to reject. Verdict: default stays `standard`; use `--quality high` for wide/far shots (clip-82-like). RTMO-l alone is +0.7-0.8 persons for 1.6x cost: not worth it by itself; tiles over the whole long side (`--tiles`) pick up audience, hence the band. Not hand-labelled: "visible" counts come from my reading of the debug pictures (clip-82 ~12, clip-83 ~7-9), not from annotation. Cost: pose stage 3-5x slower (about 2 fps vs 7-8). Pose cache key now includes `quality`; `run.json`/`pipeline.pose` records it. 58 pytest pass (stub detector tests for tile mapping, tile-border drop, band None). The three scratch clips were deleted from the library.

## 2026-12-13 · A3b · analyzer agent — role exemption is a suggestion, not a silent decision
Why (orchestrator): a struggling junior looks exactly like "57 % bad windows". Now `events.roleExempt[]` carries `status`: **suggested** (member is graded like everybody else; UI should ask), **confirmed** (member id in `ids.json` `roleExempt`: not graded, windows abstain `role-exempt`), **dismissed** (in `roleInclude`: graded, no nag), with evidence (`frac` vs `othersMedian`, `windows`, `excludedFrac`, `medianErrDeg` vs `othersMedianErrDeg`). `kc-ids-v1` gained optional `roleExempt` / `roleInclude` (CONTRACT.md), applied by `reapply`/`video`. I wrote `clip-81/ids.json {"roleExempt":["m3"]}` myself (verified on frames: blue soloist, different role); clip-66 m6 stays "suggested" (frac 0.576 vs 0.204, excluded from the same-move cluster in 51 % of windows, median error when compared 24.6 vs 19.8 deg — not looked at on frames). Note: the per-window same-move cluster test (tau 50 deg) still marks a window "role-exempt" for a member who is far from the group *in that window*; that is visible per window and unchanged. 55 pytest pass (persistent outlier stays graded + suggested; confirmed exempt; dismissed graded). All 9 analyses re-run with `reapply` and pass `parseAnalysisV3`. clip-66 total 67.3 -> 64.3 (m6 graded again).

## 2026-12-13 · A2b + A3 · analyzer agent — timing follow-ups, arm-angle noise floor
**Timing follow-ups (small)**
- (a) CONTRACT.md updated: thresholds example (arm 10/20/35, leg 7/12/20, timing 0.03/0.06/0.10), `events.beatLock`, `events.roleExempt`, tags `timing-no-lock` / others, abstain `role-exempt` — all additive.
- (b) Stop-time noise: the speed minimum already uses a sub-frame parabola. Tried (measured on the beat-lock R / circular sd of 7 clips): SG-smoothing the keypoints before stop detection is **worse** (clip-54 R 0.303 -> 0.299 (SG5) -> 0.242 (SG7)); "steepest deceleration" as the stop time is **not consistently better** (R 0.303 -> 0.292 on clip-54, 0.156 -> 0.263 on clip-17, 0.314 -> 0.270 on clip-66); `--fps 30` on the first 100 s of clip-54: R 0.391 -> 0.414, circular sd 83 -> 80 ms. Conclusion: the ~0.08 s spread is the dancers' real spread plus stop definition, not sampling noise; `--fps 30` exists but costs 2x pose time for ~4 % less spread, so default stays 15. Nothing changed in the stop detector.
- (c) `half_beat_bars()`: an 8-count bar is graded against beats **and** half-beats only if the half-beat Rayleigh test is significant (p<0.01, n>=16) and R2 - R1 > 0.15 (stops only on beats give R2 == R1); everything else uses the beat grid. Real clips almost never trigger it (clip-66 1 of 34 bars, the rest 0), i.e. "and" moves are rare in this data. `events.beatLock.halfBeatBars` lists them. Synthetic test in `tests/test_timing.py`.

**A3 - what limits arm-angle agreement (measured, not assumed)**
Method (`kc-analyze calibrate`, `calibrate.py`): leave-one-out arm error (mean of both arms' segment angle differences to the circular mean of the other members doing the same move), population = member-windows that have wrist-hold samples, groups of >=3. Skilled reference = 정모션 clips clip-20 (9 members) and clip-17 (9). clip-81 added as a stage clip. "baseline" = pre-A3 pipeline (the mirror constants are the new ones for all rows). Errors in degrees.

| clip | variant | member-windows | member median | p90 | p99 | >60 deg | window-median p50 / p90 |
|---|---|---|---|---|---|---|---|
| clip-20 | baseline | 536 | 28.6 | 68.7 | 113.0 | 13.8 % | 26.9 / 77.0 |
| | + smoothing (SG 5/2) | 586 | 28.2 | 68.0 | 113.9 | 12.5 % | 26.8 / 70.2 |
| | + confidence weights | 586 | 26.8 | 64.9 | 113.4 | 11.6 % | 26.6 / 72.3 |
| | + yaw (shoulder-width) normalisation | 584 | 25.8 | 62.2 | 105.6 | 11.8 % | 25.8 / 63.7 |
| | + hold-only (wrist < 1.0 torso/s) | 458 | 17.8 | 66.5 | 118.8 | 12.0 % | 19.4 / 47.6 |
| | + arms-only clustering | 403 | 15.5 | 51.1 | 82.3 | 7.2 % | 16.1 / 36.5 |
| | + role-exempt (= final) | 403 | 15.5 | 51.1 | 82.3 | 7.2 % | 16.1 / 36.5 |
| clip-17 | baseline | 733 | 18.4 | 53.6 | 77.3 | 6.3 % | 19.4 / 45.9 |
| | + smoothing | 796 | 18.3 | 51.5 | 76.1 | 5.7 % | 18.4 / 45.3 |
| | + confidence weights | 796 | 16.9 | 47.4 | 76.5 | 4.1 % | 16.8 / 39.6 |
| | + yaw normalisation | 792 | 17.1 | 47.4 | 83.5 | 3.3 % | 16.8 / 35.5 |
| | + hold-only | 653 | 14.1 | 50.9 | 95.2 | 5.8 % | 13.7 / 43.2 |
| | + arms-only clustering | 592 | 12.9 | 39.7 | 82.7 | 3.5 % | 13.5 / 36.0 |
| | + role-exempt (= final) | 592 | 12.9 | 39.7 | 82.7 | 3.5 % | 13.5 / 36.0 |
| clip-81 | baseline | 1026 | 11.5 | 37.5 | 83.5 | 3.7 % | 10.7 / 19.9 |
| | + hold-only | 936 | 7.6 | 25.3 | 87.3 | 2.4 % | 7.9 / 14.9 |
| | + arms-only clustering | 883 | 7.1 | 16.0 | 43.6 | 0.1 % | 7.5 / 13.1 |
| | + role-exempt (= final) | 646 | 6.5 | 11.4 | 22.6 | 0.0 % | 6.9 / 10.3 |

What this says (honest reading):
1. Keypoint smoothing, confidence weights and yaw normalisation each help only a little (median -0.5 to -2.5 deg, p90 -2 to -5); yaw normalisation helps on clip-20, is neutral on clip-17. The random per-frame pose jitter is therefore small compared with the rest.
2. The big effects are structural: **hold-only** (median 28.6 -> 17.8 and 18.4 -> 14.1: errors while the arm is still moving are mostly timing, not pose) and **arms-only clustering** (the old "same move" test averaged arms with legs, so members doing a clearly different upper-body move still got compared; this removed most of the 100-140 deg tail: clip-81 p99 83 -> 44).
3. The remaining skilled-clip errors (median 13-16, p90 40-51) are not pure noise: the 정모션 clips have roles/sub-groups (e.g. lead in black costume vs red) and members are compared against a group mean; frames checked on clip-20 show different arm shapes in the same window. So these numbers are an **upper bound** of the pose-noise floor, and the arm-thresholds are calibrated to it on purpose.
4. **Persistent off-role members** (clip-81 m3, the soloist in the blue costume: jumping at 13.7 s, crouched on the floor at 9.1 s, standing with arms down at 79.8 s — checked on debug frames) produced the "114-145 deg" drill-card values. `role_exempt()`: a member whose share of windows with worst arm error > 60 deg (or that is excluded from the main same-move cluster) is >= 25 % **and** >= 2.5x the median of the other members (>= 40 windows, >= 3 members) is not graded, windows show abstain `role-exempt`, and `events.roleExempt` lists them. clip-81 m3: 57.5 % vs others' median 7.5 %; clip-66 m6: 57.3 % vs 20.4 % (not looked at on frames, so unverified whether that is a real different role); nobody exempt on the other 7 clips. A one-off big error is still graded (cluster threshold 50 deg), a uniformly noisy group exempts nobody (test).
5. Calibrated thresholds (explicit in `judgements.thresholds`): arm 10/20/35 (was 10/20/30), leg 7/12/20 (was 5/10/15). Basis: pooled skilled-clip hold-only errors (995 arm / 4447 leg member-windows) p35/p65/p85 = arm 10.1/19.1/35.8, leg 6.8/11.8/20.8 => a skilled group lands on 34/32/17/16 % PERFECT/GREAT/GOOD/MISS (arm) and 37/29/18/16 % (leg). MISS is therefore "worse than ~85 % of skilled agreement", PERFECT "inside the noise floor". The legs thresholds were clearly below the noise floor (skilled leg p35 = 6.8 deg).
6. Mirror: `MIRROR_RATIO/GAIN` tightened 0.7/10 -> 0.6/20 deg. Check (no ground truth, structural): in windows with a flipped subgroup, how often do the flipped members form a pure left/right block by stage x? At 0.7/10: clip-54 67 of 153 (chance 55), clip-66 42/156 (19), clip-20 86/163 (46), clip-17 47/178 (33); at 0.6/20: 52/104 (39), 33/107 (13), 81/125 (36), 43/144 (26). So part of the mirror flags are real left/right mirror structure (clearly above chance on clip-20 and clip-66), part look chance-level; 4 spot-checked frames of clip-20 and 4 of clip-54 were inconclusive by eye. Not claimed as verified.
7. Drill cards (worst-|armErrDeg| windows of clip-81; "before" all m3, 77 windows > 90 deg, median |err| 22.3, 239 windows > 60):
   - before: t=40.58 m3 armErr -145 pattern unison limbs {'lArm': 'MISS', 'rArm': 'GOOD'} total 27.78
   - before: t=39.76 m3 armErr -144 pattern level limbs {'lArm': 'MISS', 'rArm': 'PERFECT'} total 75.0
   - before: t=13.76 m3 armErr +144 pattern unison limbs {'lArm': 'MISS', 'rArm': 'MISS'} total 40.0
   - before: t=81.89 m4 armErr +144 pattern level limbs {'lArm': 'MISS', 'rArm': 'MISS'} total 0.0
   - before: t=79.80 m3 armErr -143 pattern unison limbs {'lArm': 'MISS', 'rArm': 'MISS'} total 45.0
   after (796 judged member-windows, **none > 60, median |err| 7.7**, max 49):
   - after: t=9.06 m5 armErr -49 pattern unison limbs {'lArm': 'PERFECT', 'rArm': 'MISS'} total 75.0
   - after: t=8.82 m5 armErr -42 pattern unison limbs {'lArm': 'PERFECT', 'rArm': 'MISS'} total 75.0
   - after: t=9.06 m4 armErr +40 pattern unison limbs {'lArm': 'PERFECT', 'rArm': 'MISS'} total 70.0
   - after: t=9.55 m5 armErr -37 pattern unison limbs {'lArm': 'MISS', 'rArm': None} total 40.0
   - after: t=9.55 m4 armErr +37 pattern unison limbs {'lArm': 'MISS', 'rArm': None} total 32.5
   Eyeballed on debug frames: the three "before" cards (t=40.6, 13.7, 79.8 s) are all the blue soloist m3 doing a different move; the three "after" cards (t=9.07, 9.53, 83.6 s) are m4/m5 whose right arms really differ by ~40-50 deg (m5 extends the arm higher than m4 / m1 / m2 at 9.07; at 83.6 the arms are at different heights) — plausible, not absurd.
8. Totals after the whole A2+A3 change (reapply, same poses): clip-54 70.8, clip-66 67.3, clip-36 58.7, clip-20 64.0, clip-17 63.9, clip-81 73.1 (arm 95.5: hold-only + exempt soloist), clip-83 74.6, clip-82 25.1 (leg 4.2: kneeling/level stage clip, untouched), clip-84 74.1.
- Not done / limits: hold-only grades fewer windows (arm graded in ~80 % of the windows of the skilled clips); arms pointing toward the camera cannot be corrected by yaw scaling; the noise floor is an upper bound (see 3); identity errors (A5) and missed small dancers (A4) still feed straight into these numbers; mirror detection not validated against labels.
- Code: `smooth.py` (SG, yaw), `analyze.Options` (switches; `Options.baseline()`), `analyze.role_exempt`, `calibrate.py`, `kc-analyze calibrate`, `pipeline.load_for_analysis`; 54 pytest pass.

## 2026-12-13 · W3b · web-rebuild agent — 칼군무 polish
**Built**
- Unison (`realize.ts`): members with the same pose in a count share ONE real snippet; the mirror pose uses the exact mirror image of the same source snippet (`flip`, id `~m` now toggles); a held pose keeps the snippet most holders already use. Per-member variation is only a rigid +-2.5 deg rotation of the arm chains (seeded per member and count). New "칼군무 / 보통 / 느슨" control (`spread` 0.1 / 0.5 / 1: noise +-3 / +-5 / +-8 deg and, at "느슨", an own snippet per member as before).
- Pose fit: snippet choice now also prefers holds whose arm angles are close to the canonical `POSE_ARM_ANGLES` of the label (-fit/90 in the score). Measured with the real local library at the beat, 8 members, unison: arm error vs the label median 14.6 -> 7.1 deg, p95 24.6 -> 16.5 deg (n=240; this is arm-angle agreement with the angle table, not agreement with a human judge).
- Lower body: feet are planted (legs pulled 90 % towards the snippet's mean stance on hold, 85 % bounce, 55 % steps, 30 % march/jump), `bounce` = pelvis dips 8 cm on the beat with knees opening, `jump` = 24 cm hop, `march` = alternating foot lift; step-left/right and v-step are only planted (no weight shift yet).
- Silhouette: fuller limbs, shoulders, hips; skirt hangs under gravity, scalloped hem with a slight ripple, swings against floor velocity and flares when the pelvis drops (`vx`, `vy` from `sampleMember`).

**Label <-> pose bug: cause and fix.** `v3-create-w3-page.png` was taken at 27.90 s, 60 ms before count 1 (27.96 s). The dancers start the snap into a count 0.17 s before its beat, so they were ~65 % into the move to count 1 (dagger) while the HUD digit and inspector still said count 8 (T). Not a wrong snippet or another routine. Fix: the pose chip now follows what the dancers are doing (look-ahead 0.17 s, tooltip says so); the count digit and the inspector highlight stay exactly on the beat. Tests: realized arm pose vs `POSE_ARM_ANGLES[routine pose]` < 14 deg at every count time and at +0.3 count (synthetic library, spread 0 and 0.5), and a local-only test with the real library (median < 25 deg, p95 < 45 deg; skipped when no local library).

**Side-by-side with the source video** (scratch only, faces; `scratchpad/shots/realism/sbs.png`, script `realism.ts`): for 6 poses, video frame at the snippet's arrival time with its keypoints | source snippet silhouette | what the stage shows. T, low-V, diagonal-left, high-V and touchdown follow the video (arm angles and legs). One clearly wrong: `clip-66:m11` labelled `clasp`: the dancer has hands on hips with big puffed sleeves, the pose estimator put the elbows/wrists at the chest, with confidence 0.83-0.97, and the other dancers of that clip get the same error, so neither the confidence filter nor the leave-one-out consensus can catch it. The silhouette is faithful to the keypoints, not to the person. Provisional library only; needs checking against the video before A8 data is trusted.

**Verified**: `npm test` 126/126 (realize 15 incl. unison/mirror/spread/label/bounce/plant, silhouette 2, fixed-id toggling), typecheck, build. song A chorus counts 1-8 at -120 / 0 / +120 ms (`docs/screenshots/v3-create-w3-seq-1-4.png`, `-seq-5-8.png`, `-page.png`, `v3-create-w3b-formation-move.png`): members with the same pose now show the same arm shape (T line on 4 and 8 is clean), before there were visible per-member differences.

**Not done / honest**: knee bounce, jump and march are verified by tests and numbers but not judged on video-like motion (still frames only); step-left/right have no weight shift; the unison snippet is one real person's version (their elbow sag is now shared by everyone), no mean-of-top-k; a mirror bar of a pose with no mirror twin in the library falls back to the nearest pose.

## 2026-12-13 · W3 · web-rebuild agent — real-keypoint silhouette dancers on `/create`
Direction (orchestrator, user): generation must be built from real human coordinates and shown as readable 2D silhouettes; the angle-table dolls and the huge pompoms were wrong. The S5 shell (song bar, timeline lanes, 8-count inspector, lock/regenerate, exports) is kept; only the dancers and their data source changed.

**Built**
- `packages/shared-domain/src/motion-lib.ts`: types + `parseMotionLib` (JSON-path errors, frame count = `beats*stepsPerBeat+1`, known pose ids, `mirrorOf` must exist) + `mirrorMotionSnippet` (COCO left/right swap, x negated) for the `kc-motion-lib-v1` contract. Synthetic fixture `test/fixtures/motion-lib.min.json` (generated by `scripts/make-motion-lib-fixture.ts` from the angle table; used only by tests, clearly not real data).
- `packages/kc-gen/src/motionlib-build.ts` + `scripts/build-provisional-motionlib.ts`: development stand-in for the analyzer's `kc-analyze motionlib` (A8). Cuts one-beat windows `[beat-0.25p, beat+0.75p]` per member from `library/*/analysis.json` (only clips with a measured beat grid), normalises (hip-mid root, torso = 1, y up), rejects low confidence / small people / side-on bodies (shoulder width < 0.38 torso in any frame) / implausible limb lengths, labels by nearest of the 16 poses on mean arm angles of the hold frames (arm side from image position, <= 30 deg), `snapAt` from the arm-speed peak, <= 40 snippets per pose spread over clips/members, `transitions` from consecutive labelled counts. Output `$KC_MEDIA_ROOT/motion-library.provisional.json` (**local only, derived from club videos, never commit**). **Leave-one-out consensus** (orchestrator request): windows of all members cut at the same beat are compared; a snippet is kept only if its mean hold arm angles are within 40 deg of the closest OTHER member (their mirror image counts too, for mirror/alternating patterns); with fewer than 2 others on that beat only quality >= 0.85 survives. Run on the 10 clips currently in the library: 15,921 windows -> 10,226 incomplete tracks, 10,851 below quality, 54 too small, 1,477 unlabelled, **239 disagree, 842 unverified**; 15 of 16 poses present with 2-40 snippets (k-right now 0 and bow-arrow-right 2: cast from the mirror pose; k-left 6, broken-t 8, punch-right 9, dagger 14), 103 transitions, 1.5 MB. The effect of the filter on realism was judged by eye only (the chorus sequence looked the same, no needle bodies/odd outliers); it is not measured against labelled ground truth.
- `packages/kc-gen/src/realize.ts` `realizeRoutine(model, library, {seed})`: per member and count picks a real snippet (pose match incl. mirrored snippets of the mirror pose, quality, variety over the last 4 counts, observed-transition bonus, seeded hash tie-break; a held pose keeps its snippet), flags `substituted` when only a nearest pose exists. `sampleMember(t)`: the snippet's arrival frame is placed on the count time and the previous pose is blended into it over 0.17 s (<= 45 % of a count) with a sine ease-out, limbs blended as angles+lengths so they stay rigid; afterwards the real micro-motion of the snippet plays. Ground = lowest ankle, so knee bends lower the pelvis; formation position from `memberStagePosition` (smooth moves between formations) with a procedural foot lift while travelling; member scale 0.48 m torso +-6 %.
- Web: `GET /api/motion-library` (`motion-library.json` from the analyzer if present, else the provisional file, 404 + build command otherwise); `silhouette.ts` (pure geometry: tapered limb capsules around COCO-17, torso polygon, pleated skirt hanging under gravity, head/hair/ponytail, translucent small pompom bursts at the wrists drawn on top so they never hide the body), `stage-geometry.ts` (perspective floor, 8 x 4 m, draw order), `SilhouetteStage.tsx` (one canvas: dark stage, floor shadow + member-colour ring, silhouettes back to front, optional COCO skeleton / member numbers, top-view formation inset). Orange "임시 라이브러리 · 영상 N개" chip while the library is provisional, "대체 동작 N칸" chip when poses had to be substituted. `/create` merges the S5 shell with W1 (`BeatsJob`, 1-count shift, `?song=&t=`, clock `subscribe`). Deleted: `CountHud.tsx`, `BeatStrip.tsx` (W1 count strip; the S5 timeline lane + stage HUD replace them, still in history at ce757ae).

**Verified** (macOS, Chrome for Testing 1440x900, `npm run dev`)
- `npm test` 118/118 (new: motion-lib 3, realize 9 incl. snap lands exactly on the beat, rigid blend, <= 0.2 m/frame joint displacement at 120 Hz over a whole routine, deterministic per seed, mirrored casting, substitution flag, stage bounds; builder 9 incl. side-on rejection and leave-one-out; stage geometry 4; fitBpm 1), `npm run typecheck`, `npm run build` clean.
- Looked at the frames: song A chorus (bar 9 of the grid, 27.96 s, V formation, 8 members) counts 1-8 at beat -120 / 0 / +120 ms by seeking: `docs/screenshots/v3-create-w3-seq-1-4.png`, `-seq-5-8.png`; real-time playback at 0.5x, one frame 40 ms after each HUD change: `v3-create-w3-play.png`. People read as cheerleaders (T, clasp, dagger, diagonal, V, touchdown recognisable); at -120 ms they are mid-snap, at 0 ms the pose has landed (count 4 and 8 = T across the line), +120 ms holds with natural sway. Also `v3-create-w3-page.png` (full page), `-skeleton.png`, `-20members.png`, `-nolib.png` (library missing -> Korean message + command).
- Found while looking: a side-on snippet rendered as a needle-thin body with a sheared skirt -> side-on filter added and the skirt now hangs from the hips under gravity. Quartic snap ease-out gave 25 m/s wrist speed at the start of a snap -> sine ease-out (<= 0.2 m per 8 ms frame).
- rAF interval in headless Chrome while playing: median 16.7 ms / p95 16.8 ms with 8 and with 20 members (software rendering, so only a lower bound for a real GPU).

**BPM display** (orchestrator FYI, 848e384): older `beats.json` carry a quantised `bpm` (song A 158.16). `readBeats` now re-fits the tempo from the beat times (`fitBpm`, least squares over beat index; refuses < 16 beats or drifting grids): song A 156.99, song B 156.02. The stored `beats.json` files are not rewritten (a count-offset save would persist the fitted value). Note the fit is a single-tempo line fit, so it may differ slightly from the analyzer's robust fit (not compared for song B); beat times themselves are unchanged.

**Known gaps (not hidden)**
- The library is provisional: auto-labelled from arm angles, never checked against a human labeller; some snippets will be mislabelled (e.g. a low V vs a clasp) and k-right / bow-arrow-right have few samples. Quality filters are heuristics. The orange chip says so on screen.
- The 하체 스텝 lane is informational in W3: legs come from the chosen real snippet (whatever the dancer did on that beat), not from the step table. Walking between formations uses a procedural foot lift.
- Casting is per pose, not per phrase: no multi-beat snippets/transitions yet (`moves[].kind` is always `hold`, `beats` 1). A real A8 library with phrases would improve continuity.
- 8-count editor glyphs (`PoseGlyph`) and the `기준 안무` / `.md` exports still use the angle table (W4/W5 scope); the reference JSON is not yet built from real keypoints.
- Front view only, no depth cue for limbs towards the camera; dancers face the audience (no turning). Audio was not listened to; beat alignment relies on the W1 measurements.

## 2026-12-13 · A1 + A2 · analyzer agent — samples with audio, timing validity
**A1** (cfaa225): the 4 legacy samples were 15 s video-only excerpts; re-downloaded in full with audio into `KC-local/corpus/` (added to `manifest.json`, kind=performance) and re-analyzed with `--force`. Bug found on the way: `library/<id>/video.mp4` stayed a symlink to the old 15 s file (first re-run silently reused it) -> `link_video` now replaces a stale link; caches built from a replaced source need `--force`. All four have `pipeline.beats = beat_this final0`, pass `parseAnalysisV3`. Timing is non-null on 2 of 4 (clip-81, clip-83); clip-82 and clip-84 have no significant beat lock (R 0.05 / 0.01, p 0.5 / 0.8) so timing is deliberately `null` (tag `timing-no-lock`). The 4-clip target "non-null timing" is therefore **not** met for those two, on purpose.

**A2** (d1e065a) — why the old metric was invalid: errors were taken to the nearest *half-beat* with 0.08/0.16/0.24 s thresholds; at 158 BPM the half-beat period is 0.19 s so no stop can be farther than 0.095 s -> everything PERFECT/GREAT, unrelated grids scored 96.
- Real stops are phase-locked at **beat** rate (Rayleigh R 0.15-0.36 on 5 clips) but not at half-beat rate (R 0.04-0.13), so errors are now measured to the nearest beat. Thresholds `timing` = 0.03/0.06/0.10 s (`judgements.thresholds.timing`; CONTRACT.md example still shows the old numbers, the file's values are authoritative). Random phases now average ~39-42 points (GOOD), per-clip chance simulated in `nulltest`.
- `events.beatLock` (additive, not in the TS parser yet): `{n, R, Z, p, offsetSec, periodSec, graded}`. Timing is graded only if Rayleigh p<0.01, R>=0.10 and n>=30; otherwise `timing: null`, window tag `timing-no-lock`. When graded, the clip-level offset (mean phase x period = camera/audio latency + detector lag; ranged -0.08..+0.14 s over clips) is removed and reported, because a constant shift cannot be told apart from latency; it is NOT silently hidden.
- `kc-analyze nulltest <clipId...>` (also run by `debug`) writes `KC-local/debug/<id>/nulltest.{md,json}`; code in `timing.py`, tests in `tests/test_timing.py` (synthetic + real clip-54 when present, 47 pass).
- **Margins on the song A clip clip-54 (157.89 BPM, 1332 stops):** true grid R=0.303 (Z=122, p~1e-53), grids x0.94 / x1.06 R=0.046 / 0.022 (not significant) -> R ratio x6.5; calibrated points true 55.0 vs tempo-wrong 43.2 / 39.0 vs chance 39.3 (+11.8 / +15.6); +-1/4-beat shifts keep R but the offset becomes -0.109 / +0.079 s (true -0.015 s) and raw points fall 54.6 -> 32.5 / 41.7 (+12.9 vs best shift). Other song A (clip-66): R ratio x6.6, calibrated +11.8; but true-grid offset is +0.137 s, so raw ¼-shift is *not* worse there (offset cannot be separated from latency).
- Other clips (R true / best wrong-tempo): clip-36 0.356/0.077 (x4.6), clip-81 x3.4, clip-83 x2.7, clip-20 x2.1 (a +6% grid still has R=0.106), clip-17 x1.1 (tempo scan peaks at s=1.02, i.e. beat_this tempo is ambiguous by ~2% there). Independent tempo scan x0.7-1.4: peak exactly at 1.00 for clip-81, clip-83, clip-54, clip-66, clip-36 (the audio grids are validated by the motion), no peak for clip-82 / clip-84.
- Effect on scores (reapply, same poses): clip-54 total 66.4 -> 58.9, clip-66 63.1 -> 52.0, clip-36 62.7 -> 57.2, clip-20 59.4 -> 51.5, clip-17 64.8 -> 58.3 (timing ~96 -> ~40-55).
- **Tempo check (orchestrator question: song A 158 vs 167 BPM)** — found a bug and an answer. `robust_bpm` assigned beat slots by rounding `(t - t0) / median_gap`; the median gap is 20 ms-quantised (0.36 / 0.38 / 0.40 s), so once it is ~1 % off the true period the slots slip once every ~90 beats and the fit returned the quantised value (157.89 / 166.67 / 150.0 were just 60/0.38, 60/0.36, 60/0.40). Slots now come from accumulated rounded local gaps (test with 165 BPM x 200 s); cached audio.json is recomputed on load. Corrected tempos: clip-54 157.0, clip-36 156.9, **clip-66 165.0**, clip-17 163.9 (other song), clip-20 150.0. Beat residuals after a linear fit are 11-17 ms sd (one 20 ms frame) with no drift or half/double jumps (clip-17 has 4 missed-beat gaps, 1 in clip-54). Independent checks agree: onset-envelope autocorrelation peaks at lag 38 frames (157.9) for clip-54/clip-36, 36 frames (166.7) for clip-66, 37 (162.2) for clip-17, and the motion beat-lock Rayleigh R is 0.30 at clip-66's own grid. So the ~5 % difference of clip-66's song A is a real arrangement difference, not a beat-tracking error. (ACF also has a peak at half tempo with equal height on every clip: half-time ambiguity is inherent to the music, the grid is kept at the faster pulse the dancers move on.) clip-32 / clip-44 (other song A) not analyzed yet.
- Limits (observed, not fixed): per-stop timing is noisy (circular sd ~0.09 s at R 0.3; 15 fps sampling = 0.067 s), so a single stop says little and only aggregates are meaningful; half-beat ("and") moves are scored against the beat and look like errors; scores are still not validated against human judging.

## 2026-12-13 · W1 · web-rebuild agent — `/create` step 1: song, real beat grid, audio-driven counts
Scope change (orchestrator, user): work in tickets (BACKLOG.md) and drop the R3F capsule-mannequin plan. The S5 entry below describes the superseded 3D stage; its `Stage3D`/`mannequin`, the `three`/`@react-three/fiber` deps and the four 3D screenshots are removed. The kc-gen S5 code (song/motion/reference), `lib/create/{edit,estimate}.ts`, `Timeline.tsx`, `Inspector.tsx`, `PoseGlyph.tsx` stay in the tree **unused by the page** until W2-W4 decide what to keep.

**Built**
- `/create` is now only: song chips + upload -> beat grid -> big 1-8 count HUD (`CountHud`, written to the DOM from the audio clock's own animation frame), whole-song strip (`BeatStrip`: waveform, every beat with its count, bar starts with time, click = seek, snaps to the nearest beat) -> transport (Space, arrows = 1 count, Shift+arrows = 8 counts, 0.5/0.75/1x) + metronome (count 1 = high tone). Deep link `/create?song=<id>&t=<sec>`.
- Missing beats: `POST /api/songs/<id>/analyze` runs `uv run --project services/analyzer kc-analyze audio <song> --out <tmp>` as a background job (`jobs-core.ts`, one per song, 15 min timeout, tail of stdout/stderr, validated with `parseBeats` and renamed atomically to `songs/<id>/beats.json`); `GET` returns `{state, elapsedMs, tail, error, command}`; the page starts it automatically once per song and polls every 0.8 s. The CLI prints nothing while it runs, so progress is an indeterminate bar + elapsed seconds, not a percentage. Failure shows the error, the output tail and the exact command; `uv` is found via `KC_UV`, `~/.local/bin/uv`, then PATH; the analyzer dir via `KC_ANALYZER_DIR` or by searching upwards for `services/analyzer`.
- "1카운트 위치 맞추기": `PUT /api/songs/<id>/beats {countOffset 0..7}` rebuilds the counts with the analyzer's `build_counts` rule (`lib/create/grid.ts`) and saves it, so a wrong count-1 can be fixed by a club member without a terminal. (`kc-analyze audio --count-offset` is the CLI equivalent.)

**Verified** (this machine: macOS, Chrome for Testing 1440x900, `npm run dev`)
- `npm test` 92/92 (5 new: count rebuild vs analyzer rule, binary search, JobRegistry success/dedupe/exit code/invalid output/ENOENT/timeout), `npm run typecheck`, `npm run build` clean.
- Job flow against a temp `KC_MEDIA_ROOT` with only `<song-b>.mp3`: page showed progress, `kc-analyze audio` finished, grid opened by itself (~9 s from page load to HUD, of which ~5 s analysis for a 55 s clip). With `KC_UV` pointing nowhere the job ends as `failed` with a Korean message + the command (screenshot).
- Timing, song A (158.2 BPM) and song B, in-page rAF logger, raw `audio.currentTime` read in the frame in which the HUD digit changed: change happens 2-16 ms after the beat time (median 9 ms, n=35; song B median 10 ms, p95 17 ms, one 73 ms outlier caused by a 240 ms main-thread stall; at 0.5x median 6 ms, max 12 ms). Digit always equalled the analyzer's count at each change (79 of 79). Chrome updates `audio.currentTime` every ~16.6 ms, so ~1 frame is the floor.
- Metronome scheduling (wrapped `OscillatorNode.start`, predicted audible time in audio-time vs nearest beat): 36 clicks, median +5 ms, max +14 ms (song B median +6 ms, max +16 ms; 0.5x median +1.5 ms). Count-1 clicks use the high tone (5 of 36). This is scheduling accuracy only: the actual output-device latency is not compensated and the sound was not listened to.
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
- API checked with curl (list, beats, Range 206/416, traversal 404). Playwright (Chrome for Testing, swiftshader) at 1440x900: song A playing (audio.currentTime advances, HUD count matches), song B loads (157.9 BPM), 0.5x sets playbackRate, pose edit -> auto-lock, regenerate bar and full regenerate keep locks, both downloads fire, no console errors (only THREE.Clock deprecation and swiftshader ReadPixels warnings).
- Exported song A reference JSON passes `parseAnalysisV3` and opens in `/analyze/<id>` (stage mode, 8 synthetic skeletons, floor distances; all judgements null by design).
- Screenshots: `docs/screenshots/v3-create-{front,skeleton,top,sequence}.png` (synthetic mannequins only, no real people).

**Gaps / not verified**
- Not done: a `reference` overlay inside the analyze player (reference JSON is only loadable as a clip); next step = compare a real clip against it per count.
- Not verified: upload route in browser, Windows/Safari, real-GPU performance (only software GL; 20 members renders but frame rate unmeasured), audible metronome.
- Section labels come from a loudness rule, not the analyzer's "구간 A/B" labels or a learned model. Songs are ~55 s clips. Mannequin is a low-poly primitive figure (no faces, small notches where skirt meets torso); pompom is 90 instanced streamers. "Realism" was judged by eye only; no user study.
- The generator is rule-based over the existing 16 poses / 7 steps, not learned from the corpus keypoints yet (that is the planned S6 step).

## 2026-12-13 · S2b · analyzer agent — corpus `batch` + generalization check
- `kc-analyze batch <manifest.json>`: resumable (skips clips that already have `analysis.json`, `--force` redoes), continues after a failed clip, prints and writes `KC-local/library/batch-summary.{md,json}` (members, BPM, total/arm/leg/timing, grade counts, seconds). Video paths are resolved to absolute, so ids like `clip-17` work (pass `--only=clip-17`).
- New: `drop_duplicate_tracklets` (a tracklet that mostly shadows a stronger one is dropped before slot seeding, so ghost detections can no longer occupy a member slot) and a stronger frame-level duplicate test (box nesting / keypoint overlap).
- Run on 4 unseen performances (incl. the dash-id clip clip-17: 161 s, 9 members, 167 BPM, total 64.8, 10 min) (RTMO-m, CoreML, 15 fps; 4-10 min each): clip-20 (114 s, 9 members, 150 BPM, total 59.4), clip-66 (100 s, 12 members, 167 BPM, total 63.1), clip-36 (128 s, 4 members, 158 BPM, total 62.7). All four pass `parseAnalysisV3`. Observed, not verified against ground truth: member counts were estimated automatically (clip-36 4 matches the visible 4 dancers; the other two not hand-counted), 13-26 leftover tracklets per clip (coverage per member 55-90 % of frames), staggers/transitions are sparse, timing score is high (95-97) for every clip regardless of content, so it is not discriminative at 150-170 BPM. Scores are not comparable to human grading; nothing here is validated.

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
| clip-81 front (15 s) | 5 (all 5 on stage) | 3/39/30/0 | 66.4 | 0 x-order violations, 0 position jumps, 4.9 members/frame |
| clip-83 stage (15 s) | 5 | 19/33/11 (+8) | 48.4 | only 5 of ~9 dancers detected (side dancers lost in lights); 2 skeletons on one body at some frames |
| clip-84 wide (15 s) | 16 | 12/47/0 | 59.7 | drummer correctly left unassigned (`t19`); dense row, IDs stable by eye over 4 frames, ~6 position jumps |
| clip-82 stairs (15 s) | 4 (of ~12) | 2/30/27 (+14) | 30.5 | weak: small far dancers + railings; low recall, tracker follows a staff member at the edge for part of the clip |
| clip-54 song A (200 s, corpus, real audio) | 7 | 62/480/379/14 (+64 incl. excluded) | 66.4 | beat_this 157.89 BPM, countOffset 1; timing 96.6 |
- Pose throughput: 6.4-9.7 pipeline FPS on M3 Pro (RTMO-m, CoreML EP, 1280x720, concurrent load varied; isolated 95 ms/frame CoreML vs 163 ms CPU); 200 s clip at 15 fps took ~7.7 min end-to-end.
- ID switches: not measurable without ground truth. Visual check of debug sheets (`~/Desktop/KC-local/debug/<clipId>/sheet.jpg`): clip-81 front stable; long clip degrades after formation changes (more `t<k>` leftovers, 17 of 63 tracklets).
- Arm error is large on real clips (median |err| 24-37 deg on 2D image-plane angles) so arm scores are low; leg median 9-11 deg. That reflects the strict 10/20/30 deg thresholds on noisy 2D pose and genuinely different roles, not a calibrated claim.

**Known gaps / honest caveats**
1. The four `samples/*.mp4` have **no audio track** -> their beats are motion-derived (or 120 BPM assumed for clip-84) and timing is ungraded. The corpus clips do have audio (verified on clip-54).
2. Timing at ~158 BPM is weakly discriminative: half-beat = 0.19 s so errors are bounded by +-0.095 s; an unrelated song grid on a sample clip still scored 96 timing. Consider quarter-beat units or stricter thresholds. 15 fps sampling (67 ms) also limits stop-point resolution; `--fps 30` doubles pose cost.
3. Pattern detection is only validated on synthetic data + eyeballing; `mirror` fired on ~15 % of windows in the 200 s clip, unverified. Wave/canon detection (arm-elevation cross-correlation) found 0-2 events per clip; no real labelled wave to check against.
4. Detection recall for small/far/overexposed dancers is the dominant error (clip-82 stairs, clip-83 side dancers); `--tiles 2` showed no gain on the one frame tried. Higher-res/RTMW or a stage-ROI crop is next.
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
- Downloaded 20 corpus clips (1080p, 1.5 GB) to `~/Desktop/KC-local/corpus/` + `manifest.json` (15 performances, 5 tutorials). song A × 5 clubs: clip-54, clip-66, clip-32, clip-36, clip-44. Caveat: the real id behind `clip-17` starts with a dash.
- Requested `kc-analyze batch <manifest>` from the analyzer agent.

## 2026-12-12 · S0c · orchestrator — pause (usage limit)
- Corpus list saved: `corpus.md` and a candidate TSV (68 candidates, top 15 + tutorials; the TSV now lives only in the private local folder).
- Agents **web-rebuild** (S1+S3) and **analyzer** (S2) were still running when the orchestrator hit its usage limit; check `git log` and their own LOG entries for how far they got. Uncommitted work may exist in `apps/studio-web`, `packages/shared-domain`, `services/analyzer` — inspect with `git status` before continuing.
- Next after S1–S3: S4 download top corpus + batch `kc-analyze`, S5 generation v3 (beat-synced, realistic humanoid), S6 README with mermaid diagrams.

## 2026-12-12 · S0b · orchestrator — dispatch
- Research done → `stack-2026.md` (RTMO via rtmlib, trackers BoT-SORT + offline stitching + ids.json, Beat This!, homography; avoid AGPL YOLO/boxmot as defaults) and the full-length reference section in `reference-aidol.md`.
- Dispatched in parallel (Sonnet 5.5, high): **web-rebuild** (S1 contract types + S3 Next.js app in `apps/studio-web`, `packages/shared-domain/src/analysis-v3.ts`) and **analyzer** (S2 `services/analyzer`, CLI `kc-analyze`). Sample-list research pending → `/private/tmp/.../scratchpad/cheer-samples.tsv` (will be copied into `docs/rebuild/corpus.md`).
- If you resume after an interruption: check `git log`, each agent's LOG entry, then continue the S-stage table in `PLAN.md`.

## 2026-12-12 · S0 · orchestrator (Claude Opus 5.5)
- Reviewed v2; wrote `PLAN.md`, `CONTRACT.md`, `reference-aidol.md`.
- Probe: `Beat This!` (`final0`, MPS, no DBN) installs on Py3.12 arm64 (torch 2.15). On local excerpts: song A 135 beats, median IBI → 157.9 BPM, 4 beats/bar; song B 157.9 BPM. v2 librosa said 152 BPM → v2 grid was off. Runtime ~90 s for both incl. model download.
- Research agents running: 2026 pose/track/beat stack survey; univ. 응원단 sample list (→ scratch TSV); reference video `ref-05`.
- Next: S1 contract types, S2 analyzer, S3 web rebuild (parallel).

### 2026-12-17 — tracking review fixes and entrance/exit trimming (Codex review of abcb63c; Gemini trackfix, checked by Claude)

**Stitching edge-case fixes and rule-based entrance/exit exclusion** (`track_split.py`, `track_stitch.py`, `session_io.py`, `cheer_canon.py`, `canon_eval.py`, `sheet_export.py`, `packages/shared-domain/src/sheet.ts`, `apps/studio-web`). All five static-review issues were first reproduced on synthetic tracklets and fixed: (1) path-init cost is now capped to 40% of clip span with a zero-init retry and clear `ValueError` on truly empty tracks so short clips never collapse to `M=0`; (2) squad lateral extent (`x_lo_t`, `x_hi_t`) follows a local ±2 s rolling median and preserves spans moving continuously from inside so widening formations are not dropped as background; (3) anchor spans (`0.83 s` / `1.5 s`), pan/zoom windows, and floor sanity checks (`0.67 s`) are time-based rather than fixed frame counts, making 15 fps and 30 fps linking consistent (recovering 45 s of `m5` on `clip-37`, `judged 2,876 → 3,070`, and 20 s of `m1` on `clip-54`, `judged 2,505 → 2,565`); (4) `row_drift_swap` now requires second-person crossing/occupancy evidence (2D IoU >= 0.25 or partner within 0.90 m of old/new slot) so solo forward walkers are never cut; and (5) handover overlap resolution keeps the older valid pose when the incoming track's pose is NaN (multi-dancer and solo, `dups=0`). Added rule-based `detect_entrance_exit()` using in-squad count stability and 1.5 s ground-contact displacement before the first / after the last sustained stable formation; trimmed segments are excluded from swap cutting, evaluation, and formation checks and tagged `phase: "entrance" | "exit"` (the studio says the squad is walking in or out and does not grade those 8-counts). Across the five standard windows (overlays/crops re-exported): `clip-54` 0.852 (trim 1.50 s start, bar 1 excluded, cuts 4 → 3, dups 0), `clip-76` 0.812 (trim 3.87 s end, bars 29–30 excluded, cuts 7, dups 0), `clip-36` 0.829 (trim 8.53 s / 0.80 s outside bars, cuts 0, dups 0), `clip-37` 0.836 (trim 19.73 s / 1.00 s outside bars, cuts 0, dups 0), `clip-75` 0.804 (trim 3.00 s start before bar 0, cuts 66 → 59, dups 0, formation `pairs_hold` 104/119 = 87.4%; subsampled 15 fps check: `M=11`, `match_or_near` 0.780, `dups=0`, trim 3.20 s), `basics eval-all` unchanged at 0.693 exact / 0.730 coarse (3,418 arms), `test_invariance_and_standard.py` passes (`step diffs=0/289`), `ruff check --line-length 130` passes on all modified Python files, and `studio-web` TypeScript typecheck passes.

Open: clip-75 bars 11-12 member 9 now includes 124 frames beyond the fixed |x| > 2.70 m check (likely the true outer member after the widening rule; not yet frame-checked). A bar is only marked entrance/exit when half or more of its counts are; a single boundary count is excluded alone.

### 2026-12-17 — second tracking review: entrance/exit edge cases (Codex review of 7eb3987; Gemini trackfix2, checked by Claude)

**Entrance/exit trimming and squad-bound hardening** (`track_stitch.py`, `formation_check.py`, `canon_eval.py`, `sheet_export.py`, `packages/shared-domain/src/sheet.ts`, `apps/studio-web/src/lib/sheet/{grade,shapes}.ts`; Codex static review of `7eb3987`, reproduced and fixed by Gemini). All six findings reproduced before fixing: (1) `sheet_export.py` now compares a cached `*_canon.json`'s `trim.active_range` against the current session (re-decoding on mismatch) and derives `phase` from `S["active_range"]`, so `KC_TRIM_EDGES=0` cleanly disables trimming even with an existing `KC_TRIM_EDGES=1` cache; (2) `detect_entrance_exit()` now gates movement trimming on count instability at the edge (when full squad count already holds across the first/last 2.0 s, fast collective motion is preserved as travelling choreography rather than trimmed as entrance/exit); (3) bin count stability uses the frame fraction meeting `min_pres` (`>= 0.80`, tolerating `<= 0.30 s` glitches) instead of the per-bin minimum so a single missed frame in a 2-member clip no longer trims ~1.5 s; (4) `formation_check.py`, `canon_eval.py`, and `sheet_export.py` promote `>= 50%` entrance/exit bars to whole-bar exclusion before standing-noise estimation, centre-line priors, reference voting, and part clustering rather than only filtering outputs (excluding bar 1 on `clip-54` and bars 29–30 on `clip-76` upfront); (5) `compute_squad_context()` filters isolated lateral bystanders via a spacing-scaled main cluster (`max(1.80, 2.5 * squad_step)`) and caps `x_lo_t`/`x_hi_t` growth beyond global bounds to `min(1.50, max(0.80, 1.5 * squad_step))`, while `_is_outside_squad_span()` checks continuous-exit endpoints against global bounds; and (6) `parseKcSheetV1` clears `relL`/`relR` on `phase` counts while `barScore`, `fixesInBar`, and `offInBar` ignore `phase` counts regardless of `rel`. Verified on synthetic regression tests (10/10 passing), all 5 standard windows re-exported (same match-or-near on `clip-54` 0.852 / trim 1.50 s, `clip-76` 0.812 / trim 3.87 s end, `clip-37` 0.836, `clip-75` 0.804 / trim 3.00 s / `skip=37` / `ok=25,580` / formation 104/119 = 87.4%, and `clip-36` 0.828 with trim 8.00 s outside bars), `basics eval-all` unchanged (0.693 exact / 0.730 coarse on 3,418 arms), `test_invariance_and_standard.py` (`step diffs=0/289`), Node tests (308/308 full suite, run by Claude), `@kc/studio-web` typecheck, and `ruff --line-length 130`.

### 2026-12-17 — formation changes and stepping travel in generation (Gemini travel/travel2, checked by Claude)

**Formation changes and stepping travel** (`canon_grammar.py`, `generate4.py`; Gemini). Measured across 11 decoded squad windows (18.65 min total; 6 homography windows 11.01 min, 5 unique performances 9.51 min): squads spend 24.7% of member-counts travelling (22.2% on homography windows; clip-75 16.4%), moving a median 0.62 m over 3–4 counts (p90 0.47 m/count, median 1.33 foot lifts/count; directions side 51%, front-back 27%, diagonal 22%; patterns turn 46%, walking steps 20%, step-touch 13%, run on the toes 11%, chasse 10%), with 3.91 group travel events/min (3.36/min on 5 unique homography windows, 1.68/min real row-structure changes) and mostly simple travel arms (`hand on hip`, `high/low diagonal out`, `T side`). `generate4.py --writer learned` now plans a mirrored-pair-preserving formation track (`single_line`, `two_rows`, `v_shape`, `inv_v`, `three_rows`, and unison side shifts) at phrase boundaries, realises travelling members from 103 upright, foot-lifted real stepping lower-body clips (206 with L/R mirroring; `turn` and `run on the toes` omitted due to library absence; `back` has only 4 unmirrored clips), simplifies travel arms while keeping all rules at 0 violations, and locks the lower planted foot on grounded frames while placing residual distance on stance-switch and beat-boundary transfers. Verified: 200-seed x 2 regression and 50-seed formation sweeps have 0 arm/leg/clip and 0 mirrored-pair violations (4.26 group travels/min, 2.59 formation changes/min, max 0.345 m/count); arm learner lines are unchanged from `HEAD` (LOOWO perplexity reads 57.44 vs 57.64 only because a parallel tracking task refreshed `clip-76`'s canon cache); `ruff check --line-length 130` passes. On regenerated clip-75 bars 3–10 (seed 1, 8 members, two 4-count formation changes; `side_by_side` re-rendered): planted-foot slip across all 14 member-travels (620 grounded frames) dropped from median 0.664 m/s to 0.000 m/s (p90 median 0.960 m/s from beat-boundary transfers, range 0.767–2.061 m/s), frame-level mirror asymmetry is 0.000 m, and AI (Gemini) frame inspection of both travels confirms count-aligned steps, planted feet without gliding, and upright torsos (not yet judged by people).

Open (Claude, from frames): in two_rows the back row stands directly behind the front row (hidden from the audience; real squads stagger), the sheet says "stand" for travelling counts, residual distance lands on beat-boundary frames (p90 0.96 m/s, max 4.4 m/s: visible pops), and formation changes run at 2.59/min vs 1.68/min real.

### 2026-12-17 — travel and formation fixes (Codex review of 42621a7 + Claude frame review; Gemini travelfix, checked by Claude)

**Travel and formation fixes** (`canon_grammar.py`, `generate4.py`; Codex static audit + Claude frame review, reproduced and fixed by Gemini). Reproduced all 11 findings on `42621a7` before fixing (including 42/87 events mirroring an asymmetric held prior pose, 13/103 travel clips failing floor-coordinate foot lift, `two_rows` 8-member apparent cross-row gap 0.43 m, formation-change rate 2.59/min vs 1.68/min real, and true post-blend per-foot vertex slip 1.061 median / 3.962 m/s p90 masked by double-support `min()`). Fixes: (1) staggered every multi-row formation (`two_rows`, `three_rows`, `v_shape`, `inv_v`) with perspective widening (worst apparent cross-row gap across 4–11 members now 0.79 m; `two_rows` 8-member 0.43 -> 0.87 m); (2) added continuous pairwise collision checks in `plan_formation`/`check_formation` (`>= 0.55 m` plan margin) and per-frame rendered pelvis checks (`>= 0.45 m`) in `realise_squad_formation`; (3) restricted `mirror_verts` to events where every frame in `[fi0:fi1)` has symmetric arms and symmetric static endpoints (mirroring lower-body clips only otherwise); (4) measured clip `foot_lift` in floor coordinates (`max(|la_y - ra_y|) >= 0.035 m`: 95 unmirrored clips, 298 with mirror + stand-to-stand time-reversal), removed near-beat residual dumping on grounded frames, and added a differentiable MHR leg solver (`body_pose[44:62]`) pinned directly to `verts_static` endpoints and stationary footholds with a knee-forward guard and front-facing lead-foot sign (`+x -> L`, `-x -> R`, eliminating leg crossing caught on frame review); (5) measured slip per grounded foot (no `min()`) directly on final rendered vertices including entry/exit seams; (6) isolated formation/travel onto a dedicated seeded RNG stream (0 arm/sign diffs across 20 seeds x 7 squad sizes 4–10); (7) calibrated formation-change rate to 1.68/min (50-seed sweeps: 1.76/min and 1.57/min, group travels 3.38 and 3.23/min), added `travel_step` notation to `routine.json`/`sheet.txt`/captions, and read member count dynamically in the side-by-side header. Verified: `ruff check --line-length 130` passes, `verify_travel.py` and `verify_travelfix.py` report 0 arm/leg/clip, 0 mirror, and 0 collision violations (50-seed min pair dist 0.912 m), arm learner unchanged (LOOWO perplexity 57.44). On regenerated clip-75 bars 3–10 (seed 1, 8 members, `two_rows -> single_line` and `single_line` side shift): final-vertex per-foot slip across all 16 member-travels is median 0.003 m/s, p90 0.048 m/s (L p90 0.032, R p90 0.084; target < 0.15 m/s), min rendered pelvis pair dist 0.956 m, and AI (Gemini) inspection of both travels confirms staggered sightlines, matching asymmetric entry arms, count-aligned non-crossing steps, and matching step captions (not yet judged by people).

Arm held-out perplexity reads 57.44 (was 57.64) only because the tracking fixes refreshed clip-76's canon cache; the arm learner is unchanged.

### 2026-12-17 — travel follow-up fixes (Codex review of 8d2bcbf; Gemini travelfix2, checked by Claude)

**Travel continuity, fallback seam, return-step, and mirror-endpoint fixes** (`services/posebench/generate4.py`, `services/posebench/canon_grammar.py`; Codex static audit of `8d2bcbf`, reproduced and fixed by Gemini). All four review findings reproduced before fixing: (1) `_reverse_lower_clip` reversed arrays without swapping `f0`/`f1` and `lower_body_from_clips` ignored `reversed`, causing reversed/mixed non-adjacent clips to be judged contiguous and skip crossfading (join keypoint jump 0.816 m and 0.597 m); (2) in the no-static-pose fallback (`travel_root_trajectory`), 117/180 test cases had zero ungrounded frames and 180/180 fell short of `delta_xz` (median 0.626 m, max 1.025 m post-event root teleport); (3) a 4-count return after an 8-count 1.25 m unison shift exceeded `TRAVEL_MAX_STEP_M` (0.3125 vs 0.28 m/count; 1/69 events in 8-bar 50-seed, 9/283 in 16-bar 100-seed) with no collision check or 8-count extension; and (4) `sym_ends` used `atol=0.05` (passing 6/40 sampled clip-75 static frames with up to ~5 cm asymmetry) and mirrored pinned endpoint frames for `-x` members. Fixes: swapped `f0`/`f1` in `_reverse_lower_clip` and unified continuity via `_clips_contiguous()` across `lower_body_from_clips` and `plan_travel_clips`; smoothly carried any unabsorbed fallback residual across the event interior in `travel_root_trajectory` with `<= 1 mm` pre/post-event root jump assertions in `realise_squad_formation` (plus `round(..., 3)` role cache keys); enforced the shared `_travel_ok()` / `_can_expand_to_8()` rules (step cap, collision clearance, 8-count expansion, or valid half-step return) on all travels including returns and added `step_violations` to `check_formation()`; tightened `sym_ends` to `atol=0.005` (5 mm) and kept pinned endpoint frames (`v_use[0]`, `v_use[-1]`) unmirrored. Verified: `ruff check --line-length 130` passes; `verify_travelfix.py`, `verify_travel.py`, and `genfix/verify_all.py` all pass with 0 rule/mirror/collision/step violations (LOOWO perplexity unchanged at 57.44, 50-seed and 16-bar 100-seed max step 0.205 m/count); 50-seed CPU seam check across 552 moving member-travels reports 0.000000 m pre/post-event root jump (both paths) and 0.000000 m pinned-endpoint foot mismatch; end-to-end `MHRBody` `realise_squad_formation()` tests confirm 0.000000 m fallback root jump, rejection of 4 cm asymmetric static mirroring (slip p90 0.008 m/s), and 0.000000 m endpoint seam error on 3 mm symmetric mirroring (slip p90 0.020 m/s). clip-75 bars 3–10 seed 1 (8 members) notation, formation events, and selected travel clips were unchanged (0 clip diffs, `mirrored_from_role=False`), so GPU regeneration was not needed.

### 2026-12-17 — leg evaluation on the count sheet (Gemini legeval + legfix, checked by Claude)

**Conservative coarse leg evaluation and level parts on the count sheet** (`services/posebench/leg_eval.py`, `cheer_canon.py`, `canon_eval.py`, `sheet_export.py`, `test_invariance_and_standard.py`, `packages/shared-domain/src/sheet.ts`, `packages/shared-domain/test/sheet.test.ts`, `apps/studio-web/src/{lib,components}/sheet/*`, `docs/rebuild/CONTRACT.md`). Added proportion- and camera-distance-invariant coarse leg classification (`stand`, `kneel`, `squat`, `lunge`, `heel kick L/R`, `jump`, plus unjudged `moving`/`unknown`) with conservative gating so false slips are avoided: kneels require a 2D knee near the local floor line (`<= 0.16 bh`), a low hip (`<= 0.46 bh`), and `>= 0.10 s` hold (keeping mid-air tuck jumps as `jump` rather than `kneel`); jumps require both feet off their own local floor lines (`min(L, R) > 0.14 bh`, `low_foot_lift` peak `>= 0.24 bh`), a parabolic 2D pelvis rise and return (`>= 0.12 bh`) above the member's standing hip height, clean tracking across the count, and a peak after 35% of the count span (blocking step/lunge, handheld drift, occlusion gaps, and previous-count jump bleed); dark/occluded lower bodies with weak RTMW-x leg confidence (`< 0.75`), weak 3D/2D spatial agreement, or contradicting 2D vertical leg span stay unjudged (`none`). Grading is lenient on upright heels (`stand` vs `heel kick` -> `match`) and shallow crouch ambiguity (`squat`/`lunge` vs upright/kneel -> `none`), flips L/R in mirror parts, and reclassifies intentional level parts from `off` to `legGrade: "level"` (shown as no slip) for `kc-ids` `roleExempt` members or when the centre member (odd squad size) or both members of a mirror pair (`1/N`, `2/N-1`, ...) hold the same vertical leg-level difference for `2+` consecutive counts while their arms match or are near their part. Extended `kc-sheet-v1` with optional `leg`, `refLeg`, and `legGrade` (`"match" | "off" | "level" | "none"`; old sheets still parse; entrance/exit clears stray grades) and surfaced expected non-standing legs, one-line Korean leg slips, and recurring (`2+`) slips on the sheet without touching arm scores. Regenerated all 5 standard windows (`cheer_canon.py --all` -> `canon_eval.py` -> `sheet_export.py`, `KC_FPS=30` for `_f30`): arm `summary` (`judged`/`match`/`matchOrNear`) is 100% unchanged on all 5 (`clip-54` 0.8517, `clip-37` 0.8366, `clip-36` 0.8282, `clip-76` 0.8123, `clip-75` 0.8006), all 5 pass `parseKcSheetV1`, pooled leg judged share is 5,167/10,250 (50.4%), pooled leg `off` counts dropped 109 -> 36 (-67.0%: `clip-54` 6 -> 0, `clip-37` 54 -> 25, `clip-36` 8 -> 3, `clip-76` 29 -> 7, `clip-75` 12 -> 1; 0.70% of judged), and 18 counts were graded `level` (`clip-54` 2, `clip-37` 2, `clip-76` 14). AI (Gemini) visual spot check (not human ground truth) of 20 random remaining `off` counts (`seed=2026`, side-by-side member vs part reference): 19/20 show real leg pose differences (1 borderline mid-step opposite heel kick on `clip-37`; 0 tuck-jump, step/lunge, handheld-jump, or dark-stage false positives; 14 of the 19 are solo centre-member counts whose arms also differ from the squad and would move to `level` via `roleExempt`), and 10/10 random `level` counts (`seed=2026`) are genuine centre or mirror-pair level parts. Checks pass: `test_invariance_and_standard.py` (tuck-jump, step, weak-2D, level-part unit checks and `leg diffs=0/289` under `0.75x->1.35x` scale shift), `ruff --line-length 130`, `npm test` (343 pass / 0 fail / 1 skipped), and `npm run typecheck`.

Claude restyled the leg slip line (grade red, a small "다리" tag) and frames a photo whose arms match but legs slip.

### 2026-12-17 — review fixes for leg evaluation and song upload (Codex review of ecd7f7c + 1dc0131; Gemini legupfix, checked by Claude)

**Song upload collision, `SongPicker` race/unmount guards, and shared `_canon.json` cache validation** (`apps/studio-web/src/lib/server/{songs,songs-core}.ts`, `apps/studio-web/src/lib/create/song-picker-ops.ts`, `apps/studio-web/src/components/create/studio/SongPicker.tsx`, `services/posebench/{canon_eval,sheet_export,leg_eval,cheer_canon,test_invariance_and_standard}.py`; Codex static review of `ecd7f7c` and `1dc0131`, reproduced and fixed). All five review findings reproduced before fixing: (1) uploading a different file with the same stem overwrote the audio file while leaving the old `beats.json` in place (`hasBeats: true`); (2) `SongPicker` cleared `uploading` before `reload()` resolved, allowing another pick or upload during `reload()` that a late `findBeats()` then cleared or out-of-order analyses overwrote, and failures restored `before` unconditionally; (3) unmounting during `reload()` or polling in `SongPicker` still mutated parent selection or posted `/analyze`; (4) `canon_eval.py` reused `_canon.json` without checking `KC_TRIM_EDGES` (`active_range`) or `LEG_VERSION`; and (5) leg recomputation on an old cache lacking both `fi` and `leg_v` raised `KeyError('fi')` in `leg_eval.decode_member_legs`. Fixes: `saveUpload` now serializes writes, reuses an existing song when bytes are identical, allocates unique `-2`, `-3`, ... ids (keeping the file stem as title and skipping orphaned `beats.json`) when bytes differ, and never overwrites; `SongPicker` delegates async upload/analysis state to a pure generation-token guard (`song-picker-ops.ts`) that keeps `uploading` active across `reload()`, enforces one in-flight operation at a time, checks liveness/token after every `await`, and restores the previous selection on failure only if still current and unchanged; `canon_eval.load_canon_doc` / `has_current_legs` / `canon_cache_matches_trim` are now shared by both `canon_eval.py` and `sheet_export.py`; and `leg_eval.resolve_count_fi` (plus `cheer_canon.count_phases` and `sheet_export.py`) derives the nearest frame index from `rec["t"]` when `fi` is absent. Verified: `npm test` (349 pass / 0 fail / 1 skipped, including 6 new tests in `apps/studio-web/test/song-upload-picker.test.ts`), `npm run typecheck`, `npm run build`, `ruff check --line-length 130` (in `services/posebench`), `test_invariance_and_standard.py` (including synthetic cache/no-`fi` checks and a real `clip-36` old-cache round-trip), `canon_eval` with `KC_TRIM_EDGES=0`, and a live headless-Chromium upload/collision/reuse check on `http://127.0.0.1:4173/create` (all test audio deleted from `KC-local` afterwards). Arm and leg outputs on all five standard windows (`clip-54`, `clip-75`, `clip-76`, `clip-37`, `clip-36`; pooled `5,167` judged legs, `36` off, `18` level) are bit-for-bit unchanged against both `sheet.json` and `_canon_eval.json`.

### 2026-12-17 — role-exempt members on the count sheet (user request: members in a role costume; Gemini roleexempt, checked by Claude)

**Role-exempt members on posebench count sheets and studio UI** (`services/posebench/{clips,leg_eval,cheer_canon,canon_eval,formation_check,sheet_export,overlay_export,test_invariance_and_standard}.py`, `packages/shared-domain/src/sheet.ts`, `packages/shared-domain/test/sheet.test.ts`, `docs/rebuild/CONTRACT.md`, `apps/studio-web/src/lib/sheet/{grade,shapes,photos,digest,formation}.ts`, `apps/studio-web/src/components/sheet/{StageMap,FormationCard,PhotoScore,MemberReport,FixList,BarStrip,SheetView,PoseOverlay}.tsx`, `sheet.module.css`, `apps/studio-web/test/sheet-{grade,photos,digest,formation}.test.ts`). Moved posebench role-exempt storage to a private `$KC_MEDIA_ROOT/posebench/roles.json` keyed by window ID and removed `ids.json` reading from `leg_eval.load_role_exempt` (preventing member-numbering mismatches with the older analyzer) in favour of a single shared helper in `clips.py`. Exempt members are excluded from part clustering, arm/leg majority voting, reference member selection, formation symmetry pairs (their floor positions remain visible, unjudged), and every team summary; their cells retain decoded arm/leg labels and bounding boxes with `refL`/`refR`/`relL`/`relR`/`refLeg = null` and `legGrade = "none"`. Extended `kc-sheet-v1` so `members[]` entries accept `{ "id", "roleExempt": true }` while old string-only sheets continue to parse (`parseKcSheetV1` normalises into `members: string[]` + optional `roleExempt?: string[]`), and wired `roles.json` into `_canon.json` (`canon_cache_matches_roles` / `load_canon_doc`) and `overlay_export.load_or_build_sheet` cache validation. In studio-web, exempt members stay visible and greyed as "역할 예외 · 채점 안 함" on `StageMap` and `FormationCard`, fold into one line on `PhotoScore` instead of slip rows, show an ungraded `MemberReport` and `FixList`, and contribute zero slips or scores anywhere. Marked `clip-37` member 3 and `clip-76` member 5 in `roles.json` and regenerated both windows (`cheer_canon.py --all` -> `canon_eval.py` -> `sheet_export.py`): `clip-37` team arm `matchOrNear` changed `0.8366 -> 0.8495` (pooled `0.8362 -> 0.8495`), leg `off` counts `25 -> 2`, and broken formation bars `6 -> 3`; `clip-76` team arm `matchOrNear` changed `0.8123 -> 0.8115` (pooled `0.8121 -> 0.8118`, with spurious part splits on bars 7 and 15 removed), leg `off` counts `7 -> 6`, and broken formation bars `4 -> 4` (`asymmetric=0`). Verified `clip-54`, `clip-36`, and `clip-75` remain byte-identical in both `sheet.json` and `_canon_eval.json`, and all 5 windows pass `parseKcSheetV1`. Verified with `node --experimental-strip-types --test` (353 pass / 0 fail / 1 skipped), `npm run typecheck`, `npm run build`, `ruff check --line-length 130`, `test_invariance_and_standard.py` (including synthetic role-exempt isolation and real-clip `roles.json` cache invalidation), and headless Chromium checks of `/analyze` on both `clip-37` and `clip-76` (0 console/page errors, 0 label overlaps; screenshots kept in `KC-local`).

### 2026-12-17 — lenient arm grading for camera look-alike shapes (user: "almost the same but marked wrong"; Claude)

**Look-alike pairs grade as near** (`services/posebench/canon_eval.py`, `sheet_export.py`, `test_invariance_and_standard.py`, studio wording). Audit of the 2,408 `off` arm-cells on the five standard windows (13,848 judged): the most frequent `off` pairs were neighbouring hand spots (over face vs beside ear 192, fist at chest vs hip 172), hip vs low diagonal / down (245) and up vs front high (142, a depth ambiguity on one camera). Blind AI (Gemini) photo check of 80 stratified pairs (member crop vs a teammate holding the team shape, labels hidden): look-alike pairs 24/28 readable judged the same shape (with hip 12/15, without 12/13); cells where the team itself was split 4/14 (so splits stay `off`); cells matching the team one count earlier/later 8/14 (left unchanged); other `off` cells 7/12 (decoding errors outside these pairs remain; not addressed here). Ten look-alike pairs (`LOOK_ALIKE`) now give `"near (look-alike)"`, exported as `near` (yellow, counted in `matchOrNear`); part splitting, references, timing and leg grading keep the plain shape relation. Regenerated all five windows (`canon_eval.py` -> `sheet_export.py`): references, decoded shapes, parts and leg grades are identical; arm `off` cells 2,408 -> 1,373 (clip-54 380 -> 183, clip-37 360 -> 182, clip-36 362 -> 202, clip-76 558 -> 337, clip-75 748 -> 469), arm match-or-near 0.80–0.85 -> 0.88–0.93. Studio says "거의 같음" instead of "한 칸 차이". AI judgement only; no human check.

Review (Gemini carbon, static, reproduced by Claude) of `9dc36c8`: the look-alike leniency also reached the arm check that decides intentional leg level parts (`apply_level_parts`), so on a clip without role-exempt members a leg slip next to look-alike arms became `level` (clip-37 with member 3 not exempt: leg off 24 -> 19). Fixed with `LEVEL_ARM_OK` (plain shape relation) in `canon_eval` and `sheet_export`, plus a regression test that fails on `9dc36c8`. A leg slip on a count with near arms now keeps its red photo frame (CSS). Five standard windows: references, shapes, parts and leg grades unchanged; arm off cells as above.

### 2026-12-18 — unsure arm grading for unclear decoding (Gemini eval-unsure, checked by Claude)

**Competing-shape arm evidence and unsure grading** (`services/posebench/{cheer_canon,canon_eval,sheet_export,test_invariance_and_standard}.py`, `packages/shared-domain/{src,test}/sheet*.ts`, `docs/rebuild/CONTRACT.md`). Added compact per-count competing-shape emission scores to `_canon.json` (`canon_v: 2`, `SCORE_WIN = 2`, `SCORE_TOP_K = 5`): for each 3D-decoded held arm, `cheer_canon.decode_member` stores the top 5 held-shape mean emission log-likelihoods over valid (`ok`) frames in `fi ± 2` (excluding `TRANSIT`, plus the decoded shape if outside the top 5; `{}` for transit/2D/edge counts), and `canon_eval.load_canon_doc` invalidates caches whose `canon_v` does not match `CANON_VERSION`. In `canon_eval.evaluate` and `sheet_export.export_sheet` (via shared `canon_eval.is_unsure_arm`), an otherwise `off` arm whose member's own local evidence supports the part's shape within `UNSURE_TAU = 1.5` (`score[ref] >= score[mine] - 1.5`) is downgraded to unjudged (`None` in `canon_eval`, `relL`/`relR = null` in `kc-sheet-v1`, rendered as grey "unsure" in studio-web) and counted in `unsure_arm_counts` / optional `summary[id].unsure`; `match`, `near` (`LOOK_ALIKE` and 1-step), parts, references, timing, and leg grading stay untouched (an unsure arm is NOT `LEVEL_ARM_OK`, so it never turns a leg slip into a level part). Calibrated on the 80 blind AI (Gemini) photo-check pairs (40 readable non-look-alike `off` pairs, AI judgement, not human validation): at `TAU = 1.5`, 19/21 (90.5%) AI-`different` cells remain `off` (>= 85% target) while 12/19 (63.2%) AI-`same`/`sloppy` cells become `unsure` (category E other decoding errors: 6/7 `same` -> `unsure`, 0/5 `different` lost). Regenerated all 5 standard windows (`cheer_canon.py --all` -> `canon_eval.py` -> `sheet_export.py`, `KC_FPS=30` for `_f30`): decoded shapes, references, parts, formation, and leg grades have 0 diffs; pooled arm `off` cells dropped 1,373 -> 903 with 470 `unsure` (`clip-54`: judged 2,565 -> 2,491, off 183 -> 109, unsure 74, matchOrNear 0.9287 -> 0.9562; `clip-75`: 3,818 -> 3,693, off 469 -> 344, unsure 125, 0.8772 -> 0.9069; `clip-37`: 2,392 -> 2,321, off 182 -> 111, unsure 71, 0.9239 -> 0.9522; `clip-36`: 2,108 -> 2,024, off 202 -> 118, unsure 84, 0.9042 -> 0.9417; `clip-76`: 2,965 -> 2,849, off 337 -> 221, unsure 116, 0.8863 -> 0.9224; pooled matchOrNear 0.9009 -> 0.9325). Built a blind 60-pair hold-out set (seed 11, 0 calibration overlap: 40 `off -> unsure`, 20 `still_off`, 5 contact sheets) in private `KC-local/agy-tasks/eval-unsure/holdout/` for independent review (not judged here). Checks pass: `ruff check --line-length 130 .`, `test_invariance_and_standard.py` (incl. `test_unsure_arm_rule` and `canon_v` cache invalidation), `node --experimental-strip-types --test` (354 pass / 0 fail / 1 skipped), `npm run typecheck -w @kc/studio-web`, and `parseKcSheetV1` on all 5 sheets.

Hold-out check (Claude): the 60 hold-out pairs were judged blind by a different model, Codex Astra 6.3 (AI judgement, not human). Cells moved off -> unsure: 28 of 34 readable were the same shape (82 %), 6 different (so 6 real slips are now grey, not red). Cells still off: 8 of 14 readable were different, 6 were the same or sloppy, so some red cells are still decoding errors (open).

### 2026-12-18 — analysis page leads with feedback (user: first-time viewers, team vs member feedback; Claude)

**Feedback-first analysis page** (`apps/studio-web/src/components/sheet/{SheetView,TeamFeedback,MemberFeedback,MemberPicker,Still}.tsx`, `feedback-ui.ts`, `feedback.module.css`; design in `docs/rebuild/PLAN-feedback.md`). Top: "누구의 피드백을 볼까요?" with each member's photo and a team chip. Next to the video (which stays in view): the team view shows how the team did and at most three moments, each with the instruction, a reference photo and the members who made that slip at the same size, the video time and "2카운트 전부터 천천히 반복" (loops that span at 0.5x); the member view shows one thing done well and up to three habits as a "비교 기준 | 나" photo pair that walks through the spots. The older per-8-count tools fold under "자세히 보기". Team moments are ranked by how many members made the same slip, show and loop only the counts of that slip, and never use one of them as the reference. Code review (Gemini carbon, AI) found 5 high / 6 medium issues (stuck photo states, praise for members with no judged arms, whole-bar spans, stale loops, nested buttons); all fixed in `e780d5c`. First-look check (Codex Astra 6.3, AI) asked for equal photo sizes, video times, hedged wording ("~로 보여요") and a legend for the grade dots; done. Astra also judged one member's "hand on hip" call doubtful from the photo (decoding, open).

### 2026-12-18 — review fixes for unsure grading and role exemptions (Gemini unsure-fix, checked by Claude)

Carbon review of `c60066b` (reproduced first): hidden nose/ear frames gave face/ear fold states the best score (11 unsure flips), the top-5 score cut kept 63 cells off, unsure cells were not drawn grey in the photo sheet and 59 (bar, member) rows vanished. Fixed (`canon_v: 3`, missing-spot penalty, all held states stored, time-based score window, float tolerance), plus the role-exemption fixes (edge member and line centre, shared pair definition, broken `roles.json`, legacy ids, no "0 %" for unjudged members, `canonVersion` in `sheet.json`). Five windows: off 903 -> 799, unsure 470 -> 522, matchOrNear 0.9325 -> 0.9399; parts, legs, formation unchanged. clip-37 bar 14: occlusion, not an ID swap (AI visual check).

### 2026-12-18 — one-count timing slips in the feedback (Claude)

`armSlipTiming` marks an off arm that shows the part's shape of the previous count ("late") or the next count ("early"); team moments and member habits carry `timing` and say "한 카운트 늦었어요 (아직 ‘…’)" / "한 카운트 빨랐어요 (벌써 ‘…’)" instead of a wrong-shape note. Strategic Reviewer (Codex, AI) pointed out that the first rule also called a skipped move (part A -> B -> A, arm stays at A) "late" and broke 50:50 ties towards late; both now give no timing, timing is judged per person and per spot (not one label for a whole group or habit), and the wording is a guess ("앞 카운트 동작(‘…’)이 남아 있는 것 같아요" / "다음 카운트 동작(‘…’)을 미리 한 것 같아요") because one count of evidence cannot separate a late arm from a skipped move. On the five windows 189 of 799 off cells (24 %) are such timing candidates (late 103, early 86); these are candidates, not confirmed timing errors. Grading itself is unchanged (still off). Team cards put members who slipped at the same count as the reference first and label any other count; the score line reads "팔 동작 일치·근접 N% · 확인이 어려운 팔 동작 M번은 빼고 셌어요".

### 2026-12-18 — generator: contiguous lower-body phrases, real standing, snappier arms (Gemini gen-phrase + gen-phrase-fix, checked by Claude)

User: generated routines look obviously unlike the squad videos. `services/posebench/generate4.py` now chooses the lower body by dynamic programming over real clips, preferring one dancer's contiguous 4-count phrase, then 2-count, then 1-count (join cost on pose, support foot, pelvis velocity, torso orientation/angular velocity, foot contact); `check_real_stand` keeps only real standing clips (both feet down, knees straight, narrow or deliberate spacing, centred and still pelvis) for in-place `stand` counts; tutorial beats are taken only inside normal-speed moves, with no bonus over squad clips. `notation.bend_path` adds a waypoint for bent hip<->ear arm moves, refuses waypoints that do not improve clearance, and turns antipodal swings outward/forward. Measured on clip-75 bars 3–10, seed 1, 8 members (CPU): non-travel non-contiguous joins 74 % -> 38 %, stand-rule violations 16 -> 0; over 50 seeds 55 % of counts sit in a 4+-count contiguous phrase, 0 stand violations, 0 rule violations, tutorial share 34 %; 27-shape x 702-pair arm-path audit: paths through the torso 92 -> 0, pairs with worse clearance 0. Code review (Gemini carbon, AI) of the first version found the travel foot slip regression (crossfade leaking into static frames next to a travel window, 0.02 vs 0.03 m ground thresholds), an 86x slower `plan_lower_body` (re-mirroring the whole library per call, broadcast join cost), R5 fallback breaking kneel blocks, `bend_path` false waypoints, tutorial talk segments and chorus reuse ignoring the entry foot; all fixed (cached mirrored catalogue + GEMM join cost: 0.06 s per call, same chosen clips; one ground constant; one-sided crossfade at travel boundaries; R5 re-planning and kneel-half demotion). Re-review (carbon) found a trailing hold inheriting `travel=True` and a pool that cannot leave kneel; fixed with tests. Travel foot slip (final vertices, 16 member travels): max 2.10 -> 0.59 m/s (before this change 1.40), p90 0.098 -> 0.079 m/s (before this change 0.048; open). Checks: `ruff`, `test_invariance_and_standard.py` (new gen-phrase guard tests), private `verify_travelfix`, `verify_travelfix2`, `verify_all` (200 seeds x 2: violations 0). Stage 1 of a whole-body phrase catalogue (private) measured what is still missing against the five standard windows: torso lean p90 19.0° real vs 4.6° generated, twist 22.9° vs 5.1°, pelvis turn range in 4 counts p90 127.9° vs 26.7°, jumps 1.17 vs 0.62 per 8 counts, arm-leg accent correlation 0.53 vs 0.28; `check_real_stand` rejects 48 % of stand candidates, 89 % of them real steps, landings or weight shifts. Next: phrase-first generation from whole real 4-count phrases.

### 2026-12-18 — phrase-first generator from real whole-body 4-count phrases (Gemini gen-wholebody 1–2 + fix, checked by Claude)

`services/posebench/phrases.py` (new) builds a private catalogue of real whole-body 4-count phrases from the base squad windows and normal-speed tutorial moves (single track piece, <= 1-frame gaps filled, circular front angle, mirror twins, per-count wrist-peak snap timing): 691 clean instances (275 squad, 416 tutorial), 415 distinct phrases (distinct by arm tokens + lower-body pattern, not 415 different basic moves). `generate4.py --phrase-first` (default path unchanged) writes in-place half-bars as whole phrases (`canon_grammar.write_phrase_routine`: travel slots first, backward reachability + Viterbi over half-bars with an end-pose -> start-pose join cost, chorus reuse, A / A' (mirror) / A+B arrangement, squad phrases preferred, a small bonus for wide landing stance / deep knee, hard filters for leg transitions and arm rules incl. `one_step_apart`, a standing fallback bar instead of a crash) and plays the phrase's own contiguous lower body, torso and pelvis (`lower_body_from_phrases`, one front offset per phrase, crossfade only at half-bar boundaries); travel half-bars keep the existing travel path. Measured on clip-75 bars 3–10 (CPU; real 5 standard windows / old generator / phrase-first seed 1, 20-seed values in brackets): jumps per 8 counts 1.17 / 0.50 / 1.50; knee > 20° 85.5 % / 71.9 % / 96.9 %; torso lean median/p90 6.7/19.0° / 2.2/5.8° / 4.2/9.6° [5.1/10.8°]; torso twist 6.7/22.9° / 1.5/5.3° / 4.5/15.6° [4.7/19.1°]; pelvis turn range in 4 counts 29.4/127.9° / 8.5/31.4° / 29.7/58.8° [26.0/61.1°]; arm–leg accent correlation 0.53 / 0.27 / 0.46; in-place half-bars whose legs, torso and pelvis come from one contiguous source phrase — / 0 % / 100 % (arms are re-synthesised from the phrase's decoded canonical shapes, so this is a reconstruction based on real phrases, not a replay); 0 violations of the implemented rule checks (20 seeds; not a guarantee of physical or choreographic quality). Two Gemini carbon code reviews (AI) found and we fixed: front-angle unwrap drift (up to 81°), planted-foot slip on wide steps, missing `one_step_apart`, greedy dead ends, tutorial alignment and track-piece bugs, mirrorable asymmetric legs, and in `_anchor_feet` (used on both paths) a pinned foot on symmetric splits plus offset drift to the clamp: symmetric splits now keep the pelvis centred, pin switching has hysteresis, seams relax at a capped speed, offset clamp 0.35 m. In-place support-foot slip (keypoint proxy, seeds 1–5) p90 1.12 m/s unanchored -> 0.05 m/s; the largest per-frame foot jumps (~4.3 m/s, p99 ~1.9 m/s) sit at half-bar joins and exist without anchoring (open). GPU render (clip-75 bars 3–10, seed 1): travel foot slip p90 0.051 m/s (median 0.003), min member distance 0.89 m, 0 collisions by the pelvis-distance check (not a full mesh collision test). AI visual check (Codex Astra 6.3, a subjective AI opinion, not a validated quality measure) of the side-by-side with the real video: old 4/10, phrase-first 6.5/10; remaining gaps: stance width and knee depth, arm extension on accents, members identical to each other. Checks: `ruff`, `test_invariance_and_standard.py` (new phrase-first tests), private `verify_travelfix`, `verify_travelfix2`, `verify_all`, studio tests (381 pass). All numbers are from one song section (clip-75 bars 3–10); 20 seeds test randomness, not other songs, the catalogue does not contain clip-75 itself, but two of the five windows in the "real" reference column (clip-54, clip-76) are catalogue sources, so a proper video-level hold-out is still to do. No human check yet.

### 2026-12-18 — studio: opt-in "실제 동작 기반 (시험 중)" generation (Claude; Strategic Reviewer P0)

`/create` step 4 "만드는 방식" chooses `기본` (default, unchanged) or `실제 동작 기반 (시험 중)`, which passes `--phrase-first` to `generate4.py`. `POST /api/create/jobs` accepts `style: "classic" | "phrase"` (default `classic`, anything else 400); queue jobs persisted before this change read as `classic`; the same request with a different style is not a duplicate; job summaries show "· 실제 동작 기반". The phrase-first path stays opt-in until a human comparison (Strategic Reviewer, AI: 3 songs x 2 seeds, blinded old vs new, a choreographer and 2 juniors). Checks: studio tests (382 pass incl. new style tests), typecheck, build.

### 2026-12-18 — phrase-first: fewer support-foot discontinuities at half-bar joins (Gemini gen-seams, review fixes by Claude)

Joining two real phrases at a half-bar could move a planted foot: on clip-75 bars 3–10 (20 seeds, CPU, keypoint proxy), 129 of 229 in-place joins moved the shared support foot by more than the real squad does between counts, and 12 swapped support sides. Two changes, `--phrase-first` only (default path unchanged):

- Planning (`canon_grammar.py`): a hard join filter from the real squad's own between-count support-foot movement (p90 0.155 m → `SUPPORT_JOIN_MAX_M = 0.15`), using boundary ankles rotated by each phrase's clamped pelvis turn; covers one shared support foot, both feet, side swaps and one-side-airborne joins. Mirror twins that fix the support side are picked automatically. If no join passes, the planner first keeps one of the two joins strict, then prefers a phrase starting from both feet in a stand, then falls back. The bar-1 rule (no opening kneel or count-1 jump) also holds in this fallback.
- Playback (`generate4.py`): `_align_phrase_roots_xz` shifts each non-contiguous clip so the shared support foot stays put across the crossfade. The shift stays continuous through travel half-bars (members who do not move play this track). It recentres by at most 8 cm at airborne joins and 3 cm at grounded joins above 0.25 m, and is capped at 0.35 m. `place()` and `_anchor_feet()` take the slow hip track from the un-shifted fit (`track=`), so the shift is no longer smoothed away over ~1 s, which used to slide the planted foot. The camera margin includes the sideways shift.

Measured on a CPU keypoint proxy (20 seeds; not the rendered mesh): joins that move the support foot 129 → 66 of 229 unanchored and 34 → 12 anchored; join-window support-foot speed p90 0.84 → 0.00 m/s; side swaps 12 → 0. Around travel↔in-place boundaries (62), support-foot speed p90 is 0.44 → 0.00 m/s; the max stays about 5.4 m/s, where a narrow filler crossfades into a wide-stance phrase in 0.1 s (open). Largest shift 0.44 → 0.35 m. GPU render (seed 1): travel foot slip p90 0.061 m/s, min member distance 0.94 m, 0 collisions by the pelvis-distance check. On the rendered mesh the picture is less clean than the CPU proxy: final-vertex support speed at joins p90 is 0.446 m/s (unchanged by the slow-track change); inside phrases it is 0.345 → 0.304 m/s. So the joins are smoother, not free of discontinuities. Code review (Gemini carbon, AI) found an abrupt offset reset after travel, the offset drifting into the anchoring clamp, the fallback order and missing tests; all fixed, and a re-review found no Critical, High or Medium issues. Checks: `ruff`, `test_invariance_and_standard.py` (new section 3e), private `verify_travelfix`, `verify_travelfix2` and `verify_all` all pass. One song section only; no human check.

AI visual check (Codex Astra 6.3, a subjective AI opinion, 0.25 s stills, so it cannot rule out problems in 0.1 s transitions) of the seed-1 re-render: no visible foot jumps, and no twitch when a formation change ends; prev vs new contact sheets look the same apart from slightly wider framing; 6/10. New observation: with arms out to the side, neighbouring members' hands may touch or overlap. Pelvis spacing is about 0.94 m and a side-arm span about 1.6 m; not measured yet. Astra's suggestion of random ±30–50 ms timing offsets per member is not taken: an earlier Strategic Reviewer note advised against random timing or joint noise.

### 2026-12-18 — team card: one photo row per count (Strategic Reviewer P1; Claude)

When the members of a team moment slipped at different counts, the card showed one reference photo (main count) next to photos from other counts. Now each count gets its own row ("2카운트 · 영상 1:06") with a reference photo taken at that same instant. The reference must be in the same part as the members who slipped. The choice order is: a member who never made this slip in the 8-count; then the moment's reference; then the sheet's reference dancer; then the nearest on screen; and, so a row never loses its photo, a member who slipped at another count. Logic moved to `components/sheet/team-card.ts` with tests. Code review (Gemini carbon, AI) found the over-strict reference exclusion (clip-37: both rows lost their reference), missing part filtering, unlabelled rows when one member repeats the slip, and late+early wording; all fixed. Checks: studio tests 388 pass, typecheck, build.

### 2026-12-18 — phrase-first: fewer arm clashes between neighbours (Gemini gen-armclash, checked by Claude)

An AI visual check suggested neighbours' outstretched arms overlap. Measured with 3D capsules (upper arm, forearm, hand to fingertip; radius 4.5 cm; all 28 member pairs; 2D overlap not counted): on the seed-1 render of clip-75 bars 3–10, 17.9 % of frames had arm–arm interpenetration (longest run 1.6 s, up to 9 cm deep). The neutral body's arm span is about 1.70 m, but `single_line` for 7+ members put pelvises 1.05 m apart, and the centre pair of even-sized `v_shape`/`inv_v` stood 1.56 m apart. `--phrase-first` now plans formations with `arm_clear=True` (default path unchanged): `single_line` uses 1.80 m spacing when the line fits in 8 m (up to 5 members) and is not chosen otherwise (staggered rows instead), and the even-`v` centre pair moves to 1.80 m. 20 seeds, CPU proxy with the rendered body's bone lengths and capsules ending at the real fingertip: frames with an arm clash 7.75 % → 3.56 %, during travel 26.6 % → 8.8 %, longest run 1.6 → 0.73 s; seed 1: 17.9 % → 1.9 % (CPU proxy; not re-rendered yet). Formation rules: 0 violations, max travel 0.203 m per count (limit 0.28), stage half-width 5.14 → 5.27 m. Still open: some formation changes (`two_rows` → `v_shape` travel) and stationary rows still clash in a few percent of frames; real squads may avoid this by choreography rather than spacing. Checks: `ruff`, `test_invariance_and_standard.py` (new formation tests), private `verify_travelfix`, `verify_travelfix2`, `verify_all`.

### 2026-12-18 — feedback photos: the correct arm drawn on the member's own photo (Claude design; Gemini photo-overlay, overlay-fix, overlay-fix2)

User: the side-by-side photo pairs are hard to read; for someone clearly doing the wrong move, draw the joints on their own photo at their own proportions. Team cards and member cards now draw, on the member's own still: their arm in red, and the correct arm in green, which is the reference teammate's arm at the same instant re-drawn from the member's shoulder. Each bone keeps the reference bone's 2D direction and foreshortening but takes the member's own typical length: the clip-wide p90 of bone length over torso length, a ratio floor of 0.30, otherwise the torso ratio is used. A dashed white arrow goes from the member's wrist to the target wrist. A one-count timing slip (still graded off) gets the member's arm and photo frame in orange, a clock icon and hedged wording ("한 카운트 늦거나 빠른 것 같아요"), but no green arm. This is the Strategic Reviewer's advice: a timing slip is not a shape error, and the green arm would claim more than we know. Only single-count runs (bar boundaries included) are timing candidates, with one helper everywhere. Arm-moment photos use a new `crop=upper` still (head to hips plus the arm's reach around the corrected shoulder, even-aligned for ffmpeg yuv420), for both the member and the reference, so arms are no longer ~40 px. New `/api/library/[clipId]/still-meta` returns exactly the frame, crop, output size, keypoints and bone ratios that `/still` uses. Legends list only what was actually drawn.

The reference must agree with the instruction. An AI visual check (Codex Astra, AI opinion: team card 5/10, member card 6/10) said the green arm sometimes contradicts the reference photo. One cause is 2D depth ambiguity (a hand behind the head is drawn over the face). The other is a wrong reference label: on one card the part majority was "low diagonal out" but the chosen reference's 2D arm pointed straight up. Across 5 clips, 6.1 % (353/5799) of straight-arm sheet labels contradict the 2D keypoints at the count instant (outward-signed shoulder→wrist angle off by more than 67.5°; arms shorter than 0.35 torso, side-on bodies and elbows bent below 110° in 2D are skipped). Among the 73 `off` cells this check can judge, the member's own label contradicted 2D in 4, so most contradictions sit elsewhere, including the reference side. Now each photo row picks one reference: the first candidate whose 2D arm does not contradict the target shape. The photo shown is that reference, and every green arm in the row comes from it. If all candidates contradict the target, no green arm is drawn and a short note says why. This is a 2D plausibility check, not a validated label audit; the reference-label error rate is something the human-label kit should measure.

Server: video-file, sheet, overlay and duration lookups are cached with in-flight sharing (a team card fires 12–18 still requests at once), and bone ratios are cached per decoded overlay. Code review (Gemini carbon, AI), 3 rounds. Round 1: 4 High (timing photos lost their orange arm when no reference existed; green arm and arrow clipped; analysis.json parsed on every request; no bone-ratio floor or hand-scale cap), 5 Medium, 3 Low. Round 2: 0 High; 4 Medium remained (target length depended on the member's wrong arm; per-joint clamping bent straight arms at the photo edge; inconsistent timing helpers; duration lookup stampede) and 2 Low. Round 3: 6 fixed; the new reference check folded left/right (an arm across the chest passed as a side arm; High), transfer failures were reported as rejected references, and a row's green arms could come from different teammates; all fixed, checked by tests and in the browser, not re-reviewed. Checks: studio tests 414 pass (1 skipped: needs a real video), typecheck, build; browser check of the team and member cards at 1280 and 390 px. No human check of whether juniors read the overlay correctly; that is the planned usability test.

### 2026-12-18 — feedback photos: the reference arm only when confident (Gemini overlay-trust, checked by Claude; Strategic Reviewer)

The Strategic Reviewer (Codex, AI) advised drawing the green arm only where we are fairly sure it is right, so a wrong green line does not teach a wrong move. The green arm is now drawn only when all of these hold: the target is one of the five straight in-plane shapes (folded shapes such as hand at the ear, hand on the hip or hand in front of the face cannot be judged from one 2D photo); the chosen reference's 2D arm agrees with the target within 30° (outward-signed shoulder→wrist angle; among the row's candidates, one within 30° is preferred over an earlier looser match); the member's own 2D arm does not contradict their own label and is not already on the target within 30° (a green arm over a near-identical red one would only confuse); and the transfer to the member's proportions succeeds. Otherwise only the member's red arm is drawn. Each photo reports why (`data-overlay-reason`: drawn, timing, not-judgeable, ref-weak, own-label-contradicts, own-on-target, no-ref, transfer-failed). The legend now reads "초록 선: 같은 카운트의 참고 자세 (내 몸 비율로 다시 그림)" on member cards and "(각자 몸 비율로 다시 그림)" on team cards: it is a teammate's pose at that count, not a verified correct answer. A "참고 자세 숨기기/보이기" button (36 px, action label, no `aria-pressed`) hides the green arm and arrow on that photo; the legend drops the green and arrow items while they are hidden, and another photo starts shown. On clip-36, photos with a green arm went from 18 to 5 of 29 (an earlier version of this entry said clip-54 by mistake); most of the drop is folded target shapes. Grading is unchanged. Code review (Gemini carbon, AI): 0 Critical, 0 High, 3 Medium (the reference search stopped at the first loose match; no check for a member already on the target; the hide state came back on revisiting a photo and the legend still listed hidden items), 1 Low (inverted `aria-pressed` reading, 3.5:1 contrast of the "보이기" state, first-person legend on team cards); all fixed by Claude, checked by tests and in the browser, not re-reviewed. Checks: studio tests 417 pass (1 skipped: needs a real video), typecheck, build; browser: team card reasons unchanged, member cards still 5 green arms, toggle hide/legend/revisit. Whether juniors learn better with or without the green line is the planned usability test.

### 2026-12-18 — feedback photos: a neutral "check the video" look when our own reading is doubtful (Claude design; Gemini overlay-unsure; Strategic Reviewer P0)

When the member's own 2D arm contradicts their own sheet label (`own-label-contradicts`) or already sits on the target (`own-on-target`), the photo used to show their arm in red with a red frame, i.e. it still said "you are wrong" although our reading of that photo is doubtful. The Strategic Reviewer (Codex, AI) advised keeping the grade but making the photo neutral. `overlayLook()` now maps these two reasons to an `unsure` look: slate frame, light-grey own arm (same dark casing), no green arm, arrow or toggle, a "영상 확인" badge (white on #4a5361, about 7.8:1) and a grey legend item "회색 선: 사진만으로는 확실하지 않아요 · ▶ 반복 영상으로 확인". Timing still wins (orange). Card text and grading are unchanged. Non-timing overlay photos also start in a neutral `pending` look until the decision settles, so no photo flashes red first (browser check with still-meta delayed by 350 ms: 0 red-before-settle). With the first version (own doubts checked only after a reference passed), the unsure look appeared on 5 member photos across the five analysed library clips (clip-75 1, clip-37 1, clip-76 3) and on no team-card photo. Code review (Gemini carbon, AI): 0 Critical, 0 High, 2 Medium (own-photo doubts were skipped when the reference was weak or missing or the target was folded, so such photos stayed red; the grey legend item showed on photos with no grey line), 1 Low (the badge was hidden from screen readers); all fixed by Claude with tests, not re-reviewed. Own-photo doubts now come before reference and target checks; after this change clip-76 shows 7 unsure photos (own-label-contradicts 6, own-on-target 1; the other clips were not recounted) and clip-36 still 5 green arms and no unsure photo. The team-card mix with unsure photos is covered by unit tests only. Noted, not changed: clip-75 member cards have 18 `transfer-failed` photos (cause not investigated yet). Checks: studio tests 421 pass (1 skipped: needs a real video), typecheck, build.

### 2026-12-18 — formation evaluation: `"unknown"` verdict for occluded/moving bars and 2D knee/ankle floor points for kneeling (Gemini formfix, formfix2; code review)

Fixed two formation evaluation issues found in the formation audit and hardened them after code review (`packages/shared-domain/src/sheet.ts`, `apps/studio-web/src/lib/sheet/formation.ts`, `services/posebench/sheet_export.py`, `services/posebench/formation_check.py`, `services/posebench/canon_eval.py`, `docs/rebuild/CONTRACT.md`, new `services/posebench/test_formation_eval.py`, TS tests):

1. **No false `"symmetric"` on occluded, excused-unpaired, or moving bars:** Added `"unknown"` to `kc-sheet-v1` `FORMATION_VERDICTS` (backward-compatible with existing sheets). `sheet_export.classify_sheet_formation_verdict` maps `broken_symmetry` bars with any missing member, `moving=True`, or NaN/missing `worst_offender.offset_m` to `"unknown"`, maps raw `"symmetric"` bars with missing members that leave a visible member without a mirror partner (`len(unpaired) > 0`, the excused-unpaired case) to `"unknown"` (keeping `"symmetric"` when all visible members remain paired), and maps any unexpected raw verdict string to `"unknown"`. `asymmetric`, static full-squad `broken` (`offset >= 0.40 m`), and static full-squad below-threshold tolerance decisions (`offset < 0.40 m` -> `"symmetric"`) stay unchanged. In Studio (`formationNote`), `f.moving` is checked before `"unknown"` so moving bars keep `"자리를 옮기는 중이라 대형은 보지 않았어요."`, while static `"unknown"` renders with `tone: 'neutral'` and `"가려진 단원이 있어서 대형은 판정하지 않았어요."` with no member blamed (`isSlip === false`).
2. **2D knee/ankle floor projection on majority-kneel bars:** On bars where strictly more than half of non-exempt members with `>= 2` observed leg counts (`not in (None, 'unknown')`, requiring `>= 2` observed members per bar) have `"kneel"` on at least half their observed counts (using existing `leg_eval`/sheet leg labels, no new detector; `sheet.json` fallback verifies `sheet['window'] == wid`; `analyze_window` records `S['model']` and `_load_session_k2` glob fallback verifies `tids == S['tids']`; `load_bar_symmetry_slots` accepts `member_legs`/`k2`), `formation_check.py` projects the floor point from 2D knee/ankle keypoints (`L_KNE, R_KNE, L_ANK, R_ANK`, requiring keypoint score `>= 0.3` and respecting `S.get('hidden')`): `max(knee_y)` when `max(knee_y) >= min(ankle_y)` (supporting knee on the floor, ignoring a stretched-forward boot) and `max(ankle_y)` when standing, aligned vertically by the session's standing median `box_bottom - support_kp_y` offset. Within each kneel bar, if a member has `>= MIN_MEMBER_BAR_FRAMES` valid 2D support frames, remaining frames are set to `NaN` (never mixed with `base_xy`); whole-bar `base_xy` fallback applies only below that count. Standing noise, ground band, and centre-line priors remain computed from the untouched box projection, keeping all non-kneel bars bit-identical (`164/164` non-kneel bars unchanged across the five standard windows).

Re-exported `sheet.json` for all five standard windows (CPU; pre-formfix -> final):
- `clip-54` (5 kneel bars): `sym/brk/asym/unk` `23/7/0/0 -> 23/7/0/0`. Spot-check F1 (bar 10): `broken` `0.541 m -> 0.623 m` (member 3 `x left`; all three pairs' `|dy|` tightened while the genuine horizontal gap stays flagged).
- `clip-75` (0 kneel bars): `36/2/4/0 -> 0/2/4/36` (18 formerly false-symmetric missing-member `broken_symmetry` bars, 3 moving `broken_symmetry` bars, and 15 excused-unpaired missing-member `symmetric` bars are now `unknown`).
- `clip-76` (6 kneel bars): `24/4/0/0 -> 25/3/0/0` (kneel bar 10 `broken` unpaired `3.976 m` -> `symmetric`, `4/4` pairs hold).
- `clip-37` (3 kneel bars): `37/3/3/0 -> 34/2/3/4` (4 moving `broken_symmetry` bars -> `unknown`; spot-check F4 bar 16 `broken` `1-5 y front 0.721 m` -> `symmetric`, `dy=-0.344 m`).
- `clip-36` (4 kneel bars): `37/1/1/0 -> 38/0/1/0` (spot-check F5 bar 17 `broken` `1-4 y front 0.489 m` -> `symmetric`, `dy=-0.296 m`).

Checks: `ruff check --line-length 130 .` clean, `test_formation_eval.py` pass (5 suites), `test_invariance_and_standard.py` pass (untouched), Node tests 422 pass (1 skipped), `@kc/studio-web` typecheck and build pass, all five `sheet.json` files pass `parseKcSheetV1`.

Code review (Gemini carbon): 0 Critical/High; 4 Medium + 1 Low, all fixed in formfix2 (mixed kneel floor points, hidden leg labels in the kneel majority, NaN/unknown verdict guards, wrong-window/model fallbacks, moving copy first). Known limitation: on clip-75 (11 members, handheld) almost every bar has someone hidden, so 36 of 42 formation bars now say "not judged" instead of a green or red verdict; judging the fully visible pairs alone is not done yet. Browser: clip-75 shows the neutral note in the 8-count details.

### 2026-12-18 — phrase-first formations: fewer travel arm clashes, even `three_rows` spacing, and `inv_v` variety (Gemini gen-formation, gen-formation2; code review)

The formation audit on `--phrase-first` (`arm_clear=True`, 8 members) found three generator gaps compared with real squads: even-sized `three_rows` placed its front-row centre pair 1.624 m apart (< 1.70 m neutral arm span); travel half-bars kept wide arm shapes (`T side`, diagonals) while neighbours crossed or shifted close together (8.93 % tip-bounded / 18.58 % full-capsule travel clash frames across 20 seeds of `clip-75`, longest run 0.733 s); and `inv_v` never appeared (start weight 0, unreachable in 4 counts). Under `arm_clear=True` only (default path unchanged), `canon_grammar.py` now:
1. Widens only the front-row centre pair of even-`n` (`n >= 8`) `three_rows` to 1.80 m (stage half-width unchanged at 3.247 m for `n=8`; `n=4, 6` already delegate to `two_rows` at 1.92 m).
2. Checks 3D arm/torso capsules per unordered member pair `(i, j)` along each planned travel event across the travel torso-yaw envelope (`-25°`, `0°`, `+25°`) with a 0.045 m sway margin (`ARM_CAP_MARGIN_M = 0.045`), and checks the horizontal `T side` sweep pose for lateral sign-changing snaps (`prev -> seq[0] ... seq[-1] -> next`). Clean travel events and all in-place counts stay untouched; clashing travel events are replaced via a suffix-aware beam search (accounting for untouched `bar1` suffix `HIP_PAIR` counts, `MIN_BAR_PAIRS`, forward `MAX_HOLD`/`MAX_HIP_HOLD` runs, exact shape-set dedup after cost sort, and preserving existing `circle`/`swing` moves at `c1`) using legal `(0, 0, 0, 0)` narrow shapes (`hand on hip`, `fist at chest`, `up`, `over face`, `front low`, etc., without collapsing to all hands-on-hip).
3. Gives `inv_v` a small start weight (0.06), allows 4 -> 8 count expansion on non-repeated `fixed_slots` bars only when the second half is already upright standing with no jumps (never rewriting legs and skipping repeated `section_of` bars so chorus repeats stay identical), guards hand-written adjacent `fixed_slots` against back-to-back travel with `< 4` counts of rest, and calibrates formation-change probability (`0.35` first, `0.18` subsequent) so the formation-change rate stays within the real-squad range (0.000–0.047 per 8 counts; 200-seed expectation 0.0456). `single_line` remains excluded for `n >= 6` under `arm_clear=True`.

CPU proxy (same MHR-scaled capsule measurement as `gen-armclash` and the audit, no GPU renders):
- `clip-75` bars 3–10, 8 members, 20 seeds (14,880 frames): formations used 3 -> 4 types (`two_rows` 45, `v_shape` 31, `three_rows` 27, `inv_v` 26 static bars; 4/20 starts in `inv_v`); formation changes 0.025 -> 0.0187 per 8 counts (unison-shift share 90.3 %; 31/31 travel events modified, top pairs: `(hand on hip, fist at chest)` 49, `(hand on hip, hand on hip)` 48, `(fist at chest, hand on hip)` 18, `(up, up)` 15, `(hand beside own ear, ...)` 8, `(over face, over face)` 8); tip-bounded arm clashes overall 3.60 % -> 2.43 %, static 2.81 % -> 2.78 %, **travel 8.93 % -> 0.10 %** (0.42 % before gen-formation2), longest run 0.733 s -> 0.367 s (travel longest 0.033 s); full-capsule arm clashes overall 5.60 % -> 3.02 %, static 3.67 % -> 3.45 %, **travel 18.58 % -> 0.16 %** (0.83 % before gen-formation2), longest run 0.933 s -> 0.400 s; min pelvis distance 0.780 m (>= 0.60 m), max travel 0.203 m/count (<= 0.28 m), stage half-width 5.268 m; 0 formation/arm/leg rule violations.
- `clip-80` bars 18–25, 8 members, seeds 1–2 (1,554 frames): formations `two_rows` 7, `inv_v` 6 (1/2 starts in `inv_v`); FC 0.000 per 8 counts; 3/3 travel events modified (`(up, up)` 5, `(over face, over face)` 2, `(hand on hip, hand on hip)` 2, others 3); tip-bounded overall 2.51 % -> 2.90 %, static 3.19 %, **travel 4.17 % -> 0.00 %** (2.08 % before gen-formation2), longest 0.333 s -> 0.300 s; full-capsule overall 6.18 % -> 3.54 %, static 4.04 % -> 3.90 %, **travel 27.08 % -> 0.00 %** (6.25 % before gen-formation2), longest 0.767 s -> 0.300 s; min pelvis 1.026 m; stage half-width 4.646 m; 0 rule violations.
- `clip-100` bars 6–13, 8 members, seeds 1–2 (1,400 frames): formations `two_rows` 7, `inv_v` 6 (1/2 starts in `inv_v`); FC 0.000 per 8 counts; 3/3 travel events modified (same travel pairs as `clip-80`); tip-bounded overall 2.64 % -> 3.00 %, static 3.30 %, **travel 3.94 % -> 0.00 %** (2.36 % before gen-formation2), longest 0.300 s -> 0.267 s; full-capsule overall 6.21 % -> 3.57 %, static 4.24 % -> 3.93 %, **travel 25.98 % -> 0.00 %** (6.30 % before gen-formation2), longest 0.667 s -> 0.267 s; min pelvis 1.026 m; stage half-width 4.649 m; 0 rule violations.

Checks: `uvx ruff check --line-length 130 .` pass, `test_invariance_and_standard.py` pass (`ALL STAGE 2 TESTS PASSED.`), `test_formation_gen.py` pass (`ALL GEN-FORMATION TESTS PASSED.`), private default-path `verify_travelfix.py`, `verify_travelfix2.py` (`Formation events identical to existing gen75: True`), and `genfix/verify_all.py` all pass unchanged, and `privacy_check.py` passes (`ids [] kw []`).

Lead review: removed a step that rewrote a bar's second-half legs to "stand" to make room for an 8-count formation change (it changed the choreography); Case B now needs that half to be standing already. Code review (Gemini carbon): 0 Critical, 1 High (the capsule check assumed a front-facing torso and only hold shapes, so travel clashes on clip-80/clip-100 stayed at 2-6 %), 2 Medium, 1 Low, all fixed in gen-formation2. Not done: GPU render and a visual check of the new travel arms; static (in-place) clashes stay at about 2.8 % tip-bounded.

### 2026-12-18 — waves (파도타기) exported into `kc-sheet-v1` and shown in Studio (eval side only; Gemini waves-eval + waves-eval2)

Connected `services/posebench/wave.py` to `kc-sheet-v1` export, validation, and Studio coaching views (`services/posebench/wave.py`, `services/posebench/sheet_export.py`, `services/posebench/test_waves_eval.py`, `packages/shared-domain/src/sheet.ts`, `packages/shared-domain/test/sheet.test.ts`, `docs/rebuild/CONTRACT.md`, `apps/studio-web/src/lib/sheet/{wave,shapes,photos}.ts`, `apps/studio-web/src/components/sheet/{SheetView,BarStrip,TeamFeedback,MemberFeedback,FixList,PhotoScore,MemberReport}.tsx`, `apps/studio-web/src/components/sheet/{feedback,sheet}.module.css`, `apps/studio-web/test/sheet-wave.test.ts`):

- **Wave detection & sheet export (`wave.py`, `sheet_export.py`)**: `find_waves(S, role_exempt=...)` excludes role-exempt members before building the left-to-right line, computes expected delays from full-line slot indices so a missing member counts as a 2-step gap, and centres per-member timing error on the squad's median (`raw = got - exp; off = raw - median(raw)`) so `+` is late and `-` is early in both directions (`-0.0` normalised to `0.0`). `sheet_export.py` writes an optional top-level `waves[]` list (`bar`, `direction`: `"left_to_right" | "right_to_left"`, signed `stepBeats`, left-to-right `order`, per-member `offBeats`), omitting `waves` when none are detected. Wave bars are stripped from `found_parts` before leg reference/level-part computation and leave both arm and leg cells neutral (`relL`/`relR`/`refL`/`refR`/`refLeg = null`, `legGrade = "none"`, excluded from `judged`, `unsure`, and `parts`) — as a known v1 trade-off, both arms are neutralised for the full 8-count wave bar.
- **Measured before → after**:
  - Re-exported `clip-36` (bar 19, `left_to_right`, `stepBeats: 1.23`, `order: ["1", "2", "3", "4"]`): arm `off` cells **11 → 0** (`bar_judged` `58 → 0`; total clip `off` `110 → 99`, total judged `2,016 → 1,958`, `unsure` unchanged at `92`, pooled `matchOrNear` `0.9454 → 0.9494`); bar 19 leg `off` cells `0 → 0` (`legGrade` all `"none"`, `refLeg` all `null`). Median centring updated `offBeats` from `{"1": 0.0, "2": 0.53, "3": 0.53, "4": 0.35}` (2 member notes) to `{"1": -0.44, "2": 0.09, "3": 0.09, "4": -0.09}` (**0 member notes**; all `|offBeats| < 0.5`).
  - `clip-100` (in-memory `export_sheet`, no `sheet.json` on disk; bar 32, `right_to_left`, `stepBeats: -0.83`, `order: ["6", "1", "2", "3", "5", "7", "4"]`): arm `off` cells **21 → 0** (`bar_judged` `83 → 0`), leg `off` cells **1 → 0** (`legGrade` all `"none"`, `refLeg` all `null`); `offBeats` stayed `{"6": 0.0, "1": -0.09, "2": 0.19, "3": 0.28, "5": 0.0, "7": -0.28, "4": 0.19}` (median was already `0.0`; 0 member notes).
  - Non-wave standard windows: `clip-54` (`389,152` bytes), `clip-75` (`810,540` bytes), and `clip-76` (`475,551` bytes) omit `waves` and stay **100% byte-identical**. On `clip-37`, excluding role-exempt member `"3"` now detects a real wave on bar 15 (`left_to_right`, `stepBeats: 1.58`, `order: ["1", "2", "4", "5"]`, `offBeats: {"1": 0.53, "2": -0.18, "4": -0.18, "5": 0.18}`, bar 15 arm `off` `22 → 0`, leg `off` `1 → 0`, non-bar-15 counts identical; AI visual checks of the bar-15 crop (Gemini, then Claude) both see members 1, 2, 4, 5 reach a kneel/lunge one after another, at about counts 4, 5, 6 and 8, while the role-exempt leader does something else; `clip-37` `sheet.json` re-exported: only bar 15 counts, `summary` and `waves` changed).
- **Schema & Studio UI**: Hardened `parseWaves` in `packages/shared-domain/src/sheet.ts` to reject missing or entrance/exit bars, `roleExempt` ids in `order`, and `offBeats` key sets not equal to `order` (all 5 library sheets pass `parseKcSheetV1`; old sheets without `waves` stay compatible), and documented the v1 whole-bar neutralisation trade-off in `CONTRACT.md`. Unified wave banner/status logic into `waveSummary(sheet, bar, who)` (`apps/studio-web/src/lib/sheet/wave.ts`) and shared `.waveBanner` CSS across `SheetView`, `PhotoScore`, `FixList`, `TeamFeedback`, and `BarStrip`; members missing from `order` show neutral unseen text instead of praise; `BarStrip` uses a slate underline for clean waves and orange only when someone is off, adds `aria-current="step"` and team-view off counts in `aria-label`; `SheetView` wave note uses `aria-live={playing ? 'off' : 'polite'}`; `PhotoScore` / `partitionBarMembers` guarantee no red on wave bars.
- **Verified**: `uvx ruff check --line-length 130 .` (pass), `test_waves_eval.py` (pass), `test_formation_eval.py` (pass), `test_formation_gen.py` (pass), `test_invariance_and_standard.py` (pass), `node --experimental-strip-types --test` (427 pass / 0 fail / 1 skipped), `npm run typecheck -w @kc/studio-web` (pass), `npm run build -w @kc/studio-web` (pass), `privacy_check.py --all` (`ids [] kw []`), and headless Chrome check on `:4173` for `clip-36` bar 19 (team view, member 1 view, and details/PhotoScore: 0 console/page errors, slate neutral banner/underline, 0 red photo cells; screenshots kept in private task folder). Not done: generator wave support (Part 2, separate task), and human/club-member validation. Code review (Gemini carbon) of waves-eval: 0 Critical, 2 High (offBeats anchored on the leftmost member, flipping right-to-left waves; role-exempt members not excluded), 3 Medium, 3 Low, all fixed in waves-eval2.

### 2026-12-18 — phrase-first generator: optional wave (파도타기) 8-count (Gemini waves-gen, waves-gen2; code review)

Real squads occasionally run a wave across the line (~3 waves in ~300 eight-counts in the formation audit: `clip-36` left-to-right `+1.23` beats, `clip-100` right-to-left `-0.83` beats, `clip-37` bar 15 `+1.58` beats), whereas the generator previously gave every member the same arm track. Added an optional wave 8-count to `--phrase-first` (`arm_clear=True`) only (`services/posebench/canon_grammar.py`, `services/posebench/generate4.py`, new `services/posebench/test_waves_gen.py`; `test_invariance_and_standard.py` untouched; default non-phrase-first path bit-identical):

- **Planning (`canon_grammar.py`):** `plan_formation(..., arm_clear=True, wave="auto"|"on"|"off")` calls `plan_wave` at the end of planning (no RNG draw or change when `arm_clear=False` or `wave="off"`, and `wave="off"` vs `wave="auto"/"on"` keeps all formations and travel plans identical). At most one wave per routine, with length-scaled auto probability `wave_auto_prob(n_bars) = min(0.35, 1 - (1 - 0.012)^n_bars)` (`~9.2 %` for 8 bars). Restricted to stationary, non-kneel, non-jump, non-repeated-section 8-counts (keeping chorus repeats identical) with `n_members >= 3`, excluding bars whose next count 1 is `circle`/`swing` or travel whenever the wave extends past count 8. Picks left-to-right or right-to-left order by stage `x` and a `0.5`, `0.75`, or `1.0` beat step (`_wave_phrase_specs`, rejecting overflowing combos such as `M=9..10` at `1.0` beat, and bridging next bar count 1 with a narrow exit on non-travel, non-repeated, non-circle/swing bars when needed). Uses symmetric body-width shapes (`TRAVEL_NARROW_SHAPES`) verified by a cached cross-pair 3D capsule check (`wave_phrase_arm_clear`, sampling held poses and real `bend_path` mid-poses at `s = 0.25, 0.50, 0.75` across `(-25°, 0°, +25°)` yaw, plus hard-filtering unison entry/exit snaps to no more clashes than the original bar), re-checks `travel_seq_arm_clear` if the next bar starts travel, and builds a rule-legal 8-count bar (`_arm_bar_score == (0, 0, 0, 0)`). Marks wave counts `template="wave"` / `second_half="wave"`, clears stale `phrase_ref` / `snap_hold_frac`, and records the wave under `formation["wave"]` and `doc["wave"]`.
- **Per-member arm timing & outputs (`generate4.py`):** Added `--wave {auto,on,off}` (default `auto`, active only with `--phrase-first`). `wave_member_arm_tracks` validates `max_u_end <= 8` (`ValueError` on overflow), delays each member's arm phrase by `rank * step` inside the wave bar only (holding the entry shape before their turn and rejoining in exact unison by count 1 of the next bar with zero overlap against next-bar travel or `circle`/`swing`), and extends `fi1` by up to `WAVE_BLEND_FRAMES = 3` hold frames when safe. `realise_wave_overrides` fits arm-only MHR overrides (`ARM_PARAMS`) and pins/cosine-blends the boundary frames into `b_static` (`blend_wave_boundary_params`) to avoid seam pops. `sheet()`, `preview.mp4` captions, and serialized `routine.json` notation print/record the wave summary (`entry -> ... -> exit, wave L→R 0.75 beat`) instead of unperformed filler per-count snaps.

**CPU proxy verification (`KC-local/agy-tasks/waves-gen/verify_waves_gen.py`, same MHR-scaled capsule proxy as `gen-formation/verify_gen_formation.py`, no GPU renders):**
- `wave="off"` (24 seeds: `clip-75` 20 seeds, `clip-80` 2 seeds, `clip-100` 2 seeds): 0 waves planned, 0 false positives, 0 rule violations; `clip-75` tip `2.43 %` (static `2.78 %`, travel `0.10 %`, max `0.367 s`) / full `3.06 %`, `clip-80` tip `2.90 %` / full `3.54 %`, `clip-100` tip `3.00 %` / full `3.57 %`. Unmodified `gen-formation/verify_gen_formation.py` matches `gen-formation2` to every reported digit (`clip-75` tip `2.43 %`, full `3.02 %`; `clip-80` `2.90 %` / `3.54 %`; `clip-100` `3.00 %` / `3.57 %`; violations `(0,0,0,0,0)`).
- `wave="auto"` (24 seeds, length-scaled `9.2 %` for 8 bars): 4/24 routines got a wave (`clip-75` 2/20, `clip-80` 1/2, `clip-100` 1/2; 300-seed 8-bar sweep in `test_waves_gen.py`: `0.097` rate vs `0.092` target, 13 L→R / 16 R→L, steps `{1.0: 12, 0.75: 12, 0.5: 5}`). `wave.find_waves` matched **4/4** intended waves (`0.75`-beat: 4/4, exact bar/direction, max step error `0.05` beats, min neighbour gain `22.0°–24.7°`, 0 waves elsewhere), next-bar count-1 unison spread `0.000°`, boundary max arm-angle jump `fi0 8.06° / fi1 0.00°` (before: `2.02° / 3.37°`; `fi0` reflects the shared base-track snap landing at `bt_bar[0]`), 0 torso/head penetrations, 0 rule violations, and identical/improved arm-clash percentages (`clip-75` `2.43 %` / `3.06 %`, `clip-80` `2.90 %` / `3.54 %`, `clip-100` `3.00 %` / `3.57 %`).
- `wave="on"` (24 seeds forced on): **23/24** planned (`clip-75` 19/20 — `seed 12`'s sole eligible `inv_v` bar is cleanly declined by the M4 entry-snap clash guard; `clip-80` 2/2, `clip-100` 2/2), **23/23** exact `wave.find_waves` matches (0 missed, 0 false positives, max step error `0.05` beats, min neighbour gain `12.8°–14.9°` vs `8.3°` before), step distribution **`{0.75: 16, 0.5: 7}`** (`69.6 % >= 0.75` beat vs `0 %` before), next-bar count-1 unison spread `<= 0.034°`, boundary max arm-angle jump `fi0 8.06° / fi1 4.14°` (before: `3.82° / 9.38°`), 0 torso/head penetrations, 0 rule violations; arm clashes `clip-75` tip `2.35 %` / full `3.03 %` (both better than `off`, travel unchanged `0.10 %` / `0.16 %`), `clip-80` tip `2.90 %` / full `3.93 %`, `clip-100` tip `2.86 %` / full `3.93 %`.

**Checks:** `uvx ruff check --line-length 130 .` clean; `test_invariance_and_standard.py` pass (untouched); `test_formation_gen.py` pass; `test_formation_eval.py` pass; `test_waves_gen.py` pass (formation equality, L7 length-scaled rarity, M2 repeated-section guard, M3 boundary blend + `circle`/`swing` + overflow `ValueError`, M4 `bend_path` + entry/exit filter, M5 sheet/notation summary, L6 travel re-check, 16-combo `M=3..10` matrix incl. `M=9..10` step `1.0` reject/fallback, and real `--phrase-first` `0.75`/`1.0`-beat integration); default-path checks `travelfix/verify_travelfix.py`, `travelfix2/verify_travelfix2.py` (`Formation events identical to existing gen75: True`), and `genfix/verify_all.py` all pass; privacy check on unstaged diff + new test file clean (`ids [] kw []`). Not done: GPU MHR render and visual inspection of a rendered wave clip.

Code review (Gemini carbon) of waves-gen: 0 Critical, 1 High (real 8-member routines only ever made 0.5-beat waves, 0/24 at 1.0 beat), 4 Medium, 3 Low; all fixed in waves-gen2. Not done: GPU render and a visual check of a generated wave.

*Correction note (2026-12-18):* In the `waves-eval` entry above, `clip-37` bar 15 is an AI-checked wave candidate (not human-confirmed); in the `waves-gen` entry above, the `23/23` (and `4/4`) `wave.find_waves` results are a detector–generator consistency check (our own detector run on our own output), not external or human validation.

### 2026-12-18 — docs: READMEs synced with today's numbers, softer claims; clip-level "hidden members" note (Gemini docs-sync, Strategic Reviewer)

README / README.ko / figures README now quote the formfix, gen-formation2, waves-eval and waves-gen2 numbers from this LOG; the arm headline says "fewer red flags by marking doubtful cells unsure" (not "fewer false errors"), the 2D fallback precision is called agreement with SAM 3D Body labels (not human ground truth), and the Korean summaries say the travel numbers are a CPU approximation before any render. Studio: when at least half of a clip's formation bars are `unknown`, one neutral line above the formation card says how many were not judged and suggests a higher, frontal camera (clip-75: 36 of 42). Also, in commit 9f77eb4 a real song title and club-like names left in older docs and test fixtures were replaced with neutral ones, and the private privacy check gained a whole-tree `--all` scan. Checks: Node 429 pass (1 skipped), typecheck, build, privacy `--all` clean, README links ok.

### 2026-12-18 — phrase-first generator: first GPU render check after arm-clash, formation, and wave changes (private `render-check`, read-only on `9f77eb4`)

The previous three generator stages (`gen-armclash`, `gen-formation2`, `waves-gen2`) were measured only on a CPU capsule proxy. To close the proxy-vs-mesh gap without editing repo code or A/B-kit files, rendered 5 full GPU routines (`generate4.py --writer learned --phrase-first`, 8 members, 8 bars, one GPU job at a time with `>= 15 GB` free VRAM) on held-out songs (`clip-80` bars 18–25, `clip-100` bars 6–13, plus `clip-75` bars 4–11 seed 13 picked via CPU check because none of the first four contained a `formation_change`, though seeds 1 already had `inv_v` shifts):
1. `clip-80` b18–25, seed 1, `--wave on` (`inv_v` shifts b22/b24 + wave b25 L→R 0.75 beat; 5.81 min)
2. `clip-100` b6–13, seed 1, `--wave on` (`inv_v` shifts b10/b12 + wave b13 L→R 0.75 beat; 5.49 min)
3. `clip-80` b18–25, seed 2, `--wave off` (`two_rows` shift b24, direct match to A/B-kit `ab_p2_new`; 4.25 min)
4. `clip-100` b6–13, seed 2, `--wave off` (`two_rows` shift b12, direct match to A/B-kit `ab_p6_new`; 4.06 min)
5. `clip-75` b4–11, seed 13, `--wave off` (`v_shape -> two_rows` `formation_change` b6 + `two_rows` shift b10; 5.44 min)

**Final rendered mesh vs CPU proxy (all 5 new renders + 4 matching pre-`gen-formation` A/B-kit `new` renders; exact per-member static + travel + wave MHR vertices/joints rebuilt with `member_pos` max diff `0.0000 m` and override match error `<= 0.16 mm`):**
- **Arm–arm / arm–torso clashes (tip-bounded primary, `R_ARM=4.5 cm`, `R_TORSO=14.0 cm`; full capsule in brackets):**
  - `clip-80` s1 (`--wave on`, `inv_v`): mesh overall `3.60%` [full `3.73%`] (in-place `4.11%`, travel `0.00%`, longest `0.300 s`) vs proxy `3.22%` [`3.47%`] (in-place `3.67%`, travel `0.00%`, longest `0.300 s`). Matching A/B-kit `ab_p1_new` (`v_shape -> two_rows`): mesh overall `2.06%` [`5.53%`] (in-place `1.91%`, travel `3.12%` [`25.00%`], longest `0.133 s` [`0.733 s`]) vs proxy `2.45%` [`8.75%`] (travel `6.25%` [`40.62%`]).
  - `clip-100` s1 (`--wave on`, `inv_v`): mesh overall `3.71%` [`3.86%`] (in-place `4.23%`, travel `0.00%`, longest `0.267 s`) vs proxy `3.29%` [`3.57%`] (in-place `3.74%`, travel `0.00%`). Matching A/B-kit `ab_p5_new`: mesh overall `2.43%` [`6.00%`] (in-place `2.11%`, travel `4.71%` [`27.06%`], longest `0.100 s` [`0.667 s`]).
  - `clip-80` s2 (`--wave off`, `two_rows`) & `ab_p2_new`: both mesh `2.83%` [`3.73%`] (in-place `3.02%`, travel `0.00%`, longest `0.100 s`) vs proxy `2.57%` [`3.60%`]. `clip-100` s2 & `ab_p6_new`: both mesh `2.71%` [`4.00%`] (in-place `2.89%`, travel `0.00%`, longest `0.133 s` [`0.167 s`]) vs proxy `2.71%` [`3.57%`]. (In `two_rows`, `1.297 m` staggered spacing avoided 3D contact even before `gen-formation2`, while today's yaw/sweep margin folded the travel arms and removed the 2D visual overlap.)
  - `clip-75` s13 (`--wave off`, `v_shape -> two_rows` `formation_change`): **real proxy-vs-mesh gap found** — proxy predicted `1.48%` overall (`1.69%` in-place, `0.00%` travel, `0.00%` arm–torso, longest `0.167 s`, min pelvis `0.914 m`), whereas the final mesh measured **`2.83%` overall** [`4.58%` full] (`2.92%` in-place including **`0.92%` arm–torso**, **`2.17%` travel**, longest `0.233 s`, **min pelvis `0.690 m`** / hips `0.664 m`). Root causes: (1) independent per-role local root shifts (`d_tr`) in `_solve_travel_legs` pulled adjacent members 2 & 3 `26 cm` closer than `member_pos` (`0.951 -> 0.690 m`), and (2) the travel override starts 1 count before `beat_t[c0]` (`f181` vs `f193`), while Bar 5 count 8's wide `low diagonal out` arm is still retracting at `f185–f188` (and `analyze_sequence` bucketing by `beat_t` misclassified those onset frames as in-place).
- **Foot slip (median / p90 m/s, final foot vertices vs anchored CPU proxy):**
  - In-place proxy stays `0.000 / 0.000 m/s` on all 9 renders, whereas the final mesh measures **`0.059–0.100 / 0.305–0.416 m/s`** overall in-place and **`0.099–0.145 / 0.375–0.744 m/s`** at half-bar joins across all three held-out songs, confirming the proxy-vs-mesh foot-slip gap seen earlier in `gen-seams`.
  - Travel final-vertex foot slip: median **`0.002–0.004 m/s`** across all 9 renders, p90 **`0.059–0.081 m/s`** on `clip-80`/`clip-75` and **`0.127–0.262 m/s`** on faster `clip-100` (~167 BPM) (CPU step-plan target is `0.000 / 0.000 m/s` by construction; unpinned proxy `0.42–0.51 / 1.08–1.41 m/s`).
- **Minimum pelvis distance (m, final mesh vertices vs proxy):** `inv_v` shifts `1.026 / 1.026 m`; `two_rows` shifts `1.297 / 1.297 m`; `ab_p1_new` & `ab_p5_new` (`v_shape -> two_rows`) `0.867 / 0.914 m`; `clip-75` s13 (`v_shape -> two_rows`) **`0.690 / 0.914 m`**.
- **Wave detection (`wave.find_waves` on rendered joints projected through `Renderer.mvp` into 2D screen pixels, and on 3D rendered MHR70 joints):**
  - `clip-80` s1 (planned Bar 25, `L→R`, `0.75 beat`): **found** on 2D projected (`L→R`, `0.75 beat`, err `0.00`, min gain `31.2°`, 0 FP) and 3D mesh (`0.75 beat`, min gain `24.5°`, 0 FP).
  - `clip-100` s1 (planned Bar 13, `L→R`, `0.75 beat`): **found** on 2D projected (`L→R`, `0.74 beat`, err `0.01`, min gain `31.2°`, 0 FP) and 3D mesh (`0.74 beat`, min gain `24.2°`, 0 FP).
  - All 7 non-wave renders (`wave=off` + A/B kit): **0 false positives** in 2D projected, 3D mesh, and CPU proxy.

**AI visual check (Gemini AI judgement on contact sheets, zoomed strips, and before/after sheets; not human validation):**
- Waves (`clip-80` s1 b25, `clip-100` s1 b13) read clearly as L→R waves with no visible clashes or pops, though the double-up phrase (`up -> front low -> up`) looks slightly busy and dancer 8 is still finishing at count 8 on the final bar.
- Travel arms on `two_rows` (`clip-80` s2 b24, `clip-100` s2 b12) improved visibly over A/B-kit `before` (`hand on hip` / `fist at chest` look natural and remove the 2D X-overlap of `high diagonal out`), whereas `inv_v` travel arms (`clip-80` s1 b22/24, `clip-100` s1 b10/12) holding straight overhead `up / up` during side-stepping look stiff/awkward.
- On `clip-75` s13 b6 (`v_shape -> two_rows`), travel arms look natural, but frames `f185–f188` visibly confirm dancer 2's trailing `low diagonal out` arm touching dancer 3's torso (`0.690 m` pelvis gap), and count 2 shows awkward tight X-crossed stepping legs.

**Not checked / limits:** no `three_rows` GPU render (only `inv_v`, `two_rows`, and `v_shape -> two_rows`); no triangle-to-triangle mesh collision test beyond MHR70 joint capsules and visual frame checks; no human or squad-member review. All renders, metrics, contact sheets, and GIFs remain private in `KC-local/agy-tasks/render-check/`.

### 2026-12-19 — phrase-first generator: fix GPU-rendered travel spacing, onset clash, crossed legs, `inv_v` arms/spacing, and code-review findings (Gemini travel-mesh-fix … fix5)

Fixed the five travel/formation defects uncovered by the `render-check` GPU renders, eliminated the 1-frame planted-foot pop caught on re-render, addressed all 9 first-review findings (0 Critical, 3 High, 4 Medium, 2 Low) and all 5 second-review findings (0 Critical, 0 High, 3 Medium, 2 Low), and relaxed pelvis capping on `unison_shift` events (`services/posebench/generate4.py`, `services/posebench/canon_grammar.py`, `services/posebench/test_invariance_and_standard.py`, new `services/posebench/test_travel_mesh.py`):

- **Default-path bit-identity (H2) & `unison_shift` relaxation (`generate4.py`):** Gated all new step-plan, leg-solver, fallback, and `plan_min_pair_dist_m` JSON changes behind `phrase_first=True` (`main()` passes `phrase_first=bool(a.phrase_first)`). Verified 100% bit-identity against `HEAD` snapshots (`git show HEAD:...`) for non-`--phrase-first` `--writer rules` and `--writer learned` (on `clip-75` b3–10 s1 with travel events) across notation, formation JSON, `sheet.txt`, `leg_sources`, trajectories, step plan, and leg solve. For `phrase_first=True`, kept the `3.5 cm` `max_d_tr_xz` cap and fallback on `formation_change` while relaxing `unison_shift` to `max_d_tr_xz=None` (all members share the same delta so pairs cannot close in; note that free pelvis sway adds a small shared offset vs the CPU proxy, measured `<= 2.80 cm`).
- **No-cross stepping, bell-curve swing guard, airborne knee separation & zero planted-foot jump (H1, M6 #1/#2, L4, `generate4.py`):** Locked each foot's final step (`sL >= n_L`, `sR >= n_R`) to `L_goal`/`R_goal` with 1-step lookahead on the preceding intermediate step, removed all planted-foot movement from the per-frame no-cross guard (pushing only the active swinging foot with a `sin(pi * u_lin)` bell curve that is `0` at swing start/end), scaled `_solve_travel_legs` `loss_nocross` foot/ankle terms by `clamp(plan_sep_t / 0.07, 0, 1)` while keeping the knee-separation term active with a `0.35` minimum weight whenever either foot is airborne, led with the higher foot when both start `> 3 cm` airborne with `> 3 cm` height difference, and added clip-end window guards (`fi0 <= F - 2`, `n_edge <= L_seg`). Verified `0.0000 m/s` (`<= 0.5 m/s`) planted-foot and settle-to-land speed across 600 synthetic rotated-kick/side/diagonal combinations (`test_travel_mesh.py`).
- **Pelvis spacing, CPU proxy agreement & in-loop locked-pelvis fallback (M5, L8, `generate4.py`):** Bounded planned travel roots within `2.5 cm` of the straight chord, aligned `planned_travel_member_pos` to local ground height at `fi0`/`fi1 - 1` and the render path's left-right mirror rule, tightened fallback triggering to `min(plan_min_d, straight_min_d) - 0.08`, and moved locked-pelvis (`max_d_tr_xz=0.0`) enforcement inside the optimisation loop so `loss_pin` solves feet directly on the locked pelvis (0.000000 m pelvis error in unit test). Measured remaining CPU proxy vs final GPU `params.npz` `member_pos` mismatch: `clip-75` s13 mean non-zero `0.29 cm`, p95 `1.07 cm`, max `3.33 cm` (b6 max `3.33 cm`/mean `0.31 cm`, b10 max `0.45 cm`/mean `0.16 cm`); `clip-80` s1 mean non-zero `0.62 cm`, p95 `2.52 cm`, max `2.80 cm` (b22 max `0.88 cm`/mean `0.20 cm`, b24 max `2.80 cm`/mean `0.93 cm`).
- **Travel onset arms, `inv_v` spacing/delegation, kneel/wave guards & early-fold annotation (H3, M4, M6 #3/#4, L9, `canon_grammar.py`, `generate4.py`):** Added `travel_onset_arm_clear` covering `[fi0, fi1)` and `travel_early_fold` + `onset_delay=0.14`; closed the `cur_seq[0] == prev_p` and `circle`/`swing` onset edge cases, forced step-0 onset clearance in beam search, and popped stale `travel_early_fold` flags. Ranked natural folded travel holds (`hand on hip`, `fist at chest`) ahead of `up/up`. Added `[early fold]` / `early fold` annotations in `sheet()` and preview overlays.
- **Second review fixes (`review2.md`: 0 Critical, 0 High, 3 Medium, 2 Low — `travel-mesh-fix5`):** Tightened `inv_v_fits_arm_clear` to require both every adjacent gap `>= 1.14 m` and width `<= INV_V_MAX_WIDTH_M (8.30 m)` (`n = 4..8` fit, `n <= 7` within `LINE_MAX_WIDTH_M = 8.0 m`, `n = 8` at `8.28 m` / `min_d = 1.147 m`, `n >= 9` delegate to `two_rows` inside `formation_coords`, same as `single_line`), matched `z_half = 0.55 m` for `n <= 6` so 4-count `two_rows <-> inv_v` stays `<= 1.12 m` (`1.100–1.108 m`) with `min_d >= 1.159 m`; forbade `kneel -> travel` joins inside `_phrase_join_ok` and `_can_join_from_recs` so `write_phrase_routine` never creates orphan stationary filler half-bars (changed 17/20 seeds on `clip-75`, 0 orphans); kept `kne_sep` active (`>= 0.35` weight) while airborne in `loss_nocross`; rolled back `plan_wave` cleanly if post-wave `_fix_travel_event_arms_arm_clear` fails to leave the following travel event arm-clear; and made the `plan_wave` re-check, rollback, and `inv_v` gap tests unconditional in `test_travel_mesh.py`.

**Measured before (`render-check`) → fix3 → final (`fix5`, all classified on `[fi0, fi1)`):**
- **Final GPU MHR mesh (`member_pos` max diff `0.0000 m`, override match error `<= 0.113 mm`):**
  - `clip-75` b4–11 s13 `--wave off` (`v_shape -> two_rows` b6 + shift b10; plan changed by M2, re-rendered in `fix5`): overall tip `2.83% -> 1.62% -> 2.56%` (full `4.58% -> 3.36% -> 3.77%`), travel tip & full **`9.78% -> 0.00% -> 0.00%`**, travel arm–torso **`6.52% -> 0.00% -> 0.00%`** (`max_pen_at` `17.5 -> 0.0 -> 0.0 cm`), in-place tip `1.84% -> 1.84% -> 2.92%`, min pelvis verts **`0.690 -> 0.848 -> 0.854 m`** (hips `0.664 -> 0.847 -> 0.845 m`; proxy `0.914 -> 0.912 -> 0.899 m`), travel foot slip med/p90/max `0.003 / 0.081 / 0.680 -> 0.003 / 0.086 / 1.041 -> 0.003 / 0.041 / 0.570 m/s` (down from `7.374 m/s` pre-pop-fix), wave FP `0`.
  - `clip-80` b18–25 s1 `--wave on` (`inv_v` shifts b22/b24 + wave b25; plan bit-identical to `fix3`, not re-rendered): overall tip `3.60% -> 1.42%` (full `3.73% -> 1.67%`), travel tip & full **`1.05% -> 0.00%`**, in-place tip **`3.96% -> 1.61%`** (full `4.11% -> 1.91%`, full arm–torso `0.44% -> 0.00%`), min pelvis verts **`1.026 -> 1.147 m`** (proxy `1.147 m`), travel foot slip med/p90/max `0.004 / 0.075 / 0.730 -> 0.003 / 0.083 / 0.732 m/s`, Bar 25 wave detected on 2D projected (`L->R`, `0.75 beat`, err `0.00`, min gain `31.2°`, 0 FP) and 3D MHR70 (`0.75 beat`, min gain `24.5°`, 0 FP).
- **CPU proxy benchmark (`20 + 2 + 2` seeds + `clip-75` b4 s13, `after_fix5_cpu_benchmark.json`):**
  - `clip-75` (20 seeds, b3–10): travel tip `0.00% -> 0.05% -> 0.05%` (full `0.16% -> 0.05% -> 0.10%`), in-place tip `2.79% -> 2.55% -> 2.76%` (`inv_v` `4.02% -> 2.76% -> 2.91%`), min pair dist `0.780 -> 0.865 -> 0.866 m`, crossed-feet frames `616 -> 166 -> 134 / 14,734`, `inv_v` `up/up` `9/32 (28.1%) -> 0/32 -> 0/32 (0.0%)`, rule violations `0`.
  - `clip-80` (2 seeds, b18–25): travel tip/full `0.00%`, in-place tip `3.19% -> 2.34% -> 2.34%` (`inv_v` `3.79% -> 1.97% -> 1.97%`), min pair `1.026 -> 1.147 -> 1.147 m`, crossed-feet `24 -> 8 -> 8 / 1,096`, `inv_v` `up/up` `5/8 -> 0/8 -> 0/8`, violations `0`.
  - `clip-100` (2 seeds, b6–13): travel tip/full `0.00%`, in-place tip `3.31% -> 2.44% -> 2.44%` (`inv_v` `3.88% -> 2.02% -> 2.02%`), min pair `1.026 -> 1.147 -> 1.147 m`, crossed-feet `24 -> 16 -> 16 / 992`, `inv_v` `up/up` `5/8 -> 0/8 -> 0/8`, violations `0`.
  - `clip-75` b4–11 s13: travel tip/full `0.00%`, min pair `0.914 -> 0.912 -> 0.899 m`, crossed-feet `211 -> 24 -> 6 / 616`, violations `0`.

**AI visual check (Gemini AI judgement on `fix3` before/after GIFs and contact sheets; not human validation; `clip-75` s13 `fix5` re-render visuals not regenerated):**
- `clip-75` s13 b6 (`fix3`): onset wide arms folded promptly into `hand on hip` with clear dancer separation at `f185–f188`, X-crossed legs at c1–c3 were gone, and c4–c5 landing showed no visible pop.
- `clip-80` s1 b22/b24/b25 (plan unchanged in `fix5`): `inv_v` side-steps use natural `hand on hip`/`fist at chest`/`over face` instead of stiff `up/up`, widened wing spacing opens visible clearance on `T side` (b22 c6), and the Bar 25 L->R wave remains clean.

**Checks & limits (all re-run on final `fix5` code):** `uvx ruff check --line-length 130 .` clean; all 6 test suites (`test_invariance_and_standard`, `test_formation_gen`, `test_formation_eval`, `test_waves_gen`, `test_waves_eval`, `test_travel_mesh`), all 5 default-path verification scripts (`travelfix`, `travelfix2`, `genfix/verify_all.py`, `gen-formation`, `waves-gen`), the H2 bit-identity check (`--writer rules` and `--writer learned` 100% bit-identical to `HEAD`), `check_m5.py`, and `privacy_check.py --all` (`ids [] kw []`) passed. Out of scope / not done: in-place mesh foot slip (unchanged, separate task), regenerating `clip-75` s13 comparison GIFs after `fix5`, GPU re-renders of `clip-100` or `three_rows`, and any human/club-member evaluation.

Lead (Claude) independently re-ran `uvx ruff check` and the 6 posebench test suites on the final code before commit `1ff613e`: all passed. The 5 default-path scripts and the H2 bit-identity check were run by Gemini only.
