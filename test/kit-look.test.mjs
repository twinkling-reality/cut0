// `cut0 kit look`: the footage looked at once. The pages of stills it makes, with nothing on them that is held back; the form
// that goes back with one command, all of it or nothing; shares for several agents; stopping and going on; and that later only
// what is new is left. A small made-up film with a cut0 that runs beside it.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { keepFolders, writeKey } from '../src/agent-loop/connection.mjs';
import { DAEMON, extractorActor } from '../src/store.mjs';
import { CLIPS, P, harbourFilm, idOf } from './footage-told-made.mjs';
import { boardGet, mint, ownerPost, startTestDaemon } from './helpers.mjs';
import { cut0, freePort } from './loop-made.mjs';

let f; let d; let n = 0;
const look = async (...args) => { const r = await cut0(['--keys', f.keys, '--data', f.data, 'kit', 'look', f.dir, ...args], { cwd: f.dir }); return { ...r, said: r.out || r.err }; };
const good = async (...args) => { const r = await look(...args); assert.equal(r.code, 0, r.err); return r.out; };
const file = (text) => { const p = path.join(f.root, `form-${++n}.txt`); fs.writeFileSync(p, text); return p; };
const page = async () => (await boardGet(d, `/api/board/story/happenings?project=${P}`)).json.happenings;
// The happenings on the pages a look gave: { letter, id, code, rows }, and a form that says something of each row.
const given = (out) => [...out.matchAll(/^([A-Z]) (hp[0-9a-f]{10})\.([0-9a-f]{4}) \| \1(?:1)(?:-(\d+))? \| /gm)].map(([, letter, id, code, rows]) => ({ letter, id, code, rows: Number(rows ?? 1) }));
const filled = (list, say = (x, r) => `something happens in ${x.letter}${r}`) => list.map((x) => [`${x.letter} ${x.id}.${x.code} | What ${x.letter} is | It begins, and then it turns`, ...Array.from({ length: x.rows }, (_, i) => `${x.letter}${i + 1} | ${say(x, i + 1)} | 2`)].join('\n')).join('\n');
const pictures = () => { const at = path.join(f.dir, 'frames', 'look'); return fs.existsSync(at) ? fs.readdirSync(at).filter((x) => x.endsWith('.jpg')).map((x) => path.join(at, x)) : []; };
// How many points of a page, looked at from afar, are as white as what is held back in the made-up film.
const white = (p) => [...execFileSync('ffmpeg', ['-nostdin', '-v', 'error', '-i', p, '-vf', 'scale=iw/40:ih/40:flags=area,format=gray', '-f', 'rawvideo', '-'])].filter((v) => v > 235).length;
before(async () => {
  f = harbourFilm(); f.keys = path.join(f.root, 'keys'); d = await startTestDaemon('kit-look', { workFolders: false, claudeCode: false, fcpWatch: false, loadLimit: 0, dataDir: f.data, keyDir: f.keys, port: await freePort() });
  const token = await mint(d, 'looker', ['read', 'propose']); writeKey(f.keys, { lane: 'looker', api: d.api, token }); keepFolders(f.keys, 'looker', [{ folder: f.dir }]);
});
after(() => d?.stop());

test('it says how much there is to look at and what it costs, and shows nothing that is held back', async () => {
  const out = await good(); assert.match(out, /^Not looked at yet: \d+ happenings?, 8 clips, on one page: about \d+ thousand tokens to look at and \d+ to write\. These are all of them\./m);
  assert.match(out, /only they can turn|May I look/i, 'whether an agent looks at pictures is the person\'s to say'); assert.equal(given(out).reduce((s, x) => s + x.rows, 0), 8, out);
  const shown = pictures(); assert.equal(shown.length, 1); assert.ok(out.includes(shown[0])); assert.equal(white(shown[0]), 0, 'the held part is white, and nothing else is'); assert.ok(!out.includes(idOf(CLIPS.held.n)) && !/held\.mp4|secret/.test(out));
  assert.ok(out.length < 4200, `${out.length} letters`); const now = await page(); assert.ok(now.some((h) => h.working?.name === 'looker'), 'the page sees who looks at it');
});

test('with a fault nothing is written, and each fault has its line', async () => {
  const list = given(await good()); const text = filled(list); const bad = await look('--write', file(`${text}\n${list[0].letter}9 | not there\nwhat is this`)); assert.notEqual(bad.code, 0); assert.match(bad.err, /Nothing was written:/);
  const lines = text.split('\n').length; assert.match(bad.err, new RegExp(`line ${lines + 1}\\b.*rows 1 to`)); assert.match(bad.err, new RegExp(`line ${lines + 2}\\b.*not read`)); assert.ok((await page()).every((h) => h.seen !== 'watched'));
});

test('one may stop after any happening and go on later: what is left is what has no words', async () => {
  const list = given(await good()); assert.ok(list.length >= 3); const out = await good('--write', file(filled(list.slice(0, 1), () => 'the boat leaves without them')));
  assert.match(out, /^1 happening and \d+ clips? are written down\./m); const left = given(out); assert.deepEqual(left.map((x) => x.id), list.slice(1).map((x) => x.id)); assert.match(out, /^Left: /m);
  const [h] = await page(); assert.equal(h.clips[0].what, 'the boat leaves without them'); assert.equal(h.by.what, 'agent'); assert.equal(h.title, 'What A is');
  const shares = await good('--shares', '2'); const runs = [...shares.matchAll(/--from (hp\w+) --to (hp\w+)/g)].map((m) => [m[1], m[2]]); assert.equal(runs.length, 2, shares);
  const first = given(await good('--from', runs[0][0], '--to', runs[0][1])).map((x) => x.id); const second = given(await good('--from', runs[1][0], '--to', runs[1][1])).map((x) => x.id); assert.deepEqual([...first, ...second], left.map((x) => x.id), 'the shares are all of it, and share nothing');
  const end = await good('--from', runs[0][0], '--to', runs[0][1], '--write', file(filled(given(await good('--from', runs[0][0], '--to', runs[0][1]))))); assert.match(end, /Nothing is left to look at in this share/); assert.ok(pictures().every((x) => !path.basename(x).startsWith(`look-${crypto.hash('sha256', runs[0].join(' ')).slice(0, 4)}`)), 'its pages are not needed any more');
  const all = await good('--write', file(filled(given(await good())))); assert.match(all, /Nothing is left to look at: \d+ happenings on 2 days, from 8 clips\./); assert.ok((await page()).every((x) => x.seen === 'watched' || x.held === 'held')); assert.deepEqual(pictures(), []);
});

test('something is put right in a few words, and an older line of one happening is shown again', async () => {
  const hs = (await page()).filter((h) => h.held !== 'held'); const [a, b] = hs; const before = hs.length; const out = await good('--write', file(`join ${a.id} ${b.id}`)); assert.equal(out.trim(), '1 change to what is there is made.'); assert.equal((await page()).filter((h) => h.held !== 'held').length, before - 1);
  const again = await good('--happening', a.id); const [x] = given(again); assert.equal(x.rows, a.clips.length + b.clips.length); await good('--write', file(`${filled([x], () => 'N1 waves')}\nN1 = the one in the red hat`)); assert.equal((await page())[0].clips[0].what, 'The one in the red hat waves');
});

test('footage that comes later is all that is left, and a page that shows what is held back since is gone', async () => {
  const id = idOf(60); const at = path.join(f.dir, 'later.mp4'); execFileSync('ffmpeg', ['-nostdin', '-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=navy:s=320x180:r=24:d=4', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', at]); const store = d.store;
  store.recordAsset(extractorActor('probe', 'made', 'test'), P, { id, path: at, type: 'video', probe: { duration: 4, width: 320, height: 180, rate: '24', fps: 24, plan: { hasAudio: false } } });
  store.observe(store.startRun(extractorActor('meta', 'made', 'test'), P, { asset: id }), [{ about: { asset: id }, name: 'meta.taken', value: { time: '2026-07-09T10:00:00-04:00', day: '2026-07-09' } }]);
  const out = await good(); const list = given(out); assert.equal(list.length, 1); assert.equal(list[0].rows, 1); assert.match(out, /1 happening, 1 clip, on one page/); assert.equal(pictures().length, 1);
  assert.equal((await ownerPost(d, 'hold', { asset: id, project: P, hold: true })).status, 201); assert.match(await good(), /^Nothing is left to look at/); assert.equal(pictures().length, 0, 'the page showed it');
  assert.match((await look('--write', file(filled(list)))).err, /there is no happening/, 'what is held back since is written of by nobody');
});

test('before it says that nothing is left, it says what cut0 never took in, and of a share it does not', async () => {
  const last = await good(); if (given(last).length) await good('--write', file(filled(given(last)))); assert.doesNotMatch(await good(), /never|clips cut0 has/);
  const files = d.store.db.prepare('SELECT count(DISTINCT path) AS n FROM asset_paths WHERE project = ? AND path >= ? AND path < ?').get(P, `${f.dir}/`, `${f.dir}0`).n;
  if (!d.store.folders(P).some((x) => x.path === f.dir)) d.store.addFolder(DAEMON, P, { path: f.dir }); const scan = d.store.enqueueJob({ project: P, ref: f.dir, kind: 'scan', data: { folder: f.dir } });
  d.store.finishJob(scan.id, 'done', { data: { files, failed: 0, here: { files, fresh: 0, growing: 0, offline: 0, kinds: 0, left_out: 0, hidden: 0, links: 3, absent: 0, more: false, at: new Date().toISOString() } } });
  const out = await good(); assert.match(out, /^Nothing is left to look at: /); assert.match(out, /That is of the clips cut0 has\. cut0 holds \d+ of about \d+ files of footage in its folder: 3 are links to files elsewhere\. Ask the person whether the film is to have them\./);
});
