import type { IdsV1, Member } from '@kc/shared-domain';

export interface ResolvedId {
  /** Display id after split + merge. */
  id: string;
  excluded: boolean;
}

/** Applies `kc-ids-v1` overrides to a person id at time `t` (split -> merge -> exclude). */
export function resolveId(rawId: string, t: number, ids: IdsV1): ResolvedId {
  let id = rawId;
  // same order and chaining as the analyzer (identity.apply_overrides): each split sees the label the previous ones left
  for (const s of ids.split) if (s.id === id && t >= s.at) id = s.newId;
  for (let hops = 0; hops < 6; hops++) {
    const hit = ids.merge.find(([from]) => from === id);
    if (!hit || hit[1] === id) break;
    id = hit[1];
  }
  return { id, excluded: ids.exclude.includes(rawId) || ids.exclude.includes(id) };
}

export function isTracklet(id: string): boolean {
  return /^t\d+$/.test(id);
}

/** Display name: user rename > analyzer name > "N번". */
export function memberName(member: Pick<Member, 'id' | 'name' | 'label'>, ids: IdsV1): string {
  return ids.rename[member.id]?.trim() || member.name || `${member.label}번`;
}

export function idsEqual(a: IdsV1, b: IdsV1): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

export function idsIsEmpty(ids: IdsV1): boolean {
  return ids.merge.length === 0 && ids.split.length === 0 && ids.exclude.length === 0 && Object.keys(ids.rename).length === 0 && !ids.roleExempt?.length && !ids.roleInclude?.length;
}

/** Immutable edit helpers used by the ID editor. */
export function withMerge(ids: IdsV1, from: string, to: string): IdsV1 {
  return { ...ids, merge: [...ids.merge.filter(([f]) => f !== from), [from, to]], exclude: ids.exclude.filter((e) => e !== from) };
}

export function withExclude(ids: IdsV1, id: string, excluded: boolean): IdsV1 {
  const rest = ids.exclude.filter((e) => e !== id);
  return { ...ids, exclude: excluded ? [...rest, id] : rest };
}

export function withRename(ids: IdsV1, id: string, name: string): IdsV1 {
  const rename = { ...ids.rename };
  if (name.trim()) rename[id] = name.trim();
  else delete rename[id];
  return { ...ids, rename };
}

export function withSplit(ids: IdsV1, id: string, at: number, newId: string): IdsV1 {
  return { ...ids, split: [...ids.split, { id, at: Math.round(at * 1000) / 1000, newId }] };
}

export function nextMemberId(existing: readonly string[]): string {
  let max = 0;
  for (const id of existing) {
    const m = /^m(\d+)$/.exec(id);
    if (m) max = Math.max(max, Number(m[1]));
  }
  return `m${max + 1}`;
}
