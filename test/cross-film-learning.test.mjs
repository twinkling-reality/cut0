// Rules or corrections that repeat independently in two films of the same identity are offered as an
// automatic lift suggestion up to that identity. Accepting lifts it to reach future films; declining
// suppresses it; unrelated identities never cross-pollinate.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ruleWords } from '../src/board/rules.js';
import { DAEMON, OWNER } from '../src/store.mjs';
import { boardGet, ownerPost, startTestDaemon } from './helpers.mjs';

async function setup(t, name) {
  const d = await startTestDaemon(name, { workFolders: false, claudeCode: false, fcpWatch: false });
  t.after(() => d.stop());
  for (const [id, title] of [['ep1', 'Ep 1'], ['ep2', 'Ep 2'], ['ep3', 'Ep 3'], ['other', 'Other Brand']]) {
    d.store.createProject(DAEMON, { id, title });
  }
  d.store.addLevel(OWNER, 'identity', { id: 'harbor', title: 'Harbor Log' });
  d.store.addLevel(OWNER, 'identity', { id: 'synth', title: 'Synth Lab' });
  for (const id of ['ep1', 'ep2', 'ep3']) d.store.addLevel(OWNER, 'placement', { project: id, identity: 'harbor' });
  d.store.addLevel(OWNER, 'placement', { project: 'other', identity: 'synth' });
  const getRules = async (project) => (await boardGet(d, `/api/board/rules?project=${project}`)).json;
  return { d, store: d.store, getRules };
}

test('repeated work rules across two films of one identity suggest an identity lift and reach a third film', async (t) => {
  const { d, store, getRules } = await setup(t, 'cross-film-lift');
  const text = 'Always hold the opening wide shot for at least three seconds';
  store.addPrecedent(OWNER, 'ep1', { kind: 'rule', scope: 'rule', text, words_kind: 'verbatim' });
  store.addPrecedent(OWNER, 'ep2', { kind: 'rule', scope: 'rule', text, words_kind: 'verbatim' });
  store.addPrecedent(OWNER, 'other', { kind: 'rule', scope: 'rule', text, words_kind: 'verbatim' });

  const view2 = await getRules('ep2');
  const lift = view2.suggested.find((s) => s.from === 'lift' && s.auto);
  assert.ok(lift, 'expected an auto-lift suggestion on ep2');
  assert.deepEqual(lift.works, ['Ep 2', 'Ep 1']);
  assert.equal(lift.reach.level, 'identity');
  assert.equal(lift.reach.name, 'Harbor Log');
  assert.equal(ruleWords(lift, { project: 'ep2' }).who, 'Seen in Ep 2 and Ep 1: apply to Harbor Log?');

  // Unrelated identity does not see Harbor Log's films.
  const otherView = await getRules('other');
  assert.equal(otherView.suggested.some((s) => s.auto), false);

  // Accepting lifts the rule to identity level so ep3 inherits it.
  const res = await ownerPost(d, 'rule', { project: 'ep2', suggestion: lift.id, level: 'identity' });
  assert.equal(res.status, 201, res.text);
  const view3 = await getRules('ep3');
  assert.ok(view3.rules.some((r) => r.text === text && r.reach.level === 'identity'), 'ep3 inherits lifted identity rule');
  const after2 = await getRules('ep2');
  assert.equal(after2.suggested.some((s) => s.auto), false, 'lifted rule is no longer suggested');
});

test('declining an auto-lift suggestion suppresses it without changing the film rule', async (t) => {
  const { d, store, getRules } = await setup(t, 'cross-film-decline');
  const text = 'End every episode on quiet ambient room tone';
  store.addPrecedent(OWNER, 'ep1', { kind: 'correction', scope: 'rule', text, words_kind: 'verbatim' });
  store.addPrecedent(OWNER, 'ep2', { kind: 'correction', scope: 'rule', text, words_kind: 'verbatim' });

  const lift = (await getRules('ep2')).suggested.find((s) => s.auto);
  assert.ok(lift);
  const res = await ownerPost(d, 'rule', { project: 'ep2', suggestion: lift.id, level: 'work', drop: true });
  assert.equal(res.status, 201, res.text);
  const after = await getRules('ep2');
  assert.equal(after.suggested.some((s) => s.auto), false, 'declined auto-lift stays dismissed');
  assert.equal(after.rules.some((r) => r.text === text && r.reach.level === 'work'), true, 'work rule stays intact');
});
