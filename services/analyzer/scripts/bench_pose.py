"""Stage 1 empirical benchmark: pose models (RTMO-m/l, RTMPose-m/l/x, ViTPose-b/l),
per-person top-down crop refinement, feature-level Flip TTA, provider speed, and 15 vs 30 FPS.

Usage:
    uv run --project services/analyzer python services/analyzer/scripts/bench_pose.py

The benchmark spans are private (which clips were used is not published). They live in
``<KC_MEDIA_ROOT>/bench/bench_pose_segments.tsv``, tab-separated ``key  clip_id  start_s  end_s  fps``;
lines starting with ``#`` are ignored. Required keys: ``focal`` (a span where member m5 turns front/back,
scored by ``eval_m5_focal``) and ``fps-compare`` (span of the 15 vs 30 FPS comparison; its clip needs
``library/<clip_id>/audio.json``; fps column unused). Every other row is an extra benchmark segment.
"""

from __future__ import annotations

import json
import pickle
import sys
import time
from pathlib import Path

import cv2
import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src"))

from kc_analyzer import ingest, motion  # noqa: E402
from kc_analyzer.config import L_ELB, L_SHO, L_WRI, NOSE, R_ELB, R_SHO, R_WRI, media_root  # noqa: E402
from kc_analyzer.geometry import adiff, circ_mean, seg_angles  # noqa: E402
from kc_analyzer.pose import PoseDetector, enhance_dark_stage  # noqa: E402
from kc_analyzer.timing import lock_stats  # noqa: E402
from rtmlib import RTMPose, ViTPose  # noqa: E402
from rtmlib.tools.pose_estimation.post_processings import get_simcc_maximum, post_dark_udp  # noqa: E402
from rtmlib.tools.pose_estimation.pre_processings import bbox_xyxy2cs, top_down_affine  # noqa: E402

COCO_LR_PAIRS = [(1, 2), (3, 4), (5, 6), (7, 8), (9, 10), (11, 12), (13, 14), (15, 16)]

FOCAL = "focal"  # segment key whose member m5 front/back turn is scored
FPS_COMPARE = "fps-compare"  # span key of the 15 vs 30 FPS comparison

FAST_SPECS = {
    "rtmpose-m": (
        RTMPose,
        "https://download.openmmlab.com/mmpose/v1/projects/rtmposev1/onnx_sdk/rtmpose-m_simcc-body7_pt-body7_420e-256x192-e48f03d0_20230504.zip",
        (192, 256),
        "mps",
    ),
    "rtmpose-l": (
        RTMPose,
        "https://download.openmmlab.com/mmpose/v1/projects/rtmposev1/onnx_sdk/rtmpose-l_simcc-body7_pt-body7_420e-256x192-4dba18fc_20230504.zip",
        (192, 256),
        "mps",
    ),
    "rtmpose-x": (
        RTMPose,
        "https://download.openmmlab.com/mmpose/v1/projects/rtmposev1/onnx_sdk/rtmpose-x_simcc-body7_pt-body7_700e-384x288-71d7b7e9_20230629.zip",
        (288, 384),
        "mps",
    ),
}

VIT_SPECS = {
    "vitpose-b": (
        ViTPose,
        "https://huggingface.co/JunkyByte/easy_ViTPose/resolve/main/onnx/coco/vitpose-b-coco.onnx",
        (192, 256),
        "cpu",
    ),
    "vitpose-l": (
        ViTPose,
        "https://huggingface.co/JunkyByte/easy_ViTPose/resolve/main/onnx/coco/vitpose-l-coco.onnx",
        (192, 256),
        "cpu",
    ),
}


def swap_lr_channels(arr: np.ndarray, axis: int = 1) -> np.ndarray:
    idx = np.arange(arr.shape[axis])
    for a, b in COCO_LR_PAIRS:
        idx[a], idx[b] = b, a
    return np.take(arr, idx, axis=axis)


def refine_one_bbox(
    model,
    kind: str,
    img_bgr: np.ndarray,
    img_flip: np.ndarray | None,
    bbox_xyxy: np.ndarray,
    flip_tta: bool = True,
    padding: float = 1.25,
):
    w_img = img_bgr.shape[1]
    bbox = np.asarray(bbox_xyxy, dtype=np.float32)
    center, scale = bbox_xyxy2cs(bbox, padding=padding)
    resized_o, scale_o = top_down_affine(model.model_input_size, scale, center, img_bgr)
    mean = np.asarray(model.mean, dtype=np.float32)
    std = np.asarray(model.std, dtype=np.float32)
    out_o = model.inference((resized_o.astype(np.float32) - mean) / std)

    if kind.startswith("rtmpose"):
        sx_o, sy_o = out_o[0], out_o[1]
        locs_o, _ = get_simcc_maximum(sx_o, sy_o)
        orig_sho_dx = float(locs_o[0, L_SHO, 0] - locs_o[0, R_SHO, 0])
        flip_sho_dx = None
        if flip_tta and img_flip is not None:
            bbox_f = np.array([w_img - 1 - bbox[2], bbox[1], w_img - 1 - bbox[0], bbox[3]], dtype=np.float32)
            cf, sf = bbox_xyxy2cs(bbox_f, padding=padding)
            resized_f, _ = top_down_affine(model.model_input_size, sf, cf, img_flip)
            out_f = model.inference((resized_f.astype(np.float32) - mean) / std)
            sx_f_m = swap_lr_channels(out_f[0][:, :, ::-1], axis=1)
            sy_f_m = swap_lr_channels(out_f[1], axis=1)
            locs_fm, _ = get_simcc_maximum(sx_f_m, sy_f_m)
            flip_sho_dx = float(locs_fm[0, L_SHO, 0] - locs_fm[0, R_SHO, 0])
            sx = 0.5 * (sx_o + sx_f_m)
            sy = 0.5 * (sy_o + sy_f_m)
        else:
            sx, sy = sx_o, sy_o
        locs, scores = get_simcc_maximum(sx, sy)
        kpts = locs[0] / 2.0 / np.asarray(model.model_input_size, dtype=np.float32) * scale_o + center - scale_o / 2.0
        sc = np.clip(scores[0], 0.0, 1.0)
        kp = np.concatenate([kpts, sc[:, None]], axis=1).astype(np.float32)
        return kp, orig_sho_dx, flip_sho_dx

    hm_o = out_o[0]
    idx_o = np.argmax(hm_o.reshape(1, 17, -1), axis=2)[0]
    whm = hm_o.shape[3]
    orig_sho_dx = float((idx_o[L_SHO] % whm) - (idx_o[R_SHO] % whm))
    flip_sho_dx = None
    if flip_tta and img_flip is not None:
        bbox_f = np.array([w_img - 1 - bbox[2], bbox[1], w_img - 1 - bbox[0], bbox[3]], dtype=np.float32)
        cf, sf = bbox_xyxy2cs(bbox_f, padding=padding)
        resized_f, _ = top_down_affine(model.model_input_size, sf, cf, img_flip)
        hm_f = model.inference((resized_f.astype(np.float32) - mean) / std)[0]
        hm_f_m = swap_lr_channels(hm_f[:, :, :, ::-1], axis=1)
        idx_fm = np.argmax(hm_f_m.reshape(1, 17, -1), axis=2)[0]
        flip_sho_dx = float((idx_fm[L_SHO] % whm) - (idx_fm[R_SHO] % whm))
        hm = 0.5 * (hm_o + hm_f_m)
    else:
        hm = hm_o
    N, K, H, W = hm.shape
    hm_r = hm.reshape((N, K, -1))
    idx = np.argmax(hm_r, axis=2).reshape((N, K, 1))
    scores = np.max(hm_r, axis=2).reshape((N, K, 1))
    coords = np.tile(idx, (1, 1, 2)).astype(np.float32)
    coords[..., 0] %= W
    coords[..., 1] //= W
    coords = np.where(np.tile(scores, (1, 1, 2)) > 0.0, coords, -1)
    coords = post_dark_udp(coords, hm.copy(), kernel=11)
    kpts = coords[0] / np.array([W - 1, H - 1], dtype=np.float32) * scale_o + center - scale_o / 2.0
    sc = np.clip(np.squeeze(scores, axis=2)[0], 0.0, 1.0)
    kp = np.concatenate([kpts, sc[:, None]], axis=1).astype(np.float32)
    return kp, orig_sho_dx, flip_sho_dx


def match_tracks_by_iou(frames_dets: list[list[dict]], fps: float):
    tracks: list[list[tuple[int, dict]]] = []
    active: list[tuple[int, int, np.ndarray]] = []
    max_gap = max(int(fps * 0.4), 3)
    for fi, dets in enumerate(frames_dets):
        new_active = []
        pairs = []
        for ti, last_fi, lbox in active:
            if fi - last_fi > max_gap:
                continue
            for di, d in enumerate(dets):
                b = d["box"]
                ix0, iy0 = max(lbox[0], b[0]), max(lbox[1], b[1])
                ix1, iy1 = min(lbox[2], b[2]), min(lbox[3], b[3])
                inter = max(ix1 - ix0, 0.0) * max(iy1 - iy0, 0.0)
                ua = (lbox[2] - lbox[0]) * (lbox[3] - lbox[1])
                ub = (b[2] - b[0]) * (b[3] - b[1])
                iou = inter / max(ua + ub - inter, 1e-6)
                if iou >= 0.35:
                    pairs.append((iou, ti, di))
        pairs.sort(key=lambda x: -x[0])
        matched_t, matched_d = set(), set()
        for _, ti, di in pairs:
            if ti in matched_t or di in matched_d:
                continue
            matched_t.add(ti)
            matched_d.add(di)
            tracks[ti].append((fi, dets[di]))
            new_active.append((ti, fi, dets[di]["box"]))
        for ti, last_fi, lbox in active:
            if ti not in matched_t and fi - last_fi < max_gap:
                new_active.append((ti, last_fi, lbox))
        for di, d in enumerate(dets):
            if di not in matched_d:
                ti = len(tracks)
                tracks.append([(fi, d)])
                new_active.append((ti, fi, d["box"]))
        active = new_active
    return [tr for tr in tracks if len(tr) >= 5]


def eval_segment(frames_dets: list[list[dict]], fps: float):
    tracks = match_tracks_by_iou(frames_dets, fps)
    total_pf = sum(len(tr) for tr in tracks)
    sign_flips = wide_flips = 0
    jitter_vals = []
    for tr in tracks:
        kps = np.stack([d["kp"] for _, d in tr])
        fis = [fi for fi, _ in tr]
        ok_sho = (kps[:, L_SHO, 2] >= 0.3) & (kps[:, R_SHO, 2] >= 0.3)
        if ok_sho.sum() < 4:
            continue
        w_front = float(np.percentile(np.abs(kps[:, L_SHO, 0] - kps[:, R_SHO, 0])[ok_sho], 90))
        torsos = np.linalg.norm(((kps[:, L_SHO, :2] + kps[:, R_SHO, :2]) / 2) - ((kps[:, 11, :2] + kps[:, 12, :2]) / 2), axis=1)
        t_med = max(float(np.median(torsos[ok_sho])) if ok_sho.any() else 50.0, 20.0)
        prev_s = prev_dx = prev_fi = None
        for idx, (fi, d) in enumerate(tr):
            kp = d["kp"]
            if kp[L_SHO, 2] >= 0.3 and kp[R_SHO, 2] >= 0.3:
                dx = float(kp[L_SHO, 0] - kp[R_SHO, 0])
                if abs(dx) > max(0.15 * w_front, 2.0):
                    s = 1 if dx > 0 else -1
                    if prev_s is not None and s != prev_s:
                        sign_flips += 1
                        if min(abs(dx), abs(prev_dx)) >= 0.45 * w_front and (fi - prev_fi) <= max(3, int(round(fps * 0.22))):
                            wide_flips += 1
                    prev_s, prev_dx, prev_fi = s, dx, fi
            if 0 < idx < len(tr) - 1 and fis[idx] - fis[idx - 1] == 1 and fis[idx + 1] - fis[idx] == 1:
                for wj in (L_WRI, R_WRI):
                    if min(kps[idx - 1, wj, 2], kps[idx, wj, 2], kps[idx + 1, wj, 2]) >= 0.3:
                        acc = np.linalg.norm(kps[idx + 1, wj, :2] - 2 * kps[idx, wj, :2] + kps[idx - 1, wj, :2]) / t_med
                        jitter_vals.append(float(acc))

    loo_errs = []
    for dets in frames_dets:
        good_kps = [d["kp"] for d in dets if (d["kp"][[L_SHO, R_SHO, L_ELB, R_ELB, L_WRI, R_WRI], 2] >= 0.3).all()]
        if len(good_kps) >= 3:
            ang = seg_angles(np.stack(good_kps), conf=0.3)[:, :4]
            for i in range(len(good_kps)):
                diff = adiff(ang[i], circ_mean(np.delete(ang, i, axis=0), axis=0))
                if np.isfinite(diff).all():
                    loo_errs.append(float(np.mean(diff)))

    return {
        "personFrames": total_pf,
        "signFlips": sign_flips,
        "wideFlips": wide_flips,
        "jitterMed": float(np.median(jitter_vals)) if jitter_vals else None,
        "looArmMed": float(np.median(loo_errs)) if loo_errs else None,
        "looArmP90": float(np.percentile(loo_errs, 90)) if loo_errs else None,
    }


def eval_m5_focal(frames_dets: list[list[dict]], times: list[float]):
    seq = []
    disagree = 0
    for t, dets in zip(times, frames_dets):
        if not (89.38 <= t <= 90.22):
            continue
        best = min(
            dets,
            key=lambda d: abs(((d["box"][0] + d["box"][2]) / 2) - 1400) + abs(((d["box"][1] + d["box"][3]) / 2) - 850),
            default=None,
        )
        if best is None:
            continue
        kp = best["kp"]
        dx = float(kp[L_SHO, 0] - kp[R_SHO, 0])
        if best.get("flip_disagree"):
            disagree += 1
        seq.append((t, dx, float(kp[NOSE, 2]), float((kp[L_WRI, 2] + kp[R_WRI, 2]) / 2)))
    flips = front_ok = 0
    prev_s = None
    for _, dx, _, _ in seq:
        if dx > 0:
            front_ok += 1
        s = 1 if dx > 0 else -1
        if prev_s is not None and s != prev_s:
            flips += 1
        prev_s = s
    return {
        "n": len(seq),
        "reversals": flips,
        "frontCorrect": front_ok,
        "meanWristConf": round(float(np.mean([x[3] for x in seq])), 3) if seq else 0.0,
        "ttaDisagree": disagree,
        "seq": [(round(t, 2), round(dx, 1), round(nc, 2)) for t, dx, nc, _ in seq],
    }


def collect_frames(clip_id: str, start: float, end: float, fps: float):
    vid = media_root() / "corpus" / f"{clip_id}.mp4"
    times = list(ingest.sample_times(start, end, fps))
    return [(float(t), enhance_dark_stage(img)[0]) for _, t, img in ingest.iter_frames(vid, times)]


def summarize_result(name: str, prov: str, fps_val, res_by_seg: dict, m5_times: list[float], confs=None):
    agg = [eval_segment(res_by_seg[k], 15.0) for k in res_by_seg]
    m5 = eval_m5_focal(res_by_seg[FOCAL], m5_times)
    pf = sum(a["personFrames"] for a in agg)
    row = {
        "name": name,
        "provider": prov,
        "fps": fps_val,
        "m5": m5,
        "flips": sum(a["signFlips"] for a in agg),
        "wideFlips": sum(a["wideFlips"] for a in agg),
        "pf": pf,
        "jitter": round(float(np.mean([a["jitterMed"] for a in agg if a["jitterMed"] is not None])), 4),
        "looMed": round(float(np.mean([a["looArmMed"] for a in agg if a["looArmMed"] is not None])), 2),
        "looP90": round(float(np.mean([a["looArmP90"] for a in agg if a["looArmP90"] is not None])), 2),
    }
    if confs is not None:
        c_arr = np.concatenate(confs)
        row["confStats"] = [round(float(np.percentile(c_arr, p)), 3) for p in (5, 50, 95, 100)]
    return row


def run_topdown(model, kind: str, cache_imgs: dict, base_boxes: dict, keys: list[str], flip_tta: bool):
    img0 = cache_imgs[FOCAL][0][1]
    b0 = base_boxes[FOCAL][0][0]["box"]
    refine_one_bbox(model, kind, img0, None, b0, flip_tta=False)
    td_all = {}
    confs = []
    t0 = time.time()
    n_fr = 0
    for key in keys:
        out_list = []
        for (_, proc), ds in zip(cache_imgs[key], base_boxes[key]):
            proc_f = cv2.flip(proc, 1) if flip_tta else None
            new_ds = []
            for d in ds:
                kp, o_dx, f_dx = refine_one_bbox(model, kind, proc, proc_f, d["box"], flip_tta=flip_tta)
                confs.append(kp[:, 2])
                disagree = (f_dx is not None) and ((o_dx > 0) != (f_dx > 0))
                new_ds.append({"kp": kp, "box": d["box"].copy(), "score": d["score"], "flip_disagree": disagree})
            out_list.append(new_ds)
            n_fr += 1
        td_all[key] = out_list
    return td_all, confs, time.time() - t0, n_fr


def load_segments() -> tuple[dict[str, tuple[str, float, float, float]], tuple[str, float, float]]:
    """(segments by key, fps-compare span) from the private list described in the module docstring."""
    path = media_root() / "bench" / "bench_pose_segments.tsv"
    if not path.exists():
        raise SystemExit(f"missing {path}: list benchmark spans there (key, clip_id, start_s, end_s, fps)")
    segments: dict[str, tuple[str, float, float, float]] = {}
    for line in path.read_text(encoding="utf-8").splitlines():
        if not line.strip() or line.startswith("#"):
            continue
        key, clip, start, end, fps = line.split("\t")[:5]
        segments[key] = (clip, float(start), float(end), float(fps))
    if FOCAL not in segments or FPS_COMPARE not in segments:
        raise SystemExit(f"{path} needs rows '{FOCAL}' and '{FPS_COMPARE}'")
    clip, start, end, _ = segments.pop(FPS_COMPARE)
    return segments, (clip, start, end)


def main() -> None:
    segments, (cmp_clip, cmp_start, cmp_end) = load_segments()
    cache_imgs = {k: collect_frames(*v) for k, v in segments.items()}
    print("[bench] loaded frames:", {k: len(v) for k, v in cache_imgs.items()}, flush=True)

    rtmo_m = PoseDetector(model="m", device="auto", score_thr=0.25)
    base_boxes = {}
    t0 = time.time()
    n_fr = 0
    for key, frs in cache_imgs.items():
        base_boxes[key] = [
            [{"kp": d.kp.copy(), "box": d.box.copy(), "score": d.score} for d in rtmo_m.detect(proc, tiles=1)]
            for _, proc in frs
        ]
        n_fr += len(frs)
    wall_m = time.time() - t0
    m5_t = [t for t, _ in cache_imgs[FOCAL]]
    results = [summarize_result("rtmo-m (baseline)", rtmo_m.provider, round(n_fr / wall_m, 2), base_boxes, m5_t)]
    print(f"[bench] rtmo-m: {n_fr/wall_m:.2f} fps  m5={results[-1]['m5']['frontCorrect']}/13 rev={results[-1]['m5']['reversals']} flips={results[-1]['flips']} wide={results[-1]['wideFlips']}", flush=True)

    dbg = media_root() / "debug"
    dbg.mkdir(parents=True, exist_ok=True)
    with open(dbg / "stage1_base_cache.pkl", "wb") as f:
        pickle.dump({"segments": segments, "times": {k: [t for t, _ in v] for k, v in cache_imgs.items()}, "base": base_boxes}, f)

    rtmo_l = PoseDetector(model="l", device="auto", score_thr=0.25)
    rtmol_all = {}
    t0 = time.time()
    for key, frs in cache_imgs.items():
        rtmol_all[key] = [
            [{"kp": d.kp.copy(), "box": d.box.copy(), "score": d.score} for d in rtmo_l.detect(proc, tiles=1)]
            for _, proc in frs
        ]
    wall_l = time.time() - t0
    results.append(summarize_result("rtmo-l", rtmo_l.provider, round(n_fr / wall_l, 2), rtmol_all, m5_t))
    print(f"[bench] rtmo-l: {n_fr/wall_l:.2f} fps  m5={results[-1]['m5']['frontCorrect']}/13 rev={results[-1]['m5']['reversals']} flips={results[-1]['flips']} wide={results[-1]['wideFlips']}", flush=True)

    # Fast CoreML RTMPose family on all 330 frames
    all_keys = list(segments.keys())
    td_preds = {"rtmo-m": base_boxes, "rtmo-l": rtmol_all}
    for td_name, (cls, url, inp, dev) in FAST_SPECS.items():
        model = cls(url, model_input_size=inp, backend="onnxruntime", device=dev)
        prov = model.session.get_providers()[0]
        for flip_tta in (False, True):
            td_all, confs, wall, nf = run_topdown(model, td_name, cache_imgs, base_boxes, all_keys, flip_tta)
            label = f"+{td_name} ({'TTA' if flip_tta else 'noTTA'})"
            row = summarize_result(label, prov, round(nf / wall, 2), td_all, m5_t, confs=confs)
            results.append(row)
            td_preds[label] = td_all
            print(f"[bench] {label}: {nf/wall:.2f} fps  m5={row['m5']['frontCorrect']}/{row['m5']['n']} rev={row['m5']['reversals']} flips={row['flips']} wide={row['wideFlips']}", flush=True)

    # ViTPose family on focal subset: the whole focal segment + the first 30 frames of every other segment
    sub_imgs = {k: (cache_imgs[k] if k == FOCAL else cache_imgs[k][:30]) for k in all_keys}
    sub_boxes = {k: (base_boxes[k] if k == FOCAL else base_boxes[k][:30]) for k in all_keys}
    vit_results = [summarize_result(n, "", None, {k: (td_preds[n][k] if k == FOCAL else td_preds[n][k][:30]) for k in all_keys}, m5_t)
                   for n in ("rtmo-m", "+rtmpose-l (TTA)", "+rtmpose-x (TTA)")]
    for td_name, (cls, url, inp, dev) in VIT_SPECS.items():
        model = cls(url, model_input_size=inp, backend="onnxruntime", device=dev)
        prov = model.session.get_providers()[0]
        tta_list = (False, True) if td_name == "vitpose-b" else (True,)
        for flip_tta in tta_list:
            td_all, confs, wall, nf = run_topdown(model, td_name, sub_imgs, sub_boxes, all_keys, flip_tta)
            label = f"+{td_name} ({'TTA' if flip_tta else 'noTTA'})"
            row = summarize_result(label, prov, round(nf / wall, 2), td_all, m5_t, confs=confs)
            vit_results.append(row)
            print(f"[bench-sub] {label}: {nf/wall:.2f} fps  m5={row['m5']['frontCorrect']}/{row['m5']['n']} rev={row['m5']['reversals']} flips={row['flips']} wide={row['wideFlips']}", flush=True)

    # 15 FPS vs 30 FPS comparison on the fps-compare span using winning fast model (rtmpose-l TTA)
    fps_cmp = {}
    rm_l_cls, rm_l_url, rm_l_inp, rm_l_dev = FAST_SPECS["rtmpose-l"]
    rm_l = rm_l_cls(rm_l_url, model_input_size=rm_l_inp, backend="onnxruntime", device=rm_l_dev)
    cmp_beats = np.array(json.loads((media_root() / "library" / cmp_clip / "audio.json").read_text())["block"]["beats"])
    beats_seg = cmp_beats[(cmp_beats >= cmp_start) & (cmp_beats <= cmp_end)]
    for fps_val in (15.0, 30.0):
        frs = collect_frames(cmp_clip, cmp_start, cmp_end, fps_val)
        ts = [t for t, _ in frs]
        t0 = time.time()
        fdets = []
        for _, proc in frs:
            proc_f = cv2.flip(proc, 1)
            ds = rtmo_m.detect(proc, tiles=1)
            out_ds = []
            for d in ds:
                kp, _, _ = refine_one_bbox(rm_l, "rtmpose-l", proc, proc_f, d.box, flip_tta=True)
                out_ds.append({"kp": kp, "box": d.box.copy(), "score": d.score})
            fdets.append(out_ds)
        wall = time.time() - t0
        seg_stat = eval_segment(fdets, fps_val)
        m5_stat = eval_m5_focal(fdets, ts)
        # Measure stop-point lock against real beat grid
        tracks = match_tracks_by_iou(fdets, fps_val)
        # build simple Series from tracks covering >=50% frames
        long_tr = [tr for tr in tracks if len(tr) >= len(frs) * 0.5]
        stop_errs = []
        for tr in long_tr:
            arr = np.full((len(frs), 17, 3), np.nan)
            for fi, d in tr:
                arr[fi] = d["kp"]
            # fill NaNs linearly for speed calc? detect_stops handles finite checks
            ser = motion.Series(ids=["m0"], kp={"m0": arr}, T=np.array(ts), fps=fps_val,
                                occluded={"m0": np.zeros(len(frs), dtype=bool)}, idconf={"m0": np.ones(len(frs))})
            sts = motion.detect_stops(ser)
            for s in sts:
                if len(beats_seg):
                    stop_errs.append(float(np.min(np.abs(beats_seg - s["t"]))))
        fps_cmp[str(fps_val)] = {
            "frames": len(frs),
            "wallSec": round(wall, 1),
            "fpsProc": round(len(frs) / wall, 2),
            **seg_stat,
            "m5": m5_stat,
            "nStops": len(stop_errs),
            "stopErrMedMs": round(float(np.median(stop_errs)) * 1000, 1) if stop_errs else None,
        }
        print(f"[bench-fps] fps={fps_val}: wall={wall:.1f}s ({len(frs)/wall:.2f} fps), flips={seg_stat['signFlips']}, wide={seg_stat['wideFlips']}, m5={m5_stat['frontCorrect']}/13 rev={m5_stat['reversals']}, stops={len(stop_errs)} medErr={fps_cmp[str(fps_val)]['stopErrMedMs']}ms", flush=True)

    print("\n=== FULL 4-CLIP BENCHMARK (330 frames, 15 fps) ===")
    for r in results:
        pf = max(r["pf"], 1)
        m5 = r["m5"]
        print(f"{r['name']:24s} | {r['fps']:5} fps | m5 {m5['frontCorrect']:2d}/{m5['n']} (rev={m5['reversals']}) | flips {r['flips']:3d} ({r['flips']/pf*1000:5.2f}/1k) | wide {r['wideFlips']:2d} | jit {r['jitter']:.4f} | LOO {r['looMed']}/{r['looP90']}")
    print("\n=== VITPOSE APPLES-TO-APPLES SUBSET (150 frames) ===")
    for r in vit_results:
        pf = max(r["pf"], 1)
        m5 = r["m5"]
        print(f"{r['name']:24s} | {str(r['fps']):5s} fps | m5 {m5['frontCorrect']:2d}/{m5['n']} (rev={m5['reversals']}) | flips {r['flips']:3d} ({r['flips']/pf*1000:5.2f}/1k) | wide {r['wideFlips']:2d} | jit {r['jitter']:.4f} | LOO {r['looMed']}/{r['looP90']}")

    out_path = dbg / "pose_benchmark_stage1.json"
    out_path.write_text(json.dumps({"full": results, "subset": vit_results, "fpsCmp": fps_cmp}, indent=1))
    with open(dbg / "stage1_preds_cache.pkl", "wb") as f:
        pickle.dump({"times": {k: [t for t, _ in v] for k, v in cache_imgs.items()}, "preds": td_preds}, f)
    print(f"\n[bench] saved {out_path}")


if __name__ == "__main__":
    main()
