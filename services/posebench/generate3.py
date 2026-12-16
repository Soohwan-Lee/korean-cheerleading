"""Stage G3b: whole-move generation over the move dictionary (move_dict.py), with a baseline.

  C  whole real 8-counts: every unit is one member's contiguous 8-count of a bar the group danced together
     (any danced bar, recurring or not), chosen like generate2 by how well its start meets the previous
     end. Isolates "keep 8-counts whole" from everything else.
  E  dictionary moves: only recurring moves the reviewers have not excluded (moves/curation.json).
       - a phrase (moves the songs always dance in the same order) is danced whole;
       - the next move is one the songs were seen to dance next, when there is one; otherwise the
         move whose start stance and pose meet the current end best, never the same move twice in a row;
       - a song section that comes back (chorus) is danced with the same moves again.
     Every move is its most typical real performance, unchanged inside; joins fall on bar landings.

Both keep the generate2 realiser (unit root motion, parameter-space joins, floor contact, formation spot)
and the routine's audio, so D (generate2) / C / E differ only in what the units are and how they are chosen.

usage (sam3d group, PYTHONPATH=<sam-3d-body repo>):
  python generate3.py <audio json> --mode E|C [--members N] [--seed S] [--start-bar B] [--bars K] [--video v] [--out name]
"""

from __future__ import annotations

import argparse
import json
import subprocess
from collections import Counter
from pathlib import Path

import numpy as np

from clips import work_root
from generate import regularise_counts, render_mesh
from generate2 import UnitMesh, build_units, realise_root_preserving
from pilot_eval import load_audio

STANCE_W = 0.15  # feet together vs apart at the join
SEEN_NEXT_BONUS = 0.6  # a successor the songs actually danced


def load_curation() -> dict:
    p = work_root() / "moves" / "curation.json"
    return json.loads(p.read_text(encoding="utf-8")).get("moves", {}) if p.exists() else {}


def unit_of(rep: dict, label: str, tokens: list[str], move_id: str | None) -> dict:
    return {"wid": rep["clip"], "m": rep["member"] - 1, "L": rep["L"], "mirrored": False, "label": label,
            "lines": tokens, "move": move_id, "bar": rep["bar"]}


def end_pose(sessions, u) -> np.ndarray:
    return sessions[u["wid"]]["norm"][u["m"]][u["L"][-1]]


def start_pose(sessions, u) -> np.ndarray:
    return sessions[u["wid"]]["norm"][u["m"]][u["L"][0]]


def gap(a: np.ndarray, b: np.ndarray) -> float:
    k = list(range(5, 17))
    return float(np.linalg.norm(a[k] - b[k], axis=-1).mean())


def plan_C(d, sessions, n_bars, rng, top_k=4):
    pool = [b for b in d["danced_bars"] if b["rep"]]
    used, plan, cur = Counter(), [], None
    for _ in range(n_bars):
        def cost(b, cur=cur):
            u = unit_of(b["rep"], "", [], None)
            return (0 if cur is None else gap(start_pose(sessions, u), cur)) + 0.4 * used[(b["clip"], b["bar"])]
        ranked = sorted(pool, key=cost)[:top_k]
        b = ranked[rng.integers(len(ranked))]
        used[(b["clip"], b["bar"])] += 1
        u = unit_of(b["rep"], b["move"] or "one-off", [], b["move"])
        plan.append((u, 0.0 if cur is None else gap(start_pose(sessions, u), cur)))
        cur = end_pose(sessions, u)
    return plan


def plan_E(d, sessions, n_bars, sections, rng, cur_moves, top_k=3, style=None):
    moves = {m["id"]: m for m in d["moves"] if cur_moves.get(m["id"], {}).get("status") != "excluded"
             and m["representative"] and (style is None or m.get("styles", {}).get(style))}
    # reviewers can merge a move into another: its occurrences count as the other move
    alias = {k: v["merge_into"] for k, v in cur_moves.items() if v.get("merge_into") in moves}
    seen_next = Counter()
    for t in d["transitions"]:
        a, b = alias.get(t["from"], t["from"]), alias.get(t["to"], t["to"])
        if a in moves and b in moves:
            seen_next[(a, b)] += t["n"]
    phrase_of = {p["moves"][0]: p["moves"] for p in d["phrases"] if all(x in moves for x in p["moves"])}
    # a move from the middle of a phrase is only danced after the move before it (the phrase continues)
    inner = {x for ph in phrase_of.values() for x in ph[1:]}
    used, plan, cur, last = Counter(), [], None, None
    by_section: dict = {}
    occ: Counter = Counter()
    queue: list[str] = []
    for b in range(n_bars):
        lab = sections[b] if b < len(sections) else None
        if b == 0 or lab != sections[b - 1]:
            occ[lab] += 1
            pos_in = 0
        else:
            pos_in += 1
        again = by_section.get((lab, pos_in)) if lab is not None and occ[lab] > 1 else None
        if again is not None and not queue:
            mid, why = again, "section repeats"
        elif queue:
            mid, why = queue.pop(0), "phrase continues"
        else:
            def cost(mid, cur=cur, last=last):
                m = moves[mid]
                g = 0.0 if cur is None else gap(start_pose(sessions, unit_of(m["representative"], "", [], mid)), cur)
                st = 0.0 if last is None else STANCE_W * (moves[last]["end"]["feet"] != m["start"]["feet"])
                return (g + st + 0.5 * used[mid] - SEEN_NEXT_BONUS * min(1, seen_next[(last, mid)])
                        + (9.0 if mid == last and not seen_next[(last, mid)] else 0.0))
            ranked = sorted([x for x in moves if x not in inner], key=cost)[:top_k]
            mid = ranked[rng.integers(len(ranked))]
            why = "seen next in the songs" if last and seen_next[(last, mid)] else "start meets the previous end"
            if mid in phrase_of:
                queue = phrase_of[mid][1:]
        if lab is not None and occ[lab] == 1:
            by_section[(lab, pos_in)] = mid
        m = moves[mid]
        u = unit_of(m["representative"], mid, m["per_count"], mid)
        u["why"] = why
        g = 0.0 if cur is None else gap(start_pose(sessions, u), cur)
        plan.append((u, g))
        used[mid] += 1
        cur, last = end_pose(sessions, u), mid
    return plan


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("audio")
    ap.add_argument("--mode", choices=["C", "E"], default="E")
    ap.add_argument("--members", type=int, default=5)
    ap.add_argument("--seed", type=int, default=0)
    ap.add_argument("--start-bar", type=int, default=2)
    ap.add_argument("--bars", type=int, default=8)
    ap.add_argument("--video")
    ap.add_argument("--out")
    ap.add_argument("--jitter-ms", type=float, default=20.0)
    ap.add_argument("--style", help="only moves danced by squads of this style group (sources.tsv column 5), e.g. base")
    a = ap.parse_args()
    rng = np.random.default_rng(a.seed)
    out = work_root() / "gen" / (a.out or f"{a.mode.lower()}-s{a.seed}")
    d = json.loads((work_root() / "moves" / "dictionary.json").read_text(encoding="utf-8"))
    cur_moves = load_curation()
    vocab = json.loads((work_root() / "moves" / "vocab.json").read_text(encoding="utf-8"))
    _, sessions = build_units(vocab, require_graded=False)

    audio = load_audio(a.audio)
    counts = regularise_counts(audio["counts"])
    bars_idx = [i for i, c in enumerate(counts) if c["count"] == 1]
    start = bars_idx[min(a.start_bar, len(bars_idx) - 1)] - 1
    n = min(a.bars * 8 + 1, len(counts) - start)
    sel = counts[start:start + n]
    beat_times = np.array([c["t"] for c in sel])
    n_bars = (len(beat_times) - 1) // 8
    secs = audio.get("sections", [])
    sections = [next((s["label"] for s in secs if s["start"] <= beat_times[b * 8 + 1] < s["end"]), None) for b in range(n_bars)]

    plan = plan_C(d, sessions, n_bars, rng) if a.mode == "C" else plan_E(d, sessions, n_bars, sections, rng, cur_moves, style=a.style)
    mesh = UnitMesh(sessions)
    t_out, track = realise_root_preserving(plan, beat_times, mesh)
    deltas = [0.0] + [float(rng.normal(0, a.jitter_ms / 1000)) for _ in range(a.members - 1)]
    labels = [""] + [f"{u['label']}  {c}/8" for u, _ in plan for c in range(1, 9)]
    out.mkdir(parents=True, exist_ok=True)
    gaps = [g for _, g in plan[1:]]
    names = {k: v.get("name") for k, v in cur_moves.items()}
    routine = {"mode": a.mode, "style": a.style, "audio": Path(a.audio).name, "bars": n_bars, "members": a.members, "seed": a.seed,
               "first_bar": int(sel[1]["bar"]), "unit_counts": 8,
               "t_units": [round(float(beat_times[8 * k] - beat_times[0]), 3) for k in range(len(plan))],
               "units": [{"move": u["move"], "name": names.get(u["move"]) if u["move"] else None,
                          "why": u.get("why"), "lines": u["lines"],
                          "source": {"clip": u["wid"], "member": u["m"] + 1, "bar": u["bar"]},
                          "mirrored": False, "join_gap": round(g, 3)} for u, g in plan],
               "mean_join_gap": round(float(np.mean(gaps)), 3) if gaps else 0.0,
               "max_join_gap": round(float(np.max(gaps)), 3) if gaps else 0.0,
               "distinct_moves": len({u["move"] or (u["wid"], u["bar"]) for u, _ in plan}),
               "contiguous_8counts": len(plan)}
    (out / "routine.json").write_text(json.dumps(routine, ensure_ascii=False, indent=1), encoding="utf-8")
    np.savez_compressed(out / "track.npz", t_out=t_out, track=track, beat_times=beat_times)
    raw = out / "preview_raw.mp4"
    render_mesh(raw, t_out, track, deltas, labels, beat_times, [c["bar"] for c in sel], [c["count"] for c in sel],
                mesh.src.body.faces)
    final = out / "preview.mp4"
    cmd = ["ffmpeg", "-y", "-loglevel", "error", "-i", str(raw)]
    if a.video:
        cmd += ["-ss", f"{beat_times[0]:.3f}", "-i", a.video, "-map", "0:v", "-map", "1:a", "-shortest", "-c:a", "aac"]
    cmd += ["-c:v", "libx264", "-pix_fmt", "yuv420p", "-crf", "23", str(final)]
    subprocess.run(cmd, check=True)
    raw.unlink()
    print(f"mode {a.mode}: {n_bars} bars; mean/max join gap {routine['mean_join_gap']}/{routine['max_join_gap']} torso; "
          f"distinct {routine['distinct_moves']} -> {final}")
    for u, g in plan:
        print(f"  {u['label']:8s} gap {g:.2f}  {u.get('why') or ''}")


if __name__ == "__main__":
    main()
