// Photos that leave out their time zone, beside films that have one: whole hours apart until they are put right, and with the films where the clock of their
// camera is years off. One that is right, and one nothing can be told of, stays.
process.env.TZ = 'America/New_York';
import assert from 'node:assert/strict';
import test from 'node:test';
import { photoTimes } from '../src/clock-photos.mjs';
import { extractorActor } from '../src/store.mjs';
import { DAY, T0, putSeason, season } from './far-clocks-made.mjs';
import { boardGet, startTestDaemon } from './helpers.mjs';
import { dice } from './two-cameras-made.mjs';

const HOUR = 3600; const plain = (s) => new Date(s * 1000).toISOString().slice(0, 19);
// Films and photos of some days, a photo or two around most films, and some photos of nothing else. zone(t): of the place. film/photo(t): what the camera writes.
function days(seed, cam, { film, photo, films = 60, photos = 80, span = 20 }) {
  const roll = dice(seed); const out = []; const at = Array.from({ length: Math.max(films, 1) }, () => T0 + Math.floor(roll() * span) * DAY + (8 + roll() * 11) * HOUR).sort((a, b) => a - b); const put = (type, real, dur, time) => { const id = `a${cam}${String(out.length).padStart(10, '0')}`; out.push({ asset: id, type, cam, named: true, dur, real, own: { time }, start: Date.parse(time) / 1000, zone: /[+-]\d\d:\d\d$/.test(time) }); };
  for (const t of at) if (films) put('video', t, 20, film(t)); for (let i = 0; i < photos; i += 1) { const t = roll() < 0.6 ? at[Math.floor(roll() * at.length)] + 20 + roll() * 60 : T0 + Math.floor(roll() * span) * DAY + (8 + roll() * 11) * HOUR; put('image', t, 0, photo(t)); } return out;
}
const run = (files, { moved = () => 0, fix = () => null } = {}) => photoTimes(files, new Map(files.filter((f) => f.type === 'video').map((f) => [f.asset, { start: f.start + moved(f), dur: f.dur }])), fix);
// Hours each photo is off after it: { max, touched }.
const left = (files, out) => ({ touched: out.size, max: Math.max(...files.filter((f) => f.type === 'image').map((f) => Math.abs((out.has(f.asset) ? Date.parse(out.get(f.asset).time) / 1000 : f.start) - f.real))) / HOUR });
const nine = (t) => `${plain(t + 9 * HOUR)}+09:00`; const face9 = (t) => plain(t + 9 * HOUR);

test('films that name their zone tell the one the photos of the same camera leave out', () => {
  const files = days(1, 'CamA', { film: nine, photo: face9 }); assert.ok(left(files, new Map()).max > 12); const out = run(files); assert.ok(left(files, out).max < 0.001); assert.match([...out.values()][0].time, /\+09:00$/); assert.equal([...out.values()][0].rests, 'zone');
});
test('films in world time do as well, by how the photos lie among them, over many made-up trips and also on a journey through two zones', () => {
  const zone = (t) => (t < T0 + 9 * DAY ? 9 : 12); const phone = (seed) => days(seed + 500, 'Phone', { film: (t) => `${plain(t + zone(t) * HOUR)}+${String(zone(t)).padStart(2, '0')}:00`, photo: () => '', photos: 0, films: 90 }); let done = 0;
  for (let seed = 1; seed <= 40; seed += 1) for (const walks of [false, true]) { const z = walks ? zone : () => 9; const files = [...days(seed, 'CamA', { film: (t) => `${plain(t)}Z`, photo: (t) => plain(t + z(t) * HOUR) }), ...(walks ? phone(seed) : [])]; const l = left(files, run(files)); assert.ok(l.max < (walks ? 3.01 : 0.01) || l.touched === 0, `trip ${seed}: ${l.max} hours`); if (l.touched && l.max < 0.01) done += 1; } assert.ok(done >= 70, `${done} of 80`);
});
test('photos that are right, or among which nothing was filmed, or of which there are few, stay as they are', () => {
  for (let seed = 1; seed <= 40; seed += 1) {
    const right = days(seed, 'CamA', { film: (t) => `${plain(t)}Z`, photo: (t) => plain(t - 4 * HOUR) }); assert.equal(run(right).size, 0, 'on the clock of this Mac'); const few = days(seed, 'CamA', { film: (t) => `${plain(t)}Z`, photo: face9, photos: 3 }); assert.equal(run(few).size, 0);
    const apart = [...days(seed, 'CamA', { film: () => '', photo: (t) => plain(t + 100 * DAY), films: 0 }), ...days(seed + 900, 'Phone', { film: (t) => `${plain(t)}Z`, photo: () => '', photos: 0 })]; assert.equal(run(apart).size, 0);
  }
});
test('a camera whose films were put right by hours has its photos put right by the same', () => {
  // It writes the time on the wall where world time is meant, in films as in photos.
  const files = days(4, 'CamA', { film: (t) => `${plain(t + 9 * HOUR)}Z`, photo: face9 }); const out = run(files, { moved: () => -9 * HOUR }); assert.ok(left(files, out).max < 0.001);
});
test('through cut0: the photos of a camera that stood years behind go with its films, and in the happenings each lies where it was taken', { timeout: 120000 }, async () => {
  const d = await startTestDaemon('far-clocks-photos', { workFolders: false, claudeCode: false, fcpWatch: false });
  try {
    await d.ingest.stop(); const off = (t) => 1931 * DAY + 5 * HOUR + (6.4 * (t - T0)) / DAY; const clips = putSeason(d.store, 'film', season(5, [{ cam: 'Phone', clips: 5, zone: true }, { cam: 'GoPro', clips: 3, share: 0.2, off }], { days: 30 }), { zone: '+09:00' }); const mine = clips.filter((c) => c.cam === 'GoPro'); const photos = [];
    const taken = extractorActor('meta', 'made', '1'); const add = (cam, name, real, time) => { const id = `b${photos.length}`.replace('b', 'a').padEnd(17, 'f').replace(/[^0-9a-f]/g, '0'); d.store.recordAsset(extractorActor('probe', 'made', '1'), 'film', { id, path: `/made-up/film/${cam}/${name}`, type: 'image', probe: { type: 'image', bytes: 9000 + photos.length, width: 4000, height: 3000 } }); d.store.observe(d.store.startRun(taken, 'film', { asset: id }), [{ name: 'meta.taken', about: { asset: id }, value: { time, day: time.slice(0, 10) } }, { name: 'meta.camera', about: { asset: id }, value: cam === 'Phone' ? { make: 'Made', model: 'Phone' } : { make: 'GoPro', model: 'HERO10 Black' } }]); photos.push({ id, real, cam }); };
    for (const [i, c] of mine.slice(0, 30).entries()) add('GoPro', `GOPR${9000 + i}.JPG`, c.real + c.dur + 30, plain(c.real + c.dur + 30 - off(c.real))); for (const [i, c] of clips.filter((x) => x.cam === 'Phone').slice(0, 30).entries()) add('Phone', `IMG_${9000 + i}.JPG`, c.real + c.dur + 30, plain(c.real + c.dur + 30 + 9 * HOUR));
    assert.equal(await d.clockWork.look('film'), mine.length + photos.length); const { happenings } = (await boardGet(d, '/api/board/story/happenings?project=film')).json; const day = (s) => new Date((s + 9 * HOUR) * 1000).toISOString().slice(0, 10);
    for (const p of photos) { const { value } = d.store.listObservations({ project: 'film', asset: p.id, name: 'meta.taken', full: true })[0]; assert.ok(Math.abs(Date.parse(value.time) / 1000 - p.real) < 5, `${p.cam}: ${value.time} for ${new Date(p.real * 1000).toISOString()}`); assert.equal(value.said.time.length, 19); assert.equal(happenings.find((h) => h.clips.some((c) => c.asset === p.id)).day, day(p.real)); }
    const rec = (await boardGet(d, `/api/board/asset/${photos.at(-1).id}/record?project=film`)).json; assert.equal(rec.clock.rests, 'The photo leaves out its time zone, which follows from what was filmed around it.'); assert.equal(rec.clock.line, undefined); assert.equal(await d.clockWork.look('film'), 0);
  } finally { await d.stop(); }
});
