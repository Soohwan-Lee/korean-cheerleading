import math
from pathlib import Path
from types import SimpleNamespace
import unittest

from cli import count_times, inspect_video, segment_direction, summarize_detections


def point(x, y, visibility=0.9, presence=0.9):
    return SimpleNamespace(x=x, y=y, visibility=visibility, presence=presence)


class DiagnosticsTest(unittest.TestCase):
    def test_counts_are_scheduled_from_start_and_tempo(self):
        self.assertEqual(count_times(2.0, 120), [2.0, 2.5, 3.0, 3.5, 4.0, 4.5, 5.0, 5.5])
        for start, bpm in ((-1, 120), (math.nan, 120), (0, 0), (0, math.inf), (0, 5e-324)):
            with self.subTest(start=start, bpm=bpm), self.assertRaises(ValueError):
                count_times(start, bpm)

    def test_invalid_detection_threshold_is_rejected_before_opening_inputs(self):
        for threshold in (-0.01, 1.01, math.nan):
            with self.subTest(threshold=threshold), self.assertRaisesRegex(ValueError, "detection confidence"):
                inspect_video(Path("video.mp4"), Path("model.task"), 0, 120, 12, 0.6, min_detection_confidence=threshold)

    def test_direction_accounts_for_frame_aspect_and_inverts_image_y(self):
        result = segment_direction(point(0.25, 0.65), point(0.30, 0.55), 1280, 640, 0.6)
        self.assertEqual(result, {"status": "observed", "angleDegrees": 45.0})

    def test_direction_abstains_for_low_visibility_missing_presence_and_offscreen_joints(self):
        for end in (point(0.8, 0.6, 0.4), point(0.8, 0.6, presence=0.4), point(0.8, 0.6, presence=None), point(1.1, 0.6)):
            with self.subTest(end=end):
                result = segment_direction(point(0.25, 0.65), end, 1280, 720, 0.6)
                self.assertEqual(result, {"status": "unavailable", "angleDegrees": None})
        too_short = segment_direction(point(0.4, 0.4), point(0.4, 0.4), 1280, 720, 0.6)
        self.assertEqual(too_short, {"status": "too-short", "angleDegrees": None})

    def test_order_is_local_to_each_image_and_unavailable_when_no_torso_is_visible(self):
        right = [point(0.8, 0.65)] * 33
        left = [point(0.2, 0.65)] * 33
        unknown = [point(0.5, 0.65, 0.3)] * 33
        detections = summarize_detections([right, unknown, left], 1280, 720, 0.6)
        self.assertEqual([item["positionX"] for item in detections], [0.2, 0.8, None])
        self.assertEqual([item["leftToRightOrderInFrame"] for item in detections], [1, 2, None])
        new_frame = summarize_detections([right], 1280, 720, 0.6)
        self.assertEqual(new_frame[0]["leftToRightOrderInFrame"], 1)


if __name__ == "__main__":
    unittest.main()
