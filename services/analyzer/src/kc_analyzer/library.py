"""Local media library: ~/Desktop/KC-local/library/<clipId>/ + index.json."""

from __future__ import annotations

import json
import os
import shutil
from pathlib import Path

import cv2

from .config import IDS_SCHEMA, library_dir, media_root


def clip_dir(clip_id: str) -> Path:
    d = library_dir(clip_id)
    d.mkdir(parents=True, exist_ok=True)
    return d


def link_video(src: Path, clip: Path, copy: bool = False) -> Path:
    dst = clip / "video.mp4"
    if dst.is_symlink() or dst.exists():
        same = (dst.resolve() == src.resolve()) if dst.is_symlink() else (dst.stat().st_size == src.stat().st_size)
        if same:
            return dst
        dst.unlink()  # stale link/copy of another file: caches built from it are invalid, callers use --force
    if copy:
        shutil.copy2(src, dst)
        return dst
    try:
        os.symlink(src.resolve(), dst)
    except OSError:  # e.g. Windows without symlink privilege
        shutil.copy2(src, dst)
    return dst


def read_json(path: Path, default=None):
    if not path.exists():
        return default
    return json.loads(path.read_text(encoding="utf-8"))


def write_json_compact(path: Path, obj) -> None:
    path.write_text(json.dumps(obj, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")


def load_ids(clip: Path) -> dict | None:
    ids = read_json(clip / "ids.json")
    if ids is not None and ids.get("schema") not in (None, IDS_SCHEMA):
        raise ValueError(f"ids.json: unexpected schema {ids.get('schema')!r}")
    return ids


def split_title(title: str | None) -> tuple[str, str]:
    """'Club A — Song B' -> (school, song)."""
    if not title:
        return "", ""
    for sep in (" — ", " - ", " – "):
        if sep in title:
            a, b = title.split(sep, 1)
            return a.strip(), b.strip()
    return title.strip(), ""


def update_index(clip_id: str, analysis: dict) -> None:
    path = media_root() / "library" / "index.json"
    index = read_json(path, []) or []
    school, song = split_title(analysis["source"].get("title"))
    entry = {
        "clipId": clip_id,
        "title": analysis["source"].get("title") or clip_id,
        "school": school,
        "song": song,
        "duration": analysis["source"]["duration"],
        "members": len(analysis["members"]),
        "total": analysis["summary"]["total"],
    }
    index = [e for e in index if e.get("clipId") != clip_id] + [entry]
    index.sort(key=lambda e: e["clipId"])
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(index, ensure_ascii=False, indent=1), encoding="utf-8")


def write_thumb(video: Path, out: Path, t: float, width: int = 480) -> None:
    cap = cv2.VideoCapture(str(video))
    cap.set(cv2.CAP_PROP_POS_MSEC, t * 1000.0)
    ok, img = cap.read()
    cap.release()
    if not ok:
        return
    h = int(img.shape[0] * width / img.shape[1])
    cv2.imwrite(str(out), cv2.resize(img, (width, h)), [cv2.IMWRITE_JPEG_QUALITY, 85])
