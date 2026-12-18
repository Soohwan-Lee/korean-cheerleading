import assert from 'node:assert/strict';
import test from 'node:test';
import type { KcSheetV1, SheetCount } from '@kc/shared-domain';
import type { OverlayReason } from '../src/lib/sheet/ghost-arm.ts';
import {
  GREEN_LEGEND_TEXT,
  GREEN_LEGEND_TEXT_TEAM,
  UNSURE_LEGEND_TEXT,
  WHITE_ARROW_LEGEND_TEXT,
  clock,
  localCountLength,
  nextRefPoseShown,
  overlayLegendFlags,
  overlayLook,
  practiceSpan,
  refPoseToggleState,
  stillMetaUrl,
  stillUrl,
} from '../src/components/sheet/feedback-ui.ts';

/** A sheet with only count times: `times[i]` is count i (bars of 8). */
function sheetAt(times: number[]): KcSheetV1 {
  const counts: SheetCount[] = times.map((t, i) => ({ t, bar: 1 + Math.floor(i / 8), count: 1 + (i % 8), cells: {} }));
  return { schema: 'kc-sheet-v1', window: 'w', fps: 30, refMember: null, video: { width: 1280, height: 720 }, members: [], counts, parts: {}, summary: {} } as unknown as KcSheetV1;
}

test('practiceSpan starts two counts early even at the first count of the sheet', () => {
  const s = sheetAt(Array.from({ length: 16 }, (_, i) => 10 + i * 0.5));
  const [a, b] = practiceSpan(s, 0, 0);
  assert.equal(a, 9); // 10 - 2 * 0.5, not 10
  assert.equal(b, 10.75); // one and a half counts after
});

test('practiceSpan uses the local tempo, not the song median', () => {
  // 12 fast counts (0.4 s) then 12 slow counts (0.8 s)
  const times: number[] = [];
  for (let i = 0; i < 12; i++) times.push(i * 0.4);
  for (let i = 0; i < 12; i++) times.push(12 * 0.4 + i * 0.8);
  const s = sheetAt(times);
  assert.ok(Math.abs(localCountLength(s, 20) - 0.8) < 1e-9);
  const [a] = practiceSpan(s, 20, 20);
  assert.ok(Math.abs(a - (times[20] - 1.6)) < 1e-9);
});

test('practiceSpan never starts before 0 and handles an empty sheet', () => {
  assert.deepEqual(practiceSpan(sheetAt([]), 0, 0), [0, 0]);
  const [a] = practiceSpan(sheetAt([0.3, 0.8, 1.3]), 0, 0);
  assert.equal(a, 0);
});

test('clock writes m:ss', () => {
  assert.equal(clock(0), '0:00');
  assert.equal(clock(73.6), '1:14');
  assert.equal(clock(-2), '0:00');
});

test('stillUrl and stillMetaUrl pass crop and side query parameters consistently', () => {
  assert.equal(stillUrl('clip-01', 12.5, '2'), '/api/library/clip-01/still?t=12.500&m=2&h=480');
  assert.equal(stillMetaUrl('clip-01', 12.5, '2'), '/api/library/clip-01/still-meta?t=12.500&m=2&h=480');
  assert.equal(
    stillUrl('clip-01', 12.5, '2', 480, 'upper', 'R'),
    '/api/library/clip-01/still?t=12.500&m=2&h=480&crop=upper&side=R',
  );
  assert.equal(
    stillMetaUrl('clip-01', 12.5, '2', 480, 'upper', 'R'),
    '/api/library/clip-01/still-meta?t=12.500&m=2&h=480&crop=upper&side=R',
  );
  assert.equal(
    stillUrl('clip-01', 12.5, '2', 360, 'upper'),
    '/api/library/clip-01/still?t=12.500&m=2&h=360&crop=upper',
  );
});

test('refPoseToggleState defaults shown and toggles cleanly with an action label (no aria-pressed)', () => {
  const initial = refPoseToggleState(true);
  assert.deepEqual(initial, { shown: true, label: '참고 자세 숨기기' });

  const afterFirstClick = refPoseToggleState(nextRefPoseShown(initial.shown));
  assert.deepEqual(afterFirstClick, { shown: false, label: '참고 자세 보이기' });

  const afterSecondClick = refPoseToggleState(nextRefPoseShown(afterFirstClick.shown));
  assert.deepEqual(afterSecondClick, { shown: true, label: '참고 자세 숨기기' });
});

test('overlayLook maps every OverlayReason x timing cleanly with timing winning over unsure', () => {
  const allReasons: readonly (OverlayReason | null)[] = [
    null,
    'drawn',
    'timing',
    'not-judgeable',
    'ref-weak',
    'own-label-contradicts',
    'own-on-target',
    'no-ref',
    'transfer-failed',
  ];

  // Timing always wins (orange), regardless of reason.
  for (const reason of allReasons) {
    assert.deepEqual(overlayLook(reason, true), { tone: 'timing', arm: 'timing' }, `timing=true, reason=${String(reason)}`);
  }

  // Non-timing: only own-label-contradicts and own-on-target become neutral 'unsure'.
  const unsureReasons = new Set<OverlayReason | null>(['own-label-contradicts', 'own-on-target']);
  for (const reason of allReasons) {
    const expected = unsureReasons.has(reason) ? { tone: 'unsure', arm: 'unsure' } : { tone: 'me', arm: 'me' };
    assert.deepEqual(overlayLook(reason, false), expected, `timing=false, reason=${String(reason)}`);
  }
});

test('overlayLegendFlags shows the green item only when at least one green arm is drawn and uses reference-pose wording', () => {
  assert.equal(GREEN_LEGEND_TEXT, '초록 선: 같은 카운트의 참고 자세 (내 몸 비율로 다시 그림)');
  assert.doesNotMatch(GREEN_LEGEND_TEXT, /정답|기준 동작/);
  assert.equal(GREEN_LEGEND_TEXT_TEAM, '초록 선: 같은 카운트의 참고 자세 (각자 몸 비율로 다시 그림)');
  assert.doesNotMatch(GREEN_LEGEND_TEXT_TEAM, /정답|기준 동작|내 몸/);
  assert.equal(WHITE_ARROW_LEGEND_TEXT, '흰 화살표: 손을 옮길 곳');
  assert.equal(UNSURE_LEGEND_TEXT, '회색 선: 사진만으로는 확실하지 않아요 · ▶ 반복 영상으로 확인');

  // Own red arm only (e.g. not-judgeable / ref-weak / no-ref) -> no green item, no arrow, no unsure
  assert.deepEqual(
    overlayLegendFlags([{ timing: false, kind: 'own', arrow: false, unsure: false }]),
    { showGreen: false, showRed: true, showArrow: false, showTiming: false, showUnsure: false },
  );

  // Mixed timing + own red arm (no green arm drawn) -> red + timing, no green item
  assert.deepEqual(
    overlayLegendFlags([
      { timing: true, kind: 'own', arrow: false, unsure: false },
      { timing: false, kind: 'own', arrow: false, unsure: false },
    ]),
    { showGreen: false, showRed: true, showArrow: false, showTiming: true, showUnsure: false },
  );

  // At least one non-timing photo with green arm drawn -> green item appears
  assert.deepEqual(
    overlayLegendFlags([
      { timing: false, kind: 'own', arrow: false, unsure: false },
      { timing: false, kind: 'shape', arrow: true, unsure: false },
    ]),
    { showGreen: true, showRed: true, showArrow: true, showTiming: false, showUnsure: false },
  );

  // Green arm drawn without arrow (wrists too close) -> green + red, no arrow
  assert.deepEqual(
    overlayLegendFlags([{ timing: false, kind: 'shape', arrow: false, unsure: false }]),
    { showGreen: true, showRed: true, showArrow: false, showTiming: false, showUnsure: false },
  );

  // Timing only -> timing only
  assert.deepEqual(
    overlayLegendFlags([{ timing: true, kind: 'own', arrow: false, unsure: false }]),
    { showGreen: false, showRed: false, showArrow: false, showTiming: true, showUnsure: false },
  );

  // Missing keypoints (kind: 'none') -> nothing shown
  assert.deepEqual(
    overlayLegendFlags([{ timing: false, kind: 'none', arrow: false, unsure: false }]),
    { showGreen: false, showRed: false, showArrow: false, showTiming: false, showUnsure: false },
  );
});

test('overlayLegendFlags handles unsure-only, unsure+red, unsure+green, and timing+unsure photos', () => {
  // Unsure-only -> grey legend only, no red
  assert.deepEqual(
    overlayLegendFlags([{ timing: false, kind: 'own', arrow: false, unsure: true }]),
    { showGreen: false, showRed: false, showArrow: false, showTiming: false, showUnsure: true },
  );

  // Unsure + red -> both grey and red
  assert.deepEqual(
    overlayLegendFlags([
      { timing: false, kind: 'own', arrow: false, unsure: true },
      { timing: false, kind: 'own', arrow: false, unsure: false },
    ]),
    { showGreen: false, showRed: true, showArrow: false, showTiming: false, showUnsure: true },
  );

  // Unsure + green (green photo also draws red own arm) -> green + red + arrow + unsure
  assert.deepEqual(
    overlayLegendFlags([
      { timing: false, kind: 'own', arrow: false, unsure: true },
      { timing: false, kind: 'shape', arrow: true, unsure: false },
    ]),
    { showGreen: true, showRed: true, showArrow: true, showTiming: false, showUnsure: true },
  );

  // Timing + unsure (separate photos) -> timing + unsure, no red
  assert.deepEqual(
    overlayLegendFlags([
      { timing: true, kind: 'own', arrow: false, unsure: false },
      { timing: false, kind: 'own', arrow: false, unsure: true },
    ]),
    { showGreen: false, showRed: false, showArrow: false, showTiming: true, showUnsure: true },
  );

  // Timing wins when both flags are set on one photo -> timing only
  assert.deepEqual(
    overlayLegendFlags([{ timing: true, kind: 'own', arrow: false, unsure: true }]),
    { showGreen: false, showRed: false, showArrow: false, showTiming: true, showUnsure: false },
  );
});

test('overlayLegendFlags shows the grey item only when an unsure photo actually draws a grey line', () => {
  assert.equal(overlayLegendFlags([{ timing: false, kind: 'none', arrow: false, unsure: true }]).showUnsure, false);
  assert.equal(overlayLegendFlags([{ timing: false, kind: 'own', arrow: false, unsure: true }]).showUnsure, true);
});
