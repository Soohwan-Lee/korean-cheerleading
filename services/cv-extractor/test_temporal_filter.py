import unittest

from temporal_filter import (
    check_anatomical_arm,
    classify_upper_pose,
    filter_angle_series,
    filter_foreground_boxes,
    flag_overlap_risk,
)


class TemporalFilterTest(unittest.TestCase):
    def test_rejects_torso_occlusion_collapse(self):
        # Torso length 100px, but wrist collapsed right next to shoulder/elbow (upper_len=6px < 0.14*100)
        u, f, conf, status = check_anatomical_arm(
            shoulder=(100.0, 100.0, 0.9),
            elbow=(104.0, 104.0, 0.9),
            wrist=(106.0, 106.0, 0.9),
            torso_len=100.0,
            width=1280,
            height=720,
        )
        self.assertIsNone(u)
        self.assertIsNone(f)
        self.assertEqual(conf, 0.0)
        self.assertIn(status, ("foreshortened", "anatomical-collapse"))

        # Valid 45-deg raised arm
        u2, f2, conf2, status2 = check_anatomical_arm(
            shoulder=(100.0, 200.0, 0.9),
            elbow=(140.0, 160.0, 0.9),
            wrist=(180.0, 120.0, 0.85),
            torso_len=100.0,
            width=1280,
            height=720,
        )
        self.assertEqual(status2, "observed")
        self.assertAlmostEqual(u2, 45.0, places=0)
        self.assertAlmostEqual(f2, 45.0, places=0)
        self.assertEqual(conf2, 0.85)

    def test_repairs_impulse_glitch_while_preserving_real_cheer_snap(self):
        # 1-frame teleport glitch (-120 deg) inside stable 45-deg hold -> caught & interpolated
        glitched = filter_angle_series(
            [45.0, 45.0, -120.0, 45.0, 45.0],
            [0.9, 0.9, 0.7, 0.9, 0.9],
        )
        self.assertEqual(glitched["glitchesCaught"], 1)
        self.assertEqual(glitched["statuses"][2], "interpolated")
        self.assertAlmostEqual(glitched["angles"][2], 45.0, places=1)

        # Real sharp snap from 45 deg -> 180 deg held across subsequent frames -> preserved!
        snap = filter_angle_series(
            [45.0, 45.0, 180.0, 180.0, 180.0],
            [0.9, 0.9, 0.9, 0.9, 0.9],
        )
        self.assertEqual(snap["glitchesCaught"], 0)
        self.assertEqual(snap["statuses"][2], "observed")
        self.assertEqual(snap["angles"][2], 180.0)

    def test_short_gap_circular_interpolation_vs_long_gap_abstention(self):
        # 2-frame gap across 180/-180 wraparound interpolates near +/-180, NOT 0
        short = filter_angle_series(
            [170.0, None, None, -170.0, -170.0],
            [0.9, 0.0, 0.0, 0.9, 0.9],
            max_interp_gap=3,
        )
        self.assertEqual(short["interpolatedFrames"], 2)
        self.assertGreater(abs(short["angles"][1]), 165.0)

        # 5-frame gap exceeds max_interp_gap=3 -> honestly abstains (never fabricates!)
        long_gap = filter_angle_series(
            [45.0, None, None, None, None, None, 45.0],
            [0.9, 0.0, 0.0, 0.0, 0.0, 0.0, 0.9],
            max_interp_gap=3,
        )
        self.assertEqual(long_gap["abstainedFrames"], 5)
        self.assertEqual(long_gap["statuses"][3], "abstained")
        self.assertIsNone(long_gap["angles"][3])

    def test_overlap_iou_flags_id_switch_risk_and_pose_classifier_matches(self):
        risks = flag_overlap_risk([
            (100, 100, 200, 300),
            (130, 110, 230, 310),
            (500, 100, 600, 300),
        ])
        self.assertEqual(risks, [True, True, False])

        pose, err = classify_upper_pose(135.0, 134.0, 46.0, 44.0)
        self.assertEqual(pose, "high-v")
        self.assertLess(err, 5.0)

        t_pose, _ = classify_upper_pose(179.0, 180.0, 1.0, -2.0)
        self.assertEqual(t_pose, "t")

        dagger_pose, d_err = classify_upper_pose(-109.0, 88.0, -71.0, 92.0)
        self.assertEqual(dagger_pose, "dagger")
        self.assertLess(d_err, 5.0)

        broken_t, bt_err = classify_upper_pose(178.0, 12.0, 2.0, 168.0)
        self.assertEqual(broken_t, "broken-t")
        self.assertLess(bt_err, 5.0)

        bow_l, _ = classify_upper_pose(180.0, 180.0, 0.0, 170.0)
        bow_r, _ = classify_upper_pose(180.0, 10.0, 0.0, 0.0)
        k_l, _ = classify_upper_pose(135.0, 135.0, -135.0, -135.0)
        k_r, _ = classify_upper_pose(-45.0, -45.0, 45.0, 45.0)
        self.assertEqual((bow_l, bow_r, k_l, k_r), ("bow-arrow-left", "bow-arrow-right", "k-left", "k-right"))

    def test_foreground_gating_drops_small_background_silhouettes(self):
        boxes = [
            (100.0, 200.0, 220.0, 500.0),  # 300px foreground
            (300.0, 210.0, 410.0, 495.0),  # 285px foreground
            (500.0, 120.0, 540.0, 220.0),  # 100px background musician (< 0.55 * ref)
        ]
        kept = filter_foreground_boxes(boxes, frame_height=720, max_dancers=5)
        self.assertEqual(kept, [0, 1])


if __name__ == "__main__":
    unittest.main()
