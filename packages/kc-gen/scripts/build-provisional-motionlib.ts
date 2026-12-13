/**
 * Builds the PROVISIONAL real-motion library from the analysed corpus clips (local data, never commit the output):
 *
 *   node --experimental-strip-types packages/kc-gen/scripts/build-provisional-motionlib.ts [--only id1,id2] [--per-move 40]
 *
 * Reads $KC_MEDIA_ROOT/library/<clipId>/analysis.json (clips with a measured beat grid only) and writes
 * $KC_MEDIA_ROOT/motion-library.provisional.json. Honours $KC_MEDIA_ROOT/motion-curation.json unless --no-curation. Replaced by the analyzer's `kc-analyze motionlib` (A8).
 */
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseAnalysisV3, parseMotionCuration, parseMotionLib } from '../../shared-domain/src/index.ts';
import { buildProvisionalLibrary } from '../src/motionlib-build.ts';

const args = process.argv.slice(2);
const opt = (name: string) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : undefined;
};

const root = process.env.KC_MEDIA_ROOT || path.join(os.homedir(), 'Desktop', 'KC-local');
const libraryDir = path.join(root, 'library');
const only = opt('only')?.split(',');
const clips: { clipId: string; analysis: ReturnType<typeof parseAnalysisV3> }[] = [];
// a fresh install has no library folder yet: that is an empty library, not a crash
for (const clipId of (existsSync(libraryDir) ? readdirSync(libraryDir) : []).sort()) {
  const file = path.join(libraryDir, clipId, 'analysis.json');
  if (!existsSync(file) || (only && !only.includes(clipId))) continue;
  const raw = JSON.parse(readFileSync(file, 'utf8'));
  if (!String(raw?.pipeline?.beats ?? '').includes('beat_this')) {
    console.log(`skip ${clipId}: beat grid is not measured (${raw?.pipeline?.beats})`);
    continue;
  }
  clips.push({ clipId, analysis: parseAnalysisV3(raw) });
  console.log(`read ${clipId}`);
}

// human review (W3c): rejected snippets / bulk exclusions are left out, approved ones kept first, relabels honoured
const curationFile = path.join(root, 'motion-curation.json');
const curation = existsSync(curationFile) && !args.includes('--no-curation') ? parseMotionCuration(JSON.parse(readFileSync(curationFile, 'utf8'))) : undefined;
if (curation) {
  const verdicts = Object.values(curation.snippets);
  console.log(`curation: ${verdicts.filter((v) => v.status === 'approved').length} approved (${verdicts.filter((v) => v.label).length} relabelled), ${verdicts.filter((v) => v.status === 'rejected').length} rejected, ${curation.rules.length} bulk rules`);
}

const { library, report } = buildProvisionalLibrary(clips, { perMove: opt('per-move') ? Number(opt('per-move')) : undefined, curation });
parseMotionLib(library);
const out = path.join(root, 'motion-library.provisional.json');
writeFileSync(out, JSON.stringify(library));
console.log(JSON.stringify({ clips: report.clips, windows: report.windows, rejected: report.rejected, approved: report.approved }));
for (const m of report.moves) console.log(`${m.id.padEnd(22)} snippets=${String(m.snippets).padStart(2)} clips=${m.clips}`);
console.log(`transitions: ${library.transitions.length}  -> ${out} (${(JSON.stringify(library).length / 1e6).toFixed(1)} MB)`);
