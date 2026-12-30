// Several changes over any of the films, asked by an agent as one question and done with one press. The person says
// that the films are a mess, or that a folder came into the wrong one. The agent reads all of them (`cut0 films`,
// films-overview.mjs) and proposes what would put it right (`cut0 films propose`):
//
//   { do: 'rename',     film, title }        { do: 'take_off',   film }   off the list of films
//   { do: 'take_out',   film, folder }       { do: 'bring_back', film }   on it again
//   { do: 'move',       film, folder, to }   a folder of one film, into another that is there
//
// It is kept with the setup questions and has an address of the same form (#/see/s4, offers.mjs), and the page it
// opens lists each change with what it does and a tick. Nothing changes before the press, which is the owner's alone:
//
//   { op: 'films_change', offer: 's4', seen, take: ['c0', 'c2'] }     take: [] says no
//   { op: 'films_undo', offer: 's4' }                                 all of what that did, back as it was
//
// The press writes the acts there are already (project_title, ingest, take_out) beside an event that names the
// question, all in one touch: either all of it is in the log or none. seen stands for what the page showed: a film
// that was renamed since, a folder that came or went, and the press is refused and the page shows how it is now.
//
// Nothing is deleted by any of it. A folder that is taken out leaves the clips a version uses (clips-out.mjs), and one
// that moves takes along what cut0 found in its clips, so nothing is looked at twice (ingest/handlers/moved.mjs). A
// film off the list keeps its footage, its versions and its chats. What was said no to is remembered, each change by
// itself, and is not asked again unless the person wants it.
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { DAEMON, Refusal, checkProjectId, isStr, requestMeta, singleLine, unknownFields } from '../refusal.mjs';
import { checkShape } from '../door-filter.mjs';
import { linkTo } from '../links.mjs';
import { clock, plain } from '../agent-loop/words.mjs';
import { SPEECH } from '../speech-switch.mjs';
import { ensureOffers, refusedIn } from './offers-kept.mjs';
import { FOLDER, counts, inside, nameOf, under } from './films-overview.mjs';

export const SOURCE = 'films';
export const MOST_CHANGES = 20;
const FIELDS = { rename: ['title'], take_out: ['folder'], move: ['folder', 'to'], take_off: [], bring_back: [] };
const KINDS = Object.keys(FIELDS);
const CHANGED = 'something changed since this was asked. This is how it is now.';

// overview: createFilmsOverview's. ingest: createOwnerIngest's. wake(): the work of a folder that is back goes on.
export function createFilmChanges({ store, overview, ingest, origin, signedIn = () => true, wake = () => {}, log = () => {}, now = () => Date.now() }) {
  const { db } = store;
  store.atomic(() => ensureOffers(db));
  const q = {
    add: db.prepare("INSERT INTO setup_offers (state, project, title, folder, offer, time) VALUES ('waiting', '', NULL, ?, ?, ?)"),
    put: db.prepare('UPDATE setup_offers SET offer = ?, time = ? WHERE n = ?'),
    end: db.prepare('UPDATE setup_offers SET state = ?, answered = ?, answer = ? WHERE n = ?'),
    one: db.prepare('SELECT * FROM setup_offers WHERE n = ?'),
    waits: db.prepare("SELECT * FROM setup_offers WHERE state = 'waiting' AND folder = ? ORDER BY n DESC LIMIT 1"),
    last: db.prepare('SELECT * FROM setup_offers WHERE folder = ? ORDER BY n DESC LIMIT 1'),
    open: db.prepare("SELECT * FROM setup_offers WHERE folder LIKE 'films:%' AND state <> 'no'"),
    event: db.prepare('SELECT id, kind, payload FROM events WHERE id = ?'),
    ours: db.prepare(`SELECT id, time, payload FROM events INDEXED BY events_owner WHERE actor_type = 'owner' AND kind = 'connector' AND json_extract(payload, '$.source') = '${SOURCE}' AND json_extract(payload, '$.offer') = ? ORDER BY id DESC LIMIT 1`),
    press: db.prepare("SELECT id FROM events WHERE id >= ? AND id < ? AND time = ? AND actor_type = 'owner' ORDER BY id"),
    both: db.prepare('SELECT count(DISTINCT a.asset) AS n FROM asset_paths a JOIN asset_paths b ON b.asset = a.asset AND b.project = ? WHERE a.project = ? AND a.path >= ? AND a.path < ?'),
  };
  const iso = () => new Date(now()).toISOString();
  const bad = (field, fix, status) => { throw new Refusal({ field, fix }, status); };
  const opened = (row) => (row ? { ...row, id: `s${row.n}`, offer: JSON.parse(row.offer), answer: row.answer ? JSON.parse(row.answer) : null } : null);
  // A question of this kind by its id, or null.
  const get = (id) => { const o = /^s\d{1,12}$/.test(id ?? '') ? opened(q.one.get(Number(id.slice(1)))) : null; return o?.offer.changes ? o : null; };

  // ---------- how the films are now ----------

  const titleOf = (id) => plain(store.getProject(id)?.title ?? id);
  const listed = () => new Set(store.listProjects().map((p) => p.id));
  const holds = (film, folder) => store.folders(film).some((f) => f.path === folder);
  // Why a change cannot be done as the films are now, or null. The first says it is so already.
  function cannot(c, on = listed()) {
    if (!store.getProject(c.film) || (c.to && !store.getProject(c.to))) return 'That film is not in cut0.';
    if (c.do === 'rename') return store.getProject(c.film).title === c.title ? 'It has that name already.' : null;
    if (c.do === 'take_off') return on.has(c.film) ? null : 'It is off the list already.';
    if (c.do === 'bring_back') return on.has(c.film) ? 'It is on the list already.' : null;
    if (!holds(c.film, c.folder)) return `The folder is not in ${titleOf(c.film)} any more.`;
    if (c.do === 'take_out') return null;
    const there = store.folders(c.to).find((f) => inside(c.folder, f.path));
    if (there) return `${titleOf(c.to)} has the folder already. Take it out of ${titleOf(c.film)} instead.`;
    return fs.statSync(c.folder, { throwIfNoEntry: false })?.isDirectory() ? null : 'The folder is not on this Mac now, so it cannot be read into another film.';
  }
  // What a change is called when it is remembered.
  const callOf = (c) => `${SOURCE}:${[c.do, c.film, c.folder, c.to, c.title].filter(Boolean).join(':')}`;
  // What the page showed, as one short word. Counts are left out: they move while a folder is read in.
  const stampOf = (o, on = listed()) => createHash('sha256').update(JSON.stringify(o.offer.changes.map((c) => [c, titleOf(c.film), c.to ? titleOf(c.to) : null, cannot(c, on)]))).digest('base64url').slice(0, 16);

  // ---------- the question ----------

  function changeIn(v, i) {
    const at = `changes[${i}]`;
    if (!v || typeof v !== 'object' || !KINDS.includes(v.do)) bad(`${at}.do`, `each change has do, one of ${KINDS.join(', ')}, and film, the id of a film as cut0 films gives it.`);
    const extra = unknownFields(v, ['do', 'film', ...FIELDS[v.do]], { what: `a change of the kind ${v.do}` });
    if (extra.length) throw new Refusal(extra);
    const film = (id, field) => { checkProjectId(id, `${at}.${field}`); if (!store.getProject(id)) bad(`${at}.${field}`, `there is no film ${id}: cut0 films lists them, each with its id.`, 404); return id; };
    const c = { do: v.do, film: film(v.film, 'film') };
    if (v.do === 'rename') {
      c.title = typeof v.title === 'string' ? singleLine(v.title, 200) : '';
      if (!c.title) bad(`${at}.title`, 'title is a short single-line name for the film, up to 200 characters.');
      checkShape(c.title, `${at}.title`);
    }
    if (c.do === 'move') { c.to = film(v.to, 'to'); if (c.to === c.film) bad(`${at}.to`, 'to is another film than the one the folder is in.'); }
    if (FIELDS[v.do].includes('folder')) {
      const list = overview.foldersOf(c.film);
      const f = !isStr(v.folder) ? null : FOLDER.test(v.folder) ? list.find((x) => x.id === v.folder) : path.isAbsolute(v.folder) ? list.find((x) => x.path === path.resolve(v.folder)) : null;
      if (!f) bad(`${at}.folder`, `folder is a folder of ${c.film}, by its id as cut0 films gives it${list.length ? `: ${list.map((x) => `${x.id} (${nameOf(x.path)})`).slice(0, 12).join(', ')}` : ', and that film has none'}.`, 404);
      c.folder = f.path;
    }
    return c;
  }
  // Each is said of the films as they are, so no two may be about the same thing.
  const aboutOf = (c) => (c.folder ? `folder:${c.film}:${c.folder}` : c.do === 'rename' ? `title:${c.film}` : `list:${c.film}`);
  const lead = (ctx, what) => { if (ctx?.lane !== 'lead') throw new Refusal({ field: 'token', fix: `${what} with cut0 films on the command line. A chat's own key is for its own film.` }, 403); };

  // from: the folder the agent works in: one question waits for each. again: also what was said no to.
  function propose(ctx, a = {}) {
    lead(ctx, 'changes over several films are proposed');
    const extra = unknownFields(a, ['changes', 'from', 'again'], { what: 'changes to the films' });
    if (extra.length) throw new Refusal(extra);
    if (!Array.isArray(a.changes) || !a.changes.length || a.changes.length > MOST_CHANGES) bad('changes', `changes lists 1 to ${MOST_CHANGES} changes, e.g. [{"do":"rename","film":"imported-2","title":"Island Trip 2025"}].`);
    if (!isStr(a.from) || a.from.length > 1024 || !path.isAbsolute(a.from)) bad('from', 'from is the absolute path of the folder you work in.');
    const key = `${SOURCE}:${path.resolve(a.from)}`;
    // The very same asked once more after the yes, to hear of it: how it went, and nothing is asked.
    const given = createHash('sha256').update(JSON.stringify(a.changes)).digest('base64url').slice(0, 16);
    const last = a.again === true ? null : opened(q.last.get(key));
    if (last?.state === 'yes' && last.offer.given === given) return state(ctx, last.id);
    const asked = a.changes.map(changeIn);
    const about = new Map();
    const on = listed();
    for (const [i, c] of asked.entries()) {
      const had = about.get(aboutOf(c));
      if (had !== undefined) bad(`changes[${i}]`, `changes[${had}] is about the same thing: give one of the two.`);
      about.set(aboutOf(c), i);
      const why = cannot(c, on);
      if (why) bad(`changes[${i}]`, why, 409);
      // Into one film from two: a folder comes in once.
      const twice = c.do === 'move' && asked.findIndex((x) => x.do === 'move' && x.to === c.to && x.folder === c.folder);
      if (twice !== false && twice < i) bad(`changes[${i}]`, `changes[${twice}] moves that folder into ${c.to} already: take it out of ${c.film} instead.`);
    }
    const refused = a.again === true ? [] : asked.map((c) => ({ c, at: refusedIn(db, callOf(c)) })).filter((x) => x.at);
    const changes = asked.filter((c) => !refused.some((x) => x.c === c));
    const no = refused.length ? { no: { at: refused.map((x) => x.at).sort().at(-1), changes: refused.map((x) => asked.indexOf(x.c)) } } : {};
    if (!changes.length) return { state: 'no', ...no };
    const had = opened(q.waits.get(key));
    const offer = JSON.stringify({ changes, given });
    const id = had ? (q.put.run(offer, iso(), had.n), had.id) : `s${q.add.run(key, offer, iso()).lastInsertRowid}`;
    return { ...asState(get(id)), lines: changes.map((c) => said(c)), ...no, signed: signedIn() };
  }
  const asState = (o) => ({ state: o.state, id: o.id, url: linkTo(origin, [o.id]) });
  function state(ctx, id) {
    lead(ctx, 'how a question about the films stands is read');
    const o = get(id);
    if (!o) return null;
    const { take = [], wrong = {} } = o.answer ?? {};
    return { ...asState(o), ...(o.state === 'yes' ? { done: take.filter((k) => !wrong[k]).map((k) => said(changeAt(o, k), o.answer)), left: o.offer.changes.length - take.length, ...(Object.keys(wrong).length ? { wrong: Object.values(wrong) } : {}) } : {}) };
  }
  const changeAt = (o, key) => o.offer.changes[Number(key.slice(1))];

  // ---------- the page ----------

  // A change in one line. was: the titles as they were, once it is done.
  function said(c, was = null) {
    const film = was?.titles?.[c.film] ?? titleOf(c.film);
    if (c.do === 'rename') return `Rename ${film} to ${plain(c.title)}`;
    if (c.do === 'take_out') return `Take ${nameOf(c.folder)} out of ${film}`;
    if (c.do === 'move') return `Move ${nameOf(c.folder)} from ${film} to ${was?.titles?.[c.to] ?? titleOf(c.to)}`;
    return c.do === 'take_off' ? `Take ${film} off the list` : `Bring ${film} back to the list`;
  }
  const upper = (s) => s.charAt(0).toUpperCase() + s.slice(1);
  const NOTHING = 'Nothing is deleted';
  // What a change is about in short facts, and in sentences what its line does not say by itself.
  function howOf(c) {
    const film = titleOf(c.film);
    const has = overview.clipsOf(c.film);
    const holdsNow = upper(counts(has));
    if (c.do === 'rename') return { facts: [holdsNow, 'Only the name changes'], how: null };
    if (c.do === 'take_off') return { facts: [holdsNow, NOTHING], how: `Its ${Object.values(has).some(Boolean) ? 'footage, ' : ''}versions and chats stay as they are.` };
    if (c.do === 'bring_back') return { facts: [holdsNow], how: null };
    if (!holds(c.film, c.folder)) return { facts: [NOTHING], how: null };
    const { clips: go, stay, shared } = ingest.leaving({ project: c.film, folder: c.folder });
    const keeps = [
      ...(stay ? [`${stay === go ? 'All of them stay' : `${stay} of them ${stay === 1 ? 'stays' : 'stay'}`} in ${film}${c.do === 'move' ? ' too' : ''}, because a version uses ${stay === 1 ? 'it' : 'them'}.`] : []),
      ...(shared ? [`${shared} more ${shared === 1 ? 'is' : 'are'} in another folder of ${film} too and ${shared === 1 ? 'stays' : 'stay'}.`] : []),
    ];
    const inIt = upper(counts(overview.foldersOf(c.film).find((f) => f.path === c.folder)));
    if (c.do === 'take_out') return { facts: [inIt, NOTHING], how: [...keeps, 'The files stay where they are.'].join(' ') };
    const there = q.both.get(c.to, c.film, ...under(c.folder)).n;
    const to = titleOf(c.to);
    const words = store.settingsOf(c.to)[SPEECH] === true && store.settingsOf(c.film)[SPEECH] !== true;
    return {
      facts: [inIt, ...(there ? [`${there} in ${to} already`] : []), NOTHING],
      how: ['What cut0 found in them goes along, so they are not looked at again.', ...keeps, `Labels and notes stay in ${film}.`, ...(words ? [`Spoken Words is on in ${to}, so its agents can search what is said in them.`] : [])].join(' '),
    };
  }
  function view(id) {
    const o = get(id);
    if (!o) return null;
    const on = listed();
    const items = o.offer.changes.map((c, i) => {
      const key = `c${i}`;
      if (o.state === 'yes') {
        const took = o.answer.take.includes(key);
        const wrong = o.answer.wrong?.[key];
        return { key, name: said(c, o.answer), done: !took ? { value: 'Left out', off: true } : wrong ? { value: 'Not done', wrong } : { value: 'Done' } };
      }
      const why = cannot(c, on);
      return { key, name: said(c), ...(why ? { how: why, cannot: true, off: true } : howOf(c)) };
    });
    return {
      id: o.id, state: o.state, films: true, seen: stampOf(o, on), project: null, film: null, made: false, items, time: o.time, folder: nameOf(o.folder.slice(SOURCE.length + 1)), program: null,
      ...(o.state === 'yes' ? { undo: o.answer.take.some((k) => standsAs(o, k)) } : {}),
      question: items.length === 1 ? 'Make this change to your films?' : `Make these ${items.length} changes to your films?`,
      line: o.state === 'no' ? `${o.answer.undone ? 'Undone' : 'Declined'} · ${clock(o.answered, now())}` : null,
    };
  }

  // ---------- the press ----------

  const answer = (o, payload, request, check) => ({ kind: 'connector', project: null, ref: null, about: null, class: 'N', payload: { source: SOURCE, offer: o.id, ...payload, request: requestMeta(request) }, check });
  const onList = (project, on, request) => ({ kind: 'connector', project, ref: null, about: null, class: 'N', payload: { source: SOURCE, list: on ? 'on' : 'off', request: requestMeta(request) } });
  const titled = (project, title, request) => ({ kind: 'project_title', project, ref: project, about: null, class: 'D', payload: { title, request: requestMeta(request) } });
  // A folder the film had, in it again with all that was found: cut0 writes the folder itself (written, below), and
  // reads nothing in, so it needs no file of it to be there.
  const back = (project, c, request) => ({ kind: 'connector', project, ref: null, about: null, class: 'N', payload: { source: SOURCE, back: c.folder, request: requestMeta(request) } });

  store.ownerOp('films_change', (input, request) => {
    const extra = unknownFields(input ?? {}, ['offer', 'seen', 'take'], { what: 'an answer about the films' });
    if (extra.length) throw new Refusal(extra);
    const o = get(input?.offer);
    if (!o) bad('offer', 'cut0 asked no such thing: ask your agent for a new link.', 404);
    const same = () => {
      const is = get(o.id);
      if (is?.state === 'yes') bad('offer', 'you said yes to this already.', 409);
      if (!is || stampOf(is) !== input.seen) bad('seen', CHANGED, 409);
    };
    same();
    const { take } = input;
    const keys = o.offer.changes.map((_, i) => `c${i}`);
    if (!Array.isArray(take) || new Set(take).size !== take.length || !take.every((k) => keys.includes(k))) bad('take', `take lists which to do: ${keys.join(', ')}. An empty list says no.`);
    const list = keys.filter((k) => take.includes(k)).map((k) => changeAt(o, k));
    for (const c of list) { const why = cannot(c); if (why) bad('take', why, 409); }
    const films = new Set(list.flatMap((c) => [c.film, ...(c.to ? [c.to] : [])]));
    const was = { titles: Object.fromEntries([...films].map((f) => [f, titleOf(f)])), names: Object.fromEntries(list.filter((c) => c.do === 'rename').map((c) => [c.film, store.getProject(c.film).title])) };
    return [
      answer(o, { take: keys.filter((k) => take.includes(k)), was }, request, (before) => {
        if (before.some((d) => d.payload?.source === SOURCE)) bad('op', 'answer one question at a time.');
        same();
      }),
      // Into the other film before out of this one: read in part, a folder is in two films and never in none.
      ...list.flatMap((c) => (c.do === 'rename' ? [titled(c.film, c.title, request)] : c.do === 'take_out' ? [ingest.draftOut({ project: c.film, folder: c.folder }, request)]
        : c.do === 'move' ? [ingest.draft({ project: c.to, folder: c.folder }, request, { from: c.film }), ingest.draftOut({ project: c.film, folder: c.folder }, request)]
          : [onList(c.film, c.do === 'bring_back', request)])),
    ];
  });

  // Whether what a yes did still stands, so that it can be taken back.
  function standsAs(o, key) {
    const c = changeAt(o, key);
    if (o.answer.wrong?.[key] || !store.getProject(c.film)) return false;
    if (c.do === 'rename') return store.getProject(c.film).title === c.title;
    if (c.do === 'take_out' || c.do === 'move') return !holds(c.film, c.folder);
    return listed().has(c.film) === (c.do === 'bring_back');
  }
  store.ownerOp('films_undo', (input, request) => {
    const extra = unknownFields(input ?? {}, ['offer'], { what: 'an undo' });
    if (extra.length) throw new Refusal(extra);
    const o = get(input?.offer);
    const NONE = 'there is nothing to undo: it was undone already, or it was changed again since.';
    const keys = o?.state === 'yes' ? o.answer.take.filter((k) => standsAs(o, k)) : [];
    if (!keys.length) bad('offer', NONE, 409);
    return [
      answer(o, { undo: keys }, request, () => { const is = get(o.id); if (is?.state !== 'yes' || !keys.every((k) => standsAs(is, k))) bad('offer', NONE, 409); }),
      ...keys.map((k) => changeAt(o, k)).flatMap((c) => (c.do === 'rename' ? [titled(c.film, o.answer.names[c.film], request)] : c.folder ? [
        back(c.film, c, request), ...(c.to && store.getProject(c.to) && holds(c.to, c.folder) ? [ingest.draftOut({ project: c.to, folder: c.folder }, request)] : []),
      ] : [onList(c.film, c.do === 'take_off', request)])),
    ];
  });

  // ---------- after it is written ----------

  // Folders that are back in a film, by what the owner wrote.
  function bringBack(list) {
    let n = 0;
    for (const w of list) {
      const ev = db.prepare("SELECT project, payload FROM events WHERE id = ? AND kind = 'connector'").get(w.id);
      const p = ev && JSON.parse(ev.payload);
      if (p?.source !== SOURCE || !p.back) continue;
      const { reference = false } = store.folders(ev.project, { ever: true }).find((f) => f.path === p.back) ?? {};
      store.addFolder(DAEMON, ev.project, { path: p.back, reference, owner_event: w.id });
      n++;
    }
    if (n) wake();
  }
  function settle(o, p, out) {
    const names = (keys) => keys.map((k) => callOf(changeAt(o, k)));
    const keys = o.offer.changes.map((_, i) => `c${i}`);
    if (p.undo) { q.end.run('no', iso(), JSON.stringify({ take: [], took: [], left: names(p.undo), undone: true }), o.n); return; }
    const wrong = {};
    for (const k of p.take) {
      const c = changeAt(o, k);
      if (c.do === 'move' && !holds(c.to, c.folder)) wrong[k] = `It stays in ${titleOf(c.film)}. ${(out.ingests ?? (out.ingest ? [out.ingest] : [])).find((r) => r.refused && r.project === c.to)?.refused ?? 'It could not be read in.'}`;
    }
    q.end.run(p.take.length ? 'yes' : 'no', iso(), JSON.stringify({ take: p.take, ...p.was, ...(Object.keys(wrong).length ? { wrong } : {}), took: names(p.take), left: names(keys.filter((k) => !p.take.includes(k))) }), o.n);
  }
  // The answer among events the owner wrote. out: what the acts beside it gave back (ingest/owner.mjs).
  function written(list, out = {}) {
    for (const w of list) {
      const ev = q.event.get(w.id);
      if (ev?.kind !== 'connector') continue;
      const p = JSON.parse(ev.payload);
      if (p?.source !== SOURCE || !p.offer) continue;
      const o = get(p.offer);
      if (!o) return {};
      bringBack(list);
      settle(o, p, out);
      return { setup: view(o.id) };
    }
    return {};
  }
  // At a start: a press that was written while cut0 stopped before it was carried out is carried out now.
  async function takeUp() {
    for (const o of q.open.all().map(opened)) {
      const ev = q.ours.get(o.id);
      const p = ev && JSON.parse(ev.payload);
      if (!p || (o.state === 'yes' ? !p.undo : p.undo)) continue;
      const list = q.press.all(ev.id, ev.id + 2 * MOST_CHANGES + 1, ev.time);
      log(`${o.id}: what was said yes to before cut0 stopped is carried out now`);
      written(list, await ingest.written(list));
    }
  }
  return { propose, state, view, written, takeUp, get: (id) => { const o = get(id); return o && { id: o.id, state: o.state, project: null, time: o.time }; } };
}
