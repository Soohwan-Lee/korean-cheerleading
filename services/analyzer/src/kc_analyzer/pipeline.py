"""Orchestration: ingest -> audio -> pose -> track/ID -> floor -> analyze -> write (with stage caches)."""

from __future__ import annotations

import json
import time
from dataclasses import dataclass, field, asdict
from pathlib import Path

import numpy as np

from . import audio as audio_mod
from . import floor as floor_mod
from . import identity, ingest, library, motion, pose, track, writer
from .analyze import Options, analyze as run_analyze
from .config import DEFAULT_STAGE_D, DEFAULT_STAGE_W


@dataclass
class Params:
    clip_id: str
    video: str | None = None
    title: str | None = None
    fps: float = 15.0
    members: int | None = None
    start: float | None = None
    end: float | None = None
    floor: str | None = None
    stage_w: float = DEFAULT_STAGE_W
    stage_d: float = DEFAULT_STAGE_D
    count_offset: int | None = None
    bpm: float | None = None
    beat_offset: float = 0.0
    audio_file: str | None = None
    audio_offset: float = 0.0
    pose_model: str = "m"
    refine: str = "rtmpose-l"
    flip_tta: bool = True
    tiles: int = 1
    quality: str = "standard"      # standard | high (stage-band tiles for small, far dancers; ~5x slower)
    force: bool = False
    copy: bool = False
    extra: dict = field(default_factory=dict)


def log(msg: str) -> None:
    print(msg, flush=True)


# ------------------------------------------------------------------ beats
def manual_grid(bpm: float, offset: float, duration: float) -> np.ndarray:
    period = 60.0 / bpm
    first = offset % period
    return np.arange(first, duration + 1e-9, period)


def audio_block_from_beats(beats: np.ndarray, bpm: float, phase: int, duration: float, sections=None, downbeats=None) -> dict:
    counts = audio_mod.build_counts(len(beats), beats, phase)
    if downbeats is None:
        downbeats = beats[phase % 4 :: 4]
    return {
        "bpm": round(float(bpm), 2),
        "beats": [round(float(b), 3) for b in beats],
        "downbeats": [round(float(b), 3) for b in downbeats],
        "countOffset": int(phase),
        "counts": counts,
        "sections": sections or [{"start": 0.0, "end": round(duration, 3), "label": "구간 A"}],
    }


def _usable_grid(block: dict | None) -> bool:
    """A beat grid needs a tempo and a few beats; speech / silence / noise gives neither."""
    return bool(block) and bool(block.get("bpm")) and len(block.get("beats", [])) >= 4


NO_BEAT_MSG = ("[audio] no usable beat found in the audio (silence, speech or noise?) -> beats are derived from motion, "
               "timing is not graded (use --bpm / --audio for a reliable grid)")


def stage_audio(p: Params, clip: Path, meta: dict, force: bool) -> tuple[dict | None, str, dict]:
    """Returns (audio block or None, source tag, info). None => derive from motion later."""
    cache = clip / "audio.json"
    if cache.exists() and not force:
        c = json.loads(cache.read_text(encoding="utf-8"))
        if c["source"].startswith("beat_this") and len(c["block"].get("beats", [])) >= 4:
            bpm = audio_mod.robust_bpm(np.asarray(c["block"]["beats"], float))  # cheap, keeps old caches current
            if bpm:
                c["block"]["bpm"] = round(bpm, 2)
        if not _usable_grid(c["block"]):
            log(NO_BEAT_MSG)
            return None, "motion-derived", {}
        return c["block"], c["source"], c.get("info", {})
    wav = clip / "audio.wav"
    src_tag, offset = None, 0.0
    if p.bpm:
        beats = manual_grid(p.bpm, p.beat_offset, meta["duration"])
        block = audio_block_from_beats(beats, p.bpm, p.count_offset or 0, meta["duration"])
        src_tag, info = f"manual bpm {p.bpm}", {}
    else:
        if p.audio_file:
            ok = ingest.extract_audio(Path(p.audio_file), wav)
            offset = p.audio_offset
            src_tag = "beat_this final0 (external audio)"
        else:
            ok = meta["hasAudio"] and ingest.extract_audio(clip / "video.mp4", wav)
            src_tag = "beat_this final0"
        if not ok:
            log("[audio] no audio track -> beats will be derived from motion (use --audio/--bpm for a reliable grid)")
            return None, "motion-derived", {}
        log("[stage] audio beat tracking")
        res = audio_mod.analyze_audio(wav, duration=None, count_offset=p.count_offset)
        info = res.pop("_meta")
        if offset:
            for k in ("beats", "downbeats"):
                res[k] = [round(v + offset, 3) for v in res[k]]
            for c in res["counts"]:
                c["t"] = round(c["t"] + offset, 3)
            for s in res["sections"]:
                s["start"], s["end"] = round(s["start"] + offset, 3), round(s["end"] + offset, 3)
        block = res
        log(f"[audio] bpm={block['bpm']} beats={len(block['beats'])} countOffset={block['countOffset']} device={info['device']}")
    cache.write_text(json.dumps({"block": block, "source": src_tag, "info": info}, ensure_ascii=False), encoding="utf-8")
    if not _usable_grid(block):
        log(NO_BEAT_MSG)
        return None, "motion-derived", {}
    return block, src_tag, info


def pose_cache_matches(raw: dict, p: Params, start: float, end: float) -> bool:
    """Return True only when cached `poses.raw.json` was generated with matching extraction settings."""
    pl = raw.get("pipeline") or {}
    want_refine = p.refine or "none"
    want_tta = bool(p.flip_tta and want_refine != "none")
    return (
        abs(raw["samplingFps"] - p.fps) < 1e-6
        and abs(raw["span"][0] - start) < 1e-3
        and abs(raw["span"][1] - end) < 1e-3
        and pl.get("tiles", 1) == p.tiles
        and pl.get("quality", "standard") == p.quality
        and str(pl.get("pose", "")).endswith(p.pose_model)
        and pl.get("refine", "none") == want_refine
        and bool(pl.get("flipTta", False)) == want_tta
    )


# ------------------------------------------------------------------ run
def run_video(p: Params) -> dict:
    t_all = time.time()
    log("[stage] probe")
    clip = library.clip_dir(p.clip_id)
    src = Path(p.video).expanduser()
    video = library.link_video(src, clip, copy=p.copy)
    meta = ingest.probe(video)
    start = max(p.start or 0.0, 0.0)
    end = min(p.end if p.end else meta["duration"], meta["duration"])

    # stage 3-4: pose + tracklets (cached)
    raw_path = clip / "poses.raw.json"
    raw = None if p.force else library.read_json(raw_path)
    if raw is not None and not pose_cache_matches(raw, p, start, end):
        log("[pose] cache parameters differ -> re-running pose")
        raw = None
    if raw is None:
        raw = pose.run_pose(
            video,
            start,
            end,
            p.fps,
            meta,
            model=p.pose_model,
            tiles=p.tiles,
            quality=p.quality,
            refine=p.refine,
            flip_tta=p.flip_tta,
            log=log,
        )
        log(f"[pose] {raw['timing']} provider={raw['pipeline']['provider']}")
        raw["tracklets"] = track.build_tracklets(raw["frames"], p.fps, meta["width"], meta["height"])
        library.write_json_compact(raw_path, raw)
        log(f"[track] {len(raw['tracklets'])} tracklets")
    raw["run"] = asdict(p)
    return finish(p, clip, meta, raw, t_all)


def finish(p: Params, clip: Path, meta: dict, raw: dict, t_all: float) -> dict:
    """Stages 4b-7 (everything after the pose cache). Shared by `video` and `reapply`."""
    W, H = meta["width"], meta["height"]
    fps = raw["samplingFps"]
    times = [f["t"] for f in raw["frames"]]
    start, end = raw["span"]

    overrides = library.load_ids(clip)
    log("[stage] identity stitching")
    idn = identity.resolve(raw, fps, members=p.members, overrides=overrides)
    log(f"[id] members={len(idn.members)} (estimated {idn.info['membersEstimated']}, requested {p.members}) "
        f"tracklets={idn.info['tracklets']} excluded={len(idn.info['excluded'])} leftover={len(idn.info['leftover'])}")
    member_ids = [m["id"] for m in idn.members]

    # stage 5: floor
    floor = None
    if p.floor:
        floor = floor_mod.manual_floor(floor_mod.parse_floor_arg(p.floor, W, H), p.stage_w, p.stage_d)
    else:
        floor = floor_mod.auto_floor(idn.frames, W, H)
    floors = None
    if floor is not None:
        hmat = floor_mod.homography(floor, W, H)
        floors = {}
        ids_all = {pid for fr in idn.frames for pid in fr}
        for pid in ids_all:
            arr = np.full((len(idn.frames), 2), np.nan)
            for i, fr in enumerate(idn.frames):
                if pid in fr:
                    fp = floor_mod.foot_point(fr[pid].kp)
                    if fp is not None:
                        arr[i] = floor_mod.apply_h(hmat, (fp * np.array([W, H]))[None, :])[0]
            floors[pid] = _median3(arr)
        log(f"[floor] method={floor['method']}")

    # stage 6
    series = motion.build_series(idn.frames, times, member_ids, fps, W, H)
    log("[stage] judgements")
    audio_block, beat_src, _ = stage_audio(p, clip, meta, p.force)
    beat_source = "audio"
    if audio_block is None:
        stops = motion.detect_stops(series)
        mb = motion.motion_beats(series, stops, meta["duration"])
        if mb is None:
            log("[audio] motion tempo estimation failed -> assuming 120 BPM (arm/leg judgements are unaffected; timing is not graded)")
            audio_block = audio_block_from_beats(manual_grid(120.0, 0.0, meta["duration"]), 120.0, 0, meta["duration"])
            beat_src, beat_source = "assumed 120 BPM (no audio, tempo estimation failed)", "motion-derived"
        else:
            audio_block = audio_block_from_beats(mb["beats"], mb["bpm"], 0, meta["duration"])
            weak = " weak periodicity" if mb["acf"] < 0.25 else ""
            beat_src, beat_source = f"motion-derived (no audio track; unreliable{weak})", "motion-derived"
            log(f"[audio] motion-derived bpm={audio_block['bpm']} (acf={mb['acf']:.2f}, phase strength={mb['phaseStrength']:.2f}){weak}")
    elif p.bpm and not p.audio_file:
        beat_source = "manual"
    beats = np.array(audio_block["beats"])
    ov = overrides or {}
    opts = Options(exempt=tuple(m for m in ov.get("roleExempt", []) or [] if m in member_ids),
                   include=tuple(m for m in ov.get("roleInclude", []) or [] if m in member_ids))
    res = run_analyze(series, beats, audio_block["counts"], beat_source, floors, floor["method"] if floor else None, audio_block["bpm"], options=opts)
    res["events"]["idUncertain"] = idn.info["uncertain"]
    log(f"[analyze] windows={len(res['windows'])} stats={res['_stats']} total={res['summary']['total']}")

    frames = writer.build_frames(idn.frames, times, floors)
    source = {"videoFile": Path(p.video).name if p.video else "video.mp4", "width": W, "height": H, "fps": meta["fps"],
              "duration": meta["duration"], "analysisFps": fps}
    title = p.title
    if title:
        source["title"] = title
    ref_tag = raw["pipeline"].get("refine")
    tta_tag = "+TTA" if raw["pipeline"].get("flipTta") else ""
    pose_str = f"{raw['pipeline']['pose']} + {ref_tag}{tta_tag}" if ref_tag and ref_tag != "none" else raw["pipeline"]["pose"]
    pipeline = {
        "pose": f"{pose_str} ({raw['pipeline']['provider']}, tiles={raw['pipeline'].get('tiles', 1)}, quality={raw['pipeline'].get('quality', 'standard')})",
        "tracker": "ByteTrack(trackers)+Hungarian tracklet stitching",
        "beats": beat_src,
        "floor": floor["method"] if floor else "none",
        "span": f"{start:.1f}-{end:.1f}s",
    }
    doc = writer.assemble(source=source, pipeline=pipeline, audio=audio_block, members=idn.members, frames=frames,
                          floor=floor, windows=res["windows"], events=res["events"], summary=res["summary"])
    writer.write_json(clip / "analysis.json", doc)
    thumb = clip / "thumb.jpg"
    if not thumb.exists() or p.force:
        library.write_thumb(clip / "video.mp4", thumb, (start + end) / 2)
    library.update_index(p.clip_id, doc)
    (clip / "run.json").write_text(json.dumps({"params": asdict(p), "identity": idn.info, "timing": raw["timing"],
                                                "wallSec": round(time.time() - t_all, 1)}, ensure_ascii=False, indent=1, default=str), encoding="utf-8")
    log(f"[done] {clip / 'analysis.json'}  ({(clip / 'analysis.json').stat().st_size / 1e6:.2f} MB, {time.time() - t_all:.1f}s)")
    return doc


def _median3(arr: np.ndarray) -> np.ndarray:
    out = arr.copy()
    for i in range(1, len(arr) - 1):
        w = arr[i - 1 : i + 2]
        ok = np.isfinite(w).all(axis=1)
        if ok.sum() >= 2 and ok[1]:
            out[i] = np.median(w[ok], axis=0)
    return out


def load_for_analysis(clip_id: str):
    """Rebuild (series, beats, counts, bpm, beat_source) from the caches of an analysed clip (no pose run)."""
    clip = library.clip_dir(clip_id)
    raw = library.read_json(clip / "poses.raw.json")
    prev = library.read_json(clip / "analysis.json")
    meta = ingest.probe(clip / "video.mp4")
    fps = raw["samplingFps"]
    times = [f["t"] for f in raw["frames"]]
    idn = identity.resolve(raw, fps, members=None, overrides=library.load_ids(clip))
    series = motion.build_series(idn.frames, times, [m["id"] for m in idn.members], fps, meta["width"], meta["height"])
    c = json.loads((clip / "audio.json").read_text(encoding="utf-8"))
    block = c["block"]
    if c["source"].startswith("beat_this"):
        bpm = audio_mod.robust_bpm(np.asarray(block["beats"], float))
        block["bpm"] = round(bpm, 2) if bpm else block["bpm"]
    return series, np.array(block["beats"]), block["counts"], block["bpm"], "audio" if c["source"].startswith("beat_this") else "manual"


def apply_overrides(run: dict, overrides: dict) -> dict:
    """Merge `reapply` overrides (None = keep the saved value) into the saved run params."""
    run = dict(run)
    for k, v in overrides.items():
        if v is not None:
            run[k] = v
    if isinstance(run.get("floor"), str) and run["floor"].strip().lower() in ("", "auto"):
        run["floor"] = None  # `--floor=` / `--floor=auto` goes back to the automatic floor
    for k in ("stage_w", "stage_d"):
        if k in run and not (isinstance(run[k], (int, float)) and run[k] > 0):
            raise ValueError(f"--{k.replace('_', '-')} must be a positive number of metres")
    return run


def reapply(clip_id: str, **overrides) -> dict:
    clip = library.clip_dir(clip_id)
    raw = library.read_json(clip / "poses.raw.json")
    if raw is None:
        raise FileNotFoundError(f"{clip}/poses.raw.json missing; run `kc-analyze video` first")
    run = dict(raw.get("run") or {})
    saved = library.read_json(clip / "run.json") or {}
    run = {**(saved.get("params") or {}), **run}
    run = apply_overrides(run, overrides)
    allowed = {f for f in Params.__dataclass_fields__}
    p = Params(**{k: v for k, v in run.items() if k in allowed})
    p.force = False
    src = clip / "video.mp4"
    meta = ingest.probe(src)
    return finish(p, clip, meta, raw, time.time())
