// A made-up film, a large one: 900 clips, 6 parts with 9 versions of 20 shots each, 30
// rules and a Final Cut library read again and again. It is written the way the programs write it
// (src/ingest/handlers, src/fcp/connector.mjs), with fewer numbers in each series. Nothing in it is
// anyone's: the ids, words and places come from a small seeded random. size.described: how many of the
// clips have a description in words, all unless it says so. size.whole: the series are as long as the programs
// write them, a loudness each 50 ms, a movement each frame and a look each second, and the camera moves, for a test of what
// reading them costs. size.camera, size.minute: which camera a clip is of, and at which minute it was filmed.
import crypto from 'node:crypto';
import { DAEMON, extractorActor, agentActor } from '../src/store.mjs';
import { recordsOf, sequenceAssetId, EXTRACTOR as FCP, TOOL as FCP_TOOL } from '../src/fcp/connector.mjs';

export const SIZE = Object.freeze({ clips: 900, parts: 6, versions: 9, shots: 20, rules: 30, reads: 12 });
const SAY = ['okay so we are finally here', 'look at that light on the water', 'this is the best tea i have ever had', 'wait wait do it again', 'it is so quiet out here', 'that was not in the plan'];
const SEEN = ['two people walk along a pebble beach', 'a ferry leaves a small dock', 'hands pour tea at a camp stove', 'a car drives up a mountain road', 'sheep cross a gravel path', 'waves hit black rocks'];
const r3 = (x) => Math.round(x * 1000) / 1000;

export function makeRealSize(store, { project = 'film', size = SIZE } = {}) {
  let seed = 12345;
  const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
  const pick = (a) => a[Math.floor(rnd() * a.length)];
  const aid = (what, i) => `a${crypto.createHash('sha256').update(`made-${what}-${i}`).digest('hex').slice(0, 16)}`;
  const owner = (op) => { const b = store.ownerBegin([op]); return store.ownerFinish({ challenge: b.challenge, events: b.events })[0]; };
  const E = Object.fromEntries([['probe', 'ffprobe'], ['meta', 'ffprobe format tags'], ['loudness', 'ffmpeg ebur128'], ['motion', 'ffmpeg signalstats YDIF'], ['sound', 'SoundAnalysis'], ['vision', 'Vision'], ['segment', 'cut0 moments'], ['speech', 'SpeechTranscriber'], ['vlm', 'made model'], ['music', 'cut0 music']].map(([n, tool]) => [n, extractorActor(n, tool, '1')]));
  store.createProject(DAEMON, { id: project, title: 'Film' });
  const step = size.whole ? { loud: 0.05, move: 1 / 30, look: 1 } : { loud: 0.5, move: 1, look: 2 };
  // How the picture moves in clip i at look k: another way every 5 s, by a hand, to a side, up, closer or not at all.
  const turn = (k) => (k % 2 ? 1 : -1);
  const camera = (i, k) => (size.whole ? [[0.05 * turn(k), 0.04 * turn(k >> 1), 0], [0.2, 0.01, 0], [0, -0.15, 0], [0.01, 0, 0.2], [0, 0, 0], [-0.12, 0, 0]][(i + Math.floor(k / 5)) % 6] : [0, 0, 0]);

  const clips = [];
  store.atomic(() => {
    for (let i = 0; i < size.clips; i++) {
      const id = aid('clip', i);
      const frames = 240 + Math.floor(rnd() * 750);
      const dur = r3(frames / 30);
      clips.push({ id, dur, frames });
      const run = (env, params, items) => store.observe(store.startRun(env, project, { asset: id, params }), items);
      const range = (a, b) => ({ asset: id, in: `${Math.floor(a * 10)}/10`, out: `${Math.floor(b * 10)}/10` });
      store.recordAsset(E.probe, project, { id, path: `/made-up/day${Math.floor(i / 90)}/clip_${i}.mov`, type: 'video', probe: { type: 'video', bytes: 1000, width: 1920, height: 1080, duration: dur, duration_exact: `${frames}/30`, fps: 30, rate: '30', frames, codec: 'hevc', audio: 'aac' } });
      run(E.meta, { reader: 2 }, [{ name: 'meta.camera', value: { make: 'MadeCam', model: size.camera ? size.camera(i) : pick(['MC-1', 'MC-2']) } }, { name: 'meta.taken', value: { time: new Date(Date.parse('2026-02-01T08:00:00Z') + (size.minute ? size.minute(i) * 60e3 : i * 240e3)).toISOString(), day: null } }]);
      const level = -38 + rnd() * 18;
      run(E.loudness, { block_s: step.loud }, [{ name: 'loudness.momentary', value: { t0: 0.4, step: step.loud, values: Array.from({ length: Math.floor(dur / step.loud) }, () => r3(level + rnd() * 12)) } }, { name: 'loudness.summary', value: { integrated: r3(level), lra: 6, true_peak: -2, unit: 'LUFS' } }]);
      run(E.motion, { scale: 320 }, [{ name: 'motion.ydif', value: { times: Array.from({ length: Math.floor(dur / step.move) }, (_, k) => r3(k * step.move)), values: Array.from({ length: Math.floor(dur / step.move) }, () => r3(1 + rnd() * 9)) } }, { name: 'motion.held', value: { count: 0, frames: [] } }]);
      const talk = rnd() < 0.6;
      run(E.sound, { window_s: 1 }, [{ name: 'sound.windows', value: { windows: Array.from({ length: Math.floor(dur) }, (_, k) => ({ d: 1, speech: talk ? 0.8 : 0.01, t: k, top: [[talk ? 'speech' : 'wind', 0.8]] })) } }]);
      const subject = pick(SEEN);
      const people = /people|hands/.test(subject) ? 1 : 0;
      run(E.vision, { every_s: 1 }, [{ name: 'vision.frames', value: { frames: Array.from({ length: Math.ceil(dur / step.look) }, (_, k) => ({ t: k * step.look, labels: [['outdoor', 0.8], [pick(['sky', 'water', 'tree', 'road']), 0.6]], people, faces: people, ...(people ? { face_boxes: [{ box: [0.4, 0.3, 0.1, 0.18], yaw: 0.1 }] } : {}), aesthetics: r3(rnd()), utility: false, moves: camera(i, k).slice(0, 2), grow: camera(i, k)[2] })) } }]);
      run(E.segment, { min: 1 }, Array.from({ length: 3 }, (_, k) => ({ name: 'segment.moment', about: range((k * dur) / 3, ((k + 1) * dur) / 3), value: { why: ['picture changes'], speech: talk ? 0.7 : 0, loudness: r3(level) } })));
      if (talk) run(E.speech, { locale: 'en-US' }, [0, 1].map((k) => { const text = pick(SAY); const a = 1 + k * 3; return { name: 'speech.text', class: 'P', about: range(a, a + 2), value: { text, words: text.split(' ').map((w, j) => [r3(a + j * 0.2), r3(a + j * 0.2 + 0.18), w]), locale: 'en-US', speaker: `speaker-${k + 1}` }, text }; }));
      if (i < (size.described ?? Infinity)) run(E.vlm, { pass: 'clip' }, [{ name: 'vlm.shot', about: range(0, dur), value: { shot_description: `A shot where ${subject}.`, action: 'moving', framing: pick(['wide', 'medium', 'closeup']), camera_motion: 'handheld', place_setting: 'made place', backend: 'local' }, text: subject }]);
    }
  });
  const song = aid('song', 0);
  store.atomic(() => {
    store.recordAsset(E.probe, project, { id: song, path: '/made-up/songs/song.wav', type: 'audio', probe: { type: 'audio', bytes: 1000, duration: 180, duration_exact: '180', codec: 'pcm_s16le', audio: 'pcm_s16le' } });
    const beats = Array.from({ length: 360 }, (_, k) => r3(k * 0.5));
    store.observe(store.startRun(E.music, project, { asset: song, params: {} }), [{ name: 'music.beats', value: { beats, downbeats: beats.filter((_, k) => k % 4 === 0), meter: 4, unit: 's' } }, { name: 'music.tempo', value: { bpm: 120, confidence: 0.9 } }]);
  });

  // The Final Cut library: one project a part, every clip in the event, read again each time it is saved.
  const at = (f) => `${f}/25s`;
  const assets = [...clips.map((c, i) => ({ uid: `V${i}`, startR: '0s', durationR: `${c.frames}/30s`, uttype: 'public.mpeg-4', fps: 25, video: true, audio: true, ref: `v${i}.mov` })), { uid: 'S0', startR: '0s', durationR: '180s', uttype: 'public.wav', audio: true, audioRate: 48000, ref: 's0.wav' }];
  const files = Object.fromEntries([...clips.map((c, i) => [`V${i}`, { content_id: c.id, size: 1000 }]), ['S0', { content_id: song, size: 1000 }]]);
  const projects = Array.from({ length: size.parts }, (_, p) => ({
    id: `P${p}`, name: `Part ${p + 1}`, event: `Part ${p + 1}`, durationR: at(64 * 50), duration: 128, frameDuration: '1/25s', fps: 25, frameSize: [1920, 1080], modDate: '2026-03-01T10:00:00Z', markers: [],
    timeline: Array.from({ length: 64 }, (_, k) => ({
      kind: 'clip', id: `p${p}c${k}`, lane: 0, startR: at(k * 50), durationR: at(50), sourceStartR: `${k % 5}s`, assetUIDs: [`V${(p * 64 + k) % clips.length}`],
      ...(k === 0 ? { connected: [{ kind: 'clip', id: `p${p}song`, lane: -1, startR: at(0), durationR: at(64 * 50), sourceStartR: '0s', assetUIDs: ['S0'] }] } : {}),
    })),
  }));
  const library = recordsOf({ library: { libraryID: 'LIB-MADE' }, assets, projects }, { keepProjectNames: true, files });
  const fcp = extractorActor(FCP.replace(/^cut0\./, ''), FCP_TOOL, '1');
  for (let n = 0; n < size.reads; n++) {
    store.atomic(() => {
      const run = store.startRun(fcp, project, { params: { library: 'LIB-MADE', digest: `d${n}`, names: false, project_names: true, projects: projects.length } });
      if (!n) for (const a of library.assets) store.recordAsset(fcp, project, { id: a.id, path: a.path, reference: true, type: a.type, probe: a.probe });
      for (let i = 0; i < library.items.length; i += 2000) store.observe(run, library.items.slice(i, i + 2000));
    });
  }

  // The film, its parts, their versions, and the person's rules.
  owner({ op: 'film', project, sequences: projects.map((p) => sequenceAssetId(p.id)) });
  const scenes = store.sceneRows(project).filter((r) => r.id !== 'film' && r.status === 'live').map((r) => r.id);
  const lane = agentActor('editor', { tool: 'made', version: '1' });
  const versions = [];
  store.atomic(() => {
    for (let p = 0; p < size.parts; p++) {
      let parent;
      for (let v = 0; v < size.versions; v++) {
        const ranges = Array.from({ length: size.shots }, (_, k) => { const c = clips[(p * 40 + k * 2 + (k % 7 === v % 7 ? v : 0)) % clips.length]; const a = (k + v) % 4; return { asset: c.id, in: a, out: a + 2 + ((k * 7 + v) % 5) / 2 }; });
        const b = store.addBranch(lane, project, { scene: scenes[p], label: `Part ${p + 1} v${v + 1}`, rationale: `Made up: opens on the wide, then holds the hands longer than v${v}.`, ranges, ...(parent ? { parent } : {}) });
        versions.push(b.id);
        parent = b.id;
      }
    }
  });
  for (let i = 0; i < size.rules; i++) owner({ op: 'precedent', project, kind: 'rule', topics: [pick(['pace', 'song', 'cut', 'sound'])], text: `Made-up rule ${i}: let the place breathe before a face.`, ...(i % 3 ? { scene: scenes[i % scenes.length] } : {}) });
  return { project, clips, song, scenes, versions };
}
