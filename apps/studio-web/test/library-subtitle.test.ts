import assert from 'node:assert/strict';
import test from 'node:test';
import { cardSubtitle } from '../src/lib/library-subtitle.ts';

test('a school text that is the title itself is not repeated under it', () => {
  const same = { title: '[가람대학교 응원단] 21세기의 어떤 날', school: '[가람대학교 응원단] 21세기의 어떤 날', song: null, members: 12 };
  assert.equal(cardSubtitle(same), '12명');
  assert.equal(cardSubtitle({ ...same, members: null }), '');
});

test('a real school stays, with the member count; the full title shows only when the main line is the song', () => {
  assert.equal(cardSubtitle({ title: '누리 응원단 — 투혼가', school: '누리 응원단', song: '투혼가', members: 9 }), '누리 응원단 · 9명');
  assert.equal(cardSubtitle({ title: '[NURI] 2019 축제 — 신입 영상', school: null, song: '신입 영상', members: null }), '[NURI] 2019 축제 — 신입 영상');
  assert.equal(cardSubtitle({ title: 'fresh-clip', school: null, song: null, members: 8 }), '8명');
});
