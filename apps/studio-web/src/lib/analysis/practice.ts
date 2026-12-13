import type { Grade, JudgementWindow, LimbKey, MemberJudgement } from '@kc/shared-domain';
import { ID_UNCERTAIN_THRESHOLD } from '@kc/shared-domain';
import { LIMB_LABELS_KO } from './format.ts';
import { withJosa } from './josa.ts';
import { memberStats, type AnalysisModel } from './model.ts';

/**
 * Member practice card: from one analysis (group mode, or the reference-mode analysis of `@kc/eval/reference`) pick the
 * few things one member should work on, ranked by how often x how badly, and say them in plain Korean.
 * Pure and deterministic; nothing here changes a judgement, it only reads the windows the analyzer / kc-eval wrote.
 *
 * Proposal vs behaviour: the ranking (frequency x severity of GOOD / MISS limb windows) and the wording are this module's
 * choices; the numbers come from the analysis. Leg angles and timing are the least reliable columns and say so.
 */

export type PracticeBasis = 'group' | 'reference';
export type IssueKind = 'arm' | 'leg' | 'timing';
export type Trend = 'up' | 'flat' | 'down';

/** error detail of one limb of one member in one window (reference mode has it for every limb) */
export interface LimbDetail {
  /** degrees, >= 0 */
  err: number;
  /** signed elevation difference: negative = lower than the target; null when the producer does not say */
  signed: number | null;
}
export type LimbDetailFn = (windowIndex: number, limb: LimbKey) => LimbDetail | null;

export interface PracticeOptions {
  basis: PracticeBasis;
  /** display name of the reference (only for the text) */
  refTitle?: string | null;
  /** per-limb error detail from the reference comparison for this member; group mode derives it from the window */
  limbDetail?: LimbDetailFn;
  /** a category needs at least this many judged windows ... */
  minJudged?: number;
  /** ... and at least this many flagged ones to be an issue */
  minFlagged?: number;
  limit?: number;
}

export interface PracticeIssue {
  rank: number;
  kind: IssueKind;
  limbs: LimbKey[];
  /** 0-based bar of the worst 8-count */
  bar: number;
  /** counts (1..8) of the flagged windows of that bar */
  counts: [number, number];
  /** "3마디 5~6카운트" */
  where: string;
  /** one sentence: what is off */
  title: string;
  /** numbers behind it: size, how often, other bars */
  detail: string;
  /** one sentence: what to try */
  tip: string;
  /** reliability remark for legs / timing, null for arms */
  note: string | null;
  /** loop segment: the 8-count of `bar` */
  loop: { t0: number; t1: number };
  /** the worst window of that bar: where the side-by-side silhouettes are taken */
  figure: { windowIndex: number; t: number };
  /** other bars (0-based) where it happens often */
  alsoBars: number[];
  flagged: number;
  judged: number;
  /** flagged / judged */
  frequency: number;
  /** mean lost points of the flagged windows / 100 (0.5 = GOOD, 1 = MISS) */
  severity: number;
  /** frequency x severity (x LEG_WEIGHT for legs): the ranking key */
  score: number;
  /** typical size: degrees (arm/leg) or seconds (timing); null when the analysis has no value */
  size: number | null;
  /** typical direction: -1 lower / early, +1 higher / late, 0 unknown or mixed */
  direction: -1 | 0 | 1;
}

export interface PartTrend {
  part: 'arm' | 'leg' | 'timing';
  label: string;
  first: number;
  second: number;
  delta: number;
  trend: Trend;
  text: string;
}

export interface PracticeCard {
  memberId: string;
  name: string;
  basis: PracticeBasis;
  basisName: string;
  refTitle: string | null;
  scores: { total: number | null; arm: number | null; leg: number | null; timing: number | null; judged: number };
  /** null when there is not enough judged data (see `message`) */
  issues: PracticeIssue[];
  strength: string | null;
  trends: PartTrend[];
  notes: string[];
  /** set when no card can be made: role-exempt member or too little judged data */
  message: string | null;
}

// ------------------------------------------------------------------------------------------------- helpers
const LOST: Record<Grade, number> = { PERFECT: 0, GREAT: 0, GOOD: 50, MISS: 100 };
/** ranking weight of leg issues (reliability, see `buildIssue`) */
export const LEG_WEIGHT = 0.5;
const PART_LABEL = { arm: '팔', leg: '다리', timing: '박자' } as const;
const LIMB_KIND: Record<LimbKey, 'arm' | 'leg'> = { lArm: 'arm', rArm: 'arm', lLeg: 'leg', rLeg: 'leg' };

const median = (xs: number[]): number => {
  const s = [...xs].sort((a, b) => a - b);
  const n = s.length;
  return n ? (n % 2 ? s[n >> 1] : (s[n / 2 - 1] + s[n / 2]) / 2) : Number.NaN;
};
const mean = (xs: number[]): number => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : Number.NaN);

/** a window the member was judged in whose identity can be trusted */
function usable(m: MemberJudgement | undefined): m is MemberJudgement {
  if (!m || m.abstain) return false;
  return !(typeof m.idConfidence === 'number' && m.idConfidence < ID_UNCERTAIN_THRESHOLD);
}

function gradeOfAbs(err: number, th: readonly number[]): Grade {
  const e = Math.abs(err);
  return e <= th[0] ? 'PERFECT' : e <= th[1] ? 'GREAT' : e <= th[2] ? 'GOOD' : 'MISS';
}

/** group mode: size / direction of the limb from the window's "worst arm / worst leg" error when this limb is that one */
function groupLimbDetail(m: MemberJudgement, limb: LimbKey, signedArm: boolean): LimbDetail | null {
  const kind = LIMB_KIND[limb];
  const other: LimbKey = limb === 'lArm' ? 'rArm' : limb === 'rArm' ? 'lArm' : limb === 'lLeg' ? 'rLeg' : 'lLeg';
  const err = kind === 'arm' ? m.armErrDeg : m.legErrDeg;
  if (err === null) return null;
  const order: Grade[] = ['PERFECT', 'GREAT', 'GOOD', 'MISS'];
  const mine = m.limbs[limb];
  const theirs = m.limbs[other];
  // the window reports one number for the worse limb of the pair: it describes this limb only when this one is at least as bad
  if (theirs && mine && order.indexOf(theirs) > order.indexOf(mine)) return null;
  return { err: Math.abs(err), signed: kind === 'arm' && signedArm ? err : null };
}

interface Ev {
  wi: number;
  w: JudgementWindow;
  lost: number;
  /** degrees or seconds (absolute) */
  size: number | null;
  /** signed: arm elevation / timing (late = +) */
  signed: number | null;
}

interface Cat {
  kind: IssueKind;
  limbs: LimbKey[];
  judged: number;
  events: Ev[];
}

/** bar (0-based) that loses the most points, earliest on ties */
function worstBarOf(events: Ev[]): number {
  const lost = new Map<number, number>();
  for (const e of events) lost.set(e.w.bar, (lost.get(e.w.bar) ?? 0) + e.lost);
  return [...lost.entries()].sort((x, y) => y[1] - x[1] || x[0] - y[0])[0][0];
}

function collect(model: AnalysisModel, memberId: string, options: PracticeOptions): Cat[] {
  const th = model.analysis.judgements.thresholds;
  const limbDetail = options.limbDetail;
  const cats = new Map<string, Cat>();
  const cat = (key: string, kind: IssueKind, limbs: LimbKey[]) => {
    if (!cats.has(key)) cats.set(key, { kind, limbs, judged: 0, events: [] });
    return cats.get(key)!;
  };
  model.windows.forEach((w, wi) => {
    const m = w.members[memberId];
    if (!usable(m)) return;
    for (const limb of ['lArm', 'rArm', 'lLeg', 'rLeg'] as const) {
      const g = m.limbs[limb];
      if (!g) continue;
      const c = cat(limb, LIMB_KIND[limb], [limb]);
      c.judged++;
      if (g !== 'GOOD' && g !== 'MISS') continue;
      const d = (limbDetail ? limbDetail(wi, limb) : null) ?? groupLimbDetail(m, limb, model.signedArmErr);
      c.events.push({ wi, w, lost: LOST[g], size: d ? d.err : null, signed: d ? d.signed : null });
    }
    if (m.timing !== null && m.timingErrSec !== null) {
      const c = cat('timing', 'timing', []);
      c.judged++;
      const g = gradeOfAbs(m.timingErrSec, th.timing);
      if (g === 'GOOD' || g === 'MISS') c.events.push({ wi, w, lost: LOST[g], size: Math.abs(m.timingErrSec), signed: m.timingErrSec });
    }
  });
  const list = [...cats.values()];
  // both arms (or both legs) off in largely the same windows is one problem, not two: merge them
  for (const kind of ['arm', 'leg'] as const) {
    const pair = list.filter((c) => c.kind === kind);
    if (pair.length !== 2) continue;
    const [a, b] = pair;
    const sa = new Set(a.events.map((e) => e.wi));
    const sb = new Set(b.events.map((e) => e.wi));
    const inter = [...sa].filter((x) => sb.has(x)).length;
    const union = new Set([...sa, ...sb]).size;
    // ... or when both are worst in the same 8-count (the whole move was different there)
    const sameBar = a.events.length >= 3 && b.events.length >= 3 && worstBarOf(a.events) === worstBarOf(b.events);
    if (union === 0 || (inter / union < 0.5 && !sameBar)) continue;
    const byWi = new Map<number, Ev>();
    for (const e of [...a.events, ...b.events]) {
      const cur = byWi.get(e.wi);
      if (!cur || e.lost > cur.lost || (e.lost === cur.lost && (e.size ?? 0) > (cur.size ?? 0))) byWi.set(e.wi, e);
    }
    const merged: Cat = { kind, limbs: [...a.limbs, ...b.limbs], judged: Math.max(a.judged, b.judged), events: [...byWi.values()].sort((x, y) => x.wi - y.wi) };
    list.splice(list.indexOf(a), 1);
    list.splice(list.indexOf(b), 1, merged);
  }
  return list;
}

function limbName(limbs: LimbKey[]): string {
  if (limbs.length === 2) return LIMB_KIND[limbs[0]] === 'arm' ? '양팔' : '양다리';
  return LIMB_LABELS_KO[limbs[0]];
}

const sameSign = (xs: number[]): -1 | 0 | 1 => {
  const nonzero = xs.filter((x) => x !== 0);
  if (nonzero.length < 3) return 0;
  const pos = nonzero.filter((x) => x > 0).length;
  if (pos / nonzero.length >= 0.7) return 1;
  if (pos / nonzero.length <= 0.3) return -1;
  return 0;
};

const barRangeOf = (model: AnalysisModel, bar: number): { t0: number; t1: number } => {
  const b = model.bars.find((x) => x.bar === bar);
  return b ? { t0: b.t0, t1: b.t1 } : { t0: 0, t1: 0 };
};

const countsText = (from: number, to: number) => (from === to ? `${from}카운트` : `${from}~${to}카운트`);

function teamTimingBias(model: AnalysisModel): number | null {
  const v: number[] = [];
  for (const w of model.windows) {
    for (const m of Object.values(w.members)) if (usable(m) && m.timingErrSec !== null) v.push(m.timingErrSec);
  }
  return v.length >= 30 ? median(v) : null;
}

function buildIssue(model: AnalysisModel, c: Cat, options: PracticeOptions, teamBias: number | null): Omit<PracticeIssue, 'rank'> {
  const basisName = options.basis === 'reference' ? '기준 안무' : '다른 멤버들';
  // the 8-count that loses the most points
  const perBar = new Map<number, { lost: number; evs: Ev[] }>();
  for (const e of c.events) {
    const b = perBar.get(e.w.bar) ?? { lost: 0, evs: [] };
    b.lost += e.lost;
    b.evs.push(e);
    perBar.set(e.w.bar, b);
  }
  const bars = [...perBar.entries()].sort((x, y) => y[1].lost - x[1].lost || x[0] - y[0]);
  const [bar, top] = bars[0];
  const counts = top.evs.map((e) => e.w.count);
  const from = Math.min(...counts);
  const to = Math.max(...counts);
  const worst = top.evs.reduce((a, b) => (b.lost > a.lost || (b.lost === a.lost && (b.size ?? 0) > (a.size ?? 0)) ? b : a));
  const alsoBars = bars
    .slice(1)
    .filter(([, v]) => v.evs.length >= 2)
    .slice(0, 3)
    .map(([b]) => b)
    .sort((x, y) => x - y);

  const frequency = c.events.length / c.judged;
  const severity = mean(c.events.map((e) => e.lost)) / 100;
  const sizes = top.evs.map((e) => e.size).filter((x): x is number => x !== null);
  const signs = c.events.map((e) => e.signed).filter((x): x is number => x !== null);
  // direction over the whole clip; when that is mixed, the worst 8-count alone may still be one-sided ("이 구간에서는 ...")
  const globalDir = sameSign(signs);
  const barDir = sameSign(top.evs.map((e) => e.signed).filter((x): x is number => x !== null));
  const dir = globalDir !== 0 ? globalDir : barDir;
  const local = globalDir === 0 && barDir !== 0 ? '이 구간에서는 ' : '';
  const size = sizes.length ? median(sizes) : null;
  const name = limbName(c.limbs);
  const where = `${bar + 1}마디 ${countsText(from, to)}`;
  const freqText = `판정된 ${c.judged}번 중 ${c.events.length}번`;
  const others = alsoBars.length ? ` · ${alsoBars.map((b) => b + 1).join('·')}마디에서도 자주 나와요` : '';

  let title: string;
  let tip: string;
  let note: string | null = null;
  let direction: -1 | 0 | 1 = 0;
  let sizeText = '';
  if (c.kind === 'arm') {
    if (dir !== 0) {
      direction = dir;
      title = `${local}${withJosa(name, '이/가')} ${basisName}보다 ${dir < 0 ? '낮아요' : '높아요'}`;
      tip = dir < 0 ? `${withJosa(name, '을/를')} 끝까지 올려서 한 번 멈춰 보세요. 멈추는 순간 팔 높이를 ${basisName} 쪽에 맞추는 게 목표예요.` : `${withJosa(name, '을/를')} 조금 덜 올려서 ${withJosa(basisName, '과/와')} 같은 높이에서 멈춰 보세요.`;
    } else {
      title = `${withJosa(name, '이/가')} ${withJosa(basisName, '과/와')} 모양이 달라요`;
      tip = `${basisName}의 ${name} 모양을 영상으로 한 번 더 보고, 멈추는 순간의 각도를 맞춰 보세요.`;
    }
    if (size !== null && size >= 45 && dir === 0) note = options.basis === 'reference' ? '각도 차이가 커요. 이 구간이 정말 같은 안무인지(맞춤이 어긋나지 않았는지) 먼저 확인해 주세요.' : '각도 차이가 커요. 이 구간에서 다른 동작을 하도록 정해져 있었다면 리더에게 확인해 주세요.';
    sizeText = size !== null ? ` · 약 ${Math.round(size)}°${dir < 0 ? ' 낮음' : dir > 0 ? ' 높음' : ' 차이'}` : '';
  } else if (c.kind === 'leg') {
    title = `${name} 각도가 ${withJosa(basisName, '과/와')} 달라요`;
    tip = '발 간격과 무릎 굽힘을 영상으로 비교해 보세요.';
    note = '다리 각도는 카메라 위치의 영향이 커서 참고로만 봐 주세요.';
    sizeText = size !== null ? ` · 약 ${Math.round(size)}° 차이` : '';
  } else {
    const ref = options.basis === 'reference';
    const target = ref ? '기준 안무' : '박자';
    if (dir !== 0) {
      direction = dir;
      title = `${local}동작이 ${target}보다 ${dir > 0 ? '늦게' : '빨리'} 멈춰요`;
      tip = dir > 0 ? '박에 도착해서 멈추도록, 반 박 먼저 움직이기 시작해 보세요.' : '박을 한 번 더 듣고, 박에 딱 맞춰 멈춰 보세요.';
    } else {
      title = `멈추는 타이밍이 ${target}에 일정하게 맞지 않아요`;
      tip = '메트로놈을 켜고 천천히(0.5배) 박에 멈추는 연습을 해 보세요.';
    }
    note = '영상은 초당 15장이라 0.07초 안팎의 차이는 구분하기 어려워요.';
    if (!ref && teamBias !== null && dir !== 0 && Math.sign(teamBias) === dir && Math.abs(teamBias) >= 0.04) {
      note += ' 팀 전체가 비슷하게 치우쳐 있어서 영상·음원 지연일 수도 있어요.';
    }
    sizeText = size !== null ? ` · 약 ${size.toFixed(2)}초${dir > 0 ? ' 늦음' : dir < 0 ? ' 빠름' : ' 차이'}` : '';
  }

  return {
    kind: c.kind,
    limbs: c.limbs,
    bar,
    counts: [from, to],
    where,
    title,
    detail: `${where}${sizeText} · ${freqText}${others}`,
    tip,
    note,
    loop: barRangeOf(model, bar),
    figure: { windowIndex: worst.wi, t: (worst.w.t0 + worst.w.t1) / 2 },
    alsoBars,
    flagged: c.events.length,
    judged: c.judged,
    frequency,
    severity,
    // legs are the least reliable column (camera angle, stance) and in group mode half the team is flagged on some clips:
    // they are ranked at half weight so they do not push clear arm / timing problems off the card
    score: frequency * severity * (c.kind === 'leg' ? LEG_WEIGHT : 1),
    size,
    direction,
  };
}

function trendOf(model: AnalysisModel, memberId: string, part: 'arm' | 'leg' | 'timing'): PartTrend | null {
  const v: number[] = [];
  for (const w of model.windows) {
    const m = w.members[memberId];
    if (!usable(m)) continue;
    const x = m[part];
    if (x !== null) v.push(x);
  }
  if (v.length < 12) return null;
  const half = v.length >> 1;
  const first = mean(v.slice(0, half));
  const second = mean(v.slice(v.length - half));
  const delta = second - first;
  const trend: Trend = delta >= 5 ? 'up' : delta <= -5 ? 'down' : 'flat';
  const label = PART_LABEL[part];
  const text = trend === 'up' ? `${label}: 뒤로 갈수록 좋아졌어요 (${Math.round(first)} → ${Math.round(second)}점)` : trend === 'down' ? `${label}: 뒤로 갈수록 흔들렸어요 (${Math.round(first)} → ${Math.round(second)}점)` : `${label}: 처음부터 끝까지 비슷해요 (${Math.round(first)} → ${Math.round(second)}점)`;
  return { part, label, first, second, delta, trend, text };
}

function strengthOf(model: AnalysisModel, memberId: string, issues: PracticeIssue[]): string | null {
  const parts: { part: 'arm' | 'leg' | 'timing'; n: number; sum: number; perfect: number }[] = [];
  for (const part of ['arm', 'leg', 'timing'] as const) {
    let n = 0;
    let sum = 0;
    let perfect = 0;
    for (const w of model.windows) {
      const m = w.members[memberId];
      if (!usable(m)) continue;
      const x = m[part];
      if (x === null) continue;
      n++;
      sum += x;
      if (x >= 100) perfect++;
    }
    parts.push({ part, n, sum, perfect });
  }
  // never praise a part that is also on the to-do list, and only call something "stable" when it really scores well
  const flaggedKinds = new Set(issues.map((i) => i.kind));
  const rated = parts.filter((p) => p.n >= 8 && !flaggedKinds.has(p.part)).map((p) => ({ ...p, avg: p.sum / p.n })).filter((p) => p.avg >= 70);
  // the best bar: mean total over its judged windows (at least 8 of them)
  const perBar = new Map<number, number[]>();
  for (const w of model.windows) {
    const m = w.members[memberId];
    if (usable(m) && m.total !== null) perBar.set(w.bar, [...(perBar.get(w.bar) ?? []), m.total]);
  }
  const issueBars = new Set(issues.map((i) => i.bar));
  let bestBar: { bar: number; avg: number } | null = null;
  for (const [bar, v] of perBar) {
    if (v.length < 8) continue;
    const avg = mean(v);
    if (!bestBar || avg > bestBar.avg + 1e-9 || (Math.abs(avg - bestBar.avg) < 1e-9 && issueBars.has(bestBar.bar) && !issueBars.has(bar))) bestBar = { bar, avg };
  }
  const bits: string[] = [];
  if (rated.length) {
    const top = rated.reduce((a, b) => (b.avg > a.avg ? b : a));
    const label = PART_LABEL[top.part];
    bits.push(`${withJosa(label, '은/는')} 평균 ${Math.round(top.avg)}점으로 가장 안정적이에요`);
  }
  if (bestBar) bits.push(`가장 잘 맞은 구간은 ${bestBar.bar + 1}마디(${Math.round(bestBar.avg)}점)예요`);
  return bits.length ? `${bits.join(' · ')}.` : null;
}

// ------------------------------------------------------------------------------------------------- card
export function buildPracticeCard(model: AnalysisModel, memberId: string, name: string, options: PracticeOptions & { exempt?: boolean }): PracticeCard {
  const basisName = options.basis === 'reference' ? '기준 안무' : '다른 멤버들';
  const stats = memberStats(model, memberId);
  const base: PracticeCard = {
    memberId,
    name,
    basis: options.basis,
    basisName,
    refTitle: options.refTitle ?? null,
    scores: { total: stats.total, arm: stats.arm, leg: stats.leg, timing: stats.timing, judged: stats.scored },
    issues: [],
    strength: null,
    trends: [],
    notes: [],
    message: null,
  };
  if (options.exempt) return { ...base, message: '역할이 달라 평가에서 뺀 멤버예요. 연습 카드는 만들지 않았어요.' };
  if (stats.scored < 16) return { ...base, message: '판정된 구간이 너무 적어서 연습 카드를 만들 수 없어요. 영상에서 이 멤버가 충분히 보이는지 확인해 주세요.' };

  const minJudged = options.minJudged ?? 8;
  const minFlagged = options.minFlagged ?? 3;
  const teamBias = options.basis === 'group' ? teamTimingBias(model) : null;
  const cands = collect(model, memberId, options)
    .filter((c) => c.judged >= minJudged && c.events.length >= minFlagged)
    .map((c) => buildIssue(model, c, options, teamBias))
    .sort((a, b) => b.score - a.score || b.flagged - a.flagged);
  const issues = cands.slice(0, options.limit ?? 3).map((c, i) => ({ ...c, rank: i + 1 }));

  const notes: string[] = [];
  const doubts = (model.analysis.events.idUncertain ?? []).filter((s) => s.member === memberId);
  if (doubts.length) notes.push(`이 멤버는 번호가 다른 사람과 바뀌었을 수 있는 구간이 ${doubts.length}곳 있어요. 그 구간은 카드에서 뺐으니, 영상에서도 확인해 주세요.`);
  if (options.basis === 'reference') notes.push('기준 안무와 박자가 맞는 구간만 비교했어요. 맞춤이 어긋나 있으면 점수가 낮게 나올 수 있어요.');
  notes.push('자동 분석이에요. 틀릴 수 있으니 영상과 함께 확인해 주세요.');

  return {
    ...base,
    issues,
    strength: strengthOf(model, memberId, issues),
    trends: (['arm', 'leg', 'timing'] as const).map((p) => trendOf(model, memberId, p)).filter((x): x is PartTrend => x !== null),
    notes,
    message: issues.length === 0 ? '뚜렷하게 반복되는 아쉬운 점이 없어요. 지금처럼 유지하면 돼요.' : null,
  };
}

// ------------------------------------------------------------------------------------------------- text
/** Compact summary for a chat message (KakaoTalk): plain text, no markup, no pictures. */
export function practiceText(card: PracticeCard, context: { title: string | null }): string {
  const lines: string[] = [];
  const head = [`[연습 카드] ${card.name}`, context.title ?? null].filter(Boolean).join(' · ');
  lines.push(head);
  lines.push(`기준: ${card.basis === 'reference' ? `기준 안무${card.refTitle ? ` (${card.refTitle})` : ''}` : '같은 영상의 다른 멤버들'}`);
  const s = card.scores;
  const n = (v: number | null) => (v === null ? '–' : String(Math.round(v)));
  if (s.total !== null) lines.push(`종합 ${n(s.total)}점 (팔 ${n(s.arm)} · 다리 ${n(s.leg)} · 박자 ${n(s.timing)})`);
  if (card.message) {
    lines.push(card.message);
    return lines.join('\n');
  }
  if (card.strength) lines.push(`잘한 점: ${card.strength}`);
  if (card.issues.length) {
    lines.push('');
    lines.push('이번에 연습할 것');
    for (const i of card.issues) {
      lines.push(`${i.rank}. ${i.title} - ${i.where}${i.size !== null && i.kind === 'arm' ? ` (약 ${Math.round(i.size)}°)` : i.size !== null && i.kind === 'timing' ? ` (약 ${i.size.toFixed(2)}초)` : ''}`);
      lines.push(`   ${i.tip}${i.alsoBars.length ? ` (${i.alsoBars.map((b) => b + 1).join('·')}마디에서도)` : ''}`);
      if (i.note && i.kind === 'leg') lines.push(`   ※ ${i.note}`);
    }
  }
  if (card.trends.length) {
    lines.push('');
    lines.push(`흐름: ${card.trends.map((t) => `${t.label} ${t.trend === 'up' ? '나아짐' : t.trend === 'down' ? '흔들림' : '비슷'}`).join(' · ')}`);
  }
  lines.push('');
  lines.push('※ 자동 분석이라 틀릴 수 있어요. 영상과 같이 확인해 주세요.');
  return lines.join('\n');
}
