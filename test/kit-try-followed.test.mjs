// A try as cut0 has it: a version beside the one it came from, with why and what was asked for, even where its sound
// alone differs; the movie of each is its own; and what the person chooses is what the next cut is made of.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { ROOT, boardGet, forged, ownerPost, request, startTestDaemon, tool, waitFor } from './helpers.mjs';
import { change, kitFilmFolder } from './kit-film.mjs';

const P = 'made';
const WHY = 'The song steps back, so the last colour is what stays.';

test('from a sentence to a version beside the old one, into the next cut and back', async (t) => {
  const film = kitFilmFolder({ Opening: ['white', 'gray'], Ending: ['blue', 'yellow'] });
  const dir = path.dirname(film);
  const d = await startTestDaemon('kit-try', { dataDir: path.join(dir, 'data'), keyDir: path.join(dir, 'keys'), footage: [film], workFolders: false, workFoldersSettleMs: 0, claudeCode: false, fcpWatch: false });
  t.after(() => d.stop());
  const look = async () => { for (let i = 0; i < 3; i++) { d.workFolders.tick(); await d.workFolders.idle(); } };
  const kit = async (sub, ...args) => {
    const seen = setInterval(() => d.workFolders.tick(), 300);
    try {
      const r = await new Promise((done) => { execFile(process.execPath, [path.join(ROOT, 'bin/cut0.mjs'), 'kit', sub, film, ...args, '--json', '--project', P, '--data', path.join(dir, 'data'), '--keys', path.join(dir, 'keys')], { maxBuffer: 1 << 26 }, (e, out, err) => done({ code: e?.code ?? 0, out, err })); });
      assert.equal(r.code, 0, r.err);
      return JSON.parse(r.out);
    } finally { clearInterval(seen); }
  };
  const versions = async (part) => (await boardGet(d, `/api/board/film-cut/versions?project=${P}`)).json.parts.find((p) => p.name === part);
  assert.equal((await tool(d, d.leadToken, 'ingest', { project: P, folder: film, title: 'Made up' })).status, 200);
  await waitFor(() => d.store.listAssets(P).length >= 7);
  await ownerPost(d, 'work_folder', { project: P, folder: film, on: true });
  await kit('send', '--name', 'cut-1', '--told', 'Four colours over one song.', '--no-clock');
  await look();
  const first = (await versions('Ending')).made[0];
  assert.ok(first, 'cut0 has the version that is in the cut');

  // What an open page has now. Read before the command: while that runs the folder is looked at too, and may be told already.
  const page = () => d.workFolders.streamState().mark;
  const before = page();
  // The sentence: one command says all it takes, one more makes it.
  const { list } = await kit('try', '--part', 'Ending', '--name', 'quieter', '--why', WHY, '--asked', 'try the ending quieter');
  // From then on until it is made an open page has it as being made, beside the one it is made from.
  await look();
  const making = await versions('Ending');
  assert.deepEqual(making.making.map(({ since, ...x }) => x), [{ name: 'quieter', why: WHY, asked: 'try the ending quieter', from: 'film' }]);
  assert.deepEqual([making.others, (await versions('Opening')).making], [[], []]);
  assert.notEqual(page(), before, 'an open page hears of it');
  change(path.join(film, list), (rows) => rows.map((r) => (r.kind === 'snd' ? { ...r, level_db: -10 } : r)));
  const made = await kit('try', '--part', 'Ending', '--name', 'quieter');
  await look();
  assert.match(made.version ?? '', /^b\d+$/);
  assert.notEqual(made.version, first, 'a try of the sound alone is a version of its own');
  assert.match(made.for_person, new RegExp(`Ending, quieter, is ready to watch beside the one it came from: http://localhost:${d.port}/#/see/${made.version}$`));
  const b = d.store.getBranch(made.version);
  assert.deepEqual([b.parent, b.rationale, b.state], [first, WHY, 'done']);
  assert.notEqual(d.store.getBranch(first).rationale, WHY, 'and its reason is not said of the one it came from');

  assert.deepEqual((await versions('Ending')).making, [], 'and is being made no longer');

  // Each its own movie: the one in the film keeps the one the film was made with, the try has its own.
  const movie = async (id) => {
    const p = (await boardGet(d, `/api/board/shots?project=${P}&version=${id}`)).json.preview;
    if (p?.status !== 'ready') return p?.status ?? null;
    const bytes = (await request(`${d.api}${p.url}`, { headers: forged(d) })).body;
    return ['renders/ending-preview.mp4', 'renders/tries/ending-quieter.mp4'].filter((f) => bytes.equals(fs.readFileSync(path.join(film, f)))).join(' ');
  };
  await waitFor(async () => (await movie(first)) && (await movie(made.version)));
  assert.equal(await movie(first), 'renders/ending-preview.mp4');
  assert.equal(await movie(made.version), 'renders/tries/ending-quieter.mp4');

  // What the page has of it: why, what was asked, which one it came from and what differs from that one.
  const beside = await versions('Ending');
  assert.deepEqual([beside.made, beside.own.from], [[first], null]);
  const [o] = beside.others;
  assert.ok(beside.own.first < o.first, `the one made later is the newer one: ${beside.own.first}, ${o.first}`);
  assert.deepEqual([beside.others.length, o.made, o.called, o.why, o.asked, o.from.id, o.from.against.music_db, o.from.against.same_pictures], [1, [made.version], 'quieter', WHY, 'try the ending quieter', 'film', -10, true]);

  // They choose it on the page; the agent hears it, and one command makes the cut.
  const chose = await ownerPost(d, 'precedent', { project: P, kind: 'note', scope: 'item', text: 'Use Ending: quieter.', origin: `made:${made.version}` });
  assert.equal(chose.status, 201, chose.text);
  const chosen = await versions('Ending');
  assert.deepEqual([chosen.others[0].wanted, chosen.others[0].working, chosen.own.wanted], [chose.json.ref, undefined, null]);
  const next = await kit('next', '--told', 'The ending is the quieter one.', '--no-clock');
  await look();
  assert.deepEqual(next.changed.map((c) => [c.part, c.version, c.by]), [['Ending', 'quieter', 'person']]);
  assert.deepEqual(next.unchanged, ['Opening']);
  assert.equal(next.sent.name, 'cut-2');
  const now = await versions('Ending');
  assert.deepEqual([now.made, now.cuts], [[made.version], ['cut-2']], 'the film has the quieter one, and it is the version they chose');
  assert.deepEqual([now.own.first, now.others[0].first], [o.first, beside.own.first], 'a cut that takes it makes it no newer');
  assert.deepEqual([now.own.why, now.own.from, now.others[0].cuts, now.others[0].wanted], [WHY, { id: 'cut:cut-1', against: now.own.from.against }, ['cut-1'], null]);
  assert.notEqual(await movie(first), 'renders/ending-preview.mp4', 'the movie of the part is the new version\'s now, and never shown as the old one');

  // Back to the first one, by its name in cut0.
  const back = await kit('next', '--use', `Ending=${first}`, '--told', 'The ending is loud again.', '--no-clock');
  await look();
  assert.deepEqual(back.changed.map((c) => c.differs), ['Same shots, music much louder']);
  assert.deepEqual((await versions('Ending')).made, [first]);

  // Each is known by its picture: what it brought is on it before the film has it and after, and the others keep theirs.
  const begun = await kit('try', '--part', 'Ending', '--name', 'green', '--why', 'It ends on the meadow.');
  change(path.join(film, begun.list), (rows) => rows.map((r) => (r.row === 'V2' ? { ...r, file: 'Footage/green.mp4' } : r)));
  const turned = await kit('try', '--part', 'Ending', '--name', 'green');
  await look();
  const clips = async () => { const p = await versions('Ending'); return Object.fromEntries([p.own, ...p.others].map((v) => [(v.made ?? p.made).find((id) => ids.includes(id)), v.picture?.clip ?? v.picture?.asset ?? null])); };
  const ids = [first, made.version, turned.version];
  const seen = await clips();
  assert.ok(d.store.assetPaths(seen[turned.version], P).some((x) => path.basename(x.path) === 'green.mp4'), 'the shot it brought');
  assert.notEqual(seen[first], seen[turned.version]);
  await kit('next', '--use', 'Ending=green', '--told', 'The ending is green.', '--no-clock');
  await look();
  assert.equal((await versions('Ending')).made[0], turned.version);
  assert.deepEqual(await clips(), seen, 'whatever the film has');
});
