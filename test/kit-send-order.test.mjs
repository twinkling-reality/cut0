// What a sent cut keeps when something else happens while its movie is made: an agent goes on with the lists, another one sends,
// the disk is full, or the command is stopped. The film is plain colours made here.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { change, kitFilmFolder, rowsOf } from './kit-film.mjs';
import { madeIn } from '../src/kit/made.mjs';
import { buildKitPreview } from '../src/kit/preview.mjs';
import { encodePhoneMp4 } from '../src/kit/phone.mjs';
import { withQos } from '../src/media.mjs';

const at = kitFilmFolder({ Opening: ['white', 'gray'], Ending: ['blue', 'yellow'] });
const v1 = path.join(at, 'film/v1');
const send = (name, told, more = {}) => withQos('nice', () => buildKitPreview(at, { name, sent: true, told, whys: { Opening: `${told} So it begins.`, Ending: `${told} So it closes.` }, ...more }));
// A part's two shots, as long as this many pictures.
const part = (name, ...frames) => { let to = 0; change(path.join(v1, `${name}.tsv`), (rows) => [...rows.filter((r) => r.kind === 'pic').map((r, i) => { const n = frames[i]; const o = { ...r, rec_in: to, rec_out: to + n, src_out: 1 + n / 24 }; to += n; return o; }), ...rows.filter((r) => r.kind === 'snd').map((r) => ({ ...r, src_out: Number(r.src_in) + to / 24, rec_out: to }))]); };
const long = (cut, name) => rowsOf(path.join(v1, 'sent', cut, `${name}.tsv`)).filter((r) => r.kind === 'pic').map((r) => r.rec_out - r.rec_in);
const last = () => fs.readFileSync(path.join(v1, 'LAST-SENT.txt'), 'utf8').trim();
// Once, as the copy for a phone is begun: the parts and the movie are made by then.
const meanwhile = (fn) => {
  const real = fs.mkdtempSync;
  fs.mkdtempSync = (p, ...x) => { if (String(p).includes('.kit-phone-')) { fs.mkdtempSync = real; fn(); } return real(p, ...x); };
};

test('lists that are changed while the movie of a cut is made are not kept as if they were in it', { timeout: 200000 }, async () => {
  await send('cut-1', 'The whole day.');
  part('OPENING', 24, 36);
  meanwhile(() => part('ENDING', 24, 60));
  await assert.rejects(() => send('cut-2', 'The first two are shorter.'), /^Error: ENDING\.tsv was changed while cut-2 was made, so the movie is not of these lists\. Nothing was sent\. Send it again: what is as it was is taken over\.$/);
  assert.deepEqual([fs.existsSync(path.join(v1, 'sent/cut-2')), last()], [false, 'renders/cut-1-phone.mp4']);
  const made = await send('cut-2', 'The first two are shorter.');
  assert.deepEqual([long('cut-2', 'OPENING'), long('cut-2', 'ENDING'), made.total_frames], [[24, 36], [24, 60], 144]);
  // Ready-made pieces are part of it too.
  part('OPENING', 30, 36);
  meanwhile(() => fs.writeFileSync(path.join(v1, 'PIECES.tsv'), 'table\tfile\tfrom\tto\twhat\tfcp\nOPENING.tsv\tFootage/green.mp4\t0\t30\tMade brighter\t\n'));
  await assert.rejects(() => send('cut-3', 'The first is longer.'), /^Error: PIECES\.tsv was changed while cut-3 was made/);
  fs.writeFileSync(path.join(v1, 'PIECES.tsv'), 'table\tfile\tfrom\tto\twhat\tfcp\n');
  part('OPENING', 24, 36);
});

test('a cut that differs from the one they were sent by a ready-made piece alone is another cut', { timeout: 200000 }, async () => {
  const pieces = path.join(v1, 'PIECES.tsv');
  const none = fs.readFileSync(pieces, 'utf8');
  fs.writeFileSync(pieces, `${none}OPENING.tsv\tFootage/green.mp4\t0\t24\tMade brighter\t\n`);
  const movie = () => fs.statSync(path.join(at, 'renders/cut-2.mp4')).mtimeMs;
  const was = movie();
  await assert.rejects(() => buildKitPreview(at, { name: 'cut-2' }), /cut-2 was sent already, with other shots\. Give this cut another name\./);
  assert.equal(movie(), was);
  // One that kept no pieces is of an older cut0: nothing is known of them, and it is the same by its lists.
  const kept = path.join(v1, 'sent/cut-2/PIECES.tsv');
  const text = fs.readFileSync(kept, 'utf8');
  fs.rmSync(kept);
  fs.writeFileSync(pieces, none);
  await buildKitPreview(at, { name: 'cut-2' });
  fs.writeFileSync(kept, text);
});

// Another agent sends a cut of its own in the meantime.
const sentBy = (name) => {
  fs.cpSync(path.join(v1, 'sent/cut-2'), path.join(v1, 'sent', name), { recursive: true });
  const note = path.join(v1, 'sent', name, 'SENT.json');
  fs.writeFileSync(note, JSON.stringify({ ...JSON.parse(fs.readFileSync(note, 'utf8')), name, date: new Date().toISOString() }));
  fs.writeFileSync(path.join(v1, 'LAST-SENT.txt'), `renders/${name}-phone.mp4\n`);
};
test('a cut that another agent sent while this one was made stays the last one', { timeout: 200000 }, async () => {
  part('OPENING', 24, 24);
  meanwhile(() => sentBy('cut-3'));
  await assert.rejects(() => send('cut-2', 'The second is shorter.', { instead: true }), /^Error: cut-3 was sent while cut-2 was made, so cut-2 is not the last one any more\. Nothing was sent\. Look at cut-3 first, then send this one under a name of its own\.$/);
  assert.deepEqual([last(), long('cut-2', 'OPENING')], ['renders/cut-3-phone.mp4', [24, 36]]);
  part('OPENING', 24, 28);
  meanwhile(() => sentBy('cut-4'));
  await assert.rejects(() => send('cut-5', 'The second is shorter.'), /^Error: cut-4 was sent while cut-5 was made\. Nothing was sent\. Look at cut-4 first, then send this one again\.$/);
  assert.deepEqual([last(), fs.existsSync(path.join(v1, 'sent/cut-5'))], ['renders/cut-4-phone.mp4', false]);
});

test('where the disk is full as it is kept, the cut they were sent is there as it was, and the same command goes through later', { timeout: 200000 }, async () => {
  part('OPENING', 24, 24);
  await send('cut-5', 'The two are as long as each other.');
  part('OPENING', 24, 40);
  const before = path.join(v1, 'sent/.before');
  const real = fs.writeFileSync;
  for (const full of ['SENT.json', 'ENDING.tsv']) {
    fs.writeFileSync = (f, ...x) => { if (path.basename(String(f)) === full && String(f).includes(`${path.sep}sent${path.sep}`)) throw Object.assign(new Error('ENOSPC: no space left on device'), { code: 'ENOSPC' }); return real(f, ...x); };
    await assert.rejects(() => send('cut-5', 'The second is longer.', { instead: true }), /ENOSPC/).finally(() => { fs.writeFileSync = real; });
    assert.deepEqual([long('cut-5', 'OPENING'), JSON.parse(fs.readFileSync(path.join(v1, 'sent/cut-5/SENT.json'), 'utf8')).told, last(), fs.existsSync(before)], [[24, 24], 'The two are as long as each other.', 'renders/cut-5-phone.mp4', false], full);
  }
  await send('cut-5', 'The second is longer.', { instead: true });
  assert.deepEqual([long('cut-5', 'OPENING'), fs.readdirSync(before), fs.readdirSync(path.join(v1, 'sent')).filter((f) => f.startsWith('.'))], [[24, 40], ['cut-5-1'], ['.before']]);
});

test('what a stopped command left beside the movies is cleared away by the next one, and not what one is still at', { timeout: 200000 }, async () => {
  const renders = path.join(at, 'renders');
  // Nobody has the first number any more; the second is this very process.
  const [gone, here] = [`.kit-instead-${2 ** 22 + 7}-abcdef`, `.kit-instead-${process.pid}-abcdef`];
  for (const f of [gone, here]) { fs.mkdirSync(path.join(renders, f)); fs.writeFileSync(path.join(renders, f, 'cut-5.mp4'), 'half'); }
  await buildKitPreview(at, { name: 'cut-5' });
  assert.deepEqual(fs.readdirSync(renders).filter((f) => f.startsWith('.kit-instead-')), [here]);
});

test('a copy for a phone that could not be made leaves the one that is there', async () => {
  const at = kitFilmFolder({ Opening: ['white', 'gray'] });
  await withQos('nice', () => buildKitPreview(at, { name: 'cut-1', clock: false }));
  const renders = path.join(at, 'renders'); const phone = path.join(renders, 'cut-1-phone.mp4'); const was = fs.readFileSync(phone); const there = fs.readdirSync(renders).sort();
  await assert.rejects(() => withQos('nice', () => encodePhoneMp4(path.join(renders, 'cut-1.mp4'), phone, 48, { fps: 24, maxBytes: 1000, keep: madeIn(path.join(at, 'made')), pictures: [{ file: 'a.mp4', frames: 48 }] })), /exceeding/);
  assert.ok(fs.readFileSync(phone).equals(was), 'it is as it was');
  assert.deepEqual(fs.readdirSync(renders).sort(), there, 'and nothing half made lies beside it');
});
