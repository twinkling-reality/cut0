// Frames for an agent's own eyes (src/frames.mjs), on made-up clips: off until the owner turns it on
// for the film, whatever else is on; each picture the very frame at the time it is given with; words
// only with share.speech; nothing held; the owner's two limits, also for calls side by side; every
// send written down before it is answered, and none sent when it cannot be; and an agent that tries
// to turn a switch on or to raise a limit.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { tmpDir, startTestDaemon, request, bearer, boardGet, ownerPost, mint, tool, waitFor } from './helpers.mjs';
import { fillFilm, PROJECT } from './chat-made.mjs';
import { mcpClient } from './chat-host.mjs';
import { FRAMES, FRAMES_AT, A_CALL, A_DAY, EDGE } from '../src/frames.mjs';
import { SWITCH } from '../src/chat-view.mjs';
import { DAEMON } from '../src/store.mjs';
import { writeKey } from '../src/agent-loop/connection.mjs';
import { callTool } from '../src/setup/call.mjs';

const FPS = 25;
let d;
let ids;
let count; // the clip whose every frame shows its own number
let token;
let chat;
let dir;
let later = 0; // how far the day's clock is ahead

const set = async (name, value, project = PROJECT) => { const r = await ownerPost(d, 'setting', { project, name, value }); assert.equal(r.status, 201, r.text); };
const hold = async (asset, is) => { const r = await (is ? ownerPost(d, 'hold', { project: PROJECT, asset, hold: is }) : ownerPost(d, 'release', { project: PROJECT, asset })); assert.equal(r.status, 201, r.text); };
const look = (args, who = chat) => who.call('look_at_frames', { project: PROJECT, ...args });
const facts = (r) => JSON.parse(r.content[0].text);
const pictures = (r) => r.content.filter((c) => c.type === 'image').map((c) => Buffer.from(c.data, 'base64'));
const refused = (r, re) => { assert.equal(r.isError, true, JSON.stringify(r).slice(0, 300)); assert.equal(pictures(r).length, 0); const text = r.content.map((c) => c.text).join('\n'); assert.match(text, re); return text; };
const recordOf = () => path.join(d.dataDir, 'frames-sent.jsonl');
const record = () => (fs.existsSync(recordOf()) ? fs.readFileSync(recordOf(), 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []);
// The number a picture of the counting clip shows: eight columns, dark or light, the lowest bit first.
function numberIn(jpeg) {
  const g = execFileSync('ffmpeg', ['-nostdin', '-loglevel', 'error', '-f', 'mjpeg', '-i', 'pipe:0', '-vf', 'scale=8:1:flags=area', '-pix_fmt', 'gray', '-f', 'rawvideo', 'pipe:1'], { input: jpeg });
  return [...g].reduce((n, v, i) => n + (v > 128 ? 2 ** i : 0), 0);
}

before(async () => {
  dir = tmpDir('frames');
  d = await startTestDaemon('frames', { dataDir: path.join(dir, 'data'), keyDir: path.join(dir, 'keys'), framesNow: () => Date.now() + later });
  const folder = path.join(dir, 'footage');
  fs.mkdirSync(folder);
  execFileSync('ffmpeg', ['-nostdin', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', `color=c=black:s=640x360:r=${FPS}:d=8`, '-vf', "geq=lum='if(mod(floor(N/pow(2,floor(X/80))),2),235,16)':cb=128:cr=128", '-c:v', 'libx264', '-g', '50', '-crf', '16', '-pix_fmt', 'yuv420p', path.join(folder, 'count-take.mp4')]);
  ids = (await fillFilm(d, { keys: ['kite', 'nets'], dir: folder })).ids;
  count = d.store.listAssets(PROJECT).find((a) => d.store.assetPaths(a.id).some((p) => p.path.endsWith('count-take.mp4'))).id;
  token = await mint(d, 'lane-chat');
  chat = mcpClient({ api: d.api, token });
  await chat.hello();
});
after(async () => { await d?.stop(); });

test('it is off, and stays off whatever else the owner turns on', async () => {
  const t = (await chat.list()).find((x) => x.name === 'look_at_frames');
  assert.equal(t.description.split(/(?<=\.) /).length, 2, 'two sentences');
  assert.match(t.description, /call show_footage instead/);
  const say = refused(await look({ asset: count }), /Settings, Permissions, "Still Pictures"/);
  assert.equal(say.trim().split('\n').length, 1, say);
  for (const name of ['share.speech', 'share.private', SWITCH, 'agent.film_parts']) {
    await set(name, true);
    refused(await look({ asset: count }), /pictures for agents are off/);
    await set(name, false);
  }
  // The cloud one on a film of its own, which holds no clip to send anywhere.
  const empty = path.join(dir, 'empty');
  fs.mkdirSync(empty);
  await tool(d, d.leadToken, 'ingest', { project: 'elsewhere', folder: empty, title: 'Elsewhere' });
  await set('vlm.cloud', true, 'elsewhere');
  refused(await chat.call('look_at_frames', { project: 'elsewhere', asset: count }), /pictures for agents are off/);
  await set('vlm.cloud', false, 'elsewhere');
  assert.deepEqual(record(), []);
  // And it turns on nothing else, nor itself on another film.
  await set(FRAMES, true);
  for (const name of ['share.speech', 'share.private', 'vlm.cloud', SWITCH]) assert.notEqual(d.store.settingOf(PROJECT, name), true, name);
  refused(await chat.call('look_at_frames', { project: 'elsewhere', asset: count }), /pictures for agents are off/);
});

test('each picture is the very frame at the time it is given with, small, in order, after a line with that time', async () => {
  const r = await look({ asset: count, in: 1.013, out: 6, count: 7 });
  assert.equal(r.isError, false, r.content[0].text);
  assert.equal(r.structuredContent, undefined);
  const f = facts(r);
  assert.equal(f.frames.length, 7);
  assert.deepEqual(r.content.slice(1).map((c) => c.type), Array(7).fill(['text', 'image']).flat());
  pictures(r).forEach((jpeg, i) => {
    const { n, at_s: at } = f.frames[i];
    assert.equal(r.content[1 + 2 * i].text, `Frame ${n} of 7, at ${at} s`);
    assert.equal(numberIn(jpeg), Math.round(at * FPS), `frame ${n} at ${at}`);
    assert.ok(at >= 1.013 && at < 6);
    assert.ok(jpeg.length < 80000);
  });
  assert.equal(f.frames[0].at_s, 1.04);
  assert.equal(f.in_s, 1.013);
  assert.equal(f.out_s, 6);
  assert.match(f.for_the_person, /call show_footage/);
  const size = execFileSync('ffprobe', ['-v', 'error', '-f', 'mjpeg', '-show_entries', 'stream=width,height', '-of', 'csv=p=0', '-i', 'pipe:0'], { input: pictures(r)[0] });
  assert.equal(String(size).trim(), `${EDGE},270`);
  // One every second, one frame alone, and times closer than the frames are.
  const every = facts(await look({ asset: count, in: 0, out: 3, every: 1 }));
  assert.deepEqual(every.frames.map((x) => x.at_s), [0, 1, 2]);
  assert.equal(facts(await look({ asset: count, in: 2, out: 4, count: 1 })).frames[0].at_s, 3);
  assert.equal(facts(await look({ asset: count, in: 2, out: 2.08, count: 8 })).frames.length, 2);
  assert.equal(facts(await look({ asset: count })).frames.length, 6);
});

test('words come only with share.speech, beside the loud moments of the same range', async () => {
  const off = await look({ asset: ids.kite, in: 3, out: 8, count: 2 });
  assert.equal(JSON.stringify(off.content.filter((c) => c.type === 'text')).includes('Pull it'), false);
  assert.match(facts(off).words, /^not shared by the owner, who can in cut0: Settings, Permissions, "Spoken Words"$/);
  assert.equal(facts(off).loud.length, 1);
  assert.ok(Math.abs(facts(off).loud[0].in_s - 3.4) < 0.3, JSON.stringify(facts(off).loud));
  await set('share.speech', true);
  const on = facts(await look({ asset: ids.kite, in: 3, out: 8, count: 2 }));
  assert.deepEqual(on.words.map((w) => w.text), ['Pull it, pull it, pull it!']);
  assert.ok(on.words[0].in_s >= 4.2);
  await set(FRAMES, false);
  refused(await look({ asset: ids.kite }), /pictures for agents are off/);
  await set(FRAMES, true);
  await set('share.speech', false);
});

test('nothing held is given: not a clip, not a range, not what is held while it is made', async () => {
  await hold(count, true);
  refused(await look({ asset: count }), /held by the owner/);
  await hold(count, false);
  await hold(count, [[2, 4]]);
  const r = await look({ asset: count, in: 1, out: 5, count: 9 });
  const f = facts(r);
  assert.ok(f.frames.length >= 3 && f.held_left_out >= 3);
  assert.ok(f.frames.every((x) => x.at_s < 2 || x.at_s >= 4), JSON.stringify(f.frames));
  for (const j of pictures(r)) { const n = numberIn(j) / FPS; assert.ok(n < 2 || n >= 4, String(n)); }
  // A time just before the hold whose next frame is in it.
  refused(await look({ asset: count, in: 1.985, out: 3.9, count: 4 }), /holds all of that range/);
  await hold(count, false);
  const going = look({ asset: count, in: 1, out: 5, count: 9 });
  await hold(count, true);
  const g = await going;
  if (!g.isError) assert.ok(record().at(-1).count === 9, 'answered before the hold');
  else assert.equal(pictures(g).length, 0);
  await hold(count, false);
});

test('of what is never to be used in the film no picture is given either, and beside the rest it is said what the person is asked about first', async () => {
  const by = { actor: 'chat-1', type: 'agent' }; const put = (from_s, to_s, limit, label) => d.store.addRangeFact(by, PROJECT, { asset: count, from_s, to_s, kind: 'keep_out', label, value: { limit } }); const back = (f) => d.store.checkRangeFact(by, PROJECT, { fact: f.id, checked: 'rejected' });
  const part = put(2, 4, 'never', 'a name one can read'); const r = await look({ asset: count, in: 1, out: 5, count: 9 }); const f = facts(r); assert.ok(f.frames.length >= 3 && f.never_used_left_out >= 3 && f.held_left_out === undefined, JSON.stringify(f));
  assert.ok(f.frames.every((x) => x.at_s < 2 || x.at_s >= 4), JSON.stringify(f.frames)); for (const j of pictures(r)) { const n = numberIn(j) / FPS; assert.ok(n < 2 || n >= 4, String(n)); } assert.match(f.keep_out, /^Never to be used at 2 to 4 s: a name one can read\.$/);
  refused(await look({ asset: count, in: 2.2, out: 3.8 }), /that range stays out of this film, so no picture of it is given\. Never to be used at 2 to 4 s: a name one can read\./); back(part);
  const whole = put(0, 8, 'never', 'somebody is asleep'); refused(await look({ asset: count }), /stays out of this film, so no picture of it is given\. Never to be used: somebody is asleep\./); back(whole);
  const ask = put(0, 8, 'ask first', 'they did not know of it'); const g = facts(await look({ asset: count, count: 2 })); assert.equal(g.frames.length, 2); assert.match(g.keep_out, /^Ask the person before it is used: they did not know of it\.$/); back(ask); assert.equal(facts(await look({ asset: count, count: 1 })).keep_out, undefined);
});

test('a call and a day have a limit that only the owner can raise, and calls side by side keep to it', async () => {
  assert.deepEqual([A_CALL, A_DAY], [12, 120]);
  refused(await look({ asset: count, count: 13 }), /that is 13 pictures, and the owner allows 12 a call/);
  refused(await look({ asset: count, every: 0.1 }), /that is 80 pictures/);
  await set('share.frames_call', 5);
  refused(await look({ asset: count, count: 6 }), /allows 5 a call/);
  assert.equal(facts(await look({ asset: count })).frames.length, 5, 'left out, it is never over the limit');
  const sent = record().reduce((n, r) => n + r.count, 0);
  await set('share.frames_day', sent + 7);
  const side = await Promise.all([1, 2, 3, 4].map((k) => look({ asset: count, in: k, out: k + 2, count: 3 })));
  assert.equal(side.filter((r) => !r.isError).length, 2);
  refused(side.find((r) => r.isError), /1 picture is left today|the owner allows/);
  assert.equal(record().reduce((n, r) => n + r.count, 0), sent + 6);
  assert.equal(facts(await look({ asset: count, count: 1 })).pictures_today, sent + 7);
  refused(await look({ asset: count, count: 1 }), /none is left today: the owner allows \d+ a day on this film\. Say so to the owner, who can raise it/);
  later = 24 * 3600 * 1000;
  assert.equal(facts(await look({ asset: count, count: 1 })).pictures_today, 1);
  later = 0;
  await set('share.frames_call', 12);
  await set('share.frames_day', 2000);
});

test('every send is written down first, the owner reads how many have gone, and none goes when it cannot be written', async () => {
  const n = record().length;
  const r = await look({ asset: ids.kite, in: 1, out: 4, count: 3 });
  const f = facts(r);
  const last = record().at(-1);
  assert.equal(record().length, n + 1);
  assert.deepEqual({ id: last.id, project: last.project, asset: last.asset, in_s: last.in_s, out_s: last.out_s, count: last.count, words: last.words, chat: last.chat, client: last.client, at_s: last.at_s },
    { id: f.id, project: PROJECT, asset: ids.kite, in_s: 1, out_s: 4, count: 3, words: false, chat: 'lane-chat', client: 'test-chat', at_s: f.frames.map((x) => x.at_s) });
  assert.equal(fs.statSync(recordOf()).mode & 0o777, 0o600);
  const own = await boardGet(d, `/api/board/frames-sent?project=${PROJECT}`);
  assert.equal(own.status, 200, own.text);
  assert.equal(own.json.on, true);
  assert.equal(own.json.total, record().reduce((s, x) => s + x.count, 0));
  assert.match(own.json.line, /^\d+ pictures sent to agents today, \d+ in all\.$/);
  assert.deepEqual({ ...own.json.sends[0], time: 0 }, { id: f.id, time: 0, asset: ids.kite, clip: 'Kite on the beach', in_s: 1, out_s: 4, at: '0:01.0 to 0:04.0', count: 3, words: false, chat: 'lane-chat', client: 'test-chat' });
  assert.ok((await request(`${d.api}/api/board/frames-sent?project=${PROJECT}`, { headers: bearer(token) })).status >= 400, 'not for a chat');
  // The pictures are in no file cut0 keeps.
  const [jpeg] = pictures(r);
  const part = jpeg.subarray(700, 780);
  const text = jpeg.toString('base64').slice(900, 980);
  const walk = (at) => fs.readdirSync(at, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(at, e.name)) : e.isFile() ? [path.join(at, e.name)] : []));
  for (const p of walk(d.dataDir)) { const b = fs.readFileSync(p); assert.equal(b.includes(part) || b.includes(text), false, p); }
  // A record that cannot be read or written stops it.
  fs.chmodSync(recordOf(), 0o400);
  refused(await look({ asset: count, count: 1 }), /could not write down/);
  fs.chmodSync(recordOf(), 0o600);
  fs.renameSync(recordOf(), `${recordOf()}.away`);
  fs.symlinkSync(`${recordOf()}.away`, recordOf());
  refused(await look({ asset: count, count: 1 }), /cannot read its list/);
  fs.unlinkSync(recordOf());
  fs.renameSync(`${recordOf()}.away`, recordOf());
  // A line a stop cut short costs the next nothing.
  fs.appendFileSync(recordOf(), '{"id":"send-cut');
  const before = own.json.total;
  assert.equal((await look({ asset: count, count: 2 })).isError, false);
  assert.equal((await boardGet(d, `/api/board/frames-sent?project=${PROJECT}`)).json.total, before + 2);
});

test('what is asked wrongly is refused with the step that puts it right', async () => {
  refused(await look({ asset: count, count: 2, every: 1 }), /count or every, not both/);
  refused(await look({ asset: count, in: 5, out: 3 }), /out is later than in/);
  refused(await look({ asset: count, in: 0, out: 60 }), /is 8 s long/);
  refused(await look({ asset: 'sha256:nothing' }), /no such clip in this film/);
  refused(await look({ asset: count, path: '/Volumes/card/film.mov' }), /takes project, asset, in, out/);
  assert.equal((await tool(d, token, 'look_at_frames', { project: PROJECT, asset: count })).status >= 400, true, 'over MCP alone');
});

test('a chat given work in another film gets none of this one, whatever this one shares', async () => {
  d.store.createProject(DAEMON, { id: 'other-film', title: 'Another film' });
  const made = await ownerPost(d, 'scene', { project: 'other-film', action: 'add', name: 'Elsewhere' });
  assert.equal(made.status, 201, made.text);
  const out = await ownerPost(d, 'connect', { project: 'other-film' });
  assert.equal(out.status, 201, out.text);
  const guest = mcpClient({ api: d.api, token: /Bearer (\S+?)"/.exec(out.json.connect.line)[1] });
  const total = async () => (await boardGet(d, `/api/board/frames-sent?project=${PROJECT}`)).json.total;
  const n = await total();
  assert.equal(pictures(await look({ asset: count, count: 1 })).length, 1, 'it is on for this film');
  refused(await look({ asset: count, count: 1 }, guest), /project "harbour-weekend" does not exist/);
  assert.equal(await total(), n + 1);
});

test('from the command line the pictures come as files, let go and counted the same, and none while it is off', async () => {
  const keyDir = path.join(dir, 'keys');
  const { lane, line } = (await ownerPost(d, 'connect', { project: PROJECT })).json.connect;
  writeKey(keyDir, { lane, api: d.api, token: /Bearer (\S+?)"/.exec(line)[1] });
  const lines = [];
  const call = (args) => callTool({ lane }, ['look_at_frames', JSON.stringify({ project: PROJECT, ...args })], { keysOf: () => keyDir, readJson: null, out: (l) => lines.push(l) });
  const sends = () => fs.readFileSync(recordOf(), 'utf8').trim().split('\n');
  const before = sends().length;
  await call({ asset: count, in: 1, out: 3, count: 2 });
  const said = JSON.parse(lines[0]);
  assert.deepEqual(said.frames.map((f) => numberIn(fs.readFileSync(f.file))), said.frames.map((f) => Math.round(f.at_s * FPS)));
  assert.equal(fs.statSync(path.dirname(said.frames[0].file)).mode & 0o077, 0, 'nobody else on this Mac reads them');
  assert.deepEqual([sends().length, JSON.parse(sends().at(-1)).chat], [before + 1, lane]);
  fs.rmSync(path.dirname(said.frames[0].file), { recursive: true });
  await set(FRAMES, false);
  await assert.rejects(call({ asset: count }), (e) => /^Refused\. still pictures for agents are off/.test(e.message));
  assert.equal(lines.length, 1);
  await set(FRAMES, true);
});

test('an agent cannot turn it on, raise a limit, nor reach it with a run\'s key', async () => {
  await set(FRAMES, false);
  await set('share.frames_day', 50);
  const tries = [{ name: FRAMES, value: true }, { name: 'share.frames_day', value: 2000 }, { name: SWITCH, value: true }];
  for (const t of [token, d.leadToken]) {
    for (const s of tries) {
      const body = { project: PROJECT, ...s };
      for (const p of ['/api/owner/setting', '/api/owner/begin', '/api/settings', '/api/tools/setting']) {
        const r = await request(`${d.api}${p}`, { method: 'POST', headers: bearer(t), body: p.endsWith('begin') ? { ops: [{ op: 'setting', ...body }] } : body });
        assert.ok(r.status >= 400, `${p}: ${r.status}`);
      }
      for (const [name, args] of [['propose', { project: PROJECT, settings: [body] }], ['propose', { project: PROJECT, claims: [{ subject: 'project', predicate: s.name, value: s.value, confidence: 1, basis: 'judged' }] }], ['look_at_frames', { project: PROJECT, asset: count, [s.name]: s.value }]]) await tool(d, t, name, args);
    }
  }
  assert.equal(d.store.settingOf(PROJECT, FRAMES), false);
  assert.equal(d.store.settingOf(PROJECT, 'share.frames_day'), 50);
  assert.notEqual(d.store.settingOf(PROJECT, SWITCH), true);
  refused(await look({ asset: count }), new RegExp(FRAMES_AT.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  // On, a key bound to one film still gets none: that is what a run has.
  await set(FRAMES, true);
  const key = d.store.mintToken(DAEMON, { lane: 'run-810001', scopes: ['read'], budget: { calls_per_minute: 600, project: PROJECT }, note: 'a test of a run token' }).token;
  const run = mcpClient({ api: d.api, token: key });
  assert.equal((await run.list()).some((t) => t.name === 'look_at_frames'), false);
  const r = await run.call('look_at_frames', { project: PROJECT, asset: count }).catch((e) => ({ isError: true, content: [{ type: 'text', text: e.message }] }));
  refused(r, /./);
});
