# Evaluation v2: what it grades, how strict it is, and how we know it works

Status: prototype in `services/posebench` (`pilot_eval.py`, `technique.py`, `motion_units.py`, `eval_selftest.py`). Numbers below come from four clips (clip-36, clip-37, clip-100, clip-101: frontal fixed camera, action songs, 4-10 members, 15 fps SAM 3D Body). None of this has been checked against human coaches' labels yet.

## Rule-based, with learned perception

Grading is by explicit rules, so a club member can read why a count was flagged. Machine learning is used only for perception:

- 3D body pose: SAM 3D Body.
- Beats: Beat This!.
- An optional multimodal model as an independent reviewer (see "Independent checks").

The rules operate on interpretable features:

- body-frame segment directions;
- arm depth relative to the body plane;
- wrist path area on screen;
- foot lift;
- timing against the beat and the group.

## What is graded

| Check | Where | Unit | Rule |
|---|---|---|---|
| Pose at a hold | counts where the group lands still | per body part (upper arm, forearm, hand, thigh, shin) | angle to the robust group reference vs the part's band |
| Arm plane | holds where the group keeps that arm in the body plane (side, diagonals, up, T, V) | per arm | forward / back angle vs the group's |
| Wrong side | holds | member | a lone member whose pose is the mirror image of the majority |
| Timing | every count, and every 8-count | member | hit time vs beat and vs the other members; motion-curve lag per 8-count |
| Group relation | per 8-count, per pair | pair | same / mirror / +k counts (canon, wave) / different |
| Arm circles | where most of the group circles the same arm | member, per circle | size, elbow straightness and plane, vs the group |
| Steps | per count | member | plant, tap, step out, close, step, kick, knee up, jump; kneel / squat / lunge from the leg pose |

The group reference is robust, built per body segment:

- with 3 or more others, the member furthest from the consensus is left out;
- with 2 others, it is the median of the three.

This way one wrong member does not make the others look wrong.

## How far off is still "right" (thresholds)

Every band comes from the team's own spread on that clip, with absolute floors so a very tight team is not graded on noise:

- `ok` = max(floor, 3 x estimation noise, team p75)
- `off` = max(2 x floor, team p95, 1.5 x ok)

Floors per body part:

| Part | Floor |
|---|---|
| arms | 10 deg |
| hands | 16 deg |
| legs | 14 deg |
| arm plane | 15 deg |

On the four clips the bands came out at:

| Part | ok | off |
|---|---|---|
| upper arm | 12-16 deg | 20-36 deg |
| forearm | 10-19 deg | 20-44 deg |

A count is graded as a whole:

- **off:** a part beyond the off band, and the same part also off on a neighbouring hold;
- **slight:** a part off once, or one arm on average beyond 1.25 x its ok band;
- **ok:** otherwise.

**Habits.** A member's consistent offset for one shape is reported once as a habit and removed before single counts are graded. Examples: always holding the T slightly high, or a person-specific 3D bias. A habit has to show in at least 3 different 8-counts. This keeps a habit from flagging every count, and keeps a single long mistake from passing as a habit.

**Not graded:**

- occluded members (box more than 40% covered);
- frames whose 3D estimate is anatomically impossible: a bone more than 25% off the person's own length, or a knee bending forward (0-5% of graded counts);
- a member with their own part, such as a lead (outside the majority on more than 30% of holds).

## Does it work? Planted-error self-test

`eval_selftest.py` plants known mistakes into one member of a real clip, on counts where that member was graded ok in unison. It then re-runs the whole evaluation. Errors ease in and out like a person moving into a wrong shape.

| Planted error | clip-36 (4, loose team) | clip-37 (5, tight team) | clip-101 (10) |
|---|---|---|---|
| arm 10 deg off | 33% | 62% | 8% |
| arm 20 deg off | 62% | 96% | 79% |
| arm 30 deg off | 96% | 100% | 100% |
| arm 45 deg off | 100% | 100% | 100% |
| arm tilted 30 deg out of the body plane (20 deg: not caught) | 3/3 sites | 2/2 sites | no site |
| wrong side (mirror) | 100% | 100% | no site |
| late 50 / 100 / 200 ms: motion-curve lag measured | +48 / +94 / +175 | +42 / +87 / +189 | +61 / +106 / +201 |
| one 8-count a count behind: canon read correctly | 17/17 | 12/16 | 28/42 |
| false alarms on the untouched members | up to 7% | 3-6% | 0-2% |

A control run with nothing planted flags nothing.

Reading the table:

- **Sensitivity depends on the team.** A 20 deg arm error stands out in a tight team (typical spread 4-5 deg) but not in a loose one (10 deg).
- **What is reliably caught:** errors of 30 deg or more, wrong sides, and lateness of 50 ms or more.
- **Timing at 15 fps:** single stop points under-read lateness, so the per-8-count motion-curve lag is the timing measure to show.
- **Sites marked "no site":** the clip had no counts of that kind to plant on.

## Independent checks (multimodal model)

A multimodal model (Gemini, through the `agy` CLI) was shown a 10 s excerpt of clip-36 and asked, without our numbers, to describe the steps and rank the dancers' arm circles.

- **Steps:** after two fixes the detector matched the model's description. The model described step-out / close alternating, a tuck jump and a kneel. The two fixes:
  - a jump needs the lower foot off a short-window floor line;
  - a foot that slides sideways counts as a step.
- **Arm-circle size:** the model's size ranking matched ours exactly in 3 of 4 moments, and in the fourth we agree on the smallest. That held only after switching to the wrist's traced area on screen relative to the member's own reach. The sweep angle alone was wrong: a bent arm still turns 360 deg.

This is a sanity check against another model, not ground truth.

## Proposed review interface (not built yet)

After a video is uploaded:

1. **Setup check.** Camera frontal and steady, members counted, beat grid with an editable first downbeat. Gives a quality warning when tracking or the 3D estimate is unreliable, with the share of graded counts.
2. **Timeline.** Bars x members heatmap (ok / slight / off / not graded), with section labels. Click a cell to jump the video there, a few frames before the landing.
3. **Moment view.** The real frame plus the member next to a ghost of the group reference pose, the differing body part highlighted. The rule written out, for example "right forearm 31 deg higher than the group (ok up to 16 deg)". Step back and forward between counts.
4. **Member sheet.** Per member:
   - most-off body parts;
   - habits ("your T is 12 deg high in most bars");
   - timing (median and spread vs the group, per 8-count lag);
   - arm-circle size vs the group.
5. **Relations per 8-count.** Who is same / mirror / a count behind (waves, canons), to confirm the intended pattern or catch an accidental shift.
6. **Practice list.** The ten worst moments as short loops, slowed down, with the reference ghost.

Teams can set strictness per part (multipliers on the bands) and mark parts as intended differences, such as a lead or front-row kneel.
