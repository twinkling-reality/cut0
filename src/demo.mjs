// Synthetic demo film with realistic agent work, for exploring the board without real footage.
// Generates tiny synthetic clips with ffmpeg lavfi (test patterns and tones only), imports a
// synthetic Final Cut library with parts and versions, groups them via the film parts op, adds
// threads, agent versions with directions and craft steps, one completed Agent run (sub-agent,
// concepts, two versions with directions), and one Agent run still working live.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { Refusal } from './refusal.mjs';
import { holdFolder, LOCK_FILE, NOTE } from './folder-lock.mjs';
import { startDaemon } from './daemon.mjs';
import { probePort, whichOn } from './doctor-probes.mjs';
import { hasEncoder } from './media.mjs';
import { needSaid } from './needs.mjs';
import { Said } from './cli-said.mjs';
import { extractorActor } from './store.mjs';
import { recordsOf, sequenceAssetId, EXTRACTOR, TOOL } from './fcp/connector.mjs';

const execFileP = promisify(execFile);
const HERE = path.dirname(fileURLToPath(import.meta.url));
const DEMO_AGENT = path.join(HERE, 'demo-agent.mjs');
// What each made-up run does, by the words it is asked with: for the stand-in agent alone, so that nothing
// of it stands in the words shown.
const RUNS = 'demo-runs.json';

export const DEMO_DEFAULT_PORT = 4810;
const CHATS = 'claude-projects';
export const FORBIDDEN_DEMO_PORTS = Object.freeze([4756]);

// The port a demo is served on: the one asked for, refused when something is on it, or with none
// asked for the first free one from the default on, so a second demo opens beside the first.
export async function demoPort(asked, probe = probePort) {
  const free = async (port) => (await probe(port)).state === 'free';
  if (asked !== undefined) {
    if (asked > 0 && asked <= 65535 && !FORBIDDEN_DEMO_PORTS.includes(asked) && !(await free(asked))) {
      throw new Refusal({ field: 'port', fix: `port ${asked} is taken: pick another, or leave --port out and the demo finds a free one.` }, 409);
    }
    return asked;
  }
  for (let port = DEMO_DEFAULT_PORT; port < DEMO_DEFAULT_PORT + 50; port++) if (!FORBIDDEN_DEMO_PORTS.includes(port) && await free(port)) return port;
  throw new Refusal({ field: 'port', fix: `every port from ${DEMO_DEFAULT_PORT} to ${DEMO_DEFAULT_PORT + 49} is taken: give one with --port.` }, 409);
}

const ff = (args) => execFileP('nice', ['-n', '10', 'ffmpeg', '-nostdin', '-hide_banner', '-loglevel', 'error', '-y', ...args], { maxBuffer: 1 << 24 });

// Four distinct synthetic clips: colored test patterns + pure sine tones, 320x180 at 30 fps.
const DEMO_CLIPS = [
  { file: 'dawn.mp4', uid: 'U-DAWN', filter: 'testsrc2=size=320x180:rate=30:duration=4', freq: 440, duration: 4 },
  { file: 'harbor.mp4', uid: 'U-HARBOR', filter: 'smptebars=size=320x180:rate=30:duration=4', freq: 554, duration: 4 },
  { file: 'turn.mp4', uid: 'U-TURN', filter: 'rgbtestsrc=size=320x180:rate=30:duration=4', freq: 659, duration: 4 },
  { file: 'dusk.mp4', uid: 'U-DUSK', filter: 'yuvtestsrc=size=320x180:rate=30:duration=4', freq: 880, duration: 4 },
];

// With a folder of clips by these names, as the Mac app has one, the example film is made of them.
export async function makeClips(footageDir, from = null) {
  fs.mkdirSync(footageDir, { recursive: true, mode: 0o700 });
  for (const c of DEMO_CLIPS) {
    const out = path.join(footageDir, c.file);
    if (fs.existsSync(out)) continue;
    if (from && fs.existsSync(path.join(from, c.file))) { fs.copyFileSync(path.join(from, c.file), out); continue; }
    await ff([
      '-f', 'lavfi', '-i', c.filter,
      '-f', 'lavfi', '-i', `aevalsrc=0.1*sin(2*PI*${c.freq}*t):s=48000:d=${c.duration}`,
      ...(await hasEncoder('libx264') ? ['-c:v', 'libx264', '-preset', 'ultrafast'] : ['-c:v', 'h264_videotoolbox', '-allow_sw', '1']), '-pix_fmt', 'yuv420p',
      '-c:a', 'aac', '-shortest', '-movflags', '+faststart',
      out,
    ]);
  }
}

async function waitFor(fn, { timeoutMs = 30000, everyMs = 50, late = 'the example film did not get ready in time' } = {}) {
  const t0 = Date.now();
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() - t0 > timeoutMs) throw new Said(`${late}: this Mac is busy now. Run cut0 demo again when it is less so.`);
    await new Promise((r) => setTimeout(r, everyMs));
  }
}

function ownerCommit(store, ops) {
  const b = store.ownerBegin(ops);
  return store.ownerFinish({ challenge: b.challenge, events: b.events });
}

function buildLibraryDoc() {
  const f30 = '1/30';
  const at = (frames) => `${frames}/30s`;
  const clip = (id, startF, durF, srcF, uid) => ({
    kind: 'clip', id, lane: 0, startR: at(startF), durationR: at(durF), sourceStartR: at(srcF), assetUIDs: [uid], tc: `00:00:0${Math.floor(startF / 30)}:00`,
  });
  const proj = (id, name, event, frames, saved, timeline) => ({
    id, name, event, durationR: at(frames), duration: frames, frameDuration: `${f30}s`, fps: 30, frameSize: [320, 180], modDate: saved, timeline, markers: [],
  });
  return {
    library: { libraryID: 'DEMO-LIB-1' },
    assets: DEMO_CLIPS.map((c) => ({ uid: c.uid, startR: '0s', durationR: `${c.duration}s`, uttype: 'public.mpeg-4', fps: 30, video: true, audio: true, ref: c.file })),
    projects: [
      proj('P-OPEN-V1', 'Opening v1', '01 Opening', 60, '2026-06-01T10:00:00Z', [clip('o1a', 0, 60, 0, 'U-DAWN')]),
      proj('P-OPEN-V2', 'Opening v2', '01 Opening', 90, '2026-06-01T11:00:00Z', [clip('o2a', 0, 45, 15, 'U-DAWN'), clip('o2b', 45, 45, 0, 'U-HARBOR')]),
      proj('P-MID-V1', 'Middle v1', '02 Middle', 90, '2026-06-02T10:00:00Z', [clip('m1a', 0, 90, 0, 'U-HARBOR')]),
      proj('P-MID-V2', 'Middle v2', '02 Middle', 105, '2026-06-02T11:00:00Z', [clip('m2a', 0, 60, 15, 'U-HARBOR'), clip('m2b', 60, 45, 0, 'U-TURN')]),
      proj('P-TURN-V1', 'Turn v1', '03 Turn', 75, '2026-06-03T10:00:00Z', [clip('t1a', 0, 75, 0, 'U-TURN')]),
      proj('P-TURN-V2', 'Turn v2', '03 Turn', 90, '2026-06-03T11:00:00Z', [clip('t2a', 0, 45, 15, 'U-TURN'), clip('t2b', 45, 45, 0, 'U-DUSK')]),
      proj('P-END-V1', 'Ending v1', '04 Ending', 90, '2026-06-04T10:00:00Z', [clip('e1a', 0, 90, 0, 'U-DUSK')]),
      proj('P-ROUGH-V1', 'Harbor Rough Cut v1', '00 Archive', 240, '2026-05-28T10:00:00Z', [
        clip('r1a', 0, 60, 0, 'U-DAWN'), clip('r1b', 60, 60, 0, 'U-HARBOR'), clip('r1c', 120, 60, 0, 'U-TURN'), clip('r1d', 180, 60, 0, 'U-DUSK'),
      ]),
    ],
  };
}

// Resolve symlinks on the deepest existing ancestor so sibling paths match fs.realpathSync(dataDir)
// even before dataDir is created.
function resolveReal(p) {
  const abs = path.resolve(p);
  const parts = [];
  let cur = abs;
  for (;;) {
    try {
      return path.join(fs.realpathSync(cur), ...parts);
    } catch (e) {
      if (e.code !== 'ENOENT') return abs;
      const parent = path.dirname(cur);
      if (parent === cur) return abs;
      parts.unshift(path.basename(cur));
      cur = parent;
    }
  }
}

function checkEmptyDir(dir, field, label) {
  let lst;
  try { lst = fs.lstatSync(dir); } catch (e) {
    if (e.code === 'ENOENT') return;
    throw e;
  }
  if (lst.isSymbolicLink()) {
    let st;
    try { st = fs.statSync(dir); } catch {
      throw new Refusal({ field, fix: `${label} (${dir}) is a broken link: give a fresh folder for the demo.` }, 409);
    }
    if (!st.isDirectory()) {
      throw new Refusal({ field, fix: `${label} (${dir}) exists and is not a folder: give a fresh folder for the demo.` }, 409);
    }
    if (fs.readdirSync(dir).length > 0) {
      throw new Refusal({ field, fix: `${label} already exists and is not empty: give a fresh folder so existing data is never overwritten.` }, 409);
    }
    return;
  }
  if (!lst.isDirectory()) {
    throw new Refusal({ field, fix: `${label} (${dir}) exists and is not a folder: give a fresh folder for the demo.` }, 409);
  }
  if (fs.readdirSync(dir).length > 0) {
    throw new Refusal({ field, fix: `${label} already exists and is not empty: give a fresh folder so existing data is never overwritten.` }, 409);
  }
}

export async function createDemo(opts = {}) {
  const port = opts.port !== undefined ? Number(opts.port) : DEMO_DEFAULT_PORT;
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    throw new Refusal({ field: 'port', fix: 'port is a whole number from 0 to 65535 (default 4810).' });
  }
  if (FORBIDDEN_DEMO_PORTS.includes(port)) {
    throw new Refusal({ field: 'port', fix: `port ${port} is reserved: pick another port (default ${DEMO_DEFAULT_PORT}).` });
  }
  // Looked for before any folder is made, so a demo that cannot be made leaves nothing behind.
  const which = opts.which ?? whichOn;
  if (!(await which('ffmpeg')) || !(await which('ffprobe'))) {
    throw new Refusal({ field: 'ffmpeg', fix: `ffmpeg and ffprobe make the example film, and they are not on your PATH: ${needSaid('ffmpeg').fix}, then run this again.` }, 409);
  }

  let dataDir;
  let createdDataDir = false;
  if (opts.dataDir !== undefined && opts.dataDir !== null) {
    dataDir = path.resolve(opts.dataDir);
    checkEmptyDir(dataDir, 'data', 'the demo data folder');
  } else {
    dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cut0-demo-'));
    fs.chmodSync(dataDir, 0o700);
    createdDataDir = true;
  }
  const realDataTarget = resolveReal(dataDir);
  const keyDir = opts.keyDir ? path.resolve(opts.keyDir) : `${realDataTarget}-keys`;
  const footageDir = `${realDataTarget}-footage`;
  const rawCache = opts.cacheDir !== undefined ? opts.cacheDir : process.env.CUT0_EXTRACT_CACHE;
  const cacheDir = typeof rawCache === 'string' && rawCache.trim() ? path.resolve(rawCache.trim()) : undefined;
  try {
    checkEmptyDir(keyDir, 'keys', 'the demo keys folder');
    checkEmptyDir(footageDir, 'footage', 'the demo footage folder');
    if (cacheDir) {
      let lst = null;
      try { lst = fs.lstatSync(cacheDir); } catch (e) { if (e.code !== 'ENOENT') throw e; }
      if (lst) {
        if (lst.isSymbolicLink() || !lst.isDirectory()) {
          throw new Refusal({ field: 'cache', fix: `the extractor cache path (${cacheDir}) must be a plain folder (not a symlink or file): give a plain folder for --cache.` }, 409);
        }
        if ((process.getuid && lst.uid !== process.getuid()) || (lst.mode & 0o022) !== 0) {
          throw new Refusal({ field: 'cache', fix: `the extractor cache folder (${cacheDir}) must be owned by you and not group- or world-writable (mode 700).` }, 409);
        }
      }
    }
  } catch (e) {
    if (createdDataDir) fs.rmdirSync(dataDir);
    throw e;
  }
  if (!fs.existsSync(dataDir)) {
    fs.mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  }
  const realData = fs.realpathSync(dataDir);
  const project = opts.project ?? 'demo-film';
  const title = opts.title ?? 'Harbor Morning (Demo)';

  // Held while the clips are made, and then by the cut0 started on it: the folder that was found empty
  // stays this demo's, and no other cut0 begins a log in it meanwhile.
  const held = await holdFolder(realData, { what: 'cut0 demo' });
  try {
    if (fs.readdirSync(realData).some((n) => n !== NOTE && n !== LOCK_FILE)) throw new Refusal({ field: 'data', fix: 'the demo data folder already exists and is not empty: give a fresh folder so existing data is never overwritten.' }, 409);
    opts.begin?.();
    await makeClips(footageDir, opts.clipsDir ? path.resolve(opts.clipsDir) : null);
    // Its Claude Code chats are an empty folder of its own: an example never looks in the person's.
    fs.mkdirSync(path.join(realData, CHATS), { mode: 0o700 });
  } catch (e) { held.release(); throw e; }

  const runsFile = path.join(realData, RUNS);
  const daemon = await startDaemon({
    held,
    port,
    dataDir: realData,
    keyDir,
    claudeProjects: path.join(realData, CHATS),
    ...(opts.boardDir ? { boardDir: opts.boardDir } : {}),
    ...(opts.binDir ? { binDir: opts.binDir } : {}),
    ...(cacheDir !== undefined ? { cacheDir } : {}),
    quiet: opts.quiet ?? true,
    pollMs: 100,
    loadLimit: Infinity,
    // Somebody waits for all of it: nothing in it is held to the few cores a busy Mac leaves for later work.
    qos: null,
    agent: { command: [process.execPath, DEMO_AGENT, '--runs', runsFile], free: true, limits: { ask: 60, plan: 60, agent: 3600 } },
  });

  try {
    const store = daemon.store;
    const leadCtx = { ...store.tokenFor(daemon.leadToken), via: 'demo' };

    // 1. Ingest synthetic footage and wait for probes.
    await daemon.door.call('ingest', leadCtx, { project, folder: footageDir, title });
    const unread = 'the clips of the example film were not read in';
    await waitFor(() => {
      const failed = store.listJobs({ project, status: 'failed' }).find((j) => j.kind === 'scan');
      if (failed) throw new Said(`${unread}: ${failed.error}`);
      return store.listAssets(project).length === DEMO_CLIPS.length;
    }, { timeoutMs: opts.readMs ?? 6 * 60 * 1000, late: unread });
    const byName = {};
    for (const a of store.listAssets(project)) {
      const p = store.assetPaths(a.id, project)[0]?.path ?? '';
      byName[path.basename(p)] = a.id;
    }
    const files = Object.fromEntries(DEMO_CLIPS.map((c) => [c.uid, { content_id: byName[c.file] }]));

    // 2. Import synthetic Final Cut library read with linked asset content IDs so sequence previews play.
    const fcpEnv = extractorActor(EXTRACTOR, TOOL, `${TOOL} demo`);
    const { assets: fcpAssets, items: fcpItems } = recordsOf(buildLibraryDoc(), { keepNames: true, files });
    const fcpRun = store.startRun(fcpEnv, project, { params: { library: 'DEMO-LIB-1', digest: 'demo-1', names: true } });
    for (const a of fcpAssets) store.recordAsset(fcpEnv, project, { id: a.id, path: a.path, reference: true, type: a.type, probe: a.probe });
    store.observe(fcpRun, fcpItems);

    const seq = (id) => sequenceAssetId(id);
    const OPEN_V1 = seq('P-OPEN-V1');
    const OPEN_V2 = seq('P-OPEN-V2');
    const MID_V1 = seq('P-MID-V1');
    const MID_V2 = seq('P-MID-V2');
    const TURN_V1 = seq('P-TURN-V1');
    const TURN_V2 = seq('P-TURN-V2');
    const END_V1 = seq('P-END-V1');
    const ROUGH_V1 = seq('P-ROUGH-V1');

    // 3. Group the film into 4 ordered scenes with roles, lines, version states, and a prior route.
    ownerCommit(store, [{
      op: 'film',
      project,
      parts: [
        {
          name: 'Opening', role: 'hook', line: 'Establish morning motion before the first spoken line.', current: OPEN_V2,
          versions: [
            { sequence: OPEN_V1, label: 'Opening v1', state: 'superseded', direction: 'Hold wide shot before voice enters', why: 'Builds calm before the first cut.' },
            { sequence: OPEN_V2, label: 'Opening v2', state: 'done', built_s: 3, direction: 'Drop straight into morning motion', why: 'Tighter hook keeps momentum from frame one.' },
          ],
        },
        {
          name: 'Middle', role: 'build', line: 'Let harbor rhythm tighten across the middle cuts.', current: MID_V2,
          versions: [
            { sequence: MID_V1, label: 'Middle v1', state: 'superseded', direction: 'Steady harbor rhythm across frames', why: 'Even pacing gives the middle breathing room.' },
            { sequence: MID_V2, label: 'Middle v2', state: 'building', built_s: 2, planned_s: 3.5, row: 'Row 6', held: 'owner go', direction: 'Accelerate cuts toward the turn', why: 'Builds pace leading into the turn.' },
          ],
        },
        {
          name: 'Turn', role: 'turn', line: 'Shift perspective early with an audio lead.', current: TURN_V2,
          versions: [
            { sequence: TURN_V1, label: 'Turn v1', state: 'superseded', direction: 'Hard cut straight on the turn', why: 'Crisp visual snap marks the shift.' },
            { sequence: TURN_V2, label: 'Turn v2', state: 'done', built_s: 3, direction: 'Lead sound ahead of visual turn', why: 'Audio lead preps the shift half a second early.' },
          ],
        },
        {
          name: 'Ending', role: 'payoff', line: 'Give the closing dusk frame room to settle.', current: END_V1,
          versions: [
            { sequence: END_V1, label: 'Ending v1', state: 'superseded', direction: 'Hold on the dusk tone to close', why: 'Gives the final frame time to settle.' },
            { label: 'Ending v2', state: 'not built', planned_s: 3.5, held: 'closing title card', direction: 'Hold dusk frame for closing titles', why: 'Planned v2 closing awaits the title card.' },
          ],
        },
      ],
      prior_routes: [
        {
          name: 'Harbor Rough Cut v1',
          sequence: ROUGH_V1,
          dropped_at: '2026-06-01',
          why: 'Replaced the slow chronological rough cut with four focused arc parts.',
          pieces: [
            { name: 'Dawn arrival', sequence: OPEN_V1, replaced_by: 'Opening', why: 'Tightened into immediate motion.' },
            { name: 'Harbor walk', sequence: MID_V1, replaced_by: 'Middle' },
            { name: 'Midday shift', sequence: TURN_V1, replaced_by: 'Turn' },
            { name: 'Closing dock', sequence: END_V1, replaced_by: 'Ending' },
            { name: 'Post-credit tag', duration_s: 1.5, replaced_by: null, why: 'Dropped tag in v2.' },
          ],
        },
      ],
    }]);

    const sceneByName = (name) => store.sceneFor(project, name).id;
    const scOpen = sceneByName('Opening');
    const scMid = sceneByName('Middle');
    const scTurn = sceneByName('Turn');
    const scEnd = sceneByName('Ending');

    // 4. Add threads spanning scenes (covering all four kinds) and a standing owner note.
    const thLight = ownerCommit(store, [{
      op: 'thread', project, action: 'add', name: 'Morning light', kind: 'look', purpose: 'Track color shift from dawn through dusk',
      spans: [{ scene: scOpen, line: 'cool dawn bars' }, { scene: scMid, line: 'bright harbor contrast' }, { scene: scEnd, line: 'warm closing frame' }],
    }])[0].ref;
    const thSound = ownerCommit(store, [{
      op: 'thread', project, action: 'add', name: 'Harbor soundscape', kind: 'clip sound', purpose: 'Carry continuous tone across cuts',
      spans: [{ scene: scOpen, line: 'low opening tone' }, { scene: scTurn, line: 'rising pitch shift' }, { scene: scEnd, line: 'settling tail' }],
    }])[0].ref;
    const thSong = ownerCommit(store, [{
      op: 'thread', project, action: 'add', name: 'Harbor theme', kind: 'song', purpose: 'Drive momentum from opening through the turn',
      spans: [{ scene: scOpen, line: 'soft entrance' }, { scene: scMid, line: 'full pulse' }, { scene: scTurn, line: 'fade under turn' }],
    }])[0].ref;
    const thVoice = ownerCommit(store, [{
      op: 'thread', project, action: 'add', name: 'Opening voice', kind: 'voice', purpose: 'Frame the journey with two short spoken lines',
      spans: [{ scene: scOpen, line: 'first line over dawn' }, { scene: scEnd, line: 'closing line over dusk' }],
    }])[0].ref;
    ownerCommit(store, [{ op: 'precedent', project, kind: 'note', scene: scOpen, text: 'Keep the opening crisp and let sound carry across the first join.' }]);

    // 5. Mint two agent lanes and propose alternate versions with directions, why, and craft steps.
    const mintLane = (lane, role, titleText) => {
      const m = daemon.door.mint(leadCtx, { lane, project, role, title: titleText, scopes: ['read', 'propose', 'post', 'export'] });
      return { ...store.tokenFor(m.token), via: 'demo' };
    };
    const paceCtx = mintLane('pace-editor', 'pacing', 'Tighten scene rhythms');
    const soundCtx = mintLane('sound-editor', 'sound', 'Bridge audio across scenes');

    const dawn = byName['dawn.mp4'];
    const harbor = byName['harbor.mp4'];
    const turn = byName['turn.mp4'];
    const dusk = byName['dusk.mp4'];

    const openBranch = (await daemon.door.call('propose', paceCtx, {
      project,
      branches: [{
        scene: scOpen, label: 'Snappy opener', state: 'done', built_s: 3, direction: 'Cut on first motion peak', why: 'Shaves half a second of stillness off the head.',
        ranges: [{ asset: dawn, in: '1/2', out: '2' }, { asset: harbor, in: 0, out: '3/2' }],
      }],
    })).records.branches[0];
    await daemon.door.call('propose', paceCtx, {
      project,
      steps: [{ branch: openBranch, do: 'Trim opening head and match motion into harbor', why: 'Keeps eye moving across the join', check: 'Cut lands cleanly at 1.5 s', technique: 'match-cut', film_range: { in: '1/2', out: '2' } }],
    });

    const midBranch = (await daemon.door.call('propose', soundCtx, {
      project,
      branches: [{
        scene: scMid, label: 'Audio bridge middle', state: 'done', built_s: 3, direction: 'Lead harbor tone before cut', why: 'Ear anticipates the harbor shot before picture changes.',
        ranges: [{ asset: harbor, in: '1/2', out: '5/2' }, { asset: turn, in: 0, out: 1 }],
      }],
    })).records.branches[0];
    await daemon.door.call('propose', soundCtx, {
      project,
      steps: [{ branch: midBranch, do: 'Pull harbor audio half a second early over dawn', why: 'Softens transition into the middle build', check: 'Sound precedes picture cut by 15 frames', technique: 'j-cut', film_range: { in: '1/2', out: '5/2' } }],
    });

    const endBranch = (await daemon.door.call('propose', paceCtx, {
      project,
      branches: [{
        scene: scEnd, label: 'Crisp closing cut', state: 'done', built_s: 3, direction: 'Snap straight to closing dusk frame', why: 'Clean hard cut gives the ending punctuation.',
        ranges: [{ asset: turn, in: 2, out: 3 }, { asset: dusk, in: 0, out: 2 }],
      }],
    })).records.branches[0];
    await daemon.door.call('propose', paceCtx, {
      project,
      steps: [{ branch: endBranch, do: 'Hard cut from turn directly into closing shot', why: 'Gives a decisive final beat', check: 'Picture and tone switch on the same frame', technique: 'hard-cut', film_range: { in: '0', out: '3' } }],
    });

    // 6. Run one completed Agent run (sub-agent, step timing, craft concepts, two versions with directions).
    const COMPARE = 'Compare two split-edit cuts on the turn';
    const AUDITION = 'Audition tighter L-cut pacing across the middle';
    fs.writeFileSync(runsFile, JSON.stringify({
      [COMPARE]: { does: 'complete', project, a: turn, b: dusk, scene: scTurn },
      [AUDITION]: { does: 'live', project, a: harbor, b: turn, scene: scMid },
    }), { mode: 0o600 });
    const completed = daemon.runner.start({ mode: 'agent', project, scene: scTurn, role: 'rhythm', text: COMPARE }).run;
    await daemon.runner.live.get(completed)?.done;
    await daemon.runner.go({ run: completed }, {});
    await daemon.runner.live.get(completed)?.done;

    // 7. Start one Agent run that stays working live with an active sub-agent and in-flight steps.
    const liveRun = daemon.runner.start({ mode: 'agent', project, scene: scMid, role: 'pacing', text: AUDITION }).run;
    await daemon.runner.live.get(liveRun)?.done;
    await daemon.runner.go({ run: liveRun }, {});
    await waitFor(() => {
      const v = daemon.runner.view(`/api/board/runs/${liveRun}`, new URLSearchParams());
      return v.status === 'running' && v.running.length > 0 && v.subagents.some((s) => s.status === 'running');
    }, { timeoutMs: 15000, everyMs: 50 });

    return {
      daemon,
      project,
      dataDir: realData,
      keyDir,
      footageDir,
      boardLink: daemon.bootstrap,
      url: daemon.origin,
      scenes: { opening: scOpen, middle: scMid, turn: scTurn, ending: scEnd },
      threads: [thLight, thSound, thSong, thVoice],
      runs: { completed, live: liveRun },
      async stop() { await daemon.stop(); },
    };
  } catch (e) {
    await daemon.stop().catch(() => {});
    throw e;
  }
}
