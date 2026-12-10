# `services/audio-analyzer`

Python audio signal & music-structure service extracting metrical grids and functional sections into standardized `AudioAnalysisResult` JSON for both `KC-Eval` (video beat alignment) and `KC-Gen` (macro/micro choreography planning).

> **Status:** Scaffolding only (no implementation code committed yet).

## Analysis Pipeline

1. **Metrical Grid (`Beat This!`):** Extracts tempo (BPM), beat timestamps, downbeats, and **8-count cheerleading bar boundaries** reliably even over crowd noise or rehearsal speaker recordings.
2. **Functional Structure (`All-In-One`):** Segments songs into `intro`, `verse`, `pre-chorus`, `chorus`, `bridge`, and `outro` on demixed audio.
3. **Energy & Motif Features:** Computes per-beat RMS energy, percussive onset strength (driving snap frequency), and an 8-count Self-Similarity Matrix (SSM) so `KC-Gen` locks matching killing motifs across repeated choruses.

## Planned Structure

```text
services/audio-analyzer/
├── README.md
├── pipeline/         # Beat This!, All-In-One, and librosa energy/SSM extractors
└── cli.py            # Planned CLI outputting AudioAnalysisResult JSON
```
