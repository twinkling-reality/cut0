// A version or a shot saved without a reason is kept, and the answer asks for the reason in one line that
// shows the form to give it in (src/says-why.mjs): for a version file, for versions grouped with
// film_parts and for one marked done. Held against a made-up agent that gives no reason by itself and
// does only what an answer asks of it, word for word.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { tool } from './helpers.mjs';
import { madeFilm, CLIPS, P, wordsIn } from './loop-made.mjs';
import { DAEMON, agentActor, extractorActor } from '../src/store.mjs';
import { askInFile, reasonOf, NO_LINE } from '../src/says-why.mjs';
import { readVersion } from '../src/work-folders/version-file.mjs';

let f;
let chat;
const Q = 'quiet';
const S = { session: 'aaaaaaaa-2' };
const BARE = { why: undefined };
const bare = (...list) => f.cut(...list.map(([n, a, b]) => [n, a, b, BARE]));
const step = (files) => f.hear(chat.token, 'version_faults', { ...S, at: 'step', cwd: f.work, files });
before(async () => {
  f = await madeFilm('why', { parts: ['Opening', 'Market', 'Evening', 'Night', 'Dawn'] });
  chat = await f.chat();
  await f.look();
  await f.hear(chat.token, 'session_brief', S);
});
after(async () => { await f?.d.stop(); });

// The made-up agent: it fills in a form it is shown, and nothing else.
const filled = (form, n = '') => `made up${n && ` ${n}`}, for: ${form.slice(1, -1)}`;
function obeyFile(file, answer) {
  if (!file) return 0;
  const doc = JSON.parse(fs.readFileSync(file, 'utf8'));
  let did = 0;
  const line = /"line": "(<[^>]*>)"/.exec(answer)?.[1];
  if (line) { doc.line = filled(line); did++; }
  const form = /in shot (\d+)(?:, and so in each)?, "why": "(<[^>]*>)"/.exec(answer);
  if (form) {
    // The shots it names: "shots 2, 5 to 7 and 9", or "its 4 shots".
    const named = /shots? ((?:\d+(?:, | and | to )?)+) gives? no reason/.exec(answer)?.[1];
    const runs = named ? [...named.matchAll(/(\d+)(?: to (\d+))?/g)].map((m) => [Number(m[1]), Number(m[2] ?? m[1])]) : [[1, doc.shots.length]];
    doc.shots.forEach((s, i) => { if (runs.some(([a, b]) => i + 1 >= a && i + 1 <= b)) { s.why = filled(form[2], i + 1); did++; } });
  }
  if (did) fs.writeFileSync(file, JSON.stringify(doc));
  return did;
}
async function obeyRecords(token, answer) {
  const form = /in this form[^:]*: (\{.*?\]\})\./.exec(answer)?.[1];
  if (!form) return 0;
  const body = JSON.parse(form);
  const ids = /((?:b\d+(?:, | and )?)+) gives? no reason/.exec(answer)[1].match(/b\d+/g);
  body.version_states = ids.map((branch) => ({ branch, why: filled(body.version_states[0].why) }));
  await f.ask(token, 'propose', body);
  return ids.length;
}
const reasons = (ids) => ids.filter((id) => reasonOf(f.d.store.getBranch(id))).length;

test('a version file saved without reasons: one line with the form, and the record says the reason once it is written', async () => {
  const one = await f.save('opening-v1', f.cut(['boat', 0, 4], ['gull', 1, 4]), { line: 'a quiet opening' });
  assert.match(await step([f.file('opening-v1')]), /^cut0 checked b\d+ [^\n]*:\n- When a shot's sound starts before its picture [^\n]*$/, 'no reason is asked of one that gives them; how a file says where a sound starts is said once');
  const file = f.write('opening-v2', bare(['boat', 0, 3], ['rope', 1, 4], ['lamp', 2, 5]), { after: 'v1', line: undefined });
  const text = await step([file]);
  const two = f.branch('opening-v2');
  assert.deepEqual(text.split('\n').slice(1), [
    `- This version and shots 2 and 3 give no reason. Write them in the file, in this form: "line": "<why this version: what it does that ${one} does not>" and, in shot 2, and so in each, "why": "<why shot 2 comes after shot 1>".`,
  ], 'shot 1 was in the version before, and its reason is carried');
  assert.ok(wordsIn(text) < 75);
  assert.equal(await step([file]), '', 'once for a state of a version');
  assert.equal(reasonOf(f.d.store.getBranch(two)), null);

  // The form sent back as it is says nothing.
  const doc = JSON.parse(fs.readFileSync(file, 'utf8'));
  fs.writeFileSync(file, JSON.stringify({ ...doc, line: `<why this version: what it does that ${one} does not>` }));
  assert.match(await step([file]), /Still as it was: reasons not given\./);

  assert.equal(obeyFile(file, text), 3);
  assert.match(await step([file]), new RegExp(`^cut0 checked ${two} .*: what it found before is put right\\.$`));
  assert.match(reasonOf(f.d.store.getBranch(two)), /^made up, for: why this version/, 'the record of the version says it too');
  assert.equal((await f.d.store.verifyChain()).ok, true);
  const was = f.d.store.getBranch(two);
  f.d.store.rebuildViews();
  assert.deepEqual(f.d.store.getBranch(two), was, 'and says it again after the views are made anew');
});

test('versions saved as records: the answer asks with the first of them as the example, and takes the reason once', async () => {
  // A film of its own, whose parts its owner has not arranged.
  f.d.store.createProject(DAEMON, { id: Q });
  const token = await f.lane('cutter');
  const night = (await f.ask(token, 'film_parts', { project: Q, patch: [{ op: 'upsert_part', name: 'Night', current: null }] })).scenes[0].id;
  const made = await f.ask(token, 'film_parts', { project: Q, patch: [
    { op: 'add_version', scene: night, label: 'Night one', state: 'not built' },
    { op: 'add_version', scene: night, label: 'Night two', state: 'not built', why: 'the lamp comes first' },
    { op: 'add_version', scene: night, label: 'Night three', state: 'not built' },
  ] });
  const [a, b, c] = made.branches.map((x) => x.id);
  assert.ok(made.line.endsWith(` ${a} and ${c} give no reason. Say it with propose, in this form, one entry for each: {"project":"${Q}","version_states":[{"branch":"${a}","why":"<why this version: what it is for>"}]}.`), made.line);
  // Asked again when such a version is marked as done, and not at every step before.
  const going = await f.ask(token, 'propose', { project: Q, version_states: [{ branch: c, state: 'building' }] });
  assert.doesNotMatch(going.line, /no reason/);
  const done = await f.ask(token, 'propose', { project: Q, version_states: [{ branch: c, state: 'done' }, { branch: b, state: 'done' }] });
  assert.match(done.line, new RegExp(`${c} gives no reason\\. Say it with propose, in this form: .*what it does that ${b} does not`));

  const form = await tool(f.d, token, 'propose', { project: Q, version_states: [{ branch: a, why: '<why this version: what it is for>' }] });
  assert.equal(form.status, 422);
  assert.match(form.text, /the form with nothing filled in/);
  assert.equal(await obeyRecords(token, made.line), 2);
  assert.equal(reasons([a, b, c]), 3);
  assert.equal(f.d.store.getBranch(c).state, 'done', 'what else is known of it stands');
  const again = await tool(f.d, token, 'propose', { project: Q, version_states: [{ branch: a, why: 'another' }] });
  assert.equal(again.status, 409);
  // Another lane gives no reason in this one's place.
  const other = await f.lane('other');
  const d = (await f.ask(token, 'film_parts', { project: Q, patch: [{ op: 'add_version', scene: night, label: 'Night four', state: 'not built' }] })).branches[0].id;
  assert.equal((await tool(f.d, other, 'propose', { project: Q, version_states: [{ branch: d, why: 'not mine to say' }] })).status, 403);
  // It is found by its reason like any other, by the one who wrote it.
  const found = JSON.stringify(await f.ask(token, 'find', { project: Q, text: 'made up what it is for' }));
  assert.ok(found.includes(a), found.slice(0, 400));
});

test('a reason given later is as private as its version, never more: an open version takes none that is private, and a log that holds one keeps it from every reader', async () => {
  const own = 'dawn-film';
  f.d.store.createProject(DAEMON, { id: own, title: 'Made up, with a private reason' });
  const token = await f.lane('keeper');
  const dawn = (await f.ask(token, 'film_parts', { project: own, patch: [{ op: 'upsert_part', name: 'Dawn', current: null }] })).scenes[0].id;
  const open = (await f.ask(token, 'film_parts', { project: own, patch: [{ op: 'add_version', scene: dawn, label: 'Dawn one', state: 'not built' }] })).branches[0].id;
  const refused = await tool(f.d, token, 'propose', { project: own, version_states: [{ branch: open, why: 'a zorilla for his mother', class: 'P' }] });
  assert.equal(refused.status, 422, refused.text);
  assert.match(refused.text, /\.class","fix":"version b\d+ is open, and its reason is read with it/);
  // As a cut0 that took one wrote it.
  const reads = async () => JSON.stringify([f.d.store.getBranch(open), await f.ask(token, 'read', { uri: `cut0://branch/${open}` }), await f.ask(token, 'find', { project: own, text: 'zorilla mother' }),
    f.d.store.db.prepare("SELECT ref FROM reason_search WHERE reason_search MATCH 'zorilla'").all()]);
  f.d.store.appendEvents([{ env: { ...agentActor('keeper'), project: own, ref: open, class: 'P' }, kind: 'version_state', payload: { branch: open, why: 'a zorilla for his mother' } }]);
  assert.doesNotMatch((await reads()).replaceAll('zorilla mother', ''), /for his mother|"ref"/);
  assert.deepEqual(f.d.store.rebuildViews().changed, []);
  assert.doesNotMatch((await reads()).replaceAll('zorilla mother', ''), /for his mother|"ref"/);
  // It still takes an open one, and a private version takes one that is private with it.
  await f.ask(token, 'propose', { project: own, version_states: [{ branch: open, why: 'it starts on the water' }] });
  assert.equal(reasonOf(f.d.store.getBranch(open)), 'it starts on the water');
  const shut = (await f.ask(token, 'film_parts', { project: own, patch: [{ op: 'add_version', scene: dawn, label: 'Dawn two', state: 'not built', class: 'P' }] })).branches[0].id;
  await f.ask(token, 'propose', { project: own, version_states: [{ branch: shut, why: 'a genet for his father' }] });
  assert.deepEqual([f.d.store.getBranch(shut).class, reasonOf(f.d.store.getBranch(shut))], ['P', 'a genet for his father']);
  assert.equal(f.d.store.db.prepare('SELECT class FROM events ORDER BY id DESC LIMIT 1').get().class, 'P');
});

test('a made-up agent that does only what it is asked ends with a reason on every version and shot', async () => {
  // Ten versions over three parts, as an agent saves them: most with no reason at all.
  const list = [];
  for (const part of ['market', 'evening', 'dawn']) {
    list.push([`${part}-v1`, bare(['boat', 0, 4], ['gull', 1, 3], ['net', 2, 6])]);
    list.push([`${part}-v2`, f.cut(['boat', 0, 4], ['rope', 1, 3, BARE], ['net', 2, 6, BARE], ['lamp', 1, 2, BARE]), { line: 'the rope before the net' }]);
    list.push([`${part}-v3`, bare(['lamp', 4, 8], ['gull', 8, 12])]);
  }
  list.push(['dawn-v4', bare(['net', 10, 12])]);
  const count = () => {
    const at = { versions: 0, shots: 0, of: 0 };
    for (const [n] of list) {
      at.versions += reasonOf(f.d.store.getBranch(f.branch(n))) ? 1 : 0;
      const v = f.d.workFolders.story.said(P, f.branch(n));
      at.shots += v.shots - v.no_why.length;
      at.of += v.shots;
    }
    return at;
  };
  for (const [n, shots, more = { line: undefined }] of list) await f.save(n, shots, more);
  const was = count();
  // It goes over its files, hears what cut0 says of each, and does that. One answer may be about several
  // versions, each under its own name; the file it just wrote is always among them, however many there are.
  let asked = 0;
  const named = new Map(list.map(([n]) => [f.branch(n), f.file(n)]));
  for (const file of named.values()) {
    const text = await step([file]);
    for (const block of text.split(/^(?=cut0 checked )/m)) if (obeyFile(named.get(/^cut0 checked (b\d+)/.exec(block)?.[1]), block)) asked++;
  }
  await f.look(); // what it wrote last is read at cut0's next look at the folder
  const now = count();
  assert.deepEqual([was.versions, now.versions, now.shots, now.of], [3, list.length, now.of, now.of], `asked ${asked}; before ${JSON.stringify(was)}, after ${JSON.stringify(now)}`);
});

test('three versions in one step, each with all there is to say: what is wrong, the reason, what to look at, then the counts, in 1,700 characters', async () => {
  const g = await madeFilm('why-long', { parts: ['Opening', 'Market'] });
  const says = (name, text) => {
    const words = text.split(' ').map((w, i) => [0.1 + i / 2, 0.5 + i / 2, w]);
    const run = g.d.store.startRun(extractorActor('speech', 'test', '1'), P, { asset: CLIPS[name], params: {} });
    g.d.store.observe(run, [{ name: 'speech.text', about: { asset: CLIPS[name], in: '0.1', out: String(words.at(-1)[1]) }, value: { text, words } }]);
  };
  const seen = (name, face) => {
    const run = g.d.store.startRun(extractorActor('vision', 'vision', '1'), P, { asset: CLIPS[name], params: { every_s: 0.5 } });
    const at = Array.from({ length: 40 }, (_, i) => i / 2 + 0.25);
    g.d.store.observe(run, [{ name: 'vision.faces', value: { frames: at.map((t) => ({ t, faces: [{ print: face, box: [0.1, 0.1, 0.2, 0.2] }] })) } }, { name: 'vision.frames', value: { frames: at.map((t) => ({ t, people: 1, faces: 1, labels: [[name, 0.9]] })) } }]);
  };
  try {
    await g.owned('setting', { name: 'vision.faces', value: true });
    await g.owned('setting', { name: 'share.speech', value: true });
    await g.owned('setting', { name: 'presence.say', value: true });
    const repRule = (await g.owned('precedent', { kind: 'rule', scope: 'rule', text: 'No repeated moments.' })).ref;
    await g.owned('check', { precedent: repRule, measure: 'footage.repeat', min_overlap_s: 0.2 });
    says('lamp', 'well we took the long road over the hill');
    says('rope', 'so we took the long road over a bridge');
    seen('boat', [1, 0, 0, 0]);
    const c = await g.chat();
    const hear = (files) => g.hear(c.token, 'version_faults', { ...S, at: 'step', cwd: g.work, files });
    await g.hear(c.token, 'session_brief', S);
    await g.save('market-v1', g.cut(['lamp', 0, 4], ['rope', 0, 4]));
    await hear();
    // A cut word is told of only where the file says the sound stops there too (cut-words-known.test.mjs).
    const bad = (n) => g.write(n, g.cut(['lamp', 0, 4.2, { ...BARE, sound_in: 0, sound_out: 4.2 }], ['rope', 0, 4.2, BARE], ['gull', 1, 5, BARE]), { line: undefined });
    // Two of them name parts the film has not: that is said in front, in the same limit.
    const text = await hear([bad('opening-v1'), bad('dusk-v1'), bad('noon-v1')]);
    assert.ok(text.length <= 1700, `${text.length} characters`);
    const ids = ['opening-v1', 'dusk-v1', 'noon-v1'].map((n) => g.branch(n));
    const blocks = text.split(/^(?=cut0 checked )/m).slice(1);
    assert.deepEqual(blocks.map((b) => /^cut0 checked (b\d+)/.exec(b)[1]), ids, 'every one of them is told of');
    for (const b of blocks) assert.match(b, /\n- Shown twice: /, 'the gravest of each');

    // Also enable the standing word-cut rule so late-v1 reports mid-word cuts alongside repeats.
    await g.owned('check', { precedent: repRule, measure: 'word.cut' });
    const one = await hear([bad('late-v1')]);
    const order = ['- Shown twice: ', '- Cut inside a spoken word: ', '- This version and ', '- To look at, the same words in two clips', 'Counted in '].map((x) => one.indexOf(x));
    assert.ok(order.every((at, i) => at > (order[i - 1] ?? 0)), `${order}\n${one}`);
    // With a reason on it and the cut word fixed (at 4.0 between words), only what is to know and to look at is left: what was wrong is put right.
    g.write('late-v1', g.cut(['lamp', 0, 4.0], ['rope', 0, 4.0], ['gull', 1, 5]));
    const right = await hear([g.file('late-v1')]);
    assert.match(right, /what it found before is put right\./);
    assert.doesNotMatch(right, /no reason/);
  } finally { await g.d.stop(); }
});

test('the words, for each thing that can be missing', () => {
  const says = (x) => askInFile({ line: true, shots: 4, missing: [], ...x });
  assert.equal(says({}), null);
  assert.equal(says({ missing: [3] }), 'Shot 3 gives no reason. Write it in the file, in this form: in shot 3, "why": "<why shot 3 comes after shot 2>".');
  assert.match(says({ missing: [1, 2, 3, 4] }), /^Its 4 shots give no reason\. Write them .*in shot 1, and so in each, "why": "<why it opens with shot 1>"\.$/);
  assert.match(says({ shots: 1, missing: [1] }), /^Its one shot gives no reason\. Write it /);
  assert.equal(says({ line: false }), 'This version gives no reason. Write it in the file, in this form: "line": "<why this version: what it is for>".');
  assert.match(says({ line: false, missing: [2], before: 'b9' }), /^This version and shot 2 give no reason\. Write them .*that b9 does not>" and, in shot 2, "why"/);
  assert.equal(reasonOf({ rationale: NO_LINE }), null);
  const { version } = readVersion(JSON.stringify({ line: '<why this version: what it is for>', shots: [{ media: 'x', in: 0, out: 1, why: '<why it opens with shot 1>' }, { media: 'y', in: 0, out: 1, why: 'a < b' }] }), 'opening-v1.json');
  assert.deepEqual([version.line, version.shots[0].why, version.shots[1].why], [null, undefined, 'a < b']);
});
