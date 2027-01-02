// The movies a person was sent in a chat, with what they typed next (src/claude-code/shown.mjs, src/kit/shown.mjs, src/tries.mjs): kept in the
// folder of the film by `cut0 kit shown`, and read from there by the page of tries. The chats, the films and the words are made up.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { sentHere } from '../src/claude-code/shown.mjs';
import { shownIn } from '../src/kit/shown.mjs';
import { runKitCli } from '../src/kit/cli.mjs';
import { createPlacePages, triesOf } from '../src/place-pages.mjs';
import { TRIES_FILE, calledBy, createTries, partOfTry, readTries, stretchOfTry, writeTries } from '../src/tries.mjs';
import { listFilm } from './list-film.mjs';
import { tmpDir } from './helpers.mjs';

const CHAT = '11111111-2222-4333-8444-555555555555';
const at = (min) => new Date(Date.UTC(2026, 4, 3, 10, 0) + min * 60000).toISOString();
const typed = (min, text, more = {}) => JSON.stringify({ type: 'user', timestamp: at(min), sessionId: CHAT, message: { role: 'user', content: text }, ...more });
const amid = (min, text) => JSON.stringify({ type: 'attachment', timestamp: at(min), sessionId: CHAT, attachment: { type: 'queued_command', prompt: text, origin: { kind: 'human' } } });
let n = 0;
const sent = (min, files, caption, { fails = false, more = {} } = {}) => {
  const id = `toolu_${++n}`;
  return [JSON.stringify({ type: 'assistant', timestamp: at(min), sessionId: CHAT, message: { role: 'assistant', content: [{ type: 'tool_use', id, name: 'SendUserFile', input: { files, caption } }] }, ...more }),
    JSON.stringify({ type: 'user', timestamp: at(min), sessionId: CHAT, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: fails ? 'no such file' : 'sent', ...(fails ? { is_error: true } : {}) }] }, toolUseResult: {} })];
};
// A record of a chat, and a folder of a film with these movies in it.
function made(lines, movies = []) {
  const home = tmpDir('tries'); const film = path.join(home, 'film');
  for (const m of ['renders/opening-1.mp4', ...movies]) { fs.mkdirSync(path.dirname(path.join(film, m)), { recursive: true }); fs.writeFileSync(path.join(film, m), 'made up'); }
  fs.writeFileSync(path.join(film, 'cut0.project.json'), '{}');
  const dir = path.join(home, 'claude/projects/a-chat'); fs.mkdirSync(dir, { recursive: true });
  const record = path.join(dir, `${CHAT}.jsonl`);
  const say = (...more) => fs.appendFileSync(record, `${more.flat().join('\n')}\n`);
  say(...lines(film));
  const env = { CLAUDE_CONFIG_DIR: path.join(home, 'claude'), CLAUDE_CODE_SESSION_ID: CHAT };
  const shown = (o = {}) => shownIn(film, { env, probe: async () => ({ format: { duration: '12.5' } }), ...o });
  return { film, env, say, shown, tries: () => readTries(film).tries };
}
const words = (t) => t.said.map((w) => w.text);

test('each movie that was sent stands with what they typed next, until the next one or until they were silent for a while', async () => {
  const f = made((film) => [
    typed(0, 'make me an opening'), ...sent(1, [`${film}/renders/opening-1.mp4`], 'The boat comes first.'), typed(3, 'too slow'), amid(5, 'and the gulls are too loud'), typed(5.2, 'and the gulls are too loud'), typed(90, 'what is for dinner'),
    ...sent(100, [`${film}/renders/opening-2.mp4`], 'Faster.'), ...sent(101, [`${film}/renders/ending-1.mp4`], 'And an ending.'), typed(104, 'both are better'),
    ...sent(110, ['/somewhere/else.mp4'], 'Another film.'), typed(111, 'not this one'), ...sent(120, [`${film}/renders/missing.mp4`], 'It did not go.', { fails: true }), typed(121, 'I see nothing'),
    ...sent(130, [`${film}/renders/sheet.jpg`], 'Stills.'), typed(131, 'these are dark'),
  ], ['renders/opening-2.mp4', 'renders/ending-1.mp4']);
  const out = await f.shown();
  const [one, two, three, ...rest] = f.tries();
  assert.equal(rest.length, 0, 'what is of another film, what did not go and what is no movie is none');
  assert.deepEqual([one.n, one.files, one.told, words(one)], [1, [{ file: 'renders/opening-1.mp4', long_s: 12.5 }], 'The boat comes first.', ['too slow', 'and the gulls are too loud']], 'a message that had to wait is there once');
  assert.deepEqual([words(two), words(three)], [['both are better'], ['both are better']], 'sent one right after another, they have the same answer');
  assert.deepEqual([out.added, out.without_idea], [[1, 2, 3], [1, 2, 3]]);
  assert.match(out.line, /^3 movies new, 3 tries in cut0\.tries\.json\./);
  assert.match(out.line, /\nThey typed this after several movies, so it stands at each of them\. It may be of one alone: take it out of said of the others\.\n {2}2, 3 \u00b7 "both are better"\n/);
  assert.doesNotMatch((await f.shown()).line, /several movies/, 'said once');
});

test('files they put into the chat are no words of theirs, and words beside a file are', async () => {
  const f = made((film) => [...sent(1, [`${film}/renders/opening-1.mp4`], 'The boat.'), typed(2, '@"/Users/somebody/My Songs/paper boats.m4a"'), typed(3, '@/tmp/street.m4a '), typed(4, '@"/tmp/paper boats.m4a" this song is better'), typed(5, 'ask anna@home about it')]);
  const out = await f.shown();
  assert.deepEqual(words(f.tries()[0]).map((w) => w.replace(/^@"[^"]*" /, '')), ['this song is better', 'ask anna@home about it']);
  assert.doesNotMatch(out.line, /several movies/);
});

test('what they write on a card of questions after it is said of it as well', async () => {
  const card = (min, answer) => JSON.stringify({ type: 'user', timestamp: at(min), sessionId: CHAT, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'x', content: 'answered' }] }, toolUseResult: { questions: [{ question: 'Which one?', options: [{ label: 'This one' }, { label: 'None' }] }], answers: { 'Which one?': answer } } });
  const f = made((film) => [...sent(1, [`${film}/renders/opening-1.mp4`], 'The boat.'), card(2, 'this one, and darker'), card(3, 'This one'), typed(4, 'and shorter')]);
  await f.shown();
  assert.deepEqual(words(f.tries()[0]), ['this one, and darker', 'and shorter']);
});

test('run again it adds what came since, and leaves what was written and taken out', async () => {
  const f = made((film) => [...sent(1, [`${film}/renders/opening-1.mp4`], 'The boat.'), typed(2, 'too slow'), typed(3, 'my back hurts')]);
  await f.shown({ set: { part: 'Opening', idea: 'The Boat First', answer: 'no' } });
  // By hand: what is of something else is taken out.
  const file = readTries(f.film); file.tries[0].said.pop(); writeTries(f.film, file);
  const before = fs.readFileSync(path.join(f.film, TRIES_FILE), 'utf8');
  const none = await f.shown();
  assert.deepEqual([none.added, none.answered, fs.readFileSync(path.join(f.film, TRIES_FILE), 'utf8')], [[], [], before]);
  f.say(typed(4, 'and too dark'), ...sent(9, [`${f.film}/renders/opening-1.mp4`], 'Lighter.'));
  const more = await f.shown({ set: { idea: 'Light', after: '1' } });
  assert.deepEqual([more.added, more.answered], [[2], [1]]);
  const [a, b] = f.tries();
  assert.deepEqual([words(a), a.part, a.idea, a.answer], [['too slow', 'and too dark'], 'Opening', 'The Boat First', 'no']);
  assert.deepEqual([b.n, b.idea, b.after, b.said], [2, 'Light', 1, []]);
  // Answered later: the newest, or the one that is named.
  f.say(typed(12, 'yes that one'));
  await f.shown({ set: { answer: 'liked' } });
  assert.deepEqual(f.tries().map((t) => t.answer), ['no', 'liked']);
  await assert.rejects(f.shown({ set: { answer: 'great' } }), /liked, yes, partly, no/);
  await assert.rejects(f.shown({ set: { try: '9', idea: 'x' } }), /no try 9/);
  await assert.rejects(f.shown({ set: { after: '2' } }), /no other try 2/);
});

test('what is written into the file while the movies are looked at stays in it', async () => {
  const f = made((film) => [...sent(1, [`${film}/renders/opening-1.mp4`], 'The boat.'), typed(2, 'too slow')]);
  await f.shown({ set: { idea: 'The Boat First' } });
  f.say(...sent(9, [`${f.film}/renders/opening-1.mp4`], 'Lighter.'), typed(10, 'better'));
  let looked = 0;
  const more = await f.shown({ set: { idea: 'Light' }, probe: async () => {
    // By hand, or by another chat, in the middle of it.
    if (!looked++) { const file = readTries(f.film); file.tries[0].answer = 'partly'; file.tries[0].said[0].text = 'too slow, but the boat is good'; writeTries(f.film, file); }
    return { format: { duration: '12.5' } };
  } });
  assert.deepEqual([more.added, looked, f.tries().map((t) => [t.n, t.idea, t.answer, words(t)])], [[2], 2, [[1, 'The Boat First', 'partly', ['too slow, but the boat is good']], [2, 'Light', null, ['better']]]]);
});

test('a file that is put right by hand is read as far as it can be, and never written over where it is broken', async () => {
  const f = made(() => [typed(0, 'hello')]);
  assert.deepEqual([(await f.shown()).tries, fs.existsSync(path.join(f.film, TRIES_FILE))], [0, false], 'nothing was sent: no file for it');
  const ok = { n: 1, at: at(1), files: [{ file: 'renders/opening-1.mp4', long_s: 12 }], said: [] };
  const put = (tries) => fs.writeFileSync(path.join(f.film, TRIES_FILE), JSON.stringify({ tries }));
  put([ok, { ...ok, n: 2, files: [{ file: '../other/x.mp4' }] }, { ...ok, n: 3, answer: 'meh', after: 8 }, { ...ok, n: 1 }]);
  const { tries, wrong } = readTries(f.film);
  assert.deepEqual([tries.map((t) => [t.n, t.answer, t.after]), wrong.map((w) => w.field)], [[[1, null, null], [1, null, null], [3, null, null]], ['tries[1].files', 'tries[2].answer', 'n', 'after']]);
  // Written anew it would be without what could not be read, and that is gone for good: it is said, and the file stays.
  const was = fs.readFileSync(path.join(f.film, TRIES_FILE), 'utf8');
  f.say(...sent(5, [`${f.film}/renders/opening-1.mp4`], 'The boat.'), typed(6, 'better'));
  await assert.rejects(f.shown(), (e) => /cannot be read in 4 places, so nothing was written into it/.test(e.message) && /\n  Try 2: files /.test(e.message));
  assert.equal(fs.readFileSync(path.join(f.film, TRIES_FILE), 'utf8'), was);
  put([ok]);
  assert.deepEqual([(await f.shown()).added, f.tries().map((t) => words(t))], [[2], [[], ['better']]]);
  fs.writeFileSync(path.join(f.film, TRIES_FILE), '{ "tries": [');
  await assert.rejects(f.shown(), /no JSON any more/);
  assert.equal(fs.readFileSync(path.join(f.film, TRIES_FILE), 'utf8'), '{ "tries": [');
});

test('written anew the file has all that was in it: what would be gone is named, and then nothing is written', async () => {
  const f = made(() => [typed(0, 'hello')]); const file = path.join(f.film, TRIES_FILE);
  const ok = { n: 1, at: at(1), part: 'Opening', files: [{ file: 'renders/opening-1.mp4', long_s: 12 }], said: [{ at: at(2), text: 'too slow' }] };
  const one = (more) => ({ tries: [{ ...ok, ...more }] });
  const put = (all) => { const text = JSON.stringify(all); fs.writeFileSync(file, text); return text; };
  // Their words alone are understood as well.
  for (const said of ['too slow', ['too slow', 'and my sister is crying'], [{ text: 'too slow' }]]) {
    put(one({ said })); await f.shown();
    assert.deepEqual([words(f.tries()[0]), f.tries()[0].said[0].at], [[said].flat().map((w) => w.text ?? w), at(1)]);
  }
  const movie = (more) => one({ files: [{ ...ok.files[0], ...more }] });
  const cases = [
    [one({ note: 'she asked for it again' }), 'tries[0].note'], [one({ from_s: 2 }), 'tries[0].from_s'],
    [movie({ from_s: '0:04' }), 'tries[0].files[0].from_s'], [movie({ note: 'the phone one' }), 'tries[0].files[0].note'],
    [one({ said: 7 }), 'tries[0].said[0]'], [one({ said: [{ at: 'on Sunday', text: 'no' }] }), 'tries[0].said[0]'], [one({ said: [{ words: 'no' }] }), 'tries[0].said[0]'],
    [[ok], 'tries'], [{ tries: { 1: ok } }, 'tries'], ['none yet', 'tries'], [{ tries: [ok], chats: [] , ideas: ['The Boat First'] }, 'chats ideas'],
  ];
  for (const [given, field] of cases) {
    const was = put(given);
    assert.equal(readTries(f.film).wrong.map((w) => w.field).join(' '), field);
    await assert.rejects(f.shown(), /so nothing was written into it/, field);
    assert.equal(fs.readFileSync(file, 'utf8'), was, field);
  }
  // Empty is nothing: no field of it is missed.
  put({ tries: [{ ...ok, told: '', note: '', after: null, said: [] }], chats: null });
  await f.shown();
  assert.equal(f.tries().length, 1);
});

test('while the folder of a film is away its tries stay as they were, and another folder found in its place has none of them', async (t) => {
  const f = made((film) => [...sent(1, [`${film}/renders/opening-1.mp4`], 'The boat.'), typed(2, 'too slow')]);
  await f.shown();
  let root = f.film; const tries = createTries({ rootOf: () => root, projects: () => ['harbour'] });
  const how = () => [tries.of('harbour').length, tries.films()];
  assert.deepEqual(how(), [1, ['harbour']]);
  const away = `${f.film}-away`; fs.renameSync(f.film, away); t.after(() => fs.rmSync(away, { recursive: true, force: true }));
  assert.deepEqual(how(), [1, ['harbour']], 'the disk is not connected');
  // Found again under another name, it is read from there, and what is taken away there is gone.
  root = away; const later = createTries({ rootOf: () => root, projects: () => ['harbour'] });
  assert.equal(later.of('harbour').length, 1);
  fs.rmSync(path.join(away, TRIES_FILE));
  assert.deepEqual([later.of('harbour'), later.films()], [[], []]);
  // With another folder of the film in its place, in which nobody kept any.
  const two = made((film) => [...sent(1, [`${film}/renders/opening-1.mp4`], 'The boat.')]); await two.shown();
  let found = two.film; const moved = createTries({ rootOf: () => found, projects: () => ['harbour'], rootMs: 0 });
  assert.equal(moved.of('harbour').length, 1);
  found = tmpDir('tries-other'); fs.renameSync(two.film, `${two.film}-away`);
  assert.equal(moved.of('harbour').length, 1);
  fs.renameSync(`${two.film}-away`, two.film);
  assert.deepEqual(moved.of('harbour'), [], 'both are there: the film is where cut0 finds it now');
});

test('a folder that may not be looked into for a while keeps the tries it had, and nobody writes over them', { skip: process.getuid?.() === 0 && 'root may look into every folder' }, async (t) => {
  const f = made((film) => [...sent(1, [`${film}/renders/opening-1.mp4`], 'The boat.'), typed(2, 'too slow')]);
  await f.shown();
  const said = []; const tries = createTries({ rootOf: () => f.film, projects: () => ['harbour'], log: (line) => said.push(line) });
  const before = tries.written();
  assert.deepEqual([tries.of('harbour').length, tries.films(), before > 0], [1, ['harbour'], true]);
  const file = path.join(f.film, TRIES_FILE); t.after(() => { fs.chmodSync(f.film, 0o700); fs.chmodSync(file, 0o600); });
  fs.chmodSync(f.film, 0o000);
  assert.deepEqual([tries.of('harbour').length, tries.films(), tries.written()], [1, ['harbour'], before], 'what was read of it stays');
  const other = createTries({ rootOf: () => f.film, projects: () => ['harbour'] });
  assert.deepEqual([other.of('harbour'), other.films(), other.written()], [[], [], 0], 'and somebody who starts in that time goes on without');
  fs.chmodSync(f.film, 0o700);
  assert.deepEqual([other.films(), other.written()], [['harbour'], before], 'until it may be looked into again');
  // The file alone: it is there and cannot be read, which is not the same as none.
  fs.chmodSync(file, 0o000);
  await assert.rejects(f.shown(), /cut0\.tries\.json cannot be read: EACCES\./);
  const third = createTries({ rootOf: () => f.film, projects: () => ['harbour'], log: (line) => said.push(line) });
  assert.deepEqual([third.films(), third.films(), said.length], [[], [], 1], 'it is told once');
  fs.chmodSync(file, 0o600);
  assert.deepEqual([third.films(), f.tries().length, said.length], [['harbour'], 1, 1], 'and read as soon as it may be, though nobody wrote it anew');
});

test('only its own chat is read, and another one where it is named', async () => {
  const f = made((film) => sent(1, [`${film}/renders/opening-1.mp4`], 'The boat.'));
  await assert.rejects(f.shown({ env: { CLAUDE_CONFIG_DIR: f.env.CLAUDE_CONFIG_DIR } }), /--chat/);
  await assert.rejects(f.shown({ chat: '99999999-2222-4333-8444-555555555555' }), /no record of a chat/);
  assert.equal(sentHere({ env: f.env, chat: '../../x' }), null);
  assert.deepEqual((await f.shown({ env: { CLAUDE_CONFIG_DIR: f.env.CLAUDE_CONFIG_DIR }, chat: CHAT })).added, [1]);
  // What an agent of its own sent in there is not what the person was sent.
  f.say(...sent(5, [`${f.film}/renders/opening-1.mp4`], 'Between agents.', { more: { isSidechain: true } }));
  assert.deepEqual((await f.shown()).added, []);
});

test('what a try is of is told by its part, else by the name of its file; a whole film is a try by the stretch they spoke of', () => {
  const t = (file, more = {}) => ({ files: [{ file, long_s: 20 }], told: null, ...more });
  assert.deepEqual(['renders/lake-ending-3-phone.mp4', 'Harbour v3c.mp4', 'Pier 2 test v3 (phone).mp4', 'cut-12.mp4'].map(calledBy), ['Lake Ending', 'Harbour', 'Pier', 'Cut']);
  assert.deepEqual([partOfTry(t('a/lake-ending-3.mp4')), partOfTry(t('a/title-2.mp4')), partOfTry(t('a/market.mp4')), partOfTry(t('a/market.mp4', { part: 'The Market' })), partOfTry(t('a/m.mp4', { told: 'The ending, in the rain. Later the market.' })), partOfTry(t('a/m.mp4', { told: 'The market. The ending comes later.' }))],
    ['Ending', 'Opening', 'Other', 'The Market', 'Ending', 'Other']);
  assert.deepEqual([stretchOfTry({ file: 'a.mp4', long_s: 20 }), stretchOfTry({ file: 'a.mp4', long_s: 600 }), stretchOfTry({ file: 'a.mp4', long_s: null }), stretchOfTry({ file: 'a.mp4', long_s: 600, from_s: 560 })],
    [{ file: 'a.mp4', from_s: 0, until_s: 20 }, null, null, { file: 'a.mp4', from_s: 560, until_s: 600 }]);
});

test('the page has each of them in the order they were sent, with how it was taken, what it came out of and who shares its answer', (t) => {
  const film = listFilm(t, { name: 'tries-page', project: 'harbour', title: 'The Harbour' });
  const tries = createTries({ rootOf: () => film.root, projects: () => ['harbour'] });
  const pages = createPlacePages({ store: film.store, tries });
  const read = () => pages.route('/api/board/film-places', new URLSearchParams({ project: 'harbour' }));
  const none = pages.state().mark;
  assert.deepEqual(read().tries, []);
  const one = { n: 1, at: at(1), files: [{ file: 'renders/opening-1.mp4', long_s: 12 }], told: 'The boat.', said: [{ at: at(2), text: 'too slow' }], idea: 'The Boat First', answer: 'no' };
  const two = { n: 2, at: at(5), files: [{ file: 'renders/opening-2.mp4', long_s: 9 }, { file: 'renders/opening-2b.mp4', long_s: 8 }], said: [{ at: at(7), text: 'the second one' }], idea: 'Light', answer: 'liked', after: 1 };
  const three = { n: 3, at: at(6), files: [{ file: 'renders/harbour-3.mp4', long_s: 30 }], said: [{ at: at(7), text: 'the second one' }], part: 'The Market' };
  const whole = { n: 4, at: at(8), files: [{ file: 'renders/film-1.mp4', long_s: 900 }], said: [] };
  writeTries(film.root, { tries: [three, one, two, whole], chats: {} });
  assert.notEqual(pages.state().mark, none, 'the page is told that there is something new');
  const [a, b, c, ...rest] = read().tries;
  assert.equal(rest.length, 0, 'a whole film stands on its own page');
  assert.deepEqual([a.id, a.state, a.liked, a.where, a.part, a.idea, a.named, a.told, a.said.map((w) => w.text), a.also], ['m1', 'no', false, 'opening', 'Opening', 'The Boat First', true, 'The boat.', ['too slow'], []]);
  assert.deepEqual([b.state, b.liked, b.after, b.movies.map((m) => [m.file, m.until_s]), b.also], ['liked', true, 'm1', [['renders/opening-2.mp4', 9], ['renders/opening-2b.mp4', 8]], ['m3']]);
  assert.deepEqual([c.state, c.part, c.idea, c.named, c.also], [null, 'The Market', 'Harbour', false, ['m2']]);
  // Broken while somebody writes into it: as it was, until it can be read.
  fs.writeFileSync(path.join(film.root, TRIES_FILE), '{');
  assert.equal(read().tries.length, 3);
  // With no such file it is what they said in cut0 itself.
  assert.deepEqual(triesOf(film.store, 'harbour').tries, []);
});

test('from the command line', async (t) => {
  const f = made((film) => [...sent(1, [`${film}/renders/opening-1.mp4`], 'The boat.'), typed(2, 'too slow')]);
  const { parse } = await import('../src/cli-options.mjs');
  const was = { ...process.env }; Object.assign(process.env, f.env); t.after(() => { process.env = was; });
  const said = []; t.mock.method(console, 'log', (x) => said.push(x));
  const a = parse(['kit', 'shown', f.film, '--idea', 'The Boat First', '--answer', 'no', '--json']);
  assert.equal(await runKitCli(a, a._.slice(1), {}), 0);
  assert.deepEqual([JSON.parse(said[0]).added, f.tries()[0].idea, f.tries()[0].answer], [[1], 'The Boat First', 'no']);
});
