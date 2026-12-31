// A made-up film in which something is not known of some clips, for the tests of the questions about them: a line that was hardly
// heard before a laugh, a joke of which one has to know something first, a laugh with nothing before it, and somebody without a name
// who is there on three days. The files are drawn by ffmpeg, each in its own colours with a tone; what is known of them is put.
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import { DAEMON, agentActor, extractorActor } from '../src/store.mjs';
import { madeClip } from './moments-made.mjs';

const run = promisify(execFile);
const PICTURES = [
  ['kettle', 'mandelbrot=size=1280x720:rate=25:start_scale=1.2:end_scale=0.6', 330], ['bet', 'gradients=size=1280x720:rate=25:c0=0x24505a:c1=0xd9a441:c2=0x7c3f58:nb_colors=3:speed=0.02', 262],
  ['laugh', 'gradients=size=720x1280:rate=25:c0=0x1d3461:c1=0xe07a5f:nb_colors=2:speed=0.03', 392], ['red', 'testsrc2=size=1280x720:rate=25', 220],
];
export async function madeFiles(dir, seconds = 12) {
  fs.mkdirSync(dir, { recursive: true }); const out = {};
  for (const [name, source, hz] of PICTURES) {
    out[name] = path.join(dir, `${name}.mp4`); if (fs.existsSync(out[name])) continue;
    await run('nice', ['-n', '15', 'ffmpeg', '-nostdin', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', source, '-f', 'lavfi', '-i', `aevalsrc=0.08*sin(2*PI*${hz}*t):s=48000`, '-t', String(seconds), '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-movflags', '+faststart', out[name]]);
  }
  return out;
}

export const UNSURE = 'put the kettle on the raft'; export const KNOW = 'that he lost a bet the day before';
const UNCLEAR = { alike: 0.4, over_db: 20 }; const CLEAR = { alike: 1, over_db: 20 };
export const seenMoving = (store, project, asset, spans, moments = []) => store.observe(store.startRun(extractorActor('moments', 'made', '1'), project, { asset }), [
  { name: 'clip.motion', about: { asset }, value: { version: 2, per_s: 4, by: 'local', model: 'made', spans, left: 0, lines: [] }, class: 'D' },
  ...moments.map((m) => ({ name: 'moment.turn', about: { asset, in: String(m.before.from_s), out: String(m.after.to_s), in_s: m.before.from_s, out_s: m.after.to_s }, value: m, text: m.turn.what, class: m.heard ? 'P' : 'D' })),
]);

export function madeQuestions(store, project, files = {}) {
  store.createProject(DAEMON, { id: project, title: 'A Week at the Lake' }); const day = (n, hour) => `2024-06-0${n}T${String(hour).padStart(2, '0')}:00:00+02:00`; const own = (name) => (files[name] ? { path: files[name] } : {});
  const c = {
    kettle: madeClip(store, project, { n: 1, at: day(1, 10), said: [[2, 'speaker-1', UNSURE, UNCLEAR]], heard: [[4.2, 6, 'laughter', 0.9]], people: 4, ...own('kettle') }),
    bet: madeClip(store, project, { n: 2, at: day(1, 14), bursts: [[6, 9]], ...own('bet') }),
    laugh: madeClip(store, project, { n: 3, at: day(2, 10), said: [[0.5, 'speaker-1', 'nice weather today', CLEAR]], heard: [[7, 9, 'laughter', 0.9]], people: 4, size: [720, 1280], ...own('laugh') }),
    clear: madeClip(store, project, { n: 4, at: day(2, 15), said: [[2, 'speaker-1', 'the oven is on fire', CLEAR]], heard: [[4, 6, 'laughter', 0.9]] }),
    idle: madeClip(store, project, { n: 5, at: day(3, 9), said: [[2, 'speaker-1', 'some words in the wind', UNCLEAR]] }),
    held: madeClip(store, project, { n: 6, at: day(3, 12), said: [[2, 'speaker-1', 'nobody may hear this', UNCLEAR]], heard: [[3.8, 6, 'laughter', 0.9]] }),
    red: madeClip(store, project, { n: 7, at: day(3, 18), ...own('red') }), red2: madeClip(store, project, { n: 8, at: day(4, 9) }), red3: madeClip(store, project, { n: 9, at: day(5, 9) }),
  };
  store.hold(DAEMON, { asset: c.held, hold: true });
  seenMoving(store, project, c.bet, [[0, 12]], [{ before: { from_s: 3, to_s: 5.6, what: 'a man stands on a jetty in a suit' }, turn: { from_s: 5.6, to_s: 6.6, at_s: 6, at_by: 'measured', what: 'he steps into the lake in his suit' }, after: { from_s: 6.6, to_s: 9, what: 'the others cheer' }, who: ['man in a suit'], reaction: 'the others cheer', kind: 'joke', know_first: KNOW, said: [], heard: false }]);
  seenMoving(store, project, c.laugh, [[0, 12]]);
  const looker = agentActor('looker', { tool: 'test' }); store.addHappeningAct(looker, project, { act: 'person', key: 'p1', looks: 'man in a red hat', clips: [c.red] });
  for (const id of [c.red, c.red2, c.red3]) store.addRangeFact(looker, project, { asset: id, from_s: 0, to_s: 12, kind: 'shot_description', label: 'The man in a red hat waves', value: { happening: 'hp0123456789', raw: 'P1 waves from the shore', who: ['p1'], at_s: 4 } });
  return c;
}
