// A made-up film for the tests of what an agent hears by itself (src/agent-loop/): a running cut0 with a
// folder of version files it follows, a few parts and clips, and one chat the owner connected. Every
// name, word and clip is made up.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { ROOT, startTestDaemon, ownerPost, board, boardGet, request, tool, tmpDir, mint } from './helpers.mjs';
import { freePort } from './free-port.mjs';
import { DAEMON, extractorActor } from '../src/store.mjs';

export const P = 'harbour';
const clip = (k) => `a00000000000077${k}`.padEnd(17, '0').slice(0, 17);
export const CLIPS = { boat: clip('10'), gull: clip('20'), net: clip('30'), lamp: clip('40'), rope: clip('50') };

export { freePort };

export const ok = (r, status = [200, 201]) => { assert.ok([].concat(status).includes(r.status), `${r.status} ${r.text}`); return r.json; };

export async function madeFilm(name, { parts = ['Opening', 'Market', 'Evening'], follow = true, ...opts } = {}) {
  const root = tmpDir(`loop-${name}`);
  const keyDir = path.join(root, 'keys');
  const d = await startTestDaemon(name, {
    workFolders: false, workFoldersSettleMs: 0, claudeCode: false, fcpWatch: false, dataDir: path.join(root, 'data'), keyDir, port: await freePort(), claudeProjects: tmpDir(`loop-${name}-claude`),
    // Never a real agent: whatever a test starts, a stand-in runs it.
    agent: { command: [process.execPath, path.join(ROOT, 'test', 'fixtures', 'stub-agent.mjs'), tmpDir(`loop-${name}-scripts`)] }, ...opts,
  });
  const work = path.join(root, 'project');
  fs.mkdirSync(work);
  const owned = async (what, body = {}) => ok(await ownerPost(d, what, { project: P, ...body }), 201);
  d.store.createProject(DAEMON, { id: P, title: 'Harbour morning' });
  const probe = extractorActor('probe', 'ffprobe', 'test');
  for (const [n, id] of Object.entries(CLIPS)) d.store.recordAsset(probe, P, { id, path: `/made/${P}/${n}.mov`, type: 'video', probe: { duration: 20, width: 1920, height: 1080, fps: 25, rate: '25', audio: 'aac' } });
  const S = {};
  for (const part of parts) {
    await owned('scene', { action: 'add', name: part });
    S[part] = d.store.sceneRows(P).find((r) => r.name === part).id;
  }
  if (follow) await owned('work_folder', { folder: work, on: true });

  // Many acts of the owner's, 50 to a press.
  async function many(ops) {
    const at = `http://127.0.0.1:${d.port}/api/owner`;
    for (let i = 0; i < ops.length; i += 50) {
      const begin = ok(await request(`${at}/begin`, { method: 'POST', body: { ops: ops.slice(i, i + 50).map((o) => ({ project: P, ...o })) }, headers: board(d) }));
      ok(await request(`${at}/finish`, { method: 'POST', body: { challenge: begin.challenge, events: begin.events }, headers: board(d) }), 201);
    }
  }
  const film = {
    // A film its owner has ruled on for months: so many rules and kept shots, over its parts.
    async ruled({ rules = 300, keeps = 2000 } = {}) {
      const names = Object.keys(S);
      const clips = Object.values(CLIPS);
      await many(Array.from({ length: rules }, (_, i) => ({ op: 'precedent', kind: i % 5 ? 'rule' : 'rejection', scope: 'rule', scene: i % 3 ? 'whole film' : S[names[i % names.length]], text: `Made-up rule number ${i + 1} about how this film is cut, what it shows first and how long it stays there` })));
      await many(Array.from({ length: keeps }, (_, i) => ({ op: 'keep', asset: clips[i % clips.length], in: (i % 1600) / 100, out: (i % 1600) / 100 + 1 + Math.floor(i / 1600) / 10, ...(i % 4 ? { scene: S[names[i % names.length]] } : {}), ...(i % 7 ? {} : { text: `kept shot ${i + 1}, because the light is right` }) })));
    },
    many,
    d, root, work, keyDir, S, owned,
    head: () => d.store.head().id,
    board: async (p) => ok(await boardGet(d, p)),
    // A chat of the owner's: { lane, token, line }.
    async chat(body = {}) {
      const out = (await owned('connect', body)).connect;
      return { ...out, token: /Bearer (\S+?)"/.exec(out.line)[1] };
    },
    // The chat's hooks, turned on by the owner in a project of their own: the folder it is.
    async hooksOn(c) {
      const dir = path.join(root, `project of ${c.lane}`);
      fs.mkdirSync(dir, { recursive: true });
      const r = await cut0(['hooks', 'add', c.lane, '--yes', '--keys', keyDir], { cwd: dir });
      assert.equal(r.code, 0, r.err);
      return dir;
    },
    lane: (lane, scopes = ['read', 'propose', 'post']) => mint(d, lane, scopes),
    ask: async (token, what, args = {}) => ok(await tool(d, token, what, args)),
    // As the program an agent runs in asks: the words, once they are said to have been printed.
    async hear(token, what, args = {}) {
      const r = ok(await tool(d, token, what, args));
      if (r.heard) ok(await tool(d, token, 'turn_news', { heard: r.heard }));
      return r.text;
    },
    // Shots one after the other, each [clip, in, out, more].
    cut(...list) {
      let at = 0;
      return list.map(([n, from, to, more], i) => {
        const len = Math.round((to - from) * 25);
        const s = { num: String(i + 1), rec: [at, at + len], media: `${n}.mov`, in: from, out: to, what: `${n} what`, why: `${n} why`, ...more };
        at += len;
        return s;
      });
    },
    file: (n) => path.join(work, `${n}.json`),
    write(n, shots, more = {}) { fs.writeFileSync(film.file(n), JSON.stringify({ fps: 25, line: `${n} line`, ...more, shots })); return film.file(n); },
    async look() { d.workFolders.tick(); await d.workFolders.idle(); d.workFolders.tick(); },
    branch: (n) => d.workFolders.status().versions.find((v) => v.file === `${n}.json`)?.branch ?? null,
    async save(n, shots, more) { film.write(n, shots, more); await film.look(); return film.branch(n); },
  };
  return film;
}

// cut0 on the command line, as an agent's program runs it, in a made-up home: { code, out, err, ms }.
export const HOME = tmpDir('loop-home');
export const cut0 = (args, { input = '', cwd = HOME, env = {} } = {}) => new Promise((resolve) => {
  const t = performance.now();
  const p = spawn(process.execPath, [path.join(ROOT, 'bin', 'cut0.mjs'), ...args], { cwd, env: { PATH: process.env.PATH, HOME, TMPDIR: process.env.TMPDIR, CUT0_PROGRAM: 'none', ...env } });
  let out = '';
  let err = '';
  p.stdout.on('data', (c) => { out += c; });
  p.stderr.on('data', (c) => { err += c; });
  p.on('close', (code) => resolve({ code, out, err, ms: Math.round(performance.now() - t) }));
  p.stdin.on('error', () => {});
  p.stdin.end(input);
});

// A stand-in for the claude program, for the PATH of a command: it writes down each time it is run, the folder
// and then the words, and ends with the code when it is asked to add something.
export function claudeProgram(code = 0) {
  const dir = tmpDir('loop-claude');
  const log = path.join(dir, 'asked');
  fs.writeFileSync(path.join(dir, 'claude'), `#!${process.execPath}\nrequire('node:fs').appendFileSync(${JSON.stringify(log)}, JSON.stringify([process.cwd(), ...process.argv.slice(2)]) + '\\n');\nprocess.exit(process.argv[3] === 'add' ? ${code} : 0);\n`, { mode: 0o755 });
  return { env: { PATH: `${dir}${path.delimiter}${process.env.PATH}` }, asked: () => (fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n').map((l) => JSON.parse(l)) : []) };
}

// A chat in Claude Code, as far as its hooks go: it runs what a settings file says for an event, with
// the input its documentation gives, and keeps what would be put in front of the model.
export function claudeCode({ settings, cwd, session }) {
  const heard = [];
  const groupsFor = (event, on) => (JSON.parse(fs.readFileSync(settings, 'utf8')).hooks?.[event] ?? []).filter((g) => !g.matcher || new RegExp(`^(?:${g.matcher})$`).test(on ?? ''));
  const words = (line) => [...line.matchAll(/'((?:[^']|'\\'')*)'|(\S+)/g)].map((m) => (m[1] !== undefined ? m[1].replaceAll("'\\''", "'") : m[2]));
  async function fire(event, more = {}, { on = null, background = false } = {}) {
    const runs = groupsFor(event, on).flatMap((g) => g.hooks).filter((h) => !!h.asyncRewake === background);
    const input = JSON.stringify({ session_id: session, cwd, hook_event_name: event, transcript_path: '/made/none.jsonl', ...more });
    const all = await Promise.all(runs.map(async (h) => {
      const [node, file, ...args] = words(h.command);
      assert.equal(path.isAbsolute(node) && path.isAbsolute(file), true, h.command);
      const r = await cut0(args, { input, cwd });
      assert.ok(r.ms < h.timeout * 1000, `${event} took ${r.ms} ms`);
      if (background) return r.code === 2 ? r.err : '';
      assert.equal(r.code, 0);
      assert.equal(r.err, '');
      if (!r.out) return '';
      const out = JSON.parse(r.out).hookSpecificOutput;
      assert.equal(out.hookEventName, event);
      return out.additionalContext;
    }));
    const text = all.filter(Boolean).join('\n');
    if (text) heard.push({ event, text, helper: more.agent_id ?? null });
    return text;
  }
  const inHelper = (helper) => (helper ? { agent_id: helper, agent_type: 'general-purpose' } : {});
  return {
    heard, fire,
    start: (source = 'startup') => fire('SessionStart', {}, { on: source }),
    message: (prompt = 'go on') => fire('UserPromptSubmit', { prompt }),
    wrote: (file, helper) => fire('PostToolUse', { tool_name: 'Write', tool_input: { file_path: file }, tool_response: { success: true }, ...inHelper(helper) }, { on: 'Write' }),
    ran: (command, stdout = '', helper = null) => fire('PostToolUse', { tool_name: 'Bash', tool_input: { command }, tool_response: { stdout }, ...inHelper(helper) }, { on: 'Bash' }),
    helperDone: () => fire('PostToolUse', { tool_name: 'Agent', tool_input: { prompt: 'made up' }, tool_response: {} }, { on: 'Agent' }),
    helperStart: (helper) => fire('SubagentStart', inHelper(helper), { on: 'general-purpose' }),
    helperStop: (helper, again = false) => fire('SubagentStop', { ...inHelper(helper), stop_hook_active: again }, { on: 'general-purpose' }),
    stop: (again = false) => fire('Stop', { stop_hook_active: again }),
    idle: () => fire('Stop', { stop_hook_active: false }, { background: true }),
  };
}
export const wordsIn = (t) => (t.match(/\S+/g) ?? []).length;
