import type { JudgementWindow, LimbKey, MemberJudgement } from '@kc/shared-domain';
import { GRADE_ORDER } from '../overlay/grades.ts';
import { LIMB_LABELS_KO, formatBarCount } from './format.ts';
import type { AnalysisModel } from './model.ts';

export interface DrillCard {
  /** Seek target (window start). */
  t: number;
  bar: number;
  count: number;
  total: number;
  /** "3마디 5카운트" */
  where: string;
  /** "오른팔 18° 낮음 · 0.12초 늦음" */
  detail: string;
}

function worstLimb(m: MemberJudgement, a: LimbKey, b: LimbKey): LimbKey | 'both' | null {
  const ga = m.limbs[a] ? GRADE_ORDER.indexOf(m.limbs[a]!) : 0;
  const gb = m.limbs[b] ? GRADE_ORDER.indexOf(m.limbs[b]!) : 0;
  if (ga === 0 && gb === 0) return null;
  if (ga === gb) return 'both';
  return ga > gb ? a : b;
}

/** Human-readable (Korean) description of what went wrong for one member in one window. */
export function describeIssue(model: AnalysisModel, m: MemberJudgement): string {
  const th = model.analysis.judgements.thresholds;
  const pieces: string[] = [];
  if (m.armErrDeg !== null && Math.abs(m.armErrDeg) >= th.arm[0]) {
    const limb = worstLimb(m, 'lArm', 'rArm');
    const name = limb === 'both' ? '양팔' : limb ? LIMB_LABELS_KO[limb] : '팔';
    const dir = model.signedArmErr ? (m.armErrDeg < 0 ? ' 낮음' : ' 높음') : ' 차이';
    pieces.push(`${name} ${Math.round(Math.abs(m.armErrDeg))}°${dir}`);
  }
  if (m.legErrDeg !== null && Math.abs(m.legErrDeg) >= th.leg[0]) {
    const limb = worstLimb(m, 'lLeg', 'rLeg');
    const name = limb === 'both' ? '양다리' : limb ? LIMB_LABELS_KO[limb] : '다리';
    pieces.push(`${name} ${Math.round(Math.abs(m.legErrDeg))}° 차이`);
  }
  if (m.timingErrSec !== null && Math.abs(m.timingErrSec) >= th.timing[0]) {
    pieces.push(`${Math.abs(m.timingErrSec).toFixed(2)}초 ${m.timingErrSec > 0 ? '늦음' : '빠름'}`);
  }
  return pieces.length ? pieces.join(' · ') : '전반적으로 소폭 차이';
}

/**
 * Lowest-scoring moments for a member, at least `minGap` seconds apart,
 * so one bad beat does not fill all three cards.
 */
export function worstMoments(model: AnalysisModel, memberId: string, limit = 3, minGap = 1.0): DrillCard[] {
  const candidates: { w: JudgementWindow; m: MemberJudgement; total: number }[] = [];
  for (const w of model.windows) {
    const m = w.members[memberId];
    if (m && m.total !== null && !m.abstain) candidates.push({ w, m, total: m.total });
  }
  candidates.sort((a, b) => a.total - b.total || a.w.t0 - b.w.t0);
  const picked: typeof candidates = [];
  for (const c of candidates) {
    if (picked.every((p) => Math.abs(p.w.t0 - c.w.t0) >= minGap)) picked.push(c);
    if (picked.length >= limit) break;
  }
  return picked.map(({ w, m, total }) => ({
    t: w.t0,
    bar: w.bar,
    count: w.count,
    total,
    where: formatBarCount(w.bar, w.count),
    detail: describeIssue(model, m),
  }));
}

/** One-line live commentary for the HUD. */
export function commentary(model: AnalysisModel, wi: number, nameOf: (id: string) => string): string {
  if (wi < 0) return '박자 대기 중';
  const w = model.windows[wi];
  if (w.pattern === 'wave') return '웨이브 구간 · 순서대로 이어지는 타이밍을 봅니다';
  if (w.pattern === 'transition') return '대형 전환 구간 · 이동 시작·도착 시점을 맞추세요';
  let worst: { id: string; m: MemberJudgement } | null = null;
  for (const [id, m] of Object.entries(w.members)) {
    if (m.total === null || m.abstain) continue;
    if (!worst || m.total < (worst.m.total as number)) worst = { id, m };
  }
  if (!worst || (worst.m.total as number) >= 90) return w.team.grade === 'PERFECT' ? '싱크 좋음 · 이대로 유지' : '전체 흐름 양호';
  return `${nameOf(worst.id)} · ${describeIssue(model, worst.m)}`;
}
