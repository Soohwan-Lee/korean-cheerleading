"""Synthetic contact sheet of a kc-motion-lib-v1 library: stick figures only (no video pixels, safe to commit)."""

from __future__ import annotations

import cv2
import numpy as np

BONES = [(5, 6), (5, 7), (7, 9), (6, 8), (8, 10), (5, 11), (6, 12), (11, 12), (11, 13), (13, 15), (12, 14), (14, 16), (0, 5), (0, 6)]
CELL = 132
LABEL_W = 190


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


def render(lib: dict, per_move: int = 5, max_moves: int = 40, phrase_rows: int = 8) -> np.ndarray:
    S = lib["stepsPerBeat"]
    holds = [m for m in lib["moves"] if m["kind"] == "hold" and m["snippets"]]
    phrases = sorted((m for m in lib["moves"] if m["kind"] == "phrase" and m["snippets"]), key=lambda m: -len(m["snippets"]))[:phrase_rows]
    rows = (holds + phrases)[:max_moves]
    wmax = LABEL_W + per_move * CELL * 2
    img = np.full((max(1, len(rows)) * CELL, wmax, 3), 255, np.uint8)
    for r, m in enumerate(rows):
        y0 = r * CELL
        cv2.line(img, (0, y0), (wmax, y0), (210, 210, 210), 1)
        cv2.putText(img, m["pose"] or "phrase", (6, y0 + 22), cv2.FONT_HERSHEY_SIMPLEX, 0.5, (0, 0, 0), 1, cv2.LINE_AA)
        sub = m["id"].replace("phrase", "p").replace("-hold", "")
        cv2.putText(img, sub[:26], (6, y0 + 42), cv2.FONT_HERSHEY_SIMPLEX, 0.36, (90, 90, 90), 1, cv2.LINE_AA)
        n_app = sum(1 for s in m["snippets"] if s.get("approved"))
        cv2.putText(img, f"{m['beats']}b  n={len(m['snippets'])}  appr={n_app}", (6, y0 + 62), cv2.FONT_HERSHEY_SIMPLEX, 0.4, (90, 90, 90), 1, cv2.LINE_AA)
        # spread the shown snippets over distinct clips first
        shown, seen = [], set()
        for s in sorted(m["snippets"], key=lambda s: -s["quality"]):
            if s["clipId"] not in seen:
                shown.append(s)
                seen.add(s["clipId"])
        shown += [s for s in sorted(m["snippets"], key=lambda s: -s["quality"]) if s not in shown]
        shown = shown[:per_move]
        x = LABEL_W
        for s in shown:
            kp = np.asarray(s["kp"], float)
            beats = m["beats"]
            cell_w = CELL * min(beats, 2) if beats > 1 else CELL
            frames = [int(round((k + 0.75) * S)) for k in range(beats)] if beats > 1 else [int(round(0.7 * S))]
            frames = [min(f, len(kp) - 1) for f in frames]
            step = cell_w // len(frames)
            for i, f in enumerate(frames):
                draw_figure(img, kp[f], x + step * i + step // 2, y0 + int(CELL * 0.45), CELL * 0.27 * (0.8 if beats > 1 else 1.0), (40, 40, 40))
            cv2.putText(img, f"{s['clipId'][:6]} {s['member']} q{s['quality']:.2f}", (x + 2, y0 + CELL - 6), cv2.FONT_HERSHEY_SIMPLEX, 0.33, (120, 120, 120), 1, cv2.LINE_AA)
            x += cell_w
        # note: cell widths vary with phrase length, so cap by the canvas
    return img[:, : max(LABEL_W + per_move * CELL * 2, 1)]


def write(lib: dict, path, **kw) -> None:
    cv2.imwrite(str(path), render(lib, **kw), [cv2.IMWRITE_PNG_COMPRESSION, 9])
