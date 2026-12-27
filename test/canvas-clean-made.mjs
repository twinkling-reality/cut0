import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
// Made-up films for the chapters (test/canvas-clean-*.test.mjs): n top-level parts, some with no
// still, versions and things waiting on the owner, and made-up procedural pictures. Nothing here is
// real footage, and nothing reaches a model or the network.
import http from 'node:http';
import { ROOT, tmpDir } from './helpers.mjs';
import { emptyRead } from './stand-in-empty.mjs';
import { paidBy } from '../src/run-cost.mjs';

// Calm procedural pictures, each a sky gradient over a horizon and a ground gradient under it.
const LOOKS = [
  [[92, 156, 230], [186, 220, 246], [28, 96, 150], [16, 60, 104], 0.55],
  [[120, 180, 236], [230, 236, 240], [222, 196, 150], [196, 160, 110], 0.6],
  [[246, 156, 96], [252, 214, 150], [44, 92, 60], [20, 52, 34], 0.5],
  [[150, 196, 240], [248, 226, 200], [70, 140, 160], [40, 96, 120], 0.58],
  [[236, 240, 244], [250, 250, 250], [214, 216, 210], [190, 194, 186], 0.62],
  [[60, 70, 110], [200, 150, 160], [36, 40, 60], [20, 22, 34], 0.52],
  [[170, 200, 226], [240, 228, 210], [120, 150, 110], [80, 110, 74], 0.56],
  [[210, 120, 90], [246, 200, 160], [90, 80, 120], [50, 44, 80], 0.5],
];
// The real mix of shapes of a film's stills, one per look. The film's own stills are 480 by 270
// files, most of them upright phone clips inside solid black bars, so: a plain 16 by 9; second, an
// upright (about 9 by 16) inside bars left and right, with a disc in its upper third; third, a 3 by 4
// inside bars; a plain 1 by 1, 9 by 16, 4 by 3 and a very wide 21 by 9; last, a very wide inside
// bars top and bottom. [file width, file height, inside width, inside height], the inside centred.
export const SHAPES = [[480, 270, 480, 270], [480, 270, 152, 270], [480, 270, 202, 270], [240, 240, 240, 240], [180, 320, 180, 320], [280, 210, 280, 210], [420, 180, 420, 180], [480, 270, 480, 206]];
export const INSIDE = SHAPES.map(([, , w, h]) => w / h);
export const BARRED = [1, 2, 7];
export const PICTURES = LOOKS.length;
function madePictures() {
  const dir = tmpDir('clean-stills');
  const crcT = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = (b) => { let c = 0xffffffff; for (const x of b) c = crcT[(c ^ x) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (type, data) => { const t = Buffer.from(type); const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const c = Buffer.alloc(4); c.writeUInt32BE(crc(Buffer.concat([t, data]))); return Buffer.concat([len, t, data, c]); };
  const mix = (a, b, t) => a.map((v, k) => Math.round(v + (b[k] - v) * t));
  LOOKS.forEach(([skyTop, skyLow, groundTop, groundLow, horizon], i) => {
    const [W, H, iw, ih] = SHAPES[i];
    const x0 = Math.round((W - iw) / 2);
    const y0 = Math.round((H - ih) / 2);
    const raw = Buffer.alloc((W * 3 + 1) * H);
    const hz = Math.round(ih * horizon);
    // A taller than wide inside has a plain dark disc in its upper third (a head), to judge the crop.
    const disc = ih > iw ? { x: x0 + iw / 2, y: y0 + ih / 6, r: iw / 6 } : null;
    for (let y = 0; y < H; y++) {
      const yy = y - y0;
      const c = yy < hz ? mix(skyTop, skyLow, Math.max(0, yy) / hz) : mix(groundTop, groundLow, (yy - hz) / (ih - hz));
      raw[y * (W * 3 + 1)] = 0;
      for (let x = 0; x < W; x++) {
        const o = y * (W * 3 + 1) + 1 + x * 3;
        const bar = x < x0 || x >= x0 + iw || yy < 0 || yy >= ih;
        const d = bar ? [0, 0, 0] : disc && Math.hypot(x - disc.x, y - disc.y) <= disc.r ? [40, 34, 44] : c;
        raw[o] = d[0]; raw[o + 1] = d[1]; raw[o + 2] = d[2];
      }
    }
    const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(W, 0); ihdr.writeUInt32BE(H, 4); ihdr[8] = 8; ihdr[9] = 2;
    fs.writeFileSync(path.join(dir, `clean-${i}.png`), Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]));
  });
  return dir;
}

const NAMES = ['The harbour', 'The drive in', 'The lake', 'The bus', 'The ridge', 'The market', 'The rain', 'The bridge', 'The night', 'The kiosk'];
const by = { lane: 'lane-story', role: 'story-editor', name: 'Story editor', mark: { shape: 1, colour: 0 } };
// A film of `n` top-level parts. `failed` parts play a cut but their still cannot be made; `planned`
// parts (the last ones, as the read gives them after the film) play nothing yet. Versions are spread
// over the parts until there are `versions`; `waiting` open questions on the first parts.
export function madeFilm({ n = 10, failed = [6, 7], planned = 2, versions = 12, waiting = 7 } = {}) {
  const children = [];
  let t = 0;
  const played = n - planned;
  for (let i = 0; i < n; i++) {
    const id = `p${i + 1}`;
    const plays = i < played;
    const d = plays ? 12 + ((i * 7) % 20) : 0;
    const preview = plays ? { request: { project: 'film', recipe: 'range', of: { asset: `a${String(i).padStart(16, '0')}`, in: '0', out: '8' } }, id: `pv-${id}`, status: failed.includes(i) ? 'failed' : 'ready', url: null } : null;
    children.push({ id, key: id, name: `${NAMES[i % NAMES.length]} ${Math.floor(i / NAMES.length) || ''}`.trim(), parent: 'film', depth: 1, film_in_s: t, film_out_s: t + d, duration_s: d,
      plays: { from: plays ? 'cut' : 'nothing' },
      cut: plays ? { pieces: [{ kind: 'final-cut', sequence: 'a27e6b1d0c9f8a33', run: 'r1', in_s: 0, out_s: d, in: { item: 'i0', offset_s: 0 }, out: { item: `i${d}`, offset_s: 0 } }], duration_s: d, made: 'split' } : null,
      choices: [], threads: [], working: [], suggested: [], children: [], notes: [], preview });
    t += d;
  }
  // Versions: one or two on each played part, round the film, until there are enough.
  for (let k = 0; k < versions; k++) {
    const p = children[k % Math.max(1, played)];
    let c = p.choices.find((x) => x.kind === 'versions');
    if (!c) { c = { id: `versions:${p.id}`, kind: 'versions', question: null, context: null, status: 'picked', ruling: null, options: [] }; p.choices.push(c); }
    const vid = `v-${p.id}-${c.options.length + 1}`;
    c.options.push({ id: vid, label: `Version ${c.options.length + 1}`, by, branch: vid, parent: null, side: { branch: vid }, duration_s: p.duration_s, steps: [], preview: null, reasons: { withheld: 'hidden until you pick' }, status: 'open' });
  }
  for (let k = 0; k < waiting; k++) {
    const p = children[k % n];
    p.choices.push({ id: `d-${k}`, kind: 'decision', choice: `d-${k}`, question: `Should shot ${k + 2} hold a beat longer before the cut?`, context: null, by, status: 'open', ruling: null, time: `2026-12-16T14:${String(10 + k).padStart(2, '0')}:00Z`,
      options: [{ id: `d-${k}-1`, label: 'Hold it', status: 'open' }, { id: `d-${k}-2`, label: 'Move on', status: 'open' }] });
  }
  return { project: 'film', film: { id: 'film', key: 'film', name: 'Film', parent: null, depth: 0, film_in_s: 0, film_out_s: t, duration_s: t, plays: { from: 'scenes' }, cut: null, choices: [], threads: [], working: [], suggested: [], notes: [], preview: null, children },
    threads: [], proposals: [], earlier: [], working: [], unplaced: [], line: null };
}

// The page answers every still asked with a made-up picture, picked by the asset's number.
export const STILLS = `(() => {
  const f = window.fetch;
  window.fetch = (u, o = {}) => {
    if (String(u).includes('/api/board/stills') && o.method === 'POST') {
      const asks = JSON.parse(o.body || '{}').stills ?? [];
      const pic = (x) => '/media/still/clean-' + (Number(String(x?.of?.asset ?? '0').replace(/^a0*/, '') || 0) % ${PICTURES}) + '.png';
      return Promise.resolve(new Response(JSON.stringify({ stills: asks.map((x) => ({ status: 'ready', url: pic(x) })) }), { status: 200, headers: { 'content-type': 'application/json' } }));
    }
    return f(u, o);
  };
})();`;

export async function serveClean(film) {
  return serveBoard({ story: () => film, answers: () => ({}), media: madePictures() });
}

// The page answers each still from a table (asset or branch: picture), and each preview asked for:
// waiting the first time, then made, as a made-up clip.
export const stillsFrom = (table) => `(() => {
  const table = ${JSON.stringify(table)};
  const asked = {};
  window.__previewAsks = [];
  const f = window.fetch;
  const ok = (body) => Promise.resolve(new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } }));
  window.fetch = (u, o = {}) => {
    if (String(u).includes('/api/board/stills') && o.method === 'POST') {
      const asks = JSON.parse(o.body || '{}').stills ?? [];
      return ok({ stills: asks.map((x) => { const k = x?.of?.asset ?? x?.of?.branch; return k in table ? { status: 'ready', url: '/media/still/clean-' + table[k] + '.png' } : { status: 'none', why: 'no picture' }; }) });
    }
    if (String(u).includes('/api/board/preview')) {
      const id = o.method === 'POST' ? 'pv-' + (JSON.parse(o.body || '{}').of?.branch ?? JSON.parse(o.body || '{}').of?.asset) : decodeURIComponent(String(u).split('/').pop());
      window.__previewAsks.push([o.method ?? 'GET', String(u), o.body ?? null]);
      asked[id] = (asked[id] ?? 0) + 1;
      return ok(asked[id] < 2 ? { status: 'waiting' } : { status: 'ready', url: '/media/fixture/clip.mp4' });
    }
    return f(u, o);
  };
})();`;

export async function serveReal(story, { title = 'A made-up trip', clip = null, answers = {}, refuse = null, settings = {} } = {}) {
  const dir = madePictures();
  if (clip) fs.copyFileSync(clip, path.join(dir, 'clip.mp4'));
  return serveBoard({ story: typeof story === 'function' ? story : () => story, answers: () => answers, media: dir, title, refuse, settings });
}

// A stand-in daemon for the board: the page's own files from src/board, a session for any code, the
// story read and stills from the made-up film, made-up clips and stills from `media`, the agents'
// reads from `answers`, and each owner act kept in `acts`.
const PROJECT = 'film';
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2', '.json': 'application/json', '.jpg': 'image/jpeg' };
// `refuse(ops)` answers an act with a refusal ({ status, line }) instead of taking it.
async function serveBoard({ story, answers, media = null, title = 'A made-up trip', refuse = null, settings = {} }) {
  const acts = [];
  const asked = [];
  const streams = new Set();
  // Signed in from the first code on, as the cookie keeps it.
  let signed = false;
  const board = path.join(ROOT, 'src', 'board');
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://x');
    const p = url.pathname;
    let body = '';
    for await (const c of req) body += c;
    const json = (o, status = 200) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(o)); };
    if (p === '/api/session') { signed = true; return json({ session: 'made-up' }); }
    if (p === '/api/session/status' && !answers()[p]) return json({ signed_in: signed });
    // The state read: the one film, and what a test adds to it (its posts, its queue).
    if (p === '/api/board/state') return json({ projects: [{ id: PROJECT, title, assets: { video: 6 }, settings }], queue: [], posts: [], ...(answers()[p] ?? {}) });
    if (p === '/api/board/story') return json(await story(url.searchParams.get('project')));
    if (p === '/api/board/stills') {
      const { stills = [] } = JSON.parse(body || '{}');
      // A range of an asset names its clip (a00000000000000c1 is c1); a branch, by its version's preview.
      const clips = new Map();
      const walk = (n) => { for (const c of n?.choices ?? []) for (const o of c.options ?? []) { const m = /(c\d)\.mp4/.exec(o?.preview?.url ?? ''); if (m) clips.set(o.branch ?? o.id, m[1]).set(o.id, m[1]); } (n?.children ?? []).forEach(walk); };
      walk(story().film);
      return json({ stills: stills.map((x) => { const clip = /c\d$/.exec(String(x?.of?.asset ?? ''))?.[0] ?? clips.get(x?.of?.branch); return media && clip ? { status: 'ready', url: `/media/still/${clip}.jpg` } : { status: 'none' }; }) });
    }
    // Made-up clips (the chapters' preview), whole, from the same folder.
    if (p.startsWith('/media/fixture/') && media) {
      const f = path.join(media, path.basename(p));
      if (fs.existsSync(f)) {
        // A piece of it where the page asks for one, as cut0 answers, so that a press can go to a place in it.
        const all = fs.readFileSync(f);
        const m = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range ?? '');
        if (!m) { res.writeHead(200, { 'content-type': 'video/mp4', 'content-length': all.length, 'accept-ranges': 'bytes' }); return res.end(all); }
        const [from, to] = [Number(m[1]), Math.min(all.length - 1, m[2] ? Number(m[2]) : all.length - 1)];
        res.writeHead(206, { 'content-type': 'video/mp4', 'content-length': to - from + 1, 'content-range': `bytes ${from}-${to}/${all.length}`, 'accept-ranges': 'bytes' });
        return res.end(all.subarray(from, to + 1));
      }
    }
    // A post's pictures: the made-up still its number names.
    if (/^\/media\/post\/p\d+\/\d+\/poster$/.test(p) && media) {
      const f = path.join(media, `clean-${[0, 2, 5, 7][Number(p.split('/')[4]) % 4]}.png`);
      if (fs.existsSync(f)) { res.writeHead(200, { 'content-type': 'image/png' }); return res.end(fs.readFileSync(f)); }
    }
    if (p.startsWith('/media/still/') && media) {
      const f = path.join(media, path.basename(p));
      if (fs.existsSync(f)) { res.writeHead(200, { 'content-type': 'image/jpeg' }); return res.end(fs.readFileSync(f)); }
    }
    if (p.startsWith('/api/board/preview')) return json({ status: 'none', line: 'made up' });
    // A read a test names 'fail' is refused (500), as a daemon that cannot read it.
    if (answers()[p] === 'fail') return json({ error: 'made up' }, 500);
    // One it names 'missing' is not there at all (404), as on a daemon older than the read.
    if (answers()[p] === 'missing') { asked.push(p); return json({ error: 'not found' }, 404); }
    // One that takes its time gives a promise.
    if (typeof answers()[p] === 'function') { const got = answers()[p](url.searchParams); return typeof got?.then === 'function' ? got.then((v) => json(v)) : json(got); }
    if (answers()[p]) return json(answers()[p]);
    if (p === '/api/owner/begin') { const { ops } = JSON.parse(body || '{}'); acts.push(...ops); const no = refuse?.(ops); if (no) return json({ error: 'refused', line: no.line }, no.status ?? 422); return json({ challenge: 'made-up', events: [] }); }
    if (p === '/api/owner/finish') return json({ ok: true, events: [] });
    // cut0's own runs: none unless a test answers them; a start is kept with the acts as { run: body }.
    if (p === '/api/board/runs') return json({ runs: [] });
    // What one may cost (runner.mjs costView), in the engine's own words.
    if (p === '/api/board/run-cost') return json({ project: 'film', can_start: true, paid: paidBy({ program: 'claude', limit_usd: 5 }), so_far: null });
    // What each lane does now (activity.mjs now), read only while the Agents view is open: none unless a test answers it.
    if (p === '/api/board/activity/now') return json({ time: new Date().toISOString(), jobs: [], lanes: [] });
    if (p === '/api/owner/run') { const b = JSON.parse(body || '{}'); acts.push({ run: b }); const no = refuse?.([{ op: 'run', ...b }]); if (no) return json({ error: 'refused', line: no.line }, no.status ?? 422); return json({ run: 'run-7', line: 'Started run-7 (made up).' }, 202); }
    // Stopping a run of cut0's own: kept with the acts as { stop: body }; refused as the test says.
    if (p === '/api/owner/run/stop') { const b = JSON.parse(body || '{}'); acts.push({ stop: b }); const no = refuse?.([{ op: 'run_stop', ...b }]); if (no) return json({ error: 'refused', line: no.line }, no.status ?? 409); return json({ run: b.run, status: 'stopped', line: `Stopped ${b.run}.` }); }
    // The owner's no to a page cut0 would listen to: kept with the acts as { listen_stop: body }.
    if (p === '/api/owner/listen/stop') { const b = JSON.parse(body || '{}'); acts.push({ listen_stop: b }); return json({ listen: b.listen, status: 'declined' }); }
    if (p === '/api/owner/stream') {
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store' });
      res.write('event: hello\ndata: {"line":"made up"}\n\n');
      // What waits, as the daemon says it when a page connects, when a test gives it.
      if (answers().waiting) res.write(`event: waiting\ndata: ${JSON.stringify(answers().waiting)}\n\n`);
      streams.add(res);
      req.on('close', () => streams.delete(res));
      return;
    }
    if (req.method === 'GET') {
      const f = path.join(board, p === '/' ? 'index.html' : path.normalize(p).replace(/^\/+/, ''));
      if (f.startsWith(board) && fs.existsSync(f) && fs.statSync(f).isFile()) {
        const data = fs.readFileSync(f);
        res.writeHead(200, { 'content-type': TYPES[path.extname(f)] ?? 'application/octet-stream', 'cache-control': 'no-store' });
        return res.end(data);
      }
    }
    const empty = emptyRead(p);
    if (empty) return json(empty);
    json({ error: 'not here' }, 404);
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const { port } = server.address();
  return {
    url: `http://localhost:${port}/`, acts,
    // One message on the live stream, to every page that reads it.
    asked,
    say: (event, data) => { for (const s of streams) s.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`); },
    close: () => new Promise((r) => { for (const s of streams) s.end(); server.closeAllConnections?.(); server.close(r); }),
  };
}

// The parts the film's row draws (model.js storyParts): those that play, or have a version, or have
// a plan or a scene change waiting at them; a part with none of those (a stored question only) is not.
export function drawnOf(story, runs = []) {
  const top = new Map();
  const walk = (n, t) => { top.set(n.id, t); for (const k of n.children ?? []) walk(k, t); };
  for (const c of story.film.children) walk(c, c.id);
  const waits = new Set([...(story.proposals ?? []).flatMap((p) => [p.scene, p.parent, ...(p.scenes ?? [])]), ...runs.filter((r) => r.needs === 'plan').map((r) => r.scene)].map((id) => top.get(id)).filter(Boolean));
  const versions = (c) => (c.choices ?? []).some((x) => (x.kind === 'versions' || (x.kind === 'run' && x.status === 'open')) && (x.options ?? []).length);
  return story.film.children.filter((c) => (c.plays?.from !== 'nothing' && Number(c.duration_s) > 0) || versions(c) || waits.has(c.id));
}

// Every line under a part's name painted whole: the boxes of its text (a Range over it) lie inside
// the line's own box and inside the band the film's layer shows (its clip-path inset). The faults.
export const COUNTS_PAINTED = String.raw`const out = [];
  for (const e of document.querySelectorAll('.chapter-count')) {
    if (getComputedStyle(e).display === 'none') continue;
    const box = e.getBoundingClientRect();
    let shown = { top: box.top, bottom: box.top + e.clientHeight, left: box.left, right: box.left + e.clientWidth };
    for (let p = e.parentElement; p && p !== document.documentElement; p = p.parentElement) {
      const cs = getComputedStyle(p);
      const m = /inset\(([\d.-]+)px [\d.-]+px ([\d.-]+)px/.exec(cs.clipPath || '');
      if (m) { const q = p.getBoundingClientRect(); shown = { ...shown, top: Math.max(shown.top, q.top + Number(m[1])), bottom: Math.min(shown.bottom, q.bottom - Number(m[2])) }; }
    }
    const r = document.createRange();
    r.selectNodeContents(e);
    for (const t of r.getClientRects()) if (t.width > 0 && (t.top < shown.top - 0.5 || t.bottom > shown.bottom + 0.5 || t.left < shown.left - 0.5 || t.right > shown.right + 0.5)) out.push(e.textContent + ': ' + Math.round(t.left) + ',' + Math.round(t.top) + ' ' + Math.round(t.width) + 'x' + Math.round(t.height) + ' outside ' + JSON.stringify(shown));
  }
  return out;`;
