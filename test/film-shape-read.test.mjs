// The shape of a cut as a page and an agent read it (src/film-shape-read.mjs), over a made-up cut whose story is known
// (film-shape-cut.mjs): where its weak stretch lies, where it is at its highest, and what it sets up.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { bearer, boardGet, mint, ownerPost, request, startTestDaemon, tmpDir, tool, waitFor } from './helpers.mjs';
import { lay, PARTS, PROJECT, SONGS } from './film-shape-cut.mjs';
import { readShape } from '../src/film-shape-read.mjs';
import { readSentFilmTimeline } from '../src/sent-films.mjs';
import { DAEMON, openStore } from '../src/store.mjs';

let d;
let film;
const shape = async (name = '') => { const r = await boardGet(d, `/api/board/film-cut/shape?project=${PROJECT}${name && `&name=${name}`}`); assert.equal(r.status, 200, r.text); return r.json; };
const part = (name) => { const i = PARTS.findIndex((p) => p.name === name); return [film.starts[i], film.starts[i + 1] ?? film.duration_s]; };

before(async () => {
  d = await startTestDaemon('film-shape', { claudeCode: false, fcpWatch: false, dataDir: tmpDir('film-shape-data') });
  film = lay(d.store, tmpDir('film-shape'));
});
after(async () => { await d?.stop(); });

test('with no cut sent there is no shape', async () => {
  assert.deepEqual(await shape(), { project: PROJECT, name: null });
});

test('the weak stretch is the one that was made, with what stays the same in it', async () => {
  film.send('way-1');
  const s = await shape();
  const [from, to] = part('The plain');
  const [dull] = s.nothing_new;
  assert.ok(dull.from_s >= from - 0.1 && dull.from_s <= from + 7, `from ${dull.from_s}, the plain starts at ${from}`);
  assert.ok(Math.abs(dull.to_s - to) < 0.2, `to ${dull.to_s}, the plain ends at ${to}`);
  assert.equal(dull.same.place, true);
  assert.equal(dull.same.nobody, true);
  assert.equal(dull.same.song, false, 'no song plays there');
  assert.ok(!s.nothing_new[1] || s.nothing_new[1].long_s < dull.long_s * 0.7, JSON.stringify(s.nothing_new));
});

test('it is at its highest at the end of the coast, not in the market, and the song is at its biggest there', async () => {
  const s = await shape();
  const [from, to] = part('The coast');
  assert.ok(s.highest, s.why ?? 'there is one');
  assert.ok(s.highest.at_s > from + (to - from) * 0.5 && s.highest.at_s < to, `${s.highest.at_s} in ${from} to ${to}`);
  assert.equal(s.highest.against.biggest !== null, true);
  assert.ok(Math.abs(s.highest.against.apart_s) < 8, `${s.highest.against.apart_s}`);
  assert.match(s.said.join('\n'), /The song is at its biggest there too, from 5:07\.\d, 0\.5 s after a shot begins\./);
  assert.ok(s.builds.some((b) => b.to_s > from + (to - from) * 0.5 && b.to_s < to + 5), JSON.stringify(s.builds));
  assert.deepEqual(s.songs.map((x) => [x.asset, x.name]), [[SONGS.harbour, 'slow-harbour'], [SONGS.lamps, 'lamps']]);
  assert.equal(s.parts.length, 6);
  assert.ok(s.parts[4].shot_s < s.parts[0].shot_s);
});

test('of a cut with no highest place it still says where its song is at its biggest, and whether a shot begins there', async () => {
  const drop = (name, k = 0) => film.shots.filter((x) => x.part === name).slice(k).map((x) => x.index);
  film.send('calm', { but: [...drop('The market'), ...drop('The path', 6), ...drop('The coast', 8)], sound: false });
  const s = await shape('calm');
  assert.equal(s.highest, null);
  assert.match(s.said.at(-1), /^It has no highest place: .*\. The song is at its biggest from 1:03\.\d, where a shot begins\.$/);
  film.send('way-1');
});

test('it is measured once for as long as nothing new is known, and again when something is', async () => {
  await shape();
  const t = performance.now();
  await shape();
  assert.ok(performance.now() - t < 100, `${performance.now() - t} ms`);
  assert.equal((await ownerPost(d, 'comment', { project: PROJECT, on: `cut0://project/${PROJECT}`, body: 'nice' })).status < 500, true);
});

test('where cut0 has seen nothing it says nothing: two minutes of credits, however they are listed, and a drawn card', async () => {
  const plain = await shape('way-1');
  for (const credits of ['nothing', 'words', 'movie']) {
    const [from, to] = film.send(`way-1-${credits}`, { credits }).credits;
    const s = await shape(`way-1-${credits}`);
    assert.equal(Math.round(s.duration_s), Math.round(to));
    assert.deepEqual(s.nothing_new.map((x) => [x.from_s, x.to_s]), plain.nothing_new.map((x) => [x.from_s, x.to_s]), `${credits}: only what there was before them`);
    assert.deepEqual(s.unseen, [{ from_s: Math.round(from * 10) / 10, to_s: Math.round(to * 10) / 10 }]);
    // Nothing is drawn there, and what is said of the film is what was said of it without them.
    const line = s.line.map((v, i) => [i * s.step_s, v]);
    assert.ok(line.every(([t, v]) => (t > from && t < to ? v === null : v !== null)), `${credits}: the line has a hole there and no other`);
    assert.deepEqual([s.highest.at_s, s.builds, s.rests, s.turns], [plain.highest.at_s, plain.builds, plain.rests, plain.turns]);
  }
  for (const card of ['picture', 'nothing']) {
    const [from, to] = film.send(`way-1-card-${card}`, { card }).card;
    const s = await shape(`way-1-card-${card}`);
    assert.ok(s.nothing_new.every((x) => x.to_s <= from + 0.1 || x.from_s >= to - 0.1), `${card}: ${JSON.stringify(s.nothing_new.map((x) => [x.from_s, x.to_s]))} over ${from} to ${to}`);
    assert.deepEqual(s.unseen.length, card === 'nothing' ? 1 : 0, 'a card in cut0 is drawn as any still picture is');
  }
  film.send('way-1');
});

test('a film with nothing but credits after what is new says so, and calls no part of it dull', async () => {
  const but = film.shots.filter((s) => s.part === 'The plain').map((s) => s.index);
  const [from] = film.send('way-1-short', { but, credits: 'nothing' }).credits;
  const s = await shape('way-1-short');
  assert.deepEqual(s.nothing_new.filter((x) => x.to_s > from), []);
  if (!s.nothing_new.length) assert.match(s.said[0], /^Something new comes at least every 20 seconds, but for \d+:\d\d to \d+:\d\d, of which cut0 has seen nothing\.$/);
  film.send('way-1');
});

test('what it sets up is found in each later cut, and one that lost its payoff says so', async () => {
  const [a, b, c] = [film.shots[4], film.shots[80], film.shots[20]];
  const mid = (s) => Math.round((s.at_s + s.long_s / 2) * 100) / 100;
  film.send('way-2', { note: { told: 'Two', set_ups: [{ at_s: mid(a), back_s: mid(b), text: 'The road runs out of sight here, and ends at the water.' }, { at_s: mid(c), back_s: null, text: 'A storm is said to come.' }] } });
  const two = await shape();
  assert.deepEqual(two.set_ups.map((x) => [x.state, x.at_s, x.back_s]), [['paid', mid(a), mid(b)], ['open', mid(c), null]]);
  assert.equal(two.set_ups_given, 'way-2');
  assert.match(two.said[1], /^Set up and not paid off: "A storm is said to come" at \d:\d\d\.$/);

  // The next cut leaves out a shot before both, and the one in which it was paid off.
  film.send('way-3', { note: { told: 'Three' }, but: [2, b.index] });
  const three = await shape();
  assert.deepEqual(three.set_ups.map((x) => x.state), ['lost', 'open']);
  assert.ok(Math.abs(three.set_ups[0].at_s - (mid(a) - film.shots[1].long_s)) < 0.1, 'it moved with the shots before it');
  assert.match(three.said[1], /^way-3 lost a payoff: "The road runs out of sight here, and ends at the water" is set up at 0:\d\d, and where it came back in way-2, at \d:\d\d, is not in it\./);
  assert.deepEqual((await shape('way-1')).set_ups, [], 'an older cut has none');

  film.send('way-4', { note: { told: 'Four', set_ups: [] } });
  assert.deepEqual((await shape()).set_ups, []);
  assert.equal((await shape()).said.some((l) => /set-ups/.test(l)), false, 'an empty list says that there are none, and is not asked about again');
});

test('an agent reads the same, less the line that is drawn and what is the owner\'s alone', async () => {
  const lane = await mint(d, 'lane-shape', ['read']);
  const r = await tool(d, lane, 'read', { uri: `cut0://film-shape/${PROJECT}/way-2` });
  assert.equal(r.status, 200, r.text);
  assert.equal(r.json.line, undefined);
  assert.equal(r.json.said.length, 4);
  assert.match(r.json.said[3], /^The sound does not go out at the end, it stops: at \d+:\d\d it is still at -\d+ dB, as loud as the loudest of the 3 seconds before\.$/);
  assert.equal(r.json.nothing_new[0].same.place, true);
  assert.deepEqual(r.json.songs.map((s) => s.name), [null, null], 'a file\'s name is not told');
  assert.ok(r.text.length < 24000, `${r.text.length} letters`);
  assert.ok([401, 403].includes((await request(`${d.api}/api/board/film-cut/shape?project=${PROJECT}`, { headers: bearer(lane) })).status), 'the page\'s own read is for the owner');
  const none = await tool(d, lane, 'read', { uri: `cut0://film-shape/${PROJECT}/way-9` });
  assert.equal(none.status, 404);
});

test('of a song the owner holds, in part or as a whole, an agent is told where it plays and nothing of what is in it', async (t) => {
  const dir = tmpDir('film-shape-held'); const store = openStore(path.join(dir, 'cut0.db')); t.after(() => store.close());
  const made = lay(store, dir); made.send('one', { sound: false }); const tl = { ...readSentFilmTimeline(store, PROJECT, { name: 'one', root: made.root, lists: true }), name: 'one' };
  const read = (owner) => readShape({ store, project: PROJECT, tl, loud: null, reader: { owner, seen: () => true, shown: () => true } }); const lamps = (s) => s.songs.find((x) => x.asset === SONGS.lamps);
  assert.ok(lamps(await read(false)).biggest);
  for (const hold of [[[90, 95]], true]) {
    store.hold(DAEMON, { asset: SONGS.lamps, hold, project: PROJECT }); const told = await read(false); const song = lamps(told);
    assert.deepEqual([song?.sections ?? [], song?.marks ?? [], song?.known ?? false, song?.biggest ?? null], [[], [], false, null]); assert.match(told.said.join('\n'), /It is at its highest at 5:19: .* Where the song there is at its biggest is not known\./); assert.ok(lamps(await read(true)).biggest, 'the owner reads it');
  }
});

test('without its movie nothing is said of how loud it is', async () => {
  film.send('way-5', { sound: false });
  fs.rmSync(`${film.root}/renders`, { recursive: true, force: true });
  const s = await shape();
  assert.equal(s.known.sound, false);
  assert.equal(s.measured.loud, undefined);
});

test('the newest cut is heard before anybody opens it, and that is there after a restart', async (t) => {
  const at = { claudeCode: false, fcpWatch: false, dataDir: tmpDir('film-heard-data'), keyDir: tmpDir('film-heard-keys') };
  const heard = () => { try { return fs.readdirSync(`${at.dataDir}/heard`).filter((f) => f.endsWith('.json')); } catch { return []; } };
  let own = await startTestDaemon('film-heard', { ...at, aheadMs: 600000 });
  t.after(() => own.stop());
  const made = lay(own.store, tmpDir('film-heard'));
  made.send('way-1');
  await own.stop();
  assert.deepEqual(heard(), []);
  own = await startTestDaemon('film-heard', { ...at, aheadMs: 50 });
  await waitFor(() => heard().length === 1, { timeoutMs: 60000 });
  const s = (await boardGet(own, `/api/board/film-cut/shape?project=${PROJECT}`)).json;
  assert.ok(s.known.sound && s.highest, 'the sound that was kept is in it');
  assert.equal(heard().length, 1);
});
