import { POSE_KINEMATICS } from '@kc/shared-domain';

export {
  FORMATION_LABELS,
  ROUTINE_PATTERN_LABELS,
  ROUTINE_POSE_LABELS,
  ROUTINE_STEP_LABELS,
  SECTION_LABELS,
} from '@kc/gen';

export const POSE_KINEMATICS_HINT = Object.fromEntries(
  Object.entries(POSE_KINEMATICS).map(([pose, info]) => [pose, `${info.label} · ${info.hint}`]),
) as Record<keyof typeof POSE_KINEMATICS, string>;
