// A rule the owner keeps private stays so when he changes its words or how far it reaches: no agent reads
// its words while private records are not shared. Made-up films only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startTestDaemon, boardGet, ownerPost, mint, request, bearer } from './helpers.mjs';
import { DAEMON } from '../src/store.mjs';

test('a private rule stays private, whatever he changes about it', async () => {
  const d = await startTestDaemon('private-rule', { claudeCode: false, fcpWatch: false });
  try {
    for (const id of ['harbour', 'orchard']) d.store.createProject(DAEMON, { id, title: id });
    const lane = await mint(d, 'reader');
    const whoReads = async (word) => {
      const out = [];
      for (const film of ['harbour', 'orchard']) {
        for (const uri of [`cut0://precedents/${film}`, `cut0://levels/${film}`, `cut0://checks/${film}`, `cut0://project/${film}`, `cut0://md/${film}/brief`]) {
          const r = await request(`${d.api}/api/read?uri=${encodeURIComponent(uri)}`, { headers: bearer(lane) });
          assert.equal(r.status, 200, `${uri}: ${r.text.slice(0, 200)}`);
          if (r.text.includes(word)) out.push(uri);
        }
      }
      return out;
    };
    const changes = [
      ['brindle', 'orchard', { level: 'work' }],
      ['cobbled', 'harbour', { level: 'work', text: 'Never ever show a cobbled lane' }],
      ['dappled', 'harbour', { text: 'Every dappled shot at least 2 seconds' }],
      ['embered', 'harbour', { text: 'Never ever show an embered sky' }],
    ];
    for (const [word, film, change] of changes) {
      const made = await ownerPost(d, 'precedent', { project: 'harbour', kind: 'rule', text: `Never show a ${word} thing`, class: 'P', level: 'person' });
      assert.equal(made.status, 201, made.text);
      const rule = (await boardGet(d, `/api/board/rules?project=${film}`)).json.rules.find((x) => x.text.includes(word));
      assert.ok(rule, 'he sees it on the board');
      assert.deepEqual(await whoReads(word), [], `${word}: private before`);
      const r = await ownerPost(d, 'rule', { project: film, rule: rule.id, ...change });
      assert.equal(r.status, 201, r.text);
      assert.deepEqual(await whoReads(word), [], `${word}: private after ${JSON.stringify(change)}`);
      assert.ok((await boardGet(d, `/api/board/rules?project=${film}`)).json.rules.some((x) => x.text.includes(word)), 'he still sees it');
    }
    // One that was open stays open: nothing is hidden from his agents that he did not keep private.
    assert.equal((await ownerPost(d, 'precedent', { project: 'harbour', kind: 'rule', text: 'Never show a frosted window', level: 'person' })).status, 201);
    const open = (await boardGet(d, '/api/board/rules?project=orchard')).json.rules.find((x) => x.text.includes('frosted'));
    assert.equal((await ownerPost(d, 'rule', { project: 'orchard', rule: open.id, level: 'work' })).status, 201);
    assert.ok((await whoReads('frosted')).includes('cut0://precedents/orchard'));
  } finally { await d.stop(); }
});
