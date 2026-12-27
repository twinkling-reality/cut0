// Made-up data for the Techniques view (src/board/techniques.js): every technique cut0 ships
// (src/concepts.json), where some of them stand in a made-up film and in its other versions, and, for a
// film with nothing cut yet, how often some were measured in its footage. Nine hundred clips of every
// shape: upright (most), wide, a few square and a few very wide, and three songs with no picture; each as
// /api/board/media gives it, with its poster.
// Each technique's examples as /api/board/concepts gives them: at most `limit` (8, the daemon's
// limitPerConcept), each on a different clip, each { asset, from_s, to_s, subject, label, raw,
// analyzer }. `measured: false` is the same film before its analysis has run; `labelled: true`
// gives the clips long labels; the owner's rules come from a test daemon (rules-made.mjs);
// Every name, range and picture here is made up; nothing reaches a model or the network. A stand-in
// daemon answers the view's reads from it.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import http from 'node:http';
import { ROOT, board as boardHeaders, request, tmpDir } from './helpers.mjs';
import { emptyRead } from './stand-in-empty.mjs';
import { breakdownPart, mediaPart } from './stand-in-reads.mjs';

const CLIPS = 900;
const MEASURED = { 'shot-scale': 1400, handheld: 1200, 'pull-back': 1000, 'pan-tilt': 800, 'push-in': 700, 'establishing-shot': 500, 'nat-sound': 300, 'cut-on-beat': 150, silence: 120, 'freeze-frame': 100, 'whip-pan': 90, windowbox: 60, 'hit-point': 3 };
const PROJECT = 'film';

function rng(seed) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const round2 = (x) => Math.round(x * 100) / 100;
// Labels as they come: long camera file names in capitals, digits and underscores, and long
// analysed labels.
const LABELS = ['Ferry_leaving_the_harbour_in_the_morning_light_DJI', 'DJI_20240312141533_0042_D_MWWWW', 'Ferry leaving the harbour in the morning light', 'Walk up the ridge with the lake below', 'Coffee at the market', 'Road down to the lake past the old stone bridge and farms', 'Lanterns_MARKET_STALLS_WWW_2024_03_15', 'Dog running along the beach', 'Bridge in the fog'];
const SIZES = { wide: [1920, 1080], upright: [1080, 1920], square: [1080, 1080], verywide: [3840, 1608] };
// What a made-up clip is, from its own numbers: a song, or a picture of one of four shapes.
export const shapeOf = (c) => (c.type !== 'video' ? 'song' : c.height > c.width ? 'upright' : c.width === c.height ? 'square' : c.width / c.height > 2 ? 'verywide' : 'wide');
// The first examples of three techniques, fixed, so the test and the shots show every shape and
// play ranges that lie inside the one made-up clip (eight seconds): [shape, from, to].
const FIRST = {
  'shot-scale': [['wide', 1, 4], ['upright', 0.5, 3]],
  'establishing-shot': [['wide', 1.5, 4], ['upright', 1, 3.5], ['wide', 0.5, 2]],
  'whip-pan': [['square', 1, 2.5], ['verywide', 0.5, 2]],
};
const SHIPPED = JSON.parse(fs.readFileSync(path.join(ROOT, 'src', 'concepts.json'), 'utf8')).concepts;

// Where the techniques stand in the made-up film and in its other versions, as GET /api/board/techniques
// gives them (src/technique-places.mjs): [technique, how many places, measured by cut0 or said by an agent,
// the shape of its first shot]. `many`: nearly all of them in the film, for a middle longer than its box.
export const STAND = {
  film: [['j-cut', 10, true, 'wide'], ['l-cut', 3, true, 'upright'], ['hold', 9, true, 'wide'], ['dissolve', 12, true, 'verywide'], ['match-cut', 5, false, 'square'], ['cut-on-beat', 24, false, 'upright'], ['handheld', 1, true, 'wide']],
  other: [['j-cut', 4, true, 'wide'], ['smash-cut', 2, false, 'wide'], ['push-in', 1, true, 'upright']],
};
const PART = ['Ferry', 'The long drive north to the hills', 'Night'];
export const STOOD = { line: (id, k) => (id === 'j-cut' ? `The sound comes in ${8 + k} frames before the picture.` : `It is measured here, place ${k + 1}.`), said: (id) => (id === 'match-cut' ? 'match cut on the round shape' : id) };
function standsOf(clips, { many = false } = {}) {
  const video = clips.filter((c) => c.type === 'video' && c.duration > 6);
  const used = new Set();
  const next = (shape) => { const c = video.find((x) => !used.has(x.id) && (!shape || shapeOf(x) === shape)); used.add(c.id); return c; };
  let n = 0;
  const place = (group, id, measured, shape, k) => {
    const c = next(shape);
    const v = n++ % 3;
    const from = 4 * (k % 9);
    return {
      version: `b${group === 'film' ? 10 + v : 20 + v}`, label: group === 'film' ? `${PART[v]} Third try` : `${PART[v]} First try`, part: PART[v], scene: `sc${v + 1}`, lane: 'lane-maker', shot: (k % 9) + 1,
      clip: c.id, in_s: 1, out_s: 5, still_s: 2, from_s: from, to_s: from + 4, measured, ...(measured ? { line: STOOD.line(id, k) } : { said: STOOD.said(id) }), ...(id === 'j-cut' && from ? { play_from_s: from - 1.5 } : {}),
    };
  };
  const list = (group, rows) => rows.map(([id, count, measured, shape]) => ({ concept: id, count, places: Array.from({ length: count }, (_, k) => place(group, id, measured, k ? null : shape, k)) }));
  const rest = many ? SHIPPED.filter((c) => c.broader?.length && !STAND.film.some(([id]) => id === c.id)).slice(0, 24).map((c) => [c.id, 1, false, 'wide']) : [];
  const [film, other] = [list('film', [...STAND.film, ...rest]), many ? [] : list('other', STAND.other)];
  return { project: PROJECT, film, other, versions: 6, line: 'Made up.' };
}

// `stands: false`: a film no version is made for yet: only its footage was read.
export function madeTechniques({ measured = true, limit = 8, labelled = false, n = CLIPS, stands = true, many = false } = {}) {
  const r = rng(5);
  const concepts = JSON.parse(fs.readFileSync(path.join(ROOT, 'src', 'concepts.json'), 'utf8')).concepts;
  const clips = [];
  for (let i = 0; i < n; i++) {
    const id = `a${(0xc0ffee000000 + i).toString(16).padStart(16, '0')}`;
    // Three songs among the clips, for the hit points (as many as MEASURED has): they have no picture.
    const audio = i >= n - 3;
    const upright = r() < 0.6;
    const [w, hh] = audio ? [null, null] : SIZES[i % 19 === 7 ? 'square' : i % 23 === 11 ? 'verywide' : upright ? 'upright' : 'wide'];
    const duration = audio ? 180 + i % 60 : Math.round((4 + r() * 70) * 10) / 10;
    const file = audio ? `Song ${i - n + 4}.m4a` : i % 7 === 0 ? `DJI_${String(20260 + i).padStart(5, '0')}.MP4` : i % 11 === 0 ? `GX01${String(1000 + i).padStart(4, '0')}.MP4` : `IMG_${4100 + i}.MOV`;
    const label = labelled && !audio ? `${LABELS[i % LABELS.length]} ${1 + Math.floor(i / LABELS.length)}` : null;
    clips.push({
      id, type: audio ? 'audio' : 'video', duration, width: w, height: hh, rate: audio ? null : 30, status: 'ready',
      url: '/media/fixture/c1.mp4', poster: audio ? null : `/media/asset/${id}/poster?sig=made-up`,
      name: file, file_name: file, label: label ?? file, label_source: label ? 'analysis' : 'filename', has: [], film: null, day: '2025-06-14', tags: [],
    });
  }
  const video = clips.filter((c) => c.type === 'video');
  const pools = { 'hit-point': clips.filter((c) => c.type === 'audio'), windowbox: video.filter((c) => shapeOf(c) === 'upright') };
  const examplesOf = (id, count) => {
    const pool = pools[id] ?? video;
    const first = FIRST[id] ?? [];
    const used = new Set();
    const out = [];
    const start = Math.floor(r() * pool.length);
    for (let k = 0; k < Math.min(limit, count); k++) {
      let c;
      let from;
      let to;
      if (first[k]) {
        const [shape, a, b] = first[k];
        c = video.find((x) => shapeOf(x) === shape && !used.has(x.id) && x.duration >= b);
        [from, to] = [a, b];
      } else {
        let at = (start + k * 37) % pool.length;
        while (used.has(pool[at].id)) at = (at + 1) % pool.length;
        c = pool[at];
        const len = id === 'cut-on-beat' ? 0.5 : id === 'hit-point' ? 0.25 : 1.5 + r() * 6;
        // A windowbox example is the whole clip.
        from = id === 'windowbox' ? 0 : round2(Math.max(0, r() * Math.max(0, c.duration - len)));
        to = id === 'windowbox' ? c.duration : round2(Math.min(c.duration, from + len));
      }
      used.add(c.id);
      out.push({
        asset: c.id, from_s: from, to_s: to, subject: `cut0://range/${c.id}/${from}/${to}`, label: `${id} (made up)`,
        raw: { made_up: true }, analyzer: { name: 'cut0.concept-linker', version: 'made-up' },
      });
    }
    return out;
  };
  const withMeasure = concepts.map((c) => {
    const count = measured ? MEASURED[c.id] ?? 0 : 0;
    return { ...c, uri: `cut0://concept/${c.id}`, broader: c.broader ?? [], narrower: [], related: c.related ?? [], examples: [], used_by: [], measured_count: count, measured_examples: count ? examplesOf(c.id, count) : [] };
  });
  const linked = withMeasure.filter((c) => c.measured_count > 0).length;
  const total = withMeasure.reduce((s, c) => s + c.measured_count, 0);
  const places = stands ? standsOf(clips, { many }) : { project: PROJECT, film: [], other: [], versions: 0, line: 'Made up.' };
  return { concepts: withMeasure, summary: { linked_concepts: linked, total_measured_examples: total }, clips, places };
}

// Made-up pictures, each a wide frame of 480 by 270 as a still is: eight calm looks, wide; upright
// and square inside black bars at the sides (an upright one with a dark disc, as in the Library's
// made-up pictures); very wide inside black bars above and below.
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
    const scene = (y, hh) => (y < hh * 0.58 ? mix(sky, c, y / (hh * 0.58)) : mix(c, ground, (y - hh * 0.58) / (hh * 0.42)));
    // The picture inside the frame: x0 and its width, y0 and its height; black outside it.
    const framed = (x0, w, y0, hh, disc) => png(480, 270, (x, y) => (x < x0 || x >= x0 + w || y < y0 || y >= y0 + hh ? [0, 0, 0] : disc && Math.hypot(x - x0 - w / 2, y - 70) < 26 ? [44, 38, 48] : scene(y - y0, hh)));
    fs.writeFileSync(path.join(dir, `wide-${i}.png`), framed(0, 480, 0, 270, false));
    fs.writeFileSync(path.join(dir, `upright-${i}.png`), framed(164, 152, 0, 270, true));
    fs.writeFileSync(path.join(dir, `square-${i}.png`), framed(105, 270, 0, 270, false));
    fs.writeFileSync(path.join(dir, `verywide-${i}.png`), framed(0, 480, 34, 201, false));
  });
}

// The page the test opens: the house sheet and Footage, on TECHNIQUES or (view=library, view=breakdown) on
// CLIPS or PEOPLE, or Settings on his rules (view=rules, or rule=<id>), over an empty board, with the row of
// views as the app names it (going nowhere here). `closed` is
// set on the window once the view has gone.
const PAGE = `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>cut0</title>
<link rel="stylesheet" href="/board.css">
<link rel="stylesheet" href="/chapters.css">
<main id="board" class="canvas"></main>
<script type="module">
import { createApi } from '/api.js';
import { setViews } from '/frame.js';
setViews(['Story', 'Film', 'Footage', 'Settings'].map((label) => ({ id: label.toLowerCase(), label })), () => {});
const api = createApi();
const title = 'A made-up trip';
const closed = () => { window.closedView = true; };
const q = new URLSearchParams(location.search);
if (q.has('rule') || q.get('view') === 'rules') {
  const { openSettings } = await import('/settings-page.js');
  openSettings({ api, project: 'film', title, rule: q.get('rule') ?? true, openAt: (at) => { window.openedAt = at; }, closed });
} else {
  const { openFootage } = await import('/footage.js');
  openFootage({ api, project: 'film', title, open: { library: 'clips', breakdown: 'people' }[q.get('view')] ?? 'techniques', closed });
}
</script>
</html>`;

const SETTINGS = new Set(['state', 'explain', 'film', 'folders', 'analyzers', 'coverage', 'stills-sent', 'frames-sent', 'run-cost', 'claude-code', 'work-folders', 'chats', 'told', 'this-mac', 'space', 'claude', 'faces/precision-sample'].map((x) => `/api/board/${x}`));

// A port of its own from the Mac: a page another test left open goes on asking the port it was opened
// on, and must never ask here.
async function listen(server) {
  await new Promise((up, no) => { server.once('error', no).listen(0, '127.0.0.1', up); });
  return server.address().port;
}

// A stand-in daemon: the page's files from src/board, the test page at /, the made-up reads, made-up
// pictures and one made-up clip. Every read is kept in `reads`, every owner act in `acts`, every
// answer of 400 or more in `refused`, every still ask it would refuse in `refusedStills`, how many
// stills each ask of the stills read held in `stillBatches`, how many times each still was asked in
// `asked`, each poster asked in `posterAsks`.
// `late`: each still is answered pending for its first `late` asks. `slow`: every ask of the stills
// read is answered that many milliseconds late. `broken`: the techniques read fails (500), kept in
// `failed` and not in `refused`. `real`: a test daemon that answers the reads and the owner action of
// the rules itself (test/rules-made.mjs); without it there are none. `lanes`: the chats there are.
// `pieceFails`: no piece of a version can be made. `learned`: what he learned (test/learned-page.test.mjs):
// { marks (marks-page-made.mjs), entries, offered, looking, place, sound, ruled(entries): the entries once a rule was made }; what he does with one is kept on it. Without it there is nothing.
// `hold`: the reads Techniques, the Library and the Breakdown draw with (concepts, techniques, learned, marks, media, breakdown) are answered that many
// milliseconds late; `hold(ms)` on what is returned changes it for the next reads. `learned.what(version, shot)`:
// what a version's shot shows, in the shots read.
export async function serveTechniques(data, { clipDir = null, late = 0, slow = 0, broken = false, real = null, lanes = [], pieceFails = false, learned = null, hold = 0 } = {}) {
  let held = hold;
  const asked = new Map();
  const reads = [];
  const acts = [];
  const refused = [];
  const refusedStills = [];
  const stillBatches = [];
  const posterAsks = [];
  const failed = [];
  // What he asked an agent for, and the pieces of versions the page had made.
  const asks = [];
  const pieces = [];
  const media = tmpDir('techniques-stills');
  madePictures(media);
  const board = path.join(ROOT, 'src', 'board');
  const byId = new Map(data.clips.map((c) => [c.id, c]));
  const index = new Map(data.clips.map((c, i) => [c.id, i]));
  // A made-up clip is one look, whatever the moment: its poster and its stills show the same.
  const pictureOf = (c) => `${shapeOf(c)}-${index.get(c.id) % LOOKS.length}.png`;
  const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2', '.png': 'image/png', '.mp4': 'video/mp4' };
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://x');
    const p = url.pathname;
    const q = url.searchParams;
    let body = '';
    for await (const c of req) body += c;
    const json = (o, status = 200) => { if (status >= 400) refused.push(`${status} ${p}`); res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(o)); };
    if (p.startsWith('/api/')) reads.push(`${req.method} ${p}${url.search}`);
    if (p === '/favicon.ico') { res.writeHead(204); return res.end(); }
    if (p === '/') { res.writeHead(200, { 'content-type': 'text/html', 'cache-control': 'no-store' }); return res.end(PAGE); }
    const needProject = () => { if (q.get('project') !== PROJECT) { json({ error: 'no project', field: 'project' }, 400); return false; } return true; };
    if (held && ['/api/board/concepts', '/api/board/techniques', '/api/board/learned', '/api/board/marks', '/api/board/media', '/api/board/breakdown'].includes(p)) await new Promise((r) => setTimeout(r, held));
    if (p === '/api/board/concepts') {
      if (broken) { failed.push(p); res.writeHead(500, { 'content-type': 'application/json' }); return res.end('{"error":"made-up failure"}'); }
      if (!q.get('project')) return json({ concepts: data.concepts.map(({ measured_count: _c, measured_examples: _e, ...c }) => c) });
      if (!needProject()) return;
      return json({ project: PROJECT, measured_summary: data.summary, concepts: data.concepts });
    }
    if (p === '/api/board/techniques') { if (!needProject()) return; return json(data.places); }
    if (p === '/api/board/learned') { if (!needProject()) return; return json({ project: PROJECT, entries: learned?.entries ?? [], offered: learned?.offered ?? [], ...(learned?.looking ? { looking: true } : {}) }); }
    if (p === '/api/board/marks') { if (!needProject()) return; return json({ project: PROJECT, lists: learned?.marks?.lists ?? [] }); }
    if (p === '/api/board/learned-find') return json({ place: learned?.place ?? null });
    if (p === '/api/board/sound-picture') return json(learned.sound(q));
    if (p === '/api/board/asks') { if (!needProject()) return; return json({ project: PROJECT, asks }); }
    if (p === '/api/board/lanes') return json({ lanes });
    // No cut of it was sent: nothing more is told of a technique than where it stands (craft.test.mjs has the rest).
    if (p === '/api/board/craft') return json(null);
    // The nine shots of a version, four seconds each. The versions of one part were saved with their movie,
    // which begins a second before the first shot; of the others cut0 makes the piece that is asked for.
    if (p === '/api/board/shots') {
      if (!needProject()) return;
      const own = /0$/.test(q.get('version'));
      const shots = Array.from({ length: 9 }, (_, i) => ({ index: i + 1, film_in_s: 4 * i, film_out_s: 4 * (i + 1), ...(own ? { movie_in_s: 4 * i + 1, movie_out_s: 4 * i + 5 } : {}), ...(learned?.what ? { what: learned.what(q.get('version'), i + 1) } : {}) }));
      return json({ project: PROJECT, version: q.get('version'), shots, preview: own ? { id: 'v1', status: 'ready', url: '/media/fixture/c1.mp4' } : null });
    }
    if (p === '/api/board/preview') {
      pieces.push(JSON.parse(body));
      return json({ id: `v${pieces.length + 1}`, status: pieceFails ? 'failed' : 'pending' }, 202);
    }
    if (/^\/api\/board\/preview\/v\d+$/.test(p)) return json({ id: p.split('/').at(-1), status: 'ready', url: '/media/fixture/c1.mp4' });
    if (p === '/api/board/media') {
      if (!needProject()) return;
      const part = mediaPart(q, PROJECT, data.clips);
      if (part) return json(part);
      const kind = q.get('kind');
      const rows = data.clips.filter((c) => !kind || c.type === kind);
      const limit = Math.min(1000, Number(q.get('limit') ?? 200));
      const offset = Number(q.get('offset') ?? 0);
      return json({ project: PROJECT, sources: 'files', total: rows.length, matching: rows.length, offset, limit, filters: {}, facets: {}, assets: rows.slice(offset, offset + limit) });
    }
    // What else the page reads, with nothing in it.
    if (SETTINGS.has(p)) return json(p === '/api/board/state' ? { projects: [{ id: PROJECT, title: 'A made-up trip', settings: {}, assets: { video: data.clips.length } }], jobs: { by_kind: {} } } : p === '/api/board/chats' ? { chats: [], everywhere: [] } : {});
    const presence = { project: PROJECT, vision_faces_enabled: false, film: { people: [], objects: [], places: [] }, unused: { people: [], objects: [], places: [] } };
    if (p === '/api/board/presence') return json(presence);
    if (p === '/api/board/story/happenings') return json({ project: PROJECT, happenings: [], looked: 0, total: 0, looking: 0 });
    if (p === '/api/board/breakdown') return json(breakdownPart(q, PROJECT, { presence }));
    if (p === '/api/board/search') return json({ project: PROJECT, assets: 0, moments: 0, groups: [] });
    if (p === '/api/board/footage') return json({ project: PROJECT, asked: {}, matches: [] });
    if (/^\/api\/board\/asset\/a[0-9a-f]{16}\/record$/.test(p)) return json({ project: PROJECT, observations: [], film: null });
    if (p === '/api/board/stills') {
      const { stills = [] } = JSON.parse(body || '{}');
      if (stills.length > 24) return json({ error: 'too many' }, 400);
      stillBatches.push(stills.length);
      if (slow) await new Promise((r) => setTimeout(r, slow));
      return json({ stills: stills.map((x) => {
        const c = byId.get(x?.of?.asset);
        if (!c) return { status: 'none', why: 'not in cut0' };
        if (typeof x.of.in !== 'number' || typeof x.of.out !== 'number' || !(x.of.out > x.of.in) || x.of.in >= c.duration || x.of.out > c.duration + 2 / 30 + 0.001) {
          refusedStills.push(JSON.stringify(x.of));
          return { id: null, status: 'refused', field: 'of', fix: 'in and out are seconds from the start, as numbers, with out after in.' };
        }
        if (c.type !== 'video') return { status: 'none', why: 'no picture' };
        const k = JSON.stringify(x);
        asked.set(k, (asked.get(k) ?? 0) + 1);
        if (asked.get(k) <= late) return { status: 'pending' };
        return { status: 'ready', url: `/media/still/${pictureOf(c)}` };
      }) });
    }
    if (real && (p.startsWith('/api/board/rules') || p.startsWith('/api/owner/'))) {
      if (p === '/api/owner/begin') acts.push(...JSON.parse(body).ops);
      const r = await request(`http://127.0.0.1:${real.port}${p}${url.search}`, { method: req.method, headers: boardHeaders(real), ...(req.method === 'POST' ? { body: JSON.parse(body || '{}') } : {}) });
      if (r.status >= 400) refused.push(`${r.status} ${p} ${r.text.slice(0, 200)}`);
      res.writeHead(r.status, { 'content-type': 'application/json' });
      return res.end(r.text);
    }
    if (p === '/api/owner/begin' || p === '/api/owner/finish') {
      const { ops = [] } = JSON.parse(body || '{}');
      acts.push(...ops);
      if (p === '/api/owner/begin') for (const o of ops) if (o.op === 'learned_did') learned.entries.find((e) => e.id === o.entry).you.push({ did: o.did, at: new Date().toISOString(), right: o.right, where: { version: { id: o.version, label: learned.label(o.version) }, shot: o.shot ?? null, film: null } });
      if (p === '/api/owner/begin') for (const o of ops) if (o.op === 'marks_keep') for (const m of learned.marks.lists.find((l) => l.way === o.way).moments) if (!o.moments || o.moments.includes(m.id)) m.kept = o.keep;
      if (p === '/api/owner/begin' && learned?.ruled) for (const o of ops) if (o.op === 'rule') learned.entries = learned.ruled(learned.entries);
      if (p === '/api/owner/begin') for (const o of ops) if (o.op === 'learned_drop') learned.entries = learned.entries.filter((e) => e.id !== o.entry);
      if (p === '/api/owner/begin') for (const o of ops) if (o.op === 'ask_agent') asks.push({ id: `k${asks.length + 1}`, time: new Date().toISOString(), status: 'open', text: o.text, lane: o.lane ?? null, scene: null, answers: [] });
      return json(p === '/api/owner/begin' ? { challenge: 'made-up', events: [] } : { ok: true, events: [] });
    }
    const pm = /^\/media\/asset\/([^/]+)\/poster$/.exec(p);
    if (pm && byId.has(pm[1])) {
      posterAsks.push(pm[1]);
      res.writeHead(200, { 'content-type': 'image/png' });
      return res.end(fs.readFileSync(path.join(media, pictureOf(byId.get(pm[1])))));
    }
    if (p.startsWith('/media/still/')) {
      const f = path.join(media, path.basename(p));
      if (fs.existsSync(f)) { res.writeHead(200, { 'content-type': 'image/png' }); return res.end(fs.readFileSync(f)); }
    }
    if (p.startsWith('/media/fixture/') && clipDir) {
      const f = path.join(clipDir, path.basename(p));
      if (fs.existsSync(f)) {
        // A part of the file when a part is asked, as a player asks to start inside a clip.
        const all = fs.readFileSync(f);
        const m = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range ?? '');
        if (!m) { res.writeHead(200, { 'content-type': 'video/mp4', 'content-length': all.length, 'accept-ranges': 'bytes' }); return res.end(all); }
        const a = Math.min(Number(m[1]), all.length - 1);
        const b = m[2] ? Math.min(Number(m[2]), all.length - 1) : all.length - 1;
        res.writeHead(206, { 'content-type': 'video/mp4', 'content-length': b - a + 1, 'content-range': `bytes ${a}-${b}/${all.length}`, 'accept-ranges': 'bytes' });
        return res.end(all.subarray(a, b + 1));
      }
    }
    if (req.method === 'GET') {
      const f = path.join(board, path.normalize(p).replace(/^\/+/, ''));
      if (f.startsWith(board) && fs.existsSync(f) && fs.statSync(f).isFile()) {
        res.writeHead(200, { 'content-type': TYPES[path.extname(f)] ?? 'application/octet-stream', 'cache-control': 'no-store' });
        return res.end(fs.readFileSync(f));
      }
    }
    const empty = emptyRead(p);
    if (empty) return json(empty);
    json({ error: 'not here' }, 404);
  });
  const port = await listen(server);
  return {
    url: `http://localhost:${port}/`, reads, acts, refused, refusedStills, stillBatches, asked, posterAsks, failed, asks, pieces, hold: (ms) => { held = ms; },
    close: () => new Promise((r) => { server.closeAllConnections?.(); server.close(() => { fs.rmSync(media, { recursive: true, force: true }); r(); }); }),
  };
}
