// Techniques: where each editing technique stands in the owner's own film, opened over the film and closed
// with Escape. It works as the Breakdown does (breakdown.js), in the Library's three boxes at the
// Library's own places (library.js layoutOf and drawChosen; it exports neither, so their values are
// copied), under the Library's one field:
//
//   Learned  the first group, where there is something: what came out of his own notes (learned.js). It has
//            the whole page beside the groups to itself
//   field    looks for a technique by its name, another name it has or what it is, as he types: the one
//            way to one that stands nowhere in his film, which is never listed
//   left     the groups only, each a heading with its count: In your film, In other versions (what only
//            versions that are not in the film have); with no version at all, In your footage. Under them
//            the owner's rules by how far each reaches (rules.js): SUGGESTED while something waits for his
//            answer, MY RULES (all his work), FILM RULES (this film); at the end of a rule's row how many
//            shots of the film as it stands break it. One is open
//   middle   the open group's techniques, the most telling first, each as the picture of the shot it stands
//            on with its name under it, whole, and in how many places it stands; what he looks for is names,
//            with the same count where it stands somewhere; a rule is the shots that break it, as pictures
//            under their version's name, the newest version first, with a shot's length under it where its
//            length is what breaks the rule; of a suggestion that rests on what he did, first the shots he
//            acted on
//   right    the chosen technique: the shot in hand large on top (its first until another is taken), Space
//            playing it there in its version, with its sound; then its name, what cut0 measured there or
//            what its agent calls it, what the technique does to who watches, its places as the Library's
//            strip of small pictures (eight at a time, the film's first), and its facts. "/" opens the one
//            panel, which asks an agent for the technique somewhere else. A rule: the shot in hand large,
//            the rule, its facts; a suggestion: asked as every question is (question.js), the rule, then the
//            words it rests on, then the answers on their numbers. The panel is also where a rule is written
//            and changed, and where a drop is taken back with the key that dropped it, while the page is open
//
// Reads, all from this daemon only: /api/board/techniques (where each stands, technique-places.mjs),
// /api/board/concepts (the guide: what each is and does; with a project where it was measured in the footage),
// /api/board/rules (rules.js), /api/board/media (the clips' names and shapes, and what plays), /api/board/shots
// and /api/board/preview (what Space plays), /api/board/stills (pictures), /api/board/asks and
// /api/board/lanes (what he asked for and who hears it). Its owner actions are `rule` (rules.js) and
// `ask_agent`.
import { h, fill } from './view.js';
import { sheet } from './live.js';
import { frameOf, frameBar, filmTitle, frameLine, viewsRow } from './frame.js';
import { groupsList, groupsReveal, groupsStep } from './groups.js';
import { fadeHead } from './fade.js';
import { MOVE, calmNow } from './motion.js';
import { setPicture } from './picture.js';
import { clipsById } from './clips.js';
import { nameOf } from './clip-name.js';
import { clipAsk } from './grid.js';
import { ASK_WIDE, renderAskPanel } from './chapters-ask.js';
import { fieldWords, hearerOf, receiverOf, refusalLine, waitsWords } from './kept.js';
import { createLearned } from './learned.js';
import { createRules, isRule, versionName, NEW, QUIET_MS } from './rules.js';
import { picturesIn, waiting } from './waiting.js';

// The Breakdown's own numbers on the Library's boxes: four pictures across, fewer when one would be
// under CELL_LEAST wide (a narrow window), 12 px between, a version's name over its shots as far from
// them as between two pictures, a name 6 px under its picture on lines
// of 14 (two at most), a line of words 24 high, a middle longer than its box fading out over its
// last 32 px (techniques.css).
const COLS = 4;
const CELL_LEAST = 64;
const GAP = 12;
const NAME_TOP = 6;
const NAME_LINE = 14;
const LINE_H = 24;
const FADE = 32;
// Two columns of names stand 24 apart; a kind's heading is 22 high, 10 under what is above it.
const COLUMN_GAP = 24;
const KIND_H = 22;
const KIND_TOP = 10;
// Names under no heading (the read gives no kind): up to ten a column stand whole; more rest
// folded, eight a column, then one line with the count of the rest.
const WHOLE = 20;
const FOLDED = 16;
// Under a kind's heading more than eight names rest folded: the first eight, then one line with
// the count of the rest, which unfolds that kind.
const KIND_SHOWN = 8;
// The Library's strip of moments: 40 high (56 beside an upright picture), 6 between.
const STRIP_H = 40;
const STRIP_H_UPRIGHT = 56;
const STRIP_GAP = 6;
// Of a technique's examples the strip shows eight at a time (the read gives 8): the eight the one
// in hand is among.
const STRIP_SHOWN = 8;
const STILLS_ASKED = 24;
// The panel where a rule is answered or written: as wide as the film's. Under a shot and over it
// the same space; a shot that would stand less high than this is left out.
const PANEL_WIDE = 400;
// A question's lines break as they do on the film (chapters.js WORDS).
const QUESTION_WIDE = 440;
const SHOT_LEAST = 88;
// The one line under that shot, and the space over it.
const SHOT_LINE = NAME_TOP + NAME_LINE;

let T = null;
export const techniquesOpen = () => !!T;

// After the log moved on, where the techniques stand is read again once it has been quiet this long.
const FOLLOW_MS = 900;

// The group that is learned.js's, and how an entry of it is named from outside: "learned:<id>".
const LEARNED = 'learned';

const list = (x) => (Array.isArray(x) ? x : []);
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const num = (n) => Math.round(Number(n) || 0).toLocaleString('en-US');
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const dayName = (d) => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(d ?? '')); return m ? `${Number(m[3])} ${MONTHS[Number(m[2]) - 1]} ${m[1]}` : null; };
const sec3 = (t) => Math.round(Math.max(0, Number(t) || 0) * 1000) / 1000;
const cap = (s) => { const t = String(s ?? ''); return t.charAt(0).toUpperCase() + t.slice(1); };
// A clip's shape, as the Library has it.
const shapeOf = (c) => (c?.width > 0 && c?.height > 0 ? c.width / c.height : 16 / 9);

// Opens Techniques over the board, on a rule or a suggestion of his when `rule` names one, on an entry of
// Learned when it is "learned:<id>" (on Learned itself when that one is gone).
// `closed` is called once it has gone.
export async function openTechniques({ api, project, title, rule = null, nameOf = () => null, closed = () => {} }) {
  if (T || !project) return;
  T = {
    api, project, title, closed, nameOf,
    concepts: null, places: null, items: null, rules: null, clips: new Map(), asked: new Set(), said: '',
    lists: [], list: null, open: 'film', section: null, back: null, chosen: 0, cell: 0, shot: 0, held: true, focus: 'tiles', play: null,
    // What he looks for; the range of a version being made to play, and those made; the panel that asks
    // for a technique (chapters-ask.js reads these names), what was asked already and who is there to hear it.
    q: '', want: null, made: new Map(), ask: { on: false, mode: 'ask', text: '', at: 0, line: null }, asks: [], lanes: null,
    // When a number key was last down.
    numbered: -Infinity,
    unfolded: false, open_kinds: new Set(), drawn: '', cells: new Map(), rows: [],
    stills: new Map(), queue: [], asking: false, imgs: new Map(), touched: new Set(),
  };
  const me = T;
  me.rules = createRules({ api, project, changed: () => { if (T === me) draw(); }, went: (key) => { if (T === me) goRule(key); } });
  me.learned = createLearned({ api, project, title, changed: () => { if (T === me) drawSoon(); }, techniqueAt: (...at) => (T === me ? techniqueAt(...at) : null), openTechnique });
  await styled();
  if (T !== me) return;
  build();
  addEventListener('keydown', onKey, true);
  addEventListener('resize', draw);
  me.wait = waiting(me.el, waitPlaces);
  draw();
  const q = new URLSearchParams({ project }).toString();
  // Drawn once, with everything read and the face loaded, so nothing jumps as a later read comes in.
  const failed = (e) => ({ failed: e });
  const guide = api.read(`/api/board/concepts?${q}`).catch(failed);
  const stands = api.read(`/api/board/techniques?${q}`).catch(failed);
  readAsks();
  const [concepts, places] = await Promise.all([
    guide, stands, Promise.all([guide, stands]).then(([c, t]) => readClips(me, clipsOf(c, t))), me.rules.load(), me.learned.load(), document.fonts?.ready,
  ]);
  if (T !== me) return;
  me.wait.done();
  const why = concepts?.failed ?? places?.failed;
  if (why || !Array.isArray(concepts?.concepts)) me.said = `The techniques could not be read. ${why?.line ?? ''}`.trim();
  me.concepts = Array.isArray(concepts?.concepts) ? concepts.concepts : [];
  me.places = places?.failed ? null : places;
  // It opens on what stands in his film, else in its other versions, else in his footage; with the
  // techniques not read, or none found, on the first of his rules.
  const first = me.rules.sections().flatMap((s) => s.rows).find((r) => !r.skip)?.key ?? null;
  const asked = rule && ['s:', 'r:'].map((k) => k + rule).find((k) => me.rules.find(k));
  me.lists = listsOf();
  const [own, entry] = String(rule ?? '').split(':');
  if (own === LEARNED) me.learned.open(entry);
  goRule(own === LEARNED ? LEARNED : asked || (me.lists.some((l) => l.key === LEARNED || l.items.length) ? null : first));
}
// Every clip a place or an example is on.
const clipsOf = (concepts, places) => [...new Set([
  ...[...list(places?.film), ...list(places?.other)].flatMap((t) => t.places.map((p) => p.clip)),
  ...list(concepts?.concepts).flatMap((c) => list(c.measured_examples).map((x) => x.asset)),
])];

export function closeTechniques() {
  if (!T) return;
  clearTimeout(again);
  clearTimeout(later);
  stopPlay();
  T.wait?.done();
  T.rules.end();
  T.learned.end();
  removeEventListener('keydown', onKey, true);
  removeEventListener('resize', draw);
  T.el?.remove();
  document.getElementById('board')?.removeAttribute('aria-hidden');
  const was = T;
  T = null;
  was.closed();
}

// The log moved on (app.js, from the live stream): the rules are read again (rules.js follow).
// Where the techniques stand too, once it has been quiet: an agent's new version brings its own.
let later = 0;
export function techniquesChanged() {
  if (!T) return;
  T.rules.follow();
  clearTimeout(later);
  later = setTimeout(followPlaces, FOLLOW_MS);
}
async function followPlaces() {
  const me = T;
  if (!me?.concepts || me.said) return;
  readAsks();
  me.learned.load().then(() => { if (T === me) drawSoon(); });
  const places = await me.api.read(`/api/board/techniques?${new URLSearchParams({ project: me.project })}`).catch(() => null);
  if (T !== me || !places || JSON.stringify(places) === JSON.stringify(me.places)) return;
  await readClips(me, clipsOf(null, places));
  if (T !== me || me.play) return;
  // What he has in hand stays in hand, wherever it stands now.
  const held = chosenConcept()?.id;
  const at = shownPlace()?.key;
  me.places = places;
  me.lists = listsOf();
  if (!isRule(me.open) && !me.lists.some((l) => l.key === me.open)) { goRule(null); return; }
  const now = me.lists.find((l) => l.key === me.open);
  const i = now?.items.findIndex((c) => c.id === held) ?? -1;
  if (i >= 0) { me.chosen = i; me.cell = Math.max(0, examplesOf(now.items[i]).findIndex((x) => x.key === at)); }
  draw();
}

const styled = () => sheet('techniques');

// The clips the examples and the rules' shots are of, for their names and shapes and what plays, asked by
// their ids, each once. What was read stands when a read fails; an example on a clip not read has no
// name and a wide shape.
async function readClips(me, ids) {
  const want = ids.filter((id) => !me.asked.has(id));
  for (const id of want) me.asked.add(id);
  const got = await clipsById(me.api, me.project, want, 'type,width,height,duration,label,label_source,file_name,name,url').catch(() => new Map());
  for (const id of want) me.clips.set(id, got.get(id) ?? null);
}
// Whether what is known of these clips is all that will be; those not asked yet are, and drawn when
// they come.
function clipsKnown(ids) {
  const me = T;
  if (ids.every((id) => me.clips.has(id))) return true;
  if (ids.some((id) => !me.asked.has(id))) readClips(me, ids).then(() => { if (T === me) drawSoon(); });
  return false;
}

// ---------- what is known ----------

const labelFor = (c) => String(c?.prefLabel ?? c?.label ?? c?.id ?? '');
const countOf = (c) => (c?.places ? c.n : Number(c?.measured_count) || 0);
const byName = (a, b) => labelFor(a).localeCompare(labelFor(b));
const examplesOf = (c) => c?.places ?? list(c?.measured_examples);
// An example on music has no picture: the media read says what its clip is.
const pictured = (ex) => T.clips.get(ex.asset)?.type !== 'audio';
// The example a technique's small picture is taken from: its first that has a picture.
const pictureExample = (c) => examplesOf(c).find(pictured) ?? null;

// A technique's kind: the first concept it names as broader, when the read gives one. The screen
// knows no kinds of its own.
const kindOf = (c) => (Array.isArray(c?.broader) && typeof c.broader[0] === 'string' && c.broader[0] ? c.broader[0] : null);
// A kind's heading: its own label when the read holds it, else its id as words.
function kindTitle(id) {
  const k = T.concepts.find((c) => c.id === id);
  return k ? labelFor(k) : cap(id.replace(/[-_]+/g, ' ').trim());
}
// The techniques: every concept the read gives, less one that is only a kind (others name it as
// broader, and it was not found): that one is a heading, not a technique.
function techniquesOf() {
  const kinds = new Set(T.concepts.map(kindOf));
  return T.concepts.filter((c) => !kinds.has(c.id) || countOf(c) > 0);
}
// The techniques that stand somewhere, as cut0 gives them (the most telling first): what the guide has
// on each, and its places as examples are given, a clip and its range, those in the film first.
function placed() {
  if (T.items?.places === T.places && T.items.concepts === T.concepts) return T.items;
  const guide = new Map(T.concepts.map((c) => [c.id, c]));
  const of = (group) => new Map(list(T.places?.[group]).map((t) => [t.concept, t]));
  const [film, other] = [of('film'), of('other')];
  const place = (id, where) => (p) => ({ asset: p.clip, from_s: p.in_s, to_s: p.out_s, still: p.still_s, where, at: p, key: `${id} ${p.version ?? p.scene} ${p.shot}` });
  const item = (id) => ({ ...(guide.get(id) ?? { prefLabel: cap(id.replace(/[-_]+/g, ' ')) }), id, n: (film.get(id) ?? other.get(id)).count, places: [...list(film.get(id)?.places).map(place(id, 'film')), ...list(other.get(id)?.places).map(place(id, 'other'))] });
  T.items = { places: T.places, concepts: T.concepts, film: apart([...film.keys()].map(item)), other: apart([...other.keys()].filter((id) => !film.has(id)).map(item)) };
  return T.items;
}
// One shot can have two techniques: each is shown by a picture of its own, where another of its places in the
// same group, as surely there, is on a clip not shown yet.
function apart(items) {
  const shown = new Set();
  for (const c of items) {
    const [first] = c.places;
    const i = shown.has(first.asset) ? c.places.findIndex((x) => x.where === first.where && x.at.measured === first.at.measured && !shown.has(x.asset)) : 0;
    if (i > 0) c.places.unshift(...c.places.splice(i, 1));
    shown.add(c.places[0].asset);
  }
  return items;
}
// The technique cut0 knows at a moment of a clip: one of those that stand in the left list, the most telling first, with
// which of its places it is. Null where it knows none; nothing is measured for it.
function techniqueAt(clip, from, to) {
  const least = Math.min(0.5, (to - from) / 2);
  for (const l of T.lists) {
    for (const c of l.items) {
      const cell = examplesOf(c).findIndex((x) => x.asset === clip && Math.min(to, x.to_s) - Math.max(from, x.from_s) >= least);
      if (cell >= 0) return { group: l.key, id: c.id, name: labelFor(c), cell };
    }
  }
  return null;
}
function openTechnique({ group, id, cell }) {
  openGroup(group, group);
  const i = T.list?.items.findIndex((c) => c.id === id) ?? -1;
  if (i < 0) return;
  choose(i);
  T.cell = cell;
  draw();
}
// What he looks for, by its name, then by another name it has, then by what it is; of each, those that
// stand somewhere first.
function foundBy(q) {
  const { film, other } = placed();
  const here = new Map([...film, ...other].map((c) => [c.id, c]));
  const word = q.toLowerCase();
  const rank = (c) => {
    const name = labelFor(c).toLowerCase();
    return name.startsWith(word) ? 0 : name.includes(word) ? 1 : list(c.altLabel).some((x) => String(x).toLowerCase().includes(word)) ? 2 : `${c.definition ?? ''} ${c.scopeNote ?? ''}`.toLowerCase().includes(word) ? 3 : 4;
  };
  const all = [...new Map([...techniquesOf(), ...here.values()].map((c) => [c.id, here.get(c.id) ?? c])).values()];
  return all.map((c) => [rank(c), here.has(c.id) ? 0 : 1, c]).filter(([n]) => n < 4).sort((a, b) => a[0] - b[0] || a[1] - b[1] || byName(a[2], b[2])).map(([, , c]) => c);
}
// A group's techniques by kind, kinds by name, a technique with no kind first under no heading;
// one block with no heading when the read gives no kind at all.
function blocksOf(items) {
  const by = new Map();
  for (const c of items) {
    const k = kindOf(c);
    if (!by.has(k)) by.set(k, { kind: k, title: k ? kindTitle(k) : '', items: [] });
    by.get(k).items.push(c);
  }
  const blocks = [...by.values()].sort((a, b) => a.title.localeCompare(b.title));
  for (const b of blocks) b.items.sort(byName);
  return blocks;
}

// The left list's groups of techniques (the rules under them are rules.js's): those in the film, then
// those only its other versions have; with neither, those measured in the footage itself. None until
// the reads are in, so nothing is said to be found or not found. What he looks for takes their place in the
// middle: names, as most of those have no picture to show.
function listsOf() {
  if (!T.concepts || T.said) return [];
  const group = (key, title, items, none = '') => {
    const pictures = items.some(pictureExample);
    const blocks = pictures ? [] : blocksOf(items);
    return { key, title, none, pictures, blocks, count: String(items.length), items: pictures ? items : blocks.flatMap((b) => b.items) };
  };
  const { film, other } = placed();
  const learned = T.learned.there() ? [{ ...group(LEARNED, 'Learned', []), count: T.learned.count() ? String(T.learned.count()) : '' }] : [];
  const groups = [film.length && group('film', 'In your film', film), other.length && group('other', 'In other versions', other)].filter(Boolean);
  if (groups.length) return [...learned, ...groups];
  return [...learned, group('found', 'In your footage', techniquesOf().filter((c) => countOf(c) > 0).sort((a, b) => countOf(b) - countOf(a) || byName(a, b)), 'Nothing analysed yet')];
}
const onLearned = () => T.open === LEARNED && !T.q && !!T.concepts;
const searchList = () => { const items = foundBy(T.q); return { key: 'search', title: '', none: 'No technique is called that.', pictures: false, blocks: [{ kind: null, title: '', items }], count: '', items }; };
// Whether a rule or a suggestion is in hand, rather than a technique.
const onRule = () => isRule(T.open) && !T.q;
const chosenConcept = () => (onRule() ? null : T.list?.items[T.chosen] ?? null);
// Whether the open group's names rest folded: many, under no heading, and not yet unfolded.
const folded = (list) => !T.unfolded && !list.pictures && list.items.length > WHOLE && list.blocks.length === 1 && !list.blocks[0].title;
// Whether a kind's names rest folded, and the names of a block as they stand.
const kindFolded = (b) => !!b.title && b.items.length > KIND_SHOWN && !T.open_kinds.has(b.kind);
const shownOf = (b) => (kindFolded(b) ? b.items.slice(0, KIND_SHOWN) : b.items);
// The shots that break the chosen rule, or that the words in the panel would catch, as examples are
// given: a clip and its range. Null while they or their clips are being read, unless others of the same
// rule stand there. Before them those he acted on, where a suggestion rests on such. Each stands `under`
// a label where it is not of the first kind shown.
function shotsNow() {
  if (!onRule()) return null;
  const { acted, shots, lengths, would } = T.rules.evidence(T.open);
  if (!shots) return null;
  if (!clipsKnown([...acted, ...shots].map((s) => s.clip))) return T.shotsOf === T.open ? T.shots : null;
  T.shotsOf = T.open;
  // The same version can be there twice: as he picked it, and as its file is now. A shot kept in no
  // version has its clip's name alone.
  const key = (s) => (s.changed_since ? `${s.version}:now` : s.version ?? s.clip);
  const shot = (s, id, under) => ({ asset: s.clip, from_s: s.in_s, to_s: s.out_s, id, version: key(s), of: s.version ? versionName(s) : (nameOf(T.clips.get(s.clip)) || 'One clip'), under, length: lengths ? seconds(s.out_s - s.in_s) : '', shot: s.shot });
  const breaks = would ? 'Shots that would break this rule' : 'Shots that break this rule';
  return [...acted.map((s, i) => shot(s, `${s.act}:${key(s)}:${s.shot ?? i}`, s.under)), ...shots.map((s) => shot(s, `${key(s)}:${s.shot}`, s.in_film ? breaks : 'In other versions'))];
}
const sayShot = (s) => (s.shot ? `Shot ${s.shot} of ${s.of}` : s.of);
// Where a place is: its shot or shots, and the version or, in a part that plays its own cut, the part.
const sayPlace = (p) => `${p.shots ? `Shots ${p.shots[0]} to ${p.shots[1]}` : `Shot ${p.shot}`}${p.label || p.part ? ` of ${p.label ? versionName(p) : p.part}` : ''}`;
const seconds = (s) => `${Math.round(s * 10) / 10}\u00a0s`;
// The place in hand, where the techniques are read from the versions (an example has none).
const shownPlace = () => { const x = examplesOf(chosenConcept())[T.cell]; return x?.at ? x : null; };
// The example whose picture stands large: the one in hand, when it has a picture; of a rule, the
// shot in hand.
function shownExample() {
  const ex = onRule() ? (T.held ? T.shots?.[T.shot] : null) : examplesOf(chosenConcept())[T.cell];
  return ex && pictured(ex) ? ex : null;
}

// ---------- pictures ----------

// Half a second from the middle of an example's range, kept inside the clip: in and out as numbers.
const STILL_S = 0.5;
const exKey = (ex) => `ex:${ex.asset}@${sec3(ex.from_s)}-${sec3(ex.to_s)}`;
function exampleAsk(ex) {
  // A place in a version is a shot: the picture Shots has for it.
  if (ex.at) return clipAsk(T.project, ex.asset, ex.still ?? ex.from_s, ex.to_s);
  const c = T.clips.get(ex.asset);
  const dur = Number(c?.duration);
  const a0 = Number(ex.from_s) || 0;
  const b0 = Number(ex.to_s) || a0;
  let a = sec3((a0 + b0) / 2);
  let b = sec3(a + STILL_S);
  const end = Number.isFinite(dur) && dur > 0 ? Math.floor(dur * 1000) / 1000 : b0 > a0 ? sec3(b0) : null;
  if (end != null) {
    b = Math.min(b, end);
    a = Math.min(a, sec3(Math.max(0, b - STILL_S)));
  }
  return { project: T.project, recipe: 'range', of: { asset: ex.asset, in: a, out: b } };
}
// The Library's way with a still: one the daemon is making (pending) or has queued (waiting) is
// asked again AGAIN_MS later, one that failed FAILED_MS later, one with none never; only what is
// drawn asks. What a drawing needs waits in the queue, in its lot (the group's pictures, or the
// chosen technique's strip), and each lot goes in its own ask once the page is drawn.
const AGAIN_MS = 1500;
const FAILED_MS = 15000;
function stillFor(key, ask, lot) {
  T.touched.add(key);
  const s = T.stills.get(key);
  if (s?.url || s?.status === 'none' || s?.status === 'asked' || (s && Date.now() < s.next)) return;
  T.stills.set(key, { url: null, status: 'asked', next: Infinity });
  T.queue.push({ key, ask, lot });
}
let again = 0;
// Sends what was queued, a lot at a time, 24 an ask. A still queued for a drawing since replaced
// (a technique stepped past) is forgotten, so only what is in view is asked.
async function askStills() {
  if (!T || T.asking || !T.queue.length) return;
  const me = T;
  me.asking = true;
  while (T === me && me.queue.length) {
    for (const q of me.queue) if (!me.touched.has(q.key)) me.stills.delete(q.key);
    me.queue = me.queue.filter((q) => me.touched.has(q.key));
    const batch = me.queue.filter((q) => q.lot === me.queue[0].lot).slice(0, STILLS_ASKED);
    if (!batch.length) break;
    me.queue = me.queue.filter((q) => !batch.includes(q));
    try {
      const r = await me.api.post('/api/board/stills', { stills: batch.map((b) => b.ask) });
      batch.forEach((b, i) => {
        const x = r?.stills?.[i];
        const now = Date.now();
        if (x?.status === 'ready' && typeof x.url === 'string' && x.url.startsWith('/media/still/')) me.stills.set(b.key, { url: x.url, status: 'ready' });
        else if (x?.status === 'none' || x?.status === 'refused') me.stills.set(b.key, { url: null, status: 'none' });
        else me.stills.set(b.key, { url: null, status: x?.status ?? 'failed', next: now + (['pending', 'waiting', 'not made'].includes(x?.status) ? AGAIN_MS : FAILED_MS) });
      });
    } catch {
      for (const b of batch) me.stills.set(b.key, { url: null, status: 'failed', next: Date.now() + FAILED_MS });
    }
    if (T === me) drawSoon();
  }
  me.asking = false;
  if (T === me) askLater();
}
// Drawn again when the soonest not-ready picture last drawn is due, so those in view ask again.
function askLater() {
  const me = T;
  const due = Math.min(...[...me.touched].map((k) => me.stills.get(k)).filter((x) => x && !x.url && x.status !== 'none' && Number.isFinite(x.next)).map((x) => x.next));
  clearTimeout(again);
  if (Number.isFinite(due)) again = setTimeout(() => { if (T === me) draw(); }, Math.max(200, due - Date.now() + 20));
}
// An example's picture in a place: a still from the middle of its range, so it shows the moment
// itself. One ask serves every place that shows the same example. None for an example on music.
function examplePicture(place, ex, lot) {
  if (!ex || !pictured(ex)) return { img: null, key: null };
  const key = exKey(ex);
  stillFor(key, exampleAsk(ex), lot);
  return { img: picture(place, key), key };
}
// One img per place and still, kept across drawings so a picture does not flash.
function picture(place, key) {
  const url = T.stills.get(key)?.url;
  if (!url) return null;
  const k = `${place}\u0000${key}`;
  let img = T.imgs.get(k);
  if (!img) {
    img = h('img', { class: 'tq-img', alt: '', decoding: 'async', draggable: 'false' });
    // It fades in when it arrives rather than popping; at once with Reduce motion.
    img.addEventListener('load', () => { if (!calmNow()) img.animate([{ opacity: 0 }, { opacity: 1 }], { duration: MOVE.picture, easing: 'ease-out' }); }, { once: true });
    img.src = url;
    T.imgs.set(k, img);
  }
  return img;
}
// What a place without its picture says to the shared picture (picture.js): whether one is coming
// (waiting) or never will (none).
const stillState = (key) => (!key || T.stills.get(key)?.status === 'none' ? 'none' : 'waiting');
// A picture's size in a square place of side cw, at its own shape.
const sizeIn = (cw, shape) => (shape >= 1 ? [cw, cw / shape] : [cw * shape, cw]);
let soon = 0;
function drawSoon() { if (!soon) soon = requestAnimationFrame(() => { soon = 0; draw(); }); }

// ---------- the page ----------

function build() {
  const el = h('section', { class: 'techniques', 'aria-label': 'Techniques' });
  const centre = h('div', { class: 'tq-centre scroll-fade' });
  centre.addEventListener('scroll', () => { drawTiles(); askStills(); }, { passive: true });
  const search = h('input', { class: 'field tq-search-field', type: 'text', placeholder: 'Search techniques', spellcheck: 'false', autocomplete: 'off', 'aria-label': 'Search techniques' });
  search.addEventListener('focus', () => { if (T) { T.focus = 'search'; drawSoon(); } });
  search.addEventListener('blur', () => { if (T?.focus === 'search') { T.focus = 'tiles'; drawSoon(); } });
  search.addEventListener('input', () => look(search.value));
  el.append(h('header', { class: 'tq-top' }), h('div', { class: 'tq-search' }, search, h('span', { class: 'frame-key', text: 'S' })), h('div', { class: 'tq-groups scroll-fade' }), centre, h('div', { class: 'learned' }),
    h('div', { class: 'tq-large' }), h('p', { class: 'tq-under', hidden: true }), h('div', { class: 'tq-words' }), h('div', { class: 'tq-commands' }), h('div', { class: 'chapters tq-ask' }));
  document.body.append(el);
  document.getElementById('board')?.setAttribute('aria-hidden', 'true');
  T.el = el;
  T.parts = { top: el.querySelector('.tq-top'), box: el.querySelector('.tq-search'), search, groups: el.querySelector('.tq-groups'), centre, large: el.querySelector('.tq-large'), learned: el.querySelector('.learned'), under: el.querySelector('.tq-under'), words: el.querySelector('.tq-words'), commands: el.querySelector('.tq-commands'), ask: el.querySelector('.tq-ask') };
}

// Where everything sits at a window W by H: the Library's three boxes, its one field above the list and
// the middle.
function layoutOf(W, H) {
  const fr = frameOf(W, H);
  const top = fr.top;
  const mid = Math.round(W / 2);
  const left = { x: fr.left, r: mid - 20 };
  const right = { x: mid + 20, r: fr.right };
  const end = fr.barTop - 24;
  const groupsW = Math.round(clamp(0.12 * W, 176, 200));
  const gx = left.x + groupsW + 28;
  const gw = left.r - gx - 14;
  const cols = clamp(Math.floor((gw + GAP) / (CELL_LEAST + GAP)), 3, COLS);
  const cw = Math.floor((gw - (cols - 1) * GAP) / cols);
  const below = top + 32 + 20;
  return { fr, top, left, right, end, bottom: fr.barTop - 20, groupsW, below, grid: { x: gx, y: below, w: gw, h: end - below }, cols, cw };
}
// What stands in while the techniques are read (waiting.js), at the places the commonest page has them:
// three headings at the left, two rows of pictures each with its name and count under it, and at the
// right a wide picture, its name, three lines of what it is, its strip of places and three facts.
const WAIT_HEADINGS = [0.55, 0.8, 0.45];
const WAIT_ROWS = 2;
const WAIT_STRIP = Math.round((STRIP_H * 16) / 9);
function waitPlaces(W, H) {
  const lay = layoutOf(W, H);
  const { grid, cols, cw } = lay;
  const out = WAIT_HEADINGS.map((k, i) => ({ line: [lay.left.x + 16, lay.below + 3 + i * 33, Math.round(k * (lay.groupsW - 32))] }));
  const pitch = cw + NAME_TOP + 2 * NAME_LINE + GAP;
  const rows = clamp(Math.floor((lay.end - grid.y + GAP) / pitch), 0, WAIT_ROWS);
  out.push(...picturesIn({ x: grid.x, y: grid.y, cols, cw, gap: GAP, pitch, rows, under: NAME_TOP, names: [0.6, 0.4] }));
  const rw = lay.right.r - lay.right.x;
  const ph = Math.round(Math.min(0.5 * H, (rw * 9) / 16));
  const x = lay.right.x;
  const y = lay.top + ph + 24;
  out.push({ pic: [x, lay.top, Math.round((ph * 16) / 9), ph] }, { line: [x, y, rw * 0.2] }, { line: [x, y + 20, rw * 0.6] }, { line: [x, y + 40, rw * 0.95] }, { line: [x, y + 58, rw * 0.4] });
  const n = Math.min(STRIP_SHOWN, Math.floor((rw + STRIP_GAP) / (WAIT_STRIP + STRIP_GAP)));
  for (let k = 0; k < n; k++) out.push({ pic: [x + k * (WAIT_STRIP + STRIP_GAP), y + 88, WAIT_STRIP, STRIP_H] });
  for (let i = 0; i < 3; i++) out.push({ line: [x, y + 152 + i * 24, 64] }, { line: [x + 104 + GAP, y + 152 + i * 24, rw * (0.4 - i * 0.08)] });
  return out;
}

function draw() {
  if (!T?.el) return;
  const W = innerWidth;
  const H = innerHeight;
  const lay = layoutOf(W, H);
  T.lay = lay;
  T.touched = new Set();
  T.lists = listsOf();
  // Nothing was found there after all, or the last of it is gone: the next group stands open.
  if (T.open === LEARNED && T.concepts && !T.learned.there()) T.open = T.section = (T.lists.find((l) => l.items.length) ?? T.lists[0])?.key ?? T.open;
  T.list = T.q && T.concepts && !T.said ? searchList() : T.lists.find((l) => l.key === T.open) ?? null;
  T.shots = shotsNow();
  T.shot = clamp(T.shot, 0, Math.max(0, (T.shots?.length ?? 0) - 1));
  T.chosen = clamp(T.chosen, 0, Math.max(0, (T.list?.items?.length ?? 0) - 1));
  // The example in hand is one of those read; with fewer than two there is no strip to be in.
  const n = examplesOf(chosenConcept()).length;
  T.cell = clamp(T.cell, 0, Math.max(0, n - 1));
  if (n < 2 && T.focus === 'strip') T.focus = 'tiles';
  // The film's name as on the film, then how many techniques were found; TECHNIQUES is said once, in
  // the row of views.
  const all = T.lists.reduce((sum, l) => sum + l.items.length, 0);
  const count = all ? `${num(all)} ${all === 1 ? 'technique' : 'techniques'}` : '';
  frameLine(T.parts.top, lay.fr, [filmTitle(T.title), h('span', { class: 'tq-count', text: count })], viewsRow('techniques'));
  Object.assign(T.parts.box.style, { left: `${lay.left.x}px`, top: `${lay.top}px`, width: `${lay.left.r - lay.left.x}px` });
  drawGroups(lay);
  if (onLearned()) T.learned.draw(T.parts.learned, lay.grid.x, lay.grid.y, lay.right.r - lay.grid.x, lay.end - lay.grid.y); else T.learned.hide();
  drawCentre(lay);
  drawRight(lay, H);
  drawAsk(lay);
  drawCommands(lay);
  T.wait?.draw();
  askStills();
  askLater();
}

// A button that keeps the keys where they are when pressed with the pointer.
const button = (props, ...kids) => h('button', { type: 'button', onmousedown: (ev) => ev.preventDefault(), ...props }, ...kids);

// The left list (groups.js): the groups of techniques, each a heading with its count and nothing set in
// under it; then the rules' sections (rules.js), one open at a time, as drawn (`whole` false) with no
// more of a long one than its window. None is open while he looks for something.
function groupsData(whole = true) {
  const alone = T.lists.map((l) => ({ key: l.key, heading: l.title, count: l.items.length || l.key === LEARNED ? l.count : '', alone: true }));
  const sections = T.concepts ? T.rules.sections() : [];
  return { sections: [...alone, ...(whole ? sections : sections.map((s) => (s.key === T.section || sections.length === 1 ? T.rules.window(s, T.open) : s)))], open: T.q ? null : T.section, chosen: T.q ? null : T.open };
}
function pressGroup(next) {
  if (T.rules.page(next.row)) { draw(); return; }
  if (next.row === NEW) { writeRule(); return; }
  if (next.row != null) { openGroup(next.row, next.open); return; }
  if (next.open !== undefined) { T.section = next.open; draw(); }
}
function drawGroups(lay) {
  const box = T.parts.groups;
  const data = groupsData(false);
  const list = groupsList(data, pressGroup, { label: 'Groups' });
  // At the end of a rule's row: how many shots break it as the film stands, in the red-orange of a
  // fault; or that he dropped it.
  // A closed section says it for its rules, in the place of how many they are.
  for (const s of data.sections) {
    const n = s.broken && list.querySelector(`.grp-strip:not(.open)[data-section="${CSS.escape(s.key)}"] .grp-count`);
    if (n) { n.className = 'grp-count tq-broken'; n.textContent = s.broken; }
  }
  for (const r of data.sections.flatMap((s) => s.rows ?? [])) if (r.broken || r.word) list.querySelector(`.grp-row[data-row="${CSS.escape(r.key)}"]`)?.append(h('span', { class: r.broken ? 'tq-broken' : 'tq-word', text: r.broken ?? r.word }));
  if (T.said) list.prepend(h('p', { class: 'tq-said', text: T.said }));
  const at = box.scrollTop;
  fill(box, [list]);
  box.scrollTop = at;
  Object.assign(box.style, { left: `${lay.left.x}px`, top: `${lay.below}px`, width: `${lay.groupsW}px`, maxHeight: `${lay.end - lay.below}px` });
  groupsReveal(box);
  fadeHead(box);
}

// ---------- the middle: the open group's techniques, or the shots that break a rule ----------

function drawCentre(lay) {
  const box = T.parts.centre;
  Object.assign(box.style, { left: `${lay.grid.x - 8}px`, top: `${lay.grid.y - 8}px`, width: `${lay.grid.w + 30}px`, height: `${lay.grid.h + 8}px` });
  const list = T.list;
  const rule = onRule();
  // While a rule's shots are being read the middle stays as it was.
  if (rule && !T.shots && box.dataset.rule === T.open) return;
  const show = rule ? (T.shots?.length ? 'tiles' : 'rule') : !list || onLearned() ? 'nothing' : !list.items.length ? 'none' : list.pictures ? 'tiles' : 'words';
  if (rule) box.dataset.rule = T.open; else delete box.dataset.rule;
  // Another group, or another way of showing it: from the top, with nothing of the last.
  const what = `${show} ${list?.key ?? T.open} ${T.q}`;
  if (T.drawn !== what) {
    T.drawn = what;
    T.cells.clear();
    box.replaceChildren();
    box.scrollTop = 0;
  }
  box.dataset.show = show;
  if (show === 'tiles') drawTiles();
  else if (show === 'words') drawWords(box, list);
  else if (show === 'none') box.replaceChildren(h('p', { class: 'tq-plain', 'data-none': list.key, text: list.none }));
  else if (show === 'rule') drawNoShots(box);
  else if (show === 'nothing') box.replaceChildren();
  // Longer than its box: it fades at its foot, with room under its last line to scroll it clear
  // of the fade (techniques.css). What fits is shown whole, with no fade.
  const last = box.lastElementChild;
  box.classList.toggle('long', !!last && last.offsetTop + last.offsetHeight > box.clientHeight);
  fadeHead(box);
}

// What the middle's pictures are: the open group's techniques, or the shots of the chosen rule
// under a line that says what they are (`head`). Each { id, name, count, of, ex }: the words under it (a
// shot's length, where that is what breaks the rule), and under a technique's in how many places it stands; `of` the version it stands in, whose name is
// over its shots; `apart` the line over them when they are not what the head says: those in versions
// that are not in the film, and what the rule would catch after what he did; its example, or none.
const standsIn = (c) => { const n = countOf(c); return `${num(n)} ${c.places ? 'place' : 'moment'}${n === 1 ? '' : 's'}`; };
function tilesNow() {
  if (!onRule()) return { head: null, at: T.chosen, pick: choose, all: T.list.items.map((c) => ({ id: c.id, name: labelFor(c), count: standsIn(c), ex: pictureExample(c) })) };
  const { acted, would } = T.rules.evidence(T.open);
  const head = acted.length ? T.shots[0].under : would ? 'Shots that would break this rule' : 'Shots that break this rule';
  return { head, at: T.held ? T.shot : -1, pick: takeShot, all: T.shots.map((s) => ({ id: s.id, name: s.length, of: s.of, apart: s.under === head ? null : s.under, version: s.version, says: sayShot(s), ex: pictured(s) ? s : null })) };
}
// A small picture: at the shape of the clip it comes from; the whole square place for one with none.
const tileSize = (t, cw) => (t.ex ? sizeIn(cw, shapeOf(T.clips.get(t.ex.asset))) : [cw, cw]);
// A name's width in one line as the page draws it under a picture: measured once in a hidden label
// of the same style (techniques.css).
const widths = new Map();
function widthOf(text) {
  if (widths.has(text)) return widths.get(text);
  const probe = T.el.querySelector(':scope > .tq-measure') ?? T.el.appendChild(h('span', { class: 'tq-cell-name tq-measure', 'aria-hidden': 'true' }));
  probe.textContent = text;
  const w = probe.getBoundingClientRect().width;
  widths.set(text, w);
  return w;
}
// The rows of pictures, each { i, n, top, y, tall, end }: its first item and how many, where its
// pictures start (under its version's name, `of`, when it is that version's first row, and that under
// one line at `apart` where another kind of shots begins), how high their place is and
// where the next row starts. A row has one line for its names, two when a name in
// it is wider than its picture's place, so no name is cut, and one more where a count stands under the
// names; every first line in a row stands on one baseline. Shots have no square place: their row is as high as its tallest, close under the name.
function rowsOf(items, cols, cw, from) {
  const rows = [];
  let y = from;
  for (let i = 0; i < items.length;) {
    const { of, version } = items[i];
    const alike = (x) => x?.version === version && x.apart === items[i].apart;
    let n = 1;
    while (n < cols && i + n < items.length && alike(items[i + n])) n++;
    const row = items.slice(i, i + n);
    const named = of && !alike(items[i - 1]);
    const top = y;
    const apart = items[i].apart && items[i - 1]?.apart !== items[i].apart ? y + (i ? GAP : 0) : null;
    if (apart !== null) y = apart + KIND_H + GAP;
    if (named) y += (i && apart === null ? GAP : 0) + NAME_LINE + GAP;
    const tall = of ? Math.max(...row.map((t) => tileSize(t, cw)[1])) : cw;
    const lines = (row.some((t) => widthOf(t.name) > cw) ? 2 : row.some((t) => t.name) ? 1 : 0) + (row.some((t) => t.count) ? 1 : 0);
    const end = y + tall + (lines ? NAME_TOP + NAME_LINE * lines : 0) + GAP;
    rows.push({ i, n, of: named ? of : null, apart, top, y, tall, end });
    i += n;
    y = end;
  }
  return rows;
}
const rowAt = (i) => T.rows.find((r) => i < r.i + r.n);
// How far the middle is scrolled to rest on a whole row with `least` scrolled away: the first
// row's start at or past it.
const restAt = (rows, least) => (rows.find((r) => r.top - 8 >= least)?.top ?? least + 8) - 8;

// The techniques as the Breakdown draws its things: only the rows in view in the page (so only they
// ask for a picture), each picture at its own shape with its foot on the row's line and its name
// under it in at most two lines, the chosen one in brackets.
function drawTiles() {
  const box = T?.parts.centre;
  if (!box || box.dataset.show !== 'tiles') return;
  const { head, at, all: items } = tilesNow();
  const { cols, cw } = T.lay;
  // Under their version's name shots stand on its left edge; a technique in the middle of its place.
  const inset = (t, pw) => (t.of ? 0 : (cw - pw) / 2);
  const space = box.firstChild ?? box.appendChild(h('div', { class: 'tq-space' }));
  let said = space.querySelector(':scope > .tq-kind:not(.tq-apart)');
  if (head && !said) said = space.appendChild(h('p', { class: 'tq-kind' }));
  if (said) said.textContent = head ?? '';
  const rows = rowsOf(items, cols, cw, head ? 8 + KIND_H + GAP : 8);
  T.rows = rows;
  T.tileAt = at;
  // As tall as its rows; taller than the box, as tall as lets the last row be scrolled clear of
  // the fade with a whole row at the top (the page adds FADE under it, techniques.css).
  const tall = rows.at(-1).end - GAP;
  space.style.height = `${tall > box.clientHeight ? restAt(rows, tall + FADE - box.clientHeight) + box.clientHeight - FADE : tall}px`;
  const want = new Set();
  const names = [];
  rows.forEach((row) => {
    if (row.end <= box.scrollTop || row.top >= box.scrollTop + box.clientHeight) return;
    if (row.apart !== null) names.push(h('p', { class: 'tq-kind tq-apart', style: { top: `${row.apart}px` }, text: items[row.i].apart }));
    if (row.of) names.push(h('p', { class: 'tq-of', style: { top: `${row.y - GAP - NAME_LINE}px` }, text: row.of }));
    for (let k = 0; k < row.n; k++) {
      const i = row.i + k;
      const c = items[i];
      want.add(c.id);
      let el = T.cells.get(c.id);
      if (!el) {
        el = h('div', { class: 'tq-cell', 'data-id': c.id, 'aria-label': c.says ?? null }, h('div', { class: 'tq-pic' }), h('div', { class: 'tq-cell-words' }, h('span', { class: 'tq-cell-name', text: c.name }), c.count ? h('span', { class: 'tq-cell-count', text: c.count }) : null));
        el.addEventListener('mousedown', (ev) => ev.preventDefault());
        el.addEventListener('click', () => { const now = tilesNow(); now.pick(now.all.findIndex((x) => x.id === c.id)); });
        T.cells.set(c.id, el);
      }
      Object.assign(el.style, { transform: `translate(${8 + k * (cw + GAP)}px, ${row.y}px)`, width: `${cw}px`, height: `${row.end - GAP - row.y}px` });
      const [pic, words] = el.children;
      const [name, count] = words.children;
      const [pw, ph] = tileSize(c, cw);
      const got = examplePicture(`tile:${c.id}`, c.ex, 'tiles');
      setPicture(pic, pw, ph, got.img, stillState(got.key));
      Object.assign(pic.style, { left: `${inset(c, pw)}px`, top: `${row.tall - ph}px` });
      words.style.top = `${row.tall + NAME_TOP}px`;
      if (name.textContent !== c.name) name.textContent = c.name;
      if (count && count.textContent !== c.count) count.textContent = c.count;
      name.classList.toggle('left', !!c.of);
      el.classList.toggle('chosen', i === at);
      if (el.parentNode !== space) space.append(el);
    }
  });
  for (const [id, el] of T.cells) if (!want.has(id)) { el.remove(); T.cells.delete(id); }
  for (const el of space.querySelectorAll(':scope > .tq-of, :scope > .tq-apart')) el.remove();
  space.append(...names);
  // The chosen mark: four corner marks round the chosen picture, as in the Library.
  const mark = space.querySelector(':scope > .tq-mark') ?? space.appendChild(h('div', { class: 'tq-mark' }, ...['tl', 'tr', 'bl', 'br'].map((k) => h('i', { class: k }))));
  mark.hidden = at < 0;
  if (at < 0) return;
  const [pw, ph] = tileSize(items[at], cw);
  const row = rowAt(at);
  const x = 8 + (at - row.i) * (cw + GAP) + inset(items[at], pw);
  const y = row.y + row.tall - ph;
  Object.assign(mark.style, { transform: `translate(${x - 4}px, ${y - 4}px)`, width: `${pw + 8}px`, height: `${ph + 8}px` });
}

// A group with no picture: its techniques' names in two columns, read down the first and then the
// second. With kinds, each kind's names stand under its heading and a kind is never split: the
// first column takes as many whole kinds as bring the two nearest the same height. With none, half
// the names stand in each; many of them rest folded, the first FOLDED and then one line with the
// count of the rest, which unfolds them when pressed or stepped past. Each column is half the box;
// where a name is longer than that and the longest of both still fit side by side, they share the
// box so that no name is cut.
function drawWords(box, list) {
  const blocks = list.blocks;
  let split;
  let rest = 0;
  if (blocks.length === 1 && !blocks[0].title) {
    const items = folded(list) ? blocks[0].items.slice(0, FOLDED) : blocks[0].items;
    rest = blocks[0].items.length - items.length;
    const half = Math.ceil(items.length / 2);
    split = [[{ title: '', items: items.slice(0, half) }], [{ title: '', items: items.slice(half) }]];
  } else {
    const tall = (bs) => bs.reduce((s, b, i) => s + (b.title ? KIND_H + (i ? KIND_TOP : 0) : 0) + (shownOf(b).length + (kindFolded(b) ? 1 : 0)) * LINE_H, 0);
    let best = 1;
    for (let k = 2; k <= blocks.length; k++) if (Math.abs(tall(blocks.slice(0, k)) - tall(blocks.slice(k))) < Math.abs(tall(blocks.slice(0, best)) - tall(blocks.slice(best)))) best = k;
    split = [blocks.slice(0, best), blocks.slice(best)];
  }
  const chosen = list.items[T.chosen].id;
  const at = box.scrollTop;
  const columns = split.map((bs) => h('div', { class: 'tq-col' }, ...bs.flatMap((b) => [
    b.title ? h('p', { class: 'tq-kind', 'data-kind': b.kind, text: b.title }) : null,
    ...shownOf(b).map((c) => button({ class: `tq-line hover-band${c.id === chosen ? ' chosen chosen-band' : ''}`, 'data-id': c.id, onclick: () => choose(T.list.items.findIndex((x) => x.id === c.id)) }, h('span', { class: 'tq-line-name', text: labelFor(c) }), c.places ? h('span', { class: 'tq-line-count', text: standsIn(c) }) : null)),
    kindFolded(b) ? button({ class: 'tq-more', 'data-kind': b.kind, onclick: () => { T.open_kinds.add(b.kind); draw(); } }, `and ${num(b.items.length - KIND_SHOWN)} more`) : null,
  ])));
  // Measured as the page draws them, every name in the strong weight, so a column keeps its width
  // whichever name is chosen.
  fill(box, [h('div', { class: 'tq-cols tq-measuring' }, ...columns), rest ? button({ class: 'tq-more', onclick: () => { T.unfolded = true; draw(); } }, `and ${num(rest)} more`) : null]);
  const both = box.querySelector('.tq-cols');
  const cols = [...both.children];
  if (!split[1].length || !split[1].some((b) => b.items.length)) { cols[0].style.width = `${T.lay.grid.w}px`; cols[1].remove(); both.classList.remove('tq-measuring'); box.scrollTop = at; return; }
  const room = T.lay.grid.w - COLUMN_GAP;
  const half = Math.floor(room / 2);
  const wide = () => cols.map((col) => Math.max(0, ...[...col.querySelectorAll('.tq-line-name, .tq-kind')].map((e) => e.scrollWidth + 1 + (e.nextElementSibling?.matches('.tq-line-count') && e.nextElementSibling.offsetWidth ? e.nextElementSibling.offsetWidth + 8 : 0))));
  let [w1, w2] = wide();
  // In a narrow window the names stand whole and where they stand is said at the right alone.
  if (w1 + w2 > room && box.querySelector('.tq-line-count')) { both.classList.add('tq-uncounted'); [w1, w2] = wide(); }
  const first = w1 + w2 <= room ? clamp(half, w1, room - w2) : half;
  cols[0].style.width = `${first}px`;
  cols[1].style.width = `${room - first}px`;
  both.classList.remove('tq-measuring');
  box.scrollTop = at;
}

// Keeps the chosen one in view with its words clear of the fade, scrolling only as far as it must
// and then on to a whole row or line: pictures by whole rows, names to where a line or heading of
// the chosen one's column starts, so what stands at the top is never cut through.
function reveal() {
  const box = T.parts.centre;
  if (box.dataset.show === 'tiles') {
    if (T.tileAt < 0) return;
    const row = rowAt(T.tileAt);
    const under = row.end - GAP + FADE - box.clientHeight;
    // Clear of the fade at the head once scrolled; the first row at the top unscrolled.
    if (row.top < box.scrollTop + FADE) box.scrollTop = row === T.rows[0] ? 0 : row.top - FADE;
    else if (under > box.scrollTop) box.scrollTop = restAt(T.rows, under);
    return;
  }
  const line = box.querySelector('.tq-line.chosen');
  if (!line) return;
  const r = line.getBoundingClientRect();
  const b = box.getBoundingClientRect();
  // Up: the chosen line at the top, under its kind's heading when it is the first of its kind.
  const head = line.previousElementSibling?.classList.contains('tq-kind') ? line.previousElementSibling : line;
  // Once scrolled, one whole line of the column stands above it, in the fade at the head.
  const above = head.previousElementSibling;
  if (r.top < b.top + (box.scrollTop ? FADE : 8)) box.scrollTop = Math.max(0, (above ?? head).offsetTop - 8);
  else if (r.bottom + FADE > b.bottom) {
    const least = box.scrollTop + r.bottom + FADE - b.bottom;
    box.scrollTop = [...line.parentNode.children].map((e) => e.offsetTop - 8).find((t) => t >= least) ?? least;
  }
}

// A rule no shot breaks: one pale line in their place. One nothing has measured says nothing here;
// its facts do.
function drawNoShots(box) {
  const x = T.rules.find(T.open);
  const { would, shots, read } = T.rules.evidence(T.open);
  const r = !would && x?.kind === 'rule' ? x.item : null;
  const line = !shots || !read ? null
    : r?.checked.length && !r.broken.length && r.kept ? (r.film_read ?? r.read ? `Kept in ${r.film_read ?? r.read}.` : 'No shot breaks it.') : null;
  box.replaceChildren(...(line ? [h('p', { class: 'tq-plain', 'data-none': 'rule', text: line })] : []));
}

// ---------- the right box: the example large, then the technique ----------

// The chosen technique's examples as the Library draws a clip's moments: small pictures in one row,
// each at its clip's own shape, as high as the Library's (less when they would not all fit `room`),
// the one in hand underlined. An example on music is the empty place. `exs` are the eight the one
// in hand is among, the first of them the technique's example number `from`.
function stripOf(exs, from, room, upright) {
  const shapes = exs.map((x) => shapeOf(T.clips.get(x.asset)));
  const mh = Math.min(upright ? STRIP_H_UPRIGHT : STRIP_H, (room - (exs.length - 1) * STRIP_GAP) / shapes.reduce((s, a) => s + a, 0));
  return h('div', { class: 'tq-strip', 'data-count': String(exs.length) }, ...exs.map((x, k) => {
    const i = from + k;
    const pic = button({ class: `tq-moment${i === T.cell ? ' on' : ''}`, 'data-example': String(i), 'data-asset': x.asset, onclick: () => take(i) });
    const got = examplePicture(`strip${i}`, x, 'strip');
    setPicture(pic, mh * shapes[k], mh, got.img, stillState(got.key));
    return pic;
  }));
}

// What an agent calls what it did there; only that it says so, where that is the technique's own name.
const bare = (x) => String(x).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
const saidOf = (c, said) => ([labelFor(c), c.id, ...list(c.altLabel)].some((x) => bare(x) === bare(said)) ? 'Its agent says so.' : `${cap(said)}, its agent says.`);
function drawRight(lay, H) {
  if (onRule()) return drawRule(lay);
  T.rules.draw(T.el, {});
  T.rules.drawAsked(T.el, {});
  const P = T.parts;
  P.under.hidden = true;
  const c = chosenConcept();
  const exs = examplesOf(c);
  const ex = shownExample();
  const rw = lay.right.r - lay.right.x;
  // The Library's rule for its chosen clip: as large as it can be at its own shape, the words
  // under it (wide) or beside it (upright, at most half the box wide), never down onto the commands.
  // A version's movie has the film's shape, whatever its shots have.
  const a = ex ? T.play?.shape ?? shapeOf(T.clips.get(ex.asset)) : 1;
  const upright = !!ex && a < 1;
  const uph = upright ? Math.max(120, Math.min(0.68 * H, lay.bottom - lay.top, (0.5 * rw - 32) / a)) : 0;
  const ww = upright ? rw - uph * a - 32 : rw;
  const kids = [];
  const dl = h('dl', { class: 'tq-rows' });
  const put = (k, v, id, long) => { if (v) dl.append(h('dt', { text: k }), h('dd', { class: long ? 'tq-long' : null, 'data-row': id, text: v })); };
  if (c) {
    const p = exs[T.cell]?.at ?? null;
    kids.push(h('p', { class: 'tq-name', text: labelFor(c) }));
    // At a place: what cut0 measured there, or what the agent that made it calls it. Nowhere: what it is.
    // Then what it does to who watches, from the guide.
    const line = p ? p.line ?? saidOf(c, p.said) : c.definition;
    if (line) kids.push(h('p', { class: 'tq-def tq-here', 'data-measured': p ? String(p.measured) : null, text: String(line) }));
    if (c.scopeNote) kids.push(h('p', { class: 'tq-def tq-does', text: String(c.scopeNote) }));
    const made = ex && T.want === ex.key ? 'Being made' : ex && T.made.get(ex.key)?.status === 'failed' && !T.clips.get(ex.asset)?.url ? 'It could not be made' : null;
    if (made) kids.push(h('p', { class: 'tq-def tq-made', text: made }));
    if (exs.length > 1) {
      const from = T.cell - (T.cell % STRIP_SHOWN);
      kids.push(stripOf(exs.slice(from, from + STRIP_SHOWN), from, ww, upright));
    }
    // Where the place in hand is, and which it is of all; of an example in the footage, which clip.
    // A place is counted among those of its group: the film's, or the other versions'.
    const { where } = exs[T.cell] ?? {};
    const alike = exs.filter((x) => x.where === where);
    if (p) put(where === 'film' ? 'In your film' : 'Other version', sayPlace(p), 'where', true);
    if (alike.length > 1) put(p ? 'Place' : 'Moment', `${num(alike.indexOf(exs[T.cell]) + 1)} of ${num(alike.length)}`, 'place');
    if (exs.length) put('Clip', nameOf(T.clips.get(exs[T.cell].asset)), 'clip');
    if (!p && countOf(c)) put('In your footage', standsIn(c), 'footage');
    const also = (Array.isArray(c.altLabel) ? c.altLabel : []).filter(Boolean);
    put('Also called', also.slice(0, 3).join(', '), 'also');
    const asked = askedOf(c);
    if (asked) {
      readLanes();
      put('Asked for', clockOf(asked.time), 'asked');
      const answer = words(asked.answers?.at(-1)?.text);
      if (answer) put('Answer', answer, 'answer'); else if (T.lanes?.list) put('Waits for', waitsWords(hearer(asked)), 'waits');
    }
    if (dl.childElementCount) kids.push(dl);
  }
  fill(P.words, kids, c?.id);
  P.words.dataset.id = c?.id ?? '';
  // No example with a picture: the words start at the top of the box.
  if (!ex) {
    P.large.style.display = 'none';
    P.large.replaceChildren();
    delete P.large.dataset.asset;
    Object.assign(P.words.style, { left: `${lay.right.x}px`, top: `${lay.top}px`, width: `${rw}px`, maxHeight: `${Math.max(0, lay.bottom - lay.top)}px` });
    T.wordsAt = { x: lay.right.x, y: lay.top, w: rw, foot: 0 };
    return;
  }
  let ph = uph;
  let wx = lay.right.x + uph * a + 32;
  let wy = lay.top;
  if (!upright) {
    Object.assign(P.words.style, { width: `${ww}px`, maxHeight: '' });
    ph = Math.max(80, Math.min(0.5 * H, lay.bottom - lay.top - P.words.scrollHeight - 24, rw / a));
    wx = lay.right.x;
    wy = lay.top + ph + 24;
  }
  Object.assign(P.words.style, { left: `${wx}px`, top: `${wy}px`, width: `${ww}px`, maxHeight: `${Math.max(0, lay.bottom - wy)}px` });
  T.wordsAt = { x: wx, y: wy, w: ww, foot: lay.top + ph };
  drawLarge(lay, ex, ph * a, ph);
}
function drawLarge(lay, ex, w, ph, y = lay.top) {
  const { large } = T.parts;
  large.style.display = '';
  Object.assign(large.style, { left: `${lay.right.x}px`, top: `${y}px` });
  const got = examplePicture('large', ex, 'strip');
  setPicture(large, w, ph, got.img, stillState(got.key));
  // What plays stands over the picture.
  const video = T.play?.el;
  if (video && video.parentNode !== large) large.append(video);
  large.dataset.asset = ex.asset;
}

// A rule: its words and its facts first, at the same place for every rule, or, of one to be answered, the
// question block (rules.js drawAsked); then the shot in hand large, then the panel of a rule he writes
// or changes, its bottom edge on the frame's. The picture has what room the others leave,
// the same for every shot of the rule, so stepping through them moves no word.
function drawRule(lay) {
  const P = T.parts;
  const x = T.rules.find(T.open);
  const ex = shownExample();
  const rw = lay.right.r - lay.right.x;
  T.wordsAt = null;
  const r = x?.kind === 'rule' ? x.item : null;
  const kids = [];
  if (r) {
    const dl = h('dl', { class: 'tq-rows' });
    for (const [k, v, id, long] of T.rules.facts(r)) dl.append(h('dt', { text: k }), h('dd', { class: long ? 'tq-long' : '', 'data-row': id, text: v }));
    kids.push(h('p', { class: 'tq-name tq-long', text: r.text }), dl);
  }
  fill(P.words, kids, T.open);
  P.words.dataset.id = T.open;
  Object.assign(P.words.style, { left: `${lay.right.x}px`, top: `${lay.top}px`, width: `${rw}px`, maxHeight: '' });
  const place = { x: lay.right.x, w: Math.min(PANEL_WIDE, rw), top: lay.top, bottom: lay.bottom, calm: calmNow() };
  const asked = T.rules.drawAsked(T.el, { ...place, w: Math.min(QUESTION_WIDE, rw) });
  const tall = T.rules.draw(T.el, place);
  const words = r ? P.words.scrollHeight : asked;
  const room = lay.bottom - lay.top - (words ? words + 24 : 0) - (tall ? tall + 24 : 0) - SHOT_LINE;
  const box = Math.min(room, (rw * 9) / 16);
  const shown = !!ex && box >= SHOT_LEAST;
  if (shown) {
    const a = shapeOf(T.clips.get(ex.asset));
    const ph = Math.min(box, rw / a);
    const y = lay.top + (words ? words + 24 : 0);
    drawLarge(lay, ex, ph * a, ph, y);
    P.under.textContent = `${sayShot(ex)}, ${seconds(ex.to_s - ex.from_s)}`;
    Object.assign(P.under.style, { left: `${lay.right.x}px`, top: `${y + ph + NAME_TOP}px`, width: `${rw}px` });
  } else {
    P.large.style.display = 'none';
    P.large.replaceChildren();
    delete P.large.dataset.asset;
  }
  P.under.hidden = !shown;
  P.words.style.maxHeight = `${Math.max(0, lay.bottom - lay.top - (tall ? tall + 24 : 0))}px`;
}

// ---------- asking for it ----------

const words = (x) => (typeof x === 'string' && x.trim() ? x.trim() : null);
const clockOf = (time) => { const d = new Date(time ?? NaN); return Number.isNaN(d.getTime()) ? null : d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }); };
// The sentence that is sent, before his own words: the technique by its name, so that the agent gets what
// it is with it (ask-techniques.mjs), and whether the film has one already.
const askWords = (c) => (examplesOf(c).some((x) => x.where === 'film') ? `Use this technique in another place too: ${labelFor(c)}.` : `Use this technique in the film: ${labelFor(c)}.`);
// What he asked for of this technique and is not done yet, the newest.
const askedOf = (c) => T.asks.filter((a) => String(a.text ?? '').startsWith('Use this technique ') && String(a.text).includes(`: ${labelFor(c)}.`)).at(-1) ?? null;
function readAsks() {
  const me = T;
  me.api.read(`/api/board/asks?${new URLSearchParams({ project: me.project, status: 'open', limit: '500' })}`).then((r) => { if (T === me) { me.asks = list(r?.asks).sort((a, b) => Date.parse(a.time) - Date.parse(b.time)); drawSoon(); } }, () => {});
}
// The chats there are, read when who hears him is first to be said, and again each time the panel opens.
function readLanes() {
  if (T.lanes) return;
  const me = T;
  me.lanes = { list: null };
  me.api.read('/api/board/lanes').then((r) => { if (T === me && Array.isArray(r?.lanes)) { me.lanes = { list: r.lanes }; drawSoon(); } }, () => {});
}
// Who hears it: the chat that made the version in hand while it is there, else the next that asks cut0.
const hearer = (ask) => hearerOf(ask, { lanes: T.lanes?.list ?? [], project: T.project, nameOf: T.nameOf });
const makerHears = () => { const { lane } = shownPlace()?.at ?? {}; return receiverOf({ lane, lanes: T.lanes?.list ?? [], project: T.project, nameOf: T.nameOf }); };
function openAsk() {
  if (!chosenConcept() || T.ask.on) return;
  stopPlay();
  T.lanes = null;
  Object.assign(T.ask, { on: true, text: '', at: 0, line: null, busy: false });
  readLanes();
  draw();
  T.parts.ask.querySelector('.chapter-ask-field')?.focus();
}
function closeAsk() {
  if (!T?.ask.on || T.ask.busy) return;
  T.ask.on = false;
  T.parts.ask.querySelector('.chapter-ask-field')?.blur();
  draw();
}
async function sendAsk() {
  const me = T;
  const c = chosenConcept();
  const { ask } = me;
  if (!c || !ask.on || ask.busy) return;
  ask.busy = true;
  ask.line = null;
  const to = makerHears();
  try {
    await me.api.act([{ op: 'ask_agent', project: me.project, text: [askWords(c), words(ask.text)].filter(Boolean).join(' '), ...(to.kind === 'maker' ? { lane: shownPlace().at.lane } : {}) }]);
    if (T !== me) return;
    ask.busy = false;
    closeAsk();
    readAsks();
  } catch (e) {
    if (T !== me) return;
    ask.busy = false;
    ask.line = refusalLine(e);
    draw();
    me.parts.ask.querySelector('.chapter-ask-field')?.focus();
  }
}
const ASK_ON = { askSend: () => sendAsk(), askCancel: () => { if (document.hasFocus()) closeAsk(); }, askRedraw: () => draw(), askStep: () => {}, askTo: () => {}, verdictPick: () => {}, runStop: () => {} };
// The one panel (chapters-ask.js) in the right box, its bottom edge over the commands; beside an upright
// picture where it would cover it. Of the words, only those that stand whole above it stay.
function drawAsk(lay) {
  const box = T.parts.ask;
  const c = T.ask.on && T.wordsAt ? chosenConcept() : null;
  if (!c) { T.ask.on = false; renderAskPanel(box, T, ASK_ON, null, { calm: calmNow() }); return; }
  const { x, y, w, foot } = T.wordsAt;
  const at = (left, wide) => renderAskPanel(box, T, ASK_ON, {}, { about: labelFor(c), to: { name: null }, calm: calmNow(),
    place: { x: left, y: lay.top, w: Math.min(ASK_WIDE, wide), most: lay.bottom - lay.top }, exchanges: [{ state: 'answered', answer: askWords(c) }] });
  let panel = at(lay.right.x, lay.right.r - lay.right.x);
  if (x > lay.right.x && parseFloat(panel.style.top) < foot + GAP) panel = at(x, w);
  panel.setAttribute('aria-label', 'Ask for this technique');
  const field = panel.querySelector('.chapter-ask-field');
  field.placeholder = T.lanes?.list ? fieldWords(makerHears()) : 'Add words';
  field.setAttribute('aria-label', field.placeholder);
  const room = parseFloat(panel.style.top) - GAP - y;
  const told = T.parts.words;
  told.style.maxHeight = `${Math.max(0, room)}px`;
  while (told.lastChild && told.scrollHeight > room) told.lastChild.remove();
}

// ---------- play ----------

function stopPlay() {
  if (T) T.want = null;
  if (!T?.play) return;
  T.play.el.pause();
  T.play.el.remove();
  T.play = null;
}
// What Space plays: the thing in the large picture, while it shows, where it has a movie or cut0 can make one.
const playable = () => { const ex = T.parts.large.style.display === 'none' ? null : shownExample(); return ex && (T.clips.get(ex.asset)?.url || ex.at?.version) ? ex : null; };
// Plays a range of a movie in the large picture's place, from its start; it stops at its end, or with
// Space or Escape. A version's movie is shown at its own shape.
function run(url, from, to, own = false) {
  const el = h('video', { class: 'tq-video', playsinline: true, preload: 'auto' });
  el.src = url;
  const over = () => { if (T?.play?.el === el) { stopPlay(); drawSoon(); } };
  el.addEventListener('loadedmetadata', () => {
    el.currentTime = Math.min(from, Math.max(0, (el.duration || from) - 0.1));
    if (own && T?.play?.el === el && el.videoWidth > 0 && el.videoHeight > 0) { T.play.shape = el.videoWidth / el.videoHeight; drawSoon(); }
  }, { once: true });
  el.addEventListener('timeupdate', () => { if (to > from && el.currentTime >= to) over(); });
  el.addEventListener('ended', over);
  T.play = { el };
  el.play().catch(() => { el.muted = true; el.play().catch(() => {}); });
  draw();
}
// Space plays what is in hand: an example in the footage its own range; a place in a version that
// version there, with its sound, from where its technique can be heard or seen coming in. Where the version
// has no movie cut0 makes that piece of it first; where that cannot be, the shot's own range plays.
async function play() {
  if (T.play) { stopPlay(); draw(); return; }
  const me = T;
  const ex = playable();
  if (!ex || me.want === (ex.key ?? null) && ex.key) return;
  const raw = () => { const url = me.clips.get(ex.asset)?.url; if (url) run(url, Number(ex.from_s) || 0, Number(ex.to_s) || 0); };
  if (!ex.at?.version || ex.at.as_picked) return raw();
  me.want = ex.key;
  draw();
  const got = await pieceOf(me, ex).catch(() => null);
  if (T !== me || me.want !== ex.key) return;
  me.want = null;
  me.made.set(ex.key, got ?? { status: 'failed' });
  if (got) run(got.url, got.from, got.to, true); else { raw(); draw(); }
}
const FAILED = new Set(['failed', 'refused', 'none', 'gone']);
const PIECE_MS = 1500;
// Whether a signed address has run out, or will within a few seconds.
const ranOut = (url) => { const e = Number(new URL(url, location.href).searchParams.get('exp')); return e > 0 && e * 1000 < Date.now() + 5000; };
// The movie of a place and where it is in it: { url, from, to }. A followed version's own movie, when the
// read places its shots in it; else the piece cut0 makes of it. null when there is none.
async function pieceOf(me, ex) {
  const had = me.made.get(ex.key);
  if (had?.url && !ranOut(had.url)) return had;
  const p = ex.at;
  const read = await me.api.read(`/api/board/shots?${new URLSearchParams({ project: me.project, version: p.version, limit: '2000' })}`);
  const shots = list(read?.shots);
  const [s, last] = [shots[p.shot - 1], shots[(p.shots?.[1] ?? p.shot) - 1]];
  if (!s || !last || typeof s.film_in_s !== 'number') return null;
  const early = typeof p.play_from_s === 'number' ? Math.max(0, p.from_s - p.play_from_s) : 0;
  const lasts = Math.max(0.5, (typeof p.to_s === 'number' ? p.to_s : last.film_out_s) - p.from_s);
  if (read.preview?.status === 'ready' && read.preview.url && typeof s.movie_in_s === 'number') {
    const from = Math.max(0, s.movie_in_s - early);
    return { url: read.preview.url, from, to: s.movie_in_s + lasts };
  }
  // What cut0 makes of a version is its shots end to end, less those it has no clip of.
  const held = (x) => typeof x.film_in_s === 'number' && typeof x.film_out_s === 'number' && !x.missing && !x.unusable;
  const start = shots.slice(0, p.shot - 1).filter(held).reduce((n, x) => n + x.film_out_s - x.film_in_s, 0);
  const most = shots.filter(held).reduce((n, x) => n + x.film_out_s - x.film_in_s, 0);
  const ask = { project: me.project, recipe: 'range', of: { branch: p.version, in: sec3(Math.max(0, start - early)), out: sec3(Math.min(most, start + lasts)) } };
  let r = await me.api.post('/api/board/preview', ask);
  while (T === me && me.want === ex.key) {
    if (r?.status === 'ready' && typeof r.url === 'string') return { url: r.url, from: 0, to: 0 };
    if (!r?.id || FAILED.has(r.status) || r.status === 'ready') return null;
    await new Promise((go) => setTimeout(go, PIECE_MS));
    r = r.status === 'not made' || r.status === 'waiting' ? await me.api.post('/api/board/preview', ask) : await me.api.read(`/api/board/preview/${encodeURIComponent(r.id)}`);
  }
  return null;
}

// ---------- choosing ----------

// A technique chosen in the middle: its first example in hand, the keys on the techniques. One
// past the fold unfolds the names.
function choose(i) {
  if (i < 0) return;
  if (i !== T.chosen) { T.chosen = i; T.cell = 0; stopPlay(); }
  if (i >= FOLDED && folded(T.list)) T.unfolded = true;
  // One past a kind's fold unfolds that kind.
  const c = T.list?.items?.[i];
  const b = c && !T.list.pictures ? T.list.blocks.find((x) => x.items.includes(c)) : null;
  if (b && kindFolded(b) && b.items.indexOf(c) >= KIND_SHOWN) T.open_kinds.add(b.kind);
  leaveField();
  T.focus = 'tiles';
  draw();
  reveal();
}
const leaveField = () => { if (document.activeElement === T.parts.search) T.parts.search.blur(); };
// An example taken in hand, the keys on the strip.
function take(i) {
  if (i !== T.cell) { T.cell = i; stopPlay(); }
  leaveField();
  T.focus = 'strip';
  draw();
}
// A shot of the chosen rule taken in hand.
function takeShot(i) {
  if (i < 0 || !T.shots?.length) return;
  if (i !== T.shot || !T.held) { T.shot = i; T.held = true; stopPlay(); }
  draw();
  reveal();
}
function step(d) {
  if (onRule()) return takeShot(T.held ? clamp(T.shot + d, 0, (T.shots?.length ?? 1) - 1) : 0);
  if (T.focus === 'strip') return take(clamp(T.cell + d, 0, examplesOf(chosenConcept()).length - 1));
  const n = T.list?.items.length ?? 0;
  if (n) choose(clamp(T.chosen + d, 0, n - 1));
}
// Another group opened in the middle, its first technique chosen; or a rule, its first shot in hand.
function openGroup(key, section = T.section) {
  if ((key === T.open && !T.q) || !(T.lists.some((l) => l.key === key) || T.rules.find(key))) return;
  dropSearch();
  T.ask.on = false;
  T.open = key;
  T.section = section;
  T.shot = 0;
  // While something is to be answered no shot is in hand until he takes one: the panel stands alone.
  T.held = !key.startsWith('s:');
  T.rules.choose(isRule(key) ? key : null);
  T.chosen = 0;
  T.cell = 0;
  T.focus = 'tiles';
  T.unfolded = false;
  T.open_kinds = new Set();
  stopPlay();
  draw();
}
// What he types is looked for as he types it; with nothing typed the open group is back.
function look(text) {
  const q = text.trim();
  if (q === T.q) return;
  stopPlay();
  // A rule in hand steps aside, and is back when he gives up.
  if (isRule(T.open)) T.rules.choose(q ? null : T.open);
  T.q = q;
  Object.assign(T, { chosen: 0, cell: 0, unfolded: false });
  draw();
}
function dropSearch() {
  if (T.parts.search.value) T.parts.search.value = '';
  if (T.q) { Object.assign(T, { q: '', chosen: 0, cell: 0, unfolded: false }); if (isRule(T.open)) T.rules.choose(T.open); }
  leaveField();
}
function stepGroup(d) {
  const to = groupsStep(groupsData(), d);
  if (to) openGroup(to.row, to.open);
}
// The panel for a new rule, or for the rule that is chosen; what was chosen before is come back to.
function writeRule() {
  if (T.rules.busy()) return;
  stopPlay();
  if (T.open !== NEW) T.back = [T.open, T.section];
  T.open = NEW;
  T.focus = 'tiles';
  T.shot = 0;
  T.held = false;
  T.rules.choose(NEW);
  draw();
}
function changeRule() {
  if (T.rules.find(T.open)?.kind !== 'rule') return;
  T.rules.write(T.open);
  draw();
}
// A panel that stands for as long as its row is chosen: a suggestion to answer, or one dropped.
const standing = (panel) => panel?.mode === 'take' || panel?.mode === 'dropped';
function leavePanel() {
  T.rules.close();
  if (T.open === NEW) goRule(T.back?.[0], T.back?.[1]);
  else draw();
}
// To a rule, a suggestion or a group by its name, its section open; with none, to the first of the
// techniques.
function goRule(key, section) {
  const own = T.lists.some((l) => l.key === key);
  const to = key && (T.rules.find(key) || own) ? key : T.lists[0]?.key ?? 'film';
  T.open = null;
  openGroup(to, T.lists.some((l) => l.key === to) ? to : section ?? T.rules.sections().find((s) => s.rows.some((r) => r.key === to))?.key ?? T.section);
  if (!T.open) { T.open = to; draw(); }
}
// Return steps into the strip, where there is more than one example to step through.
function enter() {
  if (examplesOf(chosenConcept()).length > 1) take(T.cell);
}

// ---------- commands and keys ----------

// What can be done with a rule: while the field has the keys, only its own two.
function ruleCommands() {
  const { panel } = T.rules;
  const x = T.rules.find(T.open);
  if (panel?.typing) return [panel.text && { id: 'done', keys: ['Return'], label: 'Then 1 or 2' }, { id: 'back', keys: ['Esc'], label: 'Back' }];
  const shots = T.shots?.length > (T.held ? 1 : 0) && { id: 'step', keys: ['←', '→'], label: 'Shots' };
  const playing = playable() && { id: 'play', keys: ['Space'], label: T.play ? 'Stop' : 'Play' };
  if (panel && !standing(panel)) return [shots, playing, { id: 'words', keys: ['/'], label: panel.mode === 'new' ? 'Words' : 'Other words' }, { id: 'back', keys: ['Esc'], label: 'Back' }];
  const rules = { id: 'groups', keys: ['↑', '↓'], label: 'Rules' };
  if (panel?.mode === 'take') return [rules, shots, playing, { id: 'words', keys: ['/'], label: 'In your words' }];
  if (panel) return [rules, playing, { id: 'new', keys: ['N'], label: 'New rule' }];
  return [rules, shots, x && { id: 'change', keys: ['Return'], label: 'Change or drop rule' }, playing || { id: 'new', keys: ['N'], label: 'New rule' }];
}
// At most four and the way back: where what can be done makes five, the groups' arrows give way and keep
// working, as on Shots.
function drawCommands(lay) {
  const bar = (cmds) => frameBar(T.parts.commands, lay.fr, cmds.filter(Boolean), command, `${T.open} ${chosenConcept()?.id} ${T.rules.panel?.mode}`);
  if (T.ask.on) return bar([{ id: 'send', keys: ['Return'], label: 'Send' }, { id: 'back', keys: ['Esc'], label: 'Close' }]);
  if (onLearned()) {
    const own = T.learned.commands().filter(Boolean);
    const out = own.some((c) => c.keys.includes('Esc'));
    return bar([!out && { id: 'groups', keys: ['↑', '↓'], label: 'Groups' }, ...own, !out && T.learned.plays() && { id: 'back', keys: ['Esc'], label: 'Back' }]);
  }
  if (T.focus === 'search') return bar([T.list?.items.length && { id: 'results', keys: ['Return'], label: 'Techniques' }, { id: 'back', keys: ['Esc'], label: 'Back' }]);
  if (onRule()) return bar(ruleCommands());
  const c = chosenConcept();
  const playing = playable() && { id: 'play', keys: ['Space'], label: T.play ? 'Stop' : 'Play' };
  const ask = c && { id: 'ask', keys: ['/'], label: 'Ask for it' };
  const cmds = T.focus === 'strip'
    ? [{ id: 'step', keys: ['←', '→'], label: 'Places' }, playing, ask]
    : [T.lists.length > 0 && { id: 'groups', keys: ['↑', '↓'], label: 'Groups' }, T.list?.items.length > 1 && { id: 'step', keys: ['←', '→'], label: 'Techniques' },
      examplesOf(c).length > 1 && { id: 'examples', keys: ['Return'], label: 'Places' }, playing, ask];
  const all = cmds.filter(Boolean);
  bar([...(all.length > 4 ? all.filter((x) => x.id !== 'groups') : all), (T.play || T.q || T.focus === 'strip') && { id: 'back', keys: ['Esc'], label: 'Back' }]);
}
function command(id) {
  if (id === 'groups') return stepGroup(1);
  if (onLearned() && id !== 'back') return T.learned.command(id);
  if (id === 'step') return step(1);
  if (id === 'examples') return enter();
  if (id === 'play') return play();
  if (id === 'back') return escape();
  if (id === 'ask') return openAsk();
  if (id === 'send') return sendAsk();
  if (id === 'results') return toResults();
  if (id === 'new') return writeRule();
  if (id === 'change') return changeRule();
  if (id === 'words') return T.rules.edit();
  if (id === 'done') return T.rules.done();
}
// From the field to what was found.
function toResults() { T.parts.search.blur(); T.focus = 'tiles'; draw(); }
// Escape goes one step back: it stops what plays, else leaves the field or the panel or the strip, else
// gives up what he looked for, else closes the view.
function escape() {
  if (T.learned.plays()) { T.learned.back(); draw(); return; }
  if (T.ask.on) { closeAsk(); return; }
  if (T.focus === 'search' && !T.q) { T.parts.search.blur(); T.focus = 'tiles'; draw(); return; }
  if (T.play) { stopPlay(); draw(); return; }
  if (onRule() && T.rules.panel && (!standing(T.rules.panel) || T.rules.panel.typing || T.rules.panel.text)) {
    if (standing(T.rules.panel)) { T.rules.choose(T.open); draw(); } else leavePanel();
    return;
  }
  if (T.focus === 'strip') { T.focus = 'tiles'; draw(); return; }
  if (T.want) { stopPlay(); draw(); return; }
  if (T.q) { dropSearch(); T.focus = 'tiles'; draw(); return; }
  closeTechniques();
}
function onKey(ev) {
  if (!T) return;
  // The panel that asks reads its own keys (chapters-ask.js).
  if (T.ask.on && ev.target instanceof HTMLInputElement) return;
  // While Techniques is open every key is its own; nothing reaches the main screen.
  ev.stopPropagation();
  if (ev.metaKey || ev.ctrlKey || ev.altKey) return;
  const k = ev.key;
  if (T.learned?.ends()) { ev.preventDefault(); return; }
  if (ev.target === T.parts.search) {
    if (ev.isComposing || !['Enter', 'Escape', 'ArrowDown'].includes(k)) return;
    ev.preventDefault();
    if (k === 'Escape') escape(); else toResults();
    return;
  }
  // While he types every key is the field's, but Return and Escape.
  if (T.rules.typing()) {
    if (ev.isComposing || !['Enter', 'Escape'].includes(k)) return;
    ev.preventDefault();
    if (k === 'Escape') escape(); else T.rules.done();
    return;
  }
  if (k === '/' && !onRule()) { ev.preventDefault(); openAsk(); return; }
  if (k.toLowerCase() === 's' && !ev.shiftKey && T.concepts && !T.said) { ev.preventDefault(); stopPlay(); T.parts.search.focus(); T.parts.search.select(); return; }
  if (k === '/' && T.rules.panel?.mode !== 'dropped') { ev.preventDefault(); if (!T.rules.panel) T.rules.write(T.open); T.rules.edit(); return; }
  if (onRule() && T.rules.panel && /^[1-3]$/.test(k)) {
    ev.preventDefault();
    // Held down, or pressed again at once, it is one press: the key comes up and half a second passes.
    const quick = ev.repeat || ev.timeStamp - T.numbered < QUIET_MS;
    T.numbered = ev.timeStamp;
    if (!quick) T.rules.answer(Number(k));
    return;
  }
  if (k.toLowerCase() === 'n' && !ev.shiftKey && T.focus !== 'strip' && T.concepts && !T.rules.failed) { ev.preventDefault(); writeRule(); return; }
  if (onLearned() && k !== 'Escape' && T.learned.key(k)) { ev.preventDefault(); return; }
  if (!['Escape', ' ', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Enter'].includes(k)) return;
  ev.preventDefault();
  if (k === 'Escape') return escape();
  if (k === ' ') return play();
  if (k === 'ArrowLeft') return step(-1);
  if (k === 'ArrowRight') return step(1);
  // In the strip only Left, Right, Space and Escape do anything, as its commands say.
  if (T.focus === 'strip') return;
  if (k === 'ArrowUp') return stepGroup(-1);
  if (k === 'ArrowDown') return stepGroup(1);
  if (onRule()) return T.rules.panel ? undefined : changeRule();
  enter();
}
