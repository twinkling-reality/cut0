// A made-up film that was worked on in many chats, for what a new chat is told of it (src/agent-loop/): cuts that were sent one
// after the other, what the person said to each, what was done about it, things tried and dropped, notes that go against
// older ones, a stretch not to touch, questions asked and answered, and a last chat that stopped in the middle. All of it goes
// in as it does in life: the chat passes on what was said, the lists lie in the folder, and weeks lie between the first and
// the last. The film is lists alone: no clip is opened.
//
//   const film = await manyChats(t, { cuts: 40, notes: 300, chats: 12, seed: 1 })
//
// What is true of it is in film.truth, told by the one who made it and never read back from cut0.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { freePort } from './free-port.mjs';
import { ownerPost, rng, startTestDaemon, tmpDir, tool } from './helpers.mjs';
import { FPS, clipId, listFilm } from './list-film.mjs';
import { SAYS, WORLDS } from './many-chats-worlds.mjs';
import { EDIT_TABLE_COLUMNS } from '../src/edit-table.mjs';
import { extractorActor } from '../src/store.mjs';

export const P = 'made';
// Who asks and who answers are one process here, busy for seconds at a time: a line held open in between is closed as it is used.
http.globalAgent = new http.Agent({ keepAlive: false });
// One sign for each clip. No two of them are the same file where big and small letters are one.
const LETTERS = 'abcdefghijklmnopqrstuvwxyz0123456789\u03b1\u03b2\u03b3\u03b4\u03b5\u03b6\u03b7\u03b8\u03b9\u03ba\u03bb\u03bc\u03bd\u03be\u03bf\u03c0\u03c1\u03c3\u03c4\u03c5\u03c6\u03c7\u03c8\u03c9';
const DAY = 86400000;
const MIN = 60000;
const fr = (s) => Math.round(s * FPS) / FPS;
export const mmss = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
const tenth = (s) => { const t = Math.round(s * 100) / 100; return `${Math.floor(t / 60)}:${(t % 60).toFixed(2).padStart(5, '0')}`; };

// The clock of this process, set back by so many milliseconds and forward again.
export function movedClock() {
  const Real = globalThis.Date;
  let by = 0;
  class Moved extends Real {
    constructor(...a) { if (a.length) super(...a); else super(Real.now() + by); }
    static now() { return Real.now() + by; }
    static [Symbol.hasInstance](x) { return x instanceof Real; }
  }
  globalThis.Date = Moved;
  return { set: (ms) => { by = ms; }, on: (ms) => { by += ms; }, get by() { return by; }, stop: () => { globalThis.Date = Real; } };
}

export async function manyChats(t, { cuts = 40, notes = 300, chats = 12, seed = 1, name = 'many-chats' } = {}) {
  const rnd = rng(seed).next;
  const world = WORLDS[seed % WORLDS.length];
  const pick = (xs) => xs[Math.floor(rnd() * xs.length)];
  const between = (a, b) => a + (b - a) * rnd();
  const clock = movedClock();
  t.after(() => clock.stop());
  const gap = Math.min(2.2, 26 / Math.max(1, chats)) * DAY;
  clock.set(-chats * gap);

  const root = tmpDir(name);
  const d = await startTestDaemon(name, { workFolders: false, claudeCode: false, fcpWatch: false, dataDir: path.join(root, 'data'), keyDir: path.join(root, 'keys'), port: await freePort() });
  t.after(() => d.stop());
  const f = listFilm(t, { store: d.store, root: path.join(root, 'film'), clips: LETTERS.slice(0, world.clips.length + 12), title: world.title });
  const ok = (r) => { if (r.status >= 300) throw new Error(`${r.status} ${r.text}`); return r.json; };
  const own = async (what, body = {}) => ok(await ownerPost(d, what, { project: P, ...body }));
  const { line, lane } = (await own('connect')).connect;
  const token = /Bearer (\S+?)"/.exec(line)[1];
  const ask = async (what, args = {}) => ok(await tool(d, token, what, args));
  let session = null;
  const hear = async (what, args = {}) => { const r = await ask(what, { session, ...args }); if (r.heard) await ask('turn_news', { heard: r.heard }); return r.text; };

  // ---------- the film ----------

  const parts = world.parts.map(([p]) => p);
  const letter = new Map();
  const what = new Map();
  const add = (words) => { const l = LETTERS[letter.size]; letter.set(words, l); what.set(l, words); return l; };
  for (const w of [...world.clips, world.dog, world.gone, ...world.kept, world.back, world.out, 'firm one', 'firm two', 'firm three']) add(w);
  let ids = 0;
  const shot = (words, from, long, more = {}) => ({ id: ++ids, clip: letter.get(words), from: fr(from), to: fr(from + long), free: true, least: null, most: null, ...more });
  const unused = [...world.clips];
  const fresh = () => shot(unused.length ? unused.splice(Math.floor(rnd() * unused.length), 1)[0] : pick(world.clips), between(2, 50), between(3, 8));
  const film = Object.fromEntries(parts.map((p) => [p, { db: fr(-10), shots: Array.from({ length: 5 }, fresh) }]));
  const special = {
    dog: shot(world.dog, 12, 3, { free: false }), gone: shot(world.gone, 7, 3.5, { free: false }), kept: [shot(world.kept[0], 4, 3, { free: false }), shot(world.kept[1], 20, 4, { free: false })],
    back: shot(world.back, 10, 2, { free: false }), firm: ['firm one', 'firm two', 'firm three'].map((w, i) => shot(w, 5 + i, 2.5, { free: false })),
  };
  if (cuts > 3) {
    film[parts[1]].shots.splice(2, 0, special.dog);
    film[parts[2]].shots.splice(1, 0, special.gone);
    film[parts[2]].shots.splice(3, 0, special.kept[0]);
    film[parts[5]].shots.splice(3, 0, special.kept[1]);
    film[parts[3]].shots.splice(1, 0, special.back);
    film[parts[3]].shots.push(...special.firm);
  }
  const longOf = (s) => s.to - s.from;
  const partLong = (p) => film[p].shots.reduce((n, s) => n + longOf(s), 0);
  const lists = () => Object.fromEntries(parts.map((p) => [p, { shots: film[p].shots.map((s) => [s.clip, s.from, s.to, { note: what.get(s.clip) }]), sounds: [[`song-${parts.indexOf(p)}.wav`, 0, 0, partLong(p), { level_db: film[p].db }]] }]));
  // Where a shot is in the film as it stands: { part, at, long }.
  const placeOf = (s) => { let at = 0; for (const p of parts) for (const x of film[p].shots) { if (x === s) return { part: p, at, long: longOf(x) }; at += longOf(x); } return null; };
  const long = () => parts.reduce((n, p) => n + partLong(p), 0);
  const copyOf = () => parts.map((p) => ({ part: p, db: film[p].db, shots: film[p].shots.map((s) => ({ id: s.id, clip: s.clip, from: s.from, to: s.to })) }));

  // Somebody in one clip asks that it stays out.
  const heard = extractorActor('transcribe', 'made', 'test');
  if (cuts > 3) d.store.observe(d.store.startRun(heard, P, { asset: clipId(letter.get(world.out)) }), [{ name: 'speech.text', class: 'P', about: { asset: clipId(letter.get(world.out)), in: '6.9', out: '9.6' }, value: { text: 'Do not put this in the video, okay?', words: [] } }]);

  // ---------- what is said, and what is true ----------

  const truth = { world, parts, wants: [], said: [], cuts: [], open: [], sizes: { cuts, notes, chats, seed } };
  let count = 0;
  let cut = null;
  let pending = [];
  // on: the shot. do: what the chat is to do about it. never: nobody answers it.
  async function says(...list) {
    const verdicts = list.map(({ text, verdict = 'note', on = null, t: at = null, ...x }) => ({ text, verdict, ...(on ? { t: tenth(placeOf(on).at + placeOf(on).long / 2) } : at ? { t: at } : {}), ...x.args }));
    const r = await ask('relay', { project: P, version: cut, verdicts });
    r.items.forEach((x, i) => {
      const v = list[i];
      const place = v.on ? placeOf(v.on) : null;
      const said = { id: x.id, text: v.text, cut, verdict: v.verdict ?? 'note', ...(place ? { part: place.part, at: place.at, long: place.long, shot: v.on.id, clip: v.on.clip, from: v.on.from, to: v.on.to } : {}), ...(v.want ? { want: v.want } : {}) };
      truth.said.push(said);
      if (v.want) truth.wants.push({ ...said, axis: v.want[0], dir: v.want[1], db: place ? film[place.part].db : null });
      if (v.never) truth.open.push(said); else if (v.do) pending.push({ id: x.id, do: v.do });
      count++;
    });
    clock.on(2 * MIN);
    return r.items.map((x) => x.id);
  }
  const grow = (s, by) => () => { const want = by > 0 ? Math.max(longOf(s) * 1.4, longOf(s) + 1) : longOf(s) * 0.65; const to = s.least !== null && s.most !== null && s.least < s.most ? (s.least + s.most) / 2 : want; s.to = fr(s.from + Math.min(Math.max(to, 0.8), 9)); return `It is ${longOf(s).toFixed(1)} s now.`; };
  const loud = (p, by) => () => { film[p].db += by; return `The music there is ${Math.abs(by)} dB ${by > 0 ? 'louder' : 'quieter'}.`; };
  const takeOut = (s) => () => { for (const p of parts) { const i = film[p].shots.indexOf(s); if (i >= 0) { film[p].shots.splice(i, 1); if (film[p].shots.length < 5) film[p].shots.push(fresh()); } } return 'It is gone.'; };
  const nothing = (text) => () => text;

  // One note of any kind on any shot that may change.
  function anyNote(taken) {
    const all = parts.flatMap((p) => film[p].shots.filter((s) => s.free && !taken.has(s)));
    const s = pick(all);
    if (!s) return null;
    taken.add(s);
    const { part } = placeOf(s);
    const r = rnd();
    const say = (k) => pick(SAYS[k]);
    if (r < 0.16 && longOf(s) < 7) { s.least = longOf(s); if (s.most !== null && s.most <= s.least) s.most = null; return { text: say('longer'), on: s, want: ['long', 1], do: grow(s, 1) }; }
    if (r < 0.38 && longOf(s) > 1.4) { s.most = longOf(s); if (s.least !== null && s.least >= s.most) s.least = null; return { text: say('shorter'), on: s, want: ['long', -1], do: grow(s, -1) }; }
    if (r < 0.46 && !taken.has(part)) { taken.add(part); const by = film[part].db > -14 ? -3 : 3; return { text: say(by < 0 ? 'quieter' : 'louder'), on: s, want: ['loud', Math.sign(by)], do: loud(part, by) }; }
    if (r < 0.53 && film[part].shots.length > 4) return { text: say('out'), verdict: 'no', on: s, want: ['in', -1], do: takeOut(s) };
    if (r < 0.7) return { text: say('liked'), verdict: 'yes', on: s, holds: true };
    if (r < 0.74) { s.free = false; return { text: say('keep'), verdict: 'yes', on: s, holds: true }; }
    return { text: say('other'), on: s, do: nothing(pick(['Another take is there now.', 'It is put right.', 'I looked at it and changed the join.'])) };
  }

  // ---------- what a chat leaves in the folder ----------

  const v1 = path.join(f.root, 'film/v1');
  const dated = (file) => { const at = new Date(); fs.utimesSync(file, at, at); };
  const tableOf = (shots) => { let at = 0; return `${[EDIT_TABLE_COLUMNS.join('\t'), ...shots.map((s, i) => { const n = Math.round(longOf(s) * FPS); at += n; const row = { kind: 'pic', row: `V${i + 1}`, media: `clip-${s.clip}.mov`, file: `/made/clip-${s.clip}.mov`, src_in: s.from, src_out: s.to, rec_in: at - n, rec_out: at, lane: 0, level_db: -96, note: what.get(s.clip) }; return EDIT_TABLE_COLUMNS.map((k) => row[k] ?? '').join('\t'); })].join('\n')}\n`; };
  function tried(part, { name: called, why, asked = null }, shots, { done = true } = {}) {
    const stem = `${part.toUpperCase()}-${called.replace(/ /g, '-')}`;
    const dir = path.join(v1, 'tries');
    fs.mkdirSync(path.join(dir, 'work'), { recursive: true });
    const files = [path.join(dir, 'work', `${stem}.tsv`), path.join(dir, 'work', `${stem}.from.tsv`), path.join(dir, 'work', `${stem}.start.json`)];
    fs.writeFileSync(files[0], tableOf(shots));
    fs.writeFileSync(files[1], tableOf(film[part].shots));
    fs.writeFileSync(files[2], JSON.stringify({ part, name: called, why, asked, from: { kind: 'cut', name: cut, branch: null, list: null }, pieces: [] }));
    if (done) {
      files.push(path.join(dir, `${stem}.tsv`), path.join(dir, `${stem}.json`));
      fs.writeFileSync(files.at(-2), `# why: ${why}\n${tableOf(shots)}`);
      fs.writeFileSync(files.at(-1), JSON.stringify({ part, version: called, line: why, ...(asked ? { asked } : {}), from_cut: cut, preview: `renders/tries/${stem.toLowerCase()}.mp4`, fps: FPS, edit_table: `film/v1/tries/${stem}.tsv`, shots: [] }));
    }
    files.forEach(dated);
  }

  // ---------- what happens at which cut ----------

  const rich = cuts > 3;
  const noun = world.dog.split(' ')[1];
  const kept = {};
  const beats = new Map();
  const at = (p, fn) => { const k = Math.min(cuts - 1, Math.max(1, Math.round(p * cuts))); beats.set(k, [...(beats.get(k) ?? []), fn]); };
  const post = async (title, question, options) => (await ask('board_post', { project: P, kind: 'decision', title, key: title, made: { how: 'written', basis: 'judged' }, detail: { type: 'logistics', question, options: options.map((label, i) => ({ id: 'ab'[i], label })), answer: 'pick' } })).id;
  if (rich) {
    at(0, async () => { [kept.white] = await says({ text: 'titles in white please', verdict: 'rule', args: { topics: ['titles'] } }); });
    at(0.05, async () => { [kept.talk] = await says({ text: 'no music while somebody talks', verdict: 'rule', args: { topics: ['sound'] } }); });
    at(0.1, () => says({ text: 'no slow motion anywhere', verdict: 'rule', args: { topics: ['pace'] } }, { text: 'the whole film is three minutes at most', verdict: 'rule', args: { topics: ['length'] } }));
    at(0.12, () => says({ text: `${world.instruments[0]}, ${world.instruments[3]}`, verdict: 'yes', args: { part: parts[5], context: `Which song for ${parts[5]}: ${world.instruments[0]} or ${world.instruments[1]}?` } }));
    at(0.15, () => says({ text: `take the ${noun} out`, verdict: 'no', on: special.dog, do: takeOut(special.dog) }));
    at(0.18, () => says({ text: 'keep this, always', verdict: 'yes', on: special.kept[0], holds: true }));
    at(0.2, () => says({ text: 'no names of places please, people know where they are', verdict: 'no', args: { context: 'Should the names of the places stand in titles?' } }));
    at(0.22, () => says({ text: `please take ${world.gone} out`, verdict: 'no', on: special.gone, want: ['in', -1], do: takeOut(special.gone) }));
    at(0.25, async () => { tried(parts[0], world.tried, film[parts[0]].shots.slice(1)); clock.on(10 * MIN); await says({ text: world.tried.words, verdict: 'no', args: { part: parts[0], context: `${parts[0]}, ${world.tried.name}` } }); });
    at(0.28, () => says({ text: 'longer', on: special.back, want: ['long', 1], do: () => { special.back.to = fr(special.back.from + 6); return 'It is 6.0 s now.'; } }));
    at(0.3, () => says({ text: 'can we see more of her face here?', on: film[parts[4]].shots.find((s) => s.free), never: true }).then(() => { film[parts[4]].shots.find((s) => s.id === truth.open.at(-1).shot).free = false; }));
    at(0.32, async () => { kept.board = await post(world.board.title, world.board.question, world.board.options); });
    at(0.35, () => says({ text: 'no, leave that one out', verdict: 'no', args: { clip: clipId(letter.get(world.out)), version: undefined } }));
    at(0.37, () => { const n = film[parts[1]].shots[2]; return says({ text: `where did the ${noun} go? put it back`, on: n, do: () => { film[parts[1]].shots.splice(2, 0, special.dog); return 'It is back where it was.'; } }); });
    at(0.38, () => own('answer', { post: kept.board, option: 'b', text: world.board.text }));
    at(0.42, () => says({ text: 'an upright one later, when the film is done', args: { context: 'Do you want an upright version for the phone as well?' } }));
    at(0.45, () => { const [a, , c] = special.firm.map(placeOf); return says({ text: 'this bit is perfect, do not touch it', verdict: 'lock', t: `${tenth(a.at + 0.05)} to ${tenth(c.at + c.long - 0.05)}` }).then(([id]) => { kept.firm = id; }); });
    at(0.5, () => says({ text: 'too long now', on: special.back, want: ['long', -1], do: () => { special.back.to = fr(special.back.from + 4); return 'It is 4.0 s now.'; } }));
    at(0.52, () => says({ text: 'titles in yellow, the white cannot be read', verdict: 'rule', args: { topics: ['titles'], supersedes: [kept.white] } }));
    at(0.55, () => { const s = film[parts[1]].shots.find((x) => x.free); s.free = false; return says({ text: 'is there a take where nobody looks into the camera?', on: s, never: true }); });
    at(0.6, () => says({ text: 'music under the talking is fine when it is quiet', verdict: 'rule', args: { topics: ['sound'] } }));
    at(0.62, () => says({ text: 'this one stays, whatever happens', verdict: 'yes', on: special.kept[1], holds: true }));
    at(0.66, () => says({ text: world.turned.words, verdict: 'no', args: { part: parts[5] } }));
    at(0.7, () => { truth.best = cut; return says({ text: 'this is the best one so far', verdict: 'yes' }); });
    at(0.78, async () => { tried(parts[2], world.slower, film[parts[2]].shots); clock.on(10 * MIN); await says({ text: world.slower.words, args: { part: parts[2], context: `${parts[2]}, ${world.slower.name}` }, do: nothing('It stays as it is, the other one is kept.') }); });
    at(0.8, () => { const s = film[parts[5]].shots.find((x) => x.free) ?? film[parts[5]].shots[0]; s.free = false; return says({ text: 'should this not come before the goodbye?', on: s, never: true }); });
    at(0.9, async () => { kept.waits = await post(...world.waits.slice(0, 2), ['Yes', 'No']); });
    at(0.93, () => own('ask_agent', { text: world.asks[0] }));
  }
  const special_ = rich ? 26 : 0;

  function sendCut({ name: called = cut, replies = [], told, whys = null, chat = null }) {
    cut = called;
    f.send(cut, lists(), null, { replies, told, date: new Date().toISOString(), whys });
    truth.cuts.push({ name: cut, told, long: long(), parts: copyOf(), chat });
  }

  // ---------- the chats ----------

  await own('story_plan', { premise: world.premise, parts: world.parts.map(([name_, role]) => ({ name: name_, role })), songs: world.songs.map(([title, part]) => ({ title, part })) });
  for (let k = 1; k <= cuts; k++) {
    const chat = Math.min(chats, Math.floor(((k - 1) * chats) / cuts) + 1);
    if (session !== `chat-of-day-${chat}`) {
      clock.set(-(chats - chat + 1) * gap + 9 * 60 * MIN * 0);
      session = `chat-of-day-${chat}`;
      await hear('session_brief');
      clock.on(5 * MIN);
    }
    // What the last cut was answered with is done, and sometimes a thing of the chat's own.
    const replies = pending.map((x) => ({ note: x.id, text: x.do(), at_s: null }));
    pending = [];
    if (k > 1 && rich && rnd() < 0.4) { const p = pick(parts.filter((x) => x !== parts[3])); const i = film[p].shots.findIndex((s) => s.free); if (i >= 0) film[p].shots.splice(i, 1, fresh()); }
    clock.on(20 * MIN);
    cut = `cut-${k}`;
    const changed = pick(parts);
    const told = k === cuts ? `${changed} begins sooner, and the song of ${parts[1]} runs on into ${parts[2]}.` : `${changed} is told more simply, with ${pick(world.clips)} in it.`;
    sendCut({ replies, told, whys: { [changed]: told }, chat });
    clock.on(15 * MIN);
    if (k === cuts) break;
    for (const fn of beats.get(k) ?? []) { await fn(); clock.on(3 * MIN); }
    const left = notes - count - (rich ? 5 : 1) - Math.max(0, special_ - count);
    const many = Math.max(0, Math.round((notes - 5 - special_) * (k / (cuts - 1))) - Math.round((notes - 5 - special_) * ((k - 1) / (cuts - 1))));
    const taken = new Set();
    const list = rich ? Array.from({ length: Math.min(many, Math.max(0, left)) }, () => anyNote(taken)).filter(Boolean) : [{ text: 'too long', on: film[parts[0]].shots[1], want: ['long', -1], do: grow(film[parts[0]].shots[1], -1) }];
    for (let i = 0; i < list.length; i += 25) await says(...list.slice(i, i + 25));
  }

  // ---------- the last chat: what the person says to the newest cut, and then it stops in the middle ----------

  truth.newest = { name: cut, long: long(), told: truth.cuts.at(-1).told };
  const longest = (l) => l.toSorted((a, b) => longOf(b) - longOf(a))[0];
  const drags = longest(film[parts[4]].shots.filter((s) => s.free)) ?? longest(film[parts[4]].shots);
  const goes = film[parts[0]].shots.filter((s) => s.free).at(-1);
  const fine = film[parts[3]].shots.find((s) => s.free);
  const last = rich ? [
    { text: 'this one takes too long', on: drags, want: ['long', -1] }, { text: 'the music is still too loud under this', on: film[parts[1]].shots[0], want: ['loud', -1] },
    { text: 'not this one, take it out', verdict: 'no', on: goes, want: ['in', -1] }, { text: 'lovely, exactly like that', verdict: 'yes', on: fine }, { text: `much better, only ${parts[2].toLowerCase()} is still slow` },
  ] : [{ text: 'a bit shorter here', on: film[parts[1]].shots[1], want: ['long', -1] }];
  await says(...last);
  truth.last = truth.said.slice(-last.length);
  truth.sent = copyOf();
  // Where each thing is now, by the clock of the newest cut.
  truth.now = (x) => { const s = parts.flatMap((p) => film[p].shots).find((y) => y.id === x.shot); return s ? placeOf(s) : null; };
  truth.places = Object.fromEntries(truth.open.map((x) => [x.id, truth.now(x)]));
  if (rich) {
    truth.firm = { id: kept.firm, from: placeOf(special.firm[0]).at, to: placeOf(special.firm[2]).at + placeOf(special.firm[2]).long };
    truth.kept = special.kept.map((s) => clipId(s.clip));
    truth.out = clipId(letter.get(world.out));
    truth.waits = kept.waits;
    clock.on(12 * MIN);
    // It shortened the shot in the list, made one try and began another, and nobody was told.
    drags.to = fr(drags.from + longOf(drags) * 0.6);
    f.write(lists());
    dated(f.list(parts[4]));
    truth.working = { part: parts[4], long: longOf(drags) };
    clock.on(8 * MIN);
    tried(parts[2], { name: world.last.name, why: world.last.why, asked: `much better, only ${parts[2].toLowerCase()} is still slow` }, film[parts[2]].shots.slice(1));
    clock.on(8 * MIN);
    tried(parts[2], { name: world.last.next, why: world.last.nextWhy }, film[parts[2]].shots, { done: false });
  }
  clock.set(0);
  session = 'chat-of-today';
  return { d, f, token, lane, ask, hear, own, clock, truth, world, film, parts, lists, letter, what, longOf, placeOf, root, says, anyNote, sendCut, shot, tried, dated, copyOf, count: () => count, session: (s) => { session = s; } };
}
