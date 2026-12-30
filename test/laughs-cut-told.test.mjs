// A laugh or an answer that a cut loses, where an agent sees its cut before it sends it: as a version is saved, in the list of
// problems, and in `cut0 kit voices` and `cut0 kit preview`. The sounds of the clips are made up (laughs-cut-made.mjs).
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { DAEMON, extractorActor, openStore } from '../src/store.mjs';
import { initFilmKit } from '../src/kit/init.mjs';
import { boardGet, waitFor } from './helpers.mjs';
import { listOf, runKit } from './kit-film.mjs';
import { clipOfEvents } from './laughs-cut-made.mjs';
import { CLIPS, P, madeFilm } from './loop-made.mjs';
import { saver, wide } from './edit-lists-made.mjs';
import { tempDir } from './temp-folder.mjs';

const JOKE = clipOfEvents([{ kind: 'line', from: 2, to: 3.5, by: 'speaker-1' }, { kind: 'laugh', from: 3.6, to: 5.75 }], { seed: 3 });
const hears = (store, project, asset, { voice = true } = {}) => {
  store.observe(store.startRun(extractorActor('sound', 'made', 'test'), project, { asset }), [{ name: 'sound.windows', about: { asset }, value: { windows: JOKE.windows } }]); if (!voice) return; const run = store.startRun(extractorActor('speech', 'made', 'test'), project, { asset });
  store.observe(run, [{ name: 'speech.text', class: 'P', about: { asset, in: '2', out: '3.5' }, value: { text: 'we left it at home', times: 'sound', speaker: 'speaker-1', words: [[2, 2.6, 'we'], [2.6, 3, 'left it'], [3, 3.5, 'at home']] } }, { name: 'speech.voice', class: 'P', about: { asset }, value: { stretches: JOKE.voice } }]);
};
let f; let chat; const S = { session: 'aaaaaaaa-1' };
before(async () => { f = await madeFilm('laughs-cut', { parts: ['Opening', 'Market'] }); chat = await f.chat(); await f.look(); await f.hear(chat.token, 'session_brief', S); hears(f.d.store, P, CLIPS.boat); });
after(async () => { await f?.d.stop(); });
const sound = (a, b) => ({ sound_in: a, sound_out: b });

test('it is told as the version is saved, once, and stands in the list of problems as nothing that has to be mended', async () => {
  const step = (n) => f.hear(chat.token, 'version_faults', { ...S, at: 'step', cwd: f.work, files: [f.file(n)] });
  const b = await f.save('opening-v1', f.cut(['boat', 1.6, 3.6, sound(1.6, 3.6)], ['gull', 1, 4, sound(1, 4)])); const said = await step('opening-v1');
  assert.match(said, /Cut off while they laugh or before an answer, to look at and no fault if it is meant: shot 1 \(0:02(?:\.0)?\) ends while they still laugh: it dies down at (?:5\.5|6) s of the clip, 2(?:\.4|\.\d)? s later, to about half a second\./, 'the words and the voice are not shared: the sounds alone say it'); assert.equal(await step('opening-v1'), '');
  for (const name of ['share.speech', 'share.private']) f.d.store.ownerSetting({ project: P, name, value: true });
  const { problems } = await f.board(`/api/board/problems?project=${P}&version=${b}`).catch(() => ({ problems: null })); const list = problems ?? (await f.ask(chat.token, 'read', { uri: `cut0://problems/${P}/${b}` })).problems;
  assert.deepEqual(list.filter((x) => x.check === 'laugh_cut').map((x) => [x.blocking, x.at_s, x.says, x.clips]), [[false, 2, 'Shot 1 ends while they still laugh: it dies down at 5.8 s of the clip, 2.2 s later. Where that is meant it is no fault.', [CLIPS.boat]]]);
  const c = await f.save('market-v1', f.cut(['boat', 1.6, 6, sound(1.6, 6)], ['gull', 1, 4, sound(1, 4)])); assert.doesNotMatch(await step('market-v1'), /laugh/); assert.ok(c);
  assert.ok((await boardGet(f.d, `/api/board/continuity?project=${P}&version=${b}`)).status < 300);
});

test('a split that lets the laugh go on under the next picture says nothing', async () => {
  const b = await f.save('market-v2', f.cut(['boat', 1.6, 3.6, sound(1.6, 5.9)], ['gull', 1, 4, sound(3.3, 4)])); const { problems } = await f.ask(chat.token, 'read', { uri: `cut0://problems/${P}/${b}` }); assert.deepEqual(problems.filter((x) => x.check === 'laugh_cut'), []);
});

test('of an edit list it is said too, and not where a rendered voice lies over the cut', async () => {
  const g = await madeFilm('laughs-cut-list', { parts: ['Opening'] });
  try {
    const lane = await g.chat(); hears(g.d.store, P, CLIPS.boat); const save = saver(g.work); const list = wide([['boat.mov', 1.6, 3.6, 'the boat'], ['gull.mov', 1, 4, 'the gull']]); const voice = wide([['render/s4-voice-v1.wav', 0, 5]]).trimEnd().split('\n').at(-1);
    const of = async (n, text) => {
      save(`${n}/OPENING.tsv`, text); const v = await waitFor(async () => { await g.look(); return g.d.workFolders.status().versions.find((x) => x.file.startsWith(`${n}/`) && x.branch); });
      return (await g.ask(lane.token, 'read', { uri: `cut0://problems/${P}/${v.branch}` })).problems.filter((x) => x.check === 'laugh_cut').map((x) => x.at_s);
    };
    assert.deepEqual(await of('film-v1', list), [2]); assert.deepEqual(await of('film-v2', `${list}${voice}`), []);
  } finally { await g.d.stop(); }
});

test('cut0 kit voices and kit preview say it of the lists as they stand, and no more once the laugh is let end', (t) => {
  const root = fs.realpathSync(tempDir('cut0-laughs-kit-')); const [dir, data] = [path.join(root, 'Film'), path.join(root, 'data')]; fs.mkdirSync(data); initFilmKit(dir, { title: 'Film', project: 'kit', fps: '24', parts: ['One'], width: 320, height: 180 });
  const ids = { talk: 'a0000000000000001', other: 'a0000000000000002' }; for (const n of Object.keys(ids)) execFileSync('ffmpeg', ['-nostdin', '-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=red:s=320x180:r=24:d=8', '-f', 'lavfi', '-i', 'sine=f=500:r=48000:d=8', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-shortest', path.join(dir, `${n}.mp4`)]);
  const store = openStore(path.join(data, 'cut0.db')); try { store.createProject(DAEMON, { id: 'kit', title: 'Film' }); for (const [n, id] of Object.entries(ids)) store.recordAsset(extractorActor('probe', 'made', 'test'), 'kit', { id, path: path.join(dir, `${n}.mp4`), type: 'video', probe: { duration: 8, width: 320, height: 180, rate: '24', fps: 24, audio: 'aac' } }); hears(store, 'kit', ids.talk); for (const name of ['share.speech', 'share.private']) store.ownerSetting({ project: 'kit', name, value: true }); } finally { store.close(); }
  const kit = (cmd) => { const r = runKit([cmd, dir, '--project', 'kit', '--data', data, '--keys', path.join(root, 'keys')]); assert.equal(r.code, 0, `${r.err}\n${r.out}`); return r.out; }; const pic = (row, n, src_in, from, to, more = {}) => ({ kind: 'pic', row, file: `${n}.mp4`, src_in, src_out: src_in + (to - from) / 24, rec_in: from, rec_out: to, lane: 0, ...more }); const cut = (rows) => fs.writeFileSync(path.join(dir, 'film/v1/ONE.tsv'), listOf(rows));
  const told = /To look at, and no fault where it is meant: One, 0:02, talk\.mp4 ends while they still laugh: it dies down at 5\.8 s of the clip, 2\.3 s later\./;
  cut([pic('V1', 'talk', 1.5, 0, 48), pic('V2', 'other', 0, 48, 96)]); assert.match(kit('voices'), told); assert.match(kit('preview'), told);
  // The same picture cut, with the sound of it laid on under the next one.
  cut([pic('V1', 'talk', 1.5, 0, 48, { level_db: 'mute' }), pic('V2', 'other', 0, 48, 120, { level_db: 'mute' }), { ...pic('A1', 'talk', 1.5, 0, 106), kind: 'snd', lane: -1 }]); assert.doesNotMatch(kit('voices'), /laugh/);
  // A song and an effect over it are no reason to be quiet, a made voice of which nobody knows what is in it is.
  const loud = (role, file) => ({ kind: 'snd', row: 'S1', role, file, src_in: 0, src_out: 4, rec_in: 0, rec_out: 96, lane: -1 }); for (const n of ['tune', 'whoosh', 'voice-v1']) execFileSync('ffmpeg', ['-nostdin', '-v', 'error', '-y', '-f', 'lavfi', '-i', 'sine=f=300:r=48000:d=5', path.join(dir, `${n}.wav`)]); const hard = [pic('V1', 'talk', 1.5, 0, 48), pic('V2', 'other', 0, 48, 96)];
  cut([...hard, loud('music', 'tune.wav'), { ...loud('effects', 'whoosh.wav'), row: 'S2', lane: -2 }]); assert.match(kit('voices'), told); cut([...hard, loud('dialogue', 'voice-v1.wav')]); assert.doesNotMatch(kit('voices'), /laugh/);
  cut([pic('V1', 'talk', 1.5, 0, 104), pic('V2', 'other', 0, 104, 150)]); assert.doesNotMatch(kit('voices'), /laugh/); t.diagnostic('two ways to mend it');
});
