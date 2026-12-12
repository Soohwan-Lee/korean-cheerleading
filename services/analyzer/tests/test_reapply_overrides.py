import pytest

from kc_analyzer import cli, pipeline


def test_overrides_keep_saved_values_when_none():
    run = {"floor": "0.1,0.9,0.9,0.9,0.8,0.5,0.2,0.5", "stage_w": 9.0, "stage_d": 5.0, "members": 6}
    assert pipeline.apply_overrides(run, {"floor": None, "stage_w": None, "members": 7}) == {**run, "members": 7}
    assert run["members"] == 6  # input not mutated


def test_stage_size_override_and_floor_reset():
    run = {"floor": "0.1,0.9,0.9,0.9,0.8,0.5,0.2,0.5", "stage_w": 10.0, "stage_d": 6.0}
    out = pipeline.apply_overrides(run, {"stage_w": 8.0, "stage_d": 4.5})
    assert (out["stage_w"], out["stage_d"], out["floor"]) == (8.0, 4.5, run["floor"])
    assert pipeline.apply_overrides(run, {"floor": ""})["floor"] is None
    assert pipeline.apply_overrides(run, {"floor": "auto"})["floor"] is None
    assert pipeline.apply_overrides({}, {"floor": " AUTO "})["floor"] is None


@pytest.mark.parametrize("bad", [0, -1, "x"])
def test_stage_size_must_be_positive(bad):
    with pytest.raises(ValueError):
        pipeline.apply_overrides({"stage_w": 10.0}, {"stage_w": bad})


def test_cli_passes_stage_size_and_empty_floor(monkeypatch):
    seen = {}
    monkeypatch.setattr(pipeline, "reapply", lambda clip_id, **kw: seen.update(clip=clip_id, **kw))
    assert cli.main(["reapply", "c", "--floor=", "--stage-w", "8", "--stage-d", "4.5"]) == 0
    assert seen == {"clip": "c", "members": None, "floor": "", "count_offset": None, "stage_w": 8.0, "stage_d": 4.5}
