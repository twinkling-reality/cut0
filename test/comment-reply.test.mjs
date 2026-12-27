// What an agent replies to the comments on a cut when it sends the next one: checked by cut0 kit and kept beside the cut,
// read there by the cut0 that runs, which then has the comment as answered, and shown under the comment on the Film page.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { CHROME, launchChrome } from './cdp.mjs';
import { boardGet, ownerPost, startTestDaemon, tool, waitFor } from './helpers.mjs';
import { tempDir } from './temp-folder.mjs';
import { DAEMON } from '../src/store.mjs';
import { EDIT_TABLE_COLUMNS } from '../src/edit-table.mjs';
import { initFilmKit } from '../src/kit/init.mjs';
import { saveProjectFormat } from '../src/work-folders/project-format.mjs';

const FPS = 24;
test('a comment is replied to with the next cut, and the reply stands under it there', { timeout: 110000 }, async (t) => {
  const dir = tempDir('cut0-comment-reply-');
  const footage = path.join(dir, 'footage');
  const film = path.join(dir, 'film');
  fs.mkdirSync(footage);
  const clip = Object.fromEntries(['navy', 'maroon', 'darkgreen', 'indigo', 'teal'].map((c) => {
    const file = path.join(footage, `${c}.mp4`);
    execFileSync('ffmpeg', ['-nostdin', '-v', 'error', '-y', '-f', 'lavfi', '-i', `color=c=${c}:s=320x180:r=${FPS}:d=6`, '-f', 'lavfi', '-i', 'sine=330:d=6', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', file]);
    return [c, file];
  }));
  initFilmKit(film, { title: 'Lake weekend', project: 'made', fps: String(FPS), parts: ['Weekend'] });
  const write = (...shots) => {
    let at = 0;
    const lines = shots.map(([color, from, to], i) => {
      const row = { kind: 'pic', row: `V${i + 1}`, media: path.basename(clip[color]), file: clip[color], src_in: from, src_out: to, rec_in: at, rec_out: at += (to - from) * FPS, lane: 0 };
      return EDIT_TABLE_COLUMNS.map((c) => row[c] ?? '').join('\t');
    });
    fs.writeFileSync(path.join(film, 'film/v1/WEEKEND.tsv'), `${[EDIT_TABLE_COLUMNS.join('\t'), ...lines].join('\n')}\n`);
  };
  const d = await startTestDaemon('comment-reply', { dataDir: path.join(dir, 'data'), keyDir: path.join(dir, 'keys'), workFolders: false, claudeCode: false, fcpWatch: false });
  t.after(() => d.stop());
  assert.equal((await tool(d, d.leadToken, 'ingest', { project: 'made', folder: footage })).status, 200);
  await waitFor(() => d.store.listAssets('made').length === 5);
  saveProjectFormat(d.store, DAEMON, 'made', { project_root: film, manifest: { path: 'film/v1/FILM.tsv' }, parts_dir: 'film/v1', sent_dir: 'film/v1/sent', last_sent_file: 'film/v1/LAST-SENT.txt', previews_dir: 'renders', fps: String(FPS), duration_basis: 'frames' });
  // As an agent sends one: by cut0 kit, a process of its own beside the cut0 that runs.
  const file = path.join(dir, 'replies.json');
  const send = async (name, replies = null) => {
    if (replies !== null) fs.writeFileSync(file, typeof replies === 'string' ? replies : JSON.stringify(replies));
    return new Promise((done) => { execFile(process.execPath, [path.join(import.meta.dirname, '../bin/cut0.mjs'), 'kit', 'send', film, '--name', name, '--told', `The shots stand another way in ${name}, so the lake is seen before the boats.`, ...(replies === null ? [] : ['--replies', file]), '--data', path.join(dir, 'data'), '--keys', path.join(dir, 'keys'), '--project', 'made'], (e, out, err) => done({ code: e?.code ?? 0, out: out.trim(), err: err.trim() })); });
  };
  const sent = (name) => { try { return JSON.parse(fs.readFileSync(path.join(film, 'film/v1/sent', name, 'SENT.json'), 'utf8')); } catch { return null; } };
  const say = async (text, at) => { const r = await ownerPost(d, 'precedent', { project: 'made', kind: 'note', scope: 'item', text, ...(at ? { origin: `watch:${at}` } : {}) }); assert.equal(r.status, 201, r.text); return d.store.listPrecedents({ project: 'made' }).find((p) => p.words?.text === text).id; };
  const notes = async () => Object.fromEntries((await boardGet(d, '/api/board/notes?project=made')).json.notes.map((n) => [n.id, n]));
  const openIn = async () => (await tool(d, d.leadToken, 'brief', { project: 'made' })).json.open_notes.map((n) => n.id).sort();
  const saidOn = async (name) => (await boardGet(d, `/api/board/film-cut?project=made&name=${name}`)).json.cut.said.map(({ id, t: at, text, reply }) => [id, at, text, reply]);

  write(['navy', 0, 2], ['maroon', 0, 3], ['darkgreen', 0, 2], ['indigo', 0, 2]);
  const first = await send('lake-v1');
  assert.equal(first.code, 0, first.err);
  assert.doesNotMatch(first.out.replaceAll(film, ''), /reply/);
  const wall = await say('this wall is not the lake, take it out', 'lake-v1:3.00');
  const hold = await say('hold this longer', 'lake-v1:5.50');
  const end = await say('end on the water', 'lake-v1:8.00');
  assert.deepEqual(await openIn(), [wall, hold, end].sort());

  // What cannot be a reply stops the cut, in one line, before anything of it is sent.
  write(['navy', 0, 2], ['teal', 0, 4], ['darkgreen', 0, 3], ['indigo', 0, 1]);
  for (const [replies, line] of [
    [[{ note: 't9999', text: 'Done.' }], /^t9999 is no comment of this film\. Nothing was sent\.$/],
    [[{ note: wall, text: '  ' }], new RegExp(`^The reply to ${wall} has no words\\. Nothing was sent\\.$`)],
    [[{ note: wall, at: 'soon', text: 'It is gone.' }], new RegExp(`^The reply to ${wall} gives "soon" as its time\\. Write it like "0:31"\\. Nothing was sent\\.$`)],
    [[{ note: wall, at: '0:31', text: 'It is gone.' }], new RegExp(`^The reply to ${wall} is at 0:31, and lake-v2 ends at 0:10\\. Nothing was sent\\.$`)],
    [{ note: wall, text: 'It is gone.' }, /^Replies are a list like \[\{"note":"t397","at":"0:31","text":"[^"]+"\}\]\. Nothing was sent\.$/],
    ['It is gone.', /replies\.json is not JSON\. Replies are a list like .* Nothing was sent\.$/],
  ]) {
    const r = await send('lake-v2', replies);
    assert.deepEqual([r.code, r.out, sent('lake-v2')], [2, '', null]);
    assert.match(r.err, line);
  }

  // Sent without them it is a cut like any other, and the answer says which comments nobody replied to.
  const bare = await send('lake-v2');
  assert.equal(bare.code, 0, bare.err);
  assert.match(bare.out, new RegExp(` 3 comments on lake-v1 have no reply: ${wall}, ${hold}, ${end}\\. `));
  assert.equal(sent('lake-v2').replies, undefined);
  assert.deepEqual([await openIn(), await saidOn('lake-v2')], [[wall, hold, end].sort(), []]);

  // With them those are answered, in every place that has them.
  const there = 'The lake with the big rocks is there instead.';
  const some = await send('lake-v2', [{ note: wall, at: '0:02', text: there }, { note: hold, text: 'It stays a second longer.' }]);
  assert.match(some.out, new RegExp(` 1 comment on lake-v1 has no reply: ${end}\\. `));
  assert.deepEqual(await openIn(), [end]);
  const now = await notes();
  assert.deepEqual([wall, hold, end].map((id) => now[id].status), ['answered', 'answered', 'open']);
  // Who works on it next reads that it is done, and does not do it again.
  const rules = (await tool(d, d.leadToken, 'brief', { project: 'made' })).json.standing;
  assert.deepEqual([wall, hold, end].map((id) => rules.find((r) => r.id === id).answered?.cut), ['lake-v2', 'lake-v2', undefined]);
  assert.deepEqual(now[wall].latest_answer, { id: 'lake-v2', kind: 'cut', label: 'lake-v2', scene: null, by: { kind: 'agent' }, at: sent('lake-v2').date, text: there });
  assert.equal(now[wall].text, 'this wall is not the lake, take it out');
  // On the cut that answers them they stand at their place in it: the one given, else that of their own shot.
  assert.deepEqual(await saidOn('lake-v2'), [[wall, 2, 'this wall is not the lake, take it out', there], [hold, 6.5, 'hold this longer', 'It stays a second longer.']]);
  assert.deepEqual(await saidOn('lake-v1'), [[wall, 3, 'this wall is not the lake, take it out', undefined], [hold, 5.5, 'hold this longer', undefined], [end, 8, 'end on the water', undefined]]);

  // Opened again it is open, until a later cut replies to it. The rest that was replied with a cut stays with it. One left
  // on no cut has no time there.
  const whole = await say('the whole thing is too long');
  assert.equal((await ownerPost(d, 'note_reopen', { project: 'made', note: wall })).status, 201);
  assert.deepEqual(await openIn(), [wall, end, whole].sort());
  assert.equal((await send('lake-v2', [{ note: wall, text: there }, { note: whole, text: 'It is as long as the song.' }])).code, 0);
  assert.deepEqual(await openIn(), [end]);
  // Its shot is gone and no time was given: it is where that shot was.
  assert.deepEqual((await saidOn('lake-v2')).map(([id, t2]) => [id, t2]), [[whole, null], [wall, 2], [hold, 6.5]]);

  if (!fs.existsSync(CHROME) || process.env.CUT0_TEST_CHROME === '0') return;
  const chrome = await launchChrome();
  t.after(() => chrome.close());
  const tab = await chrome.tab();
  const errors = [];
  tab.on('Runtime.exceptionThrown', (p) => errors.push(p.exceptionDetails?.exception?.description ?? p.exceptionDetails?.text));
  const ev = (js) => tab.evaluate(`(async () => { ${js} })()`);
  const wait = (js) => waitFor(() => ev(`return ${js}`).catch(() => null), { timeoutMs: 15000 });
  const rows = () => ev(`return [...document.querySelectorAll('.cut-comment')].map((x) => [x.querySelector('.cut-at').textContent, x.querySelector('.cut-words > span:not([class])').textContent, x.querySelector('.cut-reply')?.textContent ?? null])`);
  await tab.navigate(d.bootstrap);
  await wait('!!document.querySelector(".frame-views")');
  for (const [width, height, mobile] of [[1440, 900, false], [390, 844, true]]) {
    await tab.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 2, mobile });
    await tab.navigate(`${new URL(d.bootstrap).origin}/?project=made`);
    await wait('document.querySelectorAll(".cut-part").length === 1 && document.querySelectorAll(".cut-comment").length === 3 && document.querySelector(".cut video").readyState > 1');
    assert.deepEqual(await rows(), [['', 'the whole thing is too long', 'It is as long as the song.'], ['0:02', 'this wall is not the lake, take it out', there], ['0:06', 'hold this longer', 'It stays a second longer.']]);
    assert.equal(await ev('return document.querySelectorAll(".cut-mark").length'), 2);
    // The reply is under the words, quieter than them and in their column, and nothing is cut off.
    const look = await ev("const [w, r] = ['.cut-comment > .cut-words > span', '.cut-reply'].map((s) => { const el = document.querySelector(s); const b = el.getBoundingClientRect(); const c = getComputedStyle(el); return { left: b.left, top: b.top, right: b.right, bottom: b.bottom, ink: c.color, size: c.fontSize }; }); return { w, r, side: document.querySelector('.cut-side').getBoundingClientRect().right, wide: document.documentElement.scrollWidth - innerWidth }");
    assert.ok(look.r.top >= look.w.bottom && look.r.left === look.w.left && look.r.right <= look.side && look.wide <= 0, JSON.stringify(look));
    assert.ok(look.r.ink !== look.w.ink && look.r.size === look.w.size, JSON.stringify(look));
    await ev('document.querySelectorAll(".cut-comment")[2].click()');
    await wait('Math.abs(document.querySelector(".cut video").currentTime - 6.5) < 0.1 && document.querySelectorAll(".cut-comment")[2].classList.contains("now")');
    // On the cut they were left on they stand as they did.
    await ev('document.querySelector("[data-act=cuts]").click()');
    await wait('!!document.querySelector("[data-cut=lake-v1] .cut-open")');
    await ev('document.querySelector("[data-cut=lake-v1] .cut-open").click()');
    await wait('document.querySelector(".cut-name").innerText === "lake-v1" && document.querySelectorAll(".cut-comment").length === 3');
    assert.deepEqual((await rows()).map((r) => r[2]), [null, null, null]);
  }
  assert.deepEqual(errors, []);
});
