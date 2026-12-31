// Agents that look at footage cost this Mac next to nothing, through a running cut0. The clips are made here: a phone's, held
// upright, in 10-bit HLG and HEVC, with a number of its own colour for each second, so that a picture tells when it is from.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { tmpDir, startTestDaemon, ownerPost, bearer, mint, request, probe, tool } from './helpers.mjs';
import { ffmpeg } from '../src/media.mjs';
import { rgbOf } from '../src/on-chip.mjs';

const only = { skip: process.platform === 'darwin' ? false : 'the chip is a Mac\'s' };
const dir = tmpDir('look-light');
const QUIET = ['-nostdin', '-hide_banner', '-loglevel', 'error', '-y'];
const ok = (r, status = 200) => { assert.equal(r.status, status, r.text); return r.json; };
// Eight seconds, each a little lighter than the one before; the left third stays red, so that the way up is seen.
const LIGHT = [40, 60, 80, 100, 120, 140, 160, 180];
let d; let id; let lane;
before(async () => {
  if (only.skip) return;
  const footage = path.join(dir, 'footage'); fs.mkdirSync(footage);
  const flat = path.join(dir, 'flat.mov');
  const graph = `${LIGHT.map((l, i) => `color=0x${l.toString(16).padStart(2, '0').repeat(3)}:s=1920x1080:r=30:d=1[c${i}]`).join(';')};${LIGHT.map((_, i) => `[c${i}]`).join('')}concat=n=${LIGHT.length},drawbox=x=0:y=0:w=iw/3:h=ih:color=0xc02020:t=fill,format=p010le,setparams=color_primaries=bt2020:color_trc=arib-std-b67:colorspace=bt2020nc:range=tv`;
  await ffmpeg([...QUIET, '-f', 'lavfi', '-i', graph, '-f', 'lavfi', '-i', 'sine=f=440:r=48000:d=8', '-c:v', 'hevc_videotoolbox', '-profile:v', 'main10', '-b:v', '12M', '-g', '60', '-tag:v', 'hvc1', '-c:a', 'aac', flat]);
  await ffmpeg([...QUIET, '-display_rotation', '-90', '-i', flat, '-c', 'copy', path.join(footage, 'PHONE_0042.MOV')]);
  d = await startTestDaemon('look-light', { fcpWatch: false, fcpBases: false, claudeCode: false, workFolders: false, backup: false, pollMs: 20, dataDir: path.join(dir, 'data') });
  ok(await ownerPost(d, 'ingest', { project: 'film', title: 'Film', folder: footage }), 201);
  await d.ingest.idle();
  [{ id }] = d.store.listAssets('film', { type: 'video' });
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
  ok(await ownerPost(d, 'setting', { project: 'film', name: 'share.frames', value: true }), 201);
  const got = await mcp('look_at_frames', { project: 'film', asset: id, in: 1.5, out: 6.6, count: 3 });
  assert.equal(got.isError, false, JSON.stringify(got).slice(0, 600));
  const facts = JSON.parse(got.content[0].text);
  // 1.5, 4.025 and 6.55 s: each is the first picture from there on, 30 a second.
  assert.deepEqual(facts.frames.map((f) => Math.round(f.at_s * 30)), [45, 121, 197]);
  const light = [];
  for (const [i, c] of got.content.filter((x) => x.type === 'image').entries()) { const f = path.join(dir, `still-${i}.jpg`); fs.writeFileSync(f, Buffer.from(c.data, 'base64')); const t = await told(f); assert.ok(t.upright, `still ${i}`); light.push(t.light); }
  assert.ok(light.length === 3 && light[0] < light[1] && light[1] < light[2], light.join());
});
