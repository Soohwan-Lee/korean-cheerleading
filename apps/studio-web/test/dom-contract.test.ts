import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const root = new URL('../', import.meta.url);
const html = readFileSync(new URL('index.html', root), 'utf8');
const main = readFileSync(new URL('src/main.ts', root), 'utf8');

test('every element main.ts requires exists in index.html', () => {
  const ids = new Set(Array.from(html.matchAll(/\sid="([^"]+)"/g), (m) => m[1]));
  const required = Array.from(main.matchAll(/el<[^>]*>\('([^']+)'\)|el\('([^']+)'\)/g), (m) => m[1] ?? m[2]);
  assert.ok(required.length > 50, `expected many selectors, found ${required.length}`);
  for (const selector of required) {
    const idMatch = /^#([\w-]+)$/.exec(selector);
    if (idMatch) {
      assert.ok(ids.has(idMatch[1]), `missing #${idMatch[1]}`);
    } else {
      const cls = /^\.([\w-]+)(?:\s+(\w+))?$/.exec(selector);
      assert.ok(cls && html.includes(`class="${cls[1]}`), `missing ${selector}`);
    }
  }
});

test('ids are unique and tab hashes are linkable', () => {
  const all = Array.from(html.matchAll(/\sid="([^"]+)"/g), (m) => m[1]);
  assert.equal(new Set(all).size, all.length, 'duplicate id in index.html');
  assert.ok(html.includes('href="#gen"') && html.includes('href="#eval"'));
  assert.ok(html.includes('src="./dist/main.js"'));
});
