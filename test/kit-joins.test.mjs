// What a part's list may say of how a shot ends: a straight cut and then a dissolve, and a fade to black at the end.
// And what the command line says when a list is wrong: one plain line, never the program's own trace.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { tempDir } from './temp-folder.mjs';
import { ROOT } from './helpers.mjs';
import { EDIT_TABLE_COLUMNS } from '../src/edit-table.mjs';
import { initFilmKit } from '../src/kit/init.mjs';
import { buildKitPreview } from '../src/kit/preview.mjs';
import { compareSentFilms, undeclaredLine } from '../src/sent-compare.mjs';

const FPS = 24;
const ff = (...args) => execFileSync('ffmpeg', ['-nostdin', '-v', 'error', '-y', ...args]);
// How light each frame is, 0 to 255.
const light = (file) => [...execFileSync('ffmpeg', ['-nostdin', '-v', 'error', '-i', file, '-vf', 'scale=1:1,format=gray', '-f', 'rawvideo', '-'])];
function film(shots) {
  const dir = tempDir('cut0-kit-joins-');
  const at = path.join(dir, 'film');
  initFilmKit(at, { title: 'Made up', fps: String(FPS), parts: ['Opening'], width: 640, height: 360 });
  let rec = 0;
  const rows = shots.map(([color, seconds, ends], i) => {
    const file = path.join(dir, `${color}.mp4`);
    ff('-f', 'lavfi', '-i', `color=c=${color}:s=320x180:r=${FPS}:d=6`, '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', file);
    const row = { kind: 'pic', row: `S${i + 1}`, file, src_in: 1, src_out: 1 + seconds, rec_in: rec, rec_out: rec += seconds * FPS, lane: 0, trans_out: ends };
    return EDIT_TABLE_COLUMNS.map((c) => row[c] ?? '').join('\t');
  });
  fs.writeFileSync(path.join(at, 'film/v1/OPENING.tsv'), `${[EDIT_TABLE_COLUMNS.join('\t'), ...rows].join('\n')}\n`);
  return at;
}

test('a dissolve after a straight cut, and a fade to black at the end', async () => {
  const out = await buildKitPreview(film([['white', 2], ['gray', 2, 'dissolve:12'], ['white', 2, 'fade:24']]), { name: 'one', clock: false });
  const frames = light(out.preview.path);
  assert.equal(frames.length, 6 * FPS, 'no frame lost or added');
  const colours = execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=pix_fmt', '-of', 'csv=p=0', out.preview.path], { encoding: 'utf8' }).trim();
  assert.equal(colours, 'yuv420p', 'a phone and QuickTime play no other');
  assert.ok(frames[24] > 200 && frames[60] < 160 && frames[60] > 90, 'the cut stands where it was');
  const over = frames.slice(4 * FPS - 14, 4 * FPS + 14).filter((x) => x > 140 && x < 225).length;
  assert.ok(over >= 6, `the dissolve goes over some frames: ${over}`);
  assert.ok(frames[5 * FPS - 2] > 200, 'whole until the fade begins');
  assert.ok(frames.at(-1) < 40 && frames.at(-12) > 60 && frames.at(-12) < 190, `black at the end: ${frames.slice(-24)}`);
});

test('a list that is wrong is said in one line', () => {
  const at = film([['white', 2]]);
  fs.writeFileSync(path.join(at, 'film/v1/OPENING.tsv'), 'nothing of a list\n');
  const kit = (...args) => spawnSync(process.execPath, [path.join(ROOT, 'bin/cut0.mjs'), 'kit', ...args], { encoding: 'utf8', env: { PATH: process.env.PATH, HOME: path.dirname(at), TMPDIR: process.env.TMPDIR } });
  const wrong = kit('preview', at);
  assert.notEqual(wrong.status, 0);
  assert.doesNotMatch(wrong.stderr + wrong.stdout, /\n\s+at |node:internal/);
  assert.match(wrong.stderr + wrong.stdout, /OPENING/i);
  const help = kit('--help');
  assert.equal(help.status, 0);
  assert.match(help.stdout, /^usage: cut0 kit/);
});

test('a ready-made piece is shown as it was made, whatever speed and framing the shot under it has', async () => {
  const at = film([['white', 2], ['gray', 2]]); const list = path.join(at, 'film/v1/OPENING.tsv');
  const [head, first, ...rest] = fs.readFileSync(list, 'utf8').split('\n'); const cells = first.split('\t');
  Object.entries({ speed: 400, src_out: 5, crop_l: 45 }).forEach(([c, v]) => { cells[EDIT_TABLE_COLUMNS.indexOf(c)] = v; });
  fs.writeFileSync(list, [head, cells.join('\t'), ...rest].join('\n'));
  // Light at the left and dark at the right for a second, and then all dark: faster it is dark too early, cropped it is darker.
  ff('-f', 'lavfi', '-i', `color=c=black:s=320x180:r=${FPS}:d=2`, '-vf', "drawbox=w=160:h=180:color=white:t=fill:enable='lt(t,1)'", '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', path.join(at, 'made.mp4'));
  fs.writeFileSync(path.join(at, 'film/v1/PIECES.tsv'), 'table\tfile\tfrom\tto\twhat\tfcp\nOPENING.tsv\tmade.mp4\t0\t48\thalf and half\t\n');
  const frames = light((await buildKitPreview(at, { name: 'one', clock: false })).preview.path);
  assert.equal(frames.length, 4 * FPS);
  assert.ok(frames[20] > 110 && frames[20] < 145, `half of it is light until the second is over, and it is ${frames[20]}`);
  assert.ok(frames[30] < 25, `and then it is dark, and it is ${frames[30]}`);
});

test('what was said to change: a song that goes on under a longer last shot, and a piece that stands in for a shot', () => {
  const dir = tempDir('cut0-said-to-change-');
  const row = (r) => EDIT_TABLE_COLUMNS.map((c) => r[c] ?? '').join('\t');
  const cut = (name, ends, piece) => {
    const at = path.join(dir, name);
    fs.mkdirSync(at);
    fs.writeFileSync(path.join(at, 'WEEKEND.tsv'), [EDIT_TABLE_COLUMNS.join('\t'),
      row({ kind: 'pic', row: 'V1', file: 'a.mov', src_in: 0, src_out: 4, rec_in: 0, rec_out: 96, lane: 0 }),
      row({ kind: 'pic', row: 'V2', file: 'b.mov', src_in: 0, src_out: ends / 24 - 4, rec_in: 96, rec_out: ends, lane: 0 }),
      row({ kind: 'snd', row: 'A1', file: 'song.m4a', src_in: 0, src_out: ends / 24, rec_in: 0, rec_out: ends, lane: 1 }), ''].join('\n'));
    fs.writeFileSync(path.join(at, 'PIECES.tsv'), `table\tfile\tfrom\tto\twhat\tfcp\n${piece ? `WEEKEND.tsv\tpieces/${piece}.mp4\t0\t96\tbrighter\t\n` : ''}`);
    return at;
  };
  const [one, longer, brighter] = [cut('one', 192), cut('longer', 240), cut('brighter', 192, 'bright')];
  const asked = (to, from_frame, to_frame) => compareSentFilms({ prevDir: one, curDir: to, declared: [{ part: 'Weekend', from_frame, to_frame }] });
  assert.equal(asked(longer, 192, 240).declared_ok, true, 'the song and the shot changed only from their old end on');
  assert.deepEqual(asked(longer, 0, 96).undeclared_changes.map((c) => c.row), ['A1', 'V2']);
  assert.equal(asked(brighter, 96, 192).declared_ok, false);
  assert.deepEqual(asked(brighter, 96, 192).undeclared_changes.map((c) => [c.kind, c.row, c.change, c.note]), [['piece', 'bright.mp4', 'new', 'brighter']]);
  assert.equal(asked(brighter, 0, 96).declared_ok, true);
});

test('a shot put in at the start is the one change to say: what only comes later by it is as it was', () => {
  const dir = tempDir('cut0-comes-later-');
  const row = (r) => EDIT_TABLE_COLUMNS.map((c) => r[c] ?? '').join('\t');
  // by: how much later the old film begins; song: how much later its song does; second: how long its second shot is.
  const cut = (name, { by = 0, song = by, second = 96, piece = by } = {}) => {
    const at = path.join(dir, name); fs.mkdirSync(at);
    const end = by + 96 + second;
    fs.writeFileSync(path.join(at, 'WEEKEND.tsv'), [EDIT_TABLE_COLUMNS.join('\t'),
      ...(by ? [row({ kind: 'pic', row: 'V0', file: 'c.mov', src_in: 2, src_out: 2 + by / 24, rec_in: 0, rec_out: by, lane: 0 })] : []),
      row({ kind: 'pic', row: 'V1', file: 'a.mov', src_in: 0, src_out: 4, rec_in: by, rec_out: by + 96, lane: 0 }),
      row({ kind: 'pic', row: 'V2', file: 'b.mov', src_in: 0, src_out: second / 24, rec_in: by + 96, rec_out: end, lane: 0 }),
      row({ kind: 'pic', row: 'V3', file: 'a.mov', src_in: 5, src_out: 7, rec_in: end, rec_out: end + 48, lane: 0 }),
      row({ kind: 'snd', row: 'A1', file: 'song.m4a', src_in: 0, src_out: 6, rec_in: song, rec_out: song + 144, lane: 1, keys: `${song + 24}:0;${song + 48}:-12` }), ''].join('\n'));
    fs.writeFileSync(path.join(at, 'PIECES.tsv'), `table\tfile\tfrom\tto\twhat\tfcp\nWEEKEND.tsv\tpieces/bright.mp4\t${piece}\t${piece + 96}\tbrighter\t\n`);
    return at;
  };
  const one = cut('one');
  const asked = (to, ...stretches) => compareSentFilms({ prevDir: one, curDir: to, declared: stretches.map(([from_frame, to_frame]) => ({ part: 'Weekend', from_frame, to_frame })) }).undeclared_changes.map((c) => [c.row, c.change]);
  assert.deepEqual(asked(cut('later', { by: 48 }), [0, 48]), [], 'two seconds at the start, and all the rest two seconds later');
  assert.deepEqual(asked(cut('both', { by: 48, second: 72 }), [0, 48], [144, 240]), [], 'and a shorter shot after it, which takes a second back');
  // Nothing is let through that is no such thing.
  assert.deepEqual(asked(cut('not-said', { by: 48 }), [500, 600]), [['V0', 'new']], 'what came in was not said: it is named, and not all that it moved');
  assert.deepEqual(asked(cut('song', { by: 48, song: 24 }), [0, 48]), [['A1', 'moved']], 'a song that moved by another length');
  assert.deepEqual(asked(cut('piece', { by: 48, piece: 60 }), [0, 48]).map((x) => x[0]), ['bright.mp4', 'bright.mp4'], 'and so of a piece');
});

test('a list numbered afresh is the same list: a row is known by what it shows and when, not by its name', () => {
  const dir = tempDir('cut0-numbered-afresh-');
  // Two shots of one clip after another, so that a name of the one list stands for another place of the same clip in the other.
  const shot = (file, src_in, seconds, more = {}) => ({ kind: 'pic', file, src_in, src_out: src_in + seconds, frames: seconds * 24, lane: 0, ...more });
  const old = [shot('a.mov', 0, 4), shot('b.mov', 0, 2), shot('b.mov', 5, 3), { kind: 'title', frames: 48, note: 'The end' }];
  const cut = (name, shots, names = shots.map((_, i) => `V${i + 1}`)) => {
    const at = path.join(dir, name); fs.mkdirSync(at);
    let from = 0;
    const rows = shots.map(({ frames, ...r }, i) => { const x = { ...r, row: names[i], rec_in: from, rec_out: from + frames }; from += frames; return x; });
    fs.writeFileSync(path.join(at, 'WEEKEND.tsv'), [EDIT_TABLE_COLUMNS, ...rows.map((r) => EDIT_TABLE_COLUMNS.map((c) => r[c] ?? ''))].map((c) => c.join('\t')).join('\n') + '\n');
    return at;
  };
  const one = cut('one', old);
  const against = (to, ...said) => { const x = compareSentFilms({ prevDir: one, curDir: to, declared: said.map(([from_frame, to_frame]) => ({ part: 'Weekend', from_frame, to_frame })) }); return { all: x.shot_changes.map((c) => [c.row, c.change, ...(c.prev_row ? [c.prev_row] : [])]), left: x.undeclared_changes.map((c) => [c.row, c.change]) }; };
  assert.deepEqual(against(cut('renamed', old, ['S1', 'S2', 'S3', 'V4'])).all, [], 'other names and nothing else');
  const first = [shot('c.mov', 2, 2), ...old];
  assert.deepEqual(against(cut('afresh', first, ['V1', 'V2', 'V3', 'V4', 'V4']), [0, 48]), { all: [['V1', 'new'], ['V2', 'moved', 'V1'], ['V3', 'moved', 'V2'], ['V4', 'moved', 'V3'], ['V4', 'moved']], left: [] }, 'one shot at the start, and the rest two seconds later under other names');
  // What did change is still said, under whatever name.
  assert.deepEqual(against(cut('other-place', [old[0], shot('b.mov', 1, 2), ...old.slice(2)], ['S1', 'S2', 'S3', 'V4']), [500, 600]).left, [['S2', 'adjusted']], 'the same shot by the order of the pictures, at another place in its clip');
  assert.deepEqual(against(cut('title-renamed', old, ['V1', 'V2', 'V3', 'V9']), [500, 600]).left, [], 'the same words at the same place are the same title');
  assert.deepEqual(against(cut('other-title', [...old.slice(0, 3), { ...old[3], note: 'The start' }], ['V1', 'V2', 'V3', 'V9']), [500, 600]).left.sort(), [['V4', 'gone'], ['V9', 'new']], 'a title is not known by its place alone');
});

test('what was not said is never let through, also where the lists name files alone and no clip of cut0', () => {
  const dir = tempDir('cut0-not-said-');
  const pic = (row, file, from, to, more = {}) => ({ kind: 'pic', row, file, src_in: 0, src_out: (to - from) / 24, rec_in: from, rec_out: to, lane: 0, ...more });
  const film = (more = {}) => [pic('S1', 'a.mp4', 0, 48), pic('S2', more.second ?? 'b.mp4', 48, 96), { kind: 'title', row: 'T1', rec_in: 0, rec_out: 24, lane: 1, note: more.words ?? 'Day one' },
    { kind: 'snd', row: 'M1', file: more.song ?? 'music/one.wav', src_in: 0, src_out: 20, rec_in: 0, rec_out: 480, lane: 1, ...more.sound }];
  let n = 0;
  const cut = (rows) => {
    const at = path.join(dir, `cut-${n += 1}`); fs.mkdirSync(at);
    fs.writeFileSync(path.join(at, 'ONE.tsv'), [EDIT_TABLE_COLUMNS, ...rows.map((r) => EDIT_TABLE_COLUMNS.map((c) => r[c] ?? ''))].map((c) => c.join('\t')).join('\n') + '\n');
    return at;
  };
  const left = (rows, said, was = film()) => compareSentFilms({ prevDir: cut(was), curDir: cut(rows), declared: said }).undeclared_changes.map((c) => [c.row, c.change]).sort();
  const one = (from_frame, to_frame) => [{ part: 'One', from_frame, to_frame }];
  assert.deepEqual(left(film(), one(0, 1)), []);
  assert.deepEqual(left(film({ second: 'c.mp4' }), one(0, 1)), [['S2', 'gone'], ['S2', 'new']], 'another clip in the same place, under the same name');
  assert.deepEqual(left(film({ song: 'music/two.wav' }), one(0, 1)), [['M1', 'gone'], ['M1', 'new']]);
  assert.deepEqual(left(film({ second: 'two/b.mp4' }), one(0, 1), film({ second: 'one/b.mp4' })), [['S2', 'adjusted']], 'two cameras, one file name');
  assert.deepEqual(left(film({ second: './b.mp4' }), one(0, 1)), [], 'the same file, written another way');
  assert.deepEqual(left(film({ words: 'Day two' }), one(40, 41)), [['T1', 'adjusted']]);
  assert.deepEqual(left(film({ sound: { channels: 'L' } }), one(0, 1)), [['M1', 'adjusted']]);
  // A swapped clip behind a shot that was put in: it comes later by just as much, and is another all the same.
  const later = (second) => [pic('S0', 'z.mp4', 0, 48), pic('S1', 'a.mp4', 48, 96), pic('S2', second, 96, 144)];
  const short = film().slice(0, 2);
  assert.deepEqual(left(later('b.mp4'), one(0, 48), short), []);
  assert.deepEqual(left(later('c.mp4'), one(0, 48), short), [['S2', 'gone'], ['S2', 'new']]);
  // What a song leaves silent is changed too.
  const half = film({ sound: { src_in: 10, rec_in: 240 } });
  assert.deepEqual(left(half, one(240, 480)), [['M1', 'shorter']]);
  assert.deepEqual(left(half, one(0, 480)), []);
  // A step, which is two marks at one frame, and another change after it.
  const steps = film({ sound: { keys: '0:0;48:0;48:-20;150:-20;200:-20' } });
  const slides = film({ sound: { keys: '0:0;48:-20;150:-20;200:-5' } });
  assert.deepEqual(left(slides, one(150, 480), steps), [['M1', 'adjusted']]);
  assert.deepEqual(left(slides, [...one(0, 48), ...one(150, 480)], steps), []);
  // By the clock of the film as by that of the part.
  const shorter = [pic('S1', 'a.mp4', 0, 48)]; const long = [pic('S1', 'a.mp4', 0, 96)];
  for (const part of [{ part: 'One' }, {}]) {
    assert.deepEqual(left(shorter, [{ ...part, from_frame: 40, to_frame: 60 }], long), [['S1', 'shorter']]);
    assert.deepEqual(left(shorter, [{ ...part, from_frame: 48, to_frame: 96 }], long), []);
  }
});

test('a song that steps back at the end has changed there and nowhere else, and what was not said is named with its frames', async () => {
  const dir = tempDir('cut0-steps-back-');
  const song = { kind: 'snd', row: 'A1', file: 'song.m4a', src_in: 0, src_out: 40, rec_in: 0, rec_out: 960, lane: 1, level_db: -3 };
  const cut = (name, more) => {
    const at = path.join(dir, name); fs.mkdirSync(at);
    fs.writeFileSync(path.join(at, 'WEEKEND.tsv'), [EDIT_TABLE_COLUMNS, ...[{ kind: 'pic', row: 'V1', file: 'a.mov', src_in: 0, src_out: 40, rec_in: 0, rec_out: 960, lane: 0 }, { ...song, ...more }].map((r) => EDIT_TABLE_COLUMNS.map((c) => r[c] ?? ''))].map((r) => r.join('\t')).join('\n'));
    return at;
  };
  const one = cut('one', {});
  const left = (to, from_frame, to_frame, prevDir = one) => compareSentFilms({ prevDir, curDir: to, declared: [{ part: 'Weekend', from_frame, to_frame }] }).undeclared_changes.map((c) => [c.row, ...(c.changed ?? [])]);
  const back = cut('back', { keys: '800:0;860:-9' });
  assert.deepEqual(left(back, 800, 960), []);
  assert.deepEqual(left(back, 820, 960), [['A1', 800, 960]], 'it begins to step back before that');
  assert.deepEqual(left(cut('dips', { keys: '100:0;110:-6;200:-6;210:0' }), 100, 210), [], 'down and up again');
  assert.deepEqual(left(cut('dips-later', { keys: '800:0;860:-9;900:-9;930:-20' }), 860, 960, back), [], 'only from where the two are not alike');
  // In two places: each is said, and what lies between them is as it was.
  const twice = cut('twice', { keys: '100:0;110:-6;200:-6;210:0;700:0;710:-9;780:-9;790:0' });
  const said = (...declared) => compareSentFilms({ prevDir: one, curDir: twice, declared: declared.map(([from_frame, to_frame]) => ({ part: 'Weekend', from_frame, to_frame })) }).undeclared_changes;
  assert.deepEqual(said([100, 210], [700, 790]), []);
  assert.equal(undeclaredLine(said([100, 210])[0]), 'WEEKEND:700-790 A1 (up to 9.0 dB softer)');
  assert.equal(undeclaredLine(said([0, 1])[0]), 'WEEKEND:100-210,WEEKEND:700-790 A1 (up to 6.0 dB softer, up to 9.0 dB softer)');
  assert.deepEqual(left(cut('fades', { fade_out: 48 }), 912, 960), []);
  assert.deepEqual(left(cut('fades-in', { fade_in: 24 }), 0, 24), []);
  assert.deepEqual(left(cut('quieter', { level_db: -6 }), 800, 960), [['A1', 0, 960]], 'all of it is quieter');
  assert.deepEqual(left(cut('other', { keys: '800:0;860:-9', src_in: 1 }), 800, 960), [['A1', 0, 960]], 'another place in the song is another song');
});
