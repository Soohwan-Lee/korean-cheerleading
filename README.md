<div align="center">

<img src="docs/mark.svg" alt="Korean Cheerleading Studio mark" width="72" height="72">

# Korean Cheerleading Studio (`KC-Eval` · `KC-Gen`)

**Draft multi-bar cheerleading routines with formations, waves, and motif locks, then evaluate observations with uncertainty abstention and leader intent overrides.**

[![Status](https://img.shields.io/badge/status-multi--bar%20prototype-black)](#research-boundaries--status)
[![Tracks](https://img.shields.io/badge/tracks-KC--Eval%20%2B%20KC--Gen-black)](#two-integrated-tracks)
[![Target](https://img.shields.io/badge/target-UIST%20%2F%20CHI-black)](#research-positioning--2026-foundations)
[![License](https://img.shields.io/badge/license-MIT-black)](LICENSE)

<img src="docs/architecture.svg" alt="Closed-loop dual-track architecture connecting Shared Cheerleading Domain Ontology, Track A (KC-Eval) any-video coaching, and Track B (KC-Gen) 3-stage neuro-symbolic choreography generation" width="940">

<sub>Closed-loop research &amp; practice architecture for Korean university cheerleading squads: <strong>Create</strong> (<code>KC-Gen</code>) &rarr; <strong>Teach</strong> (8-count club sheet) &rarr; <strong>Practice &amp; Coach</strong> (<code>KC-Eval</code>).</sub>

</div>

---

Korean university cheerleading (응원단) is neither Western acrobatic stunt cheerleading nor free-form contemporary dance. It is a **geometrically crisp, role-synchronized group dance** where formations govern left-right mirroring, front-back level splits, and 45°/90° upper-body holds—built from a **factorized compositional grammar** of 3–4 cyclic lower-body footwork loops, canonical upper-body poses, and sharp snap transitions.

This dual-mission repository supports:
1. **Practical Club Tools:** Helping Korean university cheerleading juniors self-diagnose rehearsal or stage videos without constant senior supervision, and helping choreographers rapidly draft, edit, and share teachable 8-count routines.
2. **HCI &amp; Applied AI Research (UIST / CHI):** Bridging computer vision, music information retrieval, and human-AI co-creation around domain-structured group movement.

---

## Run the local prototype

Use Node.js 22.18 or newer. From the repository root run

```sh
npm ci
npm test
npm run typecheck
npm run build
npm run serve
```

Open [KC Studio](http://127.0.0.1:4173). Choose a preset (`ELKA 5인 정면`, `파도·2열 대형`, or `입문 4인 루틴`) or enter custom squad settings to generate a multi-bar routine. Use the transport controls for live audience-view skeleton preview, Web Audio metronome, and top-down 8m × 4m formation minimap playback. Lock individual upper/lower counts, pattern, formation, or Chorus motif sync before regenerating a bar, and export the full Korean Markdown sheet.

In the coaching panel, try the labeled synthetic scenarios (global wave delay + occlusion abstention, and post-correction retry diff) or enter manual observations (pose, signed ms offset, confidence, occlusion/ID-switch abstention, and leader intent overrides). The current browser workflow operates on rule/set-phrase generation and manual or synthetic observations; automatic end-to-end video scoring and audio beat/structure extraction remain offline research work.

The separate [offline video diagnostic](services/cv-extractor/README.md) samples
eight frames at a supplied tempo and reports visible arm directions. It does
not identify members or feed the practice scores. Keep models, reports,
recordings and rehearsal exports outside the checkout.

## Two Integrated Tracks

The diagram and track descriptions below describe the research roadmap. The
current browser workflow uses a rule-based generator and manual observations.

### Track A · `KC-Eval` (Any-Video Synchronization &amp; Formation Coaching)

Designed to ingest **any monocular video**—practice-room smartphones, angled stage camcorders, handheld recordings, or online performance clips—without locking clubs into fixed tripod setups.

| Pipeline Stage | Technical Approach | Why Prior Systems Fall Short |
|---|---|---|
| **Audio &amp; Beat Grid** | `Beat This!` + `All-In-One` | Aligns rehearsal or noisy crowd recordings directly to **8-count cheerleading bars** and functional sections (`Verse`, `Chorus`, `Bridge`) |
| **2-Tier Pose &amp; Floor Recovery** | **Tier A:** `Multi-HMR` / `GVHMR` + `SAM 2` (3D world coordinates)<br>**Tier B:** `RTMPose` / `YOLO-Pose` + `ByteTrack` + floor homography | Eliminates 2D foreshortening on angled stage videos and recovers top-down formation spacing without expensive multi-camera rigs |
| **Role- &amp; Symmetry-Aware Sync** | Per-bar `FormationRoleGraph` (`Unison`, `Mirror-LR`, `Canon`, `Level`) | Unison-only tools (*SyncUp*) falsely penalize intentional left-right mirroring or front-back height splits |
| **Hold vs. Snap Decomposition** | Separates beat-peak **Hold Angular Error (`°`)** from transition **Snap Onset Latency (`ms`)** | Continuous DTW blurs the crispness of 45° High-V / 90° T holds and simultaneous snap timing |
| **Grounded Drill Cards** | Biomechanics-grounded JSON-conditioned coaching cards + ghost/mirror overlays | Replaces vague scalar scores or raw heatmaps with specific, senior-style 8-count prescriptions |

### Track B · `KC-Gen` (3-Stage Neuro-Symbolic Choreography Generation &amp; Co-Creation)

Pure end-to-end 3D dance diffusion models (*EDGE*, *LODGE*, *TCDiff*, *FreeDance*) require large mocap datasets and output continuous joint trajectories that dancers cannot verbally name, dissect into upper/lower tracks, or teach via 8-count sheets. Conversely, naive LLM-plus-keyframe rules produce robotic motion. **`KC-Gen` resolves both through a 3-stage neuro-symbolic pipeline:**

1. **Stage 0 · Zero-Mocap Video Bootstrapping:** Extracts authentic 3D lower-body loops, canonical upper-body poses, and ease-out snap transition curves directly from ~20 ordinary club/reference videos using `GVHMR` / `Multi-HMR`—zero motion-capture studio required.
2. **Stage 1 · Music-Structure &amp; Motif Macro Planner:** Uses `Beat This!` and `All-In-One` (plus energy/onset curves and 8-count self-similarity matrices) to plan section energy, formations, symmetry operators, and **locked Chorus motif IDs** so killing motifs repeat coherently across choruses.
3. **Stage 2 · Factorized Micro-Sequencer &amp; Club Constraint Solver:** Decouples `LowerLoop` × `UpperPhrase` (transition-constrained motion-graph search + LLM/beam scoring) × collision-free `FormationPath` (Hungarian assignment for arbitrary squad size $N$), while enforcing **stamina budgets**, **freshman vs. varsity difficulty scaling**, and **audience sightline rules** (front low / back high).
4. **Stage 3 · 5-Track Orthogonal Co-Creation Studio:** Lets choreographers **lock** preferred layers (e.g., keep footwork and formation fixed while regenerating upper-body phrases), inspect 3D previews from **Audience / Top-Down / Mirror** cameras, export printable **8-count 동작표** club sheets, and hand the resulting Motion DSL directly into `KC-Eval` as a practice reference.

---

## Target Repository Architecture

> See [the roadmap](docs/roadmap.md) for proposed extensions beyond the one-bar prototype.

```text
korean-cheerleading/
├── README.md
├── AGENTS.md                        # Cross-platform agent & git workflow guidelines
├── LICENSE                          # MIT License
├── docs/
│   ├── mark.svg                     # 45° High-V geometric emblem
│   ├── architecture.svg             # Closed-loop dual-track system diagram
│   └── roadmap.md                   # Phased implementation milestones (Phase 0–3)
├── packages/
│   ├── shared-domain/               # Motion DSL schemas, canonical primitives, symmetry operators
│   ├── kc-eval/                     # Track A: role-graph sync, Hold/Snap metrics, drill cards
│   └── kc-gen/                      # Track B: macro planner, factorized sequencer, constraint solver
├── services/
│   ├── cv-extractor/                # Python 2-tier monocular video extractor (GVHMR/Multi-HMR + SAM 2 / RTMPose)
│   └── audio-analyzer/              # Python beat, 8-count bar & functional structure extractor (Beat This! + All-In-One)
└── apps/
    └── studio-web/                  # Unified Next.js + Three.js coaching & 5-track co-creation studio
```

| Module | Responsibility | Contract |
|---|---|---|
| `packages/shared-domain` | Cheerleading Motion DSL, `Unison`/`Mirror-LR`/`Canon`/`Level` transforms, shared JSON schemas | [README](packages/shared-domain/README.md) |
| `packages/kc-eval` | Symmetry-normalized Hold/Snap engine, top-down formation geometry, grounded drill cards | [README](packages/kc-eval/README.md) |
| `packages/kc-gen` | Video-bootstrapped graph sequencer, motif planner, stamina/freshman solver, 8-count exporter | [README](packages/kc-gen/README.md) |
| `services/cv-extractor` | Any-video 3D world-grounded (`Multi-HMR`/`GVHMR`+`SAM 2`) &amp; fast 2D (`RTMPose`) pose-track JSON | [README](services/cv-extractor/README.md) |
| `services/audio-analyzer` | BPM, downbeats, 8-count bars, functional sections, and energy/SSM (`Beat This!` + `All-In-One`) | [README](services/audio-analyzer/README.md) |
| `apps/studio-web` | Synced video/minimap coaching workspace + 5-track co-creation timeline &amp; 3-POV Three.js stage | [README](apps/studio-web/README.md) |

---

## Research Positioning &amp; 2026 Foundations

| Domain | Selected prior work | Proposed research question |
|---|---|---|
| Movement coaching | [SyncUp](https://arxiv.org/abs/2107.13847), [DanXeReflect](https://hcirxiv.org/2026.chi.531/) | When do explicit role assignments reduce false corrections during staggered entrances? |
| Choreography authoring | [DanceUnisoner](https://staff.aist.go.jp/m.goto/PAPER/TIEICE202403tsuchida.pdf), [ChoreoVis](https://onlinelibrary.wiley.com/doi/10.1111/cgf.15104) | Can a novice reconstruct a role without the author present? |
| Pose and tracking | [DanceTrack](https://dancetrack.github.io/), [Multi-HMR](https://arxiv.org/abs/2402.14654) | When should the system withhold feedback due to occlusion or uncertain identity? |
| Group generation | [EDGE](https://edge-dance.github.io/), [ChoreoStudio](https://arxiv.org/abs/2610.32325) | Which locked cues and roles survive edits and transfer to rehearsal? |

---

## Research Boundaries &amp; Status

- **Implemented** — one-bar `Bar` contract + multi-bar `Routine` DSL (`unison`, `mirror`, `alternating`, `level`, `canon` with cross-bar tail carry-over and formation templates), seeded set-phrase &amp; Chorus-motif generation with feasibility audit, multi-bar Korean Markdown club sheet export, beyond-SyncUp evaluation (wave 3-factor decomposition, formation path vs. arrival checks, uncertainty abstention, leader intent overrides, and attempt-to-attempt retry diffs), live dual-view SVG stage preview + metronome, and `v1`/`v2` JSON session persistence.
- **Open questions** — Does multi-bar set-phrase + role-sheet generation hold up with real university cheerleading leaders (UNICH/ELKA) and music tracks? Can explicit role/override/abstention boundaries prevent false corrections during waves and occlusions on real club videos? Neither question has been validated in live club studies yet. Automatic end-to-end video tracking/pose scoring (`Multi-HMR`/`PromptHMR`/`YOLO11`/`RTMPose`) and audio beat/section extraction remain future work.

---

## License

Released under the [MIT License](LICENSE).
