# `apps/studio-web`

Unified Next.js + TypeScript + Three.js interactive web workspace integrating **Track A (`KC-Eval`)** video coaching and **Track B (`KC-Gen`)** 5-track choreography co-creation.

## Multi-bar prototype (current)

Run `npm ci` and `npm run serve` at the repository root, then open
`http://127.0.0.1:4173/`. The Korean-language workspace supports:

- **Presets & multi-bar generation:** Load `ELKA 5인 정면`, `파도·2열 대형`, or `입문 4인 루틴` presets (or specify custom BPM, difficulty, bar count, seed, and members) to build multi-bar choreographies with set-phrases, Chorus motif locking, and formation transitions.
- **Live dual-view stage preview & metronome:** Play back count by count with Web Audio metronome ticks, audience-view articulated stick-figure skeletons (with depth scaling and ghost target overlays), and a top-down 8m × 4m formation minimap showing transition paths and collision alerts.
- **5-track per-bar editor & locks:** Switch bars along the timeline, edit pattern (`unison`, `mirror`, `alternating`, `level`, `canon` with wave direction), formation (`line`, `v-shape`, `two-rows`, `diagonal`, `diamond`), and transition counts, lock upper/lower counts, audit feasibility, and export a multi-bar Korean Markdown sheet.
- **Beyond-SyncUp coaching & retry comparison:** Inspect synthetic scenarios or enter manual cell observations (pose, timing offset, confidence, occlusion/ID-switch abstention, and leader intent overrides), read wave 3-factor diagnoses and drill cards, snapshot Attempt 1 vs Attempt 2 changes, and save/load `v2` sessions (with backward-compatible `v1` import) alongside local video playback.

## Planned Views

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
