#!/usr/bin/env node
// Repeatable offline synthetic real-size benchmark suite for cut0.
// Measures all 6 real-size dimensions using synthetic databases, synthetic Final Cut libraries,
// synthetic ffmpeg media, and test/fixtures/stub-agent.mjs (zero real footage, zero network calls,
// zero model calls, strictly 127.0.0.1):
//   1. startup    : 250,000-event authenticated checkpoint fast-path cold open, --verify-full,
//                   tampered-view repair, and tampered-chain refusal
//   2. fcp        : 1,000-media / 20-project / 300 s synthetic .fcpbundle (compound + multicam)
//                   copyLibrary, readLibrary, importFcp, /api/board/film, /api/board/stills,
//                   and /api/board/scene
//   3. reads      : 60-scene real-size reads across all hot board and agent endpoints (< 30 ms)
//   4. rulings    : 5,000 standing noes cold & warm broken() and relayed precedent guard latency
//   5. held_mute  : 64-range held proxy sound mute on stereo 48 kHz WAV + sample-level verification
//   6. unattended : 4-scene unattended batch E2E (2-version prerender, blind audition, transient
//                   529 backoff/retry, standing-no parking, mid-batch kill & restart recovery,
//                   keep-awake lifecycle, morning digest latency, chain & view integrity)
//
// Usage:
//   node scripts/bench-realsize.mjs [--json] [--quick] [--only <section,...>]
//                                   [--port <n>] [--dir <path>] [--keep]
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import { performance } from 'node:perf_hooks';
import { DatabaseSync } from 'node:sqlite';
import { execFile, execFileSync } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { openStore, DAEMON, OWNER, agentActor, extractorActor } from '../src/store.mjs';
import { startDaemon } from '../src/daemon.mjs';
import { copyLibrary, removeCopy } from '../src/fcp/copy.mjs';
import { readLibrary } from '../src/fcp/reader.mjs';
import { importFcp, recordsOf, sequenceAssetId, EXTRACTOR, TOOL } from '../src/fcp/connector.mjs';
import { UID } from '../src/fcp/plist.mjs';
import { createStory } from '../src/story.mjs';
import { createScenePlans } from '../src/scene-plan.mjs';
import { inspect, makeProxy, withHold } from '../src/media.mjs';
import { probeOf } from '../src/ingest.mjs';
import { layout } from '../src/fcpxml.mjs';

const execFileP = promisify(execFile);
const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.dirname(HERE);
const STUB = path.join(ROOT, 'test', 'fixtures', 'stub-agent.mjs');
const ALL_SECTIONS = ['startup', 'fcp', 'reads', 'rulings', 'held_mute', 'unattended', 'scale10k'];
const F25 = '1/25';

function usage() {
  return [
    'usage: node scripts/bench-realsize.mjs [--json] [--quick] [--only <section,...>] [--port <n>] [--dir <path>] [--keep]',
    `sections: ${ALL_SECTIONS.join(', ')}`,
  ].join('\n');
}

function parseArgs(argv) {
  const opts = { json: false, quick: false, keep: false, port: 0, dir: null, only: null, help: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--json') { opts.json = true; continue; }
    if (a === '--quick') { opts.quick = true; continue; }
    if (a === '--keep') { opts.keep = true; continue; }
    if (a === '--help' || a === '-h') { opts.help = true; continue; }
    if (a === '--port') {
      const v = argv[++i];
      if (v === undefined || !/^\d+$/.test(v)) return { error: `invalid --port: ${v ?? '(missing)'}` };
      const p = Number(v);
      if (!Number.isInteger(p) || p < 0 || p > 65535) return { error: `invalid --port: ${v}` };
      opts.port = p;
      continue;
    }
    if (a === '--dir') {
      const v = argv[++i];
      if (!v || v.startsWith('-')) return { error: 'missing value for --dir' };
      opts.dir = path.resolve(v);
      continue;
    }
    if (a === '--only') {
      const v = argv[++i];
      if (!v) return { error: 'missing value for --only' };
      const list = v.split(',').map((s) => s.trim()).filter(Boolean);
      if (!list.length) return { error: 'empty --only list' };
      const bad = list.find((s) => !ALL_SECTIONS.includes(s));
      if (bad) return { error: `unknown section: ${bad}` };
      opts.only = [...new Set(list)];
      continue;
    }
    return { error: `unknown option: ${a}` };
  }
  return { opts };
}

const r2 = (n) => Math.round(n * 100) / 100;
const r3 = (n) => Math.round(n * 1000) / 1000;
const r5 = (n) => Math.round(n * 100000) / 100000;
const median = (xs) => {
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
const percentile = (xs, p) => {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b);
  const idx = Math.min(s.length - 1, Math.max(0, Math.ceil((p / 100) * s.length) - 1));
  return s[idx];
};
const mb = (bytes) => r2(bytes / (1024 * 1024));
const atFrame = (n, frame) => {
  const [a, b] = frame.split('/');
  return `${n * Number(a)}/${b}s`;
};
const makeAssetId = (tag, n) => `a${crypto.createHash('sha256').update(`${tag}-${n}`).digest('hex').slice(0, 16)}`;
const ff = (args, opts = {}) => execFileP('ffmpeg', ['-nostdin', '-hide_banner', '-loglevel', 'error', '-y', ...args], { maxBuffer: 1 << 27, ...opts });

function dropTriggers(db) {
  for (const t of db.prepare("SELECT name FROM sqlite_master WHERE type = 'trigger'").all()) {
    db.exec(`DROP TRIGGER ${t.name}`);
  }
}

function makeLoudnessSeries(durationS, lufsVal, step = 0.05) {
  const count = Math.max(1, Math.floor((durationS - 0.4) / step) + 1);
  return {
    t0: 0.4,
    step,
    values: Array.from({ length: count }, (_, i) => Number((lufsVal + ((i % 7) - 3) * 0.2).toFixed(2))),
    unit: 'LUFS',
  };
}

function httpRequest(url, { method = 'GET', headers = {}, body, agent } = {}) {
  const u = new URL(url);
  const data = body === undefined ? undefined : Buffer.from(JSON.stringify(body));
  const h = { ...headers };
  if (data !== undefined && !Object.keys(h).some((k) => k.toLowerCase() === 'content-type')) h['content-type'] = 'application/json';
  if (data !== undefined) h['content-length'] = String(data.length);
  return new Promise((resolve, reject) => {
    const req = http.request({ host: u.hostname, port: u.port, path: u.pathname + u.search, method, headers: h, agent }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        const buf = Buffer.concat(chunks);
        const text = buf.toString('utf8');
        let json = null;
        try { json = JSON.parse(text); } catch { /* non-JSON */ }
        resolve({ status: res.statusCode, headers: res.headers, body: buf, text, json });
      });
    });
    req.on('error', reject);
    if (data !== undefined) req.write(data);
    req.end();
  });
}

const boardHeaders = (d) => ({
  host: `localhost:${d.port}`,
  origin: d.origin,
  'sec-fetch-site': 'same-origin',
  'sec-fetch-mode': 'cors',
  'user-agent': 'cut0-bench',
  'x-cut0-session': d.ownerSession,
});
const bearer = (tok) => ({ authorization: `Bearer ${tok}` });
const boardGet = (d, p, agent) => httpRequest(`http://127.0.0.1:${d.port}${p}`, { headers: boardHeaders(d), agent });
const boardPost = (d, p, body, agent) => httpRequest(`http://127.0.0.1:${d.port}${p}`, { method: 'POST', body, headers: boardHeaders(d), agent });
async function ownerPost(d, op, body, agent) {
  const headers = boardHeaders(d);
  const begin = await httpRequest(`http://127.0.0.1:${d.port}/api/owner/begin`, { method: 'POST', body: { ops: [{ ...body, op }] }, headers, agent });
  if (begin.status !== 200) return begin;
  return httpRequest(`http://127.0.0.1:${d.port}/api/owner/finish`, {
    method: 'POST',
    body: { challenge: begin.json.challenge, events: begin.json.events },
    headers,
    agent,
  });
}
const toolPost = (d, tok, name, args, agent) => httpRequest(`${d.api}/api/tools/${name}`, { method: 'POST', body: args, headers: bearer(tok), agent });
async function mintToken(d, lane, scopes, agent) {
  const r = await httpRequest(`${d.api}/api/tokens`, {
    method: 'POST',
    body: { lane, ...(scopes ? { scopes } : {}) },
    headers: bearer(d.leadToken),
    agent,
  });
  if (r.status !== 201) throw new Error(`mint ${lane}: ${r.status} ${r.text}`);
  return r.json.token;
}
async function waitFor(fn, { timeoutMs = 60000, everyMs = 50 } = {}) {
  const t0 = Date.now();
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() - t0 > timeoutMs) throw new Error(`waitFor timed out after ${timeoutMs} ms`);
    await new Promise((r) => setTimeout(r, everyMs));
  }
}

// ---------- Binary plist & NSKeyedArchiver builder (supports up to 65,535 objects) ----------

class Real { constructor(v) { this.v = v; } }
class PDate { constructor(sec) { this.sec = sec; } }

function bplistLen(marker, n) {
  if (n < 15) return Buffer.from([marker | n]);
  if (n < 256) return Buffer.from([marker | 0x0f, 0x10, n]);
  const b = Buffer.alloc(4);
  b[0] = marker | 0x0f;
  b[1] = 0x11;
  b.writeUInt16BE(n, 2);
  return b;
}

function encodeRefs(refs, refSize) {
  const b = Buffer.alloc(refs.length * refSize);
  for (let i = 0; i < refs.length; i++) {
    if (refSize === 1) b.writeUInt8(refs[i], i);
    else b.writeUInt16BE(refs[i], i * 2);
  }
  return b;
}

function bplist(top) {
  const nodes = [];
  const add = (v) => {
    const idx = nodes.length;
    nodes.push(null);
    if (v === null) nodes[idx] = { kind: 'raw', buf: Buffer.from([0x00]) };
    else if (v === false) nodes[idx] = { kind: 'raw', buf: Buffer.from([0x08]) };
    else if (v === true) nodes[idx] = { kind: 'raw', buf: Buffer.from([0x09]) };
    else if (typeof v === 'number' && !Number.isInteger(v)) {
      const b = Buffer.alloc(9); b[0] = 0x23; b.writeDoubleBE(v, 1);
      nodes[idx] = { kind: 'raw', buf: b };
    } else if (typeof v === 'number' || typeof v === 'bigint') {
      const n = BigInt(v);
      let b;
      if (n >= 0n && n < 256n) b = Buffer.from([0x10, Number(n)]);
      else if (n >= 0n && n < 65536n) { b = Buffer.alloc(3); b[0] = 0x11; b.writeUInt16BE(Number(n), 1); }
      else if (n >= 0n && n < 2n ** 32n) { b = Buffer.alloc(5); b[0] = 0x12; b.writeUInt32BE(Number(n), 1); }
      else { b = Buffer.alloc(9); b[0] = 0x13; b.writeBigInt64BE(n, 1); }
      nodes[idx] = { kind: 'raw', buf: b };
    } else if (v instanceof Real) {
      const b = Buffer.alloc(9); b[0] = 0x23; b.writeDoubleBE(v.v, 1);
      nodes[idx] = { kind: 'raw', buf: b };
    } else if (v instanceof PDate) {
      const b = Buffer.alloc(9); b[0] = 0x33; b.writeDoubleBE(v.sec, 1);
      nodes[idx] = { kind: 'raw', buf: b };
    } else if (typeof v === 'string') {
      const ascii = /^[\x00-\x7f]*$/.test(v);
      const body = ascii ? Buffer.from(v, 'latin1') : Buffer.from(v, 'utf16le').swap16();
      nodes[idx] = { kind: 'raw', buf: Buffer.concat([bplistLen(ascii ? 0x50 : 0x60, ascii ? body.length : body.length / 2), body]) };
    } else if (v instanceof Uint8Array) {
      nodes[idx] = { kind: 'raw', buf: Buffer.concat([bplistLen(0x40, v.length), Buffer.from(v)]) };
    } else if (v instanceof UID) {
      const b = v.data < 256 ? Buffer.from([0x80, v.data]) : Buffer.from([0x81, (v.data >> 8) & 0xff, v.data & 0xff]);
      nodes[idx] = { kind: 'raw', buf: b };
    } else if (Array.isArray(v)) {
      nodes[idx] = { kind: 'array', refs: v.map(add) };
    } else {
      const entries = v instanceof Map ? [...v] : Object.entries(v);
      nodes[idx] = { kind: 'dict', keys: entries.map(([k]) => add(k)), vals: entries.map(([, x]) => add(x)) };
    }
    return idx;
  };
  add(top);
  if (nodes.length > 65535) throw new Error('bplist helper supports at most 65535 objects');
  const refSize = nodes.length < 256 ? 1 : 2;
  const objs = nodes.map((n) => {
    if (n.kind === 'raw') return n.buf;
    if (n.kind === 'array') return Buffer.concat([bplistLen(0xa0, n.refs.length), encodeRefs(n.refs, refSize)]);
    return Buffer.concat([bplistLen(0xd0, n.keys.length), encodeRefs([...n.keys, ...n.vals], refSize)]);
  });
  const head = Buffer.from('bplist00', 'latin1');
  const offsets = [];
  let pos = head.length;
  for (const o of objs) { offsets.push(pos); pos += o.length; }
  const offSize = pos < 256 ? 1 : pos < 65536 ? 2 : 4;
  const table = Buffer.alloc(objs.length * offSize);
  for (let i = 0; i < offsets.length; i++) {
    if (offSize === 1) table.writeUInt8(offsets[i], i);
    else if (offSize === 2) table.writeUInt16BE(offsets[i], i * 2);
    else table.writeUInt32BE(offsets[i], i * 4);
  }
  const trailer = Buffer.alloc(32);
  trailer[6] = offSize;
  trailer[7] = refSize;
  trailer.writeBigUInt64BE(BigInt(objs.length), 8);
  trailer.writeBigUInt64BE(0n, 16);
  trailer.writeBigUInt64BE(BigInt(pos), 24);
  return Buffer.concat([head, ...objs, table, trailer]);
}

function keyedArchive(dict) {
  const objects = ['$null'];
  const ref = (o) => { objects.push(o); return new UID(objects.length - 1); };
  const classRef = (name, chain) => ref(new Map([['$classname', name], ['$classes', chain]]));
  const enc = (v) => {
    if (Array.isArray(v)) {
      const m = new Map([['NS.objects', []]]);
      const u = ref(m);
      m.set('NS.objects', v.map(enc));
      m.set('$class', classRef('NSArray', ['NSArray', 'NSObject']));
      return u;
    }
    if (v instanceof PDate || v instanceof Real || v instanceof Uint8Array) return ref(v);
    if (v instanceof Map || (v && typeof v === 'object')) {
      const entries = v instanceof Map ? [...v] : Object.entries(v);
      const m = new Map();
      const u = ref(m);
      m.set('NS.keys', entries.map(([k]) => enc(k)));
      m.set('NS.objects', entries.map(([, x]) => enc(x)));
      m.set('$class', classRef('NSDictionary', ['NSDictionary', 'NSObject']));
      return u;
    }
    if (v === null) return new UID(0);
    return ref(v);
  };
  const root = enc(dict);
  return bplist(new Map([
    ['$version', 100000],
    ['$archiver', 'NSKeyedArchiver'],
    ['$top', new Map([['root', root]])],
    ['$objects', objects],
  ]));
}

const xmlPlist = (body) => `<?xml version="1.0" encoding="UTF-8"?>\n<plist version="1.0">${body}</plist>\n`;
const makeUuid = () => crypto.randomUUID().toUpperCase();

class ObjectDb {
  constructor() { this.rows = []; this.blobs = []; this.kids = []; }
  obj(type, meta = {}, ident = makeUuid()) {
    const pk = this.rows.length + 1;
    const md = this.blobs.push(keyedArchive(meta));
    this.rows.push([pk, type, null, ident, md]);
    return pk;
  }
  ident(pk) { return this.rows[pk - 1][3]; }
  rel(parent, name, targets) {
    const pk = this.rows.length + 1;
    const md = this.blobs.push(keyedArchive({ $order: targets.map((t) => this.ident(t)) }));
    this.rows.push([pk, 'NSArray', name, makeUuid(), md]);
    this.kids.push([parent, pk], ...targets.map((t) => [pk, t]));
    return pk;
  }
  write(file) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const db = new DatabaseSync(file);
    db.exec(`CREATE TABLE ZCOLLECTION (Z_PK INTEGER PRIMARY KEY, ZTYPE TEXT, ZNAME TEXT, ZIDENTIFIER TEXT, ZMETADATA INTEGER);
      CREATE TABLE ZCOLLECTIONMD (Z_PK INTEGER PRIMARY KEY, ZDICTIONARYDATA BLOB);
      CREATE TABLE Z_3CHILDCOLLECTIONS (Z_3PARENTCOLLECTIONS INTEGER, Z_3CHILDCOLLECTIONS INTEGER);
      CREATE TABLE Z_METADATA (Z_VERSION INTEGER, Z_UUID TEXT);
      CREATE TABLE ZCATALOGROOTMD (Z_PK INTEGER PRIMARY KEY, ZDICTIONARYDATA BLOB);`);
    db.exec('BEGIN');
    const row = db.prepare('INSERT INTO ZCOLLECTION VALUES (?, ?, ?, ?, ?)');
    for (const r of this.rows) row.run(...r);
    const blob = db.prepare('INSERT INTO ZCOLLECTIONMD VALUES (?, ?)');
    this.blobs.forEach((b, i) => blob.run(i + 1, b));
    const kid = db.prepare('INSERT INTO Z_3CHILDCOLLECTIONS VALUES (?, ?)');
    for (const k of this.kids) kid.run(...k);
    db.prepare('INSERT INTO Z_METADATA VALUES (1, ?)').run(makeUuid());
    db.prepare('INSERT INTO ZCATALOGROOTMD VALUES (1, ?)').run(keyedArchive({ $catalogClientVersion: '13.0' }));
    db.exec('COMMIT');
    db.close();
  }
}

// ---------- Shared Real-Size DB Seeder (Sections 1, 3, 4) ----------

function seedRealSizeDb(root, { quick }) {
  const dataDir = path.join(root, 'data');
  const keyDir = path.join(root, 'keys');
  fs.mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  fs.mkdirSync(keyDir, { recursive: true, mode: 0o700 });

  const PROJECT = 'realfilm';
  const OTHER = 'other-film';
  const cfg = quick
    ? { targetEvents: 3000, mediaTotal: 40, videoCount: 34, stillCount: 3, loudCount: 16, sectionLengths: [60, 55], leafPerSection: 5, branchPairs: 6, decisions: 4, posts: 10, claims: 40, standingNoes: 200 }
    : { targetEvents: 250000, mediaTotal: 1000, videoCount: 970, stillCount: 20, loudCount: 120, sectionLengths: [60, 60, 60, 60, 60], leafPerSection: 12, branchPairs: 20, decisions: 10, posts: 40, claims: 200, standingNoes: 5000 };

  const t0 = performance.now();
  const key = crypto.randomBytes(32);
  fs.writeFileSync(path.join(keyDir, 'log.key'), `${key.toString('hex')}\n`, { mode: 0o600 });
  const dbFile = path.join(dataDir, 'cut0.db');
  let lastHead = { id: 0, hash: '0'.repeat(64) };
  const store = openStore(dbFile, { key, onHead: (h) => { lastHead = h; } });
  createStory({ store, previews: null });
  createScenePlans({ store });

  const probeActor = extractorActor('probe', 'ffprobe', '7.1');
  const laneA = agentActor('lane-edit', { tool: 'test-model', version: '1' });
  const laneB = agentActor('lane-sound', { tool: 'test-model', version: '1' });
  const fcpEnv = extractorActor(EXTRACTOR, TOOL, `${TOOL} bench`);
  const loudEnv = extractorActor('loudness', 'ffmpeg', '7.1');
  const musicEnv = extractorActor('music', 'cut0-music', '1.0');
  const motionEnv = extractorActor('motion', 'ffmpeg', '7.1');

  const ownerOp = (op) => {
    const b = store.ownerBegin([op]);
    return store.ownerFinish({ challenge: b.challenge, events: b.events })[0];
  };

  store.createProject(DAEMON, { id: PROJECT, title: 'Real Size Feature Cut' });
  store.createProject(DAEMON, { id: OTHER, title: 'Private Other Film' });
  store.joinRole({ role: 'Editor', lane: 'lane-edit', source: 'mint', title: 'Main cut', project: PROJECT });
  store.joinRole({ role: 'Sound', lane: 'lane-sound', source: 'mint', title: 'Music pass', project: PROJECT });

  const videoIds = [];
  const songIds = [];
  store.atomic(() => {
    for (let i = 0; i < cfg.mediaTotal; i++) {
      const id = makeAssetId('real-asset', i);
      const isStill = i >= cfg.videoCount && i < cfg.videoCount + cfg.stillCount;
      const isSong = i >= cfg.videoCount + cfg.stillCount;
      const type = isSong ? 'audio' : isStill ? 'image' : 'video';
      const duration = isSong ? 180 : isStill ? null : 20;
      if (type === 'video') videoIds.push(id);
      if (isSong) songIds.push(id);
      store.recordAsset(probeActor, PROJECT, {
        id,
        path: `/synthetic/real/clip_${String(i).padStart(4, '0')}.${isSong ? 'wav' : isStill ? 'jpg' : 'mov'}`,
        type,
        probe: {
          type,
          ...(duration !== null ? { duration, duration_exact: String(duration) } : {}),
          ...(type === 'video' ? { rate: '25', fps: 25, width: 1920, height: 1080 } : {}),
          ...(type === 'image' ? { width: 1920, height: 1080 } : {}),
          ...(type !== 'image' ? { sound: { codec: 'aac', channels: 2, rate: 48000 } } : {}),
        },
      });
    }
  });

  store.atomic(() => {
    for (let i = 0; i < cfg.loudCount; i++) {
      const id = videoIds[i];
      const run = store.startRun(loudEnv, PROJECT, { asset: id, params: { block_s: 0.05, window_s: 0.4 } });
      store.observe(run, [{ name: 'loudness.momentary', about: { asset: id }, value: makeLoudnessSeries(20, -20 + (i % 5) * 3) }]);
    }
    for (let i = 0; i < songIds.length; i++) {
      const sid = songIds[i];
      const run = store.startRun(musicEnv, PROJECT, { asset: sid, params: { muted: [], held: [] } });
      const beats = Array.from({ length: 360 }, (_, k) => Number((k * 0.5).toFixed(3)));
      const downbeats = beats.filter((_, k) => k % 4 === 0);
      store.observe(run, [
        { name: 'music.beats', about: { asset: sid }, value: { beats, downbeats, meter: 4, unit: 's' } },
        { name: 'music.section', about: { asset: sid, in: '0', out: '60' }, value: { label: 'intro' } },
        { name: 'music.section', about: { asset: sid, in: '60', out: '120' }, value: { label: 'build' } },
        { name: 'music.section', about: { asset: sid, in: '120', out: '180' }, value: { label: 'outro' } },
        { name: 'music.mark', about: { asset: sid, in: '59', out: '60' }, value: { kind: 'stop' } },
      ]);
    }
  });

  const fcpAssets = [];
  const filesMap = {};
  const usedVidCount = Math.min(120, videoIds.length);
  for (let i = 0; i < usedVidCount; i++) {
    const uid = `U-V${i}`;
    fcpAssets.push({ uid, startR: '0s', durationR: '20s', uttype: 'public.mpeg-4', fps: 25, video: true, audio: true, ref: `v${i}.mov` });
    filesMap[uid] = { content_id: videoIds[i] };
  }
  for (let i = 0; i < songIds.length; i++) {
    const uid = `U-S${i}`;
    fcpAssets.push({ uid, startR: '0s', durationR: '180s', uttype: 'public.wav', audio: true, audioRate: 48000, ref: `s${i}.wav` });
    filesMap[uid] = { content_id: songIds[i] };
  }

  const fcpProjects = [];
  const chosenSeqIds = [];
  for (let s = 0; s < cfg.sectionLengths.length; s++) {
    const secLen = cfg.sectionLengths[s];
    for (let v = 0; v < 4; v++) {
      const pid = `P-SEC${s}-V${v}`;
      const frames = secLen * 25;
      const timeline = [];
      let f = 0;
      let idx = 0;
      while (f < frames) {
        const dur = Math.min(50, frames - f);
        const vidIdx = (s * 18 + idx + v) % usedVidCount;
        const item = {
          kind: 'clip', id: `s${s}v${v}c${idx}`, lane: 0,
          startR: atFrame(f, F25), durationR: atFrame(dur, F25),
          sourceStartR: `${(idx % 5) * 2}s`, assetUIDs: [`U-V${vidIdx}`],
        };
        if (idx === 0) {
          item.connected = [{
            kind: 'clip', id: `s${s}v${v}song`, lane: -1,
            startR: atFrame(0, F25), durationR: atFrame(frames, F25),
            sourceStartR: `${(s * 20) % 100}s`, assetUIDs: [`U-S${s % songIds.length}`],
          }];
        }
        timeline.push(item);
        f += dur;
        idx++;
      }
      fcpProjects.push({
        id: pid, name: `Section ${s + 1} v${v + 1}`, event: `0${s + 1} Section ${s + 1}`,
        durationR: atFrame(frames, F25), duration: secLen, frameDuration: `${F25}s`, fps: 25,
        frameSize: [1920, 1080], modDate: `2026-01-0${v + 1}T10:00:00Z`, timeline,
        markers: [{ id: `mk-${s}-${v}`, kind: 'chapter', tR: atFrame(Math.floor(frames / 2), F25) }],
      });
      if (v === 3) chosenSeqIds.push(sequenceAssetId(pid));
    }
  }
  store.atomic(() => {
    const doc = { library: { libraryID: 'LIB-REAL' }, assets: fcpAssets, projects: fcpProjects };
    const { assets, items } = recordsOf(doc, { keepNames: true, files: filesMap });
    const run = store.startRun(fcpEnv, PROJECT, { params: { library: 'LIB-REAL', digest: 'd1', names: true } });
    for (const a of assets) store.recordAsset(fcpEnv, PROJECT, { id: a.id, path: a.path, reference: true, type: a.type, probe: a.probe });
    store.observe(run, items);
  });

  const filmEv = ownerOp({ op: 'film', project: PROJECT, sequences: chosenSeqIds });
  const sectionSceneIds = chosenSeqIds.map((_, i) => (i === 0 ? `sc${filmEv.id}` : `sc${filmEv.id}-${i + 1}`));
  const leafSceneIds = [];
  for (let s = 0; s < cfg.sectionLengths.length; s++) {
    const secLen = cfg.sectionLengths[s];
    const cuts = Array.from({ length: cfg.leafPerSection - 1 }, (_, k) => Math.round((secLen * (k + 1)) / cfg.leafPerSection));
    const divEv = ownerOp({ op: 'scene', project: PROJECT, action: 'divide', scene: sectionSceneIds[s], at_s: cuts });
    for (let k = 0; k < cfg.leafPerSection; k++) leafSceneIds.push(k === 0 ? `sc${divEv.id}` : `sc${divEv.id}-${k + 1}`);
  }

  ownerOp({ op: 'hold', asset: videoIds[0], project: PROJECT, hold: [[0, 2]] });
  const branchIds = [];
  store.atomic(() => {
    for (let i = 0; i < cfg.branchPairs; i++) {
      const sc = leafSceneIds[i % leafSceneIds.length];
      const bA = store.addBranch(laneA, PROJECT, {
        scene: sc, label: `Option A ${i}`, direction: 'Tighter', rationale: 'Hits beat',
        ranges: [{ asset: videoIds[(i + 1) % usedVidCount], in: 0, out: 3 }, { asset: videoIds[(i + 2) % usedVidCount], in: 1, out: 4 }],
      }).id;
      const bB = store.addBranch(laneB, PROJECT, {
        scene: sc, label: `Option B ${i}`, direction: 'Longer', rationale: 'Holds reaction',
        ranges: [{ asset: videoIds[(i + 2) % usedVidCount], in: 0, out: 3.5 }, { asset: videoIds[(i + 1) % usedVidCount], in: 0.5, out: 3.5 }],
      }).id;
      branchIds.push([bA, bB]);
      if (i < cfg.decisions) {
        store.addDecision(laneA, PROJECT, {
          choice: `scene.${i}.pacing`, scene: sc, question: `Pacing for scene ${i}?`, topics: ['pace'],
          options: [{ id: 'A', label: 'Tighter', branch: bA }, { id: 'B', label: 'Longer', branch: bB }],
        });
      }
    }
    for (let i = 0; i < cfg.posts; i++) {
      store.addPost(laneA, {
        project: PROJECT, kind: i < cfg.decisions ? 'decision' : 'preview', title: `Post ${i}`, body: `Notes ${i}`,
        key: `post-${i}`, made: { how: 'script', basis: 'judged' },
        ...(i < cfg.decisions ? { detail: { type: 'taste', question: `Pick ${i}?`, options: [{ id: 'A', label: 'A' }, { id: 'B', label: 'B' }], answer: 'pick' } } : {}),
      });
    }
    store.propose(laneA, PROJECT, Array.from({ length: cfg.claims }, (_, i) => ({
      subject: { asset: videoIds[(i + 1) % usedVidCount], in: 1, out: 3 }, predicate: 'shot.mood', value: `mood-${i % 10}`, confidence: 0.8,
    })));
  });

  const TOPICS = ['pace', 'song', 'cut', 'transition', 'colour', 'title', 'sound', 'opening'];
  let checkNoId = null;
  store.atomic(() => {
    store.addPrecedent(OWNER, PROJECT, {
      kind: 'rejection', scope: 'rule', scene: 'film', topics: ['pace'],
      text: 'SECRET_CLASS_P_RULE_NEVER_LEAK', words_kind: 'verbatim', class: 'P',
    });
    const cNo = store.addPrecedent(OWNER, PROJECT, {
      kind: 'rejection', scope: 'rule', scene: 'film', topics: ['cut'],
      text: 'No shots under 2 seconds on clip 1.', words_kind: 'verbatim',
    });
    checkNoId = cNo.id;
    for (let i = 2; i < cfg.standingNoes - 1; i++) {
      const scope = i % 10 === 0 ? 'rule' : i % 3 === 0 ? 'kind' : 'item';
      const sc = i % 5 === 0 ? 'film' : leafSceneIds[i % leafSceneIds.length];
      store.addPrecedent(OWNER, PROJECT, {
        kind: 'rejection', scope, ...(scope === 'kind' ? { kind_of: `style kind ${i % 40}` } : {}),
        scene: sc, topics: [TOPICS[i % TOPICS.length]],
        text: `Standing no #${i}: keep this clean.`, words_kind: 'verbatim',
      });
    }
  });

  const obsRun = store.startRun(motionEnv, PROJECT, { asset: videoIds[1], params: { mode: 'bench' } });
  const remaining = Math.max(0, cfg.targetEvents - store.head().id - 5);
  for (let done = 0; done < remaining; done += 5000) {
    const chunk = Math.min(5000, remaining - done);
    const items = [];
    for (let k = 0; k < chunk; k++) {
      const idx = done + k;
      items.push({
        name: 'motion.sample',
        about: { asset: videoIds[(idx % (videoIds.length - 1)) + 1], in: String(idx % 18), out: String((idx % 18) + 1) },
        value: { score: Number(((idx % 100) / 100).toFixed(2)), frame: idx },
      });
    }
    store.observe(obsRun, items);
  }

  const nowIso = new Date().toISOString();
  const insJob = store.db.prepare("INSERT INTO jobs (project, ref, kind, status, after, progress, attempts, data, created, ended, resource, tier, waiting) VALUES (?, ?, ?, 'done', '[]', 1, 1, '{}', ?, ?, 'cpu', 2, 0)");
  const assetRows = store.db.prepare('SELECT DISTINCT p.asset, a.type FROM asset_paths p JOIN assets a ON a.id = p.asset WHERE p.project = ?').all(PROJECT);
  store.atomic(() => {
    for (const r of assetRows) {
      if (r.type === 'video' || r.type === 'image') insJob.run(PROJECT, r.asset, 'prints', nowIso, nowIso);
      if (r.type === 'audio') insJob.run(PROJECT, r.asset, 'music', nowIso, nowIso);
    }
  });

  fs.writeFileSync(path.join(keyDir, 'head.json'), `${JSON.stringify({ id: lastHead.id, hash: lastHead.hash })}\n`, { mode: 0o600 });
  store.close();
  const seedMs = performance.now() - t0;

  return {
    dataDir, keyDir, dbFile, cpFile: path.join(keyDir, 'checkpoint.json'),
    project: PROJECT, other: OTHER, videoIds, chosenSeqIds, leafSceneIds, branchIds, checkNoId,
    expectedDurationS: cfg.sectionLengths.reduce((a, b) => a + b, 0),
    expectedProjects: cfg.sectionLengths.length * 4,
    expectedScenes: leafSceneIds.length,
    standingNoesTarget: cfg.standingNoes,
    seedMs,
  };
}

// ---------- Sections 1, 3, 4 Runner ----------

async function runCoreBench(workDir, { quick, port, wantStartup, wantReads, wantRulings }) {
  const root = path.join(workDir, 'realsize');
  const seeded = seedRealSizeDb(root, { quick });
  const binDir = path.join(workDir, 'bin');
  const baseOpts = {
    port, dataDir: seeded.dataDir, keyDir: seeded.keyDir, binDir,
    quiet: true, pollMs: 100, loadLimit: Infinity,
    fcpWatch: false, fcpBases: false, claudeCode: false, backup: false, readerMs: null,
  };

  // Init start: full verify + seed concepts + attach check & rejected-branch standing no + mint tokens -> clean stop writes checkpoint.json.
  let agentTok;
  let boundTok;
  let branchNoId;
  let totalEvents;
  const dInit = await startDaemon(baseOpts);
  const initAgent = new http.Agent({ keepAlive: true });
  try {
    agentTok = await mintToken(dInit, 'lane-bench', ['read'], initAgent);
    boundTok = dInit.store.mintToken(DAEMON, { lane: 'run-bound-check', scopes: ['read'], budget: { project: seeded.project } }).token;
    const chk = await ownerPost(dInit, 'check', {
      project: seeded.project, measure: 'shot.length', min: 2, asset: seeded.videoIds[1], precedent: seeded.checkNoId,
    }, initAgent);
    if (chk.status !== 201) throw new Error(`check op failed: ${chk.status} ${chk.text}`);
    const bRej = await ownerPost(dInit, 'precedent', {
      project: seeded.project, kind: 'rejection', branches: seeded.branchIds[0],
      rejected: [{ option: seeded.branchIds[0][1] }], text: 'Not option B.', words_kind: 'verbatim',
    }, initAgent);
    if (bRej.status !== 201) throw new Error(`branch rejection failed: ${bRej.status} ${bRej.text}`);
    branchNoId = bRej.json.ref;
    totalEvents = dInit.store.head().id;
  } finally {
    initAgent.destroy();
    await dInit.stop();
  }
  const dbBytes = fs.statSync(seeded.dbFile).size;

  const out = {};
  let fastPathRuns = [];
  let fastPathUsed = true;
  let dActive = null;

  if (wantStartup) {
    for (let i = 0; i < 3; i++) {
      const t0 = performance.now();
      const d = await startDaemon(baseOpts);
      const dt = performance.now() - t0;
      fastPathRuns.push(r2(dt));
      const okThis = d.store.fastPath === true && d.chain.ok === true && d.views.changed.length === 0;
      if (!okThis) fastPathUsed = false;
      if (i < 2 || !wantReads) {
        await d.stop();
      } else {
        dActive = d;
      }
    }
  } else if (wantReads) {
    dActive = await startDaemon(baseOpts);
  }

  if (wantReads && dActive) {
    const httpAgent = new http.Agent({ keepAlive: true });
    try {
      const timeRead = async (fn, validate) => {
        const tc0 = performance.now();
        const first = await fn();
        const coldMs = performance.now() - tc0;
        if (first.status !== 200) throw new Error(`read failed (${first.status}): ${first.text.slice(0, 200)}`);
        if (validate) validate(first);
        const warm = [];
        for (let i = 0; i < 5; i++) {
          const t0 = performance.now();
          const res = await fn();
          warm.push(r2(performance.now() - t0));
          if (res.status !== 200) throw new Error(`warm read failed (${res.status})`);
        }
        const med = r2(median(warm));
        return { cold_ms: r2(coldMs), warm_runs_ms: warm, warm_median_ms: med, under_30ms: med < 30 };
      };

      const paths = {};
      let storyDurationOk = false;
      let storyScenesOk = false;
      paths.story = await timeRead(
        () => boardGet(dActive, `/api/board/story?project=${seeded.project}`, httpAgent),
        (r) => {
          storyDurationOk = r.json?.film?.duration_s === seeded.expectedDurationS;
          const leaves = (r.json?.film?.children ?? []).reduce((n, c) => n + (c.children?.length ?? 0), 0);
          storyScenesOk = leaves === seeded.expectedScenes;
        },
      );
      paths.state = await timeRead(() => boardGet(dActive, '/api/board/state', httpAgent));
      paths.state_project = await timeRead(() => boardGet(dActive, `/api/board/state?project=${seeded.project}`, httpAgent));
      let filmProjectsOk = false;
      paths.film = await timeRead(
        () => boardGet(dActive, `/api/board/film?project=${seeded.project}`, httpAgent),
        (r) => { filmProjectsOk = r.json?.projects?.length === seeded.expectedProjects; },
      );
      paths.compare_branches = await timeRead(() =>
        boardGet(dActive, `/api/board/compare?project=${seeded.project}&a=${seeded.branchIds[0][0]}&b=${seeded.branchIds[0][1]}`, httpAgent));
      paths.compare_sequences = await timeRead(() =>
        boardGet(dActive, `/api/board/compare?project=${seeded.project}&a=${seeded.chosenSeqIds[0]}&b=${seeded.chosenSeqIds[1]}`, httpAgent));
      paths.continuity = await timeRead(() => boardGet(dActive, `/api/board/continuity?project=${seeded.project}`, httpAgent));
      paths.continuity_version = await timeRead(() =>
        boardGet(dActive, `/api/board/continuity?project=${seeded.project}&version=${seeded.branchIds[0][0]}`, httpAgent));
      paths.media = await timeRead(() => boardGet(dActive, `/api/board/media?project=${seeded.project}`, httpAgent));
      paths.moments = await timeRead(() => boardGet(dActive, `/api/board/moments?project=${seeded.project}&limit=50`, httpAgent));
      paths.resolve = await timeRead(() =>
        boardGet(dActive, `/api/board/resolve?project=${seeded.project}&sequence=${seeded.chosenSeqIds[0]}&t=1.0`, httpAgent));
      paths.find = await timeRead(() => boardGet(dActive, `/api/board/find?project=${seeded.project}&q=cut`, httpAgent));
      paths.references = await timeRead(() => boardGet(dActive, `/api/board/references?project=${seeded.project}`, httpAgent));
      paths.critic = await timeRead(() =>
        boardGet(dActive, `/api/board/critic?project=${seeded.project}&version=${seeded.branchIds[0][0]}`, httpAgent));
      paths.faces = await timeRead(() => boardGet(dActive, `/api/board/faces?project=${seeded.project}`, httpAgent));
      paths.explain = await timeRead(() => boardGet(dActive, `/api/board/explain?project=${seeded.project}`, httpAgent));
      paths.facts = await timeRead(() => boardGet(dActive, `/api/board/facts?project=${seeded.project}&limit=50`, httpAgent));
      paths.speech = await timeRead(() => boardGet(dActive, `/api/board/speech?project=${seeded.project}&limit=50`, httpAgent));
      paths.notes = await timeRead(() => boardGet(dActive, `/api/board/notes?project=${seeded.project}`, httpAgent));
      paths.presence = await timeRead(() => boardGet(dActive, `/api/board/presence?project=${seeded.project}`, httpAgent));

      let briefNoLeak = false;
      paths.brief = await timeRead(
        () => httpRequest(`${dActive.api}/api/tools/brief`, { method: 'POST', body: { project: seeded.project }, headers: bearer(agentTok), agent: httpAgent }),
        (r) => { briefNoLeak = !r.text.includes('SECRET_CLASS_P_RULE_NEVER_LEAK'); },
      );
      let mdBriefNoLeak = false;
      paths.md_brief = await timeRead(
        () => httpRequest(`${dActive.api}/api/read?uri=${encodeURIComponent(`cut0://md/${seeded.project}/brief`)}`, { headers: bearer(agentTok), agent: httpAgent }),
        (r) => { mdBriefNoLeak = !r.text.includes('SECRET_CLASS_P_RULE_NEVER_LEAK'); },
      );

      // Security checks: bound-token isolation and held-range continuity exclusion.
      const otherRes = await httpRequest(`${dActive.api}/api/tools/brief`, { method: 'POST', body: { project: seeded.other }, headers: bearer(boundTok), agent: httpAgent });
      const boundScopeProtected = otherRes.status === 403;
      const agentCont = await httpRequest(`${dActive.api}/api/read?uri=${encodeURIComponent(`cut0://continuity/${seeded.project}?limit=5000`)}`, { headers: bearer(boundTok), agent: httpAgent });
      const holdsProtected = agentCont.status === 200
        && !agentCont.json.findings.some((x) => x.check === 'duplicate_footage' && x.detail.asset === seeded.videoIds[0] && x.detail.overlap.in_s < 2);
      const classPProtected = briefNoLeak && mdBriefNoLeak;
      const allUnder30 = Object.values(paths).every((p) => p.under_30ms);

      out.reads = {
        events: totalEvents,
        scenes: seeded.expectedScenes,
        projects: seeded.expectedProjects,
        standing_noes: seeded.standingNoesTarget,
        paths,
        all_under_30ms: allUnder30,
        story_shape_ok: storyDurationOk && storyScenesOk && filmProjectsOk,
        class_p_protected: classPProtected,
        holds_protected: holdsProtected,
        bound_scope_protected: boundScopeProtected,
        ok: allUnder30 && storyDurationOk && storyScenesOk && filmProjectsOk && classPProtected && holdsProtected && boundScopeProtected,
      };
    } finally {
      httpAgent.destroy();
      await dActive.stop();
      dActive = null;
    }
  } else if (dActive) {
    await dActive.stop();
    dActive = null;
  }

  let verifyFullMs = 0;
  let verifyFullBypassed = false;
  let tamperedViewMs = 0;
  let tamperedViewRepaired = false;
  let postRepairMs = 0;
  let postRepairFastPath = false;
  let dForRulings = null;

  if (wantStartup) {
    // --verify-full cold open
    const tv0 = performance.now();
    const dVf = await startDaemon({ ...baseOpts, verifyFull: true });
    verifyFullMs = r2(performance.now() - tv0);
    verifyFullBypassed = dVf.store.fastPath === false && dVf.chain.ok === true && dVf.views.changed.length === 0;
    await dVf.stop();

    // Tampered-view recovery: mutate projects table directly in SQLite
    const tdb = new DatabaseSync(seeded.dbFile);
    tdb.prepare("UPDATE projects SET title = 'TAMPERED' WHERE id = ?").run(seeded.project);
    tdb.exec('PRAGMA wal_checkpoint(TRUNCATE)');
    tdb.close();

    const tr0 = performance.now();
    const dRep = await startDaemon(baseOpts);
    tamperedViewMs = r2(performance.now() - tr0);
    tamperedViewRepaired = dRep.store.fastPath === false
      && dRep.chain.ok === true
      && dRep.views.changed.includes('projects')
      && dRep.store.getProject(seeded.project)?.title === 'Real Size Feature Cut';
    await dRep.stop();

    // Next open after repair returns to fast path
    const tp0 = performance.now();
    const dPost = await startDaemon(baseOpts);
    postRepairMs = r2(performance.now() - tp0);
    postRepairFastPath = dPost.store.fastPath === true && dPost.chain.ok === true && dPost.views.changed.length === 0;
    if (wantRulings) dForRulings = dPost;
    else await dPost.stop();
  } else if (wantRulings) {
    dForRulings = await startDaemon(baseOpts);
  }

  if (wantRulings && dForRulings) {
    const httpAgent = new http.Agent({ keepAlive: true });
    try {
      const a1 = dForRulings.store.getAsset(seeded.videoIds[1]);
      const a2 = dForRulings.store.getAsset(seeded.videoIds[2]);
      const rejBranch = dForRulings.store.getBranch(seeded.branchIds[0][1]);
      const laidBreak = layout([{ asset: a1, in: '0', out: '1' }], '25');
      const laidPass = layout([{ asset: a2, in: '0', out: '3' }], '25');
      const laidBranch = layout(
        rejBranch.ranges.map((rg) => ({ asset: dForRulings.store.getAsset(rg.asset), in: String(rg.in), out: String(rg.out) })),
        '25',
      );

      const standingCount = dForRulings.store.db.prepare("SELECT count(*) AS n FROM precedents WHERE project = ? AND kind = 'rejection' AND status = 'standing'").get(seeded.project).n;

      // Cold broken() builds the standing-no index for the project.
      const tb0 = performance.now();
      const firstBroken = dForRulings.door.rulings.broken(seeded.project, laidBreak);
      const brokenColdMs = r3(performance.now() - tb0);
      const brokenDetected = firstBroken.some((x) => x.ruling === seeded.checkNoId);

      // Warm broken() hit (check) and turned-down branch hit and clean pass.
      const hitRuns = [];
      for (let i = 0; i < 10; i++) {
        const t0 = performance.now();
        const res = dForRulings.door.rulings.broken(seeded.project, laidBreak);
        hitRuns.push(r3(performance.now() - t0));
        if (!res.some((x) => x.ruling === seeded.checkNoId)) throw new Error('warm check broken() missed ruling');
      }
      const branchRuns = [];
      let branchHitOk = true;
      for (let i = 0; i < 10; i++) {
        const t0 = performance.now();
        const res = dForRulings.door.rulings.broken(seeded.project, laidBranch);
        branchRuns.push(r3(performance.now() - t0));
        if (!res.some((x) => x.ruling === branchNoId)) branchHitOk = false;
      }
      const passRuns = [];
      let passingClean = true;
      for (let i = 0; i < 10; i++) {
        const t0 = performance.now();
        const res = dForRulings.door.rulings.broken(seeded.project, laidPass);
        passRuns.push(r3(performance.now() - t0));
        if (res.length !== 0) passingClean = false;
      }

      // Cold & warm relayed precedent check latency through POST /api/tools/relay (relayGuard over all standing noes).
      const rc0 = performance.now();
      const relFirst = await toolPost(dForRulings, dForRulings.leadToken, 'relay', {
        project: seeded.project,
        precedent: { kind: 'note', text: 'Keep pacing steady across sections.', words_kind: 'verbatim' },
      }, httpAgent);
      const relayColdMs = r3(performance.now() - rc0);
      if (relFirst.status !== 201) throw new Error(`relay cold failed: ${relFirst.status} ${relFirst.text}`);

      const relayWarm = [];
      for (let i = 0; i < 5; i++) {
        const t0 = performance.now();
        const r = await toolPost(dForRulings, dForRulings.leadToken, 'relay', {
          project: seeded.project,
          precedent: { kind: 'note', text: `Relayed note #${i} for benchmark.`, words_kind: 'verbatim' },
        }, httpAgent);
        relayWarm.push(r3(performance.now() - t0));
        if (r.status !== 201) throw new Error(`relay warm ${i} failed: ${r.status} ${r.text}`);
      }

      // Attempt a forbidden relayed reversal of the owner's standing no -> must refuse 422 without poisoning cache.
      const rr0 = performance.now();
      const relRefuse = await toolPost(dForRulings, dForRulings.leadToken, 'relay', {
        project: seeded.project,
        precedent: { kind: 'reversal', supersedes: [seeded.checkNoId], text: 'Actually allow short shots.', words_kind: 'verbatim' },
      }, httpAgent);
      const relayRefusalMs = r3(performance.now() - rr0);
      const relayRefusalEnforced = relRefuse.status === 422;
      const cacheIntactAfterRefusal = dForRulings.door.rulings.broken(seeded.project, laidBreak).some((x) => x.ruling === seeded.checkNoId);

      out.rulings = {
        standing_noes: standingCount,
        broken_cold_ms: brokenColdMs,
        broken_warm_hit_median_ms: r3(median(hitRuns)),
        broken_warm_branch_median_ms: r3(median(branchRuns)),
        broken_warm_pass_median_ms: r3(median(passRuns)),
        relay_cold_ms: relayColdMs,
        relay_warm_median_ms: r3(median(relayWarm)),
        relay_refusal_ms: relayRefusalMs,
        broken_detected: brokenDetected && branchHitOk,
        passing_clean: passingClean,
        relay_refusal_enforced: relayRefusalEnforced,
        cache_intact_after_refusal: cacheIntactAfterRefusal,
        ok: brokenDetected && branchHitOk && passingClean && relayRefusalEnforced && cacheIntactAfterRefusal,
      };
    } finally {
      httpAgent.destroy();
      await dForRulings.stop();
      dForRulings = null;
    }
  }

  if (wantStartup) {
    // Tampered-chain refusal: modify 1 byte in middle event -> startup must refuse cleanly & remove checkpoint.json.
    const tamperId = Math.max(2, Math.floor(totalEvents / 2));
    const cdb = new DatabaseSync(seeded.dbFile);
    dropTriggers(cdb);
    cdb.prepare("UPDATE events SET payload = payload || ' ' WHERE id = ?").run(tamperId);
    cdb.exec('PRAGMA wal_checkpoint(TRUNCATE)');
    cdb.close();

    let tamperedChainRefused = false;
    const tc0 = performance.now();
    try {
      const dBad = await startDaemon(baseOpts);
      await dBad.stop();
    } catch (e) {
      tamperedChainRefused = /does not match its chain|changed outside the daemon/.test(String(e?.message ?? ''))
        && !fs.existsSync(seeded.cpFile);
    }
    const tamperedChainMs = r2(performance.now() - tc0);
    const fastMed = r2(median(fastPathRuns));
    const fastUnder250 = fastMed < 250;

    out.startup = {
      events: totalEvents,
      db_bytes: dbBytes,
      db_mb: r2(dbBytes / (1024 * 1024)),
      seed_ms: r2(seeded.seedMs),
      fast_path_runs_ms: fastPathRuns,
      fast_path_median_ms: fastMed,
      fast_path_used: fastPathUsed,
      fast_path_under_250ms: fastUnder250,
      verify_full_ms: verifyFullMs,
      verify_full_bypassed_fast_path: verifyFullBypassed,
      tampered_view_recovery_ms: tamperedViewMs,
      tampered_view_repaired: tamperedViewRepaired,
      post_repair_fast_path_ms: postRepairMs,
      post_repair_fast_path: postRepairFastPath,
      tampered_chain_event_id: tamperId,
      tampered_chain_refusal_ms: tamperedChainMs,
      tampered_chain_refused: tamperedChainRefused,
      ok: fastPathUsed && fastUnder250 && verifyFullBypassed && tamperedViewRepaired && postRepairFastPath && tamperedChainRefused,
    };
  }

  return out;
}

// ---------- Section 2: Synthetic Real-Size Final Cut Library ----------

async function runFcpBench(workDir, { quick, port }) {
  const root = path.join(workDir, 'fcp');
  const footageDir = path.join(root, 'footage');
  const bundleDir = path.join(root, 'SynthReal.fcpbundle');
  const copyScratch = path.join(root, 'copy-scratch');
  const dataDir = path.join(root, 'data');
  const keyDir = path.join(root, 'keys');
  const binDir = path.join(workDir, 'bin');
  fs.mkdirSync(footageDir, { recursive: true, mode: 0o700 });
  fs.mkdirSync(copyScratch, { recursive: true, mode: 0o700 });

  const cfg = quick
    ? { mediaTotal: 40, videoCount: 34, stillCount: 3, sectionLengths: [60, 55], clipVariants: 4 }
    : { mediaTotal: 1000, videoCount: 970, stillCount: 20, sectionLengths: [60, 60, 60, 60, 60], clipVariants: 6 };
  const expectedDurationS = cfg.sectionLengths.reduce((a, b) => a + b, 0);
  const projectCount = cfg.sectionLengths.length * 4;

  // Generate real synthetic H.264/AAC clips, still, and song in parallel.
  const COLORS = ['red', 'blue', 'green', 'yellow', 'cyan', 'magenta'];
  const TONES = [440, 550, 660, 770, 880, 990];
  const H264 = ['-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-movflags', '+faststart'];
  const clipFiles = [];
  const genTasks = [];
  for (let i = 0; i < cfg.clipVariants; i++) {
    const file = path.join(footageDir, `clip_${i}.mp4`);
    clipFiles.push(file);
    genTasks.push(ff([
      '-f', 'lavfi', '-i', `color=c=${COLORS[i]}:s=320x180:r=25:d=4`,
      '-f', 'lavfi', '-i', `sine=frequency=${TONES[i]}:sample_rate=48000:duration=4`,
      ...H264, '-c:a', 'aac', '-shortest', file,
    ]));
  }
  const stillFile = path.join(footageDir, 'still_0.jpg');
  genTasks.push(ff(['-f', 'lavfi', '-i', 'color=c=orange:s=320x180:r=1:d=1', '-frames:v', '1', stillFile]));
  const songFile = path.join(footageDir, 'song_0.wav');
  genTasks.push(ff(['-f', 'lavfi', '-i', 'sine=frequency=330:sample_rate=48000:duration=10', '-c:a', 'pcm_s16le', songFile]));
  await Promise.all(genTasks);

  // Build synthetic .fcpbundle: 1,000 media items, 20 projects across 5 events, compound + multicam clips.
  const tBuild0 = performance.now();
  fs.mkdirSync(bundleDir, { recursive: true });
  fs.writeFileSync(path.join(bundleDir, 'CurrentVersion.plist'), xmlPlist('<dict><key>catalogVersion</key><integer>1220</integer><key>catalogVersionBase</key><integer>1220</integer></dict>'));
  fs.writeFileSync(path.join(bundleDir, 'Settings.plist'), xmlPlist('<dict><key>libraryID</key><string>7F7F7F7F-0000-4000-8000-000000001000</string></dict>'));

  const REF_COMP = 'REF-BENCH-COMP-1';
  const REF_MULTI = 'REF-BENCH-MULTI-1';
  const ANGLE_A = 'ANGLE-BENCH-A';
  const ANGLE_B = 'ANGLE-BENCH-B';

  const lib = new ObjectDb();
  lib.obj('FFLibrary', {});
  const projectSpecs = [];
  for (let s = 0; s < cfg.sectionLengths.length; s++) {
    const evFolder = `0${s + 1} Section ${s + 1}`;
    const evId = `EV-BENCH-0${s + 1}`;
    const seqRecs = [];
    for (let v = 0; v < 4; v++) {
      const pid = `P-BENCH-S${s}-V${v}`;
      const pFolder = `Section ${s + 1} v${v + 1}`;
      seqRecs.push(lib.obj('FFSequenceRecord', { metadata: { 'FFLibraryItem.identifier': pid }, relativePath: pFolder }));
      projectSpecs.push({ s, v, pid, evFolder, pFolder, secLen: cfg.sectionLengths[s] });
    }
    const evRec = lib.obj('FFEventRecord', { metadata: { 'FFLibraryItem.identifier': evId }, relativePath: evFolder });
    lib.rel(evRec, 'childItems', seqRecs);
  }
  lib.write(path.join(bundleDir, 'CurrentVersion.flexolibrary'));

  const addMediaClip = (db, uid, srcStart, dur, { id = makeUuid(), lane = null, anchor = null, connected = [] } = {}) => {
    const meta = { clippedRange: `{(${srcStart}),(${dur})}` };
    if (lane !== null) meta.anchoredLane = lane;
    if (anchor !== null) meta.anchorPair = anchor;
    const clip = db.obj('FFAnchoredCollection', meta, id);
    const comp = db.obj('FFAnchoredMediaComponent', {});
    db.rel(comp, 'media', [db.obj('FFAssetRef', { mediaIdentifier: uid })]);
    db.rel(clip, 'containedItems', [comp]);
    if (connected.length) db.rel(clip, 'anchoredItems', connected);
    return clip;
  };
  const addRefClip = (db, refUid, srcStart, dur, { id = makeUuid(), extra = {} } = {}) => {
    const clip = db.obj('FFAnchoredClip', { clippedRange: `{(${srcStart}),(${dur})}`, ...extra }, id);
    db.rel(clip, 'media', [db.obj('FFClipRef', { mediaIdentifier: refUid })]);
    return clip;
  };

  // Copy real media files into Event 1 Original Media.
  const ev1MediaDir = path.join(bundleDir, '01 Section 1', 'Original Media');
  fs.mkdirSync(ev1MediaDir, { recursive: true });
  const fileSizes = {};
  for (let i = 0; i < clipFiles.length; i++) {
    const name = `clip_${i}.mp4`;
    fs.copyFileSync(clipFiles[i], path.join(ev1MediaDir, name));
    fileSizes[name] = fs.statSync(clipFiles[i]).size;
  }
  fs.copyFileSync(stillFile, path.join(ev1MediaDir, 'still_0.jpg'));
  fileSizes['still_0.jpg'] = fs.statSync(stillFile).size;
  fs.copyFileSync(songFile, path.join(ev1MediaDir, 'song_0.wav'));
  fileSizes['song_0.wav'] = fs.statSync(songFile).size;

  // Event 1 holds all 1,000 FFAssets + referenced compound clip + referenced multicam clip.
  const videoUids = [];
  const songUids = [];
  {
    const ev1 = new ObjectDb();
    ev1.obj('FFMediaEventProject', { displayName: '01 Section 1' });
    for (let i = 0; i < cfg.mediaTotal; i++) {
      const isStill = i >= cfg.videoCount && i < cfg.videoCount + cfg.stillCount;
      const isSong = i >= cfg.videoCount + cfg.stillCount;
      const uid = `U-B${String(i).padStart(4, '0')}`;
      const relName = isSong ? 'song_0.wav' : isStill ? 'still_0.jpg' : `clip_${i % cfg.clipVariants}.mp4`;
      const uttype = isSong ? 'com.microsoft.waveform-audio' : isStill ? 'public.jpeg' : 'public.mpeg-4';
      const durStr = isSong ? '10s' : isStill ? '0s' : '4s';
      if (!isStill && !isSong) videoUids.push(uid);
      if (isSong) songUids.push(uid);
      const aPk = ev1.obj('FFAsset', {
        mediaIdentifier: uid,
        displayName: `Media ${i}`,
        mediaRange: `{(0s),(${durStr})}`,
        timecodeFrameDuration: '1/25s',
        uttype,
        hasVideo: isSong ? 0 : 1,
        hasAudio: isStill ? 0 : 1,
        audioSampleRate: 48000,
        audioChannelCount: 2,
      });
      const rep = ev1.obj('FFMediaRep', {
        projectRelativePath: `Original Media/${relName}`,
        remoteURL: null,
        fileSize: fileSizes[relName],
        repType: 'original-media',
      });
      ev1.rel(aPk, 'originalMediaRep', [rep]);
    }

    // Referenced compound clip: 0..2s clip_0 + lane 1 overlay clip_2 + lane -1 song, 2..4s clip_1
    const ov = addMediaClip(ev1, videoUids[2], '0s', '2s', { id: 'COMP-OV', lane: 1, anchor: '{(0s),(0s)}' });
    const bg = addMediaClip(ev1, songUids[0], '0s', '4s', { id: 'COMP-BG', lane: -1, anchor: '{(0s),(0s)}' });
    const cA = addMediaClip(ev1, videoUids[0], '0s', '2s', { id: 'COMP-A', connected: [ov, bg] });
    const cB = addMediaClip(ev1, videoUids[1], '0s', '2s', { id: 'COMP-B' });
    const compPrim = ev1.obj('FFAnchoredCollection', { isCompoundClip: 1, isSpine: 1, unclippedStart: '0s' });
    ev1.rel(compPrim, 'containedItems', [cA, cB]);
    const compInfo = ev1.obj('FFSequenceInfo', { mediaRange: '{(0s),(4s)}', timecodeFrameDuration: '1/25s', videoFormatKey: 'FFVideoFormat1080p25', audioSampleRate: 48000 });
    const compSeq = ev1.obj('FFAnchoredSequence', { displayName: 'Opening Compound', mediaIdentifier: REF_COMP });
    ev1.rel(compSeq, 'primaryObject', [compPrim]);
    ev1.rel(compSeq, 'sequenceInfo', [compInfo]);

    // Referenced multicam clip: Angle A (clip_3), Angle B (clip_1)
    const angA = ev1.obj('FFAnchoredAngle', { angleID: ANGLE_A, displayName: 'Cam A', unclippedStart: '0s' });
    ev1.rel(angA, 'containedItems', [addMediaClip(ev1, videoUids[3], '0s', '4s', { id: 'MC-A' })]);
    const angB = ev1.obj('FFAnchoredAngle', { angleID: ANGLE_B, displayName: 'Cam B', unclippedStart: '0s' });
    ev1.rel(angB, 'containedItems', [addMediaClip(ev1, videoUids[1], '0s', '4s', { id: 'MC-B' })]);
    const stack = ev1.obj('FFAnchoredStack', { unclippedStart: '0s' });
    ev1.rel(stack, 'multiCamItems', [angA, angB]);
    const mcInfo = ev1.obj('FFSequenceInfo', { mediaRange: '{(0s),(4s)}', timecodeFrameDuration: '1/25s', videoFormatKey: 'FFVideoFormat1080p25', audioSampleRate: 48000 });
    const mcSeq = ev1.obj('FFAnchoredSequence', { displayName: 'Interview Multicam', mediaIdentifier: REF_MULTI });
    ev1.rel(mcSeq, 'primaryObject', [stack]);
    ev1.rel(mcSeq, 'sequenceInfo', [mcInfo]);

    ev1.write(path.join(bundleDir, '01 Section 1', 'CurrentVersion.fcpevent'));
  }

  // Other event databases (Section 2..N).
  for (let s = 1; s < cfg.sectionLengths.length; s++) {
    const evName = `0${s + 1} Section ${s + 1}`;
    const ev = new ObjectDb();
    ev.obj('FFMediaEventProject', { displayName: evName });
    ev.write(path.join(bundleDir, evName, 'CurrentVersion.fcpevent'));
  }

  // Write all 20 (or 8) project databases.
  const baseAppleEpoch = 788918400; // 2026-01-01T00:00:00Z
  for (const ps of projectSpecs) {
    const p = new ObjectDb();
    const items = [];
    let t = 0;
    let idx = 0;
    while (t < ps.secLen) {
      const dur = Math.min(4, ps.secLen - t);
      if (t === 0 && ps.s === 0) {
        items.push(addRefClip(p, REF_COMP, '0s', `${dur}s`, { id: `p${ps.s}v${ps.v}comp` }));
      } else if (t === 0 && ps.s === 1) {
        items.push(addRefClip(p, REF_MULTI, '0s', `${dur}s`, {
          id: `p${ps.s}v${ps.v}mc`,
          extra: { activeVideoAngleID: ANGLE_A, activeAudioAngleID: ANGLE_B },
        }));
      } else {
        const uid = videoUids[(ps.s * 17 + idx + ps.v) % videoUids.length];
        const connected = [];
        if (idx === 1) {
          connected.push(addMediaClip(p, songUids[ps.s % songUids.length], '0s', '8s', {
            id: `p${ps.s}v${ps.v}song`, lane: -1, anchor: '{(0s),(0s)}',
          }));
        }
        items.push(addMediaClip(p, uid, '0s', `${dur}s`, { id: `p${ps.s}v${ps.v}c${idx}`, connected }));
      }
      t += dur;
      idx++;
    }
    const spine = p.obj('FFAnchoredCollection', { isSpine: 1, unclippedStart: '0s' });
    p.rel(spine, 'containedItems', items);
    const info = p.obj('FFSequenceInfo', {
      mediaRange: `{(0s),(${ps.secLen}s)}`,
      timecodeFrameDuration: '1/25s',
      videoFormatKey: 'FFVideoFormat1080p25',
      audioSampleRate: 48000,
    });
    const seq = p.obj('FFAnchoredSequence', {
      displayName: ps.pFolder,
      mediaIdentifier: `SEQ-${ps.pid}`,
      modDate: new PDate(baseAppleEpoch + ps.s * 86400 + ps.v * 3600),
    });
    p.rel(seq, 'primaryObject', [spine]);
    p.rel(seq, 'sequenceInfo', [info]);
    p.write(path.join(bundleDir, ps.evFolder, ps.pFolder, 'CurrentVersion.fcpevent'));
  }
  const buildBundleMs = r2(performance.now() - tBuild0);

  // 1. Measure copyLibrary
  const tCopy0 = performance.now();
  const copied = await copyLibrary(bundleDir, { scratch: copyScratch, allowedRoots: [copyScratch], name: 'bench-copy' });
  const copyMs = r2(performance.now() - tCopy0);
  const copyClean = copied.report.clean === true && copied.report.quick_check_failed === 0;

  // 2. Measure readLibrary
  const tRead0 = performance.now();
  const doc = readLibrary(copied.dest, { keepNames: true });
  const readMs = r2(performance.now() - tRead0);
  const refKinds = new Set((doc.references ?? []).map((r) => r.kind));
  const compoundMulticamExpanded = doc.assets.length === cfg.mediaTotal
    && doc.projects.length === projectCount
    && refKinds.has('compound')
    && refKinds.has('multicam');
  removeCopy(copied.dest, [copyScratch]);

  // Start daemon, register synthetic footage, then measure importFcp, /api/board/film, /api/board/stills, /api/board/scene.
  const d = await startDaemon({
    port, dataDir, keyDir, binDir, footage: [footageDir],
    quiet: true, pollMs: 100, loadLimit: Infinity,
    fcpWatch: false, fcpBases: false, claudeCode: false, backup: false, readerMs: null,
  });
  const httpAgent = new http.Agent({ keepAlive: true });
  try {
    const PROJECT = 'fcplib';
    d.store.createProject(DAEMON, { id: PROJECT, title: 'FCP Benchmark Film' });
    d.store.addFolder(DAEMON, PROJECT, { path: footageDir });
    const probeEnv = extractorActor('probe', 'ffprobe', 'bench');
    for (const file of [...clipFiles, stillFile, songFile]) {
      const info = await inspect(file);
      d.store.recordAsset(probeEnv, PROJECT, { id: info.hash, path: file, type: info.type, probe: probeOf(info) });
      d.store.assetMedia(probeEnv, info.hash, { status: 'ready', serve: file, proxy: false });
    }
    const shareRes = await ownerPost(d, 'setting', { project: PROJECT, name: 'share.private', value: true }, httpAgent);
    if (shareRes.status !== 201) throw new Error(`setting share.private failed: ${shareRes.status}`);

    // 3. Measure importFcp (real child-process import including copy + read + media hash + store writes)
    const tImp0 = performance.now();
    const imp = await importFcp({ store: d.store, project: PROJECT, source: { bundle: bundleDir }, dataDir: d.dataDir, child: true });
    const importMs = r2(performance.now() - tImp0);

    // 4. Measure GET /api/board/film?project=<id>
    const tf0 = performance.now();
    const filmFirst = await boardGet(d, `/api/board/film?project=${PROJECT}`, httpAgent);
    const filmColdMs = r2(performance.now() - tf0);
    if (filmFirst.status !== 200) throw new Error(`film failed: ${filmFirst.status} ${filmFirst.text}`);
    const filmWarm = [];
    for (let i = 0; i < 5; i++) {
      const t0 = performance.now();
      const r = await boardGet(d, `/api/board/film?project=${PROJECT}`, httpAgent);
      filmWarm.push(r2(performance.now() - t0));
      if (r.status !== 200) throw new Error(`film warm failed: ${r.status}`);
    }
    const filmMs = r2(median(filmWarm));
    const suggestedSeqs = filmFirst.json.suggested?.op?.sequences ?? [];
    const totalSuggestedDur = suggestedSeqs.reduce((sum, seqId) => {
      const p = filmFirst.json.projects.find((x) => x.sequence === seqId);
      return sum + (p?.duration_s ?? 0);
    }, 0);
    const filmMatches = filmFirst.json.projects.length === projectCount
      && suggestedSeqs.length === cfg.sectionLengths.length
      && totalSuggestedDur === expectedDurationS;

    // Apply film op so scenes exist for /api/board/scene
    const filmOp = await ownerPost(d, 'film', { project: PROJECT, sequences: suggestedSeqs }, httpAgent);
    if (filmOp.status !== 201) throw new Error(`film op failed: ${filmOp.status} ${filmOp.text}`);
    const sectionScenes = suggestedSeqs.map((_, i) => (i === 0 ? `sc${filmOp.json.id}` : `sc${filmOp.json.id}-${i + 1}`));

    // 5. Measure POST /api/board/stills batch for all 20 (or 8) projects (cold settle + warm median of 5)
    const stillsReq = filmFirst.json.projects.map((p) => ({
      project: PROJECT,
      recipe: 'range',
      of: { asset: p.sequence, in: 0, out: 2 },
    }));
    const tsCold0 = performance.now();
    let settledStills = null;
    for (;;) {
      const r = await boardPost(d, '/api/board/stills', { stills: stillsReq }, httpAgent);
      if (r.status !== 200) throw new Error(`stills batch failed: ${r.status} ${r.text}`);
      if (!r.json.stills.some((x) => x.status === 'pending' || x.status === 'waiting')) {
        settledStills = r.json.stills;
        break;
      }
      if (performance.now() - tsCold0 > 60000) throw new Error('stills batch timed out');
      await new Promise((res) => setTimeout(res, 25));
    }
    const stillsColdMs = r2(performance.now() - tsCold0);
    const allStillsReady = settledStills.length === projectCount
      && settledStills.every((s) => s.status === 'ready' && s.width > 0 && s.height > 0 && s.aspect > 0);

    const stillsWarm = [];
    for (let i = 0; i < 5; i++) {
      const t0 = performance.now();
      const r = await boardPost(d, '/api/board/stills', { stills: stillsReq }, httpAgent);
      stillsWarm.push(r2(performance.now() - t0));
      if (r.status !== 200 || !r.json.stills.every((s) => s.status === 'ready')) throw new Error('warm stills batch not ready');
    }
    const stillsWarmMs = r2(median(stillsWarm));

    // 6. Measure GET /api/board/scene?project=<id>&scene=<id> on compound (section 0) & multicam (section 1) scenes
    const tSc0 = performance.now();
    const scComp = await boardGet(d, `/api/board/scene?project=${PROJECT}&scene=${sectionScenes[0]}`, httpAgent);
    const scMulti = await boardGet(d, `/api/board/scene?project=${PROJECT}&scene=${sectionScenes[1]}`, httpAgent);
    const sceneColdMs = r2((performance.now() - tSc0) / 2);
    const sceneRangesExpanded = scComp.status === 200 && scMulti.status === 200
      && scComp.json.ranges.some((x) => x.item?.includes('/COMP-A') && x.files?.length > 0)
      && scMulti.json.ranges.some((x) => x.item?.includes('/MC-A') && x.files?.length > 0);
    const sceneWarm = [];
    for (let i = 0; i < 5; i++) {
      const t0 = performance.now();
      const r = await boardGet(d, `/api/board/scene?project=${PROJECT}&scene=${sectionScenes[i % sectionScenes.length]}`, httpAgent);
      sceneWarm.push(r2(performance.now() - t0));
      if (r.status !== 200) throw new Error(`scene ranges warm failed: ${r.status}`);
    }
    const sceneRangesMs = r2(median(sceneWarm));

    return {
      media_count: cfg.mediaTotal,
      project_count: projectCount,
      timeline_s: expectedDurationS,
      observations: imp.observations,
      files_found: imp.files.found,
      build_bundle_ms: buildBundleMs,
      copy_ms: copyMs,
      copy_clean: copyClean,
      read_ms: readMs,
      import_ms: importMs,
      film_cold_ms: filmColdMs,
      film_ms: filmMs,
      stills_batch_count: projectCount,
      stills_batch_cold_ms: stillsColdMs,
      stills_batch_warm_ms: stillsWarmMs,
      scene_ranges_cold_ms: sceneColdMs,
      scene_ranges_ms: sceneRangesMs,
      compound_multicam_expanded: compoundMulticamExpanded,
      film_matches: filmMatches,
      all_stills_ready: allStillsReady,
      scene_ranges_expanded: sceneRangesExpanded,
      ok: copyClean && compoundMulticamExpanded && filmMatches && allStillsReady && sceneRangesExpanded && imp.files.found === cfg.mediaTotal,
    };
  } finally {
    httpAgent.destroy();
    await d.stop();
  }
}

// ---------- Section 5: 64-Range Held Proxy Sound Mute ----------

async function runHeldMuteBench(workDir, { quick }) {
  const root = path.join(workDir, 'held-mute');
  const proxyDir = path.join(root, 'proxies');
  fs.mkdirSync(root, { recursive: true, mode: 0o700 });

  const dur = quick ? 16 : 60;
  const step = quick ? 0.24 : 0.90;
  const width = quick ? 0.12 : 0.30;
  const startAt = quick ? 0.20 : 0.50;
  const ranges = Array.from({ length: 64 }, (_, i) => [
    Number((startAt + i * step).toFixed(3)),
    Number((startAt + i * step + width).toFixed(3)),
  ]);

  const wavFile = path.join(root, 'tone-64.wav');
  await ff([
    '-f', 'lavfi', '-i', `sine=frequency=1000:sample_rate=48000:duration=${dur}`,
    '-af', 'volume=5.0,aformat=channel_layouts=stereo',
    '-c:a', 'pcm_s16le', wavFile,
  ]);

  const info = await inspect(wavFile);
  const m = withHold({ ...info, path: wavFile, hash: 'a1000000000000064', hold: ranges });
  const t0 = performance.now();
  const { out } = await makeProxy(m, { proxyDir });
  const proxyMs = performance.now() - t0;

  // Decode muted proxy back to 48 kHz stereo f32le PCM and verify sample-level silence inside all 64 held ranges.
  const decoded = (await execFileP('ffmpeg', [
    '-v', 'error', '-i', out, '-ac', '2', '-ar', '48000', '-f', 'f32le', '-',
  ], { encoding: 'buffer', maxBuffer: 1 << 27 })).stdout;
  const samples = new Float32Array(decoded.buffer, decoded.byteOffset, decoded.byteLength / 4);
  const rate = 48000;
  const channels = 2;
  const edgeGuardS = 0.03; // Past AAC's 21.3 ms MDCT window transition at step edges.

  let maxHeldAmp = 0;
  let checkedSamples = 0;
  for (const [a, b] of ranges) {
    const i0 = Math.max(0, Math.ceil((a + edgeGuardS) * rate));
    const i1 = Math.min(Math.floor(samples.length / channels), Math.floor((b - edgeGuardS) * rate));
    for (let f = i0; f < i1; f++) {
      const l = Math.abs(samples[f * 2]);
      const r = Math.abs(samples[f * 2 + 1]);
      if (l > maxHeldAmp) maxHeldAmp = l;
      if (r > maxHeldAmp) maxHeldAmp = r;
      checkedSamples += 2;
    }
  }

  let unheldPeak = 0;
  for (const [ua, ub] of [[0.03, startAt - 0.03], [dur - 0.6, dur - 0.2]]) {
    const i0 = Math.max(0, Math.floor(ua * rate));
    const i1 = Math.min(Math.floor(samples.length / channels), Math.floor(ub * rate));
    for (let f = i0; f < i1; f++) {
      const l = Math.abs(samples[f * 2]);
      const r = Math.abs(samples[f * 2 + 1]);
      if (l > unheldPeak) unheldPeak = l;
      if (r > unheldPeak) unheldPeak = r;
    }
  }

  const wallS = proxyMs / 1000;
  const realtimeX = dur / wallS;
  const per10MinS = wallS * (600 / dur);
  const heldSilent = checkedSamples > 0 && maxHeldAmp < 0.005;
  const unheldPreserved = unheldPeak > 0.3;

  return {
    clip_duration_s: dur,
    sample_rate_hz: rate,
    channels,
    ranges_count: ranges.length,
    checked_samples: checkedSamples,
    proxy_ms: r2(proxyMs),
    wall_s: r3(wallS),
    realtime_x: r2(realtimeX),
    per_10min_s: r2(per10MinS),
    max_held_amplitude: r5(maxHeldAmp),
    unheld_peak_amplitude: r3(unheldPeak),
    held_silent_under_0_005: heldSilent,
    unheld_preserved: unheldPreserved,
    ok: heldSilent && unheldPreserved,
  };
}

// ---------- Section 6: 4-Scene Unattended Batch E2E ----------

function writeAttemptWrapper(dir) {
  const file = path.join(dir, 'attempt-stub.mjs');
  const code = [
    "import fs from 'node:fs';",
    "import path from 'node:path';",
    "import { spawn } from 'node:child_process';",
    'const [stubPath, scriptsDir, ...rest] = process.argv.slice(2);',
    'const chunks = [];',
    'for await (const c of process.stdin) chunks.push(c);',
    "let prompt = Buffer.concat(chunks).toString('utf8');",
    'const m = /\\[script:([a-z0-9-]+)\\]/.exec(prompt);',
    'if (m && !/^Phase: plan$/m.test(prompt)) {',
    '  const base = m[1];',
    "  const countFile = path.join(scriptsDir, `${base}.count`);",
    "  const n = (fs.existsSync(countFile) ? Number(fs.readFileSync(countFile, 'utf8').trim()) : 0) + 1;",
    '  fs.writeFileSync(countFile, String(n));',
    "  const tryName = `${base}-try${n}`;",
    "  if (fs.existsSync(path.join(scriptsDir, `${tryName}.jsonl`))) {",
    '    prompt = prompt.replace(`[script:${base}]`, `[script:${tryName}]`);',
    '  }',
    '}',
    "const child = spawn(process.execPath, [stubPath, scriptsDir, ...rest], { stdio: ['pipe', 'inherit', 'inherit'] });",
    'child.stdin.end(prompt);',
    'child.on("exit", (code, sig) => { if (sig) process.kill(process.pid, sig); else process.exit(code ?? 0); });',
  ].join('\n');
  fs.writeFileSync(file, code, { mode: 0o700 });
  return [process.execPath, file, STUB];
}

function fakeKeepAwakeSpawner() {
  const calls = [];
  const children = [];
  let nextPid = 91000;
  const spawnFn = (cmd, args, opts) => {
    const child = new EventEmitter();
    child.pid = ++nextPid;
    child.killed = false;
    child.signals = [];
    child.unref = () => {};
    child.ref = () => {};
    child.kill = (sig = 'SIGTERM') => {
      child.signals.push(sig);
      if (!child.killed) {
        child.killed = true;
        queueMicrotask(() => child.emit('exit', null, sig));
      }
      return true;
    };
    calls.push({ cmd, args, opts, child });
    children.push(child);
    return child;
  };
  return { spawnFn, calls, children };
}

async function runUnattendedBench(workDir, { port }) {
  const root = path.join(workDir, 'unattended');
  const dataDir = path.join(root, 'data');
  const keyDir = path.join(root, 'keys');
  const scriptsDir = path.join(root, 'scripts');
  const footageDir = path.join(root, 'footage');
  const binDir = path.join(workDir, 'bin');
  fs.mkdirSync(scriptsDir, { recursive: true, mode: 0o700 });
  fs.mkdirSync(footageDir, { recursive: true, mode: 0o700 });

  const clipFile = path.join(footageDir, 'clip30.mp4');
  await ff([
    '-f', 'lavfi', '-i', 'testsrc2=size=320x180:rate=30:duration=6',
    '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000:duration=6',
    '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p',
    '-c:a', 'aac', '-shortest', '-movflags', '+faststart', clipFile,
  ]);

  const wrapper = writeAttemptWrapper(root);
  const initEv = (over = {}) => ({ type: 'system', subtype: 'init', session_id: 's', tools: '$allowed', mcp_servers: '$mcp', model: 'claude-stub-1', permissionMode: 'dontAsk', ...over });
  const sayEv = (text, uses = []) => ({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text }, ...uses.map(([id, name, input]) => ({ type: 'tool_use', id, name, input }))] }, session_id: 's' });
  const resEv = (text, over = {}) => ({ type: 'result', subtype: 'success', is_error: false, result: text, num_turns: 1, total_cost_usd: 0, permission_denials: '$denials', ...over });
  const writeScript = (name, lines) => {
    fs.writeFileSync(path.join(scriptsDir, `${name}.jsonl`), lines.map((l) => JSON.stringify(l)).join('\n'));
    return `[script:${name.replace(/\.plan$/, '')}]`;
  };

  const retrySleeps = [];
  const ka1 = fakeKeepAwakeSpawner();
  const ka2 = fakeKeepAwakeSpawner();
  const mkDaemonOpts = (ka) => ({
    port, dataDir, keyDir, binDir, footage: [footageDir],
    quiet: true, pollMs: 100, loadLimit: Infinity,
    fcpWatch: false, fcpBases: false, claudeCode: false, backup: false, readerMs: null,
    agent: { command: [...wrapper, scriptsDir], limits: { ask: 30, plan: 30, agent: 30 } },
    keepAwake: { spawnFn: ka.spawnFn, exists: () => true },
    batches: {
      retryDelayMs: (attempt) => { retrySleeps.push(attempt); return 25; },
      statfs: () => ({ bavail: 100n * 1024n * 1024n, bsize: 4096n }),
      powerStatus: async () => ({ onBattery: false }),
    },
  });

  const tBatch0 = performance.now();
  let d = await startDaemon(mkDaemonOpts(ka1));
  let agent = new http.Agent({ keepAlive: true });
  let batchId;
  let noId;
  let scenes = {};
  let s1Run;
  let s1Exports;
  let ka1WasActiveDuringRun = false;
  let restartMs = 0;

  try {
    d.store.createProject(DAEMON, { id: 'film', title: 'Unattended Bench Film' });
    d.store.addFolder(DAEMON, 'film', { path: footageDir });
    const probeEnv = extractorActor('probe', 'ffprobe', 'bench');
    const info = await inspect(clipFile);
    d.store.recordAsset(probeEnv, 'film', { id: info.hash, path: clipFile, type: info.type, probe: probeOf(info) });
    d.store.assetMedia(probeEnv, info.hash, { status: 'ready', serve: clipFile, proxy: false });
    const clip = info.hash;

    for (const name of ['Opening', 'Harbor', 'Bridge', 'Ending']) {
      const r = await ownerPost(d, 'scene', { project: 'film', action: 'add', name }, agent);
      if (r.status !== 201) throw new Error(`add scene ${name} failed: ${r.status}`);
      scenes[name] = d.store.sceneFor('film', name).id;
    }

    const noRes = await ownerPost(d, 'precedent', {
      project: 'film', kind: 'rejection', scope: 'rule', topics: ['pace'], text: 'No shots under 2 seconds.',
    }, agent);
    if (noRes.status !== 201) throw new Error(`standing no failed: ${noRes.status}`);
    noId = noRes.json.ref;
    const chkRes = await ownerPost(d, 'check', {
      project: 'film', measure: 'shot.length', min: 2, asset: clip, precedent: noId,
    }, agent);
    if (chkRes.status !== 201) throw new Error(`check failed: ${chkRes.status}`);

    // Scene 1: 2 versions with directions and hidden blind-audition whys.
    writeScript('s1.plan', [initEv(), resEv('Try two openings.\nVersions: 2', { total_cost_usd: 0.05 })]);
    const s1Mark = writeScript('s1', [
      initEv(),
      sayEv('Export J-cut.', [['s1a', 'mcp__cut0__export_fcpxml', { project: 'film', name: 'J-cut', ranges: [{ asset: clip, in: 0, out: 2.5 }] }]]),
      sayEv('Export hard cut.', [['s1b', 'mcp__cut0__export_fcpxml', { project: 'film', name: 'Hard cut', ranges: [{ asset: clip, in: 1, out: 3.5 }] }]]),
      resEv('Made two versions.\nA: J-cut\nB: Hard cut\nDirection A: Sound leads picture\nDirection B: Clean beat cut\nWhy A: secret rationale alpha\nWhy B: secret rationale beta', { total_cost_usd: 0.15 }),
    ]);

    // Scene 2: attempt 1 hits transient 529, backs off, retries, attempt 2 succeeds.
    writeScript('s2.plan', [initEv(), resEv('Trim harbor clip to 3 s.\nVersions: 1', { total_cost_usd: 0.02 })]);
    const s2Mark = '[script:s2]';
    writeScript('s2-try1', [initEv(), resEv('API Error: 529 overloaded_error', { subtype: 'error_during_execution', is_error: true, total_cost_usd: 0.01 })]);
    writeScript('s2-try2', [
      initEv(),
      sayEv('Export harbor cut.', [['s2a', 'mcp__cut0__export_fcpxml', { project: 'film', name: 'Harbor 3s', ranges: [{ asset: clip, in: 0, out: 3 }] }]]),
      resEv('Trimmed harbor clip to 3 s.\nDirection: Hold wide harbor frame\nWhy: Gives room to breathe.', { total_cost_usd: 0.10 }),
    ]);

    // Scene 3: breaks standing no 3 times -> parks as blocked without blocking Scene 4.
    writeScript('s3.plan', [initEv(), resEv('Tighten bridge cut.\nVersions: 1', { total_cost_usd: 0.02 })]);
    const s3Mark = writeScript('s3', [
      initEv(),
      sayEv('Try short 1.', [['s3a', 'mcp__cut0__export_fcpxml', { project: 'film', name: 'bridge-a', ranges: [{ asset: clip, in: 0, out: 0.5 }] }]]),
      sayEv('Try short 2.', [['s3b', 'mcp__cut0__export_fcpxml', { project: 'film', name: 'bridge-b', ranges: [{ asset: clip, in: 0.5, out: 1.0 }] }]]),
      sayEv('Try short 3.', [['s3c', 'mcp__cut0__export_fcpxml', { project: 'film', name: 'bridge-c', ranges: [{ asset: clip, in: 1.0, out: 1.5 }] }]]),
      resEv(`Stopped because ${noId} stands.`, { total_cost_usd: 0.05 }),
    ]);

    // Scene 4: attempt 1 hangs mid-make so we kill & restart the daemon mid-batch; attempt 2 finishes after recovery.
    writeScript('s4.plan', [initEv(), resEv('Export ending hold.\nVersions: 1', { total_cost_usd: 0.02 })]);
    const s4Mark = '[script:s4]';
    writeScript('s4-try1', [initEv(), { stub: 'hang' }]);

    const started = await ownerPost(d, 'batch', {
      action: 'start',
      project: 'film',
      title: 'Overnight 4-scene pass',
      limits: { max_minutes: 30, max_cost_usd: 25, max_consecutive_failures: 2, max_retries: 3, min_free_gb: 1 },
      policy: { auto_go: true, park_on_ruling_conflict: true, prerender: true, keep_awake: true, on_battery: 'continue' },
      tasks: [
        { key: 'scene-1', scene: scenes.Opening, mode: 'agent', text: `Opening pass ${s1Mark}`, versions_max: 2 },
        { key: 'scene-2', scene: scenes.Harbor, mode: 'agent', text: `Harbor pass ${s2Mark}`, versions_max: 1 },
        { key: 'scene-3', scene: scenes.Bridge, mode: 'agent', text: `Bridge pass ${s3Mark}`, versions_max: 1 },
        { key: 'scene-4', scene: scenes.Ending, mode: 'agent', text: `Ending pass ${s4Mark}`, versions_max: 1 },
      ],
    }, agent);
    if (started.status !== 201) throw new Error(`batch start failed: ${started.status} ${started.text}`);
    batchId = started.json.ref;

    // Wait until Scene 1 & 2 are done, Scene 3 is blocked, and Scene 4 is live in make phase!
    await waitFor(async () => {
      const r = await boardGet(d, `/api/board/batches/${batchId}`, agent);
      if (r.status !== 200) return false;
      const by = Object.fromEntries(r.json.tasks.map((t) => [t.key, t]));
      return by['scene-1']?.status === 'done'
        && by['scene-2']?.status === 'done'
        && by['scene-3']?.status === 'blocked'
        && by['scene-4']?.status === 'running'
        && fs.existsSync(path.join(scriptsDir, 's4-try1.witness.json'));
    }, { timeoutMs: 60000, everyMs: 50 });

    ka1WasActiveDuringRun = d.keepAwake.active === true;
    // Let Scene 1 & Scene 2's in-memory background prerenders finish on disk before simulated daemon kill.
    await d.previews.idle();
    const preStop = (await boardGet(d, `/api/board/batches/${batchId}`, agent)).json;
    const preS1 = preStop.tasks.find((t) => t.key === 'scene-1');
    s1Run = preS1.run;
    s1Exports = [...preS1.exports];

    // Simulate mid-batch daemon kill/stop, poison Scene 1 & 2 scripts, and prepare Scene 4 recovery script.
    const tKill0 = performance.now();
    agent.destroy();
    await d.stop();
    d = null;

    writeScript('s1', [initEv(), { stub: 'exit', code: 9 }]);
    writeScript('s2-try3', [initEv(), { stub: 'exit', code: 9 }]);
    writeScript('s4-try2', [
      initEv(),
      sayEv('Export ending.', [['s4a', 'mcp__cut0__export_fcpxml', { project: 'film', name: 'Ending hold', ranges: [{ asset: clip, in: 1, out: 4 }] }]]),
      resEv('Exported 3 s ending.\nDirection: Let last shot linger\nWhy: Clean emotional landing.', { total_cost_usd: 0.08 }),
    ]);

    // Restart daemon -> recover() resumes Scene 4 without re-running Scene 1, 2, or 3!
    d = await startDaemon(mkDaemonOpts(ka2));
    agent = new http.Agent({ keepAlive: true });
    restartMs = r2(performance.now() - tKill0);

    await waitFor(async () => {
      const r = await boardGet(d, `/api/board/batches/${batchId}`, agent);
      return r.status === 200 && r.json.status === 'done';
    }, { timeoutMs: 60000, everyMs: 50 });

    const keepAwakeAcquired = ka1WasActiveDuringRun && ka1.calls.length >= 1 && ka2.calls.length >= 1;
    const keepAwakeReleased = d.keepAwake.active === false;
    const keepAwakeZeroOrphans = [...ka1.children, ...ka2.children].every((c) => c.signals.includes('SIGTERM'));

    // Wait for background prerenders (stills + previews) for all 4 exported versions.
    await d.previews.idle();
    await waitFor(async () => {
      const r = await boardGet(d, `/api/board/batches/${batchId}`, agent);
      const allV = r.json.ready_versions.flatMap((g) => g.versions);
      return allV.length === 4 && allV.every((v) => v.still.status === 'ready' && v.preview.status === 'ready');
    }, { timeoutMs: 30000, everyMs: 50 });

    const totalBatchMs = r2(performance.now() - tBatch0);

    // Measure morning digest read latency (cold + median of 5 warm runs).
    const td0 = performance.now();
    const digestRes = await boardGet(d, `/api/board/batches/${batchId}`, agent);
    const digestColdMs = r2(performance.now() - td0);
    const digestWarm = [];
    for (let i = 0; i < 5; i++) {
      const t0 = performance.now();
      const r = await boardGet(d, `/api/board/batches/${batchId}`, agent);
      digestWarm.push(r2(performance.now() - t0));
      if (r.status !== 200) throw new Error(`digest warm failed: ${r.status}`);
    }
    const digestWarmMedianMs = r2(median(digestWarm));

    const digest = digestRes.json;
    const byKey = Object.fromEntries(digest.tasks.map((t) => [t.key, t]));
    const openingGroup = digest.ready_versions.find((g) => g.scene === scenes.Opening);
    const allVersions = digest.ready_versions.flatMap((g) => g.versions);
    const digestText = JSON.stringify(digest);

    const scene1NotRerun = byKey['scene-1'].status === 'done'
      && byKey['scene-1'].attempts === 1
      && byKey['scene-1'].run === s1Run
      && JSON.stringify(byKey['scene-1'].exports) === JSON.stringify(s1Exports);
    const zeroDuplicateExports = d.store.listExports('film').length === 4
      && byKey['scene-1'].exports.length === 2
      && byKey['scene-2'].exports.length === 1
      && byKey['scene-4'].exports.length === 1;
    const blindAuditionHidden = openingGroup?.versions?.length === 2
      && openingGroup.versions.every((v) => v.needs_pick === true && v.why === undefined)
      && !digestText.includes('secret rationale alpha')
      && !digestText.includes('secret rationale beta');
    const prerenderReady = allVersions.length === 4
      && allVersions.every((v) => v.still.status === 'ready' && v.preview.status === 'ready');
    const transient529Retried = byKey['scene-2'].status === 'done'
      && byKey['scene-2'].attempts === 2
      && retrySleeps.includes(1);
    const standingNoParked = byKey['scene-3'].status === 'blocked'
      && byKey['scene-3'].reason === 'standing-noes'
      && JSON.stringify(byKey['scene-3'].rulings) === JSON.stringify([noId])
      && digest.waiting_on_owner.some((w) => w.kind === 'standing-no' && w.ruling === noId && w.task_key === 'scene-3');
    const scene4RecoveredAndFinished = byKey['scene-4'].status === 'done'
      && byKey['scene-4'].attempts === 2
      && byKey['scene-4'].exports.length === 1;

    const chainOk = d.store.verifyChain().ok === true;
    const viewsClean = d.store.rebuildViews().changed.length === 0;

    return {
      batch_id: batchId,
      scenes: 4,
      exported_versions: d.store.listExports('film').length,
      total_batch_ms: totalBatchMs,
      restart_recovery_ms: restartMs,
      digest_cold_ms: digestColdMs,
      digest_warm_median_ms: digestWarmMedianMs,
      reported_cost_usd: digest.reported_cost_usd,
      scene1_not_rerun: scene1NotRerun,
      zero_duplicate_exports: zeroDuplicateExports,
      blind_audition_hidden: blindAuditionHidden,
      prerender_ready: prerenderReady,
      transient_529_retried: transient529Retried,
      standing_no_parked: standingNoParked,
      scene4_recovered_and_finished: scene4RecoveredAndFinished,
      keep_awake_acquired: keepAwakeAcquired,
      keep_awake_released: keepAwakeReleased,
      keep_awake_zero_orphans: keepAwakeZeroOrphans,
      chain_ok: chainOk,
      views_clean: viewsClean,
      ok: scene1NotRerun && zeroDuplicateExports && blindAuditionHidden && prerenderReady
        && transient529Retried && standingNoParked && scene4RecoveredAndFinished
        && keepAwakeAcquired && keepAwakeReleased && keepAwakeZeroOrphans && chainOk && viewsClean,
    };
  } finally {
    agent?.destroy();
    await d?.stop();
  }
}

// ---------- Section 7: 10k-Clip Scale Stress & Bounded Proxy Eviction ----------

async function runScale10kBench(workDir, { quick, port }) {
  const root = path.join(workDir, 'scale10k');
  const dataDir = path.join(root, 'data');
  const keyDir = path.join(root, 'keys');
  const srcDir = path.join(root, 'sources');
  fs.mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  fs.mkdirSync(keyDir, { recursive: true, mode: 0o700 });
  fs.mkdirSync(srcDir, { recursive: true, mode: 0o700 });

  const PROJECT = 'scale10k';
  const totalClips = quick ? 1000 : 10000;
  const incBatch = 100;
  const baseClips = totalClips - incBatch;
  const proxyCount = quick ? 100 : 500;
  const heldCount = quick ? 10 : 20;
  const offlineCount = quick ? 5 : 10;
  const proxySizeBytes = 32 * 1024;
  const foldersCount = 20;

  const memStart = process.memoryUsage();
  const proxyDir = path.join(dataDir, 'proxies');
  fs.mkdirSync(proxyDir, { recursive: true, mode: 0o700 });

  const probeEnv = extractorActor('probe', 'ffprobe', '7.1');
  const metaEnv = extractorActor('meta', 'ffprobe', '7.1');
  const loudEnv = extractorActor('loudness', 'ffmpeg', '7.1');
  const visEnv = extractorActor('vision', 'Vision', '1.0');
  const speechEnv = extractorActor('speech', 'Speech', '1.0');
  const mediaEnv = extractorActor('proxy', 'ffmpeg', '7.1');

  const LABELS = ['harbour', 'water', 'boat', 'street', 'sky', 'market', 'bridge', 'hills'];
  const CAMERAS = [['Sony', 'FX3'], ['Apple', 'iPhone 16 Pro'], ['Fuji', 'X-H2S'], ['Canon', 'R5']];
  const SPEECH_LINES = [
    'walk down by the harbour pier before sunset',
    'the morning ferry arrives right on time',
    'let the wide shot breathe before cutting in',
    'hear the wind across the open deck',
  ];

  // Open store directly for fast bulk seeding of baseClips (9,900 clips in full mode),
  // then measure incremental ingest of 100 new clips individually to capture real per-clip p50/p95.
  const dbFile = path.join(dataDir, 'cut0.db');
  const seedStore = openStore(dbFile, { keyDir });
  seedStore.createProject(DAEMON, { id: PROJECT, title: 'Scale 10k Stress Film' });
  const baseIds = [];
  const tSeed0 = performance.now();
  const recordClip = (st, i, { withSource = false, withProxy = false, held = false } = {}) => {
    const id = makeAssetId('scale10k', i);
    const folderIdx = i % foldersCount;
    const cam = CAMERAS[i % CAMERAS.length];
    const dayOffset = Math.floor(i / 500);
    const takenIso = new Date(Date.UTC(2026, 4, 1 + dayOffset, 8 + (i % 10), i % 60, 0)).toISOString();
    const assetPath = withSource
      ? path.join(srcDir, `clip_${String(i).padStart(5, '0')}.mov`)
      : `/synthetic/scale10k/day_${String(folderIdx).padStart(2, '0')}/clip_${String(i).padStart(5, '0')}.mov`;
    if (withSource) fs.writeFileSync(assetPath, Buffer.alloc(1024, i % 251));
    const dur = 6 + (i % 15);
    st.recordAsset(probeEnv, PROJECT, {
      id,
      path: assetPath,
      type: 'video',
      probe: {
        type: 'video',
        bytes: 4_000_000 + (i % 1000) * 1000,
        width: 1920,
        height: 1080,
        duration: dur,
        duration_exact: String(dur),
        fps: 30,
        rate: '30',
        frames: dur * 30,
        codec: 'hevc',
        audio: 'aac',
      },
    });
    if (withProxy) {
      const pFile = path.join(proxyDir, `${id}.mp4`);
      fs.writeFileSync(pFile, Buffer.alloc(proxySizeBytes, (i + 7) % 251));
      st.assetMedia(mediaEnv, id, { status: 'ready', proxy: true, serve: pFile, poster_status: 'ready' });
    }
    const rMeta = st.startRun(metaEnv, PROJECT, { asset: id, params: { reader: 2 } });
    st.observe(rMeta, [
      { name: 'meta.camera', about: { asset: id }, value: { make: cam[0], model: cam[1] } },
      { name: 'meta.taken', about: { asset: id }, value: { time: takenIso, day: takenIso.slice(0, 10) } },
    ]);
    const rLoud = st.startRun(loudEnv, PROJECT, { asset: id, params: { block_s: 0.5 } });
    st.observe(rLoud, [
      { name: 'loudness.summary', about: { asset: id }, value: { integrated: -18 + (i % 7), lra: 5, true_peak: -2, unit: 'LUFS' } },
    ]);
    if (i % 4 === 0) {
      const lbl = LABELS[i % LABELS.length];
      const rVis = st.startRun(visEnv, PROJECT, { asset: id, params: { every_s: 2 } });
      st.observe(rVis, [
        { name: 'vision.frames', about: { asset: id }, value: { frames: [{ t: 1, labels: [[lbl, 0.88], ['outdoor', 0.8]], people: i % 3 === 0 ? 1 : 0, faces: i % 3 === 0 ? 1 : 0, aesthetics: 0.65, utility: false }] } },
      ]);
    }
    if (i % 5 === 0) {
      const line = SPEECH_LINES[i % SPEECH_LINES.length];
      const rSp = st.startRun(speechEnv, PROJECT, { asset: id, params: { locale: 'en-US' } });
      st.observe(rSp, [
        { name: 'speech.text', class: 'P', about: { asset: id, in: '1', out: '4' }, value: { text: line, words: line.split(' ').map((w, k) => [1 + k * 0.25, 1 + k * 0.25 + 0.2, w]), locale: 'en-US' }, text: line },
      ]);
    }
    if (held) {
      const b = st.ownerBegin([{ op: 'hold', project: PROJECT, asset: id, hold: [[0, 2]] }]);
      st.ownerFinish({ challenge: b.challenge, events: b.events });
    }
    return id;
  };

  // Seed base clips in chunks of 500 transactions so memory stays bounded and WAL stays healthy.
  const proxyAssets = [];
  const heldProxyIds = [];
  const offlineProxyIds = [];
  const evictableProxyIds = [];
  for (let start = 0; start < baseClips; start += 500) {
    const end = Math.min(baseClips, start + 500);
    seedStore.atomic(() => {
      for (let i = start; i < end; i++) {
        const isProxy = i < proxyCount;
        const isHeld = isProxy && i < heldCount;
        const isOffline = isProxy && i >= heldCount && i < heldCount + offlineCount;
        const id = recordClip(seedStore, i, { withSource: isProxy && !isOffline, withProxy: isProxy, held: isHeld });
        baseIds.push(id);
        if (isProxy) {
          proxyAssets.push(id);
          if (isHeld) heldProxyIds.push(id);
          else if (isOffline) offlineProxyIds.push(id);
          else evictableProxyIds.push(id);
        }
      }
    });
  }
  const seedMs = r2(performance.now() - tSeed0);

  // Measure incremental ingest latency: 100 individual clip ingests appended onto a populated DB.
  const incSamples = [];
  const tInc0 = performance.now();
  for (let j = 0; j < incBatch; j++) {
    const t0 = performance.now();
    seedStore.atomic(() => {
      recordClip(seedStore, baseClips + j);
    });
    incSamples.push(r2(performance.now() - t0));
  }
  const incTotalMs = r2(performance.now() - tInc0);
  const incP50Ms = r2(percentile(incSamples, 50));
  const incP95Ms = r2(percentile(incSamples, 95));
  const incPerClipMs = r2(incTotalMs / incBatch);

  // Inspect SQLite EXPLAIN QUERY PLAN for hot 10k-clip queries.
  const planSqls = {
    list_assets: `SELECT a.*, min(p.event) AS first FROM asset_paths p JOIN assets a ON a.id = p.asset WHERE p.project = ? GROUP BY a.id ORDER BY first`,
    asset_first_paths: 'SELECT asset, path FROM asset_paths WHERE project = ? ORDER BY event',
    obs_by_proj_name: "SELECT asset, value FROM observations WHERE project = ? AND name = 'meta.camera' ORDER BY event DESC",
    runs_by_proj_extractor: "SELECT DISTINCT asset FROM runs WHERE project = ? AND asset IS NOT NULL AND extractor = 'cut0.speech'",
    events_asset_path: "SELECT about_asset AS asset, json_extract(payload, '$.path') AS p FROM events WHERE id > 0 AND project = ? AND kind = 'asset-path' AND about_asset IS NOT NULL ORDER BY id",
    holds_by_asset: 'SELECT * FROM holds WHERE asset = ?',
  };
  const queryPlans = {};
  for (const [k, sql] of Object.entries(planSqls)) {
    const arg = k === 'holds_by_asset' ? baseIds[0] : PROJECT;
    const rows = seedStore.db.prepare(`EXPLAIN QUERY PLAN ${sql}`).all(arg);
    const details = rows.map((r) => r.detail);
    const hasTableScan = details.some((d) => /^SCAN\s+(?:assets|asset_paths|observations|runs|events|holds)\b/i.test(d) && !/USING (?:COVERING )?INDEX/i.test(d));
    queryPlans[k] = { has_table_scan: hasTableScan, details };
  }
  seedStore.close();

  const memAfterSeed = process.memoryUsage();
  let d = null;
  let agent = null;
  try {
    d = await startDaemon({
      dataDir,
      keyDir,
      port,
      footage: [srcDir],
      quiet: true,
      pollMs: 60000,
      loadLimit: Infinity,
      workFolders: false,
      claudeCode: false,
      fcpWatch: false,
      fcpBases: false,
      backup: false,
      readerMs: null,
    });
    // Pause background backfill workers so read p50/p95 and RSS reflect steady-state daemon serving.
    await d.ingest.stop();
    agent = new http.Agent({ keepAlive: true, maxSockets: 4 });
    const laneToken = await mintToken(d, 'lane-scale', ['read', 'propose'], agent);

    const measureQuery = async (fn, warmRuns = 7) => {
      const tc0 = performance.now();
      const first = await fn();
      const coldMs = r2(performance.now() - tc0);
      const warm = [];
      for (let i = 0; i < warmRuns; i++) {
        const tw0 = performance.now();
        await fn();
        warm.push(r2(performance.now() - tw0));
      }
      return { cold_ms: coldMs, p50_ms: r2(percentile(warm, 50)), p95_ms: r2(percentile(warm, 95)), warm_runs_ms: warm, first };
    };

    const deepOffset = quick ? 800 : 9000;
    const queries = {};
    const qList = [
      ['list_assets', async () => {
        const list = d.store.listAssets(PROJECT);
        if (list.length !== totalClips) throw new Error(`listAssets expected ${totalClips}, got ${list.length}`);
        return list.length;
      }],
      ['board_state', async () => {
        const r = await boardGet(d, `/api/board/state?project=${PROJECT}`, agent);
        if (r.status !== 200) throw new Error(`state ${r.status}: ${r.text.slice(0, 200)}`);
        return r.status;
      }],
      ['board_media_p0', async () => {
        const r = await boardGet(d, `/api/board/media?project=${PROJECT}&limit=50&offset=0`, agent);
        if (r.status !== 200 || r.json.assets.length !== 50) throw new Error(`media p0 ${r.status} len=${r.json?.assets?.length}`);
        return r.json.assets.length;
      }],
      ['board_media_deep', async () => {
        const r = await boardGet(d, `/api/board/media?project=${PROJECT}&limit=50&offset=${deepOffset}`, agent);
        if (r.status !== 200 || r.json.assets.length !== 50) throw new Error(`media deep ${r.status} len=${r.json?.assets?.length}`);
        return r.json.assets.length;
      }],
      ['board_media_index', async () => {
        const r = await boardGet(d, `/api/board/media?project=${PROJECT}&index=1`, agent);
        if (r.status !== 200 || r.json.clips.length !== totalClips) throw new Error(`media index ${r.status} len=${r.json?.clips?.length}`);
        return r.json.clips.length;
      }],
      ['board_folders', async () => {
        const r = await boardGet(d, `/api/board/folders?project=${PROJECT}`, agent);
        if (r.status !== 200) throw new Error(`folders ${r.status}: ${r.text.slice(0, 200)}`);
        return r.json.folders.length;
      }],
      ['board_coverage', async () => {
        const r = await boardGet(d, `/api/board/coverage?project=${PROJECT}`, agent);
        if (r.status !== 200 || r.json.total_videos !== totalClips) throw new Error(`coverage ${r.status} total=${r.json?.total_videos}`);
        return r.json.total_videos;
      }],
      ['agent_project', async () => {
        const r = await toolPost(d, laneToken, 'read', { uri: `cut0://project/${PROJECT}` }, agent);
        if (r.status !== 200) throw new Error(`project ${r.status}: ${r.text.slice(0, 200)}`);
        return r.json.assets.length;
      }],
      ['agent_footage', async () => {
        const r = await toolPost(d, laneToken, 'read', { uri: `cut0://footage/${PROJECT}?limit=20` }, agent);
        if (r.status !== 200 || r.json.matches.length !== 20) throw new Error(`footage ${r.status} len=${r.json?.matches?.length}`);
        return r.json.matches.length;
      }],
      ['agent_find', async () => {
        const r = await toolPost(d, laneToken, 'find', { project: PROJECT, text: 'harbour', limit: 20 }, agent);
        if (r.status !== 200) throw new Error(`find ${r.status}: ${r.text.slice(0, 200)}`);
        return r.json.count;
      }],
    ];
    let peakRss = memAfterSeed.rss;
    let peakHeap = memAfterSeed.heapUsed;
    for (const [name, fn] of qList) {
      const m = await measureQuery(fn);
      queries[name] = { cold_ms: m.cold_ms, p50_ms: m.p50_ms, p95_ms: m.p95_ms };
      const mu = process.memoryUsage();
      if (mu.rss > peakRss) peakRss = mu.rss;
      if (mu.heapUsed > peakHeap) peakHeap = mu.heapUsed;
    }

    // Bounded-cap LRU proxy eviction stress test.
    // Assign deterministic staggered atimes: oldest evictable first, newest last.
    const baseTimeSec = Math.floor(Date.now() / 1000) - proxyCount * 60;
    const atimeById = new Map();
    let totalProxyBytes = 0;
    let nonEvictableBytes = 0;
    for (let idx = 0; idx < proxyAssets.length; idx++) {
      const id = proxyAssets[idx];
      const pFile = path.join(proxyDir, `${id}.mp4`);
      const st = fs.statSync(pFile);
      const tSec = baseTimeSec + idx * 60;
      fs.utimesSync(pFile, tSec, st.mtimeMs / 1000);
      atimeById.set(id, tSec);
      const b = st.blocks ? st.blocks * 512 : st.size;
      totalProxyBytes += b;
      if (heldProxyIds.includes(id) || offlineProxyIds.includes(id)) nonEvictableBytes += b;
    }
    const targetCapBytes = Math.max(nonEvictableBytes + proxySizeBytes * 5, Math.floor(totalProxyBytes * 0.4));
    const tEvict0 = performance.now();
    const evicted = d.copies.putAway({ olderMs: Infinity, maxBytes: targetCapBytes });
    const evictionMs = r2(performance.now() - tEvict0);

    const exists = (id) => fs.existsSync(path.join(proxyDir, `${id}.mp4`));
    const heldIntact = heldProxyIds.every(exists);
    const offlineIntact = offlineProxyIds.every(exists);
    const evictedEvictables = evictableProxyIds.filter((id) => !exists(id));
    const survivingEvictables = evictableProxyIds.filter(exists);
    const maxEvictedAtime = evictedEvictables.length ? Math.max(...evictedEvictables.map((id) => atimeById.get(id))) : -Infinity;
    const minSurvivingAtime = survivingEvictables.length ? Math.min(...survivingEvictables.map((id) => atimeById.get(id))) : Infinity;
    const lruOrderExact = evictedEvictables.length > 0 && survivingEvictables.length > 0 && maxEvictedAtime < minSurvivingAtime;
    const capEnforced = evicted.cap_reached === true && evicted.remaining_bytes <= targetCapBytes;

    const muEnd = process.memoryUsage();
    if (muEnd.rss > peakRss) peakRss = muEnd.rss;
    if (muEnd.heapUsed > peakHeap) peakHeap = muEnd.heapUsed;

    const ok = incTotalMs >= 0
      && heldIntact
      && offlineIntact
      && lruOrderExact
      && capEnforced
      && mb(peakRss) < 2048;

    return {
      clips: totalClips,
      seed_ms: seedMs,
      incremental_ingest: {
        clips: incBatch,
        total_ms: incTotalMs,
        per_clip_ms: incPerClipMs,
        p50_ms: incP50Ms,
        p95_ms: incP95Ms,
      },
      queries,
      query_plans: queryPlans,
      memory: {
        start_rss_mb: mb(memStart.rss),
        after_seed_rss_mb: mb(memAfterSeed.rss),
        peak_rss_mb: mb(peakRss),
        peak_heap_mb: mb(peakHeap),
        delta_rss_mb: r2(mb(peakRss) - mb(memStart.rss)),
      },
      proxy_eviction: {
        total_proxies: proxyCount,
        held_proxies: heldCount,
        offline_proxies: offlineCount,
        before_bytes: totalProxyBytes,
        cap_bytes: targetCapBytes,
        after_bytes: evicted.remaining_bytes,
        evicted_copies: evicted.copies,
        evicted_bytes: evicted.bytes,
        eviction_ms: evictionMs,
        cap_enforced: capEnforced,
        held_intact: heldIntact,
        offline_intact: offlineIntact,
        lru_order_exact: lruOrderExact,
      },
      ok,
    };
  } finally {
    agent?.destroy();
    await d?.stop();
  }
}

// ---------- Human-Readable Output ----------

function printHuman(report) {
  console.log(`cut0 real-size benchmark (${report.mode} mode, commit ${report.environment.commit ?? 'unknown'}, Node ${report.environment.node})`);
  console.log(`total wall time: ${report.total_ms} ms | overall ok: ${report.ok}`);
  const s = report.sections;
  if (s.startup) {
    console.log(`\n[startup] ok=${s.startup.ok} events=${s.startup.events} db=${s.startup.db_mb} MB`);
    console.log(`  fast-path cold median: ${s.startup.fast_path_median_ms} ms (runs: ${s.startup.fast_path_runs_ms.join(', ')} ms; <250ms=${s.startup.fast_path_under_250ms})`);
    console.log(`  --verify-full: ${s.startup.verify_full_ms} ms | view-tamper repair: ${s.startup.tampered_view_recovery_ms} ms -> post-repair fast-path: ${s.startup.post_repair_fast_path_ms} ms | chain-tamper refused: ${s.startup.tampered_chain_refused}`);
  }
  if (s.fcp) {
    console.log(`\n[fcp] ok=${s.fcp.ok} media=${s.fcp.media_count} projects=${s.fcp.project_count} timeline=${s.fcp.timeline_s} s obs=${s.fcp.observations}`);
    console.log(`  copy=${s.fcp.copy_ms} ms read=${s.fcp.read_ms} ms import=${s.fcp.import_ms} ms film=${s.fcp.film_ms} ms stills_cold=${s.fcp.stills_batch_cold_ms} ms stills_warm=${s.fcp.stills_batch_warm_ms} ms scene_ranges=${s.fcp.scene_ranges_ms} ms`);
  }
  if (s.reads) {
    console.log(`\n[reads] ok=${s.reads.ok} scenes=${s.reads.scenes} all_under_30ms=${s.reads.all_under_30ms} class_p=${s.reads.class_p_protected} holds=${s.reads.holds_protected} bound=${s.reads.bound_scope_protected}`);
    for (const [name, m] of Object.entries(s.reads.paths)) {
      console.log(`  ${name.padEnd(18)} cold=${String(m.cold_ms).padStart(6)} ms  warm_med=${String(m.warm_median_ms).padStart(5)} ms  <30ms=${m.under_30ms}`);
    }
  }
  if (s.rulings) {
    console.log(`\n[rulings] ok=${s.rulings.ok} standing_noes=${s.rulings.standing_noes}`);
    console.log(`  broken cold=${s.rulings.broken_cold_ms} ms warm_hit=${s.rulings.broken_warm_hit_median_ms} ms warm_branch=${s.rulings.broken_warm_branch_median_ms} ms warm_pass=${s.rulings.broken_warm_pass_median_ms} ms`);
    console.log(`  relay  cold=${s.rulings.relay_cold_ms} ms warm=${s.rulings.relay_warm_median_ms} ms refusal=${s.rulings.relay_refusal_ms} ms (refused=${s.rulings.relay_refusal_enforced}, intact=${s.rulings.cache_intact_after_refusal})`);
  }
  if (s.held_mute) {
    console.log(`\n[held_mute] ok=${s.held_mute.ok} duration=${s.held_mute.clip_duration_s} s ranges=${s.held_mute.ranges_count}`);
    console.log(`  proxy=${s.held_mute.proxy_ms} ms (${s.held_mute.realtime_x}x realtime, ${s.held_mute.per_10min_s} s per 10 min) max_held_amp=${s.held_mute.max_held_amplitude} unheld_peak=${s.held_mute.unheld_peak_amplitude}`);
  }
  if (s.unattended) {
    console.log(`\n[unattended] ok=${s.unattended.ok} scenes=${s.unattended.scenes} exports=${s.unattended.exported_versions} wall=${s.unattended.total_batch_ms} ms`);
    console.log(`  digest cold=${s.unattended.digest_cold_ms} ms warm=${s.unattended.digest_warm_median_ms} ms restart=${s.unattended.restart_recovery_ms} ms keep_awake_orphans=${!s.unattended.keep_awake_zero_orphans} chain=${s.unattended.chain_ok} views=${s.unattended.views_clean}`);
  }
  if (s.scale10k) {
    const sc = s.scale10k;
    console.log(`\n[scale10k] ok=${sc.ok} clips=${sc.clips} seed=${sc.seed_ms} ms peak_rss=${sc.memory.peak_rss_mb} MB peak_heap=${sc.memory.peak_heap_mb} MB`);
    console.log(`  incremental ingest (${sc.incremental_ingest.clips} clips): total=${sc.incremental_ingest.total_ms} ms (${sc.incremental_ingest.per_clip_ms} ms/clip, p50=${sc.incremental_ingest.p50_ms} ms, p95=${sc.incremental_ingest.p95_ms} ms)`);
    for (const [name, m] of Object.entries(sc.queries)) {
      console.log(`  ${name.padEnd(18)} cold=${String(m.cold_ms).padStart(7)} ms  p50=${String(m.p50_ms).padStart(6)} ms  p95=${String(m.p95_ms).padStart(6)} ms`);
    }
    const scans = Object.entries(sc.query_plans).filter(([, p]) => p.has_table_scan).map(([k]) => k);
    console.log(`  query_plans table_scans=${scans.length ? scans.join(',') : 'none'}`);
    const ev = sc.proxy_eviction;
    console.log(`  proxy_eviction: ${ev.evicted_copies}/${ev.total_proxies} evicted in ${ev.eviction_ms} ms (${ev.before_bytes} -> ${ev.after_bytes} B, cap=${ev.cap_bytes} B, cap_ok=${ev.cap_enforced}, held_ok=${ev.held_intact}, offline_ok=${ev.offline_intact}, lru_ok=${ev.lru_order_exact})`);
  }
}

// ---------- Main ----------

async function main() {
  const parsed = parseArgs(process.argv.slice(2));
  if (parsed.error) {
    console.error(`error: ${parsed.error}\n${usage()}`);
    process.exit(2);
  }
  const { opts } = parsed;
  if (opts.help) {
    console.log(usage());
    process.exit(0);
  }

  const wanted = opts.only ?? ALL_SECTIONS;
  const want = (s) => wanted.includes(s);
  let commit = null;
  try { commit = execFileSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: ROOT, encoding: 'utf8' }).trim(); } catch { /* not a git checkout */ }

  let workDir;
  if (opts.dir) {
    fs.mkdirSync(opts.dir, { recursive: true, mode: 0o700 });
    workDir = fs.mkdtempSync(path.join(opts.dir, 'bench-'));
  } else {
    workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cut0-bench-realsize-'));
  }
  fs.chmodSync(workDir, 0o700);
  workDir = fs.realpathSync(workDir);

  const cleanup = () => {
    if (!opts.keep && workDir && fs.existsSync(workDir)) {
      fs.rmSync(workDir, { recursive: true, force: true });
    }
  };

  const tStart = performance.now();
  const sections = {};
  try {
    const wantCore = want('startup') || want('reads') || want('rulings');
    let coreOut = {};
    if (wantCore) {
      coreOut = await runCoreBench(workDir, {
        quick: opts.quick,
        port: opts.port,
        wantStartup: want('startup'),
        wantReads: want('reads'),
        wantRulings: want('rulings'),
      });
    }
    if (want('startup')) sections.startup = coreOut.startup;
    if (want('fcp')) sections.fcp = await runFcpBench(workDir, { quick: opts.quick, port: opts.port });
    if (want('reads')) sections.reads = coreOut.reads;
    if (want('rulings')) sections.rulings = coreOut.rulings;
    if (want('held_mute')) sections.held_mute = await runHeldMuteBench(workDir, { quick: opts.quick });
    if (want('unattended')) sections.unattended = await runUnattendedBench(workDir, { port: opts.port });
    if (want('scale10k')) sections.scale10k = await runScale10kBench(workDir, { quick: opts.quick, port: opts.port });
  } finally {
    cleanup();
  }

  const allOk = Object.values(sections).every((s) => s?.ok === true);
  const report = {
    ok: allOk,
    mode: opts.quick ? 'quick' : 'full',
    port: opts.port,
    total_ms: r2(performance.now() - tStart),
    environment: {
      commit,
      node: process.version,
      platform: process.platform,
      arch: process.arch,
      cpus: os.cpus().length,
      cpu_model: os.cpus()[0]?.model ?? null,
      mem_gb: Math.round(os.totalmem() / (1024 ** 3)),
      loadavg: os.loadavg().map(r2),
    },
    sections,
  };

  if (opts.json) console.log(JSON.stringify(report, null, 2));
  else printHuman(report);
  process.exit(allOk ? 0 : 1);
}

main().catch((e) => {
  console.error(e?.stack || String(e));
  process.exit(1);
});
