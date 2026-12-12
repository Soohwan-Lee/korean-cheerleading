/**
 * Writes a deterministic synthetic `kc-analysis-v3` JSON (all data invented; for UI development only).
 *
 *   node --experimental-strip-types packages/shared-domain/scripts/make-demo-analysis.ts [--out file] [--members 5] [--duration 20.6] [--fps 15]
 *   node --experimental-strip-types packages/shared-domain/scripts/make-demo-analysis.ts --fixture --out packages/shared-domain/test/fixtures/analysis-v3.min.json
 *
 * `--fixture` emits the tiny 3-member / ~2 s fixture, patched to also exercise null floors,
 * an unassigned tracklet id and an abstained member.
 */
import { writeFileSync } from 'node:fs';
import { makeDemoAnalysis, parseAnalysisV3 } from '../src/index.ts';

const args = process.argv.slice(2);
const flag = (name: string) => args.includes(`--${name}`);
const opt = (name: string): string | undefined => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : undefined;
};

const fixture = flag('fixture');
const analysis = fixture
  ? makeDemoAnalysis({ memberCount: 3, duration: 2.2, analysisFps: 10, precision: 3 })
  : makeDemoAnalysis({
      memberCount: opt('members') ? Number(opt('members')) : undefined,
      duration: opt('duration') ? Number(opt('duration')) : undefined,
      analysisFps: opt('fps') ? Number(opt('fps')) : undefined,
    });

if (fixture) {
  analysis.source.title = 'fixture · 3 members';
  // Exercise optional/nullable parts of the contract.
  analysis.frames[0].people[2].floor = null;
  analysis.frames[1].people[2].id = 't17';
  analysis.frames[1].people[2].occluded = true;
  const w = analysis.judgements.windows[3];
  w.members.m3 = { arm: null, leg: null, timing: null, total: null, grade: null, limbs: {}, armErrDeg: null, legErrDeg: null, timingErrSec: null, abstain: 'occluded' };
  analysis.events.waves.push({ t0: 1.0, t1: 1.6, direction: 'left-to-right', order: ['m1', 'm2', 'm3'], lagSec: [0, 0.19, 0.38], spacingCv: 0.1 });
  analysis.events.transitions.push({ t0: 1.2, t1: 1.9, movers: ['m2'], departSpreadSec: null, arriveSpreadSec: 0.1 });
}

parseAnalysisV3(JSON.parse(JSON.stringify(analysis))); // never write an invalid file
const json = JSON.stringify(analysis);
const out = opt('out');
if (out) {
  writeFileSync(out, json + '\n');
  console.error(`wrote ${out} (${(json.length / 1024).toFixed(0)} KiB, ${analysis.frames.length} frames, ${analysis.members.length} members)`);
} else {
  process.stdout.write(json + '\n');
}
