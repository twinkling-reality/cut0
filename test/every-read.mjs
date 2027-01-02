// Every address, tool and route an agent can read, each with every value its names may take in the made-up
// private film (private-made.mjs). The addresses come from the lists agents are given and from the
// source, so a new read falls in by itself; all it may need is a value for a name in its address that no
// other read has (VALUES), and `missing` says so.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { bearer, request, tool } from './helpers.mjs';
import { ACT_KINDS } from '../src/act-records.mjs';

const SRC = path.join(import.meta.dirname, '..', 'src');

// Each question on a connection of its own. cut0 closes one that was idle for five seconds, and as both sides are this one
// process, which reads thousands of answers, it can take a closed one again before it has heard so (ECONNRESET).
http.globalAgent = new http.Agent({ keepAlive: false });

// { addresses(), calls(), missing }: missing holds the names no value is known for, once both were asked.
// films: the projects that are asked about. more: values for a name beside its own.
export async function everyRead(d, film, { films = ['film', 'other'], more = {} } = {}) {
  // Every id there is, from every table and view with one. The view named comments holds nothing: it is
  // what stops an older cut0 (log-format.mjs).
  const { db } = d.store;
  const ids = new Set();
  for (const { name } of db.prepare("SELECT name FROM sqlite_master WHERE type IN ('table', 'view') AND name NOT LIKE 'sqlite_%' AND NOT (type = 'view' AND name = 'comments')").all()) {
    if (!db.prepare(`SELECT 1 FROM pragma_table_info('${name}') WHERE name = 'id'`).get()) continue;
    for (const { id } of db.prepare(`SELECT DISTINCT id FROM "${name}" LIMIT 400`).all()) if (typeof id === 'string' && /^[a-z0-9_.-]{1,64}$/i.test(id)) ids.add(id);
  }
  const like = (re) => [...ids].filter((x) => re.test(x));
  const versions = [...like(/^b\d+$/), film.sequence];
  const scenes = like(/^sc\d+$/);
  const assets = [film.a, film.b, film.song, film.sequence, ...(film.more ?? [])];
  const on = ['true', 'false'];
  // An answer says back what it was asked, so only folders that hold more than what is held are named here.
  const folders = [...new Set(d.store.db.prepare("SELECT asset, path FROM asset_paths WHERE path LIKE '/%'").all().filter((r) => d.store.heldOf(r.asset) !== true).map((r) => path.basename(path.dirname(r.path))))];
  const VALUES = {
    id: [...ids], project: films, asset: assets, in: ['0', '1'], out: ['2', '3'], scene: scenes, part: scenes, a: versions, b: film.against ?? versions, version: versions,
    sequence: [film.sequence], song: [film.song], batch: like(/^bt\d+$/), identity: ['harbour'], role: ['music', 'story'], view: ['brief', 'precedents', 'decisions', 'glossary', 'bible'], rule: like(/^q\d+$/), before: ['1', '1000000'],
    compare_to: [...versions, ...like(/^rt\d+$/)], reference: assets, clip: ['0', '1', ...assets], run: like(/^r\d+$/), run_a: film.runs, run_b: [...film.runs].reverse(), t: ['1'], at_s: ['0', '1'], from: ['0'], to: ['4'], from_s: ['0'], to_s: ['4'], start_s: ['0'], end_s: ['4'],
    folder: folders, since: ['1d'], max_s: ['3'], split_s: ['0.2'], duck_db: ['6'], target_shot_s: ['1'], window_s: ['1'], loudness_lu: ['1'], limit: ['50'], min_score: ['1'],
    in_film: on, missing_only: on, speech_aware: on, split_edits: on, duck_music: on, include_measured: on, include_history: on, checked: on, compare: on, no_speech: on, clipping: on, stutter: on, shot_change: on, unused: on, dedupe_near: on, people_has: ['A', 'A,B'],
    min_aesthetics: ['0'], min_lufs: ['-60'], max_lufs: ['0'], min_motion: ['0'], max_motion: ['1'],
    // Words every private text holds beside its own, and the kinds and names that go with them.
    q: ['softly', 'loudly'], text: ['softly', 'loudly', 'what does it sound like, softly'], phrasings: [['softly', 'loudly']], speech_q: ['softly'], vlm_q: ['softly'], visual_q: ['softly'], seen: ['softly'], sound: ['softly'], topics: [['softly']],
    person: ['person-1'], speaker: ['speaker-1'], takes: on, partly: on, kind: ['payoff', 'mood', 'rule', 'pick', 'note', ...ACT_KINDS], label: ['softly'], source: ['owner', 'agent'], analyzer: ['fcp-library', 'speech'], layer: ['speech'], concept: ['j-cut'],
    camera_motion: ['static'], framing: ['wide'], camera: ['any'], device: ['any'], not_seen: ['softly'], no_clipping: on, has_stutter: on, extractor: ['cut0.speech'], faces: on, place: ['softly', 'harbour'], day: ['2026-01-01'], sort: ['climax', 'time'], vlm_backend: ['local'], prefix: [films[0]],
    name: ['speech.text', 'fcp.name', 'fcp.placement'], predicate: ['mood', 'scene.role', 'scene.line', 'film.premise', 'owner.words'], status: ['open', 'answered', 'all', 'live'], author: ['owner', 'maker'], decision: like(/^d\d+$/), branch: like(/^b\d+$/),
    clips: [[{ asset: film.a, in: 0, out: 2, why: 'it opens calmly' }]], question: ['softly'], count: [1], every: [1],
    after: [1, 0], long: ['1', '3'], most: ['2'], instead_of: [1], need: ['softly'], model: ['any'], max_bytes: [1024 * 1024], cut: [...versions, 'harbour-v1'], what: ['said', 'shots', 'tried', 'decided', 'left'], about: ['softly', 'loudly'], pieces: [{ words: ['softly'] }, { words: ['loudly'], people: '1' }], album: [{ names: ['softly.mov', 'loudly.mov'] }, { names: ['softly'], folder: 'made-up' }, { count: 1, folder: 'softly' }],
    sheet: [true], by: ['agent'], score: ['1'], idea: ['softly', 'the film opens softly', 'the ending, loudly'], film: ['harbour', 'softly'],
    at: ['0', '1,2'], for: [...versions, 'softly', 'harbour'], on: ['0', '1'], then: [film.song],
    heading: ['parts', 'music'], story: [`film 25 fps\n${film.a}, 0-1.5\n${film.b}, 0-1.5, hear`, `${film.a}, "softly"`], lists: [[]], cut_list: on,
  };
  for (const [name, values] of Object.entries(more)) VALUES[name] = [...(VALUES[name] ?? []), ...values];
  const rpc = async (method) => {
    const r = await request(`${d.api}/mcp`, { method: 'POST', body: { jsonrpc: '2.0', id: 1, method, params: {} }, headers: { ...bearer(film.maker), 'mcp-protocol-version': '2025-06-18' } });
    return r.json.result;
  };
  const lists = { templates: (await rpc('resources/templates/list')).resourceTemplates, plain: (await rpc('resources/list')).resources, tools: (await rpc('tools/list')).tools };

  const missing = new Set();
  const valuesOf = (name, listed) => {
    const v = VALUES[name] ?? (listed?.length ? listed : null);
    if (!v) missing.add(name);
    return v ?? [];
  };
  // Every way an address's names are filled in.
  const filled = (template) => {
    let out = [''];
    for (const part of template.split(/(\{[a-z_]+\})/)) {
      const name = /^\{([a-z_]+)\}$/.exec(part)?.[1];
      out = name ? out.flatMap((x) => valuesOf(name).map((v) => x + encodeURIComponent(v))) : out.map((x) => x + part);
    }
    return out;
  };

  function addresses() {
    const out = new Set(lists.plain.map((r) => r.uri));
    const listed = new Set([...out].map((u) => /^cut0:\/\/([a-z-]+)/.exec(u)[1]));
    for (const t of lists.templates) {
      listed.add(/^cut0:\/\/([a-z-]+)/.exec(t.uriTemplate)[1]);
      const asked = [...`${t.description}`.matchAll(/[?&]([a-z0-9_]+)=([a-z0-9_]+(?:\|[a-z0-9_]+)+)?/g)].map((m) => [m[1], m[2]?.split('|')]);
      const uris = filled(t.uriTemplate);
      // Every two things it takes together, once.
      const first = asked.map(([name, listedValues]) => [name, valuesOf(name, listedValues)[0]]).filter(([, v]) => v !== undefined);
      for (const [i, [n, v]] of first.entries()) for (const [m, w] of first.slice(i + 1)) if (n !== m) out.add(`${uris[0]}?${n}=${encodeURIComponent(v)}&${m}=${encodeURIComponent(w)}`);
      for (const uri of uris) {
        out.add(uri);
        for (const [name, listedValues] of asked) for (const v of [...(listedValues ?? []), ...valuesOf(name, listedValues)]) out.add(`${uri}?${name}=${encodeURIComponent(v)}`);
      }
    }
    // Addresses the code answers that the list does not name.
    const kinds = new Set();
    for (const f of fs.readdirSync(SRC, { recursive: true })) {
      if (!f.endsWith('.mjs') || f.startsWith('ui')) continue;
      for (const m of fs.readFileSync(path.join(SRC, f), 'utf8').matchAll(/cut0:(?:\/\/|\\\/\\\/)(?:\(([a-z|-]+)\)|([a-z-]+))/g)) for (const k of (m[1] ?? m[2]).split('|')) if (k) kinds.add(k);
    }
    for (const k of kinds) if (!listed.has(k)) for (const x of [...ids, ...films, 'person-1']) out.add(`cut0://${k}/${encodeURIComponent(x)}`);
    return [...out];
  }
  // Every call of every tool that only reads, once with each thing it takes.
  function calls() {
    const out = [];
    for (const t of lists.tools.filter((x) => x.annotations?.readOnlyHint && !['read', 'read_many', 'frame_lookup', 'preview'].includes(x.name))) {
      const props = Object.keys(t.inputSchema.properties ?? {});
      const needs = Object.fromEntries((t.inputSchema.required ?? []).map((k) => [k, valuesOf(k)[0]]));
      const bases = [needs, ...(props.includes('project') ? [{ ...needs, project: films[0] }] : []), ...(props.includes('text') ? [{ ...needs, text: 'softly' }, { ...needs, text: 'softly', project: films[0] }] : [])];
      for (const base of bases) {
        out.push([t.name, base]);
        for (const k of props) for (const v of valuesOf(k, t.inputSchema.properties[k].enum)) out.push([t.name, { ...base, [k]: v }]);
      }
    }
    // What a chat's own program asks, which no agent is offered (agent-loop/): a session that starts, a
    // helper of it, one that goes on, and every version looked at.
    const who = { session: 'one', helper: 'two' };
    out.push(['turn_news', {}], ['turn_news', { session: 'three' }], ['session_brief', {}], ['session_brief', { session: 'one' }], ['session_brief', who], ['session_brief', { session: 'one', again: true }]);
    for (const version of VALUES.version) out.push(['version_faults', { version }], ['version_faults', { version, session: 'one' }]);
    return out;
  }
  return { addresses, calls, missing };
}

const pool = async (list, fn, wide = 8) => { let i = 0; await Promise.all(Array.from({ length: wide }, async () => { while (i < list.length) await fn(list[i++]); })); };
// Where this one process stood still for a minute, as on a Mac that is full, the server closes a connection it had just taken: its
// limit for the head of a question is over before it could read it. Nothing was answered, and a read may be asked again.
const read = async (...asked) => { for (let left = 5; ; left--) { try { return await tool(...asked); } catch (e) { if (e.code !== 'ECONNRESET' || !left) throw e; } } };
// What a key is answered, by the read that asked: { answers, broken }.
export async function given(on, token, uris, asks) {
  const answers = new Map();
  const broken = [];
  const parts = [];
  for (let i = 0; i < uris.length; i += 25) parts.push(uris.slice(i, i + 25));
  await pool(parts, async (part) => {
    for (let left = part; left.length;) {
      const r = await read(on, token, 'read_many', { uris: left, max_bytes: 1024 * 1024 });
      // One that fails, or is of a clip taken out of the film (410), stops all it was asked with: one by one.
      if (r.status >= 500 || r.status === 410) {
        for (const uri of left) { const one = await read(on, token, 'read', { uri }); answers.set(uri, one.text); if (one.status >= 500) broken.push(`${uri}: ${one.json?.line}`); }
        break;
      }
      assert.equal(r.status, 200, r.text.slice(0, 300));
      for (const x of r.json.results) answers.set(x.uri, JSON.stringify(x));
      assert.ok(r.json.results.length, 'read_many gave nothing');
      left = left.slice(r.json.results.length);
    }
  });
  await pool(asks, async ([name, args]) => {
    const asked = `${name} ${JSON.stringify(args)}`;
    const r = await read(on, token, name, args);
    answers.set(asked, r.text);
    if (r.status >= 500) broken.push(`${asked}: ${r.json?.line}`);
  });
  return { answers, broken };
}
