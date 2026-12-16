"""Basic cheer moves from tutorial / audition videos (practice clothes, often slowed or mirrored, with captions).

Inputs (all private, in the media folder; the repo names videos only by alias):
  corpus/private/aliases.tsv                 alias -> video id
  posebench/agy/basics/<alias>/analysis.json AI (Gemini) watching the video: moves with start / end, arm and
                                             step descriptions, per-count arm shapes of the first repetition in
                                             the cheer vocabulary, every on-screen / spoken tip
  posebench/<video>_000-<end>_f30/           the pose pipeline's output for the whole video at 30 fps

usage:
  python basics.py eval <alias> [model]      decoder (cheer_canon) vs the AI's per-count arm shapes
  python basics.py eval-all [model]          the same over every analysed alias, pooled
  python basics.py decompose                 squads' 4-count arm / step fragments that also occur in the basics
  python basics.py steps                     AI step text vs our leg pose / step tokens, per move and kind
  python basics.py dictionary [model]        per AI move: our per-count arm shapes (cheer vocabulary), leg pose
                                             and step, the tips that apply; pooled statistics (shapes, arm steps,
                                             leg poses, steps) -> <work_root>/basics/dictionary.json (private)
The per-count labels are placed on the song's beat grid: count k of a move = the k-th beat from the move's start.
"""

from __future__ import annotations

import csv
import json
import sys
from collections import Counter

import numpy as np

from cheer_canon import decode_member
from clips import media_root, work_root

ALIGN_S = 0.25
LAND_AFTER_S = 0.15


def aliases() -> dict[str, str]:
    p = media_root() / "corpus" / "private" / "aliases.tsv"
    with p.open(encoding="utf-8", errors="replace") as f:  # only the ASCII columns are used
        return {r["alias"]: r["video_id"] for r in csv.DictReader(f, delimiter="\t") if r.get("alias")}


def analysis(alias: str) -> dict | None:
    p = work_root() / "agy" / "basics" / alias / "analysis.json"
    return json.loads(p.read_text(encoding="utf-8")) if p.exists() else None


def window_of(alias: str) -> str | None:
    vid = aliases().get(alias)
    if not vid:
        return None
    # a window counts once the pose pipeline has finished it (its audio beat grid is the last step)
    hits = [h for h in sorted(work_root().glob(f"{vid}_000-*_f30")) if (work_root() / "audio" / f"{vid}.json").exists()
            and any(h.glob("pose_*+stab.npz"))]
    return hits[0].name if hits else None


def count_labels(doc: dict, beats: np.ndarray) -> list[dict]:
    """Per labelled count: time on the beat grid, L, R, the move it belongs to."""
    out = []
    for mi, mv in enumerate(doc.get("moves", [])):
        shapes = mv.get("arm_shapes") or []
        if not shapes:
            continue
        # the AI's start time is when the move begins; its count 1 is the first beat landed after that (placing
        # count 1 on the beat at the start put the labels one beat early: 0.748 -> 0.795 agreement when moved)
        first = int(np.searchsorted(beats, float(mv["start"]) + LAND_AFTER_S))
        for s in shapes:
            k = first + int(s.get("count", 1)) - 1
            if k >= len(beats) or beats[k] > float(mv["end"]) + 0.2:
                break
            out.append({"t": float(beats[k]), "L": s.get("L"), "R": s.get("R"), "move": mi})
    return out


def evaluate(alias: str, model: str = "sam3d-body-fast+stab") -> dict:
    from cheer_canon import coarse, decode_member
    from pilot_eval import load_session
    doc, wid = analysis(alias), window_of(alias)
    if doc is None or wid is None:
        return {"alias": alias, "skipped": "no analysis or no pose window"}
    vid = aliases()[alias]
    audio = work_root() / "audio" / f"{vid}.json"
    n = doc.get("dancers") if isinstance(doc.get("dancers"), int) else None
    S = load_session(wid, model, str(audio), n)
    labs = count_labels(doc, np.asarray(S["beats"], float))
    conf, n_arm, exact, co = Counter(), 0, 0, 0
    for m in range(S["M"]):
        counts = decode_member(S, m)["counts"]
        ct = np.array([c["t"] for c in counts]) if counts else np.zeros(0)
        for lab in labs:
            if not len(ct):
                break
            i = int(np.argmin(np.abs(ct - lab["t"])))
            if abs(ct[i] - lab["t"]) > ALIGN_S:
                continue
            for side in "LR":
                a, b = lab[side], counts[i][side]
                if not a or a in ("moving", "unclear") or a.startswith("other") or not b or b == "moving":
                    continue
                n_arm += 1
                exact += a == b
                co += coarse(a) == coarse(b)
                if coarse(a) != coarse(b):
                    conf[f"AI {coarse(a)} -> ours {coarse(b)}"] += 1
    return {"alias": alias, "window": wid, "model": model, "members": S["M"], "labelled_counts": len(labs),
            "arms": n_arm, "exact": round(exact / max(n_arm, 1), 3), "coarse": round(co / max(n_arm, 1), 3),
            "confusions": conf.most_common(6)}


# move names as the tutorials caption them (several clubs use the same words); a move whose caption contains one
# of these keys is filed under it. Spelling variants map to one name.
MOVE_NAMES = {"기본 스텝": ("기본 스텝", "기본스텝"), "V 스텝": ("v 스텝", "브이 스텝", "v스텝"), "Y 스텝": ("y 스텝",),
              "이동 스텝": ("이동 스텝",), "머리 위로 박수": ("머리 위로 박수",), "박수": ("박수",),
              "원 암 스윙": ("원 암 스윙",), "투 암 스윙": ("투 암 스윙",), "윙": ("윙 (", "윙(", "윙 "),
              "찌르기": ("찌르기",), "팔돌리기": ("팔돌리기", "팔 돌리기"), "머리 감기": ("머리 감기", "머리감기"),
              "손치기": ("손치기",), "망치": ("망치",), "턴": ("턴",), "가운데로 모으며 차기": ("가운데로 모으면서 차기",),
              "45도 찍으며 앉기": ("45도에 찍으면서 앉기",)}


def move_names(caption: str | None) -> list[str]:
    c = (caption or "").lower()
    found = [n for n, keys in MOVE_NAMES.items() if any(k in c for k in keys)]
    return [n for n in found if not (n == "박수" and "머리 위로 박수" in found)]


def count_table(S: dict, model: str) -> list[list[dict]]:
    """Per member, per count landing: t, L, R (cheer vocabulary), legs (leg pose), step (feet in the count)."""
    from cheer_canon import decode_member
    from motion_units import foot_tracks, step_in_count
    from moves import leg_state
    from pilot_eval import members_from_tracks
    z2 = np.load(S["d"] / f"pose_{model}.npz")
    k2, _, _ = members_from_tracks(z2["kp"], S["boxes"], S["tids"], S["M"], fps=S["fps"], app=S.get("app"))
    bi = S["beat_idx"]
    land = {float(S["beats"][i]): int(bi[i]) for i in np.where(S["beats_in"])[0]}
    lt = np.array(sorted(land))
    out = []
    for m in range(S["M"]):
        feet = foot_tracks(k2[:, m], S["k3"][:, m], S["fps"])
        rows, prev = [], None
        for c in decode_member(S, m)["counts"]:
            if not len(lt):
                break
            f = land[float(lt[int(np.argmin(np.abs(lt - c["t"])))])]
            legs = leg_state(S["dirs"][m], f)
            step = step_in_count(feet, prev, f)["step"] if prev is not None else "unknown"
            if legs in ("kneel", "squat", "lunge") and step != "jump":
                step = legs
            rows.append({"t": c["t"], "L": c["L"], "R": c["R"], "legs": legs, "step": step})
            prev = f
        out.append(rows)
    return out


def majority(vals: list) -> str | None:
    vals = [v for v in vals if v and v not in ("moving", "unknown")]
    return Counter(vals).most_common(1)[0][0] if vals else None


def dictionary(model: str = "sam3d-body-fast+stab") -> dict:
    import itertools

    from pilot_eval import load_session
    moves, stats = [], {k: Counter() for k in ("shape", "arm_step", "pair", "legs", "step", "tip_part")}
    tips_all = []
    for alias in sorted(aliases()):
        doc, wid = analysis(alias), window_of(alias)
        if doc is None:
            continue
        for tip in doc.get("tips", []):
            tips_all.append({"alias": alias, **tip})
            stats["tip_part"][tip.get("body_part")] += 1
        if wid is None:
            continue
        vid = aliases()[alias]
        n = doc.get("dancers") if isinstance(doc.get("dancers"), int) else None
        S = load_session(wid, model, str(work_root() / "audio" / f"{vid}.json"), n)
        table = count_table(S, model)
        for mi, mv in enumerate(doc.get("moves", [])):
            t0, t1 = float(mv["start"]), float(mv["end"])
            times = sorted({r["t"] for rows in table for r in rows if t0 - 0.1 <= r["t"] < t1})
            seq = []
            for t in times:
                at = [r for rows in table for r in rows if abs(r["t"] - t) < 1e-6]
                seq.append({"t": round(t, 2), **{k: majority([r[k] for r in at]) for k in ("L", "R", "legs", "step")}})
            for c in seq:
                for side in "LR":
                    if c[side]:
                        stats["shape"][c[side]] += 1
                if c["L"] and c["R"]:
                    stats["pair"][(c["L"], c["R"])] += 1
                stats["legs"][c["legs"]] += 1
                stats["step"][c["step"]] += 1
            for a, b in itertools.pairwise(seq):
                for side in "LR":
                    if a[side] and b[side] and a[side] != b[side]:
                        stats["arm_step"][(a[side], b[side])] += 1
            tips = [tp for tp in doc.get("tips", []) if t0 - 3 <= float(tp.get("time", -99)) <= t1]
            moves.append({"alias": alias, "move": mi, "start": t0, "end": t1, "name_ko": mv.get("name_ko"),
                          "description": mv.get("description"), "arms_ai": mv.get("arms"), "steps_ai": mv.get("steps"),
                          "speed": mv.get("speed"), "ai_arm_shapes": mv.get("arm_shapes"), "ours": seq,
                          "tips": [tp.get("text_ko") for tp in tips]})
    by_name: dict[str, dict] = {}
    for mv in moves:
        for n in move_names(mv["name_ko"]):
            e = by_name.setdefault(n, {"videos": set(), "moves": 0, "pairs": Counter(), "legs": Counter(), "steps": Counter()})
            e["videos"].add(mv["alias"])
            e["moves"] += 1
            for c in mv["ours"]:
                if c["L"] and c["R"]:
                    e["pairs"][f"{c['L']} / {c['R']}"] += 1
                e["legs"][c["legs"]] += 1
                e["steps"][c["step"]] += 1
    names = {n: {"videos": len(e["videos"]), "moves": e["moves"], "pairs": e["pairs"].most_common(5),
                 "legs": e["legs"].most_common(3), "steps": e["steps"].most_common(4)} for n, e in by_name.items()}
    for n, e in sorted(names.items(), key=lambda x: -x[1]["moves"]):
        print(f"  [{n}] {e['videos']} videos, {e['moves']} moves; arms {e['pairs'][:3]}; legs {e['legs']}; steps {e['steps'][:3]}")
    doc = {"moves": moves, "tips": tips_all, "names": names,
           "stats": {k: [[list(x) if isinstance(x, tuple) else x, n] for x, n in v.most_common()] for k, v in stats.items()}}
    p = work_root() / "basics" / "dictionary.json"
    p.parent.mkdir(parents=True, exist_ok=True)
    p.write_text(json.dumps(doc, ensure_ascii=False, indent=1), encoding="utf-8")
    print(f"{len(moves)} moves, {len(tips_all)} tips -> {p}")
    for k, v in stats.items():
        print(f"  {k}: {v.most_common(10)}")
    return doc


def sequences(model: str = "sam3d-body-fast+stab") -> list[list[tuple]]:
    """Per AI-marked move of every finished tutorial: [(bar, count, L, R)] with the dancers' per-count majority
    (tutorial dancers all dance the same thing), in the form canon_grammar.learn takes as `extra`."""
    from cheer_canon import decode_member
    from pilot_eval import load_session
    out = []
    for alias in sorted(aliases()):
        doc, wid = analysis(alias), window_of(alias)
        if doc is None or wid is None:
            continue
        n = doc.get("dancers") if isinstance(doc.get("dancers"), int) else None
        S = load_session(wid, model, str(work_root() / "audio" / f"{aliases()[alias]}.json"), n)
        decs = [decode_member(S, m)["counts"] for m in range(S["M"])]
        for mv in doc.get("moves", []):
            t0, t1 = float(mv["start"]), float(mv["end"])
            seq = []
            for i, c in enumerate(decs[0]):
                if not t0 - 0.1 <= c["t"] < t1:
                    continue
                at = [d[i] for d in decs if i < len(d)]
                seq.append((c["bar"], c["count"], majority([a["L"] for a in at]), majority([a["R"] for a in at])))
            if len(seq) >= 4:
                out.append(seq)
    return out


# words in the AI's step description -> our leg pose / step token for the same thing
STEP_WORDS = {"heel kick": (("heel", "buttock"), ("heel kick",)), "lunge": (("lunge",), ("lunge",)),
              "kneel": (("kneel", "knee down", "one knee"), ("kneel",)), "jump": (("jump", "hop"), ("jump",)),
              "squat": (("squat", "sit"), ("squat",))}


def step_check(model: str = "sam3d-body-fast+stab") -> dict:
    """Per AI move and step kind: does the AI's step text mention it, and do we see it on >= 2 counts?"""
    doc = json.loads((work_root() / "basics" / "dictionary.json").read_text(encoding="utf-8")) \
        if (work_root() / "basics" / "dictionary.json").exists() else dictionary(model)
    res = {k: Counter() for k in STEP_WORDS}
    for mv in doc["moves"]:
        text = (mv.get("steps_ai") or "").lower()
        for kind, (words, ours) in STEP_WORDS.items():
            ai = any(w in text for w in words)
            n = sum(c.get("legs") in ours or c.get("step") in ours for c in mv["ours"])
            res[kind][("AI yes" if ai else "AI no") + (" / ours yes" if n >= 2 else " / ours no")] += 1
    return {k: dict(v) for k, v in res.items()}


UNIT = 4  # counts per fragment: half an 8-count, the size coaches teach in


def fragments(seq: list, n: int = UNIT) -> list[tuple]:
    """Every run of n consecutive known tokens."""
    return [tuple(seq[i:i + n]) for i in range(len(seq) - n + 1) if None not in seq[i:i + n]]


def squad_tracks(wid: str, model: str, n_members: int | None = None) -> dict:
    """Group (majority) arm shapes per arm and leg pose / step per count of a squad window."""
    import form_checks
    S = form_checks.session(wid, model, n_members)
    S["model"] = model
    decs = [decode_member(S, m) for m in range(S["M"])]
    rows = [count_table_from(S, model, d, m) for m, d in enumerate(decs)]
    n = min(len(r) for r in rows)
    out = {k: [majority([r[i][k] for r in rows]) for i in range(n)] for k in ("L", "R", "legs", "step")}
    return out


def decompose(model: str = "sam3d-body-fast+stab") -> dict:
    """Real choreography as a sum of basics: what share of the squads' 4-count fragments (arms per arm, legs
    separately) also occur in the tutorial basics, against how many occur in the OTHER squads' choreography."""
    from generate4 import base_windows
    # whole tutorial videos (intros are short and mostly hand-on-hip bouncing, itself a basic)
    basics_tr = []
    for a in sorted(aliases()):
        doc, wid = analysis(a), window_of(a)
        if doc and wid:
            n = doc.get("dancers") if isinstance(doc.get("dancers"), int) else None
            basics_tr.append(squad_tracks(wid, model, n))
    squads = {w: squad_tracks(w, model) for w in base_windows()}

    def frag_set(tracks: list[dict], kind: str) -> Counter:
        c = Counter()
        for tr in tracks:
            if kind == "arms":
                for side in "LR":
                    c.update(fragments(tr[side]))
            else:
                c.update(fragments(tr["step"]))
        return c
    res = {}
    for kind in ("arms", "steps"):
        bset = frag_set(basics_tr, kind)
        cov_b = cov_o = tot = 0
        named = Counter()
        for w, tr in squads.items():
            others = frag_set([t for v, t in squads.items() if v != w], kind)
            for f in frag_set([tr], kind).elements():
                tot += 1
                cov_b += f in bset
                cov_o += f in others
                if f in bset:
                    named[f] += 1
        res[kind] = {"squad fragments": tot, "also in basics": round(cov_b / max(tot, 1), 3),
                     "also in other squads": round(cov_o / max(tot, 1), 3),
                     "most used basic fragments": [[" > ".join(f), k] for f, k in named.most_common(8)]}
    p = work_root() / "basics" / "decompose.json"
    p.write_text(json.dumps(res, ensure_ascii=False, indent=1), encoding="utf-8")
    return res


def count_table_from(S: dict, model: str, dec: dict, m: int) -> list[dict]:
    """count_table for one member with a decode already made."""
    from motion_units import foot_tracks, step_in_count
    from moves import leg_state
    from pilot_eval import members_from_tracks
    if "_k2" not in S:
        z2 = np.load(S["d"] / f"pose_{model}.npz")
        S["_k2"], _, _ = members_from_tracks(z2["kp"], S["boxes"], S["tids"], S["M"], fps=S["fps"], app=S.get("app"))
    feet = foot_tracks(S["_k2"][:, m], S["k3"][:, m], S["fps"])
    rows, prev = [], None
    for c in dec["counts"]:
        f = c["fi"]
        legs = leg_state(S["dirs"][m], f)
        step = step_in_count(feet, prev, f)["step"] if prev is not None else "unknown"
        if legs in ("kneel", "squat", "lunge") and step != "jump":
            step = legs
        rows.append({"t": c["t"], "L": c["L"], "R": c["R"], "legs": legs, "step": step})
        prev = f
    return rows


def main() -> None:
    cmd = sys.argv[1]
    model = sys.argv[3] if cmd == "eval" and len(sys.argv) > 3 else (sys.argv[2] if cmd == "eval-all" and len(sys.argv) > 2 else "sam3d-body-fast+stab")
    if cmd == "decompose":
        print(json.dumps(decompose(), ensure_ascii=False, indent=1))
        return
    if cmd == "steps":
        print(json.dumps(step_check(), ensure_ascii=False, indent=1))
        return
    if cmd == "dictionary":
        dictionary(sys.argv[2] if len(sys.argv) > 2 else "sam3d-body-fast+stab")
        return
    if cmd == "eval":
        print(json.dumps(evaluate(sys.argv[2], model), ensure_ascii=False))
    elif cmd == "eval-all":
        tot = Counter()
        for a in sorted(aliases()):
            if analysis(a) is None or window_of(a) is None:
                continue
            r = evaluate(a, model)
            print(json.dumps(r, ensure_ascii=False))
            if "arms" in r:
                tot["arms"] += r["arms"]
                tot["exact"] += round(r["exact"] * r["arms"])
                tot["coarse"] += round(r["coarse"] * r["arms"])
        if tot["arms"]:
            print(f"pooled: {tot['arms']} arms, exact {tot['exact'] / tot['arms']:.3f}, coarse {tot['coarse'] / tot['arms']:.3f}")


if __name__ == "__main__":
    main()
