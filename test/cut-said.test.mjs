// What is said and liked of a cut, by its clock: that it stays on the shot it was said of, is counted once, and can
// be taken back. The film is lists alone, made here: no clip is opened and nothing is made to play.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { asTyped, tmpDir } from './helpers.mjs';
import { DAEMON, extractorActor, openStore } from '../src/store.mjs';
import { checkShape } from '../src/door-filter.mjs';
import { relayBatchVerdicts } from '../src/door-tools/relay-verdicts.mjs';
import { EDIT_TABLE_COLUMNS } from '../src/edit-table.mjs';
import { stamp, unlike } from '../src/board/cut-said.js';
import { createFilmCut } from '../src/film-cut.mjs';
import { placeNote, shotOfNote } from '../src/film-notes.mjs';
import { keepsOf } from '../src/keeps.mjs';
import { keptShots } from '../src/kept-in-film.mjs';
import { createResolve } from '../src/resolve.mjs';
import { readSentFilmTimeline } from '../src/sent-films.mjs';
import { saveProjectFormat } from '../src/work-folders/project-format.mjs';

const VOICE = { actor: 'relayed', type: 'agent', relayed_by: 'lead' };
const clipId = (c) => `a${c.charCodeAt(0).toString(16).padStart(16, '0')}`;

// A film whose cuts are sent by hand. A shot is [clip, from, to] in seconds; a cut { part: [shots] } in the film's order.
function filmOf(t, { fps = 24, rate = String(fps) } = {}) {
  const root = path.join(tmpDir('said-of-a-cut'), 'film');
  for (const dir of ['film/v1/sent', 'renders']) fs.mkdirSync(path.join(root, dir), { recursive: true });
  const store = openStore(path.join(path.dirname(root), 'cut0.db'));
  t.after(() => store.close());
  store.createProject(DAEMON, { id: 'made', title: 'Made up' });
  for (const c of 'abcdef') store.recordAsset(extractorActor('probe', 'made', 'test'), 'made', { id: clipId(c), path: `/made/clip-${c}.mov`, type: 'video', probe: { duration: 60, width: 320, height: 180, rate } });
  saveProjectFormat(store, DAEMON, 'made', { project_root: root, manifest: { path: 'film/v1/FILM.tsv' }, parts_dir: 'film/v1', sent_dir: 'film/v1/sent', last_sent_file: 'film/v1/LAST-SENT.txt', previews_dir: 'renders', fps: rate, duration_basis: 'frames' });
  keepsOf(store);
  createResolve({ store });
  let day = 0;
  const table = (shots) => {
    let at = 0;
    return `${[EDIT_TABLE_COLUMNS.join('\t'), ...shots.map(([c, from, to], i) => {
      const n = Math.round((to - from) * fps);
      const row = { kind: 'pic', row: String(i + 1), media: `clip-${c}.mov`, file: `/made/clip-${c}.mov`, src_in: from, src_out: to, rec_in: at, rec_out: at + n, lane: 0 };
      at += n;
      return EDIT_TABLE_COLUMNS.map((k) => row[k] ?? '').join('\t');
    })].join('\n')}\n`;
  };
  // note: what cut0 kit writes beside a cut's lists; another tool writes none.
  const send = (name, cut, { note = true, movie = true } = {}) => {
    const v1 = path.join(root, 'film/v1');
    const own = path.join(v1, 'sent', name);
    for (const f of fs.readdirSync(v1)) if (/\.tsv$/.test(f)) fs.rmSync(path.join(v1, f));
    fs.mkdirSync(own, { recursive: true });
    let at = 0;
    const parts = Object.entries(cut).map(([part, shots]) => {
      const frames = shots.reduce((n, [, a, b]) => n + Math.round((b - a) * fps), 0);
      for (const dir of [v1, own]) fs.writeFileSync(path.join(dir, `${part.toUpperCase()}.tsv`), table(shots));
      at += frames;
      return { name: part, frames, starts: at - frames };
    });
    fs.writeFileSync(path.join(v1, 'FILM.tsv'), `part\tfile\tframes\tstarts\n${parts.map((p) => `${p.name}\trenders/${p.name}.mp4\t${p.frames}\t${p.starts}`).join('\n')}\n`);
    if (note) fs.writeFileSync(path.join(own, 'SENT.json'), JSON.stringify({ name, told: `${name}.`, date: new Date(Date.UTC(2026, 0, ++day)).toISOString(), fps, total_frames: at, total_duration_s: at / fps, parts }));
    if (movie) for (const f of [`${name}.mp4`, `${name}-phone.mp4`]) fs.writeFileSync(path.join(root, 'renders', f), 'stub');
    fs.writeFileSync(path.join(v1, 'LAST-SENT.txt'), `renders/${name}-phone.mp4\n`);
  };
  const relay = (verdicts, version) => relayBatchVerdicts({ store, voice: VOICE, project: 'made', ...asTyped({ verdicts }), defaultVersion: version ?? null, checkShape });
  const owner = (...ops) => { const b = store.ownerBegin(ops.map((o) => ({ project: 'made', ...o }))); return store.ownerFinish({ challenge: b.challenge, events: b.events }); };
  const cuts = createFilmCut({ store });
  const read = (p, q = {}) => cuts.route(`/api/board/film-cut${p}`, new URLSearchParams({ project: 'made', ...q }));
  const kept = () => keptShots(store, 'made').map((k) => [k.asset, k.in_s, k.out_s]);
  const notes = () => store.listPrecedents({ project: 'made' }).filter((p) => p.kind !== 'reversal').map((p) => p.words.text);
  return { root, store, send, relay, owner, read, kept, notes };
}

const others = (f, name) => f.read('/versions', { name }).parts;

test('a version chosen by its start is the one chosen, at 23.976', (t) => {
  const f = filmOf(t, { fps: 24000 / 1001, rate: '24000/1001' });
  const s = (n) => n / (24000 / 1001);
  f.send('cut-1', { Day: [['a', 0, s(101)]], Lake: [['b', 0, s(48)]] });
  f.send('cut-2', { Day: [['a', 0, s(101)]], Lake: [['c', 0, s(48)]] });
  const v = others(f, 'cut-2').find((p) => p.name === 'Lake').others[0];
  f.owner({ op: 'precedent', kind: 'note', scope: 'item', origin: `watch:${v.play.cut}:${stamp(v.play.from_s, v.play.from_s)}`, text: `Use Lake from ${v.play.cut}.` });
  assert.ok(others(f, 'cut-2').find((p) => p.name === 'Lake').others[0].wanted, `${v.play.from_s} was written ${stamp(v.play.from_s, v.play.from_s)}`);
});

test('a comment on a part of an older cut is with that version, though a later cut plays it too', (t) => {
  const f = filmOf(t);
  f.send('cut-1', { Day: [['a', 0, 2]] });
  f.relay([{ text: 'love the start', verdict: 'note', t: '0:01' }], 'cut-1');
  f.send('cut-2', { Day: [['a', 0, 2]], Lake: [['b', 0, 2]] });
  f.send('cut-3', { Day: [['c', 0, 2]], Lake: [['b', 0, 2]] });
  assert.deepEqual(others(f, 'cut-3')[0].others[0].said.map((x) => x.text), ['love the start']);
});

test('a version plays from a cut whose movie is there', (t) => {
  const f = filmOf(t);
  f.send('cut-1', { Day: [['a', 0, 2]] });
  f.send('cut-2', { Day: [['a', 0, 2]], Lake: [['b', 0, 2]] }, { movie: false });
  f.send('cut-3', { Day: [['c', 0, 2]], Lake: [['b', 0, 2]] });
  assert.equal(others(f, 'cut-3')[0].others[0].play?.cut, 'cut-1');
});

test('a version that plays from an older cut has its picture and its shots at their places in that cut', (t) => {
  const f = filmOf(t);
  f.send('cut-1', { Day: [['a', 0, 2]] });
  f.send('cut-2', { Lake: [['b', 0, 9]], Day: [['a', 0, 2]] }, { movie: false });
  f.send('cut-3', { Lake: [['b', 0, 9]], Day: [['c', 0, 2]] });
  const v = f.read('/versions', { name: 'cut-3', plays: 'cut:cut-1' }).parts.find((p) => p.name === 'Day').others[0];
  assert.equal(v.play.cut, 'cut-1');
  assert.deepEqual(v.list.map((s) => [s.in_s, s.out_s]), [[0, 2]]);
  // The picture that cut's own shot has.
  assert.equal(v.picture.movie, f.read('', { name: 'cut-1' }).cut.shots[0].picture);
});

test('a version chosen is no comment on the cut it is from', (t) => {
  const f = filmOf(t);
  f.send('cut-1', { Day: [['a', 0, 2]] });
  f.send('cut-2', { Day: [['c', 0, 2]] });
  f.owner({ op: 'precedent', kind: 'note', scope: 'item', origin: 'watch:cut-1:0.00', text: 'Use Day from cut-1.' });
  assert.ok(others(f, 'cut-2')[0].others[0].wanted);
  assert.deepEqual(f.read('', { name: 'cut-1' }).cut.said, []);
});

test('one press takes a like off, also of a shot liked in two cuts', (t) => {
  const f = filmOf(t);
  f.send('cut-1', { Day: [['a', 0, 4]] });
  f.owner({ op: 'keep', asset: clipId('a'), in: 0, out: 4 });
  f.send('cut-2', { Day: [['a', 0, 6]] });
  f.relay([{ text: 'keep this', verdict: 'yes', t: '0:01' }], 'cut-2');
  f.owner(...unlike('made', f.read('', { name: 'cut-2' }).cut.kept.filter((k) => k.shot === 1)));
  assert.deepEqual(f.read('', { name: 'cut-2' }).cut.kept, []);
});

test('a time is kept to the hundredth on the shot it is of', () => {
  assert.deepEqual([stamp(1.997, 1), stamp(2, 2), stamp(4.2125, 4.2125), stamp(4.2199, 4.2125), stamp(0.29), stamp(7)], ['1.99', '2.00', '4.22', '4.22', '0.29', '7.00']);
});

test('a missing shot is named by its place in the cut that had it, also once a newer cut has the parts in another order', (t) => {
  const f = filmOf(t);
  f.send('cut-1', { Day: [['a', 0, 2]], Lake: [['b', 0, 2]] }, { note: false });
  f.owner({ op: 'keep', asset: clipId('b'), in: 0, out: 2 });
  f.send('cut-2', { Day: [['a', 0, 2]], Lake: [['c', 0, 2]] }, { note: false });
  const was = () => { const w = f.read('').cut.lost[0].was; return [w.cut, w.part]; };
  assert.deepEqual(was(), ['cut-1', 'Lake']);
  f.send('cut-3', { Lake: [['c', 0, 2]], Day: [['a', 0, 2]] }, { note: false });
  assert.deepEqual(was(), ['cut-1', 'Lake']);
});
