import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { silhouetteShapes } from '../src/lib/create/silhouette.ts';

const lib = JSON.parse(readFileSync(new URL('../../../packages/shared-domain/test/fixtures/motion-lib.min.json', import.meta.url), 'utf8'));
const frame = lib.moves.find((m: { pose: string }) => m.pose === 't').snippets[0].kp[12];

test('silhouette: finite polygons, pom-poms are drawn last and stay small compared with the torso', () => {
  const shapes = silhouetteShapes(frame);
  assert.ok(shapes.length > 15);
  for (const s of shapes) for (const p of s.pts) assert.ok(Number.isFinite(p.x) && Number.isFinite(p.y), s.part);
  const roles = shapes.map((s) => s.role);
  assert.equal(roles.lastIndexOf('pom') > roles.indexOf('top'), true);
  assert.ok(['pom', 'pomCore'].includes(roles[roles.length - 1]));
  const width = (pts: { x: number }[]) => Math.max(...pts.map((p) => p.x)) - Math.min(...pts.map((p) => p.x));
  const pom = shapes.find((s) => s.part === 'pom-l')!;
  const torso = shapes.find((s) => s.part === 'torso')!;
  assert.ok(width(pom.pts) < 0.5 * width(torso.pts) + 0.3, 'pom-pom does not swallow the body');
});

test('silhouette: skirt hem swings with sway, widens with flare, and always hangs below the hips', () => {
  const hemX = (o: object) => {
    const s = silhouetteShapes(frame, o).find((p) => p.part === 'skirt')!;
    const xs = s.pts.map((p) => p.x);
    return { mid: (Math.max(...xs) + Math.min(...xs)) / 2, width: Math.max(...xs) - Math.min(...xs), bottom: Math.min(...s.pts.map((p) => p.y)) };
  };
  const rest = hemX({});
  assert.ok(hemX({ skirtSway: 0.15 }).mid > rest.mid + 0.05);
  assert.ok(hemX({ skirtSway: -0.15 }).mid < rest.mid - 0.05);
  assert.ok(hemX({ skirtFlare: 0.3 }).width > rest.width * 1.15);
  assert.ok(rest.bottom < -0.3, 'hem below the hip line');
});
