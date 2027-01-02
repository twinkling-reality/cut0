// His whole walk with a real daemon made from this tree: from the film, with the keys only and then
// with the mouse only, he opens a version, sees that a shot he liked is gone, asks for it back, locks
// the part and keeps two shots; after a reload all of it is still there; then a new version comes
// that loses one kept shot and changes the locked part, and the page says both before anything plays.
// Two versions come from a followed folder and one is cut0's own; a passkey is enrolled, so each act
// is confirmed as any other act of his is. What each act takes in presses is counted and held.
// Temp data, made-up clips and names, a free port from 4931 up, nothing followed but this test's
// folder. The stand-in the other keep tests use answers with the keys the daemon's reads have.
// CUT0_SHOTS_SHOTS=<folder> keeps the pictures.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { launchChrome, CHROME } from './cdp.mjs';
import { makeCanvasMedia } from './canvas-harness.mjs';
import { openPage } from './shots-made.mjs';
import { PAGE_SAYS, CUT_OFF, madeKeptFilm, madeKeeper } from './keeps-made.mjs';
import { startTestDaemon, boardGet, ownerPost, mint, tool, tmpDir, request, bearer } from './helpers.mjs';
import { DAEMON, extractorActor } from '../src/store.mjs';
import { contentId } from '../src/media.mjs';

const skip = process.env.CUT0_TEST_CHROME === '0' ? 'CUT0_TEST_CHROME=0' : !fs.existsSync(CHROME) && 'Google Chrome is not installed';
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
const SHOTS = process.env.CUT0_SHOTS_SHOTS ?? null;
const P = 'harbour';
const ok = (r, status = [200, 201]) => { assert.ok([].concat(status).includes(r.status), `${r.status} ${r.text}`); return r.json; };

async function freePort(from = 4931) {
  for (let port = from; port < 4999; port++) {
    const free = await new Promise((resolve) => {
      const s = net.createServer();
      s.once('error', () => resolve(false));
      s.listen(port, '127.0.0.1', () => s.close(() => resolve(true)));
    });
    if (free) return port;
  }
  throw new Error('no free port from 4931 to 4998');
}

// The film: Crossing with First crossing (10 shots) and Slower crossing after it (9 shots: the gull
// shot he liked is gone), both files in a followed folder; Market with one version of cut0's own,
// which plays none of Crossing's moments (a kept shot another part plays is not missing).
const CLIPS = { boat: 'c1', gull: 'c2', rope: 'c3', deck: 'c4' };
const at = (media, from, to, what, extra = {}) => ({ media: `${media}.mp4`, in: from, out: to, what, why: `${what}, for the pace`, ...extra });
const FIRST = [
  at('boat', 0, 1.5, 'Boat leaves the quay'), at('rope', 0, 1.2, 'Rope let go'), at('gull', 0.5, 2, 'Gull turns its head', { liked: { said: 'in the first talk', quote: 'the gull is the best part' } }),
  at('deck', 0, 1.4, 'Boots on the deck'), at('boat', 2, 3.5, 'Wake behind the boat'), at('rope', 2, 3, 'Rope coiled'), at('gull', 3, 4.2, 'Gull takes off'),
  at('deck', 2, 3.6, 'Child at the rail'), at('boat', 4.5, 6, 'Island in the haze'), at('deck', 4.2, 5.6, 'Ramp comes down'),
];
const SLOWER = [...FIRST.slice(0, 2), ...FIRST.slice(3)];
// The new one: the child at the rail (kept) is gone, the boots (kept) end 0.4 s sooner, the ramp comes first.
const TIGHTER = [SLOWER[0], SLOWER[8], SLOWER[1], { ...SLOWER[2], out: 1 }, SLOWER[3], SLOWER[4], SLOWER[5], SLOWER[7], at('boat', 6.2, 7.4, 'Spray over the bow')];

async function film() {
  const work = tmpDir('shots9-work');
  // The made-up clips lie where the daemon may serve them from: inside its own data folder.
  const dataDir = tmpDir('shots9');
  const clips = await makeCanvasMedia(path.join(dataDir, 'store'));
  const d = await startTestDaemon('shots9', { dataDir, port: await freePort(), workFolders: false, workFoldersSettleMs: 0, claudeProjects: tmpDir('shots9-claude'), claudeCode: false, fcpWatch: false });
  const owned = async (what, body) => ok(await ownerPost(d, what, { project: P, ...body }), 201);
  d.store.createProject(DAEMON, { id: P, title: 'Harbour morning' });
  const ids = {};
  for (const [name, file] of Object.entries(CLIPS)) {
    fs.copyFileSync(path.join(clips, `${file}.mp4`), path.join(clips, `${name}.mp4`));
    ids[name] = (await contentId(path.join(clips, `${name}.mp4`))).id;
    d.store.recordAsset(extractorActor('probe', 'ffprobe', 'test'), P, { id: ids[name], path: path.join(clips, `${name}.mp4`), type: 'video', probe: { duration: 8, width: 640, height: 360, fps: 24, rate: '24' } });
  }
  const scenes = {};
  for (const name of ['Crossing', 'Market']) {
    await owned('scene', { action: 'add', name });
    scenes[name] = d.store.sceneRows(P).find((r) => r.name === name).id;
  }
  const save = async (version, after, line, list) => {
    let rec = 0;
    const shots = list.map((s, i) => { const n = Math.round((s.out - s.in) * 24); const one = { num: String(i + 1), ...s, rec: [rec, rec + n] }; rec += n; return one; });
    fs.writeFileSync(path.join(work, `crossing-${version.split(' ')[0].toLowerCase()}.json`), JSON.stringify({ part: 'crossing', version, ...(after ? { after } : {}), line, fps: 24, shots }));
    d.workFolders.tick(); await d.workFolders.idle(); d.workFolders.tick();
    const found = d.store.listBranches({ project: P }).filter((b) => b.label.toLowerCase().includes(version.toLowerCase()));
    assert.equal(found.length, 1, `${version} became one version: ${d.store.listBranches({ project: P }).map((b) => b.label)}`);
    return found[0].id;
  };
  await owned('work_folder', { folder: work, on: true });
  const first = await save('First crossing', null, 'The whole crossing as it was filmed.', FIRST);
  const slower = await save('Slower crossing', 'First crossing', 'Fewer pictures, each held longer.', SLOWER);
  const maker = await mint(d, 'lane-maker', ['read', 'propose']);
  const own = ok(await tool(d, maker, 'propose', { project: P, branches: [{ scene: scenes.Market, label: 'Stalls first', rationale: 'The stalls before the faces', ranges: [{ asset: ids.deck, in: 5.8, out: 7.8 }, { asset: ids.gull, in: 5, out: 6.5 }] }] }), 201).records.branches[0];
  return { d, owned, save, ids, scenes, maker, first, slower, own, read: async (what) => ok(await boardGet(d, what)) };
}

// A page on the real board, with a passkey enrolled on its own virtual key; every press he makes is
// counted, by the keys and by the mouse.
const codeOf = (link) => new URL(link).hash.replace(/^#code=/, '');
async function signedIn(chrome, d, [width, height]) {
  const p = await openPage(chrome, `${d.bootstrap}`, { width, height }, SHOTS);
  await p.wait("return document.querySelector('.chapters') && document.fonts.status === 'loaded'", 30000);
  const n = { pressed: 0 };
  const key = async (k, settle = 200) => { n.pressed++; await p.key(k, settle); };
  const click = async (js) => {
    const spot = await p.ev(`const e = ${js}; if (!e) return null; const r = e.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2];`);
    assert.ok(spot, `there is something to press: ${js}`);
    n.pressed++;
    await p.tab.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: spot[0], y: spot[1] });
    for (const type of ['mousePressed', 'mouseReleased']) await p.tab.send('Input.dispatchMouseEvent', { type, x: spot[0], y: spot[1], button: 'left', clickCount: 1 });
    await pause(250);
  };
  const says = async () => { const s = await p.ev(PAGE_SAYS); assert.deepEqual(s.odd, []); assert.ok(s.commands.length <= 4, `${s.commands}`); return s; };
  const until = async (what, f) => { let s; for (let i = 0; i < 100; i++) { s = await says().catch(() => null); if (s && f(s)) return s; await pause(100); } assert.fail(`${what}: ${JSON.stringify(s)}`); };
  // How many presses an act took.
  const counted = async (act) => { const was = n.pressed; await act(); return n.pressed - was; };
  return { p, key, click, says, until, counted };
}
// A passkey on the page's own virtual key, as the page in Settings asks for one: from here on every act of his is
// confirmed with it.
const ENROL = `
  const post = async (path, body) => { const r = await fetch(path, { method: 'POST', headers: { 'content-type': 'application/json', ...(window.made ? { 'x-cut0-session': window.made } : {}) }, body: JSON.stringify(body) }); return { status: r.status, body: await r.json() }; };
  window.made = (await post('/api/session', { code: CODE })).body.session;
  const begin = await post('/api/owner/passkey/begin', {});
  const cred = await navigator.credentials.create({ publicKey: PublicKeyCredential.parseCreationOptionsFromJSON(begin.body.publicKey) });
  return (await post('/api/owner/passkey/finish', { response: cred.toJSON() })).status;`;
// Every key a read gives, as paths; a list's entries share one, and an id used as a key is '*'.
const keysOf = (v, at = '', out = new Set()) => {
  if (Array.isArray(v)) v.forEach((x) => keysOf(x, `${at}[]`, out));
  else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) { const to = `${at}.${k}`; out.add(to); keysOf(x, to, out); }
  return out;
};

const GULL = { what: 'Gull turns its head', says: 'Put back shot 3 of First crossing, which Slower crossing lost.' };
const CLOCK = /^By you, \d\d:\d\d$/;
// What each act takes, on this film. From the film to the version's page is one act of its own.
const PRESSES = {
  keys: { open: 2, 'ask back': 3, lock: 2, 'keep two': 9, 'new version': 1 },
  mouse: { open: 2, 'ask back': 3, lock: 2, 'keep two': 4, 'new version': 1 },
};
const cmd = (id) => `document.querySelector('.shots-view .frame-command[data-command="${id}"]')`;
const tile = (n) => `document.querySelector('.sv-tile[data-i="${n - 1}"]')`;
const row = (name) => `[...document.querySelectorAll('.sv-groups .grp-row')].find((e) => e.querySelector('.grp-text')?.textContent === '${name}')`;

async function walk(chrome, how, size, t) {
  const f = await film();
  const { d } = f;
  try {
    const s = await signedIn(chrome, d, size);
    const took = {};
    const act = async (name, steps) => { took[name] = await s.counted(steps); };
    const keys = how === 'keys';
    assert.equal(await s.p.ev(ENROL.replace('CODE', JSON.stringify(codeOf(d.bootstrap)))), 201, 'a passkey is enrolled');
    const proof = (kind) => d.store.db.prepare('SELECT payload FROM events WHERE kind = ? ORDER BY id DESC LIMIT 1').get(kind);
    await s.p.wait("return [...document.querySelectorAll('.card.part .card-name')].some((e) => e.textContent === 'Crossing')");
    await pause(800);

    // The version's page: what is gone is first, in its own colour.
    await act('open', async () => {
      // Its part, which stands as its newest version while none is in the film, then that version's shots.
      if (keys) { await s.key('down', 700); await s.key('enter', 500); }
      else {
        await s.click("document.querySelector('.chapters .card.part')");
        await pause(700);
        await s.click("document.querySelector('.film-known [data-command=shots]')");
      }
    });
    const rest = await s.until('the version', (x) => x.name === 'Slower crossing' && x.gone.length === 1);
    // What is gone stands in the top line, in its short words where a narrow window leaves no room for all of them (kept.js).
    const told = (said, full, short) => assert.ok(said === full || (size[0] < 1200 && said === short), `${size.join(' by ')}: ${said}`);
    assert.deepEqual([rest.gone, rest.topFault.length, rest.rows], [['Gone, liked'], 1, ['Slower crossing | 9', 'First crossing | 10']]); told(rest.topFault[0], 'a liked shot is gone', 'liked shot gone');
    // A version without a movie of its own plays here too: Play is among the four, and Versions gives way.
    if (keys) assert.deepEqual(rest.commands, ['←→ Shots', 'Space Play', 'K Lock', 'Esc Film']);

    // Put that back.
    await act('ask back', async () => {
      if (keys) { await s.key('left'); await s.key('b', 500); } else { await s.click("document.querySelector('.sv-tile[data-gone=\"0\"]')"); await s.click(cmd('askback')); }
      const panel = (await s.until('the panel', (x) => x.panel && x.panel.hint !== 'Add Words')).panel;
      assert.deepEqual([panel.about, panel.sends, panel.hint], [GULL.what, GULL.says, 'Add words for the next chat that asks cut0'], 'a lane has called cut0 and is on no part: whoever asks next');
      assert.equal((await f.read(`/api/board/asks?project=${P}&status=open`)).asks.length, 0, 'nothing is sent by opening it');
      if (keys) await s.key('enter'); else await s.click(cmd('send'));
    });
    const asked = await s.until('asked back', (x) => x.gone[0] === 'Gone, asked back' && x.facts['Waits For']);
    assert.match(asked.facts['Asked back'], /^\d\d:\d\d$/);
    assert.equal(asked.facts['Waits For'], 'The next chat that asks cut0');
    const ask = (await f.read(`/api/board/asks?project=${P}&status=open`)).asks[0];
    assert.deepEqual([ask.text, ask.shot_back.clip, ask.shot_back.in_s, ask.shot_back.out_s], [GULL.says, f.ids.gull, 0.5, 2]);
    const sent = JSON.parse(proof('agent_ask').payload);
    assert.equal(sent.owner.proof.type, 'passkey', 'confirmed as his other acts are');
    // What the file says of the shot stays on his side: not in what he sent, nor in what an agent gets.
    assert.ok(!JSON.stringify(sent).includes('for the pace'), 'not sent');
    const heard = JSON.stringify(ok(await tool(d, f.maker, 'brief', { project: P })));
    assert.ok(heard.includes(GULL.says), 'the next chat that asks cut0 gets the ask');
    assert.ok(!heard.includes('for the pace'), 'and not the reason in the file');

    // This part stays as it is.
    await act('lock', async () => {
      if (keys) { await s.key('left'); await s.key('k'); } else { await s.click(row('Slower crossing')); await s.click(cmd('lock')); }
    });
    await s.until('locked', (x) => x.rows[0] === 'Slower crossing | Locked');
    // These two stay: the boots and the child at the rail.
    await act('keep two', async () => {
      if (keys) {
        for (let i = 0; i < 3; i++) await s.key('right', 90);
        await s.key('k');
        for (let i = 0; i < 4; i++) await s.key('right', 90);
        await s.key('k');
      } else for (const n of [3, 7]) { await s.click(tile(n)); await s.click(cmd('keep')); }
    });
    for (let i = 0; i < 60 && (await f.read(`/api/board/keeps?project=${P}`)).kept_shots.length < 2; i++) await pause(100);
    const held = await f.read(`/api/board/keeps?project=${P}`);
    assert.deepEqual([held.kept_shots.map((k) => [k.clip, k.in_s, k.out_s]).sort(), held.locked_parts.map((l) => l.version)], [[[f.ids.deck, 0, 1.4], [f.ids.deck, 2, 3.6]].sort(), [f.slower]]);
    if (!keys) await s.p.shot(`${size.join('x')}-real-kept`);

    // Come back later.
    await s.p.ev('window.gone = 1; return 1;');
    await s.p.tab.send('Page.navigate', { url: `${d.origin}/?project=${P}&view=shots&version=${f.slower}` });
    await s.p.wait("return !window.gone && document.querySelector('.sv-tile')", 20000);
    const again = await s.until('all of it after a reload', (x) => x.gone[0] === 'Gone, asked back' && x.film[7]?.includes('Kept'));
    assert.deepEqual([again.film[3], again.film[7], again.rows[0]], ['0:03 Kept', '0:08 Kept', 'Slower crossing | Locked']);
    assert.match(again.facts.Locked, CLOCK);
    if (keys) await s.p.shot(`${size.join('x')}-real-rest`);

    // An agent saves a new version of the part while the page is open.
    const tighter = await f.save('Tighter crossing', 'Slower crossing', 'The ramp first, and less of everything.', TIGHTER);
    await s.until('it is in the list by itself', (x) => x.rows[0]?.startsWith('Tighter crossing'));
    await act('new version', async () => { if (keys) await s.key('up'); else await s.click(row('Tighter crossing')); });
    const v = await s.until('what it broke', (x) => x.name === 'Tighter crossing' && x.gone.length);
    assert.deepEqual(v.gone, ['Gone, kept'], 'the worst first, with nothing played'); told(v.topFault[0], 'a kept shot is gone', 'kept shot gone');
    assert.match(v.film[4], /Kept, shorter$/);
    assert.match(v.facts.Changed, /^(\d+, 1 you kept is shorter|1, you kept it)$/);
    assert.equal(v.facts.Locked, 'Changed here');
    assert.deepEqual(await s.p.ev(CUT_OFF), []);
    assert.equal(await s.p.ev("return [...document.querySelectorAll('video')].filter((e) => !e.paused).length;"), 0);
    await s.p.shot(`${size.join('x')}-real-new-version-${how}`);
    // The engine gives what the page says.
    const read = await f.read(`/api/board/shots?project=${P}&version=${tighter}`);
    const lock = read.keeps.locked[0];
    assert.ok(lock.changes > 0 && lock.version === f.slower, 'the locked part is changed');
    // On the film what is known of that version says it too; the others say what they did.
    if (keys) await s.key('esc', 500); else await s.click(cmd('film'));
    // The page was loaded on the shots, so no part was open behind them: its part is opened.
    await s.p.wait("return !document.querySelector('.shots-view') && document.querySelector('.chapters .card.part')");
    if (keys) await s.key('enter', 700); else await s.click("document.querySelector('.chapters .card.part')");
    await s.p.wait("return /^2 kept shots are gone or shorter: /.test(document.querySelector('.film-known .reading-question')?.textContent ?? '')");
    await pause(600);
    assert.deepEqual(await s.p.ev("return [...document.querySelectorAll('.card.version .card-end.waits')].map((e) => e.textContent);"), [], 'the others say nothing');
    assert.equal(await s.p.ev("return /\\b1 (?!needs you)[a-z]+s\\b/.test(document.querySelector('.chapters').innerText) ? document.querySelector('.chapters').innerText : '';"), '', 'one of a thing is said as one');
    await s.p.shot(`${size.join('x')}-real-film`);
    if (keys) {
      await s.key('enter', 400);
      await s.until('back on it', (x) => x.name === 'Tighter crossing' && x.gone.length === 1);
      await s.key('left');
      const gone = await s.until('the kept one that went', (x) => x.inHand === 'gone 1');
      assert.deepEqual([gone.name, gone.sub, gone.commands.at(-2)], ['Child at the rail', 'Gone since Slower crossing', 'B Ask for It Back']);
      assert.match(gone.facts.Kept, CLOCK);
      // Asked for too, by its keep; taken back by the same key.
      await s.key('b', 400); await s.key('enter');
      await s.until('waits', (x) => x.gone[0] === 'Gone, asked back');
      assert.deepEqual((await f.read(`/api/board/asks?project=${P}&status=open`)).asks.length, 2);
      await s.key('b');
      await s.until('taken back', (x) => x.gone[0] === 'Gone, kept' && x.commands.at(-2) === 'B Ask for It Back');
      // The gull comes back in the newest cut: the page shows it as any shot and nothing waits.
      const back = await f.save('Wider crossing', 'Slower crossing', 'The gull again.', FIRST);
      await s.until('the next one', (x) => x.rows[0]?.startsWith('Wider crossing'));
      await s.key('up');
      const w = await s.until('with the gull', (x) => x.name === 'Wider crossing' && Object.keys(x.film).length === 10);
      assert.deepEqual([w.gone, /asked|Waits/.test(JSON.stringify(w))], [[], false]);
      assert.equal(w.film[8], '0:09 Kept', 'and the child at the rail, kept as before');
      assert.equal((await f.read(`/api/board/asks?project=${P}&status=open`)).asks.length, 0, `answered by ${back}`);
      // Let go and unlocked from where they were made, then the new one breaks nothing.
      for (let i = 0; i < 2; i++) await s.key('down');
      await s.until('the slower one', (x) => x.name === 'Slower crossing' && x.film[3] === '0:03 Kept');
      await s.key('k');
      for (let i = 0; i < 3; i++) await s.key('right', 90);
      await s.key('k');
      for (let i = 0; i < 4; i++) await s.key('right', 90);
      await s.key('k');
      for (let i = 0; i < 60; i++) { const k = await f.read(`/api/board/keeps?project=${P}`); if (!k.kept_shots.length && !k.locked_parts.length) break; await pause(100); }
      await s.key('up');
      const free = await s.until('nothing broken', (x) => x.name === 'Tighter crossing' && x.gone.length && !/kept|Kept|lock/i.test(JSON.stringify([x.gone, x.film, x.top, x.facts])));
      assert.deepEqual(free.gone, ['Gone']);

      // The file of a version he locked and kept a shot of is saved again without that shot: his own
      // rows say so in the read's words, in ink; nothing calls it a change to a locked part.
      await s.key('k');
      await s.until('locked as the tighter one', (x) => x.rows.includes('Tighter crossing | Locked'));
      for (let i = 0; i < 9; i++) await s.key('right', 90);
      await s.key('k');
      await s.until('the spray is kept', (x) => x.name === 'Spray over the bow' && x.film[9] === '0:10 Kept' && CLOCK.test(x.facts.Kept));
      for (let i = 0; i < 60 && (await f.read(`/api/board/keeps?project=${P}`)).locked_parts.length + (await f.read(`/api/board/keeps?project=${P}`)).kept_shots.length < 2; i++) await pause(100);
      await f.save('Tighter crossing', 'Slower crossing', 'The ramp first, and less of everything.', TIGHTER.slice(0, 8));
      await s.until('the new save', (x) => x.gone[0] === 'Gone, kept' && Object.keys(x.film).length === 8);
      await s.key('down', 400); await s.key('up', 400);
      const SINCE = /^By you, \d\d:\d\d, changed since you said this$/;
      const saved = await s.until('it says so', (x) => x.name === 'Tighter crossing' && SINCE.test(x.facts.Locked));
      assert.ok(!saved.faults.some(([k]) => k === 'Locked') && !saved.top.includes('locked part'), `nothing is wrong with the lock: ${saved.top}`);
      await s.p.shot(`${size.join('x')}-real-saved-again`);
      await s.key('left');
      const spray = await s.until('the spray that went', (x) => x.inHand === 'gone 1');
      assert.deepEqual([spray.name, spray.sub, spray.facts['Was At'], spray.faults], ['Spray over the bow', 'Gone', undefined, []]);
      assert.match(spray.facts.Kept, SINCE);
      await s.key('b', 400);
      assert.equal((await s.until('what will be sent', (x) => x.panel)).panel.sends, 'Put back shot 9 of Tighter crossing, which it lost since I kept it.');
      await s.key('enter');
      await s.until('asked for', (x) => x.gone[0] === 'Gone, asked back');
      await s.key('b');
      await s.until('and not', (x) => x.gone[0] === 'Gone, kept');
      // Unlocked; the spray stays kept, to be put back.
      await s.key('left'); await s.key('k');
      await s.until('unlocked', (x) => !x.rows.some((r) => /Locked/.test(r)));

      // One of cut0's own, in another part: kept and locked the same way.
      const own = await s.p.ev(`history.replaceState(null, '', '/?project=${P}&view=shots&version=${f.own}'); location.reload(); return 1;`);
      assert.equal(own, 1);
      await pause(500);
      await s.p.wait("return document.querySelector('.sv-tile')", 20000);
      await s.until('cut0\'s own', (x) => x.name === 'Stalls first' && x.film[2]);
      await s.key('k');
      await s.until('locked', (x) => x.rows.includes('Stalls first | Locked'));
      await s.key('right'); await s.key('k');
      await s.until('kept', (x) => x.film[1] === '0:00 Kept');
      const now = await f.read(`/api/board/keeps?project=${P}`);
      assert.deepEqual([now.kept_shots.map((k) => k.from.version), now.locked_parts.map((l) => l.version)], [[tighter, f.own], [f.own]]);

      // The stand-in of the other tests answers in these shapes: every key it gives is one the daemon gives.
      const made = madeKeptFilm();
      const keeper = madeKeeper(made, { kept: [{ version: 'b14', shot: 3 }, { version: 'b14', shot: 9 }], locked: [{ version: 'b14' }] });
      made.arrive();
      keeper.found();
      const real = new Set();
      for (const one of [held, now]) keysOf(one, '', real);
      const given = keysOf(keeper.keeps());
      assert.deepEqual([...given].filter((k) => !real.has(k)), [], 'the keeps read');
      const broke = keysOf(read.keeps);
      assert.deepEqual([...keysOf(keeper.shots({ version: 'b21', shots: [] }).keeps)].filter((k) => !broke.has(k)), [], 'what a version breaks');
    }
    assert.deepEqual(took, PRESSES[how], `presses by the ${how}`);
    t.diagnostic(`${size.join(' by ')}, by the ${how}: ${Object.entries(took).map(([k, n]) => `${k} ${n}`).join(', ')}`);
    assert.deepEqual(s.p.errors, []);
    await s.p.close();
  } finally { await d.stop(); }
}

test('the whole walk on a real daemon, with the keys only', { skip, timeout: 600000 }, async (t) => {
  const chrome = await launchChrome();
  try { await walk(chrome, 'keys', [1380, 800], t); } finally { await chrome.close(); }
});
test('the whole walk on a real daemon, with the mouse only', { skip, timeout: 600000 }, async (t) => {
  const chrome = await launchChrome();
  try { await walk(chrome, 'mouse', [1100, 700], t); } finally { await chrome.close(); }
});
