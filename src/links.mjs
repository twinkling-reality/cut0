// The address of what an agent made, for the person it works for: one form for a version, a comparison
// of versions, a question (#/see/b12, #/see/b3-b4-b5, #/see/d7, #/see/p9), the page that turns cut0 on
// for a folder (#/see/s4, setup/offers.mjs), and any of them together.
// It holds cut0's own ids alone: no path, no name, no key, and it signs nobody in. The board reads here
// what the ids are now (GET /api/board/link): the film they are in, which of them are gone, what has
// come since, and the one line that says so.
import { Refusal } from './refusal.mjs';
import { clock, listed, plural } from './agent-loop/words.mjs';
import { isBack } from './graph/withdraw.mjs';
import { versionShotsOf } from './version-shots.mjs';

// The most things one address names; it fits a line of a chat whole.
export const MOST_LINKED = 12;
const ANY = /(?<![A-Za-z0-9])[bdps]\d{1,12}(?![A-Za-z0-9])/g;
const KIND = { b: 'version', d: 'question', p: 'post', s: 'setup' };
// How far a question asked again and again is followed to its newest.
const MOST_AGAIN = 100;

// The ids in an address or in words, each once, in their order.
export const idsOf = (text) => [...new Set(String(text ?? '').match(ANY) ?? [])].slice(0, MOST_LINKED);
// Where an address opens: a page of cut0 in a browser, by its origin, or the Mac app, where it is there (app-here.mjs).
// The app takes the same places in a form of its own (mac/App.swift): cut0://see/b12-b13, cut0://p/p9, cut0://x/x4,
// and cut0://at/<film>/<page>/<place> for a page. Each only shows something, and changes nothing.
export const APP = 'cut0:';
const hash = (origin, at) => (origin === APP ? `cut0://${at}` : `${origin}/#/${at}`);
export const linkTo = (origin, ids) => hash(origin, `see/${ids.slice(0, MOST_LINKED).join('-')}`);
export const postAt = (origin, id) => hash(origin, `p/${id}`);
export const fileAt = (origin, id) => hash(origin, `x/${id}`);
// A film as the person watches it, a page of it (`view`), and a place on that page (`at`), by their names in the address.
export const placeAt = (origin, project, view = null, at = null) => {
  const parts = [project, ...(view ? [view, ...(at ? [at] : [])] : [])];
  if (origin === APP) return `cut0://at/${parts.map(encodeURIComponent).join('/')}`;
  return `${origin}/?${new URLSearchParams({ project, ...(view ? { view, ...(at ? { at } : {}) } : {}) })}`;
};
export const filmAt = (origin, project) => placeAt(origin, project);
// Settings at the switches that only the owner turns, for an agent that asks for one: it opens them and turns none.
export const permissionsAt = (origin, project) => placeAt(origin, project, 'settings', 'permissions');
// The line that gives them a cut of it: the same from `cut0 kit send`, which makes the cut, and as the turn of the
// chat that made it ends.
export const readyWhere = (origin) => (origin === APP ? ' in the cut0 app' : '');
export const cutLine = (origin, project, name) => `${name} is ready to watch${readyWhere(origin)}: ${filmAt(origin, project)}`;

// What cut0 says to an agent names a place in Settings in words ("in cut0: Settings, Permissions, ..."). With the
// app there the address that opens it goes before them, so that no chat has to make one up. text: an answer
// as it goes out, JSON or lines: the address holds nothing that either writes otherwise.
const PLACES = { Permissions: 'permissions', Folders: 'folders', 'This Mac': 'this-mac', Chats: 'chats' };
const NAMED = new RegExp(`(?<=cut0[:,] |cut0 \\(|\\bin |this Mac: |where\\\\?":\\\\?")Settings, (${Object.keys(PLACES).join('|')})\\b`, 'g');
export const withPlaces = (text, origin, project) => (origin === APP && project && text.includes('Settings, ')
  ? text.replace(NAMED, (words, page) => `${placeAt(APP, project, 'settings', PLACES[page])}, or ${words}`) : text);

// setup(id): a setup question as it stands, or null.
export function createLinks({ store, setup = () => null, now = () => Date.now() }) {
  const db = store.db;
  const q = {
    version: db.prepare('SELECT id, event, time, project, scene FROM branches WHERE id = ?'),
    ofPart: db.prepare('SELECT id, event, time FROM branches WHERE project = ? AND scene = ? ORDER BY event DESC LIMIT 200'),
    question: db.prepare('SELECT id, time, project, scene, superseded_by FROM decisions WHERE id = ?'),
    scene: db.prepare('SELECT name FROM scenes WHERE project = ? AND id = ?'),
  };
  const placeOf = (project, scene) => (scene ? q.scene.get(project, scene)?.name ?? null : null);
  // Something to look at: built, and not replaced by its own maker.
  const stands = (b) => !!b && !['building', 'not built', 'superseded'].includes(b.state);

  // A version with its own time: when its file was saved, for one followed from a folder, in whatever order cut0 read them.
  const timed = (b) => ({ ...b, time: versionShotsOf(store).timeOf(b.id) ?? b.time });
  const later = (a, b) => (a.time === b.time ? a.event > b.event : a.time > b.time);
  // The newest version of a part made after one of it, or null.
  function newest(project, scene, than) {
    for (const { id } of q.ofPart.all(project, scene).map(timed).filter((b) => later(b, than)).sort((a, b) => (later(a, b) ? -1 : 1))) {
      const b = store.getBranch(id);
      if (stands(b)) return timed(b);
    }
    return null;
  }

  // One id as it is now: { id, kind, project, scene, event, time, again }, or null when cut0 holds no such
  // thing. again: the id the link named, when the question was asked again since and this is the newest.
  function thing(id) {
    const kind = KIND[id[0]];
    if (kind === 'version') { const b = q.version.get(id); return b ? { ...timed(b), kind } : null; }
    if (kind === 'setup') { const o = setup(id); return o ? { id, kind, project: o.project, scene: null, event: 0, time: o.time, state: o.state, ...(o.alone ? { alone: true } : {}) } : null; }
    let at = null;
    let next = id;
    for (let i = 0; next && i < MOST_AGAIN; i++) {
      const x = kind === 'question' ? q.question.get(next) : store.getPost(next);
      if (!x) break;
      at = x;
      next = x.superseded_by ?? null;
    }
    const back = isBack(kind === 'question' && at ? store.getDecision(at.id) : at);
    return at ? { id: at.id, kind, project: at.project, scene: at.scene ?? null, time: at.time, ...(back ? { back } : {}), ...(at.id === id ? {} : { again: id }), ...(kind === 'question' ? answered(at.id) : {}) } : null;
  }
  // The answer a question has had on the board, which no longer waits.
  function answered(id) {
    const d = store.getDecision(id);
    const r = d?.ruling && d.status !== 'relayed' ? store.getPrecedent(d.ruling) : null;
    return r ? { question: d.question, answer: { label: r.pick?.label ?? r.text ?? null, time: r.time } } : {};
  }

  const WORDS = { version: 'version', question: 'question', post: 'post', setup: 'question' };
  const named = (ids) => { const kinds = new Set(ids.map((id) => KIND[id[0]])); return kinds.size === 1 ? WORDS[[...kinds][0]] : 'thing'; };
  function lineOf({ ids, gone, elsewhere, things, newer }) {
    if (!ids.length) return 'That address names nothing cut0 knows. This is the film as it is now.';
    if (!things.length) return `${ids.length === 1 ? `That ${named(ids)} is` : `Those ${named(ids)}s are`} not in cut0 any more. This is the film as it is now.`;
    const out = [];
    if (gone.length) out.push(`${gone.length} of the ${plural(ids.length, named(ids))} ${gone.length === 1 ? 'is' : 'are'} not in cut0 any more.`);
    if (elsewhere) out.push(`${elsewhere} of the ${plural(ids.length, named(ids))} ${elsewhere === 1 ? 'is' : 'are'} in another film.`);
    const back = things.filter((x) => x.back).length;
    if (back) out.push(back === 1 ? 'The agent took that question back: nobody needs to answer it.' : `The agent took ${back} of those questions back: nobody needs to answer them.`);
    if (things.some((x) => x.again)) out.push('A newer one has come since: this is it.');
    if (newer.length) out.push(`${newer.length === 1 ? 'A newer version has' : 'Newer versions have'} come since: ${listed(newer.map((x) => `${x.label}, ${clock(x.time, now())}`))}.`);
    return out.join(' ') || null;
  }

  // What an address names, as it is now. Never a refusal for an id cut0 does not hold: the page opens
  // the film all the same and says so.
  function see(text) {
    const ids = idsOf(text);
    const found = ids.map((id) => ({ id, x: thing(id) }));
    const gone = found.filter((f) => !f.x).map((f) => f.id);
    const project = found.find((f) => f.x)?.x.project ?? null;
    const here = new Map();
    for (const { x } of found) if (x && x.project === project && !here.has(x.id)) here.set(x.id, x);
    const things = [...here.values()];
    const elsewhere = found.filter((f) => f.x && f.x.project !== project).length;
    // One a part: what is newest there, when the link names an older one.
    const last = new Map();
    for (const x of things) if (x.kind === 'version' && !(last.has(x.scene) && later(last.get(x.scene), x))) last.set(x.scene, x);
    const newer = [...last].map(([scene, x]) => newest(project, scene, x)).filter(Boolean)
      .map((b) => ({ id: b.id, scene: b.scene, label: b.label, time: b.time }));
    return {
      project, things: things.map(({ event: _e, project: _p, ...x }) => ({ ...x, place: placeOf(project, x.scene) })), gone, newer,
      line: lineOf({ ids, gone, elsewhere, things, newer }),
    };
  }

  return {
    see,
    route(p, params) {
      if (p !== '/api/board/link') return undefined;
      for (const k of params.keys()) if (k !== 'to') throw new Refusal({ field: k, fix: 'the link read takes to only: the ids of an address, as b3-b4-b5.' });
      return see(params.get('to'));
    },
  };
}
