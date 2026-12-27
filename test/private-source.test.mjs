// What is written from something the owner keeps private is private too: a rule made of his private noes, the
// check of one he narrowed, the quote in an agent's suggestion, his reason for setting one aside. Each way
// there is, one by one, on made-up films. The test of them all: two films that differ in nothing but those
// words read the same to an agent, letter for letter, also from a log written before cut0 saw to it.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { boardGet, startTestDaemon, tool, request, bearer, tmpDir } from './helpers.mjs';
import { madeActs, FILM, OTHER } from './acts-made.mjs';
import { hashEvent } from '../src/store-chain.mjs';
import { COLS, ZERO } from '../src/store-schema.mjs';
import { classFrom } from '../src/private-source.mjs';

const FILMS = [FILM, OTHER];

// Every way something new is written from something private. Each gets a word of its own, and puts it in the
// private record and in all that is written from it. `share` lets his agents read his private words for a while.
const WAYS = {
  async 'a suggestion made of his private noes, taken as offered'(w, x) {
    for (let i = 0; i < 3; i++) await x.owned('precedent', { kind: 'rejection', scope: 'item', text: `Not the ${w} look ${i}`, topics: [`look-${w}`], class: 'P' });
    await x.owned('rule', { suggestion: (await x.suggested(w)).id, level: 'work' });
  },
  async 'one taken in his own words'(w, x) {
    for (let i = 0; i < 3; i++) await x.owned('precedent', { kind: 'correction', scope: 'item', text: `Slower in the ${w} part ${i}`, topics: [`pace-${w}`], class: 'P' });
    await x.owned('rule', { suggestion: (await x.suggested(w)).id, level: 'person', text: `Give every ${w} part its time` });
  },
  async 'one with a number in it, so that a check is written too'(w, x) {
    for (let i = 0; i < 3; i++) await x.owned('precedent', { kind: 'note', scope: 'item', text: `No shot shorter than 1.${i + 1} s in the ${w} part`, topics: [`length-${w}`], class: 'P' });
    await x.owned('rule', { suggestion: (await x.suggested(w)).id, level: 'work' });
  },
  async 'one he turned down, offered again by an agent'(w, x) {
    for (let i = 0; i < 3; i++) await x.owned('precedent', { kind: 'rejection', scope: 'item', text: `Never that ${w} colour ${i}`, topics: [`colour-${w}`], class: 'P' });
    await x.owned('rule', { suggestion: (await x.suggested(w)).id, drop: true });
    const r = await x.suggest({ measure: 'shot.length', min: 1.25, quote: `Never that ${w} colour 1`, said: 'in the chat' });
    assert.equal(r.status, 422, r.text);
    x.say(r.text);
  },
  async 'a private rule whose words he took back by themselves, its check then changed'(w, x) {
    for (const [min, film, change] of [[2.1, OTHER, { level: 'work' }], [2.2, FILM, { level: 'work', text: `The ${w} way: shots 2.25 s or longer` }]]) {
      const text = `Every ${w} shot at least ${min} seconds`;
      const t = (await x.owned('precedent', { kind: 'rule', text, class: 'P', level: 'person' })).ref;
      await x.owned('check', { measure: 'shot.length', min, level: 'person', text, precedent: t });
      await x.owned('precedent', { kind: 'reversal', supersedes: [t], level: 'person' });
      await x.owned('rule', { rule: (await x.ruled(w, film)).id, ...change }, film);
    }
  },
  async 'the same, and then he set it for everything he makes'(w, x) {
    const text = `Every ${w} shot at least 2.3 seconds`;
    const t = (await x.owned('precedent', { kind: 'rule', text, class: 'P' })).ref;
    await x.owned('check', { measure: 'shot.length', min: 2.3, text, precedent: t });
    await x.owned('precedent', { kind: 'reversal', supersedes: [t] });
    await x.owned('rule', { rule: (await x.ruled(w)).id, level: 'person' });
  },
  async 'a check that names private words, or rests on them beside others'(w, x) {
    const text = `Every ${w} shot at least 2.4 seconds`;
    const t = (await x.owned('precedent', { kind: 'rule', text, class: 'P' })).ref;
    await x.owned('check', { measure: 'shot.length', min: 2.41, text: `For ${w} alone`, cites: [t] });
    const q = (await x.owned('check', { measure: 'shot.length', min: 2.42, text, precedent: t })).ref;
    await x.owned('check', { measure: 'shot.length', min: 2.43, text: `Wider for ${w}`, supersedes: q, level: 'person' });
  },
  async 'the same words as a private rule, written as a check long after it'(w, x) {
    const text = `In ${w} light: shots 2.5 s or longer`;
    await x.owned('precedent', { kind: 'rule', text, class: 'P' });
    for (let i = 0; i < 9; i++) await x.owned('precedent', { kind: 'note', scope: 'item', text: `Something else ${i}`, topics: ['other'] });
    await x.owned('check', { measure: 'shot.length', min: 2.5, text });
  },
  async 'a ruling that replaces, cites or comes from a private one, or is about private versions or a private question'(w, x) {
    const t = (await x.owned('precedent', { kind: 'rule', text: `Only ${w} skies`, class: 'P' })).ref;
    await x.owned('precedent', { kind: 'rule', text: `So ${w} skies it is`, cites: [t] });
    await x.owned('precedent', { kind: 'note', scope: 'item', text: `As I said of ${w} skies`, origin: t, topics: ['sky'] });
    await x.owned('precedent', { kind: 'rule', text: `And ${w} seas`, supersedes: [t] });
    const [a, b] = [await x.version('Market', `The ${w} cut`, [['boat', 1, 3]], { class: 'P' }), await x.version('Market', 'Plain cut', [['boat', 2, 4]])];
    await x.owned('precedent', { kind: 'pick', branches: [a, b], pick: a, text: `The ${w} one` });
    const d = await x.ask({ choice: `ending-${w}`, question: `The ${w} ending?`, class: 'P', options: [{ id: 'a', label: `${w} sea` }, { id: 'b', label: 'Hill' }] });
    await x.owned('story_pick', { choice: d, option: 'a', text: `Yes, ${w}` });
  },
  async 'a suggestion that quotes private words read while they were shared, taken'(w, x) {
    const t = (await x.owned('precedent', { kind: 'rule', text: `Let the ${w} water breathe`, class: 'P' })).ref;
    await x.shared(() => x.suggest({ measure: 'shot.length', min: 2.6, quote: `Let the ${w} water breathe`, said: `his rule on ${w} water`, precedent: t, why: `he wants ${w} water slow` }));
    await x.owned('rule', { suggestion: (await x.suggested('2.6 s')).id, level: 'work' });
  },
  async 'one that names the private record in words only, left waiting'(w, x) {
    const t = (await x.owned('precedent', { kind: 'rule', text: `Hold on the ${w} hills`, class: 'P' })).ref;
    await x.shared(() => x.suggest({ measure: 'shot.length', min: 2.7, quote: `slow ${w}`, said: `from ${t}, which is on ${w}` }));
  },
  async 'one that does not say where the words are from, turned down with a reason'(w, x) {
    await x.owned('words', { text: `I would keep the ${w} morning long`, class: 'P' });
    await x.owned('precedent', { kind: 'note', scope: 'item', text: `More of the ${w} evening please`, class: 'P', topics: ['evening'] });
    await x.shared(() => x.suggest({ measure: 'shot.length', min: 2.8, quote: `more of the ${w} evening`, said: 'he wrote it' }));
    const y = (await x.suggested('2.8 s')).id;
    await x.owned('check', { decline: y, reason: `Not for ${w}` });
    const again = await x.suggest({ measure: 'shot.length', min: 2.8, quote: 'shots 2.8 s or longer', said: 'in the chat' });
    assert.equal(again.status, 422, again.text);
    x.say(again.text);
  },
  async 'one whose reason repeats them, beside a quote of what he said in the open'(w, x) {
    await x.owned('precedent', { kind: 'note', scope: 'item', text: 'Let things last', topics: ['last'] });
    await x.owned('precedent', { kind: 'note', scope: 'item', text: `The ${w} boat above all`, class: 'P', topics: ['boat'] });
    await x.shared(() => x.suggest({ measure: 'shot.length', min: 2.9, quote: 'Let things last', said: 'a note of his', why: `he also wrote "The ${w} boat above all"` }));
  },
  async 'a lift of a private rule, asked for and turned down, and one he made other words of'(w, x) {
    for (const [i, answer] of [(s) => ['lift', { decline: s.id, reason: `No, ${w} is for here` }], (s) => ['rule', { suggestion: s.id, level: 'person', text: `All things ${w}` }]].entries()) {
      const t = (await x.owned('precedent', { kind: 'rule', text: `Only ${w} doors ${i}`, class: 'P' })).ref;
      await x.shared(() => x.propose({ lifts: [{ precedent: t, level: 'person', works: [OTHER], why: `he says ${w} doors in both` }] }));
      await x.owned(...answer(await x.suggested(`doors ${i}`)));
    }
    const t = (await x.owned('precedent', { kind: 'rule', text: `Only ${w} roofs`, class: 'P' })).ref;
    await x.shared(() => x.propose({ lifts: [{ precedent: t, level: 'person', works: [OTHER], why: `he says ${w} roofs in both` }] }));
    const u = (await x.owned('precedent', { kind: 'rule', text: `Only ${w} walls`, class: 'P' })).ref;
    await x.owned('lift', { precedent: u, level: 'person', reason: `I want ${w} all over` });
  },
  async 'a private rule set aside in one film, with his reason, and its check'(w, x) {
    const text = `Every ${w} shot at least 3.1 seconds`;
    const t = (await x.owned('precedent', { kind: 'rule', text, class: 'P', level: 'person' })).ref;
    const q = (await x.owned('check', { measure: 'shot.length', min: 3.1, level: 'person', text, precedent: t })).ref;
    for (const rule of [t, q]) await x.owned('override', { rule, reason: `No ${w} in this one` }, OTHER);
  },
  async 'a clash an agent reports between a private rule and an open one'(w, x) {
    const t = (await x.owned('precedent', { kind: 'rule', text: `Always the ${w} gate`, class: 'P' })).ref;
    const o = (await x.owned('precedent', { kind: 'rule', text: 'Never a gate' })).ref;
    await x.shared(() => x.propose({ conflicts: [{ between: [t, o], why: `one wants the ${w} gate` }] }));
  },
  async 'a private ruling of his passed on again by an agent'(w, x) {
    await x.owned('precedent', { kind: 'rule', text: `Keep the ${w} bell ringing`, class: 'P' });
    await x.shared(() => x.relay({ kind: 'rule', text: `Keep the ${w} bell ringing`, words_kind: 'verbatim', source: [{ file: 'notes.md', quote: `the ${w} bell` }] }));
  },
  async 'a verdict, a hold and a state on a private version'(w, x) {
    const b = await x.version('Evening', `The ${w} evening`, [['lamp', 1, 5]], { class: 'P' });
    await x.owned('version_state', { branch: b, verdict: { status: 'keep', text: `Yes, ${w}` } });
    const c = await x.version('Evening', `A second ${w} evening`, [['lamp', 6, 9]], { class: 'P', held: `is ${w} right?` });
    await x.owned('verdict', { target: c, verdict: 'accept', note: `This ${w} one` });
    await x.owned('hold_answer', { branch: c, text: `It is ${w}` });
  },
  async 'the state of a private note, with a reason'(w, x) {
    const t = (await x.owned('precedent', { kind: 'note', scope: 'item', text: `The ${w} lamp is too bright`, class: 'P', topics: ['lamp'] })).ref;
    await x.owned('note_status', { note: t, status: 'answered', reason: `The ${w} lamp is fine now` });
  },
  async 'a private part proposed by an agent, turned down in his words, and one he named in the open'(w, x) {
    await x.propose({ scenes: [{ action: 'add', name: `The ${w} shore`, class: 'P', reason: `he likes ${w}` }] });
    const p = x.m.d.store.listSceneProposals(FILM, { status: 'open' }).at(-1).id;
    await x.owned('scene_answer', { proposal: p, answer: 'decline', text: `No ${w} shore` });
    await x.owned('scene', { action: 'add', name: `The ${w} yard`, class: 'P' });
    await x.owned('scene', { action: 'rename', scene: x.m.d.store.sceneRows(FILM).at(-1).id, name: 'The yard', class: 'D' });
  },
  async 'a private ask, answered by an agent'(w, x) {
    const k = (await x.owned('ask_agent', { text: `Where did the ${w} boat go?`, class: 'P' })).ref;
    await x.shared(() => x.propose({ branches: [{ scene: x.m.S[FILM].Opening, label: 'Boat back', rationale: 'asked for, for the light', ranges: [{ asset: x.m.C[FILM].boat, in: 5, out: 8 }] }], answers_asks: [k] }));
    await x.owned('ask_agent', { take_back: (await x.owned('ask_agent', { text: `And the ${w} net?`, class: 'P' })).ref });
  },
};

const letters = (i) => String.fromCharCode(97 + Math.floor(i / 26)) + String.fromCharCode(97 + (i % 26));
const wordOf = (root, i) => `${root}${letters(i)}`;

async function world(name, root) {
  const m = await madeActs(name, { measure: false });
  const told = [];
  const passer = m.d.leadToken;
  // What he, or an agent for him, marks private itself, by the events it writes.
  const marked = new Set();
  const marks = (f, isPrivate) => async (...a) => {
    const before = m.d.store.head().id;
    const r = await f(...a);
    await new Promise((on) => setTimeout(on, 2)); // each at a time of its own, so that a list by time has one order
    if (isPrivate(...a)) for (let id = before + 1; id <= m.d.store.head().id; id++) marked.add(id);
    return r;
  };
  const x = {
    m, owned: marks(m.owned, (what, body) => body.class === 'P'), version: marks(m.version, (scene, label, shots, more) => more?.class === 'P'),
    suggest: (body) => m.suggest(body),
    propose: marks(async (body) => m.ok(await tool(m.d, m.agent, 'propose', { project: FILM, ...body }), 201), (body) => Object.values(body).some((list) => list[0]?.class === 'P')),
    ask: async (decision) => (await x.propose({ decisions: [decision] })).records.decisions[0],
    relay: async (precedent) => m.ok(await tool(m.d, passer, 'relay', { project: FILM, precedent }), [200, 201]),
    shared: async (f) => { for (const p of FILMS) await m.share('share.private', true, p); const r = await f(); if (r?.status) m.ok(r, 201); for (const p of FILMS) await m.share('share.private', false, p); },
    suggested: async (word) => { const s = (await m.rules()).suggested.find((y) => JSON.stringify(y).includes(word)); assert.ok(s, `a suggestion with ${word} waits`); return s; },
    ruled: async (word, film = FILM) => { const r = (await m.rules(film)).rules.find((y) => y.text.includes(word)); assert.ok(r, `he sees the rule with ${word}`); return r; },
    say: (text) => told.push(text),
  };
  const chats = {};
  for (const film of FILMS) {
    const { connect } = await m.owned('connect', { name: `chat-${film}` }, film);
    chats[film] = /Bearer (\S+?)"/.exec(connect.line)[1];
    m.ok(await tool(m.d, chats[film], 'session_brief', { session: 'old' }));
  }
  const failed = {};
  for (const [i, [way, run]] of Object.entries(WAYS).entries()) {
    try { await run(wordOf(root, i), x); } catch (e) { failed[way] = e.message; }
  }
  return { m, chats, told, failed, marked };
}

// All that an agent of these films can read of what he wrote, by what it asked.
async function reads({ d, agent }, chats) {
  const out = {};
  const ids = (sql) => d.store.db.prepare(sql).all().map((r) => r.uri);
  const uris = ['cut0://identities', 'cut0://skills', 'cut0://vocabulary', 'cut0://roles', 'cut0://projects', 'cut0://identity/brand', 'cut0://bible/brand',
    ...FILMS.flatMap((f) => [...['precedents', 'levels', 'checks', 'project', 'acts', 'story', 'learning', 'heard', 'taste', 'notes', 'explain', 'continuity', 'facts', 'film', 'references', 'ledger', 'shots', 'critic', 'presence', 'export-checks'].map((k) => `cut0://${k}/${f}`),
      ...['brief', 'precedents', 'decisions', 'bible', 'glossary'].map((k) => `cut0://md/${f}/${k}`)]),
    ...ids("SELECT 'cut0://precedent/' || id AS uri FROM precedents ORDER BY event"), ...ids("SELECT 'cut0://decision/' || id AS uri FROM decisions ORDER BY event"), ...ids("SELECT 'cut0://branch/' || id AS uri FROM branches ORDER BY event"),
    ...ids("SELECT 'cut0://' || CASE kind WHEN 'lift_proposal' THEN 'lift' ELSE kind END || '/' || id AS uri FROM level_records WHERE kind <> 'check_proposal' ORDER BY event")];
  for (const uri of uris) out[uri] = (await request(`${d.api}/api/read?uri=${encodeURIComponent(uri)}`, { headers: bearer(agent) })).text;
  for (const f of FILMS) {
    out[`brief ${f}`] = (await tool(d, agent, 'brief', { project: f })).text;
    for (const type of ['precedent', 'check', 'rule', 'override', 'lift', 'decision', 'branch', 'scene']) out[`find ${type} ${f}`] = (await tool(d, agent, 'find', { project: f, type })).text;
    out[`find words ${f}`] = (await tool(d, agent, 'find', { project: f, query: 'every shot at least seconds look part skies doors' })).text;
    out[`inbox ${f}`] = (await tool(d, agent, 'board_inbox', { project: f })).text;
    out[`a chat starts ${f}`] = (await tool(d, chats[f], 'session_brief', { session: 'new' })).text;
    out[`a chat goes on ${f}`] = (await tool(d, chats[f], 'turn_news', { session: 'old' })).text;
    out[`a helper starts ${f}`] = (await tool(d, chats[f], 'helper_brief', { session: 'old', helper: 'h1' })).text;
    out[`a lane goes on ${f}`] = (await tool(d, chats[f], 'lane_resume', { project: f })).text;
  }
  return out;
}
// What is another moment or another key, and no word of his.
const level = (text) => text.replace(/\d{4}-\d\d-\d\dT[\d:.]+Z/g, '<time>').replace(/\b\d\d:\d\d\b/g, '<clock>').replace(/"heard":"[0-9a-f-]{36}"/g, '"heard":"<id>"').replace(/\b[0-9a-f]{16,}\b/g, (x) => (/^a0000/.test(x) ? x : '<hash>')).replace(/"(ms|took_ms|bytes|age_s|seconds_ago|last_s|load)":[\d.]+/g, '"$1":0')
  .replace(/localhost:\d+|127\.0\.0\.1:\d+/g, '<here>');
const leaks = (all, root) => Object.keys(WAYS).map((way, i) => [way, Object.keys(all).filter((k) => all[k].toLowerCase().includes(wordOf(root, i)))]).filter(([, at]) => at.length);

// The same log as a cut0 from before wrote it: only what he marked private himself is so, and no check says
// that its words are. Chained anew with its own key, and its head with it.
function asBefore({ m, marked }) {
  const { dataDir, keyDir } = m.d;
  const key = crypto.createSecretKey(Buffer.from(fs.readFileSync(path.join(keyDir, 'log.key'), 'utf8').trim(), 'hex'));
  const db = new DatabaseSync(path.join(dataDir, 'cut0.db'));
  db.exec('DROP TRIGGER events_no_update');
  const write = db.prepare('UPDATE events SET class = ?, payload = ?, prev = ?, hash = ? WHERE id = ?');
  let prev = ZERO;
  let id = 0;
  let opened = 0;
  for (const row of db.prepare(`SELECT ${COLS.join(', ')} FROM events ORDER BY id`).all()) {
    if (row.class === 'P' && !marked.has(row.id)) { row.class = 'D'; opened += 1; }
    const { words_class: was, ...p } = JSON.parse(row.payload);
    if (was) row.payload = JSON.stringify(p);
    const hash = hashEvent(prev, row, key);
    write.run(row.class, row.payload, prev, hash, row.id);
    [prev, id] = [hash, row.id];
  }
  db.close();
  fs.writeFileSync(path.join(keyDir, 'head.json'), `${JSON.stringify({ id, hash: prev })}\n`, { mode: 0o600 });
  fs.rmSync(path.join(keyDir, 'checkpoint.json'), { force: true });
  return opened;
}

function same(worlds, all) {
  const apart = Object.keys(all[0]).filter((k) => level(all[0][k]) !== level(all[1][k])).map((k) => {
    const [a, b] = [level(all[0][k]), level(all[1][k])];
    const at = [...a].findIndex((c, i) => c !== b[i]);
    return `${k}: ${a.slice(Math.max(0, at - 60), at + 60)}`;
  });
  assert.deepEqual({ leaks: worlds.map(({ root }, i) => leaks(all[i], root)), apart }, { leaks: [[], []], apart: [] });
}

const worlds = [];
before(async () => { for (const root of ['amber', 'cobal']) worlds.push({ root, ...(await world(`private-source-${root}`, root)) }); });
after(async () => { for (const { m } of worlds) await m.d.stop(); });

test('nothing an agent reads is written from what he keeps private, in any of the ways there are', async () => {
  assert.deepEqual(worlds.map((x) => x.failed), [{}, {}]);
  const all = [];
  for (const { m, chats, told } of worlds) { const r = await reads(m, chats); told.forEach((text, i) => { r[`refused ${i}`] = text; }); all.push(r); }
  same(worlds, all);
  // He himself reads every word of it.
  const his = await Promise.all(FILMS.map((f) => boardGet(worlds[0].m.d, `/api/board/rules?project=${f}`)));
  for (const i of [0, 1, 2, 4, 5]) assert.ok(his.some((r) => r.text.includes(wordOf('amber', i))), Object.keys(WAYS)[i]);
});

test('nor from a log written before cut0 saw to it, and the log stays as it was written', async () => {
  const all = [];
  for (const w of worlds) {
    const { dataDir, port } = w.m.d;
    await w.m.stop();
    const opened = asBefore(w);
    assert.ok(opened > 25, `${opened} events stand open in the log`);
    const read = () => { const db = new DatabaseSync(path.join(dataDir, 'cut0.db'), { readOnly: true }); try { return db.prepare('SELECT hash, class FROM events ORDER BY id').all().map((r) => `${r.hash} ${r.class}`); } finally { db.close(); } };
    const events = read();
    w.m.d = await startTestDaemon('private-source-before', { dataDir, port, workFolders: false, claudeProjects: tmpDir('private-source-chats'), claudeCode: false, fcpWatch: false });
    assert.deepEqual([w.m.d.chain.ok, read().slice(0, events.length).join() === events.join()], [true, true]);
    all.push(await reads(w.m, w.chats));
  }
  same(worlds, all);
});

test('his words are read once, however much agents wrote beside them, and never from a write that was undone', async () => {
  const m = await madeActs('private-source-many', { measure: false });
  try {
    const { db } = m.d.store;
    await m.share('share.private', true);
    for (let i = 0; i < 40; i++) await m.owned('precedent', { kind: 'note', scope: 'item', text: `Morning number ${i} by the quay`, topics: ['quay'], ...(i % 2 ? {} : { class: 'P' }) });
    let rows = 0;
    const counted = { prepare(sql) { const q = db.prepare(sql); return { get: (...a) => q.get(...a), all: (...a) => q.all(...a), * iterate(...a) { for (const r of q.iterate(...a)) { rows += 1; yield r; } } }; } };
    const classOf = (quote) => classFrom(counted, { kind: 'check_proposal', project: FILM, type: 'agent', class: 'D', payload: { quote } });
    for (let i = 0; i < 40; i++) assert.equal(classOf(`morning number ${i} by the quay`), i % 2 ? 'D' : 'P', String(i));
    assert.ok(rows <= 60, `${rows} rows read for 40 quotes beside 40 words of his`);

    const last = db.prepare(`SELECT ${COLS.join(', ')} FROM events WHERE kind = 'precedent' ORDER BY id DESC LIMIT 1`).get();
    const cols = [...COLS, 'prev', 'hash'];
    const insert = db.prepare(`INSERT INTO events (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`);
    const write = (text, cls) => {
      const row = { ...last, id: m.d.store.head().id + 1, class: cls, prev: ZERO, hash: crypto.randomUUID(), payload: JSON.stringify({ ...JSON.parse(last.payload), text }) };
      insert.run(...cols.map((c) => row[c]));
    };
    db.exec('BEGIN');
    write('The lantern stays dark', 'P');
    assert.equal(classOf('the lantern stays dark'), 'P');
    db.exec('ROLLBACK');
    db.exec('BEGIN');
    write('Another thing altogether', 'D');
    assert.equal(classOf('the lantern stays dark'), 'D');
    db.exec('ROLLBACK');
  } finally { await m.stop(); }
});
