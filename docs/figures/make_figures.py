"""Paper figures for the KC prototype.

Run from the repo root:
    uv run --no-project --with matplotlib python docs/figures/make_figures.py
    uv run --no-project --with matplotlib python docs/figures/make_figures.py --check-palette

Reads docs/figures/data.json (every value carries its LOG.md source) and writes
docs/figures/figN-<slug>.svg and .png (300 dpi). Before drawing, every quoted source
phrase is checked verbatim against docs/rebuild/LOG.md; a missing quote aborts the run.
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt  # noqa: E402
from matplotlib.patches import FancyArrowPatch, FancyBboxPatch, Rectangle  # noqa: E402

HERE = Path(__file__).resolve().parent
LOG = HERE.parent / "rebuild" / "LOG.md"

# ---- style -----------------------------------------------------------------
GREEN = "#1f9d55"  # reference / correct / after
RED = "#d64545"  # member / error / before
ORANGE = "#c96a00"  # timing
SLATE = "#7b8494"  # unsure / not judged
INK = "#2b2f36"
MUTED = "#6b7280"
AXIS = "#c4c8cf"
TRACK = "#e8eaee"

SINGLE = 3.35  # in, one column
DOUBLE = 7.0  # in, two columns

plt.rcParams.update({
    "font.family": "DejaVu Sans",  # ships with matplotlib: identical rendering everywhere
    "font.size": 7,
    "axes.titlesize": 7.5,
    "axes.labelsize": 7,
    "axes.edgecolor": AXIS,
    "axes.linewidth": 0.6,
    "axes.labelcolor": MUTED,
    "axes.titlecolor": INK,
    "axes.titleweight": "bold",
    "axes.titlelocation": "left",
    "axes.spines.top": False,
    "axes.spines.right": False,
    "xtick.color": MUTED,
    "ytick.color": MUTED,
    "xtick.major.width": 0.6,
    "ytick.major.width": 0.6,
    "xtick.major.size": 2.5,
    "ytick.major.size": 2.5,
    "text.color": INK,
    "figure.facecolor": "white",
    "savefig.facecolor": "white",
    "svg.hashsalt": "kc-figures",
    "svg.fonttype": "path",
})


def save(fig, slug: str) -> None:
    for ext, kw in (("svg", {"metadata": {"Date": None}}), ("png", {"dpi": 300})):
        fig.savefig(HERE / f"{slug}.{ext}", bbox_inches="tight", pad_inches=0.03, **kw)
    plt.close(fig)
    print("wrote", slug)


def fmt(v: float, dec: int | None = None) -> str:
    """Print a value with the decimals LOG writes it with (data.json 'decimals'); no rounding away."""
    if dec is None:
        return f"{int(v):,}" if float(v).is_integer() else f"{v}"
    return f"{v:,.{dec}f}"


# ---- source check ----------------------------------------------------------
def check_sources(data: dict, log_text: str) -> None:
    missing: list[str] = []

    def walk(node):
        if isinstance(node, dict):
            if "quote" in node and node["quote"] not in log_text:
                missing.append(node["quote"])
            if "entry" in node and node["entry"] not in log_text:
                missing.append("[entry] " + node["entry"])
            for v in node.values():
                walk(v)
        elif isinstance(node, list):
            for v in node:
                walk(v)

    walk(data)
    if missing:
        print("Source quotes not found in LOG.md:", *missing, sep="\n  ")
        sys.exit(1)
    print("all source quotes found verbatim in LOG.md")


# ---- F1 system overview ----------------------------------------------------
def fig1(_: dict) -> None:
    fig, ax = plt.subplots(figsize=(DOUBLE, 1.95))
    ax.set_xlim(0, 100)
    ax.set_ylim(0, 30)
    ax.axis("off")

    lanes = [
        (21.0, "Evaluate", [
            ("Rehearsal video", "any monocular clip"),
            ("3D pose & tracking", "each member, each frame"),
            ("8-count sheet", "arm & leg shape per count"),
            ("Feedback photos", "reference arm drawn\nonly when confident"),
        ], GREEN),
        (6.5, "Generate", [
            ("Song", "audio file"),
            ("Beat grid", "bars and counts"),
            ("Phrase-first generation", "from real 4-count phrases"),
            ("3D preview", "+ 8-count sheet"),
        ], GREEN),
    ]
    x0, w, gap, h = 9.0, 20.6, 2.6, 9.4
    for yc, name, boxes, accent in lanes:
        ax.text(0.5, yc, name, ha="left", va="center", fontsize=7.5, fontweight="bold", color=MUTED)
        for i, (title, sub) in enumerate(boxes):
            x = x0 + i * (w + gap)
            last = i == len(boxes) - 1
            ax.add_patch(FancyBboxPatch(
                (x, yc - h / 2), w, h, boxstyle="round,pad=0,rounding_size=1.2",
                linewidth=0.9 if last else 0.6, edgecolor=accent if last else AXIS, facecolor="white"))
            ax.text(x + w / 2, yc + 1.8, title, ha="center", va="center", fontsize=6.6, fontweight="bold",
                    color=accent if last else INK)
            ax.text(x + w / 2, yc - 1.9, sub, ha="center", va="center", fontsize=5.6, color=MUTED,
                    linespacing=1.1)
            if i:
                ax.add_patch(FancyArrowPatch(
                    (x - gap + 0.5, yc), (x - 0.5, yc), arrowstyle="-|>", mutation_scale=7,
                    color=MUTED, lw=0.7))
    save(fig, "fig1-overview")


# ---- F2 selective correction ------------------------------------------------
def fig2(d: dict) -> None:
    v = d["fig2"]["values"]
    n = v["photos"]
    rows = [("Before gating", v["green_before"]), ("After gating", v["green_after"])]
    fig, ax = plt.subplots(figsize=(SINGLE, 1.05))
    ax.axis("off")
    cell, step = 0.82, 1.0
    for r, (label, k) in enumerate(rows):
        y = -r * 1.9
        ax.text(-0.8, y + cell / 2, label, ha="right", va="center", fontsize=7)
        for i in range(n):
            ax.add_patch(Rectangle((i * step, y), cell, cell, lw=0,
                                   color=GREEN if i < k else TRACK))
        ax.text(n * step + 0.5, y + cell / 2, f"{k} / {n}", ha="left", va="center",
                fontsize=7, fontweight="bold", color=GREEN)
    ly = -4.0
    ax.add_patch(Rectangle((0, ly), cell, cell, lw=0, color=GREEN))
    ax.text(1.4, ly + cell / 2, "green reference arm drawn", va="center", fontsize=6.3, color=MUTED)
    ax.add_patch(Rectangle((0, ly - 1.5), cell, cell, lw=0, color=TRACK))
    ax.text(1.4, ly - 1.5 + cell / 2, "member's red arm only", va="center", fontsize=6.3, color=MUTED)
    ax.set_xlim(-9.5, n + 4.5)
    ax.set_ylim(ly - 1.9, 1.2)
    ax.set_aspect("equal")
    save(fig, "fig2-selective-correction")


# ---- F3 2D label check -------------------------------------------------------
def fig3(d: dict) -> None:
    v = d["fig3"]["values"]
    rows = [
        ("Straight-arm sheet labels\n(5 clips)", v["labels_contradict"], v["labels_checked"],
         f"{v['labels_contradict_pct']} %  ({v['labels_contradict']} / {v['labels_checked']:,})"),
        ("Off cells: member's\nown label", v["off_cells_own_label_contradicts"], v["off_cells_checkable"],
         f"{v['off_cells_own_label_contradicts']} / {v['off_cells_checkable']}"),
    ]
    fig, ax = plt.subplots(figsize=(SINGLE, 1.15))
    ax.axis("off")
    for r, (label, k, n, txt) in enumerate(rows):
        y = -r
        ax.text(-0.03, y, label, ha="right", va="center", fontsize=6.6, linespacing=1.1)
        ax.add_patch(Rectangle((0, y - 0.17), 1, 0.34, lw=0, color=TRACK))
        ax.add_patch(Rectangle((0, y - 0.17), k / n, 0.34, lw=0, color=RED))
        ax.text(1.0, y + 0.3, txt, ha="right", va="bottom", fontsize=6.6, color=RED, fontweight="bold")
    ax.text(0, -1.68, "red: label contradicts the 2D keypoints at the\ncount instant (angle off by > 67.5\u00b0)",
            fontsize=5.8, color=MUTED, va="center", linespacing=1.15)
    ax.set_xlim(-0.55, 1.02)
    ax.set_ylim(-1.95, 0.75)
    save(fig, "fig3-label-check")


# ---- F4 generator realism ----------------------------------------------------
def fig4(d: dict) -> None:
    f = d["fig4"]
    rows = ["Real squads", "Old generator", "Phrase-first"]
    styles = [  # (marker, facecolor, edgecolor, size)
        ("D", INK, INK, 18),
        ("o", "white", RED, 22),
        ("o", GREEN, GREEN, 22),
    ]
    fig, axes = plt.subplots(2, 3, figsize=(DOUBLE, 2.55), sharey=True)
    for ax, m in zip(axes.flat, f["metrics"]):
        vals = m["values"]
        hi = max(vals + [m["phrase_20seeds"] or 0]) * 1.32
        for r, (val, (mk, fc, ec, s)) in enumerate(zip(vals, styles)):
            y = -r
            ax.plot([0, hi], [y, y], color=TRACK, lw=0.6, zorder=0)
            ax.scatter([val], [y], marker=mk, s=s, facecolor=fc, edgecolor=ec, lw=1.0, zorder=3)
            left = r == 2 and m["phrase_20seeds"] is not None and m["phrase_20seeds"] > val
            ax.text(val + hi * (-0.035 if left else 0.035), y + 0.06, fmt(val, m["decimals"]), va="center",
                    ha="right" if left else "left", fontsize=6.3, color=ec if r else INK)
        if m["phrase_20seeds"] is not None:
            p = m["phrase_20seeds"]
            ax.scatter([p], [-2], marker="o", s=22, facecolor="none", edgecolor=GREEN, lw=0.8,
                       linestyle=(0, (1.5, 1.2)), zorder=2)
            ax.text(p, -2.42, f"20 seeds: {fmt(p, m['decimals'])}", ha="center", va="top", fontsize=5.4, color=GREEN)
        ax.axvline(vals[0], color=INK, lw=0.5, ls=(0, (2, 2)), alpha=0.5, zorder=1)
        ax.set_title(m["label"], fontsize=6.8, pad=3)
        ax.set_xlim(0, hi)
        ax.set_ylim(-2.75, 0.55)
        ax.spines["left"].set_visible(False)
        ax.tick_params(axis="y", length=0)
        ax.tick_params(axis="x", labelsize=5.8)
        ax.locator_params(axis="x", nbins=4)
    for ax in axes[:, 0]:
        ax.set_yticks([0, -1, -2], rows)
        for t, c in zip(ax.get_yticklabels(), (INK, RED, GREEN)):
            t.set_color(c)
            t.set_fontsize(6.6)
    fig.tight_layout(w_pad=1.2, h_pad=1.0)
    save(fig, "fig4-generator-realism")


# ---- F5 generator fixes before -> after ------------------------------------
def fig5(d: dict) -> None:
    panels = d["fig5"]["panels"]
    fig, axes = plt.subplots(1, 6, figsize=(DOUBLE, 1.75))
    for ax, p in zip(axes, panels):
        b, a = p["before"], p["after"]
        top = p["of"] * 1.12 if p.get("of") else b * 1.25
        if p.get("of"):
            ax.axhline(p["of"], color=AXIS, lw=0.6, ls=(0, (2, 2)))
            ax.text(0.5, p["of"] * 1.03, f"of {p['of']} joins", fontsize=5.4, color=MUTED, va="bottom", ha="center")
        ax.plot([0, 1], [b, a], color=AXIS, lw=1.0, zorder=1)
        ax.scatter([0], [b], s=24, facecolor="white", edgecolor=RED, lw=1.1, zorder=3)
        ax.scatter([1], [a], s=24, facecolor=GREEN, edgecolor=GREEN, lw=1.1, zorder=3)
        u = p["unit"]
        ax.text(-0.14, b, f"{fmt(b, p['decimals'])}{u}", ha="right", va="center", fontsize=6.6, color=RED, fontweight="bold")
        ax.text(1.14, a, f"{fmt(a, p['decimals'])}{u}", ha="left", va="center", fontsize=6.6, color=GREEN, fontweight="bold")
        ax.set_xlim(-0.75, 1.75)
        ax.set_ylim(0, top)
        ax.set_xticks([0, 1], ["before", "after"])
        ax.tick_params(axis="x", length=0, labelsize=6.2)
        ax.set_yticks([])
        ax.spines["left"].set_visible(False)
        ax.set_title(p["label"], fontsize=6.2, pad=4, loc="center", linespacing=1.1)
        ax.text(0.5, -0.30, p["note"], transform=ax.transAxes, ha="center", va="top", fontsize=5.6,
                color=MUTED)
    fig.tight_layout(w_pad=1.0)
    save(fig, "fig5-generator-fixes")


# ---- F6 arm grading leniency + AI checks -----------------------------------
def fig6(d: dict) -> None:
    f = d["fig6"]
    fig, (a1, a2, a3) = plt.subplots(1, 3, figsize=(DOUBLE, 2.25),
                                     gridspec_kw={"width_ratios": [1.25, 1.0, 1.45]})
    # (a) pooled off / unsure by stage
    xs = range(len(f["stages"]))
    a1.bar(xs, f["pooled_off"], width=0.6, color=RED, lw=0)
    a1.bar(xs, f["pooled_unsure"], bottom=f["pooled_off"], width=0.6, color=SLATE, lw=0, alpha=0.55)
    for x, o, u in zip(xs, f["pooled_off"], f["pooled_unsure"]):
        a1.text(x, o / 2, f"{o:,}", ha="center", va="center", fontsize=6.2, color="white", fontweight="bold")
        if u:
            a1.text(x, o + u / 2, f"{u:,}", ha="center", va="center", fontsize=6.0, color=INK)
    a1.set_xticks(list(xs), f["stages"], fontsize=5.6)
    a1.tick_params(axis="x", length=0)
    a1.set_ylabel("arm cells (5 windows)")
    a1.set_ylim(0, 2600)
    a1.tick_params(axis="y", labelsize=5.8)
    a1.set_title("a  Off (red) and unsure (grey)", fontsize=6.8)
    # (b) per clip
    pc = f["per_clip_off"]
    clips = [k for k in pc if k != "stages"]
    for c in clips:
        a2.plot(range(3), pc[c], color=RED, lw=0.8, alpha=0.75, marker="o", ms=2.4, mfc=RED, mec=RED)
    ends = sorted(((pc[c][-1], c) for c in clips))
    placed: list[float] = []
    for v, c in ends:
        y = max([v] + [p + 42 for p in placed[-1:]])
        placed.append(y)
        a2.text(2.12, y, c, fontsize=5.6, va="center", color=MUTED)
    a2.set_xticks(range(3), pc["stages"], fontsize=5.6)
    a2.tick_params(axis="x", length=0)
    a2.tick_params(axis="y", labelsize=5.8)
    a2.set_xlim(-0.25, 2.75)
    a2.set_ylim(0, 800)
    a2.set_title("b  Off cells per clip", fontsize=6.8)
    # (c) AI agreement
    checks = f["ai_checks"]
    a3.axis("off")
    a3.set_xlim(0, 1)
    a3.set_ylim(-len(checks) + 0.35, 0.95)
    for r, ch in enumerate(checks):
        y = -r
        a3.text(0, y + 0.3, ch["label"], fontsize=6.0, va="center")
        a3.add_patch(Rectangle((0, y - 0.12), 0.78, 0.2, lw=0, color=TRACK))
        a3.add_patch(Rectangle((0, y - 0.12), 0.78 * ch["agree"] / ch["n"], 0.2, lw=0, color=GREEN))
        a3.text(0.81, y - 0.02, f"{ch['agree']} / {ch['n']}", fontsize=6.4, va="center", fontweight="bold",
                color=GREEN)
        a3.text(0.81, y - 0.3, ch["judge"], fontsize=5.0, va="center", color=MUTED)
    a3.set_title("c  AI judge agrees with the grade", fontsize=6.8, loc="left")
    fig.tight_layout(w_pad=1.6)
    save(fig, "fig6-arm-grading")


# ---- F7 pose models ---------------------------------------------------------
def fig7(d: dict) -> None:
    models = d["fig7"]["models"]
    fig, ax = plt.subplots(figsize=(SINGLE, 1.75))
    for r, m in enumerate(models):
        y = -r
        best = r == 0
        c = INK if best else "#9aa0aa"
        ax.plot([m["blinks"], m["swaps"]], [y, y], color=TRACK, lw=1.6, zorder=1, solid_capstyle="round")
        ax.scatter([m["swaps"]], [y], s=20, color=c, zorder=3)
        ax.scatter([m["blinks"]], [y], s=20, facecolor="white", edgecolor=c, lw=1.0, zorder=3)
        ax.text(m["swaps"] + 2.2, y, fmt(m["swaps"], m["decimals"]), va="center", fontsize=5.8, color=c,
                fontweight="bold" if best else "normal")
    ax.set_yticks([-r for r in range(len(models))], [m["name"] for m in models], fontsize=6.3)
    ax.get_yticklabels()[0].set_fontweight("bold")
    ax.get_yticklabels()[0].set_color(INK)
    ax.tick_params(axis="y", length=0)
    ax.spines["left"].set_visible(False)
    ax.set_xlim(0, 85)
    ax.set_ylim(-len(models) + 0.4, 1.15)
    ax.tick_params(axis="x", labelsize=5.8)
    ax.set_xlabel("events per 1,000 person-frames (lower is steadier)", fontsize=6.2)
    ax.scatter([28], [0.75], s=16, color=INK)
    ax.text(30, 0.75, "left/right swaps", fontsize=5.8, va="center", color=MUTED)
    ax.scatter([57], [0.75], s=16, facecolor="white", edgecolor=INK, lw=1.0)
    ax.text(59, 0.75, "front/back blinks", fontsize=5.8, va="center", color=MUTED)
    save(fig, "fig7-pose-models")


def must_quote(quote: str, *parts: str) -> None:
    """Second guard: every plotted value must also appear inside its own quoted LOG phrase."""
    for p in parts:
        if p not in quote:
            sys.exit(f"value {p!r} not found in its quote: {quote!r}")


# ---- F8 formation verdicts -------------------------------------------------
UNKNOWN = "#c9ced6"
ASYM = "#4a5361"


def fig8(d: dict) -> None:
    f = d["fig8"]
    cats = f["categories"]
    colors = [GREEN, RED, ASYM, UNKNOWN]
    clips = f["clips"]
    fig, ax = plt.subplots(figsize=(DOUBLE, 2.35))
    h = 0.3
    for i, c in enumerate(clips):
        must_quote(c["quote"], "/".join(map(str, c["before"])) + " -> " + "/".join(map(str, c["after"])))
        base = -i * 1.05
        for j, (tag, vals) in enumerate((("before", c["before"]), ("after", c["after"]))):
            y = base + (0.19 if j == 0 else -0.19)
            x = 0
            for v, col, cat in zip(vals, colors, cats):
                if v:
                    ax.add_patch(Rectangle((x, y - h / 2), v, h, lw=0.6, edgecolor="white", facecolor=col,
                                           hatch="////" if cat == "unknown" else None))
                    if v >= 2:
                        ax.text(x + v / 2, y, str(v), ha="center", va="center", fontsize=5.6,
                                color=INK if cat == "unknown" else "white", fontweight="bold")
                x += v
            ax.text(-0.8, y, tag, ha="right", va="center", fontsize=5.6, color=MUTED)
        ax.text(-9.6, base, c["clip"], ha="left", va="center", fontsize=6.8, fontweight="bold")
        ax.text(sum(c["after"]) + 0.8, base, f"{c['kneel_bars']} kneel bars", ha="left", va="center",
                fontsize=5.6, color=MUTED)
    # direct legend
    lx = 0
    for cat, col in zip(cats, colors):
        ax.add_patch(Rectangle((lx, 0.62), 1.3, 0.22, lw=0, facecolor=col, edgecolor="white",
                               hatch="////" if cat == "unknown" else None))
        ax.text(lx + 1.8, 0.73, cat, va="center", fontsize=6.0, color=MUTED)
        lx += 10.5
    ax.text(lx + 1, 0.73, f"standing (non-kneel) bars unchanged: {f['non_kneel_unchanged']}", va="center",
            fontsize=6.0, color=MUTED)
    ax.set_xlim(-9.8, 52)
    ax.set_ylim(-len(clips) * 1.05 + 0.55, 1.0)
    ax.set_xlabel("formation bars", fontsize=6.2)
    ax.spines["left"].set_visible(False)
    ax.set_yticks([])
    ax.set_xticks([0, 10, 20, 30, 40])
    ax.tick_params(axis="x", labelsize=5.8)
    ax.spines["bottom"].set_bounds(0, 40)
    save(fig, "fig8-formation-verdicts")


# ---- F9 generated travel arm clashes -----------------------------------------
def fig9(d: dict) -> None:
    panels = d["fig9"]["panels"]
    fig, axes = plt.subplots(1, 2, figsize=(DOUBLE, 1.75), sharey=True)
    for ax, p in zip(axes, panels):
        rows = p["rows"]
        for r, row in enumerate(rows):
            b, a, dec = row["before"], row["after"], row["decimals"]
            must_quote(row["quote"], f"{b:.{dec}f} % -> {a:.{dec}f} %")
            y = -r - (0.35 if "in place" in row["label"] else 0)
            ax.plot([0, 30], [y, y], color=TRACK, lw=0.6, zorder=0)
            ax.annotate("", xy=(a, y), xytext=(b, y),
                        arrowprops=dict(arrowstyle="-|>", color=AXIS, lw=0.9, shrinkA=3.5, shrinkB=3.5,
                                        mutation_scale=6))
            ax.scatter([b], [y], s=22, facecolor="white", edgecolor=RED, lw=1.1, zorder=3)
            ax.scatter([a], [y], s=22, color=GREEN, zorder=3)
            ax.text(34.0, y, f"{b:.{dec}f}", ha="right", va="center", fontsize=6.0, color=RED, fontweight="bold",
                    transform=ax.transData)
            ax.text(34.5, y, "\u2192", ha="left", va="center", fontsize=6.0, color=MUTED)
            ax.text(41.5, y, f"{a:.{dec}f} %", ha="right", va="center", fontsize=6.0, color=GREEN,
                    fontweight="bold")
        ax.set_title(p["name"], fontsize=6.8)
        ax.set_xlim(-1.2, 42)
        ax.spines["bottom"].set_bounds(0, 30)
        ax.set_xticks([0, 10, 20, 30])
        ax.tick_params(axis="x", labelsize=5.8)
        ax.set_xlabel("frames with an arm clash (%)", fontsize=6.2)
        ax.spines["left"].set_visible(False)
        ax.tick_params(axis="y", length=0)
    ys = [-r - (0.35 if "in place" in row["label"] else 0) for r, row in enumerate(panels[0]["rows"])]
    axes[0].set_yticks(ys, [row["label"] for row in panels[0]["rows"]], fontsize=6.3)
    axes[0].get_yticklabels()[-1].set_color(MUTED)
    axes[0].set_ylim(min(ys) - 0.55, 0.55)
    fig.tight_layout(w_pad=2.0)
    save(fig, "fig9-travel-arm-clash")


# ---- F10 waves ----------------------------------------------------------------
def fig10(d: dict) -> None:
    f = d["fig10"]
    fig, (a1, a2, a3) = plt.subplots(1, 3, figsize=(DOUBLE, 1.6), gridspec_kw={"width_ratios": [1, 1, 1.35]})
    # (a, b) schematic: 4 members x 8 counts; which count each member hits the move
    for ax, title, hits in ((a1, "a  Unison (schematic)", [5, 5, 5, 5]), (a2, "b  Wave (schematic)", [3, 4, 5, 6])):
        for m in range(4):
            for c in range(1, 9):
                ax.scatter([c], [-m], s=14, color=TRACK, lw=0, zorder=1)
            ax.scatter([hits[m]], [-m], s=34, color=INK, zorder=3)
        if hits[0] != hits[-1]:
            ax.annotate("", xy=(hits[-1] + 0.15, -3.15), xytext=(hits[0] - 0.15, 0.15),
                        arrowprops=dict(arrowstyle="-|>", color=SLATE, lw=0.8, mutation_scale=6, ls=(0, (2, 1.5))))
        ax.set_xlim(0.4, 8.6)
        ax.set_ylim(-3.6, 0.6)
        ax.set_xticks(range(1, 9))
        ax.set_yticks([0, -1, -2, -3], ["1", "2", "3", "4"])
        ax.tick_params(labelsize=5.6, length=0)
        ax.set_xlabel("count", fontsize=5.8)
        ax.set_ylabel("member (left \u2192 right)", fontsize=5.6)
        ax.spines["left"].set_visible(False)
        ax.spines["bottom"].set_visible(False)
        ax.set_title(title, fontsize=6.8)
    # (c) arm off cells in the wave bar, before -> after
    for r, c in enumerate(f["clips"]):
        b, a = c["arm_before"], c["arm_after"]
        must_quote(c["quote"], f"{b} \u2192 {a}")
        y = -r
        a3.plot([0, 25], [y, y], color=TRACK, lw=0.6, zorder=0)
        a3.annotate("", xy=(a, y), xytext=(b, y),
                    arrowprops=dict(arrowstyle="-|>", color=AXIS, lw=0.9, shrinkA=3.5, shrinkB=3.5, mutation_scale=6))
        a3.scatter([b], [y], s=22, facecolor="white", edgecolor=RED, lw=1.1, zorder=3)
        a3.scatter([a], [y], s=22, color=SLATE, zorder=3)
        a3.text(b + 0.9, y, str(b), va="center", fontsize=6.0, color=RED, fontweight="bold")
    a3.text(0.6, 0.55, "0 = bar not graded as unison", fontsize=5.6, color=SLATE, va="center")
    a3.set_yticks([-r for r in range(len(f["clips"]))], [c["label"] for c in f["clips"]], fontsize=6.2)
    a3.tick_params(axis="y", length=0)
    a3.spines["left"].set_visible(False)
    a3.set_xlim(-1.0, 26)
    a3.set_ylim(-len(f["clips"]) + 0.5, 0.85)
    a3.set_xticks([0, 10, 20])
    a3.tick_params(axis="x", labelsize=5.8)
    a3.set_xlabel("arm cells graded off in the wave bar", fontsize=6.0)
    a3.set_title("c  Wave bars, before \u2192 after", fontsize=6.8)
    fig.tight_layout(w_pad=1.6)
    save(fig, "fig10-waves")


# ---- colour-blind check -------------------------------------------------------
def check_palette() -> None:
    """Simulate protan/deutan/tritan (Machado et al. 2009, severity 1) and print CIELAB L* and
    the pairwise colour difference (CIE76) of the four semantic colours."""
    mats = {
        "normal": [[1, 0, 0], [0, 1, 0], [0, 0, 1]],
        "protan": [[0.152286, 1.052583, -0.204868], [0.114503, 0.786281, 0.099216], [-0.003882, -0.048116, 1.051998]],
        "deutan": [[0.367322, 0.860646, -0.227968], [0.280085, 0.672501, 0.047413], [-0.011820, 0.042940, 0.968881]],
        "tritan": [[1.255528, -0.076749, -0.178779], [-0.078411, 0.930809, 0.147602], [0.004733, 0.691367, 0.303900]],
    }
    cols = {"green": GREEN, "red": RED, "orange": ORANGE, "slate": SLATE}

    def lin(c):
        return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4

    def lab(rgb):
        r, g, b = rgb
        X = 0.4124 * r + 0.3576 * g + 0.1805 * b
        Y = 0.2126 * r + 0.7152 * g + 0.0722 * b
        Z = 0.0193 * r + 0.1192 * g + 0.9505 * b

        def fn(t):
            return t ** (1 / 3) if t > 0.008856 else 7.787 * t + 16 / 116

        fx, fy, fz = fn(X / 0.95047), fn(Y), fn(Z / 1.08883)
        return 116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)

    for name, M in mats.items():
        labs = {}
        for k, h in cols.items():
            rgb = [lin(int(h[i:i + 2], 16) / 255) for i in (1, 3, 5)]
            sim = [max(0.0, min(1.0, sum(M[r][c] * rgb[c] for c in range(3)))) for r in range(3)]
            labs[k] = lab(sim)
        Ls = ", ".join(f"{k} L*={v[0]:.0f}" for k, v in labs.items())
        keys = list(labs)
        pairs = []
        for i in range(len(keys)):
            for j in range(i + 1, len(keys)):
                a, b = labs[keys[i]], labs[keys[j]]
                de = sum((x - y) ** 2 for x, y in zip(a, b)) ** 0.5
                pairs.append(f"{keys[i]}-{keys[j]} dE={de:.0f}")
        print(f"{name:7s} {Ls}\n        {'; '.join(pairs)}")


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--check-palette", action="store_true")
    args = ap.parse_args()
    if args.check_palette:
        check_palette()
        return
    data = json.loads((HERE / "data.json").read_text(encoding="utf-8"))
    check_sources(data, LOG.read_text(encoding="utf-8"))
    for fn in (fig1, fig2, fig3, fig4, fig5, fig6, fig7, fig8, fig9, fig10):
        fn(data)


if __name__ == "__main__":
    main()
