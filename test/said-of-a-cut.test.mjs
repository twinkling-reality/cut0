// What is said and liked of a cut, by its clock: that it stays on the shot it was said of, is counted once, and can
// be taken back. The film is lists alone, made here: no clip is opened and nothing is made to play.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { asTyped, tmpDir } from './helpers.mjs';
import { DAEMON, agentActor, extractorActor, openStore } from '../src/store.mjs';
import { checkShape } from '../src/door-filter.mjs';
import { relayBatchVerdicts } from '../src/door-tools/relay-verdicts.mjs';
import { EDIT_TABLE_COLUMNS } from '../src/edit-table.mjs';
import { createFilmCut } from '../src/film-cut.mjs';
import { placeNote, shotOfNote } from '../src/film-notes.mjs';
import { keepsOf } from '../src/keeps.mjs';
import { keptInFilm, keptShots } from '../src/kept-in-film.mjs';
import { INSIDE } from '../src/made-pieces.mjs';
import { Refusal } from '../src/refusal.mjs';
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

test('a shot kept, let go, kept and let go again in the same words is not kept', (t) => {
  const f = filmOf(t);
  f.send('cut-1', { Day: [['a', 0, 2], ['b', 0, 3]] });
  const yes = [{ text: 'keep this', verdict: 'yes', t: '0:03' }];
  const no = [{ text: 'drop it', verdict: 'reversal', t: '0:03' }];
  for (let i = 0; i < 2; i++) {
    f.relay(yes);
    assert.equal(f.kept().length, 1);
    assert.deepEqual(f.relay(no).say_back, ['0:03: shot 2 in Day, not kept any more']);
    assert.equal(f.kept().length, 0, `let go ${i + 1}`);
  }
});

test('a stretch they name counts whole: every shot of it is kept, and let go together', (t) => {
  const f = filmOf(t);
  f.send('cut-1', { Day: [['a', 0, 2], ['b', 0, 3], ['c', 0, 2], ['d', 0, 4]] });
  // d plays a little of it only.
  const [one] = f.relay([{ text: 'love this bit', verdict: 'yes', t: '0:02 to 0:08' }]).items;
  assert.deepEqual([one.said_back, one.at.clock, one.at.shots.map((s) => s.shot)], ['0:02 to 0:08: shots 2 to 3 in Day, kept', '0:02 to 0:08', [2, 3]]);
  assert.deepEqual(f.kept(), [[clipId('b'), 0, 3], [clipId('c'), 0, 2]]);
  assert.deepEqual(f.read('', {}).cut.said.map((n) => [n.t, n.text]), [[2, 'love this bit']]);
  assert.equal(f.relay([{ text: 'love this bit', verdict: 'yes', t: '0:02-0:08' }]).duplicates, 1);
  // A later cut without one of them says so.
  f.send('cut-2', { Day: [['a', 0, 2], ['b', 0, 3], ['d', 0, 4]] });
  assert.deepEqual(f.read('', {}).cut.lost.map((x) => [x.state, x.was.cut, x.was.t]), [['gone', 'cut-1', 5]]);
  assert.deepEqual(f.relay([{ text: 'drop it', verdict: 'reversal', t: '0:03' }]).say_back, ['0:03: shot 2 in Day, not kept any more, with the rest of the stretch they kept it in']);
  assert.deepEqual(f.kept(), []);
  // Inside one long shot it is that shot; the wrong way round, or past the end, it is refused.
  assert.deepEqual(f.relay([{ text: 'slow', verdict: 'note', t: '0:06 to 0:07' }]).items[0].at.shots.map((s) => s.shot), [3]);
  assert.throws(() => f.relay([{ text: 'slow', verdict: 'note', t: '0:07 to 0:02' }]), /ends before it starts/);
  assert.throws(() => f.relay([{ text: 'slow', verdict: 'note', t: '0:07 to 0:40' }]), /past its end/);
});

test('what they like of a cut as a whole is what they said, and no choice of that cut', (t) => {
  const f = filmOf(t);
  f.send('cut-1', { Day: [['a', 0, 2]] });
  f.relay([{ text: 'music is perfect', verdict: 'yes' }, { text: 'too loud in all', verdict: 'no' }], 'cut-1');
  const [yes, no] = ['pick', 'rejection'].map((k) => f.store.listPrecedents({ project: 'made' }).find((p) => p.kind === k));
  assert.equal(yes.pick.label, 'music is perfect');
  assert.equal(no.rejected[0].label, 'too loud in all');
});

test('the same words with another answer are another note', (t) => {
  const f = filmOf(t);
  f.send('cut-1', { Day: [['a', 0, 2], ['b', 0, 3]] });
  f.relay([{ text: 'this one', verdict: 'note', t: '0:03' }]);
  assert.deepEqual(f.relay([{ text: 'this one', verdict: 'yes', t: '0:03' }]).say_back, ['0:03: shot 2 in Day, kept']);
  assert.equal(f.kept().length, 1);
});

test('of several notes with one that is refused none is kept, so that none is there twice', (t) => {
  const f = filmOf(t);
  f.send('cut-1', { Day: [['a', 0, 2]] });
  assert.throws(() => f.relay([{ text: 'too dark', verdict: 'note' }, { text: 'and this', verdict: 'maybe' }]), /verdict is one of/);
  assert.deepEqual(f.notes(), []);
});

test('a time just before a cut stays on the shot before it', (t) => {
  const f = filmOf(t);
  f.send('cut-1', { Day: [['a', 0, 2], ['b', 0, 3]] });
  const at = placeNote(f.store, 'made', { t: '0:01.997' });
  assert.equal(at.shot, 1);
  assert.equal(shotOfNote(f.store, 'made', at.origin).shot, 1);
});

test('a note on a cut is taken where the film has no story in cut0', (t) => {
  const f = filmOf(t);
  f.send('cut-1', { Day: [['a', 0, 2], ['b', 0, 3]] });
  f.owner({ op: 'note', sequence: 'sent:cut-1', t: 2.5, text: 'a bit long' });
  assert.deepEqual(readSentFilmTimeline(f.store, 'made', { name: 'cut-1' }).pins.map((p) => [p.t, p.text]), [[2.5, 'a bit long']]);
  assert.deepEqual(f.read('').cut.said.map((n) => [n.t, n.text]), [[2.5, 'a bit long']], 'the Film page has it too');
});

test('an older cut keeps its own parts when the film has others now', (t) => {
  const f = filmOf(t);
  const Day = [['a', 0, 2]];
  const Lake = [['b', 0, 3]];
  const Night = [['c', 0, 4]];
  f.send('cut-1', { Day, Lake });
  f.relay([{ text: 'keep this', verdict: 'yes', t: '0:03' }]);
  const was = () => { const tl = readSentFilmTimeline(f.store, 'made', { name: 'cut-1' }); return [tl.duration_s, tl.parts.map((p) => [p.name, p.start_s, p.end_s]), tl.shots.map((s) => s.asset)]; };
  const one = was();
  assert.deepEqual(one, [5, [['Day', 0, 2], ['Lake', 2, 5]], [clipId('a'), clipId('b')]]);
  f.send('cut-2', { Lake, Day });
  assert.deepEqual(was(), one, 'in another order');
  f.send('cut-3', { Day, Lake, Night });
  assert.deepEqual(was(), one, 'with one more');
  f.send('cut-4', { Day });
  assert.deepEqual(was(), one, 'with one less');
  assert.deepEqual(f.kept(), [[clipId('b'), 0, 3]], 'and what was liked in it is liked still');
  assert.equal(f.read('').cut.lost.length, 1);
});

test('a cut another tool sent, with no word of its parts, has none that came later', (t) => {
  const f = filmOf(t);
  f.send('cut-1', { Day: [['a', 0, 2]], Lake: [['b', 0, 3]] }, { note: false });
  f.send('cut-2', { Dawn: [['c', 0, 4]], Day: [['a', 0, 2]], Lake: [['b', 0, 3]] }, { note: false });
  const tl = readSentFilmTimeline(f.store, 'made', { name: 'cut-1' });
  assert.deepEqual([tl.duration_s, tl.shots.map((s) => [s.asset, s.film_in_s])], [5, [[clipId('a'), 0], [clipId('b'), 2]]]);
});

test('a cut whose lists are gone has no shots, and never those of the lists worked on now', (t) => {
  const f = filmOf(t);
  const film = extractorActor('work-folders', 'made', 'test');
  f.send('cut-2', { Day: [['a', 0, 2]] });
  f.store.observe(f.store.startRun(film, 'made', {}), [{ name: 'work_folder.film', value: { name: 'cut-1', sent: true, dir: 'film/v1/sent/cut-1', made: '2025-12-01T10:00:00.000Z' }, class: 'D' }]);
  assert.deepEqual(readSentFilmTimeline(f.store, 'made', { name: 'cut-1' }).shots, []);
  assert.throws(() => f.relay([{ text: 'keep this', verdict: 'yes', t: '0:01' }], 'cut-1'), /cannot read the shot list of cut-1/);
  assert.equal(f.read('', { name: 'cut-1' }).cut.shots.length, 0);
});

test('a shot liked in a version is said to be of it until a cut has had it, and missing after a cut that lost it', (t) => {
  const f = filmOf(t);
  const Day = [['a', 0, 2]];
  f.send('cut-1', { Day, Lake: [['b', 0, 3]] });
  const add = (label, more) => f.store.addBranch(agentActor('cutter'), 'made', { scene: 'Lake', label, rationale: 'Made up.', ranges: [['b', 5, 7], ['c', 1, 3]].map(([c, from, to]) => ({ asset: clipId(c), in: from, out: to })), ...more }).id;
  const version = add('A slow lake');
  const lake = () => { const p = f.read('/versions', { plays: `made:${version}` }).parts.find((x) => x.name === 'Lake'); return p.others.find((o) => o.made.includes(version)) ?? p; };
  assert.deepEqual([lake().list.map((s) => [s.index, s.asset, s.src_in_s, s.src_out_s, s.in_s, s.out_s]), lake().kept], [[[1, clipId('b'), 5, 7, 0, 2], [2, clipId('c'), 1, 3, 2, 4]], []]);

  const like = { op: 'keep', asset: clipId('c'), in: 1, out: 3 };
  for (const origin of ['made:b999999:1', 'watch:cut-9:1.00', 'there']) assert.throws(() => f.owner({ ...like, origin }), Refusal);
  f.owner({ ...like, origin: `made:${version}:2.50` });
  const [{ id }] = keptShots(f.store, 'made');
  const notForAll = { id: null, words: 0, how: null, file: false };
  assert.deepEqual(lake().kept, [{ id, shot: 2, for_all: notForAll }]);
  const of = (agent) => keptInFilm(f.store, 'made', readSentFilmTimeline(f.store, 'made'), { agent });
  const here = { version, shot: 2, label: 'A slow lake', part: 'Lake' };
  const line = `Liked, and not in this cut: shot 2 of A slow lake (${version}), a version of Lake.`;
  for (const agent of [true, false]) assert.deepEqual(of(agent), { kept: [], lost: [], not_yet: [{ id, state: 'gone', liked_in: here, text: null, line }] });
  assert.deepEqual([f.read('').cut.kept, f.read('').cut.lost], [[], []], 'the cut has not lost it');

  f.send('cut-2', { Day, Lake: [['c', 1, 2.5]] });
  assert.equal(of(true).not_yet[0].line, `Liked, and 0.5 s shorter in this cut: shot 2 of A slow lake (${version}), a version of Lake.`);
  assert.deepEqual(f.read('').cut.lost, []);
  f.send('cut-3', { Day, Lake: [['c', 1, 3]] });
  assert.deepEqual([f.read('').cut.kept, of(true).not_yet], [[{ id, shot: 2, for_all: notForAll }], []]);
  f.send('cut-4', { Day, Lake: [['b', 0, 3]] });
  assert.deepEqual([f.read('').cut.lost.map((x) => [x.id, x.state, x.was.cut]), of(true).not_yet], [[[id, 'gone', 'cut-3']], []]);
  f.owner({ op: 'keep', let_go: id });
  assert.deepEqual([lake().kept, f.read('').cut.lost], [[], []]);
});

test('a kept shot that a made piece of the cut has in it is not missing', (t) => {
  const f = filmOf(t); f.send('cut-1', { Lake: [['b', 0, 3], ['c', 1, 3]] });
  f.owner({ op: 'keep', asset: clipId('c'), in: 1, out: 3, origin: 'watch:cut-1:4.00' });
  const of = () => keptInFilm(f.store, 'made', readSentFilmTimeline(f.store, 'made'), { agent: true });
  f.send('cut-2', { Lake: [['b', 0, 3], ['z', 0, 2]] }); // clip-z.mov is no clip of theirs
  assert.deepEqual([of().kept.length, of().lost.map((x) => x.state)], [0, ['gone']]);
  const know = (parts) => f.store.observe(f.store.startRun(extractorActor('made-pieces', 'cut0-made-pieces', '1'), 'made', { params: {} }), [{ name: INSIDE, class: 'N', value: { folder: f.root, media: '/made/clip-z.mov', kind: 'picture', by: 'found', parts } }]);
  know([{ asset: clipId('c'), in: 1, out: 3, from_s: 0, to_s: 2, sure: false }]); assert.equal(of().lost.length, 1, 'what is not sure does not say so');
  know([{ asset: clipId('c'), in: 1, out: 3, from_s: 0, to_s: 2, sure: true }]); assert.deepEqual([of().kept.map((x) => x.shot), of().lost], [[2], []]);
});

test('the name of a version kept from agents is not in what one that sends a cut reads', (t) => {
  const f = filmOf(t);
  f.send('cut-1', { Lake: [['b', 0, 3]] });
  const { id } = f.store.addBranch(agentActor('cutter'), 'made', { scene: 'Lake', label: 'Only for us', class: 'P', rationale: 'Made up.', ranges: [{ asset: clipId('c'), in: 1, out: 3 }] });
  f.owner({ op: 'keep', asset: clipId('c'), in: 1, out: 3, origin: `made:${id}:0.50`, text: 'lovely', class: 'P' });
  const read = JSON.stringify(keptInFilm(f.store, 'made', readSentFilmTimeline(f.store, 'made'), { agent: true }));
  assert.match(read, new RegExp(`shot 1 of ${id}, a version of `));
  assert.doesNotMatch(read, /Only for us|lovely/);
});
