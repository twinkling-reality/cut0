// A made-up film of eight versions of one part, with what the person said of three of them and the rules
// that were made from it, for the read of what became of a note (src/over-time.mjs) and for the pictures of
// it. Every clip, word and name is made up.
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { keepHeard } from '../src/claude-code/heard.mjs';
import { DAEMON, extractorActor } from '../src/store.mjs';
import { FILM } from './acts-made.mjs';

const run = promisify(execFile);

// What is said in two of the clips: each word from and to a second of the clip.
export const SAID = {
  boat: [[2, 2.4, 'we'], [2.5, 3, 'sail'], [3.1, 4, 'tonight']],
  gull: [[5, 5.4, 'look'], [5.5, 6.3, 'lanterns']],
};
export function listen(m, project = FILM, said = SAID) {
  for (const [what, words] of Object.entries(said)) {
    const run = m.d.store.startRun(extractorActor('cut0.speech', 'speech', 'test'), project, { asset: m.C[project][what] });
    m.d.store.observe(run, [{ name: 'speech.text', class: 'P', about: { asset: m.C[project][what], in: String(words[0][0]), out: String(words.at(-1)[1]) }, value: { text: words.map((w) => w[2]).join(' '), words } }]);
  }
  // In the others somebody says one short word at the start.
  for (const [what, id] of Object.entries(m.C[project])) {
    if (said[what]) continue;
    m.d.store.observe(m.d.store.startRun(extractorActor('cut0.speech', 'speech', 'test'), project, { asset: id }), [{ name: 'speech.text', class: 'P', about: { asset: id, in: '0.2', out: '0.5' }, value: { text: 'so', words: [[0.2, 0.5, 'so']] } }]);
  }
}

let line = 0;
export const typed = (m, text, project = FILM) => keepHeard(m.d.store.db, { key: `made:${++line}`, project, session: 'made-up-session', time: new Date().toISOString(), text });
export const tick = () => new Promise((r) => { setTimeout(r, 5); });

// The shots of the eight versions. The second one is said of, the third and the fifth too.
export const SHOTS = [
  [['boat', 0, 2.7], ['pier', 0, 4], ['gull', 2, 8]],
  [['boat', 0, 2.8], ['pier', 0, 4], ['gull', 2, 8]],
  [['boat', 0, 2.75], ['pier', 0, 1], ['gull', 2, 8]],
  [['boat', 0, 4.6], ['pier', 0, 3], ['gull', 2, 8]],
  [['boat', 0, 4.6], ['pier', 0, 3], ['gull', 2, 5.9], ['tide', 0, 3]],
  [['boat', 0, 4.6], ['pier', 0, 3], ['gull', 2, 7], ['tide', 0, 3]],
  [['boat', 0, 4.8], ['net', 0, 3], ['gull', 2, 7], ['tide', 0, 3]],
  [['boat', 0, 5], ['net', 0, 3], ['gull', 2, 7.5], ['tide', 0, 4]],
];
// The whole way: gives { v (the versions' ids, v[0] unused), rules }.
export async function eightVersions(m, { token } = {}) {
  listen(m);
  const v = [null];
  const rules = {};
  for (const [i, shots] of SHOTS.entries()) {
    const n = i + 1;
    v.push(await m.version('Opening', `Opening ${n}`, shots, { ...(token ? { token } : {}), ...(i ? { parent: v[i] } : {}) }));
    await tick();
    if (n === 2) rules.heard = typed(m, 'You stopped him in the middle of a word. Let it finish before you cut.');
    if (n === 3) {
      const r = await m.owned('ask_agent', { branch: v[3], text: 'No shot shorter than 2 seconds. The pier is gone before I see it.' });
      rules.ask = r;
    }
    if (n === 5) {
      rules.again = typed(m, 'Again the cut is in the middle of a word, at the gull this time.');
      await tick();
      const y = m.ok(await m.suggest({ measure: 'word.cut', quote: 'You stopped him in the middle of a word.', heard: rules.heard }, token ? { token } : {}), 201).records.check_proposals[0];
      await m.owned('rule', { suggestion: y, level: 'person' });
      await m.owned('rule', { text: 'No shot shorter than 2 seconds.', level: 'work' });
      await m.owned('rule', { text: 'Open on the water before anyone speaks.', level: 'work' });
    }
    await tick();
  }
  return { v, ...rules };
}
// The read, asked again until nothing is left to measure.
export async function learned(m, project = FILM) {
  for (let i = 0; i < 400; i++) {
    const r = await m.board(`/api/board/learned?project=${project}`);
    if (!r.entries.some((e) => e.agents?.measuring)) return r.entries;
    await new Promise((x) => { setTimeout(x, 20); });
  }
  throw new Error('still measuring');
}

// Pictures for the clips: a calm made-up sea for each, its own colours and horizon, drawn by ffmpeg, and a
// made-up voice of a few tones where a word is said.
const voice = (words) => {
  const on = words.map(([from, to]) => `between(t,${from},${to})*sin(PI*(t-${from})/${(to - from).toFixed(2)})`).join('+');
  return `0.18*(${on})*(${[1, 2, 3, 4, 6, 8, 11].map((k) => `sin(2*PI*${150 * k}*t+${k}*1.5*sin(2*PI*2*t))/${k}`).join('+')})`;
};
const SEAS = { boat: ['0xe9b98a', '0xf3dcc0', '0x31505e', '0x5d7f88', 0.46], pier: ['0x9fb8c6', '0xdfe6e4', '0x26424f', '0x4c6f78', 0.38], gull: ['0xc8d3d6', '0xf1e6d2', '0x5a7f86', '0x8fb0ae', 0.62], tide: ['0xd7a39a', '0xf0d3bd', '0x6d5a5f', '0xa88f86', 0.3], net: ['0x40566b', '0x8b9aa5', '0x1c2a36', '0x3a5361', 0.52] };
export async function pictures(m, dir, projects = [FILM]) {
  fs.mkdirSync(dir, { recursive: true });
  for (const p of projects) m.d.store.addFolder(DAEMON, p, { path: fs.realpathSync(dir) });
  for (const [what, [a, b, c, e, at]] of Object.entries(SEAS)) {
    const file = path.join(dir, `${what}.mp4`);
    const sky = Math.round(360 * at / 2) * 2;
    const part = (x, y, high) => `gradients=s=640x${high}:r=12:c0=${x}:c1=${y}:x0=320:y0=0:x1=320:y1=${high}:speed=0.00001:d=30`;
    await run('ffmpeg', ['-nostdin', '-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', part(a, b, sky), '-f', 'lavfi', '-i', part(c, e, 360 - sky), '-f', 'lavfi', '-i', 'anoisesrc=color=brown:amplitude=0.02:r=48000:d=30', '-f', 'lavfi', '-i', `aevalsrc=exprs='${voice(SAID[what] ?? [[0.2, 0.5, 'so']])}':s=48000:d=30`,
      '-filter_complex', '[0][1]vstack=inputs=2,format=yuv420p[v];[2][3]amix=inputs=2:normalize=0[a]', '-map', '[v]', '-map', '[a]', '-t', '30', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '26', '-g', '12', '-c:a', 'aac', '-movflags', '+faststart', file]);
    for (const p of projects) if (m.C[p]?.[what]) m.d.store.assetMedia(m.probe, m.C[p][what], { status: 'ready', serve: file, proxy: false });
  }
}
