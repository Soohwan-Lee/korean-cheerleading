import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  CROPS_SCHEMA,
  OVERLAY_JOINTS,
  OVERLAY_MISSING,
  OVERLAY_SCALE,
  OVERLAY_SCHEMA,
  OverlayParseError,
  cropCellRect,
  decodeOverlay,
  overlayByteLength,
  parseCropsManifest,
  parseOverlayHeader,
} from '../src/lib/sheet/overlay.ts';

function makeHeader(overrides: Record<string, unknown> = {}) {
  return {
    schema: OVERLAY_SCHEMA,
    window: 'clip-01_002-010_f30',
    fps: 30,
    frames: 3,
    t0: 2.0,
    video: { width: 1920, height: 1080 },
    members: ['1', '2'],
    joints: ['nose', 'l_shoulder', 'r_shoulder'],
    scale: OVERLAY_SCALE,
    missing: OVERLAY_MISSING,
    source: 'sam3d-body-fast',
    ...overrides,
  };
}

function encodeCoords(values: number[]): ArrayBuffer {
  const buf = new ArrayBuffer(values.length * 2);
  const dv = new DataView(buf);
  values.forEach((v, i) => dv.setInt16(i * 2, v, true));
  return buf;
}

test('parseOverlayHeader validates header and fills default scale/missing', () => {
  const raw = makeHeader();
  delete (raw as Record<string, unknown>).scale;
  delete (raw as Record<string, unknown>).missing;
  const h = parseOverlayHeader(raw);
  assert.equal(h.schema, OVERLAY_SCHEMA);
  assert.equal(h.fps, 30);
  assert.equal(h.frames, 3);
  assert.equal(h.t0, 2.0);
  assert.deepEqual(h.members, ['1', '2']);
  assert.equal(h.scale, 30000);
  assert.equal(h.missing, -1);
  assert.equal(h.source, 'sam3d-body-fast');
  assert.equal(OVERLAY_JOINTS.length, 19);
});

test('parseOverlayHeader rejects malformed headers with readable paths', () => {
  const cases: [Record<string, unknown>, string][] = [
    [makeHeader({ schema: 'wrong' }), 'schema'],
    [makeHeader({ fps: 0 }), 'fps'],
    [makeHeader({ frames: -1 }), 'frames'],
    [makeHeader({ t0: Number.NaN }), 't0'],
    [makeHeader({ video: { width: 0, height: 1080 } }), 'video.width'],
    [makeHeader({ members: [] }), 'members'],
    [makeHeader({ members: ['1', '1'] }), 'members[1]'],
    [makeHeader({ joints: ['nose', ''] }), 'joints[1]'],
    [makeHeader({ scale: 40000 }), 'scale'],
    [makeHeader({ missing: 0 }), 'missing'],
  ];
  for (const [bad, expectedPath] of cases) {
    assert.throws(
      () => parseOverlayHeader(bad),
      (err: unknown) => err instanceof OverlayParseError && err.path === expectedPath,
    );
  }
});

test('decodeOverlay reads little-endian int16 coords, missing sentinels, and frame timing', () => {
  const header = parseOverlayHeader(makeHeader({ frames: 2, members: ['1', '2'], joints: ['nose', 'l_wrist'] }));
  // shape (2 frames, 2 members, 2 joints, 2 coords) = 16 int16 values = 32 bytes
  assert.equal(overlayByteLength(header), 32);
  const buf = encodeCoords([
    // frame 0: member 1 (nose=[0.5, 0.25], l_wrist=missing), member 2 (nose=[0, 1], l_wrist=[0.75, 0.5])
    15000, 7500, -1, -1, 0, 30000, 22500, 15000,
    // frame 1: member 1 (nose=[0.6, 0.3], l_wrist=[0.4, 0.2]), member 2 (all missing)
    18000, 9000, 12000, 6000, -1, -1, -1, -1,
  ]);
  const ov = decodeOverlay(buf, header);

  assert.equal(ov.memberIndex('1'), 0);
  assert.equal(ov.memberIndex('2'), 1);
  assert.equal(ov.memberIndex('9'), -1);
  assert.equal(ov.jointIndex('l_wrist'), 1);
  assert.equal(ov.jointIndex('unknown'), -1);

  assert.deepEqual(ov.joint(0, 0, 0), [0.5, 0.25]);
  assert.equal(ov.joint(0, 0, 1), null);
  assert.deepEqual(ov.joint(0, 1, 0), [0, 1]);
  assert.deepEqual(ov.joint(0, 1, 1), [0.75, 0.5]);
  assert.equal(ov.joint(2, 0, 0), null);

  const f1 = ov.frame(1)!;
  assert.equal(f1.length, 2);
  assert.ok(Math.abs(f1[0][0]![0] - 0.6) < 1e-6 && Math.abs(f1[0][0]![1] - 0.3) < 1e-6);
  assert.deepEqual(f1[1], [null, null]);
  assert.equal(ov.frame(-1), null);
  assert.equal(ov.frame(2), null);
  assert.equal(ov.memberFrame(0, 5), null);

  // Timing helpers
  assert.ok(Math.abs(ov.frameTime(0) - 2.0) < 1e-9);
  assert.ok(Math.abs(ov.frameTime(1) - (2.0 + 1 / 30)) < 1e-9);
  assert.equal(ov.frameIndexAt(2.0), 0);
  assert.equal(ov.frameIndexAt(2.0 + 1 / 30), 1);
  assert.equal(ov.frameIndexAt(1.5), -1);
  assert.equal(ov.frameIndexAt(3.0), -1);
  assert.equal(ov.atTime(2.0)?.fi, 0);
  assert.equal(ov.atTime(10.0), null);
});

test('decodeOverlay honours non-zero byteOffset views and rejects wrong byte lengths', () => {
  const header = parseOverlayHeader(makeHeader({ frames: 1, members: ['1'], joints: ['nose'] }));
  const padded = new Uint8Array(7);
  // Write little-endian [6000, 15000] starting at odd offset 3
  const dv = new DataView(padded.buffer, 3, 4);
  dv.setInt16(0, 6000, true);
  dv.setInt16(2, 15000, true);
  const sub = padded.subarray(3, 7);

  const ov = decodeOverlay(sub, header);
  assert.deepEqual(ov.joint(0, 0, 0), [0.2, 0.5]);

  assert.throws(
    () => decodeOverlay(new ArrayBuffer(2), header),
    (err: unknown) => err instanceof OverlayParseError && err.path === 'buffer',
  );
});

test('parseCropsManifest and cropCellRect validate manifest and resolve sprite rects', () => {
  const manifest = parseCropsManifest({
    schema: CROPS_SCHEMA,
    window: 'clip-01_000-010',
    cell: { width: 120, height: 200 },
    cols: 8,
    rows: ['1', '2', '3'],
    refMember: '2',
    bars: {
      '0': {
        file: 'bar-0.jpg',
        frames: [null, null, 10, 15, 20, 25, 30, 35],
        times: [null, null, 0.667, 1.0, 1.333, 1.667, 2.0, 2.333],
        empty: [
          [0, 0],
          [0, 1],
          [1, 0],
          [1, 1],
          [2, 0],
          [2, 1],
          [2, 5],
        ],
      },
    },
  });

  assert.equal(manifest.refMember, '2');
  // Empty cell -> null
  assert.equal(cropCellRect(manifest, 0, '1', 1), null);
  assert.equal(cropCellRect(manifest, 0, '3', 6), null);
  // Present cell -> exact sprite offset
  assert.deepEqual(cropCellRect(manifest, 0, '2', 3), {
    file: 'bar-0.jpg',
    x: 240,
    y: 200,
    width: 120,
    height: 200,
    frame: 10,
  });
  // Out of range count or unknown member/bar -> null
  assert.equal(cropCellRect(manifest, 99, '1', 3), null);
  assert.equal(cropCellRect(manifest, 0, '9', 3), null);
  assert.equal(cropCellRect(manifest, 0, '1', 9), null);

  // Rejects bad empty row index and unknown refMember
  assert.throws(
    () =>
      parseCropsManifest({
        schema: CROPS_SCHEMA,
        window: 'w',
        cell: { width: 120, height: 200 },
        cols: 8,
        rows: ['1'],
        refMember: '2',
        bars: {},
      }),
    (err: unknown) => err instanceof OverlayParseError && err.path === 'refMember',
  );
  assert.throws(
    () =>
      parseCropsManifest({
        schema: CROPS_SCHEMA,
        window: 'w',
        cell: { width: 120, height: 200 },
        cols: 8,
        rows: ['1'],
        refMember: null,
        bars: {
          '1': { file: 'bar-1.jpg', frames: Array(8).fill(0), empty: [[1, 0]] },
        },
      }),
    (err: unknown) => err instanceof OverlayParseError && err.path === 'bars["1"].empty[0][0]',
  );
});
