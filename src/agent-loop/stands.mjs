// Where a film stands, for a chat that did not make it so far: what they said to the newest cut, what of older cuts nobody
// answered, what the last chat left in its lists and its tries, what was tried and what they said to it, and what they
// decided when they were asked. Nobody writes it down for the next one: all of it is read from what is there already, the
// words as they were passed on, the lists of every cut, the tries in the folder, the questions on the board.
//
// brief.mjs puts the most of it that fits on the page a chat starts with; the rest is one ask away:
//
//   read("cut0://so-far/<project>")                    that page, for a program that does not hear by itself
//   read("cut0://so-far/<project>/said[?cut=<name>]")  what they said, cut by cut, and what became of it
//   read("cut0://so-far/<project>/shots[?part=<name>]")  what they want of each shot of the newest cut, by its place there
//   read("cut0://so-far/<project>/tried")              every version of a part that was tried, and what they said to it
//   read("cut0://so-far/<project>/decided[?about=<words>]")  what they answered when they were asked, and turned down
//   read("cut0://so-far/<project>/left")               what was begun and not sent
import fs from 'node:fs';
import path from 'node:path';
import { Refusal } from '../refusal.mjs';
import { flushActivityDb } from '../activity.mjs';
import { callLine } from '../activity-lines.mjs';
import { foldPlan } from '../claude-code/connector.mjs';
import { formatClock } from '../clock.mjs';
import { momentIn } from '../film-notes.mjs';
import { keepsOf } from '../keeps.mjs';
import { MOST_WISH } from '../kit/asked.mjs';
import { kitFilm, triesOf } from '../kit/versions.mjs';
import { parseEditTableTsv } from '../edit-table-parse.mjs';
import { copyIndexOf } from '../copies.mjs';
import { momentsIn } from '../moments-said.mjs';
import { leaningsOf, pullOf } from '../leaning.mjs';
import { keptShots, momentsTurnedDown, momentsUnsure } from '../kept-in-film.mjs';
import { mixAgainst, mixOf } from '../list-differs.mjs';
import { notesOfProject } from '../notes.mjs';
import { momentWords, parseMoment, parseNoteOrigin, parseOfPlace } from '../note-origin.mjs';
import { followedFor } from '../kit/film-here.mjs';
import { inferProjectRoot, partsTold, readSentLedger, shotAt } from '../sent-films.mjs';
import { realFolder } from '../ingest/place.mjs';
import { FILM } from '../scenes.mjs';
import { TURNED_DOWN } from '../graph/schema.mjs';
import { versionShotsOf } from '../version-shots.mjs';
import { stretchesOf } from '../stretches.mjs';
import { cutsRead, thingsIn, stretchWords, undoneIn, wantWords, wishesOf } from '../undone.mjs';
import { begunIn } from '../work-folders/begun.mjs';
import { changesOf, matchShots, removedOf } from '../work-folders/changes.mjs';
import { listKey } from '../work-folders/version-file.mjs';
import { MOST_TITLE, clock, listed, plural, round2, safeWords } from './words.mjs';
import { saidSo, wording } from '../whose-words.mjs';

const at = (s) => formatClock(Math.max(0, s), { hours: true, floor: true });
const lower = (t) => String(t ?? '').toLowerCase();
// What stands in front of the words a chat gave with theirs: "About shot 3 in Day at 0:12 in cut-2: <its question>".
const ABOUT = /^About .+?: /;
const contextOf = (d) => { const c = typeof d.context === 'string' ? d.context.trim() : ''; return /^About /.test(c) ? (ABOUT.test(c) ? c.replace(ABOUT, '') : null) : c || null; };
const asks = (t) => typeof t === 'string' && /\?\s*$/.test(t);
// Words that say a shot is to stay, more than that they like it.
const STAYS = /\b(?:keep|stays?|always|whatever happens|must (?:stay|be in)|(?:do not|don'?t|never) (?:lose|cut|drop|take)|has to (?:stay|be in))\b/i;
export const saysItStays = (text) => STAYS.test(String(text ?? '').replace(/[\u2018\u2019]/g, "'"));

// What is said of how one cut came out, and asks for nothing that later ones have to keep.
const JUDGED = /\b(?:(?:much|lot|bit|way|far|already|looks?|feels?|is|it'?s) (?:better|worse)|(?:better|worse) (?:now|than)|best (?:one |cut |version )?(?:so far|yet)|(?:is|are|it'?s|feels?|looks?|sounds?) still|still (?:too|not|drags?|feels?|a bit|a little)|(?:almost|nearly|not quite|not) there)\b|^(?:better|worse)\b/i;
// Said in anger, with nothing in it that this can read as a wish. A curse beside a thing ("the damn title is misspelled"), capitals and
// marks are no sign of it: such words can ask for something plain. What helps with an outburst is the rule behind it.
const ANGRY = /\b(?:wtf|what the (?:hell|fuck|heck)|for (?:fuck|god|christ|heaven)'?s sake|are you (?:kidding|serious|joking|stupid|deaf|blind)|how (?:many times|often) (?:do|must|have|did|should) i|fuck (?:this|it|you|off)|(?:is|this|such|like|total|complete) (?:bull)?shit|fed up|sick (?:and tired )?of)\b/i;
const angry = (text) => { const t = String(text ?? '').replace(/[\u2018\u2019]/g, "'"); return ANGRY.test(t) && !leaningsOf(t).length; };
// The rule of theirs that such words are about: one they gave in the hour after, else the newest with two words in common; null for none.
const HOUR = 3600000;
function ruleBehind(r, rows) {
  const rules = rows.filter((x) => x.kind === 'rule' && x.stands && x.text);
  const after = (x) => Date.parse(x.time) - Date.parse(r.time);
  const of = themes(r.text);
  return rules.find((x) => x.event > r.event && after(x) <= HOUR) ?? rules.findLast((x) => shared(of, themes(x.text)) > 1) ?? null;
}
// How long the film is to be: of two such words the newer holds.
const NUMBER = '(?:\\d+(?:[.,]\\d+)?|a|one|two|three|four|five|six|seven|eight|nine|ten|twelve|fifteen|twenty)';
const LONG = new RegExp(`\\b\\d{1,2}:\\d\\d\\b|\\b${NUMBER}(?: (?:and a half|or ${NUMBER}))? min(?:ute)?s?\\b`, 'i');
export const WANTS = 'What they asked for of the film as a whole. It holds in every cut until they say otherwise:';
export const saysHowLong = (text) => LONG.test(String(text ?? ''));
export const OF_MOMENTS = 'What else they said of single moments. Where they are not sure, ask again before a cut plays it:';

const SMALL = new Set(['about', 'after', 'again', 'also', 'and', 'any', 'are', 'but', 'can', 'could', 'did', 'does', 'for', 'from', 'have', 'here', 'how', 'into', 'its', 'like', 'may', 'more', 'not', 'one', 'our', 'out', 'over', 'please', 'should', 'some', 'than', 'that', 'the', 'them', 'then', 'there', 'they', 'this', 'under', 'very', 'want', 'was', 'what', 'when', 'where', 'which', 'while', 'who', 'why', 'will', 'with', 'would', 'you', 'your']);
const OF_ANY = new Set(['film', 'video', 'movie', 'cut', 'shot', 'clip', 'part', 'scene']);
const stem = (w) => w.replace(/(?:ing|ings|ed|es|s)$/, '').replace(/(.)\1$/, '$1');
// The words of a text that say what it is about.
export const themes = (text) => new Set((lower(text).match(/[\p{L}\p{N}]{3,}/gu) ?? []).filter((w) => !SMALL.has(w)).map((w) => (w.length > 4 ? stem(w) : w)));
const shared = (a, b) => [...a].filter((w) => b.has(w)).length;
// Whether they said something beside what is read of it: "too long, and the colours are off".
const saysMore = (text) => String(text ?? '').split(/[.!?;,:\n]+|\s[-\u2013]\s|\b(?:and|but|because|though)\b/i).some((x) => themes(x).size > 0 && !leaningsOf(x).length);

// ---------- cuts turned down one after another ----------

// A question that asks what they think of a cut: a no to it is one to the cut.
const OF_CUT = /\b(?:what do you (?:think|say)|how (?:is|was|do you)|(?:do|did) you like|is (?:it|this|that) (?:\w+ ){0,3}(?:it|yours|good|right|better|fine|done|ok(?:ay)?))\b/i;
// Said of a cut, and not of one thing in it: a moment, a part, what the words are filed under, or something there is too much or too little of.
const ofWhole = (r) => !r.on && (!r.scene || r.scene === FILM) && !r.topics.length && !(leaningsOf(r.text).length && !saysMore(r.text)) && (!r.question || OF_CUT.test(r.question));
// The no to a cut as a whole that holds, among what they said of it; null where there is none, or a yes to the whole as well.
function noTo(said) {
  const whole = said.filter(ofWhole);
  return whole.some((r) => r.kind === 'pick') ? null : whole.findLast((r) => r.kind === 'rejection') ?? null;
}
const saidOfCut = (rows, name) => rows.filter((r) => r.stands && r.cut === name && !['rule', 'reversal'].includes(r.kind));
const MOVED_ON_MS = 2 * 3600000; // so long after a cut was sent, words on single moments say that they had the time for it
const NOES = 2; const MOST_NOES = 4; // after so many, one more cut is no way to find out what they want; and so many of them are named
// The cuts they said no to one after another, up to the last one, the newest first; [] where these are fewer than NOES, or where they said since what
// they want: with a yes or a no to a single moment, or with an answer to a question. films: the oldest first; rows: what they said (rowsOf).
export function turnedDown(films, rows, answers = []) {
  const names = []; let last = 0;
  for (const f of films.toReversed()) {
    const said = saidOfCut(rows, f.name); const no = noTo(said);
    if (no) { names.push(f.name); last ||= no.event; } else if (said.length || !names.length) break;
  }
  const since = rows.some((r) => r.stands && r.event > last && ((r.moment && r.kind !== 'note') || (r.question && !OF_CUT.test(r.question)))) || answers.some((a) => a.event > last);
  return names.length < NOES || since ? [] : names;
}

const ASKED = "FROM posts WHERE project = ? AND kind = 'decision' AND superseded_by IS NULL ORDER BY event DESC";
// What they were asked on the board and answered, the newest question first: { id, event, time, question, option, yes, text }. option: the
// label of the one they took; yes: true or false where that was the question.
export function answersOn(db, project) {
  const last = db.prepare("SELECT event, time, data FROM answers WHERE post = ? AND author IN ('owner', 'relayed') ORDER BY event DESC LIMIT 1");
  return db.prepare(`SELECT id, title, data ${ASKED}`).all(project).flatMap((p) => {
    const a = last.get(p.id); if (!a) return [];
    const [d, v] = [JSON.parse(p.data).detail ?? {}, JSON.parse(a.data)];
    return [{ id: p.id, event: a.event, time: a.time, question: d.question ?? p.title, option: v.option === undefined ? null : d.options?.find((o) => o.id === v.option)?.label ?? null, yes: typeof v.yes === 'boolean' ? v.yes : null, text: v.text ?? null }];
  });
}

export function createStands({ store, graph, carries, aside, cutsWith = () => new Map() }) {
  const { plain, quoted } = safeWords(carries);
  // Their words in a line, and where an agent worded them, said so (whose-words.mjs).
  const theirWords = (x, most) => `${x.by ? 'an agent put it so: ' : ''}${quoted(x.text, most)}`;
  const db = store.db;
  const q = {
    said: db.prepare(`SELECT p.id, p.event, p.time, p.author, p.kind, p.scene, p.scope, p.status, p.superseded_by, p.class, p.data, d.data AS decided FROM precedents p LEFT JOIN decisions d ON d.id = p.decision
      WHERE p.project = ? AND p.author IN ('owner', 'relayed') ORDER BY p.event`),
    posts: db.prepare(`SELECT id, event, time, lane, title, data ${ASKED}`),
    answer: db.prepare("SELECT event, time, author, data FROM answers WHERE post = ? AND author IN ('owner', 'relayed') ORDER BY event DESC LIMIT 1"),
    steps: db.prepare("SELECT lane, time, via, tool, args, status FROM calls WHERE project = ? AND time > ? AND via <> 'claude-code' AND class = 'D' AND status BETWEEN 200 AND 399 AND tool NOT IN ('turn_news', 'version_faults', 'session_brief', 'lane_resume', 'board_inbox') ORDER BY id DESC LIMIT 8"),
    planned: db.prepare("SELECT lane, class FROM calls WHERE project = ? AND time > ? AND (tool = 'TodoWrite' OR tool LIKE '%update_plan') ORDER BY id DESC LIMIT 1"),
    // What they did to this film in cut0 itself that is no word on a single moment.
    pressed: db.prepare("SELECT 1 FROM events WHERE project = ? AND time > ? AND actor_type = 'owner' AND kind IN ('note_status', 'verdict', 'version_state', 'version_hold', 'agent_ask', 'answer', 'comment', 'project_premise', 'story_plan', 'story_way') LIMIT 1"),
    versions: db.prepare("SELECT value FROM observations WHERE project = ? AND name = 'work_folder.version' ORDER BY event"),
  };

  // ---------- what is known ----------

  // All they said of a film that this reader may have, the oldest first, each with where it was said of, whether it stands, and the
  // question it answers. asked: what the chat had asked where they spoke of a place in a cut, or of a moment of a clip: that is said of the
  // place, whatever was asked. moment: the seconds of a clip that an answer or a note is of; the newest answer to one stands (kept-in-film.mjs).
  // What they answered about a place they like, for all their films or what makes it work, is told with the place and is none of them.
  function rowsOf(project, reader) {
    let holding = null;
    const newest = (id) => (holding ??= new Set([...keptShots(store, project), ...momentsTurnedDown(store, project), ...momentsUnsure(store, project)].flatMap((c) => c.said ?? []))).has(id);
    return q.said.all(project).filter((r) => reader.seen(project, r.class)).map((r) => [r, JSON.parse(r.data)]).filter(([, d]) => !parseOfPlace(d.origin)).map(([r, d]) => {
      const on = parseNoteOrigin(d.origin);
      const context = contextOf(d);
      const decision = r.decided ? JSON.parse(r.decided) : null;
      const option = decision?.options?.find((o) => o.id === d.pick)?.label ?? null;
      const moment = ['pick', 'rejection', 'note'].includes(r.kind) ? parseMoment(d.origin) : null; const answer = moment && (r.kind !== 'note' || moment.unsure);
      return {
        id: r.id, event: r.event, time: r.time, kind: r.kind, scene: r.scene, scope: r.scope, text: typeof d.text === 'string' ? d.text : null, ...wording(d), on, as_is: d.as_is === true,
        stands: ['standing', 'open'].includes(r.status) && !r.superseded_by && (!answer || newest(r.id)), superseded_by: r.superseded_by, supersedes: d.supersedes ?? [], context, option,
        cut: on?.film ?? (/^cut:/.test(d.origin ?? '') ? d.origin.slice(4) : null), clip: /^clip:/.test(d.origin ?? '') ? d.origin.slice(5) : null,
        moment, topics: d.topics ?? [], question: decision?.question ?? d.question ?? (asks(context) && !on && !moment ? context : null), asked: (on || moment) && asks(context) ? context : null, named: [d.pick, ...(d.rejected ?? []).map((x) => x.option)].filter((x) => typeof x === 'string'), sequence: d.sequence ?? null, branches: d.branches ?? [],
      };
    });
  }
  const holds = (r) => r.stands && r.text;
  // What they were asked and answered, in the chat and on the board, the newest first. ofTry: the ids of what they said to a try.
  const decidedIn = (project, rows, ofTry = new Set()) => [...rows.filter((r) => r.stands && !r.moment && (r.text || r.option) && (r.question ?? r.asked) && !ofTry.has(r.id)).map((r) => ({ id: r.id, event: r.event, time: r.time, question: r.question ?? r.asked, of_place: !r.question, text: r.text ?? r.option, ...(r.text && r.by ? { by: r.by } : {}) })), ...answered(project)].sort((a, b) => b.event - a.event);
  // Of these the ones said in anger, each with what is said of it in the place of a task (anger).
  const withAnger = (rows, list) => list.map((r) => {
    if (!angry(r.text)) return r;
    const rule = ruleBehind(r, rows);
    return { ...r, anger: ` Said in anger. ${rule ? `The rule behind it: ${theirWords(rule, 90)} (${rule.id}).` : 'Ask what should hold from now on, and pass their answer on as a rule.'}` };
  });
  // What they asked for of the film as a whole, and of no moment of it, the newest first. It was done with a cut, or it was not: either
  // way the next one has to have it. but: the ids of what is told elsewhere.
  const wantsIn = (rows, but = new Set()) => withAnger(rows, rows.filter((r) => holds(r) && r.kind === 'note' && !r.on && !r.clip && !r.moment && !r.question && !asks(r.text) && !JUDGED.test(r.text) && !but.has(r.id)).reverse());
  // Those as lines, one for each. Of two that go against each other the newer is told, with the older one in it.
  function wantLines(list) {
    const older = new Map();
    for (const r of list) {
      if ([...older.values()].includes(r)) continue;
      const o = list.find((x) => x.event < r.event && !older.has(x) && ![...older.values()].includes(x) && ((saysHowLong(x.text) && saysHowLong(r.text)) || pullOf(leaningsOf(x.text), leaningsOf(r.text), { film: true })));
      if (o) older.set(r, o);
    }
    const inside = new Set(older.values());
    return list.filter((r) => !inside.has(r)).map((r) => {
      const o = older.get(r);
      return { id: r.id, event: r.event, older: o ? [{ ref: o.id, event: o.event }] : [], text: `- ${r.id}${r.cut ? ` (of ${plain(r.cut)})` : ''}: ${theirWords(r, MOST_WISH)}${o ? ` Earlier ${saidSo(o)} ${quoted(o.text, 90)} (${o.id}): where the two differ, this one holds.` : ''}${r.anger ?? (r.open ? ' Nobody answered it.' : r.reply ? ` Done with ${plain(r.reply.cut)}, as its maker said: ${quoted(r.reply.text, 60)}` : '')}` };
    });
  }
  // The same of a film of which no cut was sent, or for a helper.
  const wantsOf = (project, film, reader) => aside(project, 'What they asked for of the film', () => wantLines(film?.wants ?? wantsIn(rowsOf(project, reader)))) ?? [];
  const noesIn = (rows, ofTry = new Set()) => rows.filter((r) => (r.moment ? r.stands : holds(r)) && r.kind === 'rejection' && r.scope === 'item' && !r.on && !r.clip && !r.question && !ofTry.has(r.id)).reverse();

  // The single moments they are not sure about, and what else they said of one, the newest first.
  const openIn = (rows) => rows.filter((r) => r.stands && r.moment && r.kind === 'note' && (r.text || r.moment.unsure)).reverse();
  const openLines = (list, reader) => list.map((r) => ({ id: r.id, event: r.event, text: momentLine(r, reader) }));
  // The same of a film of which no cut was sent, or for a helper.
  const openOf = (project, film, reader) => aside(project, 'What they said of single moments', () => openLines(film?.open ?? openIn(rowsOf(project, reader)), reader)) ?? [];

  // Everything there is to tell of one film, or null where no cut of it was sent. Each piece that cannot be read is left out.
  function gather(project, reader) {
    const root = inferProjectRoot(store, project);
    const ledger = readSentLedger(store, project, { root, words: false });
    const newest = ledger.films.find((f) => f.name === ledger.current) ?? null;
    if (!newest) return null;
    const cut = cutsRead(store, project, root);
    const now = cut(newest.name);
    const work = root ? aside(project, 'The lists as they are', () => cut(null)) : null;
    const film = { project, root, films: ledger.films, newest, cut, now, work, replies: new Map() };
    for (const f of ledger.films) for (const r of f.replies ?? []) film.replies.set(r.note, { cut: f.name, text: r.text });
    film.wishes = (aside(project, 'What they asked for', () => wishesOf(store, project, { root })) ?? []).filter((w) => reader.seen(project, w.private ? 'P' : 'D'));
    film.things = now ? thingsIn(film.wishes, now) : [];
    film.rows = rowsOf(project, reader);
    film.tries = aside(project, 'What was tried', () => triedIn(film)) ?? [];
    const ofTry = new Set(film.tries.flatMap((t) => t.said.map((r) => r.id)));
    const open = new Set((aside(project, 'What nobody answered', () => notesOfProject(store, project, { status: 'open', reader }).notes) ?? []).map((n) => n.id));
    // What the lists show to be done, or what a later word of theirs took the place of, is not open, whoever forgot to say so: all of it,
    // where they said two things in one, or something besides.
    const undone = new Set(film.things.map((x) => x.against?.id));
    const settled = new Set(film.things.flatMap((x) => x.wishes.filter((w) => !undone.has(w.id) && !saysMore(w.text)).map((w) => w.id)));
    const said = film.rows.filter(holds);
    film.last = said.filter((r) => r.cut === newest.name && !r.question && !ofTry.has(r.id) && !['rule', 'reversal'].includes(r.kind));
    // A rule or an answer said of it is a word on it too: nobody waits for one.
    film.heard = said.some((r) => r.cut === newest.name && !ofTry.has(r.id));
    film.moved = aside(project, 'What they went on with', () => movedOn(film)) ?? false;
    // A no to a moment waits for an answer as a note does. A note that was answered and is open was opened again by them.
    const waits = (r) => (r.kind === 'note' ? open.has(r.id) && (film.replies.has(r.id) || !settled.has(r.id)) : r.kind === 'rejection' && r.scope === 'item' && r.on && !settled.has(r.id) && !film.replies.has(r.id));
    film.older = withAnger(film.rows, said.filter((r) => waits(r) && r.cut !== newest.name && !r.moment && (r.on || r.clip || asks(r.text) || JUDGED.test(r.text)) && !r.question && !ofTry.has(r.id)).reverse());
    film.decided = decidedIn(project, film.rows, ofTry);
    film.noes = noesIn(film.rows, ofTry);
    film.open = openIn(film.rows);
    film.wants = wantsIn(film.rows, new Set([...ofTry, ...film.last.map((r) => r.id)])).map((r) => ({ ...r, open: open.has(r.id), reply: open.has(r.id) ? null : film.replies.get(r.id) ?? null }));
    // The cut they liked best, else the last they liked: where that is the newest, it stands with what they said of it.
    const praised = said.filter((r) => r.kind === 'pick' && !r.on && r.cut && !r.question && !ofTry.has(r.id));
    const liked = praised.findLast((r) => /\b(?:best|favou?rite)\b/i.test(r.text)) ?? praised.at(-1);
    film.liked = liked && liked.cut !== newest.name ? liked : null;
    film.waits = q.posts.all(project).filter((p) => !q.answer.get(p.id)).map((p) => ({ ...p, question: JSON.parse(p.data).detail?.question ?? p.title }));
    film.plan = aside(project, 'What a chat had on its list', () => listLeft(project, newest, reader));
    film.left = work && now ? aside(project, 'What the lists have that was not sent', () => ahead(film, reader)) ?? [] : [];
    film.laid = work ? aside(project, 'How the film was laid', () => laidIn(work.tl.parts, root)) ?? null : null;
    // The film is made in a folder inside the one they turned on: the command finds it, and a path alone would not.
    film.inside = !!film.laid && ![null, realFolder(root)].includes(followedFor(store, project, realFolder(root)));
    film.undone = film.left.length ? aside(project, 'What the lists take back', () => undoneIn(store, project, { root, reader, wishes: film.wishes, plain, quoted }).undone) ?? [] : [];
    return film;
  }

  // Whether they left the newest cut behind: not a word of it, nothing they asked for of the film or answered since, and hours after
  // it was sent they were at single moments of the footage. That is no "no": it is asked (nextLine). What they do in another film is
  // not looked at: a chat of this one is not told of it, and two films can be made side by side.
  function movedOn({ project, newest, rows, heard }) {
    if (heard) return false;
    const sent = Date.parse(newest.date);
    const since = (x) => Date.parse(x.time) > sent;
    const ofFilm = (r) => !r.moment && !r.clip && !r.on && !['rule', 'correction', 'reversal'].includes(r.kind);
    if (rows.some((r) => r.stands && since(r) && ofFilm(r)) || answersOn(db, project).some(since)) return false;
    if (q.pressed.get(project, new Date(sent).toISOString())) return false;
    return rows.some((r) => r.stands && (r.moment || r.clip) && Date.parse(r.time) > sent + MOVED_ON_MS);
  }

  // The folder of the lists that `cut0 kit lay` made of a story, in which one line can be said again; null where another hand made them.
  function laidIn(parts, root) {
    const lists = parts.map((p) => p.list).filter((f) => f && /^# said \S+ \[/m.test(fs.readFileSync(f, 'utf8')));
    return lists.length && root ? path.relative(root, path.dirname(lists[0])).split(path.sep).join('/') : null;
  }

  const answered = (project) => answersOn(db, project).flatMap(({ option, yes, text: words, ...a }) => {
    const text = [option ?? (yes === null ? null : yes ? 'Yes' : 'No'), words].filter(Boolean);
    return text.length ? [{ ...a, text: [...new Set(text)].join(': ') }] : [];
  });

  // The list of steps a chat kept for itself (TodoWrite, update_plan), as it stood when it was last changed since the newest cut:
  // { time, now, open }, the step it was at and those after it. Null where nothing on it is open. What a chat did in its own window
  // is private to the person, so it is told where they share that.
  function listLeft(project, newest, reader) {
    flushActivityDb(db);
    const last = q.planned.get(project, newest.date);
    const plan = last && reader.seen(project, last.class) ? foldPlan(store.activity.planRows(last.lane)) : null;
    if (!plan) return null;
    const open = plan.items.filter((x) => x.text && x.status !== 'completed');
    return open.length ? { time: plan.time, now: open.find((x) => x.status === 'in_progress')?.text ?? null, open: open.filter((x) => x.status !== 'in_progress').map((x) => x.text) } : null;
  }

  // The versions of parts that were tried (cut0 kit try), the newest first, each with what they said to it: where the chat said
  // which one it was about, or of the version cut0 read from its file.
  function triedIn({ project, root, rows, newest }) {
    if (!root) return [];
    const kit = kitFilm(root, { store, project });
    const branch = new Map();
    for (const r of q.versions.all(project)) { const v = JSON.parse(r.value); if (v?.branch && v.file) branch.set(lower(v.file.split('/').at(-1)), v.branch); }
    const done = kit.manifest.parts.flatMap((p) => triesOf(kit, p.name).map((t) => ({ part: p.name, name: t.name, why: t.why, asked: t.asked, time: t.at, done: true, file: lower(t.file.split('/').at(-1)) })));
    const begun = begunIn(kit.partsDir, Date.now(), Infinity).map((t) => ({ part: t.part, name: t.name, why: t.why, asked: t.asked, time: Date.parse(t.since), done: false, file: null }));
    const sent = Date.parse(newest.date) || 0;
    const called = partsTold(store, project);
    return [...done, ...begun].sort((a, b) => b.time - a.time).map((t) => {
      const b = t.file ? branch.get(t.file) : null;
      const names = (s) => { const x = lower(s); return x.includes(lower(t.name)) && x.includes(lower(t.part)); };
      return { ...t, part: called(t.part), since_cut: t.time > sent, said: rows.filter((r) => r.stands && r.text && (names(r.context) || r.named.some(names) || (b && (r.sequence === b || r.branches.includes(b) || r.named.includes(b))))) };
    });
  }

  // What the lists that are worked on have that the newest cut has not, part by part: [{ part, time, says: [..] }].
  function ahead({ now, work }, reader) {
    const { fps } = now.tl;
    const listOf = (shots) => shots.map((s) => ({ asset: s.asset, media: s.media, in: s.src_in_s, out: s.src_out_s }));
    const shot = (s) => `shot ${s.index}${s.asset && reader.shown({ asset: s.asset, in_s: s.src_in_s, out_s: s.src_out_s }) ? ` (${s.asset})` : ''}`;
    // A part that is out of the lists, and parts that stand in another order.
    const [had, has] = [now, work].map((x) => x.tl.parts.map((p) => p.name));
    const among = (list) => (p) => list.some((q) => listKey(p) === listKey(q));
    const [a, b] = [had.filter(among(has)), has.filter(among(had))];
    const parts = [
      ...had.filter((p) => !among(has)(p)).map((part) => ({ part, time: null, says: ['the part is out'] })),
      ...(a.some((p, i) => listKey(p) !== listKey(b[i] ?? '')) ? [{ part: 'The film', time: null, says: [`its parts stand in another order: ${has.join(', ')}`] }] : []),
    ];
    return [...parts, ...work.tl.parts.flatMap((p) => {
      const was = now.tl.parts.find((x) => listKey(x.name) === listKey(p.name));
      const time = p.list ? fs.statSync(p.list, { throwIfNoEntry: false })?.mtimeMs ?? null : null;
      if (!was) return [{ part: p.name, time, says: ['the part is new'], shots: new Map() }];
      const [a, b] = [work.tl.shots.filter((s) => s.part === p.name), now.tl.shots.filter((s) => s.part === was.name)];
      const [la, lb] = [listOf(a), listOf(b)];
      const to = matchShots(la, lb);
      const says = changesOf(la, lb, to, 1 / fps).flatMap((c, i) => {
        if (c.change === 'new') return [`${shot(a[i])} is new`];
        const [x, y] = [a[i], b[c.was]];
        const long = Math.abs(x.duration_s - y.duration_s) > 0.05 ? `${shot(y)} is ${round2(x.duration_s)} s, was ${round2(y.duration_s)} s` : null;
        return long ? [long] : c.change === 'moved' ? [`${shot(y)} stands elsewhere`] : c.change === 'trimmed' ? [`${shot(y)} plays another bit of its clip`] : [];
      });
      says.push(...removedOf(lb, to).map((j) => `${shot(b[j])} is out`));
      if (p.list && was.list) {
        const mix = (file) => mixOf(parseEditTableTsv(fs.readFileSync(file, 'utf8')).rows, fps);
        const m = mixAgainst(mix(p.list), mix(was.list));
        if (m.music) says.push('its song is another, or stands elsewhere');
        if (m.music_db !== null) says.push(`its song is ${Math.abs(m.music_db)} dB ${m.music_db > 0 ? 'louder' : 'quieter'}`);
        if (m.clips_db !== null) says.push(`its clips are ${Math.abs(m.clips_db)} dB ${m.clips_db > 0 ? 'louder' : 'quieter'}`);
        if (m.look) says.push(`${plural(m.look, 'shot')} framed another way`);
      }
      return says.length ? [{ part: p.name, time, says }] : [];
    })];
  }

  // ---------- as lines ----------

  // The place of what they said in the newest cut: the shot and its time there, or null. The same moment of it.
  function placeNow(film, on) {
    const { cut, now } = film;
    if (!on || !now) return null;
    if (on.film === now.tl.name) { const shot = shotAt(now.tl.shots, on.t); return shot && { shot, at_s: on.t }; }
    const was = cut(on.film);
    const m = was && momentIn(was.tl, now.tl, on.t);
    return m?.shot ? m : null;
  }
  const until = (on) => (on.until === undefined ? '' : ` to ${at(on.until)}`);
  const inShot = (shot, reader) => `shot ${shot.index} in ${plain(shot.part)}${shot.asset && reader.shown({ asset: shot.asset, in_s: shot.src_in_s, out_s: shot.src_out_s }) ? ` (${shot.asset})` : ''}`;

  const momentSaid = (m, reader) => (reader.shown({ asset: m.clip, in_s: m.in_s, out_s: m.out_s }) ? momentWords(m) : 'a moment of a clip they hold back from agents');

  // One thing they said, with its place: of the newest cut, what the lists have made of it by now; of an older one, where it is now.
  function saidLine(film, r, reader, { most = 160, now = true } = {}) {
    const { newest, work } = film;
    const here = placeNow(film, r.on);
    const own = r.cut === newest.name;
    const place = r.moment ? momentSaid(r.moment, reader) : !r.on ? (own ? 'the whole cut' : r.cut ? `the whole of ${plain(r.cut)}` : 'the film')
      : own ? `${at(r.on.t)}${until(r.on)}${here ? `, ${inShot(here.shot, reader)}` : ''}`
        : `${at(r.on.t)}${until(r.on)} of ${plain(r.cut)}${!now ? '' : here ? `, now ${at(here.at_s)}, ${inShot(here.shot, reader)}` : ', a shot that is not in the newest cut'}`;
    const kind = r.as_is ? 'not to be touched, ' : r.kind === 'pick' ? 'yes, ' : r.kind === 'rejection' ? 'no, ' : r.moment?.unsure ? 'not sure, ' : '';
    return `- ${r.id} (${kind}${place}): ${theirWords(r, most)}${r.asked ? ` They were asked ${quoted(r.asked, 70)}` : ''}${own && work ? doneSoFar(film, r) : ''}`;
  }
  // What the lists have made of it since that cut was sent.
  function doneSoFar({ wishes, now, work }, r) {
    const w = wishes.find((x) => x.id === r.id);
    if (!w) return '';
    const [a, b] = [w.now(now), w.now(work, now)];
    if (w.axis === 'in') return (a > 0) === (b > 0) ? '' : ` In the lists it is ${b > 0 ? 'back' : 'out'} already.`;
    const unit = w.axis === 'loud' ? ' dB' : ' s';
    return typeof a !== 'number' || typeof b !== 'number' || Math.abs(a - b) < 0.05 ? '' : ` In the lists it is ${round2(b)}${unit} by now, not ${round2(a)}.`;
  }

  const planLine = (x, most) => `The last chat had this on its own list, ${clock(x.time)}: ${[x.now ? `in the middle of ${quoted(x.now, 120)}` : null, x.open.length ? `not begun ${listed(x.open.slice(0, most).map((t) => quoted(t, 100)))}${x.open.length > most ? ` and ${x.open.length - most} more` : ''}` : null].filter(Boolean).join('; ')}.`;
  const tryName = (t) => `${plain(t.part)}, ${quoted(t.name, MOST_TITLE)}`;
  const tryLine = (t, { most = 140 } = {}) => {
    const words = t.said.map((r) => `${theirWords(r, most)} (${r.id})`);
    return `- ${t.done ? '' : 'Begun, and not finished: '}${tryName(t)}${t.why ? `: ${quoted(t.why, 90)}` : ''}${t.asked ? ` They had asked: ${quoted(t.asked, 80)}.` : ''}${words.length ? ` They said to it: ${listed(words)}` : t.done ? ' They have said nothing to it.' : ''}`;
  };
  const decidedLine = (x, { most = 120 } = {}) => `- ${x.id}: asked ${quoted(x.question, 110)} ${saidSo(x)} ${quoted(x.text, most)}`;
  // A part whose name they keep to themselves is told by its id.
  const partName = (project, id, reader) => { const s = store.sceneRow(project, id); return s && reader.seen(project, s.class) ? plain(s.name) : `part ${plain(id)}`; };
  const noLine = (r, reader) => `- ${r.id}: ${r.kind === 'pick' ? 'yes' : 'no'} to ${[r.moment ? momentSaid(r.moment, reader) : r.scene && r.scene !== 'film' ? `something in ${partName(r.project, r.scene, reader)}` : null, r.text && theirWords(r, 120)].filter(Boolean).join(', ')}`;

  const momentLine = (r, reader) => (r.kind === 'note' ? `- ${r.id}: ${r.moment.unsure ? 'not sure about' : 'of'} ${[momentSaid(r.moment, reader), r.text && theirWords(r, 120)].filter(Boolean).join(', ')}` : noLine(r, reader));

  // The kinds of line the page is made of, the most needed first, each with where all of it is. A line: { id?, event?, text }.
  function sections(film, reader, lane) {
    const { project, newest } = film;
    const all = `cut0://so-far/${project}`;
    const line = (r, text) => ({ id: r.id, event: r.event, text });
    const out = [];
    const sent = clock(newest.date);
    out.push({
      key: 'last', head: film.last.length ? `What they said of ${plain(newest.name)}, sent ${sent}:` : film.heard ? `Of ${plain(newest.name)}, sent ${sent}, they gave rules or answers alone, told below.` : film.moved ? `Nothing was said of ${plain(newest.name)}, sent ${sent}, and they went on with other things: it is probably dropped.` : `Nothing was said of ${plain(newest.name)} yet, sent ${sent}.`,
      lines: film.last.map((r) => line(r, saidLine(film, r, reader))), more: `${all}/said?cut=${encodeURIComponent(newest.name)}`,
    });
    const left = [
      ...(film.plan ? [{ text: `- ${planLine(film.plan, 3)}` }] : []),
      ...film.left.map((x) => ({ text: `- ${plain(x.part)} in the lists is not as ${plain(newest.name)} has it: ${x.says.slice(0, 4).join(', ')}${x.says.length > 4 ? ` and ${x.says.length - 4} more` : ''}.${x.time ? ` Changed ${clock(x.time)}, not sent.` : ''}` })),
      ...film.undone.map((x) => ({ text: `- That takes back ${x.text === null ? 'a private word of theirs' : theirWords(x, 90)} (${x.id})${x.want ? `, said of ${x.of === 'film' ? 'the film' : x.of === 'part' ? plain(x.part) : `${x.of === 'shot' ? '' : `the ${x.of} under `}shot ${x.shot} in ${plain(x.part)}`}: they want ${x.want}, and it is ${round2(x.now)} ${x.axis === 'loud' ? 'dB' : 's'} by now.` : `: ${x.shot === null ? 'it is gone again' : `it is back, shot ${x.shot} in ${plain(x.part)}`}.`}` })),
      ...film.tries.filter((t) => t.since_cut && !t.said.length).map((t) => ({ text: tryLine(t).replace(/^- (?!Begun)/, '- Tried: ').replace(' They have said nothing to it.', ' They have not seen it yet.') })),
      ...film.waits.map((p) => ({ text: `- Asked ${clock(p.time)}${p.lane === lane ? '' : ` by ${p.lane}`}, not answered yet (${p.id}): ${quoted(p.question, 140)}` })),
    ];
    if (left.length) out.push({ key: 'left', head: 'Left by the last chat, and in no cut yet:', lines: left, more: `${all}/left` });
    if (film.wants.length) out.push({ key: 'wants', head: WANTS, lines: wantLines(film.wants), more: `${all}/decided` });
    if (film.open.length) out.push({ key: 'moments', head: OF_MOMENTS, lines: openLines(film.open, reader), more: `${all}/decided` });
    if (film.older.length) out.push({ key: 'older', head: 'Said of earlier cuts, and nobody answered:', lines: film.older.map((r) => line(r, `${saidLine(film, r, reader)}${r.anger ?? ''}`)), more: `${all}/said` });
    const old = film.tries.filter((t) => t.said.length);
    if (old.length) out.push({ key: 'tried', head: 'Tried already, not to be made again unless they ask:', lines: old.map((t) => ({ text: tryLine({ ...t, why: null, asked: null }) })), more: `${all}/tried` });
    const settled = [...film.decided.filter((x) => !x.of_place).map((x) => line(x, decidedLine(x))), ...film.noes.map((r) => line(r, noLine({ ...r, project }, reader)))];
    if (film.liked) settled.unshift(line(film.liked, `- ${film.liked.id}: of ${plain(film.liked.cut)} as a whole ${saidSo(film.liked)} ${quoted(film.liked.text, 120)}`));
    if (settled.length) out.push({ key: 'decided', head: 'Decided, not to be asked again:', lines: settled, more: `${all}/decided` });
    return out;
  }

  // What comes after two cuts or more that they turned down, or null: one more of the same kind would be one more guess.
  function afterNoes(project, films, rows) {
    const names = turnedDown(films, rows, answersOn(db, project)); const more = names.length - MOST_NOES;
    return names.length ? `they said no to the last ${names.length} cuts, ${listed([...names.slice(0, MOST_NOES).map((n) => plain(n)), ...(more > 0 ? [`${more} more`] : [])])}, and yes to ${names.length === 2 ? 'neither' : 'none of them'}: send no other one yet. Show them a few single moments with show_footage, for a yes or a no to each, and ask one question, the one that decides most.` : null;
  }
  const timeOf = (b) => versionShotsOf(store).timeOf(b.id) ?? b.time;
  // The verdict they gave a version themselves, where it is a no and the version is still as it was then.
  function verdictNo(b, reader) {
    const v = b.verdict;
    if (v?.verified !== true || !TURNED_DOWN.has(v.status) || v.changed_since) return null;
    const row = store.branchStateRow(b.id);
    return reader.seen(b.project, row?.verdict_class ?? b.class) ? { id: null, event: row?.verdict_owner_event ?? 0, time: v.at, text: v.text ?? null } : null;
  }
  // Which of these versions they turned down, by their own words: Map(id -> { no, cut, older }). A no to a cut is one to all it plays, and
  // a no to a version is one to that version, as it was then. older: it was made before what they said no to, and no cut sent since plays it.
  function turnedDownAmong(project, ids) {
    const out = new Map();
    if (!ids.length) return out;
    const reader = graph.reader();
    const rows = rowsOf(project, reader);
    const { films } = readSentLedger(store, project, { words: false });
    const noes = films.flatMap((f, i) => { const no = noTo(saidOfCut(rows, f.name)); return no ? [{ i, f, no }] : []; });
    const all = ids.map((id) => ({ id, b: store.getBranch(id) })).filter((x) => x.b).map((x) => ({ ...x, time: timeOf(x.b) }));
    if (noes.length) {
      const plays = cutsWith(project, all.map((x) => x.id));
      const last = noes.at(-1);
      const since = new Set(films.slice(last.i + 1).map((f) => f.name));
      for (const { id, time } of all) {
        const at = plays.get(id) ?? [];
        if (at.some((x) => since.has(x.cut))) continue;
        const of = noes.findLast(({ f, no }) => at.some((x) => x.cut === f.name && (x.sure || time <= no.time)));
        if (of) out.set(id, { no: of.no, cut: of.f.name, older: false });
        else if (time <= last.f.date) out.set(id, { no: last.no, cut: last.f.name, older: true });
      }
    }
    // A no to one version, by its id or its title; a yes to a version since then holds.
    const named = (r, b) => r.stands && !r.on && !r.moment && !r.clip && r.named.some((x) => lower(x) === b.id || (b.label && lower(x) === lower(b.label)));
    const single = rows.filter((r) => r.stands && r.kind === 'rejection' && r.scope === 'item' && !r.on && !r.moment && !r.clip && !r.cut);
    const beside = new Map(all.map(({ b }) => [b.scene, []]));
    for (const b of store.listBranches({ project })) beside.get(b.scene)?.push({ b, time: timeOf(b), no: verdictNo(b, reader) });
    for (const [scene, list] of beside) beside.set(scene, single.length ? list : list.filter((v) => v.no));
    for (const { id, b, time } of all) {
      if (out.has(id)) continue;
      const yes = rows.findLast((r) => r.kind === 'pick' && named(r, b))?.event ?? 0;
      for (const v of beside.get(b.scene)) {
        const no = v.b.id === id || time < v.time ? [v.no, single.findLast((r) => named(r, v.b) && v.time <= r.time)].find((x) => x?.event > yes) : null;
        if (no) { out.set(id, { no, cut: null, older: v.b.id !== id }); break; }
      }
    }
    return out;
  }
  // The same in words, for who asks of one: what was turned down is not mended.
  const downLine = (id, { no, cut, older }) => {
    const words = `${no.text ? `: ${theirWords(no, 120)}` : ''}${no.id ? ` (${no.id})` : ''}`;
    return `${older ? `${id} is older than ${cut ? plain(cut) : 'a version of its part'} that they said no to${words}` : `They said no to ${cut ? `${plain(cut)}, which plays ${id}` : id}${words}`}. Do not mend it or offer it: make a new one from what they want now.`;
  };
  const noesSaid = (project, reader) => afterNoes(project, readSentLedger(store, project, { words: false }).films, rowsOf(project, reader));

  // What to do now, in one line: what is begun first, then what they said of the newest cut, then what is open.
  function nextLine(film, asksOpen = 0) {
    const noes = afterNoes(film.project, film.films, film.rows); if (noes) return `Next: ${asksOpen ? 'answer what they ask. Then: ' : ''}${noes}`;
    const name = plain(film.newest.name);
    if (film.moved) return `Next: ${asksOpen ? 'answer what they ask. Then: ' : ''}ask them whether they still want ${name}, and what they want now. It is probably dropped. Until they answer, change nothing in it and send no new cut of it.`;
    const steps = [];
    if (film.left.length || film.tries.some((t) => t.since_cut && !t.said.length)) steps.push('go on from what was begun, not from the start');
    if (film.last.length || film.heard) steps.push(`do what they said of ${name}`);
    if ([...film.older, ...film.wants.filter((r) => r.open)].some((r) => !r.anger)) steps.push(film.last.length ? 'and what nobody answered' : `do what nobody answered, in the lists of ${name}`);
    if (asksOpen) steps.push(`answer what they ask`);
    // The one command that changes a shot, so that nobody writes a program for it, and none to prove that the rest stayed.
    const change = film.laid ? ` A shot is changed by its line alone, and the answer says what stayed: cut0 kit lay . --say "V5: 4-7" --make --name <the next cut>. The story lies in ${plain(film.laid)}${film.inside ? ' of the folder its answer names' : ''}, a line for each shot.` : '';
    if (!film.last.length && !steps.length) return `Next: ${name} waits for their word. Ask what they think of it, or do what they ask for now.${change}`;
    return `Next: ${steps.join(', ')}. Then send a cut, with a reply to each. Until then ${name} is what they see.${change}`;
  }

  // ---------- one ask each ----------

  const MOST = 6500;
  // A list as text, as much of it as is read in one go, and where the rest is.
  function told(head, blocks, more) {
    const out = [head];
    let size = head.length;
    let n = 0;
    for (const b of blocks) { if (n && size + b.length > MOST) break; out.push(b); size += b.length + 1; n++; }
    if (n < blocks.length) out.push(more(blocks.length - n, n));
    return out.join('\n');
  }
  const TOPICS = ['said', 'shots', 'tried', 'decided', 'left'];
  const FIX = (project) => `so-far address is cut0://so-far/${project}, for where the film stands, or one of ${TOPICS.map((t) => `/${t}`).join(', ')} after it, for all of that: said takes ?cut=<name>, shots takes ?part=<name>, decided takes ?about=<words>.`;

  function saidTopic(film, reader, cutName) {
    const names = film.films.map((f) => f.name).reverse();
    if (cutName !== null && !names.includes(cutName)) throw new Refusal({ field: 'cut', fix: `no cut of that name was sent: ${names.slice(0, 5).map(plain).join(', ')} are the newest.` });
    const by = Map.groupBy(film.rows.filter((r) => r.text && r.kind !== 'reversal'), (r) => r.cut ?? '');
    const back = new Map(film.wishes.filter((w) => w.back).map((w) => [w.back, w]));
    const become = (r) => {
      const reply = film.replies.get(r.id);
      const waiting = film.older.find((x) => x.id === r.id);
      const later = back.get(r.id);
      return later && r.stands ? ` They changed that later: ${theirWords(later, 90)} (${later.id}).` : !r.stands ? ` They took it back or changed it later${r.superseded_by ? ` (${r.superseded_by})` : ''}.` : reply ? ` Answered with ${plain(reply.cut)}: ${quoted(reply.text, 110)}${waiting ? ' They opened it again.' : ''}` : waiting ? waiting.anger ?? ' Nobody answered it.' : '';
    };
    const block = (name) => {
      const list = by.get(name) ?? [];
      const f = film.films.find((x) => x.name === name);
      return list.length || cutName ? [`${name ? `${plain(name)}${f ? `, sent ${clock(f.date)}, told as ${quoted(f.told, 140) || 'nothing'}` : ''}` : 'Of the film, and of no cut'}: ${list.length ? plural(list.length, 'thing') : 'nothing was said of it'}`, ...list.map((r) => `${saidLine(film, r, reader, { most: 200, now: false })}${become(r)}`)].join('\n') : null;
    };
    // Thing by thing, so that as many are told as there is room for: { cut, text }, the first of a cut with the line over it.
    const things = (name) => { const [head, first, ...rest] = block(name)?.split('\n') ?? []; return head ? [first ? `${head}\n${first}` : head, ...rest].map((text) => ({ cut: name, text })) : []; };
    const blocks = (cutName !== null ? [cutName] : [...names, '']).flatMap(things);
    // What nobody answered may be of a cut that is long ago: it comes first of the older ones.
    if (cutName === null) blocks.splice(blocks.filter((b) => b.cut === names[0]).length, 0, ...film.older.map((r, i) => ({ cut: null, text: `${i ? '' : 'Of earlier cuts, and nobody answered:\n'}${saidLine(film, r, reader, { most: 200 })}${r.anger ?? ''}` })));
    // What did not fit, once each, by the cuts it is of.
    const rest = (n) => {
      const idOf = (b) => /^- (\S+) /m.exec(b.text)?.[1];
      const had = new Set(blocks.slice(0, n).map(idOf));
      const left = blocks.slice(n).filter((b) => b.cut !== null && !had.has(idOf(b)));
      const open = blocks.slice(n).filter((b) => b.cut === null).length;
      const of = [...new Set(left.map((b) => b.cut).filter(Boolean))];
      return `${left.length} more${open ? `, ${open} of them nobody answered` : ''}: ${of.length ? `cut0://so-far/${film.project}/said?cut=<name>, of ${of.slice(0, 12).map(plain).join(', ')}${of.length > 12 ? ' and older ones' : ''}` : `cut0://notes/${film.project}`}.`;
    };
    return told(`What they said, ${cutName === null ? 'cut by cut, the newest first' : `of ${plain(cutName)}`}. The time is by the clock of that cut.`, blocks.map((b) => b.text), (left, n) => (cutName === null ? rest(n) : `${left} more are at cut0://notes/${film.project}.`));
  }

  // Whether they said of a shot that it is to go, or no to it: too much of something in it is neither.
  const saidNo = (x) => x.axis === 'in' && x.dir < 0 && (x.wishes[0].plainly || x.wishes[0].no);
  // What holds for each shot of the newest cut, and what is not to be in it any more.
  function shotsTopic(film, reader, partName) {
    const { now, things, project } = film;
    if (!now) return `The lists of ${plain(film.newest.name)} cannot be read, so what they said cannot be held against its shots. cut0://so-far/${project}/said has all of it.`;
    const parts = now.tl.parts.filter((p) => partName === null || listKey(p.name) === listKey(partName));
    if (!parts.length) throw new Refusal({ field: 'part', fix: `${plain(film.newest.name)} has no part of that name: it has ${listed(now.tl.parts.map((p) => plain(p.name)))}.` });
    const kept = film.rows.filter((r) => r.stands && r.kind === 'pick' && r.on && r.text && !r.as_is);
    const on = new Map();
    const put = (s, text, id) => { if (!s) return; const l = on.get(s.index) ?? []; if (!l.some((x) => x.text === text)) l.push({ text, id }); on.set(s.index, l); };
    const ids = (x) => x.wishes.slice(0, 4).map((w) => w.id).join(', ');
    const words = (x) => theirWords(x.wishes[0], 70);
    const whole = [];
    // A no to a shot and a yes to it: the newer word holds.
    const newest = (l) => Math.max(0, ...l.map((id) => Number(id.slice(1))));
    const yes = (s) => newest(kept.filter((r) => placeNow(film, r.on)?.shot === s).map((r) => r.id));
    for (const x of things) {
      if (x.axis === 'long' && x.of === 'shot') for (const s of x.shots) put(s, `${stretchWords(x) ? `${stretchWords(x)}, ${round2(x.now)} s: ` : ''}${wantWords(x)}: ${words(x)} (${ids(x)})`);
      else if (x.axis === 'long') whole.push({ part: x.of === 'part' ? x.part : null, text: `- ${x.of === 'part' ? plain(x.part) : 'The film'} is to be ${wantWords(x)} long, and is ${round2(x.now)} s: ${words(x)} (${ids(x)})` });
      else if (x.axis === 'in' && x.dir > 0) put(x.shots[0], `back in, as they asked: ${words(x)} (${ids(x)})`);
      else if (saidNo(x) && x.now) for (const s of x.shots.filter((y) => yes(y) < newest([x.wishes[0].id]))) put(s, `${x.wishes[0].plainly ? 'to go out' : 'they said no to it'}: ${words(x)} (${ids(x)})`);
      else if (x.axis === 'loud') whole.push({ part: x.part, text: `- The ${x.of} in ${plain(x.part)} is to stay ${wantWords(x)} loud, and is ${round2(x.now)} dB: ${words(x)} (${ids(x)})` });
    }
    // Said more than once of one shot, it is told once, the plainest word first and then the newest.
    const liked = Map.groupBy(kept.map((r) => ({ r, shot: placeNow(film, r.on)?.shot, firm: saysItStays(r.text) })).filter((x) => x.shot && !things.some((y) => saidNo(y) && y.shots.includes(x.shot) && newest([y.wishes[0].id]) > newest([x.r.id]))), (x) => x.shot);
    for (const [shot, all] of liked) {
      const [first, ...rest] = all.toSorted((a, b) => b.firm - a.firm || b.r.event - a.r.event);
      put(shot, `${first.firm ? 'keep it whole' : 'they like it: keep it whole'}: ${theirWords(first.r, 60)} (${[first, ...rest].slice(0, 3).map((x) => x.r.id).join(', ')})`);
    }
    // Those they pressed Keep on, by the clip and the seconds of it, whichever file of the clip that is, and the moments they said yes to.
    const same = keepsOf(store).canonOf(project);
    for (const c of aside(project, 'What they keep', () => keptShots(store, project).filter((k) => !k.said?.includes(k.id) || k.least_s)) ?? []) {
      const shot = now.tl.shots.find((s) => s.asset && s.src_out_s !== null && same(s.asset) === same(c.asset) && Math.min(s.src_out_s, c.out_s) - Math.max(s.src_in_s, c.in_s) > 0.3);
      const text = c.text && (!c.private || reader.seen(project, 'P')) ? `: ${theirWords(c, 60)}` : '';
      put(shot, `${c.least_s ? 'they said yes to this moment' : 'they keep it, whole'}${text} (${c.id})`);
    }
    const { used, unsure } = aside(project, 'What they said of single moments', () => momentsIn(store, project, now.tl, { kept: {} })) ?? { used: [], unsure: [] };
    for (const [list, what] of [[used, 'said no to'], [unsure, 'are not sure about']]) for (const x of list) put(now.tl.shots.find((s) => s.index === x.shot), `they ${what} ${momentSaid(x, reader)}${x.text ? `: ${theirWords(x, 60)}` : ''} (${x.id})`);
    // What else they said of a moment, at the first shot that plays some of it.
    for (const r of film.open.filter((x) => !x.moment.unsure)) put(now.tl.shots.find((s) => s.asset && s.src_out_s !== null && same(s.asset) === same(r.moment.clip) && Math.min(s.src_out_s, r.moment.out_s) - Math.max(s.src_in_s, r.moment.in_s) > 0.3), `they said of ${momentSaid(r.moment, reader)}: ${theirWords(r, 60)} (${r.id})`);
    const stays = aside(project, 'What they said not to touch', () => stretchNow(film, reader)) ?? [];
    for (const x of stays) for (const s of now.tl.shots.filter((y) => x.from_s !== null && y.film_in_s < x.to_s - 0.05 && y.film_out_s > x.from_s + 0.05)) put(s, `not to be touched, with the shots beside it (${x.id})`);
    const blocks = parts.map((p) => {
      const shots = now.tl.shots.filter((s) => s.part === p.name && on.has(s.index));
      return [`${plain(p.name)}, ${at(p.start_s)} to ${at(p.end_s)}:`, ...whole.filter((w) => w.part === p.name).map((w) => w.text), ...shots.map((s) => `- ${at(s.film_in_s)}, ${inShot(s, reader)}, ${round2(s.duration_s)} s: ${on.get(s.index).map((x) => x.text).join('; ')}`), ...(shots.length || whole.some((w) => w.part === p.name) ? [] : ['- nothing was said of it that holds now'])].join('\n');
    });
    if (partName === null) {
      blocks.unshift(...whole.filter((w) => w.part === null).map((w) => w.text));
      const out = things.filter((x) => x.axis === 'in' && x.dir < 0 && !x.now && !x.shots.length && x.wishes[0].plainly && reader.shown({ asset: x.clip.asset, in_s: x.clip.in_s, out_s: x.clip.out_s }));
      if (out.length) blocks.unshift(`Taken out as they asked, not to come back: ${out.map((x) => `${x.clip.asset}, ${round2(x.clip.in_s)} to ${round2(x.clip.out_s)} s${x.wishes[0].name ? `, ${theirWords(x.wishes[0], 60)}` : ''} (${x.wishes[0].id})`).join('; ')}.`);
    }
    return told(`What they want of each shot, by its place in ${plain(film.newest.name)}. The newest word on a shot counts, and older ones as far as they do not go against it.`, blocks, (n) => `${plural(n, 'more block')} did not fit: cut0://so-far/${project}/shots?part=<name> has one part whole.`);
  }

  // What they answered already to a question like the one put to them now, in their words, the nearest first, at most three: one is
  // like it where half of what it is about was in the one before. That it is about a film or a shot says nothing.
  function saidBefore(project, question) {
    const reader = graph.reader();
    const want = new Set([...themes(question)].filter((w) => !OF_ANY.has(w)));
    return (aside(project, 'What they answered before', () => decidedIn(project, rowsOf(project, reader))) ?? []).map((x) => ({ x, n: shared(want, themes(`${x.question} ${x.text}`)) }))
      .filter((y) => y.n > 1 && y.n >= want.size / 2).sort((a, b) => b.n - a.n || b.x.event - a.x.event).slice(0, 3).map(({ x }) => `${decidedLine(x, { most: 200 }).slice(2)} (${clock(x.time)})`);
  }

  // The stretches they said not to touch, and where each stands in the newest cut: { id, from_s, to_s, whole }, null where its
  // shots do not follow one another there. whole: with the same sound under it too.
  function stretchNow({ project, root, newest, now, cut }, reader) {
    const became = new Map(stretchesOf(store).inFilm(project, { root, name: newest.name }).map((x) => [x.id, x.state === 'whole']));
    return stretchesOf(store).standing(project, { root }).filter((x) => reader.seen(project, x.private ? 'P' : 'D')).map((x) => {
      const was = cut(x.film);
      const there = now && was ? x.was.shots.map((s) => momentIn(was.tl, now.tl, (s.at + s.end) / 2 / x.was.fps)?.shot ?? null) : [null];
      const row = there.every((s, i) => s && (!i || s.index === there[i - 1].index + 1));
      return { id: x.id, from_s: row ? there[0].film_in_s : null, to_s: row ? there.at(-1).film_out_s : null, whole: x.film === newest.name || became.get(x.id) === true };
    });
  }

  const triedTopic = (film) => (film.tries.length ? told('Every version of a part that was tried beside the film, the newest first. `cut0 kit try` makes one, `cut0 kit next --take "<part>=<name>"` puts one into the next cut.', film.tries.map((t) => `${tryLine(t, { most: 300 })} Made ${clock(t.time)}.`), (n) => `${n} older ones are in the folder tries, beside the lists of the parts.`) : 'No version of a part was tried beside the film.');

  function decidedTopic(film, reader, about) {
    let list = [...film.wants.map((r) => ({ ...r, line: `- ${r.id}: asked for of the film as a whole, ${theirWords(r, 200)}${film.replies?.has(r.id) ? ` Answered with ${plain(film.replies.get(r.id).cut)}.` : ''} (${clock(r.time)})`, of: r.text })), ...film.decided.map((x) => ({ ...x, line: `${decidedLine(x, { most: 300 })} (${clock(x.time)})`, of: `${x.question} ${x.text}` })), ...[...film.noes, ...film.open, ...film.rows.filter((r) => r.stands && r.moment && r.kind === 'pick')].map((r) => ({ ...r, line: `${momentLine({ ...r, project: film.project }, reader)} (${clock(r.time)})`, of: r.text })),
      ...film.rows.filter((r) => r.text && ['rule', 'correction'].includes(r.kind)).map((r) => ({ ...r, line: `- ${r.id}: ${r.kind === 'rule' ? 'a rule' : 'put right'}, ${theirWords(r, 200)}${r.stands ? '' : `, which holds no longer: changed later${r.superseded_by ? ` with ${r.superseded_by}` : ''}`} (${clock(r.time)})`, of: r.text }))].sort((a, b) => b.event - a.event);
    if (about !== null) {
      const want = themes(about);
      list = list.map((x) => ({ x, n: shared(want, themes(x.of)) })).filter((y) => y.n > 0).sort((a, b) => b.n - a.n || b.x.event - a.x.event).slice(0, 8).map((y) => y.x);
      if (!list.length) return `They have decided nothing cut0 knows of about ${quoted(about, 80)}: ask them. Pass their answer on with relay, with your question as context, and it is not asked again.`;
    }
    if (!list.length) return 'They have been asked nothing yet that cut0 knows of. Pass an answer of theirs on with relay, with your question as context, and it is not asked again.';
    return told(about === null ? 'What they decided, the newest first: what they asked for of the film as a whole, what they answered when they were asked, what they said of single moments, what they turned down, and their rules.' : `What they decided about ${quoted(about, 80)}, the nearest first:`, list.map((x) => x.line), (n) => `${n} older ones: cut0://so-far/${film.project}/decided?about=<words> finds one.`);
  }

  function leftTopic(film) {
    const { newest } = film;
    const steps = stepsOf(film.project, newest);
    const blocks = [
      ...(film.plan ? [planLine(film.plan, 20)] : []),
      ...film.undone.map((x) => `The lists take back what they asked for. ${x.line}`),
      ...film.left.map((x) => `${plain(x.part)} in the lists is not as ${plain(newest.name)} has it${x.time ? `, changed ${clock(x.time)}` : ''}: ${x.says.slice(0, 40).join(', ')}.`),
      ...film.tries.filter((t) => t.since_cut).map((t) => tryLine(t, { most: 300 }).slice(2)),
      ...film.waits.map((p) => `Asked ${clock(p.time)} by ${p.lane}, not answered yet (${p.id}): ${quoted(p.question, 280)}`),
      ...(steps.length ? [['What chats last did with cut0, the newest first:', ...steps].join('\n')] : []),
    ];
    return blocks.length ? told(`What was begun since ${plain(newest.name)} was sent, ${clock(newest.date)}, and is not in a cut:`, blocks, (n) => `${n} more.`) : `Nothing: the lists are as ${plain(newest.name)} has them, nothing was tried since, and no question waits.`;
  }
  // The last things chats asked cut0 for, as the owner reads them in the activity log.
  function stepsOf(project, newest) {
    return aside(project, 'The last steps of a chat', () => {
      flushActivityDb(db);
      return q.steps.all(project, newest.date).map((r) => `- ${clock(r.time)}, ${plain(r.lane)}: ${plain(callLine({ ...r, args: JSON.parse(r.args), result: null }))}`);
    }) ?? [];
  }

  // One of them as an agent reads it.
  function topic(project, name, query) {
    store.needProject(project);
    const takes = { said: 'cut', shots: 'part', decided: 'about' }[name];
    if (!TOPICS.includes(name) || [...query.keys()].some((k) => k !== takes)) throw new Refusal({ field: 'uri', fix: FIX(project) });
    const reader = graph.reader();
    const given = takes ? query.get(takes)?.trim() || null : null;
    const film = gather(project, reader);
    if (!film && name === 'decided') { const rows = rowsOf(project, reader); return { topic: name, text: decidedTopic({ project, rows, decided: decidedIn(project, rows), noes: noesIn(rows), open: openIn(rows), wants: wantsIn(rows) }, reader, given) }; }
    if (!film) return { topic: name, text: `No cut of ${project} was sent yet. What they said so far is at cut0://notes/${project}, their rules at cut0://precedents/${project}.` };
    const text = name === 'said' ? saidTopic(film, reader, given) : name === 'shots' ? shotsTopic(film, reader, given) : name === 'tried' ? triedTopic(film) : name === 'decided' ? decidedTopic(film, reader, given) : leftTopic(film);
    return { topic: name, text };
  }
  // Where a range of a clip plays in the newest cut, in seconds, or null.
  const playsAt = ({ now }, { clip, in_s, out_s }) => now?.tl.shots.find((s) => s.asset === clip && s.src_out_s !== null && Math.min(s.src_out_s, out_s) - Math.max(s.src_in_s, in_s) > 0.3)?.film_in_s ?? null;
  // Whether they said no to a range of a clip after they had said they keep it: { clip, in_s, out_s, said }.
  const noSince = ({ project, things }, { clip, in_s, out_s, said }) => {
    const { canonicalOf } = copyIndexOf(store, project);
    return things.some((y) => saidNo(y) && y.clip.asset === (canonicalOf.get(clip) ?? clip) && Math.min(y.clip.out_s, out_s) - Math.max(y.clip.in_s, in_s) > 0.3 && said.every((id) => Number(y.wishes[0].id.slice(1)) > Number(id.slice(1))));
  };
  // The noes to single moments of a film: Map(id -> the moment as it is named), null for one that a newer word took the place of.
  const momentNoes = (project, reader) => new Map(rowsOf(project, reader).filter((r) => r.moment && r.kind === 'rejection').map((r) => [r.id, r.stands ? momentSaid(r.moment, reader) : null]));
  const hasDecided = (project, reader) => (aside(project, 'What they answered before', () => decidedIn(project, rowsOf(project, reader))) ?? []).length > 0;
  // The newest cut they were sent, versions that they did not turn down and films nobody was sent (unsent: [{ name, time }]), in words
  // that hold what each is called by: of all of them the newest few, the newest first.
  function newestPieces(project, unsent, most = 4) {
    const reader = graph.reader();
    const cut = readSentLedger(store, project).films.find((f) => f.current);
    const seen = store.listBranches({ project }).filter((b) => reader.seen(project, b.class) && !['building', 'superseded'].includes(b.state)).map((b) => ({ b, time: Date.parse(timeOf(b)) })).sort((x, y) => y.time - x.time).slice(0, 3 * most);
    const down = turnedDownAmong(project, seen.map(({ b }) => b.id));
    return [
      ...(cut ? [{ time: Date.parse(cut.date), text: `${plain(cut.name)} (the newest cut they were sent` }] : []),
      ...seen.filter(({ b }) => !down.has(b.id)).map(({ b, time }) => ({ time, text: `${b.id} (a version${b.label ? `, ${quoted(b.label, 40)}` : ''}` })),
      ...unsent.map((x) => ({ time: x.time, text: `${quoted(x.name, 40)} (a film in the renders folder, never sent` })),
    ].sort((x, y) => y.time - x.time).slice(0, most).map((x) => `${x.text}, ${clock(x.time)})`);
  }

  return { turnedDownAmong, downLine, newestPieces, hasDecided, momentNoes, openOf, wantsOf, gather, sections, nextLine, noesSaid, stretchNow, playsAt, noSince, topic, saidBefore };
}
