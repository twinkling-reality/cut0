// A made-up film whose cut is known, for the measure of what fits (scripts/fits-eval.mjs): scenes filmed one after the other
// over some days, a cut that goes through them mostly in that order, a song, and every road by which a shot could be told of
// though it is hidden: an older cut, versions, notes, keeps, claims, agents' facts, the reasons in the lists, a plan that names the
// clip. Every text in it, every name of a file, a part and a cut has a marked word in it that no other text has. Nothing is filmed.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DAEMON, OWNER, agentActor, extractorActor, openStore } from '../src/store.mjs';
import { EDIT_TABLE_COLUMNS } from '../src/edit-table.mjs';
import { upsertVisualEmbeddings } from '../src/visual-search.mjs';
import { saveProjectFormat } from '../src/work-folders/project-format.mjs';
import { rng } from './helpers.mjs';

export const PROJECT = 'film';
export const FPS = 25;
export const SECRET = /qzx\d*/i;
const DIM = 32;
const PLACES = ['harbour', 'forest', 'market', 'bridge', 'kitchen', 'beach', 'tunnel', 'garden', 'station', 'meadow', 'rooftop', 'canyon'];
const DOES = ['walks along', 'sits by', 'runs past', 'looks over', 'points at', 'dances near'];
const r3 = (x) => Math.round(x * 1000) / 1000;

// scenes, each (clips a scene), shots (of the cut). stray: how many of 10 shots come from a scene that is not the one the cut is in.
// Gives { data, root, clips, song, shots, names, newest, said, key }: the data folder and the film's folder, its clips, the shots of the
// newest cut in their order, and in said the marked words of all that was said of shots and not measured of clips.
export function makeFitsFilm(dir, { scenes = 12, each = 12, shots = 60, parts = 4, stray = 1.5, seed = 5, key = crypto.randomBytes(32) } = {}) {
  const r = rng(seed); let words = 0; const said = []; const w = (s = '') => `${s}${s ? ' ' : ''}qzx${String(++words).padStart(5, '0')}`; const tell = (s) => { const x = w(s); said.push(x.slice(-8)); return x; }; const f = () => `QZX${String(++words).padStart(5, '0')}`;
  const data = path.join(dir, 'data'); const root = path.join(dir, `folder ${f()}`);
  fs.mkdirSync(data, { recursive: true, mode: 0o700 }); fs.mkdirSync(root, { recursive: true });
  const store = openStore(path.join(data, 'cut0.db'), { key });
  store.createProject(DAEMON, { id: PROJECT, title: w('Our days') });
  const E = (n) => extractorActor(n, 'made up', '1');
  const observe = (n, asset, items) => store.observe(store.startRun(E(n), PROJECT, { ...(asset ? { asset } : {}) }), items);
  const clips = [];
  store.atomic(() => {
    for (let s = 0; s < scenes; s++) {
      const centre = Array.from({ length: DIM }, () => r.next() - 0.5); const day = Date.parse('2026-05-03T08:00:00Z') + Math.floor(s / 3) * 86400e3 + (s % 3) * 4 * 3600e3;
      for (let k = 0; k < each; k++) {
        const id = `a${crypto.createHash('sha256').update(`fits-made-${seed}-${s}-${k}`).digest('hex').slice(0, 16)}`; const dur = r3(6 + r.next() * 14);
        // Some clips stand in a Final Cut library too, and a few are known from there alone.
        const inFcp = `fcp://library/${f()}/asset/V${s * each + k}`; const file = k === 1 && s % 3 === 0 ? inFcp : path.join(root, 'clips', `${f()}.MOV`); const does = r.pick(DOES); const place = PLACES[s % PLACES.length];
        clips.push({ id, dur, scene: s, k, file, place });
        const range = { asset: id, in: '0', out: String(dur) };
        store.recordAsset(E('probe'), PROJECT, { id, path: file, type: 'video', probe: { type: 'video', duration: dur, width: 1920, height: 1080, fps: FPS, rate: String(FPS), audio: 'aac' } });
        if (k % 4 === 2) store.recordAsset(E('fcp'), PROJECT, { id, path: inFcp, type: 'video', probe: { type: 'video', duration: dur, width: 1920, height: 1080, fps: FPS, rate: String(FPS), audio: 'aac' } });
        observe('meta', id, [{ name: 'meta.taken', about: { asset: id }, value: { time: new Date(day + k * 100e3).toISOString().replace('Z', '+02:00'), day: null } }]);
        observe('vision', id, [{ name: 'vision.frames', about: { asset: id }, value: { frames: Array.from({ length: Math.ceil(dur) }, (_, t) => ({ t, labels: [['outdoor', 0.9], [place, 0.8]], people: k % 3 ? 1 : 0, faces: 0, aesthetics: r3(r.next()), utility: false, moves: [(k % 2 ? 1 : -1) * 0.1, 0], grow: 0 })) } }]);
        observe('motion', id, [{ name: 'motion.ydif', about: { asset: id }, value: { times: Array.from({ length: Math.floor(dur * 2) }, (_, t) => t / 2), values: Array.from({ length: Math.floor(dur * 2) }, () => r3(1 + r.next() * 5)) } }]);
        observe('sound', id, [{ name: 'sound.windows', about: { asset: id }, value: { windows: Array.from({ length: Math.floor(dur) }, (_, t) => ({ t, d: 1, speech: 0.01, top: [['wind', 0.8]] })) } }]);
        observe('vlm', id, [{ name: 'vlm.shot', about: range, value: { shot_description: w(`Somebody ${does} the ${place}.`), action: 'moving', framing: k % 2 ? 'wide' : 'medium', camera_motion: 'static', place_setting: w(place), backend: 'local' }, text: place }]);
        upsertVisualEmbeddings(store, PROJECT, id, Array.from({ length: Math.ceil(dur / 2) }, (_, t) => { const v = centre.map((x) => x + (r.next() - 0.5) * 0.5); const n = Math.hypot(...v); return { t: t * 2, vec: v.map((x) => x / n) }; }), { dim: DIM });
      }
    }
  });
  const song = `a${crypto.createHash('sha256').update(`fits-song-${seed}`).digest('hex').slice(0, 16)}`; const songFile = path.join(root, 'music', `${f()}.wav`);
  store.recordAsset(E('probe'), PROJECT, { id: song, path: songFile, type: 'audio', probe: { type: 'audio', duration: 600, audio: 'pcm_s16le' } });
  const beats = Array.from({ length: 1200 }, (_, k) => k * 0.5); observe('music', song, [{ name: 'music.beats', about: { asset: song }, value: { beats, downbeats: beats.filter((_, k) => k % 4 === 0), meter: 4 } }, { name: 'music.tempo', about: { asset: song }, value: { bpm: 120, confidence: 0.9 } }]);

  // The cut: through the scenes in the order they were filmed, each clip once.
  const used = new Set(); const list = []; const names = Array.from({ length: parts }, () => `Part ${w()}`);
  const take = (s) => { const own = clips.filter((c) => c.scene === s && !used.has(c.id)); const c = own.length ? own[Math.floor(r.next() * Math.min(3, own.length))] : r.pick(clips.filter((x) => !used.has(x.id))); used.add(c.id); return c; };
  for (let i = 0; i < shots; i++) {
    const s = Math.floor((i / shots) * scenes); const c = take(r.chance(stray / 10) ? r.int(scenes) : s);
    const frames = 25 + r.int(75); const from = r3(r.next() * (c.dur - frames / FPS));
    list.push({ n: i + 1, clip: c, in: from, out: r3(from + frames / FPS), frames, part: Math.floor((i / shots) * parts), reason: tell('because it') });
  }
  saveProjectFormat(store, DAEMON, PROJECT, { project_root: root, manifest: { path: 'film/FILM.tsv' }, parts_dir: 'film', sent_dir: 'film/sent', last_sent_file: 'film/LAST-SENT.txt', previews_dir: 'renders', fps: String(FPS) });
  const row = (cells) => EDIT_TABLE_COLUMNS.map((c) => cells[c] ?? '').join('\t');
  const send = (name, those) => {
    const manifest = ['part\tfile\tframes\tstarts']; let starts = 0; const kit = [];
    for (const [p, part] of names.entries()) {
      let at = 0; const own = those.filter((s) => s.part === p); const rows = [`# ${tell('this part is so because')}`, EDIT_TABLE_COLUMNS.join('\t')]; const long = own.reduce((n, s) => n + s.frames, 0);
      for (const s of own) { rows.push(row({ kind: 'pic', row: `V${s.n}`, media: path.basename(s.clip.file), file: s.clip.file.startsWith('fcp:') ? s.clip.file : path.relative(root, s.clip.file), src_in: s.in, src_out: s.out, rec_in: at, rec_out: at + s.frames, lane: 0, speed: 100, note: s.reason })); if (s.n % 11 === 0) rows.push(row({ kind: 'pic', row: `B${s.n}`, media: path.basename(s.clip.file), file: s.clip.file.startsWith('fcp:') ? s.clip.file : path.relative(root, s.clip.file), src_in: s.in, src_out: s.out, rec_in: at, rec_out: at + s.frames, lane: -1, speed: 100, note: tell('its blur around it') })); if (s.n % 7 === 0) rows.push(row({ kind: 'snd', row: `A${s.n}`, media: path.basename(s.clip.file), file: s.clip.file.startsWith('fcp:') ? s.clip.file : path.relative(root, s.clip.file), src_in: s.in, src_out: s.out, rec_in: at, rec_out: at + s.frames, lane: 1, role: 'dialogue', note: tell('its sound') })); at += s.frames; }
      rows.push(row({ kind: 'snd', row: 'M1', media: path.basename(songFile), file: path.relative(root, songFile), src_in: starts / FPS, src_out: (starts + long) / FPS, rec_in: 0, rec_out: long, lane: 2, role: 'music' }));
      for (const d of ['film', `film/sent/${name}`]) { fs.mkdirSync(path.join(root, d), { recursive: true }); fs.writeFileSync(path.join(root, d, `${part}.tsv`), `${rows.join('\n')}\n`); }
      manifest.push([part, '', long, starts].join('\t')); kit.push({ name: part, frames: long, starts }); starts += long;
    }
    fs.writeFileSync(path.join(root, 'film/FILM.tsv'), `${manifest.join('\n')}\n`); fs.writeFileSync(path.join(root, 'film/LAST-SENT.txt'), `${name}\n`);
    fs.writeFileSync(path.join(root, 'film/sent', name, 'SENT.json'), JSON.stringify({ told: tell('now with'), date: `2026-06-0${those.length === list.length ? 2 : 1}T10:00:00Z`, fps: FPS, parts: kit, whys: Object.fromEntries(names.map((n) => [n, tell('it is so because')])) }));
  };
  // The cut before had the same shots but for a few.
  send(`cut ${f()}`, list.filter((s) => s.n % 9)); const newest = `cut ${f()}`; send(newest, list);

  // What was said of its shots, by every road there is.
  const lane = agentActor('editor', { tool: 'made', version: '1' }); let t = 0;
  const owner = (op) => { const b = store.ownerBegin([{ project: PROJECT, ...op }]); return store.ownerFinish({ challenge: b.challenge, events: b.events })[0]; };
  store.addBranch(lane, PROJECT, { scene: names[0], label: tell('first try'), rationale: tell('made up'), ranges: list.filter((s) => s.part === 0).map((s) => ({ asset: s.clip.id, in: s.in, out: s.out })) });
  for (const s of list) {
    if (s.n % 3 === 0) owner({ op: 'precedent', kind: 'note', scope: 'item', origin: `watch:${newest}:${(t + 0.2).toFixed(2)}`, text: tell(`keep ${s.clip.id} here`) });
    if (s.n % 4 === 0) store.addRangeFact(lane, PROJECT, { asset: s.clip.id, from_s: s.in, to_s: s.out, kind: 'action', label: tell('the best one'), note: tell('it is used in the cut') });
    t += s.frames / FPS;
  }
  // A version found in a folder, what Final Cut was read to play, and a record of a kind that nobody knows yet.
  observe('work-folders', null, [{ name: 'work_folder.version', value: { id: 'v1', hash: 'h1', folder: '/none', branch: 'b700001', part: names[0], name: tell('a list'), fps: FPS, shots: list.filter((s) => s.part === 0).map((s) => ({ num: String(s.n), media: s.clip.file, asset: s.clip.id, in: s.in, out: s.out, rec: [0, s.frames] })) } }]);
  observe('fcp', null, [{ name: 'fcp.timeline', value: { name: tell('as it stands there'), clips: list.map((s) => s.clip.id) } }]);
  observe('later', null, [{ name: 'later.habit', value: { line: tell('puts it first'), clips: list.map((s) => s.clip.id) } }]);
  store.setStoryPlan(OWNER, PROJECT, { premise: w('How it went'), parts: names.map((n, p) => ({ part: n, purpose: w('to begin with'), beats: [`${list.find((s) => s.part === p).clip.id} ${tell('opens it')}`] })) });
  store.close();
  return { data, root, clips, song, shots: list, names, newest, words, said, key };
}
