"""Stage 7: write the exact `kc-analysis-v3` JSON (no NaN, small floats)."""

from __future__ import annotations

import json
import math
from datetime import datetime, timezone
from pathlib import Path

from . import __version__
from .config import SCHEMA, THRESHOLDS


def clean(obj):
    """Recursively replace non-finite floats by None (JSON has no NaN)."""
    if isinstance(obj, float):
        return obj if math.isfinite(obj) else None
    if isinstance(obj, dict):
        return {k: clean(v) for k, v in obj.items()}
    if isinstance(obj, (list, tuple)):
        return [clean(v) for v in obj]
    return obj


def build_frames(identity_frames, times, floors: dict | None) -> list[dict]:
    out = []
    for i, fr in enumerate(identity_frames):
        people = []
        for pid, p in fr.items():
            fl = None
            if floors is not None and pid in floors:
                v = floors[pid][i]
                if math.isfinite(v[0]) and math.isfinite(v[1]):
                    fl = [round(float(v[0]), 2), round(float(v[1]), 2)]
            people.append({
                "id": pid,
                "kp": [[round(float(x), 4), round(float(y), 4), round(float(c), 3)] for x, y, c in p.kp],
                "box": [round(float(b), 4) for b in p.box],
                "floor": fl,
                "occluded": bool(p.occluded),
                **({"idConfidence": round(float(p.id_conf), 2)} if p.id_conf < 0.995 else {}),
            })
        people.sort(key=lambda d: d["id"])
        out.append({"t": round(float(times[i]), 3), "people": people})
    return out


def assemble(*, source: dict, pipeline: dict, audio: dict, members: list[dict], frames: list[dict],
             floor: dict | None, windows: list[dict], events: dict, summary: dict) -> dict:
    audio = {k: v for k, v in audio.items() if not k.startswith("_")}
    doc = {
        "schema": SCHEMA,
        "createdAt": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "source": source,
        "pipeline": {**pipeline, "version": __version__},
        "audio": audio,
        "members": members,
        "frames": frames,
        "floor": floor,
        "judgements": {"unit": "half-beat", "thresholds": {k: list(v) for k, v in THRESHOLDS.items()}, "windows": windows},
        "events": events,
        "summary": summary,
    }
    return clean(doc)


def write_json(path: Path, doc: dict) -> None:
    tmp = path.with_suffix(path.suffix + ".tmp")
    tmp.write_text(json.dumps(doc, ensure_ascii=False, separators=(",", ":"), allow_nan=False), encoding="utf-8")
    tmp.replace(path)
