// A made-up library for the Library screen (src/board/library.js), as large as a long shoot leaves
// one: 900 clips, upright and wide, with camera file names, most of them analysed and some not (COUNTS
// says how many hold what), 40 unnamed faces, no plain labels, no names for people or places. `filled`
// gives the same library with labels and names, to show the filled state. Every word, number and
// picture here is made up; nothing reaches a model or the network. A stand-in daemon answers the
// Library's reads from it.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import http from 'node:http';
import { ROOT, tmpDir } from './helpers.mjs';
import { breakdownPart, findingsPart, mediaPart } from './stand-in-reads.mjs';
import { emptyRead } from './stand-in-empty.mjs';
import { madeFilm } from './canvas-clean-made.mjs';
import { madeReview } from './review-made.mjs';
import { withoutEnding } from '../src/board/clip-name.js';
import { madeTechniques } from './techniques-made.mjs';
import { MAC, SPACE, madeSettings } from './settings-made.mjs';
import { limitsView } from '../src/heavy/setting.mjs';

export const COUNTS = { clips: 900, seen: 890, faces: 880, moments: 6500, momentClips: 885, motion: 885, sound: 880, speech: 500, lines: 4100, taken: 300, used: 400, people: 40 };
const PROJECT = 'film';

function rng(seed) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
// The first `k` of a shuffled order of n: which clips hold a thing.
function some(n, k, seed) {
  const r = rng(seed);
  const order = Array.from({ length: n }, (_, i) => i);
  for (let i = n - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [order[i], order[j]] = [order[j], order[i]]; }
  return new Set(order.slice(0, k));
}
const SEEN = ['sky', 'water', 'mountain', 'road', 'car', 'tree', 'boat', 'beach', 'building', 'dog', 'snow', 'food', 'cloud', 'grass', 'bridge', 'bicycle', 'lake', 'harbour', 'market', 'forest'];
const SOUNDS = ['speech', 'wind', 'water', 'music', 'vehicle', 'bird', 'laughter', 'crowd', 'footsteps', 'rain'];
const WHY = ['faces', 'line said', 'motion', 'loud', 'people', 'music'];
const WORDS = ('look at that the water is so clear today we should walk up to the ridge before the light goes ' +
  'can you hold the camera for a second the ferry leaves at four and the market closes early so we need to ' +
  'move this is the best coffee on the whole reel the road down to the lake was longer than we thought').split(' ');
const CAMERAS = [['Apple', 'iPhone 12'], ['Google', 'Pixel 8'], ['DJI', 'Osmo Pocket 3'], ['GoPro', 'HERO12 Black']];
// Labels as a library holds them: long camera file names in capitals, digits and underscores, and
// the long plain ones analysis writes.
const LABELS = ['Ferry_leaving_the_harbour_in_the_morning_light_DJI', 'DJI_20240312141533_0042_D_MWWWW', 'IMG_E4108_MOVIE_WIDE_0001', 'PXL_20240314_061204871.TS', 'GX010245_MMMM_WWWW_8888', 'Lanterns_MARKET_STALLS_WWW_2024_03_15', 'Ferry leaving the harbour in the morning light', 'Walk up the ridge with the lake below', 'Coffee at the market', 'Road down to the lake past the old stone bridge and farms', 'Rain running down the bus window at dusk', 'Dog running along the beach', 'Night by the shore with lights across the water', 'Bridge in the fog'];
const NAMES = ['Mia', 'Tom', 'Ana', 'Leo', 'Sam', 'Ivy', 'Kai', 'Noa'];

function line(r, len) {
  let s = '';
  while (s.length < len) s += (s ? ' ' : '') + WORDS[Math.floor(r() * WORDS.length)];
  while (s.length > 140) s = s.slice(0, s.lastIndexOf(' '));
  return s.charAt(0).toUpperCase() + s.slice(1);
}

// `people` and `things`: how many faces and things seen.
const ADJ = ['red', 'tall', 'small', 'old', 'wet', 'white', 'green', 'long', 'dark', 'bright', 'wooden', 'stone', 'round'];
// `edge`: clips (by index) given two more moments, one of no length at the clip's very end and one
// of no length in the middle, as analysis can write them.
// `held`: one clip he holds back, which is there in two files, and beside it one held for looking like it.
export function madeLibrary({ edge = [], filled = false, held = false, n = COUNTS.clips, people: faceCount = COUNTS.people, things: thingCount = SEEN.length, topSeconds = 900 } = {}) {
  const r = rng(filled ? 7 : 3);
  const seen = some(n, COUNTS.seen, 11);
  const faces = new Set([...seen].slice(0, COUNTS.faces));
  const momentClips = some(n, COUNTS.momentClips, 13);
  const motion = some(n, COUNTS.motion, 17);
  const sound = some(n, COUNTS.sound, 19);
  const speech = new Set([...sound].slice(0, COUNTS.speech));
  const taken = some(n, COUNTS.taken, 41);
  const used = some(n, COUNTS.used, 29);
  const film = madeFilm({ n: 6, failed: [], planned: 0, versions: 4, waiting: 0 });
  const parts = film.film.children.map((c) => c.id);
  const extraMoments = COUNTS.moments - 7 * COUNTS.momentClips;
  const extraLines = COUNTS.lines - 8 * COUNTS.speech;
  let mk = 0;
  let sk = 0;
  const clips = [];
  const records = new Map();
  for (let i = 0; i < n; i++) {
    const id = `a${(0xc0ffee000000 + i).toString(16).padStart(16, '0')}`;
    const upright = r() < 0.6;
    const [w, hh] = upright ? [1080, 1920] : [1920, 1080];
    const duration = Math.round((4 + r() * 70) * 10) / 10;
    const cam = CAMERAS[i % 7 === 0 ? 2 : i % 11 === 0 ? 3 : i % 3 === 0 ? 1 : 0];
    const file = cam[0] === 'DJI' ? `DJI_${String(20260 + i).padStart(5, '0')}.MP4` : cam[0] === 'GoPro' ? `GX01${String(1000 + i).padStart(4, '0')}.MP4` : `IMG_${4100 + i}.MOV`;
    const day = taken.has(i) ? `2025-06-${String(1 + (i % 10)).padStart(2, '0')}` : '2025-06-14';
    const has = ['meta.camera'];
    const obs = [];
    const o = (name, value, about = null) => obs.push({ id: `o${i}-${obs.length}`, name, about: about ? { asset: id, in: String(about[0]), out: String(about[1]), in_s: about[0], out_s: about[1] } : { asset: id }, value, class: 'D' });
    o('meta.camera', { make: cam[0], model: cam[1] });
    if (taken.has(i)) { has.push('meta.taken'); o('meta.taken', { day, time: `${day}T${String(8 + (i % 12)).padStart(2, '0')}:${String(i % 60).padStart(2, '0')}:00` }); }
    if (seen.has(i)) {
      has.push('vision.frames', 'vision.labels', 'vision.people');
      const k = 3 + Math.floor(r() * 4);
      const labels = [];
      for (let j = 0; j < k; j++) { const l = SEEN[(i * 7 + j * 3 + Math.floor(r() * 3)) % SEEN.length]; if (!labels.some((x) => x[0] === l)) labels.push([l, Math.round((0.9 - j * 0.12) * 100) / 100]); }
      o('vision.labels', { labels });
      const most = r() < 0.7 ? 1 + Math.floor(r() * 4) : 0;
      o('vision.people', { max: most, frames_with_people: most ? Math.round(duration * 0.6) : 0, frames: Math.round(duration) });
      if (faces.has(i)) { has.push('vision.faces'); o('vision.faces', { count: most ? most * (2 + (i % 5)) : 0, frames: [], local_only: true }); }
    }
    if (motion.has(i)) { has.push('motion.summary', 'motion.held'); o('motion.summary', { frames: Math.round(duration * 30), median: Math.round(r() * 60) / 10 }); }
    if (sound.has(i)) {
      has.push('sound.windows', 'sound.labels', 'sound.speech', 'loudness.summary');
      const labels = [];
      if (speech.has(i)) labels.push(['speech', 0.8]);
      for (let j = 0; j < 3; j++) { const l = SOUNDS[(i + j * 4) % SOUNDS.length]; if (!labels.some((x) => x[0] === l)) labels.push([l, Math.round((0.7 - j * 0.15) * 100) / 100]); }
      o('sound.labels', { labels });
      o('loudness.summary', { integrated: Math.round(-42 + r() * 30), unit: 'LUFS' });
    }
    if (speech.has(i)) {
      has.push('speech.text');
      const k = 8 + (sk < extraLines ? 1 : 0);
      sk++;
      for (let j = 0; j < k; j++) { const a = Math.round((j * duration) / k * 10) / 10; o('speech.text', { text: line(r, 20 + Math.floor(r() * 121)) }, [a, Math.round((a + duration / k) * 10) / 10]); }
    }
    if (momentClips.has(i)) {
      has.push('segment.moment');
      const k = 7 + (mk < extraMoments ? 1 : 0);
      mk++;
      for (let j = 0; j < k; j++) { const a = Math.round((j * duration) / k * 10) / 10; o('segment.moment', { why: [WHY[(i + j) % WHY.length], ...(j % 3 === 0 ? [WHY[(i + j + 2) % WHY.length]] : [])] }, [a, Math.round((a + duration / k) * 10) / 10]); }
    }
    if (edge.includes(i)) {
      if (!has.includes('segment.moment')) has.push('segment.moment');
      o('segment.moment', { why: ['end'] }, [duration, duration]);
      o('segment.moment', { why: ['still'] }, [Math.round(duration * 5) / 10, Math.round(duration * 5) / 10]);
    }
    const filmUse = used.has(i) ? { s: 3, ranges: [[1, 4]], uses: [{ scene: parts[i % parts.length], version: null, in_s: 1, out_s: 4, at_s: i % 60 }] } : null;
    const label = filled ? `${LABELS[i % LABELS.length]} ${1 + Math.floor(i / LABELS.length)}` : null;
    const card = { id, type: 'video', duration, width: w, height: hh, rate: 30, status: 'ready', url: '/media/fixture/c1.mp4', poster: `/media/asset/${id}/poster?sig=made-up` };
    clips.push({
      ...card, file: id, name: file, label: label ?? file, label_source: label ? 'analysis' : 'filename', label_parts: {}, file_name: file,
      day, device: `${cam[0]} ${cam[1]}`, place: null, held: 'open', uses: filmUse ? 1 : 0, sequences: [], library: false, has, film: filmUse, folder: null, tags: [],
    });
    // Who is in it, by number (the daemon's record read): as many as are seen at once and one more, who is
    // only likely.
    const atOnce = has.includes('vision.faces') ? obs.find((x) => x.name === 'vision.people').value.max : 0;
    const who = atOnce ? Array.from({ length: atOnce + 1 }, (_, k) => ({ id: `person-${1 + ((i * 5 + k * 7) % faceCount)}`, name: null, seconds: 9 - k, ...(k === atOnce ? { likely: true } : {}) })) : [];
    records.set(id, { obs, card, who });
  }
  // The faces: 40 people, each in a few clips, named only in the filled library. Each sample still
  // as the daemon's presence read gives it: in and out as decimal strings, which its stills read refuses.
  const faceClips = [...faces];
  const person = (k) => ({
    id: `person-${k + 1}`, label: filled ? NAMES[k % NAMES.length] + (k >= NAMES.length ? ` ${1 + Math.floor(k / NAMES.length)}` : '') : `person-${k + 1}`,
    name: filled ? NAMES[k % NAMES.length] + (k >= NAMES.length ? ` ${1 + Math.floor(k / NAMES.length)}` : '') : null, named: filled,
    sample_still: { project: PROJECT, recipe: 'range', of: { asset: clips[faceClips[k * 7 % faceClips.length]].id, in: '1.02', out: '2.02' } },
    sample_box: [0.3 + (k % 3) * 0.1, 0.2, 0.2, 0.3],
    seconds: Math.max(1, Math.round((400 - k * 0.7) * 10) / 10), share: 0.1, clips: 3, assets: 3, sources: ['vision.faces'],
  });
  const people = Array.from({ length: faceCount }, (_, k) => person(k));
  const thingNames = Array.from({ length: thingCount }, (_, k) => (k < SEEN.length ? SEEN[k] : `${ADJ[k % ADJ.length]} ${SEEN[k % SEEN.length]}${k >= SEEN.length * ADJ.length ? ` ${k}` : ''}`));
  const things = thingNames.map((l, k) => ({ id: `object:${l}`, label: l, seconds: Math.max(1, topSeconds - k * (topSeconds / thingCount) * 0.98), share: 0.1, clips: 1, assets: 1, sources: ['vision.labels'] }));
  const presence = {
    project: PROJECT, vision_faces_enabled: true,
    named_people: filled ? people.map((p) => ({ person: p.id, name: p.name, class: 'P' })) : [],
    named_places: filled ? [{ cell: '11.0,21.0', name: 'The harbour', class: 'P' }] : [],
    unnamed_places: [],
    film: { duration_s: 300, people: people.slice(0, 12).map((p) => ({ ...p, seconds: Math.round(p.seconds / 4) })), places: [], objects: things.slice(0, 8).map((t) => ({ ...t, seconds: Math.round(t.seconds / 5) })), unidentified_people_s: 0 },
    unused: { duration_s: 9000, people, places: [], objects: things, unidentified_people_s: 0, assets: 700 },
  };
  // What the Library lists before he asks: 100 best unused moments (ledger view unused) on
  // clips no version uses, several on some clips; 15 clips that are there in a second file, the
  // first of them held back; and the timings of 200 spoken lines (speech-meta), 60 said to the camera, no words.
  const unusedClips = clips.filter((c) => !c.film);
  const best = Array.from({ length: 100 }, (_, k) => { const c = unusedClips[(k * 7) % Math.min(unusedClips.length, 40)]; const peak = Math.round(((k % 5) + 1) * 0.37 * 100) / 100; return { asset: c.id, in_s: Math.max(0, peak - 0.5), out_s: peak + 1, peak_s: peak, score: 5 - (k % 2), peak_signal: 'climax', duration_s: 1.5 }; });
  const copies = Object.fromEntries(Array.from({ length: 15 }, (_, k) => [clips[(k * 11 + 3) % n].id, [`a${'c'.repeat(14)}${String(k).padStart(2, '0')}`]]));
  const talk = clips.filter((c) => c.has.includes('speech.text'));
  const spoken = Array.from({ length: 200 }, (_, k) => ({ asset: talk[k % talk.length].id, in_s: k % 9, out_s: (k % 9) + 2, speaker: `speaker-${(k % 3) + 1}`, delivery: k % 200 < 60 ? 'to_camera' : 'background', mentions_person_name: false }));
  if (held) {
    Object.assign(clips[3], { held: 'held' });
    Object.assign(clips[4], { held: 'held', like: { id: clips[3].id, name: clips[3].label }, of: clips[3] });
  }
  const fileOf = (c) => ({ name: c.file_name, folder: 'Second day/card 2', size: 48_200_000 + clips.indexOf(c) });
  return { clips, records, presence, film, filled, fileOf, morning: { best, copies, speech: spoken } };
}

// A clip as cut0 tells it: one he holds back whole by the name he gave it or its file's, and nothing of what is in it.
const away = (c) => c.held === 'held';
const named = (c) => (c.label_source === 'owner' ? { label: c.label, label_source: 'owner' } : { label: c.file_name, label_source: 'filename' });
const asTold = (c) => (away(c) ? { ...c, ...named(c), device: null, has: c.has.filter((n) => n === 'meta.taken'), seen: [], ...(c.like ? { like: { ...c.like, name: named(c.of).label } } : {}), of: undefined } : c);
// What is seen, without the time of it in the clips he holds back (ten times a clip's length, to show in minutes).
function presenceOf(lib) {
  const gone = new Map();
  for (const c of lib.clips) if (away(c)) for (const o of lib.records.get(c.id).obs) if (o.name === 'vision.labels') for (const [l] of o.value.labels) gone.set(l, (gone.get(l) ?? 0) + 10 * c.duration);
  if (!gone.size) return lib.presence;
  return { ...lib.presence, unused: { ...lib.presence.unused, objects: lib.presence.unused.objects.map((o) => ({ ...o, seconds: Math.max(1, o.seconds - (gone.get(o.label) ?? 0)) })) } };
}

// What a sentence finds in the library (src/footage/query.mjs, a line a clip): any of its words in what is said, seen
// and heard, those with most of them first, each at its best line's seconds.
function foundOf(lib, q) {
  const words = String(q.get('q') ?? '').toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length >= 2);
  const { groups } = searchOf(lib, new URLSearchParams([['q', q.get('q') ?? ''], ['kind', 'speech,vision,sound'], ['limit', '100'], ['per', '1']]));
  const say = { speech: (t) => `"${t}" is said`, sound: (t) => `${t} is heard`, vision: (t) => t };
  return { project: PROJECT, asked: { read_as: words, pieces: { words } }, looked: `Searched ${lib.clips.length} clips.`, matches: groups.map(({ asset, moments: [m] }) => ({ asset: asset.id, from_s: m.at.in_s, to_s: m.at.out_s, why: say[m.kind](m.text) })), line: 'made up' };
}
// The library's search: words in what is said, seen and heard, and in what a clip is called, each clip's best line first.
function searchOf(lib, q) {
  const words = [...new Set(String(q.get('q') ?? '').toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length >= 2))];
  const kinds = q.getAll('kind').flatMap((x) => x.split(','));
  const limit = Math.min(100, Number(q.get('limit') ?? 20));
  const offset = Number(q.get('offset') ?? 0);
  const per = Number(q.get('per') ?? 5);
  const groups = [];
  for (const c of lib.clips) {
    const moments = [];
    for (const text of [c.label_source === 'owner' ? c.label : null, withoutEnding(c.file_name)].filter(Boolean)) {
      const marks = words.map((w) => text.toLowerCase().indexOf(w)).map((a, k) => [a, a + words[k].length]);
      if ((!kinds.length || kinds.includes('name')) && words.length && marks.every(([a]) => a >= 0)) { moments.push({ kind: 'name', text, marks, matched: words.length, at: null }); break; }
    }
    for (const ob of away(c) ? [] : lib.records.get(c.id).obs) {
      const items = ob.name === 'speech.text' ? [['speech', ob.value.text, ob.about]]
        : ob.name === 'vision.labels' ? ob.value.labels.map(([l]) => ['vision', l, { in_s: 2, out_s: 4 }])
          : ob.name === 'sound.labels' ? ob.value.labels.map(([l]) => ['sound', l, { in_s: 1, out_s: 3 }]) : [];
      for (const [kind, text, at] of items) {
        if (kinds.length && !kinds.includes(kind)) continue;
        const marks = [];
        for (const w of words) { const re = new RegExp(`\\b${w}\\b`, 'gi'); let m; while ((m = re.exec(text))) marks.push([m.index, m.index + m[0].length]); }
        if (!marks.length) continue;
        moments.push({ kind, text, marks, matched: new Set(marks.map(([a, b]) => text.slice(a, b).toLowerCase())).size, at: { in_s: at.in_s, out_s: at.out_s } });
      }
    }
    if (!moments.length) continue;
    moments.sort((a, b) => b.matched - a.matched || (a.kind === 'speech' ? -1 : 1));
    groups.push({ asset: { id: c.id, type: c.type, duration: c.duration, width: c.width, height: c.height, url: c.url, poster: null }, count: moments.length, kinds: {}, moments: moments.slice(0, per) });
  }
  groups.sort((a, b) => b.moments[0].matched - a.moments[0].matched || a.asset.id.localeCompare(b.asset.id));
  return { project: PROJECT, q: q.get('q'), assets: groups.length, moments: groups.reduce((s, g) => s + g.count, 0), groups: groups.slice(offset, offset + limit) };
}

// Made-up pictures: eight calm looks, each wide (480 by 270), upright inside black bars (as a
// phone's stills are), and a small face (a dark disc on the look).
const LOOKS = [[92, 156, 230], [230, 196, 150], [246, 156, 96], [70, 140, 160], [214, 216, 210], [120, 150, 110], [210, 120, 90], [150, 170, 200]];
function png(W, H, px) {
  const crcT = Array.from({ length: 256 }, (_, k) => { let c = k; for (let j = 0; j < 8; j++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = (b) => { let c = 0xffffffff; for (const x of b) c = crcT[(c ^ x) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (type, data) => { const t = Buffer.from(type); const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const c = Buffer.alloc(4); c.writeUInt32BE(crc(Buffer.concat([t, data]))); return Buffer.concat([len, t, data, c]); };
  const raw = Buffer.alloc((W * 3 + 1) * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const o = y * (W * 3 + 1) + 1 + x * 3; const d = px(x, y); raw[o] = d[0]; raw[o + 1] = d[1]; raw[o + 2] = d[2]; }
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(W, 0); ihdr.writeUInt32BE(H, 4); ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
function madePictures(dir) {
  const mix = (a, b, t) => a.map((v, k) => Math.round(v + (b[k] - v) * t));
  LOOKS.forEach((c, i) => {
    const ground = mix(c, [30, 50, 40], 0.6);
    const sky = mix(c, [250, 250, 250], 0.5);
    const scene = (x, y, w, hh) => (y < hh * 0.58 ? mix(sky, c, y / (hh * 0.58)) : mix(c, ground, (y - hh * 0.58) / (hh * 0.42)));
    fs.writeFileSync(path.join(dir, `wide-${i}.png`), png(480, 270, (x, y) => scene(x, y, 480, 270)));
    const x0 = 164;
    fs.writeFileSync(path.join(dir, `up-${i}.png`), png(480, 270, (x, y) => (x < x0 || x >= x0 + 152 ? [0, 0, 0] : Math.hypot(x - x0 - 76, y - 70) < 26 ? [44, 38, 48] : scene(x, y, 152, 270))));
    fs.writeFileSync(path.join(dir, `face-${i}.png`), png(96, 96, (x, y) => (Math.hypot(x - 48, y - 44) < 26 ? mix([200, 160, 140], c, 0.2) : mix(sky, c, y / 96))));
  });
}

// A port of its own from the Mac: a page another test left open goes on asking the port it was opened
// on, and must never ask here.
async function listen(server) {
  await new Promise((up, no) => { server.once('error', no).listen(0, '127.0.0.1', up); });
  return server.address().port;
}

// A stand-in daemon: the page's files from src/board, a session for any code, the made-up film for
// the main screen, the made-up library's reads, made-up pictures and one made-up clip, and each
// owner act kept in `acts`. Every answer of 400 or more is kept in `refused`.
// `late`: each still is answered pending for its first `late` asks, as the daemon answers one it is
// still making, and every poster is answered 503 (not made yet). `none`: clips (by index) that can
// never have a picture (poster 404, still none). A still whose in or out the daemon would not read
// (records.mjs readTime: a number, or a string of whole numbers "7007/2000") is refused as it is.
// `say`: (of, which ask of it this is, from 1) to the status a still is answered with, or null to
// make it ('lost': named as ready, with a picture that does not load). Each call for stills is kept
// in `calls`, as the clip and second of each still in it.
// A clip held whole has no poster and no still, as cut0 answers for it. `finder`: how the press that shows its
// file in Finder is answered ('shown', 'none' where no window can open, 'gone'); `found` is what it asked for.
// `lib.found`: (q) to what a sentence finds in the footage, and `lib.search`: (q, offset, limit) to what a search by name
// and by his words does, in place of the library's own words.
export async function serveLibrary(lib, { clipDir = null, title = 'A made-up reel', late = 0, none = [], refuse = [], say = null, refuseActs = false, finder = 'shown' } = {}) {
  const found = [];
  const asked = new Map();
  const calls = [];
  const stillAsks = [];
  const refusedStills = [];
  const posterAsks = [];
  const acts = [];
  const refused = [];
  const streams = new Set();
  const media = tmpDir('library-stills');
  madePictures(media);
  const board = path.join(ROOT, 'src', 'board');
  const byId = new Map(lib.clips.map((c) => [c.id, c]));
  const index = new Map(lib.clips.map((c, i) => [c.id, i]));
  const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2', '.png': 'image/png', '.mp4': 'video/mp4' };
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://x');
    const p = url.pathname;
    const q = url.searchParams;
    let body = '';
    for await (const c of req) body += c;
    const json = (o, status = 200) => { if (status >= 400) refused.push(`${status} ${p}`); res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(o)); };
    // The browser's own ask, not the page's.
    if (p === '/favicon.ico') { res.writeHead(204); return res.end(); }
    if (p === '/api/session') return json({ session: 'made-up' });
    if (p === '/api/session/status') return json({ signed_in: true });
    if (p === '/api/board/state') return json({ projects: [{ id: PROJECT, title, assets: { video: lib.clips.length } }] });
    if (p === '/api/board/story') return json(lib.film);
    if (p === '/api/board/explain') return json({ film: { arc: [] } });
    // How far the scenes are looked through, where a test makes some: what it gives, or a wait and then what it gives.
    if (p === '/api/board/story/happenings') return json({ project: PROJECT, happenings: [], ...(await lib.happenings?.() ?? {}) });
    if (p === '/api/board/story/stories') return json({ project: PROJECT, stories: [] });
    if (p === '/api/board/film-cut/agent') return json({ there: false });
    if (p === '/api/board/agents') return json({ time: new Date().toISOString(), agents: [] });
    if (p === '/api/board/lanes') return json({ lanes: lib.lanes ?? [] });
    if (p === '/api/board/asks') return json({ project: 'film', asks: lib.asks ?? [] });
    if (p === '/api/board/runs') return json({ runs: [] });
    // What is unused and how lines are said (ledger.mjs, speech-meta.mjs), when the made-up library holds them.
    if (p === '/api/board/ledger' && lib.morning) { const lim = Number(url.searchParams.get('limit') ?? 100); const free = lib.morning.best.filter((x) => !away(byId.get(x.asset))); return json({ project: PROJECT, view: 'unused', min_score: 4, summary: { unused_high_score_total: free.length }, unused_moments: free.slice(0, lim) }); }
    if (p === '/api/board/speech-meta' && lib.morning) { if (q.get('clips') === '1') { const of = (d) => [...new Set(lib.morning.speech.filter((x) => x.delivery === d && !away(byId.get(x.asset))).map((x) => x.asset))]; return json({ project: PROJECT, clips: { to_camera: of('to_camera'), background: of('background') }, ...(lib.words ? { words: lib.words } : {}) }); } const d = url.searchParams.get('delivery'); const lines = lib.morning.speech.filter((x) => !d || x.delivery === d); return json({ project: PROJECT, words_withheld: true, total_lines: 200, to_camera_count: 61, background_count: 139, lines: lines.slice(0, Number(url.searchParams.get('limit') ?? 200)) }); }
    if (p === '/api/board/activity/now') return json({ time: new Date().toISOString(), jobs: [], lanes: [] });
    if (p === '/api/board/activity') return json({ items: [], more: false, before: null });
    if (p === '/api/board/media') {
      const part = mediaPart(q, PROJECT, lib.clips.map(asTold), lib.morning?.copies);
      if (part) return json(part);
      const kind = q.get('kind');
      const rows = lib.clips.filter((c) => !kind || c.type === kind);
      const limit = Math.min(1000, Number(q.get('limit') ?? 200));
      const offset = Number(q.get('offset') ?? 0);
      const facet = (f) => { const m = new Map(); for (const c of rows) for (const v of (f === 'has' ? c.has : f === 'film' ? [c.film ? 'in' : 'out'] : [c[f] ?? 'unknown'])) m.set(v, (m.get(v) ?? 0) + 1); return [...m].sort((a, b) => b[1] - a[1]).map(([value, count]) => ({ value, count })); };
      return json({ project: PROJECT, sources: 'files', total: rows.length, matching: rows.length, offset, limit, filters: kind ? { kind: [kind] } : {}, facets: { day: facet('day'), film: facet('film'), has: facet('has'), device: facet('device') }, assets: rows.slice(offset, offset + limit) });
    }
    if (p === '/api/board/presence') return json(lib.presence);
    if (p === '/api/board/breakdown') return json(breakdownPart(q, PROJECT, { presence: presenceOf(lib), clips: lib.clips.map((c) => ({ ...asTold(c), seen: away(c) ? [] : c.seen ?? [] })) }));
    // Settings' reads, for the row of views: its own made-up settings.
    const se = () => (lib.settings ??= madeSettings());
    if (p === '/api/board/film') return json(se().film);
    if (p === '/api/board/claude-code') return json(se().cc);
    if (p === '/api/board/folders') return json({ project: PROJECT, folders: se().folders });
    if (p === '/api/board/this-mac') return json(limitsView(MAC, se().mac ?? {}));
    if (p === '/api/board/space') return json(SPACE);
    if (p === '/api/board/analyzers') return json({ project: PROJECT, analyzers: se().analyzers, range_fact_analyzers: [], multi_run_count: 0, multi_run_assets: [], line: 'made up' });
    // Techniques' reads, for the row of views: its own made-up techniques.
    const tq = () => (lib.techniques ??= madeTechniques());
    if (p === '/api/board/concepts') return json(q.get('project') ? { project: PROJECT, measured_summary: tq().summary, concepts: tq().concepts } : { concepts: tq().concepts });
    if (p === '/api/board/techniques') return json(tq().places);
    // Review's reads, for the row of views: nothing found, no notes.
    if (p === '/api/board/findings') return json(findingsPart(q, (lib.review ??= madeReview({ checks: 'none', notes: 'none' })).continuity));
    if (p === '/api/board/notes') { const n = (lib.review ??= madeReview({ checks: 'none', notes: 'none' })); return json({ project: PROJECT, scene: null, status_filter: 'all', counts: { open: 0, answered: 0, verified: 0, total: 0 }, parts: [], notes: n.notes, line: 'made up' }); }
    if (p === '/api/board/footage') return json(lib.found ? lib.found(q.get('q')) : foundOf(lib, q));
    if (p === '/api/board/search') return json(lib.search ? lib.search(q.get('q'), Number(q.get('offset') ?? 0), Number(q.get('limit') ?? 20)) : searchOf(lib, q));
    const rec = /^\/api\/board\/asset\/(a[0-9a-f]{16})\/record$/.exec(p);
    if (rec) {
      const c = byId.has(rec[1]) ? asTold(byId.get(rec[1])) : null;
      if (!c) return json({ error: 'not here' }, 404);
      const { card, ...all } = lib.records.get(c.id);
      const [obs, who] = away(c) ? [all.obs.filter((o) => o.name === 'meta.taken'), []] : [all.obs, all.who];
      const one = (n) => obs.find((o) => o.name === n)?.value ?? null;
      // Of each item of its lists only the fields asked for, as the daemon does it (src/board-slim.mjs).
      const only = q.get('fields')?.split(',');
      const slim = (body) => (!only ? body : Object.fromEntries(Object.entries(body).map(([k, v]) => [k, Array.isArray(v) ? v.map((x) => (x && typeof x === 'object' ? Object.fromEntries(only.filter((f) => x[f] !== undefined).map((f) => [f, x[f]])) : x)) : v])));
      return json(slim({ project: PROJECT, asset: { ...card, details: {} }, file: c.id, name: c.name, label: c.label, label_source: c.label_source, label_parts: {}, file_name: c.file_name, film: c.film, tags: [], paths: [], hold: c.held === 'held' ? true : null, ...(c.held === 'held' ? { held_file: lib.fileOf(byId.get(c.id)) } : {}), ...(c.like ? { like: c.like } : {}), ...(c.damaged ? { damaged: c.damaged } : {}), ...(all.known && !away(c) ? { known: all.known } : {}), camera: one('meta.camera'), taken: one('meta.taken'), place: null, who, observations: q.has('names') ? obs.filter((o) => q.get('names').split(',').includes(o.name)) : obs, claims: [], owner_words: [], steps: [], links: [], posts: [], uses: [], library: [], jobs: [] }));
    }
    if (p === '/api/board/stills') {
      const { stills = [] } = JSON.parse(body || '{}');
      if (stills.length > 24) return json({ error: 'too many' }, 400);
      calls.push(stills.map((x) => ({ i: index.get(x?.of?.asset), in: x?.of?.in, face: !!x?.box })));
      return json({ stills: stills.map((x) => {
        const i = index.get(x?.of?.asset);
        if (i == null) return { status: 'none', why: 'not in cut0' };
        const readable = (t) => (typeof t === 'number' ? Number.isFinite(t) && t >= 0 : typeof t === 'string' && /^(\d{1,15})(?:\/([1-9]\d{0,14}))?s?$/.test(t.trim()));
        const num = (t) => (typeof t === 'number' ? t : t.includes('/') ? Number(t.split('/')[0]) / Number(t.split('/')[1]) : Number(t.replace(/s$/, '')));
        const dur = byId.get(x.of.asset).duration;
        if (refuse.includes(i) && !x.box) { asked.set(JSON.stringify(x), (asked.get(JSON.stringify(x)) ?? 0) + 1); stillAsks.push(x.of.asset); return { id: null, status: 'refused', field: 'of', fix: 'made up: this clip cannot be shown.' }; }
        // The board sends seconds as numbers only: a string here is a fault, even one the daemon reads.
        if (typeof x.of.in === 'string' || typeof x.of.out === 'string') { refusedStills.push(JSON.stringify(x.of)); return { id: null, status: 'refused', field: 'of', fix: 'made up: in and out as numbers.' }; }
        if (!readable(x.of.in) || !readable(x.of.out) || num(x.of.out) <= num(x.of.in) || num(x.of.in) >= dur || num(x.of.out) > dur + 2 / 30 + 0.001) {
          refusedStills.push(JSON.stringify(x.of));
          return { id: null, status: 'refused', field: 'of', fix: 'in and out are seconds from the start, as numbers (3.5) or exactly ("7007/2000"), with out after in.' };
        }
        const k = JSON.stringify(x);
        asked.set(k, (asked.get(k) ?? 0) + 1);
        stillAsks.push(x.of.asset);
        if ((none.includes(i) || byId.get(x.of.asset)?.held === 'held') && !x.box) return { status: 'none', why: 'no picture' };
        if (asked.get(k) <= late) return { status: 'pending' };
        const said = x.box ? null : say?.({ i, in: x.of.in }, asked.get(k));
        if (said) return said === 'lost' ? { status: 'ready', url: '/media/still/lost.png' } : { status: said };
        const look = (i + Math.floor(Number(x.of.in) || 0)) % LOOKS.length;
        if (x.box) return { status: 'ready', url: `/media/still/face-${(Number(x.box[0] * 10) + i) % LOOKS.length}.png` };
        return { status: 'ready', url: `/media/still/${byId.get(x.of.asset).height > byId.get(x.of.asset).width ? 'up' : 'wide'}-${look}.png` };
      }) });
    }
    if (p.startsWith('/api/board/preview')) return json({ status: 'none' });
    if (p === '/api/owner/begin') {
      if (refuseActs) return json({ line: 'made up: not now.' }, 409);
      const { ops } = JSON.parse(body || '{}');
      acts.push(...ops);
      for (const op of ops) {
        if (op.op === 'asset_label' && byId.has(op.asset)) Object.assign(byId.get(op.asset), { label: op.label ?? byId.get(op.asset).file_name, label_source: op.label ? 'owner' : 'filename' });
        // As cut0 does it: with a clip goes what is held only for looking like it.
        if (op.op === 'hold' && byId.has(op.asset)) byId.get(op.asset).held = 'held';
        if (op.op === 'release') for (const c of lib.clips) if (c.id === op.asset || c.like?.id === op.asset) { c.held = 'open'; delete c.like; delete c.of; }
        if (op.op === 'name_person') for (const side of [lib.presence.film, lib.presence.unused]) for (const x of side.people) if (x.id === op.person) Object.assign(x, { name: op.name, named: !!op.name, label: op.name ?? x.id });
      }
      return json({ challenge: 'made-up', events: [] });
    }
    if (p === '/api/owner/finish') return json({ ok: true, events: [] });
    if (p === '/api/owner/show-in-finder') {
      found.push(JSON.parse(body || '{}'));
      return finder === 'gone' ? json({ problems: [{ field: 'asset', fix: 'The file is not there any more.', code: 'gone' }] }, 404) : json(finder === 'none' ? { none: true } : { shown: true });
    }
    if (p === '/api/owner/stream') {
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store' });
      res.write('event: hello\ndata: {"line":"made up"}\n\n');
      streams.add(res);
      req.on('close', () => streams.delete(res));
      return;
    }
    const pm = /^\/media\/asset\/([^/]+)\/poster$/.exec(p);
    if (pm && index.has(pm[1])) {
      const i = index.get(pm[1]);
      const c = byId.get(pm[1]);
      posterAsks.push(pm[1]);
      if (c.held === 'held') { res.writeHead(403, { 'content-type': 'application/json' }); return res.end('{"held":true}'); }
      if (none.includes(i)) { res.writeHead(404, { 'content-type': 'application/json' }); return res.end('{"error":"no poster for this media","status":"none"}'); }
      if (late) { res.writeHead(503, { 'content-type': 'application/json', 'retry-after': '2' }); return res.end('{"status":"pending"}'); }
      res.writeHead(200, { 'content-type': 'image/png' });
      return res.end(fs.readFileSync(path.join(media, `${c.height > c.width ? 'up' : 'wide'}-${i % LOOKS.length}.png`)));
    }
    if (p.startsWith('/media/still/')) {
      const f = path.join(media, path.basename(p));
      if (fs.existsSync(f)) { res.writeHead(200, { 'content-type': 'image/png' }); return res.end(fs.readFileSync(f)); }
    }
    if (p.startsWith('/media/fixture/') && clipDir) {
      const f = path.join(clipDir, path.basename(p));
      if (fs.existsSync(f)) { res.writeHead(200, { 'content-type': 'video/mp4', 'content-length': fs.statSync(f).size }); return res.end(fs.readFileSync(f)); }
    }
    if (req.method === 'GET') {
      const f = path.join(board, p === '/' ? 'index.html' : path.normalize(p).replace(/^\/+/, ''));
      if (f.startsWith(board) && fs.existsSync(f) && fs.statSync(f).isFile()) {
        res.writeHead(200, { 'content-type': TYPES[path.extname(f)] ?? 'application/octet-stream', 'cache-control': 'no-store' });
        return res.end(fs.readFileSync(f));
      }
    }
    const empty = emptyRead(p, ['/api/board/ledger', '/api/board/speech-meta']);
    if (empty) return json(empty);
    json({ error: 'not here' }, 404);
  });
  const port = await listen(server);
  return {
    url: `http://localhost:${port}/`, acts, found, refused, stillAsks, refusedStills, posterAsks, asked, calls,
    tell: (msg) => { for (const s of streams) s.write(`event: ${msg.event}\ndata: ${JSON.stringify(msg.data)}\n\n`); },
    close: () => new Promise((r) => { for (const s of streams) s.end(); server.closeAllConnections?.(); server.close(() => { fs.rmSync(media, { recursive: true, force: true }); r(); }); }),
  };
}
