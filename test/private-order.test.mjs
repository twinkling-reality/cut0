// The order an agent finds things in says nothing of what it may not read. One film is made several times: what
// is open in it is the same each time, and what its owner keeps to himself is other each time: nothing, many
// short records that hold one of the words asked for, as many that hold the other, or a few long ones that hold
// neither. The open records are made in pairs that fit a question nearly as well as each other, so that how
// often a word is said in the kept ones, how many of them there are and how long they are would each turn
// a pair around, were they counted.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test, before, after } from 'node:test';
import { ownerPost, rng, startTestDaemon, tool } from './helpers.mjs';
import { tempDir } from './temp-folder.mjs';
import { DAEMON, OWNER, agentActor, extractorActor } from '../src/store.mjs';
import { countsOf, countsOver, fitting } from '../src/word-fit.mjs';

const maker = agentActor('maker'), other = agentActor('second');
const NEAR = 'a0000000000000001', FAR = 'a0000000000000002';
const LONG = 'gravel willow copper meadow kettle ribbon marble timber saddle velvet '.repeat(5).trim();
// What is kept, by the word it says and how often.
const KEPT = { nothing: [], anchors: Array(30).fill('anchor'), lanterns: Array(30).fill('lantern'), 'long ones': Array(8).fill(LONG) };
// Pairs and more that fit alike: one word each, both once in a short text, both and one of them again in a longer one.
const TEXTS = ['anchor on deck', 'lantern on deck', 'anchor lantern', 'anchor lantern anchor lantern anchor by the old wall of the harbour town', 'lantern lantern by the pier', 'anchor anchor by the pier',
  'the anchor hangs beside a lantern', 'lantern beside the anchor chain'];
const ASKED = ['anchor lantern', 'lantern anchor', 'anchor', 'lantern', 'an anchor by the pier', 'a lantern on the wall', 'deck lantern pier', 'the old anchor chain'];

const homes = {};
const rest = ['nothing', ...Object.keys(KEPT).filter((k) => k !== 'nothing')];
const key = (on, lane, project = null, classes = ['D', 'P']) => on.store.mintToken(DAEMON, { lane, scopes: ['read', 'propose'], classes, budget: { calls_per_minute: 100000 }, ...(project ? { project } : {}) }).token;
const READERS = { 'an agent of no film': ['stranger'], 'an agent of this film': ['inside', 'film'], 'an agent of another film': ['outside', 'other'], 'an agent whose key reads no private record': ['capped', null, ['D']] };

function fill({ store }, dir, kept) {
  for (const id of ['film', 'other']) store.createProject(DAEMON, { id, title: id });
  for (const [n, id] of [NEAR, FAR].entries()) {
    const file = path.join(dir, `clip-${n}.mov`);
    fs.writeFileSync(file, `made up ${n}`);
    for (const p of ['film', 'other']) store.recordAsset(extractorActor('probe', 'probe', '1'), p, { id, path: file, type: 'video', probe: { duration: 900, rate: '25', width: 320, height: 180, sound: true } });
  }
  const at = (n) => ({ asset: n % 2 ? NEAR : FAR, in: String(n * 10), out: String(n * 10 + 4) });
  // Open, it is a moment of the clip; kept, a line somebody says in it.
  const said = (texts, more) => {
    if (!texts.length) return;
    const run = store.startRun(extractorActor('made', 'made', '1'), 'film', { asset: NEAR, params: {} });
    store.observe(run, texts.map((text, n) => ({ name: more.class ? 'speech.text' : 'segment.moment', value: { text }, text, about: { ...at(n), asset: NEAR }, ...more })));
  };
  const versions = (texts, more, why = () => 'made up') => texts.map((text, n) => store.addBranch(maker, 'film', { scene: 'Opening', label: text.slice(0, 80), rationale: why(n), ranges: [{ asset: NEAR, in: n, out: n + 2 }], ...more }).id);
  const all = (texts, more, tag) => {
    said(texts, more);
    if (texts.length) store.propose(maker, 'film', texts.map((text, n) => ({ subject: `cut0://range/${at(n).asset}/${at(n).in}-${at(n).out}`, predicate: 'mood', value: text, confidence: 0.5, ...more })));
    for (const [n, text] of texts.entries()) {
      store.addPrecedent(OWNER, 'film', { kind: 'note', text, ...more });
      store.addDecision(other, 'film', { choice: `${tag}.n${n}`, question: `${text}?`, options: [{ id: 'A', label: 'one' }, { id: 'B', label: 'two' }], ...more });
      store.addGuide(maker, 'film', { title: text.slice(0, 80), goal: 'made up', why: 'made up', subgoals: [{ label: 'cut', steps: [{ do: 'cut it', why: 'w', check: 'c' }] }], ...more });
      store.addStep(maker, 'film', { do: text, why: 'made up', check: 'it lands', ...more });
    }
    return versions(texts, more);
  };
  all(TEXTS, {}, 'open');
  // What is seen in the clips, in words.
  for (const [n, asset] of [NEAR, FAR].entries()) {
    store.observe(store.startRun(extractorActor('vlm', 'made', '1'), 'film', { asset, params: { pass: 'clip' } }), TEXTS.filter((_, i) => i % 2 === n).map((text, i) => ({ name: 'vlm.shot', about: { asset, in: String(i * 20), out: String(i * 20 + 15) }, value: { shot_description: text, backend: 'local' }, text })));
  }
  // Versions whose reasons an agent may read once their owner has ruled, and those of others it may not yet.
  const ruled = versions(TEXTS.map((_, n) => `Ruled ${n}`), {}, (n) => TEXTS[n]);
  store.addPrecedent(OWNER, 'film', { kind: 'pick', branches: ruled, pick: ruled[0] });
  all(kept, { class: 'P' }, 'kept');
  versions(Array.from({ length: 30 }, (_, n) => `Waits ${n}`), {}, (n) => kept[n] ?? 'made up');
}

before(async () => {
  const dir = tempDir('private-order');
  for (const [name, kept] of Object.entries(KEPT)) {
    const d = homes[name] = await startTestDaemon(name, { dataDir: path.join(dir, name, 'data'), keyDir: path.join(dir, name, 'keys'), claudeProjects: path.join(dir, 'none'), workFolders: false, claudeCode: false, fcpWatch: false });
    fill(d, dir, kept);
    for (const k of ['share.speech', 'share.private']) assert.equal((await ownerPost(d, 'setting', { project: 'other', name: k, value: true })).status, 201);
  }
});
after(async () => { for (const d of Object.values(homes)) await d.stop(); });

// What is found, by what it says: the numbers of records differ with how many there are.
const shown = (r) => (r.status === 200 ? r.json.items.map((x) => `${x.clip} ${x.in_s}-${x.out_s}`) : r.text);
const told = (r) => (r.status === 200 ? ['items', 'records', 'shots', 'near'].flatMap((k) => (r.json[k] ?? []).map((x) => `${k}: ${(x.line ?? JSON.stringify(x)).replace(/\b[a-z]{1,2}\d+\b/g, 'N')}`)) : r.text);

test('what an agent may not read moves nothing in what it finds', { timeout: 300000 }, async () => {
  const asks = ASKED.flatMap((q) => [
    ...['precedent', 'decision', 'branch', 'step', 'guide', 'claim', 'observation'].flatMap((type) => [{ project: 'film', type, text: q }, { project: 'film', type, phrasings: [q] }]),
    { project: 'film', text: q }, { project: 'film', phrasings: [q] }, { text: q }, { phrasings: [q], type: ['precedent', 'branch', 'guide'] },
  ]);
  const wrong = [];
  let many = 0, shots = 0, clips = 0;
  for (const [who, [lane, project, classes]] of Object.entries(READERS)) {
    const keys = Object.fromEntries(rest.map((k) => [k, key(homes[k], lane, project, classes)]));
    for (const ask of [...asks, ...ASKED.map((question) => ({ project: 'film', question }))]) {
      const [want, ...got] = await Promise.all(rest.map((k) => (ask.question ? tool(homes[k], keys[k], 'show_footage', ask).then(shown) : tool(homes[k], keys[k], 'find', ask).then(told))));
      if (Array.isArray(want) && want.length > 1) { if (ask.question) clips++; else many++; if (want.filter((x) => x.includes('"type":"shot"')).length > 1) shots++; }
      got.forEach((x, i) => { if (JSON.stringify(x) !== JSON.stringify(want)) wrong.push(`${who}, ${JSON.stringify(ask)}, ${rest[i + 1]}: ${want.find((w, n) => w !== x[n])}  <>  ${x.find((w, n) => w !== want[n])}`); });
    }
  }
  assert.ok(many > 200 && shots > 20 && clips > 10, `${many} asks found more than one thing, ${shots} more than one shot, and ${clips} more than one clip to show`);
  assert.deepEqual([wrong.length, wrong.slice(-12)], [0, []]);
});

test('who may read the private records finds them in one list with the open ones, by how well each fits', async () => {
  const d = homes.lanterns;
  const classes = (table) => d.store.db.prepare(`SELECT DISTINCT class FROM ${table}`).all().map((r) => r.class);
  assert.deepEqual([classes('search'), classes('search_private')], [['D'], ['P']]);
  const all = (text, more = {}) => d.store.search({ text, project: 'film', types: ['claim'], any: true, limit: 200, ...more });
  const [open, both] = [all('lantern pier'), all('lantern pier', { privateTypes: ['claim'] })];
  assert.deepEqual(both.filter((h) => h.class === 'D'), open, 'the open ones as they were');
  assert.deepEqual(both.map((h) => h.score), both.map((h) => h.score).sort((a, b) => a - b));
  // "lantern" alone, thirty times, is kept: each fits better than an open one that says it once among other words,
  // and worse than the one that says both words asked for.
  const saysBoth = both.findIndex((h) => d.store.getClaim(h.ref).value === 'lantern lantern by the pier');
  const kept = both.map((h, i) => (h.class === 'P' ? i : -1)).filter((i) => i >= 0);
  const once = both.findIndex((h) => d.store.getClaim(h.ref).value === 'the anchor hangs beside a lantern');
  assert.equal(kept.length, 30);
  assert.ok(saysBoth < kept[0] && kept.at(-1) < once, JSON.stringify([saysBoth, kept[0], kept.at(-1), once]));
});

test('a row is weighed as FTS5 weighs it, among all rows of an index and among those that may be read alone', () => {
  const { next } = rng(7);
  const WORDS = 'anchor anchors anchored lantern pier wall the of harbour town deck chain copper meadow running run'.split(' ');
  const text = (most) => Array.from({ length: Math.floor(next() * most) }, () => WORDS[Math.floor(next() * next() * WORDS.length)]).join(' ');
  const rows = Array.from({ length: 400 }, (_, i) => [text(i % 50 ? 12 : 300), text(5), `r${i}`]);
  const db = new DatabaseSync(':memory:');
  for (const [name, how] of [['plain', ''], ['stems', ", tokenize = 'porter unicode61'"]]) {
    const make = (table, list) => {
      db.exec(`CREATE VIRTUAL TABLE ${table} USING fts5(a, b, ref UNINDEXED${how})`);
      for (const r of list) db.prepare(`INSERT INTO ${table} VALUES (?, ?, ?)`).run(...r);
    };
    const may = (ref) => Number(ref.slice(1)) % 3 > 0;
    make(name, rows);
    make(`${name}_some`, rows.filter((r) => may(r[2])));
    const refs = new Map(db.prepare(`SELECT rowid AS at, ref FROM ${name}`).all().map((r) => [r.at, r.ref]));
    for (const phrases of [['"anchor"'], ['"anchor"', '"lantern"'], ['"run"*', '"deck"', '"the"'], ['"copper meadow"', '"pier"', '"nowhere"']]) {
      for (const [index, more] of [[name, { counts: () => countsOf(db, name, phrases) }], [`${name}_some`, { may: (at) => may(refs.get(at)), counts: () => countsOver(db, name, (at) => may(refs.get(at))) }]]) {
        const want = db.prepare(`SELECT ref, bm25(${index}) AS score FROM ${index} WHERE ${index} MATCH ? ORDER BY ref`).all(phrases.join(' OR '));
        const got = fitting(db, { table: name, columns: ['a', 'b'], stems: name === 'stems', phrases, fields: ['ref'], ...more }).sort((x, y) => (x.ref < y.ref ? -1 : 1));
        assert.deepEqual(got.map((r) => r.ref), want.map((r) => r.ref));
        assert.ok(want.length > 5 && got.every((r, i) => Math.abs(r.score - want[i].score) < 1e-9), `${index} ${phrases}`);
      }
    }
  }
  db.close();
});
