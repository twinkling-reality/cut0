// The short brief an agent starts with: who it is here, the rulings of the owner's that stand, the shots
// and parts that have to stay, what they wait for, and where the rest is. A few lines that fit whatever
// the film holds: what is nearest to the work goes first, the rest is counted, with one address to read
// it all at. What it says is what the brief tool says, as the same key may read it.
//
// Of a film that was sent to them it says more, so that a chat that never saw it can go on: what they said to the newest
// cut, what was left unfinished, what was tried and what is decided (stands.mjs), each with the one address that has all of it.
import path from 'node:path';
import { askedLine, asksOutOf } from '../asks-out.mjs';
import { keepOutSaid } from '../keep-out.mjs';
import { FILM } from '../scenes.mjs';
import { formatClock } from '../clock.mjs';
import { MEASURES, KEPT, checkWordsClass } from '../learning.mjs';
import { keepsOf } from '../keeps.mjs';
import { filmSaid } from '../presence.mjs';
import { footageKnown } from '../happenings.mjs';
import { knownLine, knownOf } from '../known.mjs';
import { SEEN, notLooked, notLookedLine } from '../not-looked.mjs';
import { footageHere } from '../footage-here.mjs';
import { readStoryPlanSummary, storyPlanBriefLine } from '../story-plan.mjs';
import { reachOf, versionPicked } from './news.mjs';
import { readSentFilmTimeline } from '../sent-films.mjs';
import { saidOnly } from '../kept-in-film.mjs';
import { stretchesOf } from '../stretches.mjs';
import { listKey } from '../work-folders/version-file.mjs';
import { leaningsOf, pullOf } from '../leaning.mjs';
import { RUN_LINE } from './ask.mjs';
import { outgrown, toldBefore } from '../learned.mjs';
import { forBrief, shortLines } from '../like-before.mjs';
import { lovedBefore } from '../loved.mjs';
import { ownerRulesOf } from '../owner-rules.mjs';
import { littleLine } from '../room.mjs';
import { saidSo } from '../whose-words.mjs';
import { OF_MOMENTS, WANTS, saysHowLong, saysItStays, themes } from './stands.mjs';
import { MOST_TITLE, clock, listed, plural, round2, safeWords } from './words.mjs';

// The most words a brief holds, and what each kind of line may take of them. A helper's is the part that
// holds for whatever it makes.
export const MOST_BRIEF = 320;
const SHARE = { rules: 112, leans: 50, stays: 60, moments: 45, asks: 45, news: 60 };
// With something they liked in another film each gives some of its room to that.
const withLiked = (s) => ({ ...s, loved: 45, rules: s.rules - 24, stays: s.stays - 16, asks: s.asks - 10, news: s.news - 16 });
// The same with what they liked and turned down by its place in the film: whoever builds an ending has to have it, a helper too.
const withPlaces = (s) => ({ ...s, places: 78, rules: s.rules - 24, leans: s.leans - 10, stays: s.stays - 8, asks: Math.max(0, s.asks - 10), news: Math.max(0, s.news - 14) });
// Of those places so many are always there, each with so many of the reasons for which they turned it down.
const SURE = Object.freeze({ places: 3, reasons: 1 });
const HELPER = { rules: 84, leans: 50, stays: 45, moments: 30, asks: 0, news: 0 };
// The same where they asked for something of the film as a whole.
const WITH_WANTS = { rules: 80, leans: 40, wants: 90, stays: 45, moments: 35, asks: 35, news: 30 };
// Of a film they were sent: the most letters of the whole, under 1,200 tokens, and what each kind of line has of them at the
// least. What is over goes to those that have more to say, in this order.
export const MOST_PAGE = 4780;
const LEAST = { last: 750, left: 640, older: 330, asks: 160, rules: 480, places: 620, wants: 460, stays: 420, moments: 220, tried: 260, decided: 420, leans: 200, news: 200, loved: 200 };
const RULING = 150;
const PLAN_NEW_MS = 24 * 3600000; // a plan of today is not told as one nothing was made of
const MOST_PARTS = 6;
const RULES = new Set(['rule', 'rejection', 'correction']);
export const wordsIn = (text) => (String(text).match(/\S+/g) ?? []).length;

const floor = (s) => formatClock(Math.max(0, s), { hours: true, floor: true });
// The first lines that fit in so many words, one at least.
function within(lines, words) {
  let left = words;
  let n = 0;
  for (const l of lines) { left -= wordsIn(l.text ?? l); if (n && left < 0) break; n++; }
  return lines.slice(0, n);
}
// A line whose words are put together once somebody asks for them: of hundreds of rules a few are told.
const lineLater = (make, more) => { let text; return { ...more, get text() { return (text ??= make()); } }; };
// What holds beyond this film (far) has a third of the room, the second line and every third one after it, however much was
// said of this one. The lines as they get their room, each with its place among those that have it (at).
function shared(lines) {
  let near = 0; let far = 0;
  for (const [at, l] of lines.entries()) {
    Object.assign(l, { at, turn: l.far ? 1 + 3 * far : near + Math.ceil(near / 2) });
    if (l.far) far += 1; else near += 1;
  }
  return [...lines].sort((a, b) => a.turn - b.turn);
}

// A line with the record it is of, by the id it begins with.
const lineOf = (text) => { const id = /^- ([a-z]+\d+) /.exec(text)?.[1]; return { text, ...(id ? { id, event: Number(id.replace(/\D/g, '')) } : {}) }; };

export function createBrief({ store, graph, follows, news, carries, aside, stands, little = () => null }) {
  const { plain, quoted } = safeWords(carries);
  const db = store.db;
  const keeps = keepsOf(store);
  const q = {
    pick: db.prepare("SELECT id, scene, max(event) AS event FROM precedents WHERE project = ? AND kind = 'pick' AND status = 'standing' AND author = 'owner' AND scene IS NOT NULL AND decision IS NULL GROUP BY scene ORDER BY event DESC LIMIT 20"),
    video: db.prepare("SELECT 1 FROM asset_paths p JOIN assets a ON a.id = p.asset WHERE p.project = ? AND a.type = 'video' LIMIT 1"),
    since: db.prepare('SELECT DISTINCT s.name FROM branches b LEFT JOIN scenes s ON s.project = b.project AND s.id = b.scene WHERE b.project = ? AND b.time > ?'),
    waits: db.prepare("SELECT p.id FROM posts p WHERE p.lane = ? AND p.project = ? AND p.kind = 'decision' AND p.superseded_by IS NULL AND NOT EXISTS (SELECT 1 FROM answers a WHERE a.post = p.id) ORDER BY p.event DESC LIMIT 21"),
  };

  // One ruling as a line: what it is, and the words it stands on. older: a rule on the same thing that they made before it. noes: those to
  // single moments that hold, as they are named (stands.mjs).
  function rulingLine(r, older = null, noes = new Map()) {
    const p = store.getPrecedent(r.id);
    const by = r.voice === 'owner' ? '' : `, passed on by ${plain(p?.relayed_by ?? 'another chat')}${p?.words?.kind === 'paraphrase' ? ' in its own words' : ''}`;
    const what = r.kind === 'rejection' ? (r.scope === 'kind' ? `no to ${quoted(r.kind_of, MOST_TITLE)}` : r.scope === 'rule' ? 'a no' : noes.has(r.id) ? `no to ${noes.get(r.id)}` : `no to ${p?.rejected?.map((x) => plain(x.id ?? 'one item')).slice(0, 3).join(', ') || 'one item'}`) : r.kind === 'correction' ? 'a correction' : 'a rule';
    return `- ${r.id} (${what}${by}${r.scene && r.scene !== FILM ? `, for part ${r.scene}` : ''}${reachOf(r.level)})${r.words ? `: ${quoted(r.words.text, RULING)}` : ''}${older ? ` Earlier ${saidSo(older)} ${quoted(older.words.text, 90)} (${older.id}): where the two differ, this one holds.` : ''}`;
  }
  // What the words of a rule are about, read once for all it is held against.
  const saidIn = (() => { const kept = new Map(); return (text) => { if (kept.size > 2000) kept.clear(); if (!kept.has(text)) kept.set(text, { themes: themes(text), long: saysHowLong(text), leans: leaningsOf(text) }); return kept.get(text); }; })();
  // Whether two rules are about one thing: both say how long it may be, they go against each other by plain words, or have two words in common.
  const ofOneThing = (a, b) => { if (!a.words || !b.words) return false; const [x, y] = [saidIn(a.words.text), saidIn(b.words.text)]; return (x.long && y.long) || Boolean(pullOf(x.leans, y.leans, { film: true })) || [...x.themes].filter((w) => y.themes.has(w)).length > 1; };

  // film: what they said of its cuts is told apart (stands.mjs), so that a no to one shot is not among the rules.
  function rulings(project, scene, { film = false } = {}) {
    const { list } = graph.rulingsFor(project, scene);
    const one = (r) => r.kind === 'rejection' && r.scope === 'item';
    const noes = film ? new Map() : aside(project, 'What they said of single moments', () => stands.momentNoes(project, graph.reader())) ?? new Map();
    const mine = list.filter((r) => RULES.has(r.kind) && r.status === 'standing' && !r.overridden_here && !(film && one(r)) && noes.get(r.id) !== null);
    // A no to a kind of thing stands first, then what is said of this part, of this film, and of everything they make; a no
    // to one thing says the least of what is made next.
    const near = (r) => (one(r) ? 4 : r.kind === 'rejection' ? 0 : scene && r.scene === scene ? 1 : (r.level ?? 'work') === 'work' ? 2 : 3);
    const at = (r) => Number(r.id.slice(1)) || 0;
    mine.sort((a, b) => near(a) - near(b) || at(b) - at(a));
    // Of two rules on one thing the newer is told, with the older one in it.
    const older = new Map();
    for (const r of film ? mine : []) {
      if (r.kind === 'rejection' || [...older.values()].includes(r)) continue;
      const o = mine.find((x) => x !== r && x.kind !== 'rejection' && x.scene === r.scene && at(x) < at(r) && ofOneThing(r, x) && !older.has(x) && ![...older.values()].includes(x));
      if (o) older.set(r, o);
    }
    for (const o of older.values()) mine.splice(mine.indexOf(o), 1);
    let told = null;
    const saidAbove = (text) => (told ??= new Set([...mine, ...older.values()].map((r) => plain(r.words?.text).toLowerCase()).filter(Boolean))).has(plain(text).toLowerCase());
    const reader = graph.reader();
    const ids = new Set(list.map((r) => r.id));
    // A rule taken as a check alone: cut0's own words for it, when no ruling above says it.
    const checks = store.checksFor(project).filter((c) => !c.overridden_here).map((c) => {
      const d = db.prepare('SELECT * FROM checks WHERE id = ?').get(c.id);
      const text = d && reader.ruleSeen(d.project, checkWordsClass(db, d)) ? JSON.parse(d.data).text : undefined;
      const from = d?.precedent ? store.getPrecedent(d.precedent) : null;
      if (from && (ids.has(from.id) || !reader.ruleSeen(from.project, from.class))) return null;
      if (text && saidAbove(text)) return null;
      return { ...lineOf(`- ${c.id} (a rule cut0 measures${reachOf(c.level)}): ${text ? quoted(text, RULING) : plain(MEASURES[c.measure]?.says(c.condition) ?? c.measure)}`), far: c.level !== 'work' };
    }).filter(Boolean);
    // A rule they went against twice since they gave it: said with it, for the agent to ask them.
    const since = new Map((aside(project, 'What they did against a rule since', () => outgrown(store, project, reader, { plain, quoted, who: 'they' })) ?? []).map((x) => [x.rule, ` ${x.line} Ask them whether it still holds.`]));
    const lines = [...mine.map((r) => lineLater(() => `${rulingLine(r, older.get(r), noes)}${since.get(r.id) ?? ''}`, { id: r.id, event: at(r), far: near(r) === 3 })), ...checks];
    return { lines, older: [...older.values()].map((r) => r.id) };
  }

  function stays(project, scene, say, reader, film = null) {
    const under = scene ? new Set([...store.scenesUnder(project, scene), ...store.scenesAround(project, scene)]) : null;
    const on = (c) => !under || !c.scene || c.scene === FILM || under.has(c.scene);
    const near = (c) => (scene && c.scene === scene ? 0 : c.scene && c.scene !== FILM ? 1 : 2);
    const all = keeps.standing(project).filter(on).sort((a, b) => near(a) - near(b) || b.event - a.event);
    const words = (c) => (c.text && (!c.private || reader.seen(project, 'P')) ? ` ${quoted(c.text, 80)}` : '');
    const said = saidOnly(store, project, reader).filter((c) => !film || !stands.noSince(film, c));
    // What they said is to stay, before what they said they like.
    if (film) said.sort((a, b) => saysItStays(b.text) - saysItStays(a.text));
    const kept = [...all.filter((c) => c.measure === KEPT), ...said];
    const locked = all.filter((c) => c.measure !== KEPT);
    // What they said not to touch, by the clock of the cut they said it of: where a part of the film has the name, as far
    // as this chat works on it.
    const byName = new Map(store.sceneRows(project).filter((r) => r.status === 'live').flatMap((r) => [[listKey(r.name), r.id], [listKey(r.id), r.id]]));
    const mine = (name) => { const id = byName.get(listKey(name)); return !under || !id || under.has(id); };
    const whole = aside(project, 'What they said not to touch', () => stretchesOf(store).standing(project).filter((x) => reader.seen(project, x.private ? 'P' : 'D') && x.parts.some(mine)).reverse()) ?? [];
    // A stretch, a part, then a shot: a film with all three says each.
    const name = film && plain(film.newest.name);
    const now = new Map((film && whole.length ? aside(project, 'What they said not to touch', () => stands.stretchNow(film, reader)) ?? [] : []).map((x) => [x.id, x]));
    const span = (x) => (!x ? '' : x.from_s === null ? ` It is not in ${name} as it was.` : ` In ${name} it is at ${floor(x.from_s)} to ${floor(x.to_s)}${x.whole ? '' : ', with another sound under it'}.`);
    const seen = (c) => { const s = film && c.said ? stands.playsAt(film, c) : null; return s === null ? '' : ` In ${name} at ${floor(s)}.`; };
    const line = (c) => (c.was ? `- ${c.id} (do not touch, it stays whole as it is): ${c.clock} of ${plain(c.film)}, ${c.shots.length === 1 ? `shot ${c.shots[0]}` : `shots ${c.shots[0]} to ${c.shots.at(-1)}`} in ${listed(c.parts.map((p) => quoted(p, MOST_TITLE)))}.${words(c)}${span(now.get(c.id))}`
      : c.said ? `- ${c.id} (${c.least_s ? 'they said yes to this moment' : 'keep this shot whole, said in the chat'}): ${round2(c.in_s)} to ${round2(c.out_s)} s of ${c.clip}, anywhere in the film.${words(c)}${seen(c)}`
      : c.measure === KEPT
      ? `- ${c.id} (${c.least_s ? 'they said yes to this moment' : 'keep this shot whole'}): ${say.clip(c) ?? 'a shot of a clip they hold back from agents'}, ${c.scene ? `in part ${c.scene}` : 'anywhere in the film'}${say.liked(c)}.${words(c)}`
      : `- ${c.id} (locked): ${say.part(c.scene)}, as it stands in ${c.version}.${words(c)}`);
    const lines = [];
    for (let i = 0; i < Math.max(whole.length, locked.length, kept.length) && lines.length < 12; i++) lines.push(...[whole[i], locked[i], kept[i]].filter(Boolean).map(line));
    return { lines, whole: whole.length, kept: kept.length, locked: locked.length };
  }

  function counted(project, reader, scenes) {
    return aside(project, 'Who and what is seen', () => filmSaid(store, project, reader, { safe: plain, scenes })) ?? [];
  }

  // The cut the person has: what stands in the film now, whatever parts the story has kept from earlier tries.
  function newestCut(project, reader, planned = []) {
    let cut;
    try { cut = readSentFilmTimeline(store, project, { lists: true }); } catch { return null; }
    if (!cut.sent || !cut.shots.length) return null;
    const names = cut.parts.map((p) => quoted(p.name, MOST_TITLE)).filter(Boolean);
    const some = names.length > MOST_PARTS ? `${names.slice(0, MOST_PARTS).join(', ')} and ${names.length - MOST_PARTS} more` : names.join(', ');
    // The parts of the story an earlier try left behind: they are not in the film now, whatever they hold.
    // A part cut from another part's list has that one in it: credits that run over the outtakes.
    const here = new Set(cut.parts.flatMap((p) => [listKey(p.name), ...(p.list ? [listKey(path.basename(p.list).replace(/\.tsv$/i, ''))] : [])]));
    const rows = store.sceneRows(project).filter((r) => r.status === 'live' && r.id !== FILM);
    const out = rows.filter((r) => !here.has(listKey(r.name)) && !rows.some((x) => x.parent === r.id) && reader.seen(project, r.class)).map((r) => quoted(r.name, MOST_TITLE)).filter(Boolean);
    const gone = out.length ? ` Not in it, and so not in the film now: ${out.slice(0, MOST_PARTS).join(', ')}${out.length > MOST_PARTS ? ` and ${out.length - MOST_PARTS} more` : ''}.` : '';
    // Told by the plan of the story already, in this order.
    const same = planned.length === cut.parts.length && planned.every((p, i) => listKey(p) === listKey(cut.parts[i].name));
    return `The newest cut the person was sent is ${plain(cut.name)}, ${floor(cut.duration_s)} long, of ${names.length === 1 ? 'one part' : `${names.length} parts`}${same ? ', as planned' : `: ${some}`}.${gone} Every cut: cut0://sent-films/${project}.${cut.told ? ` They were told: ${quoted(cut.told, 160)}` : ''}`;
  }

  // Whether nothing was made of a plan for a day: no version and no cut since has a part of it, or, where it names none, there is none since.
  function planUnused(project, plan) {
    if (Date.now() - Date.parse(plan.time) < PLAN_NEW_MS) return false;
    const named = new Set((plan.parts ?? []).map((p) => listKey(p.name)));
    const has = (name) => !named.size || named.has(listKey(name ?? ''));
    if (q.since.all(project, plan.time).some((b) => has(b.name))) return false;
    const cut = aside(project, 'The newest cut', () => readSentFilmTimeline(store, project));
    return !(cut?.sent && cut.date > plan.time && cut.parts.some((p) => has(p.name)));
  }

  // The page of a film they were sent, put together from blocks: { head, lines: [{ id?, event?, text }], more(n) }, each with as many of its
  // lines as there is room for. First what each has at the least (least: so many lines, whatever they take), then the rest of the room in the order of LEAST.
  function fitted(blocks, room) {
    const long = (b) => b.lines.slice(0, b.n).reduce((n, l) => n + l.text.length + 1, 0) + (b.n < b.lines.length ? b.more(b.lines.length - b.n, b.n).length + 1 : 0);
    const all = () => blocks.reduce((n, b) => n + b.head.length + 1 + long(b), 0);
    for (const b of blocks) { b.n = 0; do b.n++; while (b.n < b.lines.length && long({ ...b, n: b.n + 1 }) <= LEAST[b.key]); b.n = Math.min(Math.max(b.n, b.least), b.lines.length); }
    const order = Object.keys(LEAST).map((k) => blocks.find((b) => b.key === k)).filter(Boolean);
    for (const b of [...order].reverse()) while (b.n > b.least && all() > room) b.n--;
    for (const b of order) while (b.n < b.lines.length && all() + b.lines[b.n].text.length < room) b.n++;
    return blocks;
  }

  // { text, told }: told, the owner's decisions it puts in words ({ ref, event }).
  function of({ project, lane, scene = null, scope = null, helper = false, fresh = [] }) {
    const reader = graph.reader();
    const say = news.names(project, reader);
    const p = store.getProject(project);
    const on = scope?.scene ?? scene;
    // What there is to tell of the cuts they were sent; for a helper only where what has to stay stands now.
    const film = aside(project, 'Where the film stands', () => stands.gather(project, reader));
    const page = !!film && !helper;
    const wants = page ? [] : stands.wantsOf(project, film, reader);
    const loved = helper ? [] : aside(project, 'What they liked in another film', () => lovedBefore(store, project, { plain, quoted: (t) => quoted(t, RULING) })) ?? [];
    const usual = wants.length ? { ...WITH_WANTS, ...(helper ? { asks: 0, news: 0 } : {}) } : helper ? HELPER : SHARE;
    // How often they said no alone tells nobody what to do otherwise: of such a place the foot of the page names the way to ask.
    const judged = aside(project, 'What they liked and turned down by its place', () => forBrief(store, project, { reader, telling: true }));
    const roomy = loved.length ? withLiked(usual) : usual;
    const share = judged ? withPlaces(roomy) : roomy;
    const told = [];
    let left = []; // of what was decided since, what has no room here
    const out = [`cut0 keeps the record of this film, ${project}, titled ${quoted(p?.title ?? project, MOST_TITLE)}. ${helper ? `The chat that started you is ${lane} there` : `This chat is ${lane} there`}${on ? `, on ${say.part(on)}` : scope?.thread ? `, on the thread ${scope.thread}` : ''}.`];
    const plan = aside(project, 'The plan of the story', () => readStoryPlanSummary(store, project, { reader }));
    const unused = !!plan && planUnused(project, plan);
    const planLine = storyPlanBriefLine(store, project, { reader, plain, quoted, when: plan ? clock(plan.time) : null, unused });
    const cut = newestCut(project, reader, planLine && !unused ? plan?.parts?.map((x) => x.name) ?? [] : []);
    // A plan nothing was made of comes after the cut they have.
    out.push(...(unused ? [cut, planLine] : [planLine, cut]).filter(Boolean));
    const everything = `cut0://md/${project}/brief`;
    const blocks = [];
    const block = (key, head, lines, more, least = 1) => { if (lines.length) blocks.push({ key, head, lines, more, least, n: page ? 0 : Math.max(least, within(lines, share[key]).length) }); };

    const parts = page ? stands.sections(film, reader, lane) : [];
    // A no whose reason stands here in any case (places, below) is not told again among what is decided and the rulings. One whose reason is only
    // counted there is, and whatever waits to be done is always told where it was said.
    const byReason = new Set((judged?.places ?? []).slice(0, SURE.places).flatMap((x) => x.not.slice(0, SURE.reasons).flatMap((n) => n.of)).filter((id) => judged.by_reason.has(id)));
    const single = (lines) => lines.filter((l) => !byReason.has(l.id));
    const put = (keys, pick = (lines) => lines) => { for (const x of parts) if (keys.includes(x.key)) { const lines = pick(x.lines); if (lines.length) block(x.key, x.head, lines, (n) => `${n} more: ${x.more}`); else if (!x.lines.length) out.push(x.head); } };
    put(['last', 'left', 'older']);

    const asks = helper ? [] : graph.openAsks(project, { lane, scene: on });
    const askLines = asks.map((a) => ({ id: a.id, event: Number(a.id.slice(1)), text: `- ${a.id} (${clock(a.time)}): ${a.shot_back ? news.asking(a, say, 'the owner').replace(/^the owner asks for /, '') : `${quoted(a.text, RULING)}${a.means ? ` ${a.means}` : ''}`}` }));
    const waitsFor = () => block('asks', `The owner waits for ${plural(asks.length, 'answer')} (answers_asks with its id, in propose or board_post):`, askLines, (n) => `${n} more are in lane_resume.`);
    if (page) waitsFor();

    const r = rulings(project, on, { film: page });
    block('rules', "The owner's standing rulings, nearest to this work first:", shared(single(r.lines)), (n) => `${n} more ${n === 1 ? 'is' : 'are'} at cut0://precedents/${project}.`, Math.min(2, new Set(r.lines.map((l) => l.far)).size));
    // How they want it, by what comes back in what they said and did: before anything is cut. A part whose name they keep to themselves is in the cut by its id.
    const under = on && on !== FILM ? new Set([...store.scenesUnder(project, on), ...store.scenesAround(project, on)].flatMap((id) => [id, store.sceneRow(project, id)?.name ?? id].map(listKey))) : null;
    const leans = aside(project, 'What they ask for again and again', () => toldBefore(store, project, reader, { plain, quoted, short: page, parts: under && ((name) => under.has(listKey(name))) }));
    if (leans) block('leans', leans.head, leans.lines, (n) => `${n} more: cut0://learning/${project}.`);
    if (judged) block('places', 'What they liked and turned down, by its place in the film. Before you make one, ask taste:', shortLines(judged.places, { quoted, letters: 76, most: SURE.reasons, ids: false }).map((text) => ({ text })), (n) => `${n} more: taste.`, Math.min(SURE.places, judged.places.length));
    block('loved', 'Liked before, in another film of theirs. Where it fits this one offer what makes it work as one way, and do not copy it:', loved, (n) => `${n} more: find "what they liked before".`);
    if (page) put(['wants']); else block('wants', film ? WANTS : 'What they asked for of the film, of which no cut was sent yet:', wants, (n) => `${n} more: cut0://so-far/${project}/decided`);
    told.push(...r.older?.map((id) => ({ ref: id, event: Number(id.slice(1)) })) ?? []);
    const s = stays(project, on, say, reader, film);
    const every = s.whole + s.kept + s.locked;
    block('stays', `What has to stay (${[s.whole ? plural(s.whole, 'stretch', 'stretches') : null, s.kept ? plural(s.kept, 'shot') : null, s.locked ? plural(s.locked, 'part') : null].filter(Boolean).join(', ')}):`, s.lines.map(lineOf), (_, shown) => `${every - shown} more ${every - shown === 1 ? 'is' : 'are'} at ${everything}.`);
    // What they said of single moments that is neither yes nor no: before anything is cut, as after it.
    if (page) put(['moments']); else block('moments', OF_MOMENTS, stands.openOf(project, film, reader), (n) => `${n} more: cut0://so-far/${project}/decided`);
    put(['tried', 'decided'], single);

    // What the owner keeps to themselves is said to be kept, never what it is or whether there is any.
    const rest = [];
    const unshared = graph.notShared(['speech', 'records'], project);
    if (unshared) rest.push(unshared);
    if (leans?.ask && !helper) rest.push(leans.ask);
    // What waits for the person themself is a number here, and never what it says. The one the chat asks about just above is not counted again.
    const wait = helper ? 0 : aside(project, 'How many suggested rules wait', () => ownerRulesOf(store).heardToWait(project, reader).filter((s) => !leans?.ask?.includes(`"${s.id}"`)).length) ?? 0;
    if (wait) rest.push(`${plural(wait, 'suggested rule')} ${wait === 1 ? 'waits' : 'wait'} for their yes or no in cut0, under Settings, Suggested. ${wait === 1 ? 'It does not hold' : 'None of them holds'} until then: tell them once.`);
    // What stays out of this film, or is asked about first: a list they gave to a chat (keep-out.mjs).
    const shut = aside(project, 'What stays out of the film', () => keepOutSaid(store, project, reader)); if (shut) rest.push(`${shut.line} Which ones, and why: ${shut.all}`);
    // Somebody in a clip asks that it stays out: before anything is cut (asks-out.mjs).
    const outs = aside(project, 'Who asks to stay out of the video', () => asksOutOf(store, project, reader)) ?? [];
    if (outs.length) rest.push(plain(askedLine(outs, { most: 3 })));
    const known = helper ? null : aside(project, 'What is known of the footage', () => { const line = footageKnown(store, project, reader); return line && [knownLine(knownOf(store, project, reader)), line]; }); if (known) rest.push(...known);
    const lost = helper ? null : aside(project, 'What could not be looked at', () => notLookedLine(notLooked(store, project, SEEN))); if (lost) rest.push(`Of the footage, ${lost}`);
    const here = helper ? null : aside(project, 'How much of the footage is here', () => footageHere(store, project)?.line); if (here) rest.push(here);
    // Where there is video to cut: how a heavy command keeps to what this Mac can stand, and what needs none. And that there is little room
    // left on it, which whoever writes large files has to know before.
    const low = little(); const heavy = [...(q.video.get(project) ? [RUN_LINE] : []), ...(low ? [littleLine(low)] : [])];
    const shown = (b) => b.lines.slice(0, b.n).sort((x, y) => (x.at ?? 0) - (y.at ?? 0));
    const words = (b) => [b.head, ...shown(b).map((l) => l.text), ...(b.n < b.lines.length || (b.key === 'stays' && b.n < every) ? [b.more(b.lines.length - b.n, b.n)] : [])];
    const note = (b) => { for (const l of shown(b)) if (l.id && l.event) told.push({ ref: l.id, event: l.event }, ...(l.older ?? [])); return words(b); };
    if (helper) return { text: [...out, ...blocks.flatMap(note), ...rest, ...heavy].join('\n'), told, left };

    if (!page) waitsFor();
    const last = store.lastCheckpoint(lane);
    const own = q.waits.all(lane, project).map((x) => x.id);
    const tail = [
      ...(!page && stands.hasDecided(project, reader) ? [`Before you ask them something, what they answered already: cut0://so-far/${project}/decided.`] : []),
      ...(!page && own.length ? [`Your own questions the owner has not answered: ${own.slice(0, 5).join(', ')}${own.length > 5 ? ' and more' : ''}.`] : []),
      ...(last?.next ? [`This chat's own last note, ${clock(last.time)}: next, ${quoted(typeof last.next === 'string' ? last.next : JSON.stringify(last.next), 120)}`] : []),
      ...(page ? [stands.nextLine(film, asks.length)] : []),
      `${follows?.follows?.(project) ? 'cut0 reads each version file saved in a folder it follows' : 'cut0 follows no folder of this film: a version reaches it through the propose tool'}. Pass each wish of theirs on with relay first: the next chat knows only that. Parts and versions: cut0://story/${project}. ${page ? `One ask each: ${judged ? '' : 'what they liked and turned down like an idea, before you make it: taste; '}what they want of a shot, before you change it: cut0://so-far/${project}/shots; what they answered, before you ask them: cut0://so-far/${project}/decided; what was tried: cut0://so-far/${project}/tried; all they said: cut0://so-far/${project}/said.` : `All of this in full: ${everything}.`}`,
    ];

    // What was decided since the chat last heard, and not said above, then the picks before that.
    const newsOf = () => {
      const have = new Set(told.map((x) => x.ref));
      const late = fresh.filter((x) => (x.many ? [x, ...x.also].some((y) => !have.has(y.ref)) : !have.has(x.ref)));
      const lines = late.map((x) => `- ${x.text}`);
      const shown = page ? within(lines, LEAST.news / 6) : within(lines, share.news);
      const now = new Set(late.slice(0, shown.length).map((x) => x.ref));
      const picks = q.pick.all(project).filter((x) => !scope?.scenes || scope.scenes.has(x.scene)).map((x) => store.getPrecedent(x.id)).filter((x) => x && reader.seen(project, x.class) && versionPicked(x.pick) && !now.has(x.id));
      const text = [];
      if (picks.length) text.push(`Picked by the owner: ${picks.slice(0, 6).map((x) => `${versionPicked(x.pick)} for ${x.scene === FILM ? 'the film' : x.scene}`).join(', ')}${picks.length > 6 ? ` and ${picks.length - 6} more` : ''}.`);
      if (late.length) {
        text.push('Decided since this chat last heard:', ...shown);
        told.push(...late.slice(0, shown.length).flatMap(({ ref, event, also }) => [{ ref, event }, ...also]));
        left = late.slice(shown.length);
        if (late.length > shown.length) text.push(`${late.length - shown.length} more are in board_inbox and at cut0://precedents/${project}.`);
      }
      return text;
    };
    if (page) {
      const room = MOST_PAGE - [...out, ...rest, ...tail, ...heavy].reduce((n, t) => n + t.length + 1, 0);
      // What was decided since it last heard and is not among these has its room too, where there is any.
      const known = new Set(blocks.flatMap((b) => b.lines.map((l) => l.id)));
      fitted(blocks, room - (fresh.some((x) => !known.has(x.ref)) ? LEAST.news : 0));
      return { text: [...out, ...blocks.flatMap(note), ...rest, ...newsOf(), ...tail, ...heavy].join('\n'), told, left };
    }
    const upper = blocks.filter((b) => b.key !== 'asks').flatMap(note);
    out.push(...upper, ...rest, ...blocks.filter((b) => b.key === 'asks').flatMap(note), ...newsOf());
    // How much of everybody and everything is in the film as it is now, in what room is left: as long as
    // fits, or not at all.
    const room = MOST_BRIEF - wordsIn([...out, ...tail, ...heavy].join('\n'));
    const seen = counted(project, reader, scope?.scenes ?? null).find((l) => wordsIn(l) <= room);
    return { text: [...out, ...(seen ? [seen] : []), ...tail, ...heavy].join('\n'), told, left };
  }
  return { of };
}
