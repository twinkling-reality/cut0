// A made-up film whose clips Claude may describe from stills, for the tests of what goes and what is paid (stills-start, stills-once):
// nine open clips, one he holds back, one whose file is gone, another file of the first clip, and a photo. `claude` is a stand-in
// named to the daemon: it writes down each question it is asked, with its model and how many stills it had. Nothing leaves this Mac.
import { before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { extractorActor } from '../src/store.mjs';
import { normalizeVlmShot, vlmSearchText } from '../src/vlm.mjs';
import { startTestDaemon, tmpDir, boardGet, board, ownerPost, request, waitFor } from './helpers.mjs';

export const OPEN = Array.from({ length: 9 }, (_, i) => `a${String(i + 10).padStart(16, '0')}`);
export const [HELD, GONE, COPY, PHOTO] = ['a00000000000000b1', 'a00000000000000b2', 'a00000000000000b3', 'a00000000000000b4'];
export const COST = 0.02;
const ANSWER = JSON.stringify({ segments: [{ from_s: 0, to_s: 6, shot_description: 'A made-up green field', action: 'none', framing: 'wide', camera_motion: 'locked' }] });
const W = { films: 0 };
const CLAUDE = `
import fs from 'node:fs';
import readline from 'node:readline';
const at = (f) => new URL('./' + f, import.meta.url);
const say = (o) => process.stdout.write(JSON.stringify(o) + '\\n');
const model = process.argv[process.argv.indexOf('--model') + 1];
fs.appendFileSync(at('started'), '1\\n');
const account = { apiProvider: 'firstParty', ...(fs.existsSync(at('account')) ? JSON.parse(fs.readFileSync(at('account'), 'utf8')) : {}) };
for await (const line of readline.createInterface({ input: process.stdin })) {
  const m = JSON.parse(line);
  if (m.type === 'control_request') {
    say({ type: 'control_response', response: { subtype: 'success', request_id: m.request_id, response: { initialize: { commands: [], models: [], account }, get_settings: { effective: { env: {} }, sources: [], applied: {} } }[m.request.subtype] } });
    continue;
  }
  fs.appendFileSync(at('asked'), JSON.stringify({ model, stills: m.message.content.filter((c) => c.type === 'image').length }) + '\\n');
  while (fs.existsSync(at('wait'))) await new Promise((r) => setTimeout(r, 20));
  say({ type: 'system', subtype: 'init', model, served_by_anthropic: true });
  if (fs.existsSync(at('limit'))) { say({ type: 'result', is_error: true, result: fs.readFileSync(at('limit'), 'utf8'), total_cost_usd: 0 }); process.exit(1); }
  say({ type: 'result', is_error: false, stop_reason: 'end_turn', result: ${JSON.stringify(ANSWER)}, total_cost_usd: ${COST}, usage: { input_tokens: 3000, output_tokens: 300 } });
}
`;
// What it was asked so far, and how often it was started; that it answers no question yet; that a limit is reached, with these words;
// and what it says of the account it is signed in to, as another program: one that was asked is not asked again for a while.
export const asked = () => { try { return fs.readFileSync(path.join(W.bin, 'asked'), 'utf8').trim().split('\n').map((l) => JSON.parse(l)); } catch { return []; } };
const file = (name, on, text = '') => { const f = path.join(W.bin, name); if (on) fs.writeFileSync(f, text); else fs.rmSync(f, { force: true }); };
export const started = () => { try { return fs.readFileSync(path.join(W.bin, 'started'), 'utf8').length / 2; } catch { return 0; } };
export const wait = (on) => file('wait', on);
export const limit = (words) => file('limit', true, words);
export const account = (says) => { file('account', true, JSON.stringify(says)); file('claude.mjs', true, `${CLAUDE}// ${JSON.stringify(says)}\n`); file('started', false); };

before(() => {
  W.dir = tmpDir('stills-made');
  W.bin = path.join(W.dir, 'bin');
  fs.mkdirSync(W.bin);
  fs.writeFileSync(path.join(W.bin, 'claude.mjs'), CLAUDE);
  W.made = path.join(W.dir, 'made.mp4');
  execFileSync('ffmpeg', ['-nostdin', '-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=green:size=640x360:rate=24:duration=6', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', W.made]);
});
after(() => { wait(false); fs.rmSync(W.dir, { recursive: true, force: true }); });
beforeEach(() => { for (const f of ['asked', 'started', 'wait', 'limit', 'account']) file(f, false); });

// Runs fn on such a film ("ferry") in a cut0 of its own. x.d is that cut0, which x.again() quits and starts anew on the same data,
// with what fn writes in between.
export async function film(fn, more = {}) {
  const opts = { dataDir: tmpDir('stills-made-data'), claudeProjects: path.join(W.dir, 'no-chats'), agent: { command: [process.execPath, path.join(W.bin, 'claude.mjs')] }, ...more };
  const x = { d: await startTestDaemon('stills-made', opts), clip: () => W.made };
  const dir = path.join(W.dir, `film-${++W.films}`); fs.mkdirSync(dir);
  // Takes a clip into a film: a file of its own there.
  x.add = (id, { project = 'ferry', type = 'video' } = {}) => {
    const at = path.join(dir, `${project}-${id}.${type === 'video' ? 'mp4' : 'jpg'}`); fs.copyFileSync(W.made, at);
    x.d.store.recordAsset(extractorActor('probe', 'ffprobe', 'test'), project, { id, path: at, type, probe: { ...(type === 'video' ? { duration: 6, rate: '24/1' } : {}), width: 640, height: 360 } }); return at;
  };
  x.again = async () => { await x.d.stop(); x.d = await startTestDaemon('stills-made', opts); };
  x.set = async (name, value, project = 'ferry') => { const r = await ownerPost(x.d, 'setting', { project, name, value }); assert.equal(r.status, 201, r.text); };
  x.said = async (project = 'ferry', more = '') => (await boardGet(x.d, `/api/board/stills-sent?project=${project}${more}`)).json;
  x.start = (args = {}) => request(`http://127.0.0.1:${x.d.port}/api/owner/reanalyse`, { method: 'POST', body: { project: 'ferry', layer: 'vlm', backend: 'cloud', concurrency: 4, ...args }, headers: board(x.d) });
  x.ended = () => waitFor(async () => { const s = await x.said(); return s.going ? null : s; }, { timeoutMs: 120000 });
  try {
    x.d.store.createProject({ actor: 'lead', type: 'agent' }, { id: 'ferry', title: 'A made-up ferry film' });
    for (const id of [...OPEN, HELD, COPY]) x.add(id);
    fs.rmSync(x.add(GONE)); x.add(PHOTO, { type: 'image' });
    x.d.store.observe(x.d.store.startRun(extractorActor('copy', 'made up', '1'), 'ferry', { asset: COPY, params: {} }), [{ name: 'copy.of', value: { of: OPEN[0], offset_s: 0, sound_offset_s: 0, by: ['pictures'], looked: [], whole: {} } }]);
    x.d.store.ownerFinish(x.d.store.ownerBegin([{ op: 'hold', asset: HELD, hold: true }]));
    await fn(x);
  } finally { wait(false); await x.d.stop(); }
}

// Writes what Claude said of a clip as cut0 wrote it on 18 December 2026: with what it cost in it, and no record of its own that
// stills left. `range`: asked of that stretch alone. `model`: another than it was then, as cut0 writes it since.
export function saidThen(store, project, asset, { text = 'A made-up ferry leaves', segs = [[0, 6]], range = null, cost = 0.0247, model = 'claude-sonnet-4-6', params = {} } = {}) {
  const pass = range ? 'moment' : 'clip'; const keyframes_s = range ? [range[0], range[1]] : [0.6, 2.2, 3.8, 5.4];
  const run = store.startRun(extractorActor('vlm', model === 'claude-sonnet-4-6' ? 'Anthropic Claude Sonnet Vision' : 'Anthropic Claude Vision', `${model}; cloud-vlm-1`), project, {
    asset, params: { backend: 'cloud', provider: 'anthropic', model, pass, ...(range ? { moment_range: range } : {}), max_px: 768, keyframes: keyframes_s.length, keyframes_s, cost_usd: cost, input_tokens: 3215, output_tokens: 402, wall_ms: 5210, ...params },
  });
  const values = segs.map(([fromS, toS], i) => normalizeVlmShot({ shot_description: `${text}${i ? ` (${i + 1})` : ''}`, action: 'leaving', framing: 'wide', camera_motion: 'locked', place_setting: 'a harbour', ocr_signs: [] }, { fromS, toS, keyframesS: keyframes_s, backend: 'cloud', model, pass, costUsd: i ? 0 : cost }));
  if (values.length) store.observe(run, values.map((v) => ({ name: 'vlm.shot', about: { asset, in: String(v.from_s), out: String(v.to_s), in_s: v.from_s, out_s: v.to_s }, value: v, text: vlmSearchText(v), class: 'D' })));
  return run;
}
