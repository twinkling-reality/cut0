// The clips of Footage (footage.js): every clip cut0 holds and what its analysis found in each.
//
//   left     CLIPS (all of them, in the film, not used, the best unused, and those of one he came from), SAID,
//            SOUND, TAKEN and FOLDERS: ways to narrow, one of each at a time and together
//   middle   the clips as pictures, drawn only where they are in view; or those a sentence found (found.js), each
//            its frame at the second it was found at, under one line on how many there are
//   right    the one in hand large at its own shape, why it was found in one line, its moments as one row of small
//            pictures, then what was found in it as label and value rows
//
// Reads, all from this daemon only: /api/board/media (every clip in a short row, then what is shown of those in
// view), /api/board/asset/<id>/record (what the right half shows of one clip), /api/board/footage and
// /api/board/search (what a sentence finds), /api/board/ledger, /api/board/speech-meta, /api/board/stills
// (pictures), and those of ask-moment.js. Acts: asset_label, hold and release. What is typed goes nowhere but this
// daemon; an ask about what was found goes through the panel of the one button (one-place.js).
import { h, fill, sawBy } from './view.js';
import { GAP, layoutOf } from './page.js';
import { fadeHead } from './fade.js';
import { playSign } from './icons.js';
import { numberOf } from './version-words.js';
import { MOVE, calmNow } from './motion.js';
import { setPicture } from './picture.js';
import { linesIn } from './grid.js';
import { clipsById } from './clips.js';
import { calledOf, nameIn, nameOf, withoutEnding } from './clip-name.js';
import { plainLabels, spaced as words, whoIs } from './label-words.js';
import { onClip } from './on-clip.js';
import { picturesIn, waiting } from './waiting.js';
import { lastWins } from './answered.js';
import { CLOSE, FEW, foundAt, foundBy, headOf, pictureAt, withoutOf } from './found.js';
import { momentAsk } from './ask-moment.js';
import { createLinkRows, linkRows } from './link-rows.js';
import { answerBox } from './clip-answers.js';
import { clockBox, readClockLine, sayClock } from './clip-clock.js';
import { askQuestions, countWords, sayAnswer } from './clip-questions-read.js';
import { refusalLine } from './kept.js';

const STILLS_ASKED = 24;
// The boxes that show stills, in the order their stills are asked for: the large picture, the clips
// or the results in view, the chosen clip's moments.
const BOXES = ['large', 'list', 'moments'];
const PAGE = 100;
// Of the days more than so many rest folded.
const DAYS = 6;
// The screen's own words for two measures the daemon gives as numbers: the median frame change
// (motion.summary) under HELD_BELOW reads as held, else moving; integrated loudness (LUFS) under
// QUIET_BELOW reads as quiet, over LOUD_ABOVE as loud. The daemon gives no such cut of its own.
const HELD_BELOW = 2;
const QUIET_BELOW = -32;
const LOUD_ABOVE = -18;

let L = null;

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const time = (t) => { const s = Math.max(0, Math.round(Number(t) || 0)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const dayName = (d) => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(d ?? '')); return m ? `${Number(m[3])} ${MONTHS[Number(m[2]) - 1]} ${m[1]}` : null; };

// A clip's shape, width over height, from the media read; 16 by 9 when it is not given.
const shapeOf = (c) => (c?.width > 0 && c?.height > 0 ? c.width / c.height : 16 / 9);
// Its number in this film (src/clip-numbers.mjs), as a chat names it too.
const numberSaid = (c) => `#${c.number}`;
// Before a clip's words, unless they begin with it: a file can carry its number in its name.
const begins = (t, n) => new RegExp(`^${n}(?!\\d)`).test(t ?? '');
const numbered = (c, t) => (!c.number || (begins(t, c.number) && begins(c.file_name, c.number)) ? t : `${numberSaid(c)} \u00b7 ${t}`);
const usedOf = (c) => !!c?.used;
const has = (c, name) => !!c.has?.includes(name);

// `film` gives the main screen's film (for the parts' names), `goPart` chooses a part there; `onHeld` is called
// once he has held back or let go the last of a few.
export function clipsRoom(page, { api, project, film = () => null, runs = () => [], goPart = () => {}, see = () => {}, nameOf = () => null, ask = () => {}, questions = () => {}, onHeld = () => {} }) {
  const me = L = {
    page, api, project, film, goPart, onHeld, askPanel: ask, questions, asks: 0, answering: null,
    clips: [], holds: lastWins(), before: new Map(), byId: new Map(), needs: new Map(), told: false, said: '',
    narrow: {}, rowAt: new Map(), sound: null, best: null, delivery: null,
    happenings: null, hpTimer: 0, hpExpire: 0, hpBusy: false, hpAgain: false,
    list: [], chosen: 0, results: null, rchosen: 0,
    others: new Map(), records: new Map(), moment: 0, renaming: null, posters: new Map(),
    stills: new Map(), shows: new Map(BOXES.map((b) => [b, new Map()])), waits: new Set(), came: 0, go: 0, asking: false, imgs: new Map(),
    play: null, cells: new Map(), rows: new Map(),
  };
  me.ask = momentAsk({ page, api, project, film, runs, nameOf, moment: momentInHand, see: (thing) => { page.close(); queueMicrotask(() => see(thing)); } });
  me.links = createLinkRows({ api, project, changed: () => { if (L === me) drawSoon(); } });
  build();
  me.wait = waiting(me.el, waitPlaces);
  return {
    el: me.el, read: read(me), shows: false, sections, chosen: () => [...L.rowAt].filter(([, r]) => r.on).map(([k]) => k),
    take(key, press) { dropResults(); if (press) pick(key); }, show: dropResults,
    draw, commands, command, key: onKey, back, count, status: lookStatus, marks: knownMarks, said: () => L.said, again: () => (L.unread ? () => read(me) : null), hand: () => chosenClip()?.id,
    typing: (ev) => (ev ? ev.target instanceof HTMLInputElement && /lib-(rename|answer-field)/.test(ev.target.className) : !!(L.renaming || L.answering)),
    looking: () => !!L.results, look: runSearch,
    // The clips of one person, thing or place: { key, text, ids }.
    narrowTo(who) { L.narrow = { who: { ...who, ids: new Set(who.ids) } }; refilter(); L.parts.grid.scrollTop = 0; },
    // The log moved on: an agent may have answered or written scene descriptions.
    // The times of clips were moved: the list and its days are read again.
    moved() { clearTimeout(me.moving); me.moving = setTimeout(() => { if (L === me) { me.records.clear(); read(me); } }, 600); },
    changed() { L.ask.changed(); me.links.forget(); readHappeningsSoon(me); },
    // The main screen read the film again.
    reread() { if (L.ask.any()) page.drawSoon(); },
    // What the panel of the one button (one-place.js) asks about here: the moment found that is in hand.
    about: () => (L.results ? L.ask.about() : null),
    leave() { stopPlay(); dropResults(); L.renaming = null; L.answering = null; clearTimeout(again); again = 0; clearTimeout(me.hpTimer); me.hpTimer = 0; clearTimeout(me.hpExpire); me.hpExpire = 0; for (const box of L.shows.values()) box.clear(); },
    end() { clearTimeout(again); again = 0; clearTimeout(me.settling); clearTimeout(me.hpTimer); me.hpTimer = 0; clearTimeout(me.hpExpire); me.hpExpire = 0; stopPlay(); me.ask.end(); me.links.end(); me.wait.done(); L = null; },
  };
}
async function read(me) {
  // How far the scenes are looked through comes beside the clips: they never wait for it.
  readHappenings(me);
  try {
    const clips = await readClips(me);
    if (L !== me) return;
    me.clips = clips;
    if (me.unread) Object.assign(me, { unread: false, said: '' });
    // Another file of a clip is found by its own id and shown as the clip.
    me.byId = new Map(clips.flatMap((c) => c.files.map((id) => [id, c])));
    refilter();
    // The first clips drawn are drawn whole.
    me.lay ??= placesOf(innerWidth, innerHeight);
    for (const i of [...rowsInView(gridRows().rows, 0, innerHeight).clips, me.chosen]) needs(me.list[i]);
    await tell(me);
    if (L !== me) return;
  } catch (e) {
    if (L !== me) return;
    me.said = `The clips could not be read. ${e?.line ?? ''}`.trim();
    me.unread = true;
  }
  me.wait.done();
  me.page.draw();
  await readGroups(me, me.page.draw, 2000);
}

// ---------- scene look-through status ----------

const sceneWord = (n) => (n === 1 ? 'scene' : 'scenes');
const lookedBy = (by) => by === 'agent' || by === 'person';
const isSceneLooked = (h) => lookedBy(h?.by?.what);
const clipLookOf = (c) => (!L?.happenings || !c ? null : c.files.map((f) => L.happenings.byClip.get(f)).find(Boolean) ?? null);
function writtenMarkEl(by) {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 12 12');
  svg.setAttribute('aria-hidden', 'true');
  const shape = document.createElementNS(ns, 'polyline');
  shape.setAttribute('points', '2.5,6.2 5,8.6 9.5,3.5');
  svg.append(shape);
  return h('span', { class: 'lib-written-mark', 'data-by': by, 'aria-hidden': 'true' }, svg);
}
function readHappeningsSoon(me) {
  if (L !== me) return;
  clearTimeout(me.hpTimer);
  // A long read is asked for less often, so that a page left open never keeps cut0 at it.
  me.hpTimer = setTimeout(() => readHappenings(me), Math.min(2000, Math.max(200, 4 * (me.hpTook ?? 0))));
}
async function readHappenings(me) {
  if (L !== me) return;
  if (me.hpBusy) { me.hpAgain = true; return; }
  readAsks(me);
  me.hpBusy = true;
  const began = performance.now();
  try {
    const r = await me.api.read(`/api/board/story/happenings?${new URLSearchParams({ project: me.project })}`).catch(() => null);
    if (L !== me || !Array.isArray(r?.happenings)) return;
    const list = r.happenings;
    const byClip = new Map();
    const leftIds = new Set();
    const lookingIds = new Set();
    let looked = 0;
    let looking = 0;
    let nextExpire = null;
    for (const hp of list) {
      const done = isSceneLooked(hp);
      if (done) looked += 1;
      const active = !done && !!hp.working;
      if (active) {
        looking += 1;
        const until = Date.parse(hp.working.until ?? '');
        if (Number.isFinite(until) && (nextExpire === null || until < nextExpire)) nextExpire = until;
      }
      for (const c of hp.clips ?? []) {
        byClip.set(c.asset, { what: c.what ?? null, by: c.by ?? null, model: c.model ?? null, how: c.how ?? null, wrong: c.wrong ?? null, working: active ? hp.working : null, happeningId: hp.id, looked: done });
        if (!done || !c.what || !lookedBy(c.by)) leftIds.add(c.asset);
        if (active) lookingIds.add(c.asset);
      }
    }
    const total = Number.isInteger(r.total) ? r.total : list.length;
    looked = Number.isInteger(r.looked) ? r.looked : looked;
    looking = Number.isInteger(r.looking) ? r.looking : looking;
    me.happenings = { list, looked, total, looking, byClip, leftIds, lookingIds, nextExpire };
    // How well the clips are known goes on as an agent looks or cut0 listens, and the marks of the one in hand with it.
    const known = JSON.stringify(r.known ?? null); if (me.known && me.known.mark !== known) { const c = chosenClip(); if (c && me.records.get(c.id)) readRecord(c); }
    me.known = { mark: known, ...(r.known ?? {}) };
    if (me.narrow.looked) {
      if (looked >= total || !leftIds.size) delete me.narrow.looked;
      else me.narrow.looked.ids = leftIds;
      refilter();
    }
    clearTimeout(me.hpExpire);
    me.hpExpire = 0;
    if (lookingIds.size && nextExpire !== null) {
      me.hpExpire = setTimeout(() => { if (L === me) readHappenings(me); }, Math.min(30000, Math.max(500, nextExpire - Date.now() + 250)));
    }
    drawSoon();
  } finally {
    me.hpBusy = false;
    me.hpTook = performance.now() - began;
    if (me.hpAgain && L === me) { me.hpAgain = false; readHappeningsSoon(me); }
  }
}
function toggleLeft() {
  if (!L?.happenings) return;
  stopPlay();
  dropResults();
  if (L.narrow.looked) delete L.narrow.looked;
  else if (L.happenings.leftIds.size) L.narrow.looked = { key: 'left', text: 'Not Described', ids: L.happenings.leftIds };
  refilter();
  L.parts.grid.scrollTop = 0;
  L.page.draw();
}
// How many questions about clips are put to him now, and the way to them (clip-questions.js).
async function readAsks(me) {
  const r = await askQuestions(me.api, me.project).catch(() => null);
  if (L !== me || !r || r.questions.length === me.asks) return;
  me.asks = r.questions.length;
  drawSoon();
}
function lookStatus() {
  const looked = lookedStatus();
  if (!L?.asks) return looked;
  return h('span', { class: 'lib-status' }, h('button', { type: 'button', class: 'lib-looked lib-asks', onmousedown: (ev) => ev.preventDefault(), onclick: () => L.questions(), text: countWords(L.asks) }), looked);
}
function lookedStatus() {
  const hp = L?.happenings;
  if (!hp || !hp.total) return null;
  const { looked, total, looking } = hp;
  if (looked >= total) {
    return h('span', { class: 'lib-looked done', 'data-looked': String(looked), 'data-total': String(total), text: `All ${total} ${sceneWord(total)} described` });
  }
  const leftOn = !!L.narrow.looked;
  const pct = Math.max(0, Math.min(100, (looked / total) * 100));
  const workPct = Math.max(0, Math.min(100 - pct, (looking / total) * 100));
  return h('button', { type: 'button', class: `lib-looked${leftOn ? ' on' : ''}`, 'aria-pressed': String(leftOn), 'data-looked': String(looked), 'data-total': String(total), onmousedown: (ev) => ev.preventDefault(), onclick: toggleLeft },
    h('span', { class: 'lib-looked-text', text: `${looked} of ${total} ${sceneWord(total)} described` }),
    h('span', { class: 'lib-looked-bar', 'aria-hidden': 'true' },
      h('i', { class: 'lib-looked-fill', style: { width: `${pct}%` } }),
      workPct > 0 ? h('i', { class: 'lib-looked-work', style: { left: `${pct}%`, width: `${workPct}%` } }) : null));
}

// How well the clips are known, as four counts that say different things and are never one (src/known.mjs): that they were described from
// stills says neither that anybody saw them move nor that the words in them are right, and that a line is heard clearly does not say so either.
function knownMarks() {
  const k = L?.known; if (!k?.clips) return null;
  const videos = k.clips - (k.photos ?? 0); const of = (n, all) => `${num(n)} of ${num(all)}`;
  const words = k.talk ? (k.words_not_measured === k.talk ? 'Not Measured' : `${of(k.heard_clearly, k.lines)} Lines`) : k.not_listened ? 'Not Known Yet' : 'No Speech';
  const rows = [['stills', 'Seen in Stills', of(k.seen_in_stills, k.clips)], ...(videos ? [['motion', 'Seen in Motion', of(k.seen_in_motion, videos)], ...(k.watched_by_agent ? [['watched', 'Watched by Agent', of(k.watched_by_agent, k.clips)]] : []), ['words', 'Heard Clearly', words]] : []), ['person', 'Confirmed by You', of(k.confirmed_by_person, k.clips)], ...(k.not_listened ? [['left', 'Not Listened To', of(k.not_listened, videos)]] : [])];
  return h('ul', { class: 'lib-known', role: 'list', 'aria-label': 'Footage Known' }, ...rows.map(([id, name, value]) => h('li', { 'data-mark': id }, `${name} `, h('b', { text: value }))));
}
const num = (n) => n.toLocaleString('en-US');
// The same of the clip in hand, each as it stands.
const MOTION_SAID = { seen: 'Seen in Motion', partly: 'Partly Seen in Motion', nothing_measured: 'No Motion Measured', not_looked: 'Not Seen in Motion' };
const WORDS_SAID = { clear: 'Heard Clearly', unsure: 'Words Unsure', not_measured: 'Words Not Measured', nobody: 'No Speech', no_words: 'Voice Without Words', not_listened: 'Speech Not Read', not_readable: 'Speech Not Readable' };
const ownMarks = (k) => k && !k.sound && [k.stills ? 'Seen in Stills' : 'Not Seen in Stills', MOTION_SAID[k.motion], k.watched_by_agent && 'Watched by Agent', WORDS_SAID[k.words], k.person ? 'Confirmed by You' : 'Not Confirmed'].filter(Boolean).map((t) => t.replaceAll(' ', '\u00a0')).join(' \u00b7 ');

// Every clip in a short row, page after page.
async function readClips(me) {
  const other = new Map();
  const index = (offset) => me.api.read(`/api/board/media?${new URLSearchParams({ project: me.project, kind: 'video', index: '1', offset: String(offset) })}`);
  const first = await index(0);
  let clips = clipsIn(first, other);
  while (L === me && clips.length < (first?.matching ?? 0)) {
    const next = clipsIn(await index(clips.length), other);
    if (!next.length) break;
    clips = clips.concat(next);
  }
  return clips;
}

// What the groups at the left are made of; `came` after each that has come.
async function readGroups(me, came, rest) {
  const { project, api } = me;
  // The best unused moments (ledger.mjs, view unused: scored 4 or 5, in no version), each clip at its
  // first and strongest one; the lines said to the camera and in
  // the background (speech-meta.mjs, timings only). A read refused or missing leaves its group out.
  const [best, spoken] = await Promise.all([
    api.read(`/api/board/ledger?${new URLSearchParams({ project, view: 'unused', limit: '500', fields: 'asset,peak_s' })}`).catch(() => null),
    api.read(`/api/board/speech-meta?${new URLSearchParams({ project, clips: '1' })}`).catch(() => null),
  ]);
  if (L !== me) return;
  if (Array.isArray(best?.unused_moments)) {
    me.best = new Map();
    for (const m of best.unused_moments) if (typeof m?.asset === 'string' && Number.isFinite(Number(m.peak_s)) && !me.best.has(m.asset)) me.best.set(m.asset, Number(m.peak_s));
  }
  // Both rows only when the read answers and names at least one clip between them.
  const { to_camera: camera = [], background = [] } = spoken?.clips ?? {};
  // And whose words were not read yet, or could not be: to have none is then not to be silent.
  me.words = spoken?.words ? { unread: new Set(spoken.words.not_read), failed: new Set(spoken.words.failed) } : null;
  me.delivery = camera.length + background.length ? { camera: new Set(camera), background: new Set(background) } : null;
  came();
  // Music heard: one search, once the first pictures have had their turn.
  await new Promise((r) => setTimeout(r, rest));
  if (L !== me) return;
  const music = await searchIds('music', 'sound').catch(() => null);
  if (L !== me) return;
  me.sound = music;
  came();
}

// A clip held back is in no group by what is in it, and is there again when it is let go: once he has held or let
// go the last of a few, the groups are read again. The clips stand as they are until he narrows again, so that the
// one in hand stays in hand.
const SETTLED = 300;
function regroup(me) {
  clearTimeout(me.settling);
  me.settling = setTimeout(async () => {
    const turn = (me.turn = (me.turn ?? 0) + 1);
    const still = () => L === me && me.turn === turn && !me.before.size;
    const clips = await readClips(me).catch(() => []);
    if (!still()) return;
    for (const c of clips) if (me.byId.has(c.id)) Object.assign(me.byId.get(c.id), { has: c.has, used: c.used });
    drawSoon();
    me.onHeld();
    await readGroups(me, () => { if (still()) drawSoon(); }, 0);
    if (!still()) return;
    sections();
    for (const r of L.rowAt.values()) if (r.on && r.pick) L.narrow[r.of] = r.pick();
    drawSoon();
  }, SETTLED);
}

// The clips of a read of short rows: each with its shape and its day, what was found in it, and
// whether the film uses it and whether it has a name better than its file's.
// files: each clip's other files are put in it, by the id of the one that is shown.
function clipsIn(r, files) {
  for (const [id, more] of Object.entries(r?.copies ?? {})) files.set(id, more);
  const names = Array.isArray(r?.bits) ? r.bits : [];
  const sets = new Map();
  const setOf = (bits) => { if (!sets.has(bits)) sets.set(bits, names.filter((_, i) => (bits >> i) & 1)); return sets.get(bits); };
  return (Array.isArray(r?.clips) ? r.clips : []).map(([id, shape, day, bits, number, folders]) => {
    const found = setOf(bits);
    return { id, number: number || null, folders: (r.folder_sets?.[folders] ?? []).map((i) => r.folders[i]), files: [id, ...files.get(id) ?? []], width: r.shapes[shape]?.[0], height: r.shapes[shape]?.[1], day: r.days[day], has: found, used: found.includes('used'), labeled: found.includes('labeled'), held: found.includes('held') ? 'held' : 'open', like: found.includes('like') ? {} : null, damaged: found.includes('damaged'), told: false };
  });
}
// What is shown of a clip beyond its place in the list (its name, its length, its pictures) is asked when
// it comes into view, with some rows on each side of it, one read at a time and at most TOLD_MOST in it;
// until it is told a clip stands at its own shape, waiting for its picture.
const TOLD = 'number,label,label_source,label_short,file_name,name,url,poster,duration,day,device,film,width,height,held,like';
const TOLD_MOST = 120;
const AHEAD = 4;
const FAR = 8;
function needs(c) {
  if (!c || c.told) return false;
  L.needs.set(c.id, c);
  return true;
}
async function tell(me) {
  if (me.telling || !me.needs.size) return;
  me.telling = true;
  const batch = [...me.needs.values()].slice(0, TOLD_MOST);
  me.needs.clear();
  try {
    const known = await clipsById(me.api, me.project, batch.map((c) => c.id), TOLD);
    // A name given or taken back since is the whole of it, shorter forms too.
    for (const c of batch) {
      const was = away(c);
      Object.assign(c, { label_short: null, like: null }, known.get(c.id), { told: true }, known.has(c.id) ? { labeled: !!calledOf(known.get(c.id)) } : {});
      if (was !== away(c)) forget(me, c);
    }
  } finally { me.telling = false; }
}
// After a drawing: what it found wanting is asked, and drawn when it comes.
function tellSoon() {
  const me = L;
  if (me.telling || !me.needs.size) return;
  tell(me).then(() => { if (L === me) drawSoon(); }, () => {});
}

// Every clip a search finds, by id, page by page.
async function searchIds(q, kind) {
  const ids = new Set();
  for (let offset = 0; offset < 5000; offset += PAGE) {
    const r = await L.api.read(`/api/board/search?${new URLSearchParams({ project: L.project, q, kind, limit: String(PAGE), offset: String(offset), per: '1' })}`);
    for (const g of r?.groups ?? []) if (g.asset?.id) ids.add(g.asset.id);
    if (!r?.groups?.length || offset + PAGE >= (r.assets ?? 0)) break;
  }
  return ids;
}

// ---------- the headings: ways to narrow ----------

// Each heading's rows, each with how many clips it holds under what the others narrow to. `of` is what a row
// narrows; `pick` what it narrows to.
function sections() {
  const n = L.narrow;
  L.rowAt = new Map();
  const others = (of) => L.clips.filter((c) => keep(c, of));
  const row = (of, key, text, narrowed, count = others(of).filter((c) => within(c, narrowed)).length) => {
    const r = { of, on: n[of]?.key === key, pick: () => ({ key, text, ...narrowed }) };
    L.rowAt.set(`${of}:${key}`, r);
    return { key: `${of}:${key}`, text, count };
  };
  const heading = (key, title, rows, more = {}) => ({ key, heading: title, rows, narrowed: L.narrow[key]?.text ?? null, ...more });
  const analysed = (name) => L.clips.some((c) => has(c, name));
  const NOT_YET = 'Not Analysed Yet';
  // CLIPS: all of them; used, not used, and the best unused: the clips whose strongest moments no version uses
  // (when the ledger read answers), each then at its peak; and the one whose clips he came to see.
  L.rowAt.set('clips:all', { on: !Object.keys(n).length });
  const clips = heading('clips', 'Clips', !L.clips.length ? [] : [
    { key: 'clips:all', text: 'All', count: L.clips.length },
    ...(n.who ? [row('who', n.who.key, n.who.text, { ids: n.who.ids })] : []),
    row('film', 'used', 'In the Film', { test: usedOf }), row('film', 'unused', 'Not Used', { test: (c) => !usedOf(c) }),
    ...(L.best?.size ? [row('film', 'best', 'Best Unused', { ids: new Set(L.best.keys()) })] : []),
  ], { count: L.clips.length || null, narrowed: n.who?.text ?? n.film?.text ?? null });
  // SAID: clips with words said, and without (one held back whole is neither); those that were not listened to yet, or could not be; said to the camera, and in the
  // background (speech-meta.mjs: timings only, no words).
  const speech = (c) => has(c, 'speech.text');
  const of = (which) => (c) => !away(c) && !speech(c) && !!L.words && c.files.every((id) => L.words.unread.has(id) || L.words.failed.has(id)) && c.files.some((id) => L.words[which].has(id));
  const failed = of('failed'); const unread = (c) => of('unread')(c) && !failed(c); const silent = (c) => !away(c) && !speech(c) && !unread(c) && !failed(c);
  const unheard = L.clips.length && !analysed('speech.text') && !(L.words && L.clips.some((c) => silent(c) || failed(c))) ? NOT_YET : null;
  const said = heading('said', 'Said', unheard ? [] : [
    row('said', 'with', 'With Speech', { test: speech }), row('said', 'without', 'Without Speech', { test: silent }),
    ...(L.clips.some(unread) ? [row('said', 'unread', 'Not Read Yet', { test: unread })] : []), ...(L.clips.some(failed) ? [row('said', 'failed', 'Could not be read', { test: failed })] : []),
    ...(L.delivery ? [['camera', 'To Camera'], ['background', 'Background']].map(([key, text]) => row('said', key, text, { ids: L.delivery[key] })) : []),
  ], { empty: unheard });
  // SOUND: music heard, from the sound search. Motion and loudness are not in the media read, so they are not
  // ways to narrow.
  const none = L.clips.length && !analysed('sound.labels') ? NOT_YET : null;
  const sound = none || L.sound?.size ? [heading('sound', 'Sound', L.sound?.size ? [row('sound', 'music', 'Music', { ids: L.sound })] : [], { empty: none })] : [];
  // TAKEN: by day, in date order, for the clips whose date taken cut0 read (a clip's day in the media read is
  // otherwise the day it was copied).
  const days = new Map();
  for (const c of others('taken')) if (c.day && has(c, 'meta.taken')) days.set(c.day, (days.get(c.day) ?? 0) + 1);
  // Those that say no day stand last, so that none is missed by going through the days.
  const dated = (c) => !!c.day && has(c, 'meta.taken');
  const undated = days.size || n.taken?.key === 'none' ? others('taken').filter((c) => !dated(c)).length : 0;
  const taken = heading('taken', 'Taken', [...[...days].sort((a, b) => a[0].localeCompare(b[0])).map(([d, k]) => row('taken', d, dayName(d) ?? d, { test: (c) => c.day === d && has(c, 'meta.taken') }, k)),
    ...(undated || n.taken?.key === 'none' ? [row('taken', 'none', 'No Date', { test: (c) => !dated(c) }, undated)] : [])],
    { fold: DAYS, empty: L.clips.length && !days.size && !n.taken ? NOT_YET : null });
  // FOLDERS: where a clip came from. One that lies in several counts in each.
  const from = new Map();
  for (const c of L.clips) for (const f of c.folders) from.set(f.id, f.name);
  const inOne = (id) => (c) => c.folders.some((f) => f.id === id);
  const folders = from.size ? [heading('folders', 'Folders', [...from].sort((a, b) => a[1].localeCompare(b[1], undefined, { numeric: true })).map(([id, name]) => row('folders', id, name, { test: inOne(id) })), { fold: DAYS })] : [];
  return [clips, said, ...sound, taken, ...folders];
}
// Whether one of a clip's files is among these.
const inAny = (c, ids) => c.files.some((id) => ids.has(id));
const within = (c, v) => (v.ids ? inAny(c, v.ids) : v.test(c));
function keep(c, except = null) {
  return Object.entries(L.narrow).every(([k, v]) => k === except || within(c, v));
}
function refilter() {
  const was = L.list[L.chosen]?.id;
  L.list = L.clips.filter((c) => keep(c));
  const at = L.list.findIndex((c) => c.id === was);
  L.chosen = at >= 0 ? at : 0;
  L.moment = 0;
  L.linked = null;
}
// To the other end of a link: the clip in the grid at its second, out of what was found or narrowed to where it is not among those.
function goLink(x) {
  const c = L.byId.get(x.asset);
  if (!c) return;
  stopPlay();
  dropResults();
  if (!L.list.includes(c)) { L.narrow = {}; refilter(); }
  L.chosen = L.list.indexOf(c);
  L.linked = { clip: c, at: { in_s: x.in_s, out_s: x.out_s }, why: null };
  L.moment = null;
  L.page.chose();
  L.page.draw();
  reveal();
  L.page.draw();
}

// A row taken: narrowed to it, or to it no longer.
function pick(key) {
  const r = L.rowAt.get(key);
  if (!r) return;
  stopPlay();
  if (!r.of) L.narrow = {}; else if (r.on) delete L.narrow[r.of]; else L.narrow[r.of] = r.pick();
  L.page.keys = 'middle';
  refilter();
  L.parts.grid.scrollTop = 0;
}

// ---------- pictures ----------

// A clip's still at a time: asked of the daemon as the chapters screen asks, 24 at a time.
// In and out as numbers of seconds: the daemon refuses times written as decimal strings.
const sec3 = (t) => Math.round(Math.max(0, Number(t) || 0) * 1000) / 1000;
// Half a second from t, kept inside the clip: a moment at its very end, or with no length, still
// asks for a range the daemon reads (out after in, out at most the clip's length).
const STILL_S = 0.5;
function clipAsk(c, t) {
  const dur = Number(c?.duration);
  let a = sec3(t);
  let b = sec3(a + STILL_S);
  if (Number.isFinite(dur) && dur > 0) {
    const end = Math.floor(dur * 1000) / 1000;
    b = Math.min(b, end);
    a = Math.min(a, sec3(Math.max(0, b - STILL_S)));
  }
  return { project: L.project, recipe: 'range', of: { asset: c.id, in: a, out: b } };
}
const startOf = (c) => Math.min(1, (Number(c?.duration) || 0) / 2);
// Whether they are narrowed to the best unused clips.
const atBest = (c) => L.narrow.film?.key === 'best' && !!L.best?.has(c.id);
// Where a clip's picture is taken: at its best unused moment while that row narrows, else near its start.
const atOf = (c) => (atBest(c) ? L.best.get(c.id) : startOf(c));
// The stills are asked one call at a time, at most STILLS_ASKED in it: at once for what comes into
// view after a quiet moment, and while more keeps coming (a list scrolled, an arrow held, a search
// typed over), once nothing new has come for REST_MS. Each box keeps only what its last drawing
// shows (L.shows), so what has left the view by then is never asked for. Asked again as the film
// screen does (app.js): one the daemon is making (pending) PENDING_MS later, one it has queued or
// not begun AGAIN_MS later, one that failed FAILED_MS later, one with none (no picture, not in cut0)
// never.
const REST_MS = 120;
const PENDING_MS = 250;
const AGAIN_MS = 1000;
const FAILED_MS = 15000;
// Nothing is asked of a clip while it is being held or let go: the answer could be of before.
function stillFor(box, key, ask) { if (!L.before.has(ask.of?.asset)) L.shows.get(box).set(key, ask); }
// What is shown now without its still, each with when it is next due.
function wanted() {
  const out = new Map();
  for (const box of L.shows.values()) {
    for (const [key, ask] of box) {
      const s = L.stills.get(key);
      if (!s?.url && s?.status !== 'none' && !out.has(key)) out.set(key, { ask, next: s?.next ?? 0 });
    }
  }
  return out;
}
// What a place without its picture shows: waiting (a picture is coming) or none (there never will be).
const stillState = (key) => (L.stills.get(key)?.status === 'none' ? 'none' : 'waiting');
let again = 0;
// Called after each drawing: the next call timed for when the soonest one wanted is due.
function askSoon() {
  const now = Date.now();
  const want = wanted();
  if ([...want.keys()].some((k) => !L.waits.has(k))) {
    L.go = now - L.came < REST_MS ? now + REST_MS : now;
    L.came = now;
  }
  L.waits = new Set(want.keys());
  clearTimeout(again);
  again = !L.asking && want.size ? setTimeout(askStills, Math.max(L.go, Math.min(...[...want.values()].map((w) => w.next))) - now) : 0;
}
async function askStills() {
  again = 0;
  const me = L;
  const batch = [...wanted()].filter(([, w]) => w.next <= Date.now()).slice(0, STILLS_ASKED);
  if (!batch.length) return askSoon();
  me.asking = true;
  // A refused call: those pictures are asked again later, as failed.
  const answers = await me.api.post('/api/board/stills', { stills: batch.map(([, w]) => w.ask) }).then((r) => r?.stills ?? [], () => []);
  me.asking = false;
  let news = false;
  batch.forEach(([key], i) => {
    const x = answers[i];
    if (x?.status === 'ready' && typeof x.url === 'string' && x.url.startsWith('/media/still/')) { me.stills.set(key, { url: x.url, status: 'ready' }); news = true; }
    // None, or refused: final, never asked again; the place shows it cannot have a picture.
    else if (x?.status === 'none' || x?.status === 'refused') { me.stills.set(key, { url: null, status: 'none' }); news = true; }
    else me.stills.set(key, { url: null, status: x?.status ?? 'failed', next: Date.now() + (x?.status === 'pending' ? PENDING_MS : x?.status === 'waiting' || x?.status === 'not made' ? AGAIN_MS : FAILED_MS) });
  });
  // Drawn again only for something to show: a drawing makes the words on the right anew, under the
  // pointer too.
  if (L === me) { if (news) drawSoon(); else askSoon(); }
}
// A clip's poster, the picture the media read names for it: shown once loaded. A poster that does
// not load (not made yet, or none) gives way to a still asked of the daemon, which says which.
function posterOf(c, place) {
  if (typeof c?.poster !== 'string' || !c.poster.startsWith('/media/') || L.before.has(c.id)) return undefined;
  const k = `${place}\u0000${c.id}`;
  let p = L.posters.get(k);
  if (!p) {
    const img = h('img', { class: 'lib-img', alt: '', decoding: 'async', draggable: 'false' });
    p = { img, state: 'loading' };
    const me = L;
    img.addEventListener('load', () => { p.state = 'ready'; fadeIn(img); if (L === me) drawSoon(); });
    img.addEventListener('error', () => { p.state = 'failed'; if (L === me) drawSoon(); });
    img.src = c.poster;
    L.posters.set(k, p);
  }
  return p.state === 'failed' ? undefined : p.state === 'ready' ? p.img : null;
}
const clipKey = (c, t) => `clip:${c.id}@${sec3(t)}`;
// A clip's picture in the grid: its poster when it has one and no time is asked (`exact`), else the
// still at t.
function clipPicture(place, c, t, exact = false) {
  if (needs(c) || away(c)) return { img: null, key: null };
  const poster = exact ? undefined : posterOf(c, place);
  if (poster !== undefined) return { img: poster, key: null };
  const key = clipKey(c, t);
  stillFor('list', key, clipAsk(c, t));
  return { img: picture(place, key), key };
}
// The picture of the moment a search found, at t: the clip's own frame there. Until that frame has
// come and faded in over it the clip's poster stands in, and it stays when there is no frame to
// have. `inView`: a place off the screen asks for nothing.
function foundPicture(box, place, c, t, inView = true) {
  if (needs(c) || away(c)) return { img: null, under: null, key: null };
  const key = clipKey(c, t);
  if (inView) stillFor(box, key, clipAsk(c, t));
  const img = picture(place, key);
  if (img?.dataset.shown === 'whole') return { img, under: null, key };
  const poster = posterOf(c, place) ?? null;
  return img?.dataset.shown ? { img, under: poster, key } : { img: poster, under: null, key };
}
// One img per place and still, kept across drawings so a picture does not flash.
function picture(place, key) {
  const url = L.stills.get(key)?.url;
  if (!url) return null;
  const k = `${place}\u0000${key}`;
  let img = L.imgs.get(k);
  if (!img) {
    img = h('img', { class: 'lib-img', alt: '', decoding: 'async', draggable: 'false' });
    const me = L;
    // Loaded, then faded in: `shown` says which. Drawn again only where another picture stands in
    // for it: not in the page when it loads, or with the other still under it when it has faded in.
    img.addEventListener('load', () => {
      img.dataset.shown = 'coming';
      const whole = () => { img.dataset.shown = 'whole'; if (L === me && img.previousSibling) drawSoon(); };
      const fade = fadeIn(img);
      if (fade) fade.finished.then(whole, whole); else whole();
      if (L === me && !img.isConnected) drawSoon();
    }, { once: true });
    // One that does not load is asked for again later, as a still that failed.
    img.addEventListener('error', () => {
      me.imgs.delete(k);
      me.stills.set(key, { url: null, status: 'failed', next: Date.now() + FAILED_MS });
      if (L === me) drawSoon();
    }, { once: true });
    img.src = url;
    L.imgs.set(k, img);
  }
  return img;
}
// A picture fades in when it arrives rather than popping; at once with Reduce motion.
function fadeIn(img) {
  return calmNow() ? null : img.animate([{ opacity: 0 }, { opacity: 1 }], { duration: MOVE.picture, easing: 'ease-out' });
}

const drawSoon = () => L?.page.drawSoon();

// ---------- the page ----------

function build() {
  const grid = h('div', { class: 'lib-grid pg-mid scroll-fade' }, h('div', { class: 'lib-space' }));
  grid.addEventListener('scroll', () => { drawGrid(); askSoon(); tellSoon(); }, { passive: true });
  const results = h('div', { class: 'lib-results pg-mid scroll-fade' }, h('div', { class: 'lib-space' }));
  results.addEventListener('scroll', () => { drawGrid(); askSoon(); tellSoon(); }, { passive: true });
  const large = h('div', { class: 'lib-large pg-one' });
  const words = h('div', { class: 'lib-words pg-one' });
  L.el = h('div', { class: 'library' }, grid, results, large, words);
  L.parts = { grid, results, large, words };
}

// The page's boxes (page.js) with this part's own measures: how many pictures stand across, and how wide each is.
const placesOf = (W, H) => ownPlaces(layoutOf(W, H));
const ownPlaces = (lay) => { const { cols, cw } = lay.across(); return { ...lay, cols, cw }; };

function draw(lay) {
  L.lay = ownPlaces(lay);
  for (const box of L.shows.values()) box.clear();
  const P = L.parts;
  for (const [box, on] of [[P.grid, !L.results], [P.results, !!L.results]]) Object.assign(box.style, lay.box, { visibility: on ? '' : 'hidden' });
  drawGrid();
  drawChosen(L.lay, lay.fr.H);
  L.wait?.draw();
  askSoon();
  tellSoon();
}
// Beside the film's name: how many clips, and of how many while they are narrowed.
function count() {
  const n = L.list.length;
  return !L.clips.length ? '' : n === L.clips.length ? plural(n, 'clip') : `${n} of ${plural(L.clips.length, 'clip')}`;
}
// What stands in while the clips are read (waiting.js): the rows of pictures that fit, each with its name under
// it, and at the right a wide picture, its name, its small line, its strip of moments and four facts. The
// groups at the left are the screen's own and stand already.
const WAIT_ROWS = 4;
const WAIT_UNDER = 34;
function waitPlaces(W, H) {
  // Where the page has them now: what is known of the clips stands over them.
  const lay = L?.lay ?? placesOf(W, H);
  const { grid, cols, cw } = lay;
  const high = Math.round((cw * 9) / 16);
  const pitch = high + GAP + WAIT_UNDER;
  const rows = clamp(Math.floor((grid.h + GAP) / pitch), 0, WAIT_ROWS);
  const names = picturesIn({ x: grid.x, y: grid.y, cols, cw, gap: GAP, pitch, rows, high, names: [0.4] });
  if (lay.small) return names;
  const rw = lay.right.r - lay.right.x;
  const ph = Math.round(Math.min(0.5 * H, (rw * 9) / 16));
  const x = lay.right.x;
  const y = lay.top + ph + 24;
  const mw = Math.round((40 * 16) / 9);
  return [
    ...names,
    { pic: [x, lay.top, Math.round((ph * 16) / 9), ph] }, { line: [x, y, rw * 0.15] }, { line: [x, y + 20, rw * 0.2], label: true },
    ...[0, 1, 2].map((k) => ({ pic: [x + k * (mw + 6), y + 46, mw, 40] })),
    ...[0.5, 0.25, 0.45, 0.15].flatMap((s, i) => [{ line: [x, y + 110 + i * 24, 48] }, { line: [x + 72 + GAP, y + 110 + i * 24, rw * s] }]),
  ];
}

// The room for words under each picture: two lines when a clip shown has a plain label or is held back in
// part, a third when that one is held for looking like another, one for its number, and none otherwise. One held whole has its
// words in its picture's place (AWAY high).
const underPictures = (clips) => (clips.some((c) => c.like && !away(c)) ? 48 : clips.some((c) => c.labeled || c.damaged || (heldBack(c) && !away(c))) ? 34 : clips.some((c) => c.number) ? 20 : 0);
const AWAY = 48;
// The place of a clip's picture in its cell, its foot on the row's line.
function placeOf(c, cw) {
  if (away(c)) return [cw, AWAY];
  const a = shapeOf(c);
  return a >= 1 ? [cw, cw / a] : [cw * a, cw];
}

// The rows of the grid: which clips stand in each (`from` to `to`), where it begins and how much room is `over` it, how
// high its pictures are (as the highest one in it, so that wide ones leave no hole over them), and how high it is with
// what stands under them. What only comes close begins a row of its own, a gap and a line lower.
const CLOSE_OVER = 24;
const LINE = 14;
function gridRows({ clips, top, split = 0, words = false } = middle()) {
  const { cw, cols } = across();
  const under = GAP + Math.max(underPictures(clips), words ? 34 : 0);
  const rows = [];
  let y = top;
  for (let from = 0, to; from < clips.length; from = to) {
    to = Math.min(from + cols, from < split ? split : clips.length);
    const over = split && from === split ? CLOSE_OVER + LINE + HEAD_UNDER : 0;
    y += over;
    const tall = Math.max(...clips.slice(from, to).map((c) => placeOf(c, cw)[1]));
    rows.push({ from, to, over, y, tall, high: tall + under });
    y += tall + under;
  }
  return { rows, end: y };
}
const rowOf = (rows, i) => rows.findIndex((r) => i < r.to);
// Those in view, and one each side, with their clips' places.
function rowsInView(rows, top, high) {
  const at = (y) => { const i = rows.findIndex((r) => r.y + r.high > y); return i < 0 ? rows.length : i; };
  const from = Math.max(0, at(top) - 1);
  const to = Math.min(rows.length, at(top + high) + 2);
  return { from, to, clips: rows.slice(from, to).flatMap((r) => Array.from({ length: r.to - r.from }, (_, i) => r.from + i)) };
}
// How many stand across, and how wide each is: a few that were found stand two across, so that they fill the middle.
function across() {
  const { grid, cols, cw } = L.lay;
  return L.results?.done && (L.results.fit || L.results.rows.length) <= FEW ? { cols: 2, cw: Math.floor((grid.w - GAP) / 2) } : { cols, cw };
}
// What the middle shows: the clips he narrowed to, or those a sentence found, under the line that says how many. Each
// has a box of its own, so that leaving what was found comes back to the clips as they stood. `take` takes one in
// hand, `pictureOf` is its picture: near its start, or of what was found the frame at the second it was found at,
// asked for only while it is in view.
const HEAD_UNDER = 12;
const LISTS = {
  clips: { get clips() { return L.list; }, get at() { return L.chosen; }, take: (i) => { L.chosen = i; L.moment = 0; L.linked = null; }, top: 8, get box() { return L.parts.grid; }, get cells() { return L.cells; }, kind: 'lib-cell',
    pictureOf: (i, c) => clipPicture('grid', c, atOf(c), atBest(c)) },
  found: { get clips() { return L.results.rows.map((r) => r.clip); }, get at() { return L.rchosen; }, take: (i) => { L.rchosen = i; L.moment = null; }, get top() { return L.results.top ?? 8; },
    get split() { const { fit, rows } = L.results; return fit < rows.length ? fit : 0; }, get words() { return L.results.rows.some((r) => r.lacks); }, get box() { return L.parts.results; }, get cells() { return L.rows; }, kind: 'lib-cell lib-result',
    pictureOf: (i, c, inView) => { const { at } = L.results.rows[i]; return at ? foundPicture('list', 'result', c, pictureAt(at), inView) : clipPicture('result', c, startOf(c)); } },
};
const middle = () => (L.results ? LISTS.found : LISTS.clips);
// Only the rows in view (and one each side) are in the page.
function drawGrid() {
  if (!L?.lay) return;
  const { cw } = across();
  L.shows.get('list').clear();
  const of = middle();
  const { box, cells, clips: all, at: chosen } = of;
  const space = box.firstChild;
  if (L.results) drawHead(space);
  const { rows, end } = gridRows(of);
  space.style.height = `${end}px`;
  if (L.results) drawClose(space, rows[rowOf(rows, of.split)]);
  const { from, to, clips } = rowsInView(rows, box.scrollTop, box.clientHeight);
  const want = new Set();
  for (const i of clips) {
    const c = all[i];
    want.add(c.id);
    let el = cells.get(c.id);
    if (!el) {
      el = h('div', { class: of.kind, 'data-clip': c.id }, h('div', { class: 'lib-pic' }), h('span', { class: 'lib-cell-name' }));
      el.addEventListener('click', () => { of.take(of.clips.findIndex((x) => x.id === c.id)); stopPlay(); L.page.chose(); L.page.draw(); });
      cells.set(c.id, el);
    }
    const row = rows[rowOf(rows, i)];
    const x = 8 + (i - row.from) * (cw + GAP);
    const { y, tall, high } = row;
    el.style.transform = `translate(${x}px, ${y}px)`;
    el.style.width = `${cw}px`;
    const [pw, ph] = placeOf(c, cw);
    const pic = el.firstChild;
    const got = of.pictureOf(i, c, y + high > box.scrollTop && y < box.scrollTop + box.clientHeight);
    const look = !away(c) ? clipLookOf(c) : null;
    const isLooking = !!look?.working;
    // Only what an agent or a person wrote, and only while some are left: a mark on every clip says nothing.
    const isWritten = !!look?.what && lookedBy(look.by) && L.happenings.looked < L.happenings.total;
    const extras = [];
    if (isLooking) extras.push(pic.querySelector(':scope > .lib-look-pip') ?? h('span', { class: 'lib-look-pip', 'aria-hidden': 'true' }));
    if (isWritten) {
      const oldMark = pic.querySelector(':scope > .lib-written-mark');
      extras.push(oldMark?.dataset.by === look.by ? oldMark : writtenMarkEl(look.by));
    }
    setPicture(pic, pw, ph, got.img, got.key ? stillState(got.key) : 'waiting', null, got.under, extras);
    el.classList.toggle('lib-looking', isLooking);
    el.classList.toggle('lib-written', isWritten);
    if (isLooking) el.dataset.look = 'looking'; else if (isWritten) el.dataset.look = 'written'; else delete el.dataset.look;
    if (isWritten && look.by) el.dataset.by = look.by; else delete el.dataset.by;
    // At its own shape, its foot on the row's line, in the middle of its place.
    Object.assign(pic.style, { left: `${(cw - pw) / 2}px`, top: `${tall - ph}px` });
    el.style.height = `${high - GAP}px`;
    // Under it its number and only a name that says something, cut down to what tells it apart where the whole of it has
    // no room (clip-name.js); a camera's file name says nothing (the chosen one's is on the right). Under one that only
    // comes close, what it lacks.
    const name = el.lastChild;
    const lacks = L.results?.rows[i].lacks;
    const lines = c.told && heldBack(c) ? heldLines(c, cw) : c.damaged ? damagedLines(c, cw) : lacks ? twoLines(numbered(c, lacks), cw) : c.told && calledOf(c) ? twoLines(numbered(c, nameIn(c, (t) => !twoLines(numbered(c, t), cw).at(-1)?.endsWith('…'))), cw) : c.number ? [numberSaid(c)] : [];
    if (name.dataset.text !== `${lines.join('|')}|${cw}`) { fill(name, lines.map((t) => h('span', { text: t }))); name.dataset.text = `${lines.join('|')}|${cw}`; }
    el.classList.toggle('held', heldBack(c));
    el.classList.toggle('away', away(c));
    Object.assign(name.style, { top: `${away(c) ? tall - AWAY : tall + 6}px`, height: away(c) ? `${AWAY}px` : '' });
    el.classList.toggle('chosen', i === chosen);
    if (el.parentNode !== space) space.append(el);
  }
  for (const [id, el] of cells) if (!want.has(id)) { el.remove(); cells.delete(id); }
  // Told with those in view, the rows a scroll or a step comes to next.
  const near = (n) => all.slice(rows[Math.max(0, from - n)]?.from ?? 0, rows[Math.min(rows.length, to + n) - 1]?.to ?? 0);
  if (near(AHEAD).some((c) => !c.told)) near(FAR).forEach(needs);
  // The chosen mark: four corner marks round the chosen picture, as on the main screen.
  let mark = space.querySelector(':scope > .lib-mark');
  const c = all[chosen];
  if (c) {
    if (!mark) { mark = h('div', { class: 'lib-mark' }, ...['tl', 'tr', 'bl', 'br'].map((k) => h('i', { class: k }))); space.append(mark); }
    const [pw, ph] = placeOf(c, cw);
    const row = rows[rowOf(rows, chosen)];
    const x = 8 + (chosen - row.from) * (cw + GAP) + (cw - pw) / 2;
    const y = row.y + row.tall - ph;
    Object.assign(mark.style, { transform: `translate(${x - 4}px, ${y - 4}px)`, width: `${pw + 8}px`, height: `${ph + 8}px` });
  } else mark?.remove();
  fadeHead(box);
}
// Over what was found, what the pictures do not say of it (found.js), and where nothing fits the one press that asks
// again without a piece of it; they begin under it.
function drawHead(space) {
  const head = space.querySelector(':scope > .lib-results-head') ?? space.appendChild(h('p', { class: 'lib-results-head', role: 'status' }));
  const said = headOf(L.results);
  if (head.textContent !== said) head.textContent = said;
  head.classList.toggle('none', L.results.done && !L.results.rows.length);
  // What the pictures under it are of.
  head.dataset.of = L.results.done ? L.results.q : '';
  head.style.width = `${L.lay.grid.w}px`;
  L.results.top = 8 + (said ? head.offsetHeight + HEAD_UNDER : 0);
  const without = withoutOf(L.results);
  let press = space.querySelector(':scope > .lib-without');
  if (!without) { press?.remove(); return; }
  press ??= space.appendChild(h('button', { class: 'lib-part lib-without', type: 'button', onclick: () => { const { ask } = withoutOf(L.results) ?? {}; if (ask) L.page.ask(ask); } }));
  if (press.textContent !== without.said) press.textContent = without.said;
  Object.assign(press.style, { top: `${L.results.top - HEAD_UNDER}px`, maxWidth: `${L.lay.grid.w}px` });
  L.results.top += press.offsetHeight;
}
// Over those that only come close, where some fit: that they do.
function drawClose(space, row) {
  const split = LISTS.found.split;
  let line = space.querySelector(':scope > .lib-results-close');
  if (!split) { line?.remove(); return; }
  line ??= space.appendChild(h('p', { class: 'lib-results-close', text: CLOSE }));
  line.style.top = `${row.y - HEAD_UNDER - LINE}px`;
}
// Keeps the chosen clip in view, scrolling the grid only as far as it must and clear of the fades
// at the box's head and foot (32 each, board.css .scroll-fade); the first row at the top unscrolled.
const FADE = 32;
function reveal() {
  const of = middle();
  const { box } = of;
  const { rows } = gridRows(of);
  const r = rowOf(rows, of.at);
  const { y, high, over } = rows[r] ?? { y: 8, high: 0, over: 0 };
  if (y - over < box.scrollTop + FADE) box.scrollTop = r === 0 ? 0 : y - over - FADE;
  else if (y + high + FADE > box.scrollTop + box.clientHeight) box.scrollTop = y + high + FADE - box.clientHeight;
}

// ---------- search ----------

// Results gone: their pictures leave the page with them.
function dropResults() {
  if (!L.results) return;
  L.results = null;
  for (const el of L.rows.values()) el.remove();
  L.rows.clear();
  for (const el of L.parts.results.querySelectorAll('.lib-results-head, .lib-results-close, .lib-without')) el.remove();
  L.parts.results.scrollTop = 0;
}
// The clip of a file that was found; one that is no clip of the grid, a photo or a sound, is told of as the clips are.
function clipFound(id, card) {
  if (L.byId.has(id)) return L.byId.get(id);
  if (!L.others.has(id)) L.others.set(id, { type: 'image', ...card, id, told: false, files: [id], has: [], held: 'open' });
  return L.others.get(id);
}
async function runSearch(text) {
  const q = text.trim();
  dropResults();
  if (!q) { L.page.returned(); L.page.draw(); return; }
  const me = L;
  const mine = me.results = { q, rows: [], typed: [], left: [], done: false };
  me.came = Date.now();
  me.rchosen = 0;
  me.moment = null;
  me.page.draw();
  const r = await foundBy(me.api, me.project, q, clipFound);
  if (L !== me || me.results !== mine) return;
  Object.assign(mine, r, { done: true });
  me.page.draw();
}
// Where a link was followed to stands like a moment that was found, until another clip or moment is taken.
const rowInHand = () => L.results?.rows[L.rchosen] ?? (L.linked && L.linked.clip.id === L.list[L.chosen]?.id ? L.linked : null);
// Why the one in hand was found, in one line; one held back since says no more than its name does.
const whyInHand = (c) => { const r = rowInHand(); return r && (r.kind === 'name' || !away(c)) ? r.why : null; };
// What an agent is asked about: the clip in hand where it was found, or the moment of it he took.
function momentInHand() {
  const c = chosenClip();
  if (!c?.told || away(c)) return null;
  const rec = L.records.get(c.id);
  const own = rec ? ownMoment(momentsOf(rec)) : null;
  const at = own ? { in_s: own.in, out_s: own.out } : rowInHand()?.at ?? (Number(c.duration) > 0 ? { in_s: 0, out_s: Number(c.duration) } : null);
  return { asset: c.id, files: c.files, name: nameOf(c), at, says: foundAt(at, c.duration) };
}

// ---------- the chosen clip ----------

function chosenClip() {
  if (L.results) return L.results.rows[L.rchosen]?.clip ?? null;
  return L.list[L.chosen] ?? null;
}
// How many of those in a clip are said one by one.
const WHO_SAID = 4;
// What of a clip's record is shown: these observations, and not its history nor what it is made of.
const SHOWN = ['segment.moment', 'vision.labels', 'vision.people', 'vision.faces', 'speech.text', 'sound.labels', 'loudness.summary', 'motion.summary', 'meta.taken', 'meta.camera', 'clip.marks'];
const UNSHOWN = 'frames,.asset,.analysis,.analyzer_history,.paths,.claims,.owner_words,.steps,.links,.posts,.uses,.library,.jobs';
function recordOf(c) {
  if (!c) return null;
  const r = L.records.get(c.id);
  if (r !== undefined) return r;
  L.records.set(c.id, null);
  readRecord(c);
  return null;
}
// What was read before stays until this has come.
async function readRecord(c) {
  const me = L;
  const rec = await me.api.read(`/api/board/asset/${encodeURIComponent(c.id)}/record?${new URLSearchParams({ project: me.project, names: SHOWN.join(','), known: '1', fields: 'id,name,about,value,likely,unsure,key,question,quote,said,at', without: UNSHOWN })}`).catch(() => null);
  if (L !== me) return;
  me.records.set(c.id, rec ?? false);
  drawSoon();
}
// What the record holds, by observation name (the newest of each), and each name's list.
function obsOf(rec) {
  const one = new Map();
  const all = new Map();
  for (const o of rec?.observations ?? []) {
    if (!all.has(o.name)) all.set(o.name, []);
    all.get(o.name).push(o);
    one.set(o.name, o);
  }
  return { one: (n) => one.get(n)?.value ?? null, all: (n) => all.get(n) ?? [] };
}
function momentsOf(rec) {
  return obsOf(rec).all('segment.moment').map((o) => ({ in: o.about?.in_s ?? 0, out: o.about?.out_s ?? 0, why: o.value?.why ?? [] })).sort((a, b) => a.in - b.in);
}
// Where the search found the chosen result in its clip, in seconds: the moment in hand (L.moment is
// null) until he takes one of the clip's own. None for a clip of the grid, or one found with no time.
const foundIn = () => rowInHand()?.at?.in_s ?? null;
// The clip's own moment in hand, if one is.
const ownMoment = (moments) => (L.moment == null ? null : moments[L.moment] ?? null);
// One moment on or back; from the one the search found, to the clip's own next after it or the last
// before it.
function stepMoment(d) {
  if (L.moment != null) { L.moment += d; return; }
  const rec = L.records.get(chosenClip()?.id);
  const before = (rec ? momentsOf(rec) : []).filter((x) => x.in <= (foundIn() ?? 0)).length;
  L.moment = d > 0 ? before : before - 1;
}
// What is known of a clip, in a few plain lines, only those with something to say: who is in it, what is seen, what was put
// on it before it came here, what is said, how it sounds and moves, where the film uses it, when and with what it was
// taken, and its other files. What he holds back comes first. Each line is made of pieces, [what it is, its words]; its
// name stands over them, and nowhere else. Of one held back whole only what says which clip it is.
function factsOf(c, rec) {
  const o = obsOf(rec);
  const line = (...pieces) => { const p = pieces.filter((x) => x && x[1]); return p.length ? [p] : []; };
  const taken = rec?.taken ?? o.one('meta.taken');
  const tDay = dayName(taken?.day ?? taken?.time);
  const when = tDay ? `${dayTime(taken)}${rec?.clock?.wrote ? ' (Corrected)' : ''}` : null;
  const others = c.files.length - 1;
  const copies = line(['copies', others > 0 && `${others} more ${others === 1 ? 'copy' : 'copies'}`]);
  // What he holds back, with the clip it looks like when that alone holds it, and how many files of the clip are held with it.
  const parts = Array.isArray(rec?.hold) ? rec.hold.map(([a, b]) => `${time(a)} to ${time(Math.ceil(b))}`).join(', ') : 'it';
  const held = rec?.hold ? [...line(['held', `No agent is told about ${parts}`]), ...line(['like', rec.like && `Looks like ${rec.like.name}`]), ...copies] : [];
  if (away(c)) return rec?.hold ? [...held, ...fileOf(c, rec, when, line)] : [];
  // Who they are, by the word the Breakdown and an agent have for them, those cut0 is not sure of last, and how many are
  // only seen in passing; how many at once where that is more than are named.
  const most = Number(o.one('vision.people')?.max) || 0;
  const all = rec?.who ?? [];
  const passing = all.filter((x) => x.passing).length;
  const who = all.filter((x) => !x.passing).sort((a, b) => !!a.likely - !!b.likely).map((x) => `${x.likely ? 'likely ' : ''}${whoIs(x)}`);
  // The clip's own name says them already.
  const named = who.length > 0 && who.every((w) => nameOf(c).includes(w));
  const names = [...(named ? [] : who.slice(0, WHO_SAID)), ...(!named && who.length > WHO_SAID ? [`${who.length - WHO_SAID} more`] : []), ...(passing ? [`${passing} seen in passing`] : [])];
  if (most > who.length) names.push(`up to ${plural(most, 'person', 'people')} at once`);
  const seen = plainLabels((o.one('vision.labels')?.labels ?? []).map((l) => (Array.isArray(l) ? l[0] : l))).slice(0, 6);
  const on = onClip(o.one('clip.marks'));
  const lines = o.all('speech.text').slice().sort((a, b) => (a.about?.in_s ?? 0) - (b.about?.in_s ?? 0)).map((x) => ({ text: String(x.value?.text ?? '').trim(), unsure: x.unsure ?? null })).filter((x) => x.text);
  const heard = plainLabels((o.one('sound.labels')?.labels ?? []).map((l) => (Array.isArray(l) ? l[0] : l))).slice(0, 4);
  const lufs = o.one('loudness.summary')?.integrated;
  const loud = !Number.isFinite(Number(lufs ?? NaN)) ? '' : lufs < QUIET_BELOW ? 'quiet ' : lufs > LOUD_ABOVE ? 'loud ' : '';
  const motion = o.one('motion.summary')?.median;
  const cam = rec?.camera ?? o.one('meta.camera');
  const uses = (rec?.film ?? c.film)?.uses ?? [];
  const known = [
    ...line(['damaged', rec?.damaged && damageSaid(rec.damaged)]),
    ...line(['known', ownMarks(rec?.known)]),
    ...line(['people', first(names.join(', '))]),
    ...line(['seen', first(seen.join(', '))]),
    ...line(['on', on && `Has ${on[0].toLowerCase()}${on.slice(1)}`]),
    ...line(['said', lines.length ? lines : null]), ...line(['words', (!lines.length || rec?.words?.partly) && wordless(rec ?? {})]),
    ...line(['sound', heard.length ? first(`${loud}sounds of ${heard.join(', ')}`) : loud ? first(`${loud}sound`) : null], ['motion', Number.isFinite(Number(motion ?? NaN)) && (motion < HELD_BELOW ? 'The camera is still' : 'The camera moves')]),
    ...line(['used', uses.length ? usesOf(uses) : null]),
    ...line(['taken', when], ['camera', [cam?.make, cam?.model].filter(Boolean).join(' ') || c.device]),
  ];
  const from = line(['from', c.folders?.length && `In ${c.folders.map((f) => f.name).join(', ').replace(/, (?=[^,]*$)/, ' and ')}`]);
  return held.length ? [...held, ...known, ...from] : [...known, ...from, ...copies];
}
// What of the file cannot be read, and what puts it right (damaged.mjs).
const damageSaid = (x) => `The file is damaged: ${x.all ? `no ${x.all} can be read` : `no picture ${x.spans.slice(0, 2).map(([a, b]) => `from ${time(a)} to ${time(Math.ceil(b))}`).join(', ')}${x.spans.length > 2 ? ` and ${x.spans.length - 2} more times` : ''}`}. Fetch the file again and put it in its place.`;
// Why nothing stands there that is said in it.
const wordless = ({ words, hold } = {}) => (words?.partly ? 'More may be said than was read' : null) ?? ({ not_read: 'Speech not read yet', failed: `Speech could not be read: ${words?.why}`, ...(hold ? {} : { nobody: 'Nobody talks', unclear: 'A voice, no words understood' }) })[words?.state] ?? null;
const first = (t) => (t ? t[0].toUpperCase() + t.slice(1) : t);
// What tells a clip held whole apart, since its picture is not shown: its file and the folder that is in; how long it is,
// when it was taken and its size.
function fileOf(c, rec, when, line) {
  const f = rec.held_file;
  return [...line(['file', f && f.name !== nameOf(c) && f.name], ['folder', f && `in ${f.folder}`]), ...line(['length', Number(c.duration) > 0 && time(c.duration)], ['taken', when], ['size', f?.size > 0 && sizeOf(f.size)])];
}
// As Finder says a size: 1000 to the step, one place after the point from a million bytes on.
const sizeOf = (n) => (n < 1e6 ? `${Math.max(1, Math.round(n / 1e3))} KB` : n < 1e9 ? `${Math.round(n / 1e5) / 10} MB` : `${Math.round(n / 1e7) / 100} GB`);
// The parts a clip is used in, by the main screen's names, each once, in film order.
function usesOf(uses) {
  const f = L.film?.();
  const seen = new Map();
  for (const u of uses) {
    if (seen.has(u.scene)) continue;
    const node = f?.byId?.get(u.scene);
    const v = node?.versions?.find((x) => x.branch === u.version || x.id === u.version);
    seen.set(u.scene, { scene: u.scene, name: node?.name ?? 'A part', version: v && !v.now ? numberOf(v, node).replace(/^v(?=\d)/i, 'version ') : null });
  }
  return [...seen.values()];
}

function drawChosen(lay, H) {
  const P = L.parts;
  const c = chosenClip();
  if (!c) {
    P.large.style.display = 'none';
    fill(P.words, L.clips.length && !L.results ? [h('p', { class: 'lib-pale', text: 'No clip matches.' })] : []);
    Object.assign(P.words.style, { left: `${lay.right.x}px`, top: `${lay.top}px`, width: `${lay.right.r - lay.right.x}px` });
    return;
  }
  const rec = recordOf(c);
  // Drawn when it is told; until then the one before it stays.
  if (needs(c)) return;
  const a = shapeOf(c);
  const moments = rec && !away(c) ? momentsOf(rec) : [];
  const found = foundIn();
  if (L.moment != null || found == null) L.moment = clamp(L.moment ?? 0, 0, Math.max(0, moments.length - 1));
  const m = ownMoment(moments);
  const t = atBest(c) && found == null ? atOf(c) : m ? m.in : found != null ? pictureAt(rowInHand().at) : startOf(c);
  // The words: name, a small line, the moments, then the rows.
  const kids = [L.renaming?.id === c.id ? renameBox(calledOf(c) ?? '') : h('p', { class: 'lib-clip-name', text: nameOf(c) })];
  const at = m ? null : foundAt(rowInHand()?.at, c.duration);
  const sub = [...(c.number ? [numberSaid(c)] : []), Number(c.duration) > 0 ? time(c.duration) : 'A photo'];
  if (m) sub.push(`Moment ${L.moment + 1} of ${moments.length}`);
  if (!away(c)) kids.push(h('p', { class: 'lib-clip-sub', text: at ? [...(c.number ? [numberSaid(c)] : []), at].join(' \u00b7 ') : sub.join(' \u00b7 ') }));
  else if (c.number) kids.push(h('p', { class: 'lib-clip-sub', text: numberSaid(c) }));
  const clipLook = !away(c) ? clipLookOf(c) : null;
  if (!away(c) && clipLook?.working && !clipLook.what) kids.push(h('p', { class: 'lib-looking-now', text: 'Being looked at now' }));
  if (!away(c) && clipLook?.what) {
    kids.push(h('div', { class: 'lib-wrote', 'data-by': clipLook.by ?? 'agent' },
      h('p', { class: 'lib-wrote-text', text: clipLook.what }),
      h('p', { class: 'lib-wrote-by', text: sawBy(clipLook) })));
  }
  for (const x of rec?.answers ?? []) {
    const it = L.answering?.clip === c.id && L.answering.key === x.key ? L.answering : null;
    kids.push(answerBox(x, it, { change: () => { L.answering = { clip: c.id, key: x.key, text: null, was: x.said }; L.page.draw(); }, save: saveAnswer, cancel: () => { L.answering = null; L.page.draw(); }, takeBack: () => tellAnswer(c, x.key, { take_back: true }) }));
  }
  if (L.answerWrong?.clip === c.id) kids.push(h('p', { class: 'lib-finder', role: 'alert', text: L.answerWrong.line }));
  const why = whyInHand(c);
  if (why) kids.push(h('p', { class: 'lib-why', text: why }));
  const talk = away(c) ? [] : L.ask.under(c.files);
  kids.push(...talk);
  // On a phone they are always under it.
  const upright = a < 1 && !away(c) && !lay.small;
  const rw = lay.right.r - lay.right.x;
  // An upright clip stands at most half the right half wide, its words beside it.
  const uph = upright ? Math.max(120, Math.min(0.68 * H, lay.bottom - lay.top, (0.5 * rw - 32) / a)) : 0;
  const ww0 = upright ? rw - uph * a - 32 : rw;
  const n = Math.max(1, moments.length);
  const mh = Math.min(upright ? 56 : 40, (ww0 - (n - 1) * 6) / n / a);
  const mw = mh * a;
  if (moments.length) {
    const strip = h('div', { class: 'lib-moments', 'data-count': String(moments.length) });
    moments.forEach((x, i) => {
      const key = clipKey(c, x.in);
      stillFor('moments', key, clipAsk(c, x.in));
      const pic = h('button', { class: `lib-moment${i === L.moment ? ' on' : ''}`, type: 'button', 'data-moment': String(i), onclick: () => { L.moment = i; stopPlay(); L.page.draw(); } });
      setPicture(pic, mw, mh, picture(`moment${i}`, key), stillState(key));
      strip.append(pic);
    });
    kids.push(strip);
  }
  const open = L.factsOpen || lay.small;
  const facts = h('div', { class: `lib-facts${open ? ' open' : ''}` });
  if (rec === null && !L.records.has(c.id)) recordOf(c);
  // Beside what he asked about it and what was answered, only what tells the clip apart; F has the rest.
  for (const pieces of rec || rec === false ? factsOf(c, rec || null).filter(([[id]]) => !talk.length || L.factsOpen || BESIDE.has(id)) : []) facts.append(h('p', { class: `lib-fact${PALE.has(pieces[0][0]) ? ' lib-pale' : ''}` }, ...pieces.flatMap(([id, words], i) => [i ? (id === 'motion' ? '. ' : ', ') : null, factOf(id, words, open)])));
  if (rec === false) facts.append(h('p', { class: 'lib-fact lib-pale', text: 'What is in it could not be read.' }));
  kids.push(facts);
  const clocked = !away(c) && rec?.clock && clockOf(c, rec, open); if (clocked) kids.push(clocked);
  const at_s = m ? m.in : found;
  if (!away(c)) kids.push(linkRows(L.links.of(c.id, at_s), { nameOf: (x) => { const o = L.byId.get(x.asset); return o && !away(o) ? `${numbered(o, nameOf(o))} \u00b7 ${time(x.in_s)}` : null; }, go: goLink }));
  if (L.finder?.clip === c.id && L.finder.said) kids.push(h('p', { class: 'lib-finder', text: L.finder.said }));
  fill(P.words, kids, c.id);
  P.words.dataset.clip = c.id;
  const focusInput = P.words.querySelector('.lib-rename, .lib-answer-field');
  if (focusInput && document.activeElement !== focusInput) focusInput.focus();
  // The picture: as large as it can be at its own shape, the words under it (wide) or beside it
  // (upright), never down onto the commands.
  let pw;
  let ph;
  let wx;
  let wy;
  let ww;
  P.large.dataset.clip = c.id;
  // Of one held whole there is no picture: its words stand there.
  if (away(c)) {
    P.large.style.display = 'none';
    P.large.replaceChildren();
    Object.assign(P.words.style, { left: `${lay.right.x}px`, top: `${lay.top}px`, width: `${rw}px`, maxHeight: `${Math.max(0, lay.bottom - lay.top)}px` });
    return;
  }
  if (!upright) {
    ww = rw;
    Object.assign(P.words.style, { width: `${ww}px`, maxHeight: '' });
    const need = P.words.scrollHeight;
    ph = Math.max(lay.small ? 160 : 80, Math.min((lay.small ? 0.42 : 0.5) * H, lay.bottom - lay.top - need - 24, rw / a));
    pw = ph * a;
    wx = lay.right.x;
    wy = lay.top + ph + 24;
  } else {
    ph = uph;
    pw = ph * a;
    wx = lay.right.x + pw + 32;
    wy = lay.top;
    ww = lay.right.r - wx;
  }
  Object.assign(P.words.style, { left: `${wx}px`, top: `${wy}px`, width: `${ww}px`, maxHeight: `${Math.max(0, lay.bottom - wy)}px` });
  P.large.style.display = '';
  Object.assign(P.large.style, { left: `${lay.right.x}px`, top: `${lay.top}px` });
  const key = clipKey(c, t);
  // A photo is its own picture; the moment a search found, as its row shows it; else the still at t.
  const photo = isPhoto(c) ? posterOf(c, 'large') : undefined;
  const got = photo !== undefined ? { img: photo, under: null } : !m && found != null ? foundPicture('large', 'large', c, t) : { img: picture('large', key), under: null };
  if (photo === undefined && (m || found == null)) stillFor('large', key, clipAsk(c, t));
  const video = L.play?.clip === c.id ? L.play.el : null;
  let playBtn = null;
  if (plays(c)) {
    playBtn = L.playButton = playSign(L.playButton, !!video && !video.paused, () => play());
  }
  setPicture(P.large, pw, ph, got.img, photo !== undefined ? 'waiting' : stillState(key), null, got.under, [video, playBtn].filter(Boolean));
  // A press on the picture plays and pauses it, as its Play does.
  P.large.classList.toggle('plays', plays(c));
  P.large.onclick = plays(c) ? () => play() : null;
}

// One piece of a clip's lines: what is said in it as it was said, two lines of it once he opens them; and the parts it is
// used in, each a way there.
const PALE = new Set(['known', 'words', 'taken', 'camera', 'from', 'length', 'copies']);
const BESIDE = new Set([...PALE, 'damaged', 'held', 'like', 'used']); BESIDE.delete('known');
function factOf(id, words, open) {
  if (id === 'said') {
    const shown = words.slice(0, open ? 2 : 1);
    const more = words.length - shown.length; const left = words.slice(shown.length).filter((x) => x.unsure).length;
    return h('span', { 'data-row': id, class: words.length > 1 ? 'lib-more' : null, title: words.length > 1 && !open ? 'More of it (F)' : null, onclick: words.length > 1 ? moreFacts : null }, ...shown.map(({ text, unsure }) => h('span', { class: 'lib-said-row' }, h('span', { class: 'lib-said-line', text: `\u201c${text}\u201d` }), unsure ? h('span', { class: 'lib-said-unsure', title: unsure, text: unsure === 'not measured' ? ' Not Measured' : ' Unsure' }) : null)), more > 0 && open ? h('span', { class: 'lib-pale', text: `and ${more} more ${more === 1 ? 'line' : 'lines'}${left ? `, ${left} not sure` : ''}` }) : null);
  }
  if (id === 'used') return h('span', { 'data-row': id }, 'In ', ...words.flatMap((u, i) => [i ? ', ' : null, h('button', { class: 'lib-part', type: 'button', 'data-scene': u.scene, onclick: () => goTo(u.scene) }, u.name), u.version ? h('span', { class: 'lib-pale', text: ` ${u.version}` }) : null]));
  return h('span', { 'data-row': id, text: words });
}

// Back on the main screen, with the part chosen there.
function goTo(scene) {
  const go = L.goPart;
  L.page.close();
  queueMicrotask(() => go(scene));
}

// ---------- rename ----------

// What is typed is kept beside the field too, where a name in another place takes it over.
function renameBox(value) {
  const it = L.renaming;
  const input = h('input', { class: 'field in-row lib-rename', type: 'text', value: it.text ?? value, maxlength: '160', spellcheck: 'false', 'aria-label': 'New Name', oninput: (ev) => { Object.assign(it, { text: ev.target.value, at: ev.target.selectionStart }); } });
  if (it.text != null) { const at = it.at ?? it.text.length; input.setSelectionRange(at, at); }
  return input;
}
async function saveRename(text) {
  const r = L.renaming;
  if (!r) return;
  L.renaming = null;
  const next = text.trim() || null;
  const me = L;
  me.page.draw();
  try { await me.api.act([{ op: 'asset_label', project: me.project, asset: r.id, label: next }], { shown: true }); } catch (e) {
    if (L !== me) return;
    me.said = `Nothing was changed. ${e?.line ?? ''}`.trim();
    // What he typed is in its field again, while what it names is still in hand.
    if (!me.renaming && chosenClip()?.id === r.id) me.renaming = { ...r, text };
    me.page.draw();
    return;
  }
  if (L !== me) return;
  // Shown at once as typed, then as it is read again.
  me.said = '';
  const c = me.byId.get(r.id);
  if (c && next) Object.assign(c, { label: next, label_source: 'owner', label_short: null, labeled: true });
  if (c) { c.told = !!next; me.needs.set(c.id, c); await tell(me).catch(() => {}); }
  if (L === me) me.page.draw();
}

// ---------- what he answered ----------

// An answer said anew or taken back, and the clip read again as it is known then.
async function tellAnswer(c, key, what) {
  const me = L;
  let line = null;
  me.answering = null;
  try { await sayAnswer(me.api, me.project, key, what); } catch (e) { line = refusalLine(e) ?? 'cut0 could not be reached. Nothing was changed.'; }
  if (L !== me) return;
  me.answerWrong = line ? { clip: c.id, line } : null;
  await readRecord(c);
  if (L === me) me.page.draw();
}
function saveAnswer() {
  const it = L.answering; if (it?.key === CLOCK) return saveClock();
  const c = it && L.byId.get(it.clip);
  const text = (it?.text ?? it?.was ?? '').trim();
  if (!c || !text || text === it.was) { L.answering = null; return L.page.draw(); }
  tellAnswer(c, it.key, { text });
}

// ---------- when it was filmed ----------

const CLOCK = 'clock';
const dayTime = (t) => { const at = /T(\d{2}:\d{2})/.exec(String(t?.time ?? ''))?.[1]; return `${dayName(t?.day ?? t?.time)}${at ? `, ${at}` : ''}`; };
// Shown where all that is known of the clip is, and while its time is being set.
function clockOf(c, rec, open) {
  const it = L.answering?.clip === c.id && L.answering.key === CLOCK ? L.answering : null; if (!it && !open) return null;
  return clockBox(rec.clock, { it, now: String(rec.taken?.time ?? '').slice(0, 19), said: (time) => dayTime({ time }), on: { change: () => { L.answering = { clip: c.id, key: CLOCK, text: null, was: '' }; L.page.draw(); }, typed: (text) => typeClock(c, text), save: saveClock, cancel: () => { L.answering = null; L.page.draw(); }, keep: () => tellClock(c, { leave: true }), takeBack: () => tellClock(c, { take_back: true }) } });
}
// What it would do is said before it is saved.
function typeClock(c, text) {
  const me = L; const it = me.answering; it.text = text; clearTimeout(it.soon);
  it.soon = setTimeout(async () => { const line = text ? await readClockLine(me.api, me.project, c.id, text).catch((e) => refusalLine(e)) : null; if (L === me && me.answering === it) { it.line = line; me.page.draw(); } }, 250);
}
function saveClock() { const it = L.answering; const c = it && L.byId.get(it.clip); if (!c || !it.text) { L.answering = null; return L.page.draw(); } tellClock(c, { filmed: it.text }); }
async function tellClock(c, what) {
  const me = L; const it = me.answering; let line = null; me.answering = null;
  try { await sayClock(me.api, me.project, c.id, what); } catch (e) { line = refusalLine(e) ?? 'cut0 could not be reached. Nothing was changed.'; }
  if (L !== me) return; me.answerWrong = line ? { clip: c.id, line } : null; if (line && it) me.answering = it; else await readRecord(c); if (L === me) me.page.draw();
}

// ---------- held back ----------

const heldBack = (c) => !!c?.held && c.held !== 'open';
// Held whole: cut0 gives its pictures and sound to nobody, this page too.
const away = (c) => c?.held === 'held';
// Its pictures go from the page when it is held, and are asked for anew when it is let go.
function forget(me, c) {
  for (const [k, p] of me.posters) if (k.endsWith(`\u0000${c.id}`)) { p.img.remove(); me.posters.delete(k); }
  for (const [k, img] of me.imgs) if (k.includes(`\u0000clip:${c.id}@`)) { img.remove(); me.imgs.delete(k); }
  for (const k of me.stills.keys()) if (k.startsWith(`clip:${c.id}@`)) me.stills.delete(k);
}
// The lines under a held clip: that it is, then its name, or the clip it looks like when that alone holds it.
// A clip whose file is damaged says so before what it is called.
function damagedLines(c, room) {
  const fits = (t) => { const l = twoLines(t, room); return l.length === 1 && !l[0].endsWith('…'); };
  return ['File Damaged', c.told && calledOf(c) ? numbered(c, nameIn(c, (t) => fits(numbered(c, t)))) : c.number ? numberSaid(c) : ''].filter(Boolean);
}
function heldLines(c, room) {
  const fits = (t) => { const l = twoLines(t, room); return l.length === 1 && !l[0].endsWith('…'); };
  const held = c.held === 'partly' ? 'Part Held Back' : 'Held Back';
  const first = c.like && fits(numbered(c, held)) ? numbered(c, held) : held;
  // With no picture beside it the camera's name for the file is all there is to go by.
  if (!c.like) return calledOf(c) ? [first, numbered(c, nameIn(c, (t) => fits(numbered(c, t))))] : away(c) ? [first, numbered(c, withoutEnding(nameOf(c)))] : c.number ? [first, numberSaid(c)] : [first];
  const long = 'Looks like a copy of';
  return [first, fits(long) ? long : 'Looks like', fits(c.like.name) ? c.like.name : withoutEnding(c.like.name)];
}
// Holds the chosen clip back from every agent, or lets a held one go. Shown at once: the same key undoes it. cut0
// holds and lets go with a clip its other files and what looks like it, so every card is told again after.
async function holdOrLetGo() {
  const c = chosenClip();
  const me = L;
  if (!c?.told) return;
  const going = me.holds.going(c.id);
  // As it was before the first press of them: what a refusal brings back.
  if (!going) me.before.set(c.id, { held: c.held, like: c.like, rec: me.records.get(c.id), name: { label: c.label, label_source: c.label_source, label_short: c.label_short } });
  const { held, like, rec, name } = me.before.get(c.id);
  const hold = !heldBack(c);
  Object.assign(c, name, { held: hold ? 'held' : 'open', like: null }, hold && c.label_source === 'analysis' ? { label: c.file_name, label_source: 'filename', label_short: null } : {});
  if (rec) me.records.set(c.id, { ...rec, hold: hold || null, like: null });
  if (hold) stopPlay();
  forget(me, c);
  me.said = '';
  me.page.draw();
  const over = me.holds.set(c.id, hold, () => me.api.act([hold ? { op: 'hold', project: me.project, asset: c.id, hold: true } : { op: 'release', project: me.project, asset: c.id }], { shown: true }));
  if (going) return;
  const out = await over;
  me.before.delete(c.id);
  if (!out.ok) {
    Object.assign(c, { held, like }, name);
    if (rec) me.records.set(c.id, rec);
    if (L !== me) return;
    me.said = `Nothing was changed. ${out.error?.line ?? ''}`.trim();
    me.page.draw();
    return;
  }
  if (L !== me) return;
  for (const x of me.clips) if (x.told && x !== c) { if (me.cells.has(x.id)) me.needs.set(x.id, x); else x.told = false; }
  me.needs.set(c.id, c);
  for (const id of [...me.records.keys()]) if (id !== c.id) me.records.delete(id);
  await Promise.all([tell(me).catch(() => {}), readRecord(c)]);
  if (L !== me) return;
  me.page.draw();
  regroup(me);
}

// Has cut0 point at the file of a clip held whole in the Mac's Finder, where he can look at it: here it has no
// picture. cut0 knows where the file is; the page is never told.
async function showInFinder() {
  const c = chosenClip();
  const me = L;
  if (!away(c)) return;
  me.finder = { clip: c.id, said: null };
  const said = await me.api.post('/api/owner/show-in-finder', { project: me.project, asset: c.id }).then((r) => (r?.shown ? null : 'cut0 cannot open Finder on this Mac.'), (e) => e?.problems?.[0]?.fix ?? e?.line ?? 'cut0 does not answer.');
  me.finder = { clip: c.id, said };
  if (L === me) me.page.draw();
}

// ---------- play ----------

function stopPlay() {
  if (!L?.play) return;
  L.play.el.pause();
  L.play.el.remove();
  L.play = null;
}
// A photo has a file too, and nothing in it plays.
const isPhoto = (c) => c.type === 'image' && !(Number(c.duration) > 0);
const plays = (c) => !!c?.url && !isPhoto(c);
function play() {
  const c = chosenClip();
  if (!plays(c) || away(c)) return;
  if (L.play?.clip === c.id) {
    const v = L.play.el;
    if (v.paused) v.play().catch(() => {}); else v.pause();
    L.page.draw();
    return;
  }
  stopPlay();
  const rec = L.records.get(c.id);
  const m = rec ? ownMoment(momentsOf(rec)) : null;
  const el = h('video', { class: 'lib-video', playsinline: true, preload: 'auto' });
  el.src = c.url;
  const from = m?.in ?? foundIn() ?? 0;
  el.addEventListener('loadedmetadata', () => { el.currentTime = Math.min(from, Math.max(0, (el.duration || from) - 0.1)); }, { once: true });
  el.addEventListener('play', drawSoon);
  el.addEventListener('pause', drawSoon);
  el.addEventListener('ended', () => { stopPlay(); drawSoon(); });
  L.play = { clip: c.id, el };
  el.play().catch(() => { el.muted = true; el.play().catch(() => {}); });
  L.page.draw();
}

// A clip's label in two lines of `room`, measured in a hidden label of its own (grid.js).
function twoLines(text, room) {
  const box = L.el.querySelector(':scope > .lib-measure') ?? L.el.appendChild(h('span', { class: 'lib-cell-name lib-measure', 'aria-hidden': 'true' }, h('span', {})));
  return linesIn(text, room, box.firstChild);
}

// ---------- commands and keys ----------

function commands() {
  const c = chosenClip();
  if (L.renaming || L.answering) return [{ id: 'save', keys: ['Return'], label: 'Save' }, { id: 'back', keys: ['Esc'], label: 'Cancel' }];
  return [
    { id: 'groups', keys: ['↑', '↓'], label: 'Groups' },
    c && { id: 'step', keys: ['←', '→'], label: 'Clips' },
    // One that is held back has no picture here and is looked at in Finder.
    away(c) ? { id: 'finder', keys: ['O'], label: 'Show in Finder' } : plays(c) && !L.page.small && { id: 'play', keys: ['Space'], label: L.play && !L.play.el.paused ? 'Pause' : 'Play' },
    L.results && momentInHand() && { id: 'ask', keys: ['A'], label: 'Tell your agent' },
    ...(L.page.keys === 'list' ? [{ id: 'take', keys: ['Return'], label: 'Choose' }]
      : [c && { id: 'rename', keys: ['R'], label: 'Rename' }, c?.told && { id: 'hold', keys: ['H'], label: heldBack(c) ? 'Stop Holding Back' : 'Hold Back' }]),
    (L.play || L.results || L.page.from) && { id: 'back', keys: ['Esc'], label: 'Back' },
  ];
}
function command(id) {
  if (id === 'play') return play();
  if (id === 'ask') { stopPlay(); return L.askPanel(); }
  if (id === 'rename') return startRename();
  if (id === 'hold') return holdOrLetGo();
  if (id === 'finder') return showInFinder();
  if (id === 'save' && L.answering) return saveAnswer();
  if (id === 'save') return saveRename(L.el.querySelector('.lib-rename')?.value ?? '');
  if (id === 'step') return step(1);
  if (id === 'take') return L.page.reach(L.page.cur, L.page.open);
}
function startRename() {
  const c = chosenClip();
  if (!c) return;
  L.renaming = { id: c.id };
  L.page.draw();
}
const moreFacts = () => { if (!chosenClip()) return; L.factsOpen = !L.factsOpen; L.page.draw(); };
// One step back: out of what he types, what plays, what was found, the clips of the one he came from.
function back() {
  const { page } = L;
  if (L.renaming || L.answering) { L.renaming = L.answering = null; return true; }
  if (L.play) { stopPlay(); return true; }
  if (page.small && page.phase === 'one') return false;
  if (L.results) { dropResults(); page.clear(); page.returned(); return true; }
  if (!page.from) return false;
  L.narrow = {};
  refilter();
  return page.returned();
}
function step(d) {
  const of = middle();
  const to = clamp(of.at + d, 0, Math.max(0, of.clips.length - 1));
  L.page.keys = 'middle';
  if (to !== of.at) {
    of.take(to);
    L.factsOpen = false;
    stopPlay();
  }
  L.page.draw();
  reveal();
}
function onKey(ev) {
  const k = ev.key;
  if (L.renaming && ev.target.classList?.contains('lib-rename')) {
    if (k === 'Enter') { ev.preventDefault(); saveRename(ev.target.value); } else if (k === 'Escape') { ev.preventDefault(); L.page.back(); }
    return true;
  }
  if (L.answering && ev.target.classList?.contains('lib-answer-field')) {
    if (k === 'Enter') { ev.preventDefault(); saveAnswer(); } else if (k === 'Escape') { ev.preventDefault(); L.page.back(); }
    return true;
  }
  // With the keys in the list a clip is not in hand to be named or held back.
  const does = { ' ': play, o: showInFinder, f: moreFacts, ...(L.page.keys === 'list' ? {} : { r: startRename, h: holdOrLetGo, Enter: enter }) }[k.length === 1 ? k.toLowerCase() : k];
  if (does) { does(); return true; }
  if (k !== 'ArrowLeft' && k !== 'ArrowRight') return false;
  const d = k === 'ArrowLeft' ? -1 : 1;
  if (!ev.shiftKey) step(d); else { stepMoment(d); stopPlay(); L.page.draw(); }
  return true;
}
// Return on a clip used in the film goes to its first part on the main screen.
function enter() {
  const uses = chosenClip()?.film?.uses ?? [];
  if (uses.length) goTo(uses[0].scene);
}
