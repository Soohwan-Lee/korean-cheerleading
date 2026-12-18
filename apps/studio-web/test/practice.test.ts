import assert from 'node:assert/strict';
import test from 'node:test';
import { makeDemoAnalysis, type AnalysisV3, type Grade, type JudgementWindow, type LimbKey, type MemberJudgement } from '@kc/shared-domain';
import { buildModel } from '../src/lib/analysis/model.ts';
import { buildPracticeCard, practiceText } from '../src/lib/analysis/practice.ts';

const BARS = 6;
const POINTS: Record<Grade, number> = { PERFECT: 100, GREAT: 80, GOOD: 50, MISS: 0 };

type Cell = { arm?: [Grade | null, Grade | null]; leg?: [Grade | null, Grade | null]; armErr?: number; legErr?: number; timingErr?: number; idConfidence?: number };
type Spec = (member: string, bar: number, count: number, half: number) => Cell | null;

/** a valid analysis whose windows are replaced by a hand-made grid: 4 members x 6 bars x 8 counts x 2 half-beats */
function make(spec: Spec, members = ['m1', 'm2', 'm3', 'm4']): AnalysisV3 {
  const base = makeDemoAnalysis({ memberCount: 4, duration: 30 });
  const windows: JudgementWindow[] = [];
  let t = 2;
  for (let bar = 0; bar < BARS; bar++) {
    for (let count = 1; count <= 8; count++) {
      for (let half = 0; half < 2; half++) {
        const ms: Record<string, MemberJudgement> = {};
        for (const id of members) {
          const c = spec(id, bar, count, half) ?? {};
          const arm = c.arm ?? ['PERFECT', 'PERFECT'];
          const leg = c.leg ?? ['PERFECT', 'PERFECT'];
          const timingErr = half === 0 ? (c.timingErr ?? 0.01) : null;
          const pts = (gs: (Grade | null)[]) => {
            const v = gs.filter((g): g is Grade => g !== null).map((g) => POINTS[g]);
            return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null;
          };
          const tp = timingErr === null ? null : Math.abs(timingErr) <= 0.03 ? 100 : Math.abs(timingErr) <= 0.06 ? 80 : Math.abs(timingErr) <= 0.1 ? 50 : 0;
          const a = pts(arm);
          const l = pts(leg);
          const parts = [a, l, tp].filter((x): x is number => x !== null);
          ms[id] = {
            arm: a,
            leg: l,
            timing: tp,
            total: parts.length ? parts.reduce((x, y) => x + y, 0) / parts.length : null,
            grade: 'PERFECT',
            limbs: { lArm: arm[0], rArm: arm[1], lLeg: leg[0], rLeg: leg[1] } as Partial<Record<LimbKey, Grade | null>>,
            armErrDeg: c.armErr ?? 0,
            legErrDeg: c.legErr ?? 0,
            timingErrSec: timingErr,
            abstain: null,
            ...(c.idConfidence !== undefined ? { idConfidence: c.idConfidence } : {}),
          };
        }
        windows.push({ t0: t, t1: t + 0.19, bar, count, half, team: { arm: 100, leg: 100, timing: 100, formation: null, total: 100, grade: 'PERFECT' }, members: ms, pattern: 'unison', tags: [] });
        t += 0.19;
      }
    }
  }
  return { ...base, judgements: { ...base.judgements, thresholds: { ...base.judgements.thresholds, arm: [10, 20, 35], leg: [7, 12, 20], timing: [0.03, 0.06, 0.1] }, windows } };
}

const card = (a: AnalysisV3, id = 'm1', opts: Partial<Parameters<typeof buildPracticeCard>[3]> = {}) =>
  buildPracticeCard(buildModel(a), id, '지민', { basis: 'group', ...opts });

// m1: left arm clearly low in bar 2 (counts 5-6, both halves, 8 windows over bars 2 and 4), right arm GOOD only twice,
// legs off in bar 0, timing late in bar 3
const spec: Spec = (m, bar, count, half) => {
  if (m !== 'm1') return null;
  const c: Cell = {};
  if ((bar === 2 || bar === 4) && count >= 5 && count <= 6) {
    c.arm = ['MISS', 'PERFECT'];
    c.armErr = -28;
  }
  if (bar === 1 && count === 3 && half === 0) {
    c.arm = ['PERFECT', 'GOOD'];
    c.armErr = 25;
  }
  if (bar === 0 && count >= 2 && count <= 4) c.leg = ['GOOD', 'PERFECT'];
  if (bar === 3 && half === 0 && count >= 2 && count <= 5) c.timingErr = 0.09;
  return c;
};

test('ranking: frequency x severity, the worst 8-count is the loop, repeats are listed, too-rare things are left out', () => {
  const c = card(make(spec));
  assert.equal(c.message, null);
  const [first, second, third] = c.issues;
  // left arm: 8 flagged windows of 96 judged, all MISS; legs: 6 GOOD in bar 0; timing: 4 flagged
  assert.equal(first.kind, 'arm');
  assert.deepEqual(first.limbs, ['lArm']);
  assert.equal(first.flagged, 8);
  assert.equal(first.severity, 1);
  assert.ok(first.bar === 2 || first.bar === 4, 'a bar with the flagged windows');
  assert.deepEqual(first.counts, [5, 6]);
  assert.equal(first.where, `${first.bar + 1}마디 5~6카운트`);
  assert.deepEqual(first.alsoBars, [first.bar === 2 ? 4 : 2]);
  const bars = first.loop;
  assert.ok(bars.t1 > bars.t0 && Math.abs(bars.t1 - bars.t0 - 16 * 0.19) < 1e-6, 'the loop is the whole 8-count');
  assert.ok(first.figure.t >= bars.t0 && first.figure.t <= bars.t1);
  assert.equal(c.issues.length, 3);
  assert.ok(first.score >= second.score && second.score >= third.score);
  // the right arm was flagged once only: never an issue
  assert.ok(!c.issues.some((i) => i.limbs.includes('rArm')));
  assert.deepEqual(c.issues.map((i) => i.rank), [1, 2, 3]);
  assert.deepEqual(c.issues.map((i) => i.kind).sort(), ['arm', 'leg', 'timing']);
});

test('wording: direction and size from the signed error, plain Korean particles, basis name', () => {
  const low = card(make(spec)).issues[0];
  assert.equal(low.title, '왼팔이 다른 멤버들보다 낮아요');
  assert.equal(low.direction, -1);
  assert.equal(low.size, 28);
  assert.match(low.detail, /약 28° 낮음/);
  assert.match(low.detail, /판정된 96번 중 8번/);
  assert.ok(low.note === null);
  // (the analysis carries signed errors when any arm error is negative)
  const high = card(make((m, bar, count) => (m === 'm1' && bar === 1 && count >= 2 && count <= 4 ? { arm: ['PERFECT', 'MISS'], armErr: 31 } : m === 'm2' && bar === 5 && count === 1 ? { armErr: -3 } : null))).issues[0];
  assert.equal(high.title, '오른팔이 다른 멤버들보다 높아요');
  const ref = card(make(spec), 'm1', { basis: 'reference', refTitle: '푸른함성 원본' }).issues[0];
  assert.equal(ref.title, '왼팔이 기준 안무보다 낮아요');
  const both = card(make((m, bar, count) => (m === 'm1' && bar === 3 && count >= 1 && count <= 4 ? { arm: ['MISS', 'MISS'], armErr: -40 } : null))).issues[0];
  assert.equal(both.title, '양팔이 다른 멤버들보다 낮아요');
  assert.deepEqual(both.limbs, ['lArm', 'rArm']);
  assert.equal(both.flagged, 8, 'both arms flagged in the same windows are one problem');
});

test('mixed or unknown direction stays neutral; legs and timing carry a reliability note', () => {
  const mixed = card(make((m, bar, count, half) => (m === 'm1' && bar === 2 && count <= 4 ? { arm: ['MISS', 'PERFECT'], armErr: (count + half) % 2 ? 30 : -30 } : null))).issues[0];
  assert.equal(mixed.title, '왼팔이 다른 멤버들과 모양이 달라요');
  assert.equal(mixed.direction, 0);
  const legs = card(make(spec)).issues.find((i) => i.kind === 'leg')!;
  assert.equal(legs.title, '왼다리 각도가 다른 멤버들과 달라요');
  assert.match(legs.note ?? '', /참고로만/);
  const timing = card(make(spec)).issues.find((i) => i.kind === 'timing')!;
  assert.equal(timing.title, '동작이 박자보다 늦게 멈춰요');
  assert.match(timing.detail, /약 0\.09초 늦음/);
  assert.match(timing.note ?? '', /15장/);
  assert.equal(card(make(spec), 'm1', { basis: 'reference' }).issues.find((i) => i.kind === 'timing')!.title, '동작이 기준 안무보다 늦게 멈춰요');
  // a team that is late together may be a video / audio offset
  const late = card(make((m, bar, count, half) => (half === 0 ? { timingErr: m === 'm1' && bar === 3 ? 0.09 : 0.05 } : null)));
  assert.match(late.issues.find((i) => i.kind === 'timing')!.note ?? '', /영상·음원 지연/);
  const only = card(make((m, bar, count, half) => (m === 'm1' && bar === 3 && half === 0 ? { timingErr: 0.09 } : null)));
  assert.ok(!/영상·음원 지연/.test(only.issues.find((i) => i.kind === 'timing')!.note ?? ''));
});

test('reference mode: the per-limb detail from kc-eval is used (signed elevation, any limb)', () => {
  const a = make((m, bar, count) => (m === 'm1' && bar === 2 && count >= 5 && count <= 8 ? { arm: ['PERFECT', 'MISS'], armErr: 99 } : null));
  const model = buildModel(a);
  const issue = buildPracticeCard(model, 'm1', '지민', {
    basis: 'reference',
    limbDetail: (wi, limb) => (limb === 'rArm' && model.windows[wi].bar === 2 ? { err: 37, signed: -37 } : null),
  }).issues[0];
  assert.equal(issue.title, '오른팔이 기준 안무보다 낮아요');
  assert.equal(issue.size, 37);
});

test('windows where the identity is doubtful are not used; role-exempt and thin members get a message instead of a card', () => {
  const doubt = card(make((m, bar, count) => (m === 'm1' && bar === 2 && count >= 5 ? { arm: ['MISS', 'PERFECT'], armErr: -30, idConfidence: 0.3 } : null)));
  assert.equal(doubt.issues.length, 0, 'every flagged window had a doubtful identity');
  assert.match(doubt.message ?? '', /반복되는 아쉬운 점이 없어요/);
  const exempt = card(make(spec), 'm1', { exempt: true });
  assert.equal(exempt.issues.length, 0);
  assert.match(exempt.message ?? '', /역할이 달라/);
  const thin = buildPracticeCard(buildModel(make(spec, ['m1'])), 'm9', 'x', { basis: 'group' });
  assert.match(thin.message ?? '', /너무 적어서/);
});

test('strength: a part that is not on the to-do list, the best 8-count; trend: first vs second half', () => {
  const c = card(make(spec));
  const flagged = new Set(c.issues.map((i) => i.kind));
  assert.equal(flagged.size, 3, 'all three parts flagged: no part is praised');
  assert.ok(!/안정적이에요/.test(c.strength ?? ''));
  assert.match(c.strength ?? '', /가장 잘 맞은 구간은 \d마디/);
  const armOnly = card(make((m, bar, count) => (m === 'm1' && bar === 4 && count >= 5 && count <= 6 ? { arm: ['MISS', 'PERFECT'], armErr: -30 } : null)));
  assert.match(armOnly.strength ?? '', /^(다리는|박자는) 평균 100점으로 가장 안정적이에요/);
  // getting worse over the clip
  const worse = card(make((m, bar, count) => (m === 'm1' && bar >= 3 ? { arm: ['MISS', 'MISS'], armErr: -40 } : null)));
  const arm = worse.trends.find((t) => t.part === 'arm')!;
  assert.equal(arm.trend, 'down');
  assert.ok(arm.first > arm.second);
  assert.match(arm.text, /뒤로 갈수록 흔들렸어요/);
  const better = card(make((m, bar) => (m === 'm1' && bar <= 2 ? { arm: ['MISS', 'MISS'], armErr: -40 } : null)));
  assert.equal(better.trends.find((t) => t.part === 'arm')!.trend, 'up');
  assert.equal(c.trends.find((t) => t.part === 'leg')!.trend, 'flat');
});

test('deterministic, the limit is honoured, and the chat text is plain and complete', () => {
  const a = make(spec);
  assert.deepEqual(card(a), card(a));
  assert.equal(buildPracticeCard(buildModel(a), 'm1', '지민', { basis: 'group', limit: 1 }).issues.length, 1);
  const text = practiceText(card(a), { title: '그대 그리고 나' });
  const lines = text.split('\n');
  assert.equal(lines[0], '[연습 카드] 지민 · 그대 그리고 나');
  assert.equal(lines[1], '기준: 같은 영상의 다른 멤버들');
  assert.match(text, /종합 \d+점 \(팔 \d+ · 다리 \d+ · 박자 \d+\)/);
  assert.match(text, /\n1\. 왼팔이 다른 멤버들보다 낮아요 - \d마디 5~6카운트 \(약 28°\)/);
  assert.match(text, /흐름: .*팔 .*/);
  assert.ok(text.endsWith('영상과 같이 확인해 주세요.'));
  assert.ok(!/m2|m3|다른 멤버 이름/.test(text), 'no other member is named');
  assert.ok(!/[*#`]/.test(text), 'no markup');
  const exempt = practiceText(card(a, 'm1', { exempt: true }), { title: null });
  assert.ok(exempt.includes('역할이 달라') && !exempt.includes('이번에 연습할 것'));
});

test('direction mixed over the clip but one-sided in the worst 8-count is said locally', () => {
  const a = make((m, bar, count, half) => {
    if (m !== 'm1' || half !== 0) return null;
    if (bar === 3 && count >= 2 && count <= 6) return { timingErr: -0.09 };
    if (bar === 1 && count >= 2 && count <= 5) return { timingErr: 0.09 };
    return null;
  });
  const t = card(a).issues.find((i) => i.kind === 'timing')!;
  assert.equal(t.bar, 3);
  assert.equal(t.title, '이 구간에서는 동작이 박자보다 빨리 멈춰요');
  assert.equal(t.direction, -1);
  assert.match(t.detail, /빠름/);
});
