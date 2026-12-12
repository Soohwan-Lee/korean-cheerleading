"""Synthetic contact sheets of a kc-motion-lib-v1 library: stick figures only (no video pixels, safe to commit).

`write` = holds per pose move + one row per lower-body class; `write_phrases` = beat-by-beat strips of the mined 8-/4-count phrases.
Labels are ASCII (OpenCV's built-in font has no Hangul): pose ids, not the Korean names.
"""

from __future__ import annotations

import cv2
import numpy as np

BONES = [(5, 6), (5, 7), (7, 9), (6, 8), (8, 10), (5, 11), (6, 12), (11, 12), (11, 13), (13, 15), (12, 14), (14, 16), (0, 5), (0, 6)]
CELL = 132
LABEL_W = 190
FONT = cv2.FONT_HERSHEY_SIMPLEX
LEG_ORDER = ("stand", "step-L", "step-R", "wide", "kneel", "crouch", "lift-L", "lift-R", "None")


def draw_figure(canvas: np.ndarray, kp: np.ndarray, ox: int, oy: int, scale: float, color) -> None:
    """kp: (17,3) normalised (hip root, y up, torso 1). (ox, oy) = pixel of the hip root."""
    def px(j):
        return int(ox + kp[j, 0] * scale), int(oy - kp[j, 1] * scale)
    for a, b in BONES:
        if min(kp[a, 2], kp[b, 2]) < 0.05:
            continue
        cv2.line(canvas, px(a), px(b), color, 2, cv2.LINE_AA)
    cv2.circle(canvas, px(0), 4, color, -1, cv2.LINE_AA)
    for j in (9, 10):
        cv2.circle(canvas, px(j), 3, (60, 60, 230), -1, cv2.LINE_AA)


def _spread(snips: list[dict], k: int) -> list[dict]:
    """Best snippets, one per (clip, member) first so a row is not four consecutive beats of one dancer."""
    ranked = sorted(snips, key=lambda s: -s["quality"])
    shown, seen = [], set()
    for s in ranked:
        key = (s["clipId"], s["member"])
        if key not in seen:
            shown.append(s)
            seen.add(key)
    shown += [s for s in ranked if s not in shown]
    return shown[:k]


def _hold_frame(kp: np.ndarray, S: int, beat: int = 0) -> np.ndarray:
    return kp[min(int(round((beat + 0.7) * S)), len(kp) - 1)]


def _cap(img, text, x, y, size=0.33, col=(120, 120, 120)):
    cv2.putText(img, text, (x, y), FONT, size, col, 1, cv2.LINE_AA)


def render(lib: dict, per_move: int = 5, legs_per_class: int = 8, max_moves: int = 40) -> np.ndarray:
    """Pose-hold rows (one per hold move with a pose) followed by one row per lower-body class."""
    S = lib["stepsPerBeat"]
    holds = [m for m in lib["moves"] if m["kind"] == "hold" and m["pose"] and m["snippets"]][:max_moves]
    ones = [(m, s) for m in lib["moves"] if m["beats"] == 1 for s in m["snippets"]]
    width = LABEL_W + max(per_move, legs_per_class) * CELL
    rows: list[tuple[str, str, list[dict]]] = []
    for m in holds:
        rows.append((m["pose"], f"{m['id']}  n={len(m['snippets'])} appr={sum(1 for s in m['snippets'] if s.get('approved'))}", _spread(m["snippets"], per_move)))
    for leg in LEG_ORDER:
        sn = [s for _, s in ones if str(s.get("legs")) == leg]
        if sn:
            rows.append((f"legs: {leg}" if leg != "None" else "legs: unknown", f"{len(sn)} one-beat snippets", _spread(sn, legs_per_class)))
    img = np.full((max(1, len(rows)) * CELL, width, 3), 255, np.uint8)
    for r, (title, sub, shown) in enumerate(rows):
        y0 = r * CELL
        cv2.line(img, (0, y0), (width, y0), (210, 210, 210), 1)
        cv2.putText(img, title, (6, y0 + 22), FONT, 0.5, (0, 0, 0), 1, cv2.LINE_AA)
        _cap(img, sub[:34], 6, y0 + 42, 0.36, (90, 90, 90))
        for i, s in enumerate(shown):
            kp = np.asarray(s["kp"], float)
            draw_figure(img, _hold_frame(kp, S), LABEL_W + i * CELL + CELL // 2, y0 + int(CELL * 0.45), CELL * 0.27, (40, 40, 40))
            _cap(img, f"{s['clipId'][:6]} {s['member']} q{s['quality']:.2f}", LABEL_W + i * CELL + 2, y0 + CELL - 6)
    return img


def render_phrases(lib: dict, n8: int = 10, n4: int = 6, variants: int = 1) -> np.ndarray:
    """One strip per mined phrase: a frame per count (the held part of each beat). Pose id above each figure."""
    S = lib["stepsPerBeat"]
    def top(beats: int, k: int) -> list[dict]:
        ms = [m for m in lib["moves"] if m["kind"].startswith("phrase") and m["beats"] == beats and m["snippets"] and m["snippets"][0].get("changes") is not None]
        ms.sort(key=lambda m: (-min(m["snippets"][0].get("agree", 0), 3), -min(m["snippets"][0]["changes"], 6), -m["snippets"][0]["quality"]))
        return ms[:k]
    rows = [(m, s) for beats, k in ((8, n8), (4, n4)) for m in top(beats, k) for s in m["snippets"][:variants]]
    cw = 100
    width = LABEL_W + 8 * cw
    img = np.full((max(1, len(rows)) * 150, width, 3), 255, np.uint8)
    for r, (m, s) in enumerate(rows):
        y0 = r * 150
        cv2.line(img, (0, y0), (width, y0), (210, 210, 210), 1)
        _cap(img, f"{m['beats']}-count  changes={s['changes']}", 6, y0 + 22, 0.45, (0, 0, 0))
        _cap(img, f"{s['clipId'][:8]} {s['member']} q{s['quality']:.2f}", 6, y0 + 40, 0.36, (90, 90, 90))
        _cap(img, f"agree {s.get('agree', '?')}  weak {s.get('weakBeats', [])}", 6, y0 + 56, 0.36, (90, 90, 90))
        _cap(img, f"legs {s.get('legs')}", 6, y0 + 72, 0.36, (90, 90, 90))
        kp = np.asarray(s["kp"], float)
        for k in range(m["beats"]):
            ox = LABEL_W + k * cw + cw // 2
            weak = k in s.get("weakBeats", [])
            draw_figure(img, _hold_frame(kp, S, k), ox, y0 + 80, cw * 0.27, (150, 150, 150) if weak else (40, 40, 40))
            lab = (s.get("labels") or [None] * m["beats"])[k]
            leg = (s.get("legsByBeat") or [None] * m["beats"])[k]
            _cap(img, f"{k + 1} {lab or '-'}"[:14], LABEL_W + k * cw + 2, y0 + 12, 0.33, (60, 60, 60))
            if leg not in (None, "stand"):
                _cap(img, leg, LABEL_W + k * cw + 2, y0 + 146, 0.33, (40, 40, 200))
    return img


def write(lib: dict, path, **kw) -> None:
    cv2.imwrite(str(path), render(lib, **kw), [cv2.IMWRITE_PNG_COMPRESSION, 9])


def write_phrases(lib: dict, path, **kw) -> None:
    cv2.imwrite(str(path), render_phrases(lib, **kw), [cv2.IMWRITE_PNG_COMPRESSION, 9])
