// Made-up months of footage by several cameras as clocksOf and farClocks take them, without any files: what each camera heard of
// a place is a loudness curve made straight from what happened there, and what was said is said by nobody. What each clock is off
// by is known here and told to nobody.
import { buildAudioEnvelope } from '../src/footage/derived-audio.mjs';
import { heardIn } from '../src/footage/clock-far.mjs';
import { speechSpans } from '../src/ingest/common.mjs';
import { DAEMON, extractorActor } from '../src/store.mjs';
import { dice } from './two-cameras-made.mjs';

export const DAY = 86400;
const STEP = 0.05;
const WORDS = 'river window orange button ladder carpet yellow bottle garden pocket silver candle hammer pepper blanket mirror tunnel basket feather anchor lantern saddle violin compass pillow marble copper ginger helmet jacket kettle lemon magnet napkin oyster parcel quarry ribbon salmon turnip umbrella velvet walnut zipper acorn barrel cactus dragon engine falcon goblet hazel island jungle kitten locket meadow needle orchid paddle quiver rocket shovel temple urchin valley wagon'.split(' ');
const SMALL = 'the a it is we you and to so of in that this was on'.split(' ');
export const SAYINGS = ['where are we going to go now', 'can you take a picture of us please', 'i think we should go and eat something', 'oh my god look at that over there', 'wait wait wait let me get my camera out'];

// What happens in a place: bangs, talk and laughs as a level every 50 ms, and what is said in it.
export function scene(r, seconds, { talk = true, words = true, own = null } = {}) {
  const n = Math.ceil(seconds / STEP); const level = new Float32Array(n).fill(-46); const said = [];
  const up = (at, long, db) => { for (let i = Math.max(0, Math.floor(at / STEP)); i < Math.min(n, (at + long * 3) / STEP); i += 1) { const t = i * STEP - at; const v = db - (t > long ? (t - long) * 40 : 0); if (v > level[i]) level[i] = v; } };
  for (let t = r() * 2; t < seconds; t += 0.5 + r() * 4) up(t, 0.05 + r() * 0.4, -34 + r() * 22);
  if (talk) for (let t = r() * 3; t < seconds - 2;) {
    const line = own ?? (r() < 0.2 ? SAYINGS[Math.floor(r() * SAYINGS.length)].split(' ') : Array.from({ length: 4 + Math.floor(r() * 9) }, () => (r() < 0.55 ? SMALL[Math.floor(r() * SMALL.length)] : WORDS[Math.floor(r() * WORDS.length)])));
    for (const w of line) { up(t, 0.08 + r() * 0.14, -30 + r() * 12); if (words) said.push([t, w]); t += 0.22 + r() * 0.2; } t += 0.6 + r() * 5;
  }
  return { seconds, level, said };
}
// What one camera has of it from `from` on: its own microphone, noise and level, and a few words it hears as others.
export function hears(r, s, from, seconds, { noise = 3, deaf = 0.12 } = {}) {
  const n = Math.floor(seconds / STEP); const k = Math.round(from / STEP); const floor = -44 + r() * 8; const gain = -4 + r() * 8; const values = []; let wind = 0;
  for (let i = 0; i < n; i += 1) { wind = 0.98 * wind + 0.02 * r.bell(); const v = Math.max((s.level[i + k] ?? -60) + gain, floor + wind * 25); values.push(Math.round((v + r.bell() * noise * 0.5) * 100) / 100); }
  // Each value is of 400 ms, so what is loud for a moment is loud in eight of them.
  const curve = values.map((_, i) => { let p = 0; for (let j = Math.max(0, i - 7); j <= i; j += 1) p += 10 ** (values[j] / 10); return 10 * Math.log10(p / 8); });
  return { values: curve, said: s.said.filter(([t]) => t >= from && t < from + seconds - 0.3).map(([t, w]) => [t - from, r() < deaf ? 'hm' : w]) };
}
export const T0 = Date.parse('2024-05-01T00:00:00Z') / 1000;

// cams: [{ cam, clips (a day), share (how often it stands beside another), off(t) (what its clock lacks at a moment), days (which), zone }]. The
// first is the one the others are beside. songs: so many songs are played now and then wherever somebody films, each always the same. Gives clips with `real`, when each truly began, and `off`.
export function season(seed, cams, { days = 120, words = true, talk = 0.8, each = [8, 40], songs = 0, played = 0.15 } = {}) {
  const r = dice(seed); const known = Array.from({ length: songs }, () => scene(r, 60, { words })); const clips = []; let made = 0; const main = [];
  const put = (cam, real, seconds, heard, env = true) => {
    const start = Math.floor(real - (cam.off?.(real) ?? 0)); const id = `a${String(made).padStart(5, '0')}`; made += 1;
    const x = { asset: id, cam: cam.cam, start, dur: seconds, day: new Date(start * 1000).toISOString().slice(0, 10), env: env ? buildAudioEnvelope({ values: heard.values, step: STEP, t0: 0.4 }, null) : null, zone: !!cam.zone, loose: false, named: true, music: false, said: words ? heard.said : [], n: made, count: 'c', real, curve: heard.values };
    clips.push(x); return x;
  };
  // A song over what else is heard there.
  const sung = (s) => {
    if (!songs || r() >= played) return s; const k = known[Math.floor(r() * songs)]; const from = Math.floor(r() * 200); const level = s.level.map((v, i) => Math.max(v - 4, k.level[i + from] ?? -60)); s.music = r() < 0.7;
    return { ...s, level, music: s.music, said: k.said.filter(([t]) => t >= from * STEP && t < from * STEP + s.seconds).map(([t, w]) => [t - from * STEP, w]) };
  };
  const long = () => each[0] + r() * (each[1] - each[0]);
  for (let d = 0; d < days; d += 1) {
    const [first, ...rest] = cams; const at = []; const many = first.days && !first.days(d) ? 0 : Math.round(first.clips * (0.5 + r()));
    for (let i = 0; i < many; i += 1) { const seconds = long(); const real = T0 + d * DAY + 3600 * (8 + r() * 12); const s = sung(scene(r, seconds + 40, { talk: r() < talk, words })); put(first, real, seconds, hears(r, s, 20, seconds)).music = !!s.music; at.push({ s, real: real - 20, seconds: seconds + 40 }); main.push(at.at(-1)); }
    for (const cam of rest) {
      if (cam.days && !cam.days(d)) continue; const n = Math.round(cam.clips * (0.5 + r()));
      for (let i = 0; i < n; i += 1) {
        const with_ = at.length && r() < cam.share ? at[Math.floor(r() * at.length)] : null; const seconds = long(); let alone = null;
        if (with_) { const from = Math.max(0, Math.min(with_.seconds - 12, 5 + r() * 25)); const lasts = Math.min(seconds, with_.seconds - from); put(cam, with_.real + from, lasts, hears(r, with_.s, from, lasts)).music = !!with_.s.music; } else put(cam, T0 + d * DAY + 3600 * (8 + r() * 12), seconds, hears(r, alone = sung(scene(r, seconds, { talk: r() < talk, words })), 0, seconds)).music = !!alone.music;
      }
    }
  }
  clips.sort((a, b) => a.real - b.real); clips.forEach((c, i) => { c.n = i + 1; }); return clips;
}

// What cut0 writes of the sound of a clip where these words are spoken ([[second, word]]) and music is that sure of itself all along: sound.speech and sound.windows.
export function soundsOf(r, seconds, spoken, tune = 0) {
  const spans = []; for (const [t] of spoken) { const last = spans.at(-1); if (last && t - last[1] < 1) last[1] = t + 0.4; else spans.push([t, t + 0.4]); }
  const windows = Array.from({ length: Math.max(1, Math.floor(seconds)) }, (_, t) => { const speech = spans.some(([a, b]) => a < t + 1 && b > t) ? 0.6 + r() * 0.35 : r() * 0.1; const music = tune ? Math.min(0.95, tune * (0.5 + r())) : r() * 0.04; return { t, d: 1, speech, top: [['speech', speech], ['music', music], ['laughter', r() * 0.2]].sort((p, q) => q[1] - p[1]) }; });
  return { spans: speechSpans(windows), windows };
}

// A second camera that lies in a bag most of the time: `clips` of it over four months, years off and losing some seconds a day, and three phones, of which one
// names no zone. playlist: the same songs in the same order were played on this many evenings the camera filmed and as many others the phones did, { bag, phones },
// `known` of those clips are known to have music in them. together: all moments are of one evening;
// on: the evening each is of. bar: they were in places where music played, so all of them count as having some. sounds: cut0 heard the clips for talk and music as well.
// over: how often people talk over the playlist, never the same twice, and loud: how much louder than they it is, in dB. Seven moments are all it shares with them, of 3 to 92 seconds, with talk in three, and everything else it filmed while no phone did.
export const SHARED = [3, 6, 9, 11, 18, 20, 92];
export function bagged(seed, { clips: many = 440, days = 120, phones = 4, songs = 0, shared = SHARED, back = null, noise = 5, playlist = null, known = 0.85, together = false, on = null, bar = false, sounds = false, over = 0.5, loud = 6 } = {}) {
  const r = dice(seed); const long = 300 + Math.floor(r() * 2600); const drift = (2 + r() * 7) * (r() < 0.8 ? 1 : -1); const odd = Math.floor(r() * DAY); const off = back ?? ((t) => long * DAY + odd + (drift * (t - T0)) / DAY); const cams = ['Phone', 'Second', 'Third'];
  const clips = season(seed + 7000, [{ cam: 'Phone', clips: phones, zone: true }, { cam: 'Second', clips: phones, share: 0.15, off: () => 0.4, zone: true }, { cam: 'Third', clips: phones, share: 0.15 }], { days, songs }); const at = [];
  const free = (from, to) => clips.every((c) => c.real > to + 5 || c.real + c.dur < from - 5); const anywhen = () => T0 + Math.floor(r() * days) * DAY + 3600 * (8 + r() * 12);
  const put = (cam, real, seconds, heard, lacks, { spoken = null, tune = 0 } = {}) => { const start = Math.floor(real - lacks); const x = { asset: `b${String(at.length).padStart(5, '0')}`, cam, start, dur: seconds, day: new Date(start * 1000).toISOString().slice(0, 10), env: buildAudioEnvelope({ values: heard.values, step: STEP, t0: 0.4 }, null), zone: cam !== 'Third' && cam !== 'Bag', loose: false, named: true, music: false, said: heard.said, n: 0, count: 'c', real, curve: heard.values, ...(sounds ? { sounds: soundsOf(r, seconds, spoken ?? heard.said, tune) } : {}) }; if (x.sounds) Object.assign(x, heardIn(x.sounds.spans, x.sounds.windows)); at.push(x); clips.push(x); };
  // Weeks without any: the seven lie where they fall.
  shared.forEach((lasts, i) => {
    const talk = (on || i % 2 === 0) && lasts > 8; const when = () => (on ? T0 + (30 + on[i] * 47) * DAY + 3600 * (9 + r() * 10) : together ? T0 + 60 * DAY + 3600 * (9 + r() * 10) : anywhen()); let real = when(); const [before, after] = [4 + r() * 20, 4 + r() * 20]; const whole = before + lasts + after; while (!free(real, real + whole)) real = when(); let s = scene(r, whole + 2, { talk, words: talk }); if (bar) { const song = scene(r, whole + 2, { words: false }); s = { ...s, level: s.level.map((v, k) => Math.max(v, song.level[k] - 8)) }; } const first = r() < 0.5; const cut = r() < 0.5;
    // One begins and the other goes on, or one lies within the other.
    const bag = cut ? [before, lasts + after] : [before, lasts]; const phone = cut ? [0, before + lasts] : [0, whole]; const [b, p] = first || lasts < 8 ? [bag, phone] : [[0, before + lasts], [before, lasts + after]]; const cam = cams[Math.floor(r() * 3)];
    put('Bag', real + b[0], b[1], hears(r, s, b[0], b[1], { noise, deaf: 0.2 }), off(real), { tune: bar ? 0.12 : 0 }); at.at(-1).music = bar; put(cam, real + p[0], p[1], hears(r, s, p[0], p[1], { noise, deaf: 0.2 }), 0, { tune: bar ? 0.12 : 0 }); at.at(-1).music = bar;
  });
  if (playlist) {
    const list = scene(r, 1500, { talk: true }); const evening = (cam, n) => {
      let real = anywhen(); while (!free(real, real + 1500)) real = anywhen(); const lacks = cam === 'Bag' ? off(real) : 0; let t = r() * 60;
      for (let i = 0; i < n && t < 1420; i += 1) { const seconds = 15 + r() * 60; const s = scene(r, seconds + 1, { talk: r() < over }); const from = Math.floor(t / STEP); const level = s.level.map((v, k) => Math.max(v - Math.max(0, loud), (list.level[k + from] ?? -60) + Math.min(0, loud))); const said = [...s.said, ...list.said.filter(([x]) => x >= from * STEP && x < from * STEP + seconds).map(([x, w]) => [x - from * STEP, w])].sort((x, y) => x[0] - y[0]); put(cam, real + from * STEP, seconds, hears(r, { ...s, level, said }, 0, seconds, { noise, deaf: 0.25 }), lacks, { spoken: s.said, tune: 0.45 }); at.at(-1).music = r() < known; t += seconds + 20 + r() * 200; }
    };
    for (let i = 0; i < playlist.bag; i += 1) evening('Bag', 8); for (let i = 0; i < playlist.phones; i += 1) evening(cams[i % 3], 9);
  }
  while (at.filter((c) => c.cam === 'Bag').length < many) { const real = anywhen(); const seconds = 5 + r() * 40; if (!free(real, real + seconds)) continue; put('Bag', real, seconds, hears(r, scene(r, seconds, { talk: r() < 0.6 }), 0, seconds, { noise }), off(real)); }
  clips.sort((a, b) => a.real - b.real); clips.forEach((c, i) => { c.n = i + 1; c.asset = `a${String(i).padStart(5, '0')}`; }); return { clips, drift, off };
}

// The same season as clips of a film in a store, as cut0 has them once it read them: a camera called GoPro writes its name nowhere but in that of its files,
// and `as` says of a clip that a program `passed on` its file or it was `made smaller`, when no camera is named in it,
// and its time as the creation time of the file alone; the others say both. zone: what a camera that names one writes.
export function putSeason(store, project, clips, { zone = '+00:00' } = {}) {
  if (!store.getProject(project)) store.createProject(DAEMON, { id: project, title: 'A made-up season' }); const of = Object.fromEntries(['probe', 'meta', 'loudness', 'speech', 'sound'].map((n) => [n, extractorActor(n, 'made', '1')])); const off = (Number(zone.slice(1, 3)) * 60 + Number(zone.slice(4))) * (zone[0] === '-' ? -60 : 60); const count = new Map(); const film = [...project].reduce((n, x) => (n * 31 + x.charCodeAt(0)) % 65536, 7).toString(16).padStart(4, '0');
  store.atomic(() => {
    for (const c of clips) {
      const id = `a${film}${c.asset.slice(1).padStart(12, '0')}`; const gopro = c.cam === 'GoPro' || !!c.as; const n = (count.get(c.cam) ?? 0) + 1; count.set(c.cam, n); const time = new Date((c.start + (c.zone ? off : 0)) * 1000).toISOString().slice(0, 19) + (c.zone ? zone : 'Z');
      const name = c.as === 'passed on' ? `Sent__GX01${String(n).padStart(4, '0')}.mp4` : c.as === 'made smaller' ? `small ${n} of them.mp4` : gopro ? `GX01${String(n).padStart(4, '0')}.MP4` : `${c.cam.replace(/\W/g, '')}_${String(n).padStart(4, '0')}.MOV`; c.id = id; c.name = name;
      store.recordAsset(of.probe, project, { id, path: `/made-up/${project}/${c.cam.replace(/\W/g, '')}/${name}`, type: 'video', probe: { type: 'video', bytes: 1000 + Number(c.asset.slice(1)), width: 1920, height: 1080, duration: c.dur, duration_exact: String(c.dur), rate: '25', codec: 'h264', sound: { rate: 48000, channels: 2 }, ...(gopro ? { created: time } : {}) } });
      const about = { asset: id }; if (!gopro) store.observe(store.startRun(of.meta, project, { asset: id }), [{ name: 'meta.camera', about, value: { make: 'Made', model: c.cam } }, { name: 'meta.taken', about, value: { time, day: time.slice(0, 10) } }]);
      store.observe(store.startRun(of.loudness, project, { asset: id }), [{ name: 'loudness.momentary', about, value: { t0: 0.4, step: 0.05, unit: 'LUFS', values: c.curve.map((v) => Math.round(v * 100) / 100) } }]);
      if (c.sounds) store.observe(store.startRun(of.sound, project, { asset: id }), [{ name: 'sound.windows', about, value: { windows: c.sounds.windows } }, { name: 'sound.speech', about, value: { spans: c.sounds.spans, seconds: c.sounds.spans.reduce((n, [a, b]) => n + b - a, 0), gate: 0.5 } }]);
      const lines = []; for (const [t, w] of c.said) { const last = lines.at(-1); if (last && t - last.at(-1)[1] < 0.5) last.push([t, t + 0.2, w]); else lines.push([[t, t + 0.2, w]]); }
      store.observe(store.startRun(of.speech, project, { asset: id }), lines.map((l) => ({ name: 'speech.text', class: 'P', about: { asset: id, in: String(l[0][0]), out: String(l.at(-1)[1]), in_s: l[0][0], out_s: l.at(-1)[1] }, value: { text: l.map((w) => w[2]).join(' '), words: l, speaker: 'speaker-1', locale: 'en' } })));
    }
  });
  return clips;
}
