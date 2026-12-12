"""A8: real-motion library (`kc-motion-lib-v1`) mined from analysed clips.

`kc-analyze motionlib` cuts beat-anchored snippets of real COCO-17 motion out of every analysis in the
library, normalises them (hip root, y up, torso = 1, 12 steps per beat) and groups them into moves:
  * hold moves (1 beat): `[beat - 0.25 p, beat + 0.75 p]`, labelled with the nearest of the 17 shared poses
    by audience-view arm angles; the snap landing is detected;
  * phrase moves (2 / 4 beats, started on counts 1,3,5,7 / 1,5): the sequence of per-beat hold poses is the move.
Only trustworthy motion is used: frames with identity confidence < 0.5, occluded people, members the user
confirmed as a different role, and spans/windows flagged `id-uncertain` are left out. The human review
(`motion-curation.json`, kc-motion-curation-v1) is honoured exactly as CONTRACT.md describes.
The 1-beat snippet ids (`clip:member:beat`) are the same ones the web's provisional builder used, so existing
review decisions keep matching. Contract: docs/rebuild/CONTRACT.md.
"""

from __future__ import annotations

import json
import math
from dataclasses import dataclass, field
from datetime import datetime, timezone
from pathlib import Path

import numpy as np

from .config import media_root
from .poses import POSE_ARM_ANGLES, POSE_LABEL_KO, ROUTINE_POSES, mirror_pose

SCHEMA = "kc-motion-lib-v1"
CURATION_SCHEMA = "kc-motion-curation-v1"
STEPS = 12
LEAD = 0.25
CONF_BODY = [0, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16]
COCO_MIRROR = [0, 2, 1, 4, 3, 6, 5, 8, 7, 10, 9, 12, 11, 14, 13, 16, 15]
MIN_ID_CONF = 0.5
PHRASE_COUNTS = {2: (1, 3, 5, 7), 4: (1, 5)}


@dataclass
class Options:
    steps: int = STEPS
    min_torso_px: float = 40.0
    per_move: int = 40
    max_label_deg: float = 30.0
    min_quality: float = 0.55
    max_loo_deg: float = 40.0
    lone_quality: float = 0.85
    phrases: tuple[int, ...] = (2, 4)
    min_phrase_snippets: int = 3
    strict_id_windows: bool = True  # drop snippets overlapping events.idUncertain spans or a window tagged "id-uncertain"
    min_id_conf: float = MIN_ID_CONF  # person-frames below this idConfidence are treated as missing
    skip_exempt: bool = True  # leave out role-exempt-confirmed members


# ------------------------------------------------------------------ geometry (port of kc-gen motionlib-build.ts)
def _mid(f: np.ndarray, ids: tuple[int, int]) -> np.ndarray:
    return (f[..., ids[0], :2] + f[..., ids[1], :2]) / 2


def normalise_frames(px: np.ndarray, min_torso_px: float) -> np.ndarray | None:
    """(F,17,3) pixel keypoints, y down -> hip-mid root, torso = 1, y up. None for degenerate torsos."""
    torso = _median(np.linalg.norm(_mid(px, (5, 6)) - _mid(px, (11, 12)), axis=-1))
    if not torso >= min_torso_px:
        return None
    out = px.copy()
    hip = _mid(px, (11, 12))
    out[..., 0] = (px[..., 0] - hip[:, None, 0]) / torso
    out[..., 1] = -(px[..., 1] - hip[:, None, 1]) / torso
    return out


def _median(x) -> float:
    """Upper median (element n//2 of the sorted values), exactly as the TS builder takes it, so both sides agree on
    the quality thresholds for an even number of values (np.median would average the two middle ones)."""
    v = np.sort(np.asarray(x, float).ravel())
    return float(v[len(v) >> 1]) if len(v) else 0.0


def _wrap180(d):
    return (np.asarray(d, dtype=float) + 180.0) % 360.0 - 180.0


def arm_angles(frame: np.ndarray) -> np.ndarray:
    """Audience-view [leftUpper, leftForearm, rightUpper, rightForearm] (deg) of one normalised frame."""
    def arm(s, e, w):
        up = math.degrees(math.atan2(frame[e, 1] - frame[s, 1], frame[e, 0] - frame[s, 0]))
        fo = math.degrees(math.atan2(frame[w, 1] - frame[e, 1], frame[w, 0] - frame[e, 0]))
        return up, fo
    a, b = arm(5, 7, 9), arm(6, 8, 10)
    left, right = (a, b) if frame[5, 0] <= frame[6, 0] else (b, a)  # viewer-left arm = smaller shoulder x
    return np.array([left[0], left[1], right[0], right[1]])


def pose_distance_deg(frame: np.ndarray, pose: str) -> float:
    return float(np.mean(np.abs(_wrap180(arm_angles(frame) - np.array(POSE_ARM_ANGLES[pose])))))


def nearest_pose(frame: np.ndarray) -> tuple[str, float]:
    best, best_d = "neutral", math.inf
    for p in ROUTINE_POSES:
        d = pose_distance_deg(frame, p)
        if d < best_d:
            best, best_d = p, d
    return best, best_d


def mirror_frame(frame: np.ndarray) -> np.ndarray:
    out = frame[COCO_MIRROR].copy()
    out[:, 0] *= -1
    return out


def arm_distance_deg(a: np.ndarray, b: np.ndarray) -> float:
    return float(np.mean(np.abs(_wrap180(arm_angles(a) - arm_angles(b)))))


def detect_snap_at(frames: np.ndarray) -> float:
    """Fraction of the window at which the arms come to rest after their fastest movement (clamped 0.25-0.6)."""
    arms = [7, 8, 9, 10]
    speed = np.linalg.norm(frames[1:, arms, :2] - frames[:-1, arms, :2], axis=-1).sum(axis=1)
    peak = float(speed.max())
    if peak < 0.25:
        return 0.25
    land = int(speed.argmax())
    while land < len(speed) - 1 and speed[land] > 0.3 * peak:
        land += 1
    return float(np.clip(round((land + 1) / (len(frames) - 1), 2), 0.25, 0.6))


def _d(a: np.ndarray, b: np.ndarray) -> np.ndarray:
    return np.linalg.norm(a[..., :2] - b[..., :2], axis=-1)


def snippet_quality(frames: np.ndarray) -> float:
    """0..1 from keypoint confidence, frontal proportions and hold steadiness (0 = unusable)."""
    frame_conf = frames[:, CONF_BODY, 2].mean(axis=1)
    if frame_conf.min() < 0.35:
        return 0.0
    sw = _d(frames[:, 5], frames[:, 6])
    if not 0.45 <= _median(sw) <= 1.15 or sw.min() < 0.38:
        return 0.0
    if _d(frames[:, 11], frames[:, 12]).min() < 0.16:
        return 0.0
    legs = np.concatenate([_d(frames[:, 11], frames[:, 13]), _d(frames[:, 12], frames[:, 14]),
                           _d(frames[:, 13], frames[:, 15]), _d(frames[:, 14], frames[:, 16])])
    if legs.min() < 0.3 or legs.max() > 1.5:
        return 0.0
    upper = _median(np.concatenate([_d(frames[:, 5], frames[:, 7]), _d(frames[:, 6], frames[:, 8])]))
    fore = _median(np.concatenate([_d(frames[:, 7], frames[:, 9]), _d(frames[:, 8], frames[:, 10])]))
    thigh = _median(np.concatenate([_d(frames[:, 11], frames[:, 13]), _d(frames[:, 12], frames[:, 14])]))
    if not (0.35 <= upper <= 1.0 and 0.3 <= fore <= 0.95 and 0.55 <= thigh <= 1.5):
        return 0.0
    hold = frames[len(frames) // 2:]
    jitter = float(np.mean(np.linalg.norm(hold[1:, 7:11, :2] - hold[:-1, 7:11, :2], axis=-1)))
    calm = math.exp(-jitter / 0.06)
    return float(np.clip(0.65 * float(frame_conf.mean()) + 0.35 * calm, 0.0, 1.0))


# ------------------------------------------------------------------ curation (kc-motion-curation-v1)
@dataclass
class Curation:
    snippets: dict[str, dict] = field(default_factory=dict)
    rules: list[dict] = field(default_factory=list)

    def verdict(self, sid: str, clip: str, member: str) -> str:
        own = self.snippets.get(base_id(sid))
        if own:
            return own["status"]
        excluded = any(r["clipId"] == clip and (r["type"] == "exclude-clip" or r.get("member") == member) for r in self.rules)
        return "rejected" if excluded else "pending"

    def label(self, sid: str) -> str | None:
        own = self.snippets.get(base_id(sid))
        return own.get("label") if own and own["status"] == "approved" else None


def base_id(sid: str) -> str:
    return sid[:-2] if sid.endswith("~m") else sid


def load_curation(path: Path | None) -> Curation | None:
    """Missing file = nothing reviewed. A present but invalid file is an error (a rejected snippet must not come back)."""
    if path is None or not path.exists():
        return None
    try:
        raw = json.loads(path.read_text())
    except json.JSONDecodeError as exc:
        raise ValueError(f"{path}: invalid JSON ({exc})") from exc
    if not isinstance(raw, dict) or raw.get("schema") != CURATION_SCHEMA:
        raise ValueError(f"{path}: schema must be {CURATION_SCHEMA!r}")
    cur = Curation()
    for sid, e in (raw.get("snippets") or {}).items():
        if not isinstance(e, dict) or e.get("status") not in ("approved", "rejected"):
            raise ValueError(f"{path}: snippets[{sid!r}].status must be approved|rejected")
        entry = {"status": e["status"]}
        if "label" in e:
            if e["label"] not in POSE_ARM_ANGLES:
                raise ValueError(f"{path}: snippets[{sid!r}].label unknown pose {e['label']!r}")
            if e["status"] == "approved":
                entry["label"] = e["label"]
        cur.snippets[sid] = entry
    for i, r in enumerate(raw.get("rules") or []):
        if not isinstance(r, dict) or not r.get("clipId") or r.get("type") not in ("exclude-member", "exclude-clip"):
            raise ValueError(f"{path}: rules[{i}] must have clipId and type exclude-member|exclude-clip")
        if r["type"] == "exclude-member" and not r.get("member"):
            raise ValueError(f"{path}: rules[{i}].member required for exclude-member")
        cur.rules.append({k: r[k] for k in ("type", "clipId", "member") if k in r})
    return cur


# ------------------------------------------------------------------ tracks
@dataclass
class Track:
    t: np.ndarray
    kp: np.ndarray  # (n,17,3) normalised image coords


def member_tracks(analysis: dict, exempt: set[str], min_id_conf: float = MIN_ID_CONF) -> tuple[dict[str, Track], int]:
    """Per-member tracks; occluded people and frames with idConfidence < MIN_ID_CONF are left out (they become gaps).
    Returns (tracks, #frames dropped for identity doubt)."""
    ids = [m["id"] for m in analysis["members"] if m["id"] not in exempt]
    acc: dict[str, tuple[list, list]] = {m: ([], []) for m in ids}
    low = 0
    for fr in analysis["frames"]:
        for p in fr["people"]:
            a = acc.get(p["id"])
            if a is None or p.get("occluded") or len(p["kp"]) != 17:
                continue
            if p.get("idConfidence", 1.0) < min_id_conf:
                low += 1
                continue
            a[0].append(fr["t"])
            a[1].append(p["kp"])
    return {m: Track(np.asarray(t, float), np.asarray(k, float).reshape(-1, 17, 3)) for m, (t, k) in acc.items() if len(t) >= 2}, low


def sample_track(tr: Track, times: np.ndarray, max_gap: float = 0.2) -> np.ndarray | None:
    """Linear interpolation at `times`; None if any time is outside the track or between samples > max_gap apart."""
    if times[0] < tr.t[0] or times[-1] > tr.t[-1]:
        return None
    hi = np.clip(np.searchsorted(tr.t, times, side="right"), 1, len(tr.t) - 1)
    lo = hi - 1
    gap = tr.t[hi] - tr.t[lo]
    if gap.max() > max_gap:
        return None
    s = np.where(gap > 0, (times - tr.t[lo]) / np.where(gap > 0, gap, 1), 0.0)[:, None, None]
    a, b = tr.kp[lo], tr.kp[hi]
    out = a + (b - a) * s
    out[..., 2] = np.minimum(a[..., 2], b[..., 2])
    return out


# ------------------------------------------------------------------ clips
def clip_ok(analysis: dict) -> bool:
    return str(analysis.get("pipeline", {}).get("beats", "")).startswith(("beat_this", "manual")) and len(analysis["audio"]["beats"]) >= 16


def pick_clips(clip_ids: list[str], root: Path | None = None) -> tuple[list[tuple[str, dict]], dict[str, str]]:
    """Loads analyses; skips motion-derived beats and re-encodes of the same video (the longer analysed span wins)."""
    root = root or media_root() / "library"
    loaded, skipped = [], {}
    for cid in clip_ids:
        p = root / cid / "analysis.json"
        if not p.exists():
            skipped[cid] = "no analysis.json"
            continue
        a = json.loads(p.read_text())
        if not clip_ok(a):
            skipped[cid] = "no measured beat grid"
            continue
        loaded.append((cid, a))
    by_video: dict[str, list[tuple[str, dict]]] = {}
    for cid, a in loaded:
        by_video.setdefault(a["source"].get("videoFile") or cid, []).append((cid, a))
    keep = []
    for vid, group in by_video.items():
        def span(item):
            s = str(item[1]["pipeline"].get("span", "0-0")).rstrip("s").split("-")
            return float(s[1]) - float(s[0])
        group.sort(key=lambda it: (-span(it), it[0]))
        keep.append(group[0])
        for cid, _ in group[1:]:
            skipped[cid] = f"duplicate of {group[0][0]} (same video file {vid})"
    keep.sort(key=lambda it: it[0])
    return keep, skipped


def discover_clips(root: Path | None = None) -> list[str]:
    root = root or media_root() / "library"
    return sorted(p.parent.name for p in root.glob("*/analysis.json"))


# ------------------------------------------------------------------ build
@dataclass
class Cand:
    kind: str  # "hold" | "phrase"
    key: str  # pose or "a>b"
    beats: int
    snippet: dict
    holds: list[np.ndarray]  # mean hold frame of each beat
    group: str
    approved: bool


def _round_frames(frames: np.ndarray) -> list:
    r = np.round(frames, 3)
    r[..., 2] = np.round(frames[..., 2], 2)
    return r.tolist()


def build(clips: list[tuple[str, dict]], opt: Options | None = None, curation: Curation | None = None) -> tuple[dict, dict]:
    opt = opt or Options()
    S = opt.steps
    rep = {
        "clips": {}, "windows": 0,
        "rejected": {"incomplete": 0, "torso": 0, "quality": 0, "unlabeled": 0, "disagree": 0, "unverified": 0,
                     "curated": 0, "idUncertain": 0, "phraseUnlabeled": 0, "phraseCurated": 0},
        "excludedMembers": {}, "framesDroppedIdConf": 0,
        "approvedVerdicts": 0, "approvedLost": {},
    }
    approved_ids = {k for k, v in (curation.snippets if curation else {}).items() if v["status"] == "approved"}
    seen_approved: set[str] = set()

    def lost(sid: str, reason: str) -> None:
        """An approved snippet that the objective filters (identity, quality, geometry) still drop: report why."""
        if base_id(sid) in approved_ids:
            seen_approved.add(base_id(sid))
            rep["approvedLost"][reason] = rep["approvedLost"].get(reason, 0) + 1

    cands: list[Cand] = []
    sources, sequences = [], {}
    for clip_id, an in clips:
        beats = np.asarray(an["audio"]["beats"], float)
        counts = an["audio"].get("counts") or []
        W, H = an["source"]["width"], an["source"]["height"]
        exempt = {e["member"] for e in an["events"].get("roleExempt", []) if e.get("status") == "confirmed"}
        if exempt and opt.skip_exempt:
            rep["excludedMembers"][clip_id] = sorted(exempt)
        tracks, low = member_tracks(an, exempt if opt.skip_exempt else set(), opt.min_id_conf)
        rep["framesDroppedIdConf"] += low
        sources.append({"clipId": clip_id, "title": an["source"].get("title") or clip_id, "bpm": an["audio"]["bpm"]})
        tagged = [(w["t0"], w["t1"]) for w in an["judgements"]["windows"] if "id-uncertain" in w.get("tags", [])] if opt.strict_id_windows else []
        spans: dict[str, list[tuple[float, float]]] = {}
        for u in (an["events"].get("idUncertain", []) if opt.strict_id_windows else []):
            spans.setdefault(u["member"], []).append((u["t0"], u["t1"]))

        def uncertain(member: str, a: float, b: float) -> bool:
            return any(s0 < b and s1 > a for s0, s1 in spans.get(member, [])) or any(w0 < b and w1 > a for w0, w1 in tagged)

        n_before = len(cands)
        per_clip = {"holds": 0, "phrases": 0}
        # ---- 1-beat holds
        hold_info: dict[tuple[str, int], dict] = {}  # (member, beat index) -> accepted-label info for phrases
        for member, tr in tracks.items():
            seq: list[str | None] = []
            for i in range(len(beats) - 1):
                b = float(beats[i])
                p = float(beats[i + 1]) - b
                if p < 0.25 or p > 0.7:
                    continue
                start = b - LEAD * p
                sid = f"{clip_id}:{member}:{b:.2f}"
                px = sample_track(tr, start + np.arange(S + 1) * p / S)
                if px is None:
                    rep["rejected"]["incomplete"] += 1
                    lost(sid, "incomplete")
                    seq.append(None)
                    continue
                rep["windows"] += 1
                px = px * np.array([W, H, 1.0])
                norm = normalise_frames(px, opt.min_torso_px)
                if norm is None:
                    rep["rejected"]["torso"] += 1
                    lost(sid, "torso")
                    seq.append(None)
                    continue
                quality = snippet_quality(norm)
                if quality < opt.min_quality:
                    rep["rejected"]["quality"] += 1
                    lost(sid, "quality")
                    seq.append(None)
                    continue
                if uncertain(member, start, start + p):
                    rep["rejected"]["idUncertain"] += 1
                    lost(sid, "idUncertain")
                    seq.append(None)
                    continue
                verdict = curation.verdict(sid, clip_id, member) if curation else "pending"
                if verdict == "rejected":
                    rep["rejected"]["curated"] += 1
                    seq.append(None)
                    continue
                approved = verdict == "approved"
                hold = norm[int(math.ceil(S * 0.45)):].mean(axis=0)
                human = curation.label(sid) if curation else None
                pose, deg = (human, 0.0) if human else nearest_pose(hold)
                hold_info[(member, i)] = {"pose": pose, "deg": deg, "hold": hold, "approved": approved, "quality": quality}
                if deg > opt.max_label_deg and not approved:
                    rep["rejected"]["unlabeled"] += 1
                    seq.append(None)
                    continue
                seq.append(pose)
                per_clip["holds"] += 1
                cands.append(Cand("hold", pose, 1, {
                    **({"approved": True} if approved else {}),
                    "id": sid, "clipId": clip_id, "member": member, "t0": round(start, 3), "t1": round(start + p, 3),
                    "quality": round(quality, 3), "snapAt": detect_snap_at(norm), "kp": _round_frames(norm),
                }, [hold], f"{clip_id}@{i}", approved))
            sequences[f"{clip_id}:{member}"] = seq

        # ---- 2- / 4-beat phrases on count boundaries
        if opt.phrases and len(counts) == len(beats):
            for member, tr in tracks.items():
                for n in opt.phrases:
                    for i in range(len(beats) - n):
                        if counts[i]["count"] not in PHRASE_COUNTS[n]:
                            continue
                        b = float(beats[i])
                        ps = np.diff(beats[i:i + n + 1])
                        if ps.min() < 0.25 or ps.max() > 0.7 or ps.max() / ps.min() > 1.25:
                            continue
                        p = float(ps.mean())
                        start = b - LEAD * p
                        px = sample_track(tr, start + np.arange(n * S + 1) * p / S)
                        if px is None:
                            continue
                        if uncertain(member, start, start + n * p):
                            rep["rejected"]["idUncertain"] += 1
                            continue
                        norm = normalise_frames(px * np.array([W, H, 1.0]), opt.min_torso_px)
                        if norm is None:
                            continue
                        beat_ids = [(member, i + k) for k in range(n)]
                        if not all(bk in hold_info for bk in beat_ids):
                            rep["rejected"]["phraseUnlabeled"] += 1  # some beat was rejected (quality / curated / uncertain / torso)
                            continue
                        infos = [hold_info[bk] for bk in beat_ids]
                        if any(x["deg"] > opt.max_label_deg and not x["approved"] for x in infos):
                            rep["rejected"]["phraseUnlabeled"] += 1
                            continue
                        quality = min(snippet_quality(norm[k * S:(k + 1) * S + 1]) for k in range(n))
                        if quality < opt.min_quality:
                            rep["rejected"]["quality"] += 1
                            continue
                        sid = f"{clip_id}:{member}:{b:.2f}+{n}b"
                        if curation and curation.verdict(sid, clip_id, member) == "rejected":
                            rep["rejected"]["phraseCurated"] += 1
                            continue
                        per_clip["phrases"] += 1
                        cands.append(Cand("phrase", ">".join(x["pose"] for x in infos), n, {
                            "id": sid, "clipId": clip_id, "member": member, "t0": round(start, 3), "t1": round(start + n * p, 3),
                            "quality": round(quality, 3), "snapAt": detect_snap_at(norm[:S + 1]), "kp": _round_frames(norm),
                        }, [x["hold"] for x in infos], f"{clip_id}@{i}+{n}", False))
        rep["clips"][clip_id] = {**per_clip, "candidates": len(cands) - n_before}

    rep["approvedVerdicts"] = len(approved_ids)
    rep["approvedNotInCorpus"] = len(approved_ids - {base_id(c.snippet["id"]) for c in cands} - seen_approved)

    # ---- leave-one-out consensus (same clip, same count: members danced the same thing, also mirrored)
    groups: dict[str, list[Cand]] = {}
    for c in cands:
        groups.setdefault(c.group, []).append(c)

    def loo(c: Cand, others: list[Cand]) -> float:
        best = math.inf
        for o in others:
            if len(o.holds) != len(c.holds):
                continue
            best = min(best,
                       float(np.mean([arm_distance_deg(a, b) for a, b in zip(c.holds, o.holds)])),
                       float(np.mean([arm_distance_deg(a, mirror_frame(b)) for a, b in zip(c.holds, o.holds)])))
        return best

    accepted: list[Cand] = []
    for members in groups.values():
        for c in members:
            others = [m for m in members if m is not c and m.beats == c.beats]
            if c.approved:
                accepted.append(c)
            elif len(others) >= 2:
                if loo(c, others) <= opt.max_loo_deg:
                    accepted.append(c)
                else:
                    rep["rejected"]["disagree"] += 1
            elif c.snippet["quality"] >= opt.lone_quality:
                accepted.append(c)
            else:
                rep["rejected"]["unverified"] += 1

    # ---- moves: best snippets per move, spread over clips / members
    def pick(items: list[Cand]) -> list[dict]:
        items = sorted(items, key=lambda c: (not c.approved, -c.snippet["quality"]))
        per_member: dict[str, int] = {}
        out = []
        cap = max(3, math.ceil(opt.per_move / 6))
        for c in items:
            if not c.approved and len(out) >= opt.per_move:
                break
            key = f"{c.snippet['clipId']}:{c.snippet['member']}"
            if not c.approved and per_member.get(key, 0) >= cap:
                continue
            per_member[key] = per_member.get(key, 0) + 1
            out.append(c.snippet)
        return out

    moves: list[dict] = []
    by_pose: dict[str, list[Cand]] = {}
    by_phrase: dict[tuple[int, str], list[Cand]] = {}
    for c in accepted:
        if c.kind == "hold":
            by_pose.setdefault(c.key, []).append(c)
        else:
            by_phrase.setdefault((c.beats, c.key), []).append(c)
    for pose in ROUTINE_POSES:
        if pose not in by_pose:
            continue
        picked = pick(by_pose[pose])
        moves.append({"id": f"{pose}-hold", "label": POSE_LABEL_KO[pose], "pose": pose, "kind": "hold", "beats": 1,
                      "mirrorOf": f"{mirror_pose(pose)}-hold" if mirror_pose(pose) != pose else None, "snippets": picked})
    for (n, key), items in sorted(by_phrase.items(), key=lambda kv: (kv[0][0], -len(kv[1]), kv[0][1])):
        if len(items) < opt.min_phrase_snippets or len({(c.snippet["clipId"], c.snippet["member"]) for c in items}) < 2:
            continue
        seq = key.split(">")
        mirror_key = ">".join(mirror_pose(p) for p in seq)
        moves.append({"id": f"phrase{n}-{'_'.join(seq)}", "label": " → ".join(POSE_LABEL_KO[p] for p in seq), "pose": None,
                      "kind": "phrase", "beats": n,
                      "mirrorOf": f"phrase{n}-{'_'.join(mirror_key.split('>'))}" if mirror_key != key else None, "snippets": pick(items)})
    have = {m["id"] for m in moves}
    for m in moves:
        if m["mirrorOf"] and m["mirrorOf"] not in have:
            m["mirrorOf"] = None

    counts_t: dict[tuple[str, str], int] = {}
    for seq in sequences.values():
        for a, b in zip(seq[:-1], seq[1:]):
            if a is not None and b is not None:
                counts_t[(f"{a}-hold", f"{b}-hold")] = counts_t.get((f"{a}-hold", f"{b}-hold"), 0) + 1
    transitions = [{"from": a, "to": b, "count": c} for (a, b), c in sorted(counts_t.items()) if a in have and b in have]

    lib = {"schema": SCHEMA, "createdAt": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"), "stepsPerBeat": S,
           "sources": sources, "moves": moves, "transitions": transitions}
    rep["moves"] = [{"id": m["id"], "kind": m["kind"], "beats": m["beats"], "snippets": len(m["snippets"]),
                     "clips": len({s["clipId"] for s in m["snippets"]}), "approved": sum(1 for s in m["snippets"] if s.get("approved"))}
                    for m in moves]
    qs = np.array([s["quality"] for m in moves for s in m["snippets"]])
    rep["quality"] = ({"n": int(len(qs)), "min": float(qs.min()), "p25": float(np.percentile(qs, 25)), "median": float(np.median(qs)),
                       "p75": float(np.percentile(qs, 75)), "max": float(qs.max())} if len(qs) else {"n": 0})
    rep["phrases"] = {str(n): sum(len(m["snippets"]) for m in moves if m["kind"] == "phrase" and m["beats"] == n) for n in (2, 4)}
    return lib, rep


def format_report(rep: dict, skipped: dict[str, str]) -> str:
    L = ["# motion library report", ""]
    L.append(f"clips used: {', '.join(rep['clips'])}")
    for cid, why in skipped.items():
        L.append(f"skipped {cid}: {why}")
    if rep["excludedMembers"]:
        L.append(f"role-exempt (confirmed) members left out: {rep['excludedMembers']}")
    L.append(f"person-frames dropped for idConfidence < {MIN_ID_CONF}: {rep['framesDroppedIdConf']}")
    L += ["", f"1-beat windows examined: {rep['windows']}; rejected: {rep['rejected']}", "",
          "| clip | holds | phrases (candidates) |", "|---|---|---|"]
    L += [f"| {cid} | {v['holds']} | {v['phrases']} |" for cid, v in rep["clips"].items()]
    L += ["", "| move | kind | beats | snippets | clips | approved |", "|---|---|---|---|---|---|"]
    L += [f"| {m['id']} | {m['kind']} | {m['beats']} | {m['snippets']} | {m['clips']} | {m['approved']} |" for m in rep["moves"]]
    L += ["", f"approved verdicts: {rep['approvedVerdicts']}; dropped by the objective filters: {rep['approvedLost']}; "
              f"not in any analysed clip (stale id / skipped clip): {rep['approvedNotInCorpus']}"]
    L += ["", f"phrase snippets in library: {rep['phrases']}", f"quality of library snippets: {rep['quality']}"]
    return "\n".join(L)
