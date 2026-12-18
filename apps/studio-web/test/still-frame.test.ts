import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { OVERLAY_MISSING, OVERLAY_SCALE, OVERLAY_SCHEMA } from '../src/lib/sheet/overlay.ts';
import { getMemberStillMeta, resolveMemberStill } from '../src/lib/server/still-frame.ts';

const JOINTS = [
  'nose',
  'l_shoulder',
  'r_shoulder',
  'l_elbow',
  'r_elbow',
  'l_wrist',
  'r_wrist',
  'l_middle_tip',
  'r_middle_tip',
  'l_hip',
  'r_hip',
  'l_ankle',
  'r_ankle',
] as const;

function standingPose(cx: number, cy = 0.6): Record<string, [number, number]> {
  return {
    nose: [cx, cy - 0.14],
    l_shoulder: [cx + 0.02, cy - 0.11],
    r_shoulder: [cx - 0.02, cy - 0.11],
    l_elbow: [cx + 0.025, cy - 0.06],
    r_elbow: [cx - 0.025, cy - 0.06],
    l_wrist: [cx + 0.025, cy - 0.02],
    r_wrist: [cx - 0.025, cy - 0.02],
    l_middle_tip: [cx + 0.028, cy - 0.01],
    r_middle_tip: [cx - 0.028, cy - 0.01],
    l_hip: [cx + 0.015, cy - 0.01],
    r_hip: [cx - 0.015, cy - 0.01],
    l_ankle: [cx + 0.012, cy + 0.25],
    r_ankle: [cx - 0.012, cy + 0.25],
  };
}

async function writeFixtureClip(root: string, clipId: string, opts: { withVideo?: boolean } = {}) {
  const dir = path.join(root, 'library', clipId);
  await mkdir(dir, { recursive: true });

  const sheet = {
    schema: 'kc-sheet-v1',
    window: `${clipId}_000-010_f10`,
    fps: 10,
    refMember: '1',
    video: { width: 1920, height: 1080 },
    members: ['1', '2'],
    counts: [
      {
        t: 0.5,
        bar: 1,
        count: 1,
        cells: {
          '1': { L: 'T side', R: 'T side', refL: 'T side', refR: 'T side', relL: 'match', relR: 'match', box: [0.25, 0.45, 0.35, 0.8] },
          '2': { L: null, R: null, refL: 'T side', refR: 'T side', relL: null, relR: null, box: null },
        },
      },
      {
        t: 1.0,
        bar: 1,
        count: 2,
        cells: {
          '1': { L: 'T side', R: 'T side', refL: 'T side', refR: 'T side', relL: 'match', relR: 'match', box: [0.25, 0.45, 0.35, 0.8] },
          '2': { L: null, R: null, refL: 'T side', refR: 'T side', relL: null, relR: null, box: null },
        },
      },
    ],
    parts: {},
    summary: { '1': { judged: 4, match: 1, matchOrNear: 1 } },
  };
  await writeFile(path.join(dir, 'sheet.json'), JSON.stringify(sheet), 'utf8');

  const frames = 20;
  const members = ['1', '2'];
  const header = {
    schema: OVERLAY_SCHEMA,
    window: sheet.window,
    fps: 10,
    frames,
    t0: 0,
    video: { width: 1920, height: 1080 },
    members,
    joints: [...JOINTS],
    scale: OVERLAY_SCALE,
    missing: OVERLAY_MISSING,
  };
  await writeFile(path.join(dir, 'overlay.json'), JSON.stringify(header), 'utf8');

  const buf = Buffer.alloc(frames * members.length * JOINTS.length * 4);
  const pose1 = standingPose(0.3, 0.65);
  let off = 0;
  for (let fi = 0; fi < frames; fi++) {
    for (const m of members) {
      for (const j of JOINTS) {
        const pt = m === '1' ? pose1[j] : null;
        if (!pt) {
          buf.writeInt16LE(OVERLAY_MISSING, off);
          buf.writeInt16LE(OVERLAY_MISSING, off + 2);
        } else {
          buf.writeInt16LE(Math.round(pt[0] * OVERLAY_SCALE), off);
          buf.writeInt16LE(Math.round(pt[1] * OVERLAY_SCALE), off + 2);
        }
        off += 4;
      }
    }
  }
  await writeFile(path.join(dir, 'overlay.bin'), buf);

  await writeFile(
    path.join(dir, 'analysis.json'),
    JSON.stringify({ source: { videoFile: 'video.mp4', duration: 10.0 } }),
    'utf8',
  );

  if (opts.withVideo !== false) {
    await writeFile(path.join(dir, 'video.mp4'), Buffer.from('dummy-video-bytes'));
  }
}

test('resolveMemberStill and getMemberStillMeta validate inputs (400/404) and agree on full/upper crops', async () => {
  const prevRoot = process.env.KC_MEDIA_ROOT;
  const tmpRoot = await mkdtemp(path.join(os.tmpdir(), 'kc-still-frame-'));
  process.env.KC_MEDIA_ROOT = tmpRoot;
  try {
    await writeFixtureClip(tmpRoot, 'clip-fixture-1', { withVideo: true });
    await writeFixtureClip(tmpRoot, 'clip-novideo', { withVideo: false });

    // 400 validation errors
    const badClip = await resolveMemberStill('../escape', '0.5', '1', '480');
    assert.equal(badClip.ok, false);
    if (!badClip.ok) assert.equal(badClip.status, 400);

    const badMember = await resolveMemberStill('clip-fixture-1', '0.5', '../1', '480');
    assert.equal(badMember.ok, false);
    if (!badMember.ok) assert.equal(badMember.status, 400);

    const missingT = await resolveMemberStill('clip-fixture-1', null, '1', '480');
    assert.equal(missingT.ok, false);
    if (!missingT.ok) assert.equal(missingT.status, 400);

    const negT = await resolveMemberStill('clip-fixture-1', '-1', '1', '480');
    assert.equal(negT.ok, false);
    if (!negT.ok) assert.equal(negT.status, 400);

    const badH = await resolveMemberStill('clip-fixture-1', '0.5', '1', '0');
    assert.equal(badH.ok, false);
    if (!badH.ok) assert.equal(badH.status, 400);

    const badCrop = await resolveMemberStill('clip-fixture-1', '0.5', '1', '480', 'head');
    assert.equal(badCrop.ok, false);
    if (!badCrop.ok) assert.equal(badCrop.status, 400);

    const badSide = await resolveMemberStill('clip-fixture-1', '0.5', '1', '480', 'upper', 'left');
    assert.equal(badSide.ok, false);
    if (!badSide.ok) assert.equal(badSide.status, 400);

    const unknownMember = await resolveMemberStill('clip-fixture-1', '0.5', '99', '480');
    assert.equal(unknownMember.ok, false);
    if (!unknownMember.ok) assert.equal(unknownMember.status, 400);

    const pastDuration = await resolveMemberStill('clip-fixture-1', '25', '1', '480');
    assert.equal(pastDuration.ok, false);
    if (!pastDuration.ok) assert.equal(pastDuration.status, 400);

    // 404 cases
    const missingSheet = await resolveMemberStill('clip-does-not-exist', '0.5', '1', '480');
    assert.equal(missingSheet.ok, false);
    if (!missingSheet.ok) assert.equal(missingSheet.status, 404);

    const noVideo = await resolveMemberStill('clip-novideo', '0.5', '1', '480');
    assert.equal(noVideo.ok, false);
    if (!noVideo.ok) assert.equal(noVideo.status, 404);

    const invisibleMember = await resolveMemberStill('clip-fixture-1', '0.5', '2', '480');
    assert.equal(invisibleMember.ok, false);
    if (!invisibleMember.ok) assert.equal(invisibleMember.status, 404);

    // Agreement between resolveMemberStill (used by /still) and getMemberStillMeta (used by /still-meta)
    for (const [crop, side] of [
      ['full', null],
      ['upper', 'R'],
      ['upper', 'L'],
    ] as const) {
      const [stillRes, metaRes] = await Promise.all([
        resolveMemberStill('clip-fixture-1', '0.5', '1', '480', crop, side),
        getMemberStillMeta('clip-fixture-1', '0.5', '1', '480', crop, side),
      ]);
      assert.equal(stillRes.ok, true);
      assert.equal(metaRes.ok, true);
      if (stillRes.ok && metaRes.ok) {
        assert.deepEqual(metaRes.meta.crop, stillRes.data.crop);
        assert.deepEqual(metaRes.meta.out, stillRes.data.out);
        assert.equal(metaRes.meta.t, stillRes.data.extractT);
        assert.deepEqual(metaRes.meta.video, stillRes.data.video);
        assert.deepEqual(metaRes.meta.joints, stillRes.data.joints);
        assert.deepEqual(metaRes.meta.points, stillRes.data.points);
        assert.equal(metaRes.meta.crop.x % 2, 0);
        assert.equal(metaRes.meta.crop.y % 2, 0);
        assert.equal(metaRes.meta.crop.width % 2, 0);
        assert.equal(metaRes.meta.crop.height % 2, 0);
      }
    }

    // Upper crop is tighter vertically than full crop
    const fullMeta = await getMemberStillMeta('clip-fixture-1', '0.5', '1', '480', 'full', null);
    const upperMeta = await getMemberStillMeta('clip-fixture-1', '0.5', '1', '480', 'upper', 'R');
    assert.ok(fullMeta.ok && upperMeta.ok);
    if (fullMeta.ok && upperMeta.ok) {
      assert.ok(upperMeta.meta.crop.height < fullMeta.meta.crop.height);
    }
  } finally {
    if (prevRoot === undefined) delete process.env.KC_MEDIA_ROOT;
    else process.env.KC_MEDIA_ROOT = prevRoot;
    await rm(tmpRoot, { recursive: true, force: true });
  }
});
