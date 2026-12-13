import assert from 'node:assert/strict';
import test from 'node:test';
import { sameSongClips, titleWords } from '../src/lib/analysis/ref-library.ts';

const clip = (clipId: string, title: string, song: string | null = null) => ({ clipId, title, song });

test('title words drop school / generic words', () => {
  assert.deepEqual(titleWords('[충북대학교 응원단] 늘해랑 흥해랑 #10 질풍가도 치어리딩'), ['늘해랑', '흥해랑', '질풍가도']);
});

test('same-song hint: song field when both have one, else a shared title word', () => {
  const cur = clip('a', '[킹고응원단 액션 미리보기] #1 질풍가도');
  const others = [
    clip('b', '액션곡 "질풍가도" [유니스트 응원단 UNICH] 2018 신입생OT'),
    clip('c', '[중앙대학교 응원단 HURRAH-C] 제44대 응원단 ”질풍가도” 액션'),
    clip('d', '[충북대학교 응원단] 늘해랑 흥해랑 #13 승리를 위하여 치어리딩'),
    clip('a', 'itself'),
  ];
  assert.deepEqual(sameSongClips(cur, others).map((c) => c.clipId), ['b', 'c']);
  assert.deepEqual(sameSongClips(clip('x', 'x', 'A'), [clip('y', 'y', 'A'), clip('z', 'z', 'B'), clip('w', '질풍가도')]).map((c) => c.clipId), ['y']);
  assert.deepEqual(sameSongClips(null, others), []);
});
