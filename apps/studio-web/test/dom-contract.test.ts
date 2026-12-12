import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import test from 'node:test';

const root = new URL('../', import.meta.url);
const html = readFileSync(new URL('index.html', root), 'utf8');
const main = readFileSync(new URL('src/main.ts', root), 'utf8');
const ids = new Set(Array.from(html.matchAll(/\sid="([^"]+)"/g), (m) => m[1]));
/** Visible copy only: strip tags, comments, and attribute-bearing markup. */
const visibleText = html
  .replace(/<!--[\s\S]*?-->/g, ' ')
  .replace(/<(script|style|svg)[\s\S]*?<\/\1>/g, ' ')
  .replace(/<[^>]+>/g, ' ');

test('every element main.ts requires exists in index.html', () => {
  const required = Array.from(main.matchAll(/el<[^>]*>\('([^']+)'\)|el\('([^']+)'\)/g), (m) => m[1] ?? m[2]);
  assert.ok(required.length > 80, `expected many selectors, found ${required.length}`);
  for (const selector of required) {
    const idMatch = /^#([\w-]+)$/.exec(selector);
    assert.ok(idMatch, `main.ts should look elements up by id (${selector})`);
    assert.ok(ids.has(idMatch[1]), `missing #${idMatch[1]}`);
  }
});

test('ids are unique, tab hashes are linkable, and the bundle is loaded', () => {
  const all = Array.from(html.matchAll(/\sid="([^"]+)"/g), (m) => m[1]);
  assert.equal(new Set(all).size, all.length, 'duplicate id in index.html');
  assert.ok(html.includes('href="#gen"') && html.includes('href="#eval"'));
  assert.ok(html.includes('src="./dist/main.js"'));
  assert.ok(html.includes('href="./studio.css"'));
});

test('the two modes, top bar, and hero pieces use plain Korean labels', () => {
  for (const label of [
    '응원안무 스튜디오',
    '안무 만들기',
    '영상으로 연습 점검',
    '동작표 받기',
    '더보기',
    '세션 저장',
    '세션 열기',
    '인원·속도·마디 수 설정',
    '어떤 노래로 만들까요?',
    'ELKA 5인 기본',
    '파도타기·2열',
    '입문 4인 루틴',
    '질풍가도 스타일',
    'Returns 스타일',
    '내 노래(MP3) 올리기',
    '앞에서 보기',
    '위에서 대형 보기',
    '0.5x 천천히',
    '박자 소리',
    '이 마디 설정',
    '이 마디 새로 짜기',
    '카운트를 눌러 동작을 골라보세요',
    '이 카운트 잠금',
    '후렴 전체 함께 바꾸기',
    '내 연습 영상(.mp4) 올리기',
    'AI 분석 JSON 불러오기',
    '예시 연습 결과 보기',
    '뼈대 보기',
    '목표 자세 겹치기',
    '0.5x 느리게',
    '1카운트 맞추기',
    '자세 맞은 비율',
    '박자·파도 상태',
    '가림 자동 제외',
    '지금 고치면 좋은 점',
    '1차 연습 기록 · 다시 비교',
    '단원별 연습 타임라인',
    '팀 다수와 비교',
    '기준 안무와 비교',
  ]) {
    assert.ok(visibleText.includes(label), `missing label: ${label}`);
  }
  assert.ok(main.includes('이 장면 보기 ▶'));
});

test('no technical or academic jargon leaks onto the screen', () => {
  const banned = [/AUDIENCE VIEW/i, /TOP-DOWN/i, /RADAR/i, /RETRY DIFF/i, /Co-Creation/i, /Beyond-SyncUp/i, /\bonset\b/i, /\bM1\b/, /\bLCD\b/, /\bBAR\b/, /\bBEAT\b/];
  for (const pattern of banned) {
    assert.ok(!pattern.test(visibleText), `index.html shows jargon ${pattern}`);
  }
  // Strings main.ts writes to the page (textContent / text: / toast) must stay jargon-free too
  const uiStrings = Array.from(main.matchAll(/(?:textContent = |text: |toast\()(`[^`]*`|'[^']*')/g), (m) => m[1]);
  assert.ok(uiStrings.length > 30);
  for (const s of uiStrings) {
    for (const pattern of banned) assert.ok(!pattern.test(s), `main.ts UI string has jargon: ${s}`);
  }
});

test('the real-video overlay is layered and the daylight palette is in place', () => {
  assert.match(html, /<video id="practiceVideo"[\s\S]*?<canvas id="overlayCanvas"/);
  assert.ok(main.includes("from './video-overlay.ts'"));
  assert.ok(main.includes("from './audio-browser.ts'") && main.includes("from './metronome.ts'"));
  const css = readFileSync(new URL('studio.css', root), 'utf8');
  for (const token of ['#F7F8FA', '#FFFFFF', '#E2E8F0', '#0F172A', '#475569', '#64748B', '#2563EB', '#F43F5E', '#10B981', '#F59E0B', '#0D9488', '18px']) {
    assert.ok(css.includes(token), `palette token ${token}`);
  }
  assert.ok(!existsSync(new URL('src/stage-renderer.ts', root)), 'old dark stage renderer removed');
});
