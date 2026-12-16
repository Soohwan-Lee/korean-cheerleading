# PLAN-canon · cheer arms as a closed vocabulary (2026-12-17)

Request (user, 2026-12-17), in short: cheer arms have right answers. An arm is either **straight** (snapped to a
direction in the body plane, punched, or circled) or **folded onto the body** (hand on hip, on a shoulder, beside the
neck, beside / behind the head, over the face). Nothing in between: no half-bent elbows, no drooping T, no wrist
bent on the hip. If an arm is not extended it is a hand on the hip unless it clearly touches the head or a
shoulder. Holds are crisp (snap, hold, move). The reference is the base squad's centre dancer (clip-54, member 4),
or another clean dancer beside them. Generation and the basic-move library must be corrected to these shapes;
evaluation keeps the measurement but compares it against the exact shapes.

Status keys: `[ ]` not started · `[~]` in progress · `[x]` done and verified (how is written next to it).

## A. Recognition (what shape is held at each count)
- [x] A1 Closed vocabulary (`cheer_canon.py` VOCAB: 11 straight, 7 folds, moving): straight directions (side / front / across × −90 −45 0 45 90, both arms) and body-contact
      folds defined by where the hand is (same hip, opposite shoulder, neck side, ear / back of head same or opposite
      side, face, both hands behind the head). Hand on hip = wrist straight, fist on the hip, elbow out.
- [x] A2 Contact-target classifier (3D hand vs body spots; 2D image evidence tried, no gain, off): hand position in the torso frame against body landmarks (hips, shoulders,
      ears, nose), elbow position (out to the side for a hip), arm reach; prior: not extended → hip.
- [x] A3 HMM / Viterbi decoding (speed-aware holds; held frames moving >400°/s 12% → 1%) per arm over the vocabulary, with beat-aware switching (changes happen around
      counts, holds stay), instead of thresholds on speed; gives clean hold segments.
- [~] A4 Ground truth (AI labels, 118 counts: ours 0.724 exact vs old notation 0.49; AI test-retest 0.905; hip 24/24, ear folds 3/12 — 3D misses them) to measure it: AI (Gemini) labels of the centre dancer's arms on sampled counts from the
      closed vocabulary (blind to our labels); report agreement per class. Check the cases named by the user
      (hip + across-up punch; hand on opposite shoulder + hand behind the ear).
- [x] A5 Symmetry check (clip-54 centre: 92 straight pairs, 63 symmetric, 9 one grid step apart — listed for the user): how often do both arms differ by one grid step only (e.g. left T, right slightly up)?
      List them for the user to look at; do not force symmetry without evidence.

## B. Canonical playback (library and generation only)
- [x] B1 Straight arms exactly straight, in the body plane, on the snapped direction (T: hand line = shoulder line).
- [x] B2 Folds by two-bone IK (mesh wrists straight: MHR wrist parameters zeroed, `dfa41cd`): hand placed on its body target, elbow out (hip) or up (head), wrist straight.
- [x] B3 Holds held still; between holds a rule transition (min-jerk snap; straight-arm circle in the body plane).
- [~] B4 Re-render (stick + mesh done; AI check pending) the centre dancer: video | measured | canonical; AI blind check of faithfulness and crispness.

## C. Pose / tracking quality
- [x] C1 Re-render (replaced by video | 3D estimate | canonical mesh, `mhr_fit --canon`) the clean-vs-raw comparison after the rotation fix (old one predates it).
- [~] C2 (decoder side done: a fast-moving arm can no longer be read as a hold — held frames moving >400°/s 12% → ~1%; estimator side not changed) Find why the skeleton stands still while the dancer moves (over-long holds, filled gaps, ID swap).
- [~] C3 Survey (done: SAM-Body4D, GVHMR, SAM 3.1 tracking shortlisted; nothing tried yet) of better pose / tracking models (background research) → try the top one on clip-54 if feasible.
- [x] C4 30 fps (implausible frames, centre: 13.4% → 4.3%; one member's occlusion 72% → 0.2%; label agreement not better) vs 15 fps on clip-54.

## D. Evaluation algorithm
- [x] D1 Literature notes (SyncUp, How Animals Dance, HMM key-pose papers; proposal in LOG) (SyncUp-style sync scoring, cheer papers, DTW, HMM segmentation).
- [x] D2 (`canon_eval.py`; clip-54 at 30 fps: members match the group's shape on 67–82% of judged arm-counts, 73–88% counting one grid step as near) Symbolic per-count comparison against the exact shapes and the group: shape correct / wrong direction /
      wrong fold, plus timing; a member whose shape matches is not called different for joint jitter.
- [x] D3 (banded alignment ±2 counts per 8-count + left/right swap; the self-test's one-count-late bar is found) DTW / lag on the token or feature sequence for canon and late / early.

## E. Generation as a grammar
- [x] E1 (`canon_grammar.py`; leave-one-window-out perplexity 23.9 → 16.6) Transition statistics from the recognised notation: which hold follows which, through which transition
      (circle, snap, punch); what never happens (e.g. hip straight into a jump with arms up).
- [~] E2 (second-half repeat rate learned: 0.15; mirror halves never seen in the group votes; chorus repeats by section; no audio-chunk matching yet) Chunks: 8-count phrases aligned to the song (downbeats, sections); repetition structure.
- [~] E3 (`generate4 --writer learned`; AI blind check below) Generator draws holds from the learned transition model inside chunk templates, with feasibility rules,
      and plays them back canonically (B). AI blind check against the retrieval generator.

## F. Legs (earlier request)
- [ ] F1 Step: stepping foot to the body centre, other heel to the buttock.

Helpers allowed: Gemini (agy) for reviews and labels; Codex sparingly (low token budget).
