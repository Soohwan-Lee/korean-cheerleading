import type { AnalysisAudio } from '@kc/shared-domain';

/** File stem -> URL-safe id (keeps Hangul so Korean file names stay readable). */
export function slugify(stem: string): string {
  const slug = stem
    .normalize('NFC')
    .toLowerCase()
    .replace(/[^a-z0-9\u3131-\u318e\uac00-\ud7a3]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80)
    .replace(/-+$/g, '');
  return slug || 'song';
}

/** `base` for `n <= 1`, else `base-2`, `base-3`, ... bounded to 80 chars so `isValidSongId` always holds. */
export function songIdWithSuffix(base: string, n: number): string {
  const clean = base.slice(0, 80).replace(/-+$/g, '') || 'song';
  if (n <= 1) return clean;
  const suffix = `-${n}`;
  const head = clean.slice(0, Math.max(1, 80 - suffix.length)).replace(/-+$/g, '') || 'song';
  return `${head}${suffix}`;
}

export const isValidSongId = (id: string) => /^[a-z0-9\u3131-\u318e\uac00-\ud7a3-]{1,80}$/.test(id) && !id.includes('..');


/** Checks the fields the generator needs; the file comes from `kc-analyze audio` (same fields as `kc-analysis-v3.audio`). */
export function parseBeats(value: unknown): AnalysisAudio {
  const o = value as Record<string, unknown> | null;
  if (!o || typeof o !== 'object') throw new TypeError('beats.json must be an object');
  const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
  if (!finite(o.bpm) || o.bpm <= 0) throw new TypeError('beats.json: bpm must be a positive number');
  if (!Array.isArray(o.beats) || !o.beats.every(finite)) throw new TypeError('beats.json: beats must be numbers');
  if (!Array.isArray(o.counts) || o.counts.length === 0) throw new TypeError('beats.json: counts is empty');
  const counts = o.counts.map((c, i) => {
    const e = c as Record<string, unknown>;
    if (!e || !finite(e.t) || !Number.isInteger(e.bar) || !Number.isInteger(e.count) || (e.count as number) < 1 || (e.count as number) > 8) {
      throw new TypeError(`beats.json: counts[${i}] is invalid`);
    }
    return { t: e.t, bar: e.bar as number, count: e.count as number };
  });
  const sections = Array.isArray(o.sections)
    ? o.sections.flatMap((s) => {
        const e = s as Record<string, unknown>;
        return finite(e?.start) && finite(e?.end) && typeof e?.label === 'string' ? [{ start: e.start, end: e.end, label: e.label }] : [];
      })
    : undefined;
  return {
    bpm: o.bpm,
    beats: o.beats as number[],
    downbeats: Array.isArray(o.downbeats) ? (o.downbeats as unknown[]).filter(finite) : [],
    countOffset: finite(o.countOffset) ? o.countOffset : 0,
    counts,
    ...(sections ? { sections } : {}),
  };
}

