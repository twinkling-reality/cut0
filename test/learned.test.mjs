// What a person asks for again and again over the cuts of a film: an agent hears it before it acts, the person is asked
// whether it shall hold, and it is a rule once they said so. Nobody answers in their place.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { boardGet, ownerPost, startTestDaemon, tmpDir, tool } from './helpers.mjs';
import { freePort } from './free-port.mjs';
import { CLIPS, cutOf, faceAt, facesFilm, fourCuts, looked } from './faces-longer.mjs';
import { clipId, listFilm } from './list-film.mjs';
import { ruleWords } from '../src/board/rules.js';
import { FULL_TOOLS } from '../src/mcp.mjs';
import { agentActor, extractorActor } from '../src/store.mjs';
import { signsOf } from '../src/learned-seen.mjs';
import { learnedIn, plainYes, suggestionsIn, takenBySaying } from '../src/learned.mjs';

const P = 'made'; const ID = 'long:here:more:face';
const LINE = 'You asked five times for longer shots with a face in them: in Lake, in Car and in Evening.';
const ok = (r) => { assert.ok(r.status < 300, `${r.status} ${r.text}`); return r.json; };

async function running(t, name) {
  const root = tmpDir(name);
  const d = await startTestDaemon(name, { workFolders: false, claudeCode: false, fcpWatch: false, dataDir: path.join(root, 'data'), keyDir: path.join(root, 'keys'), port: await freePort() });
  t.after(() => d.stop());
  const f = listFilm(t, { store: d.store, root: path.join(root, 'film'), clips: CLIPS });
  looked(d.store, P);
  const own = async (what, body = {}) => ok(await ownerPost(d, what, { project: P, ...body }));
  const token = /Bearer (\S+?)"/.exec((await own('connect')).connect.line)[1];
  const relay = (...verdicts) => tool(d, token, 'relay', { project: P, verdicts });
  return { d, f, own, token, relay, rules: async () => ok(await boardGet(d, `/api/board/rules?project=${P}`)), brief: async (session) => ok(await tool(d, token, 'session_brief', { session })).text };
}

test('an agent hears what they ask for again and again before it cuts, and the person says in the chat that it holds', async (t) => {
  const { d, f, relay, rules, brief, own, token } = await running(t, 'learned');
  // What an agent is told to send is in what the tool says it takes, as a client may drop the rest.
  assert.ok(FULL_TOOLS.find((x) => x.name === 'relay').inputSchema.properties.verdicts.items.properties.suggestion);
  const answers = [];
  await fourCuts(f, async (v) => { const r = ok(await relay(v)); answers.push(r); return r.items[0].id; });
  // Asked about as soon as it came back often enough, and not before.
  assert.deepEqual(answers.map((r) => !!r.ask), [false, false, true, false, false]);
  assert.match(answers[2].ask, /^Ask them once, .*You asked three times for longer shots with a face in them: in Lake, in Car and in Evening\. Shall that hold for this film\?/);
  const told = await brief('s1');
  assert.match(told, /\nAsked for again and again, and no rule:\n/);
  assert.match(told, /\n- Longer shots with a face in them: five times, "stay on this longer"\. Still so in v4: shots 2, 6 and 10\.\n/);
  assert.ok(told.includes(`"${LINE} Shall that hold for this film?"`), told);
  // The person sees the same, with their own words.
  const [s] = (await rules()).suggested;
  assert.deepEqual([s.id, s.from, s.text, s.line, s.quotes], [ID, 'seen', 'Hold shots with a face in them longer', LINE, ['stay on this longer', 'this goes by too fast, longer', 'longer please']]);

  const block = ruleWords(s, { project: P });
  assert.deepEqual([block.who, block.question, block.said, block.answers.map((a) => a.send.level ?? 'drop')], [LINE.slice(0, -1), 'Hold shots with a face in them longer', 'You said \u201cstay on this longer\u201d, \u201cthis goes by too fast, longer\u201d and \u201clonger please\u201d', ['work', 'person', 'drop']]);
  // Its page says it to an agent that comes later, too.
  const page = ok(await tool(d, token, 'read', { uri: `cut0://learning/${P}` }));
  assert.match(page.asks_again_for[0], /^Longer shots with a face in them: five times, and never the other way, as in "stay on this longer" .* Those were 1 s long\. 3 in v4 are like that: shot 2 \(0:02\), shot 6 \(0:09\), shot 10 \(0:16\)\./);
  assert.match(page.ask, /^Ask them once/);

  // Laying shots, it hears which of them are as the person asked not to have them; and nothing where none is, or where it changed none of them.
  const story = (face) => ['film 24 fps', `${clipId('g')}, 1-3`, `${clipId('a')}, 1-${1 + face}`, `${clipId('h')}, 1-3`, `${clipId('i')}, 1-3`].join('\n');
  const lay = async (args) => ok(await tool(d, token, 'lay_shots', { project: P, ...args }));
  const short = await lay({ story: story(1) });
  assert.match(short.line, /\nShorter or longer than the person asked for before, which is no fault and yours to judge:\n {2}V2 \(1 s\): they asked five times for longer shots with a face in them, as in "stay on this longer"\. Those they said it of were 1 s long\.$/);
  assert.equal((await lay({ story: story(3) })).leans, undefined);
  const lists = short.lists.map(({ part, text }) => ({ part, text }));
  assert.equal((await lay({ story: 'V1: 2-4', lists })).leans, undefined);

  // What is no yes of theirs makes no rule.
  const refused = async (v, status, say) => { const r = await relay({ verdict: 'rule', suggestion: ID, ...v }); assert.equal(r.status, status, r.text); assert.match(r.text, say); };
  for (const text of ['no, only at the lake', 'yes, but not in the car', 'maybe', 'shall it?', 'nice weather']) await refused({ text }, 422, /no plain yes/);
  await refused({ text: 'they agreed to it, yes', words_kind: 'paraphrase' }, 422, /letter for letter/);
  await refused({ text: 'yes', scope: 'work' }, 422, /leave scope out/);
  await refused({ text: 'yes', suggestion: 'long:here:less:face' }, 404, /no such suggestion/);
  assert.equal((await relay({ text: 'yes', verdict: 'note', origin: `suggestion:${ID}` })).status, 422);
  assert.equal((await rules()).rules.length, 0);

  // Their yes: a rule of this film, passed on, with what they said; nothing is checked by it.
  const yes = ok(await relay({ verdict: 'rule', suggestion: ID, text: 'yes do that' }));
  assert.match(yes.line, /^It is a rule of this film now, as they said so in the chat: Hold shots with a face in them longer\. For all their films only they can set it/);
  const after = await rules();
  assert.equal(after.suggested.length, 0);
  const [r] = after.rules;
  assert.deepEqual([r.text, r.reach.level, r.said, r.checked, !!r.passed_on, r.exact], ['Hold shots with a face in them longer', 'work', 'yes do that', [], true, false]);
  assert.equal((await relay({ verdict: 'rule', suggestion: ID, text: 'yes do that' })).status, 404);
  const next = await brief('s2');
  assert.match(next, /Hold shots with a face in them longer/);
  assert.doesNotMatch(next, /Ask them once|again and again/);
  assert.match((await lay({ story: story(1) })).line, new RegExp(`V2 \\(1 s\\): their rule ${r.id} is "Hold shots with a face in them longer"`));

  // The person drops it: gone, and not asked again.
  await own('rule', { rule: r.id, drop: true });
  assert.deepEqual([(await rules()).rules.length, (await rules()).suggested.length], [0, 0]);
  assert.doesNotMatch(await brief('s3'), /Ask them once/);
});

test('a no that is passed on ends the asking, and the person still finds it in cut0 and can take it for all their films', async (t) => {
  const { f, relay, rules, brief, own } = await running(t, 'learned-no');
  await fourCuts(f);
  // A yes that is passed on as a no ends nothing.
  const mixed = await relay({ verdict: 'no', suggestion: ID, text: 'yes please' }); assert.equal(mixed.status, 422, mixed.text); assert.match(mixed.text, /these words are a yes/);
  const r = ok(await relay({ verdict: 'no', suggestion: ID, text: 'no, only at the lake' }));
  assert.match(r.line, /^It is no rule, and they are not asked again\./);
  assert.doesNotMatch(await brief('s1'), /Ask them once/);
  assert.equal((await relay({ verdict: 'rule', suggestion: ID, text: 'yes' })).status, 404);
  assert.equal((await rules()).suggested[0].id, ID);
  await own('rule', { suggestion: ID, level: 'person' });
  const [made] = (await rules()).rules;
  assert.deepEqual([made.text, made.reach.level, made.passed_on ?? null], ['Hold shots with a face in them longer', 'person', null]);
});

test('taken in cut0 as it was asked it is cut0\u2019s wording, and in other words it is theirs and goes by those alone', async (t) => {
  for (const [text, against] of [[undefined, true], ['Hold faces longer', true], ['Hold faces longer, but never over four seconds', false]]) {
    const { d, f, relay, rules, brief, own, token } = await running(t, 'learned-own-words');
    await fourCuts(f);
    await own('rule', { suggestion: ID, level: 'work', ...(text ? { text } : {}) });
    const [made] = (await rules()).rules; const is = text ?? 'Hold shots with a face in them longer';
    assert.deepEqual([made.text, made.exact, made.said], [is, !!text, 'stay on this longer']);
    const page = ok(await tool(d, token, 'read', { uri: `cut0://precedents/${P}` })).precedents.find((x) => x.id === made.id);
    assert.deepEqual(page.words, { text: is, kind: text ? 'verbatim' : 'paraphrase' });
    assert.doesNotMatch(await brief('s1'), /Ask them once|again and again/, 'it is no open question any more');
    // Six seconds of a face: too long by "never over four", too.
    f.send('v5', cutOf(5, { faces: 6 }));
    for (const [i, said] of ['too long', 'this drags'].entries()) ok(await relay({ text: said, verdict: 'note', t: faceAt(i, 6), version: 'v5' }));
    assert.equal(/Since then/.test(await brief('s2')), against, is);
  }
});

test('dropped in cut0 it is not asked again, not in other words either, before it came up as often again', async (t) => {
  const { f, relay, rules, brief, own } = await running(t, 'learned-drop');
  await fourCuts(f);
  await own('rule', { suggestion: ID, drop: true });
  assert.equal((await rules()).suggested.length, 0);
  assert.equal((await relay({ verdict: 'rule', suggestion: ID, text: 'yes' })).status, 404);
  const told = await brief('s1');
  assert.doesNotMatch(told, /Ask them once/);
  assert.match(told, /Longer shots with a face in them: five times/, 'what they said is still told');
  await own('rule', { take_back: ID });
  assert.equal((await rules()).suggested[0].id, ID);
});

test('what they drop of what they said in private is private in the log too, as a word of theirs can stand in its id', async (t) => {
  for (const cls of ['P', 'D']) {
    const { d, f, own, rules } = await running(t, `learned-drop-${cls}`);
    await fourCuts(f, async (v) => f.relay({ ...v, class: cls }).items[0].id);
    assert.equal((await rules()).suggested[0].id, ID);
    await own('rule', { suggestion: ID, drop: true });
    await own('rule', { take_back: ID });
    assert.deepEqual(d.store.db.prepare("SELECT class FROM events WHERE kind = 'check' AND payload LIKE ? ORDER BY id").all(`%${ID}%`).map((e) => e.class), [cls, cls]);
    assert.equal((await rules()).suggested[0].id, ID);
  }
});

test('what they drop of what they asked an agent for in private is private in the log too', async (t) => {
  const { d, own, rules } = await running(t, 'learned-drop-asks'); const { db } = d.store;
  const film = [null, ...['one', 'two', 'three', 'four', 'five', 'six'].map((label) => d.store.addBranch(agentActor('maker'), P, { scene: 'film', label, rationale: 'made up', ranges: [{ asset: clipId('a'), in: 0, out: 1 }] }).id)];
  // On seven days, each of another version: no word of it was ever said to all.
  for (const [i, branch] of film.entries()) {
    const { ref } = await own('ask_agent', { text: 'The grandma is too loud.', class: 'P', ...(branch ? { branch } : {}) });
    db.prepare('UPDATE agent_asks SET time = ? WHERE id = ?').run(`2026-01-0${i + 1}T10:00:00.000Z`, ref);
  }
  const id = 'loud:grandma:less';
  assert.deepEqual((await rules()).suggested.map((x) => x.id), [id]);
  await own('rule', { suggestion: id, drop: true });
  assert.deepEqual(db.prepare("SELECT class FROM events WHERE kind = 'check' AND payload LIKE ?").all(`%${id}%`).map((e) => e.class), ['P']);
});

for (const cls of ['D', 'P']) test(`what they made longer in a version of their own in cut0 is theirs too${cls === 'P' ? ', and as private as the version' : ''}`, async (t) => {
  const { d, own, rules, brief } = await running(t, `learned-own-version-${cls}`);
  const part = {};
  for (const name of ['Lake', 'Car']) { await own('scene', { action: 'add', name }); part[name] = d.store.sceneRows(P).find((r) => r.name === name).id; }
  const shots = (k, by) => Object.values(cutOf(k)).flatMap((p) => p.shots).map(([c, a, b]) => ({ asset: clipId(c), in: `${a}`, out: `${b + ('abcdef'.includes(c) ? by : 0)}` }));
  const theirs = (scene, k) => d.store.addBranch(agentActor('maker'), P, { scene, label: `v${k}`, rationale: 'made up', ranges: shots(k, 0) }).id;
  for (const [i, scene] of Object.values(part).entries()) await own('version', { scene, parent: theirs(scene, i + 1), ranges: shots(i + 1, 2), class: cls });
  // Whole clips, of which nobody knows from where to where they go in it: no word of theirs, and the rest is still read.
  await own('version', { scene: part.Lake, parent: theirs(part.Lake, 3), ranges: [`cut0://asset/${clipId('a')}`] });
  assert.deepEqual(learnedIn(d.store, P).seen.list.map((o) => [o.how, o.axis, o.dir, o.then, o.now, o.part, o.signs.face, o.private]), ['Lake', 'Car'].flatMap((name) => Array(3).fill(['changed', 'long', 1, 1, 3, name, true, cls === 'P'])));
  assert.equal((await rules()).suggested.find((s) => s.id === ID)?.line, 'You made six shots with a face in them longer: in Lake and in Car.');
  assert.equal(/longer shots with a face in them/i.test(await brief('s1')), cls === 'D');
  await own('rule', { suggestion: ID, drop: true });
  assert.deepEqual(d.store.db.prepare("SELECT class FROM events WHERE kind = 'check' AND payload LIKE ?").all(`%${ID}%`).map((e) => e.class), [cls]);
  // A shot they ask back is a word of theirs, and as private as the asking.
  const from = theirs(part.Car, 4);
  const version = d.store.addBranch(agentActor('maker'), P, { scene: part.Car, label: 'v5', rationale: 'made up', parent: from, ranges: shots(4, 0).slice(1) }).id;
  await own('ask_agent', { shot_back: { version, from, shot: 1 }, class: cls });
  assert.deepEqual(learnedIn(d.store, P).seen.list.filter((o) => o.how === 'did').map((o) => [o.axis, o.dir, o.private]), [['in', 1, cls === 'P']]);
});

test('a rule they went against twice since is said, and nothing is done about it', async (t) => {
  const { f, relay, rules, brief, d, token } = await running(t, 'learned-since');
  await fourCuts(f);
  ok(await relay({ verdict: 'rule', suggestion: ID, text: 'yes' }));
  const [rule] = (await rules()).rules;
  f.send('v5', cutOf(5, { faces: 4 }));
  const first = ok(await relay({ text: 'too long', verdict: 'note', t: faceAt(0, 4), version: 'v5' }));
  assert.doesNotMatch(JSON.stringify(first.against ?? []), /Since then/);
  // Against it, of a shot with no face in it: not what the rule is about.
  ok(await relay({ text: 'shorter', verdict: 'note', t: 1, version: 'v5' }));
  assert.doesNotMatch(await brief('s1'), /Since then/);
  const second = ok(await relay({ text: 'this drags', verdict: 'note', t: faceAt(2, 4), version: 'v5' }));
  const says = new RegExp(`Their rule ${rule.id}, "Hold shots with a face in them longer"\\. Since then they asked twice for the opposite: "too long" at 0:04 of v5, "this drags" at 0:24 of v5\\. Ask them whether it still holds\\.`);
  assert.match(second.against.join('\n'), says);
  assert.match(await brief('s2'), new RegExp(`${rule.id}.*Since then they asked twice for the opposite: "too long" at 0:04 of v5`));
  // The person finds it with the rule.
  assert.deepEqual((await rules()).rules.map((r) => r.against), ['You asked twice for the opposite: \u201ctoo long\u201d at 0:04 of v5, \u201cthis drags\u201d at 0:24 of v5.']);
  const page = ok(await tool(d, token, 'read', { uri: `cut0://learning/${P}` }));
  assert.deepEqual([page.went_against.map((x) => [x.rule, x.times]), page.asks_again_for ?? null], [[[rule.id, 2]], null]);
});

test('a rule they took for all their films is theirs in the next one too: not asked again, and said where they go against it there', async (t) => {
  const { d, f, own, relay, rules } = await running(t, 'learned-all-films');
  await fourCuts(f, async (v) => ok(await relay(v)).items[0].id);
  await own('rule', { suggestion: ID, level: 'person' });
  const rule = (await rules()).rules[0].id;
  const next = facesFilm(t, { store: d.store, project: 'next', root: tmpDir('learned-all-films-next') });
  const token = /Bearer (\S+?)"/.exec(ok(await ownerPost(d, 'connect', { project: 'next' })).connect.line)[1];
  const say = async (v) => ok(await tool(d, token, 'relay', { project: 'next', verdicts: [v] }));
  await fourCuts(next, async (v) => { const r = await say(v); assert.equal(r.ask, undefined); return r.items[0].id; });
  const brief = async (session) => ok(await tool(d, token, 'session_brief', { session })).text;
  const told = await brief('n1');
  assert.match(told, new RegExp(`- ${rule} \\(a rule, for every film of theirs\\): "Hold shots with a face in them longer"`));
  assert.doesNotMatch(told, /again and again|Ask them once/);
  assert.equal(ok(await boardGet(d, '/api/board/rules?project=next')).suggested.length, 0);
  next.send('v5', cutOf(5, { faces: 4 }));
  for (const [text, i] of [['too long', 0], ['this drags', 2]]) await say({ text, verdict: 'note', t: faceAt(i, 4), version: 'v5' });
  assert.match(await brief('n2'), new RegExp(`${rule}.*Since then they asked twice for the opposite: "too long" at 0:04 of v5`));
  // Set aside for this one film, it is no rule of it to go against.
  await own('override', { project: 'next', rule, reason: 'another kind of film' });
  assert.doesNotMatch(await brief('n3'), /Since then/);
  assert.doesNotMatch(JSON.stringify((await say({ text: 'far too long', verdict: 'note', t: faceAt(1, 4), version: 'v5' })).against ?? []), /Since then/);
});

test('where cut0 hears what they type, their yes has to be there, whole and since it was asked', async (t) => {
  const { d, f, relay, rules } = await running(t, 'learned-heard');
  // When a thing was said is what an agent says: these are passed on now, as said long ago.
  await fourCuts(f, async (v) => f.relay({ ...v, said_at: `2026-01-0${v.version.slice(1)}T12:00:00.000Z` }).items[0].id);
  const { keepHeard } = await import('../src/claude-code/heard.mjs');
  let n = 0;
  const types = (text, time = new Date().toISOString()) => keepHeard(d.store.db, { key: `s:${++n}`, project: P, session: 'aaaaaaaa-1', time, text });
  types('yes', '2026-01-01T00:00:00.000Z');
  assert.ok((await ownerPost(d, 'connector', { source: 'claude-code', folder: '-made', on: true, project: P, heard: true })).status < 300);
  const take = () => relay({ verdict: 'rule', suggestion: ID, text: 'yes' });
  assert.equal((await take()).status, 403, 'the yes is older than the question');
  types('yes', new Date(Date.now() - 3600000).toISOString());
  assert.equal((await take()).status, 403, 'and older than the first word cut0 had of it, whenever that is said to be from');
  types('yesterday was better');
  assert.equal((await take()).status, 403, 'another word');
  types('yes, the second one with the red door');
  assert.equal((await take()).status, 422, 'a yes to something else');
  types('yes, but only the kids');
  assert.equal((await take()).status, 422, 'half of what they said');
  assert.equal((await rules()).rules.length, 0);
  // An agent that may not read what they type hears the same whether they typed it or not, and takes nothing.
  const deaf = (text) => { try { return takenBySaying(d.store, P, { id: ID, text, no: true }, { reader: { owner: true, seen: () => true, shown: () => true, speechSeen: () => true } }); } catch (e) { return [e.status, e.message]; } };
  assert.deepEqual([deaf('red door')[0], deaf('red door')], [403, deaf('blue door')]);
  types('yes. and send me the new cut');
  assert.match(ok(await take()).line, /^It is a rule of this film now/);
  assert.equal((await rules()).rules[0].said, 'yes');

  // The one yes answers one question: said once, it makes no second rule of what comes up beside it.
  const other = 'long:here:less:begins';
  for (const [i, text] of ['too long', 'this drags', 'shorter please', 'cut this down', 'way too long', 'half of that is enough'].entries()) {
    const k = 5 + Math.floor(i / 2); if (i % 2 === 0) f.send(`v${k}`, cutOf(k));
    f.relay({ text, verdict: 'note', t: [1, 8, 15][i % 3], version: `v${k}`, said_at: `2026-01-0${k}T12:00:00.000Z` });
  }
  assert.equal((await rules()).suggested[0]?.id, other);
  d.store.db.prepare('UPDATE heard SET time = ? WHERE n = (SELECT max(n) FROM heard)').run(new Date(Date.now() + 1000).toISOString());
  assert.equal((await relay({ verdict: 'rule', suggestion: other, text: 'yes' })).status, 403, 'a yes that was passed on already');
  types('yes', new Date(Date.now() + 2000).toISOString());
  assert.match(ok(await relay({ verdict: 'rule', suggestion: other, text: 'yes' })).line, /^It is a rule of this film now/);
});

test('what they said in private is no part of it to an agent that may not read it, and it cannot take what it was not told', async (t) => {
  const f = facesFilm(t);
  await fourCuts(f, async (v) => f.relay({ ...v, class: 'P' }).items[0].id);
  assert.equal(suggestionsIn(f.store, P)[0].id, ID);
  assert.equal(suggestionsIn(f.store, P)[0].private, true);
  const agent = { owner: false, seen: (_p, cls) => cls !== 'P', shown: () => true, ruleSeen: () => true, speechSeen: () => false };
  assert.deepEqual([learnedIn(f.store, P, agent).ways, suggestionsIn(f.store, P, agent)], [[], []]);
  // One that may read it can pass on their yes, and the rule is as private as what it rests on: its words are theirs.
  const { precedent } = takenBySaying(f.store, P, { id: ID, text: 'yes' }, { reader: { ...agent, seen: () => true } });
  assert.deepEqual([precedent.kind, precedent.class], ['rule', 'P']);
});

test('what is seen in a stretch that is held back says nothing to an agent of the shot beside it', (t) => {
  const f = facesFilm(t); const clip = clipId('p');
  const vision = extractorActor('vision', 'apple', 'again');
  f.store.observe(f.store.startRun(vision, P, { asset: clip }), [{ name: 'vision.frames', about: { asset: clip }, value: { frames: Array.from({ length: 12 }, (_, s) => ({ t: s, labels: [], people: 0, faces: s >= 6 ? 1 : 0 })) } }]);
  const agent = { owner: false, seen: () => true, shown: ({ in_s, out_s }) => !(in_s < 9 && out_s > 6), ruleSeen: () => true, speechSeen: () => false };
  // Between two looks, and with one at its end: the nearest that counts is the one a second before.
  for (const [from, to] of [[5.55, 5.7], [5.5, 5.9]]) assert.deepEqual([signsOf(f.store, P)(clip, from, to).face, signsOf(f.store, P, agent)(clip, from, to).face], [true, false]);
});

test('a part whose name they keep to themselves is told to an agent by its id, and to them by its name', async (t) => {
  const { d, f, own, relay, rules, brief, token } = await running(t, 'learned-part');
  await own('scene', { action: 'add', name: 'Quokkapart', class: 'P' });
  const scene = d.store.sceneRows(P).find((r) => r.name === 'Quokkapart').id;
  const answers = [];
  await fourCuts(f, async (v) => { const r = ok(await relay(v)); answers.push(r); return r.items[0].id; }, { names: { Lake: 'Quokkapart' } });
  const told = [await brief('s1'), JSON.stringify(answers), JSON.stringify(ok(await tool(d, token, 'read', { uri: `cut0://learning/${P}` })))];
  for (const text of told) { assert.ok(!/quokka/i.test(text), text); assert.match(text, new RegExp(`longer shots with a face in them: in ${scene}, in Car and in Evening`)); }
  assert.equal((await rules()).suggested[0].line, LINE.replace('Lake', 'Quokkapart'));
  // Of the part an agent works on it is told the shots there are, by what it knows the part as.
  const key = /Bearer (\S+?)"/.exec((await own('connect', { scene })).connect.line)[1];
  assert.match(ok(await tool(d, key, 'session_brief', { session: 's9' })).text, /Still so in v4: shot 2\.$/m);
});

for (const taken of ['in cut0', 'in the chat']) test(`what they ask for in one part is known by the part and not by its name, to them and to an agent alike, taken ${taken}`, async (t) => {
  const { d, f, own, relay, rules, brief, token } = await running(t, `learned-one-part-${taken.replaceAll(' ', '-')}`);
  await own('scene', { action: 'add', name: 'Quokka den', class: 'P' });
  const scene = d.store.sceneRows(P).find((r) => r.name === 'Quokka den').id;
  const id = `long:here:more:in-${scene}`;
  // Longer in that part, wherever in it, and shorter in the others.
  const says = async (k, more, less) => {
    if (k) f.send(`v${k}`, Object.fromEntries(Object.entries(cutOf(k)).map(([part, x]) => [part === 'Car' ? 'Quokka den' : part, x])));
    ok(await relay({ text: more, verdict: 'note', t: [7.5, 10.5, 12.5][k % 3], version: `v${k}` }));
    if (less) ok(await relay({ text: less, verdict: 'note', t: [0.5, 14.5, 19][k % 3], version: `v${k}` }));
  };
  for (const [i, [more, less]] of [['too short', null], ['longer please', 'too long'], ['hold this longer', 'shorter please'], ['a bit longer here', 'this drags'], ['longer', 'cut this shorter'], ['stay on this longer', 'far too long']].entries()) await says(i + 1, more, less);
  assert.equal((await rules()).suggested[0].id, id);
  assert.match((await rules()).suggested[0].text, /^Hold shots in Quokka den longer$/);
  const reads = async (s) => [await brief(s), ...await Promise.all([`cut0://learning/${P}`, `cut0://precedents/${P}`].map(async (uri) => JSON.stringify(ok(await tool(d, token, 'read', { uri })))))].join('\n');
  const asked = await reads('s1');
  assert.match(asked, new RegExp(`"suggestion": "${id}"`));
  // What is kept of it, and of where it came from, names no part either; on their own page it has its name.
  if (taken === 'in cut0') await own('rule', { suggestion: id, level: 'work' }); else ok(await relay({ verdict: 'rule', suggestion: id, text: 'yes' }));
  assert.equal((await rules()).suggested.length, 0);
  const [rule] = (await rules()).rules;
  assert.equal(rule.text, 'Hold shots in Quokka den longer');
  const after = await reads('s2');
  for (const text of [asked, after]) assert.ok(!/quokka/i.test(text), /.{0,80}quokka.{0,40}/i.exec(text)?.[0]);
  assert.match(after, new RegExp(`${rule.id}.{0,40}Hold shots in ${scene} longer`));
  // Against it, twice, in that part: both are told.
  for (const [i, text] of ['too long', 'this drags'].entries()) ok(await relay({ text, verdict: 'note', t: [7.5, 12.5][i], version: 'v6' }));
  assert.match(await brief('s3'), new RegExp(`${rule.id}.*Since then they asked twice for the opposite`));
});

test('a plain yes, and what is none', () => {
  for (const x of ['yes', 'Yep, for this film only', 'sure', 'ok do that', 'yes please', 'that\u2019s right', 'ja', 'S\u00ed!', 's\u00ed', 'go for it']) assert.equal(plainYes(x), true, x);
  for (const x of ['no', 'yes but not the dog', 'only the kids, yes', 'ok?', 'not sure', 'hm', 'yes when it is dark', 'I love this shot', 'yes, the first one', 'yes, faces shorter', 'ok the music is too loud', 'yes make the film longer', 'ok, this film longer', 'it was ok', 'yes, hold on', 'ok hang on', 'yes hold on a second', 'ok hold on let me see', 'yes, this one', 'they agreed to it, yes', 'yes, they should be shorter', 'yes let me see it', 'should it?']) assert.equal(plainYes(x, 'Hold shots with a face in them longer'), false, x);
  for (const x of ['yes, hold faces longer', 'yes for all my films', 'yes, in every film', 'sure, all my videos', 'ok make that the rule for this film', 'oh yes, always!', 'Ja, gerne', 'yes it should', 'yes, that should hold', 'yes, for the whole film', 'yes, for this one', 'yeah let\u2019s do that', 'sure thing', 'yep that works', 'yes, hold on faces longer', 'yes, they should be longer']) assert.equal(plainYes(x, 'Hold shots with a face in them longer'), true, x);
});
