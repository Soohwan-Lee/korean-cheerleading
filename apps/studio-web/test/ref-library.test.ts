import assert from 'node:assert/strict';
import test from 'node:test';
import { sameSongClips, titleWords } from '../src/lib/analysis/ref-library.ts';

const clip = (clipId: string, title: string, song: string | null = null) => ({ clipId, title, song });

test('title words drop school / generic words', () => {
  assert.deepEqual(titleWords('[가나대학교 응원단] 하늘빛 바다빛 #10 푸른함성 치어리딩'), ['하늘빛', '바다빛', '푸른함성']);
});

test('same-song hint: song field when both have one, else a shared title word', () => {
  const cur = clip('a', '[라온응원단 액션 미리보기] #1 푸른함성');
  const others = [
    clip('b', '액션곡 "푸른함성" [가온 응원단 GAON] 2018 신입생OT'),
    clip('c', '[나래대학교 응원단 NARAE] 제44대 응원단 ”푸른함성” 액션'),
    clip('d', '[가나대학교 응원단] 하늘빛 바다빛 #13 새벽노래 치어리딩'),
    clip('a', 'itself'),
  ];
  assert.deepEqual(sameSongClips(cur, others).map((c) => c.clipId), ['b', 'c']);
  assert.deepEqual(sameSongClips(clip('x', 'x', 'A'), [clip('y', 'y', 'A'), clip('z', 'z', 'B'), clip('w', '푸른함성')]).map((c) => c.clipId), ['y']);
  assert.deepEqual(sameSongClips(null, others), []);
});
