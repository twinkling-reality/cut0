// What a view of the board reads until it first stands does not grow with the film (src/board-slim.mjs,
// breakdown.mjs, findings.mjs, the short index of the clips in owner-views.mjs): a page at a time, and the
// same words and numbers the whole reads give. A made-up film on a cut0 of its own, in headless Chrome.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { startTestDaemon, boardGet, waitFor } from './helpers.mjs';
import { tempDir } from './temp-folder.mjs';
import { launchChrome, CHROME } from './cdp.mjs';
import { makeRealSize } from './real-size-made.mjs';
import { DAEMON, OWNER, extractorActor } from '../src/store.mjs';
import { checkDraft } from '../src/learning.mjs';

const CLIPS = 320;
const KB = 1000;
const d = await startTestDaemon('page-weight', { dataDir: `${tempDir('page-weight')}/data`, claudeCode: false, fcpWatch: false, fcpBases: false, backup: false, loadLimit: 0.0001, pollMs: 5000 });
after(() => d.stop());
makeRealSize(d.store, { project: 'film', size: { clips: CLIPS, parts: 4, versions: 4, shots: 12, rules: 8, reads: 2 } });
// Six people, two in every fourth clip, each with the numbers of a face.
{
  let seed = 5;
  const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296 - 0.5; };
  const people = Array.from({ length: 6 }, () => Array.from({ length: 64 }, rnd));
  const ids = d.store.db.prepare("SELECT id FROM assets WHERE type = 'video' ORDER BY event").all().map((r) => r.id);
  d.store.ownerSetting({ project: 'film', name: 'vision.faces', value: true });
  d.store.atomic(() => ids.forEach((asset, n) => {
    if (n % 4) return;
    const run = d.store.startRun(extractorActor('faces', 'Vision', '1'), 'film', { asset, params: {} });
    d.store.observe(run, [{ name: 'vision.faces', class: 'P', about: { asset }, value: { frames: [0, 1, 2].map((t) => ({ t, faces: [n % 6, (n + 1) % 6].map((who, i) => ({ box: [0.1 + i * 0.5, 0.2, 0.2, 0.3], capture_quality: 0.6, print: people[who].map((x) => Math.round((x + rnd() * 0.02) * 1e4) / 1e4) })) })) } }]);
  }));
  for (const measure of ['footage.repeat', 'clip.adjacent', 'sound.level_jump', 'camera.clash', 'cut.beat', 'placeholder.done']) {
    const payload = checkDraft(d.store.db, 'film', { measure, text: `rule for ${measure}` });
    d.store.appendEvents([{ env: { ...OWNER, project: 'film', ref: (id) => `q${id}`, class: 'D' }, kind: 'check', payload }]);
  }
}
const get = async (p, q = '') => { const r = await boardGet(d, `/api/board/${p}?project=film${q}`); assert.equal(r.status, 200, `${p}${q}: ${r.text.slice(0, 200)}`); return r; };
const pages = async (p, q, key, limit) => { const out = []; for (;;) { const r = await get(p, `${q}&offset=${out.length}&limit=${limit}`); out.push(...r.json[key]); if (!r.json[key].length || out.length >= r.json.total) return out; } };

test('who and what is seen, a page of a list at a time, says what the whole read says', async () => {
  const whole = await get('presence');
  const sum = await get('breakdown');
  assert.ok(sum.body.length < 5 * KB, `${sum.body.length} bytes for the first of it`);
  assert.equal(sum.json.duration_s, whole.json.film.duration_s);
  assert.deepEqual(sum.json.parts.map((x) => x.id).sort(), whole.json.parts.map((x) => x.id).sort());
  for (const side of ['film', 'unused']) {
    for (const kind of ['people', 'objects', 'places']) {
      const list = await pages('breakdown', `&list=${side}:${kind}`, 'items', 3);
      const want = whole.json[side][kind];
      assert.deepEqual(list.map((x) => x.id).sort(), want.map((x) => x.id).sort(), `${side}:${kind}`);
      assert.equal(sum.json.counts[`${side}:${kind}`], want.length, `${side}:${kind}`);
      const own = (x) => (side === 'film' ? x.film.seconds : x.unused);
      for (const x of list) assert.equal(own(x), want.find((w) => w.id === x.id).seconds, `${side}:${kind} ${x.id}`);
      assert.deepEqual(list.map(own), list.map(own).sort((a, b) => b - a), 'most time first');
    }
  }
  assert.ok(sum.json.counts.people >= 6, JSON.stringify(sum.json.counts));
  // Each person with the picture the whole read gives for them, when it gives one.
  const everyone = [];
  for (const side of ['film', 'unused']) for (const who of (await get('breakdown', `&list=${side}:people&limit=100`)).json.items) {
    const of = whole.json[side].people.find((x) => x.id === who.id)?.sample_still?.of;
    assert.deepEqual(who.still ?? null, of ? [of.asset, of.in, of.out] : null, who.id);
    everyone.push(who);
  }
  assert.ok(everyone.some((x) => x.still && x.box), 'somebody has a picture');
  for (const q of ['&list=nothing', '&list=people', '&list=film:people&limit=9999', '&list=film:people&offset=x']) assert.equal((await boardGet(d, `/api/board/breakdown?project=film${q}`)).status, 422, q);
});

test("the checks' findings, a check at a time, are the whole read's", async () => {
  const whole = (await get('continuity')).json;
  const sum = (await get('findings')).json;
  assert.ok(sum.checks.length > 5, JSON.stringify(sum.checks));
  const all = new Set((whole.findings ?? []).map((x) => JSON.stringify(x)));
  let found = 0;
  for (const [check, n] of sum.checks) {
    const list = await pages('findings', `&check=${check}`, 'findings', 50);
    assert.equal(list.length, n, check);
    found += list.filter((x) => all.has(JSON.stringify(x))).length;
    if (!n) continue;
    const first = (await get('findings', `&check=${check}&limit=1`)).json;
    assert.equal(first.places.length, n, `${check}: where each stands comes with the first page`);
  }
  assert.ok(found > 0, 'the made-up film has findings');
});

test('the story without its checks is the whole story with them left out', async () => {
  const strip = (x) => (Array.isArray(x) ? x.map(strip) : x && typeof x === 'object' ? Object.fromEntries(Object.entries(x).filter(([k]) => k !== 'checks').map(([k, v]) => [k, strip(v)])) : x);
  const still = (x) => JSON.parse(JSON.stringify(x).replace(/([?&](?:exp|sig)=)[^"&]+/g, '$1'));
  const less = await get('story', '&without=checks');
  const whole = await get('story');
  assert.match(whole.text, /"checks":/);
  assert.deepEqual(still(less.json), still(strip(whole.json)));
});

test('every clip is listed in a short line, and told by its id as the whole list tells it', async () => {
  const whole = (await get('media', '&limit=1000')).json;
  const index = await get('media', '&index=1');
  assert.deepEqual(index.json.clips.map((c) => c[0]), whole.assets.map((a) => a.id), 'the same clips in the same order');
  assert.ok(index.body.length < whole.assets.length * 60 + 2 * KB, `${index.body.length} bytes for ${whole.assets.length} clips`);
  const some = whole.assets.slice(7, 12);
  assert.deepEqual((await get('media', `&ids=${some.map((a) => a.id).join(',')}`)).json.assets, some);
  const fewer = (await get('media', `&ids=${some.map((a) => a.id).join(',')}&fields=id,label&without=facets`)).json;
  assert.deepEqual(fewer.assets, some.map((a) => ({ id: a.id, label: a.label })));
  const said = (await get('speech-meta', '&clips=1')).json;
  assert.deepEqual(Object.keys(said.clips).sort(), ['background', 'to_camera']);
});

test('the board: each page, and each part of Footage, first stands on less than 300 KB, whatever the film holds', { skip: fs.existsSync(CHROME) ? false : 'Google Chrome is not here', timeout: 300000 }, async () => {
  // What is there once it stands, and what is pressed for it on the page before.
  const view = (name) => `.frame-view[data-view=${name}]`;
  const heading = (key) => `.pg-groups .grp-strip[data-section=${key}]`;
  const STANDS = {
    film: ["document.querySelectorAll('#board .plane:not(.first) *').length > 20"],
    footage: ["document.querySelectorAll('.library .lib-cell').length > 5", 'film', view('footage')],
    people: ["document.querySelector('.bd-cell, .bd-line')", 'footage', heading('people')],
    techniques: ["document.querySelector('.techniques .tq-cell, .techniques .tq-line')", 'footage', heading('techniques')],
    settings: ["document.querySelectorAll('.settings .st-row').length > 2", 'film', view('settings')],
    review: ["document.querySelectorAll('.review-page .grp-row').length > 1", null, '&view=review'],
  };
  const chrome = await launchChrome();
  try {
    const tab = await chrome.tab();
    const errors = [];
    const got = new Map();
    tab.on('Runtime.exceptionThrown', (p) => errors.push(p.exceptionDetails?.exception?.description ?? p.exceptionDetails?.text));
    tab.on('Network.responseReceived', (p) => { if (p.response.url.includes('/api/board/')) got.set(p.requestId, { url: p.response.url, bytes: 0 }); });
    tab.on('Network.dataReceived', (p) => { const g = got.get(p.requestId); if (g) g.bytes += p.dataLength; });
    await tab.send('Network.enable');
    await tab.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
    const stands = (view) => waitFor(() => tab.evaluate(`!!(${STANDS[view][0]})`).catch(() => false), { everyMs: 20 });
    // Nothing more comes for a second.
    const quiet = async () => { for (let last = -1, at = Date.now(); Date.now() - at < 15000;) { const n = [...got.values()].reduce((s, g) => s + g.bytes, 0); if (n === last) return; last = n; await new Promise((r) => setTimeout(r, 1000)); } };
    const kb = () => { const list = [...got.values()].filter((g) => !g.url.includes('/stills')); return [list.reduce((s, g) => s + g.bytes, 0) / KB, list.sort((a, b) => b.bytes - a.bytes).slice(0, 4).map((g) => `${Math.round(g.bytes / KB)} KB ${new URL(g.url).pathname}`).join(', ')]; };
    await tab.navigate(d.bootstrap);
    await stands('film');
    await quiet();
    // From the film to the page it is reached from, all of that in; then only what the press itself reads is counted.
    const go = async (name) => {
      const [, from, press] = STANDS[name];
      if (from) { await go(from); await stands(from); await quiet(); }
      got.clear();
      if (from) await tab.evaluate(`document.querySelector('${press}').click()`);
      else await tab.send('Page.navigate', { url: `${d.origin}/?project=film${press ?? ''}` });
    };
    for (const view of Object.keys(STANDS)) {
      await go(view);
      await stands(view);
      const [weight, most] = kb();
      assert.ok(weight < 300, `${view}: ${Math.round(weight)} KB read before it stood (${most})`);
    }
    // A film with footage in which nothing is cut yet: its first page, which is read again and again
    // while a folder comes in.
    d.store.createProject(DAEMON, { id: 'fresh', title: 'Fresh' });
    d.store.atomic(() => {
      for (let i = 0; i < 600; i++) d.store.recordAsset(extractorActor('probe', 'ffprobe', '1'), 'fresh', { id: `a${String(i).padStart(16, '0')}`, path: `/made-up/fresh/clip_${i}.mov`, type: 'video', probe: { type: 'video', bytes: 1000, width: 1920, height: 1080, duration: 8, duration_exact: '240/30', fps: 30, rate: '30', codec: 'h264' } });
    });
    got.clear();
    await tab.send('Page.navigate', { url: `${d.origin}/?project=fresh` });
    await waitFor(() => tab.evaluate("!!document.querySelector('.before .line-field')").catch(() => false), { everyMs: 20 });
    await quiet();
    const [weight, most] = kb();
    assert.ok(weight < 100, `nothing cut yet: ${Math.round(weight)} KB read (${most})`);
    assert.deepEqual(errors, []);
  } finally { await chrome.close(); }
});
