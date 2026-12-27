// What several cameras filmed at the same moment, with clocks that are off: each camera's clock put right by
// what the cameras heard, the pairs with it, the moments of the film that another camera shows too, and what
// one camera filmed again. Every sound is made here (two-cameras-made.mjs) and none is played.
import assert from 'node:assert/strict';
import test, { after, before } from 'node:test';
import { boardGet, mint, ownerPost, startTestDaemon, tool } from './helpers.mjs';
import { DAEMON, extractorActor } from '../src/store.mjs';
import { SIGLIP2_DIM, upsertVisualEmbeddings } from '../src/visual-search.mjs';
import { curveOf, dice, heardBy, place } from './two-cameras-made.mjs';

let d; let token; let scene; let version; let loose;
const id = (n) => `a${String(n).padStart(16, '0')}`;
const read = async (uri, status = 200) => { const r = await tool(d, token, 'read', { uri }); assert.equal(r.status, status, `${uri}: ${r.text.slice(0, 600)}`); return { ...r.json, text: r.text }; };
const F = 'cut0://footage/film';
const EXT = Object.fromEntries(['probe', 'loudness', 'meta', 'vision', 'sound'].map((n) => [n, extractorActor(n, n, '1')]));
const observe = (env, asset, name, value) => d.store.atomic(() => d.store.observe(d.store.startRun(EXT[env], 'film', { asset, params: {} }), [{ name, value, about: { asset, in: null, out: null } }]));

const DAYS = ['2026-05-04', '2026-05-05'];
const CAMERAS = { phone: 'Northlight One', pocket: 'Harbour Two', long: 'Ridge Nine', mute: 'Quiet Four' };
// What each clock says of a moment: the pocket camera was an hour and 34.4 s behind on the first day and set
// to 20 s ahead on the second, the long one is right.
const SAYS = { phone: () => 0, pocket: (day) => (day ? 20 : -3634.4), long: () => 0, mute: () => 0 };
let made = 0;
const clips = [];
function clip(cam, day, at, seconds, sound, { folder = 'first' } = {}) {
  const n = made += 1; const asset = id(n);
  const wrote = new Date(Math.floor((Date.parse(`${DAYS[day]}T00:00:00Z`) / 1000) + at + SAYS[cam](day)) * 1000).toISOString();
  d.store.recordAsset(EXT.probe, 'film', { id: asset, path: `/made-up/nobody/${folder}/clip-${n}.mov`, type: 'video', probe: { type: 'video', bytes: 1000 + n, width: 1920, height: 1080, duration: seconds, duration_exact: String(seconds), rate: '25', fps: 25, ...(cam === 'long' ? { created: wrote } : {}), codec: 'h264', reasons: [], status: 'ready' } });
  const [make, model] = CAMERAS[cam].split(' ');
  observe('meta', asset, 'meta.camera', { make, model });
  // The phone writes its time zone, so it is the clock to go by.
  observe('meta', asset, 'meta.taken', { time: cam === 'phone' ? wrote.replace('.000Z', '+00:00') : wrote, day: DAYS[day] });
  if (sound) observe('loudness', asset, 'loudness.momentary', curveOf(sound));
  clips.push({ asset, cam, day, at, seconds });
  return asset;
}
const is = {};

before(async () => {
  d = await startTestDaemon('same-moment', { workFolders: false, claudeCode: false, fcpWatch: false });
  d.store.createProject(DAEMON, { id: 'film', title: 'A film' });
  d.store.addFolder(DAEMON, 'film', { path: '/made-up/nobody/first' });
  d.store.addFolder(DAEMON, 'film', { path: '/made-up/nobody/second' });
  const r = dice(11);
  // Two days: the phone films every moment, the others some of them, each from where it stands.
  for (let day = 0; day < 2; day += 1) {
    let at = 9 * 3600;
    for (let m = 0; m < 9; m += 1) {
      at += 200 + r() * 900;
      const scene = place(34, 40 + 10 * day + m, {});
      const hear = (from, seconds, where, mic, wind = 0) => heardBy(scene, { from, seconds, at: where, mic, wind, hum: 0.015, seed: made + 1 });
      const a = clip('phone', day, at, 30, hear(0, 30, 2, 'phone'));
      if (m < 5) is[`pocket${day}${m}`] = [clip('pocket', day, at + 4 + m, 18, hear(4 + m, 18, 4, 'pocket', m === 2 ? 0.3 : 0), { folder: 'second' }), a, 4 + m];
      if (m === 5 || m === 6) is[`long${day}${m}`] = [clip('long', day, at + 6, 16, hear(6, 16, 12, 'shotgun')), a, 6];
    }
    // What the others filmed alone, and a camera that has no sound.
    for (const [cam, mic] of [['pocket', 'pocket'], ['long', 'shotgun']]) clip(cam, day, 9 * 3600 + r() * 9000, 15, heardBy(place(15, 90 + made, {}), { seconds: 15, mic, hum: 0.015, seed: made }));
  }
  is.mute = clip('mute', 1, 12 * 3600, 12, null);
  // And clips that say neither a camera nor a time: there is when their files were written, and nobody heard them.
  loose = [0, 1].map((m) => {
    const n = made += 1; const asset = id(n);
    d.store.recordAsset(EXT.probe, 'film', { id: asset, path: `/made-up/nobody/second/loose-${n}.mpg`, type: 'video', probe: { type: 'video', bytes: 900 + n, width: 720, height: 480, duration: 14 + m, duration_exact: String(14 + m), rate: '25', fps: 25, codec: 'mpeg2video', status: 'ready', poster_status: 'ready' } });
    observe('meta', asset, 'meta.file', { written: `${DAYS[0]}T10:0${m}:00.000Z` });
    observe('loudness', asset, 'loudness.momentary', curveOf(heardBy(place(16, 400 + m, {}), { seconds: 14 + m, mic: 'shotgun', hum: 0.015, seed: 70 + m })));
    return asset;
  });
  token = await mint(d, 'cutter', ['read', 'propose']);
  assert.equal((await ownerPost(d, 'scene', { project: 'film', action: 'add', name: 'Opening' })).status, 201);
  scene = (await boardGet(d, '/api/board/story?project=film')).json.film.children[0].id;
});
after(() => d?.stop());

test('each clock is put right by what the cameras heard, a day at a time, with how many pairs say so', async () => {
  const { clocks, pairs, ...r } = await read(`${F}?view=takes&limit=60`);
  const of = Object.fromEntries(clocks.cameras.map((c) => [c.camera, c]));
  assert.equal(of[CAMERAS.phone].state, 'reference');
  const pocket = of[CAMERAS.pocket];
  assert.equal(pocket.state, 'set');
  assert.deepEqual(pocket.settings.map((s) => [s.from_day, s.to_day]), [[DAYS[0], DAYS[0]], [DAYS[1], DAYS[1]]]);
  assert.ok(Math.abs(pocket.settings[0].add_s - 3634.4) < 1.5 && Math.abs(pocket.settings[1].add_s + 20) < 1.5, JSON.stringify(pocket));
  assert.ok(pocket.pairs_agree >= 7 && pocket.pairs_agree <= pocket.pairs_heard, JSON.stringify(pocket));
  assert.equal(of[CAMERAS.long].state, 'agrees');
  assert.deepEqual([of[CAMERAS.mute].state, of[CAMERAS.mute].why], ['unplaced', 'no_sound']);
  assert.match(clocks.line, /Harbour Two was put right by 1 hour .* on from 2026-05-04, 1?\d?\d\.?\d* seconds back from 2026-05-05 \(\d+ of \d+ pairs of clips heard together agree\)/);
  assert.match(clocks.line, /Quiet Four could not be placed: nothing of its sound is measured yet, or it has none/);
  // When a file was written is no time anybody filmed at, while nothing bears it out.
  assert.match(clocks.line, /mpeg2video 720x480 could not be placed: .* Its clips do not say when they were filmed, and are left out\./);
  assert.ok(loose.every((a) => !JSON.stringify(pairs).includes(a)));
  // The pairs lie where they were filmed, to a twentieth of a second where the two were heard to fit.
  const heard = pairs.filter((p) => p.told_by === 'sound');
  assert.ok(heard.length >= 10, JSON.stringify(r));
  for (const [key, [b, a, from]] of Object.entries(is).filter(([, v]) => Array.isArray(v))) {
    const p = pairs.find((x) => x.takes.every((t) => [a, b].includes(t.asset)));
    assert.ok(p, `${key} is a pair`);
    const off = p.takes[0].asset === a ? p.offset_s : -p.offset_s;
    assert.ok(Math.abs(off - from) <= (p.told_by === 'sound' ? 0.1 : 1.5), `${key}: ${JSON.stringify(p)}`);
  }
});

test('what shows this moment from another side: the shots another camera has too, and the version does not', async () => {
  const [[p0, a0, f0], [p1, a1, f1], [long, a5, f5]] = [is.pocket00, is.pocket11, is.long05];
  const prop = await tool(d, token, 'propose', { project: 'film', branches: [{ scene, label: 'first', rationale: 'a try, for the light', ranges: [
    { asset: a0, in: f0 + 2, out: f0 + 6 }, { asset: p1, in: 3, out: 6 }, { asset: a1, in: f1 + 3, out: f1 + 6 }, { asset: a5, in: 0, out: 3 }, { asset: a5, in: f5 + 4, out: f5 + 8 },
  ] }] });
  assert.equal(prop.status, 201, prop.text);
  version = prop.json.branches?.[0]?.id ?? prop.json.ids?.[0] ?? /"(b\d+)"/.exec(prop.text)[1];
  const r = await read(`${F}?view=angles&version=${version}`);
  // Of the second and third shot each shows what the other does, and the version has both; before the long
  // one began there is nothing to show.
  assert.deepEqual(r.angles.map((x) => [x.shot, x.others.map((o) => o.asset)]), [[1, [p0]], [5, [long]]]);
  const [one] = r.angles[0].others;
  assert.ok(Math.abs(one.from_s - 2) <= 0.1 && Math.abs(one.to_s - 6) <= 0.1 && one.shows === 1 && one.told_by === 'sound', JSON.stringify(one));
  assert.deepEqual([r.shots, r.total], [5, 2]);
  assert.match(r.line, /^2 of 5 shots in version b\d+ are also shown from another side by a clip that version b\d+ does not have there\./);
  assert.match(r.clocks.line, /Harbour Two was put right/);
  // Of the new camera alone, or of one clip on either side.
  const of = async (more) => (await read(`${F}?view=angles&version=${version}&${more}`)).angles.map((x) => x.shot);
  assert.deepEqual(await of('folder=second'), [1]);
  assert.deepEqual(await of(`asset=${long}`), [5]);
  assert.deepEqual(await of(`asset=${a0}`), [1]);
  assert.match((await read(`${F}?view=angles`)).line, /^There is no shot in the film yet\. Held against the film as it plays \(1 version nobody picked\)\.$/);
  // Beside the pairs the first of them stand too, so that one question is enough.
  const takes = await read(`${F}?view=takes&version=${version}`);
  assert.equal(takes.other_angles.first.length, 2);
  assert.match(takes.other_angles.all, /view=angles/);
  assert.ok((await read(`${F}?view=takes&folder=second`)).pairs.every((p) => p.takes.some((t) => t.camera === CAMERAS.pocket)));
});

test('the same thing filmed again by one camera, and what differs, without saying which is best', async () => {
  const r = dice(3);
  const look = (near, by) => { const v = new Float32Array(SIGLIP2_DIM); for (let i = 0; i < v.length; i += 1) v[i] = (near?.[i] ?? 0) + by * r.bell(); const g = 1 / Math.hypot(...v); return v.map((x) => x * g); };
  const kite = look(null, 1); const other = look(null, 1); const pictures = (a, near, by) => upsertVisualEmbeddings(d.store, 'film', a, [0, 4, 8].map((t) => ({ t, vec: look(near, by) })));
  const frames = (sharpness, whole) => ({ frames: Array.from({ length: 10 }, (_, t) => ({ t, labels: [['kite', 0.9]], people: 1, faces: 1, face_boxes: [{ box: whole ? [0.4, 0.2, 0.2, 0.3] : [0.85, 0.2, 0.15, 0.3] }], quality: { sharpness } })) });
  // Three goes at one thing within minutes, one of another thing between them, and one like it hours later.
  const goes = [[0, kite, 80, false], [60, other, 50, true], [140, kite, 210, true], [260, kite, 190, true], [9000, kite, 100, true]].map(([at, near, sharp, whole]) => {
    const a = clip('long', 0, 15 * 3600 + at, 12, null);
    pictures(a, near, 0.008); observe('vision', a, 'vision.frames', frames(sharp, whole));
    observe('sound', a, 'sound.windows', { windows: Array.from({ length: 20 }, (_, i) => ({ t: i / 2, d: 1, speech: 0, top: [[at === 260 ? 'wind' : 'bird', 0.8]] })) });
    return a;
  });
  const { retakes, ...said } = await read(`${F}?view=retakes`);
  assert.equal(retakes.length, 1, JSON.stringify(said));
  const [g] = retakes;
  assert.deepEqual(g.takes.map((t) => t.asset), [goes[0], goes[2], goes[3]]);
  assert.equal(g.camera, CAMERAS.long);
  const by = Object.fromEntries(g.differs.map((x) => [x.what, x]));
  assert.deepEqual([by.sharper.asset, by.sharper.than, by.sharper.by], [goes[2], goes[0], '210, against 80']);
  assert.equal(by['faces whole'].than, goes[0]);
  assert.equal(by['less wind'].than, goes[3]);
  assert.equal(by.steadier, undefined, 'what nobody measured is not told');
  assert.ok(!/best/.test(JSON.stringify(g)));
  assert.match(said.line, /^1 thing filmed more than once by one camera within a quarter of an hour\. \d+ clips have no pictures made ready/);
  is.goes = goes;
});

test('nothing of a held clip, not in a count either; a held part is not looked at', async () => {
  const [p0] = is.pocket00;
  const all = await read(`${F}?view=takes&limit=60`);
  assert.equal((await ownerPost(d, 'hold', { asset: p0, hold: true })).status, 201);
  const r = await read(`${F}?view=angles&version=${version}`);
  assert.ok(!r.text.includes(p0), r.text);
  assert.deepEqual(r.angles.map((x) => x.shot), [5]);
  const takes = await read(`${F}?view=takes&limit=60`);
  assert.ok(!takes.text.includes(p0));
  const clipsOf = (x) => x.clocks.cameras.find((c) => c.camera === CAMERAS.pocket);
  assert.equal(clipsOf(takes).clips, clipsOf(all).clips - 1);
  assert.equal(takes.total_pairs, all.total_pairs - 1);
  // Of a clip with a held part only what is outside it. Its sound is not used, nor what it says of itself as a
  // whole, its camera and its time: what stands in the file itself is left to go by, and that is said.
  const [long] = is.long05;
  assert.equal((await ownerPost(d, 'hold', { asset: long, hold: [[7, 16]] })).status, 201);
  const after = await read(`${F}?view=angles&version=${version}`);
  const left = after.angles[0]?.others[0] ?? assert.fail(after.text);
  assert.ok(left.asset === long && left.from_s > 3 && left.to_s <= 7 && left.told_by === 'own clocks', JSON.stringify(left));
  const half = (await read(`${F}?view=takes&limit=60&asset=${long}`)).pairs;
  assert.ok(half.length && half.every((p) => (p.takes.find((x) => x.asset === long).sync_range_s?.[1] ?? 0) <= 7), JSON.stringify(half));
  assert.equal((await ownerPost(d, 'hold', { asset: is.goes[2], hold: [[3, 12]] })).status, 201);
  const [g] = (await read(`${F}?view=retakes`)).retakes;
  assert.deepEqual(g.takes.map((t) => t.asset), [is.goes[0], is.goes[3]], 'whose camera it is, is not told of it any more');
});

test('a name these views do not look at is refused, and a version only where it is asked of', async () => {
  for (const [uri, field] of [[`${F}?view=angles&q=kite`, 'q'], [`${F}?view=people&version=b1`, 'version'], [`${F}?q=kite&version=b1`, 'version'], [`${F}?view=takes&seen=kite`, 'seen']]) assert.equal((await read(uri, 422)).problems[0].field, field, uri);
  await read(`${F}?view=angles&version=b99999`, 404);
});

// A camera writes no time into its files, and the edit plays copies of them that say when they were made.
test('the day a copy was made for the edit is not when its clip was filmed', async () => {
  d.store.createProject(DAEMON, { id: 'made', title: 'Another film' });
  d.store.addFolder(DAEMON, 'made', { path: '/made-up/nobody/third' });
  const put = (env, asset, name, value) => d.store.atomic(() => d.store.observe(d.store.startRun(EXT[env], 'made', { asset, params: {} }), [{ name, value, about: { asset, in: null, out: null } }]));
  const file = (name, seconds, sound, { codec, taken = null, written = null, device = null, of = null }) => {
    const n = made += 1; const asset = id(n);
    d.store.recordAsset(EXT.probe, 'made', { id: asset, path: `/made-up/nobody/third/${name}`, type: 'video', probe: { type: 'video', bytes: 700 + n, width: 1280, height: 720, duration: seconds, duration_exact: String(seconds), rate: '25', fps: 25, codec, status: 'ready', poster_status: 'ready' } });
    if (device) put('meta', asset, 'meta.camera', device);
    if (taken) put('meta', asset, 'meta.taken', { time: new Date(taken * 1000).toISOString(), day: new Date(taken * 1000).toISOString().slice(0, 10) });
    if (written) put('meta', asset, 'meta.file', { written: new Date(written * 1000).toISOString() });
    if (of) put('meta', asset, 'copy.of', { of, offset_s: 0, sound_offset_s: 0, by: ['pictures'], numbers: { looks: 1 }, looked: [{ asset: of, same: true, pictures: 'same', sound: 'same' }] });
    if (sound) put('loudness', asset, 'loudness.momentary', curveOf(sound));
    return asset;
  };
  const t0 = Date.parse(`${DAYS[0]}T08:00:00Z`) / 1000; const cards = [];
  for (let m = 0; m < 4; m += 1) {
    const at = t0 + m * 700; const scene = place(34, 800 + m, {}); const long = 12 + 3 * m;
    file(`phone-${m}.mov`, 30, heardBy(scene, { seconds: 30, at: 2, mic: 'phone', hum: 0.015, seed: 900 + m }), { codec: 'h264', taken: at, device: { make: 'Northlight', model: 'One' } });
    const sound = heardBy(scene, { from: 3 + m, seconds: long, at: 5, mic: 'pocket', hum: 0.015, seed: 950 + m });
    const card = file(`card-${m}.mpg`, long, sound, { codec: 'mpeg2video', written: at + 3 + m + long + 47 });
    cards.push(card, file(`for the edit ${m}.mov`, long, sound, { codec: 'h264', taken: t0 + 30 * 86400 + 977 * m * m, of: card }));
  }
  const { clocks, pairs } = await read('cut0://footage/made?view=takes');
  const card = clocks.cameras.find((c) => c.times);
  assert.deepEqual([clocks.cameras.length, card?.state, card?.writes, card?.pairs_agree], [2, 'set', 'the end of a clip', 4], clocks.line);
  assert.ok(Math.abs(card.settings[0].add_s + 47) < 1.5, clocks.line);
  assert.deepEqual(pairs.filter((p) => p.told_by === 'sound').map((p) => Math.round(Math.abs(p.offset_s))).sort(), [3, 4, 5, 6]);
  assert.ok(pairs.every((p) => p.takes.some((t) => cards.includes(t.asset))));
});
