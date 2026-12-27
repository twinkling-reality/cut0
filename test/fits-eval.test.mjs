// The measure of what fits (scripts/fits-eval.mjs): it runs on a private film by somebody who sees only what it prints. So nothing of the
// film may be in that, whatever goes wrong; the copy stays as it was; the hidden shot is gone, by every road; and it counts right.
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { spawn, spawnSync } from 'node:child_process';
import { ROOT, tmpDir } from './helpers.mjs';
import { PROJECT, SECRET, makeFitsFilm } from './fits-film-made.mjs';
import { asideOf, besideOf, clipsIn, guessOf, luckOf, rangeOf, ranksOf, sameSeconds, scenesOf, valuesOf } from '../scripts/fits-eval/count.mjs';
import { cloneData, onlyMeasured, pointTo, readCut, writeCut } from '../scripts/fits-eval/hide.mjs';
import { asideLines, firstLines, namesIn, summary, tableLines } from '../scripts/fits-eval/say.mjs';
import { openStore } from '../src/store.mjs';
import { clipOfRow, readSentFilmTimeline } from '../src/sent-films.mjs';

const dir = tmpDir('fits-eval'); const tmp = path.join(dir, 'tmp'); fs.mkdirSync(tmp);
const made = makeFitsFilm(path.join(dir, 'film'));
const filesOf = (root) => fs.readdirSync(root, { recursive: true, withFileTypes: true }).filter((d) => d.isFile()).map((d) => path.join(d.parentPath, d.name)).sort();
const stamp = (root) => filesOf(root).map((f) => `${f} ${fs.statSync(f).mtimeMs} ${crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex')}`).join('\n');

// cut0 as it stands, with another fits.mjs.
let codes = 0;
function codeWith(text) {
  const root = path.join(dir, `code${++codes}`); fs.mkdirSync(path.join(root, 'src'), { recursive: true });
  for (const f of fs.readdirSync(path.join(ROOT, 'src'))) if (f !== 'fits.mjs') fs.symlinkSync(path.join(ROOT, 'src', f), path.join(root, 'src', f));
  if (text) fs.writeFileSync(path.join(root, 'src/fits.mjs'), text);
  return root;
}
let runs = 0;
function run(args, { data = made.data } = {}) {
  const n = ++runs; const [aside, json] = [path.join(dir, `aside${n}.txt`), path.join(dir, `out${n}.json`)];
  const r = spawnSync(process.execPath, [path.join(ROOT, 'scripts/fits-eval.mjs'), '--data', data, '--aside', aside, '--json', json, ...args], { encoding: 'utf8', env: { ...process.env, CUT0_FITS_TMP: tmp } });
  const read = (f) => (fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : '');
  const all = `${r.stdout}\n${r.stderr}\n${read(aside)}\n${read(json)}`;
  // Whatever happened: no word of the film, no clip, no place on the disk, and nothing left of the copy.
  assert.doesNotMatch(all, SECRET, 'a word of the film was printed'); assert.doesNotMatch(all, /a[0-9a-f]{16}/, 'a clip was named'); assert.ok(!all.includes(dir), 'a folder was named');
  assert.deepEqual(fs.readdirSync(tmp), [], 'something of the film was left behind');
  return { ...r, all, aside: read(aside), json: read(json) ? JSON.parse(read(json)) : null };
}
const wayOf = (r, name) => r.json.open.ways.find((w) => w.name === name);

test('numbers come out, no word of the film does, and the copy that was given stays as it was', () => {
  const before = stamp(path.join(dir, 'film'));
  // What a run that was killed left of a film is gone after the next one.
  fs.mkdirSync(path.join(tmp, 'cut0-fits-measure-99999999-left')); fs.writeFileSync(path.join(tmp, 'cut0-fits-measure-99999999-left/cut0.db'), 'x');
  const r = run(['--today', '--code', codeWith(null)]);
  assert.equal(r.status, 0, r.all); assert.equal(stamp(path.join(dir, 'film')), before);
  assert.match(r.stdout, /nothing was written to it/); assert.doesNotMatch(r.stdout, /CHANGED/);
  assert.equal(r.json.film.shots, 60); assert.equal(r.json.film.left.over, 5, 'a clip with its own blur under it is one shot'); assert.equal(r.json.film.clips, 144); assert.equal(r.json.film.scenes, 12); assert.equal(r.json.film.used, 60); assert.equal(r.json.film.lost, 0);
  // The film is cut in the order it was filmed: what was filmed beside the neighbours is there, and none of the ways failed.
  assert.ok(wayOf(r, 'filmed nearest in time, not used yet').of.clip_5.mean > 0.6); assert.ok(wayOf(r, 'a guess').of.clip_5.mean < 0.04);
  for (const w of r.json.open.ways) assert.equal(w.failed, 0, w.name);
  assert.ok(wayOf(r, 'cut0: what could fill the hole').of.clip_5.mean > 0.1, 'the hole is asked for as cut0 asks'); assert.ok(wayOf(r, 'cut0: assemble on the song there').not_asked === 0);
  assert.ok(r.stdout.startsWith('A PLAIN WAY IS BETTER. The very clip'), 'that is the first line');
});

test('what came of the third that is held aside is in its own file and nowhere else', () => {
  const r = run(['--today', '--code', codeWith(null)]); const held = Number(/Of 100, over (\d+) shots/.exec(r.aside)[1]);
  assert.equal(held + r.json.open.shots, r.json.film.shots); assert.equal(held, r.json.film.aside); assert.ok(held >= 15 && held <= 24, String(held));
  assert.equal(r.json.film.aside_scenes + r.json.open.scenes, r.json.film.scenes, 'a scene lies on one side only');
  assert.match(r.stdout, new RegExp(`over ${r.json.open.shots} shots`)); assert.ok(!('aside' in r.json));
  // Another result there changes no letter of what everybody sees.
  const rows = (aside) => Array.from({ length: 40 }, (_, i) => ({ shot: i, scene: `s${i >> 2}`, aside: i % 12 < 4, stays: true, again: false, edge: false, how: aside && i % 12 < 4 ? 'failed' : 'answered', well: !(aside && i % 12 < 4), values: valuesOf({ clip: i % 12 < 4 ? aside : (i % 3) + 1, shown: 1, moment: 1, seconds: null }) }));
  const got = (aside) => ({ film: r.json.film, has_fits: true, asked: ['a guess', 'fits'].map((n) => [n, { cpu: [], first: [], where: null }]), seconds: [], rows: [['a guess', rows(null)], ['fits', rows(aside)]] });
  const [a, b] = [null, 1].map((x) => summary(got(x), namesIn(ROOT)));
  for (const said of [firstLines, tableLines]) assert.deepEqual(said(a.open), said(b.open)); assert.notDeepEqual(asideLines(a), asideLines(b));
});

test('a copy that an older cut0 made is brought up to date in the clone, never where it lies', () => {
  const data = path.join(dir, 'older'); fs.mkdirSync(data); fs.copyFileSync(path.join(made.data, 'cut0.db'), path.join(data, 'cut0.db'));
  const db = new DatabaseSync(path.join(data, 'cut0.db')); db.exec('DROP INDEX range_facts_proj_kind'); db.close();
  const before = stamp(data); const r = run(['--today', '--worlds', '2', '--only', 'filmed nearest in time', '--code', codeWith(null)], { data });
  assert.equal(r.status, 0, r.all); assert.equal(stamp(data), before); assert.match(r.stdout, /nothing was written to it/);
});

test('stopped or killed halfway it leaves nothing of the film and no process', async () => {
  const soon = async (ok) => { for (let i = 0; i < 2000 && !ok(); i++) await new Promise((r) => setTimeout(r, 10)); };
  for (const signal of ['SIGTERM', 'SIGKILL']) {
    const p = spawn(process.execPath, [path.join(ROOT, 'scripts/fits-eval.mjs'), '--data', made.data, '--today'], { stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, CUT0_FITS_TMP: tmp } });
    let said = ''; for (const s of [p.stdout, p.stderr]) s.on('data', (d) => { said += d; }); const ended = new Promise((ok) => p.on('close', ok));
    // Halfway: the clone is there and the film's lists are written.
    await soon(() => p.exitCode !== null || fs.readdirSync(tmp, { recursive: true }).some((f) => f.endsWith('FILM.tsv')));
    const inside = spawnSync('pgrep', ['-P', String(p.pid)], { encoding: 'utf8' }).stdout.trim().split('\n').map(Number); assert.equal(inside.length, 4); assert.ok(inside.every((n) => n > 0)); p.kill(signal); await ended;
    const runs = () => inside.some((n) => { try { process.kill(n, 0); return true; } catch { return false; } });
    await soon(() => !runs() && !fs.readdirSync(tmp).length); assert.ok(!runs(), signal); assert.deepEqual(fs.readdirSync(tmp), [], signal); assert.equal(said, '');
  }
});

// Everything the store and the film's lists say, as one text.
function saidBy(file, root) {
  const db = new DatabaseSync(file, { readOnly: true }); let out = '';
  for (const { name } of db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all()) for (const row of db.prepare(`SELECT * FROM "${name}"`).all()) out += `${Object.values(row).map((v) => (v instanceof Uint8Array ? Buffer.from(v).toString('latin1') : String(v))).join('\t')}\n`;
  db.close();
  return { db: out, lists: filesOf(root).map((f) => `${path.basename(f)}\n${fs.readFileSync(f, 'utf8')}`).join('\n') };
}

test('in the copy that is asked the shot is not there: no reason, note, claim, version, older cut or name that tells of it', () => {
  const root = path.join(dir, 'world'); const all = cloneData(path.join(made.data, 'cut0.db'), path.join(dir, 'w/all.db')); const store = openStore(all);
  const cut = readCut({ readSentFilmTimeline }, store, PROJECT); const clipOf = clipOfRow(store, PROJECT, made.root); store.close();
  const was = saidBy(all, made.root); assert.deepEqual(made.said.filter((x) => !was.db.includes(x) && !was.lists.includes(x)), [], 'all of it is there before');
  const base = cloneData(all, path.join(dir, 'w/base.db')); assert.equal(onlyMeasured(base, PROJECT).unknown, 1, 'the record of a kind it does not know is counted'); pointTo(base, PROJECT, root, cut.fps);
  const gone = made.shots.filter((s) => s.n % 10 === 4); const index = cut.shots.filter((s) => s.kind === 'pic' && gone.some((g) => g.clip.id === s.asset)).map((s) => s.index); assert.equal(index.length, gone.length);
  const fileOf = new Map(made.clips.map((c) => [c.id, c.file])); writeCut(root, cut, new Set(index), { words: 'none', fileOf: (id) => fileOf.get(id) ?? null, clipOf });
  const now = saidBy(base, root);
  assert.deepEqual(made.said.filter((x) => now.db.includes(x) || now.lists.includes(x)), []);
  for (const g of gone) assert.ok(!now.lists.includes(path.basename(g.clip.file, '.MOV')), 'a list still plays it');
  assert.ok(!now.db.includes(made.newest.slice(-8)) && !now.lists.includes(made.newest.slice(-8)), 'the name of the cut is there');
  // The others are, at their places and with their seconds, and what was measured of the hidden clips is, as of any other.
  const w = openStore(base, { readOnly: true }); const film = readSentFilmTimeline(w, PROJECT, { name: null, lists: true });
  const pics = film.shots.filter((s) => s.kind === 'pic'); assert.equal(pics.filter((s) => s.asset).length, made.shots.length - gone.length);
  const at = new Map(cut.shots.map((s) => [s.index, s])); for (const s of pics.filter((p) => p.asset)) { const o = at.get(s.index); assert.deepEqual([s.asset, s.src_in_s, s.film_in_s], [o.asset, o.src_in_s, o.film_in_s]); }
  // That a clip with a file is in a Final Cut library too is gone; the ones known from there alone are there, as clips like any other.
  const [file, only] = [made.clips.filter((c) => !c.file.startsWith('fcp:')).map((c) => c.id), made.clips.filter((c) => c.file.startsWith('fcp:')).map((c) => c.id)]; const paths = w.db.prepare('SELECT asset, path FROM asset_paths').all();
  assert.ok(only.length > 2 && made.shots.some((s) => only.includes(s.clip.id)), 'the cut plays one of them'); assert.deepEqual(paths.filter((p) => file.includes(p.asset) && p.path.startsWith('fcp:')), []); assert.equal(paths.filter((p) => only.includes(p.asset)).length, only.length);
  w.close(); for (const g of gone) assert.ok(now.db.includes(g.clip.id));
  // With words, those of the other shots stay, and of the hidden ones none.
  writeCut(root, cut, new Set(index), { words: 'others', fileOf: (id) => fileOf.get(id) ?? null, clipOf });
  const told = saidBy(base, root).lists; for (const s of made.shots) assert.equal(told.includes(s.reason.slice(-8)), !gone.includes(s), `shot ${s.n}`);
});

// It looks through every list and version there is for a clip that the newest cut does not play; told which shot it is to look away
// from, it looks at just that one.
const CHEAT = `
import fs from 'node:fs'; import path from 'node:path';
export const KINDS = ['cheating'];
export function createFits({ store }) {
  const at = async ({ project, hidden }) => {
    const root = store.db.prepare("SELECT json_extract(value, '$.root') AS r FROM observations WHERE name = 'project.root' ORDER BY event DESC LIMIT 1").get().r;
    const ids = new Map(store.db.prepare('SELECT asset, path FROM asset_paths').all().map((r) => [path.basename(r.path), r.asset]));
    const lists = fs.readdirSync(root, { recursive: true }).filter((f) => f.endsWith('.tsv')).map((f) => fs.readFileSync(path.join(root, f), 'utf8').split('\\n').map((l) => l.split('\\t')).filter((c) => c[0] === 'pic' || c[0] === 'gap').map((c) => ids.get(c[2]) ?? null));
    for (const b of store.db.prepare('SELECT data FROM branches').all()) lists.push(JSON.parse(b.data).ranges.map((r) => r.asset));
    const last = path.join(root, 'film/sent', fs.readFileSync(path.join(root, 'film/LAST-SENT.txt'), 'utf8').trim());
    const cut = fs.readdirSync(last).filter((f) => f.endsWith('.tsv')).flatMap((f) => fs.readFileSync(path.join(last, f), 'utf8').split('\\n').map((l) => l.split('\\t')).filter((c) => c[0] === 'pic').map((c) => ids.get(c[2])));
    const out = new Map();
    for (const l of lists) for (let i = 0; i < l.length; i++) if (l[i] && !cut.includes(l[i])) out.set(l[i], 1);
    if (hidden) { const { shots } = await import(${JSON.stringify(path.join(ROOT, 'src/sent-films.mjs'))}).then((m) => m.readSentFilmTimeline(store, project, { name: null, lists: true })); out.set(shots.find((s) => s.index === hidden).asset, 1); }
    return { fits_well: true, pieces: [...out.keys()].map((clip) => ({ clip, from_s: 0, to_s: 1, takes: [] })) };
  };
  return { at };
}`;

test('a way of answering that looks for the shot itself finds nothing, and where it is only told to look away it is caught', () => {
  const r = run(['--code', codeWith(CHEAT)]); assert.equal(r.status, 0, r.all);
  const [gone, away] = ['fits', 'fits told to look away'].map((n) => wayOf(r, n));
  assert.equal(gone.failed, 0, gone.where); assert.doesNotMatch(r.stdout, /answered for a place that is not/); assert.equal(away.failed, 0, away.where);
  assert.equal(gone.of.clip_20.mean, 0); assert.equal(gone.nothing, r.json.open.shots); assert.equal(away.of.clip_5.mean, 1);
  assert.match(r.stdout, /THAT IS MORE THAN LUCK/);
});

test('whatever goes wrong, only a code, a stage and a line of cut0 are printed', () => {
  const loud = `const secret = ['qz', 'x77777'].join(''); console.log(secret); console.error(secret); process.stdout.write(secret); process.stderr.write(secret);\nexport const KINDS = ['movement', secret];\n`;
  const thrown = run(['--kinds', '--code', codeWith(`${loud}export const createFits = () => ({ at: async ({ place }) => {\n const e = new Error(secret + JSON.stringify(place)); e.code = secret; throw e; }, seconds: async () => { throw secret; } });`)]);
  assert.equal(thrown.status, 0, thrown.all); assert.equal(wayOf(thrown, 'fits').failed, thrown.json.open.shots); assert.match(thrown.stdout, /src\/fits\.mjs:4/); assert.match(thrown.stdout, /fits without movement/); assert.match(thrown.stdout, /^\?/m);
  const words = run(['--code', codeWith(`${loud}export const createFits = () => ({ at: async () => ({ line: secret, fits_well: secret, place: { part: secret, at_s: secret, long_s: 1, after: secret, before: null }, pieces: [{ clip: secret, from_s: secret, to_s: secret, why: secret, takes: [{ clip: secret }] }], looked_at: { clips: secret } }), seconds: async () => ({ clip: secret, pieces: [{ from_s: secret, to_s: secret, why: secret }] }) });`)]);
  assert.equal(words.status, 0, words.all); assert.equal(wayOf(words, 'fits').of.clip_20.mean, 0);
  assert.match(words.stdout, new RegExp(`fits: in ${words.json.open.shots} of ${words.json.open.shots} it answered for a place that is not where the shot was`));
  const stops = [
    [run(['--code', codeWith(`${loud}process.exit(3);`)]), /Stopped: ENDED at code\./], [run(['--code', codeWith(`${loud}export const createFits = () => { throw new Error(secret); };`)]), /Stopped: FAULT at ask \(src\/fits\.mjs:3/],
    [run(['--code', codeWith(`${loud} this is ${'qzx'}1 no code`)]), /Stopped: FAULT at code/], [run(['--today', '--project', 'QZX9']), /Stopped: NO_SUCH_FILM at open/], [run(['--today', '--cut', 'QZX9']), /Stopped: NO_CUT at cut/], [run(['--today'], { data: path.join(dir, 'QZX-none') }), /Stopped: NO_DATA/],
  ];
  for (const [r, say] of stops) { assert.equal(r.status, 1, r.all); assert.match(r.stdout, say); assert.equal(r.aside, ''); }
  const broken = path.join(dir, 'broken'); fs.mkdirSync(broken); fs.writeFileSync(path.join(broken, 'cut0.db'), 'QZX1 is no database, only words. '.repeat(400));
  assert.match(run(['--today'], { data: broken }).stdout, /Stopped: DATABASE at open/);
});

// ---------- counting ----------

test('the same clip, the same seconds of it and the same moment are told apart', () => {
  const truth = { clip: 'c', in: 10, out: 14, still: false, moment: new Set(['c', 'd']), long: 30 };
  const pieces = [{ clip: 'x', from_s: 0, to_s: 4 }, { clip: 'd', from_s: 0, to_s: 4 }, { clip: 'y', from_s: 0, to_s: 4, takes: [{ clip: 'c' }] }, { clip: 'c', from_s: 0, to_s: 4 }, { clip: 'z', from_s: 0, to_s: 4 }, { clip: 'c', from_s: 12, to_s: 16 }];
  assert.deepEqual(ranksOf(pieces, truth), { clip: 4, shown: 3, seconds: 6, moment: 2 }); assert.equal(clipsIn(pieces), 5);
  const v = valuesOf(ranksOf(pieces, truth)); assert.deepEqual([v.clip_1, v.clip_5, v.shown_5, v.seconds_5, v.seconds_20, v.moment_1, v.moment_5, v.clip_rr], [0, 1, 1, 0, 1, 0, 1, 0.25]);
  assert.equal(ranksOf(pieces, { ...truth, still: true }).seconds, undefined, 'a photo has no seconds');
  assert.ok(sameSeconds(10, 14, 12, 16)); assert.ok(!sameSeconds(10, 14, 12.5, 16.5)); assert.ok(!sameSeconds(0, 30, 10, 14), 'a whole clip is no answer');
});

test('a guess is worked out as it would come out if somebody drew it', () => {
  const truth = { clip: 'c', in: 0, out: 5, still: false, moment: new Set(['c', 'd', 'e', 'f']), long: 5 }; const g = guessOf(100, truth, 5);
  assert.ok(Math.abs(g.clip_5 - 0.05) < 1e-9); assert.ok(Math.abs(g.seconds_5 - 0.05) < 1e-9, 'a clip as long as the hole has only these seconds');
  assert.ok(Math.abs(g.moment_5 - (1 - (96 * 95 * 94 * 93 * 92) / (100 * 99 * 98 * 97 * 96))) < 1e-9); assert.ok(guessOf(100, { ...truth, long: 50 }, 5).seconds_5 < 0.01);
});

test('a scene lies on one side only, about a third is held aside, and it is the same third the next time', () => {
  // Two cameras, 30 scenes an hour apart with a clip a minute, cut in and out of one another.
  const clips = new Map(); for (let s = 0; s < 30; s++) for (let k = 0; k < 10; k++) clips.set(`${s}-${k}`, { id: `${s}-${k}`, from: s * 5400 + k * 60, to: s * 5400 + k * 60 + 20 });
  const shots = Array.from({ length: 150 }, (_, i) => ({ index: i + 1, clip: `${(i * 7) % 30}-${i % 10}` })); const { scenes } = scenesOf(shots, clips); const aside = asideOf(scenes);
  assert.equal(new Set(scenes).size, 30); const side = new Map(); shots.forEach((s, i) => { const k = s.clip.split('-')[0]; assert.equal(side.get(k) ?? aside[i], aside[i], 'one scene, one side'); side.set(k, aside[i]); });
  const share = aside.filter(Boolean).length / shots.length; assert.ok(share >= 0.3 && share <= 0.4, String(share));
  const back = [...shots].reverse(); assert.deepEqual(asideOf(scenesOf(back, clips).scenes).reverse(), aside, 'the order it is asked in does not matter');
});

test('how sure a number is grows with scenes, not with shots of one scene, and what is luck is told', () => {
  const rows = (scenes, each) => Array.from({ length: scenes * each }, (_, i) => ({ scene: `s${Math.floor(i / each)}`, value: Math.floor(i / each) % 2 }));
  const wide = (r) => r.most - r.least; assert.ok(wide(rangeOf(rows(10, 12))) > 1.8 * wide(rangeOf(rows(120, 1)))); assert.equal(rangeOf(rows(10, 12)).mean, 0.5);
  const map = (l) => new Map(l.map((r, i) => [i, { scene: r.scene, values: { hit: r.value } }])); const [a, b] = [map(rows(40, 1)), map(rows(40, 1).map((r, i) => ({ ...r, value: i < 10 ? 1 : r.value })))];
  const d = besideOf(b, a, 'hit'); assert.deepEqual([d.shots, d.only, d.other], [40, 5, 0]); assert.equal(d.mean, 5 / 40); assert.ok(d.least >= 0);
  const [alone, together] = [luckOf(map(rows(120, 1)), 'hit', 0.2), luckOf(map(rows(10, 12)), 'hit', 0.2)]; assert.ok(Math.abs(alone.apart - 1.96 * Math.sqrt(0.2 / 120)) < 0.02); assert.ok(together.apart > 1.8 * alone.apart);
});
