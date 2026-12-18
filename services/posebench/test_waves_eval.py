"""Unit and synthetic end-to-end tests for wave evaluation in `kc-sheet-v1` (`waves-eval` / `waves-eval2`).

Covers:
  1. Median-centred `offBeats` in both directions (L->R and R->L): single late last runner and single early
     starter get the right sign (`+` late, `-` early) and only that member crosses the 0.5-beat threshold.
  2. `sheet_export.build_sheet_waves`: unison silence, entrance/exit `exclude_bars` and `valid_bars` guards,
     `< 3` member guard, and `-0.0` normalisation.
  3. Role-exempt exclusion: an exempt member doing unrelated moves does not break detection, is absent from
     `order`/`offBeats`, and does not skew `stepBeats`.
  4. Missing middle member (`seen < MIN_SEEN`): expected delays use left-to-right slot index across the full
     line so a 1-person gap counts as 2 steps, not 1.
  5. `sheet_export.export_sheet` end-to-end (synthetic 2-bar session): wave bar exports `waves[]`, neutralises
     both arm and leg cells (`relL/relR/refL/refR/refLeg = None`, `legGrade = "none"`, 0 arm/leg `off` cells,
     never inflating `summary[m].unsure`), drops spurious wave-bar `parts`, keeps decoded labels intact, and
     omits `"waves"` completely when no wave is present.

usage:
  cd services/posebench
  uv run python -W ignore test_waves_eval.py
"""

from __future__ import annotations

import json
import tempfile
from pathlib import Path
from unittest.mock import patch
from wave import ARM_SEGS, find_waves

import numpy as np

import sheet_export


def _unit_vec(angle_rad: float) -> np.ndarray:
    return np.array([np.cos(angle_rad), np.sin(angle_rad), 0.0], dtype=np.float64)


def _make_wave_session(
    *,
    bar_specs: list[tuple[int, float | None, list[float] | None]],
    n_members: int = 4,
    fps: float = 15.0,
    beat_s: float = 0.4,
) -> dict:
    """Build a synthetic session `S` for `wave.find_waves` / `sheet_export.build_sheet_waves`.

    Each `bar_specs` item is `(bar_num, step_beats_or_None, extra_delays_or_None)`:
      - `None` -> all members move in unison (0 delay).
      - float `step` -> member `k` (left->right) plays a sharp arm pulse shifted by `k * step + extra[k]` beats.
    """
    frames_per_beat = round(beat_s * fps)  # 6 frames / beat at 15 fps, 0.4 s
    pad_beats = 6
    total_beats = pad_beats + len(bar_specs) * 8 + pad_beats
    n_frames = total_beats * frames_per_beat
    t = np.arange(n_frames, dtype=np.float64) / fps

    # Member left-to-right x positions in pixel coords
    tids = list(range(10, 10 + n_members))
    boxes: dict[int, dict[int, list[float]]] = {tid: {} for tid in tids}
    for fi in range(n_frames):
        for m in range(n_members):
            cx = 200.0 + m * 200.0
            boxes[tids[m]][fi] = [cx - 40.0, 200.0, cx + 40.0, 700.0]

    # Arm direction arrays (F, 3) per segment per member
    dirs: list[dict[str, np.ndarray]] = [
        {seg: np.tile(_unit_vec(0.0), (n_frames, 1)) for seg in ARM_SEGS}
        for _ in range(n_members)
    ]

    counts: list[dict] = []
    beat_idx: list[int] = []
    beats_in: list[bool] = []

    for bi, (bar_num, step, extra) in enumerate(bar_specs):
        b0_beat = pad_beats + bi * 8
        for c in range(1, 9):
            counts.append({"bar": bar_num, "count": c})
            beat_idx.append((b0_beat + c - 1) * frames_per_beat)
            beats_in.append(True)

        # Paint a clear arm pulse inside this bar (120 deg swing over 2 beats)
        f_bar_start = b0_beat * frames_per_beat
        f_bar_end = (b0_beat + 8) * frames_per_beat
        for m in range(n_members):
            if step is None:
                delay_beats = 0.0
            else:
                delay_beats = m * step + (extra[m] if extra is not None else 0.0)
            # Centre the pulse inside the bar regardless of wave direction
            base_beat = 1.5 if (step is None or step >= 0) else 6.5
            centre_f = f_bar_start + (base_beat + delay_beats) * frames_per_beat
            for fi in range(max(0, f_bar_start - 18), min(n_frames, f_bar_end + 18)):
                dist_beats = abs(fi - centre_f) / frames_per_beat
                ang = (2.0 * np.pi / 3.0) * max(0.0, 1.0 - dist_beats / 1.1)
                if ang > 0.0:
                    vec = _unit_vec(ang)
                    for seg in ARM_SEGS:
                        dirs[m][seg][fi] = vec

    return {
        "t": t,
        "fps": fps,
        "beat_s": beat_s,
        "M": n_members,
        "tids": tids,
        "boxes": boxes,
        "member_cols": [[m] for m in range(n_members)],
        "dirs": dirs,
        "counts": counts,
        "beat_idx": np.array(beat_idx, dtype=int),
        "beats_in": np.array(beats_in, dtype=bool),
        "dup_frames": [0] * n_members,
        "track_cuts": [],
        "active_range": (0, n_frames - 1),
    }


def test_build_sheet_waves_directions_and_guards() -> None:
    # Exact 4-frame offset (4/6 = 0.667 beats at 15 fps, 0.4 s/beat) with step = +-1.5 beats
    err = 4.0 / 6.0
    S = _make_wave_session(
        bar_specs=[
            (1, None, None),  # unison -> silent
            (2, 1.5, [0.0, 0.0, 0.0, err]),  # L->R: single late runner at end of line ('4')
            (3, 1.5, [-err, 0.0, 0.0, 0.0]),  # L->R: single early starter ('1')
            (4, -1.5, [err, 0.0, 0.0, 0.0]),  # R->L: single late runner at end of line ('1')
            (5, -1.5, [0.0, 0.0, 0.0, -err]),  # R->L: single early starter ('4')
        ]
    )
    mids = ["1", "2", "3", "4"]
    waves = sheet_export.build_sheet_waves(S, mids)
    assert [w["bar"] for w in waves] == [2, 3, 4, 5], waves

    w_lr_late, w_lr_early, w_rl_late, w_rl_early = waves

    def flagged(w: dict) -> list[str]:
        return [m for m in w["order"] if abs(w["offBeats"][m]) >= 0.5]

    # L->R, single late last runner ('4')
    assert w_lr_late["direction"] == "left_to_right" and abs(w_lr_late["stepBeats"] - 1.5) <= 0.05, w_lr_late
    assert w_lr_late["offBeats"]["4"] >= 0.6, w_lr_late
    assert flagged(w_lr_late) == ["4"], w_lr_late

    # L->R, single early starter ('1')
    assert w_lr_early["direction"] == "left_to_right" and abs(w_lr_early["stepBeats"] - 1.5) <= 0.05, w_lr_early
    assert w_lr_early["offBeats"]["1"] <= -0.6, w_lr_early
    assert flagged(w_lr_early) == ["1"], w_lr_early

    # R->L, single late last runner ('1') -> '+' (late), NOT 0 with teammates negative
    assert w_rl_late["direction"] == "right_to_left" and abs(w_rl_late["stepBeats"] + 1.5) <= 0.05, w_rl_late
    assert w_rl_late["offBeats"]["1"] >= 0.6, w_rl_late
    assert flagged(w_rl_late) == ["1"], w_rl_late

    # R->L, single early starter ('4') -> '-' (early)
    assert w_rl_early["direction"] == "right_to_left" and abs(w_rl_early["stepBeats"] + 1.5) <= 0.05, w_rl_early
    assert w_rl_early["offBeats"]["4"] <= -0.6, w_rl_early
    assert flagged(w_rl_early) == ["4"], w_rl_early

    for w in waves:
        assert w["order"] == ["1", "2", "3", "4"], w
        assert set(w["offBeats"].keys()) == set(w["order"]), w
        assert "-0.0" not in json.dumps(w["offBeats"]), w["offBeats"]

    # Exclude / valid_bars / < 3 member guards
    assert [w["bar"] for w in sheet_export.build_sheet_waves(S, mids, exclude_bars={2, 4})] == [3, 5]
    assert [w["bar"] for w in sheet_export.build_sheet_waves(S, mids, valid_bars={1, 2})] == [2]
    assert sheet_export.build_sheet_waves(S, ["1", "2"]) == []

    # Pure unison session -> empty list
    S_uni = _make_wave_session(bar_specs=[(1, None, None), (2, None, None)])
    assert sheet_export.build_sheet_waves(S_uni, mids) == []
    print("  [PASS] build_sheet_waves (L->R & R->L late-end/early-start signs, unison silence, guards, no -0.0)")


def test_role_exempt_excluded_from_wave_detection() -> None:
    # 5 members standing L->R: '1','2','3','4','5'. Member '3' (index 2) is role-exempt and holds static arms
    # while the 4 graded members ('1','2','4','5') run a clean +1.0-beat wave across adjacent graded slots.
    S = _make_wave_session(bar_specs=[(1, 1.0, [0.0, 0.0, 0.0, -1.0, -1.0])], n_members=5)
    # Overwrite exempt member '3' (index 2) with static arms so it contradicts both neighbours
    for seg in ARM_SEGS:
        S["dirs"][2][seg][:] = _unit_vec(0.0)

    # Without role_exempt, the exempt member breaks wave detection
    assert [r for r in find_waves(S) if r["wave"]] == []

    # With role_exempt={'3'}, the 4 graded members detect cleanly with no skew
    waves = sheet_export.build_sheet_waves(S, ["1", "2", "3", "4", "5"], role_exempt={"3"})
    assert len(waves) == 1, waves
    w = waves[0]
    assert w["bar"] == 1 and w["direction"] == "left_to_right", w
    assert w["order"] == ["1", "2", "4", "5"], w
    assert "3" not in w["offBeats"], w
    assert abs(w["stepBeats"] - 1.0) <= 0.05, w
    assert all(abs(v) <= 0.05 for v in w["offBeats"].values()), w
    print("  [PASS] role-exempt exclusion (exempt leader does not break detection or skew stepBeats)")


def test_missing_middle_member_counts_as_two_steps() -> None:
    # 5 non-exempt members L->R running a +1.0-beat wave, and member '3' (slot 2) is occluded during bar 1.
    # Also bar 2: +1.0-beat wave with member '3' occluded (no boxes in bar 2) and member '5' late by +0.5 beat.
    S = _make_wave_session(
        bar_specs=[
            (1, 1.0, [0.0, 0.0, 0.0, 0.0, 0.0]),
            (2, 1.0, [0.0, 0.0, 0.0, 0.0, 0.5]),
        ],
        n_members=5,
    )
    # Occlude member '3' (index 2) arms on both bars (keep boxes intact so slot is known in-bar; also test NaN boxes)
    for seg in ARM_SEGS:
        S["dirs"][2][seg][:] = np.nan
    # Remove member '3' boxes during bar 2 only to exercise clip-wide fallback x ordering
    b2_start = int(S["beat_idx"][8])
    b2_end = int(S["beat_idx"][15] + round(S["beat_s"] * S["fps"]))
    tid3 = S["tids"][2]
    for fi in range(b2_start, b2_end):
        S["boxes"][tid3].pop(fi, None)

    waves = sheet_export.build_sheet_waves(S, ["1", "2", "3", "4", "5"])
    assert [w["bar"] for w in waves] == [1, 2], waves
    w1, w2 = waves
    assert w1["order"] == ["1", "2", "4", "5"], w1
    assert abs(w1["stepBeats"] - 1.0) <= 0.05, w1
    assert all(abs(v) <= 0.05 for v in w1["offBeats"].values()), w1

    assert w2["order"] == ["1", "2", "4", "5"], w2
    assert abs(w2["stepBeats"] - 1.0) <= 0.05, w2
    assert w2["offBeats"]["5"] >= 0.5, w2
    assert [m for m in w2["order"] if abs(w2["offBeats"][m]) >= 0.5] == ["5"], w2
    print("  [PASS] missing middle member uses full-line slot index (2-step gap, not 1-step)")


def test_export_sheet_neutralizes_wave_bar_and_omits_when_empty() -> None:
    def run_synthetic_export(has_wave: bool) -> dict:
        bar_specs = [(1, None, None), (2, 1.0 if has_wave else None, [0.0, 0.0, 0.0, 0.0] if has_wave else None)]
        S = _make_wave_session(bar_specs=bar_specs)
        with tempfile.TemporaryDirectory() as tmp:
            d = Path(tmp)
            (d / "tracks.json").write_text(json.dumps({"size": [1920, 1080]}), encoding="utf-8")
            S["d"] = d

            mids = ["1", "2", "3", "4"]
            members_doc: dict[str, list[dict]] = {m: [] for m in mids}
            for idx, c in enumerate(S["counts"]):
                fi = int(S["beat_idx"][idx])
                t_sec = float(S["t"][fi])
                bar_num, cnt_num = int(c["bar"]), int(c["count"])
                for m in mids:
                    if bar_num == 1:
                        # Unison bar: member 4 does "down" on count 3 -> clear off cell (2 arm cells)
                        shape = "down" if (m == "4" and cnt_num == 3) else "T side"
                        leg = "stand"
                    else:
                        # Bar 2: staggered arms AND sequential kneel (member 4 kneels while 1/2/3 stand)
                        shape = "down" if (m in ("3", "4") and cnt_num <= 3) else "up"
                        leg = "kneel" if (m == "4" and cnt_num in (2, 3)) else "stand"
                    members_doc[m].append(
                        {
                            "bar": bar_num,
                            "count": cnt_num,
                            "fi": fi,
                            "t": t_sec,
                            "L": shape,
                            "R": shape,
                            "leg": leg,
                            "leg_conf": 0.95,
                            "leg_low_peak": 0.0,
                            "scores": {"L": {shape: -0.1, "T side": -5.0}, "R": {shape: -0.1, "T side": -5.0}},
                        }
                    )

            k2 = np.full((len(S["t"]), 4, 17, 3), np.nan, dtype=np.float32)
            for m in range(4):
                k2[:, m, 0] = [200.0 + m * 200.0, 300.0, 0.95]
                k2[:, m, 1] = [240.0 + m * 200.0, 650.0, 0.95]

            fake_row = {"model": "mock", "audio": "audio/mock.wav", "members": 4, "ref": 1}
            with (
                patch.object(sheet_export, "source_row", return_value=fake_row),
                patch.object(sheet_export, "load_session", return_value=S),
                patch.object(sheet_export, "stitch_2d_keypoints", return_value=k2),
                patch.object(sheet_export, "load_canon_doc", return_value=({"members": members_doc}, "cached")),
                patch.object(sheet_export, "load_role_exempt", return_value=set()),
                patch.object(sheet_export, "build_sheet_formation", return_value=(None, None)),
            ):
                sheet, _, _, _ = sheet_export.export_sheet("synwave_000-020")
                return sheet

    sh_wave = run_synthetic_export(has_wave=True)
    sh_plain = run_synthetic_export(has_wave=False)

    # 1. No-wave sheet omits "waves" completely and has arm + leg off cells on bar 2
    assert "waves" not in sh_plain, sh_plain.keys()
    b2_plain_arm_offs = sum(
        (c["cells"][m]["relL"] == "off") + (c["cells"][m]["relR"] == "off")
        for c in sh_plain["counts"]
        if c["bar"] == 2
        for m in ("1", "2", "3", "4")
    )
    b2_plain_leg_offs = sum(
        c["cells"][m]["legGrade"] == "off"
        for c in sh_plain["counts"]
        if c["bar"] == 2
        for m in ("1", "2", "3", "4")
    )
    assert b2_plain_arm_offs > 0 and b2_plain_leg_offs > 0, (b2_plain_arm_offs, b2_plain_leg_offs)

    # 2. Wave sheet exports waves[] for bar 2 and neutralises ALL bar-2 arm AND leg cells
    assert "waves" in sh_wave and len(sh_wave["waves"]) == 1, sh_wave.get("waves")
    w = sh_wave["waves"][0]
    assert w["bar"] == 2 and w["direction"] == "left_to_right" and w["order"] == ["1", "2", "3", "4"], w
    assert "2" not in sh_wave["parts"], sh_wave["parts"]

    b2_wave = [c for c in sh_wave["counts"] if c["bar"] == 2]
    assert len(b2_wave) == 8
    for c in b2_wave:
        for m in ("1", "2", "3", "4"):
            cell = c["cells"][m]
            assert cell["relL"] is None and cell["relR"] is None, (c["count"], m, cell)
            assert cell["refL"] is None and cell["refR"] is None, (c["count"], m, cell)
            assert cell["L"] is not None and cell["R"] is not None, cell  # decoded shapes kept
            assert cell["box"] is not None, cell
            assert cell["leg"] in ("stand", "kneel"), cell  # decoded leg label kept
            assert cell["refLeg"] is None and cell["legGrade"] == "none", (c["count"], m, cell)

    # 3. Unison bar 1 is untouched (member 4 keeps its 2 off cells on count 3) and unsure is NOT inflated
    b1_wave = [c for c in sh_wave["counts"] if c["bar"] == 1]
    b1_plain = [c for c in sh_plain["counts"] if c["bar"] == 1]
    assert b1_wave == b1_plain
    assert sh_wave["summary"]["4"]["judged"] == 16  # 8 counts x 2 arms on bar 1 only
    assert sh_wave["summary"]["4"]["unsure"] == 0  # wave cells are NOT counted as unsure
    assert sh_wave["summary"]["1"]["judged"] == 16 and sh_wave["summary"]["1"]["match"] == 1.0
    print(
        f"  [PASS] export_sheet wave neutralisation (bar 2 arm offs {b2_plain_arm_offs} -> 0, "
        f"leg offs {b2_plain_leg_offs} -> 0, bar 1 identical, unsure=0, plain omits waves)"
    )


def main() -> None:
    print("=== Wave Evaluation Tests (waves-eval2) ===")
    test_build_sheet_waves_directions_and_guards()
    test_role_exempt_excluded_from_wave_detection()
    test_missing_middle_member_counts_as_two_steps()
    test_export_sheet_neutralizes_wave_bar_and_omits_when_empty()
    print("ALL WAVE EVAL TESTS PASSED")


if __name__ == "__main__":
    main()
