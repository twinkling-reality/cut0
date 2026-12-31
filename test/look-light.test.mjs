// Agents that look at footage cost this Mac next to nothing, through a running cut0. The clips are made here: a phone's, held
// upright, in 10-bit HLG and HEVC, with a number of its own colour for each second, so that a picture tells when it is from.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { tmpDir, startTestDaemon, ownerPost, bearer, boardGet, mint, request, probe, tool, waitFor, ROOT } from './helpers.mjs';
import { ffmpeg, run } from '../src/media.mjs';
import { rgbOf } from '../src/on-chip.mjs';

const only = { skip: process.platform === 'darwin' ? false : 'the chip is a Mac\'s' };
const dir = tmpDir('look-light');
const QUIET = ['-nostdin', '-hide_banner', '-loglevel', 'error', '-y'];
const ok = (r, status = 200) => { assert.equal(r.status, status, r.text); return r.json; };
// Eight seconds, each a little lighter than the one before; the left third stays red, so that the way up is seen.
const LIGHT = [40, 60, 80, 100, 120, 140, 160, 180];
let d; let id; let lane; const ids = {};
before(async () => {
  if (only.skip) return;
  const footage = path.join(dir, 'footage'); fs.mkdirSync(footage);
  const flat = path.join(dir, 'flat.mov');
  const graph = `${LIGHT.map((l, i) => `color=0x${l.toString(16).padStart(2, '0').repeat(3)}:s=1920x1080:r=30:d=1[c${i}]`).join(';')};${LIGHT.map((_, i) => `[c${i}]`).join('')}concat=n=${LIGHT.length},drawbox=x=0:y=0:w=iw/3:h=ih:color=0xc02020:t=fill,format=p010le,setparams=color_primaries=bt2020:color_trc=arib-std-b67:colorspace=bt2020nc:range=tv`;
  await ffmpeg([...QUIET, '-f', 'lavfi', '-i', graph, '-f', 'lavfi', '-i', 'sine=f=440:r=48000:d=8', '-c:v', 'hevc_videotoolbox', '-profile:v', 'main10', '-b:v', '12M', '-g', '60', '-tag:v', 'hvc1', '-c:a', 'aac', flat]);
  await ffmpeg([...QUIET, '-display_rotation', '-90', '-i', flat, '-c', 'copy', path.join(footage, 'PHONE_0042.MOV')]);
  // One whose rate varies, and one that is no larger than a small copy would be.
  await ffmpeg([...QUIET, '-f', 'lavfi', '-i', "testsrc2=s=1920x1080:r=30:d=4,format=yuv420p,select='not(eq(mod(n\\,7)\\,3)+between(n\\,40\\,52))'", '-fps_mode', 'passthrough', '-enc_time_base', '1:600', '-c:v', 'h264_videotoolbox', '-b:v', '8M', '-g', '60', path.join(footage, 'varies.mov')]);
  await ffmpeg([...QUIET, '-f', 'lavfi', '-i', 'testsrc2=s=640x360:r=30:d=2,format=yuv420p', '-c:v', 'h264_videotoolbox', '-b:v', '2M', path.join(footage, 'little.mp4')]);
  d = await startTestDaemon('look-light', { fcpWatch: false, fcpBases: false, claudeCode: false, workFolders: false, backup: false, pollMs: 20, smallMs: 200, dataDir: path.join(dir, 'data') });
  ok(await ownerPost(d, 'ingest', { project: 'film', title: 'Film', folder: footage }), 201);
  await d.ingest.idle();
  for (const a of d.store.listAssets('film', { type: 'video' })) ids[path.parse(d.store.assetPaths(a.id)[0].path).name] = a.id;
  id = ids.PHONE_0042;
  ok(await ownerPost(d, 'setting', { project: 'film', name: 'share.frames', value: true }), 201);
  lane = await mint(d, 'cutter', ['read', 'propose', 'post']);
});
after(async () => { await d?.stop(); });
const mcp = async (name, args) => { const r = await request(`http://127.0.0.1:${d.port}/mcp`, { method: 'POST', headers: bearer(lane), body: { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } } }); return r.json.result; };
// The way up and the second of a picture: red lies on top of a clip that was turned, and what is under it is as light as its second.
async function told(file, first = []) {
  const p = await rgbOf(file, { first, box: [90, 160] }); const at = (x, y) => [...p.rgb.subarray((y * p.w + x) * 3, (y * p.w + x) * 3 + 3)];
  const [top, low] = [at(p.w >> 1, 12), at(p.w >> 1, p.h - 12)];
  return { upright: p.h > p.w && top[0] > top[1] + 40 && Math.abs(low[0] - low[1]) < 14, light: low[1] };
}

test('a preview, its first picture and the stills an agent gets come off the chip, upright and of their second', only, async () => {
  const asset = d.store.getAsset(id);
  assert.deepEqual([asset.media.status, asset.width, asset.height], ['ready', 1080, 1920]);
  const res = ok(await tool(d, lane, 'preview', { project: 'film', recipe: 'range', of: { asset: id, in: 2, out: 4 } }));
  await d.previews.idle();
  assert.equal(d.previews.state.decoder, 'chip');
  const file = fs.readdirSync(path.join(dir, 'data'), { recursive: true }).map((f) => path.join(dir, 'data', f)).filter((f) => /previews.*\.mp4$/.test(f) && !f.includes('.part-'));
  assert.equal(file.length, 1, JSON.stringify(res));
  const [a, b] = [await told(file[0], ['-ss', '0.5']), await told(file[0], ['-ss', '1.5'])];
  assert.ok(a.upright && b.upright && b.light > a.light + 5, JSON.stringify([a, b]));
  const v = (await probe(file[0])).streams.find((s) => s.codec_type === 'video'); assert.ok(v.height > v.width);
  const got = await mcp('look_at_frames', { project: 'film', asset: id, in: 1.5, out: 6.6, count: 3 });
  assert.equal(got.isError, false, JSON.stringify(got).slice(0, 600));
  const facts = JSON.parse(got.content[0].text);
  // 1.5, 4.025 and 6.55 s: each is the first picture from there on, 30 a second.
  assert.deepEqual(facts.frames.map((f) => Math.round(f.at_s * 30)), [45, 121, 197]);
  const light = [];
  for (const [i, c] of got.content.filter((x) => x.type === 'image').entries()) { const f = path.join(dir, `still-${i}.jpg`); fs.writeFileSync(f, Buffer.from(c.data, 'base64')); const t = await told(f); assert.ok(t.upright, `still ${i}`); light.push(t.light); }
  assert.ok(light.length === 3 && light[0] < light[1] && light[1] < light[2], light.join());
});

const small = (k) => path.join(dir, 'data', 'small', `${ids[k]}.mp4`);
const packets = async (file) => (await run('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'packet=pts_time,flags', '-of', 'csv=p=0', file])).stdout.trim().split('\n').map((l) => l.split(',')).map(([t, k]) => ({ t: Number(t), key: k.startsWith('K') })).sort((a, b) => a.t - b.t);
test('each clip gets a small copy by itself: 640 long, upright, silent, a key frame every 15, each picture at its own second', only, async () => {
  await d.small.idle();
  assert.deepEqual(fs.readdirSync(path.join(dir, 'data', 'small')).sort(), [ids.PHONE_0042, ids.varies].map((x) => `${x}.mp4`).sort(), 'none of the little one');
  for (const [k, wide, high] of [['PHONE_0042', 360, 640], ['varies', 640, 360]]) {
    const { streams } = await probe(small(k)); assert.equal(streams.length, 1); assert.deepEqual([streams[0].width, streams[0].height, streams[0].color_transfer ?? 'bt709'], [wide, high, 'bt709'], k);
    const [mine, its] = [await packets(small(k)), await packets(d.store.assetPaths(ids[k])[0].path)];
    assert.equal(mine.length, its.length, `${k}: every picture of it`);
    mine.forEach((p, i) => assert.ok(Math.abs(p.t - its[i].t) < 0.0006, `${k}: picture ${i} is at ${p.t}, not ${its[i].t}`));
    const keys = mine.flatMap((p, i) => (p.key ? [i] : [])); assert.ok(keys.every((n, i) => !i || n - keys[i - 1] <= 15), keys.join());
  }
  for (const [i, l] of [1, 4, 7].entries()) { const t = await told(small('PHONE_0042'), ['-ss', String(l + 0.5)]); assert.ok(t.upright && (!i || t.light > 60), JSON.stringify(t)); }
});

test('the stills an agent gets are taken from it, at the very seconds the clip itself gives', only, async () => {
  const ask = { project: 'film', asset: ids.varies, in: 0.4, out: 3.6, count: 5 }; const times = (r) => JSON.parse(r.content[0].text).frames.map((f) => f.at_s);
  const from = await mcp('look_at_frames', ask); assert.equal(from.isError, false, JSON.stringify(from).slice(0, 300));
  const was = small('varies'); fs.renameSync(was, `${was}.kept`); fs.writeFileSync(was.replace('.mp4', '.away'), '');
  // The clip itself is read while it is away, and it is made again, as it was wanted.
  const own = await mcp('look_at_frames', ask);
  assert.deepEqual(times(from), times(own)); assert.notEqual(from.content[2].data, own.content[2].data);
  await waitFor(() => fs.existsSync(was)); fs.rmSync(`${was}.kept`);
});

test('one call gives one sheet of a clip from one second to another, each still with its second, and takes its file name', only, async () => {
  // Over MCP, as a chat asks: one picture for all of them.
  const got = await mcp('look_at_frames', { project: 'film', asset: 'PHONE_0042.MOV', in: 2, out: 8, count: 6, sheet: true }); assert.equal(got.isError, false, JSON.stringify(got).slice(0, 400));
  const facts = JSON.parse(got.content[0].text); const pictures = got.content.filter((c) => c.type === 'image');
  assert.deepEqual([facts.asset, facts.frames.length, pictures.length], [id, 6, 1]);
  const file = path.join(dir, 'sheet.jpg'); fs.writeFileSync(file, Buffer.from(pictures[0].data, 'base64')); const v = (await probe(file)).streams[0];
  assert.deepEqual([v.width, v.height], [facts.sheet.width, facts.sheet.height]);
  const none = await mcp('look_at_frames', { project: 'film', asset: 'PHONE_004.MOV', sheet: true }); assert.match(JSON.stringify(none), /whole file name/);
  // In a shell, from the film's folder.
  const kit = (...more) => new Promise((done) => { execFile(process.execPath, [path.join(ROOT, 'bin', 'cut0.mjs'), 'kit', 'look', path.join(dir, 'footage'), '--project', 'film', '--data', path.join(dir, 'data'), '--keys', d.keyDir, ...more], (e, stdout, stderr) => done({ code: e?.code ?? 0, stdout, stderr })); });
  const r = await kit('--clip', 'phone_0042', '--from', '3', '--to', '7', '--stills', '8', '--json'); assert.equal(r.code, 0, r.stderr);
  const out = JSON.parse(r.stdout); assert.deepEqual(out.times, [3.3, 3.8, 4.3, 4.8, 5.3, 5.8, 6.3, 6.8]);
  // Eight upright stills stand beside each other in one line: each is higher than wide, and the line is as high as an upright still.
  const page = (await probe(out.sheet)).streams[0]; assert.ok(page.height < 330 && page.width > 1200, `${page.width}x${page.height}`);
  if (process.env.KEEP_SHEETS) { fs.copyFileSync(file, path.join(process.env.KEEP_SHEETS, 'mcp.jpg')); fs.copyFileSync(out.sheet, path.join(process.env.KEEP_SHEETS, 'kit.jpg')); }
  const wrong = await kit('--clip', 'nothing.mov'); assert.equal(wrong.code, 2); assert.match(wrong.stderr, /No clip of this film is called nothing\.mov/);
});

test('it goes with 30 days in which nobody looked at it, and with a hold on its clip, and counts as a playback copy', only, async () => {
  const file = small('varies'); const st = fs.statSync(file); await d.small.idle();
  const { bytes } = ok(await boardGet(d, '/api/board/space')); assert.ok(bytes.copies >= st.size);
  fs.utimesSync(file, (Date.now() - 31 * 86400e3) / 1000, st.mtimeMs / 1000);
  assert.equal(d.small.putAway().copies, 1); assert.equal(fs.existsSync(file), false);
  await new Promise((r) => { setTimeout(r, 900); }); await d.small.idle();
  assert.equal(fs.existsSync(file), false, 'not made again while nobody wants it');
  ok(await ownerPost(d, 'hold', { asset: id, hold: [[2, 4]] }), 201);
  assert.equal(fs.existsSync(small('PHONE_0042')), false); await d.ingest.idle(); await d.small.idle();
  assert.equal(fs.existsSync(small('PHONE_0042')), false, 'and none is made of it');
  const got = await mcp('look_at_frames', { project: 'film', asset: id, in: 1, out: 6, count: 6 }); const facts = JSON.parse(got.content[0].text);
  assert.ok(facts.held_left_out > 0 && facts.frames.every((f) => f.at_s < 2 || f.at_s >= 4), JSON.stringify(facts.frames));
});
