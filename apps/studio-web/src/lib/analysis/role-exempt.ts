import type { IdsV1, RoleExemptEntry } from '@kc/shared-domain';
import { describeIssue } from './drill.ts';
import { formatBarCount } from './format.ts';
import type { AnalysisModel } from './model.ts';

/** What the user (ids.json) says about a member the analyzer flagged. */
export type RoleState = 'suggested' | 'confirmed' | 'dismissed';
export type RoleDecision = 'exempt' | 'include' | 'reset';

export interface RoleCard {
  member: string;
  /** user decision from ids.json; `suggested` = nothing decided yet */
  state: RoleState;
  /** analysis.json already reflects `state` (false until `kc-analyze reapply` ran after the decision) */
  applied: boolean;
  /** the analyzer's evidence (null when the analyzer no longer flags the member, e.g. right after a confirmation) */
  entry: RoleExemptEntry | null;
}

/** Decision state of one member: ids.json wins over what the (possibly older) analysis says. */
export function roleStateOf(member: string, ids: IdsV1): RoleState {
  if (ids.roleExempt?.includes(member)) return 'confirmed';
  if (ids.roleInclude?.includes(member)) return 'dismissed';
  return 'suggested';
}

/**
 * Cards for the role-exempt banner: every member the analyzer flagged or the user decided about, in member order.
 * A flagged member that is merely `suggested` and graded gets a card; nothing else is invented.
 */
export function roleCards(entries: readonly RoleExemptEntry[] | undefined, ids: IdsV1, memberOrder: readonly string[]): RoleCard[] {
  const byMember = new Map((entries ?? []).map((e) => [e.member, e]));
  const wanted = new Set<string>([...byMember.keys(), ...(ids.roleExempt ?? []), ...(ids.roleInclude ?? [])]);
  const order = (m: string) => {
    const i = memberOrder.indexOf(m);
    return i < 0 ? Number.MAX_SAFE_INTEGER : i;
  };
  const cards: RoleCard[] = [];
  for (const member of wanted) {
    if (!memberOrder.includes(member)) continue; // ids.json names a member this analysis does not have
    const state = roleStateOf(member, ids);
    const entry = byMember.get(member) ?? null;
    // after an undo the analysis still says confirmed/dismissed until the reapply is done: the card stays (applied = false)
    cards.push({ member, state, applied: entry?.status === state, entry });
  }
  return cards.sort((a, b) => order(a.member) - order(b.member));
}

/**
 * Members the user confirmed as a different role (ids.json): not graded, shown greyed with a tag, never hidden.
 * The value says whether analysis.json already reflects it (false = the reapply has not finished yet).
 */
export function roleExemptMembers(entries: readonly RoleExemptEntry[] | undefined, ids: IdsV1): Map<string, boolean> {
  const out = new Map<string, boolean>();
  for (const m of ids.roleExempt ?? []) out.set(m, (entries ?? []).some((e) => e.member === m && e.status === 'confirmed'));
  return out;
}

/** Immutable ids.json edit for one decision. `reset` removes the member from both lists (back to "suggested"). */
export function withRoleDecision(ids: IdsV1, member: string, decision: RoleDecision): IdsV1 {
  const exempt = (ids.roleExempt ?? []).filter((m) => m !== member);
  const include = (ids.roleInclude ?? []).filter((m) => m !== member);
  if (decision === 'exempt') exempt.push(member);
  if (decision === 'include') include.push(member);
  const next: IdsV1 = { ...ids };
  delete next.roleExempt;
  delete next.roleInclude;
  if (exempt.length) next.roleExempt = exempt;
  if (include.length) next.roleInclude = include;
  return next;
}

const pct = (v: number) => `${Math.round(v * 100)}%`;

/** "어긋난 구간 58% vs 다른 단원 20%", or null without evidence. */
export function evidenceText(entry: RoleExemptEntry | null): string | null {
  if (!entry || entry.frac === null) return null;
  return entry.othersMedian === null ? `어긋난 구간 ${pct(entry.frac)}` : `어긋난 구간 ${pct(entry.frac)} vs 다른 단원 ${pct(entry.othersMedian)}`;
}

export interface ExampleWindow {
  t: number;
  bar: number;
  count: number;
  where: string;
  /** "양팔 116° 차이" */
  detail: string;
  errDeg: number;
}

/**
 * Up to `n` moments where the member differs most from the group (largest worst-arm error), at least `minGap`
 * seconds apart, in time order: what the user needs to see to decide whether this is a different role.
 */
export function exampleWindows(model: AnalysisModel, member: string, n = 3, minGap = 3): ExampleWindow[] {
  const cands = model.windows
    .map((w) => ({ w, m: w.members[member] }))
    .filter((c) => c.m && c.m.armErrDeg !== null)
    .sort((a, b) => Math.abs(b.m.armErrDeg as number) - Math.abs(a.m.armErrDeg as number) || a.w.t0 - b.w.t0);
  const picked: typeof cands = [];
  for (const c of cands) {
    if (picked.every((p) => Math.abs(p.w.t0 - c.w.t0) >= minGap)) picked.push(c);
    if (picked.length >= n) break;
  }
  return picked
    .sort((a, b) => a.w.t0 - b.w.t0)
    .map(({ w, m }) => ({ t: w.t0, bar: w.bar, count: w.count, where: formatBarCount(w.bar, w.count), detail: describeIssue(model, m), errDeg: Math.abs(m.armErrDeg as number) }));
}
