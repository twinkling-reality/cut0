// A rule the owner keeps private stays so when he changes its words or how far it reaches: no agent reads
// its words while private records are not shared. Made-up films only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startTestDaemon, boardGet, ownerPost, mint, request, bearer, tool } from './helpers.mjs';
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

test('a private rule that cut0 measures stays private too, in the check beside it, also one a log from before has', async () => {
  const d = await startTestDaemon('private-rule-measured', { claudeCode: false, fcpWatch: false });
  try {
    for (const id of ['harbour', 'orchard']) d.store.createProject(DAEMON, { id, title: id });
    const lanes = {};
    for (const film of ['harbour', 'orchard']) {
      const { connect } = (await ownerPost(d, 'connect', { project: film, name: `chat-${film}` })).json;
      lanes[film] = /Bearer (\S+?)"/.exec(connect.line)[1];
      assert.equal((await tool(d, lanes[film], 'session_brief', { session: 'old' })).status, 200);
    }
    const reader = await mint(d, 'reader');
    let sessions = 0;
    // Every read that tells an agent of the film's checks, with what a chat is told as it starts and goes on.
    const told = async (film) => {
      const out = {};
      for (const uri of [`cut0://checks/${film}`, `cut0://levels/${film}`, `cut0://md/${film}/brief`, `cut0://precedents/${film}`, `cut0://learning/${film}`]) out[uri] = (await request(`${d.api}/api/read?uri=${encodeURIComponent(uri)}`, { headers: bearer(reader) })).text;
      out.brief = (await tool(d, lanes[film], 'session_brief', { session: `s${++sessions}` })).json.text;
      out.news = (await tool(d, lanes[film], 'turn_news', { session: 'old' })).json.text;
      return out;
    };
    const post = async (what, body) => { const r = await ownerPost(d, what, body); assert.equal(r.status, 201, r.text); return r.json; };
    const ruled = async (film, word) => (await boardGet(d, `/api/board/rules?project=${film}`)).json.rules.find((x) => x.text.includes(word));
    const hidden = async (film, word, says) => {
      const all = await told(film);
      assert.deepEqual(Object.keys(all).filter((k) => all[k].includes(word)), [], word);
      for (const k of [`cut0://checks/${film}`, 'brief']) assert.ok(all[k].includes(says), `${word}: ${k} still says what is measured\n${all[k].slice(0, 900)}`);
      assert.ok(await ruled(film, word), 'he still sees it');
    };
    // For every film, with a check; then for one film alone, from there and from here, with and without other words.
    const measured = async (word, min) => {
      const text = `Every ${word} shot at least ${min} seconds`;
      const t = (await post('precedent', { project: 'harbour', kind: 'rule', text, class: 'P', level: 'person' })).ref;
      await post('check', { project: 'harbour', measure: 'shot.length', min, level: 'person', text, precedent: t });
    };
    await measured('brindle', 4);
    await post('rule', { project: 'orchard', rule: (await ruled('orchard', 'brindle')).id, level: 'work' });
    await hidden('orchard', 'brindle', '4 s');
    await measured('cobbled', 5);
    await post('rule', { project: 'harbour', rule: (await ruled('harbour', 'cobbled')).id, level: 'work', text: 'In a cobbled lane: shots 6 s or longer' });
    await hidden('harbour', 'cobbled', '6 s');

    // As it was written before: the check carries his words, and nothing on it says that they are private.
    const text = 'Under a dappled sky: shots 7 s or longer';
    await post('precedent', { project: 'harbour', kind: 'rule', text, class: 'P' });
    await post('check', { project: 'harbour', measure: 'shot.length', min: 7, text });
    await hidden('harbour', 'dappled', '7 s');
    // The same beside a rule he did not keep private is told in his words.
    const open = 'By a frosted window: shots 8 s or longer';
    await post('precedent', { project: 'harbour', kind: 'rule', text: open });
    await post('check', { project: 'harbour', measure: 'shot.length', min: 8, text: open });
    const all = await told('harbour');
    for (const k of ['cut0://checks/harbour', 'cut0://levels/harbour', 'brief', 'news']) assert.ok(all[k].includes('frosted'), k);
  } finally { await d.stop(); }
});
