// What a person says of a cut is kept as they said it, with the name of a file in it, and an agent may read it. Of a path the
// folders are left out, and a clip that is held back stays held back. Words that were put on the wrong shot are put right by the
// chat that passed them on, and by no other. The film is lists alone, made here.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { mint, ownerPost, startTestDaemon, tmpDir, tool } from './helpers.mjs';
import { recordLedger } from './sent-ledger.mjs';
import { DAEMON, extractorActor } from '../src/store.mjs';
import { EDIT_TABLE_COLUMNS } from '../src/edit-table.mjs';
import { clipsOfFilm, theirWords } from '../src/their-words.mjs';
import { saveProjectFormat } from '../src/work-folders/project-format.mjs';

const P = 'kites';
const id = (n) => `a${String(n).padStart(16, '0')}`;
let d; let chat; let other; let reader; let root;

before(async () => {
  root = path.join(tmpDir('their-words'), 'film');
  d = await startTestDaemon('their-words', { workFolders: false, claudeCode: false, fcpWatch: false });
  d.store.createProject(DAEMON, { id: P, title: 'Kites' });
  for (const [n, name] of [[1, 'IMG_2104.MOV'], [2, 'The long run.mov'], [3, 'kept-back-one.mov']]) d.store.recordAsset(extractorActor('probe', 'made', 'test'), P, { id: id(n), path: `/made/up/${name}`, type: 'video', probe: { duration: 60, rate: '24' } });
  assert.ok((await ownerPost(d, 'hold', { project: P, asset: id(3), hold: true })).status < 300);
  // Two shots, the second from 5.6 s on: a cut falls in the second 0:05.
  const rows = [[1, 0, 134], [2, 134, 288]].map(([n, from, to], i) => ({ kind: 'pic', row: `V${i + 1}`, media: id(n), src_in: 0, src_out: (to - from) / 24, rec_in: from, rec_out: to, lane: 0 }));
  const list = `${[EDIT_TABLE_COLUMNS, ...rows.map((r) => EDIT_TABLE_COLUMNS.map((c) => r[c] ?? ''))].map((l) => l.join('\t')).join('\n')}\n`;
  const v1 = path.join(root, 'film/v1');
  fs.mkdirSync(path.join(v1, 'sent/cut-1'), { recursive: true });
  for (const dir of [v1, path.join(v1, 'sent/cut-1')]) fs.writeFileSync(path.join(dir, 'DAY.tsv'), list);
  fs.writeFileSync(path.join(v1, 'FILM.tsv'), 'part\tfile\tframes\tstarts\nDay\trenders/day.mp4\t288\t0\n');
  fs.writeFileSync(path.join(v1, 'sent/cut-1/SENT.json'), JSON.stringify({ name: 'cut-1', told: 'The first one.', date: '2026-01-02T10:00:00.000Z', fps: 24, total_frames: 288, total_duration_s: 12, parts: [{ name: 'Day', frames: 288, starts: 0 }] }));
  fs.writeFileSync(path.join(v1, 'LAST-SENT.txt'), 'renders/cut-1-phone.mp4\n');
  saveProjectFormat(d.store, DAEMON, P, { project_root: root, manifest: { path: 'film/v1/FILM.tsv' }, parts_dir: 'film/v1', sent_dir: 'film/v1/sent', last_sent_file: 'film/v1/LAST-SENT.txt', previews_dir: 'renders', fps: '24', duration_basis: 'frames' });
  recordLedger(d.store, P, { root });
  [chat, other] = [await mint(d, 'chat-one', ['read', 'propose', 'relay']), await mint(d, 'chat-two', ['read', 'propose', 'relay'])];
  reader = await mint(d, 'reader', ['read']);
});
after(() => d?.stop());

const relay = (token, verdicts, version = 'cut-1') => tool(d, token, 'relay', { project: P, version, verdicts });
const kept = (x) => d.store.getPrecedent(x);
const rejects = (text) => assert.throws(() => theirWords(text, 'text'), (e) => /has a path in it/.test(e.problems[0].fix));

test('"Yes, that is it, as final.mp4" is kept word for word, and an agent reads it', async () => {
  const text = 'Yes, that is it. Thank you! Please put the finished film into this folder as final.mp4.';
  const r = await relay(chat, [{ text, verdict: 'yes' }]);
  assert.equal(r.status, 201, r.text);
  assert.equal(kept(r.json.items[0].id).words.text, text);
  const read = await tool(d, reader, 'read', { uri: `cut0://precedents/${P}` });
  assert.ok(read.text.includes('into this folder as final.mp4.'), read.text);
  // Said of a time, on its own, and as a rule: the same.
  for (const [i, body] of [{ text: 'Put it in as film.mov please.', project: P }, { precedent: { kind: 'note', text: 'I showed them final.mp4 last night.', words_kind: 'verbatim' }, project: P }].entries()) {
    const one = await tool(d, d.leadToken, 'relay', body);
    assert.ok(one.status < 300, `${i}: ${one.text}`);
  }
});

test('words with a file in them that name no film are refused in words, as any others are', async () => {
  for (const body of [{ text: 'Yes, as final.mp4.' }, { post: 'p999', text: 'Yes, as final.mp4.' }, { precedent: { kind: 'note', text: 'Yes, as final.mp4.', words_kind: 'verbatim' } }]) {
    const [r, without] = [await tool(d, d.leadToken, 'relay', body), await tool(d, d.leadToken, 'relay', JSON.parse(JSON.stringify(body).replace(', as final.mp4', '')))];
    assert.ok(r.status >= 400 && r.status < 500, r.text);
    assert.equal(r.text, without.text);
  }
});

test('the folders of a path are left out, or it is asked for without them, and an agent names no file in words of its own', async () => {
  const r = await relay(chat, [{ text: 'The one in ~/Films/Anna/final.mp4, that is it!', verdict: 'yes' }]);
  assert.equal(kept(r.json.items[0].id).words.text, 'The one in final.mp4, that is it!');
  assert.equal(theirWords('See "/home/anna/Films/final.mp4".', 'text'), 'See "final.mp4".');
  assert.equal(theirWords('Both/and, 24/7, at 0:12.', 'text'), 'Both/and, 24/7, at 0:12.');
  for (const text of ['It is in /home/anna/My Films/final.mp4', 'Look in ~/Films/Anna please', 'C:\\Films\\Anna is where it is']) rejects(text);
  const before = d.store.head().id;
  const no = await relay(chat, [{ text: 'Look in /home/anna/Private things/ for it.', verdict: 'note' }]);
  assert.equal(no.status, 422);
  assert.match(no.json.problems[0].fix, /Leave the folders out and send the rest again as they said it: the name of the file itself may stay/);
  assert.ok(!no.text.includes('anna'), no.text);
  const own = await relay(chat, [{ text: 'Yes.', verdict: 'yes', context: 'about exports/final.mp4' }]);
  assert.match(own.json.problems[0].fix, /never by its path or file name/);
  // It is told of the field it stands in, whether there are words of theirs beside it or not.
  for (const v of [{ verdict: 'no', what: 'exports/final.mp4' }, { text: 'No.', verdict: 'no', what: 'exports/final.mp4' }]) assert.equal((await relay(chat, [v])).json.problems[0].field, 'verdicts[0].what');
  assert.equal(d.store.head().id, before, 'nothing of a refused one is kept');
});

test('a clip of the film named by its file is said without its ending, so that the words reach an agent; one that is held back says nothing', async () => {
  const [a, b, held] = (await relay(chat, [
    { text: 'IMG_2104.MOV is too long for me.', verdict: 'note' },
    { text: 'I love The long run.mov, all of it.', verdict: 'note' },
    { text: 'Leave kept-back-one.mov out.', verdict: 'note' },
  ])).json.items.map((x) => kept(x.id).words.text);
  assert.deepEqual([a, b, held], ['IMG_2104 is too long for me.', 'I love The long run, all of it.', 'Leave kept-back-one.mov out.']);
  const read = (await tool(d, reader, 'read', { uri: `cut0://precedents/${P}` })).text;
  assert.ok(read.includes('IMG_2104 is too long') && read.includes('The long run, all of it') && !read.includes('kept-back-one'), read);
  assert.equal(clipsOfFilm(d.store, P)('kept-back-one.mov'), clipsOfFilm(d.store, P)('nothing-like-it.mov'));
});

test('words that were put on the wrong shot are put on the right one by the chat that passed them on, and a no stays a no', async () => {
  const text = 'The picture at 0:05, the brush on the kite, I do not like so much. Take another one there.';
  const first = await relay(chat, [{ text, verdict: 'no', t: '0:05' }]);
  const [was] = first.json.items;
  assert.equal(was.at.shot, 1);
  assert.equal(was.at.or.shot, 2);
  assert.match(first.json.line, new RegExp(`A cut falls in the second of 0:05\\. If they mean the other shot, send the same words again with a time in that one and "supersedes": \\["${was.id}"\\]\\.`));
  // Another chat, other words, or another answer: a standing no stays as it is.
  for (const [token, v] of [[other, { text, verdict: 'no', t: '0:06' }], [chat, { text: 'The picture there is fine after all.', verdict: 'no', t: '0:06' }], [chat, { text, verdict: 'yes', t: '0:06' }], [chat, { text, verdict: 'no' }]]) {
    const r = await relay(token, [{ ...v, supersedes: [was.id] }]);
    assert.equal(r.status, 422, r.text);
    assert.match(r.text, /is a standing no/);
  }
  const again = await relay(chat, [{ text, verdict: 'no', t: '0:06', supersedes: [was.id] }]);
  assert.equal(again.status, 201, again.text);
  assert.equal(again.json.items[0].at.shot, 2);
  assert.doesNotMatch(again.json.line, /A cut falls/);
  assert.equal(kept(was.id).superseded_by, again.json.items[0].id);
  assert.equal(kept(again.json.items[0].id).status, 'standing');
  // One id is a list of one. In another form it is refused by its name: taken without it, both would stand and nothing said so.
  const back = await relay(chat, [{ text, verdict: 'no', t: '0:04', supersedes: again.json.items[0].id }]);
  assert.equal(back.status, 201, back.text);
  assert.equal(kept(again.json.items[0].id).superseded_by, back.json.items[0].id);
  const odd = await relay(chat, [{ text, verdict: 'no', t: '0:06', supersedes: { id: back.json.items[0].id } }]);
  assert.equal(odd.status, 422, odd.text);
  assert.match(odd.text, /verdicts\[0\]\.supersedes/);
  assert.equal(kept(back.json.items[0].id).status, 'standing');
});

test('a no is moved only while its cut is the newest, and what they said not to touch is not moved at all', async () => {
  const text = 'Take this out, please.';
  const [no] = (await relay(chat, [{ text, verdict: 'no', t: '0:02' }])).json.items;
  const lock = (await relay(chat, [{ text: 'This is perfect, leave it as it is.', verdict: 'lock', t: '0:06 to 0:08' }])).json.items[0];
  const elsewhere = await relay(chat, [{ text: 'This is perfect, leave it as it is.', verdict: 'lock', t: '0:01 to 0:03', supersedes: [lock.id] }]);
  assert.equal(elsewhere.status, 422, elsewhere.text);
  assert.match(elsewhere.text, /is what they said not to touch, and only a reversal lets go of it/);
  // The next cut was made by that no: put on another shot now, it would let the first one back in.
  const v1 = path.join(root, 'film/v1');
  fs.cpSync(path.join(v1, 'sent/cut-1'), path.join(v1, 'sent/cut-2'), { recursive: true });
  const note = JSON.parse(fs.readFileSync(path.join(v1, 'sent/cut-2/SENT.json'), 'utf8'));
  fs.writeFileSync(path.join(v1, 'sent/cut-2/SENT.json'), JSON.stringify({ ...note, name: 'cut-2', told: 'The second one.', date: '2026-01-03T10:00:00.000Z', parent: 'cut-1' }));
  fs.writeFileSync(path.join(v1, 'LAST-SENT.txt'), 'renders/cut-2-phone.mp4\n');
  const late = await relay(chat, [{ text, verdict: 'no', t: '0:08', supersedes: [no.id] }]);
  assert.equal(late.status, 422, late.text);
  assert.match(late.text, /is a standing no/);
  assert.equal(kept(no.id).status, 'standing');
  assert.doesNotMatch((await relay(chat, [{ text: 'Too dark there.', verdict: 'note', t: '0:05' }])).json.line, /A cut falls/, 'nor is it offered');
});
