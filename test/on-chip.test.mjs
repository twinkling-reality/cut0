// Pictures decoded by the chip of this Mac beside those of the processor, on clips made here: 10-bit HLG in HEVC as a phone
// films it, upright, upside down and mirrored, dots that are not square, and a rate that varies. The two are to show the same
// moment, the same way up, in the same size and colours. And a file the chip does not do with is read all the same.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { tempDir } from './temp-folder.mjs';
import { ffmpeg, inspect, makePoster, makeProxy, run } from '../src/media.mjs';
import { halves, pictures, refused, rgbOf, shapeOf, wayOf } from '../src/on-chip.mjs';

const MAC = process.platform === 'darwin';
const dir = tempDir('on-chip');
const at = (name) => path.join(dir, name);
const QUIET = ['-nostdin', '-hide_banner', '-loglevel', 'error', '-y'];
const HLG = 'setparams=color_primaries=bt2020:color_trc=arib-std-b67:colorspace=bt2020nc:range=tv';
// A corner of its own colour, so that the way up is seen, and a block that moves, so that the moment is.
const SCENE = (size) => { const [w, h] = size.split('x').map(Number); return `color=0x305070:s=${size}:r=30:d=3,drawbox=x=0:y=0:w=iw/3:h=ih/3:color=0xd04020:t=fill[a];color=0xe0e0a0:s=${w / 8}x${h / 4}:r=30:d=3[b];[a][b]overlay=x='mod(n*24\\,W)':y=H*2/3`; };
before(async () => {
  if (!MAC) return;
  await ffmpeg([...QUIET, '-f', 'lavfi', '-i', `${SCENE('1920x1080')},format=p010le,${HLG}`, '-c:v', 'hevc_videotoolbox', '-profile:v', 'main10', '-b:v', '12M', '-g', '30', '-tag:v', 'hvc1', at('flat.mov')]);
  for (const [name, more] of [['upright.mov', ['-display_rotation', '-90']], ['other.mov', ['-display_rotation', '90']], ['over.mov', ['-display_rotation', '180']], ['mirror.mov', ['-display_hflip']]]) await ffmpeg([...QUIET, ...more, '-i', at('flat.mov'), '-c', 'copy', at(name)]);
  await ffmpeg([...QUIET, '-f', 'lavfi', '-i', `${SCENE('1440x1080')},format=yuv420p,setsar=4/3`, '-c:v', 'h264_videotoolbox', '-b:v', '12M', at('wide-dots.mov')]);
  // Some pictures left out: the rest keep their own times.
  await ffmpeg([...QUIET, '-f', 'lavfi', '-i', `${SCENE('1920x1080')},format=p010le,${HLG},select='not(eq(mod(n\\,7)\\,3)+between(n\\,40\\,52))'`, '-fps_mode', 'passthrough', '-enc_time_base', '1:600', '-video_track_timescale', '600', '-c:v', 'hevc_videotoolbox', '-profile:v', 'main10', '-b:v', '12M', '-g', '30', '-tag:v', 'hvc1', at('varies.mov')]);
  await ffmpeg([...QUIET, '-f', 'lavfi', '-i', `${SCENE('1920x1080')},format=yuv420p,setparams=color_primaries=bt709:color_trc=bt709:colorspace=bt709`, '-c:v', 'hevc_videotoolbox', '-b:v', '12M', '-g', '30', '-tag:v', 'hvc1', at('plain.mov')]);
});
const only = { skip: MAC ? false : 'the chip is a Mac\'s' };
const apart = (a, b) => { let most = 0; let all = 0; for (let y = 0; y + 8 <= a.h; y += 8) for (let x = 0; x + 8 <= a.w; x += 8) for (let c = 0; c < 3; c++) { let d = 0; for (let v = 0; v < 8; v++) for (let u = 0; u < 8; u++) { const i = ((y + v) * a.w + x + u) * 3 + c; d += a.rgb[i] - b.rgb[i]; } most = Math.max(most, Math.abs(d / 64)); all++; } return { most, all }; };

for (const [name, turn] of [['flat.mov', 0], ['upright.mov', 90], ['other.mov', 270], ['over.mov', 180], ['wide-dots.mov', 0], ['varies.mov', 0]]) {
  test(`the chip and the processor show the same: ${name}`, only, async () => {
    assert.equal((await shapeOf(at(name))).turn, turn);
    const take = () => Promise.all([0, 0.51, 1.4, 2.6].map((t) => rgbOf(at(name), { first: ['-ss', String(t), '-t', '0.5'], box: [320, 320] })));
    const chip = await take();
    assert.ok(await shapeOf(at(name)), 'the chip did it, and nothing had to be done again');
    refused(at(name));
    assert.deepEqual(await wayOf(at(name), { long: 320 }), { chip: false, first: [], vf: '' });
    const own = await take();
    chip.forEach((p, i) => {
      assert.deepEqual([p.w, p.h], [own[i].w, own[i].h]);
      const { most, all } = apart(p, own[i]);
      assert.ok(all > 300 && most < 9, `picture ${i}: ${most.toFixed(1)} of 255 apart where it is most`);
    });
    // And it would be seen: the next picture but one is further off than that.
    if (name === 'flat.mov') assert.ok(apart(chip[1], chip[2]).most > 60);
  });
}

test('what the chip cannot take, says something about or leaves empty is read by the processor', only, async () => {
  assert.equal(await shapeOf(at('mirror.mov')), null, 'a mirrored clip');
  assert.ok(await rgbOf(at('mirror.mov'), { first: [], box: [320, 320] }));
  const ways = [];
  const made = (chip) => async (way) => { ways.push(way.chip); return way.chip ? chip() : { stderr: '', got: { by: 'processor' } }; };
  const green = { rgb: Buffer.from(Array.from({ length: 300 }, () => [0, 135, 0]).flat()) };
  for (const [what, chip] of [['throws', () => { throw new Error('no'); }], ['says', () => ({ stderr: 'vt decoder cb: output image buffer is null: -12909', got: { by: 'chip' } })], ['green', () => ({ stderr: '', got: green })], ['none', () => ({ stderr: '', got: null })]]) {
    fs.copyFileSync(at('plain.mov'), at(`${what}.mov`)); ways.length = 0;
    assert.deepEqual(await pictures(at(`${what}.mov`), { long: 320 }, made(chip)), { by: 'processor' }, what);
    assert.deepEqual(ways, [true, false]);
    await pictures(at(`${what}.mov`), { long: 320 }, made(chip));
    assert.deepEqual(ways.slice(2), what === 'none' ? [true, false] : [false], `${what}: not asked again but where it only had no picture`);
  }
  await assert.rejects(pictures(at('plain.mov'), { long: 320 }, async () => { throw Object.assign(new Error('stopped'), { name: 'AbortError' }); }), { name: 'AbortError' });
});

test('made smaller by halves, never under twice what is asked for', () => {
  assert.deepEqual(halves({ width: 3840, height: 2160 }, 320), [[1920, 1080], [960, 540]].filter(([w]) => w >= 640));
  assert.deepEqual(halves({ width: 1918, height: 1078 }, 320), []);
  assert.deepEqual(halves({ width: 640, height: 360 }, 320), []);
});

const seen = async (file) => JSON.parse((await run('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-count_packets', '-show_entries', 'stream=width,height,color_transfer,color_space,nb_read_packets:stream_side_data=rotation', '-of', 'json', file])).stdout).streams[0];
test('the playback copy, the one with a part blacked out and the first picture are made on the chip, upright and whole', only, async () => {
  const folder = at('copies'); const said = []; const log = (l) => said.push(l);
  for (const [name, wide, high, matrix] of [['upright.mov', 1080, 1920, 'bt709'], ['plain.mov', 1920, 1080, 'bt709'], ['varies.mov', 1920, 1080, 'bt709']]) {
    const m = { ...(await inspect(at(name))), path: at(name) }; const source = await seen(at(name));
    const { out, note } = await makeProxy(m, { proxyDir: folder, log });
    const got = await seen(out);
    assert.deepEqual([got.width, got.height, got.color_space, got.nb_read_packets, note], [wide, high, matrix, source.nb_read_packets, null], name);
    assert.ok(!(got.side_data_list ?? []).some((s) => s.rotation), 'turned once, not twice');
    const poster = await makePoster(m, out, { posterDir: at('posters') });
    const p = await seen(poster.out); assert.deepEqual([p.width, Math.round((p.height * 100) / p.width)], [640, Math.round((high * 100) / wide)]);
  }
  assert.deepEqual(said, []);
  const m = { ...(await inspect(at('plain.mov'))), path: at('plain.mov') };
  const held = await makeProxy({ ...m, hash: 'held', hold: [[1, 2]], reasons: [...m.reasons, 'held ranges blacked out and silenced'] }, { proxyDir: folder, log });
  const dark = async (t) => { const p = await rgbOf(held.out, { first: ['-ss', String(t)], box: [64, 64] }); return Math.max(...p.rgb) < 24; };
  assert.deepEqual(await Promise.all([0.9, 1.01, 1.5, 1.95, 2.05].map(dark)), [false, true, true, true, false]);
});
