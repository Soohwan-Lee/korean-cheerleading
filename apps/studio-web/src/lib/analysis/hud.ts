import type { AudioSection, Grade, JudgementWindow, MemberJudgement } from '@kc/shared-domain';
import { PATTERN_LABELS_KO } from './format.ts';
import { commentary } from './drill.ts';
import { countAt, type AnalysisModel } from './model.ts';
import { floorIndex } from './search.ts';

export const SECTION_LABELS_KO: Record<string, string> = {
  intro: '도입',
  verse: '벌스',
  chorus: '후렴',
  bridge: '브리지',
  outro: '마무리',
  break: '브레이크',
  drop: '드롭',
};

export type Metric = 'arm' | 'leg' | 'timing';

function gradeFromAbs(err: number, thresholds: number[]): Grade {
  const e = Math.abs(err);
  if (e <= thresholds[0]) return 'PERFECT';
  if (e <= thresholds[1]) return 'GREAT';
  if (e <= thresholds[2]) return 'GOOD';
  return 'MISS';
}

function metricError(m: MemberJudgement, metric: Metric): number | null {
  return metric === 'arm' ? m.armErrDeg : metric === 'leg' ? m.legErrDeg : m.timingErrSec;
}

interface Prefix {
  perfect: Uint32Array;
  miss: Uint32Array;
  total: Uint32Array;
}

const prefixCache = new WeakMap<AnalysisModel, Record<Metric, Prefix>>();

function prefixes(model: AnalysisModel): Record<Metric, Prefix> {
  const hit = prefixCache.get(model);
  if (hit) return hit;
  const th = model.analysis.judgements.thresholds;
  const build = (metric: Metric): Prefix => {
    const n = model.windows.length;
    const p: Prefix = { perfect: new Uint32Array(n + 1), miss: new Uint32Array(n + 1), total: new Uint32Array(n + 1) };
    model.windows.forEach((w, i) => {
      let perfect = 0;
      let miss = 0;
      let total = 0;
      for (const m of Object.values(w.members)) {
        const e = metricError(m, metric);
        if (m.abstain || e === null) continue;
        const g = gradeFromAbs(e, th[metric]);
        total++;
        if (g === 'PERFECT') perfect++;
        if (g === 'MISS') miss++;
      }
      p.perfect[i + 1] = p.perfect[i] + perfect;
      p.miss[i + 1] = p.miss[i] + miss;
      p.total[i + 1] = p.total[i] + total;
    });
    return p;
  };
  const out = { arm: build('arm'), leg: build('leg'), timing: build('timing') };
  prefixCache.set(model, out);
  return out;
}

/** Cumulative share of PERFECT / MISS (0..100) for one metric up to and including window `wi`. */
export function cumulativeShare(model: AnalysisModel, metric: Metric, wi: number): { perfect: number; miss: number } | null {
  if (wi < 0) return null;
  const p = prefixes(model)[metric];
  const total = p.total[wi + 1];
  if (!total) return null;
  return { perfect: (100 * p.perfect[wi + 1]) / total, miss: (100 * p.miss[wi + 1]) / total };
}

/** Mean of a team metric over the last `span` scored windows ending at `wi`. */
export function rollingTeam(model: AnalysisModel, wi: number, key: 'arm' | 'leg' | 'timing' | 'formation' | 'total', span = 4): number | null {
  if (wi < 0) return null;
  let sum = 0;
  let n = 0;
  for (let j = Math.max(0, wi - span + 1); j <= wi; j++) {
    const v = model.windows[j].team[key];
    if (v !== null) {
      sum += v;
      n++;
    }
  }
  return n ? sum / n : null;
}

/** Mean absolute error of one metric across members in a window. */
export function meanAbsError(w: JudgementWindow, metric: Metric): number | null {
  let sum = 0;
  let n = 0;
  for (const m of Object.values(w.members)) {
    const e = metricError(m, metric);
    if (m.abstain || e === null) continue;
    sum += Math.abs(e);
    n++;
  }
  return n ? sum / n : null;
}

export interface CompareMode {
  /** Short label for the pill. */
  text: string;
  tone: 'same' | 'mirror' | 'shift' | 'route' | 'excluded' | 'ref';
}

export function compareMode(w: JudgementWindow | null): CompareMode {
  if (!w) return { text: '재생하면 점수가 나와요', tone: 'excluded' };
  const judged = Object.values(w.members).filter((m) => !m.abstain && m.total !== null).length;
  if (w.tags.includes('no-reference')) return { text: '기준 안무가 없는 구간', tone: 'excluded' };
  if (w.team.total === null || judged === 0) return { text: '이 순간은 점수 없음', tone: 'excluded' };
  // reference mode (kc-eval reference comparison): every member is graded against the reference choreography
  if (w.tags.includes('reference')) return { text: `기준 안무와 비교 · ${judged}명`, tone: 'ref' };
  switch (w.pattern) {
    case 'mirror':
      return { text: `좌우 거울 비교 · ${judged}명`, tone: 'mirror' };
    case 'wave':
      return { text: '파도타기 · 시간차 보정', tone: 'shift' };
    case 'canon':
      return { text: '카논 · 시간차 보정', tone: 'shift' };
    case 'transition':
      return { text: '대형 전환 · 동선만 판정', tone: 'route' };
    case 'level':
      return { text: `레벨 · 높이 차이 허용 · ${judged}명`, tone: 'same' };
    default:
      return { text: `같은 동작 · ${judged}명 비교`, tone: 'same' };
  }
}

const NEXT_LABELS: Record<string, string> = {
  unison: '같은 동작',
  mirror: '좌우 거울',
  wave: '파도타기',
  canon: '카논',
  level: '레벨',
  transition: '대형 전환',
};

export function nextChange(model: AnalysisModel, wi: number, t: number): { label: string; inSec: number } | null {
  if (wi < 0) return null;
  const cur = model.windows[wi].pattern;
  for (let j = wi + 1; j < model.windows.length; j++) {
    const p = model.windows[j].pattern;
    if (p !== cur) return { label: p ? NEXT_LABELS[p] ?? p : '구간 종료', inSec: Math.max(0, model.windows[j].t0 - t) };
  }
  return null;
}

export interface SectionInfo {
  label: string;
  progress: number;
  index: number;
  count: number;
}

export function sectionAt(sections: readonly AudioSection[] | undefined, t: number): SectionInfo | null {
  if (!sections || sections.length === 0) return null;
  const starts = sections.map((s) => s.start);
  const i = Math.max(0, floorIndex(starts, t));
  const s = sections[i];
  const span = Math.max(0.001, s.end - s.start);
  return { label: SECTION_LABELS_KO[s.label] ?? s.label, progress: Math.min(1, Math.max(0, (t - s.start) / span)), index: i, count: sections.length };
}

export interface Hud {
  wi: number;
  window: JudgementWindow | null;
  count: { bar: number; count: number } | null;
  teamLive: number | null;
  grade: Grade | null;
  combo: number;
  compare: CompareMode;
  patternLabel: string | null;
  next: { label: string; inSec: number } | null;
  section: SectionInfo | null;
  metrics: Record<Metric | 'formation', number | null>;
  raw: Record<Metric, { meanAbs: number | null; share: { perfect: number; miss: number } | null }>;
  line: string;
}

export function computeHud(model: AnalysisModel, t: number, wi: number, nameOf: (id: string) => string): Hud {
  const w = wi >= 0 ? model.windows[wi] : null;
  const c = countAt(model, t);
  const live = wi >= 0 ? model.liveTeam[wi] : Number.NaN;
  return {
    wi,
    window: w,
    count: c ? { bar: c.bar, count: c.count } : null,
    teamLive: Number.isNaN(live) ? null : live,
    grade: w?.team.grade ?? null,
    combo: wi >= 0 ? model.combo[wi] : 0,
    compare: compareMode(w),
    patternLabel: w?.pattern ? PATTERN_LABELS_KO[w.pattern] ?? w.pattern : null,
    next: nextChange(model, wi, t),
    section: sectionAt(model.analysis.audio.sections, t),
    metrics: {
      arm: rollingTeam(model, wi, 'arm'),
      leg: rollingTeam(model, wi, 'leg'),
      timing: rollingTeam(model, wi, 'timing'),
      formation: rollingTeam(model, wi, 'formation'),
    },
    raw: {
      arm: { meanAbs: w ? meanAbsError(w, 'arm') : null, share: cumulativeShare(model, 'arm', wi) },
      leg: { meanAbs: w ? meanAbsError(w, 'leg') : null, share: cumulativeShare(model, 'leg', wi) },
      timing: { meanAbs: w ? meanAbsError(w, 'timing') : null, share: cumulativeShare(model, 'timing', wi) },
    },
    line: commentary(model, wi, nameOf),
  };
}

/** Lowest team moments (non-overlapping) with the member who dragged the score down. */
export function teamPracticePoints(model: AnalysisModel, limit = 3, minGap = 2): { t: number; bar: number; count: number; total: number; memberId: string | null }[] {
  const cands = model.windows.filter((w) => w.team.total !== null && w.pattern !== 'transition').sort((a, b) => (a.team.total as number) - (b.team.total as number) || a.t0 - b.t0);
  const picked: JudgementWindow[] = [];
  for (const w of cands) {
    if (picked.every((p) => Math.abs(p.t0 - w.t0) >= minGap)) picked.push(w);
    if (picked.length >= limit) break;
  }
  return picked.map((w) => {
    let worst: string | null = null;
    let worstScore = Infinity;
    for (const [id, m] of Object.entries(w.members)) {
      if (m.total !== null && !m.abstain && m.total < worstScore) {
        worstScore = m.total;
        worst = id;
      }
    }
    return { t: w.t0, bar: w.bar, count: w.count, total: w.team.total as number, memberId: worst };
  });
}
