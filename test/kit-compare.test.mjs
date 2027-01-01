// A picture that was built is held against real ones of the same thing: how saturated each colour is and how dark and how light it gets, and what of it lies
// outside of all the real ones. The pictures are drawn here, so what each of them has is known.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { before, test } from 'node:test';
import { tmpDir } from './helpers.mjs';
import { compareIn, specOf } from '../src/kit/compare.mjs';
import { initFilmKit } from '../src/kit/init.mjs';
import { measured, pictureOf } from '../src/picture-against.mjs';
import { MAC, broughtTo } from '../src/kit/render-part.mjs';
import { DAEMON, extractorActor, openStore } from '../src/store.mjs';

const ff = (...args) => execFileSync('ffmpeg', ['-nostdin', '-v', 'error', '-y', ...args]); const AS = 'scale=out_color_matrix=bt709:out_range=tv,setparams=color_primaries=bt709:color_trc=bt709:colorspace=bt709:range=tv'; const H264 = ['-c:v', 'libx264', '-crf', '4', '-pix_fmt', 'yuv420p', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-colorspace', 'bt709'];
// Half of it a green of one saturation, and a dark, a light and a red stripe beside it, the same red in all.
const GREEN = { 80: '0x1F991F', 40: '0x5C995C', 30: '0x6B996B' }; const grey = (v) => `0x${v.toString(16).padStart(2, '0').repeat(3)}`;
const scene = (green, dark, light, more = '') => `color=c=${GREEN[green]}:s=1200x800:r=24:d=4,format=gbrp,drawbox=x=0:y=0:w=240:h=800:color=${grey(dark)}:t=fill,drawbox=x=240:y=0:w=240:h=800:color=${grey(light)}:t=fill,drawbox=x=480:y=0:w=120:h=800:color=0xB35959:t=fill${more}`;
let dir; let film; let store; const id = { one: 'a0000000000000001', two: 'a0000000000000002', kept: 'a0000000000000003' }; const at = (n) => path.join(dir, n);
before(() => {
  dir = tmpDir('kit-compare'); film = at('film'); initFilmKit(film, { title: 'Made up', project: 'made', fps: '24', parts: ['Opening'] });
  const still = (name, ...x) => ff('-f', 'lavfi', '-i', scene(...x), '-frames:v', '1', at(name)); still('built.png', 80, 60, 140); still('tree-1.png', 30, 30, 200); still('tree-2.png', 40, 24, 210); still('kept.png', 30, 30, 200);
  // Two seconds as the first real one, and then the green of the built one, but for its right half.
  ff('-f', 'lavfi', '-i', scene(30, 30, 200, ",drawbox=x=600:y=0:w=300:h=800:color=0x1F991F:t=fill:enable='gte(t,2)'"), '-vf', AS, ...H264, at('walk.mp4'));
  store = openStore(at('cut0.db')); store.createProject(DAEMON, { id: 'made', title: 'Made up' }); const add = (k, file, type, probe) => store.recordAsset(extractorActor('probe', 'made', 'test'), 'made', { id: id[k], path: at(file), type, probe: { width: 1200, height: 800, ...probe } });
  add('one', 'tree-1.png', 'image', {}); add('two', 'walk.mp4', 'video', { duration: 4, rate: '24' }); add('kept', 'kept.png', 'image', {}); store.hold(DAEMON, { asset: id.kept, hold: true, project: 'made' });
});
const ask = (made, ...real) => compareIn(store, 'made', film, { made: at(made), real });

test('what lies outside of all the real ones is said with how far, and what lies among them or is too little is named as that', async (t) => {
  const r = await ask('built.png', 'tree-1.png', at('tree-2.png')); t.diagnostic(r.line);
  assert.deepEqual(r.outside.map((x) => [x.what, Math.round(x.made), Math.round(x.from), Math.round(x.to), x.times]), [['Green', 80, 30, 40, 2]]); assert.deepEqual([r.inside, r.unsaid], [['Red'], ['Orange and yellow', 'Blue', 'Purple and pink']]);
  assert.deepEqual([r.light.dark, r.light.bright, r.light.darks, r.light.brights], [60, 140, [24, 30], [200, 210]]); assert.ok(r.light.times < 1);
  assert.equal(r.line, `built.png, held against 2 real pictures (tree-1.png; tree-2.png):
  Green: saturation 80 of 100, and 30 to 40 in the real ones: 2 times the highest of them.
  Light: its darkest tenth is 60 of 255 and its brightest 140, and 24 to 30 and 200 to 210 in the real ones: it is flatter than each of them.
  As in the real ones: the saturation of red.
  Too little of it in one or the other to say: orange and yellow, blue, purple and pink.
Only the saturation of each colour and the light are measured, so this is no word on whether it looks real.`);
  const one = await ask('tree-2.png', id.one); assert.match(one.line, /^ {2}Green: saturation 40 of 100, and 30 in the real one: 1\.3 times that\.$/m); assert.match(one.line, /^ {2}Light: its darkest tenth is 24 of 255 and its brightest 210, and 30 and 200 in the real one\.$/m); assert.match(one.line, /^With one real picture nobody knows how far real ones lie apart/m);
});

test('a real one is also a clip by its name or its id, at a second and in a part, and a film is measured in its middle where no second is said', async () => {
  const green = async (spec) => Math.round((await ask('built.png', spec)).real[0].colours.Green.saturation); const near = (a, b, what) => assert.ok(Math.abs(a - b) <= 3, `${what}: ${a}, and it is ${b}`);
  near(await green('walk.mp4:1'), 30, 'by its name at 1 s'); near(await green(`${id.two}:3@0.5,0,0.75,1`), 80, 'by its id at 3 s, in the part that is another green'); near(await green('walk.mp4:3@0.75,0,1,1'), 30, 'in the part beside it');
  assert.equal((await ask('built.png', 'walk.mp4')).real[0].at, 2);
});

test('a clip that was filmed in HDR is measured in the ordinary colours it has in every film that is made of it', async (t) => {
  ff(...MAC, '-i', at('walk.mp4'), '-t', '1', '-vf', `${broughtTo('hlg', { light: 'sdr', isImage: false, matrix: 'bt709', range: 'tv' }).join(',')},format=yuv420p10le`, '-c:v', 'libx265', '-preset', 'ultrafast', '-x265-params', 'log-level=error:crf=6:colorprim=bt2020:transfer=arib-std-b67:colormatrix=bt2020nc', '-color_primaries', 'bt2020', '-color_trc', 'arib-std-b67', '-colorspace', 'bt2020nc', '-tag:v', 'hvc1', at('phone.mov'));
  // The same picture by the Mac's own player, and as its numbers stand in the file.
  ff('-hwaccel', 'videotoolbox', '-hwaccel_output_format', 'videotoolbox_vld', '-ss', '0.5', '-i', at('phone.mov'), '-frames:v', '1', '-vf', 'scale_vt=w=1200:h=800:color_matrix=bt709:color_primaries=bt709:color_transfer=bt709,hwdownload,format=p010le,format=gbrp', at('seen.png')); const raw = measured(await pictureOf(at('phone.mov'), { at: 0.5 }));
  const [r, seen] = (await ask('built.png', at('phone.mov:0.5'), at('seen.png'))).real; t.diagnostic(JSON.stringify([r, seen, raw].map((x) => [x.dark, x.bright, x.colours.Green.saturation].map(Math.round))));
  for (const k of ['dark', 'bright']) assert.ok(Math.abs(r[k] - seen[k]) <= 6, `${k}: ${r[k]}, and seen it is ${seen[k]}`); assert.ok(Math.abs(r.colours.Green.saturation - seen.colours.Green.saturation) <= 4); assert.ok(Math.abs(raw.colours.Green.saturation - seen.colours.Green.saturation) > 6 || Math.abs(raw.bright - seen.bright) > 12, 'its numbers are other ones');
});

test('of what the person holds back nothing is measured, and what names no picture is said in one line', async () => {
  const said = (made, ...real) => assert.rejects(() => compareIn(store, 'made', film, { made, real }), (e) => { said.line = e.message; return true; }); const why = async (...a) => { await said(...a); return said.line; }; const built = at('built.png');
  assert.equal(await why(built, 'kept.png'), 'No clip of this film is called kept.png. cut0 kit clips ' + film + ' lists their names.'); assert.equal(await why(built, at('kept.png')), `The person holds ${at('kept.png')} back, so nothing is measured of it.`);
  store.hold(DAEMON, { asset: id.two, hold: [[0, 1.5]], project: 'made' }); assert.match(await why(built, 'walk.mp4:1'), /^The person holds walk\.mp4 at 1 s back/); assert.equal((await ask('built.png', 'walk.mp4:1.6')).real.length, 1);
  assert.match(await why(null, 'tree-1.png'), /^Say which picture was built: --made tree\.png\./); assert.match(await why(built), /^Say what it is held against: --real/); assert.equal(await why('nothing.png', 'tree-1.png'), 'There is no file nothing.png.'); assert.match(await why(built, 'walk.mp4:9'), /^walk\.mp4 is 4 s long, and 9 s is after its end\.$/);
  for (const bad of ['tree.mp4:8@0.2,0.1', 'tree.png@0.8,0,0.2,1', 'tree.png@0,0,2,1']) assert.throws(() => specOf(bad), /names no picture\. Write it as tree\.mp4/, bad); assert.deepEqual(specOf('a b: c.mov:2.5@0,0.1,1,0.9'), { said: 'a b: c.mov:2.5@0,0.1,1,0.9', name: 'a b: c.mov', at: 2.5, part: [0, 0.1, 1, 0.9] });
});

test('the command says the same, and writes nothing into the folder of the film', () => {
  const all = () => fs.readdirSync(film, { recursive: true }).sort(); const was = all();
  const r = spawnSync(process.execPath, [path.join(import.meta.dirname, '../bin/cut0.mjs'), 'kit', 'compare', film, '--made', at('built.png'), '--real', 'tree-1.png', '--real', 'walk.mp4:1.8', '--data', dir, '--keys', at('keys'), '--project', 'made'], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr); assert.match(r.stdout, /^built\.png, held against 2 real pictures \(tree-1\.png; walk\.mp4 at 1\.8 s\):\n {2}Green: saturation 80 of 100/); assert.deepEqual(all(), was);
});
