// What an agent hears by itself of who and what stands out in a version it saved: from a file cut0 follows,
// and in the answer to a propose; once for each state of it, and not at all when the owner has it off.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { extractorActor } from '../src/store.mjs';
import { madeFilm, CLIPS, P } from './loop-made.mjs';

let f;
let chat;
const S = { session: 'bbbbbbbb-2' };
const face = (i) => Array.from({ length: 8 }, (_, k) => (k === i ? 1 : 0));
const step = (file) => f.hear(chat.token, 'version_faults', { ...S, at: 'step', cwd: f.work, files: [file] });

// One person in the boat and the net, another in the gull and the lamp, for all of their 20 s.
async function seen(f) {
  await f.owned('setting', { name: 'vision.faces', value: true });
  await f.owned('setting', { name: 'presence.say', value: true });
  const vision = extractorActor('vision', 'vision', '1');
  for (const [n, who, ...labels] of [['boat', 0, 'boat', 'people', 'beach'], ['net', 0, 'net', 'structure'], ['gull', 1], ['lamp', 1]]) {
    const run = f.d.store.startRun(vision, P, { asset: CLIPS[n], params: { every_s: 1 } });
    const t = Array.from({ length: 20 }, (_, i) => i + 0.5);
    f.d.store.observe(run, [
      { name: 'vision.faces', value: { frames: t.map((x) => ({ t: x, faces: [{ print: face(who), box: [0.1, 0.1, 0.2, 0.2] }] })) } },
      { name: 'vision.frames', value: { frames: t.map((x) => ({ t: x, people: 1, faces: 1, labels: labels.map((l) => [l, 0.9]) })) } },
    ]);
  }
}

before(async () => {
  f = await madeFilm('told', { parts: ['Opening', 'Market'] });
  chat = await f.chat();
  await seen(f);
  await f.look();
  await f.hear(chat.token, 'session_brief', S);
});
after(async () => { await f?.d.stop(); });

test('a saved file: who is in the footage and nowhere in the film, in one line, once', async () => {
  const file = f.write('opening-v1', f.cut(['boat', 0, 10], ['net', 2, 5]));
  const said = await step(file);
  const id = f.branch('opening-v1');
  // After the first save a chat hears once how a file says where a sound starts, in front of it.
  assert.match(said, /^cut0 checked b\d+ [^\n]*:\n- When a shot's sound starts before its picture [^\n]*\nCounted in [^\n]*$/);
  assert.equal(said.split('\n').at(-1).replace(/saved \d\d:\d\d/, 'saved now'), `Counted in ${id} (an agent's title: "Opening v1", part ${f.S.Opening}), saved now: Person 2 is in 40 s of the footage, and in neither this version nor the film.`);
  assert.equal(await step(file), '', 'once for a state of a version');
  // Saved again with the same to say of it: not said again.
  f.write('opening-v1', f.cut(['boat', 0, 9], ['net', 2, 5]));
  assert.equal(await step(file), '');
  // Asked for, it is there.
  assert.match(await f.hear(chat.token, 'version_faults', { ...S, version: id }), /^cut0 checked .*\n- It has no preview .*\nCounted in /);
});

test('a chat that starts: how much of everybody and everything is in the film as it is cut, in one line', async () => {
  const brief = () => f.hear(chat.token, 'session_brief', { session: 'cccccccc-3' });
  const id = f.branch('opening-v1');
  assert.ok((await brief()).includes(`\nCounted in ${id}, the newest version, since nothing is picked for the film yet (12 s): Person 1 in 12 s; `));
  await f.owned('precedent', { kind: 'pick', branches: [id, await f.save('opening-v2', f.cut(['boat', 3, 8]))], pick: id });
  const line = (await brief()).split('\n').find((l) => l.startsWith('Counted in the film'));
  assert.equal(line, `Counted in the film as it is cut (12 s): Person 1 in 12 s; "boat" in 9 s, "net" in 3 s; "beach" in 9 s. All of it: cut0://presence/${P}, and of one version with its id behind that.`);
  // What the address holds is the same.
  const all = await f.ask(chat.token, 'read', { uri: `cut0://presence/${P}` });
  assert.deepEqual([all.film.people.map((x) => [x.id, x.seconds]), all.versions.filter((v) => v.in_film).map((v) => v.id)], [[['person-1', 12]], [id]]);
  // The film as it is cut changes, and so does the line. The one picked now is a list cut0 cannot play
  // itself, a shot at half speed: it counts for as long as it lasts there.
  const slow = await f.save('market-v1', [{ num: '1', rec: [0, 300], media: 'gull.mov', in: 0, out: 6, speed: 50, what: 'a gull', why: 'calm' }]);
  await f.owned('precedent', { kind: 'pick', branches: [slow, await f.save('market-v2', f.cut(['gull', 0, 6]))], pick: slow });
  assert.match(await brief(), /^Counted in the film as it is cut \(24 s\): Person 1 in 12 s, Person 2 in 12 s;/m);
  assert.deepEqual((await f.ask(chat.token, 'read', { uri: `cut0://presence/${P}` })).versions.filter((v) => v.in_film).map((v) => v.id), [id, slow]);
  // Who is in a clip it knows, and where else they are, is one question.
  assert.equal((await f.ask(chat.token, 'read', { uri: `cut0://faces/${P}?clip=gull.mov` })).line, 'Person 2: surely in 1 other clip (not in the film). 1 clip could not be looked at, which does not say that nobody is in it: the file is not where it was.');
  assert.equal((await f.ask(chat.token, 'read', { uri: `cut0://faces/${P}?clip=${CLIPS.boat}&at_s=4` })).line, 'Person 1: surely in 1 other clip (in the film). 1 clip could not be looked at, which does not say that nobody is in it: the file is not where it was.');
  // A name is the owner's: an agent has the number.
  await f.owned('name_person', { person: 'person-1', name: 'Ann' });
  assert.match(await brief(), /: Person 1 in 12 s, Person 2 in 12 s;/);
});

test('a version proposed: the same comes with the answer', async () => {
  const r = await f.ask(chat.token, 'propose', { project: P, branches: [{ scene: f.S.Market, label: 'Market A', rationale: 'A first try, for the light.', ranges: [{ asset: CLIPS.net, in: 0, out: 9 }, { asset: CLIPS.gull, in: 0, out: 2 }] }] });
  assert.deepEqual(r.counted, [{ version: r.records.branches[0], text: 'Person 1 is in 9 s of its 11 s; the next one, Person 2, is in 2 s.' }]);
});

test('off is one press of the owner', async () => {
  await f.owned('setting', { name: 'presence.say', value: false });
  assert.doesNotMatch(await step(f.write('market-v3', f.cut(['boat', 0, 10]))), /Counted in/);
  const r = await f.ask(chat.token, 'propose', { project: P, branches: [{ scene: f.S.Market, label: 'Market B', rationale: 'A second try, for the light.', ranges: [{ asset: CLIPS.boat, in: 0, out: 6 }] }] });
  assert.equal(r.counted, undefined);
  assert.doesNotMatch(await f.hear(chat.token, 'session_brief', { session: 'dddddddd-4' }), /Counted in/);
});

test('what is wrong comes first: what is counted waits for the next answer when the one has no room for both', async () => {
  const m = await madeFilm('told-room', { parts: ['Opening'] });
  try {
    await seen(m);
    const c = await m.chat();
    const hear = (at, more = {}) => m.hear(c.token, 'version_faults', { ...S, at, cwd: m.work, ...more });
    await m.hear(c.token, 'session_brief', S);
    const full = await m.save('opening-v1', m.cut(...Array.from({ length: 16 }, (_, i) => [['boat', 'gull'][i % 2], i, i + 1])));
    await hear('step');
    for (let i = 1; i <= 16; i++) await m.owned('keep', { version: full, shot: i });
    const said = await hear('step', { files: [m.write('opening-v2', m.cut(['net', 0, 12]))] });
    assert.match(said, /a shot the owner keeps is gone/);
    assert.match(said, /\d+ more: /);
    assert.doesNotMatch(said, /Counted in/);
    assert.ok(said.length < 1600, `${said.length} characters`);
    assert.match(await hear('end'), /^Counted in .*: Person 2 is in 40 s of the footage, and in neither this version nor the film\.$/m);
    assert.doesNotMatch(await hear('end'), /Counted in/, 'once');
  } finally { await m.d.stop(); }
});

test('what cannot be read in the footage of a film leaves out its own line, not the answer of a chat, and the log names the film once', async () => {
  const say = console.log;
  const logged = [];
  console.log = (...a) => { logged.push(a.join(' ')); };
  const m = await madeFilm('told-odd', { parts: ['Opening'], quiet: false });
  try {
    await m.owned('setting', { name: 'vision.faces', value: true });
    await m.owned('setting', { name: 'presence.say', value: true });
    const repRule = (await m.owned('precedent', { kind: 'rule', scope: 'rule', text: 'No repeated moments.' })).ref;
    await m.owned('check', { precedent: repRule, measure: 'footage.repeat', min_overlap_s: 0.2 });
    const run = m.d.store.startRun(extractorActor('vision', 'vision', '1'), P, { asset: CLIPS.boat, params: {} });
    m.d.store.observe(run, [{ name: 'vision.faces_reid', value: { frames: [null, { t: 0.5, faces: [null] }] } }]);
    const c = await m.chat();
    const all = async (name) => {
      await m.hear(c.token, 'session_brief', S);
      m.write(name, m.cut(['boat', 0, 4], ['lamp', 0, 4], ['boat', 0, 4]));
      await m.look();
      return [await m.hear(c.token, 'session_brief', { session: `new-${name}` }), await m.hear(c.token, 'version_faults', { ...S, at: 'end', cwd: m.work })];
    };
    assert.match((await all('opening-v1'))[1], /^- Shown twice: /m, 'an empty entry is no fault');
    assert.deepEqual(logged.filter((l) => l.includes('could not be read')), []);
    // Whatever else those reads may fail at, in words that repeat what is there.
    const { settingOf } = m.d.store;
    m.d.store.settingOf = (...a) => {
      const of = {};
      Error.captureStackTrace(of);
      return /presence\.mjs|continuity/.test(of.stack) ? JSON.parse('The heron stays') : settingOf(...a);
    };
    for (const name of ['opening-v2', 'opening-v3']) {
      const [brief, faults] = await all(name);
      assert.match(brief, /^cut0 keeps the record of this film/);
      assert.match(faults, /preview movie/);
      assert.match(faults, /ready to (look at|compare)/);
      assert.doesNotMatch(`${brief}${faults}`, /Shown twice|Counted in|heron/);
    }
    const lines = logged.filter((l) => l.includes('could not be read'));
    const what = lines.map((l) => /(Wh[^:]*) of the film harbour could not be read \(SyntaxError at [\w-]+\.mjs:\d+\): chats are not told of it\. The rest is told\.$/.exec(l)?.[1]);
    assert.deepEqual(what.sort(), ['What the checks find in a version', 'Who and what is seen', 'Who and what stands out in a version'], lines.join('\n'));
    assert.doesNotMatch(logged.join('\n'), /heron/);
  } finally { console.log = say; await m.d.stop(); }
});
