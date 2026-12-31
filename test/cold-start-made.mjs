// A made-up film as large as a real one for what a start of cut0 costs with it (scripts/bench-start.mjs): 3,546 clips with all that is
// measured of them, 1,772 photos, faces, what was written of the clips and what turns in them, laughs, and a Final Cut library read again so
// often that the log has as many events as asked for. Nothing in it is anyone's.
import crypto from 'node:crypto';
import { EXTRACTOR as FCP, TOOL as FCP_TOOL } from '../src/fcp/connector.mjs';
import { agentActor, extractorActor } from '../src/store.mjs';
import { SIGLIP2_DIM, upsertVisualEmbeddings } from '../src/visual-search.mjs';
import { seenMoving } from './clip-questions-made.mjs';
import { makeRealSize, SIZE } from './real-size-made.mjs';

const r3 = (x) => Math.round(x * 1000) / 1000;
// Numbers of length one that lie near one of a few: whose face it is, or what the place looks like.
function near(seed, who, dim, off = 0.35) {
  const bytes = (s) => { const b = crypto.createHash('shake256', { outputLength: dim }).update(s).digest(); return Float32Array.from(b, (x) => (x - 127.5) / 127.5); };
  const [a, b] = [bytes(`of ${who}`), bytes(`${seed}`)]; const v = a.map((x, i) => x + off * b[i]); const l = Math.hypot(...v); return v.map((x) => x / l);
}
// Three or four clips within some minutes, then nothing for some hours: about 1,000 happenings in 120 days.
const minute = (i) => { const n = Math.floor(i / 3.5); return Math.floor(n / 8) * 1440 + (n % 8) * 80 + (i - Math.ceil(n * 3.5)) * 3; };
const b64 = (v) => Buffer.from(v.buffer).toString('base64');

export function makeColdStart(store, { project = 'film', clips = 3546, photos = 1772, events = 1_300_000, people = 14 } = {}) {
  const film = makeRealSize(store, { project, size: { ...SIZE, clips, parts: 8, versions: 6, shots: 40, reads: 1, whole: true, camera: (i) => (i % 13 === 0 ? 'MC-2' : 'MC-1'), minute } }); const looker = agentActor('looker', { tool: 'made', version: '1' });
  store.ownerFinish(((b) => ({ challenge: b.challenge, events: b.events }))(store.ownerBegin([{ op: 'setting', project, name: 'vision.faces', value: true }])));
  const E = Object.fromEntries([['probe', 'ffprobe'], ['meta', 'ffprobe format tags'], ['vision', 'Vision'], ['sound', 'SoundAnalysis'], ['faces', 'Vision'], ['faces-reid', 'AuraFace']].map(([n, tool]) => [n, extractorActor(n, tool, '1')]));
  store.atomic(() => film.clips.forEach((c, i) => {
    const run = (env, items, params = {}) => store.observe(store.startRun(env, project, { asset: c.id, params }), items);
    // Every second clip has faces, one to three in a picture, a picture each two seconds.
    if (i % 2 === 0) {
      const frames = Array.from({ length: Math.min(12, Math.ceil(c.dur / 2)) }, (_, k) => ({ t: k * 2, faces: Array.from({ length: 1 + (i % 3) }, (_x, j) => ({ box: [r3(0.1 + j * 0.28), 0.2, 0.12, 0.2], capture_quality: 0.7, confidence: 0.95, det_score: 0.9, print_b64: b64(near(`${i} ${k} ${j}`, (i * 7 + j * 3) % people, 512)) })) }));
      run(E['faces-reid'], [{ name: 'vision.faces_reid', value: { model: 'auraface-v1', dim: 512, frames, count: frames.length, local_only: true } }]);
      run(E.faces, [{ name: 'vision.faces', value: { frames: frames.map((f) => ({ t: f.t, faces: f.faces.map(({ box, capture_quality }, j) => ({ box, capture_quality, print_b64: b64(near(`v${i} ${f.t} ${j}`, (i * 7 + j * 3) % people, 128)) })) })) } }]);
    }
    if (i % 8 === 0) run(E.sound, [{ name: 'sound.windows', value: { windows: Array.from({ length: Math.floor(c.dur) }, (_, k) => ({ d: 1, speech: k < 4 ? 0.8 : 0.05, t: k, top: [k === 5 || k === 6 ? ['laughter', 0.9] : [k < 4 ? 'speech' : 'wind', 0.8]] })) } }]);
    if (i % 7 === 0) seenMoving(store, project, c.id, [[0, c.dur]], [{ before: { from_s: 1, to_s: 4, what: 'somebody stands there' }, turn: { from_s: 4, to_s: 5, at_s: 4.5, at_by: 'measured', what: 'somebody jumps into the water' }, after: { from_s: 5, to_s: 7, what: 'the others laugh' }, who: ['man in a hat'], reaction: 'the others laugh', kind: 'joke', know_first: null, said: [], heard: false }]);
    if (i % 3 === 0) store.addRangeFact(looker, project, { asset: c.id, from_s: 0, to_s: c.dur, kind: 'shot_description', label: `Somebody walks to boat ${i}`, value: { happening: 'hp0123456789', at_s: 3 } });
  }));
  store.atomic(() => {
    for (let i = 0; i < photos; i++) {
      const id = `a${crypto.hash('sha256', `made-photo-${i}`, 'hex').slice(0, 16)}`; const run = (env, items) => store.observe(store.startRun(env, project, { asset: id, params: {} }), items);
      store.recordAsset(E.probe, project, { id, path: `/made-up/photos/photo_${i}.jpg`, type: 'image', probe: { type: 'image', bytes: 1000, width: 4000, height: 3000 } });
      run(E.meta, [{ name: 'meta.taken', value: { time: new Date(Date.parse('2026-02-01T09:00:00Z') + minute(i * 2) * 60e3).toISOString(), day: null } }]);
      run(E.vision, [{ name: 'vision.frames', value: { frames: [{ t: 0, labels: [['outdoor', 0.8], ['water', 0.6]], people: i % 3, faces: i % 2, aesthetics: 0.4 }] } }]);
    }
  });
  // The library is read again until the log is as long as asked for.
  const row = store.db.prepare("SELECT run FROM observations WHERE project = ? AND name LIKE 'fcp.%' ORDER BY event DESC LIMIT 1").get(project).run; const items = store.db.prepare('SELECT asset, name, value, in_s, out_s, t_in, t_out FROM observations WHERE project = ? AND run = ? ORDER BY event').all(project, row)
    .map((r) => ({ name: r.name, value: JSON.parse(r.value), about: { asset: r.asset, ...(r.t_in !== null && r.t_out !== null ? { in: r.t_in, out: r.t_out } : {}) } }));
  const fcp = extractorActor(FCP.replace(/^cut0\./, ''), FCP_TOOL, '1');
  for (let n = 1; store.head().id < events; n++) store.atomic(() => { const run = store.startRun(fcp, project, { params: { library: 'LIB-MADE', digest: `d${n}`, names: false, project_names: true, projects: 8 } }); for (let i = 0; i < items.length; i += 2000) store.observe(run, items.slice(i, i + 2000)); });
  return { ...film, items: items.length };
}
