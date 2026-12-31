// Songs for a cut, through the daemon: a song made here, with a voice at seconds that are known, is told in words a cutter needs, a
// page that plays it is told the same way, and what is not known is said to be not known. No real song and no real page.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { board, mint, ownerPost, PUBLIC_LOOKUP, request, startTestDaemon, STUB_BROWSERS, STUB_CAPTURE, tmpDir, tool, waitFor } from './helpers.mjs';
import { makeSung } from './song-sung-made.mjs';
import { contentId } from '../src/media.mjs';
import { makeCase, CASES, writeWav } from '../src/music-eval.mjs';

const P = 'made'; let d; let token; let one; let id; let bare; let dir;
const read = async (uri, t = token) => { const r = await tool(d, t, 'read', { uri }); assert.equal(r.status, 200, r.text); return r.json; };
const idle = () => waitFor(() => { const j = d.store.jobSummary(P); return j.total > 1 && j.idle ? j : null; }, { timeoutMs: 300000 });
const spans = (list) => list.map((x) => x.split(' ')[0].split('-').map(parseFloat));
const off = (told, planted) => planted.map(([a, b]) => { const x = told.reduce((m, y) => (Math.abs(y[0] - a) < Math.abs(m[0] - a) ? y : m)); return [Math.abs(x[0] - a), Math.abs(x[1] - b)]; });
const setting = (name, value, project = P) => ownerPost(d, 'setting', { project, name, value });

before(async () => {
  dir = tmpDir('song-for-a-cut'); const folder = path.join(dir, 'music'); fs.mkdirSync(folder, { recursive: true });
  one = await makeSung(folder, 'sung'); id = (await contentId(one.file)).id;
  const c = makeCase(CASES.find((x) => x.name === 'band-120'), { rate: 44100 }); const f = path.join(folder, 'band.wav'); writeWav(f, c.channels, c.rate); bare = (await contentId(f)).id;
  // The fourth line begins half a second after the full band came in, whose first hit is taken for voice.
  // The page that is listened to plays the same song.
  const raw = path.join(dir, 'page.f32'); const up = Math.round((one.samples.length * 48000) / 44100); const x = new Float32Array(up); for (let i = 0; i < up; i++) { const at = (i * 44100) / 48000; const k = Math.floor(at); x[i] = one.samples[k] + ((one.samples[k + 1] ?? 0) - one.samples[k]) * (at - k); } fs.writeFileSync(raw, Buffer.from(x.buffer)); process.env.STUB_SOUND = raw;
  d = await startTestDaemon('song-for-a-cut', { dataDir: path.join(dir, 'data'), claudeCode: false, listen: { capture: STUB_CAPTURE, osRelease: '25.0.0', platform: 'darwin', chrome: '/nonexistent/Google Chrome', opener: [process.execPath, '-e', '0', '--'], lookup: PUBLIC_LOOKUP, browsers: STUB_BROWSERS } });
  const r = await tool(d, d.leadToken, 'ingest', { project: P, folder, title: 'Made' }); assert.equal(r.status, 200, r.text); token = await mint(d, 'chat-song'); await idle();
});
after(async () => { delete process.env.STUB_SOUND; await d?.stop(); fs.rmSync(dir, { recursive: true, force: true }); });

test('a song says where each line is sung, where the full band comes in, where it stops, and what comes after a second', async (t) => {
  const s = await read(`cut0://song/${P}/${id}?at=20,34,52.9`); const lines = spans(s.singing.lines); const d1 = off(lines, one.lines);
  t.diagnostic(`lines ${lines.length} of ${one.lines.length}; starts off by ${d1.map((x) => x[0].toFixed(2)).join(' ')}; ends off by ${d1.map((x) => x[1].toFixed(2)).join(' ')}; hits ${s.full_hits.join(' | ')}; stops ${s.can_stop.join(' | ')}`);
  assert.equal(lines.length, one.lines.length); assert.ok(d1.every(([a, b], i) => a < (i === 3 ? 0.6 : 0.15) && b < 0.2), JSON.stringify(d1)); assert.match(s.singing.known_by, /taken out of the song and measured/);
  const chorus = one.truth.sections.filter((x) => x.label === 'chorus').map((x) => x.from); for (const c of chorus) assert.ok(s.full_hits.some((h) => Math.abs(parseFloat(h) - c) < 0.15), `${c}: ${s.full_hits}`);
  const stop = one.truth.bars.find((b) => b.stop); assert.ok(s.holes.some((h) => Math.abs(spans([h])[0][0] - stop.stop) < 0.5 && Math.abs(spans([h])[0][1] - chorus[1]) < 0.15), s.holes.join()); assert.ok(s.holes[0].includes('then the full band'));
  for (const x of s.can_stop) assert.ok(!one.lines.some(([a, b]) => parseFloat(x) > a + 0.2 && parseFloat(x) < b - 0.2), x);
  assert.ok(s.can_stop.some((x) => x.includes('its own end') && Math.abs(Number(/last struck at ([\d.]+)/.exec(x)?.[1]) - one.truth.last_chord) < 0.2), s.can_stop.join());
  // What is asked at a second is answered in the line too, as some programs show only that.
  assert.match(s.line, /^At 20 s nobody sings; the next voice is at \d/); assert.match(s.line, /At 52\.9 s a line is being sung, from 52\.\d+ to 53\.\d+ s/); assert.doesNotMatch((await read(`cut0://song/${P}/${id}`)).line, /^At /);
  if (s.at[0].next_bar) assert.match(s.at[0].next_bar, /^in \d.* s, at \d.* perhaps$/);
  const [a, b, c] = s.at; assert.equal(a.singing, 'nobody sings'); assert.match(a.next_voice, /^in (3\.9|4\.)/); assert.match(a.next_full_hit, /^in (3\.9|4)/); assert.equal(b.at_s, 34); assert.match(c.singing, /^inside a line, 52\.\d+-53\.\d+: a cut here is heard, the nearest second between words is 5\d/);
  assert.ok(JSON.stringify(s).length < 6000); assert.match(s.not_known, /What is sung/);
});

test('a song in which nobody is heard is told so, and one that is held back is told to nobody', async () => {
  const s = await read(`cut0://song/${P}/band`); assert.equal(s.song, bare); assert.deepEqual(spans(s.singing.lines).filter(([a, b]) => b - a > 3), []); if (s.singing.lines.length) assert.match(s.singing.known_by, /may be/);
  const list = await read(`cut0://song/${P}`); assert.deepEqual(list.songs.map((x) => x.song).sort(), [id, bare].sort());
  const no = await tool(d, token, 'read', { uri: `cut0://song/${P}/nothing` }); assert.equal(no.status, 404); assert.match(no.text, /cut0 kit song \. --names/); assert.ok(!/sung|band/.test(no.text), no.text);
  const hold = await ownerPost(d, 'hold', { asset: id, hold: [[24, 30]] }); assert.ok(hold.status < 300, hold.text); await idle();
  const part = await waitFor(async () => { const x = await read(`cut0://song/${P}/${id}`); return x.singing && x; }, { timeoutMs: 60000 }); assert.deepEqual(part.held_back, ['24-30']); assert.ok(!spans(part.singing.lines).some(([a, b]) => a < 30 && b > 24), part.singing.lines.join()); assert.ok(spans(part.singing.lines).length >= one.lines.length - 3);
});

test('a page that was listened to for its song is told the same way, at the seconds of the page', async (t) => {
  const r = await tool(d, token, 'listen', { project: P, url: 'https://www.youtube.com/watch?v=made', start_s: 0, seconds: 60, label: 'a made song', song: true }); assert.equal(r.status, 200, r.text);
  const go = await request(`http://127.0.0.1:${d.port}/api/owner/listen/go`, { method: 'POST', body: { listen: r.json.id }, headers: board(d) }); assert.equal(go.status, 202, go.text);
  const end = await waitFor(async () => { const s = (await tool(d, token, 'listen', { id: r.json.id })).json; return !['waiting', 'running'].includes(s.status) && s; }, { timeoutMs: 60000 }); assert.equal(end.status, 'done', JSON.stringify(end)); assert.match(end.line, /cut0:\/\/song\/made\/o\d+/);
  const s = await read(`cut0://song/${P}/${end.result.observations.song}?at=20`); // The stand-in for the tap runs ahead of the page by a moment that is not told, so the seconds are held against each other.
  const told = spans(s.singing.lines); const late = told[0][0] - one.lines[0][0]; assert.ok(Math.abs(late) < 3, `${late}`); const o = off(told, one.lines.filter(([, b]) => b < 55).map(([a, b]) => [a + late, b + late]));
  t.diagnostic(`page: starts off by ${o.map((x) => x[0].toFixed(2)).join(' ')}; ends off by ${o.map((x) => x[1].toFixed(2)).join(' ')}`); assert.ok(o.every(([a, b], i) => a < (i === 3 ? 0.6 : 0.15) && b < 0.2), JSON.stringify(o)); assert.equal(s.listened_to, 'www.youtube.com');
  assert.ok(!s.can_stop.some((x) => x.includes('its own end')), 'what was not heard to the end has no end');
});

test('one yes lets a chat listen to the songs of one film, and to no other page', async () => {
  const ask = (more, project = P, t = token) => tool(d, t, 'listen', { project, url: 'https://www.youtube.com/watch?v=second', seconds: 3, label: 'a second song', song: true, ...more });
  const over = (id, t = token) => waitFor(async () => { const s = (await tool(d, t, 'listen', { id })).json; return !['waiting', 'running'].includes(s.status) && s; }, { timeoutMs: 60000 });
  const no = async (id) => { const r = await request(`http://127.0.0.1:${d.port}/api/owner/listen/stop`, { method: 'POST', body: { listen: id }, headers: board(d) }); assert.equal(r.json.status, 'declined', r.text); };
  const waits = async (more, project, t) => { const r = await ask(more, project, t); assert.equal(r.json.status, 'waiting', r.text); assert.ok(d.listener.waiting().some((l) => l.id === r.json.id)); await no(r.json.id); };
  await waits({}); assert.ok((await setting('agent.songs', true)).status < 300);
  const other = path.join(dir, 'other'); fs.mkdirSync(other); fs.copyFileSync(path.join(dir, 'music', 'band.wav'), path.join(other, 'b.wav')); assert.equal((await tool(d, d.leadToken, 'ingest', { project: 'made-2', folder: other, title: 'Other' })).status, 200);
  // Two chats ask at once: the second waits for the first, and the owner is asked for neither.
  const second = await mint(d, 'chat-song-2'); const a = await ask({}); assert.equal(a.json.status, 'running', a.text); assert.match(a.json.allowed_by, /agent\.songs/); const b = await ask({}, P, second); assert.equal(b.json.status, 'waiting'); assert.deepEqual(d.listener.waiting(), []);
  assert.equal((await over(a.json.id)).status, 'done'); assert.equal((await over(b.json.id, second)).status, 'done');
  // What it does not cover: a clip that is no song, a page of no such site, another film, and what is refused stays refused.
  await waits({ song: undefined }); await waits({ url: 'https://songs.example.com/one' }); await waits({ url: 'https://youtube.com.example.net/one' }); await waits({}, 'made-2');
  for (const url of ['http://127.0.0.1/a', 'https://user:pw@www.youtube.com/watch?v=x', 'http://printer/']) assert.equal((await ask({ url })).status, 422, url);
  assert.ok((await setting('agent.songs', false)).status < 300); await waits({});
});
