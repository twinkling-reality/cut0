// The clocks of two cameras from files on the disk, the whole way: pictures and sound made here, read in as a
// folder, measured by cut0 itself, and asked of it as an agent asks. And a clip that is there in two files.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import test, { after } from 'node:test';
import { boardGet, mint, ownerPost, startTestDaemon, tmpDir, tool, waitFor } from './helpers.mjs';
import { day } from '../src/local-time.mjs';
import { contentId } from '../src/media.mjs';
import { extractorActor } from '../src/store.mjs';
import { record, remake, write } from './copy-made.mjs';
import { heardBy, place, RATE } from './two-cameras-made.mjs';

let d; let token;
const dir = tmpDir('same-moment-files');
const read = async (uri) => { const r = await tool(d, token, 'read', { uri }); assert.equal(r.status, 200, r.text); return { ...r.json, text: r.text }; };
// Each test alone: its own cut0 with nothing in it.
const started = [];
const start = async (name) => { d = await startTestDaemon(name, { dataDir: path.join(dir, name) }); started.push(d); token = await mint(d, 'cutter', ['read', 'propose']); };
after(async () => { for (const x of started) await x.stop(); });

// A sound file of 16 bits, as it stands in a WAV.
function wav(file, x) {
  const b = Buffer.alloc(44 + x.length * 2);
  b.write('RIFF', 0); b.writeUInt32LE(36 + x.length * 2, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22);
  b.writeUInt32LE(RATE, 24); b.writeUInt32LE(RATE * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(x.length * 2, 40);
  x.forEach((v, i) => b.writeInt16LE(Math.round(Math.max(-1, Math.min(1, v)) * 32767), 44 + i * 2));
  fs.writeFileSync(file, b);
}

// One camera writes into its files when a clip began, in the time of the place as if it were UTC. The other
// writes no time at all: there is only when each file was last written, which is when its clip ended.
test('files of two cameras whose times do not mean the same: the clock is put right and the pairs fit', { timeout: 600000 }, async () => {
  const footage = path.join(dir, 'footage');
  fs.mkdirSync(footage, { recursive: true });
  const at = Date.parse('2026-05-04T09:00:00Z'); const AHEAD = 2.5 * 3600 + 47;
  let n = 0;
  const film = (name, colour, sound, args) => {
    const heard = path.join(dir, `${n += 1}.wav`); const file = path.join(footage, name);
    wav(heard, sound);
    execFileSync('ffmpeg', ['-nostdin', '-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', `color=${colour}:s=160x90:r=25:d=${sound.length / RATE}`, '-i', heard, ...args, file]);
    return file;
  };
  for (const m of [0, 1, 2]) {
    const scene = place(18, 700 + m, {}); const begins = at + m * 600e3; const lasts = [13, 9, 11.5][m];
    film(`clip-${m}.mov`, ['red', 'blue', 'green'][m], heardBy(scene, { seconds: 16, at: 2, mic: 'phone', hum: 0.01, seed: m + 1 }), ['-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-metadata', `creation_time=${new Date(begins + AHEAD * 1000).toISOString()}`]);
    const card = film(`CARD000${m}.MPG`, ['gray', 'white', 'olive'][m], heardBy(scene, { from: 2 + m, seconds: lasts, at: 5, mic: 'pocket', hum: 0.01, seed: m + 11 }), ['-c:v', 'mpeg2video', '-c:a', 'mp2', '-ar', '48000', '-b:a', '192k']);
    const ended = (begins + (2 + m + lasts) * 1000) / 1000;
    fs.utimesSync(card, ended, ended);
  }
  await start('same-moment-files');
  assert.equal((await tool(d, d.leadToken, 'ingest', { project: 'film', folder: footage })).status, 200);
  await waitFor(() => d.store.listAssets('film').length === 6);
  await d.ingest.idle();
  const r = await read('cut0://footage/film?view=takes');
  const card = r.clocks.cameras.find((c) => /^mpeg2video/.test(c.camera));
  assert.deepEqual([card.state, card.writes, card.times, card.pairs_agree], ['set', 'the end of a clip', 'when its files were written', 3], r.clocks.line);
  assert.ok(Math.abs(card.settings[0].add_s - AHEAD) < 1.5, JSON.stringify(card));
  const heard = r.pairs.filter((p) => p.told_by === 'sound');
  assert.equal(heard.length, 3, r.line);
  const from = heard.map((p) => Math.abs(p.offset_s)).sort();
  assert.ok(from.every((s, i) => Math.abs(s - 2 - i) < 0.25), JSON.stringify(from));
  // Nobody filmed on the day a file was written until that is borne out, and then too it is told as no day of the clip.
  const clip = d.store.listAssets('film').find((a) => a.codec === 'mpeg2video');
  assert.deepEqual(d.store.listObservations({ project: 'film', asset: clip.id, name: 'meta.taken' }), []);
});

test('in the film is every file of a clip: the film plays a copy with another name, container and folder', { timeout: 600000 }, async () => {
  const first = await write(path.join(dir, 'made', 'first.mp4'), record({ scene: 3, take: 31, seconds: 8 }));
  fs.mkdirSync(path.join(dir, 'card')); fs.mkdirSync(path.join(dir, 'cut'));
  const original = await remake(first, path.join(dir, 'card', 'CARD0042.MPG'), ['-r', '30000/1001', '-c:v', 'mpeg2video', '-flags', '+ildct+ilme', '-q:v', '3', '-c:a', 'ac3', '-ar', '48000', '-b:a', '256k']);
  const copy = await remake(original, path.join(dir, 'cut', 'the kite goes up.mov'), ['-vf', 'yadif,scale=256:144', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '24', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '128k']);
  await start('same-moment-copy');
  for (const folder of ['card', 'cut']) {
    const before = d.store.listAssets('film').length;
    assert.equal((await tool(d, d.leadToken, 'ingest', { project: 'film', folder: path.join(dir, folder) })).status, 200);
    await waitFor(() => d.store.listAssets('film').length === before + 1);
    await d.ingest.idle();
  }
  const [a, b] = [(await contentId(original)).id, (await contentId(copy)).id];
  const run = (name, items) => d.store.observe(d.store.startRun(extractorActor(name, name, '9'), 'film', { asset: a, params: {} }), items);
  run('sound', [{ name: 'sound.windows', value: { windows: Array.from({ length: 15 }, (_, i) => ({ t: i / 2, d: 1, speech: i < 7 ? 0.9 : 0, top: [[i < 7 ? 'speech' : 'laughter', 0.9]] })) } }]);
  run('speech', [{ name: 'speech.text', class: 'P', about: { asset: a, in: 1, out: 3.5 }, value: { text: 'up it goes', words: [[1, 2, 'up'], [2, 3, 'it'], [3, 3.5, 'goes']] } }]);
  const laugh = async () => { const r = await read('cut0://footage/film?view=laughs&folder=card'); assert.deepEqual(r.laughs.map((l) => l.asset), [a], r.text); return [r.laughs[0].in_film, r.in_film_means]; };
  assert.deepEqual(await laugh(), [false, { parts: 0, versions: [], line: 'The film plays nothing yet, so no clip is in it.' }]);

  assert.equal((await ownerPost(d, 'scene', { project: 'film', action: 'add', name: 'Opening' })).status, 201);
  const scene = (await boardGet(d, '/api/board/story?project=film')).json.film.children[0].id;
  const offer = async (asset) => { const p = await tool(d, token, 'propose', { project: 'film', branches: [{ scene, label: `of ${asset}`, rationale: 'a try, for the light', ranges: [{ asset, in: 0, out: 3 }] }] }); assert.equal(p.status, 201, p.text); return p.json.records.branches[0]; };
  const version = await offer(b);
  const [not, means] = await laugh();
  assert.equal(not, false);
  assert.match(means.line, new RegExp(`^The film plays nothing yet, so no clip is in it\\. 1 version is not picked \\(${version} from ${day(means.not_picked.newest.at)}\\): a clip only that one uses is not counted`));
  assert.equal((await ownerPost(d, 'story_pick', { project: 'film', choice: `versions:${scene}`, option: version })).status, 201);
  const [is, now] = await laugh();
  const links = () => [...[a, b].map((id) => d.store.listObservations({ project: 'film', asset: id, name: 'copy.of', full: true })[0]?.value ?? null), d.store.db.prepare("SELECT ref, kind, status, note FROM jobs WHERE kind IN ('twin', 'motion', 'loudness')").all()];
  assert.equal(is, true, `the film plays the copy: ${is ? '' : JSON.stringify(links())}`);
  assert.deepEqual([now.parts, now.versions, now.newest.version, now.not_picked], [1, [version], version, undefined]);
  assert.match(now.line, new RegExp(`^In the film means in what its 1 part plays now, the newest of it ${version} from ${day(now.newest.at)}\\.$`));
  // A version that came later and is not picked is told, for what only it uses is not in the film.
  const later = await offer(d.store.listAssets('film')[0].id);
  assert.deepEqual((await laugh())[1].not_picked.newest.version, later);
});
