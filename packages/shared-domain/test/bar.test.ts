import assert from 'node:assert/strict';
import test from 'node:test';
import { expandBar, parseBar, type Bar } from '../src/index.ts';

const bar: Bar = {
  bpm: 120,
  members: ['가', '나', '다'],
  pattern: 'unison',
  upper: ['neutral', 'diagonal-left', 'high-v', 'high-v', 't', 't', 'low-v', 'diagonal-right'],
  lower: ['hold', 'step-left', 'hold', 'jump', 'hold', 'step-right', 'hold', 'hold'],
};

test('expands each member to eight beats at the requested tempo', () => {
  const [first, second, third] = expandBar(bar);
  assert.equal(first.length, 8);
  assert.deepEqual(first, second);
  assert.deepEqual(first, third);
  assert.deepEqual(first[0], { pose: 'neutral', step: 'hold', beatMs: 0 });
  assert.deepEqual(first[7], { pose: 'diagonal-right', step: 'hold', beatMs: 3500 });
});

test('mirrors only the latter half of the members, leaving an odd center in the original role', () => {
  const [first, middle, last] = expandBar({ ...bar, pattern: 'mirror' });
  assert.deepEqual(first, middle);
  assert.deepEqual(last[1], { pose: 'diagonal-right', step: 'step-right', beatMs: 500 });
  assert.deepEqual(last[2], first[2]);
  assert.deepEqual(last[7], { pose: 'diagonal-left', step: 'hold', beatMs: 3500 });
});

test('canon delays each successive member without wrapping any cues', () => {
  const [, second, third] = expandBar({ ...bar, pattern: 'canon' });
  assert.equal(second[0], null);
  assert.deepEqual(third.slice(0, 2), [null, null]);
  assert.deepEqual(third[2], { pose: 'neutral', step: 'hold', beatMs: 1000 });
  assert.deepEqual(third[7], { pose: 't', step: 'step-right', beatMs: 3500 });
});

test('rejects invalid tempo, members, pattern and beat tracks at the data boundary', () => {
  for (const input of [
    null,
    { ...bar, bpm: 0 },
    { ...bar, bpm: Number.MIN_VALUE },
    { ...bar, bpm: Infinity },
    { ...bar, members: [] },
    { ...bar, members: ['가', '가'] },
    { ...bar, members: [' 가'] },
    { ...bar, pattern: 'level' },
    { ...bar, upper: [] },
    { ...bar, upper: new Array(8) },
    { ...bar, lower: [...bar.lower.slice(1), 'unknown'] },
  ]) {
    assert.throws(() => parseBar(input), TypeError);
  }
  assert.deepEqual(parseBar(JSON.parse(JSON.stringify(bar))), bar);
});
