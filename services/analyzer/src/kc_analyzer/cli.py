"""`kc-analyze` command line."""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

from .config import library_dir


def _add_video(sub) -> None:
    v = sub.add_parser("video", help="analyze a video end-to-end into $KC_MEDIA_ROOT/library/<clipId>/")
    v.add_argument("path", type=Path)
    v.add_argument("--clip-id", help="default: file stem")
    v.add_argument("--title", help='display title, e.g. "Club A — Song B"')
    v.add_argument("--fps", type=float, default=15.0, help="analysis sampling rate (default 15)")
    v.add_argument("--members", type=int, help="number of performers (default: estimated)")
    v.add_argument("--start", type=float, help="analyze from this second")
    v.add_argument("--end", type=float, help="analyze until this second")
    v.add_argument("--floor", help="4 floor corners x0,y0,x1,y1,x2,y2,x3,y3 (near-left, near-right, far-right, far-left; "
                                   "normalised 0..1 or pixels)")
    v.add_argument("--stage-w", type=float, default=10.0, help="stage width in metres for --floor (default 10)")
    v.add_argument("--stage-d", type=float, default=6.0, help="stage depth in metres for --floor (default 6)")
    v.add_argument("--count-offset", type=int, help="shift which beat is count 1 (0-7)")
    v.add_argument("--bpm", type=float, help="manual tempo (use with --beat-offset) when there is no usable audio")
    v.add_argument("--beat-offset", type=float, default=0.0, help="time of a beat in seconds for --bpm")
    v.add_argument("--audio", help="external audio file (song) to take beats from if the video has no audio")
    v.add_argument("--audio-offset", type=float, default=0.0, help="video time of the external audio's t=0")
    v.add_argument("--pose-model", choices=["s", "m", "l"], default="m")
    v.add_argument("--refine", choices=["none", "rtmpose-m", "rtmpose-l", "rtmpose-x", "vitpose-b", "vitpose-l"], default="rtmpose-l",
                   help="per-person top-down crop refinement model (default rtmpose-l; 'none' disables)")
    v.add_argument("--flip-tta", action=argparse.BooleanOptionalAction, default=True,
                   help="feature-level horizontal Flip TTA during top-down refinement (default True)")
    v.add_argument("--quality", choices=["standard", "high"], default="standard",
                   help="high: also detect on upscaled tiles along the stage band (small/far dancers; ~5x slower pose stage)")
    v.add_argument("--tiles", type=int, default=1, help="extra overlapping square tiles for small far dancers (slower)")
    v.add_argument("--force", action="store_true", help="redo cached stages")
    v.add_argument("--copy", action="store_true", help="copy the video instead of symlinking")


def _nulltest(clip_id: str) -> None:
    """Score the clip's stop points against the true grid and deliberately wrong ones (see timing.py)."""
    import numpy as np

    from .config import media_root
    from .timing import format_null_test, null_test

    an = json.loads((library_dir(clip_id) / "analysis.json").read_text(encoding="utf-8"))
    if not str(an["pipeline"].get("beats", "")).startswith("beat_this") and an["pipeline"].get("beats") != "manual":
        print(f"[nulltest] {clip_id}: beats are {an['pipeline'].get('beats')} (not from audio), nothing to validate")
        return
    t = np.array([s["t"] for s in an["events"]["stopPoints"]])
    res = null_test(t, np.array(an["audio"]["beats"]))
    text = format_null_test(res, f"{clip_id} ({an['audio']['bpm']} BPM, {len(t)} stops)")
    out = media_root() / "debug" / clip_id
    out.mkdir(parents=True, exist_ok=True)
    (out / "nulltest.md").write_text(text + "\n", encoding="utf-8")
    (out / "nulltest.json").write_text(json.dumps(res, indent=1, default=float), encoding="utf-8")
    print(text)


def select_batch(entries: list[dict], only: set[str] | None, kind: str) -> tuple[list[dict], str | None]:
    """Manifest entries a batch run will process, plus an error message when that is nothing (a silent no-op that exits 0
    is how a wrong --kind goes unnoticed)."""
    by_id = [e for e in entries if not only or e["id"] in only]
    picked = [e for e in by_id if kind == "all" or e.get("kind") == kind]
    if picked:
        return picked, None
    if not by_id:
        return [], "no clips matched --only" + (f"={','.join(sorted(only))}" if only else "") + f" ({len(entries)} entries in the manifest)"
    other: dict[str, int] = {}
    for e in by_id:
        other[e.get("kind") or "?"] = other.get(e.get("kind") or "?", 0) + 1
    avail = ", ".join(f"{n} {k}s" for k, n in sorted(other.items()))
    first = sorted(other)[0]
    return [], f"no clips matched --kind={kind} ({avail} available: use --kind {first} or --kind all)"


def _batch(args) -> int:
    """Resumable corpus run: skips clips that already have analysis.json (unless --force),
    continues after failures, prints + writes a summary table."""
    import time

    from .config import media_root
    from .pipeline import Params, run_video

    entries = json.loads(args.manifest.read_text(encoding="utf-8"))
    only = set(args.only.split(",")) if args.only else None
    selected, problem = select_batch(entries, only, args.kind)
    if problem:
        print(f"[error] {problem}", file=sys.stderr, flush=True)
        return 2
    rows = []
    for e in selected:
        cid = e["id"]
        out = library_dir(cid) / "analysis.json"
        title = e.get("title") or cid
        row = {"clipId": cid, "title": title, "status": "", "seconds": 0.0}
        if out.exists() and not args.force:
            row["status"] = "skipped (done)"
        else:
            print(f"=== {cid}  {title}", flush=True)
            t0 = time.time()
            try:
                # absolute path: ids may start with '-'
                run_video(Params(clip_id=cid, video=str((args.manifest.parent / e["file"]).resolve()), title=title,
                                 fps=args.fps, pose_model=args.pose_model, refine=args.refine, flip_tta=args.flip_tta,
                                 quality=args.quality, force=args.force))
                row["status"] = "ok"
            except Exception as exc:  # noqa: BLE001 - keep the batch going
                print(f"[batch] FAILED {cid}: {exc}", file=sys.stderr)
                row["status"] = f"FAILED: {exc}"
            row["seconds"] = round(time.time() - t0, 1)
        if out.exists():
            a = json.loads(out.read_text(encoding="utf-8"))
            s_ = a["summary"]
            row.update(members=len(a["members"]), duration=a["source"]["duration"], bpm=a["audio"]["bpm"], beats=a["pipeline"].get("beats"),
                       total=s_["total"], arm=s_["arm"], leg=s_["leg"], timing=s_["timing"], grades=s_["gradeCounts"])
        rows.append(row)
    lines = ["| clip | status | members | dur s | BPM | total | arm | leg | timing | P/Gr/Go/M | sec |", "|---|---|---|---|---|---|---|---|---|---|---|"]
    for r in rows:
        g = r.get("grades")
        lines.append(f"| {r['clipId']} | {r['status'][:40]} | {r.get('members', '')} | {r.get('duration', '')} | {r.get('bpm', '')} | {r.get('total', '')} | "
                     f"{r.get('arm', '')} | {r.get('leg', '')} | {r.get('timing', '')} | "
                     f"{'/'.join(str(g[k]) for k in ('PERFECT', 'GREAT', 'GOOD', 'MISS')) if g else ''} | {r['seconds']} |")
    table = "\n".join(lines)
    print(table)
    lib = media_root() / "library"
    lib.mkdir(parents=True, exist_ok=True)
    (lib / "batch-summary.json").write_text(json.dumps(rows, ensure_ascii=False, indent=1), encoding="utf-8")
    (lib / "batch-summary.md").write_text(table + "\n", encoding="utf-8")
    return 1 if any(r["status"].startswith("FAILED") for r in rows) else 0


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(prog="kc-analyze", description=__doc__)
    sub = ap.add_subparsers(dest="cmd", required=True)
    _add_video(sub)
    r = sub.add_parser("reapply", help="re-apply ids.json and recompute judgements without re-running pose")
    r.add_argument("clip_id")
    r.add_argument("--members", type=int)
    r.add_argument("--floor", help='4 floor corners x0,y0,...,x3,y3 (near-left, near-right, far-right, far-left; normalised 0..1 or pixels); "" or "auto" goes back to the automatic floor')
    r.add_argument("--stage-w", type=float, help="stage width in metres for --floor (default: keep the saved value)")
    r.add_argument("--stage-d", type=float, help="stage depth in metres for --floor (default: keep the saved value)")
    r.add_argument("--count-offset", type=int)
    a = sub.add_parser("audio", help="beats / downbeats / 8-count grid / sections of a song")
    a.add_argument("path", type=Path)
    a.add_argument("--out", type=Path, default=None, help="default beats.json next to the song")
    a.add_argument("--count-offset", type=int)
    b = sub.add_parser("batch", help="analyze every clip of a corpus manifest.json (list of {id,file,title,kind,...})")
    b.add_argument("manifest", type=Path)
    b.add_argument("--kind", default="performance", help="only entries of this kind (default performance; 'all' for every entry)")
    b.add_argument("--only", help="comma-separated clip ids")
    b.add_argument("--fps", type=float, default=15.0)
    b.add_argument("--pose-model", choices=["s", "m", "l"], default="m")
    b.add_argument("--refine", choices=["none", "rtmpose-m", "rtmpose-l", "rtmpose-x", "vitpose-b", "vitpose-l"], default="rtmpose-l")
    b.add_argument("--flip-tta", action=argparse.BooleanOptionalAction, default=True)
    b.add_argument("--quality", choices=["standard", "high"], default="standard")
    b.add_argument("--force", action="store_true")
    d = sub.add_parser("debug", help="render skeleton+id debug frames to $KC_MEDIA_ROOT/debug/<clipId>/")
    d.add_argument("clip_id")
    d.add_argument("--times", type=float, nargs="*")
    d.add_argument("-n", type=int, default=6)
    nt = sub.add_parser("nulltest", help="timing validity: true beat grid vs shifted / wrong-tempo grids -> debug/<clipId>/nulltest.{md,json}")
    nt.add_argument("clip_id", nargs="+")
    ml = sub.add_parser("motionlib", help="mine kc-motion-lib-v1 (real-motion snippets) from analysed clips -> $KC_MEDIA_ROOT/motion-library.json")
    ml.add_argument("clip_id", nargs="*", help="clips to mine (default: every analysed clip in the library)")
    ml.add_argument("--manifest", type=Path, help="corpus manifest.json whose `kind` marks tutorial clips (default $KC_MEDIA_ROOT/corpus/manifest.json when present)")
    ml.add_argument("--out", type=Path, help="output file (default $KC_MEDIA_ROOT/motion-library.json)")
    ml.add_argument("--curation", type=Path, help="motion-curation.json (default $KC_MEDIA_ROOT/motion-curation.json when present)")
    ml.add_argument("--no-phrases", action="store_true", help="1-beat holds only (no 2-/4-/8-beat phrases)")
    ml.add_argument("--per-move", type=int, default=40)
    ml.add_argument("--sheet", type=Path, help="write a synthetic stick-figure contact sheet of the hold moves and lower-body classes (png)")
    ml.add_argument("--phrase-sheet", type=Path, help="write a synthetic beat-by-beat strip sheet of the mined 8-/4-count phrases (png)")
    ml.add_argument("--phrase-moves", type=int, default=60, help="mined moves kept per phrase length (file size; default 60)")
    ml.add_argument("--literal-phrase-kinds", action="store_true", help='write kind "phrase8"/"phrase4" instead of "phrase" (the shared-domain parser must know them)')
    ml.add_argument("--unknown-legs", choices=["keep", "drop"], default="keep", help="one-beat holds whose legs are too uncertain to classify")
    ml.add_argument("--report", type=Path, help="write the markdown report here")
    cb = sub.add_parser("calibrate", help="arm-angle noise floor: leave-one-out error with each noise-reduction option (skilled-unison clips)")
    cb.add_argument("clip_id", nargs="+")
    cb.add_argument("--out", type=Path, help="write the markdown table here")
    cv = sub.add_parser("compare-video", help="render side-by-side L/R-colored pose overlay MP4 + strip from two analysis.json files")
    cv.add_argument("video", type=Path)
    cv.add_argument("left_analysis", type=Path)
    cv.add_argument("right_analysis", type=Path)
    cv.add_argument("--out", type=Path, required=True)
    cv.add_argument("--strip", type=Path)
    cv.add_argument("--start", type=float)
    cv.add_argument("--end", type=float)
    cv.add_argument("--left-label", default="Baseline (RTMO-m)")
    cv.add_argument("--right-label", default="Improved (RTMPose-l+TTA+Viterbi)")
    cv.add_argument("--panel-width", type=int, default=960)
    rc = sub.add_parser("reconstruct", help="render standalone 2D silhouette 8-count reconstruction + side-by-side MP4")
    rc.add_argument("video", type=Path)
    rc.add_argument("analysis", type=Path)
    rc.add_argument("--bar", type=int, required=True, help="0-based 8-count bar index")
    rc.add_argument("--out", type=Path, required=True)
    rc.add_argument("--audio-json", type=Path, help="optional audio.json to supply real beat counts when analysis used manual bpm")
    rc.add_argument("--strip-side", type=Path)
    rc.add_argument("--strip-pure", type=Path)
    rc.add_argument("--panel-width", type=int, default=960)
    args = ap.parse_args(argv)
    try:
        return _dispatch(args)
    except ValueError as exc:  # clear one-line failures (no beat grid, bad ids.json, ...) instead of a traceback
        print(f"[error] {exc}", file=sys.stderr)
        return 2


def _dispatch(args) -> int:
    if args.cmd == "video":
        from .pipeline import Params, run_video

        p = Params(
            clip_id=args.clip_id or args.path.stem, video=str(args.path), title=args.title, fps=args.fps,
            members=args.members, start=args.start, end=args.end, floor=args.floor, stage_w=args.stage_w,
            stage_d=args.stage_d, count_offset=args.count_offset, bpm=args.bpm, beat_offset=args.beat_offset,
            audio_file=args.audio, audio_offset=args.audio_offset, pose_model=args.pose_model, refine=args.refine,
            flip_tta=args.flip_tta, tiles=args.tiles, quality=args.quality, force=args.force, copy=args.copy,
        )
        run_video(p)
    elif args.cmd == "reapply":
        from .pipeline import reapply

        reapply(args.clip_id, members=args.members, floor=args.floor, count_offset=args.count_offset, stage_w=args.stage_w, stage_d=args.stage_d)
    elif args.cmd == "batch":
        return _batch(args)
    elif args.cmd == "audio":
        import tempfile

        from . import audio, ingest

        with tempfile.TemporaryDirectory() as tmp:
            wav = Path(tmp) / "song.wav"
            if not ingest.extract_audio(args.path, wav):
                print("cannot decode audio", file=sys.stderr)
                return 2
            res = audio.analyze_audio(wav, count_offset=args.count_offset)
        res.pop("_meta", None)
        out = args.out or args.path.with_name("beats.json")
        out.write_text(json.dumps(res, ensure_ascii=False, indent=1), encoding="utf-8")
        print(f"bpm={res['bpm']} beats={len(res['beats'])} downbeats={len(res['downbeats'])} countOffset={res['countOffset']} -> {out}")
    elif args.cmd == "debug":
        from . import debug
        from .config import media_root

        clip = library_dir(args.clip_id)
        an = json.loads((clip / "analysis.json").read_text(encoding="utf-8"))
        out = media_root() / "debug" / args.clip_id
        paths = debug.render_debug(clip / "video.mp4", an, out, times=args.times, n=args.n)
        sheet = debug.contact_sheet(paths, out / "sheet.jpg")
        print("\n".join(str(p) for p in paths) + f"\nsheet: {sheet}")
        _nulltest(args.clip_id)
    elif args.cmd == "motionlib":
        return _motionlib(args)
    elif args.cmd == "calibrate":
        from .calibrate import report

        text, _ = report(args.clip_id)
        print(text)
        if args.out:
            args.out.write_text(text + "\n", encoding="utf-8")
    elif args.cmd == "nulltest":
        for cid in args.clip_id:
            _nulltest(cid)
    elif args.cmd == "compare-video":
        from .compare_video import render_side_by_side

        left = json.loads(args.left_analysis.read_text(encoding="utf-8"))
        right = json.loads(args.right_analysis.read_text(encoding="utf-8"))
        res = render_side_by_side(
            args.video,
            left,
            right,
            args.out,
            start=args.start,
            end=args.end,
            left_label=args.left_label,
            right_label=args.right_label,
            panel_width=args.panel_width,
            strip_path=args.strip,
        )
        print(f"[compare-video] {res}")
    elif args.cmd == "reconstruct":
        from .reconstruct import reconstruct_bar

        an = json.loads(args.analysis.read_text(encoding="utf-8"))
        counts_ov = None
        if args.audio_json:
            au = json.loads(args.audio_json.read_text(encoding="utf-8"))
            counts_ov = au.get("block", au).get("counts")
        res = reconstruct_bar(
            args.video,
            an,
            bar=args.bar,
            out_mp4=args.out,
            counts_override=counts_ov,
            strip_side_by_side=args.strip_side,
            strip_pure=args.strip_pure,
            panel_width=args.panel_width,
        )
        print(f"[reconstruct] {res}")
    return 0


def _motionlib(args) -> int:
    from . import motionlib, motionsheet
    from .config import media_root

    root = media_root()
    ids = args.clip_id or motionlib.discover_clips()
    clips, skipped = motionlib.pick_clips(ids)
    if not clips:
        print("[error] no analysed clip with a measured beat grid", file=sys.stderr)
        return 2
    cur_path = args.curation or (root / "motion-curation.json")
    curation = motionlib.load_curation(cur_path)  # ValueError (-> [error], exit 2) when present but invalid
    kinds = {}
    for mp in (args.manifest, root / "corpus" / "manifest.json"):  # manifest kinds mark tutorial clips (source:"tutorial")
        if mp and mp.exists():
            kinds = {e["id"]: e["kind"] for e in json.loads(mp.read_text(encoding="utf-8")) if e.get("kind")}
            break
    opt = motionlib.Options(clip_kinds=kinds, per_move=args.per_move, phrases=() if args.no_phrases else (2,), mined=() if args.no_phrases else (4, 8),
                            max_phrase_moves=args.phrase_moves, literal_phrase_kinds=args.literal_phrase_kinds, unknown_legs=args.unknown_legs)
    lib, rep = motionlib.build(clips, opt, curation)
    out = args.out or root / "motion-library.json"
    out.write_text(json.dumps(lib, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    text = motionlib.format_report(rep, skipped)
    if args.report:
        args.report.write_text(text + "\n", encoding="utf-8")
    if args.sheet:
        motionsheet.write(lib, args.sheet)
    if args.phrase_sheet:
        motionsheet.write_phrases(lib, args.phrase_sheet)
    print(text)
    n = sum(len(m["snippets"]) for m in lib["moves"])
    print(f"[done] motion library: {len(lib['moves'])} moves, {n} snippets, curation={'yes' if curation else 'none'} -> {out} ({out.stat().st_size / 1e6:.1f} MB)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
