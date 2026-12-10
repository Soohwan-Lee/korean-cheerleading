# `apps/studio-web`

Unified Next.js + TypeScript + Three.js interactive web workspace integrating **Track A (`KC-Eval`)** video coaching and **Track B (`KC-Gen`)** 5-track choreography co-creation.

> **Status:** Scaffolding only (no implementation code committed yet).

## Core Views

### 1. Practice Coaching Workspace (`KC-Eval`)
- **Synced 4-Panel Layout:** Monocular video player + **Top-Down Formation Minimap** + **8-Count Sync Strip** + **Grounded Drill Cards**.
- **Visual Comparators:** Ideal (`45°` High-V) / team-mean ghost skeleton overlay and side-by-side `Mirror-LR` left-right pair comparison.
- **Role Graph Editor:** Quick 8-count assignment or confirmation of `Unison`, `Mirror-LR`, `Canon`, and `Level` rules.

### 2. Choreography Co-Creation Studio (`KC-Gen`)
- **5-Track Orthogonal Timeline:** `Music Structure` / `Formation & Path` / `Symmetry Rule` / `Upper-Body Pose` / `Lower-Body Loop`.
- **Track-Lock & Partial Regeneration:** Lock preferred layers (e.g., footwork + formation) while regenerating or swapping upper-body phrases for selected bars.
- **3D Squad Simulator (`Three.js / React Three Fiber`):** Real-time rigged multi-dancer preview with **Audience POV**, **Top-Down Formation**, and **Mirror Practice POV**.
- **Club Export & Eval Handoff:** One-click printable **8-count 동작표** (Markdown/PDF) and export to `KC-Eval` as a practice reference.

## Planned Structure

```text
apps/studio-web/
├── README.md
├── app/              # / (overview), /eval (coaching studio), /gen (co-creation studio)
└── components/       # Timeline strips, 3D squad stage, formation minimap, drill cards
```
