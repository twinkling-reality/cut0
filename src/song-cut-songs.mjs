// Made songs to measure the cutting of songs on (scripts/song-cut-eval.mjs, test/song-cut.test.mjs): whole songs in many
// styles of which every bar, chord, section and sung word is known, since they are written here. No two bars of a song are the
// same to the sample: each note is a little early or late, louder or softer, as played ones are. Nothing here is real music.
//
// A song is first a list of notes (composeSong), then a sound: with the instruments of this file (renderSong), or with the
// sampled ones that every Mac has (scripts/song-instruments.swift plays the same notes).
//
// The styles marked `aside` were written with the others and are never looked at while the cutting is being built.

// ---------- numbers by a seed ----------

export function seeded(seed) {
  let s = (seed * 2654435761) >>> 0 || 1;
  const u = () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; };
  for (let i = 0; i < 8; i++) u();
  return { u, n: () => Math.sqrt(-2 * Math.log(u() + 1e-12)) * Math.cos(2 * Math.PI * u()), of: (list) => list[Math.floor(u() * list.length)], int: (a, b) => a + Math.floor(u() * (b - a + 1)) };
}

// ---------- harmony ----------

const MAJOR = [0, 2, 4, 5, 7, 9, 11]; const MINOR = [0, 2, 3, 5, 7, 8, 10];
// A chord by its step in the scale: its root and its notes, as pitches over the key.
function chordOf(step, scale) { const at = (k) => scale[((k % 7) + 7) % 7] + 12 * Math.floor(k / 7); return { step, root: at(step), notes: [at(step), at(step + 2), at(step + 4)] }; }
const PROGRESSIONS = Object.freeze({
  axis: [0, 4, 5, 3], fifties: [0, 5, 3, 4], sad: [5, 3, 0, 4], lift: [3, 4, 5, 0], turn: [1, 4, 0, 5], walk: [0, 3, 1, 4], plain: [0, 0, 3, 3, 0, 0, 4, 4], drone: [0, 0, 0, 0], blues: [0, 0, 0, 0, 3, 3, 0, 0, 4, 3, 0, 4],
  long: [0, 5, 1, 4, 2, 5, 3, 4], waltz: [0, 0, 4, 4, 1, 4, 0, 0], away: [2, 5, 1, 3], minor: [5, 5, 3, 4],
});

// ---------- drums ----------

// By the sixteenth of a bar (of a beat's quarter): what is struck and how hard. General MIDI numbers: 36 kick, 38 snare, 42 hat,
// 46 open hat, 49 crash, 51 ride, 45 and 48 toms, 37 rim, 39 clap, 70 shaker.
const BEATS = Object.freeze({
  rock: (b, B) => [[0, 36, 1], [B > 3 ? 2 : 1, 36, 0.9], ...(b % 2 ? [[2.5, 36, 0.6]] : []), [1, 38, 1], [3, 38, 1], ...eights(B, 42, 0.5)],
  ballad: (b, B) => [[0, 36, 0.8], [2.5, 36, 0.5], [2, 37, 0.8], ...eights(B, 42, 0.35)],
  floor: (b, B) => [...quarters(B, 36, 1), [1, 39, 0.8], [3, 39, 0.8], ...Array.from({ length: B }, (_, i) => [i + 0.5, 46, 0.5])],
  hop: (b) => [[0, 36, 1], [1.75, 36, 0.7], [2.5, 36, 0.9], [1, 38, 1], [3, 38, 1], ...Array.from({ length: 8 }, (_, i) => [Math.floor(i / 2) + (i % 2 ? 0.6 : 0), 42, i % 2 ? 0.3 : 0.5]), ...(b % 2 ? [[3.6, 38, 0.3]] : [])],
  swing: (b, B) => [...Array.from({ length: B }, (_, i) => [[i, 51, 0.6], ...(i % 2 ? [[i + 0.667, 51, 0.4], [i, 42, 0.4]] : [])]).flat(), ...(b % 2 ? [[2.667, 38, 0.3]] : []), [0, 36, 0.35]],
  waltz: (b, B) => [[0, 36, 0.8], ...Array.from({ length: B - 1 }, (_, i) => [i + 1, 38, 0.4]), ...quarters(B, 42, 0.3)],
  six: () => [[0, 36, 0.9], [1, 38, 0.8], ...Array.from({ length: 6 }, (_, i) => [i / 3, 42, i % 3 ? 0.3 : 0.5])],
  reggae: () => [[2, 36, 1], [2, 37, 0.8], ...eights(4, 42, 0.4)],
  bossa: (b) => [[0, 36, 0.7], [1.5, 36, 0.5], [2, 36, 0.7], [3.5, 36, 0.5], ...(b % 2 ? [[0, 37, 0.6], [1.5, 37, 0.6], [3, 37, 0.6]] : [[1, 37, 0.6], [2.5, 37, 0.6]]), ...eights(4, 70, 0.4)],
  march: (b, B) => [[0, 36, 0.9], [1, 38, 0.8], [1.5, 38, 0.4], [1.75, 38, 0.4], ...(B > 2 ? [[2, 36, 0.8], [3, 38, 0.8]] : [])],
  funk: (b) => [[0, 36, 1], [0.75, 36, 0.6], [2.5, 36, 0.9], [1, 38, 1], [3, 38, 1], [1.75, 38, 0.25], [2.25, 38, 0.25], ...Array.from({ length: 16 }, (_, i) => [i / 4, 42, i % 4 ? 0.3 : 0.5]), ...(b % 2 ? [[3.75, 36, 0.6]] : [])],
  shaker: (b, B) => Array.from({ length: B * 4 }, (_, i) => [i / 4, 70, i % 4 ? 0.25 : 0.4]),
  hats: (b, B) => eights(B, 42, 0.4),
  build: (b, B, of) => Array.from({ length: B * (of > 0.5 ? 4 : 2) }, (_, i) => [i / (of > 0.5 ? 4 : 2), 38, 0.3 + 0.6 * of]),
});
function eights(B, p, v) { return Array.from({ length: B * 2 }, (_, i) => [i / 2, p, i % 2 ? v * 0.7 : v]); }
function quarters(B, p, v) { return Array.from({ length: B }, (_, i) => [i, p, v]); }

// ---------- writing a song ----------

// What the instruments are in General MIDI, for the sampled sounds.
export const PROGRAMS = Object.freeze({ piano: 0, epiano: 4, organ: 16, nylon: 24, steel: 25, clean: 27, dist: 29, upright: 32, bass: 33, synthbass: 38, strings: 48, choir: 52, brass: 61, square: 80, pad: 89, flute: 73, harp: 46, marimba: 12, celesta: 8, violin: 40 });

// spec: { name, seed, key, minor, meter, bpm, feel, plan, ... } (STYLES below). Gives { name, seconds, notes, words, truth }.
// beatless: true in a style says that nobody could count along, so that no beat of it is lost.
// truth: { meter, bars: [{ t, beats, chord, section, in_section, label, stop }], sections: [{ from, to, label, energy }], big, last_chord, ends }.
export function composeSong(spec, seed = spec.seed) {
  const r = seeded(seed); const B = spec.meter ?? 4; const scale = spec.minor ? MINOR : MAJOR; const jitter = spec.machine ? 0 : (spec.loose ?? 0.008);
  const notes = []; const words = []; const bars = []; const sections = [];
  const put = (inst, t, d, p, v) => { notes.push({ inst, t: Math.max(0, t + jitter * Math.max(-2, Math.min(2, r.n()))), d, p, v: Math.max(0.02, Math.min(1, v * (spec.machine ? 1 : 1 + 0.12 * r.n()))) }); };
  let t = spec.lead_in ?? 0.35; let drift = 0; const cache = new Map();
  // The tune of a section by its label: a chorus is sung again as it was, a verse has the same tune with other words.
  const tuneOf = (label, n) => {
    const key = `${label}`; if (!cache.has(key)) {
      const q = seeded(seed * 31 + [...label].reduce((s, c) => s * 7 + c.charCodeAt(0), 3)); const tune = []; let deg = q.int(4, 9);
      for (let b = 0; b < 4; b++) { // four bars, the last one of which breathes
        let at = q.of([0, 0, 0.5]); const end = b === 3 ? B * 0.5 : b === 1 ? B * 0.75 : B;
        while (at < end - 0.2) { const d = Math.min(end - at, q.of([0.5, 0.5, 1, 1, 1.5, 2])); deg = Math.max(2, Math.min(12, deg + q.int(-2, 2))); tune.push({ bar: b, at, d, deg }); at += d; }
      }
      cache.set(key, tune);
    }
    return cache.get(key).filter((x) => x.bar === n % 4);
  };
  const pitch = (deg, key) => key + scale[((deg % 7) + 7) % 7] + 12 * Math.floor(deg / 7);
  const total = spec.plan.reduce((s, x) => s + x.bars, 0); let done = 0;
  const sung = new Map();
  spec.plan.forEach((sec, si) => {
    const prog = PROGRESSIONS[sec.prog ?? spec.prog ?? 'axis']; const key = (spec.key ?? 48) + (sec.up ?? 0); const e = sec.energy ?? 0.7; const from = t;
    for (let b = 0; b < sec.bars; b++) {
      // How fast this bar is: the song's own tempo, what the section adds, the slow wander of players, and a free beginning or end.
      drift = spec.feel === 'live' ? 0.85 * drift + 0.011 * r.n() : 0;
      let bpm = (sec.bpm ?? spec.bpm) * (1 + drift + (spec.feel === 'live' ? (sec.push ?? 0) : 0));
      if (sec.free) bpm *= 1 + 0.16 * Math.sin(b * 2.1 + seed) + 0.06 * r.n();
      const left = total - done; if (spec.ends === 'slowing' && left <= 3) bpm *= [0.62, 0.78, 0.9][left - 1];
      if (sec.speeds) bpm *= 1 + sec.speeds * (b / sec.bars);
      const beat = 60 / bpm; const chord = chordOf(prog[b % prog.length], scale); const last = done === total - 1;
      const beats = Array.from({ length: B }, (_, k) => t + k * beat);
      const stop = sec.stop && b === sec.bars - 1 ? B - sec.stop : null; // the last beats of the section are silent
      bars.push({ t, beats, chord: `${chord.root + (sec.up ?? 0)}`, section: si, in_section: b, label: sec.label, ...(stop === null ? {} : { stop: t + stop * beat }) });
      const play = (inst, at, d, p, v) => { if (stop !== null && at >= stop - 1e-6) return; const dd = stop !== null ? Math.min(d, stop - at) : d; put(inst, t + at * beat, Math.max(0.05, dd * beat), p, v); };
      const parts = sec.parts ?? spec.parts; const grow = sec.builds ? 0.35 + 0.65 * ((b + 1) / sec.bars) : 1; const fade = sec.fades ? Math.max(0.02, 1 - b / sec.bars) ** 1.3 : 1; const lv = (0.35 + 0.65 * e) * grow * fade;
      if (last && spec.ends !== 'fade') { // the last chord, struck once and left to ring
        const long = spec.ends === 'dead' ? 0.35 : 7; for (const inst of [...new Set(parts.filter((p) => !p.startsWith('drums') && !p.startsWith('voice')).map((p) => p.split(':')[0]))]) for (const x of (/bass|upright/.test(inst) ? [chord.root - 12] : [chord.root, ...chord.notes.map((n) => n + 12)])) put(inst, t, long, key + x, lv);
        if (parts.some((p) => p.startsWith('drums'))) { put('drums', t, 0.4, 36, lv); if (spec.ends !== 'dead') put('drums', t, 3, 49, lv * 0.8); }
        done++; t += beat * B; break;
      }
      for (const part of parts) {
        const [inst, how, only] = part.split(':'); if (only === 'late' && b < sec.bars / 2) continue;
        if (inst === 'drums') {
          const hits = (BEATS[how] ?? BEATS.rock)(b, B, b / sec.bars); const fill = (b + 1) % (sec.fill ?? 8) === 0 && b < sec.bars && !['hats', 'shaker', 'build'].includes(how) && !spec.machine;
          for (const [at, p, v] of hits) if (at < B && !(fill && at >= B - 1)) play('drums', at, 0.1, p, v * lv);
          if (fill) for (let k = 0; k < 4; k++) play('drums', B - 1 + k / 4, 0.1, r.of([38, 45, 48, 38]), (0.6 + 0.1 * k) * lv);
          if (b === 0 && si > 0 && e >= 0.6) play('drums', 0, 2, 49, 0.8 * lv);
        } else if (/^(bass|upright|synthbass)$/.test(inst)) {
          const root = key - 12 + chord.root;
          if (how === 'walk') for (let k = 0; k < B; k++) play(inst, k, 0.95, root + [0, 4, 7, 9][k % 4] - (spec.minor && k === 1 ? 1 : 0), 0.8 * lv);
          else if (how === 'eights') for (let k = 0; k < B * 2; k++) play(inst, k / 2, 0.45, root + (k === B * 2 - 1 ? 7 : 0), (k % 2 ? 0.7 : 0.9) * lv);
          else if (how === 'funk') for (const [at, p] of [[0, 0], [0.75, 0], [1.5, 7], [2.25, 12], [2.5, 10], [3.5, 7]]) play(inst, at, 0.3, root + p, 0.85 * lv);
          else if (how === 'off') for (let k = 0; k < B; k++) play(inst, k + 0.5, 0.4, root, 0.9 * lv);
          else { play(inst, 0, B * 0.6, root, 0.9 * lv); if (B > 2) play(inst, B * 0.625, B * 0.35, root + (b % 2 ? 7 : 0), 0.7 * lv); }
        } else if (inst === 'voice') {
          const own = sec.label.startsWith('verse') ? `${sec.label}${si}` : sec.label; const breath = 0.86;
          tuneOf(sec.label, b).forEach((x, i) => { const id = `${own}:${b % 8}:${i}`; if (!sung.has(id)) { const q = seeded(seed * 97 + sung.size + 11); sung.set(id, { c: q.int(0, 7), v: q.int(0, 5), v2: q.u() < 0.3 ? q.int(0, 5) : null }); }
            if (stop !== null && x.at + x.d > stop) return; const at = t + x.at * beat + jitter * 1.5 * r.n(); words.push({ from: at, to: at + x.d * beat * breath, p: pitch(x.deg, key + 5 + (spec.voice_up ?? 0)), v: (0.55 + 0.45 * e) * fade, ...sung.get(id) }); });
        } else if (how === 'tune') { for (const x of tuneOf(sec.label, b)) play(inst, x.at, x.d * 0.95, pitch(x.deg, key + 12), 0.85 * lv); }
        else if (how === 'arp') { const list = [...chord.notes, chord.notes[0] + 12, chord.notes[2], chord.notes[1]]; const n = B * 2; for (let k = 0; k < n; k++) play(inst, k / 2, 0.9, key + 12 + list[k % list.length], (k % 2 ? 0.5 : 0.65) * lv); }
        else if (how === 'six') { const list = [...chord.notes, chord.notes[0] + 12, chord.notes[2], chord.notes[1]]; for (let k = 0; k < B * 3; k++) play(inst, k / 3, 0.6, key + 12 + list[k % 6], (k % 3 ? 0.45 : 0.65) * lv); }
        else if (how === 'riff') { const list = [0, 0, 7, 10, 12, 10, 7, 3]; for (let k = 0; k < B * 2; k++) if ((k + b) % 3 !== 2) play(inst, k / 2, 0.4, key + chord.root + list[k % 8], 0.75 * lv); }
        else if (how === 'off') for (let k = 0; k < B; k++) for (const p of chord.notes) play(inst, k + 0.5, 0.3, key + 12 + p, 0.6 * lv);
        else if (how === 'pulse') for (let k = 0; k < B * 2; k++) for (const p of chord.notes) play(inst, k / 2, 0.42, key + 12 + p, (k % 2 ? 0.4 : 0.55) * lv);
        else if (how === 'strum') for (const [at, v] of [[0, 0.8], [1, 0.5], [1.5, 0.6], [2.5, 0.6], [3, 0.5], [3.5, 0.6]].filter(([x]) => x < B)) [chord.notes[0], chord.notes[2], ...chord.notes.map((p) => p + 12)].forEach((p, i) => play(inst, at + i * 0.012, 0.9, key + p, v * lv));
        else if (how === 'oom') { play(inst, 0, 0.9, key + chord.root, 0.7 * lv); for (let k = 1; k < B; k++) for (const p of chord.notes) play(inst, k, 0.7, key + 12 + p, 0.45 * lv); }
        else if (how === 'on') { const swell = sec.never ? (b / sec.bars) * 7 : 0; for (const p of chord.notes) play(inst, 0, B, key + 12 + p + Math.round(swell), 0.5 * lv); play(inst, 0, B, key + chord.root + Math.round(swell), 0.45 * lv); }
        else for (const p of chord.notes) play(inst, 0, B * 0.98, key + 12 + p, 0.55 * lv); // held
      }
      done++; t += beat * B;
    }
    sections.push({ from, to: t, label: sec.label, energy: e, ...(sec.free ? { free: true } : {}), ...(sec.fades ? { fades: true } : {}) });
  });
  const lastBar = bars.at(-1); const seconds = (spec.ends === 'fade' ? lastBar.t + 1 : spec.ends === 'dead' ? lastBar.t + 1.6 : lastBar.t + 7.5) + (spec.after ?? 0.5);
  const biggest = Math.max(...sections.map((s) => s.energy)); const first = sections.find((s) => s.energy === biggest && !s.fades);
  notes.sort((a, b) => a.t - b.t);
  return { name: spec.name, about: spec.about, aside: spec.aside === true, seconds, notes, words, mix: spec.mix ?? {}, room: spec.room ?? 0.9, truth: { meter: B, bars, sections, words: words.map((w) => [w.from, w.to]), big: first?.from ?? null, last_chord: spec.ends === 'fade' ? null : lastBar.t, ends: spec.ends ?? 'chord' } };
}

// ---------- the styles ----------

const V = (parts) => [...parts, 'voice'];
export const STYLES = Object.freeze([
  { name: 'pop-120', about: 'a pop song: verse, chorus, bridge, sung', seed: 11, bpm: 120, key: 48, feel: 'live', ends: 'chord', plan: (() => { const v = V(['piano:arp', 'bass:held', 'drums:rock']); const c = V(['piano:pulse', 'clean:strum', 'strings:held', 'bass:eights', 'drums:rock']); return [{ label: 'intro', bars: 8, energy: 0.4, parts: ['piano:arp', 'drums:hats:late'] }, { label: 'verse', bars: 16, energy: 0.55, parts: v }, { label: 'chorus', bars: 16, energy: 1, prog: 'lift', parts: c }, { label: 'verse', bars: 16, energy: 0.6, parts: v }, { label: 'chorus', bars: 16, energy: 1, prog: 'lift', parts: c }, { label: 'bridge', bars: 8, energy: 0.45, prog: 'away', parts: V(['piano:held', 'strings:held']) }, { label: 'chorus', bars: 16, energy: 1, prog: 'lift', parts: c }, { label: 'end', bars: 1, energy: 0.8, parts: c, prog: 'drone' }]; })() },
  { name: 'rock-142', about: 'loud guitars with a riff, a stop before the last chorus', seed: 12, bpm: 142, key: 45, minor: true, feel: 'live', ends: 'dead', prog: 'minor', plan: (() => { const v = V(['dist:riff', 'bass:eights', 'drums:rock']); const c = V(['dist:pulse', 'organ:held', 'bass:eights', 'drums:rock']); return [{ label: 'intro', bars: 8, energy: 0.7, parts: ['dist:riff', 'drums:hats'] }, { label: 'verse', bars: 16, energy: 0.65, parts: v }, { label: 'chorus', bars: 16, energy: 1, prog: 'sad', parts: c }, { label: 'verse', bars: 16, energy: 0.65, parts: v }, { label: 'chorus', bars: 16, energy: 1, prog: 'sad', parts: c }, { label: 'solo', bars: 16, energy: 0.8, parts: ['dist:pulse', 'square:tune', 'bass:eights', 'drums:rock'], stop: 2 }, { label: 'chorus', bars: 16, energy: 1, prog: 'sad', parts: c }, { label: 'end', bars: 1, energy: 1, parts: c, prog: 'drone' }]; })() },
  { name: 'ballad-72', about: 'piano and voice in a big room, the band comes late', seed: 13, bpm: 72, key: 50, feel: 'live', loose: 0.014, ends: 'slowing', room: 2.6, plan: (() => { const v = V(['piano:arp']); return [{ label: 'intro', bars: 4, energy: 0.35, parts: ['piano:arp'] }, { label: 'verse', bars: 8, energy: 0.4, parts: v }, { label: 'verse', bars: 8, energy: 0.5, parts: V(['piano:arp', 'strings:held']) }, { label: 'chorus', bars: 8, energy: 0.9, prog: 'lift', parts: V(['piano:pulse', 'strings:held', 'bass:held', 'drums:ballad']) }, { label: 'verse', bars: 8, energy: 0.5, parts: V(['piano:arp', 'strings:held', 'bass:held']) }, { label: 'chorus', bars: 16, energy: 1, prog: 'lift', parts: V(['piano:pulse', 'strings:held', 'bass:held', 'drums:ballad']) }, { label: 'outro', bars: 4, energy: 0.35, parts: ['piano:arp'] }]; })() },
  { name: 'waltz-150', about: 'a dance in three, played by a small band', seed: 14, bpm: 150, key: 53, meter: 3, feel: 'live', prog: 'waltz', ends: 'chord', plan: (() => { const a = ['piano:oom', 'violin:tune', 'upright:held']; const b = ['piano:oom', 'flute:tune', 'upright:held', 'drums:waltz']; return [{ label: 'a', bars: 32, energy: 0.6, parts: a }, { label: 'b', bars: 32, energy: 0.85, prog: 'long', parts: b }, { label: 'a', bars: 32, energy: 0.6, parts: a }, { label: 'c', bars: 32, energy: 1, prog: 'axis', parts: [...b, 'brass:held'] }, { label: 'a', bars: 32, energy: 0.65, parts: a }, { label: 'end', bars: 1, energy: 0.8, parts: a, prog: 'drone' }]; })() },
  { name: 'guitar-96', about: 'a guitar plucked and one voice, no drums, a live tempo, in three', seed: 15, bpm: 96, key: 52, meter: 3, feel: 'live', loose: 0.013, ends: 'slowing', room: 1.2, plan: (() => { const v = V(['steel:arp']); return [{ label: 'intro', bars: 8, energy: 0.5, parts: ['steel:arp'] }, { label: 'verse', bars: 16, energy: 0.6, parts: v }, { label: 'refrain', bars: 16, energy: 0.8, prog: 'lift', parts: V(['steel:arp', 'upright:held']) }, { label: 'verse', bars: 16, energy: 0.6, parts: v }, { label: 'refrain', bars: 16, energy: 0.85, prog: 'lift', parts: V(['steel:arp', 'upright:held', 'violin:held']) }, { label: 'between', bars: 8, energy: 0.5, parts: ['steel:arp', 'violin:tune'] }, { label: 'verse', bars: 16, energy: 0.6, parts: v }, { label: 'refrain', bars: 16, energy: 0.9, prog: 'lift', parts: V(['steel:arp', 'upright:held', 'violin:held']) }, { label: 'end', bars: 3, energy: 0.5, parts: ['steel:arp'], prog: 'drone' }]; })() },
  { name: 'club-124', about: 'made by a machine: every bar the same to the sample, a build and a drop', seed: 16, bpm: 124, key: 45, minor: true, machine: true, ends: 'dead', prog: 'sad', plan: [{ label: 'intro', bars: 16, energy: 0.6, parts: ['drums:floor'] }, { label: 'a', bars: 16, energy: 0.7, parts: ['drums:floor', 'synthbass:off'] }, { label: 'break', bars: 16, energy: 0.4, parts: ['pad:held', 'square:arp'] }, { label: 'build', bars: 8, energy: 0.6, builds: true, parts: ['pad:held', 'drums:build'], stop: 1 }, { label: 'drop', bars: 32, energy: 1, parts: ['drums:floor', 'synthbass:off', 'pad:pulse', 'square:arp'] }, { label: 'break', bars: 8, energy: 0.4, parts: ['pad:held', 'square:arp'] }, { label: 'drop', bars: 32, energy: 1, parts: ['drums:floor', 'synthbass:off', 'pad:pulse', 'square:arp'] }, { label: 'out', bars: 16, energy: 0.6, parts: ['drums:floor'] }] },
  { name: 'hop-88', about: 'a slow beat with a voice that hardly rests', seed: 17, bpm: 88, key: 43, minor: true, ends: 'fade', loose: 0.01, prog: 'minor', plan: (() => { const v = V(['epiano:held', 'bass:held', 'drums:hop']); const c = V(['epiano:held', 'strings:held', 'square:tune', 'bass:held', 'drums:hop']); return [{ label: 'intro', bars: 4, energy: 0.5, parts: ['epiano:held', 'drums:hop'] }, { label: 'verse', bars: 16, energy: 0.7, parts: v }, { label: 'hook', bars: 8, energy: 1, parts: c }, { label: 'verse', bars: 16, energy: 0.7, parts: v }, { label: 'hook', bars: 8, energy: 1, parts: c }, { label: 'verse', bars: 8, energy: 0.7, parts: v }, { label: 'hook', bars: 8, energy: 1, parts: c }, { label: 'hook', bars: 8, energy: 1, fades: true, parts: c }]; })() },
  { name: 'free-start', about: 'a piano that takes its time, then a band in tempo', seed: 18, bpm: 108, key: 47, feel: 'live', ends: 'chord', room: 1.6, plan: (() => { const v = ['piano:arp', 'bass:held', 'drums:rock', 'flute:tune']; const c = ['piano:pulse', 'strings:held', 'bass:eights', 'drums:rock', 'flute:tune']; return [{ label: 'free', bars: 8, energy: 0.35, free: true, bpm: 80, parts: ['piano:held'] }, { label: 'a', bars: 16, energy: 0.65, parts: v }, { label: 'b', bars: 16, energy: 1, prog: 'lift', parts: c }, { label: 'a', bars: 16, energy: 0.65, parts: v }, { label: 'b', bars: 16, energy: 1, prog: 'lift', parts: c }, { label: 'a', bars: 8, energy: 0.6, parts: v }, { label: 'end', bars: 1, energy: 0.6, prog: 'drone', parts: v }]; })() },
  { name: 'funk-104', about: 'tight and syncopated, with a stop at the end of each part', seed: 19, bpm: 104, key: 52, minor: true, feel: 'live', ends: 'dead', prog: 'drone', plan: (() => { const a = ['clean:off', 'bass:funk', 'drums:funk']; const b = ['clean:off', 'bass:funk', 'drums:funk', 'brass:riff', 'organ:held']; return [{ label: 'a', bars: 8, energy: 0.6, parts: a }, { label: 'verse', bars: 16, energy: 0.7, parts: V(a), stop: 1 }, { label: 'b', bars: 16, energy: 1, prog: 'walk', parts: b }, { label: 'verse', bars: 16, energy: 0.7, parts: V(a), stop: 1 }, { label: 'b', bars: 16, energy: 1, prog: 'walk', parts: b }, { label: 'a', bars: 8, energy: 0.6, parts: a }, { label: 'b', bars: 16, energy: 1, prog: 'walk', parts: b }, { label: 'end', bars: 1, energy: 1, parts: b, prog: 'drone' }]; })() },
  { name: 'reggae-76', about: 'chords on the off beats, the drum on three', seed: 20, bpm: 76, key: 45, feel: 'live', ends: 'fade', prog: 'walk', plan: (() => { const v = V(['organ:off', 'bass:held', 'drums:reggae']); const c = V(['organ:off', 'clean:off', 'brass:held', 'bass:held', 'drums:reggae']); return [{ label: 'intro', bars: 4, energy: 0.6, parts: ['organ:off', 'bass:held', 'drums:reggae'] }, { label: 'verse', bars: 8, energy: 0.65, parts: v }, { label: 'chorus', bars: 8, energy: 0.95, prog: 'axis', parts: c }, { label: 'verse', bars: 8, energy: 0.65, parts: v }, { label: 'chorus', bars: 8, energy: 0.95, prog: 'axis', parts: c }, { label: 'verse', bars: 8, energy: 0.65, parts: v }, { label: 'chorus', bars: 8, energy: 0.95, prog: 'axis', parts: c }, { label: 'chorus', bars: 8, energy: 0.95, prog: 'axis', fades: true, parts: c }]; })() },
  { name: 'grows-90', about: 'an orchestra that only grows and never comes back to anything', seed: 21, bpm: 90, key: 41, minor: true, feel: 'live', ends: 'chord', room: 2.2, plan: [{ label: 'one', bars: 12, energy: 0.25, prog: 'sad', never: true, parts: ['strings:on'] }, { label: 'two', bars: 12, energy: 0.45, prog: 'long', up: 2, never: true, parts: ['strings:on', 'harp:arp'] }, { label: 'three', bars: 12, energy: 0.65, prog: 'away', up: 5, never: true, parts: ['strings:on', 'brass:on', 'harp:arp', 'drums:march'] }, { label: 'four', bars: 16, energy: 1, prog: 'turn', up: 7, never: true, parts: ['strings:pulse', 'brass:on', 'choir:held', 'drums:march'] }, { label: 'end', bars: 1, energy: 1, prog: 'drone', up: 7, parts: ['strings:on', 'brass:on'] }] },
  { name: 'key-up-128', about: 'the last chorus a tone higher', seed: 22, bpm: 128, key: 46, feel: 'live', ends: 'chord', plan: (() => { const v = V(['epiano:pulse', 'bass:eights', 'drums:rock']); const c = V(['epiano:pulse', 'strings:held', 'clean:strum', 'bass:eights', 'drums:rock']); return [{ label: 'verse', bars: 16, energy: 0.6, parts: v }, { label: 'chorus', bars: 16, energy: 0.9, prog: 'fifties', parts: c }, { label: 'verse', bars: 16, energy: 0.6, parts: v }, { label: 'chorus', bars: 16, energy: 0.9, prog: 'fifties', parts: c }, { label: 'break', bars: 8, energy: 0.4, prog: 'away', parts: ['epiano:pulse', 'drums:hats'] }, { label: 'chorusup', bars: 16, energy: 1, up: 2, prog: 'fifties', parts: c }, { label: 'end', bars: 1, energy: 0.9, up: 2, prog: 'drone', parts: c }]; })() },
  { name: 'six-eight-58', about: 'a slow song in six eight', seed: 23, bpm: 58, key: 50, meter: 2, feel: 'live', ends: 'slowing', room: 1.8, plan: (() => { const v = V(['piano:six', 'bass:held']); const c = V(['piano:six', 'strings:held', 'bass:held', 'drums:six']); return [{ label: 'intro', bars: 8, energy: 0.45, parts: ['piano:six'] }, { label: 'verse', bars: 16, energy: 0.55, parts: v }, { label: 'chorus', bars: 16, energy: 0.95, prog: 'lift', parts: c }, { label: 'verse', bars: 16, energy: 0.55, parts: v }, { label: 'chorus', bars: 24, energy: 1, prog: 'lift', parts: c }, { label: 'end', bars: 4, energy: 0.5, parts: ['piano:six'] }]; })() },
  { name: 'still-60', beatless: true, about: 'held sounds that melt into each other, no drums, no beat to speak of', seed: 24, bpm: 60, key: 48, loose: 0.06, feel: 'live', ends: 'chord', room: 3.5, plan: [{ label: 'a', bars: 12, energy: 0.5, prog: 'axis', parts: ['pad:held', 'celesta:tune'] }, { label: 'b', bars: 8, energy: 0.7, prog: 'sad', parts: ['pad:held', 'choir:held', 'strings:held'] }, { label: 'a', bars: 12, energy: 0.5, prog: 'axis', parts: ['pad:held', 'celesta:tune'] }, { label: 'b', bars: 12, energy: 0.8, prog: 'sad', parts: ['pad:held', 'choir:held', 'strings:held'] }, { label: 'a', bars: 8, energy: 0.45, prog: 'axis', parts: ['pad:held', 'celesta:tune'] }] },
  // Kept aside from here on.
  { name: 'swing-168', aside: true, about: 'a trio that swings, a bass that walks', seed: 31, bpm: 168, key: 53, feel: 'live', ends: 'slowing', prog: 'turn', plan: (() => { const a = ['piano:off', 'upright:walk', 'drums:swing', 'flute:tune']; const s = ['piano:off', 'upright:walk', 'drums:swing', 'piano:tune']; return [{ label: 'head', bars: 32, energy: 0.7, parts: a }, { label: 'solo', bars: 32, energy: 0.8, parts: s }, { label: 'solotwo', bars: 32, energy: 1, prog: 'blues', parts: [...s, 'brass:off'] }, { label: 'head', bars: 32, energy: 0.75, parts: a }, { label: 'end', bars: 3, energy: 0.6, parts: a, prog: 'turn' }]; })() },
  { name: 'folk-sung-132', aside: true, about: 'strummed, with a voice, a chorus that comes four times', seed: 32, bpm: 132, key: 50, feel: 'live', loose: 0.012, ends: 'chord', plan: (() => { const v = V(['steel:strum', 'upright:held']); const c = V(['steel:strum', 'upright:held', 'violin:tune', 'drums:shaker']); return [{ label: 'intro', bars: 8, energy: 0.6, parts: ['steel:strum'] }, { label: 'verse', bars: 16, energy: 0.65, parts: v }, { label: 'chorus', bars: 8, energy: 0.9, prog: 'lift', parts: c }, { label: 'verse', bars: 16, energy: 0.65, parts: v }, { label: 'chorus', bars: 8, energy: 0.9, prog: 'lift', parts: c }, { label: 'verse', bars: 16, energy: 0.7, parts: v }, { label: 'chorus', bars: 8, energy: 0.95, prog: 'lift', parts: c }, { label: 'chorus', bars: 8, energy: 1, prog: 'lift', parts: c }, { label: 'end', bars: 1, energy: 0.7, parts: v, prog: 'drone' }]; })() },
  { name: 'waltz-slow-84', aside: true, about: 'a slow waltz for piano, the tempo bends all the time', seed: 33, bpm: 84, key: 49, minor: true, meter: 3, feel: 'live', loose: 0.018, ends: 'slowing', room: 1.8, prog: 'waltz', plan: [{ label: 'free', bars: 4, energy: 0.4, free: true, parts: ['piano:oom'] }, { label: 'a', bars: 16, energy: 0.55, parts: ['piano:oom', 'piano:tune'] }, { label: 'b', bars: 16, energy: 0.9, prog: 'long', parts: ['piano:oom', 'piano:tune'], push: 0.05 }, { label: 'a', bars: 16, energy: 0.55, parts: ['piano:oom', 'piano:tune'] }, { label: 'b', bars: 16, energy: 1, prog: 'long', parts: ['piano:oom', 'piano:tune'], push: 0.05 }, { label: 'a', bars: 16, energy: 0.5, parts: ['piano:oom', 'piano:tune'] }, { label: 'end', bars: 3, energy: 0.4, parts: ['piano:oom'], prog: 'waltz' }] },
  { name: 'bossa-138', aside: true, about: 'a bossa with a soft voice', seed: 34, bpm: 138, key: 48, feel: 'live', ends: 'chord', prog: 'turn', plan: (() => { const v = V(['nylon:off', 'upright:held', 'drums:bossa']); const i = ['nylon:off', 'upright:held', 'drums:bossa', 'flute:tune']; return [{ label: 'intro', bars: 8, energy: 0.6, parts: i }, { label: 'verse', bars: 32, energy: 0.7, parts: v }, { label: 'solo', bars: 16, energy: 0.85, prog: 'long', parts: [...i, 'epiano:held'] }, { label: 'verse', bars: 32, energy: 0.7, parts: v }, { label: 'solo', bars: 16, energy: 0.9, prog: 'long', parts: [...i, 'epiano:held'] }, { label: 'end', bars: 1, energy: 0.6, prog: 'drone', parts: i }]; })() },
  { name: 'techno-132', aside: true, about: 'a machine again, layers that come and go every sixteen bars', seed: 35, bpm: 132, key: 41, minor: true, machine: true, ends: 'fade', prog: 'drone', plan: [{ label: 'one', bars: 16, energy: 0.6, parts: ['drums:floor'] }, { label: 'two', bars: 16, energy: 0.75, parts: ['drums:floor', 'synthbass:off'] }, { label: 'three', bars: 32, energy: 0.9, parts: ['drums:floor', 'synthbass:off', 'square:riff'] }, { label: 'break', bars: 16, energy: 0.4, parts: ['pad:held', 'square:riff'] }, { label: 'full', bars: 32, energy: 1, parts: ['drums:floor', 'synthbass:off', 'square:riff', 'pad:held'] }, { label: 'out', bars: 16, energy: 0.8, fades: true, parts: ['drums:floor', 'synthbass:off'] }] },
  { name: 'half-time-150', aside: true, about: 'a chorus at half the pace of its verse, and a stop', seed: 36, bpm: 150, key: 47, minor: true, feel: 'live', ends: 'chord', prog: 'sad', plan: (() => { const v = V(['clean:arp', 'bass:eights', 'drums:rock']); const c = V(['dist:held', 'organ:held', 'bass:held', 'drums:rock']); return [{ label: 'intro', bars: 8, energy: 0.6, parts: ['clean:arp', 'drums:hats'] }, { label: 'verse', bars: 16, energy: 0.65, parts: v, stop: 2 }, { label: 'chorus', bars: 8, bpm: 75, energy: 1, prog: 'axis', parts: c }, { label: 'verse', bars: 16, energy: 0.65, parts: v, stop: 2 }, { label: 'chorus', bars: 8, bpm: 75, energy: 1, prog: 'axis', parts: c }, { label: 'verse', bars: 8, energy: 0.6, parts: v }, { label: 'chorus', bars: 8, bpm: 75, energy: 1, prog: 'axis', parts: c }, { label: 'end', bars: 1, bpm: 75, energy: 0.9, prog: 'drone', parts: c }]; })() },
  { name: 'march-112', aside: true, about: 'a march for brass, two beats a bar', seed: 37, bpm: 112, key: 46, meter: 2, feel: 'live', ends: 'dead', plan: [{ label: 'a', bars: 32, energy: 0.75, prog: 'plain', parts: ['brass:tune', 'brass:oom', 'drums:march'] }, { label: 'b', bars: 32, energy: 0.6, prog: 'walk', parts: ['flute:tune', 'brass:oom', 'drums:march'] }, { label: 'a', bars: 32, energy: 0.8, prog: 'plain', parts: ['brass:tune', 'brass:oom', 'drums:march'] }, { label: 'trio', bars: 32, energy: 0.5, up: 5, prog: 'long', parts: ['flute:tune', 'strings:held', 'brass:oom'] }, { label: 'a', bars: 32, energy: 1, prog: 'plain', parts: ['brass:tune', 'brass:oom', 'strings:held', 'drums:march'] }, { label: 'end', bars: 1, energy: 1, prog: 'drone', parts: ['brass:tune', 'brass:oom'] }] },
  { name: 'sung-free-start', aside: true, about: 'a voice alone that takes its time, then a band that lets it speed up', seed: 38, bpm: 116, key: 45, feel: 'live', ends: 'chord', room: 1.5, plan: (() => { const v = V(['piano:arp', 'bass:held', 'drums:ballad']); const c = V(['piano:pulse', 'organ:held', 'bass:eights', 'drums:rock']); return [{ label: 'free', bars: 8, energy: 0.4, free: true, bpm: 76, parts: V(['piano:held']) }, { label: 'verse', bars: 16, energy: 0.6, parts: v }, { label: 'chorus', bars: 16, energy: 0.95, prog: 'lift', speeds: 0.03, parts: c }, { label: 'verse', bars: 16, energy: 0.6, parts: v }, { label: 'chorus', bars: 16, energy: 1, prog: 'lift', speeds: 0.03, parts: c }, { label: 'outro', bars: 8, energy: 0.45, parts: ['piano:arp', 'bass:held'] }, { label: 'end', bars: 1, energy: 0.5, prog: 'drone', parts: ['piano:arp', 'bass:held'] }]; })() },
]);

// ---------- the sound ----------

const TAU = 2 * Math.PI; const hz = (p) => 440 * 2 ** ((p - 69) / 12);
// How each instrument sounds: the strength of its overtones, how fast it speaks and dies (seconds), and how much its overtones die first.
const TONES = Object.freeze({
  piano: { over: [1, 0.55, 0.35, 0.22, 0.14, 0.09, 0.06, 0.04], attack: 0.004, decay: 1.6, dull: 0.5, off: 0.12, gain: 0.32 }, epiano: { over: [1, 0.2, 0.3, 0.05, 0.12], attack: 0.004, decay: 2, dull: 0.4, off: 0.12, gain: 0.3 }, organ: { over: [1, 0.8, 0.4, 0.5, 0.1, 0.2, 0, 0.2], attack: 0.015, decay: 0, off: 0.05, gain: 0.13 },
  nylon: { over: [1, 0.6, 0.3, 0.2, 0.1], attack: 0.003, decay: 0.7, dull: 0.6, off: 0.08, gain: 0.3 }, steel: { over: [1, 0.8, 0.6, 0.45, 0.3, 0.2, 0.15, 0.1], attack: 0.003, decay: 1.1, dull: 0.7, off: 0.1, gain: 0.24 }, clean: { over: [1, 0.7, 0.45, 0.3, 0.2, 0.1], attack: 0.004, decay: 1, dull: 0.5, off: 0.08, gain: 0.22 },
  dist: { over: [1, 0.9, 0.8, 0.7, 0.6, 0.5, 0.42, 0.36, 0.3, 0.25, 0.2, 0.16], attack: 0.006, decay: 4, dull: 0.1, off: 0.05, gain: 0.12 }, upright: { over: [1, 0.6, 0.25, 0.1], attack: 0.008, decay: 0.8, dull: 0.4, off: 0.08, gain: 0.55 }, bass: { over: [1, 0.7, 0.4, 0.2, 0.1], attack: 0.006, decay: 1.6, dull: 0.4, off: 0.06, gain: 0.5 }, synthbass: { over: [1, 0.5, 0.33, 0.25, 0.2, 0.16, 0.14], attack: 0.004, decay: 0.8, dull: 0.8, off: 0.03, gain: 0.45 },
  strings: { over: [1, 0.6, 0.45, 0.35, 0.25, 0.18, 0.12], attack: 0.12, decay: 0, off: 0.2, wobble: 5, gain: 0.12 }, choir: { over: [1, 0.5, 0.6, 0.2, 0.1], attack: 0.16, decay: 0, off: 0.25, wobble: 5.5, gain: 0.14 }, brass: { over: [1, 0.9, 0.8, 0.6, 0.45, 0.3, 0.2], attack: 0.03, decay: 0, off: 0.07, wobble: 4, gain: 0.14 }, square: { over: [1, 0, 0.33, 0, 0.2, 0, 0.14, 0, 0.11], attack: 0.003, decay: 0, off: 0.03, gain: 0.13 }, pad: { over: [1, 0.5, 0.33, 0.25, 0.15], attack: 0.35, decay: 0, off: 0.5, wobble: 0.3, gain: 0.13 },
  flute: { over: [1, 0.35, 0.1, 0.04], attack: 0.04, decay: 0, off: 0.06, wobble: 5, gain: 0.26 }, violin: { over: [1, 0.7, 0.6, 0.4, 0.35, 0.2, 0.15], attack: 0.05, decay: 0, off: 0.09, wobble: 6, gain: 0.16 }, harp: { over: [1, 0.4, 0.15, 0.05], attack: 0.003, decay: 0.9, dull: 0.5, off: 0.3, gain: 0.3 }, marimba: { over: [1, 0, 0, 0.35], attack: 0.002, decay: 0.3, dull: 0.7, off: 0.1, gain: 0.4 }, celesta: { over: [1, 0.05, 0.3, 0.02, 0.1], attack: 0.002, decay: 1.1, dull: 0.5, off: 0.3, gain: 0.26 },
});
const PLACES = Object.freeze({ piano: -0.25, epiano: -0.2, organ: 0.35, steel: -0.15, clean: 0.45, dist: -0.4, strings: 0.3, violin: 0.25, flute: 0.2, brass: -0.3, square: 0.3, pad: 0, choir: -0.2, harp: 0.4, nylon: -0.3, celesta: 0.3, marimba: 0.3 });
const SINE = Float32Array.from({ length: 4097 }, (_, i) => Math.sin((TAU * i) / 4096));

function tone(out, rate, n, r) {
  const s = TONES[n.inst] ?? TONES.piano; const f0 = hz(n.p); const len = Math.round((n.d + s.off) * rate); const i0 = Math.round(n.t * rate); const off = n.d; const amp = s.gain * n.v ** 1.4; const g = PLACES[n.inst] ?? 0; const gl = Math.cos(((g + 1) * Math.PI) / 4); const gr = Math.sin(((g + 1) * Math.PI) / 4);
  const bright = 0.35 + 0.65 * n.v;
  s.over.forEach((a, h) => {
    const f = f0 * (h + 1) * (s.decay ? Math.sqrt(1 + 0.0003 * (h + 1) ** 2) : 1); const am = amp * a * (h ? bright ** (h * 0.35) : 1); if (!am || f > rate * 0.45) return;
    let ph = r.u() * 4096; const step = (4096 * f) / rate; const fall = s.decay ? Math.exp(-1 / (rate * (s.decay / (1 + (s.dull ?? 0) * h)) * Math.sqrt(220 / Math.max(80, f0)))) : 1; let env = 1;
    for (let i = 0; i < len && i0 + i < out[0].length; i++) {
      const t = i / rate; const up = t < s.attack ? t / s.attack : 1; const down = t > off ? Math.max(0, 1 - (t - off) / s.off) : 1; env *= fall;
      const w = s.wobble ? 1 + 0.004 * SINE[Math.floor(((t * s.wobble) % 1) * 4096)] : 1; ph += step * w; if (ph >= 4096) ph -= 4096 * Math.floor(ph / 4096);
      const v = am * env * up * down * down * SINE[ph | 0]; out[0][i0 + i] += v * gl; out[1][i0 + i] += v * gr;
    }
  });
}
// The drums: a falling sine for what has a skin, noise through a band for what has none.
const DRUMS = Object.freeze({ 36: { f: 52, fall: 90, tau: 0.13, noise: 0.05, nt: 0.01, hp: 0.2, a: 0.95 }, 38: { f: 185, fall: 40, tau: 0.07, noise: 0.75, nt: 0.09, hp: 0.35, a: 0.55 }, 37: { f: 420, fall: 0, tau: 0.02, noise: 0.4, nt: 0.015, hp: 0.5, a: 0.4 }, 39: { f: 0, tau: 1, noise: 0.9, nt: 0.09, hp: 0.5, a: 0.45 }, 42: { f: 0, tau: 1, noise: 0.8, nt: 0.03, hp: 0.92, a: 0.3 }, 46: { f: 0, tau: 1, noise: 0.8, nt: 0.16, hp: 0.92, a: 0.28 }, 49: { f: 0, tau: 1, noise: 0.8, nt: 0.9, hp: 0.85, a: 0.34 }, 51: { f: 3100, fall: 0, tau: 0.2, noise: 0.5, nt: 0.3, hp: 0.93, a: 0.2 }, 45: { f: 110, fall: 40, tau: 0.16, noise: 0.1, nt: 0.02, hp: 0.3, a: 0.7 }, 48: { f: 160, fall: 50, tau: 0.14, noise: 0.1, nt: 0.02, hp: 0.3, a: 0.65 }, 70: { f: 0, tau: 1, noise: 0.7, nt: 0.035, hp: 0.9, a: 0.25 } });
function drum(out, rate, n, r) {
  const d = DRUMS[n.p] ?? DRUMS[42]; const i0 = Math.round(n.t * rate); const len = Math.round(rate * Math.min(3, 7 * Math.max(d.f ? d.tau : 0, d.nt))); const g = d.a * n.v; let ph = 0; let last = 0; let low = 0; const pan = { 42: 0.25, 46: 0.25, 51: -0.35, 49: 0.3, 70: -0.4 }[n.p] ?? 0;
  for (let i = 0; i < len && i0 + i < out[0].length; i++) {
    const t = i / rate; ph += (TAU * (d.f + (d.fall ?? 0) * Math.exp(-t / 0.03))) / rate; const w = 2 * r.u() - 1; low += (1 - d.hp) * (w - low); const hiss = w - low; last = hiss;
    const v = g * ((d.f ? Math.sin(ph) * Math.exp(-t / d.tau) : 0) + d.noise * last * Math.exp(-t / d.nt)); out[0][i0 + i] += v * (1 - Math.max(0, pan)); out[1][i0 + i] += v * (1 + Math.min(0, pan));
  }
}
// A voice: a buzz with a little shake, through three resonances that are those of a vowel, begun by a hiss or a stop.
const VOWELS = [[730, 1090, 2440], [270, 2290, 3010], [300, 870, 2240], [530, 1840, 2480], [570, 840, 2410], [440, 1020, 2240]]; const HISS = [0, 0.8, 0.5, 0.25, 0.9, 0, 0.35, 0.6];
function sing(out, rate, w, r) {
  const i0 = Math.round(w.from * rate); const len = Math.round((w.to - w.from) * rate); const f0 = hz(w.p); let ph = 0; const y = [[0, 0], [0, 0], [0, 0]]; const c = HISS[w.c] * 0.07; const cons = 0.03 + 0.03 * (w.c % 3); let prev = 0;
  for (let i = 0; i < len && i0 + i < out[0].length; i++) {
    const t = i / rate; const f = f0 * (1 + 0.012 * Math.sin(TAU * 5.6 * t) * Math.min(1, t / 0.25) - 0.03 * Math.exp(-t / 0.03)); ph += f / rate; if (ph >= 1) ph -= 1;
    const src = (ph < 0.6 ? Math.sin(Math.PI * ph / 0.6) ** 2 : 0) - 0.3; const buzz = src - prev; prev = src; const vw = VOWELS[w.v2 !== null && t > (w.to - w.from) * 0.55 ? w.v2 : w.v]; let v = 0;
    for (let k = 0; k < 3; k++) { const bw = [80, 100, 140][k]; const rr = Math.exp((-Math.PI * bw) / rate); const a1 = 2 * rr * Math.cos((TAU * vw[k]) / rate); const a2 = -rr * rr; const q = buzz + a1 * y[k][0] + a2 * y[k][1]; y[k][1] = y[k][0]; y[k][0] = q; v += q * [1, 0.6, 0.3][k] * (1 - rr); }
    const env = Math.min(1, Math.max(0, (t - cons * 0.6) / 0.03)) * Math.min(1, (w.to - w.from - t) / 0.05); const h = t < cons ? c * (2 * r.u() - 1) * Math.sin((Math.PI * t) / cons) : 0; const s = w.v * (1.5 * v * env + 0.7 * h);
    out[0][i0 + i] += s * 0.72; out[1][i0 + i] += s * 0.72;
  }
}
// A room: eight delays that feed each other, the high sounds dying first. seconds: how long it rings.
export function room(x, rate, seconds, wet = 0.16) {
  const L = [1187, 1447, 1733, 1999, 2281, 2557, 2903, 3251].map((n) => Math.round((n * rate) / 44100)); const lines = L.map((n) => new Float32Array(n)); const at = L.map(() => 0); const damp = L.map(() => 0); const g = L.map((n) => 10 ** ((-3 * n) / (rate * seconds))); const y = new Float32Array(8);
  for (let i = 0; i < x[0].length; i++) {
    let sum = 0; for (let k = 0; k < 8; k++) { const v = lines[k][at[k]]; damp[k] = v * 0.72 + damp[k] * 0.28; y[k] = damp[k] * g[k]; sum += y[k]; } sum *= 0.25; const [a, b] = [x[0][i], x[1][i]];
    for (let k = 0; k < 8; k++) { lines[k][at[k]] = y[k] - sum + (k % 2 ? a : b) * 0.5; at[k] = at[k] + 1 === L[k] ? 0 : at[k] + 1; }
    x[0][i] += wet * (y[0] + y[2] + y[4] + y[6]); x[1][i] += wet * (y[1] + y[3] + y[5] + y[7]);
  }
}
// The whole of it at a level that a finished song has, its peaks bent and not cut off.
export function master(x, { peak = 0.89, drive = 1.5 } = {}) {
  let top = 0; for (const c of x) for (let i = 0; i < c.length; i++) top = Math.max(top, Math.abs(c[i])); if (!top) return;
  const k = drive / top; const n = peak / Math.tanh(drive); for (const c of x) for (let i = 0; i < c.length; i++) c[i] = Math.tanh(c[i] * k) * n;
}
// [left, right] at `rate`. voice: the sung words alone, for a song whose instruments come from elsewhere.
export function renderSong(song, { rate = 44100, voice = false } = {}) {
  const n = Math.ceil(song.seconds * rate); const out = [new Float32Array(n), new Float32Array(n)]; const r = seeded(77);
  if (!voice) for (const x of song.notes) if (x.inst === 'drums') drum(out, rate, x, r); else tone(out, rate, x, r);
  for (const w of song.words) sing(out, rate, w, r);
  room(out, rate, song.room, voice ? 0.12 : 0.16); if (!voice) finish(out, rate, song);
  return out;
}
// The last chord dies away as the players let it, and the whole of it gets its level.
export function finish(out, rate, song) {
  const from = song.truth.ends === 'dead' || song.truth.last_chord === null ? null : (song.truth.last_chord + 1.5) * rate; const n = out[0].length;
  if (from !== null) for (const c of out) for (let i = Math.round(from); i < n; i++) c[i] *= (1 - (i - from) / (n - from)) ** 2;
  master(out);
}
// The notes for sampled instruments (scripts/song-instruments.swift), one channel for each.
export function notesFor(song) {
  const insts = [...new Set(song.notes.map((x) => x.inst))].filter((i) => i !== 'drums'); const ch = new Map(insts.map((x, i) => [x, i < 9 ? i : i + 1])); ch.set('drums', 9);
  return { seconds: song.seconds, programs: Object.fromEntries(insts.map((x) => [ch.get(x), PROGRAMS[x] ?? 0])), reverb: Math.min(110, Math.round(35 + 25 * song.room)), notes: song.notes.map((x) => ({ t: x.t, d: x.d, ch: ch.get(x.inst), p: Math.max(1, Math.min(126, x.p)), v: Math.round(20 + 105 * Math.min(1, x.v)) })) };
}

// ---------- joins made on purpose, by what is known of the song ----------

// Pieces of a sound one after the other: [{ from, to, gain }] in seconds, each going into the next over `fade` seconds that end where
// the join is. Gives the sound and the seconds in it at which it was joined.
export function spliced(x, rate, pieces, fade = 0.006) {
  const n = Math.round(pieces.reduce((s, p) => s + p.to - p.from, 0) * rate); const out = x.map(() => new Float32Array(n)); const joins = []; let at = 0; const w = Math.round(fade * rate);
  pieces.forEach((p, i) => { const a = Math.round(p.from * rate); const len = Math.min(n - at, Math.round((p.to - p.from) * rate)); const g = 10 ** ((p.gain ?? 0) / 20); if (i) joins.push(at / rate);
    for (let c = 0; c < x.length; c++) { for (let k = 0; k < len; k++) out[c][at + k] = (x[c][a + k] ?? 0) * g; if (i && w) for (let k = 1; k <= w && at - k >= 0; k++) { const u = (k - 0.5) / w; out[c][at - k] = out[c][at - k] * Math.sin((u * Math.PI) / 2) + (x[c][a - k] ?? 0) * g * Math.cos((u * Math.PI) / 2); } } at += len; });
  return { out, joins };
}

export const BAD_JOINS = Object.freeze({
  random: 'cut anywhere, joined anywhere', half: 'half a beat late', lost: 'beats of the bar left out', beat: 'from any beat to any other', chord: 'on the bar, into another harmony in the middle of a line', louder: 'a good join, one side louder', echo: 'a moment of it twice', late: 'a good join, a little late or early', word: 'in the middle of a sung word', click: 'a good join with no fade', blend: 'two beats at once for a second', part: 'on the bar, from the middle of one part into the middle of another',
});
// A piece of about `seconds` of a song with one join of a kind (or of a good kind: 'good'), or with none (null): { from, pieces, fade, at } or null where
// the song has no such place. truth: as composeSong gives it. r: seeded numbers.
export function joinOnPurpose(kind, truth, r, { seconds = 60 } = {}) {
  const bars = truth.bars.filter((b) => !truth.sections[b.section].fades); const end = truth.last_chord ?? bars.at(-1).t; const beatOf = (b) => (b.beats[1] ?? b.beats[0] + 0.5) - b.beats[0]; const half = seconds / 2; const pre = 0.012;
  const whole = (a, b, o = {}) => { const from = Math.max(0, a - half); const to = Math.min(end, b + half); if (a - from < 8 || to - b < 8) return null; return { pieces: [{ from, to: a }, { from: b, to, gain: o.gain }], fade: o.fade ?? 0.006 }; };
  if (kind === null) { const from = r.u() * Math.max(0, end - seconds); return { pieces: [{ from, to: Math.min(end + 2, from + seconds) }], fade: 0 }; }
  const label = (b) => truth.sections[b.section].label; const inWord = (t) => truth.words.some(([a, b]) => t > a + 0.03 && t < b - 0.03);
  const pair = (ok, tries = 400) => { for (let k = 0; k < tries; k++) { const a = r.of(bars); const b = r.of(bars); if (Math.abs(a.t - b.t) > 6 && a.t > 9 && b.t > 9 && b.t < end - 9 && a.t < end - 1 && ok(a, b)) return [a, b]; } return null; };
  const alike = (a, b) => label(a) === label(b) && a.chord === b.chord && a.in_section % 4 === b.in_section % 4 && !truth.sections[a.section].free && !a.stop; const free = (t) => !inWord(t - pre);
  if (['random'].includes(kind)) { const a = 9 + r.u() * (end - 18); const b = 9 + r.u() * (end - 18); return Math.abs(a - b) < 4 ? null : whole(a, b); }
  if (kind === 'echo') { const a = r.of(bars).t + r.u(); return whole(a, a - r.of([0.12, 0.25, 0.5, 1, 1]) * beatOf(bars[3])); }
  const p = { good: () => pair((a, b) => alike(a, b) && free(a.t) && free(b.t)), click: () => pair(alike), louder: () => pair((a, b) => alike(a, b) && free(a.t)), late: () => pair(alike), half: () => pair((a, b) => alike(a, b)), lost: () => pair(alike), beat: () => pair(() => true), blend: () => pair(() => true), chord: () => pair((a, b) => a.chord !== b.chord && a.in_section % 4 !== 0 && b.in_section % 4 !== 0), part: () => pair((a, b) => label(a) !== label(b) && a.in_section % 4 !== 0 && b.in_section % 4 !== 0), word: () => pair((a, b) => alike(a, b) && a.section !== b.section) }[kind](); if (!p) return null; const [a, b] = p; const beat = beatOf(b);
  if (kind === 'good') return whole(a.t - pre, b.t - pre, { fade: 0.02 }); if (kind === 'click') return whole(a.t + 0.21 * beat, b.t + 0.21 * beat + 0.0007, { fade: 0 }); if (kind === 'louder') return whole(a.t - pre, b.t - pre, { gain: r.of([-7, -5, 5, 7]), fade: 0.02 }); if (kind === 'late') return whole(a.t - pre, b.t - pre + r.of([-1, 1]) * (0.04 + 0.05 * r.u())); if (kind === 'half') return whole(a.t - pre, b.t - pre + beat / 2);
  if (kind === 'lost') return whole(a.t - pre, (b.beats[r.int(1, b.beats.length - 1)] ?? b.t) - pre); if (kind === 'beat') return whole(r.of(a.beats) - pre, r.of(b.beats) - pre); if (kind === 'blend') return whole(r.of(a.beats) + 0.3 * beat, r.of(b.beats) + (0.55 + 0.2 * r.u()) * beat, { fade: 1.2 });
  if (kind === 'word') { const w = truth.words.filter(([x, y]) => x > a.t && x < a.t + 4 * beat && y - x > 0.3); if (!w.length) return null; const [x, y] = r.of(w); const off = x + (y - x) * 0.5 - a.t; return inWord(b.t + off) ? whole(a.t + off, b.t + off) : null; }
  return whole(a.t - pre, b.t - pre);
}
