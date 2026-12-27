// A cut says why each part of it changed, or is not sent; and the next cut is made of what the person chose, every
// other part to the letter (`cut0 kit send`, `cut0 kit next`).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { DAEMON, openStore } from '../src/store.mjs';
import { tempDir } from './temp-folder.mjs';
import { withQos } from '../src/media.mjs';
import { buildKitPreview } from '../src/kit/preview.mjs';
import { layNext } from '../src/kit/next.mjs';
import { tryPart } from '../src/kit/try.mjs';
import { COLOURS, change, kitFilmFolder, light, rowsOf, runKit, stamps } from './kit-film.mjs';

const at = kitFilmFolder();
const under = (f) => path.join(at, 'film/v1', f);
const text = (f) => fs.readFileSync(under(f), 'utf8');
const note = (cut) => JSON.parse(text(`sent/${cut}/SENT.json`));
const colour = (file, row, to) => change(under(file), (rows) => rows.map((r) => (r.row === row ? { ...r, file: `Footage/${to}.mp4` } : r)));
const send = (o) => buildKitPreview(at, { sent: true, clock: false, ...o });
await send({ name: 'cut-1', told: 'Six colours over one song, two in each part.' });

test('a cut with parts that changed is not sent before each says why, and the form that is given works when filled in', async () => {
  colour('MIDDLE.tsv', 'V1', 'white');
  colour('ENDING.tsv', 'V1', 'gray');
  const before = stamps(at);
  await assert.rejects(send({ name: 'cut-2', told: 'A new version.' }), /--told could be said of any version\. Nothing was sent\. Say what this cut does that cut-1 did not/);
  await assert.rejects(send({ name: 'cut-2', told: 'Brighter from here on.' }), (e) => {
    assert.match(e.message, /These parts are not as they were in cut-1, and nothing says why: Middle, Ending\. Nothing was sent\./);
    assert.match(e.message, /--why "Middle=<what Middle does now that it did not in cut-1>" --why "Ending=<what Ending does now that it did not in cut-1>"$/);
    return true;
  });
  // The form as it is, with nothing in it, and a filler are none; nothing was made by any of it.
  await assert.rejects(send({ name: 'cut-2', told: 'Brighter from here on.', whys: ['Middle=<what Middle does now that it did not in cut-1>', 'Ending=another version'] }), /Middle \(the reason given for it is the form with nothing filled in\), Ending \(the reason given for it could be said of any version\)/);
  await assert.rejects(send({ name: 'cut-2', told: 'Brighter from here on.', whys: ['Brighter.'] }), /--why "Brighter\." names no part\. Say it as --why "Middle=\.\.\." --why "Ending=\.\.\."/);
  assert.deepEqual(stamps(at), before);

  // On the command line, one after the other.
  const out = runKit(['send', at, '--name', 'cut-2', '--no-clock', '--told', 'Brighter from here on.', '--why', 'Middle=White comes in where red was.', '--why', 'Ending=Gray leads into the yellow.']);
  assert.equal(out.code, 0, out.err);
  assert.deepEqual(note('cut-2').whys, { Middle: 'White comes in where red was.', Ending: 'Gray leads into the yellow.' });
  assert.match(text('sent/cut-2/ENDING.tsv'), /^# why: Gray leads into the yellow\.\nkind\t/);
  assert.doesNotMatch(text('ENDING.tsv'), /# why/, 'the list being worked on is as it was');

  // One part that changed: what they are told of the cut is its reason, unless it is the one the last had.
  colour('OPENING.tsv', 'V2', 'blue');
  await assert.rejects(send({ name: 'cut-3', told: 'Brighter from here on.' }), /--told is the reason of cut-2 word for word/);
  await send({ name: 'cut-3', told: 'The blue one is there from the start.' });
  assert.equal(note('cut-3').whys.Opening, 'The blue one is there from the start.');
  assert.equal(note('cut-3').whys.Ending, 'Gray leads into the yellow.', 'the others keep theirs');
  // The same cut once more, with replies, asks for nothing.
  await send({ name: 'cut-3', told: 'The blue one is there from the start.' });
});

test('a try is put into the next cut and every other part is as it was, to the letter', async () => {
  await assert.rejects(async () => layNext(at), /What they chose is not known here/);
  const { list } = await tryPart(at, { part: 'Ending', name: 'quieter', why: 'The song steps back for the yellow one.' });
  change(path.join(at, list), (rows) => rows.map((r) => (r.kind === 'snd' ? { ...r, level_db: -10 } : r)));
  await tryPart(at, { part: 'Ending', name: 'quieter' });
  // Work that is in no cut and no try yet.
  colour('MIDDLE.tsv', 'V2', 'yellow');
  const work = rowsOf(under('MIDDLE.tsv'));

  const out = layNext(at, { uses: ['ending=quieter'] });
  assert.equal(out.name, 'cut-4');
  assert.deepEqual(out.changed.map((c) => [c.part, c.version, c.differs]), [['Ending', 'quieter', 'Same shots, music much quieter']]);
  assert.deepEqual(out.unchanged, ['Opening', 'Middle']);
  assert.equal(text('MIDDLE.tsv'), text('sent/cut-3/MIDDLE.tsv'));
  assert.equal(text('OPENING.tsv'), text('sent/cut-3/OPENING.tsv'));
  assert.equal(text('ENDING.tsv'), text('tries/ENDING-quieter.tsv'));
  assert.deepEqual(out.kept.map((k) => [k.part, k.name, k.file]), [['Middle', 'before-cut-4', 'film/v1/tries/MIDDLE-before-cut-4.tsv']]);
  assert.deepEqual(rowsOf(under('tries/MIDDLE-before-cut-4.tsv')), work, 'what was being worked on is kept');
  assert.match(out.send, /kit send ".*" --name "cut-4" --declared "Ending:0-96" --told "<what they will see and hear that is new in it>"$/);

  await send({ name: 'cut-4', told: 'The ending is the quieter one.', declared: 'Ending:0-96' });
  assert.equal(note('cut-4').whys.Ending, 'The song steps back for the yellow one.', 'the reason of the try goes with it');
  // What was set aside is put in by its name.
  const more = layNext(at, { uses: ['Middle=before-cut-4'] });
  assert.deepEqual(more.changed.map((c) => c.part), ['Middle']);
  assert.deepEqual(rowsOf(under('MIDDLE.tsv')), work);
});

test('one part of an earlier cut, and a whole earlier cut, come back by the same command', async () => {
  const back = layNext(at, { uses: ['Middle=cut-1'] });
  assert.deepEqual(back.changed.map((c) => [c.part, c.version]), [['Middle', 'cut-1']]);
  assert.equal(text('MIDDLE.tsv'), text('sent/cut-1/MIDDLE.tsv'));
  assert.equal(text('ENDING.tsv'), text('sent/cut-4/ENDING.tsv'));
  await assert.rejects(async () => layNext(at, { from: 'cut-7' }), /No cut was sent as "cut-7"\. There is cut-1, cut-2, cut-3, cut-4\./);

  const out = runKit(['next', at, '--from', 'cut-1', '--told', 'All as it was at the very first.', '--no-clock', '--json']);
  assert.equal(out.code, 0, out.err);
  const cut = JSON.parse(out.out);
  assert.equal(cut.name, 'cut-5');
  for (const f of ['OPENING.tsv', 'MIDDLE.tsv', 'ENDING.tsv']) assert.equal(text(`sent/cut-5/${f}`).replace(/^# why: .*\n/, ''), text(`sent/cut-1/${f}`));
  assert.deepEqual(light(cut.preview.path).slice(2 * 96, 2 * 96 + 4), light(path.join(at, 'renders/cut-1.mp4')).slice(2 * 96, 2 * 96 + 4));
  for (const c of ['cut-1', 'cut-2', 'cut-3', 'cut-4']) assert.ok(fs.existsSync(path.join(at, `renders/${c}.mp4`)), `${c} still plays`);
});

test('what they chose on the Film page is what the next cut is made of, until a cut has it', async () => {
  const dir = tempDir('cut0-kit-next-');
  const store = openStore(path.join(dir, 'cut0.db'));
  try {
    store.createProject(DAEMON, { id: 'made', title: 'Made up' });
    const say = (o) => { const b = store.ownerBegin([{ op: 'precedent', project: 'made', kind: 'note', scope: 'item', ...o }]); store.ownerFinish({ challenge: b.challenge, events: b.events }); return store.listPrecedents({ project: 'made' }).at(-1).id; };
    const id = say({ text: 'Use Ending from cut-4.', origin: 'watch:cut-4:8.00' });
    // Where their choice cannot be read, that is said, and never that there is none.
    assert.throws(() => layNext(at), /What they chose is not known here.*--data or --keys/);
    const out = layNext(at, { store, project: 'made' });
    assert.deepEqual(out.changed.map((c) => [c.part, c.version, c.by, c.note]), [['Ending', 'cut-4', 'person', id]]);
    assert.match(out.line, /Ending as it is in cut-4, as they chose: 1 shot replaced, music much quieter/);
    assert.match(out.line, /As in cut-5, to the letter: Opening, Middle\./);
    await send({ name: 'cut-6', told: 'The quieter ending is back.', store, project: 'made' });
    await assert.rejects(async () => layNext(at, { store, project: 'made' }), /cut-6 has everything they chose/);
    // Another one after it does not bring the old choice up again.
    layNext(at, { uses: ['Ending=cut-1'], store, project: 'made' });
    await send({ name: 'cut-7', told: 'The loud ending once more.', store, project: 'made' });
    await assert.rejects(async () => layNext(at, { store, project: 'made' }), /cut-7 has everything they chose/);
    // One they took back is none.
    const again = say({ text: 'Use Opening from cut-3.', origin: 'watch:cut-3:0.05' });
    assert.deepEqual(layNext(at, { store, project: 'made' }).changed.map((c) => c.part), ['Opening']);
    say({ kind: 'reversal', supersedes: [again], text: 'Not this one after all.' });
    await assert.rejects(async () => layNext(at, { store, project: 'made' }), /has everything they chose.*The lists in the folder are ahead of it/s);
  } finally { store.close(); }
});

test('only who said that too much was meant to change hears so, and the command that cut0 writes names no more than what changed', async () => {
  const film = kitFilmFolder({ Day: [...COLOURS, ...COLOURS] });
  const list = path.join(film, 'film/v1/DAY.tsv');
  const cut = (name, told, more) => withQos('nice', () => buildKitPreview(film, { name, sent: true, told, clock: false, ...more }));
  await cut('cut-1', 'The whole day.');
  change(list, (rows) => rows.map((r) => (r.row === 'V2' ? { ...r, src_in: 2, src_out: 4 } : r)));
  // Whoever says all of it hears what it was.
  assert.match((await cut('cut-2', 'The gray one is another moment of it.', { declared: 'Day' })).line, /You said 24 s of it; what changed is 2\.0 s: Day:48-96\. Say no more than that\./);
  const [, declared] = /--declared "([^"]+)"/.exec(layNext(film, { uses: ['Day=cut-1'] }).send);
  assert.equal(declared, 'Day:48-96');
  assert.doesNotMatch((await withQos('nice', () => buildKitPreview(film, { name: 'cut-3', declared, clock: false }))).line, /You said/);
  const out = runKit(['next', film, '--use', 'Day=cut-1', '--told', 'The gray one begins a second sooner again.', '--no-clock']);
  assert.match(out.out, /Built cut-3 .*marked as sent/, out.err);
  assert.doesNotMatch(out.out, /You said/);
});
