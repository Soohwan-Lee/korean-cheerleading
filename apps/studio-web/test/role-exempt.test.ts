import assert from 'node:assert/strict';
import test from 'node:test';
import { emptyIds, makeDemoAnalysis, type RoleExemptEntry } from '@kc/shared-domain';
import { buildModel } from '../src/lib/analysis/model.ts';
import { evidenceText, exampleWindows, roleCards, roleExemptMembers, roleStateOf, withRoleDecision } from '../src/lib/analysis/role-exempt.ts';

const entry = (member: string, status: RoleExemptEntry['status'], extra: Partial<RoleExemptEntry> = {}): RoleExemptEntry => ({
  member, status, frac: 0.576, othersMedian: 0.204, windows: 205, excludedFrac: 0.5, medianErrDeg: 24.6, othersMedianErrDeg: 19.8, ...extra,
});
const order = ['m1', 'm2', 'm3', 'm4', 'm5', 'm6'];

test('ids edits: exempt / include / reset are exclusive, immutable, and drop empty lists', () => {
  const base = emptyIds();
  const a = withRoleDecision(base, 'm6', 'exempt');
  assert.deepEqual(a.roleExempt, ['m6']);
  assert.equal('roleInclude' in a, false);
  assert.deepEqual(base, emptyIds(), 'input untouched');
  const b = withRoleDecision(a, 'm6', 'include');
  assert.equal('roleExempt' in b, false);
  assert.deepEqual(b.roleInclude, ['m6']);
  const c = withRoleDecision(withRoleDecision(b, 'm2', 'exempt'), 'm6', 'reset');
  assert.deepEqual(c.roleExempt, ['m2']);
  assert.equal('roleInclude' in c, false);
  assert.deepEqual(withRoleDecision(a, 'm6', 'exempt').roleExempt, ['m6'], 'no duplicates');
  assert.deepEqual(withRoleDecision(a, 'm6', 'reset'), emptyIds());
  const keep = withRoleDecision({ ...emptyIds(), rename: { m1: 'x' }, exclude: ['t4'] }, 'm6', 'exempt');
  assert.deepEqual([keep.rename, keep.exclude], [{ m1: 'x' }, ['t4']], 'other overrides untouched');
});

test('state: ids.json decides, defaulting to suggested', () => {
  const ids = { ...emptyIds(), roleExempt: ['m1'], roleInclude: ['m2'] };
  assert.equal(roleStateOf('m1', ids), 'confirmed');
  assert.equal(roleStateOf('m2', ids), 'dismissed');
  assert.equal(roleStateOf('m3', ids), 'suggested');
});

test('cards: suggestion, decision applied, decision waiting for the reapply, undo waiting for the reapply', () => {
  // fresh suggestion
  let cards = roleCards([entry('m6', 'suggested')], emptyIds(), order);
  assert.deepEqual(cards.map((c) => [c.member, c.state, c.applied]), [['m6', 'suggested', true]]);
  // user confirmed, analysis still says suggested
  cards = roleCards([entry('m6', 'suggested')], withRoleDecision(emptyIds(), 'm6', 'exempt'), order);
  assert.deepEqual(cards.map((c) => [c.state, c.applied]), [['confirmed', false]]);
  // reapply done
  cards = roleCards([entry('m6', 'confirmed')], withRoleDecision(emptyIds(), 'm6', 'exempt'), order);
  assert.deepEqual(cards.map((c) => [c.state, c.applied]), [['confirmed', true]]);
  // dismissed + applied
  cards = roleCards([entry('m6', 'dismissed')], withRoleDecision(emptyIds(), 'm6', 'include'), order);
  assert.deepEqual(cards.map((c) => [c.state, c.applied]), [['dismissed', true]]);
  // undo of a confirmation before the reapply: card goes back to a suggestion, flagged as not applied
  cards = roleCards([entry('m6', 'confirmed')], emptyIds(), order);
  assert.deepEqual(cards.map((c) => [c.state, c.applied]), [['suggested', false]]);
  // confirmed member without any analyzer entry yet
  cards = roleCards(undefined, withRoleDecision(emptyIds(), 'm2', 'exempt'), order);
  assert.deepEqual(cards.map((c) => [c.member, c.entry]), [['m2', null]]);
  // unknown member in ids.json is ignored; cards follow member order
  cards = roleCards([entry('m5', 'suggested'), entry('m2', 'suggested')], { ...emptyIds(), roleExempt: ['m99'] }, order);
  assert.deepEqual(cards.map((c) => c.member), ['m2', 'm5']);
  assert.deepEqual(roleCards(undefined, emptyIds(), order), []);
});

test('scoreboard tag: only confirmed members, with whether the analysis already reflects it', () => {
  const ids = withRoleDecision(emptyIds(), 'm6', 'exempt');
  assert.deepEqual([...roleExemptMembers([entry('m6', 'suggested')], ids)], [['m6', false]]);
  assert.deepEqual([...roleExemptMembers([entry('m6', 'confirmed')], ids)], [['m6', true]]);
  assert.deepEqual([...roleExemptMembers([entry('m6', 'confirmed')], emptyIds())], [], 'an undone decision loses the tag at once');
  assert.deepEqual([...roleExemptMembers([entry('m6', 'dismissed')], withRoleDecision(emptyIds(), 'm6', 'include'))], []);
});

test('evidence text', () => {
  assert.equal(evidenceText(entry('m6', 'suggested')), '어긋난 구간 58% vs 다른 단원 20%');
  assert.equal(evidenceText(entry('m6', 'suggested', { othersMedian: null })), '어긋난 구간 58%');
  assert.equal(evidenceText(entry('m6', 'confirmed', { frac: null })), null);
  assert.equal(evidenceText(null), null);
});

test('example windows: the biggest differences, spaced apart, in time order', () => {
  const model = buildModel(makeDemoAnalysis());
  const id = model.members[0].id;
  const ex = exampleWindows(model, id, 3, 3);
  assert.ok(ex.length >= 1 && ex.length <= 3);
  for (let i = 1; i < ex.length; i++) assert.ok(ex[i].t - ex[i - 1].t >= 3, 'spaced and sorted by time');
  const all = model.windows.map((w) => Math.abs(w.members[id]?.armErrDeg ?? -1));
  assert.equal(Math.max(...ex.map((e) => e.errDeg)), Math.max(...all), 'the single biggest one is included');
  assert.equal(exampleWindows(model, 'nobody').length, 0);
  assert.match(ex[0].where, /마디/);
});

import { hasBatchim, withJosa } from '../src/lib/analysis/josa.ts';

test('josa: Hangul final consonants, digits read in Korean, unknown endings', () => {
  assert.equal(withJosa('지민', '은/는'), '지민은');
  assert.equal(withJosa('수지', '은/는'), '수지는');
  assert.equal(withJosa('6번', '은/는'), '6번은');
  assert.equal(withJosa('6', '이/가'), '6이');
  assert.equal(withJosa('5', '이/가'), '5가');
  assert.equal(withJosa('지민', '을/를'), '지민을');
  assert.equal(withJosa('m', '은/는'), 'm은(는)');
  assert.equal(hasBatchim(''), null);
});
