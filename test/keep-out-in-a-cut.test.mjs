// What is to stay out of a film and is in a cut of it all the same is said, and stops nothing: with each version that is saved (what is never to be used
// as a fault, for as long as it is in there, and what the person is to be asked about first once), at a preview and a send of a cut made from lists,
// and of a finished film by the list of its pieces.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { bearer, request, tmpDir, tool } from './helpers.mjs';
import { CLIPS, P, madeFilm } from './loop-made.mjs';
import { initFilmKit } from '../src/kit/init.mjs';
import { EDIT_TABLE_COLUMNS } from '../src/edit-table.mjs';
import { DAEMON, extractorActor, openStore } from '../src/store.mjs';

const S = { session: 'aaaaaaaa-1' }; const LONG = 20;
const out = (asset, from_s, to_s, limit, label, long = LONG) => ({ asset, from_s, to_s, kind: 'keep_out', label, value: { limit, ...(from_s === 0 && to_s === long ? { whole: true } : {}) } });
let f; let chat;
const step = (n) => f.hear(chat.token, 'version_faults', { ...S, at: 'step', cwd: f.work, files: [f.file(n)] });
const asAgent = async (uri) => { const r = await request(`${f.d.api}/api/read?uri=${encodeURIComponent(uri)}`, { headers: bearer(chat.token) }); assert.equal(r.status, 200, r.text); return r.json; };
before(async () => {
  f = await madeFilm('keep-out-cut', { parts: ['Opening', 'Market'] }); chat = await f.chat(); await f.look();
  const r = await tool(f.d, chat.token, 'propose', { project: P, range_facts: [out(CLIPS.gull, 0, LONG, 'never', 'somebody is asleep in it'), out(CLIPS.net, 2, 5, 'ask first', 'a letter one can read')] }); assert.equal(r.status, 201, r.text);
});
after(async () => { await f?.d.stop(); });

test('a chat that begins is told how much there is of it and where each of them stands', async () => {
  const words = await f.hear(chat.token, 'session_brief', S); assert.match(words, new RegExp(`1 clip is never to be used and is not offered\\. The person is to be asked before some seconds of 1 clip are used\\. Which ones, and why: cut0://facts/${P}\\?kind=keep_out`));
  const brief = (await tool(f.d, chat.token, 'brief', { project: P })).json; assert.deepEqual([brief.keep_out.never, brief.keep_out.ask_first, brief.keep_out.all], [{ clips: 1, in_part: 0 }, { clips: 0, in_part: 1 }, `cut0://facts/${P}?kind=keep_out`]);
  const listed = await asAgent(`cut0://facts/${P}?kind=keep_out`); for (const id of [CLIPS.gull, CLIPS.net]) assert.ok(JSON.stringify(listed).includes(id)); assert.match(JSON.stringify(listed), /somebody is asleep in it/);
});

test('a version that has it is told of it: never with each one until it is gone, ask first once, and nothing of other seconds', async () => {
  await f.save('opening-v1', f.cut(['boat', 2, 4], ['gull', 11, 13], ['net', 1, 3], ['gull', 1, 2])); const text = await step('opening-v1'); const line = (t, what) => t.split('\n').find((l) => what.test(l)); const [NEVER, ASK] = [/Never to be used in this film/, /Only to be used once the person was asked/];
  assert.match(line(text, NEVER) ?? '', new RegExp(`^- Never to be used in this film, and it is in it: ${CLIPS.gull} \\("somebody is asleep in it"\\), in shot 2 \\(0:02\\.0\\) and shot 4 \\(0:06\\.0\\)\\.$`), text);
  assert.match(line(text, ASK) ?? '', new RegExp(`^- Only to be used once the person was asked: ${CLIPS.net} at 2 to 5 s \\("a letter one can read"\\), in shot 3 \\(0:04\\.0\\)\\.$`), text);
  await f.save('opening-v2', f.cut(['boat', 2, 5], ['gull', 11, 13], ['net', 1, 3]), { from: 'opening-v1' }); const next = await step('opening-v2'); assert.match(line(next, NEVER) ?? '', /in shot 2 \(0:03\.0\)\.$/, next); assert.equal(line(next, ASK), undefined, 'that was said of the version before it');
  await f.save('market-v1', f.cut(['boat', 2, 4], ['net', 6, 8])); const other = await step('market-v1'); assert.deepEqual([line(other, NEVER), line(other, ASK)], [undefined, undefined], 'other seconds of that clip may be used');
});

test('a cut made from lists and a finished film say where they have it, and go out all the same', () => {
  const root = tmpDir('keep-out-kit'); const film = path.join(root, 'film'); const data = path.join(root, 'data'); fs.mkdirSync(data); const a = 'a0000000000000001';
  const file = path.join(root, 'film-a.mp4'); execFileSync('ffmpeg', ['-nostdin', '-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=s=320x180:r=24:d=5', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', file]);
  initFilmKit(film, { title: 'Made up', project: 'made', fps: '24', parts: ['Opening'] }); const store = openStore(path.join(data, 'cut0.db'));
  try {
    store.createProject(DAEMON, { id: 'made', title: 'Made up' }); store.recordAsset(extractorActor('probe', 'made', 'test'), 'made', { id: a, path: file, type: 'video', probe: { duration: 5, width: 320, height: 180, rate: '24' } });
    for (const x of [out(a, 1.5, 3, 'never', 'a name one can read', 5), out(a, 0, 2, 'ask first', 'they did not know of it', 5)]) store.addRangeFact({ actor: 'chat-1', type: 'agent' }, 'made', x);
    fs.writeFileSync(path.join(film, 'film/v1/OPENING.tsv'), `${[EDIT_TABLE_COLUMNS, EDIT_TABLE_COLUMNS.map((c) => ({ kind: 'pic', row: '1', media: 'film-a.mp4', file, src_in: 1, src_out: 2, rec_in: 0, rec_out: 24, lane: 0, framing: 'fill', scale: 100, speed: 100, trans_out: 'cut', role: 'video' })[c] ?? '')].map((r) => r.join('\t')).join('\n')}\n`);
    const kit = (...args) => execFileSync(process.execPath, [path.join(import.meta.dirname, '../bin/cut0.mjs'), 'kit', ...args, '--data', data, '--keys', path.join(root, 'keys'), '--project', 'made'], { encoding: 'utf8' });
    const says = /Never to be used: film-a\.mp4 at 1\.5 to 3 s \(a name one can read\), seen at 0:00\S*\. Ask the person before it is used: film-a\.mp4 at 0 to 2 s \(they did not know of it\), seen at 0:00/;
    const sent = kit('send', film, '--name', 'cut-1', '--told', 'One street, held.'); assert.match(sent, says); assert.match(sent, /^Built /); assert.match(sent, /marked as sent/);
    const clips = kit('clips', root); assert.match(clips.split('\n')[0], /^Some seconds of 1 clip are never to be used and are not offered\. The person is to be asked before some seconds of 1 clip are used\./);
    // A film made elsewhere, by what it plays.
    const whole = path.join(film, 'renders', 'lake-v1.mp4'); fs.mkdirSync(path.dirname(whole), { recursive: true }); fs.copyFileSync(file, whole); const pieces = path.join(root, 'used.tsv'); fs.writeFileSync(pieces, 'file\tfrom\tto\tfilm_from\tfilm_to\nfilm-a.mp4\t3.2\t4\t0\t0.8\nfilm-a.mp4\t2\t3\t0.8\t1.8\n');
    const used = kit('used', film, '--name', 'lake-v1', '--file', whole, '--list', pieces); assert.match(used, /^Never to be used: film-a\.mp4 at 1\.5 to 3 s \(a name one can read\), seen at 0:00\.8\.$/m); assert.ok(!/Ask the person before it is used/.test(used), used);
  } finally { store.close(); }
});
