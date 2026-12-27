// The copy of a film that the measure of what fits asks (scripts/fits-eval.mjs) has to know of the footage what the film itself knows,
// or the numbers are of another cut0 than the one somebody uses; and of the cut nothing that tells of the shot that is gone.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { spawn, spawnSync } from 'node:child_process';
import { ROOT, tmpDir } from './helpers.mjs';
import { FPS, PROJECT, SECRET, makeFitsFilm } from './fits-film-made.mjs';
import { cloneData, onlyMeasured } from '../scripts/fits-eval/hide.mjs';
import { WAYS } from '../scripts/fits-eval/ways.mjs';
import { extractorActor, openStore } from '../src/store.mjs';

const dir = tmpDir('fits-eval-copy'); let films = 0; let runs = 0; let codes = 0;
// A film of its own, with more written into its records.
function film(more = () => {}, size = {}) {
  const made = makeFitsFilm(path.join(dir, `film${++films}`), { scenes: 12, each: 5, shots: 30, ...size }); const file = path.join(made.data, 'cut0.db');
  const store = openStore(file, { key: made.key }); more(store, made); store.close();
  return { ...made, file };
}
const put = (store, extractor, asset, items) => store.observe(store.startRun(extractorActor(extractor, 'made up', '1'), PROJECT, { ...(asset ? { asset } : {}) }), items);
// cut0 as it stands, with this fits.mjs or none.
function codeWith(text) {
  const root = path.join(dir, `code${++codes}`); fs.mkdirSync(path.join(root, 'src'), { recursive: true });
  for (const f of fs.readdirSync(path.join(ROOT, 'src'))) if (f !== 'fits.mjs') fs.symlinkSync(path.join(ROOT, 'src', f), path.join(root, 'src', f));
  if (text) fs.writeFileSync(path.join(root, 'src/fits.mjs'), text);
  return root;
}
function run(made, args, code = null) {
  const json = path.join(dir, `out${++runs}.json`); const aside = path.join(dir, `aside${runs}.txt`);
  const r = spawnSync(process.execPath, [path.join(ROOT, 'scripts/fits-eval.mjs'), '--data', made.data, '--json', json, '--aside', aside, '--code', codeWith(code), '--only', 'filmed nearest in time', ...args], { encoding: 'utf8', env: { ...process.env, CUT0_FITS_TMP: dir } });
  assert.doesNotMatch(`${r.stdout}${r.stderr}`, SECRET); assert.ok(!`${r.stdout}${r.stderr}`.includes(dir), 'a folder was named');
  return { ...r, json: fs.existsSync(json) ? JSON.parse(fs.readFileSync(json, 'utf8')) : null };
}

test('all that was measured of a clip is in the copy that is asked, and what a list was read to play is not', () => {
  const MEASURED = ['clip.shots', 'clip.marks', 'clip.words', 'people.numbers', 'speech.text'];
  const made = film((store, { clips, shots, names }) => {
    for (const name of MEASURED) put(store, 'later', clips[3].id, [{ name, about: { asset: clips[3].id }, value: { changes: [] } }]);
    // As cut0 writes it by itself where a list plays a file made of others: which clip, which seconds, which part, which row.
    put(store, 'referenced-media', null, [{ name: 'media.derived_link', about: { asset: clips[3].id }, value: { kind: 'multicam', part: names[0], row: 'V7', frames: shots[6].frames, sources: [{ asset: shots[6].clip.id, in_s: shots[6].in, out_s: shots[6].out }] } }]);
  });
  const base = cloneData(made.file, path.join(dir, 'base.db')); assert.equal(onlyMeasured(base, PROJECT).unknown, 1, 'only the one of a kind that nobody knows');
  const db = new DatabaseSync(base, { readOnly: true }); const left = new Set(db.prepare('SELECT DISTINCT name FROM observations').all().map((r) => r.name)); db.close();
  assert.deepEqual(MEASURED.filter((n) => !left.has(n)), []); assert.ok(!left.has('media.derived_link'), 'it says what plays where');
});

test('a clip that the owner holds back is no answer in the copy that is asked either', () => {
  let held = [];
  const made = film((store, { clips, shots }) => {
    const used = new Set(shots.map((s) => s.clip.id)); held = [...clips.filter((c) => !used.has(c.id)).slice(0, 9).map((c) => c.id), shots[4].clip.id];
    for (const asset of held) store.ownerFinish(store.ownerBegin([{ op: 'hold', asset, hold: true }]));
  });
  const base = cloneData(made.file, path.join(dir, 'held.db')); onlyMeasured(base, PROJECT); const store = openStore(base, { readOnly: true });
  assert.deepEqual(held.filter((id) => store.heldOf(id) !== true), []); assert.equal(store.db.prepare("SELECT count(*) AS n FROM events WHERE kind <> 'hold'").get().n, 0, 'of the log nothing else'); store.close();
  const r = run(made, ['--today']); assert.equal(r.status, 0, r.stdout); assert.equal(r.json.film.clips, made.clips.length - held.length); assert.deepEqual([r.json.film.left.held, r.json.film.left.no_clip, r.json.film.shots], [1, 0, made.shots.length - 1]);
});

// The files of the second half of the clips have the names of the first half, as two cameras write them, in a folder of their own.
function sameNames(made) {
  const files = made.clips.map((c) => c.file).filter((f) => !f.startsWith('fcp:')); const half = files.length >> 1; const db = new DatabaseSync(made.file); const names = [];
  for (let i = half; i < files.length; i++) { const to = path.join(made.root, 'clips 2', path.basename(files[i - half])); names.push([files[i], to]); db.prepare('UPDATE asset_paths SET path = ? WHERE path = ?').run(to, files[i]); }
  // Where the film's folder is stands in no record: it is found by what lies in it.
  db.exec("DELETE FROM observations WHERE name IN ('project.root', 'project.format')"); db.close();
  fs.writeFileSync(path.join(made.root, 'cut0.project.json'), JSON.stringify({ manifest: { path: 'film/FILM.tsv' }, parts_dir: 'film', sent_dir: 'film/sent', last_sent_file: 'film/LAST-SENT.txt', fps: String(FPS) }));
  for (const f of fs.readdirSync(made.root, { recursive: true }).filter((x) => x.endsWith('.tsv'))) { const at = path.join(made.root, f); let text = fs.readFileSync(at, 'utf8'); for (const [was, to] of names) text = text.replaceAll(path.relative(made.root, was), path.relative(made.root, to)).replaceAll(path.basename(was), path.basename(to)); fs.writeFileSync(at, text); }
}

test('where two cameras gave their files the same names and the folder is only found, the other shots stand where they are', () => {
  const made = film(); sameNames(made); const r = run(made, ['--today']);
  assert.equal(r.status, 0, r.stdout); assert.equal(r.json.film.shots, made.shots.length); assert.equal(r.json.film.lost, 0); assert.doesNotMatch(r.stdout, /WERE NOT WHERE THEY ARE/);
});

// Told which shot it is to look away from, it names just that one; elsewhere it finds nothing.
const PEEKS = `
export const KINDS = ['peeking'];
export const createFits = ({ store, filmCut }) => ({ at: async ({ project, hidden }) => {
  if (!hidden) return { fits_well: false, pieces: [] };
  const from = filmCut.reader(project); const shot = filmCut.partsOf(from, project, from.films.find((f) => f.name === from.current)).flatMap((p) => p.shots).find((s) => s.index === hidden);
  return { fits_well: true, pieces: [{ clip: shot.asset, from_s: shot.in, to_s: shot.out, takes: [] }] };
} });`;

test('a leak is seen too where the lists of the film lie in another folder than the film says', () => {
  const made = film(); const moved = path.join(dir, 'moved'); fs.renameSync(made.root, moved);
  const r = run(made, ['--root', moved], PEEKS); assert.equal(r.status, 0, r.stdout);
  const away = r.json.open.ways.find((w) => w.name === 'fits told to look away'); assert.deepEqual([away.failed, away.not_asked, away.of.clip_1.mean], [0, 0, 1]); assert.match(r.stdout, /THAT IS MORE THAN LUCK/);
});

test('where fits broke that is said first, and nothing is called free of leaks that gave no answer', () => {
  const made = film(); const text = (hidden, gone) => `export const KINDS = ['one'];\nexport const createFits = () => { let n = 0; return { at: async ({ hidden }) => { n++; if (${hidden} && hidden) throw new Error('no'); if (${gone} && !hidden) throw new Error('no'); return { fits_well: true, pieces: [] }; } }; };`;
  const away = run(made, [], text('true', 'false')); assert.match(away.stdout, /whether something leaks is not known/); assert.doesNotMatch(away.stdout, /No sign of a leak|GAVE NO ANSWER/);
  const some = run(made, [], text('n % 4 === 1', 'false')); assert.match(some.stdout, /at the \d+ of \d+ places where both gave an answer: \+0\.0/);
  const gone = run(made, [], text('false', 'true')); const { shots } = gone.json.open; assert.ok(gone.stdout.startsWith(`FITS GAVE NO ANSWER at ${shots} of these ${shots} places`), gone.stdout.slice(0, 200)); assert.doesNotMatch(gone.stdout, /No sign of a leak/);
});

test("Final Cut's own entry for a clip whose file is here is that clip and no second one", () => {
  const entry = (k) => `a${String(k).padStart(16, '0')}`; let joined = 0;
  const made = film((store, { clips }) => {
    const E = extractorActor('fcp-library', 'made up', '1'); const own = clips.filter((c) => !c.file.startsWith('fcp:')); joined = own.length;
    own.forEach((c, k) => { store.recordAsset(E, PROJECT, { id: entry(k), path: `fcp://library/x/asset/${k}`, type: 'video', probe: { type: 'video', duration: c.dur, fps: FPS, rate: String(FPS) } }); put(store, 'fcp-library', null, [{ name: 'fcp.file', about: { asset: entry(k) }, value: { asset: c.id, bytes: 1 } }]); });
  });
  // An answer that names the entry names the clip.
  const text = `export const KINDS = ['one'];\nexport const createFits = ({ store }) => ({ at: async () => ({ fits_well: true, pieces: store.db.prepare("SELECT asset FROM asset_paths WHERE path LIKE 'fcp://library/x/%' LIMIT 20").all().map((r) => ({ clip: r.asset, from_s: 0, to_s: 1 })) }) });`;
  const r = run(made, [], text); assert.equal(r.status, 0, r.stdout); assert.ok(joined > 40); assert.equal(r.json.film.clips, made.clips.length); assert.ok(r.json.open.ways.find((w) => w.name === 'fits').of.clip_20.mean > 0);
});

test('a file for the numbers that cannot be written is said before anything is measured, without its name', () => {
  const made = film(); const r = spawnSync(process.execPath, [path.join(ROOT, 'scripts/fits-eval.mjs'), '--data', made.data, '--today', '--aside', path.join(dir, 'QZX none', 'x.txt')], { encoding: 'utf8', env: { ...process.env, CUT0_FITS_TMP: dir } });
  assert.equal(r.status, 1); assert.equal(r.stderr, ''); assert.equal(r.stdout, 'Stopped: NO_PLACE. The folder of the file that --aside or --json names is not there.\n');
});

test('how often it is right without the places it was asked wrongly at is told beside how often with them', () => {
  const made = film(); const text = `export const KINDS = ['one'];\nexport const createFits = () => ({ at: async ({ long_s }) => ({ fits_well: true, pieces: [], place: { at_s: -9, long_s, after: null, before: null } }) });`;
  const r = run(made, [], text); const { shots } = r.json.open; assert.match(r.stdout, new RegExp(`fits: in ${shots} of ${shots} it answered for a place that is not where the shot was .*Without those it has the very clip in the first five - of 100, with them 0\\.0\\.`));
});

test('the same third is held aside after somebody held clips back', () => {
  const sides = (seed, held) => {
    const made = film((store, { clips, shots }) => { const used = new Set(shots.map((s) => s.clip.id)); if (held) for (const c of clips.filter((x) => !used.has(x.id))) store.ownerFinish(store.ownerBegin([{ op: 'hold', asset: c.id, hold: true }])); }, { seed, stray: 4 });
    const { film: f } = run(made, ['--today']).json; return [f.scenes, f.aside, f.aside_scenes, f.seams];
  };
  for (const seed of [5, 6, 7]) assert.deepEqual(sides(seed, true), sides(seed, false));
});

test('that the shot beside a hole can run on counts as an answer of cut0, before the clips it names', () => {
  const ids = [`a${'1'.repeat(16)}`, `a${'2'.repeat(16)}`, `a${'3'.repeat(16)}`]; const clips = new Map(ids.map((id) => [id, { id, dur: 30 }]));
  const place = { hole: 'b900001', long: 2, prev: { clip: ids[0], in: 4, out: 6 }, next: { clip: ids[1], in: 9, out: 12 } };
  const ask = (said) => WAYS['cut0: what could fill the hole']({ clips, same: (id) => id, used: new Set(ids.slice(0, 2)), holes: () => said }, place).map((p) => [p.clip, p.from_s, p.to_s]);
  const says = 'Nothing is seen for 2 s at 0:10, between shot 1 and shot 2';
  assert.deepEqual(ask(`${says}. Shot 1 can run on (its clip has 24 s more); shot 2 can start earlier (9 s before it); ${ids[2]} 10 to 12 s (filmed 3 min after shot 1, not in the film yet).`), [[ids[0], 6, 8], [ids[1], 7, 9], [ids[2], 10, 12]]);
  assert.deepEqual(ask(`${says}.`), []);
});

// A fits that answers by the question alone, so that every place has its own answer; at some places it breaks and at some it finds nothing.
const FITS = `export const KINDS = ['time', 'light'];
export const createFits = ({ store }) => {
  const ids = store.db.prepare("SELECT id FROM assets WHERE type = 'video' ORDER BY id").all().map((r) => r.id);
  const turn = (q) => { let n = 7; for (const c of JSON.stringify(q)) n = (n * 31 + c.charCodeAt(0)) % 100003; return n; };
  const at = async (q) => { const n = turn(q); if (n % 6 === 1) throw new Error('no'); return { fits_well: n % 5 > 0, pieces: n % 7 === 2 ? [] : Array.from({ length: 20 }, (_, i) => ({ clip: ids[(n + i * 5) % ids.length], from_s: (n % 30) / 10, to_s: (n % 30) / 10 + 2 })) }; };
  return { at, seconds: async (q) => { const n = turn(q); if (n % 6 === 1) throw new Error('no'); return { pieces: [{ clip: q.clip, from_s: (n % 30) / 10, to_s: (n % 30) / 10 + 2 }] }; } };
};`;
test('asked in parts side by side it says the same to the last digit as asked by one', () => {
  const made = film(); const of = (parts) => {
    const r = run(made, ['--parts', String(parts), '--kinds', '--only', ''], FITS); assert.equal(r.status, 0, r.stdout + r.stderr);
    const timeless = (v) => (Array.isArray(v) ? v.map(timeless) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).filter(([k, x]) => !['cpu', 'cpu_most'].includes(k) && !(k === 'first' && typeof x === 'number')).map(([k, x]) => [k, timeless(x)])) : v);
    // The columns of the processor's time are the only ones that may differ, in the table and in what is held aside.
    const lines = (text) => text.split('\n').map((l) => l.replace(/\s+\d+\s+\d+((?:\s+(?:[\d.]+|\.)){4})\s*$/, '$1'));
    return { json: timeless(r.json), said: lines(r.stdout), aside: lines(fs.readFileSync(path.join(dir, `aside${runs}.txt`), 'utf8')) };
  };
  const one = of(1); assert.ok(one.json.open.ways.some((w) => w.name.startsWith('fits') && w.failed), 'some break'); assert.ok(one.json.open.ways.length > 5);
  for (const parts of [2, 4, 7]) assert.deepEqual(of(parts), one, String(parts));
});

test('a part that has no room left ends the whole, and it says so; how far it is comes in numbers', () => {
  const made = film(); const full = "export const KINDS = []; export function createFits() { const all = []; for (;;) all.push(new Array(1e5).fill(all.length)); }";
  const r = run(made, ['--memory', '200'], full); assert.equal(r.status, 1); assert.match(r.stdout, /Stopped: NO_MEMORY at ask/); assert.equal(r.json, null);
  const told = spawnSync(process.execPath, [path.join(ROOT, 'scripts/fits-eval.mjs'), '--data', made.data, '--today', '--parts', '2'], { encoding: 'utf8', env: { ...process.env, CUT0_FITS_SAY_MS: '20' } });
  const lines = told.stderr.trim().split('\n'); for (const l of lines) assert.match(l, /^(reading the film|\d+ of 30 places asked), \d+ s$/); assert.match(lines.at(-1), /places asked/);
});

test('killed while it asks, it stops asking at the next question and the copy of the film is gone', async () => {
  // Every question keeps the processor for a fifth of a second and lets nothing else in: all of them would take a minute.
  const busy = "export const KINDS = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'];\nexport const createFits = () => ({ at: async () => { const t = Date.now(); while (Date.now() - t < 200); return { fits_well: true, pieces: [] }; } });";
  const made = film(); const tmp = path.join(dir, 'killed'); fs.mkdirSync(tmp); let told = '';
  const p = spawn(process.execPath, [path.join(ROOT, 'scripts/fits-eval.mjs'), '--data', made.data, '--parts', '1', '--kinds', '--no-hidden', '--only', '', '--code', codeWith(busy)], { stdio: ['ignore', 'ignore', 'pipe'], env: { ...process.env, CUT0_FITS_TMP: tmp, CUT0_FITS_SAY_MS: '50' } });
  p.stderr.on('data', (d) => { told += d; }); const ended = new Promise((ok) => { p.on('close', ok); });
  const until = async (ok, ms) => { for (const t = Date.now(); Date.now() - t < ms && !ok();) await new Promise((r) => { setTimeout(r, 20); }); return ok(); };
  assert.ok(await until(() => /\d+ of 30 places asked/.test(told), 60e3)); const [reader] = spawnSync('pgrep', ['-P', String(p.pid)], { encoding: 'utf8' }).stdout.trim().split('\n').map(Number); assert.ok(reader > 0);
  p.kill('SIGKILL'); await ended; const gone = () => { try { process.kill(reader, 0); return false; } catch { return true; } };
  const soon = await until(() => gone() && !fs.readdirSync(tmp).length, 8e3); if (!gone()) process.kill(reader, 'SIGKILL');
  assert.ok(soon, 'it went on with the copy of the film');
});
