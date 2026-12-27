// A finished file against the cut that was sent: a right one passes in any size and codec, and of a wrong one it is said
// from when to when it is off, and in what. The film is made here: three shots (one with much in it, one of flat colours, one
// dark and grainy) with a song, a sea and a voice.
import { before, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { waitFor } from './helpers.mjs';
import { tempDir } from './temp-folder.mjs';
import { EDIT_TABLE_COLUMNS } from '../src/edit-table.mjs';
import { asSent, pictures, rowsOfLists } from '../src/kit/as-sent.mjs';
import { buildKitExport } from '../src/kit/export.mjs';
import { initFilmKit } from '../src/kit/init.mjs';
import { buildKitPreview } from '../src/kit/preview.mjs';
import { withQos } from '../src/media.mjs';

const dir = tempDir('as-sent');
const at = (f) => path.join(dir, f);
const ff = (...a) => execFileSync('ffmpeg', ['-nostdin', '-v', 'error', '-y', ...a], { cwd: dir });
const N = 24; // pictures of each shot
const AS_IT_IS = 'crop=640:360:32:18';
const SOUNDS = [['song.wav', 0, 3, 0], ['sea.wav', 0.5, 2, -6], ['voice.wav', 1.5, 2.9, -3]];
const rowsOf = (list) => list.map(([f, from, to, db], i) => ({ row: `A${i + 1}`, note: path.parse(f).name, at_s: from, args: ['-t', String(to - from), '-i', at(f), '-af', `volume=${db}dB`] }));
const rows = rowsOf(SOUNDS);
const shots = [0, 1, 2].map((i) => ({ row: `V${i + 1}`, from_s: (i * N) / 24, to_s: ((i + 1) * N) / 24 }));

// One movie of the film. v: what is done to the picture of each shot; long: how many pictures each has; sounds: as SOUNDS.
// What a wrong one has right is taken over from the cut as it is.
function film(out, { v = null, long = null, sounds = null, size = null, post = null, how = ['-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '14'] } = {}) {
  const seen = v || long || size || post || !fs.existsSync(at('cut.mp4')) || how[1] !== 'libx264';
  const heard = sounds || !fs.existsSync(at('cut.mp4'));
  const of = sounds ?? SOUNDS;
  ff('-i', 's1.mkv', '-i', 's2.mkv', '-i', 's3.mkv', ...of.flatMap((s) => ['-i', s[0]]), ...(seen && heard ? [] : ['-i', 'cut.mp4']), '-filter_complex', [
    ...(seen ? [...(v ?? [AS_IT_IS, AS_IT_IS, AS_IT_IS]).map((x, i) => `[${i}:v]trim=end_frame=${(long ?? [N, N, N])[i]},${x},setsar=1[v${i}]`),
      `[v0][v1][v2]concat=n=3:v=1${size ? `,scale=${size}` : ''}${post ? `,${post}` : ''}[v]`] : []),
    ...(heard ? [...of.map(([, from, to, db], i) => `[${i + 3}:a]atrim=duration=${to - from},volume=${db}dB,adelay=${Math.round(from * 48000)}S:all=1[a${i}]`),
      `${of.map((_, i) => `[a${i}]`).join('')}amix=inputs=${of.length}:normalize=0,apad=whole_dur=3,atrim=end=3[a]`] : []),
  ].join(';'), '-map', seen ? '[v]' : `${3 + of.length}:v`, '-map', heard ? '[a]' : `${3 + of.length}:a`,
  ...(seen ? how : ['-c:v', 'copy']), ...(heard ? ['-c:a', 'aac', '-b:a', '256k'] : ['-c:a', 'copy']), ...(seen ? ['-colorspace', 'bt709', '-color_range', 'tv'] : []), out);
  return at(out);
}
// As cut0 kit runs it: somebody waits for it.
const held = (file, more) => withQos('nice', () => asSent({ cut: at('cut.mp4'), file, rows, shots, name: 'cut-1', ...more }));
const shot = (i, x) => ({ v: [0, 1, 2].map((k) => (k === i ? x : AS_IT_IS)) });

before(() => {
  const keep = ['-c:v', 'ffv1', '-pix_fmt', 'yuv420p'];
  ff('-f', 'lavfi', '-i', 'mandelbrot=s=704x396:r=24:start_scale=0.4:end_scale=0.05:end_pts=60', '-frames:v', '26', ...keep, 's1.mkv');
  ff('-f', 'lavfi', '-i', 'testsrc2=s=704x396:r=24', '-frames:v', '26', '-vf', 'eq=brightness=-0.1:contrast=0.7', ...keep, 's2.mkv');
  ff('-f', 'lavfi', '-i', 'gradients=s=704x396:r=24:c0=0x101828:c1=0x283040:x0=0:y0=0:x1=700:y1=390:speed=0.01:seed=7', '-frames:v', '26', '-vf', 'noise=alls=14:allf=t:all_seed=5,drawbox=x=300:y=120:w=90:h=160:color=0x555044:t=fill', ...keep, 's3.mkv');
  const sound = (from, to) => ff('-f', 'lavfi', '-i', from, '-ac', '2', to);
  sound("aevalsrc='0.12*(sin(2*PI*220*t)+sin(2*PI*277*t)+sin(2*PI*330*t))*(0.4+0.6*exp(-4*mod(t,0.5)))+0.08*sin(2*PI*(440+110*floor(mod(t,3)))*t)':s=48000:d=3", 'song.wav');
  sound('anoisesrc=color=pink:r=48000:d=3:seed=3:a=0.25', 'sea.wav');
  sound("aevalsrc='0.3*sin(2*PI*150*t+3*sin(2*PI*5*t))*pow(max(0,sin(2*PI*2.3*t)),2)':s=48000:d=3", 'voice.wav');
  film('cut.mp4', { how: ['-c:v', 'libx264', '-preset', 'veryfast', '-crf', '21'] });
});

test('a finished file that is as the cut passes, in another size and another codec', async () => {
  for (const [name, how] of [['large.mp4', { size: '1280:720' }], ['small.mp4', { size: '480:270' }], ['whole.mov', { how: ['-c:v', 'prores_ks', '-profile:v', '2'] }]]) {
    const r = await held(film(name, how));
    assert.equal(r.ok, true, `${name}: ${r.line}`);
    assert.equal(r.line, 'all 72 pictures and the sound are as in cut-1');
  }
});

test('where one of the two films cannot be read, the reading of the other ends with it', async () => {
  fs.writeFileSync(at('broken.mp4'), 'This is no film.'.repeat(1000));
  await assert.rejects(() => withQos('nice', () => pictures(at('cut.mp4'), at('broken.mp4'), { W: 320, H: 180, fps: 24, colours: true })), /ffmpeg exited/);
  // Held up with nobody to read it, it would keep cut0 kit export from ever ending.
  await waitFor(() => !process.getActiveResourcesInfo().includes('ProcessWrap'), { timeoutMs: 15000 });
});

test('a clip that stands with bars is as in the cut in the size the film is made in, and one that was moved is not', async () => {
  const root = at('bars');
  initFilmKit(root, { title: 'Made up', fps: '24', parts: ['Opening'], width: 1080, height: 1920 });
  // Wide clips in an upright film: their edges lie across, and end on other dots in the small cut than in the large file.
  const clip = (out, size, from) => ff('-f', 'lavfi', '-i', `${from}=s=${size}:r=24`, '-frames:v', '26', '-vf', 'eq=brightness=0.3:contrast=0.6', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '16', '-pix_fmt', 'yuv420p', out);
  clip('band.mp4', '1280x360', 'testsrc2'); clip('wide.mp4', '1440x810', 'mandelbrot');
  const lay = (more = {}) => fs.writeFileSync(path.join(root, 'film/v1/OPENING.tsv'), `${[EDIT_TABLE_COLUMNS, ...[['band.mp4', {}], ['wide.mp4', {}], ['wide.mp4', { scale: 80, ...more }]].map(([file, x], i) => {
    const r = { kind: 'pic', row: `V${i + 1}`, file: at(file), src_in: 0, src_out: 1, rec_in: i * 24, rec_out: (i + 1) * 24, lane: 0, level_db: 'mute', framing: 'fit', ...x };
    return EDIT_TABLE_COLUMNS.map((c) => r[c] ?? '');
  })].map((r) => r.join('\t')).join('\n')}\n`);
  lay();
  await withQos('nice', () => buildKitPreview(root, { name: 'cut-1', sent: true, told: 'All of it.', clock: false }));
  for (const how of [{ res: '1080p' }, { res: '1080p', codec: 'prores' }]) {
    const { line } = await withQos('nice', () => buildKitExport(root, { name: how.codec ?? 'right', ...how }));
    assert.match(line, /\| verify: PASS, all 72 pictures/, line);
  }
  lay({ pos_y: 12 });
  const wrong = async () => (await withQos('nice', () => buildKitExport(root, { name: 'wrong' }))).line;
  const line = await wrong();
  assert.match(line, /One thing is not as in cut-1\. 0:02 to 0:03 \(V3\): the picture stands 1[0-4] dots higher/);
  assert.doesNotMatch(line, /an earlier cut0/);
  // A cut that an earlier cut0 made can differ in what nobody changed: that is said with it.
  const note = path.join(root, 'renders/cut-1.mp4.kit.json'); const { made, ...before } = JSON.parse(fs.readFileSync(note, 'utf8')); assert.ok(made > 0);
  fs.writeFileSync(note, JSON.stringify(before));
  assert.match(await wrong(), /cut-1 was made by an earlier cut0, which made some sounds and photographs otherwise, so what is told here can be that alone/);
});

test('a wall or a dark night with nothing but grain in it, and a picture that is all fine detail, are as in the cut', async () => {
  const root = at('plain');
  initFilmKit(root, { title: 'Made up', fps: '24', parts: ['Opening'], width: 1920, height: 1080 });
  const clip = (out, from, vf) => ff('-f', 'lavfi', '-i', from, '-frames:v', '14', '-vf', `${vf},format=yuv420p`, '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '15', out);
  clip('wall.mp4', 'color=c=0x8a8f94:s=1920x1080:r=24', 'noise=alls=22:allf=t:all_seed=5'); clip('night.mp4', 'color=c=0x06070a:s=1920x1080:r=24', 'noise=alls=26:allf=t:all_seed=6');
  clip('sand.mp4', 'cellauto=rule=30:s=240x136:r=24:random_seed=3', 'loop=loop=-1:size=1,scale=1920:1080:flags=bicubic'); clip('bricks.mp4', 'color=c=0x808890:s=1920x1080:r=24', Array.from({ length: 24 }, (_, i) => `drawbox=x=${500 + (i % 12) * 80}:y=${480 + Math.floor(i / 12) * 90}:w=${14 + (i * 7) % 40}:h=54:color=white:t=fill`).join(','));
  const lay = (more = {}) => fs.writeFileSync(path.join(root, 'film/v1/OPENING.tsv'), `${[EDIT_TABLE_COLUMNS, ...[['wall.mp4', {}], ['night.mp4', {}], ['sand.mp4', { scale: 121, pos_y: 17 }], ['bricks.mp4', { scale: 113, pos_x: 21, pos_y: 9, ...more }]].map(([file, x], i) => {
    const r = { kind: 'pic', row: `V${i + 1}`, file: at(file), src_in: 0, src_out: 0.5, rec_in: i * 12, rec_out: (i + 1) * 12, lane: 0, level_db: 'mute', ...x };
    return EDIT_TABLE_COLUMNS.map((c) => r[c] ?? '');
  })].map((r) => r.join('\t')).join('\n')}\n`);
  lay();
  await withQos('nice', () => buildKitPreview(root, { name: 'cut-1', sent: true, told: 'All of it.', clock: false }));
  const { line } = await withQos('nice', () => buildKitExport(root, { name: 'right' }));
  assert.match(line, /\| verify: PASS, all 48 pictures/, line);
  // Another wall is no grain, and neither is what stands before it.
  lay({ file: at('wall.mp4') });
  assert.match((await withQos('nice', () => buildKitExport(root, { name: 'wrong' }))).line, /0:01\.5 to 0:02 \(V4\): the picture/);
});

test('ordinary clips in a file made as HLG are as in the cut, however strong their colours, and one that was moved is not', async () => {
  const field = (out, y, size, ...as) => ff('-f', 'lavfi', '-i', 'color=c=0x508c32:s=1920x1080:r=24', '-frames:v', '24', '-vf', `drawbox=x=0:y=${594 + y}:w=864:h=486:c=0xe01818:t=fill,drawbox=x=1200:y=${200 + y}:w=300:h=260:c=0xf0d214:t=fill,vignette=PI/5,gblur=sigma=3,scale=${size}${as.length ? ',format=yuv420p10le,setparams=color_primaries=bt2020:color_trc=arib-std-b67:colorspace=bt2020nc:range=tv' : ',format=yuv420p,setparams=color_primaries=bt709:color_trc=bt709:colorspace=bt709:range=tv'}`, '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '16', ...as, out);
  const hlg = ['-color_primaries', 'bt2020', '-color_trc', 'arib-std-b67', '-colorspace', 'bt2020nc'];
  field('field.mp4', 0, '1280:720');
  for (const [y, says] of [[0, /^all 24 pictures are as in the cut, but for their colours: one of the two is HLG and the other is not$/], [14, /^One thing is not as in the cut\. All of it: the picture stands 1[345] dots lower/]]) {
    field('field-hlg.mp4', y, '1920:1080', ...hlg);
    assert.match((await withQos('nice', () => asSent({ cut: at('field.mp4'), file: at('field-hlg.mp4') }))).line, says, `moved by ${y}`);
  }
});

test('of a picture that is not as it was, it says when and in what', async () => {
  const wrong = [
    ['two dots to the right', shot(1, 'crop=640:360:30:18'), /^One thing is not as in cut-1\. 0:01 to 0:02 \(V2\): the picture stands 2 dots to the right$/],
    ['three dots higher, in the dark', shot(2, 'crop=640:360:32:21'), /^One thing is not as in cut-1\. 0:02 to 0:03 \(V3\): the picture stands 3 dots higher$/],
    ['far lower', shot(1, 'crop=640:360:32:0'), /\(V2\): the picture stands 18 dots lower$/],
    ['larger', shot(1, 'crop=624:351:40:22,scale=640:360'), /\(V2\): the picture .*is 2\.\d% larger$/],
    ['a picture late', shot(0, `tpad=start=1:start_mode=clone,trim=end_frame=${N},${AS_IT_IS}`), /^One thing is not as in cut-1\. 0:00 to 0:01 \(V1\): the picture comes 1 picture late$/],
    ['a cut a picture late', { long: [N + 1, N - 1, N] }, /0:01.*(the cut|the picture) comes 1 picture late/],
    ['another range', { post: 'lutyuv=y=(val-16)*255/219:u=(val-128)*255/224+128:v=(val-128)*255/224+128' }, /contrast/],
    ['other colours', { post: 'scale=in_color_matrix=bt709:out_color_matrix=bt601' }, /has other colours/],
    ['a title that is not in it', { post: "drawbox=x=40:y=300:w=160:h=22:color=white:t=fill:enable='between(n,27,46)'" }, /0:01 to 0:02 \(V2\): the picture shows something else at the bottom left/],
    ['the other way round', shot(1, `hflip,${AS_IT_IS}`), /\(V2\): the picture is another picture altogether$/],
  ];
  for (const [what, how, says] of wrong) {
    const r = await held(film('wrong.mp4', how));
    assert.equal(r.ok, false, `${what} was not seen`);
    assert.match(r.line, says, what);
    assert.ok(r.differs.every((d) => d.of === 'picture'), what);
  }
});

test('where one thing is in the picture again and again it finds how far it was moved, and calls it no picture late', async () => {
  const pattern = (out, y, size) => ff('-f', 'lavfi', '-i', 'testsrc2=s=1920x1080:r=24', '-frames:v', '20', '-vf', `scale=2112:-2,crop=1920:1080:96:${54 - y},scale=${size}:flags=area`, '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '18', '-pix_fmt', 'yuv420p', out);
  pattern('pattern.mp4', 0, '1280:720');
  for (const [y, says] of [[0, /^all 20 pictures are as in the cut$/], [-31, /^One thing is not as in the cut\. All of it: the picture stands 3[0-2] dots higher$/], [31, /^One thing is not as in the cut\. All of it: the picture stands 3[0-2] dots lower$/]]) {
    pattern('moved.mp4', y, '1920:1080');
    assert.match((await withQos('nice', () => asSent({ cut: at('pattern.mp4'), file: at('moved.mp4') }))).line, says, `moved by ${y}`);
  }
});

test('no more than five pictures are looked at to each side, and of one that fits best there it says that it may be more', async () => {
  const turning = (out, late) => ff('-f', 'lavfi', '-i', 'testsrc=s=640x360:r=24,rotate=t*0.6:c=gray,gblur=sigma=3', '-frames:v', '20', '-vf', `trim=start_frame=${10 - late},setpts=PTS-STARTPTS,format=yuv420p`, '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '14', out);
  turning('turning.mp4', 0);
  for (const [late, says] of [[3, /^One thing is not as in the cut\. All of it: the picture comes 3 pictures late$/], [9, /^One thing is not as in the cut\. All of it: the picture comes 5 pictures or more late$/]]) {
    turning('later.mp4', late);
    assert.match((await withQos('nice', () => asSent({ cut: at('turning.mp4'), file: at('later.mp4') }))).line, says);
  }
});

test('of a sound that is not as it was, it says which row and in what', async () => {
  const but = (i, fn) => ({ sounds: SOUNDS.map((s, k) => (k === i ? fn([...s]) : s)).filter(Boolean) });
  const wrong = [
    ['a row that is missing', but(1, () => null), /^One thing is not as in cut-1\. 0:00\.5 to 0:02 \(A2\): A2 \(sea\) is not heard$/],
    ['a row 20 ms late', but(2, ([f, from, to, db]) => [f, from + 0.02, to + 0.02, db]), /^One thing is not as in cut-1\. 0:01\.5 to 0:02\.9 \(A3\): A3 \(voice\) comes 20 thousandths of a second late$/],
    // Moved by more than the check looks at first: by how much it is, and which way, and not that it is gone.
    ['a row 0.4 s late', but(1, ([f, from, to, db]) => [f, from + 0.4, to + 0.4, db]), /\(A2\): A2 \(sea\) comes 400 thousandths of a second late$/],
    ['a row 0.3 s early', but(1, ([f, from, to, db]) => [f, from - 0.3, to - 0.3, db]), /\(A2\): A2 \(sea\) comes 300 thousandths of a second early$/],
    ['a row with another sound in its place', but(2, ([, from, to, db]) => ['sea.wav', from, to, db + 8]), /\(A3\): A3 \(voice\) is not heard there: another sound is, or another piece of it$/],
    ['a row 3 dB louder', but(1, ([f, from, to, db]) => [f, from, to, db + 3]), /\(A2\): A2 \(sea\) is (3|2\.9|3\.1) dB louder$/],
    // The one that is heard over all others, and all the time, is not all of the sound.
    ['the loudest row 3 dB softer', but(0, ([f, from, to, db]) => [f, from, to, db - 3]), /^One thing is not as in cut-1\. All of it \(A1\): A1 \(song\) is (3|2\.9|3\.1) dB softer$/],
    ['the loudest row 20 ms late', but(0, ([f, from, to, db]) => [f, from + 0.02, to, db]), /^One thing is not as in cut-1\. All of it \(A1\): A1 \(song\) comes 20 thousandths of a second late$/],
    ['the loudest row that is missing', but(0, () => null), /^One thing is not as in cut-1\. All of it \(A1\): A1 \(song\) is not heard$/],
    ['all of it softer', { sounds: SOUNDS.map(([f, from, to, db]) => [f, from, to, db - 3]) }, /All of it: all of the sound is 3 dB softer$/],
  ];
  for (const [what, how, says] of wrong) {
    const r = await held(film('wrong.mp4', how));
    assert.equal(r.ok, false, `${what} was not heard`);
    assert.match(r.line, says, what);
    assert.ok(r.differs.every((d) => d.of === 'sound'), what);
  }
  // The same sound laid twice, and the first of the two is gone: not called the second one, come late.
  ff('-i', 'voice.wav', '-t', '0.7', 'word.wav');
  const twice = [['song.wav', 0, 3, 0], ['word.wav', 0.5, 1.2, -3], ['word.wav', 1.7, 2.4, -3]];
  const said = await withQos('nice', async () => asSent({ cut: film('twice.mp4', { sounds: twice }), file: film('once.mp4', { sounds: twice.filter((_, k) => k !== 1) }), rows: rowsOf(twice) }));
  assert.match(said.line, /\(A2\): A2 \(word\) is not heard$/);
  const late = await held((ff('-i', 'large.mp4', '-c:v', 'copy', '-af', 'adelay=20|20,atrim=end=3', '-c:a', 'aac', '-b:a', '256k', 'late.mp4'), at('late.mp4')));
  assert.match(late.line, /All of it: all of the sound comes 20 thousandths of a second late$/);
  ff('-i', 'large.mp4', '-c:v', 'copy', '-af', 'pan=stereo|c0=c0|c1=0*c0', '-c:a', 'aac', '-b:a', '256k', 'side.mp4');
  assert.match((await held(at('side.mp4'))).line, /^One thing is not as in cut-1\. All of it: nothing is heard on the right$/);
  ff('-i', 'large.mp4', '-c:v', 'copy', '-an', 'mute.mp4');
  assert.match((await held(at('mute.mp4'))).line, /it has no sound$/);
});

test('cut0 kit export says so, and that the lists were changed after the cut was sent', async () => {
  const root = at('film');
  initFilmKit(root, { title: 'Made up', fps: '24', parts: ['Opening'] });
  const list = path.join(root, 'film/v1/OPENING.tsv');
  const lay = (more = {}) => fs.writeFileSync(list, `${[EDIT_TABLE_COLUMNS, ...[
    { kind: 'pic', row: 'V1', file: at('s1.mkv'), src_in: 0, src_out: 1, rec_in: 0, rec_out: 24, lane: 0, level_db: 'mute', scale: 110 },
    { kind: 'pic', row: 'V2', file: at('s2.mkv'), src_in: 0, src_out: 1, rec_in: 24, rec_out: 48, lane: 0, level_db: 'mute', scale: 110, ...more },
    { kind: 'snd', row: 'A1', file: at('song.wav'), src_in: 1, src_out: 3, rec_in: 0, rec_out: 48, lane: -1, level_db: 0 },
  ].map((r) => EDIT_TABLE_COLUMNS.map((c) => r[c] ?? ''))].map((r) => r.join('\t')).join('\n')}\n`);
  lay();
  await withQos('nice', () => buildKitPreview(root, { name: 'cut-1', sent: true, told: 'All of it.', clock: false }));
  const right = await withQos('nice', () => buildKitExport(root, { name: 'right', res: '720p' }));
  assert.equal(right.verification.ok, true, right.line);
  assert.match(right.line, /\| verify: PASS, all 48 pictures and the sound are as in cut-1\./);
  lay({ pos_y: 31 });
  const wrong = await withQos('nice', () => buildKitExport(root, { name: 'wrong' }));
  assert.equal(wrong.verification.ok, false);
  assert.match(wrong.line, /\| verify: FAIL\. One thing is not as in cut-1\. 0:01 to 0:02 \(V2\): the picture stands (30|31|32) dots higher\. The lists were changed after cut-1: Opening:24-48 V2/);
  assert.equal(JSON.parse(fs.readFileSync(wrong.report_path, 'utf8')).differs[0].row, 'V2');
  // A cut it is to be held against that is not there is said before anything is made, and is not taken for no cut at all.
  await assert.rejects(() => withQos('nice', () => buildKitExport(root, { name: 'none', previewFile: at('cut-9.mp4') })), (e) => e.message.includes(`there is no file ${at('cut-9.mp4')}. Nothing was made.`));
  assert.deepEqual(fs.readdirSync(path.join(root, 'exports')).filter((f) => f.startsWith('none')), []);
});

test('what is wrong is told by the parts and the pieces that the cut had', async () => {
  const root = at('parts');
  initFilmKit(root, { title: 'Made up', fps: '24', parts: ['Opening', 'Middle', 'Ending'] });
  const v1 = (f) => path.join(root, 'film/v1', f);
  ff('-i', 's1.mkv', '-i', 'voice.wav', '-t', '1', '-c:v', 'copy', '-c:a', 'pcm_s16le', 'says.mkv');
  const lay = (part, file) => fs.writeFileSync(v1(`${part}.tsv`), `${[EDIT_TABLE_COLUMNS, EDIT_TABLE_COLUMNS.map((c) => ({ kind: 'pic', row: 'V1', file: at(file), src_in: 0, src_out: 1, rec_in: 0, rec_out: 24, lane: 0, level_db: 0 })[c] ?? '')].map((r) => r.join('\t')).join('\n')}\n`);
  lay('OPENING', 'says.mkv'); lay('MIDDLE', 's2.mkv'); lay('ENDING', 's3.mkv');
  await withQos('nice', () => buildKitPreview(root, { name: 'cut-1', sent: true, told: 'All of it.', clock: false }));
  const line = async () => (await withQos('nice', () => buildKitExport(root, { name: 'made', res: '720p' }))).line;
  // A piece that came since stands in for the shot that speaks: its voice is what is not heard.
  const pieces = fs.readFileSync(v1('PIECES.tsv'), 'utf8');
  fs.writeFileSync(v1('PIECES.tsv'), `table\tfile\tfrom\tto\twhat\tfcp\nOPENING.tsv\t${at('s1.mkv')}\t0\t24\tThe same without its voice\t\n`);
  assert.match(await line(), /\(Opening V1\): Opening V1 \(its own sound\) is not heard\. The lists were changed after cut-1: Opening:0-24 s1\.mkv \(new/);
  fs.writeFileSync(v1('PIECES.tsv'), pieces);
  // A part that was taken out since: what the cut has there is the Middle.
  const film = fs.readFileSync(v1('FILM.tsv'), 'utf8');
  fs.writeFileSync(v1('FILM.tsv'), film.split('\n').filter((l) => !l.startsWith('Middle')).join('\n'));
  assert.match(await line(), /0:01 to 0:02 \(Middle V1\): the picture .*\. It has the parts Opening, Ending, and cut-1 had Opening, Middle, Ending\. Send a cut of them as they are now/);
});

test('a list of a sent cut that names its files as seen from where the lists lie is listened to all the same, and a file that is gone is said', async () => {
  const root = at('seen-from');
  const [v1, was] = [path.join(root, 'film/v1'), path.join(root, 'film/v1/sent/cut-1')];
  fs.mkdirSync(was, { recursive: true }); fs.mkdirSync(path.join(root, 'Footage'));
  fs.copyFileSync(at('song.wav'), path.join(root, 'Footage/song.wav'));
  const table = path.join(was, 'OPENING.tsv');
  fs.writeFileSync(table, `${[EDIT_TABLE_COLUMNS, ...['../../Footage/song.wav', '../../Footage/gone.wav'].map((file, i) => ({ kind: 'snd', row: `A${i + 1}`, file, src_in: 0, src_out: 2, rec_in: 0, rec_out: 48, lane: -1, level_db: 0 })).map((r) => EDIT_TABLE_COLUMNS.map((c) => r[c] ?? ''))].map((r) => r.join('\t')).join('\n')}\n`);
  const { rows: heard, gone } = await rowsOfLists([{ name: 'Opening', table }], { root, dirs: [v1], fps: 24 });
  assert.deepEqual([heard.map((r) => r.row), gone], [['A1'], ['A2 (../../Footage/gone.wav)']]);
});
