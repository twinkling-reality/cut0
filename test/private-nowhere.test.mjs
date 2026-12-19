// What the owner has not shared is in no answer an agent gets. A made-up film holds one private text of
// every kind, each with a word of its own (private-made.mjs), and every address, tool and route an
// agent can read is read with keys that may not see them. The addresses come from the lists agents are
// given and from the source, so a new read falls in by itself; all it may need is a value for a name in
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test, before, after } from 'node:test';
import { bearer, mint, ownerPost, request, startTestDaemon, tool } from './helpers.mjs';
import { makePrivateFilm, PRIVATE } from './private-made.mjs';
import { tempDir } from './temp-folder.mjs';
import { ACT_KINDS } from '../src/act-records.mjs';
import { DAEMON } from '../src/store.mjs';

const SRC = path.join(import.meta.dirname, '..', 'src');
// The film, and its twin: the same film in which the private texts say other things.
let d, film, twin, ids, VALUES, lists;

const share = async (on, project, words, value) => {
  for (const [name, v] of [['share.speech', words], ['share.private', value]]) {
    const r = await ownerPost(on, 'setting', { project, name, value: v });
    assert.equal(r.status, 201, r.text);
  }
};
const key = (on, lane, project = null, classes = ['D', 'P']) => on.store.mintToken(DAEMON, { lane, scopes: ['read', 'propose'], classes, budget: { calls_per_minute: 100000, ...(project ? { project } : {}) } }).token;
// Who reads: an agent of no film, the lane that made the versions, an agent of this film and of another.
const READERS = { 'an agent of no film': ['stranger'], 'the lane that made the versions': ['maker'], 'an agent of this film': ['inside', 'film'], 'an agent of another film': ['outside', 'other'], 'a chat with work in another film': ['guest'], 'a chat connected to this film': ['chat'] };

before(async () => {
  const dir = tempDir('private-nowhere');
  const start = async (name) => {
    const on = await startTestDaemon(name, { dataDir: path.join(dir, name, 'data'), keyDir: path.join(dir, name, 'keys'), claudeProjects: path.join(dir, 'none') });
    const made = await makePrivateFilm(on, dir, { twin: name === 'twin' }).catch(async (e) => { await on.stop(); throw e; });
    // Another film shares everything: that says nothing of this one.
    await share(on, 'other', true, true);
    return { ...made, d: on };
  };
  film = await start('film');
  d = film.d;
  twin = await start('twin');

  // Every id there is, from every table and view with one. The view named comments holds nothing: it is
  // what stops an older cut0 (log-format.mjs).
  const { db } = d.store;
  ids = new Set();
  for (const { name } of db.prepare("SELECT name FROM sqlite_master WHERE type IN ('table', 'view') AND name NOT LIKE 'sqlite_%' AND NOT (type = 'view' AND name = 'comments')").all()) {
    if (!db.prepare(`SELECT 1 FROM pragma_table_info('${name}') WHERE name = 'id'`).get()) continue;
    for (const { id } of db.prepare(`SELECT DISTINCT id FROM "${name}" LIMIT 400`).all()) if (typeof id === 'string' && /^[a-z0-9_.-]{1,64}$/i.test(id)) ids.add(id);
  }
  const like = (re) => [...ids].filter((x) => re.test(x));
  const versions = [...like(/^b\d+$/), film.sequence];
  const scenes = like(/^sc\d+$/);
  const assets = [film.a, film.b, film.song, film.sequence];
  const on = ['true', 'false'];
  VALUES = {
    id: [...ids], project: ['film', 'other'], asset: assets, in: ['0', '1'], out: ['2', '3'], scene: scenes, part: scenes, a: versions, b: versions, version: versions,
    sequence: [film.sequence], song: [film.song], batch: like(/^bt\d+$/), identity: ['harbour'], role: ['music', 'story'], view: ['brief', 'precedents', 'decisions', 'glossary', 'bible'], rule: like(/^q\d+$/), before: ['1000000'],
    compare_to: [...versions, ...like(/^rt\d+$/)], reference: assets, clip: ['0', '1'], run: like(/^r\d+$/), run_a: film.runs, run_b: [...film.runs].reverse(), t: ['1'], from: ['0'], to: ['4'], from_s: ['0'], to_s: ['4'], start_s: ['0'], end_s: ['4'],
    max_s: ['3'], split_s: ['0.2'], duck_db: ['6'], target_shot_s: ['1'], window_s: ['1'], loudness_lu: ['1'], limit: ['50'], min_score: ['1'],
    in_film: on, missing_only: on, speech_aware: on, split_edits: on, duck_music: on, include_measured: on, include_history: on, checked: on, compare: on, no_speech: on, clipping: on, stutter: on, shot_change: on,
    min_aesthetics: ['0'], min_lufs: ['-60'], max_lufs: ['0'], min_motion: ['0'], max_motion: ['1'],
    // Words every private text holds beside its own, and the kinds and names that go with them.
    q: ['softly', 'loudly'], text: ['softly', 'loudly', 'what does it sound like, softly'], phrasings: [['softly', 'loudly']], speech_q: ['softly'], vlm_q: ['softly'], visual_q: ['softly'], seen: ['softly'], sound: ['softly'], topics: [['softly']],
    person: ['person-1'], speaker: ['speaker-1'], kind: ['payoff', 'mood', 'rule', 'pick', 'note', ...ACT_KINDS], label: ['softly'], source: ['owner', 'agent'], analyzer: ['fcp-library', 'speech'], layer: ['speech'], concept: ['j-cut'],
    camera_motion: ['static'], framing: ['wide'], camera: ['any'], day: ['2026-01-01'], sort: ['climax', 'time'], vlm_backend: ['local'], prefix: ['film'],
    name: ['speech.text', 'fcp.name', 'fcp.placement'], predicate: ['mood', 'scene.role', 'scene.line', 'film.premise', 'owner.words'], status: ['open', 'answered', 'all', 'live'], author: ['owner', 'maker'], decision: like(/^d\d+$/), branch: like(/^b\d+$/),
    clips: [[{ asset: film.a, in: 0, out: 2, why: 'it opens calmly' }]], question: ['softly'], count: [1], every: [1],
    after: [0], model: ['any'], max_bytes: [1024 * 1024],
  };
  const rpc = async (method) => {
    const r = await request(`${d.api}/mcp`, { method: 'POST', body: { jsonrpc: '2.0', id: 1, method, params: {} }, headers: { ...bearer(film.maker), 'mcp-protocol-version': '2025-06-18' } });
    return r.json.result;
  };
  lists = { templates: (await rpc('resources/templates/list')).resourceTemplates, plain: (await rpc('resources/list')).resources, tools: (await rpc('tools/list')).tools };
});
after(async () => { await d?.stop(); await twin?.d.stop(); });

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
  for (const k of kinds) if (!listed.has(k)) for (const x of [...ids, 'film', 'other', 'person-1']) out.add(`cut0://${k}/${encodeURIComponent(x)}`);
  return [...out];
}
// Every call of every tool that only reads, once with each thing it takes.
function calls() {
  const out = [];
  for (const t of lists.tools.filter((x) => x.annotations?.readOnlyHint && !['read', 'read_many', 'frame_lookup', 'preview'].includes(x.name))) {
    const props = Object.keys(t.inputSchema.properties ?? {});
    const needs = Object.fromEntries((t.inputSchema.required ?? []).map((k) => [k, valuesOf(k)[0]]));
    const bases = [needs, ...(props.includes('project') ? [{ ...needs, project: 'film' }] : []), ...(props.includes('text') ? [{ ...needs, text: 'softly' }, { ...needs, text: 'softly', project: 'film' }] : [])];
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

const pool = async (list, fn, wide = 8) => { let i = 0; await Promise.all(Array.from({ length: wide }, async () => { while (i < list.length) await fn(list[i++]); })); };
// What a key is answered, by the read that asked: { answers, broken }.
async function given(on, token, uris, asks) {
  const answers = new Map();
  const broken = [];
  const parts = [];
  for (let i = 0; i < uris.length; i += 25) parts.push(uris.slice(i, i + 25));
  await pool(parts, async (part) => {
    for (let left = part; left.length;) {
      const r = await tool(on, token, 'read_many', { uris: left, max_bytes: 1024 * 1024 });
      if (r.status >= 500) {
        for (const uri of left) { const one = await tool(on, token, 'read', { uri }); answers.set(uri, one.text); if (one.status >= 500) broken.push(`${uri}: ${one.json?.line}`); }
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
    const r = await tool(on, token, name, args);
    answers.set(asked, r.text);
    if (r.status >= 500) broken.push(`${asked}: ${r.json?.line}`);
  });
  return { answers, broken };
}
// The private words in these answers, each with the first three reads that gave it.
function found(answers, kept = null) {
  const out = new Map();
  for (const [asked, text] of answers) for (const w of new Set((text.match(PRIVATE) ?? []).map((x) => x.toLowerCase()))) if (!kept || kept.has(w)) out.set(w, [...(out.get(w) ?? []), asked]);
  return out;
}
const report = (words) => [...words].sort().map(([w, at]) => `${w}: ${at.slice(0, 3).join('  ')}`);
const timeless = (text) => text.replace(/\b(show|send)-[0-9a-f]{16}\b/g, '$1-ID').replace(/"heard":"[0-9a-f-]{36}"/g, '"heard":"ID"').replace(/http:\/\/(127\.0\.0\.1|localhost):\d+/g, 'HERE').replace(/\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?Z/g, 'WHEN').replace(/"([a-z_]*_ms|ms|elapsed_s|load|rate_per_min)":(null|[\d.]+)/g, '"$1":0');
function apart(one, other) {
  const a = timeless(one), b = timeless(other);
  if (a === b) return null;
  let i = 0;
  while (a[i] === b[i]) i++;
  return `${a.slice(Math.max(0, i - 60), i + 60)}  <>  ${b.slice(Math.max(0, i - 60), i + 60)}`;
}

test('nothing private is in any answer to an agent it was not shared with, and no answer tells what was kept', { timeout: 600000 }, async () => {
  const uris = addresses(), asks = calls();
  assert.deepEqual([...missing], [], 'say in VALUES what these names take, so that the reads that have them are read too');
  const wrong = {};
  for (const [who, [lane, project]] of Object.entries(READERS)) {
    const { answers, broken } = await given(d, key(d, lane, project), uris, asks);
    const other = await given(twin.d, key(twin.d, lane, project), uris, asks);
    assert.ok([...answers.values()].filter((x) => !/"error":"refused"/.test(x)).length > 200, `${who} read too little`);
    // The chat's own program is answered in words, so what it is not told is kept, not unasked.
    if (lane === 'chat') for (const [ask, says] of [['session_brief {"session":"one"}', /cut0 keeps the record of this film/], [`version_faults {"version":"${film.v1}"}`, /cut0 (checked|finds)/], ['turn_news {}', /Decided since/]]) assert.match(answers.get(ask), says, ask);
    const words = found(answers);
    if (lane === 'maker') for (const w of film.reasons) words.delete(w);
    const own = (text) => (lane === 'maker' ? text.replace(/spoken (loudly|quietly)/g, '') : text);
    const told = [...answers].filter(([asked]) => lane !== 'maker' || !asked.includes('loudly')).map(([asked, text]) => [asked, apart(own(text), own(other.answers.get(asked) ?? ''))]).filter(([, x]) => x).map((x) => x.join(': '));
    if (words.size) wrong[`${who} was given`] = report(words);
    if (told.length) wrong[`${who} can tell the film from its twin`] = told.slice(0, 40);
    if (broken.length) wrong[`${who}: broken reads`] = broken;
  }
  assert.deepEqual(wrong, {});
});

// The same film once its owner shares it. The lane that made the versions reads everything first, so
// that an answer saved for it and given to another shows.
for (const [words, others] of [[true, true], [true, false], [false, true]]) {
  const said = [words && 'what is said', others && 'private records'].filter(Boolean).join(' and ');
  test(`shared ${said} reach the film's agents and those of no film, and neither a key that reads no class P nor an agent of another film`, { timeout: 600000 }, async () => {
    const keys = (on) => ({ ...Object.fromEntries(Object.entries(READERS).map(([who, [lane, project]]) => [who, key(on, lane, project)])), 'a key that reads no class P': key(on, 'capped', null, ['D']), 'a chat of this film that reads no class P': key(on, 'capped-chat', null, ['D']), 'a key of this film that reads no class P': key(on, 'capped-film', 'film', ['D']) });
    const [mine, theirs] = [keys(d), keys(twin.d)];
    for (const on of [d, twin.d]) await share(on, 'film', words, others);
    const uris = addresses(), asks = calls();
    const order = ['the lane that made the versions', ...Object.keys(mine).filter((x) => x !== 'the lane that made the versions')];
    const wrong = {};
    for (const who of order) {
      const { answers, broken } = await given(d, mine[who], uris, asks);
      const got = found(answers, film.kinds);
      if (broken.length) wrong[`${who}: broken reads`] = broken;
      // Roles are listed by who was last heard from, so the twin hears from this one too.
      await tool(twin.d, theirs[who], 'brief', { project: 'film' });
      if (who === 'a chat connected to this film' && others) assert.match(answers.get('turn_news {}'), new RegExp(PRIVATE.source), 'its news holds what is shared with it');
      if (['an agent of another film', 'a chat with work in another film', 'a key that reads no class P', 'a key of this film that reads no class P', 'a chat of this film that reads no class P'].includes(who)) {
        if (got.size) wrong[`${who} was given`] = report(got);
        const other = await given(twin.d, theirs[who], uris, asks);
        const told = [...answers].map(([asked, text]) => [asked, apart(text, other.answers.get(asked) ?? '')]).filter(([, x]) => x).map((x) => x.join(': '));
        if (told.length) wrong[`${who} can tell the film from its twin`] = told.slice(0, 40);
      } else if (words && others) {
        const never = [...film.kinds].filter((w) => !got.has(w) && !(film.toOneLane.has(w) && who !== 'the lane that made the versions'));
        if (never.length) wrong[`${who} never got`] = never;
      } else {
        const wide = [...got.keys()].filter((w) => film.ofSpeech.has(w) !== words);
        if (wide.length) wrong[`${who} was given what is not shared`] = report(new Map(wide.map((w) => [w, got.get(w)])));
      }
    }
    assert.deepEqual(wrong, {});
  });
}
