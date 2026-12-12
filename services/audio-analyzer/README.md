# `services/audio-analyzer`

> **Legacy — superseded by [`services/analyzer`](../analyzer/README.md)** (`uv run kc-analyze audio song.mp3`). Kept for reference only.

Python audio signal & music-structure CLI extracting metrical 8-count bars, normalized RMS energy, percussive onset density, and Self-Similarity Matrix (SSM) Chorus motifs into standardized `kc-audio-analysis-v1` JSON for `KC-Gen` and `KC Studio`.

## Run Locally

Requires Python 3.12, `uv`, and `ffmpeg` (for `.mp3`/`.m4a`/`.flac` decoding). Keep copyrighted song files outside the repository (e.g., under `~/Desktop/KC-local/audio/`).

```sh
uv run --project services/audio-analyzer --frozen python services/audio-analyzer/cli.py song.mp3 --max-bars 8 > audio-analysis.json
uv run --project services/audio-analyzer --frozen python -m unittest discover -s services/audio-analyzer -p 'test_*.py'
```

## Output Schema (`kc-audio-analysis-v1`)

```json
{
  "schema": "kc-audio-analysis-v1",
  "title": "track-name",
  "bpm": 136.0,
  "startSeconds": 0.42,
  "durationSeconds": 32.5,
  "bars": [
    {
      "barIndex": 0,
      "startSeconds": 0.42,
      "endSeconds": 3.95,
      "section": "verse",
      "energy": 0.34,
      "onsetDensity": 0.28,
      "motifId": null
    }
  ]
}
```

## Future Upgrade Path

- Replace/augment `librosa.beat.beat_track` and chroma+MFCC SSM segmentation with **`Beat This!`** (downbeat accuracy over noisy live/crowd recordings) and **`All-In-One`** (demixed functional structure labels).
