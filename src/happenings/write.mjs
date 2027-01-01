// Writing down what somebody saw who looked at the footage: of each happening of a form all or nothing, and one with a fault keeps
// none of the others from being written. What is written is the word of
// whoever wrote it, never the person's; what the person wrote or put together stays on top of it.
import crypto from 'node:crypto';
import { subtractSpanList } from '../footage/common.mjs';
import { groupsOf, happeningNow, keysIn, leftToLook, lookedAt, readHappenings, toUse, withPeople } from '../happenings.mjs';
import { Refusal } from '../refusal.mjs';
import { alike } from './group.mjs';
import { readForm } from './form.mjs';
import { likeEachOther, tieDescribed } from './persons.mjs';
import { idFrom, named, personOf, saidOf } from './store.mjs';
import { doneLooking } from './working.mjs';

const MOST_FORM = 200000; const MOST_AT_ONCE = 80; const MOST_FAULTS = 25; const MOST_DOUBTS = 3;
export const LONG = { title: 90, what: 600, feels: 200, good_for: 300, place: 80, line: 320, how: 80, word: 48, words: 14, wrong: 80, looks: 120, name: 60, said: 300 };
const SAME_TAKE = { over: 12, like: 0.9, rest: 120, most: 4 };

// The rows of a happening's sheet: a clip each. In a large one, takes that follow one another and look the same share a row.
export function rowsOf(clips, of) {
  const rows = []; const join = clips.length > SAME_TAKE.over;
  for (const c of clips) {
    const x = of(c.asset); const last = rows.at(-1); const p = last && of(last.clips.at(-1).asset); const first = last && of(last.clips[0].asset);
    if (join && last && last.clips.length < SAME_TAKE.most && x && p && first && p.cam === x.cam && x.start !== null && p.start !== null && x.start - p.end < SAME_TAKE.rest && (alike(p.look, x.look) ?? 0) > SAME_TAKE.like && (alike(first.look, x.look) ?? 0) > SAME_TAKE.like) last.clips.push(c);
    else rows.push({ n: rows.length + 1, clips: [c] });
  }
  return rows;
}
// Four letters that say which rows a sheet had and what of them was held back: an answer to a sheet that is no longer true is not
// taken, since what was seen then may be what nobody may be told now. holdOf: what is held of a clip.
const codeOf = (id, rows, holdOf) => { const held = rows.flatMap((r) => r.clips).map((c) => [c.asset, holdOf(c.asset)]).filter(([, h]) => h); return crypto.hash('sha256', JSON.stringify([id, rows.map((r) => r.clips.map((c) => c.asset)), ...(held.length ? [held] : [])]), 'hex').slice(0, 4); };

// One of very many clips is looked at in parts, so that a sheet is a few pages and never sixty: the clips that are left, by the
// place they have in the happening, so that a part stays what it is while another is written down.
const PART = 48;
const partsOf = (h, clips) => { if (clips.length <= PART) return [clips]; const at = new Map(h.clips.map((c, i) => [c.asset, Math.floor(i / PART)])); return [...Map.groupBy(clips, (c) => at.get(c.asset)).values()]; };

// Index items by canonical id and every sibling file id so lookups stay valid while folders are still being read in.
const indexItems = (items) => { const m = new Map(); for (const x of items) { m.set(x.id, x); for (const f of x.files ?? []) m.set(f, x); } return m; };

// What a happening is looked at by: { h, rows, code, fresh }, fresh where only the clips are asked that came since somebody looked.
export function sheetsOf(store, project, reader, { ids = null, happenings: given = null, world: givenWorld = null } = {}) {
  const happenings = given ?? readHappenings(store, project, reader).happenings;
  const { items } = givenWorld ?? groupsOf(store, project); const by = indexItems(items); const of = (a) => by.get(a);
  const make = (h, clips) => { const rows = rowsOf(clips, of); return { h, rows, code: codeOf(h.id, rows, (a) => holdNow(store, of(a), a)), fresh: lookedAt(h) && clips.length < toUse(h.clips).length }; };
  if (ids) return ids.map((id) => { const now = happeningNow(store, project, id); const h = now && happenings.find((x) => x.id === now.id); return h ? make(h, toUse(h.clips)) : null; });
  return leftToLook(happenings).flatMap(({ h, clips }) => partsOf(h, clips).map((l) => make(h, l)));
}

export const holdNow = (store, x, asset = null) => { const files = x?.files ?? (asset ? [asset] : []); const l = files.map((f) => store.heldOf(f)).filter(Boolean); return l.includes(true) ? true : l.length ? l.flat() : null; };
export const cutAt = (s, n) => { if (s.length <= n) return s; const t = s.slice(0, n - 4); return `${t.slice(0, Math.max(t.lastIndexOf(' '), n - 30)).replace(/[\s,;.]+$/, '')} ...`; };
// Whom a line says it is where anybody may read it: a name that is the person's alone stands in no line, only in what is read of it.
export const labelled = (state) => (k) => { const p = personOf(state, k); return p && { ...p, name: p.name_class === 'P' ? null : p.name }; };

// env: who writes. Gives { wrote: { happenings, clips }, people: { N1: 'P7' }, ids, line }, or refuses with every fault and its line.
// badLine(text): what is wrong with a line as a whole, or null.
export function writeForm(store, env, project, text, reader, { badLine = () => null } = {}) {
  if (typeof text !== 'string' || !text.trim()) throw new Refusal({ field: 'form', fix: 'form is the lines you wrote, as text.' });
  if (text.length > MOST_FORM) throw new Refusal({ field: 'form', fix: `a form is at most ${MOST_FORM} letters: write it down in parts.` }, 413);
  const form = readForm(text); const { faults } = form; const bad = (line, what) => faults.push({ line, what });
  text.split(/\r?\n/).forEach((t, i) => { const what = badLine(t); if (what) bad(i + 1, what); });
  if (form.groups.length > MOST_AT_ONCE) throw new Refusal({ field: 'form', fix: `at most ${MOST_AT_ONCE} happenings at once.` }, 413);
  const { happenings } = readHappenings(store, project, reader); const seen = new Map(happenings.map((h) => [h.id, h]));
  const world = groupsOf(store, project); const state = saidOf(store, project); const items = indexItems(world.items); const mine = env.type !== 'owner';

  // Which happening and which rows each letter means. A scene whose sheet changed since it was made is kept aside so the others can still be written.
  const letters = new Map(); const stale = [];
  for (const g of form.groups) {
    const now = happeningNow(store, project, g.id, world); const h = now && seen.get(now.id);
    if (now && !h) { stale.push({ g, id: now.id, reason: `there is no happening ${g.id} in this film.` }); continue; }
    if (!h) { bad(g.line, `there is no happening ${g.id} in this film.`); continue; }
    const left = leftToLook([h])[0]?.clips ?? []; const use = toUse(h.clips); const ways = [use, left, ...partsOf(h, use), ...partsOf(h, left)].filter((c) => c.length).map((c) => rowsOf(c, (a) => items.get(a)));
    const rows = g.code ? ways.find((r) => codeOf(h.id, r, (a) => holdNow(store, items.get(a), a)) === g.code) : ways[0];
    if (!rows) { stale.push({ g, id: now.id, reason: `${g.code ? `${g.id}.${g.code}` : g.id} is no longer what it was: clips were added, held back or moved since. Ask for its sheet again.` }); continue; }
    letters.set(g.letter, { ...g, h, rows, clips: rows.flatMap((r) => r.clips), all: rows.flatMap((r) => r.clips).length === use.length });
  }
  const staleLetters = new Set(stale.map((x) => x.g.letter));
  // A row is its number on a sheet, and the numbers move as clips come, go or are parted: the four signs behind the happening say which sheet.
  for (const of of new Set([...form.rows, ...form.says.filter((x) => ['part', 'move', 'back_line'].includes(x.act))].map((x) => x.of))) {
    if (staleLetters.has(of)) continue;
    const g = letters.get(of); const { line } = [...form.rows, ...form.says].find((x) => x.of === of);
    if (!g && !form.groups.some((x) => x.letter === of)) bad(line, `no line says which happening ${of} is: "${of} hp0123456789.ab12", as it was given to you.`);
    else if (g && !g.code && g.h.clips.length > 1) bad(line, `which rows ${of} has is not said: write "${of} ${g.h.id}.<four signs>", as it stands on its sheet. Its sheet: cut0 kit look . --happening ${g.h.id}`);
  }
  const groupBy = (word, line) => { const g = letters.get(word)?.h ?? (/^hp/.test(word) ? seen.get(happeningNow(store, project, word, world)?.id) : null); if (!g && !form.groups.some((x) => x.letter === word)) bad(line, `no line says which happening ${word} is.`); return g ?? null; };
  const clipsBy = (x) => { const g = letters.get(x.of); if (!g) { if (!form.groups.some((y) => y.letter === x.of)) bad(x.line, `no line says which happening ${x.of} is: "${x.of} hp0123456789.ab12", as it was given to you.`); return null; } const to = x.to ?? g.rows.length; if (x.from < 1 || to > g.rows.length || to < x.from) { bad(x.line, `${x.of} has rows 1 to ${g.rows.length}.`); return null; } return { g, rows: g.rows.slice(x.from - 1, to) }; };

  // People: those on the list, and new ones with a number of their own from here on.
  const met = new Map(); for (const h of happenings) for (const w of h.who) met.set(w.key, (met.get(w.key) ?? new Set()).add(h.day)); const doubts = [];
  const people = new Map(); const acts = []; let next = Math.max(0, ...[...state.people.keys()].map((k) => Number(k.slice(1)))) + 1; const known = (k) => personOf(state, k);
  const tooLong = (line, what, s, most) => { if (s && s.length > most) bad(line, `${what} is ${s.length} letters long, and at most ${most} are kept.`); };
  for (const s of form.says) {
    if (s.act === 'new') {
      tooLong(s.line, 'how they look', s.looks, LONG.looks); if (people.has(s.key)) { bad(s.line, `${s.key} was said already.`); continue; }
      // Described as somebody is who is known already: that one. Two that one form tells apart are two.
      const taken = new Set(people.values()); const like = [...state.people.values()].filter((p) => !p.same_as && p.looks && !taken.has(p.key)); const same = like.find((p) => plain(p.looks) === plain(s.looks)) ?? like.find((p) => likeEachOther(p.looks, s.looks) === 'one'); if (same) { people.set(s.key, same.key); continue; }
      for (const p of like) if (doubts.length < MOST_DOUBTS && met.has(p.key) && likeEachOther(p.looks, s.looks)) { doubts.push([`P${next}`, p]); break; }
      const key = `p${next}`; next += 1; people.set(s.key, key); acts.push({ act: 'person', key, looks: s.looks });
    } else if (s.act === 'looks' || s.act === 'same' || s.act === 'name') {
      const k = s.key.startsWith('N') ? people.get(s.key) : known(s.key.toLowerCase())?.key; if (!k) { bad(s.line, `nobody is ${s.key}${s.key.startsWith('N') ? ' yet: say first how they look' : ' in this film'}.`); continue; } const p = known(k);
      if (s.act === 'looks') { tooLong(s.line, 'how they look', s.looks, LONG.looks); if (mine && p?.looks_by === 'person') bad(s.line, `how ${s.key} looks was written by the person.`); else acts.push({ act: 'person', key: k, looks: s.looks }); }
      if (s.act === 'same') { const other = known(s.as.toLowerCase()); if (!other) bad(s.line, `nobody is ${s.as} in this film.`); else if (other.key !== k) { const [a, b] = [k, other.key].sort((x, y) => Number(x.slice(1)) - Number(y.slice(1))); const [keep, drop] = p?.name && !other.name ? [k, other.key] : other.name && !p?.name ? [other.key, k] : [a, b]; if (p?.name && other.name && p.name !== other.name) bad(s.line, `${s.key} and ${s.as} have two names. Ask the person.`); else acts.push({ act: 'person', key: drop, same_as: keep }); } }
      if (s.act === 'name') { tooLong(s.line, 'the name', s.name, LONG.name); if (mine && !s.said) bad(s.line, `a name is the person's to give: ${s.key} is ${s.name}: "what they said".`); else if (mine && p?.name_by === 'person' && p.name !== s.name) bad(s.line, `the person gave ${s.key} another name.`); else { tooLong(s.line, 'what was said', s.said, LONG.said); acts.push({ act: 'person', key: k, name: s.name, ...(s.said ? { said: s.said } : {}) }); } }
    }
  }
  const NEW = /\bN(\d{1,3})\b/g; const OLD = /\bP(\d{1,3})\b/g;
  const keyed = (t) => t.replace(NEW, (w) => (people.get(w) ?? w).toUpperCase());
  // Whom a line describes and does not name by key: one of this form or of that day, and of another day only where more than their colour fits.
  const about = (g) => { const now = new Set(people.values()); const looksOf = (k) => acts.findLast((a) => a.key === k && a.looks)?.looks ?? state.people.get(k)?.looks; return [...new Set([...now, ...met.keys()])].map((key) => ({ key, looks: looksOf(key), near: now.has(key) || (g.h.day !== null && !!met.get(key)?.has(g.h.day)) })).filter((p) => p.looks); };
  const whoIs = (line, t) => { if (!t) return; for (const m of t.matchAll(NEW)) if (!people.has(m[0])) bad(line, `${m[0]} is nowhere described: add a line "${m[0]} = how they look".`); for (const m of t.matchAll(OLD)) if (!known(`p${m[1]}`)) bad(line, `nobody is ${m[0]} in this film: somebody new is N1, with a line that says how they look.`); };
  for (const r of form.rows) if (!r.unseen && !staleLetters.has(r.of)) whoIs(r.line, r.what); for (const g of form.groups) if (g.said && !staleLetters.has(g.letter)) for (const k of ['title', 'what', 'feels', 'good_for']) whoIs(g.at, g.said[k]);

  // The lines, each row once and none left out.
  const looks = []; let clips = 0;
  for (const g of letters.values()) {
    const rows = form.rows.filter((r) => r.of === g.letter); if (!rows.length && !g.said) continue; const got = new Map();
    for (const r of rows) {
      const at = clipsBy(r); if (!at) continue; tooLong(r.line, 'the sentence', r.what, LONG.line); tooLong(r.line, 'how it is filmed', r.how, LONG.how); tooLong(r.line, 'what is wrong', r.wrong, LONG.wrong); if (r.words.length > LONG.words) bad(r.line, `has ${r.words.length} words, and at most ${LONG.words} are kept.`); for (const w of r.words) tooLong(r.line, JSON.stringify(w.slice(0, 20)), w, LONG.word);
      for (const row of at.rows) { if (got.has(row.n)) { bad(r.line, `${g.letter}${row.n} has a line already, ${got.get(row.n).line}.`); continue; } if (r.at_s !== null && row.clips[0].s !== null && r.at_s > Math.max(...row.clips.map((c) => c.s)) + 0.5) bad(r.line, `${g.letter}${row.n} is ${row.clips[0].s} s long, and the line says second ${r.at_s}.`); got.set(row.n, r); }
    }
    const missing = g.rows.filter((r) => !got.has(r.n)).map((r) => r.n); if (missing.length && rows.length) bad(rows.at(-1).line, `${g.letter} has no line for row ${spans(missing)}. One line can stand for several: ${g.letter}${missing[0]}-${missing.at(-1)} | ...`);
    if (!rows.length && g.said && !lookedAt(g.h)) bad(g.at, `${g.letter} has a title and no line for its ${g.rows.length} row${g.rows.length === 1 ? '' : 's'}.`);
    if (g.said) { for (const k of ['title', 'what', 'feels', 'good_for', 'place']) tooLong(g.at, k.replace('_', ' '), g.said[k], LONG[k]); if (!g.said.title) bad(g.at, `${g.letter} has no title.`); }
    else if (rows.length && !lookedAt(g.h)) bad(rows[0].line, `${g.letter} has lines and no line of its own: ${g.letter} | title | what happens | ...`);
    looks.push({ g, got }); clips += rows.length ? g.rows.filter((r) => !got.get(r.n)?.unseen).flatMap((r) => r.clips).length : 0;
  }
  const usesStale = (s) => (Array.isArray(s.of) ? s.of.some((w) => staleLetters.has(w)) : staleLetters.has(s.of)) || (s.into ? staleLetters.has(s.into) : false);
  const rearrange = form.says.filter((s) => ['join', 'part', 'move', 'back', 'back_line'].includes(s.act) && !usesStale(s)).map((s) => ({ s, ...meaning(s) })).filter((x) => x.ok);
  function meaning(s) {
    const fixed = (h) => { const g = world.groups.find((x) => x.id === h.id); if (mine && g?.fixed && g.by === 'person') { bad(s.line, `the person put ${h.id} together themselves: ask them.`); return true; } return false; };
    if (s.act === 'join') { const hs = s.of.map((w) => groupBy(w, s.line)); return { ok: hs.every(Boolean) && !hs.some(fixed) && (new Set(hs.map((h) => h.id)).size > 1 || (bad(s.line, 'join takes two happenings.'), false)), hs }; }
    if (s.act === 'back') { const h = groupBy(s.of, s.line); if (!h) return {}; const last = (state.said.get(h.id) ?? []).findLast((x) => !mine || x.by !== 'person'); if (!last) { bad(s.line, `nothing${mine ? ' of an agent\'s' : ''} is written of ${s.of}.`); return {}; } return { ok: true, h, last }; }
    const at = clipsBy(s); if (!at) return {}; if (s.act === 'back_line') { const facts = at.rows.flatMap((r) => r.clips).filter((c) => c.fact && (!mine || c.by !== 'person')); if (!facts.length) { bad(s.line, 'nothing is written there that could be taken back.'); return {}; } return { ok: true, facts }; }
    if (fixed(at.g.h)) return {}; if (s.act === 'part') { if (s.from === 1 && (s.to ?? at.g.rows.length) === at.g.rows.length) { bad(s.line, `that is all of ${s.of}.`); return {}; } return { ok: true, ...at }; }
    const into = groupBy(s.into, s.line); return { ok: !!into && !fixed(into) && (into.id !== at.g.h.id || (bad(s.line, 'it is there already.'), false)), ...at, into };
  }

  // A happening whose own lines are at fault is left out and told with what is wrong, where others are whole. Any other fault, as of a line that is
  // nobody's or of somebody described, may be meant for all of them.
  const lineOf = new Map([...form.groups.flatMap((g) => [[g.line, g.letter], ...(g.at ? [[g.at, g.letter]] : [])]), ...form.rows.map((r) => [r.line, r.of])]);
  const wrong = new Map(); for (const f of faults) { const k = lineOf.get(f.line) ?? null; wrong.set(k, [...wrong.get(k) ?? [], f]); }
  const amiss = !wrong.size || wrong.has(null) || rearrange.length || looks.every(({ g }) => wrong.has(g.letter)) ? [] : [...wrong].map(([letter, list]) => ({ g: letters.get(letter) ?? form.groups.find((x) => x.letter === letter), list }));
  if (amiss.length) { faults.length = 0; const kept = looks.filter(({ g }) => !wrong.has(g.letter)); looks.splice(0, looks.length, ...kept); clips = kept.flatMap(({ g, got }) => g.rows.filter((r) => got.size && !got.get(r.n)?.unseen).flatMap((r) => r.clips)).length; }

  if (!looks.length && !acts.length && !rearrange.length && stale.length) for (const x of stale) bad(x.g.line, x.reason);
  if (!looks.length && !acts.length && !rearrange.length && !faults.length) throw new Refusal({ field: 'form', fix: 'the form says nothing: a line for each happening, a line for each of its rows.' });
  if (faults.length) { faults.sort((a, b) => a.line - b.line); throw new Refusal([...faults.slice(0, MOST_FAULTS).map((f) => ({ field: `line ${f.line}`, fix: f.what })), ...(faults.length > MOST_FAULTS ? [{ field: 'form', fix: `and ${faults.length - MOST_FAULTS} more. Nothing was written.` }] : [])]); }

  const ids = new Set();
  store.atomic(() => {
    for (const a of acts) store.addHappeningAct(env, project, a, env.type === 'owner' && a.name !== undefined ? 'P' : 'D');
    const person = labelled(saidOf(store, project));
    for (const { g, got } of looks) {
      ids.add(g.h.id); const here = about(g); const held = {}; const all = g.h.clips.map((c) => c.asset); for (const a of all) { const h = holdNow(store, items.get(a), a); if (h) held[a] = h; }
      const keep = (v, k) => (v[k] === null || (Array.isArray(v[k]) && !v[k].length) ? {} : { [k]: Array.isArray(v[k]) ? v[k] : k === 'what' || k === 'title' ? tieDescribed(keyed(v[k]), here) : keyed(v[k]) });
      for (const row of g.rows) {
        const r = got.get(row.n); if (!r || r.unseen) continue; const raw = tieDescribed(keyed(r.what), here); const who = keysIn(raw);
        row.clips.forEach((c, i) => {
          const x = items.get(c.asset); const dur = x?.dur ?? c.s ?? 0; const hold = holdNow(store, x, c.asset); const free = Array.isArray(hold) ? subtractSpanList([[0, dur]], hold) : [[0, dur]]; const at = r.at_s !== null && row.clips.length === 1 ? Math.min(r.at_s, dur) : null;
          const [from, to] = free.find(([a, b]) => at !== null && at >= a && at <= b) ?? [...free].sort((a, b) => b[1] - b[0] - (a[1] - a[0]))[0] ?? [0, 0]; const old = store.db.prepare("SELECT id FROM range_facts WHERE project = ? AND asset = ? AND author = ? AND actor_type = ? AND kind = 'shot_description' AND superseded_by IS NULL AND json_extract(value, '$.happening') IS NOT NULL ORDER BY event DESC LIMIT 1").get(project, c.asset, env.actor, env.type);
          store.addRangeFact(env, project, { asset: c.asset, from_s: from, to_s: to, kind: 'shot_description', label: cutAt(withPeople(raw, person), 200), value: { happening: g.h.id, raw, ...(at === null ? {} : { at_s: at }), ...(r.how ? { how: r.how } : {}), ...(r.words.length ? { words: r.words } : {}), ...(r.wrong ? { wrong: r.wrong } : {}), ...(who.length ? { who } : {}), ...(i ? { as: row.clips[0].asset } : {}) }, ...(old ? { supersedes: old.id } : {}) });
        });
      }
      store.addHappeningAct(env, project, { act: 'look', happening: g.h.id, clips: all, ...(Object.keys(held).length ? { held } : {}), ...(g.said ? Object.assign({}, ...['title', 'what', 'feels', 'good_for', 'comes_back', 'place'].map((k) => keep(g.said, k))) : {}) });
    }
    for (const x of rearrange) for (const id of arrange(x)) ids.add(id);
  });
  function arrange({ s, ...x }) {
    if (s.act === 'back') { store.addHappeningAct(env, project, { act: 'take_back', happening: x.h.id, event: x.last.event }); return [x.h.id]; }
    if (s.act === 'back_line') { for (const c of x.facts) store.checkRangeFact(env, project, { fact: c.fact, checked: 'rejected', note: 'taken back' }); return []; }
    const now = groupsOf(store, project); const whole = (id) => now.groups.find((g) => g.id === named(now.state, id));
    if (s.act === 'join') { const p = joinOf(x.hs.map((h) => whole(h.id))); store.addHappeningAct(env, project, p); return [p.happening]; }
    const g = whole(x.g.h.id); const chosen = new Set(x.rows.flatMap((r) => r.clips.map((c) => c.asset))); const [a, b] = [g.clips.findIndex((c) => chosen.has(c.id)), g.clips.findLastIndex((c) => chosen.has(c.id))];
    // What is held back between them goes with them: whoever cannot see it is not told, and it is not left behind alone.
    const go = g.clips.filter((c, i) => chosen.has(c.id) || (i > a && i < b && !x.g.clips.some((y) => y.asset === c.id)) || (s.act === 'part' && s.to === null && i > a)); const stay = g.clips.filter((c) => !go.includes(c));
    if (s.act === 'part') { const p = partOf(project, g, stay, go, now); store.addHappeningAct(env, project, p); return [g.id, p.to]; }
    const to = whole(x.into.id); store.addHappeningAct(env, project, moveOf(g, go, to)); return [g.id, to.id];
  }
  doneLooking(store, project, looks.map((l) => l.g.h.id));
  const renamed = Object.fromEntries([...people].map(([k, v]) => [k, v.toUpperCase()]));
  const said = [looks.length ? `${looks.length} happening${looks.length === 1 ? '' : 's'} and ${clips} clip${clips === 1 ? '' : 's'} are written down` : null, rearrange.length ? `${rearrange.length} change${rearrange.length === 1 ? '' : 's'} to what is there ${rearrange.length === 1 ? 'is' : 'are'} made` : null, Object.keys(renamed).length ? `from now on ${Object.entries(renamed).map(([k, v]) => `${k} is ${v}`).join(', ')}` : null].filter(Boolean).join('; ') || 'It is written down';
  const perhaps = doubts.map(([k, p]) => ` ${k} may be ${p.key.toUpperCase()}, ${p.looks}: if they are one, write ${k} = ${p.key.toUpperCase()}.`).join('');
  const againLine = stale.length ? ` ${stale.map((x) => `${x.id}${x.g.code ? `.${x.g.code}` : ''}`).join(', ')} changed since ${stale.length === 1 ? 'its sheet was' : 'their sheets were'} made and ${stale.length === 1 ? 'was' : 'were'} not written: ask again only for ${stale.length === 1 ? 'that one' : 'those'}.` : '';
  const nameOf = ({ g }) => `${g.letter} (${g.h?.id ?? g.id}${g.code ? `.${g.code}` : ''})`; const amissLine = amiss.length ? ` Not written, send ${amiss.length === 1 ? 'it' : 'them'} again with this put right: ${amiss.map((x) => `${nameOf(x)}: ${x.list.sort((a, b) => a.line - b.line).slice(0, MOST_DOUBTS).map((f) => `line ${f.line} ${f.what}`).join(' ')}${x.list.length > MOST_DOUBTS ? ` And ${x.list.length - MOST_DOUBTS} more.` : ''}`).join(' ')}` : '';
  return { wrote: { happenings: looks.length, clips }, ids: [...ids], ...(amiss.length ? { put_right: amiss.map((x) => ({ id: x.g.h?.id ?? x.g.id, lines: x.list.map((f) => ({ line: f.line, fix: f.what })) })) } : {}), ...(Object.keys(renamed).length ? { people: renamed } : {}), ...(stale.length ? { again: stale.map((x) => x.id), skipped: stale.map((x) => ({ id: x.id, code: x.g.code, line: x.g.line, reason: x.reason })) } : {}), line: `${said[0].toUpperCase()}${said.slice(1)}.${perhaps}${againLine}${amissLine}` };
}
const plain = (t) => t.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').replace(/^(the|a|an) /, '').trim();
const spans = (l) => { const out = []; for (const n of l) { const last = out.at(-1); if (last && n === last[1] + 1) last[1] = n; else out.push([n, n]); } return out.map(([a, b]) => (a === b ? a : `${a} to ${b}`)).join(', '); };

const names = (l) => l.map((c) => c.id);
// What is kept of clips that are put together or apart. Of two that are joined, the one whose first clip came into cut0 first keeps its name.
export function joinOf(groups) {
  const all = [...new Set(groups)]; const came = (g) => Math.min(...g.clips.map((c) => c.came)); const [into, ...from] = all.sort((a, b) => came(a) - came(b));
  return { act: 'join', happening: into.id, from: from.map((g) => g.id), clips: all.flatMap((g) => names(g.clips)) };
}
export function partOf(project, g, stay, go, now) {
  const taken = new Set([...now.groups.map((x) => x.id), ...now.state.now.keys()]); const to = [...go].sort((a, b) => a.came - b.came || (a.first < b.first ? -1 : 1)).map((c) => idFrom(project, c.first)).find((id) => !taken.has(id)) ?? `hp${crypto.randomBytes(5).toString('hex')}`;
  return { act: 'part', happening: g.id, stay: names(stay), to, clips: names(go) };
}
export const moveOf = (g, go, to) => ({ act: 'move', happening: g.id, left: names(g.clips.filter((c) => !go.includes(c))), to: to.id, with: names(to.clips), clips: names(go) });
