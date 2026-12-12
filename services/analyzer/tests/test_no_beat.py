import json

import numpy as np
import pytest

from kc_analyzer import analyze, audio as audio_mod, cli, ingest, pipeline
from conftest import make_series
from test_analyze import counts_for, swing


def test_analyze_rejects_missing_tempo_with_a_clear_error():
    ser = make_series(3, 60, 15.0, lambda m, i: {"arm": (-swing(i), -swing(i), 180 + swing(i), 180 + swing(i))})
    beats = np.arange(0.0, 4.0, 0.4)
    with pytest.raises(ValueError, match="no usable beat grid"):
        analyze.analyze(ser, beats, counts_for(beats), "audio", None, None, None)  # type: ignore[arg-type]


def _params(tmp_path):
    return pipeline.Params(clip_id="x", video=str(tmp_path / "v.mp4"))


def test_audio_without_a_beat_falls_back_to_motion_instead_of_crashing(tmp_path, monkeypatch, capsys):
    """speech / silence: beat_this returns < 4 beats and bpm None; used to crash with TypeError in analyze()."""
    monkeypatch.setattr(ingest, "extract_audio", lambda *a, **k: True)
    monkeypatch.setattr(audio_mod, "analyze_audio", lambda *a, **k: {"bpm": None, "beats": [1.0, 2.0], "downbeats": [], "counts": [],
                                                                    "sections": [], "countOffset": 0, "_meta": {"device": "cpu"}})
    meta = {"hasAudio": True, "duration": 10.0}
    block, src, _ = pipeline.stage_audio(_params(tmp_path), tmp_path, meta, False)
    assert block is None and src == "motion-derived"
    assert "no usable beat" in capsys.readouterr().out + ""  # logged on the stdout the web UI parses
    # the cached unusable result behaves the same on the next run
    block2, src2, _ = pipeline.stage_audio(_params(tmp_path), tmp_path, meta, False)
    assert block2 is None and src2 == "motion-derived"


def test_cli_turns_value_errors_into_one_line(monkeypatch, capsys):
    def boom(args):
        raise ValueError("no usable beat grid (tempo missing)")

    monkeypatch.setattr(cli, "_dispatch", boom)
    assert cli.main(["nulltest", "x"]) == 2
    err = capsys.readouterr().err
    assert err.strip() == "[error] no usable beat grid (tempo missing)"
