// Every read an agent does without saying how much it wants fits in one answer of a chat, on a film of
// 900 clips and 54 versions, and what is left out is counted and can be read on to its end
// (read-parts.mjs says where the 30,000 characters come from).
import assert from 'node:assert/strict';
import test, { after, before } from 'node:test';
import { bearer, mint, request, startTestDaemon, tool } from './helpers.mjs';
import { makeRealSize, SIZE } from './real-size-made.mjs';
import { extractorActor } from '../src/store.mjs';

const CEILING = 30000;
let d; let film; let token; let long;
const read = async (uri) => { const r = await tool(d, token, 'read', { uri }); assert.equal(r.status, 200, `${uri}: ${r.text.slice(0, 300)}`); return { length: r.text.length, json: r.json }; };
const leftOuts = (x, at = []) => (x && typeof x === 'object' ? Object.entries(x).flatMap(([k, v]) => [...(/_left_out$/.test(k) && v?.read ? [{ path: at, key: k.replace(/_left_out$/, ''), ...v }] : []), ...leftOuts(v, [...at, k])]) : []);

before(async () => {
  d = await startTestDaemon('read-ceiling', { workFolders: false, claudeCode: false, fcpWatch: false });
  film = makeRealSize(d.store, { size: { ...SIZE, clips: 900, described: 880 } });
  token = await mint(d, 'cutter', ['read', 'propose', 'post']);
  // One clip that was left running: two hours, looked at each second.
  long = 'a00000000000000ff';
  const probe = extractorActor('probe', 'ffprobe', '1');
  const vision = extractorActor('vision', 'Vision', '1');
  d.store.recordAsset(probe, 'film', { id: long, path: '/made-up/long/one.mov', type: 'video', probe: { type: 'video', bytes: 1000, width: 1920, height: 1080, duration: 7200, duration_exact: '7200', fps: 30, rate: '30', frames: 216000, codec: 'hevc', audio: 'aac' } });
  d.store.atomic(() => d.store.observe(d.store.startRun(vision, 'film', { asset: long, params: { every_s: 1 } }), [{ name: 'vision.frames', value: { frames: Array.from({ length: 7200 }, (_, t) => ({ t, labels: [['outdoor', 0.8], [t % 9 ? 'sky' : 'sand', 0.6]], people: t % 5 ? 0 : 1, faces: 0, aesthetics: 0.2 })) } }]));
});
after(async () => { await d?.stop(); });

// Every address with the ids of the film in it, the longest there is of each kind.
async function addresses() {
  const list = async (method) => (await request(`${d.api}/mcp`, { method: 'POST', body: { jsonrpc: '2.0', id: 1, method, params: {} }, headers: { ...bearer(token), 'mcp-protocol-version': '2025-06-18' } })).json.result;
  const [b, a] = [film.versions.at(-1), film.versions.at(-2)];
  const val = { project: 'film', asset: long, in: '0', out: '7200', scene: film.scenes[0], part: film.scenes[0], a, b, version: b, song: film.song, sequence: b, view: 'brief', role: 'cutter', id: 'film' };
  const out = new Set(['cut0://projects', 'cut0://roles', 'cut0://identities', 'cut0://skills', `cut0://asset/${long}`, `cut0://asset/${film.clips[3].id}`, `cut0://asset/${film.song}`, `cut0://branch/${b}`]);
  for (const r of (await list('resources/list')).resources) out.add(r.uri);
  for (const t of (await list('resources/templates/list')).resourceTemplates) {
    if (/\{(?:batch|identity)\}|cut0:\/\/(?:asset|branch)\//.test(t.uriTemplate)) continue;
    const uri = t.uriTemplate.replace(/\{([a-z]+)\}/g, (_, k) => val[k]);
    out.add(uri.startsWith('cut0://resolve/') ? `${uri}?t=3` : uri);
  }
  for (const x of ['shots', 'edit-table', 'precedents', 'taste', 'readback', 'presence', 'explain']) out.add(`cut0://${x}/film`);
  for (const view of ['clips', 'takes', 'people', 'beats', 'concepts']) out.add(`cut0://footage/film?view=${view}`);
  for (const view of ['unused', 'around', 'duplicates', 'version', 'claims']) out.add(`cut0://ledger/film?view=${view}`);
  for (const view of ['brief', 'precedents', 'decisions', 'bible', 'glossary']) out.add(`cut0://md/film/${view}`);
  for (const o of d.store.listObservations({ asset: long, project: 'film', full: true })) out.add(`cut0://observation/${o.id}`);
  return [...out];
}

test('every read without a limit, and every tool asked the plain way, fits in one answer of a chat', async () => {
  const over = [];
  let some = 0;
  for (const uri of await addresses()) {
    const r = await tool(d, token, 'read', { uri });
    if (r.status !== 200) continue;
    some += 1;
    if (r.text.length > CEILING) over.push(`${uri}: ${r.text.length}`);
  }
  assert.ok(some > 50, `${some} addresses answered`);
  for (const [name, args] of [['brief', { project: 'film' }], ['lane_resume', {}], ['board_inbox', {}], ['find', { project: 'film', text: 'water' }], ['find', { project: 'film', type: 'asset', limit: 100 }], ['find', { project: 'film', type: 'observation', limit: 100 }],
    ['read_many', { uris: ['cut0://footage/film', 'cut0://facts/film', 'cut0://story/film', 'cut0://project/film'] }]]) {
    const r = await tool(d, token, name, args);
    assert.equal(r.status, 200, r.text.slice(0, 300));
    if (r.text.length > CEILING + 500) over.push(`${name} ${JSON.stringify(args)}: ${r.text.length}`);
  }
  assert.deepEqual(over, []);
});

test('what is left out is counted, and its address goes on where the answer ended, to the end', async () => {
  const walked = [];
  for (const uri of ['cut0://shots/film', 'cut0://edit-table/film', 'cut0://footage/film', 'cut0://footage/film?seen=water&view=clips', 'cut0://footage/film?view=beats', 'cut0://facts/film', 'cut0://moments/film', 'cut0://people-moments/film', 'cut0://speech-meta/film', 'cut0://project/film', 'cut0://places/film', 'cut0://explain/film', 'cut0://continuity/film', `cut0://asset/${long}`, `cut0://range/${long}/0-7200`]) {
    const first = await read(uri);
    const cut = leftOuts(first.json).filter((x) => x.read.includes('more='));
    for (const { path, key, count, read: address } of cut) {
      const shown = path.reduce((v, k) => v[k], first.json)[key];
      const seen = shown.map((x) => JSON.stringify(x));
      let next = address;
      for (let i = 0; next; i++) {
        const r = await read(next);
        assert.ok(r.length <= CEILING, `${next}: ${r.length}`);
        assert.ok(r.json[key].length, `${next} gives some`);
        seen.push(...r.json[key].map((x) => JSON.stringify(x)));
        // An entry too long for one answer is cut inside, and only then is there nothing after it here.
        next = r.json[`${key}_left_out`]?.read ?? null;
        if (i >= 12) { next = null; seen.push(...Array(r.json[`${key}_left_out`].count).fill('not walked')); }
      }
      assert.equal(seen.length, shown.length + count, `${uri} ${key}: ${shown.length} and ${count} more`);
      walked.push(`${uri} ${key}`);
    }
  }
  for (const want of ['cut0://shots/film shots', 'cut0://footage/film matches', 'cut0://facts/film facts', 'cut0://moments/film moments', 'cut0://project/film assets']) assert.ok(walked.includes(want), `${want}: ${walked.join(', ')}`);
  // No entry twice, none missing, in the order of the whole.
  const all = (await read('cut0://moments/film?limit=200')).json.moments.map((m) => m.id);
  const some = (await read('cut0://moments/film')).json;
  const after = (await read(some.moments_left_out.read)).json;
  assert.deepEqual([...some.moments, ...after.moments].map((m) => m.id).slice(0, 200), all.slice(0, some.moments.length + after.moments.length));
  assert.equal(some.line.split(' ')[0], String(some.moments.length), some.line);
});

test('a Markdown view is cut at a line, with the address of the next; an agent that says how much it wants gets it', async () => {
  const whole = []; let next = 'cut0://md/glossary';
  while (next) {
    const r = await read(next);
    assert.ok(r.length <= CEILING, `${next}: ${r.length}`);
    whole.push(r.json.markdown.replace(/\n\n\d+ more lines: read \S+$/, ''));
    next = r.json.markdown_left_out?.read ?? null;
  }
  assert.ok(whole.length > 1);
  assert.equal(whole.join('\n').match(/^## /gm).length, d.store.listConcepts().length, 'every concept once');
  assert.equal((await read('cut0://footage/film?limit=400')).json.matches.length, 400);
  assert.equal((await read('cut0://shots/film?limit=60&more=shots:40')).json.shots.length <= 60, true);
  const bad = await tool(d, token, 'read', { uri: 'cut0://footage/film?more=40' });
  assert.ok(bad.status === 422 && /more is <list>:<how many you have>/.test(bad.json.line), bad.text);
  const none = await tool(d, token, 'read', { uri: 'cut0://footage/film?more=clips:40' });
  assert.ok(none.status === 404 && /has no list clips/.test(none.json.line), none.text);
});
