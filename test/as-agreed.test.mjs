// What a cut is made of, held against what the person agreed to (src/as-agreed.mjs): a song they never said yes to, parts of another
// name than those they agreed to, a story they did not choose. One sentence for each, and none where it is theirs. The films are made
// up: lists alone here, and at the end one that is sent and asked for by an agent.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { boardGet, mint, ownerPost, startTestDaemon, tool, waitFor } from './helpers.mjs';
import { kitFilmFolder, listOf, rowsOf } from './kit-film.mjs';
import { clipId, listFilm } from './list-film.mjs';
import { asAgreed, saidOfSongs, songNamed, unmeasured } from '../src/as-agreed.mjs';
import { buildKitPreview } from '../src/kit/preview.mjs';
import { withQos } from '../src/media.mjs';
import { DAEMON, OWNER } from '../src/refusal.mjs';
import { readSentFilmTimeline } from '../src/sent-films.mjs';
import { happeningsFrom } from '../src/stories.mjs';
import { saveProjectFormat } from '../src/work-folders/project-format.mjs';

const P = 'made';
after(() => happeningsFrom(null));
const AGENT = { owner: false, seen: (_p, cls) => cls === 'D', shown: () => true };
const song = (name) => [[`${name}.m4a`, 0, 0, 6, { role: 'music' }]];
const part = (clip, name) => ({ shots: [[clip, 0, 6]], sounds: name ? song(name) : [] });
const film = (t) => {
  const f = listFilm(t, { name: 'as-agreed' });
  const says = (cut = null) => asAgreed(f.store, P, readSentFilmTimeline(f.store, P, { name: cut, working: cut === null, root: f.root, lists: true }), { reader: AGENT, files: true }).map((x) => x.says);
  return { ...f, says, plan: (x) => f.store.setStoryPlan(OWNER, P, { premise: 'A week by the sea.', ...x }) };
};

test('a song nobody named is told until they say yes to it, by its name, by a question or by a yes to a cut that has it', (t) => {
  const f = film(t); f.write({ Sunset: part('a', 'Second Song') });
  const [asked, ...more] = f.says(); assert.deepEqual(more, []);
  assert.match(asked, /^They have not said yes to its song, Second Song\. /);
  f.relay({ text: 'the colours are nice', verdict: 'note' }); assert.equal(f.says().length, 1, 'a word on something else is no word on the song');
  const n = film(t); n.write({ Sunset: part('a', 'Second Song') }); n.relay({ text: 'change the cut where Second Song drops', verdict: 'note' }); assert.deepEqual(n.says(), [], 'they know of the song, and said nothing against it');

  const yes = [{ text: 'use second song for all of it', verdict: 'note' }, { text: 'yes', verdict: 'yes', context: 'May I use Second Song under all of it?' }];
  for (const v of yes) { const g = film(t); g.write({ Sunset: part('a', 'Second Song') }); g.relay(v); assert.deepEqual(g.says(), [], v.text); }

  f.send('cut-1', { Sunset: part('a', 'Second Song') }); f.relay({ text: 'this is it', verdict: 'yes', version: 'cut-1' });
  f.write({ Sunset: part('b', 'Second Song') }); assert.deepEqual(f.says(), []);
  f.write({ Sunset: part('b', 'Third Song') }); assert.match(f.says()[0], /^They have not said yes to its song, Third Song\. /);
  // A film with no song at all has none to ask about.
  f.write({ Sunset: part('b') }); assert.deepEqual(f.says(), []);
});

test('a song they said no to is told with their words, and the newest word holds', (t) => {
  const f = film(t); f.write({ Sunset: part('a', 'Second Song') });
  const [no] = f.relay({ text: 'Do not use Second Song, it is too slow', verdict: 'note' }).items;
  assert.match(f.says()[0], new RegExp(`^Of its song, Second Song, they said "Do not use Second Song, it is too slow" \\(${no.id}\\)\\. `));
  f.relay({ text: 'ok, use Second Song after all', verdict: 'note' }); assert.deepEqual(f.says(), []);
  f.relay({ text: 'no', verdict: 'no', context: 'Shall Second Song stay?' }); assert.match(f.says()[0], /^Of its song, Second Song, they said "no" \(t\d+\)\. /);
  f.relay({ text: 'the cut where Second Song drops comes late', verdict: 'note' }); assert.match(f.says()[0], /they said "no"/, 'a word on something else that names it takes back no no');
  // "Not this one but that one", in one breath.
  f.relay({ text: 'use Third Song instead of Second Song', verdict: 'note' }); assert.match(f.says()[0], /^Of its song, Second Song, they said "use Third Song instead of Second Song"/);
  f.write({ Sunset: part('a', 'Third Song') }); assert.deepEqual(f.says(), []);
  // What they keep to themselves is no word of an agent's, and a song they kept a no to is one they have not said yes to.
  const g = film(t); g.write({ Sunset: part('a', 'Second Song') }); g.relay({ text: 'never Second Song', verdict: 'note', class: 'P' }); assert.match(g.says()[0], /^They have not said yes to its song, Second Song\. (?!.*never)/);
});

test('what they said of single songs: a yes, a no and a doubt, each with their words, and nothing of one that only came up', (t) => {
  const f = film(t); f.write({ Sunset: part('a') }); const songs = ['Second Song', 'Third Song', 'Paper Boats', 'Old Street', 'Far Away'].map((name) => ({ asset: null, name }));
  const said = (reader = AGENT) => saidOfSongs(f.store, P, songs, { reader, root: f.root }).map((x) => [songs[x.index].name, x.says, x.text]);
  assert.deepEqual(said(), []);
  f.relay({ text: 'never use Second Song again', verdict: 'note' }); f.relay({ text: 'I am not sure about Third Song', verdict: 'note' }); f.relay({ text: 'the pictures are not sure footed, but please use Paper Boats', verdict: 'note' });
  f.relay({ text: 'the lamp comes on as Old Street begins', verdict: 'note' }); f.relay({ text: 'not Far Away, please', verdict: 'note', class: 'P' });
  const open = [['Second Song', 'no', 'never use Second Song again'], ['Third Song', 'unsure', 'I am not sure about Third Song'], ['Paper Boats', 'yes', 'the pictures are not sure footed, but please use Paper Boats']];
  assert.deepEqual(said(), open);
  assert.deepEqual(said({ owner: true, seen: () => true, shown: () => true }), [...open, ['Far Away', 'no', 'not Far Away, please']]);
  f.relay({ text: 'maybe Second Song after all', verdict: 'note' }); assert.equal(said()[0][1], 'unsure', 'the newest word holds');
  const [x] = saidOfSongs(f.store, P, songs, { reader: AGENT, root: f.root }); assert.match(x.id, /^t\d+$/); assert.match(x.time, /^\d{4}-/);
});

test('a song and parts other than those of the plan they confirmed are told, and the same ones are not', (t) => {
  const f = film(t); f.plan({ parts: [{ name: 'The fall', order: 1 }, { name: 'Laugh', order: 2 }], songs: [{ title: 'First Song' }] });
  f.write({ Sunset: part('a', 'Second Song'), Goodbye: part('b', 'Second Song') });
  const says = f.says(); assert.equal(says.length, 2);
  assert.match(says[0], /^Second Song is in it, and they agreed to First Song\. /);
  assert.match(says[1], /^Its parts are Sunset and Goodbye, and they agreed to The fall and Laugh\. /);
  // Another file of it, one that cut0 kit song made shorter, a part with its name written otherwise, and credits that no plan speaks of.
  for (const name of ['First Song', 'Some Band - First Song (Official Video)', 'First Song-90_0s-big-52_0', '01 First Song']) { f.write({ THE_FALL: part('a', name), Laugh: part('b', name), Credits: part('c', name) }); assert.deepEqual(f.says(), [], name); }
  // Only the first of them so far is no other part; the two of them the other way round are.
  f.write({ 'The fall': part('a', 'First Song') }); assert.deepEqual(f.says(), []);
  f.write({ Laugh: part('b', 'First Song'), 'The fall': part('a', 'First Song') }); assert.match(f.says()[0], /^Its parts are Laugh and The fall, and they agreed to The fall and Laugh\. /);
  // What they said since they agreed to it holds before the plan.
  f.write({ 'The fall': part('a', 'Second Song') }); assert.equal(f.says().length, 1); f.relay({ text: 'Second Song is much better here', verdict: 'note' }); assert.deepEqual(f.says(), []);
  // A plan that only an agent wrote is agreed to by nobody.
  const g = film(t); g.store.setStoryPlan({ actor: 'chat', type: 'agent' }, P, { premise: 'Mine.', parts: [{ name: 'One', order: 1 }], songs: [{ title: 'Second Song' }] });
  g.write({ Two: part('a', 'Second Song') }); assert.match(g.says()[0], /^They have not said yes to its song/); assert.equal(g.says().length, 1);
});

const HAPS = ['a', 'b', 'c', 'd'].map((c, i) => ({ id: `hp${i + 1}`, day: '2026-05-02', title: `Thing ${c}`, what: `Thing ${c}.`, clips: [{ asset: clipId(c), s: 60 }], best: { asset: clipId(c), in_s: 0, out_s: 6 }, by: { what: 'agent' }, held: null }));
test('a cut laid from another story than the one they chose names both, and one in no order of theirs is told too', (t) => {
  happeningsFrom(() => HAPS); const f = film(t); f.relay({ text: 'use second song', verdict: 'note' });
  const way = (name, order) => f.store.storyWay({ actor: 'chat', type: 'agent' }, P, null, { action: 'offer', name, does: 'x', costs: 'y', moments: order.map((n) => ({ happening: `hp${n}`, job: 'j', feel: 0, why: 'w' })), batch: 0 }).ref;
  const back = way('Backwards', [4, 3, 2, 1]); const asWas = way('As it was', [1, 2, 3, 4]);
  const lists = (story, ...order) => { f.write(Object.fromEntries(order.map((n) => [`Part ${n}`, part('abcd'[n - 1], 'Second Song')]))); if (story) for (const n of order) fs.appendFileSync(f.list(`Part ${n}`), `# story ${story} hp${n} | j | 0 | w\n`); };
  lists(back, 4, 3, 2, 1); assert.match(f.says()[0], new RegExp(`^It was laid from the story "Backwards" \\(${back}\\), which they have not chosen\\. `));
  f.store.storyWay({ actor: 'relayed', type: 'agent', relayed_by: 'chat' }, P, asWas, { action: 'choose', relayed_by: 'chat' });
  assert.match(f.says()[0], new RegExp(`^It was laid from the story "Backwards" \\(${back}\\), and they chose "As it was" \\(${asWas}\\)\\. `)); assert.equal(f.says().length, 1);
  lists(asWas, 1, 2, 3, 4); assert.deepEqual(f.says(), []);
  // Laid by hand: in the order of theirs, or as far as it goes, it is theirs.
  for (const order of [[1, 2, 3, 4], [1, 2], [2, 4]]) { lists(null, ...order); assert.deepEqual(f.says(), [], order.join()); }
  lists(null, 4, 3, 2, 1); assert.match(f.says()[0], new RegExp(`^They chose the story "As it was" \\(${asWas}\\), and 1 of the 4 happenings in this cut follows its order\\. `));
});

test('which song they named is read from its whole name or from its title alone', () => {
  const songs = ['Some Band - Low Tide (Official Video)', 'Paper-Boat', 'Tide'].map((name) => ({ name })); const named = (said) => songNamed(songs, said)?.name ?? null;
  assert.equal(named('low tide please, all of it'), songs[0].name);
  assert.equal(named('the paper boat one'), 'Paper-Boat');
  assert.equal(named('Do not use Low Tide. Take Paper-Boat.'), 'Paper-Boat', 'one they do not want is not the one they named');
  assert.equal(named('something quiet'), null);
});

test('rules that nothing measures are named, a few of them, and those with a check are not', (t) => {
  const f = film(t); assert.equal(unmeasured(f.store, P, AGENT), null);
  const [a] = f.relay({ text: 'Do not use a song I have not said yes to.', verdict: 'rule' }).items; f.relay({ text: 'Mine alone.', verdict: 'rule', class: 'P' });
  assert.equal(unmeasured(f.store, P, AGENT), `cut0 cannot measure "Do not use a song I have not said yes to." (${a.id})`);
  f.relay(...['one', 'two', 'three'].map((x) => ({ text: `Rule ${x}.`, verdict: 'rule' })));
  assert.match(unmeasured(f.store, P, AGENT), /^cut0 cannot measure "Rule three\." \(t\d+\), "Rule two\." \(t\d+\) and 2 more of their rules \(cut0:\/\/precedents\/made\)$/);
});

test('an agent reads all of it as a cut is sent and in its list of problems, and nothing is held up', { timeout: 300000 }, async (t) => {
  const at = kitFilmFolder({ Sunset: ['white', 'gray'], Goodbye: ['red', 'green'] });
  fs.renameSync(path.join(at, 'song.m4a'), path.join(at, 'Second Song.m4a'));
  for (const f of ['SUNSET', 'GOODBYE'].map((x) => path.join(at, 'film/v1', `${x}.tsv`))) fs.writeFileSync(f, listOf(rowsOf(f).map((r) => (r.role === 'music' ? { ...r, file: 'Second Song.m4a' } : r))));
  const d = await startTestDaemon('as-agreed', { workFolders: false, workFoldersSettleMs: 0, claudeCode: false, fcpWatch: false }); t.after(() => d.stop());
  assert.equal((await tool(d, d.leadToken, 'ingest', { project: P, folder: at, title: 'Made up' })).status, 200);
  await waitFor(() => d.store.listAssets(P).length >= 7);
  await ownerPost(d, 'work_folder', { project: P, folder: at, on: true });
  saveProjectFormat(d.store, DAEMON, P, { project_root: at, manifest: { path: 'film/v1/FILM.tsv' }, parts_dir: 'film/v1', sent_dir: 'film/v1/sent', last_sent_file: 'film/v1/LAST-SENT.txt', previews_dir: 'renders', fps: '24', duration_basis: 'frames' });
  const chat = await mint(d, 'chat-one', ['read', 'propose', 'relay']);
  assert.equal((await ownerPost(d, 'story_plan', { project: P, premise: 'He falls, and everybody laughs.', parts: [{ name: 'Fall' }, { name: 'Laugh' }], songs: [{ title: 'First Song' }] })).status, 201);
  const rule = (await tool(d, chat, 'relay', { project: P, verdicts: [{ text: 'Do not use a song I have not said yes to.', verdict: 'rule' }] })).json.items[0].id;

  const sent = await withQos('nice', () => buildKitPreview(at, { name: 'cut-1', sent: true, told: 'Colours over a song.', store: d.store, project: P }));
  assert.match(sent.line, /Second Song is in it, and they agreed to First Song\./); assert.match(sent.line, /Its parts are Sunset and Goodbye, and they agreed to Fall and Laugh\./);
  assert.ok(sent.line.includes(`cut0 cannot measure "Do not use a song I have not said yes to." (${rule})`), sent.line);
  for (let i = 0; i < 3; i++) { d.workFolders.tick(); await d.workFolders.idle(); }
  await waitFor(async () => (await boardGet(d, `/api/board/film-cut?project=${P}`)).json.newest === 'cut-1');
  const told = (await tool(d, chat, 'read', { uri: `cut0://problems/${P}/cut-1` })).json; const its = told.problems.filter((x) => x.source === 'agreed');
  assert.deepEqual(its.map((x) => [x.check, x.blocking]), [['song_not_agreed', false], ['parts_not_agreed', false]], JSON.stringify(told));
  // By its id: a file is never named to an agent through the door.
  const id = d.store.db.prepare("SELECT asset FROM asset_paths WHERE path LIKE '%Second Song%'").get().asset;
  assert.ok(its[0].says.startsWith(`${id} is in it, and they agreed to First Song. `), its[0].says); assert.deepEqual([its[0].at_s, its[0].clips], [0, [id]]); assert.doesNotMatch(JSON.stringify(its), /Second Song|\.m4a/);
  assert.equal(told.checked.agreed, 'checked'); assert.equal(told.checked['owner rules'], `in part: cut0 cannot measure "Do not use a song I have not said yes to." (${rule})`);
  assert.match(told.line, new RegExp(`In part: owner rules \\(cut0 cannot measure .*${rule}\\)`)); assert.equal(told.blocking, 0);
  // One version of one part says the same of the rules.
  const part_ = (await tool(d, chat, 'read', { uri: `cut0://problems/${P}/${told.parts[0].version}` })).json; assert.equal(part_.checked['owner rules'], told.checked['owner rules']); assert.match(part_.line, /In part: owner rules \(/);
});
