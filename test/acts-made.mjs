// Two made-up films on a real test daemon, for what the owner does on a film and what is learned from
// it (src/acts.mjs): clips with what cut0 would have measured of them, parts, two agents and one
// agent for each film alone, and the owner's acts by his own route. Every name and word is made up.
import assert from 'node:assert/strict';
import net from 'node:net';
import { startTestDaemon, boardGet, ownerPost, mint, tool, tmpDir, request, bearer } from './helpers.mjs';
import { DAEMON, extractorActor } from '../src/store.mjs';

export const FILM = 'lantern';
export const OTHER = 'orchard';
const clip = (film, k) => `a0000000000${film}${String(k).padStart(2, '0')}${'0'.repeat(16)}`.slice(0, 17);
// Clips of 30 s. What each shows and sounds like, as a detector would put it.
const CLIPS = { boat: ['boat', 'water'], gull: ['bird', 'sky'], net: ['rope', 'boat'], lamp: ['lamp', 'night'], rope: ['rope', 'deck'], crab: ['crab', 'sand'], tide: ['water', 'sand'], pier: ['pier', 'water'] };
const SOUND = { boat: 'engine', gull: 'bird', net: 'water', lamp: 'wind', rope: 'wind', crab: 'water', tide: 'water', pier: 'wind' };

// Test files run side by side: each looks from its own place on, so two do not find the same port free.
const PORTS = 249;
let tried = process.pid % PORTS;
export async function freePort() {
  for (const last = tried + PORTS; tried < last;) {
    const port = 4951 + tried++ % PORTS;
    // Chrome opens no page on these two.
    if (port === 5060 || port === 5061) continue;
    const free = await new Promise((resolve) => {
      const s = net.createServer();
      s.once('error', () => resolve(false));
      s.listen(port, '127.0.0.1', () => s.close(() => resolve(true)));
    });
    if (free) return port;
  }
  throw new Error('no free port from 4951 to 5199');
}

export async function madeActs(name, { measure = true, workFolders = false } = {}) {
  const d = await startTestDaemon(name, { port: await freePort(), workFolders, workFoldersSettleMs: 0, claudeProjects: tmpDir(`${name}-chats`), claudeCode: false, fcpWatch: false });
  const ok = (r, status = [200, 201]) => { assert.ok([].concat(status).includes(r.status), `${r.status} ${r.text}`); return r.json; };
  const owned = async (what, body, project = FILM) => ok(await ownerPost(d, what, { project, ...body }), 201);
  const probe = extractorActor('probe', 'ffprobe', 'test');
  const C = {};
  const S = {};
  for (const [project, title, n] of [[FILM, 'The lantern boat', '1'], [OTHER, 'The orchard wall', '2']]) {
    d.store.createProject(DAEMON, { id: project, title });
    C[project] = {};
    S[project] = {};
    for (const [i, [what, labels]] of Object.entries(CLIPS).entries()) {
      const id = clip(n, i + 10);
      C[project][what] = id;
      d.store.recordAsset(probe, project, { id, path: `/made/${project}/${what}.mov`, type: 'video', probe: { duration: 30, width: 1920, height: 1080, fps: 25, rate: '25', audio: 'aac' } });
      if (!measure) continue;
      const run = (x, obs) => d.store.observe(d.store.startRun(extractorActor(x, x, 'test'), project, {}), obs.map((o) => ({ ...o, about: { asset: id, ...o.about } })));
      run('vision', [{ name: 'vision.frames', value: { frames: Array.from({ length: 30 }, (_, t) => ({ t, labels: labels.map((l, k) => [l, 0.9 - k * 0.2]), people: t < 10 ? 1 : 0, faces: 0 })) } },
        { name: 'vision.labels', value: { labels: labels.map((l, k) => [l, 0.9 - k * 0.2]) } }]);
      run('sound', [{ name: 'sound.windows', value: { windows: Array.from({ length: 30 }, (_, t) => ({ t, d: 1, top: [[SOUND[what], 0.8]], speech: 0 })) } }]);
      run('loudness', [{ name: 'loudness.momentary', value: { t0: 0.4, step: 0.1, values: Array.from({ length: 297 }, () => -20 - i) } }]);
      run('speech', [{ name: 'speech.text', class: 'P', about: { in: '2', out: '4' }, value: { text: `a made-up line about the ${what}` } }]);
    }
    for (const part of ['Opening', 'Market', 'Evening']) {
      await owned('scene', { action: 'add', name: part }, project);
      S[project][part] = d.store.sceneRows(project).find((r) => r.name === part).id;
    }
  }
  const agent = await mint(d, 'lane-pacing', ['read', 'propose']);
  const bound = async (lane, project, extra = {}) => ok(await request(`${d.api}/api/tokens`, { method: 'POST', body: { lane, scopes: ['read', 'propose'], project, ...extra }, headers: bearer(d.leadToken) }), 201).token;
  // A version: [clip name, in, out] each.
  const version = async (scene, label, shots, { project = FILM, token = agent, ...extra } = {}) => {
    const r = ok(await tool(d, token, 'propose', { project, branches: [{ scene: S[project][scene], label, rationale: `why ${label}`, ranges: shots.map(([c, from, to]) => ({ asset: C[project][c], in: from, out: to })), ...extra }] }), 201);
    return r.records.branches[0];
  };
  const raw = (token, uri) => request(`${d.api}/api/read?uri=${encodeURIComponent(uri)}`, { headers: bearer(token) });
  const acts = async (query = '', { token = agent, project = FILM } = {}) => ok(await raw(token, `cut0://acts/${project}${query}`));
  const suggest = (body, { token = agent, project = FILM } = {}) => tool(d, token, 'propose', { project, check_proposals: [body] });
  return {
    d, C, S, probe, agent, bound, ok, owned, version, raw, acts, suggest,
    refused: async (what, body, project = FILM) => { const r = await ownerPost(d, what, { project, ...body }); assert.ok(r.status >= 400, `${r.status} ${r.text}`); return r.json; },
    board: async (p) => ok(await boardGet(d, p)),
    rules: async (project = FILM) => ok(await boardGet(d, `/api/board/rules?project=${project}`)),
    one: async (id, project = FILM) => ok(await boardGet(d, `/api/board/rules/one?project=${project}&rule=${encodeURIComponent(id)}`)),
    share: (key, value, project = FILM) => owned('setting', { name: key, value }, project),
    stop: () => d.stop(),
  };
}
