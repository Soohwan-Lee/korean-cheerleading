"""Benchmark windows: frontal, fixed-camera action-song clips (hard spans: turns, crossings, kneels).

The window list is private (which clips were used is not published). It lives in
``<KC_MEDIA_ROOT>/posebench/windows.tsv`` with tab-separated columns
``clip_id  start_s  end_s  note``; lines starting with ``#`` are ignored.
"""

from __future__ import annotations

import json
import os
from pathlib import Path

# Frames sampled per second. 15 is the benchmark default; KC_FPS overrides it for a denser run (fast
# cheer tempos: at 157 bpm a count is 5.7 frames at 15 fps), whose windows get a "_f<fps>" suffix so both
# runs of a window live side by side.
FPS = float(os.environ.get("KC_FPS", "15"))


def media_root() -> Path:
    env = os.environ.get("KC_MEDIA_ROOT")
    return Path(env).expanduser() if env else Path.home() / "Desktop" / "KC-local"


def work_root() -> Path:
    return media_root() / "posebench"


def load_windows() -> list[tuple[str, float, float, str]]:
    path = work_root() / "windows.tsv"
    if not path.exists():
        raise SystemExit(f"missing {path}: list benchmark windows there (clip_id, start_s, end_s, note)")
    rows = []
    for line in path.read_text(encoding="utf-8").splitlines():
        if not line.strip() or line.startswith("#"):
            continue
        clip, start, end, *note = line.split("\t")
        rows.append((clip, float(start), float(end), note[0] if note else ""))
    return rows


def window_id(clip: str, start: float, end: float) -> str:
    base = f"{clip}_{int(start):03d}-{int(end):03d}"
    return base if FPS == 15.0 else f"{base}_f{FPS:g}"


def roles_path() -> Path:
    return work_root() / "roles.json"


def _sort_member_ids(ids: set[str] | list[str]) -> list[str]:
    return sorted(set(ids), key=lambda x: (0, int(x)) if x.isdigit() else (1, x))


def load_role_exempt(wid: str | None, roles_file: Path | None = None) -> set[str]:
    """Read posebench `roleExempt` member IDs for `wid` from `<work_root>/roles.json`.

    Never reads the older analyzer's `library/<vid>/ids.json` because posebench member
    numbering differs from kc-ids numbering.
    """
    if not wid:
        return set()
    path = roles_file if roles_file is not None else roles_path()
    if not path.exists():
        return set()
    doc = json.loads(path.read_text(encoding="utf-8"))
    if not isinstance(doc, dict):
        raise TypeError(f"{path}: expected JSON object keyed by window id")
    entry = doc.get(wid)
    if entry is None:
        return set()
    if not isinstance(entry, dict):
        raise TypeError(f"{path}[{wid!r}]: expected object with roleExempt list")
    raw = entry.get("roleExempt", [])
    if not isinstance(raw, list):
        raise TypeError(f"{path}[{wid!r}].roleExempt: expected list")
    out: set[str] = set()
    for item in raw:
        if isinstance(item, int) and not isinstance(item, bool) and item > 0:
            out.add(str(item))
        elif isinstance(item, str) and item.strip():
            out.add(item.strip())
        else:
            raise ValueError(f"{path}[{wid!r}].roleExempt: invalid member id {item!r}")
    return out


def role_exempt_key(wid: str | None, roles_file: Path | None = None) -> list[str]:
    """Canonical sorted list of role-exempt member IDs for cache keys and metadata."""
    return _sort_member_ids(load_role_exempt(wid, roles_file=roles_file))
