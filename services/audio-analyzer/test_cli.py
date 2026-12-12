import tempfile
import unittest
from pathlib import Path

import numpy as np
import soundfile as sf

from cli import analyze_audio, normalize_cheer_bpm


def make_cheer_anthem_wav(path: Path, bpm: float = 128.0) -> None:
    """Synthesize a 4-bar 128 BPM track: quiet verse -> rising pre-chorus -> repeated chorus x2."""
    sr = 22050
    beat_sec = 60.0 / bpm
    bar_sec = 8.0 * beat_sec
    total_samples = int(4.2 * bar_sec * sr)
    audio = np.zeros(total_samples, dtype=np.float32)

    def add_bar(bar_idx: int, amp: float, chord_hz: list[float], perc_amp: float) -> None:
        t0 = bar_idx * bar_sec
        for beat in range(8):
            bt = t0 + beat * beat_sec
            idx0 = int(bt * sr)
            len_click = int(0.06 * sr)
            if idx0 + len_click < total_samples:
                t_click = np.arange(len_click) / sr
                click = perc_amp * np.exp(-t_click * 55.0) * np.sin(2 * np.pi * 180.0 * t_click)
                audio[idx0 : idx0 + len_click] += click.astype(np.float32)

            freq = chord_hz[beat % len(chord_hz)]
            len_note = int(0.85 * beat_sec * sr)
            if idx0 + len_note < total_samples:
                t_note = np.arange(len_note) / sr
                env = np.exp(-t_note * 4.0)
                tone = amp * env * (
                    0.7 * np.sin(2 * np.pi * freq * t_note)
                    + 0.3 * np.sin(2 * np.pi * (freq * 1.5) * t_note)
                )
                audio[idx0 : idx0 + len_note] += tone.astype(np.float32)

    # Bar 0: quiet verse
    add_bar(0, amp=0.12, chord_hz=[261.63, 293.66, 329.63, 293.66], perc_amp=0.18)
    # Bar 1: rising pre-chorus
    add_bar(1, amp=0.25, chord_hz=[349.23, 392.00, 440.00, 493.88], perc_amp=0.35)
    # Bars 2 & 3: high-energy identical chorus motif
    add_bar(2, amp=0.55, chord_hz=[523.25, 659.25, 587.33, 783.99], perc_amp=0.65)
    add_bar(3, amp=0.55, chord_hz=[523.25, 659.25, 587.33, 783.99], perc_amp=0.65)

    sf.write(str(path), audio, sr)


class AudioAnalyzerTest(unittest.TestCase):
    def test_normalizes_bpm_into_cheerleading_range(self):
        self.assertEqual(normalize_cheer_bpm(64.0), 128.0)
        self.assertEqual(normalize_cheer_bpm(256.0), 128.0)
        self.assertEqual(normalize_cheer_bpm(136.4), 136.4)

    def test_analyzes_multi_section_wav_and_locks_chorus_motif(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            wav_path = Path(tmpdir) / "cheer-test.wav"
            make_cheer_anthem_wav(wav_path, bpm=128.0)
            result = analyze_audio(wav_path, max_bars=4)

            self.assertEqual(result["schema"], "kc-audio-analysis-v1")
            self.assertGreaterEqual(result["bpm"], 124.0)
            self.assertLessEqual(result["bpm"], 132.0)
            bars = result["bars"]
            self.assertEqual(len(bars), 4)
            self.assertGreater(bars[2]["energy"], bars[0]["energy"])
            self.assertEqual(bars[2]["section"], "chorus")
            self.assertEqual(bars[3]["section"], "chorus")
            self.assertIsNotNone(bars[2]["motifId"])
            self.assertEqual(bars[2]["motifId"], bars[3]["motifId"])


if __name__ == "__main__":
    unittest.main()
