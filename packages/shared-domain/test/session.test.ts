import assert from 'node:assert/strict';
import test from 'node:test';

import { type Bar } from '../src/index.ts';
import { parseSession, serializeSession, type RehearsalSession } from '../src/session.ts';

const bar: Bar = {
  bpm: 126,
  members: ['가람', '나래'],
  pattern: 'mirror',
  upper: ['neutral', 'diagonal-left', 't', 'high-v', 'high-v', 't', 'low-v', 'neutral'],
  lower: ['hold', 'step-left', 'hold', 'hold', 'step-right', 'hold', 'hold', 'hold'],
};

const session: RehearsalSession = {
  bar,
  observations: [
    [null, { pose: 'diagonal-left' }, { timingOffsetMs: 0 }, { pose: null, timingOffsetMs: null }, {}, null, null, null],
    [{ pose: 'neutral', timingOffsetMs: -34.5 }, { pose: 'diagonal-right', timingOffsetMs: 144 }, null, null, null, null, null, null],
  ],
};

test('round-trips a mirrored reference and partially missing member-major observations', () => {
  const text = serializeSession(session);
  assert.deepEqual(JSON.parse(text), { version: 1, ...session });
  const loaded = parseSession(text);
  assert.deepEqual(loaded, session);
  assert.notEqual(loaded.bar.upper, session.bar.upper);
  assert.notEqual(loaded.observations[0], session.observations[0]);
});

test('rejects unsupported versions, invalid JSON and unknown or missing fields', () => {
  assert.throws(() => parseSession('{'), SyntaxError);
  for (const input of [
    null,
    [],
    { ...session },
    { ...session, version: '1' },
    { ...session, version: 2 },
    { version: 1, observations: session.observations },
    { version: 1, bar },
    { version: 1, ...session, video: 'rehearsal.mp4' },
    { version: 1, ...session, bar: { ...bar, clip: 'rehearsal.mp4' } },
    { version: 1, ...session, bar: { ...bar, bpm: 0 } },
  ]) {
    assert.throws(() => parseSession(JSON.stringify(input)), TypeError);
  }
});

test('rejects invalid rows, poses, offsets and observation fields', () => {
  const row = session.observations[0];
  for (const observations of [
    [row],
    [null, row],
    [row.slice(1), row],
    [[...row, null], row],
    [[42, ...row.slice(1)], row],
    [[{ pose: 'unknown' }, ...row.slice(1)], row],
    [[{ timingOffsetMs: '34' }, ...row.slice(1)], row],
    [[{ screenshot: 'clip.png' }, ...row.slice(1)], row],
  ]) {
    assert.throws(() => parseSession(JSON.stringify({ version: 1, bar, observations })), TypeError);
  }

  const overflowText = serializeSession(session).replace('"timingOffsetMs": 144', '"timingOffsetMs": 1e999');
  assert.throws(() => parseSession(overflowText), /유한한 숫자/);
});

test('rejects nonfinite and sparse values before JSON serialization', () => {
  const row = session.observations[0];
  assert.throws(() => serializeSession({ bar, observations: [[{ timingOffsetMs: Infinity }, ...row.slice(1)], row] }), TypeError);
  assert.throws(() => serializeSession({ bar, observations: [new Array(8), row] }), TypeError);
  const withVideo = { ...session, video: 'rehearsal.mp4' };
  assert.throws(() => serializeSession(withVideo), TypeError);
});
