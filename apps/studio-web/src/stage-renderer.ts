import {
  BAR_COUNTS,
  POSE_ARM_ANGLES,
  formationPositions,
  type ExpandedRoutine,
  type Routine,
  type RoutinePose,
  type RoutineStep,
} from '../../../packages/shared-domain/src/index.ts';
import type { RoutineEvaluationReport } from '../../../packages/kc-eval/src/index.ts';

const SVG_NS = 'http://www.w3.org/2000/svg';

function svgEl<K extends keyof SVGElementTagNameMap>(
  tag: K,
  attrs: Record<string, string | number>,
): SVGElementTagNameMap[K] {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [key, value] of Object.entries(attrs)) {
    node.setAttribute(key, String(value));
  }
  return node;
}

function degToRad(deg: number): number {
  return (deg * Math.PI) / 180;
}

function armEndpoints(
  shoulderX: number,
  shoulderY: number,
  upperDeg: number,
  forearmDeg: number,
  upperLen: number,
  forearmLen: number,
): { elbowX: number; elbowY: number; wristX: number; wristY: number } {
  const uRad = degToRad(upperDeg);
  const fRad = degToRad(forearmDeg);
  const elbowX = shoulderX + Math.cos(uRad) * upperLen;
  const elbowY = shoulderY - Math.sin(uRad) * upperLen;
  const wristX = elbowX + Math.cos(fRad) * forearmLen;
  const wristY = elbowY - Math.sin(fRad) * forearmLen;
  return { elbowX, elbowY, wristX, wristY };
}

function legPosePoints(
  hipX: number,
  hipY: number,
  step: RoutineStep | null,
  scale: number,
): { leftFootX: number; leftFootY: number; rightFootX: number; rightFootY: number; liftY: number } {
  const legH = 38 * scale;
  const baseSpread = 8 * scale;
  if (step === 'jump') {
    return {
      leftFootX: hipX - 13 * scale,
      leftFootY: hipY + legH * 0.72,
      rightFootX: hipX + 13 * scale,
      rightFootY: hipY + legH * 0.72,
      liftY: -12 * scale,
    };
  }
  if (step === 'step-left') {
    return {
      leftFootX: hipX - 17 * scale,
      leftFootY: hipY + legH * 0.94,
      rightFootX: hipX + 6 * scale,
      rightFootY: hipY + legH,
      liftY: 0,
    };
  }
  if (step === 'step-right') {
    return {
      leftFootX: hipX - 6 * scale,
      leftFootY: hipY + legH,
      rightFootX: hipX + 17 * scale,
      rightFootY: hipY + legH * 0.94,
      liftY: 0,
    };
  }
  if (step === 'v-step') {
    return {
      leftFootX: hipX - 16 * scale,
      leftFootY: hipY + legH * 0.98,
      rightFootX: hipX + 16 * scale,
      rightFootY: hipY + legH * 0.98,
      liftY: -2 * scale,
    };
  }
  if (step === 'bounce' || step === 'march') {
    return {
      leftFootX: hipX - baseSpread,
      leftFootY: hipY + legH * 0.95,
      rightFootX: hipX + baseSpread,
      rightFootY: hipY + legH * (step === 'march' ? 0.8 : 0.95),
      liftY: step === 'bounce' ? 3 * scale : 0,
    };
  }
  return {
    leftFootX: hipX - baseSpread,
    leftFootY: hipY + legH,
    rightFootX: hipX + baseSpread,
    rightFootY: hipY + legH,
    liftY: 0,
  };
}

export function renderTopDownStage(
  svg: SVGSVGElement,
  routine: Routine,
  expanded: ExpandedRoutine,
  globalIndex: number,
): void {
  svg.replaceChildren();
  const W = 400;
  const H = 220;
  const padX = 36;
  const padTop = 34;
  const padBottom = 34;
  const stageW = W - padX * 2;
  const stageH = H - padTop - padBottom;

  const barIndex = Math.floor(globalIndex / BAR_COUNTS);
  const prevBarIndex = Math.max(0, barIndex - 1);
  const currentBar = routine.bars[barIndex];
  const prevBar = routine.bars[prevBarIndex];

  const toCanvas = (x: number, y: number) => ({
    cx: padX + ((x + 1) / 2) * stageW,
    cy: padTop + (1 - y) * stageH, // y=0 is front (bottom near audience)
  });

  svg.append(
    svgEl('rect', { x: 0, y: 0, width: W, height: H, rx: 8, fill: '#f6f6ec' }),
    svgEl('rect', {
      x: padX,
      y: padTop,
      width: stageW,
      height: stageH,
      rx: 4,
      fill: '#fffef8',
      stroke: '#c7ccb9',
      'stroke-width': 1.5,
    }),
  );

  // Stage center & depth grid
  svg.append(
    svgEl('line', {
      x1: W / 2,
      y1: padTop,
      x2: W / 2,
      y2: padTop + stageH,
      stroke: '#e3e6d6',
      'stroke-dasharray': '4 4',
    }),
    svgEl('line', {
      x1: padX,
      y1: padTop + stageH / 2,
      x2: padX + stageW,
      y2: padTop + stageH / 2,
      stroke: '#e3e6d6',
      'stroke-dasharray': '4 4',
    }),
  );

  const audienceText = svgEl('text', {
    x: W / 2,
    y: H - 11,
    'text-anchor': 'middle',
    fill: '#284d41',
    'font-size': 11,
    'font-weight': 700,
  });
  audienceText.textContent = '▼ 관중석 · 정면 스마트폰 방향 (8m × 4m 무대)';
  svg.append(audienceText);

  const backText = svgEl('text', {
    x: W / 2,
    y: 20,
    'text-anchor': 'middle',
    fill: '#6c7c73',
    'font-size': 10,
  });
  backText.textContent = '무대 뒤쪽 (Backstage)';
  svg.append(backText);

  const prevPts = formationPositions(prevBar.formation, routine.members.length);
  const nextPts = formationPositions(currentBar.formation, routine.members.length);
  const transition = expanded.transitions[barIndex];
  const collisionSet = new Set(transition.collisionPairs.flat());

  // Transition arrows from previous formation to current target formation
  if (barIndex > 0 && prevBar.formation !== currentBar.formation) {
    routine.members.forEach((_, idx) => {
      const a = toCanvas(prevPts[idx].x, prevPts[idx].y);
      const b = toCanvas(nextPts[idx].x, nextPts[idx].y);
      svg.append(
        svgEl('line', {
          x1: a.cx,
          y1: a.cy,
          x2: b.cx,
          y2: b.cy,
          stroke: collisionSet.has(idx) ? '#b83c24' : '#7a9688',
          'stroke-width': collisionSet.has(idx) ? 2 : 1.4,
          'stroke-dasharray': '4 3',
        }),
      );
      svg.append(svgEl('circle', { cx: a.cx, cy: a.cy, r: 3, fill: '#b8c3b4' }));
    });
  }

  routine.members.forEach((member, idx) => {
    const cell = expanded.cells[idx][globalIndex];
    const point = cell ? cell.position : nextPts[idx];
    const { cx, cy } = toCanvas(point.x, point.y);

    if (collisionSet.has(idx)) {
      svg.append(
        svgEl('circle', {
          cx,
          cy,
          r: 17,
          fill: 'none',
          stroke: '#c64226',
          'stroke-width': 2,
          'stroke-dasharray': '3 2',
        }),
      );
    }

    const active = cell !== null;
    const fill = !active
      ? '#d5d8ca'
      : cell?.tailCarry
        ? '#8f5f1e'
        : cell?.moving
          ? '#326f5d'
          : '#284d41';
    svg.append(
      svgEl('circle', {
        cx,
        cy,
        r: 12,
        fill,
        stroke: cell?.moving ? '#d7e888' : '#fffef8',
        'stroke-width': 2,
      }),
    );

    const label = svgEl('text', {
      x: cx,
      y: cy + 3.5,
      'text-anchor': 'middle',
      fill: active ? '#f8fae7' : '#54645e',
      'font-size': 9.5,
      'font-weight': 700,
    });
    label.textContent = member.slice(0, 3);
    svg.append(label);
  });
}

function drawSkeleton(
  parent: SVGGElement,
  cx: number,
  footBaseY: number,
  pose: RoutinePose,
  step: RoutineStep | null,
  scale: number,
  strokeColor: string,
  pomColor: string,
  dashed = false,
): void {
  const leg = legPosePoints(cx, footBaseY - 38 * scale, step, scale);
  const hipY = footBaseY - 38 * scale + leg.liftY;
  const shoulderY = hipY - 34 * scale;
  const shoulderHalf = 10 * scale;
  const headY = shoulderY - 12 * scale;
  const dashAttr: Record<string, string | number> = dashed
    ? { 'stroke-dasharray': '4 3', opacity: 0.55 }
    : {};

  // Legs
  parent.append(
    svgEl('line', {
      x1: cx - 4 * scale,
      y1: hipY,
      x2: leg.leftFootX,
      y2: leg.leftFootY + leg.liftY,
      stroke: strokeColor,
      'stroke-width': 3 * scale,
      'stroke-linecap': 'round',
      ...dashAttr,
    }),
    svgEl('line', {
      x1: cx + 4 * scale,
      y1: hipY,
      x2: leg.rightFootX,
      y2: leg.rightFootY + leg.liftY,
      stroke: strokeColor,
      'stroke-width': 3 * scale,
      'stroke-linecap': 'round',
      ...dashAttr,
    }),
  );

  // Torso & head
  parent.append(
    svgEl('line', {
      x1: cx,
      y1: shoulderY,
      x2: cx,
      y2: hipY,
      stroke: strokeColor,
      'stroke-width': 4 * scale,
      'stroke-linecap': 'round',
      ...dashAttr,
    }),
    svgEl('line', {
      x1: cx - shoulderHalf,
      y1: shoulderY,
      x2: cx + shoulderHalf,
      y2: shoulderY,
      stroke: strokeColor,
      'stroke-width': 3 * scale,
      'stroke-linecap': 'round',
      ...dashAttr,
    }),
    svgEl('circle', {
      cx,
      cy: headY,
      r: 7.5 * scale,
      fill: dashed ? 'none' : '#fffef8',
      stroke: strokeColor,
      'stroke-width': 2.5 * scale,
      ...dashAttr,
    }),
  );

  // Arms from canonical pose angles
  const angles = POSE_ARM_ANGLES[pose];
  const leftArm = armEndpoints(
    cx - shoulderHalf,
    shoulderY,
    angles.leftUpper,
    angles.leftForearm,
    18 * scale,
    17 * scale,
  );
  const rightArm = armEndpoints(
    cx + shoulderHalf,
    shoulderY,
    angles.rightUpper,
    angles.rightForearm,
    18 * scale,
    17 * scale,
  );

  for (const [sx, arm] of [
    [cx - shoulderHalf, leftArm],
    [cx + shoulderHalf, rightArm],
  ] as const) {
    parent.append(
      svgEl('polyline', {
        points: `${sx},${shoulderY} ${arm.elbowX},${arm.elbowY} ${arm.wristX},${arm.wristY}`,
        fill: 'none',
        stroke: strokeColor,
        'stroke-width': 3.2 * scale,
        'stroke-linecap': 'round',
        'stroke-linejoin': 'round',
        ...dashAttr,
      }),
    );
    if (!dashed) {
      parent.append(
        svgEl('circle', {
          cx: arm.wristX,
          cy: arm.wristY,
          r: 4.5 * scale,
          fill: pomColor,
          stroke: strokeColor,
          'stroke-width': 1.2,
        }),
      );
    }
  }
}

export function renderFrontSquadStage(
  svg: SVGSVGElement,
  routine: Routine,
  expanded: ExpandedRoutine,
  globalIndex: number,
  evaluation?: RoutineEvaluationReport | null,
  showOverlay = true,
): void {
  svg.replaceChildren();
  const W = 540;
  const H = 220;

  svg.append(
    svgEl('rect', { x: 0, y: 0, width: W, height: H, rx: 8, fill: '#13282e' }),
    svgEl('polygon', {
      points: `24,${H - 18} ${W - 24},${H - 18} ${W - 64},${H - 64} 64,${H - 64}`,
      fill: '#1c3b41',
      stroke: '#355c58',
      'stroke-width': 1.2,
    }),
  );

  const barIndex = Math.floor(globalIndex / BAR_COUNTS);
  const fallbackPts = formationPositions(routine.bars[barIndex].formation, routine.members.length);

  // Depth sort: render back row first (higher y) so front row appears in front
  const orderedIndices = routine.members
    .map((_, memberIndex) => {
      const cell = expanded.cells[memberIndex][globalIndex];
      const pos = cell ? cell.position : fallbackPts[memberIndex];
      return { memberIndex, cell, pos };
    })
    .sort((a, b) => b.pos.y - a.pos.y);

  for (const { memberIndex, cell, pos } of orderedIndices) {
    const cx = 65 + ((pos.x + 1) / 2) * (W - 130);
    const footBaseY = H - 22 - pos.y * 38;
    const scale = 1.0 - pos.y * 0.22;

    const group = svgEl('g', {});
    const evalCell = evaluation?.cells[memberIndex]?.[globalIndex];

    let bodyColor = '#f4f6df';
    let pomColor = '#d7e888';
    let badgeText = '';
    let badgeBg = '';

    if (!cell) {
      bodyColor = '#6f8584';
      pomColor = '#6f8584';
      badgeText = '대기';
      badgeBg = '#284044';
    } else if (showOverlay && evalCell) {
      if (evalCell.pose.status === 'mismatch') {
        // Ghost reference target behind actual observed or planned pose
        if (evalCell.pose.expected) {
          drawSkeleton(
            group,
            cx,
            footBaseY,
            evalCell.pose.expected,
            cell.step,
            scale,
            '#d7e888',
            '#d7e888',
            true,
          );
        }
        bodyColor = '#f39b82';
        pomColor = '#e26142';
        badgeText = '불일치';
        badgeBg = '#9c321d';
      } else if (evalCell.pose.status === 'abstained') {
        bodyColor = '#c5cdd0';
        pomColor = '#e5b85c';
        badgeText = '보류';
        badgeBg = '#5c4e24';
      } else if (evalCell.pose.status === 'overridden') {
        bodyColor = '#9ee2c4';
        pomColor = '#d7e888';
        badgeText = '의도허용';
        badgeBg = '#284d41';
      } else if (evalCell.pose.status === 'match') {
        pomColor = '#b4e574';
      }
    }

    const displayPose: RoutinePose =
      showOverlay && evalCell?.pose.status === 'mismatch' && evalCell.pose.observed
        ? evalCell.pose.observed
        : cell?.pose ?? 'neutral';

    drawSkeleton(
      group,
      cx,
      footBaseY,
      displayPose,
      cell?.step ?? null,
      scale,
      bodyColor,
      pomColor,
      !cell,
    );

    // Name tag below feet
    const nameLabel = svgEl('text', {
      x: cx,
      y: footBaseY + 13,
      'text-anchor': 'middle',
      fill: '#d9e3cf',
      'font-size': 10,
      'font-weight': 700,
    });
    nameLabel.textContent = routine.members[memberIndex];
    group.append(nameLabel);

    if (badgeText) {
      group.append(
        svgEl('rect', {
          x: cx - 22,
          y: footBaseY - 114 * scale,
          width: 44,
          height: 15,
          rx: 4,
          fill: badgeBg,
        }),
      );
      const badge = svgEl('text', {
        x: cx,
        y: footBaseY - 114 * scale + 11,
        'text-anchor': 'middle',
        fill: '#ffffff',
        'font-size': 9,
        'font-weight': 700,
      });
      badge.textContent = badgeText;
      group.append(badge);
    }

    svg.append(group);
  }
}
