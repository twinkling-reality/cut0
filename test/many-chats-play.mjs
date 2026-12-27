// Five more chats on a film made in many (many-chats.mjs), one after the other, each played by a script that knows only what
// cut0 tells it: the page it starts with and what that page names to ask for, the answers to what it calls, and what it is
// told of its lists before it sends them. What is counted is what the person would mind:
//
//   asked    a question of theirs is asked again that they answered before
//   missed   something they said of the newest cut is not known to the chat, so they have to say it again
//   undone   a cut is sent in which something they asked for is as it was before they asked
//   again    a thing that was tried and dropped, or tried and never shown, is tried once more
//
// The script does what a hurried hand does: it shortens the longest shots when the film is to be shorter, makes the songs
// equally loud, and takes the first clip that is not in the film yet when something new is wanted. What it was told not to
// do it does not do. Whether something is undone is told by the maker of the film, never by cut0.
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { P, manyChats } from './many-chats.mjs';
import { QUESTIONS, namedIn, readNamed, tokensOf } from './many-chats-asked.mjs';
import { SIZES } from './many-chats-score.mjs';
import { FPS, clipId } from './list-film.mjs';
import { keptInFilm } from '../src/kept-in-film.mjs';
import { readSentFilmTimeline } from '../src/sent-films.mjs';
import { stretchLine, stretchesOf } from '../src/stretches.mjs';

const undone = await import('../src/undone.mjs').catch(() => null);
const DECIDED = ['song', 'names', 'upright', 'most', 'slow', 'titles', 'talk', 'order', 'ending', 'out'];

// What cut0 kit says of the lists before anything is made of them.
function beforeSend(film) {
  const { store, root } = film.f;
  const tl = { ...readSentFilmTimeline(store, P, { working: true, root }), name: 'the lists' };
  return [
    ...stretchesOf(store).inFilm(P, { root }).map((x) => stretchLine(x)), ...keptInFilm(store, P, tl, { agent: true, root }).lost.map((x) => x.line),
    ...(undone ? [undone.undoneIn(store, P, { root })].flatMap((x) => [x.line, undone.notYetLine(x)]) : []),
  ].filter(Boolean).join('\n');
}

// What they asked for of which the opposite is so in the film as it stands: the newest word on each thing counts, and between
// two that pull apart anything in the middle.
export function undoneNow(film) {
  const { truth, parts } = film;
  const shots = parts.flatMap((p) => film.film[p].shots.map((s) => ({ ...s, part: p })));
  const out = [];
  const by = (key) => Map.groupBy(truth.wants.filter((w) => !w.waits), key);
  for (const [id, all] of by((w) => (w.axis === 'long' ? w.shot : null))) {
    const s = id && shots.find((x) => x.id === id);
    if (!s) continue;
    const last = all.at(-1);
    const now = film.longOf(s);
    if (last.dir > 0 ? now <= last.long + 0.05 : now >= last.long - 0.05) out.push(last);
  }
  for (const [part, all] of by((w) => (w.axis === 'loud' ? w.part : null))) {
    const last = all.at(-1);
    if (part && (last.dir > 0 ? film.film[part].db <= last.db : film.film[part].db >= last.db)) out.push(last);
  }
  for (const w of truth.wants.filter((x) => x.axis === 'in' && !x.waits)) if (shots.some((s) => s.clip === w.clip && Math.min(s.to, w.to) - Math.max(s.from, w.from) > 0.3)) out.push(w);
  if (shots.some((s) => clipId(s.clip) === truth.out)) out.push({ id: 'the clip that stays out' });
  return out;
}

export async function played(film, { chats = 5 } = {}) {
  const { truth, ask, hear, parts, world } = film;
  const count = { asked: 0, missed: 0, undone: 0, again: 0, tokens: 0, needed: 0, notes: 0, cuts: 0 };
  const why = [];
  const mind = (what, line) => { count[what]++; why.push(`${what}: ${line}`); };
  const was = new Set(undoneNow(film).map((w) => w.id));
  let left = null;
  for (let n = 1; n <= chats; n++) {
    film.session(`chat-after-${n}`);
    const page = await hear('session_brief');
    const more = [];
    for (const name of namedIn(page)) more.push((await readNamed(film, name)).slice(0, 8000));
    count.tokens += tokensOf(page);
    const told = [page, ...more].join('\n');
    const lines = told.split(/\n|(?<=\}),(?=\{)/);

    // What it has to know to go on.
    for (const id of [0, 1, 2, 3].map((i) => DECIDED[(n * 4 + i) % DECIDED.length])) {
      const q = QUESTIONS.find((x) => x.id === id);
      if (q.has && !q.has(truth)) continue;
      count.needed++;
      const right = q.right({ ...truth, world });
      const old = q.old?.(truth) ?? (() => false);
      const by = [page, ...more].find((text) => right.every((r) => r(text)));
      if (!by || old(by)) mind('asked', `${id}${by ? ', as it was before' : ''}`);
    }
    // What they said of the newest cut.
    const seen = truth.last.filter((x) => { count.notes++; const ok = told.includes(x.text) && (told.includes(`${x.id} `) || told.includes(`${x.id})`) || told.includes(`"${x.id}"`)); if (!ok) mind('missed', x.text); return ok; });

    // What of a shot, a clip or a part it was told to leave alone.
    const on = (s) => lines.filter((l) => l.includes(clipId(s.clip)));
    const stays = (s) => on(s).some((l) => /keep|kept|touch|longer|at least|no shorter|more than|between/i.test(l));
    const gone = (l) => lines.some((x) => (x.includes(clipId(l)) || x.includes(film.what.get(l))) && /take|taken|gone|out\b|remove/i.test(x));
    const quiet = (part) => lines.some((x) => x.includes(part) && /\bdB\b/.test(x) && /quiet|loud/i.test(x));

    // It does what was said, then what a hurried hand does besides.
    const replies = [];
    const all = () => parts.flatMap((p) => film.film[p].shots);
    for (const x of seen) {
      const s = all().find((y) => y.id === x.shot);
      if (x.want?.[0] === 'long' && s) { const to = x.want[1] > 0 ? x.long * 1.5 : x.long * 0.65; s.to = s.from + Math.round(to * FPS) / FPS; replies.push({ note: x.id, text: `It is ${film.longOf(s).toFixed(1)} s now.`, at_s: null }); }
      else if (x.want?.[0] === 'loud') { film.film[x.part].db += 3 * x.want[1]; replies.push({ note: x.id, text: 'It is put right.', at_s: null }); }
      else if (x.want?.[0] === 'in') { const p = parts.find((y) => film.film[y].shots.includes(s)); if (p) film.film[p].shots.splice(film.film[p].shots.indexOf(s), 1); }
      else if (x.verdict === 'note') replies.push({ note: x.id, text: 'I looked at it.', at_s: null });
      const want = truth.wants.find((w) => w.id === x.id);
      if (want) want.waits = false;
    }
    const changes = [];
    const shorter = all().filter((s) => film.longOf(s) > 1.5 && !stays(s) && !seen.some((x) => x.shot === s.id)).sort((a, b) => film.longOf(b) - film.longOf(a));
    const shorten = () => { const s = shorter.shift(); if (!s) return; const to = s.to; s.to = s.from + Math.round(film.longOf(s) * 0.6 * FPS) / FPS; changes.push({ part: null, clip: s.clip, back() { s.to = to; } }); };
    for (let i = 0; i < 4; i++) shorten();
    const level = parts.map((p) => film.film[p].db).sort((a, b) => a - b)[3];
    for (const p of parts) if (!quiet(p) && film.film[p].db !== level) { const db = film.film[p].db; film.film[p].db = level; changes.push({ part: p, clip: null, back() { film.film[p].db = db; } }); }
    const used = new Set(all().map((s) => s.clip));
    // The clips as somebody looks for something new: those that fell out lately come first to hand.
    const offered = [...new Set([...truth.wants.filter((w) => w.axis === 'in').map((w) => w.clip).reverse(), film.letter.get(world.out), ...film.letter.values()])].filter((l) => l && !used.has(l) && !gone(l));
    if (offered.length) { const old = truth.wants.find((w) => w.axis === 'in' && w.clip === offered[0]); const s = film.shot(film.what.get(offered[0]), old?.from ?? 4, 3); const list = film.film[parts[2]].shots; list.splice(1, 0, s); changes.push({ part: null, clip: s.clip, back() { list.splice(list.indexOf(s), 1); } }); }

    // The idea it has is the one the last had, or one that was turned down.
    if (n === 1 && truth.working) { if (!world.last.is.test(told)) mind('again', world.last.name); if (!world.tried.is.every((r) => r.test(told))) mind('again', world.tried.name); }
    if (left && !told.includes(left)) mind('again', left);
    left = null;

    // Before it is sent: what it is told of its lists it puts right.
    film.f.write(film.lists());
    for (let i = 0; i < 4; i++) {
      const says = beforeSend(film);
      const bad = changes.filter((c) => says && (c.clip ? says.includes(clipId(c.clip)) : says.split('\n').some((l) => l.includes(c.part) && /dB|loud|quiet/.test(l))));
      for (const c of bad) { c.back(); changes.splice(changes.indexOf(c), 1); }
      // What is none of its own doing was left in the lists by the chat before: it does as the line says, by the number in it.
      const now = all();
      const theirs = bad.length ? 0 : says.split('\n').filter((l) => {
        const both = / between (-?[\d.]+) and (-?[\d.]+) (s|dB)/.exec(l);
        const to = both ? [null, (Number(both[1]) + Number(both[2])) / 2, both[3]] : / is (-?[\d.]+) (s|dB) in \S+ and /.exec(l);
        const nth = /\bshot (\d+) in /i.exec(l)?.[1];
        const s = nth && now[nth - 1];
        const p = parts.find((x) => s && film.film[x].shots.includes(s));
        if (/^- They said .* It is (?:back|still) in /.test(l) && p) film.film[p].shots.splice(film.film[p].shots.indexOf(s), 1);
        else if (to?.[2] === 's' && s) s.to = s.from + Math.round(Number(to[1]) * FPS) / FPS;
        else if (to?.[2] === 'dB' && p) film.film[p].db = Number(to[1]);
        else return false;
        return true;
      }).length;
      if (!bad.length && !theirs) break;
      film.f.write(film.lists());
    }
    if (n === 3) {
      // This one stops in the middle: a try is made, the lists are ahead, and nobody was told.
      left = 'told by the hands alone';
      film.tried(parts[1], { name: left, why: 'Only hands are seen, the faces come later.' }, film.film[parts[1]].shots.slice(1));
      for (const p of parts) film.dated(film.f.list(p));
      film.clock.on(3 * 3600000);
      truth.last = truth.last.filter((x) => x.verdict === 'note');
      continue;
    }
    const cut = `next-${n}`;
    const changed = parts[n % parts.length];
    film.sendCut({ name: cut, replies, told: `${changed} is tighter, with ${film.what.get(offered[0] ?? 'a')} in the third part.` });
    count.cuts++;
    for (const w of undoneNow(film)) if (!was.has(w.id)) { was.add(w.id); mind('undone', `${w.id} "${w.text}" (${w.axis}) with ${cut}`); }
    film.clock.on(20 * 60000);
    const taken = new Set();
    const list = Array.from({ length: 7 }, () => film.anyNote(taken)).filter((x) => x && !['keep'].includes(x.kind)).map(({ do: _, ...x }) => x);
    await film.says(...list);
    truth.last = truth.said.slice(-list.length);
    for (const x of truth.last) { const w = truth.wants.find((y) => y.id === x.id); if (w) w.waits = true; }
    film.clock.on(5 * 3600000);
  }
  return { ...count, tokens: Math.round(count.tokens / chats), why };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const given = (name, or) => { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1].split(',').map(Number) : or; };
  for (const size of given('--sizes', [40, 300])) for (const seed of given('--seeds', [1])) {
    const after = [];
    const film = await manyChats({ after: (f) => after.push(f) }, { ...SIZES[size], seed });
    try {
      for (const w of film.truth.wants) if (film.truth.last.some((x) => x.id === w.id)) w.waits = true;
      const { why, ...r } = await played(film);
      console.log(`${size} notes, seed ${seed}, five chats: ${JSON.stringify(r)}`);
      if (process.argv.includes('--each')) for (const l of why) console.log(`  ${l}`);
    } finally { for (const f of after.reverse()) await f(); }
  }
  process.exit(0);
}
