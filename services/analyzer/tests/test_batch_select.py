import json

from kc_analyzer import cli

ENTRIES = [
    {"id": "p1", "kind": "performance", "file": "p1.mp4"},
    {"id": "t1", "kind": "tutorial", "file": "t1.mp4"},
    {"id": "t2", "kind": "tutorial", "file": "t2.mp4"},
]


def test_select_by_kind_and_only():
    assert [e["id"] for e in cli.select_batch(ENTRIES, None, "performance")[0]] == ["p1"]
    assert [e["id"] for e in cli.select_batch(ENTRIES, {"t2"}, "tutorial")[0]] == ["t2"]
    assert [e["id"] for e in cli.select_batch(ENTRIES, None, "all")[0]] == ["p1", "t1", "t2"]


def test_wrong_kind_names_the_available_kinds():
    picked, problem = cli.select_batch(ENTRIES, {"t1", "t2"}, "performance")
    assert picked == []
    assert problem == "no clips matched --kind=performance (2 tutorials available: use --kind tutorial or --kind all)"


def test_unknown_only_ids():
    picked, problem = cli.select_batch(ENTRIES, {"nope"}, "all")
    assert picked == [] and "no clips matched --only=nope" in problem


def test_batch_cli_exits_2_on_empty_selection(tmp_path, monkeypatch, capsys):
    monkeypatch.setenv("KC_MEDIA_ROOT", str(tmp_path / "media"))
    man = tmp_path / "manifest.json"
    man.write_text(json.dumps(ENTRIES))
    assert cli.main(["batch", str(man), "--only=t1,t2"]) == 2
    err = capsys.readouterr().err
    assert err.startswith("[error] no clips matched --kind=performance")
    assert not (tmp_path / "media" / "library" / "batch-summary.json").exists()  # nothing was written
