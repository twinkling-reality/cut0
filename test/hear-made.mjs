// A made-up film for a question that can be heard and seen (test/hear-*.test.mjs): four clips and two
// songs made in code by ffmpeg (colours and steady tones, nothing recorded), on a real test daemon.
// The clips hum at 120 Hz, the slow song is 330 Hz and the one from the ferry 880 Hz, so a test can say
// what is heard in a preview. Nothing is ever played aloud: the test browser is muted (cdp.mjs).
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { tmpDir, startTestDaemon, request, bearer, board, forged, boardGet, ownerPost, tool } from './helpers.mjs';
import { DAEMON, extractorActor } from '../src/store.mjs';
import { contentId } from '../src/media.mjs';

export const TONES = { clip: 120, slow: 330, ferry: 880 };
const run = (args) => execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-nostdin', '-y', ...args]);
// A sky over a ground, the horizon its own height: [sky above, sky below, ground].
const LOOKS = { path: ['0x2f3b66', '0xe59a8a', '0x1b1f2e', 0.62], gull: ['0x5b9be6', '0xdcebf7', '0x175a96', 0.5], gate: ['0x8fb7dd', '0xf6dcc0', '0x3b8b96', 0.58], boat: ['0xf0a35a', '0xf7d9a0', '0x1f4a2a', 0.45] };

export function makeClips(dir) {
  fs.mkdirSync(dir, { recursive: true });
  const out = {};
  for (const [name, [a, b, ground, at]] of Object.entries(LOOKS)) {
    const y = Math.round(360 * at);
    out[name] = path.join(dir, `${name}.mp4`);
    run(['-f', 'lavfi', '-i', `gradients=s=640x360:r=25:d=12:c0=${a}:c1=${b}:x0=0:y0=0:x1=0:y1=${y}:speed=0.00001`, '-f', 'lavfi', '-i', `sine=frequency=${TONES.clip}:sample_rate=48000:duration=12`,
      '-vf', `drawbox=x=0:y=${y}:w=640:h=${360 - y}:color=${ground}:t=fill,format=yuv420p`, '-af', 'volume=-20dB', '-c:v', 'libx264', '-preset', 'veryfast', '-g', '25', '-c:a', 'aac', '-movflags', '+faststart', '-shortest', out[name]]);
  }
  for (const name of ['slow', 'ferry']) {
    out[name] = path.join(dir, `${name}.m4a`);
    run(['-f', 'lavfi', '-i', `sine=frequency=${TONES[name]}:sample_rate=48000:duration=90`, '-af', 'volume=-14dB', '-c:a', 'aac', out[name]]);
  }
  return out;
}

const must = (r) => { if (!(r.status >= 200 && r.status < 300)) throw new Error(`${r.status}: ${r.text ?? JSON.stringify(r.json)}`); return r.json; };

// A film of two parts. Valley plays a version of 20 seconds; Harbour one of 8. The agent Pacing may ask.
export async function madeFilm(name) {
  const dir = tmpDir(name);
  const files = makeClips(path.join(dir, 'media'));
  const d = await startTestDaemon(name, { dataDir: path.join(dir, 'data'), keyDir: path.join(dir, 'keys'), claudeProjects: path.join(dir, 'chats'), claudeCode: false, fcpWatch: false, footage: [path.join(dir, 'media')] });
  try { return await fill(d, dir, files); } catch (e) { await d.stop(); throw e; }
}
async function fill(d, dir, files) {
  d.store.createProject(DAEMON, { id: 'trip', title: 'A made-up trip' });
  const probe = extractorActor('probe', 'ffprobe', 'test');
  const ids = {};
  for (const [k, file] of Object.entries(files)) {
    const song = k in TONES;
    ids[k] = (await contentId(file)).id;
    d.store.recordAsset(probe, 'trip', { id: ids[k], path: file, type: song ? 'audio' : 'video', probe: song ? { duration: 90, channels: 1, sample_rate: 48000, sound: { channels: 1, rate: 48000 } } : { duration: 12, rate: '25', fps: 25, width: 640, height: 360, sound: { channels: 1, rate: 48000 } } });
  }
  const token = must(await request(`${d.api}/api/tokens`, { method: 'POST', headers: bearer(d.leadToken), body: { lane: 'lane-pacing', scopes: ['read', 'propose', 'post'], role: 'Pacing', title: 'Pacing' } })).token;
  const own = async (op, body) => must(await ownerPost(d, op, { project: 'trip', ...body }));
  for (const part of ['Harbour', 'Valley']) await own('scene', { action: 'add', name: part });
  const story = async () => must(await boardGet(d, '/api/board/story?project=trip'));
  const [harbour, valley] = (await story()).film.children.map((c) => c.id);
  const propose = async (body) => tool(d, token, 'propose', { project: 'trip', ...body });
  const branch = async (scene, label, ranges, more = {}) => { const r = await propose({ branches: [{ scene, label, rationale: `made up to hold ${label} longer`, ranges: ranges.map(([k, a, b]) => ({ asset: ids[k], in: a, out: b })), ...more }] }); if (r.isError || r.status >= 400) throw new Error(JSON.stringify(r)); return (await story()).film.children.flatMap((c) => c.choices).flatMap((c) => c.options).find((o) => o.label === label).branch; };
  const first = await branch(harbour, 'Harbour wide', [['boat', 0, 4], ['gull', 0, 4]]);
  await branch(harbour, 'Boats first', [['gull', 2, 6], ['boat', 2, 6]]);
  await own('story_pick', { choice: `versions:${harbour}`, option: first });
  const walk = await branch(valley, 'Valley walk', [['gate', 0, 8], ['path', 0, 12]]);
  await branch(valley, 'Path first', [['path', 0, 6], ['gate', 2, 8]]);
  await own('story_pick', { choice: `versions:${valley}`, option: walk });
  // Makes a preview as his Space does, and gives what it is, how long it took and its file.
  const make = async (ask) => {
    const began = Date.now();
    const at = (p, more) => request(`http://127.0.0.1:${d.port}${p}`, more);
    let v = must(await at('/api/board/preview', { method: 'POST', headers: board(d), body: ask }));
    while (v.status !== 'ready') {
      if (v.status === 'failed' || Date.now() - began > 60000) throw new Error(JSON.stringify(v));
      await new Promise((done) => { setTimeout(done, 100); });
      v = must(await at(`/api/board/preview/${v.id}`, { headers: board(d) }));
    }
    const took = Date.now() - began;
    const file = path.join(dir, `${v.id}.mp4`);
    const got = await at(v.url, { headers: forged(d) });
    if (got.status !== 200) throw new Error(`${got.status}: ${got.text.slice(0, 200)}`);
    fs.writeFileSync(file, got.body);
    return { ...v, file, took };
  };
  return { d, dir, ids, token, own, story, propose, branch, make, harbour, valley, first, walk };
}

// How loud a tone is in a file, in dB, over `from` to `to` seconds.
export function loud(file, hz, from, to) {
  const r = spawnSync('ffmpeg', ['-hide_banner', '-nostdin', '-ss', String(from), '-t', String(to - from), '-i', file, '-vn', '-af', `bandpass=f=${hz}:width_type=h:w=20,bandpass=f=${hz}:width_type=h:w=20,volumedetect`, '-f', 'null', '-'], { encoding: 'utf8' });
  return Number(/mean_volume: (-?[\d.]+|-inf) dB/.exec(r.stderr)?.[1].replace('-inf', '-200'));
}
