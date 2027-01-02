// What is wrong with a cut the person was sent is asked at one address, by the name of the cut, and the answer of
// `cut0 kit send` ends with that address: each part's findings at their time in the film, footage seen again in another
// part, a shot they keep that the cut lost, and what they said of it or since the cut before, and nobody answered.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { ROOT, boardGet, ownerPost, startTestDaemon, tool, waitFor } from './helpers.mjs';
import { change, kitFilmFolder } from './kit-film.mjs';

const P = 'made';
test('one address says everything that is wrong with a cut that was sent, and the send names it', async (t) => {
  const film = kitFilmFolder({ Opening: ['white', 'gray', 'white'], Ending: ['blue', 'gray', 'blue'] });
  const dir = path.dirname(film);
  const d = await startTestDaemon('kit-problems', { dataDir: path.join(dir, 'data'), keyDir: path.join(dir, 'keys'), footage: [film], workFolders: false, workFoldersSettleMs: 0, claudeCode: false, fcpWatch: false });
  t.after(() => d.stop());
  const look = async () => { for (let i = 0; i < 3; i++) { d.workFolders.tick(); await d.workFolders.idle(); } };
  const send = async (name, told, ...more) => {
    const r = await new Promise((done) => { execFile(process.execPath, [path.join(ROOT, 'bin/cut0.mjs'), 'kit', 'send', film, '--name', name, '--told', told, ...more, '--no-clock', '--project', P, '--data', path.join(dir, 'data'), '--keys', path.join(dir, 'keys')], { maxBuffer: 1 << 26 }, (e, out, err) => done({ code: e?.code ?? 0, out, err })); });
    assert.equal(r.code, 0, r.err);
    await look();
    return r.out;
  };
  const read = async (uri, status = 200) => { const r = await tool(d, d.leadToken, 'read', { uri }); assert.equal(r.status, status, `${uri}: ${r.text.slice(0, 400)}`); return r.json; };
  const at = (cut) => `cut0://problems/${P}/${cut}`;
  assert.equal((await tool(d, d.leadToken, 'ingest', { project: P, folder: film, title: 'Made up' })).status, 200);
  await waitFor(() => d.store.listAssets(P).length >= 7);
  await ownerPost(d, 'work_folder', { project: P, folder: film, on: true });

  const say = async (text, at = null) => assert.equal((await ownerPost(d, 'precedent', { project: P, kind: 'note', scope: 'item', text, ...(at ? { origin: `watch:${at}` } : {}) })).status, 201, text);
  await say('begin with the sea');
  const said = await send('cut-1', 'Colours over one song.');
  assert.ok(said.includes(at('cut-1')), said);
  // With no rule of theirs nothing is judged: what plays twice is told as measured.
  const first = await read(at('cut-1'));
  assert.deepEqual([first.version, first.blocking, first.problems.filter((x) => x.check === 'duplicate_footage')], ['cut-1', 0, []]);
  const { parts } = (await boardGet(d, `/api/board/film-cut/versions?project=${P}`)).json;
  assert.deepEqual(first.parts.map((p) => [p.name, p.from_s, p.version]), [['Opening', 0, parts[0].made[0]], ['Ending', 6, parts[1].made[0]]]);
  assert.match(first.measured.join('\n'), /seen twice.*Opening.*0:02.*Ending.*0:08/s);
  assert.match(first.line, /^cut-1: /);

  // With a rule of theirs each is a problem, told once, where it is seen again, with the part it is in.
  assert.equal((await ownerPost(d, 'check', { project: P, measure: 'footage.repeat', text: 'No moment twice' })).status, 201);
  await say('this gray is too long', 'cut-1:8.50');
  assert.equal((await ownerPost(d, 'keep', { project: P, version: parts[1].made[0], shot: 1, text: 'this one stays' })).status, 201);
  const ruled = await read(at('cut-1'));
  const twice = ruled.problems.filter((x) => x.check === 'duplicate_footage');
  assert.deepEqual(twice.map((x) => [x.part, x.at_s, x.blocking]), [['Opening', 4, true], ['Ending', 8, true], ['Ending', 10, true]], JSON.stringify(ruled.problems));
  assert.match(twice[1].says, /Opening.*0:02.*Ending.*0:08/);
  const note = ruled.problems.filter((x) => x.source === 'owner note');
  assert.deepEqual(note.map((x) => [x.at_s, x.part]), [[8.5, 'Ending'], [undefined, undefined]], 'of the first cut, all they said before it too');
  assert.match(note[0].says, /this gray is too long/); assert.match(note[1].says, /begin with the sea/);
  assert.deepEqual(ruled.problems.map((x) => x.blocking), [...ruled.problems.map((x) => x.blocking)].sort((a, b) => Number(b) - Number(a)), 'what blocks comes first');
  assert.equal(ruled.problems.some((x) => x.source === 'kept shot'), false, 'a shot they keep that is in it is no problem');

  // The next cut leaves out the shot they keep, and answers the note. What stands there plays at half its speed, from half as
  // much of its clip, which is no fault.
  change(path.join(film, 'film/v1/ENDING.tsv'), (rows) => rows.map((r) => (/blue/.test(r.file) ? { ...r, file: 'Footage/yellow.mp4', speed: 50, src_out: (Number(r.src_in) + Number(r.src_out)) / 2 } : r)));
  const next = await send('cut-2', 'The ending in yellow.');
  assert.ok(next.includes(at('cut-2')), next);
  const { problems } = await read(at('cut-2'));
  assert.deepEqual(problems.filter((x) => x.source === 'edit table'), []);
  const slow = (await read(`cut0://edit-table/${P}/${(await read(at('cut-2'))).parts[1].version}`)).rows[0];
  assert.deepEqual([slow.src_in, slow.src_out, slow.rec_in, slow.rec_out, slow.speed], [1, 2, 0, 48, 50]);
  const lost = problems.filter((x) => x.source === 'kept shot');
  assert.equal(lost.length, 1, 'said once, whichever part it is looked for in');
  assert.equal(lost[0].blocking, true);
  assert.match(lost[0].says, /this one stays|Ending/);

  // Of the rest it says that it is as it was, held against the cut before on the two movies, and which of the findings are in what is new. No file is named.
  const whole = await read(at('cut-2')); assert.equal(whole.checked.as_before, 'checked'); assert.deepEqual([whole.as_before.against, whole.as_before.measured, whole.as_before.same, whole.as_before.gone, whole.as_before.changed.map((s) => [s.part, s.at_s, s.what])], ['cut-1', true, 4, 0, [['Ending', 6, ['clip']], ['Ending', 10, ['clip']]]]);
  assert.match(whole.measured.join('\n'), /Held against cut-1 on the two finished movies: the other 4 shots are as they were, picture for picture; the same sound under them\. Another: V1 of Ending at 0:06 \(another clip\) and V3 of Ending at 0:10 \(another clip\)\./); assert.ok(!/\.mp4/.test(JSON.stringify([whole.as_before, whole.measured])));
  assert.equal(first.as_before, undefined); assert.ok(whole.problems.every((x) => !!x.new === (x.at_s >= 6 && x.at_s < 8) || (x.at_s >= 10 && x.at_s < 12)));

  // A version of one part is asked for as before, and a name that is neither says what the address takes.
  assert.equal((await read(at(parts[0].made[0]))).version, parts[0].made[0]);
  // What they said since the cut before it was sent, the newest first: what is older, or more than is listed, is counted, with where it is read.
  const open = async () => { const r = await read(at('cut-2')); return [r.problems.filter((x) => x.check === 'unanswered_owner_note').map((x) => /"(.*)"/.exec(x.says)[1]), r.measured.find((x) => /no answer either/.test(x))]; };
  assert.deepEqual(await open(), [['this gray is too long'], `1 older sentence of theirs has no answer either: cut0://notes/${P}?status=open.`]);
  for (let i = 1; i <= 26; i++) await say(`more ${i}`, i === 26 ? 'cut-2:1.50' : null);
  const [listed, older] = await open(); assert.deepEqual([listed.length, listed[0], listed.includes('more 2'), listed.includes('more 1')], [25, 'more 26', true, false]); assert.match(older, /^3 older sentences of theirs have no answer either/);

  assert.match(JSON.stringify(await read(at('cut-9'), 404)), /cut-9.*is no cut that was sent \(the newest: cut-1, cut-2\), and no version of a part/);
  assert.equal((await read(`${at('cut-1')}?limit=1`)).problems.length, 1);
});
