import assert from 'node:assert/strict';
import test from 'node:test';
import { emptyCuration, type MotionSnippet } from '@kc/shared-domain';
import {
  computeFinePeaks,
  nextSeekTarget,
  pickInitialSongId,
  shiftCountOffset,
  stageStatusMessage,
  type SongInfo,
} from '../src/lib/create/studio.ts';
import {
  arrivalTime,
  findVerticalNeighbor,
  nextDigit,
  nextFocusAfterDecision,
  stillUrl,
  summarizeProgress,
  viewFraction,
  withExcludeMemberRule,
  withSnippetEntry,
  withoutRuleAt,
} from '../src/lib/create/review.ts';

function fakeSnippet(id: string, overrides: Partial<MotionSnippet> = {}): MotionSnippet {
  return {
    id,
    clipId: 'clip-01',
    member: 'm1',
    t0: 10,
    t1: 12,
    quality: 0.9,
    snapAt: 0.3,
    kp: [],
    ...overrides,
  };
}

// ---- lib/create/studio.ts ----------------------------------------------------------------------

test('pickInitialSongId follows priority: explicit > current > wanted > hasBeats > first', () => {
  const songs: SongInfo[] = [
    { songId: 'a', title: 'A', hasBeats: false, command: '' },
    { songId: 'b', title: 'B', hasBeats: true, command: '' },
    { songId: 'c', title: 'C', hasBeats: true, command: '' },
  ];
  assert.equal(pickInitialSongId(songs, 'b', 'c', 'a'), 'a');
  assert.equal(pickInitialSongId(songs, 'b', 'c'), 'b');
  assert.equal(pickInitialSongId(songs, null, 'c'), 'c');
  assert.equal(pickInitialSongId(songs, null, 'missing'), 'b');
  assert.equal(pickInitialSongId([songs[0]], null, null), 'a');
  assert.equal(pickInitialSongId([], null, null), null);
});

test('shiftCountOffset wraps positive and negative deltas into 0..7', () => {
  assert.equal(shiftCountOffset(0, 1), 1);
  assert.equal(shiftCountOffset(7, 1), 0);
  assert.equal(shiftCountOffset(0, -1), 7);
  assert.equal(shiftCountOffset(2, -10), 0);
});

test('computeFinePeaks subdivides each count into 4 slices and normalizes peaks', () => {
  const samples = new Float32Array(800);
  samples[50] = 0.25;
  samples[450] = 1.0;
  const peaks = computeFinePeaks({ samples, sampleRate: 100, duration: 8 }, [{ end: 8 }], [0, 4]);
  assert.ok(peaks);
  assert.equal(peaks.length, 8);
  assert.equal(Math.round(peaks[0] * 100) / 100, 0.25);
  assert.equal(Math.round(peaks[4] * 100) / 100, 1);
  assert.equal(computeFinePeaks(null, [{ end: 8 }], [0, 4]), null);
});

test('nextSeekTarget steps by 1 or 8 counts and clamps to countTimes bounds', () => {
  const times = Array.from({ length: 16 }, (_, i) => i * 0.5);
  assert.equal(nextSeekTarget(3, 'ArrowRight', false, times), 2.0);
  assert.equal(nextSeekTarget(3, 'ArrowRight', true, times), 5.5);
  assert.equal(nextSeekTarget(3, 'ArrowLeft', true, times), 0);
  assert.equal(nextSeekTarget(-1, 'ArrowRight', false, times), 0.5);
  assert.equal(nextSeekTarget(15, 'ArrowRight', false, times), 7.5);
  assert.equal(nextSeekTarget(0, 'ArrowRight', false, []), null);
});

test('stageStatusMessage reflects loading, empty, beat-loading, and realization states', () => {
  assert.equal(
    stageStatusMessage({ motionStatus: 'loading', hasAudioGrid: false, ready: false, hasSong: true, gridStatus: 'ready', hasRealization: false }),
    '박자와 동작 데이터를 불러오는 중…',
  );
  assert.equal(
    stageStatusMessage({ motionStatus: 'ready', hasAudioGrid: false, ready: false, hasSong: false, gridStatus: 'loading', hasRealization: false }),
    '위에서 노래를 올리면 8카운트 안무가 만들어져요',
  );
  assert.equal(
    stageStatusMessage({ motionStatus: 'ready', hasAudioGrid: false, ready: false, hasSong: true, gridStatus: 'loading', hasRealization: false }),
    '박자를 불러오는 중…',
  );
  assert.equal(
    stageStatusMessage({ motionStatus: 'ready', hasAudioGrid: true, ready: true, hasSong: true, gridStatus: 'ready', hasRealization: false }),
    '안무를 만드는 중…',
  );
  assert.equal(
    stageStatusMessage({ motionStatus: 'ready', hasAudioGrid: true, ready: true, hasSong: true, gridStatus: 'ready', hasRealization: true }),
    null,
  );
});

// ---- lib/create/review.ts ----------------------------------------------------------------------

test('viewFraction, arrivalTime, and stillUrl clamp snapAt and build frame query', () => {
  const s = fakeSnippet('c1:m2:0', { clipId: 'clip 54', member: 'm2', t0: 10, t1: 12, snapAt: 0.5 });
  assert.equal(viewFraction(s), 0.6);
  assert.equal(arrivalTime(s), 11.2);
  assert.equal(stillUrl(s), '/api/motion-library/frame?clip=clip%2054&member=m2&t=11.200');
  // Clamping at low/high extremes and fallback when snapAt is null
  assert.equal(viewFraction({ snapAt: null }), 0.4);
  assert.equal(viewFraction({ snapAt: 0.95 }), 0.9);
});

test('nextDigit buffers ambiguous prefix "1" and commits unambiguous 1- or 2-digit pose numbers', () => {
  assert.deepEqual(nextDigit('', '0', 17), { buffer: '', commit: null });
  assert.deepEqual(nextDigit('', '1', 17), { buffer: '1', commit: null });
  assert.deepEqual(nextDigit('1', '5', 17), { buffer: '', commit: 15 });
  // Out-of-range 2-digit number falls back to the second digit (8 commits immediately since 80 > 17)
  assert.deepEqual(nextDigit('1', '8', 17), { buffer: '', commit: 8 });
  assert.deepEqual(nextDigit('', '4', 17), { buffer: '', commit: 4 });
  assert.deepEqual(nextDigit('1', '0', 17), { buffer: '', commit: 10 });
});

test('withSnippetEntry, withExcludeMemberRule, and withoutRuleAt mutate immutably and avoid no-op copies', () => {
  const base = emptyCuration();
  assert.equal(withSnippetEntry(base, 'clip-01:m1:1', null), base);

  const approved = withSnippetEntry(base, 'clip-01:m1:1~m', { status: 'approved' });
  assert.deepEqual(approved.snippets['clip-01:m1:1'], { status: 'approved' });
  const cleared = withSnippetEntry(approved, 'clip-01:m1:1', null);
  assert.equal('clip-01:m1:1' in cleared.snippets, false);

  const ruled = withExcludeMemberRule(base, { clipId: 'clip-01', member: 'm1' });
  assert.equal(ruled.rules.length, 1);
  // Duplicate member rule is a no-op
  assert.equal(withExcludeMemberRule(ruled, { clipId: 'clip-01', member: 'm1' }), ruled);
  // Clip-wide rule already covers every member in that clip
  const clipWide = { ...base, rules: [{ type: 'exclude-clip' as const, clipId: 'clip-01' }] };
  assert.equal(withExcludeMemberRule(clipWide, { clipId: 'clip-01', member: 'm2' }), clipWide);

  const removed = withoutRuleAt(ruled, 0);
  assert.equal(removed.rules.length, 0);
});

test('nextFocusAfterDecision prefers next pending card, else immediate next card', () => {
  const s1 = fakeSnippet('clip-01:m1:1');
  const s2 = fakeSnippet('clip-01:m1:2');
  const s3 = fakeSnippet('clip-01:m1:3');
  const curation = withSnippetEntry(emptyCuration(), s2.id, { status: 'approved' });

  assert.equal(nextFocusAfterDecision([s1, s2, s3], curation, s1.id), s3.id);
  const allDone = withSnippetEntry(curation, s3.id, { status: 'rejected' });
  assert.equal(nextFocusAfterDecision([s1, s2, s3], allDone, s1.id), s2.id);
  assert.equal(nextFocusAfterDecision([s1, s2, s3], allDone, s3.id), null);
});

test('summarizeProgress totals counts and computes rounded percentage', () => {
  assert.deepEqual(
    summarizeProgress([
      { total: 10, approved: 3, rejected: 2 },
      { total: 10, approved: 4, rejected: 1 },
    ]),
    { total: 20, approved: 7, rejected: 3, reviewedPct: 50 },
  );
  assert.deepEqual(summarizeProgress([]), { total: 0, approved: 0, rejected: 0, reviewedPct: 0 });
});

test('findVerticalNeighbor picks the closest card on the adjacent row aligned by column', () => {
  const grid = [
    { id: 'r0c0', top: 0, left: 0 },
    { id: 'r0c1', top: 0, left: 420 },
    { id: 'r1c0', top: 300, left: 0 },
    { id: 'r1c1', top: 300, left: 420 },
    { id: 'r2c0', top: 600, left: 0 },
  ];
  assert.equal(findVerticalNeighbor(grid, 'r0c1', 1), 'r1c1');
  assert.equal(findVerticalNeighbor(grid, 'r1c1', 1), 'r2c0');
  assert.equal(findVerticalNeighbor(grid, 'r2c0', -1), 'r1c0');
  assert.equal(findVerticalNeighbor(grid, 'r0c0', -1), null);
  assert.equal(findVerticalNeighbor(grid, null, 1), 'r0c0');
});
