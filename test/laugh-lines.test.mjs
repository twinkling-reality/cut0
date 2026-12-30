// Lines that end in a laugh: the clip, the seconds of the line and of the laugh, who laughs where that can be
// told, the cleanest first; the words only where the owner shares what is said; nothing of what is held. And
// the same of some of the clips: one folder, or what was read in since a time.
import assert from 'node:assert/strict';
import test, { after, before } from 'node:test';
import { mint, ownerPost, startTestDaemon, tool } from './helpers.mjs';
import { DAEMON, extractorActor } from '../src/store.mjs';

let d; let token;
const id = (n) => `a${String(n).padStart(16, '0')}`;
const read = async (uri, status = 200) => { const r = await tool(d, token, 'read', { uri }); assert.equal(r.status, status, `${uri}: ${r.text.slice(0, 600)}`); return { ...r.json, text: r.text }; };
const LAUGHS = 'cut0://footage/film?view=laughs';
const PROBE = extractorActor('probe', 'probe', '1');
const SOUND = extractorActor('sound', 'sound', '1');
const SPEECH = extractorActor('speech', 'speech', '1');
const META = extractorActor('meta', 'meta', '1');
// muted: what of the clip was silent for the one who wrote down what is said, as a held part is.
const run = (env, asset, items, params = {}) => d.store.atomic(() => d.store.observe(d.store.startRun(env, 'film', { asset, params }), items.map((x) => ({ about: { asset, in: null, out: null }, ...x }))));

// A second of sound every half second: what is heard in each, by the second it starts at. Where a line is said
// speech is heard, but for a laugh that was written down.
const sounds = (length, heard, lines) => Array.from({ length: Math.floor((length - 1) * 2) + 1 }, (_, i) => {
  const t = i / 2;
  const on = heard.filter(([a, b]) => t >= a - 1e-6 && t + 1 <= b + 1e-6);
  const spoken = (lines ?? []).some((l) => !/^haha/.test(l.value.text) && Math.min(t + 1, l.about.out) - Math.max(t, l.about.in) >= 0.5);
  return { t, d: 1, speech: on.find((x) => x[2] === 'speech')?.[3] ?? (spoken ? 0.8 : 0.02), top: on.length ? on.map((x) => [x[2], x[3]]) : [['wind', 0.2]] };
});
// Words one after the other, evenly over the line.
const said = (a, b, by, text) => { const w = text.split(' '); const step = (b - a) / w.length; return { name: 'speech.text', class: 'P', about: { asset: null, in: a, out: b }, value: { text, words: w.map((x, i) => [a + i * step, a + (i + 1) * step - 0.02, x]), ...(by ? { speaker: by } : {}) } }; };
function clip(n, { folder = 'first camera', length = 12, heard = [], lines = null, muted, camera = 'Northlight One', windy = false }) {
  const asset = id(n);
  d.store.recordAsset(PROBE, 'film', { id: asset, path: `/made-up/nobody/${folder}/clip-${n}.mov`, type: 'video', probe: { type: 'video', bytes: 1000 + n, width: 1920, height: 1080, duration: length, duration_exact: String(length), rate: '25', codec: 'h264', sound: true } });
  run(META, asset, [{ name: 'meta.camera', value: { make: camera.split(' ')[0], model: camera.split(' ')[1] } }, { name: 'meta.taken', value: { time: `2026-05-0${1 + (n % 5)}T10:00:00Z`, day: `2026-05-0${1 + (n % 5)}` } }]);
  run(SOUND, asset, [{ name: 'sound.windows', value: { windows: sounds(length, heard, windy ? [] : lines) } }]);
  if (lines) run(SPEECH, asset, lines.map((l) => ({ ...l, about: { ...l.about, asset } })), muted ? { muted } : {});
}

before(async () => {
  d = await startTestDaemon('laugh-lines', { workFolders: false, claudeCode: false, fcpWatch: false });
  d.store.createProject(DAEMON, { id: 'film', title: 'A film' });
  d.store.createProject(DAEMON, { id: 'empty', title: 'Nothing yet' });
  d.store.addFolder(DAEMON, 'film', { path: '/made-up/nobody/first camera' });
  // 1: a line, the laugh right on it, nobody talks over it.
  clip(1, { heard: [[4.5, 7.5, 'laughter', 0.9]], lines: [said(2, 4.8, 'speaker-1', 'and the kite went straight into the bakery')] });
  // 2: as sure, and somebody else talks through the laugh.
  clip(2, { heard: [[3, 6, 'giggling', 0.95]], lines: [said(1, 3, 'speaker-1', 'he glued the ladder shut'), said(3.4, 5.4, 'speaker-2', 'stop it now please stop')] });
  // 3: the line was begun before the clip was, and the laugh comes late.
  clip(3, { heard: [[2.5, 5, 'belly_laugh', 0.7]], lines: [said(0.02, 1.4, 'speaker-1', 'under the wardrobe')] });
  // 4: a laugh and nobody said anything before it; 5: nobody wrote down yet what is said in it.
  clip(4, { heard: [[6, 8, 'laughter', 0.8]], lines: [said(1, 2, 'speaker-1', 'good morning')] });
  clip(5, { heard: [[3, 5, 'laughter', 0.8]] });
  // 6: two sentences without a pause; the laugh is on the second, and written down with another voice.
  clip(6, { heard: [[5, 8, 'laughter', 0.85]], lines: [said(1, 5, 'speaker-1', 'we went to the pier. nobody had brought the boat'), said(5.4, 6, 'speaker-2', 'hahaha')] });
  // 7: held whole. 8: the line is held. 9: another part is held.
  clip(7, { heard: [[4, 6, 'laughter', 0.99]], lines: [said(2, 4, 'speaker-1', 'the whole secret')] });
  clip(8, { heard: [[4, 6, 'laughter', 0.99]], lines: [said(2, 4, 'speaker-1', 'half a secret')] });
  clip(9, { heard: [[4, 6, 'chuckle_chortle', 0.6]], lines: [said(2, 4, 'speaker-1', 'a goat in a lighthouse')], muted: [[9, 10]] });
  // 13: words written down where there is only wind, and a laugh right after. 14: a line said in the same wind.
  clip(13, { heard: [[0, 4, 'wind', 0.9], [4, 6, 'laughter', 0.97]], lines: [said(2, 4, 'speaker-1', 'four hundred and two')], windy: true });
  clip(14, { heard: [[0, 4, 'wind', 0.9], [4, 6, 'laughter', 0.65]], lines: [said(2, 4, 'speaker-1', 'who let the parrot in')] });
  // 10: no laugh at all. 11 and 12 are of another camera, read in later.
  clip(10, { heard: [[1, 5, 'speech', 0.9]], lines: [said(1, 5, 'speaker-1', 'this is only a sentence')] });
  token = await mint(d, 'cutter', ['read']);
  for (const [n, hold] of [[7, true], [8, [[2.5, 3]]], [9, [[9, 10]]]]) assert.ok((await ownerPost(d, 'hold', { asset: id(n), hold })).status < 300);
});
after(() => d?.stop());

test('each line that ends in a laugh, the cleanest first, with its seconds and why it is not clean', async () => {
  const r = await read(LAUGHS);
  assert.deepEqual(r.laughs.map((l) => l.asset), [id(1), id(6), id(14), id(9), id(2), id(3), id(13)]);
  const [one, six, windy, nine, two, three, nothing] = r.laughs;
  assert.deepEqual([one.line.from_s, one.line.to_s, one.laugh.from_s, one.laugh.to_s, one.laugh.sure, one.clean, one.gap_s], [2, 4.78, 4.78, 7.5, 0.9, true, 0]);
  assert.equal(one.camera, 'Northlight One');
  assert.equal(one.who, 'not known');
  // The sentence the laugh is on, not the one before it.
  assert.ok(six.line.from_s > 2.7 && six.line.to_s < 5.01, JSON.stringify(six));
  assert.deepEqual([six.who, six.clean], ['others', true]);
  assert.equal(nine.clean, true);
  assert.deepEqual(two.not_clean, ['talk over the laugh']);
  assert.deepEqual(three.not_clean, ['the line may start before the clip does', 'the laugh comes late']);
  // Words where no speech is heard: told, marked, and never among the clean ones, however sure the laugh is.
  assert.deepEqual([nothing.doubtful, nothing.clean, nothing.not_clean], [true, false, ['no speech is heard where the line is, wind is']]);
  assert.deepEqual([windy.doubtful, windy.clean], [undefined, true]);
  assert.deepEqual([r.total, r.clean, r.doubtful], [7, 4, 1]);
  assert.match(r.line, /^7 of 7 lines that end in a laugh, 4 of them clean.* 1 is doubtful: hardly any speech is heard where it was written down/);
  // Which film a clip is in or not in.
  assert.equal(r.in_film_means.line, 'The film plays nothing yet, so no clip is in it.');
  // What is not there is said: a laugh on no line, and a clip whose words are not written down yet. Nothing of
  // the clip that is held, and of the one with a held line only what is heard outside it.
  assert.match(r.looked, /^Listened to 11 clips; a laugh was heard in 10\. 1 more laugh follows no line/);
  assert.match(r.looked, /In 1 clip with a laugh what is said is not read yet, which does not say that nobody talks/);
  assert.ok(!r.text.includes(id(7)) && !r.text.includes(id(8)), r.text);
});

test('the words only where they are shared; without them the answer says by which switch', async () => {
  const off = await read(LAUGHS);
  assert.ok(!/bakery|ladder|wardrobe|pier|goat|secret|hahaha/.test(off.text), off.text);
  assert.ok(off.laughs.every((l) => !('said' in l)));
  assert.match(off.words, /places and the seconds stand.*Settings, Permissions, "Spoken Words"/);
  assert.equal((await ownerPost(d, 'setting', { project: 'film', name: 'share.speech', value: true })).status, 201);
  const on = await read(LAUGHS);
  assert.deepEqual(on.laughs.map(({ said: _, ...l }) => l), off.laughs);
  assert.equal(on.words, undefined);
  assert.equal(on.laughs[0].said, 'and the kite went straight into the bakery');
  assert.equal(on.laughs[1].said, 'nobody had brought the boat');
  assert.ok(!/secret/.test(on.text));
  assert.equal((await ownerPost(d, 'setting', { project: 'film', name: 'share.speech', value: false })).status, 201);
});

test('of one new camera alone: its folder, or what was read in since', async () => {
  const before = new Date(Math.floor(Date.now() / 60e3) * 60e3 + 60e3);
  // The clips that were there were read in years ago.
  d.store.db.exec('DROP TRIGGER events_no_update');
  d.store.db.prepare("UPDATE events SET time = replace(time, substr(time, 1, 4), '2020') WHERE kind IN ('asset', 'asset-path')").run();
  clip(11, { folder: 'second camera/day one', camera: 'Harbour Two', heard: [[4, 7, 'laughter', 0.8]], lines: [said(2, 4, 'speaker-1', 'a spoon for every pigeon')] });
  clip(12, { folder: 'second camera/day two', camera: 'Harbour Two', heard: [[4, 7, 'laughter', 0.7]], lines: [said(2, 4, 'speaker-1', 'nine umbrellas')] });
  d.store.addFolder(DAEMON, 'film', { path: '/made-up/nobody/second camera' });
  const of = async (more) => (await read(`${LAUGHS}&${more}`)).laughs.map((l) => l.asset);
  assert.deepEqual(await of('folder=second%20camera'), [id(11), id(12)]);
  assert.deepEqual(await of('folder=Day%20Two'), [id(12)]);
  assert.deepEqual(await of('folder=second%20camera/day%20one'), [id(11)]);
  assert.deepEqual(await of('folder=/somewhere/else/second%20camera'), [id(11), id(12)]);
  assert.deepEqual(await of('since=5m'), [id(11), id(12)]);
  assert.deepEqual(await of('since=2021-01-01'), [id(11), id(12)]);
  assert.deepEqual(await of(`since=${encodeURIComponent(before.toISOString())}`), []);
  assert.deepEqual(await of('device=harbour&sort=time'), [id(11), id(12)]);
  // The shots too.
  assert.deepEqual((await read('cut0://footage/film?view=clips&sort=time&folder=second%20camera')).matches.map((m) => m.asset).sort(), [id(11), id(12)]);
  assert.equal((await read('cut0://footage/film?view=clips&since=5m&limit=50')).total_clips, 2);
  // A folder there is not, one above those the owner added, and one that holds only what is held: alike.
  clip(13, { folder: 'locked away', heard: [[4, 7, 'laughter', 0.8]], lines: [said(2, 4, 'speaker-1', 'never told')] });
  assert.ok((await ownerPost(d, 'hold', { asset: id(13), hold: true })).status < 300);
  const no = await Promise.all(['no such', 'nobody', 'made-up', 'locked away'].map((f) => read(`${LAUGHS}&folder=${encodeURIComponent(f)}`, 404)));
  for (const r of no) assert.equal(r.text, no[0].text);
  assert.match(no[0].text, /no clip you can see was read in from a folder of that name/);
  assert.match((await read(`${LAUGHS}&since=yesterday`, 422)).text, /since is a day/);
  // What a view does not look at is refused and not left out without a word.
  assert.match((await read(`${LAUGHS}&people=none`, 422)).text, /view=laughs does not take people/);
  assert.match((await read('cut0://footage/film?view=beats&since=5m', 422)).text, /view=beats is of the whole film/);
});

test('a film with nothing in it, and find, which says that there are such lines', async () => {
  const none = await read('cut0://footage/empty?view=laughs');
  assert.deepEqual([none.laughs, none.looked], [[], 'No clip was listened to.']);
  const find = async (args) => (await tool(d, token, 'find', { project: 'film', ...args })).json;
  const r = await find({ phrasings: ['somebody laughing', 'a funny moment', 'people giggle'] });
  assert.ok(r.laughs, JSON.stringify(r).slice(0, 500));
  assert.deepEqual(r.laughs.best.map((l) => l.asset), [id(1), id(6), id(11)]);
  assert.match(r.laughs.read, /^cut0:\/\/footage\/film\?view=laughs$/);
  assert.equal((await find({ text: 'laughter' })).laughs.best.length, 3);
  assert.equal((await find({ phrasings: ['a boat at sea', 'a ship on water'] })).laughs, undefined);
  assert.equal((await find({ phrasings: ['laughter', 'a joke'], type: 'precedent' })).laughs, undefined);
});
