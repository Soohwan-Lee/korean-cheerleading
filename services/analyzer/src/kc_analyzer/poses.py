"""Pose vocabulary shared with the web (packages/shared-domain/src/routine.ts).

Audience-front view angles in degrees (0 = viewer right, 90 = up, 180 = viewer left, -90 = down);
`left*` is the viewer-left arm. Keep in sync with `POSE_ARM_ANGLES`, `POSE_KINEMATICS[*].label` and
`mirrorRoutinePose` there: tests/test_motionlib.py parses the TypeScript file and fails on any drift.
"""

from __future__ import annotations

# pose id -> (leftUpper, leftForearm, rightUpper, rightForearm)
POSE_ARM_ANGLES: dict[str, tuple[float, float, float, float]] = {
    "neutral": (-102, -94, -78, -86),
    "high-v": (135, 135, 45, 45),
    "low-v": (-135, -135, -45, -45),
    "t": (180, 180, 0, 0),
    "diagonal-left": (135, 135, -45, -45),
    "diagonal-right": (-135, -135, 45, 45),
    "touchdown": (92, 90, 88, 90),
    "clasp": (-115, 25, -65, 155),
    "punch-left": (92, 90, -45, -140),
    "punch-right": (-135, -40, 88, 90),
    "broken-t": (180, 10, 0, 170),
    "dagger": (-110, 86, -70, 94),
    "bow-arrow-left": (180, 180, 0, 170),
    "bow-arrow-right": (180, 10, 0, 0),
    "k-left": (135, 135, -135, -135),
    "k-right": (-45, -45, 45, 45),
    "hands-on-hips": (-125, -35, -55, -145),
}

POSE_LABEL_KO: dict[str, str] = {
    "neutral": "기본 자세",
    "high-v": "하이 V",
    "low-v": "로우 V",
    "t": "T 자세",
    "diagonal-left": "왼쪽 대각",
    "diagonal-right": "오른쪽 대각",
    "touchdown": "터치다운",
    "clasp": "클라스프",
    "punch-left": "왼팔 펀치",
    "punch-right": "오른팔 펀치",
    "broken-t": "브로큰 T",
    "dagger": "대거",
    "bow-arrow-left": "왼 활시위",
    "bow-arrow-right": "오른 활시위",
    "k-left": "K 왼하이",
    "k-right": "K 오른하이",
    "hands-on-hips": "허리 손",
}

_MIRROR = {
    "diagonal-left": "diagonal-right", "diagonal-right": "diagonal-left",
    "punch-left": "punch-right", "punch-right": "punch-left",
    "bow-arrow-left": "bow-arrow-right", "bow-arrow-right": "bow-arrow-left",
    "k-left": "k-right", "k-right": "k-left",
}

ROUTINE_POSES = tuple(POSE_ARM_ANGLES)


def mirror_pose(pose: str) -> str:
    return _MIRROR.get(pose, pose)
