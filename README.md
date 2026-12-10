<div align="center">

<img src="docs/mark.svg" alt="Korean Cheerleading Studio mark" width="72" height="72">

# Korean Cheerleading Studio (`KC-Eval` · `KC-Gen`)

**Symmetry-aware group synchronization coaching from any monocular video — paired with neuro-symbolic compositional choreography generation and 8-count club sheets.**

[![Status](https://img.shields.io/badge/status-architecture%20%26%20scaffolding-black)](#research-boundaries--status)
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

## Two Integrated Tracks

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

## Repository Architecture

> **Current Phase:** Clean folder contracts and architectural specifications only (no runtime `.ts` or `.py` source files committed yet). See [docs/roadmap.md](docs/roadmap.md) for the staged implementation plan.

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

| Domain | Key Prior Work | `KC-Eval` / `KC-Gen` Differentiation |
|---|---|---|
| **HCI Movement Coaching &amp; XR Reflection** | *YouMove* (UIST '13), *MotionMA* (CHI '13), *SyncUp* (IMWUT '21), *DanXeReflect* (CHI '26 HM), *ViSTAR* (CHI '26) | Moves beyond single-user coaching or unison-only 2D heatmaps to **symmetry-aware multi-person Hold/Snap diagnostics** and **grounded drill cards** |
| **HCI Choreography Co-Creation** | *DanceUnisoner* (IEICE '24), *DanceGen* (DIS '24), *ChoreoCraft* (CHI '25 HM), *Text2Tradition* (CHI '25) | Replaces VR-only or unstructured ideation with lightweight browser **5-track orthogonal co-editing** (Lower × Upper × Symmetry × Formation) and printable **8-count club sheets** |
| **CV / 3D Human Recovery &amp; Coaching** | *WHAM* (CVPR '24), *Multi-HMR* (ECCV '24), *GVHMR* (SIGGRAPH Asia '24), *SAM 2* (ICLR '25), *BioCoach* (CVPRW '26) | Combines view-invariant 3D monocular recovery and occlusion tracking with **multi-dancer relational symmetry rules** |
| **Music-to-Dance &amp; MIR** | *ChoreoMaster* (SIGGRAPH '21), *Bailando* (CVPR '22), *EDGE* / *GDanceR* (CVPR '23), *LODGE* (CVPR '24), *TCDiff* (AAAI '25), *FreeDance* (ICCV '25), *DuetGen* (SIGGRAPH '25), *All-In-One* (WASPAA '23), *Beat This!* (ISMIR '24) | Replaces opaque mocap tokens with a **video-bootstrapped symbolic Motion DSL** preserving crisp geometric holds, chorus motif consistency, and amateur difficulty constraints |

---

## Research Boundaries &amp; Status

- **Completed:** Dual-track system architecture, 2026 literature synthesis, repository modularization, and shared data contract design.
- **Not Yet Implemented / Evaluated:** Runtime code in `packages/`, `services/`, and `apps/`, real university club rehearsal datasets, synthetic error-injection benchmarks, and empirical user studies. All performance metrics and user study outcomes remain future evaluation targets.

---

## License

Released under the [MIT License](LICENSE).
