/**
 * Re-runnable evidence for the real-phrase generator ("how does the generated routine behave on this library?").
 * Prints Markdown tables (and optionally JSON) with aggregate NUMBERS only: no keypoints, no frames, no clip titles.
 *
 *   node --experimental-strip-types packages/kc-gen/scripts/measure-generation.ts \
 *     [--songs jippunggado,returns] [--seeds kc-2026,kc-a,kc-b,kc-c] [--members 8] [--spread 0.1] \
 *     [--library <motion-library.json>] [--clips id1,id2,...] [--curated] [--allow-level] [--monotony-weight 0.6 (0 = casting before the penalty)] [--label name] [--json out.json]
 *
 * Reads $KC_MEDIA_ROOT/songs/<id>/beats.json and $KC_MEDIA_ROOT/motion-library.json (default root ~/Desktop/KC-local).
 * `--clips` keeps only snippets of those clips (to compare library sizes under the same classifier).
 * Protocol = the W4/W5 re-base: 8 dancers, 칼군무 (spread 0.1), no audio decoding (the analyzer's section labels set the
 * energy via `fallbackBlockEnergy`, as the page does when the audio cannot be decoded), raw library without curation
 * unless `--curated`, "레벨 동작 허용" off. Snap error and foot slide are measured on the output keypoints of dancers
 * 0 / 4 / 7 (same members as before), restricted to the chorus 8-counts or to the whole song.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { applyCuration, parseMotionCuration, parseMotionLib, type MotionLibrary } from '../../shared-domain/src/index.ts';
import {
  applyPhraseLabels,
  barEnergy,
  buildPlayback,
  defaultMemberNames,
  fallbackBlockEnergy,
  generateSongRoutine,
  measureRealization,
  measureVariety,
  planPhrases,
  realizeRoutine,
  songBlocks,
  type PhraseBarInfo,
} from '../src/index.ts';

const args = process.argv.slice(2);
const opt = (name: string) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : undefined;
};
const flag = (name: string) => args.includes(`--${name}`);

const root = process.env.KC_MEDIA_ROOT || path.join(os.homedir(), 'Desktop', 'KC-local');
const songs = (opt('songs') ?? 'jippunggado,returns').split(',');
const seeds = (opt('seeds') ?? 'kc-2026,kc-a,kc-b,kc-c').split(',');
const memberCount = Number(opt('members') ?? 8);
const spread = Number(opt('spread') ?? 0.1);
const label = opt('label') ?? 'run';
const only = opt('clips')?.split(',');
const allowLevel = flag('allow-level');
const monotony = opt('monotony-weight') === undefined ? undefined : Number(opt('monotony-weight'));

let library: MotionLibrary = parseMotionLib(JSON.parse(readFileSync(opt('library') ?? path.join(root, 'motion-library.json'), 'utf8')));
if (flag('curated')) {
  const file = path.join(root, 'motion-curation.json');
  if (existsSync(file)) library = applyCuration(library, parseMotionCuration(JSON.parse(readFileSync(file, 'utf8'))));
}
if (only) {
  const keep = new Set(only);
  const moves = library.moves.map((m) => ({ ...m, snippets: m.snippets.filter((s) => keep.has(s.clipId)) })).filter((m) => m.snippets.length > 0);
  library = { ...library, sources: library.sources.filter((s) => keep.has(s.clipId)), moves, transitions: [] };
}

const libStats = (() => {
  const c = { moves: library.moves.length, snippets: 0, phrase8Snippets: 0, phrase4Snippets: 0, clips: library.sources.length };
  for (const m of library.moves) {
    c.snippets += m.snippets.length;
    if (m.kind === 'phrase' && m.beats === 8) c.phrase8Snippets += m.snippets.length;
    if (m.kind === 'phrase' && m.beats === 4) c.phrase4Snippets += m.snippets.length;
  }
  return c;
})();

interface Cells {
  real: number; // share of (dancer x count) cells from a real phrase
  holds: number;
  snapMedianMs: number;
  snapP90Ms: number;
  snapN: number;
  slideMps: number;
  slideSlidingShare: number;
  bars: number;
  phrase8Bars: number;
  phrase4Bars: number;
  holdBars: number;
  distinctSnippets: number;
  distinctMoves: number;
  backToBack: number;
  motifReuse: number;
  variety: number; // mean distinct poses per 8-count
  monotonousShare: number;
  distinctSequences: number;
  adjacentSameSequence: number;
}
interface Run {
  song: string;
  seed: string;
  bpm: number;
  bars: number;
  chorusBars: number;
  chorus: Cells;
  whole: Cells;
}

function runOne(song: string, seed: string): Run {
  const beats = JSON.parse(readFileSync(path.join(root, 'songs', song, 'beats.json'), 'utf8'));
  const blocks = songBlocks(beats);
  const energy = fallbackBlockEnergy(blocks, beats.sections);
  const sr = generateSongRoutine(beats, { seed, members: defaultMemberNames(memberCount), title: song, energy });
  const infos: PhraseBarInfo[] = sr.routine.bars.map((b, i) => ({ section: b.section, energy: barEnergy(b.section, energy[i]), motifId: b.motifId }));
  const plan = planPhrases(library, infos, { seed, allowLevel, monotonyPenalty: monotony });
  const shown = applyPhraseLabels(sr.routine, plan);
  const real = realizeRoutine(buildPlayback(shown, sr.countTimes), library, { seed, spread, phrases: plan });
  const chorus = sr.routine.bars.flatMap((b, i) => (b.section === 'chorus' ? [i] : []));
  const members = [0, Math.floor(memberCount / 2), memberCount - 1];
  const cells = (bars?: number[]): Cells => {
    const m = measureRealization(real, { members, bars });
    const v = measureVariety(shown, { bars });
    return {
      real: m.phraseShare,
      holds: m.holdShare,
      snapMedianMs: m.snap.medianAbsMs,
      snapP90Ms: m.snap.p90AbsMs,
      snapN: m.snap.n,
      slideMps: m.footSlide.meanMps,
      slideSlidingShare: m.footSlide.slidingShare,
      bars: m.bars,
      phrase8Bars: m.phrase8Bars,
      phrase4Bars: m.phrase4Bars,
      holdBars: m.holdBars,
      distinctSnippets: m.distinctSnippets,
      distinctMoves: m.distinctMoves,
      backToBack: m.backToBackRepeats,
      motifReuse: m.motifReuse,
      variety: v.meanDistinctPoses,
      monotonousShare: v.monotonousShare,
      distinctSequences: v.distinctSequences,
      adjacentSameSequence: v.adjacentSameSequence,
    };
  };
  return { song, seed, bpm: beats.bpm, bars: sr.routine.bars.length, chorusBars: chorus.length, whole: cells(), chorus: cells(chorus) };
}

const runs: Run[] = [];
for (const song of songs) for (const seed of seeds) runs.push(runOne(song, seed));

const f = (x: number, d = 1) => x.toFixed(d);
const pct = (x: number) => `${f(x * 100)}%`;
const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / Math.max(1, xs.length);
const agg = (rs: Run[], pick: (c: Cells) => number, part: 'whole' | 'chorus') => mean(rs.map((r) => pick(r[part])));

console.log(`# ${label}`);
console.log(`library: ${libStats.clips} clips, ${libStats.moves} moves, ${libStats.snippets} snippets (phrase8 ${libStats.phrase8Snippets}, phrase4 ${libStats.phrase4Snippets}); ${memberCount} dancers, spread ${spread}, seeds ${seeds.join(', ')}${allowLevel ? ', level allowed' : ''}, monotony weight ${monotony ?? 'default'}${flag('curated') ? ', curated' : ''}`);
const rows: { name: string; pick: (c: Cells) => number; fmt: (x: number) => string; part: 'whole' | 'chorus' }[] = [
  { name: 'real-phrase cells, chorus', pick: (c) => c.real, fmt: pct, part: 'chorus' },
  { name: 'real-phrase cells, whole song', pick: (c) => c.real, fmt: pct, part: 'whole' },
  { name: 'distinct phrases (snippets) per song', pick: (c) => c.distinctSnippets, fmt: (x) => f(x), part: 'whole' },
  { name: 'distinct moves per song', pick: (c) => c.distinctMoves, fmt: (x) => f(x), part: 'whole' },
  { name: 'distinct 8-count pose sequences', pick: (c) => c.distinctSequences, fmt: (x) => f(x), part: 'whole' },
  { name: 'monotonous 8-counts (>=6 of 8 on one pose), whole', pick: (c) => c.monotonousShare, fmt: pct, part: 'whole' },
  { name: 'monotonous 8-counts, chorus', pick: (c) => c.monotonousShare, fmt: pct, part: 'chorus' },
  { name: 'variety: distinct poses per 8-count, whole', pick: (c) => c.variety, fmt: (x) => f(x, 2), part: 'whole' },
  { name: 'variety: distinct poses per 8-count, chorus', pick: (c) => c.variety, fmt: (x) => f(x, 2), part: 'chorus' },
  { name: 'back-to-back repeats (same move in the next 8-count)', pick: (c) => c.backToBack, fmt: (x) => f(x), part: 'whole' },
  { name: 'adjacent identical pose sequences', pick: (c) => c.adjacentSameSequence, fmt: (x) => f(x), part: 'whole' },
  { name: 'snap |error| median ms, chorus', pick: (c) => c.snapMedianMs, fmt: (x) => f(x), part: 'chorus' },
  { name: 'snap |error| p90 ms, chorus', pick: (c) => c.snapP90Ms, fmt: (x) => f(x), part: 'chorus' },
  { name: 'snap count n, chorus (3 dancers)', pick: (c) => c.snapN, fmt: (x) => f(x, 0), part: 'chorus' },
  { name: 'foot slide mean m/s, whole', pick: (c) => c.slideMps, fmt: (x) => f(x, 3), part: 'whole' },
  { name: 'foot sliding share (>0.25 m/s), whole', pick: (c) => c.slideSlidingShare, fmt: pct, part: 'whole' },
];
const header = ['metric', ...songs.flatMap((s) => [`${s} ${seeds[0]}`, `${s} mean of ${seeds.length}`])];
console.log(`\n| ${header.join(' | ')} |\n|${header.map(() => '---').join('|')}|`);
for (const row of rows) {
  const cols = songs.flatMap((s) => {
    const rs = runs.filter((r) => r.song === s);
    return [row.fmt(rs[0][row.part] ? row.pick(rs[0][row.part]) : NaN), row.fmt(agg(rs, row.pick, row.part))];
  });
  console.log(`| ${row.name} | ${cols.join(' | ')} |`);
}
console.log(`\nbars per song: ${songs.map((s) => `${s} ${runs.find((r) => r.song === s)!.bars} (chorus ${runs.find((r) => r.song === s)!.chorusBars})`).join(', ')}`);

const out = opt('json');
if (out) writeFileSync(out, JSON.stringify({ label, library: libStats, memberCount, spread, seeds, songs, runs }, null, 1));
