// Somebody in a clip asks that it stays out of the video. The agent is told so before it uses the clip, when a version that
// has it is saved, and at a preview and a send: that it is asked and when, with no word of it unless the words are shared.
// The person decides, what they say is passed on once, and then it is not asked again.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { bearer, request, tmpDir, tool } from './helpers.mjs';
import { CLIPS, P, madeFilm } from './loop-made.mjs';
import { initFilmKit } from '../src/kit/init.mjs';
import { EDIT_TABLE_COLUMNS } from '../src/edit-table.mjs';
import { DAEMON, extractorActor, openStore } from '../src/store.mjs';

const S = { session: 'aaaaaaaa-1' }; const WORDS = 'Do not put this in the video, okay?';
const hears = (store, project, asset, lines) => store.observe(store.startRun(extractorActor('transcribe', 'made', 'test'), project, { asset }), lines.map(([a, b, text, cls = 'P']) => ({ name: 'speech.text', class: cls, about: { asset, in: String(a), out: String(b) }, value: { text, words: [] } })));
let f; let chat;
const ask = async (what, args) => { const r = await tool(f.d, chat.token, what, args); assert.equal(r.status, 200, r.text); return r.json; };
const asAgent = async (uri) => { const r = await request(`${f.d.api}/api/read?uri=${encodeURIComponent(uri)}`, { headers: bearer(chat.token) }); assert.equal(r.status, 200, r.text); return r.json; };
const step = (n) => f.hear(chat.token, 'version_faults', { ...S, at: 'step', cwd: f.work, files: [f.file(n)] });
const says = (verdict, more = {}) => tool(f.d, chat.token, 'relay', { project: P, verdicts: [{ clip: CLIPS.gull, verdict, text: `made up words for ${verdict}`, ...more }] });
before(async () => {
  f = await madeFilm('asks-out', { parts: ['Opening', 'Market'] }); chat = await f.chat(); await f.look();
  hears(f.d.store, P, CLIPS.gull, [[1, 2.4, 'Look at that bird.'], [6.9, 9.6, WORDS]]);
  hears(f.d.store, P, CLIPS.boat, [[2, 3.5, 'Do not put it in the water.'], [8, 9, 'Do not forget the video!']]);
});
after(async () => { await f?.d.stop(); });

test('an agent has it before it uses the clip, in every answer that names it, first, and no word of it', async () => {
  const brief = await f.hear(chat.token, 'session_brief', S);
  assert.match(brief, new RegExp(`In ${CLIPS.gull} somebody asks, at 6\\.9 to 9\\.6 s, that it stays out of the video\\. Ask the person before it is used: only they decide`));
  const reads = { asset: await asAgent(`cut0://asset/${CLIPS.gull}`), range: await asAgent(`cut0://range/${CLIPS.gull}/1-3`), project: await asAgent(`cut0://project/${P}`), footage: await asAgent(`cut0://footage/${P}`), brief: await ask('brief', { project: P }), find: await ask('find', { project: P, type: 'asset' }), words: await ask('find', { project: P, phrasings: ['a gull'], asset: CLIPS.gull, text: 'gull' }) };
  for (const [name, r] of Object.entries(reads)) {
    if (name === 'words' && !JSON.stringify(r).includes(CLIPS.gull)) continue;
    assert.deepEqual(r.asks_to_stay_out?.clips, [{ clip: CLIPS.gull, asks: [{ in_s: 6.9, out_s: 9.6 }] }], name);
    assert.ok(Object.keys(r).indexOf('asks_to_stay_out') <= 2, `${name}: ${Object.keys(r)}`); assert.match(r.asks_to_stay_out.line, /pass on what they say with relay/);
    assert.ok(!JSON.stringify(r).includes('in the video, okay'), `${name}: the words stay with the person`);
  }
  // Of a clip where nobody asks, though it sounds like it, nothing is said.
  assert.equal((await asAgent(`cut0://asset/${CLIPS.boat}`)).asks_to_stay_out, undefined);
});

test('it is asked at each version that has the clip, whatever seconds of it, and never of one that has not', async () => {
  await f.save('opening-v1', f.cut(['boat', 2, 4], ['gull', 11, 13], ['net', 1, 3], ['gull', 1, 2]));
  const text = await step('opening-v1'); const line = text.split('\n').find((l) => /stays out/.test(l)); assert.ok(line, text);
  assert.match(line, new RegExp(`^- In ${CLIPS.gull} somebody asks, at 6\\.9 to 9\\.6 s, that it stays out of the video\\. They are shot 2 \\(0:02\\.0\\) and shot 4 \\(0:06\\.0\\)\\. Ask the person`));
  assert.ok(!text.includes('okay')); assert.equal(await step('opening-v1'), '', 'once for a state of it');
  await f.save('opening-v2', f.cut(['boat', 2, 5], ['gull', 11, 13]), { from: 'opening-v1' });
  assert.match(await step('opening-v2'), /somebody asks, at 6\.9 to 9\.6 s, that it stays out/, 'nobody has answered');
  await f.save('market-v1', f.cut(['boat', 2, 4], ['net', 1, 3])); assert.doesNotMatch(await step('market-v1'), /stays out/);
});

test('a request is told where only the voice alone was understood, once, and of what is held back none', async () => {
  const g = await madeFilm('asks-out-alone', { parts: ['Opening'] });
  try {
    const { store } = g.d; const one = await g.chat(); const hear = (asset, lines, also) => { const run = store.startRun(extractorActor('cut0.speech', 'made', 'test'), P, { asset }); store.observe(run, [...lines.map(([a, b, text]) => ({ name: 'speech.text', class: 'P', about: { asset, in: String(a), out: String(b) }, value: { text, words: [] } })), { name: 'speech.also', class: 'P', value: { lines: also } }]); };
    hear(CLIPS.gull, [[1, 2.4, 'Look at that bird.'], [6.9, 9.6, 'I put this in line.'], [14, 16, WORDS]], [[1, 2.3, 'Look at that word.'], [7, 9.5, 'Do not put this online.'], [14.1, 16, WORDS]]);
    hear(CLIPS.net, [], [[3, 4, 'Stop filming.']]);
    const of = async (clip) => (await tool(g.d, one.token, 'find', { project: P, type: 'asset' })).json.asks_to_stay_out?.clips.find((x) => x.clip === clip)?.asks;
    assert.deepEqual(await of(CLIPS.gull), [{ in_s: 7, out_s: 9.5 }, { in_s: 14, out_s: 16 }]); assert.deepEqual(await of(CLIPS.net), [{ in_s: 3, out_s: 4 }]);
    store.hold(DAEMON, { asset: CLIPS.gull, hold: [[6, 10]], project: P }); assert.ok(!JSON.stringify(await of(CLIPS.gull) ?? []).includes('9.5'));
  } finally { await g.d.stop(); }
});

test('what only another guess of the recogniser has is told as what may be asked, never twice, and of what is held back none', async () => {
  const g = await madeFilm('asks-out-perhaps', { parts: ['Opening'] });
  try {
    const { store } = g.d; const one = await g.chat(); const hear = (asset, lines, perhaps) => { const run = store.startRun(extractorActor('cut0.speech', 'made', 'test'), P, { asset }); store.observe(run, [...lines.map(([a, b, text]) => ({ name: 'speech.text', class: 'P', about: { asset, in: String(a), out: String(b) }, value: { text, words: [] } })), { name: 'speech.also', class: 'P', value: { lines: [], perhaps } }]); };
    hear(CLIPS.gull, [[1, 2, 'Fill the pan.'], [14, 16, WORDS]], [[1, 2, 'Film me not, stop filming.'], [14.2, 16, WORDS]]); hear(CLIPS.net, [[3, 4, 'Stop filling.']], [[3, 4, 'Stop filming.']]);
    const all = async () => (await tool(g.d, one.token, 'find', { project: P, type: 'asset' })).json.asks_to_stay_out; const of = async (clip) => (await all())?.clips.find((x) => x.clip === clip)?.asks;
    assert.deepEqual(await of(CLIPS.gull), [{ in_s: 1, out_s: 2, perhaps: true }, { in_s: 14, out_s: 16 }]); assert.deepEqual(await of(CLIPS.net), [{ in_s: 3, out_s: 4, perhaps: true }]);
    const { line } = await all(); assert.ok(line.includes(`In ${CLIPS.net} somebody may ask, at 3 to 4 s, that it stays out of the video, though it is not understood for certain.`), line); assert.ok(line.includes(`In ${CLIPS.gull} somebody asks, at 14 to 16 s, and may ask, at 1 to 2 s, that it stays out of the video.`), line); assert.ok(!line.includes('filming'));
    store.hold(DAEMON, { asset: CLIPS.net, hold: [[2, 5]], project: P }); assert.equal(await of(CLIPS.net), undefined);
  } finally { await g.d.stop(); }
});

test('the words are told where they are shared, and of what is held back nothing', async () => {
  await f.owned('setting', { name: 'share.speech', value: true });
  assert.deepEqual((await asAgent(`cut0://asset/${CLIPS.gull}`)).asks_to_stay_out.clips[0].asks, [{ in_s: 6.9, out_s: 9.6, words: WORDS }]);
  await f.owned('setting', { name: 'share.speech', value: false });
  f.d.store.hold(DAEMON, { asset: CLIPS.gull, hold: [[6, 10]], project: P });
  assert.equal((await asAgent(`cut0://asset/${CLIPS.gull}`)).asks_to_stay_out, undefined); assert.equal((await ask('brief', { project: P })).asks_to_stay_out, undefined);
  assert.equal((await says('yes')).status, 422, 'nor whether there is anything to answer');
  await f.owned('release', { asset: CLIPS.gull });
  assert.ok((await asAgent(`cut0://asset/${CLIPS.gull}`)).asks_to_stay_out);
});

test('what the person says is passed on once: it may be used, they take that back, or it stays out', async () => {
  for (const [verdict, more] of [['note', {}], ['reversal', {}], ['yes', { t: '0:02' }], ['yes', { origin: 'cut:one' }], ['yes', { clip: CLIPS.boat }], ['yes', { clip: 'a0' }]]) assert.equal((await says(verdict, more)).status, 422, `${verdict} ${JSON.stringify(more)}`);
  const no = (await says('no')).json; assert.equal(no.items[0].kind, 'rejection'); assert.deepEqual(no.say_back, ['that clip stays out of the film']); const { id } = no.items[0];
  const read = (await asAgent(`cut0://asset/${CLIPS.gull}`)).asks_to_stay_out; assert.deepEqual([read.clips[0].person_said, read.clips[0].precedent, read.line], ['stays out', id, `The person said that ${CLIPS.gull} stays out of the film (${id}).`]);
  await f.save('opening-v3', f.cut(['boat', 2, 5], ['gull', 12, 13]), { from: 'opening-v1' });
  assert.match(await step('opening-v3'), new RegExp(`The person said that ${CLIPS.gull} stays out of the film \\(${id}\\)\\. It is shot 2 \\(0:03\\.0\\)\\.`));
  assert.equal((await says('no')).json.duplicates, 1, 'said already');
  const loose = await says('yes'); assert.equal(loose.status, 422); assert.match(loose.text, /only they can take that back/); assert.equal((await says('reversal')).status, 422);
  await f.owned('precedent', { kind: 'reversal', scope: 'item', supersedes: [id], text: 'It may be asked again.' }); assert.equal((await asAgent(`cut0://asset/${CLIPS.gull}`)).asks_to_stay_out.clips[0].person_said, undefined);
  const yes = (await says('yes')).json; assert.deepEqual(yes.say_back, ['that clip may be used: it is not asked again']);
  for (const r of [await asAgent(`cut0://asset/${CLIPS.gull}`), await ask('brief', { project: P }), await asAgent(`cut0://project/${P}`)]) assert.equal(r.asks_to_stay_out, undefined);
  await f.save('opening-v4', f.cut(['boat', 2, 5.5], ['gull', 12, 13]), { from: 'opening-v1' }); assert.doesNotMatch(await step('opening-v4'), /stays out/);
  assert.equal((await says('reversal')).status, 201); assert.ok((await asAgent(`cut0://asset/${CLIPS.gull}`)).asks_to_stay_out, 'asked again');
});

test('one sentence in two lines is one request, and a clip heard again is told as it is heard now', async () => {
  hears(f.d.store, P, CLIPS.rope, [[3, 4, 'Please do not put this part'], [4.2, 5, 'in the video.'], [9, 10, 'The rope is long.']]);
  assert.deepEqual((await asAgent(`cut0://asset/${CLIPS.rope}`)).asks_to_stay_out.clips[0].asks, [{ in_s: 3, out_s: 5 }]);
  hears(f.d.store, P, CLIPS.rope, [[3, 5, 'Please do not put this part in the river.']]);
  assert.equal((await asAgent(`cut0://asset/${CLIPS.rope}`)).asks_to_stay_out, undefined);
  hears(f.d.store, P, CLIPS.lamp, [[3, 5, WORDS, 'N']]); assert.equal((await asAgent(`cut0://asset/${CLIPS.lamp}`)).asks_to_stay_out, undefined, 'what never leaves cut0 is not hinted at');
});

test('a cut made from lists says it where the clips are listed, at the preview and at the send, and is not stopped by it', () => {
  const root = tmpDir('asks-out-kit'); const film = path.join(root, 'film'); const data = path.join(root, 'data'); fs.mkdirSync(data); const file = path.join(root, 'film-a.mp4'); const a = 'a0000000000000001';
  execFileSync('ffmpeg', ['-nostdin', '-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=s=320x180:r=24:d=5', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', file]);
  initFilmKit(film, { title: 'Made up', project: 'made', fps: '24', parts: ['Opening'] }); const store = openStore(path.join(data, 'cut0.db'));
  try {
    store.createProject(DAEMON, { id: 'made', title: 'Made up' }); store.recordAsset(extractorActor('probe', 'made', 'test'), 'made', { id: a, path: file, type: 'video', probe: { duration: 5, width: 320, height: 180, rate: '24' } });
    hears(store, 'made', a, [[3, 4.5, WORDS]]);
    fs.writeFileSync(path.join(film, 'film/v1/OPENING.tsv'), `${[EDIT_TABLE_COLUMNS, EDIT_TABLE_COLUMNS.map((c) => ({ kind: 'pic', row: '1', media: 'film-a.mp4', file, src_in: 1, src_out: 2, rec_in: 0, rec_out: 24, lane: 0, framing: 'fill', scale: 100, speed: 100, trans_out: 'cut', role: 'video' })[c] ?? '')].map((r) => r.join('\t')).join('\n')}\n`);
    const kit = (...args) => execFileSync(process.execPath, [path.join(import.meta.dirname, '../bin/cut0.mjs'), 'kit', ...args, '--data', data, '--keys', path.join(root, 'keys'), '--project', 'made'], { encoding: 'utf8' });
    const asks = new RegExp(`In ${a} somebody asks, at 3 to 4\\.5 s, that it stays out of the video\\. It is `);
    const list = kit('clips', root); assert.match(list.split('\n')[0], asks); assert.match(list.split('\n')[0], /It is film-a\.mp4\./); assert.match(list, /^film-a\.mp4\ta0000000000000001\t/m);
    const [look, sent] = [kit('preview', film, '--name', 'look'), kit('send', film, '--name', 'cut-1', '--told', 'One street, held.')];
    for (const out of [look, sent]) { assert.match(out, asks); assert.match(out, /It is in shot 1 \(Opening, 0:00\S*\)\. Ask the person/); assert.match(out, /^Built /); assert.ok(!out.includes('okay')); }
    assert.match(sent, /marked as sent/);
  } finally { store.close(); }
});
