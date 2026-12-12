import unittest

import numpy as np

from motion_miner import extract_lower_metrics, summarize_overlay_tracks
from render_overlay import draw_overlay_frame


def _fake_kpts(elbow_bent: bool = False) -> list[list[float]]:
    kpts = [[0.5, 0.5, 0.9] for _ in range(17)]
    kpts[5] = [0.42, 0.35, 0.95]
    kpts[6] = [0.58, 0.35, 0.95]
    kpts[11] = [0.44, 0.55, 0.95]
    kpts[12] = [0.56, 0.55, 0.95]
    kpts[15] = [0.35, 0.88, 0.95]
    kpts[16] = [0.65, 0.88, 0.95]
    if elbow_bent:
        # broken-t: left upper horizontal left, forearm straight up; right symmetric
        kpts[7] = [0.32, 0.35, 0.95]
        kpts[9] = [0.41, 0.33, 0.95]
        kpts[8] = [0.68, 0.35, 0.95]
        kpts[10] = [0.59, 0.33, 0.95]
    else:
        # high-v
        kpts[7] = [0.35, 0.25, 0.95]
        kpts[9] = [0.28, 0.15, 0.95]
        kpts[8] = [0.65, 0.25, 0.95]
        kpts[10] = [0.72, 0.15, 0.95]
    return kpts


class MotionMinerAndOverlayTest(unittest.TestCase):
    def test_summarizes_poses_transitions_and_bent_elbows(self):
        frames = [
            {
                "frameIndex": 0,
                "t": 0.0,
                "dancers": [{
                    "memberIndex": 0,
                    "trackId": 1,
                    "bbox": [0.2, 0.15, 0.8, 0.92],
                    "keypoints": _fake_kpts(elbow_bent=False),
                    "pose": "high-v",
                    "occluded": False,
                    "idSwitchRisk": False,
                    "leftUpperDeg": 135.0,
                    "rightUpperDeg": 45.0,
                }],
            },
            {
                "frameIndex": 1,
                "t": 0.033,
                "dancers": [{
                    "memberIndex": 0,
                    "trackId": 1,
                    "bbox": [0.2, 0.15, 0.8, 0.92],
                    "keypoints": _fake_kpts(elbow_bent=True),
                    "pose": "broken-t",
                    "occluded": False,
                    "idSwitchRisk": False,
                    "leftUpperDeg": 180.0,
                    "rightUpperDeg": 0.0,
                }],
            },
        ]
        summary = summarize_overlay_tracks(frames, fps=30.0)
        self.assertEqual(summary["poseHistogram"]["high-v"], 1)
        self.assertEqual(summary["poseHistogram"]["broken-t"], 1)
        self.assertEqual(summary["topTransitions"][0]["transition"], "high-v->broken-t")
        self.assertEqual(summary["bentElbowFrames"], 1)
        self.assertGreater(summary["wideStanceRatio"], 0.5)

        hip_y, stance = extract_lower_metrics(_fake_kpts())
        self.assertIsNotNone(hip_y)
        self.assertIsNotNone(stance)

    def test_draw_overlay_frame_renders_hud_and_ghost_without_error(self):
        blank = np.zeros((360, 640, 3), dtype=np.uint8)
        dancers = [
            {
                "memberIndex": 0,
                "trackId": 1,
                "bbox": [0.1, 0.15, 0.4, 0.9],
                "keypoints": _fake_kpts(elbow_bent=False),
                "pose": "high-v",
                "occluded": False,
                "idSwitchRisk": False,
            },
            {
                "memberIndex": 1,
                "trackId": 2,
                "bbox": [0.55, 0.15, 0.85, 0.9],
                "keypoints": _fake_kpts(elbow_bent=True),
                "pose": "broken-t",
                "occluded": False,
                "idSwitchRisk": False,
            },
        ]
        rendered = draw_overlay_frame(blank, dancers, 3.0, "Count 1", target_pose="high-v")
        self.assertEqual(rendered.shape, blank.shape)
        self.assertGreater(int(np.sum(rendered)), 0)


if __name__ == "__main__":
    unittest.main()
